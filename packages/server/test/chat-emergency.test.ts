// REDE DE EMERGÊNCIA no chat (02/12/26) — o que a ROTA entrega. O stream em si (ordem dos eventos,
// regra no prompt, IA fora do ar) está em chat-emergency-stream.test.ts, com o streamChat real.
//
// Regra: frase de sintoma grave ou de ideação suicida → o aviso de socorro não depende da IA.
//  - pula o pré-roteador e o cache (responderiam sem o aviso);
//  - nunca é bloqueado por falta de crédito;
//  - fica gravado com o turno (o histórico reaberto volta a mostrar o cartão);
//  - vale para os DOIS chats: a tela do chat e o chat embutido da tela do exame.
import { describe, it, expect, vi } from 'vitest';
import { api, authHeader, createExam, createItem, createUser, getUserCredits, resetDb } from './helpers';
import { prisma } from '../src/prisma';
import { tryLocalAnswer } from '../src/analysis/chat-router';
import { streamChat } from '../src/analysis/chat';
import { emergencyGuidance } from '@meus-exames/shared';

const llm = vi.mocked(streamChat); // mockado globalmente em setup.ts
const EMERGENCIA = 'estou com dor no peito e falta de ar';
const CRISE = 'quero me matar';
const NORMAL = 'Pode me explicar o que esses resultados significam para a minha saúde?';

const eventos = (r: { text: string }) =>
  r.text.split('\n\n').filter((p) => p.startsWith('data: ')).map((p) => JSON.parse(p.slice(6)));

/** Espera a ROTA terminar de gravar o turno (o mock do streamChat resolve antes do create no banco). */
const esperarTurnos = (where: object) =>
  vi.waitFor(async () => {
    expect(await prisma.aiAnalysis.count({ where })).toBeGreaterThan(0);
  }, { timeout: 4000 });

async function ultimoTurno(patientId: string) {
  await esperarTurnos({ patientId, type: 'CHAT' });
  expect(llm).toHaveBeenCalled();
  const chamada = llm.mock.calls[llm.mock.calls.length - 1][0];
  const salvo = await prisma.aiAnalysis.findFirstOrThrow({ where: { patientId, type: 'CHAT' }, orderBy: { createdAt: 'desc' } });
  return { chamada, salvo };
}

describe('chat /api/chat — rede de emergência', () => {
  it('turno de emergência: pula o pré-roteador e entrega os tipos ao streamChat', async () => {
    await resetDb();
    llm.mockClear();
    const u = await createUser({ credits: 100 });
    const exam = await createExam(u.patient.id, { title: 'Check-up', performedAt: new Date('2026-11-20T12:00:00Z') });
    await createItem(exam.id, { name: 'TSH', nameCanonical: 'TSH', valueNumeric: 7.32, valueText: '7,32', unit: 'µUI/mL', refLow: 0.4, refHigh: 4.0, flag: 'HIGH', isAbnormal: true });

    // Controle: a pergunta cita um marcador — sozinha, o pré-roteador responderia com o último valor
    // (sem aviso de socorro nenhum). É exatamente o caminho que a rede de emergência precisa pular.
    const sozinha = 'qual foi meu último TSH? estou com dor no peito';
    const controle = await tryLocalAnswer({ message: sozinha, userId: u.user.id, patientId: u.patient.id });
    expect(controle.answered).toBe(true);

    const r = await api().post('/api/chat').set(authHeader(u.token)).send({ message: sozinha, patientId: u.patient.id });
    expect(r.status).toBe(200);
    const { chamada, salvo } = await ultimoTurno(u.patient.id);
    expect(chamada.emergency).toEqual({ kinds: ['emergency'] });
    expect(chamada.message).toBe(sozinha);
    expect((salvo.structured as any)?.emergency).toEqual({ kinds: ['emergency'] });
  });

  it('sem crédito: o aviso fixo sai do mesmo jeito (nada de 402) e não debita', async () => {
    await resetDb();
    llm.mockClear();
    const u = await createUser({ credits: 0 });

    const r = await api().post('/api/chat').set(authHeader(u.token)).send({ message: EMERGENCIA, patientId: u.patient.id });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('text/event-stream');
    const ev = eventos(r);
    expect(ev[0]).toEqual({ type: 'emergency', kinds: ['emergency'] });
    expect(ev[1]).toEqual({ type: 'delta', delta: emergencyGuidance(['emergency']) });
    expect(ev[ev.length - 1]).toEqual({ type: 'done', usage: null, model: 'emergency' });
    expect(llm).not.toHaveBeenCalled(); // sem crédito não chama IA — mas o aviso já foi entregue
    expect(await getUserCredits(u.user.id)).toBe(0);

    await esperarTurnos({ patientId: u.patient.id, type: 'CHAT' });
    const salvo = await prisma.aiAnalysis.findFirstOrThrow({ where: { patientId: u.patient.id, type: 'CHAT' } });
    expect(salvo.modelUsed).toBe('offline');
    expect(salvo.contentMd).toBe(emergencyGuidance(['emergency']));
    expect((salvo.structured as any)?.emergency).toEqual({ kinds: ['emergency'] });
  });

  it('sem crédito e mensagem NORMAL: continua 402 (o que era antes não muda)', async () => {
    await resetDb();
    llm.mockClear();
    const u = await createUser({ credits: 0 });
    const r = await api().post('/api/chat').set(authHeader(u.token)).send({ message: NORMAL, patientId: u.patient.id });
    expect(r.status).toBe(402);
    expect(r.body.error).toBe('insufficient_credits');
    expect(llm).not.toHaveBeenCalled();
  });

  it('mensagem normal: nada muda — sem marca de emergência na chamada nem no turno salvo', async () => {
    await resetDb();
    llm.mockClear();
    const u = await createUser({ credits: 100 });
    const r = await api().post('/api/chat').set(authHeader(u.token)).send({ message: NORMAL, patientId: u.patient.id });
    expect(r.status).toBe(200);
    const { chamada, salvo } = await ultimoTurno(u.patient.id);
    expect(chamada.emergency).toBeUndefined();
    expect((salvo.structured as any)?.emergency).toBeUndefined();
  });

  it('o histórico devolve a marca de emergência do turno (o cartão volta quando a conversa reabre)', async () => {
    await resetDb();
    llm.mockClear();
    const u = await createUser({ credits: 100 });
    await api().post('/api/chat').set(authHeader(u.token)).send({ message: CRISE, patientId: u.patient.id });
    await ultimoTurno(u.patient.id);

    const h = await api().get('/api/chat').set(authHeader(u.token)).query({ patientId: u.patient.id });
    expect(h.status).toBe(200);
    expect(h.body.at(-1).userMessage).toBe(CRISE);
    expect(h.body.at(-1).structured.emergency).toEqual({ kinds: ['crisis'] });
  });
});

describe('chat da tela do exame /api/analyses/:id/chat — mesma rede', () => {
  async function cenario(credits: number) {
    await resetDb();
    llm.mockClear();
    const u = await createUser({ credits });
    const exam = await createExam(u.patient.id, { title: 'Check-up', performedAt: new Date('2026-11-20T12:00:00Z') });
    const resumo = await prisma.aiAnalysis.create({
      data: { type: 'SUMMARY', patientId: u.patient.id, examId: exam.id, contentMd: 'Resumo de teste', modelUsed: 'glm-4.6' },
    });
    return { u, resumo };
  }

  it('turno de emergência: o streamChat recebe os tipos e o turno é gravado com a marca', async () => {
    const { u, resumo } = await cenario(100);

    const r = await api().post(`/api/analyses/${resumo.id}/chat`).set(authHeader(u.token)).send({ message: CRISE });
    expect(r.status).toBe(200);
    await esperarTurnos({ parentAnalysisId: resumo.id, type: 'CHAT' });
    expect(llm).toHaveBeenCalled();
    expect(llm.mock.calls[llm.mock.calls.length - 1][0].emergency).toEqual({ kinds: ['crisis'] });

    const turno = await prisma.aiAnalysis.findFirstOrThrow({ where: { parentAnalysisId: resumo.id, type: 'CHAT' } });
    expect((turno.structured as any)?.emergency).toEqual({ kinds: ['crisis'] });
  });

  it('mensagem normal: sem marca', async () => {
    const { u, resumo } = await cenario(100);

    const r = await api().post(`/api/analyses/${resumo.id}/chat`).set(authHeader(u.token)).send({ message: 'o que significa esse resultado?' });
    expect(r.status).toBe(200);
    await esperarTurnos({ parentAnalysisId: resumo.id, type: 'CHAT' });
    expect(llm).toHaveBeenCalled();
    expect(llm.mock.calls[llm.mock.calls.length - 1][0].emergency).toBeUndefined();
  });
});
