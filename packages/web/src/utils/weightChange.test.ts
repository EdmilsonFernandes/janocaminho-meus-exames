import { describe, it, expect } from 'vitest';
import { habitTone, isWeightMetric, weightChange } from './weightChange';

describe('isWeightMetric — o servidor manda avgWeightKg, não "peso"', () => {
  it('reconhece avgWeightKg (bug do SinceExamCard: includes("peso") nunca batia)', () => {
    expect(isWeightMetric('avgWeightKg', 'Peso')).toBe(true);
    expect(isWeightMetric('avgWeightKg')).toBe(true);
  });

  it('reconhece por nome ou label, com ou sem acento', () => {
    expect(isWeightMetric('peso_medio')).toBe(true);
    expect(isWeightMetric('x', 'Peso corporal')).toBe(true);
    expect(isWeightMetric('x', 'IMC')).toBe(true);
    expect(isWeightMetric('avgBmi')).toBe(true);
  });

  it('não confunde pressão, passos e distância com peso', () => {
    for (const m of ['avgSteps', 'avgKm', 'avgSystolic']) expect(isWeightMetric(m, 'Atividade'), m).toBe(false);
    expect(isWeightMetric(null, null)).toBe(false);
    expect(isWeightMetric(undefined)).toBe(false);
  });
});

describe('habitTone — tom da seta do hábito', () => {
  it('peso é NEUTRO nos dois sentidos (subir pode ser ganho de massa; cair pode ser perda indesejada)', () => {
    expect(habitTone('avgWeightKg', 'up', 'Peso')).toBe('neutral');
    expect(habitTone('avgWeightKg', 'down', 'Peso')).toBe('neutral');
  });

  it('atividade e distância: subir = bom; cair = neutro (como já era)', () => {
    expect(habitTone('avgSteps', 'up', 'Atividade')).toBe('good');
    expect(habitTone('avgSteps', 'down', 'Atividade')).toBe('neutral');
    expect(habitTone('avgKm', 'up', 'Distância')).toBe('good');
    expect(habitTone('avgKm', 'down', 'Distância')).toBe('neutral');
  });

  it('pressão: cair = bom; subir = neutro (antes subia em verde)', () => {
    expect(habitTone('avgSystolic', 'down', 'Pressão')).toBe('good');
    expect(habitTone('avgSystolic', 'up', 'Pressão')).toBe('neutral');
  });

  it('estável nunca é bom nem ruim', () => {
    expect(habitTone('avgSteps', 'stable', 'Atividade')).toBe('neutral');
  });
});

describe('weightChange — variação de peso (número formatado; o texto "subiu/caiu" é da tela)', () => {
  it('sobe / desce com a diferença formatada', () => {
    expect(weightChange(80.5, 79.8)).toEqual({ direction: 'up', diffKg: 0.7, diff: '0,7' });
    expect(weightChange('78', '79.2')).toEqual({ direction: 'down', diffKg: 1.2, diff: '1,2' });
  });

  it('sem variação ou sem medida anterior → null', () => {
    expect(weightChange(80, 80)).toBeNull();
    expect(weightChange(80, null)).toBeNull();
    expect(weightChange(null, 80)).toBeNull();
    expect(weightChange('', 80)).toBeNull();
    expect(weightChange('abc', 80)).toBeNull();
  });

  it('arredonda para 2 casas e aceita formatador próprio', () => {
    expect(weightChange(70.123, 70)).toEqual({ direction: 'up', diffKg: 0.12, diff: '0,1' });
    expect(weightChange(70, 69.5, (n) => n.toFixed(2))?.diff).toBe('0.50');
  });
});
