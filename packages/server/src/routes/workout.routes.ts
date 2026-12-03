// Plano de evolução (03/12/26) — check-in de treino em 3 toques e meta semanal (frente FIT).
// O registro é AUTORRELATO da pessoa (tipo, esforço, duração, como o corpo estava). O servidor
// só guarda e devolve — nunca libera/proíbe treino, nunca prescreve carga nem dieta.
//
//   POST   /api/workout/checkin              → grava 1 Measurement por dia e devolve a semana
//   DELETE /api/workout/checkin/:measurementId → desfaz (só o dono) e devolve a semana
//   GET    /api/workout/week?patientId=      → WorkoutWeek (contrato: docs/design/2026-12-03-evolucao-contratos.md)
// Meta ("workoutGoal") e pausa ("workoutPausedUntil") são gravadas por PATCH /api/preferences/home.
// "Descanso" NÃO passa por aqui: o app só lembra no aparelho. Coluna `measurements.meta` é nova:
// leitura tolera a ausência (drift gate) e escrita sem a coluna → 503 (o app segue sem gravar).
import { Router, type Response, type NextFunction } from 'express';
import { prisma } from '../prisma';
import { requireAuth, userPatientIds, firstPatientId, AuthedRequest } from '../middleware/auth';
import { brDayKey, brToday } from '../analysis/daily-log-utils';
import {
  CHECKIN_SOURCE, PAIN_SIGNALS, SLEEP_SIGNALS, WORKOUT_EFFORTS, WORKOUT_KINDS, WORKOUT_MAX_BACK_DAYS, WORKOUT_MAX_MINUTES, WORKOUT_MIN_MINUTES,
  isCheckinRow, isDayKey, isMissingSchema, loadWorkoutPrefs, loadWorkoutWeek, noonUtc,
  type WorkoutEffort, type WorkoutKind, type WorkoutSignals, type WorkoutWeek,
} from '../analysis/workout-week';

const router = Router();
router.use(requireAuth);

const DAY_MS = 86_400_000;
const DEFAULT_MINUTES = 45;
const KIND_SET = new Set<string>(WORKOUT_KINDS);
const EFFORT_SET = new Set<string>(WORKOUT_EFFORTS);
const SLEEP_SET = new Set<string>(SLEEP_SIGNALS);
const PAIN_SET = new Set<string>(PAIN_SIGNALS);

class ValidationError extends Error {}
const bad = (msg: string): never => { throw new ValidationError(msg); };

/** patientId da query precisa ser paciente DO usuário; sem o parâmetro, o titular (ou o 1º). */
async function resolvePatientId(req: AuthedRequest): Promise<string | null> {
  const pids = await userPatientIds(req.userId!);
  const q = req.query.patientId;
  if (typeof q === 'string' && q) return pids.includes(q) ? q : null;
  return (await firstPatientId(req.userId!)) ?? pids[0] ?? null;
}

function cleanKind(raw: unknown): WorkoutKind {
  if (typeof raw !== 'string' || !KIND_SET.has(raw)) return bad('kind deve ser forca, cardio, esporte ou caminhada.');
  return raw as WorkoutKind;
}
function cleanEffort(raw: unknown): WorkoutEffort {
  if (raw == null || raw === '') return 'moderado';
  if (typeof raw !== 'string' || !EFFORT_SET.has(raw)) return bad('effort deve ser leve, moderado, pesado ou limite.');
  return raw as WorkoutEffort;
}
function cleanMinutes(raw: unknown): number {
  if (raw == null || raw === '') return DEFAULT_MINUTES;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return bad('minutes deve ser um número.');
  const n = Math.round(raw);
  if (n < WORKOUT_MIN_MINUTES || n > WORKOUT_MAX_MINUTES) return bad(`minutes deve ficar entre ${WORKOUT_MIN_MINUTES} e ${WORKOUT_MAX_MINUTES}.`);
  return n;
}
/** Hoje (São Paulo) se vazio; nunca no futuro, no máximo WORKOUT_MAX_BACK_DAYS para trás. */
function cleanDate(raw: unknown, today: string): string {
  if (raw == null || raw === '') return today;
  if (!isDayKey(raw)) return bad('date deve ser uma data YYYY-MM-DD válida.');
  const diff = Math.round((noonUtc(today).getTime() - noonUtc(raw).getTime()) / DAY_MS);
  if (diff < 0) return bad('date não pode ser no futuro.');
  if (diff > WORKOUT_MAX_BACK_DAYS) return bad(`date não pode ser anterior a ${WORKOUT_MAX_BACK_DAYS} dias.`);
  return raw;
}
/** Sinais opcionais: só chaves/valores conhecidos; valor inválido → 400 (não grava lixo). */
function cleanSignals(raw: unknown): WorkoutSignals | undefined {
  if (raw == null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) return bad('signals deve ser um objeto.');
  const o = raw as Record<string, unknown>;
  const out: WorkoutSignals = {};
  if (o.sleep !== undefined) {
    if (typeof o.sleep !== 'string' || !SLEEP_SET.has(o.sleep)) return bad('signals.sleep deve ser bom ou ruim.');
    out.sleep = o.sleep as 'bom' | 'ruim';
  }
  if (o.pain !== undefined) {
    if (typeof o.pain !== 'string' || !PAIN_SET.has(o.pain)) return bad('signals.pain deve ser muscular, articular ou nenhuma.');
    out.pain = o.pain as 'muscular' | 'articular' | 'nenhuma';
  }
  return Object.keys(out).length ? out : undefined;
}

export interface CheckinInput { date: string; kind: WorkoutKind; effort: WorkoutEffort; minutes: number; signals?: WorkoutSignals }

/**
 * Grava o check-in do dia: apaga o check-in anterior do MESMO dia (um por dia — o novo substitui)
 * e cria a linha. Nunca toca nas linhas do Health Connect. Exportado p/ teste.
 */
export async function saveCheckin(patientId: string, input: CheckinInput): Promise<{ id: string }> {
  const measuredAt = noonUtc(input.date);
  // Janela de ±1 dia em volta do meio-dia UTC: cobre linhas do mesmo dia civil escritas em outro horário.
  const window = { patientId, type: 'EXERCISE_MINUTES', measuredAt: { gte: new Date(measuredAt.getTime() - DAY_MS), lte: new Date(measuredAt.getTime() + DAY_MS) } };
  let rows: { id: string; measuredAt: Date; meta: unknown }[];
  try {
    rows = await prisma.measurement.findMany({ where: window, select: { id: true, measuredAt: true, meta: true } });
  } catch (e) {
    if (!isMissingSchema(e)) throw e;
    rows = await prisma.measurement.findMany({ where: window, select: { id: true, measuredAt: true } }).then((r) => r.map((x) => ({ ...x, meta: null })));
  }
  const previous = rows.filter((r) => brDayKey(r.measuredAt) === input.date && isCheckinRow(r)).map((r) => r.id);
  // JSON do Prisma não aceita propriedade opcional no objeto → `signals` só entra quando existe.
  const signals: Record<string, string> = {};
  if (input.signals?.sleep) signals.sleep = input.signals.sleep;
  if (input.signals?.pain) signals.pain = input.signals.pain;
  const meta = Object.keys(signals).length
    ? { kind: input.kind, effort: input.effort, source: CHECKIN_SOURCE, signals }
    : { kind: input.kind, effort: input.effort, source: CHECKIN_SOURCE };
  try {
    return await prisma.$transaction(async (tx) => {
      if (previous.length) await tx.measurement.deleteMany({ where: { id: { in: previous } } });
      return tx.measurement.create({
        data: { patientId, type: 'EXERCISE_MINUTES', value: input.minutes, unit: 'min', measuredAt, meta },
        select: { id: true },
      });
    });
  } catch (e) {
    if (!isMissingSchema(e)) throw e;
    const err = new Error('WORKOUT_UNAVAILABLE') as Error & { status: number; code: string };
    err.status = 503; err.code = 'WORKOUT_UNAVAILABLE';
    throw err;
  }
}

/** Semana do paciente com a meta/pausa da CONTA (dono). */
async function weekFor(userId: string, patientId: string): Promise<WorkoutWeek> {
  const prefs = await loadWorkoutPrefs(userId);
  return loadWorkoutWeek(patientId, prefs);
}

const unavailable = (res: Response): void => {
  res.status(503).json({ code: 'WORKOUT_UNAVAILABLE', error: 'Registro de treino indisponível agora. Tente mais tarde.' });
};

// POST /checkin — dono do paciente; um check-in por dia (o novo substitui o do mesmo dia).
router.post('/checkin', async (req: AuthedRequest, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const pids = await userPatientIds(req.userId!);
    const patientId = typeof b.patientId === 'string' ? b.patientId : '';
    if (!patientId || !pids.includes(patientId)) { res.status(404).json({ error: 'Paciente não encontrado.' }); return; }
    const input: CheckinInput = {
      date: cleanDate(b.date, brToday()),
      kind: cleanKind(b.kind),
      effort: cleanEffort(b.effort),
      minutes: cleanMinutes(b.minutes),
      signals: cleanSignals(b.signals),
    };
    let created: { id: string };
    try {
      created = await saveCheckin(patientId, input);
    } catch (e) {
      if ((e as { code?: string })?.code === 'WORKOUT_UNAVAILABLE') { unavailable(res); return; }
      throw e;
    }
    res.status(201).json({ ...(await weekFor(req.userId!, patientId)), measurementId: created.id });
  } catch (e) {
    if (e instanceof ValidationError) { res.status(400).json({ error: e.message }); return; }
    next(e);
  }
});

// DELETE /checkin/:measurementId — desfaz um check-in (só o dono; só linhas de check-in).
router.delete('/checkin/:measurementId', async (req: AuthedRequest, res: Response, next: NextFunction) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const where = { id: String(req.params.measurementId) };
    let row: { id: string; patientId: string; type: string; meta: unknown } | null;
    try {
      row = await prisma.measurement.findUnique({ where, select: { id: true, patientId: true, type: true, meta: true } });
    } catch (e) {
      if (!isMissingSchema(e)) throw e;
      row = await prisma.measurement.findUnique({ where, select: { id: true, patientId: true, type: true } }).then((r) => (r ? { ...r, meta: null } : null));
    }
    if (!row || row.type !== 'EXERCISE_MINUTES' || !pids.includes(row.patientId) || !isCheckinRow(row)) {
      res.status(404).json({ error: 'Check-in não encontrado.' });
      return;
    }
    await prisma.measurement.delete({ where: { id: row.id } });
    res.json({ ok: true, ...(await weekFor(req.userId!, row.patientId)) });
  } catch (e) {
    next(e);
  }
});

// GET /week — resumo da semana corrente (segunda a domingo, São Paulo).
router.get('/week', async (req: AuthedRequest, res: Response, next: NextFunction) => {
  try {
    const patientId = await resolvePatientId(req);
    if (!patientId) { res.status(404).json({ error: 'Paciente não encontrado.' }); return; }
    res.json(await weekFor(req.userId!, patientId));
  } catch (e) {
    next(e);
  }
});

export default router;
