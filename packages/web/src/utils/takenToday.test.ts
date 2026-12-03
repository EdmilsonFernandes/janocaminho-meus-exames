// @vitest-environment node
/**
 * takenToday — lógica pura do "Tomei" (evolução 03/12, frente MEDS): o que é "hoje" para o
 * autorrelato de tomado e quais lembretes de remédio contínuo vencem hoje. Trava-se aqui a regra
 * de produto (filtro por tipo/recorrência/paciente/dia, ordem, teto) e a regra de saúde: o
 * resultado é só REGISTRO — nenhum campo/texto fala de atraso, dose ou adesão.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DAY_MS, MAX_TODAY_MEDS, MED_REMINDER_TYPE, REMINDERS_CHANGED_EVENT,
  dueTodayMedReminders, fmtClock, fmtDayClock, notifyRemindersChanged, pendingTodayMeds, startOfDay, takenTodayAt,
} from './takenToday';

const HOUR = 3_600_000;
// Meio-dia local de 03/12/2026: folga dos dois lados para as contas por dia de calendário.
const NOW = new Date(2026, 11, 3, 12, 0, 0).getTime();
const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

let seq = 0;
/** Lembrete de remédio contínuo (diário) do paciente p1 vencendo em `offsetMs` a partir de NOW. */
const med = (title: string, offsetMs: number, extra: Record<string, unknown> = {}) => ({
  id: `r${++seq}`, title, dueDate: iso(offsetMs), done: false, type: 'medicamento', recurrence: 'diario', patientId: 'p1', ...extra,
});

describe('takenToday — formatação', () => {
  it('"HH:MM" local com zero à esquerda', () => {
    expect(fmtClock(new Date(2026, 11, 3, 8, 5))).toBe('08:05');
    expect(fmtClock(new Date(2026, 11, 3, 23, 59).getTime())).toBe('23:59');
    expect(fmtClock(new Date(2026, 11, 3, 0, 0).toISOString())).toBe('00:00');
  });

  it('instante inválido ou ausente → string vazia (nunca "Invalid Date")', () => {
    expect(fmtClock('não é data')).toBe('');
    expect(fmtClock(null)).toBe('');
    expect(fmtClock(undefined)).toBe('');
    expect(fmtDayClock('x')).toBe('');
  });

  it('"dd/mm às HH:MM" para a legenda do registro anterior', () => {
    expect(fmtDayClock(new Date(2026, 11, 2, 8, 15))).toBe('02/12 às 08:15');
  });
});

describe('takenTodayAt — o autorrelato é de HOJE?', () => {
  it('registro de hoje devolve "HH:MM"', () => {
    expect(takenTodayAt(iso(-5 * HOUR), NOW)).toBe('07:00');
    expect(takenTodayAt(new Date(NOW - 5 * HOUR), NOW)).toBe('07:00');
    expect(takenTodayAt(NOW - 5 * HOUR, NOW)).toBe('07:00');
  });

  it('limites do dia: 00:00 de hoje conta; 23:59:59 de hoje conta', () => {
    const start = startOfDay(NOW);
    expect(takenTodayAt(new Date(start).toISOString(), NOW)).toBe('00:00');
    expect(takenTodayAt(new Date(start + DAY_MS - 1000).toISOString(), NOW)).toBe('23:59');
  });

  it('registro de ONTEM ou de AMANHÃ não é hoje → null (o botão "Tomei agora" volta a aparecer)', () => {
    expect(takenTodayAt(iso(-13 * HOUR), NOW)).toBeNull(); // ontem 23:00
    expect(takenTodayAt(iso(13 * HOUR), NOW)).toBeNull();  // amanhã 01:00
    expect(takenTodayAt(new Date(2026, 10, 20, 9, 0).toISOString(), NOW)).toBeNull(); // mês passado
  });

  it('nulo, vazio ou torto → null', () => {
    expect(takenTodayAt(null, NOW)).toBeNull();
    expect(takenTodayAt(undefined, NOW)).toBeNull();
    expect(takenTodayAt('', NOW)).toBeNull();
    expect(takenTodayAt('ontem', NOW)).toBeNull();
  });

  it('a virada do dia é local: um registro feito às 23:50 deixa de ser "hoje" à 00:05', () => {
    const lateEvening = new Date(2026, 11, 3, 23, 50).toISOString();
    expect(takenTodayAt(lateEvening, new Date(2026, 11, 3, 23, 55).getTime())).toBe('23:50');
    expect(takenTodayAt(lateEvening, new Date(2026, 11, 4, 0, 5).getTime())).toBeNull();
  });
});

describe('dueTodayMedReminders — o que vence hoje', () => {
  it('sem lista (ainda carregando), lista torta ou sem paciente → vazio (o cartão some)', () => {
    expect(dueTodayMedReminders(null, NOW, 'p1')).toEqual([]);
    expect(dueTodayMedReminders(undefined, NOW, 'p1')).toEqual([]);
    expect(dueTodayMedReminders('não é lista', NOW, 'p1')).toEqual([]);
    expect(dueTodayMedReminders([], NOW, 'p1')).toEqual([]);
    expect(dueTodayMedReminders([med('A', HOUR)], NOW, null)).toEqual([]);
    expect(dueTodayMedReminders([med('A', HOUR)], NOW, undefined)).toEqual([]);
  });

  it('remédio contínuo vencendo hoje entra, com nome + horário, em ordem de horário', () => {
    const rows = dueTodayMedReminders([med('Losartana', 5 * HOUR), med('Levoid', -4 * HOUR), med('Metformina', 8 * HOUR)], NOW, 'p1');
    expect(rows.map((r) => [r.title, r.time])).toEqual([['Levoid', '08:00'], ['Losartana', '17:00'], ['Metformina', '20:00']]);
    expect(rows.every((r) => r.done === false)).toBe(true);
    expect(rows[0].dueDate).toBe(iso(-4 * HOUR));
  });

  it('limite do dia: 00:01 de hoje entra; 23:59 de hoje entra; ontem 23:00 e amanhã 00:30 não', () => {
    const start = startOfDay(NOW);
    const rows = dueTodayMedReminders([
      med('Madrugada', start + 60_000 - NOW),
      med('Noite', start + DAY_MS - 60_000 - NOW),
      med('Ontem', -13 * HOUR),
      med('Amanhã', 13 * HOUR),
    ], NOW, 'p1');
    expect(rows.map((r) => r.title)).toEqual(['Madrugada', 'Noite']);
  });

  it('OUTRO PACIENTE da conta não entra (trocou o dependente no avatar → a lista troca)', () => {
    const other = med('Remédio da filha', HOUR, { patientId: 'p2' });
    expect(dueTodayMedReminders([med('Meu', HOUR), other], NOW, 'p1').map((r) => r.title)).toEqual(['Meu']);
    expect(dueTodayMedReminders([med('Meu', HOUR), other], NOW, 'p2').map((r) => r.title)).toEqual(['Remédio da filha']);
    // sem patientId no lembrete (dado torto) → não é do paciente selecionado
    expect(dueTodayMedReminders([med('Órfão', HOUR, { patientId: null })], NOW, 'p1')).toEqual([]);
  });

  it('lembrete de remédio PONTUAL (sem recorrência) fica de fora — é pendência do "Pra você fazer"', () => {
    expect(dueTodayMedReminders([med('Renovar receita', HOUR, { recurrence: null })], NOW, 'p1')).toEqual([]);
    expect(dueTodayMedReminders([med('Tomar agora', HOUR, { recurrence: undefined })], NOW, 'p1')).toEqual([]);
  });

  it('recorrência de OUTRO tipo (exame/consulta/rotina) não entra — só type = medicamento', () => {
    const rows = dueTodayMedReminders([
      med('Jejum diário', HOUR, { type: 'exame' }),
      med('Consulta', HOUR, { type: 'consulta' }),
      med('Retorno', HOUR, { type: 'teleconsulta' }),
      med('Sem tipo', HOUR, { type: null }),
      med('Levoid', HOUR),
    ], NOW, 'p1');
    expect(rows.map((r) => r.title)).toEqual(['Levoid']);
    expect(MED_REMINDER_TYPE).toBe('medicamento');
  });

  it('qualquer recorrência válida conta (semanal/mensal) — o critério é vencer hoje', () => {
    const rows = dueTodayMedReminders([med('Semanal', 2 * HOUR, { recurrence: 'semanal' }), med('Mensal', 3 * HOUR, { recurrence: 'mensal' })], NOW, 'p1');
    expect(rows.map((r) => r.title)).toEqual(['Semanal', 'Mensal']);
  });

  it('lembrete já CONCLUÍDO hoje entra marcado (`done: true`) DEPOIS dos pendentes — e some quando rola p/ amanhã', () => {
    const rows = dueTodayMedReminders([
      med('Losartana', 5 * HOUR, { done: true }),
      med('Metformina', 8 * HOUR),
      med('Levoid', -4 * HOUR, { done: true }),
    ], NOW, 'p1');
    expect(rows.map((r) => [r.title, r.done])).toEqual([['Metformina', false], ['Levoid', true], ['Losartana', true]]);
    expect(pendingTodayMeds(rows)).toBe(1);
    // a série rolou (dueDate = amanhã, done = false) → não é mais "de hoje"
    const rolled = med('Losartana', DAY_MS, { done: false });
    expect(dueTodayMedReminders([rolled], NOW, 'p1')).toEqual([]);
  });

  it('encerrado (endedAt) ou com data inválida fica de fora', () => {
    expect(dueTodayMedReminders([med('Encerrado', HOUR, { endedAt: iso(-HOUR) })], NOW, 'p1')).toEqual([]);
    expect(dueTodayMedReminders([med('Sem data', 0, { dueDate: null })], NOW, 'p1')).toEqual([]);
    expect(dueTodayMedReminders([med('Data torta', 0, { dueDate: 'amanhã' })], NOW, 'p1')).toEqual([]);
  });

  it('dado torto nunca quebra: nulo, primitiva, sem id, sem título', () => {
    const rows = dueTodayMedReminders([null, 'x', 42, { type: 'medicamento', recurrence: 'diario', patientId: 'p1', dueDate: iso(HOUR) }], NOW, 'p1');
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('undefined');
    expect(rows[0].title).toBe('Remédio'); // título vazio → rótulo neutro
  });

  it('teto de linhas na Home: no máximo MAX_TODAY_MEDS, os primeiros por horário', () => {
    expect(MAX_TODAY_MEDS).toBe(6);
    const many = Array.from({ length: 9 }, (_, i) => med(`M${i + 1}`, (i + 1) * HOUR));
    const rows = dueTodayMedReminders(many, NOW, 'p1');
    expect(rows).toHaveLength(MAX_TODAY_MEDS);
    expect(rows.map((r) => r.title)).toEqual(['M1', 'M2', 'M3', 'M4', 'M5', 'M6']);
  });

  it('só REGISTRO: nenhum campo ou texto de atraso/dose/adesão sai daqui', () => {
    const rows = dueTodayMedReminders([med('Levoid 25 mcg', -6 * HOUR), med('Losartana', 5 * HOUR, { done: true })], NOW, 'p1');
    for (const r of rows) {
      expect(Object.keys(r).sort()).toEqual(['done', 'dueDate', 'id', 'time', 'title']);
      expect(`${r.time}`).toMatch(/^\d{2}:\d{2}$/);
    }
  });
});

describe('notifyRemindersChanged — aviso entre cartões', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('fora do navegador é no-op (não lança)', () => {
    expect(() => notifyRemindersChanged()).not.toThrow();
  });

  it('no navegador dispara o evento `remindersChanged` na window', () => {
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    const seen: string[] = [];
    target.addEventListener(REMINDERS_CHANGED_EVENT, () => seen.push('changed'));
    notifyRemindersChanged();
    expect(seen).toEqual(['changed']);
    expect(REMINDERS_CHANGED_EVENT).toBe('remindersChanged');
  });
});
