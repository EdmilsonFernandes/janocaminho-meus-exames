// Funções PURAS da "História da saúde" (analysis/story.ts): as 3 lentes (disponível/indisponível,
// contagens, texto sem culpa, todo dado com data), os ajudantes de fuso e os formatos pt-BR.
import { describe, it, expect } from 'vitest';
import {
  buildWeekStory, buildMonthStory, buildYearStory, weekRecordCount, monthAvailable, penLogIn, yearShareText, joinNames,
  zonedDayStart, dayKeyOf, shiftDayKey, lastDayKeys, monthWindow, fmtNum, fmtInt, fmtSigned, fmtDuration,
  WEEK_MIN_RECORDS, MONTH_MIN_MEASUREMENTS, YEAR_MIN_EXAMS, STORY_ROUTES,
  type WeekStoryInput, type MonthStoryInput, type YearStoryInput,
} from './story';
import type { MarkerState } from './health-state';
import type { MetricSummary } from './activity-summary';

const D = (s: string) => new Date(s);
// Sexta 4/12/2026 12h BR = 15h UTC. A janela da semana vai de sáb 28/11 a sex 4/12.
const NOW = D('2026-12-04T15:00:00.000Z');
const KEYS7 = ['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];

const metric = (o: Partial<MetricSummary>): MetricSummary => ({
  latest: null, latestDate: null, avg7: null, avg30: null, prevAvg30: null, deltaPct30: null, series7: [], series30: [], ...o,
});

const weekBase = (over: Partial<WeekStoryInput> = {}): WeekStoryInput => ({
  now: NOW, dayKeys: KEYS7, diary: [], weight: [], weightBefore: null, bloodPressure: [], manualMeasurements: 0, hcDays: 0,
  activity: null, penApplications: [], exams: [], consults: [], ...over,
});

const marker = (o: Partial<MarkerState> & { name: string }): MarkerState => ({
  nameCanonical: o.name.toUpperCase(), unit: null, latest: { valueNumeric: null, valueText: null, performedAt: null, ageMonths: null, stale: false },
  prior: null, deltaPct: null, refLow: null, refHigh: null, refText: null, flag: 'NORMAL', isAbnormal: false, priority: 'normal',
  trend: 'estavel', points: 1, confidence: 'baixa', temporalClass: 'atual', outdated: false, priorAbnormal: false, ...o,
}) as MarkerState;

describe('story — fuso e datas', () => {
  it('zonedDayStart: o dia começa no fuso do usuário (o instante ANTES é o dia anterior)', () => {
    const start = zonedDayStart('2026-12-01');
    expect(dayKeyOf(start)).toBe('2026-12-01');
    expect(dayKeyOf(new Date(start.getTime() - 1))).toBe('2026-11-30');
    expect(dayKeyOf(new Date(start.getTime() + 23 * 3600_000))).toBe('2026-12-01');
  });

  it('shiftDayKey e lastDayKeys: 7 dias terminando hoje no fuso, inclusive na virada do mês', () => {
    expect(shiftDayKey('2026-12-01', -1)).toBe('2026-11-30');
    expect(shiftDayKey('2026-03-01', -1)).toBe('2026-02-28'); // 2026 não é bissexto
    expect(lastDayKeys(7, NOW)).toEqual(KEYS7);
    // 00:30 UTC de 4/12 ainda é 3/12 em São Paulo → a janela termina em 3/12
    expect(lastDayKeys(2, D('2026-12-04T00:30:00Z'))).toEqual(['2026-12-02', '2026-12-03']);
  });

  it('monthWindow: janela do mês corrente e do anterior, atravessando dezembro → janeiro', () => {
    const cur = monthWindow(NOW, 0);
    expect(cur).toMatchObject({ key: '2026-12', current: true });
    expect(dayKeyOf(cur.from)).toBe('2026-12-01');
    expect(dayKeyOf(new Date(cur.to.getTime() - 1))).toBe('2026-12-31');
    const prev = monthWindow(NOW, 1);
    expect(prev).toMatchObject({ key: '2026-11', current: false });
    expect(dayKeyOf(new Date(prev.to.getTime() - 1))).toBe('2026-11-30');
    const jan = monthWindow(D('2026-01-15T15:00:00Z'), 1);
    expect(jan.key).toBe('2025-12');
    expect(dayKeyOf(jan.from)).toBe('2025-12-01');
  });

  it('formatos pt-BR', () => {
    expect(fmtNum(81.5)).toBe('81,5');
    expect(fmtNum(81)).toBe('81');
    expect(fmtNum(100, 0)).toBe('100');
    expect(fmtInt(6400)).toBe('6.400');
    expect(fmtSigned(25, 0, 'min')).toBe('+25 min');
    expect(fmtSigned(-0.4, 1, 'kg')).toBe('-0,4 kg');
    expect(fmtSigned(0, 1, 'kg')).toBe('0 kg');
    expect(fmtDuration(430)).toBe('7 h 10');
    expect(fmtDuration(420)).toBe('7 h');
    expect(fmtDuration(45)).toBe('45 min');
    expect(joinNames(['A'])).toBe('A');
    expect(joinNames(['A', 'B'])).toBe('A e B');
    expect(joinNames(['A', 'B', 'C'])).toBe('A, B e C');
  });
});

describe('story — semana', () => {
  it('sem registro nenhum: indisponível, sem bronca, com o convite que resolve', () => {
    const r = buildWeekStory(weekBase());
    expect(r.available).toBe(false);
    expect(r.reason).toBe('Sem registros esta semana — nada de errado nisso.');
    expect(r.cards).toHaveLength(1);
    expect(r.cards[0]).toMatchObject({ kind: 'empty', tone: 'neutral', action: { label: 'Registrar peso', route: STORY_ROUTES.weight } });
    expect(r.cards[0].text).not.toMatch(/você não|perdeu|zerou|quebra|falhou|deveria/i);
    expect(r.period.label).toBe('28 de novembro a 4 de dezembro');
    expect(r.period.from).toBe(zonedDayStart('2026-11-28').toISOString());
    expect(r.period.to).toBe(NOW.toISOString());
  });

  it('1 ou 2 registros: ainda indisponível, mas diz quanto falta (sem culpa)', () => {
    const one = buildWeekStory(weekBase({ manualMeasurements: 1 }));
    const two = buildWeekStory(weekBase({ manualMeasurements: 2 }));
    expect(one.available).toBe(false);
    expect(one.reason).toBe('1 registro esta semana — com 3 a semana ganha um resumo.');
    expect(two.cards[0].title).toBe('2 registros esta semana');
    expect(two.cards[0].text).toContain('mais 1 registro');
    expect(weekRecordCount(weekBase({ diary: [{ date: '2026-12-01', mood: 3, energy: 3, symptoms: [] }], hcDays: 2 }))).toBe(3);
  });

  it('3 registros abrem a lente; o resumo junta as peças que existem e nada além delas', () => {
    const r = buildWeekStory(weekBase({
      diary: [
        { date: '2026-12-01', mood: 4, energy: 4, symptoms: [] },
        { date: '2026-12-02', mood: 3, energy: 3, symptoms: ['Dor de cabeça'] },
        { date: '2026-12-03', mood: 4, energy: 4, symptoms: [] },
        { date: '2026-12-04', mood: 5, energy: 4, symptoms: [] },
      ],
      activity: {
        sleep: metric({ avg7: 430, prevAvg30: 405, series7: [{ date: '2026-12-01', value: 420 }, { date: '2026-12-02', value: 440 }] }),
        steps: metric({ avg7: 7600, prevAvg30: 6400, series7: [{ date: '2026-12-03', value: 7600 }] }),
      },
    }));
    expect(r.available).toBe(true);
    expect(r.reason).toBeNull();
    expect(r.cards.map((c) => c.id)).toEqual(['week_summary', 'week_sleep', 'week_steps', 'week_diary']);
    const summary = r.cards[0];
    expect(summary.title).toBe('Semana estável');
    expect(summary.text).toBe('sono +25 min por noite, passos +1.200 por dia, 3 dias sem sintomas.');
    expect(summary.facts).toEqual([
      { label: 'Registros na semana', value: '4' },
      { label: 'Diário', value: '4 dias' },
    ]);
    // cada dado diz de quando é
    expect(r.cards[1].facts?.[0]).toEqual({ label: 'Média da semana', value: '7 h 10', date: '2026-12-02T12:00:00.000Z' });
    expect(r.cards[1].facts?.[2]).toEqual({ label: 'Semana anterior', value: '6 h 45' });
    expect(r.cards[1].series).toEqual([{ at: '2026-12-01T12:00:00.000Z', v: 420 }, { at: '2026-12-02T12:00:00.000Z', v: 440 }]);
    expect(r.cards[1].text).toContain('7 h 10 por noite (2 noites registradas) — 25 min a mais que a semana anterior (6 h 45)');
    expect(r.cards[2].text).toContain('7.600 passos por dia (1 dia registrado) — 1.200 passos a mais por dia que a semana anterior (6.400)');
    expect(r.cards[3].facts).toEqual(expect.arrayContaining([
      { label: 'Dias registrados', value: '4', date: '2026-12-04T12:00:00.000Z' },
      { label: 'Dias sem sintomas', value: '3' },
      { label: 'Humor médio', value: '4 de 5' },
      { label: 'Dor de cabeça', value: '1 dia' },
    ]));
  });

  it('sono/passos a menos: tom info e título "com mudanças" — nunca warn, nunca bronca', () => {
    const r = buildWeekStory(weekBase({
      hcDays: 3,
      activity: {
        sleep: metric({ avg7: 360, prevAvg30: 420, series7: [{ date: '2026-12-02', value: 360 }] }),
        steps: metric({ avg7: 4000, prevAvg30: 6000, series7: [{ date: '2026-12-02', value: 4000 }] }),
      },
    }));
    expect(r.cards[0].title).toBe('Semana com mudanças');
    expect(r.cards[0].tone).toBe('info');
    expect(r.cards[0].text).toBe('sono -60 min por noite, passos -2.000 por dia.');
    for (const c of r.cards) expect(c.tone).not.toBe('warn');
    expect(r.cards[1].text).toContain('1 h a menos que a semana anterior (7 h)');
    // diferença pequena = mesmo ritmo
    const same = buildWeekStory(weekBase({ hcDays: 3, activity: { sleep: metric({ avg7: 428, prevAvg30: 420, series7: [] }), steps: null } }));
    expect(same.cards[0].title).toBe('Semana estável');
    expect(same.cards[0].text).toBe('sono no mesmo ritmo.');
  });

  it('peso: variação da semana contra a medição anterior, com as duas datas', () => {
    const r = buildWeekStory(weekBase({
      weight: [{ v: 81.1, at: D('2026-12-03T12:00:00Z') }],
      weightBefore: { v: 81.5, at: D('2026-11-25T12:00:00Z') },
      manualMeasurements: 1, hcDays: 2,
    }));
    expect(r.available).toBe(true);
    const w = r.cards.find((c) => c.id === 'week_weight')!;
    expect(w.text).toBe('Peso 81,1 kg (qui 3 dez) — -0,4 kg desde a medição anterior (qua 25 nov).');
    expect(w.facts).toEqual([
      { label: 'Medição anterior', value: '81,5 kg', date: '2026-11-25T12:00:00.000Z' },
      { label: 'Último registro', value: '81,1 kg', date: '2026-12-03T12:00:00.000Z' },
      { label: 'Variação', value: '-0,4 kg' },
      { label: 'Registros no período', value: '1' },
    ]);
    expect(w.series).toHaveLength(2);
    expect(r.cards[0].text).toBe('peso -0,4 kg.');
    expect(w.tone).toBe('info'); // peso não é julgado
  });

  it('peso com 2 medições na semana compara dentro da semana; sem anterior não inventa variação', () => {
    const two = buildWeekStory(weekBase({ weight: [{ v: 82, at: D('2026-12-01T12:00:00Z') }, { v: 81.6, at: D('2026-12-04T12:00:00Z') }], manualMeasurements: 2, hcDays: 1 }));
    expect(two.cards.find((c) => c.id === 'week_weight')!.text).toBe('Peso 81,6 kg (sex 4 dez) — -0,4 kg desde o início da semana (ter 1 dez).');
    const one = buildWeekStory(weekBase({ weight: [{ v: 82, at: D('2026-12-01T12:00:00Z') }], manualMeasurements: 1, hcDays: 2 }));
    const w = one.cards.find((c) => c.id === 'week_weight')!;
    expect(w.text).toBe('Peso 82 kg (ter 1 dez). Sem medição anterior para comparar.');
    expect(w.facts).toEqual([{ label: 'Último registro', value: '82 kg', date: '2026-12-01T12:00:00.000Z' }, { label: 'Registros no período', value: '1' }]);
    expect(w.series).toBeUndefined();
  });

  it('caneta, pressão, exames e consultas da semana', () => {
    const r = buildWeekStory(weekBase({
      manualMeasurements: 2,
      penApplications: [{ at: D('2026-12-01T08:00:00Z'), mg: 5 }, { at: D('2026-12-04T08:00:00Z'), mg: 5 }],
      bloodPressure: [{ sys: 120, dia: 76, at: D('2026-12-02T12:00:00Z') }, { sys: 132, dia: 84, at: D('2026-12-03T12:00:00Z') }],
      exams: [{ title: 'Hemograma', performedAt: D('2026-11-30T12:00:00Z'), createdAt: D('2026-12-01T10:00:00Z') }],
      consults: [{ at: D('2026-12-02T14:00:00Z'), doctor: 'Dra Ana', specialty: 'Cardiologia', status: 'completed' }],
    }));
    expect(r.cards.map((c) => c.id)).toEqual(['week_summary', 'week_pen', 'week_bp', 'week_exams']);
    expect(r.cards[0].text).toBe('2 aplicações da caneta.');
    expect(r.cards[1].text).toBe('2 aplicações registradas esta semana — a mais recente em sex 4 dez.');
    expect(r.cards[1].facts).toEqual([
      { label: 'Aplicação', value: '5 mg', date: '2026-12-01T08:00:00.000Z' },
      { label: 'Aplicação', value: '5 mg', date: '2026-12-04T08:00:00.000Z' },
    ]);
    expect(r.cards[1].action).toEqual({ label: 'Abrir Canetas & Doses', route: STORY_ROUTES.pen });
    // pressão: só os números, com a data — nenhum "boa/ruim"
    expect(r.cards[2].text).toBe('Última aferição 132/84 mmHg (qui 3 dez). Média da semana: 126/80 mmHg em 2 aferições.');
    expect(r.cards[2].facts?.[1]).toEqual({ label: 'Média da semana', value: '126/80 mmHg' });
    expect(r.cards[2].tone).toBe('info');
    expect(r.cards[2].series).toEqual([{ at: '2026-12-02T12:00:00.000Z', v: 120 }, { at: '2026-12-03T12:00:00.000Z', v: 132 }]);
    expect(r.cards[3].text).toBe('1 exame entrou no app esta semana e 1 consulta na agenda da semana.');
    expect(r.cards[3].facts).toEqual([
      { label: 'Hemograma', value: 'exame coletado', date: '2026-11-30T12:00:00.000Z' },
      { label: 'Dra Ana · Cardiologia', value: 'consulta', date: '2026-12-02T14:00:00.000Z' },
    ]);
  });

  it('só Health Connect (3 dias): lente disponível, sem inventar dado que não existe', () => {
    const r = buildWeekStory(weekBase({ hcDays: 3 }));
    expect(r.available).toBe(true);
    expect(r.cards).toHaveLength(1);
    expect(r.cards[0]).toMatchObject({ title: 'Sua semana registrada', text: '3 registros esta semana.' });
    expect(r.cards[0].facts).toEqual([{ label: 'Registros na semana', value: '3' }, { label: 'Diário', value: '0 dias' }, { label: 'Dias com Health Connect', value: '3' }]);
  });

  it('penLogIn: só aplicações válidas dentro da janela; formato estranho é ignorado', () => {
    const from = D('2026-12-01T03:00:00Z'); const to = D('2026-12-05T03:00:00Z');
    const out = penLogIn({ log: [
      { takenAt: '2026-12-03T11:00:00.000Z', mg: 5, site: 'abd-e' },
      { takenAt: '2026-11-20T11:00:00.000Z', mg: 5, site: 'abd-e' }, // antes da janela
      { takenAt: 'ontem', mg: 5 }, { mg: 5 }, null,
      { takenAt: '2026-12-02T11:00:00.000Z' },
    ] }, from, to);
    expect(out).toEqual([{ at: D('2026-12-02T11:00:00.000Z'), mg: null }, { at: D('2026-12-03T11:00:00.000Z'), mg: 5 }]);
    expect(penLogIn(null, from, to)).toEqual([]);
    expect(penLogIn({ log: 'x' }, from, to)).toEqual([]);
  });
});

describe('story — mês', () => {
  const monthBase = (over: Partial<MonthStoryInput> = {}): MonthStoryInput => ({
    now: NOW, monthKey: '2026-11', from: zonedDayStart('2026-11-01'), to: zonedDayStart('2026-12-01'), current: false, hasExamsEver: true,
    exams: [], measurements: 0, weight: [], bloodPressure: [], medsStarted: [], medsEnded: [], diary: [], changes: [], ...over,
  });
  const examNov = { title: 'Painel de rotina', performedAt: D('2026-11-12T12:00:00Z'), createdAt: D('2026-11-13T10:00:00Z') };

  it('sem exame e com menos de 3 medições: indisponível; o convite depende de já ter exame', () => {
    expect(monthAvailable({ exams: [], measurements: 2 })).toBe(false);
    expect(monthAvailable({ exams: [], measurements: MONTH_MIN_MEASUREMENTS })).toBe(true);
    expect(monthAvailable({ exams: [examNov], measurements: 0 })).toBe(true);
    const r = buildMonthStory(monthBase({ measurements: 2 }));
    expect(r.available).toBe(false);
    expect(r.reason).toBe('Nada de exame novo nem medições suficientes em novembro.');
    expect(r.cards[0]).toMatchObject({ kind: 'empty', title: 'Sem história em novembro', action: { label: 'Registrar peso', route: STORY_ROUTES.weight } });
    expect(buildMonthStory(monthBase({ hasExamsEver: false })).cards[0].action).toEqual({ label: 'Enviar exame novo', route: STORY_ROUTES.examCreate });
    expect(r.period).toEqual({ from: zonedDayStart('2026-11-01').toISOString(), to: zonedDayStart('2026-12-01').toISOString(), label: 'Novembro de 2026' });
  });

  it('mês corrente: rótulo diz "até hoje" e a janela termina agora', () => {
    const r = buildMonthStory(monthBase({ monthKey: '2026-12', from: zonedDayStart('2026-12-01'), to: zonedDayStart('2027-01-01'), current: true, exams: [{ ...examNov, createdAt: D('2026-12-02T10:00:00Z') }] }));
    expect(r.period.label).toBe('Dezembro de 2026 · até hoje');
    expect(r.period.to).toBe(NOW.toISOString());
    expect(r.cards[0].title).toBe('Como foi dezembro');
  });

  it('1 exame abre o capítulo: resumo com contagens + linha do peso + pressão + remédios + sintomas + o que mudou', () => {
    const r = buildMonthStory(monthBase({
      exams: [examNov],
      measurements: 4,
      weight: [{ v: 82, at: D('2026-11-03T12:00:00Z') }, { v: 81.6, at: D('2026-11-20T12:00:00Z') }, { v: 81.2, at: D('2026-11-28T12:00:00Z') }],
      bloodPressure: [{ sys: 130, dia: 85, at: D('2026-11-05T12:00:00Z') }, { sys: 120, dia: 80, at: D('2026-11-30T12:00:00Z') }],
      medsStarted: [{ name: 'Losartana', dose: '50 mg', at: D('2026-11-10T12:00:00Z') }],
      medsEnded: [{ name: 'Sinvastatina', at: D('2026-11-18T12:00:00Z'), status: 'interrompi' }],
      diary: [
        { date: '2026-11-02', symptoms: ['Dor de cabeça'] }, { date: '2026-11-03', symptoms: ['Dor de cabeça'] },
        { date: '2026-11-04', symptoms: [] }, { date: '2026-11-05', symptoms: ['Cansaço'] },
      ],
      changes: [
        { area: 'exams', kind: 'entered_range', subject: 'TSH', before: 6.5, after: 2.1, unit: 'mUI/L', at: '2026-11-12T12:00:00.000Z' },
        { area: 'exams', kind: 'worsened', subject: 'LDL', before: 150, after: 170, unit: 'mg/dL', at: '2026-11-12T12:00:00.000Z' },
      ],
    }));
    expect(r.available).toBe(true);
    expect(r.cards.map((c) => c.id)).toEqual(['month_summary', 'month_weight', 'month_bp', 'month_exams', 'month_meds', 'month_symptoms', 'month_changes']);
    expect(r.cards[0].text).toBe('Novembro de 2026: 1 exame organizado, 4 medições, 1 remédio iniciado, 1 remédio com fim de uso, 4 dias de diário, 1 marcador voltou à faixa, 1 marcador saiu da faixa ou se afastou.');
    expect(r.cards[0].tone).toBe('ok');
    expect(r.cards[1].text).toBe('O peso foi de 82 kg (ter 3 nov) a 81,2 kg (sáb 28 nov): -0,8 kg no mês, em 3 medições.');
    expect(r.cards[1].facts?.[2]).toEqual({ label: 'Variação', value: '-0,8 kg' });
    expect(r.cards[2].text).toBe('Última aferição 120/80 mmHg (seg 30 nov). Média do mês: 125/83 mmHg em 2 aferições.');
    expect(r.cards[3].facts).toEqual([{ label: 'Painel de rotina', value: 'exame coletado', date: '2026-11-12T12:00:00.000Z' }]);
    expect(r.cards[4].text).toBe('1 iniciado e 1 com fim de uso relatado — só o que você registrou no app.');
    expect(r.cards[4].facts).toEqual([
      { label: 'Losartana', value: '50 mg · iniciado', date: '2026-11-10T12:00:00.000Z' },
      { label: 'Sinvastatina', value: 'fim de uso (interrompido)', date: '2026-11-18T12:00:00.000Z' },
    ]);
    expect(r.cards[5].text).toBe('Diário em 4 dias: dor de cabeça (2 dias), cansaço (1 dia); 1 dia sem sintomas.');
    // "o que mudou" só CONTA o que o Panorama já decidiu — não reimplementa regra
    expect(r.cards[6].facts).toEqual([
      { label: 'TSH', value: '6,5 → 2,1 mUI/L · voltou à faixa', date: '2026-11-12T12:00:00.000Z' },
      { label: 'LDL', value: '150 → 170 mg/dL · se afastou da faixa', date: '2026-11-12T12:00:00.000Z' },
    ]);
  });

  it('3 medições sem exame também abrem; só saída da faixa deixa o tom de aviso', () => {
    const r = buildMonthStory(monthBase({
      measurements: 3, hasExamsEver: false,
      changes: [{ area: 'exams', kind: 'left_range', subject: 'Glicemia', before: 95, after: 110, unit: 'mg/dL', at: '2026-11-20T12:00:00.000Z' }],
    }));
    expect(r.available).toBe(true);
    expect(r.cards.map((c) => c.id)).toEqual(['month_summary', 'month_changes']);
    expect(r.cards[0].tone).toBe('info');
    expect(r.cards[1].tone).toBe('warn');
    expect(r.cards[1].facts?.[0].value).toBe('95 → 110 mg/dL · saiu da faixa');
  });
});

describe('story — ano', () => {
  const inYear = D('2026-11-12T12:00:00Z');
  const yearBase = (over: Partial<YearStoryInput> = {}): YearStoryInput => ({
    now: NOW, year: 2026, from: zonedDayStart('2026-01-01'), to: zonedDayStart('2027-01-01'), current: true,
    exams: [
      { title: 'Hemograma', performedAt: D('2026-03-10T12:00:00Z'), createdAt: D('2026-03-12T10:00:00Z') },
      { title: 'Painel', performedAt: inYear, createdAt: D('2026-11-13T10:00:00Z') },
      { title: 'Sem data', performedAt: null, createdAt: D('2026-06-01T10:00:00Z') },
    ],
    weight: [{ v: 83, at: D('2026-01-15T12:00:00Z') }, { v: 81.2, at: D('2026-11-28T12:00:00Z') }],
    bodyFat: [{ pct: 24, at: D('2026-01-15T12:00:00Z') }, { pct: 22.5, at: D('2026-11-28T12:00:00Z') }],
    markers: [
      marker({ name: 'TSH', unit: 'mUI/L', latest: { valueNumeric: 2.1, valueText: '2.1', performedAt: inYear, ageMonths: 0, stale: false }, prior: { valueNumeric: 6.5, valueText: '6.5', performedAt: D('2026-03-10T12:00:00Z'), unit: 'mUI/L' }, deltaPct: -67.7, isAbnormal: false, priorAbnormal: true, trend: 'melhorou', points: 2 }),
      marker({ name: 'LDL', unit: 'mg/dL', latest: { valueNumeric: 150, valueText: '150', performedAt: inYear, ageMonths: 0, stale: false }, prior: { valueNumeric: 170, valueText: '170', performedAt: D('2026-03-10T12:00:00Z'), unit: 'mg/dL' }, deltaPct: -11.8, flag: 'HIGH', isAbnormal: true, priorAbnormal: true, trend: 'melhorou', points: 2, priority: 'moderada' }),
      marker({ name: 'GLICEMIA', unit: 'mg/dL', latest: { valueNumeric: 110, valueText: '110', performedAt: inYear, ageMonths: 0, stale: false }, prior: { valueNumeric: 95, valueText: '95', performedAt: D('2026-03-10T12:00:00Z'), unit: 'mg/dL' }, deltaPct: 15.8, flag: 'HIGH', isAbnormal: true, priorAbnormal: false, trend: 'piorou', points: 2 }),
      marker({ name: 'VITAMINA D', unit: 'ng/mL', latest: { valueNumeric: 22, valueText: '22', performedAt: D('2025-05-10T12:00:00Z'), ageMonths: 19, stale: true }, flag: 'LOW', isAbnormal: true, priorAbnormal: false, points: 1 }),
      marker({ name: 'HEMOGLOBINA', unit: 'g/dL', latest: { valueNumeric: 14.2, valueText: '14.2', performedAt: inYear, ageMonths: 0, stale: false }, deltaPct: null, points: 1 }),
    ],
    ...over,
  });

  it('menos de 2 exames no ano: indisponível com o motivo e "Enviar exame novo"', () => {
    const zero = buildYearStory(yearBase({ exams: [] }));
    expect(zero.available).toBe(false);
    expect(zero.reason).toBe('Nenhum exame organizado em 2026 até agora.');
    expect(zero.cards[0]).toMatchObject({ kind: 'empty', title: 'Seu 2026 ainda começando', action: { label: 'Enviar exame novo', route: STORY_ROUTES.examCreate } });
    const one = buildYearStory(yearBase({ exams: [yearBase().exams[0]] }));
    expect(one.cards[0].title).toBe('Quase lá: 1 exame em 2026');
    expect(zero.period.label).toBe('2026 · até hoje');
  });

  it('retrospectiva: exames organizados, marcadores de volta à faixa (do health-state), última data', () => {
    const r = buildYearStory(yearBase());
    expect(r.available).toBe(true);
    expect(r.cards.map((c) => c.id)).toEqual(['year_retro', 'year_weight', 'year_improved', 'year_followup', 'year_share']);
    expect(r.cards[0].title).toBe('Seu 2026 em saúde');
    expect(r.cards[0].text).toBe('Você organizou 3 exames este ano. 1 marcador voltou à faixa de referência: TSH.');
    expect(r.cards[0].facts).toEqual([
      { label: 'Exames organizados', value: '3', date: '2026-11-13T10:00:00.000Z' },
      { label: 'Último exame', value: '12/11/2026' },
      { label: 'De volta à faixa', value: '1' },
      { label: 'Fora da faixa no último exame', value: '2' },
    ]);
  });

  it('curva do ano: peso + gordura corporal, com as duas datas; e os 2 que mais melhoraram', () => {
    const r = buildYearStory(yearBase());
    expect(r.cards[1].text).toBe('Peso de 83 kg (qui 15 jan) a 81,2 kg (sáb 28 nov): -1,8 kg no ano. Gordura corporal: 24% → 22,5%.');
    expect(r.cards[1].series).toHaveLength(2);
    expect(r.cards[2].title).toBe('Os 2 marcadores que mais melhoraram');
    // ordenados pela magnitude da melhora: TSH (-67,7%) antes de LDL (-11,8%)
    expect(r.cards[2].facts).toEqual([
      { label: 'TSH', value: '6.5 → 2.1 mUI/L', date: '2026-11-12T12:00:00.000Z' },
      { label: 'LDL', value: '170 → 150 mg/dL', date: '2026-11-12T12:00:00.000Z' },
    ]);
  });

  it('acompanhamento: fora da faixa agora (com direção), antigo sem refazer e exame velho — nunca "tudo ok" com dado velho', () => {
    const r = buildYearStory(yearBase());
    const f = r.cards[3];
    expect(f.tone).toBe('warn');
    expect(f.facts).toEqual([
      { label: 'LDL', value: '150 mg/dL · acima da faixa', date: '2026-11-12T12:00:00.000Z' },
      { label: 'Glicemia', value: '110 mg/dL · acima da faixa', date: '2026-11-12T12:00:00.000Z' },
      { label: 'Sem refazer há mais de 12 meses', value: '1 marcador que já esteve alterado' },
    ]);
    expect(f.text).toBe('2 marcadores seguem fora da faixa no exame mais recente. Vale levar para o médico.');
    expect(f.action).toEqual({ label: 'Ver valores alterados', route: STORY_ROUTES.altered });
    // nada fora da faixa e nada velho: o cartão diz isso — e NÃO diz "tudo ok" quando o exame é velho
    const oldButTwo = buildYearStory(yearBase({
      now: D('2027-02-04T15:00:00Z'), year: 2026, current: false,
      exams: [{ title: 'Painel', performedAt: inYear, createdAt: D('2026-11-13T10:00:00Z') }, { title: 'Hemograma', performedAt: D('2026-03-10T12:00:00Z'), createdAt: D('2026-03-12T10:00:00Z') }],
      markers: [marker({ name: 'HEMOGLOBINA', unit: 'g/dL', latest: { valueNumeric: 14.2, valueText: '14.2', performedAt: inYear, ageMonths: 3, stale: false }, deltaPct: null, points: 1 })],
    }));
    expect(oldButTwo.period.label).toBe('2026');
    expect(oldButTwo.cards[0].text).toBe('Você organizou 2 exames este ano. Nenhum marcador fora da faixa no exame mais recente (qui 12 nov).');
    const ok = oldButTwo.cards.find((c) => c.id === 'year_followup')!;
    expect(ok.tone).toBe('ok');
    expect(ok.text).toBe('Nenhum marcador fora da faixa no exame mais recente (qui 12 nov) — e tudo foi medido nos últimos 12 meses.');
    expect(ok.action).toBeUndefined();
  });

  it('levar ao médico: o resumo em texto traz os valores COM data (o usuário decidiu copiar)', () => {
    const r = buildYearStory(yearBase());
    const share = r.cards[4];
    expect(share.kind).toBe('share');
    expect(share.title).toBe('Levar resumo do ano para o médico');
    expect(share.action?.label).toBe('Copiar resumo do ano');
    expect(share.action?.route).toBeUndefined();
    const text = share.action?.copyText ?? '';
    expect(text).toContain('Resumo do ano — Dr. Exame (2026, até hoje)');
    expect(text).toContain('Exames organizados: 3 (último em 12/11/2026)');
    expect(text).toContain('Marcadores que voltaram à faixa neste ano: TSH (12/11/2026)');
    expect(text).toContain('Peso: 83 kg (15/01/2026) → 81,2 kg (28/11/2026)');
    expect(text).toContain('Gordura corporal: 24% → 22,5%');
    expect(text).toContain('Mais melhoraram: TSH 6.5 → 2.1 mUI/L (12/11/2026); LDL 170 → 150 mg/dL (12/11/2026)');
    expect(text).toContain('Ainda pede acompanhamento: LDL 150 mg/dL (acima da faixa, 12/11/2026); Glicemia 110 mg/dL (acima da faixa, 12/11/2026)');
    expect(text).toContain('não substitui avaliação médica');
    expect(text).not.toContain('diagnós'); // nunca diagnóstico
    expect(yearShareText(yearBase({ exams: [] })).split('\n')[1]).toBe('Exames organizados: 0');
  });

  it('nenhum marcador melhorou → o cartão "mais melhoraram" simplesmente não existe', () => {
    const r = buildYearStory(yearBase({ markers: [marker({ name: 'HEMOGLOBINA', unit: 'g/dL', latest: { valueNumeric: 14.2, valueText: '14.2', performedAt: inYear, ageMonths: 0, stale: false }, deltaPct: null, points: 1 })] }));
    expect(r.cards.map((c) => c.id)).toEqual(['year_retro', 'year_weight', 'year_followup', 'year_share']);
  });
});
