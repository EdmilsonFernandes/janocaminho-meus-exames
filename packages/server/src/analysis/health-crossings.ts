/**
 * health-crossings.ts — cruzamentos DETERMINÍSTICOS entre exames, peso, composição corporal,
 * canetas GLP-1, remédios e hábitos (sono, diário). Custo de IA zero.
 *
 * Para quê: o motor de correlações (correlation-engine.ts) só liga com 15+ dias de passos no
 * Health Connect. Quem só pesa, mede pressão, faz bioimpedância ou usa caneta nunca via
 * cruzamento nenhum. Aqui as regras usam o que a pessoa JÁ registrou.
 *
 * Filosofia (research-evolucao-2026-12/02 + 05 §3): o app só diz que duas coisas mudaram NO
 * MESMO PERÍODO e que, na literatura, costumam andar juntas. NUNCA afirma causa, NUNCA
 * diagnostica, NUNCA sugere remédio/suplemento/dose/dieta. Toda regra termina numa pergunta
 * pronta para o médico.
 *
 * Estrutura: cada regra é uma função PURA (CrossingFacts → Crossing | null). O carregador
 * (loadCrossingFacts) só busca e normaliza; em evaluateCrossings cada regra roda em try/catch —
 * uma regra que quebra não derruba as outras.
 *
 * Bloqueios duros: menor de 18 anos (limiar de adulto), exame com CPF divergente, PCR-us > 10
 * mg/L (infecção aguda não é hábito), dado com > 18 meses, unidades diferentes entre as duas
 * medições, valor fora de plausibilidade. Urgência (urgency.ts) é camada própria: este contrato
 * só traz `items`; quem exibe mostra a urgência acima.
 */
import { prisma } from '../prisma';
import { isExcludedByIdentity } from '../utils/examIdentity';
import { canonicalName, normalizeKey, parseNumeric } from '../utils/normalize';
import { toCanonicalUnit } from '../utils/units';
import { collapseAdjacentNearDupes } from './dedup';
import { CLINICAL_INDICES } from './clinical-indices';
import { lastBrDays } from './daily-log-utils';

// ───────────────────────────── tipos (contrato) ─────────────────────────────

export type CrossingTone = 'positive' | 'attention' | 'info';

export interface CrossingFact { label: string; value: string }

/** Um cruzamento — shape do `GET /api/crossings` (docs/design/2026-12-03-evolucao-contratos.md). */
export interface Crossing {
  /** chave estável da regra (ex.: 'peso_glicemia'). */
  id: string;
  /** família da regra: 'peso' | 'glp1' | 'remedio' | 'sono' | 'diario' | 'treino'. */
  kind: string;
  tone: CrossingTone;
  title: string;
  /** 2–3 linhas, linguagem de coexistência temporal. */
  text: string;
  /** pergunta pronta para a consulta. */
  questionForDoctor: string;
  /** diretriz/estudo que sustenta a associação (sem link externo). */
  source?: { label: string };
  /** datas das medições usadas (ISO). */
  period: { from: string; to: string };
  /** os números mostrados, com unidade e data. */
  facts: CrossingFact[];
}

// ───────────────────────────── tipos (fatos normalizados) ─────────────────────────────

export interface AnalytePoint {
  value: number;
  /** unidade canônica do analito (todas as conversões conhecidas já aplicadas). */
  unit: string;
  at: Date;
  refLow: number | null;
  refHigh: number | null;
  isAbnormal: boolean;
}
export interface WeightPoint { kg: number; at: Date; source: 'balanca' | 'bioimpedancia' }
export interface BpPoint { sys: number; dia: number; at: Date }
export interface SleepPoint { minutes: number; at: Date }
export interface BodyCompPoint {
  at: Date;
  weightKg: number;
  fatFreeMassKg: number | null;
  skeletalMuscleKg: number | null;
  device: string | null;
}
export type MedKind = 'metformina' | 'insulina' | 'diabetes' | 'glp1' | 'estatina' | 'levotiroxina';
export interface MedFact { name: string; kind: MedKind; startedAt: Date | null }
export interface Glp1Fact { active: boolean; startedAt: Date | null; lastDoseAt: Date | null; drug: string | null }

export interface CrossingFacts {
  now: Date;
  /** null = data de nascimento não informada (não é menor confirmado). */
  ageYears: number | null;
  /** perfil clínico menciona gestação → regras de peso/composição bloqueadas. */
  pregnant: boolean;
  /** séries por analito canônico, em ordem crescente de data, deduplicadas, unidade canônica. */
  series: Record<string, AnalytePoint[]>;
  weights: WeightPoint[];
  bp: BpPoint[];
  sleep: SleepPoint[];
  bodyComp: BodyCompPoint[];
  meds: MedFact[];
  glp1: Glp1Fact | null;
  /** dias com cansaço (CANSAICO) nos últimos 14 dias. */
  fatigueDays: number;
  /** dias com falta de ar (FALTA_AR) nos últimos 14 dias. */
  breathlessDays: number;
  /** datas dos exames (sem CPF divergente) na janela de 18 meses. */
  examDates: Date[];
}

// ───────────────────────────── constantes ─────────────────────────────

export const DAY_MS = 86_400_000;
export const MONTH_MS = 30 * DAY_MS;
/** Janela máxima de qualquer medição usada (exames, peso, bioimpedância). */
export const CROSSINGS_MAX_AGE_MONTHS = 18;
export const ADULT_MIN_AGE = 18;
export const CROSSINGS_MAX_ITEMS = 8;

const TONE_RANK: Record<CrossingTone, number> = { attention: 0, positive: 1, info: 2 };

/**
 * Redução de segurança (defesa em profundidade, espelho do diagnosticGuard): nenhum texto
 * gerado pode afirmar causa, diagnosticar ou sugerir dose/suplemento. Um cruzamento cujo
 * texto viole isto é DESCARTADO — nunca exibido.
 */
const UNSAFE_TEXT_RX =
  /causou|causad[oa] por|porque você|por causa d|devido (ao|à|a)|graças a|conseguiu curar|está curad[oa]|você tem (diabetes|anemia|hipotireoidismo|esteatose|gota|obesidade)|você está (com|doente)|\b(aumente|reduza|suspenda|tom(e|a)) (a dose|o remédio|a levotiroxina|a estatina|a metformina|\d+\s?(mg|mcg|ui|gotas))/i;

// ───────────────────────────── analitos ─────────────────────────────

interface AnalyteCfg {
  label: string;
  unit: string;
  /** faixa plausível na unidade canônica (fora dela = erro de escala/extração → descarta). */
  plausible: [number, number];
  /** outras grafias que nameCanonical pode trazer (linhas antigas, labs variados). */
  aliases: string[];
  /** unidades equivalentes à canônica (chave de unidade, ver unitKey). */
  eq?: string[];
}

const ANALYTES: Record<string, AnalyteCfg> = {
  GLICEMIA: { label: 'Glicemia de jejum', unit: 'mg/dL', plausible: [30, 600], aliases: ['GLICOSE', 'GLICEMIA JEJUM', 'GLICEMIA DE JEJUM', 'GLIC'] },
  HEMOGLOBINA_GLICADA: { label: 'Hemoglobina glicada', unit: '%', plausible: [3, 20], aliases: ['HBA1C', 'GLICADA', 'HEMOGLOBINA GLICADA'] },
  TRIGLICERIDES: { label: 'Triglicerídeos', unit: 'mg/dL', plausible: [20, 2000], aliases: ['TRIGLICERIDEOS', 'TRIGLICERIDIOS', 'TG', 'TRIG'] },
  LDL: { label: 'LDL', unit: 'mg/dL', plausible: [10, 600], aliases: ['LDL COLESTEROL', 'COLESTEROL LDL', 'LDL C'] },
  TGP: { label: 'TGP', unit: 'U/L', plausible: [2, 2000], aliases: ['ALT', 'GPT', 'ALANINA AMINOTRANSFERASE'], eq: ['ui/l'] },
  TGO: { label: 'TGO', unit: 'U/L', plausible: [2, 3000], aliases: ['AST', 'GOT', 'ASPARTATO AMINOTRANSFERASE'], eq: ['ui/l'] },
  PLAQUETAS: { label: 'Plaquetas', unit: '10³/µL', plausible: [5, 1500], aliases: ['PLT', 'PLAQUETOCITOS'] },
  PCR: { label: 'PCR-ultrassensível', unit: 'mg/L', plausible: [0, 300], aliases: ['PCR_US', 'PCR ULTRASSENSIVEL', 'PROTEINA C REATIVA', 'PROTEINA C REATIVA ULTRASSENSIVEL', 'PROTEINA C REATIVA US', 'HS-CRP'] },
  TSH: { label: 'TSH', unit: 'mUI/L', plausible: [0.005, 500], aliases: ['HORMONIO TIREOESTIMULANTE'], eq: ['uui/ml', 'uiu/ml', 'miu/l'] },
  FERRITINA: { label: 'Ferritina', unit: 'ng/mL', plausible: [1, 5000], aliases: ['FERRITINA SERICA'], eq: ['ug/l'] },
  HEMOGLOBINA: { label: 'Hemoglobina', unit: 'g/dL', plausible: [3, 25], aliases: ['HGB', 'HB'] },
  VITAMINA_B12: { label: 'Vitamina B12', unit: 'pg/mL', plausible: [50, 5000], aliases: ['B12', 'COBALAMINA'], eq: ['ng/l'] },
  ACIDO_URICO: { label: 'Ácido úrico', unit: 'mg/dL', plausible: [0.5, 20], aliases: ['AU', 'ACIDO URICO'] },
};
/** Analitos com conversão canônica registrada em utils/units.ts (mg/dL ↔ mmol/L, g/dL ↔ g/L). */
const CONVERTIBLE = new Set(['GLICEMIA', 'HEMOGLOBINA', 'TRIGLICERIDES', 'LDL']);

const ALIAS_TO_CANONICAL = new Map<string, string>();
for (const [canonical, cfg] of Object.entries(ANALYTES)) {
  ALIAS_TO_CANONICAL.set(normalizeKey(canonical), canonical);
  for (const a of cfg.aliases) ALIAS_TO_CANONICAL.set(normalizeKey(a), canonical);
}

/** Chave de unidade: minúscula, sem espaço/ponto, µ→u. 'mg/dL' → 'mg/dl', 'µUI/mL' → 'uui/ml'. */
export const unitKey = (u: string | null | undefined): string => (u ?? '').toLowerCase().replace(/[\s.]/g, '').replace(/µ/g, 'u');

/**
 * Converte (valor, unidade) à unidade canônica do analito. null = unidade desconhecida,
 * escala incompatível ou valor implausível → o ponto NÃO entra na série (nunca compara
 * escalas diferentes: mg/dL com mmol/L, % com mmol/mol).
 */
export function toAnalyteUnit(canonical: string, raw: number, unit: string | null): number | null {
  const cfg = ANALYTES[canonical];
  if (!cfg || !Number.isFinite(raw)) return null;
  const u = unitKey(unit);
  let v: number | null = null;
  if (canonical === 'PLAQUETAS') {
    v = raw > 10000 ? raw / 1000 : raw; // absoluto (/µL) → 10³/µL (mesma regra do cross-insights)
  } else if (canonical === 'PCR') {
    if (u === 'mg/l') v = raw;
    else if (u === 'mg/dl') v = raw * 10;
  } else if (CONVERTIBLE.has(canonical)) {
    v = toCanonicalUnit(canonical, raw, unit)?.value ?? null;
  } else {
    v = u === unitKey(cfg.unit) || (cfg.eq ?? []).includes(u) ? raw : null;
  }
  if (v == null) return null;
  const [lo, hi] = cfg.plausible;
  return v >= lo && v <= hi ? v : null;
}

/** Peso válido em kg (balança: kg | g | lb). null = unidade desconhecida ou implausível. */
export function toWeightKg(raw: number, unit: string | null): number | null {
  if (!Number.isFinite(raw)) return null;
  const u = unitKey(unit);
  const v = u === 'kg' ? raw : u === 'g' ? raw / 1000 : u === 'lb' || u === 'lbs' ? raw * 0.45359237 : null;
  return v != null && v >= 25 && v <= 400 ? v : null;
}

// ───────────────────────────── formatação pt-BR ─────────────────────────────

const fmtNum = (n: number, maxDec = 1): string => n.toLocaleString('pt-BR', { maximumFractionDigits: maxDec });
/** Data civil do dado no fuso UTC (datas do app são meia-noite/meio-dia UTC — imune ao fuso do servidor). */
export const fmtDate = (d: Date): string => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
const fmtDateShort = (d: Date): string => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'UTC' });
const iso = (d: Date): string => d.toISOString();
const daysBetween = (a: Date, b: Date): number => Math.round((b.getTime() - a.getTime()) / DAY_MS);
/** Variação % de prior → latest (negativa = caiu). null se prior = 0. */
export function changePct(prior: number, latest: number): number | null {
  if (prior === 0) return null;
  return ((latest - prior) / Math.abs(prior)) * 100;
}
const pctTxt = (p: number): string => `${p > 0 ? '+' : p < 0 ? '-' : ''}${fmtNum(Math.abs(p))}%`;
/** Perda de peso em % do peso inicial (positivo = perdeu). */
const lossPct = (beforeKg: number, afterKg: number): number => ((beforeKg - afterKg) / beforeKg) * 100;
const hoursTxt = (minutes: number): string => `${Math.floor(minutes / 60)}h${String(Math.round(minutes % 60)).padStart(2, '0')}`;
/** Valor com unidade: "96 mg/dL", "5,7%" (percentual sem espaço). */
const val = (v: number, unit: string): string => `${fmtNum(v)}${unit === '%' ? '' : ' '}${unit}`;

const span = (dates: Date[]): [Date, Date] => {
  const ts = dates.map((d) => d.getTime());
  return [new Date(Math.min(...ts)), new Date(Math.max(...ts))];
};
/** Fato "Período" com a primeira e a última data usadas pela regra. */
const periodFact = (dates: Date[]): CrossingFact => {
  const [from, to] = span(dates);
  return { label: 'Período', value: `${fmtDate(from)} → ${fmtDate(to)}` };
};
const period = (dates: Date[]): { from: string; to: string } => {
  const [from, to] = span(dates);
  return { from: iso(from), to: iso(to) };
};
const rangeTxt = (p: AnalytePoint): string => (p.refLow != null && p.refHigh != null ? `${fmtNum(p.refLow)}–${fmtNum(p.refHigh)}` : p.refHigh != null ? `até ${fmtNum(p.refHigh)}` : p.refLow != null ? `a partir de ${fmtNum(p.refLow)}` : '');

// ───────────────────────────── helpers puros sobre os fatos ─────────────────────────────

interface Pair<T> { prior: T; latest: T }

/** Últimos dois pontos da série com intervalo mínimo (dias) — e máximo opcional. Unidades já conferidas na série. */
function lastPair<T extends { at: Date }>(pts: T[], minDays: number, maxDays = Infinity): Pair<T> | null {
  if (pts.length < 2) return null;
  const latest = pts[pts.length - 1];
  const prior = pts[pts.length - 2];
  const gap = daysBetween(prior.at, latest.at);
  if (gap < minDays || gap > maxDays) return null;
  return { prior, latest };
}

/** Ponto mais próximo de `t` dentro de ±tolDays. */
function nearestBy<T extends { at: Date }>(pts: T[], t: Date, tolDays: number): T | null {
  let best: T | null = null;
  let bestGap = Infinity;
  for (const p of pts) {
    const gap = Math.abs(daysBetween(p.at, t));
    if (gap <= tolDays && gap < bestGap) { best = p; bestGap = gap; }
  }
  return best;
}

/**
 * Dois pesos "ao redor" de duas coletas: o peso mais próximo de cada data (±30 dias), distintos
 * e com ≥ 14 dias entre si. É o "≥ 2 pesos entre as duas coletas" das regras peso × exame.
 */
export function weightsAround(weights: WeightPoint[], from: Date, to: Date, tolDays = 30): Pair<WeightPoint> | null {
  const before = nearestBy(weights, from, tolDays);
  const after = nearestBy(weights, to, tolDays);
  if (!before || !after) return null;
  if (after.at.getTime() <= before.at.getTime() || daysBetween(before.at, after.at) < 14) return null;
  return { prior: before, latest: after };
}

/**
 * Perda rápida: o par de pesos mais recente com perda ≥ minLoss% em ≤ maxDays.
 * (paradoxo do ácido úrico / queda de nutrientes em emagrecimento rápido)
 */
export function rapidLoss(weights: WeightPoint[], minLoss: number, maxDays: number): (Pair<WeightPoint> & { pct: number }) | null {
  let best: (Pair<WeightPoint> & { pct: number }) | null = null;
  for (let i = 0; i < weights.length; i++) {
    for (let j = i + 1; j < weights.length; j++) {
      const a = weights[i];
      const b = weights[j];
      const gap = daysBetween(a.at, b.at);
      if (gap < 14 || gap > maxDays) continue;
      const pct = lossPct(a.kg, b.kg);
      if (pct < minLoss) continue;
      if (!best || b.at > best.latest.at || (b.at.getTime() === best.latest.at.getTime() && a.at > best.prior.at)) best = { prior: a, latest: b, pct };
    }
  }
  return best;
}

const lastPoint = (f: CrossingFacts, key: string, maxAgeMonths = CROSSINGS_MAX_AGE_MONTHS): AnalytePoint | null => {
  const pts = f.series[key];
  if (!pts || pts.length === 0) return null;
  const p = pts[pts.length - 1];
  return daysBetween(p.at, f.now) <= maxAgeMonths * 30 ? p : null;
};

const MED_LIST: Record<MedKind, string> = { metformina: 'metformina', insulina: 'insulina', diabetes: 'remédio para diabetes', glp1: 'caneta GLP-1', estatina: 'estatina', levotiroxina: 'levotiroxina' };
const uniqueKinds = (f: CrossingFacts, kinds: MedKind[]): MedKind[] => kinds.filter((k) => f.meds.some((m) => m.kind === k));

/** "No mesmo período você também usava metformina e caneta GLP-1." — contexto de remédio quando ele existe. */
function medsNote(f: CrossingFacts, kinds: MedKind[]): string {
  const present = uniqueKinds(f, kinds);
  const glp1 = kinds.includes('glp1') && f.glp1?.active && !present.includes('glp1');
  const names = present.map((k) => MED_LIST[k]);
  if (glp1) names.push('caneta GLP-1');
  if (names.length === 0) return '';
  const txt = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
  return ` No mesmo período você também usava ${txt}.`;
}

const glp1Active = (f: CrossingFacts): boolean => !!f.glp1?.active || f.meds.some((m) => m.kind === 'glp1');

/** FIB-4 na data do TGP mais recente (TGO/TGP/plaquetas da mesma coleta, ±3 dias) — fórmula do registro clínico. */
function fib4Around(f: CrossingFacts, around: Date): number | null {
  const idx = CLINICAL_INDICES.find((i) => i.key === 'fib4');
  if (!idx || f.ageYears == null) return null;
  const near = (key: string): number | null => {
    const pts = f.series[key] ?? [];
    for (let i = pts.length - 1; i >= 0; i--) if (Math.abs(daysBetween(pts[i].at, around)) <= 3) return pts[i].value;
    return null;
  };
  const tgo = near('TGO');
  const tgp = near('TGP');
  const plq = near('PLAQUETAS');
  if (tgo == null || tgp == null || plq == null) return null;
  const v = idx.formula({ TGO: tgo, TGP: tgp, PLAQUETAS: plq }, { ageYears: f.ageYears });
  return v != null && Number.isFinite(v) ? v : null;
}

const outOfRange = (p: AnalytePoint): boolean => (p.refLow != null && p.value < p.refLow) || (p.refHigh != null && p.value > p.refHigh);

// ───────────────────────────── regras (PURAS) ─────────────────────────────

type Rule = (f: CrossingFacts) => Crossing | null;

/** Bloqueio comum às regras de peso/composição: gestante declarada usa faixas próprias. */
const weightAllowed = (f: CrossingFacts): boolean => !f.pregnant;

function weightFacts(w: Pair<WeightPoint>): CrossingFact[] {
  return [
    { label: 'Peso', value: `${fmtNum(w.prior.kg)} → ${fmtNum(w.latest.kg)} kg` },
    { label: 'Variação do peso', value: `${fmtNum(w.latest.kg - w.prior.kg, 1)} kg (${pctTxt(-lossPct(w.prior.kg, w.latest.kg))})` },
  ];
}

const DIABETES_KINDS: MedKind[] = ['metformina', 'insulina', 'diabetes', 'glp1'];

/** HbA1c: cai ≥ 0,3 ponto percentual (absoluto — reflete ~3 meses, exige ≥ 60 dias). Glicemia: cai ≥ 8% (≥ 30 dias). */
const GLYCEMIC: Array<{ key: string; minDays: number; drop: (prior: number, latest: number) => number | null }> = [
  { key: 'HEMOGLOBINA_GLICADA', minDays: 60, drop: (prior, latest) => (prior - latest >= 0.3 ? -(changePct(prior, latest) ?? 0) : null) },
  { key: 'GLICEMIA', minDays: 30, drop: (prior, latest) => { const c = changePct(prior, latest); return c != null && c <= -8 ? -c : null; } },
];

/** Peso × glicemia de jejum / HbA1c — queda (positivo) ou subida conjunta (atenção, tom neutro). */
export const rulePesoGlicemia: Rule = (f) => {
  if (!weightAllowed(f)) return null;
  for (const { key, minDays, drop } of GLYCEMIC) {
    const pair = lastPair(f.series[key] ?? [], minDays);
    if (!pair) continue;
    const w = weightsAround(f.weights, pair.prior.at, pair.latest.at);
    if (!w) continue;
    const loss = lossPct(w.prior.kg, w.latest.kg);
    const chg = changePct(pair.prior.value, pair.latest.value);
    if (chg == null) continue;
    const label = ANALYTES[key].label;
    const unit = pair.latest.unit;
    const dates = [pair.prior.at, pair.latest.at, w.prior.at, w.latest.at];
    const fromTxt = val(pair.prior.value, unit);
    const toTxt = val(pair.latest.value, unit);
    const facts = [periodFact(dates), ...weightFacts(w),
      { label, value: `${fmtNum(pair.prior.value)} → ${fmtNum(pair.latest.value)}${unit === '%' ? '' : ' '}${unit} (${pctTxt(chg)})` }];

    if (loss >= 3 && drop(pair.prior.value, pair.latest.value) != null) {
      return {
        id: 'peso_glicemia', kind: 'peso', tone: 'positive',
        title: 'Peso e açúcar no sangue caíram juntos',
        text: `Entre ${fmtDateShort(pair.prior.at)} e ${fmtDate(pair.latest.at)}, seu peso foi de ${fmtNum(w.prior.kg)} para ${fmtNum(w.latest.kg)} kg (${fmtNum(loss, 1)}% a menos) e, no mesmo período, a ${label.toLowerCase()} foi de ${fromTxt} para ${toTxt}. Na literatura, perder a partir de 3% do peso costuma andar junto com um açúcar no sangue mais baixo.${medsNote(f, DIABETES_KINDS)} Alimentação, sono e genética também contam.`,
        questionForDoctor: `Meu peso caiu ${fmtNum(loss, 1)}% e minha ${label.toLowerCase()} foi de ${fromTxt} para ${toTxt} entre ${fmtDateShort(pair.prior.at)} e ${fmtDate(pair.latest.at)}. Essa evolução está de acordo com o plano que montamos?`,
        source: { label: 'ADA — Standards of Care in Diabetes 2026 (Seção 8: obesidade e controle de peso)' },
        period: period(dates), facts,
      };
    }
    if (loss <= -5 && chg >= 10) {
      const gain = -loss;
      return {
        id: 'peso_glicemia', kind: 'peso', tone: 'attention',
        title: 'Peso e açúcar no sangue subiram no mesmo período',
        text: `Entre ${fmtDateShort(pair.prior.at)} e ${fmtDate(pair.latest.at)}, seu peso foi de ${fmtNum(w.prior.kg)} para ${fmtNum(w.latest.kg)} kg (${fmtNum(gain, 1)}% a mais) e, no mesmo período, a ${label.toLowerCase()} passou de ${fromTxt} para ${toTxt}. Peso e açúcar no sangue costumam andar juntos. Leve os dois números à próxima consulta para conversar sobre hábitos e acompanhamento.${medsNote(f, DIABETES_KINDS)}`,
        questionForDoctor: `Meu peso subiu ${fmtNum(gain, 1)}% e minha ${label.toLowerCase()} passou de ${fromTxt} para ${toTxt} neste período. O que vale ajustar no meu acompanhamento?`,
        source: { label: 'ADA — Standards of Care in Diabetes 2026; OMA/NLA 2024 — obesidade e dislipidemia' },
        period: period(dates), facts,
      };
    }
  }
  return null;
};

/** Peso × triglicerídeos — queda conjunta (positivo). */
export const rulePesoTriglicerides: Rule = (f) => {
  if (!weightAllowed(f)) return null;
  const pair = lastPair(f.series.TRIGLICERIDES ?? [], 30);
  if (!pair) return null;
  const w = weightsAround(f.weights, pair.prior.at, pair.latest.at);
  if (!w) return null;
  const loss = lossPct(w.prior.kg, w.latest.kg);
  const chg = changePct(pair.prior.value, pair.latest.value);
  if (loss < 3 || chg == null || chg > -15) return null;
  const dates = [pair.prior.at, pair.latest.at, w.prior.at, w.latest.at];
  const back = pair.latest.value <= (pair.latest.refHigh ?? Infinity);
  return {
    id: 'peso_triglicerides', kind: 'peso', tone: 'positive',
    title: 'Peso e triglicerídeos caíram juntos',
    text: `Entre ${fmtDateShort(pair.prior.at)} e ${fmtDate(pair.latest.at)}, seu peso caiu de ${fmtNum(w.prior.kg)} para ${fmtNum(w.latest.kg)} kg (${fmtNum(loss, 1)}% a menos) e seus triglicerídeos foram de ${fmtNum(pair.prior.value)} para ${fmtNum(pair.latest.value)} mg/dL (${pctTxt(chg)}). Em estudos clínicos, cada quilo perdido costuma acompanhar cerca de 4 mg/dL a menos nos triglicerídeos — além do papel da alimentação, do açúcar e do álcool. Triglicerídeos também variam com a refeição da véspera da coleta.${back ? ' Neste exame, o valor voltou à faixa do laboratório.' : ''}`,
    questionForDoctor: `Meu peso caiu ${fmtNum(loss, 1)}% e meus triglicerídeos foram de ${fmtNum(pair.prior.value)} para ${fmtNum(pair.latest.value)} mg/dL entre ${fmtDateShort(pair.prior.at)} e ${fmtDate(pair.latest.at)}. Como está meu risco cardiovascular com essa evolução?`,
    source: { label: 'Hasan et al., JCEM 2020 — meta-análise de 73 ensaios de perda de peso e lipídios' },
    period: period(dates),
    facts: [periodFact(dates), ...weightFacts(w), { label: 'Triglicerídeos', value: `${fmtNum(pair.prior.value)} → ${fmtNum(pair.latest.value)} mg/dL (${pctTxt(chg)})` }],
  };
};

/** Peso × TGP — TGP antes fora da faixa; com FIB-4 ≥ 1,45 o texto diz que o fígado segue pedindo acompanhamento. */
export const rulePesoTgp: Rule = (f) => {
  if (!weightAllowed(f)) return null;
  const pair = lastPair(f.series.TGP ?? [], 60);
  if (!pair) return null;
  const wasHigh = pair.prior.isAbnormal || (pair.prior.refHigh != null && pair.prior.value > pair.prior.refHigh);
  if (!wasHigh) return null;
  const w = weightsAround(f.weights, pair.prior.at, pair.latest.at);
  if (!w) return null;
  const loss = lossPct(w.prior.kg, w.latest.kg);
  const chg = changePct(pair.prior.value, pair.latest.value);
  if (loss < 5 || chg == null || chg > -15) return null;
  const dates = [pair.prior.at, pair.latest.at, w.prior.at, w.latest.at];
  const back = !outOfRange(pair.latest);
  const fib4 = fib4Around(f, pair.latest.at);
  const fibHigh = fib4 != null && fib4 >= 1.45;
  const base = `Entre ${fmtDateShort(pair.prior.at)} e ${fmtDate(pair.latest.at)}, seu peso caiu ${fmtNum(loss, 1)}% e sua TGP foi de ${fmtNum(pair.prior.value)} para ${fmtNum(pair.latest.value)} U/L${back ? ', de volta à faixa do laboratório' : ''}. Diretrizes de fígado mostram que perder de 5% a 10% do peso costuma reduzir a gordura e a inflamação no fígado.`;
  const facts: CrossingFact[] = [periodFact(dates), ...weightFacts(w), { label: 'TGP', value: `${fmtNum(pair.prior.value)} → ${fmtNum(pair.latest.value)} U/L (${pctTxt(chg)})` }];
  if (fibHigh) facts.push({ label: 'FIB-4 (neste exame)', value: fmtNum(fib4, 2) });
  return {
    id: 'peso_tgp', kind: 'peso', tone: fibHigh ? 'attention' : 'positive',
    title: fibHigh ? 'TGP caiu junto com o peso; FIB-4 pede acompanhamento' : 'Peso caiu e a TGP veio para a faixa',
    text: fibHigh
      ? `${base} A TGP melhorou, mas o índice FIB-4 (${fmtNum(fib4, 2)}) calculado nestes exames continua pedindo acompanhamento médico.`
      : `${base} Vale mostrar essa evolução ao médico.`,
    questionForDoctor: fibHigh
      ? `Minha TGP caiu de ${fmtNum(pair.prior.value)} para ${fmtNum(pair.latest.value)} U/L junto com a perda de peso, mas o FIB-4 deu ${fmtNum(fib4, 2)}. Preciso de mais exames para o fígado?`
      : `Minha TGP caiu de ${fmtNum(pair.prior.value)} para ${fmtNum(pair.latest.value)} U/L junto com ${fmtNum(loss, 1)}% de perda de peso. Como está a saúde do meu fígado agora?`,
    source: { label: 'EASL–EASD–EASO 2024 — diretriz de prática clínica em esteatose hepática (MASLD)' + (fibHigh ? '; Sterling et al., Hepatology 2006 (FIB-4)' : '') },
    period: period(dates), facts,
  };
};

/** Bloqueio duro: PCR-us > 10 mg/L é infecção aguda, não hábito. */
export const PCR_MAX_MG_L = 10;

/** Peso × PCR-us — só com as duas dosagens ≤ 10 mg/L. */
export const rulePesoPcr: Rule = (f) => {
  if (!weightAllowed(f)) return null;
  const pair = lastPair(f.series.PCR ?? [], 60);
  if (!pair) return null;
  if (pair.prior.value > PCR_MAX_MG_L || pair.latest.value > PCR_MAX_MG_L) return null;
  const w = weightsAround(f.weights, pair.prior.at, pair.latest.at);
  if (!w) return null;
  const loss = lossPct(w.prior.kg, w.latest.kg);
  const chg = changePct(pair.prior.value, pair.latest.value);
  if (loss < 5 || chg == null || chg > -25) return null;
  const dates = [pair.prior.at, pair.latest.at, w.prior.at, w.latest.at];
  return {
    id: 'peso_pcr', kind: 'peso', tone: 'positive',
    title: 'Peso e inflamação de baixo grau caíram juntos',
    text: `Entre ${fmtDateShort(pair.prior.at)} e ${fmtDate(pair.latest.at)}, você reduziu ${fmtNum(loss, 1)}% do peso e sua PCR-ultrassensível caiu de ${fmtNum(pair.prior.value)} para ${fmtNum(pair.latest.value)} mg/L (${pctTxt(chg)}). Reduzir o excesso de gordura corporal costuma caminhar junto com menos inflamação de baixo grau no organismo — um bom sinal para comentar com seu médico.`,
    questionForDoctor: `Minha PCR-ultrassensível caiu de ${fmtNum(pair.prior.value)} para ${fmtNum(pair.latest.value)} mg/L junto com a perda de peso. Alguma outra medida de inflamação vale acompanhar?`,
    source: { label: 'POUNDS LOST e SHAPE-2 — ensaios de perda de peso e PCR-ultrassensível' },
    period: period(dates),
    facts: [periodFact(dates), ...weightFacts(w), { label: 'PCR-ultrassensível', value: `${fmtNum(pair.prior.value)} → ${fmtNum(pair.latest.value)} mg/L (${pctTxt(chg)})` }],
  };
};

/** Peso × TSH — TSH antes entre 4,5 e 10 mUI/L; com levotiroxina ativa o texto muda. */
export const rulePesoTsh: Rule = (f) => {
  if (!weightAllowed(f)) return null;
  const pair = lastPair(f.series.TSH ?? [], 60);
  if (!pair) return null;
  if (pair.prior.value < 4.5 || pair.prior.value >= 10) return null;
  const w = weightsAround(f.weights, pair.prior.at, pair.latest.at);
  if (!w) return null;
  const loss = lossPct(w.prior.kg, w.latest.kg);
  const chg = changePct(pair.prior.value, pair.latest.value);
  if (loss < 5 || chg == null || chg > -20) return null;
  const dates = [pair.prior.at, pair.latest.at, w.prior.at, w.latest.at];
  const levo = uniqueKinds(f, ['levotiroxina']).length > 0;
  const back = !outOfRange(pair.latest);
  const base = `Entre ${fmtDateShort(pair.prior.at)} e ${fmtDate(pair.latest.at)}, seu peso caiu ${fmtNum(loss, 1)}% e seu TSH foi de ${fmtNum(pair.prior.value)} para ${fmtNum(pair.latest.value)} mUI/L${back ? ', de volta à faixa do laboratório' : ''}.`;
  return {
    id: 'peso_tsh', kind: 'peso', tone: 'positive',
    title: 'Peso caiu e o TSH veio para a faixa',
    text: levo
      ? `${base} Em quem usa levotiroxina, o peso também pode influenciar a necessidade do hormônio. Não mude a dose sem orientação do seu médico — leve essa comparação à consulta.`
      : `${base} Estudos mostram que pequenas elevações do TSH costumam reduzir junto com a perda de peso. Leve essa comparação na próxima consulta.`,
    questionForDoctor: levo
      ? `Uso levotiroxina e meu TSH caiu de ${fmtNum(pair.prior.value)} para ${fmtNum(pair.latest.value)} mUI/L junto com a perda de peso. A dose que uso segue adequada?`
      : `Meu TSH caiu de ${fmtNum(pair.prior.value)} para ${fmtNum(pair.latest.value)} mUI/L junto com a perda de peso. Segue precisando de acompanhamento?`,
    source: { label: 'Nayak et al. 2025 (meta-análise); Biondi et al. 2023 — TSH e excesso de peso' },
    period: period(dates),
    facts: [periodFact(dates), ...weightFacts(w), { label: 'TSH', value: `${fmtNum(pair.prior.value)} → ${fmtNum(pair.latest.value)} mUI/L (${pctTxt(chg)})` }, ...(levo ? [{ label: 'Levotiroxina', value: 'uso contínuo registrado' }] : [])],
  };
};

/** Bioimpedância — perda de peso com mais de 30% vindo de massa magra ou ≥ 1,2 kg de músculo esquelético. */
export const ruleGlp1Musculo: Rule = (f) => {
  if (!weightAllowed(f)) return null;
  const pts = f.bodyComp;
  if (pts.length < 2) return null;
  const latest = pts[pts.length - 1];
  const prior = pts[pts.length - 2];
  const gap = daysBetween(prior.at, latest.at);
  if (gap < 28) return null;
  const loss = prior.weightKg - latest.weightKg;
  if (loss < 3) return null;
  const leanDelta = prior.fatFreeMassKg != null && latest.fatFreeMassKg != null ? prior.fatFreeMassKg - latest.fatFreeMassKg : null;
  const smDelta = prior.skeletalMuscleKg != null && latest.skeletalMuscleKg != null ? prior.skeletalMuscleKg - latest.skeletalMuscleKg : null;
  const share = leanDelta != null ? (leanDelta / loss) * 100 : null;
  const smLost = smDelta != null && smDelta >= 1.2;
  if (!(share != null && share > 30) && !smLost) return null;
  const glp1 = glp1Active(f);
  const deviceDiffers = !!prior.device && !!latest.device && prior.device !== latest.device;
  const parts: string[] = [];
  if (leanDelta != null && share != null && share > 30) parts.push(`cerca de ${fmtNum(leanDelta, 1)} kg (${fmtNum(share, 1)}%) disso vieram de massa magra`);
  if (smDelta != null && smLost) parts.push(`${fmtNum(smDelta, 1)} kg de músculo esquelético a menos`);
  const facts: CrossingFact[] = [periodFact([prior.at, latest.at]),
    { label: 'Peso nas bioimpedâncias', value: `${fmtNum(prior.weightKg)} → ${fmtNum(latest.weightKg)} kg (${fmtNum(loss, 1)} kg a menos em ${gap} dias)` }];
  if (leanDelta != null) facts.push({ label: 'Massa livre de gordura', value: `${fmtNum(prior.fatFreeMassKg!)} → ${fmtNum(latest.fatFreeMassKg!)} kg` });
  if (smDelta != null) facts.push({ label: 'Músculo esquelético', value: `${fmtNum(prior.skeletalMuscleKg!)} → ${fmtNum(latest.skeletalMuscleKg!)} kg` });
  if (glp1) facts.push({ label: 'Caneta GLP-1', value: 'uso ativo registrado' });
  return {
    id: 'glp1_musculo', kind: 'glp1', tone: 'attention',
    title: 'Parte do peso perdido veio de massa magra',
    text: `Entre ${fmtDateShort(prior.at)} e ${fmtDate(latest.at)}, você perdeu ${fmtNum(loss, 1)} kg${glp1 ? ' em um período em que registra uso de caneta GLP-1' : ''}, e ${parts.join(' e ')}. Em emagrecimentos mais rápidos, parte do peso pode sair do músculo. Converse com seu médico ou nutricionista sobre como proteger sua massa magra. Hidratação e horário do exame podem alterar a leitura da bioimpedância.${deviceDiffers ? ' As duas medições foram em aparelhos diferentes, o que dificulta a comparação.' : ''}`,
    questionForDoctor: `Perdi ${fmtNum(loss, 1)} kg entre duas bioimpedâncias${parts.length ? ` — ${parts.join(' e ')}` : ''}. O que podemos fazer para preservar músculo neste emagrecimento?`,
    source: { label: 'Gatto et al., Springer 2025 — agonistas de GLP-1 e massa muscular' },
    period: period([prior.at, latest.at]), facts,
  };
};

/** Emagrecimento rápido (≥ 5% em ≤ 60 dias) ou GLP-1 ativo × subida do ácido úrico (paradoxo da perda rápida). */
export const ruleGlp1AcidoUrico: Rule = (f) => {
  if (!weightAllowed(f)) return null;
  const pair = lastPair(f.series.ACIDO_URICO ?? [], 14);
  if (!pair) return null;
  const chg = changePct(pair.prior.value, pair.latest.value);
  const rose = chg != null && chg >= 15;
  const out = pair.latest.refHigh != null && pair.latest.value > pair.latest.refHigh && (pair.prior.refHigh == null || pair.prior.value <= pair.prior.refHigh);
  if (!rose && !out) return null;
  const rapid = rapidLoss(f.weights, 5, 60);
  // a fase de perda rápida precisa se sobrepor ao intervalo dos dois exames
  const overlaps = !!rapid && rapid.latest.at.getTime() >= pair.prior.at.getTime() - 30 * DAY_MS && rapid.prior.at.getTime() <= pair.latest.at.getTime() + 30 * DAY_MS;
  const glp1 = glp1Active(f);
  const contexts: string[] = [];
  if (overlaps && rapid) contexts.push(`enquanto você perdia ${fmtNum(rapid.pct, 1)}% do peso em ${daysBetween(rapid.prior.at, rapid.latest.at)} dias`);
  if (glp1) contexts.push('no período em que você registra uso de caneta GLP-1');
  if (contexts.length === 0) return null;
  const ctx = contexts.join(' e ');
  const high = pair.latest.value > 9;
  const dates = [pair.prior.at, pair.latest.at, ...(overlaps && rapid ? [rapid.prior.at, rapid.latest.at] : [])];
  const facts: CrossingFact[] = [periodFact([pair.prior.at, pair.latest.at]), { label: 'Ácido úrico', value: `${fmtNum(pair.prior.value)} → ${fmtNum(pair.latest.value)} mg/dL${chg != null ? ` (${pctTxt(chg)})` : ''}${out ? ' · acima da faixa' : ''}` }];
  if (overlaps && rapid) facts.push({ label: 'Perda de peso no período', value: `${fmtNum(rapid.pct, 1)}% em ${daysBetween(rapid.prior.at, rapid.latest.at)} dias` });
  return {
    id: 'glp1_acido_urico', kind: 'glp1', tone: 'attention',
    title: 'Ácido úrico subiu durante o emagrecimento',
    text: `Seu ácido úrico subiu de ${fmtNum(pair.prior.value)} para ${fmtNum(pair.latest.value)} mg/dL${out ? ', acima da faixa do laboratório' : ''} ${ctx}. No longo prazo, perder peso tende a reduzir o ácido úrico, mas quedas rápidas de peso podem elevá-lo temporariamente. Comente com seu médico — sobretudo se houver dor nas articulações.${high ? ' Com esse valor, vale procurar seu médico em breve.' : ''}`,
    questionForDoctor: `Meu ácido úrico subiu de ${fmtNum(pair.prior.value)} para ${fmtNum(pair.latest.value)} mg/dL durante o emagrecimento. Precisa de alguma atenção ou posso só acompanhar?`,
    source: { label: 'Abou Chaaya 2025/2026 — GLP-1 e crises de gota; Christensen et al. 2024 — perda de peso e ácido úrico' },
    period: period(dates), facts,
  };
};

/** Emagrecimento (≥ 5%) ou GLP-1 ativo há ≥ 60 dias × queda de ferritina, B12 ou hemoglobina. */
export const ruleGlp1Ferro: Rule = (f) => {
  if (!weightAllowed(f)) return null;
  const glp1Long = !!f.glp1?.active && f.glp1.startedAt != null && daysBetween(f.glp1.startedAt, f.now) >= 60;
  interface Finding { txt: string; q: string; fact: CrossingFact; from: Date | null; to: Date }
  const findings: Finding[] = [];

  const ferPair = lastPair(f.series.FERRITINA ?? [], 30, 240);
  const ferLast = lastPoint(f, 'FERRITINA');
  if (ferPair && ferLast) {
    const chg = changePct(ferPair.prior.value, ferPair.latest.value);
    if (chg != null && chg <= -25) findings.push({ txt: `sua ferritina caiu de ${fmtNum(ferPair.prior.value)} para ${fmtNum(ferPair.latest.value)} ng/mL (${pctTxt(chg)})`, q: `minha ferritina caiu de ${fmtNum(ferPair.prior.value)} para ${fmtNum(ferPair.latest.value)} ng/mL`, fact: { label: 'Ferritina', value: `${fmtNum(ferPair.prior.value)} → ${fmtNum(ferPair.latest.value)} ng/mL (${pctTxt(chg)})` }, from: ferPair.prior.at, to: ferPair.latest.at });
    else if (ferLast.value < 30) findings.push({ txt: `sua ferritina veio em ${fmtNum(ferLast.value)} ng/mL, abaixo de 30`, q: `minha ferritina está em ${fmtNum(ferLast.value)} ng/mL`, fact: { label: 'Ferritina', value: `${fmtNum(ferLast.value)} ng/mL · abaixo de 30 (${fmtDate(ferLast.at)})` }, from: null, to: ferLast.at });
  } else if (ferLast && ferLast.value < 30) {
    findings.push({ txt: `sua ferritina veio em ${fmtNum(ferLast.value)} ng/mL, abaixo de 30`, q: `minha ferritina está em ${fmtNum(ferLast.value)} ng/mL`, fact: { label: 'Ferritina', value: `${fmtNum(ferLast.value)} ng/mL · abaixo de 30 (${fmtDate(ferLast.at)})` }, from: null, to: ferLast.at });
  }

  const b12Pair = lastPair(f.series.VITAMINA_B12 ?? [], 30, 240);
  const b12Last = lastPoint(f, 'VITAMINA_B12');
  const b12Low = (p: AnalytePoint): boolean => p.value < 300;
  if (b12Pair && b12Last) {
    const chg = changePct(b12Pair.prior.value, b12Pair.latest.value);
    if (chg != null && chg <= -20) findings.push({ txt: `sua vitamina B12 caiu de ${fmtNum(b12Pair.prior.value)} para ${fmtNum(b12Pair.latest.value)} pg/mL (${pctTxt(chg)})`, q: `minha vitamina B12 caiu de ${fmtNum(b12Pair.prior.value)} para ${fmtNum(b12Pair.latest.value)} pg/mL`, fact: { label: 'Vitamina B12', value: `${fmtNum(b12Pair.prior.value)} → ${fmtNum(b12Pair.latest.value)} pg/mL (${pctTxt(chg)})` }, from: b12Pair.prior.at, to: b12Pair.latest.at });
    else if (b12Low(b12Last)) findings.push({ txt: `sua vitamina B12 veio em ${fmtNum(b12Last.value)} pg/mL, abaixo de 300`, q: `minha vitamina B12 está em ${fmtNum(b12Last.value)} pg/mL`, fact: { label: 'Vitamina B12', value: `${fmtNum(b12Last.value)} pg/mL · abaixo de 300 (${fmtDate(b12Last.at)})` }, from: null, to: b12Last.at });
  } else if (b12Last && b12Low(b12Last)) {
    findings.push({ txt: `sua vitamina B12 veio em ${fmtNum(b12Last.value)} pg/mL, abaixo de 300`, q: `minha vitamina B12 está em ${fmtNum(b12Last.value)} pg/mL`, fact: { label: 'Vitamina B12', value: `${fmtNum(b12Last.value)} pg/mL · abaixo de 300 (${fmtDate(b12Last.at)})` }, from: null, to: b12Last.at });
  }

  const hb = lastPoint(f, 'HEMOGLOBINA');
  // Hb < 7 g/dL é limiar crítico do urgency.ts — não compete; aqui só o acima dele.
  if (hb && hb.refLow != null && hb.value < hb.refLow && hb.value >= 7) {
    findings.push({ txt: `sua hemoglobina veio em ${fmtNum(hb.value)} g/dL, abaixo da faixa do laboratório`, q: `minha hemoglobina veio em ${fmtNum(hb.value)} g/dL, abaixo da faixa`, fact: { label: 'Hemoglobina', value: `${fmtNum(hb.value)} g/dL · abaixo da faixa (${rangeTxt(hb)}) (${fmtDate(hb.at)})` }, from: null, to: hb.at });
  }
  if (findings.length === 0) return null;

  let ctx: string | null = null;
  let weightPair: Pair<WeightPoint> | null = null;
  const withSpan = findings.find((x) => x.from);
  if (withSpan?.from) weightPair = weightsAround(f.weights, withSpan.from, withSpan.to);
  if (!weightPair) {
    // critério de valor único: perda ≥ 5% nos ~4 meses até a coleta
    const to = findings[findings.length - 1].to;
    const after = nearestBy(f.weights, to, 30);
    const before = after ? nearestBy(f.weights, new Date(to.getTime() - 120 * DAY_MS), 45) : null;
    if (after && before && after.at.getTime() > before.at.getTime() && daysBetween(before.at, after.at) >= 30 && lossPct(before.kg, after.kg) >= 5) weightPair = { prior: before, latest: after };
  }
  if (weightPair && lossPct(weightPair.prior.kg, weightPair.latest.kg) >= 5) {
    ctx = `enquanto você perdia ${fmtNum(lossPct(weightPair.prior.kg, weightPair.latest.kg), 1)}% do peso`;
  } else if (glp1Long) {
    ctx = 'no período em que você registra uso de caneta GLP-1';
  }
  if (!ctx) return null;
  const list = findings.map((x) => x.txt).join('; ');
  const qlist = findings.map((x) => x.q).join('; ');
  const dates = findings.map((x) => x.to).concat(weightPair ? [weightPair.prior.at, weightPair.latest.at] : []);
  const facts: CrossingFact[] = [periodFact(dates), ...findings.map((x) => x.fact)];
  if (weightPair) facts.push(...weightFacts(weightPair));
  else if (glp1Long && f.glp1?.startedAt) facts.push({ label: 'Caneta GLP-1', value: `uso registrado desde ${fmtDate(f.glp1.startedAt)}` });
  const withGlp = !!(weightPair && glp1Long);
  return {
    id: 'glp1_ferro', kind: 'glp1', tone: 'attention',
    title: 'Emagrecimento junto com queda de ferro, B12 ou hemoglobina',
    text: `${ctx.charAt(0).toUpperCase()}${ctx.slice(1)}${withGlp ? ' e registrava uso de caneta GLP-1' : ''}, ${list}. Em fases de emagrecimento, a menor ingestão de comida pode vir junto com a queda de alguns nutrientes — mas queda de ferro ou de hemoglobina sempre precisa ser investigada pelo médico. Leve esses exames na próxima consulta.`,
    questionForDoctor: `Estou emagrecendo${withGlp || (!weightPair && glp1Long) ? ' com a caneta' : ''} e ${qlist}. Precisa investigar ou repor alguma coisa?`,
    source: { label: 'Almuammar et al. 2025 — GLP-1, hemoglobina e ferritina; Harvard Health — GLP-1 e deficiências nutricionais' },
    period: period(dates), facts,
  };
};

/** Metformina ativa × B12 baixa, queda ≥ 20% ou sem dosagem há > 12 meses. */
export const ruleMetforminaB12: Rule = (f) => {
  const met = f.meds.find((m) => m.kind === 'metformina');
  if (!met) return null;
  const last = lastPoint(f, 'VITAMINA_B12');
  const pair = last ? lastPair(f.series.VITAMINA_B12 ?? [], 30) : null;
  const metFact: CrossingFact = { label: 'Metformina', value: met.startedAt ? `uso contínuo registrado desde ${fmtDate(met.startedAt)}` : 'uso contínuo registrado' };
  const ada = 'A diretriz americana de diabetes (ADA) recomenda acompanhar a vitamina B12 periodicamente em quem usa metformina.';
  const src = { label: 'ADA — Standards of Care in Diabetes (metformina e vitamina B12); Metformin & B12 2025 (PMC12278092)' };
  if (last && last.value < 300) {
    return {
      id: 'metformina_b12', kind: 'remedio', tone: 'attention',
      title: 'Metformina e vitamina B12 baixa',
      text: `Como você registra uso contínuo de metformina, vale atenção à vitamina B12: seu último resultado (${fmtDate(last.at)}) foi ${fmtNum(last.value)} pg/mL, abaixo de 300. ${ada} Não mude nada no seu tratamento por conta própria — leve a pergunta ao médico.`,
      questionForDoctor: `Uso metformina e minha vitamina B12 veio em ${fmtNum(last.value)} pg/mL. Precisa de alguma avaliação ou reposição?`,
      source: src, period: period([last.at]), facts: [metFact, { label: 'Vitamina B12', value: `${fmtNum(last.value)} pg/mL · abaixo de 300 (${fmtDate(last.at)})` }],
    };
  }
  if (pair) {
    const chg = changePct(pair.prior.value, pair.latest.value);
    if (chg != null && chg <= -20) {
      return {
        id: 'metformina_b12', kind: 'remedio', tone: 'attention',
        title: 'Metformina e vitamina B12 caindo',
        text: `Como você registra uso contínuo de metformina, vale atenção à vitamina B12: entre ${fmtDateShort(pair.prior.at)} e ${fmtDate(pair.latest.at)} ela caiu de ${fmtNum(pair.prior.value)} para ${fmtNum(pair.latest.value)} pg/mL (${pctTxt(chg)}). ${ada} Não mude nada no seu tratamento por conta própria — leve a pergunta ao médico.`,
        questionForDoctor: `Uso metformina e minha vitamina B12 caiu de ${fmtNum(pair.prior.value)} para ${fmtNum(pair.latest.value)} pg/mL. Precisa de alguma avaliação ou reposição?`,
        source: src, period: period([pair.prior.at, pair.latest.at]),
        facts: [metFact, periodFact([pair.prior.at, pair.latest.at]), { label: 'Vitamina B12', value: `${fmtNum(pair.prior.value)} → ${fmtNum(pair.latest.value)} pg/mL (${pctTxt(chg)})` }],
      };
    }
  }
  // sem dosagem há > 12 meses — só quando o uso não é recentíssimo (início há ≥ 180 dias ou sem data)
  const startedRecently = met.startedAt != null && daysBetween(met.startedAt, f.now) < 180;
  const stale = !last || daysBetween(last.at, f.now) > 365;
  if (stale && !startedRecently) {
    return {
      id: 'metformina_b12', kind: 'remedio', tone: 'info',
      title: 'Metformina: vale dosar a vitamina B12',
      text: `Como você registra uso contínuo de metformina, vale lembrar da vitamina B12.${last ? ` Seu último exame dela foi em ${fmtDate(last.at)}, há mais de um ano.` : ' Você ainda não tem B12 registrada nos últimos 12 meses.'} ${ada}`,
      questionForDoctor: 'Uso metformina e não doso vitamina B12 há mais de um ano. Vale pedir esse exame?',
      source: src, period: period(last ? [last.at] : [f.now]),
      facts: [metFact, { label: 'Vitamina B12', value: last ? `última dosagem em ${fmtDate(last.at)}` : 'sem dosagem há mais de 12 meses' }],
    };
  }
  return null;
};

/** Estatina iniciada entre os dois exames (≥ 28 dias antes da coleta nova) × queda do LDL ≥ 20%. */
export const ruleEstatinaLdl: Rule = (f) => {
  const pair = lastPair(f.series.LDL ?? [], 30);
  if (!pair) return null;
  const chg = changePct(pair.prior.value, pair.latest.value);
  if (chg == null || chg > -20) return null;
  const statin = f.meds
    .filter((m) => m.kind === 'estatina' && m.startedAt != null)
    .map((m) => ({ m, gap: daysBetween(m.startedAt!, pair.latest.at) }))
    .find(({ m, gap }) => m.startedAt!.getTime() > pair.prior.at.getTime() && gap >= 28);
  if (!statin) return null;
  const name = statin.m.name.trim().slice(0, 48) || 'estatina';
  const start = statin.m.startedAt!;
  return {
    id: 'estatina_ldl', kind: 'remedio', tone: 'positive',
    title: 'LDL caiu depois do início da estatina',
    text: `Seu LDL caiu de ${fmtNum(pair.prior.value)} para ${fmtNum(pair.latest.value)} mg/dL (${pctTxt(chg)}) depois do início de ${name} (registrado em ${fmtDate(start)}; a coleta foi ${statin.gap} dias depois). Essa redução é compatível com o que se espera do tratamento, somado aos seus hábitos. Os valores se mantêm enquanto o tratamento segue orientado pelo médico. Leve o resultado para avaliar se você atingiu a sua meta individual.`,
    questionForDoctor: `Comecei ${name} em ${fmtDate(start)} e meu LDL caiu de ${fmtNum(pair.prior.value)} para ${fmtNum(pair.latest.value)} mg/dL. Atingi a meta que temos para mim?`,
    source: { label: 'ACC/AHA — intensidade de estatinas e redução esperada de LDL' },
    period: period([pair.prior.at, pair.latest.at, start]),
    facts: [periodFact([pair.prior.at, pair.latest.at]), { label: 'LDL', value: `${fmtNum(pair.prior.value)} → ${fmtNum(pair.latest.value)} mg/dL (${pctTxt(chg)})` }, { label: 'Estatina', value: `${name} · início ${fmtDate(start)}` }],
  };
};

/** Levotiroxina iniciada < 42 dias antes da coleta do TSH — o TSH leva 6 a 8 semanas para estabilizar. */
export const ruleLevotiroxinaTsh: Rule = (f) => {
  const tsh = lastPoint(f, 'TSH');
  if (!tsh) return null;
  const hit = f.meds
    .filter((m) => m.kind === 'levotiroxina' && m.startedAt != null)
    .map((m) => ({ m, gap: daysBetween(m.startedAt!, tsh.at) }))
    .find(({ gap }) => gap >= 0 && gap < 42);
  if (!hit) return null;
  const start = hit.m.startedAt!;
  const when = hit.gap === 0 ? 'no mesmo dia da coleta' : `${hit.gap} dia${hit.gap === 1 ? '' : 's'} antes desta coleta`;
  return {
    id: 'levotiroxina_tsh', kind: 'remedio', tone: 'info',
    title: 'TSH colhido logo depois de iniciar a levotiroxina',
    text: `Você registrou o início da levotiroxina em ${fmtDate(start)}, ${when} de TSH (${fmtDate(tsh.at)}: ${fmtNum(tsh.value)} mUI/L). Depois de iniciar ou ajustar a levotiroxina, o TSH costuma levar de 6 a 8 semanas para estabilizar — este resultado pode ainda estar em transição. Não mude a dose sem orientação do seu médico.`,
    questionForDoctor: `Comecei a levotiroxina em ${fmtDate(start)} e este TSH foi colhido ${hit.gap === 0 ? 'no mesmo dia' : `${hit.gap} dias depois`}. Quando devemos repetir para ver o valor já estabilizado?`,
    source: { label: 'ATA — diretriz de hipotireoidismo (TSH se estabiliza 6 a 8 semanas após ajuste)' },
    period: period([start, tsh.at]),
    facts: [{ label: 'TSH', value: `${fmtNum(tsh.value)} mUI/L (${fmtDate(tsh.at)})` }, { label: 'Levotiroxina', value: `início ${fmtDate(start)}` }, { label: 'Coleta', value: hit.gap === 0 ? 'no mesmo dia do início' : `${hit.gap} dia${hit.gap === 1 ? '' : 's'} depois do início` }],
  };
};

/** Sono < 6 h em ≥ 14 dos últimos 30 dias × pressão domiciliar média ≥ 130/85 ou glicemia/HbA1c alteradas. */
export const ruleSonoPressao: Rule = (f) => {
  const valid = f.sleep.filter((s) => s.minutes >= 90 && s.minutes <= 1440);
  if (valid.length < 10) return null;
  const short = valid.filter((s) => s.minutes < 360).length;
  if (short < 14) return null;
  const avg = valid.reduce((a, s) => a + s.minutes, 0) / valid.length;
  const targets: string[] = [];
  const questions: string[] = [];
  const facts: CrossingFact[] = [{ label: 'Sono (últimos 30 dias)', value: `${hoursTxt(avg)} por noite · ${short} de ${valid.length} noites abaixo de 6 h` }];
  const dates: Date[] = valid.map((s) => s.at);
  if (f.bp.length >= 3) {
    const sys = f.bp.reduce((a, b) => a + b.sys, 0) / f.bp.length;
    const dia = f.bp.reduce((a, b) => a + b.dia, 0) / f.bp.length;
    if (sys >= 130 || dia >= 85) {
      targets.push(`sua pressão média em casa ficou em ${Math.round(sys)}/${Math.round(dia)} mmHg (${f.bp.length} aferições)`);
      questions.push(`minha pressão média em casa está em ${Math.round(sys)}/${Math.round(dia)} mmHg`);
      facts.push({ label: 'Pressão média em casa (30 dias)', value: `${Math.round(sys)}/${Math.round(dia)} mmHg · ${f.bp.length} aferições` });
      dates.push(...f.bp.map((b) => b.at));
    }
  }
  const glu = lastPoint(f, 'GLICEMIA', 6);
  if (glu && glu.value >= 100) {
    targets.push(`sua glicemia de jejum veio em ${fmtNum(glu.value)} mg/dL (${fmtDate(glu.at)})`);
    questions.push(`minha glicemia de jejum veio em ${fmtNum(glu.value)} mg/dL`);
    facts.push({ label: 'Glicemia de jejum', value: `${fmtNum(glu.value)} mg/dL (${fmtDate(glu.at)})` });
    dates.push(glu.at);
  } else {
    const a1c = lastPoint(f, 'HEMOGLOBINA_GLICADA', 6);
    if (a1c && a1c.value >= 5.7) {
      targets.push(`sua hemoglobina glicada veio em ${fmtNum(a1c.value)}% (${fmtDate(a1c.at)})`);
      questions.push(`minha hemoglobina glicada veio em ${fmtNum(a1c.value)}%`);
      facts.push({ label: 'Hemoglobina glicada', value: `${fmtNum(a1c.value)}% (${fmtDate(a1c.at)})` });
      dates.push(a1c.at);
    }
  }
  if (targets.length === 0) return null;
  return {
    id: 'sono_pressao', kind: 'sono', tone: 'attention',
    title: 'Sono curto e pressão ou açúcar no sangue mais altos',
    text: `Nos últimos 30 dias, sua média de sono foi de ${hoursTxt(avg)} por noite, com ${short} noites abaixo de 6 h (em ${valid.length} noites registradas). No mesmo período, ${targets.join(' e ')}. Dormir menos de 6 horas com frequência costuma dificultar o controle da pressão e do açúcar no sangue. Vale comentar a rotina de sono com seu médico — e conferir se esses horários batem com o seu sono real.`,
    questionForDoctor: `Tenho dormido menos de 6 horas na maioria das noites e ${questions.join(' e ')}. O sono pode estar influenciando esses valores? O que vale ajustar?`,
    source: { label: 'AHA Life’s Essential 8 (Circulation 2022); Singh et al. 2022; Pinheiro et al. 2025 — sono curto, pressão e glicemia' },
    period: period(dates.concat([f.now])), facts,
  };
};

/** Cansaço em ≥ 4 dos últimos 14 dias × marcador já alterado em exame < 6 meses ("pode ter várias causas"). */
export const ruleDiarioCansaco: Rule = (f) => {
  if (f.fatigueDays < 4) return null;
  interface MarkerHit { txt: string; q: string; fact: CrossingFact; at: Date }
  const hits: MarkerHit[] = [];
  const fer = lastPoint(f, 'FERRITINA', 6);
  if (fer && fer.value < 30) hits.push({ txt: `ferritina em ${fmtNum(fer.value)} ng/mL, abaixo de 30`, q: `minha ferritina está em ${fmtNum(fer.value)} ng/mL`, fact: { label: 'Ferritina', value: `${fmtNum(fer.value)} ng/mL · abaixo de 30 (${fmtDate(fer.at)})` }, at: fer.at });
  const b12 = lastPoint(f, 'VITAMINA_B12', 6);
  if (b12 && b12.value < 300) hits.push({ txt: `vitamina B12 em ${fmtNum(b12.value)} pg/mL, abaixo de 300`, q: `minha vitamina B12 está em ${fmtNum(b12.value)} pg/mL`, fact: { label: 'Vitamina B12', value: `${fmtNum(b12.value)} pg/mL · abaixo de 300 (${fmtDate(b12.at)})` }, at: b12.at });
  const hb = lastPoint(f, 'HEMOGLOBINA', 6);
  if (hb && hb.refLow != null && hb.value < hb.refLow && hb.value >= 7) hits.push({ txt: `hemoglobina em ${fmtNum(hb.value)} g/dL, abaixo da faixa do laboratório`, q: `minha hemoglobina veio em ${fmtNum(hb.value)} g/dL, abaixo da faixa`, fact: { label: 'Hemoglobina', value: `${fmtNum(hb.value)} g/dL · abaixo da faixa (${rangeTxt(hb)}) (${fmtDate(hb.at)})` }, at: hb.at });
  const tsh = lastPoint(f, 'TSH', 6);
  if (tsh && (tsh.refLow != null || tsh.refHigh != null) && outOfRange(tsh)) hits.push({ txt: `TSH em ${fmtNum(tsh.value)} mUI/L, fora da faixa do laboratório`, q: `meu TSH está em ${fmtNum(tsh.value)} mUI/L, fora da faixa`, fact: { label: 'TSH', value: `${fmtNum(tsh.value)} mUI/L · fora da faixa (${rangeTxt(tsh)}) (${fmtDate(tsh.at)})` }, at: tsh.at });
  if (hits.length === 0) return null;
  const list = hits.map((h) => h.txt);
  const txt = list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} e ${list[list.length - 1]}`;
  const ql = hits.map((h) => h.q);
  const q = ql.length === 1 ? ql[0] : `${ql.slice(0, -1).join(', ')} e ${ql[ql.length - 1]}`;
  return {
    id: 'diario_cansaco', kind: 'diario', tone: 'attention',
    title: 'Cansaço no Diário junto com exame alterado',
    text: `Você anotou cansaço em ${f.fatigueDays} dos últimos 14 dias no Diário, e seus exames mais recentes mostram ${txt}. Cansaço pode ter várias causas. Vale levar essa combinação — diário e exame — para o médico investigar.${f.breathlessDays > 0 ? ' Se houver falta de ar, dor no peito ou tontura forte, procure atendimento sem esperar a consulta.' : ''}`,
    questionForDoctor: `Tenho sentido cansaço em ${f.fatigueDays} dos últimos 14 dias e ${q}. O que pode estar por trás desse cansaço e vale investigar?`,
    source: { label: 'Almuammar et al. 2025 — GLP-1, hemoglobina e ferritina; rastreio clínico geral' },
    period: period(hits.map((h) => h.at).concat([f.now])),
    facts: [{ label: 'Diário', value: `cansaço em ${f.fatigueDays} de 14 dias` }, ...hits.map((h) => h.fact)],
  };
};

/** Regras que rodam, na ordem de peso clínico (dentro do mesmo tom, a ordem se mantém). */
export const CROSSING_RULES: Array<{ id: string; run: Rule }> = [
  { id: 'glp1_musculo', run: ruleGlp1Musculo },
  { id: 'glp1_ferro', run: ruleGlp1Ferro },
  { id: 'glp1_acido_urico', run: ruleGlp1AcidoUrico },
  { id: 'metformina_b12', run: ruleMetforminaB12 },
  { id: 'sono_pressao', run: ruleSonoPressao },
  { id: 'diario_cansaco', run: ruleDiarioCansaco },
  { id: 'peso_tgp', run: rulePesoTgp },
  { id: 'peso_tsh', run: rulePesoTsh },
  { id: 'peso_pcr', run: rulePesoPcr },
  { id: 'peso_glicemia', run: rulePesoGlicemia },
  { id: 'peso_triglicerides', run: rulePesoTriglicerides },
  { id: 'estatina_ldl', run: ruleEstatinaLdl },
  { id: 'levotiroxina_tsh', run: ruleLevotiroxinaTsh },
];
const CROSSING_IDS = new Set(CROSSING_RULES.map((r) => r.id));

/**
 * Roda todas as regras sobre os fatos normalizados. PURA. Menor de 18 anos → vazio (limiar de
 * adulto). Ordena atenção → positivo → info, máx `limit` (8). Regra que quebra não derruba as
 * outras; texto que viole a linguagem segura é descartado.
 */
export function evaluateCrossings(f: CrossingFacts, opts: { limit?: number } = {}): Crossing[] {
  if (f.ageYears != null && f.ageYears < ADULT_MIN_AGE) return [];
  const out: Crossing[] = [];
  for (const rule of CROSSING_RULES) {
    try {
      const c = rule.run(f);
      if (!c || c.id !== rule.id || !CROSSING_IDS.has(c.id)) continue;
      if (UNSAFE_TEXT_RX.test(`${c.title} ${c.text} ${c.questionForDoctor}`)) continue;
      out.push(c);
    } catch {
      /* regra isolada — uma exceção nunca derruba as outras */
    }
  }
  const sorted = out.sort((a, b) => TONE_RANK[a.tone] - TONE_RANK[b.tone]); // sort estável: mantém a ordem clínica dentro do tom
  return sorted.slice(0, opts.limit ?? CROSSINGS_MAX_ITEMS);
}

// ───────────────────────────── fatos a partir das linhas do banco (PURA) ─────────────────────────────

export interface RawCrossingRows {
  patient: { dateOfBirth: Date | null; clinicalProfile: string | null } | null;
  exams: { id: string; performedAt: Date | null; rawExtraction: unknown }[];
  items: {
    examId: string; name: string; nameCanonical: string; valueNumeric: number | null; valueText: string | null;
    unit: string | null; refLow: number | null; refHigh: number | null; isAbnormal: boolean;
  }[];
  measurements: { type: string; value: number; valueSecondary: number | null; unit: string; measuredAt: Date }[];
  bodyComps: { measuredAt: Date; weightKg: number | null; fatFreeMassKg: number | null; skeletalMuscleKg: number | null; deviceBrand: string | null; deviceModel: string | null }[];
  medications: { name: string; activeIngredient: string | null; active: boolean; endStatus: string; startedAt: Date | null }[];
  /** `data` da glp1_treatments (JSON) ou null. */
  glp1: unknown;
  dailyLogs: { date: Date; symptoms: string[] }[];
}

const DAY_OF = (d: Date): string => d.toISOString().slice(0, 10);

/** Só o último registro de cada dia, em ordem crescente. */
const lastPerDay = <T extends { at: Date }>(pts: T[]): T[] => {
  const byDay = new Map<string, T>();
  for (const p of pts) byDay.set(DAY_OF(p.at), p);
  return [...byDay.values()].sort((a, b) => a.at.getTime() - b.at.getTime());
};

/** Dedup por dia + colapso de re-envio em dias adjacentes (mesma medição, 2 PDFs) — mesma regra do computeMarkerState. */
const dedupeSeries = <T extends { at: Date }>(pts: T[], valueOf: (p: T) => number): T[] =>
  collapseAdjacentNearDupes(lastPerDay(pts), (p) => p.at.getTime(), valueOf);

/** nameCanonical já é canônico na extração; linhas antigas caem no canonicalName(name). */
function resolveCanonical(nameCanonical: string | null | undefined, name: string | null | undefined): string | null {
  const direct = ALIAS_TO_CANONICAL.get(normalizeKey(nameCanonical ?? ''));
  if (direct) return direct;
  const fuzzy = name ? ALIAS_TO_CANONICAL.get(normalizeKey(canonicalName(name))) : null;
  return fuzzy ?? null;
}

const MED_TOKENS: Array<[MedKind, string[]]> = [
  ['levotiroxina', ['LEVOTIROXINA', 'EUTHYROX', 'EUTIROX', 'PURAN T4', 'SYNTHROID', 'LEVOID', 'LEVANOID']],
  ['metformina', ['METFORMINA', 'METFORMIN', 'GLIFAGE', 'GLUCOFORMIN', 'METFORM']],
  ['estatina', ['SINVASTATINA', 'ATORVASTATINA', 'ROSUVASTATINA', 'PRAVASTATINA', 'FLUVASTATINA', 'LOVASTATINA', 'SIMVASTATINA', 'PITAVASTATINA', 'LIPITOR', 'CRESTOR', 'SINVACOR', 'MEVACOR', 'LESCOL', 'PRAVACHOL']],
  ['glp1', ['SEMAGLUTIDA', 'TIRZEPATIDA', 'RETATRUTIDA', 'LIRAGLUTIDA', 'DULAGLUTIDA', 'EXENATIDA', 'OZEMPIC', 'WEGOVY', 'MOUNJARO', 'SAXENDA', 'VICTOZA', 'TRULICITY']],
  ['insulina', ['INSULINA', 'LANTUS', 'TOUJEO', 'LEVEMIR', 'NOVORAPID', 'HUMALOG', 'APIDRA', 'TRESIBA', 'DETEMIR']],
  ['diabetes', ['SITAGLIPTINA', 'DAPAGLIFLOZINA', 'EMPAGLIFLOZINA', 'GLICLAZIDA', 'VILDAGLIPTINA', 'LINAGLIPTINA', 'PIOGLITAZONA', 'GLIMEPIRIDA', 'GLIBENCLAMIDA', 'JANUVIA', 'FORXIGA', 'JARDIANCE', 'DIAMICRON']],
];

/** Classifica um remédio pelo princípio ativo (nome livre + princípio ativo, sem acento/MAIÚSCULAS). */
export function classifyMedication(name: string | null | undefined, activeIngredient: string | null | undefined): MedKind | null {
  const hay = normalizeKey(`${name ?? ''} ${activeIngredient ?? ''}`);
  if (!hay) return null;
  for (const [kind, tokens] of MED_TOKENS) if (tokens.some((t) => hay.includes(t))) return kind;
  return null;
}

const PREGNANCY_RX = /GESTANTE|GRAVIDA|GESTACAO|GRAVIDEZ/;
const GLP1_DRUGS = new Set(['tirzepatida', 'semaglutida', 'retatrutida']);

/**
 * Lê o `data` das canetas (formato de glp1.routes.ts: { sim, protocol, log }). Só há tratamento
 * quando existe protocolo ou aplicações registradas — a simulação sozinha não é tratamento.
 * Formato estranho = null.
 */
export function readGlp1(data: unknown, now: Date): Glp1Fact | null {
  const d = data as { sim?: { drug?: unknown }; protocol?: { drug?: unknown; startedAt?: unknown } | null; log?: unknown } | null;
  if (!d || typeof d !== 'object') return null;
  if (d.protocol == null && !Array.isArray(d.log)) return null;
  const parse = (v: unknown): Date | null => {
    const t = typeof v === 'string' ? Date.parse(v) : NaN;
    return Number.isFinite(t) ? new Date(t) : null;
  };
  const doses: Date[] = Array.isArray(d.log)
    ? d.log.map((l) => parse((l as { takenAt?: unknown } | null)?.takenAt)).filter((x): x is Date => !!x && x.getTime() <= now.getTime() + 2 * DAY_MS)
    : [];
  const lastDoseAt = doses.length ? new Date(Math.max(...doses.map((x) => x.getTime()))) : null;
  const firstDoseAt = doses.length ? new Date(Math.min(...doses.map((x) => x.getTime()))) : null;
  const protocolStart = parse(d.protocol?.startedAt);
  const drug = typeof d.protocol?.drug === 'string' ? d.protocol.drug : typeof d.sim?.drug === 'string' ? d.sim.drug : null;
  const active = !!lastDoseAt && now.getTime() - lastDoseAt.getTime() <= 45 * DAY_MS;
  return { active, startedAt: protocolStart ?? firstDoseAt, lastDoseAt, drug: drug && GLP1_DRUGS.has(drug) ? drug : null };
}

/**
 * Normaliza as linhas do banco em CrossingFacts. PURA (sem DB) — testável direto.
 * Aplica os bloqueios duros: CPF divergente, > 18 meses, unidade desconhecida/diferente, valor
 * implausível. O que não passa, simplesmente não entra (nunca "parcial").
 */
export function buildCrossingFacts(raw: RawCrossingRows, now: Date = new Date()): CrossingFacts {
  const since = now.getTime() - CROSSINGS_MAX_AGE_MONTHS * MONTH_MS;
  const inWindow = (d: Date): boolean => d.getTime() >= since && d.getTime() <= now.getTime() + 2 * DAY_MS;
  const dob = raw.patient?.dateOfBirth ? new Date(raw.patient.dateOfBirth) : null;
  const ageYears = dob && !Number.isNaN(dob.getTime()) ? Math.floor((now.getTime() - dob.getTime()) / (365.25 * DAY_MS)) : null;
  const pregnant = PREGNANCY_RX.test(normalizeKey(raw.patient?.clinicalProfile ?? ''));

  // exames válidos (EXTRACTED, com data, na janela, sem CPF divergente)
  const examDates: Date[] = [];
  const examIdToDate = new Map<string, Date>();
  for (const e of raw.exams) {
    if (!e.performedAt || !inWindow(e.performedAt) || isExcludedByIdentity(e.rawExtraction)) continue;
    examIdToDate.set(e.id, e.performedAt);
    examDates.push(e.performedAt);
  }

  // séries por analito
  const groups = new Map<string, AnalytePoint[]>();
  for (const it of raw.items) {
    const at = examIdToDate.get(it.examId);
    if (!at) continue;
    const canonical = resolveCanonical(it.nameCanonical, it.name);
    if (!canonical) continue;
    const rawValue = it.valueNumeric ?? parseNumeric(it.valueText);
    if (rawValue == null) continue;
    const value = toAnalyteUnit(canonical, rawValue, it.unit);
    if (value == null) continue;
    const point: AnalytePoint = { value, unit: ANALYTES[canonical].unit, at, refLow: it.refLow, refHigh: it.refHigh, isAbnormal: !!it.isAbnormal };
    if (!groups.has(canonical)) groups.set(canonical, []);
    groups.get(canonical)!.push(point);
  }
  const series: Record<string, AnalytePoint[]> = {};
  for (const [canonical, pts] of groups) series[canonical] = dedupeSeries(pts, (p) => p.value);

  // peso: balança (Measurement WEIGHT) + bioimpedância (weightKg)
  const weightRows: WeightPoint[] = [];
  for (const m of raw.measurements) {
    if (m.type !== 'WEIGHT' || !inWindow(m.measuredAt)) continue;
    const kg = toWeightKg(m.value, m.unit);
    if (kg != null) weightRows.push({ kg, at: m.measuredAt, source: 'balanca' });
  }
  const bodyComp: BodyCompPoint[] = [];
  for (const b of raw.bodyComps) {
    if (!inWindow(b.measuredAt)) continue;
    if (b.weightKg != null) {
      const kg = toWeightKg(b.weightKg, 'kg');
      if (kg != null) weightRows.push({ kg, at: b.measuredAt, source: 'bioimpedancia' });
    }
    if (b.weightKg == null || (b.fatFreeMassKg == null && b.skeletalMuscleKg == null)) continue;
    if (![b.weightKg, b.fatFreeMassKg, b.skeletalMuscleKg].every((v) => v == null || (Number.isFinite(v) && v > 0))) continue;
    if ((b.fatFreeMassKg != null && (b.fatFreeMassKg < 10 || b.fatFreeMassKg > 150)) || (b.skeletalMuscleKg != null && (b.skeletalMuscleKg < 5 || b.skeletalMuscleKg > 80))) continue;
    const device = [b.deviceBrand, b.deviceModel].filter(Boolean).join(' ').trim() || null;
    bodyComp.push({ at: b.measuredAt, weightKg: b.weightKg, fatFreeMassKg: b.fatFreeMassKg, skeletalMuscleKg: b.skeletalMuscleKg, device });
  }
  const weights = dedupeSeries(weightRows, (p) => p.kg);
  const comps = lastPerDay(bodyComp);

  // pressão e sono (últimos 30 dias)
  const since30 = now.getTime() - 30 * DAY_MS;
  const bp: BpPoint[] = [];
  const sleep: SleepPoint[] = [];
  for (const m of raw.measurements) {
    if (m.measuredAt.getTime() < since30 || m.measuredAt.getTime() > now.getTime() + 2 * DAY_MS) continue;
    if (m.type === 'BLOOD_PRESSURE' && m.valueSecondary != null && m.value >= 60 && m.value <= 250 && m.valueSecondary >= 40 && m.valueSecondary <= 150) {
      bp.push({ sys: m.value, dia: m.valueSecondary, at: m.measuredAt });
    } else if (m.type === 'SLEEP_MINUTES' && m.value >= 90 && m.value <= 1440) {
      sleep.push({ minutes: m.value, at: m.measuredAt });
    }
  }

  // remédios ativos (active E fim-de-uso ≠ "interrompi")
  const meds: MedFact[] = [];
  for (const m of raw.medications) {
    if (!m.active || m.endStatus === 'interrompi') continue;
    const kind = classifyMedication(m.name, m.activeIngredient);
    if (!kind) continue;
    meds.push({ name: m.name, kind, startedAt: m.startedAt });
  }

  // diário (últimos 14 dias). DailyLog.date é @db.Date gravado ao meio-dia UTC: o dia civil é o
  // YYYY-MM-DD do ISO — a mesma chave que lastBrDays gera no fuso BR.
  const last14 = new Set(lastBrDays(14, now));
  let fatigueDays = 0;
  let breathlessDays = 0;
  for (const l of raw.dailyLogs) {
    if (!last14.has(DAY_OF(l.date))) continue;
    if (l.symptoms.includes('CANSAICO')) fatigueDays++;
    if (l.symptoms.includes('FALTA_AR')) breathlessDays++;
  }

  return {
    now, ageYears, pregnant, series, weights, bp: lastPerDay(bp), sleep: lastPerDay(sleep), bodyComp: comps,
    meds, glp1: readGlp1(raw.glp1, now), fatigueDays, breathlessDays, examDates,
  };
}

// ───────────────────────────── carregador (DB) ─────────────────────────────

/**
 * Busca o necessário para as regras com `select` explícito (7 queries baratas, em paralelo).
 * Só exames EXTRAÍDOS com data dentro de 18 meses; o CPF divergente é filtrado em código
 * (filtro em query Prisma cai na lógica trivalente — ver examIdentity.ts).
 */
export async function loadCrossingRows(patientId: string, now: Date = new Date()): Promise<RawCrossingRows> {
  const since18 = new Date(now.getTime() - CROSSINGS_MAX_AGE_MONTHS * MONTH_MS);
  const since30 = new Date(now.getTime() - 30 * DAY_MS);
  const until = new Date(now.getTime() + 2 * DAY_MS);
  const since14 = new Date(`${lastBrDays(14, now)[0]}T00:00:00Z`);
  // Tabelas de features mais novas (canetas, diário, bioimpedância) falham em silêncio: sem elas as
  // regras de peso/exame seguem funcionando. As tabelas centrais (paciente, exames, medições,
  // remédios) propagam o erro — a rota responde lista vazia.
  const [patient, exams, meds, glp1, dailyLogs] = await Promise.all([
    prisma.patient.findUnique({ where: { id: patientId }, select: { dateOfBirth: true, clinicalProfile: true } }),
    prisma.exam.findMany({
      where: { patientId, status: 'EXTRACTED', performedAt: { gte: since18, lte: until } },
      select: { id: true, performedAt: true, rawExtraction: true },
    }),
    prisma.medication.findMany({ where: { patientId, active: true }, select: { name: true, activeIngredient: true, active: true, endStatus: true, startedAt: true } }),
    prisma.glp1Treatment.findUnique({ where: { patientId }, select: { data: true } }).catch(() => null),
    prisma.dailyLog.findMany({ where: { patientId, date: { gte: since14 } }, select: { date: true, symptoms: true } }).catch(() => []),
  ]);
  const examIds = exams.map((e) => e.id);
  const [items, measurements, bodyComps] = await Promise.all([
    examIds.length
      ? prisma.examItem.findMany({
          where: { examId: { in: examIds }, nameCanonical: { in: [...ALIAS_TO_CANONICAL.keys()] } },
          select: { examId: true, name: true, nameCanonical: true, valueNumeric: true, valueText: true, unit: true, refLow: true, refHigh: true, isAbnormal: true },
        })
      : Promise.resolve([]),
    prisma.measurement.findMany({
      where: { patientId, OR: [{ type: 'WEIGHT', measuredAt: { gte: since18, lte: until } }, { type: { in: ['BLOOD_PRESSURE', 'SLEEP_MINUTES'] }, measuredAt: { gte: since30, lte: until } }] },
      select: { type: true, value: true, valueSecondary: true, unit: true, measuredAt: true },
    }),
    prisma.bodyComposition.findMany({
      where: { patientId, measuredAt: { gte: since18, lte: until }, weightKg: { not: null }, OR: [{ fatFreeMassKg: { not: null } }, { skeletalMuscleKg: { not: null } }] },
      select: { measuredAt: true, weightKg: true, fatFreeMassKg: true, skeletalMuscleKg: true, deviceBrand: true, deviceModel: true },
    }).catch(() => []),
  ]);
  return {
    patient, exams, items, measurements, bodyComps, medications: meds, glp1: glp1?.data ?? null, dailyLogs,
  };
}

/** Fatos normalizados de um paciente (DB). */
export async function loadCrossingFacts(patientId: string, now: Date = new Date()): Promise<CrossingFacts> {
  return buildCrossingFacts(await loadCrossingRows(patientId, now), now);
}

/** Cruzamentos de um paciente (DB + regras). Nunca dá 500 por regra: sem dado → []. */
export async function loadCrossings(patientId: string, now: Date = new Date()): Promise<Crossing[]> {
  return evaluateCrossings(await loadCrossingFacts(patientId, now));
}
