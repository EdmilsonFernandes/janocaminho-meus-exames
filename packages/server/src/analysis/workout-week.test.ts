// Semana de treino (frente FIT, 03/12/26) — regras PURAS de analysis/workout-week.ts: limites da
// semana (segunda a domingo, São Paulo), contagem com e sem Health Connect, sequência de semanas e
// pausa que não quebra. Zero DB.
import { describe, it, expect } from 'vitest';
import {
  addDays, checkinMeta, dayDiffSp, groupWorkoutDays, historyStart, isDayKey, noonUtc, summarizeWeek, weekStartOf,
  HC_KIND, HC_WORKOUT_MIN_MINUTES, type WorkoutRow,
} from './workout-week';

// Qui 03/12/2026 12:00 em São Paulo. Semana corrente: seg 30/11 .. dom 06/12.
const NOW = new Date('2026-12-03T15:00:00Z');
const ci = (date: string, minutes = 45, kind = 'forca', effort = 'pesado') =>
  ({ id: `ci-${date}`, value: minutes, measuredAt: noonUtc(date), meta: { kind, effort, source: 'checkin' }, note: null }) as WorkoutRow;
const hc = (date: string, minutes: number, id = `hc-${date}`) =>
  ({ id, value: minutes, measuredAt: noonUtc(date), meta: null, note: 'Health Connect' }) as WorkoutRow;
const goal3 = { goal: 3, pausedUntil: null, now: NOW };

describe('limites da semana — segunda a domingo no fuso de São Paulo', () => {
  it('weekStartOf devolve a segunda da semana para qualquer dia (sábado e domingo caem na segunda ANTERIOR)', () => {
    expect(weekStartOf('2026-12-03')).toBe('2026-11-30');
    expect(weekStartOf('2026-11-30')).toBe('2026-11-30'); // segunda
    expect(weekStartOf('2026-12-05')).toBe('2026-11-30'); // sábado
    expect(weekStartOf('2026-12-06')).toBe('2026-11-30'); // domingo
    expect(weekStartOf('2026-12-07')).toBe('2026-12-07'); // segunda seguinte
    expect(weekStartOf('2026-01-01')).toBe('2025-12-29'); // ano virado
  });

  it('addDays atravessa mês e ano sem depender de fuso; isDayKey rejeita datas impossíveis', () => {
    expect(addDays('2026-11-30', 6)).toBe('2026-12-06');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(isDayKey('2026-12-03')).toBe(true);
    expect(isDayKey('2026-13-01')).toBe(false);
    expect(isDayKey('2026-02-30')).toBe(false);
    expect(isDayKey('2026-2-3')).toBe(false);
    expect(isDayKey(20261203)).toBe(false);
  });

  it('dayDiffSp conta dias CIVIS de São Paulo (23:00Z de um dia já é o dia seguinte em SP)', () => {
    expect(dayDiffSp(new Date('2026-12-03T02:00:00Z'), new Date('2026-12-03T14:00:00Z'))).toBe(1); // 02/12 23:00 → 03/12 11:00
    expect(dayDiffSp(new Date('2026-11-28T15:00:00Z'), NOW)).toBe(5);
    expect(dayDiffSp(NOW, NOW)).toBe(0);
    expect(dayDiffSp(new Date('2026-12-05T15:00:00Z'), NOW)).toBe(-2);
  });

  it('às 02:30Z de segunda ainda é domingo em São Paulo: a semana é a que está terminando', () => {
    const w = summarizeWeek([ci('2026-12-06')], { ...goal3, now: new Date('2026-12-07T02:30:00Z') });
    expect(w.today).toBe('2026-12-06');
    expect(w.weekStart).toBe('2026-11-30');
    expect(w.done).toBe(1);
  });

  it('só entram os dias desta semana até hoje: domingo anterior fica fora, dia depois de hoje também', () => {
    const w = summarizeWeek([ci('2026-11-29'), ci('2026-12-01'), ci('2026-12-02'), ci('2026-12-03'), ci('2026-12-05')], goal3);
    expect(w.done).toBe(3);
    expect(w.days.map((d) => d.date)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(w.days[0]).toEqual({ date: '2026-12-01', kind: 'forca', effort: 'pesado', minutes: 45, id: 'ci-2026-12-01' });
    // o último treino conhecido é o mais recente até hoje (linha com data futura, se houver, não vale)
    expect(w.lastWorkoutAt).toBe(noonUtc('2026-12-03').toISOString());
    expect(historyStart(w.today)).toBe(addDays('2026-11-30', -7 * 51));
  });

  it('semana vazia: done 0, days [], lastWorkoutAt null, meta/pausa espelhadas', () => {
    const w = summarizeWeek([], { goal: 3, pausedUntil: new Date('2026-12-07T03:00:00Z'), now: NOW });
    expect(w).toMatchObject({ goal: 3, done: 0, days: [], lastWorkoutAt: null, paused: true, streakWeeks: 0, weekStart: '2026-11-30', today: '2026-12-03' });
    expect(w.pausedUntil).toBe('2026-12-07T03:00:00.000Z');
    const semMeta = summarizeWeek([], { goal: 7, pausedUntil: null, now: NOW });
    expect(semMeta.goal).toBeNull(); // meta fora de 2–5 = não acompanha
    expect(semMeta.paused).toBe(false);
  });
});

describe('contagem — check-in sempre conta; Health Connect só a partir de 15 min no dia', () => {
  it('HC abaixo de 15 min não conta; duas sessões HC no mesmo dia somam e contam UMA vez', () => {
    const byDay = groupWorkoutDays([hc('2026-12-01', 10), hc('2026-12-02', 10), hc('2026-12-02', 8), hc('2026-12-03', HC_WORKOUT_MIN_MINUTES)]);
    expect([...byDay.keys()]).toEqual(['2026-12-02', '2026-12-03']);
    expect(byDay.get('2026-12-02')).toMatchObject({ kind: HC_KIND, effort: null, minutes: 18, id: 'hc-2026-12-02' });
    expect(summarizeWeek([hc('2026-12-01', 14)], goal3).done).toBe(0);
  });

  it('check-in conta mesmo curto (5 min) e vence o HC do mesmo dia (tipo e esforço do check-in)', () => {
    const rows = [hc('2026-12-01', 60), ci('2026-12-01', 20, 'caminhada', 'leve'), ci('2026-12-02', 5)];
    const w = summarizeWeek(rows, goal3);
    expect(w.done).toBe(2);
    expect(w.days[0]).toMatchObject({ date: '2026-12-01', kind: 'caminhada', effort: 'leve', minutes: 20, id: 'ci-2026-12-01' });
    expect(w.days[1]).toMatchObject({ date: '2026-12-02', kind: 'forca', minutes: 5 });
  });

  it('HC do dia não sobrescreve um check-in gravado antes; linha sem valor (0) é ignorada', () => {
    const byDay = groupWorkoutDays([ci('2026-12-01', 30), hc('2026-12-01', 50), hc('2026-12-02', 0)]);
    expect(byDay.get('2026-12-01')).toMatchObject({ kind: 'forca', minutes: 30 });
    expect(byDay.has('2026-12-02')).toBe(false);
  });

  it('medição avulsa de exercício (sem note e sem meta) entra como o HC', () => {
    const manual = { id: 'm', value: 30, measuredAt: new Date('2026-12-02T01:00:00Z'), meta: null, note: null } as WorkoutRow; // 01/12 22:00 SP
    expect(summarizeWeek([manual], goal3).done).toBe(1);
  });
});

describe('sequência de semanas — semanas seguidas com a meta batida; pausa e semana em curso não quebram', () => {
  const weekOf = (monday: string, n: number) => Array.from({ length: n }, (_, i) => ci(addDays(monday, i)));

  it('semana em andamento sem a meta ainda não quebra: conta as anteriores', () => {
    const rows = [...weekOf('2026-11-16', 3), ...weekOf('2026-11-23', 3), ci('2026-12-01')];
    expect(summarizeWeek(rows, goal3).streakWeeks).toBe(2);
    expect(summarizeWeek([...rows, ci('2026-12-02'), ci('2026-12-03')], goal3).streakWeeks).toBe(3); // bateu a atual também
  });

  it('uma semana sem a meta interrompe a contagem nela', () => {
    const rows = [...weekOf('2026-11-16', 3), ...weekOf('2026-11-23', 2), ci('2026-12-01')];
    expect(summarizeWeek(rows, goal3).streakWeeks).toBe(0);
    const atualBatida = [...rows, ci('2026-12-02'), ci('2026-12-03')];
    expect(summarizeWeek(atualBatida, goal3).streakWeeks).toBe(1);
  });

  it('meta null → sequência 0 mesmo com treinos', () => {
    expect(summarizeWeek(weekOf('2026-11-30', 3), { goal: null, pausedUntil: null, now: NOW }).streakWeeks).toBe(0);
  });

  it('"Semana de pausa" (até próxima segunda): a semana pausada não conta nem quebra a sequência', () => {
    // pausa gravada na semana passada, válida até a segunda 30/11 00:00 SP → a semana de 23/11 foi a pausada (0 treinos)
    const rows = [...weekOf('2026-11-16', 3), ci('2026-12-01'), ci('2026-12-02'), ci('2026-12-03')];
    const w = summarizeWeek(rows, { goal: 3, pausedUntil: new Date('2026-11-30T03:00:00Z'), now: NOW });
    expect(w.streakWeeks).toBe(2); // semana atual (batida) + 16/11; a de 23/11 foi pulada
    expect(w.paused).toBe(false); // a pausa já acabou
  });

  it('pausa valendo AGORA (pausada até a próxima segunda): a semana atual não quebra a sequência das anteriores', () => {
    const rows = [...weekOf('2026-11-16', 3), ...weekOf('2026-11-23', 3)];
    const w = summarizeWeek(rows, { goal: 3, pausedUntil: new Date('2026-12-07T03:00:00Z'), now: NOW });
    expect(w.paused).toBe(true);
    expect(w.streakWeeks).toBe(2);
  });

  it('pausa no meio da semana (quarta) pausa a própria semana do pausedUntil', () => {
    const rows = [...weekOf('2026-11-23', 3)];
    const w = summarizeWeek(rows, { goal: 3, pausedUntil: new Date('2026-12-02T18:00:00Z'), now: NOW });
    expect(w.streakWeeks).toBe(1); // semana atual pulada; 23/11 conta
  });
});

describe('checkinMeta — só meta de check-in bem formado', () => {
  it('valida kind e effort; signals só com valores conhecidos', () => {
    expect(checkinMeta({ source: 'checkin', kind: 'cardio', effort: 'limite', signals: { sleep: 'ruim', pain: 'articular' } }))
      .toEqual({ kind: 'cardio', effort: 'limite', signals: { sleep: 'ruim', pain: 'articular' } });
    expect(checkinMeta({ source: 'checkin', kind: 'caminhada' })).toEqual({ kind: 'caminhada', effort: null });
    expect(checkinMeta({ source: 'checkin', kind: 'cardio', effort: 'turbo', signals: { sleep: 'mais ou menos', pain: 'articular', extra: 1 } }))
      .toEqual({ kind: 'cardio', effort: null, signals: { pain: 'articular' } });
    expect(checkinMeta({ source: 'checkin', kind: 'descanso' })).toBeNull();
    expect(checkinMeta({ kind: 'forca' })).toBeNull(); // sem source
    expect(checkinMeta({ source: 'health_connect', kind: 'forca' })).toBeNull();
    expect(checkinMeta(null)).toBeNull();
    expect(checkinMeta('forca')).toBeNull();
    expect(checkinMeta([1])).toBeNull();
  });

  it('linha com meta de check-in é reconhecida mesmo escrita em outro horário do mesmo dia civil', () => {
    const late = { id: 'late', value: 30, measuredAt: new Date('2026-12-03T02:30:00Z'), meta: { source: 'checkin', kind: 'esporte', effort: 'moderado', signals: { pain: 'articular' } }, note: null } as WorkoutRow; // 02/12 23:30 SP
    const w = summarizeWeek([late], goal3);
    expect(w.days.map((d) => d.date)).toEqual(['2026-12-02']);
    expect(w.days[0]!.signals).toEqual({ pain: 'articular' }); // os sinais viajam no dia (a nota de dor articular usa)
    expect(summarizeWeek([ci('2026-12-01')], goal3).days[0]!.signals).toBeUndefined();
  });
});
