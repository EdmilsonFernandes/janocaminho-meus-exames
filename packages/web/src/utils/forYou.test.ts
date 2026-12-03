import { describe, it, expect } from 'vitest';
import { FOR_YOU_SNOOZE_MS, pickForYou, type ForYouContext } from './forYou';

const base: ForYouContext = { abnormal: 0, hormone: false, hasExams: true };
const treatment = { drugName: 'Tirzepatida', doseMg: 5, howTo: '25 UI (0,25 mL) na seringa', daysToNext: 3, dosesLeft: 7, dosesTotal: 12 };
const NOW = Date.parse('2026-12-03T12:00:00Z');

describe('pickForYou', () => {
  it('quem usa caneta vê a dose e o peso, nessa ordem', () => {
    const c = pickForYou({ ...base, treatment, weight: { deltaKg: -4.2, fromKg: 92.4, toKg: 88.2, days: 45, hasAny: true }, abnormal: 3 }, {}, NOW);
    expect(c.map((x) => x.id)).toEqual(['caneta-dose', 'caneta-peso']);
    expect(c[0].title).toBe('Próxima dose em 3 dias');
    expect(c[0].text).toContain('restam 7 de 12 doses');
    expect(c[0].stock).toEqual({ left: 7, total: 12 });
    expect(c[1].title).toBe('−4,2 kg desde o começo');
    expect(c[0].tone).not.toBe(c[1].tone);
  });
  it('dia da dose, atraso e amanhã têm títulos próprios', () => {
    const t = (d: number) => pickForYou({ ...base, treatment: { ...treatment, daysToNext: d } }, {}, NOW)[0].title;
    expect(t(0)).toBe('Hoje é dia de aplicar');
    expect(t(1)).toBe('Próxima dose amanhã');
    expect(t(-2)).toBe('Dose atrasada há 2 dias');
  });
  it('sem peso registrado convida a registrar, sem inventar variação', () => {
    const c = pickForYou({ ...base, treatment, weight: { deltaKg: null, hasAny: false } }, {}, NOW);
    expect(c[1].title).toBe('Acompanhe o seu peso');
  });
  it('exame alterado sem tratamento: alimentação e perguntas', () => {
    const c = pickForYou({ ...base, abnormal: 1 }, {}, NOW);
    expect(c.map((x) => x.id)).toEqual(['alimentacao', 'perguntas']);
    expect(c[0].text).toContain('1 resultado está fora da faixa');
  });
  it('nunca mais de dois cartões', () => {
    expect(pickForYou({ ...base, treatment, abnormal: 5, hormone: true }, {}, NOW)).toHaveLength(2);
  });
  it('cartão dispensado some por 30 dias e dá lugar ao próximo', () => {
    const ctx = { ...base, treatment, abnormal: 2 };
    const c = pickForYou(ctx, { 'caneta-dose': NOW - 1000 }, NOW);
    expect(c.map((x) => x.id)).toEqual(['caneta-peso', 'alimentacao']);
    expect(pickForYou(ctx, { 'caneta-dose': NOW - FOR_YOU_SNOOZE_MS - 1 }, NOW)[0].id).toBe('caneta-dose');
  });
  it('sem pista: Tendências para quem tem exame; nada para quem não tem', () => {
    expect(pickForYou(base, {}, NOW).map((x) => x.id)).toEqual(['tendencias']);
    expect(pickForYou({ ...base, hasExams: false }, {}, NOW)).toEqual([]);
    expect(pickForYou(base, { tendencias: NOW - 10 }, NOW)).toEqual([]);
  });
  it('hormônio nos remédios traz o Radar', () => {
    expect(pickForYou({ ...base, hormone: true }, {}, NOW)[0].id).toBe('radar');
  });
});
