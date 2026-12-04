/**
 * Portal do médico — fila de atenção da Home (04/12/26). Lógica pura, testada em
 * doctorQueue.test.ts. Complementa utils/doctorToday.ts (que já decide o "Para hoje" e o peso).
 *
 * Regras combinadas com o dono:
 *  - "Para hoje" continua sendo os até 3 motivos mais fortes (consulta de hoje, exame novo,
 *    pergunta, alteração ainda não vista);
 *  - logo abaixo vem a FILA, com abas `Todos · Alertas · Dúvidas` e no máximo 3 linhas — o resto
 *    fica na aba Pacientes ("Ver todos");
 *  - as contagens das abas são SEMPRE o número de pacientes que a aba mostra (contagem coerente);
 *  - "Nada precisando de atenção" só aparece quando NINGUÉM tem pendência. Antes, quando todos os
 *    pendentes cabiam no "Para hoje", a fila de baixo mostrava o 🎉 mesmo com alerta e dúvida abertos.
 */

import { hasNewExam, hasNewOrderResult, queueWeight, type QueuePatient, type SeenMap } from './doctorToday';

const DAY = 86_400_000;

export type QueueTab = 'all' | 'alerts' | 'questions';

/** Máximo de linhas da fila na Home. */
export const QUEUE_MAX = 3;

/** Resultado de um pedido DESTE médico (GET /doctor/orders/results), por paciente. */
export type OrderResult = NonNullable<QueuePatient['orderResult']>;
export type OrderResultInput = { patientId: string } & OrderResult;

export interface QueueTele {
  id?: string;
  patientId?: string | null;
  patient?: { id?: string; fullName?: string } | null;
  dueDate?: string;
  consentAt?: string | null;
  linkUrl?: string | null;
  [key: string]: unknown;
}

export interface QueueInputPatient {
  shareId?: string;
  patient?: { id?: string; fullName?: string } | null;
  hasAlerts?: boolean;
  maxPriority?: string | null;
  openQuestions?: number;
  examsCount?: number;
  lastExamAt?: string | null;
  /** Resultado de pedido deste médico, se a linha já trouxer. */
  orderResult?: QueuePatient['orderResult'];
  [key: string]: unknown;
}

/**
 * Uma linha da fila. Estende QueuePatient para que pickToday/hasNewExam (utils/doctorToday) leiam
 * a linha direto; `src` guarda a linha original de /doctor/patients — é ela que abre a ficha.
 */
export interface QueueRow<P extends QueueInputPatient = QueueInputPatient> extends QueuePatient {
  src: P | null;
  shareId?: string;
  pid: string | null;
  name: string;
  /** Id estável para o React (shareId ou id do tele de paciente fora da carteira). */
  key: string;
  tele: QueueTele | null;
  teleToday: boolean;
  hasTele: boolean;
  hasAlerts?: boolean;
  hasAlert: boolean;
  maxPriority?: string | null;
  critical: boolean;
  hasQuestions: boolean;
  openQuestions: number;
  examsCount: number;
  lastExamAt: string | null;
  isStale: boolean;
  isNew: boolean;
  orderResult: OrderResult | null;
  /** Voltou resultado de um pedido DESTE médico que ele ainda não viu (regra: utils/doctorToday). */
  hasOrderResult: boolean;
  /** Peso na fila (utils/doctorToday.queueWeight). */
  weight: number;
  /** Tem algum motivo para estar na fila. */
  pending: boolean;
}

const startOfToday = (now: number) => {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/**
 * Uma linha por paciente, com a próxima consulta (>= hoje) já resolvida. Consulta que já aconteceu
 * não é pendência — antes, uma tele antiga prendia o paciente no topo da fila para sempre.
 * Teleconsultas de quem não está mais na carteira entram como linha própria (ainda é um compromisso).
 * `orderResults` (GET /doctor/orders/results) é o resultado de um pedido DESTE médico: enquanto ele
 * não abrir a ficha, é pendência como qualquer outra.
 */
export function buildQueue<P extends QueueInputPatient>(
  patients: readonly P[],
  teleconsultas: readonly QueueTele[] | undefined,
  seen: SeenMap,
  now = Date.now(),
  orderResults?: readonly OrderResultInput[],
): QueueRow<P>[] {
  const todayStart = startOfToday(now);
  const todayEnd = todayStart + DAY;
  const dueTs = (tc: QueueTele) => (tc?.dueDate ? new Date(tc.dueDate).getTime() : 0);
  const orderMap = new Map((orderResults ?? []).map((o) => [o.patientId, o]));

  const teleMap = new Map<string, QueueTele>();
  for (const tc of teleconsultas ?? []) {
    const pid = tc.patientId || tc.patient?.id;
    if (!pid || dueTs(tc) < todayStart) continue;
    const cur = teleMap.get(pid);
    if (!cur || dueTs(tc) < dueTs(cur)) teleMap.set(pid, tc);
  }

  const rows: QueueRow<P>[] = patients.map((p) => {
    const pid = p.patient?.id ?? null;
    const tele = pid ? teleMap.get(pid) ?? null : null;
    const teleToday = !!tele && dueTs(tele) < todayEnd;
    const hasAlert = !!p.hasAlerts;
    const openQuestions = p.openQuestions ?? 0;
    const hasQuestions = openQuestions > 0;
    const isStale = !hasAlert && ((p.examsCount ?? 0) === 0 || (!!p.lastExamAt && now - new Date(p.lastExamAt).getTime() > 365 * DAY));
    const orderResult: OrderResult | null = pid && orderMap.has(pid) ? (orderMap.get(pid) as OrderResult) : p.orderResult ?? null;
    const withOrder = { ...p, teleToday, hasTele: !!tele, hasAlert, isStale, orderResult };
    const weight = queueWeight(withOrder, seen, now);
    return {
      ...withOrder,
      src: p,
      pid,
      name: p.patient?.fullName || 'Paciente',
      key: p.shareId || pid || '',
      tele,
      teleToday,
      hasTele: !!tele,
      hasAlert,
      critical: p.maxPriority === 'importante',
      hasQuestions,
      openQuestions,
      examsCount: p.examsCount ?? 0,
      lastExamAt: p.lastExamAt ?? null,
      isStale,
      isNew: hasNewExam(p, seen, now),
      orderResult,
      hasOrderResult: hasNewOrderResult(withOrder, seen, now),
      weight,
      pending: !!tele || hasAlert || hasQuestions || isStale || hasNewOrderResult(withOrder, seen, now),
    };
  });

  for (const tc of teleconsultas ?? []) {
    const pid = tc.patientId || tc.patient?.id;
    if (!pid || dueTs(tc) < todayStart) continue;
    if (rows.some((r) => r.pid === pid)) continue;
    rows.push({
      shareId: `tele-${tc.id ?? pid}`,
      src: null,
      pid,
      patient: tc.patient ?? null,
      name: tc.patient?.fullName || 'Paciente',
      key: `tele-${tc.id ?? pid}`,
      tele: tc,
      teleToday: dueTs(tc) < todayEnd,
      hasTele: true,
      hasAlert: false,
      maxPriority: null,
      critical: false,
      hasQuestions: false,
      openQuestions: 0,
      examsCount: 0,
      lastExamAt: null,
      isStale: false,
      isNew: false,
      orderResult: null,
      hasOrderResult: false,
      weight: dueTs(tc) < todayEnd ? 2000 : 300,
      pending: true,
    });
  }

  return rows.sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }));
}

/** Contagens das três abas. São o número de pacientes que cada aba lista — nunca outro número. */
export function queueCounts(rows: readonly QueueRow[], excludePids: ReadonlySet<string> = new Set()) {
  let all = 0;
  let alerts = 0;
  let questions = 0;
  for (const r of rows) {
    if (!r.pending || (r.pid && excludePids.has(r.pid))) continue;
    all += 1;
    if (r.hasAlert) alerts += 1;
    if (r.hasQuestions) questions += 1;
  }
  return { all, alerts, questions };
}

/** Linhas de uma aba, já na ordem da fila. */
export function queueRows(rows: readonly QueueRow[], tab: QueueTab, excludePids: ReadonlySet<string> = new Set()): QueueRow[] {
  return rows.filter((r) => {
    if (!r.pending || (r.pid && excludePids.has(r.pid))) return false;
    if (tab === 'alerts') return r.hasAlert;
    if (tab === 'questions') return r.hasQuestions;
    return true;
  });
}

/** O que escreve em cada aba: `Todos (5)`. Aba com zero não aparece. */
export function queueTabs(c: { all: number; alerts: number; questions: number }): Array<{ id: QueueTab; label: string; count: number }> {
  return [
    { id: 'all' as const, label: 'Todos', count: c.all },
    { id: 'alerts' as const, label: 'Alertas', count: c.alerts },
    { id: 'questions' as const, label: 'Dúvidas', count: c.questions },
  ];
}

/** Ids dos pacientes que já estão num cartão do "Para hoje" (para não repeti-los na fila). */
export function todayIdsOf(cards: readonly { patient: { pid?: string | null } }[]): Set<string> {
  const ids = new Set<string>();
  for (const c of cards) if (c.patient.pid) ids.add(c.patient.pid);
  return ids;
}

/** Há alguém com pendência na carteira (fora os que já estão no "Para hoje")? */
export const hasPendingOutside = (rows: readonly QueueRow[], excludePids: ReadonlySet<string>): boolean => queueCounts(rows, excludePids).all > 0;

/** A fila inteira tem alguém com pendência? (é isto que decide o estado vazio da Home) */
export const hasAnyPending = (rows: readonly QueueRow[]): boolean => rows.some((r) => r.pending);

/** "há 2 dias" → "há 2d"; menos de 1 dia → "hoje". Sem data → "". */
export function shortAgo(iso?: string | null, now = Date.now()): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const d = Math.floor((now - t) / DAY);
  if (d < 1) return 'hoje';
  if (d === 1) return 'ontem';
  if (d < 30) return `há ${d}d`;
  const m = Math.floor(d / 30.4);
  return m < 12 ? `há ${m}m` : `há ${Math.floor(m / 12)}a`;
}

const hm = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}h${d.getMinutes() ? String(d.getMinutes()).padStart(2, '0') : ''}`;
};
const dm = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '');

export type QueueTag = { key: string; label: string; tone: 'alert' | 'critical' | 'ask' | 'tele' | 'new' | 'stale' };

/** "Resultado do pedido · 2 de 3 exames" (e "· 1 fora da faixa", quando há). */
export function orderResultTag(o: OrderResult | null): QueueTag {
  const done = o?.done ?? 0;
  const total = o?.total ?? 0;
  const out = o?.abnormal ?? 0;
  return {
    key: 'order',
    label: `Resultado do pedido · ${done === total ? `${total} ${total === 1 ? 'exame' : 'exames'}` : `${done} de ${total} exames`}${out > 0 ? ` · ${out} fora da faixa` : ''}`,
    tone: out > 0 ? 'alert' : 'new',
  };
}

/** Etiquetas clínicas da linha, do mais forte para o mais fraco. */
export function queueTags(r: QueueRow): QueueTag[] {
  const tags: QueueTag[] = [];
  if (r.tele) {
    if (r.teleToday) tags.push({ key: 'tele', label: r.tele.consentAt ? `Consulta hoje ${hm(r.tele.dueDate)}` : `Consulta hoje ${hm(r.tele.dueDate)} · aceite pendente`, tone: 'tele' });
    else tags.push({ key: 'tele', label: `Consulta ${dm(r.tele.dueDate)}`, tone: 'tele' });
  }
  if (r.hasAlert) tags.push({ key: 'alert', label: r.critical ? 'Fora da faixa · alta' : 'Fora da faixa', tone: r.critical ? 'critical' : 'alert' });
  if (r.hasOrderResult) tags.push(orderResultTag(r.orderResult));
  if (r.hasQuestions) tags.push({ key: 'ask', label: r.openQuestions === 1 ? '1 dúvida' : `${r.openQuestions} dúvidas`, tone: 'ask' });
  if (r.isNew) tags.push({ key: 'new', label: 'Exame novo', tone: 'new' });
  if (r.isStale) tags.push({ key: 'stale', label: (r.examsCount ?? 0) === 0 ? 'Sem exames compartilhados' : 'Exames há mais de 1 ano', tone: 'stale' });
  return tags;
}

export type QueueSecondaryAction = { kind: 'answer'; label: string } | { kind: 'order'; label: string } | { kind: 'enter'; label: string };

/** Segundo botão da linha (o primeiro é sempre "Abrir ficha"). Quem só tem a consulta
 *  (paciente fora da carteira) não tem ficha para abrir: o botão único é o de entrar. */
export function queueSecondaryAction(r: QueueRow): QueueSecondaryAction | null {
  const enter = r.tele && r.teleToday ? ({ kind: 'enter', label: 'Entrar na consulta' } as const) : null;
  if (!r.src) return enter;
  if (r.hasQuestions) return { kind: 'answer', label: r.openQuestions > 1 ? `Responder (${r.openQuestions})` : 'Responder' };
  if (r.hasOrderResult) return { kind: 'order', label: 'Ver pedido' };
  return enter;
}
