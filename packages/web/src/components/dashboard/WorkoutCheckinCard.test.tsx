// @vitest-environment node
// CHECK-IN DE TREINO (03/12/26, frente FIT): qual tela o cartão mostra, as 7 bolinhas, o texto de
// progresso, o lembrete de descanso e a nota de dor articular — e cada tela renderizada estaticamente
// com alvo de toque de 44px e sem verbo de prescrição. No fim: as entregas do Modo Esportivo
// ("Sua semana" e a etiqueta "treino intenso antes da coleta").
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import {
  DEFAULT_MINUTES, addDays, articularTwoDaysInARow, checkinLine, nextMondayIso, normalizeWeek, progressText, spToday, weekSlots, withPain,
  type WorkoutWeek,
} from '../../utils/workout';
import { NOTE_ARTICULAR, WeekDots, WorkoutCheckinBody, checkinView, type WorkoutCheckinBodyProps } from './WorkoutCheckinCard';

// SportsDashboard/SportsAlertBanner importam o DashboardV2 (120K, lazy etc.) só por SEVERITY/ProcessingStrip.
vi.mock('../dashboard/DashboardV2', () => ({
  SEVERITY: { high: 'Prioridade para a consulta', mid: 'Acompanhar', low: 'Dentro do esperado' },
  ProcessingStrip: () => null,
}));
vi.mock('../../config', () => ({ API_URL: 'http://test/api', token: () => 't', apiHeaders: () => ({}) }));

import { SportsWeekCard, workoutsTile } from '../sports/SportsDashboard';
import { SportsAlertBanner, TRAINING_BEFORE_COLLECTION_TAG, TRAINING_BEFORE_COLLECTION_TEXT } from '../sports/SportsAlertBanner';

const noop = () => undefined;
const today = '2026-12-03'; // quinta
const week = (over: Partial<WorkoutWeek> = {}): WorkoutWeek => normalizeWeek({
  goal: 3, done: 2, pausedUntil: null, paused: false, streakWeeks: 2, lastWorkoutAt: `${today}T12:00:00.000Z`, weekStart: '2026-11-30', today,
  days: [
    { date: '2026-11-30', kind: 'cardio', effort: 'moderado', minutes: 30, id: 'a' },
    { date: '2026-12-01', kind: 'forca', effort: 'pesado', minutes: 45, id: 'b', signals: { pain: 'articular' } },
  ],
  ...over,
});
const html = (el: React.ReactElement) =>
  renderToString(<MemoryRouter><ThemeProvider theme={createTheme()}>{el}</ThemeProvider></MemoryRouter>).replace(/<!-- -->/g, '');
const body = (over: Partial<WorkoutCheckinBodyProps> = {}) =>
  html(<WorkoutCheckinBody
    view="ask" week={week()} kind={null} effort={null} minutes={45} signals={{}} showSignals={false} busy={false} painNote={false} showGoalShortcut
    onKind={noop} onRest={noop} onEffort={noop} onMinutes={noop} onToggleSignals={noop} onSignal={noop} onBack={noop} onSave={noop} onUndo={noop} onOpenGoal={noop} onMarkWorkout={noop}
    {...over}
  />);

describe('utils/workout — regras puras', () => {
  it('normalizeWeek valida o que veio do servidor (lixo vira padrão, nunca quebra)', () => {
    expect(normalizeWeek(null)).toMatchObject({ goal: null, done: 0, days: [], streakWeeks: 0, lastWorkoutAt: null, paused: false, today: spToday() });
    const w = normalizeWeek({
      goal: 9, done: 'x', pausedUntil: 'amanhã', streakWeeks: -1, weekStart: '2026-99-99', today: '2026-12-03', lastWorkoutAt: '2026-12-03T12:00:00.000Z',
      days: [{ date: '2026-12-01', id: 'b', kind: 'forca', effort: 'pesado', minutes: 45.4, signals: { pain: 'articular', sleep: 'ok' } }, { date: 'xx', id: 1 }, null],
    });
    expect(w).toEqual({
      goal: null, done: 1, pausedUntil: null, paused: false, streakWeeks: 0, lastWorkoutAt: '2026-12-03T12:00:00.000Z', weekStart: '2026-11-30', today: '2026-12-03',
      days: [{ date: '2026-12-01', kind: 'forca', effort: 'pesado', minutes: 45, id: 'b', signals: { pain: 'articular' } }],
    });
    expect(normalizeWeek({ pausedUntil: '2999-01-01T00:00:00.000Z' }).paused).toBe(true);
    expect(normalizeWeek({ pausedUntil: '2000-01-01T00:00:00.000Z', paused: false }).paused).toBe(false);
  });

  it('spToday/weekStartOf/nextMondayIso seguem o dia civil de São Paulo (segunda 00:00 = 03:00Z)', () => {
    expect(spToday(new Date('2026-12-03T02:30:00Z'))).toBe('2026-12-02'); // 23:30 de ontem em SP
    expect(spToday(new Date('2026-12-03T03:30:00Z'))).toBe('2026-12-03');
    expect(normalizeWeek({ today: '2026-12-06' }).weekStart).toBe('2026-11-30'); // domingo → segunda anterior
    expect(normalizeWeek({ today: '2026-12-07' }).weekStart).toBe('2026-12-07'); // segunda
    expect(nextMondayIso(new Date('2026-12-03T15:00:00Z'))).toBe('2026-12-07T03:00:00.000Z'); // quinta → próxima segunda
    expect(nextMondayIso(new Date('2026-12-07T15:00:00Z'))).toBe('2026-12-14T03:00:00.000Z'); // segunda → a outra
    expect(nextMondayIso(new Date('2026-12-06T15:00:00Z'))).toBe('2026-12-07T03:00:00.000Z'); // domingo → amanhã
  });

  it('weekSlots: 7 bolinhas segunda → domingo, com hoje e dias futuros marcados', () => {
    const slots = weekSlots(week());
    expect(slots.map((s) => s.letter)).toEqual(['S', 'T', 'Q', 'Q', 'S', 'S', 'D']);
    expect(slots.map((s) => s.done)).toEqual([true, true, false, false, false, false, false]);
    expect(slots.map((s) => s.today)).toEqual([false, false, false, true, false, false, false]);
    expect(slots.map((s) => s.future)).toEqual([false, false, false, false, true, true, true]);
    expect(slots[0]!.date).toBe('2026-11-30');
  });

  it('progressText e checkinLine: frases curtas, sem culpa; Health Connect vira "Exercício"', () => {
    expect(progressText(week())).toBe('2 de 3 · falta 1');
    expect(progressText(week({ done: 3 }))).toBe('Meta batida · 3 de 3');
    expect(progressText(week({ done: 0 }))).toBe('0 de 3 · falta 3');
    expect(progressText(week({ goal: null, done: 1 }))).toBe('1 treino esta semana');
    expect(progressText(week({ goal: null, done: 2 }))).toBe('2 treinos esta semana');
    expect(checkinLine({ kind: 'forca', effort: 'pesado', minutes: 45 })).toBe('Força · pesado · 45 min');
    expect(checkinLine({ kind: 'esporte', effort: 'limite', minutes: 60 })).toBe('Esporte/Luta · no limite · 60 min');
    expect(checkinLine({ kind: 'health_connect', effort: null, minutes: 30 })).toBe('Exercício (Health Connect) · 30 min');
  });

  it('lembrete de dor: diário local mantém 14 dias; articular hoje E ontem dispara a nota', () => {
    let log: ReturnType<typeof withPain> = {};
    log = withPain(log, today, 'articular');
    expect(articularTwoDaysInARow(log, today)).toBe(false); // só hoje
    log = withPain(log, addDays(today, -1), 'articular');
    expect(articularTwoDaysInARow(log, today)).toBe(true);
    log = withPain(log, today, 'muscular');
    expect(articularTwoDaysInARow(log, today)).toBe(false); // muscular não é articular
    for (let i = 2; i < 20; i++) log = withPain(log, addDays(today, -i), 'muscular');
    expect(Object.keys(log)).toHaveLength(14);
    expect(withPain({ [today]: 'articular' }, today, undefined)).toEqual({});
    expect(DEFAULT_MINUTES).toEqual({ forca: 45, cardio: 45, esporte: 45, caminhada: 30 });
  });
});

describe('checkinView — qual tela o cartão mostra', () => {
  it('com check-in hoje → saved; sem check-in e com descanso lembrado → rest; senão o passo atual', () => {
    const done = week({ days: [{ date: today, kind: 'forca', effort: 'pesado', minutes: 45, id: 't' }] });
    expect(checkinView(done, true, 'detail')).toBe('saved');
    expect(checkinView(week(), true, 'ask')).toBe('rest');
    expect(checkinView(week(), false, 'ask')).toBe('ask');
    expect(checkinView(week(), false, 'detail')).toBe('detail');
  });
});

describe('WorkoutCheckinBody — telas renderizadas', () => {
  it('"Treinou hoje?": 4 tipos + Descanso, tudo com 44px, progresso, bolinhas e atalho da meta', () => {
    const out = body({ view: 'ask' });
    expect(out).toContain('Treinou hoje?');
    for (const k of ['Força', 'Cardio', 'Esporte/Luta', 'Caminhada']) expect(out).toContain(k);
    expect(out).toContain('Descanso');
    expect(out).toContain('2 de 3 · falta 1');
    expect(out).toContain('2 semanas seguidas');
    expect(out).toContain('Meta: 3 por semana');
    expect(out).toContain('aria-label="Tipo de treino"');
    expect(out.match(/class="[^"]*\bh-11\b/g)?.length ?? 0).toBeGreaterThanOrEqual(6);
  });

  it('passo do esforço: 4 esforços, duração pré-preenchida, "Como o corpo está?" recolhido, Salvar desabilitado sem esforço', () => {
    const out = body({ view: 'detail', kind: 'caminhada', minutes: 30, effort: null });
    expect(out).toContain('Caminhada — como foi?');
    for (const e of ['leve', 'moderado', 'pesado', 'no limite']) expect(out).toContain(e);
    expect(out).toContain('aria-label="Duração do treino em minutos"');
    expect(out).toContain('aria-expanded="false"');
    expect(out).not.toContain('Sono bom');
    expect(out).toContain('disabled=""');
    expect(out).not.toContain('Treinou hoje?');

    const open = body({ view: 'detail', kind: 'forca', minutes: 45, effort: 'pesado', showSignals: true, signals: { sleep: 'ruim', pain: 'muscular' } });
    expect(open).toContain('aria-expanded="true"');
    for (const s of ['Sono bom', 'Sono ruim', 'Dor muscular', 'Dor articular', 'Sem dor']) expect(open).toContain(s);
    expect(open).not.toContain('disabled=""'); // com esforço, Salvar habilita
  });

  it('com check-in: "Hoje" + linha do treino, Desfazer, e a nota calma só com dor articular 2 dias seguidos', () => {
    const done = week({ days: [{ date: today, kind: 'forca', effort: 'pesado', minutes: 45, id: 't' }] });
    const out = body({ view: 'saved', week: done, painNote: false });
    expect(out).toContain('Hoje');
    expect(out).toContain('Força · pesado · 45 min');
    expect(out).toContain('Desfazer');
    expect(out).not.toContain(NOTE_ARTICULAR);
    expect(out).not.toContain('Treinou hoje?');
    const note = body({ view: 'saved', week: done, painNote: true });
    expect(note).toContain('role="note"');
    expect(note).toContain(NOTE_ARTICULAR);
    for (const banned of ['pare de treinar', 'proibido', 'liberado', 'repita', 'séries', 'carga']) expect(note.toLowerCase()).not.toContain(banned);
  });

  it('"Bom descanso": sem perguntar de novo, com o caminho de volta e sem culpa', () => {
    const out = body({ view: 'rest' });
    expect(out).toContain('Bom descanso');
    expect(out).toContain('Registrei um treino');
    expect(out).not.toContain('Treinou hoje?');
    expect(out).not.toMatch(/falhou|perdeu|quebrou|zerou|obrigad|deveria/i);
    expect(out).toContain('2 de 3 · falta 1');
  });

  it('atalho da meta some quando pedido; sem meta o texto diz que não acompanha', () => {
    expect(body({ showGoalShortcut: false })).not.toContain('workout-goal');
    const semMeta = body({ week: week({ goal: null, done: 2 }) });
    expect(semMeta).toContain('2 treinos esta semana');
    expect(semMeta).not.toContain('semanas seguidas');
  });

  it('WeekDots: 7 bolinhas com aria-label do progresso e anel em hoje', () => {
    const out = html(<WeekDots week={week()} />);
    expect(out.match(/rounded-full/g)).toHaveLength(7);
    expect(out).toContain('aria-label="Treinos esta semana: 2 de 3 · falta 1. Dias feitos: S, T"');
    expect(out.match(/ring-2/g)).toHaveLength(1);
  });
});

// ── Modo Esportivo ────────────────────────────────────────────────────────────────────────────────
const item = (nameCanonical: string, value: number, refHigh: number, examId: string) => ({
  nameCanonical, unit: 'U/L', refLow: 10, refHigh, firstValue: value, lastValue: value, firstDate: '2026-12-01', lastDate: '2026-12-01',
  pctChange: null, direction: 'up' as const, inRange: value <= refHigh, abnormal: value > refHigh, count: 1,
  points: [{ value, date: '2026-12-01', flag: value > refHigh ? 'HIGH' : 'NORMAL', examId, refLow: 10, refHigh }],
});

describe('Sua semana — Modo Esportivo', () => {
  it('workoutsTile: feito × meta; sem meta mostra só o que fez; pausa não cobra; carregando = "—"', () => {
    expect(workoutsTile(week())).toEqual({ value: '2/3', sub: '2 de 3 · falta 1' });
    expect(workoutsTile(week({ goal: null }))).toEqual({ value: '2', sub: 'treinos · sem meta' });
    expect(workoutsTile(week({ goal: null, done: 1 }))).toEqual({ value: '1', sub: 'treino · sem meta' });
    expect(workoutsTile(week(), true)).toEqual({ value: '2', sub: 'semana de pausa' });
    expect(workoutsTile(null)).toEqual({ value: '—', sub: 'carregando' });
  });

  it('cartão compacto: três números com "de quando", atalhos de 44px para Medições e Composição; sem dado = "—"', () => {
    const at = new Date(Date.now() - 2.5 * 86400000).toISOString(); // 2 dias e meio atrás → "há 2 dias"
    const out = html(<SportsWeekCard week={week()} sleepMin={430} weight={{ value: 78.42, unit: 'kg', at }} onMeasurements={noop} onComposition={noop} onGoal={noop} />);
    expect(out).toContain('Sua semana');
    expect(out).toContain('2/3');
    expect(out).toContain('7h10');
    expect(out).toContain('78,4 kg');
    expect(out).toContain('há 2 dias');
    expect(out).toContain('2 semanas seguidas');
    expect(out).toContain('data-testid="sports-week-medicoes"');
    expect(out).toContain('data-testid="sports-week-composicao"');
    expect(out.match(/class="[^"]*\bh-11\b/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(out).not.toContain('sports-week-goal');

    const vazio = html(<SportsWeekCard week={week({ goal: null, streakWeeks: 0 })} sleepMin={null} weight={null} onMeasurements={noop} onComposition={noop} onGoal={noop} />);
    expect(vazio).toContain('sem dado do celular');
    expect(vazio).toContain('sem registro');
    expect(vazio).toContain('data-testid="sports-week-goal"'); // sem meta: convite para definir
    expect(vazio).not.toContain('semanas seguidas');
  });
});

describe('banner de alertas — etiqueta "treino intenso antes da coleta"', () => {
  const base = { loaded: true, exams: 1, importante: 1, moderada: 0, abnormalTotal: 1, staleWarning: '', worsened: [], substances: [], training: [] };

  it('CK alto no exame em que a pessoa treinou antes da coleta → etiqueta + texto educativo AO LADO do alerta', () => {
    const items = [item('Creatina quinase', 900, 190, 'e1')];
    const out = html(<SportsAlertBanner {...base} items={items} collectionTrainingByExam={{ e1: 'yes' }} />);
    expect(out).toContain('1 marcador');
    expect(out).toContain(TRAINING_BEFORE_COLLECTION_TAG);
    expect(out).toContain('CK com treino intenso antes da coleta'); // chip "📚 Diretriz clínica" (o texto abre ao tocar)
    expect(out).toContain('Diretriz clínica');
    expect(TRAINING_BEFORE_COLLECTION_TEXT).toMatch(/não descarta investigação/);
    expect(TRAINING_BEFORE_COLLECTION_TEXT).toMatch(/urina escura, procure atendimento médico/);
    expect(out).toContain('Ver análise completa');
    expect(out).not.toContain('CK alto · treino recente');
  });

  it('sem treino declarado, resposta "no"/"não lembro", CK normal ou marcador de outro exame → sem a etiqueta (alerta igual)', () => {
    const ck = [item('Creatina quinase', 900, 190, 'e1')];
    for (const map of [undefined, {}, { e1: 'no' }, { e1: 'dont_know' }, { outro: 'yes' }]) {
      const out = html(<SportsAlertBanner {...base} items={ck} collectionTrainingByExam={map} />);
      expect(out, JSON.stringify(map)).toContain('1 marcador');
      expect(out, JSON.stringify(map)).not.toContain(TRAINING_BEFORE_COLLECTION_TAG);
    }
    expect(html(<SportsAlertBanner {...base} items={[item('Creatina quinase', 100, 190, 'e1')]} collectionTrainingByExam={{ e1: 'yes' }} />)).not.toContain(TRAINING_BEFORE_COLLECTION_TAG);
  });

  it('TGO alta também recebe a etiqueta; CK e TGO juntos aparecem os dois no título', () => {
    const both = [item('Creatina quinase', 900, 190, 'e1'), item('TGO', 120, 40, 'e1')];
    const out = html(<SportsAlertBanner {...base} items={both} collectionTrainingByExam={{ e1: 'yes' }} />);
    expect(out).toContain('CK e TGO com treino intenso antes da coleta');
    const soTgo = [item('TGO', 120, 40, 'e1'), item('TGP', 80, 45, 'e1')];
    expect(html(<SportsAlertBanner {...base} items={soTgo} collectionTrainingByExam={{ e1: 'yes' }} />)).toContain('TGO com treino intenso antes da coleta');
  });

  it('sem nada alterado e com treino declarado: linha positiva continua (contexto nunca cria alerta)', () => {
    const out = html(<SportsAlertBanner {...base} importante={0} moderada={0} abnormalTotal={0} items={[item('Creatina quinase', 100, 190, 'e1')]} collectionTrainingByExam={{ e1: 'yes' }} />);
    expect(out).toContain('Marcadores dentro do esperado');
    expect(out).not.toContain(TRAINING_BEFORE_COLLECTION_TAG);
  });
});
