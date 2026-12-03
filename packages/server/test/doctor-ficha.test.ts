// Ficha da Consulta (03/12/26) — o que a frente DOC mudou no /pre-visit e o timeseries em lote:
//  1. `/pre-visit` devolve também o que MELHOROU/NORMALIZOU (campo `improved`), sem cortar topIssues;
//  2. `/pre-visit` devolve a creatinina mais recente (mesmo "normal") + idade/sexo p/ a TFGe — só
//     com scope 'exams' e respeitando o recorte examIds (o endpoint em si vale p/ qualquer share);
//  3. `GET /items/timeseries-batch` = N chamadas individuais em 1 (mesmo resultado), mesmo guard.
import { describe, it, expect, beforeEach } from 'vitest';
import { prisma } from '../src/prisma';
import { api, createUser, createExam, createItem, createDoctor, resetDb } from './helpers';

const authH = (t: string) => ({ Authorization: `Bearer ${t}` });
// CRM numérico único (o cadastro canoniza "numero-UF"); sufixo base36 trazia letras → CRM inválido.
let crmSeq = 49000;
const nextCrm = () => `${crmSeq++}-SP`;
const mkDoctor = () => {
  const n = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  return createDoctor({ email: `doc-${n}@exemplo.com`, crm: nextCrm() });
};
const daysAgo = (d: number) => new Date(Date.now() - d * 86400000);

/** Paciente com 2 exames: LDL 156→98 (normalizou), HbA1c 7,1→8,3 (piorou), creatinina 1,05 "normal". */
async function setup(opts: { scopes?: string[]; examIds?: string[]; withCreat?: boolean } = {}) {
  const { patient } = await createUser();
  await prisma.patient.update({ where: { id: patient.id }, data: { dateOfBirth: new Date('1952-05-10'), gender: 'female' } });
  const older = await createExam(patient.id, { title: 'Exame antigo', performedAt: daysAgo(200), sha: `a-${patient.id}` });
  const newer = await createExam(patient.id, { title: 'Exame recente', performedAt: daysAgo(20), sha: `b-${patient.id}` });
  await createItem(older.id, { name: 'LDL', nameCanonical: 'LDL', valueNumeric: 156, unit: 'mg/dL', refLow: 0, refHigh: 100, isAbnormal: true, flag: 'HIGH' });
  await createItem(newer.id, { name: 'LDL', nameCanonical: 'LDL', valueNumeric: 98, unit: 'mg/dL', refLow: 0, refHigh: 100 });
  await createItem(older.id, { name: 'HEMOGLOBINA GLICADA', nameCanonical: 'HEMOGLOBINA GLICADA', valueNumeric: 7.1, unit: '%', refLow: 4, refHigh: 5.7, isAbnormal: true, flag: 'HIGH' });
  await createItem(newer.id, { name: 'HEMOGLOBINA GLICADA', nameCanonical: 'HEMOGLOBINA GLICADA', valueNumeric: 8.3, unit: '%', refLow: 4, refHigh: 5.7, isAbnormal: true, flag: 'HIGH' });
  const creat = opts.withCreat === false ? null : await createItem(newer.id, { name: 'CREATININA', nameCanonical: 'CREATININA', valueNumeric: 1.05, unit: 'mg/dL', refLow: 0.4, refHigh: 1.3 });
  const { doctor, token } = await mkDoctor();
  await prisma.doctorShare.create({ data: { doctorId: doctor.id, patientId: patient.id, scopes: opts.scopes ?? ['exams', 'alerts', 'summary'], ...(opts.examIds ? { examIds: opts.examIds } : {}), active: true } });
  return { patientId: patient.id, token, older, newer, creat };
}

describe('Doctor Ficha — /pre-visit: melhorou entra na resposta (03/12/26)', () => {
  beforeEach(async () => { await resetDb(); });

  it('improved traz o que normalizou (antes→agora, unidade, laudo) sem reduzir topIssues', async () => {
    const { patientId, token, newer } = await setup();
    const r = await api().get(`/api/doctor/patients/${patientId}/pre-visit`).set(authH(token));
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.improved)).toBe(true);
    const ldl = r.body.improved.find((x: any) => x.name === 'LDL');
    expect(ldl).toBeTruthy();
    expect(ldl.direction).toBe('normalizou');
    expect(ldl.prev).toBe(156);
    expect(ldl.last).toBe(98);
    expect(ldl.unit).toBe('mg/dL');
    expect(ldl.examId).toBe(newer.id);
    // o que piorou continua onde estava
    expect(r.body.topIssues.find((x: any) => x.name === 'HEMOGLOBINA GLICADA')?.direction).toBe('piorou');
    // e não vira "melhorou" por engano
    expect(r.body.improved.find((x: any) => x.name === 'HEMOGLOBINA GLICADA')).toBeUndefined();
  });

  it('improved é [] quando só há um resultado de cada marcador', async () => {
    const { patient } = await createUser();
    const ex = await createExam(patient.id);
    await createItem(ex.id, { nameCanonical: 'GLICEMIA', valueNumeric: 168, unit: 'mg/dL', isAbnormal: true, flag: 'HIGH' });
    const { doctor, token } = await mkDoctor();
    await prisma.doctorShare.create({ data: { doctorId: doctor.id, patientId: patient.id, scopes: ['exams'], active: true } });
    const r = await api().get(`/api/doctor/patients/${patient.id}/pre-visit`).set(authH(token));
    expect(r.status).toBe(200);
    expect(r.body.improved).toEqual([]);
  });
});

describe('Doctor Ficha — /pre-visit: creatinina p/ TFGe universal', () => {
  beforeEach(async () => { await resetDb(); });

  it('devolve a creatinina "normal" mais recente, com data, laudo e idade/sexo do cadastro', async () => {
    const { patientId, token, newer, creat } = await setup();
    const r = await api().get(`/api/doctor/patients/${patientId}/pre-visit`).set(authH(token));
    expect(r.status).toBe(200);
    expect(r.body.creatinine).toMatchObject({ id: creat!.id, examId: newer.id, nameCanonical: 'CREATININA', valueNumeric: 1.05, unit: 'mg/dL', examTitle: 'Exame recente' });
    expect(new Date(r.body.creatinine.performedAt).getTime()).toBe(newer.performedAt.getTime());
    expect(r.body.patient).toEqual({ age: expect.any(Number), gender: 'female' });
    expect(r.body.patient.age).toBeGreaterThanOrEqual(73);
  });

  it('sem creatinina no recorte compartilhado → creatinine null (sem inventar)', async () => {
    const { patientId, token } = await setup({ withCreat: false });
    const r = await api().get(`/api/doctor/patients/${patientId}/pre-visit`).set(authH(token));
    expect(r.status).toBe(200);
    expect(r.body.creatinine).toBeNull();
  });

  it('share sem scope exams: creatinine NÃO vaza (o brief segue com improved)', async () => {
    const { patientId, token } = await setup({ scopes: ['alerts'] });
    const r = await api().get(`/api/doctor/patients/${patientId}/pre-visit`).set(authH(token));
    expect(r.status).toBe(200);
    expect(r.body.creatinine).toBeNull();
    expect(r.body.patient).toEqual({ age: expect.any(Number), gender: 'female' });
    expect(Array.isArray(r.body.improved)).toBe(true);
  });

  it('respeita examIds: creatinina de exame fora do recorte não aparece', async () => {
    const { patientId, token, older } = await setup({ examIds: [] });
    // recorte = só o exame antigo (que não tem creatinina)
    await prisma.doctorShare.updateMany({ where: { patientId }, data: { examIds: [older.id] } });
    const r = await api().get(`/api/doctor/patients/${patientId}/pre-visit`).set(authH(token));
    expect(r.status).toBe(200);
    expect(r.body.creatinine).toBeNull();
  });
});

describe('Doctor Ficha — GET /items/timeseries-batch (séries em 1 chamada)', () => {
  beforeEach(async () => { await resetDb(); });

  it('mesmo resultado das chamadas individuais, por nome', async () => {
    const { patientId, token } = await setup();
    const names = ['LDL', 'HEMOGLOBINA GLICADA', 'CREATININA'];
    const batch = await api().get(`/api/doctor/patients/${patientId}/items/timeseries-batch?names=${encodeURIComponent(names.join(','))}`).set(authH(token));
    expect(batch.status).toBe(200);
    expect(Object.keys(batch.body.series).sort()).toEqual([...names].sort());
    const expectedPoints: Record<string, number> = { LDL: 2, 'HEMOGLOBINA GLICADA': 2, CREATININA: 1 }; // creatinina só no exame recente
    for (const n of names) {
      const single = await api().get(`/api/doctor/patients/${patientId}/items/timeseries?nameCanonical=${encodeURIComponent(n)}`).set(authH(token));
      expect(single.status).toBe(200);
      expect(batch.body.series[n]).toEqual(single.body);
      expect(batch.body.series[n].points).toHaveLength(expectedPoints[n]);
    }
    expect(batch.body.series.LDL.points.map((p: any) => p.valueNumeric)).toEqual([156, 98]);
    expect(batch.body.series.LDL.unit).toBe('mg/dL');
  });

  it('aceita names repetido (?names=A&names=B), ignora vazios e nome sem ponto vem como série vazia', async () => {
    const { patientId, token } = await setup();
    const r = await api().get(`/api/doctor/patients/${patientId}/items/timeseries-batch?names=LDL&names=&names=TSH`).set(authH(token));
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.series).sort()).toEqual(['LDL', 'TSH']);
    expect(r.body.series.TSH.points).toEqual([]);
    expect(r.body.series.LDL.points).toHaveLength(2);
  });

  it('sem names → 400', async () => {
    const { patientId, token } = await setup();
    const r = await api().get(`/api/doctor/patients/${patientId}/items/timeseries-batch`).set(authH(token));
    expect(r.status).toBe(400);
  });

  it('escopo ausente → 403 (não vaza série)', async () => {
    const { patientId, token } = await setup({ scopes: ['alerts'] });
    const r = await api().get(`/api/doctor/patients/${patientId}/items/timeseries-batch?names=LDL`).set(authH(token));
    expect(r.status).toBe(403);
  });

  it('sem share → 403 · sem auth → 401', async () => {
    const { patient } = await createUser();
    const { token } = await mkDoctor();
    const noShare = await api().get(`/api/doctor/patients/${patient.id}/items/timeseries-batch?names=LDL`).set(authH(token));
    expect(noShare.status).toBe(403);
    const { patientId } = await setup();
    const noAuth = await api().get(`/api/doctor/patients/${patientId}/items/timeseries-batch?names=LDL`);
    expect(noAuth.status).toBe(401);
  });

  it('respeita examIds: ponto de exame fora do recorte não entra', async () => {
    const { patientId, token, newer } = await setup();
    await prisma.doctorShare.updateMany({ where: { patientId }, data: { examIds: [newer.id] } });
    const r = await api().get(`/api/doctor/patients/${patientId}/items/timeseries-batch?names=LDL`).set(authH(token));
    expect(r.status).toBe(200);
    expect(r.body.series.LDL.points.map((p: any) => p.valueNumeric)).toEqual([98]);
  });
});
