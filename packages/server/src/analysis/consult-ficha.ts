/**
 * consult-ficha.ts — payload DETERMINÍSTICO da Ficha de Consulta pública ("Mostrar na consulta",
 * plano de evolução 03/12/26). Zero IA, zero custo: matemática e regra pura sobre dado já extraído.
 *
 * O que sai (e o que NUNCA sai): primeiro nome, idade, sexo, alergias, condições, remédios ativos,
 * valores fora da faixa por marcador (com data e anterior), TFGe e demais índices calculados
 * (clinical-indices.ts, com a data do insumo), pressão domiciliar, peso/IMC, o que piorou e o que
 * melhorou, lista dos exames (p/ abrir o laudo) e — só se o paciente marcou — as perguntas que
 * deixou para o médico. NADA de CPF, telefone, e-mail, endereço, foto, transcrição ou chat com IA.
 *
 * Reuso de camadas existentes: `buildMarkerState` (Layer 1 do health-state: dedup, tendência,
 * prioridade, classe temporal) e `computeClinicalIndices` (TFGe CKD-EPI 2021, não-HDL, HOMA-IR…).
 * A tela pública (web) reaproveita as regras puras de fichaModel.ts (eixos, "Copiar resumo").
 */
import { prisma } from '../prisma';
import { buildMarkerState, PRIORITY_RANK, type MarkerState } from './health-state';
import { computeClinicalIndices, CLINICAL_INDICES, type ClinicalIndexResult } from './clinical-indices';
import { isExcludedByIdentity } from '../utils/examIdentity';

// ───────────────────────── tipos do payload ─────────────────────────

export interface ConsultMarker {
  name: string;
  nameCanonical: string;
  value: number | null;
  valueText: string | null;
  unit: string | null;
  refLow: number | null;
  refHigh: number | null;
  refText: string | null;
  flag: string;
  priority: MarkerState['priority'];
  /** ISO da coleta do valor atual — todo valor de saúde diz de quando é. */
  at: string | null;
  examId: string | null;
  prev: { value: number | null; valueText: string | null; unit: string | null; at: string | null } | null;
  deltaPct: number | null;
  trend: MarkerState['trend'];
  /** 'piorou' | 'melhorou' | 'normalizou' só em `changed`; fora disso null. */
  direction?: 'piorou' | 'melhorou' | 'normalizou';
  /** Última medição > 12 meses: contexto histórico, não estado atual. */
  historical: boolean;
}

export interface ConsultChange { worse: ConsultMarker[]; better: ConsultMarker[] }

export interface ConsultIndex extends ClinicalIndexResult {
  /** Data do insumo mais recente do índice (ex.: creatinina da TFGe). */
  at: string | null;
}

export interface ConsultBpSummary { systolic: number; diastolic: number; n: number; above: number; lastAt: string | null; firstAt: string | null }
export interface ConsultWeight { kg: number; at: string | null; bmi: number | null; deltaKg: number | null; heightCm: number | null }
export interface ConsultQuestion { id: string; text: string; createdAt: string }
export interface ConsultExamRef { id: string; title: string; performedAt: string | null; sourceLab: string | null }

export interface ConsultFichaPayload {
  generatedAt: string;
  patient: { firstName: string; age: number | null; sex: 'male' | 'female' | null };
  allergies: string | null;
  conditions: string[];
  medications: { name: string; dosage: string | null; frequency: string | null; since: string | null }[];
  abnormal: ConsultMarker[];
  changed: ConsultChange;
  indices: ConsultIndex[];
  bp: ConsultBpSummary | null;
  weight: ConsultWeight | null;
  exams: ConsultExamRef[];
  questions: ConsultQuestion[];
}

// ───────────────────────── limites (payload mínimo, tela legível) ─────────────────────────

export const CONSULT_FICHA_LIMITS = { abnormal: 40, changed: 8, exams: 60, meds: 40, questions: 20, conditions: 12 } as const;
export const BP_WINDOW = 7;

// ───────────────────────── helpers puros ─────────────────────────

const iso = (d: Date | string | null | undefined): string | null => {
  if (!d) return null;
  const t = d instanceof Date ? d : new Date(d);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
};

export function calcAge(dob: Date | string | null | undefined, now: Date = new Date()): number | null {
  if (!dob) return null;
  const b = new Date(dob);
  if (Number.isNaN(b.getTime())) return null;
  let age = now.getFullYear() - b.getFullYear();
  const m = now.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age -= 1;
  return age >= 0 ? age : null;
}

/** Primeiro nome (sem sobrenome, sem título). "Maria" → "Maria"; vazio → "Paciente". */
export function firstNameOf(fullName: string | null | undefined): string {
  const first = String(fullName ?? '').trim().split(/\s+/)[0] ?? '';
  return first || 'Paciente';
}

/** Texto livre do perfil clínico → condições curtas (chips). Mesmo corte do front (parseConditions). */
export function splitConditions(profile: string | null | undefined, limit = CONSULT_FICHA_LIMITS.conditions): string[] {
  if (!profile) return [];
  const parts = String(profile).split(/[,;\n•]+|\s+e\s+(?=[a-záéíóúâêôãõç])/i)
    .map((s) => s.trim().replace(/\.$/, '').slice(0, 80))
    .filter((s) => s.length >= 2);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const k = p.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(p.charAt(0).toUpperCase() + p.slice(1));
    if (out.length >= limit) break;
  }
  return out;
}

/** Alergia: texto limpo ou null. Negativas ("não tenho", "nenhuma") → null (a tela mostra
 *  "não informadas — confirme"; nunca "sem alergia"). */
export function cleanAllergy(raw: string | null | undefined): string | null {
  const t = (raw || '').replace(/\s*[\r\n]+\s*/g, ', ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const bare = t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[.!]+$/, '').trim();
  if (/^(-|n\/a|nao|nega|nenhum[a]?( conhecida)?|sem alergias?( conhecidas?)?|nao (tenho|possuo|sei|conheco)( alergias?)?( nenhuma)?|desconhec[oe]|nao que eu saiba)$/.test(bare)) return null;
  return t.replace(/^(sim[,:;.\s-]*)/i, '').replace(/^(tenho\s+)?alergias?\s+(a|ao|à|aos|às|de)\s+/i, '').replace(/\s+/g, ' ').trim() || null;
}

export function toConsultMarker(m: MarkerState): ConsultMarker {
  const prev = m.prior && m.prior.valueNumeric != null
    ? { value: m.prior.valueNumeric, valueText: m.prior.valueText, unit: m.prior.unit, at: iso(m.prior.performedAt) }
    : null;
  return {
    name: m.name,
    nameCanonical: m.nameCanonical,
    value: m.latest.valueNumeric,
    valueText: m.latest.valueText,
    unit: m.unit,
    refLow: m.refLow,
    refHigh: m.refHigh,
    refText: m.refText,
    flag: m.flag,
    priority: m.priority,
    at: iso(m.latest.performedAt),
    examId: m.latest.examId ?? null,
    prev,
    deltaPct: prev ? m.deltaPct : null,
    trend: m.trend,
    historical: !!m.historical,
  };
}

/** Média das últimas 7 medidas domiciliares (mais recentes primeiro) + quantas ficaram ≥ 135/85 mmHg.
 *  Sem medida válida → null (nunca "normal"). */
export function bpSummaryOf(readings: { systolic: number; diastolic: number; at: Date | string | null }[]): ConsultBpSummary | null {
  const r = readings.filter((x) => x.systolic > 0 && x.diastolic > 0).slice(0, BP_WINDOW);
  if (!r.length) return null;
  const s = Math.round(r.reduce((t, x) => t + x.systolic, 0) / r.length);
  const d = Math.round(r.reduce((t, x) => t + x.diastolic, 0) / r.length);
  const above = r.filter((x) => x.systolic >= 135 || x.diastolic >= 85).length;
  return { systolic: s, diastolic: d, n: r.length, above, lastAt: iso(r[0].at), firstAt: iso(r[r.length - 1].at) };
}

export function bmiOf(kg: number | null | undefined, heightCm: number | null | undefined): number | null {
  if (!kg || !heightCm || heightCm <= 80 || kg <= 0) return null;
  return Math.round((kg / ((heightCm / 100) ** 2)) * 10) / 10;
}

/** Último peso + variação vs medição anterior (≥ 7 dias antes, para não comparar balança do mesmo dia). */
export function weightOf(weights: { kg: number; at: Date | string | null }[], heightCm: number | null): ConsultWeight | null {
  const valid = weights.filter((w) => w.kg > 0 && w.at != null && !Number.isNaN(new Date(w.at as string).getTime()));
  if (!valid.length) return null;
  const last = valid[0];
  const lastT = new Date(last.at as string).getTime();
  const prev = valid.slice(1).find((w) => lastT - new Date(w.at as string).getTime() >= 7 * 86_400_000);
  return {
    kg: Math.round(last.kg * 10) / 10,
    at: iso(last.at),
    bmi: bmiOf(last.kg, heightCm),
    deltaKg: prev ? Math.round((last.kg - prev.kg) * 10) / 10 : null,
    heightCm: heightCm ?? null,
  };
}

/** O que piorou × o que melhorou desde o exame anterior (só estado atual/recente — melhora antiga
 *  não é estado atual). "normalizou" = saiu de alterado para dentro da faixa. */
export function changesOf(markers: MarkerState[]): ConsultChange {
  const current = markers.filter((m) => !m.historical && (m.temporalClass === 'atual' || m.temporalClass === 'recente'));
  const worse = current
    .filter((m) => m.trend === 'piorou' && m.isAbnormal && m.prior?.valueNumeric != null)
    .map((m): ConsultMarker => ({ ...toConsultMarker(m), direction: 'piorou' }));
  const betterKeys = new Set(worse.map((m) => m.nameCanonical));
  const better = current
    .filter((m) => m.prior?.valueNumeric != null && !betterKeys.has(m.nameCanonical))
    .map((m): ConsultMarker | null => {
      const normalized = !m.isAbnormal && m.priorAbnormal;
      const improved = m.trend === 'melhorou';
      if (!normalized && !improved) return null;
      return { ...toConsultMarker(m), direction: normalized ? 'normalizou' : 'melhorou' };
    })
    .filter((m): m is ConsultMarker => m !== null);
  const byImportance = (a: ConsultMarker, b: ConsultMarker) =>
    (PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority]) || Math.abs(b.deltaPct ?? 0) - Math.abs(a.deltaPct ?? 0);
  // um marcador aparece num grupo só (betterKeys acima); quem melhorou mas segue fora da faixa
  // continua listado em `abnormal` (achado atual) — mesma regra do groupChanges do front.
  return {
    worse: worse.sort(byImportance).slice(0, CONSULT_FICHA_LIMITS.changed),
    better: better.sort(byImportance).slice(0, CONSULT_FICHA_LIMITS.changed),
  };
}

/** Fora da faixa: pior primeiro, atual antes de histórico, depois mais recente. */
export function abnormalOf(markers: MarkerState[]): ConsultMarker[] {
  return markers
    .filter((m) => m.isAbnormal)
    .map(toConsultMarker)
    .sort((a, b) =>
      Number(a.historical) - Number(b.historical)
      || PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority]
      || (b.at ?? '').localeCompare(a.at ?? ''))
    .slice(0, CONSULT_FICHA_LIMITS.abnormal);
}

/** Índices calculados (TFGe, não-HDL…) com a data do insumo mais recente de cada um. */
export function indicesOf(markers: MarkerState[], ctx: { ageYears: number | null; sex: 'male' | 'female' | null }): ConsultIndex[] {
  const results = computeClinicalIndices(markers, ctx);
  const atOf = (key: string): string | null => {
    const req = CLINICAL_INDICES.find((i) => i.key === key)?.requires ?? [];
    const dates = markers
      .filter((m) => req.includes(m.nameCanonical) && m.latest.performedAt)
      .map((m) => new Date(m.latest.performedAt as Date).getTime())
      .filter((t) => Number.isFinite(t));
    return dates.length ? iso(new Date(Math.max(...dates))) : null;
  };
  return results.map((r) => ({ ...r, at: atOf(r.key) }));
}

// ───────────────────────── montagem pura ─────────────────────────

export interface ConsultFichaInputs {
  now?: Date;
  patient: { fullName: string | null; gender: string | null; dateOfBirth: Date | string | null; allergies: string | null; clinicalProfile: string | null; heightCm: number | null };
  medications: { name: string; dosage: string | null; frequency: string | null; startedAt: Date | string | null; active: boolean }[];
  markers: MarkerState[];
  /** Mais recentes primeiro. */
  bpReadings: { systolic: number; diastolic: number; at: Date | string | null }[];
  /** Mais recentes primeiro. */
  weights: { kg: number; at: Date | string | null }[];
  exams: ConsultExamRef[];
  questions: ConsultQuestion[];
  includeQuestions?: boolean;
}

/** PURA: mesmo input → mesmo payload (exceto `generatedAt`, que é o `now`). */
export function buildConsultFicha(input: ConsultFichaInputs): ConsultFichaPayload {
  const now = input.now ?? new Date();
  const age = calcAge(input.patient.dateOfBirth, now);
  const sex = input.patient.gender === 'male' || input.patient.gender === 'female' ? input.patient.gender : null;
  const questions = input.includeQuestions ? input.questions.slice(0, CONSULT_FICHA_LIMITS.questions) : [];
  return {
    generatedAt: now.toISOString(),
    patient: { firstName: firstNameOf(input.patient.fullName), age, sex },
    allergies: cleanAllergy(input.patient.allergies),
    conditions: splitConditions(input.patient.clinicalProfile),
    medications: input.medications
      .filter((m) => m.active)
      .slice(0, CONSULT_FICHA_LIMITS.meds)
      .map((m) => ({ name: m.name.slice(0, 120), dosage: m.dosage?.slice(0, 60) ?? null, frequency: m.frequency?.slice(0, 60) ?? null, since: iso(m.startedAt) })),
    abnormal: abnormalOf(input.markers),
    changed: changesOf(input.markers),
    indices: indicesOf(input.markers, { ageYears: age, sex }),
    bp: bpSummaryOf(input.bpReadings),
    weight: weightOf(input.weights, input.patient.heightCm),
    exams: input.exams.slice(0, CONSULT_FICHA_LIMITS.exams),
    questions,
  };
}

// ───────────────────────── carga do banco (select explícito) ─────────────────────────

const EXAM_SELECT = { id: true, title: true, performedAt: true, sourceLab: true, rawExtraction: true } as const;

/** Exames do paciente que podem aparecer na ficha/abrir o laudo: extraídos, sem CPF divergente,
 *  sem desvio já tratado (pedido/receita que virou lembrete/remédio). */
export async function listConsultExams(patientId: string): Promise<ConsultExamRef[]> {
  const rows = await prisma.exam.findMany({
    where: { patientId, status: 'EXTRACTED', detourHandledAt: null },
    orderBy: [{ performedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
    select: EXAM_SELECT,
    take: CONSULT_FICHA_LIMITS.exams,
  });
  return rows
    .filter((r) => !isExcludedByIdentity(r.rawExtraction))
    .map(({ id, title, performedAt, sourceLab }) => ({ id, title, performedAt: iso(performedAt), sourceLab }));
}

/** Ids dos exames elegíveis (gate do endpoint de PDF: só laudo de exame que está na ficha). */
export async function listConsultExamIds(patientId: string): Promise<Set<string>> {
  const exams = await listConsultExams(patientId);
  return new Set(exams.map((e) => e.id));
}

/** Monta o payload completo de um paciente. Nunca lança por dado ausente — campo vazio é honesto
 *  (null/[]) e o chamador só trata erro de infraestrutura. */
export async function loadConsultFicha(patientId: string, opts: { includeQuestions?: boolean; now?: Date } = {}): Promise<ConsultFichaPayload> {
  const now = opts.now ?? new Date();
  const patient = await prisma.patient.findUnique({
    where: { id: patientId },
    select: { fullName: true, gender: true, dateOfBirth: true, allergies: true, clinicalProfile: true, heightCm: true },
  });
  if (!patient) throw Object.assign(new Error('Paciente não encontrado.'), { status: 404 });
  const [medications, markers, bpReadings, weights, exams, questions] = await Promise.all([
    prisma.medication.findMany({
      where: { patientId, active: true },
      orderBy: { createdAt: 'asc' },
      select: { name: true, dosage: true, frequency: true, startedAt: true, active: true },
      take: CONSULT_FICHA_LIMITS.meds,
    }),
    buildMarkerState(patientId),
    prisma.measurement.findMany({
      where: { patientId, type: 'BLOOD_PRESSURE', valueSecondary: { not: null } },
      orderBy: [{ measuredAt: 'desc' }, { createdAt: 'desc' }],
      select: { value: true, valueSecondary: true, measuredAt: true },
      take: 10,
    }),
    prisma.measurement.findMany({
      where: { patientId, type: 'WEIGHT', value: { gt: 0 } },
      orderBy: [{ measuredAt: 'desc' }, { createdAt: 'desc' }],
      select: { value: true, measuredAt: true },
      take: 10,
    }),
    listConsultExams(patientId),
    opts.includeQuestions
      ? prisma.doctorQuestion.findMany({
          where: { patientId, status: 'open' },
          orderBy: { createdAt: 'desc' },
          select: { id: true, subject: true, createdAt: true },
          take: CONSULT_FICHA_LIMITS.questions,
        })
      : Promise.resolve([]),
  ]);
  return buildConsultFicha({
    now,
    patient,
    medications,
    markers,
    bpReadings: bpReadings.map((r) => ({ systolic: r.value, diastolic: r.valueSecondary ?? 0, at: r.measuredAt })),
    weights: weights.map((r) => ({ kg: r.value, at: r.measuredAt })),
    exams,
    questions: questions.map((q) => ({ id: q.id, text: q.subject.slice(0, 500), createdAt: iso(q.createdAt) ?? '' })),
    includeQuestions: opts.includeQuestions,
  });
}
