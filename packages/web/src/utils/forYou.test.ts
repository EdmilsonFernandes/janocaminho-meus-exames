import { describe, it, expect } from 'vitest';
import { FOR_YOU_MAX_WITH_URGENCY, FOR_YOU_SNOOZE_MS, pickForYou, type ForYouContext } from './forYou';
import type { ServerForYouItem } from './homePrefs';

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

/** Itens como o servidor os manda (GET /api/preferences/home → forYou): já ordenados, urgente primeiro. */
const srv = (key: string, route: string, title: string, urgency: 'high' | 'normal' = 'normal', extra: Partial<ServerForYouItem> = {}): ServerForYouItem =>
  ({ key, route, title, reason: 'motivo', urgency, ...extra });
const retest = srv('retest', '/exams/create', 'Hora de repetir o exame', 'high', { badge: 'venceu há 3 dias' });
const meds = srv('medicamentos', '/medicamentos', 'Remédios', 'normal', { badge: '2 em uso' });
const familia = srv('familia', '/familia', 'Família', 'normal', { badge: '3 perfis' });
const diario = srv('diario', '/diario', 'Diário de saúde');
const canetas = srv('canetas-doses', '/canetas-doses', 'Canetas e doses');
const alterados = srv('alterados', '/alterados', 'O que está alterado', 'high');
const radar = srv('radar-hormonal', '/radar-hormonal', 'Radar hormonal');
const perguntas = srv('perguntas', '/perguntas', 'Perguntas para o médico');
const id = (c: { id: string }) => c.id;

describe('pickForYou — itens do servidor cruzados com os do app (plano de evolução, 03/12/26)', () => {
  it('sem sinal no app, os do servidor entram sozinhos, na ordem do servidor (urgente abre a 3ª vaga), com motivo e selo no texto', () => {
    const c = pickForYou(base, {}, NOW, [retest, meds, familia, diario]);
    expect(c.map(id)).toEqual(['srv:retest', 'srv:medicamentos', 'srv:familia']);
    expect(c[0]).toMatchObject({ to: '/exams/create', title: 'Hora de repetir o exame', text: 'motivo · venceu há 3 dias', fromServer: { key: 'retest', urgency: 'high' } });
    expect(c[1].text).toBe('motivo · 2 em uso');
    expect(c[0].tone).not.toBe(c[1].tone);
    expect(c[1].tone).not.toBe(c[2].tone);
  });

  it('teto: 2 sem urgência, mesmo com mais itens do servidor; quem não tem exame também recebe os do servidor', () => {
    expect(pickForYou(base, {}, NOW, [meds, familia, diario])).toHaveLength(2);
    expect(pickForYou(base, {}, NOW, [retest, meds, familia, diario])).toHaveLength(FOR_YOU_MAX_WITH_URGENCY);
    expect(pickForYou({ ...base, hasExams: false }, {}, NOW, [meds, familia, diario]).map(id)).toEqual(['srv:medicamentos', 'srv:familia']);
  });

  it('os cartões do app vêm primeiro (2 vagas); item do servidor que repete o assunto não entra (caneta, radar, perguntas, rota igual)', () => {
    const ctx = { ...base, treatment, hormone: true, abnormal: 2 };
    const c = pickForYou(ctx, {}, NOW, [retest, canetas, alterados, radar, perguntas, meds]);
    expect(c.map(id)).toEqual(['caneta-dose', 'caneta-peso', 'srv:retest']); // urgente ganha a 3ª vaga
    // sem urgência no servidor: só os 2 do app, mesmo tendo item do servidor livre
    expect(pickForYou(ctx, {}, NOW, [canetas, radar, perguntas, familia]).map(id)).toEqual(['caneta-dose', 'caneta-peso']);
  });

  it('com 1 cartão do app, o servidor completa a 2ª vaga (e a 3ª se for urgente)', () => {
    const ctx = { ...base, hormone: true };
    expect(pickForYou(ctx, {}, NOW, [meds, familia]).map(id)).toEqual(['radar', 'srv:medicamentos']);
    expect(pickForYou(ctx, {}, NOW, [retest, meds]).map(id)).toEqual(['radar', 'srv:retest', 'srv:medicamentos']);
  });

  it('item do servidor dispensado neste aparelho (srv:<chave>) não entra e dá lugar ao próximo', () => {
    expect(pickForYou(base, { 'srv:perguntas': NOW - 1000 }, NOW, [perguntas, familia]).map(id)).toEqual(['srv:familia']);
    expect(pickForYou(base, { 'srv:perguntas': NOW - FOR_YOU_SNOOZE_MS - 1 }, NOW, [perguntas, familia]).map(id)).toEqual(['srv:perguntas', 'srv:familia']);
  });

  it('"alterados" do servidor cede vez à alimentação/perguntas do app e não abre a 3ª vaga', () => {
    expect(pickForYou({ ...base, abnormal: 1 }, {}, NOW, [alterados, familia]).map(id)).toEqual(['alimentacao', 'perguntas']);
  });

  it('o fallback (Tendências) só aparece quando não há nada do servidor nem do app', () => {
    expect(pickForYou(base, {}, NOW, [meds]).map(id)).toEqual(['srv:medicamentos']);
    expect(pickForYou(base, {}, NOW, [srv('tendencias', '/tendencias', 'Tendências', 'normal', { badge: '12 aberturas' })]).map(id)).toEqual(['srv:tendencias']);
    expect(pickForYou(base, {}, NOW, []).map(id)).toEqual(['tendencias']);
  });

  it('chave repetida no servidor entra uma vez; lista ausente = comportamento da main', () => {
    expect(pickForYou(base, {}, NOW, [meds, meds, familia]).map(id)).toEqual(['srv:medicamentos', 'srv:familia']);
    expect(pickForYou(base, {}, NOW)[0].fromServer).toBeUndefined();
  });

  it('o texto nunca manda repetir exame: o título do reteste é o do servidor, o motivo é o que o servidor mandou', () => {
    const c = pickForYou(base, {}, NOW, [retest])[0];
    expect(c.title).toBe('Hora de repetir o exame');
    expect(c.text).not.toMatch(/voce deve|precisa repetir|tome|aplique/i);
  });
});
