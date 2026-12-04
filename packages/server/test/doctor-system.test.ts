// Base das ferramentas de IA do portal do médico (04/12/26): prompt de médico, detector de recusa,
// leitor tolerante de JSON e a chamada com a trava anti-recusa. Funções puras + LLM mockado.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const llm = vi.hoisted(() => ({ replies: [] as string[], calls: [] as { system: string; user: string; maxTokens?: number }[], fail: false }));
vi.mock('../src/llm', () => ({
  getModel: () => 'test-model',
  getLlm: () => ({
    stream: async (req: { system?: string; maxTokens?: number; messages: { content: string }[] }) => {
      llm.calls.push({ system: String(req.system ?? ''), user: String(req.messages[0]?.content ?? ''), maxTokens: req.maxTokens });
      if (llm.fail) throw new Error('relay 429 simulado');
      return { final: async () => ({ text: llm.replies[Math.min(llm.calls.length - 1, llm.replies.length - 1)] ?? '' }) };
    },
  }),
}));

import { AI_REFUSAL_MESSAGE, AiRefusalError, DOCTOR_ASSIST_SYSTEM, callDoctorDraft, isAiRefusal, parseJsonObject, sanitizeInline } from '../src/analysis/doctor-system';
import { DOCTOR_SYSTEM } from '../src/analysis/system';

beforeEach(() => { llm.calls.length = 0; llm.fail = false; });

describe('isAiRefusal — recusa da IA x rascunho de verdade', () => {
  it('reconhece as formas comuns de recusa (com acento, sem acento, Markdown e cerca de código)', () => {
    const refusals = [
      'Não posso montar um plano de conduta clínica, pois não sou médico.',
      '**Não posso fornecer** orientações médicas ou planos de conduta.',
      'Como uma IA, não tenho autorização para gerar planos de tratamento.',
      'Sinto muito, mas não posso ajudar com a criação de um SOAP clínico.',
      'Lamento, mas não posso criar este documento.',
      'Esta tarefa está fora do escopo das minhas capacidades.',
      'Este pedido extrapola os limites do que posso fazer.',
      'Procure um médico para avaliar estes exames.',
      'Por favor, consulte um profissional de saúde.',
      'Recomendo que você procure um médico para montar o plano.',
      'Recomendo procurar um especialista.',
      'Você deve consultar um médico para interpretar estes resultados.',
      'Não é apropriado gerar um plano de conduta sem avaliação médica.',
      'Não estou autorizado a sugerir condutas.',
    ];
    for (const r of refusals) {
      expect(isAiRefusal(r), r).toBe(true);
      expect(isAiRefusal('```markdown\n' + r + '\n```'), `cerca: ${r}`).toBe(true);
    }
  });

  it('não marca rascunho legítimo (é onde o detector não pode errar)', () => {
    const drafts = [
      '## S (Subjetivo)\nPaciente de 54 anos, sexo masculino, com queixa de cansaço.\n## O (Objetivo)\nGlicemia 168 mg/dL.\n## A (Avaliação)\nAchado compatível com descontrole glicêmico.\n## P (Plano)\nRepetir exame em 3 meses; orientar a procurar atendimento em caso de piora.',
      '### Contexto objetivo\nOs achados sugerem risco cardiovascular.\n### Investigação complementar\n- Perfil lipídico\n### Follow-up\nReavaliar em 3 meses.',
      '{"briefing30s":["Melhorou: LDL 148→102 mg/dL (10/11/2026).","Atenção: HbA1c 8,1 % (20/11/2026)."],"biomarkerOverrides":[]}',
      'Esta é uma imagem de raio-x de tórax sem alterações.', // "esta é uma ia…" não pode casar o começo de "imagem"
      'Não é possível calcular o TFGe sem creatinina recente.', // constatação de dado, não recusa
      'Oriento que o paciente procure atendimento em caso de febre.', // plano normal
    ];
    for (const d of drafts) expect(isAiRefusal(d), d).toBe(false);
    expect(isAiRefusal('')).toBe(false);
  });

  it('"procurar médico" no meio do texto (orientação ao paciente) não conta como recusa', () => {
    const long = '## S (Subjetivo)\n' + 'Queixa principal e histórico atual do paciente, com comorbidades e medicações em uso registradas no aplicativo. '.repeat(3) + '\nRecomendo que você procure um médico se os sintomas persistirem.';
    expect(isAiRefusal(long)).toBe(false);
  });
});

describe('parseJsonObject — JSON vindo de modelo sem structured output', () => {
  it('JSON limpo, com texto em volta e entre cercas de código', () => {
    const obj = { a: 1, b: { c: 'x } y', d: [1, 2] } };
    expect(parseJsonObject(JSON.stringify(obj))).toEqual(obj);
    expect(parseJsonObject('Claro! Aqui está:\n' + JSON.stringify(obj) + '\nEspero que ajude.')).toEqual(obj);
    expect(parseJsonObject('```json\n' + JSON.stringify(obj) + '\n```')).toEqual(obj);
  });

  it('chaves e aspas escapadas dentro de strings não confundem o balanceamento', () => {
    const obj = { text: 'valor "entre" aspas com {chave} e barra \\ fim', n: 2 };
    expect(parseJsonObject('x ' + JSON.stringify(obj) + ' y')).toEqual(obj);
  });

  it('primeiro objeto inválido (vírgula sobrando ou truncado) → tenta o próximo; sem objeto → null', () => {
    expect(parseJsonObject('{"a":1,}')).toEqual({ a: 1 }); // vírgula antes de } é tolerada
    expect(parseJsonObject('{"a": {"b": 1}')).toBeNull(); // nunca fechou
    expect(parseJsonObject('sem json aqui')).toBeNull();
    expect(parseJsonObject('')).toBeNull();
    const nested = { in: { deep: [1, { z: '}' }] } };
    expect(parseJsonObject(JSON.stringify(nested))).toEqual(nested);
  });
});

describe('sanitizeInline', () => {
  it('tira Markdown e quebras de linha e corta no limite sem cortar palavra no meio', () => {
    expect(sanitizeInline('  **LDL** 148→102\nmg/dL  ', 60)).toBe('LDL 148→102 mg/dL');
    expect(sanitizeInline('um dois três quatro cinco seis sete oito', 20)).toBe('um dois três quatro…');
    expect(sanitizeInline('abcdefghij', 5)).toBe('abcd…');
    expect(sanitizeInline(null, 10)).toBe('');
  });
});

describe('callDoctorDraft — a recusa nunca chega ao rascunho', () => {
  it('resposta boa na primeira tentativa: uma chamada só, com o prompt de médico (o mesmo dos documentos em produção)', async () => {
    llm.replies = ['## S (Subjetivo)\nOk.'];
    const r = await callDoctorDraft({ user: 'Gere o SOAP' });
    expect(r.text).toBe('## S (Subjetivo)\nOk.');
    expect(r.model).toBe('test-model');
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0].system.startsWith(DOCTOR_SYSTEM)).toBe(true);
    expect(llm.calls[0].system).not.toMatch(/voc[eê] n[ãa]o [eé] m[ée]dico/i);
  });

  it('recusa na primeira → repete com instrução reforçada e devolve a segunda resposta', async () => {
    llm.replies = ['Não posso montar um plano de conduta, pois não sou médico.', '## Plano\n- Repetir exame em 3 meses'];
    const r = await callDoctorDraft({ user: 'Monte o plano' });
    expect(r.text).toContain('Repetir exame');
    expect(llm.calls).toHaveLength(2);
    expect(llm.calls[0].user).toBe('Monte o plano');
    expect(llm.calls[1].user).toContain('ATENÇÃO: a resposta anterior não atendeu');
  });

  it('resposta vazia também ganha a segunda chance', async () => {
    llm.replies = ['', 'Rascunho ok'];
    expect((await callDoctorDraft({ user: 'x' })).text).toBe('Rascunho ok');
    expect(llm.calls).toHaveLength(2);
  });

  it('recusa nas duas → AiRefusalError (502) com a mensagem única; nunca devolve o texto da recusa', async () => {
    llm.replies = ['Sinto muito, mas não posso ajudar.', 'Como IA, não posso gerar este documento.'];
    const err = await callDoctorDraft({ user: 'x' }).catch((e) => e);
    expect(err).toBeInstanceOf(AiRefusalError);
    expect((err as AiRefusalError).status).toBe(502);
    expect((err as AiRefusalError).message).toBe(AI_REFUSAL_MESSAGE);
    expect(llm.calls).toHaveLength(2);
  });

  it('erro do provedor (rede/429) sobe como está — cada rota tem a sua mensagem', async () => {
    llm.fail = true;
    await expect(callDoctorDraft({ user: 'x' })).rejects.toThrow('relay 429 simulado');
  });

  it('instrução de tarefa entra junto do prompt-base; o assistente em JSON troca a base (o JSON é pedido no system)', async () => {
    llm.replies = ['{"ok":true}'];
    await callDoctorDraft({ user: 'facts', taskInstruction: 'Responda só com JSON.', maxTokens: 500, base: DOCTOR_ASSIST_SYSTEM });
    expect(llm.calls[0].maxTokens).toBe(500);
    expect(llm.calls[0].system).toContain('Responda só com JSON.');
    expect(llm.calls[0].system.startsWith(DOCTOR_ASSIST_SYSTEM)).toBe(true);
    expect(llm.calls[0].system).not.toContain(DOCTOR_SYSTEM); // as duas bases não se empilham
  });
});
