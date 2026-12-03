import { describe, it, expect } from 'vitest';
import { buildMarkerIndex, examMatchesQuery, normalizeSearch, queryVariants } from './examSearch';

/**
 * Busca de exames por MARCADOR (evolução 03/12, TOUCH). Cenário medido no painel: o PDF veio
 * do laboratório com o nome "Exame de sangue" e a pessoa procurou "glicose" → nada.
 */
const sangue = { title: 'Exame de sangue', sourceLab: 'Lab X' };
const hemograma = { title: 'Hemograma completo', sourceLab: 'Lab Y' };
const idx = buildMarkerIndex([
  { examId: 'e1', names: ['Glicose em jejum', 'TSH', 'HEMOGLOBINA GLICADA', 'Colesterol total', '25(OH)D', 'T4 LIVRE'] },
  { examId: 'e2', names: ['HEMOGLOBINA', 'HEMÁCIAS', 'LEUCÓCITOS'] },
  { examId: 'e3', names: [] },
]);
const namesOf = (id: string) => idx.get(id);

describe('normalizeSearch', () => {
  it('minúsculas, sem acento, pontuação vira espaço, espaços colapsados', () => {
    expect(normalizeSearch('HbA1c')).toBe('hba1c');
    expect(normalizeSearch('25(OH)D')).toBe('25 oh d');
    expect(normalizeSearch('  T4-LIVRE  ')).toBe('t4 livre');
    expect(normalizeSearch('Hemácias')).toBe('hemacias');
    expect(normalizeSearch(null)).toBe('');
    expect(normalizeSearch(undefined)).toBe('');
  });
});

describe('queryVariants — sinônimos que o paciente usa', () => {
  it('glicemia ↔ glicose (nos dois sentidos)', () => {
    expect(queryVariants('glicemia')).toContain('glicose');
    expect(queryVariants('glicose')).toContain('glicemia');
  });

  it('hba1c ↔ hemoglobina glicada; "a1c" também', () => {
    expect(queryVariants('hba1c')).toEqual(expect.arrayContaining(['hba1c', 'hemoglobina glicada', 'a1c']));
    expect(queryVariants('hemoglobina glicada')).toContain('hba1c');
    expect(queryVariants('a1c')).toContain('hba1c');
  });

  it('em "hba1c" casa o termo inteiro, não o pedaço "a1c" (sem variantes fantasmas)', () => {
    expect(queryVariants('hba1c').some((v) => v.includes('hbah'))).toBe(false);
  });

  it('busca sem sinônimo devolve só ela mesma; vazia devolve vazio', () => {
    expect(queryVariants('ferritina')).toEqual(['ferritina']);
    expect(queryVariants('')).toEqual([]);
  });
});

describe('buildMarkerIndex', () => {
  it('indexa por examId com nomes normalizados; ignora lixo e vazios', () => {
    expect(idx.size).toBe(2);
    expect(namesOf('e1')).toEqual(expect.arrayContaining(['glicose em jejum', 'tsh', 'hemoglobina glicada', '25 oh d', 't4 livre']));
    expect(namesOf('e3')).toBeUndefined();
    expect(buildMarkerIndex(null).size).toBe(0);
    expect(buildMarkerIndex([{ examId: '', names: ['x'] }]).size).toBe(0);
  });
});

describe('examMatchesQuery — título, laboratório e marcadores', () => {
  it('busca vazia casa com tudo (comportamento antigo mantido)', () => {
    expect(examMatchesQuery('', sangue, namesOf('e1'))).toBe(true);
    expect(examMatchesQuery('   ', sangue, undefined)).toBe(true);
  });

  it('título e laboratório continuam funcionando — e agora sem acento', () => {
    expect(examMatchesQuery('sangue', sangue)).toBe(true);
    expect(examMatchesQuery('lab x', sangue)).toBe(true);
    expect(examMatchesQuery('hemograma', hemograma)).toBe(true);
    expect(examMatchesQuery('sangue', hemograma)).toBe(false);
  });

  it('MARCADOR de dentro do laudo: "tsh" acha o exame "Exame de sangue"', () => {
    expect(examMatchesQuery('tsh', sangue, namesOf('e1'))).toBe(true);
    expect(examMatchesQuery('TSH', sangue, namesOf('e1'))).toBe(true);
    expect(examMatchesQuery('tsh', hemograma, namesOf('e2'))).toBe(false);
  });

  it('"glicose" (do placeholder) acha "Glicose em jejum"', () => {
    expect(examMatchesQuery('glicose', sangue, namesOf('e1'))).toBe(true);
    expect(examMatchesQuery('glicose jejum', sangue, namesOf('e1'))).toBe(true); // todas as palavras, ordem livre
    expect(examMatchesQuery('glicose jejum', sangue, ['glicose pos prandial'])).toBe(false);
  });

  it('sinônimos: "glicemia" acha "Glicose em jejum" e "hba1c" acha "HEMOGLOBINA GLICADA"', () => {
    expect(examMatchesQuery('glicemia', sangue, namesOf('e1'))).toBe(true);
    expect(examMatchesQuery('hba1c', sangue, namesOf('e1'))).toBe(true);
    expect(examMatchesQuery('hemoglobina glicada', sangue, namesOf('e1'))).toBe(true);
    expect(examMatchesQuery('hormonio tireoestimulante', sangue, namesOf('e1'))).toBe(true); // = TSH
  });

  it('"hemoglobina" acha o hemograma (marcador) sem virar sinônimo de HbA1c por acidente', () => {
    expect(examMatchesQuery('hemoglobina', hemograma, namesOf('e2'))).toBe(true);
    expect(examMatchesQuery('hemoglobina', sangue, namesOf('e1'))).toBe(true); // contém "hemoglobina glicada" — é substring legítima
  });

  it('pontuação do laudo não atrapalha: "25 oh d", "t4-livre"', () => {
    expect(examMatchesQuery('25(oh)d', sangue, namesOf('e1'))).toBe(true);
    expect(examMatchesQuery('t4-livre', sangue, namesOf('e1'))).toBe(true);
    expect(examMatchesQuery('t4 livre', sangue, namesOf('e1'))).toBe(true);
  });

  it('sem índice de marcadores (fora do ar, ainda carregando) cai só no título/lab', () => {
    expect(examMatchesQuery('tsh', sangue, undefined)).toBe(false);
    expect(examMatchesQuery('tsh', sangue, null)).toBe(false);
    expect(examMatchesQuery('sangue', sangue, undefined)).toBe(true);
  });

  it('não casa por pedaço de palavra no título: "san" não deveria… (mantém substring do título, como antes)', () => {
    // Comportamento pré-existente: título casa por substring. Documentado para não mudar em silêncio.
    expect(examMatchesQuery('san', sangue)).toBe(true);
  });
});
