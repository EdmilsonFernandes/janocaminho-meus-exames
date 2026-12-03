/**
 * Cruzamentos exames × peso × hábitos (frente CROSS, 03/12/26) — tipos, fetch e hook.
 *
 * Contrato do servidor (GET /api/crossings?patientId=): { items: Crossing[]; generatedAt }.
 * O servidor já ordena atenção → positivo → info e corta em 8; aqui só validamos o shape
 * (payload antigo/corrompido nunca vaza pro render) e reagimos à troca de paciente.
 * Textos fixos do cartão moram aqui (fonte única para o card e para o teste).
 */
import { useEffect, useState } from 'react';
import { API_URL, token } from '../config';
import { getSelectedPatient } from '../patient-context';

export type CrossingTone = 'positive' | 'attention' | 'info';

export interface Crossing {
  id: string;
  kind: string;
  tone: CrossingTone;
  title: string;
  text: string;
  questionForDoctor: string;
  source?: { label: string };
  period: { from: string; to: string };
  facts: { label: string; value: string }[];
}

export interface CrossingsResponse { items: Crossing[]; generatedAt: string }

export const CROSSINGS_TITLE = 'Exames × peso × hábitos';
/** Aviso fixo (visão do médico §3): coexistência temporal, nunca causa. */
export const CROSSINGS_NOTICE = 'Mudanças no mesmo período não provam causa — alimentação, remédios, sono e genética também contam. Leve ao seu médico.';
/** Rodapé: origem da resposta (sem IA) + limite. */
export const CROSSINGS_FOOTER = 'Cálculo direto dos seus dados (sem IA) · não substitui a avaliação médica';
export const CROSSINGS_CTA = 'Levar pergunta para a consulta';
export const QUESTIONS_ROUTE = '/perguntas';
/** Quantos cruzamentos o bloco da Home mostra por padrão. */
export const CROSSINGS_DEFAULT_LIMIT = 3;

/** Gravidade em PALAVRA (nunca só cor). */
export const TONE_LABEL: Record<CrossingTone, string> = {
  positive: 'Bom sinal',
  attention: 'Vale atenção',
  info: 'Saiba mais',
};
export const KIND_LABEL: Record<string, string> = {
  peso: 'Peso × exame',
  glp1: 'Caneta × exame',
  remedio: 'Remédio × exame',
  sono: 'Sono × pressão',
  diario: 'Diário × exame',
  treino: 'Atividade × exame',
};

const TONE_RANK: Record<CrossingTone, number> = { attention: 0, positive: 1, info: 2 };

/** Mesma ordem do servidor (atenção → positivo → info); tom desconhecido vai para o fim. */
export function sortCrossings(items: Crossing[]): Crossing[] {
  return [...items].sort((a, b) => (TONE_RANK[a.tone] ?? 9) - (TONE_RANK[b.tone] ?? 9));
}

/** Valida o shape cru: item sem texto ou sem id é descartado; tom desconhecido vira "info" (nunca "bom sinal"). */
export function parseCrossings(d: unknown): Crossing[] {
  if (!d || typeof d !== 'object' || !Array.isArray((d as { items?: unknown }).items)) return [];
  const out: Crossing[] = [];
  for (const raw of (d as { items: unknown[] }).items) {
    const c = raw as Partial<Crossing> | null;
    if (!c || typeof c !== 'object') continue;
    if (typeof c.id !== 'string' || !c.id) continue;
    if (typeof c.title !== 'string' || typeof c.text !== 'string' || typeof c.questionForDoctor !== 'string') continue;
    if (!c.title.trim() || !c.text.trim() || !c.questionForDoctor.trim()) continue;
    const tone: CrossingTone = c.tone === 'positive' || c.tone === 'attention' || c.tone === 'info' ? c.tone : 'info';
    const facts = Array.isArray(c.facts)
      ? c.facts
          .filter((f): f is { label: string; value: string } => !!f && typeof f.label === 'string' && typeof f.value === 'string')
          .map((f) => ({ label: f.label, value: f.value }))
      : [];
    const period = c.period && typeof c.period.from === 'string' && typeof c.period.to === 'string'
      ? { from: c.period.from, to: c.period.to }
      : { from: '', to: '' };
    out.push({
      id: c.id,
      kind: typeof c.kind === 'string' ? c.kind : '',
      tone,
      title: c.title,
      text: c.text,
      questionForDoctor: c.questionForDoctor,
      source: c.source && typeof c.source.label === 'string' ? { label: c.source.label } : undefined,
      period,
      facts,
    });
  }
  return sortCrossings(out);
}

export function crossingsUrl(patientId: string | null | undefined): string {
  return `${API_URL}/crossings${patientId ? `?patientId=${encodeURIComponent(patientId)}` : ''}`;
}

/** GET /api/crossings do paciente (null = o servidor usa o principal da conta). Erro/offline → []. */
export async function fetchCrossings(patientId: string | null | undefined): Promise<Crossing[]> {
  const t = token();
  if (!t) return [];
  const r = await fetch(crossingsUrl(patientId), { headers: { Authorization: `Bearer ${t}` } });
  if (!r.ok) return [];
  return parseCrossings(await r.json());
}

/** Rota que abre a tela de perguntas com a pergunta já preenchida (mesmo contrato do Chat: `?ask=`). */
export function questionRoute(c: Pick<Crossing, 'questionForDoctor'>): string {
  return `${QUESTIONS_ROUTE}?ask=${encodeURIComponent(c.questionForDoctor.slice(0, 1000))}`;
}

export interface UseCrossings {
  items: Crossing[];
  loading: boolean;
  error: boolean;
}

function selectedPatientSafe(): string | null {
  try {
    return getSelectedPatient();
  } catch {
    return null; // SSR/teste sem localStorage
  }
}

/**
 * Cruzamentos do paciente selecionado — reage à troca de paciente pelo mesmo evento que o app
 * já usa (`selPatientChanged`, ver patient-context.ts). `enabled: false` = não busca (quem
 * já tem os itens passa por prop).
 */
export function useCrossings(opts: { enabled?: boolean } = {}): UseCrossings {
  const enabled = opts.enabled !== false;
  const [pid, setPid] = useState<string | null>(() => selectedPatientSafe());
  const [state, setState] = useState<UseCrossings>({ items: [], loading: enabled, error: false });

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const handler = () => setPid(selectedPatientSafe());
    window.addEventListener('selPatientChanged', handler);
    return () => window.removeEventListener('selPatientChanged', handler);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: false }));
    fetchCrossings(pid)
      .then((items) => { if (alive) setState({ items, loading: false, error: false }); })
      .catch(() => { if (alive) setState({ items: [], loading: false, error: true }); }); // offline/500 → cartão some
    return () => { alive = false; };
  }, [pid, enabled]);

  return state;
}
