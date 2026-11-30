import { describe, expect, it } from 'vitest';
import { buildChartData, groupByDay, isElevated, type ScreeningRow } from './mental-history';

const row = (id: string, type: 'phq9' | 'gad7', total: number, createdAt: string, key: any = 'leve'): ScreeningRow =>
  ({ id, type, total, createdAt, severity: { key, label: key } });

// Fora de ordem de propósito (o bug: "02/11" antes de "28/09").
const HIST = [
  row('a', 'phq9', 7, '2026-11-17T12:00:00Z'),
  row('b', 'gad7', 13, '2026-11-17T12:05:00Z', 'moderada'),
  row('c', 'phq9', 4, '2026-09-28T10:00:00Z', 'minima'),
  row('d', 'gad7', 9, '2026-10-05T10:00:00Z'),
  row('e', 'phq9', 6, '2026-11-02T10:00:00Z'),
  row('f', 'phq9', 5, '2026-11-02T08:00:00Z'),
];

describe('mental-history', () => {
  it('gráfico em ordem cronológica, um ponto por dia (mais recente do dia vence)', () => {
    const d = buildChartData(HIST);
    expect(d.map((p) => p.date)).toEqual(['28/09', '05/10', '02/11', '17/11']);
    expect(d[2].phq9).toBe(6);
    expect(d[3]).toMatchObject({ phq9: 7, gad7: 13 });
  });

  it('histórico agrupado por data, mais recente primeiro', () => {
    const g = groupByDay(HIST);
    expect(g.map((x) => x.date)).toEqual(['17/11', '02/11', '05/10', '28/09']);
    expect(g[0].phq9?.total).toBe(7);
    expect(g[0].gad7?.total).toBe(13);
    expect(g[2].phq9).toBeNull();
  });

  it('faixa elevada = moderada ou acima', () => {
    expect(isElevated('moderada')).toBe(true);
    expect(isElevated('grave')).toBe(true);
    expect(isElevated('leve')).toBe(false);
    expect(isElevated(null)).toBe(false);
  });
});
