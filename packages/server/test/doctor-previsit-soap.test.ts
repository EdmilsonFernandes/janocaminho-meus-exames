import { describe, it, expect, beforeEach, vi } from 'vitest';
import { prisma } from '../src/prisma';
import { api, createUser, createExam, createItem, createDoctor, resetDb } from './helpers';

const authH = (t: string) => ({ Authorization: `Bearer ${t}` });
// CRM numérico único: o cadastro valida/canoniza "numero-UF" (só dígitos — revisão final do KYC, I7); o sufixo de um id
// base36 trazia letras e virava CRM inválido.
let crmSeq = 47000;
const nextCrm = () => `${crmSeq++}-SP`;

// Helper: cria user+patient+exam+item + doctor+share → devolve { patientId, doctorToken }
async function mkDoctor() {
  const n = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  return createDoctor({ email: `doc-${n}@exemplo.com`, crm: nextCrm() });
}
async function setupPatientWithDoctor(opts: { item?: Parameters<typeof createItem>[1] } = {}) {
  const { patient } = await createUser();
  await createItem((await createExam(patient.id)).id, opts.item ?? { nameCanonical: 'GLICEMIA', valueNumeric: 168, unit: 'mg/dL', isAbnormal: true, flag: 'HIGH' });
  const { doctor, token } = await mkDoctor();
  await prisma.doctorShare.create({ data: { doctorId: doctor.id, patientId: patient.id, scopes: ['exams', 'alerts', 'summary'], active: true } });
  return { patientId: patient.id, token };
}

describe('Doctor: Pre-Consulta (GET /pre-visit)', () => {
  beforeEach(async () => { await resetDb(); });

  it('retorna brief com topIssues + score + markers', async () => {
    const { patientId, token } = await setupPatientWithDoctor();
    const r = await api().get(`/api/doctor/patients/${patientId}/pre-visit`).set(authH(token));
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.topIssues)).toBe(true);
    expect(r.body.markers).toBeGreaterThan(0);
    expect(r.body.score).not.toBe(null);
  });

  it('inclui patientQuestions vazias quando nao ha chat', async () => {
    const { patientId, token } = await setupPatientWithDoctor();
    const r = await api().get(`/api/doctor/patients/${patientId}/pre-visit`).set(authH(token));
    expect(r.body.patientQuestions).toEqual([]);
    expect(r.body.lastVisit).toBe(null);
  });

  it('sem share -> 403', async () => {
    const { patient } = await createUser();
    const { token } = await mkDoctor();
    const r = await api().get(`/api/doctor/patients/${patient.id}/pre-visit`).set(authH(token));
    expect(r.status).toBe(403);
  });

  it('sem auth -> 401', async () => {
    const { patientId } = await setupPatientWithDoctor();
    const r = await api().get(`/api/doctor/patients/${patientId}/pre-visit`);
    expect(r.status).toBe(401);
  });
});

describe('Doctor: SOAP (POST /soap)', () => {
  beforeEach(async () => { await resetDb(); });

  it('gera SOAP com IA mockada (contentMd com secoes)', async () => {
    const { patientId, token } = await setupPatientWithDoctor();
    const r = await api().post(`/api/doctor/patients/${patientId}/soap`).set(authH(token));
    expect(r.status).toBe(201);
    expect(r.body.contentMd).toBeTruthy();
    expect(r.body.contentMd).toContain('Subjetivo');
    expect(r.body.contentMd).toContain('Plano');
  });

  it('sem exames extraidos -> 400 (generateSoap rejeita)', async () => {
    const { patient } = await createUser();
    const { doctor, token } = await mkDoctor();
    await prisma.doctorShare.create({ data: { doctorId: doctor.id, patientId: patient.id, scopes: ['exams'], active: true } });
    const { generateSoap } = await import('../src/analysis/doctor-soap');
    vi.mocked(generateSoap).mockRejectedValueOnce(Object.assign(new Error('Sem exames'), { status: 400 }));
    const r = await api().post(`/api/doctor/patients/${patient.id}/soap`).set(authH(token));
    expect(r.status).toBe(400);
  });

  it('sem share -> 403', async () => {
    const { patient } = await createUser();
    const { token } = await mkDoctor();
    const r = await api().post(`/api/doctor/patients/${patient.id}/soap`).set(authH(token));
    expect(r.status).toBe(403);
  });
});

// Rascunho reaproveitado (04/12/26): sem exame novo, o servidor devolve o SOAP salvo — não chama a
// IA de novo nem gasta a cota do médico. Exame novo ou `force` geram de novo.
describe('Doctor: SOAP reaproveitado quando nada mudou', () => {
  beforeEach(async () => { await resetDb(); });

  it('2ª chamada devolve o salvo (cached), sem chamar a IA e sem gastar cota; force e exame novo geram de novo', async () => {
    const { generateSoap } = await import('../src/analysis/doctor-soap');
    const spy = vi.mocked(generateSoap);
    const { patientId, token } = await setupPatientWithDoctor();
    const used = async () => (await api().get('/api/doctor/me/plan').set(authH(token))).body.freeUsed;

    const before = spy.mock.calls.length;
    const first = await api().post(`/api/doctor/patients/${patientId}/soap`).set(authH(token)).send({});
    expect(first.status).toBe(201);
    expect(first.body.cached).toBe(false);
    expect(await used()).toBe(1);

    const second = await api().post(`/api/doctor/patients/${patientId}/soap`).set(authH(token)).send({});
    expect(second.status).toBe(200);
    expect(second.body.cached).toBe(true);
    expect(second.body.contentMd).toBe(first.body.contentMd);
    expect(second.body.generatedAt).toBeTruthy();
    expect(spy.mock.calls.length - before).toBe(1);
    expect(await used()).toBe(1);

    const forced = await api().post(`/api/doctor/patients/${patientId}/soap`).set(authH(token)).send({ force: true });
    expect(forced.status).toBe(201);
    expect(spy.mock.calls.length - before).toBe(2);
    expect(await used()).toBe(2);

    // chega um exame novo → o salvo deixa de valer
    await new Promise((r) => setTimeout(r, 20));
    await createItem((await createExam(patientId)).id, { nameCanonical: 'TSH', valueNumeric: 9, unit: 'mUI/L', isAbnormal: true, flag: 'HIGH' });
    const afterExam = await api().post(`/api/doctor/patients/${patientId}/soap`).set(authH(token)).send({});
    expect(afterExam.status).toBe(201);
    expect(afterExam.body.cached).toBe(false);
    expect(spy.mock.calls.length - before).toBe(3);
  });

  it('rascunho antigo (sem a marca de versão) não é reaproveitado', async () => {
    const { patientId, token } = await setupPatientWithDoctor();
    await new Promise((r) => setTimeout(r, 20));
    await prisma.aiAnalysis.create({ data: { patientId, examId: null, type: 'SUMMARY', userMessage: 'doctor:soap', contentMd: 'Não posso montar um plano para o médico.' } });
    const kind = (await import('../src/utils/analysisDoc')).DOC_KIND.SOAP;
    await prisma.aiAnalysis.updateMany({ where: { patientId }, data: { userMessage: kind } });
    const r = await api().post(`/api/doctor/patients/${patientId}/soap`).set(authH(token)).send({});
    expect(r.status).toBe(201);
    expect(r.body.contentMd).toContain('Subjetivo');
  });

  it('sem compartilhamento não devolve o salvo de outro médico', async () => {
    const { patientId, token } = await setupPatientWithDoctor();
    await api().post(`/api/doctor/patients/${patientId}/soap`).set(authH(token)).send({});
    const outsider = await mkDoctor();
    const r = await api().post(`/api/doctor/patients/${patientId}/soap`).set(authH(outsider.token)).send({});
    expect(r.status).toBe(403);
  });
});
