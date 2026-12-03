/**
 * Máx 1 diálogo de cold-load por sessão (P1, bateria design 2026-09-05):
 * WhatsNew + GoalQuiz + NotificationPopup abriam EMPILHADOS no primeiro load
 * (até 3 modais competindo no primeiro segundo do app). Primeiro que reclama
 * abre; os outros esperam a próxima sessão — cada um já persiste o próprio
 * dismiss (localStorage), então nada se perde, só não empilha.
 * sessionStorage = escopo por aba/sessão (aba nova = nova sessão).
 */
/** No Android WebView, o sessionStorage dura dias em background — após 30 min sem usar (ou outro dia),
 *  considera-se uma nova sessão para que avisos importantes (ex.: Novidades) não fiquem bloqueados. */
export const COLD_DIALOG_TTL_MS = 30 * 60_000;

export function claimColdDialog(slot: string): boolean {
  try {
    if (sessionStorage.getItem('coldDialogWinner')) return false;
    sessionStorage.setItem('coldDialogWinner', slot);
    sessionStorage.setItem('coldDialogWinnerAt', String(Date.now()));
    return true;
  } catch {
    return true; // storage bloqueado (privado etc.): deixa abrir — não travar feature
  }
}

/** Limpa o slot se a sessão do WebView já ficou ociosa por ≥ 30 min (ou virou o dia). Retorna true se limpou. */
export function resetColdDialogIfStale(nowMs = Date.now()): boolean {
  try {
    const winner = sessionStorage.getItem('coldDialogWinner');
    if (!winner) return false;
    const at = Number(sessionStorage.getItem('coldDialogWinnerAt') || 0);
    const stale = !Number.isFinite(at) || at <= 0 || nowMs - at >= COLD_DIALOG_TTL_MS
      || new Date(at).toDateString() !== new Date(nowMs).toDateString();
    if (!stale) return false;
    sessionStorage.removeItem('coldDialogWinner');
    sessionStorage.removeItem('coldDialogWinnerAt');
    return true;
  } catch {
    return false;
  }
}

/**
 * Slot de ENGAJAMENTO por sessão (02/11/26): patrocinador e pesquisa de opinião nunca
 * aparecem na MESMA sessão (padrão inicial do dono). Quem reclama primeiro leva; o outro
 * espera a próxima sessão — ambos persistem a própria frequência no servidor, então nada
 * se perde. Independente do claimColdDialog (que serializa os modais de boot).
 */
export function claimEngagementSlot(kind: 'sponsor' | 'survey'): boolean {
  try {
    const cur = sessionStorage.getItem('engagementSlot');
    if (cur && cur !== kind) return false;
    sessionStorage.setItem('engagementSlot', kind);
    return true;
  } catch {
    return true;
  }
}

/** Só ESPIA (não reserva): quem precisa de rede antes de decidir (ex.: patrocinador busca a
 *  campanha elegível) espia primeiro e reserva só quando tem algo pra mostrar — reservar
 *  antes queimava a sessão sem anúncio e calava o convite de opinião (achado do E2E 02/11). */
export function isColdDialogFree(): boolean {
  try { return !sessionStorage.getItem('coldDialogWinner'); } catch { return true; }
}
export function isEngagementSlotFree(kind: 'sponsor' | 'survey'): boolean {
  try { const cur = sessionStorage.getItem('engagementSlot'); return !cur || cur === kind; } catch { return true; }
}
