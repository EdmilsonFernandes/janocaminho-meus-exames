// Canetas & Doses no servidor (02/12/26): o tratamento deixa de viver só no aparelho.
import { describe, it, expect, beforeEach } from 'vitest';
import { api, authHeader, createUser, resetDb } from './helpers';
import { prisma } from '../src/prisma';
import { cleanTreatment } from '../src/routes/glp1.routes';

const NOW = Date.parse('2026-12-02T12:00:00Z');
const sim = (over: Record<string, unknown> = {}) => ({ mode: 'po', drug: 'tirzepatida', vialMg: 15, vialMl: 1, powderMg: 60, waterMl: 3, doseMg: 5, syringe: 100, penFamily: 'mounjaro', penId: 'mounjaro-15', penDose: 5, price: 0, ...over });
const protocol = (over: Record<string, unknown> = {}) => ({ label: 'Tirzepatida 60 mg + 3 mL', drug: 'tirzepatida', totalMg: 60, doseMg: 5, howTo: '25 UI (0,25 mL) na seringa', startedAt: '2026-11-20T12:00:00.000Z', stockSince: '2026-11-20T12:00:00.000Z', ...over });
const entry = (over: Record<string, unknown> = {}) => ({ id: 'a1', takenAt: '2026-11-28T15:00:00.000Z', mg: 5, site: 'abd-e', ...over });
const body = (over: Record<string, unknown> = {}) => ({ sim: sim(), protocol: protocol(), log: [entry()], savedAt: NOW - 1000, ...over });

describe('cleanTreatment', () => {
  it('aceita o cadastro válido e descarta campos estranhos', () => {
    const out = cleanTreatment({ ...body(), lixo: 1, sim: { ...sim(), extra: '<script>' } }, NOW)!;
    expect(out.sim).toEqual(sim());
    expect(out.protocol).toEqual(protocol());
    expect(out.log).toEqual([entry()]);
    expect(out).not.toHaveProperty('lixo');
  });
  it('sem tratamento ativo e sem aplicações também vale', () => {
    const out = cleanTreatment({ sim: sim() }, NOW)!;
    expect(out.protocol).toBeNull();
    expect(out.log).toEqual([]);
    expect(out.savedAt).toBe(NOW);
  });
  it('tira sinais de HTML do rótulo', () => {
    expect(cleanTreatment(body({ protocol: protocol({ label: '<b>Frasco</b>' }) }), NOW)!.protocol!.label).toBe('bFrasco/b');
  });
  it.each([
    ['nulo', null],
    ['sem simulação', { protocol: protocol() }],
    ['remédio fora da lista', body({ sim: sim({ drug: 'inventado' }) })],
    ['dose absurda', body({ sim: sim({ doseMg: 5000 }) })],
    ['seringa que não existe', body({ sim: sim({ syringe: 80 }) })],
    ['tratamento sem rótulo', body({ protocol: protocol({ label: '' }) })],
    ['local fora da lista', body({ log: [entry({ site: 'pescoco' })] })],
    ['aplicação no futuro', body({ log: [entry({ takenAt: '2027-06-01T00:00:00.000Z' })] })],
    ['registro não é lista', body({ log: 'x' })],
  ])('recusa %s', (_n, raw) => { expect(cleanTreatment(raw, NOW)).toBeNull(); });
});

describe('GET/PUT /api/glp1', () => {
  beforeEach(async () => { await resetDb(); });
  const live = () => { const t = new Date(Date.now() - 86_400_000).toISOString(); return body({ protocol: protocol({ startedAt: t, stockSince: t }), log: [entry({ takenAt: t })], savedAt: Date.now() }); };

  it('exige login; sem nada salvo devolve data null', async () => {
    expect((await api().get('/api/glp1')).status).toBe(401);
    const { token } = await createUser();
    const r = await api().get('/api/glp1').set(authHeader(token));
    expect(r.status).toBe(200);
    expect(r.body.data).toBeNull();
  });

  it('salva e devolve o mesmo tratamento; salvar de novo substitui', async () => {
    const { token } = await createUser();
    const put = await api().put('/api/glp1').set(authHeader(token)).send({ data: live() });
    expect(put.status).toBe(200);
    const get = await api().get('/api/glp1').set(authHeader(token));
    expect(get.body.data.protocol.label).toBe('Tirzepatida 60 mg + 3 mL');
    expect(get.body.data.log).toHaveLength(1);
    await api().put('/api/glp1').set(authHeader(token)).send({ data: { ...live(), log: [] } });
    expect(await prisma.glp1Treatment.count()).toBe(1);
    expect((await api().get('/api/glp1').set(authHeader(token))).body.data.log).toHaveLength(0);
  });

  it('dado inválido → 400 e nada gravado', async () => {
    const { token } = await createUser();
    const r = await api().put('/api/glp1').set(authHeader(token)).send({ data: body({ sim: sim({ drug: 'inventado' }) }) });
    expect(r.status).toBe(400);
    expect(await prisma.glp1Treatment.count()).toBe(0);
  });

  it('um usuário não lê nem grava o tratamento de outro', async () => {
    const owner = await createUser();
    const other = await createUser();
    const saved = await api().put('/api/glp1').set(authHeader(owner.token)).send({ data: live() });
    const pid = saved.body.patientId;
    expect((await api().get(`/api/glp1?patientId=${pid}`).set(authHeader(other.token))).status).toBe(404);
    expect((await api().put('/api/glp1').set(authHeader(other.token)).send({ patientId: pid, data: live() })).status).toBe(404);
    expect((await api().get('/api/glp1').set(authHeader(other.token))).body.data).toBeNull();
  });
});
