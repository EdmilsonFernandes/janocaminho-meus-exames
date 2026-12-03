import { Router } from 'express';
import type { Response } from 'express';
import crypto from 'crypto';
import { prisma } from '../prisma';
import { requireAuth, requirePlan, AuthedRequest, userPatientIds } from '../middleware/auth';
import { generateHealthSummary, generateConsolidatedSummary, loadExamContext } from '../analysis/health-summary';
import { streamChat, streamEmergencyOnly } from '../analysis/chat';
import { parseListParams, setListHeaders } from '../utils/list';
import { chargeCredits, refundCredits, logCredit, CREDIT_COSTS, isPremium } from '../utils/credits';
import { logAiUsage } from '../utils/aiUsage';
import { getPremiumPerks, guidelinesEnabled } from '../utils/settings';
import { guidelinesContext } from '../analysis/guidelines';
import { hashSharePin } from '../utils/crypto';
import { dedupSourceExams } from '../utils/dedup-source-exams';
import { logPaywallHit } from '../utils/paywall';
import { detectEmergency } from '@meus-exames/shared';

const router = Router();
router.use(requireAuth);

/** Carrega uma análise SÓ se pertencer ao usuário (via patientId direto ou exam.patientId).
 *  Sem isto, qualquer user autenticado lia/gerava-via-chat/compartilhava análise IA de exame
 *  alheio (IDOR — vazamento de resumo de saúde). */
async function loadOwnedAnalysis(req: AuthedRequest, res: Response, id: string | string[]): Promise<any | null> {
  const aid = Array.isArray(id) ? id[0] : id;
  const a = await prisma.aiAnalysis.findUnique({ where: { id: aid } });
  if (!a) { res.status(404).json({ error: 'Análise não encontrada' }); return null; }
  const pid = a.patientId
    ?? (a.examId ? (await prisma.exam.findUnique({ where: { id: a.examId }, select: { patientId: true } }))?.patientId : null);
  const pids = await userPatientIds(req.userId!);
  if (!pid || !pids.includes(pid)) { res.status(404).json({ error: 'Análise não encontrada' }); return null; }
  return a;
}

// CRIAR resumo de um exame (SUMMARY)
router.post('/', async (req: AuthedRequest, res, next) => {
  try {
    const { examId } = req.body ?? {};
    if (!examId) {
      res.status(400).json({ error: 'examId obrigatório' });
      return;
    }
    // IDOR guard: o exame precisa pertencer ao usuário (senão gera resumo IA de exame alheio).
    const pids = await userPatientIds(req.userId!);
    const examRow = await prisma.exam.findUnique({ where: { id: examId }, select: { rawExtraction: true, patientId: true } });
    if (!examRow || !pids.includes(examRow.patientId)) {
      res.status(404).json({ error: 'Exame não encontrado' });
      return;
    }
    // bloqueio forte anti-fraude: CPF no documento ≠ CPF cadastrado não permite atesto manual.
    const identity = (examRow?.rawExtraction as any)?.identityMatch;
    if (identity?.method === 'cpf' && identity?.mismatch) {
      res.status(403).json({ error: 'cpf_mismatch', message: 'O CPF detectado no exame diverge do CPF cadastrado neste perfil. Exclua o exame ou acione o suporte.' });
      return;
    }
    // bloqueio suave anti-fraude: nome no documento ≠ perfil exige atesto de titularidade
    const nm = (examRow?.rawExtraction as any)?.nameMatch;
    if (nm?.mismatch && !(examRow?.rawExtraction as any)?.nameAttested) {
      res.status(403).json({ error: 'name_mismatch', message: `O nome no documento (${nm.docName}) difere do perfil (${nm.profileName}). Confirme a titularidade deste exame antes de gerar a análise.` });
      return;
    }
    // 1 resumo por exame: se já existe, devolve (não gasta tokens de novo).
    // Se force=true, REGENERA (cobra de novo).
    const existing = await prisma.aiAnalysis.findFirst({ where: { examId, type: 'SUMMARY' }, orderBy: { createdAt: 'desc' } });
    if (existing && !req.body?.force) { res.json(existing); return; }
    // DÉBITO ATÔMICO ANTES da IA (anti-race — antes gate-read + charge depois).
    // PRIMEIRA LEITURA É GRÁTIS (setting firstFree.summary, default LIGADO — pesquisa ago/2026:
    // 35% dos BR já colam o exame no ChatGPT grátis; a 1ª interpretação virou commodity, cobramos
    // o trabalho EM VOLTA: histórico, família, brief, tendências). Ledger delta-0 marca "já teve o 1º".
    const firstFreeSummary = (await import('../utils/settings')).getSettings().firstFree?.summary !== 0;
    const isFirstSummary = firstFreeSummary && !(await prisma.creditTransaction.findFirst({ where: { userId: req.userId!, kind: 'ai_summary' }, select: { id: true } }));
    const summaryCost = isFirstSummary ? 0 : CREDIT_COSTS.summary;
    if (isFirstSummary) await logCredit(req.userId!, 0, 'ai_summary', 'Primeiro resumo — grátis');
    const charged = await chargeCredits(req.userId!, summaryCost, 'ai_summary', 'Resumo do exame');
    if (!charged) {
      void logPaywallHit(req.userId!, 'SUMMARY');
      res.status(402).json({ error: 'insufficient_credits', message: 'Sem créditos suficientes. Compre um pacote de créditos para gerar análises com IA.' });
      return;
    }
    let generated;
    const t0 = Date.now();
    try { generated = await generateHealthSummary(examId); }
    catch (e: any) {
      await refundCredits(req.userId!, summaryCost, 'ai_summary_refund', 'Reembolso: falha na IA (resumo)');
      void logAiUsage({ userId: req.userId!, feature: 'SUMMARY', success: false, errorCode: String(e?.message ?? e).slice(0, 200), latencyMs: Date.now() - t0 });
      throw e;
    }
    const analysis = await prisma.aiAnalysis.create({
      data: {
        examId,
        type: 'SUMMARY',
        contentMd: generated.contentMd,
        structured: generated.summary as any,
        modelUsed: generated.modelUsed,
        tokenUsage: generated.usage as any,
      },
    });
    // Uso de IA visível no admin (ai_usage_logs alimentava só leitura — nunca era escrita).
    const usage = (generated.usage ?? {}) as { promptTokens?: number; completionTokens?: number };
    void logAiUsage({
      userId: req.userId!, feature: 'SUMMARY', model: generated.modelUsed, analysisId: analysis.id,
      promptTokens: usage.promptTokens ?? 0, completionTokens: usage.completionTokens ?? 0,
      latencyMs: Date.now() - t0,
    });
    res.status(201).json(analysis);
  } catch (e: any) {
    if (!res.headersSent) next(e);
  }
});

// RESUMO CONSOLIDADO (multi-exame) — junta os últimos exames num documento único
router.post('/consolidated', async (req: AuthedRequest, res, next) => {
  try {
    const { patientId } = req.body ?? {};
    const pids = await userPatientIds(req.userId!);
    if (!patientId || !pids.includes(patientId)) {
      res.status(403).json({ error: 'Paciente inválido' });
      return;
    }
    // exames que serviram de base (mostrados no relatório + na impressão)
    const sourceExams = dedupSourceExams(await prisma.exam.findMany({
      where: { patientId, status: 'EXTRACTED' },
      orderBy: { performedAt: 'desc' },
      take: 20,
      select: { id: true, title: true, performedAt: true, sourceLab: true, kind: true },
    })).slice(0, 5);
    // dedup: se já existe resumo consolidado há menos de 1h, devolve (economiza tokens)
    const recent = await prisma.aiAnalysis.findFirst({
      where: { patientId, type: 'SUMMARY', examId: null, userMessage: null, createdAt: { gt: new Date(Date.now() - 3600_000) } },
      orderBy: { createdAt: 'desc' },
    });
    if (recent && !req.body?.force) { res.json({ ...recent, sourceExams }); return; }
    // D3 incidente 24/10 (rogerpacheco1976): consolidado cobrava 20 (e podia
    // queimar voucher) ANTES de descobrir que não havia o que consolidar —
    // paciente viu "erro da IA" com reembolso, perdendo credibilidade. Gate
    // ANTES de voucher/créditos: consolidado precisa de ITENS estruturados
    // (exame ESCANEADO sem tabela gera resumo individual por texto, mas não
    // entra no consolidado) — mensagem orienta, nunca parece falha da IA.
    const markerCount = await prisma.examItem.count({ where: { exam: { patientId, status: 'EXTRACTED' } } });
    if (markerCount === 0) {
      const hasAnyExam = await prisma.exam.count({ where: { patientId, status: 'EXTRACTED' } }) > 0;
      res.status(400).json({
        error: 'nothing_to_consolidate',
        message: hasAnyExam
          ? 'Seu exame foi lido, mas sem valores estruturados (exame escaneado, sem tabela do laboratório). O resumo individual dele funciona — para o relatório consolidado, envie um exame com valores (PDF de laboratório).'
          : 'Você ainda não tem exames lidos pelo Dr. Exame. Envie um exame (PDF ou foto) para gerar o relatório.',
      });
      return;
    }
    // PERK PREMIUM (settings): relatório consolidado INCLUÍDO no plano — sem débito. Free paga
    // créditos normalmente (nada é travado; perk liga/desliga no admin sem estado órfão).
    const premiumIncluded = getPremiumPerks().consolidatedFree && (await isPremium(req.userId!));
    // VOUCHER do relatório avulso (18/10): compra única R$9,90 = 1 relatório completo.
    // Consome ANTES dos créditos — updateMany condicional atômico (2 gerações
    // simultâneas não comem o mesmo voucher).
    let voucherUsed = false;
    if (!premiumIncluded) {
      const v = await prisma.user.updateMany({ where: { id: req.userId!, reportVouchers: { gt: 0 } }, data: { reportVouchers: { decrement: 1 } } });
      voucherUsed = v.count > 0;
      if (voucherUsed) await logCredit(req.userId!, 0, 'report_voucher', 'Relatório avulso (voucher usado)');
    }
    // DÉBITO ATÔMICO ANTES da IA (anti-race).
    const charged = premiumIncluded || voucherUsed || await chargeCredits(req.userId!, CREDIT_COSTS.consolidated, 'ai_consolidated', 'Relatório consolidado');
    if (!charged) {
      void logPaywallHit(req.userId!, 'CONSOLIDATED');
      res.status(402).json({ error: 'insufficient_credits', message: 'Sem créditos suficientes. Compre um pacote para gerar o relatório completo.' });
      return;
    }
    // Premium com o perk ligado não é debitado — mas o uso PRECISA aparecer na carteira
    // (usuário gera relatório e o extrato fica mudo = parece que não aconteceu nada).
    if (premiumIncluded) await logCredit(req.userId!, 0, 'ai_consolidated', 'Relatório consolidado — incluído no plano');
    generatingReports.set(patientId, Date.now()); // R2: visita de volta sabe que está gerando
    const t0 = Date.now();
    try {
      const { summary, contentMd, modelUsed, usage } = await generateConsolidatedSummary(patientId);
      // UPSERT: 1 resumo consolidado por paciente (atualiza o existente em vez de acumular duplicatas).
      const existing = await prisma.aiAnalysis.findFirst({ where: { patientId, type: 'SUMMARY', examId: null, userMessage: null }, orderBy: { createdAt: 'desc' } });
      const analysis = existing
        ? await prisma.aiAnalysis.update({ where: { id: existing.id }, data: { contentMd, structured: summary as any, modelUsed, tokenUsage: usage as any, createdAt: new Date() } })
        : await prisma.aiAnalysis.create({ data: { patientId, examId: null, type: 'SUMMARY', contentMd, structured: summary as any, modelUsed, tokenUsage: usage as any } });
      const u = (usage ?? {}) as { promptTokens?: number; completionTokens?: number };
      void logAiUsage({
        userId: req.userId!, feature: 'CONSOLIDATED', model: modelUsed, analysisId: analysis.id,
        promptTokens: u.promptTokens ?? 0, completionTokens: u.completionTokens ?? 0,
        latencyMs: Date.now() - t0,
      });
      res.status(201).json({ ...analysis, sourceExams });
    } catch (genErr: any) {
      void logAiUsage({ userId: req.userId!, feature: 'CONSOLIDATED', success: false, errorCode: String(genErr?.message ?? genErr).slice(0, 200), latencyMs: Date.now() - t0 });
      // IA falhou após o débito → reembolsa (premium não foi debitado — não reembolsa).
      // Voucher usado na falha volta pra conta (mesma justiça do reembolso de créditos).
      if (!premiumIncluded) {
        if (voucherUsed) await prisma.user.update({ where: { id: req.userId! }, data: { reportVouchers: { increment: 1 } } }).catch(() => {});
        else await refundCredits(req.userId!, CREDIT_COSTS.consolidated, 'ai_consolidated_refund', 'Reembolso: falha na IA (consolidado)');
      }
      // RAG: se a (re)geração falhou, devolve o ÚLTIMO relatório salvo em vez de erro
      const last = await prisma.aiAnalysis.findFirst({ where: { patientId, type: 'SUMMARY', examId: null, userMessage: null }, orderBy: { createdAt: 'desc' } });
      if (last) {
        console.warn('[consolidated] geração falhou — devolvendo último salvo:', genErr?.message);
        res.status(200).json({ ...last, sourceExams, fromCache: true, warning: 'Mostrando seu último relatório salvo (a regeração falhou: ' + (genErr?.message ?? 'erro de IA') + ').' });
        return;
      }
      throw genErr;
    } finally {
      generatingReports.delete(patientId);
    }
  } catch (e: any) {
    console.error('[consolidated] erro ao gerar:', e?.status, e?.message);
    if (!res.headersSent) {
      // 400 = problema de dados (sem exames extraídos), NÃO de IA — mensagem honesta.
      if (e?.status === 400) res.status(400).json({ error: e?.message || 'Sem exames extraídos para consolidar.' });
      else res.status(500).json({ error: 'Não foi possível gerar o relatório agora (serviço de IA). Tente novamente em instantes.' });
    }
  }
});

// R2 — registry EM MEMÓRIA de gerações em andamento: quem sai da tela durante a geração e
// volta vê "⏳ atualização sendo gerada" em vez do relatório antigo sem explicação. A IA
// roda server-side independente do cliente; o registry só informa QUEM está pendente.
const generatingReports = new Map<string, number>();

// ÚLTIMO relatório consolidado salvo (não regenera — só mostra o que já existe, economiza créditos)
router.get('/consolidated/latest', async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const patientId = String(req.query.patientId ?? '');
    if (!patientId || !pids.includes(patientId)) { res.json({ analysis: null, sourceExams: [], generating: null }); return; }
    const sourceExams = dedupSourceExams(await prisma.exam.findMany({
      where: { patientId, status: 'EXTRACTED' },
      orderBy: { performedAt: 'desc' },
      take: 20,
      select: { id: true, title: true, performedAt: true, sourceLab: true, kind: true },
    })).slice(0, 5);
    const last = await prisma.aiAnalysis.findFirst({ where: { patientId, type: 'SUMMARY', examId: null, userMessage: null }, orderBy: { createdAt: 'desc' } });
    res.json({ analysis: last, sourceExams, generating: generatingReports.get(patientId) ?? null });
  } catch (e) { next(e); }
});

// LIST (react-admin)
router.get('/', async (req: AuthedRequest, res, next) => {
  try {
    const { start, take } = parseListParams(req);
    const q = req.query as Record<string, string | undefined>;
    // IDOR guard: escopa por exames do usuário (senão lista análises de qualquer um).
    const pids = await userPatientIds(req.userId!);
    const userExamIds = (await prisma.exam.findMany({ where: { patientId: { in: pids } }, select: { id: true } })).map((e) => e.id);
    const where: any = {};
    if (q.examId) {
      where.examId = userExamIds.includes(q.examId) ? q.examId : '__none__'; // só se for do user
    } else {
      where.examId = { in: userExamIds };
    }
    if (q.type) where.type = q.type;
    const [total, rows] = await prisma.$transaction([
      prisma.aiAnalysis.count({ where }),
      prisma.aiAnalysis.findMany({ where, skip: start, take, orderBy: { createdAt: 'desc' } }),
    ]);
    setListHeaders(res, start, start + take, total);
    res.json(rows);
  } catch (e) {
    next(e);
  }
});

// GET ONE
router.get('/:id', async (req: AuthedRequest, res, next) => {
  try {
    const a = await loadOwnedAnalysis(req, res, req.params.id);
    if (!a) return;
    res.json(a);
  } catch (e) {
    next(e);
  }
});

// CHAT num resumo (thread) — streaming SSE
router.post('/:id/chat', async (req: AuthedRequest, res, next) => {
  try {
    const parent = await loadOwnedAnalysis(req, res, String(req.params.id));
    if (!parent) return;
    if (!parent.examId) {
      res.status(404).json({ error: 'Análise não encontrada' });
      return;
    }
    const message = String((req.body as any)?.message ?? '');
    if (!message) {
      res.status(400).json({ error: 'message obrigatório' });
      return;
    }

    const exam = await loadExamContext(parent.examId);
    // FEATURE C — diretrizes por tema: analitos deste exame + a pergunta do paciente. Analito fora da
    // faixa entra antes dos normais; `sources` = fontes dos cards injetados (vão ao rodapé sempre).
    const { block: guidelinesTxt, topics: guidelineTopics, sources: guidelineSources } = guidelinesContext(
      exam.items.map((i) => i.nameCanonical),
      message,
      guidelinesEnabled(),
      exam.items.filter((i) => i.flag && i.flag !== 'NORMAL').map((i) => i.nameCanonical),
    );
    const contextText =
      `Exame: ${exam.title} (${exam.kind})\n` +
      `Valores:\n${JSON.stringify(exam.items.map((i) => ({ name: i.name, value: i.valueText, ref: i.refText, flag: i.flag })), null, 2)}` +
      (exam.patient.clinicalProfile ? `\nPerfil clínico: ${exam.patient.clinicalProfile}` : '') +
      (guidelinesTxt ? `\n${guidelinesTxt}` : '');

    const prior = await prisma.aiAnalysis.findMany({
      where: { parentAnalysisId: parent.id, type: 'CHAT' },
      orderBy: { createdAt: 'asc' },
    });
    const history = prior.flatMap((t) => [
      { role: 'user' as const, content: t.userMessage ?? '' },
      { role: 'assistant' as const, content: t.contentMd },
    ]);

    // REDE DE EMERGÊNCIA (02/12/26): o chat embutido da tela do exame é a outra porta de texto livre — mesma proteção.
    const emergencyKinds = detectEmergency(message)?.kinds;

    // CRÉDITO (02/12/26, autorizado pelo dono): a tela do exame já mostrava "2 por pergunta", mas esta
    // rota nunca debitou — o chat saía de graça por aqui e custava 2 pela tela do chat. Agora vale a
    // MESMA regra de lá: débito atômico ANTES da IA (N perguntas paralelas não passam no mesmo saldo);
    // IA fora do ar ou com falha → reembolso; emergência nunca é bloqueada por falta de crédito.
    const charged = await chargeCredits(req.userId!, CREDIT_COSTS.chat, 'ai_chat', 'Chat com a IA');
    if (!charged) {
      if (emergencyKinds) {
        // Socorro não espera pagamento: sai o aviso fixo (sem IA, sem débito) e o turno fica gravado
        // com a marca de emergência.
        const texto = streamEmergencyOnly(res, emergencyKinds);
        await prisma.aiAnalysis.create({
          data: {
            examId: parent.examId,
            type: 'CHAT',
            parentAnalysisId: parent.id,
            userMessage: message,
            contentMd: texto,
            modelUsed: 'offline',
            structured: { sources: [], emergency: { kinds: emergencyKinds } } as any,
          },
        });
        console.log(`[analysis.chat] emergência sem crédito: aviso fixo entregue (${emergencyKinds.join('+')})`);
        return;
      }
      void logPaywallHit(req.userId!, 'CHAT');
      res.status(402).json({ error: 'insufficient_credits', message: 'Sem créditos para conversar. Compre um pacote de créditos.' });
      return;
    }

    let text: string; let model: string; let sources: { label: string; topic: string }[] = []; let offline: boolean | undefined;
    try {
      ({ text, model, sources = [], offline } = await streamChat({
        res, contextText, history, message, guidelineTopics, baseSources: guidelineSources,
        ...(emergencyKinds ? { emergency: { kinds: emergencyKinds } } : {}),
      }));
    } catch (e) {
      await refundCredits(req.userId!, CREDIT_COSTS.chat, 'ai_chat_refund', 'Reembolso: falha na IA (chat)');
      throw e;
    }
    if (offline) {
      // Sem IA (aviso de emergência sozinho): a pessoa pagou por uma resposta que não veio → devolve.
      await refundCredits(req.userId!, CREDIT_COSTS.chat, 'ai_chat_refund', 'Reembolso: IA indisponível (resposta sem IA)');
    }
    await prisma.aiAnalysis.create({
      data: {
        examId: parent.examId,
        type: 'CHAT',
        parentAnalysisId: parent.id,
        userMessage: message,
        contentMd: text,
        modelUsed: model,
        // fontes das diretrizes usadas: o histórico da conversa mostra o mesmo rodapé da resposta ao vivo
        structured: { sources, ...(emergencyKinds ? { emergency: { kinds: emergencyKinds } } : {}) } as any,
      },
    });
    void logAiUsage({ userId: req.userId!, feature: 'CHAT', model });
    // resposta já foi encerrada via SSE
  } catch (e) {
    if (!res.headersSent) next(e);
    else console.error('[analysis.chat] erro no stream:', e);
  }
});

// COMPARTILHAR com médico — link temporário (12h) + PIN de 6 dígitos (enviado separadamente)
router.post('/:id/share', async (req: AuthedRequest, res, next) => {
  try {
    const a = await loadOwnedAnalysis(req, res, String(req.params.id));
    if (!a) return;
    const expires = Date.now() + 12 * 60 * 60 * 1000; // 12 horas
    const token = `${crypto.randomUUID()}.${expires}`;
    const pin = String(crypto.randomInt(100000, 1000000)); // CSPRNG (não Math.random — adivinhável)
    const pinHash = hashSharePin(pin, token);
    await prisma.aiAnalysis.update({ where: { id: a.id }, data: { shareToken: token, sharePin: pinHash } });
    // base do sub-caminho (/minhasaude). WEB_BASE_PATH é a fonte; se vier vazio no container,
    // deriva do Referer da página (ela tá em /minhasaude/#/...). Sem isso o link nasce sem o
    // /minhasaude e o médico recebe 404 ("Cannot GET /api/public/shared/...").
    let base = (process.env.WEB_BASE_PATH ?? '').replace(/\/$/, '');
    if (!base) {
      const ref = req.get('referer') || req.get('referrer') || '';
      const m = ref.match(/^https?:\/\/[^/]+(\/[^/?#]+)/);
      if (m) base = m[1].replace(/\/$/, '');
    }
    const origin = process.env.WEB_ORIGIN || `${req.protocol}://${req.get('host')}`;
    const link = `${origin}${base}/api/public/shared/${token}`;
    res.json({ link, token, pin, expiresAt: new Date(expires).toISOString() });
  } catch (e) { next(e); }
});

/** Revoga um link compartilhado: limpa token + PIN → a rota pública não acha mais (acesso cortado na hora). */
router.delete('/:id/share', async (req: AuthedRequest, res, next) => {
  try {
    const a = await loadOwnedAnalysis(req, res, String(req.params.id));
    if (!a) return;
    await prisma.aiAnalysis.update({ where: { id: a.id }, data: { shareToken: null, sharePin: null } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

export default router;
