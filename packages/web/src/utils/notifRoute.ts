// Deep-link de notificação -> tela certa.
//
// 03/12/26 (dono: "quando clica na notificação tem que levar pra tela em questão; se falar de exame,
// levar pra rota do exame"): a regra passou a ser UMA só, no pacote compartilhado
// (`resolveNotificationRoute`, em packages/shared). O servidor carimba o destino (`route`) ao criar
// a notificação, e o app recalcula o mesmo caminho para as notificações mais antigas. Aqui ficam
// só as particularidades da tela.
import { resolveNotificationRoute } from '@meus-exames/shared';

/** Para onde o toque leva. null = não se sabe (quem chama mostra o texto inteiro em vez de navegar). */
export function notifRoute(n: any): string | null {
  if (!n) return null;
  const d = n.data || {};
  // Cruzamento clínico: o conteúdo abre numa folha por cima da central de avisos — o toque leva até lá.
  if (d.type === 'cross_insight' || d.crossInsight || d.insight_id) return '/notificacoes';
  const r = resolveNotificationRoute({ type: n.type ?? d.type, data: d });
  if (r) return r;
  // Notificações antigas, sem tipo nem destino: o texto diz de onde vêm.
  if (n.title?.includes('PIX') || n.body?.includes('PIX')) return '/carteira';
  if (n.title?.includes('Indique') || n.body?.includes('Indique')) return '/indique';
  return null;
}

/** Chamada de vídeo (o médico está chamando): é o único caso que toca campainha e mostra "Atender". */
export { isCallNotification } from '@meus-exames/shared';
