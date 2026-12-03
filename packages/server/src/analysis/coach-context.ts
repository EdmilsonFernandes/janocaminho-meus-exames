/**
 * coach-context.ts — contexto DETERMINÍSTICO do TREINADOR DE ROTINA no chat (plano de evolução
 * 03/12/26, perfil 2 da camada de agentes: educa e organiza hábitos; nunca prescreve).
 *
 * Gate: SÓ quem acompanha treino (`UserUiPreference.workoutGoal` 2–5 do DONO do paciente). Sem
 * preferência, meta fora da faixa ou tabela `user_ui_prefs` ainda ausente em produção (P2021/P2022)
 * → bloco '' ANTES de qualquer outra query → prompt byte-idêntico ao de sempre.
 *
 * O bloco é curto (fatos da rotina, ~250 tokens) e sai só de dados do app: treinos da última semana
 * (check-ins em `measurements.meta.source='checkin'` + exercise do Health Connect), meta semanal e
 * progresso, tendência de peso de 4 semanas (neutra: sem bom/ruim), sono de 14 dias e dor relatada
 * (articular × muscular). NENHUM dado de exame entra aqui — o Treinador não libera nem proíbe treino
 * por exame, e as regras reforçadas (COACH_ADDENDUM) fecham o bloco.
 *
 * Os números vem dos mesmos helpers do resumo de 30 dias (trainer-summary.ts): uma fonte só.
 */
import { prisma } from '../prisma';
import { COACH_ADDENDUM } from './system';
import {
  type RoutineRow, type WeightPoint, workoutDays, aggregateWorkouts, painDays, weightTrend, sleepAverage, weekRange,
  brNum, brDuration, brDate,
} from './trainer-summary';

/** Metas válidas de treinos por semana (mesma lista do PATCH /api/preferences/home). */
export const WORKOUT_GOALS = [2, 3, 4, 5] as const;

export const COACH_WINDOW_DAYS = 7;
export const COACH_WEIGHT_DAYS = 28;
export const COACH_SLEEP_DAYS = 14;
/** Teto do bloco de fatos (caracteres) — o orçamento de ~250 tokens do prompt. */
export const COACH_FACTS_MAX_CHARS = 800;

export interface CoachContextBlocks {
  /** COACH_ADDENDUM pronto p/ concatenar; '' = nada (não acompanha treino / tabela ausente / erro). */
  block: string;
}

export interface WorkoutPreference {
  goal: number;
  pausedUntil: Date | null;
}

/** True quando o erro é "tabela/coluna ainda não existe em produção" (drift gate — P2021/P2022). */
export function isMissingSchema(e: unknown): boolean {
  const code = (e as { code?: string } | null)?.code;
  return code === 'P2021' || code === 'P2022';
}

/**
 * Meta de treino do dono do paciente, ou null quando não acompanha treino. Tolerante a tabela
 * ausente (P2021) e a qualquer erro de leitura: o chat nunca cai por causa do Treinador.
 */
export async function readWorkoutPreference(ownerId: string): Promise<WorkoutPreference | null> {
  let row: { workoutGoal: number | null; workoutPausedUntil: Date | null } | null;
  try {
    row = await prisma.userUiPreference.findUnique({ where: { userId: ownerId }, select: { workoutGoal: true, workoutPausedUntil: true } });
  } catch (e) {
    if (!isMissingSchema(e)) console.warn('[coach] preferência de treino indisponível:', (e as { code?: string })?.code ?? 'erro');
    return null;
  }
  if (!row || row.workoutGoal == null || !(WORKOUT_GOALS as readonly number[]).includes(row.workoutGoal)) return null;
  return { goal: row.workoutGoal, pausedUntil: row.workoutPausedUntil };
}

// ───────────────────────── parte PURA ─────────────────────────

export interface CoachInput {
  now: Date;
  /** Meta semanal (2–5); qualquer outra coisa = não acompanha treino → bloco null. */
  goal: number | null;
  pausedUntil: Date | null;
  exercise: RoutineRow[];
  weights: WeightPoint[];
  sleeps: RoutineRow[];
}

const KIND_LABEL: Record<string, string> = { forca: 'força', cardio: 'cardio', esporte: 'esporte', caminhada: 'caminhada', atividade: 'relógio' };
const EFFORT_HARD = new Set(['pesado', 'limite']);

const kindLabel = (k: string) => KIND_LABEL[k] ?? k;
/** "força 2, caminhada 1" na ordem decrescente. */
const countList = (by: Record<string, number>, label: (k: string) => string = kindLabel) =>
  Object.entries(by).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `${label(k)} ${n}`).join(', ');

/** Fatos da rotina, em linhas curtas. Nunca lança; linha sem dado diz "sem registro" (a IA não inventa). */
export function coachFacts(input: CoachInput): string | null {
  if (input.goal == null || !(WORKOUT_GOALS as readonly number[]).includes(input.goal)) return null;
  const now = input.now;
  const at = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  // Treinos: últimos 7 dias; progresso: semana corrente (segunda até hoje).
  const exercise = Array.isArray(input.exercise) ? input.exercise : [];
  const days7 = workoutDays(exercise, at(COACH_WINDOW_DAYS - 1), todayEnd);
  const totals7 = aggregateWorkouts(days7);
  const week = weekRange(now);
  const weekDone = workoutDays(exercise, week.start, todayEnd).reduce((s, d) => s + d.count, 0);
  const hardCount = days7.reduce((s, d) => s + d.checkins.filter((c) => c.effort && EFFORT_HARD.has(c.effort)).length, 0);
  // Pausa em vigor (data futura): a IA respeita a escolha da pessoa. Pausa que já passou não entra.
  const pausedUntil = input.pausedUntil && input.pausedUntil.getTime() > now.getTime() ? input.pausedUntil : null;

  const lines: string[] = [];
  lines.push(`• Meta: ${input.goal} treinos por semana · ${weekDone} até hoje nesta semana${pausedUntil ? ` · pausa de treino até ${brDate(pausedUntil)}` : ''}`);
  const kinds = countList(totals7.byKind);
  lines.push(
    totals7.count === 0
      ? `• Últimos 7 dias: nenhum treino registrado`
      : `• Últimos 7 dias: ${totals7.count} treino${totals7.count === 1 ? '' : 's'}, ${brDuration(totals7.minutes)} no total${kinds ? ` · ${kinds}` : ''}${hardCount ? ` · esforço pesado/no limite em ${hardCount}` : ''}`,
  );

  const weight = weightTrend(Array.isArray(input.weights) ? input.weights : [], now, COACH_WEIGHT_DAYS);
  const { first: wFirst, last: wLast } = weight;
  if (wFirst && wLast && weight.deltaKg != null) {
    const sign = weight.deltaKg > 0 ? '+' : weight.deltaKg < 0 ? '−' : '';
    lines.push(`• Peso em 4 semanas: ${brNum(wFirst.kg)} kg (${wFirst.date}) → ${brNum(wLast.kg)} kg (${wLast.date}), variação de ${sign}${brNum(Math.abs(weight.deltaKg))} kg`);
  } else if (wLast) {
    lines.push(`• Peso: ${brNum(wLast.kg)} kg em ${wLast.date} (sem registro anterior nas 4 semanas)`);
  } else {
    lines.push('• Peso: sem registro nas últimas 4 semanas');
  }

  const sleep = sleepAverage(Array.isArray(input.sleeps) ? input.sleeps : [], at(COACH_SLEEP_DAYS - 1), todayEnd);
  lines.push(sleep ? `• Sono em 14 dias: média de ${brDuration(sleep.avgMin)} por noite (${sleep.nights} ${sleep.nights === 1 ? 'noite' : 'noites'})` : '• Sono: sem registro nos últimos 14 dias');

  const pain = painDays(days7);
  const daysOf = (n: number) => `${n} ${n === 1 ? 'dia' : 'dias'} de treino`;
  const painParts = [pain.joint ? `articular em ${daysOf(pain.joint)}` : '', pain.muscular ? `muscular em ${daysOf(pain.muscular)}` : ''].filter(Boolean);
  if (painParts.length) lines.push(`• Dor relatada nos check-ins da semana: ${painParts.join(', ')}`);

  const facts = `ROTINA DE TREINO (autorrelato da pessoa e Health Connect — números do app, nunca invente; use quando a pergunta for sobre treino, rotina, sono ou peso):\n${lines.join('\n')}`;
  return facts.length > COACH_FACTS_MAX_CHARS ? `${facts.slice(0, COACH_FACTS_MAX_CHARS - 1)}…` : facts;
}

/** Bloco completo (fatos + regras) pronto para o prompt; null quando não acompanha treino. */
export function coachContextBlock(input: CoachInput): string | null {
  return COACH_ADDENDUM(coachFacts(input));
}

// ───────────────────────── parte com DB ─────────────────────────

const EMPTY: CoachContextBlocks = { block: '' };
const DAY_MS = 86_400_000;

/**
 * Monta o bloco do Treinador para o chat. `ownerId` = dono do paciente (a preferência é da conta).
 * Qualquer falha de leitura degrada para '' — nunca derruba a conversa.
 */
export async function coachContextBlocks(patientId: string, ownerId: string | null | undefined, now: Date = new Date()): Promise<CoachContextBlocks> {
  if (!ownerId) return EMPTY;
  const pref = await readWorkoutPreference(ownerId);
  if (!pref) return EMPTY; // não acompanha treino: zero query de rotina, prompt inalterado

  const since = (days: number) => new Date(now.getTime() - days * DAY_MS);
  const select = { value: true, measuredAt: true, note: true, meta: true } as const;
  const routine = (type: string, days: number) =>
    prisma.measurement
      .findMany({ where: { patientId, type, measuredAt: { gte: since(days) } }, select, orderBy: { measuredAt: 'desc' }, take: 400 })
      .then((rows) => rows.map((r) => ({ value: r.value, measuredAt: r.measuredAt, note: r.note, meta: r.meta as unknown })))
      .catch(() => [] as RoutineRow[]);
  const [exercise, weights, sleeps] = await Promise.all([
    routine('EXERCISE_MINUTES', COACH_SLEEP_DAYS),
    routine('WEIGHT', COACH_WEIGHT_DAYS).then((rows) => rows.map((r) => ({ value: r.value, measuredAt: r.measuredAt }))),
    routine('SLEEP_MINUTES', COACH_SLEEP_DAYS),
  ]);
  return { block: coachContextBlock({ now, goal: pref.goal, pausedUntil: pref.pausedUntil, exercise, weights, sleeps }) ?? '' };
}
