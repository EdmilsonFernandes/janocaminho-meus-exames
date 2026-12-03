// Entry point de produção/desenvolvimento. O app Express vive em ./app (isolado p/ testes).
import * as Sentry from '@sentry/node';
import { app } from './app';
import { config, hasAnthropicKey } from './config';
import { APP_BUILD_INFO } from './generated/buildInfo';
import { prisma } from './prisma';
import { guidelineCount } from './analysis/guidelines';
import { startReminderEmailJob } from './jobs/reminderEmails';
import { startHealthNudgeJob } from './jobs/healthNudges';
import { startPlanExpiryJob } from './jobs/planExpiry';
import { startFirstExamNudgeJob } from './jobs/firstExamNudge';
import { startPixExpiryJob, startStalePendingPixSweep } from './jobs/pix-expiry';
import { startAuditRetentionJob } from './jobs/auditRetention';
import { startScreenEventsRetentionJob } from './jobs/screenEventsRetention';
import { startPushCampaignScheduler } from './jobs/pushCampaigns';
import { startActivityNudgeJob } from './jobs/activityNudges';
import { startRetestReminderJob } from './jobs/retestReminder';
import { startEmailIngestJob } from './jobs/emailIngest';
import { startTranscriptionQueueJob } from './jobs/transcriptionQueue';
import { startReconciliationJob } from './jobs/reconciliation';
import { startTeleconsultaQueueJob } from './jobs/teleconsultaQueue';
import { startKycReconcileJob } from './jobs/kycReconcile';
// Plano de evolução (03/12/26): aviso de conquista desbloqueada (quem está longe do app fica sabendo)
// e resumo mensal da saúde. Cada job tem o seu arquivo; o registro fica aqui, num lugar só.
import { startAchievementNudgeJob } from './jobs/achievementNudge';
import { startMonthlyDigestJob } from './jobs/monthlyDigest';
import { loadSettings } from './utils/settings';
import { loadBlockedDomains } from './utils/blockedDomains';
import { initLlm } from './llm';
import { runExtraction } from './extraction/pipeline';

// SENTRY — error tracking em produção.
Sentry.init({
  dsn: process.env.SENTRY_DSN || 'https://80ba46ffe060f8851a79ded388bead7d@o4511611776663552.ingest.us.sentry.io/4511611790163968',
  environment: config.nodeEnv,
  tracesSampleRate: 0.1,
});
console.log('[server] Sentry ativo');

// Carrega config de monetização do banco (custos/grants/shares) e sincroniza os objetos vivos
// (CREDIT_COSTS/UPLOAD_RULES). Antes disso, os defaults do código já estão ativos.
void loadSettings();
// Carrega lista de domínios de e-mail bloqueados (descartáveis/temporários) do banco.
void loadBlockedDomains();
// Carrega config do provedor de IA do banco (admin editable) — sobrepõe o .env. Sem isso, getLlm()
// usa o .env (fallback). initLlm é tolerante a DB indisponível.
void initLlm();

// RUÍDO imapflow (Sentry 19/11): a lib rejeita internamente ('Connection not available')
// quando o IMAP cai — não é erro do app (o job tem catch próprio e retenta no próximo tick).
process.on('unhandledRejection', (reason) => {
  const msg = String((reason as Error)?.message ?? reason);
  if (/Connection not available|NoConnection/i.test(msg)) { console.warn('[imapflow] conexão caiu — próximo tick retenta'); return; }
  console.error('[unhandledRejection]', msg);
});

const server = app.listen(config.port, () => {
  console.log(`[server] rodando em http://localhost:${config.port} (env=${config.nodeEnv})`);
  // Identifica qual build está no ar (vai pro log do container no EC2 — rastreio de deploy).
  console.log(`[server] build ${APP_BUILD_INFO.versionLabel} · branch ${APP_BUILD_INFO.branch} · ${APP_BUILD_INFO.builtAt} (${APP_BUILD_INFO.source})`);
  // Base de diretrizes do chat/resumo: se a imagem não levar a pasta knowledge/, o app sobe normal e
  // as respostas saem sem fonte — por isso o aviso explícito no log (e o número em /api/health).
  const guidelineCards = guidelineCount();
  if (guidelineCards === 0) {
    console.warn(`[server] ATENÇÃO: 0 cards de diretriz carregados — knowledge/guidelines não chegou a este servidor. Chat e resumo respondem sem fonte.`);
  } else {
    console.log(`[server] diretrizes: ${guidelineCards} cards carregados`);
  }
  startReminderEmailJob();
  startHealthNudgeJob();
  startPlanExpiryJob();
  startFirstExamNudgeJob();
  startScreenEventsRetentionJob(); // linha do tempo de telas: guarda 90 dias
  startAuditRetentionJob(); // limpa ACCESS >90d do audit_logs (mantém login/ações admin — LGPD)
  startPixExpiryJob(); // PIX: warning push a 1min + auto-cancel expirado + push
  startStalePendingPixSweep(); // PIX: auto-cancel global de pendentes >24h (boot + 1h)
  startPushCampaignScheduler(); // campanhas de push AGENDADAS pelo admin (audienceFilter, 5 min)
  startActivityNudgeJob(); // triggers de atividade/engajamento (meta 8k, streak, queda, reativação)
  startRetestReminderJob(); // "faz N meses do seu exame": um aviso por exame quando o prazo chega (10h BRT)
  startEmailIngestJob(); // ingestão de exame por e-mail (código EX-XXXX no assunto; IMAP_ENABLED)
  startTranscriptionQueueJob(); // F3: transcrições de teleconsulta pendentes (STT off/falha → job finaliza)
  startReconciliationJob(); // §15.2 spec gaps teleconsulta: conciliação pago×consulta/encerrada×resumo (10 min)
  startTeleconsultaQueueJob(); // fila imediata "Falar agora": presença/offer/match FIFO (15s)
  startKycReconcileJob(); // KYC médico: reconcilia tentativas sem webhook + expira > 7 dias (10 min)
  startAchievementNudgeJob(); // plano de evolução: push de conquista desbloqueada (determinístico, 1/dia)
  startMonthlyDigestJob(); // plano de evolução: "seu mês em saúde" (1× por mês, só com fato real)
  // Radar Hormonal: gera em segundo plano as explicações de composto que faltam (1× por versão do prompt).
  void import('./analysis/compound-explain').then((m) => m.startCompoundKnowledgeWarmup());
  void import('./pricing/worker').then((m) => m.startPriceWorkerJob()); // preços: worker assíncrono (cache 6h, kill-switch env)
  void import('./pricing/catalog').then((m) => m.startCatalogJob()); // catálogo: bootstrap 1× + refresh 2h
  void import('./pricing/providers/vtexDynamic').then((m) => m.seedPharmacies().catch(() => {})); // seed farmácias 1×
  void (async () => { const { ensureInteractionSeed } = await import('./utils/interactions'); await ensureInteractionSeed(); })(); // base curada de interações (só se tabela vazia)
  // Recupera exames presos em EXTRACTING: um deploy/restart mata a extração fire-and-forget
  // no meio → o exame fica "extraindo pra sempre". No boot, re-extrai qualquer um nesse estado.
  void (async () => {
    try {
      const stuck = await prisma.exam.findMany({ where: { status: 'EXTRACTING' }, select: { id: true } });
      if (stuck.length) {
        console.log(`[server] recuperando ${stuck.length} exame(s) preso(s) em EXTRACTING (re-extraindo)…`);
        for (const s of stuck) runExtraction(s.id).catch((e: any) => console.error(`[server] recuperação ${s.id} falhou:`, e?.message));
      }
    } catch (e) { console.error('[server] falha ao recuperar órfãos:', (e as Error).message); }
  })();
  if (!hasAnthropicKey()) {
    console.warn(
      '[server] AVISO: ANTHROPIC_API_KEY não configurada. Extração e análise de IA ficarão indisponíveis até definir a chave em packages/server/.env',
    );
  }
});

// GRACEFUL SHUTDOWN: Docker manda SIGTERM → fecha conexões, espera reqs pendentes, desconecta DB.
// Sem isso, deploy reinicia brusco → requisições/exames/e-mails no ar são perdidos.
let shuttingDown = false;
const shutdown = (sig: string) => {
  if (shuttingDown) { console.log(`[server] ${sig} de novo — force exit`); process.exit(1); }
  shuttingDown = true;
  console.log(`[server] ${sig} recebido — encerrando graciosamente...`);
  server.close(() => {
    prisma.$disconnect().then(() => { console.log('[server] conexões fechadas. Tchau! 👋'); process.exit(0); });
  });
  setTimeout(() => { console.log('[server] timeout no shutdown — force exit'); process.exit(1); }, 10000);
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
