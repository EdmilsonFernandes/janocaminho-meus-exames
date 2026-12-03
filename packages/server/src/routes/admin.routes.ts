import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { requireAuth, AuthedRequest } from '../middleware/auth';
import { config, hasAsaas } from '../config';
import { postRefundExecuted, postEntries } from '../finance/ledger';
import { notifyTeleconsultaRefunded } from '../utils/teleconsultaNotify';
import { getSettings, saveSettings, getMonthlyPlan, getDoctorKycConfig, type SettingCategory } from '../utils/settings';
import { deleteExamFile, saveExamFile, resolveExamFile, saveLabLogo, mediaTypeFromRef } from '../utils/storage';
import { examFileKind } from '../utils/serialize';
import { invalidateLabsCache, slugify } from './labs.routes';
import { listBlockedDomains, addBlockedDomain, removeBlockedDomain, syncBlockedDomains } from '../utils/blockedDomains';
import { sendPushToUser, PUSH_TOPIC } from '../utils/push';
import { parseAudienceFilter, resolveAudienceUserIds, dispatchCampaign, dispatchToUsers } from '../utils/pushAudience';
import { sendEmail } from '../utils/mailer';
import { ticketReplyEmail, webUrl } from '../utils/emailTemplate';
import { upload } from '../middleware/upload';
import { audit } from '../utils/audit';
import { logCredit } from '../utils/credits';
import { getConfigRows, getActiveProvider, getChatProviderPref, AI_PROVIDERS, resolveProviderConfig, type AiProviderName } from '../llm/ai-config';
import { refreshLlm, testLlmConnection } from '../llm';
import { generateExplanation } from '../analysis/explain';
import { COMPOUND_CATALOG, UnknownCompoundError, compoundTextProblems, regenerateCompoundExplanation, saveCuratedCompound } from '../analysis/compound-explain';
import { encryptPII, decryptPII } from '../utils/crypto';
import { cpfFingerprint, maskStoredCpf, revealStoredCpf } from '../utils/cpf';
import { getSubscriptionColumnSupport } from '../utils/subscriptionCompat';
import { DEFAULT_COMMISSION_RULE } from '../finance/rules';
import { approvePayout, getAsaasBalanceCached } from '../finance/payout';
import { ensureFounderRule, FOUNDER_BPS, FOUNDER_LIMIT } from '../finance/rules';
import { payoutAutoEnabled } from '../utils/settings';
import { maskPixKey } from './doctor.routes';
import { getLastReconciliationAt } from '../jobs/reconciliation';
import { runExtraction } from '../extraction/pipeline';
import { normalizeCouponCode } from '../utils/coupons';
import { notifyDoctorKyc } from '../kyc/notify';
import { strictName } from '../kyc/decide';
import { stripDoctorTitle } from '../utils/doctorTitle';
import { publicVisitStats } from './publicVisit.routes';
import { buildSummary, buildJourney, segmentWhere, listExtras, idsSortedByPaywall, ownerTestPatterns } from './adminUser360';
import { buildDetourStats } from '../analysis/detourStats';

const router = Router();
router.use(requireAuth);

// Middleware: só admin (role = ADMIN)
const requireAdmin = async (req: AuthedRequest, res: any, next: any) => {
  const u = await prisma.user.findUnique({ where: { id: req.userId! }, select: { role: true } });
  if (!u || u.role !== 'ADMIN') { res.status(403).json({ error: 'Acesso restrito a administradores.' }); return; }
  next();
};
router.use(requireAdmin);
// Reutilizado pelos routers admin que vivem noutros arquivos (campaign/feedback.routes) —
// mesma regra, um só lugar.
export { requireAdmin };

const maskEmail = (value: string) => {
  const [name, domain] = String(value).split('@');
  if (!name || !domain) return '***';
  return `${name.slice(0, 1)}***@${domain}`;
};

// SUPORTE PII — busca por CPF sem expor CPF completo, ou por e-mail quando o suporte
// já tem o identificador da conta. Revelação do CPF completo fica em endpoint separado.
router.get('/pii/lookup', async (req: AuthedRequest, res, next) => {
  try {
    const cpfInput = String(req.query.cpf ?? '').trim();
    const emailInput = String(req.query.email ?? '').toLowerCase().trim();
    const byEmail = !cpfInput && !!emailInput;
    const hash = cpfInput ? cpfFingerprint(cpfInput) : null;
    if (cpfInput && !hash) { res.status(400).json({ error: 'CPF inválido.' }); return; }
    if (byEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput)) { res.status(400).json({ error: 'E-mail inválido.' }); return; }
    if (!hash && !byEmail) { res.status(400).json({ error: 'Informe CPF ou e-mail.' }); return; }

    const [patients, doctors] = await Promise.all([
      prisma.patient.findMany({
        where: hash ? { cpfHash: hash } : { owner: { email: { equals: emailInput, mode: 'insensitive' } } },
        take: 10,
        select: { id: true, fullName: true, relationship: true, owner: { select: { id: true, name: true, email: true } }, cpfLast4: true, cpfEncrypted: true, cpfIv: true, identityLockedAt: true },
      }),
      prisma.doctor.findMany({
        where: hash ? { cpfHash: hash } : { email: { equals: emailInput, mode: 'insensitive' } },
        take: 10,
        select: { id: true, name: true, crm: true, crmUf: true, specialty: true, email: true, cpfLast4: true, cpfEncrypted: true, cpfIv: true, identityLockedAt: true },
      }),
    ]);
    await audit(byEmail ? 'LOOKUP_PII_EMAIL' : 'LOOKUP_CPF', req, {
      targetType: 'PII',
      after: { field: byEmail ? 'email' : 'cpf', emailMasked: byEmail ? maskEmail(emailInput) : undefined, matches: patients.length + doctors.length },
    });
    res.json({
      patients: patients.map((p) => ({
        id: p.id,
        fullName: p.fullName,
        relationship: p.relationship,
        owner: p.owner,
        cpfMasked: maskStoredCpf(p),
        identityLocked: !!p.identityLockedAt,
      })),
      doctors: doctors.map((d) => ({
        id: d.id,
        name: d.name,
        crm: d.crm,
        crmUf: d.crmUf,
        specialty: d.specialty,
        email: d.email,
        cpfMasked: maskStoredCpf(d),
        identityLocked: !!d.identityLockedAt,
      })),
    });
  } catch (e) { next(e); }
});

// SUPORTE PII — revelação explícita e auditada. Não usar em telas comuns.
router.post('/pii/reveal', async (req: AuthedRequest, res, next) => {
  try {
    const targetType = String(req.body?.targetType ?? '').toUpperCase();
    const targetId = String(req.body?.targetId ?? '');
    const reason = String(req.body?.reason ?? '').trim();
    const ticketId = req.body?.ticketId ? String(req.body.ticketId) : undefined;
    if (!['PATIENT', 'DOCTOR'].includes(targetType) || !targetId) { res.status(400).json({ error: 'targetType e targetId obrigatórios.' }); return; }
    if (reason.length < 5) { res.status(400).json({ error: 'Informe o motivo/ticket para revelar CPF.' }); return; }

    const row = targetType === 'PATIENT'
      ? await prisma.patient.findUnique({ where: { id: targetId }, select: { cpfEncrypted: true, cpfIv: true, cpfLast4: true } })
      : await prisma.doctor.findUnique({ where: { id: targetId }, select: { cpfEncrypted: true, cpfIv: true, cpfLast4: true } });
    if (!row) { res.status(404).json({ error: 'Registro não encontrado.' }); return; }
    const cpf = revealStoredCpf(row);
    if (!cpf) { res.status(404).json({ error: 'CPF não cadastrado ou indisponível.' }); return; }

    await audit('REVEAL_CPF', req, {
      targetType,
      targetId,
      after: { field: 'cpf', reason, ticketId, cpfMasked: maskStoredCpf(row) },
    });
    res.json({ cpf, cpfMasked: maskStoredCpf(row), expiresAt: new Date(Date.now() + 60_000).toISOString() });
  } catch (e) { next(e); }
});

// LISTAR usuários (busca ?q= + paginação ?page=&limit= server-side; sem params mantém o total)
router.get('/users', async (req, res, next) => {
  try {
    const q = String(req.query.q ?? '').trim();
    const page = Math.max(1, Number(req.query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 20)));
    // Usuário 360 (30/11/26): contas de teste somem por padrão (isTest + contas do dono sem a
    // marca, lista em ADMIN_TEST_EMAIL_PATTERNS); `segment` = "quem estudar"; `sort`.
    const and: Prisma.UserWhereInput[] = [];
    if (q) and.push({ OR: [{ email: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }] });
    if (String(req.query.includeTest ?? '') !== '1') {
      and.push({ isTest: false });
      for (const pat of ownerTestPatterns()) and.push({ NOT: { email: { contains: pat, mode: 'insensitive' } } });
    }
    const seg = await segmentWhere(req.query.segment);
    if (seg) and.push(seg);
    const where: Prisma.UserWhereInput = and.length ? { AND: and } : {};
    const sort = String(req.query.sort ?? '');
    const userSelect = { id: true, email: true, name: true, role: true, credits: true, planExpiresAt: true, createdAt: true, termsAcceptedAt: true, termsVersion: true, termsUrl: true, blocked: true, mfaEnabled: true, emailVerified: true, lastActiveDay: true } as const;
    const pageRows = async () => {
      if (sort === 'paywall') {
        const ids = (await idsSortedByPaywall(where)).slice((page - 1) * limit, page * limit);
        const rows = await prisma.user.findMany({ where: { id: { in: ids } }, select: userSelect });
        const pos = new Map(ids.map((id, i) => [id, i]));
        return rows.sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0));
      }
      const orderBy: Prisma.UserOrderByWithRelationInput[] = sort === 'lastActive'
        ? [{ lastActiveDay: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }]
        : [{ createdAt: 'desc' }];
      return prisma.user.findMany({ where, select: userSelect, orderBy, skip: (page - 1) * limit, take: limit });
    };
    const [rows, total, examCount, subCount, approvedRevenue] = await Promise.all([
      pageRows(),
      prisma.user.count({ where }),
      prisma.exam.count(),
      prisma.subscription.count(),
      prisma.subscription.aggregate({ where: { status: 'APPROVED' }, _sum: { amount: true } }),
    ]);
    const extras = await listExtras(rows);
    // patientId/foto/dependentes: 1 query p/ todos os titulares da página (sem N+1).
    // Dependentes visíveis no admin desde 13/10 — caso "Claiza": esposa-dependente
    // invisível gerou falso mistério de usuário sumido. patients[0] = titular (createdAt asc).
    const ownerIds = rows.map((u) => u.id);
    const allPatients = ownerIds.length
      ? await prisma.patient.findMany({ where: { ownerId: { in: ownerIds } }, select: { id: true, ownerId: true, fullName: true, relationship: true, photoUrl: true, createdAt: true }, orderBy: { createdAt: 'asc' } })
      : [];
    const byOwner = new Map<string, typeof allPatients>();
    for (const p of allPatients) {
      const list = byOwner.get(p.ownerId) ?? [];
      list.push(p);
      byOwner.set(p.ownerId, list);
    }
    const users = rows.map((u) => {
      const fam = byOwner.get(u.id) ?? [];
      const main = fam[0];
      const x = extras.get(u.id);
      return {
        ...u,
        patientId: main?.id ?? null,
        hasPhoto: !!main?.photoUrl,
        dependents: fam.slice(1).map((d) => ({ fullName: d.fullName, relationship: d.relationship, createdAt: d.createdAt })),
        paywallHits: x?.paywallHits ?? 0,
        purchased: x?.purchased ?? false,
        stageKey: x?.stageKey ?? null,
      };
    });
    res.json({ users, total, page, limit, hasMore: page * limit < total, stats: { users: total, exams: examCount, subscriptions: subCount, revenue: approvedRevenue._sum.amount ?? 0 } });
  } catch (e) { next(e); }
});

// USUÁRIO 360 (30/11/26) — ficha de uma conta: funil, KPIs, monetização (summary) e a
// jornada por dia (sessões com telas+duração e eventos). Abrir fica no AuditLog.
router.get('/users/:id/summary', async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const data = await buildSummary(id);
    if (!data) { res.status(404).json({ error: 'Usuário não encontrado.' }); return; }
    void audit('ADMIN_VIEW_JOURNEY', req, { targetType: 'USER', targetId: id });
    res.json(data);
  } catch (e) { next(e); }
});

router.get('/users/:id/journey', async (req: AuthedRequest, res, next) => {
  try {
    const data = await buildJourney(String(req.params.id), req.query.before, req.query.days);
    if (!data) { res.status(404).json({ error: 'Usuário não encontrado.' }); return; }
    res.json(data);
  } catch (e) { next(e); }
});

// USO DE IA — quem gasta, quanto, quais transações (drill-down no admin)
router.get('/credit-usage', async (req, res, next) => {
  try {
    const users = await prisma.user.findMany({
      select: {
        id: true, email: true, name: true, credits: true,
        // Dono 26/10: foto do paciente titular no admin de uso (mesma régua do UsersTab).
        patients: { select: { id: true, photoUrl: true, relationship: true }, take: 2 },
        creditTransactions: {
          orderBy: { createdAt: 'desc' },
          take: 50, // últimas 50 por usuário (drill-down)
          select: { id: true, delta: true, kind: true, label: true, createdAt: true },
        },
      },
      orderBy: { credits: 'desc' },
    });
    const rows = users
      .map((u) => {
        const titular = u.patients?.find((p) => p.relationship === 'Titular') ?? u.patients?.[0] ?? null;
        return {
          userId: u.id,
          email: u.email,
          name: u.name,
          credits: u.credits,
          patientId: titular?.id ?? null,
          hasPhoto: !!titular?.photoUrl,
          totalSpent: u.creditTransactions.filter((t) => t.delta < 0).reduce((s, t) => s + Math.abs(t.delta), 0),
          totalEarned: u.creditTransactions.filter((t) => t.delta > 0).reduce((s, t) => s + t.delta, 0),
          txCount: u.creditTransactions.length,
          lastTxAt: u.creditTransactions[0]?.createdAt?.toISOString() ?? null,
          transactions: u.creditTransactions.map((t) => ({ ...t, createdAt: t.createdAt.toISOString() })),
        };
      })
      .filter((r) => r.txCount > 0); // só quem tem movimento

    // Ordenação padrão: quem transacionou mais recentemente vem primeiro!
    rows.sort((a, b) => {
      const ta = a.lastTxAt ? new Date(a.lastTxAt).getTime() : 0;
      const tb = b.lastTxAt ? new Date(b.lastTxAt).getTime() : 0;
      return tb - ta;
    });

    res.json({ users: rows });
  } catch (e) { next(e); }
});

// LISTAR pagamentos (filtros ?status=&type=&q= + paginação ?page=; sem params = compatível)
router.get('/payments', async (req, res, next) => {
  try {
    const subscriptionColumns = await getSubscriptionColumnSupport();
    const page = Math.max(1, Number(req.query.page ?? 1));
    const take = 20;
    const status = String(req.query.status ?? '').trim();
    const type = String(req.query.type ?? '').trim(); // 'mensal' | 'creditos'
    const q = String(req.query.q ?? '').trim();
    const where: any = {};
    if (status) where.status = status;
    if (type === 'mensal') where.periodDays = { gt: 0 };
    else if (type === 'creditos') where.periodDays = 0;
    if (q) where.user = { OR: [{ email: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }] };
    const [subs, total] = await Promise.all([
      prisma.subscription.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * take,
        take,
        select: {
          id: true,
          userId: true,
          mpPaymentId: true,
          mpPreferenceId: true,
          amount: true,
          periodDays: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          ...(subscriptionColumns.hasRawWebhook ? { rawWebhook: true } : {}),
          user: { select: { email: true, name: true } },
        },
      }),
      prisma.subscription.count({ where }),
    ]);
    res.json({ payments: subs, total, page, hasMore: page * take < total });
  } catch (e) { next(e); }
});

// CONFIG — leitura (tudo do banco: creditCosts/uploadRules/grants/shares/plans/creditPacks/premium/founder)
router.get('/config', (_req, res) => {
  const s = getSettings();
  res.json({ ...s, plans: { monthly: { ...getMonthlyPlan(), credits: s.grants.monthly } } });
});

// CONFIG — atualizar (PERSISTE no banco via saveSettings). Dois formatos:
//  1) numérico flat (legado): { category: 'creditCosts', chat: 2, ... }
//  2) objeto/array (novas categorias): { category: 'plans', value: {...} } — substitui a categoria
// Validações server-side: preço > 0; packs com id/créditos/preço > 0; founder.price ≤ plano.
const NUMERIC_CATEGORIES = ['creditCosts', 'uploadRules', 'grants', 'shares', 'guidelines', 'chatEconomy', 'sportsMode', 'doctorKyc', 'sponsorAds', 'feedback'];
const OBJECT_CATEGORIES = ['plans', 'premium', 'founder', 'creditPacks', 'badges', 'motd', 'referral', 'whatsNew'];
router.patch('/config/costs', async (req, res, next) => {
  try {
    const category = String(req.body?.category);
    if (NUMERIC_CATEGORIES.includes(category)) {
      const patch: Record<string, number> = {};
      for (const [k, v] of Object.entries(req.body ?? {})) {
        if (k === 'category') continue;
        const n = Number(v);
        if (!isNaN(n)) patch[k] = n;
      }
      if (Object.keys(patch).length === 0) { res.status(400).json({ error: 'Nenhum valor numérico válido enviado.' }); return; }
      // KYC do médico: prazo dos legados e auto-aprovação decidem quem pode atender → validar + auditar.
      let kycBefore: ReturnType<typeof getDoctorKycConfig> | null = null;
      if (category === 'doctorKyc') {
        const bad = (msg: string) => res.status(400).json({ code: 'KYC_CONFIG_INVALID', error: msg });
        const unknown = Object.keys(patch).filter((k) => k !== 'legacyGraceUntilMs' && k !== 'autoApprove');
        if (unknown.length) { bad(`Campo desconhecido em doctorKyc: ${unknown.join(', ')}.`); return; }
        if ('autoApprove' in patch && patch.autoApprove !== 0 && patch.autoApprove !== 1) { bad('autoApprove deve ser 0 ou 1.'); return; }
        if ('legacyGraceUntilMs' in patch) {
          const ms = patch.legacyGraceUntilMs;
          if (ms !== 0 && !(Number.isInteger(ms) && ms > Date.now() && ms < Date.UTC(2100, 0, 1))) {
            bad('legacyGraceUntilMs deve ser 0 (sem prazo) ou uma data futura em milissegundos.'); return;
          }
        }
        kycBefore = getDoctorKycConfig();
      }
      const s = await saveSettings(category as SettingCategory, patch);
      if (kycBefore) await audit('KYC_CONFIG_CHANGED', req, { targetType: 'SETTINGS', targetId: 'doctorKyc', before: kycBefore, after: getDoctorKycConfig() });
      console.log('[admin] config atualizada (persistida no banco):', category, patch);
      res.json({ ...s, plans: { monthly: { ...getMonthlyPlan(), credits: s.grants.monthly } } });
      return;
    }
    if (OBJECT_CATEGORIES.includes(category)) {
      const value = req.body?.value;
      if (category === 'plans') {
        const price = Number(value?.monthly?.price);
        if (!Number.isFinite(price) || price <= 0) { res.status(400).json({ error: 'Preço mensal inválido (deve ser > 0).' }); return; }
      }
      if (category === 'creditPacks') {
        if (!Array.isArray(value) || !value.length || !value.every((p: any) => p?.id && Number(p.credits) > 0 && Number(p.price) > 0)) {
          res.status(400).json({ error: 'Pacotes inválidos: cada um precisa de id, créditos > 0 e preço > 0.' }); return;
        }
      }
      if (category === 'founder') {
        const price = Number(value?.price);
        if (Number(value?.enabled) === 1 && (!Number.isFinite(price) || price <= 0 || price >= getMonthlyPlan().price)) {
          res.status(400).json({ error: `Preço fundador inválido: deve ser > 0 e MENOR que o preço cheio (R$ ${getMonthlyPlan().price.toFixed(2).replace('.', ',')}).` }); return;
        }
        if (Number(value?.limit) < Number(value?.used ?? 0)) { res.status(400).json({ error: 'Limite fundador menor que as vagas já usadas.' }); return; }
      }
      // "Novidades do Dr. Exame" (plano de evolução 03/12/26): { id, items: [{ title, body?, route? }] }.
      // A forma é conferida aqui; título, rota externa e repetição são limpos no GET /api/whats-new.
      if (category === 'whatsNew') {
        if (!value || typeof value !== 'object' || Array.isArray(value) || (value.items !== undefined && !Array.isArray(value.items))) {
          res.status(400).json({ error: 'Novidades inválidas: envie { id, items: [ { title, body?, route? } ] }.' }); return;
        }
      }
      const s = await saveSettings(category as SettingCategory, value, true);
      console.log('[admin] config atualizada (persistida no banco):', category, JSON.stringify(value));
      res.json({ ...s, plans: { monthly: { ...getMonthlyPlan(), credits: s.grants.monthly } } });
      return;
    }
    res.status(400).json({ error: `category inválida. Numéricas: ${NUMERIC_CATEGORIES.join('|')}. Objeto: ${OBJECT_CATEGORIES.join('|')}.` });
  } catch (e) { next(e); }
});

// ===== IA — config do provedor (banco, editável aqui na aba IA) =====
// Resposta EFETIVA (banco → .env → default): mostra o que TÁ RODANDO (baseURL/modelo/chave mascarada),
// mesmo quando NÃO há linha no banco (cai no .env). A chave nunca vem completa — só •••• + últimos 4.
function aiConfigResponse() {
  const active = getActiveProvider();
  const providers = AI_PROVIDERS.map((p) => {
    const eff = resolveProviderConfig(p);
    const keyMasked = eff.apiKey ? (eff.apiKey.length <= 4 ? '••••' : '••••' + eff.apiKey.slice(-4)) : null;
    return { provider: p, active: p === active, baseURL: eff.baseURL ?? null, model: eff.model, keyMasked };
  });
  return { activeProvider: active, chatProvider: getChatProviderPref(), providers };
}

// GET: os 3 providers com a chave MASCARADA (••••1234) + roteamento do chat + uso do dia.
router.get('/ai-config', async (_req, res) => {
  let usageToday: Array<{ model: string; requests: number; errors: number }> = [];
  try {
    const start = new Date(); start.setUTCHours(0, 0, 0, 0);
    const rows = await prisma.aiUsageLog.groupBy({ by: ['model'], where: { createdAt: { gte: start } }, _count: { _all: true } });
    const errs = await prisma.aiUsageLog.groupBy({ by: ['model'], where: { createdAt: { gte: start }, success: false }, _count: { _all: true } });
    const errMap = new Map(errs.map((e) => [e.model, e._count._all]));
    usageToday = rows.map((r) => ({ model: r.model, requests: r._count._all, errors: errMap.get(r.model) ?? 0 }));
  } catch { /* meter best-effort */ }
  res.json({ ...aiConfigResponse(), usageToday });
});

// PATCH: define o provider ativo + (opcional) chave/baseURL/modelo.
//   Transação garante exatamente 1 linha active=true. apiKey vazio = mantém a chave existente.
//   Chave cifrada AES-256-GCM (encryptPII). refreshLlm() reconstrói o adapter em runtime.
router.patch('/ai-config', async (req, res, next) => {
  try {
    const provider = String(req.body?.provider ?? '').toLowerCase();
    const hasProvider = AI_PROVIDERS.includes(provider as AiProviderName);
    const hasChatRouting = 'chatProvider' in (req.body ?? {});
    if (!hasProvider && !hasChatRouting) {
      res.status(400).json({ error: 'provider inválido. Use anthropic | openai | gemini.' }); return;
    }
    const p = provider as AiProviderName;
    const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
    const baseURL = typeof req.body?.baseURL === 'string' ? req.body.baseURL.trim() : undefined;
    const model = typeof req.body?.model === 'string' ? req.body.model.trim() : undefined;

    // chatProvider (17/11): roteia o CHAT p/ um provider próprio (AppSetting aiRouting).
    // '' ou null = mesmo do motor. Painel → seletor "💬 Chat atendido por".
    if (hasChatRouting) {
      const cpRaw = req.body.chatProvider;
      const cp = (cpRaw === null || cpRaw === '') ? null : String(cpRaw).toLowerCase();
      if (cp !== null && !AI_PROVIDERS.includes(cp as AiProviderName)) {
        res.status(400).json({ error: 'chatProvider inválido. Use anthropic | openai | gemini ou vazio.' }); return;
      }
      await prisma.appSetting.upsert({
        where: { key: 'aiRouting' },
        create: { key: 'aiRouting', value: { chatProvider: cp } },
        update: { value: { chatProvider: cp } },
      });
    }

    const before = { activeProvider: getActiveProvider(), providers: getConfigRows() };

    if (hasProvider) {
    const existing = await prisma.aiProviderConfig.findUnique({ where: { provider: p } });
    let apiKeyEnc = existing?.apiKeyEnc ?? null;
    let apiKeyIv = existing?.apiKeyIv ?? null;
    if (apiKey) { const enc = encryptPII(apiKey); if (enc) { apiKeyEnc = enc.enc; apiKeyIv = enc.iv; } }

    // activate:false (17/11) = salvar chave/modelo SEM trocar o provider ativo — necessário
    // pra preencher a chave de um BACKUP (gemini/openai) pelo painel sem virar o motor da
    // extração por acidente. Default true = comportamento antigo (salvar e ativar).
    const activate = req.body?.activate !== false;
    await prisma.$transaction([
      ...(activate ? [prisma.aiProviderConfig.updateMany({ where: { active: true }, data: { active: false } })] : []),
      prisma.aiProviderConfig.upsert({
        where: { provider: p },
        update: { ...(activate ? { active: true } : {}), apiKeyEnc, apiKeyIv, ...(baseURL !== undefined ? { baseURL: baseURL || null } : {}), ...(model !== undefined ? { model: model || null } : {}) },
        create: { provider: p, active: activate, apiKeyEnc, apiKeyIv, baseURL: baseURL || null, model: model || null },
      }),
    ]);
    }

    await refreshLlm();
    await audit('UPDATE_AI_CONFIG', req, { targetType: 'AI_CONFIG', before, after: { activeProvider: getActiveProvider(), providers: getConfigRows() } });
    console.log('[admin] config de IA atualizada (banco):', p);
    res.json(aiConfigResponse());
  } catch (e) { next(e); }
});

// POST /test: testa a conexão (override do body → config salva → env). NÃO persiste.
router.post('/ai-config/test', async (req, res, next) => {
  try {
    const provider = String(req.body?.provider ?? '').toLowerCase();
    if (!AI_PROVIDERS.includes(provider as AiProviderName)) {
      res.status(400).json({ error: 'provider inválido. Use anthropic | openai | gemini.' }); return;
    }
    const override: { apiKey?: string; baseURL?: string; model?: string } = {};
    if (typeof req.body?.apiKey === 'string' && req.body.apiKey.trim()) override.apiKey = req.body.apiKey.trim();
    if (typeof req.body?.baseURL === 'string' && req.body.baseURL.trim()) override.baseURL = req.body.baseURL.trim();
    if (typeof req.body?.model === 'string' && req.body.model.trim()) override.model = req.body.model.trim();
    const result = await testLlmConnection(provider as AiProviderName, override);
    res.json(result);
  } catch (e) { next(e); }
});

// ===== IA — catálogo de MODELOS por provedor (dropdown editável, não hardcoded) =====
// GET: lista (opcional ?provider=anthropic|openai|gemini).
router.get('/ai-models', async (req, res, next) => {
  try {
    const provider = String(req.query.provider ?? '');
    const rows = await prisma.aiModel.findMany({
      where: provider ? { provider } : {},
      orderBy: [{ provider: 'asc' }, { sort: 'asc' }, { label: 'asc' }],
    });
    res.json(rows);
  } catch (e) { next(e); }
});

// POST: adiciona um modelo. body: { provider, model, label? }. Unique (provider+model) → 409 se já existe.
router.post('/ai-models', async (req, res, next) => {
  try {
    const provider = String(req.body?.provider ?? '').toLowerCase();
    const model = String(req.body?.model ?? '').trim();
    const label = String(req.body?.label ?? '').trim() || model;
    if (!AI_PROVIDERS.includes(provider as AiProviderName) || !model) {
      res.status(400).json({ error: 'Envie { provider, model, label? }. provider ∈ anthropic|openai|gemini.' }); return;
    }
    const p = provider as AiProviderName;
    let created;
    try {
      created = await prisma.aiModel.create({ data: { provider: p, model, label } });
    } catch (e: any) {
      if (e?.code === 'P2002') { res.status(409).json({ error: 'Esse modelo já existe pra esse provedor.' }); return; }
      throw e;
    }
    await audit('CREATE_AI_MODEL', req, { targetType: 'AI_MODEL', after: { provider: p, model, label } });
    console.log('[admin] modelo de IA adicionado:', p, model);
    res.status(201).json(created);
  } catch (e) { next(e); }
});

// DELETE: remove um modelo do catálogo (id).
router.delete('/ai-models/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const row = await prisma.aiModel.findUnique({ where: { id } });
    if (!row) { res.status(404).json({ error: 'Modelo não encontrado.' }); return; }
    await prisma.aiModel.delete({ where: { id } });
    await audit('DELETE_AI_MODEL', req, { targetType: 'AI_MODEL', before: { provider: row.provider, model: row.model, label: row.label } });
    console.log('[admin] modelo de IA removido:', row.provider, row.model);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ===== IA — CACHE DE EXPLICAÇÕES (exam_knowledge) =====
// Explicações leigas de exames/analitos (geradas por IA, reaproveitadas no /items/explain).
// Admin pode buscar/editar (vira source='curated')/regenerar/deletar.
// GET: lista (opcional ?q=busca &source=ai|curated), ordenada pelo mais recente.
router.get('/exam-knowledge', async (req, res, next) => {
  try {
    const q = String(req.query.q ?? '').trim();
    const source = String(req.query.source ?? '').trim();
    const where: any = {};
    if (source) where.source = source;
    if (q) where.OR = [
      { nameKey: { contains: q, mode: 'insensitive' } },
      { nameDisplay: { contains: q, mode: 'insensitive' } },
      { titulo: { contains: q, mode: 'insensitive' } },
    ];
    const rows = await prisma.examKnowledge.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 500 });
    res.json(rows);
  } catch (e) { next(e); }
});

// POST /:id/regenerate — recria a explicação via IA (reaproveita o nameDisplay salvo).
router.post('/exam-knowledge/:id/regenerate', async (req, res, next) => {
  try {
    const row = await prisma.examKnowledge.findUnique({ where: { id: String(req.params.id) } });
    if (!row) { res.status(404).json({ error: 'Explicação não encontrada.' }); return; }
    await generateExplanation(row.nameDisplay, row.locale);
    const fresh = await prisma.examKnowledge.findUnique({ where: { nameKey_locale: { nameKey: row.nameKey, locale: row.locale } } });
    await audit('REGENERATE_EXAM_KNOWLEDGE', req, { targetType: 'EXAM_KNOWLEDGE', targetId: row.id, after: fresh });
    res.json(fresh);
  } catch (e) { next(e); }
});

// ── Radar Hormonal: curadoria das explicações de composto (compound_knowledge) ──
// GET: os 13 do catálogo, com o texto atual (ou pendente). PATCH: salva revisão humana
// (source='curated', sobrevive a bump de prompt). POST regenerate: IA de novo, em 2º plano
// (leva 1–2 min; o proxy corta em 60s).
router.get('/compound-knowledge', async (_req, res, next) => {
  try {
    const rows = await prisma.compoundKnowledge.findMany({ select: { compoundKey: true, source: true, promptVersion: true, sections: true, updatedAt: true } });
    const byKey = new Map(rows.map((r) => [r.compoundKey, r]));
    res.json(Object.entries(COMPOUND_CATALOG).map(([key, fact]) => {
      const row = byKey.get(key);
      return { key, name: fact.name, source: row?.source ?? null, updatedAt: row?.updatedAt ?? null, sections: row?.sections ?? null, problems: row ? compoundTextProblems(row.sections as any) : [] };
    }));
  } catch (e) { next(e); }
});

router.patch('/compound-knowledge/:key', async (req, res, next) => {
  try {
    const key = String(req.params.key);
    const out = await saveCuratedCompound(key, (req.body as any)?.sections ?? {});
    await audit('UPDATE_COMPOUND_KNOWLEDGE', req, { targetType: 'COMPOUND_KNOWLEDGE', targetId: key, after: { problems: out.problems } });
    res.json({ ok: true, problems: out.problems });
  } catch (e) {
    if (e instanceof UnknownCompoundError) { res.status(404).json({ error: 'Composto não encontrado.' }); return; }
    next(e);
  }
});

router.post('/compound-knowledge/:key/regenerate', async (req, res, next) => {
  try {
    const key = String(req.params.key);
    if (!Object.prototype.hasOwnProperty.call(COMPOUND_CATALOG, key)) { res.status(404).json({ error: 'Composto não encontrado.' }); return; }
    await audit('REGENERATE_COMPOUND_KNOWLEDGE', req, { targetType: 'COMPOUND_KNOWLEDGE', targetId: key });
    void regenerateCompoundExplanation(key).catch((err) => console.warn('[compound-knowledge] regenerar falhou:', key, err?.message));
    res.status(202).json({ ok: true });
  } catch (e) { next(e); }
});

// PATCH /:id — edita campos (admin curou). Marca source='curated'.
router.patch('/exam-knowledge/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const existing = await prisma.examKnowledge.findUnique({ where: { id } });
    if (!existing) { res.status(404).json({ error: 'Explicação não encontrada.' }); return; }
    const b = req.body ?? {};
    const data: any = { source: 'curated' };
    for (const f of ['titulo', 'resumo', 'analogia', 'alterado'] as const) {
      if (b[f] != null) data[f] = String(b[f]).trim() || null;
    }
    const updated = await prisma.examKnowledge.update({ where: { id }, data });
    await audit('UPDATE_EXAM_KNOWLEDGE', req, { targetType: 'EXAM_KNOWLEDGE', targetId: id, before: existing, after: updated });
    res.json(updated);
  } catch (e) { next(e); }
});

// DELETE /:id — remove do cache (próximo clique do /explain regenera).
router.delete('/exam-knowledge/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const row = await prisma.examKnowledge.findUnique({ where: { id } });
    if (!row) { res.status(404).json({ error: 'Explicação não encontrada.' }); return; }
    await prisma.examKnowledge.delete({ where: { id } });
    await audit('DELETE_EXAM_KNOWLEDGE', req, { targetType: 'EXAM_KNOWLEDGE', targetId: id, before: { nameKey: row.nameKey, source: row.source } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// MÉTRICAS/FUNIL (analytics) — signups → free → pago, receita (MRR/total), churn/retensão no
// vencimento e cohort por mês de signup. Pra o admin decidir com dado (ajustar preço/grants/custo).
// 18/10: (a) contas isTest (dono/equipe) FORA dos números; (b) PAYWALL hits (quem tentou
// usar IA sem saldo — sinal nº1 de disposição a pagar, antes invisível); (c) cohort SEMANAL
// (mensal é cego p/ base nova); (d) origem do cadastro (acquisitionSource do register).
router.get('/metrics', async (_req, res, next) => {
  try {
    const now = new Date();
    const real = { role: 'OWNER' as const, isTest: { not: true } };
    // --- FUNIL ---
    const [signups, verified, premiumActive] = await Promise.all([
      prisma.user.count({ where: real }),
      prisma.user.count({ where: { ...real, emailVerified: true } }),
      prisma.user.count({ where: { ...real, planExpiresAt: { gt: now } } }),
    ]);
    const freeActive = Math.max(0, verified - premiumActive);
    // --- RECEITA ---
    const agg = await prisma.subscription.aggregate({ where: { status: 'APPROVED' }, _sum: { amount: true } });
    const [monthlyPayments, creditPurchases] = await Promise.all([
      prisma.subscription.count({ where: { status: 'APPROVED', periodDays: { gt: 0 } } }),
      prisma.subscription.count({ where: { status: 'APPROVED', periodDays: 0 } }),
    ]);
    // --- CHURN/RETENÇÃO (no vencimento) ---
    const everRows = await prisma.subscription.findMany({ where: { status: 'APPROVED', periodDays: { gt: 0 } }, select: { userId: true }, distinct: ['userId'] });
    const everPremium = everRows.length;
    const stillActive = await prisma.user.count({ where: { ...real, planExpiresAt: { gt: now }, subscriptions: { some: { status: 'APPROVED', periodDays: { gt: 0 } } } } });
    const churned = Math.max(0, everPremium - stillActive);
    const renewalRows = await prisma.$queryRaw<{ cnt: bigint }[]>`SELECT COUNT(*)::int AS cnt FROM (SELECT "userId" FROM subscriptions WHERE status='APPROVED' AND "periodDays" > 0 GROUP BY "userId" HAVING COUNT(*) >= 2) t`;
    const renewals = Number(renewalRows[0]?.cnt ?? 0);
    // --- COHORT (signup mês → conversão) ---
    const cohort = await prisma.$queryRaw<{ month: string; signups: bigint; converted: bigint }[]>`
      SELECT TO_CHAR(DATE_TRUNC('month', u."createdAt"), 'YYYY-MM') AS month,
             COUNT(DISTINCT u.id) AS signups,
             COUNT(DISTINCT s."userId") AS converted
      FROM users u
      LEFT JOIN subscriptions s ON s."userId" = u.id AND s.status = 'APPROVED' AND s."periodDays" > 0
      WHERE u."role" = 'OWNER' AND COALESCE(u."isTest", false) = false
      GROUP BY 1 ORDER BY 1 DESC LIMIT 12`;
    // --- RECEITA por mês (pagamento aprovado) ---
    const revenueByMonth = await prisma.$queryRaw<{ month: string; amount: bigint }[]>`
      SELECT TO_CHAR(DATE_TRUNC('month', "updatedAt"), 'YYYY-MM') AS month, SUM("amount")::bigint AS amount
      FROM subscriptions WHERE status = 'APPROVED' GROUP BY 1 ORDER BY 1 DESC LIMIT 12`;
    // --- PAYWALL HITS (18/10): tentativas travadas por saldo. Drift-safe (catch → 0). ---
    const paywallTotals = await prisma.$queryRaw<{ d7: bigint; d30: bigint; users30: bigint }[]>`
      SELECT COUNT(*) FILTER (WHERE "createdAt" >= now() - interval '7 days')::int AS d7,
             COUNT(*) FILTER (WHERE "createdAt" >= now() - interval '30 days')::int AS d30,
             COUNT(DISTINCT "userId") FILTER (WHERE "createdAt" >= now() - interval '30 days')::int AS users30
      FROM paywall_hits`.catch(() => [{ d7: 0n, d30: 0n, users30: 0n }]);
    const paywallByFeature = await prisma.$queryRaw<{ feature: string; hits: bigint; users: bigint }[]>`
      SELECT feature, COUNT(*)::int AS hits, COUNT(DISTINCT "userId")::int AS users
      FROM paywall_hits WHERE "createdAt" >= now() - interval '30 days'
      GROUP BY 1 ORDER BY 2 DESC LIMIT 10`.catch(() => [] as { feature: string; hits: bigint; users: bigint }[]);
    // --- COHORT SEMANAL (18/10): com base nova (~16 signups/sem), mês é grosso demais. ---
    const weeklyCohort = await prisma.$queryRaw<{ wk: string; signups: bigint; activated: bigint; usedAi: bigint; retained7: bigint }[]>`
      SELECT TO_CHAR(DATE_TRUNC('week', u."createdAt"), 'MM-DD') AS wk,
             COUNT(*)::int AS signups,
             COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM patients p JOIN exams e ON e."patientId"=p.id AND e.status='EXTRACTED' WHERE p."ownerId"=u.id))::int AS activated,
             COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM credit_transactions t WHERE t."userId"=u.id AND t.delta<0 AND t.kind LIKE 'ai%'))::int AS used_ai,
             COUNT(*) FILTER (WHERE u."lastActiveDay" >= TO_CHAR(u."createdAt" + interval '7 days','YYYY-MM-DD'))::int AS retained7
      FROM users u
      WHERE u."role"='OWNER' AND COALESCE(u."isTest", false)=false AND u."createdAt" >= now() - interval '84 days'
      GROUP BY 1 ORDER BY MIN(u."createdAt") DESC LIMIT 12`.catch(() => [] as { wk: string; signups: bigint; activated: bigint; usedAi: bigint; retained7: bigint }[]);
    // --- ORIGEM DO CADASTRO (18/10): de onde vêm os signups (UTM/referrer no register). ---
    const acquisition = await prisma.$queryRaw<{ src: string; n: bigint }[]>`
      SELECT COALESCE(NULLIF("acquisitionSource",''),'(direto)') AS src, COUNT(*)::int AS n
      FROM users WHERE "role"='OWNER' AND COALESCE("isTest", false)=false
      GROUP BY 1 ORDER BY 2 DESC LIMIT 10`.catch(() => [] as { src: string; n: bigint }[]);
    res.json({
      funnel: { signups, verified, freeActive, premiumActive, conversionPct: verified ? Math.round((premiumActive / verified) * 1000) / 10 : 0 },
      revenue: { mrr: Math.round(premiumActive * getMonthlyPlan().price * 100) / 100, total: Math.round((agg._sum.amount ?? 0) * 100) / 100, monthlyPayments, creditPurchases },
      churn: { everPremium, stillActive, churned, renewals, retentionPct: everPremium ? Math.round((stillActive / everPremium) * 1000) / 10 : 0 },
      cohort: cohort.map((r) => ({ month: r.month, signups: Number(r.signups), converted: Number(r.converted) })).filter((r) => r.month),
      revenueByMonth: revenueByMonth.map((r) => ({ month: r.month, amount: Number(r.amount) })).filter((r) => r.month),
      paywall: {
        hits7d: Number(paywallTotals[0]?.d7 ?? 0), hits30d: Number(paywallTotals[0]?.d30 ?? 0), users30d: Number(paywallTotals[0]?.users30 ?? 0),
        byFeature: paywallByFeature.map((r) => ({ feature: r.feature, hits: Number(r.hits), users: Number(r.users) })),
      },
      weeklyCohort: weeklyCohort.map((r) => ({ week: r.wk, signups: Number(r.signups), activated: Number(r.activated), usedAi: Number(r.usedAi), retained7: Number(r.retained7) })),
      acquisition: acquisition.map((r) => ({ source: r.src, count: Number(r.n) })),
    });
  } catch (e) { next(e); }
});

// USABILIDADE — visão global de adoção de features (28/09, pedido do dono): funil de ativação
// (signup → verificado → 1º exame → usou IA → premium), atividade recente e, POR FEATURE, quem
// usa. Tudo DERIVADO dos dados já gravados (sem nova telemetria).
//
// Revisão 11/11 (dono: "tá zoado, pega os dados certos?"):
//  - UMA base só: numerador e denominador são OWNER + e-mail verificado + não-teste. Antes o
//    numerador contava qualquer dono (teste/não verificado) sobre a base verificada.
//  - "Últimos usuários" = pessoas DISTINTAS (antes quem cadastrava 5 remédios ocupava as 5 linhas).
//  - Lembretes NÃO contam teleconsulta nem o que o médico agendou (não é uso do paciente).
//  - Cobre o que o paciente realmente usa hoje (exames, consultas, médicos, medições, vacinas…),
//    com `category` vinda do servidor (o filtro do front casava chaves que não existiam).
//  - `users30` = quem usou nos últimos 30 dias (adoção acumulada ≠ uso vivo).
// Cada fonte é drift-safe: tabela/coluna ausente no banco → a feature vem zerada, a rota não cai.
router.get('/feature-usage', async (_req, res, next) => {
  try {
    const now = new Date();
    const dayStr = (d: Date) => d.toISOString().slice(0, 10);
    const d7 = dayStr(new Date(now.getTime() - 6 * 86400000));
    const d30 = dayStr(new Date(now.getTime() - 29 * 86400000));

    const realOwner = { role: 'OWNER' as const, isTest: false };
    const BASE = Prisma.sql`u."role" = 'OWNER' AND u."emailVerified" = true AND COALESCE(u."isTest", false) = false`;

    // --- FUNIL DE ATIVAÇÃO (todas as etapas na mesma população) ---
    const [signups, verified, firstExamR, usedAiR, premiumActive, active7, active30] = await Promise.all([
      prisma.user.count({ where: realOwner }),
      prisma.user.count({ where: { ...realOwner, emailVerified: true } }),
      prisma.$queryRaw<{ cnt: number }[]>`SELECT COUNT(DISTINCT u.id)::int AS cnt FROM users u JOIN patients p ON p."ownerId" = u.id JOIN exams e ON e."patientId" = p.id AND e.status = 'EXTRACTED' WHERE ${BASE}`,
      prisma.$queryRaw<{ cnt: number }[]>`SELECT COUNT(DISTINCT u.id)::int AS cnt FROM users u JOIN ai_usage_logs l ON l."userId" = u.id WHERE ${BASE}`,
      prisma.user.count({ where: { ...realOwner, emailVerified: true, planExpiresAt: { gt: now } } }),
      prisma.user.count({ where: { ...realOwner, lastActiveDay: { gte: d7 } } }),
      prisma.user.count({ where: { ...realOwner, lastActiveDay: { gte: d30 } } }),
    ]);

    // --- POR FEATURE ---
    // `src` devolve linhas (uid = dono da conta, at = quando usou). Uma query por feature traz
    // o total de pessoas distintas, quantas usaram em 30d e as 5 mais recentes.
    type UsageRow = { email: string; name: string; at: Date | null; cnt: number; cnt30: number };
    type Category = 'clinico' | 'ia' | 'rotina' | 'conta';
    const base = verified || 1;
    const feature = async (key: string, label: string, category: Category, src: Prisma.Sql) => {
      const rows = await prisma.$queryRaw<UsageRow[]>`
        SELECT g.email, g.name, g.at,
               (COUNT(*) OVER ())::int AS cnt,
               (COUNT(*) FILTER (WHERE g.at >= now() - interval '30 days') OVER ())::int AS cnt30
        FROM (
          SELECT u.email, u.name, MAX(s.at) AS at
          FROM (${src}) s JOIN users u ON u.id = s.uid
          WHERE ${BASE}
          GROUP BY u.id, u.email, u.name
        ) g
        ORDER BY g.at DESC NULLS LAST
        LIMIT 5`.catch(() => [] as UsageRow[]);
      const users = Number(rows[0]?.cnt ?? 0);
      return {
        key, label, category, users,
        users30: Number(rows[0]?.cnt30 ?? 0),
        pct: Math.round((users / base) * 1000) / 10,
        lastAt: rows[0]?.at ?? null,
        recent: rows.map((x) => ({ email: x.email, name: x.name, at: x.at })),
      };
    };
    const aiLog = (f: string) => Prisma.sql`SELECT l."userId" AS uid, l."createdAt" AS at FROM ai_usage_logs l WHERE l.feature = ${f} AND l."userId" IS NOT NULL`;

    const features = await Promise.all([
      // Clínico & família
      feature('exames', 'Enviou exames', 'clinico', Prisma.sql`SELECT p."ownerId" AS uid, e."createdAt" AS at FROM exams e JOIN patients p ON p.id = e."patientId"`),
      feature('dependentes', 'Adicionou dependente', 'clinico', Prisma.sql`SELECT p."ownerId" AS uid, p."createdAt" AS at FROM patients p WHERE p.relationship IS NOT NULL AND p.relationship <> '' AND p.relationship <> 'Titular'`),
      feature('medicos', 'Compartilhou com médico', 'clinico', Prisma.sql`SELECT p."ownerId" AS uid, d."createdAt" AS at FROM doctor_shares d JOIN patients p ON p.id = d."patientId"`),
      feature('perguntas-medico', 'Perguntou ao médico', 'clinico', Prisma.sql`SELECT p."ownerId" AS uid, q."createdAt" AS at FROM doctor_questions q JOIN patients p ON p.id = q."patientId"`),
      feature('consultas', 'Registrou consulta', 'clinico', Prisma.sql`SELECT c."ownerId" AS uid, c."createdAt" AS at FROM patient_consultations c`),
      feature('teleconsulta', 'Teve teleconsulta agendada', 'clinico', Prisma.sql`SELECT r."ownerId" AS uid, r."createdAt" AS at FROM reminders r WHERE r.type = 'teleconsulta'`),
      feature('saude-mental', 'Respondeu PHQ-9/GAD-7', 'clinico', Prisma.sql`SELECT p."ownerId" AS uid, s."createdAt" AS at FROM mental_health_screenings s JOIN patients p ON p.id = s."patientId"`),
      // IA
      feature('resumo', 'Gerou resumo de exame', 'ia', aiLog('SUMMARY')),
      feature('chat', 'Usou o chat de IA', 'ia', aiLog('CHAT')),
      feature('relatorio', 'Usou relatório completo', 'ia', aiLog('CONSOLIDATED')),
      // Rotina & saúde
      feature('medicacoes', 'Cadastrou remédios', 'rotina', Prisma.sql`SELECT p."ownerId" AS uid, m."createdAt" AS at FROM medications m JOIN patients p ON p.id = m."patientId"`),
      feature('lembretes', 'Criou lembretes', 'rotina', Prisma.sql`SELECT r."ownerId" AS uid, r."createdAt" AS at FROM reminders r WHERE r."createdByDoctorId" IS NULL AND COALESCE(r.type, '') <> 'teleconsulta'`),
      feature('health-connect', 'Health Connect conectado', 'rotina', Prisma.sql`SELECT p."ownerId" AS uid, mm."measuredAt" AS at FROM measurements mm JOIN patients p ON p.id = mm."patientId" WHERE mm.note = 'Health Connect'`),
      feature('medicoes', 'Registrou medição manual', 'rotina', Prisma.sql`SELECT p."ownerId" AS uid, mm."createdAt" AS at FROM measurements mm JOIN patients p ON p.id = mm."patientId" WHERE mm.note IS DISTINCT FROM 'Health Connect'`),
      feature('vacinas', 'Registrou vacinas', 'rotina', Prisma.sql`SELECT p."ownerId" AS uid, v."createdAt" AS at FROM vaccines v JOIN patients p ON p.id = v."patientId"`),
      feature('gastos', 'Usa gastos (qualquer)', 'rotina', Prisma.sql`SELECT x."ownerId" AS uid, x."createdAt" AS at FROM expenses x`),
      feature('gastos-remedios', 'Lançou gasto de remédio', 'rotina', Prisma.sql`SELECT x."ownerId" AS uid, x."createdAt" AS at FROM expenses x WHERE x.category = 'Remédio'`),
      feature('esportivo', 'Preencheu perfil esportivo', 'rotina', Prisma.sql`SELECT p."ownerId" AS uid, sp."updatedAt" AS at FROM sports_profiles sp JOIN patients p ON p.id = sp."patientId"`),
      // Conta & engajamento
      feature('push', 'Notificações push ativas', 'conta', Prisma.sql`SELECT t."userId" AS uid, t."updatedAt" AS at FROM device_tokens t`),
      feature('indicacoes', 'Veio por indicação (MGM)', 'conta', Prisma.sql`SELECT r.id AS uid, r."createdAt" AS at FROM users r WHERE r."referredBy" IS NOT NULL AND r."referredBy" <> ''`),
      feature('opiniao', 'Enviou opinião', 'conta', Prisma.sql`SELECT f."subjectId" AS uid, f."createdAt" AS at FROM feedback_responses f WHERE f."subjectType" = 'user'`),
      feature('quiz', 'Respondeu quiz de objetivos', 'conta', Prisma.sql`SELECT z."userId" AS uid, z."createdAt" AS at FROM quiz_participations z`),
      // Libras não guarda QUANDO foi ligada — sem data em vez de data de cadastro disfarçada de uso.
      feature('libras', 'Libras ativada', 'conta', Prisma.sql`SELECT r.id AS uid, NULL::timestamp AS at FROM users r WHERE r."librasEnabled" = true`),
    ]);

    // --- PRESENÇA & RETENÇÃO (18/11) — 🟢 online agora (heartbeat 5min) + D1/D7/D30 ---
    // 03/12/26 — "voltou" = ATIVIDADE no dia-alvo, não só login. O app renova a sessão sozinho
    // (token deslizante: X-Renewed-Token no requireAuth), então quem volta todo dia pelo celular
    // NUNCA faz login de novo e não entrava na conta — a retenção real era medida para baixo.
    // Fontes, em ordem de precisão (todas já indexadas com userId na frente da chave):
    //   1. screen_events — linha do tempo com hora exata (fica 90 dias);
    //   2. screen_views  — 1 linha por conta+tela+DIA de São Paulo, guardada para sempre (cobre o
    //                      app antigo, que só mandava `views`, e a janela de 31 dias do D30);
    //   3. audit_logs    — LOGIN_SUCCESS (quem realmente logou de novo).
    // Para a fonte por DIA, a janela vira "do dia SEGUINTE ao cadastro até o dia fim": o dia +0 é a
    // própria sessão de cadastro e não conta como retorno.
    const presenceBase = Prisma.sql`u."role" = 'OWNER' AND COALESCE(u."isTest", false) = false`;
    // Dia de São Paulo de um timestamp do banco (Prisma guarda timestamp sem fuso, em UTC).
    const brDay = (ts: Prisma.Sql): Prisma.Sql => Prisma.sql`to_char((${ts}) AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD')`;
    const iv = (literal: string): Prisma.Sql => Prisma.raw(`interval '${literal}'`); // constante do código, nunca input
    // screen_events é tabela aditiva (30/11): banco antigo sem ela → segue com as outras duas fontes.
    const regRows = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT to_regclass('public.screen_events') IS NOT NULL AS ok`.catch(() => [{ ok: false }]);
    const hasEvents = !!regRows[0]?.ok;
    const voltouEntre = (fromIv: string, toIv: string): Prisma.Sql => Prisma.sql`(
      ${hasEvents
        ? Prisma.sql`EXISTS (SELECT 1 FROM screen_events se WHERE se."userId" = u.id AND se."enteredAt" BETWEEN u."createdAt" + ${iv(fromIv)} AND u."createdAt" + ${iv(toIv)}) OR`
        : Prisma.empty}
      EXISTS (SELECT 1 FROM screen_views sv WHERE sv."userId" = u.id
                AND sv.day::date BETWEEN (${brDay(Prisma.sql`u."createdAt"`)}::date + 1) AND ${brDay(Prisma.sql`u."createdAt" + ${iv(toIv)}`)}::date)
      OR EXISTS (SELECT 1 FROM audit_logs a WHERE a.action = 'LOGIN_SUCCESS' AND a."actorId" = u.id
                AND a."createdAt" BETWEEN u."createdAt" + ${iv(fromIv)} AND u."createdAt" + ${iv(toIv)})
    )`;
    const [onlineNow, dauToday, d1R, d7R, d30R] = await Promise.all([
      prisma.$queryRaw<{ cnt: number }[]>`SELECT COUNT(*)::int AS cnt FROM users u WHERE ${presenceBase} AND u."lastActiveAt" > now() - interval '5 minutes'`,
      prisma.$queryRaw<{ cnt: number }[]>`SELECT COUNT(*)::int AS cnt FROM users u WHERE ${presenceBase} AND u."lastActiveDay" = ${dayStr(now)}`,
      // D1: dos cadastros reais dos últimos 30d, quantos tiveram atividade 20h–48h depois do cadastro
      prisma.$queryRaw<{ total: number; voltou: number }[]>`
        SELECT COUNT(*)::int AS total,
               COUNT(*) FILTER (WHERE ${voltouEntre('20 hours', '48 hours')})::int AS voltou
        FROM users u
        WHERE ${presenceBase} AND u."createdAt" > now() - interval '30 days'`,
      // D7: mesma população, atividade entre 24h e 8 dias depois do cadastro
      prisma.$queryRaw<{ total: number; voltou: number }[]>`
        SELECT COUNT(*)::int AS total,
               COUNT(*) FILTER (WHERE ${voltouEntre('24 hours', '8 days')})::int AS voltou
        FROM users u
        WHERE ${presenceBase} AND u."createdAt" > now() - interval '30 days'`,
      // D30 (02/12/26): cadastros com 31 a 180 dias — a janela do mês JÁ fechou para todos —,
      // atividade entre 24h e 31 dias depois do cadastro. É o número que diz se a pessoa virou
      // usuária: D1 e D7 usam os cadastros dos últimos 30d, e esses ainda não tiveram tempo de
      // completar o mês.
      prisma.$queryRaw<{ total: number; voltou: number }[]>`
        SELECT COUNT(*)::int AS total,
               COUNT(*) FILTER (WHERE ${voltouEntre('24 hours', '31 days')})::int AS voltou
        FROM users u
        WHERE ${presenceBase}
          AND u."createdAt" <= now() - interval '31 days'
          AND u."createdAt" >= now() - interval '180 days'`,
    ]).catch(() => [[{ cnt: 0 }], [{ cnt: 0 }], [{ total: 0, voltou: 0 }], [{ total: 0, voltou: 0 }], [{ total: 0, voltou: 0 }]] as any);

    res.json({
      funnel: {
        signups, verified,
        firstExam: Number(firstExamR[0]?.cnt ?? 0),
        usedAI: Number(usedAiR[0]?.cnt ?? 0),
        premium: premiumActive,
      },
      activity: { active7, active30 },
      presence: {
        onlineNow: Number(onlineNow[0]?.cnt ?? 0),
        dauToday: Number(dauToday[0]?.cnt ?? 0),
        wau7: active7,
        d1: { total: Number(d1R[0]?.total ?? 0), voltou: Number(d1R[0]?.voltou ?? 0) },
        d7: { total: Number(d7R[0]?.total ?? 0), voltou: Number(d7R[0]?.voltou ?? 0) },
        d30: { total: Number(d30R[0]?.total ?? 0), voltou: Number(d30R[0]?.voltou ?? 0) },
      },
      features,
    });
  } catch (e) { next(e); }
});

/** Contas reais para a medição de telas: OWNER, sem isTest e fora os padrões de e-mail do dono/equipe
 *  (ADMIN_TEST_EMAIL_PATTERNS — a mesma regra que a lista de usuários já usa). */
function realAccountsSql() {
  const patterns = ownerTestPatterns();
  const notOwner = patterns.length
    ? Prisma.join(patterns.map((p) => Prisma.sql`COALESCE(u."email", '') NOT ILIKE ${`%${p}%`}`), ' AND ')
    : Prisma.sql`TRUE`;
  return Prisma.sql`u."role" = 'OWNER' AND COALESCE(u."isTest", false) = false AND ${notOwner}`;
}

// MEDIÇÃO DO DESVIO (30/11/26, pedido do dono) — quantos documentos que NÃO são exame vieram (pedido,
// receita, comprovante…), quantos a pessoa aceitou (viraram lembrete/remédio/vacina/gasto), quantos
// dispensou e quantas pessoas enviaram um exame de verdade depois. ?days=7|30|90, contas reais (mesma
// regra do medidor de telas). Banco sem as colunas do desvio → zeros, nunca 500.
router.get('/detour-stats', async (req, res, next) => {
  try {
    const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    const stats = await buildDetourStats(days as 7 | 30 | 90, { real: realAccountsSql() });
    const since = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() - (days - 1) * 86400000));
    res.json({ since, ...stats });
  } catch (e) { next(e); }
});

// VISITAS DAS PÁGINAS PÚBLICAS (02/12/26) — visitantes anônimos por página, de onde vieram e
// quantos abriram o cadastro / criaram conta. ?days=7|30|90. Tabela ausente → zerado, nunca 500.
router.get('/public-visits', async (req, res, next) => {
  try {
    const d = Number(req.query.days);
    res.json(await publicVisitStats(d === 7 || d === 90 ? d : 30));
  } catch (e) { next(e); }
});

// MEDIDOR DE TELAS (25/11/26) — quais telas as contas reais abrem. Fonte: screen_views (uma linha por
// conta+tela+dia). ?days=7|30|90. Tabela ausente/sem dado → resposta vazia, nunca 500.
router.get('/screen-usage', async (req, res, next) => {
  try {
    const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    const fmtDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
    const today = new Date();
    const since = fmtDay(new Date(today.getTime() - (days - 1) * 86400000));
    const since7 = fmtDay(new Date(today.getTime() - 6 * 86400000));
    const REAL = realAccountsSql();
    type ScreenRow = { screen: string; users: number; users7: number; views: number; lastDay: string; android: number; web: number };
    type DayRow = { day: string; users: number; views: number };
    const empty = { screens: [] as ScreenRow[], daily: [] as DayRow[], tot: [{ users: 0, views: 0 }], first: [{ day: null as string | null }] };
    const data = await Promise.all([
      prisma.$queryRaw<ScreenRow[]>`
        SELECT s."screen",
               COUNT(DISTINCT s."userId")::int AS users,
               COUNT(DISTINCT s."userId") FILTER (WHERE s."day" >= ${since7})::int AS users7,
               SUM(s."views")::int AS views,
               MAX(s."day") AS "lastDay",
               COUNT(DISTINCT s."userId") FILTER (WHERE s."platform" = 'android')::int AS android,
               COUNT(DISTINCT s."userId") FILTER (WHERE s."platform" = 'web')::int AS web
        FROM screen_views s JOIN users u ON u.id = s."userId"
        WHERE ${REAL} AND s."day" >= ${since}
        GROUP BY s."screen" ORDER BY users DESC, views DESC LIMIT 200`,
      prisma.$queryRaw<DayRow[]>`
        SELECT s."day", COUNT(DISTINCT s."userId")::int AS users, SUM(s."views")::int AS views
        FROM screen_views s JOIN users u ON u.id = s."userId"
        WHERE ${REAL} AND s."day" >= ${since}
        GROUP BY s."day" ORDER BY s."day"`,
      prisma.$queryRaw<{ users: number; views: number }[]>`
        SELECT COUNT(DISTINCT s."userId")::int AS users, COALESCE(SUM(s."views"), 0)::int AS views
        FROM screen_views s JOIN users u ON u.id = s."userId"
        WHERE ${REAL} AND s."day" >= ${since}`,
      prisma.$queryRaw<{ day: string | null }[]>`SELECT MIN("day") AS day FROM screen_views`,
    ]).then(([screens, daily, tot, first]) => ({ screens, daily, tot, first })).catch(() => empty);

    // série contínua: dia sem abertura aparece como zero (senão o gráfico "pula" dias)
    const byDay = new Map(data.daily.map((d) => [d.day, d]));
    const daily: DayRow[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const day = fmtDay(new Date(today.getTime() - i * 86400000));
      daily.push({ day, users: Number(byDay.get(day)?.users ?? 0), views: Number(byDay.get(day)?.views ?? 0) });
    }
    res.json({
      days, since,
      trackingSince: data.first[0]?.day ?? null,
      totals: { users: Number(data.tot[0]?.users ?? 0), views: Number(data.tot[0]?.views ?? 0), screens: data.screens.length },
      daily,
      screens: data.screens.map((s) => ({ ...s, users: Number(s.users), users7: Number(s.users7), views: Number(s.views), android: Number(s.android), web: Number(s.web) })),
    });
  } catch (e) { next(e); }
});

// QUEM ABRIU (30/11/26, pedido do dono) — nomes de quem abriu cada tela, para o painel "Telas abertas".
// Mesma fonte e mesmas regras do /screen-usage (contas reais). Sai só id + nome (sem e-mail); abrir fica
// no AuditLog. Teto: 300 pessoas (as que mais abriram) e 60 por tela — acima disso `truncatedPeople` avisa.
// Tabela ausente/sem dado → resposta vazia, nunca 500.
router.get('/screen-usage/people', async (req: AuthedRequest, res, next) => {
  try {
    const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    const fmtDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
    const today = new Date();
    const since = fmtDay(new Date(today.getTime() - (days - 1) * 86400000));
    const REAL = realAccountsSql();
    const MAX_PEOPLE = 300, MAX_PER_SCREEN = 60;
    type PersonRow = { userId: string; name: string | null; screen: string; views: number; lastDay: string; android: boolean };
    const empty = { rows: [] as PersonRow[], peopleTotal: [{ n: 0 }], first: [{ day: null as string | null }] };
    const data = await Promise.all([
      prisma.$queryRaw<PersonRow[]>`
        WITH who AS (
          SELECT s."userId"
          FROM screen_views s JOIN users u ON u.id = s."userId"
          WHERE ${REAL} AND s."day" >= ${since}
          GROUP BY s."userId"
          ORDER BY SUM(s."views") DESC, s."userId"
          LIMIT ${MAX_PEOPLE}
        )
        SELECT s."userId", u.name, s."screen", SUM(s."views")::int AS views, MAX(s."day") AS "lastDay",
               BOOL_OR(COALESCE(s."platform", '') <> 'web') AS android
        FROM screen_views s
          JOIN who w ON w."userId" = s."userId"
          JOIN users u ON u.id = s."userId"
        WHERE s."day" >= ${since}
        GROUP BY s."userId", u.name, s."screen"
        ORDER BY s."screen", views DESC, s."userId"`,
      prisma.$queryRaw<{ n: number }[]>`
        SELECT COUNT(DISTINCT s."userId")::int AS n
        FROM screen_views s JOIN users u ON u.id = s."userId"
        WHERE ${REAL} AND s."day" >= ${since}`,
      prisma.$queryRaw<{ day: string | null }[]>`SELECT MIN("day") AS day FROM screen_views`,
    ]).then(([rows, peopleTotal, first]) => ({ rows, peopleTotal, first })).catch(() => empty);

    // Base do aviso de amostra: contas reais que usaram o app DESDE que a medição começou — não do período
    // pedido. Correção de 30/11: "6 dias de medição contra 30 dias de atividade" dizia "13 de 61 (21%)";
    // a conta certa era 13 de 19. Em banco com `email` do dono batendo o padrão, a conta some das duas pontas.
    const trackingSince = data.first[0]?.day ?? null;
    const effectiveSince = trackingSince && trackingSince > since ? trackingSince : since;
    const activeReal = await prisma.$queryRaw<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM users u WHERE ${REAL} AND u."lastActiveDay" >= ${effectiveSince}`
      .then((r) => Number(r[0]?.n ?? 0)).catch(() => 0);

    type ScreenPerson = { id: string; name: string; views: number; lastDay: string; android: boolean };
    type Person = ScreenPerson & { screens: number };
    const byPerson = new Map<string, Person>();
    const byScreen: Record<string, ScreenPerson[]> = {};
    for (const r of data.rows) {
      const nm = (r.name || '').trim() || 'Sem nome';
      const last = String(r.lastDay).slice(0, 10);
      const isAndroid = Boolean(r.android);
      let p = byPerson.get(r.userId);
      if (!p) byPerson.set(r.userId, { id: r.userId, name: nm, views: 0, screens: 0, lastDay: last, android: isAndroid });
      p = byPerson.get(r.userId)!;
      p.views += Number(r.views); p.screens += 1;
      if (last > p.lastDay) p.lastDay = last;
      p.android = p.android || isAndroid;
      const list = byScreen[r.screen] ?? (byScreen[r.screen] = []);
      if (list.length < MAX_PER_SCREEN) list.push({ id: r.userId, name: nm, views: Number(r.views), lastDay: last, android: isAndroid });
    }
    const peopleTotal = Number(data.peopleTotal[0]?.n ?? 0);
    void audit('ADMIN_VIEW_SCREEN_PEOPLE', req, { targetType: 'SCREEN_USAGE', targetId: `days=${days}` });
    res.json({
      days, since,
      activeReal,
      trackingSince,
      peopleTotal,
      truncatedPeople: peopleTotal > MAX_PEOPLE,
      people: [...byPerson.values()].sort((a, b) => b.screens - a.screens || b.views - a.views || a.name.localeCompare(b.name)),
      screens: byScreen,
    });
  } catch (e) { next(e); }
});

// PRESENÇA LEVE (19/11) — só os contadores p/ o chip "🟢 N online" do topbar (mobile+web).
// Separado do /feature-usage (pesado) p/ poder fazer polling a cada 60s sem custo.
router.get('/presence', async (_req, res, next) => {
  try {
    const base = Prisma.sql`u."role" = 'OWNER' AND COALESCE(u."isTest", false) = false`;
    const [online, dau] = await Promise.all([
      prisma.$queryRaw<{ cnt: number }[]>`SELECT COUNT(*)::int AS cnt FROM users u WHERE ${base} AND u."lastActiveAt" > now() - interval '5 minutes'`,
      prisma.$queryRaw<{ cnt: number }[]>`SELECT COUNT(*)::int AS cnt FROM users u WHERE ${base} AND u."lastActiveDay" = ${new Date().toISOString().slice(0, 10)}`,
    ]);
    res.json({ onlineNow: Number(online[0]?.cnt ?? 0), dauToday: Number(dau[0]?.cnt ?? 0), at: new Date().toISOString() });
  } catch (e) { next(e); }
});

// INDICAÇÕES / REFERRALS — Gestão completa do programa "Indique e Ganhe"
router.get('/referrals', async (_req, res, next) => {
  try {
    const now = new Date();
    const [totalReferred, verifiedReferred, premiumReferred, withExamsR, bonusTotalR, topReferrersRaw, recentReferralsRaw] = await Promise.all([
      prisma.user.count({ where: { referredBy: { not: null } } }),
      prisma.user.count({ where: { referredBy: { not: null }, emailVerified: true } }),
      prisma.user.count({ where: { referredBy: { not: null }, planExpiresAt: { gt: now } } }),
      prisma.$queryRaw<{ cnt: bigint }[]>`
        SELECT COUNT(DISTINCT u.id)::int as cnt
        FROM users u
        JOIN patients p ON p."ownerId" = u.id
        JOIN exams e ON e."patientId" = p.id
        WHERE u."referredBy" IS NOT NULL AND u."referredBy" <> ''
      `.catch(() => [{ cnt: BigInt(0) }]),
      prisma.creditTransaction.aggregate({
        where: { kind: 'referral' },
        _sum: { delta: true },
      }).catch(() => ({ _sum: { delta: 0 } })),
      // Top promotores ordenados por volume de indicações
      prisma.$queryRaw<{ referralCode: string; count: bigint }[]>`
        SELECT "referredBy" as "referralCode", COUNT(*)::bigint as count
        FROM users
        WHERE "referredBy" IS NOT NULL AND "referredBy" <> ''
        GROUP BY "referredBy"
        ORDER BY count DESC
        LIMIT 15
      `.catch(() => []),
      // Últimos 30 usuários que entraram via código de indicação
      prisma.user.findMany({
        where: { referredBy: { not: null } },
        orderBy: { createdAt: 'desc' },
        take: 30,
        select: {
          id: true,
          name: true,
          email: true,
          createdAt: true,
          emailVerified: true,
          referredBy: true,
          planExpiresAt: true,
          credits: true,
          patients: {
            select: {
              _count: { select: { exams: true } },
            },
          },
        },
      }),
    ]);

    // Resgata dados dos padrinhos do top 15
    const topCodes = topReferrersRaw.map((r) => r.referralCode).filter(Boolean);
    const referrersUsers = topCodes.length
      ? await prisma.user.findMany({
          where: { referralCode: { in: topCodes } },
          select: { id: true, name: true, email: true, referralCode: true, credits: true },
        })
      : [];
    const referrersMap = new Map(referrersUsers.map((u) => [u.referralCode, u]));

    const topReferrers = topReferrersRaw.map((r) => {
      const u = referrersMap.get(r.referralCode);
      return {
        referralCode: r.referralCode,
        count: Number(r.count),
        userName: u?.name || 'Usuário',
        userEmail: u?.email || '—',
        userCredits: u?.credits ?? 0,
      };
    });

    // Padrinhos da lista de recentes
    const recentCodes = [...new Set(recentReferralsRaw.map((r) => r.referredBy!).filter(Boolean))];
    const recentReferrersUsers = recentCodes.length
      ? await prisma.user.findMany({
          where: { referralCode: { in: recentCodes } },
          select: { id: true, name: true, email: true, referralCode: true },
        })
      : [];
    const recentMap = new Map(recentReferrersUsers.map((u) => [u.referralCode, u]));

    const recent = recentReferralsRaw.map((u) => {
      const ref = u.referredBy ? recentMap.get(u.referredBy) : null;
      const examCount = u.patients?.reduce((acc, p) => acc + (p._count?.exams || 0), 0) || 0;
      return {
        id: u.id,
        name: u.name || 'Sem nome',
        email: u.email,
        createdAt: u.createdAt,
        emailVerified: !!u.emailVerified,
        isPremium: u.planExpiresAt ? new Date(u.planExpiresAt) > now : false,
        examCount,
        credits: u.credits,
        referredByCode: u.referredBy,
        referrerName: ref?.name || `Código ${u.referredBy}`,
        referrerEmail: ref?.email || '—',
      };
    });

    const withExams = Number(withExamsR[0]?.cnt ?? 0);
    const totalBonus = Number(bonusTotalR?._sum?.delta ?? 0);

    res.json({
      stats: {
        totalReferred,
        verifiedReferred,
        withExams,
        premiumReferred,
        totalBonus,
        conversionRate: totalReferred > 0 ? Math.round((verifiedReferred / totalReferred) * 1000) / 10 : 0,
        examRate: verifiedReferred > 0 ? Math.round((withExams / verifiedReferred) * 1000) / 10 : 0,
      },
      topReferrers,
      recent,
    });
  } catch (e) { next(e); }
});

// DETALHE DO PROMOTOR — Lista todos os indicados por um código específico
router.get('/referrals/promoter/:code', async (req, res, next) => {
  try {
    const code = String(req.params.code).trim();
    if (!code) { res.status(400).json({ error: 'Código de indicação é obrigatório.' }); return; }

    const now = new Date();
    const promoter = await prisma.user.findFirst({
      where: { referralCode: code },
      select: { id: true, name: true, email: true, referralCode: true, credits: true, role: true, createdAt: true },
    });

    const invitees = await prisma.user.findMany({
      where: { referredBy: code },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        email: true,
        createdAt: true,
        emailVerified: true,
        planExpiresAt: true,
        credits: true,
        patients: {
          select: {
            _count: { select: { exams: true } },
          },
        },
      },
    });

    const list = invitees.map((u) => {
      const examCount = u.patients?.reduce((acc, p) => acc + (p._count?.exams || 0), 0) || 0;
      return {
        id: u.id,
        name: u.name || 'Sem nome',
        email: u.email,
        createdAt: u.createdAt,
        emailVerified: !!u.emailVerified,
        isPremium: u.planExpiresAt ? new Date(u.planExpiresAt) > now : false,
        examCount,
        credits: u.credits,
      };
    });

    res.json({
      promoter: promoter || { referralCode: code, name: 'Desconhecido', email: '—', credits: 0 },
      totalInvitees: list.length,
      verifiedCount: list.filter((i) => i.emailVerified).length,
      withExamsCount: list.filter((i) => i.examCount > 0).length,
      premiumCount: list.filter((i) => i.isPremium).length,
      invitees: list,
    });
  } catch (e) { next(e); }
});

// CONCEDER BÔNUS / CRÉDITOS AO PROMOTOR OU INDICADO
router.post('/referrals/award-bonus', async (req: AuthedRequest, res, next) => {
  try {
    const { userId, delta, reason } = req.body ?? {};
    const amount = Number(delta);
    if (!userId || isNaN(amount) || amount <= 0) {
      res.status(400).json({ error: 'userId e valor positivo (delta) são obrigatórios.' });
      return;
    }

    const user = await prisma.user.findUnique({ where: { id: String(userId) }, select: { id: true, credits: true, name: true } });
    if (!user) { res.status(404).json({ error: 'Usuário não encontrado.' }); return; }

    const label = reason ? String(reason).trim() : 'Bônus de indicação concedido pelo admin';
    // Concede DE VERDADE: incrementa o saldo + grava o extrato (logCredit só loga —
    // usado sozinho o "bônus" não creditava nada e a resposta vinha credits: undefined).
    const newBalance = (user.credits ?? 0) + amount;
    await prisma.user.update({ where: { id: user.id }, data: { credits: { increment: amount } } });
    await logCredit(user.id, amount, 'referral', label);
    // audit aceita before/after (any) — delta/label vão aí dentro (TS2353 do build Docker).
    void audit('AWARD_REFERRAL_BONUS', req, { targetType: 'USER', targetId: user.id, after: { credits: newBalance, delta: amount, label } });

    res.json({ ok: true, credits: newBalance, added: amount, user: { id: user.id, name: user.name } });
  } catch (e) { next(e); }
});


// AJUSTAR créditos — grava LEDGER (delta) + auditoria. Antes setava o saldo se rastro nenhum:
// meses de ajustes admin ficavam invisíveis no extrato e a reconciliação saldo×extrato quebrava
// (auditoria 2026-08-16: dono com 97.268 créditos × extrato -2.627).
router.patch('/users/:id/credits', async (req: AuthedRequest, res, next) => {
  try {
    const credits = Number(req.body?.credits);
    if (isNaN(credits) || credits < 0) { res.status(400).json({ error: 'credits deve ser número >= 0' }); return; }
    const id = String(req.params.id);
    const before = await prisma.user.findUnique({ where: { id }, select: { credits: true } });
    const delta = credits - (before?.credits ?? 0);
    const u = await prisma.user.update({ where: { id }, data: { credits }, select: { id: true, email: true, credits: true } });
    if (delta !== 0) {
      await logCredit(id, delta, 'admin_adjust', `Ajuste admin (${before?.credits ?? 0} → ${credits})`);
      await audit('ADMIN_CREDITS', req, { actorType: 'ADMIN', actorId: req.userId, targetType: 'USER', targetId: id, before: { credits: before?.credits ?? 0 }, after: { credits } });
    }
    res.json(u);
  } catch (e) { next(e); }
});

// AJUSTAR plano (premium/null)
router.patch('/users/:id/plan', async (req: AuthedRequest, res, next) => {
  try {
    const planExpiresAt = req.body?.planExpiresAt ? new Date(req.body.planExpiresAt) : null;
    const u = await prisma.user.update({ where: { id: String(req.params.id) }, data: { planExpiresAt }, select: { id: true, email: true, planExpiresAt: true } });
    res.json(u);
  } catch (e) { next(e); }
});

// DELETAR usuário — lista o que vai ser apagado antes
router.get('/users/:id/impact', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const patientIds = (await prisma.patient.findMany({ where: { ownerId: id }, select: { id: true } })).map(p => p.id);
    const [patients, exams, analyses] = await Promise.all([
      prisma.patient.count({ where: { ownerId: id } }),
      prisma.exam.count({ where: { patientId: { in: patientIds } } }),
      prisma.aiAnalysis.count({ where: { patientId: { in: patientIds } } }),
    ]);
    res.json({ patients, exams, analyses });
  } catch (e) { next(e); }
});

// DELETAR usuário
router.delete('/users/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    // deleta arquivos dos exames antes do cascade
    const exams = await prisma.exam.findMany({ where: { patient: { ownerId: id } }, select: { filePath: true } });
    for (const e of exams) { try { await deleteExamFile(e.filePath); } catch { /* */ } }
    await prisma.user.delete({ where: { id } }); // cascade: Patient→Exam→Items/Analyses
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// === DOMÍNIOS DE E-MAIL BLOQUEADOS (descartáveis/temporários — anti-farm de créditos) ===
// Lista configurável (banco). Sync puxa de uma lista pública comunitária e faz merge.
router.get('/blocked-domains', (_req, res) => {
  res.json({ domains: listBlockedDomains() });
});
router.post('/blocked-domains', async (req, res, next) => {
  try {
    const domain = String(req.body?.domain ?? '').trim();
    if (!domain) { res.status(400).json({ error: 'Informe o domínio (ex.: mailinator.com).' }); return; }
    await addBlockedDomain(domain);
    res.json({ ok: true, domains: listBlockedDomains() });
  } catch (e) { next(e); }
});
router.delete('/blocked-domains/:domain', async (req, res, next) => {
  try {
    await removeBlockedDomain(String(req.params.domain));
    res.json({ ok: true, domains: listBlockedDomains() });
  } catch (e) { next(e); }
});
router.post('/blocked-domains/sync', async (_req, res) => {
  try {
    const r = await syncBlockedDomains();
    res.json({ ok: true, ...r });
  } catch (e: any) { res.status(502).json({ error: e?.message || 'Falha ao sincronizar com a lista pública.' }); }
});

// PUSH GLOBAL — broadcast de engajamento pra TODOS os dispositivos com token cadastrado.
// Body: { title, body, route? }. Merge fields {{nome}}/{{streak}}/{{passosOntem}} são
// resolvidos POR USUÁRIO no dispatch (dispatchToUsers) — antes o template ia cru e o
// usuário recebia "{{nome}}" literal (bug 10/26). Firebase Admin precisa estar
// configurado (service account) — senão conta a audiência mas não entrega.
router.post('/push/global', async (req: AuthedRequest, res, next) => {
  try {
    const title = String(req.body?.title ?? '').trim();
    const body = String(req.body?.body ?? '').trim();
    const route = req.body?.route ? String(req.body.route) : undefined;
    if (!title || !body) { res.status(400).json({ error: 'title e body são obrigatórios' }); return; }
    // Broadcast deliberado (sem cap anti-spam), mas nunca pra conta bloqueada.
    const tokens = await prisma.deviceToken.findMany({ select: { userId: true } });
    const ids = [...new Set(tokens.map((t) => t.userId))];
    // sendPushToUser (1-a-1) cria a Notification IN-APP (central/sino) E o push FCM,
    // com o texto interpolado por usuário.
    const { sent } = await dispatchToUsers(ids, { title, body, route, type: 'global' });
    // Registra como campanha (histórico no backoffice).
    await prisma.pushCampaign.create({ data: { name: title.slice(0, 60), title, body, route: route ?? null, sentAt: new Date(), sentCount: sent, createdBy: req.userId ?? null } }).catch(() => {});
    console.log(`[admin] push global enviado por ${req.userId}: "${title}" → ${sent} usuário(s)`);
    res.json({ ok: true, sent, topic: PUSH_TOPIC });
  } catch (e) { next(e); }
});

// PUSH SEGMENTADO — campanhas por público-alvo (plano/engajamento/exames/atividade HC).
// Filtro sanitizado em parseAudienceFilter; interseção entre grupos; merge fields
// {{nome}}/{{streak}}/{{passosOntem}} resolvidos por usuário no dispatch.
// Body: { title, body, route?, filter?, scheduledAt? } — scheduledAt futuro agenda
// (PushCampaign com sentAt null; o scheduler jobs/pushCampaigns dispara).
router.post('/push/audience-preview', async (req: AuthedRequest, res, next) => {
  try {
    const filter = parseAudienceFilter(req.body?.filter);
    const ids = await resolveAudienceUserIds(filter);
    const [devices, totalRegistered] = await Promise.all([
      ids.length ? prisma.deviceToken.count({ where: { userId: { in: ids } } }) : 0,
      prisma.user.count({ where: { blocked: false } }),
    ]);
    const response: { users: number; devices: number; totalRegistered: number; sampleUsers?: any[] } = {
      users: ids.length,
      devices,
      totalRegistered,
    };
    if (req.body?.includeUsers && ids.length) {
      const usersData = await prisma.user.findMany({
        where: { id: { in: ids.slice(0, 50) } },
        select: {
          id: true,
          name: true,
          email: true,
          planExpiresAt: true,
          deviceTokens: { select: { platform: true } },
        },
      });
      response.sampleUsers = usersData.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        planExpiresAt: u.planExpiresAt,
        deviceCount: u.deviceTokens.length,
        platforms: Array.from(new Set(u.deviceTokens.map((d) => d.platform).filter(Boolean))) as string[],
      }));
    }
    res.json(response);
  } catch (e) { next(e); }
});

router.post('/push/campaign', async (req: AuthedRequest, res, next) => {
  try {
    const title = String(req.body?.title ?? '').trim();
    const body = String(req.body?.body ?? '').trim();
    const route = req.body?.route ? String(req.body.route) : undefined;
    const filter = parseAudienceFilter(req.body?.filter);
    if (!title || !body) { res.status(400).json({ error: 'title e body são obrigatórios' }); return; }
    if (!Object.keys(filter).length) { res.status(400).json({ error: 'Escolha ao menos um público (para todos, use o push global).' }); return; }
    const scheduledAt = req.body?.scheduledAt ? new Date(String(req.body.scheduledAt)) : null;
    if (scheduledAt && (!scheduledAt.getTime() || Number.isNaN(scheduledAt.getTime()))) { res.status(400).json({ error: 'scheduledAt inválido' }); return; }

    if (scheduledAt && scheduledAt.getTime() > Date.now() + 60000) {
      const campaign = await prisma.pushCampaign.create({
        data: { name: title.slice(0, 60), title, body, route: route ?? null, audienceFilter: filter as object, scheduledAt, createdBy: req.userId ?? null },
      });
      console.log(`[admin] push campaign AGENDADA por ${req.userId} p/ ${scheduledAt.toISOString()}: "${title}"`);
      res.status(201).json({ ok: true, scheduled: true, campaignId: campaign.id, at: scheduledAt.toISOString() });
      return;
    }

    const { sent } = await dispatchCampaign({ title, body, route, filter });
    await prisma.pushCampaign.create({
      data: { name: title.slice(0, 60), title, body, route: route ?? null, audienceFilter: filter as object, sentAt: new Date(), sentCount: sent, createdBy: req.userId ?? null },
    }).catch(() => {});
    console.log(`[admin] push campaign enviada por ${req.userId}: "${title}" → ${sent} usuário(s)`);
    res.json({ ok: true, sent });
  } catch (e) { next(e); }
});

// BLOQUEAR / DESBLOQUEAR usuário (super admin). Usuário bloqueado, ao logar, recebe
// mensagem amigável (vaga) p/ contatar o suporte; a sessão ativa dele é derrubada (requireAuth).
router.post('/users/:id/block', async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    if (id === req.userId) { res.status(400).json({ error: 'Você não pode bloquear a si mesmo.' }); return; }
    await prisma.user.update({ where: { id }, data: { blocked: true } });
    void audit('BLOCK_USER', req, { targetType: 'USER', targetId: id, after: { blocked: true } });
    console.log(`[admin] usuário ${id} bloqueado por ${req.userId}`);
    res.json({ ok: true, blocked: true });
  } catch (e) { next(e); }
});
router.post('/users/:id/unblock', async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    await prisma.user.update({ where: { id }, data: { blocked: false } });
    void audit('UNBLOCK_USER', req, { targetType: 'USER', targetId: id, after: { blocked: false } });
    console.log(`[admin] usuário ${id} desbloqueado por ${req.userId}`);
    res.json({ ok: true, blocked: false });
  } catch (e) { next(e); }
});

// RESET MFA — admin desativa o MFA de um usuário sem exigir código TOTP (lockout recovery).
// Limpa os campos MFA do User (paciente) E do Doctor (se tiver conta de médico vinculada).
router.post('/users/:id/reset-mfa', async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const mfaClear = { mfaEnabled: false, mfaSecretEncrypted: null, mfaSecretIv: null, mfaSecretAuthTag: null, mfaConfirmedAt: null };
    const user = await prisma.user.update({ where: { id }, data: mfaClear, select: { id: true, email: true, name: true } });
    // await (não void): o teste lê o auditLog logo após a resposta — fire-and-forget
    // perdia a corrida no runner lento do CI (mesma família do flake DOCTOR_REVIEW_UPSERTED).
    await audit('RESET_MFA', req, { targetType: 'USER', targetId: id, after: { mfaEnabled: false, resetBy: 'admin' } });
    console.log(`[admin] MFA resetado para ${user.email} (${id}) por ${req.userId}`);
    res.json({ ok: true, mfaEnabled: false, message: `MFA desativado para ${user.name || user.email}. Ele pode logar com senha e reconfigurar.` });
  } catch (e) { next(e); }
});

// ===== SESSÕES & LOGINS — histórico de acesso no admin (Fase 1: só leitura) =====
// audit_log já registra LOGIN_SUCCESS/FAILED/BLOCKED (usuário e médico) com hora,
// IP e aparelho — aqui só agregamos. Tempo de sessão ("quanto tempo ficou no app")
// exige heartbeat (Fase 2: lastActiveAt throttled + migration aditiva).
router.get('/logins/overview', async (req, res, next) => {
  try {
    const days = Math.min(90, Math.max(7, Number(req.query.days) || 30));
    const since = new Date(Date.now() - days * 86_400_000);
    const rows = await prisma.auditLog.findMany({
      where: { action: { in: ['LOGIN_SUCCESS', 'LOGIN_FAILED', 'LOGIN_BLOCKED'] }, createdAt: { gte: since } },
      select: { action: true, actorType: true, actorId: true, createdAt: true, after: true },
      orderBy: { createdAt: 'asc' },
      take: 50_000,
    });
    // Logins de STAFF/dono (testes diários) não contaminam as métricas — o gráfico
    // conta USUÁRIO REAL. Configurável via env (lista de e-mails, vírgula); a
    // timeline individual continua mostrando tudo (inclusive staff, p/ debug).
    const EXCLUDED_EMAILS = (process.env.EXCLUDE_LOGIN_EMAILS ?? 'edmls2008@gmail.com')
      .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const dayMap = new Map<string, { success: number; failed: number }>();
    const byHour = Array.from({ length: 24 }, () => 0);
    const byWeekday = Array.from({ length: 7 }, () => 0);
    const failReasons = new Map<string, number>();
    const users = new Set<string>();
    let success = 0, failed = 0, doctors = 0;
    for (const r of rows) {
      const rowEmail = String((r.after as any)?.email ?? '').toLowerCase();
      if (rowEmail && EXCLUDED_EMAILS.includes(rowEmail)) continue;
      const ok = r.action === 'LOGIN_SUCCESS';
      if (ok) {
        success++;
        if (r.actorId) users.add(`${r.actorType}:${r.actorId}`);
        byHour[r.createdAt.getHours()]++;
        byWeekday[r.createdAt.getDay()]++;
        if (r.actorType === 'DOCTOR') doctors++;
      } else {
        failed++;
        const reason = String((r.after as any)?.reason ?? 'outro');
        failReasons.set(reason, (failReasons.get(reason) ?? 0) + 1);
      }
      const k = r.createdAt.toISOString().slice(0, 10);
      const d = dayMap.get(k) ?? { success: 0, failed: 0 };
      if (ok) d.success++; else d.failed++;
      dayMap.set(k, d);
    }
    // Dias vazios preenchidos — o gráfico não pode ter buraco.
    const perDay: { day: string; success: number; failed: number }[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const k = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
      perDay.push({ day: k, ...(dayMap.get(k) ?? { success: 0, failed: 0 }) });
    }
    res.json({
      days,
      totals: { success, failed, users: users.size, doctors },
      perDay,
      byHour: byHour.map((count, hour) => ({ hour, count })),
      byWeekday: byWeekday.map((count, weekday) => ({ weekday, count })), // 0 = domingo
      failReasons: [...failReasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([reason, count]) => ({ reason, count })),
    });
  } catch (e) { next(e); }
});

// Busca de usuário por nome/e-mail (pra abrir a timeline de sessões dele).
router.get('/logins/user-search', async (req, res, next) => {
  try {
    const q = String(req.query.q ?? '').trim();
    if (q.length < 2) { res.json({ users: [] }); return; }
    // ADMIN (staff) não aparece na busca. OWNER = dono da conta (o paciente) — aparece.
    // Filtro em JS: simples e sem ginástica de enum/null no Prisma (máx. 20 linhas).
    const found = await prisma.user.findMany({
      where: { OR: [{ email: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }] },
      select: { id: true, name: true, email: true, role: true, lastActiveDay: true, lastActiveAt: true, createdAt: true },
      take: 20,
      orderBy: { createdAt: 'desc' },
    });
    const users = found.filter((u) => u.role !== 'ADMIN').slice(0, 10);
    res.json({ users });
  } catch (e) { next(e); }
});

// Timeline de LOGIN_* de um usuário (últimos 150 eventos, mais recente primeiro).
router.get('/logins/user/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const [user, events] = await Promise.all([
      prisma.user.findUnique({ where: { id }, select: { id: true, name: true, email: true, role: true, lastActiveDay: true, lastActiveAt: true, createdAt: true } }),
      prisma.auditLog.findMany({
        where: { actorId: id, action: { startsWith: 'LOGIN_' } },
        select: { action: true, actorType: true, after: true, ip: true, userAgent: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 150,
      }),
    ]);
    if (!user) { res.status(404).json({ error: 'Usuário não encontrado.' }); return; }
    res.json({
      user,
      events: events.map((e) => ({
        at: e.createdAt,
        action: e.action,
        via: (e.after as any)?.via ?? null,
        reason: (e.after as any)?.reason ?? null,
        ip: e.ip,
        ua: e.userAgent,
      })),
    });
  } catch (e) { next(e); }
});

// ===== BACKOFFICE — endpoints read-only dos novos módulos (todos atrás de requireAdmin) =====

// MÉDICOS — lista CRM/UF + validação e-mail + pacientes compartilhados ativos + status de bloqueio.
router.get('/doctors', async (_req, res, next) => {
  try {
    const [doctors, total] = await Promise.all([
      prisma.doctor.findMany({
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: {
          id: true,
          name: true,
          crm: true,
          crmUf: true,
          specialty: true,
          email: true,
          emailVerified: true,
          photoUrl: true,
          createdAt: true,
          blocked: true,
          blockedAt: true,
          blockedReason: true,
          verificationStatus: true, // KYC: chip "Identidade" de cada médico no painel
          _count: { select: { shares: { where: { active: true } } } },
        },
      }),
      prisma.doctor.count(),
    ]);
    res.json({ doctors, total });
  } catch (e) { next(e); }
});

// KYC do médico (spec verificação §3): decisões humanas. needs_admin decide AQUI; uaiid_review
// decide no painel do UaiID (aqui só leitura). Legados: aprovação em lote.
router.get('/doctors/verification-queue', async (_req, res, next) => {
  try {
    const review = await prisma.doctorVerification.findMany({
      where: { decision: { in: ['needs_admin', 'uaiid_review'] }, decidedBy: null, doctorId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true, providerId: true, crm: true, status: true, reasonCode: true, decision: true, documentName: true,
        cfmName: true, nameRatio: true, score: true, createdAt: true,
        doctor: { select: { id: true, name: true, crm: true, crmUf: true, email: true, verificationStatus: true } },
      },
    });
    const crms = [...new Set(review.map((a) => a.crm))];
    const counts = crms.length
      ? await prisma.doctorVerification.groupBy({ by: ['crm'], where: { crm: { in: crms } }, _count: { _all: true } })
      : [];
    const byCrm = new Map(counts.map((c) => [c.crm, c._count._all]));
    const legacy = await prisma.doctor.findMany({
      where: { verificationStatus: 'legacy' },
      orderBy: { createdAt: 'asc' },
      take: 500,
      select: { id: true, name: true, crm: true, crmUf: true, email: true, createdAt: true },
    });
    res.json({
      review: review.map((a) => ({
        ...a,
        priorAttempts: (byCrm.get(a.crm) ?? 1) - 1,
        decideIn: a.decision === 'uaiid_review' ? 'uaiid' : 'drexame',
        // O nome que o paciente VÊ (o do perfil, texto livre) bate com o do CFM? Nada o amarrava (re-revisão #6): um
        // médico verificado podia se cadastrar como "Dra. <colega conhecido>" com o CRM dele. Só sinaliza ao dono
        // (null = sem nome do CFM para comparar); quem decide é ele, olhando os dois nomes lado a lado.
        displayNameMatch: a.cfmName && a.doctor
          ? strictName(stripDoctorTitle(a.doctor.name)) !== '' && strictName(stripDoctorTitle(a.doctor.name)) === strictName(a.cfmName)
          : null,
      })),
      legacy,
    });
  } catch (e) { next(e); }
});

// Decisão humana idempotente e serializada por médico (advisory lock — padrão doctor.routes:1352):
// duplo clique/vários admins concorrentes → um aplica, o outro vê o estado novo e vem `unchanged`.
// Aprovar só vale a partir da fila (needs_admin); recusar vale de qualquer estado (revoga approved).
router.post('/doctors/:id/verification/approve', async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const note = req.body?.note ? String(req.body.note).slice(0, 500) : null;
    const out = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'kyc-doctor:' + id}))`; // MESMA trava do kyc/sync.ts (I1)
      const doc = await tx.doctor.findUnique({ where: { id }, select: { id: true, name: true, email: true, crm: true, verificationStatus: true, identityLockedAt: true } });
      if (!doc) return { notFound: true as const };
      const latest = await tx.doctorVerification.findFirst({ where: { doctorId: id }, orderBy: { createdAt: 'desc' }, select: { id: true, decision: true, decidedBy: true } });
      if (doc.verificationStatus === 'approved') {
        // Idempotente (2º clique / outro admin). E tira da fila as tentativas `needs_admin` que ficaram abertas
        // (revisão final I2: médico aprovado em lote ou por outro caminho com uma verificação concluída depois) —
        // senão ficam ali para sempre. NUNCA carimba `uaiid_review`: quem decide é o painel do UaiID, e marcar como
        // "decidida por humano" fazia o sync ignorar um veredito de FRAUDE posterior (re-revisão, regressão do lote).
        await tx.doctorVerification.updateMany({ where: { doctorId: id, decidedBy: null, decision: 'needs_admin' }, data: { decision: 'approved', decidedBy: req.userId! } });
        return { unchanged: true as const };
      }
      // Aprovar vale a partir da fila: médico em needs_admin, OU LEGADO que concluiu a verificação e espera o dono
      // (revisão final I2: o sync mantém o legado como `legacy` mas o põe na fila com "pronto para aprovar" — sem
      // isto o botão devolvia 409 e a entrada nunca saía). Legado SEM verificação concluída segue 409: o lote é o caminho.
      const awaitingDrexame = !!latest && !latest.decidedBy && latest.decision === 'needs_admin';
      if (doc.verificationStatus !== 'needs_admin' && !(doc.verificationStatus === 'legacy' && awaitingDrexame)) return { invalidState: doc.verificationStatus };
      // Identidade TRAVADA na aprovação (re-revisão #5): nome/CPF/CRM não mudam mais depois que o dono aprovou
      // (antes o médico do convite aprovado podia renomear o perfil para o nome de um colega conhecido).
      await tx.doctor.update({ where: { id }, data: { verificationStatus: 'approved', verifiedAt: new Date(), verifiedBy: req.userId!, ...(doc.identityLockedAt ? {} : { identityLockedAt: new Date() }) } });
      if (latest) await tx.doctorVerification.update({ where: { id: latest.id }, data: { decision: 'approved', decidedBy: req.userId! } });
      // As demais tentativas `needs_admin` abertas do mesmo médico saem da fila junto (re-revisão m3).
      await tx.doctorVerification.updateMany({ where: { doctorId: id, decidedBy: null, decision: 'needs_admin' }, data: { decision: 'approved', decidedBy: req.userId! } });
      return { doc };
    });
    if ('notFound' in out) { res.status(404).json({ code: 'NOT_FOUND', error: 'Médico não encontrado.' }); return; }
    if ('invalidState' in out) { res.status(409).json({ code: 'INVALID_STATE', status: out.invalidState, error: 'Só dá para aprovar quem está em análise na fila do Dr. Exame.' }); return; }
    if ('unchanged' in out) { res.json({ ok: true, status: 'approved', unchanged: true }); return; }
    void audit('DOCTOR_VERIFICATION_DECIDED', req, { targetType: 'DOCTOR', targetId: id, before: { status: out.doc.verificationStatus }, after: { status: 'approved', crm: out.doc.crm, note } });
    void notifyDoctorKyc(out.doc, 'approved'); // e-mail premium "Sua conta foi aprovada"
    // Coorte Fundador (landing /para-medicos): regra individual 5% criada JÁ na aprovação —
    // antes do 1º agendamento, que congela o snapshot (doctor.routes resolve no booking).
    // Falhar aqui NÃO derruba a aprovação: volta no response pro dono criar manual na tela de regras.
    let founderRule: { created: boolean; reason: string; founderCount?: number };
    try {
      founderRule = await ensureFounderRule(id);
      if (founderRule.created) {
        console.log(`[founder] regra ${FOUNDER_BPS}bps criada p/ médico ${id} (${founderRule.founderCount}/${FOUNDER_LIMIT})`);
        void audit('FOUNDER_RULE_CREATED', req, { targetType: 'DOCTOR', targetId: id, after: { platformBps: FOUNDER_BPS, founderCount: founderRule.founderCount } });
      }
    } catch (e: any) {
      founderRule = { created: false, reason: 'error' };
      console.error('[founder] falha ao criar regra fundador (criar manual):', id, e?.message);
    }
    res.json({ ok: true, status: 'approved', founderRule });
  } catch (e) { next(e); }
});

router.post('/doctors/:id/verification/reject', async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const reason = String(req.body?.reason ?? '').trim().slice(0, 500);
    if (!reason) { res.status(400).json({ code: 'REASON_REQUIRED', error: 'Informe o motivo.' }); return; }
    const out = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'kyc-doctor:' + id}))`; // MESMA trava do kyc/sync.ts (I1)
      const doc = await tx.doctor.findUnique({ where: { id }, select: { id: true, name: true, email: true, crm: true, verificationStatus: true } });
      if (!doc) return { notFound: true as const };
      if (doc.verificationStatus === 'rejected') return { unchanged: true as const }; // idempotente: 1º motivo é o que vale
      const latest = await tx.doctorVerification.findFirst({ where: { doctorId: id }, orderBy: { createdAt: 'desc' }, select: { id: true } });
      await tx.doctor.update({ where: { id }, data: { verificationStatus: 'rejected', verifiedAt: null, verifiedBy: null } });
      if (latest) await tx.doctorVerification.update({ where: { id: latest.id }, data: { decision: 'rejected', decidedBy: req.userId!, reasonCode: 'admin_rejected' } });
      // Recusar o médico decide TUDO dele: as demais tentativas abertas (fila do dono ou revisão no UaiID) saem da fila
      // (re-revisão m3). Um veredito de fraude posterior segue valendo: o sync o trata antes de olhar "decidida".
      await tx.doctorVerification.updateMany({ where: { doctorId: id, decidedBy: null, decision: { in: ['needs_admin', 'uaiid_review'] } }, data: { decision: 'rejected', decidedBy: req.userId! } });
      return { doc };
    });
    if ('notFound' in out) { res.status(404).json({ code: 'NOT_FOUND', error: 'Médico não encontrado.' }); return; }
    if ('unchanged' in out) { res.json({ ok: true, status: 'rejected', unchanged: true }); return; }
    void audit('DOCTOR_VERIFICATION_DECIDED', req, { targetType: 'DOCTOR', targetId: id, before: { status: out.doc.verificationStatus }, after: { status: 'rejected', crm: out.doc.crm, reason } });
    void notifyDoctorKyc(out.doc, 'rejected', 'admin_rejected', reason); // o motivo escrito pelo dono vai no e-mail do médico (dono, 28/10)
    res.json({ ok: true, status: 'rejected' });
  } catch (e) { next(e); }
});

router.post('/doctors/verification/approve-legacy', async (req: AuthedRequest, res, next) => {
  try {
    const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, 500) : [];
    if (!ids.length) { res.status(400).json({ code: 'IDS_REQUIRED', error: 'Informe os médicos.' }); return; }
    // Só quem É legado agora (o lote nunca mexe em pending/needs_admin/…). `verifiedBy: legacy_bulk:<admin>` marca que
    // NÃO houve verificação de identidade — o selo "Identidade verificada" dos pacientes exige uma verificação de
    // verdade (revisão final M13: o lote dava o selo a quem nunca foi verificado).
    const legacyIds = (await prisma.doctor.findMany({ where: { id: { in: ids }, verificationStatus: 'legacy' }, select: { id: true } })).map((d) => d.id).sort();
    // Re-revisão (regressão do I2): quem tem verificação em andamento na fila (ex.: name_mismatch = sinal de impostor,
    // ou revisão no UaiID) ou tentativa RECUSADA NÃO entra no lote. Antes o lote apagava esse alerta da fila e, por a
    // tentativa virar "decidida por humano", um veredito de fraude posterior do UaiID era ignorado — o médico seguia
    // atendendo e recebendo repasse. Esses o dono decide UM A UM pela fila (aprovar ou recusar).
    // Tudo dentro da trava POR MÉDICO (mesma do sync e do approve/reject), em ordem fixa → sem deadlock.
    const { approved, skipped } = legacyIds.length
      ? await prisma.$transaction(async (tx) => {
        for (const id of legacyIds) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'kyc-doctor:' + id}))`;
        const flagged = await tx.doctorVerification.findMany({
          where: { doctorId: { in: legacyIds }, OR: [{ decidedBy: null, decision: { in: ['needs_admin', 'uaiid_review'] } }, { decision: 'rejected' }] },
          select: { doctorId: true, decision: true },
        });
        const skip = new Map<string, 'verificacao_em_andamento' | 'verificacao_recusada'>();
        for (const f of flagged) if (f.doctorId && !skip.has(f.doctorId)) skip.set(f.doctorId, f.decision === 'rejected' ? 'verificacao_recusada' : 'verificacao_em_andamento');
        const eligible = legacyIds.filter((id) => !skip.has(id));
        const r = eligible.length
          ? await tx.doctor.updateMany({
            where: { id: { in: eligible }, verificationStatus: 'legacy' },
            data: { verificationStatus: 'approved', verifiedAt: new Date(), verifiedBy: `legacy_bulk:${req.userId}` },
          })
          : { count: 0 };
        return { approved: r.count, skipped: [...skip].map(([id, reason]) => ({ id, reason })) };
      }, { timeout: 30_000, maxWait: 10_000 })
      : { approved: 0, skipped: [] as Array<{ id: string; reason: string }> };
    void audit('DOCTOR_VERIFICATION_DECIDED', req, { targetType: 'DOCTOR', after: { status: 'approved', via: 'legacy_bulk', ids, count: approved, skipped } });
    res.json({ ok: true, approved, skipped });
  } catch (e) { next(e); }
});

// Bloquear médico (suspensão de acesso ao portal e teleconsultas)
router.post('/doctors/:id/block', async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const reason = req.body?.reason ? String(req.body.reason).trim() : null;
    const doctor = await prisma.doctor.update({
      where: { id },
      data: {
        blocked: true,
        blockedAt: new Date(),
        blockedReason: reason,
      },
      select: { id: true, name: true, crm: true, blocked: true, blockedAt: true, blockedReason: true },
    });
    void audit('ADMIN_BLOCK_DOCTOR', req, {
      targetType: 'DOCTOR',
      targetId: id,
      after: { blocked: true, reason, crm: doctor.crm },
    });
    res.json({ ok: true, doctor });
  } catch (e) { next(e); }
});

// Desbloquear médico (restaura acesso ao portal)
router.post('/doctors/:id/unblock', async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const doctor = await prisma.doctor.update({
      where: { id },
      data: {
        blocked: false,
        blockedAt: null,
        blockedReason: null,
      },
      select: { id: true, name: true, crm: true, blocked: true, blockedAt: true, blockedReason: true },
    });
    void audit('ADMIN_UNBLOCK_DOCTOR', req, {
      targetType: 'DOCTOR',
      targetId: id,
      after: { blocked: false, crm: doctor.crm },
    });
    res.json({ ok: true, doctor });
  } catch (e) { next(e); }
});

// EXAMES — lista (filtro ?status= e ?search= opcionais) + contagem por status + recentes com falha.
router.get('/exams', async (req, res, next) => {
  try {
    const status = String(req.query.status ?? '').trim();
    const search = String(req.query.search ?? '').trim();

    const where: any = {};
    if (status && status !== 'ALL') {
      where.status = status;
    }
    if (search) {
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { patient: { fullName: { contains: search, mode: 'insensitive' } } },
      ];
    }

    const [examRows, byStatus, recentFailed] = await Promise.all([
      prisma.exam.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 150,
        select: {
          id: true,
          title: true,
          kind: true,
          status: true,
          // Caminho/chave do arquivo NUNCA sai na resposta: vira `fileKind` ('image' | 'pdf') lá embaixo.
          filePath: true,
          performedAt: true,
          createdAt: true,
          extractionError: true,
          failureKind: true,
          rawExtraction: true,
          patientId: true,
          pageCount: true,
          fileSizeBytes: true,
          _count: { select: { items: true } },
          patient: {
            select: {
              id: true,
              fullName: true,
              // Dono 26/10: foto do paciente na lista de exames do admin (photoUrlFor
              // no client gera a URL autenticada; sem foto → iniciais no Avatar).
              photoUrl: true,
              // HOTFIX 26/10 (500 no prod): select pedia owner.phone — campo NÃO
              // existe no model User (validação do Prisma derruba a rota INTEIRA).
              // Telefone de contato de paciente não modelado; admin usa e-mail.
              owner: { select: { id: true, email: true } },
            },
          },
        },
      }),
      prisma.exam.groupBy({ by: ['status'], _count: true }),
      prisma.exam.findMany({
        where: { status: 'FAILED' },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: {
          id: true,
          title: true,
          extractionError: true,
          failureKind: true,
          rawExtraction: true,
          createdAt: true,
          patient: { select: { fullName: true } },
        },
      }),
    ]);
    const exams = examRows.map(({ filePath, ...rest }) => ({ ...rest, fileKind: examFileKind(filePath) ?? null }));
    res.json({ exams, byStatus, recentFailed });
  } catch (e) { next(e); }
});

// ADMIN: arquivo de um exame. Para diagnosticar uma falha de extração o admin precisa VER o que o
// paciente enviou (foto torta, pedido médico em vez do resultado, PDF sem camada de texto...).
// Dono 24/11: "não sei como ver o preview do exame rejeitado no admin" — não existia rota para isso.
// Mesmo fluxo do GET /api/exams/:id/file do paciente (S3 pré-assinado em prod, disco em dev), sem
// checagem de posse: o acesso vem de requireAdmin (no router) e fica AUDITADO — laudo é dado sensível (LGPD).
router.get('/exams/:id/file', async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const exam = await prisma.exam.findUnique({ where: { id }, select: { id: true, filePath: true } });
    if (!exam || !exam.filePath) {
      res.status(404).json({ error: 'Arquivo não encontrado' });
      return;
    }
    await audit('VIEW_EXAM_FILE', req, { targetType: 'EXAM', targetId: id });
    const r = await resolveExamFile(exam.filePath);
    if (r.kind === 'url') {
      res.redirect(302, r.url as string);
      return;
    }
    res.setHeader('Content-Type', mediaTypeFromRef(exam.filePath));
    // Arquivo órfão (sumiu do disco depois do upload) → 404 limpo; stream sem error handler derruba o processo.
    const stream = fs.createReadStream(r.file as string);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.setHeader('Content-Type', 'application/json');
        res.status(404).json({ error: 'Arquivo não encontrado' });
      } else res.end();
    });
    stream.pipe(res);
  } catch (e) { next(e); }
});

// ADMIN: salvar diagnóstico / feedback de falha em exame
router.patch('/exams/:id/failure-feedback', async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const { failureKind, failureReason, adminNotes } = req.body || {};

    const existing = await prisma.exam.findUnique({
      where: { id },
      select: { id: true, rawExtraction: true, failureKind: true, status: true },
    });
    if (!existing) return res.status(404).json({ error: 'Exame não encontrado' });

    const raw = (typeof existing.rawExtraction === 'object' && existing.rawExtraction !== null)
      ? (existing.rawExtraction as Record<string, any>)
      : {};

    // fix 26/10: `req.user` não existe em AuthedRequest (é userId) — email do admin
    // revisor vem do banco (best-effort; sem userId = 'admin').
    const reviewer = req.userId
      ? ((await prisma.user.findUnique({ where: { id: req.userId }, select: { email: true } }))?.email ?? 'admin')
      : 'admin';

    const updatedRaw = {
      ...raw,
      adminReview: {
        failureReason: failureReason || null,
        adminNotes: adminNotes || null,
        reviewedAt: new Date().toISOString(),
        reviewedBy: reviewer,
      },
    };

    const updated = await prisma.exam.update({
      where: { id },
      data: {
        failureKind: failureKind || existing.failureKind,
        rawExtraction: updatedRaw,
      },
      select: {
        id: true,
        failureKind: true,
        rawExtraction: true,
      },
    });

    await audit('EXAM_FAILURE_FEEDBACK', req, {
      targetType: 'EXAM',
      targetId: id,
      after: { failureKind, failureReason, adminNotes },
    });

    res.json({ ok: true, exam: updated });
  } catch (e) { next(e); }
});

// ADMIN: reprocessar extração de exame
router.post('/exams/:id/reprocess', async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const exam = await prisma.exam.findUnique({ where: { id }, select: { id: true, status: true } });
    if (!exam) return res.status(404).json({ error: 'Exame não encontrado' });

    await prisma.exam.update({
      where: { id },
      data: { status: 'EXTRACTING', extractionError: null },
    });

    runExtraction(exam.id).catch((e) => console.error('[admin:reprocess] extração falhou:', e?.message));

    await audit('REPROCESS_EXAM', req, {
      targetType: 'EXAM',
      targetId: id,
    });

    res.json({ ok: true, id: exam.id, status: 'EXTRACTING' });
  } catch (e) { next(e); }
});


// IA & ALERTAS — ai_analyses (volume histórico, tem dados) + AiUsageLog (custo/latência, novo).
router.get('/ia-usage', async (_req, res, next) => {
  try {
    const [recent, analysesCount, byModel, agg] = await Promise.all([
      prisma.aiAnalysis.findMany({ orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, type: true, modelUsed: true, tokenUsage: true, createdAt: true, exam: { select: { title: true } } } }),
      prisma.aiAnalysis.count(),
      prisma.aiAnalysis.groupBy({ by: ['modelUsed'], _count: true }),
      prisma.aiUsageLog.aggregate({ _sum: { costBrl: true, promptTokens: true, completionTokens: true }, _avg: { latencyMs: true }, _count: true }),
    ]);
    res.json({ recent, analysesCount, byModel, totalLogs: agg._count, totalCost: agg._sum.costBrl ?? 0, totalTokens: (agg._sum.promptTokens ?? 0) + (agg._sum.completionTokens ?? 0), avgLatency: Math.round(agg._avg.latencyMs ?? 0) });
  } catch (e) { next(e); }
});

// SAÚDE TÉCNICA — status do sistema: exames por status, jobs presos, falhas 24h, IA, db.
router.get('/tech', async (_req, res, next) => {
  try {
    const [examStatus, stuck, failed24h, aiCount, users, devices, jobs] = await Promise.all([
      prisma.exam.groupBy({ by: ['status'], _count: true }),
      prisma.exam.count({ where: { status: 'EXTRACTING' } }),
      prisma.exam.count({ where: { status: 'FAILED', createdAt: { gte: new Date(Date.now() - 86400000) } } }),
      prisma.aiAnalysis.count(),
      prisma.user.count(),
      prisma.deviceToken.count(),
      prisma.processingJob.count({ where: { status: { in: ['QUEUED', 'RUNNING'] } } }),
    ]);
    res.json({ examStatus, stuck, failed24h, aiCount, users, devices, jobs, db: 'ok', ts: new Date().toISOString() });
  } catch (e) { next(e); }
});

// AUDITORIA — lê o AuditLog dedicado (LGPD): login/acesso do usuário + ações admin/doctor/sistema.
// Filtros (query, todos opcionais): kind (logins|access|admin|all), action, actorType,
//   userId (=actorId), from, to (datas ISO). Paginação: take (1-200, default 50), skip.
router.get('/audit', async (req: AuthedRequest, res, next) => {
  try {
    const q = (req.query || {}) as Record<string, string>;
    const take = Math.min(Math.max(Number(q.take ?? 50) || 50, 1), 200);
    const skip = Math.max(Number(q.skip ?? 0) || 0, 0);
    const kind = q.kind ?? '';
    const conds: any[] = [];
    if (q.action) conds.push({ action: q.action });
    if (q.actorType) conds.push({ actorType: q.actorType });
    const userSearch = (q.userId || q.search || '').trim();
    if (userSearch) {
      const [matchedUsers, matchedDoctors] = await Promise.all([
        prisma.user.findMany({
          where: { OR: [{ id: userSearch }, { email: { contains: userSearch, mode: 'insensitive' } }, { name: { contains: userSearch, mode: 'insensitive' } }] },
          select: { id: true },
          take: 50,
        }).catch(() => []),
        prisma.doctor.findMany({
          where: { OR: [{ id: userSearch }, { email: { contains: userSearch, mode: 'insensitive' } }, { name: { contains: userSearch, mode: 'insensitive' } }] },
          select: { id: true },
          take: 50,
        }).catch(() => []),
      ]);
      const ids = [...new Set([userSearch, ...matchedUsers.map((u) => u.id), ...matchedDoctors.map((d) => d.id)])];
      conds.push({ OR: [{ actorId: { in: ids } }, { targetId: { in: ids } }] });
    }
    if (kind === 'logins') conds.push({ action: { startsWith: 'LOGIN' } });
    else if (kind === 'access') conds.push({ action: 'ACCESS' });
    else if (kind === 'admin') { conds.push({ action: { not: { startsWith: 'LOGIN' } } }, { action: { not: 'ACCESS' } }); }
    if (q.from || q.to) {
      const createdAt: any = {};
      if (q.from) createdAt.gte = new Date(q.from);
      if (q.to) createdAt.lte = new Date(q.to);
      conds.push({ createdAt });
    }
    const where = conds.length ? { AND: conds } : {};
    const [auditLogs, count, byAction, byActorType] = await Promise.all([
      prisma.auditLog.findMany({
        where, orderBy: { createdAt: 'desc' }, take, skip,
        select: { id: true, actorType: true, actorId: true, action: true, targetType: true, targetId: true, ip: true, before: true, after: true, createdAt: true },
      }),
      prisma.auditLog.count({ where }),
      prisma.auditLog.groupBy({ by: ['action'], _count: true, where }),
      prisma.auditLog.groupBy({ by: ['actorType'], _count: true, where }),
    ]);
    // Lookup de nome/email dos actors (actorId/targetId são cuid — a tela precisa identificar a
    // PESSOA, não um hash). Busca só os IDs que aparecem nesta página.
    const ids = new Set<string>();
    for (const l of auditLogs) {
      if (l.actorId) ids.add(l.actorId);
      if ((l.targetType === 'USER' || l.targetType === 'DOCTOR') && l.targetId) ids.add(l.targetId);
    }
    const [uRows, dRows] = await Promise.all([
      prisma.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true, email: true } }),
      prisma.doctor.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true, email: true } }),
    ]);
    const actors: Record<string, { name: string; email: string; type: string }> = {};
    for (const u of uRows) actors[u.id] = { name: u.name, email: u.email, type: 'USER' };
    for (const dd of dRows) actors[dd.id] = { name: dd.name, email: dd.email, type: 'DOCTOR' };
    res.json({ auditLogs, count, byAction, byActorType, take, skip, actors });
  } catch (e) { next(e); }
});

// RISK QUALITY — taxa de aprovação do plano de ação por condição (loop de melhoria da IA).
// Agrega RiskFeedback × RiskAssessment pra mostrar onde refinar os cards .md e os prompts.
router.get('/risk-quality', async (_req, res, next) => {
  try {
    const byCondition = await prisma.$queryRaw<{ conditionKey: string; total: number; up: number; down: number }[]>`
      SELECT ra."conditionKey" AS "conditionKey",
             COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE rf.rating = 1)::int AS up,
             COUNT(*) FILTER (WHERE rf.rating = 0)::int AS down
      FROM risk_feedbacks rf
      JOIN risk_assessments ra ON ra.id = rf."riskAssessmentId"
      GROUP BY ra."conditionKey"
      ORDER BY total DESC`;
    const totalFeedbacks = await prisma.riskFeedback.count();
    const negativeComments = await prisma.riskFeedback.findMany({
      where: { rating: 0, NOT: { comment: null } },
      orderBy: { createdAt: 'desc' }, take: 20,
      include: { riskAssessment: { select: { conditionKey: true } } },
    });
    res.json({ byCondition, totalFeedbacks, negativeComments });
  } catch (e) { next(e); }
});

// RISK DATASET (FLYWHEEL) — registros ANONIMIZADOS (sem PHI) doados por opt-in, p/ retreinar o ML.
router.get('/risk-dataset', async (_req, res, next) => {
  try {
    const [records, byCondition, total] = await Promise.all([
      prisma.dataContributionRecord.findMany({ orderBy: { createdAt: 'desc' }, take: 5000 }),
      prisma.dataContributionRecord.groupBy({ by: ['conditionKey'], _count: true }),
      prisma.dataContributionRecord.count(),
    ]);
    res.json({ total, count: records.length, byCondition, records });
  } catch (e) { next(e); }
});

// PUSH CAMPAIGNS — histórico de campanhas enviadas.
router.get('/push/campaigns', async (_req, res, next) => {
  try { res.json({ campaigns: await prisma.pushCampaign.findMany({ orderBy: { createdAt: 'desc' }, take: 30 }) }); } catch (e) { next(e); }
});

// SUPPORT TICKETS — fila do backoffice: lista (user + não-lidos), thread, responder (notifica usuário), status.
router.get('/tickets', async (req, res, next) => {
  try {
    const status = req.query.status as string | undefined;
    const where: any = {};
    if (status && ['open', 'pending', 'closed'].includes(status)) where.status = status;
    const [tickets, openCount, unreadByAdmin] = await Promise.all([
      prisma.supportTicket.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 100 }),
      prisma.supportTicket.count({ where: { status: 'open' } }),
      prisma.supportTicket.count({ where: { unreadByAdmin: true } }),
    ]);
    const userIds = [...new Set(tickets.map((t) => t.userId))];
    const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }) : [];
    const userMap = new Map(users.map((u) => [u.id, u]));
    res.json({ tickets: tickets.map((t) => ({ ...t, user: userMap.get(t.userId) ?? null })), openCount, unreadByAdmin });
  } catch (e) { next(e); }
});
// admin cria chamado manualmente (mantém compat; o paciente cria via /api/tickets)
router.post('/tickets', async (req: AuthedRequest, res, next) => {
  try {
    const userId = String(req.body?.userId ?? '');
    const subject = String(req.body?.subject ?? '').trim();
    if (!userId || !subject) { res.status(400).json({ error: 'userId e subject são obrigatórios' }); return; }
    const t = await prisma.supportTicket.create({ data: { userId, subject, priority: String(req.body?.priority ?? 'normal'), unreadByAdmin: false } });
    void audit('CREATE_TICKET', req, { targetType: 'TICKET', targetId: t.id });
    res.json({ ok: true, id: t.id });
  } catch (e) { next(e); }
});
// ver thread completa + dados do usuário (URL do anexo aponta pro endpoint admin)
router.get('/tickets/:id', async (req, res, next) => {
  try {
    const ticket = await prisma.supportTicket.findUnique({
      where: { id: String(req.params.id) },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    if (!ticket) { res.status(404).json({ error: 'Chamado não encontrado' }); return; }
    if (ticket.unreadByAdmin) await prisma.supportTicket.update({ where: { id: ticket.id }, data: { unreadByAdmin: false } });
    // Contexto do usuário no chamado (padrão Zendesk: o agente responde sabendo COM quem fala).
    // credits/planExpiresAt/createdAt = chips de contexto no admin; sem select implícito.
    const user = await prisma.user.findUnique({ where: { id: ticket.userId }, select: { id: true, name: true, email: true, credits: true, planExpiresAt: true, createdAt: true } });
    const messages = ticket.messages.map((m) => ({
      id: m.id, authorRole: m.authorRole, body: m.body, createdAt: m.createdAt,
      attachments: ((m.attachments as any[] | null) ?? []).map((a, idx) => ({ name: a.name, size: a.size, type: a.type, url: `admin/tickets/${ticket.id}/messages/${m.id}/attachments/${idx}` })),
    }));
    res.json({ ...ticket, user, unreadByAdmin: false, messages });
  } catch (e) { next(e); }
});

// ═══ API PÚBLICA — fila de acesso + visão de uso (Fase 2) ═══
// GET /admin/api-access: solicitações (com usuário), chaves ativas com saldo, totais vendidos.
router.get('/api-access', async (_req, res, next) => {
  try {
    const [requests, keys, packsSold, callsUsed] = await Promise.all([
      prisma.apiAccessRequest.findMany({
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], take: 100,
        include: { user: { select: { name: true, email: true } } },
      }),
      prisma.apiKey.findMany({
        where: { revokedAt: null }, orderBy: { lastUsedAt: 'desc' }, take: 200,
        include: { user: { select: { name: true, email: true } } },
      }),
      prisma.creditTransaction.aggregate({ where: { kind: 'api_pack' }, _count: true, _sum: { delta: true } }),
      prisma.creditTransaction.aggregate({ where: { kind: 'api_call' }, _count: true, _sum: { delta: true } }),
    ]);
    // Saldo por usuário das chaves ativas (uma query, agrupa em código).
    const balances = await prisma.creditTransaction.groupBy({
      by: ['userId'], where: { kind: { in: ['api_grant', 'api_pack', 'api_call'] } }, _sum: { delta: true },
    });
    const balMap = new Map(balances.map((b) => [b.userId, b._sum.delta ?? 0]));
    res.json({
      requests,
      keys: keys.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, lastUsedAt: k.lastUsedAt, createdAt: k.createdAt, user: k.user, balance: balMap.get(k.userId) ?? 0 })),
      totals: { purchases: packsSold._count, callsSold: packsSold._sum.delta ?? 0, callsUsed: Math.abs(callsUsed._sum?.delta ?? 0) },
    });
  } catch (e) { next(e); }
});

// Aprovar solicitação → concede pacote teste (apiAccess.freeMonthly) e libera criação de chaves.
router.post('/api-access/:id/approve', async (req: AuthedRequest, res, next) => {
  try {
    const row = await prisma.apiAccessRequest.findUnique({ where: { id: String(req.params.id) } });
    if (!row || row.status !== 'pending') { res.status(404).json({ error: 'Solicitação não encontrada/já avaliada.' }); return; }
    const free = Number(getSettings().apiAccess?.freeMonthly ?? 25);
    const updated = await prisma.apiAccessRequest.update({
      where: { id: row.id },
      data: { status: 'approved', reviewedAt: new Date(), note: String(req.body?.note ?? '').trim() || `Aprovado — pacote teste de ${free} chamadas liberado.` },
    });
    if (free > 0) await logCredit(row.userId, free, 'api_grant', 'Pacote teste da API (aprovação admin)', row.id);
    // Quem pediu fica sabendo NA HORA: push (+ notificação in-app) + e-mail.
    const requester = await prisma.user.findUnique({ where: { id: row.userId }, select: { name: true, email: true } });
    if (requester) {
      await sendPushToUser(row.userId, '🔌 Acesso à API aprovado!', `Pacote de teste com ${free} chamadas liberado — crie sua chave no menu "API Dr. Exame".`, { type: 'api_access' }).catch(() => {});
      void sendEmail({
        to: requester.email,
        subject: '🔌 Seu acesso à API do Dr. Exame foi aprovado',
        html: `<p>Olá, ${requester.name ?? ''}!</p><p>Seu acesso à <b>API do Dr. Exame</b> foi aprovado — e você já tem <b>${free} chamadas de teste</b> disponíveis.</p><p><b>Próximo passo:</b> no app, menu <b>API Dr. Exame</b> → "+ Nova chave". A documentação completa está em <a href="https://drexame.janocaminho.com.br/api/docs">/api/docs</a>.</p>`,
        text: `Seu acesso à API foi aprovado — ${free} chamadas de teste liberadas. Crie sua chave no menu "API Dr. Exame" do app. Docs: https://drexame.janocaminho.com.br/api/docs`,
      }).catch(() => {});
    }
    res.json(updated);
  } catch (e) { next(e); }
});

router.post('/api-access/:id/reject', async (req: AuthedRequest, res, next) => {
  try {
    const row = await prisma.apiAccessRequest.findUnique({ where: { id: String(req.params.id) } });
    if (!row || row.status !== 'pending') { res.status(404).json({ error: 'Solicitação não encontrada/já avaliada.' }); return; }
    const note = String(req.body?.note ?? '').trim() || 'Não se encaixa no programa no momento.';
    const updated = await prisma.apiAccessRequest.update({
      where: { id: row.id },
      data: { status: 'rejected', reviewedAt: new Date(), note },
    });
    // Resposta honesta também na rejeição — ninguém fica no vácuo.
    const requester = await prisma.user.findUnique({ where: { id: row.userId }, select: { name: true, email: true } });
    if (requester) {
      await sendPushToUser(row.userId, 'Solicitação de API avaliada', `Não foi aprovada neste momento. ${note}`, { type: 'api_access' }).catch(() => {});
      void sendEmail({
        to: requester.email,
        subject: 'Sua solicitação de acesso à API',
        html: `<p>Olá, ${requester.name ?? ''}.</p><p>Sua solicitação de acesso à API não foi aprovada neste momento.</p><p><b>Motivo:</b> ${note}</p><p>Se seu caso mudou, você pode solicitar novamente pelo app.</p>`,
        text: `Sua solicitação de API não foi aprovada. Motivo: ${note}`,
      }).catch(() => {});
    }
    res.json(updated);
  } catch (e) { next(e); }
});

// Revogar chave de API (abuso/parceiro sai) — o usuário não pode reverter.
router.post('/api-keys/:id/revoke', async (req, res, next) => {
  try {
    const row = await prisma.apiKey.findUnique({ where: { id: String(req.params.id) } });
    if (!row || row.revokedAt) { res.status(404).json({ error: 'Chave não encontrada.' }); return; }
    res.json(await prisma.apiKey.update({ where: { id: row.id }, data: { revokedAt: new Date() } }));
  } catch (e) { next(e); }
});

// DECIFRE (landing, anônimo) — telemetria do funil pro dono "sentir o calor".
router.get('/decifre-stats', async (_req, res, next) => {
  try {
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    const weekStart = new Date(Date.now() - 7 * 24 * 3600 * 1000);
    const [today, week, total, uniqueIps] = await Promise.all([
      prisma.decifreEvent.count({ where: { createdAt: { gte: dayStart } } }),
      prisma.decifreEvent.count({ where: { createdAt: { gte: weekStart } } }),
      prisma.decifreEvent.count(),
      prisma.decifreEvent.groupBy({ by: ['ipHash'], _count: { _all: true } }),
    ]);
    const abnormalTotal = await prisma.decifreEvent.aggregate({ _sum: { abnormalCount: true } });
    res.json({
      today, week, total,
      uniqueIps: uniqueIps.length,
      withAbnormal: abnormalTotal._sum.abnormalCount ?? 0,
    });
  } catch (e) { next(e); }
});
// admin responde (multipart: message + files[]) → notifica usuário (push + email + in-app) + status 'pending'
router.post('/tickets/:id/messages', upload.array('files', 5), async (req: AuthedRequest, res, next) => {
  try {
    const ticket = await prisma.supportTicket.findUnique({ where: { id: String(req.params.id) }, select: { id: true, number: true, userId: true, status: true, closedAt: true } });
    if (!ticket) { res.status(404).json({ error: 'Chamado não encontrado' }); return; }
    const user = await prisma.user.findUnique({ where: { id: ticket.userId }, select: { email: true, name: true } });
    const body = String(req.body.message ?? '').trim();
    const files = req.files as Express.Multer.File[] | undefined;
    if (!body && !files?.length) { res.status(400).json({ error: 'Mensagem ou anexo obrigatório.' }); return; }
    const attachments: any[] = [];
    if (files?.length) for (const f of files.slice(0, 5)) {
      const ref = await saveExamFile(f.buffer, `tickets-${ticket.number}`, f.originalname, f.mimetype);
      attachments.push({ ref, name: f.originalname, size: f.size, type: f.mimetype });
    }
    const msg = await prisma.ticketMessage.create({ data: { ticketId: ticket.id, authorRole: 'admin', authorId: req.userId, body: body || '(anexo)', attachments: attachments.length ? attachments : undefined } });
    // Não desfaz um chamado já resolvido: se estava 'closed', permanece 'closed' (admin respondendo
    // uma msg extra pós-resolução não reabre silenciosamente). Caso contrário, vai pra 'pending'
    // (aguardando resposta do usuário).
    const nextStatus = ticket.status === 'closed' ? 'closed' : 'pending';
    const nextClosedAt = ticket.status === 'closed' ? ticket.closedAt : null;
    await prisma.supportTicket.update({ where: { id: ticket.id }, data: { status: nextStatus, lastMessageBy: 'admin', lastMessageAt: new Date(), unreadByUser: true, closedAt: nextClosedAt } });
    void audit('REPLY_TICKET', req, { targetType: 'TICKET', targetId: ticket.id });
    // notifica o usuário: push (grava Notification + FCM) + e-mail
    const preview = body ? (body.length > 80 ? body.slice(0, 80) + '…' : body) : 'O suporte enviou um anexo.';
    // AWAIT (não void): o registro Notification precisa existir ANTES da resposta — antes era
    // fire-and-forget e flakeava o teste (e podia perder a notificação in-app se o loop atrasasse).
    await sendPushToUser(ticket.userId, `Chamado #${ticket.number}`, preview, { type: 'ticket', ticketId: ticket.id }).catch(() => {});
    if (user?.email) {
      void sendEmail({
        to: user.email, subject: `Seu chamado #${ticket.number} teve uma resposta`,
        html: ticketReplyEmail({ name: user.name, ticketNumber: ticket.number, body, appUrl: webUrl('/#/suporte') }),
        text: `O suporte respondeu seu chamado #${ticket.number}: ${body || '(anexo)'}`,
      }).catch(() => {});
    }
    res.status(201).json({ id: msg.id, createdAt: msg.createdAt });
  } catch (e) { next(e); }
});
// mudar status / assignee / priority
router.patch('/tickets/:id', async (req: AuthedRequest, res, next) => {
  try {
    const data: any = {};
    const status = String(req.body.status ?? '');
    if (['open', 'pending', 'closed'].includes(status)) { data.status = status; data.closedAt = status === 'closed' ? new Date() : null; }
    if (req.body.assigneeId !== undefined) data.assigneeId = req.body.assigneeId ? String(req.body.assigneeId) : null;
    if (['low', 'normal', 'high'].includes(req.body.priority)) data.priority = String(req.body.priority);
    if (!Object.keys(data).length) { res.status(400).json({ error: 'Nada para atualizar (status | assigneeId | priority).' }); return; }
    const t = await prisma.supportTicket.update({ where: { id: String(req.params.id) }, data });
    void audit('UPDATE_TICKET', req, { targetType: 'TICKET', targetId: t.id });
    res.json({ ok: true });
  } catch (e) { next(e); }
});
// download de anexo (admin vê anexos do usuário)
router.get('/tickets/:id/messages/:messageId/attachments/:idx', async (req, res, next) => {
  try {
    const msg = await prisma.ticketMessage.findUnique({ where: { id: String(req.params.messageId) }, select: { ticketId: true, attachments: true } });
    if (!msg || msg.ticketId !== String(req.params.id)) { res.status(404).json({ error: 'Não encontrado' }); return; }
    const att = ((msg.attachments as any[] | null) ?? [])[Number(req.params.idx)];
    if (!att) { res.status(404).json({ error: 'Anexo não encontrado' }); return; }
    const r = await resolveExamFile(att.ref);
    if (r.kind === 'url') { res.redirect(302, r.url as string); return; }
    if (r.file && fs.existsSync(r.file)) { res.sendFile(path.resolve(r.file)); return; }
    res.status(404).json({ error: 'Arquivo não disponível' });
  } catch (e) { next(e); }
});

// ===== LABORATÓRIOS — CRUD + upload de logo (admin). O front casa sourceLab → marca por name/aliases. =====
router.get('/labs', async (_req, res, next) => {
  try { const labs = await prisma.lab.findMany({ orderBy: { name: 'asc' } }); res.json({ labs }); }
  catch (e) { next(e); }
});
router.post('/labs', async (req: AuthedRequest, res, next) => {
  try {
    const { name, color, aliases, active } = req.body ?? {};
    if (!name || !String(name).trim()) { res.status(400).json({ error: 'Informe o nome.' }); return; }
    const lab = await prisma.lab.create({ data: { name: String(name).trim(), slug: slugify(String(name)), color: color || null, aliases: Array.isArray(aliases) ? aliases.map(String) : [], active: active !== false } });
    invalidateLabsCache();
    res.status(201).json({ lab });
  } catch (e: any) { if (e?.code === 'P2002') { res.status(409).json({ error: 'Já existe um laboratório com esse nome.' }); return; } next(e); }
});
router.put('/labs/:id', async (req: AuthedRequest, res, next) => {
  try {
    const { name, color, aliases, active } = req.body ?? {};
    const data: any = {};
    if (name != null) { data.name = String(name).trim(); data.slug = slugify(String(name)); }
    if (color !== undefined) data.color = color || null;
    if (Array.isArray(aliases)) data.aliases = aliases.map(String);
    if (active !== undefined) data.active = !!active;
    const lab = await prisma.lab.update({ where: { id: String(req.params.id) }, data });
    invalidateLabsCache();
    res.json({ lab });
  } catch (e: any) { if (e?.code === 'P2002') { res.status(409).json({ error: 'Nome em uso.' }); return; } next(e); }
});
router.delete('/labs/:id', async (req: AuthedRequest, res, next) => {
  try { await prisma.lab.delete({ where: { id: String(req.params.id) } }); invalidateLabsCache(); res.json({ ok: true }); }
  catch (e) { next(e); }
});
// Upload do LOGO (multipart, campo 'logo'). Sharp otimiza → S3/disco. Público (immutable).
router.post('/labs/:id/logo', upload.single('logo'), async (req: AuthedRequest, res, next) => {
  try {
    const file = (req as any).file;
    if (!file?.buffer) { res.status(400).json({ error: 'Envie a imagem no campo "logo".' }); return; }
    const id = String(req.params.id);
    const logoUrl = await saveLabLogo(id, file.buffer);
    const lab = await prisma.lab.update({ where: { id }, data: { logoUrl } });
    invalidateLabsCache();
    res.json({ lab });
  } catch (e) {
    next(e);
  }
});

// FEEDBACKS DE TELECONSULTA — monitoramento da qualidade do atendimento e satisfação do paciente/médico
router.get('/teleconsultas/feedbacks', async (req: AuthedRequest, res, next) => {
  try {
    const logs = await prisma.auditLog.findMany({
      where: { action: 'TELECONSULTA_FEEDBACK' },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    const reminderIds = Array.from(new Set(logs.map((l) => l.targetId).filter(Boolean))) as string[];
    const reminders = reminderIds.length
      ? await prisma.reminder.findMany({
          where: { id: { in: reminderIds } },
          select: {
            id: true,
            title: true,
            dueDate: true,
            patientId: true,
            createdByDoctorId: true,
            endedAt: true,
          },
        })
      : [];

    const reminderMap = new Map(reminders.map((r) => [r.id, r]));
    const patientIds = Array.from(new Set(reminders.map((r) => r.patientId).filter(Boolean))) as string[];
    const doctorIds = Array.from(new Set(reminders.map((r) => r.createdByDoctorId).filter(Boolean))) as string[];

    const [patients, doctors] = await Promise.all([
      patientIds.length
        ? prisma.patient.findMany({ where: { id: { in: patientIds } }, select: { id: true, fullName: true, photoUrl: true } })
        : [],
      doctorIds.length
        ? prisma.doctor.findMany({ where: { id: { in: doctorIds } }, select: { id: true, name: true, specialty: true, crm: true, crmUf: true, photoUrl: true } })
        : [],
    ]);

    const patientMap = new Map(patients.map((p) => [p.id, p]));
    const doctorMap = new Map(doctors.map((d) => [d.id, d]));

    const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    // T1 insights (27/10): CSAT de áudio pós-consulta — agregado simples por valor.
    const audioQualityCounts: Record<'otimo' | 'ok' | 'ruim', number> = { otimo: 0, ok: 0, ruim: 0 };
    let sum = 0;

    const items = logs.map((l) => {
      const fb: any = l.after ?? {};
      const ratingRaw = Number(fb.rating);
      const rating = ratingRaw >= 1 && ratingRaw <= 5 ? ratingRaw : 5;
      if (ratingRaw >= 1 && ratingRaw <= 5) {
        counts[rating] = (counts[rating] || 0) + 1;
        sum += rating;
      }
      const audioQuality = typeof fb.audioQuality === 'string' && fb.audioQuality in audioQualityCounts
        ? (fb.audioQuality as 'otimo' | 'ok' | 'ruim')
        : null;
      if (audioQuality) audioQualityCounts[audioQuality] += 1;
      const rem = l.targetId ? reminderMap.get(l.targetId) : null;
      const pat = rem?.patientId ? patientMap.get(rem.patientId) : null;
      const doc = rem?.createdByDoctorId ? doctorMap.get(rem.createdByDoctorId) : null;

      return {
        id: l.id,
        teleId: l.targetId,
        createdAt: l.createdAt,
        rating,
        audioQuality,
        note: fb.note || null,
        role: fb.role || (l.actorType === 'DOCTOR' ? 'doctor' : 'patient'),
        patient: pat ? { id: pat.id, name: pat.fullName, photoUrl: pat.photoUrl } : null,
        doctor: doc ? { id: doc.id, name: doc.name, specialty: doc.specialty, crm: doc.crm ? `${doc.crm}${doc.crmUf ? `/${doc.crmUf}` : ''}` : null, photoUrl: doc.photoUrl } : null,
        reminder: rem ? { title: rem.title, dueDate: rem.dueDate, endedAt: rem.endedAt } : null,
      };
    });

    const total = items.length;
    const avgRating = total > 0 ? Number((sum / total).toFixed(1)) : 5.0;
    const positiveCount = (counts[4] || 0) + (counts[5] || 0);
    const positivePct = total > 0 ? Math.round((positiveCount / total) * 100) : 100;

    res.json({
      total,
      avgRating,
      positivePct,
      ratingCounts: counts,
      audioQualityCounts,
      audioRated: audioQualityCounts.otimo + audioQualityCounts.ok + audioQualityCounts.ruim,
      items,
    });
  } catch (e) {
    next(e);
  }
});

// FUNIL DE TELECONSULTA — do agendamento à chamada real: realizadas (JOIN dos 2
// papéis, ou endedAt com join), no-show (vencida +24h sem chamada), pendentes,
// duração média (endedAt − 1º join, só das realizadas), retorno em 30d e % consent.
router.get('/teleconsultas/funnel', async (req: AuthedRequest, res, next) => {
  try {
    const days = Math.min(365, Math.max(1, Number(req.query?.days) || 30));
    const windowStart = new Date(Date.now() - days * 86_400_000);
    const now = Date.now();

    // Agendadas na janela (createdAt = momento do agendamento). Select mínimo.
    const rows = await prisma.reminder.findMany({
      where: { type: 'teleconsulta', createdAt: { gte: windowStart } },
      select: { id: true, patientId: true, dueDate: true, consentAt: true, endedAt: true },
      orderBy: { createdAt: 'asc' },
    });

    // Joins reais das teleconsultas da janela (audit TELECONSULTA_JOIN).
    const ids = rows.map((r) => r.id);
    const joins = ids.length
      ? await prisma.auditLog.findMany({
          where: { action: 'TELECONSULTA_JOIN', targetId: { in: ids } },
          select: { targetId: true, createdAt: true, after: true },
          orderBy: { createdAt: 'asc' },
        })
      : [];

    // Por teleconsulta: papéis distintos que entraram + instante do 1º join.
    const rolesByTele = new Map<string, Set<string>>();
    const firstJoinMs = new Map<string, number>();
    for (const j of joins) {
      const tid = j.targetId ?? '';
      if (!tid) continue;
      const role = String((j.after as any)?.role ?? '');
      if (role) {
        let roles = rolesByTele.get(tid);
        if (!roles) {
          roles = new Set();
          rolesByTele.set(tid, roles);
        }
        roles.add(role);
      }
      // orderBy asc → primeira ocorrência por teleconsulta é o 1º join
      if (!firstJoinMs.has(tid)) firstJoinMs.set(tid, new Date(j.createdAt).getTime());
    }

    let realizadas = 0;
    let noShow = 0;
    let pendentes = 0;
    let consentCount = 0;
    let durationSumMin = 0;
    let durationCount = 0;
    const realizadasByPatient = new Map<string, Date[]>();

    for (const r of rows) {
      const roles = rolesByTele.get(r.id);
      const joined = (roles?.size ?? 0) > 0;
      const bothRoles = (roles?.size ?? 0) >= 2;
      const isRealizada = bothRoles || (r.endedAt != null && joined);

      if (r.consentAt != null) consentCount++;
      if (isRealizada) {
        realizadas++;
        if (r.patientId) {
          const list = realizadasByPatient.get(r.patientId) ?? [];
          list.push(new Date(r.dueDate));
          realizadasByPatient.set(r.patientId, list);
        }
        const firstJoin = firstJoinMs.get(r.id);
        if (r.endedAt && firstJoin != null) {
          const min = (new Date(r.endedAt).getTime() - firstJoin) / 60_000;
          if (min > 0) {
            durationSumMin += min;
            durationCount++;
          }
        }
      } else if (new Date(r.dueDate).getTime() + 86_400_000 < now) {
        noShow++; // vencida +24h sem JOIN dos 2 papéis
      } else {
        pendentes++; // futura, ou com menos de 24h do horário marcado
      }
    }

    // Retorno 30d: paciente com ≥2 realizadas e volta dentro de 30d da anterior.
    let retorno30d = 0;
    for (const dates of realizadasByPatient.values()) {
      dates.sort((a, b) => a.getTime() - b.getTime());
      for (let i = 1; i < dates.length; i++) {
        if (dates[i].getTime() - dates[i - 1].getTime() <= 30 * 86_400_000) {
          retorno30d++;
          break;
        }
      }
    }

    const total = rows.length;
    res.json({
      days,
      total,
      realizadas,
      noShow,
      pendentes,
      realizacaoPct: total > 0 ? Math.round((realizadas / total) * 100) : 0,
      avgDurationMin: durationCount > 0 ? Number((durationSumMin / durationCount).toFixed(1)) : null,
      retorno30d,
      consentPct: total > 0 ? Math.round((consentCount / total) * 100) : 0,
    });
  } catch (e) {
    next(e);
  }
});

// ══════════════════════════════════════════════════════════════════════════════════
// ONDA 2 — §18.2 CONFIG COMERCIAL DE COMISSÕES (24/10). Decisões D1-D9 pendentes →
// defaults são HIPÓTESES editáveis (nunca número mágico no código). Histórico é
// APPEND-ONLY: criar nova vigência encerra automaticamente a anterior (validTo=now).
// O snapshot congelado em cada agendamento garante que mudança NUNCA recalcula o
// passado (§15.3) — editar regra aqui só afeta AGENDAMENTOS FUTUROS.
// ══════════════════════════════════════════════════════════════════════════════════

// Histórico completo (geral doctorId=null + específicas), p/ o admin ver vigências.
router.get('/commission-rules', async (_req, res, next) => {
  try {
    const rules = await prisma.commissionRule.findMany({
      orderBy: [{ doctorId: { sort: 'asc', nulls: 'first' } }, { validFrom: 'desc' }],
    }).catch(() => []); // drift-safe: tabela nova ausente em banco legado
    // Regra vigente por escopo p/ leitura rápida da UI (resolução é no agendamento).
    const now = new Date();
    const vigente = (doctorId: string | null) =>
      rules.find((r: any) => r.doctorId === doctorId && r.validFrom <= now && (r.validTo == null || r.validTo > now)) ?? null;
    res.json({
      rules,
      active: { general: vigente(null), defaults: DEFAULT_COMMISSION_RULE },
    });
  } catch (e) { next(e); }
});

// Nova vigência (PUT semântico: sempre CRIA regra; a anterior é encerrada na hora —
// histórico nunca é editado/apagado). doctorId opcional = regra específica.
router.post('/commission-rules', async (req: AuthedRequest, res, next) => {
  try {
    const doctorId = req.body?.doctorId != null ? String(req.body.doctorId) : null;
    const platformBps = Number(req.body?.platformBps ?? DEFAULT_COMMISSION_RULE.platformBps);
    const feeBearer = req.body?.feeBearer === 'doctor' ? 'doctor' : 'platform';
    const releaseDelayDays = Number(req.body?.releaseDelayDays ?? DEFAULT_COMMISSION_RULE.releaseDelayDays);
    const minPayoutCents = Number(req.body?.minPayoutCents ?? DEFAULT_COMMISSION_RULE.minPayoutCents);
    if (!Number.isInteger(platformBps) || platformBps < 0 || platformBps > 10_000) {
      res.status(400).json({ error: 'platformBps deve ser inteiro entre 0 e 10000 (20% = 2000).' }); return;
    }
    if (!Number.isInteger(releaseDelayDays) || releaseDelayDays < 0 || releaseDelayDays > 90) {
      res.status(400).json({ error: 'releaseDelayDays deve ser inteiro entre 0 e 90.' }); return;
    }
    if (!Number.isInteger(minPayoutCents) || minPayoutCents < 0) {
      res.status(400).json({ error: 'minPayoutCents deve ser inteiro ≥ 0 (centavos).' }); return;
    }
    if (doctorId) {
      const doc = await prisma.doctor.findUnique({ where: { id: doctorId }, select: { id: true } });
      if (!doc) { res.status(400).json({ error: 'Médico não encontrado.' }); return; }
    }
    const now = new Date();
    const rule = await prisma.$transaction(async (tx) => {
      // Encerra TODAS as vigências abertas deste escopo (geral ou do médico) que já
      // começaram — regra futura agendada (validFrom > now) permanece intocada.
      const closed = await tx.commissionRule.updateMany({
        where: {
          ...(doctorId ? { doctorId } : { doctorId: null }),
          validTo: null,
          validFrom: { lte: now },
        },
        data: { validTo: now },
      });
      const created = await tx.commissionRule.create({
        data: { doctorId, platformBps, feeBearer, releaseDelayDays, minPayoutCents, validFrom: now },
      });
      return { created, closedCount: closed.count };
    });
    await audit('ADMIN_COMMISSION_RULE_CREATE', req, {
      targetType: 'COMMISSION_RULE', targetId: rule.created.id,
      before: { closedRules: rule.closedCount },
      after: { ...rule.created, validFrom: rule.created.validFrom.toISOString(), createdAt: undefined },
    });
    console.log(`[admin] regra de comissão ${doctorId ? `médico ${doctorId}` : 'GERAL'} criada: ${platformBps}bps, feeBearer=${feeBearer}, D+${releaseDelayDays} (${rule.closedCount} encerrada(s))`);
    res.status(201).json({ rule: rule.created, closedRules: rule.closedCount });
  } catch (e) { next(e); }
});

// ADMIN: encerrar regra específica de médico (ele volta a seguir a regra geral)
router.delete('/commission-rules/doctor/:doctorId', async (req: AuthedRequest, res, next) => {
  try {
    const doctorId = String(req.params.doctorId);
    const now = new Date();
    const closed = await prisma.commissionRule.updateMany({
      where: {
        doctorId,
        validTo: null,
        validFrom: { lte: now },
      },
      data: { validTo: now },
    });
    await audit('ADMIN_COMMISSION_RULE_RESET_DOCTOR', req, {
      targetType: 'COMMISSION_RULE',
      targetId: doctorId,
      after: { closedRules: closed.count },
    });
    res.json({ ok: true, closedRules: closed.count });
  } catch (e) { next(e); }
});


// ═════════════════════════════════════════════════════════════════════════════════
// ONDA 3 — §18.8 VISÃO FINANCEIRA ADMIN (24/10/26). Leitura do ledger da onda 2.
// Período = data do EVENTO financeiro (createdAt do lançamento). Caixa Asaas e
// conciliação automática ficam p/ onda 4 (caixaAsaasCents/ultimaConciliacao = null —
// declarado na UI, nunca zero falso).
// Margem de contribuição = receita da plataforma LÍQUIDA (feeBearer=platform já
// desconta a taxa da própria receita na conclusão; feeBearer=doctor tira do médico)
// → margem = platform_revenue net. ≠ lucro líquido (caption obrigatória na UI).
// ═════════════════════════════════════════════════════════════════════════════════
/** ONDA 4 (dono 26/10 — "faz o estorno e amarra essa jornada"): estorno EXECUTADO de
 *  teleconsulta paga. Admin clica → chama o Asaas (POST /v3/payments/:id/refund) →
 *  marca refundedAt + encerra a consulta se ainda aberta → escritura o ledger
 *  (postRefundExecuted: consome reserva ou retenção → conta refund) → avisa paciente
 *  (push+e-mail) e médico (e-mail). Idempotente pelo refundedAt. Falha no Asaas NÃO
 *  marca NADA no sistema (dinheiro é real — só escreve quem CONFIRMOU o provider). */
router.post('/teleconsulta/:id/refund', async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const r = await prisma.reminder.findFirst({
      where: { id, type: 'teleconsulta' },
      select: { id: true, ownerId: true, patientId: true, createdByDoctorId: true, dueDate: true, title: true, paidAt: true, paymentRef: true, refundedAt: true, consultPriceCents: true, endedAt: true, teleStatus: true },
    });
    if (!r) { res.status(404).json({ error: 'Teleconsulta não encontrada.' }); return; }
    if (!r.paidAt || !r.paymentRef) { res.status(400).json({ error: 'Esta consulta não tem pagamento confirmado.', code: 'NO_PAYMENT' }); return; }
    if (r.refundedAt) { res.status(409).json({ error: 'Esta consulta já foi estornada.', code: 'ALREADY_REFUNDED', refundedAt: r.refundedAt.toISOString() }); return; }
    if (!hasAsaas()) { res.status(503).json({ error: 'Asaas não configurado neste servidor.' }); return; }

    // EXECUTA no provider — dinheiro de verdade: só escreve no sistema se o Asaas aceitar.
    // BASE = saldo REAL retido (com a taxa lançada na ENTRADA — modelo 26/10 — o held
    // vale o líquido e o estorno dele é integral-de-verdade). Pagamento legado sem
    // taxa lançada → held = bruto → DEGRAU: recusado por saldo → estorna o LÍQUIDO do
    // payment (netValue). Em ambos os modelos a carteira sempre cobre o que entrou.
    const heldAgg = await prisma.ledgerEntry.aggregate({
      where: { reminderId: r.id, account: 'held_unrealized' },
      _sum: { creditCents: true, debitCents: true },
    }).catch(() => ({ _sum: { creditCents: 0, debitCents: 0 } }));
    const heldNet = Math.max(0, (heldAgg._sum.creditCents ?? 0) - (heldAgg._sum.debitCents ?? 0));
    const refundBase = heldNet > 0 ? heldNet : r.consultPriceCents!;
    const asaasHeaders = { access_token: config.asaasApiKey, 'Content-Type': 'application/json' };
    const postRefund = (valueCents: number) =>
      fetch(`${config.asaasApiBaseUrl}/v3/payments/${encodeURIComponent(r.paymentRef!)}/refund`, {
        method: 'POST', headers: asaasHeaders,
        body: JSON.stringify({ value: Number((valueCents / 100).toFixed(2)) }),
      }).catch(() => null);
    const refundErrText = async (res: Response | null) => {
      const b: any = res ? await res.json().catch(() => null) : null;
      return { status: res?.status ?? 0, detail: String(b?.errors?.[0]?.description ?? '') };
    };

    let asaasRes = await postRefund(refundBase);
    let refundedValueCents = refundBase;
    if (!asaasRes || !asaasRes.ok) {
      const first = await refundErrText(asaasRes);
      // Busca o LÍQUIDO real da cobrança (entrou = devolvível sem saldo extra).
      const payRes = await fetch(`${config.asaasApiBaseUrl}/v3/payments/${encodeURIComponent(r.paymentRef!)}`, { headers: asaasHeaders }).catch(() => null);
      const pay: any = payRes && payRes.ok ? await payRes.json().catch(() => null) : null;
      const netCents = Math.round(Number(pay?.netValue ?? 0) * 100);
      if (/saldo/i.test(first.detail) && netCents > 0 && netCents < refundBase) {
        asaasRes = await postRefund(netCents);
        if (asaasRes && asaasRes.ok) {
          refundedValueCents = netCents;
          console.log(`[refund] base recusada (saldo) — estorno PARCIAL do líquido: ${(netCents / 100).toFixed(2)} de ${(refundBase / 100).toFixed(2)} (${r.paymentRef})`);
        }
      }
      if (!asaasRes || !asaasRes.ok) {
        const second = asaasRes ? await refundErrText(asaasRes) : first;
        const detail = second.detail || first.detail || null;
        console.error('[refund] Asaas recusou o estorno:', r.paymentRef, second.status || first.status, JSON.stringify(detail).slice(0, 300));
        const isSaldo = /saldo/i.test(detail ?? '');
        res.status(502).json({
          error: isSaldo
            ? 'Saldo insuficiente na carteira Asaas (a tarifa do PIX não é devolvida pelo provedor). Adicione saldo à carteira e tente de novo.'
            : 'O Asaas recusou o estorno — nada foi alterado no sistema.',
          code: 'PROVIDER_REFUSED',
          detail,
        });
        return;
      }
    }

    const refundedAt = new Date();
    const feeCents = r.consultPriceCents! - refundedValueCents; // parcial = tarifa não-devolvida
    await prisma.reminder.update({
      where: { id: r.id },
      // Consulta ABERTA (scheduled) que foi estornada = cancelada por devolução.
      data: { refundedAt, ...(r.endedAt ? {} : { endedAt: refundedAt, done: true, teleStatus: 'cancelled' }) },
    });
    const posted = await postRefundExecuted(r.id, refundedValueCents).catch((e: any) => {
      console.error('[refund] ledger do estorno falhou (conciliação repara):', r.id, e?.message);
      return null;
    });
    // Taxa explícita SÓ quando não foi lançada na ENTRADA (pagamento legado sem
    // netValue): fecha o held no ponto morto. Modelo novo já lançou no pagamento.
    if (feeCents > 0) {
      const alreadyFee = await prisma.ledgerEntry.aggregate({
        where: { reminderId: r.id, account: 'provider_fees' },
        _sum: { creditCents: true },
      }).catch(() => ({ _sum: { creditCents: 0 } }));
      if (!((alreadyFee._sum.creditCents ?? 0) >= feeCents)) {
        await postEntries([{
          txnId: `refund_fee_${r.id}`,
          reminderId: r.id, doctorId: r.createdByDoctorId,
          memo: 'Tarifa do provedor não devolvida no estorno (Asaas)',
          ruleSnapshot: {},
          entries: [
            { account: 'held_unrealized', debitCents: r.consultPriceCents! - (alreadyFee._sum.creditCents ?? 0) - refundedValueCents, refType: 'reminder', refId: r.id },
            { account: 'provider_fees', creditCents: r.consultPriceCents! - (alreadyFee._sum.creditCents ?? 0) - refundedValueCents, refType: 'reminder', refId: r.id },
          ],
        }]).catch((e: any) => console.error('[refund] ledger da taxa falhou:', r.id, e?.message));
      }
    }
    void notifyTeleconsultaRefunded(r, refundedValueCents, feeCents).catch(() => {});
    console.log(`[refund] teleconsulta ${r.id} estornada — ${r.paymentRef} (${(refundedValueCents / 100).toFixed(2)} BRL de ${(r.consultPriceCents! / 100).toFixed(2)}, ledger ${posted?.posted ? 'ok' : 'pendente conciliação'})`);
    res.json({ ok: true, refundedAt: refundedAt.toISOString(), refundedValueCents, feeCents, partial: feeCents > 0, ledger: { posted: posted?.posted ?? false, entries: posted?.entries ?? 0 } });
  } catch (e) { next(e); }
});

/** Lista de consultas PAGAS p/ o painel de estorno (dono 26/10): quem pagou, quanto,
 *  status e se já foi devolvida — 1 clique estorna (rota /refund acima). */
router.get('/teleconsulta/paid', async (req: AuthedRequest, res, next) => {
  try {
    const rows = await prisma.reminder.findMany({
      where: { type: 'teleconsulta', paidAt: { not: null } },
      orderBy: { paidAt: 'desc' },
      take: 120,
      select: {
        id: true, title: true, dueDate: true, paidAt: true, paymentRef: true, refundedAt: true,
        consultPriceCents: true, teleStatus: true, endedAt: true, noShowBy: true,
        patient: { select: { fullName: true } },
        createdByDoctorId: true,
      },
    }).catch(() => []);
    const docIds = [...new Set(rows.map((r: any) => r.createdByDoctorId).filter(Boolean))];
    const docs = docIds.length
      ? await prisma.doctor.findMany({ where: { id: { in: docIds as string[] } }, select: { id: true, name: true } }).catch(() => [] as { id: string; name: string }[])
      : [];
    const docMap = Object.fromEntries(docs.map((d) => [d.id, d.name]));
    res.json({
      items: rows.map((r: any) => ({
        id: r.id, title: r.title, dueDate: r.dueDate, paidAt: r.paidAt, refundedAt: r.refundedAt,
        priceCents: r.consultPriceCents, teleStatus: r.teleStatus, endedAt: r.endedAt, noShowBy: r.noShowBy,
        paymentRef: r.paymentRef,
        patientName: r.patient?.fullName ?? '—',
        doctorName: r.createdByDoctorId ? docMap[r.createdByDoctorId] ?? null : null,
      })),
    });
  } catch (e) { next(e); }
});

router.get('/finance/overview', async (req: AuthedRequest, res, next) => {
  try {
    const now = new Date();
    const parse = (v: unknown): Date | null => {
      if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return null;
      const d = new Date(v.trim() + 'T12:00:00');
      return Number.isNaN(d.getTime()) ? null : d;
    };
    const from = parse(req.query.from) ?? new Date(now.getTime() - 30 * 86_400_000);
    const to = new Date(parse(req.query.to) ?? now);
    to.setHours(23, 59, 59, 999);
    const doctorId = typeof req.query.doctorId === 'string' && req.query.doctorId.trim() ? req.query.doctorId.trim() : null;

    // Filtro por médico: lançamentos ligados às teleconsultas DELE (toda linha do
    // ledger de teleconsulta carrega reminderId; doctor_payable também doctorId).
    let reminderIds: string[] | null = null;
    if (doctorId) {
      const rems = await prisma.reminder.findMany({ where: { createdByDoctorId: doctorId, type: 'teleconsulta' }, select: { id: true }, take: 5000 }).catch(() => []);
      reminderIds = rems.map((r) => r.id);
    }
    const baseWhere = {
      createdAt: { gte: from, lte: to },
      ...(reminderIds ? { OR: [{ reminderId: { in: reminderIds } }, { account: 'doctor_payable', doctorId: doctorId! }] } : {}),
    };
    const agg = async (account: string) => {
      const a = await prisma.ledgerEntry.aggregate({
        where: { ...baseWhere, account },
        _sum: { debitCents: true, creditCents: true },
      }).catch(() => ({ _sum: { debitCents: 0, creditCents: 0 } }));
      return { debitCents: a._sum.debitCents ?? 0, creditCents: a._sum.creditCents ?? 0, netCents: (a._sum.creditCents ?? 0) - (a._sum.debitCents ?? 0) };
    };
    const [patientReceived, reserve, doctorPayable, platformRevenue, providerFees, refund] = await Promise.all([
      agg('patient_received'), agg('reserve'), agg('doctor_payable'), agg('platform_revenue'), agg('provider_fees'), agg('refund'),
    ]);

    // Série diária (volume recebido + receita da plataforma) — agrupada em JS p/
    // ficar drift-safe (sem raw SQL de date_trunc).
    const serieRows = await prisma.ledgerEntry.findMany({
      where: { ...baseWhere, account: { in: ['patient_received', 'platform_revenue'] } },
      select: { account: true, debitCents: true, creditCents: true, createdAt: true },
      take: 20000,
      orderBy: { createdAt: 'asc' },
    }).catch(() => [] as { account: string; debitCents: number; creditCents: number; createdAt: Date }[]);
    const byDay = new Map<string, { volumeCents: number; receitaCents: number }>();
    for (const e of serieRows) {
      const day = e.createdAt.toISOString().slice(0, 10);
      const cur = byDay.get(day) ?? { volumeCents: 0, receitaCents: 0 };
      if (e.account === 'patient_received') cur.volumeCents += e.debitCents;
      if (e.account === 'platform_revenue') cur.receitaCents += e.creditCents;
      byDay.set(day, cur);
    }
    const seriePorDia = Array.from(byDay.entries())
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([dia, v]) => ({ dia, ...v }));

    // Divergências financeiras abertas (ExceptionQueue — triagem humana §18.3).
    const [divergenciasAbertas, divergencias] = await Promise.all([
      prisma.exceptionQueue.count({ where: { kind: { startsWith: 'teleconsulta_finance' }, status: 'open' } }).catch(() => 0),
      prisma.exceptionQueue.findMany({
        where: { kind: { startsWith: 'teleconsulta_finance' }, status: 'open' },
        orderBy: { createdAt: 'desc' }, take: 20,
        select: { id: true, kind: true, reminderId: true, createdAt: true },
      }).catch(() => [] as { id: string; kind: string; reminderId: string | null; createdAt: Date }[]),
    ]);

    // Caixa Asaas REAL (GET /v3/finance/balance, cache 5min — onda 4 §18.8).
    // Sem key / falha → null: a UI mostra "—", nunca R$ 0,00 falso.
    const caixaAsaasCents = await getAsaasBalanceCached(Date.now()).catch(() => null);
    const lastRec = getLastReconciliationAt();

    res.json({
      periodo: { from: from.toISOString(), to: to.toISOString() },
      doctorId,
      volumeBrutoCents: patientReceived.debitCents, // total pago por pacientes (GMV — NÃO é receita)
      aDevolverCents: reserve.netCents, // reservado p/ estorno ainda não executado
      devolvidosCents: refund.netCents, // já devolvido (executado)
      obrigacoesMedicosCents: doctorPayable.netCents, // a repassar (honorários)
      receitaPlataformaCents: platformRevenue.netCents,
      taxasCents: providerFees.netCents,
      margemContribuicaoCents: platformRevenue.netCents, // ver comentário do bloco — ≠ lucro líquido
      caixaAsaasCents,
      divergenciasAbertas,
      divergencias: divergencias.map((d) => ({ id: d.id, kind: d.kind, reminderId: d.reminderId, createdAt: d.createdAt.toISOString() })),
      seriePorDia,
      ultimaConciliacao: lastRec ? new Date(lastRec).toISOString() : null,
    });
  } catch (e) { next(e); }
});

// ═════════════════════════════════════════════════════════════════════════════════
// ONDA 4 — §18.5/§18.6 REPASSES SUPERVISIONADOS (24/10/26). O job cria Payouts
// `requested` (reserva atômica no ledger); o ENVIO é daqui (aprovação admin —
// chamada REAL ao Asaas /v3/transfers, externalReference=payout_<id>). Auto é
// GATED por AppSetting teleconsulta.payoutAuto (default OFF — decisão do dono).
// PIX do médico NUNCA sai completo: resposta e audit carregam MASCARADA.
// ═════════════════════════════════════════════════════════════════════════════════

router.get('/payouts', async (req: AuthedRequest, res, next) => {
  try {
    const status = typeof req.query.status === 'string' && req.query.status.trim() ? req.query.status.trim() : null;
    const payouts = await prisma.payout.findMany({
      where: status ? { status } : undefined,
      orderBy: { requestedAt: 'desc' },
      take: 100,
    }).catch(() => []);
    const doctorIds = [...new Set(payouts.map((p: any) => p.doctorId))];
    const doctors = doctorIds.length
      ? await prisma.doctor.findMany({ where: { id: { in: doctorIds } }, select: { id: true, name: true, crm: true, payoutPixKeyEnc: true, payoutPixKeyIv: true, payoutPixKeyType: true } })
      : [];
    const reminders = payouts.length
      ? await prisma.reminder.findMany({
          where: { id: { in: payouts.map((p: any) => p.reminderId) } },
          select: { id: true, title: true, dueDate: true },
        })
      : [];
    const doctorById = new Map(doctors.map((d: any) => [d.id, d]));
    const reminderById = new Map(reminders.map((r: any) => [r.id, r]));
    res.json({
      auto: payoutAutoEnabled(), // toggle do dono (confirm + audit na UI)
      payouts: payouts.map((p: any) => {
        const d = doctorById.get(p.doctorId);
        const key = d?.payoutPixKeyEnc ? decryptPII(d.payoutPixKeyEnc, d.payoutPixKeyIv) : null;
        return {
          id: p.id, status: p.status, amountCents: p.amountCents,
          requestedAt: p.requestedAt.toISOString(), completedAt: p.completedAt?.toISOString() ?? null,
          lastError: p.lastError, attempts: p.attempts,
          doctor: d ? { id: d.id, name: d.name, crm: d.crm } : null,
          pixKeyMasked: key ? maskPixKey(key, d!.payoutPixKeyType) : null,
          pixKeyType: d?.payoutPixKeyType ?? null,
          reminder: (() => { const r = reminderById.get(p.reminderId); return r ? { id: r.id, title: r.title, dueDate: r.dueDate.toISOString() } : null; })(),
        };
      }),
    });
  } catch (e) { next(e); }
});

// APROVAÇÃO — o ÚNICO ponto com chamada de escrita real ao Asaas fora do auto-gated.
// Fluxo: valida requested+reserva → transfer PIX → DONE=completed / FAILED=failed
// (desreserva) / sem resposta=unknown (conciliação resolve; NUNCA reenvia).
router.post('/payouts/:id/approve', async (req: AuthedRequest, res, next) => {
  try {
    const payoutId = String(req.params.id);
    const payout = await prisma.payout.findUnique({ where: { id: payoutId } }).catch(() => null);
    if (!payout) { res.status(404).json({ error: 'Repasse não encontrado.' }); return; }
    const doctor = payout ? await prisma.doctor.findUnique({ where: { id: payout.doctorId }, select: { name: true, payoutPixKeyEnc: true, payoutPixKeyIv: true, payoutPixKeyType: true } }) : null;
    const key = doctor?.payoutPixKeyEnc ? decryptPII(doctor.payoutPixKeyEnc, doctor.payoutPixKeyIv) : null;
    const masked = key ? maskPixKey(key, doctor!.payoutPixKeyType) : null;
    await audit('ADMIN_PAYOUT_APPROVE_REQUEST', req, {
      targetType: 'PAYOUT', targetId: payoutId,
      before: { status: payout.status },
      after: { amountCents: payout.amountCents, pixKeyMasked: masked },
    });
    let outcome;
    try {
      outcome = await approvePayout(payoutId, { executor: `admin:${req.userId}` });
    } catch (e: any) {
      // `code` (ex.: DOCTOR_CANNOT_PRACTICE quando o médico está retido pelo KYC) — erros de rota sempre com code (M12)
      res.status(409).json({ error: e?.message ?? 'Aprovação recusada.', ...(e?.code ? { code: String(e.code) } : {}) });
      return;
    }
    await audit('ADMIN_PAYOUT_APPROVE_RESULT', req, {
      targetType: 'PAYOUT', targetId: payoutId,
      after: { status: outcome.status, transferId: outcome.transferId, error: outcome.error ?? null },
    });
    console.log(`[admin] repasse ${payoutId} aprovado por ${req.userId}: ${outcome.status}`);
    res.json({ payout: { id: payoutId, status: outcome.status, transferId: outcome.transferId }, error: outcome.error ?? null });
  } catch (e) { next(e); }
});

// Toggle do modo AUTO (default OFF — §18.5 "implemente primeiro o supervisionado").
// Confirmação fica na UI; aqui registra audit do QUEM/ANTES/DEPOIS.
router.post('/payouts/auto', async (req: AuthedRequest, res, next) => {
  try {
    const enabled = req.body?.enabled === true || req.body?.enabled === 1 || req.body?.enabled === '1';
    const before = payoutAutoEnabled();
    await saveSettings('teleconsulta', { payoutAuto: enabled ? 1 : 0 });
    await audit('TELECONSULTA_PAYOUT_AUTO_TOGGLE', req, {
      targetType: 'APP_SETTING', targetId: 'teleconsulta.payoutAuto',
      before: { payoutAuto: before }, after: { payoutAuto: enabled },
    });
    console.log(`[admin] repasse automático ${enabled ? 'LIGADO' : 'DESLIGADO'} por ${req.userId}`);
    res.json({ auto: payoutAutoEnabled() });
  } catch (e) { next(e); }
});

// ===== CUPONS DE DESCONTO (T3 insights Conexa, 28/10/26) =====
// CRUD mínimo atrás do gate admin: criar, listar, desativar/ajustar. Sem seeds — o
// admin cria na mão (founder/indicação). Regras de validação/aplicação vivem em
// utils/coupons (o checkout SEMPRE revalida server-side).
router.get('/coupons', async (_req, res, next) => {
  try {
    const coupons = await prisma.coupon.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
    res.json({ coupons });
  } catch (e) { next(e); }
});

router.post('/coupons', async (req: AuthedRequest, res, next) => {
  try {
    const code = normalizeCouponCode(String(req.body?.code ?? ''));
    const kind = String(req.body?.kind ?? '');
    const value = Math.round(Number(req.body?.value));
    const appliesTo = String(req.body?.appliesTo ?? 'any');
    const maxUsesRaw = req.body?.maxUses;
    const maxUses = maxUsesRaw == null || maxUsesRaw === '' ? null : Math.round(Number(maxUsesRaw));
    const notes = req.body?.notes != null ? String(req.body?.notes).slice(0, 200) : null;
    const expiresRaw = req.body?.expiresAt;
    const expiresAt = expiresRaw ? new Date(String(expiresRaw)) : null;

    if (code.length < 2 || code.length > 32) { res.status(400).json({ error: 'Código inválido (2-32 caracteres A-Z/0-9).' }); return; }
    if (kind !== 'percent' && kind !== 'fixed_cents') { res.status(400).json({ error: 'kind deve ser percent ou fixed_cents.' }); return; }
    if (!Number.isFinite(value) || value <= 0 || (kind === 'percent' && value > 100)) {
      res.status(400).json({ error: kind === 'percent' ? 'Valor deve ser 1-100 (%).' : 'Valor deve ser > 0 (centavos).' });
      return;
    }
    if (!['any', 'plan_monthly', 'credits'].includes(appliesTo)) { res.status(400).json({ error: 'appliesTo inválido.' }); return; }
    if (maxUses != null && (!Number.isFinite(maxUses) || maxUses < 1)) { res.status(400).json({ error: 'maxUses deve ser ≥ 1 ou vazio (ilimitado).' }); return; }
    if (expiresAt && Number.isNaN(expiresAt.getTime())) { res.status(400).json({ error: 'Validade inválida.' }); return; }

    const exists = await prisma.coupon.findUnique({ where: { code }, select: { id: true } });
    if (exists) { res.status(409).json({ error: `Já existe um cupom com o código ${code}.` }); return; }

    const coupon = await prisma.coupon.create({ data: { code, kind, value, appliesTo, maxUses, expiresAt, notes, active: true } });
    await audit('ADMIN_COUPON_CREATE', req, { targetType: 'COUPON', targetId: coupon.id, after: { code, kind, value, appliesTo, maxUses, expiresAt: expiresAt?.toISOString() ?? null } });
    console.log(`[admin] cupom ${code} criado por ${req.userId}`);
    res.status(201).json({ coupon });
  } catch (e) { next(e); }
});

router.patch('/coupons/:id', async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id ?? '');
    const before = await prisma.coupon.findUnique({ where: { id } });
    if (!before) { res.status(404).json({ error: 'Cupom não encontrado.' }); return; }

    const data: Record<string, unknown> = {};
    if (req.body?.active != null) data.active = req.body.active === true || req.body.active === 1 || req.body.active === '1';
    if (req.body?.maxUses !== undefined) {
      const raw = req.body.maxUses;
      const maxUses = raw == null || raw === '' ? null : Math.round(Number(raw));
      if (maxUses != null && (!Number.isFinite(maxUses) || maxUses < 1)) { res.status(400).json({ error: 'maxUses deve ser ≥ 1 ou vazio (ilimitado).' }); return; }
      data.maxUses = maxUses;
    }
    if (req.body?.expiresAt !== undefined) {
      if (req.body.expiresAt == null || req.body.expiresAt === '') data.expiresAt = null;
      else {
        const d = new Date(String(req.body.expiresAt));
        if (Number.isNaN(d.getTime())) { res.status(400).json({ error: 'Validade inválida.' }); return; }
        data.expiresAt = d;
      }
    }
    if (req.body?.notes !== undefined) data.notes = req.body.notes == null ? null : String(req.body.notes).slice(0, 200);
    if (!Object.keys(data).length) { res.status(400).json({ error: 'Nada para atualizar.' }); return; }

    const coupon = await prisma.coupon.update({ where: { id }, data });
    await audit('ADMIN_COUPON_UPDATE', req, {
      targetType: 'COUPON', targetId: id,
      before: { active: before.active, maxUses: before.maxUses, expiresAt: before.expiresAt?.toISOString() ?? null },
      after: { active: coupon.active, maxUses: coupon.maxUses, expiresAt: coupon.expiresAt?.toISOString() ?? null },
    });
    res.json({ coupon });
  } catch (e) { next(e); }
});

// CONSUMO DE IA (lote ReUI 04/11): agregação do AiUsageLog na janela (default 30d) —
// o painel do IaTab ganha dado VIVO. Shape = o que o front JÁ consumia (analysesCount,
// totalCost, totalLogs, totalTokens, avgLatency, byModel, recent) + as agregações novas
// (features com custo/tokens/latência/taxa de erro, topUsers por custo) — base do alerta
// pré-429 (pool de chaves) e do custo real por recurso.
router.get('/ai-usage', async (req, res, next) => {
  try {
    const days = Math.min(365, Math.max(1, Number(req.query?.days) || 30));
    const since = new Date(Date.now() - days * 86400_000);
    const [byFeature, topUsers, totals, byModel, analysesCount, recent, errorCount] = await Promise.all([
      prisma.aiUsageLog.groupBy({
        by: ['feature'],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
        _sum: { promptTokens: true, completionTokens: true, costBrl: true },
        _avg: { latencyMs: true },
      }),
      prisma.aiUsageLog.groupBy({
        by: ['userId'],
        where: { createdAt: { gte: since } },
        _sum: { costBrl: true },
        _count: { _all: true },
        orderBy: { _sum: { costBrl: 'desc' } },
        take: 5,
      }),
      prisma.aiUsageLog.aggregate({
        where: { createdAt: { gte: since } },
        _count: { _all: true },
        _sum: { costBrl: true, promptTokens: true, completionTokens: true },
        _avg: { latencyMs: true },
      }),
      prisma.aiUsageLog.groupBy({ by: ['model'], where: { createdAt: { gte: since } }, _count: true }),
      prisma.aiAnalysis.count({ where: { createdAt: { gte: since } } }),
      prisma.aiAnalysis.findMany({ orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, type: true, modelUsed: true, createdAt: true, exam: { select: { title: true } } } }),
      prisma.aiUsageLog.count({ where: { createdAt: { gte: since }, success: false } }),
    ]);
    const totalCalls = totals._count._all ?? 0;
    const features = byFeature.map((f) => ({
      feature: f.feature,
      calls: f._count._all ?? 0,
      promptTokens: f._sum.promptTokens ?? 0,
      completionTokens: f._sum.completionTokens ?? 0,
      costBrl: Number((f._sum.costBrl ?? 0).toFixed(4)),
      avgLatencyMs: Math.round(f._avg.latencyMs ?? 0),
    }));
    res.json({
      days,
      // — shape que o IaTab já renderiza —
      analysesCount,
      totalCost: Number((totals._sum.costBrl ?? 0).toFixed(4)),
      totalLogs: totalCalls,
      totalTokens: Number((totals._sum.promptTokens ?? 0) + (totals._sum.completionTokens ?? 0)),
      avgLatency: Math.round(totals._avg.latencyMs ?? 0),
      byModel: byModel.sort((a, b) => Number(b._count) - Number(a._count)).slice(0, 6).map((m) => ({ modelUsed: m.model, _count: m._count })),
      recent,
      // — agregações novas (painel consumo/alerta 429) —
      totals: { calls: totalCalls, costBrl: Number((totals._sum.costBrl ?? 0).toFixed(4)), errorRate: totalCalls ? Number(((errorCount / totalCalls) * 100).toFixed(1)) : 0 },
      features,
      topUsers: topUsers.map((u) => ({ userId: u.userId, calls: u._count._all ?? 0, costBrl: Number((u._sum.costBrl ?? 0).toFixed(4)) })),
    });
  } catch (e) { next(e); }
});

export default router;
