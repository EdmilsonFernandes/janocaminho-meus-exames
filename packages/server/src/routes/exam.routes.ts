import { Router } from 'express';
import type { Response } from 'express';
import fs from 'fs';
import { prisma } from '../prisma';
import { requireAuth, AuthedRequest, userPatientIds, firstPatientId } from '../middleware/auth';
import { synthesizeExamTitle } from '../utils/examIdentity';
import { upload } from '../middleware/upload';
import { sha256Buffer } from '../utils/crypto';
import { isAllowedUpload } from '../utils/fileMagic';
import { saveExamFile, resolveExamFile, deleteExamFile, patientSlug, mediaTypeFromRef } from '../utils/storage';
import { parseListParams, setListHeaders } from '../utils/list';
import { audit } from '../utils/audit';
import { sendNudgeEmail } from '../utils/nudgeMail';
import { genExamCode, EXAM_INBOX_ADDRESS, inboxConfig } from '../utils/emailInbox';
import { serializeExam } from '../utils/serialize';
import { runExtraction } from '../extraction/pipeline';
import { DETOUR_KINDS, docWhat, type DetourKind } from '../extraction/docPatterns';
import type { DetourSuggestion } from '../extraction/docDetour';
import { config } from '../config';
import { chargeCredits, computeUploadCost, UPLOAD_RULES, CREDIT_COSTS } from '../utils/credits';
import { getSettings } from '../utils/settings';
import { invalidateHealthSummary } from '../analysis/hs-cache';
import { buildCurrentHealthSummary } from '../analysis/health-state';
import { buildExamNarration } from '../utils/examNarration';
import { buildExamReportPdf } from '../utils/examPdf';
import { examCrossInsights } from '../analysis/cross-insights';
import { logPaywallHit } from '../utils/paywall';

const router = Router();
router.use(requireAuth);

/** Carrega um exame SÓ se pertencer ao usuário (escopo LGPD: ID/Aquivo/DELETE/reextract).
 *  Sem isto, qualquer user autenticado lia/baixava/deletava/re-extraía exame alheio (IDOR —
 *  vazamento de PDF de laboratório com nome/CPF/valores). Mesmo guard que já existia em /attest. */
async function loadOwnedExam(req: AuthedRequest, res: Response, id: string | string[], include?: any): Promise<any | null> {
  const examId = Array.isArray(id) ? id[0] : id;
  const pids = await userPatientIds(req.userId!);
  const exam = include
    ? await prisma.exam.findUnique({ where: { id: examId }, include })
    : await prisma.exam.findUnique({ where: { id: examId } });
  if (!exam || !pids.includes(exam.patientId)) {
    res.status(404).json({ error: 'Exame não encontrado' });
    return null;
  }
  return exam;
}

// LIST (compatível com react-admin simple-rest)
router.get('/', async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const { start, take, sort, order } = parseListParams(req);
    const q = req.query as Record<string, string | undefined>;
    const headerPid = req.headers['x-patient-id'] as string | undefined;
    const activePid = (headerPid && pids.includes(headerPid)) ? headerPid : (q.patientId && pids.includes(q.patientId) ? q.patientId : undefined);
    const where: any = activePid ? { patientId: activePid } : { patientId: { in: pids } };
    if (q.kind) where.kind = q.kind;
    if (q.status) where.status = q.status;
    if (q.q) where.title = { contains: q.q, mode: 'insensitive' };
    // Documento desviado que a pessoa já cuidou (pedido → lembretes, receita → remédios) sai da lista.
    // A coluna é aditiva (30/11/26): banco sem ela → mesma lista de antes (fallback no catch abaixo).
    const HIDDEN_HANDLED = { NOT: { status: 'FAILED', detourHandledAt: { not: null } } };

    const orderBy: any =
      sort && ['title', 'performedAt', 'createdAt', 'kind', 'status'].includes(sort)
        ? { [sort]: order ?? 'desc' }
        : { performedAt: 'desc' };

    const query = (w: any) => prisma.$transaction([
      prisma.exam.count({ where: w }),
      prisma.exam.findMany({
        where: w,
        orderBy,
        skip: start,
        take,
        include: { _count: { select: { items: true } } },
      }),
    ]);
    let total: number, rows: any[];
    try {
      [total, rows] = await query({ AND: [where, HIDDEN_HANDLED] });
    } catch (e: any) {
      if (e?.code !== 'P2022') throw e;
      [total, rows] = await query(where);
    }
    setListHeaders(res, start, start + take, total);
    // Título sintetizado p/ os genéricos ("EXAMES LABORATORIAIS" → painéis reais) — display-only
    const ids = rows.map((r) => r.id);
    const panelRows = ids.length ? await prisma.examItem.findMany({ where: { examId: { in: ids } }, select: { examId: true, panel: true } }) : [];
    const panelsByExam = new Map<string, string[]>();
    for (const p of panelRows) {
      const arr = panelsByExam.get(p.examId) ?? [];
      arr.push(p.panel || '');
      panelsByExam.set(p.examId, arr);
    }
    res.json(rows.map((r) => ({ ...serializeExam(r), title: synthesizeExamTitle(r.title, panelsByExam.get(r.id) ?? []) })));
  } catch (e) {
    next(e);
  }
});

// GET ONE (com itens agrupados + último resumo)
// CÓDIGO DE ENVIO POR E-MAIL (R2): devolve (ou gera) o código ativo DO PERFIL selecionado
// (titular/dependente — o exame por e-mail tem que cair na pessoa certa) + o endereço da
// caixa. 1 código válido por perfil, 30 dias, single-use no ingest.
// ANTES do GET /:id (rota paramétrica engoliria "email-upload-code" como id).
router.get('/email-upload-code', async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const q = req.query as Record<string, string | undefined>;
    const patientId = q.patientId && pids.includes(q.patientId) ? q.patientId : (await firstPatientId(req.userId!));
    const valid = await prisma.emailUploadCode.findFirst({
      where: { userId: req.userId!, patientId, usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: { code: true, expiresAt: true },
    });
    if (valid) { res.json({ code: valid.code, expiresAt: valid.expiresAt, inbox: EXAM_INBOX_ADDRESS, enabled: !!inboxConfig() }); return; }
    const created = await prisma.emailUploadCode.create({
      data: { userId: req.userId!, patientId, code: genExamCode(), expiresAt: new Date(Date.now() + 30 * 86400000) },
      select: { code: true, expiresAt: true },
    });
    res.json({ code: created.code, expiresAt: created.expiresAt, inbox: EXAM_INBOX_ADDRESS, enabled: !!inboxConfig() });
  } catch (e) { next(e); }
});

router.get('/:id', async (req: AuthedRequest, res, next) => {
  try {
    const exam = await loadOwnedExam(req, res, req.params.id, {
      items: { orderBy: [{ panel: 'asc' }, { name: 'asc' }] },
      analyses: { where: { type: 'SUMMARY' }, orderBy: { createdAt: 'desc' }, take: 1 },
      patient: { select: { fullName: true, relationship: true } },
    });
    if (!exam) return;
    // Funil "resultado visualizado": marca a 1ª abertura do exame extraído pelo dono.
    // Best-effort e fora do caminho da resposta (não atrasa o GET nem quebra em drift).
    if (exam.status === 'EXTRACTED' && !(exam as any).firstViewedAt) {
      prisma.exam.update({ where: { id: exam.id }, data: { firstViewedAt: new Date() } }).catch(() => {});
    }
    res.json(serializeExam(exam));
  } catch (e) {
    next(e);
  }
});

// ADIAR 1º EXAME — escape honesto da tela de upload (R1/R4 da pesquisa de ativação):
// "não tenho o PDF agora" registra a intenção (Notification p/ o firstExamNudge respeitar
// janela de carência de 10d) e dispara 1 e-mail de lembrete (idempotente em 14d).
router.post('/defer-first', async (req: AuthedRequest, res, next) => {
  try {
    const u = await prisma.user.findUnique({ where: { id: req.userId! }, select: { email: true, name: true, emailVerified: true, nudgeEmails: true } });
    if (!u) { res.status(404).json({ error: 'Usuário não encontrado' }); return; }
    const recent = await prisma.notification.findFirst({
      where: { userId: req.userId!, type: 'first_exam_deferred', createdAt: { gte: new Date(Date.now() - 14 * 86400000) } },
      select: { id: true },
    });
    if (!recent) {
      await prisma.notification.create({
        data: { userId: req.userId!, type: 'first_exam_deferred', title: 'Retorno agendado', body: 'Usuário adiou o 1º exame pela tela de upload (não tinha o PDF em mãos).' },
      });
      if (u.emailVerified && u.nudgeEmails) {
        const first = (u.name || '').split(' ')[0] || 'Olá';
        void sendNudgeEmail({
          to: u.email, userId: req.userId!, firstName: first,
          title: `${first}, sem pressa — o Dr. Exame espera você`,
          body: 'Você criou sua conta mas ainda não tem o exame em mãos, e tudo bem. Quando o PDF do laboratório chegar no seu e-mail, é só abrir o app e enviar — leitura, valores e perguntas pro médico em segundos.',
        }).catch(() => { /* best-effort */ });
      }
    }
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// UPLOAD (multipart: file + patientId? + title?)
router.post('/', upload.single('file'), async (req: AuthedRequest, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'Arquivo não enviado (campo "file" obrigatório)' });
      return;
    }
    const pids = await userPatientIds(req.userId!);
    const headerPid = req.headers['x-patient-id'] as string | undefined;
    const requested = req.body.patientId as string | undefined;
    let patientId: string | null | undefined = (headerPid && pids.includes(headerPid)) ? headerPid : (requested && pids.includes(requested) ? requested : pids[0]);
    if (!patientId) patientId = await firstPatientId(req.userId!);
    if (!patientId) {
      res.status(400).json({ error: 'Nenhum paciente vinculado ao usuário' });
      return;
    }

    // COBRANÇA DE UPLOAD (por dependente, cota mensal — não devolve ao deletar exame):
    //   Premium ativo: primeiros premiumFreeQuota envios do mês = grátis; depois premiumCost cada.
    //   Free: freeCost créditos por envio (sempre).
    //   EXCEÇÃO: 1º exame do usuário é GRÁTIS (sem créditos) — bônus de boas-vindas pós-extração.
    const me = await prisma.user.findUnique({ where: { id: req.userId! }, select: { planExpiresAt: true, credits: true, firstExamBonusGranted: true } });
    const active = !!me?.planExpiresAt && me.planExpiresAt > new Date();
    // FAILED/REJECTED não consomem o "1º exame grátis": upload que a extração rejeitou
    // não pode queimar o grátis (senão o 2º envio cobra com saldo 0 → 402 na cara do novato).
    const isFirstExamEver = (await prisma.exam.count({ where: { patient: { ownerId: req.userId! }, status: { notIn: ['FAILED', 'REJECTED'] } } })) === 0;
    const now = new Date();
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const pCounter = await prisma.patient.findUnique({ where: { id: patientId }, select: { uploadMonth: true, monthlyUploadCount: true } });
    const countSoFar = pCounter?.uploadMonth === monthKey ? (pCounter?.monthlyUploadCount ?? 0) : 0;
    const uploadCost = isFirstExamEver ? 0 : computeUploadCost(active, countSoFar); // 1º exame = grátis
    if (uploadCost > 0 && (!me || me.credits < uploadCost)) {
      // BOAS-VINDAS EM ANDAMENTO: os créditos de boas-vindas só entram quando o 1º exame termina
      // de ser lido. Enquanto ele processa, o saldo é zero e o 2º envio caía na oferta de compra
      // ("compre créditos" para quem acabou de se cadastrar). Aqui não é falta de crédito: é espera.
      if (!me?.firstExamBonusGranted) {
        const inProgress = await prisma.exam.count({ where: { patient: { ownerId: req.userId! }, status: { in: ['UPLOADED', 'EXTRACTING'] } } });
        if (inProgress > 0) {
          res.status(409).json({
            error: 'first_exam_processing',
            message: 'Estamos analisando seu primeiro exame. Assim que a análise terminar, seus créditos de boas-vindas ficam disponíveis para enviar os próximos.',
            welcomeCredits: getSettings().grants?.freeSignup ?? 0,
          });
          return;
        }
      }
      const msg = active
        ? `Você já usou seus ${UPLOAD_RULES.premiumFreeQuota} envios grátis deste mês neste perfil. Para enviar mais, recarregue créditos (${uploadCost} por envio).`
        : `Para enviar um exame é preciso ${UPLOAD_RULES.freeCost} crédito. Recarregue créditos (PIX) ou assine o mensal (${UPLOAD_RULES.premiumFreeQuota} envios grátis/mês em cada perfil).`;
      logPaywallHit(req.userId!, 'UPLOAD').catch(() => {}); // 402 de upload era invisível no admin
      res.status(402).json({ error: 'no_credits_upload', message: msg, cost: uploadCost, plan: active ? 'premium' : 'free' });
      return;
    }
    const uploadCountAfter = countSoFar + 1;

    const buffer = req.file.buffer;
    // Validação por CONTEÚDO (magic bytes), não pelo Content-Type do cliente (falsificável).
    // Rejeita executável/HTML/SVG/zip-bomb fingindo ser PDF/JPG/PNG antes de salvar/servir.
    if (!isAllowedUpload(buffer)) {
      res.status(400).json({ error: 'Arquivo inválido ou corrompido. Envie um PDF, JPG ou PNG válido.' });
      return;
    }
    const fileSha256 = sha256Buffer(buffer);

    // idempotência: mesmo arquivo+paciente → devolve o exame existente
    const existing = await prisma.exam.findUnique({
      where: { patientId_fileSha256: { patientId, fileSha256 } },
    });
    if (existing) {
      res.json({ ...serializeExam(existing), duplicate: true });
      return;
    }

    // Fingerprint semântico: mesmo paciente + mesmo título + upload há <2h = provável re-envio
    // (re-export do PDF, re-scan, etc — sha diferente mas conteúdo igual).
    const recentDup = await prisma.exam.findFirst({
      where: { patientId, title: String(req.body.title || 'Exame'), status: 'EXTRACTED', createdAt: { gte: new Date(Date.now() - 2 * 3600_000) } },
      orderBy: { createdAt: 'desc' },
    });
    if (recentDup) {
      res.json({ ...serializeExam(recentDup), duplicate: true });
      return;
    }

    // sobe o arquivo (S3 em prod / disco em dev) — pasta por paciente
    const patient = await prisma.patient.findUnique({ where: { id: patientId }, select: { fullName: true } });
    const slug = patientSlug(patient?.fullName ?? 'paciente', patientId);
    const ref = await saveExamFile(buffer, slug, req.file.originalname, req.file.mimetype);

    const title = (req.body.title && String(req.body.title).trim()) || 'Exame';
    const kindRaw = req.body.kind as string | undefined;
    const kind = ['LAB_PANEL', 'IMAGING', 'OTHER'].includes(kindRaw as string)
      ? (kindRaw as any)
      : 'OTHER';
    // TRANSAÇÃO ATÔMICA: cria exame + debita créditos + atualiza contador mensal.
    // Se QUALQUER passo falhar (ex: sem créditos), tudo é desfeito (rollback) — não cria exame grátis.
    const exam = await prisma.$transaction(async (tx) => {
      const created = await tx.exam.create({
        data: {
          patientId,
          title,
          kind,
          filePath: ref,
          fileSha256,
          fileSizeBytes: buffer.length,
        },
      });
      await tx.patient.update({ where: { id: patientId }, data: { uploadMonth: monthKey, monthlyUploadCount: uploadCountAfter } });
      if (uploadCost > 0) {
        // Débito atômico: só decrementa se credits >= uploadCost (guarda no WHERE do updateMany)
        const r = await tx.user.updateMany({ where: { id: req.userId!, credits: { gte: uploadCost } }, data: { credits: { decrement: uploadCost } } });
        if (r.count === 0) throw new Error('Sem créditos suficientes pra este upload.');
        await tx.creditTransaction.create({ data: { userId: req.userId!, delta: -uploadCost, kind: 'upload', label: `Envio de exame: ${created.title}`, refId: created.id } });
      }
      return created;
    });

    // avisa se o MESMO checksum já existe em outro perfil do usuário
    const elsewhere = await prisma.exam.findFirst({
      where: { fileSha256, patientId: { not: patientId }, patient: { ownerId: req.userId! } },
      select: { id: true },
    });
    // dispara extração assíncrona (não bloqueia a resposta)
    runExtraction(exam.id).catch((e) => console.error('[upload] extração falhou:', e?.message));
    res.status(201).json({ ...serializeExam(exam), duplicateElsewhere: !!elsewhere });
  } catch (e) {
    next(e);
  }
});

// DETECTAR DUPLICATAS — agrupa exames do mesmo paciente com mesma data + título similar
router.get('/duplicates/list', async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const activePid = req.query.patientId ? String(req.query.patientId) : undefined;
    const scope = activePid && pids.includes(activePid) ? activePid : { in: pids };
    const exams = await prisma.exam.findMany({
      where: { patientId: scope, status: 'EXTRACTED' },
      select: { id: true, title: true, performedAt: true, kind: true, createdAt: true },
      orderBy: { performedAt: 'desc' },
    });
    const norm = (s: string) => s.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
    const groups: Record<string, typeof exams> = {};
    for (const e of exams) {
      const date = e.performedAt ? new Date(e.performedAt).toISOString().split('T')[0] : 's/d';
      const key = `${date}|${norm(e.title || '')}`;
      (groups[key] ??= []).push(e);
    }
    const dupes = Object.values(groups).filter((g) => g.length > 1);
    res.json({ duplicates: dupes, total: dupes.length });
  } catch (e) { next(e); }
});

// REEXTRACT
router.post('/:id/reextract', async (req: AuthedRequest, res, next) => {
  try {
    const exam = await loadOwnedExam(req, res, req.params.id);
    if (!exam) return;
    runExtraction(exam.id).catch((e) => console.error('[reextract] falhou:', e?.message));
    res.json({ ok: true, id: exam.id, status: 'EXTRACTING' });
  } catch (e) {
    next(e);
  }
});

// NARRAÇÃO DO RESUMO ("🔊 Ouvir resumo" — Feature voz por exame).
// Não gera MP3 no server: devolve o ROTEIRO pt-BR (determinístico, sem custo de IA) que o
// front fala via TTS nativo/speechSynthesis (mesma infra do "Dr. Exame fala" do HealthSummary).
// Custo: 1 crédito de chat por GERAÇÃO; replay do cache é grátis (1 geração por exame,
// persistida em rawExtraction.narration — mesmo padrão do nameAttested, sem migration).
router.post('/:id/narrate', async (req: AuthedRequest, res, next) => {
  try {
    const exam = await loadOwnedExam(req, res, req.params.id, {
      items: true,
      patient: { select: { fullName: true } },
    });
    if (!exam) return;
    if (exam.status !== 'EXTRACTED') {
      res.status(409).json({ error: 'Exame ainda não extraído — aguarde a leitura para ouvir o resumo.' });
      return;
    }
    const cached = (exam.rawExtraction as any)?.narration as { text?: string } | undefined;
    if (cached?.text) { res.json({ text: cached.text, cached: true }); return; }

    // Débito atômico ANTES de gerar (mesma regra anti-race do chat). Falta saldo → 402.
    const charged = await chargeCredits(req.userId!, CREDIT_COSTS.chat, 'narration', `Narração do resumo: ${exam.title}`, exam.id);
    if (!charged) {
      void logPaywallHit(req.userId!, 'AUDIO_SUMMARY'); // separado do resumo escrito (30/11/26)
      res.status(402).json({ error: 'insufficient_credits', message: 'Sem créditos para ouvir o resumo. Compre um pacote ou assine o mensal.' });
      return;
    }

    // Score atual do paciente (layer 2) — best-effort: sem ele a narração segue (só omite).
    let score: number | null = null;
    try { score = (await buildCurrentHealthSummary(exam.patientId)).score ?? null; } catch { /* opcional */ }

    const panels = [...new Set((exam.items as any[]).map((i) => i.panel || ''))];
    const text = buildExamNarration({
      patientName: exam.patient?.fullName ?? '',
      examTitle: synthesizeExamTitle(exam.title, panels),
      performedAt: exam.performedAt,
      items: exam.items as any[],
      score,
    });

    // Cacheia (best-effort — falha de gravação não devolve erro: o texto já foi cobrado/gerado).
    await prisma.exam.update({
      where: { id: exam.id },
      data: { rawExtraction: { ...(exam.rawExtraction ?? {}), narration: { text, generatedAt: new Date().toISOString() } } },
    }).catch(() => {});

    res.json({ text, cached: false });
  } catch (e) {
    next(e);
  }
});

// PDF PREMIUM DO EXAME ("📄 Baixar PDF" — 4 páginas p/ levar ao médico: capa com score +
// idade biológica, resumo executivo com régua, tabela completa, perguntas + plano).
// Grátis (não passa por IA — pdfkit determinístico); auth = dono do exame (loadOwnedExam).
router.get('/:id/report-pdf', async (req: AuthedRequest, res, next) => {
  try {
    const exam = await loadOwnedExam(req, res, req.params.id, {
      items: { orderBy: [{ panel: 'asc' }, { name: 'asc' }] },
      patient: { select: { fullName: true, dateOfBirth: true } },
    });
    if (!exam) return;
    if (exam.status !== 'EXTRACTED') {
      res.status(409).json({ error: 'Exame ainda não extraído — aguarde a leitura para baixar o relatório.' });
      return;
    }
    // Score + idade biológica atuais do paciente (layer 2) — best-effort: sem eles a capa segue.
    let score: number | null = null;
    let biologicalAge: number | null = null;
    try {
      const snapshot = await buildCurrentHealthSummary(exam.patientId);
      score = snapshot.score ?? null;
      biologicalAge = snapshot.biologicalAge?.age ?? null;
    } catch { /* opcionais */ }

    const pdf = await buildExamReportPdf({
      patientName: exam.patient?.fullName ?? 'Paciente',
      patientDob: exam.patient?.dateOfBirth ?? null,
      examTitle: exam.title,
      performedAt: exam.performedAt,
      sourceLab: exam.sourceLab,
      score,
      biologicalAge,
      items: exam.items as any[],
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="relatorio-${patientSlug(exam.patient?.fullName ?? 'paciente', exam.patientId)}.pdf"`);
    res.send(pdf);
  } catch (e) {
    next(e);
  }
});

// SERVE o arquivo (URL pré-assinada do S3 em prod, ou stream local em dev) — atrás de auth + posse
router.get('/:id/file', async (req: AuthedRequest, res, next) => {
  try {
    const exam = await loadOwnedExam(req, res, req.params.id);
    if (!exam || !exam.filePath) {
      res.status(404).json({ error: 'Arquivo não encontrado' });
      return;
    }
    const r = await resolveExamFile(exam.filePath);
    if (r.kind === 'url') {
      res.redirect(302, r.url as string);
    } else {
      // Foto enviada como exame (modo disco local) chegava como application/pdf → a miniatura do
      // card de falha não renderizava. Em prod o S3 já manda o tipo gravado no upload.
      res.setHeader('Content-Type', mediaTypeFromRef(exam.filePath));
      // AUD-001: arquivo órfão (sumiu do disco pós-upload) derrubava o processo inteiro —
      // stream sem error handler = uncaught exception em produção. 404 limpo no lugar.
      const stream = fs.createReadStream(r.file as string);
      stream.on('error', () => {
        if (!res.headersSent) {
          res.setHeader('Content-Type', 'application/json'); // sobrescreve o application/pdf
          res.status(404).json({ error: 'Arquivo não encontrado' });
        } else res.end();
      });
      stream.pipe(res);
    }
  } catch (e) {
    next(e);
  }
});

// DELETE
router.delete('/:id', async (req: AuthedRequest, res, next) => {
  try {
    const exam = await loadOwnedExam(req, res, req.params.id);
    if (!exam) return;
    const patientId = exam.patientId;
    // TOMBSTONE de auditoria (LGPD-safe: só metadados, NENHUM dado de saúde). Sem isto o
    // exame deletado virava invisível pro admin — investigação de crédito/fraude dependia
    // de cruzar credit_transactions na mão (caso real: user extraía 1º exame, ganhava o
    // bônus e deletava; admin não via exame nenhum). Best-effort, nunca bloqueia o delete.
    await audit('EXAM_DELETED', req, {
      targetType: 'EXAM', targetId: exam.id, actorType: 'USER', actorId: req.userId,
      before: {
        title: exam.title, kind: exam.kind, status: exam.status, patientId,
        performedAt: exam.performedAt ?? null, extractedAt: exam.extractedAt ?? null,
      },
    });
    await deleteExamFile(exam.filePath);
    await prisma.exam.delete({ where: { id: exam.id } });
    // Invalida o relatório consolidado (aiAnalysis SUMMARY do paciente) — pode ter sido gerado
    // com dados deste exame. Sem isto, o relatório ficava ÓRFÃO: paciente removia o exame
    // ("não é meu") e o relatório continuava mostrando os dados do exame removido (divergência).
    await prisma.aiAnalysis.deleteMany({ where: { patientId, type: 'SUMMARY', examId: null } }).catch(() => {});
    // + invalida o CACHE do health-summary (score/"o que mudou" do painel) — antes o TTL de
    // 5min fazia o dashboard continuar exibindo o dado do exame deleto (bug 2026-08-16).
    invalidateHealthSummary(patientId);
    res.json({ id: exam.id });
  } catch (e) {
    next(e);
  }
});

// ── DESVIO (30/11/26, ideia do dono): documento que NÃO é exame, mas tem destino útil ────────────────
// Pedido de exame → lembrete · comprovante de agendamento → lembrete da coleta · receita → remédios ·
// comprovante de vacina → Vacinas · nota fiscal/recibo → Gastos · qualquer outro documento (atestado,
// carteirinha…) → a pessoa guarda na agenda ou tira da lista.
// O GET lê o documento (IA 1×, em cache por 6 h) e devolve a lista; a pessoa CONFIRMA e o POST grava; daí
// o documento sai da lista de exames (detourHandledAt) — sem cartão vermelho de "falhou".
// Grátis: é conversão, não consumo. As regras de dado (só o que está escrito) moram em extraction/docDetour.ts.
const DETOUR_CACHE_MS = 6 * 3600_000;
const DETOUR_SENT_MAX = 15;
const DAY_MS = 86400000;
// As mesmas cinco da tela de Gastos (utils/expenseCategory.ts no web): categoria fora delas não aparece nos filtros da tela.
const EXPENSE_CATEGORIES = ['Exame', 'Consulta', 'Farmácia', 'Procedimento', 'Outro'];
const detourCache = new Map<string, { at: number; suggestion: DetourSuggestion }>();

/** Exame do usuário, em FAILED com desvio. Responde 404/409 sozinho quando não serve. */
async function loadDetourExam(req: AuthedRequest, res: Response): Promise<{ exam: any; kind: DetourKind } | null> {
  const exam = await loadOwnedExam(req, res, req.params.id);
  if (!exam) return null;
  const kind = exam.detourKind as DetourKind | null;
  if (exam.status !== 'FAILED' || !kind || !DETOUR_KINDS.includes(kind)) {
    res.status(409).json({ error: 'Este documento não tem um desvio disponível.' });
    return null;
  }
  return { exam, kind };
}

/** "AAAA-MM-DD" → meio-dia UTC desse dia (a data vale em qualquer fuso); data impossível (30/2) → null. */
function dayFromIso(v: unknown): Date | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T12:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : d;
}

/** Grava o que nasceu do documento. `sourceExamId` é coluna aditiva: banco que ainda não a tem grava sem ela. */
async function createFromDoc<T>(create: (data: Record<string, unknown>) => Promise<T>, data: Record<string, unknown>): Promise<T> {
  try {
    return await create(data);
  } catch (e: any) {
    if (e?.code !== 'P2022') throw e;
    const { sourceExamId: _omit, ...rest } = data;
    return create(rest);
  }
}

router.get('/:id/detour', async (req: AuthedRequest, res, next) => {
  try {
    const loaded = await loadDetourExam(req, res);
    if (!loaded) return;
    const { exam, kind } = loaded;
    const base = { kind, handled: !!exam.detourHandledAt, items: [], date: '', prep: '', amount: null as number | null };
    // "Outro documento" (atestado, carteirinha…) não tem lista: o app só diz o que parece ser, pelo motivo
    // gravado na leitura. Não gasta IA.
    if (kind === 'other' || exam.detourHandledAt) {
      res.json({ ...base, ...(kind === 'other' ? { what: docWhat(exam.extractionError) } : {}) });
      return;
    }
    const hit = detourCache.get(exam.id);
    let suggestion = hit && Date.now() - hit.at < DETOUR_CACHE_MS ? hit.suggestion : null;
    if (!suggestion) {
      const { textFromExamFile, suggestDetour } = await import('../extraction/docDetour');
      suggestion = await suggestDetour(kind, await textFromExamFile(exam.filePath));
      detourCache.set(exam.id, { at: Date.now(), suggestion });
    }
    res.json({ ...base, handled: false, items: suggestion.items, date: suggestion.date, prep: suggestion.prep, amount: suggestion.amount });
  } catch (e) { next(e); }
});

router.post('/:id/detour', async (req: AuthedRequest, res, next) => {
  try {
    const loaded = await loadDetourExam(req, res);
    if (!loaded) return;
    const { exam, kind } = loaded;
    if (exam.detourHandledAt) { res.status(409).json({ error: 'Você já cuidou deste documento.' }); return; }
    const body = req.body ?? {};
    // O que a pessoa confirmou na lista. Nome repetido ou fora do tamanho é ignorado.
    const norm = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
    const names: string[] = [];
    const detailOf = new Map<string, string>();
    for (const it of Array.isArray(body.items) ? body.items : []) {
      const n = norm(it?.name).slice(0, 90);
      if (n.length < 3 || names.includes(n)) continue;
      names.push(n);
      const d = norm(it?.detail).slice(0, 40);
      if (d) detailOf.set(n, d);
      if (names.length >= DETOUR_SENT_MAX) break;
    }
    const bad = (error: string) => res.status(400).json({ error });
    const dueMs = body.dueDate ? Date.parse(String(body.dueDate)) : NaN;
    const dueDate = Number.isNaN(dueMs) ? null : new Date(dueMs);
    const now = new Date();
    const sentOn = exam.createdAt.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const handled = { detourHandledAt: new Date() };
    const auditBase = { actorType: 'USER', actorId: req.userId, targetType: 'EXAM', targetId: exam.id } as const;
    /** Tudo criado → o documento sai da lista de exames e a ação entra no registro de auditoria. */
    const finish = async (after: Record<string, unknown>) => {
      await prisma.exam.update({ where: { id: exam.id }, data: handled });
      await audit('EXAM_DETOUR_APPLIED', req, { ...auditBase, after: { detourKind: kind, ...after } });
    };

    if (kind === 'prescription') {
      if (!names.length) return bad('Escolha ao menos um remédio da lista.');
      for (const name of names) {
        await createFromDoc((data) => prisma.medication.create({ data: data as any }), {
          patientId: exam.patientId, name, dosage: detailOf.get(name) || null, notes: `Da receita enviada em ${sentOn}.`, sourceExamId: exam.id,
        });
      }
      await finish({ created: names.length });
      res.json({ ok: true, kind, created: names.length, redirectTo: '/medicamentos' });
      return;
    }

    if (kind === 'vaccine') {
      if (!names.length) return bad('Escolha ao menos uma vacina da lista.');
      // Data da aplicação: a escrita no documento (por vacina) ou a que a pessoa informou — nunca uma sugerida.
      const common = dayFromIso(body.date);
      const doses = names.map((name) => {
        const written = dayFromIso(detailOf.get(name));
        return { name, date: written ?? common };
      });
      if (doses.some((x) => !x.date || x.date.getTime() > now.getTime() + DAY_MS)) return bad('Escolha a data em que a vacina foi aplicada.');
      for (const x of doses) {
        await createFromDoc((data) => prisma.vaccine.create({ data: data as any }), {
          patientId: exam.patientId, name: x.name, dateApplied: x.date, note: `Do comprovante de vacina enviado em ${sentOn}.`, sourceExamId: exam.id,
        });
      }
      await finish({ created: doses.length });
      res.json({ ok: true, kind, created: doses.length, redirectTo: '/vacinas' });
      return;
    }

    if (kind === 'expense') {
      // Valor e descrição são os que a pessoa CONFIRMOU no app (o valor lido no papel só preenche o campo).
      const description = norm(body.description).slice(0, 120);
      const amount = Number(body.amount);
      if (description.length < 3 || !Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) return bad('Digite o que foi pago e o valor.');
      // sem data no app = hoje; data digitada que não existe (30/2) é erro, não vira hoje em silêncio
      const spentDay = dayFromIso(body.date);
      if (body.date && !spentDay) return bad('A data do gasto não é válida.');
      const spentAt = spentDay ?? now;
      if (spentAt.getTime() > now.getTime() + DAY_MS) return bad('A data do gasto não pode estar no futuro.');
      const category = EXPENSE_CATEGORIES.includes(String(body.category)) ? String(body.category) : 'Outro';
      const expense = await createFromDoc((data) => prisma.expense.create({ data: data as any }), {
        ownerId: req.userId!, patientId: exam.patientId, description, category,
        amount: Math.round(amount * 100) / 100, spentAt, sourceExamId: exam.id,
      });
      await finish({ created: 1, expenseId: expense.id });
      res.json({ ok: true, kind, created: 1, redirectTo: '/despesas' });
      return;
    }

    // Lembrete: um por documento (não um por exame) — 5 exames no mesmo pedido não viram 5 avisos na agenda.
    let title: string;
    let note: string;
    if (kind === 'other') {
      // Atestado, carteirinha, RG…: o destino é a agenda da própria pessoa. O nome do lembrete é ela quem dá;
      // app antigo não manda nome → cai no "o que parece ser" do próprio documento.
      const what = (docWhat(exam.extractionError) ?? 'documento').replace(/^(o|a|um|uma)\s+/i, '');
      title = norm(body.title).slice(0, 90) || what.charAt(0).toUpperCase() + what.slice(1);
      note = `Documento guardado em ${sentOn}. Toque em "Ver documento" para abrir.`;
      if (!dueDate) return bad('Escolha a data do lembrete.');
    } else {
      const single = names.length === 1 ? names[0] : '';
      title = kind === 'booking_ticket'
        ? (single ? `Coleta de exame: ${single}` : 'Coleta de exame')
        : (single ? `Fazer: ${single}` : names.length ? `Fazer os ${names.length} exames pedidos` : 'Buscar o resultado do exame pedido');
      const listNote = names.length ? `Exames no documento: ${names.join(', ')}.` : 'O nome do exame não deu para ler no documento.';
      const prep = typeof body.prep === 'string' && body.prep.trim() ? ` Preparo: ${body.prep.trim().replace(/\s+/g, ' ').replace(/[.\s]+$/, '').slice(0, 160)}.` : '';
      note = `${listNote}${prep} Documento enviado em ${sentOn}. Depois, envie o resultado aqui no app.`;
    }
    const fallbackDays = kind === 'booking_ticket' ? 3 : 7;
    const reminder = await createFromDoc((data) => prisma.reminder.create({ data: data as any }), {
      ownerId: req.userId!,
      patientId: exam.patientId,
      title,
      dueDate: dueDate ?? new Date(Date.now() + fallbackDays * 86400000),
      note,
      type: kind === 'other' ? null : 'exame',
      sourceExamId: exam.id,
    });
    await finish({ created: 1, reminderId: reminder.id });
    res.json({ ok: true, kind, created: 1, reminderId: reminder.id, redirectTo: '/lembretes' });
  } catch (e) { next(e); }
});

// "Não quero": o documento só sai da lista de exames (o registro continua para auditoria/admin).
router.post('/:id/detour/dismiss', async (req: AuthedRequest, res, next) => {
  try {
    const loaded = await loadDetourExam(req, res);
    if (!loaded) return;
    const { exam, kind } = loaded;
    if (exam.detourHandledAt) { res.json({ ok: true }); return; }
    await prisma.exam.update({ where: { id: exam.id }, data: { detourHandledAt: new Date() } });
    await audit('EXAM_DETOUR_DISMISSED', req, { actorType: 'USER', actorId: req.userId, targetType: 'EXAM', targetId: exam.id, after: { detourKind: kind } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ATESTO de titularidade — bloqueio suave anti-fraude (nome do doc ≠ paciente)
router.post('/:id/attest', async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const exam = await prisma.exam.findUnique({ where: { id: String(req.params.id) } });
    if (!exam || !pids.includes(exam.patientId)) {
      res.status(404).json({ error: 'Exame não encontrado' });
      return;
    }
    const raw: any = exam.rawExtraction ?? {};
    if (raw.identityMatch?.method === 'cpf' && raw.identityMatch?.mismatch) {
      res.status(409).json({ error: 'cpf_mismatch', message: 'CPF do exame diverge do CPF cadastrado. Não é permitido confirmar manualmente.' });
      return;
    }
    await prisma.exam.update({
      where: { id: exam.id },
      data: { rawExtraction: { ...raw, nameAttested: true, nameAttestedAt: new Date().toISOString() } },
    });
    invalidateHealthSummary(exam.patientId);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// CRUZAMENTOS LABORATORIAIS (03/12/26) — GET /:id/cross-insights, só o DONO do exame.
// As 7 regras clínicas determinísticas (analysis/cross-insights.ts: FIB-4, HOMA-IR, ApoB vs. LDL,
// creatinina vs. cistatina, ferritina inflamatória, músculo vs. fígado, viscosidade/TRT) sobre os
// itens salvos, com o contexto do paciente (idade, sexo, reposição hormonal declarada). Zero IA.
// Contrato da tela: { items: CrossInsightItem[] }. Nunca 500: exame sem itens, sem cruzamento ou
// com falha de leitura → items: [] (a tela simplesmente não mostra a folha).
router.get('/:id/cross-insights', async (req: AuthedRequest, res) => {
  try {
    const exam = await loadOwnedExam(req, res, req.params.id);
    if (!exam) return; // 404 já escrito (exame alheio ou inexistente — mesmo guard dos outros GET)
    const items = await examCrossInsights(exam.id);
    res.json({ items });
  } catch (e: any) {
    console.error('[exams] cross-insights falhou:', e?.message);
    res.json({ items: [] });
  }
});

// TREINUOU PESADO ANTES DA COLETA? (03/12/26, frente FIT) — PATCH /:id/collection-training, só o
// DONO do exame. Corpo { value: 'yes' | 'no' | 'dont_know' | null } → Exam.collectionTraining.
// É CONTEXTO educativo (CK/TGO/creatinina sobem com exercício intenso): nunca esconde alerta nem
// normaliza valor alterado. Coluna aditiva: sem ela no banco → 503 (a tela segue sem a pergunta).
const COLLECTION_TRAINING_VALUES = new Set(['yes', 'no', 'dont_know']);
router.patch('/:id/collection-training', async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const exam = await prisma.exam.findUnique({ where: { id: String(req.params.id) }, select: { id: true, patientId: true } });
    if (!exam || !pids.includes(exam.patientId)) {
      res.status(404).json({ error: 'Exame não encontrado' });
      return;
    }
    const raw = (req.body ?? {}) as { value?: unknown };
    const value = raw.value === undefined ? null : raw.value;
    if (value !== null && !(typeof value === 'string' && COLLECTION_TRAINING_VALUES.has(value))) {
      res.status(400).json({ error: 'value deve ser yes, no, dont_know ou null.' });
      return;
    }
    try {
      await prisma.exam.update({ where: { id: exam.id }, data: { collectionTraining: value } });
    } catch (e: any) {
      if (e?.code !== 'P2022') throw e;
      res.status(503).json({ code: 'FIELD_UNAVAILABLE', error: 'Este campo ainda não está disponível. Tente mais tarde.' });
      return;
    }
    res.json({ ok: true, collectionTraining: value });
  } catch (e) {
    next(e);
  }
});

export default router;
