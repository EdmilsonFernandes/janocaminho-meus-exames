/**
 * MEDIÇÃO DO DESVIO (30/11/26, pedido do dono) — parte pura do cartão do admin: as frases que resumem o
 * funil "veio documento que não é exame → a pessoa aceitou / tirou da lista → enviou um exame depois".
 * O cartão em si (DetourStatsCard.tsx) precisa de rede e da folha de estilo do admin; fica para o navegador.
 */
import type { DetourStats } from './detourStatsTypes';

const plural = (n: number, um: string, varios: string) => (n === 1 ? um : varios);

/** "67%" ou "—" quando não há denominador (0 de 0 não é 0%). */
export const pctText = (n: number, of: number): string => (of > 0 ? `${Math.round((n / of) * 100)}%` : '—');

/** A frase de cima do cartão: a conclusão antes dos números. */
export function detourHeadline(t: Pick<DetourStats, 'totals'> & Pick<Partial<DetourStats>, 'untyped'>): string {
  const { documents, applied, acceptancePct } = t.totals;
  if (documents === 0) {
    const untyped = t.untyped ?? 0;
    return untyped > 0
      ? `${untyped} ${plural(untyped, 'envio foi recusado', 'envios foram recusados')} por não ser exame, mas sem tipo reconhecido: ${plural(untyped, 'esse segue', 'esses seguem')} como falha comum.`
      : 'Ainda não veio documento que não é exame neste período.';
  }
  return `${applied} de ${documents} ${plural(documents, 'documento que não era exame virou', 'documentos que não eram exame viraram')} algo útil (${acceptancePct}%).`;
}

/** "De 4 pessoas que aceitaram, 2 enviaram um exame depois (50%)." */
export function afterLine(people: number, later: number, who: 'aceitaram' | 'tiraram da lista'): string {
  const verbo = who === 'aceitaram' ? 'que aceitaram' : 'que tiraram da lista';
  if (people === 0) return `Ninguém ${who === 'aceitaram' ? 'aceitou' : 'tirou da lista'} ainda.`;
  return `De ${people} ${plural(people, 'pessoa', 'pessoas')} ${verbo}, ${later} ${plural(later, 'enviou', 'enviaram')} um exame depois (${pctText(later, people)}).`;
}

/** Uma linha por tipo: "2 viraram algo útil · 1 tirou da lista". */
export function kindLine(k: Pick<DetourStats['byKind'][number], 'applied' | 'dismissed' | 'pending'>): string {
  const parts: string[] = [];
  if (k.applied > 0) parts.push(`${k.applied} ${plural(k.applied, 'virou', 'viraram')} algo útil`);
  if (k.dismissed > 0) parts.push(`${k.dismissed} ${plural(k.dismissed, 'tirou', 'tiraram')} da lista`);
  if (k.pending > 0) parts.push(`${k.pending} sem resposta`);
  return parts.join(' · ');
}
