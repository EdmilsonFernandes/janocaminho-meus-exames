// FONTES DA IA (01/12/26, pedido do dono: "tem que ter bastante fontes pra diversas perguntas de exames").
// 1. A base de diretrizes CHEGA ao servidor: a imagem final copia a pasta e o servidor carrega os cards
//    (de 28/09 a 30/11 a pasta não ia na imagem: 0 fontes em 256 chats, sem ninguém ver).
// 2. A rota entrega à IA as fontes dos cards que entrou no contexto (o rodapé em si está em
//    chat-sources-stream.test.ts, com a implementação real do streamChat).
import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { api, authHeader, createExam, createItem, createUser, resetDb } from './helpers';
import { guidelineCount } from '../src/analysis/guidelines';
import { streamChat } from '../src/analysis/chat';

const ROOT = path.resolve(__dirname, '../../..'); // raiz do repositório (o Dockerfile mora lá)
const llm = vi.mocked(streamChat); // mockado globalmente em setup.ts
const PERGUNTA = 'Pode me explicar o que esses resultados significam para a minha saúde?'; // longa: o pré-roteador não responde sozinho

async function ultimoTurno(token: string, patientId: string) {
  const r = await api().post('/api/chat').set(authHeader(token)).send({ message: PERGUNTA, patientId });
  expect(r.status).toBe(200);
  await vi.waitFor(() => expect(llm).toHaveBeenCalled(), { timeout: 4000 });
  return llm.mock.calls[llm.mock.calls.length - 1][0];
}

describe('base de diretrizes no servidor', () => {
  it('o Dockerfile copia knowledge/guidelines no estágio final e o .dockerignore não a exclui', () => {
    const dockerfile = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
    // tem que estar no último FROM: COPY só no builder não chega ao container de produção
    const estagioFinal = dockerfile.slice(dockerfile.lastIndexOf('\nFROM '));
    expect(estagioFinal).toMatch(/^COPY --from=builder \/app\/packages\/server\/knowledge\/guidelines \.\/packages\/server\/knowledge\/guidelines$/m);
    const ignore = fs.readFileSync(path.join(ROOT, '.dockerignore'), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);
    expect(ignore.some((l) => /knowledge/.test(l))).toBe(false);
  });

  it('/api/health diz quantos cards de diretriz estão carregados', async () => {
    const files = fs.readdirSync(path.join(ROOT, 'packages/server/knowledge/guidelines')).filter((x) => x.endsWith('.md')).length;
    expect(files).toBeGreaterThanOrEqual(16);
    expect(guidelineCount()).toBe(files);
    const r = await api().get('/api/health');
    expect(r.body.knowledge).toEqual({ guidelines: files });
  });
});

describe('fontes das diretrizes no chat (o que a rota entrega)', () => {
  it('com diretriz casada: o bloco entra no contexto e as fontes do card vão junto', async () => {
    await resetDb();
    llm.mockClear();
    const u = await createUser({ credits: 100 });
    const exam = await createExam(u.patient.id, { title: 'Check-up', performedAt: new Date('2026-11-20T12:00:00Z') });
    await createItem(exam.id, { name: 'Glicose', nameCanonical: 'GLICEMIA', valueNumeric: 108, unit: 'mg/dL', refLow: 70, refHigh: 99, flag: 'HIGH', isAbnormal: true });

    const chamada = await ultimoTurno(u.token, u.patient.id);
    expect(chamada.contextText).toContain('DIRETRIZES DE SOCIEDADES MÉDICAS');
    expect(chamada.contextText).toContain('glicemia-hba1c');
    expect(chamada.guidelineTopics).toContain('glicemia-hba1c');
    expect((chamada.baseSources ?? []).map((s) => s.label)).toEqual(expect.arrayContaining(['SBD 2025', 'ADA 2025']));
  });

  it('sem diretriz casada não inventa fonte: contexto igual ao de antes e baseSources vazio', async () => {
    await resetDb();
    llm.mockClear();
    const u = await createUser({ credits: 100 });
    const exam = await createExam(u.patient.id, { title: 'Urina', performedAt: new Date('2026-11-20T12:00:00Z') });
    // "aspecto da urina" é o único item de exame comum que não tem cartão de diretriz
    await createItem(exam.id, { name: 'Aspecto', nameCanonical: 'ASPECTO', valueText: 'Límpido', flag: 'NORMAL' });

    const chamada = await ultimoTurno(u.token, u.patient.id);
    expect(chamada.contextText).not.toContain('DIRETRIZES DE SOCIEDADES MÉDICAS');
    expect(chamada.baseSources).toEqual([]);
  });
});
