/**
 * consultLink.ts (web) — frente LINK (03/12/26): "Mostrar na consulta" (link temporário + PIN da
 * Ficha de Consulta) e QR permanente do médico. Peças PURAS (URLs, PIN, validade, texto de
 * compartilhamento, resumo para o prontuário) + clientes de fetch com `fetch` injetável (testável).
 *
 * A ficha em si reaproveita as regras puras de fichaModel.ts (eixos, TFGe, "Copiar resumo").
 */
import { API_URL, APP_WEB_URL } from '../config';
import { buildCopySummary, fmtNum, type SummaryInput } from '../components/doctors/ficha/fichaModel';

// ───────────────────────── tipos (espelho do payload do servidor) ─────────────────────────

export interface ConsultMarker {
  name: string; nameCanonical: string;
  value: number | null; valueText: string | null; unit: string | null;
  refLow: number | null; refHigh: number | null; refText: string | null;
  flag: string; priority: string;
  at: string | null; examId: string | null;
  prev: { value: number | null; valueText: string | null; unit: string | null; at: string | null } | null;
  deltaPct: number | null; trend: string;
  direction?: 'piorou' | 'melhorou' | 'normalizou';
  historical: boolean;
}
export interface ConsultIndex { key: string; name: string; value: number; unit: string; level: string; interpretation: string; source: string; howTo: string; at: string | null }
export interface ConsultFichaPayload {
  generatedAt: string;
  patient: { firstName: string; age: number | null; sex: 'male' | 'female' | null };
  allergies: string | null;
  conditions: string[];
  medications: { name: string; dosage: string | null; frequency: string | null; since: string | null }[];
  abnormal: ConsultMarker[];
  changed: { worse: ConsultMarker[]; better: ConsultMarker[] };
  indices: ConsultIndex[];
  bp: { systolic: number; diastolic: number; n: number; above: number; lastAt: string | null; firstAt: string | null } | null;
  weight: { kg: number; at: string | null; bmi: number | null; deltaKg: number | null; heightCm: number | null } | null;
  exams: { id: string; title: string; performedAt: string | null; sourceLab: string | null }[];
  questions: { id: string; text: string; createdAt: string }[];
}
export interface ConsultMeta { expiresAt: string; hasPin: boolean; patientFirstName: string; locked: boolean; attemptsLeft: number; retryAfterSec: number }
export interface UnlockResponse { accessToken: string; payload: ConsultFichaPayload; expiresAt: string; accessExpiresAt: string }
export interface DoctorInvitePublic { name: string; specialty: string | null; crm: string | null; crmUf: string | null; clinicName: string | null; city: string | null }
export type InviteScope = 'exams' | 'evolution' | 'alerts' | 'summary';
export type ConsultHours = 4 | 24 | 72;
export interface ActiveConsultLink { id: string; patientId: string; patientFirstName: string; createdAt: string; expiresAt: string; accessCount: number; lastAccessAt: string | null; hasPin: boolean; includeQuestions: boolean }
export interface CreatedConsultLink { id: string; token: string; url: string; pin: string; expiresAt: string; includeQuestions: boolean }

// ───────────────────────── URLs ─────────────────────────

/** Link COMPARTILHÁVEL: sempre a web pública (não capacitor://, não localhost). */
export const consultUrl = (token: string): string => `${APP_WEB_URL}/#/consulta/${token}`;
export const doctorInviteUrl = (code: string): string => `${APP_WEB_URL}/#/convite-medico/${code}`;
/** URL do PDF do laudo na rota pública (exige o accessToken de curta duração). */
export const consultPdfUrl = (token: string, examId: string, access: string): string =>
  `${API_URL}/public/consult/${encodeURIComponent(token)}/exams/${encodeURIComponent(examId)}/pdf?access=${encodeURIComponent(access)}`;

// ───────────────────────── PIN, validade, textos ─────────────────────────

/** "482913" → "482 913" (mais fácil ler em voz alta e digitar). */
export const fmtPin = (pin: string): string => pin.replace(/(\d{3})(\d{3})/, '$1 $2');
/** Só dígitos, no máximo 6 — para o campo do PIN. */
export const normalizePinInput = (s: string): string => s.replace(/\D/g, '').slice(0, 6);
export const isCompletePin = (s: string): boolean => /^\d{6}$/.test(s);

export const HOURS_OPTIONS: { value: ConsultHours; label: string; hint: string }[] = [
  { value: 4, label: '4 horas', hint: 'consulta hoje' },
  { value: 24, label: '24 horas', hint: 'mais comum' },
  { value: 72, label: '3 dias', hint: 'retorno ou exames' },
];
export const isConsultHours = (h: unknown): h is ConsultHours => h === 4 || h === 24 || h === 72;

export const fmtDateTime = (iso: string | null | undefined): string => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};
export const fmtDate = (iso: string | null | undefined): string => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
};
/** "válido até 03/12 às 14:30" · "expira em 2 h" */
export const expiresLabel = (iso: string, now = Date.now()): string => {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const left = t - now;
  if (left <= 0) return 'expirado';
  const h = Math.floor(left / 3_600_000);
  const m = Math.floor((left % 3_600_000) / 60_000);
  const rel = h >= 24 ? `em ${Math.floor(h / 24)} d` : h > 0 ? `em ${h} h` : `em ${Math.max(1, m)} min`;
  return `vale até ${fmtDateTime(iso)} (${rel})`;
};

/** Texto do "Compartilhar": link + PIN + validade + o aviso de dado de saúde. */
export const shareText = (url: string, pin: string, expiresAt: string): string =>
  [
    'Minha ficha de consulta (Dr. Exame) — somente leitura, para abrir no navegador do consultório.',
    `Link: ${url}`,
    `PIN: ${fmtPin(pin)} (${pin})`,
    `Abre até ${fmtDateTime(expiresAt)}.`,
    'É dado de saúde: não encaminhe este link.',
  ].join('\n');

// ───────────────────────── resumo para o prontuário (determinístico) ─────────────────────────

export const CONSULT_FOOTER = 'Organizado a partir de dados enviados pelo paciente · confira os laudos originais · a avaliação é do médico';

/** "Copiar resumo": texto puro pronto para colar no prontuário. Reusa buildCopySummary da Ficha
 *  do portal (mesma linguagem: o app descreve, o médico decide) + índices, perguntas e rodapé. */
export const buildConsultSummary = (p: ConsultFichaPayload): string => {
  const egfr = p.indices.find((i) => i.key === 'egfr');
  const changes: SummaryInput['changes'] = p.changed.worse.map((m) => ({ name: m.name, prev: m.prev?.value ?? null, last: m.value, unit: m.unit }));
  const improved: SummaryInput['improved'] = p.changed.better.map((m) => ({ name: m.name, prev: m.prev?.value ?? null, last: m.value, unit: m.unit }));
  const abnormalNow: SummaryInput['abnormalNow'] = p.abnormal.map((m) => ({
    name: m.name, value: m.value, valueText: m.valueText, unit: m.unit, at: m.at, abnormal: true, prev: m.prev?.value ?? null,
  }));
  const base = buildCopySummary({
    name: p.patient.firstName,
    age: p.patient.age,
    sex: p.patient.sex,
    allergy: p.allergies,
    conditions: p.conditions,
    meds: p.medications.map((m) => ({ name: m.name, dosage: m.dosage, frequency: m.frequency })),
    changes,
    improved,
    abnormalNow,
    egfr: egfr?.value ?? null,
    egfrAt: egfr?.at ?? null,
    bp: p.bp ? { systolic: p.bp.systolic, diastolic: p.bp.diastolic, n: p.bp.n, above: p.bp.above, lastAt: p.bp.lastAt ?? '', elevated: p.bp.systolic >= 135 || p.bp.diastolic >= 85 } : undefined,
    weightKg: p.weight?.kg ?? null,
    bmi: p.weight?.bmi ?? null,
    weightDelta: p.weight?.deltaKg ?? null,
  });
  const L: string[] = [base];
  const others = p.indices.filter((i) => i.key !== 'egfr');
  if (others.length) L.push(`Índices: ${others.map((i) => `${i.name} ${fmtNum(i.value)} ${i.unit}${i.at ? ` (${fmtDate(i.at)})` : ''}`).join('; ')}.`);
  if (p.questions.length) L.push(`Perguntas do paciente: ${p.questions.map((q) => q.text).join(' | ')}.`);
  L.push(CONSULT_FOOTER);
  return L.join('\n');
};

// ───────────────────────── clientes de API (fetch injetável) ─────────────────────────

export type FetchLike = typeof fetch;

export class ConsultError extends Error {
  status: number;
  code: string;
  body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown> = {}) {
    super(String(body.error ?? body.message ?? `erro ${status}`));
    this.status = status;
    this.code = String(body.code ?? '');
    this.body = body;
  }
}

async function jsonOrThrow<T>(r: Response): Promise<T> {
  let body: Record<string, unknown> = {};
  try { body = (await r.json()) as Record<string, unknown>; } catch { /* corpo vazio */ }
  if (!r.ok) throw new ConsultError(r.status, body);
  return body as T;
}

/** Metadados do link (antes do PIN). 404 = não existe, 410 = expirado/revogado. */
export async function fetchConsultMeta(token: string, fetchFn: FetchLike = fetch): Promise<ConsultMeta> {
  return jsonOrThrow<ConsultMeta>(await fetchFn(`${API_URL}/public/consult/${encodeURIComponent(token)}`, { cache: 'no-store' }));
}

export async function unlockConsult(token: string, pin: string, fetchFn: FetchLike = fetch): Promise<UnlockResponse> {
  return jsonOrThrow<UnlockResponse>(await fetchFn(`${API_URL}/public/consult/${encodeURIComponent(token)}/unlock`, {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }),
  }));
}

export async function fetchConsultFicha(token: string, access: string, fetchFn: FetchLike = fetch): Promise<UnlockResponse> {
  return jsonOrThrow<UnlockResponse>(await fetchFn(`${API_URL}/public/consult/${encodeURIComponent(token)}/ficha?access=${encodeURIComponent(access)}`, { cache: 'no-store' }));
}

export async function fetchDoctorInvite(code: string, fetchFn: FetchLike = fetch): Promise<DoctorInvitePublic> {
  return jsonOrThrow<DoctorInvitePublic>(await fetchFn(`${API_URL}/public/doctor-invite/${encodeURIComponent(code)}`, { cache: 'no-store' }));
}

// ───────────────────────── convite do médico (telas) ─────────────────────────

export const INVITE_SCOPE_OPTIONS: { key: InviteScope; title: string; description: string }[] = [
  { key: 'exams', title: 'Exames', description: 'Laudos, valores e o que está fora da faixa.' },
  { key: 'evolution', title: 'Evolução', description: 'Comparativo entre exames e tendências.' },
  { key: 'alerts', title: 'Alertas', description: 'Avisos de saúde gerados pelo app.' },
  { key: 'summary', title: 'Resumos', description: 'Relatórios e resumos já gerados.' },
];

/** "CRM 116739-SP" a partir do código canônico e da UF (sem repetir a UF). */
export const crmLabel = (doc: { crm?: string | null; crmUf?: string | null }): string => {
  const crm = (doc.crm ?? '').trim();
  const uf = (doc.crmUf ?? '').trim().toUpperCase();
  if (crm && uf && !/[A-Za-z]{2}$/.test(crm)) return `CRM ${crm}-${uf}`;
  return crm ? `CRM ${crm}` : uf ? `CRM-${uf}` : '';
};

/** Escopos marcados no formulário → lista para a API (ordem canônica). */
export const checkedScopes = (s: Record<InviteScope, boolean>): InviteScope[] =>
  INVITE_SCOPE_OPTIONS.map((o) => o.key).filter((k) => s[k]);

// ───────────────────────── accessToken em memória de sessão ─────────────────────────

const ACCESS_KEY = (token: string): string => `consultAccess:${token.slice(0, 12)}`;
/** O accessToken (30 min, amarrado ao link) fica em sessionStorage — nunca em localStorage — para
 *  um recarregar da página não pedir o PIN de novo. Nunca lança (SSR/storage bloqueado). */
export const rememberAccess = (token: string, access: string): void => {
  try { sessionStorage.setItem(ACCESS_KEY(token), access); } catch { /* sem storage */ }
};
export const recallAccess = (token: string): string | null => {
  try { return sessionStorage.getItem(ACCESS_KEY(token)); } catch { return null; }
};
export const forgetAccess = (token: string): void => {
  try { sessionStorage.removeItem(ACCESS_KEY(token)); } catch { /* sem storage */ }
};

// ───────────────────────── compartilhar (nativo quando há) ─────────────────────────

export type ShareOutcome = 'shared' | 'copied' | 'failed';
export interface ShareCapable { share?: (data: ShareData) => Promise<void>; canShare?: (data: ShareData) => boolean }
/** `navigator.share` quando existe (Android/iOS); senão copia. Nunca lança. */
export const shareOrCopy = async (text: string, title: string, nav: ShareCapable | null | undefined, copy: (t: string) => Promise<boolean>): Promise<ShareOutcome> => {
  const data: ShareData = { title, text };
  try {
    if (nav?.share && (!nav.canShare || nav.canShare(data))) { await nav.share(data); return 'shared'; }
  } catch { /* usuário cancelou ou falhou: cai no copiar */ }
  try {
    if (await copy(text)) return 'copied';
  } catch { /* sem permissão */ }
  return 'failed';
};
