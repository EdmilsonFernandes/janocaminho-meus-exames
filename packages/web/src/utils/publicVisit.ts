/**
 * Visitas das páginas públicas (02/12/26): avisa o servidor que um visitante SEM login abriu a
 * landing, a calculadora, o simulador ou o cadastro — é o que alimenta "Páginas públicas" no
 * admin (antes só quem estava logado era medido).
 *
 * Privacidade: o visitante é um código aleatório guardado neste navegador. Vai só a página
 * (o servidor aceita uma lista fechada) e de onde a pessoa veio (utm ou o site de origem, sem
 * o endereço completo). Nada digitado sai daqui. Nunca derruba a página: tudo em try/catch.
 */
import { Capacitor } from '@capacitor/core';
import { API_URL } from '../config';
import { signupSource } from './signupSource';

const VID = 'dx-vid';
const SRC = 'dx-vsrc';
const sent = new Set<string>(); // uma vez por página a cada carregamento do site

/** "#/calculadora-mounjaro?x=1" → "/calculadora-mounjaro"; sem hash usa o caminho limpo da URL. */
export function pageFromLocation(hash: string, pathname: string): string {
  const raw = hash.startsWith('#/') ? hash.slice(1) : pathname;
  const p = raw.split('?')[0].toLowerCase().replace(/\/+$/, '');
  return p || '/';
}

function visitorId(): string {
  let id = localStorage.getItem(VID);
  if (!id) {
    id = (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`).slice(0, 40);
    localStorage.setItem(VID, id);
  }
  return id;
}

/** Origem da PRIMEIRA chegada nesta aba (utm ou site que mandou a pessoa); depois é navegação interna. */
function source(): string {
  let s = sessionStorage.getItem(SRC);
  if (s == null) {
    s = signupSource() || '';
    if (!s) { try { const h = document.referrer ? new URL(document.referrer).hostname : ''; s = h && h !== window.location.hostname ? h : ''; } catch { s = ''; } }
    sessionStorage.setItem(SRC, s);
  }
  return s;
}

export function trackPublicVisit(page: string): void {
  try {
    if (Capacitor.isNativePlatform()) return; // quem está no app não é visitante do site
    if (page !== '/conta-criada' && localStorage.getItem('token')) return; // logado já é medido em "Telas abertas"
    if (sent.has(page)) return;
    sent.add(page);
    void fetch(`${API_URL}/public/visit`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ visitorId: visitorId(), page, source: source() }),
    }).catch(() => { /* sem rede: a página segue normal */ });
  } catch { /* navegação privada sem armazenamento etc. */ }
}

/** Liga o contador: página atual + cada troca de rota. Chamar uma vez na abertura do site. */
export function initPublicVisits(): void {
  try {
    const hit = () => trackPublicVisit(pageFromLocation(window.location.hash, window.location.pathname));
    hit();
    window.addEventListener('hashchange', hit);
  } catch { /* */ }
}
