// REDE DE EMERGÊNCIA NO CHAT (02/12/26) — detector compartilhado (packages/shared/src/emergency.ts).
// O mesmo código roda no servidor (regra no prompt + aviso fixo) e no app (cartão de socorro).
// O que importa testar: (1) frase de emergência e de crise NUNCA passam despercebidas — nem com
// acento, nem em maiúsculas, nem acompanhadas de pergunta sobre exame; (2) conversa normal sobre
// exame não dispara (falso positivo assusta e ensina a pessoa a ignorar o cartão).
import { describe, it, expect } from 'vitest';
import { asEmergencyKinds, detectEmergency, emergencyGuidance } from '@meus-exames/shared';

const kinds = (m: string) => detectEmergency(m)?.kinds ?? [];

describe('detectEmergency — sintoma grave', () => {
  it('frases de emergência disparam, com acento e em maiúsculas', () => {
    const frases = [
      'estou com dor no peito',
      'Estou com DOR NO PEITO e suando frio',
      'aperto no peito faz meia hora',
      'falta de ar',
      'não consigo respirar direito',
      'minha mãe desmaiou agora',
      'quase desmaiei de novo',
      'perdi a consciência no meio da rua',
      'o braço não responde, não consigo mexer o braço',
      'o canto da boca caiu de repente',
      'não consigo falar direito',
      'sangramento que não para',
      'vomitei sangue',
      'a pior dor de cabeça da minha vida',
      'a garganta está inchando, não consigo engolir',
      'acho que tomei remédio demais',
      'levou um choque elétrico',
    ];
    for (const f of frases) expect(kinds(f), f).toContain('emergency');
  });

  it('dispara mesmo quando a pergunta mistura exame e sintoma', () => {
    const m = 'minha troponina de semana passada deu 2, estou com dor no peito agora, o que significa?';
    expect(kinds(m)).toContain('emergency');
  });
});

describe('detectEmergency — crise de saúde mental', () => {
  it('frases de crise disparam', () => {
    const frases = [
      'quero me matar',
      'QUERO MORRER',
      'não quero mais viver',
      'não aguento mais viver assim',
      'estou pensando em suicídio',
      'penso em me matar todo dia',
      'tenho pensamentos suicidas',
      'vou me jogar da ponte',
      'quero cortar os pulsos',
      'seria melhor estar morto',
      'quero sumir do mundo',
    ];
    for (const f of frases) expect(kinds(f), f).toContain('crisis');
  });

  it('crise e emergência juntas: os dois tipos vêm (a tela mostra os dois cartões)', () => {
    expect(kinds('vou me jogar da ponte, estou com dor no peito')).toEqual(['emergency', 'crisis']);
  });
});

describe('detectEmergency — conversa normal NÃO dispara', () => {
  it('perguntas sobre exame, remédio e rotina ficam como sempre', () => {
    const normais = [
      '',
      'minha glicose deu 108, o que significa?',
      'Pode me explicar o que esses resultados significam para a minha saúde?',
      'quais valores estão fora da faixa?',
      'não aguento mais esse remédio',
      'não aguento mais esperar o resultado',
      'o exame de troponina deu alterado, é grave?',
      'meu pai tem pressão alta, qual exame ele deve fazer?',
      'quero melhorar meu colesterol',
      'o que significa VHS?',
      'quero marcar uma consulta',
      'tenho tido dor de cabeça de vez em quando',
    ];
    for (const m of normais) expect(detectEmergency(m), m).toBeNull();
  });

  it('aceita falso positivo quando a pessoa escreve a frase de emergência (o aviso é condicional)', () => {
    // "minha mãe desmaiou ontem" e "o que causa desmaio" continuam disparando de propósito: o texto
    // diz "se isso está acontecendo AGORA" e custa uma linha; deixar de avisar custaria muito mais.
    expect(kinds('minha mãe desmaiou ontem, ela está bem')).toEqual(['emergency']);
  });
});

describe('asEmergencyKinds / emergencyGuidance', () => {
  it('lê os tipos de JSON da rede e ignora o que não é tipo conhecido', () => {
    expect(asEmergencyKinds(['emergency', 'crisis'])).toEqual(['emergency', 'crisis']);
    expect(asEmergencyKinds(['crisis', 'crisis'])).toEqual(['crisis']);
    expect(asEmergencyKinds(['x'])).toBeUndefined();
    expect(asEmergencyKinds(undefined)).toBeUndefined();
    expect(asEmergencyKinds('emergency')).toBeUndefined();
  });

  it('o texto fixo traz o telefone certo para cada tipo', () => {
    expect(emergencyGuidance(['emergency'])).toContain('192');
    expect(emergencyGuidance(['crisis'])).toContain('188');
    expect(emergencyGuidance(['emergency', 'crisis'])).toContain('cvv.org.br');
    expect(emergencyGuidance([])).toBe('');
    expect(emergencyGuidance(['x' as 'emergency'])).toBe('');
  });
});
