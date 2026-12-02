/**
 * Texto visível de uma resposta de chat (02/12/26 — rede de emergência).
 *
 * Em turno de emergência o servidor grava o AVISO FIXO no começo da resposta: é o que o app
 * antigo (que não conhece o cartão) mostra. No app novo o aviso já aparece como o cartão de
 * socorro com os botões — repeti-lo como texto poluiria a resposta. Regra: esconder só o aviso
 * fixo do início e mostrar o resto (a parte que a IA escreveu).
 *
 * Pura e testada (chatEmergency.test.ts) — usada pela tela do chat e pelo chat da tela do exame.
 */
import { emergencyGuidance, type EmergencyKind } from '@meus-exames/shared';

export function visibleChatText(text: string | undefined | null, kinds: readonly EmergencyKind[] | undefined): string {
  const t = text ?? '';
  if (!t || !kinds?.length) return t;
  const g = emergencyGuidance(kinds);
  // Só o aviso (a IA não chegou a responder) → nada a mostrar além do cartão.
  if (t === g) return '';
  // O servidor grava o aviso seguido de uma linha em branco.
  return t.startsWith(`${g}\n\n`) ? t.slice(g.length + 2) : t;
}
