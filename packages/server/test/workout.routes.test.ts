// CHECK-IN DE TREINO + SEMANA (frente FIT, 03/12/26) — routes/workout.routes.ts e a pergunta
// "treinou pesado antes da coleta?" (PATCH /exams/:id/collection-training). Dono vs. outro usuário,
// validação, um check-in por dia (o novo substitui), desfazer, payload da semana e o contexto de coleta.
import { describe, it, expect, beforeEach } from 'vitest';
import { prisma } from '../src/prisma';
import { api, authHeader, resetDb, createUser, createPatient, createExam, mintToken } from './helpers';
import { brToday } from '../src/analysis/daily-log-utils';
import { addDays, noonUtc, weekStartOf } from '../src/analysis/workout-week';

const post = (token: string, body: unknown) => api().post('/api/workout/checkin').set(authHeader(token)).send(body);
const week = (token: string, q = '') => api().get(`/api/workout/week${q}`).set(authHeader(token));
const setGoal = async (userId: string, data: { workoutGoal?: number | null; workoutPausedUntil?: Date | null }) => {
  await prisma.userUiPreference.upsert({ where: { userId }, create: { userId, ...data }, update: data });
};
const checkins = (patientId: string) =>
  prisma.measurement.findMany({ where: { patientId, type: 'EXERCISE_MINUTES' }, orderBy: { measuredAt: 'asc' } });
const hcRow = (patientId: string, date: string, minutes: number) =>
  prisma.measurement.create({ data: { patientId, type: 'EXERCISE_MINUTES', value: minutes, unit: 'min', measuredAt: noonUtc(date), note: 'Health Connect' } });

describe('POST /api/workout/checkin', () => {
  beforeEach(async () => { await resetDb(); });

  it('exige login (como as outras rotas do treino)', async () => {
    expect((await api().post('/api/workout/checkin').send({ patientId: 'x', kind: 'forca' })).status).toBe(401);
    expect((await api().get('/api/workout/week')).status).toBe(401);
    expect((await api().delete('/api/workout/checkin/abc')).status).toBe(401);
  });

  it('grava Measurement EXERCISE_MINUTES com meta do check-in e devolve a semana', async () => {
    const u = await createUser();
    await setGoal(u.user.id, { workoutGoal: 3 });
    const r = await post(u.token, { patientId: u.patient.id, kind: 'forca', effort: 'pesado', minutes: 45, signals: { sleep: 'bom', pain: 'muscular' } });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ goal: 3, done: 1, paused: false, pausedUntil: null, streakWeeks: 0, today: brToday(), measurementId: expect.any(String) });
    expect(r.body.days).toHaveLength(1);
    expect(r.body.days[0]).toMatchObject({ date: brToday(), kind: 'forca', effort: 'pesado', minutes: 45, id: r.body.measurementId });
    const rows = await checkins(u.patient.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ value: 45, unit: 'min' });
    expect(rows[0]!.meta).toEqual({ kind: 'forca', effort: 'pesado', signals: { sleep: 'bom', pain: 'muscular' }, source: 'checkin' });
    expect(brToday()).toBe(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(rows[0]!.measuredAt));
  });

  it('default: hoje, 45 min e moderado quando não vêm; sinais vazios não entram no meta', async () => {
    const u = await createUser();
    const r = await post(u.token, { patientId: u.patient.id, kind: 'caminhada', signals: {} });
    expect(r.status).toBe(201);
    const rows = await checkins(u.patient.id);
    expect(rows[0]!.value).toBe(45);
    expect(rows[0]!.meta).toEqual({ kind: 'caminhada', effort: 'moderado', source: 'checkin' });
  });

  it('validação → 400: "descanso" NÃO é kind do servidor, esforço inválido, minutos fora de 5–600, data no futuro/muito antiga/malformada, sinal inválido', async () => {
    const u = await createUser();
    const pid = u.patient.id;
    const base = { patientId: pid, kind: 'forca', effort: 'leve', minutes: 30 };
    for (const bad of [
      { ...base, kind: 'descanso' }, { ...base, kind: 'musculacao' }, { ...base, kind: undefined }, { ...base, kind: 1 },
      { ...base, effort: 'intenso' }, { ...base, effort: 3 },
      { ...base, minutes: 4 }, { ...base, minutes: 601 }, { ...base, minutes: '45' }, { ...base, minutes: true },
      { ...base, date: addDays(brToday(), 1) }, { ...base, date: addDays(brToday(), 61) }, { ...base, date: '2026-13-01' }, { ...base, date: 'ontem' }, { ...base, date: 20261203 },
      { ...base, signals: 'bom' }, { ...base, signals: { sleep: 'mais ou menos' } }, { ...base, signals: { pain: 'forte' } },
    ]) {
      const r = await post(u.token, bad);
      expect(r.status, JSON.stringify(bad)).toBe(400);
      expect(r.body.error).toEqual(expect.any(String));
    }
    expect(await checkins(pid)).toHaveLength(0);
    // limites que PASSAM: 5 e 600 min, 60 dias atrás
    expect((await post(u.token, { ...base, minutes: 5 })).status).toBe(201);
    expect((await post(u.token, { ...base, minutes: 600, date: addDays(brToday(), -60) })).status).toBe(201);
  });

  it('paciente de outra conta ou sem patientId → 404 (nunca grava em perfil alheio)', async () => {
    const a = await createUser();
    const b = await createUser();
    expect((await post(b.token, { patientId: a.patient.id, kind: 'forca', minutes: 30 })).status).toBe(404);
    expect((await post(a.token, { kind: 'forca', minutes: 30 })).status).toBe(404);
    expect(await checkins(a.patient.id)).toHaveLength(0);
    // dependente da própria conta passa
    const dep = await createPatient(a.user.id, { fullName: 'Filha' });
    expect((await post(a.token, { patientId: dep.id, kind: 'cardio', minutes: 30 })).status).toBe(201);
  });

  it('um check-in por dia: o novo SUBSTITUI o do mesmo dia e não toca no Health Connect do dia', async () => {
    const u = await createUser();
    const pid = u.patient.id;
    await hcRow(pid, brToday(), 40);
    const first = await post(u.token, { patientId: pid, kind: 'forca', minutes: 30 });
    const second = await post(u.token, { patientId: pid, kind: 'cardio', minutes: 60 });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const rows = await checkins(pid);
    expect(rows).toHaveLength(2); // 1 check-in + 1 HC
    const checkin = rows.find((r) => (r.meta as { source?: string })?.source === 'checkin')!;
    expect(checkin.id).toBe(second.body.measurementId);
    expect(checkin.meta).toMatchObject({ kind: 'cardio' });
    expect(checkin.value).toBe(60);
    expect(second.body.done).toBe(1); // HC do dia não vira um 2º treino
    expect(await prisma.measurement.findUnique({ where: { id: first.body.measurementId } })).toBeNull();
  });

  it('datas no passado entram no histórico e a sequência de semanas vem do banco (3 semanas fechadas com 2 treinos)', async () => {
    const u = await createUser();
    const pid = u.patient.id;
    await setGoal(u.user.id, { workoutGoal: 2 });
    const mon = addDays(weekStartOf(brToday()), -21); // segunda de 3 semanas atrás: 2 treinos em cada
    for (const d of [0, 2, 7, 9, 14, 16]) expect((await post(u.token, { patientId: pid, date: addDays(mon, d), kind: 'esporte', minutes: 50 })).status).toBe(201);
    const r = await week(u.token);
    expect(r.status).toBe(200);
    expect(r.body.streakWeeks).toBe(3);
    expect(r.body.done).toBe(0); // nada na semana corrente
    const rows = await checkins(pid);
    expect(rows.map((x) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(x.measuredAt))).toEqual([0, 2, 7, 9, 14, 16].map((d) => addDays(mon, d)));
  });
});

describe('GET /api/workout/week', () => {
  beforeEach(async () => { await resetDb(); });

  it('sem paciente ou patientId de outra conta → 404; sem patientId usa o titular', async () => {
    const a = await createUser();
    const b = await createUser();
    expect((await week(a.token, `?patientId=${b.patient.id}`)).status).toBe(404);
    const semPaciente = await prisma.user.create({ data: { email: 'sem-paciente@exemplo.com', name: 'Sem', passwordHash: 'x' } });
    expect((await week(mintToken(semPaciente.id))).status).toBe(404);
    expect((await week(a.token)).status).toBe(200);
    expect((await week(a.token, `?patientId=${a.patient.id}`)).status).toBe(200);
  });

  it('payload da semana: conta check-in e Health Connect ≥ 15 min, meta e pausa da conta, semana de segunda a domingo', async () => {
    const u = await createUser();
    const pid = u.patient.id;
    await setGoal(u.user.id, { workoutGoal: 3, workoutPausedUntil: new Date(Date.now() + 3 * 86400000) });
    const ws = weekStartOf(brToday()); // segunda desta semana: sempre dentro da semana e nunca no futuro
    await post(u.token, { patientId: pid, kind: 'forca', minutes: 40 });
    await hcRow(pid, ws, 50);
    await hcRow(pid, ws, 5);                        // soma no mesmo dia → 55
    if (addDays(ws, 1) <= brToday()) await hcRow(pid, addDays(ws, 1), 10); // abaixo de 15: não conta
    const r = await week(u.token);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ goal: 3, paused: true, pausedUntil: expect.any(String), weekStart: ws, today: brToday(), lastWorkoutAt: noonUtc(brToday()).toISOString() });
    expect(r.body.days.map((d: { date: string }) => d.date)).toEqual([ws, brToday()]);
    expect(r.body.days[0]).toMatchObject({ kind: 'health_connect', effort: null, minutes: 55 });
    expect(r.body.done).toBe(2);
    expect(new Date(`${ws}T12:00:00Z`).getUTCDay()).toBe(1);
  });

  it('quem não acompanha: goal null, paused false, dias só do Health Connect', async () => {
    const u = await createUser();
    await hcRow(u.patient.id, brToday(), 20);
    const r = await week(u.token);
    expect(r.body).toMatchObject({ goal: null, paused: false, pausedUntil: null, done: 1, streakWeeks: 0 });
    // pausa vencida não pausa mais
    await setGoal(u.user.id, { workoutGoal: 2, workoutPausedUntil: new Date(Date.now() - 86400000) });
    const r2 = await week(u.token);
    expect(r2.body).toMatchObject({ goal: 2, paused: false, pausedUntil: expect.any(String) });
  });
});

describe('DELETE /api/workout/checkin/:measurementId', () => {
  beforeEach(async () => { await resetDb(); });

  it('dono desfaz e a semana volta ao estado anterior', async () => {
    const u = await createUser();
    const created = await post(u.token, { patientId: u.patient.id, kind: 'forca', minutes: 45 });
    const r = await api().delete(`/api/workout/checkin/${created.body.measurementId}`).set(authHeader(u.token));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, done: 0, days: [] });
    expect(await checkins(u.patient.id)).toHaveLength(0);
  });

  it('outro usuário, linha do Health Connect, outro tipo ou id inexistente → 404 (e nada é apagado)', async () => {
    const a = await createUser();
    const b = await createUser();
    const created = await post(a.token, { patientId: a.patient.id, kind: 'forca', minutes: 45 });
    const hc = await hcRow(a.patient.id, brToday(), 60);
    const peso = await prisma.measurement.create({ data: { patientId: a.patient.id, type: 'WEIGHT', value: 80, unit: 'kg', measuredAt: new Date() } });
    expect((await api().delete(`/api/workout/checkin/${created.body.measurementId}`).set(authHeader(b.token))).status).toBe(404);
    expect((await api().delete(`/api/workout/checkin/${hc.id}`).set(authHeader(a.token))).status).toBe(404);
    expect((await api().delete(`/api/workout/checkin/${peso.id}`).set(authHeader(a.token))).status).toBe(404);
    expect((await api().delete('/api/workout/checkin/nao-existe').set(authHeader(a.token))).status).toBe(404);
    expect(await prisma.measurement.count({ where: { patientId: a.patient.id } })).toBe(3);
  });
});

describe('PATCH /api/exams/:id/collection-training — "treinou pesado antes da coleta?"', () => {
  beforeEach(async () => { await resetDb(); });

  it('exige login; dono grava yes/no/dont_know e null limpa; devolve o valor', async () => {
    expect((await api().patch('/api/exams/x/collection-training').send({ value: 'yes' })).status).toBe(401);
    const u = await createUser();
    const exam = await createExam(u.patient.id);
    for (const v of ['yes', 'no', 'dont_know']) {
      const r = await api().patch(`/api/exams/${exam.id}/collection-training`).set(authHeader(u.token)).send({ value: v });
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ ok: true, collectionTraining: v });
      expect((await prisma.exam.findUniqueOrThrow({ where: { id: exam.id } })).collectionTraining).toBe(v);
    }
    const limpa = await api().patch(`/api/exams/${exam.id}/collection-training`).set(authHeader(u.token)).send({ value: null });
    expect(limpa.body).toEqual({ ok: true, collectionTraining: null });
    // corpo sem `value` = limpar (mesmo que null)
    expect((await api().patch(`/api/exams/${exam.id}/collection-training`).set(authHeader(u.token)).send({ value: 'yes' })).status).toBe(200);
    expect((await api().patch(`/api/exams/${exam.id}/collection-training`).set(authHeader(u.token)).send({})).body.collectionTraining).toBeNull();
  });

  it('valor fora do conjunto → 400; exame de OUTRO usuário → 404 e nada muda', async () => {
    const a = await createUser();
    const b = await createUser();
    const exam = await createExam(a.patient.id);
    for (const v of ['talvez', 'YES', 1, true, '']) {
      expect((await api().patch(`/api/exams/${exam.id}/collection-training`).set(authHeader(a.token)).send({ value: v })).status).toBe(400);
    }
    expect((await api().patch(`/api/exams/${exam.id}/collection-training`).set(authHeader(b.token)).send({ value: 'yes' })).status).toBe(404);
    expect((await api().patch('/api/exams/nao-existe/collection-training').set(authHeader(a.token)).send({ value: 'yes' })).status).toBe(404);
    expect((await prisma.exam.findUniqueOrThrow({ where: { id: exam.id } })).collectionTraining).toBeNull();
  });
});
