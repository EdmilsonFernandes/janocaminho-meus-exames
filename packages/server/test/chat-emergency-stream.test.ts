// REDE DE EMERGÊNCIA — o streamChat REAL (setup.ts troca o módulo por um mock; aqui o mock é só a IA).
// Regra (02/12/26): em turno de emergência o aviso de socorro é fixo e vem ANTES da IA; se a IA
// falhar, o aviso não pode ser desfeito pela tela — então o stream termina limpo, sem evento de erro.
import { describe, it, expect, vi } from 'vitest';
import { emergencyGuidance } from '@meus-exames/shared';

const fake = vi.hoisted(() => ({ reply: '', fail: false, systems: [] as string[][] }));
vi.mock('../src/llm', () => ({
  getChatLlm: () => ({
    stream: async (opts: { system: string[] }) => {
      fake.systems.push(opts.system);
      let emit: (t: string) => void = () => {};
      return {
        onText: (fn: (t: string) => void) => { emit = fn; },
        final: async () => {
          if (fake.fail) throw new Error('IA fora do ar');
          emit(fake.reply);
          return { usage: { input_tokens: 10 }, model: 'teste' };
        },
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
const todos = (res: any) =>
  res.chunks.filter((c) => c.startsWith('data: ')).map((c) => JSON.parse(c.slice(6)));
const doTipo = (res: any, tipo: string) => todos(res).filter((e) => e.type === tipo);

const EMERGENCIA = { kinds: ['emergency'] as const };
const CRISE = { kinds: ['crisis'] as const };

describe('streamChat: turno de emergência', () => {
  it('o aviso fixo é o primeiro evento e o primeiro texto; a regra entra logo depois de "não alarme"', async () => {
    fake.reply = 'Sinto muito que esteja passando por isso.'; fake.fail = false; fake.systems = [];
    const res = fakeRes();
    const r = await (await real()).streamChat({ res, contextText: 'CONTEXTO', history: [], message: 'estou com dor no peito', emergency: { kinds: ['emergency'] } });

    const ev = todos(res);
    expect(ev[0]).toEqual({ type: 'emergency', kinds: ['emergency'] });
    expect(ev[1].type).toBe('delta');
    expect(ev[1].delta).toContain('192');

    expect(fake.systems).toHaveLength(1);
    const sys = fake.systems[0];
    expect(sys[0]).toContain('NUNCA dê prognóstico'); // HEALTH_SYSTEM ("não alarme")
    expect(sys[1]).toContain('REGRAS DE EMERGÊNCIA'); // a exceção, colada na regra que ela suspende
    expect(sys[1]).toContain('SAMU 192');
    expect(sys[1]).toContain('NÃO minimize');

    // A resposta gravada começa pelo aviso e termina com o que a IA escreveu.
    expect(r.text.startsWith(emergencyGuidance(['emergency']))).toBe(true);
    expect(r.text.endsWith(fake.reply)).toBe(true);
    expect(r.offline).toBeUndefined();
  });

  it('crise: a regra pede acolhimento, o CVV e pergunta se a pessoa está segura', async () => {
    fake.reply = 'Você não está sozinho.'; fake.fail = false; fake.systems = [];
    const res = fakeRes();
    await (await real()).streamChat({ res, contextText: 'CONTEXTO', history: [], message: 'quero me matar', emergency: { kinds: ['crisis'] } });

    expect(todos(res)[0]).toEqual({ type: 'emergency', kinds: ['crisis'] });
    expect(todos(res)[1].delta).toContain('188');
    expect(fake.systems[0][1]).toContain('CVV 188');
    expect(fake.systems[0][1]).toContain('NÃO minimize');
  });

  it('os dois tipos juntos: um evento, os dois avisos em sequência, uma regra só', async () => {
    fake.reply = 'Resposta.'; fake.fail = false; fake.systems = [];
    const res = fakeRes();
    const r = await (await real()).streamChat({ res, contextText: 'CONTEXTO', history: [], message: 'vou me jogar da ponte, estou com dor no peito', emergency: { kinds: ['emergency', 'crisis'] } });
    expect(todos(res)[0]).toEqual({ type: 'emergency', kinds: ['emergency', 'crisis'] });
    expect(r.text.startsWith(emergencyGuidance(['emergency', 'crisis']))).toBe(true);
    expect(fake.systems[0].filter((s) => s.includes('REGRAS DE EMERGÊNCIA'))).toHaveLength(1);
  });
});

describe('streamChat: emergência e a IA falha', () => {
  it('antes do 1º token: termina limpo (sem evento de erro), devolve o aviso e marca como sem IA', async () => {
    fake.fail = true;
    const res = fakeRes();
    const r = await (await real()).streamChat({ res, contextText: 'CONTEXTO', history: [], message: 'estou com dor no peito', emergency: { ...EMERGENCIA } });

    expect(doTipo(res, 'error')).toEqual([]); // evento de erro faria a tela desfazer a mensagem
    expect(todos(res).at(-1)).toEqual({ type: 'done', usage: null, model: 'emergency' });
    expect(res.end).toHaveBeenCalled();
    expect(r).toEqual({ text: emergencyGuidance(['emergency']), model: 'emergency', sources: [], offline: true });
  });

  it('mensagem normal com a IA fora do ar: o caminho de antes não muda (evento de erro + exceção)', async () => {
    fake.fail = true;
    const res = fakeRes();
    await expect((await real()).streamChat({ res, contextText: 'CONTEXTO', history: [], message: 'como você está hoje?' })).rejects.toThrow('IA fora do ar');
    expect(doTipo(res, 'error')).toHaveLength(1);
  });
});

describe('streamChat: mensagem normal (não-regressão)', () => {
  it('nenhum evento de emergência e o prompt é o de sempre (4 blocos, sem a regra)', async () => {
    fake.reply = 'Resposta comum.'; fake.fail = false; fake.systems = [];
    const res = fakeRes();
    const r = await (await real()).streamChat({ res, contextText: 'CONTEXTO', history: [], message: 'como você está hoje?' });

    expect(doTipo(res, 'emergency')).toEqual([]);
    expect(todos(res)[0]).toEqual({ type: 'delta', delta: 'Resposta comum.' });
    expect(r.text).toBe('Resposta comum.');
    expect(fake.systems[0]).toHaveLength(4);
    expect(fake.systems[0].some((s) => s.includes('EMERGÊNCIA'))).toBe(false);
  });
});

describe('streamEmergencyOnly (sem crédito: só o aviso, sem IA)', () => {
  it('emite emergência → aviso → fim, na ordem', async () => {
    const res = fakeRes();
    const text = (await real()).streamEmergencyOnly(res, ['crisis']);
    expect(todos(res)).toEqual([
      { type: 'emergency', kinds: ['crisis'] },
      { type: 'delta', delta: emergencyGuidance(['crisis']) },
      { type: 'done', usage: null, model: 'emergency' },
    ]);
    expect(text).toContain('188');
    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/event-stream; charset=utf-8');
    expect(res.end).toHaveBeenCalled();
  });
});
