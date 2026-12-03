// Semana de treino (plano de evolução 03/12/26, frente FIT) — lógica PURA + carregador.
// O check-in de treino é AUTORRELATO: o app só guarda e resume. Nunca libera ou proíbe treino,
// nunca prescreve carga/séries/dieta. Descanso faz parte: nada aqui zera sequência por pausa.
//
// Contrato (docs/design/2026-12-03-evolucao-contratos.md §1):
//   Measurement { type: 'EXERCISE_MINUTES', value: minutes, unit: 'min', measuredAt,
//                 meta: { kind, effort, signals, source: 'checkin' } }
//   GET /api/workout/week → WorkoutWeek
// Semana = segunda a domingo no fuso de São Paulo. Conta como treino o dia com check-in OU com
// exercício do Health Connect (note='Health Connect') somando ≥ 15 min. `streakWeeks` = semanas
// seguidas em que bateu a meta; a semana em pausa (e a semana em andamento) não contam como quebra.
import { prisma } from '../prisma';
import { brDayKey, brToday } from './daily-log-utils';

/** Dia civil no fuso de São Paulo (mesma convenção do Diário) — reexportado p/ rotas e job. */
export { brDayKey, brToday };

export const WORKOUT_KINDS = ['forca', 'cardio', 'esporte', 'caminhada'] as const;
export type WorkoutKind = (typeof WORKOUT_KINDS)[number];
export const WORKOUT_EFFORTS = ['leve', 'moderado', 'pesado', 'limite'] as const;
export type WorkoutEffort = (typeof WORKOUT_EFFORTS)[number];
export const SLEEP_SIGNALS = ['bom', 'ruim'] as const;
export const PAIN_SIGNALS = ['muscular', 'articular', 'nenhuma'] as const;

/** Rótulos pt-BR (o app mostra; o servidor guarda a chave). */
export const WORKOUT_KIND_LABEL: Record<WorkoutKind, string> = { forca: 'Força', cardio: 'Cardio', esporte: 'Esporte/Luta', caminhada: 'Caminhada' };
export const WORKOUT_EFFORT_LABEL: Record<WorkoutEffort, string> = { leve: 'leve', moderado: 'moderado', pesado: 'pesado', limite: 'no limite' };
/** Tipo do dia que só tem exercício do Health Connect (sem check-in). */
export const HC_KIND = 'health_connect';

export const WORKOUT_MIN_MINUTES = 5;
export const WORKOUT_MAX_MINUTES = 600;
export const WORKOUT_MAX_BACK_DAYS = 60;
/** Minutos de exercício (Health Connect ou medição avulsa) para o dia contar como treino. */
export const HC_WORKOUT_MIN_MINUTES = 15;
/** Teto do histórico consultado para a sequência de semanas. */
export const STREAK_MAX_WEEKS = 52;
export const CHECKIN_SOURCE = 'checkin';
export const HC_NOTE = 'Health Connect';
export const WORKOUT_GOALS = [2, 3, 4, 5] as const;

const DAY_MS = 86_400_000;
const KIND_SET = new Set<string>(WORKOUT_KINDS);
const EFFORT_SET = new Set<string>(WORKOUT_EFFORTS);
const SLEEP_SET = new Set<string>(SLEEP_SIGNALS);
const PAIN_SET = new Set<string>(PAIN_SIGNALS);

export interface WorkoutSignals { sleep?: 'bom' | 'ruim'; pain?: 'muscular' | 'articular' | 'nenhuma' }
export interface WorkoutDay { date: string; kind: string; effort: string | null; minutes: number; id: string; /** Só em check-in com sinais preenchidos. */ signals?: WorkoutSignals }
export interface WorkoutWeek {
  goal: number | null;
  /** Treinos na semana atual (segunda a domingo). */
  done: number;
  pausedUntil: string | null;
  /** true enquanto `pausedUntil` está no futuro. */
  paused: boolean;
  /** Dias com treino nesta semana (só os que têm treino, em ordem). */
  days: WorkoutDay[];
  /** Semanas seguidas em que bateu a meta (semana em pausa/em andamento não quebram). */
  streakWeeks: number;
  lastWorkoutAt: string | null;
  /** Segunda da semana corrente (YYYY-MM-DD, São Paulo) — para o app alinhar as 7 bolinhas. */
  weekStart: string;
  today: string;
}
/** Linha de Measurement já projetada (select explícito no carregador). */
export interface WorkoutRow { id: string; value: number; measuredAt: Date; meta: unknown; note?: string | null }

/** Meio-dia UTC da data civil — imune a fuso na ordenação por dia. */
export const noonUtc = (dayKey: string): Date => new Date(`${dayKey}T12:00:00Z`);
const keyOfUtc = (d: Date): string => d.toISOString().slice(0, 10);
/** Soma/subtrai dias civis a uma chave YYYY-MM-DD. */
export const addDays = (dayKey: string, n: number): string => keyOfUtc(new Date(noonUtc(dayKey).getTime() + n * DAY_MS));
/** Segunda-feira da semana da data (civil; Monday=0). */
export function weekStartOf(dayKey: string): string {
  const d = noonUtc(dayKey);
  const dow = (d.getUTCDay() + 6) % 7;
  return keyOfUtc(new Date(d.getTime() - dow * DAY_MS));
}
/** Dias civis entre duas datas (positivo quando b é depois de a), no fuso de São Paulo. */
export const dayDiffSp = (a: Date, b: Date): number => Math.round((noonUtc(brDayKey(b)).getTime() - noonUtc(brDayKey(a)).getTime()) / DAY_MS);

/** Data YYYY-MM-DD válida (round-trip) → true. */
export function isDayKey(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const d = noonUtc(raw);
  return !Number.isNaN(d.getTime()) && keyOfUtc(d) === raw;
}

/** `meta` de check-in bem formado (kind/effort validados); qualquer outra coisa → null. */
export function checkinMeta(meta: unknown): { kind: WorkoutKind; effort: WorkoutEffort | null; signals?: WorkoutSignals } | null {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  const o = meta as Record<string, unknown>;
  if (o.source !== CHECKIN_SOURCE || typeof o.kind !== 'string' || !KIND_SET.has(o.kind)) return null;
  const effort = typeof o.effort === 'string' && EFFORT_SET.has(o.effort) ? (o.effort as WorkoutEffort) : null;
  const s = o.signals;
  const sleep = s && typeof s === 'object' && typeof (s as Record<string, unknown>).sleep === 'string' && SLEEP_SET.has((s as Record<string, unknown>).sleep as string)
    ? ((s as Record<string, unknown>).sleep as 'bom' | 'ruim') : undefined;
  const pain = s && typeof s === 'object' && typeof (s as Record<string, unknown>).pain === 'string' && PAIN_SET.has((s as Record<string, unknown>).pain as string)
    ? ((s as Record<string, unknown>).pain as 'muscular' | 'articular' | 'nenhuma') : undefined;
  return { kind: o.kind as WorkoutKind, effort, ...(sleep || pain ? { signals: { ...(sleep ? { sleep } : {}), ...(pain ? { pain } : {}) } } : {}) };
}
export const isCheckinRow = (row: { meta: unknown }): boolean => checkinMeta(row.meta) !== null;

/** Meta válida (2–5) ou null. */
export const validGoal = (g: number | null | undefined): number | null =>
  typeof g === 'number' && Number.isInteger(g) && (WORKOUT_GOALS as readonly number[]).includes(g) ? g : null;

/**
 * Agrupa as linhas por dia (São Paulo) e decide quais dias contam como treino. Check-in vence
 * (tem tipo e esforço); sem check-in no dia, exercício do Health Connect/medição avulsa soma os
 * minutos e conta a partir de HC_WORKOUT_MIN_MINUTES. Puro.
 */
export function groupWorkoutDays(rows: readonly WorkoutRow[]): Map<string, WorkoutDay> {
  const byDay = new Map<string, WorkoutDay>();
  const minutesOther = new Map<string, { sum: number; id: string }>();
  const sorted = [...rows].sort((a, b) => a.measuredAt.getTime() - b.measuredAt.getTime());
  for (const r of sorted) {
    if (!(r.value > 0)) continue;
    const date = brDayKey(r.measuredAt);
    const ci = checkinMeta(r.meta);
    if (ci) { byDay.set(date, { date, kind: ci.kind, effort: ci.effort, minutes: Math.round(r.value), id: r.id, ...(ci.signals ? { signals: ci.signals } : {}) }); continue; }
    if (byDay.has(date)) continue; // o check-in do dia já descreve o treino
    const acc = minutesOther.get(date) ?? { sum: 0, id: r.id };
    acc.sum += r.value;
    minutesOther.set(date, acc);
  }
  for (const [date, acc] of minutesOther) {
    if (!byDay.has(date) && acc.sum >= HC_WORKOUT_MIN_MINUTES) byDay.set(date, { date, kind: HC_KIND, effort: null, minutes: Math.round(acc.sum), id: acc.id });
  }
  return byDay;
}

const workoutsInWeek = (byDay: Map<string, WorkoutDay>, weekStart: string): number => {
  let n = 0;
  for (let i = 0; i < 7; i++) if (byDay.has(addDays(weekStart, i))) n++;
  return n;
};

/** Semanas seguidas com a meta batida. Puro. */
export function countStreakWeeks(byDay: Map<string, WorkoutDay>, opts: { goal: number | null; pausedUntil: Date | null; today: string }): number {
  const goal = validGoal(opts.goal);
  if (goal == null) return 0;
  const current = weekStartOf(opts.today);
  // Semana de pausa: "até próxima segunda" grava pausedUntil na segunda 00:00 → a semana pausada é
  // a do dia anterior. Pausa no meio da semana → a própria semana do pausedUntil.
  const pausedWeek = opts.pausedUntil ? weekStartOf(addDays(brDayKey(opts.pausedUntil), -1)) : null;
  let streak = 0;
  let cursor = current;
  for (let i = 0; i < STREAK_MAX_WEEKS; i++) {
    if (cursor === pausedWeek) { cursor = addDays(cursor, -7); continue; } // pausa não conta nem quebra
    const hit = workoutsInWeek(byDay, cursor) >= goal;
    if (hit) streak++;
    else if (cursor === current) { /* semana em andamento: ainda pode bater — não quebra */ }
    else break;
    cursor = addDays(cursor, -7);
  }
  return streak;
}

/** Resumo da semana de uma lista de linhas EXERCISE_MINUTES. Puro. */
export function summarizeWeek(rows: readonly WorkoutRow[], opts: { goal: number | null; pausedUntil: Date | null; now?: Date }): WorkoutWeek {
  const now = opts.now ?? new Date();
  const today = brDayKey(now);
  const weekStart = weekStartOf(today);
  const byDay = groupWorkoutDays(rows);
  const days = [...byDay.values()].filter((d) => d.date >= weekStart && d.date <= today).sort((a, b) => a.date.localeCompare(b.date));
  const lastKey = [...byDay.keys()].filter((k) => k <= today).sort().pop() ?? null;
  return {
    goal: validGoal(opts.goal),
    done: days.length,
    pausedUntil: opts.pausedUntil instanceof Date && !Number.isNaN(opts.pausedUntil.getTime()) ? opts.pausedUntil.toISOString() : null,
    paused: opts.pausedUntil instanceof Date && opts.pausedUntil.getTime() > now.getTime(),
    days,
    streakWeeks: countStreakWeeks(byDay, { goal: opts.goal, pausedUntil: opts.pausedUntil, today }),
    lastWorkoutAt: lastKey ? noonUtc(lastKey).toISOString() : null,
    weekStart,
    today,
  };
}

// ───────────────────────────────── Carregadores (DB) ─────────────────────────────────

/** true quando o erro é "tabela/coluna ainda não existe em produção" (drift gate). */
export function isMissingSchema(e: unknown): boolean {
  const code = (e as { code?: string } | null)?.code;
  return code === 'P2021' || code === 'P2022';
}

/** Meta e pausa da conta (tabela user_ui_prefs é NOVA: ausente em produção → não acompanha). */
export async function loadWorkoutPrefs(userId: string): Promise<{ goal: number | null; pausedUntil: Date | null }> {
  try {
    const row = await prisma.userUiPreference.findUnique({ where: { userId }, select: { workoutGoal: true, workoutPausedUntil: true } });
    return { goal: validGoal(row?.workoutGoal), pausedUntil: row?.workoutPausedUntil ?? null };
  } catch (e) {
    if (!isMissingSchema(e)) throw e;
    return { goal: null, pausedUntil: null };
  }
}

const ROW_WHERE = (where: Record<string, unknown>) => ({ type: 'EXERCISE_MINUTES', ...where });
const ROW_ORDER = { measuredAt: 'asc' } as const;

/** Linhas EXERCISE_MINUTES desde `since` (coluna `meta` é nova: sem ela no banco, segue sem check-in). */
export async function loadWorkoutRows(where: Record<string, unknown>, since: Date): Promise<WorkoutRow[]> {
  try {
    return await prisma.measurement.findMany({ where: ROW_WHERE({ ...where, measuredAt: { gte: since } }), select: { id: true, value: true, measuredAt: true, meta: true, note: true }, orderBy: ROW_ORDER });
  } catch (e) {
    if (!isMissingSchema(e)) throw e;
    const rows = await prisma.measurement.findMany({ where: ROW_WHERE({ ...where, measuredAt: { gte: since } }), select: { id: true, value: true, measuredAt: true, note: true }, orderBy: ROW_ORDER });
    return rows.map((r) => ({ ...r, meta: null }));
  }
}

/** Início (segunda) da janela de histórico consultada: a semana corrente + STREAK_MAX_WEEKS−1 anteriores. */
export function historyStart(today: string): string {
  return addDays(weekStartOf(today), -7 * (STREAK_MAX_WEEKS - 1));
}

/** Semana de um paciente (linhas desde o início da janela de histórico). */
export async function loadWorkoutWeek(patientId: string, opts: { goal: number | null; pausedUntil: Date | null; now?: Date }): Promise<WorkoutWeek> {
  const now = opts.now ?? new Date();
  const rows = await loadWorkoutRows({ patientId }, noonUtc(historyStart(brDayKey(now))));
  return summarizeWeek(rows, { goal: opts.goal, pausedUntil: opts.pausedUntil, now });
}
