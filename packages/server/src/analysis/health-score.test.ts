/**
 * PLACAR DE SAÚDE HONESTO (frente SCORE, 03/12/26) — regras PURAS de @meus-exames/shared/healthScore
 * + os insumos cardíacos de health-state.ts. A conta do número não muda; o que se testa aqui é a
 * TRAVA do rótulo e as 4 áreas (sem dado nunca penaliza).
 */
import { describe, it, expect } from 'vitest';
import {
  healthScoreMood, baseScoreMood, computePillars, pillarsSummary,
  bmiScore, sleepScore, stepsScore, PILLAR_ORDER,
  type HealthPillar, type PillarsInput, type CardioMarkerInput,
} from '@meus-exames/shared';
import { cardioMarkerInputs, computeMarkerState } from './health-state';
import type { ClinicalIndexResult } from './clinical-indices';

const DAY = 86_400_000;
const NOW = new Date('2026-12-03T12:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const by = (pillars: HealthPillar[], key: HealthPillar['key']) => pillars.find((p) => p.key === key)!;

const marker = (over: Partial<CardioMarkerInput>): CardioMarkerInput => ({
  key: 'LDL', label: 'LDL', value: 110, outOfRange: false, judged: true, at: ago(30), ...over,
});

// ───────────────────────── rótulo com trava ─────────────────────────

describe('healthScoreMood — a trava do rótulo', () => {
  it('19 normais + 1 importante (nota 95): NUNCA rótulo de "ótimo" — diz quantos valores importantes há', () => {
    const m = healthScoreMood(95, { importante: 1, moderada: 0, leve: 0, urgent: 0 });
    expect(m).toEqual({ label: 'Atenção: 1 valor importante fora da faixa', tone: 'warning', locked: true });
    expect(m.label).not.toMatch(/ótima|Excepcional|boa forma/i);
    expect(m.tone).not.toBe('success');
  });

  it('plural correto com mais de um importante; nota baixa com importante também trava', () => {
    expect(healthScoreMood(70, { importante: 3, moderada: 0, leve: 0, urgent: 0 }).label).toBe('Atenção: 3 valores importantes fora da faixa');
    expect(healthScoreMood(35, { importante: 2, moderada: 5, leve: 0, urgent: 0 })).toEqual({ label: 'Atenção: 2 valores importantes fora da faixa', tone: 'warning', locked: true });
  });

  it('só moderada: tom no máximo info ("Bom caminho, com pontos de atenção"), nunca sucesso', () => {
    const m = healthScoreMood(88, { importante: 0, moderada: 2, leve: 0, urgent: 0 });
    expect(m).toEqual({ label: 'Bom caminho, com pontos de atenção', tone: 'info', locked: true });
    expect(['info', 'warning', 'critical']).toContain(m.tone);
  });

  it('só moderada com nota < 60: fica o rótulo cauteloso de sempre (nunca "Bom caminho" para nota baixa)', () => {
    expect(healthScoreMood(50, { importante: 0, moderada: 4, leve: 0, urgent: 0 })).toEqual({ label: 'Pede atenção', tone: 'warning', locked: false });
    expect(healthScoreMood(20, { importante: 0, moderada: 4, leve: 0, urgent: 0 }).label).toBe('Precisa de cuidados');
  });

  it('valor urgente: rótulo de avaliação médica, firme e sem pânico; CRITICO dá o tom critical, ATENCAO só warning', () => {
    expect(healthScoreMood(96, { importante: 1, moderada: 0, leve: 0, urgent: 1 })).toEqual({ label: 'Há um valor que pede avaliação médica', tone: 'warning', locked: true });
    expect(healthScoreMood(96, { importante: 1, moderada: 0, leve: 0, urgent: 1, critical: 1 })).toEqual({ label: 'Há um valor que pede avaliação médica', tone: 'critical', locked: true });
    // urgência vence o resto
    expect(healthScoreMood(96, { importante: 3, moderada: 2, leve: 0, urgent: 1 }).label).toBe('Há um valor que pede avaliação médica');
    expect(healthScoreMood(96, { importante: 1, moderada: 0, leve: 0, urgent: 1 }).label).not.toMatch(/URGENTE|emergência|!!/);
  });

  it('tudo normal (ou só leve): os MESMOS patamares e rótulos do Herói, sem trava', () => {
    expect(healthScoreMood(100, { importante: 0, moderada: 0, leve: 0, urgent: 0 })).toEqual({ label: 'Em ótima forma', tone: 'success', locked: false });
    expect(healthScoreMood(85, { importante: 0, moderada: 0, leve: 3, urgent: 0 }).label).toBe('Em ótima forma');
    expect(healthScoreMood(80, null).label).toBe('Em ótima forma');
    expect(healthScoreMood(79, undefined).label).toBe('Em boa forma');
    expect(healthScoreMood(60).label).toBe('Em boa forma');
    expect(healthScoreMood(45).label).toBe('Pede atenção');
    expect(healthScoreMood(40).label).toBe('Pede atenção');
    expect(healthScoreMood(20).label).toBe('Precisa de cuidados');
  });

  it('nota nula → "sem dados" (nunca "Em ótima forma" por omissão); contagens ausentes/lixo não travam', () => {
    for (const s of [null, undefined, NaN]) {
      expect(healthScoreMood(s, { importante: 5, moderada: 1, leve: 0, urgent: 9 })).toEqual({ label: 'Sem dados por enquanto', tone: 'info', locked: false });
    }
    expect(healthScoreMood(90, { importante: -2, moderada: Number.NaN, leve: 1.7, urgent: 0 }).label).toBe('Em ótima forma');
    expect(baseScoreMood(95)).toEqual(healthScoreMood(95, null));
  });
});

// ───────────────────────── insumos cardíacos (health-state) ─────────────────────────

describe('cardioMarkerInputs — o que entra na área Coração', () => {
  const row = (nameCanonical: string, over: Record<string, unknown>) => ({
    name: nameCanonical, nameCanonical, valueNumeric: 100, valueText: '100', unit: 'mg/dL', refLow: 50, refHigh: 150,
    refText: null, flag: 'NORMAL', isAbnormal: false, performedAt: ago(30), ...over,
  });
  const mkIndices = (over: Partial<ClinicalIndexResult> = {}): ClinicalIndexResult[] => [{
    key: 'non_hdl', name: 'Colesterol não-HDL', value: 140, unit: 'mg/dL', level: 'atencao',
    interpretation: 'x', source: 'y', howTo: 'z', ...over,
  }];

  it('em faixa = laudo sem flag; fora = flag/isAbnormal (borderline "leve" continua em faixa)', () => {
    const ms = computeMarkerState([
      row('LDL', { valueNumeric: 98, refLow: 0, refHigh: 100 }),
      row('HDL', { valueNumeric: 30, refLow: 40, refHigh: 130, flag: 'LOW', isAbnormal: true }),
      row('TRIGLICERIDES', { valueNumeric: 148, refLow: 0, refHigh: 150 }),
    ]);
    const out = cardioMarkerInputs(ms, []);
    const byKey = Object.fromEntries(out.map((m) => [m.key, m]));
    expect(out.map((m) => m.key)).toEqual(['LDL', 'HDL', 'TRIGLICERIDES']);
    expect(byKey.LDL.outOfRange).toBe(false);
    expect(byKey.HDL.outOfRange).toBe(true);
    expect(byKey.TRIGLICERIDES.outOfRange).toBe(false);
    expect(byKey.TRIGLICERIDES.judged).toBe(true);
  });

  it('LDL sem faixa no laudo e sem flag → judged=false (não conta como "em faixa")', () => {
    const ms = computeMarkerState([row('LDL', { valueNumeric: 180, refLow: null, refHigh: null })]);
    const [ldl] = cardioMarkerInputs(ms, []);
    expect(ldl.judged).toBe(false);
    expect(ldl.value).toBe(180);
  });

  it('LDL sem faixa mas marcado HIGH pelo laboratório → julgado e fora', () => {
    const ms = computeMarkerState([row('LDL', { valueNumeric: 180, refLow: null, refHigh: null, flag: 'HIGH', isAbnormal: true })]);
    expect(cardioMarkerInputs(ms, [])[0]).toMatchObject({ judged: true, outOfRange: true });
  });

  it('PCR: regra própria ≤ 10 mg/L (mg/dL vira ×10); aceita os alias do ultrasensível', () => {
    const ms = computeMarkerState([
      row('PCR - PROTEINA C REATIVA', { valueNumeric: 8, unit: 'mg/L', refLow: 0, refHigh: 5, flag: 'HIGH', isAbnormal: true }),
    ]);
    expect(cardioMarkerInputs(ms, []).find((m) => m.key === 'PCR')).toMatchObject({ value: 8, outOfRange: false, judged: true });
    const ms2 = computeMarkerState([row('PCR', { valueNumeric: 1.5, unit: 'mg/dL', refLow: 0, refHigh: 1 })]);
    expect(cardioMarkerInputs(ms2, []).find((m) => m.key === 'PCR')).toMatchObject({ value: 15, outOfRange: true });
  });

  it('não-HDL entra pelos índices calculados (fora quando não é "bom"); marcador velho não entra', () => {
    const ms = computeMarkerState([
      row('COLESTEROL_TOTAL', { valueNumeric: 220 }), row('HDL', { valueNumeric: 45 }),
      row('LDL', { valueNumeric: 130, performedAt: ago(400) }),
    ]);
    const out = cardioMarkerInputs(ms, mkIndices());
    expect(out.find((m) => m.key === 'non_hdl')).toMatchObject({ value: 140, outOfRange: true, judged: true, at: ago(30) });
    expect(out.some((m) => m.key === 'LDL')).toBe(false);
    expect(cardioMarkerInputs(ms, []).some((m) => m.key === 'non_hdl')).toBe(false);
  });
});

// ───────────────────────── 4 áreas ─────────────────────────

describe('computePillars — sem dado nunca penaliza', () => {
  it('sem nenhum dado: as 4 áreas na ordem, todas no_data, nota nula; "Calculado com 0 de 4 áreas"', () => {
    const p = computePillars({ now: NOW });
    expect(p.map((x) => x.key)).toEqual(PILLAR_ORDER);
    expect(p.map((x) => x.label)).toEqual(['Exames', 'Coração', 'Corpo', 'Rotina']);
    for (const x of p) {
      expect(x.status).toBe('no_data');
      expect(x.score).toBeNull();
      expect(x.date).toBeNull();
      expect(x.detail.length).toBeGreaterThan(10);
    }
    expect(pillarsSummary(p)).toBe('Calculado com 0 de 4 áreas');
  });

  it('Exames = a própria nota (quando existe), com a data do último exame', () => {
    const p = computePillars({ now: NOW, exams: { score: 95, latestAt: ago(40) } });
    expect(by(p, 'exams')).toMatchObject({ status: 'ready', score: 95, date: '2026-10-24' });
    expect(by(p, 'exams').detail).toContain('95 de cada 100');
    expect(by(computePillars({ now: NOW, exams: { score: null } }), 'exams').status).toBe('no_data');
  });
});

describe('computePillars — Coração', () => {
  const heart = (over: Partial<PillarsInput['heart']> = {}): PillarsInput => ({ now: NOW, heart: { markers: [], bloodPressure: [], ...over } });
  const bp = (systolic: number, diastolic: number, daysAgo: number) => ({ systolic, diastolic, at: ago(daysAgo) });

  it('sem marcador e sem pressão → no_data; só 1 dado → partial com a nota desse dado', () => {
    expect(by(computePillars(heart()), 'heart').status).toBe('no_data');
    const one = by(computePillars(heart({ markers: [marker({})] })), 'heart');
    expect(one).toMatchObject({ status: 'partial', score: 100 });
    expect(one.detail).toContain('Só 1 dado');
    expect(by(computePillars(heart({ markers: [marker({ key: 'HEMOGLOBINA_GLICADA', label: 'HbA1c', outOfRange: true })] })), 'heart')).toMatchObject({ status: 'partial', score: 0 });
  });

  it('% em faixa entre os presentes: 2 em faixa + 1 fora = 67; nomeia quem puxa para baixo', () => {
    const p = by(computePillars(heart({ markers: [marker({}), marker({ key: 'HDL', label: 'HDL' }), marker({ key: 'HbA1c', label: 'HbA1c', outOfRange: true })] })), 'heart');
    expect(p).toMatchObject({ status: 'ready', score: 67 });
    expect(p.detail).toContain('2 de 3 em faixa');
    expect(p.detail).toContain('Fora da faixa: HbA1c');
  });

  it('marcador sem faixa no laudo não entra na conta (e é dito); só ele → partial sem nota', () => {
    const p = by(computePillars(heart({ markers: [marker({}), marker({ key: 'LDL2', label: 'LDL sem ref', judged: false })] })), 'heart');
    expect(p).toMatchObject({ status: 'partial', score: 100 });
    expect(p.detail).toContain('LDL sem ref sem faixa no laudo');
    const only = by(computePillars(heart({ markers: [marker({ judged: false })] })), 'heart');
    expect(only).toMatchObject({ status: 'partial', score: null });
  });

  it('pressão domiciliar: média das últimas ≥ 3 medidas; ≥ 130/85 conta fora da meta', () => {
    const ok = by(computePillars(heart({ markers: [marker({})], bloodPressure: [bp(120, 78, 1), bp(125, 80, 3), bp(128, 84, 6)] })), 'heart');
    expect(ok).toMatchObject({ status: 'ready', score: 100 });
    expect(ok.detail).toContain('Pressão média em casa 124×81 mmHg (3 medidas');
    const high = by(computePillars(heart({ markers: [marker({})], bloodPressure: [bp(135, 86, 1), bp(140, 88, 3), bp(138, 90, 6)] })), 'heart');
    expect(high).toMatchObject({ status: 'ready', score: 50 });
    // só a diastólica na meta errada também conta
    const dia = by(computePillars(heart({ markers: [marker({})], bloodPressure: [bp(120, 85, 1), bp(121, 86, 3), bp(119, 84, 6)] })), 'heart');
    expect(dia.score).toBe(50);
  });

  it('pressão com menos de 3 medidas não conta; medida de mais de 6 meses não conta; 1 leitura por dia (a mais recente)', () => {
    const few = by(computePillars(heart({ markers: [marker({})], bloodPressure: [bp(150, 95, 1), bp(150, 95, 2)] })), 'heart');
    expect(few).toMatchObject({ status: 'partial', score: 100 });
    expect(few.detail).toContain('só 2 medidas');
    const old = by(computePillars(heart({ markers: [marker({})], bloodPressure: [bp(150, 95, 200), bp(150, 95, 190), bp(150, 95, 1)] })), 'heart');
    expect(old).toMatchObject({ status: 'partial', score: 100 });
    const laterSameDay = new Date(ago(2).getTime() + 6 * 3600_000);
    const dup = by(computePillars(heart({ markers: [marker({})], bloodPressure: [bp(150, 95, 2), { systolic: 120, diastolic: 75, at: laterSameDay }, bp(120, 75, 4), bp(120, 75, 6)] })), 'heart');
    expect(dup).toMatchObject({ status: 'ready', score: 100 }); // o 150×95 da manhã caiu pela leitura mais recente do mesmo dia
    const none = by(computePillars(heart({ bloodPressure: [bp(150, 95, 1), bp(150, 95, 3), bp(150, 95, 5)] })), 'heart');
    expect(none).toMatchObject({ status: 'partial', score: 0, date: '2026-12-02' });
  });

  it('marcador cardíaco de mais de 12 meses não entra; data da área = o dado mais recente', () => {
    const p = by(computePillars(heart({ markers: [marker({ at: ago(400) }), marker({ key: 'HDL', label: 'HDL', at: ago(100) })] })), 'heart');
    expect(p).toMatchObject({ status: 'partial', score: 100, date: '2026-08-25' });
  });
});

describe('computePillars — Corpo', () => {
  const body = (over: Partial<NonNullable<PillarsInput['body']>> = {}): PillarsInput => ({ now: NOW, body: { ageYears: 40, heightCm: 175, weight: null, ...over } });
  const w = (kg: number, daysAgo = 10) => ({ value: kg, at: ago(daysAgo) });

  it('sem peso → no_data; sem altura → no_data e diz o que falta; peso de mais de 1 ano → no_data', () => {
    expect(by(computePillars(body()), 'body').status).toBe('no_data');
    expect(by(computePillars(body({ weight: w(80), heightCm: null })), 'body').detail).toContain('Falta a altura');
    expect(by(computePillars(body({ weight: w(80, 400) })), 'body').status).toBe('no_data');
    expect(by(computePillars({ now: NOW }), 'body').status).toBe('no_data');
  });

  it('IMC 18,5–24,9 → 100; 25–29,9 → 70; ≥ 30 → 40; < 18,5 → 60', () => {
    expect(bmiScore(23.2)).toBe(100);
    expect(bmiScore(18.5)).toBe(100);
    expect(bmiScore(24.9)).toBe(100);
    expect(bmiScore(25)).toBe(70);
    expect(bmiScore(29.9)).toBe(70);
    expect(bmiScore(30)).toBe(40);
    expect(bmiScore(18.4)).toBe(60);
    const p = computePillars(body({ weight: w(71) })); // 71 / 1,75² = 23,2
    expect(by(p, 'body')).toMatchObject({ status: 'ready', score: 100, date: '2026-11-23' });
    expect(by(p, 'body').detail).toContain('IMC 23,2 — dentro da faixa 18,5–24,9');
    expect(by(computePillars(body({ weight: w(80) })), 'body').score).toBe(70); // 26,1
    expect(by(computePillars(body({ weight: w(95) })), 'body').score).toBe(40); // 31,0
    expect(by(computePillars(body({ weight: w(55) })), 'body').score).toBe(60); // 18,0
  });

  it('menor de 18 anos → no_data (curva de crescimento é outra conta), mesmo com peso', () => {
    const p = by(computePillars(body({ ageYears: 12, weight: w(50) })), 'body');
    expect(p).toMatchObject({ status: 'no_data', score: null, date: '2026-11-23' });
    expect(p.detail).toContain('Menor de 18 anos');
  });

  it('bioimpedância recente com gordura em faixa: IMC não dá nota (parcial) e explica por quê', () => {
    const p = by(computePillars(body({ weight: w(95), bodyFat: { pct: 18, inRange: true, at: ago(60), rangeOwner: 'faixa do aparelho' } })), 'body');
    expect(p).toEqual({ key: 'body', label: 'Corpo', score: null, status: 'partial', date: '2026-10-04', detail: 'Gordura corporal 18% em faixa (faixa do aparelho) — o IMC não distingue músculo de gordura.' });
  });

  it('bioimpedância com gordura em faixa e IMC na faixa: pronto, 100; gordura fora da faixa com IMC na faixa: parcial (IMC sozinho não mostra)', () => {
    const ok = by(computePillars(body({ weight: w(71), bodyFat: { pct: 20, inRange: true, at: ago(60), rangeOwner: 'faixa do aparelho' } })), 'body');
    expect(ok).toMatchObject({ status: 'ready', score: 100 });
    expect(ok.detail).toContain('Gordura corporal 20% em faixa');
    const hidden = by(computePillars(body({ weight: w(71), bodyFat: { pct: 34, inRange: false, at: ago(60), rangeOwner: 'referência por sexo e idade' } })), 'body');
    expect(hidden).toMatchObject({ status: 'partial', score: null });
    expect(hidden.detail).toContain('o IMC sozinho não mostra isso');
  });

  it('bioimpedância de mais de 180 dias não julga o corpo de hoje (IMC manda, e avisa)', () => {
    const p = by(computePillars(body({ weight: w(95), bodyFat: { pct: 18, inRange: true, at: ago(200), rangeOwner: 'faixa do aparelho' } })), 'body');
    expect(p).toMatchObject({ status: 'ready', score: 40 }); // IMC 31,0 manda sozinho
    expect(p.detail).toContain('Bioimpedância com mais de 6 meses não entrou');
  });
});

describe('computePillars — Rotina', () => {
  const routine = (over: Partial<NonNullable<PillarsInput['routine']>> = {}): PillarsInput => ({ now: NOW, routine: { sleepMinutes: [], steps: [], ...over } });
  const series = (value: number, days: number, startAgo = 1) => Array.from({ length: days }, (_, i) => ({ value, at: ago(startAgo + i) }));
  const H = (h: number) => h * 60;

  it('sem sono e sem passos → no_data (não conta contra)', () => {
    const p = by(computePillars(routine()), 'routine');
    expect(p).toMatchObject({ status: 'no_data', score: null });
    expect(p.detail).toContain('não conta contra');
  });

  it('faixas: sono 7–9 h → 100, 6–7 ou 9–10 h → 70, < 6 h → 40; passos ≥ 6.000 → 100, 3.000–6.000 → 70, < 3.000 → 40', () => {
    expect(sleepScore(7)).toBe(100); expect(sleepScore(8.5)).toBe(100); expect(sleepScore(9)).toBe(100);
    expect(sleepScore(6.5)).toBe(70); expect(sleepScore(9.5)).toBe(70); expect(sleepScore(5)).toBe(40);
    expect(stepsScore(6000)).toBe(100); expect(stepsScore(5999)).toBe(70); expect(stepsScore(3000)).toBe(70); expect(stepsScore(2999)).toBe(40);
    const both = by(computePillars(routine({ sleepMinutes: series(H(7.5), 20), steps: series(4000, 20) })), 'routine');
    expect(both).toMatchObject({ status: 'ready', score: 85 }); // (100 + 70) / 2
    expect(both.detail).toContain('Sono médio de 7h30 em 20 noites');
    expect(both.detail).toContain('4.000 passos por dia em 20 dias');
    expect(by(computePillars(routine({ sleepMinutes: series(H(5.5), 20), steps: series(2000, 20) })), 'routine').score).toBe(40);
  });

  it('um dado só → partial com a nota dele; menos de 14 dias na janela de 30 → aquele dado não conta', () => {
    const sleepOnly = by(computePillars(routine({ sleepMinutes: series(H(8), 14) })), 'routine');
    expect(sleepOnly).toMatchObject({ status: 'partial', score: 100, date: '2026-12-02' });
    expect(sleepOnly.detail).toContain('Só sono até agora');
    const few = by(computePillars(routine({ sleepMinutes: series(H(8), 13), steps: series(9000, 13) })), 'routine');
    expect(few.status).toBe('no_data');
    const mixed = by(computePillars(routine({ sleepMinutes: series(H(8), 20), steps: series(9000, 5) })), 'routine');
    expect(mixed).toMatchObject({ status: 'partial', score: 100 });
    expect(mixed.detail).toContain('Passos sem dias suficientes');
  });

  it('média dos dias com dado (1 leitura por dia, a mais recente); dado de mais de 30 dias e cochilo de 20 min não entram', () => {
    const days = Array.from({ length: 16 }, (_, i) => ({ value: H(8), at: ago(1 + i) }));
    // No dia 5 havia 8h; uma leitura MAIS TARDE no mesmo dia diz 2h → é ela que vale (15×8h + 2h)/16 = 7h37,5
    const laterSameDay = new Date(ago(5).getTime() + 2 * 3600_000);
    const p = by(computePillars(routine({ sleepMinutes: [...days, { value: H(3), at: ago(2) }, { value: 20, at: ago(3) }, { value: H(9), at: ago(45) }, { value: H(2), at: laterSameDay }] })), 'routine');
    expect(p).toMatchObject({ status: 'partial', score: 100 });
    expect(p.detail).toContain('Sono médio de 7h38 em 16 noites');
    const stepsLater = new Date(ago(2).getTime() + 3 * 3600_000);
    const steps = by(computePillars(routine({ steps: [{ value: 10000, at: ago(2) }, { value: 2000, at: stepsLater }, ...Array.from({ length: 14 }, (_, i) => ({ value: 10000, at: ago(3 + i) }))] })), 'routine');
    expect(steps).toMatchObject({ status: 'partial', score: 100 });
    expect(steps.detail).toContain('9.467 passos por dia em 15 dias'); // (14 × 10.000 + 2.000) / 15
  });
});

describe('pillarsSummary — "Calculado com N de 4 áreas"', () => {
  it('contam as áreas com algum dado (prontas e parciais); sem dado não conta', () => {
    const p = computePillars({ now: NOW, exams: { score: 90 }, heart: { markers: [marker({})] } });
    expect(p.map((x) => x.status)).toEqual(['ready', 'partial', 'no_data', 'no_data']);
    expect(pillarsSummary(p)).toBe('Calculado com 2 de 4 áreas');
    expect(pillarsSummary(computePillars({ now: NOW }))).toBe('Calculado com 0 de 4 áreas');
    expect(pillarsSummary([])).toBe('Calculado com 0 de 4 áreas');
  });

  it('saída sobrevive a JSON (datas como texto) e nunca traz NaN/undefined', () => {
    const round = JSON.parse(JSON.stringify(computePillars({ now: NOW, exams: { score: 90, latestAt: ago(3) }, heart: { markers: [marker({})], bloodPressure: [{ systolic: 120, diastolic: 80, at: ago(1) }] }, body: { ageYears: 40, heightCm: 175, weight: { value: 80, at: ago(2) } }, routine: { steps: Array.from({ length: 15 }, (_, i) => ({ value: 5000, at: ago(1 + i) })) } })));
    expect(round).toHaveLength(4);
    for (const x of round) {
      expect(typeof x.detail).toBe('string');
      expect(x.detail).not.toMatch(/NaN|undefined|null/);
      expect(x.score === null || (typeof x.score === 'number' && x.score >= 0 && x.score <= 100)).toBe(true);
      expect(x.date === null || /^\d{4}-\d{2}-\d{2}$/.test(x.date)).toBe(true);
    }
    expect(pillarsSummary(round)).toBe('Calculado com 4 de 4 áreas');
  });
});
