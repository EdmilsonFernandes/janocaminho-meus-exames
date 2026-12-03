// E2E do GET /api/crossings (frente CROSS, 03/12/26): contrato { items, generatedAt }, isolamento
// por paciente (paciente de outro usuário → 404), sem dado → items: [], um cruzamento com os
// fatos certos quando exames + peso casam a regra, bloqueio de menor de 18 anos e cache de 5 min.
import { describe, it, expect, beforeEach } from 'vitest';
import { prisma } from '../src/prisma';
import { createUser, createPatient, createExam, createItem, api, authHeader } from './helpers';
import { invalidateCrossings } from '../src/routes/crossings.routes';

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const ADULT_DOB = new Date('1985-05-10T00:00:00Z');

async function addWeights(patientId: string, rows: Array<[number, Date]>) {
  for (const [value, measuredAt] of rows) {
    await prisma.measurement.create({ data: { patientId, type: 'WEIGHT', value, unit: 'kg', measuredAt } });
  }
}

/** Exames + pesos que casam a regra peso_glicemia (perda ≥ 3%, glicemia cai ≥ 8%, ≥ 30 dias). */
async function seedPesoGlicemia(patientId: string) {
  const e1 = await createExam(patientId, { performedAt: ago(120), sha: 'sha-e1' });
  const e2 = await createExam(patientId, { performedAt: ago(20), sha: 'sha-e2' });
  await createItem(e1.id, { name: 'Glicemia', nameCanonical: 'GLICEMIA', valueNumeric: 112, unit: 'mg/dL', refLow: 70, refHigh: 99 });
  await createItem(e2.id, { name: 'Glicemia', nameCanonical: 'GLICEMIA', valueNumeric: 96, unit: 'mg/dL', refLow: 70, refHigh: 99 });
  await addWeights(patientId, [[92.4, ago(118)], [88.1, ago(22)]]);
}

describe('GET /api/crossings', () => {
  beforeEach(async () => {
    const { resetDb } = await import('./helpers');
    await resetDb();
  });

  it('exige autenticação', async () => {
    const r = await api().get('/api/crossings');
    expect(r.status).toBe(401);
  });

  it('paciente de outro usuário → 404 (não vinga existência nem devolve dado)', async () => {
    const a = await createUser();
    const b = await createUser();
    await seedPesoGlicemia(a.patient.id);
    const r = await api().get(`/api/crossings?patientId=${a.patient.id}`).set(authHeader(b.token));
    expect(r.status).toBe(404);
    expect(r.body.items).toBeUndefined();
    // e o próprio dono vê
    const ok = await api().get(`/api/crossings?patientId=${a.patient.id}`).set(authHeader(a.token));
    expect(ok.status).toBe(200);
    expect(ok.body.items.length).toBe(1);
  });

  it('sem dado → { items: [], generatedAt } (nunca "parcial")', async () => {
    const u = await createUser();
    const r = await api().get('/api/crossings').set(authHeader(u.token));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ items: [], generatedAt: expect.any(String) });
    expect(Number.isNaN(Date.parse(r.body.generatedAt))).toBe(false);
  });

  it('sem patientId usa o paciente principal do usuário', async () => {
    const u = await createUser();
    await seedPesoGlicemia(u.patient.id);
    const r = await api().get('/api/crossings').set(authHeader(u.token));
    expect(r.status).toBe(200);
    expect(r.body.items.map((i: { id: string }) => i.id)).toEqual(['peso_glicemia']);
  });

  it('exames + peso que casam a regra → 1 item com os fatos certos (valor, unidade, data)', async () => {
    const u = await createUser();
    await seedPesoGlicemia(u.patient.id);
    const r = await api().get(`/api/crossings?patientId=${u.patient.id}`).set(authHeader(u.token));
    expect(r.status).toBe(200);
    expect(r.body.items.length).toBe(1);
    const c = r.body.items[0];
    expect(c.id).toBe('peso_glicemia');
    expect(c.kind).toBe('peso');
    expect(c.tone).toBe('positive');
    expect(c.facts.find((f: { label: string }) => f.label === 'Peso')?.value).toBe('92,4 → 88,1 kg');
    expect(c.facts.find((f: { label: string }) => f.label === 'Glicemia de jejum')?.value).toBe('112 → 96 mg/dL (-14,3%)');
    expect(c.facts[0]).toEqual({ label: 'Período', value: expect.stringMatching(/^\d{2}\/\d{2}\/\d{4} → \d{2}\/\d{2}\/\d{4}$/) });
    expect(c.text).toContain('no mesmo período');
    expect(c.questionForDoctor.trim().endsWith('?')).toBe(true);
    expect(typeof c.source?.label).toBe('string');
    expect(Date.parse(c.period.to)).toBeGreaterThan(Date.parse(c.period.from));
  });

  it('menor de 18 anos não recebe cruzamento (limiar de adulto)', async () => {
    const u = await createUser();
    await prisma.patient.update({ where: { id: u.patient.id }, data: { dateOfBirth: ago(15 * 365) } });
    await seedPesoGlicemia(u.patient.id);
    const r = await api().get(`/api/crossings?patientId=${u.patient.id}`).set(authHeader(u.token));
    expect(r.status).toBe(200);
    expect(r.body.items).toEqual([]);
  });

  it('paciente dependente do mesmo usuário também funciona (escopo da conta)', async () => {
    const u = await createUser();
    const dep = await createPatient(u.user.id, { fullName: 'Mãe', relationship: 'Mãe', dateOfBirth: ADULT_DOB });
    await seedPesoGlicemia(dep.id);
    const r = await api().get(`/api/crossings?patientId=${dep.id}`).set(authHeader(u.token));
    expect(r.status).toBe(200);
    expect(r.body.items.length).toBe(1);
  });

  it('cache de 5 min: 2ª chamada devolve o mesmo generatedAt; invalidação recalcula', async () => {
    const u = await createUser();
    await seedPesoGlicemia(u.patient.id);
    const h = authHeader(u.token);
    const r1 = await api().get('/api/crossings').set(h);
    const r2 = await api().get('/api/crossings').set(h);
    expect(r2.body.generatedAt).toBe(r1.body.generatedAt);
    expect(r2.body.items.length).toBe(1);
    // novo dado sem invalidação → ainda o cache (≤ 5 min)
    const e3 = await createExam(u.patient.id, { performedAt: ago(100), sha: 'sha-e3' });
    const e4 = await createExam(u.patient.id, { performedAt: ago(30), sha: 'sha-e4' });
    await createItem(e3.id, { name: 'Triglicerídeos', nameCanonical: 'TRIGLICERIDES', valueNumeric: 210, unit: 'mg/dL', refLow: 0, refHigh: 150 });
    await createItem(e4.id, { name: 'Triglicerídeos', nameCanonical: 'TRIGLICERIDES', valueNumeric: 150, unit: 'mg/dL', refLow: 0, refHigh: 150 });
    await addWeights(u.patient.id, [[94, ago(116)], [90.2, ago(24)]]);
    const r3 = await api().get('/api/crossings').set(h);
    expect(r3.body.generatedAt).toBe(r1.body.generatedAt);
    invalidateCrossings(u.patient.id);
    const r4 = await api().get('/api/crossings').set(h);
    const ids = r4.body.items.map((i: { id: string }) => i.id);
    expect(ids).toContain('peso_glicemia');
    expect(ids).toContain('peso_triglicerides');
    expect(ids.length).toBeLessThanOrEqual(8);
    // atenção → positivo → info
    const rank = { attention: 0, positive: 1, info: 2 } as const;
    const tones = r4.body.items.map((i: { tone: keyof typeof rank }) => i.tone);
    expect(tones).toEqual([...tones].sort((a, b) => rank[a] - rank[b]));
  });
});
