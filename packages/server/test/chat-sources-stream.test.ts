// Rodapé de fontes do chat com a implementação REAL do streamChat (setup.ts troca o módulo por um mock;
// aqui o mock é só o provedor de IA). Regra (01/12/26): as fontes das diretrizes que o servidor PÔS no
// contexto entram na resposta mesmo se a IA não citar nada ou vier cortada.
import { describe, it, expect, vi } from 'vitest';

const fake = vi.hoisted(() => ({ reply: '' }));
vi.mock('../src/llm', () => ({
  getChatLlm: () => ({
    stream: async () => {
      let emit: (t: string) => void = () => {};
      return {
        onText: (fn: (t: string) => void) => { emit = fn; },
        final: async () => { emit(fake.reply); return { usage: { input_tokens: 10 }, model: 'teste' }; },
      };
    },
  }),
  getModel: () => 'teste',
}));

const real = () => vi.importActual<typeof import('../src/analysis/chat')>('../src/analysis/chat');

function fakeRes() {
  const chunks: string[] = [];
  return {
    chunks,
    setHeader: vi.fn(),
    flushHeaders: vi.fn(),
    write: (c: string) => { chunks.push(c); return true; },
    end: vi.fn(),
  } as any;
}
const eventos = (res: any, tipo: string) =>
  res.chunks.filter((c) => c.startsWith('data: ')).map((c) => JSON.parse(c.slice(6))).filter((e) => e.type === tipo);

const KDIGO = [{ label: 'KDIGO 2024', topic: 'funcao-renal' }];

describe('streamChat: rodapé de fontes', () => {
  it('a IA respondeu SEM citar: as fontes do contexto ainda aparecem', async () => {
    fake.reply = 'Sua creatinina está um pouco acima da faixa. Vale levar ao médico.';
    const res = fakeRes();
    const r = await (await real()).streamChat({ res, contextText: 'CONTEXTO', history: [], message: 'minha creatinina está alta?', guidelineTopics: ['funcao-renal'], baseSources: KDIGO });
    expect(r.sources).toEqual(KDIGO);
    expect(eventos(res, 'sources')).toEqual([{ type: 'sources', sources: KDIGO }]);
  });

  it('a IA citou outra fonte: entram as do contexto e as da resposta, sem repetir', async () => {
    fake.reply = 'Sua creatinina está acima da faixa [KDIGO 2024]. A avaliação é com o médico [OMS 2011].';
    const res = fakeRes();
    const r = await (await real()).streamChat({ res, contextText: 'CONTEXTO', history: [], message: 'minha creatinina está alta?', guidelineTopics: ['funcao-renal'], baseSources: KDIGO });
    expect(r.sources.map((s) => s.label)).toEqual(['KDIGO 2024', 'OMS 2011']);
    expect(eventos(res, 'sources')[0].sources).toHaveLength(2);
  });

  it('sem diretriz no contexto e sem citação: nenhum evento de fontes (igual a antes)', async () => {
    fake.reply = 'Resposta comum.';
    const res = fakeRes();
    const r = await (await real()).streamChat({ res, contextText: 'CONTEXTO', history: [], message: 'como você está hoje?' });
    expect(r.sources).toEqual([]);
    expect(eventos(res, 'sources')).toEqual([]);
  });
});
