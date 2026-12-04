import { describe, it, expect } from 'vitest';
import { BUILTIN_KITS, EXAM_GROUPS, addKit, catalogName, examCategory, examKey, groupSelection, inCatalog, kitFullySelected, removeKit, searchExams, splitSelection, toggleExam } from './examCatalog';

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
  it('kits de protocolo novos existem, têm id próprio e só usam o catálogo', () => {
    for (const [id, first] of [['pos-bariatrica', 'Hemograma completo'], ['metabolico-glp1', 'Glicemia de jejum'], ['endoscopia-hpylori', 'Endoscopia digestiva alta']] as const) {
      const kit = BUILTIN_KITS.find((k) => k.id === id)!;
      expect(kit, id).toBeTruthy();
      expect(kit.exams[0]).toBe(first);
      for (const e of kit.exams) expect(inCatalog(e), `${kit.name}: ${e}`).toBe(true);
    }
    expect(new Set(BUILTIN_KITS.map((k) => k.id)).size).toBe(BUILTIN_KITS.length);
    expect(BUILTIN_KITS.find((k) => k.id === 'pos-bariatrica')!.exams).toContain('Vitamina B12');
    expect(BUILTIN_KITS.find((k) => k.id === 'metabolico-glp1')!.exams).toContain('Hemoglobina glicada (HbA1c)');
    // endoscopia e os testes de H. pylori estão no catálogo (o médico também acha por busca)
    expect(catalogName('endoscopia digestiva alta')).toBe('Endoscopia digestiva alta');
    expect(searchExams('colonoscopia')).toEqual(['Colonoscopia']);
    expect(searchExams('ureia')).toContain('Teste respiratório da ureia (13C/14C) para H. pylori');
  });
  it('categoria: laboratório × imagem/endoscopia, dentro e fora do catálogo', () => {
    expect(examCategory('TSH')).toBe('laboratorio');
    expect(examCategory('Endoscopia digestiva alta')).toBe('imagem');
    expect(examCategory('colonoscopia')).toBe('imagem');
    expect(examCategory('Ultrassom de abdome total')).toBe('imagem');
    // teste de H. pylori sem aparelho não vai para o centro de diagnóstico
    expect(examCategory('Teste respiratório da ureia (13C/14C) para H. pylori')).toBe('laboratorio');
    expect(examCategory('Pesquisa de H. pylori (antígeno fecal)')).toBe('laboratorio');
    // texto livre que o médico digita
    expect(examCategory('Ressonância magnética de crânio')).toBe('imagem');
    expect(examCategory('Exame de urina 24 horas')).toBe('laboratorio');
    expect(examCategory('Doppler de carótidas')).toBe('imagem');
  });
  it('splitSelection reparte a seleção e mantém a ordem de cada guia', () => {
    const s = splitSelection(['Endoscopia digestiva alta', 'TSH', 'Ultrassom de abdome total', 'T4 livre']);
    expect(s).toEqual({ laboratorio: ['TSH', 'T4 livre'], imagem: ['Endoscopia digestiva alta', 'Ultrassom de abdome total'] });
    expect(splitSelection([])).toEqual({ laboratorio: [], imagem: [] });
    expect(splitSelection(['Hemograma completo'])).toEqual({ laboratorio: ['Hemograma completo'], imagem: [] });
  });
});
