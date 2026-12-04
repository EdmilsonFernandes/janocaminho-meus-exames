// App Express isolado do listen — permite importar `app` nos testes (supertest)
// sem subir o servidor. Efeitos de boot (cron de e-mails, listen) ficam em index.ts.
import * as Sentry from '@sentry/node';
import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import rateLimit from 'express-rate-limit';
import { config } from './config';
import { getSettings } from './utils/settings';
import { lookupCfm, cfmState } from './utils/cfm';
import { APP_BUILD_INFO } from './generated/buildInfo';
import { guidelineCount } from './analysis/guidelines';
import { prisma } from './prisma';
import { errorHandler, notFound } from './middleware/errorHandler';
import { requirePatientPhotoToken } from './middleware/auth';
import { accessAudit } from './middleware/accessAudit';
import { emailTemplate } from './utils/emailTemplate';
import { interpolateTemplate } from './utils/template';
import { verifyUnsubToken } from './utils/unsubscribeToken';
import { hashSharePin } from './utils/crypto';
import authRoutes, { REFERRAL_BONUS } from './routes/auth.routes';
import patientRoutes from './routes/patient.routes';
import mentalScreeningRoutes from './routes/mental-screening.routes';
import panoramaRoutes from './routes/panorama.routes';
import examRoutes from './routes/exam.routes';
import itemRoutes from './routes/item.routes';
import analysisRoutes from './routes/analysis.routes';
import chatRoutes from './routes/chat.routes';
import reminderRoutes from './routes/reminder.routes';
import billingRoutes from './routes/billing.routes';
import openpixWebhookRoutes from './routes/openpix-webhook.routes';
import asaasWebhookRoutes from './routes/asaas-webhook.routes';
import labsRoutes from './routes/labs.routes';
import measurementRoutes from './routes/measurement.routes';
import dailyLogRoutes from './routes/daily-log.routes';
import usageRoutes from './routes/usage.routes';
import retestRoutes from './routes/retest.routes';
import bodyCompositionRoutes from './routes/body-composition.routes';
import hormoneDoseRoutes from './routes/hormone-dose.routes';
import glp1Routes from './routes/glp1.routes';
// Plano de evolução (03/12/26): preferências de interface (atalhos fixados, ordem da Home) e
// "Novidades" servidas pelo servidor — arquivos próprios, cada um com o seu escopo.
import preferencesRoutes from './routes/preferences.routes';
import whatsNewRoutes from './routes/whats-new.routes';
import crossingsRoutes from './routes/crossings.routes';
import workoutRoutes from './routes/workout.routes';
import consultLinkRoutes, { publicRouter as consultLinkPublicRouter } from './routes/consult-link.routes';
import trainerRoutes from './routes/trainer.routes';
import publicVisitRoutes from './routes/publicVisit.routes';
import { getPublicCompoundExplanation } from './analysis/compound-explain';
import { applyPublicSeo, publicSeoFor, isKnownPath, sitemapXml } from './utils/publicSeo';
import medicationRoutes from './routes/medication.routes';
import publicApiRoutes from './routes/public-api.routes';
import decifreRoutes from './routes/decifre.routes';
import { emergencyRouter, emergencyPublicRouter } from './routes/emergency.routes';
import leadRoutes from './routes/lead.routes';
import { publicPrivacyHtml } from './utils/publicPages';
import swaggerUi from 'swagger-ui-express';
import { openapiSpec } from './docs/openapi';
import pharmacyRoutes from './routes/pharmacy.routes';
import riskRoutes from './routes/risk.routes';
import vaccineRoutes from './routes/vaccine.routes';
import expenseRoutes from './routes/expense.routes';
import deviceRoutes from './routes/device.routes';
import notificationRoutes from './routes/notification.routes';
import consultaRoutes from './routes/consulta';
import dataRoutes from './routes/data.routes';
import adminRoutes from './routes/admin.routes';
import doctorRoutes, { canonicalCrm, releasePlaceholderEmail } from './routes/doctor.routes';
import doctorShareRoutes from './routes/doctor-share.routes';
import doctorQuestionRoutes from './routes/doctor-question.routes';
import achievementRoutes from './routes/achievement.routes';
import ticketRoutes from './routes/ticket.routes';
import sportsRoutes from './routes/sports.routes';
// Teleconsulta in-app (F2 LiveKit): join token duplo (paciente/médico) — ver teleconsulta.routes.ts
import teleconsultaRoutes from './routes/teleconsulta.routes';
// F3 Telemedicina premium: pedidos de exame do médico (POST /teleconsulta/:id/exam-request,
// /exam-requests CRUD) — montado em /api SEM overlap com o router da teleconsulta (D8).
import examRequestRoutes from './routes/examRequest.routes';
// §14.1 Resumo pós-consulta: rascunho IA revisado/aprovado pelo médico (POST
// /teleconsulta/:id/summary/generate, PUT /summary, POST /summary/approve) — mesmo
// padrão D8 (montado em /api, sem overlap com teleconsulta.routes.ts).
import consultSummaryRoutes from './routes/consult-summary.routes';
// FILA IMEDIATA ("Falar agora", 27/10/26): rotas do paciente em /api/teleconsulta-queue
// e do médico espelhadas em /api/doctor (online-presence/queue/calls — sem overlap com
// doctor.routes). O MATCH é do job (src/jobs/teleconsultaQueue.ts).
import teleconsultaQueueRoutes, { doctorRouter as teleconsultaQueueDoctorRoutes } from './routes/teleconsultaQueue.routes';
// MEUS MÉDICOS / MINHAS CONSULTAS / ENCONTRAR ESPECIALISTAS (28/10/26): área do paciente
// — vínculo privado (sem conceder acesso a exames), consultas registradas e busca no
// DIRETÓRIO PRÓPRIO (zero integração paga — decisão do dono).
import myDoctorsRoutes from './routes/my-doctors.routes';
import myConsultationsRoutes from './routes/my-consultations.routes';
import specialistsRoutes from './routes/specialists.routes';
// CHECKLIST DE COLETA (T2, 28/10/26): plano de exames a coletar definido pelo médico —
// paciente vê em /api/collection-checklist; rotas do médico em /api/doctor/patients/:id/checklist.
import collectionChecklistRoutes, { doctorRouter as collectionChecklistDoctorRouter } from './routes/collection.routes';
import doctorDocsRoutes, { patientRouter as doctorDocsPatientRoutes } from './routes/doctorDocs.routes';
import doctorVerificationRoutes from './routes/doctor-verification.routes';
import { uaiidWebhookHandler } from './routes/uaiid-webhook.routes';
// PATROCINADORES & CAMPANHAS (02/11/26): popup pós-login (paciente em /api/campaigns,
// médico espelhado em /api/doctor/campaigns), assets públicos e gestão em /api/admin/*.
import campaignRoutes, { doctorRouter as campaignDoctorRoutes, adminRouter as campaignAdminRoutes } from './routes/campaign.routes';
// OPINIÕES DOS USUÁRIOS (02/11/26): pesquisa curta (paciente /api/feedback, médico
// /api/doctor/feedback) + leitura/triagem no admin (/api/admin/feedback).
import feedbackRoutes, { doctorRouter as feedbackDoctorRoutes, adminRouter as feedbackAdminRoutes } from './routes/feedback.routes';

export const app = express();
// trust proxy: o container corre atrás de nginx/docker — sem isso o rate-limit
// não identifica IPs corretamente (todos aparecem como 127.0.0.1).
app.set('trust proxy', 1);

const normalizeOrigin = (value?: string) => {
  if (!value) return '';
  try { return new URL(value).origin; } catch { return value.replace(/\/$/, ''); }
};
const allowedOrigins = new Set([
  normalizeOrigin(config.webOrigin),
  'https://janocaminho.com.br',
  'http://localhost:5173',
  'http://localhost:4011',
  'https://localhost',
  'capacitor://localhost',
  ...((process.env.CORS_ORIGINS ?? '').split(',').map((v) => normalizeOrigin(v.trim())).filter(Boolean)),
].filter(Boolean));
const isAllowedCorsOrigin = (origin?: string) => {
  if (!origin) return true; // curl, health checks, native clients.
  if (!config.isProd) return true;
  return allowedOrigins.has(origin);
};

app.use(cors({
  // API usa Authorization Bearer, sem sessão por cookie. Em prod, ainda assim
  // limitamos browsers às origens conhecidas e mantemos APK/health checks funcionando.
  origin: (origin, cb) => cb(null, isAllowedCorsOrigin(origin) ? origin || true : false),
  credentials: true,
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Patient-Id', 'Range'],
  exposedHeaders: ['Content-Range', 'X-Total-Count', 'X-Renewed-Token'],
}));
// Webhook UaiID (KYC do médico): HMAC sobre o corpo CRU → precisa vir ANTES do express.json global.
app.post('/api/webhooks/uaiid', express.raw({ type: 'application/json', limit: '256kb' }), uaiidWebhookHandler);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
// Auditoria de acesso a áreas (LGPD) — grava AuditLog('ACCESS') p/ rotas autenticadas na allowlist.
app.use(accessAudit);

// Rate limiting — protege contra brute force, DoS e dreno de créditos. Skip em dev/test.
const skipDev = () => process.env.NODE_ENV !== 'production';
// Auth: só limita POSTs (tentativas de login). GETs (/auth/me) são checagem de sessão
// e rodal a cada page load — contar elas bloqueava usuários reais após 30 visits/15min (429).
const authSkip = (req: { method: string }) => req.method === 'GET' || skipDev();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false, skip: authSkip as any, message: { error: 'Muitas tentativas. Aguarde 15 minutos.' } });
const aiLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 40, standardHeaders: true, legacyHeaders: false, skip: skipDev, message: { error: 'Limite de IA por hora atingido.' } });
const generalLimiter = rateLimit({ windowMs: 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false, skip: skipDev, message: { error: 'Muitas requisições. Aguarde 1 minuto.' } });
// Cadastro tem limite próprio e bem mais apertado (8/hora/IP) — trava farm de contas pra
// roubar o bônus de créditos. Aplicado ANTES do authLimiter genérico (mais específico primeiro).
const signupLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 8, standardHeaders: true, legacyHeaders: false, skip: skipDev, message: { code: 'RATE_LIMITED', error: 'Muitos cadastros deste local. Tente novamente mais tarde.' } });
// Cadastro do MÉDICO (POST /api/doctor/register) tem instância PRÓPRIA (2ª rodada da revisão final, Important #7): dividir o
// balde de 8/h com o cadastro de paciente e o lookup de CRM trancava clínicas/hospitais/CGNAT (vários médicos atrás do mesmo
// IP: lookup + cadastro + 1 retry por médico estoura 8 rápido). 15/h/IP e SÓ respostas de sucesso contam (`skipFailedRequests`:
// 400/409/422 de validação não gastam o balde — quem erra o CRM não se tranca). O dinheiro é protegido pelo teto por médico e
// pelo teto GLOBAL diário de sessões UaiID (doctor-verification.routes), não por este limite de IP.
const doctorRegisterLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 15, standardHeaders: true, legacyHeaders: false, skip: skipDev, skipFailedRequests: true, message: { code: 'RATE_LIMITED', error: 'Muitos cadastros de médico deste local. Tente novamente mais tarde.' } });
// Cadastro de médico PELO CONVITE (POST /api/public/doctor-invite/:token/register): o convite é grátis e ilimitado por paciente
// e devolve JWT de médico sem prova de e-mail — sem limite próprio era uma fazenda de contas (cada uma gasta cota do consultaCRM
// e pode abrir sessão UaiID cobrada). 10/h/IP, só sucesso conta. A cota de convites por paciente vive em doctor-share.routes.
const inviteRegisterLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false, skip: skipDev, skipFailedRequests: true, message: { code: 'RATE_LIMITED', error: 'Muitos cadastros por convite deste local. Tente novamente mais tarde.' } });
// Abertura de sessão de KYC do médico (POST /api/doctor/verification): cada sessão criada é COBRADA pelo UaiID, então tem
// limite próprio por IP (30/h — clínica/evento com vários médicos atrás do mesmo IP) além do teto por médico e do teto
// global diário no handler (revisão final I5). SÓ o POST conta: o GET é o polling do portal (a cada ~5 s) e não pode
// gastar a cota.
const kycStartSkip = (req: { method: string }) => req.method !== 'POST' || skipDev();
const kycStartLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false, skip: kycStartSkip as any, message: { code: 'RATE_LIMITED', error: 'Muitas tentativas de verificação deste local. Tente novamente mais tarde.' } });
// PIN de share (rota pública /api/public/shared/:token) — anti brute-force do PIN de 6 dígitos.
const shareLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false, skip: skipDev, message: { error: 'Muitas tentativas de PIN. Aguarde 15 minutos.' } });
// Cartão de emergência público (GET /api/public/emergency/:token) — token de 48 hex é
// unguessable, mas rate-limit barato por IP evita varredura em escala (estudo Guava gap #3).
const emergencyLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false, skip: skipDev, message: { error: 'Muitas consultas ao cartão. Aguarde alguns minutos.' } });
app.use('/api/auth/register', signupLimiter);
app.use('/api/doctor/crm', signupLimiter); // busca pública de CRM (consultaCRM) no cadastro do médico — limita consumo da cota
app.use('/api/public/emergency', emergencyLimiter, emergencyPublicRouter); // cartão QR do socorrista — token opaco + rate-limit (estudo Guava gap #3)
app.use('/api/doctor/register', doctorRegisterLimiter); // cadastro do médico: cada conta descartável gasta cota paga (consultaCRM, depois sessão UaiID) — revisão final I5
app.use('/api/public/doctor-invite/:token/register', inviteRegisterLimiter);
app.use('/api/doctor/verification', kycStartLimiter);
app.use('/api/auth', authLimiter);
app.use('/api/analyses', aiLimiter);
app.use('/api/chat', aiLimiter);
app.use('/api/medications/scan-photo', aiLimiter); // foto→OCR→IA: mesma cesta de IA do chat
app.use('/api/items/explain', aiLimiter); // explain de analito = chamada de IA (audit #3); só o /explain — GETs de /api/items são leituras baratas de DB
app.use(/^\/api\/exams\/[^/]+\/detour$/, aiLimiter); // desvio (pedido/receita/comprovante → lista): 1 chamada de IA por documento
// "Mostrar na consulta" + convite do médico (rotas públicas do plano de evolução): token opaco + PIN,
// mesma filosofia do share de resumo — rate-limit por IP contra varredura e força bruta do PIN.
// 60/15 min: a mesma cesta cobre metadados, PIN, ficha e cada laudo aberto — um consultório abrindo
// vários exames do mesmo link não pode travar no meio da consulta (o PIN em si tem lockout próprio).
const consultLinkLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false, skip: skipDev, message: { error: 'Muitas tentativas. Aguarde 15 minutos.' } });
app.use(['/api/public/consult', '/api/public/doctor-invite'], consultLinkLimiter, consultLinkPublicRouter);
app.use('/api/', generalLimiter);

app.get('/api/health', async (_req, res) => {
  const checks: Record<string, string> = {};
  try { await prisma.$queryRaw`SELECT 1`; checks.db = 'ok'; } catch { checks.db = 'down'; }
  // DISCO (postmortem 29/08): o health só falhava DEPOIS do crash — agora expõe o uso
  // ANTES do problema. >85% = warn (health ainda ok, campo diskPct denuncia);
  // >95% = checks.disk = 'critical' (health 503 — o alerta externo dispara ANTES do PANIC).
  let disk: { usedPct: number; freeGb: number } | undefined;
  try {
    const df = await import('node:fs/promises').then((fs) => fs.statfs('/'));
    const usedPct = Math.round((1 - Number(df.bavail) / Number(df.blocks)) * 100);
    disk = { usedPct, freeGb: Math.round((Number(df.bavail) * Number(df.bsize)) / 1024 ** 3) };
    if (usedPct > 95) checks.disk = 'critical';   // 503 — alerta externo dispara ANTES do PANIC
    else if (usedPct > 85) checks.disk = 'warn';   // ainda 200 — mas visível no JSON
  } catch { /* statfs indisponível (ex.: win local) — segue sem métrica de disco */ }
  const ok = Object.values(checks).every((v) => v === 'ok' || v === 'warn');
  res.status(ok ? 200 : 503).json({
    ok, ts: new Date().toISOString(), checks, disk,
    // build carimbado na imagem → identifica exatamente qual versão está no ar no EC2
    build: {
      version: APP_BUILD_INFO.version,
      versionCode: APP_BUILD_INFO.versionCode,
      commit: APP_BUILD_INFO.shortHash,
      branch: APP_BUILD_INFO.branch,
      builtAt: APP_BUILD_INFO.builtAt,
      versionLabel: APP_BUILD_INFO.versionLabel,
      source: APP_BUILD_INFO.source,
    },
    // Base de diretrizes carregada. 0 em produção = a pasta knowledge/ não chegou à imagem e as
    // respostas do chat/resumo saem sem fonte (aconteceu de 28/09 a 30/11/26 sem ninguém ver).
    knowledge: { guidelines: guidelineCount() },
  });
});

// Build info completo (público) — qual versão/commit está rodando. Útil p/ rastrear deploys.
app.get('/api/build-info', (_req, res) => res.json(APP_BUILD_INFO));
// POLÍTICA PÚBLICA (Play Store): HTML estático, sem hash-router, sem JS e sem login —
// o crawler de política do Google não executa o SPA e a rota #/privacidade do app vive
// atrás do shell autenticado (rejeição "Política de Privacidade exige login", 27/08/2026).
app.get(['/privacidade', '/termos', '/privacy'], (_req, res) => {
  res.type('html').send(publicPrivacyHtml());
});

// SEO & GOOGLE CRAWLER — robots.txt e sitemap.xml públicos (retornam texto/xml legítimos, nunca o HTML da SPA).
app.get('/robots.txt', (_req, res) => {
  res.type('text/plain').send(`# robots.txt para Dr. Exame (https://drexame.janocaminho.com.br)
User-agent: *
Allow: /
Allow: /landing
Allow: /saude-esportiva
Allow: /simulador-hormonal
Allow: /calculadora-mounjaro
Allow: /exames-para-atletas
Allow: /como-funciona
Allow: /para-medicos
Allow: /entender-exames-de-sangue
Allow: /como-validamos
Allow: /termos
Allow: /privacidade
Allow: /faq

# Proteção de Privacidade & LGPD: Laudos, Pacientes, Admin e Sessões fora do índice
Disallow: /admin
Disallow: /admin/*
Disallow: /app/*
Disallow: /api/*
Disallow: /exams/*
Disallow: /patients/*
Disallow: /perfil
Disallow: /carteira
Disallow: /laudo/*
Disallow: /relatorio/*
Disallow: /recuperar-senha

Sitemap: https://drexame.janocaminho.com.br/sitemap.xml
`);
});

app.get('/sitemap.xml', (_req, res) => {
  // Só páginas com conteúdo próprio (as que repetem a mesma tela ficam fora — ver utils/publicSeo.ts).
  res.type('application/xml').send(sitemapXml());
});
// URL LIMPA do portal de docs: quem digita/compartilha sem a # cai aqui — manda pro hash
// do SPA (o portal vive em /#/api-docs). O console swagger segue em /api/docs.
app.get('/api-docs', (_req, res) => res.redirect('/#/api-docs'));
// "Decifre seu exame" — topo de funil PÚBLICO da landing (IA só extrai valores; rate-limit
// 3/dia/IP; cache por hash; nada persistido). A interpretação completa é do usuário logado.
app.use('/api/public/decifre', decifreRoutes);
// Lead de e-mail da landing (popup) — público, honeypot + idempotente, sem dado de saúde.
app.use('/api/public/lead', leadRoutes);
// Contador anônimo de visitas das páginas públicas (painel do admin). Sem IP nem dado pessoal.
app.use('/api/public/visit', publicVisitRoutes);

// Config PÚBLICA (sem auth) — créditos de cadastro (freeSignup, do banco) + bônus de indicação.
// A landing/card/link compartilhado leem daqui → valor sempre coerente c/ o que o server entrega.
// Simulador hormonal público (/simulador-hormonal): explicação do composto SÓ a partir do cache.
app.get('/api/public/compounds/:id', async (req, res, next) => {
  try {
    const out = await getPublicCompoundExplanation(String(req.params.id));
    if (!out) { res.status(404).json({ error: 'Explicação indisponível.' }); return; }
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.json(out);
  } catch (e) { next(e); }
});

app.get('/api/public/config', (_req, res) => {
  const { grants, payments, referral, motd, sportsMode } = getSettings();
  // DOIS LADOS (05/10): valores de COPY do referral por lado (AppSetting referral.
  // newUser/recommender). Defaults = bônus real vigente — o crédito pago continua
  // REFERRAL_BONUS (auth.routes); isto é o que a copy ANUNCIA, editável sem deploy.
  const refNewUser = Number(referral?.newUser) > 0 ? Number(referral.newUser) : REFERRAL_BONUS;
  const refRecommender = Number(referral?.recommender) > 0 ? Number(referral.recommender) : REFERRAL_BONUS;
  // Anti-"{{var}}" cru (bug 10/26): MOTD e shareMessage são templates editáveis no
  // admin — aqui é a ÚLTIMA porta antes do app. Vars de contexto conhecidas são
  // preenchidas; as demais ({{nome}} etc., sem usuário aqui — endpoint público)
  // viram string vazia; desconhecidas são removidas. Nunca chega "{{...}}" no device.
  // Placeholders de CHAVE SIMPLES do share ({code}/{bonus}/{link}) seguem vivos —
  // o app os resolve com o código do usuário logado (ReferralCard).
  const tplVars = { bonus: refNewUser, link: 'https://drexame.janocaminho.com.br', data: new Date().toLocaleDateString('pt-BR') };
  const cleanShare = interpolateTemplate(referral?.shareMessage ?? '', tplVars);
  const cleanMotd = (s: string) => interpolateTemplate(s, tplVars);
  res.json({
    freeSignup: grants?.freeSignup ?? 60, referralBonus: REFERRAL_BONUS,
    // 04/10: cartão/débito INLINE via Asaas (form próprio) → default true. Kill-switch:
    // AppSetting payments.cardEnabled=false (zero deploy). PIX = OpenPix + Asaas.
    cardEnabled: payments?.cardEnabled ?? true,
    // Share de indicação editável no admin (vazio = texto padrão do app).
    shareMessage: cleanShare,
    // Referral dois lados: newUser = o que o AMIGO ganha; recommender = o que QUEM
    // INDICA ganha. Landing//indique/cadastro leem daqui → copy sempre coerente.
    referral: { newUser: refNewUser, recommender: refRecommender, shareMessage: cleanShare },
    // MOTD (mensagem do dia): dialog pós-login, 1x/dia. enabled=0 = front nem mostra.
    motd: {
      enabled: motd?.enabled ? 1 : 0,
      title: cleanMotd(motd?.title ?? ''), message: cleanMotd(motd?.message ?? ''),
      ctaLabel: cleanMotd(motd?.ctaLabel ?? ''), ctaRoute: motd?.ctaRoute ?? '',
    },
    // SAÚDE ESPORTIVA (E1): kill-switch público no padrão referral — o card do Perfil só
    // existe quando o admin ligou (AppSetting sportsMode.enabled). Default false = oculto.
    sportsMode: { enabled: sportsMode?.enabled ? 1 : 0 },
  });
});
// Força-atualização (público, sem auth): app compara a versão instalada com a mínima exigida.
// `latest` vem do build-info DESTE servidor (gerado no mesmo commit do versionName do app). Antes lia o
// build.gradle pelo caminho do repositório, que não existe na imagem: caía no "1.4.15" fixo e a tela de
// atualização obrigatória anunciava uma versão que nunca existiu.
app.get('/api/app/version', (_req, res) => {
  const latestCode = Number(APP_BUILD_INFO.versionCode);
  res.json({
    latest: APP_BUILD_INFO.version || config.appLatestVersion,
    latestCode: Number.isFinite(latestCode) && latestCode > 0 ? latestCode : null,
    minRequired: config.appMinVersion,
  });
});

app.use('/api/auth', authRoutes);
// Foto do paciente: AUTENTICADA via ?t= (token na query — <img src> não envia header). Antes era
// pública por CUID (LGPD facial). requirePatientPhotoToken aceita ?t= ou header; só abre p/ o DONO do paciente
// (titular/dependente), ADMIN, ou médico que passa pelo gate KYC E tem vínculo com o paciente (revisão final, I8).
app.get('/api/patients/:id/photo', requirePatientPhotoToken, async (req, res) => {
  try {
    const id = String(req.params.id);
    const p = await prisma.patient.findUnique({ where: { id }, select: { photoUrl: true } });
    // Cache HTTP: avatares raramente mudam e o front busta com ?v=. Cache de 1 dia no ARQUIVO
    // local elimina o round-trip ao EC2 a cada render (era o "demora pra carregar a foto").
    // PRIVATE (nunca `public`/`immutable`): é resposta AUTENTICADA com dado facial — um cache compartilhado não pode
    // guardá-la e servi-la depois sem credencial (RFC 9111 §3.5; revisão final m7). ETag permanece; redirect S3
    // (URL pré-assinada que expira) usa cache curto; 404 não cacheia.
    const etag = `"${id}:${p?.photoUrl ?? 'none'}"`;
    res.setHeader('ETag', etag);
    if (req.headers['if-none-match'] === etag) { res.status(304).end(); return; }
    const { resolvePatientPhoto } = await import('./utils/storage');
    // 1) se photoUrl é um ref de storage (chave S3 ou caminho de disco), resolve
    if (p?.photoUrl && !p.photoUrl.startsWith('/api/')) {
      const r = await resolvePatientPhoto(p.photoUrl);
      if (r.kind === 'url') { res.setHeader('Cache-Control', 'private, max-age=600'); res.redirect(r.url); return; }       // S3: redireciona p/ pré-assinada (memo 13min no storage)
      if (fs.existsSync(r.file)) { res.setHeader('Cache-Control', 'private, max-age=86400'); res.sendFile(path.resolve(r.file)); return; }
    }
    // 2) fallback: procura patient-<id>.* no disco (convenção antiga + dev)
    const dir = path.resolve(config.photosDir);
    if (fs.existsSync(dir)) {
      const files = fs.readdirSync(dir).filter((f) => f.startsWith(`patient-${id}.`));
      if (files.length) { res.setHeader('Cache-Control', 'private, max-age=86400'); res.sendFile(path.join(dir, files[0])); return; }
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).type('html').send('sem foto');
  } catch { res.status(404).type('html').send('sem foto'); }
});

app.use('/api/patients', patientRoutes);
// PHQ-9/GAD-7: mesmo prefixo /api/patients — paths /:patientId/mental-screenings* não
// colidem com os /:id/* do patientRoutes (2+ segmentos). Cai aqui por fall-through.
app.use('/api/patients', mentalScreeningRoutes);
// Panorama da saúde (tela /relatorio): GET /:id/panorama — mesmo prefixo, cai aqui por fall-through.
app.use('/api/patients', panoramaRoutes);
app.use('/api/exams', examRoutes);
app.use('/api/items', itemRoutes);
app.use('/api/analyses', analysisRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/reminders', reminderRoutes);
app.use('/api/teleconsulta', teleconsultaRoutes);
app.use('/api/teleconsulta-queue', teleconsultaQueueRoutes);
app.use('/api', examRequestRoutes);
app.use('/api', consultSummaryRoutes);
app.use('/api/billing', billingRoutes);
// Webhook público do OpenPix (PIX — PAYMENT_PROVIDER=openpix). PÚBLICO como o do MP:
// a "assinatura" é a existência de Subscription PENDING + valor bater (ver rota).
app.use('/api/webhooks', openpixWebhookRoutes);
// Webhook público do Asaas (PIX/cartão — PAYMENT_PROVIDER=asaas). MESMA defesa do
// OpenPix: Subscription PENDING por payment.id + valor bater (ver rota).
app.use('/api/webhooks', asaasWebhookRoutes);
app.use('/api/labs', labsRoutes);
app.use('/api/measurements', measurementRoutes);
app.use('/api/daily-logs', dailyLogRoutes);
app.use('/api/usage', usageRoutes); // medidor de telas (painel Adoção do admin)
app.use('/api/retest', retestRoutes); // "próximo exame" do paciente (cartão da Home)
app.use('/api/preferences', preferencesRoutes); // atalhos fixados + "Para você" (plano de evolução 03/12/26)
app.use('/api/whats-new', whatsNewRoutes); // novidades da versão vindas do servidor
app.use('/api/crossings', crossingsRoutes); // exames × peso × hábitos (regras determinísticas)
app.use('/api/workout', workoutRoutes); // check-in de treino + meta semanal
app.use('/api/consult-links', consultLinkRoutes); // "Mostrar na consulta": links temporários do paciente
app.use('/api/trainer-summary', trainerRoutes); // resumo de 30 dias para personal/nutri (exames só por opt-in)
app.use('/api/emergency', emergencyRouter);
app.use('/api/body-composition', bodyCompositionRoutes);
app.use('/api/hormone-doses', hormoneDoseRoutes);
app.use('/api/glp1', glp1Routes);
app.use('/api/medications', medicationRoutes);
const swaggerMobileCss = `
  .topbar { display: none !important; }
  .swagger-ui { max-width: 100vw; overflow-x: hidden; font-family: system-ui, -apple-system, sans-serif; }
  .swagger-ui .wrapper { padding: 0 12px; max-width: 100%; box-sizing: border-box; }
  .swagger-ui .opblock .opblock-summary { flex-wrap: wrap; gap: 6px; }
  .swagger-ui .opblock .opblock-summary-path { max-width: 100%; word-break: break-all !important; font-size: 14px; }
  .swagger-ui .opblock .opblock-summary-description { word-break: break-word; font-size: 13px; }
  .swagger-ui table { table-layout: auto !important; display: block; overflow-x: auto; width: 100%; max-width: 100%; }
  .swagger-ui .code, .swagger-ui code, .swagger-ui pre { word-break: break-all !important; white-space: pre-wrap !important; font-size: 12px !important; }
  .swagger-ui .parameters-col_name { width: 100% !important; }
  .swagger-ui .parameter__name, .swagger-ui .parameter__type { word-break: break-all; }
  @media (max-width: 600px) {
    .swagger-ui .opblock-summary-method { font-size: 11px; padding: 4px 8px; }
    .swagger-ui .info { margin: 15px 0; }
    .swagger-ui .info .title { font-size: 22px; }
    .swagger-ui .btn { padding: 4px 10px; font-size: 12px; }
  }
`;
app.use('/api/public/v1', publicApiRoutes);
app.use('/api/docs', swaggerUi.serve, swaggerUi.setup({ ...openapiSpec }, { customCss: swaggerMobileCss }));
app.use('/api/admin/pharmacies', pharmacyRoutes);
app.use('/api/risk', riskRoutes);
app.use('/api/vaccines', vaccineRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/devices', deviceRoutes);
// ROTA PÚBLICA: unsubscribe/reativação de nudges por e-mail (1 clique, sem login — link no rodapé do e-mail).
// Tem que vir ANTES do mount auth-gado de /api/notifications pra funcionar sem token JWT.
app.get('/api/notifications/unsubscribe', async (req, res) => {
  const token = String(req.query.token ?? '');
  const userId = verifyUnsubToken(token);
  if (!userId) {
    res.status(404).type('html').send(emailTemplate({ title: 'Link inválido', content: '<p style="text-align:center;font-size:16px;color:#64748b;margin-top:20px">Link inválido ou expirado.</p>' }));
    return;
  }
  const enable = req.query.enable === '1' || req.query.enable === 'true';
  await prisma.user.update({ where: { id: userId }, data: { nudgeEmails: enable } }).catch(() => { /* usuário sumiu — idempotente */ });
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, nudgeEmails: true } });
  const on = !!u?.nudgeEmails;
  const first = (u?.name || '').split(' ')[0] || 'olá';
  const appUrl = `${config.webOrigin}${config.webBasePath}`;
  const toggle = `${appUrl}/api/notifications/unsubscribe?token=${encodeURIComponent(token)}&enable=${on ? '0' : '1'}`;
  const btn = (label: string) => `<a href="${appUrl}" style="display:inline-block;background:#20b2aa;color:#fff;font-size:15px;font-weight:700;padding:12px 32px;border-radius:99px;text-decoration:none">${label}</a>`;
  res.type('html').send(emailTemplate({
    title: on ? 'Avisos por e-mail reativados' : 'Avisos por e-mail desligados',
    content: on
      ? `<div style="text-align:center"><div style="font-size:48px">✅</div><h2 style="font-size:20px;color:#0f3d3a;margin:12px 0 8px">Pronto, ${first}!</h2><p style="font-size:15px;color:#51607a;line-height:1.6;margin:0 0 20px">Você voltará a receber avisos de saúde por e-mail.</p>${btn('Abrir o app')}<p style="font-size:13px;margin:18px 0 0"><a href="${toggle}" style="color:#8b9bb4;text-decoration:underline">Desligar de novo</a></p></div>`
      : `<div style="text-align:center"><div style="font-size:48px">🔕</div><h2 style="font-size:20px;color:#0f3d3a;margin:12px 0 8px">Avisos por e-mail desligados</h2><p style="font-size:15px;color:#51607a;line-height:1.6;margin:0 0 20px">Pronto, ${first}. Você não vai mais receber estes avisos por e-mail. As notificações dentro do app continuam normais.</p>${btn('Abrir o app')}<p style="font-size:13px;margin:18px 0 0"><a href="${toggle}" style="color:#8b9bb4;text-decoration:underline">Reativar avisos por e-mail</a></p></div>`,
  }));
});

app.use('/api/notifications', notificationRoutes);
app.use('/api/consulta', consultaRoutes);
app.use('/api/data', dataRoutes);
app.use('/api/admin', adminRoutes);
// Patrocínio + opiniões no admin: routers próprios (requireAuth+requireAdmin internos), sem overlap.
app.use('/api/admin', campaignAdminRoutes);
app.use('/api/admin', feedbackAdminRoutes);
app.use('/api/campaigns', campaignRoutes);
app.use('/api/feedback', feedbackRoutes);
app.use('/api/doctor', doctorRoutes);
app.use('/api/doctor', campaignDoctorRoutes); // /api/doctor/campaigns/* (sem overlap)
app.use('/api/doctor', feedbackDoctorRoutes); // /api/doctor/feedback/* (sem overlap)
// KYC do médico: POST/GET /verification — ANTES da fila, cujo doctorRouter.use(requireQueueDoctor)
// é deny-by-default e barraria (403) o médico ainda não verificado de se verificar (chicken-and-egg).
app.use('/api/doctor', doctorVerificationRoutes);
app.use('/api/doctor', teleconsultaQueueDoctorRoutes); // fila imediata: online-presence + queue/calls (sem overlap)
app.use('/api/doctor', collectionChecklistDoctorRouter); // checklist de coleta: patients/:id/checklist (sem overlap)
app.use('/api/doctor', doctorDocsRoutes); // timbrado, kits, modelos e documentos emitidos: doc-settings + patients/:id/documents (sem overlap)
app.use('/api/doctor-shares', doctorShareRoutes);
app.use('/api/my-doctors', myDoctorsRoutes); // vínculo privado paciente↔médico (§1)
app.use('/api/my-consultations', myConsultationsRoutes); // consultas registradas pelo paciente (§2)
app.use('/api/specialists', specialistsRoutes); // busca no diretório próprio (§3)
app.use('/api/collection-checklist', doctorDocsPatientRoutes); // pedidos médicos vistos pelo paciente: orders, link, done
app.use('/api/collection-checklist', collectionChecklistRoutes); // plano de coleta do paciente (T2)
app.use('/api/doctor-questions', doctorQuestionRoutes);
app.use('/api/achievements', achievementRoutes);
app.use('/api/tickets', ticketRoutes); // chamados de suporte do paciente (admin gerencia em /api/admin/tickets)
// SAÚDE ESPORTIVA (E1): perfil esportivo declarado (GET/PUT /sports/profile). Auth sempre;
// PUT ainda exige a flag global (kill-switch AppSetting sportsMode) — ver sports.routes.
app.use('/api/sports', sportsRoutes);

// ── CONVITE VIRAL DO MÉDICO (WHATSAPP MAGIC LINK) ──
// Validação pública do convite gerado pelo paciente
app.get('/api/public/doctor-invite/:token', async (req, res) => {
  try {
    const token = String(req.params.token);
    const key = `doc_invite:${token}`;
    const setting = await prisma.appSetting.findUnique({ where: { key } });
    if (!setting) {
      res.status(404).json({ error: 'not_found', message: 'Convite não encontrado ou inválido.' });
      return;
    }
    const inv = setting.value as any;
    if (inv.status === 'revoked') {
      res.status(410).json({ error: 'revoked', message: 'Este convite foi revogado pelo paciente.' });
      return;
    }
    if (inv.status === 'accepted') {
      res.status(409).json({ error: 'accepted', message: 'Este convite já foi utilizado.' });
      return;
    }
    if (new Date(inv.expiresAt).getTime() < Date.now()) {
      res.status(410).json({ error: 'expired', message: 'Este convite expirou (validade de 30 dias).' });
      return;
    }

    res.json({
      valid: true,
      patientName: inv.patientName,
      scopes: inv.scopes,
      expiresAt: inv.expiresAt,
    });
  } catch (e: any) {
    res.status(500).json({ error: 'server_error', message: e?.message });
  }
});

// Médico existente aceita o convite e se conecta ao prontuário
app.post('/api/public/doctor-invite/:token/accept', async (req, res) => {
  try {
    const token = String(req.params.token);
    const key = `doc_invite:${token}`;
    const setting = await prisma.appSetting.findUnique({ where: { key } });
    if (!setting) { res.status(404).json({ error: 'Convite não encontrado.' }); return; }

    const inv = setting.value as any;
    if (inv.status !== 'pending') { res.status(409).json({ error: `Convite ${inv.status}.` }); return; }
    if (new Date(inv.expiresAt).getTime() < Date.now()) { res.status(410).json({ error: 'Convite expirado.' }); return; }

    const { email, password } = req.body ?? {};
    if (!email || !password) { res.status(400).json({ error: 'E-mail e senha são obrigatórios.' }); return; }

    const doctor = await prisma.doctor.findFirst({ where: { email: String(email).trim().toLowerCase() } });
    if (!doctor || !doctor.passwordHash) { res.status(401).json({ error: 'Credenciais inválidas.' }); return; }

    const { comparePassword } = await import('./auth/jwt');
    const match = await comparePassword(password, doctor.passwordHash);
    if (!match) { res.status(401).json({ error: 'Credenciais inválidas.' }); return; }
    if (doctor.blocked) { res.status(403).json({ error: 'Conta médica suspensa.' }); return; }

    // Cria/reativa o vínculo de compartilhamento
    await prisma.doctorShare.upsert({
      where: { patientId_doctorId: { patientId: inv.patientId, doctorId: doctor.id } },
      update: { active: true, scopes: inv.scopes, examIds: inv.examIds, revokedAt: null },
      create: { patientId: inv.patientId, doctorId: doctor.id, scopes: inv.scopes, examIds: inv.examIds, active: true },
    });

    inv.status = 'accepted';
    inv.acceptedDoctorId = doctor.id;
    inv.acceptedAt = new Date().toISOString();
    await prisma.appSetting.update({ where: { key }, data: { value: inv } });

    const jwt = (await import('jsonwebtoken')).default;
    const docToken = jwt.sign({ doctorId: doctor.id, type: 'doctor' }, config.jwtSecret, { expiresIn: '7d' });

    res.json({
      success: true,
      token: docToken,
      doctor: { id: doctor.id, name: doctor.name, crm: doctor.crm, specialty: doctor.specialty },
      patientId: inv.patientId,
    });
  } catch (e: any) { res.status(500).json({ error: e?.message }); }
});

// Novo médico se cadastra rapidamente pelo link e já entra vinculado ao paciente
app.post('/api/public/doctor-invite/:token/register', async (req, res) => {
  try {
    const token = String(req.params.token);
    const key = `doc_invite:${token}`;
    const setting = await prisma.appSetting.findUnique({ where: { key } });
    if (!setting) { res.status(404).json({ error: 'Convite não encontrado.' }); return; }

    const inv = setting.value as any;
    if (inv.status !== 'pending') { res.status(409).json({ error: `Convite ${inv.status}.` }); return; }
    if (new Date(inv.expiresAt).getTime() < Date.now()) { res.status(410).json({ error: 'Convite expirado.' }); return; }

    const { name, crm, crmUf, email, password, specialty } = req.body ?? {};
    if (!name || !crm || !email || !password) {
      res.status(400).json({ error: 'Nome, CRM, e-mail e senha são obrigatórios.' });
      return;
    }
    // AUD-003 (main): este endpoint já emitiu JWT 7d com senha fraca e e-mail sem formato. Espelha o cadastro completo
    // (validate.ts): senha mín. 6 e e-mail válido — ANTES do lookup no CFM, para dado inválido não gastar a cota do consultaCRM.
    // CRM/UF seguem pelo `canonicalCrm` abaixo (3–7 dígitos, UF em BR_UFS, 422 CRM_INVALID).
    if (String(password).length < 6) { res.status(400).json({ error: 'Senha mínima de 6 caracteres.' }); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) { res.status(400).json({ error: 'E-mail inválido.' }); return; }

    // AUD-003 parte 1 (spec §7): CRM/UF válidos + CFM não inativo. A conta nasce 'pending' (default
    // do schema) → o token abaixo só abre o onboarding; dado de paciente só após o KYC (gate).
    // Chave CANÔNICA "numero-UF" (a mesma do cadastro principal e do lookup): variantes ("116739-sp", "116.739")
    // caem na mesma conta em vez de gerar chaves paralelas.
    const parsed = canonicalCrm(crm, crmUf);
    if (!parsed) {
      res.status(422).json({ code: 'CRM_INVALID', error: 'CRM ou UF inválidos.' });
      return;
    }
    const cfm = await lookupCfm(parsed.digits, parsed.uf).catch(() => null);
    if (cfm && cfmState(cfm.situation) === 'inactive') {
      res.status(422).json({ code: 'CRM_INACTIVE', error: `CRM consta como "${cfm.situation}" no CFM. Se for engano, contate o suporte.` });
      return;
    }

    const crmKey = parsed.key;
    const cleanEmail = String(email).trim().toLowerCase();

    // Revisão final I6b: o placeholder é reivindicado SÓ pelo CRM (antes: CRM OU e-mail, e o claim reescrevia crm/crmUf).
    // Os placeholders da busca de CRM do paciente têm e-mail PREVISÍVEL (pending-<crm>@invite.com) e qualquer paciente
    // cria um token de convite — casar por e-mail deixava um médico do CRM B sequestrar o placeholder da Dra. A (com os
    // shares dos pacientes dela) e reescrevê-lo p/ o CRM B. O CRM de uma conta existente NUNCA muda aqui.
    const [byCrm, byEmail] = await Promise.all([
      prisma.doctor.findUnique({ where: { crm: crmKey } }),
      prisma.doctor.findUnique({ where: { email: cleanEmail } }),
    ]);
    const emailInUse = () => res.status(409).json({ code: 'EMAIL_IN_USE', error: 'Este e-mail já está em uso. Fale com o suporte.' });
    const alreadyRegistered = () => res.status(409).json({ error: 'already_registered', message: 'Médico já cadastrado com este CRM ou e-mail. Faça login para continuar.' });

    const { hashPassword } = await import('./auth/jwt');
    let doctor: any;

    // Só placeholder (criado por paciente, sem senha) é reivindicável; conta real do CRM → faça login.
    if (byCrm && byCrm.passwordHash !== 'pending-invite') { alreadyRegistered(); return; }
    // O e-mail é único. Se já é de OUTRA conta: REAL → não há como usá-lo (EMAIL_IN_USE se o CRM é de um placeholder
    // reivindicável; senão "já cadastrado"); PLACEHOLDER de outro CRM → o e-mail foi digitado por um paciente (dado não
    // verificado, ou o endereço previsível pending-<crm>@invite.com) e NÃO pode bloquear o médico de verdade (m5, 2ª rodada):
    // solta o e-mail do placeholder — que não é reivindicado nem muda de CRM — e o cadastro segue.
    const emailHolder = byEmail && byEmail.id !== byCrm?.id ? byEmail : null;
    if (emailHolder) {
      if (emailHolder.passwordHash !== 'pending-invite') { if (byCrm) emailInUse(); else alreadyRegistered(); return; }
      if (!(await releasePlaceholderEmail(emailHolder))) { emailInUse(); return; }
    }

    if (byCrm) {
      doctor = await prisma.doctor.update({
        where: { id: byCrm.id },
        data: {
          name: String(name).trim(),
          email: cleanEmail,
          specialty: specialty || byCrm.specialty,
          passwordHash: await hashPassword(password),
          verificationStatus: 'pending',
        },
      });
    } else {
      doctor = await prisma.doctor.create({
        data: {
          name: String(name).trim(),
          crm: crmKey,
          crmUf: parsed.uf,
          email: cleanEmail,
          passwordHash: await hashPassword(password),
          specialty: specialty ? String(specialty).trim() : null,
        },
      });
    }

    // Cria/ativa vínculo com o paciente
    await prisma.doctorShare.upsert({
      where: { patientId_doctorId: { patientId: inv.patientId, doctorId: doctor.id } },
      update: { active: true, scopes: inv.scopes, examIds: inv.examIds, revokedAt: null },
      create: { patientId: inv.patientId, doctorId: doctor.id, scopes: inv.scopes, examIds: inv.examIds, active: true },
    });

    inv.status = 'accepted';
    inv.acceptedDoctorId = doctor.id;
    inv.acceptedAt = new Date().toISOString();
    await prisma.appSetting.update({ where: { key }, data: { value: inv } });

    const jwt = (await import('jsonwebtoken')).default;
    const docToken = jwt.sign({ doctorId: doctor.id, type: 'doctor' }, config.jwtSecret, { expiresIn: '7d' });

    res.status(201).json({
      success: true,
      token: docToken,
      doctor: { id: doctor.id, name: doctor.name, crm: doctor.crm, specialty: doctor.specialty },
      patientId: inv.patientId,
    });
  } catch (e: any) { res.status(500).json({ error: e?.message }); }
});

// ROTA PÚBLICA: médico vê o resumo compartilhado (sem login, expira em 12 horas)
app.get('/api/public/shared/:token', shareLimiter, async (req, res) => {
  const token = String(req.params.token);
  const parts = token.split('.');
  if (parts.length === 2) {
    const expires = Number(parts[1]);
    if (Date.now() > expires) {
      res.status(410).type('html').send(emailTemplate({
        title: 'Link expirado',
        content: '<p style="text-align:center;font-size:16px;color:#64748b;margin-top:20px">⏰ Este link expirou (válido por 12 horas).\nPeça ao paciente para gerar um novo.</p>',
      }));
      return;
    }
  }
  const a = await prisma.aiAnalysis.findFirst({
    // shareToken é único — NÃO filtra por type (antes exigia SUMMMARY e o relatório
    // CONSOLIDADO, que é o principal compartilhado, caía em "Link inválido").
    where: { shareToken: token },
    include: { exam: { select: { title: true, performedAt: true, sourceLab: true, patient: { select: { fullName: true } } } } },
  });
  if (!a) {
    res.status(404).type('html').send(emailTemplate({
      title: 'Link inválido',
      content: '<p style="text-align:center;font-size:16px;color:#64748b;margin-top:20px">Link inválido ou não encontrado.</p>',
    }));
    return;
  }
  // Gate por PIN (senha de 6 dígitos) — o paciente envia ao médico separadamente
  const enteredPin = String(req.query.pin ?? '');
  const pinHash = hashSharePin(enteredPin, token);
  if (!a.sharePin || pinHash !== a.sharePin) {
    res.type('html').send(pinGateHtml(req.originalUrl.replace(/\?.*$/, ''), !enteredPin));
    return;
  }
  const date = a.exam?.performedAt ? new Date(a.exam.performedAt as Date).toLocaleDateString('pt-BR') : '';
  const patientName = a.exam?.patient?.fullName ?? '';
  const lab = a.exam?.sourceLab ?? '';
  const html = (a.contentMd || '').replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/^### (.+)$/gm, '<h3 style="color:#336886;margin:20px 0 8px;font-size:16px">$1</h3>')
    .replace(/^## (.+)$/gm, '<h2 style="color:#336886;margin:24px 0 10px;font-size:18px">$1</h2>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/^- (.+)$/gm, '<li style="margin:4px 0">$1</li>')
    .replace(/^\d+\. (.+)$/gm, '<li style="margin:4px 0">$1</li>')
    .replace(/\n/g, '<br>');
  const docHtml = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Resumo de Saúde — ${patientName}</title>
    <style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:'Segoe UI',-apple-system,BlinkMacSystemFont,Arial,sans-serif;color:#15233b;background:#f1f5f9;padding:20px 16px}
    .doc{max-width:740px;margin:0 auto;background:#fff;border-radius:18px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,.06)}
    .header{background:linear-gradient(135deg,#0d9488,#0f766e);color:#fff;padding:26px 30px}
    .header h1{font-size:22px;font-weight:800}.header .sub{font-size:13px;opacity:.9;margin-top:4px}
    .body{padding:26px 30px;line-height:1.7;font-size:15px}
    .info-bar{background:#f0fdfa;border-radius:10px;padding:14px 18px;margin-bottom:22px;border-left:4px solid #0d9488;font-size:14px}
    .doctor-top-banner{background:linear-gradient(135deg,#0f766e 0%,#115e59 100%);color:#fff;padding:12px 20px;border-radius:12px;margin-bottom:20px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;box-shadow:0 2px 10px rgba(15,118,110,0.2)}
    .doctor-cta-card{margin-top:28px;padding:22px 24px;border-radius:14px;background:#f0fdfa;border:1.5px solid #99f6e4;text-align:center}
    .footer{text-align:center;padding:20px 16px;font-size:12px;color:#94a3b8;border-top:1px solid #f1f5f9}
    ul{padding-left:20px;margin:8px 0}</style></head><body>
    <div class="doc">
      <div class="header">
        <h1>Resumo de Saúde Clínico</h1>
        <div class="sub">Organizado via Dr. Exame · Compartilhado pelo paciente para apoio à consulta</div>
      </div>
      <div class="body">
        <div class="doctor-top-banner">
          <div style="display:flex;align-items:center;gap:10px;">
            <span style="font-size:24px;">🩺</span>
            <div>
              <div style="font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:0.04em;opacity:0.9;">Espaço do Médico · Dr. Exame</div>
              <div style="font-size:13.5px;font-weight:600;">Médico(a): acompanhe prontuário completo, curvas e teleconsulta.</div>
            </div>
          </div>
          <a href="https://drexame.janocaminho.com.br/doctor" target="_blank" style="background:#fff;color:#0f766e;text-decoration:none;padding:7px 16px;border-radius:999px;font-weight:800;font-size:12.5px;white-space:nowrap;display:inline-block;">
            Acessar Portal do Médico →
          </a>
        </div>

        <div class="info-bar">
          <b>Paciente:</b> ${patientName}<br>
          <b>Exame:</b> ${a.exam?.title ?? ''} — ${date}${lab ? ' • ' + lab : ''}
        </div>
        ${html}

        <div class="doctor-cta-card">
          <div style="font-size:26px;margin-bottom:6px;">👨‍⚕️🤝🔬</div>
          <h3 style="font-size:16.5px;font-weight:800;color:#0f766e;margin-bottom:6px;">Médico: centralize os exames de todos os seus pacientes</h3>
          <p style="font-size:13.5px;color:#334155;line-height:1.5;max-width:580px;margin:0 auto 16px;">
            O Dr. Exame padroniza exames de múltiplos laboratórios em gráficos comparativos automáticos. Gratuito para médicos com CRM ativo.
          </p>
          <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;">
            <a href="https://drexame.janocaminho.com.br/doctor" target="_blank" style="background:#0d9488;color:#fff;text-decoration:none;padding:9px 20px;border-radius:10px;font-weight:800;font-size:13px;display:inline-block;">
              Criar Acesso Médico Gratuito (CRM)
            </a>
            <a href="https://drexame.janocaminho.com.br/para-medicos" target="_blank" style="background:#fff;color:#0f766e;border:1px solid #0d9488;text-decoration:none;padding:9px 18px;border-radius:10px;font-weight:700;font-size:13px;display:inline-block;">
              Conhecer Recursos Clínicos
            </a>
          </div>
        </div>
      </div>
      <div class="footer">Dr. Exame • Plataforma de Inteligência Laboratorial • Link seguro criptografado expira em 12 horas</div>
    </div></body></html>`;
  res.type('html').send(docHtml);
});

// Página de entrada da senha (PIN) para o link compartilhado com o médico
function pinGateHtml(actionUrl: string, empty: boolean): string {
  return emailTemplate({
    title: 'Acesso ao resumo',
    content:
      '<div style="max-width:380px;margin:30px auto;text-align:center">' +
      '<div style="font-size:42px">🔒</div>' +
      '<p style="font-size:17px;color:#334155;margin:14px 0 4px"><b>Digite a senha de 6 dígitos</b></p>' +
      '<p style="font-size:13px;color:#94a3b8;margin:0 0 18px">O paciente envia essa senha junto com o link.</p>' +
      (empty ? '' : '<p style="color:#dc2626;font-size:13px;margin-bottom:10px">❌ Senha incorreta. Tente novamente.</p>') +
      `<form method="GET" action="${actionUrl}" style="display:flex;gap:8px;justify-content:center;align-items:center">` +
      '<input name="pin" inputmode="numeric" maxlength="6" placeholder="••••••" autofocus required ' +
      'style="font-size:24px;letter-spacing:10px;text-align:center;width:170px;padding:14px;border:2px solid #2a93b8;border-radius:12px;outline:none" />' +
      '<button type="submit" style="background:#2a93b8;color:#fff;border:none;border-radius:12px;padding:14px 22px;font-weight:700;font-size:15px;cursor:pointer">Entrar</button>' +
      '</form></div>',
  });
}

// ANDROID APP LINKS — o assetlinks.json tem que responder 200 + application/json na RAIZ do
// host (https://drexame.janocaminho.com.br/.well-known/assetlinks.json) sem redirect. O
// express.static abaixo NÃO o serve: serve-static ignora dot-diretórios por default
// (dotfiles:'ignore') → o request caía no fallback da SPA → 200 text/html → o Play Console
// marcava "domínio não verificado" (reclamação de links diretos). Rota explícita, registrada
// ANTES do static/fallback e em qualquer ambiente: em prod resolve do dist do build; em
// dev/teste/CI (sem dist), do public/ do repo (mesma fonte — o vite copia public/ pro dist).
{
  const assetlinksCandidates = [
    path.resolve(process.cwd(), '../web/dist/.well-known/assetlinks.json'),        // prod: cwd=packages/server
    path.resolve(process.cwd(), 'packages/web/dist/.well-known/assetlinks.json'),  // cwd=raiz do repo
    path.resolve(process.cwd(), '../web/public/.well-known/assetlinks.json'),      // repo/CI: dist não buildado
  ];
  const assetlinks = assetlinksCandidates.find((p) => fs.existsSync(p));
  if (assetlinks) {
    app.get('/.well-known/assetlinks.json', (_req, res) => {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600'); // SHA muda raramente; 1h é suficiente
      // dotfiles:'allow' é OBRIGATÓRIO: o send (por baixo do sendFile/static) trata
      // dot-DIRETÓRIOS (.well-known) como inexistentes por default → 404 "Not Found".
      res.sendFile(assetlinks, { dotfiles: 'allow' });
    });
  }
}

// Em produção: serve o build do front (SPA) no mesmo container (1 domínio só)
if (config.isProd) {
  // dist pode estar em dist/ (rootDir src) ou dist/src/ (rootDir .) — tenta ambos
  const candidates = [
    path.resolve(__dirname, '../../web/dist'),
    path.resolve(__dirname, '../../../web/dist'),
    path.resolve(process.cwd(), 'packages/web/dist'),
  ];
  const webDist = candidates.find((p) => fs.existsSync(p));
  if (webDist) {
    // Cache headers (padrão SPA): assets hasheados (/assets/*) são imutáveis por content-hash → 1 ano;
    // index.html NUNCA cacheia (no-store) → após cada deploy o browser pega o index fresco com os hashes novos.
    // ANTES era max-age=0 (default) → browser/CDN podiam servir index stale → entry velho → asset que sumiu → MIME error.
    app.use(express.static(webDist, {
      // index:false → a raiz "/" NÃO é respondida daqui com o index.html cru: cai no fallback abaixo,
      // que aplica o título/descrição da home (sem isto a home ficava com as tags genéricas do arquivo).
      index: false,
      setHeaders: (res, filepath) => {
        if (filepath.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        else res.setHeader('Cache-Control', 'no-store');
      },
    }));
    // SPA fallback (tudo que não for /api serve o index.html) — app.use evita o wildcard do Express 5
    app.use((req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      res.setHeader('Cache-Control', 'no-store'); // index.html nunca cacheado
      // Páginas públicas com título/descrição/og próprios (prévia de link no WhatsApp e Google).
      const seo = publicSeoFor(req.path);
      if (seo) {
        try { res.type('html').send(applyPublicSeo(fs.readFileSync(path.join(webDist, 'index.html'), 'utf8'), seo)); return; } catch { /* cai no index padrão */ }
      }
      // Caminho que não é página pública nem rota do app → 404 de verdade (antes respondia 200 com a
      // home: o Google via "página duplicada"). O HTML do app vai junto, então nada deixa de abrir.
      if (!isKnownPath(req.path)) res.status(404);
      res.sendFile(path.join(webDist, 'index.html'));
    });
  } else {
    app.use(notFound);
  }
} else {
  app.use(notFound);
}
// Sentry error handler (deve vir ANTES do errorHandler customizado) — captura exceptions no Express
// @ts-ignore — Handlers existe em runtime no @sentry/node
if (process.env.SENTRY_DSN) app.use(Sentry.Handlers.errorHandler());
app.use(errorHandler);
