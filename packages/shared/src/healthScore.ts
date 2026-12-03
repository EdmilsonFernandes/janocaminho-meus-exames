/**
 * PLACAR DE SAÚDE HONESTO (frente SCORE, 03/12/26) — funções PURAS, usadas pelo servidor
 * (analysis/health-state.ts) e pelo web (Herói da Home + HealthScoreCard).
 *
 * A CONTA DO NÚMERO NÃO MUDA (`Math.round(normal / total * 100)` no health-state): conquistas,
 * comemorações e o histórico de quem já usa dependem dela — e trocar a fórmula sem estudo
 * clínico seria irresponsável. O que entra:
 *   1. `healthScoreMood` — o RÓTULO ganha trava: com valor urgente ou importante em aberto, nunca
 *      aparece "Em ótima forma" (19 valores normais + uma HbA1c de 9,2% davam 95 "Em ótima forma");
 *   2. `computePillars` — 4 áreas transparentes (Exames · Coração · Corpo · Rotina), cada uma só com
 *      dado recente; sem dado = "sem dados" (nunca penaliza quem não tem relógio nem pesou).
 *
 * Educativo: o app educa, não diagnostica. Todo dado diz de quando é (`date`). Zero IA.
 */

// ───────────────────────── rótulo com trava ─────────────────────────

export type HealthScoreTone = 'success' | 'info' | 'warning' | 'critical';

export interface HealthScoreCounts {
  /** Marcadores em urgência (analysis/urgency.ts: nível ATENCAO ou CRITICO). */
  urgent: number;
  /** Subconjunto de `urgent` no nível CRITICO (opcional — dá o tom mais firme, sem pânico no texto). */
  critical?: number;
  importante: number;
  moderada: number;
  leve: number;
}

export interface HealthScoreMood {
  /** Frase curta que acompanha a nota. */
  label: string;
  tone: HealthScoreTone;
  /** true = o rótulo da nota foi travado por um valor em aberto (urgente, importante ou moderada). */
  locked: boolean;
}

export const URGENT_EVALUATION_LABEL = 'Há um valor que pede avaliação médica';
export const NO_DATA_LABEL = 'Sem dados por enquanto';
export const MODERADA_LABEL = 'Bom caminho, com pontos de atenção';

const positiveInt = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const validScore = (s: number | null | undefined): s is number => typeof s === 'number' && Number.isFinite(s);

/** Rótulo só pelos cortes da nota — os MESMOS patamares e textos que o Herói da Home sempre usou. */
export function baseScoreMood(score: number | null | undefined): HealthScoreMood {
  if (!validScore(score)) return { label: NO_DATA_LABEL, tone: 'info', locked: false };
  if (score >= 80) return { label: 'Em ótima forma', tone: 'success', locked: false };
  if (score >= 60) return { label: 'Em boa forma', tone: 'info', locked: false };
  if (score >= 40) return { label: 'Pede atenção', tone: 'warning', locked: false };
  return { label: 'Precisa de cuidados', tone: 'critical', locked: false };
}

/**
 * Rótulo do placar com trava de honestidade.
 *  - `urgent > 0`                → "Há um valor que pede avaliação médica" (tom warning; critical se
 *                                  houver nível CRITICO). Texto firme, sem tom de pânico.
 *  - `importante > 0`            → "Atenção: N valor(es) importante(s) fora da faixa" (warning).
 *  - `moderada > 0`              → tom no máximo info ("Bom caminho, com pontos de atenção") quando a
 *                                  nota é ≥ 60; nota < 60 já é cautelosa e fica com o rótulo de sempre.
 *  - senão                       → os patamares e textos do Herói (baseScoreMood).
 * Nota nula → rótulo de "sem dados" (nunca "Em ótima forma" por omissão).
 */
export function healthScoreMood(score: number | null | undefined, counts?: Partial<HealthScoreCounts> | null): HealthScoreMood {
  const base = baseScoreMood(score);
  if (!validScore(score)) return base;
  const c = counts ?? {};
  if (positiveInt(c.urgent) > 0) {
    return { label: URGENT_EVALUATION_LABEL, tone: positiveInt(c.critical) > 0 ? 'critical' : 'warning', locked: true };
  }
  const importante = positiveInt(c.importante);
  if (importante > 0) {
    return {
      label: importante === 1
        ? 'Atenção: 1 valor importante fora da faixa'
        : `Atenção: ${importante} valores importantes fora da faixa`,
      tone: 'warning',
      locked: true,
    };
  }
  if (positiveInt(c.moderada) > 0 && score >= 60) return { label: MODERADA_LABEL, tone: 'info', locked: true };
  return base;
}

// ───────────────────────── 4 áreas (pilares) ─────────────────────────

export type PillarKey = 'exams' | 'heart' | 'body' | 'routine';
export type PillarStatus = 'ready' | 'no_data' | 'partial';

export interface HealthPillar {
  key: PillarKey;
  label: string;
  /** Nota 0–100 da área; null quando não dá para dar nota (sem dado, ou parcial por exceção). */
  score: number | null;
  /** ready = nota calculada; no_data = nada recente (não conta); partial = 1 dado só ou exceção. */
  status: PillarStatus;
  /** Explicação curta do que entrou (pt-BR) — abre no toque. */
  detail: string;
  /** Data (YYYY-MM-DD) do dado mais recente usado; null = nenhum dado. */
  date: string | null;
}

export const PILLAR_LABELS: Record<PillarKey, string> = { exams: 'Exames', heart: 'Coração', body: 'Corpo', routine: 'Rotina' };
export const PILLAR_ORDER: PillarKey[] = ['exams', 'heart', 'body', 'routine'];

/** Janelas de validade de cada dado (dias) e mínimos — expostas para os testes e para o front explicar. */
export const PILLAR_WINDOWS = {
  /** Lipídios/glicemia/PCR: mesmos 12 meses da nota dos exames. */
  heartMarkerDays: 365,
  bloodPressureDays: 180,
  bloodPressureMinMeasures: 3,
  weightDays: 365,
  bodyFatDays: 180,
  routineDays: 30,
  routineMinDays: 14,
} as const;
/** Meta domiciliar (média das últimas medidas) — mesma da faixa de atenção do Panorama. */
export const BP_HOME_GOAL = { systolic: 130, diastolic: 85 } as const;
/** PCR ultrasensível até aqui conta como em faixa para o coração (mg/L). */
export const PCR_MAX_MG_L = 10;

type Dated = Date | string | number | null | undefined;
const DAY = 86_400_000;
const toDate = (v: Dated): Date | null => {
  if (v == null) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const dayKey = (d: Date) => d.toISOString().slice(0, 10);
const isoDay = (d: Date | null) => (d ? dayKey(d) : null);
/** Dentro da janela [now − dias, now + 1 dia] — data no futuro é lixo de relógio, não conta. */
const within = (d: Date | null, now: Date, days: number): d is Date =>
  !!d && d.getTime() >= now.getTime() - days * DAY && d.getTime() <= now.getTime() + DAY;
const latestOf = (dates: (Date | null)[]): Date | null =>
  dates.reduce<Date | null>((acc, d) => (d && (!acc || d > acc) ? d : acc), null);
const round1 = (v: number) => Math.round(v * 10) / 10;
/** Média por DIA (1 leitura por dia — a mais recente) dentro da janela; exige o mínimo de dias. */
const dailyAverage = (rows: DatedValue[] | undefined, now: Date, days: number, minDays: number, plausible: (v: number) => boolean) => {
  const byDay = new Map<string, { value: number; d: Date }>();
  for (const r of rows ?? []) {
    const d = toDate(r.at);
    if (!within(d, now, days) || !validScore(r.value) || !plausible(r.value)) continue;
    const k = dayKey(d);
    const prev = byDay.get(k);
    if (!prev || d > prev.d) byDay.set(k, { value: r.value, d });
  }
  const list = [...byDay.values()].sort((a, b) => a.d.getTime() - b.d.getTime());
  if (list.length < minDays) return null;
  return {
    avg: list.reduce((s, x) => s + x.value, 0) / list.length,
    days: list.length,
    latest: list[list.length - 1].d,
  };
};

const fmtHours = (h: number) => `${Math.floor(h)}h${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
const fmtInt = (n: number) => Math.round(n).toLocaleString('pt-BR');

// ───────────────────────── entradas ─────────────────────────

export interface CardioMarkerInput {
  /** Chave estável (canônico ou a do índice calculado, ex.: 'non_hdl'). */
  key: string;
  label: string;
  value: number | null;
  /** true = fora da faixa/meta. */
  outOfRange: boolean;
  /** false = existe o valor mas não há faixa para julgar (ex.: LDL sem referência no laudo) — não entra na conta. */
  judged: boolean;
  at: Dated;
}
export interface BloodPressureInput { systolic: number; diastolic: number; at: Dated }
export interface DatedValue { value: number; at: Dated }
export interface BodyFatInput {
  pct: number | null;
  inRange: boolean;
  at: Dated;
  /** De quem é a faixa ("faixa do aparelho", "referência por sexo e idade"). */
  rangeOwner: string;
}

export interface PillarsInput {
  /** Agora (default: relógio) — parâmetro para os testes fixarem a janela. */
  now?: Dated;
  /** Nota dos exames JÁ limitada aos marcadores < 12 meses (o servidor garante). */
  exams?: { score: number | null; latestAt?: Dated } | null;
  heart?: { markers?: CardioMarkerInput[]; bloodPressure?: BloodPressureInput[] } | null;
  body?: {
    ageYears?: number | null;
    heightCm?: number | null;
    /** Peso mais recente (medição ou bioimpedância). */
    weight?: DatedValue | null;
    bodyFat?: BodyFatInput | null;
  } | null;
  routine?: { sleepMinutes?: DatedValue[]; steps?: DatedValue[] } | null;
}

const pillar = (key: PillarKey, score: number | null, status: PillarStatus, detail: string, date: Date | null): HealthPillar =>
  ({ key, label: PILLAR_LABELS[key], score, status, detail, date: isoDay(date) });

// ───────────────────────── Exames ─────────────────────────

function examsPillar(input: PillarsInput): HealthPillar {
  const { score, latestAt } = input.exams ?? { score: null };
  if (!validScore(score)) {
    return pillar('exams', null, 'no_data', 'Nenhum marcador de exame nos últimos 12 meses. Envie um exame recente para calcular a nota.', null);
  }
  return pillar(
    'exams',
    Math.round(score),
    'ready',
    `Proporção de marcadores dentro da faixa nos últimos 12 meses — ${Math.round(score)} de cada 100. A nota não pesa a importância de cada valor; por isso o rótulo acima pode ser mais cauteloso.`,
    toDate(latestAt),
  );
}

// ───────────────────────── Coração ─────────────────────────

function heartPillar(input: PillarsInput, now: Date): HealthPillar {
  const W = PILLAR_WINDOWS;
  // 1 leitura por marcador (a mais recente) dentro da janela.
  const markers = new Map<string, CardioMarkerInput & { d: Date }>();
  for (const m of input.heart?.markers ?? []) {
    const d = toDate(m.at);
    if (!within(d, now, W.heartMarkerDays)) continue;
    const prev = markers.get(m.key);
    if (!prev || d > prev.d) markers.set(m.key, { ...m, d });
  }
  const inRange: string[] = [];
  const outRange: string[] = [];
  const unjudged: string[] = [];
  for (const m of markers.values()) {
    if (!m.judged || m.value == null) { if (!unjudged.includes(m.label)) unjudged.push(m.label); continue; }
    (m.outOfRange ? outRange : inRange).push(m.label);
  }
  // Pressão domiciliar: 1 medida por dia, média das últimas (≥ 3) dentro de 6 meses.
  const bpByDay = new Map<string, BloodPressureInput & { d: Date }>();
  for (const b of input.heart?.bloodPressure ?? []) {
    const d = toDate(b.at);
    if (!within(d, now, W.bloodPressureDays) || !validScore(b.systolic) || !validScore(b.diastolic)) continue;
    const k = dayKey(d);
    const prev = bpByDay.get(k);
    if (!prev || d > prev.d) bpByDay.set(k, { ...b, d });
  }
  const bpList = [...bpByDay.values()].sort((a, b) => a.d.getTime() - b.d.getTime());
  let bp: { systolic: number; diastolic: number; n: number; latest: Date } | null = null;
  if (bpList.length >= W.bloodPressureMinMeasures) {
    const last = bpList.slice(-10); // as mais recentes; medida antiga da janela não arrasta a média
    bp = {
      systolic: last.reduce((s, x) => s + x.systolic, 0) / last.length,
      diastolic: last.reduce((s, x) => s + x.diastolic, 0) / last.length,
      n: last.length,
      latest: last[last.length - 1].d,
    };
  }
  const bpInRange = bp ? bp.systolic < BP_HOME_GOAL.systolic && bp.diastolic < BP_HOME_GOAL.diastolic : null;

  const items = inRange.length + outRange.length + (bp ? 1 : 0);
  const date = latestOf([...markers.values()].map((m) => m.d).concat(bp ? [bp.latest] : []));
  const bpText = bp
    ? `Pressão média em casa ${Math.round(bp.systolic)}×${Math.round(bp.diastolic)} mmHg (${bp.n} medidas; meta abaixo de ${BP_HOME_GOAL.systolic}×${BP_HOME_GOAL.diastolic}).`
    : bpList.length > 0
      ? `Pressão em casa: só ${bpList.length} ${bpList.length === 1 ? 'medida' : 'medidas'} — precisa de ${W.bloodPressureMinMeasures} para entrar.`
      : '';
  const unjudgedText = unjudged.length ? `${unjudged.join(', ')} sem faixa no laudo — não entrou na conta.` : '';

  if (items === 0) {
    if (unjudged.length) {
      return pillar('heart', null, 'partial', `${unjudgedText} Sem a referência do laboratório não dá para avaliar o marcador.`, date);
    }
    return pillar('heart', null, 'no_data', 'Nenhum marcador cardíaco (LDL, HDL, triglicerídeos, HbA1c, glicemia, PCR) nem pressão registrados recentemente.', null);
  }
  const score = Math.round((100 * (inRange.length + (bpInRange ? 1 : 0))) / items);
  const parts: string[] = [];
  if (inRange.length) parts.push(`Em faixa: ${inRange.join(', ')}.`);
  if (outRange.length) parts.push(`Fora da faixa: ${outRange.join(', ')}.`);
  if (bpText) parts.push(bpText);
  if (unjudgedText) parts.push(unjudgedText);
  if (items === 1) {
    return pillar('heart', score, 'partial', `Só 1 dado até agora. ${parts.join(' ')} Com mais marcadores cardíacos e 3 medidas de pressão, a área fecha.`, date);
  }
  return pillar('heart', score, 'ready', `${inRange.length + (bpInRange ? 1 : 0)} de ${items} em faixa. ${parts.join(' ')}`, date);
}

// ───────────────────────── Corpo ─────────────────────────

/** Nota do IMC (OMS, adulto): 18,5–24,9 → 100; 25–29,9 → 70; ≥ 30 → 40; < 18,5 → 60. */
export function bmiScore(bmi: number): number | null {
  if (!validScore(bmi)) return null;
  if (bmi < 18.5) return 60;
  if (bmi < 25) return 100;
  if (bmi < 30) return 70;
  return 40;
}
export const BMI_RANGE_TEXT = '18,5–24,9';
const bmiBandText = (bmi: number) =>
  bmi < 18.5 ? `abaixo da faixa ${BMI_RANGE_TEXT}` : bmi < 25 ? `dentro da faixa ${BMI_RANGE_TEXT}` : bmi < 30 ? `acima da faixa ${BMI_RANGE_TEXT}` : `bem acima da faixa ${BMI_RANGE_TEXT}`;

/** Nota do sono por média diária (AHA LE8: 7–9 h). 6–7 h ou 9–10 h → 70; menos de 6 h → 40. */
export function sleepScore(hoursAvg: number): number | null {
  if (!validScore(hoursAvg)) return null;
  if (hoursAvg < 6) return 40;
  if (hoursAvg < 7) return 70;
  if (hoursAvg <= 9) return 100;
  return 70; // 9–10 h (acima de 10 h também não é o ideal)
}
/** Nota dos passos por média diária: ≥ 6.000 → 100; 3.000–6.000 → 70; menos → 40. */
export function stepsScore(stepsAvg: number): number | null {
  if (!validScore(stepsAvg)) return null;
  if (stepsAvg >= 6000) return 100;
  if (stepsAvg >= 3000) return 70;
  return 40;
}

function bodyPillar(input: PillarsInput, now: Date): HealthPillar {
  const W = PILLAR_WINDOWS;
  const age = input.body?.ageYears;
  const weightRow = input.body?.weight && validScore(input.body.weight.value) && input.body.weight.value > 0 ? input.body.weight : null;
  const weightDate = toDate(weightRow?.at);
  const hasWeight = weightRow != null && within(weightDate, now, W.weightDays);
  if (age != null && age >= 0 && age < 18) {
    return pillar('body', null, 'no_data', 'Menor de 18 anos: o IMC infantil usa a curva de crescimento (outra conta).', hasWeight ? weightDate : null);
  }
  const heightCm = input.body?.heightCm;
  const bmi = hasWeight && weightRow && heightCm != null && heightCm >= 100 && heightCm <= 230
    ? round1(weightRow.value / (heightCm / 100) ** 2)
    : null;
  if (bmi == null || bmi < 12 || bmi > 80) {
    const detail = hasWeight
      ? 'Falta a altura no perfil para calcular o IMC. Complete o cadastro para esta área entrar.'
      : 'Registre peso e altura para calcular o IMC. Área opcional — não conta contra.';
    return pillar('body', null, 'no_data', detail, hasWeight ? weightDate : null);
  }
  // `fat` só conta quando é recente (≤ 180 dias) — bioimpedância velha não julga o corpo de hoje.
  const fatAny = input.body?.bodyFat ?? null;
  const fatAnyDate = toDate(fatAny?.at);
  const fat = fatAny && within(fatAnyDate, now, W.bodyFatDays) ? fatAny : null;
  const fatDate = fat ? fatAnyDate : null;
  const fatText = `Gordura corporal${fat?.pct != null ? ` ${String(fat.pct).replace('.', ',')}%` : ''} ${fat?.inRange ? 'em' : 'fora da'} faixa (${fat?.rangeOwner ?? 'faixa do aparelho'})`;
  // IMC não distingue músculo de gordura: quando a bioimpedância recente discorda do IMC, a área
  // fica "parcial" sem nota (nenhuma das duas "vence").
  if (fat && fat.inRange && bmiScore(bmi) !== 100) {
    return pillar('body', null, 'partial', `${fatText} — o IMC não distingue músculo de gordura.`, fatDate);
  }
  if (fat && !fat.inRange && bmiScore(bmi) === 100) {
    return pillar('body', null, 'partial', `${fatText} — o IMC sozinho não mostra isso.`, fatDate);
  }
  const detail = `IMC ${String(bmi).replace('.', ',')} — ${bmiBandText(bmi)}.`
    + (fat ? ` ${fatText}.` : fatAnyDate ? ' Bioimpedância com mais de 6 meses não entrou.' : '')
    + ' O IMC não distingue músculo de gordura.';
  return pillar('body', bmiScore(bmi), 'ready', detail, latestOf([fatDate, weightDate]));
}

// ───────────────────────── Rotina ─────────────────────────

function routinePillar(input: PillarsInput, now: Date): HealthPillar {
  const W = PILLAR_WINDOWS;
  const sleep = dailyAverage(input.routine?.sleepMinutes, now, W.routineDays, W.routineMinDays, (v) => v >= 60 && v <= 1440);
  const steps = dailyAverage(input.routine?.steps, now, W.routineDays, W.routineMinDays, (v) => v > 0 && v <= 200_000);
  const date = latestOf([sleep?.latest ?? null, steps?.latest ?? null]);
  const optional = 'Área opcional — não conta contra.';
  if (!sleep && !steps) {
    return pillar('routine', null, 'no_data', `Sem sono nem passos registrados em pelo menos ${W.routineMinDays} dos últimos ${W.routineDays} dias. ${optional}`, null);
  }
  const sleepText = sleep
    ? `Sono médio de ${fmtHours(sleep.avg / 60)} em ${sleep.days} ${sleep.days === 1 ? 'noite' : 'noites'} (meta 7–9 h)`
    : 'Sono sem dias suficientes';
  const stepsText = steps
    ? `${fmtInt(steps.avg)} passos por dia em ${steps.days} dias (meta 6.000)`
    : 'Passos sem dias suficientes';
  const scores = [sleep ? sleepScore(sleep.avg / 60) : null, steps ? stepsScore(steps.avg) : null].filter((s): s is number => s != null);
  const score = Math.round(scores.reduce((s, x) => s + x, 0) / scores.length);
  if (!sleep || !steps) {
    const missing = `${sleep ? 'Passos' : 'Sono'} sem dias suficientes (mínimo de ${W.routineMinDays})`;
    return pillar('routine', score, 'partial', `Só ${sleep ? 'sono' : 'passos'} até agora: ${sleep ? sleepText : stepsText}. ${missing}. ${optional}`, date);
  }
  return pillar('routine', score, 'ready', `${sleepText} · ${stepsText}.`, date);
}

// ───────────────────────── montagem ─────────────────────────

/** Sempre devolve as 4 áreas, na ordem Exames · Coração · Corpo · Rotina (ausência = no_data). */
export function computePillars(input: PillarsInput): HealthPillar[] {
  const now = toDate(input.now) ?? new Date();
  return [
    examsPillar(input),
    heartPillar(input, now),
    bodyPillar(input, now),
    routinePillar(input, now),
  ];
}

/** "Calculado com N de 4 áreas" — contam as áreas com algum dado (prontas e parciais). */
export function pillarsSummary(pillars: HealthPillar[]): string {
  const total = pillars.length || PILLAR_ORDER.length;
  const n = pillars.filter((p) => p.status !== 'no_data').length;
  return `Calculado com ${n} de ${total} áreas`;
}
