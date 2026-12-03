// RETORNO AO TREINO SEM CULPA (frente FIT, 03/12/26) — jobs/activityNudges.ts, gatilho `workout_return`.
// Dispara: com meta semanal, fora de pausa, 4 a 6 dias sem treino, ≥ 1 treino nos 30 dias anteriores e
// sem sintoma agudo no Diário. Não dispara: pausa, sintoma agudo, sem treino anterior, intervalo < 4 ou
// > 6 dias, cooldown de 7 dias. A decisão é pura (shouldNudgeWorkoutReturn); o envio é integrado.
import { describe, it, expect, beforeEach } from 'vitest';
import { resetDb, createUser } from './helpers';
import { prisma } from '../src/prisma';
import { addDays, brToday, noonUtc } from '../src/analysis/workout-week';
import {
  ACUTE_SYMPTOMS, ACUTE_WINDOW_DAYS, WORKOUT_GAP_MAX_DAYS, WORKOUT_GAP_MIN_DAYS, WORKOUT_RETURN_COOLDOWN_DAYS,
  sendWorkoutReturnIfDue, shouldNudgeWorkoutReturn, workoutReturnContext, workoutReturnMessage, type WorkoutReturnInput,
} from '../src/jobs/activityNudges';

const D = 86_400_000;
const NOW = new Date('2026-12-03T12:00:00Z'); // 09:00 em São Paulo, qui 03/12
const ago = (days: number) => new Date(NOW.getTime() - days * D);
const base = (): WorkoutReturnInput => ({ goal: 3, pausedUntil: null, now: NOW, lastWorkoutAt: ago(5), workoutsLast30: 3, acuteSymptomAt: null, lastNudgeAt: null });

describe('shouldNudgeWorkoutReturn — decisão pura', () => {
  it('dispara no cenário-base: meta 3, sem pausa, 5 dias sem treino, treinos anteriores, sem sintoma, sem aviso recente', () => {
    expect(shouldNudgeWorkoutReturn(base())).toBe(true);
  });

  it('sem meta (não acompanha) ou em "semana de pausa" → não dispara; pausa já vencida não bloqueia', () => {
    expect(shouldNudgeWorkoutReturn({ ...base(), goal: null })).toBe(false);
    expect(shouldNudgeWorkoutReturn({ ...base(), pausedUntil: ago(-2) })).toBe(false); // vale até depois de hoje
    expect(shouldNudgeWorkoutReturn({ ...base(), pausedUntil: ago(1) })).toBe(true);
  });

  it('intervalo: 4 a 6 dias disparam; 3 dias (descanso normal) e 7+ dias (já esfriou) não', () => {
    for (const gap of [WORKOUT_GAP_MIN_DAYS, 5, WORKOUT_GAP_MAX_DAYS]) expect(shouldNudgeWorkoutReturn({ ...base(), lastWorkoutAt: ago(gap) }), `gap ${gap}`).toBe(true);
    for (const gap of [0, 1, 2, 3, 7, 9, 20]) expect(shouldNudgeWorkoutReturn({ ...base(), lastWorkoutAt: ago(gap) }), `gap ${gap}`).toBe(false);
  });

  it('sem treino anterior (nunca treinou ou nenhum nos 30 dias) → não dispara', () => {
    expect(shouldNudgeWorkoutReturn({ ...base(), lastWorkoutAt: null })).toBe(false);
    expect(shouldNudgeWorkoutReturn({ ...base(), workoutsLast30: 0 })).toBe(false);
  });

  it('sintoma agudo no Diário até 3 dias atrás → silêncio; 4 dias ou mais → volta a disparar', () => {
    for (const d of [0, 1, ACUTE_WINDOW_DAYS]) expect(shouldNudgeWorkoutReturn({ ...base(), acuteSymptomAt: ago(d) }), `há ${d}d`).toBe(false);
    expect(shouldNudgeWorkoutReturn({ ...base(), acuteSymptomAt: ago(ACUTE_WINDOW_DAYS + 1) })).toBe(true);
    expect(shouldNudgeWorkoutReturn({ ...base(), acuteSymptomAt: null })).toBe(true);
  });

  it('cooldown: aviso há menos de 7 dias → não repete; há 7 dias ou mais → pode', () => {
    expect(shouldNudgeWorkoutReturn({ ...base(), lastNudgeAt: ago(1) })).toBe(false);
    expect(shouldNudgeWorkoutReturn({ ...base(), lastNudgeAt: ago(WORKOUT_RETURN_COOLDOWN_DAYS - 0.01) })).toBe(false);
    expect(shouldNudgeWorkoutReturn({ ...base(), lastNudgeAt: ago(WORKOUT_RETURN_COOLDOWN_DAYS) })).toBe(true);
  });

  it('datas em outro fuso/horário não enganam a conta de dias (dia civil de São Paulo)', () => {
    // 02:00Z do dia 30/11 ainda é 29/11 23:00 em SP → 4 dias até 03/12
    expect(shouldNudgeWorkoutReturn({ ...base(), lastWorkoutAt: new Date('2026-11-30T02:00:00Z') })).toBe(true);
    // 03:00Z do dia 30/11 já é 30/11 00:00 em SP → 3 dias
    expect(shouldNudgeWorkoutReturn({ ...base(), lastWorkoutAt: new Date('2026-11-30T03:00:00Z') })).toBe(false);
  });
});

describe('workoutReturnMessage — texto acolhedor, sem culpa', () => {
  it('chama pelo primeiro nome (ou "Você") e oferece a reentrada mínima', () => {
    const m = workoutReturnMessage('Maria Souza');
    expect(m.title).toBe('Semana corrida, Maria?');
    expect(m.body).toContain('Tudo bem pausar');
    expect(m.body).toContain('15 minutinhos leves');
    expect(workoutReturnMessage('').title).toBe('Semana corrida, Você?');
  });

  it('nenhum verbo de cobrança ou culpa', () => {
    for (const name of ['Ana', 'João', '']) {
      const m = workoutReturnMessage(name);
      expect((m.title + m.body).toLowerCase()).not.toMatch(/falhou|perdeu|quebrou|abandonou|obrigad|deveria|cadê|sumiu|cobr|meta não|zerou/);
    }
  });
});

async function withGoal(u: { user: { id: string }; patient: { id: string }; token: string }, opts: { goal?: number | null; pausedUntil?: Date | null } = {}) {
  await prisma.userUiPreference.upsert({
    where: { userId: u.user.id },
    create: { userId: u.user.id, workoutGoal: opts.goal ?? 3, workoutPausedUntil: opts.pausedUntil ?? null },
    update: { workoutGoal: opts.goal ?? 3, workoutPausedUntil: opts.pausedUntil ?? null },
  });
  await prisma.deviceToken.create({ data: { userId: u.user.id, token: `tok-${u.user.id}`, platform: 'android' } });
  return { goal: opts.goal ?? 3, pausedUntil: opts.pausedUntil ?? null };
}
const checkin = (patientId: string, daysAgo: number, minutes = 45) => prisma.measurement.create({
  data: { patientId, type: 'EXERCISE_MINUTES', value: minutes, unit: 'min', measuredAt: noonUtc(addDays(brToday(), -daysAgo)), meta: { kind: 'forca', effort: 'moderado', source: 'checkin' } },
});
const hc = (patientId: string, daysAgo: number, minutes: number) => prisma.measurement.create({
  data: { patientId, type: 'EXERCISE_MINUTES', value: minutes, unit: 'min', measuredAt: noonUtc(addDays(brToday(), -daysAgo)), note: 'Health Connect' },
});
const nudges = (userId: string) => prisma.notification.findMany({ where: { userId, type: 'workout_return' } });

describe('sendWorkoutReturnIfDue — envio integrado (DB)', () => {
  beforeEach(async () => { await resetDb(); });

  it('DISPARA: meta 3, último treino há 5 dias, treinos anteriores → 1 push + registro in-app com rota "/"', async () => {
    const u = await createUser({ name: 'Maria Souza' });
    const prefs = await withGoal(u);
    await checkin(u.patient.id, 5);
    await checkin(u.patient.id, 12);
    expect(await sendWorkoutReturnIfDue(u.user.id, u.user.name, prefs)).toBe(true);
    const rows = await nudges(u.user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: 'Semana corrida, Maria?', body: 'Tudo bem pausar. Que tal 15 minutinhos leves hoje só para destravar o corpo?' });
    expect(rows[0]!.data).toMatchObject({ type: 'workout_return', route: '/' });
    // cooldown de 7 dias: a 2ª passada no mesmo dia não repete
    expect(await sendWorkoutReturnIfDue(u.user.id, u.user.name, prefs)).toBe(false);
    expect(await nudges(u.user.id)).toHaveLength(1);
  });

  it('treino do Health Connect ≥ 15 min conta como treino anterior; abaixo disso não', async () => {
    const u = await createUser();
    const prefs = await withGoal(u);
    await hc(u.patient.id, 5, 30);
    await hc(u.patient.id, 10, 20);
    expect(await sendWorkoutReturnIfDue(u.user.id, u.user.name, prefs)).toBe(true);
    const v = await createUser();
    const pv = await withGoal(v);
    await hc(v.patient.id, 5, 10);
    expect(await sendWorkoutReturnIfDue(v.user.id, v.user.name, pv)).toBe(false);
  });

  it('NÃO dispara em "semana de pausa" (pausedUntil no futuro)', async () => {
    const u = await createUser();
    const prefs = await withGoal(u, { pausedUntil: new Date(Date.now() + 3 * D) });
    await checkin(u.patient.id, 5);
    expect(await sendWorkoutReturnIfDue(u.user.id, u.user.name, prefs)).toBe(false);
    expect(await nudges(u.user.id)).toHaveLength(0);
  });

  it('NÃO dispara com sintoma agudo (febre, falta de ar, dor) no Diário dos últimos 3 dias; sintoma comum não bloqueia', async () => {
    for (const s of ACUTE_SYMPTOMS) {
      const u = await createUser();
      const prefs = await withGoal(u);
      await checkin(u.patient.id, 5);
      await prisma.dailyLog.create({ data: { patientId: u.patient.id, date: noonUtc(addDays(brToday(), -2)), symptoms: [s], mood: 2 } });
      expect(await sendWorkoutReturnIfDue(u.user.id, u.user.name, prefs), s).toBe(false);
    }
    const u = await createUser();
    const prefs = await withGoal(u);
    await checkin(u.patient.id, 5);
    await prisma.dailyLog.create({ data: { patientId: u.patient.id, date: noonUtc(addDays(brToday(), -1)), symptoms: ['DOR_CABECA'], mood: 3 } });
    expect(await sendWorkoutReturnIfDue(u.user.id, u.user.name, prefs)).toBe(true);
  });

  it('NÃO dispara sem treino anterior (nunca treinou) nem com intervalo curto (ontem) ou longo (9 dias)', async () => {
    const nunca = await createUser();
    expect(await sendWorkoutReturnIfDue(nunca.user.id, nunca.user.name, await withGoal(nunca))).toBe(false);

    const ontem = await createUser();
    await withGoal(ontem);
    await checkin(ontem.patient.id, 1);
    expect(await sendWorkoutReturnIfDue(ontem.user.id, ontem.user.name, { goal: 3, pausedUntil: null })).toBe(false);

    const sumido = await createUser();
    await withGoal(sumido);
    await checkin(sumido.patient.id, 9);
    await checkin(sumido.patient.id, 20);
    expect(await sendWorkoutReturnIfDue(sumido.user.id, sumido.user.name, { goal: 3, pausedUntil: null })).toBe(false);
    expect(await nudges(sumido.user.id)).toHaveLength(0);
  });

  it('workoutReturnContext: último treino, treinos dos 30 dias anteriores (sem contar hoje) e sintoma agudo mais recente', async () => {
    const u = await createUser();
    await checkin(u.patient.id, 5);
    await checkin(u.patient.id, 10);
    await checkin(u.patient.id, 0); // hoje não entra nos "30 dias anteriores"
    await hc(u.patient.id, 2, 10);  // HC curto não é treino
    await prisma.dailyLog.create({ data: { patientId: u.patient.id, date: noonUtc(addDays(brToday(), -1)), symptoms: ['FALTA_AR'] } });
    const ctx = await workoutReturnContext(u.user.id);
    expect(ctx.lastWorkoutAt).toEqual(noonUtc(brToday())); // o de hoje é o último
    expect(ctx.workoutsLast30).toBe(2);
    expect(ctx.acuteSymptomAt).toEqual(noonUtc(addDays(brToday(), -1)));
    const v = await createUser();
    expect(await workoutReturnContext(v.user.id)).toEqual({ lastWorkoutAt: null, workoutsLast30: 0, acuteSymptomAt: null });
  });
});
