// Plano de evolução (03/12/26) — "Resumo do mês para meu personal/nutri".
//   GET /api/trainer-summary?patientId=  (dono do paciente)
// Devolve os últimos 30 dias de rotina (treinos, peso/composição, sono, diário) para a pessoa
// copiar e enviar a quem ela quiser. Dado de exame só entra se a pessoa MARCAR (opt-in): o payload
// traz a lista de marcadores DISPONÍVEIS (nome, valor, data) para a prévia — o texto final nasce no
// CELULAR, só com o que foi marcado. Nunca há envio automático para terceiros.
// Regra determinística em analysis/trainer-summary.ts; aqui só queries com `select` explícito.
import { Router, type Response, type NextFunction } from 'express';
import { prisma } from '../prisma';
import { requireAuth, userPatientIds, type AuthedRequest } from '../middleware/auth';
import { readWorkoutPreference, isMissingSchema } from '../analysis/coach-context';
import { buildTrainerSummary, TRAINER_MARKERS, TRAINER_SUMMARY_DAYS, MARKER_MAX_AGE_DAYS, type RoutineRow } from '../analysis/trainer-summary';

const router = Router();
router.use(requireAuth);

const DAY_MS = 86_400_000;
const EXERCISE_SELECT = { value: true, measuredAt: true, note: true, meta: true } as const;
const MARKER_KEYS = [...TRAINER_MARKERS.map((m) => m.key)];

type ExamRow = {
  performedAt: Date | null;
  status: string;
  items: { name: string; nameCanonical: string; valueNumeric: number | null; valueText: string | null; unit: string | null; flag: string; isAbnormal: boolean }[];
};
const NO_EXAMS: ExamRow[] = [];

/** Leitura que tolera drift de schema (tabela/coluna nova ainda ausente em prod → padrão); outro erro sobe. */
async function tolerant<T>(query: Promise<T>, fallback: T): Promise<T> {
  try {
    return await query;
  } catch (e) {
    if (isMissingSchema(e)) return fallback;
    throw e;
  }
}

router.get('/', async (req: AuthedRequest, res: Response, next: NextFunction) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const wanted = req.query.patientId;
    // Paciente de outro usuário → 404 igual a "não existe" (não confirma de quem é o id).
    if (typeof wanted === 'string' && wanted && !pids.includes(wanted)) { res.status(404).json({ error: 'Paciente não encontrado.' }); return; }
    const pid = typeof wanted === 'string' && wanted ? wanted : pids[0];
    if (!pid) { res.status(404).json({ error: 'Paciente não encontrado.' }); return; }

    const now = new Date();
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (TRAINER_SUMMARY_DAYS - 1));
    const examsSince = new Date(now.getTime() - MARKER_MAX_AGE_DAYS * DAY_MS);
    const until = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    const routine = (type: string) =>
      tolerant(
        prisma.measurement.findMany({ where: { patientId: pid, type, measuredAt: { gte: from } }, select: EXERCISE_SELECT, orderBy: { measuredAt: 'desc' }, take: 1000 }),
        [] as { value: number; measuredAt: Date; note: string | null; meta: unknown }[],
      ).then((rows) => rows.map((r): RoutineRow => ({ value: r.value, measuredAt: r.measuredAt, note: r.note, meta: r.meta as unknown })));

    const [pref, exercise, weights, sleeps, bodyComp, diary, exams] = await Promise.all([
      readWorkoutPreference(req.userId!),
      routine('EXERCISE_MINUTES'),
      routine('WEIGHT').then((rows) => rows.map((r) => ({ value: r.value, measuredAt: r.measuredAt }))),
      routine('SLEEP_MINUTES'),
      tolerant(
        prisma.bodyComposition.findFirst({
          where: { patientId: pid, measuredAt: { gte: from, lte: until } },
          orderBy: { measuredAt: 'desc' },
          select: { measuredAt: true, weightKg: true, bodyFatPct: true, fatMassKg: true, skeletalMuscleKg: true },
        }),
        null,
      ),
      tolerant(
        prisma.dailyLog.findMany({ where: { patientId: pid, date: { gte: from, lte: until } }, select: { date: true, energy: true }, take: 100 }),
        [] as { date: Date; energy: number | null }[],
      ),
      tolerant(
        // Só exames EXTRAÍDOS (REJECTED = CPF divergente nunca entra em agregado) dos últimos 365 dias,
        // só itens da lista permitida — o prontuário inteiro nunca sai por aqui.
        prisma.exam.findMany({
          where: { patientId: pid, status: 'EXTRACTED', performedAt: { gte: examsSince, lte: until } },
          orderBy: { performedAt: 'desc' },
          take: 40,
          select: {
            performedAt: true,
            status: true,
            items: {
              where: { nameCanonical: { in: MARKER_KEYS } },
              select: { name: true, nameCanonical: true, valueNumeric: true, valueText: true, unit: true, flag: true, isAbnormal: true },
            },
          },
        }),
        NO_EXAMS,
      ),
    ]);

    const summary = buildTrainerSummary({
      now,
      goal: pref?.goal ?? null,
      exercise,
      weights,
      sleeps,
      bodyComposition: bodyComp,
      diary,
      markerItems: exams.flatMap((e) => e.items.map((it) => ({ ...it, performedAt: e.performedAt, examStatus: e.status }))),
    });
    // Dado de saúde: o celular não guarda esta resposta em cache.
    res.setHeader('Cache-Control', 'no-store');
    res.json(summary);
  } catch (e) { next(e); }
});

export default router;
