/**
 * Novidades do Dr. Exame — conteúdo + gatilho PUROS (testáveis sem DOM).
 *
 * 03/12/26: o conteúdo passa a vir do SERVIDOR (GET /api/whats-new, público, cacheável) em vez do
 * mapa fixo por versionCode dentro do app — que ficou parado no build 444 enquanto o app já está no
 * 660 (Panorama, Diário, Canetas & Doses nunca foram apresentados a quem já tinha conta). O admin
 * edita no banco (`AppSetting whatsNew`) e troca o `id`; o app mostra 1× por `id`, sem novo AAB.
 *
 * Rede: timeout curto (nunca segura o boot), cache em memória (TTL) e a última carga no localStorage
 * (app offline no cold start ainda mostra o que não viu). Falha de rede/rota = silêncio, nunca erro.
 */
import { API_URL } from '../config';
import { isInternalRoute } from '@meus-exames/shared';

export interface WhatsNewItem {
  title: string;
  body?: string;
  /** Rota interna do app (HashRouter), ex.: '/relatorio'. Só entra se for caminho "/…" válido. */
  route?: string;
}

export interface WhatsNewPayload {
  /** Muda quando o admin edita o conteúdo — é o que faz o app mostrar de novo. */
  id: string;
  items: WhatsNewItem[];
}

/** "Já vi" por id: guarda o ÚLTIMO id visto (não uma chave por versão). */
export const SEEN_KEY = 'whatsnew_seen_id';
/** Última carga recebida do servidor (para o cold start offline). */
export const PAYLOAD_KEY = 'whatsnew_payload';
export const FETCH_TIMEOUT_MS = 4000;
const CACHE_TTL_MS = 10 * 60_000;
const OFFLINE_MAX_AGE_MS = 30 * 24 * 60 * 60_000;
/** Máx ~5 itens visíveis; além disso rola (mobile: menos que metade da tela). */
export const MAX_ITEMS = 5;

export type StorageLike = {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
};

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

let memCache: { payload: WhatsNewPayload; at: number } | null = null;
let inflight: Promise<WhatsNewPayload | null> | null = null;

/** Valida o que veio do servidor (ou do cache). Forma inesperada → null. */
export function parseWhatsNew(d: unknown): WhatsNewPayload | null {
  if (!d || typeof d !== 'object') return null;
  const id = String((d as { id?: unknown }).id ?? '').trim();
  const raw = (d as { items?: unknown }).items;
  if (!id || !Array.isArray(raw)) return null;
  const items: WhatsNewItem[] = [];
  for (const it of raw) {
    if (!it || typeof it !== 'object') continue;
    const o = it as { title?: unknown; body?: unknown; route?: unknown };
    const title = String(o.title ?? '').trim();
    if (!title) continue;
    const body = typeof o.body === 'string' ? o.body.trim() : '';
    const route = isInternalRoute(o.route) ? o.route : undefined;
    items.push({ title, ...(body ? { body } : {}), ...(route ? { route } : {}) });
    if (items.length >= MAX_ITEMS) break;
  }
  return { id, items };
}

/** Teste only: esquece o cache em memória. */
export function resetWhatsNewCache(): void {
  memCache = null;
  inflight = null;
}

function readCachedPayload(storage: StorageLike): WhatsNewPayload | null {
  try {
    const raw = storage.getItem(PAYLOAD_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at?: unknown; payload?: unknown };
    const at = Number(parsed?.at);
    if (!Number.isFinite(at) || Date.now() - at > OFFLINE_MAX_AGE_MS) return null;
    return parseWhatsNew(parsed?.payload);
  } catch {
    return null;
  }
}

function writeCachedPayload(storage: StorageLike, payload: WhatsNewPayload): void {
  try { storage.setItem(PAYLOAD_KEY, JSON.stringify({ at: Date.now(), payload })); } catch { /* storage off */ }
}

async function fetchOnce(url: string, fetchFn: FetchLike, timeoutMs: number): Promise<WhatsNewPayload | null> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const r = await fetchFn(url, { method: 'GET', headers: { Accept: 'application/json' }, ...(ctrl ? { signal: ctrl.signal } : {}) });
    if (!r.ok) return null;
    return parseWhatsNew(await r.json());
  } catch {
    return null; // offline, timeout, JSON inválido: silêncio
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Novidades vigentes: rede (com timeout) → cache em memória → última carga no storage → null.
 * `force` pula o TTL (admin acabou de editar). Nunca rejeita.
 */
export async function fetchWhatsNew(
  deps: { fetchFn?: FetchLike; apiUrl?: string; storage?: StorageLike; timeoutMs?: number; force?: boolean } = {},
): Promise<WhatsNewPayload | null> {
  const storage = deps.storage ?? safeStorage();
  if (!deps.force && memCache && Date.now() - memCache.at < CACHE_TTL_MS) return memCache.payload;
  if (inflight) return inflight;
  inflight = (async () => {
    const fromNet = await fetchOnce(`${deps.apiUrl ?? API_URL}/whats-new`, deps.fetchFn ?? safeFetch(), deps.timeoutMs ?? FETCH_TIMEOUT_MS);
    if (fromNet) {
      memCache = { payload: fromNet, at: Date.now() };
      if (storage) writeCachedPayload(storage, fromNet);
      return fromNet;
    }
    return memCache?.payload ?? (storage ? readCachedPayload(storage) : null);
  })();
  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}

const safeStorage = (): StorageLike | null => {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
};
const safeFetch = (): FetchLike => {
  const f = (typeof fetch !== 'undefined' ? fetch : null) as FetchLike | null;
  return f ?? (async () => { throw new Error('fetch indisponível'); });
};

/** Deve abrir o dialog? Precisa ter conteúdo, estar onboarded, não ter visto ESTE id e vencer o
 *  slot de cold-dialog (máx 1 modal de 1º load/sessão). Storage bloqueado (modo privado) não
 *  trava a feature — segue pro claim. */
export function shouldShowWhatsNew(payload: WhatsNewPayload | null | undefined, storage: StorageLike, claim: () => boolean): boolean {
  if (!payload || payload.items.length === 0) return false;
  try {
    if (!storage.getItem('onboarded')) return false;
    if (storage.getItem(SEEN_KEY) === payload.id) return false;
  } catch { /* storage indisponível: deixa o claim decidir */ }
  return claim();
}

/** Marca o id como visto (dismiss ou "Ver agora"). */
export function markWhatsNewSeen(id: string, storage: StorageLike): void {
  try { storage.setItem(SEEN_KEY, id); } catch { /* ignora */ }
}
