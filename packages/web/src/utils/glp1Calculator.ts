/**
 * Canetas & Doses — contas puras (02/12/26). Testadas em glp1Calculator.test.ts.
 *
 * Simulação educativa: aritmética de rótulo (mg, mL, UI) e contagem aproximada de cliques.
 * Nada aqui indica dose — os números de entrada são os da receita e do rótulo da pessoa.
 *
 * Seringa de insulina U-100: 100 UI = 1 mL, então 1 UI = 0,01 mL.
 */

export type DrugId = 'tirzepatida' | 'semaglutida' | 'retatrutida';

export interface DrugInfo {
  id: DrugId;
  name: string;
  brands: string;
  /** Meia-vida média em dias (estudos de farmacocinética; varia de pessoa para pessoa). */
  halfLifeDays: number;
  /** Tempo médio até o pico, em horas. */
  tmaxHours: number;
  /** true = ainda em estudo, sem registro em nenhum país. */
  investigational?: boolean;
}

export const DRUGS: Record<DrugId, DrugInfo> = {
  tirzepatida: { id: 'tirzepatida', name: 'Tirzepatida', brands: 'Mounjaro · Zepbound', halfLifeDays: 5, tmaxHours: 24 },
  semaglutida: { id: 'semaglutida', name: 'Semaglutida', brands: 'Ozempic · Wegovy', halfLifeDays: 7, tmaxHours: 36 },
  retatrutida: { id: 'retatrutida', name: 'Retatrutida', brands: 'em estudo', halfLifeDays: 6, tmaxHours: 24, investigational: true },
};

export const UI_PER_ML = 100;
export type SyringeSize = 100 | 50 | 30;
export const SYRINGES: Array<{ size: SyringeSize; ml: number; label: string; tick: number }> = [
  { size: 100, ml: 1, label: '100 UI', tick: 2 },
  { size: 50, ml: 0.5, label: '50 UI', tick: 1 },
  { size: 30, ml: 0.3, label: '30 UI', tick: 1 },
];

const r2 = (n: number) => Math.round(n * 100) / 100;
const r1 = (n: number) => Math.round(n * 10) / 10;

export interface DrawResult {
  /** mg por mL do líquido. */
  concentration: number;
  volumeMl: number;
  /** UI exatas na seringa U-100 (1 casa). */
  units: number;
  /** Risco mais próximo que dá para ler na seringa escolhida. */
  readableUnits: number;
  /** A dose cai exatamente num risco da seringa. */
  exactOnTick: boolean;
  /** Doses inteiras que o frasco rende. */
  dosesInVial: number;
  /** mg que sobram depois das doses inteiras. */
  leftoverMg: number;
  exceedsSyringe: boolean;
  /** Menor seringa em que a dose cabe (null = não cabe em nenhuma de 1 mL). */
  suggestedSyringe: SyringeSize | null;
  /** Volume pequeno demais para ler com segurança (< 10 UI). */
  lowPrecision: boolean;
  /** Passo a passo em português, com os números atuais. */
  steps: string[];
}

const fmt = (n: number, d = 2) => n.toLocaleString('pt-BR', { maximumFractionDigits: d });

/** Líquido pronto ou pó já misturado: total de mg no frasco, mL de líquido, dose e seringa. */
export function computeDraw(totalMg: number, totalMl: number, doseMg: number, syringe: SyringeSize, mode: 'pronta' | 'po' = 'pronta'): DrawResult | null {
  if (!(totalMg > 0) || !(totalMl > 0) || !(doseMg > 0)) return null;
  const concentration = totalMg / totalMl;
  const volumeMl = doseMg / concentration;
  const units = r1(volumeMl * UI_PER_ML);
  const tick = SYRINGES.find((s) => s.size === syringe)!.tick;
  const readableUnits = Math.round(units / tick) * tick;
  const dosesInVial = Math.floor(totalMg / doseMg + 1e-9);
  const suggested = [...SYRINGES].reverse().find((s) => units <= s.size)?.size ?? null;
  return {
    concentration: r2(concentration),
    volumeMl: r2(volumeMl),
    units,
    readableUnits,
    exactOnTick: Math.abs(units - readableUnits) < 0.05,
    dosesInVial,
    leftoverMg: r2(totalMg - dosesInVial * doseMg),
    exceedsSyringe: units > syringe,
    suggestedSyringe: suggested,
    lowPrecision: units < 10,
    steps: [
      mode === 'po'
        ? `${fmt(totalMg)} mg de pó ÷ ${fmt(totalMl)} mL de água = ${fmt(concentration)} mg em cada mL`
        : `${fmt(totalMg)} mg ÷ ${fmt(totalMl)} mL = ${fmt(concentration)} mg em cada mL`,
      `${fmt(doseMg)} mg (sua dose) ÷ ${fmt(concentration)} mg/mL = ${fmt(volumeMl, 3)} mL`,
      `${fmt(volumeMl, 3)} mL × 100 = ${fmt(units, 1)} UI na seringa de insulina`,
      `${fmt(totalMg)} mg ÷ ${fmt(doseMg)} mg = ${dosesInVial} ${dosesInVial === 1 ? 'dose' : 'doses'} no frasco`,
    ],
  };
}

/** Entre os volumes de água oferecidos, o que deixa a dose mais fácil de ler (15 a 50 UI).
 *  Prefere UI inteira; no empate, a mais próxima de 30 UI. null = nenhum cai na faixa. */
export function idealWaterMl(powderMg: number, doseMg: number, options: number[]): number | null {
  if (!(powderMg > 0) || !(doseMg > 0)) return null;
  let best: { ml: number; score: number } | null = null;
  for (const ml of options) {
    const units = (doseMg / (powderMg / ml)) * UI_PER_ML;
    if (units < 15 || units > 50) continue;
    const whole = Math.abs(units - Math.round(units)) < 0.05;
    const score = (whole ? 0 : 100) + Math.abs(units - 30);
    if (!best || score < best.score) best = { ml, score };
  }
  return best?.ml ?? null;
}

// ───────────────────────── canetas (cliques) ─────────────────────────

export type PenFamily = 'mounjaro' | 'ozempic' | 'wegovy';

export interface PenModel {
  id: string;
  family: PenFamily;
  drug: DrugId;
  label: string;
  /** Dose cheia marcada no seletor (mg). */
  fullDoseMg: number;
  /** Cliques para a dose cheia. Contagem da comunidade; o fabricante não publica. */
  clicksFull: number;
  /** mg totais de remédio na caneta (sem contar a sobra de segurança). */
  totalMg: number;
  /** Dias de validade depois do primeiro uso (bula). */
  inUseDays: number;
}

const mounjaro = (mg: number): PenModel => ({ id: `mounjaro-${mg}`, family: 'mounjaro', drug: 'tirzepatida', label: `${fmt(mg)} mg`, fullDoseMg: mg, clicksFull: 60, totalMg: mg * 4, inUseDays: 30 });
const wegovy = (mg: number): PenModel => ({ id: `wegovy-${mg}`, family: 'wegovy', drug: 'semaglutida', label: `${fmt(mg)} mg`, fullDoseMg: mg, clicksFull: 75, totalMg: mg * 4, inUseDays: 42 });

export const PENS: PenModel[] = [
  ...[2.5, 5, 7.5, 10, 12.5, 15].map(mounjaro),
  { id: 'ozempic-05', family: 'ozempic', drug: 'semaglutida', label: '0,25 / 0,5 mg', fullDoseMg: 0.5, clicksFull: 74, totalMg: 2, inUseDays: 42 },
  { id: 'ozempic-1', family: 'ozempic', drug: 'semaglutida', label: '1 mg', fullDoseMg: 1, clicksFull: 74, totalMg: 4, inUseDays: 42 },
  ...[0.25, 0.5, 1, 1.7, 2.4].map(wegovy),
];

export const PEN_FAMILIES: Array<{ id: PenFamily; name: string; hint: string }> = [
  { id: 'mounjaro', name: 'Mounjaro', hint: 'KwikPen · 60 cliques = dose cheia' },
  { id: 'ozempic', name: 'Ozempic', hint: 'FlexTouch · 74 cliques = dose cheia' },
  { id: 'wegovy', name: 'Wegovy', hint: 'FlexTouch · 75 cliques = dose cheia' },
];

export interface PenResult {
  clicks: number;
  /** mg que esses cliques entregam de fato (o clique é inteiro). */
  deliveredMg: number;
  /** Volume aproximado: cada clique ≈ 0,01 mL = 1 UI. */
  approxUnits: number;
  aboveFullDose: boolean;
  dosesInPen: number;
  weeks: number;
  /** A caneta vence (dias de uso) antes de acabar o remédio. */
  expiresBeforeEnd: boolean;
  /** Doses que cabem dentro da validade em uso. */
  dosesWithinValidity: number;
  steps: string[];
}

export function computePen(pen: PenModel, doseMg: number): PenResult | null {
  if (!(doseMg > 0)) return null;
  const clicks = Math.round((doseMg / pen.fullDoseMg) * pen.clicksFull);
  if (clicks < 1) return null;
  const deliveredMg = r2((clicks / pen.clicksFull) * pen.fullDoseMg);
  const dosesInPen = Math.floor(pen.totalMg / doseMg + 1e-9);
  const dosesWithinValidity = Math.min(dosesInPen, Math.floor(pen.inUseDays / 7) + 1);
  return {
    clicks,
    deliveredMg,
    approxUnits: clicks,
    aboveFullDose: clicks > pen.clicksFull,
    dosesInPen,
    weeks: dosesInPen,
    expiresBeforeEnd: dosesInPen > dosesWithinValidity,
    dosesWithinValidity,
    steps: [
      `Dose cheia da caneta: ${fmt(pen.fullDoseMg)} mg = ${pen.clicksFull} cliques`,
      `${fmt(doseMg)} mg ÷ ${fmt(pen.fullDoseMg)} mg × ${pen.clicksFull} = ${fmt((doseMg / pen.fullDoseMg) * pen.clicksFull, 1)} → ${clicks} cliques`,
      `${clicks} cliques entregam cerca de ${fmt(deliveredMg)} mg`,
      `A caneta tem ${fmt(pen.totalMg)} mg ÷ ${fmt(doseMg)} mg = ${dosesInPen} ${dosesInPen === 1 ? 'dose' : 'doses'}`,
    ],
  };
}

// ───────────────────────── evidência clínica (NEJM) ─────────────────────────

export interface ClinicalEvidence {
  study: string;
  header: string;
  weightLoss: string;
  durationAndDose: string;
  mechanism: string;
  source: string;
}

/** Dados públicos dos ensaios de referência (NEJM) — só contexto educativo, nunca promessa individual. */
export const CLINICAL_EVIDENCE: Record<DrugId, ClinicalEvidence> = {
  tirzepatida: {
    study: 'SURMOUNT-1',
    header: 'Evidência clínica · Tirzepatida (SURMOUNT-1)',
    weightLoss: 'até 20,9%',
    durationAndDose: '72 semanas (15 mg)',
    mechanism: 'Duplo agonista GLP-1 + GIP: reduz apetite e melhora sensibilidade à insulina.',
    source: 'Fonte: Jastreboff et al. · N Engl J Med (NEJM), 2022 — Estudo SURMOUNT-1.',
  },
  semaglutida: {
    study: 'STEP 1',
    header: 'Evidência clínica · Semaglutida (STEP 1)',
    weightLoss: 'até 14,9%',
    durationAndDose: '68 semanas (2,4 mg)',
    mechanism: 'Agonista seletivo de GLP-1: promove saciedade e retarda o esvaziamento gástrico.',
    source: 'Fonte: Wilding et al. · N Engl J Med (NEJM), 2021 — Estudo STEP 1.',
  },
  retatrutida: {
    study: 'Ensaio Fase 2',
    header: 'Evidência clínica · Retatrutida (Ensaio Fase 2)',
    weightLoss: 'até 24,2%',
    durationAndDose: '48 semanas (12 mg)',
    mechanism: 'Triplo agonista GLP-1 · GIP · GCG: combina saciedade com aumento do gasto energético (em estudo clínico).',
    source: 'Fonte: Jastreboff et al. · N Engl J Med (NEJM), 2023 — Ensaio Fase 2.',
  },
};

/** 3 opções rápidas de dose para a gaveta de aplicação (sempre inclui a dose do protocolo). */
export function doseQuickOptions(drug: DrugId, protocolDoseMg: number): number[] {
  const base: Record<DrugId, number[]> = {
    tirzepatida: [2, 2.5, 5, 7.5, 10, 12.5, 15],
    semaglutida: [0.25, 0.5, 1, 1.7, 2.4],
    retatrutida: [2, 4, 6, 8, 10, 12],
  };
  const pool = base[drug];
  const rounded = r2(protocolDoseMg);
  if (!(rounded > 0)) return pool.slice(0, 3);
  const below = pool.filter((x) => x < rounded - 1e-6);
  const above = pool.filter((x) => x > rounded + 1e-6);
  const picks = new Set<number>([rounded]);
  // Prefere até 2 doses menores (fracionamento típico: ex. 5 mg → 2 mg, 2,5 mg, 5 mg)
  for (const x of below.slice(-2)) picks.add(x);
  for (const x of above) { if (picks.size >= 3) break; picks.add(x); }
  return [...picks].sort((a, b) => a - b).slice(0, 3);
}

// ───────────────────────── rodízio do local ─────────────────────────

export const SITES = [
  { id: 'abd-e', label: 'Abdômen esquerdo', short: 'Abdômen E' },
  { id: 'abd-d', label: 'Abdômen direito', short: 'Abdômen D' },
  { id: 'coxa-e', label: 'Coxa esquerda', short: 'Coxa E' },
  { id: 'coxa-d', label: 'Coxa direita', short: 'Coxa D' },
  { id: 'braco-e', label: 'Braço esquerdo', short: 'Braço E' },
  { id: 'braco-d', label: 'Braço direito', short: 'Braço D' },
] as const;

/** 4 quadrantes ao redor do umbigo — padrão recomendado para quem aplica só na barriga. */
export const ABDOMEN_SITES = [
  { id: 'abd-se', label: 'Abdômen sup. esquerdo', short: 'Abd. sup. E' },
  { id: 'abd-sd', label: 'Abdômen sup. direito', short: 'Abd. sup. D' },
  { id: 'abd-ie', label: 'Abdômen inf. esquerdo', short: 'Abd. inf. E' },
  { id: 'abd-id', label: 'Abdômen inf. direito', short: 'Abd. inf. D' },
] as const;

export const ALL_SITES = [...SITES, ...ABDOMEN_SITES] as const;
export type BodySiteId = (typeof SITES)[number]['id'];
export type AbdomenSiteId = (typeof ABDOMEN_SITES)[number]['id'];
export type SiteId = (typeof ALL_SITES)[number]['id'];
export type SiteMode = 'abdomen' | 'corpo';

export function siteInfo(id: string | null | undefined): { id: SiteId; label: string; short: string } {
  return ALL_SITES.find((s) => s.id === id) ?? SITES[0];
}

/** Próximo local: o que está há mais tempo sem uso (nunca usado vem primeiro, na ordem da lista). */
export function nextSite(log: Array<{ site?: string | null; takenAt: string }>, mode: SiteMode = 'corpo'): SiteId {
  const list = mode === 'abdomen' ? ABDOMEN_SITES : SITES;
  const last = new Map<string, number>();
  for (const l of log) {
    if (!l.site) continue;
    const t = Date.parse(l.takenAt);
    if (Number.isFinite(t) && t > (last.get(l.site) ?? -Infinity)) last.set(l.site, t);
  }
  let pick: SiteId = list[0].id;
  let oldest = Infinity;
  for (const s of list) {
    const t = last.get(s.id) ?? -Infinity;
    if (t < oldest) { oldest = t; pick = s.id; }
  }
  return pick;
}

// ───────────────────────── curva estimada no corpo ─────────────────────────

/** Constante de absorção (1/h) que faz o pico cair em tmax para uma dada eliminação. */
function absorptionRate(ke: number, tmaxH: number): number {
  let lo = ke * 1.01; let hi = 5;
  for (let i = 0; i < 60; i++) {
    const ka = (lo + hi) / 2;
    const t = Math.log(ka / ke) / (ka - ke);
    if (t > tmaxH) lo = ka; else hi = ka;
  }
  return (lo + hi) / 2;
}

/** Quantidade estimada no corpo (em mg) t horas depois de UMA dose — modelo de 1 compartimento
 *  com absorção de 1ª ordem (curva de Bateman). É uma média de estudos, não uma medida. */
export function amountAfter(doseMg: number, hours: number, drug: DrugInfo): number {
  if (hours < 0) return 0;
  const ke = Math.LN2 / (drug.halfLifeDays * 24);
  const ka = absorptionRate(ke, drug.tmaxHours);
  return doseMg * (ka / (ka - ke)) * (Math.exp(-ke * hours) - Math.exp(-ka * hours));
}

export interface LevelPoint { t: number; mg: number }

/** Soma das doses ao longo do tempo. `doses` = [{ at: ms, mg }]; passo em horas. */
export function levelSeries(doses: Array<{ at: number; mg: number }>, drug: DrugInfo, fromMs: number, toMs: number, stepHours = 6): LevelPoint[] {
  const out: LevelPoint[] = [];
  const step = stepHours * 3_600_000;
  for (let t = fromMs; t <= toMs + 1; t += step) {
    let mg = 0;
    for (const d of doses) if (d.at <= t) mg += amountAfter(d.mg, (t - d.at) / 3_600_000, drug);
    out.push({ t, mg: Math.round(mg * 1000) / 1000 });
  }
  return out;
}

// ───────────────────────── estoque ─────────────────────────

export interface StockInfo { remainingMg: number; remainingDoses: number; pct: number; lastsUntil: Date | null }

export function stockInfo(totalMg: number, doseMg: number, usedMg: number, from: Date = new Date()): StockInfo {
  const remainingMg = Math.max(0, r2(totalMg - usedMg));
  const remainingDoses = doseMg > 0 ? Math.floor(remainingMg / doseMg + 1e-9) : 0;
  const lastsUntil = remainingDoses > 0 ? new Date(from.getTime() + (remainingDoses - 1) * 7 * 86_400_000) : null;
  return { remainingMg, remainingDoses, pct: totalMg > 0 ? Math.round((remainingMg / totalMg) * 100) : 0, lastsUntil };
}

// ───────────────────────── peso ao longo do tratamento ─────────────────────────

export interface WeightPoint { at: number; kg: number }
export interface WeightSummary {
  /** Peso de partida: a medida mais próxima do início (até 21 dias antes ou 7 depois). */
  baseline: WeightPoint | null;
  latest: WeightPoint | null;
  /** latest − baseline, 1 casa. null quando falta uma das pontas ou são a mesma medida. */
  deltaKg: number | null;
  /** Dias entre as duas medidas. */
  days: number;
}

const DAY_MS = 86_400_000;

/** Quanto o peso mudou desde o começo do tratamento. Mostra o que aconteceu; não atribui causa. */
export function weightSummary(weights: WeightPoint[], startedAt: number): WeightSummary {
  const list = weights.filter((w) => Number.isFinite(w.at) && w.kg > 20 && w.kg < 400).sort((a, b) => a.at - b.at);
  if (!list.length) return { baseline: null, latest: null, deltaKg: null, days: 0 };
  const near = list.filter((w) => w.at >= startedAt - 21 * DAY_MS && w.at <= startedAt + 7 * DAY_MS);
  const baseline = near.length ? near.reduce((best, w) => (Math.abs(w.at - startedAt) < Math.abs(best.at - startedAt) ? w : best)) : null;
  const latest = list[list.length - 1];
  if (!baseline || latest.at <= baseline.at) return { baseline, latest, deltaKg: null, days: 0 };
  return { baseline, latest, deltaKg: Math.round((latest.kg - baseline.kg) * 10) / 10, days: Math.round((latest.at - baseline.at) / DAY_MS) };
}
