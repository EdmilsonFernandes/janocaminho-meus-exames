/**
 * Aba Pacientes do portal do médico (04/12/26) — triagem, busca e ordenação. Lógica pura, testada
 * em doctorPatients.test.ts.
 *
 * Feita para a carteira de 30 a 300+ pacientes: a lista precisa ser previsível e filtrável sem
 * rolar. O "protocolo ativo" (GLP-1, Pós-Bariátrica, Hormonal) é um ATALHO que o app deduz do texto
 * do perfil clínico que o paciente compartilhou — não é diagnóstico nem dado estruturado, e por
 * isso o rotulamos como "perfil menciona" na interface.
 */

import { shortAgo } from './doctorQueue';

export type TriageFilter = 'all' | 'critical' | 'alerts' | 'questions' | 'glp1' | 'bariatric' | 'stale' | 'ok';
export type SortMode = 'priority' | 'recent' | 'az';

export const PROTOCOL_LABEL = { glp1: 'GLP-1', bariatric: 'Pós-Bariátrica', hormonal: 'Hormonal' } as const;
export type ProtocolKey = keyof typeof PROTOCOL_LABEL;

export interface PatientRow {
  shareId?: string;
  patient?: { id?: string; fullName?: string; clinicalProfile?: string | null } | null;
  hasAlerts?: boolean;
  maxPriority?: string | null;
  openQuestions?: number;
  examsCount?: number;
  lastExamAt?: string | null;
  convenio?: string | null;
  code?: string;
  age?: number | null;
  sex?: string | null;
  relationship?: string | null;
  ownerName?: string | null;
  [key: string]: unknown;
}

const DAY = 86_400_000;
export const STALE_DAYS = 365;

/** minúsculo, sem acento, espaços únicos. */
export const normKey = (s: unknown): string => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const PROFILE_RULES: Array<{ key: ProtocolKey; re: RegExp }> = [
  { key: 'glp1', re: /\b(glp.?1|ozempic|mounjaro|wegovy|saxenda|tirzepatid|semaglutid|liraglutid|retatrutid)/ },
  { key: 'bariatric', re: /(bariatric|bypass|gastric|gastroplast|cirurgia (de |para )?obesidad|sleeve)/ },
  { key: 'hormonal', re: /(reposicao hormonal|terapia de reposicao|\btrt\b|testosteron|levotiroxina|menopausa|estradiol|progesterona)/ },
];

/** O que o perfil clínico menciona (ordem fixa). Texto vazio → nenhum. */
export function protocolHints(profile?: string | null): ProtocolKey[] {
  const text = normKey(profile);
  if (!text) return [];
  return PROFILE_RULES.filter((r) => r.re.test(text)).map((r) => r.key);
}

export interface Triage {
  critical: boolean;
  alerts: boolean;
  questions: number;
  stale: boolean;
  hints: ProtocolKey[];
  dot: 'red' | 'amber' | 'green';
}

export function patientTriage(p: PatientRow, now = Date.now()): Triage {
  const alerts = !!p.hasAlerts;
  const questions = p.openQuestions ?? 0;
  const critical = alerts && p.maxPriority === 'importante';
  const last = p.lastExamAt ? new Date(p.lastExamAt).getTime() : NaN;
  const stale = !alerts && ((p.examsCount ?? 0) === 0 || (Number.isFinite(last) && now - last > STALE_DAYS * DAY));
  return {
    critical,
    alerts,
    questions,
    stale,
    hints: protocolHints(p.patient?.clinicalProfile),
    dot: critical ? 'red' : alerts || questions > 0 ? 'amber' : 'green',
  };
}

/** Resumo curto da pendência (linha 2 da lista). Em dia → vazio. */
export function pendingText(t: Triage): string {
  const parts: string[] = [];
  if (t.critical) parts.push('Fora da faixa · alta');
  else if (t.alerts) parts.push('Fora da faixa');
  if (t.questions > 0) parts.push(t.questions === 1 ? '1 dúvida' : `${t.questions} dúvidas`);
  return parts.join(' · ');
}

export interface FilterDeps { now?: number }

/** Busca em tempo real por nome, código, convênio, condição do perfil ou protocolo. CPF não entra:
 *  o médico não recebe o CPF do paciente. */
export function matchesQuery(p: PatientRow, t: Triage, query: string): boolean {
  const q = normKey(query);
  if (!q) return true;
  const hay = [
    p.patient?.fullName,
    p.code,
    p.convenio,
    p.patient?.clinicalProfile,
    ...t.hints.map((h) => PROTOCOL_LABEL[h]),
    ...t.hints.map((h) => (h === 'glp1' ? 'glp' : h)),
  ].map(normKey);
  return hay.some((h) => h && h.includes(q));
}

export function matchesFilter(t: Triage, f: TriageFilter): boolean {
  switch (f) {
    case 'all': return true;
    case 'critical': return t.critical;
    case 'alerts': return t.alerts;
    case 'questions': return t.questions > 0;
    case 'glp1': return t.hints.includes('glp1');
    case 'bariatric': return t.hints.includes('bariatric');
    case 'stale': return t.stale;
    case 'ok': return !t.alerts && t.questions === 0 && !t.stale;
  }
}

/** Rótulo da triagem (para o "×" de um filtro que não está na fileira de pílulas). */
export const TRIAGE_LABEL: Record<TriageFilter, string> = {
  all: 'Todos', critical: 'Críticos', alerts: 'Alertas', questions: 'Dúvidas', glp1: PROTOCOL_LABEL.glp1, bariatric: PROTOCOL_LABEL.bariatric, stale: 'Renovar', ok: 'Em dia',
};

/** Ordem de prioridade clínica: crítico com dúvida → crítico → alerta → dúvida → renovar → em dia. */
const rank = (t: Triage): number => (t.critical && t.questions > 0 ? 0 : t.critical ? 1 : t.alerts ? 2 : t.questions > 0 ? 3 : t.stale ? 4 : 5);
const name = (p: PatientRow) => p.patient?.fullName ?? '';
const lastTs = (p: PatientRow) => (p.lastExamAt ? new Date(p.lastExamAt).getTime() : 0);

type Sortable = Pick<PatientRow, 'patient' | 'lastExamAt'>;

/** Comparador de paciente por paciente. `mode` = prioridade clínica (padrão), atividade recente ou A–Z. */
export function patientComparator(mode: SortMode, triageOf: (p: Sortable) => Triage): (a: Sortable, b: Sortable) => number {
  const byName = (a: Sortable, b: Sortable) => name(a).localeCompare(name(b), 'pt-BR', { sensitivity: 'base' });
  if (mode === 'az') return byName;
  if (mode === 'recent') return (a, b) => lastTs(b) - lastTs(a) || byName(a, b);
  return (a, b) => rank(triageOf(a)) - rank(triageOf(b)) || lastTs(b) - lastTs(a) || byName(a, b);
}

export function sortPatients<P extends PatientRow>(list: readonly P[], mode: SortMode, triageOf: (p: P) => Triage): P[] {
  const cmp = patientComparator(mode, triageOf as (p: Sortable) => Triage) as (a: P, b: P) => number;
  return [...list].sort((a, b) => cmp(a, b));
}

/** Pílulas de triagem: sempre "Todos"; as outras só quando têm paciente. Recebe as triagens já
 *  calculadas (linear — a lista pode ter centenas de pacientes). */
export function triagePills(triages: readonly Triage[], total: number = triages.length): Array<{ id: TriageFilter; label: string; count: number }> {
  let critical = 0; let alerts = 0; let questions = 0; let glp1 = 0; let bari = 0; let stale = 0;
  for (const t of triages) {
    if (t.critical) critical += 1;
    if (t.alerts) alerts += 1;
    if (t.questions > 0) questions += 1;
    if (t.hints.includes('glp1')) glp1 += 1;
    if (t.hints.includes('bariatric')) bari += 1;
    if (t.stale) stale += 1;
  }
  return [
    { id: 'all' as const, label: 'Todos', count: total },
    { id: 'critical' as const, label: 'Críticos', count: critical },
    { id: 'alerts' as const, label: 'Alertas', count: alerts },
    { id: 'questions' as const, label: 'Dúvidas', count: questions },
    { id: 'glp1' as const, label: PROTOCOL_LABEL.glp1, count: glp1 },
    { id: 'bariatric' as const, label: PROTOCOL_LABEL.bariatric, count: bari },
    { id: 'stale' as const, label: 'Renovar', count: stale },
  ].filter((p, i) => i === 0 || p.count > 0);
}

export { shortAgo };
