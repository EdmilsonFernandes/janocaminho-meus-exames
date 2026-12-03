// Preferências da Home (plano de evolução, 03/12/26) — lado do app. Fonte: GET/PATCH
// /api/preferences/home (contrato em docs/design/2026-12-03-evolucao-contratos.md §1).
// Tudo aqui falha em SILÊNCIO: sem rede ou com a tabela ainda ausente em produção, a Home segue
// com o padrão — preferência nunca derruba a tela. Atualização otimista: quem chama `patch` vê a
// mudança na hora e o servidor confirma depois (ou não — a sessão segue com a escolha local).
import { useEffect, useReducer, useState } from 'react';
import { isPinnableRoute } from '@meus-exames/shared';
import { API_URL, token } from '../config';

export type HomeMode = 'adaptive' | 'classic';
export type ForYouUrgency = 'high' | 'normal';

/** Item "Para você" calculado no SERVIDOR (rankForYou) — já ordenado e sem os dispensados. */
export interface ServerForYouItem {
  key: string;
  route: string;
  title: string;
  reason: string;
  badge?: string;
  urgency: ForYouUrgency;
}

export interface HomePreferences {
  homeMode: HomeMode;
  /** Rotas fixadas como atalhos (catálogo compartilhado, máx 4). */
  pinned: string[];
  /** Chaves dos cartões dispensados na Home (ex.: "for-you:retest", "welcome-back"). */
  hiddenCards: string[];
  workoutGoal: number | null;
  workoutPausedUntil: string | null;
  checklistDismissedAt: string | null;
  forYou: ServerForYouItem[];
  /** Até 4 rotas sugeridas para quem ainda não fixou nada (vazio quando já há atalho). */
  suggestedPinned: string[];
}

export type HomePrefsPatch = Partial<Pick<HomePreferences, 'homeMode' | 'pinned' | 'hiddenCards' | 'workoutGoal' | 'workoutPausedUntil' | 'checklistDismissedAt'>>;

export const MAX_PINNED_SCREENS = 4;
export const HIDDEN_CARDS_MAX = 30;
/** Item "Para você" dispensado leva esta chave em hiddenCards (vale em todos os aparelhos). */
export const forYouHiddenKey = (key: string) => `for-you:${key}`;

export const DEFAULT_HOME_PREFERENCES: HomePreferences = Object.freeze({
  homeMode: 'adaptive', pinned: [], hiddenCards: [], workoutGoal: null, workoutPausedUntil: null, checklistDismissedAt: null,
  forYou: [], suggestedPinned: [],
}) as HomePreferences;

const strList = (v: unknown, max: number): string[] => {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) if (typeof x === 'string' && x && !out.includes(x) && out.length < max) out.push(x);
  return out;
};
/** Só rota do catálogo compartilhado (o servidor já filtra; aqui é a 2ª trava — e um cache velho nunca vira atalho). */
const routeList = (v: unknown): string[] => strList(v, Number.MAX_SAFE_INTEGER).filter(isPinnableRoute).slice(0, MAX_PINNED_SCREENS);
const isoOrNull = (v: unknown): string | null => {
  if (v == null) return null;
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

const serverItem = (v: unknown): ServerForYouItem | null => {
  const o = (v ?? {}) as Record<string, unknown>;
  if (typeof o.key !== 'string' || typeof o.route !== 'string' || typeof o.title !== 'string') return null;
  return {
    key: o.key, route: o.route, title: o.title, reason: typeof o.reason === 'string' ? o.reason : '',
    badge: typeof o.badge === 'string' ? o.badge : undefined,
    urgency: o.urgency === 'high' ? 'high' : 'normal',
  };
};

/** Pura: resposta do servidor (ou cache antigo) → HomePreferences completa, sempre válida. */
export function normalizeHomePreferences(raw: unknown): HomePreferences {
  const o = (raw ?? {}) as Record<string, unknown>;
  const goal = typeof o.workoutGoal === 'number' && Number.isInteger(o.workoutGoal) && o.workoutGoal >= 2 && o.workoutGoal <= 5 ? o.workoutGoal : null;
  return {
    homeMode: o.homeMode === 'classic' ? 'classic' : 'adaptive',
    pinned: routeList(o.pinned),
    hiddenCards: strList(o.hiddenCards, HIDDEN_CARDS_MAX),
    workoutGoal: goal,
    workoutPausedUntil: isoOrNull(o.workoutPausedUntil),
    checklistDismissedAt: isoOrNull(o.checklistDismissedAt),
    forYou: Array.isArray(o.forYou) ? o.forYou.map(serverItem).filter((x): x is ServerForYouItem => !!x).slice(0, 6) : [],
    suggestedPinned: routeList(o.suggestedPinned),
  };
}

/** Pura: aplica um patch ao estado atual (o que a tela mostra na hora do toque). */
export function applyHomePrefsPatch(prev: HomePreferences, patch: HomePrefsPatch): HomePreferences {
  const next: HomePreferences = { ...prev };
  if (patch.homeMode === 'adaptive' || patch.homeMode === 'classic') next.homeMode = patch.homeMode;
  if (Array.isArray(patch.pinned)) next.pinned = routeList(patch.pinned);
  if (Array.isArray(patch.hiddenCards)) next.hiddenCards = strList(patch.hiddenCards, HIDDEN_CARDS_MAX);
  if (patch.workoutGoal !== undefined) next.workoutGoal = typeof patch.workoutGoal === 'number' && patch.workoutGoal >= 2 && patch.workoutGoal <= 5 ? Math.round(patch.workoutGoal) : null;
  if (patch.workoutPausedUntil !== undefined) next.workoutPausedUntil = isoOrNull(patch.workoutPausedUntil);
  if (patch.checklistDismissedAt !== undefined) next.checklistDismissedAt = isoOrNull(patch.checklistDismissedAt);
  // dispensado na hora: some do "Para você" sem esperar o servidor
  const hidden = new Set(next.hiddenCards.map((k) => k.replace(/^for-you:/, '')));
  if (hidden.size) next.forYou = next.forYou.filter((i) => !hidden.has(i.key));
  if (next.pinned.length) next.suggestedPinned = [];
  return next;
}

/** Id da conta logada (localStorage "user", gravado pelo login). null = sem sessão/storage. */
export function currentUserId(): string | null {
  try {
    const raw = localStorage.getItem('user');
    if (!raw) return null;
    const id = (JSON.parse(raw) as { id?: unknown } | null)?.id;
    return typeof id === 'string' && id ? id : null;
  } catch { return null; }
}

// ── Estado do módulo (uma fonte para a Home, o menu e os cartões) ─────────────────────────────
export const HOME_PREFS_EVENT = 'homePrefsChanged';
let current: HomePreferences = DEFAULT_HOME_PREFERENCES;
let loadedFor: string | null = null; // paciente já carregado nesta sessão
let inflight: Promise<HomePreferences> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((fn) => fn());
  try { window.dispatchEvent(new Event(HOME_PREFS_EVENT)); } catch { /* sem window (teste) */ }
}

/** Estado atual (sem hook) — para código fora do React (menu, bottom nav). */
export function getHomePreferences(): HomePreferences {
  return current;
}

export function isHomeCardHidden(key: string, prefs: HomePreferences = current): boolean {
  return prefs.hiddenCards.includes(key);
}

async function request(method: 'GET' | 'PATCH', body?: HomePrefsPatch, patientId?: string | null): Promise<HomePreferences> {
  const t = token();
  if (!t) throw new Error('sem sessão');
  const q = method === 'GET' && patientId ? `?patientId=${encodeURIComponent(patientId)}` : '';
  const r = await fetch(`${API_URL}/preferences/home${q}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`preferences ${r.status}`);
  return normalizeHomePreferences(await r.json());
}

/** Lê as preferências do paciente. Falha → mantém o que já estava (ou o padrão), em silêncio. */
export function fetchHomePreferences(patientId?: string | null, opts: { force?: boolean } = {}): Promise<HomePreferences> {
  if (inflight) return inflight;
  if (!opts.force && loadedFor === (patientId ?? '')) return Promise.resolve(current);
  inflight = request('GET', undefined, patientId)
    .then((prefs) => {
      current = prefs;
      loadedFor = patientId ?? '';
      notify();
      return current;
    })
    .catch(() => current)
    .finally(() => { inflight = null; });
  return inflight;
}

/** Grava um patch com atualização OTIMISTA: a tela muda na hora, o servidor confirma depois.
 *  Sem rede, a escolha vale nesta sessão (a próxima leitura traz a verdade do servidor). */
export function patchHomePreferences(patch: HomePrefsPatch, patientId?: string | null): Promise<HomePreferences> {
  current = applyHomePrefsPatch(current, patch);
  loadedFor = patientId ?? loadedFor;
  notify();
  return request('PATCH', patch, patientId)
    .then((prefs) => { current = applyHomePrefsPatch(prefs, patch); notify(); return current; })
    .catch(() => current);
}

/** Dispensa um cartão da Home em todos os aparelhos (chave em hiddenCards). */
export function hideHomeCard(key: string, patientId?: string | null): Promise<HomePreferences> {
  if (current.hiddenCards.includes(key)) return Promise.resolve(current);
  return patchHomePreferences({ hiddenCards: [...current.hiddenCards, key].slice(-HIDDEN_CARDS_MAX) }, patientId);
}

/** Dispensa um item "Para você" (chave `for-you:<key>`). */
export const hideForYou = (serverKey: string, patientId?: string | null) => hideHomeCard(forYouHiddenKey(serverKey), patientId);

export interface UseHomePreferences {
  prefs: HomePreferences;
  /** true até a 1ª resposta do servidor desta sessão (falha também encerra). */
  loading: boolean;
  /** Patch otimista; resolve com o estado (nunca rejeita). */
  patch: (patch: HomePrefsPatch) => Promise<HomePreferences>;
  hideCard: (key: string) => Promise<HomePreferences>;
}

/** Hook: preferências do paciente selecionado, compartilhadas entre todos os cartões da Home. */
export function useHomePreferences(patientId?: string | null): UseHomePreferences {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    listeners.add(rerender);
    void fetchHomePreferences(patientId).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; listeners.delete(rerender); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);
  return {
    prefs: current,
    loading,
    patch: (patch) => patchHomePreferences(patch, patientId),
    hideCard: (key) => hideHomeCard(key, patientId),
  };
}
