// MEDIÇÃO DO DESVIO (30/11/26, pedido do dono): quantos documentos que NÃO são exame vieram, quantos a
// pessoa aceitou (viraram lembrete/remédio), quantos dispensou e quantos enviaram um exame depois.
// O resultado de cada documento sai do AuditLog que as rotas reais gravam — por isso o teste aplica e
// dispensa pelos POST /api/exams/:id/detour em vez de escrever o log na mão.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { prisma } from '../src/prisma';
import { api, authHeader, createExam, createPatient, createUser, resetDb } from './helpers';
import { buildDetourStats, detourKindLabel, spDayStart } from '../src/analysis/detourStats';

type Kind = 'exam_order' | 'booking_ticket' | 'prescription';

let n = 0;
/** Documento desviado: exame FAILED com detourKind, como a extração deixa (commit f8fa7893). */
async function detourDoc(patientId: string, kind: Kind, createdAt?: Date) {
  const exam = await createExam(patientId, { status: 'FAILED', sha: `doc-${kind}-${++n}` });
  await prisma.exam.update({
    where: { id: exam.id },
    data: { failureKind: 'not_a_document', detourKind: kind, ...(createdAt ? { createdAt } : {}) },
  });
  return exam;
}

/** Aplica pela rota real (grava EXAM_DETOUR_APPLIED). Receita pede remédio; pedido/comprovante aceitam a lista. */
const apply = (id: string, token: string, kind: Kind = 'exam_order') =>
  api().post(`/api/exams/${id}/detour`).set(authHeader(token))
    .send(kind === 'prescription' ? { items: [{ name: 'Losartana 50 mg', detail: '50 mg' }] } : { items: [{ name: 'Hemograma completo' }] });
const dismiss = (id: string, token: string) => api().post(`/api/exams/${id}/detour/dismiss`).set(authHeader(token)).send({});

/** Exame válido com createdAt fixo (helper cria com "agora"; o antes/depois não pode depender do relógio do container). */
async function examAt(patientId: string, sha: string, createdAt: Date, status: 'EXTRACTED' | 'FAILED' | 'REJECTED' = 'EXTRACTED') {
  const exam = await createExam(patientId, { sha, status });
  await prisma.exam.update({ where: { id: exam.id }, data: { createdAt } });
  return exam;
}
/** Fixa "quando cuidou" (a rota grava "agora"; o teste escolhe o instante). */
const handledAt = (id: string, at: Date) => prisma.exam.update({ where: { id }, data: { detourHandledAt: at } });

const spDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);

describe('medição do desvio', () => {
  beforeEach(async () => { await resetDb(); n = 0; });

  it('0h do dia de São Paulo vira instante UTC (SP = GMT−3); tipo desconhecido mostra o próprio valor', () => {
    expect(spDayStart('2026-11-30').toISOString()).toBe('2026-11-30T03:00:00.000Z');
    expect(spDayStart('2026-01-15').toISOString()).toBe('2026-01-15T03:00:00.000Z');
    expect(detourKindLabel('exam_order')).toBe('Pedido de exame');
    expect(detourKindLabel('vaccine')).toBe('Comprovante de vacina');
    expect(detourKindLabel('xingling')).toBe('xingling');
  });

  it('conta pendente, aplicado e dispensado por tipo; falha comum e exame válido ficam de fora', async () => {
    const a = await createUser();
    const pedido = await detourDoc(a.patient.id, 'exam_order');
    const comprovante = await detourDoc(a.patient.id, 'booking_ticket');
    await detourDoc(a.patient.id, 'prescription'); // fica pendente
    const b = await createUser();
    const receitaB = await detourDoc(b.patient.id, 'prescription');

    expect((await apply(pedido.id, a.token)).status).toBe(200);
    expect((await dismiss(comprovante.id, a.token)).status).toBe(200);
    expect((await apply(receitaB.id, b.token, 'prescription')).status).toBe(200);

    // fora da conta: falha comum (não é exame, mas o leitor não reconheceu o tipo → segue como falha),
    // baixa qualidade e exame válido
    const falhaComum = await createExam(a.patient.id, { status: 'FAILED', sha: 'falha-comum' });
    await prisma.exam.update({ where: { id: falhaComum.id }, data: { failureKind: 'not_a_document' } });
    await prisma.exam.update({ where: { id: (await createExam(b.patient.id, { status: 'FAILED', sha: 'baixa-qualidade' })).id }, data: { failureKind: 'low_quality' } });
    await createExam(a.patient.id, { sha: 'exame-valido' });
    // o exame válido acima nasceu DEPOIS do pedido aceito: sem fixar, ele contaria como "enviou depois"
    const future = new Date(Date.now() + 3600_000);
    await handledAt(pedido.id, future);
    await handledAt(comprovante.id, future);
    await handledAt(receitaB.id, future);

    const s = await buildDetourStats(30);
    expect(s.days).toBe(30);
    expect(s.totals).toEqual({ documents: 4, applied: 2, dismissed: 1, pending: 1, acceptancePct: 50 });
    // por tipo, do maior para o menor (empate por rótulo)
    expect(s.byKind).toEqual([
      { kind: 'prescription', label: 'Receita', total: 2, applied: 1, dismissed: 0, pending: 1 },
      { kind: 'booking_ticket', label: 'Comprovante de agendamento', total: 1, applied: 0, dismissed: 1, pending: 0 },
      { kind: 'exam_order', label: 'Pedido de exame', total: 1, applied: 1, dismissed: 0, pending: 0 },
    ]);
    expect(s.untyped).toBe(1); // "não é exame" sem tipo reconhecido: só 1 (foto ilegível e exame válido não entram)
    // ninguém enviou exame depois: 2 pessoas aceitaram, 1 dispensou
    expect(s.after).toEqual({ appliedPeople: 2, appliedUploadedLater: 0, appliedUploadedLaterPct: 0, dismissedPeople: 1, dismissedUploadedLater: 0, dismissedUploadedLaterPct: 0 });
  });

  it('"enviou exame depois": só exame válido criado depois do cuidado; pessoa distinta; vale para qualquer paciente do dono', async () => {
    const T0 = new Date(Date.now() - 3600_000); // todos cuidaram há 1 h
    const before = new Date(T0.getTime() - 1800_000);
    const after = new Date(T0.getTime() + 1800_000);

    // Ana: dois aceitos + dois exames depois → 1 pessoa (não 2)
    const ana = await createUser();
    const a1 = await detourDoc(ana.patient.id, 'exam_order');
    const a2 = await detourDoc(ana.patient.id, 'booking_ticket');
    await apply(a1.id, ana.token);
    await apply(a2.id, ana.token);
    await handledAt(a1.id, T0);
    await handledAt(a2.id, T0);
    await examAt(ana.patient.id, 'ana-antes', before); // antes de cuidar: não vale
    await examAt(ana.patient.id, 'ana-depois-1', after);
    await examAt(ana.patient.id, 'ana-depois-2', after);

    // Bia: só exame ANTES de cuidar → não conta
    const bia = await createUser();
    const b1 = await detourDoc(bia.patient.id, 'exam_order');
    await apply(b1.id, bia.token);
    await handledAt(b1.id, T0);
    await examAt(bia.patient.id, 'bia-antes', before);

    // Caio: depois de aceitar só enviou outro documento que falhou → não conta
    const caio = await createUser();
    const c1 = await detourDoc(caio.patient.id, 'exam_order');
    await apply(c1.id, caio.token);
    await handledAt(c1.id, T0);
    await examAt(caio.patient.id, 'caio-falhou', after, 'FAILED');

    // Duda: dispensou e enviou um exame depois → conta entre quem dispensou
    const duda = await createUser();
    const d1 = await detourDoc(duda.patient.id, 'prescription');
    await dismiss(d1.id, duda.token);
    await handledAt(d1.id, T0);
    await examAt(duda.patient.id, 'duda-depois', after);

    // Eva: pendente e enviou um exame depois → não entra em "depois" (nem aceitou nem dispensou)
    const eva = await createUser();
    await detourDoc(eva.patient.id, 'exam_order');
    await examAt(eva.patient.id, 'eva-depois', after);

    // Fã: aceitou e o exame depois é de um DEPENDENTE (outro paciente do mesmo dono) → conta
    const fa = await createUser();
    const f1 = await detourDoc(fa.patient.id, 'exam_order');
    await apply(f1.id, fa.token);
    await handledAt(f1.id, T0);
    const filha = await createPatient(fa.user.id);
    await examAt(filha.id, 'filha-depois', after);

    const s = await buildDetourStats(30);
    expect(s.totals).toEqual({ documents: 7, applied: 5, dismissed: 1, pending: 1, acceptancePct: 71 });
    expect(s.after).toEqual({
      appliedPeople: 4, appliedUploadedLater: 2, appliedUploadedLaterPct: 50,
      dismissedPeople: 1, dismissedUploadedLater: 1, dismissedUploadedLaterPct: 100,
    });
  });

  it('período: documento de 40 dias atrás não entra em 30 dias (entra em 90); a janela abre na 0h de São Paulo', async () => {
    const u = await createUser();
    const velho = await detourDoc(u.patient.id, 'exam_order', new Date(Date.now() - 40 * 86400000));
    const novo = await detourDoc(u.patient.id, 'prescription');
    await apply(velho.id, u.token);
    await apply(novo.id, u.token, 'prescription');
    await handledAt(velho.id, new Date(Date.now() - 39 * 86400000));
    await handledAt(novo.id, new Date(Date.now() + 3600_000));

    expect((await buildDetourStats(30)).totals).toEqual({ documents: 1, applied: 1, dismissed: 0, pending: 0, acceptancePct: 100 });
    expect((await buildDetourStats(7)).totals.documents).toBe(1);
    const s90 = await buildDetourStats(90);
    expect(s90.days).toBe(90);
    expect(s90.totals).toEqual({ documents: 2, applied: 2, dismissed: 0, pending: 0, acceptancePct: 100 });

    // borda: since = 0h (São Paulo) de hoje − 29 dias. Um segundo antes fica fora; exatamente na borda entra.
    const edge = spDayStart(spDay(new Date(Date.now() - 29 * 86400000)));
    await detourDoc(u.patient.id, 'booking_ticket', new Date(edge.getTime() - 1000));
    await detourDoc(u.patient.id, 'booking_ticket', edge);
    const s30 = await buildDetourStats(30);
    expect(s30.totals.documents).toBe(2);
  });

  it('conta de teste e conta do dono ficam de fora quando o admin passa o filtro de contas reais', async () => {
    const a = await createUser();
    await detourDoc(a.patient.id, 'exam_order');
    const teste = await createUser();
    await prisma.user.update({ where: { id: teste.user.id }, data: { isTest: true } });
    await detourDoc(teste.patient.id, 'prescription');
    const dono = await createUser({ email: `dono.qa.dono.${Date.now()}@exemplo.com` });
    await detourDoc(dono.patient.id, 'prescription');

    const real = Prisma.sql`u."role" = 'OWNER' AND COALESCE(u."isTest", false) = false AND COALESCE(u."email", '') NOT ILIKE ${'%qa.dono%'}`;
    expect((await buildDetourStats(30, { real })).totals.documents).toBe(1);
    expect((await buildDetourStats(30)).totals.documents).toBe(3); // sem o filtro conta tudo
  });

  it('rota do admin: só admin entra; devolve o período, o início da janela e os totais', async () => {
    expect((await api().get('/api/admin/detour-stats')).status).toBe(401);
    const u = await createUser();
    await detourDoc(u.patient.id, 'exam_order');
    expect((await api().get('/api/admin/detour-stats').set(authHeader(u.token))).status).toBe(403);

    const admin = await createUser({ role: 'ADMIN' });
    const r = await api().get('/api/admin/detour-stats?days=7').set(authHeader(admin.token));
    expect(r.status).toBe(200);
    expect(r.body.days).toBe(7);
    expect(r.body.since).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(r.body.totals).toMatchObject({ documents: 1, applied: 0, dismissed: 0, pending: 1 });
    expect(r.body.byKind).toEqual([{ kind: 'exam_order', label: 'Pedido de exame', total: 1, applied: 0, dismissed: 0, pending: 1 }]);
    expect((await api().get('/api/admin/detour-stats?days=abc').set(authHeader(admin.token))).body.days).toBe(30);
  });

  it('banco vazio → zeros e percentuais null', async () => {
    expect(await buildDetourStats(30)).toEqual({
      days: 30,
      totals: { documents: 0, applied: 0, dismissed: 0, pending: 0, acceptancePct: null },
      byKind: [],
      after: { appliedPeople: 0, appliedUploadedLater: 0, appliedUploadedLaterPct: null, dismissedPeople: 0, dismissedUploadedLater: 0, dismissedUploadedLaterPct: null },
      untyped: 0,
    });
  });

  it('banco sem as colunas do desvio (drift P2022) → zeros, sem quebrar', async () => {
    const spy = vi.spyOn(prisma, '$queryRaw').mockRejectedValue(Object.assign(new Error('column exams.detourKind does not exist'), { code: 'P2022' }));
    try {
      const s = await buildDetourStats(30);
      expect(s.totals).toEqual({ documents: 0, applied: 0, dismissed: 0, pending: 0, acceptancePct: null });
      expect(s.byKind).toEqual([]);
      expect(s.after.appliedUploadedLaterPct).toBeNull();
    } finally { spy.mockRestore(); }
    // outro erro (banco fora) NÃO vira zero silencioso
    const spy2 = vi.spyOn(prisma, '$queryRaw').mockRejectedValue(new Error('connection refused'));
    try {
      await expect(buildDetourStats(30)).rejects.toThrow('connection refused');
    } finally { spy2.mockRestore(); }
  });
});
