// Treinador de Rotina no chat (03/12/26) — E2E da rota /api/chat com a IA simulada (setup.ts mocka
// streamChat). O que entra no contexto da IA, para quem, e o que NÃO muda no fluxo (emergência,
// pré-roteador, cache e crédito continuam como antes — revisados em 02/12).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { api, authHeader, resetDb, createUser, getUserCredits } from './helpers';
import { prisma } from '../src/prisma';
import { streamChat } from '../src/analysis/chat';
import { loadSettings } from '../src/utils/settings';
import { CREDIT_COSTS } from '../src/utils/credits';

const llm = vi.mocked(streamChat);
// Pergunta interpretativa (> 55 chars, sem analito): passa pelo pré-roteador e vai à IA.
const PERGUNTA = 'O que você acha da minha constância nos treinos desta semana e como posso organizar melhor a rotina?';
const PERGUNTA_FIXA = 'Faça um resumo geral dos meus exames mais recentes e destaque o que precisa de atenção.';

const turnCount = (patientId: string) => prisma.aiAnalysis.count({ where: { patientId, type: 'CHAT' } });
const ask = async (token: string, patientId: string, message = PERGUNTA, extra: Record<string, unknown> = {}) => {
  const before = await turnCount(patientId);
  const r = await api().post('/api/chat').set(authHeader(token)).send({ message, patientId, ...extra });
  await vi.waitFor(async () => expect(await turnCount(patientId)).toBeGreaterThan(before), { timeout: 5000, interval: 25 });
  return r;
};
const contextOf = () => String((llm.mock.calls.at(-1)![0] as any).contextText);

const at = (y: number, mo: number, d: number, h = 12) => new Date(y, mo - 1, d, h);
const hoje = new Date();
/** Dias atrás, ao meio-dia (imune a fuso). */
const diasAtras = (n: number) => new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - n, 12);
const checkin = (patientId: string, d: Date, minutes: number, kind = 'forca', effort = 'moderado', pain?: string) =>
  prisma.measurement.create({ data: { patientId, type: 'EXERCISE_MINUTES', value: minutes, unit: 'min', measuredAt: d, meta: { kind, effort, ...(pain ? { signals: { pain } } : {}), source: 'checkin' } }, select: { id: true } });
const healthConnect = (patientId: string, type: string, d: Date, value: number, unit: string) =>
  prisma.measurement.create({ data: { patientId, type, value, unit, measuredAt: d, note: 'Health Connect' }, select: { id: true } });

async function pessoaQueTreina(credits = 100, goal: number | null = 3) {
  const u = await createUser({ credits });
  if (goal != null) await prisma.userUiPreference.create({ data: { userId: u.user.id, workoutGoal: goal }, select: { id: true } });
  // Esta semana e últimos 7 dias: 2 check-ins + 1 dia só com o relógio (o mesmo treino no check-in e
  // no Health Connect não pode contar duas vezes).
  await checkin(u.patient.id, diasAtras(1), 45, 'forca', 'pesado', 'articular');
  await healthConnect(u.patient.id, 'EXERCISE_MINUTES', diasAtras(1), 60, 'min');
  await checkin(u.patient.id, diasAtras(2), 30, 'caminhada', 'leve');
  await healthConnect(u.patient.id, 'EXERCISE_MINUTES', diasAtras(4), 25, 'min');
  await healthConnect(u.patient.id, 'EXERCISE_MINUTES', diasAtras(20), 90, 'min'); // fora dos 7 dias
  await prisma.measurement.create({ data: { patientId: u.patient.id, type: 'WEIGHT', value: 80.2, unit: 'kg', measuredAt: at(2026, 1, 1) }, select: { id: true } }); // fora das 4 semanas
  await prisma.measurement.create({ data: { patientId: u.patient.id, type: 'WEIGHT', value: 81.0, unit: 'kg', measuredAt: diasAtras(10) }, select: { id: true } });
  await prisma.measurement.create({ data: { patientId: u.patient.id, type: 'WEIGHT', value: 80.0, unit: 'kg', measuredAt: diasAtras(1) }, select: { id: true } });
  await healthConnect(u.patient.id, 'SLEEP_MINUTES', diasAtras(1), 420, 'min');
  await healthConnect(u.patient.id, 'SLEEP_MINUTES', diasAtras(2), 480, 'min');
  return u;
}

describe('chat: Treinador de Rotina — contexto determinístico para quem acompanha treino', () => {
  beforeEach(async () => { await resetDb(); await loadSettings(); llm.mockClear(); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('com meta de treino: o contexto da IA traz a rotina da semana e as regras do Treinador', async () => {
    const u = await pessoaQueTreina();
    const r = await ask(u.token, u.patient.id);
    expect(r.status).toBe(200);
    const ctx = contextOf();
    expect(ctx).toContain('ROTINA DE TREINO');
    expect(ctx).toMatch(/• Meta: 3 treinos por semana · \d+ até hoje nesta semana/);
    // 45 + 30 + 25 = 100 min: o dia com check-in E relógio conta uma vez; o treino de 20 dias atrás não entra.
    expect(ctx).toContain('• Últimos 7 dias: 3 treinos, 1h40 no total · relógio 1, caminhada 1, força 1 · esforço pesado/no limite em 1');
    expect(ctx).toContain('• Peso em 4 semanas: 81,0 kg (');
    expect(ctx).toContain('80,0 kg (');
    expect(ctx).toContain('variação de −1,0 kg');
    expect(ctx).toContain('• Sono em 14 dias: média de 7h30 por noite (2 noites)');
    expect(ctx).toContain('• Dor relatada nos check-ins da semana: articular em 1 dia de treino');
    expect(ctx).toContain('REGRAS DO TREINADOR DE ROTINA');
    expect(ctx).toContain('NUNCA libere ou proíba treino com base em exame');
    expect(ctx).toContain('TERMINE com perguntas prontas para levar ao médico ou ao educador físico');
    // O resto do contexto segue lá (o Treinador coexiste com o contexto de sempre).
    expect(ctx).toContain('CONTEXTO DO PACIENTE');
    // Fluxo inalterado: IA chamada 1x e crédito cobrado como antes.
    expect(llm).toHaveBeenCalledTimes(1);
    expect(await getUserCredits(u.user.id)).toBe(100 - CREDIT_COSTS.chat);
  });

  it('sem preferência de treino → o bloco NÃO entra (prompt de sempre) e a conversa segue igual', async () => {
    const u = await createUser({ credits: 100 });
    await checkin(u.patient.id, diasAtras(1), 45); // tem treino registrado, mas não acompanha: não ativa
    const r = await ask(u.token, u.patient.id);
    expect(r.status).toBe(200);
    expect(llm).toHaveBeenCalledTimes(1);
    expect(contextOf()).not.toContain('ROTINA DE TREINO');
    expect(contextOf()).not.toContain('TREINADOR DE ROTINA');
    expect(await getUserCredits(u.user.id)).toBe(100 - CREDIT_COSTS.chat);
  });

  it('meta fora de 2–5 gravada direto no banco → tratada como "não acompanha"', async () => {
    const u = await createUser({ credits: 100 });
    await prisma.userUiPreference.create({ data: { userId: u.user.id, workoutGoal: 7 }, select: { id: true } });
    await ask(u.token, u.patient.id);
    expect(contextOf()).not.toContain('ROTINA DE TREINO');
  });

  it('tabela user_ui_prefs ausente em produção (P2021) → chat responde normalmente, sem o bloco', async () => {
    const u = await createUser({ credits: 100 });
    const spy = vi.spyOn(prisma.userUiPreference, 'findUnique').mockRejectedValueOnce(Object.assign(new Error('tabela ausente'), { code: 'P2021' }));
    const r = await ask(u.token, u.patient.id);
    expect(r.status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(llm).toHaveBeenCalledTimes(1);
    expect(contextOf()).not.toContain('ROTINA DE TREINO');
    expect(await getUserCredits(u.user.id)).toBe(100 - CREDIT_COSTS.chat);
  });

  it('coluna measurements.meta ausente em produção (P2022) → sem fatos de rotina, conversa segue', async () => {
    const u = await createUser({ credits: 100 });
    await prisma.userUiPreference.create({ data: { userId: u.user.id, workoutGoal: 3 }, select: { id: true } });
    // Só a leitura do Treinador pede `meta` (select): as outras leituras de medições do chat seguem reais.
    const real = prisma.measurement.findMany.bind(prisma.measurement);
    vi.spyOn(prisma.measurement, 'findMany').mockImplementation(((args: any) =>
      args?.select?.meta ? Promise.reject(Object.assign(new Error('coluna ausente'), { code: 'P2022' })) : real(args)) as typeof prisma.measurement.findMany);
    const r = await ask(u.token, u.patient.id);
    expect(r.status).toBe(200);
    expect(llm).toHaveBeenCalledTimes(1);
    // Meta existe (a preferência foi lida), mas sem linha de rotina: fatos dizem "sem registro" — a IA não inventa.
    expect(contextOf()).toContain('• Últimos 7 dias: nenhum treino registrado');
    expect(contextOf()).toContain('• Peso: sem registro nas últimas 4 semanas');
    expect(contextOf()).toContain('REGRAS DO TREINADOR DE ROTINA');
  });

  it('fluxo inalterado: emergência com meta de treino e sem crédito → aviso fixo primeiro, sem IA e sem débito', async () => {
    const u = await pessoaQueTreina(0);
    const r = await api().post('/api/chat').set(authHeader(u.token)).send({ message: 'estou com dor no peito e falta de ar', patientId: u.patient.id });
    expect(r.status).toBe(200);
    const ev = r.text.split('\n\n').filter((p) => p.startsWith('data: ')).map((p) => JSON.parse(p.slice(6)));
    expect(ev[0]).toEqual({ type: 'emergency', kinds: ['emergency'] });
    expect(ev[1].delta).toContain('192');
    expect(llm).not.toHaveBeenCalled();
    await vi.waitFor(async () => expect(await getUserCredits(u.user.id)).toBe(0), { timeout: 4000 });
  });

  it('fluxo inalterado: cache de resposta (pergunta fixa) e pré-roteador seguem valendo com o Treinador ativo', async () => {
    const u = await pessoaQueTreina();
    await ask(u.token, u.patient.id, PERGUNTA_FIXA);
    const second = await ask(u.token, u.patient.id, PERGUNTA_FIXA);
    expect(second.text).toContain('"model":"cache"');
    expect(llm).toHaveBeenCalledTimes(1); // 2ª igual → reaproveitada, sem IA
    expect(await getUserCredits(u.user.id)).toBe(100 - CREDIT_COSTS.chat);
    // Pergunta factual de exame continua no pré-roteador (sem IA) com o Treinador ativo.
    const exame = await prisma.exam.create({ data: { patientId: u.patient.id, title: 'Check-up', status: 'EXTRACTED', performedAt: new Date('2026-11-20T12:00:00Z'), filePath: 't.pdf', fileSha256: 'sha-coach-1', fileSizeBytes: 1 }, select: { id: true } });
    await prisma.examItem.create({ data: { examId: exame.id, name: 'TSH', nameCanonical: 'TSH', valueNumeric: 7.2, valueText: '7,2', unit: 'mUI/L', refLow: 0.4, refHigh: 4, flag: 'HIGH', isAbnormal: true, extractedPage: 1 }, select: { id: true } });
    const calls = llm.mock.calls.length;
    await ask(u.token, u.patient.id, 'qual foi meu último TSH?');
    expect(llm.mock.calls.length).toBe(calls); // resposta local, token zero
  });
});
