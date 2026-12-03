/**
 * trainer-summary.ts — fatos DETERMINÍSTICOS da rotina dos últimos 30 dias (plano de evolução
 * 03/12/26 — "Resumo do mês para meu personal/nutri").
 *
 * Lógica PURA (sem DB, sem IA): a rota `routes/trainer.routes.ts` faz as queries com `select`
 * explícito e entrega as linhas cruas; daqui sai o payload que o app usa na prévia.
 *
 * PRIVACIDADE (inegociável): exame só entra por OPT-IN. Aqui NÃO nasce texto pronto — o payload
 * traz a lista de marcadores DISPONÍVEIS (nome, valor, data) para a pessoa marcar na tela, e o
 * texto final é montado NO CELULAR só com o que ela marcou. Fora de `markers` não existe valor de
 * exame neste módulo. Só marcadores da lista permitida (`TRAINER_MARKERS`) são oferecidos: nunca
 * o prontuário inteiro.
 *
 * O `coach-context.ts` (Treinador de Rotina do chat) reaproveita os mesmos helpers da rotina
 * (check-in, semana, peso, sono, dor) — uma fonte só para os números.
 */
import { canonicalName } from '../utils/normalize';

// ───────────────────────── Rotina: linhas de medição ─────────────────────────

/** Health Connect grava com `note: 'Health Connect'` (activity-sync); check-in grava em `meta`. */
export const HEALTH_CONNECT_NOTE = 'Health Connect';
export const CHECKIN_SOURCE = 'checkin';

/** Uma linha de `measurements` já projetada (type/value/measuredAt/note/meta). */
export interface RoutineRow {
  value: number;
  measuredAt: Date;
  note?: string | null;
  meta?: unknown;
}

export type PainSignal = 'muscular' | 'articular' | 'nenhuma';

/** O que o check-in de treino guardou em `meta` (contrato em docs/design/2026-12-03-evolucao-contratos.md). */
export interface CheckinMeta {
  kind: string;
  effort: string | null;
  pain: PainSignal | null;
  sleep: 'bom' | 'ruim' | null;
}

const PAIN_VALUES: readonly PainSignal[] = ['muscular', 'articular', 'nenhuma'];

function strOf(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim().toLowerCase() : null;
}

/**
 * Lê o `meta` de um check-in sem confiar no formato (Jsonb → objeto solto, campo faltando, valor
 * antigo). Devolve `null` quando a linha NÃO é check-in — nunca lança.
 */
export function checkinMeta(meta: unknown): CheckinMeta | null {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  const m = meta as Record<string, unknown>;
  if (strOf(m.source) !== CHECKIN_SOURCE) return null;
  const kind = strOf(m.kind);
  if (!kind) return null;
  const signals = m.signals && typeof m.signals === 'object' && !Array.isArray(m.signals) ? (m.signals as Record<string, unknown>) : {};
  const painRaw = strOf(signals.pain);
  const sleepRaw = strOf(signals.sleep);
  return {
    kind,
    effort: strOf(m.effort),
    pain: painRaw && (PAIN_VALUES as readonly string[]).includes(painRaw) ? (painRaw as PainSignal) : null,
    sleep: sleepRaw === 'bom' || sleepRaw === 'ruim' ? sleepRaw : null,
  };
}

/** Número em pt-BR com casas FIXAS: 79.4 → "79,4"; 80 → "80,0" (peso sempre com 1 casa). */
export function brNum(v: number, decimals = 1): string {
  return (Number.isFinite(v) ? v : 0).toFixed(decimals).replace('.', ',');
}

/** Número em pt-BR sem zeros à direita: 22.5 → "22,5"; 40 → "40". */
export function brNumTrim(v: number, decimals = 1): string {
  return brNum(v, decimals).replace(/,(\d*?)0+$/, ',$1').replace(/,$/, '');
}

/** "405" min → "6h45"; menos de 1h → "45min". */
export function brDuration(min: number): string {
  const total = Math.max(0, Math.round(min));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h ? `${h}h${String(m).padStart(2, '0')}` : `${m}min`;
}

/** Data dd/mm/aaaa em pt-BR (dia LOCAL da medição — as linhas vem ao meio-dia, imune a fuso). */
export function brDate(d: Date): string {
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

/** Chave do dia local (YYYY-MM-DD). */
export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Segunda da semana da data até o domingo dela (23:59:59.999) — a semana do check-in é seg→dom. */
export function weekRange(now: Date): { start: Date; end: Date } {
  const dow = now.getDay(); // 0=domingo
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((dow + 6) % 7));
  const end = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6, 23, 59, 59, 999);
  return { start: monday, end };
}

const inRange = (d: Date, from: Date, to: Date) => d.getTime() >= from.getTime() && d.getTime() <= to.getTime();

// ───────────────────────── Treinos ─────────────────────────

export interface WorkoutDay {
  day: string;
  date: Date;
  /** Treinos neste dia (check-ins contam um a um; dia só com relógio = 1). */
  count: number;
  minutes: number;
  /** Tipo/esforço do ÚLTIMO check-in do dia (resumo do dia); a lista completa fica em `checkins`. */
  kind: string | null;
  effort: string | null;
  /** Um por check-in — é daqui que saem as contagens por tipo e por esforço. */
  checkins: { kind: string; effort: string | null }[];
  /** Dores relatadas nos check-ins do dia (sem repetir null): um dia com dor em qualquer treino conta. */
  pains: PainSignal[];
  source: 'checkin' | 'health-connect';
}

/**
 * Treinos do período, um registro por dia. Dia com check-in vale o que a pessoa disse (1 check-in
 * = 1 treino, com tipo e esforço dela); dia só com o relógio (Health Connect) vale 1 treino com os
 * minutos somados do dia. Assim o mesmo treino registrado no check-in E no relógio não conta duas
 * vezes. Valores inválidos (minutos ≤ 0) são ignorados.
 */
export function workoutDays(rows: RoutineRow[], from: Date, to: Date): WorkoutDay[] {
  const byDay = new Map<string, WorkoutDay>();
  const dayOf = (d: Date): WorkoutDay => {
    const key = dayKey(d);
    let w = byDay.get(key);
    if (!w) {
      w = { day: key, date: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12), count: 0, minutes: 0, kind: null, effort: null, checkins: [], pains: [], source: 'health-connect' };
      byDay.set(key, w);
    }
    return w;
  };
  // Linhas válidas, em ordem crescente: "último check-in do dia" é o mais tardio, não depende da
  // ordem em que o banco devolve.
  const valid = rows
    .map((row) => ({ row, at: row.measuredAt instanceof Date ? row.measuredAt : new Date(row.measuredAt), ci: checkinMeta(row.meta) }))
    .filter((r) => Number.isFinite(r.at.getTime()) && inRange(r.at, from, to) && Number.isFinite(r.row.value) && r.row.value > 0);
  valid.sort((a, b) => a.at.getTime() - b.at.getTime());
  // 1ª passada — check-ins: 1 check-in = 1 treino, com tipo/esforço/dor do último do dia.
  for (const { row, at, ci } of valid) {
    if (!ci) continue;
    const w = dayOf(at);
    w.count += 1;
    w.minutes += Math.round(row.value);
    w.checkins.push({ kind: ci.kind, effort: ci.effort });
    if (ci.pain && ci.pain !== 'nenhuma') w.pains.push(ci.pain);
    w.kind = ci.kind;
    w.effort = ci.effort;
    w.source = 'checkin';
  }
  // 2ª passada — relógio (Health Connect): só nos dias SEM check-in, para o mesmo treino não
  // contar duas vezes; vale 1 treino com os minutos somados do dia.
  for (const { row, at, ci } of valid) {
    if (ci) continue;
    if (byDay.get(dayKey(at))?.source === 'checkin') continue; // o dia já tem a palavra da pessoa
    const w = dayOf(at);
    w.count = 1;
    w.minutes += Math.round(row.value);
  }
  return [...byDay.values()].filter((w) => w.count > 0).sort((a, b) => a.date.getTime() - b.date.getTime());
}

export interface WorkoutTotals {
  count: number;
  byKind: Record<string, number>;
  byEffort: Record<string, number>;
  minutes: number;
}

/** Tipo de um dia de treino: o do check-in, ou 'atividade' quando só o relógio registrou. */
export const KIND_WATCH_ONLY = 'atividade';

export function aggregateWorkouts(days: WorkoutDay[]): WorkoutTotals {
  const byKind: Record<string, number> = {};
  const byEffort: Record<string, number> = {};
  let minutes = 0;
  for (const w of days) {
    minutes += w.minutes;
    if (w.source === 'checkin') {
      // Um check-in, um voto: dois treinos no mesmo dia com esforços diferentes contam cada um no seu.
      for (const c of w.checkins) {
        byKind[c.kind] = (byKind[c.kind] ?? 0) + 1;
        if (c.effort) byEffort[c.effort] = (byEffort[c.effort] ?? 0) + 1;
      }
    } else {
      byKind[KIND_WATCH_ONLY] = (byKind[KIND_WATCH_ONLY] ?? 0) + 1;
    }
  }
  return { count: days.reduce((s, w) => s + w.count, 0), byKind, byEffort, minutes };
}

/** Dias de treino com dor articular / muscular relatada em qualquer check-in do dia (cada dia conta uma vez). */
export function painDays(days: WorkoutDay[]): { joint: number; muscular: number } {
  let joint = 0;
  let muscular = 0;
  for (const w of days) {
    if (w.pains.includes('articular')) joint += 1;
    if (w.pains.includes('muscular')) muscular += 1;
  }
  return { joint, muscular };
}

// ───────────────────────── Peso ─────────────────────────

export interface WeightPoint {
  value: number;
  measuredAt: Date;
}

export type WeightTrend4w = 'up' | 'down' | 'stable';

export interface WeightTrend {
  first?: { kg: number; date: string };
  last?: { kg: number; date: string };
  deltaKg?: number;
  /** Só com 2+ pontos: 'stable' quando a variação fica abaixo de 1% do peso (ruído de água/comida). */
  trend4w?: WeightTrend4w;
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

/**
 * Tendência suave do peso na janela (4 semanas): "último" = média dos últimos 7 dias; "primeiro" =
 * média dos até 7 primeiros dias COM registro anteriores a essa última semana. Menos ruído do que
 * comparar um dia só com outro. Sem dados na semana final, cai no último registro; sem dados
 * anteriores, cai no primeiro registro. Peso é fato: aqui não existe "bom" nem "ruim".
 */
export function weightTrend(rows: WeightPoint[], now: Date, windowDays = 28): WeightTrend {
  const from = new Date(now.getTime() - windowDays * 86_400_000);
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const pts = rows
    .map((r) => ({ value: r.value, at: r.measuredAt instanceof Date ? r.measuredAt : new Date(r.measuredAt) }))
    .filter((p) => Number.isFinite(p.at.getTime()) && Number.isFinite(p.value) && p.value > 0 && inRange(p.at, from, now))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  if (!pts.length) return {};

  // Média POR DIA (quem sobe na balança 3x num dia não pesa 3x mais).
  const daily = new Map<string, { at: Date; sum: number; n: number }>();
  for (const p of pts) {
    const k = dayKey(p.at);
    const cur = daily.get(k);
    if (cur) { cur.sum += p.value; cur.n += 1; } else daily.set(k, { at: p.at, sum: p.value, n: 1 });
  }
  const days = [...daily.values()].map((d) => ({ at: d.at, kg: d.sum / d.n })).sort((a, b) => a.at.getTime() - b.at.getTime());

  // "Último" = média da última semana (menos ruído de água/comida de um dia só); sem registro na
  // última semana, o registro mais recente da janela. "Primeiro" = média de até 7 primeiros dias
  // ANTES da última semana; se tudo está dentro da última semana, o 1º registro.
  const lastDays = days.filter((d) => d.at.getTime() >= weekAgo.getTime());
  const olderDays = days.filter((d) => d.at.getTime() < weekAgo.getTime());
  const bucket = (ds: typeof days) => ({ kg: round1(mean(ds.map((d) => d.kg))), date: brDate(ds[ds.length - 1].at) });
  if (days.length === 1) return { last: bucket(days) }; // um registro só: mostra o peso, sem variação
  const withDelta = (first: { kg: number; date: string }, last: { kg: number; date: string }): WeightTrend => {
    const deltaKg = round1(last.kg - first.kg);
    const trend4w: WeightTrend4w = Math.abs(deltaKg) < Math.max(0.5, first.kg * 0.01) ? 'stable' : deltaKg > 0 ? 'up' : 'down';
    return { first, last, deltaKg, trend4w };
  };
  if (!olderDays.length) {
    // Um registro só → só o peso; vários na mesma semana → 1º × último registro.
    return days.length > 1 ? withDelta(bucket([days[0]]), bucket([days[days.length - 1]])) : { last: bucket([days[0]]) };
  }
  const last = lastDays.length ? bucket(lastDays) : bucket([days[days.length - 1]]);
  return withDelta(bucket(olderDays.slice(0, 7)), last);
}

// ───────────────────────── Sono ─────────────────────────

/** Média por noite dos dias com registro (várias linhas no mesmo dia viram uma média do dia). */
export function sleepAverage(rows: RoutineRow[], from: Date, to: Date): { avgMin: number; nights: number } | null {
  const daily = new Map<string, { sum: number; n: number }>();
  for (const row of rows) {
    const at = row.measuredAt instanceof Date ? row.measuredAt : new Date(row.measuredAt);
    if (!Number.isFinite(at.getTime()) || !Number.isFinite(row.value) || row.value <= 0 || !inRange(at, from, to)) continue;
    const k = dayKey(at);
    const cur = daily.get(k);
    if (cur) { cur.sum += row.value; cur.n += 1; } else daily.set(k, { sum: row.value, n: 1 });
  }
  const nights = [...daily.values()].map((d) => d.sum / d.n);
  if (!nights.length) return null;
  return { avgMin: Math.round(mean(nights)), nights: nights.length };
}

// ───────────────────────── Exames (lista permitida, opt-in) ─────────────────────────

/** Marcadores que a pessoa PODE oferecer ao personal/nutri — nunca o prontuário inteiro. */
export const TRAINER_MARKERS: readonly { key: string; label: string }[] = [
  { key: 'CREATINO_QUINASE', label: 'CK (creatino quinase)' },
  { key: 'FERRITINA', label: 'Ferritina' },
  { key: 'HEMOGLOBINA', label: 'Hemoglobina' },
  { key: 'HEMATOCRITO', label: 'Hematócrito' },
  { key: 'VITAMINA_D', label: 'Vitamina D' },
  { key: 'VITAMINA_B12', label: 'Vitamina B12' },
  { key: 'TSH', label: 'TSH' },
  { key: 'GLICEMIA', label: 'Glicose de jejum' },
  { key: 'HEMOGLOBINA_GLICADA', label: 'Hemoglobina glicada' },
  { key: 'INSULINA', label: 'Insulina de jejum' },
  { key: 'LDL', label: 'LDL' },
  { key: 'HDL', label: 'HDL' },
  { key: 'TRIGLICERIDES', label: 'Triglicerídeos' },
  { key: 'TGO', label: 'TGO' },
  { key: 'TGP', label: 'TGP' },
  { key: 'CREATININA', label: 'Creatinina' },
  { key: 'ACIDO_URICO', label: 'Ácido úrico' },
  { key: 'PCR', label: 'Proteína C reativa' },
  { key: 'TESTOSTERONA_TOTAL', label: 'Testosterona total' },
];
const MARKER_KEYS = new Set(TRAINER_MARKERS.map((m) => m.key));
const MARKER_LABEL = new Map(TRAINER_MARKERS.map((m) => [m.key, m.label]));

/** Exame mais antigo que isto não é "recente" para um resumo de rotina. */
export const MARKER_MAX_AGE_DAYS = 365;

/** Item de exame já projetado pela rota (só o que o resumo precisa). */
export interface MarkerItemInput {
  name: string;
  nameCanonical: string;
  valueNumeric: number | null;
  valueText: string | null;
  unit: string | null;
  flag: string;
  isAbnormal: boolean;
  performedAt: Date | null;
  /** Status do exame de onde veio. Só 'EXTRACTED' entra (REJECTED = CPF divergente, nunca aggregate). */
  examStatus: string;
}

export interface TrainerMarker {
  key: string;
  label: string;
  last: { value: number | string | null; valueText: string | null; unit: string | null; date: string };
  inRange: boolean;
  /** Flag do laudo: NORMAL | HIGH | LOW | ABNORMAL | CRITICAL | UNKNOWN (sem faixa de referência). */
  flag: string;
}

/** Chave permitida deste item, ou null se não estiver na lista (também aceita chave gravada sem canonicalizar). */
export function markerKey(item: Pick<MarkerItemInput, 'name' | 'nameCanonical'>): string | null {
  for (const raw of [item.nameCanonical, item.name]) {
    if (!raw) continue;
    if (MARKER_KEYS.has(raw)) return raw;
    const canon = canonicalName(raw);
    if (MARKER_KEYS.has(canon)) return canon;
  }
  return null;
}

/**
 * Último valor de cada marcador permitido. `items` deve vir do mais recente para o mais antigo
 * (a rota ordena por data do exame) — o 1º de cada chave é o mais recente.
 */
export function pickMarkers(items: MarkerItemInput[], now: Date): TrainerMarker[] {
  const out: TrainerMarker[] = [];
  const seen = new Set<string>();
  const minAt = now.getTime() - MARKER_MAX_AGE_DAYS * 86_400_000;
  for (const it of items) {
    if (it.examStatus !== 'EXTRACTED') continue;
    if (!it.performedAt || !(it.performedAt instanceof Date) || it.performedAt.getTime() < minAt || it.performedAt.getTime() > now.getTime()) continue;
    const key = markerKey(it);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      label: MARKER_LABEL.get(key) ?? key,
      last: { value: it.valueNumeric, valueText: it.valueText, unit: it.unit, date: brDate(it.performedAt) },
      inRange: it.flag === 'NORMAL' && !it.isAbnormal,
      flag: it.flag,
    });
  }
  return out;
}

// ───────────────────────── Resumo de 30 dias ─────────────────────────

export interface TrainerSummaryInputs {
  now: Date;
  /** Meta de treinos por semana (2–5) ou null = não acompanha treino. */
  goal: number | null;
  exercise: RoutineRow[];
  weights: WeightPoint[];
  sleeps: RoutineRow[];
  bodyComposition: {
    measuredAt: Date;
    weightKg: number | null;
    bodyFatPct: number | null;
    fatMassKg: number | null;
    skeletalMuscleKg: number | null;
  } | null;
  diary: { date: Date; energy: number | null }[];
  markerItems: MarkerItemInput[];
}

export interface TrainerSummary {
  /** Janela em dias (30). */
  days: number;
  /** Período, em dd/mm/aaaa. */
  from: string;
  to: string;
  goal: number | null;
  /** Treinos na semana atual (segunda até hoje). */
  weekDone: number;
  workouts: WorkoutTotals;
  weight: WeightTrend;
  /** Avaliação mais recente do período (só se tiver ao menos peso ou músculo/gordura). */
  bodyComposition?: { date: string; weightKg: number | null; skeletalMuscleKg: number | null; bodyFatPct: number | null; fatMassKg: number | null };
  sleepAvgMin?: number;
  sleepNights?: number;
  diary: { days: number; jointPainDays: number; lowEnergyDays: number; musclePainDays: number };
  /** Lista OPT-IN de exames disponíveis (nome, valor, data). O texto final nasce no cliente. */
  markers: TrainerMarker[];
}

export const TRAINER_SUMMARY_DAYS = 30;

/** Energia 1–5 do Diário: 1 e 2 contam como "energia baixa". */
export const LOW_ENERGY_MAX = 2;

/**
 * Monta o resumo a partir das linhas cruas. Determinístico: mesma entrada → mesmo payload
 * (exceto `now`, injetável). Nunca lança — linha inválida é ignorada.
 */
export function buildTrainerSummary(inputs: TrainerSummaryInputs): TrainerSummary {
  const now = inputs.now;
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (TRAINER_SUMMARY_DAYS - 1));
  const rows = Array.isArray(inputs.exercise) ? inputs.exercise : [];
  const days = workoutDays(rows, from, to);
  const workouts = aggregateWorkouts(days);
  const pain = painDays(days);
  const week = weekRange(now);
  const weekDone = days.filter((d) => inRange(d.date, week.start, week.end)).reduce((s, d) => s + d.count, 0);
  const sleep = sleepAverage(Array.isArray(inputs.sleeps) ? inputs.sleeps : [], from, to);
  const weight = weightTrend(Array.isArray(inputs.weights) ? inputs.weights : [], now);

  const diaryRows = (Array.isArray(inputs.diary) ? inputs.diary : []).filter((d) => d && d.date instanceof Date && inRange(d.date, from, to));
  const bc = inputs.bodyComposition && inputs.bodyComposition.measuredAt instanceof Date && inRange(inputs.bodyComposition.measuredAt, from, to)
    ? inputs.bodyComposition
    : null;
  const hasBody = !!bc && [bc.weightKg, bc.bodyFatPct, bc.fatMassKg, bc.skeletalMuscleKg].some((v) => v != null && Number.isFinite(v));

  return {
    days: TRAINER_SUMMARY_DAYS,
    from: brDate(from),
    to: brDate(now),
    goal: inputs.goal != null && inputs.goal >= 2 && inputs.goal <= 5 ? inputs.goal : null,
    weekDone,
    workouts,
    weight,
    ...(hasBody && bc
      ? {
          bodyComposition: {
            date: brDate(bc.measuredAt),
            weightKg: bc.weightKg ?? null,
            skeletalMuscleKg: bc.skeletalMuscleKg ?? null,
            bodyFatPct: bc.bodyFatPct ?? null,
            fatMassKg: bc.fatMassKg ?? null,
          },
        }
      : {}),
    ...(sleep ? { sleepAvgMin: sleep.avgMin, sleepNights: sleep.nights } : {}),
    diary: {
      days: diaryRows.length,
      jointPainDays: pain.joint,
      musclePainDays: pain.muscular,
      lowEnergyDays: diaryRows.filter((d) => d.energy != null && d.energy <= LOW_ENERGY_MAX).length,
    },
    markers: pickMarkers(Array.isArray(inputs.markerItems) ? inputs.markerItems : [], now),
  };
}

/** Sem NENHUM treino e NENHUM peso no período → a tela mostra o vazio honesto. */
export function isRoutineEmpty(summary: Pick<TrainerSummary, 'workouts' | 'weight'>): boolean {
  return summary.workouts.count === 0 && !summary.weight.last;
}
