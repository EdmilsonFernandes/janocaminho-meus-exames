// @vitest-environment node
/**
 * Preparar consulta (frente VISIT, 03/12/26) — regras PURAS do resumo da véspera da consulta.
 * O que se trava aqui é o que a pessoa (e o médico) lê: só fatos com data, nenhum verbo de causa,
 * seção vazia não entra no texto, alergia não informada nunca vira "sem alergia", peso em tom neutro.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../config', () => ({ API_URL: 'http://test/api', token: () => 'tok' }));

import {
  ALLERGY_UNREPORTED, PREPARE_FOOTER, PREPARE_NOTICE, SECTION, VISIT_REASONS,
  allergyLine, bpSummary, buildSummaryText, dataDate, dedupeMarkers, emptyPrepareData, fmtDay, fmtHours, habitAverage,
  hasAnyData, headline, isSafeSummaryText, loadPrepareConsult, markerFact, orderQuestions, parseCollections, parseMeds,
  parseMarkers, parseQuestions, pickQuestions, prepareUrls, weightPhrase, weightSummary,
  type PrepareData, type SuggestedQuestion,
} from './prepareConsult';

// Meio-dia UTC: o dia local é o mesmo em qualquer fuso de −11h a +11h (as datas do teste não "pulam").
const EXAM = '2026-11-13T12:00:00.000Z';
const PRIOR = '2026-08-05T12:00:00.000Z';
const day = fmtDay;

const marker = (over: Partial<Record<string, unknown>> = {}) => ({
  nameCanonical: 'COLESTEROL_LDL', name: 'Colesterol LDL', unit: 'mg/dL',
  latest: { examId: 'e1', valueNumeric: 148, valueText: '148', performedAt: EXAM },
  prior: { valueNumeric: 121, valueText: '121', performedAt: PRIOR, unit: 'mg/dL' },
  deltaPct: 22.3, priority: 'importante', trend: 'piorou',
  ...over,
});

const question = (over: Partial<SuggestedQuestion> = {}): SuggestedQuestion => ({
  key: 'K', domain: 'Coração & vasos', title: 'Reavaliar risco cardiovascular',
  question: 'Com meu painel lipídico atual, vale a pena repetir a dosagem em 4–12 semanas?',
  rationale: 'LDL 148 mg/dL', source: 'SBC — Diretriz Brasileira de Prevenção Cardiovascular', timeframe: 'semanas', ...over,
});

const full = (over: Partial<PrepareData> = {}): PrepareData => {
  const groups = dedupeMarkers(parseMarkers([marker()]), parseMarkers([]), parseMarkers([{ name: 'Triglicerídeos', valueText: '210', unit: 'mg/dL', performedAt: EXAM, examId: 'e1', priority: 'moderada' }]));
  return {
    ...emptyPrepareData(),
    patientName: 'Fulano de Tal',
    lastExamAt: EXAM,
    lastExam: { id: 'e1', title: 'Hemograma', performedAt: EXAM },
    ...groups,
    weight: weightSummary([
      { type: 'WEIGHT', value: 93.6, measuredAt: EXAM },
      { type: 'WEIGHT', value: 92.4, measuredAt: PRIOR },
    ], EXAM),
    bp: bpSummary([
      { type: 'BLOOD_PRESSURE', value: 130, valueSecondary: 84, measuredAt: '2026-11-20T12:00:00.000Z' },
      { type: 'BLOOD_PRESSURE', value: 126, valueSecondary: 80, measuredAt: '2026-11-18T12:00:00.000Z' },
      { type: 'BLOOD_PRESSURE', value: 128, valueSecondary: 82, measuredAt: '2026-11-15T12:00:00.000Z' },
    ]),
    steps: habitAverage([1, 2, 3].map((d) => ({ type: 'STEPS', value: 6000 + d, measuredAt: `2026-11-1${d}T12:00:00.000Z` })), 'steps'),
    sleep: habitAverage([1, 2, 3].map((d) => ({ type: 'SLEEP_MINUTES', value: 400, measuredAt: `2026-11-1${d}T12:00:00.000Z` })), 'sleep'),
    meds: [{ id: 'm1', name: 'Losartana', dosage: '50 mg', frequency: '1× ao dia', startedAt: PRIOR }],
    allergies: { has: true, text: 'Dipirona' },
    questions: [
      question({ key: 'A', timeframe: 'rotina', domain: 'Fígado' }),
      question({ key: 'B', timeframe: 'agora', domain: 'Rim', title: 'Avaliar função renal', question: 'Como está minha função renal (filtração/creatinina)?' }),
      question({ key: 'C' }),
      question({ key: 'D', domain: 'Tireoide', title: 'Investigar tireoide' }),
    ],
    collections: [{ id: 'c1', analyteName: 'Hemoglobina glicada', instruction: 'jejum de 8h', dueAt: '2026-12-20T12:00:00.000Z' }],
    ...over,
  };
};

describe('peso — tom neutro, sempre com as duas datas', () => {
  it('subiu/caiu em kg, sem julgamento; a base é a medida do dia do último exame (ou antes dele)', () => {
    const up = weightSummary([
      { type: 'WEIGHT', value: 93.6, measuredAt: EXAM },
      { type: 'WEIGHT', value: 92.4, measuredAt: PRIOR },
    ], EXAM);
    expect(up?.change && weightPhrase(up.change)).toBe('subiu 1,2 kg');
    expect(up?.change?.fromAt).toBe(PRIOR);
    const down = weightSummary([
      { type: 'WEIGHT', value: 92.4, measuredAt: EXAM },
      { type: 'WEIGHT', value: 93.6, measuredAt: PRIOR },
    ], EXAM);
    expect(down?.change && weightPhrase(down.change)).toBe('caiu 1,2 kg');
    // ordem de chegada não importa: mais recente é o peso atual
    const unordered = weightSummary([
      { type: 'WEIGHT', value: 92.4, measuredAt: PRIOR },
      { type: 'WEIGHT', value: 93.6, measuredAt: EXAM },
    ], EXAM);
    expect(unordered?.latestKg).toBe(93.6);
    expect(unordered?.change?.diffKg).toBe(1.2);
  });

  it('sem exame (ou sem medida no dia do exame), a base é a medida anterior de outro dia; sem base, só o peso atual', () => {
    const noExam = weightSummary([{ type: 'WEIGHT', value: 91, measuredAt: '2026-09-01T12:00:00.000Z' }, { type: 'WEIGHT', value: 90, measuredAt: '2026-08-01T12:00:00.000Z' }], null);
    expect(noExam?.change?.fromAt).toBe('2026-08-01T12:00:00.000Z');
    const afterExam = weightSummary([{ type: 'WEIGHT', value: 91, measuredAt: '2026-11-13T12:00:00.000Z' }, { type: 'WEIGHT', value: 90, measuredAt: '2026-09-01T12:00:00.000Z' }], PRIOR);
    expect(afterExam?.change?.fromAt).toBe('2026-09-01T12:00:00.000Z');
    const single = weightSummary([{ type: 'WEIGHT', value: 88, measuredAt: EXAM }], EXAM);
    expect(single).toEqual({ latestKg: 88, latestAt: EXAM, change: null });
    expect(weightSummary([], EXAM)).toBeNull();
    expect(weightSummary([{ type: 'BLOOD_PRESSURE', value: 12, measuredAt: EXAM }], EXAM)).toBeNull();
  });

  it('mesma variação zero não vira frase; medidas no mesmo dia não são "variação"', () => {
    const same = weightSummary([{ type: 'WEIGHT', value: 80, measuredAt: '2026-11-13T18:00:00.000Z' }, { type: 'WEIGHT', value: 79.9, measuredAt: '2026-11-13T12:00:00.000Z' }, { type: 'WEIGHT', value: 80, measuredAt: PRIOR }], EXAM);
    expect(same?.latestKg).toBe(80);
    expect(same?.change).toBeNull();
  });

  it('a frase do peso não carrega seta, emoji nem avaliação', () => {
    const w = full().weight;
    const line = buildSummaryText(w ? { ...emptyPrepareData(), weight: w } : emptyPrepareData());
    const peso = line.split('\n').find((l) => l.startsWith('- Peso')) ?? '';
    expect(peso).toContain('subiu 1,2 kg');
    expect(peso).toContain(`92,4 kg em ${day(PRIOR)} → 93,6 kg em ${day(EXAM)}`);
    expect(peso).not.toMatch(/alerta|sucesso|bom sinal|↑|↓|🟢|🔴|⚠️/);
  });
});

describe('pressão e hábitos — média só com dado suficiente', () => {
  const bp = (n: number) => Array.from({ length: n }, (_, i) => ({ type: 'BLOOD_PRESSURE', value: 120 + i, valueSecondary: 80, measuredAt: `2026-11-${String(10 + i).padStart(2, '0')}T12:00:00.000Z` }));

  it('pressão: média das últimas medidas (mínimo 3, janela 7) com a data da última', () => {
    expect(bpSummary(bp(2))).toBeNull();
    expect(bpSummary(bp(3))).toEqual({ systolic: 121, diastolic: 80, count: 3, lastAt: '2026-11-12T12:00:00.000Z' });
    expect(bpSummary(bp(10))?.count).toBe(7);
    expect(bpSummary([{ type: 'BLOOD_PRESSURE', value: 120, valueSecondary: null, measuredAt: EXAM }])).toBeNull();
  });

  it('passos/sono: um valor por dia, mínimo de 3 dias; minutos de sono viram "6h40"', () => {
    const rows = (type: string) => Array.from({ length: 3 }, (_, i) => ({ type, value: 400 + i, measuredAt: `2026-11-1${i}T12:00:00.000Z` }));
    expect(habitAverage(rows('STEPS').slice(0, 2), 'steps')).toBeNull();
    const steps = habitAverage([...rows('STEPS'), { type: 'STEPS', value: 99999, measuredAt: '2026-11-10T08:00:00.000Z' }], 'steps');
    expect(steps?.days).toBe(3); // 2 medidas no mesmo dia = 1 dia (fica a última do dia — as 12:00, não as 08:00)
    expect(Math.round(steps?.avg ?? 0)).toBe(401);
    expect(habitAverage(rows('SLEEP_MINUTES'), 'sleep')?.kind).toBe('sleep');
    expect(fmtHours(400)).toBe('6h40');
    expect(fmtHours(399)).toBe('6h40');
    expect(fmtHours(65)).toBe('1h05');
  });
});

describe('alergias e remédios', () => {
  it('alergia vazia ou negativa vira "não informadas — confirme" (nunca "sem alergia")', () => {
    expect(allergyLine('Dipirona')).toBe('Alergias: Dipirona');
    expect(allergyLine('Sim, tenho alergia a penicilina')).toBe('Alergias: Penicilina');
    for (const v of [null, undefined, '', '   ', 'não tenho', 'nenhuma conhecida', 'não sei']) {
      expect(allergyLine(v)).toBe(ALLERGY_UNREPORTED);
    }
    expect(ALLERGY_UNREPORTED).toMatch(/não informadas — confirme/);
    expect(ALLERGY_UNREPORTED).not.toMatch(/sem alergia/i);
  });

  it('remédios: só os ativos, com a dose COMO CADASTRADA e desde quando', () => {
    const meds = parseMeds([
      { id: 'b', name: ' Metformina ', dosage: '850 mg', frequency: '2× ao dia', active: true, startedAt: PRIOR },
      { id: 'a', name: 'Losartana', dosage: null, frequency: '', active: true, startedAt: null },
      { id: 'c', name: 'Dipirona', active: false },
      { id: 'd', name: '' },
    ]);
    expect(meds.map((m) => m.name)).toEqual(['Losartana', 'Metformina']);
    expect(meds[0]).toEqual({ id: 'a', name: 'Losartana', dosage: null, frequency: null, startedAt: null });
    expect(meds[1].startedAt).toBe(PRIOR);
  });
});

describe('exames: o que mudou', () => {
  it('cada marcador entra com valor e data; o que já piorou não repete em "melhorou" nem em "fora da faixa"', () => {
    const worse = parseMarkers([marker(), { name: 'Sem valor', latest: {} }, null]);
    expect(worse).toHaveLength(1);
    expect(markerFact(worse[0])).toBe(`148 mg/dL em ${day(EXAM)} (antes 121 mg/dL em ${day(PRIOR)})`);
    const groups = dedupeMarkers(
      parseMarkers([marker()]),
      parseMarkers([marker({ trend: 'melhorou' }), marker({ nameCanonical: 'GLICOSE', name: 'Glicose', latest: { valueNumeric: 96, valueText: '96', performedAt: EXAM }, prior: { valueNumeric: 112, valueText: '112', performedAt: PRIOR }, unit: 'mg/dL' })]),
      parseMarkers([{ name: 'Colesterol LDL', valueText: '148', unit: 'mg/dL', performedAt: EXAM }, { name: 'Triglicerídeos', valueText: '210', unit: 'mg/dL', performedAt: EXAM }]),
    );
    expect(groups.worsened.map((m) => m.name)).toEqual(['Colesterol LDL']);
    expect(groups.improved.map((m) => m.name)).toEqual(['Glicose']);
    expect(groups.attention.map((m) => m.name)).toEqual(['Triglicerídeos']);
  });

  it('valueText já com unidade não duplica a unidade; "null" literal cai no numérico', () => {
    const [a, b] = parseMarkers([
      { name: 'Hemoglobina', unit: 'g/dL', latest: { valueText: '17,1 g/dL', performedAt: EXAM } },
      { name: 'TSH', unit: 'mUI/L', latest: { valueText: 'null', valueNumeric: 2.4, performedAt: EXAM } },
    ]);
    expect(a.value).toBe('17,1 g/dL');
    expect(b.value).toBe('2,4 mUI/L');
  });

  it('unidade mista (nmol/L vs pg/mL) nunca concatena duas unidades e sai de Pioraram para Atenção', () => {
    const testo = {
      nameCanonical: 'TESTOSTERONA_LIVRE', name: 'Testosterona Livre', unit: 'pg/mL',
      latest: { examId: 'e1', valueNumeric: 0.8513, valueText: '0,8513 nmol/L', performedAt: EXAM },
      prior: { valueNumeric: 56.7, valueText: '56,7', performedAt: PRIOR, unit: 'pg/mL' },
      deltaPct: -98.5, priority: 'moderada', trend: 'piorou',
    };
    const b12 = {
      nameCanonical: 'VITAMINA_B12', name: 'Vitamina B12', unit: 'pg/mL',
      latest: { examId: 'e1', valueNumeric: 1077, valueText: '1077', performedAt: EXAM },
      prior: { valueNumeric: 401, valueText: '401', performedAt: PRIOR, unit: 'pg/mL' },
      deltaPct: 168.6, priority: 'moderada', trend: 'piorou',
    };
    const groups = dedupeMarkers(parseMarkers([testo, b12]), [], []);
    expect(groups.worsened).toHaveLength(0);
    expect(groups.attention).toHaveLength(2);
    const tOut = groups.attention.find((m) => m.name === 'Testosterona Livre')!;
    expect(tOut.value).toBe('0,8513 nmol/L');
    expect(tOut.value).not.toContain('pg/mL');
    expect(tOut.unitChanged).toBe(true);
    expect(tOut.deltaPct).toBeNull();
    expect(tOut.contextBadge).toBe('Unidade mudou');
    const bOut = groups.attention.find((m) => m.name === 'Vitamina B12')!;
    expect(bOut.contextBadge).toBe('Verificar reposição');
  });

  it('dúvidas personalizadas entram no resumo copiado', () => {
    const text = buildSummaryText(full(), { reason: 'emagrecimento', customQuestions: ['Posso tomar o remédio à noite?'] });
    expect(text).toContain('Posso tomar o remédio à noite?');
  });
});

describe('perguntas para levar — a escolha do motivo só reordena', () => {
  const qs = [
    question({ key: 'rot-figado', domain: 'Fígado', timeframe: 'rotina' }),
    question({ key: 'sem-coracao', domain: 'Coração & vasos', timeframe: 'semanas' }),
    question({ key: 'sem-glicemia', domain: 'Glicemia & metabolismo', timeframe: 'semanas', title: 'Conversar sobre rastreio de diabetes' }),
    question({ key: 'rot-sangue', domain: 'Sangue', timeframe: 'rotina' }),
    question({ key: 'agora-rim', domain: 'Rim', timeframe: 'agora', title: 'Avaliar função renal' }),
    question({ key: 'sem-tireoide', domain: 'Tireoide', timeframe: 'semanas', title: 'Investigar tireoide' }),
  ];
  const keys = (list: SuggestedQuestion[]) => list.map((q) => q.key);

  it('"Conversar logo" continua em primeiro para QUALQUER motivo', () => {
    for (const r of [...VISIT_REASONS.map((x) => x.key), null]) {
      expect(pickQuestions(qs, r)[0]?.key).toBe('agora-rim');
    }
  });

  it('sem motivo (ou motivo sem afinidade) mantém a ordem do servidor', () => {
    const base = keys(orderQuestions(qs, null));
    expect(base).toEqual(keys(orderQuestions(qs, 'retorno')));
    expect(base).toEqual(keys(orderQuestions(qs, 'alterado')));
    expect(base).toEqual(keys(orderQuestions(qs, 'outro')));
    expect(base.slice(0, 4)).toEqual(['agora-rim', 'sem-coracao', 'sem-glicemia', 'sem-tireoide']); // agora → semanas → rotina
  });

  it('"Emagrecimento/caneta" põe glicemia e metabolismo antes do coração dentro do mesmo prazo; "Check-up" põe sangue antes de fígado', () => {
    expect(keys(pickQuestions(qs, 'emagrecimento'))).toEqual(['agora-rim', 'sem-glicemia', 'sem-coracao']);
    expect(keys(orderQuestions(qs, 'checkup').slice(3))).toEqual(['sem-tireoide', 'rot-sangue', 'rot-figado']);
  });

  it('no máximo 3 e nunca uma pergunta inventada (sem pergunta no payload, não entra)', () => {
    expect(pickQuestions(qs, null)).toHaveLength(3);
    expect(parseQuestions([{ domain: 'X', title: 'sem pergunta' }, { question: '  ' }, null])).toEqual([]);
    expect(parseQuestions([{ question: 'P?', timeframe: 'desconhecido' }])[0]).toMatchObject({ timeframe: 'rotina', title: '' });
  });
});

describe('exames para coletar', () => {
  it('só pendentes, só do paciente selecionado, do prazo mais próximo ao mais longe', () => {
    const items = { items: [
      { id: '3', patientId: 'p1', analyteName: 'TSH', status: 'pending', dueAt: '2027-01-10T12:00:00.000Z' },
      { id: '1', patientId: 'p1', analyteName: 'Hemoglobina glicada', status: 'pending', instruction: 'jejum', dueAt: '2026-12-20T12:00:00.000Z' },
      { id: '2', patientId: 'p2', analyteName: 'Outro paciente', status: 'pending', dueAt: '2026-12-01T12:00:00.000Z' },
      { id: '4', patientId: 'p1', analyteName: 'Já coletado', status: 'collected', dueAt: '2026-12-01T12:00:00.000Z' },
      { id: '5', patientId: 'p1', analyteName: 'Sem prazo', status: 'pending' },
    ] };
    expect(parseCollections(items, 'p1').map((c) => c.id)).toEqual(['1', '3']);
    expect(parseCollections({ items: [] }, 'p1')).toEqual([]);
    expect(parseCollections([], 'p1')).toEqual([]); // corpo do "vazio limpo" offline
  });
});

describe('texto do resumo (Copiar resumo)', () => {
  /** Linhas de fato do texto: cada uma precisa carregar uma data (ou dizer que a data não foi informada). */
  const factLines = (text: string) => text.split('\n').filter((l) => l.startsWith('- ') && !l.startsWith('- Alergias:'));

  it('com tudo: cada seção entra, e cada linha de fato traz uma data', () => {
    const text = buildSummaryText(full(), { reason: 'retorno' });
    expect(text.startsWith(`Resumo para levar à consulta · dados de ${day('2026-11-20T12:00:00.000Z')}`)).toBe(true); // o dado mais recente (pressão de 20/11)
    expect(text).toContain('Paciente: Fulano de Tal');
    expect(text).toContain('Motivo da consulta: Retorno');
    for (const title of [SECTION.exams, SECTION.body, SECTION.meds, SECTION.questions, SECTION.collections]) expect(text).toContain(title);
    for (const line of factLines(text)) expect(line, line).toMatch(/\d{2}\/\d{2}\/\d{4}|não informada/);
    expect(text).toContain(`- Colesterol LDL — 148 mg/dL em ${day(EXAM)} (antes 121 mg/dL em ${day(PRIOR)})`);
    expect(text).toContain(`- Peso: subiu 1,2 kg — 92,4 kg em ${day(PRIOR)} → 93,6 kg em ${day(EXAM)}`);
    expect(text).toContain(`- Pressão: média 128/82 mmHg das últimas 3 medidas (última em ${day('2026-11-20T12:00:00.000Z')})`);
    expect(text).toContain('- Passos: média de 6.002 por dia, em 3 dias registrados');
    expect(text).toContain('- Sono: média de 6h40 por noite, em 3 noites registradas');
    expect(text).toContain(`- Losartana — 50 mg — 1× ao dia — desde ${day(PRIOR)}`);
    expect(text).toContain('- Alergias: Dipirona');
    expect(text).toContain(`- Hemoglobina glicada — até ${day('2026-12-20T12:00:00.000Z')} · jejum de 8h`);
    expect(text).toContain('Mudanças no mesmo período não provam causa — alimentação, remédios, sono e genética também contam.');
    expect(text).toContain(PREPARE_FOOTER);
    expect(text.trim().endsWith(PREPARE_FOOTER)).toBe(true);
    // perguntas: 3, numeradas, "agora" primeiro
    const numbered = text.split('\n').filter((l) => /^\d\. /.test(l));
    expect(numbered).toHaveLength(3);
    expect(numbered[0]).toContain('função renal');
  });

  it('sem causalidade, sem diagnóstico, sem "parcial"', () => {
    const text = buildSummaryText(full(), { reason: 'checkup' }) + buildSummaryText(full({ allergies: { has: false, text: '' } }));
    expect(isSafeSummaryText(text)).toBe(true);
    expect(text).not.toMatch(/\bparcial\b/i);
    expect(text).not.toMatch(/diagn[óo]stic|você está|você tem|suspender|reduzir a dose|aumentar a dose/i);
    // a trava pega mesmo uma frase causal colada no meio
    expect(isSafeSummaryText('O peso caiu porque você parou de comer pão.')).toBe(false);
    expect(isSafeSummaryText('A glicemia caiu devido à caneta.')).toBe(false);
    expect(isSafeSummaryText(PREPARE_NOTICE)).toBe(true); // o aviso fixo ("não provam causa") não é frase causal
  });

  it('seção sem dado simplesmente não entra (nada de seção vazia ou "parcial")', () => {
    const d = full({ weight: null, bp: null, steps: null, sleep: null, questions: [], collections: [], improved: [], attention: [], meds: [] });
    const text = buildSummaryText(d);
    expect(text).not.toContain(SECTION.body);
    expect(text).not.toContain(SECTION.questions);
    expect(text).not.toContain(SECTION.collections);
    expect(text).not.toContain('Melhoraram:');
    expect(text).not.toContain('Pedem atenção');
    expect(text).not.toContain('Motivo da consulta');
    expect(text).toContain(SECTION.exams);
    expect(text).toContain(SECTION.meds); // a linha de alergia nunca falta
    expect(text).toContain('- Alergias: Dipirona');
    expect(text).not.toContain('Peso:');
  });

  it('alergia vazia vira "não informadas — confirme" no texto', () => {
    const text = buildSummaryText(full({ allergies: { has: false, text: '' } }));
    expect(text).toContain(`- ${ALLERGY_UNREPORTED}`);
    expect(text).not.toContain('Dipirona');
  });

  it('cabeçalho: dados de <data do último exame ou medição>; sem data, só o título', () => {
    expect(headline(full())).toBe(`Resumo para levar à consulta · dados de ${day('2026-11-20T12:00:00.000Z')}`);
    expect(dataDate(full({ lastExamAt: null }))).toBe('2026-11-20T12:00:00.000Z');
    expect(headline(emptyPrepareData())).toBe('Resumo para levar à consulta');
    expect(headline(full({ lastExamAt: 'data inválida' }))).toBe(`Resumo para levar à consulta · dados de ${day('2026-11-20T12:00:00.000Z')}`);
  });
});

// ───────────── carga: composição das APIs que já existem ─────────────
const res = (body: unknown, ok = true, status = 200) => ({ ok, status, json: async () => body }) as unknown as Response;

function mockFetch(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const fn = (async (url: string) => {
    calls.push(String(url));
    const hit = Object.entries(routes).find(([k]) => String(url).includes(k));
    if (!hit) return res({}, false, 404);
    const v = hit[1];
    if (v instanceof Error) throw v;
    if (typeof v === 'number') return res({ error: 'x' }, false, v);
    return res(v);
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const ROUTES: Record<string, unknown> = {
  'dashboard-summary': {
    exams: { total: 3, lastExamAt: EXAM },
    health: { worsening: [marker()], improving: [], attention: [], clinicalActions: [{ domain: 'Rim', title: 'Avaliar função renal', question: 'Como está minha função renal?', rationale: 'creatinina', source: 'KDIGO', timeframe: 'agora' }] },
    me: { id: 'p1', fullName: 'Fulano de Tal' },
  },
  '/exams?': [{ id: 'e1', title: 'Hemograma', performedAt: EXAM, status: 'EXTRACTED' }, { id: 'e0', title: 'Antigo', performedAt: PRIOR, status: 'EXTRACTED' }],
  'type=WEIGHT': [{ type: 'WEIGHT', value: 93.6, measuredAt: EXAM }, { type: 'WEIGHT', value: 92.4, measuredAt: PRIOR }],
  'type=BLOOD_PRESSURE': [{ type: 'BLOOD_PRESSURE', value: 130, valueSecondary: 84, measuredAt: '2026-11-20T12:00:00.000Z' }],
  'type=STEPS': [],
  'type=SLEEP_MINUTES': [{ type: 'SLEEP_MINUTES', value: 400, measuredAt: '2026-11-10T12:00:00.000Z' }],
  '/medications?': [{ id: 'm1', name: 'Losartana', dosage: '50 mg', active: true, startedAt: PRIOR }],
  '/patients/p1': { id: 'p1', fullName: 'Fulano de Tal', allergies: 'Dipirona' },
  'collection-checklist': { items: [{ id: 'c1', patientId: 'p1', analyteName: 'Hemoglobina glicada', status: 'pending', dueAt: '2026-12-20T12:00:00.000Z' }] },
};

describe('loadPrepareConsult — 9 fontes em paralelo, cada uma falha sozinha', () => {
  it('chama só APIs que já existem, do paciente selecionado, com o token', async () => {
    const { fn, calls } = mockFetch(ROUTES);
    const d = await loadPrepareConsult({ patientId: 'p1', fetchFn: fn, token: 'tok', apiUrl: 'http://test/api' });
    expect(calls).toHaveLength(9);
    const urls = prepareUrls('http://test/api', 'p1');
    expect(calls.sort()).toEqual(Object.values(urls).sort());
    expect(urls.checklist).toBe('http://test/api/collection-checklist');
    expect(urls.bp).toContain('type=BLOOD_PRESSURE&_start=0&_end=14');
    expect(urls.meds).toContain('active=true');
    expect(d.patientName).toBe('Fulano de Tal');
    expect(d.lastExamAt).toBe(EXAM);
    expect(d.lastExam?.id).toBe('e1'); // o último exame LIDO e datado
    expect(d.worsened.map((m) => m.name)).toEqual(['Colesterol LDL']);
    expect(d.questions.map((q) => q.domain)).toEqual(['Rim']);
    expect(d.weight?.change && weightPhrase(d.weight.change)).toBe('subiu 1,2 kg');
    expect(d.bp).toBeNull(); // 1 medida não é média
    expect(d.steps).toBeNull();
    expect(d.sleep).toBeNull(); // 1 noite não é média
    expect(d.meds.map((m) => m.name)).toEqual(['Losartana']);
    expect(d.allergies).toEqual({ has: true, text: 'Dipirona' });
    expect(d.collections.map((c) => c.analyteName)).toEqual(['Hemoglobina glicada']);
    expect(hasAnyData(d)).toBe(true);
  });

  it('uma fonte que falha (500) ou que o fetch quebra deixa só a seção dela vazia', async () => {
    const { fn } = mockFetch({ ...ROUTES, 'type=WEIGHT': 500, '/medications?': new Error('offline'), '/patients/p1': 403 });
    const d = await loadPrepareConsult({ patientId: 'p1', fetchFn: fn, token: 'tok', apiUrl: 'http://test/api' });
    expect(d.weight).toBeNull();
    expect(d.meds).toEqual([]);
    expect(d.allergies).toEqual({ has: false, text: '' }); // não informada — nunca "sem alergia"
    expect(d.worsened).toHaveLength(1);
    expect(d.collections).toHaveLength(1);
  });

  it('offline (vazio limpo do fetch-cache: lista onde se esperava objeto) não quebra e vira resumo vazio', async () => {
    const empty: unknown[] & { items?: unknown[] } = Object.assign([], {});
    const { fn } = mockFetch({ '': empty });
    const d = await loadPrepareConsult({ patientId: 'p1', fetchFn: fn, token: 'tok', apiUrl: 'http://test/api' });
    expect(d).toEqual(emptyPrepareData());
    expect(hasAnyData(d)).toBe(false);
  });

  it('sem paciente ou sem token não chama nada', async () => {
    const { fn, calls } = mockFetch(ROUTES);
    expect(await loadPrepareConsult({ patientId: null, fetchFn: fn, token: 'tok' })).toEqual(emptyPrepareData());
    expect(await loadPrepareConsult({ patientId: 'p1', fetchFn: fn, token: null })).toEqual(emptyPrepareData());
    expect(calls).toHaveLength(0);
  });

  it('sem exame datado, "Abrir página para o médico" fica sem alvo (lastExam null) e o cabeçalho cai na medição', async () => {
    const { fn } = mockFetch({ ...ROUTES, '/exams?': [{ id: 'e9', title: 'Sem data', performedAt: null }], 'dashboard-summary': { exams: { lastExamAt: null }, health: null } });
    const d = await loadPrepareConsult({ patientId: 'p1', fetchFn: fn, token: 'tok', apiUrl: 'http://test/api' });
    expect(d.lastExamAt).toBeNull();
    expect(d.lastExam?.id).toBe('e9'); // sem data ainda é o último exame lido (a página do médico aceita "s/d")
    expect(dataDate(d)).toBe(EXAM); // o cabeçalho cai na data da medição mais recente (peso)
  });
});
