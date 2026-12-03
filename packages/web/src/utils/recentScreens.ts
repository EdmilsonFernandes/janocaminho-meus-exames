// Telas recentes (plano de evolução, 03/12/26) — as últimas telas ÚTEIS que a pessoa abriu, no
// aparelho: insumo dos favoritos do menu "Mais" e da busca. Só rota do catálogo
// (utils/screenCatalog), sem repetição, no máximo 8, por conta (dx_recent_screens:<userId>).
// A Home NÃO mostra fileira de recentes (decisão de 03/12: a busca e os favoritos do menu cobrem).
import { SCREEN_BY_ROUTE } from './screenCatalog';
import { currentUserId } from './homePrefs';

export const RECENT_MAX = 8;
export const RECENT_KEY = (userId: string) => `dx_recent_screens:${userId}`;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function store(): Store | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

/** "#/tendencias?x=1" | "/Canetas-Doses/" → rota do catálogo; fora dele (Home, login, rota com id) → null. */
export function normalizeRecentRoute(pathname: string | null | undefined): string | null {
  if (typeof pathname !== 'string' || !pathname) return null;
  const clean = ('/' + pathname.replace(/^#/, '').split(/[?#]/)[0]).replace(/\/+/g, '/').toLowerCase();
  const route = clean.length > 1 && clean.endsWith('/') ? clean.slice(0, -1) : clean;
  return Object.prototype.hasOwnProperty.call(SCREEN_BY_ROUTE, route) ? route : null;
}

/** Lista salva da conta, já limpa (dado torto ou de versão antiga nunca quebra). */
export function readRecentScreens(userId: string | null | undefined, storage: Store | null = store()): string[] {
  if (!userId) return [];
  try {
    const raw = storage?.getItem(RECENT_KEY(userId));
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list.filter((r): r is string => typeof r === 'string' && normalizeRecentRoute(r) !== null).slice(0, RECENT_MAX);
  } catch { return []; }
}

/** Registra a abertura de uma rota (mais recente primeiro). Devolve a lista nova, ou null se não registrou. */
export function pushRecentScreen(pathname: string, userId?: string | null, storage: Store | null = store()): string[] | null {
  const uid = userId ?? currentUserId();
  const route = normalizeRecentRoute(pathname);
  if (!uid || !route || !storage) return null;
  const next = [route, ...readRecentScreens(uid, storage).filter((r) => r !== route)].slice(0, RECENT_MAX);
  try { storage.setItem(RECENT_KEY(uid), JSON.stringify(next)); } catch { /* sem armazenamento: segue sem */ }
  return next;
}

/** Recentes da conta, sem as rotas de `exclude`, até `limit`. */
export function getRecentScreens(userId: string | null | undefined, exclude: readonly string[] = [], limit = 6, storage: Store | null = store()): string[] {
  if (!userId || limit <= 0) return [];
  const skip = new Set(exclude);
  return readRecentScreens(userId, storage).filter((r) => !skip.has(r)).slice(0, limit);
}

let listening = false;
/** Passa a registrar as trocas de rota do HashRouter — UMA única vez por app. */
export function initRecentScreens(getUserId: () => string | null = currentUserId): boolean {
  if (listening || typeof window === 'undefined') return listening;
  listening = true;
  window.addEventListener('hashchange', () => { pushRecentScreen(window.location.hash.replace(/^#/, ''), getUserId()); });
  return true;
}
