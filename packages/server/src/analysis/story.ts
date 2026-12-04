/**
 * HISTÓRIA DA SAÚDE EM 3 LENTES — semana, mês e ano (plano de evolução 03/12/26, frente STORY).
 *
 * Rota: GET /patients/:id/story?lens=week|month|year (routes/panorama.routes.ts).
 *
 * O que é: a pessoa enxerga a própria jornada como um filme, não como fotos soltas. Cada lente é
 * uma sequência de cartões determinísticos — ZERO IA, zero crédito — montados a partir do que o
 * servidor já tem (diário, medições, Health Connect, Canetas & Doses, exames, consultas, remédios,
 * o "o que mudou" do Panorama e o estado de marcadores do health-state).
 *
 * ─── Contrato (o app lê exatamente isto) ───
 * interface StoryCard {
 *   id: string;                 // estável dentro da lente (ex.: 'week_sleep')
 *   kind: 'summary' | 'sleep' | 'steps' | 'weight' | 'pen' | 'blood_pressure' | 'exams' | 'diary'
 *       | 'meds' | 'changes' | 'retro' | 'improved' | 'followup' | 'share' | 'empty';
 *   title: string;              // pt-BR, pronto para a tela
 *   text: string;               // 1–3 linhas, linguagem humana
 *   tone: 'ok' | 'info' | 'warn' | 'neutral';
 *   facts?: { label: string; value: string; date?: string }[];   // os números, cada um com a data
 *   series?: { at: string; v: number }[];                       // linha (peso, pressão, sono…) p/ o gráfico
 *   unit?: string;              // unidade da série
 *   action?: { label: string; route?: string; copyText?: string };
 *                               // route = tela que resolve; copyText = o botão copia (levar ao médico)
 * }
 * interface StoryLensResult {
 *   lens: 'week' | 'month' | 'year';
 *   available: boolean;         // false = não há dado mínimo → `reason` + 1 cartão 'empty' com a ação
 *   reason: string | null;
 *   period: { from: string; to: string; label: string };  // janela (ISO) e o rótulo "de quando"
 *   cards: StoryCard[];         // disponível: 1 cartão de resumo + os que têm dado; indisponível: 1 'empty'
 * }
 * (+ patientId e generatedAt na resposta da rota.)
 *
 * ─── Regras guardadas aqui ───
 *  - Dado mínimo por lente: semana ≥ 3 registros em 7 dias (diário, medição manual, dia com Health
 *    Connect, aplicação de caneta); mês ≥ 1 exame OU ≥ 3 medições; ano ≥ 2 exames organizados.
 *  - Mês/ano "com história": se o mês (ou ano) corrente ainda não tem dado mínimo, a lente conta o
 *    anterior — `period.label` diz de qual mês/ano é ("Novembro de 2026" ≠ "Dezembro · até hoje").
 *  - Anti-culpa: semana sem registro NÃO vira bronca nem zera sequência — vira convite em 1 linha.
 *  - Todo dado diz de quando é: cada fato tem `date`; cada cartão nomeia o dia no texto.
 *  - Nenhuma regra clínica nova: "o que mudou" vem do Panorama (analysis/panorama.ts) e "voltou à
 *    faixa"/"fora da faixa" vem do health-state (computeMarkerState). Aqui só se CONTA o que aconteceu.
 *  - Sem julgamento: peso não é "bom/ruim"; sono/passos a menos são tom `info`, nunca `warn`.
 *  - Dias são no fuso do usuário (America/Sao_Paulo), sem offset chumbado (via Intl).
 *  - Exames com CPF divergente ficam fora (mesmo filtro do health-state: `isCpfMismatch`, em código).
 *  - Carregador com `select` explícito; fonte opcional que falha (tabela de caneta ainda ausente,
 *    consulta, atividade) vira "sem dado" dessa fonte, nunca 500.
 */
import type { PanoramaChange } from '@meus-exames/shared';
import { prisma } from '../prisma';
import { buildActivitySummary, type MetricSummary } from './activity-summary';
import { buildPanorama, hasUnavailableArea } from './panorama';
import { getCachedPanorama } from './hs-cache';
import { buildMarkerState, type MarkerState } from './health-state';
import { prettyMarker } from './retest';
import { symptomLabel } from './daily-log-utils';
import { isExcludedByIdentity } from '../utils/examIdentity';

// ───────────────────────── contrato ─────────────────────────
export type StoryLens = 'week' | 'month' | 'year';
export const STORY_LENSES: readonly StoryLens[] = ['week', 'month', 'year'];
export const isStoryLens = (v: unknown): v is StoryLens => typeof v === 'string' && (STORY_LENSES as readonly string[]).includes(v);

export type StoryTone = 'ok' | 'info' | 'warn' | 'neutral';
export type StoryCardKind =
  | 'summary' | 'sleep' | 'steps' | 'weight' | 'pen' | 'blood_pressure' | 'exams' | 'diary'
  | 'meds' | 'changes' | 'retro' | 'improved' | 'followup' | 'share' | 'empty';

export interface StoryFact { label: string; value: string; date?: string }
export interface StoryAction { label: string; route?: string; copyText?: string }
export interface StoryPoint { at: string; v: number }
export interface StoryCard {
  id: string;
  kind: StoryCardKind;
  title: string;
  text: string;
  tone: StoryTone;
  facts?: StoryFact[];
  series?: StoryPoint[];
  unit?: string;
  action?: StoryAction;
}
export interface StoryPeriod { from: string; to: string; label: string }
export interface StoryLensResult {
  lens: StoryLens;
  available: boolean;
  reason: string | null;
  period: StoryPeriod;
  cards: StoryCard[];
}
export interface StoryResponse extends StoryLensResult { patientId: string; generatedAt: string }

/** Dado mínimo por lente. */
export const WEEK_MIN_RECORDS = 3;
export const MONTH_MIN_MEASUREMENTS = 3;
export const YEAR_MIN_EXAMS = 2;
/** Teto de fatos por cartão (lista legível no celular). */
export const MAX_FACTS = 6;
export const MAX_YEAR_IMPROVED = 2;
export const MAX_YEAR_ATTENTION = 5;

/** Rotas da SPA para onde um cartão leva (caminhos internos, sempre começando por "/"). */
export const STORY_ROUTES = {
  weight: '/medicoes',
  diary: '/diario',
  pen: '/canetas-doses',
  examCreate: '/exams/create',
  exams: '/exams',
  meds: '/medicamentos',
  altered: '/alterados',
  reminders: '/lembretes',
  timeline: '/linha-do-tempo',
  bpHistory: '/medicoes/historico/BLOOD_PRESSURE',
} as const;

// ───────────────────────── fuso e datas ─────────────────────────
export const USER_TZ = 'America/Sao_Paulo';
const DAY_MS = 86_400_000;
const pad2 = (n: number): string => String(n).padStart(2, '0');
const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MONTHS_LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const WEEKDAYS_SHORT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** Partes do relógio de parede num fuso (via Intl — sem offset chumbado; o app usa o fuso de SP). */
export function wallParts(d: Date, tz: string = USER_TZ): { year: number; month: number; day: number; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(d);
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? '0');
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute') };
}

/** 'YYYY-MM-DD' da data no fuso do usuário (o dia da pessoa, não o do servidor UTC). */
export const dayKeyOf = (d: Date, tz: string = USER_TZ): string => {
  const p = wallParts(d, tz);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
};

/** Instante em que um dia ('YYYY-MM-DD' no fuso) começa. */
export function zonedDayStart(dayKey: string, tz: string = USER_TZ): Date {
  const [y, m, d] = dayKey.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, 0, 0, 0);
  // Offset (ms) do fuso num instante: relógio de parede − UTC.
  const offsetAt = (t: number): number => {
    const p = wallParts(new Date(t), tz);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(t / 60_000) * 60_000;
  };
  const first = wall - offsetAt(wall);
  return new Date(wall - offsetAt(first)); // refina na fronteira de horário de verão
}

/** Desloca uma chave de dia ('YYYY-MM-DD') N dias (negativo = para trás). */
export const shiftDayKey = (key: string, deltaDays: number): string => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + deltaDays * DAY_MS).toISOString().slice(0, 10);
};

/** 'YYYY-MM' de uma data no fuso. */
export const monthKeyOf = (d: Date, tz: string = USER_TZ): string => {
  const p = wallParts(d, tz);
  return `${p.year}-${pad2(p.month)}`;
};

/** As `n` chaves de dia terminando hoje no fuso, da mais antiga para a mais recente. */
export function lastDayKeys(n: number, now: Date, tz: string = USER_TZ): string[] {
  const today = dayKeyOf(now, tz);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(shiftDayKey(today, -i));
  return out;
}

interface Day { key: string; y: number; m: number; d: number; dow: number }
const dayOf = (d: Date, tz: string): Day => {
  const key = dayKeyOf(d, tz);
  const [y, m, dd] = key.split('-').map(Number);
  return { key, y, m, d: dd, dow: new Date(Date.UTC(y, m - 1, dd)).getUTCDay() };
};
/** "qui 27 nov" — dia com o dia da semana, no fuso do usuário. */
export const fmtDay = (d: Date, tz: string = USER_TZ): string => {
  const x = dayOf(d, tz);
  return `${WEEKDAYS_SHORT[x.dow]} ${x.d} ${MONTHS_SHORT[x.m - 1]}`;
};
/** "27/11/2026". */
export const fmtFull = (d: Date, tz: string = USER_TZ): string => {
  const x = dayOf(d, tz);
  return `${pad2(x.d)}/${pad2(x.m)}/${x.y}`;
};
/** "novembro" — nome do mês de uma chave 'YYYY-MM'. */
export const monthLong = (key: string): string => MONTHS_LONG[Number(key.slice(5, 7)) - 1];
/** "Novembro de 2026" — rótulo do período (com inicial maiúscula). */
const monthLabel = (key: string): string => `${monthLong(key).charAt(0).toUpperCase()}${monthLong(key).slice(1)} de ${key.slice(0, 4)}`;

// ───────────────────────── números ─────────────────────────
/** pt-BR: "81,5", "7", "0,4". Sem zero à direita. */
export const fmtNum = (v: number, dec = 1): string => {
  let s = v.toFixed(dec);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s.replace('.', ',');
};
/** Inteiro com separador de milhar: "6.400". */
export const fmtInt = (v: number): string => Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
/** Com sinal: "+25", "-0,4" (hífen simples: lido por leitores de tela e colável). */
export const fmtSigned = (v: number, dec = 1, unit = ''): string => `${v > 0 ? '+' : v < 0 ? '-' : ''}${fmtNum(Math.abs(v), dec)}${unit ? ` ${unit}` : ''}`;
/** Inteiro com sinal e separador de milhar: "+1.200", "-2.000". */
export const fmtSignedInt = (v: number): string => `${v > 0 ? '+' : v < 0 ? '-' : ''}${fmtInt(Math.abs(v))}`;
/** Minutos → "45 min", "7 h", "7 h 10". */
export const fmtDuration = (minutes: number): string => {
  const total = Math.round(minutes);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${pad2(m)}` : `${h} h`;
};
const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);
/** "A e B", "A, B e C" — nomes já formatados. */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
}

// ───────────────────────── peças comuns ─────────────────────────
const emptyCard = (id: string, title: string, text: string, action: StoryAction): StoryCard => ({ id, kind: 'empty', title, text, tone: 'neutral', action });
const iso = (d: Date): string => d.toISOString();
const avgOf = (a: number[]): number | null => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
const round1 = (v: number): number => Math.round(v * 10) / 10;
const topSymptoms = (rows: { symptoms: string[] }[], max: number): [string, number][] => {
  const by = new Map<string, number>();
  for (const r of rows) for (const s of new Set(r.symptoms)) by.set(s, (by.get(s) ?? 0) + 1);
  return [...by.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max);
};

interface WeightPoint { v: number; at: Date }
interface BpPoint { sys: number; dia: number; at: Date }
interface ExamRow { title: string; performedAt: Date | null; createdAt: Date }

/**
 * Cartão de linha de peso (semana/mês/ano): primeiro, último, variação e a série para o gráfico.
 * `lead` escreve a frase com o primeiro, o último e o delta (último − primeiro).
 * Um ponto só (sem anterior para comparar): só o registro — nunca uma "variação" de 0 inventada.
 */
function weightCard(id: string, title: string, points: WeightPoint[], lead: (first: WeightPoint, last: WeightPoint, delta: number) => string, opts: { firstLabel?: string; count?: number; solo?: (last: WeightPoint) => string } = {}): StoryCard | null {
  if (!points.length) return null;
  const last = points[points.length - 1];
  const count = opts.count ?? points.length;
  const action: StoryAction = { label: 'Registrar peso', route: STORY_ROUTES.weight };
  if (points.length < 2) {
    return {
      id, kind: 'weight', title, tone: 'info',
      text: opts.solo ? opts.solo(last) : `Única medição do período: ${fmtNum(last.v, 1)} kg (${fmtDay(last.at)}).`,
      facts: [{ label: 'Último registro', value: `${fmtNum(last.v, 1)} kg`, date: iso(last.at) }, { label: 'Registros no período', value: String(count) }],
      action,
    };
  }
  const first = points[0];
  const delta = round1(last.v - first.v);
  return {
    id, kind: 'weight', title, text: lead(first, last, delta), tone: 'info',
    facts: [
      { label: opts.firstLabel ?? 'Primeiro registro', value: `${fmtNum(first.v, 1)} kg`, date: iso(first.at) },
      { label: 'Último registro', value: `${fmtNum(last.v, 1)} kg`, date: iso(last.at) },
      { label: 'Variação', value: fmtSigned(delta, 1, 'kg') },
      { label: 'Registros no período', value: String(count) },
    ],
    series: points.map((p) => ({ at: iso(p.at), v: p.v })), unit: 'kg',
    action,
  };
}

/** Cartão de pressão (semana/mês): última aferição, média e a série da sistólica. NUNCA julga o valor. */
function bpCard(id: string, title: string, points: BpPoint[], periodPhrase: string): StoryCard | null {
  if (!points.length) return null;
  const last = points[points.length - 1];
  const sys = avgOf(points.map((p) => p.sys))!;
  const dia = avgOf(points.map((p) => p.dia))!;
  const avgText = `${Math.round(sys)}/${Math.round(dia)} mmHg`;
  return {
    id, kind: 'blood_pressure', title, tone: 'info',
    text: `Última aferição ${last.sys}/${last.dia} mmHg (${fmtDay(last.at)}). Média ${periodPhrase}: ${avgText} em ${points.length} ${plural(points.length, 'aferição', 'aferições')}.`,
    facts: [
      { label: 'Última aferição', value: `${last.sys}/${last.dia} mmHg`, date: iso(last.at) },
      { label: `Média ${periodPhrase}`, value: avgText },
      { label: 'Aferições', value: String(points.length) },
    ],
    series: points.map((p) => ({ at: iso(p.at), v: p.sys })), unit: 'mmHg',
    action: { label: 'Ver histórico de pressão', route: STORY_ROUTES.bpHistory },
  };
}

// ═══════════════════════════ SEMANA ═══════════════════════════
export interface WeekDiaryRow { date: string; mood: number | null; energy: number | null; symptoms: string[] }
export interface WeekStoryInput {
  now: Date;
  /** Os 7 dias da janela no fuso do usuário, do mais antigo ao de hoje. */
  dayKeys: string[];
  diary: WeekDiaryRow[];
  /** Pesos registrados na janela, em ordem. */
  weight: WeightPoint[];
  /** Última medição de peso ANTES da janela (para a variação da semana). */
  weightBefore: WeightPoint | null;
  bloodPressure: BpPoint[];
  /** Medições manuais na janela (peso, pressão, glicemia…), uma por linha. */
  manualMeasurements: number;
  /** Dias da janela com algum dado sincronizado do Health Connect. */
  hcDays: number;
  activity: { sleep: MetricSummary | null; steps: MetricSummary | null } | null;
  penApplications: { at: Date; mg: number | null }[];
  exams: ExamRow[];
  consults: { at: Date; doctor: string; specialty: string | null; status: string }[];
}

/** Registros na semana = diário + medições manuais + dias com Health Connect + aplicações de caneta. */
export const weekRecordCount = (i: Pick<WeekStoryInput, 'diary' | 'manualMeasurements' | 'hcDays' | 'penApplications'>): number =>
  i.diary.length + i.manualMeasurements + i.hcDays + i.penApplications.length;

const weekLabel = (keys: string[]): string => {
  const [a, b] = [keys[0], keys[keys.length - 1]].map((k) => { const [, m, d] = k.split('-').map(Number); return { m, d }; });
  return a.m === b.m ? `${a.d} a ${b.d} de ${MONTHS_LONG[a.m - 1]}` : `${a.d} de ${MONTHS_LONG[a.m - 1]} a ${b.d} de ${MONTHS_LONG[b.m - 1]}`;
};

interface DiffText { part: string; sentence: string; dir: -1 | 0 | 1 }
/** Sono: "25 min a mais que a semana anterior (6 h 45)". Menos de 10 min = mesmo ritmo. */
function sleepDiffText(avg: number, prev: number): DiffText {
  const d = avg - prev;
  if (Math.abs(d) < 10) return { part: 'sono no mesmo ritmo', sentence: `no mesmo ritmo da semana anterior (${fmtDuration(prev)})`, dir: 0 };
  if (d > 0) return { part: `sono ${fmtSigned(d, 0, 'min')} por noite`, sentence: `${fmtDuration(d)} a mais que a semana anterior (${fmtDuration(prev)})`, dir: 1 };
  return { part: `sono ${fmtSigned(d, 0, 'min')} por noite`, sentence: `${fmtDuration(-d)} a menos que a semana anterior (${fmtDuration(prev)})`, dir: -1 };
}
/** Passos: menos de 10% de diferença = mesmo ritmo. */
function stepsDiffText(avg: number, prev: number): DiffText {
  const d = avg - prev;
  const pct = prev > 0 ? (d / prev) * 100 : 0;
  if (Math.abs(pct) < 10) return { part: 'passos no mesmo ritmo', sentence: `no mesmo ritmo da semana anterior (${fmtInt(prev)} por dia)`, dir: 0 };
  if (d > 0) return { part: `passos ${fmtSignedInt(Math.round(d))} por dia`, sentence: `${fmtInt(d)} passos a mais por dia que a semana anterior (${fmtInt(prev)})`, dir: 1 };
  return { part: `passos ${fmtSignedInt(Math.round(d))} por dia`, sentence: `${fmtInt(-d)} passos a menos por dia que a semana anterior (${fmtInt(prev)})`, dir: -1 };
}

/** Lente da semana. PURA — teste direto com fixtures. */
export function buildWeekStory(i: WeekStoryInput): StoryLensResult {
  const from = zonedDayStart(i.dayKeys[0]);
  const period: StoryPeriod = { from: iso(from), to: iso(i.now), label: weekLabel(i.dayKeys) };
  const records = weekRecordCount(i);

  if (records < WEEK_MIN_RECORDS) {
    const none = records === 0;
    const missing = WEEK_MIN_RECORDS - records;
    return {
      lens: 'week', available: false, period,
      reason: none
        ? 'Sem registros esta semana — nada de errado nisso.'
        : `${records} ${plural(records, 'registro', 'registros')} esta semana — com ${WEEK_MIN_RECORDS} a semana ganha um resumo.`,
      cards: [emptyCard(
        'week_empty',
        none ? 'Sem registros esta semana' : `${records} ${plural(records, 'registro', 'registros')} esta semana`,
        none
          ? 'Tudo bem — quando quiser, anotar o peso ou como você se sente leva 15 segundos e a semana ganha um resumo.'
          : `Quase lá: mais ${missing} ${plural(missing, 'registro', 'registros')} (peso, pressão ou diário) e o resumo da semana aparece.`,
        { label: 'Registrar peso', route: STORY_ROUTES.weight },
      )],
    };
  }

  // ── resumo: as peças que existem, em uma frase
  const parts: string[] = [];
  let worsened = false;
  const sleep = i.activity?.sleep ?? null;
  const steps = i.activity?.steps ?? null;
  const sleepAvg = sleep && sleep.avg7 != null ? sleep.avg7 : null;
  const sleepPrev = sleep && sleep.prevAvg30 != null ? sleep.prevAvg30 : null;
  const stepsAvg = steps && steps.avg7 != null ? steps.avg7 : null;
  const stepsPrev = steps && steps.prevAvg30 != null ? steps.prevAvg30 : null;
  const sleepDiff = sleepAvg != null && sleepPrev != null ? sleepDiffText(sleepAvg, sleepPrev) : null;
  const stepsDiff = stepsAvg != null && stepsPrev != null ? stepsDiffText(stepsAvg, stepsPrev) : null;
  if (sleepDiff) { parts.push(sleepDiff.part); if (sleepDiff.dir < 0) worsened = true; }
  else if (sleepAvg != null) parts.push(`sono de ${fmtDuration(sleepAvg)} por noite`);
  if (stepsDiff) { parts.push(stepsDiff.part); if (stepsDiff.dir < 0) worsened = true; }
  else if (stepsAvg != null) parts.push(`${fmtInt(stepsAvg)} passos por dia`);
  const noSymptomDays = i.diary.filter((r) => r.symptoms.length === 0).length;
  if (i.diary.length) parts.push(noSymptomDays ? `${noSymptomDays} ${plural(noSymptomDays, 'dia sem sintomas', 'dias sem sintomas')}` : `${i.diary.length} ${plural(i.diary.length, 'dia de diário', 'dias de diário')}`);
  const wLast = i.weight[i.weight.length - 1] ?? null;
  const wRef = i.weight.length >= 2 ? i.weight[0] : i.weightBefore;
  if (wLast && wRef) parts.push(`peso ${fmtSigned(round1(wLast.v - wRef.v), 1, 'kg')}`);
  else if (wLast) parts.push(`peso ${fmtNum(wLast.v, 1)} kg`);
  if (i.penApplications.length) parts.push(`${i.penApplications.length} ${plural(i.penApplications.length, 'aplicação da caneta', 'aplicações da caneta')}`);

  const title = !parts.length ? 'Sua semana registrada' : worsened ? 'Semana com mudanças' : 'Semana estável';
  const cards: StoryCard[] = [{
    id: 'week_summary', kind: 'summary', title, tone: worsened ? 'info' : 'ok',
    text: parts.length ? `${parts.join(', ')}.` : `${records} ${plural(records, 'registro', 'registros')} esta semana.`,
    facts: [
      { label: 'Registros na semana', value: String(records) },
      { label: 'Diário', value: `${i.diary.length} ${plural(i.diary.length, 'dia', 'dias')}` },
      ...(i.hcDays ? [{ label: 'Dias com Health Connect', value: String(i.hcDays) }] : []),
      ...(i.manualMeasurements ? [{ label: 'Medições manuais', value: String(i.manualMeasurements) }] : []),
      ...(i.penApplications.length ? [{ label: 'Caneta', value: String(i.penApplications.length) }] : []),
    ],
  }];

  if (sleepAvg != null && sleep) {
    const nights = sleep.series7.length;
    const lastPoint = sleep.series7[sleep.series7.length - 1];
    cards.push({
      id: 'week_sleep', kind: 'sleep', title: 'Sono', tone: sleepDiff && sleepDiff.dir < 0 ? 'info' : 'ok',
      text: sleepDiff
        ? `Você dormiu em média ${fmtDuration(sleepAvg)} por noite (${nights} ${plural(nights, 'noite registrada', 'noites registradas')}) — ${sleepDiff.sentence}.`
        : `Você dormiu em média ${fmtDuration(sleepAvg)} por noite (${nights} ${plural(nights, 'noite registrada', 'noites registradas')}). A semana anterior ainda não tem sono para comparar.`,
      facts: [
        { label: 'Média da semana', value: fmtDuration(sleepAvg), ...(lastPoint ? { date: `${lastPoint.date}T12:00:00.000Z` } : {}) },
        { label: 'Noites registradas', value: String(nights) },
        ...(sleepPrev != null ? [{ label: 'Semana anterior', value: fmtDuration(sleepPrev) }] : []),
      ],
      series: sleep.series7.map((p) => ({ at: `${p.date}T12:00:00.000Z`, v: p.value })), unit: 'min',
    });
  }

  if (stepsAvg != null && steps) {
    const days = steps.series7.length;
    const lastPoint = steps.series7[steps.series7.length - 1];
    cards.push({
      id: 'week_steps', kind: 'steps', title: 'Passos', tone: stepsDiff && stepsDiff.dir < 0 ? 'info' : 'ok',
      text: stepsDiff
        ? `Média de ${fmtInt(stepsAvg)} passos por dia (${days} ${plural(days, 'dia registrado', 'dias registrados')}) — ${stepsDiff.sentence}.`
        : `Média de ${fmtInt(stepsAvg)} passos por dia (${days} ${plural(days, 'dia registrado', 'dias registrados')}). A semana anterior ainda não tem passos para comparar.`,
      facts: [
        { label: 'Média da semana', value: fmtInt(stepsAvg), ...(lastPoint ? { date: `${lastPoint.date}T12:00:00.000Z` } : {}) },
        { label: 'Dias registrados', value: String(days) },
        ...(stepsPrev != null ? [{ label: 'Semana anterior', value: fmtInt(stepsPrev) }] : []),
      ],
      series: steps.series7.map((p) => ({ at: `${p.date}T12:00:00.000Z`, v: p.value })), unit: 'passos',
    });
  }

  // Peso: com 1 única medição na semana, a linha começa na medição ANTERIOR à semana.
  const single = i.weight.length === 1 && !!i.weightBefore;
  const weightPts = single && i.weightBefore ? [i.weightBefore, ...i.weight] : i.weight;
  const weight = weightCard('week_weight', 'Peso', weightPts, (first, last, delta) =>
    `Peso ${fmtNum(last.v, 1)} kg (${fmtDay(last.at)}) — ${fmtSigned(delta, 1, 'kg')} desde ${single ? 'a medição anterior' : 'o início da semana'} (${fmtDay(first.at)}).`,
    { firstLabel: single ? 'Medição anterior' : 'Primeiro registro', count: i.weight.length, solo: (last) => `Peso ${fmtNum(last.v, 1)} kg (${fmtDay(last.at)}). Sem medição anterior para comparar.` });
  if (weight) cards.push(weight);

  if (i.penApplications.length) {
    const apps = [...i.penApplications].sort((a, b) => a.at.getTime() - b.at.getTime());
    const latest = apps[apps.length - 1];
    cards.push({
      id: 'week_pen', kind: 'pen', title: 'Caneta GLP-1', tone: 'info',
      text: `${apps.length} ${plural(apps.length, 'aplicação registrada', 'aplicações registradas')} esta semana — a mais recente em ${fmtDay(latest.at)}.`,
      facts: apps.slice(-MAX_FACTS).map((a) => ({ label: 'Aplicação', value: a.mg != null ? `${fmtNum(a.mg, 2)} mg` : 'registrada', date: iso(a.at) })),
      action: { label: 'Abrir Canetas & Doses', route: STORY_ROUTES.pen },
    });
  }

  const bp = bpCard('week_bp', 'Pressão arterial', i.bloodPressure, 'da semana');
  if (bp) cards.push(bp);

  if (i.exams.length || i.consults.length) {
    cards.push({
      id: 'week_exams', kind: 'exams', title: 'Exames e consultas da semana', tone: 'info',
      text: [
        i.exams.length ? `${i.exams.length} ${plural(i.exams.length, 'exame entrou', 'exames entraram')} no app esta semana` : '',
        i.consults.length ? `${i.consults.length} ${plural(i.consults.length, 'consulta na agenda', 'consultas na agenda')} da semana` : '',
      ].filter(Boolean).join(' e ') + '.',
      facts: [
        ...i.exams.map((e) => ({ label: e.title, value: e.performedAt ? 'exame coletado' : 'entrou no app', date: iso(e.performedAt ?? e.createdAt) })),
        ...i.consults.map((c) => ({ label: c.doctor + (c.specialty ? ` · ${c.specialty}` : ''), value: 'consulta', date: iso(c.at) })),
      ].slice(0, MAX_FACTS),
      action: { label: 'Ver linha do tempo', route: STORY_ROUTES.timeline },
    });
  }

  if (i.diary.length) {
    const moodAvg = avgOf(i.diary.flatMap((r) => (r.mood != null ? [r.mood] : [])));
    const top = topSymptoms(i.diary, 1)[0];
    cards.push({
      id: 'week_diary', kind: 'diary', title: 'Diário', tone: 'ok',
      text: `Diário preenchido em ${i.diary.length} ${plural(i.diary.length, 'dia', 'dias')} — ${noSymptomDays ? `${noSymptomDays} ${plural(noSymptomDays, 'deles sem sintomas', 'deles sem sintomas')}` : 'com sintomas anotados'}.`,
      facts: [
        { label: 'Dias registrados', value: String(i.diary.length), date: `${i.diary[i.diary.length - 1].date}T12:00:00.000Z` },
        ...(noSymptomDays ? [{ label: 'Dias sem sintomas', value: String(noSymptomDays) }] : []),
        ...(moodAvg != null ? [{ label: 'Humor médio', value: `${fmtNum(moodAvg, 1)} de 5` }] : []),
        ...(top ? [{ label: top[0], value: `${top[1]} ${plural(top[1], 'dia', 'dias')}` }] : []),
      ],
      action: { label: 'Anotar hoje', route: STORY_ROUTES.diary },
    });
  }

  return { lens: 'week', available: true, reason: null, period, cards };
}

// ═══════════════════════════ MÊS ═══════════════════════════
export interface MonthStoryInput {
  now: Date;
  /** 'YYYY-MM' do mês contado. */
  monthKey: string;
  /** Janela do mês no fuso do usuário. */
  from: Date;
  to: Date;
  /** true = mês corrente (o rótulo ganha "até hoje"). */
  current: boolean;
  /** Algum exame extraído já existe (decide o convite quando o mês não tem história). */
  hasExamsEver: boolean;
  exams: ExamRow[];
  /** Medições manuais no mês (peso, pressão, glicemia…). */
  measurements: number;
  weight: WeightPoint[];
  bloodPressure: BpPoint[];
  medsStarted: { name: string; dose: string | null; at: Date }[];
  medsEnded: { name: string; at: Date; status: string | null }[];
  diary: { date: string; symptoms: string[] }[];
  /** O "o que mudou" do Panorama com `at` dentro do mês. */
  changes: PanoramaChange[];
}

export const monthAvailable = (i: Pick<MonthStoryInput, 'exams' | 'measurements'>): boolean =>
  i.exams.length >= 1 || i.measurements >= MONTH_MIN_MEASUREMENTS;

const CHANGE_TEXT: Record<PanoramaChange['kind'], string> = {
  entered_range: 'voltou à faixa',
  left_range: 'saiu da faixa',
  improved: 'melhorou, ainda fora da faixa',
  worsened: 'se afastou da faixa',
  screening: 'rastreio respondido',
  habit: 'mudou de ritmo',
};

/** Lente do mês. PURA. */
export function buildMonthStory(i: MonthStoryInput): StoryLensResult {
  const name = monthLabel(i.monthKey);
  const period: StoryPeriod = { from: iso(i.from), to: i.current ? iso(i.now) : iso(i.to), label: i.current ? `${name} · até hoje` : name };

  if (!monthAvailable(i)) {
    return {
      lens: 'month', available: false, period,
      reason: `Nada de exame novo nem medições suficientes em ${monthLong(i.monthKey)}.`,
      cards: [emptyCard(
        'month_empty',
        `Sem história em ${monthLong(i.monthKey)}`,
        `Um exame que entra ou ${MONTH_MIN_MEASUREMENTS} medições (peso, pressão) abrem o capítulo do mês — só o que aconteceu de verdade aparece aqui.`,
        i.hasExamsEver
          ? { label: 'Registrar peso', route: STORY_ROUTES.weight }
          : { label: 'Enviar exame novo', route: STORY_ROUTES.examCreate },
      )],
    };
  }

  const parts: string[] = [];
  if (i.exams.length) parts.push(`${i.exams.length} ${plural(i.exams.length, 'exame organizado', 'exames organizados')}`);
  if (i.measurements) parts.push(`${i.measurements} ${plural(i.measurements, 'medição', 'medições')}`);
  if (i.medsStarted.length) parts.push(`${i.medsStarted.length} ${plural(i.medsStarted.length, 'remédio iniciado', 'remédios iniciados')}`);
  if (i.medsEnded.length) parts.push(`${i.medsEnded.length} ${plural(i.medsEnded.length, 'remédio com fim de uso', 'remédios com fim de uso')}`);
  if (i.diary.length) parts.push(`${i.diary.length} ${plural(i.diary.length, 'dia de diário', 'dias de diário')}`);
  const entered = i.changes.filter((c) => c.kind === 'entered_range').length;
  const left = i.changes.filter((c) => c.kind === 'left_range' || c.kind === 'worsened').length;
  if (entered) parts.push(`${entered} ${plural(entered, 'marcador voltou', 'marcadores voltaram')} à faixa`);
  if (left) parts.push(`${left} ${plural(left, 'marcador saiu da faixa', 'marcadores saíram da faixa')} ou ${plural(left, 'se afastou', 'se afastaram')}`);

  const cards: StoryCard[] = [{
    id: 'month_summary', kind: 'summary', title: `Como foi ${monthLong(i.monthKey)}`,
    tone: left && !entered ? 'info' : 'ok',
    text: `${period.label}: ${parts.join(', ')}.`,
    facts: [
      ...(i.exams.length ? [{ label: 'Exames que entraram', value: String(i.exams.length), date: iso(i.exams[i.exams.length - 1].createdAt) }] : []),
      ...(i.measurements ? [{ label: 'Medições registradas', value: String(i.measurements) }] : []),
      ...(i.diary.length ? [{ label: 'Dias de diário', value: String(i.diary.length) }] : []),
      ...(entered ? [{ label: 'Voltaram à faixa', value: String(entered) }] : []),
      ...(left ? [{ label: 'Fora da faixa', value: String(left) }] : []),
    ],
  }];

  const weight = weightCard('month_weight', 'Linha do peso no mês', i.weight, (first, last, delta) =>
    `O peso foi de ${fmtNum(first.v, 1)} kg (${fmtDay(first.at)}) a ${fmtNum(last.v, 1)} kg (${fmtDay(last.at)}): ${fmtSigned(delta, 1, 'kg')} no mês, em ${i.weight.length} ${plural(i.weight.length, 'medição', 'medições')}.`,
    { solo: (last) => `Uma medição de peso no mês: ${fmtNum(last.v, 1)} kg (${fmtDay(last.at)}).` });
  if (weight) cards.push(weight);

  const bp = bpCard('month_bp', 'Pressão do mês', i.bloodPressure, 'do mês');
  if (bp) cards.push(bp);

  if (i.exams.length) {
    cards.push({
      id: 'month_exams', kind: 'exams', title: 'Exames que entraram', tone: 'info',
      text: `${i.exams.length} ${plural(i.exams.length, 'exame foi', 'exames foram')} ${plural(i.exams.length, 'guardado', 'guardados')} este mês.`,
      facts: i.exams.map((e) => ({ label: e.title, value: e.performedAt ? 'exame coletado' : 'entrou no app', date: iso(e.performedAt ?? e.createdAt) })),
      action: { label: 'Ver meus exames', route: STORY_ROUTES.exams },
    });
  }

  if (i.medsStarted.length || i.medsEnded.length) {
    cards.push({
      id: 'month_meds', kind: 'meds', title: 'Remédios do mês', tone: 'info',
      text: [
        i.medsStarted.length ? `${i.medsStarted.length} ${plural(i.medsStarted.length, 'iniciado', 'iniciados')}` : '',
        i.medsEnded.length ? `${i.medsEnded.length} com fim de uso relatado` : '',
      ].filter(Boolean).join(' e ') + ' — só o que você registrou no app.',
      facts: [
        ...i.medsStarted.map((m) => ({ label: m.name, value: `${m.dose ? `${m.dose} · ` : ''}iniciado`, date: iso(m.at) })),
        ...i.medsEnded.map((m) => ({ label: m.name, value: `fim de uso${m.status === 'interrompi' ? ' (interrompido)' : ''}`, date: iso(m.at) })),
      ].slice(0, MAX_FACTS),
      action: { label: 'Abrir meus remédios', route: STORY_ROUTES.meds },
    });
  }

  if (i.diary.length) {
    const top = topSymptoms(i.diary, 3);
    const noSymptom = i.diary.filter((r) => r.symptoms.length === 0).length;
    cards.push({
      id: 'month_symptoms', kind: 'diary', title: 'Sintomas que mais apareceram', tone: 'info',
      text: top.length
        ? `Diário em ${i.diary.length} ${plural(i.diary.length, 'dia', 'dias')}: ${top.map(([s, n]) => `${s.toLowerCase()} (${n} ${plural(n, 'dia', 'dias')})`).join(', ')}${noSymptom ? `; ${noSymptom} ${plural(noSymptom, 'dia sem sintomas', 'dias sem sintomas')}` : ''}.`
        : `Diário em ${i.diary.length} ${plural(i.diary.length, 'dia', 'dias')}, nenhum sintoma anotado.`,
      facts: top.map(([s, n]) => ({ label: s, value: `${n} ${plural(n, 'dia', 'dias')}` })),
      action: { label: 'Abrir o diário', route: STORY_ROUTES.diary },
    });
  }

  if (i.changes.length) {
    cards.push({
      id: 'month_changes', kind: 'changes', title: 'O que mudou no mês', tone: left && !entered ? 'warn' : 'ok',
      text: 'Comparação entre os dois últimos exames de cada marcador — a mesma leitura do "O que mudou" do Panorama.',
      facts: i.changes.map((c) => ({
        label: c.subject,
        value: `${c.before != null ? fmtNum(c.before, 2) : '—'} → ${c.after != null ? fmtNum(c.after, 2) : '—'}${c.unit ? ` ${c.unit}` : ''} · ${CHANGE_TEXT[c.kind]}`,
        date: c.at,
      })).slice(0, MAX_FACTS),
    });
  }

  return { lens: 'month', available: true, reason: null, period, cards };
}

// ═══════════════════════════ ANO ═══════════════════════════
export interface YearStoryInput {
  now: Date;
  year: number;
  from: Date;
  to: Date;
  /** true = ano corrente. */
  current: boolean;
  /** Exames ORGANIZADOS (criados) no ano. */
  exams: ExamRow[];
  weight: WeightPoint[];
  bodyFat: { pct: number; at: Date }[];
  /** Estado dos marcadores do health-state (buildMarkerState) — só os medidos no ano entram nos cartões. */
  markers: MarkerState[];
}

const flagText = (m: MarkerState): string => (m.flag === 'HIGH' ? 'acima da faixa' : m.flag === 'LOW' ? 'abaixo da faixa' : 'fora da faixa');
const markerValue = (m: MarkerState): string => `${m.latest.valueText ?? (m.latest.valueNumeric != null ? fmtNum(m.latest.valueNumeric, 2) : '—')}${m.unit ? ` ${m.unit}` : ''}`;
const markerName = (m: MarkerState): string => prettyMarker(m.name) || m.name;
const lastExamDate = (exams: ExamRow[]): Date | null =>
  exams.flatMap((e) => (e.performedAt ? [e.performedAt] : [])).sort((a, b) => b.getTime() - a.getTime())[0]
  ?? exams.map((e) => e.createdAt).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;

/** Resumo em texto para levar ao médico (o usuário copia — os valores saem do app só porque ele quis). */
export function yearShareText(i: YearStoryInput): string {
  const inYear = i.markers.filter((m) => m.latest.performedAt && m.latest.performedAt.getTime() >= i.from.getTime() && m.latest.performedAt.getTime() < i.to.getTime());
  const byDelta = (a: MarkerState, b: MarkerState) => Math.abs(b.deltaPct ?? 0) - Math.abs(a.deltaPct ?? 0) || a.name.localeCompare(b.name);
  const normalized = inYear.filter((m) => !m.isAbnormal && m.priorAbnormal).sort(byDelta);
  const improving = inYear.filter((m) => m.trend === 'melhorou').sort(byDelta);
  const attention = inYear.filter((m) => m.isAbnormal && !m.latest.stale);
  const lastExamAt = lastExamDate(i.exams);
  const lines: string[] = [
    `Resumo do ano — Dr. Exame (${i.current ? `${i.year}, até hoje` : i.year})`,
    `Exames organizados: ${i.exams.length}${lastExamAt ? ` (último em ${fmtFull(lastExamAt)})` : ''}`,
  ];
  if (normalized.length) lines.push(`Marcadores que voltaram à faixa neste ano: ${normalized.map((m) => `${markerName(m)} (${fmtFull(m.latest.performedAt!)})`).join(', ')}`);
  if (i.weight.length >= 2) lines.push(`Peso: ${fmtNum(i.weight[0].v, 1)} kg (${fmtFull(i.weight[0].at)}) → ${fmtNum(i.weight[i.weight.length - 1].v, 1)} kg (${fmtFull(i.weight[i.weight.length - 1].at)})`);
  if (i.bodyFat.length >= 2) lines.push(`Gordura corporal: ${fmtNum(i.bodyFat[0].pct, 1)}% → ${fmtNum(i.bodyFat[i.bodyFat.length - 1].pct, 1)}%`);
  if (improving.length) lines.push(`Mais melhoraram: ${improving.slice(0, MAX_YEAR_IMPROVED).map((m) => `${markerName(m)} ${m.prior?.valueText ?? '—'} → ${markerValue(m)} (${fmtFull(m.latest.performedAt!)})`).join('; ')}`);
  if (attention.length) lines.push(`Ainda pede acompanhamento: ${attention.slice(0, MAX_YEAR_ATTENTION).map((m) => `${markerName(m)} ${markerValue(m)} (${flagText(m)}, ${fmtFull(m.latest.performedAt!)})`).join('; ')}`);
  lines.push('Resumo educativo gerado a partir dos exames enviados — não substitui avaliação médica.');
  return lines.join('\n');
}

/** Lente do ano (retrospectiva). PURA. */
export function buildYearStory(i: YearStoryInput): StoryLensResult {
  const period: StoryPeriod = { from: iso(i.from), to: i.current ? iso(i.now) : iso(i.to), label: i.current ? `${i.year} · até hoje` : String(i.year) };

  if (i.exams.length < YEAR_MIN_EXAMS) {
    const n = i.exams.length;
    return {
      lens: 'year', available: false, period,
      reason: n === 0 ? `Nenhum exame organizado em ${i.year} até agora.` : `Só 1 exame organizado em ${i.year} até agora.`,
      cards: [emptyCard(
        'year_empty',
        n === 0 ? `Seu ${i.year} ainda começando` : `Quase lá: 1 exame em ${i.year}`,
        `A retrospectiva do ano abre com ${YEAR_MIN_EXAMS} exames organizados — quantos marcadores voltaram à faixa, a curva do peso e o que ainda pede acompanhamento.`,
        { label: 'Enviar exame novo', route: STORY_ROUTES.examCreate },
      )],
    };
  }

  const inYear = i.markers.filter((m) => m.latest.performedAt && m.latest.performedAt.getTime() >= i.from.getTime() && m.latest.performedAt.getTime() < i.to.getTime());
  const byDelta = (a: MarkerState, b: MarkerState) => Math.abs(b.deltaPct ?? 0) - Math.abs(a.deltaPct ?? 0) || a.name.localeCompare(b.name);
  const normalized = inYear.filter((m) => !m.isAbnormal && m.priorAbnormal).sort(byDelta);
  const improving = inYear.filter((m) => m.trend === 'melhorou').sort(byDelta);
  const attention = inYear.filter((m) => m.isAbnormal && !m.latest.stale);
  const staleAbnormal = i.markers.filter((m) => m.latest.stale && (m.isAbnormal || m.priorAbnormal)).length;
  const lastExamAt = lastExamDate(i.exams);
  const lastAddedAt = i.exams.map((e) => e.createdAt).reduce((acc, d) => (d > acc ? d : acc), i.exams[0].createdAt);
  const monthsSinceExam = lastExamAt ? Math.floor((i.now.getTime() - lastExamAt.getTime()) / (30.44 * DAY_MS)) : null;
  const lastIsOld = monthsSinceExam != null && monthsSinceExam > 12;
  const cards: StoryCard[] = [];

  // 1. retrospectiva: exames organizados × marcadores de volta à faixa
  cards.push({
    id: 'year_retro', kind: 'retro', title: `Seu ${i.year} em saúde`, tone: normalized.length ? 'ok' : 'info',
    text: [
      `Você organizou ${i.exams.length} ${plural(i.exams.length, 'exame', 'exames')} este ano.`,
      normalized.length
        ? `${normalized.length} ${plural(normalized.length, 'marcador voltou', 'marcadores voltaram')} à faixa de referência: ${joinNames(normalized.map(markerName))}.`
        : attention.length
          ? `${attention.length} ${plural(attention.length, 'marcador segue', 'marcadores seguem')} fora da faixa no exame mais recente — nada voltou à faixa ainda neste ano.`
          : lastIsOld && lastExamAt
            ? `O último exame é de ${fmtDay(lastExamAt)} — os valores de hoje podem ser outros.`
            : lastExamAt
              ? `Nenhum marcador fora da faixa no exame mais recente (${fmtDay(lastExamAt)}).`
              : '',
    ].filter(Boolean).join(' '),
    facts: [
      { label: 'Exames organizados', value: String(i.exams.length), date: iso(lastAddedAt) },
      ...(lastExamAt ? [{ label: 'Último exame', value: fmtFull(lastExamAt) }] : []),
      ...(normalized.length ? [{ label: 'De volta à faixa', value: String(normalized.length) }] : []),
      ...(attention.length ? [{ label: 'Fora da faixa no último exame', value: String(attention.length) }] : []),
    ],
  });

  // 2. curva do ano: peso (+ gordura corporal quando há bioimpedância)
  const weight = weightCard('year_weight', 'A curva do ano', i.weight, (first, last, delta) => {
    const fat = i.bodyFat.length >= 2 ? ` Gordura corporal: ${fmtNum(i.bodyFat[0].pct, 1)}% → ${fmtNum(i.bodyFat[i.bodyFat.length - 1].pct, 1)}%.` : '';
    return `Peso de ${fmtNum(first.v, 1)} kg (${fmtDay(first.at)}) a ${fmtNum(last.v, 1)} kg (${fmtDay(last.at)}): ${fmtSigned(delta, 1, 'kg')} no ano.${fat}`;
  }, { solo: (last) => `Uma medição de peso no ano: ${fmtNum(last.v, 1)} kg (${fmtDay(last.at)}).` });
  if (weight) cards.push(weight);

  // 3. os marcadores que mais melhoraram
  if (improving.length) {
    const top = improving.slice(0, MAX_YEAR_IMPROVED);
    cards.push({
      id: 'year_improved', kind: 'improved', title: top.length > 1 ? `Os ${top.length} marcadores que mais melhoraram` : 'O marcador que mais melhorou', tone: 'ok',
      text: `Entre o penúltimo e o último resultado de cada um${top.length > 1 ? 's' : ''}, em ${i.year}.`,
      facts: top.map((m) => ({ label: markerName(m), value: `${m.prior?.valueText ?? '—'} → ${markerValue(m)}`, date: iso(m.latest.performedAt!) })),
    });
  }

  // 4. o que ainda pede acompanhamento
  const followFacts: StoryFact[] = attention.slice(0, MAX_YEAR_ATTENTION).map((m) => ({ label: markerName(m), value: `${markerValue(m)} · ${flagText(m)}`, date: iso(m.latest.performedAt!) }));
  if (staleAbnormal) followFacts.push({ label: 'Sem refazer há mais de 12 meses', value: `${staleAbnormal} ${plural(staleAbnormal, 'marcador que já esteve alterado', 'marcadores que já estiveram alterados')}` });
  if (lastIsOld && lastExamAt) followFacts.push({ label: 'Último exame', value: `há ${monthsSinceExam} ${plural(monthsSinceExam!, 'mês', 'meses')}`, date: iso(lastExamAt) });
  const followAction: StoryAction | undefined = attention.length
    ? { label: 'Ver valores alterados', route: STORY_ROUTES.altered }
    : lastIsOld || staleAbnormal ? { label: 'Marcar lembrete de exame', route: STORY_ROUTES.reminders } : undefined;
  cards.push({
    id: 'year_followup', kind: 'followup', title: 'O que ainda pede acompanhamento',
    tone: attention.length ? 'warn' : lastIsOld || staleAbnormal ? 'info' : 'ok',
    text: attention.length
      ? `${attention.length} ${plural(attention.length, 'marcador segue', 'marcadores seguem')} fora da faixa no exame mais recente${lastIsOld ? ` — que já tem ${monthsSinceExam} ${plural(monthsSinceExam!, 'mês', 'meses')}` : ''}. Vale levar para o médico.`
      : lastIsOld
        ? `Nada fora da faixa no último exame, mas ele já tem ${monthsSinceExam} ${plural(monthsSinceExam!, 'mês', 'meses')}. Refazer atualiza a leitura.`
        : staleAbnormal
          ? 'Nada fora da faixa no último exame. Alguns marcadores que já estiveram alterados não são medidos há mais de 12 meses.'
          : `Nenhum marcador fora da faixa no exame mais recente${lastExamAt ? ` (${fmtDay(lastExamAt)})` : ''} — e tudo foi medido nos últimos 12 meses.`,
    facts: followFacts,
    ...(followAction ? { action: followAction } : {}),
  });

  // 5. levar ao médico
  cards.push({
    id: 'year_share', kind: 'share', title: 'Levar resumo do ano para o médico', tone: 'neutral',
    text: 'O resumo sai pronto em texto: copie e mostre na consulta, ou envie pelo WhatsApp do consultório. Os valores só saem do app porque você decidiu.',
    action: { label: 'Copiar resumo do ano', copyText: yearShareText(i) },
  });

  return { lens: 'year', available: true, reason: null, period, cards };
}

// ═══════════════════════════ carregador ─══════════════════════════
const EXAM_SELECT = { title: true, performedAt: true, createdAt: true, rawExtraction: true } as const;

/** Exames extraídos criados na janela (CPF divergente fora). */
async function examsBetween(patientId: string, from: Date, to: Date): Promise<ExamRow[]> {
  const rows = await prisma.exam.findMany({
    where: { patientId, status: 'EXTRACTED', createdAt: { gte: from, lt: to } },
    select: EXAM_SELECT, orderBy: { createdAt: 'asc' },
  });
  return rows.filter((e) => !isExcludedByIdentity(e.rawExtraction)).map(({ title, performedAt, createdAt }) => ({ title, performedAt, createdAt }));
}

const HC_NOTE = 'Health Connect';
const MEASURE_SELECT = { type: true, value: true, valueSecondary: true, measuredAt: true, note: true } as const;

function splitMeasures(rows: { type: string; value: number; valueSecondary: number | null; measuredAt: Date; note: string | null }[], from: Date, to: Date): {
  weight: WeightPoint[]; bloodPressure: BpPoint[]; manual: number; hcDays: number;
} {
  const byTime = (a: { measuredAt: Date }, b: { measuredAt: Date }) => a.measuredAt.getTime() - b.measuredAt.getTime();
  const inWin = rows.filter((r) => r.measuredAt.getTime() >= from.getTime() && r.measuredAt.getTime() < to.getTime()).sort(byTime);
  const hc = inWin.filter((r) => r.note === HC_NOTE);
  return {
    weight: inWin.filter((r) => r.type === 'WEIGHT').map((r) => ({ v: r.value, at: r.measuredAt })),
    bloodPressure: inWin.filter((r) => r.type === 'BLOOD_PRESSURE' && r.valueSecondary != null).map((r) => ({ sys: r.value, dia: r.valueSecondary ?? 0, at: r.measuredAt })),
    manual: inWin.length - hc.length,
    hcDays: new Set(hc.map((r) => dayKeyOf(r.measuredAt))).size,
  };
}

/** Aplicações da caneta (glp1_treatments.data.log) dentro da janela. Formato estranho é ignorado. */
export function penLogIn(data: unknown, from: Date, to: Date): { at: Date; mg: number | null }[] {
  const log = (data as { log?: unknown } | null)?.log;
  if (!Array.isArray(log)) return [];
  const out: { at: Date; mg: number | null }[] = [];
  for (const l of log) {
    const raw = (l as { takenAt?: unknown } | null)?.takenAt;
    const t = typeof raw === 'string' ? Date.parse(raw) : NaN;
    if (!Number.isFinite(t)) continue;
    const at = new Date(t);
    if (at.getTime() < from.getTime() || at.getTime() >= to.getTime()) continue;
    const mg = Number((l as { mg?: unknown } | null)?.mg);
    out.push({ at, mg: Number.isFinite(mg) && mg > 0 ? mg : null });
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

async function loadWeek(patientId: string, now: Date): Promise<StoryLensResult> {
  const dayKeys = lastDayKeys(7, now);
  const from = zonedDayStart(dayKeys[0]);
  const to = new Date(zonedDayStart(dayKeys[dayKeys.length - 1]).getTime() + DAY_MS);
  const [diaryRows, measures, pen, exams, consults, activity, weightBefore] = await Promise.all([
    prisma.dailyLog.findMany({
      where: { patientId, date: { gte: new Date(`${dayKeys[0]}T00:00:00.000Z`) } },
      select: { date: true, symptoms: true, mood: true, energy: true },
    }),
    prisma.measurement.findMany({ where: { patientId, measuredAt: { gte: from, lt: to } }, select: MEASURE_SELECT, orderBy: { measuredAt: 'asc' } }),
    prisma.glp1Treatment.findUnique({ where: { patientId }, select: { data: true } }).catch(() => null),
    examsBetween(patientId, from, to),
    prisma.patientConsultation.findMany({
      where: { patientId, scheduledAt: { gte: from, lt: to }, status: { not: 'cancelled' } },
      select: { scheduledAt: true, doctorName: true, specialty: true, status: true },
    }).catch((): { scheduledAt: Date; doctorName: string; specialty: string | null; status: string }[] => []),
    buildActivitySummary(patientId, 7, now).catch(() => null),
    prisma.measurement.findFirst({ where: { patientId, type: 'WEIGHT', measuredAt: { lt: from } }, orderBy: { measuredAt: 'desc' }, select: { value: true, measuredAt: true } }),
  ]);
  const lastKey = dayKeys[dayKeys.length - 1];
  const diary = diaryRows
    .filter((r) => { const k = r.date.toISOString().slice(0, 10); return k >= dayKeys[0] && k <= lastKey; })
    .sort((a, b) => a.date.getTime() - b.date.getTime())
    .map((r) => ({ date: r.date.toISOString().slice(0, 10), mood: r.mood, energy: r.energy, symptoms: (r.symptoms ?? []).map(symptomLabel) }));
  const split = splitMeasures(measures, from, to);
  return buildWeekStory({
    now, dayKeys, diary, weight: split.weight, weightBefore: weightBefore ? { v: weightBefore.value, at: weightBefore.measuredAt } : null,
    bloodPressure: split.bloodPressure, manualMeasurements: split.manual, hcDays: split.hcDays,
    activity: activity ? { sleep: activity.metrics.SLEEP_MINUTES, steps: activity.metrics.STEPS } : null,
    penApplications: penLogIn(pen?.data, from, to), exams,
    consults: consults.map((c) => ({ at: c.scheduledAt, doctor: c.doctorName, specialty: c.specialty, status: c.status })),
  });
}

interface MonthWindow { key: string; from: Date; to: Date; current: boolean }
/** Janela de um mês civil no fuso do usuário (offset 0 = mês corrente, 1 = anterior…). */
export function monthWindow(now: Date, offset: number): MonthWindow {
  const p = wallParts(now);
  const first = new Date(Date.UTC(p.year, p.month - 1 - offset, 1));
  const y = first.getUTCFullYear();
  const m = first.getUTCMonth(); // 0-based
  const pad = (n: number) => pad2(n + 1);
  return { key: `${y}-${pad(m)}`, from: zonedDayStart(`${y}-${pad(m)}-01`), to: zonedDayStart(`${y}-${pad(m + 1)}-01`), current: offset === 0 };
}

async function loadMonthInput(patientId: string, w: MonthWindow, now: Date): Promise<MonthStoryInput> {
  const [exams, measures, meds, diaryRows, changes, examCount] = await Promise.all([
    examsBetween(patientId, w.from, w.to),
    prisma.measurement.findMany({ where: { patientId, measuredAt: { gte: w.from, lt: w.to } }, select: MEASURE_SELECT, orderBy: { measuredAt: 'asc' } }),
    prisma.medication.findMany({
      where: { patientId, OR: [{ startedAt: { gte: w.from, lt: w.to } }, { createdAt: { gte: w.from, lt: w.to } }, { endedAt: { gte: w.from, lt: w.to } }] },
      select: { name: true, dosage: true, startedAt: true, createdAt: true, endedAt: true, endStatus: true },
    }),
    prisma.dailyLog.findMany({ where: { patientId, date: { gte: new Date(`${w.key}-01T00:00:00.000Z`) } }, select: { date: true, symptoms: true } }),
    panoramaChangesIn(patientId, w, now).catch((): PanoramaChange[] => []),
    prisma.exam.count({ where: { patientId, status: 'EXTRACTED' } }),
  ]);
  const split = splitMeasures(measures, w.from, w.to);
  const diary = diaryRows
    .filter((r) => r.date.toISOString().slice(0, 7) === w.key)
    .map((r) => ({ date: r.date.toISOString().slice(0, 10), symptoms: (r.symptoms ?? []).map(symptomLabel) }));
  const inWin = (d: Date | null): boolean => !!d && d.getTime() >= w.from.getTime() && d.getTime() < w.to.getTime();
  const medsStarted = meds.filter((x) => inWin(x.startedAt) || (!x.startedAt && inWin(x.createdAt)))
    .map((x) => ({ name: x.name, dose: x.dosage, at: x.startedAt ?? x.createdAt }));
  const medsEnded = meds.flatMap((x) => (inWin(x.endedAt) ? [{ name: x.name, at: x.endedAt!, status: x.endStatus }] : []));
  return {
    now, monthKey: w.key, from: w.from, to: w.to, current: w.current, hasExamsEver: examCount > 0, exams, measurements: split.manual,
    weight: split.weight, bloodPressure: split.bloodPressure, medsStarted, medsEnded, diary, changes,
  };
}

/** "O que mudou" do Panorama (mesmas regras, cache de 5 min compartilhado com a tela) com `at` no mês. */
async function panoramaChangesIn(patientId: string, w: MonthWindow, now: Date): Promise<PanoramaChange[]> {
  const body = await getCachedPanorama(patientId, async () => {
    const p = await buildPanorama(patientId, now);
    return { body: JSON.stringify(p), cacheable: !hasUnavailableArea(p) };
  });
  const p = JSON.parse(body) as { changed?: PanoramaChange[] };
  return (p.changed ?? []).filter((c) => { const t = new Date(c.at).getTime(); return t >= w.from.getTime() && t < w.to.getTime(); });
}

async function loadMonth(patientId: string, now: Date): Promise<StoryLensResult> {
  const cur = await loadMonthInput(patientId, monthWindow(now, 0), now);
  if (monthAvailable(cur)) return buildMonthStory(cur);
  // O mês corrente ainda não tem história → conta o anterior (o rótulo diz qual mês é).
  const prev = await loadMonthInput(patientId, monthWindow(now, 1), now);
  if (monthAvailable(prev)) return buildMonthStory(prev);
  return buildMonthStory(cur);
}

interface YearWindow { year: number; from: Date; to: Date; current: boolean }
const yearWindow = (now: Date, offset: number): YearWindow => {
  const year = wallParts(now).year - offset;
  return { year, from: zonedDayStart(`${year}-01-01`), to: zonedDayStart(`${year + 1}-01-01`), current: offset === 0 };
};

async function loadYearInput(patientId: string, w: YearWindow, now: Date): Promise<YearStoryInput> {
  const [exams, weightRows, bodyComp, markers] = await Promise.all([
    examsBetween(patientId, w.from, w.to),
    prisma.measurement.findMany({ where: { patientId, type: 'WEIGHT', measuredAt: { gte: w.from, lt: w.to } }, select: { value: true, measuredAt: true }, orderBy: { measuredAt: 'asc' } }),
    prisma.bodyComposition.findMany({
      where: { patientId, measuredAt: { gte: w.from, lt: w.to }, OR: [{ bodyFatPct: { not: null } }, { weightKg: { not: null } }] },
      select: { weightKg: true, bodyFatPct: true, measuredAt: true }, orderBy: { measuredAt: 'asc' },
    }).catch((): { weightKg: number | null; bodyFatPct: number | null; measuredAt: Date }[] => []),
    buildMarkerState(patientId),
  ]);
  // Peso da balança; sem nenhuma medição solta no ano, o peso da bioimpedância conta na curva.
  const weight = (weightRows.length ? weightRows.map((r) => ({ v: r.value, at: r.measuredAt })) : bodyComp.flatMap((b) => (b.weightKg != null ? [{ v: b.weightKg, at: b.measuredAt }] : [])))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const bodyFat = bodyComp.flatMap((b) => (b.bodyFatPct != null ? [{ pct: b.bodyFatPct, at: b.measuredAt }] : []));
  return { now, year: w.year, from: w.from, to: w.to, current: w.current, exams, weight, bodyFat, markers };
}

async function loadYear(patientId: string, now: Date): Promise<StoryLensResult> {
  const cur = await loadYearInput(patientId, yearWindow(now, 0), now);
  if (cur.exams.length >= YEAR_MIN_EXAMS) return buildYearStory(cur);
  // Ano começando (janeiro, ou poucos exames até agora) → retrospectiva do ano anterior, se houver.
  const prev = await loadYearInput(patientId, yearWindow(now, 1), now);
  if (prev.exams.length >= YEAR_MIN_EXAMS) return buildYearStory(prev);
  return buildYearStory(cur);
}

/** Monta a lente pedida. Determinístico, grátis, sem IA. */
export async function loadStory(patientId: string, lens: StoryLens, now: Date = new Date()): Promise<StoryResponse> {
  const result = lens === 'week' ? await loadWeek(patientId, now) : lens === 'month' ? await loadMonth(patientId, now) : await loadYear(patientId, now);
  return { patientId, generatedAt: now.toISOString(), ...result };
}
