/**
 * "Usuário 360" do admin (30/11/26): tudo o que UMA conta fez na plataforma — funil pessoal,
 * KPIs, sinais de monetização e a jornada por dia (sessões com telas + duração, e eventos:
 * login, exame, IA, crédito, paywall, compra…). Objetivo do dono: entender usabilidade e onde
 * a monetização trava.
 *
 * Regras:
 *  - "Não medido" ≠ zero: sem screen_events a conta devolve sessions30/avgSessionMs = null.
 *  - Drift gate: TODA consulta com `select` explícito; fonte que falhar (tabela não migrada)
 *    vira lista vazia, nunca derruba a tela.
 *  - Leve p/ o t2.micro: uma consulta por fonte, `take` ≤ 200, junção em memória.
 *  - LGPD: só rota normalizada das telas; nenhum valor clínico sai daqui. Abrir a ficha fica no
 *    AuditLog (ADMIN_VIEW_JOURNEY).
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { brDay } from './usage.routes';

const DAY_MS = 24 * 60 * 60 * 1000;
const TAKE = 200;

/* ── helpers puros (testados) ─────────────────────────────────────────────────────────── */

/** Semana ISO-ish (segunda-feira) de um 'YYYY-MM-DD' — p/ "voltou em 2+ semanas". */
export function weekKey(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // 0 = segunda
  return new Date(d.getTime() - dow * DAY_MS).toISOString().slice(0, 10);
}

export type FunnelKey = 'signup' | 'verified' | 'firstExam' | 'aiUse' | 'secondExam' | 'returned2w' | 'paywall' | 'purchaseAttempt' | 'paid';
export interface FunnelStep { key: FunnelKey; label: string; at: string | null }

export const FUNNEL_LABELS: Record<FunnelKey, string> = {
  signup: 'Cadastro',
  verified: 'Verificou o e-mail',
  firstExam: '1º exame',
  aiUse: 'Usou a IA',
  secondExam: '2º exame',
  returned2w: 'Voltou em outra semana',
  paywall: 'Bateu no limite de crédito',
  purchaseAttempt: 'Tentou comprar',
  paid: 'Pagou',
};

export interface FunnelInput {
  createdAt: Date;
  emailVerified: boolean;
  verifiedAt?: Date | null;
  examDates: Date[]; // ordem qualquer
  firstAiAt: Date | null;
  activeDays: string[]; // 'YYYY-MM-DD'
  firstPaywallAt: Date | null;
  firstPurchaseAt: Date | null;
  firstPaidAt: Date | null;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export function computeFunnel(i: FunnelInput): FunnelStep[] {
  const exams = [...i.examDates].sort((a, b) => a.getTime() - b.getTime());
  // 2ª semana distinta com atividade = o dia em que "voltou"
  let returned: Date | null = null;
  const weeks = new Set<string>();
  for (const day of [...new Set(i.activeDays)].sort()) {
    weeks.add(weekKey(day));
    if (weeks.size >= 2) { returned = new Date(`${day}T12:00:00Z`); break; }
  }
  const at: Record<FunnelKey, Date | null> = {
    signup: i.createdAt,
    verified: i.emailVerified ? (i.verifiedAt ?? i.createdAt) : null,
    firstExam: exams[0] ?? null,
    aiUse: i.firstAiAt,
    secondExam: exams[1] ?? null,
    returned2w: returned,
    paywall: i.firstPaywallAt,
    purchaseAttempt: i.firstPurchaseAt,
    paid: i.firstPaidAt,
  };
  return (Object.keys(FUNNEL_LABELS) as FunnelKey[]).map((key) => ({ key, label: FUNNEL_LABELS[key], at: iso(at[key]) }));
}

export type StageKey = 'unverified' | 'no_exam' | 'no_ai' | 'one_exam' | 'no_return' | 'paywall_no_buy' | 'attempt_no_pay' | 'engaged_free' | 'paying';
export const STAGE_LABELS: Record<StageKey, string> = {
  unverified: 'Cadastrou e não verificou o e-mail',
  no_exam: 'Verificado, sem exame',
  no_ai: '1 exame, sem resumo de IA',
  one_exam: 'Usou a IA, só 1 exame',
  no_return: 'Não voltou em outra semana',
  paywall_no_buy: 'Bateu no limite de crédito e não comprou',
  attempt_no_pay: 'Tentou comprar e não concluiu',
  engaged_free: 'Engajado, nunca pagou',
  paying: 'Pagante',
};

/** Estágio = primeiro passo que falta, em frase. */
export function stageOf(f: FunnelStep[]): { key: StageKey; label: string } {
  const has = (k: FunnelKey) => !!f.find((s) => s.key === k)?.at;
  let key: StageKey;
  if (has('paid')) key = 'paying';
  else if (!has('verified')) key = 'unverified';
  else if (!has('firstExam')) key = 'no_exam';
  else if (!has('aiUse')) key = 'no_ai';
  else if (!has('secondExam')) key = 'one_exam';
  else if (!has('returned2w')) key = 'no_return';
  else if (has('purchaseAttempt')) key = 'attempt_no_pay';
  else if (has('paywall')) key = 'paywall_no_buy';
  else key = 'engaged_free';
  // paywall sem compra pesa mais que "só 1 exame": é o sinal nº1 de disposição a pagar
  if (key !== 'paying' && key !== 'unverified' && key !== 'no_exam' && has('paywall') && !has('purchaseAttempt')) key = 'paywall_no_buy';
  return { key, label: STAGE_LABELS[key] };
}

export interface RawScreenEvent { sessionId: string; screen: string; enteredAt: Date; durationMs: number; platform: string | null }
export interface Session { sessionId: string; start: string; end: string; platform: string | null; screens: { screen: string; at: string; ms: number }[] }

/** Agrupa a linha do tempo em sessões (pelo sessionId do app), em ordem cronológica. */
export function groupSessions(events: RawScreenEvent[]): Session[] {
  const by = new Map<string, RawScreenEvent[]>();
  for (const e of [...events].sort((a, b) => a.enteredAt.getTime() - b.enteredAt.getTime())) {
    const l = by.get(e.sessionId) ?? [];
    l.push(e);
    by.set(e.sessionId, l);
  }
  return [...by.entries()].map(([sessionId, l]) => {
    const last = l[l.length - 1];
    return {
      sessionId,
      start: l[0].enteredAt.toISOString(),
      end: new Date(last.enteredAt.getTime() + last.durationMs).toISOString(),
      platform: l.find((x) => x.platform)?.platform ?? null,
      screens: l.map((x) => ({ screen: x.screen, at: x.enteredAt.toISOString(), ms: x.durationMs })),
    };
  }).sort((a, b) => a.start.localeCompare(b.start));
}

/** Contas do dono sem isTest (memória 25/11/26) — configurável por env, vírgula. */
export function ownerTestPatterns(): string[] {
  return (process.env.ADMIN_TEST_EMAIL_PATTERNS ?? 'edmls2008pj,qa.dono,demo.revisao')
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}
export function isOwnerTestEmail(email: string): boolean {
  const e = email.toLowerCase();
  return ownerTestPatterns().some((p) => e.includes(p));
}

/* ── fontes ───────────────────────────────────────────────────────────────────────────── */

const safe = async <T>(p: Promise<T>, fallback: T): Promise<T> => { try { return await p; } catch { return fallback; } };

/** Dias ativos de várias contas (telas do dia ∪ logins ∪ lastActiveDay). Raw único (sem N+1). */
export async function activeDaysByUser(userIds: string[] | null): Promise<Map<string, string[]>> {
  const filterSv = userIds ? Prisma.sql`WHERE "userId" IN (${Prisma.join(userIds.length ? userIds : ['-'])})` : Prisma.empty;
  const filterAl = userIds ? Prisma.sql`AND "actorId" IN (${Prisma.join(userIds.length ? userIds : ['-'])})` : Prisma.empty;
  const rows = await safe(prisma.$queryRaw<{ uid: string; day: string }[]>(Prisma.sql`
    SELECT "userId" AS uid, day FROM screen_views ${filterSv}
    UNION
    SELECT "actorId" AS uid, to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS day
      FROM audit_logs WHERE action = 'LOGIN_SUCCESS' AND "actorId" IS NOT NULL ${filterAl}`), []);
  const m = new Map<string, string[]>();
  for (const r of rows) { const l = m.get(r.uid) ?? []; l.push(r.day); m.set(r.uid, l); }
  return m;
}

async function patientIdsOf(userId: string): Promise<string[]> {
  const ps = await prisma.patient.findMany({ where: { ownerId: userId }, select: { id: true } });
  return ps.map((p) => p.id);
}

/* ── summary ──────────────────────────────────────────────────────────────────────────── */

export async function buildSummary(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, createdAt: true, emailVerified: true, isTest: true, blocked: true, acquisitionSource: true, planExpiresAt: true, credits: true, lastActiveDay: true },
  });
  if (!user) return null;
  const pids = await patientIdsOf(userId);
  const since30 = new Date(Date.now() - 30 * DAY_MS);

  const [exams, firstAi, aiUses, aiAnalysesFirst, credit, paywall, subs, pays, events30, firstEventSystem, activeMap, platformRow, topScreen, firstLogin] = await Promise.all([
    safe(prisma.exam.findMany({ where: { patientId: { in: pids } }, select: { createdAt: true }, orderBy: { createdAt: 'asc' }, take: TAKE }), []),
    safe(prisma.aiUsageLog.findFirst({ where: { userId }, select: { createdAt: true }, orderBy: { createdAt: 'asc' } }), null),
    safe(prisma.aiUsageLog.count({ where: { userId } }), 0),
    safe(prisma.aiAnalysis.findFirst({ where: { patientId: { in: pids } }, select: { createdAt: true }, orderBy: { createdAt: 'asc' } }), null),
    safe(Promise.all([
      prisma.creditTransaction.aggregate({ where: { userId, delta: { lt: 0 } }, _sum: { delta: true } }),
      prisma.creditTransaction.aggregate({ where: { userId, delta: { gt: 0 } }, _sum: { delta: true } }),
    ]).then(([spent, earned]) => ({ spent: Math.abs(spent._sum.delta ?? 0), earned: earned._sum.delta ?? 0 })), { spent: 0, earned: 0 }),
    safe(prisma.paywallHit.findMany({ where: { userId }, select: { feature: true, createdAt: true }, orderBy: { createdAt: 'asc' }, take: TAKE }), []),
    safe(prisma.subscription.findMany({ where: { userId }, select: { status: true, createdAt: true, amount: true, periodDays: true }, orderBy: { createdAt: 'asc' }, take: 50 }), []),
    safe(prisma.payment.findMany({ where: { userId }, select: { paidAt: true, amountBrl: true, refundedAt: true, status: true }, orderBy: { createdAt: 'asc' }, take: 50 }), []),
    safe(prisma.screenEvent.findMany({ where: { userId, enteredAt: { gte: since30 } }, select: { sessionId: true, enteredAt: true, durationMs: true }, take: 5000 }), []),
    safe(prisma.screenEvent.findFirst({ select: { enteredAt: true }, orderBy: { enteredAt: 'asc' } }), null),
    activeDaysByUser([userId]),
    safe(prisma.deviceToken.findFirst({ where: { userId }, select: { platform: true }, orderBy: { updatedAt: 'desc' } }), null),
    safe(prisma.screenView.groupBy({ by: ['screen'], where: { userId }, _sum: { views: true }, orderBy: { _sum: { views: 'desc' } }, take: 1 }), []),
    safe(prisma.auditLog.findFirst({ where: { actorId: userId, action: 'LOGIN_SUCCESS' }, select: { createdAt: true }, orderBy: { createdAt: 'asc' } }), null),
  ]);

  const days = activeMap.get(userId) ?? [];
  if (user.lastActiveDay) days.push(user.lastActiveDay);
  const paidList = pays.filter((p) => p.paidAt && !p.refundedAt);
  const approvedSub = subs.find((s) => s.status === 'APPROVED');
  const firstPaidAt = paidList[0]?.paidAt ?? approvedSub?.createdAt ?? null;
  const aiFirst = [firstAi?.createdAt, aiAnalysesFirst?.createdAt].filter(Boolean).sort((a, b) => a!.getTime() - b!.getTime())[0] ?? null;

  const funnel = computeFunnel({
    createdAt: user.createdAt,
    emailVerified: user.emailVerified,
    verifiedAt: firstLogin?.createdAt ?? null,
    examDates: exams.map((e) => e.createdAt),
    firstAiAt: aiFirst,
    activeDays: days,
    firstPaywallAt: paywall[0]?.createdAt ?? null,
    firstPurchaseAt: subs[0]?.createdAt ?? null,
    firstPaidAt,
  });

  // sessões (só quando medido)
  const sessIds = new Set(events30.map((e) => e.sessionId));
  let avgSessionMs: number | null = null;
  if (sessIds.size) {
    const dur = new Map<string, number>();
    for (const e of events30) dur.set(e.sessionId, (dur.get(e.sessionId) ?? 0) + e.durationMs);
    avgSessionMs = Math.round([...dur.values()].reduce((a, b) => a + b, 0) / dur.size);
  }

  const cutoff30 = brDay(since30);
  const pwByFeature = new Map<string, { feature: string; count: number; lastAt: string }>();
  for (const h of paywall) {
    const cur = pwByFeature.get(h.feature) ?? { feature: h.feature, count: 0, lastAt: h.createdAt.toISOString() };
    cur.count += 1; cur.lastAt = h.createdAt.toISOString();
    pwByFeature.set(h.feature, cur);
  }
  const lastPaywall = paywall[paywall.length - 1]?.createdAt ?? null;
  const boughtAfter = lastPaywall ? subs.some((s) => s.createdAt >= lastPaywall) || paidList.some((p) => p.paidAt! >= lastPaywall) : false;

  return {
    profile: {
      id: user.id, name: user.name, email: user.email, createdAt: user.createdAt.toISOString(), emailVerified: user.emailVerified,
      isTest: user.isTest || isOwnerTestEmail(user.email), blocked: user.blocked, acquisitionSource: user.acquisitionSource,
      platform: platformRow?.platform ?? null, planExpiresAt: iso(user.planExpiresAt), credits: user.credits, lastActiveDay: user.lastActiveDay,
    },
    funnel,
    stage: stageOf(funnel),
    kpis: {
      activeDays30: new Set(days.filter((d) => d >= cutoff30)).size,
      sessions30: sessIds.size ? sessIds.size : null,
      avgSessionMs,
      exams: exams.length,
      aiUses: Math.max(aiUses, aiFirst ? 1 : 0),
      creditsSpent: credit.spent,
      creditsEarned: credit.earned,
      topScreen: topScreen[0]?.screen ?? null,
    },
    monetization: {
      balance: user.credits,
      paywall: [...pwByFeature.values()].sort((a, b) => b.count - a.count),
      purchases: subs.map((s) => ({ status: s.status, createdAt: s.createdAt.toISOString(), amount: s.amount ?? null, plan: s.periodDays > 0 ? `Plano ${s.periodDays} dias` : 'Créditos' })).reverse(),
      payments: paidList.map((p) => ({ paidAt: p.paidAt!.toISOString(), amount: p.amountBrl, refundedAt: iso(p.refundedAt) })).reverse(),
      daysSinceLastPaywallWithoutPurchase: lastPaywall && !boughtAfter ? Math.floor((Date.now() - lastPaywall.getTime()) / DAY_MS) : null,
    },
    measuredSince: iso(firstEventSystem?.enteredAt ?? null),
  };
}

/* ── journey ──────────────────────────────────────────────────────────────────────────── */

export interface JourneyEvent { at: string; kind: string; label: string }

const PAYWALL_LABEL: Record<string, string> = {
  CHAT: 'chat com a IA', SUMMARY: 'resumo do exame', CONSOLIDATED: 'relatório completo', ACTION_PLAN: 'plano de ação',
  SHARE: 'compartilhar com médico', DOCTOR_QUESTION: 'pergunta ao médico', MED_INTERACTION: 'interação de remédios',
  UPLOAD: 'envio de exame', BODY_COMPOSITION: 'leitura do laudo de composição corporal', FOOD_SUMMARY: 'resumo de alimentação', AUDIO_SUMMARY: 'resumo em áudio',
};

export async function buildJourney(userId: string, beforeRaw: unknown, daysRaw: unknown) {
  const exists = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, createdAt: true } });
  if (!exists) return null;
  const days = Math.min(31, Math.max(1, Math.floor(Number(daysRaw) || 7)));
  const parsed = typeof beforeRaw === 'string' && beforeRaw ? new Date(beforeRaw) : new Date();
  const before = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const from = new Date(before.getTime() - days * DAY_MS);
  const win = { gte: from, lt: before };
  const pids = await patientIdsOf(userId);
  const inP = { patientId: { in: pids } };
  const sel = { createdAt: true } as const;

  const [scr, views, logins, exams, ai, credits, paywall, subs, pays, meas, bodies, logs, meds, rems, shares, consults, feedback, tickets, tokens] = await Promise.all([
    safe(prisma.screenEvent.findMany({ where: { userId, enteredAt: win }, select: { sessionId: true, screen: true, enteredAt: true, durationMs: true, platform: true }, orderBy: { enteredAt: 'asc' }, take: 2000 }), []),
    safe(prisma.screenView.findMany({ where: { userId, day: { gte: brDay(from), lte: brDay(before) } }, select: { day: true, screen: true, views: true }, take: TAKE * 2 }), []),
    safe(prisma.auditLog.findMany({ where: { actorId: userId, action: { startsWith: 'LOGIN_' }, createdAt: win }, select: { action: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: TAKE }), []),
    safe(prisma.exam.findMany({ where: { ...inP, createdAt: win }, select: { createdAt: true, status: true }, take: TAKE }), []),
    safe(prisma.aiUsageLog.findMany({ where: { userId, createdAt: win }, select: { createdAt: true, feature: true, success: true }, take: TAKE }), []),
    safe(prisma.creditTransaction.findMany({ where: { userId, createdAt: win }, select: { createdAt: true, delta: true, label: true }, take: TAKE }), []),
    safe(prisma.paywallHit.findMany({ where: { userId, createdAt: win }, select: { createdAt: true, feature: true, balance: true }, take: TAKE }), []),
    safe(prisma.subscription.findMany({ where: { userId, createdAt: win }, select: { createdAt: true, status: true, amount: true }, take: 50 }), []),
    safe(prisma.payment.findMany({ where: { userId, paidAt: win }, select: { paidAt: true, amountBrl: true }, take: 50 }), []),
    safe(prisma.measurement.findMany({ where: { ...inP, createdAt: win }, select: sel, take: 5000 }), []),
    safe(prisma.bodyComposition.findMany({ where: { ...inP, createdAt: win }, select: sel, take: TAKE }), []),
    safe(prisma.dailyLog.findMany({ where: { ...inP, updatedAt: win }, select: { updatedAt: true }, take: TAKE }), []),
    safe(prisma.medication.findMany({ where: { ...inP, createdAt: win }, select: sel, take: TAKE }), []), // nome do remédio NÃO sai (dado sensível)
    safe(prisma.reminder.findMany({ where: { ownerId: userId, createdAt: win }, select: sel, take: TAKE }), []),
    safe(prisma.doctorShare.findMany({ where: { ...inP, createdAt: win }, select: sel, take: TAKE }), []),
    safe(prisma.patientConsultation.findMany({ where: { ownerId: userId, createdAt: win }, select: sel, take: TAKE }), []),
    safe(prisma.feedbackResponse.findMany({ where: { subjectId: userId, createdAt: win }, select: { createdAt: true, outcome: true }, take: TAKE }), []),
    safe(prisma.supportTicket.findMany({ where: { userId, createdAt: win }, select: { createdAt: true, subject: true }, take: TAKE }), []),
    safe(prisma.deviceToken.findMany({ where: { userId, createdAt: win }, select: { createdAt: true, platform: true }, take: 20 }), []),
  ]);

  const ev: JourneyEvent[] = [];
  const push = (at: Date, kind: string, label: string) => ev.push({ at: at.toISOString(), kind, label });
  for (const l of logins) push(l.createdAt, l.action === 'LOGIN_SUCCESS' ? 'login' : 'login_failed', l.action === 'LOGIN_SUCCESS' ? 'Entrou no app' : l.action === 'LOGIN_BLOCKED' ? 'Login bloqueado' : 'Login falhou');
  for (const e of exams) push(e.createdAt, 'exam', `Enviou exame${e.status === 'FAILED' ? ' (falhou a leitura)' : ''}`);
  for (const a of ai) push(a.createdAt, 'ai', `IA: ${a.feature.toLowerCase()}${a.success ? '' : ' (erro)'}`);
  for (const c of credits) push(c.createdAt, c.delta < 0 ? 'credit_spent' : 'credit_earned', `${c.delta < 0 ? '−' : '+'}${Math.abs(c.delta)} créditos · ${c.label}`);
  for (const p of paywall) push(p.createdAt, 'paywall', `Sem crédito para ${PAYWALL_LABEL[p.feature] ?? p.feature.toLowerCase()} (saldo ${p.balance})`);
  for (const s of subs) push(s.createdAt, 'purchase', `Tentou comprar · R$ ${s.amount.toFixed(2).replace('.', ',')} · ${s.status}`);
  for (const p of pays) if (p.paidAt) push(p.paidAt, 'payment', `Pagou R$ ${p.amountBrl.toFixed(2).replace('.', ',')}`);
  // medições: um evento por dia (Health Connect manda centenas)
  const measByDay = new Map<string, { at: Date; n: number }>();
  for (const m of meas) { const d = brDay(m.createdAt); const cur = measByDay.get(d) ?? { at: m.createdAt, n: 0 }; cur.n += 1; if (m.createdAt < cur.at) cur.at = m.createdAt; measByDay.set(d, cur); }
  for (const { at, n } of measByDay.values()) push(at, 'measurements', `Sincronizou ${n} ${n === 1 ? 'medição' : 'medições'}`);
  for (const b of bodies) push(b.createdAt, 'body', 'Registrou composição corporal');
  for (const l of logs) push(l.updatedAt, 'diary', 'Preencheu o Diário de Saúde');
  for (const m of meds) push(m.createdAt, 'medication', 'Cadastrou um remédio');
  for (const r of rems) push(r.createdAt, 'reminder', 'Criou um lembrete');
  for (const s of shares) push(s.createdAt, 'share', 'Compartilhou exames com médico');
  for (const c of consults) push(c.createdAt, 'consultation', 'Agendou consulta');
  for (const f of feedback) push(f.createdAt, 'feedback', `Deu opinião (${f.outcome})`);
  for (const t of tickets) push(t.createdAt, 'support', 'Abriu pedido de suporte');
  for (const t of tokens) push(t.createdAt, 'push', `Ativou notificações${t.platform ? ` (${t.platform})` : ''}`);

  const sessions = groupSessions(scr);
  const byDay = new Map<string, { day: string; sessions: Session[]; screenCounts: { screen: string; views: number }[]; events: JourneyEvent[] }>();
  const slot = (day: string) => { let d = byDay.get(day); if (!d) { d = { day, sessions: [], screenCounts: [], events: [] }; byDay.set(day, d); } return d; };
  for (const s of sessions) slot(brDay(new Date(s.start))).sessions.push(s);
  for (const v of views) slot(v.day).screenCounts.push({ screen: v.screen, views: v.views });
  for (const e of ev) slot(brDay(new Date(e.at))).events.push(e);
  const out = [...byDay.values()]
    .filter((d) => d.sessions.length || d.screenCounts.length || d.events.length)
    .sort((a, b) => b.day.localeCompare(a.day));
  for (const d of out) {
    d.events.sort((a, b) => b.at.localeCompare(a.at));
    d.screenCounts.sort((a, b) => b.views - a.views);
  }
  return { days: out, nextBefore: from > exists.createdAt ? from.toISOString() : null };
}

/* ── lista: segmentos + colunas extras ────────────────────────────────────────────────── */

export type Segment = 'paywall_no_buy' | 'active_no_balance' | 'one_session' | 'exam_never_back' | 'returning';
export const SEGMENTS: Segment[] = ['paywall_no_buy', 'active_no_balance', 'one_session', 'exam_never_back', 'returning'];

/** Filtro Prisma de cada segmento ("quem estudar"). Agregados em raw único — sem N+1. */
export async function segmentWhere(segment: unknown, now = new Date()): Promise<Prisma.UserWhereInput | null> {
  if (typeof segment !== 'string' || !SEGMENTS.includes(segment as Segment)) return null;
  const dayAgo = (n: number) => brDay(new Date(now.getTime() - n * DAY_MS));
  switch (segment as Segment) {
    case 'paywall_no_buy': {
      const rows = await safe(prisma.$queryRaw<{ uid: string }[]>`
        SELECT DISTINCT h."userId" AS uid FROM paywall_hits h
        WHERE NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s."userId" = h."userId" AND s.status = 'APPROVED')
          AND NOT EXISTS (SELECT 1 FROM payments p WHERE p."userId" = h."userId" AND p."paidAt" IS NOT NULL AND p."refundedAt" IS NULL)`, []);
      return { id: { in: rows.map((r) => r.uid) } };
    }
    case 'active_no_balance':
      return { lastActiveDay: { gte: dayAgo(7) }, credits: { lte: 0 } };
    case 'exam_never_back': {
      const rows = await safe(prisma.$queryRaw<{ uid: string }[]>`
        SELECT DISTINCT p."ownerId" AS uid FROM exams e JOIN patients p ON p.id = e."patientId"`, []);
      return { id: { in: rows.map((r) => r.uid) }, OR: [{ lastActiveDay: null }, { lastActiveDay: { lt: dayAgo(14) } }] };
    }
    case 'one_session':
    case 'returning': {
      const m = await activeDaysByUser(null);
      if (segment === 'one_session') {
        const many = [...m.entries()].filter(([, d]) => new Set(d).size >= 2).map(([u]) => u);
        return { id: { notIn: many } };
      }
      const ret = [...m.entries()].filter(([, d]) => new Set(d.map(weekKey)).size >= 2).map(([u]) => u);
      return { id: { in: ret } };
    }
  }
  return null;
}

export interface ListExtras { paywallHits: number; purchased: boolean; stageKey: StageKey }

/** Colunas extras da lista p/ uma página de contas (≤100), em consultas agrupadas. */
export async function listExtras(users: { id: string; createdAt: Date; emailVerified: boolean; lastActiveDay: string | null }[]): Promise<Map<string, ListExtras>> {
  const ids = users.map((u) => u.id);
  const out = new Map<string, ListExtras>();
  if (!ids.length) return out;
  const [exams, ai, pw, subs, paid, active] = await Promise.all([
    safe(prisma.$queryRaw<{ uid: string; n: number; first: Date }[]>`
      SELECT p."ownerId" AS uid, count(e.id)::int AS n, min(e."createdAt") AS first
      FROM exams e JOIN patients p ON p.id = e."patientId"
      WHERE p."ownerId" IN (${Prisma.join(ids)}) GROUP BY p."ownerId"`, []),
    safe(prisma.aiUsageLog.groupBy({ by: ['userId'], where: { userId: { in: ids } }, _min: { createdAt: true } }), []),
    safe(prisma.paywallHit.groupBy({ by: ['userId'], where: { userId: { in: ids } }, _count: { _all: true }, _min: { createdAt: true } }), []),
    safe(prisma.subscription.groupBy({ by: ['userId', 'status'], where: { userId: { in: ids } }, _min: { createdAt: true } }), []),
    safe(prisma.payment.groupBy({ by: ['userId'], where: { userId: { in: ids }, paidAt: { not: null }, refundedAt: null }, _min: { paidAt: true } }), []),
    activeDaysByUser(ids),
  ]);
  const exM = new Map(exams.map((e) => [e.uid, e]));
  const aiM = new Map(ai.map((a) => [a.userId ?? '', a._min.createdAt]));
  const pwM = new Map(pw.map((p) => [p.userId, p]));
  const paidM = new Map(paid.map((p) => [p.userId, p._min.paidAt]));
  for (const u of users) {
    const ex = exM.get(u.id);
    const mySubs = subs.filter((s) => s.userId === u.id);
    const firstSub = mySubs.map((s) => s._min.createdAt!).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
    const approved = mySubs.find((s) => s.status === 'APPROVED')?._min.createdAt ?? null;
    const firstPaid = paidM.get(u.id) ?? approved;
    const days = [...(active.get(u.id) ?? []), ...(u.lastActiveDay ? [u.lastActiveDay] : [])];
    const f = computeFunnel({
      createdAt: u.createdAt, emailVerified: u.emailVerified,
      examDates: ex ? (ex.n >= 2 ? [ex.first, ex.first] : [ex.first]) : [],
      firstAiAt: aiM.get(u.id) ?? null, activeDays: days,
      firstPaywallAt: pwM.get(u.id)?._min.createdAt ?? null, firstPurchaseAt: firstSub, firstPaidAt: firstPaid ?? null,
    });
    out.set(u.id, { paywallHits: pwM.get(u.id)?._count._all ?? 0, purchased: !!firstPaid, stageKey: stageOf(f).key });
  }
  return out;
}

/** Ordem por nº de paywalls (todas as contas que casam o filtro) → ids já ordenados. */
export async function idsSortedByPaywall(where: Prisma.UserWhereInput): Promise<string[]> {
  const all = await prisma.user.findMany({ where, select: { id: true, createdAt: true } });
  const counts = await safe(prisma.paywallHit.groupBy({ by: ['userId'], where: { userId: { in: all.map((u) => u.id) } }, _count: { _all: true } }), []);
  const c = new Map(counts.map((x) => [x.userId, x._count._all]));
  return all.sort((a, b) => (c.get(b.id) ?? 0) - (c.get(a.id) ?? 0) || b.createdAt.getTime() - a.createdAt.getTime()).map((u) => u.id);
}
