/**
 * Preparar consulta (frente VISIT, 03/12/26) — o resumo da véspera da consulta, SEM IA e sem crédito.
 *
 * Tudo aqui é DETERMINÍSTICO: lê o que o app já calculou (resumo de saúde da Home, medições,
 * remédios, plano de coleta) e só ORGANIZA. Regras de saúde valem para o texto da tela e para o
 * texto copiado (visão do médico §3):
 *   • o app descreve, não diagnostica — nenhum verbo de causa, nenhuma conduta, nenhuma dose sugerida;
 *   • linguagem de coexistência temporal ("no mesmo período…"), nunca causalidade;
 *   • todo dado diz de quando é (data em cada linha);
 *   • peso em tom neutro ("subiu/caiu X kg" — subir não é alerta, cair não é sucesso);
 *   • alergia não informada NUNCA vira "sem alergia" → "não informadas — confirme";
 *   • seção sem dado simplesmente não existe (nada de "parcial").
 *
 * `loadPrepareConsult` compõe no cliente as APIs que já existem (nenhum endpoint novo); cada
 * fonte falha sozinha (offline/500 → a seção correspondente fica vazia, o resto aparece).
 */
import { API_URL, token } from '../config';
import { CROSSINGS_NOTICE } from './crossings';
import { fmtNum, fmtVal, unitSuffix } from './format';
import { parseAllergy } from '../components/doctors/ficha/fichaModel';

// ───────────────────────── textos fixos (fonte única para a tela e para o teste) ─────────────────────────

/** Aviso fixo da seção de corpo (visão do médico §3, aviso 1). */
export const PREPARE_NOTICE = CROSSINGS_NOTICE;
/** Rodapé fixo: origem (sem IA) + limite. */
export const PREPARE_FOOTER = 'Organizado a partir dos dados que você enviou · não substitui a avaliação médica';
/** Ausência de informação ≠ ausência de alergia. */
export const ALLERGY_UNREPORTED = 'Alergias não informadas — confirme';
export const PAGE_TITLE = 'Preparar consulta';
export const HEADLINE = 'Resumo para levar à consulta';
export const COPY_CTA = 'Copiar resumo';
export const DOCTOR_PAGE_CTA = 'Abrir página para o médico';
export const SHARE_CTA = 'Compartilhar com médico';
export const EMPTY_TITLE = 'Ainda não há dados para resumir';
export const EMPTY_BODY = 'Envie um exame ou registre uma medida: o resumo da consulta é montado a partir do que você já enviou, sem usar IA.';
export const EMPTY_CTA = 'Enviar exame';

export const SECTION = {
  reason: 'Por que você vai?',
  exams: 'O que mudou nos seus exames',
  body: 'Peso, pressão e hábitos no mesmo período',
  meds: 'Remédios e alergias',
  questions: 'Perguntas para levar',
  collections: 'Exames para coletar',
} as const;

// ───────────────────────── motivo da consulta ─────────────────────────

export type VisitReason = 'checkup' | 'retorno' | 'alterado' | 'emagrecimento' | 'outro';

export const VISIT_REASONS: ReadonlyArray<{ key: VisitReason; label: string; subtitle: string }> = [
  { key: 'checkup', label: 'Check-up de rotina', subtitle: 'Visão geral e prevenção' },
  { key: 'alterado', label: 'Resultado alterado', subtitle: 'Foco nos fora da faixa' },
  { key: 'emagrecimento', label: 'Emagrecimento / Caneta', subtitle: 'GLP-1, peso e metabolismo' },
  { key: 'retorno', label: 'Retorno médico', subtitle: 'Comparativo e evolução' },
  { key: 'outro', label: 'Outro', subtitle: 'Resumo completo' },
];

export function isVisitReason(v: unknown): v is VisitReason {
  return typeof v === 'string' && VISIT_REASONS.some((r) => r.key === v);
}

export function reasonLabel(reason: VisitReason | null | undefined): string {
  return VISIT_REASONS.find((r) => r.key === reason)?.label ?? '';
}

// ───────────────────────── datas e números ─────────────────────────

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Data ISO → "dd/mm/aaaa" no fuso do aparelho. Só-data ("2026-11-13") vira meio-dia local (não pula de dia). */
export function fmtDay(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00` : iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/** Chave do DIA local (para "uma medida por dia"). */
const dayKey = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};

const timeOf = (iso: string | null | undefined): number => {
  if (!iso) return NaN;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : NaN;
};

const validDate = (iso: unknown): iso is string => typeof iso === 'string' && Number.isFinite(timeOf(iso));

const kg = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });

/** Minutos → "6h40" (arredondado em 5 min: média de sono não merece minuto exato). */
export function fmtHours(min: number): string {
  const r = Math.round(min / 5) * 5;
  return `${Math.floor(r / 60)}h${pad2(r % 60)}`;
}

// ───────────────────────── exames: o que mudou ─────────────────────────

/** Um marcador com o último valor, o anterior e as duas datas (recorte de `worsening`/`improving`/`attention`). */
export interface MarkerChange {
  /** Chave de dedup (canônico em caixa alta). */
  key: string;
  name: string;
  /** Último valor pronto para ler ("148 mg/dL"); null quando não há valor. */
  value: string | null;
  priorValue: string | null;
  deltaPct: number | null;
  performedAt: string | null;
  priorAt: string | null;
  priority: string | null;
  examId: string | null;
  /** true quando o laboratório mudou a unidade entre as duas coletas (ex.: pg/mL → nmol/L). */
  unitChanged?: boolean;
  /** Selo educativo curto quando há contexto importante (ex.: "Unidade mudou", "Verificar reposição"). */
  contextBadge?: string;
}

type MarkerLike = {
  nameCanonical?: string | null; name?: string | null; unit?: string | null; deltaPct?: number | null; priority?: string | null;
  latest?: { valueNumeric?: number | null; valueText?: string | null; performedAt?: string | null; examId?: string | null; unit?: string | null } | null;
  prior?: { valueNumeric?: number | null; valueText?: string | null; performedAt?: string | null; unit?: string | null } | null;
  // formato reduzido de `health.attention` (dashboard-summary)
  valueText?: string | null; valueNumeric?: number | null; performedAt?: string | null; examId?: string | null;
};

/** Extrai a unidade embutida num valueText ("0,8513 nmol/L" → "nmol/L"), se houver. */
const EMBEDDED_UNIT_RE = /[0-9]\s+([a-zA-Zµμ%][a-zA-Z0-9/³²µμ.%^*-]{0,18})$/;
export function extractEmbeddedUnit(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = EMBEDDED_UNIT_RE.exec(text.trim());
  return m ? m[1] : null;
}

const normUnit = (u: string | null | undefined): string =>
  (u ?? '').trim().toLowerCase().replace(/μ/g, 'µ').replace(/\s+/g, '');

const valueOf = (v: { valueText?: string | null; valueNumeric?: number | null } | null | undefined, unit: string | null): { text: string | null; unit: string | null } => {
  if (!v) return { text: null, unit: null };
  const text = fmtVal(v);
  if (text === '—') return { text: null, unit: null };
  // Se o texto já carrega UMA unidade (ex.: "0,8513 nmol/L"), nunca grudar outra unidade diferente
  // no fim (corrigia "0,8513 nmol/L pg/mL" quando dois laboratórios usavam unidades distintas).
  const embedded = extractEmbeddedUnit(text) ?? extractEmbeddedUnit(v.valueText);
  if (embedded) return { text, unit: embedded };
  const suffix = unitSuffix({ valueText: v.valueText, unit });
  return { text: suffix ? `${text} ${suffix}` : text, unit: suffix || unit || null };
};

/** Suplementos clássicos cuja subida acima da referência costuma ser reposição, não "piora" em vermelho. */
const SUPPLEMENT_RISE_RE = /\b(VITAMINA\s*B12|B12|COBALAMINA|ACIDO\s*FOLICO|FOLATO|VITAMINA\s*D|25\s*OH\s*D)\b/;

function isLikelySupplementRise(m: MarkerChange, latestNum: number | null, priorNum: number | null): boolean {
  if (!SUPPLEMENT_RISE_RE.test(m.key)) return false;
  if (m.priority === 'importante') return false; // faixa tóxica/crítica segue como alerta real
  if (m.deltaPct != null && m.deltaPct > 0) return true;
  return latestNum != null && priorNum != null && latestNum > priorNum;
}

/** Chave de dedup: canônico (ou nome) sem acento, em caixa alta, separadores viram espaço — "COLESTEROL_LDL" = "Colesterol LDL". */
export const markerKey = (canonical: string | null | undefined, name: string): string =>
  (canonical && canonical.trim() ? canonical : name).normalize('NFD').replace(/\p{Diacritic}/gu, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

/** Valida o shape cru: sem nome ou sem valor não entra (payload antigo/corrompido nunca vaza pro render). */
export function parseMarkers(raw: unknown): MarkerChange[] {
  if (!Array.isArray(raw)) return [];
  const out: MarkerChange[] = [];
  for (const r of raw) {
    const m = r as MarkerLike | null;
    if (!m || typeof m !== 'object') continue;
    const name = typeof m.name === 'string' ? m.name.trim() : '';
    if (!name) continue;
    const unit = typeof m.unit === 'string' ? m.unit : null;
    const latest = m.latest ?? (m.valueText != null || m.valueNumeric != null ? { valueText: m.valueText, valueNumeric: m.valueNumeric, performedAt: m.performedAt, examId: m.examId, unit } : null);
    const cur = valueOf(latest, latest?.unit ?? unit);
    if (!cur.text) continue;
    const prev = m.prior ? valueOf(m.prior, m.prior.unit ?? unit) : { text: null, unit: null };
    const unitChanged = !!(cur.unit && prev.unit && normUnit(cur.unit) !== normUnit(prev.unit));
    const item: MarkerChange = {
      key: markerKey(m.nameCanonical, name),
      name,
      value: cur.text,
      priorValue: prev.text,
      deltaPct: !unitChanged && typeof m.deltaPct === 'number' && Number.isFinite(m.deltaPct) ? m.deltaPct : null,
      performedAt: validDate(latest?.performedAt) ? latest?.performedAt ?? null : null,
      priorAt: validDate(m.prior?.performedAt) ? m.prior?.performedAt ?? null : null,
      priority: typeof m.priority === 'string' ? m.priority : null,
      examId: typeof latest?.examId === 'string' ? latest.examId : null,
      ...(unitChanged ? { unitChanged: true, contextBadge: 'Unidade mudou' } : {}),
    };
    const latestNum = typeof latest?.valueNumeric === 'number' ? latest.valueNumeric : null;
    const priorNum = typeof m.prior?.valueNumeric === 'number' ? m.prior.valueNumeric : null;
    if (!item.contextBadge && isLikelySupplementRise(item, latestNum, priorNum)) {
      item.contextBadge = 'Verificar reposição';
    }
    out.push(item);
  }
  return out;
}

/**
 * Tira de cada grupo o marcador que já apareceu num grupo de cima (a Home faz o mesmo: piorou vence melhorou).
 * Também protege contra falsos "Pioraram" em vermelho: mudança de unidade entre laboratórios (ex.: pg/mL vs nmol/L)
 * e subida de vitamina/suplemento (ex.: B12 401 → 1.077) descem para "Pedem atenção" com selo de contexto.
 */
export function dedupeMarkers(worsened: MarkerChange[], improved: MarkerChange[], attention: MarkerChange[]) {
  const realWorsened: MarkerChange[] = [];
  const demotedToAttention: MarkerChange[] = [];
  for (const m of worsened) {
    if (m.unitChanged || m.contextBadge === 'Verificar reposição') demotedToAttention.push(m);
    else realWorsened.push(m);
  }
  const seen = new Set<string>();
  const keep = (list: MarkerChange[]) => list.filter((m) => { if (seen.has(m.key)) return false; seen.add(m.key); return true; });
  return {
    worsened: keep(realWorsened),
    improved: keep(improved),
    attention: keep([...demotedToAttention, ...attention]),
  };
}

/** Resumo dinâmico do cabeçalho do dossiê conforme o objetivo escolhido. PURA. */
export function dossierBanner(d: PrepareData, reason: VisitReason | null): { title: string; subtitle: string; pills: string[] } | null {
  if (!reason) return null;
  const pills: string[] = [];
  const glpMed = d.meds.find((m) => /tirzepatid|mounjaro|semaglutid|ozempic|wegovy|retatrutid/i.test(m.name));
  if (reason === 'emagrecimento') {
    if (d.weight?.change) pills.push(`Peso ${weightPhrase(d.weight.change)}`);
    else if (d.weight) pills.push(`Peso ${kg(d.weight.latestKg)} kg`);
    if (glpMed) pills.push([glpMed.name, glpMed.dosage].filter(Boolean).join(' '));
    const met = [...d.worsened, ...d.attention, ...d.improved].find((m) => /HOMA|GLIC|HB.?A1C|TRIGLIC|INSULIN|LDL/i.test(m.key));
    if (met?.value) pills.push(`${met.name}: ${met.value}`);
    return {
      title: 'Dossiê Metabólico & Caneta',
      subtitle: 'Foco em peso, glicemia, lipídios e acompanhamento do tratamento.',
      pills,
    };
  }
  if (reason === 'alterado') {
    if (d.worsened.length) pills.push(`${d.worsened.length} ${d.worsened.length === 1 ? 'piorou' : 'pioraram'}`);
    if (d.attention.length) pills.push(`${d.attention.length} em atenção`);
    if (d.questions.length) pills.push(`${Math.min(3, d.questions.length)} perguntas prontas`);
    return {
      title: 'Dossiê de Valores Alterados',
      subtitle: 'Destaca primeiro o que saiu da faixa para revisar na consulta.',
      pills,
    };
  }
  if (reason === 'retorno') {
    if (d.improved.length) pills.push(`${d.improved.length} ${d.improved.length === 1 ? 'melhorou' : 'melhoraram'}`);
    if (d.worsened.length) pills.push(`${d.worsened.length} ${d.worsened.length === 1 ? 'piorou' : 'pioraram'}`);
    if (d.meds.length) pills.push(`${d.meds.length} ${d.meds.length === 1 ? 'remédio ativo' : 'remédios ativos'}`);
    return {
      title: 'Dossiê de Retorno',
      subtitle: 'Mostra o que mudou desde o exame anterior e os remédios em uso.',
      pills,
    };
  }
  if (reason === 'checkup') {
    if (d.lastExamAt) pills.push(`Último exame: ${fmtDay(d.lastExamAt)}`);
    if (d.bp) pills.push(`PA ${d.bp.systolic}/${d.bp.diastolic}`);
    if (d.collections.length) pills.push(`${d.collections.length} para coletar`);
    return {
      title: 'Dossiê de Check-up',
      subtitle: 'Panorama geral de prevenção, exames, sinais e perguntas.',
      pills,
    };
  }
  return null;
}

/** "148 mg/dL em 13/11/2026 (antes 121 mg/dL em 05/08/2026)" — sempre com data. */
export function markerFact(m: MarkerChange): string {
  const when = m.performedAt ? ` em ${fmtDay(m.performedAt)}` : '';
  const before = m.priorValue ? ` (antes ${m.priorValue}${m.priorAt ? ` em ${fmtDay(m.priorAt)}` : ''})` : '';
  return `${m.value}${when}${before}`;
}

// ───────────────────────── corpo: peso, pressão, hábitos ─────────────────────────

export interface MeasurementRow {
  id?: string;
  type: string;
  value: number;
  valueSecondary?: number | null;
  unit?: string | null;
  measuredAt: string;
}

const rowsOf = (raw: unknown, type: string): MeasurementRow[] => {
  if (!Array.isArray(raw)) return [];
  const out: MeasurementRow[] = [];
  for (const r of raw) {
    const m = r as Partial<MeasurementRow> | null;
    if (!m || typeof m !== 'object' || m.type !== type) continue;
    if (typeof m.value !== 'number' || !Number.isFinite(m.value) || m.value <= 0) continue;
    if (!validDate(m.measuredAt)) continue;
    out.push({ id: m.id, type, value: m.value, valueSecondary: m.valueSecondary ?? null, unit: m.unit ?? null, measuredAt: m.measuredAt });
  }
  return out.sort((a, b) => timeOf(b.measuredAt) - timeOf(a.measuredAt)); // mais recente primeiro
};

export interface WeightChange {
  direction: 'up' | 'down';
  diffKg: number;
  fromKg: number;
  fromAt: string;
  toKg: number;
  toAt: string;
}

export interface WeightSummary {
  latestKg: number;
  latestAt: string;
  /** Variação desde o último exame (ou, sem exame, desde a medida anterior de outro dia). null = sem variação/sem base. */
  change: WeightChange | null;
}

/** Peso atual + variação. Base = última medida do dia do último exame (ou antes dele); sem exame, a medida anterior. */
export function weightSummary(raw: unknown, lastExamAt: string | null | undefined): WeightSummary | null {
  const ws = rowsOf(raw, 'WEIGHT');
  if (!ws.length) return null;
  const to = ws[0];
  const summary: WeightSummary = { latestKg: to.value, latestAt: to.measuredAt, change: null };
  const examTime = timeOf(lastExamAt);
  let base: MeasurementRow | undefined;
  if (Number.isFinite(examTime)) {
    const examDayEnd = new Date(examTime);
    examDayEnd.setHours(23, 59, 59, 999);
    base = ws.find((r) => r !== to && dayKey(r.measuredAt) !== dayKey(to.measuredAt) && timeOf(r.measuredAt) <= examDayEnd.getTime());
  }
  if (!base) base = ws.find((r) => r !== to && dayKey(r.measuredAt) !== dayKey(to.measuredAt));
  if (!base) return summary;
  const diffKg = Math.round(Math.abs(to.value - base.value) * 100) / 100;
  if (diffKg === 0) return summary;
  summary.change = { direction: to.value > base.value ? 'up' : 'down', diffKg, fromKg: base.value, fromAt: base.measuredAt, toKg: to.value, toAt: to.measuredAt };
  return summary;
}

/** Tom neutro: "subiu 1,2 kg" / "caiu 0,8 kg". */
export function weightPhrase(c: WeightChange): string {
  return `${c.direction === 'up' ? 'subiu' : 'caiu'} ${kg(c.diffKg)} kg`;
}

export const BP_WINDOW = 7;
export const BP_MIN = 3;

export interface BpSummary { systolic: number; diastolic: number; count: number; lastAt: string }

/** Média das últimas medidas de pressão em casa (janela de 7, mínimo de 3 — 1 ou 2 medidas não são média). */
export function bpSummary(raw: unknown): BpSummary | null {
  const list = rowsOf(raw, 'BLOOD_PRESSURE').filter((r) => typeof r.valueSecondary === 'number' && r.valueSecondary > 0).slice(0, BP_WINDOW);
  if (list.length < BP_MIN) return null;
  const avg = (fn: (r: MeasurementRow) => number) => Math.round(list.reduce((t, r) => t + fn(r), 0) / list.length);
  return { systolic: avg((r) => r.value), diastolic: avg((r) => r.valueSecondary as number), count: list.length, lastAt: list[0].measuredAt };
}

export const HABIT_WINDOW = 7;
export const HABIT_MIN_DAYS = 3;

export interface HabitAverage { kind: 'steps' | 'sleep'; avg: number; days: number; lastAt: string }

/** Média diária dos últimos dias com registro (um valor por dia; mínimo de 3 dias). */
export function habitAverage(raw: unknown, kind: 'steps' | 'sleep'): HabitAverage | null {
  const list = rowsOf(raw, kind === 'steps' ? 'STEPS' : 'SLEEP_MINUTES');
  const byDay = new Map<string, MeasurementRow>();
  for (const r of list) {
    const k = dayKey(r.measuredAt);
    if (!byDay.has(k)) byDay.set(k, r); // mais recente primeiro → fica o último do dia
  }
  const days = [...byDay.values()].slice(0, HABIT_WINDOW);
  if (days.length < HABIT_MIN_DAYS) return null;
  return { kind, avg: days.reduce((t, r) => t + r.value, 0) / days.length, days: days.length, lastAt: days[0].measuredAt };
}

export function habitLabel(h: HabitAverage): string {
  return h.kind === 'steps' ? 'Passos' : 'Sono';
}

/** "média de 6.420 por dia" · "média de 6h40 por noite". */
export function habitPhrase(h: HabitAverage): string {
  return h.kind === 'steps' ? `média de ${fmtNum(Math.round(h.avg), 0)} por dia` : `média de ${fmtHours(h.avg)} por noite`;
}

// ───────────────────────── remédios e alergias ─────────────────────────

export interface ActiveMed { id: string; name: string; dosage: string | null; frequency: string | null; startedAt: string | null }

/** Remédios de uso atual (nome, dose COMO CADASTRADA, desde quando) — só reproduz o que a pessoa informou. */
export function parseMeds(raw: unknown): ActiveMed[] {
  if (!Array.isArray(raw)) return [];
  const out: ActiveMed[] = [];
  for (const r of raw) {
    const m = r as Partial<ActiveMed> & { active?: boolean } | null;
    if (!m || typeof m !== 'object') continue;
    if (m.active === false) continue;
    const name = typeof m.name === 'string' ? m.name.trim() : '';
    if (!name) continue;
    out.push({
      id: typeof m.id === 'string' ? m.id : name,
      name,
      dosage: typeof m.dosage === 'string' && m.dosage.trim() ? m.dosage.trim() : null,
      frequency: typeof m.frequency === 'string' && m.frequency.trim() ? m.frequency.trim() : null,
      startedAt: validDate(m.startedAt) ? m.startedAt : null,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

/** "Alergias: Dipirona" ou a frase de não informado — nunca "sem alergia". */
export function allergyLine(raw: string | null | undefined): string {
  const a = parseAllergy(raw);
  return a.has ? `Alergias: ${a.text}` : ALLERGY_UNREPORTED;
}

// ───────────────────────── perguntas para levar ─────────────────────────

export type QuestionTimeframe = 'agora' | 'semanas' | 'rotina';

export interface SuggestedQuestion {
  key: string;
  domain: string;
  title: string;
  question: string;
  rationale: string;
  source: string;
  timeframe: QuestionTimeframe;
}

export const TIMEFRAME_LABEL: Record<QuestionTimeframe, string> = { agora: 'Conversar logo', semanas: 'Próximas semanas', rotina: 'Próxima consulta' };

const TF_RANK: Record<QuestionTimeframe, number> = { agora: 0, semanas: 1, rotina: 2 };

/** Valida o shape do motor determinístico (`clinicalActions`): sem pergunta não entra; timeframe desconhecido = 'rotina' (nunca "logo"). */
export function parseQuestions(raw: unknown): SuggestedQuestion[] {
  if (!Array.isArray(raw)) return [];
  const out: SuggestedQuestion[] = [];
  for (const r of raw) {
    const q = r as Record<string, unknown> | null;
    if (!q || typeof q !== 'object') continue;
    const question = typeof q.question === 'string' ? q.question.trim() : '';
    if (!question) continue;
    const domain = typeof q.domain === 'string' ? q.domain : '';
    const timeframe: QuestionTimeframe = q.timeframe === 'agora' || q.timeframe === 'semanas' || q.timeframe === 'rotina' ? q.timeframe : 'rotina';
    out.push({
      key: `${domain}|${question}`.toUpperCase(),
      domain,
      title: typeof q.title === 'string' ? q.title : domain,
      question,
      rationale: typeof q.rationale === 'string' ? q.rationale : '',
      source: typeof q.source === 'string' ? q.source : '',
      timeframe,
    });
  }
  return out;
}

/** Domínios que cada motivo põe primeiro DENTRO do mesmo prazo. Vazio = ordem do servidor. */
const REASON_DOMAINS: Record<VisitReason, readonly string[]> = {
  checkup: ['Coração & vasos', 'Glicemia & metabolismo', 'Tireoide', 'Sangue', 'Hormônios', 'Fígado', 'Rim'],
  retorno: [],
  alterado: [],
  emagrecimento: ['Glicemia & metabolismo', 'Coração & vasos', 'Tireoide', 'Fígado', 'Hormônios', 'Sangue', 'Rim'],
  outro: [],
};

/**
 * A escolha do motivo só REORDENA as perguntas que o app já sugere. "Conversar logo" (agora) continua
 * sempre em primeiro lugar — nenhum motivo enterra uma pergunta urgente.
 */
export function orderQuestions(list: SuggestedQuestion[], reason: VisitReason | null | undefined): SuggestedQuestion[] {
  const aff = reason ? REASON_DOMAINS[reason] : [];
  const rank = (q: SuggestedQuestion) => { const i = aff.indexOf(q.domain); return i < 0 ? aff.length : i; };
  return list
    .map((q, i) => ({ q, i }))
    .sort((a, b) => {
      const t = TF_RANK[a.q.timeframe] - TF_RANK[b.q.timeframe];
      if (t !== 0) return t;
      if (aff.length) {
        const d = rank(a.q) - rank(b.q);
        if (d !== 0) return d;
      }
      return a.i - b.i; // empate: ordem do servidor
    })
    .map((x) => x.q);
}

export const QUESTIONS_MAX = 3;

export function pickQuestions(list: SuggestedQuestion[], reason: VisitReason | null | undefined, max = QUESTIONS_MAX): SuggestedQuestion[] {
  return orderQuestions(list, reason).slice(0, Math.max(0, max));
}

// ───────────────────────── exames para coletar ─────────────────────────

export interface CollectionItem { id: string; analyteName: string; instruction: string | null; dueAt: string }

/** Só itens PENDENTES do paciente selecionado, do prazo mais próximo ao mais longe. */
export function parseCollections(raw: unknown, patientId: string | null): CollectionItem[] {
  const items = (raw as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return [];
  const out: CollectionItem[] = [];
  for (const r of items) {
    const it = r as Record<string, unknown> | null;
    if (!it || typeof it !== 'object') continue;
    if (it.status !== 'pending') continue;
    if (patientId && it.patientId !== patientId) continue;
    const name = typeof it.analyteName === 'string' ? it.analyteName.trim() : '';
    if (!name || !validDate(it.dueAt)) continue;
    out.push({
      id: typeof it.id === 'string' ? it.id : `${name}|${it.dueAt}`,
      analyteName: name,
      instruction: typeof it.instruction === 'string' && it.instruction.trim() ? it.instruction.trim() : null,
      dueAt: it.dueAt,
    });
  }
  return out.sort((a, b) => timeOf(a.dueAt) - timeOf(b.dueAt));
}

// ───────────────────────── o resumo montado ─────────────────────────

export interface PrepareData {
  patientName: string | null;
  lastExamAt: string | null;
  /** Último exame lido (para "Abrir página para o médico"). */
  lastExam: { id: string; title: string; performedAt: string | null } | null;
  worsened: MarkerChange[];
  improved: MarkerChange[];
  /** O que pede atenção no último exame (prioridade moderada/importante), sem repetir os de cima. */
  attention: MarkerChange[];
  weight: WeightSummary | null;
  bp: BpSummary | null;
  steps: HabitAverage | null;
  sleep: HabitAverage | null;
  meds: ActiveMed[];
  allergies: { has: boolean; text: string };
  questions: SuggestedQuestion[];
  collections: CollectionItem[];
}

export function emptyPrepareData(): PrepareData {
  return {
    patientName: null, lastExamAt: null, lastExam: null,
    worsened: [], improved: [], attention: [],
    weight: null, bp: null, steps: null, sleep: null,
    meds: [], allergies: { has: false, text: '' },
    questions: [], collections: [],
  };
}

export function hasExamChanges(d: PrepareData): boolean {
  return d.worsened.length > 0 || d.improved.length > 0 || d.attention.length > 0;
}

export function hasBodyData(d: PrepareData): boolean {
  return !!(d.weight || d.bp || d.steps || d.sleep);
}

/** Alguma coisa para resumir? (Sem nada → a tela diz isso, em vez de mostrar seções vazias.) */
export function hasAnyData(d: PrepareData): boolean {
  return hasExamChanges(d) || hasBodyData(d) || !!d.lastExamAt || d.meds.length > 0 || d.allergies.has || d.questions.length > 0 || d.collections.length > 0;
}

/** Data do dado mais recente do resumo (último exame ou última medição). */
export function dataDate(d: PrepareData): string | null {
  const dates = [d.lastExamAt, d.weight?.latestAt, d.bp?.lastAt, d.steps?.lastAt, d.sleep?.lastAt]
    .map((x) => (validDate(x) ? timeOf(x) : NaN))
    .filter((t) => Number.isFinite(t));
  return dates.length ? new Date(Math.max(...dates)).toISOString() : null;
}

export function headline(d: PrepareData): string {
  const when = fmtDay(dataDate(d));
  return when ? `${HEADLINE} · dados de ${when}` : HEADLINE;
}

/** Verbo/conjunção de causa em afirmação (o aviso fixo "não provam causa" não casa — só formas afirmativas). */
const CAUSAL_RE = /\b(causou|causaram|causa(?:do|da|dos|das)|devido|por causa|porque|provocou|provocaram|resultou em|resultaram em|levou a|levaram a|prejudicou|prejudicaram|em razão de|graças a|em consequ[êe]ncia)\b/i;

/** Linhas do resumo de exames (compartilhadas pela tela e pelo texto). */
export function examLines(d: PrepareData): string[] {
  const L: string[] = [];
  if (d.worsened.length) { L.push('Pioraram:'); for (const m of d.worsened) L.push(`- ${m.name} — ${markerFact(m)}`); }
  if (d.improved.length) { L.push('Melhoraram:'); for (const m of d.improved) L.push(`- ${m.name} — ${markerFact(m)}`); }
  if (d.attention.length) { L.push('Pedem atenção no último exame:'); for (const m of d.attention) L.push(`- ${m.name} — ${markerFact(m)}`); }
  return L;
}

export function bodyLines(d: PrepareData): string[] {
  const L: string[] = [];
  if (d.weight) {
    const w = d.weight;
    L.push(w.change
      ? `- Peso: ${weightPhrase(w.change)} — ${kg(w.change.fromKg)} kg em ${fmtDay(w.change.fromAt)} → ${kg(w.change.toKg)} kg em ${fmtDay(w.change.toAt)}`
      : `- Peso: ${kg(w.latestKg)} kg em ${fmtDay(w.latestAt)}`);
  }
  if (d.bp) L.push(`- Pressão: média ${d.bp.systolic}/${d.bp.diastolic} mmHg das últimas ${d.bp.count} medidas (última em ${fmtDay(d.bp.lastAt)})`);
  if (d.steps) L.push(`- ${habitLabel(d.steps)}: ${habitPhrase(d.steps)}, em ${d.steps.days} dias registrados (até ${fmtDay(d.steps.lastAt)})`);
  if (d.sleep) L.push(`- ${habitLabel(d.sleep)}: ${habitPhrase(d.sleep)}, em ${d.sleep.days} noites registradas (até ${fmtDay(d.sleep.lastAt)})`);
  return L;
}

export function medLines(d: PrepareData): string[] {
  const L = d.meds.map((m) => `- ${m.name}${m.dosage ? ` — ${m.dosage}` : ''}${m.frequency ? ` — ${m.frequency}` : ''}${m.startedAt ? ` — desde ${fmtDay(m.startedAt)}` : ''}`);
  L.push(`- ${allergyLine(d.allergies.text || null)}`);
  return L;
}

export function collectionLines(list: CollectionItem[]): string[] {
  return list.map((c) => `- ${c.analyteName} — até ${fmtDay(c.dueAt)}${c.instruction ? ` · ${c.instruction}` : ''}`);
}

/**
 * Texto pronto para WhatsApp/impressão. Só fatos, cada um com a data; seção vazia não entra;
 * nenhum verbo de causa; peso em tom neutro. PURA — coberta por prepareConsult.test.ts.
 */
export function buildSummaryText(d: PrepareData, opts: { reason?: VisitReason | null; customQuestions?: string[] } = {}): string {
  const L: string[] = [headline(d)];
  if (d.patientName) L.push(`Paciente: ${d.patientName}`);
  if (opts.reason) L.push(`Motivo da consulta: ${reasonLabel(opts.reason)}`);

  const ex = examLines(d);
  if (ex.length) L.push('', `${SECTION.exams}${d.lastExamAt ? ` (último exame: ${fmtDay(d.lastExamAt)})` : ''}`, ...ex);

  const body = bodyLines(d);
  if (body.length) L.push('', SECTION.body, ...body, 'Mudanças no mesmo período não provam causa — alimentação, remédios, sono e genética também contam.');

  L.push('', SECTION.meds, ...medLines(d));

  const qs = pickQuestions(d.questions, opts.reason).map((q) => q.question);
  const extra = (opts.customQuestions ?? []).map((x) => x.trim()).filter(Boolean);
  const allQs = [...qs, ...extra];
  if (allQs.length) L.push('', SECTION.questions, ...allQs.map((q, i) => `${i + 1}. ${q}`));

  const col = collectionLines(d.collections);
  if (col.length) L.push('', SECTION.collections, ...col);

  L.push('', PREPARE_FOOTER);
  return L.join('\n');
}

/** O texto copiado é seguro? (trava de regressão: nenhum verbo de causa afirmativo, nenhum "parcial"). */
export function isSafeSummaryText(text: string): boolean {
  return !CAUSAL_RE.test(text) && !/\bparcial\b/i.test(text);
}

// ───────────────────────── carga (composição das APIs existentes) ─────────────────────────

export interface LoadOptions {
  patientId: string | null;
  fetchFn?: typeof fetch;
  apiUrl?: string;
  /** `null` explícito = sem sessão (não chama nada); ausente = o token do app. */
  token?: string | null;
}

/** URL de cada fonte (exportado para o teste conferir o contrato das APIs). */
export function prepareUrls(base: string, pid: string): Record<string, string> {
  const q = encodeURIComponent(pid);
  const meas = (type: string, n: number) => `${base}/measurements?patientId=${q}&type=${type}&_start=0&_end=${n}`;
  return {
    dashboard: `${base}/patients/${q}/dashboard-summary`,
    exams: `${base}/exams?patientId=${q}&status=EXTRACTED&_start=0&_end=5`,
    weights: meas('WEIGHT', 60),
    bp: meas('BLOOD_PRESSURE', 14),
    steps: meas('STEPS', 14),
    sleep: meas('SLEEP_MINUTES', 14),
    meds: `${base}/medications?patientId=${q}&active=true&_start=0&_end=50`,
    patient: `${base}/patients/${q}`,
    checklist: `${base}/collection-checklist`,
  };
}

/**
 * Monta o resumo do paciente selecionado. Todas as fontes em paralelo; cada uma falha sozinha
 * (offline/500/shape inesperado → a seção fica vazia, o resto aparece). Nunca lança.
 */
export async function loadPrepareConsult(opts: LoadOptions): Promise<PrepareData> {
  const data = emptyPrepareData();
  const pid = opts.patientId;
  const t = opts.token === undefined ? token() : opts.token;
  if (!pid || !t) return data;
  const f = opts.fetchFn ?? fetch;
  const urls = prepareUrls(opts.apiUrl ?? API_URL, pid);
  const headers = { Authorization: `Bearer ${t}` };
  const get = async (url: string): Promise<unknown> => {
    try {
      const r = await f(url, { headers });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    }
  };
  const [dashRaw, examsRaw, weightsRaw, bpRaw, stepsRaw, sleepRaw, medsRaw, patientRaw, checklistRaw] = await Promise.all([
    get(urls.dashboard), get(urls.exams), get(urls.weights), get(urls.bp), get(urls.steps), get(urls.sleep),
    get(urls.meds), get(urls.patient), get(urls.checklist),
  ]);

  const dash = (dashRaw && typeof dashRaw === 'object' && !Array.isArray(dashRaw) ? dashRaw : {}) as {
    exams?: { lastExamAt?: string | null }; health?: Record<string, unknown> | null; me?: { fullName?: string | null } | null;
  };
  const lastExamAt = dash.exams?.lastExamAt;
  if (validDate(lastExamAt)) data.lastExamAt = lastExamAt;
  const health = dash.health && typeof dash.health === 'object' ? dash.health : {};
  const groups = dedupeMarkers(parseMarkers(health.worsening), parseMarkers(health.improving), parseMarkers(health.attention));
  data.worsened = groups.worsened;
  data.improved = groups.improved;
  data.attention = groups.attention;
  data.questions = parseQuestions(health.clinicalActions);
  const name = dash.me?.fullName;
  data.patientName = typeof name === 'string' && name.trim() ? name.trim() : null;

  if (Array.isArray(examsRaw)) {
    const exam = examsRaw.find((e) => e && typeof e === 'object' && validDate((e as { performedAt?: unknown }).performedAt)) ?? examsRaw.find((e) => e && typeof e === 'object');
    if (exam && typeof exam === 'object') {
      const id = (exam as { id?: unknown }).id;
      if (typeof id === 'string' && id) {
        const title = (exam as { title?: unknown }).title;
        const performedAt = (exam as { performedAt?: unknown }).performedAt;
        data.lastExam = { id, title: typeof title === 'string' ? title : '', performedAt: validDate(performedAt) ? performedAt : null };
        if (!data.lastExamAt && validDate(performedAt)) data.lastExamAt = performedAt;
      }
    }
  }

  data.weight = weightSummary(weightsRaw, data.lastExamAt);
  data.bp = bpSummary(bpRaw);
  data.steps = habitAverage(stepsRaw, 'steps');
  data.sleep = habitAverage(sleepRaw, 'sleep');
  data.meds = parseMeds(medsRaw);
  const allergies = (patientRaw as { allergies?: unknown } | null)?.allergies;
  // O contrato do paciente continua { has, text } (o "negada" é releitura só da ficha do médico).
  const allergy = parseAllergy(typeof allergies === 'string' ? allergies : null);
  data.allergies = { has: allergy.has, text: allergy.text };
  data.collections = parseCollections(checklistRaw, pid);
  return data;
}
