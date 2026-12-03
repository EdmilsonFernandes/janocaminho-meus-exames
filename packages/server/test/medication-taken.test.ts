import { describe, it, expect, beforeEach } from 'vitest';
import { api, authHeader, resetDb, createUser } from './helpers';
import { prisma } from '../src/prisma';

// ---------------------------------------------------------------------------
// "Tomei agora" (evolução 03/12, frente MEDS) — PATCH /api/medications/:id com `lastAdministeredAt`.
// É o AUTORRELATO da própria pessoa: aqui só se prova que o registro entra/sai do banco e que a
// posse e o estado (suspenso) são respeitados. Nenhuma rota deriva dose/atraso/adesão dele.
// itR = retry 2 (DB de teste compartilhado — flakes ambientais de truncate), padrão do medications.test.ts.
// ---------------------------------------------------------------------------
const itR = (n: string, f: () => Promise<void>) => it(n, { retry: 2 }, f);

const TAKEN_AT = '2026-12-03T11:45:00.000Z';
const dbTaken = (id: string) => prisma.medication.findUnique({ where: { id }, select: { lastAdministeredAt: true, active: true } });

describe('medications: "Tomei agora" (PATCH lastAdministeredAt)', () => {
  beforeEach(async () => { await resetDb(); });

  itR('marcar tomado grava lastAdministeredAt e a resposta devolve a data', async () => {
    const { patient, token } = await createUser();
    const created = await api().post('/api/medications').set(authHeader(token)).send({ patientId: patient.id, name: 'Losartana', dosage: '50 mg' });
    expect(created.status).toBe(201);
    expect(created.body.lastAdministeredAt).toBeNull();

    const r = await api().patch(`/api/medications/${created.body.id}`).set(authHeader(token)).send({ lastAdministeredAt: TAKEN_AT });
    expect(r.status).toBe(200);
    expect(new Date(r.body.lastAdministeredAt).toISOString()).toBe(TAKEN_AT);

    const row = await dbTaken(created.body.id);
    expect(row?.lastAdministeredAt?.toISOString()).toBe(TAKEN_AT);

    // a listagem (select explícito) leva o campo para a tela
    const list = await api().get(`/api/medications?patientId=${patient.id}`).set(authHeader(token));
    expect(list.status).toBe(200);
    expect(new Date(list.body[0].lastAdministeredAt).toISOString()).toBe(TAKEN_AT);
  });

  itR('desfazer (null) volta a null — e repetir o null continua ok', async () => {
    const { patient, token } = await createUser();
    const created = await api().post('/api/medications').set(authHeader(token)).send({ patientId: patient.id, name: 'Metformina' });
    await api().patch(`/api/medications/${created.body.id}`).set(authHeader(token)).send({ lastAdministeredAt: TAKEN_AT });
    expect((await dbTaken(created.body.id))?.lastAdministeredAt).toBeTruthy();

    const undone = await api().patch(`/api/medications/${created.body.id}`).set(authHeader(token)).send({ lastAdministeredAt: null });
    expect(undone.status).toBe(200);
    expect(undone.body.lastAdministeredAt).toBeNull();
    expect((await dbTaken(created.body.id))?.lastAdministeredAt).toBeNull();

    // string vazia também desfaz (comportamento antigo preservado)
    await api().patch(`/api/medications/${created.body.id}`).set(authHeader(token)).send({ lastAdministeredAt: TAKEN_AT });
    const empty = await api().patch(`/api/medications/${created.body.id}`).set(authHeader(token)).send({ lastAdministeredAt: '' });
    expect(empty.status).toBe(200);
    expect(empty.body.lastAdministeredAt).toBeNull();
  });

  itR('campo AUSENTE não mexe no registro (edição de dose/frequência continua como era)', async () => {
    const { patient, token } = await createUser();
    const created = await api().post('/api/medications').set(authHeader(token)).send({ patientId: patient.id, name: 'Varfarina' });
    await api().patch(`/api/medications/${created.body.id}`).set(authHeader(token)).send({ lastAdministeredAt: TAKEN_AT });

    const edit = await api().patch(`/api/medications/${created.body.id}`).set(authHeader(token)).send({ dosage: '5 mg', frequency: '1× dia' });
    expect(edit.status).toBe(200);
    expect(edit.body.dosage).toBe('5 mg');
    expect(new Date(edit.body.lastAdministeredAt).toISOString()).toBe(TAKEN_AT);
  });

  itR('remédio de OUTRO usuário → 403 sem vazar dado, e o banco fica intacto', async () => {
    const owner = await createUser();
    const intruder = await createUser();
    const created = await api().post('/api/medications').set(authHeader(owner.token)).send({ patientId: owner.patient.id, name: 'Losartana secreta' });

    const r = await api().patch(`/api/medications/${created.body.id}`).set(authHeader(intruder.token)).send({ lastAdministeredAt: TAKEN_AT });
    expect(r.status).toBe(403);
    const leaked = JSON.stringify(r.body);
    expect(leaked).not.toContain('Losartana');
    expect(leaked).not.toContain(owner.patient.id);
    expect((await dbTaken(created.body.id))?.lastAdministeredAt).toBeNull();

    // desfazer alheio também não passa
    await api().patch(`/api/medications/${created.body.id}`).set(authHeader(owner.token)).send({ lastAdministeredAt: TAKEN_AT });
    const undo = await api().patch(`/api/medications/${created.body.id}`).set(authHeader(intruder.token)).send({ lastAdministeredAt: null });
    expect(undo.status).toBe(403);
    expect((await dbTaken(created.body.id))?.lastAdministeredAt?.toISOString()).toBe(TAKEN_AT);
  });

  itR('remédio SUSPENSO não recebe "tomei": erro claro (400) e nada é gravado', async () => {
    const { patient, token } = await createUser();
    const created = await api().post('/api/medications').set(authHeader(token)).send({ patientId: patient.id, name: 'Dipirona' });
    const suspended = await api().patch(`/api/medications/${created.body.id}`).set(authHeader(token)).send({ active: false });
    expect(suspended.body.active).toBe(false);

    const r = await api().patch(`/api/medications/${created.body.id}`).set(authHeader(token)).send({ lastAdministeredAt: TAKEN_AT });
    expect(r.status).toBe(400);
    expect(String(r.body.error)).toMatch(/suspenso/i);
    expect((await dbTaken(created.body.id))?.lastAdministeredAt).toBeNull();

    // retomar e registrar na MESMA chamada segue valendo
    const resumed = await api().patch(`/api/medications/${created.body.id}`).set(authHeader(token)).send({ active: true, lastAdministeredAt: TAKEN_AT });
    expect(resumed.status).toBe(200);
    expect(resumed.body.active).toBe(true);
    expect(new Date(resumed.body.lastAdministeredAt).toISOString()).toBe(TAKEN_AT);
  });

  itR('desfazer em remédio suspenso é permitido (desfazer nunca bloqueia)', async () => {
    const { patient, token } = await createUser();
    const created = await api().post('/api/medications').set(authHeader(token)).send({ patientId: patient.id, name: 'Dipirona' });
    await api().patch(`/api/medications/${created.body.id}`).set(authHeader(token)).send({ lastAdministeredAt: TAKEN_AT });
    await api().patch(`/api/medications/${created.body.id}`).set(authHeader(token)).send({ active: false });

    const undo = await api().patch(`/api/medications/${created.body.id}`).set(authHeader(token)).send({ lastAdministeredAt: null });
    expect(undo.status).toBe(200);
    expect(undo.body.lastAdministeredAt).toBeNull();
    expect(undo.body.active).toBe(false);
  });

  itR('data inválida → 400 claro (antes virava Invalid Date e 500); tipo errado também', async () => {
    const { patient, token } = await createUser();
    const created = await api().post('/api/medications').set(authHeader(token)).send({ patientId: patient.id, name: 'Levotiroxina' });

    const bad = await api().patch(`/api/medications/${created.body.id}`).set(authHeader(token)).send({ lastAdministeredAt: 'ontem de tarde' });
    expect(bad.status).toBe(400);
    expect(String(bad.body.error)).toMatch(/inv[aá]lida/i);
    expect((await dbTaken(created.body.id))?.lastAdministeredAt).toBeNull();

    const wrongType = await api().patch(`/api/medications/${created.body.id}`).set(authHeader(token)).send({ lastAdministeredAt: 12345 });
    expect(wrongType.status).toBe(400);
  });

  itR('id inexistente → 404; sem token → 401', async () => {
    const { token } = await createUser();
    const missing = await api().patch('/api/medications/clnonexistent0000000000000000').set(authHeader(token)).send({ lastAdministeredAt: TAKEN_AT });
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('Remédio não encontrado.');

    const anon = await api().patch('/api/medications/clnonexistent0000000000000000').send({ lastAdministeredAt: TAKEN_AT });
    expect(anon.status).toBe(401);
  });
});
