/**
 * Decisão PURA do handler de voltar do Android (Capacitor `backButton`).
 * Extraída de App.tsx para ser testável deterministicamente — o handler native
 * só consegue ser exercitado de verdade num device/emulador (o gesto que FECHA
 * o app é comportamento do OS, não reprodutível em browser). Mas a LÓGICA de
 * "o que fazer ao voltar" é JS puro e vive aqui.
 *
 * Sinal confiável de "dá pra voltar no app": window.history.state.idx (índice
 * REAL do histórico do react-router, que DIMINUI ao voltar). NUNCA usar
 * window.history.length — ele só cresce; após a 1ª navegação fica travado em >1
 * e history.back() no índice 0 do WebView SAÍA do app no gesto de voltar.
 */
export type BackAction = 'back' | 'go-home' | 'stay';

export function decideBackAction(opts: {
  historyState: { idx?: number } | null;
  pathname: string;
  inAppStackLength: number;
}): BackAction {
  const { historyState, pathname, inAppStackLength } = opts;
  const routerIdx = historyState && typeof historyState.idx === 'number' ? historyState.idx : null;
  // idx é nulo só antes da 1ª navegação (estado inicial) — aí o fallback é a pilha própria.
  const canGoBack = routerIdx != null ? routerIdx > 0 : inAppStackLength > 1;
  if (canGoBack) return 'back'; // volta no histórico IN-APP (nunca sai do app)
  if (pathname !== '/' && pathname !== '') return 'go-home'; // deep-link sem histórico → dashboard
  return 'stay'; // raiz: engole o back (sai só pelo botão home do Android)
}

/**
 * Botão "← Voltar" do topo (evolução 03/12, NAV): a MESMA regra do gesto do Android, para os dois
 * nunca divergirem. O botão só aparece fora da Home, então "stay" (que lá significa engoler o back)
 * aqui vira "home". Antes o botão usava `window.history.length > 1` — que só cresce: depois da
 * 1ª navegação ele mandava `navigate(-1)` no índice 0 e a seta saía do app no navegador.
 */
export type TopBarBackAction = 'back' | 'home';
export function topBarBackAction(opts: Parameters<typeof decideBackAction>[0]): TopBarBackAction {
  return decideBackAction(opts) === 'back' ? 'back' : 'home';
}

/** O mínimo de um elemento de overlay que `closeTopModal` usa (DOM real ou de teste). */
type ModalLike = Pick<Element, 'getAttribute' | 'dispatchEvent'> & {
  classList: { contains(c: string): boolean };
  hasAttribute?: (a: string) => boolean;
};
type OverlayDoc = { querySelectorAll(sel: string): ArrayLike<ModalLike> };

/**
 * Overlays que o Voltar fecha: os modais do MUI (Dialog, Menu, Popover) E os popups do ReUI/Base UI
 * (diálogo, alerta, folha, menu, popover, select). Os popups do Base UI só entram no DOM enquanto estão
 * abertos — ou animando o fechamento, marcados com `data-closed` — então a presença já diz que estão
 * abertos. Tooltip fica de fora (não é overlay). Sem esta lista o Voltar fechava a TELA por baixo de uma
 * folha do ReUI (medido no emulador em 04/12/26: montador de pedido fechava junto com a ficha).
 */
export const OVERLAY_SELECTOR = [
  '.MuiModal-root',
  '[data-slot="dialog-content"]',
  '[data-slot="alert-dialog-content"]',
  '[data-slot="sheet-content"]',
  '[data-slot="dropdown-menu-content"]',
  '[data-slot="dropdown-menu-sub-content"]',
  '[data-slot="popover-content"]',
  '[data-slot="select-content"]',
].join(',');

function openOverlays(doc: OverlayDoc): ModalLike[] {
  return Array.from(doc.querySelectorAll(OVERLAY_SELECTOR)).filter(
    (m) => !m.classList.contains('MuiModal-hidden') && m.getAttribute('aria-hidden') !== 'true' && !m.hasAttribute?.('data-closed'),
  );
}

/** Há algum overlay aberto? (telas que interceptam o `app:back` usam para deixar o handler central fechá-lo.) */
export function hasOpenOverlay(doc: OverlayDoc = document): boolean {
  return openOverlays(doc).length > 0;
}

/**
 * Voltar com diálogo aberto (27/11/26, confirmado no Android): o Voltar mudava a tela POR BAIXO e
 * o diálogo (ex.: pagamento PIX) continuava aberto por cima. No Android o Voltar fecha primeiro o
 * que está no topo. Aqui: acha o overlay mais de cima (modal do MUI ou popup do ReUI/Base UI) e manda o
 * mesmo "Esc" que o teclado mandaria — quem fecha é o próprio componente, pelas regras dele. Se ele não
 * aceitar fechar assim, o Voltar é engolido (nunca navega por baixo de um diálogo).
 * Devolve true quando havia um overlay aberto.
 */
export function closeTopModal(
  doc: OverlayDoc = document,
  makeEscape: () => Event = () => new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
): boolean {
  const open = openOverlays(doc);
  const top = open[open.length - 1];
  if (!top) return false;
  top.dispatchEvent(makeEscape());
  return true;
}
