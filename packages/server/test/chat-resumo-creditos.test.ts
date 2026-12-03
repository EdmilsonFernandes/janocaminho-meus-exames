// CHAT DA TELA DO EXAME — CRÉDITO (02/12/26, autorizado pelo dono: "corrija o chat").
// A tela do exame mostrava "2 por pergunta", mas a rota POST /analyses/:id/chat nunca debitava: o
// chat saía de graça por ali e custava 2 pela tela do chat. Agora vale a MESMA regra de lá:
// débito atômico antes da IA, reembolso se a IA falhar ou estiver fora do ar, e emergência nunca
// bloqueada por falta de crédito (rede de emergência).
import { describe, it, expect, vi } from 'vitest';
import { api, authHeader, createExam, createUser, getUserCredits, resetDb } from './helpers';
import { prisma } from '../src/prisma';
import { streamChat } from '../src/analysis/chat';
import { emergencyGuidance } from '@meus-exames/shared';
import { CREDIT_COSTS } from '../src/utils/credits';

const llm = vi.mocked(streamChat); // mockado globalmente em setup.ts
const CUSTO = CREDIT_COSTS.chat;
const PERGUNTA = 'o que significa esse resultado?';
const EMERGENCIA = 'estou com dor no peito e falta de ar';

/** streamChat "sem IA": encerra o SSE (como o real faz) e devolve `offline: true` → a rota reembolsa. */
const responderSemIa = (text: string, model: string) => async ({ res }: any) => {
  if (res.setHeader) res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  if (res.write) { res.write(`data: ${JSON.stringify({ type: 'delta', delta: text })}\n\n`); res.write(`data: ${JSON.stringify({ type: 'done', usage: null, model })}\n\n`); }
  if (res.end) res.end();
  return { text, model, sources: [], offline: true };
};

async function cenario(credits: number) {
  await resetDb();
  llm.mockClear();
  const u = await createUser({ credits });
  const exam = await createExam(u.patient.id, { title: 'Check-up', performedAt: new Date('2026-11-20T12:00:00Z') });
  const resumo = await prisma.aiAnalysis.create({
    data: { type: 'SUMMARY', patientId: u.patient.id, examId: exam.id, contentMd: 'Resumo de teste', modelUsed: 'glm-4.6' },
  });
  const perguntar = (mensagem: string) =>
    api().post(`/api/analyses/${resumo.id}/chat`).set(authHeader(u.token)).send({ message: mensagem });
  const extrato = () => prisma.creditTransaction.findMany({ where: { userId: u.user.id }, orderBy: { createdAt: 'asc' } });
  return { u, resumo, perguntar, extrato };
}

const eventos = (r: { text: string }) =>
  r.text.split('\n\n').filter((p) => p.startsWith('data: ')).map((p) => JSON.parse(p.slice(6)));

describe('chat da tela do exame — cobrança', () => {
  it('pergunta normal: debita o custo do chat e grava a linha no extrato', async () => {
    const { u, perguntar, extrato } = await cenario(100);
    const r = await perguntar(PERGUNTA);
    expect(r.status).toBe(200);
    await vi.waitFor(async () => {
      expect(await prisma.aiAnalysis.count({ where: { type: 'CHAT' } })).toBe(1);
    }, { timeout: 4000 });
    expect(await getUserCredits(u.user.id)).toBe(100 - CUSTO);
    const linhas = await extrato();
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ delta: -CUSTO, kind: 'ai_chat', label: 'Chat com a IA' });
  });

  it('duas perguntas, dois débitos', async () => {
    const { u, perguntar } = await cenario(100);
    await perguntar(PERGUNTA);
    await vi.waitFor(async () => {
      expect(await prisma.aiAnalysis.count({ where: { type: 'CHAT' } })).toBe(1);
    }, { timeout: 4000 });
    await perguntar('e esse valor, é alto?');
    await vi.waitFor(async () => {
      expect(await prisma.aiAnalysis.count({ where: { type: 'CHAT' } })).toBe(2);
    }, { timeout: 4000 });
    expect(await getUserCredits(u.user.id)).toBe(100 - 2 * CUSTO);
  });

  it('sem crédito: 402, a IA não é chamada e nada é debitado', async () => {
    const { u, perguntar, extrato } = await cenario(0);
    const r = await perguntar(PERGUNTA);
    expect(r.status).toBe(402);
    expect(r.body.error).toBe('insufficient_credits');
    expect(llm).not.toHaveBeenCalled();
    expect(await getUserCredits(u.user.id)).toBe(0);
    expect(await prisma.aiAnalysis.count({ where: { type: 'CHAT' } })).toBe(0);
    expect(await extrato()).toHaveLength(0);
  });

  it('crédito insuficiente para UMA pergunta (1 crédito, custo 2): não debita e responde 402', async () => {
    const { u, perguntar } = await cenario(1);
    const r = await perguntar(PERGUNTA);
    expect(r.status).toBe(402);
    expect(await getUserCredits(u.user.id)).toBe(1);
    expect(llm).not.toHaveBeenCalled();
  });

  it('IA falha: devolve o crédito e registra o reembolso no extrato', async () => {
    const { u, perguntar, extrato } = await cenario(100);
    llm.mockRejectedValueOnce(new Error('IA fora do ar'));
    const r = await perguntar(PERGUNTA);
    expect(r.status).toBeGreaterThanOrEqual(500);
    await vi.waitFor(async () => {
      expect(await getUserCredits(u.user.id)).toBe(100);
    }, { timeout: 4000 });
    const linhas = await extrato();
    expect(linhas.map((l) => [l.delta, l.kind])).toEqual([[-CUSTO, 'ai_chat'], [CUSTO, 'ai_chat_refund']]);
  });

  it('IA indisponível (resposta sem IA): devolve o crédito e grava o turno como sem IA', async () => {
    const { u, perguntar } = await cenario(100);
    llm.mockImplementationOnce(responderSemIa('Resposta só com os dados do exame.', 'offline'));
    const r = await perguntar(PERGUNTA);
    expect(r.status).toBe(200);
    await vi.waitFor(async () => {
      expect(await getUserCredits(u.user.id)).toBe(100);
    }, { timeout: 4000 });
    const turno = await prisma.aiAnalysis.findFirstOrThrow({ where: { type: 'CHAT' } });
    expect(turno.modelUsed).toBe('offline');
  });
});

describe('chat da tela do exame — emergência x crédito', () => {
  it('sem crédito: o aviso fixo sai do mesmo jeito (200, nada de 402) e nada é debitado', async () => {
    const { u, perguntar, extrato } = await cenario(0);
    const r = await perguntar(EMERGENCIA);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('text/event-stream');
    const ev = eventos(r);
    expect(ev[0]).toEqual({ type: 'emergency', kinds: ['emergency'] });
    expect(ev[1]).toEqual({ type: 'delta', delta: emergencyGuidance(['emergency']) });
    expect(ev[ev.length - 1]).toMatchObject({ type: 'done', model: 'emergency' });
    expect(llm).not.toHaveBeenCalled();
    expect(await getUserCredits(u.user.id)).toBe(0);
    expect(await extrato()).toHaveLength(0);
    await vi.waitFor(async () => {
      expect(await prisma.aiAnalysis.count({ where: { type: 'CHAT' } })).toBe(1);
    }, { timeout: 4000 });
    const turno = await prisma.aiAnalysis.findFirstOrThrow({ where: { type: 'CHAT' } });
    expect(turno.modelUsed).toBe('offline');
    expect((turno.structured as any)?.emergency).toEqual({ kinds: ['emergency'] });
  });

  it('com crédito e a IA fora do ar: o aviso é entregue e o crédito volta', async () => {
    const { u, perguntar } = await cenario(100);
    llm.mockImplementationOnce(responderSemIa(emergencyGuidance(['emergency']), 'emergency'));
    const r = await perguntar(EMERGENCIA);
    expect(r.status).toBe(200);
    expect(r.text).toContain('192'); // o aviso chegou (a ordem dos eventos do stream real está em chat-emergency-stream.test.ts)
    await vi.waitFor(async () => {
      expect(await getUserCredits(u.user.id)).toBe(100);
    }, { timeout: 4000 });
  });

  it('com crédito e a IA respondeu: cobra como qualquer pergunta', async () => {
    const { u, perguntar } = await cenario(100);
    const r = await perguntar(EMERGENCIA);
    expect(r.status).toBe(200);
    await vi.waitFor(async () => {
      expect(await prisma.aiAnalysis.count({ where: { type: 'CHAT' } })).toBe(1);
    }, { timeout: 4000 });
    expect(await getUserCredits(u.user.id)).toBe(100 - CUSTO);
  });
});
