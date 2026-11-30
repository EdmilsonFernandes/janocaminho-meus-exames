// DESVIO (30/11/26, ideia do dono): quem envia pedido de exame, receita ou comprovante de agendamento no
// lugar do resultado ganha um destino útil (lembrete / remédios) em vez de só "falhou".
// Cobre: a classificação com o tipo de desvio, a lista só com o que está escrito no documento, os destinos,
// e o documento saindo da lista de exames depois que a pessoa cuida dele.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { prisma } from '../src/prisma';
import { api, authHeader, createExam, createUser, resetDb } from './helpers';
import { classifyDoc, detourKindOf, docWhat, type DetourKind } from '../src/extraction/docPatterns';
import { isBackedByName, parseMoney, sanitizeDetour, tidyItemName } from '../src/extraction/docDetour';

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

// Sem sinal de exame ("Paciente:", nome de exame…): o pre-check já rejeita com o tipo certo.
const VACINA = 'Cartão de Vacina\nNome: Jose Lima\nInfluenza (dose anual)   Data de aplicação: 12/05/2026\nHepatite B (dose 2)      Data de aplicação: 20/08/2026\nLote da vacina: 123AB\nUnidade: UBS Central';
const NOTA = 'NOTA FISCAL DE SERVIÇO\nConsulta clínica geral  180,00\nTaxa de urgência  45,00\nVALOR TOTAL A PAGAR: R$ 225,00\nForma de pagamento: Pix\nCNPJ 12.345.678/0001-90';

async function setup(kind: DetourKind, opts: { sha?: string; reason?: string } = {}) {
  const u = await createUser();
  const exam = await createExam(u.patient.id, { status: 'FAILED', sha: opts.sha ?? `doc-${kind}` });
  await prisma.exam.update({
    where: { id: exam.id },
    data: {
      failureKind: 'not_a_document', detourKind: kind,
      extractionError: opts.reason ?? 'Isso é um PEDIDO de exame (solicitação do médico), não o resultado.',
    },
  });
  return { ...u, exam };
}

describe('classificação: documento que tem desvio', () => {
  it('todo documento conhecido que não é exame vem com o tipo: pedido, comprovante, receita, vacina, nota fiscal e os outros', () => {
    expect(classifyDoc('SOLICITAÇÃO DE PROCEDIMENTOS\nHipótese diagnóstica: lombalgia.\nProcedimento solicitado: fisioterapia.')).toMatchObject({ accept: false, strong: true, detour: 'exam_order' });
    expect(classifyDoc('Localizador de exames 39274. Resultados estarão disponíveis em 5 dias. Jejum de 8 horas.')).toMatchObject({ strong: true, detour: 'booking_ticket' });
    expect(classifyDoc('Receituário de controle especial. Uso contínuo. Tomar 1 comprimido de 12 em 12 horas. Xarope.')).toMatchObject({ strong: true, detour: 'prescription' });
    expect(classifyDoc(VACINA)).toMatchObject({ accept: false, strong: true, detour: 'vaccine' });
    expect(classifyDoc(NOTA)).toMatchObject({ accept: false, strong: true, detour: 'expense' });
    // atestado, carteirinha e documento pessoal: não têm destino próprio → "outro documento" (deixa de ser "falhou")
    for (const t of ['ATESTADO MÉDICO. Atesto que o paciente deverá permanecer afastado por 5 dias.', 'Carteirinha do plano\nNúmero da carteira: 123\nValidade da carteira: 12/2027', 'CARTEIRA NACIONAL DE HABILITAÇÃO\nFiliação: Maria']) {
      expect(classifyDoc(t)).toMatchObject({ accept: false, strong: true, detour: 'other' });
    }
    // o motivo gravado diz O QUE parece ser (o app usa isso para explicar, sem nova coluna)
    expect(docWhat(classifyDoc('ATESTADO MÉDICO. Atesto que o paciente deverá permanecer afastado por 5 dias.').reason)).toBe('um atestado médico');
    expect(docWhat(classifyDoc(VACINA).reason)).toBe('um comprovante de vacina');
    expect(docWhat('motivo que ninguém conhece')).toBeNull();
    expect(docWhat(undefined)).toBeNull();
    // a regra "resultado vence pedido" continua valendo
    expect(classifyDoc('Hemograma completo\nHemoglobina 13,5 g/dL\nCNPJ do laboratório: 12.345.678/0001-90')).toMatchObject({ accept: true });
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
    // documento INCERTO não vira desvio depois da extração: continua como falha, com "Re-extrair"
    expect(detourKindOf('ATESTADO MÉDICO. Atesto que o paciente deverá permanecer afastado por 5 dias.')).toBeNull();
    // cabeçalho de convênio existe em laudo de verdade: "cnpj", "carteirinha" e "dose aplicada" (monitorização
    // de medicamento) não bastam; só a frase que nunca aparece num resultado conta
    expect(detourKindOf('Paciente: Maria Souza\nCarteirinha: 456\nCNPJ 12.345.678/0001-90\nHemoglobina 13,5 g/dL')).toBeNull();
    expect(detourKindOf('Vancomicina - dose aplicada: 1 g\nPaciente: Jose Lima\nTrough: 12,4 mg/L')).toBeNull();
    // vacina e nota fiscal que passaram no pre-check (têm "Paciente:" ou nome de exame) são reconhecidos aqui
    expect(classifyDoc(`Paciente: Jose Lima\n${VACINA}`)).toMatchObject({ accept: true });
    expect(detourKindOf(`Paciente: Jose Lima\n${VACINA}`)).toBe('vaccine');
    const NOTA_COM_EXAME = `Hemograma completo\nPaciente: Maria Souza\n${NOTA}`;
    expect(classifyDoc(NOTA_COM_EXAME)).toMatchObject({ accept: true });
    expect(detourKindOf(NOTA_COM_EXAME)).toBe('expense');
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

  it('vacina: nome e a data escrita no documento (por vacina); nota fiscal: valor só se estiver no papel', () => {
    const v = sanitizeDetour('vaccine', { items: [
      { name: 'Influenza (dose anual)', date: '2026-05-12' }, { name: 'Hepatite B (dose 2)', date: '2026-08-20' },
      { name: 'Covid-19', date: '2026-01-01' }, { name: 'Febre amarela', date: 'ontem' },
    ] }, VACINA);
    // "Covid-19" não está escrito no documento → fora. "Febre amarela" também não está: as duas somem.
    expect(v.items).toEqual([{ name: 'Influenza (dose anual)', detail: '2026-05-12' }, { name: 'Hepatite B (dose 2)', detail: '2026-08-20' }]);
    expect(v).toMatchObject({ kind: 'vaccine', date: '', prep: '', amount: null });

    const n = sanitizeDetour('expense', { items: [{ name: 'Hemograma completo' }, { name: 'Taxa de urgência' }], total: 'R$ 225,00', date: '12/05/2026' }, `Hemograma completo\n${NOTA}`);
    expect(n.items.map((i) => i.name)).toEqual(['Hemograma completo', 'Taxa de urgência']);
    expect(n.amount).toBe(225);
    expect(n.date).toBe(''); // data solta no documento não entra: só AAAA-MM-DD
    expect(sanitizeDetour('expense', { items: [{ name: 'Ibuprofeno 600 mg' }], total: 'qualquer' }, NOTA).items).toEqual([]); // não está escrito no papel
    expect(sanitizeDetour('expense', { items: [], total: 'qualquer' }, NOTA).amount).toBeNull();
    expect(sanitizeDetour('exam_order', { items: [], total: 500 }, PEDIDO).amount).toBeNull(); // valor só existe em nota fiscal

    expect(parseMoney(12.5)).toBe(12.5);
    expect(parseMoney('1.234,56')).toBe(1234.56);
    expect(parseMoney('12,50')).toBe(12.5);
    expect(parseMoney('R$ 45')).toBe(45);
    expect(parseMoney('0')).toBeNull();
    expect(parseMoney(-3)).toBeNull();
    expect(parseMoney('grátis')).toBeNull();
  });
});

describe('rotas do desvio', () => {
  beforeEach(async () => { await resetDb(); doc.text = PEDIDO; llm.reply = ''; });

  it('GET devolve a lista lida no documento; exame sem desvio dá 409 e exame de outro usuário dá 404', async () => {
    const { exam, token } = await setup('exam_order');
    llm.reply = JSON.stringify({ items: [{ name: '1. Hemograma completo' }, { name: 'Glicose em jejum' }, { name: 'Colesterol total' }], date: '2026-12-10', prep: 'Jejum de 8 horas.' });
    const r = await api().get(`/api/exams/${exam.id}/detour`).set(authHeader(token));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ kind: 'exam_order', handled: false, items: [{ name: 'Hemograma completo', detail: '' }, { name: 'Glicose em jejum', detail: '' }], date: '2026-12-10', prep: 'Jejum de 8 horas.', amount: null });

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
    // o documento original fica anexado ao lembrete (botão "Ver documento" na agenda)
    expect(rem[0].sourceExamId).toBe(exam.id);
    const agenda = await api().get('/api/reminders').set(authHeader(token));
    expect(agenda.body.map((x: { sourceExamId: string | null }) => x.sourceExamId)).toEqual([exam.id]);

    const deNovo = await api().get(`/api/exams/${exam.id}/detour`).set(authHeader(token));
    expect(deNovo.body.handled).toBe(true);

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
    expect(rem).toMatchObject({ type: 'exame', title: 'Coleta de exame: Hemograma completo', sourceExamId: exam.id });
    expect(rem?.dueDate.toISOString()).toBe('2026-12-02T09:00:00.000Z');
    expect(rem?.note).toContain('Preparo: Jejum de 8 horas.');
  });

  it('comprovante de vacina: registra em Vacinas só as escolhidas, com a data escrita no papel ou a que a pessoa informou', async () => {
    const { exam, token } = await setup('vaccine');
    doc.text = VACINA;
    llm.reply = JSON.stringify({ items: [{ name: 'Influenza (dose anual)', date: '2026-05-12' }, { name: 'Hepatite B (dose 2)', date: '2026-08-20' }, { name: 'Covid-19', date: '2026-01-01' }] });
    const r = await api().get(`/api/exams/${exam.id}/detour`).set(authHeader(token));
    expect(r.body).toMatchObject({ kind: 'vaccine', handled: false });
    expect(r.body.items).toEqual([{ name: 'Influenza (dose anual)', detail: '2026-05-12' }, { name: 'Hepatite B (dose 2)', detail: '2026-08-20' }]);

    // sem data para a Hepatite B e sem nenhuma vacina escolhida → não grava nada
    expect((await api().post(`/api/exams/${exam.id}/detour`).set(authHeader(token)).send({ items: [{ name: 'Hepatite B (dose 2)', detail: '' }] })).status).toBe(400);
    expect((await api().post(`/api/exams/${exam.id}/detour`).set(authHeader(token)).send({ items: [] })).status).toBe(400);
    // data no futuro não vale
    const amanha = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    expect((await api().post(`/api/exams/${exam.id}/detour`).set(authHeader(token)).send({ items: [{ name: 'Hepatite B (dose 2)', detail: '' }], date: amanha })).status).toBe(400);
    expect(await prisma.vaccine.count()).toBe(0);

    const ok = await api().post(`/api/exams/${exam.id}/detour`).set(authHeader(token))
      .send({ items: [{ name: 'Influenza (dose anual)', detail: '2026-05-12' }, { name: 'Hepatite B (dose 2)', detail: '' }], date: '2026-09-01' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ kind: 'vaccine', created: 2, redirectTo: '/vacinas' });
    const vacinas = await prisma.vaccine.findMany({ where: { patientId: exam.patientId }, orderBy: { name: 'asc' } });
    expect(vacinas.map((v) => [v.name, v.dateApplied.toISOString().slice(0, 10), v.sourceExamId])).toEqual([
      ['Hepatite B (dose 2)', '2026-09-01', exam.id], // a data que a pessoa informou (o papel não dizia)
      ['Influenza (dose anual)', '2026-05-12', exam.id], // a data escrita no papel
    ]);
    expect(vacinas[0].note).toMatch(/^Do comprovante de vacina enviado em \d{2}\/\d{2}\/\d{4}\.$/);
    expect(await prisma.reminder.count({ where: { patientId: exam.patientId } })).toBe(0);
  });

  it('nota fiscal: lança em Gastos com o valor e a descrição que a pessoa confirmou; valor inválido não grava', async () => {
    const { exam, token } = await setup('expense', { reason: 'Isso parece uma NOTA FISCAL/RECIBO/COBRANÇA, não um exame médico.' });
    doc.text = NOTA;
    llm.reply = JSON.stringify({ items: [{ name: 'Consulta clínica geral' }], total: 225, date: '' });
    const r = await api().get(`/api/exams/${exam.id}/detour`).set(authHeader(token));
    expect(r.body).toMatchObject({ kind: 'expense', amount: 225 });
    expect(r.body.items.map((i: { name: string }) => i.name)).toEqual(['Consulta clínica geral']);

    for (const body of [{ description: 'Consulta', amount: 0 }, { description: 'Consulta', amount: 'abc' }, { description: '', amount: 50 }, { description: 'Consulta', amount: 5_000_000 }]) {
      expect((await api().post(`/api/exams/${exam.id}/detour`).set(authHeader(token)).send(body)).status).toBe(400);
    }
    expect((await api().post(`/api/exams/${exam.id}/detour`).set(authHeader(token)).send({ description: 'Consulta', amount: 50, date: '2026-02-30' })).status).toBe(400); // data impossível
    expect(await prisma.expense.count()).toBe(0);

    const ok = await api().post(`/api/exams/${exam.id}/detour`).set(authHeader(token))
      .send({ description: 'Consulta clínica geral', amount: '225.00', date: '2026-11-20', category: 'Consulta' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ kind: 'expense', created: 1, redirectTo: '/despesas' });
    const gastos = await prisma.expense.findMany();
    expect(gastos).toHaveLength(1);
    expect(gastos[0]).toMatchObject({ description: 'Consulta clínica geral', amount: 225, category: 'Consulta', patientId: exam.patientId, sourceExamId: exam.id });
    expect(gastos[0].spentAt.toISOString().slice(0, 10)).toBe('2026-11-20');
    // categoria fora da lista cai em "Outro"; sem data fica hoje
    await prisma.exam.update({ where: { id: exam.id }, data: { detourHandledAt: null } });
    expect((await api().post(`/api/exams/${exam.id}/detour`).set(authHeader(token)).send({ description: 'Farmácia', amount: 30, category: 'Gaming' })).status).toBe(200);
    const segundo = await prisma.expense.findFirst({ where: { description: 'Farmácia' } });
    expect(segundo?.category).toBe('Outro');
    expect(segundo?.spentAt.toISOString().slice(0, 10)).toBe(new Date().toISOString().slice(0, 10));
  });

  it('atestado, carteirinha e afins: o app diz o que parece ser, não gasta IA, e a pessoa guarda na agenda ou tira da lista', async () => {
    const { exam, token } = await setup('other', { reason: 'Isso é um ATESTADO MÉDICO (afastamento/condição de saúde), não um resultado de exame. Guarde-o para apresentação — o Dr. Exame lê resultados de exames.' });
    llm.reply = JSON.stringify({ items: [{ name: 'Nao deveria ser lido' }] });
    const r = await api().get(`/api/exams/${exam.id}/detour`).set(authHeader(token));
    expect(r.body).toEqual({ kind: 'other', handled: false, items: [], date: '', prep: '', amount: null, what: 'um atestado médico' });

    expect((await api().post(`/api/exams/${exam.id}/detour`).set(authHeader(token)).send({ title: 'x' })).status).toBe(400);
    expect((await api().post(`/api/exams/${exam.id}/detour`).set(authHeader(token)).send({ title: 'Atestado médico' })).status).toBe(400); // sem data
    const ok = await api().post(`/api/exams/${exam.id}/detour`).set(authHeader(token)).send({ title: 'Atestado médico — apresentar no trabalho', dueDate: '2026-12-05T12:00:00Z' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ kind: 'other', created: 1, redirectTo: '/lembretes' });
    const rem = await prisma.reminder.findMany();
    expect(rem).toHaveLength(1);
    expect(rem[0]).toMatchObject({ title: 'Atestado médico — apresentar no trabalho', type: null, sourceExamId: exam.id });
    expect(rem[0].note).toContain('Ver documento');
    expect(await prisma.medication.count({ where: { patientId: exam.patientId } })).toBe(0);
    expect((await api().get('/api/exams').set(authHeader(token))).body).toHaveLength(0);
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
    expect(meds.map((m) => m.sourceExamId)).toEqual([exam.id, exam.id]);
    // a lista de remédios devolve o campo (botão "Ver receita")
    const lista = await api().get('/api/medications').set(authHeader(token));
    expect(lista.body.map((m: { name: string; sourceExamId: string | null }) => [m.name, m.sourceExamId])).toEqual([['Losartana 50 mg', exam.id], ['Metformina 850 mg', exam.id]]);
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
