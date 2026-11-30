/**
 * Usuário 360 (admin, 30/11/26) — tipos do contrato do servidor e regras puras de leitura.
 * Regra de honestidade: dado NÃO medido nunca vira "0 min" — vira null/"—".
 */

export type FunnelKey = 'signup' | 'verified' | 'firstExam' | 'aiUse' | 'secondExam' | 'returned2w' | 'paywall' | 'purchaseAttempt' | 'paid';

export interface UserSummary {
  profile: {
    id: string; name: string | null; email: string; createdAt: string; emailVerified: boolean; isTest: boolean; blocked: boolean;
    acquisitionSource: string | null; platform: string | null; planExpiresAt: string | null; credits: number; lastActiveDay: string | null;
  };
  funnel: { key: FunnelKey | string; label: string; at: string | null }[];
  stage: { key: string; label: string };
  kpis: {
    activeDays30: number; sessions30: number | null; avgSessionMs: number | null; exams: number; aiUses: number;
    creditsSpent: number; creditsEarned: number; topScreen: string | null;
  };
  monetization: {
    balance: number;
    paywall: { feature: string; count: number; lastAt: string }[];
    purchases: { status: string; createdAt: string; amount: number | null; plan: string | null }[];
    payments: { paidAt: string; amount: number; refundedAt: string | null }[];
    daysSinceLastPaywallWithoutPurchase: number | null;
  };
  measuredSince: string | null;
}

export interface JourneyScreen { screen: string; at: string; ms: number }
export interface JourneySession { sessionId: string; start: string; end: string; platform: string | null; screens: JourneyScreen[] }
export interface JourneyDay {
  day: string;
  sessions: JourneySession[];
  screenCounts: { screen: string; views: number }[];
  events: { at: string; kind: string; label: string }[];
}
export interface JourneyPage { days: JourneyDay[]; nextBefore: string | null }

/** Rótulo curto do estágio (lista). Chave desconhecida → a própria chave. */
/** Rótulos do estágio — MESMAS chaves do servidor (adminUser360.ts STAGE_LABELS); a lista só
 *  recebe stageKey. As chaves do funil ficam como reserva (servidor antigo/futuro). */
export const STAGE_LABEL: Record<string, string> = {
  unverified: 'Não verificou o e-mail',
  no_exam: 'Verificado, sem exame',
  no_ai: '1 exame, sem resumo de IA',
  one_exam: 'Usou a IA, só 1 exame',
  no_return: 'Não voltou em outra semana',
  paywall_no_buy: 'Bateu no limite e não comprou',
  attempt_no_pay: 'Tentou comprar e não concluiu',
  engaged_free: 'Engajado, nunca pagou',
  paying: 'Pagante',
  signup: 'Só cadastro', verified: 'Verificou e-mail', firstExam: '1º exame', aiUse: 'Usou IA', secondExam: '2º exame',
  returned2w: 'Voltou 2+ semanas', paywall: 'Bateu no paywall', purchaseAttempt: 'Tentou comprar', paid: 'Pagou',
};
export const stageLabel = (key?: string | null): string => (key ? STAGE_LABEL[key] ?? key : '—');

/** Segmentos da lista (param `segment` do GET /admin/users). */
export const SEGMENTS: { key: string; label: string; hint: string }[] = [
  { key: 'paywall_no_buy', label: 'Viu o paywall e não comprou', hint: 'Bateu em falta de crédito e nunca pagou' },
  { key: 'active_no_balance', label: 'Ativo sem saldo', hint: 'Usou nos últimos 7 dias e está com 0 créditos' },
  { key: 'one_session', label: 'Só 1 sessão', hint: 'Entrou uma vez e não voltou' },
  { key: 'exam_never_back', label: 'Mandou exame e nunca voltou', hint: 'Enviou exame e não teve outro dia de uso' },
  { key: 'returning', label: 'Voltou 2+ semanas', hint: 'Tem hábito: usou em 2 ou mais semanas diferentes' },
];

/** 40 s · 1 min 10 s · 1 h 5 min. null/undefined → "—" (não medido ≠ zero). */
export function fmtDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) { const r = s % 60; return r ? `${m} min ${r} s` : `${m} min`; }
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm ? `${h} h ${rm} min` : `${h} h`;
}

export const sessionMs = (s: JourneySession): number => s.screens.reduce((a, x) => a + (x.ms || 0), 0);

/** "há 3 dias", "hoje", "ontem" a partir de YYYY-MM-DD ou ISO. */
export function agoDay(dayOrIso: string | null | undefined, now = Date.now()): string {
  if (!dayOrIso) return '—';
  const d = new Date(dayOrIso.length === 10 ? dayOrIso + 'T12:00:00' : dayOrIso).getTime();
  if (!Number.isFinite(d)) return '—';
  const days = Math.floor((now - d) / 86400000);
  if (days <= 0) return 'hoje';
  if (days === 1) return 'ontem';
  if (days < 30) return `há ${days} dias`;
  const months = Math.round(days / 30);
  return months <= 1 ? 'há 1 mês' : `há ${months} meses`;
}

/** Onde a pessoa sai: última tela de cada sessão, contada e ordenada (mais frequente primeiro). */
export function exitScreens(days: JourneyDay[]): { screen: string; count: number }[] {
  const n = new Map<string, number>();
  for (const d of days) for (const s of d.sessions) {
    const last = s.screens[s.screens.length - 1];
    if (last) n.set(last.screen, (n.get(last.screen) ?? 0) + 1);
  }
  return [...n.entries()].map(([screen, count]) => ({ screen, count })).sort((a, b) => b.count - a.count);
}

/** Índice do último passo do funil alcançado (-1 = nenhum) e o 1º que falta. */
export function funnelProgress(funnel: { at: string | null }[]): { reached: number; stoppedAt: number | null } {
  let reached = -1;
  funnel.forEach((f, i) => { if (f.at) reached = i; });
  const stoppedAt = funnel.findIndex((f) => !f.at);
  return { reached, stoppedAt: stoppedAt === -1 ? null : stoppedAt };
}

/** Um dia é "medido" (tem tempo por tela) se tem sessões; antes do measuredSince só há contagem. */
export const dayIsMeasured = (d: JourneyDay): boolean => d.sessions.length > 0;
