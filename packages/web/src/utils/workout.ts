// Check-in de treino (plano de evolução 03/12/26, frente FIT) — lado do app.
// Fonte: /api/workout (contrato em docs/design/2026-12-03-evolucao-contratos.md). Meta e pausa NÃO
// passam por aqui: vêm de utils/homePrefs (PATCH /preferences/home com workoutGoal/workoutPausedUntil).
// Tudo falha em SILÊNCIO: sem rede o cartão mostra o último estado conhecido e nunca derruba a tela.
// O check-in é autorrelato — nada aqui prescreve treino, carga ou dieta; descanso não zera nada.
import { useEffect, useReducer, useState } from 'react';
import { API_URL, token } from '../config';

export const WORKOUT_KINDS = ['forca', 'cardio', 'esporte', 'caminhada'] as const;
export type WorkoutKind = (typeof WORKOUT_KINDS)[number];
export const WORKOUT_EFFORTS = ['leve', 'moderado', 'pesado', 'limite'] as const;
export type WorkoutEffort = (typeof WORKOUT_EFFORTS)[number];
export type SleepSignal = 'bom' | 'ruim';
export type PainSignal = 'muscular' | 'articular' | 'nenhuma';
export interface WorkoutSignals { sleep?: SleepSignal; pain?: PainSignal }

export interface WorkoutDay {
  date: string;
  kind: string;
  effort: string | null;
  minutes: number;
  id: string;
  /** Só em check-in com sinais preenchidos. */
  signals?: WorkoutSignals;
}
export interface WorkoutWeek {
  goal: number | null;
  done: number;
  pausedUntil: string | null;
  paused: boolean;
  days: WorkoutDay[];
  streakWeeks: number;
  lastWorkoutAt: string | null;
  /** Segunda da semana corrente (YYYY-MM-DD, São Paulo). */
  weekStart: string;
  today: string;
}

export const KIND_LABEL: Record<WorkoutKind, string> = { forca: 'Força', cardio: 'Cardio', esporte: 'Esporte/Luta', caminhada: 'Caminhada' };
export const EFFORT_LABEL: Record<WorkoutEffort, string> = { leve: 'leve', moderado: 'moderado', pesado: 'pesado', limite: 'no limite' };
/** Duração que já vem preenchida por tipo (ajustável em 1 toque). */
export const DEFAULT_MINUTES: Record<WorkoutKind, number> = { forca: 45, cardio: 45, esporte: 45, caminhada: 30 };
export const SLEEP_LABEL: Record<SleepSignal, string> = { bom: 'Sono bom', ruim: 'Sono ruim' };
export const PAIN_LABEL: Record<PainSignal, string> = { muscular: 'Dor muscular', articular: 'Dor articular', nenhuma: 'Sem dor' };
/** Dias da semana na ordem segunda → domingo (letra de cada bolinha). */
export const WEEKDAY_LETTERS = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'] as const;
export const WORKOUT_MIN_MINUTES = 5;
export const WORKOUT_MAX_MINUTES = 600;

const KIND_SET = new Set<string>(WORKOUT_KINDS);
const EFFORT_SET = new Set<string>(WORKOUT_EFFORTS);
const DAY_MS = 86_400_000;
const SP_TZ = 'America/Sao_Paulo';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const noonUtc = (day: string): Date => new Date(`${day}T12:00:00Z`);
const isDay = (v: unknown): v is string => typeof v === 'string' && DAY_RE.test(v) && !Number.isNaN(noonUtc(v).getTime());

/** Soma dias civis a uma chave YYYY-MM-DD. */
export const addDays = (day: string, n: number): string => new Date(noonUtc(day).getTime() + n * DAY_MS).toISOString().slice(0, 10);

/** Dia civil de HOJE no fuso de São Paulo (o mesmo dia que o servidor usa para "treinou hoje?"). */
export function spToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: SP_TZ }).format(now);
}

/** Segunda-feira da semana da data. */
export function weekStartOf(day: string): string {
  const dow = (noonUtc(day).getUTCDay() + 6) % 7; // segunda = 0
  return addDays(day, -dow);
}

/** "Semana de pausa" até a próxima segunda 00:00 (São Paulo = 03:00Z; Brasil sem horário de verão). */
export function nextMondayIso(now: Date = new Date()): string {
  const today = spToday(now);
  const dow = (noonUtc(today).getUTCDay() + 6) % 7;
  return `${addDays(today, 7 - dow)}T03:00:00.000Z`;
}

const signalsOf = (v: unknown): WorkoutSignals | undefined => {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const out: WorkoutSignals = {};
  if (o.sleep === 'bom' || o.sleep === 'ruim') out.sleep = o.sleep;
  if (o.pain === 'muscular' || o.pain === 'articular' || o.pain === 'nenhuma') out.pain = o.pain;
  return Object.keys(out).length ? out : undefined;
};

/** Pura: resposta do servidor → WorkoutWeek sempre válida (lixo vira padrão). */
export function normalizeWeek(raw: unknown): WorkoutWeek {
  const o = (raw ?? {}) as Record<string, unknown>;
  const today = isDay(o.today) ? o.today : spToday();
  const weekStart = isDay(o.weekStart) ? o.weekStart : weekStartOf(today);
  const days: WorkoutDay[] = Array.isArray(o.days)
    ? o.days.flatMap((d) => {
        const x = (d ?? {}) as Record<string, unknown>;
        if (!isDay(x.date) || typeof x.id !== 'string') return [];
        return [{
          date: x.date,
          kind: typeof x.kind === 'string' ? x.kind : '',
          effort: typeof x.effort === 'string' && EFFORT_SET.has(x.effort) ? x.effort : null,
          minutes: typeof x.minutes === 'number' && Number.isFinite(x.minutes) ? Math.round(x.minutes) : 0,
          id: x.id,
          ...(signalsOf(x.signals) ? { signals: signalsOf(x.signals) } : {}),
        }];
      })
    : [];
  const goal = typeof o.goal === 'number' && Number.isInteger(o.goal) && o.goal >= 2 && o.goal <= 5 ? o.goal : null;
  const pausedUntil = typeof o.pausedUntil === 'string' && Number.isFinite(Date.parse(o.pausedUntil)) ? new Date(o.pausedUntil as string).toISOString() : null;
  return {
    goal,
    done: typeof o.done === 'number' && Number.isFinite(o.done) ? Math.max(0, Math.round(o.done)) : days.length,
    pausedUntil,
    paused: pausedUntil != null && (typeof o.paused === 'boolean' ? o.paused : Date.parse(pausedUntil) > Date.now()),
    days: days.sort((a, b) => a.date.localeCompare(b.date)),
    streakWeeks: typeof o.streakWeeks === 'number' && Number.isFinite(o.streakWeeks) ? Math.max(0, Math.round(o.streakWeeks)) : 0,
    lastWorkoutAt: typeof o.lastWorkoutAt === 'string' && Number.isFinite(Date.parse(o.lastWorkoutAt)) ? o.lastWorkoutAt : null,
    weekStart,
    today,
  };
}

export interface WeekSlot { date: string; letter: string; done: boolean; today: boolean; future: boolean }

/** Pura: as 7 bolinhas da semana (segunda → domingo) a partir do resumo. */
export function weekSlots(week: Pick<WorkoutWeek, 'days' | 'weekStart' | 'today'>): WeekSlot[] {
  const done = new Set(week.days.map((d) => d.date));
  return WEEKDAY_LETTERS.map((letter, i) => {
    const date = addDays(week.weekStart, i);
    return { date, letter, done: done.has(date), today: date === week.today, future: date > week.today };
  });
}

/** Pura: o check-in de hoje, se houver. */
export const todayCheckin = (week: Pick<WorkoutWeek, 'days' | 'today'>): WorkoutDay | null =>
  week.days.find((d) => d.date === week.today) ?? null;

/** Pura: frase curta do progresso ("2 de 3", "Meta batida", "1 para a meta"). */
export function progressText(week: Pick<WorkoutWeek, 'done' | 'goal'>): string {
  if (week.goal == null) return `${week.done} ${week.done === 1 ? 'treino' : 'treinos'} esta semana`;
  if (week.done >= week.goal) return `Meta batida · ${week.done} de ${week.goal}`;
  const falta = week.goal - week.done;
  return `${week.done} de ${week.goal} · falta ${falta}`;
}

/** Pura: "Força · pesado · 45 min" (tipo desconhecido do Health Connect vira "Exercício"). */
export function checkinLine(d: Pick<WorkoutDay, 'kind' | 'effort' | 'minutes'>): string {
  const kind = (KIND_LABEL as Record<string, string>)[d.kind] ?? (d.kind === 'health_connect' ? 'Exercício (Health Connect)' : d.kind || 'Treino');
  const effort = d.effort ? (EFFORT_LABEL as Record<string, string>)[d.effort] ?? d.effort : null;
  return [kind, effort, `${d.minutes} min`].filter(Boolean).join(' · ');
}

// ── Lembrete de "Descanso" e dor articular (só no aparelho; nada vai para o servidor) ──────────
const REST_KEY = 'dx-workout-rest';
const PAIN_KEY = 'dx-workout-pain';
const PAIN_KEEP = 14;

type PainLog = Record<string, PainSignal>;
const readJson = <T,>(key: string): T | null => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch { return null; }
};
const writeJson = (key: string, value: unknown): void => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* modo privado: segue sem lembrar */ }
};

/** A pessoa marcou "Descanso" hoje? (não perguntar de novo no dia). */
export function readRestToday(today: string): boolean {
  const v = readJson<{ date?: unknown }>(REST_KEY);
  return v?.date === today;
}
export const rememberRest = (today: string): void => writeJson(REST_KEY, { date: today });
export const forgetRest = (): void => { try { localStorage.removeItem(REST_KEY); } catch { /* idem */ } };

/** Pura: registra a dor de um check-in no diário local (mantém os últimos PAIN_KEEP dias). */
export function withPain(log: PainLog, date: string, pain: PainSignal | undefined): PainLog {
  const next: PainLog = { ...log };
  if (pain) next[date] = pain; else delete next[date];
  const keys = Object.keys(next).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - PAIN_KEEP))) delete next[k];
  return next;
}

/** Pura: dor ARTICULAR hoje E ontem (dias seguidos) → a nota calma aparece. */
export function articularTwoDaysInARow(log: PainLog, today: string): boolean {
  return log[today] === 'articular' && log[addDays(today, -1)] === 'articular';
}

/** Lê o diário local de dor e completa com os sinais que vieram do servidor nesta semana. */
export function loadPainLog(today: string, days: Pick<WorkoutDay, 'date' | 'signals'>[]): PainLog {
  let log: PainLog = readJson<PainLog>(PAIN_KEY) ?? {};
  if (typeof log !== 'object' || Array.isArray(log)) log = {};
  for (const d of days) if (d.signals?.pain) log = withPain(log, d.date, d.signals.pain);
  return withPain(log, today, undefined); // só para aparar o tamanho
}
export const savePainLog = (log: PainLog): void => writeJson(PAIN_KEY, log);

// ── Fetch ──────────────────────────────────────────────────────────────────────────────────
const headers = (t: string) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${t}` });
const patientQuery = (patientId?: string | null) => (patientId ? `?patientId=${encodeURIComponent(patientId)}` : '');

async function request(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<WorkoutWeek> {
  const t = token();
  if (!t) throw new Error('sem sessão');
  const r = await fetch(`${API_URL}/workout${path}`, { method, headers: headers(t), body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`workout ${r.status}`);
  return normalizeWeek(await r.json());
}

export interface CheckinInput { patientId: string; kind: WorkoutKind; effort: WorkoutEffort; minutes: number; signals?: WorkoutSignals; date?: string }

let current: WorkoutWeek | null = null;
let loadedFor: string | null = null;
let inflight: Promise<WorkoutWeek | null> | null = null;
const listeners = new Set<() => void>();

/** Evento disparado quando a semana muda (outros cartões/ telas se atualizam). */
export const WORKOUT_EVENT = 'workoutChanged';
function notify(): void {
  listeners.forEach((fn) => fn());
  try { window.dispatchEvent(new Event(WORKOUT_EVENT)); } catch { /* sem window (teste) */ }
}

/** Semana do paciente. Falha → mantém o que já estava (ou null), em silêncio. */
export function fetchWorkoutWeek(patientId?: string | null, opts: { force?: boolean } = {}): Promise<WorkoutWeek | null> {
  if (inflight) return inflight;
  if (!opts.force && loadedFor === (patientId ?? '')) return Promise.resolve(current);
  inflight = request('GET', `/week${patientQuery(patientId)}`)
    .then((w) => { current = w; loadedFor = patientId ?? ''; notify(); return current; })
    .catch(() => current)
    .finally(() => { inflight = null; });
  return inflight;
}

/** Grava o check-in do dia (o servidor substitui o do mesmo dia) e devolve a semana atualizada. */
export async function saveWorkoutCheckin(input: CheckinInput): Promise<WorkoutWeek | null> {
  try {
    current = await request('POST', '/checkin', input);
    loadedFor = input.patientId;
    notify();
  } catch { /* offline: o cartão mantém o estado e a pessoa tenta de novo */ }
  return current;
}

/** Desfaz um check-in e devolve a semana atualizada. */
export async function deleteWorkoutCheckin(measurementId: string): Promise<WorkoutWeek | null> {
  try {
    current = await request('DELETE', `/checkin/${encodeURIComponent(measurementId)}`);
    notify();
  } catch { /* idem */ }
  return current;
}

/** Teste only: esquece o estado do módulo. */
export function resetWorkoutStore(): void { current = null; loadedFor = null; inflight = null; }

export interface UseWorkoutWeek {
  week: WorkoutWeek | null;
  /** true até a 1ª resposta desta sessão (falha também encerra). */
  loading: boolean;
  refresh: () => Promise<WorkoutWeek | null>;
  save: (input: Omit<CheckinInput, 'patientId'>) => Promise<WorkoutWeek | null>;
  undo: (measurementId: string) => Promise<WorkoutWeek | null>;
}

/** Hook: a semana do paciente selecionado, compartilhada entre Home e /sinais. */
export function useWorkoutWeek(patientId?: string | null): UseWorkoutWeek {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [loading, setLoading] = useState(current == null);
  useEffect(() => {
    let alive = true;
    listeners.add(rerender);
    setLoading(current == null);
    void fetchWorkoutWeek(patientId).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; listeners.delete(rerender); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);
  return {
    week: current,
    loading,
    refresh: () => fetchWorkoutWeek(patientId, { force: true }),
    save: (input) => saveWorkoutCheckin({ ...input, patientId: patientId ?? '' }),
    undo: (id) => deleteWorkoutCheckin(id),
  };
}

export const isWorkoutKind = (v: unknown): v is WorkoutKind => typeof v === 'string' && KIND_SET.has(v);
export const isWorkoutEffort = (v: unknown): v is WorkoutEffort => typeof v === 'string' && EFFORT_SET.has(v);
