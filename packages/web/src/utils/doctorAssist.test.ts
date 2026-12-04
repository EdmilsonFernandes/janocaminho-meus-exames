// @vitest-environment node
/**
 * Assistente da consulta (web, 04/12/26): contrato defensivo do que chega do servidor + releitura
 * de marcador + trava contra texto de recusa da IA + briefing de 3 frases.
 */
import { describe, expect, it } from 'vitest';
import { normalizeAssist, overrideFor, OVERRIDE_LABEL } from './doctorAssist';
import { buildBriefing, isAiRefusal } from '../components/doctors/ficha/fichaModel';

const PAYLOAD = {
  source: 'ia',
  briefing30s: ['Melhorou: LDL 162 → 131 mg/dL.', 'Atenção: HbA1c 8,1% (exame de 25/11).', 'Dúvida aberta sobre sinvastatina.'],
  biomarkerOverrides: [{ name: 'Vitamina B12', status: 'meta_atingida', reason: 'Em reposição: 401 → 1.077 pg/mL' }],
  suggestions: { clinicalJustification: 'Controlar glicemia e lipídios em 3 meses.', exams: [{ name: 'Hemoglobina glicada (HbA1c)', reason: 'Fora da faixa: 8,1%' }, { name: '', reason: 'sem nome' }, { name: 'TSH', reason: 'Desatualizado' }] },
  generatedAt: '2026-12-04T15:00:00.000Z', modelUsed: 'glm-4.6',
};

describe('normalizeAssist — o que chega do servidor nunca quebra a ficha', () => {
  it('payload válido vira o objeto da tela; item sem nome é descartado', () => {
    const a = normalizeAssist(PAYLOAD)!;
    expect(a.source).toBe('ia');
    expect(a.briefing30s).toHaveLength(3);
    expect(a.suggestions.exams.map((e) => e.name)).toEqual(['Hemoglobina glicada (HbA1c)', 'TSH']);
    expect(a.biomarkerOverrides[0]).toEqual({ name: 'Vitamina B12', status: 'meta_atingida', reason: 'Em reposição: 401 → 1.077 pg/mL' });
  });

  it('status fora do contrato some; sem nada usável → null; payload bizarro → null', () => {
    expect(normalizeAssist({ source: 'ia', briefing30s: [], biomarkerOverrides: [{ name: 'LDL', status: 'diagnostico', reason: '' }], suggestions: {} })).toBeNull();
    expect(normalizeAssist(null)).toBeNull();
    expect(normalizeAssist('oops')).toBeNull();
    expect(normalizeAssist({ source: 'qualquer', briefing30s: ['   ', 42, 'Uma frase'] })?.briefing30s).toEqual(['Uma frase']);
    expect(normalizeAssist({ briefing30s: ['x'] })?.source).toBe('regras');
  });

  it('limites: no máximo 3 frases e 8 exames, textos colados em uma linha', () => {
    const a = normalizeAssist({ briefing30s: Array.from({ length: 7 }, (_, i) => `frase ${i}\nquebrada`), suggestions: { exams: Array.from({ length: 20 }, (_, i) => ({ name: `Exame ${i}` })) } })!;
    expect(a.briefing30s).toHaveLength(3);
    expect(a.briefing30s[0]).toBe('frase 0 quebrada');
    expect(a.suggestions.exams).toHaveLength(8);
  });

  it('releitura acha o marcador pelo nome canônico ou pelo nome com acento/caixa diferente', () => {
    const a = normalizeAssist(PAYLOAD)!;
    expect(overrideFor(a, 'VITAMINA_B12')?.status).toBe('meta_atingida');
    expect(overrideFor(a, null, 'vitamina b12')?.status).toBe('meta_atingida');
    expect(overrideFor(a, 'HEMOGLOBINA GLICADA')).toBeNull();
    expect(overrideFor(null, 'VITAMINA_B12')).toBeNull();
    expect(OVERRIDE_LABEL.meta_atingida).toBe('Meta atingida');
  });
});

describe('isAiRefusal — recusa da IA nunca entra no rascunho do médico', () => {
  it('reconhece as recusas típicas no começo do texto', () => {
    for (const t of [
      'Não posso montar um plano de conduta clínica, pois não sou médico.',
      '**Como uma inteligência artificial, não tenho autorização para sugerir conduta.**',
      'Peço desculpas, mas não posso recomendar medicamentos ou tratamentos.',
      'Procure um médico para uma orientação médica adequada.',
    ]) expect(isAiRefusal(t), t).toBe(true);
  });

  it('rascunho legítimo passa (inclusive com o carimbo da CFM)', () => {
    for (const t of [
      '## S\n- Hipertenso, diabético tipo 2.\n\n## P\n- Repetir HbA1c em 3 meses.\n\n> Documento elaborado com apoio de IA (Res. CFM 2.454/2026).',
      'Avaliação: controle glicêmico inadequado. Conduta sugerida: ajustar terapia conforme julgamento médico.',
      '',
    ]) expect(isAiRefusal(t), String(t).slice(0, 30)).toBe(false);
  });
});

describe('buildBriefing — três frases do que importa, só com dado', () => {
  const improved = [{ name: 'Colesterol LDL', nameCanonical: 'COLESTEROL_LDL', direction: 'melhorou', prev: 148, last: 102, unit: 'mg/dL' }];

  it('com tudo: melhora, o que pede atenção (com a data do exame) e as dúvidas', () => {
    const b = buildBriefing({ improved, abnormalNow: 4, abnormalNames: ['HbA1c', 'LDL', 'Creatinina'], openQuestions: [{ subject: 'Posso parar a sinvastatina?' }, { subject: '' }], lastExamAt: '2026-11-25T12:00:00Z', examsCount: 4 });
    expect(b.map((x) => x.title)).toEqual(['Melhorou', '4 valores fora da faixa agora', '1 dúvida aberta']);
    expect(b[0].text).toBe('LDL 148 → 102 mg/dL');
    expect(b[1].text).toBe('HbA1c, LDL, Creatinina e mais 1 · exame de 25/11/26');
    expect(b[1].tab).toBe('alterados');
    expect(b[2].text).toBe('“Posso parar a sinvastatina?”');
    expect(b[2].tab).toBe('questions');
  });

  it('normalizou quando tudo voltou à faixa; nada fora da faixa e sem dúvida ficam em tom neutro/positivo', () => {
    const b = buildBriefing({ improved: [{ ...improved[0], direction: 'normalizou' }], abnormalNow: 0, openQuestions: [], lastExamAt: '2026-11-25T12:00:00Z', examsCount: 4 });
    expect(b[0].title).toBe('Normalizou');
    expect(b[1]).toMatchObject({ tone: 'ok', title: 'Nada fora da faixa agora', tab: 'alterados' });
    expect(b[1].text).toContain('25/11/26');
    expect(b[2]).toMatchObject({ tone: 'none', title: 'Nenhuma dúvida em aberto' });
  });

  it('primeiro exame e sem exame compartilhado dizem isso, sem inventar comparação', () => {
    expect(buildBriefing({ examsCount: 1 })[0].text).toContain('Primeiro exame compartilhado');
    expect(buildBriefing({ examsCount: 1 })[1].text).toContain('ainda não compartilhou exame');
    expect(buildBriefing({ examsCount: 5 })[0]).toMatchObject({ tone: 'none' });
  });
});
