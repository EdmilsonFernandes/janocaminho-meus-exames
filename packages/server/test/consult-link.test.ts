// Frente LINK (03/12/26) — "Mostrar na consulta": link temporário + PIN da Ficha de Consulta
// (rotas /api/consult-links e /api/public/consult) e QR permanente do médico (doctor-invite).
// Segurança em primeiro lugar: token só como hash no banco, payload mínimo, lockout do PIN,
// revogação imediata, PDF só de exame da ficha e AuditLog em cada abertura.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { api, authHeader, resetDb, createUser, createPatient, createExam, createItem, createDoctor } from './helpers';
import { prisma } from '../src/prisma';
import { resolveExamFile } from '../src/utils/storage';
import { hashConsultToken, hashConsultPin, LOCKOUT_MAX_ERRORS } from '../src/utils/consultLink';
import { buildConsultFicha, cleanAllergy, splitConditions, bpSummaryOf, weightOf, changesOf, firstNameOf } from '../src/analysis/consult-ficha';
import { computeMarkerState, type ItemRow } from '../src/analysis/health-state';

const BASE = '/api/consult-links';
const PUB = '/api/public/consult';
const H24 = 24 * 3_600_000;

/** Cria um link pelo caminho real e devolve a resposta 201. */
async function newLink(token: string, body: Record<string, unknown> = {}) {
  const r = await api().post(BASE).set(authHeader(token)).send(body);
  expect(r.status).toBe(201);
  return r.body as { id: string; token: string; url: string; pin: string; expiresAt: string; includeQuestions: boolean };
}

const unlock = async (token: string, pin: string) => api().post(`${PUB}/${token}/unlock`).send({ pin });

describe('consult-link: criar, listar e revogar (paciente autenticado)', () => {
  beforeEach(async () => { await resetDb(); });

  it('sem login → 401; cria link com token opaco, PIN de 6 dígitos e validade padrão de 24 h', async () => {
    expect((await api().post(BASE).send({})).status).toBe(401);
    const { token: userToken } = await createUser();
    const r = await api().post(BASE).set(authHeader(userToken)).send({});
    expect(r.status).toBe(201);
    const b = r.body;
    expect(b.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(b.pin).toMatch(/^\d{6}$/);
    expect(b.url).toContain(`/#/consulta/${b.token}`);
    const ttl = new Date(b.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(H24 - 60_000);
    expect(ttl).toBeLessThanOrEqual(H24);
    expect(b.includeQuestions).toBe(false);
    // banco guarda SÓ os hashes — nem token nem PIN crus
    const row = await prisma.consultLink.findUnique({ where: { id: b.id } });
    expect(row?.tokenHash).toBe(hashConsultToken(b.token));
    expect(row?.pinHash).toBe(hashConsultPin(b.pin, row!.tokenHash));
    expect(JSON.stringify(row)).not.toContain(b.token);
    expect(JSON.stringify(row)).not.toContain(b.pin);
    // AuditLog da criação pelo usuário
    const log = await prisma.auditLog.findFirst({ where: { action: 'CONSULT_LINK_CREATE', targetId: b.id } });
    expect(log?.actorType).toBe('USER');
    expect(log?.actorId).not.toBeNull();
  });

  it('validade: 4 h e 72 h aceitos; qualquer outro valor → 400; PIN fora de 6 dígitos → 400', async () => {
    const { token } = await createUser();
    for (const [hours, ms] of [[4, 4], [72, 72]] as const) {
      const r = await api().post(BASE).set(authHeader(token)).send({ hours });
      expect(r.status).toBe(201);
      const ttl = new Date(r.body.expiresAt).getTime() - Date.now();
      expect(ttl).toBeGreaterThan(ms * 3_600_000 - 60_000);
      expect(ttl).toBeLessThanOrEqual(ms * 3_600_000);
    }
    for (const hours of [5, 0, 100, -24, 'amanhã', true]) {
      const r = await api().post(BASE).set(authHeader(token)).send({ hours });
      expect(r.status).toBe(400);
    }
    const badPin = await api().post(BASE).set(authHeader(token)).send({ pin: '12345' });
    expect(badPin.status).toBe(400);
    const ownPin = await api().post(BASE).set(authHeader(token)).send({ pin: '975310' });
    expect(ownPin.status).toBe(201);
    expect(ownPin.body.pin).toBe('975310');
  });

  it('máximo de 5 links ativos por paciente: o 6º → 409; vencido/revogado não conta', async () => {
    const { token } = await createUser();
    const created = [];
    for (let i = 0; i < 5; i++) created.push(await newLink(token));
    const sixth = await api().post(BASE).set(authHeader(token)).send({});
    expect(sixth.status).toBe(409);
    expect(sixth.body.code).toBe('CONSULT_LINK_LIMIT');
    // vence um link e revoga outro → cabem 2 novos
    await prisma.consultLink.update({ where: { id: created[0].id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await api().delete(`${BASE}/${created[1].id}`).set(authHeader(token))).status).toBe(200);
    expect((await newLink(token)).id).toBeTruthy();
    expect((await newLink(token)).id).toBeTruthy();
    expect((await api().post(BASE).set(authHeader(token)).send({})).status).toBe(409);
  });

  it('patientId de outra conta → 404; sem paciente → 400; dependente próprio funciona', async () => {
    const { user, token, patient } = await createUser({ name: 'Maria Silva' });
    const other = await createUser();
    expect((await api().post(BASE).set(authHeader(other.token)).send({ patientId: patient.id })).status).toBe(404);
    const dep = await createPatient(user.id, { fullName: 'João Silva' });
    const r = await api().post(BASE).set(authHeader(token)).send({ patientId: dep.id });
    expect(r.status).toBe(201);
    const row = await prisma.consultLink.findUnique({ where: { id: r.body.id }, select: { patientId: true } });
    expect(row?.patientId).toBe(dep.id);
  });

  it('lista só links ativos, sem token, com nome curto, acessos e flag de perguntas;patientId alheio → 404', async () => {
    const { token, patient } = await createUser({ name: 'Maria Silva' });
    const a = await newLink(token, { includeQuestions: true });
    const b = await newLink(token);
    await prisma.consultLink.update({ where: { id: b.id }, data: { revokedAt: new Date() } });
    const r = await api().get(BASE).set(authHeader(token));
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(1);
    const item = r.body.items[0];
    expect(item.id).toBe(a.id);
    expect(item.patientFirstName).toBe('Maria');
    expect(item.hasPin).toBe(true);
    expect(item.includeQuestions).toBe(true);
    expect(item.accessCount).toBe(0);
    expect(item.lastAccessAt).toBeNull();
    expect(JSON.stringify(r.body.items)).not.toContain(a.token);
    expect(Object.keys(item)).not.toContain('token');
    expect(Object.keys(item)).not.toContain('pin');
    const filtered = await api().get(BASE).set(authHeader(token)).query({ patientId: patient.id });
    expect(filtered.body.items).toHaveLength(1);
    const stranger = await createUser();
    expect((await api().get(BASE).set(authHeader(stranger.token)).query({ patientId: patient.id })).status).toBe(404);
  });

  it('revogar é do dono, em 1 toque e idempotente; link alheio → 404; depois vira 410 na rota pública', async () => {
    const { token } = await createUser();
    const link = await newLink(token);
    const stranger = await createUser();
    expect((await api().delete(`${BASE}/${link.id}`).set(authHeader(stranger.token))).status).toBe(404);
    expect((await api().delete(`${BASE}/${link.id}`).set(authHeader(token))).status).toBe(200);
    expect((await api().delete(`${BASE}/${link.id}`).set(authHeader(token))).status).toBe(200);
    expect((await prisma.consultLink.findUnique({ where: { id: link.id }, select: { revokedAt: true } }))?.revokedAt).toBeInstanceOf(Date);
    const meta = await api().get(`${PUB}/${link.token}`);
    expect(meta.status).toBe(410);
    expect(meta.body.code).toBe('LINK_REVOKED');
    expect(await prisma.auditLog.count({ where: { action: 'CONSULT_LINK_REVOKE', targetId: link.id } })).toBe(1);
  });
});

describe('consult-link: rota pública — metadados, unlock e lockout', () => {
  beforeEach(async () => { await resetDb(); });

  it('token inválido (formato ou inexistente) → 404; válido → metadados mínimos com no-store', async () => {
    const { token } = await createUser({ name: 'Maria Silva' });
    const link = await newLink(token);
    expect((await api().get(`${PUB}/nao-e-token`)).status).toBe(404);
    const bogus = 'A'.repeat(43);
    expect((await api().get(`${PUB}/${bogus}`)).status).toBe(404);
    const r = await api().get(`${PUB}/${link.token}`);
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.body).toMatchObject({ hasPin: true, patientFirstName: 'Maria', locked: false, attemptsLeft: LOCKOUT_MAX_ERRORS });
    expect(new Date(r.body.expiresAt).toISOString()).toBe(link.expiresAt);
    // nada de dado de saúde nos metadados
    expect(JSON.stringify(r.body)).not.toMatch(/Silva|cpf|phone|allerg/i);
  });

  it('link expirado → 410 em metadados e unlock', async () => {
    const { token } = await createUser();
    const link = await newLink(token);
    await prisma.consultLink.update({ where: { id: link.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const meta = await api().get(`${PUB}/${link.token}`);
    expect(meta.status).toBe(410);
    expect(meta.body.code).toBe('LINK_EXPIRED');
    expect(meta.body.error).toMatch(/peça ao paciente para gerar um novo/i);
    expect((await unlock(link.token, link.pin)).status).toBe(410);
  });

  it('unlock: sem PIN → 401 PIN_REQUIRED; PIN errado → 401 com tentativas restantes; certo → accessToken + payload + AuditLog', async () => {
    const { token } = await createUser({ name: 'Maria Silva' });
    const link = await newLink(token);
    const none = await unlock(link.token, '');
    expect(none.status).toBe(401);
    expect(none.body.code).toBe('PIN_REQUIRED');
    expect(none.body.attemptsLeft).toBe(LOCKOUT_MAX_ERRORS);
    const wrongPin = link.pin === '000000' ? '000001' : '000000';
    const wrong = await unlock(link.token, wrongPin);
    expect(wrong.status).toBe(401);
    expect(wrong.body.code).toBe('PIN_WRONG');
    expect(wrong.body.attemptsLeft).toBe(LOCKOUT_MAX_ERRORS - 1);
    const ok = await unlock(link.token, link.pin);
    expect(ok.status).toBe(200);
    expect(ok.body.accessToken).toMatch(/^\d+\.[q-]\.[A-Za-z0-9_-]+$/);
    expect(ok.body.payload.patient.firstName).toBe('Maria');
    expect(ok.headers['cache-control']).toBe('no-store');
    const row = await prisma.consultLink.findUnique({ where: { id: link.id }, select: { accessCount: true, lastAccessAt: true } });
    expect(row?.accessCount).toBe(1);
    expect(row?.lastAccessAt).toBeInstanceOf(Date);
    const view = await prisma.auditLog.findFirst({ where: { action: 'CONSULT_LINK_VIEW', targetId: link.id } });
    expect(view?.actorType).toBe('SYSTEM'); // abertura anônima: não é usuário nem médico
    expect(view?.targetType).toBe('CONSULT_LINK');
    expect((view?.after as { kind?: string; patientId?: string })?.kind).toBe('unlock');
    expect((view?.after as { patientId?: string })?.patientId).toBeTruthy();
    expect(await prisma.auditLog.count({ where: { action: 'CONSULT_LINK_PIN_FAILED', targetId: link.id } })).toBe(1);
  });

  it(`8 PINs errados do mesmo link em 15 min → 429 (mesmo com o PIN certo depois)`, async () => {
    const { token } = await createUser();
    const link = await newLink(token);
    const wrongPin = link.pin === '000000' ? '000001' : '000000';
    for (let i = 1; i < LOCKOUT_MAX_ERRORS; i++) {
      const r = await unlock(link.token, wrongPin);
      expect(r.status).toBe(401);
      expect(r.body.attemptsLeft).toBe(LOCKOUT_MAX_ERRORS - i);
    }
    const eighth = await unlock(link.token, wrongPin);
    expect(eighth.status).toBe(429);
    expect(eighth.body.code).toBe('PIN_LOCKED');
    expect(eighth.body.retryAfterSec).toBeGreaterThan(0);
    const rightNow = await unlock(link.token, link.pin);
    expect(rightNow.status).toBe(429);
    const meta = await api().get(`${PUB}/${link.token}`);
    expect(meta.body.locked).toBe(true);
    expect(meta.body.attemptsLeft).toBe(0);
    // outro link não é afetado
    const other = await newLink(token);
    expect((await unlock(other.token, other.pin)).status).toBe(200);
  });

  it('PIN certo zera o contador de erros', async () => {
    const { token } = await createUser();
    const link = await newLink(token);
    const wrongPin = link.pin === '000000' ? '000001' : '000000';
    await unlock(link.token, wrongPin);
    await unlock(link.token, wrongPin);
    expect((await unlock(link.token, link.pin)).status).toBe(200);
    expect((await unlock(link.token, wrongPin)).body.attemptsLeft).toBe(LOCKOUT_MAX_ERRORS - 1);
  });
});

describe('consult-link: ficha e PDF por accessToken', () => {
  beforeEach(async () => { await resetDb(); });

  async function unlockedWithExams() {
    const { token, patient } = await createUser({ name: 'Maria Silva' });
    await prisma.patient.update({
      where: { id: patient.id },
      data: { dateOfBirth: new Date('1950-05-10'), gender: 'female', allergies: 'Penicilina; AAS', clinicalProfile: 'Hipertensão, diabetes tipo 2', heightCm: 160, phone: '11999998888', photoUrl: 'foto.jpg' },
    });
    const exam = await createExam(patient.id, { title: 'Hemograma', performedAt: new Date('2026-10-01') });
    await createItem(exam.id, { name: 'HEMOGLOBINA GLICADA', nameCanonical: 'HEMOGLOBINA_GLICADA', valueNumeric: 8.5, unit: '%', refLow: 4, refHigh: 6, flag: 'HIGH', isAbnormal: true });
    await createItem(exam.id, { name: 'CREATININA', nameCanonical: 'CREATININA', valueNumeric: 1.1, unit: 'mg/dL', refLow: 0.6, refHigh: 1.3 });
    const link = await newLink(token);
    const ok = await unlock(link.token, link.pin);
    expect(ok.status).toBe(200);
    return { userToken: token, patient, exam, link, access: ok.body.accessToken as string, payload: ok.body.payload };
  }

  it('ficha sem access → 401; access forjado → 401; access certo → 200 com payload', async () => {
    const { link, access, payload } = await unlockedWithExams();
    const none = await api().get(`${PUB}/${link.token}/ficha`);
    expect(none.status).toBe(401);
    expect(none.body.code).toBe('ACCESS_REQUIRED');
    expect((await api().get(`${PUB}/${link.token}/ficha`).query({ access: `${access.slice(0, -3)}xxx` })).status).toBe(401);
    const r = await api().get(`${PUB}/${link.token}/ficha`).query({ access });
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.payload.patient.firstName).toBe('Maria');
    expect(r.body.payload.patient.age).toBe(76);
    expect(r.body.payload.patient.sex).toBe('female');
    // conteúdo da ficha: alergia, condições, alterados com data, índice TFGe com data
    expect(r.body.payload.allergies).toBe('Penicilina; AAS');
    expect(r.body.payload.conditions).toEqual(['Hipertensão', 'Diabetes tipo 2']);
    expect(r.body.payload.abnormal.map((m: { nameCanonical: string }) => m.nameCanonical)).toEqual(['HEMOGLOBINA_GLICADA']);
    expect(r.body.payload.abnormal[0].at).toBe('2026-10-01T00:00:00.000Z');
    expect(r.body.payload.abnormal[0].examId).toBeTruthy();
    const egfr = r.body.payload.indices.find((i: { key: string }) => i.key === 'egfr');
    expect(egfr?.value).toBeGreaterThan(0);
    expect(egfr?.at).toBe('2026-10-01T00:00:00.000Z');
    expect(r.body.payload.exams.map((e: { title: string }) => e.title)).toEqual(['Hemograma']);
    expect(r.body.payload.questions).toEqual([]);
    expect(payload.patient.firstName).toBe('Maria');
    expect(await prisma.auditLog.count({ where: { action: 'CONSULT_LINK_VIEW', targetId: link.id } })).toBe(2);
  });

  it('payload MÍNIMO: nunca CPF, telefone, e-mail, endereço, foto, sobrenome ou token do link', async () => {
    const { token, link, access } = await unlockedWithExams();
    const raw = JSON.stringify((await api().get(`${PUB}/${link.token}/ficha`).query({ access })).body);
    for (const needle of ['11999998888', 'foto.jpg', 'Silva', 'cpf', 'Cpf', 'phone', 'email', 'photoUrl', 'address', link.token, token]) {
      expect(raw).not.toContain(needle);
    }
    const row = await prisma.patient.findUnique({ where: { id: (await prisma.consultLink.findUnique({ where: { id: link.id }, select: { patientId: true } }))!.patientId }, select: { cpfLast4: true, cpfEncrypted: true } });
    expect(row?.cpfEncrypted).toBeTruthy(); // o paciente TEM cpf cifrado — e ele não vaza
  });

  it('perguntas do paciente: fora por padrão; entram só quando o paciente marcou', async () => {
    const { userToken, patient, link, access } = await unlockedWithExams();
    const doc = await prisma.doctor.create({ data: { name: 'Dr Pergunta', crm: '55555-RJ', email: 'pergunta@exemplo.com', passwordHash: 'x' }, select: { id: true } });
    const med = await prisma.medication.create({ data: { patientId: patient.id, name: 'Losartana', dosage: '50 mg', frequency: '1× dia' }, select: { id: true } });
    await prisma.doctorQuestion.create({ data: { patientId: patient.id, doctorId: doc.id, subject: 'Posso tomar com alimentos?', status: 'open' }, select: { id: true } });
    const off = (await api().get(`${PUB}/${link.token}/ficha`).query({ access })).body.payload;
    expect(off.questions).toEqual([]);
    expect(off.medications).toEqual([{ name: 'Losartana', dosage: '50 mg', frequency: '1× dia', since: null }]);
    expect(med.id).toBeTruthy();
    const on = await newLink(userToken, { includeQuestions: true });
    const ok = await unlock(on.token, on.pin);
    expect(ok.body.payload.questions.map((q: { text: string }) => q.text)).toEqual(['Posso tomar com alimentos?']);
    // a flag vai no accessToken: não dá para ligar as perguntas num link gerado sem elas
    const [exp, , sig] = access.split('.');
    const forged = `${exp}.q.${sig}`;
    const r = await api().get(`${PUB}/${link.token}/ficha`).query({ access: forged });
    expect(r.status).toBe(401);
  });

  it('access é amarrado ao link: o access de um link não abre a ficha de outro', async () => {
    const { token } = await createUser();
    const a = await newLink(token);
    const b = await newLink(token);
    const okA = await unlock(a.token, a.pin);
    expect((await api().get(`${PUB}/${b.token}/ficha`).query({ access: okA.body.accessToken })).status).toBe(401);
  });

  it('revogação corta na hora mesmo com access válido', async () => {
    const { userToken, link, access } = await unlockedWithExams();
    expect((await api().get(`${PUB}/${link.token}/ficha`).query({ access })).status).toBe(200);
    await api().delete(`${BASE}/${link.id}`).set(authHeader(userToken));
    expect((await api().get(`${PUB}/${link.token}/ficha`).query({ access })).status).toBe(410);
  });

  it('PDF: sem access → 401; exame da ficha → PDF inline com nosniff e AuditLog; exame alheio/rejeitado → 404', async () => {
    const { link, access, exam } = await unlockedWithExams();
    const dir = path.resolve(process.cwd(), 'data/test-exams');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `consult-link-${Date.now()}.pdf`);
    fs.writeFileSync(file, '%PDF-1.4 consulta');
    vi.mocked(resolveExamFile).mockResolvedValueOnce({ kind: 'file', file });
    const url = `${PUB}/${link.token}/exams/${exam.id}/pdf`;
    try {
      expect((await api().get(url)).status).toBe(401);
      const r = await api().get(url).query({ access }).buffer(true);
      expect(r.status).toBe(200);
      expect(r.headers['content-type']).toMatch(/application\/pdf/);
      expect(r.headers['content-disposition']).toMatch(/^inline; filename="hemograma\.pdf"$/);
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.headers['cache-control']).toBe('no-store');
      const bodyText = Buffer.isBuffer(r.body) ? r.body.toString('utf8') : String(r.text ?? r.body ?? '');
      expect(bodyText).toContain('%PDF-1.4');
      const log = await prisma.auditLog.findFirst({ where: { action: 'CONSULT_LINK_VIEW', targetId: link.id }, orderBy: { createdAt: 'desc' } });
      expect((log?.after as { kind?: string; examId?: string })?.kind).toBe('pdf');
      expect((log?.after as { examId?: string })?.examId).toBe(exam.id);
      // exame de OUTRO paciente (mesmo access) e exame REJEITADO do mesmo paciente não saem
      const other = await createUser();
      const otherExam = await createExam(other.patient.id, { title: 'Glicemia' });
      expect((await api().get(`${PUB}/${link.token}/exams/${otherExam.id}/pdf`).query({ access })).status).toBe(404);
      await prisma.exam.update({ where: { id: exam.id }, data: { status: 'REJECTED' } });
      expect((await api().get(url).query({ access })).status).toBe(404);
    } finally {
      fs.rmSync(file, { force: true });
    }
  });
});

describe('consult-link: QR permanente do médico', () => {
  beforeEach(async () => { await resetDb(); });

  it('médico não verificado → 403; verificado → código de 8 chars sem ambíguos; regenerar troca o código', async () => {
    const pending = await createDoctor({ crm: '11111-SP', verificationStatus: 'pending' });
    const denied = await api().post(`${BASE}/doctor-invite-code`).set(authHeader(pending.token));
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('VERIFICATION_REQUIRED');
    expect((await api().post(`${BASE}/doctor-invite-code`)).status).toBe(401);

    const { token: docToken, doctor } = await createDoctor({ crm: '22222-SP', name: 'Dra Ana' });
    expect((await api().get(`${BASE}/doctor-invite-code`).set(authHeader(docToken))).status).toBe(404);
    const r = await api().post(`${BASE}/doctor-invite-code`).set(authHeader(docToken));
    expect(r.status).toBe(201);
    expect(r.body.code).toMatch(/^[A-HJ-KM-NP-Za-km-z2-9]{8}$/);
    expect(r.body.url).toContain(`/#/convite-medico/${r.body.code}`);
    const current = await api().get(`${BASE}/doctor-invite-code`).set(authHeader(docToken));
    expect(current.status).toBe(200);
    expect(current.body).toEqual({ code: r.body.code, url: r.body.url });
    const row = await prisma.doctor.findUnique({ where: { id: doctor.id }, select: { inviteCode: true } });
    expect(row?.inviteCode).toBe(r.body.code);
    const again = await api().post(`${BASE}/doctor-invite-code`).set(authHeader(docToken));
    expect(again.status).toBe(201);
    expect(again.body.code).not.toBe(r.body.code);
    expect(await prisma.auditLog.count({ where: { action: 'DOCTOR_INVITE_CODE_CREATED', actorType: 'DOCTOR' } })).toBe(2);
  });

  it('público devolve só dados profissionais do médico; código inválido → 404; convite antigo por token segue pro handler dele', async () => {
    const { token: docToken } = await createDoctor({ crm: '33333-SP', name: 'Dr Carlos', specialty: 'Cardiologia' });
    const { code } = (await api().post(`${BASE}/doctor-invite-code`).set(authHeader(docToken))).body;
    await prisma.doctor.update({ where: { crm: '33333-SP' }, data: { clinicName: 'Clínica Cor', city: 'São Paulo', phone: '11988887777' } });
    const r = await api().get(`/api/public/doctor-invite/${code}`);
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body).toMatchObject({ name: 'Dr Carlos', specialty: 'Cardiologia', crmUf: 'SP', clinicName: 'Clínica Cor', city: 'São Paulo' });
    expect(r.body.crm).toContain('33333');
    expect(Object.keys(r.body).sort()).toEqual(['city', 'clinicName', 'crm', 'crmUf', 'name', 'specialty']);
    expect(JSON.stringify(r.body)).not.toMatch(/11988887777|@|cpf|password|photo/i);
    expect((await api().get('/api/public/doctor-invite/AAAAAAAA')).status).toBe(404);
    // médico que perdeu a verificação depois de imprimir o QR: o código para de responder
    await prisma.doctor.update({ where: { crm: '33333-SP' }, data: { verificationStatus: 'rejected' } });
    expect((await api().get(`/api/public/doctor-invite/${code}`)).status).toBe(404);
    // token de 36 hex do convite antigo (doctor-share invite-link) NÃO é meu código: cai no handler do app.ts
    const legacy = await api().get(`/api/public/doctor-invite/${'a'.repeat(36)}`);
    expect(legacy.status).toBe(404);
    expect(legacy.body).toEqual({ error: 'not_found', message: 'Convite não encontrado ou inválido.' });
  });

  it('accept: cria DoctorShare (scopes escolhidos, creditsCharged 0) + vínculo em Meus médicos; scopes vazio → 400; código inválido → 404', async () => {
    const { token: docToken, doctor } = await createDoctor({ crm: '44444-SP', name: 'Dra Beatriz' });
    const { code } = (await api().post(`${BASE}/doctor-invite-code`).set(authHeader(docToken))).body;
    const { token: userToken, patient } = await createUser();
    const own = await createExam(patient.id, { title: 'TSH' });
    const stranger = await createUser();
    const strangerExam = await createExam(stranger.patient.id, { title: 'Raio X' });

    const bad = await api().post(`${BASE}/doctor-invite/${code}/accept`).set(authHeader(userToken)).send({ scopes: [] });
    expect(bad.status).toBe(400);
    expect((await api().post(`${BASE}/doctor-invite/${code}/accept`).set(authHeader(userToken)).send({ scopes: 'exams' })).status).toBe(400);
    expect((await api().post(`${BASE}/doctor-invite/ZZZZZZZZ/accept`).set(authHeader(userToken)).send({ scopes: ['exams'] })).status).toBe(404);
    expect((await api().post(`${BASE}/doctor-invite/${code}/accept`).send({ scopes: ['exams'] })).status).toBe(401);

    const r = await api().post(`${BASE}/doctor-invite/${code}/accept`).set(authHeader(userToken)).send({ scopes: ['summary', 'exams', 'exams'], examIds: [own.id, strangerExam.id] });
    expect(r.status).toBe(201);
    expect(r.body.doctor).toEqual({ id: doctor.id, name: 'Dra Beatriz', specialty: doctor.specialty, crm: '44444-SP', crmUf: 'SP' });
    expect(r.body.scopes).toEqual(['exams', 'summary']);
    expect(r.body.examIds).toEqual([own.id]);
    const share = await prisma.doctorShare.findFirst({ where: { patientId: patient.id, doctorId: doctor.id } });
    expect(share?.active).toBe(true);
    expect(share?.scopes).toEqual(['exams', 'summary']);
    expect(share?.examIds).toEqual([own.id]);
    expect(share?.creditsCharged).toBe(0);
    const link = await prisma.patientDoctorLink.findUnique({ where: { patientId_doctorId: { patientId: patient.id, doctorId: doctor.id } } });
    expect(link?.source).toBe('invite');
    expect(await prisma.auditLog.count({ where: { action: 'DOCTOR_INVITE_ACCEPTED', actorType: 'USER' } })).toBe(1);

    // aceitar de novo reativa o mesmo share com os escopos novos (200, sem duplicar)
    await prisma.doctorShare.update({ where: { id: share!.id }, data: { active: false, revokedAt: new Date() } });
    const again = await api().post(`${BASE}/doctor-invite/${code}/accept`).set(authHeader(userToken)).send({ scopes: ['alerts'] });
    expect(again.status).toBe(200);
    expect(await prisma.doctorShare.count({ where: { patientId: patient.id, doctorId: doctor.id } })).toBe(1);
    const re = await prisma.doctorShare.findFirst({ where: { id: share!.id } });
    expect(re?.active).toBe(true);
    expect(re?.revokedAt).toBeNull();
    expect(re?.scopes).toEqual(['alerts']);
    // Reativar SEM escolher exames não alarga o alcance na calada: lista vazia = "todos" neste app,
    // então fica o recorte que a pessoa já tinha definido (nunca todos os exames por omissão).
    expect(re?.examIds).toEqual([own.id]);
    expect(again.body.examIds).toEqual([own.id]);
    // escolhendo exames de novo, o recorte novo é o que vale
    const narrowed = await api().post(`${BASE}/doctor-invite/${code}/accept`).set(authHeader(userToken)).send({ scopes: ['exams'] });
    expect(narrowed.status).toBe(200);
    expect(narrowed.body.examIds).toEqual([own.id]);
    // patientId de outra conta → 404
    expect((await api().post(`${BASE}/doctor-invite/${code}/accept`).set(authHeader(userToken)).send({ scopes: ['exams'], patientId: stranger.patient.id })).status).toBe(404);
  });

  it('token de paciente não gera código de médico', async () => {
    const { token: userToken } = await createUser();
    expect((await api().post(`${BASE}/doctor-invite-code`).set(authHeader(userToken))).status).toBe(401);
  });
});

// ── montagem pura do payload (analysis/consult-ficha.ts) ──

describe('consult-ficha: regras puras', () => {
  const row = (nameCanonical: string, valueNumeric: number, performedAt: Date, extra: Partial<ItemRow> = {}): ItemRow => ({
    name: nameCanonical, nameCanonical, valueNumeric, valueText: String(valueNumeric), unit: 'mg/dL', refLow: 70, refHigh: 110,
    refText: '70-110', flag: valueNumeric > 110 ? 'HIGH' : 'NORMAL', isAbnormal: valueNumeric > 110, performedAt, examId: 'e1', ...extra,
  });

  it('primeiro nome, condições, alergia (negativa = null) e idade', () => {
    expect(firstNameOf('Maria da Silva')).toBe('Maria');
    expect(firstNameOf('  ')).toBe('Paciente');
    expect(firstNameOf(null)).toBe('Paciente');
    expect(splitConditions('Hipertensão, diabetes tipo 2; ex-tabagista')).toEqual(['Hipertensão', 'Diabetes tipo 2', 'Ex-tabagista']);
    expect(splitConditions('Asma e rinite')).toEqual(['Asma', 'Rinite']);
    expect(splitConditions('')).toEqual([]);
    expect(splitConditions(null)).toEqual([]);
    expect(cleanAllergy('Penicilina\nAAS')).toBe('Penicilina, AAS');
    expect(cleanAllergy('Não tenho')).toBeNull();
    expect(cleanAllergy('Nenhuma conhecida.')).toBeNull();
    expect(cleanAllergy('')).toBeNull();
    expect(cleanAllergy('Sim, Dipirona')).toBe('Dipirona');
  });

  it('pressão: média das últimas 7 e quantas ≥135/85; peso: último + variação vs anterior', () => {
    const at = (d: string) => new Date(d);
    const bp = bpSummaryOf([
      { systolic: 140, diastolic: 90, at: at('2026-12-01') }, { systolic: 130, diastolic: 80, at: at('2026-11-30') },
      { systolic: 150, diastolic: 95, at: at('2026-11-29') }, { systolic: 0, diastolic: 0, at: at('2026-11-28') },
    ]);
    expect(bp).toEqual({ systolic: 140, diastolic: 88, n: 3, above: 2, lastAt: '2026-12-01T00:00:00.000Z', firstAt: '2026-11-29T00:00:00.000Z' });
    expect(bpSummaryOf([])).toBeNull();
    const w = weightOf([{ kg: 80, at: at('2026-12-01') }, { kg: 81, at: at('2026-11-30') }, { kg: 78, at: at('2026-11-01') }], 170);
    expect(w).toEqual({ kg: 80, at: '2026-12-01T00:00:00.000Z', bmi: 27.7, deltaKg: 2, heightCm: 170 });
    expect(weightOf([], 170)).toBeNull();
  });

  it('o que piorou × o que melhorou, e TFGe com a data da creatinina', () => {
    const markers = computeMarkerState([
      row('GLICEMIA', 115, new Date('2026-10-01'), { flag: 'HIGH', isAbnormal: true }), row('GLICEMIA', 100, new Date('2026-07-01')),
      row('LDL', 160, new Date('2026-10-01'), { refLow: 0, refHigh: 130, flag: 'HIGH', isAbnormal: true }), row('LDL', 190, new Date('2026-07-01'), { refLow: 0, refHigh: 130, flag: 'HIGH', isAbnormal: true }),
      row('CREATININA', 1.2, new Date('2026-09-10'), { refLow: 0.6, refHigh: 1.3, refText: '0.6-1.3', unit: 'mg/dL' }),
    ]);
    const ch = changesOf(markers);
    expect(ch.worse.map((m) => m.nameCanonical)).toEqual(['GLICEMIA']);
    expect(ch.worse[0].direction).toBe('piorou');
    expect(ch.worse[0].prev?.value).toBe(100);
    expect(ch.better.map((m) => m.nameCanonical)).toEqual(['LDL']);
    expect(ch.better[0].direction).toBe('melhorou');
    expect(changesOf([])).toEqual({ worse: [], better: [] });
    const f = buildConsultFicha({
      patient: { fullName: 'Maria Silva', gender: 'female', dateOfBirth: '1950-05-10', allergies: null, clinicalProfile: null, heightCm: null },
      medications: [{ name: 'A', dosage: null, frequency: null, startedAt: null, active: true }, { name: 'B', dosage: null, frequency: null, startedAt: null, active: false }],
      markers, bpReadings: [], weights: [], exams: [], questions: [{ id: 'q1', text: 'Oi', createdAt: '' }],
    });
    expect(f.medications.map((m) => m.name)).toEqual(['A']);
    expect(f.questions).toEqual([]);
    expect(f.abnormal.map((m) => m.nameCanonical)).toEqual(['GLICEMIA', 'LDL']);
    expect(f.indices.map((i) => i.key)).toEqual(['egfr']);
    expect(f.indices[0].at).toBe('2026-09-10T00:00:00.000Z');
    expect(f.indices[0].value).toBeLessThan(60);
    const withQ = buildConsultFicha({
      patient: { fullName: 'Maria Silva', gender: 'female', dateOfBirth: '1950-05-10', allergies: null, clinicalProfile: null, heightCm: null },
      medications: [], markers: [], bpReadings: [], weights: [], exams: [], questions: [{ id: 'q1', text: 'Oi', createdAt: '2026-01-01' }], includeQuestions: true,
    });
    expect(withQ.questions).toEqual([{ id: 'q1', text: 'Oi', createdAt: '2026-01-01' }]);
  });
});

afterEach(() => { vi.mocked(resolveExamFile).mockReset().mockResolvedValue({ kind: 'file', file: 'test.pdf' }); });
