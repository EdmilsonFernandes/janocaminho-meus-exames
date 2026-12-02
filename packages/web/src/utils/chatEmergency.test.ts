// Texto visível de uma resposta de chat no turno de emergência (rede de emergência, 02/12/26).
// O servidor grava o AVISO FIXO no começo da resposta (é o que o app antigo mostra); no app novo o
// aviso é o cartão de socorro — repeti-lo como texto poluiria a resposta.
import { describe, it, expect } from 'vitest';
import { emergencyGuidance } from '@meus-exames/shared';
import { visibleChatText } from './chatEmergency';

const G = emergencyGuidance(['emergency']);
const IA = 'Sinto muito. Procure atendimento agora e leve seus exames.';

describe('visibleChatText', () => {
  it('mensagem normal: devolve o texto exatamente como veio', () => {
    expect(visibleChatText('Resposta comum.', undefined)).toBe('Resposta comum.');
    expect(visibleChatText('Resposta comum.', [])).toBe('Resposta comum.');
    expect(visibleChatText('', ['emergency'])).toBe('');
    expect(visibleChatText(undefined, ['emergency'])).toBe('');
  });

  it('emergência: esconde só o aviso do começo e deixa o resto que a IA escreveu', () => {
    expect(visibleChatText(`${G}\n\n${IA}`, ['emergency'])).toBe(IA);
  });

  it('só o aviso (a IA não chegou a responder, ou faltou crédito): fica só o cartão', () => {
    expect(visibleChatText(G, ['emergency'])).toBe('');
    expect(visibleChatText(emergencyGuidance(['crisis']), ['crisis'])).toBe('');
  });

  it('os dois tipos juntos: esconde os dois avisos', () => {
    const dois = emergencyGuidance(['emergency', 'crisis']);
    expect(dois).toContain('192');
    expect(dois).toContain('188');
    expect(visibleChatText(`${dois}\n\n${IA}`, ['emergency', 'crisis'])).toBe(IA);
    expect(visibleChatText(dois, ['emergency', 'crisis'])).toBe('');
  });

  it('texto que NÃO começa com o aviso (resposta de outra versão, ou tipos diferentes dos do texto): mostra tudo, nunca corta', () => {
    expect(visibleChatText(`${IA}`, ['emergency'])).toBe(IA);
    // Parecido mas não igual (espaço a mais): não é o aviso fixo → fica.
    expect(visibleChatText(`${G} \n\n${IA}`, ['emergency'])).toBe(`${G} \n\n${IA}`);
    // O servidor confirmou os dois tipos depois, mas o texto só traz o aviso de um: não é o aviso deste turno → fica.
    expect(visibleChatText(G, ['emergency', 'crisis'])).toBe(G);
  });
});
