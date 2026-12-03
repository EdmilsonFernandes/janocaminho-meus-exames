import { describe, it, expect } from 'vitest';
import {
  buildTrainerSummary, checkinMeta, workoutDays, aggregateWorkouts, weightTrend, sleepAverage, pickMarkers, isRoutineEmpty,
  brNum, brNumTrim, brDuration, weekRange, TRAINER_MARKERS, type RoutineRow,
} from './trainer-summary';

// Quinta-feira 03/12/2026, 23h30 (horário local) — a semana do check-in começa na segunda 30/11;
// no fim do dia, um registro de hoje ao meio-dia não é "futuro".
const NOW = new Date(2026, 11, 3, 23, 30, 0);
const at = (y: number, mo: number, d: number, h = 12, min = 0) => new Date(y, mo - 1, d, h, min);
/** Check-in de treino como o /api/workout/checkin grava: meta.source='checkin'. */
const ci = (d: Date, minutes: number, kind = 'forca', effort: string | null = 'moderado', pain: string | null = null, sleep: string | null = null): RoutineRow =>
  ({ value: minutes, measuredAt: d, note: null, meta: { kind, effort, ...(pain || sleep ? { signals: { ...(pain ? { pain } : {}), ...(sleep ? { sleep } : {}) } } : {}), source: 'checkin' } });
/** Exercise do Health Connect: note='Health Connect', sem meta (activity-sync grava ao meio-dia). */
const hc = (d: Date, minutes: number): RoutineRow => ({ value: minutes, measuredAt: d, note: 'Health Connect', meta: null });

const item = (o: Partial<Parameters<typeof pickMarkers>[0][number]> & { name: string }) => ({
  nameCanonical: o.name, valueNumeric: null, valueText: null, unit: null, flag: 'NORMAL', isAbnormal: false, performedAt: at(2026, 11, 10), examStatus: 'EXTRACTED', ...o,
});

describe('formatação pt-BR', () => {
  it('número com vírgula: casas fixas (peso) e sem zeros à direita', () => {
    expect(brNum(79.4)).toBe('79,4');
    expect(brNum(80)).toBe('80,0');
    expect(brNum(-0.8)).toBe('-0,8');
    expect(brNumTrim(22.5)).toBe('22,5');
    expect(brNumTrim(22)).toBe('22');
    expect(brNumTrim(22.1)).toBe('22,1');
    expect(brNumTrim(182, 0)).toBe('182');
  });
  it('duração: 405 min → 6h45; 45 min → 45min', () => {
    expect(brDuration(405)).toBe('6h45');
    expect(brDuration(45)).toBe('45min');
    expect(brDuration(60)).toBe('1h00');
  });
  it('semana vai de segunda a domingo', () => {
    const w = weekRange(NOW);
    expect(w.start.getDay()).toBe(1);
    expect(w.start.getDate()).toBe(30);
    expect(w.start.getMonth()).toBe(10); // 30/11
    expect(w.end.getDay()).toBe(0);
    expect(w.end.getDate()).toBe(6); // 06/12
  });
});

describe('checkinMeta — lê o meta do check-in sem confiar no formato', () => {
  it('null para linha que não é check-in', () => {
    expect(checkinMeta(null)).toBeNull();
    expect(checkinMeta('x')).toBeNull();
    expect(checkinMeta([])).toBeNull();
    expect(checkinMeta({ kind: 'forca' })).toBeNull(); // sem source
    expect(checkinMeta({ source: 'import', kind: 'forca' })).toBeNull();
    expect(checkinMeta({ source: 'checkin' })).toBeNull(); // sem tipo
  });
  it('devolve tipo, esforço e sinais; valor fora do catálogo vira null', () => {
    expect(checkinMeta({ kind: 'Força ', effort: 'PESADO', signals: { pain: 'articular', sleep: 'ruim' }, source: 'checkin' })).toEqual({ kind: 'força', effort: 'pesado', pain: 'articular', sleep: 'ruim' });
    expect(checkinMeta({ kind: 'cardio', effort: null, signals: 'ruim', source: 'checkin' })).toEqual({ kind: 'cardio', effort: null, pain: null, sleep: null });
    expect(checkinMeta({ kind: 'cardio', effort: 'moderado', signals: { pain: 'forte' }, source: 'checkin' })?.pain).toBeNull();
  });
});

describe('workoutDays — o mesmo treino no check-in E no relógio conta uma vez', () => {
  const from = at(2026, 12, 1);
  const to = at(2026, 12, 7, 23, 59);

  it('dia com check-in vale o que a pessoa disse (relógio do mesmo dia é ignorado)', () => {
    const d = at(2026, 12, 1);
    const days = workoutDays([hc(d, 60), ci(d, 45, 'forca', 'pesado')], from, to);
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({ count: 1, minutes: 45, kind: 'forca', effort: 'pesado', source: 'checkin' });
  });
  it('dia só com o relógio vale 1 treino, com os minutos somados do dia', () => {
    const d = at(2026, 12, 2);
    const days = workoutDays([hc(d, 20), hc(d, 30)], from, to);
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({ count: 1, minutes: 50, source: 'health-connect' });
  });
  it('dois check-ins no mesmo dia são dois treinos; fora da janela ou sem minutos não entram', () => {
    const d = at(2026, 12, 3);
    const out = workoutDays([
      ci(d, 30, 'caminhada', 'leve'), ci(d, 50, 'forca', 'moderado'),
      ci(at(2026, 11, 30), 40), // segunda da semana, mas fora da janela [01/12, 07/12]
      ci(at(2026, 12, 4), 0), // sem duração
      ci(at(2026, 12, 5), -10), // inválido
      ci(at(2026, 12, 6), 40, 'cardio', 'moderado', 'articular', 'ruim'),
    ], from, to);
    expect(out.map((w) => w.day)).toEqual(['2026-12-03', '2026-12-06']);
    expect(out[0]).toMatchObject({ count: 2, minutes: 80 });
    expect(out[1]).toMatchObject({ pains: ['articular'] });
  });
});

describe('aggregateWorkouts — contagens por tipo e esforço', () => {
  it('soma treinos, minutos, tipo (relógio = atividade) e esforço só do check-in', () => {
    const days = workoutDays([
      ci(at(2026, 12, 1), 45, 'forca', 'pesado'),
      ci(at(2026, 12, 2), 30, 'caminhada', 'leve'),
      ci(at(2026, 12, 3), 40, 'forca', 'moderado'),
      ci(at(2026, 12, 4), 25, 'forca', 'limite'),
      hc(at(2026, 12, 5), 35),
      hc(at(2026, 12, 6), 20),
    ], at(2026, 12, 1), at(2026, 12, 7, 23, 59));
    expect(aggregateWorkouts(days)).toEqual({
      count: 6, minutes: 195,
      byKind: { forca: 3, caminhada: 1, atividade: 2 },
      byEffort: { pesado: 1, leve: 1, moderado: 1, limite: 1 },
    });
  });
});

describe('weightTrend — tendência suave de 4 semanas, sem julgamento', () => {
  it('primeiro = média dos primeiros dias antes da última semana; último = média da última semana', () => {
    const rows = [];
    for (let d = 6; d <= 25; d++) rows.push({ value: 80 + (d - 6) * 0.1, measuredAt: at(2026, 11, d) }); // 06/11 → 25/11, subindo de 80,0 a 81,9
    for (const [m, d, v] of [[11, 27, 82.2], [11, 28, 82.0], [11, 30, 82.4], [12, 1, 82.2], [12, 2, 82.2]] as [number, number, number][]) {
      rows.push({ value: v, measuredAt: at(2026, m, d) });
    }
    rows.push({ value: 81.8, measuredAt: at(2026, 12, 3, 8) }); // hoje, antes de NOW (10h)
    const t = weightTrend(rows, NOW);
    // primeiros 7 dias antes da última semana: 06..12/11 → 80,0 … 80,6 → média 80,3 (data = último dia do bloco)
    expect(t.first?.kg).toBe(80.3);
    expect(t.first?.date).toBe('12/11/2026');
    // última semana (27/11 → 03/12): 82,2 + 82,0 + 82,4 + 82,2 + 82,2 + 81,8 = 492,8 → 82,1
    expect(t.last?.kg).toBe(82.1);
    expect(t.last?.date).toBe('03/12/2026');
    expect(t.deltaKg).toBe(1.8);
    expect(t.trend4w).toBe('up');
    // Peso é fato: o payload não carrega rótulo de bom/ruim.
    expect(JSON.stringify(t)).not.toMatch(/bom|ruim|melhor|pior/);
  });
  it('variação abaixo de 1% do peso é "estável" (ruído de água)', () => {
    const rows = [{ value: 80.0, measuredAt: at(2026, 11, 10) }, { value: 80.3, measuredAt: at(2026, 11, 11) }, { value: 80.1, measuredAt: at(2026, 11, 12) }, { value: 80.4, measuredAt: at(2026, 12, 1) }, { value: 80.6, measuredAt: at(2026, 12, 2) }];
    const t = weightTrend(rows, NOW);
    expect(t.trend4w).toBe('stable');
    expect(t.deltaKg).toBe(0.4);
  });
  it('um registro só → só o último peso; tudo na mesma semana → primeiro × último registro', () => {
    expect(weightTrend([{ value: 81.2, measuredAt: at(2026, 11, 20) }], NOW)).toEqual({ last: { kg: 81.2, date: '20/11/2026' } });
    const t = weightTrend([{ value: 78, measuredAt: at(2026, 12, 1) }, { value: 79, measuredAt: at(2026, 12, 2) }, { value: 80, measuredAt: at(2026, 12, 3) }], NOW);
    expect(t).toEqual({ first: { kg: 78, date: '01/12/2026' }, last: { kg: 80, date: '03/12/2026' }, deltaKg: 2, trend4w: 'up' });
  });
  it('fora da janela de 28 dias, valor inválido e datas futuras não entram', () => {
    expect(weightTrend([{ value: 90, measuredAt: at(2026, 10, 1) }, { value: 0, measuredAt: at(2026, 11, 20) }, { value: 70, measuredAt: at(2026, 12, 20) }], NOW)).toEqual({});
  });
  it('quem sobe na balança 3x no dia não pesa 3x: média por dia', () => {
    const d = at(2026, 12, 2);
    const t = weightTrend([{ value: 80, measuredAt: at(2026, 11, 10) }, { value: 80, measuredAt: at(2026, 11, 11) }, { value: 79.6, measuredAt: d }, { value: 80.2, measuredAt: new Date(d.getTime() + 3600_000) }, { value: 80.2, measuredAt: new Date(d.getTime() + 7200_000) }], NOW);
    expect(t.last).toEqual({ kg: 80, date: '02/12/2026' });
  });
});

describe('sleepAverage — média por noite', () => {
  it('várias linhas no mesmo dia viram uma média do dia; média entre os dias com registro', () => {
    expect(sleepAverage([
      { value: 480, measuredAt: at(2026, 12, 1), note: 'Health Connect' },
      { value: 420, measuredAt: at(2026, 12, 2), note: 'Health Connect' },
      { value: 300, measuredAt: at(2026, 12, 2), note: 'Health Connect' }, // cochilo do mesmo dia → dia = 360
      { value: 0, measuredAt: at(2026, 12, 3) }, // inválido
      { value: 600, measuredAt: at(2026, 11, 1) }, // fora da janela
    ], at(2026, 11, 4), at(2026, 12, 3, 23, 59))).toEqual({ avgMin: 420, nights: 2 });
  });
  it('sem registro → null', () => {
    expect(sleepAverage([], at(2026, 11, 4), NOW)).toBeNull();
  });
});

describe('pickMarkers — só marcador da lista permitida, só do exame extraído, o mais recente', () => {
  const items = [
    item({ name: 'CK', valueNumeric: 182, unit: 'U/L', flag: 'HIGH', isAbnormal: true, performedAt: at(2026, 12, 1) }),
    item({ name: 'CREATINO_QUINASE', valueNumeric: 150, unit: 'U/L', performedAt: at(2026, 10, 1) }), // mais antigo: perde
    item({ name: 'FERRITINA', valueNumeric: 48, unit: 'ng/mL', performedAt: at(2026, 11, 20) }),
    item({ name: 'GLICOSE', valueNumeric: 92, unit: 'mg/dL', performedAt: at(2026, 11, 20) }), // chave sem canonicalizar → GLICEMIA
    item({ name: 'PSA', valueNumeric: 1.2, performedAt: at(2026, 11, 20) }), // fora da lista: nunca aparece
    item({ name: 'VITAMINA_D', valueNumeric: 999, performedAt: at(2026, 11, 20), examStatus: 'REJECTED' }), // CPF divergente: nunca
    item({ name: 'TSH', valueNumeric: 99, performedAt: at(2025, 1, 10) }), // mais de 365 dias
    item({ name: 'LDL', valueNumeric: 77, performedAt: at(2026, 12, 20) }), // futuro
    item({ name: 'HDL', valueText: '52', performedAt: at(2026, 11, 18) }), // valor em texto
    item({ name: 'PCR', valueNumeric: 3, flag: 'UNKNOWN' }), // sem faixa
  ];
  const out = pickMarkers(items, NOW);
  it('lista, rótulo e ordem de exame mais recente', () => {
    expect(out.map((m) => m.key)).toEqual(['CREATINO_QUINASE', 'FERRITINA', 'GLICEMIA', 'HDL', 'PCR']);
    expect(out[0]).toEqual({
      key: 'CREATINO_QUINASE', label: 'CK (creatino quinase)', last: { value: 182, valueText: null, unit: 'U/L', date: '01/12/2026' }, inRange: false, flag: 'HIGH',
    });
    expect(out[2].last.value).toBe(92);
    expect(out[2].inRange).toBe(true);
  });
  it('valor só em texto é preservado; flag UNKNOWN não vira "fora da faixa"', () => {
    expect(out[3].last.valueText).toBe('52');
    expect(out[3].last.value).toBeNull();
    expect(out[4]).toMatchObject({ flag: 'UNKNOWN', inRange: false });
  });
  it('lista permitida tem só marcadores de treino/nutrição, sem prontuário inteiro', () => {
    const keys = TRAINER_MARKERS.map((m) => m.key);
    expect(keys).toContain('CREATINO_QUINASE');
    expect(keys).toContain('FERRITINA');
    expect(keys).not.toContain('PSA');
    expect(keys).not.toContain('T4_LIVRE');
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('buildTrainerSummary — payload de 30 dias', () => {
  const base = {
    now: NOW,
    goal: 3,
    exercise: [
      ci(at(2026, 11, 30), 45, 'forca', 'pesado'), // desta semana (segunda)
      ci(at(2026, 12, 1), 30, 'caminhada', 'leve'),
      ci(at(2026, 12, 2), 50, 'forca', 'moderado', 'articular', 'ruim'),
      hc(at(2026, 11, 20), 40),
      ci(at(2026, 11, 3), 60, 'cardio', 'moderado', 'muscular'), // fora dos 30 dias (a janela começa em 04/11)
    ],
    weights: [{ value: 82, measuredAt: at(2026, 11, 10) }, { value: 80.5, measuredAt: at(2026, 12, 2) }],
    sleeps: [{ value: 420, measuredAt: at(2026, 12, 1) }, { value: 480, measuredAt: at(2026, 12, 2) }],
    bodyComposition: { measuredAt: at(2026, 11, 28), weightKg: 80.6, bodyFatPct: 22.1, fatMassKg: 17.8, skeletalMuscleKg: 34.5 },
    diary: [{ date: at(2026, 12, 1), energy: 2 }, { date: at(2026, 12, 2), energy: 4 }, { date: at(2026, 12, 3), energy: null }, { date: at(2026, 10, 1), energy: 1 }],
    markerItems: [item({ name: 'CK', valueNumeric: 182, unit: 'U/L', flag: 'HIGH', isAbnormal: true })],
  };

  it('conta treinos por tipo/esforço, semana × meta, peso, composição, sono e diário', () => {
    const s = buildTrainerSummary(base);
    expect(s.days).toBe(30);
    expect(s.from).toBe('04/11/2026');
    expect(s.to).toBe('03/12/2026');
    expect(s.goal).toBe(3);
    expect(s.weekDone).toBe(3); // 30/11, 01/12, 02/12
    expect(s.workouts).toEqual({ count: 4, minutes: 165, byKind: { forca: 2, caminhada: 1, atividade: 1 }, byEffort: { pesado: 1, leve: 1, moderado: 1 } });
    expect(s.weight).toEqual({ first: { kg: 82, date: '10/11/2026' }, last: { kg: 80.5, date: '02/12/2026' }, deltaKg: -1.5, trend4w: 'down' });
    expect(s.bodyComposition).toEqual({ date: '28/11/2026', weightKg: 80.6, skeletalMuscleKg: 34.5, bodyFatPct: 22.1, fatMassKg: 17.8 });
    expect(s.sleepAvgMin).toBe(450);
    expect(s.sleepNights).toBe(2);
    expect(s.diary).toEqual({ days: 3, jointPainDays: 1, musclePainDays: 0, lowEnergyDays: 1 });
  });

  it('meta fora da faixa vira null; sem dado o campo simplesmente não existe (nunca "parcial")', () => {
    const s = buildTrainerSummary({ now: NOW, goal: 9, exercise: [], weights: [], sleeps: [], bodyComposition: null, diary: [], markerItems: [] });
    expect(s.goal).toBeNull();
    expect(s.weekDone).toBe(0);
    expect(s.workouts).toEqual({ count: 0, byKind: {}, byEffort: {}, minutes: 0 });
    expect(s.weight).toEqual({});
    expect(s).not.toHaveProperty('bodyComposition');
    expect(s).not.toHaveProperty('sleepAvgMin');
    expect(s.markers).toEqual([]);
    expect(isRoutineEmpty(s)).toBe(true);
  });

  it('composição corporal só entra com valor e dentro do período', () => {
    const s1 = buildTrainerSummary({ ...base, bodyComposition: { measuredAt: at(2026, 11, 28), weightKg: null, bodyFatPct: null, fatMassKg: null, skeletalMuscleKg: null } });
    expect(s1).not.toHaveProperty('bodyComposition');
    const s2 = buildTrainerSummary({ ...base, bodyComposition: { measuredAt: at(2026, 9, 1), weightKg: 81, bodyFatPct: 20, fatMassKg: 16, skeletalMuscleKg: 35 } });
    expect(s2).not.toHaveProperty('bodyComposition');
  });

  it('PRIVACIDADE: não nasce texto no servidor; valor de exame só existe na lista opt-in `markers`', () => {
    const s = buildTrainerSummary(base);
    expect(s).not.toHaveProperty('text');
    const semMarkers = JSON.stringify({ ...s, markers: undefined });
    expect(semMarkers).not.toContain('182');
    expect(semMarkers).not.toContain('CK');
    expect(semMarkers).not.toContain('creatino');
    expect(s.markers.map((m) => m.key)).toEqual(['CREATINO_QUINASE']); // disponível para a tela marcar — e só
  });
});
