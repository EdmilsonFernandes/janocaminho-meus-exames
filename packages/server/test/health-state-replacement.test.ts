// Regra dos marcadores de REPOSIÇÃO (04/12/26): subida de B12, folato e vitamina D não é lida como
// piora. Função pura — sem DB. Caso real que motivou: Vitamina B12 401 → 1.077 pg/mL (faixa do
// laudo até ~900) aparecia em vermelho como "piorou" no portal do médico e no app do paciente.
import { describe, it, expect } from 'vitest';
import { computeMarkerState, replacementKind, trendDirection, vitaminDToxic } from '../src/analysis/health-state';

const B12 = { refLow: 200, refHigh: 900 };
const D = { refLow: 20, refHigh: 50 }; // ng/mL

const v = (valueNumeric: number, isAbnormal = false) => ({ valueNumeric, isAbnormal });

describe('trendDirection — marcadores de reposição (B12, folato, vitamina D)', () => {
  it('B12 subiu de dentro para acima da faixa: aumentando (nunca piorou) — caso 401 → 1.077 pg/mL', () => {
    expect(trendDirection(v(1077, true), v(401), B12.refLow, B12.refHigh, 'VITAMINA_B12', 'pg/mL')).toBe('aumentando');
  });

  it('B12 subiu de abaixo da faixa (deficiência) para dentro ou acima: melhorou', () => {
    expect(trendDirection(v(350), v(150, true), B12.refLow, B12.refHigh, 'VITAMINA_B12', 'pg/mL')).toBe('melhorou');
    expect(trendDirection(v(1077, true), v(150, true), B12.refLow, B12.refHigh, 'VITAMINA_B12', 'pg/mL')).toBe('melhorou');
  });

  it('B12 já acima da faixa que subiu mais: aumentando (não aprofunda a piora)', () => {
    expect(trendDirection(v(1077, true), v(950, true), B12.refLow, B12.refHigh, 'VITAMINA_B12', 'pg/mL')).toBe('aumentando');
  });

  it('B12 que CAIU continua pela régua comum (perda de reposição é piora)', () => {
    expect(trendDirection(v(150, true), v(401), B12.refLow, B12.refHigh, 'VITAMINA_B12', 'pg/mL')).toBe('piorou');
    expect(trendDirection(v(600), v(1077, true), B12.refLow, B12.refHigh, 'VITAMINA_B12', 'pg/mL')).toBe('melhorou');
  });

  it('folato e vitamina D seguem a mesma regra quando sobem', () => {
    expect(trendDirection(v(25, true), v(8), 3, 17, 'ACIDO_FOLICO', 'ng/mL')).toBe('aumentando'); // dentro → acima
    expect(trendDirection(v(20, true), v(2.5, true), 3, 17, 'FOLATO', 'ng/mL')).toBe('melhorou'); // abaixo → acima
    expect(trendDirection(v(85, true), v(35), D.refLow, D.refHigh, 'VITAMINA_D', 'ng/mL')).toBe('aumentando');
    expect(trendDirection(v(85, true), v(15, true), D.refLow, D.refHigh, 'VITAMINA_D', 'ng/mL')).toBe('melhorou');
  });

  it('vitamina D em faixa de toxicidade (≥ 100 ng/mL ou ≥ 250 nmol/L) continua pela régua comum: pode ser piorou', () => {
    expect(trendDirection(v(120, true), v(35), D.refLow, D.refHigh, 'VITAMINA_D', 'ng/mL')).toBe('piorou');
    expect(trendDirection(v(260, true), v(100), 75, 150, 'VITAMINA_D', 'nmol/L')).toBe('piorou');
    // abaixo do corte de toxicidade na mesma unidade: segue a regra de reposição
    expect(trendDirection(v(180, true), v(100), 75, 150, 'VITAMINA_D', 'nmol/L')).toBe('aumentando');
  });

  it('vitamina D com unidade desconhecida ou outra: não aplica a exceção de toxicidade (não chuta a escala)', () => {
    expect(trendDirection(v(120, true), v(35), D.refLow, D.refHigh, 'VITAMINA_D', null)).toBe('aumentando');
    expect(trendDirection(v(120, true), v(35), D.refLow, D.refHigh, 'VITAMINA_D', 'µg/L')).toBe('aumentando');
  });

  it('sem os parâmetros novos o resultado é o de sempre (B12 subindo era piorou)', () => {
    expect(trendDirection(v(1077, true), v(401), B12.refLow, B12.refHigh)).toBe('piorou');
    expect(trendDirection(v(1077, true), v(150, true), B12.refLow, B12.refHigh)).toBe('piorou'); // distância à faixa aumentou
  });

  it('marcador que não é de reposição não muda: glicose e LDL subindo continuam piorou', () => {
    expect(trendDirection(v(168, true), v(98), 70, 100, 'GLICEMIA', 'mg/dL')).toBe('piorou');
    expect(trendDirection(v(170, true), v(120), 0, 130, 'LDL', 'mg/dL')).toBe('piorou');
  });
});

describe('replacementKind / vitaminDToxic — reconhecimento pelo nome e pela unidade', () => {
  it('reconhece as grafias canônicas (com _, -, parênteses e acento) e nada além delas', () => {
    expect(replacementKind('VITAMINA_B12')).toBe('b12');
    expect(replacementKind('Cianocobalamina')).toBe('b12');
    expect(replacementKind('Vitamina B-12')).toBe('b12');
    expect(replacementKind('VITAMINA_D')).toBe('vitd');
    expect(replacementKind('25-OH-VITAMINA-D')).toBe('vitd');
    expect(replacementKind('25(OH)D')).toBe('vitd');
    expect(replacementKind('VITAMINA_D_25OH')).toBe('vitd');
    expect(replacementKind('ACIDO_FOLICO')).toBe('folate');
    expect(replacementKind('Folato sérico')).toBe('folate');
    // parecidos, mas não são
    expect(replacementKind('VITAMINA_B1')).toBeNull();
    expect(replacementKind('VITAMINA_B6')).toBeNull();
    expect(replacementKind('CALCITRIOL')).toBeNull(); // forma ativa 1,25(OH)₂D: outra régua
    expect(replacementKind('COLESTEROL_TOTAL')).toBeNull();
    expect(replacementKind('')).toBeNull();
    expect(replacementKind(null)).toBeNull();
  });

  it('toxicidade da vitamina D só nas unidades com corte conhecido', () => {
    expect(vitaminDToxic(100, 'ng/mL')).toBe(true);
    expect(vitaminDToxic(99.9, 'ng/mL')).toBe(false);
    expect(vitaminDToxic(250, 'nmol/L')).toBe(true);
    expect(vitaminDToxic(249, 'nmol/L')).toBe(false);
    expect(vitaminDToxic(300, 'ng/dL')).toBe(false);
    expect(vitaminDToxic(300, null)).toBe(false);
  });
});

describe('computeMarkerState — a regra vale dentro do snapshot (flag do laudo intacta)', () => {
  const row = (valueNumeric: number, performedAt: Date, isAbnormal: boolean, flag: string) => ({
    name: 'Vitamina B12', nameCanonical: 'VITAMINA_B12', valueNumeric, valueText: String(valueNumeric), unit: 'pg/mL',
    refLow: 200, refHigh: 900, refText: '200-900', flag, isAbnormal, performedAt,
  });

  it('B12 401 → 1.077: trend aumentando, mas o item continua fora da faixa (HIGH, alterado)', () => {
    const [m] = computeMarkerState([row(1077, new Date('2026-11-13T12:00:00Z'), true, 'HIGH'), row(401, new Date('2026-08-05T12:00:00Z'), false, 'NORMAL')]);
    expect(m.trend).toBe('aumentando');
    expect(m.isAbnormal).toBe(true);
    expect(m.flag).toBe('HIGH');
    expect(m.priority).not.toBe('normal');
  });

  it('B12 150 → 350: melhorou', () => {
    const [m] = computeMarkerState([row(350, new Date('2026-11-13T12:00:00Z'), false, 'NORMAL'), row(150, new Date('2026-08-05T12:00:00Z'), true, 'LOW')]);
    expect(m.trend).toBe('melhorou');
  });

  it('glicose 98 → 168 continua piorou (regra não vaza para outros marcadores)', () => {
    const g = (valueNumeric: number, performedAt: Date, isAbnormal: boolean, flag: string) => ({
      name: 'Glicemia', nameCanonical: 'GLICEMIA', valueNumeric, valueText: String(valueNumeric), unit: 'mg/dL', refLow: 70, refHigh: 100, refText: '70-100', flag, isAbnormal, performedAt,
    });
    const [m] = computeMarkerState([g(168, new Date('2026-11-13T12:00:00Z'), true, 'HIGH'), g(98, new Date('2026-08-05T12:00:00Z'), false, 'NORMAL')]);
    expect(m.trend).toBe('piorou');
  });
});
