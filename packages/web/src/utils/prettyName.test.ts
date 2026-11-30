import { describe, expect, it } from 'vitest';
import { prettyName } from './prettyName';

describe('prettyName — nome de exame legível e com acento', () => {
  it('devolve os acentos que o parser tirou', () => {
    expect(prettyName('ACIDO FOLICO')).toBe('Ácido Fólico');
    expect(prettyName('ACIDO_URICO')).toBe('Ácido Úrico');
    expect(prettyName('BASOFILOS')).toBe('Basófilos');
    expect(prettyName('Acido Folico')).toBe('Ácido Fólico');
  });
  it('siglas ficam, conectivos minúsculos', () => {
    expect(prettyName('TSH')).toBe('TSH');
    expect(prettyName('COLESTEROL HDL')).toBe('Colesterol HDL');
    expect(prettyName('CAPACIDADE DE LIGACAO DO FERRO')).toBe('Capacidade de Ligação do Ferro');
    expect(prettyName('PLAQUETAS')).toBe('Plaquetas');
    expect(prettyName('')).toBe('');
  });
});
