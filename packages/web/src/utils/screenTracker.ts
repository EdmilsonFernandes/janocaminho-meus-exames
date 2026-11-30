/**
 * Medidor de telas (25/11/26). Conta quais telas a pessoa abre e manda ao servidor em lote —
 * é o que alimenta o painel "Telas abertas" do admin. O banco só mostrava o que as pessoas
 * GRAVAM; telas de leitura (Tendências, Radar, Evolução…) eram invisíveis.
 *
 * Privacidade: sai daqui SÓ o caminho da rota, com ids/tokens trocados por ":id".
 * Nada de query string, nome de exame ou dado clínico. Nunca derruba o app: tudo em try/catch.
 *
 * Jornada (30/11/26): além da contagem, gera EVENTOS { sessionId, screen, enteredAt, ms } —
 * ordem e tempo em cada tela, p/ o "Usuário 360" do admin. A tela é fechada na troca de rota e
 * quando o app vai p/ o fundo; sessão nova no boot ou ao voltar após >30 min fora. Duração
 * limitada a 30 min (tela esquecida aberta não infla a média).
 */
import { Capacitor } from '@capacitor/core';
import { API_URL, token } from '../config';
import { APP_BUILD_INFO } from '../generated/buildInfo';

const FLUSH_MS = 20_000;
const MAX_BUFFER = 40;
const buffer = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
let last = { screen: '', at: 0 };
let listening = false;

/* ── Jornada: lógica pura (testada) ─────────────────────────────────────────── */
export const MAX_SCREEN_MS = 30 * 60_000;
export const SESSION_GAP_MS = 30 * 60_000;
/** Abaixo disso é redirect/piscada de rota, não visita. */
export const MIN_SCREEN_MS = 400;
export type OpenScreen = { screen: string; enteredAt: number };
export type ScreenEvent = { sessionId: string; screen: string; enteredAt: string; ms: number };

/** Fecha a tela aberta → evento (ou null se não houve tela / foi rápido demais). */
export function closeScreen(open: OpenScreen | null, now: number, sessionId: string): ScreenEvent | null {
  if (!open) return null;
  const ms = Math.min(MAX_SCREEN_MS, Math.max(0, now - open.enteredAt));
  if (ms < MIN_SCREEN_MS) return null;
  return { sessionId, screen: open.screen, enteredAt: new Date(open.enteredAt).toISOString(), ms: Math.round(ms) };
}

/** Voltou do fundo depois de muito tempo? → sessão nova. */
export function isNewSession(hiddenAt: number | null, now: number): boolean {
  return hiddenAt != null && now - hiddenAt > SESSION_GAP_MS;
}

function newSessionId(): string {
  try { if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID(); } catch { /* sem crypto */ }
  return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

const events: ScreenEvent[] = [];
let sessionId = newSessionId();
let open: OpenScreen | null = null;
/** Tela que estava aberta quando o app foi p/ o fundo — reabre ao voltar. */
let paused: string | null = null;
let hiddenAt: number | null = null;

function pushEvent(ev: ScreenEvent | null): void {
  if (!ev) return;
  events.push(ev);
  if (events.length >= MAX_BUFFER) flushScreens();
}

/** App/aba foi p/ o fundo: fecha a tela e manda o lote (keepalive). */
function onBackground(): void {
  try {
    if (hiddenAt != null) return; // já tratado (visibilitychange + appStateChange disparam juntos)
    const now = Date.now();
    pushEvent(closeScreen(open, now, sessionId));
    paused = open?.screen ?? paused;
    open = null;
    hiddenAt = now;
    flushScreens();
  } catch { /* nunca derruba */ }
}

/** Voltou ao app: sessão nova se ficou >30 min fora; reabre a tela em que estava. */
function onForeground(): void {
  try {
    const now = Date.now();
    if (isNewSession(hiddenAt, now)) sessionId = newSessionId();
    hiddenAt = null;
    if (!open && paused && token()) open = { screen: paused, enteredAt: now };
  } catch { /* nunca derruba */ }
}

function listenLifecycle(): void {
  if (listening || typeof document === 'undefined') return;
  listening = true;
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') onBackground(); else onForeground(); });
  window.addEventListener('pagehide', onBackground);
  // App nativo: o WebView nem sempre dispara visibilitychange ao ir p/ o fundo.
  try {
    if (Capacitor.isNativePlatform()) {
      void import('@capacitor/app')
        .then(({ App }) => App.addListener('appStateChange', ({ isActive }) => { if (isActive) onForeground(); else onBackground(); }))
        .catch(() => { /* plugin ausente */ });
    }
  } catch { /* web */ }
}

/** "/exams/cmvq…4e/show?x=1" → "/exams/:id/show". Função pura (testada). */
export function normalizeScreen(pathname: string): string {
  const clean = (pathname || '/').split(/[?#]/)[0].toLowerCase();
  const segs = clean.split('/').filter(Boolean).map((seg) => {
    let s = seg;
    try { s = decodeURIComponent(seg); } catch { /* segmento malformado: usa cru */ }
    if (/^\d+$/.test(s)) return ':id'; // número
    if (s.length >= 16) return ':id'; // cuid, uuid, token de convite/emergência
    if (/\d/.test(s) && s.length >= 8) return ':id'; // id curto com dígitos
    if (!/^[a-z0-9\-_]+$/.test(s)) return ':id'; // qualquer coisa fora do alfabeto de rota
    return s;
  });
  const out = '/' + segs.join('/');
  return out.length > 80 ? out.slice(0, 80) : out;
}

function platform(): string {
  try { const p = Capacitor.getPlatform(); return p === 'android' || p === 'ios' ? p : 'web'; } catch { return 'web'; }
}

/** Manda o que está acumulado. `keepalive` deixa a request terminar com o app indo p/ segundo plano. */
export function flushScreens(): void {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!buffer.size && !events.length) return;
  const t = token();
  if (!t) { buffer.clear(); events.length = 0; return; }
  const views = [...buffer.entries()].map(([screen, n]) => ({ screen, n }));
  buffer.clear();
  const evs = events.splice(0, events.length);
  try {
    void fetch(`${API_URL}/usage/screens`, {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
      // events/appVersion só quando há evento: servidor antigo ignora campos extras.
      body: JSON.stringify(evs.length ? { platform: platform(), views, events: evs, appVersion: APP_BUILD_INFO.version } : { platform: platform(), views }),
    }).catch(() => { /* sem rede: perde este lote, nunca insiste */ });
  } catch { /* fetch indisponível */ }
}

/** Registra a abertura de uma tela (chamado a cada troca de rota). */
export function trackScreen(pathname: string): void {
  try {
    if (!token()) return;
    const screen = normalizeScreen(pathname);
    const now = Date.now();
    // jornada: troca de tela fecha a anterior (mesmo com o dedupe de contagem abaixo)
    if (open?.screen !== screen) {
      pushEvent(closeScreen(open, now, sessionId));
      open = { screen, enteredAt: now };
      paused = null;
    }
    // a mesma rota renderizando duas vezes seguidas (StrictMode, redirect) conta uma vez
    if (screen === last.screen && now - last.at < 1500) return;
    last = { screen, at: now };
    if (buffer.size >= MAX_BUFFER && !buffer.has(screen)) flushScreens();
    buffer.set(screen, (buffer.get(screen) ?? 0) + 1);
    if (!timer) timer = setTimeout(flushScreens, FLUSH_MS);
    listenLifecycle();
  } catch { /* medição nunca derruba a tela */ }
}

/** Só para teste. */
export function __resetScreenTracker(): void {
  buffer.clear();
  if (timer) clearTimeout(timer);
  timer = null;
  last = { screen: '', at: 0 };
  events.length = 0;
  open = null;
  paused = null;
  hiddenAt = null;
  sessionId = newSessionId();
}
export function __eventsSnapshot(): ScreenEvent[] { return [...events]; }
/** Só para teste: simula o app indo/voltando do fundo. */
export const __lifecycle = { background: () => onBackground(), foreground: () => onForeground(), sessionId: () => sessionId };
export function __bufferSnapshot(): Record<string, number> { return Object.fromEntries(buffer); }
