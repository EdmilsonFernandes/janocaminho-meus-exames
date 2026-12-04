import { describe, it, expect } from 'vitest';
import { hasNewExam, hasNewOrderResult, pickToday, queueWeight, type QueuePatient, type SeenMap } from './doctorToday';

const NOW = Date.parse('2026-12-03T12:00:00Z');
const D = 86_400_000;
const iso = (daysAgo: number) => new Date(NOW - daysAgo * D).toISOString();
const pt = (id: string, over: Partial<QueuePatient> = {}): QueuePatient => ({ patient: { id, fullName: `Paciente ${id}` }, lastExamAt: iso(60), examsCount: 3, openQuestions: 0, ...over });

describe('hasNewExam', () => {
  it('exame depois da última abertura é novo; antes, não', () => {
    const seen: SeenMap = { a: iso(5) };
    expect(hasNewExam(pt('a', { lastExamAt: iso(2) }), seen, NOW)).toBe(true);
    expect(hasNewExam(pt('a', { lastExamAt: iso(9) }), seen, NOW)).toBe(false);
  });
  it('sem "visto em": só exame das últimas 2 semanas conta como novo', () => {
    expect(hasNewExam(pt('a', { lastExamAt: iso(3) }), {}, NOW)).toBe(true);
    expect(hasNewExam(pt('a', { lastExamAt: iso(40) }), {}, NOW)).toBe(false);
    expect(hasNewExam(pt('a', { lastExamAt: null }), {}, NOW)).toBe(false);
  });
});

describe('resultado de pedido do médico', () => {
  const withOrder = (daysAgo: number, over: Partial<NonNullable<QueuePatient['orderResult']>> = {}) => pt('a', { lastExamAt: iso(daysAgo), orderResult: { done: 5, total: 7, abnormal: 2, lastResultAt: iso(daysAgo), ...over } });
  it('é novidade quando chegou depois da última abertura (ou nas últimas 2 semanas, sem "visto em")', () => {
    expect(hasNewOrderResult(withOrder(2), { a: iso(5) }, NOW)).toBe(true);
    expect(hasNewOrderResult(withOrder(9), { a: iso(5) }, NOW)).toBe(false);
    expect(hasNewOrderResult(withOrder(3), {}, NOW)).toBe(true);
    expect(hasNewOrderResult(withOrder(40), {}, NOW)).toBe(false);
    expect(hasNewOrderResult(withOrder(2, { done: 0 }), {}, NOW)).toBe(false);
    expect(hasNewOrderResult(pt('a'), {}, NOW)).toBe(false);
  });
  it('vira cartão próprio no "Para hoje", na frente do exame novo comum e atrás da consulta de hoje', () => {
    const cards = pickToday([pt('b', { lastExamAt: iso(1) }), withOrder(2), pt('c', { teleToday: true, tele: { dueDate: new Date(NOW).toISOString() } })], {}, NOW);
    expect(cards.map((c) => c.kind)).toEqual(['consulta', 'pedido', 'exame-novo']);
    expect(cards[1].title).toBe('Resultado do seu pedido: Paciente a');
    expect(cards[1].reason).toContain('Voltaram 5 de 7 exames');
    expect(cards[1].reason).toContain('2 fora da faixa');
  });
  it('paciente com consulta hoje: o cartão da consulta avisa que voltou resultado do pedido', () => {
    const c = pickToday([{ ...withOrder(1), teleToday: true, tele: { dueDate: new Date(NOW).toISOString() } }], {}, NOW)[0];
    expect(c.kind).toBe('consulta');
    expect(c.reason).toContain('voltou resultado do seu pedido');
  });
  it('pedido completo diz que voltaram todos', () => {
    expect(pickToday([withOrder(1, { done: 7, abnormal: 0 })], {}, NOW)[0].reason).toMatch(/^Voltaram os 7 exames/);
  });
});

describe('queueWeight', () => {
  it('consulta de hoje passa na frente do crônico já visto', () => {
    const seen: SeenMap = { cronico: iso(1) };
    const cronico = pt('cronico', { hasAlert: true, maxPriority: 'importante' });
    const hoje = pt('hoje', { teleToday: true, hasTele: true });
    expect(queueWeight(hoje, seen, NOW)).toBeGreaterThan(queueWeight(cronico, seen, NOW));
  });
  it('alteração importante nunca vista pesa mais que a já vista', () => {
    const p = pt('x', { hasAlert: true, maxPriority: 'importante' });
    expect(queueWeight(p, {}, NOW)).toBeGreaterThan(queueWeight(p, { x: iso(1) }, NOW));
  });
  it('exame novo com alerta fica acima de pergunta aberta', () => {
    expect(queueWeight(pt('n', { lastExamAt: iso(1), hasAlert: true }), {}, NOW)).toBeGreaterThan(queueWeight(pt('q', { openQuestions: 2 }), {}, NOW));
  });
});

describe('pickToday', () => {
  it('ordem: consulta hoje, exame novo, pergunta; no máximo 3', () => {
    const list = [
      pt('q', { openQuestions: 2 }),
      pt('n', { lastExamAt: iso(1), hasAlert: true }),
      pt('c', { teleToday: true, hasTele: true, tele: { dueDate: '2026-12-03T17:30:00.000Z' } }),
      pt('q2', { openQuestions: 1 }),
      pt('ok'),
    ];
    const cards = pickToday(list, {}, NOW);
    expect(cards.map((c) => c.kind)).toEqual(['consulta', 'exame-novo', 'pergunta']);
    expect(cards[1].title).toBe('Exame novo de Paciente n');
    expect(cards[1].reason).toContain('tem valor fora da faixa');
    expect(cards[2].patient.patient?.id).toBe('q');
  });
  it('um cartão por paciente, pelo motivo mais forte', () => {
    const cards = pickToday([pt('a', { teleToday: true, hasTele: true, lastExamAt: iso(1), openQuestions: 3, tele: { dueDate: iso(0) } })], {}, NOW);
    expect(cards).toHaveLength(1);
    expect(cards[0].kind).toBe('consulta');
    expect(cards[0].reason).toContain('trouxe exame novo');
  });
  it('crônico já aberto não vira cartão; importante nunca aberto vira', () => {
    const p = pt('x', { hasAlert: true, maxPriority: 'importante' });
    expect(pickToday([p], { x: iso(3) }, NOW)).toEqual([]);
    expect(pickToday([p], {}, NOW).map((c) => c.kind)).toEqual(['alteracao']);
  });
  it('carteira sem novidade não inventa cartão', () => {
    expect(pickToday([pt('a'), pt('b', { isStale: true })], {}, NOW)).toEqual([]);
  });
});

describe('datas nos cartões', () => {
  it('exame de outro ano mostra o ano', () => {
    const p = pt('x', { hasAlert: true, maxPriority: 'importante', lastExamAt: '2025-10-29T12:00:00.000Z' });
    expect(pickToday([p], {}, NOW)[0].reason).toContain('29/10/2025');
    const q = pt('y', { lastExamAt: iso(2), hasAlert: false });
    expect(pickToday([q], {}, NOW)[0].reason).toMatch(/Chegou em \d{2}\/\d{2}$/);
  });
});
