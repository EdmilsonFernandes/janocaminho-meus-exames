// @vitest-environment node
/**
 * Fila de atenção da Home do médico (04/12/26): contagens coerentes entre as abas, limite de 3
 * linhas e o fim do "Nada precisando de atenção" com alerta e dúvida abertos.
 */
import { describe, expect, it } from 'vitest';
import {
  QUEUE_MAX, buildQueue, hasAnyPending, hasPendingOutside, queueCounts, queueRows, queueSecondaryAction, queueTabs, queueTags, shortAgo, todayIdsOf,
  type QueueInputPatient,
} from './doctorQueue';
import { pickToday } from './doctorToday';

const NOW = new Date('2026-12-04T15:00:00').getTime();
const DAY = 86_400_000;
const iso = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();

const pat = (id: string, over: Partial<QueueInputPatient> = {}): QueueInputPatient => ({
  shareId: `s-${id}`,
  patient: { id, fullName: id.toUpperCase() },
  examsCount: 3,
  lastExamAt: iso(40),
  openQuestions: 0,
  hasAlerts: false,
  maxPriority: null,
  ...over,
});

describe('contagens das abas = o que cada aba mostra', () => {
  it('Todos conta quem tem pendência; Alertas e Dúvidas contam os seus; paciente em dia não entra', () => {
    const rows = buildQueue([
      pat('ana', { hasAlerts: true, maxPriority: 'importante' }),
      pat('bia', { openQuestions: 2 }),
      pat('caio', { hasAlerts: true, openQuestions: 1 }),
      pat('davi'),
    ], [], {}, NOW);
    const c = queueCounts(rows);
    expect(c).toEqual({ all: 3, alerts: 2, questions: 2 });
    expect(queueRows(rows, 'all')).toHaveLength(3);
    // dentro da aba vale a ordem da fila: quem soma alerta + dúvida vem primeiro
    expect(queueRows(rows, 'alerts').map((r) => r.pid)).toEqual(['caio', 'ana']);
    expect(queueRows(rows, 'questions').map((r) => r.pid)).toEqual(['caio', 'bia']);
    expect(queueTabs(c).map((t) => `${t.label} (${t.count})`)).toEqual(['Todos (3)', 'Alertas (2)', 'Dúvidas (2)']);
  });

  it('quem está no "Para hoje" não se repete na fila, e as contagens baixam junto', () => {
    const patients = [pat('ana', { hasAlerts: true, lastExamAt: iso(2) }), pat('bia', { openQuestions: 1 }), pat('caio', { hasAlerts: true })];
    const rows = buildQueue(patients, [], {}, NOW);
    const todayIds = todayIdsOf(pickToday(rows, {}, NOW));
    expect(todayIds).toEqual(new Set(['ana', 'bia']));
    // 'caio' tem alteração já vista (sem exame novo) → não é "Para hoje", continua na fila
    expect(queueCounts(rows, todayIds)).toEqual({ all: 1, alerts: 1, questions: 0 });
  });
});

describe('estado vazio da Home', () => {
  it('NUNCA dá "nada pendente" quando todos os pendentes cabem no "Para hoje"', () => {
    const rows = buildQueue([pat('ana', { hasAlerts: true, lastExamAt: iso(1) }), pat('bia', { openQuestions: 1 })], [], {}, NOW);
    const todayIds = todayIdsOf(pickToday(rows, {}, NOW));
    // era aqui que a fila de baixo mostrava o 🎉 com alerta e dúvida abertos
    expect(hasPendingOutside(rows, todayIds)).toBe(false);
    expect(hasAnyPending(rows)).toBe(true);
    expect(queueCounts(rows, todayIds).all).toBe(0);
  });

  it('carteira em dia: ninguém pendente', () => {
    const rows = buildQueue([pat('ana'), pat('bia')], [], {}, NOW);
    expect(hasAnyPending(rows)).toBe(false);
    expect(queueCounts(rows).all).toBe(0);
  });
});

describe('ordem e limite', () => {
  it('consulta de hoje vem antes de exame novo, pergunta e alteração; fila corta em 3 com o resto contado', () => {
    const rows = buildQueue([
      pat('ana', { hasAlerts: true }),
      pat('bia', { openQuestions: 1 }),
      // exame novo sozinho não é pendência da fila (é motivo do "Para hoje")
      pat('caio', { lastExamAt: iso(2) }),
      pat('davi', { hasAlerts: true, lastExamAt: iso(2) }),
      pat('elisa'),
      pat('fabi', { openQuestions: 1 }),
    ], [{ id: 't1', patientId: 'ana', dueDate: new Date(NOW + 3_600_000).toISOString(), consentAt: iso(1) }], {}, NOW);
    expect(rows.map((r) => r.pid)).toEqual(['ana', 'davi', 'caio', 'bia', 'fabi', 'elisa']);
    expect(rows[0].teleToday).toBe(true);
    const pending = queueRows(rows, 'all');
    expect(pending.map((r) => r.pid)).toEqual(['ana', 'davi', 'bia', 'fabi']);
    expect(pending.slice(0, QUEUE_MAX).map((r) => r.pid)).toEqual(['ana', 'davi', 'bia']);
    expect(pending.length - QUEUE_MAX).toBe(1); // "mais 1 na aba Pacientes"
    expect(QUEUE_MAX).toBe(3);
  });

  it('consulta que já aconteceu não é pendência; consulta futura de quem saiu da carteira entra como linha', () => {
    const rows = buildQueue([pat('ana')], [
      { id: 'old', patientId: 'ana', dueDate: iso(3) },
      { id: 'new', patientId: 'zzz', patient: { id: 'zzz', fullName: 'Zeca' }, dueDate: new Date(NOW + 5 * DAY).toISOString() },
    ], {}, NOW);
    expect(rows.map((r) => r.pid)).toEqual(['zzz', 'ana']);
    expect(rows[0].pending).toBe(true);
    expect(rows[0].src).toBeNull();
    expect(rows[1].pending).toBe(false);
    expect(rows[1].src?.patient?.id).toBe('ana');
  });

  it('sem exames ou exame há mais de um ano = renovar', () => {
    const rows = buildQueue([pat('ana', { examsCount: 0, lastExamAt: null }), pat('bia', { lastExamAt: iso(400) }), pat('caio')], [], {}, NOW);
    expect(rows.map((r) => r.isStale)).toEqual([true, true, false]);
  });
});

describe('etiquetas e ações da linha', () => {
  it('etiquetas do mais forte para o mais fraco, com o motivo escrito', () => {
    const rows = buildQueue([pat('ana', { hasAlerts: true, maxPriority: 'importante', openQuestions: 2, lastExamAt: iso(2) })], [], {}, NOW);
    expect(queueTags(rows[0]).map((t) => t.label)).toEqual(['Fora da faixa · alta', '2 dúvidas', 'Exame novo']);
    expect(queueTags(rows[0]).map((t) => t.tone)).toEqual(['critical', 'ask', 'new']);
  });

  it('segundo botão: Responder quando há dúvida; Entrar na consulta quando é hoje; nenhum no resto', () => {
    const q = buildQueue([pat('ana', { openQuestions: 1 })], [], {}, NOW)[0];
    expect(queueSecondaryAction(q)).toEqual({ kind: 'answer', label: 'Responder' });
    const t = buildQueue([pat('bia')], [{ id: 't', patientId: 'bia', dueDate: new Date(NOW + 3_600_000).toISOString() }], {}, NOW)[0];
    expect(queueSecondaryAction(t)).toEqual({ kind: 'enter', label: 'Entrar na consulta' });
    const a = buildQueue([pat('caio', { hasAlerts: true })], [], {}, NOW)[0];
    expect(queueSecondaryAction(a)).toBeNull();
  });
});

describe('resultado de pedido DESTE médico (GET /doctor/orders/results)', () => {
  const results = [
    { patientId: 'ana', orderId: 'o1', done: 2, total: 3, abnormal: 1, lastResultAt: iso(1) },
    { patientId: 'bia', orderId: 'o2', done: 1, total: 1, abnormal: 0, lastResultAt: iso(1) },
  ];

  it('resultado ainda não visto é pendência: entra no "Para hoje", na fila e ganha o botão "Ver pedido"', () => {
    const rows = buildQueue([pat('ana'), pat('bia'), pat('caio')], [], {}, NOW, results);
    expect(rows.map((r) => r.hasOrderResult)).toEqual([true, true, false]);
    expect(hasAnyPending(rows)).toBe(true);
    expect(queueCounts(rows).all).toBe(2);
    // o motivo mais específico ("resultado do seu pedido") ganha o cartão; quem tem valor fora da faixa vem antes
    expect(pickToday(rows, {}, NOW).map((c) => `${c.kind}:${c.patient.pid}`)).toEqual(['pedido:ana', 'pedido:bia']);
    expect(queueTags(rows[0]).map((t) => t.label)).toEqual(['Resultado do pedido · 2 de 3 exames · 1 fora da faixa']);
    expect(queueTags(rows[0])[0].tone).toBe('alert');
    expect(queueTags(rows[1]).map((t) => t.label)).toEqual(['Resultado do pedido · 1 exame']);
    expect(queueSecondaryAction(rows[0])).toEqual({ kind: 'order', label: 'Ver pedido' });
  });

  it('a dúvida aberta continua sendo a segunda ação; depois que o médico abre a ficha, o resultado deixa de ser pendência', () => {
    const rows = buildQueue([pat('ana', { openQuestions: 1 })], [], {}, NOW, results);
    expect(queueTags(rows[0]).map((t) => t.key)).toEqual(['order', 'ask']);
    expect(queueSecondaryAction(rows[0])).toEqual({ kind: 'answer', label: 'Responder' });
    const seen = { ana: iso(0.5), bia: iso(0.5) }; // ficha aberta DEPOIS do resultado
    const after = buildQueue([pat('ana'), pat('bia')], [], seen, NOW, results);
    expect(after.map((r) => r.pending)).toEqual([false, false]);
    expect(hasAnyPending(after)).toBe(false);
  });
});

describe('shortAgo', () => {
  it('hoje · ontem · há Nd · há Nm · há Na; sem data = vazio', () => {
    expect(shortAgo(iso(0), NOW)).toBe('hoje');
    expect(shortAgo(iso(2), NOW)).toBe('há 2d');
    expect(shortAgo(iso(65), NOW)).toBe('há 2m');
    expect(shortAgo(iso(800), NOW)).toBe('há 2a');
    expect(shortAgo(null, NOW)).toBe('');
  });
});
