import { describe, it, expect } from 'vitest';
import { DRUGS, PENS, amountAfter, computeDraw, computePen, idealWaterMl, levelSeries, nextSite, stockInfo } from './glp1Calculator';

describe('computeDraw', () => {
  it('pó + água: 60 mg em 3 mL, dose 5 mg = 25 UI, 12 doses', () => {
    const r = computeDraw(60, 3, 5, 100, 'po')!;
    expect(r.concentration).toBe(20);
    expect(r.volumeMl).toBe(0.25);
    expect(r.units).toBe(25);
    expect(r.dosesInVial).toBe(12);
    expect(r.exceedsSyringe).toBe(false);
    expect(r.suggestedSyringe).toBe(30);
  });
  it('ampola pronta 15 mg/0,5 mL, dose 2,5 mg = 8,3 UI com aviso de precisão', () => {
    const r = computeDraw(15, 0.5, 2.5, 30)!;
    expect(r.units).toBe(8.3);
    expect(r.lowPrecision).toBe(true);
    expect(r.exactOnTick).toBe(false);
    expect(r.dosesInVial).toBe(6);
  });
  it('avisa quando a dose não cabe na seringa e sugere a maior', () => {
    const r = computeDraw(15, 1, 9, 50)!; // 0,6 mL = 60 UI
    expect(r.units).toBe(60);
    expect(r.exceedsSyringe).toBe(true);
    expect(r.suggestedSyringe).toBe(100);
  });
  it('seringa de 100 UI lê de 2 em 2', () => {
    expect(computeDraw(60, 3, 5, 100)!.readableUnits).toBe(26); // 25 fica entre dois riscos
    expect(computeDraw(60, 3, 5, 50)!.readableUnits).toBe(25);
  });
  it('entradas inválidas devolvem null', () => {
    expect(computeDraw(0, 1, 5, 100)).toBeNull();
    expect(computeDraw(10, 0, 5, 100)).toBeNull();
  });
});

describe('idealWaterMl', () => {
  it('60 mg com dose de 5 mg → 3 mL (25 UI inteiras)', () => {
    expect(idealWaterMl(60, 5, [1, 2, 3, 5])).toBe(3);
  });
  it('10 mg com dose de 2,5 mg → 1 mL (25 UI)', () => {
    expect(idealWaterMl(10, 2.5, [1, 2, 3, 5])).toBe(1);
  });
  it('nenhum volume na faixa → null', () => {
    expect(idealWaterMl(10, 10, [1, 2, 3, 5])).toBeNull();
  });
});

describe('computePen', () => {
  const pen = (id: string) => PENS.find((p) => p.id === id)!;
  it('Mounjaro 15 mg, dose 5 mg = 20 cliques, 12 doses, vence antes de acabar', () => {
    const r = computePen(pen('mounjaro-15'), 5)!;
    expect(r.clicks).toBe(20);
    expect(r.dosesInPen).toBe(12);
    expect(r.expiresBeforeEnd).toBe(true);
    expect(r.dosesWithinValidity).toBe(5);
  });
  it('Mounjaro 15 mg, dose 10 mg = 40 cliques', () => {
    expect(computePen(pen('mounjaro-15'), 10)!.clicks).toBe(40);
  });
  it('Ozempic 1 mg: 0,25 mg ≈ 19 cliques; 0,5 mg = 37', () => {
    expect(computePen(pen('ozempic-1'), 0.25)!.clicks).toBe(19);
    expect(computePen(pen('ozempic-1'), 0.5)!.clicks).toBe(37);
  });
  it('Wegovy 2,4 mg segue a tabela da comunidade', () => {
    const w = pen('wegovy-2.4');
    expect(computePen(w, 0.25)!.clicks).toBe(8);
    expect(computePen(w, 0.5)!.clicks).toBe(16);
    expect(computePen(w, 1)!.clicks).toBe(31);
    expect(computePen(w, 1.7)!.clicks).toBe(53);
    expect(computePen(w, 2.4)!.clicks).toBe(75);
  });
  it('dose acima da dose cheia é sinalizada', () => {
    expect(computePen(pen('mounjaro-5'), 7.5)!.aboveFullDose).toBe(true);
  });
});

describe('nextSite', () => {
  it('sem registro começa pelo primeiro e segue a ordem', () => {
    expect(nextSite([])).toBe('abd-e');
    expect(nextSite([{ site: 'abd-e', takenAt: '2026-11-01T10:00:00Z' }])).toBe('abd-d');
  });
  it('com todos usados, volta ao mais antigo', () => {
    const ids = ['abd-e', 'abd-d', 'coxa-e', 'coxa-d', 'braco-e', 'braco-d'];
    const log = ids.map((site, i) => ({ site, takenAt: new Date(Date.UTC(2026, 9, 1 + i * 7)).toISOString() }));
    expect(nextSite(log)).toBe('abd-e');
    expect(nextSite([...log, { site: 'abd-e', takenAt: '2026-11-20T10:00:00Z' }])).toBe('abd-d');
  });
});

describe('curva estimada', () => {
  it('pico perto do tmax e metade ~1 meia-vida depois', () => {
    const d = DRUGS.tirzepatida;
    const peak = amountAfter(5, d.tmaxHours, d);
    expect(amountAfter(5, d.tmaxHours - 6, d)).toBeLessThan(peak);
    expect(amountAfter(5, d.tmaxHours + 6, d)).toBeLessThan(peak);
    const later = amountAfter(5, d.tmaxHours + d.halfLifeDays * 24, d);
    expect(later / peak).toBeGreaterThan(0.45);
    expect(later / peak).toBeLessThan(0.56);
  });
  it('doses semanais acumulam', () => {
    const d = DRUGS.semaglutida;
    const week = 7 * 86_400_000;
    const doses = [0, 1, 2, 3].map((i) => ({ at: i * week, mg: 1 }));
    const s = levelSeries(doses, d, 0, 4 * week, 24);
    const firstPeak = Math.max(...s.filter((p) => p.t < week).map((p) => p.mg));
    const lastPeak = Math.max(...s.filter((p) => p.t >= 3 * week).map((p) => p.mg));
    expect(lastPeak).toBeGreaterThan(firstPeak * 1.4);
  });
});

describe('stockInfo', () => {
  it('desconta o que já foi aplicado', () => {
    const s = stockInfo(60, 5, 5, new Date('2026-12-02T12:00:00Z'));
    expect(s.remainingMg).toBe(55);
    expect(s.remainingDoses).toBe(11);
    expect(s.pct).toBe(92);
    expect(s.lastsUntil?.toISOString().slice(0, 10)).toBe('2027-02-10');
  });
});

describe('weightSummary', () => {
  const D = 86_400_000; const start = Date.UTC(2026, 9, 1);
  it('compara o peso do começo com o mais recente', async () => {
    const { weightSummary } = await import('./glp1Calculator');
    const s = weightSummary([{ at: start - 2 * D, kg: 92.4 }, { at: start + 14 * D, kg: 90.1 }, { at: start + 42 * D, kg: 88.2 }], start);
    expect(s.baseline?.kg).toBe(92.4);
    expect(s.latest?.kg).toBe(88.2);
    expect(s.deltaKg).toBe(-4.2);
    expect(s.days).toBe(44);
  });
  it('sem peso perto do início não inventa variação', async () => {
    const { weightSummary } = await import('./glp1Calculator');
    const s = weightSummary([{ at: start - 90 * D, kg: 95 }, { at: start + 30 * D, kg: 90 }], start);
    expect(s.baseline).toBeNull();
    expect(s.deltaKg).toBeNull();
    expect(s.latest?.kg).toBe(90);
  });
  it('uma medida só, lista vazia e valor absurdo', async () => {
    const { weightSummary } = await import('./glp1Calculator');
    expect(weightSummary([{ at: start, kg: 80 }], start).deltaKg).toBeNull();
    expect(weightSummary([], start).latest).toBeNull();
    expect(weightSummary([{ at: start, kg: 800 }], start).latest).toBeNull();
  });
});
