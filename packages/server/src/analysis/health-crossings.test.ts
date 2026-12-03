/**
 * Regras puras do motor de cruzamentos (health-crossings.ts). Cada regra com os casos
 * "dispara" e "não dispara", mais os bloqueios duros (menor de 18 anos, PCR > 10 mg/L,
 * unidade diferente, intervalo curto, valor implausível, CPF divergente, > 18 meses) e a
 * trava de linguagem (nenhum texto afirma causa, diagnóstico ou dose).
 */
import { describe, it, expect } from 'vitest';
import {
  buildCrossingFacts, evaluateCrossings, type RawCrossingRows, type CrossingFacts, type Crossing,
  toAnalyteUnit, toWeightKg, classifyMedication, readGlp1, CROSSING_RULES, weightsAround, rapidLoss,
} from './health-crossings';

const NOW = new Date('2026-12-03T12:00:00Z');
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const ADULT = { dateOfBirth: new Date('1985-05-10T00:00:00Z'), clinicalProfile: null as string | null };
const MINOR = { dateOfBirth: ago(15 * 365 + 100), clinicalProfile: null as string | null };

const exam = (id: string, date: Date, rawExtraction: unknown = null) => ({ id, performedAt: date, rawExtraction });
const item = (examId: string, nameCanonical: string, valueNumeric: number | null, unit: string | null, extra: Partial<RawCrossingRows['items'][number]> = {}) => ({
  examId, name: nameCanonical, nameCanonical, valueNumeric, valueText: null, unit, refLow: null, refHigh: null, isAbnormal: false, ...extra,
});
const weight = (value: number, date: Date, unit = 'kg') => ({ type: 'WEIGHT', value, valueSecondary: null, unit, measuredAt: date });
const bp = (sys: number, dia: number, date: Date) => ({ type: 'BLOOD_PRESSURE', value: sys, valueSecondary: dia, unit: 'mmHg', measuredAt: date });
const sleep = (minutes: number, date: Date) => ({ type: 'SLEEP_MINUTES', value: minutes, valueSecondary: null, unit: 'min', measuredAt: date });
const med = (name: string, startedAt: Date | null = null, extra: Partial<RawCrossingRows['medications'][number]> = {}) => ({ name, activeIngredient: null, active: true, endStatus: 'nao_sei', startedAt, ...extra });
const comp = (date: Date, weightKg: number, fatFreeMassKg: number | null, skeletalMuscleKg: number | null, deviceBrand: string | null = 'InBody') => ({ measuredAt: date, weightKg, fatFreeMassKg, skeletalMuscleKg, deviceBrand, deviceModel: null });

function rows(over: Partial<RawCrossingRows> = {}): RawCrossingRows {
  return { patient: ADULT, exams: [], items: [], measurements: [], bodyComps: [], medications: [], glp1: null, dailyLogs: [], ...over };
}
const facts = (over: Partial<RawCrossingRows> = {}): CrossingFacts => buildCrossingFacts(rows(over), NOW);
const only = (over: Partial<RawCrossingRows> = {}, id: string): Crossing | null => evaluateCrossings(facts(over)).find((c) => c.id === id) ?? null;
const none = (over: Partial<RawCrossingRows> = {}): boolean => evaluateCrossings(facts(over)).length === 0;

/** Cenários que DISPARAM cada regra — usados também na trava de linguagem. */
const FIRES: Array<[string, Partial<RawCrossingRows>]> = [
  ['peso_glicemia (positivo)', {
    exams: [exam('e1', ago(120)), exam('e2', ago(20))],
    items: [item('e1', 'GLICEMIA', 112, 'mg/dL'), item('e2', 'GLICEMIA', 96, 'mg/dL')],
    measurements: [weight(92.4, ago(118)), weight(88.1, ago(22))],
  }],
  ['peso_glicemia (atenção)', {
    exams: [exam('e1', ago(120)), exam('e2', ago(20))],
    items: [item('e1', 'GLICEMIA', 95, 'mg/dL'), item('e2', 'GLICEMIA', 110, 'mg/dL')],
    measurements: [weight(80, ago(118)), weight(84.5, ago(22))],
  }],
  ['peso_triglicerides', {
    exams: [exam('e1', ago(95)), exam('e2', ago(15))],
    items: [item('e1', 'TRIGLICERIDES', 210, 'mg/dL', { refHigh: 150, isAbnormal: true }), item('e2', 'TRIGLICERIDES', 150, 'mg/dL', { refHigh: 150 })],
    measurements: [weight(94, ago(96)), weight(90.2, ago(16))],
  }],
  ['peso_tgp com FIB-4 alto', {
    exams: [exam('e1', ago(170)), exam('e2', ago(20))],
    items: [item('e1', 'TGP', 68, 'U/L', { refHigh: 40, isAbnormal: true }), item('e2', 'TGP', 39, 'U/L', { refHigh: 40 }), item('e2', 'TGO', 80, 'U/L'), item('e2', 'PLAQUETAS', 120000, '/mm³')],
    measurements: [weight(92, ago(168)), weight(86, ago(22))],
  }],
  ['peso_pcr', {
    exams: [exam('e1', ago(180)), exam('e2', ago(20))],
    items: [item('e1', 'PCR', 3.8, 'mg/L'), item('e2', 'PCR', 1.9, 'mg/L')],
    measurements: [weight(97, ago(178)), weight(91, ago(22))],
  }],
  ['peso_tsh', {
    exams: [exam('e1', ago(120)), exam('e2', ago(20))],
    items: [item('e1', 'TSH', 5.4, 'mUI/L', { refHigh: 4.2, isAbnormal: true }), item('e2', 'TSH', 3.1, 'mUI/L', { refHigh: 4.2 })],
    measurements: [weight(89, ago(118)), weight(83.8, ago(22))],
  }],
  ['glp1_musculo', {
    bodyComps: [comp(ago(90), 85, 60, 30), comp(ago(30), 79, 57.5, 29)],
  }],
  ['glp1_acido_urico (perda rápida)', {
    exams: [exam('e1', ago(50)), exam('e2', ago(10))],
    items: [item('e1', 'ACIDO_URICO', 6.1, 'mg/dL', { refHigh: 7.2 }), item('e2', 'ACIDO_URICO', 7.4, 'mg/dL', { refHigh: 7.2, isAbnormal: true })],
    measurements: [weight(100, ago(52)), weight(94.5, ago(10))],
  }],
  ['glp1_ferro', {
    exams: [exam('e1', ago(130)), exam('e2', ago(20))],
    items: [item('e1', 'FERRITINA', 62, 'ng/mL'), item('e2', 'FERRITINA', 24, 'ng/mL'), item('e2', 'VITAMINA_B12', 270, 'pg/mL'), item('e2', 'HEMOGLOBINA', 11.9, 'g/dL', { refLow: 12, refHigh: 16, isAbnormal: true })],
    measurements: [weight(92, ago(128)), weight(85.5, ago(22))],
  }],
  ['metformina_b12 (baixa)', { exams: [exam('e2', ago(20))], items: [item('e2', 'VITAMINA_B12', 265, 'pg/mL')], medications: [med('Glifage 850mg', ago(400))] }],
  ['metformina_b12 (sem dosagem)', { medications: [med('Metformina 500mg', ago(400))] }],
  ['estatina_ldl', {
    exams: [exam('e1', ago(100)), exam('e2', ago(20))],
    items: [item('e1', 'LDL', 168, 'mg/dL'), item('e2', 'LDL', 96, 'mg/dL')],
    medications: [med('Rosuvastatina 20mg', ago(75))],
  }],
  ['levotiroxina_tsh', { exams: [exam('e2', ago(10))], items: [item('e2', 'TSH', 6.2, 'mUI/L')], medications: [med('Euthyrox 50mcg', ago(30))] }],
  ['sono_pressao (pressão)', {
    measurements: [
      ...Array.from({ length: 16 }, (_, i) => sleep(325, ago(i * 2))), // 16 noites curtas (dias pares 0–30)
      ...Array.from({ length: 4 }, (_, i) => sleep(420, ago(i * 2 + 1))), // 4 noites ok (dias ímpares 1–7)
      ...Array.from({ length: 4 }, (_, i) => bp(132 + i, 84 + i, ago(i * 6))),
    ],
  }],
  ['diario_cansaco', {
    exams: [exam('e2', ago(60))],
    items: [item('e2', 'FERRITINA', 18, 'ng/mL', { refLow: 30, isAbnormal: true })],
    dailyLogs: Array.from({ length: 5 }, (_, i) => ({ date: ago(i * 2), symptoms: ['CANSAICO'] })),
  }],
];

describe('health-crossings — unidades e classificação', () => {
  it('converte para a unidade canônica e recusa escala desconhecida ou implausível', () => {
    expect(toAnalyteUnit('GLICEMIA', 5.6, 'mmol/L')).toBe(100.912); // ×18,02
    expect(toAnalyteUnit('GLICEMIA', 98, 'mg/dL')).toBe(98);
    expect(toAnalyteUnit('GLICEMIA', 98, null)).toBeNull();
    expect(toAnalyteUnit('GLICEMIA', 5000, 'mg/dL')).toBeNull(); // implausível
    expect(toAnalyteUnit('PCR', 0.38, 'mg/dL')).toBeCloseTo(3.8); // mg/dL → mg/L
    expect(toAnalyteUnit('PCR', 2, 'mg/L')).toBe(2);
    expect(toAnalyteUnit('PCR', 2, 'mg/dL')).toBe(20);
    expect(toAnalyteUnit('TSH', 4.5, 'µUI/mL')).toBe(4.5); // ≡ mUI/L
    expect(toAnalyteUnit('TSH', 4.5, 'mUI/mL')).toBeNull(); // escala 1000× diferente
    expect(toAnalyteUnit('HEMOGLOBINA_GLICADA', 42, 'mmol/mol')).toBeNull(); // IFCC não converte
    expect(toAnalyteUnit('HEMOGLOBINA', 150, 'g/L')).toBe(15); // ×0,1
    expect(toAnalyteUnit('PLAQUETAS', 120000, '/mm³')).toBe(120); // → 10³/µL
    expect(toWeightKg(80.5, 'kg')).toBe(80.5);
    expect(toWeightKg(180, 'lb')).toBeCloseTo(81.65, 1);
  });
  it('peso implausível ou unidade desconhecida não entra', () => {
    expect(toWeightKg(800, 'g')).toBeNull();
    expect(toWeightKg(80, 'stone')).toBeNull();
  });
  it('classifica remédios por princípio ativo e marca', () => {
    expect(classifyMedication('Glifage 850mg', null)).toBe('metformina');
    expect(classifyMedication('Metformina', 'cloridrato de metformina')).toBe('metformina');
    expect(classifyMedication('Crestor 10mg', null)).toBe('estatina');
    expect(classifyMedication('Euthyrox', null)).toBe('levotiroxina');
    expect(classifyMedication('Mounjaro', null)).toBe('glp1');
    expect(classifyMedication('Losartana 50mg', null)).toBeNull();
    expect(classifyMedication('Insulina Lantus', null)).toBe('insulina');
  });
  it('lê o cadastro de canetas (formato de glp1.routes.ts) e ignora formato estranho', () => {
    expect(readGlp1(null, NOW)).toBeNull();
    expect(readGlp1({ sim: {} }, NOW)).toBeNull();
    const g = readGlp1({ sim: { drug: 'tirzepatida' }, protocol: { drug: 'tirzepatida', startedAt: ago(120).toISOString() }, log: [{ takenAt: ago(3).toISOString(), mg: 5, site: 'abd-e' }, { takenAt: ago(10).toISOString(), mg: 5, site: 'abd-d' }] }, NOW);
    expect(g).toMatchObject({ active: true, drug: 'tirzepatida', startedAt: ago(120) });
    expect(g?.lastDoseAt?.toISOString()).toBe(ago(3).toISOString());
    // última dose há 60 dias → não está ativo
    expect(readGlp1({ sim: { drug: 'semaglutida' }, log: [{ takenAt: ago(60).toISOString(), mg: 0.5, site: 'abd-e' }] }, NOW)?.active).toBe(false);
  });
});

describe('health-crossings — pesos ao redor das coletas e perda rápida', () => {
  const wp = (kg: number, days: number) => ({ kg, at: ago(days), source: 'balanca' as const });
  const w = [wp(90, 100), wp(89.5, 60), wp(86, 10)];
  it('pega o peso mais próximo de cada coleta (±30 dias), distintos e com ≥ 14 dias entre si', () => {
    expect(weightsAround(w, ago(95), ago(12))).toMatchObject({ prior: { kg: 90 }, latest: { kg: 86 } });
    expect(weightsAround(w, ago(95), ago(80))).toBeNull(); // mesmo ponto p/ as duas coletas
    expect(weightsAround(w, ago(95), ago(92))).toBeNull(); // < 14 dias
    expect(weightsAround(w, ago(300), ago(12))).toBeNull(); // sem peso perto da 1ª coleta
  });
  it('perda rápida: par mais recente com perda ≥ X% em ≤ N dias', () => {
    expect(rapidLoss(w, 3, 60)).toMatchObject({ pct: expect.closeTo(3.91, 2), prior: { kg: 89.5 }, latest: { kg: 86 } });
    expect(rapidLoss(w, 5, 60)).toBeNull(); // 3,91% < 5%
    expect(rapidLoss([wp(100, 50), wp(94.5, 10), wp(94.4, 5)], 5, 60)).toMatchObject({ prior: { kg: 100 }, latest: { kg: 94.4 } });
    expect(rapidLoss([wp(100, 50), wp(94.5, 10)], 5, 30)).toBeNull(); // 40 dias > janela
  });
});

describe('health-crossings — regras peso × exames', () => {
  const glic = (over: Partial<RawCrossingRows>) => ({ exams: [exam('e1', ago(120)), exam('e2', ago(20))], items: [item('e1', 'GLICEMIA', 112, 'mg/dL'), item('e2', 'GLICEMIA', 96, 'mg/dL')], measurements: [weight(92.4, ago(118)), weight(88.1, ago(22))], ...over });

  it('peso_glicemia dispara com perda ≥ 3% e glicemia caindo ≥ 8% (com fatos, unidade e datas)', () => {
    const c = only(glic({}), 'peso_glicemia');
    expect(c?.tone).toBe('positive');
    expect(c?.facts.map((x) => x.label)).toEqual(['Período', 'Peso', 'Variação do peso', 'Glicemia de jejum']);
    expect(c?.facts.find((x) => x.label === 'Glicemia de jejum')?.value).toBe('112 → 96 mg/dL (-14,3%)');
    expect(c?.facts.find((x) => x.label === 'Peso')?.value).toBe('92,4 → 88,1 kg');
    expect(c?.facts[0]?.value).toMatch(/^\d{2}\/\d{2}\/2026 → \d{2}\/\d{2}\/2026$/);
    expect(c?.period.from).toBe(ago(120).toISOString());
    expect(c?.period.to).toBe(ago(20).toISOString());
    expect(c?.questionForDoctor).toMatch(/\?$/);
  });
  it('peso_glicemia não dispara abaixo dos limiares', () => {
    // perda de 2%
    expect(only(glic({ measurements: [weight(90, ago(118)), weight(88.2, ago(22))] }), 'peso_glicemia')).toBeNull();
    // glicemia caiu só 5%
    expect(only(glic({ items: [item('e1', 'GLICEMIA', 100, 'mg/dL'), item('e2', 'GLICEMIA', 95, 'mg/dL')] }), 'peso_glicemia')).toBeNull();
    // sem peso perto das coletas
    expect(only(glic({ measurements: [weight(92.4, ago(300)), weight(88.1, ago(22))] }), 'peso_glicemia')).toBeNull();
  });
  it('peso_glicemia: intervalo curto bloqueia (glicemia < 30 d; HbA1c < 60 d)', () => {
    expect(only(glic({ exams: [exam('e1', ago(25)), exam('e2', ago(20))] }), 'peso_glicemia')).toBeNull();
    const a1c = { exams: [exam('e1', ago(45)), exam('e2', ago(5))], items: [item('e1', 'HEMOGLOBINA_GLICADA', 6.2, '%'), item('e2', 'HEMOGLOBINA_GLICADA', 5.7, '%')], measurements: [weight(92.4, ago(44)), weight(88.1, ago(6))] };
    expect(only(a1c, 'peso_glicemia')).toBeNull();
    const a1cLong = { ...a1c, exams: [exam('e1', ago(75)), exam('e2', ago(5))], measurements: [weight(92.4, ago(74)), weight(88.1, ago(6))] };
    const c = only(a1cLong, 'peso_glicemia');
    expect(c?.tone).toBe('positive');
    expect(c?.facts.find((x) => x.label === 'Hemoglobina glicada')?.value).toBe('6,2 → 5,7% (-8,1%)');
  });
  it('HbA1c cai ≥ 0,3 ponto percentual conta mesmo com queda relativa < 8%', () => {
    const a1c = { exams: [exam('e1', ago(75)), exam('e2', ago(5))], items: [item('e1', 'HEMOGLOBINA_GLICADA', 7.8, '%'), item('e2', 'HEMOGLOBINA_GLICADA', 7.4, '%')], measurements: [weight(92.4, ago(74)), weight(88.1, ago(6))] };
    expect(only(a1c, 'peso_glicemia')?.tone).toBe('positive'); // −0,4 p.p. = −5,1%
  });
  it('ganho ≥ 5% + piora ≥ 10% vira atenção, com tom neutro (sem culpa)', () => {
    const c = only(glic({ items: [item('e1', 'GLICEMIA', 95, 'mg/dL'), item('e2', 'GLICEMIA', 110, 'mg/dL')], measurements: [weight(80, ago(118)), weight(84.5, ago(22))] }), 'peso_glicemia');
    expect(c?.tone).toBe('attention');
    expect(c?.title).toContain('subiram');
    expect(c?.text).not.toMatch(/culpa|engordou|excess|abuse|descuid/i);
    expect(c?.text).toContain('costumam andar juntos');
    // só ganhou peso, glicemia estável → não dispara
    expect(only(glic({ items: [item('e1', 'GLICEMIA', 95, 'mg/dL'), item('e2', 'GLICEMIA', 97, 'mg/dL')], measurements: [weight(80, ago(118)), weight(84.5, ago(22))] }), 'peso_glicemia')).toBeNull();
  });
  it('remédio de diabetes/GLP-1 ativo entra como contexto ("também usava")', () => {
    const c = only(glic({ medications: [med('Glifage', ago(300))] }), 'peso_glicemia');
    expect(c?.text).toContain('No mesmo período você também usava metformina.');
    expect(c?.facts.some((x) => x.label === 'Metformina')).toBe(false);
  });

  it('peso_triglicerides dispara (queda ≥ 15% + perda ≥ 3%) e não dispara abaixo', () => {
    const base = FIRES.find((x) => x[0] === 'peso_triglicerides')![1];
    const c = only(base, 'peso_triglicerides');
    expect(c?.tone).toBe('positive');
    expect(c?.text).toContain('voltou à faixa do laboratório');
    expect(only({ ...base, items: [item('e1', 'TRIGLICERIDES', 160, 'mg/dL'), item('e2', 'TRIGLICERIDES', 148, 'mg/dL')] }, 'peso_triglicerides')).toBeNull(); // −7,5%
    expect(only({ ...base, measurements: [weight(94, ago(96)), weight(92, ago(16))] }, 'peso_triglicerides')).toBeNull(); // −2,1%
  });

  it('peso_tgp exige TGP antes fora da faixa, ≥ 60 dias, perda ≥ 5% e queda ≥ 15%', () => {
    const base = FIRES.find((x) => x[0] === 'peso_tgp com FIB-4 alto')![1];
    const c = only(base, 'peso_tgp');
    expect(c?.tone).toBe('attention'); // FIB-4 ≥ 1,45 não comemora
    expect(c?.text).toContain('FIB-4');
    expect(c?.text).toContain('continua pedindo acompanhamento médico');
    // 41 anos × TGO 80 ÷ (120 × √39) = 4,38
    expect(c?.facts.find((x) => x.label === 'FIB-4 (neste exame)')?.value).toBe('4,38');
    // sem os insumos do FIB-4 → positivo
    const noFib = only({ ...base, items: base.items!.slice(0, 2) }, 'peso_tgp');
    expect(noFib?.tone).toBe('positive');
    expect(noFib?.text).not.toContain('FIB-4');
    expect(noFib?.title).toContain('veio para a faixa');
    // TGP anterior já normal
    expect(only({ ...base, items: [item('e1', 'TGP', 38, 'U/L', { refHigh: 40 }), ...base.items!.slice(1)] }, 'peso_tgp')).toBeNull();
    // intervalo de 45 dias
    expect(only({ ...base, exams: [exam('e1', ago(45)), exam('e2', ago(20))] }, 'peso_tgp')).toBeNull();
    // queda de 10%
    expect(only({ ...base, items: [item('e1', 'TGP', 68, 'U/L', { refHigh: 40, isAbnormal: true }), item('e2', 'TGP', 61, 'U/L', { refHigh: 40 }), ...base.items!.slice(2)] }, 'peso_tgp')).toBeNull();
  });

  it('peso_pcr: PCR-us > 10 mg/L em QUALQUER das duas dosagens bloqueia (é infecção, não hábito)', () => {
    const base = FIRES.find((x) => x[0] === 'peso_pcr')![1];
    expect(only(base, 'peso_pcr')?.tone).toBe('positive');
    expect(only({ ...base, items: [item('e1', 'PCR', 12, 'mg/L'), item('e2', 'PCR', 1.9, 'mg/L')] }, 'peso_pcr')).toBeNull();
    expect(only({ ...base, items: [item('e1', 'PCR', 3.8, 'mg/L'), item('e2', 'PCR', 11, 'mg/L')] }, 'peso_pcr')).toBeNull();
    // queda de 20% (< 25%)
    expect(only({ ...base, items: [item('e1', 'PCR', 3.8, 'mg/L'), item('e2', 'PCR', 3, 'mg/L')] }, 'peso_pcr')).toBeNull();
    // unidade desconhecida não arrisca
    expect(only({ ...base, items: [item('e1', 'PCR', 3.8, null), item('e2', 'PCR', 1.9, 'mg/L')] }, 'peso_pcr')).toBeNull();
    // mg/dL é convertido para mg/L
    const conv = only({ ...base, items: [item('e1', 'PCR', 0.38, 'mg/dL'), item('e2', 'PCR', 1.9, 'mg/L')] }, 'peso_pcr');
    expect(conv?.facts.find((x) => x.label === 'PCR-ultrassensível')?.value).toBe('3,8 → 1,9 mg/L (-50%)');
  });

  it('peso_tsh: TSH antes entre 4,5 e 10; com levotiroxina o texto muda e proíbe mexer na dose', () => {
    const base = FIRES.find((x) => x[0] === 'peso_tsh')![1];
    const c = only(base, 'peso_tsh');
    expect(c?.tone).toBe('positive');
    expect(c?.text).toContain('de volta à faixa do laboratório');
    expect(c?.text).not.toContain('Não mude a dose');
    const levo = only({ ...base, medications: [med('Euthyrox 50mcg')] }, 'peso_tsh');
    expect(levo?.text).toContain('Em quem usa levotiroxina');
    expect(levo?.text).toContain('Não mude a dose sem orientação do seu médico');
    expect(levo?.facts.find((x) => x.label === 'Levotiroxina')).toBeTruthy();
    // TSH anterior 4,0 (abaixo de 4,5) / 12 (acima de 10) → não dispara
    expect(only({ ...base, items: [item('e1', 'TSH', 4.0, 'mUI/L'), item('e2', 'TSH', 3.1, 'mUI/L')] }, 'peso_tsh')).toBeNull();
    expect(only({ ...base, items: [item('e1', 'TSH', 12, 'mUI/L'), item('e2', 'TSH', 6, 'mUI/L')] }, 'peso_tsh')).toBeNull();
    // queda de 10%
    expect(only({ ...base, items: [item('e1', 'TSH', 5.4, 'mUI/L'), item('e2', 'TSH', 4.9, 'mUI/L')] }, 'peso_tsh')).toBeNull();
    // µUI/mL ≡ mUI/L: mesma escala → compara
    const eq = only({ ...base, items: [item('e1', 'TSH', 5.4, 'mUI/L'), item('e2', 'TSH', 3.1, 'µUI/mL')] }, 'peso_tsh');
    expect(eq?.tone).toBe('positive');
  });
});

describe('health-crossings — regras caneta GLP-1 / emagrecimento', () => {
  it('glp1_musculo: > 30% da perda vindo de massa magra', () => {
    const c = only(FIRES.find((x) => x[0] === 'glp1_musculo')![1], 'glp1_musculo');
    expect(c?.tone).toBe('attention');
    expect(c?.text).toContain('6 kg');
    expect(c?.text).toContain('41,7%');
    expect(c?.text).toContain('Hidratação e horário do exame podem alterar');
    expect(c?.facts.find((x) => x.label === 'Massa livre de gordura')?.value).toBe('60 → 57,5 kg');
    // só músculo esquelético ≥ 1,2 kg também dispara
    expect(only({ bodyComps: [comp(ago(90), 85, 60, 30), comp(ago(30), 81.7, 59.8, 28.6)] }, 'glp1_musculo')?.tone).toBe('attention');
    // perda de 2 kg / intervalo de 20 dias / perda só de gordura → não dispara
    expect(none({ bodyComps: [comp(ago(90), 85, 60, 30), comp(ago(30), 83, 58.5, 29.8)] }));
    expect(none({ bodyComps: [comp(ago(50), 85, 60, 30), comp(ago(30), 79, 57.5, 29)] }));
    expect(none({ bodyComps: [comp(ago(90), 85, 60, 30), comp(ago(30), 79, 60.5, 30)] }));
    // aparelhos diferentes → aviso
    expect(only({ bodyComps: [comp(ago(90), 85, 60, 30, 'InBody'), comp(ago(30), 79, 57.5, 29, 'Tanita')] }, 'glp1_musculo')?.text).toContain('aparelhos diferentes');
    // bioimpedância com mais de 18 meses não entra
    expect(none({ bodyComps: [comp(ago(560), 85, 60, 30), comp(ago(30), 79, 57.5, 29)] }));
  });

  it('glp1_acido_urico: subida ≥ 15% ou saindo da faixa, só com perda rápida ou GLP-1 ativo', () => {
    const base = FIRES.find((x) => x[0] === 'glp1_acido_urico (perda rápida)')![1];
    const c = only(base, 'glp1_acido_urico');
    expect(c?.tone).toBe('attention');
    expect(c?.text).toContain('acima da faixa do laboratório');
    expect(c?.text).toContain('enquanto você perdia 5,5% do peso em 42 dias');
    expect(c?.text).toContain('temporariamente');
    // subida de 10% sem sair da faixa → não
    expect(only({ ...base, items: [item('e1', 'ACIDO_URICO', 6.0, 'mg/dL', { refHigh: 7.2 }), item('e2', 'ACIDO_URICO', 6.6, 'mg/dL', { refHigh: 7.2 })] }, 'glp1_acido_urico')).toBeNull();
    // sem perda rápida e sem caneta → não (mesmo com subida)
    expect(only({ ...base, measurements: [weight(100, ago(52)), weight(98, ago(10))] }, 'glp1_acido_urico')).toBeNull();
    // GLP-1 ativo (dose há 3 dias) sem perda rápida → dispara com o contexto da caneta
    const glp1 = only({ ...base, measurements: [], glp1: { sim: { drug: 'tirzepatida' }, protocol: { drug: 'tirzepatida', startedAt: ago(100).toISOString() }, log: [{ takenAt: ago(3).toISOString(), mg: 5, site: 'abd-e' }] } }, 'glp1_acido_urico');
    expect(glp1?.text).toContain('registra uso de caneta GLP-1');
    // valor > 9 mg/dL pede procurar o médico em breve
    expect(only({ ...base, items: [item('e1', 'ACIDO_URICO', 7.5, 'mg/dL', { refHigh: 7.2 }), item('e2', 'ACIDO_URICO', 9.5, 'mg/dL', { refHigh: 7.2, isAbnormal: true })] }, 'glp1_acido_urico')?.text).toContain('vale procurar seu médico em breve');
  });

  it('glp1_ferro: ferritina, B12 ou hemoglobina caindo em emagrecimento ou GLP-1 ≥ 60 dias', () => {
    const base = FIRES.find((x) => x[0] === 'glp1_ferro')![1];
    const c = only(base, 'glp1_ferro');
    expect(c?.tone).toBe('attention');
    expect(c?.text).toContain('Enquanto você perdia 7,1% do peso');
    expect(c?.text).toContain('ferritina caiu de 62 para 24 ng/mL');
    expect(c?.text).toContain('vitamina B12 veio em 270 pg/mL');
    expect(c?.text).toContain('hemoglobina veio em 11,9 g/dL');
    expect(c?.text).toContain('sempre precisa ser investigada pelo médico');
    expect(c?.facts.map((x) => x.label)).toEqual(['Período', 'Ferritina', 'Vitamina B12', 'Hemoglobina', 'Peso', 'Variação do peso']);
    // queda de ferritina de 10% e sem outro marcador → não
    expect(only({ ...base, items: base.items!.slice(0, 2).map((it, i) => (i === 1 ? item('e2', 'FERRITINA', 55, 'ng/mL') : it)) }, 'glp1_ferro')).toBeNull();
    // sem emagrecimento e sem caneta → não (mesmo com B12 baixa)
    expect(only({ ...base, measurements: [weight(92, ago(128)), weight(91.5, ago(22))] }, 'glp1_ferro')).toBeNull();
    // hemoglobina < 7 (limiar crítico do urgency.ts) não entra nesta regra
    expect(only({ exams: [exam('e2', ago(20))], items: [item('e2', 'HEMOGLOBINA', 6.8, 'g/dL', { refLow: 12, isAbnormal: true })], glp1: { sim: { drug: 'semaglutida' }, protocol: { drug: 'semaglutida', startedAt: ago(90).toISOString() }, log: [{ takenAt: ago(2).toISOString(), mg: 0.5, site: 'abd-e' }] } }, 'glp1_ferro')).toBeNull();
    // GLP-1 ativo há ≥ 60 dias + B12 baixa (valor único) → dispara com contexto da caneta
    const glp = only({ exams: [exam('e2', ago(20))], items: [item('e2', 'VITAMINA_B12', 270, 'pg/mL')], glp1: { sim: { drug: 'semaglutida' }, protocol: { drug: 'semaglutida', startedAt: ago(90).toISOString() }, log: [{ takenAt: ago(2).toISOString(), mg: 0.5, site: 'abd-e' }] } }, 'glp1_ferro');
    expect(glp?.text).toContain('No período em que você registra uso de caneta GLP-1');
    expect(glp?.questionForDoctor).toContain('com a caneta');
    // GLP-1 iniciado há 20 dias não conta como "≥ 60 dias"
    expect(only({ exams: [exam('e2', ago(20))], items: [item('e2', 'VITAMINA_B12', 270, 'pg/mL')], glp1: { sim: { drug: 'semaglutida' }, protocol: { drug: 'semaglutida', startedAt: ago(20).toISOString() }, log: [{ takenAt: ago(2).toISOString(), mg: 0.5, site: 'abd-e' }] } }, 'glp1_ferro')).toBeNull();
  });
});

describe('health-crossings — regras remédios × exames', () => {
  it('metformina_b12: B12 < 300 → atenção; queda ≥ 20% → atenção; sem dosagem há 12 meses → info', () => {
    const low = only(FIRES.find((x) => x[0] === 'metformina_b12 (baixa)')![1], 'metformina_b12');
    expect(low?.tone).toBe('attention');
    expect(low?.text).toContain('265 pg/mL, abaixo de 300');
    expect(low?.text).toContain('Não mude nada no seu tratamento');
    expect(low?.facts.find((x) => x.label === 'Metformina')?.value).toContain('desde');
    const drop = only({ exams: [exam('e1', ago(100)), exam('e2', ago(20))], items: [item('e1', 'VITAMINA_B12', 420, 'pg/mL'), item('e2', 'VITAMINA_B12', 320, 'pg/mL')], medications: [med('Glifage')] }, 'metformina_b12');
    expect(drop?.tone).toBe('attention');
    expect(drop?.text).toContain('caiu de 420 para 320 pg/mL (-23,8%)');
    const none12 = only(FIRES.find((x) => x[0] === 'metformina_b12 (sem dosagem)')![1], 'metformina_b12');
    expect(none12?.tone).toBe('info');
    expect(none12?.text).toContain('Você ainda não tem B12 registrada nos últimos 12 meses');
    expect(none12?.questionForDoctor).toContain('há mais de um ano');
    // B12 normal e recente com metformina → não dispara
    expect(only({ exams: [exam('e2', ago(20))], items: [item('e2', 'VITAMINA_B12', 450, 'pg/mL')], medications: [med('Glifage', ago(400))] }, 'metformina_b12')).toBeNull();
    // B12 antiga (14 meses) normal → cai no lembrete info
    expect(only({ exams: [exam('e1', ago(430))], items: [item('e1', 'VITAMINA_B12', 450, 'pg/mL')], medications: [med('Glifage', ago(400))] }, 'metformina_b12')?.tone).toBe('info');
    // metformina começada há 30 dias sem B12 → não cobra ainda
    expect(only({ medications: [med('Glifage', ago(30))] }, 'metformina_b12')).toBeNull();
    // sem metformina → nunca
    expect(only({ exams: [exam('e2', ago(20))], items: [item('e2', 'VITAMINA_B12', 200, 'pg/mL')] }, 'metformina_b12')).toBeNull();
    // metformina marcada como "interrompi" não é ativa
    expect(only({ medications: [med('Glifage', ago(400), { endStatus: 'interrompi' })] }, 'metformina_b12')).toBeNull();
  });

  it('estatina_ldl: estatina iniciada entre os dois exames, ≥ 28 dias antes da coleta nova, LDL cai ≥ 20%', () => {
    const base = FIRES.find((x) => x[0] === 'estatina_ldl')![1];
    const c = only(base, 'estatina_ldl');
    expect(c?.tone).toBe('positive');
    expect(c?.text).toContain('compatível com o que se espera do tratamento');
    expect(c?.text).toContain('Os valores se mantêm enquanto o tratamento segue orientado pelo médico');
    expect(c?.text).toContain('Rosuvastatina 20mg (registrado em 19/09/2026; a coleta foi 55 dias depois)');
    expect(c?.facts.find((x) => x.label === 'Estatina')?.value).toBe('Rosuvastatina 20mg · início 19/09/2026');
    // estatina já existia antes do 1º exame → não é "iniciada entre os dois"
    expect(only({ ...base, medications: [med('Rosuvastatina 20mg', ago(150))] }, 'estatina_ldl')).toBeNull();
    // começada 20 dias antes da coleta nova (< 28) → não
    expect(only({ ...base, medications: [med('Rosuvastatina 20mg', ago(40))] }, 'estatina_ldl')).toBeNull();
    // começada depois da coleta nova → não
    expect(only({ ...base, medications: [med('Rosuvastatina 20mg', ago(5))] }, 'estatina_ldl')).toBeNull();
    // LDL caiu só 10% → não
    expect(only({ ...base, items: [item('e1', 'LDL', 160, 'mg/dL'), item('e2', 'LDL', 144, 'mg/dL')] }, 'estatina_ldl')).toBeNull();
    // sem data de início → não
    expect(only({ ...base, medications: [med('Rosuvastatina 20mg', null)] }, 'estatina_ldl')).toBeNull();
  });

  it('levotiroxina_tsh: início < 42 dias antes da coleta do TSH vira aviso de "6 a 8 semanas"', () => {
    const base = FIRES.find((x) => x[0] === 'levotiroxina_tsh')![1];
    const c = only(base, 'levotiroxina_tsh');
    expect(c?.tone).toBe('info');
    expect(c?.text).toContain('20 dias antes desta coleta de TSH');
    expect(c?.text).toContain('6 a 8 semanas para estabilizar');
    expect(c?.text).toContain('Não mude a dose sem orientação do seu médico');
    expect(c?.facts.find((x) => x.label === 'Coleta')?.value).toBe('20 dias depois do início');
    // 50 dias antes → não
    expect(only({ ...base, medications: [med('Euthyrox', ago(60))] }, 'levotiroxina_tsh')).toBeNull();
    // levotiroxina começada DEPOIS da coleta → não
    expect(only({ ...base, medications: [med('Euthyrox', ago(5))] }, 'levotiroxina_tsh')).toBeNull();
    // TSH de 20 meses atrás → não
    expect(only({ exams: [exam('e2', ago(610))], items: [item('e2', 'TSH', 6.2, 'mUI/L')], medications: [med('Euthyrox', ago(630))] }, 'levotiroxina_tsh')).toBeNull();
    // mesmo dia → texto próprio
    expect(only({ ...base, medications: [med('Euthyrox', ago(10))] }, 'levotiroxina_tsh')?.text).toContain('no mesmo dia da coleta');
  });
});

describe('health-crossings — regras de hábitos (sono, diário)', () => {
  const sleepBase = () => [...Array.from({ length: 16 }, (_, i) => sleep(325, ago(i * 2))), ...Array.from({ length: 4 }, (_, i) => sleep(420, ago(i * 2 + 1)))];

  it('sono_pressao: < 6 h em ≥ 14 de 30 dias (≥ 10 noites válidas) + PA média ≥ 130/85 em ≥ 3 aferições', () => {
    const base = FIRES.find((x) => x[0] === 'sono_pressao (pressão)')![1];
    const c = only(base, 'sono_pressao');
    expect(c?.tone).toBe('attention');
    expect(c?.text).toContain('5h44 por noite, com 16 noites abaixo de 6 h (em 20 noites registradas)');
    expect(c?.text).toContain('134/86 mmHg (4 aferições)');
    expect(c?.text).toContain('batem com o seu sono real');
    expect(c?.facts.find((x) => x.label === 'Pressão média em casa (30 dias)')?.value).toBe('134/86 mmHg · 4 aferições');
    // só 2 aferições → não
    expect(only({ measurements: [...sleepBase(), bp(140, 90, ago(1)), bp(138, 88, ago(3))] }, 'sono_pressao')).toBeNull();
    // pressão 125/78 → não
    expect(only({ measurements: [...sleepBase(), ...Array.from({ length: 4 }, (_, i) => bp(125, 78, ago(i * 6)))] }, 'sono_pressao')).toBeNull();
    // 13 noites curtas → não
    expect(only({ measurements: [...sleepBase().slice(0, 13), ...sleepBase().slice(16), ...Array.from({ length: 4 }, (_, i) => bp(135, 86, ago(i * 6)))] }, 'sono_pressao')).toBeNull();
    // noites < 90 min não contam como válidas; 9 válidas → não
    expect(only({ measurements: [...sleepBase().slice(0, 9), ...Array.from({ length: 8 }, (_, i) => sleep(30, ago(i * 3))), ...Array.from({ length: 4 }, (_, i) => bp(135, 86, ago(i * 6)))] }, 'sono_pressao')).toBeNull();
    // glicemia ≥ 100 nos últimos 6 meses serve como alvo (sem pressão)
    const glu = only({ exams: [exam('e2', ago(60))], items: [item('e2', 'GLICEMIA', 104, 'mg/dL')], measurements: sleepBase() }, 'sono_pressao');
    expect(glu?.text).toContain('glicemia de jejum veio em 104 mg/dL');
    // glicemia de 7 meses atrás não serve
    expect(only({ exams: [exam('e2', ago(210))], items: [item('e2', 'GLICEMIA', 104, 'mg/dL')], measurements: sleepBase() }, 'sono_pressao')).toBeNull();
    // HbA1c ≥ 5,7% serve
    expect(only({ exams: [exam('e2', ago(60))], items: [item('e2', 'HEMOGLOBINA_GLICADA', 5.8, '%')], measurements: sleepBase() }, 'sono_pressao')?.tone).toBe('attention');
    // noites fora da janela de 30 dias não contam
    expect(only({ measurements: [...sleepBase().slice(0, 10), ...Array.from({ length: 10 }, (_, i) => sleep(325, ago(35 + i)))] }, 'sono_pressao')).toBeNull();
  });

  it('diario_cansaco: ≥ 4 dias de cansaço em 14 + marcador alterado em exame < 6 meses ("várias causas")', () => {
    const base = FIRES.find((x) => x[0] === 'diario_cansaco')![1];
    const c = only(base, 'diario_cansaco');
    expect(c?.tone).toBe('attention');
    expect(c?.text).toContain('cansaço em 5 dos últimos 14 dias');
    expect(c?.text).toContain('ferritina em 18 ng/mL, abaixo de 30');
    expect(c?.text).toContain('Cansaço pode ter várias causas');
    expect(c?.text).not.toContain('procure atendimento');
    // 3 dias → não
    expect(only({ ...base, dailyLogs: base.dailyLogs!.slice(0, 3) }, 'diario_cansaco')).toBeNull();
    // marcador normal → não
    expect(only({ ...base, items: [item('e2', 'FERRITINA', 80, 'ng/mL')] }, 'diario_cansaco')).toBeNull();
    // exame de 7 meses → não
    expect(only({ ...base, exams: [exam('e2', ago(210))] }, 'diario_cansaco')).toBeNull();
    // TSH fora da faixa, B12 baixa e hemoglobina baixa também contam; falta de ar ativa o aviso de emergência
    const multi = only({ exams: [exam('e2', ago(30))], items: [item('e2', 'TSH', 8.2, 'mUI/L', { refLow: 0.4, refHigh: 4.2, isAbnormal: true }), item('e2', 'VITAMINA_B12', 250, 'pg/mL'), item('e2', 'HEMOGLOBINA', 11.5, 'g/dL', { refLow: 12, refHigh: 16, isAbnormal: true })], dailyLogs: [...base.dailyLogs!, { date: ago(1), symptoms: ['FALTA_AR'] }] }, 'diario_cansaco');
    expect(multi?.text).toContain('vitamina B12 em 250 pg/mL, abaixo de 300, hemoglobina em 11,5 g/dL, abaixo da faixa do laboratório e TSH em 8,2 mUI/L, fora da faixa do laboratório');
    expect(multi?.text).toContain('Se houver falta de ar, dor no peito ou tontura forte, procure atendimento');
    expect(multi?.facts.map((x) => x.label)).toEqual(['Diário', 'Vitamina B12', 'Hemoglobina', 'TSH']);
    // TSH sem faixa do laudo não é julgado
    expect(only({ exams: [exam('e2', ago(30))], items: [item('e2', 'TSH', 8.2, 'mUI/L')], dailyLogs: base.dailyLogs! }, 'diario_cansaco')).toBeNull();
  });
});

describe('health-crossings — bloqueios duros', () => {
  const matching = FIRES.find((x) => x[0] === 'peso_glicemia (positivo)')![1];

  it('menor de 18 anos → nenhum cruzamento (limiar de adulto)', () => {
    expect(evaluateCrossings(buildCrossingFacts({ ...rows(matching), patient: MINOR }, NOW))).toEqual([]);
    // idade desconhecida não é menor confirmado → segue
    expect(evaluateCrossings(buildCrossingFacts({ ...rows(matching), patient: { dateOfBirth: null, clinicalProfile: null } }, NOW)).length).toBe(1);
  });
  it('exame com CPF divergente não entra', () => {
    const mismatch = { identityMatch: { method: 'cpf', cpfMatch: false } };
    expect(only({ ...matching, exams: [exam('e1', ago(120), mismatch), exam('e2', ago(20))] }, 'peso_glicemia')).toBeNull();
  });
  it('exame com mais de 18 meses não entra', () => {
    expect(only({ ...matching, exams: [exam('e1', ago(560)), exam('e2', ago(20))] }, 'peso_glicemia')).toBeNull();
  });
  it('unidades diferentes entre as duas medições não comparam', () => {
    const a1c = { exams: [exam('e1', ago(75)), exam('e2', ago(5))], items: [item('e1', 'HEMOGLOBINA_GLICADA', 6.2, '%'), item('e2', 'HEMOGLOBINA_GLICADA', 39, 'mmol/mol')], measurements: [weight(92.4, ago(74)), weight(88.1, ago(6))] };
    expect(only(a1c, 'peso_glicemia')).toBeNull();
    // glicemia em mmol/L é CONVERTIDA (conversão conhecida) → compara
    const mmol = { exams: [exam('e1', ago(120)), exam('e2', ago(20))], items: [item('e1', 'GLICEMIA', 6.2, 'mmol/L'), item('e2', 'GLICEMIA', 96, 'mg/dL')], measurements: [weight(92.4, ago(118)), weight(88.1, ago(22))] };
    expect(only(mmol, 'peso_glicemia')?.tone).toBe('positive');
  });
  it('valor fora de plausibilidade é descartado', () => {
    expect(only({ ...matching, items: [item('e1', 'GLICEMIA', 5000, 'mg/dL'), item('e2', 'GLICEMIA', 96, 'mg/dL')] }, 'peso_glicemia')).toBeNull();
    expect(only({ ...matching, measurements: [weight(924, ago(118)), weight(881, ago(22))] }, 'peso_glicemia')).toBeNull();
  });
  it('gestante declarada no perfil não vê regra de peso', () => {
    expect(evaluateCrossings(buildCrossingFacts({ ...rows(matching), patient: { ...ADULT, clinicalProfile: 'Gestante de 5 meses' } }, NOW))).toEqual([]);
  });
  it('valor só em valueText é lido (parseNumeric)', () => {
    const c = only({ ...matching, items: [{ ...item('e1', 'GLICEMIA', null, 'mg/dL'), valueText: '112' }, item('e2', 'GLICEMIA', 96, 'mg/dL')] }, 'peso_glicemia');
    expect(c?.tone).toBe('positive');
  });
  it('mesma coleta re-enviada em dias adjacentes vira 1 ponto (não gera par falso)', () => {
    const dup = { exams: [exam('e1', ago(120)), exam('e1b', ago(121)), exam('e2', ago(20))], items: [item('e1', 'GLICEMIA', 112, 'mg/dL'), item('e1b', 'GLICEMIA', 112, 'mg/dL'), item('e2', 'GLICEMIA', 96, 'mg/dL')], measurements: [weight(92.4, ago(118)), weight(88.1, ago(22))] };
    expect(only(dup, 'peso_glicemia')?.period.from).toBe(ago(121).toISOString());
  });
});

describe('health-crossings — ordenação, limite e isolamento', () => {
  it('ordena atenção → positivo → info e respeita o limite', () => {
    const all = FIRES.flatMap(([, r]) => r);
    const merged: RawCrossingRows = {
      patient: ADULT,
      exams: all.flatMap((r) => r.exams ?? []),
      items: all.flatMap((r) => r.items ?? []),
      measurements: all.flatMap((r) => r.measurements ?? []),
      bodyComps: all.flatMap((r) => r.bodyComps ?? []),
      medications: all.flatMap((r) => r.medications ?? []),
      glp1: null,
      dailyLogs: all.flatMap((r) => r.dailyLogs ?? []),
    };
    const out = evaluateCrossings(buildCrossingFacts(merged, NOW));
    expect(out.length).toBeGreaterThanOrEqual(5); // várias regras no mesmo paciente
    const tones = out.map((c) => c.tone);
    const rank = { attention: 0, positive: 1, info: 2 } as const;
    expect(tones).toEqual([...tones].sort((a, b) => rank[a] - rank[b]));
    expect(tones[0]).toBe('attention');
    // limite: corta pela ordem já ordenada (atenção primeiro) — nunca corta a atenção para deixar passar info
    const limited = evaluateCrossings(buildCrossingFacts(merged, NOW), { limit: 3 });
    expect(limited.length).toBe(3);
    expect(limited.map((c) => c.id)).toEqual(out.slice(0, 3).map((c) => c.id));
    expect(new Set(out.map((c) => c.id)).size).toBe(out.length); // sem duplicata
  });
  it('toda regra tem id estável, pergunta para o médico e fonte', () => {
    const all = FIRES.flatMap(([, r]) => r);
    const merged: RawCrossingRows = { patient: ADULT, exams: all.flatMap((r) => r.exams ?? []), items: all.flatMap((r) => r.items ?? []), measurements: all.flatMap((r) => r.measurements ?? []), bodyComps: all.flatMap((r) => r.bodyComps ?? []), medications: all.flatMap((r) => r.medications ?? []), glp1: null, dailyLogs: all.flatMap((r) => r.dailyLogs ?? []) };
    const ids = new Set<string>();
    for (const [, r] of FIRES) for (const c of evaluateCrossings(buildCrossingFacts({ ...rows(), ...r }, NOW))) ids.add(c.id);
    expect(ids.size).toBe(CROSSING_RULES.length); // cada regra dispara em pelo menos um cenário
    for (const [, r] of FIRES) {
      for (const c of evaluateCrossings(buildCrossingFacts({ ...rows(), ...r }, NOW))) {
        expect(c.questionForDoctor.trim().endsWith('?')).toBe(true);
        expect(c.source?.label).toBeTruthy();
        expect(c.period.from <= c.period.to).toBe(true);
        expect(c.facts.length).toBeGreaterThan(0);
        expect(['peso', 'glp1', 'remedio', 'sono', 'diario']).toContain(c.kind);
      }
    }
  });
  it('regra que quebra não derruba as outras', () => {
    const base = facts(FIRES.find((x) => x[0] === 'peso_glicemia (positivo)')![1]);
    const bomb: CrossingFacts = { ...base, series: { ...base.series, TGP: [] }, weights: base.weights };
    Object.defineProperty(bomb.series, 'TGP', { get() { throw new Error('boom'); } });
    expect(evaluateCrossings(bomb).map((c) => c.id)).toEqual(['peso_glicemia']);
  });
});

describe('health-crossings — linguagem segura', () => {
  it('nenhum texto gerado afirma causa, diagnóstico ou dose', () => {
    const unsafe = /causou|causad|porque você|por causa|devido|graças|curou|curad|você tem |você está com|diagnóstic|sugiro|recomendo (tomar|aumentar|reduzir|suspender)|aumente a\s+dose|reduza a\s+dose|suspenda|\b\d+ ?(mg|mcg|ui) de (vitamina|ferro|b12)/i;
    for (const [name, r] of FIRES) {
      for (const c of evaluateCrossings(buildCrossingFacts({ ...rows(), ...r }, NOW))) {
        for (const field of ['title', 'text', 'questionForDoctor'] as const) {
          expect(`${name} ${c.id}.${field}: ${c[field]}`, `${name} / ${c.id} / ${field}`).not.toMatch(unsafe);
        }
      }
    }
  });
  it('os textos carregam a coexistência temporal ("no mesmo período" / "costuma")', () => {
    for (const [name, r] of FIRES) {
      for (const c of evaluateCrossings(buildCrossingFacts({ ...rows(), ...r }, NOW))) {
        if (!['peso_glicemia', 'peso_triglicerides', 'peso_pcr', 'sono_pressao', 'glp1_acido_urico'].includes(c.id)) continue;
        expect(`${name}: ${c.text}`).toMatch(/no mesmo período|costuma|temporariamente|No mesmo período/);
      }
    }
  });
});
