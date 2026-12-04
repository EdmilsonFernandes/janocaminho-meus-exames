import { describe, expect, it } from 'vitest';
import {
  AI_DISCLOSURE_MARK, ALLERGY_DENIED, ALLERGY_UNREPORTED, ago, axisOf, bmi, bpSummary, buildCopySummary, creatinineMgDl, draftErrorMessage, egfrCkdEpi2021, egfrInfo,
  ensureAiFooter, fmtNum, groupChanges, isStale, linkInteractions, niceName, parseAllergy, parseConditions,
} from './fichaModel';

const NOW = new Date('2026-11-28T12:00:00Z').getTime();
const daysAgo = (d: number) => new Date(NOW - d * 86400000).toISOString();

describe('fichaModel', () => {
  it('TFGe CKD-EPI 2021 bate com a calculadora (homem 54a, Cr 1,42 → ~59)', () => {
    expect(egfrCkdEpi2021(1.42, 54, 'male')).toBe(59);
    expect(egfrCkdEpi2021(0.8, 40, 'female')).toBeGreaterThan(90);
    expect(egfrCkdEpi2021(1.2, 54, null)).toBeNull(); // sem sexo não chuta
    expect(egfrCkdEpi2021(1.2, 15, 'male')).toBeNull(); // pediátrico: outra fórmula
  });

  it('TFGe para todo mundo: creatinina "normal" do laboratório em mulher de 74 anos dá < 60 e aparece', () => {
    const creat = { valueNumeric: 1.05, unit: 'mg/dL', performedAt: daysAgo(3) }; // ref 0,4–1,3 → sem flag
    const r = egfrInfo(creat, 74, 'female');
    expect(r?.status).toBe('low');
    expect(r?.value).toBeLessThan(60);
    expect(r?.value).toBeGreaterThanOrEqual(50);
    // o mesmo valor em homem jovem é 'ok' — o cálculo depende do cadastro, não é alarme fixo
    expect(egfrInfo(creat, 30, 'male')?.status).toBe('ok');
    // com a data: a Ficha diz de quando é
    expect(creat.performedAt).toBeTruthy();
  });

  it('TFGe sem idade ou sem sexo no cadastro → "não calculável" com o motivo (nunca inventa)', () => {
    const creat = { valueNumeric: 1.05, unit: 'mg/dL' };
    expect(egfrInfo(creat, null, 'female')).toEqual({ status: 'not_calculable', value: null, reason: 'cadastro do paciente sem data de nascimento' });
    expect(egfrInfo(creat, 74, null)).toEqual({ status: 'not_calculable', value: null, reason: 'cadastro do paciente sem sexo' });
    expect(egfrInfo(creat, 12, 'female')?.status).toBe('not_calculable');
    expect(egfrInfo({ valueNumeric: 1.05, unit: 'g/L' }, 74, 'female')).toMatchObject({ status: 'not_calculable', reason: expect.stringContaining('unidade') });
    expect(egfrInfo(null, 74, 'female')).toBeNull(); // sem creatinina não há o que mostrar
    expect(egfrInfo({ valueNumeric: null, unit: 'mg/dL' }, 74, 'female')).toBeNull();
  });

  it('creatinina em µmol/L é convertida p/ mg/dL; unidade ausente = mg/dL; outra unidade não chuta', () => {
    expect(creatinineMgDl(88.4, 'µmol/L')).toBeCloseTo(1, 5);
    expect(creatinineMgDl(88.4, 'umol/L')).toBeCloseTo(1, 5);
    expect(creatinineMgDl(1.1, null)).toBe(1.1);
    expect(creatinineMgDl(1.1, 'mg/dL')).toBe(1.1);
    expect(creatinineMgDl(1.1, 'mmol/L')).toBeNull();
    expect(creatinineMgDl(0, 'mg/dL')).toBeNull();
    const si = egfrInfo({ valueNumeric: 92.8, unit: 'µmol/L' }, 74, 'female'); // ≈ 1,05 mg/dL
    expect(si?.status).toBe('low');
  });

  it('alergia não informada nunca parece "sem alergia"', () => {
    expect(ALLERGY_UNREPORTED).toBe('Alergias não informadas — confirmar');
    expect(ALLERGY_UNREPORTED).not.toMatch(/^sem alergia/i);
    expect(buildCopySummary({ name: 'X' })).toContain('Alergias: não informadas pelo paciente (confirmar).');
    expect(buildCopySummary({ name: 'X', allergy: 'Dipirona' })).toContain('Alergias: Dipirona.');
  });

  it('"Desde a sua última anotação" em dois grupos: o que pede atenção × o que melhorou', () => {
    const g = groupChanges(
      [{ name: 'HbA1c', direction: 'piorou', prev: 7.1, last: 8.3, unit: '%' }, { name: 'LDL', direction: 'estavel', prev: 150, last: 148, unit: 'mg/dL' }, { name: 'TGO', direction: 'piorou', prev: 30, last: 60 }],
      [{ name: 'LDL', direction: 'melhorou', prev: 190, last: 148, unit: 'mg/dL' }, { name: 'TSH', direction: 'normalizou', prev: 6.2, last: 2.1 }, { name: 'VAZIO', direction: 'melhorou' }],
    );
    expect(g.attention.map((c) => c.name)).toEqual(['HbA1c', 'TGO']); // LDL melhorou mas segue alterado → não repete
    expect(g.improved.map((c) => c.name)).toEqual(['LDL', 'TSH']);
    expect(g.improved[1].direction).toBe('normalizou');
    expect(groupChanges(null, null)).toEqual({ attention: [], improved: [] });
    expect(groupChanges(undefined, [{ name: 'LDL', last: 98 }])).toEqual({ attention: [], improved: [{ name: 'LDL', last: 98 }] });
  });

  it('interação só fica vermelha quando o exame ligado ao efeito está fora da faixa', () => {
    const hit = { drugA: 'Losartana', drugB: 'Espironolactona', severity: 'grave', effect: 'Risco de hipercalemia (potássio alto).' };
    const red = linkInteractions([hit], [{ name: 'POTASSIO', value: 5.3, unit: 'mEq/L', abnormal: true, prev: 4.8 }]);
    expect(red[0].level).toBe('red');
    expect(red[0].title).toContain('Potássio 5,3 mEq/L (era 4,8)');
    expect(red[0].detail).toMatch(/avaliar/);
    const amber = linkInteractions([hit], [{ name: 'POTASSIO', value: 4.5, unit: 'mEq/L', abnormal: false }]);
    expect(amber[0].level).toBe('amber');
    expect(linkInteractions([hit], [])[0].level).toBe('amber');
  });

  it('eixos clínicos: HbA1c é glicêmico, hemoglobina do hemograma é sangue', () => {
    expect(axisOf('HEMOGLOBINA GLICADA').key).toBe('glic');
    expect(axisOf('HEMOGLOBINA').key).toBe('hemo');
    expect(axisOf('Potássio').key).toBe('renal');
    expect(axisOf('COLESTEROL LDL').key).toBe('lip');
    expect(axisOf('XYZ').key).toBe('outros');
    expect(niceName('HEMOGLOBINA GLICADA')).toBe('HbA1c');
  });

  it('perfil e alergia em texto livre', () => {
    expect(parseConditions('Hipertensão, diabetes tipo 2; ex-tabagista')).toEqual(['Hipertensão', 'Diabetes tipo 2', 'Ex-tabagista']);
    expect(parseConditions(null)).toEqual([]);
    expect(parseAllergy('Não')).toEqual({ has: false, text: '', denied: true });
    expect(parseAllergy('Dipirona (urticária)').has).toBe(true);
    // negação genérica escrita de outro jeito NÃO vira alerta vermelho (04/12/26): é "sem alergias conhecidas"
    for (const t of ['Nega alergias medicamentosas', 'Não tenho alergia a nenhum remédio.', 'Sem alergias conhecidas a medicamentos', 'Nenhuma alergia', 'Não possuo alergia alimentar nem medicamentosa', 'nega', 'Não tenho', 'nenhuma conhecida.']) {
      expect(parseAllergy(t), t).toEqual({ has: false, text: '', denied: true });
    }
    // qualquer alérgeno ou palavra fora da negação genérica continua valendo como alergia (na dúvida, mostra)
    for (const t of ['Não tolero dipirona', 'Nega alergias, exceto penicilina', 'Sem alergia a remédios, só a camarão', 'Não sei, tive reação a iodo']) expect(parseAllergy(t).has, t).toBe(true);
    expect(parseAllergy('Não sei')).toEqual({ has: false, text: '', denied: false });
    expect(parseAllergy('Sim, dipirona').text).toBe('Dipirona');
    expect(parseAllergy('Alergia a penicilina\nfrutos do mar').text).toBe('Penicilina, frutos do mar');
  });

  it('alergia: negada pelo paciente ≠ não informada ≠ declarada', () => {
    // negadas (antes "Não tenho conhecimento de alergias" virava alergia VERMELHA com esse nome)
    for (const txt of ['Não tenho conhecimento de alergias', 'Nenhuma', 'Nega', 'Não tenho alergia a nenhum medicamento', 'Sem alergias conhecidas', 'Não sei de alergia nenhuma', 'não que eu saiba', 'Não sou alérgico', 'Nunca tive alergia']) {
      expect(parseAllergy(txt), txt).toEqual({ has: false, text: '', denied: true });
    }
    // não informadas (continuam pedindo confirmação)
    for (const txt of ['', null, '   ', '-', 'N/A', 'Não informado', 'Desconheço', 'Não sei']) {
      expect(parseAllergy(txt), String(txt)).toEqual({ has: false, text: '', denied: false });
    }
    // negação COM ressalva continua sendo alergia declarada (o médico lê o texto inteiro)
    for (const txt of ['Não tenho alergia, apenas intolerância à lactose', 'Nenhuma, exceto dipirona', 'Não sou alérgico a nada, mas tenho asma']) {
      expect(parseAllergy(txt).has, txt).toBe(true);
    }
    expect(ALLERGY_DENIED).toBe('Sem alergias conhecidas');
    const deny = buildCopySummary({ name: 'Ana', allergy: null, allergyDenied: true });
    expect(deny).toContain('Alergias: sem alergias conhecidas (informado pelo paciente).');
    expect(deny).not.toContain('confirmar');
    expect(buildCopySummary({ name: 'Ana' })).toContain('não informadas pelo paciente (confirmar)');
  });

  it('datas, números e PA', () => {
    expect(ago(daysAgo(9), NOW)).toBe('há 9 dias');
    expect(ago(daysAgo(130), NOW)).toBe('há 4 meses');
    expect(isStale(daysAgo(91), NOW)).toBe(true);
    expect(isStale(daysAgo(30), NOW)).toBe(false);
    expect(fmtNum(8.1)).toBe('8,1');
    expect(fmtNum(162)).toBe('162');
    expect(Math.round(bmi(92.4, 177)! * 10) / 10).toBe(29.5);
    const bp = bpSummary([{ systolic: 142, diastolic: 88, at: daysAgo(1) }, { systolic: 130, diastolic: 80, at: daysAgo(2) }]);
    expect(bp).toMatchObject({ systolic: 136, diastolic: 84, n: 2, above: 1 });
    expect(bpSummary([])).toBeNull();
  });

  it('resumo para colar: curto, com fonte e sem linguagem de conduta', () => {
    const txt = buildCopySummary({
      name: 'Carlos', age: 54, sex: 'male', convenio: 'Unimed', allergy: 'Dipirona', conditions: ['HAS', 'DM2'],
      meds: [{ name: 'Losartana 50 mg', frequency: '12/12h' }],
      changes: [{ name: 'HEMOGLOBINA GLICADA', prev: 7.4, last: 8.1, unit: '%' }], changesSince: daysAgo(130),
      improved: [{ name: 'LDL', prev: 190, last: 98, unit: 'mg/dL' }],
      egfr: 59, egfrAt: daysAgo(3), pending: ['Microalbuminúria'],
    });
    expect(txt).toContain('Carlos, 54a, M, Unimed.');
    expect(txt).toContain('Alergias: Dipirona.');
    expect(txt).toContain('HbA1c 7,4→8,1 %');
    expect(txt).toContain('Melhorou: LDL 190→98 mg/dL.');
    expect(txt).toContain('TFGe 59 mL/min/1,73m² (CKD-EPI 2021, creatinina de 25/11/26).');
    expect(txt).toMatch(/Fonte: dados compartilhados pelo paciente/);
    expect(txt).not.toMatch(/suspender|diagn[oó]stico/i);
  });

  it('rascunho de IA: carimbo Res. CFM 2.454/2026 garantido uma única vez; erro da cota aponta o Pro', () => {
    expect(ensureAiFooter('## S\ntexto')).toContain(AI_DISCLOSURE_MARK);
    expect(ensureAiFooter('## S\ntexto').endsWith('A decisão clínica é do médico.')).toBe(true);
    const once = ensureAiFooter('## S\ntexto');
    expect(ensureAiFooter(once)).toBe(once); // idempotente (médico que preservou a marca não ganha 2ª cópia)
    expect(ensureAiFooter('')).toBe('');
    expect(draftErrorMessage(402, { message: 'Você usou suas 5 pré-consultas grátis deste mês.' })).toMatch(/5 pré-consultas grátis.*Dr\. Exame Pro/);
    expect(draftErrorMessage(402, null)).toContain('Dr. Exame Pro');
    expect(draftErrorMessage(403, null)).toMatch(/permissão/i);
    expect(draftErrorMessage(409, { message: 'Gere sua leitura de risco antes de pedir o plano de ação.' })).toContain('leitura de risco');
    expect(draftErrorMessage(400, { message: 'Sem exames extraídos pra gerar SOAP.' })).toBe('Sem exames extraídos pra gerar SOAP.');
    expect(draftErrorMessage(0, null)).toMatch(/Tente de novo/);
  });
});
