// @vitest-environment node
/** Frases do cartão "Documento que não é exame" (medição do desvio): a conclusão tem que ficar certa no singular e no zero. */
import { describe, expect, it } from 'vitest';
import { afterLine, detourHeadline, kindLine, pctText } from './detourStatsFormat';

const totals = (documents: number, applied: number, acceptancePct: number | null = Math.round((applied / documents) * 100)) => ({ totals: { documents, applied, dismissed: 0, pending: 0, acceptancePct } });

describe('medição do desvio: frases do cartão', () => {
  it('sem documento no período não inventa porcentagem', () => {
    expect(detourHeadline(totals(0, 0, null))).toBe('Ainda não veio documento que não é exame neste período.');
    expect(pctText(0, 0)).toBe('—');
    expect(pctText(2, 4)).toBe('50%');
  });

  it('a conclusão concorda em número e diz quantos ainda não são reconhecidos', () => {
    expect(detourHeadline(totals(1, 1))).toBe('1 de 1 documento que não era exame virou algo útil (100%).');
    expect(detourHeadline(totals(9, 3))).toBe('3 de 9 documentos que não eram exame viraram algo útil (33%).');
    expect(detourHeadline({ ...totals(0, 0, null), untyped: 2 })).toBe('2 envios foram recusados por não ser exame, mas sem tipo reconhecido: esses seguem como falha comum.');
    expect(detourHeadline({ ...totals(0, 0, null), untyped: 1 })).toBe('1 envio foi recusado por não ser exame, mas sem tipo reconhecido: esse segue como falha comum.');
  });

  it('"depois do documento": quem aceitou e quem tirou da lista, com o percentual de quem enviou exame depois', () => {
    expect(afterLine(4, 2, 'aceitaram')).toBe('De 4 pessoas que aceitaram, 2 enviaram um exame depois (50%).');
    expect(afterLine(1, 1, 'tiraram da lista')).toBe('De 1 pessoa que tiraram da lista, 1 enviou um exame depois (100%).');
    expect(afterLine(0, 0, 'aceitaram')).toBe('Ninguém aceitou ainda.');
    expect(afterLine(0, 0, 'tiraram da lista')).toBe('Ninguém tirou da lista ainda.');
    expect(kindLine({ applied: 2, dismissed: 1, pending: 0 })).toBe('2 viraram algo útil · 1 tirou da lista');
    expect(kindLine({ applied: 0, dismissed: 0, pending: 3 })).toBe('3 sem resposta');
  });
});
