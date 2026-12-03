// Resumo de 30 dias para o personal/nutri (03/12/26) — E2E de GET /api/trainer-summary.
// Dono do paciente only; exame só na lista opt-in `markers` (nunca texto pronto no servidor);
// tolera tabela/coluna nova ainda ausente em produção.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { api, authHeader, resetDb, createUser, createPatient, createExam, createItem } from './helpers';
import { prisma } from '../src/prisma';

const hoje = new Date();
const diasAtras = (n: number) => new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - n, 12);
const checkin = (patientId: string, d: Date, minutes: number, kind = 'forca', effort = 'moderado', pain?: string) =>
  prisma.measurement.create({ data: { patientId, type: 'EXERCISE_MINUTES', value: minutes, unit: 'min', measuredAt: d, meta: { kind, effort, ...(pain ? { signals: { pain } } : {}), source: 'checkin' } }, select: { id: true } });
const hc = (patientId: string, type: string, d: Date, value: number, unit: string) =>
  prisma.measurement.create({ data: { patientId, type, value, unit, measuredAt: d, note: 'Health Connect' }, select: { id: true } });

async function cenario(patientId: string) {
  await checkin(patientId, diasAtras(2), 45, 'forca', 'pesado');
  await checkin(patientId, diasAtras(5), 30, 'caminhada', 'leve');
  await checkin(patientId, diasAtras(9), 50, 'forca', 'moderado', 'articular');
  await checkin(patientId, new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - 9, 18), 20, 'forca', 'limite'); // 2º treino do mesmo dia
  await hc(patientId, 'EXERCISE_MINUTES', diasAtras(2), 60, 'min'); // mesmo dia do check-in: não duplica
  await hc(patientId, 'EXERCISE_MINUTES', diasAtras(12), 25, 'min'); // só o relógio
  await checkin(patientId, diasAtras(45), 70, 'cardio', 'moderado', 'muscular'); // fora dos 30 dias
  await prisma.measurement.create({ data: { patientId, type: 'WEIGHT', value: 82.4, unit: 'kg', measuredAt: diasAtras(20) }, select: { id: true } });
  await prisma.measurement.create({ data: { patientId, type: 'WEIGHT', value: 80.6, unit: 'kg', measuredAt: diasAtras(1) }, select: { id: true } });
  await hc(patientId, 'SLEEP_MINUTES', diasAtras(1), 420, 'min');
  await hc(patientId, 'SLEEP_MINUTES', diasAtras(3), 480, 'min');
  await prisma.bodyComposition.create({ data: { patientId, measuredAt: diasAtras(4), source: 'MANUAL', weightKg: 80.8, bodyFatPct: 21.5, fatMassKg: 17.4, skeletalMuscleKg: 35.1 }, select: { id: true } });
  await prisma.dailyLog.createMany({ data: [{ patientId, date: diasAtras(1), energy: 2 }, { patientId, date: diasAtras(2), energy: 4 }, { patientId, date: diasAtras(40), energy: 1 }] });
  // Exames: um extraído (CK alto + ferritina + PSA fora da lista) e um REJEITADO (CPF divergente).
  const exame = await createExam(patientId, { title: 'Check-up', performedAt: diasAtras(15) });
  await createItem(exame.id, { name: 'CK', nameCanonical: 'CREATINO_QUINASE', valueNumeric: 182, unit: 'U/L', refLow: 30, refHigh: 170, flag: 'HIGH', isAbnormal: true });
  await createItem(exame.id, { name: 'Ferritina', nameCanonical: 'FERRITINA', valueNumeric: 48, unit: 'ng/mL', refLow: 30, refHigh: 200 });
  await createItem(exame.id, { name: 'PSA', nameCanonical: 'PSA', valueNumeric: 1.2, unit: 'ng/mL' });
  const antigo = await createExam(patientId, { title: 'Hemograma', performedAt: diasAtras(200) });
  await createItem(antigo.id, { name: 'CK', nameCanonical: 'CREATINO_QUINASE', valueNumeric: 90, unit: 'U/L', refLow: 30, refHigh: 170 }); // mais antigo: perde
  const rejeitado = await createExam(patientId, { title: 'Outro', performedAt: diasAtras(5), status: 'REJECTED' });
  await createItem(rejeitado.id, { name: 'Testosterona total', nameCanonical: 'TESTOSTERONA_TOTAL', valueNumeric: 650, unit: 'ng/dL' });
}

describe('GET /api/trainer-summary — resumo de 30 dias', () => {
  beforeEach(async () => { await resetDb(); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('exige login', async () => {
    const r = await api().get('/api/trainer-summary');
    expect(r.status).toBe(401);
  });

  it('paciente de outro usuário → 404 (igual a "não existe"), sem dado nenhum', async () => {
    const a = await createUser();
    const b = await createUser();
    await cenario(a.patient.id);
    const r = await api().get('/api/trainer-summary').query({ patientId: a.patient.id }).set(authHeader(b.token));
    expect(r.status).toBe(404);
    expect(JSON.stringify(r.body)).not.toContain('workouts');
    expect(JSON.stringify(r.body)).not.toContain('182');
    // id inventado → 404 também
    const fake = await api().get('/api/trainer-summary').query({ patientId: 'nao-existe' }).set(authHeader(b.token));
    expect(fake.status).toBe(404);
  });

  it('dono: devolve treinos, semana × meta, peso, composição, sono, diário e a lista opt-in de exames', async () => {
    const u = await createUser();
    await prisma.userUiPreference.create({ data: { userId: u.user.id, workoutGoal: 3 }, select: { id: true } });
    await cenario(u.patient.id);
    const r = await api().get('/api/trainer-summary').query({ patientId: u.patient.id }).set(authHeader(u.token));
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const s = r.body;
    expect(s.days).toBe(30);
    expect(s.goal).toBe(3);
    expect(s.workouts).toEqual({ count: 5, minutes: 170, byKind: { forca: 3, caminhada: 1, atividade: 1 }, byEffort: { pesado: 1, leve: 1, moderado: 1, limite: 1 } });
    expect(typeof s.weekDone).toBe('number');
    expect(s.weight.first.kg).toBe(82.4);
    expect(s.weight.last.kg).toBe(80.6);
    expect(s.weight.deltaKg).toBe(-1.8);
    expect(s.weight.trend4w).toBe('down');
    expect(s.bodyComposition).toEqual(expect.objectContaining({ weightKg: 80.8, skeletalMuscleKg: 35.1, bodyFatPct: 21.5, fatMassKg: 17.4 }));
    expect(s.sleepAvgMin).toBe(450);
    expect(s.sleepNights).toBe(2);
    expect(s.diary).toEqual({ days: 2, jointPainDays: 1, lowEnergyDays: 1, musclePainDays: 0 });
    // Exames: só o mais recente de cada marcador da lista; PSA e exame rejeitado nunca aparecem.
    expect(s.markers.map((m: any) => m.key)).toEqual(['CREATINO_QUINASE', 'FERRITINA']);
    expect(s.markers[0]).toMatchObject({ label: 'CK (creatino quinase)', last: { value: 182, unit: 'U/L' }, inRange: false, flag: 'HIGH' });
    expect(s.markers[1]).toMatchObject({ last: { value: 48, unit: 'ng/mL' }, inRange: true });
    expect(JSON.stringify(s)).not.toContain('PSA');
    expect(JSON.stringify(s)).not.toContain('650');
    expect(JSON.stringify(s)).not.toContain('TESTOSTERONA');
  });

  it('PRIVACIDADE: o payload não traz texto pronto; valor de exame só existe dentro de `markers`', async () => {
    const u = await createUser();
    await cenario(u.patient.id);
    const s = (await api().get('/api/trainer-summary').query({ patientId: u.patient.id }).set(authHeader(u.token))).body;
    expect(s).not.toHaveProperty('text');
    expect(s).not.toHaveProperty('shareText');
    const semMarkers = JSON.stringify({ ...s, markers: undefined });
    expect(semMarkers).not.toContain('182');
    expect(semMarkers).not.toContain('Ferritina');
    expect(semMarkers).not.toContain('48');
    expect(s.markers.map((m: any) => m.key)).toEqual(['CREATINO_QUINASE', 'FERRITINA']); // disponível para a TELA marcar — e só
  });

  it('sem patientId usa o 1º paciente do usuário; dependente do mesmo dono também vale', async () => {
    const u = await createUser();
    const dep = await createPatient(u.user.id);
    await checkin(u.patient.id, diasAtras(1), 30);
    await checkin(dep.id, diasAtras(1), 60, 'cardio');
    const r1 = await api().get('/api/trainer-summary').set(authHeader(u.token));
    expect(r1.status).toBe(200);
    expect(r1.body.workouts.count).toBe(1);
    expect(r1.body.workouts.minutes).toBe(30);
    const r2 = await api().get('/api/trainer-summary').query({ patientId: dep.id }).set(authHeader(u.token));
    expect(r2.status).toBe(200);
    expect(r2.body.workouts).toMatchObject({ count: 1, minutes: 60, byKind: { cardio: 1 } });
  });

  it('vazio honesto: sem treino e sem peso no período → count 0 e weight {}', async () => {
    const u = await createUser();
    const s = (await api().get('/api/trainer-summary').query({ patientId: u.patient.id }).set(authHeader(u.token))).body;
    expect(s.workouts).toEqual({ count: 0, byKind: {}, byEffort: {}, minutes: 0 });
    expect(s.weight).toEqual({});
    expect(s.markers).toEqual([]);
    expect(s.goal).toBeNull();
  });

  it('tabela user_ui_prefs ausente em produção (P2021) → meta null e o resumo segue (200)', async () => {
    const u = await createUser();
    await checkin(u.patient.id, diasAtras(1), 30);
    vi.spyOn(prisma.userUiPreference, 'findUnique').mockRejectedValue(Object.assign(new Error('tabela ausente'), { code: 'P2021' }));
    const r = await api().get('/api/trainer-summary').query({ patientId: u.patient.id }).set(authHeader(u.token));
    expect(r.status).toBe(200);
    expect(r.body.goal).toBeNull();
    expect(r.body.workouts.count).toBe(1);
  });
});
