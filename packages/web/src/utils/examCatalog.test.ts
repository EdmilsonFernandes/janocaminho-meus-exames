import { describe, it, expect } from 'vitest';
import { BUILTIN_KITS, EXAM_GROUPS, addKit, catalogName, examKey, groupSelection, inCatalog, kitFullySelected, removeKit, searchExams, toggleExam } from './examCatalog';

describe('examCatalog', () => {
  it('catálogo sem nome repetido dentro do mesmo grupo e kits só com exames do catálogo', () => {
    for (const g of EXAM_GROUPS) expect(new Set(g.exams.map(examKey)).size).toBe(g.exams.length);
    for (const k of BUILTIN_KITS) for (const e of k.exams) expect(inCatalog(e), `${k.name}: ${e}`).toBe(true);
  });
  it('busca por pedaços, sem acento nem caixa; vazio não devolve nada', () => {
    expect(searchExams('vit d')[0]).toBe('Vitamina D (25-OH)');
    expect(searchExams('TIREO')).toContain('Ultrassom de tireoide');
    expect(searchExams('hemoglobina glic')).toEqual(['Hemoglobina glicada (HbA1c)']);
    expect(searchExams('   ')).toEqual([]);
    expect(searchExams('exame que não existe')).toEqual([]);
  });
  it('quem começa pelo termo vem antes', () => {
    expect(searchExams('tsh')[0]).toBe('TSH');
    expect(searchExams('ferr')[0]).toMatch(/^Ferr/);
  });
  it('marcar e desmarcar não repete e usa o nome do catálogo', () => {
    const a = toggleExam([], 'tsh');
    expect(a).toEqual(['TSH']);
    expect(toggleExam(a, ' TSH ')).toEqual([]);
    expect(toggleExam(a, 'Exame livre  qualquer')).toEqual(['TSH', 'Exame livre qualquer']);
    expect(catalogName('vitamina b12')).toBe('Vitamina B12');
  });
  it('kit soma sem repetir, sabe quando está inteiro e sai inteiro', () => {
    const kit = BUILTIN_KITS.find((k) => k.id === 'tireoide')!;
    const sel = addKit(['TSH', 'Ferritina'], kit);
    expect(sel.slice(0, 2)).toEqual(['TSH', 'Ferritina']);
    expect(sel.filter((s) => s === 'TSH')).toHaveLength(1);
    expect(kitFullySelected(sel, kit)).toBe(true);
    expect(kitFullySelected(['TSH'], kit)).toBe(false);
    expect(removeKit(sel, kit)).toEqual(['Ferritina']);
  });
  it('seleção organizada por grupo, com o texto livre em "Outros" no fim', () => {
    const g = groupSelection(['Meu exame livre', 'TSH', 'Hemograma completo', 'T4 livre']);
    expect(g.map((x) => x.label)).toEqual(['Hematologia e coagulação', 'Tireoide', 'Outros']);
    expect(g[1].exams).toEqual(['TSH', 'T4 livre']);
    expect(g.flatMap((x) => x.exams)).toHaveLength(4);
  });
});
