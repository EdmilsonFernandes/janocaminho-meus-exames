/**
 * Camada de ESTADO DE SAÚDE por marcador (Layer 1 + Layer 2).
 *
 * O núcleo conceitual que faltava ao Dr. Exame: hoje tudo é linha de ExamItem
 * (histórico completo, Layer 0) e a IA é instruída por PROMPT a "priorizar o mais
 * recente". Aqui materializamos, POR MARCADOR (nameCanonical):
 *   - estado atual (último valor) + staleness (idade da última medição)
 *   - tendência (melhorando/piorando/estável/primeiro) relativa à banda de referência
 *   - delta% vs exame anterior  (computado server-side — não fica a cargo do LLM)
 *   - prioridade de atenção (magnitude) + confiança (≥2 pts e não-stale)
 * E o roll-up (Layer 2): snapshot do paciente (score, top atenção, melhoras, pioras,
 * stale, "o que mudou") — consumido por dashboard, visão de 1-min do médico e contexto IA.
 *
 * LEITURA PURA sobre ExamItem — ZERO migration. Priorização temporal vira DADO, não prompt.
 *
 * (V1: unificar priorityOf/categorize em packages/shared p/ web+server; hoje o marker
 *  leva nameCanonical e a web categoriza — sem duplicar CATS. refScaleSuspect fica no front.)
 */
import { prisma } from '../prisma';
import { collapseAdjacentNearDupes } from './dedup';
import { getSettings } from '../utils/settings';
import { normalizeUnit, parseNumeric, normalizeKey } from '../utils/normalize';
import { personalizedTargets as computePersonalizedTargets, type PersonalizedTarget } from './personalized-targets';
import { computeClinicalIndices, computeBodyRegions, type ClinicalIndexResult, type BodyRegionState } from './clinical-indices';
import { computeClinicalActions, type ClinicalAction } from './clinical-actions';
import { getUrgency } from './urgency';
import {
  computePillars, healthScoreMood, PCR_MAX_MG_L,
  type BodyFatInput, type CardioMarkerInput, type HealthPillar, type HealthScoreMood, type PillarsInput,
} from '@meus-exames/shared';
// NOTA: trendVerdict canônico vive em @meus-exames/shared (consumido pelo web/vite).
// O server (Node) não dá require em shared em runtime (shared é TS-source, sem build p/ JS),
// então espelhamos a lógica aqui. Unificar quando shared ganhar build step (V1).

// ───────────────────────────── tipos ─────────────────────────────

export type TrendDirection = 'melhorou' | 'piorou' | 'estavel' | 'primeiro' | 'aumentando' | 'reduzindo';
export type Priority = 'normal' | 'leve' | 'moderada' | 'importante';
export type Confidence = 'alta' | 'baixa';

/** Item "achatado" com a data do exame — entrada da computação (vem do join ExamItem×Exam). */
export interface ItemRow {
  name: string;
  nameCanonical: string;
  valueNumeric: number | null;
  valueText: string | null;
  unit: string | null;
  refLow: number | null;
  refHigh: number | null;
  refText: string | null;
  flag: string;
  isAbnormal: boolean;
  performedAt: Date | null;
  /** Exame de origem do item (link "ver exame original" no Mapa do Corpo). */
  examId?: string | null;
}

/** Layer 1 — estado de um marcador (paciente × nameCanonical). */
export interface MarkerState {
  nameCanonical: string;
  name: string; // nome de exibição (do item mais recente)
  unit: string | null;
  latest: { examId?: string | null; valueNumeric: number | null; valueText: string | null; performedAt: Date | null; ageMonths: number | null; stale: boolean; /** Camada 3 (consolidado): meses desde a última medição (arredondado). */ monthsSinceLast?: number | null };
  prior: { valueNumeric: number | null; valueText: string | null; performedAt: Date | null; unit: string | null } | null;
  deltaPct: number | null; // latest vs prior (null se não-numérico/prior=0)
  refLow: number | null;
  refHigh: number | null;
  refText: string | null;
  flag: string;
  isAbnormal: boolean;
  priority: Priority;
  trend: TrendDirection;
  points: number; // qtd de medições (pós-dedup)
  confidence: Confidence; // baixa se <2 pts OU stale OU antigo
  temporalClass: TemporalClass; // atual/recente/historico/antigo/desatualizado
  outdated: boolean; // true = estava alterado no passado + sem medição recente
  priorAbnormal: boolean; // true = alguma medição anterior estava alterada (usado p/ "normalizado")
  /** Camada 3 (consolidado): última medição >12m (ou sem data) — só CONTEXTO histórico,
   *  nunca estado atual. Não confundir com `latest.stale` (mesma faixa, mas usada pelo
   *  filtro de score); aqui o rótulo alimenta o resumo consolidado e o front. */
  historical?: boolean;
}

/** Camada 3 — quebra por RECÊNCIA p/ o resumo consolidado: o valor ATUAL de cada marcador
 *  é o da MEDIÇÃO MAIS RECENTE; medidores antigos viram tendência, e quem foi medido há
 *  muito tempo vira contexto. Buckets derivados de temporalClass (≤6m = atual; 6–12m =
 *  envelhecendo, entra com aviso de frescor; >12m/s-data = histórico, só contexto). */
export interface RecencyBreakdown {
  /** Data do exame mais recente (max performedAt entre os marcadores). */
  latestExamAt: Date | null;
  /** ≤6m — corpo principal do consolidado (valor ATUAL + tendência vs anterior). */
  current: MarkerState[];
  /** 6–12m — corpo principal COM aviso "⚠️ última medição há X meses". */
  aging: MarkerState[];
  /** >12m ou sem data — contexto histórico apenas; NÃO entra no corpo principal. */
  historical: MarkerState[];
  /** true = TODOS os marcadores >6m → banner "considere refazer os exames" no front. */
  allOutdated: boolean;
}

/** Classifica marcadores nos buckets de recência (Camada 3). PURA — testável direto. */
export function splitByRecency(markers: MarkerState[]): RecencyBreakdown {
  const current: MarkerState[] = [];
  const aging: MarkerState[] = [];
  const historical: MarkerState[] = [];
  for (const m of markers) {
    if (m.temporalClass === 'atual') current.push(m);
    else if (m.temporalClass === 'recente') aging.push(m);
    else historical.push(m); // historico | antigo | desatualizado | sem data
  }
  const sortByPriority = (a: MarkerState, b: MarkerState) => PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
  current.sort(sortByPriority);
  aging.sort(sortByPriority);
  const latestExamAt = markers.reduce<Date | null>((acc, m) => {
    const d = m.latest.performedAt;
    return d && (!acc || d > acc) ? d : acc;
  }, null);
  return {
    latestExamAt,
    current,
    aging,
    historical,
    allOutdated: markers.length > 0 && current.length === 0,
  };
}

/** Status de disponibilidade de uma feature — fonte única p/ empty states honestos.
 *  Princípio: ausência de dado NÃO é estado positivo ("sem dados ≠ em dia",
 *  "sem exame ≠ calculando", "insuficiente ≠ em breve"). */
export interface FeatureStatus {
  /** ready = calculado com dados reais; no_data = nada enviado ainda;
   *  missing_profile = falta dado do perfil; insufficient_data = tem dados, mas não os
   *  marcadores/específicos que esta feature exige. */
  status: 'ready' | 'no_data' | 'missing_profile' | 'insufficient_data';
  /** Requisitos ausentes ('firstExam' | 'dateOfBirth' | 'weight' | nomes clínicos…).
   *  O cliente usa isto p/ escolher o CTA certo ("Completar perfil" vs "Enviar 1º exame"). */
  missing: string[];
}

/** Disponibilidade das features derivadas do health-summary. */
export interface FeatureAvailability {
  healthScore: FeatureStatus;
  biologicalAge: FeatureStatus;
  cardiometabolic: FeatureStatus;
}

const CARDIO_INPUT_KEYS = ['ldl', 'hba1c', 'systolicBP', 'egfr', 'homaIr', 'bmi'] as const;

/** Layer 2 — snapshot roll-up do paciente. */
export interface CurrentHealthSummary {
  patientId: string;
  generatedAt: Date;
  markers: number;
  score: number | null;
  byPriority: Record<Priority, number>;
  /** nameCanonical de TODOS os marcadores anormais (não-normal) — para detecção de
   *  padrão familiar (crossAlerts) sem se limitar ao top 6 do topAttention. */
  abnormalAnalytes: string[];
  topAttention: MarkerState[];
  improving: MarkerState[];
  worsening: MarkerState[];
  stale: MarkerState[];
  whatChanged: { nameCanonical: string; name: string; deltaPct: number | null; trend: TrendDirection }[];
  biologicalAge?: { age: number; confidence: 'alta' | 'baixa'; markersUsed: number; detail?: { label: string; value: number; deltaYears: number; status: 'ok' | 'envelhece' | 'rejuvenesce' }[]; method?: 'phenoage' | 'simplified'; missing?: string[]; assumptions?: string[]; /** E3.3: hormônio exógeno declarado → marcadores de T EXCLUÍDOS do cálculo (caveat no card). */ excludesHormonalMarkers?: boolean } | null;
  /** F6 — 2º estimador INDEPENDENTE (Klemera-Doubal 2006). Roda AO LADO do biologicalAge
   *  principal (hierarquia phenoage > z-score intacta — KDM nunca substitui). Presente só
   *  quando há insumo suficiente (≥4 biomarcadores válidos); ausente/nunca improvisado. */
  biologicalAgeKdm?: { age: number; method: 'kdm'; markersUsed: number } | null;
  cardiometabolicRisk?: { level: string; score: number; factors: { label: string; risk: boolean }[] } | null;
  /** Empty states honestos por feature (ver FeatureStatus). */
  availability?: FeatureAvailability;
  clinicalSummary?: string;
  staleWarning?: string | null;
  /** Marcadores NORMALIZADOS (eram anormais no passado, estão normais agora) — seção do relatório. */
  normalized: MarkerState[];
  /** F1 — alvos personalizados por medicação/condição (ex.: TSH 0,4–2,5 p/ levotiroxina).
   *  Leitura COMPLEMENTAR: NUNCA substituem a faixa do laboratório e NÃO alteram
   *  score/flags/prioridade — a IA do chat e o front consomem. */
  personalizedTargets?: PersonalizedTarget[];
  /** Camada 3 — quebra por recência p/ o resumo consolidado (ver RecencyBreakdown). */
  recency?: RecencyBreakdown;
  /** Índices clínicos CALCULADOS (determinísticos, zero IA — Castelli, AIP, HOMA-IR, TYG,
   *  FIB-4, eGFR, não-HDL, LH/FSH, FAI…). Só aparecem os com TODOS os marcadores exigidos. */
  clinicalIndices?: ClinicalIndexResult[];
  /** Perguntas pra levar ao médico (motor determinístico clinical-actions.ts) —
   *  promessa da landing "Avaliação de Risco" cumprida sem cruzar fronteira SaMD. */
  clinicalActions?: ClinicalAction[];
  /** Mapa corporal: agregação dos marcadores por região anatômica (nível ok/atencao/
   *  alterado/sem_dados por região — alimenta o BodyMap do dashboard). */
  bodyRegions?: BodyRegionState[];
  /** Placar honesto (frente SCORE, 03/12/26): o RÓTULO da nota com trava — com valor urgente ou
   *  importante em aberto nunca aparece "Em ótima forma". Função pura em @meus-exames/shared.
   *  Sempre preenchido por buildCurrentHealthSummary; opcional no tipo p/ snapshots antigos. */
  scoreMood?: HealthScoreMood;
  /** As 4 áreas do placar (Exames · Coração · Corpo · Rotina), cada uma só com dado recente;
   *  sem dado = no_data (nunca penaliza). [] quando as leituras falharam (o front não desenha). */
  pillars?: HealthPillar[];
}

// ───────────────────────── helpers puros ─────────────────────────

export const STALE_MONTHS = 12;

// Classificação temporal — prioriza recência pra estado atual.
export const FRESH_MONTHS = 6;
export const RECENT_MONTHS = 12;
export const OLD_MONTHS = 36;

export type TemporalClass = 'atual' | 'recente' | 'historico' | 'antigo' | 'desatualizado';

/** Faixas temporais configuráveis (admin · app_settings · temporalThresholds). Defaults = spec clínica.
 *  Lidas via getSettings() (cache em memória) — admin edita live sem redeploy. */
export function getTemporalThresholds() {
  const t = (getSettings() as any)?.temporalThresholds ?? {};
  const num = (v: any, d: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : d;
  };
  return {
    freshMonths: num(t.freshMonths, FRESH_MONTHS),
    recentMonths: num(t.recentMonths, RECENT_MONTHS),
    staleMonths: num(t.staleMonths, STALE_MONTHS),
    oldMonths: num(t.oldMonths, OLD_MONTHS),
  };
}

export function classifyTemporal(ageMonths: number | null, hadPriorAbnormal: boolean): TemporalClass {
  const t = getTemporalThresholds();
  // CORREÇÃO (revisão 2026-07): data de coleta ausente NÃO deve virar 'recente' (estado atual).
  // Antes, um exame antigo que perdeu a data era tratado como fresco → entrava no score/dashboard
  // como condição atual. Sem data => 'historico' (conservador: não representa o agora).
  if (ageMonths == null) return 'historico';
  if (ageMonths <= t.freshMonths) return 'atual';
  if (ageMonths <= t.recentMonths) return 'recente';
  if (ageMonths <= t.oldMonths) return 'historico';
  return hadPriorAbnormal ? 'desatualizado' : 'antigo';
}

export function ageMonths(d: Date | null): number | null {
  if (!d) return null;
  const ms = Date.now() - d.getTime();
  if (Number.isNaN(ms) || ms < 0) return null;
  return ms / (30 * 86400000);
}

/** Rótulo de idade de um exame p/ contexto (chat, documento pro médico, análise por exame).
 *  Fonte ÚNICA de "isto é velho" — reusa as faixas configuráveis (admin · temporalThresholds).
 *  isStale = >staleMonths (12); isOld = >oldMonths (36). */
export function describeStaleness(performedAt: Date | string | null): {
  ageMo: number | null; isStale: boolean; isOld: boolean; label: string | null;
} {
  const mo = ageMonths(performedAt instanceof Date ? performedAt : performedAt ? new Date(performedAt) : null);
  if (mo == null) return { ageMo: null, isStale: false, isOld: false, label: null };
  const t = getTemporalThresholds();
  const yrs = mo / 12;
  const rY = Math.round(yrs);
  const label = yrs >= 1 ? `há ~${rY} ano${rY >= 2 ? 's' : ''}` : `há ~${Math.round(mo)} ${Math.round(mo) >= 2 ? 'meses' : 'mês'}`;
  return { ageMo: mo, isStale: mo > t.staleMonths, isOld: mo > t.oldMonths, label };
}

/** Delta % de latest vs prior. Null se não-numérico ou prior=0 (divisão instável). */
export function deltaPct(latest: { valueNumeric: number | null }, prior: { valueNumeric: number | null } | null): number | null {
  if (!prior || latest.valueNumeric == null || prior.valueNumeric == null) return null;
  if (prior.valueNumeric === 0) return null;
  return ((latest.valueNumeric - prior.valueNumeric) / Math.abs(prior.valueNumeric)) * 100;
}

/** Distância absoluta de um valor ao intervalo [lo, hi] (0 se dentro). Mirror do shared. */
const distToRange = (v: number, lo: number, hi: number): number => (v < lo ? lo - v : v > hi ? v - hi : 0);

/** Nome de analito normalizado para as regras por marcador: maiúsculo, sem acento, `_` e `-` viram espaço. */
const normAnalyte = (s: string | null | undefined): string =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[_-]/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Marcadores de REPOSIÇÃO (04/12/26): vitamina B12, folato e vitamina D. Quem repõe (reposição
 * documentada, pós-bariátrico, suplemento) SOBE acima da faixa do laudo — a faixa vale para quem
 * não repõe. Por isso a SUBIDA desses nunca é lida como piora (caso real: B12 401 → 1.077 pg/mL
 * aparecia em vermelho como "piorou"). Nenhuma meta numérica é gravada: o app só deixa de chamar
 * de piora o que subiu; quem avalia se a meta foi atingida é o médico.
 */
const REPLACEMENT_RULES: { kind: 'vitd' | 'b12' | 'folate'; re: RegExp }[] = [
  { kind: 'vitd', re: /VITAMINA D ?[23]?\b|25 ?\( ?OH ?\) ?D\b|CALCIDIOL/ },
  { kind: 'b12', re: /\bB ?12\b|COBALAMIN/ },
  { kind: 'folate', re: /FOLATO|FOLICO/ },
];
export function replacementKind(nameCanonical?: string | null): 'vitd' | 'b12' | 'folate' | null {
  const n = normAnalyte(nameCanonical);
  if (!n) return null;
  return REPLACEMENT_RULES.find((r) => r.re.test(n))?.kind ?? null;
}

/**
 * Faixa de toxicidade da vitamina D, só nas duas unidades em que o corte é conhecido
 * (≥ 100 ng/mL ≈ ≥ 250 nmol/L). Acima disso a subida VOLTA a ser lida pela régua comum —
 * pode ser piora. Unidade ausente ou outra: não aplica (não se chuta a escala).
 */
export function vitaminDToxic(value: number, unit?: string | null): boolean {
  const u = String(unit ?? '').toLowerCase().replace(/\s|\./g, '');
  if (u === 'ng/ml') return value >= 100;
  if (u === 'nmol/l') return value >= 250;
  return false;
}

/**
 * Tendência relativa à BANDA de referência (não à direção bruta do número).
 * Numérico + banda → distância à faixa (aproximou → melhorou, afastou → piorou).
 * Sem prior → 'primeiro'; não-numérico → fallback por flag.
 *
 * `nameCanonical` e `unit` (opcionais) ligam a regra dos marcadores de reposição: sem eles o
 * resultado é exatamente o de sempre.
 */
export function trendDirection(
  latest: { valueNumeric: number | null; isAbnormal: boolean },
  prior: { valueNumeric: number | null; isAbnormal: boolean } | null,
  refLow: number | null,
  refHigh: number | null,
  nameCanonical?: string | null,
  unit?: string | null,
): TrendDirection {
  if (!prior) return 'primeiro';
  const rep = replacementKind(nameCanonical);
  if (rep && latest.valueNumeric != null && prior.valueNumeric != null && refLow != null && refHigh != null && refHigh > refLow) {
    const rose = latest.valueNumeric > prior.valueNumeric;
    // Vitamina D em faixa de toxicidade segue a régua comum (abaixo), como qualquer marcador.
    const toxic = rep === 'vitd' && vitaminDToxic(latest.valueNumeric, unit);
    if (rose && !toxic) {
      // Saía de abaixo da faixa → repôs (melhorou). Nos demais casos de subida (dentro → acima,
      // acima → mais acima) fica "aumentando": a seta e a palavra dizem que SUBIU, e o marcador não
      // entra na lista de pioras.
      return prior.valueNumeric < refLow ? 'melhorou' : 'aumentando';
    }
  }
  if (latest.valueNumeric != null && prior.valueNumeric != null && refLow != null && refHigh != null) {
    const df = distToRange(prior.valueNumeric, refLow, refHigh);
    const dl = distToRange(latest.valueNumeric, refLow, refHigh);
    if (dl < df) return 'melhorou';
    if (dl > df) return 'piorou';
    return 'estavel';
  }
  // Sem faixa de referência: tendência PURAMENTE NUMÉRICA — não há como afirmar "melhorou/piorou"
  // (clinicamente) sem faixa. Compara só os valores: aumentou/reduziu/estável.
  if (latest.valueNumeric != null && prior.valueNumeric != null) {
    if (latest.valueNumeric > prior.valueNumeric) return 'aumentando';
    if (latest.valueNumeric < prior.valueNumeric) return 'reduzindo';
    return 'estavel';
  }
  // fallback não-numérico: anormalidade antes → agora
  if (!latest.isAbnormal && prior.isAbnormal) return 'melhorou';
  if (latest.isAbnormal && !prior.isAbnormal) return 'piorou';
  return 'estavel';
}

/**
 * Prioridade de atenção por MAGNITUDE (responsável, não-alarmista — espelha alertPriority.ts do front).
 * Marcador normal → 'normal'. CRITICAL → importante. Com faixa: % além do limite relativo à largura.
 */
export function priorityOfItem(it: {
  flag?: string | null;
  isAbnormal?: boolean | null;
  valueNumeric?: number | null;
  refLow?: number | null;
  refHigh?: number | null;
}): Priority {
  const flag = (it.flag || '').toUpperCase();
  if (!it.isAbnormal && flag !== 'HIGH' && flag !== 'LOW' && flag !== 'ABNORMAL' && flag !== 'CRITICAL') {
    // BORDERLINE (amber zone): valor dentro da faixa mas perto do limite (±10% da largura).
    // Não é "fora da faixa" — é "vale acompanhar". Retorna 'leve' em vez de 'normal' pra mostrar
    // chip amber (🟡) e diferenciar de valores claramente normais (verde). Skill ui-ux: cor trinária.
    const v = it.valueNumeric, lo = it.refLow, hi = it.refHigh;
    if (v != null && lo != null && hi != null && hi > lo) {
      const margin = (hi - lo) * 0.1;
      if (v >= hi - margin || v <= lo + margin) return 'leve';
    }
    return 'normal';
  }
  if (flag === 'CRITICAL') return 'importante';
  const v = it.valueNumeric, lo = it.refLow, hi = it.refHigh;
  if (v != null && lo != null && hi != null && hi > lo) {
    const width = hi - lo;
    if (v > hi) {
      const over = (v - hi) / width;
      if (over >= 1) return 'importante';
      if (over >= 0.25) return 'moderada';
      return 'leve';
    }
    if (v < lo) {
      const under = (lo - v) / width;
      if (under >= 1) return 'importante';
      if (under >= 0.25) return 'moderada';
      return 'leve';
    }
  }
  if (flag === 'ABNORMAL' || flag === 'HIGH' || flag === 'LOW') return 'moderada';
  return 'leve';
}

export const PRIORITY_RANK: Record<Priority, number> = { importante: 3, moderada: 2, leve: 1, normal: 0 };

// ─────────────────────── Layer 1: computação pura ───────────────────────

/**
 * Computa o estado de cada marcador a partir de itens achatados.
 * PURA (sem DB) — testável diretamente. Agrupa por nameCanonical; dentro de cada grupo
 * ordena por performedAt desc (null/sem data por último) e deriva latest/prior/trend/etc.
 */
export function computeMarkerState(rows: ItemRow[]): MarkerState[] {
  // agrupar por canonical
  const groups = new Map<string, ItemRow[]>();
  for (const r of rows) {
    const key = r.nameCanonical || r.name;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }

  const out: MarkerState[] = [];
  const tt = getTemporalThresholds(); // faixas configuráveis (admin) — lê 1x por computação
  for (const [canonical, items] of groups) {
    // ordenar por performedAt desc; sem data vai pro fim (não vira "latest")
    const sorted = [...items].sort((a, b) => {
      const ta = a.performedAt ? a.performedAt.getTime() : -Infinity;
      const tb = b.performedAt ? b.performedAt.getTime() : -Infinity;
      return tb - ta;
    });
    // DEDUP por dia — mantém só a 1ª (mais recente) medição de cada dia.
    // Causa raiz: exames duplicados (mesmo PDF re-enviado, cross-patient, re-scan) criam
    // 2+ items do mesmo marcador no mesmo dia → infla points + gera deltaPct=0 falso "estável".
    const seenDays = new Set<string>();
    const byDayDedup = sorted.filter((r) => {
      if (!r.performedAt) return true;
      const day = new Date(r.performedAt).toISOString().slice(0, 10);
      if (seenDays.has(day)) return false;
      seenDays.add(day);
      return true;
    });
    // DEDUP cross-day: mesma medição em datas adjacentes (ex.: TSH 05/03 + 06/03 = 25.7) vira 1
    // ponto, mantendo a data de coleta (mais antiga). Re-ordena desc p/ preservar [0]=latest.
    const deduped = collapseAdjacentNearDupes(
      byDayDedup,
      (r) => (r.performedAt ? r.performedAt.getTime() : 0),
      (r) => r.valueNumeric ?? 0,
    ).sort((a, b) => {
      const ta = a.performedAt ? a.performedAt.getTime() : -Infinity;
      const tb = b.performedAt ? b.performedAt.getTime() : -Infinity;
      return tb - ta;
    });
    const latest = deduped[0];
    const prior = deduped[1] ?? null;
    // GUARD anti-cruzamento de escala: se latest e prior têm unidades DIFERENTES (ex.: pg/mL vs
    // nmol/L no mesmo nameCanonical — Testosterona Livre do Edmilson), NÃO calcular delta/tendência
    // — cruzaria escalas e geraria absurdos (regressão "+182/mês"). Raiz = converter/normalizar
    // (Frente 1B/1C); aqui só estancamos o sintoma. prior original é mantido (UI mostra "antes X").
    // CORREÇÃO (revisão 2026-07): comparar unidades APÓS normalização E em minúsculas. Antes
    // comparava a string crua — 'pg/mL' vs 'pg/ml' (case diferente) bloqueava tendência correta
    // (ou liberava errada). normalizeUnit só reescreve padrões conhecidos (g/dl→g/dL, mm*→/mm³),
    // então lowercasing garante equivalência de case para unidades não listadas (pg/mL, UI/L...).
    const normU = (u: string | null | undefined) => (u ? (normalizeUnit(u) ?? '').toLowerCase() : '');
    const unitsCompatible = !prior || !latest.unit || !prior.unit || normU(latest.unit) === normU(prior.unit);
    const priorForTrend = unitsCompatible ? prior : null;
    const age = ageMonths(latest.performedAt);
    // CORREÇÃO (revisão 2026-07): sem data de coleta (age==null) => stale (não representa o estado
    // atual). Antes age==null resultava stale=false, fazendo exame sem data contar como "fresco".
    const stale = age == null || age > tt.staleMonths;
    const hadPriorAbnormal = deduped.slice(1).some((r) => r.isAbnormal);
    const temporalClass = classifyTemporal(age, latest.isAbnormal || hadPriorAbnormal);
    const outdated = temporalClass === 'desatualizado';
    // nome + unidade ativam a regra dos marcadores de reposição (B12, folato, vitamina D): subida
    // não é lida como piora. A flag do laudo (fora da faixa) não muda — só a tendência.
    const tr = trendDirection(latest, priorForTrend, latest.refLow, latest.refHigh, canonical, latest.unit);
    out.push({
      nameCanonical: canonical,
      name: latest.name,
      unit: latest.unit,
      latest: { examId: latest.examId ?? null, valueNumeric: latest.valueNumeric, valueText: latest.valueText, performedAt: latest.performedAt, ageMonths: age, stale, monthsSinceLast: age == null ? null : Math.round(age) },
      prior: prior ? { valueNumeric: prior.valueNumeric, valueText: prior.valueText, performedAt: prior.performedAt, unit: prior.unit } : null,
      deltaPct: deltaPct(latest, priorForTrend),
      refLow: latest.refLow,
      refHigh: latest.refHigh,
      refText: latest.refText,
      flag: latest.flag,
      isAbnormal: latest.isAbnormal,
      priority: priorityOfItem(latest),
      trend: tr,
      points: deduped.length,
      confidence: deduped.length >= 2 && !stale && temporalClass !== 'historico' && temporalClass !== 'antigo' && !outdated ? 'alta' : 'baixa',
      temporalClass,
      outdated,
      priorAbnormal: hadPriorAbnormal,
      historical: temporalClass === 'historico' || temporalClass === 'antigo' || temporalClass === 'desatualizado',
    });
  }
  return out;
}

// ─────────────────────── Layer 1+2: DB ───────────────────────

/** Carrega os ExamItems de um paciente (só exames EXTRACTED) já achatados com performedAt.
 *  Exames com CPF divergente do perfil (documento de terceiro) NÃO entram — este é o ponto
 *  único que alimenta score/dashboard/família/relatório/idade bio; sem o filtro, a Home dizia
 *  "8 alterados" enquanto /alterados (já filtrado) dizia "tudo dentro da faixa" (auditoria
 *  premium 2026-08). Filtro em código, não em query Prisma (NOT(NULL)=NULL exclui tudo). */
async function loadPatientRows(patientId: string): Promise<ItemRow[]> {
  const { isExcludedByIdentity } = await import('../utils/examIdentity');
  const rows = (await prisma.examItem.findMany({
    where: { exam: { patientId, status: 'EXTRACTED' } },
    include: { exam: { select: { performedAt: true, rawExtraction: true } } },
  })).filter((r) => !isExcludedByIdentity((r.exam as any).rawExtraction));
  return rows.map((r) => ({
    name: r.name,
    nameCanonical: r.nameCanonical,
    // Robustez (revisão 2026-07): às vezes a extração grava o valor só em valueText (ex.: "79")
    // e deixa valueNumeric NULL — aí glicose/HOMA-IR/PhenoAge tratavam como "sem dado" mesmo o
    // usuário vendo o valor na tela. Cai pro parseNumeric(valueText) quando falta o numérico.
    valueNumeric: r.valueNumeric ?? parseNumeric(r.valueText),
    valueText: r.valueText,
    unit: r.unit,
    refLow: r.refLow,
    refHigh: r.refHigh,
    refText: r.refText,
    flag: r.flag,
    isAbnormal: r.isAbnormal,
    performedAt: (r.exam as { performedAt: Date | null }).performedAt,
    examId: r.examId,
  }));
}

/** Layer 1 — estado de todos os marcadores de um paciente. */
export async function buildMarkerState(patientId: string): Promise<MarkerState[]> {
  return computeMarkerState(await loadPatientRows(patientId));
}

// ───────────────────────── Placar honesto: insumos das 4 áreas (frente SCORE, 03/12/26) ─────────────────────────

/** Marcadores cardíaco-metabólicos que entram na área "Coração" (chave → canônicos aceitos). */
const CARDIO_KEYS: Record<string, string[]> = {
  LDL: ['LDL'],
  HDL: ['HDL'],
  TRIGLICERIDES: ['TRIGLICERIDES'],
  HEMOGLOBINA_GLICADA: ['HEMOGLOBINA_GLICADA'],
  GLICEMIA: ['GLICEMIA'],
  // PCR ultrasensível vem com nomes variados (mesmos aliases do PhenoAge acima).
  PCR: ['PCR', 'PCR - PROTEINA C REATIVA', 'PROTEINA C REATIVA', 'PROTEINA C REATIVA ULTRASSENSIVEL', 'PCR ULTRASSENSIVEL', 'HS-CRP', 'PROTEINA C REATIVA US'],
};
const CARDIO_LABELS: Record<string, string> = { LDL: 'LDL', HDL: 'HDL', TRIGLICERIDES: 'triglicerídeos', HEMOGLOBINA_GLICADA: 'HbA1c', GLICEMIA: 'glicemia', PCR: 'PCR' };
const OUT_OF_RANGE_FLAGS = new Set(['HIGH', 'LOW', 'ABNORMAL', 'CRITICAL']);

/**
 * Marcadores cardíaco-metabólicos no shape da área "Coração" (computePillars). PURA.
 *  - "em faixa" = o laudo NÃO marcou fora (flag/isAbnormal); borderline (priority 'leve') continua em faixa;
 *  - marcador sem faixa no laudo (LDL é o caso comum) e sem flag → judged=false: não entra na conta
 *    (contar como "em faixa" seria a mesma falsa calma que o placar está corrigindo);
 *  - PCR: regra própria (≤ 10 mg/L em faixa), com unidade normalizada (mg/dL → ×10);
 *  - não-HDL vem dos índices calculados (precisa de colesterol total + HDL).
 */
export function cardioMarkerInputs(markers: MarkerState[], indices: ClinicalIndexResult[]): CardioMarkerInput[] {
  const byCanon = new Map<string, MarkerState>();
  for (const m of markers) if (!m.latest.stale) byCanon.set(m.nameCanonical, m);
  const out: CardioMarkerInput[] = [];
  for (const [key, aliases] of Object.entries(CARDIO_KEYS)) {
    const m = aliases.map((a) => byCanon.get(a)).find((x): x is MarkerState => !!x);
    if (!m) continue;
    const at = m.latest.performedAt;
    if (key === 'PCR') {
      const v = m.latest.valueNumeric;
      if (v == null) continue;
      const mgL = (m.unit ?? '').toLowerCase().includes('/dl') ? v * 10 : v;
      out.push({ key, label: CARDIO_LABELS[key], value: mgL, outOfRange: mgL > PCR_MAX_MG_L, judged: true, at });
      continue;
    }
    const flagged = m.isAbnormal || OUT_OF_RANGE_FLAGS.has((m.flag || '').toUpperCase());
    const hasRef = m.refLow != null || m.refHigh != null || !!m.refText;
    out.push({ key, label: CARDIO_LABELS[key], value: m.latest.valueNumeric, outOfRange: flagged, judged: flagged || hasRef, at });
  }
  const nonHdl = indices.find((i) => i.key === 'non_hdl');
  if (nonHdl) {
    const total = byCanon.get('COLESTEROL_TOTAL');
    const hdl = byCanon.get('HDL');
    const at = [total?.latest.performedAt ?? null, hdl?.latest.performedAt ?? null].reduce<Date | null>(
      (acc, d) => (d && (!acc || d > acc) ? d : acc), null);
    out.push({ key: 'non_hdl', label: 'não-HDL', value: nonHdl.value, outOfRange: nonHdl.level !== 'bom', judged: true, at });
  }
  return out;
}

/** Faixa [min, max] vinda do JSON `ranges` da bioimpedância (o aparelho imprime por chave). */
const rangePair = (v: unknown): [number, number] | null =>
  Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number' && Number.isFinite(v[0]) && Number.isFinite(v[1]) && v[1] > v[0]
    ? [v[0], v[1]]
    : null;

// Formas das linhas lidas abaixo (select explícito — o tipo segue o `select`, não o modelo inteiro).
type PatientRow = { heightCm: number | null; dateOfBirth: Date | null; gender: string | null };
type WeightRow = { value: number; measuredAt: Date };
type BpRow = { value: number; valueSecondary: number | null; measuredAt: Date };
type ActivityRow = { type: string; value: number; measuredAt: Date };
type BodyCompRow = { measuredAt: Date; weightKg: number | null; heightCm: number | null; bodyFatPct: number | null; fatMassKg: number | null; ranges: unknown };

/**
 * Leituras de banco das áreas Coração (pressão), Corpo (peso/altura/bioimpedância) e Rotina
 * (sono/passos). `select` explícito em toda query; CADA consulta com o seu próprio try/catch —
 * uma falha (ex.: tabela ausente em produção antes da migration) zera só aquela leitura, que vira
 * "sem dados" no pilar. Nunca lança.
 */
export async function loadPillarsExtra(patientId: string): Promise<Pick<PillarsInput, 'heart' | 'body' | 'routine'>> {
  const now = Date.now();
  const daysAgo = (n: number) => new Date(now - n * 86_400_000);
  /** Uma consulta, um try/catch: falhou → o fallback; nunca lança. */
  const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
    try { return await fn(); } catch { return fallback; }
  };
  const [patient, weight, bp, activity, bodyComp] = await Promise.all([
    safe<PatientRow | null>(() => prisma.patient.findUnique({ where: { id: patientId }, select: { heightCm: true, dateOfBirth: true, gender: true } }), null),
    safe<WeightRow | null>(() => prisma.measurement.findFirst({ where: { patientId, type: 'WEIGHT' }, orderBy: { measuredAt: 'desc' }, select: { value: true, measuredAt: true } }), null),
    // value = sistólica, valueSecondary = diastólica (convenção do front Measurements.tsx/panorama).
    safe<BpRow[]>(() => prisma.measurement.findMany({
      where: { patientId, type: 'BLOOD_PRESSURE', valueSecondary: { not: null }, measuredAt: { gte: daysAgo(180) } },
      orderBy: { measuredAt: 'desc' }, take: 60, select: { value: true, valueSecondary: true, measuredAt: true },
    }), []),
    safe<ActivityRow[]>(() => prisma.measurement.findMany({
      where: { patientId, type: { in: ['SLEEP_MINUTES', 'STEPS'] }, measuredAt: { gte: daysAgo(30) } },
      select: { type: true, value: true, measuredAt: true },
    }), []),
    safe<BodyCompRow | null>(() => prisma.bodyComposition.findFirst({
      where: { patientId, measuredAt: { gte: daysAgo(180) } }, orderBy: { measuredAt: 'desc' },
      select: { measuredAt: true, weightKg: true, heightCm: true, bodyFatPct: true, fatMassKg: true, ranges: true },
    }), null),
  ]);

  const ageYears = patient?.dateOfBirth ? Math.floor((now - new Date(patient.dateOfBirth).getTime()) / (365.25 * 86400000)) : null;
  // Peso mais recente entre a medição e a bioimpedância (a avaliação do aparelho também pesa).
  const weightRow = bodyComp?.weightKg != null && (!weight || bodyComp.measuredAt > weight.measuredAt)
    ? { value: bodyComp.weightKg, at: bodyComp.measuredAt }
    : weight ? { value: weight.value, at: weight.measuredAt } : null;
  // Gordura corporal: faixa impressa do aparelho (bodyFatPct, ou fatMassKg quando é o que o laudo
  // traz) e, na falta dela, a referência por sexo/idade que a tela de composição corporal mostra.
  let bodyFat: BodyFatInput | null = null;
  if (bodyComp) {
    const ranges = bodyComp.ranges && typeof bodyComp.ranges === 'object' && !Array.isArray(bodyComp.ranges)
      ? (bodyComp.ranges as Record<string, unknown>) : null;
    const ownPct = rangePair(ranges?.bodyFatPct);
    let ref: { low: number; high: number } | null = ownPct ? { low: ownPct[0], high: ownPct[1] } : null;
    if (!ref && bodyComp.bodyFatPct != null) {
      try {
        const { bodyFatReference } = await import('../bodycomp/inbody-qr');
        ref = bodyFatReference(patient?.gender, ageYears);
      } catch { ref = null; }
    }
    if (bodyComp.bodyFatPct != null && ref) {
      const pct = Math.round(bodyComp.bodyFatPct * 10) / 10;
      bodyFat = { pct, inRange: pct >= ref.low && pct <= ref.high, at: bodyComp.measuredAt, rangeOwner: ownPct ? 'faixa do aparelho' : 'referência por sexo e idade' };
    } else {
      const ownKg = rangePair(ranges?.fatMassKg);
      if (ownKg && bodyComp.fatMassKg != null) {
        const w = bodyComp.weightKg ?? weight?.value ?? null;
        bodyFat = {
          pct: w ? Math.round((bodyComp.fatMassKg / w) * 1000) / 10 : null,
          inRange: bodyComp.fatMassKg >= ownKg[0] && bodyComp.fatMassKg <= ownKg[1],
          at: bodyComp.measuredAt, rangeOwner: 'faixa do aparelho',
        };
      }
    }
  }

  return {
    heart: {
      bloodPressure: bp
        .filter((r) => r.valueSecondary != null && r.value > 0 && r.valueSecondary > 0)
        .map((r) => ({ systolic: r.value, diastolic: r.valueSecondary as number, at: r.measuredAt })),
    },
    body: { ageYears, heightCm: patient?.heightCm ?? bodyComp?.heightCm ?? null, weight: weightRow, bodyFat },
    routine: {
      sleepMinutes: activity.filter((r) => r.type === 'SLEEP_MINUTES').map((r) => ({ value: r.value, at: r.measuredAt })),
      steps: activity.filter((r) => r.type === 'STEPS').map((r) => ({ value: r.value, at: r.measuredAt })),
    },
  };
}

/** Layer 2 — snapshot do estado atual do paciente (roll-up do Layer 1). */
export async function buildCurrentHealthSummary(patientId: string, opts?: { includeStale?: boolean }): Promise<CurrentHealthSummary> {
  const allMarkers = await buildMarkerState(patientId);
  // FILTRO TEMPORAL: score/idade bio só com marcadores NÃO desatualizados (medidos <12m).
  // Exames de 2018/2021/2023 NÃO refletem a saúde atual — não devem contaminar o score.
  const freshOnly = allMarkers.filter((m) => !m.latest.stale);
  // FALLBACK (relatório): se não há marcadores recentes mas existem exames extraídos (antigos),
  // usa os antigos como base — melhor gerar um relatório com caveat de desatualização do que
  // travar com 500. Score/dashboard/idade bio NÃO passam includeStale (continuam só com recentes).
  const markers = freshOnly.length > 0 || !opts?.includeStale ? freshOnly : allMarkers;
  const staleCount = allMarkers.length - freshOnly.length;
  // Idade biológica: PhenoAge (quando completa) ou z-score simplificado (fallback)
  let biologicalAge: CurrentHealthSummary['biologicalAge'] = null;
  // F6 — KDM (Klemera-Doubal 2006): 2º estimador independente, AO LADO do principal.
  let biologicalAgeKdm: CurrentHealthSummary['biologicalAgeKdm'] = null;
  let bioMethod: 'phenoage' | 'simplified' = 'simplified';
  let bioMissing: string[] = [];
  // Captura p/ availability (empty states honestos): por que a idade bio NÃO calculou.
  let bioNoDob = false;
  let bioMinor = false;
  let bioPhenoMissing: string[] = [];
  let bioSexAssumed = false;
  try {
    const { prisma } = await import('../prisma');
    const patient = await prisma.patient.findUnique({ where: { id: patientId }, select: { gender: true, dateOfBirth: true, clinicalProfile: true } });
    if (!patient?.dateOfBirth) bioNoDob = true;
    if (patient?.dateOfBirth) {
      const chronoAge = Math.floor((Date.now() - new Date(patient.dateOfBirth).getTime()) / (365.25 * 86400000));
      if (chronoAge < 18) bioMinor = true;
      if (chronoAge >= 18) {
        // TENTAR PHENOAGE PRIMEIRO (fórmula científica Liu et al. 2018)
        const freshMarkers = markers.filter((m) => !m.latest.stale);
        // Mapa de aliases: laboratórios reportam o mesmo analito com nomes variados (ex.: PCR vem
        // como "PCR - PROTEINA C REATIVA" ou "PROTEINA C REATIVA ULTRASSENSIVEL"). Sem isso,
        // mv('PCR') não casa e o PhenoAge nunca roda — todos caem no z-score simplificado.
        const PHENO_ALIASES: Record<string, string[]> = {
          ALBUMINA: ['ALBUMINA'],
          CREATININA: ['CREATININA'],
          GLICEMIA: ['GLICEMIA'],
          PCR: ['PCR', 'PCR - PROTEINA C REATIVA', 'PROTEINA C REATIVA', 'PROTEINA C REATIVA ULTRASSENSIVEL', 'PCR ULTRASSENSIVEL'],
          LINFOCITOS: ['LINFOCITOS'],
          VCM: ['VCM'],
          RDW: ['RDW'],
          FOSFATASE: ['FOSFATASE', 'FOSFATASE ALCALINA'],
          LEUCOCITOS: ['LEUCOCITOS'],
        };
        const findM = (canon: string) => freshMarkers.find((m) => (PHENO_ALIASES[canon] ?? [canon]).includes(m.nameCanonical));
        const mv = (canon: string) => findM(canon)?.latest.valueNumeric ?? null;
        const mu = (canon: string) => findM(canon)?.unit ?? '';
        const { calculatePhenoAge, albuminGdLToGL, creatinineMgDLToUmolL, glucoseMgDLToMmolL, crpMgLToMgDl, wbcPerULTo1000 } = await import('./phenoage');
        const alb = mv('ALBUMINA'); const cre = mv('CREATININA'); const gli = mv('GLICEMIA');
        const lin = mv('LINFOCITOS'); const vcm = mv('VCM'); const rdw = mv('RDW');
        const alp = mv('FOSFATASE'); const wbc = mv('LEUCOCITOS');
        // PCR: PhenoAge quer mg/dL. Laboratórios BR reportam PCR ultrasensível em mg/L (faixa 0–5).
        // Usa a unidade REAL do item; sem unidade, assume mg/L se valor <= 5 (heurística
        // conservadora). ANTES era `crp > 1 ? crp : crp/10` — invertida: tratava 2 mg/L como 2 mg/dL
        // (10× maior), inflando ln(crp) e saltando a idade biológica.
        const crpRaw = mv('PCR'); const crpUnit = mu('PCR').toLowerCase();
        const crp = crpRaw == null ? null
          : crpUnit.includes('/dl') ? crpRaw
          : (crpUnit.includes('/l') || crpRaw <= 5) ? crpMgLToMgDl(crpRaw)
          : crpRaw;
        const missing = [
          alb == null ? 'Albumina' : null, cre == null ? 'Creatinina' : null, gli == null ? 'Glicose' : null,
          crp == null ? 'PCR' : null, lin == null ? 'Linfócitos %' : null, vcm == null ? 'VCM' : null,
          rdw == null ? 'RDW' : null, alp == null ? 'Fosfatase Alcalina' : null, wbc == null ? 'Leucócitos' : null,
        ].filter(Boolean) as string[];
        bioPhenoMissing = missing;

        if (missing.length === 0 && alb != null && cre != null && gli != null && crp != null && lin != null && vcm != null && rdw != null && alp != null && wbc != null) {
          // Todos os 9 marcadores disponíveis — PhenoAge COMPLETO (Levine 2018; unidades
          // cruas BR — a função converte e devolve as contribuições de cada marcador).
          const phenoResult = calculatePhenoAge({
            chronologicalAge: chronoAge,
            albuminGDdL: alb,
            creatinineMgDdL: cre,
            glucoseMgDdL: gli,
            crpMgD: crp,          // mg/dL (normalizado acima pela unit real do exame)
            lymphocytePercent: lin,
            mcvFemtoliter: vcm,
            rdwPercent: rdw,
            alkalinePhosphatase: alp,
            whiteBloodCellCount: wbc, // /µL — a função divide (>100 assume células)
          });
          if (phenoResult) {
            biologicalAge = {
              age: phenoResult.phenotypicAge,
              confidence: 'alta',
              markersUsed: 9,
              method: 'phenoage',
              // 'Porquê' com a matemática do Levine: contribuição de cada marcador
              // (score parcial — negativa protege, positiva envelhece) + citação.
              detail: phenoResult.contributions.map((c) => ({
                label: c.label,
                value: c.contribution, // score parcial (não são 'anos' — o card rotula
                deltaYears: c.contribution, // igual; método phenoage mostra natureza própria)
                status: c.contribution > 0.05 ? 'envelhece' : c.contribution < -0.05 ? 'rejuvenesce' : 'ok',
              })),
            };
            bioMethod = 'phenoage';
          }
        }

        // FALLBACK: z-score simplificado (quando PhenoAge não dá)
        if (!biologicalAge) {
          const { estimateBiologicalAge } = await import('./biological-age');
          const sexKnown = (patient.gender as any) === 'female' || (patient.gender as any) === 'male';
          if (!sexKnown) bioSexAssumed = true;
          // E3.3 (Saúde Esportiva): hormônio exógeno DECLARADO — Medication ativa com prefixo
          // de classe '[Hormônio] ...' (convenção do DeclaredSubstanceForm) OU perfil clínico
          // citando testosterona. Nesses casos T total/livre SAEM do conjunto (o valor reflete
          // a reposição, não a fisiologia — ver markersFor). Sem declaração → conjunto
          // completo: paciente normal tem resultado IDÊNTICO ao histórico.
          const hormoneDeclared =
            normalizeKey(patient.clinicalProfile ?? '').includes('TESTOSTERONA') ||
            (await prisma.medication
              .findMany({ where: { patientId, active: true }, select: { name: true } })
              .catch(() => [] as { name: string }[]))
              .some((m) => /^\[[^\]]*HORMONIO/.test(normalizeKey(m.name ?? '')));
          const result = estimateBiologicalAge(
            freshMarkers.map((m) => ({ nameCanonical: m.nameCanonical, value: m.latest.valueNumeric ?? 0 })).filter((m) => m.value > 0),
            chronoAge,
            (patient.gender as any) === 'female' ? 'female' : (patient.gender as any) === 'male' ? 'male' : undefined,
            { hasDeclaredHormones: hormoneDeclared },
          );
          if (result.markersUsed > 0) {
            // 'missing' = marcadores do PhenoAge que faltaram (ex.: Glicose, PCR). Antes bioMissing
            // era atribuído DEPOIS de ser lido → chegava vazio no card (o usuário não sabia o que faltava).
            bioMissing = missing;
            biologicalAge = { age: result.biologicalAge, confidence: result.confidence, markersUsed: result.markersUsed, detail: result.detail, method: 'simplified', missing: bioMissing, ...(bioSexAssumed ? { assumptions: ['sexoNaoInformado'] } : {}), ...(hormoneDeclared ? { excludesHormonalMarkers: true } : {}) };
          }
        }

        // F6 — KDM (Klemera-Doubal 2006): 2º estimador INDEPENDENTE. Computa com os
        // biomarcadores disponíveis (≥4 válidos dentre glicose, creatinina, ln(PCR),
        // albumina, VCM, RDW, fosfatase, colesterol, linfócitos, leucócitos) mesmo quando
        // o PhenoAge (que exige 9/9) não fecha. Sem insumo suficiente → ausente (null).
        // NÃO substitui o biologicalAge principal — é campo novo lido pelo card.
        try {
          const { calculateKdmAge } = await import('./kdm-age');
          // Colesterol total: não é do PhenoAge, mas é do conjunto KDM clássico (Kwon) e o app extrai.
          const cholKdm = findM('COLESTEROL_TOTAL')?.latest.valueNumeric ?? null;
          // PCR pro KDM em mg/L (o PhenoAge acima normaliza pra mg/dL — aqui mantém mg/L
          // pro ln): '/dl' → ×10; '/l' ou valor típico BR (≤5, s/ unidade) → assume mg/L.
          const crpMgL = crpRaw == null ? null
            : crpUnit.includes('/dl') ? crpRaw * 10
            : (crpUnit.includes('/l') || crpRaw <= 5) ? crpRaw
            : crpRaw * 10;
          const kdm = calculateKdmAge({
            chronologicalAge: chronoAge,
            sex: (patient.gender as any) === 'female' ? 'female' : 'male',
            albuminGDdL: alb,
            creatinineMgDdL: cre,
            glucoseMgDdL: gli,
            crpMgL,
            lymphocytePercent: lin,
            mcvFemtoliter: vcm,
            rdwPercent: rdw,
            alkalinePhosphatase: alp,
            totalCholesterolMgDdL: cholKdm,
            whiteBloodCellCount: wbc,
          });
          if (kdm) biologicalAgeKdm = { age: kdm.age, method: 'kdm', markersUsed: kdm.markersUsed.length };
        } catch { /* best-effort — 2º método é opcional, nunca derruba o principal */ }
      }
    }
  } catch { /* best-effort */ }
  // R3b — Risco cardiometabólico (LDL + HbA1c + PA + eGFR + HOMA-IR + IMC)
  let cardiometabolicRisk: CurrentHealthSummary['cardiometabolicRisk'] = null;
  let cardioPresentKeys: string[] = [];
  try {
    const { assessCardiometabolicRisk } = await import('./cardiometabolic-risk');
    const { bmi, egfr, homaIr } = await import('./derived-markers');
    const markerVal = (key: string) => markers.find((m) => m.nameCanonical === key)?.latest.valueNumeric ?? null;
    // CORREÇÃO (revisão clínica 2026-07): antes o dynamic import devolvia as FUNÇÕES sem chamar
    // (bmi/egfr/homaIr chegavam como `undefined`) e o score cardiometabólico considerava SÓ
    // LDL/HbA1c/PAS — ignorando rim (eGFR), resistência insulínica (HOMA-IR) e obesidade (IMC).
    // Agora calcula de fato, espelhando risk-service.loadRiskMarkers.
    const [patient, weight, bp] = await Promise.all([
      prisma.patient.findUnique({ where: { id: patientId }, select: { gender: true, dateOfBirth: true, heightCm: true } }),
      prisma.measurement.findFirst({ where: { patientId, type: 'WEIGHT' }, orderBy: { measuredAt: 'desc' } }),
      prisma.measurement.findFirst({ where: { patientId, type: 'BLOOD_PRESSURE' }, orderBy: { measuredAt: 'desc' } }),
    ]);
    const ageYears = patient?.dateOfBirth ? Math.floor((Date.now() - new Date(patient.dateOfBirth).getTime()) / (365.25 * 86400000)) : null;
    const sex: 'male' | 'female' | undefined = patient?.gender === 'male' || patient?.gender === 'female' ? patient.gender : undefined;
    const cardioInputs = {
      ldl: markerVal('LDL'),
      hba1c: markerVal('HEMOGLOBINA_GLICADA'),
      // PAS vem da MEDIÇÃO de pressão (tabela measurements), não de exam_items — antes
      // markerVal('PRESSAO_SISTOLICA') procurava nos markers (sempre null) e a PA nunca entrava.
      systolicBP: bp?.value ?? markerVal('PRESSAO_SISTOLICA'),
      egfr: egfr(markerVal('CREATININA'), ageYears, sex),
      homaIr: homaIr(markerVal('GLICEMIA'), markerVal('INSULINA')),
      bmi: bmi(weight?.value ?? null, patient?.heightCm ?? null),
    };
    const riskResult = assessCardiometabolicRisk(cardioInputs);
    cardioPresentKeys = Object.entries(cardioInputs).filter(([, v]) => v != null).map(([k]) => k);
    if (riskResult) cardiometabolicRisk = { level: riskResult.level, score: riskResult.score, factors: riskResult.factors };
  } catch { /* best-effort */ }
  // F1 — Alvos personalizados por medicação/condição (leitura complementar). SÓ EXPÕE:
  // não muda score/flags/prioridade — mudar score sem estudo clínico seria irresponsável.
  // Regras fechadas (levotiroxina→TSH; diabetes→LDL/HbA1c), cada uma com citação real
  // (ver personalized-targets.ts). Remédios ATIVOS + clinicalProfile alimentam o gatilho.
  let pTargets: PersonalizedTarget[] = [];
  try {
    const [prof, meds] = await Promise.all([
      prisma.patient.findUnique({ where: { id: patientId }, select: { clinicalProfile: true } }),
      prisma.medication.findMany({ where: { patientId, active: true }, select: { name: true, activeIngredient: true } }),
    ]);
    pTargets = computePersonalizedTargets(
      markers.map((m) => ({ nameCanonical: m.nameCanonical, valueNumeric: m.latest.valueNumeric })),
      {
        medications: meds.flatMap((m) => [m.name, m.activeIngredient]).filter((x): x is string => !!x),
        conditions: prof?.clinicalProfile ?? '',
      },
    );
  } catch { /* best-effort — sem alvos se falhar */ }
  // Índices clínicos calculados (Castelli/AIP/HOMA-IR/TYG/FIB-4/eGFR/não-HDL/LH-FSH/FAI)
  // + mapa corporal — pura matemática sobre os marcadores JÁ extraídos (zero IA).
  // Idade/sexo vêm do perfil (FIB-4, eGFR, LH/FSH e FAI são sexo/idade-dependentes);
  // sem perfil → esses índices simplesmente não aparecem (nunca se adivinha insumo).
  let clinicalIndices: ClinicalIndexResult[] = [];
  let clinicalActions: ClinicalAction[] = [];
  let bodyRegions: BodyRegionState[] = [];
  try {
    const p = await prisma.patient.findUnique({ where: { id: patientId }, select: { gender: true, dateOfBirth: true } });
    const ageYears = p?.dateOfBirth ? Math.floor((Date.now() - new Date(p.dateOfBirth).getTime()) / (365.25 * 86400000)) : null;
    const sex: 'male' | 'female' | null = p?.gender === 'male' || p?.gender === 'female' ? p.gender : null;
    clinicalIndices = computeClinicalIndices(markers, { ageYears, sex });
    clinicalActions = computeClinicalActions(markers, clinicalIndices);
    bodyRegions = computeBodyRegions(markers.map((m) => ({
      nameCanonical: m.nameCanonical,
      name: m.name,
      priority: m.priority,
      valueText: m.latest.valueText ?? (m.latest.valueNumeric != null ? String(m.latest.valueNumeric).replace('.', ',') : null),
      unit: m.unit,
      refLow: m.refLow,
      refHigh: m.refHigh,
      refText: m.refText,
      performedAt: m.latest.performedAt,
      prior: m.prior
        ? { valueText: m.prior.valueText ?? (m.prior.valueNumeric != null ? String(m.prior.valueNumeric).replace('.', ',') : null), performedAt: m.prior.performedAt }
        : null,
      deltaPct: m.deltaPct,
      trend: m.trend,
      examId: m.latest.examId ?? null,
      historical: !!m.historical,
    })));
  } catch { /* best-effort */ }
  const byPriority: Record<Priority, number> = { normal: 0, leve: 0, moderada: 0, importante: 0 };
  for (const m of markers) byPriority[m.priority]++;
  const total = markers.length;
  const score = total ? Math.round((byPriority.normal / total) * 100) : null;

  const abnormal = markers.filter((m) => m.priority !== 'normal');
  const sortByPriorityThenDelta = (a: MarkerState, b: MarkerState) =>
    PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority] || Math.abs(b.deltaPct ?? 0) - Math.abs(a.deltaPct ?? 0);

  // Disponibilidade (empty states honestos) — o cliente NUNCA mais infere estado a partir de null.
  const availability: FeatureAvailability = {
    healthScore: score != null
      ? { status: 'ready', missing: [] }
      : { status: 'no_data', missing: ['firstExam'] },
    biologicalAge: biologicalAge
      ? { status: 'ready', missing: [] }
      : bioNoDob
        ? { status: 'missing_profile', missing: ['dateOfBirth'] }
        : bioMinor
          ? { status: 'insufficient_data', missing: ['maiorDeIdade'] }
          : total === 0
            ? { status: 'no_data', missing: ['firstExam'] }
            : { status: 'insufficient_data', missing: bioPhenoMissing.length > 0 ? bioPhenoMissing : ['marcadoresDeIdade'] },
    cardiometabolic: cardiometabolicRisk
      ? { status: 'ready', missing: [] }
      : cardioPresentKeys.length > 0
        ? { status: 'insufficient_data', missing: CARDIO_INPUT_KEYS.filter((k) => !cardioPresentKeys.includes(k)) }
        : { status: 'no_data', missing: ['firstExam', 'weight', 'bloodPressure'] },
  };

  // ── PLACAR HONESTO (frente SCORE, 03/12/26) ───────────────────────────────────────────
  // `score` acima NÃO muda (conquistas, comemorações e o histórico de quem já usa dependem dele).
  // Entram o RÓTULO com trava (nunca "Em ótima forma" com valor urgente/importante em aberto) e as
  // 4 áreas. Urgência = analysis/urgency.ts sobre o MESMO conjunto que gerou a nota. Falha nas
  // leituras → pillars = [] (o front não desenha); o resumo em si nunca cai por causa disso.
  const urgencyLevels = markers.map((m) => getUrgency([{ nameCanonical: m.nameCanonical, valueNumeric: m.latest.valueNumeric, refLow: m.refLow, refHigh: m.refHigh }]));
  const scoreMood: HealthScoreMood = healthScoreMood(score, {
    importante: byPriority.importante,
    moderada: byPriority.moderada,
    leve: byPriority.leve,
    urgent: urgencyLevels.filter((l) => l === 'CRITICO' || l === 'ATENCAO').length,
    critical: urgencyLevels.filter((l) => l === 'CRITICO').length,
  });
  let pillars: HealthPillar[] = [];
  try {
    const extra = await loadPillarsExtra(patientId);
    const latestExamAt = markers.reduce<Date | null>(
      (acc, m) => (m.latest.performedAt && (!acc || m.latest.performedAt > acc) ? m.latest.performedAt : acc), null);
    pillars = computePillars({
      exams: { score, latestAt: latestExamAt },
      heart: { markers: cardioMarkerInputs(markers, clinicalIndices), bloodPressure: extra.heart?.bloodPressure },
      body: extra.body,
      routine: extra.routine,
    });
  } catch { pillars = []; }

  return {
    patientId,
    generatedAt: new Date(),
    markers: total,
    score,
    abnormalAnalytes: abnormal.map((m) => m.nameCanonical),
    staleWarning: staleCount > 0 && total > 0
      ? `${staleCount} ${staleCount > 1 ? 'marcadores não foram medidos' : 'marcador não foi medido'} há mais de 12 meses e não ${staleCount > 1 ? 'entram' : 'entra'} no score. Envie um exame recente pra uma leitura atualizada.`
      : null,
    byPriority,
    topAttention: abnormal.sort(sortByPriorityThenDelta).slice(0, 6),
    improving: markers.filter((m) => m.trend === 'melhorou').sort(sortByPriorityThenDelta).slice(0, 6),
    worsening: markers.filter((m) => m.trend === 'piorou').sort(sortByPriorityThenDelta).slice(0, 6),
    stale: markers.filter((m) => m.latest.stale).slice(0, 12),
    normalized: markers.filter((m) => !m.isAbnormal && m.priorAbnormal).sort(sortByPriorityThenDelta).slice(0, 12),
    whatChanged: markers
      .filter((m) => m.deltaPct != null)
      .sort((a, b) => Math.abs(b.deltaPct ?? 0) - Math.abs(a.deltaPct ?? 0))
      .slice(0, 6)
      .map((m) => ({ nameCanonical: m.nameCanonical, name: m.name, deltaPct: m.deltaPct, trend: m.trend })),
    biologicalAge,
    biologicalAgeKdm,
    cardiometabolicRisk,
    availability,
    personalizedTargets: pTargets,
    clinicalIndices,
    clinicalActions,
    bodyRegions,
    // Camada 3 (consolidado): quebra por recência — corpo principal = marcadores do exame
    // mais recente; antigos viram tendência/contexto. Computado do MESMO conjunto `markers`
    // (com fallback includeStale) p/ o snapshot nunca se contradizer.
    recency: splitByRecency(markers),
    scoreMood,
    pillars,
  };
}

// ───────────────── formatação do snapshot p/ contexto da IA ─────────────────

/** Formata um marcador do snapshot numa linha compacta para o contexto da IA. */
export function fmtMarker(m: MarkerState): string {
  const v = m.latest.valueText ?? (m.latest.valueNumeric != null ? String(m.latest.valueNumeric).replace('.', ',') : '—');
  const hasRef = !!m.refText || (m.refLow != null && m.refHigh != null);
  const ref = m.refText ?? (m.refLow != null && m.refHigh != null ? `${m.refLow}-${m.refHigh}` : 's/ref');
  const age = m.latest.ageMonths == null ? 's/data' : m.latest.ageMonths < 1 ? 'recente' : `há ${Math.round(m.latest.ageMonths)}m`;
  const delta = m.deltaPct != null ? ` Δ${m.deltaPct > 0 ? '+' : ''}${Math.round(m.deltaPct)}%` : '';
  const stale = m.latest.stale ? ' [DESATUALIZADO]' : '';
  const conf = m.confidence === 'baixa' ? ' [confiança baixa]' : '';
  // Marca marcadores sem faixa de referência no laudo: a IA NÃO deve afirmar normal/alterado/
  // melhorou/piorou sem base — usar "depende do contexto clínico" (LDL/não-HDL) ou "referência
  // não informada pelo laboratório" (demais). Tendência, se houver histórico, é só numérica.
  const noRef = !hasRef ? ' [SEM REFERÊNCIA — não há faixa no laudo; NÃO afirmar normal/alterado/melhorou/piorou]' : '';
  return `${m.name}: ${v}${m.unit ? ' ' + m.unit : ''} (ref ${ref}, ${m.flag}, ${m.priority}${delta}, ${age})${stale}${conf}${noRef}`;
}

/** Direção numérica do último valor contra o anterior; sem número nos dois, usa a seta de apoio. */
function numArrow(m: MarkerState, fallback: string): string {
  const a = m.latest?.valueNumeric; const b = m.prior?.valueNumeric;
  if (a == null || b == null) return fallback;
  return a > b ? '↑' : a < b ? '↓' : '→';
}
const hasRefRange = (m: MarkerState): boolean => !!(m.refText || m.refLow != null || m.refHigh != null);

/** Seta de tendência p/ a linha do marcador atual (vs medição anterior).
 *  melhorou/piorou = relativa à FAIXA (clínica); aumentando/reduzindo = só numérica. */
function trendArrow(m: MarkerState): string | null {
  const priorVal = m.prior?.valueText ?? (m.prior?.valueNumeric != null ? String(m.prior.valueNumeric).replace('.', ',') : null);
  const when = m.prior?.performedAt
    ? ` em ${new Date(m.prior.performedAt).toLocaleDateString('pt-BR', { month: '2-digit', year: '2-digit' })}`
    : '';
  const vs = priorVal != null ? ` vs ${priorVal}${m.prior?.unit && m.unit && m.prior.unit !== m.unit ? ` ${m.prior.unit}` : ''}${when}` : '';
  switch (m.trend) {
    // A SETA é a direção do NÚMERO (subiu/caiu); a palavra é a leitura pela faixa. Antes a seta seguia a
    // palavra: B12 que SUBIU e saiu da faixa aparecia como "↓ piorou" (04/12/26).
    case 'melhorou': return `(${numArrow(m, '↑')} melhorou${vs})`;
    case 'piorou': return `(${numArrow(m, '↓')} piorou${vs})`;
    case 'estavel': return `(→ estável${vs})`;
    // "só numérico" só quando o laudo não tem faixa; com faixa, é leitura numérica de propósito
    // (marcador de reposição que subiu: não é piora).
    case 'aumentando': return `(↑ aumentou${vs}${hasRefRange(m) ? '' : ' — sem faixa, só numérico'})`;
    case 'reduzindo': return `(↓ reduziu${vs}${hasRefRange(m) ? '' : ' — sem faixa, só numérico'})`;
    default: return null; // 'primeiro' — sem histórico
  }
}

/**
 * Contexto ROTULADO por RECÊNCIA (Camada 3 — prioriza o exame MAIS RECENTE).
 * Layout: EXAME MAIS RECENTE / MARCADORES ATUAIS (≤6m + 6–12m com aviso ⚠️) /
 * TENDÊNCIAS (direção+% já calculadas) / CONTEXTO HISTÓRICO (>12m — só contexto).
 * O valor ATUAL de cada marcador é o da medição MAIS RECENTE; medições antigas aparecem
 * só como "vs anterior" na seta. A IA não infere nada: o dado já diz. (M2 + Camada 3)
 *
 * Fallback: snapshot sem `recency` (fixtures antigas) deriva os buckets de
 * topAttention/improving/worsening/normalized (!stale) + stale (histórico).
 */
export function formatSnapshotContext(s: CurrentHealthSummary): string {
  const fmtBR = (d: Date | null) => (d ? new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : 'data não informada');

  // Buckets: do roll-up `recency` quando existe; senão fallback conservador.
  let current: MarkerState[], aging: MarkerState[], historical: MarkerState[], latestExamAt: Date | null;
  if (s.recency) {
    current = s.recency.current;
    aging = s.recency.aging;
    historical = s.recency.historical;
    latestExamAt = s.recency.latestExamAt;
  } else {
    const seen = new Set<string>();
    const dedup = (arr: MarkerState[]) => arr.filter((m) => {
      const k = m.nameCanonical || m.name;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    historical = s.stale ?? [];
    current = dedup([...(s.topAttention ?? []), ...(s.improving ?? []), ...(s.worsening ?? []), ...(s.normalized ?? [])]).filter((m) => !m.latest.stale);
    aging = [];
    latestExamAt = [...current, ...historical].reduce<Date | null>((acc, m) => {
      const d = m.latest.performedAt;
      return d && (!acc || d > acc) ? d : acc;
    }, null);
  }

  // Corpo principal: marcadores do exame mais recente que dizem algo (alterados/borderline,
  // com histórico p/ tendência, ou envelhecendo 6–12m). Normais sem histórico ficam fora
  // (só contagem) — prompt finito mesmo em painel completo.
  const relevant = (m: MarkerState) => m.priority !== 'normal' || m.deltaPct != null || m.trend !== 'primeiro' || aging.includes(m);
  const main = [...current, ...aging].filter(relevant);
  const skipped = current.length + aging.length - main.length;
  const mainLines = main.slice(0, 30).map((m) => {
    const arrow = trendArrow(m);
    const warn = aging.includes(m)
      ? ` ⚠️ última medição há ${m.latest.monthsSinceLast ?? Math.round(m.latest.ageMonths ?? 0)} meses — valor pode ter mudado`
      : '';
    return `  - ${fmtMarker(m)}${arrow ? ` ${arrow}` : ''}${warn}`;
  });

  const tend = s.whatChanged.map((w) => `${w.name}: ${w.trend}${w.deltaPct != null ? ` (${w.deltaPct > 0 ? '+' : ''}${Math.round(w.deltaPct)}%)` : ''}`);
  const fmtVal = (m: MarkerState) => {
    const v = m.latest.valueText ?? (m.latest.valueNumeric != null ? String(m.latest.valueNumeric).replace('.', ',') : '—');
    return `${m.name}: ${v}${m.unit ? ' ' + m.unit : ''}`;
  };
  const hist = historical.slice(0, 15).map((m) => {
    const ha = m.latest.monthsSinceLast ?? (m.latest.ageMonths != null ? Math.round(m.latest.ageMonths) : null);
    return `  - ${fmtVal(m)} (há ${ha ?? '?'}m — contexto apenas)`;
  });

  return [
    `EXAME MAIS RECENTE: ${fmtBR(latestExamAt)}`,
    ``,
    `MARCADORES ATUAIS (ESTADO ATUAL — do exame mais recente; verdade presente; BASEIE o resumo aqui):`,
    mainLines.length ? mainLines.join('\n') : '  (tudo dentro da faixa de referência no exame mais recente)',
    skipped > 0 ? `  (+${skipped} marcador(es) normal(is) e sem histórico no exame mais recente)` : '',
    ``,
    `TENDÊNCIAS (direção + variação % JÁ calculadas — use só pra direção, não repita os valores):`,
    tend.length ? tend.map((x) => `  - ${x}`).join('\n') : '  (sem histórico comparável — 1º exame de cada marcador)',
    ``,
    `MELHORAS: ${s.improving.length ? s.improving.map((m) => m.name).join(', ') : 'nenhuma registrada'}`,
    `PIORAS: ${s.worsening.length ? s.worsening.map((m) => m.name).join(', ') : 'nenhuma registrada'}`,
    hist.length ? `\nCONTEXTO HISTÓRICO (medidos há mais de 1 ano — NÃO é estado atual; tendência/contexto apenas, NÃO entram no corpo principal):\n` + hist.join('\n') + (historical.length > 15 ? `\n  (+${historical.length - 15} mais)` : '') : '',
  ].filter(Boolean).join('\n');
}
