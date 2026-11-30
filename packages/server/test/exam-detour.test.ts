// DESVIO (30/11/26, ideia do dono): quem envia pedido de exame, receita ou comprovante de agendamento no
// lugar do resultado ganha um destino útil (lembrete / remédios) em vez de só "falhou".
// Cobre: a classificação com o tipo de desvio, a lista só com o que está escrito no documento, os destinos,
// e o documento saindo da lista de exames depois que a pessoa cuida dele.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { prisma } from '../src/prisma';
import { api, authHeader, createExam, createUser, resetDb } from './helpers';
import { classifyDoc, detourKindOf } from '../src/extraction/docPatterns';
import { isBackedByName, sanitizeDetour, tidyItemName } from '../src/extraction/docDetour';

const doc = vi.hoisted(() => ({ text: '' }));
vi.mock('../src/extraction/docDetour', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/extraction/docDetour')>();
  return { ...actual, textFromExamFile: async () => doc.text }; // sem OCR/arquivo no teste
});
const llm = vi.hoisted(() => ({ reply: '' }));
vi.mock('../src/llm', () => ({
  getLlm: () => ({ complete: async () => ({ text: llm.reply }) }),
  getModel: () => 'test-model',
}));

const PEDIDO = 'SOLICITACAO DE EXAMES\nPaciente: Maria Souza\nHipotese diagnostica: check-up\n1. Hemograma completo\n2. Glicose em jejum\n3. TSH\nMedico solicitante: Dr. Ana';

async function setup(kind: 'exam_order' | 'booking_ticket' | 'prescription', opts: { sha?: string } = {}) {
  const u = await createUser();
  const exam = await createExam(u.patient.id, { status: 'FAILED', sha: opts.sha ?? `doc-${kind}` });
  await prisma.exam.update({
    where: { id: exam.id },
    data: { failureKind: 'not_a_document', detourKind: kind, extractionError: 'Isso é um PEDIDO de exame (solicitação do médico), não o resultado.' },
  });
  return { ...u, exam };
}

describe('classificação: documento que tem desvio', () => {
  it('pedido, comprovante e receita vêm com o tipo; atestado e nota fiscal não', () => {
    expect(classifyDoc('SOLICITAÇÃO DE PROCEDIMENTOS\nHipótese diagnóstica: lombalgia.\nProcedimento solicitado: fisioterapia.')).toMatchObject({ accept: false, strong: true, detour: 'exam_order' });
    expect(classifyDoc('Localizador de exames 39274. Resultados estarão disponíveis em 5 dias. Jejum de 8 horas.')).toMatchObject({ strong: true, detour: 'booking_ticket' });
    expect(classifyDoc('Receituário de controle especial. Uso contínuo. Tomar 1 comprimido de 12 em 12 horas. Xarope.')).toMatchObject({ strong: true, detour: 'prescription' });
    const atestado = classifyDoc('ATESTADO MÉDICO. Atesto que o paciente deverá permanecer afastado por 5 dias.') as Record<string, unknown>;
    expect(atestado).toMatchObject({ accept: false, strong: true });
    expect(atestado.detour).toBeUndefined();
    expect(classifyDoc('ASTEFARMA COMERCIO DE MEDICAMENTOS LTDA CNPJ 12.345.678/0001-90')).toMatchObject({ strong: true });
  });

  it('a regra "resultado vence pedido" continua: laudo com a palavra pedido no cabeçalho é aceito', () => {
    const laudo = 'Pedido médico: Dr. Ana\nHemoglobina 13,5 g/dL   Valor de referência: 12,0 - 16,0\nGlicose 92 mg/dL   Referência: 70 - 99';
    expect(classifyDoc(laudo)).toMatchObject({ accept: true });
  });

  it('pedido que lista exames conhecidos passa no pre-check (vai para a IA) — por isso existe o reconhecimento no guard de 0 itens', () => {
    expect(classifyDoc(PEDIDO)).toMatchObject({ accept: true }); // "Hemograma", "TSH" e "Paciente:" enganam o pre-check
    expect(detourKindOf(PEDIDO)).toBe('exam_order');
    expect(detourKindOf('Localizador de exames 39274. Resultados estarão disponíveis em 5 dias.')).toBe('booking_ticket');
    expect(detourKindOf('Receituário de controle especial. Uso contínuo. Tomar 1 comprimido.')).toBe('prescription');
    // laudo de verdade (com "Paciente:" no cabeçalho) não é desviado
    const laudo = 'Hemoglobina 13,5 g/dL   Valor de referência: 12,0 - 16,0\nGlicose 92 mg/dL   Referência: 70 - 99\nPaciente: Maria Souza';
    expect(detourKindOf(laudo)).toBeNull();
    expect(detourKindOf('')).toBeNull();
    expect(detourKindOf('ATESTADO MÉDICO. Atesto que o paciente deverá permanecer afastado por 5 dias.')).toBeNull();
  });
});

describe('lista sugerida: só o que está escrito no documento', () => {
  it('tira numeração e rótulo de formulário do nome', () => {
    expect(tidyItemName(' 2. Hemograma  completo ')).toBe('Hemograma completo');
    expect(tidyItemName('Exame: TSH')).toBe('TSH');
    expect(tidyItemName('- Glicose em jejum:')).toBe('Glicose em jejum');
  });

  it('exige respaldo no texto (tolerante a acento e maiúscula)', () => {
    expect(isBackedByName('Glicose em jejum', PEDIDO)).toBe(true);
    expect(isBackedByName('Glicemia', 'glicemia de jejum 92')).toBe(true);
    expect(isBackedByName('Colesterol total', PEDIDO)).toBe(false);
    expect(isBackedByName('TSH', PEDIDO)).toBe(true); // sigla curta não tem palavra de 4+ letras: passa
  });

  it('descarta inventado e repetido, limita a lista e só aceita data ISO', () => {
    const s = sanitizeDetour('exam_order', {
      exams: [
        { name: '1. Hemograma completo' }, { name: 'Hemograma Completo' }, { name: 'Glicose em jejum' },
        { name: 'Colesterol total' }, { name: '' }, { name: 'TSH' },
      ],
      date: 'amanhã', prep: 'Jejum de 8 horas.',
    }, PEDIDO);
    expect(s.items.map((i) => i.name)).toEqual(['Hemograma completo', 'Glicose em jejum', 'TSH']);
    expect(s.date).toBe('');
    expect(s.prep).toBe('Jejum de 8 horas.');
    expect(sanitizeDetour('exam_order', { exams: [{ name: 'TSH' }], date: '2026-12-10' }, PEDIDO).date).toBe('2026-12-10');
    expect(sanitizeDetour('prescription', { medications: [{ name: 'Losartana 50 mg', dosage: '50 mg' }] }, 'Losartana 50 mg uso oral').items).toEqual([{ name: 'Losartana 50 mg', detail: '50 mg' }]);
    expect(sanitizeDetour('exam_order', 'não é json', PEDIDO).items).toEqual([]);
  });
});

describe('rotas do desvio', () => {
  beforeEach(async () => { await resetDb(); doc.text = PEDIDO; llm.reply = ''; });

  it('GET devolve a lista lida no documento; exame sem desvio dá 409 e exame de outro usuário dá 404', async () => {
    const { exam, token } = await setup('exam_order');
    llm.reply = JSON.stringify({ items: [{ name: '1. Hemograma completo' }, { name: 'Glicose em jejum' }, { name: 'Colesterol total' }], date: '2026-12-10', prep: 'Jejum de 8 horas.' });
    const r = await api().get(`/api/exams/${exam.id}/detour`).set(authHeader(token));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ kind: 'exam_order', handled: false, items: [{ name: 'Hemograma completo', detail: '' }, { name: 'Glicose em jejum', detail: '' }], date: '2026-12-10', prep: 'Jejum de 8 horas.' });

    expect((await api().get(`/api/exams/${exam.id}/detour`).set(authHeader((await createUser()).token))).status).toBe(404);

    const u2 = await createUser();
    const comum = await createExam(u2.patient.id, { status: 'FAILED', sha: 'comum' });
    await prisma.exam.update({ where: { id: comum.id }, data: { failureKind: 'low_quality' } });
    expect((await api().get(`/api/exams/${comum.id}/detour`).set(authHeader(u2.token))).status).toBe(409);
  });

  it('IA fora do ar → lista vazia, e a pessoa ainda sai com um lembrete genérico', async () => {
    const { exam, token } = await setup('exam_order');
    llm.reply = 'qualquer coisa que não é json';
    const r = await api().get(`/api/exams/${exam.id}/detour`).set(authHeader(token));
    expect(r.status).toBe(200);
    expect(r.body.items).toEqual([]);

    const applied = await api().post(`/api/exams/${exam.id}/detour`).set(authHeader(token)).send({});
    expect(applied.status).toBe(200);
    const rem = await prisma.reminder.findMany({ where: { patientId: exam.patientId } });
    expect(rem).toHaveLength(1);
    expect(rem[0].title).toBe('Buscar o resultado do exame pedido');
    expect(rem[0].type).toBe('exame');
  });

  it('pedido de exame: UM lembrete com os exames confirmados; depois o documento sai da lista e não repet', async () => {
    const { exam, token } = await setup('exam_order');
    const before = await api().get('/api/exams').set(authHeader(token));
    expect(before.body.map((e: { id: string }) => e.id)).toContain(exam.id);

    const r = await api().post(`/api/exams/${exam.id}/detour`).set(authHeader(token))
      .send({ items: [{ name: 'Hemograma completo' }, { name: 'Glicose em jejum' }, { name: 'Hemograma completo' }], dueDate: '2026-12-10T12:00:00Z', prep: 'Jejum de 8 horas.' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, kind: 'exam_order', created: 1, redirectTo: '/lembretes' });

    const rem = await prisma.reminder.findMany({ where: { patientId: exam.patientId } });
    expect(rem).toHaveLength(1);
    expect(rem[0]).toMatchObject({ type: 'exame', title: 'Fazer os 2 exames pedidos', done: false });
    expect(rem[0].dueDate.toISOString()).toBe('2026-12-10T12:00:00.000Z');
    expect(rem[0].note).toContain('Hemograma completo, Glicose em jejum');
    expect(rem[0].note).toContain('Jejum de 8 horas');

    // cuidou do documento: some da lista (o registro continua, para auditoria e admin)
    const after = await api().get('/api/exams').set(authHeader(token));
    expect(after.body.map((e: { id: string }) => e.id)).not.toContain(exam.id);
    expect((await api().get('/api/exams?status=FAILED').set(authHeader(token))).body).toHaveLength(0);
    expect((await prisma.exam.findUnique({ where: { id: exam.id } }))?.detourHandledAt).toBeInstanceOf(Date);
    expect((await api().post(`/api/exams/${exam.id}/detour`).set(authHeader(token)).send({ items: [{ name: 'TSH' }] })).status).toBe(409);
  });

  it('comprovante de agendamento: lembrete da coleta com a data e o preparo', async () => {
    const { exam, token } = await setup('booking_ticket');
    const r = await api().post(`/api/exams/${exam.id}/detour`).set(authHeader(token))
      .send({ items: [{ name: 'Hemograma completo' }], dueDate: '2026-12-02T09:00:00Z', prep: 'Jejum de 8 horas.' });
    expect(r.status).toBe(200);
    const rem = await prisma.reminder.findFirst({ where: { patientId: exam.patientId } });
    expect(rem).toMatchObject({ type: 'exame', title: 'Coleta de exame: Hemograma completo' });
    expect(rem?.dueDate.toISOString()).toBe('2026-12-02T09:00:00.000Z');
    expect(rem?.note).toContain('Preparo: Jejum de 8 horas.');
    const deNovo = await api().get(`/api/exams/${exam.id}/detour`).set(authHeader(token));
    expect(deNovo.body.handled).toBe(true);
  });

  it('receita: cadastra os remédios confirmados com a dose; sem nenhum escolhido dá 400', async () => {
    const { exam, token } = await setup('prescription');
    expect((await api().post(`/api/exams/${exam.id}/detour`).set(authHeader(token)).send({ items: [] })).status).toBe(400);
    const r = await api().post(`/api/exams/${exam.id}/detour`).set(authHeader(token))
      .send({ items: [{ name: 'Losartana 50 mg', detail: '50 mg' }, { name: 'Metformina 850 mg', detail: '850 mg' }] });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ kind: 'prescription', created: 2, redirectTo: '/medicamentos' });
    const meds = await prisma.medication.findMany({ where: { patientId: exam.patientId }, orderBy: { name: 'asc' } });
    expect(meds.map((m) => [m.name, m.dosage, m.active])).toEqual([['Losartana 50 mg', '50 mg', true], ['Metformina 850 mg', '850 mg', true]]);
    expect(meds[0].notes).toMatch(/^Da receita enviada em \d{2}\/\d{2}\/\d{4}\.$/);
    expect(await prisma.reminder.count({ where: { patientId: exam.patientId } })).toBe(0);
  });

  it('"não quero" só tira o documento da lista; exame de outra pessoa não some', async () => {
    const { exam, token } = await setup('exam_order');
    const outro = await setup('exam_order', { sha: 'doc-outro' });
    expect((await api().post(`/api/exams/${exam.id}/detour/dismiss`).set(authHeader(outro.token))).status).toBe(404);
    expect((await api().post(`/api/exams/${exam.id}/detour/dismiss`).set(authHeader(token))).status).toBe(200);
    expect((await api().get('/api/exams').set(authHeader(token))).body).toHaveLength(0);
    expect(await prisma.exam.count({ where: { id: exam.id } })).toBe(1);
    expect((await api().get('/api/exams').set(authHeader(outro.token))).body).toHaveLength(1); // o do outro continua lá
    const log = await prisma.auditLog.findMany({ where: { action: 'EXAM_DETOUR_DISMISSED' }, select: { targetType: true, actorId: true } });
    expect(log).toHaveLength(1);
    expect(log[0].targetType).toBe('EXAM');
  });
});
