/**
 * "Para você" da Home (03/12/26) — escolha dos cartões. Lógica pura, testada em forYou.test.ts.
 *
 * Por quê: no estudo de uso (30 dias), 17 de 18 contas ativas abriam só a Home e os Exames; as
 * outras funções ficam três toques abaixo, em "Mais › Rotina de saúde". Aqui a função certa
 * vai até a pessoa, escolhida pelo que a conta JÁ TEM — nunca por palpite.
 *
 * Regras: no máximo 2 cartões; cartão dispensado não volta por 30 dias; sem nenhuma pista,
 * um só cartão com a função mais aberta pelas outras contas (Tendências).
 */

export type ForYouId = 'caneta-dose' | 'caneta-peso' | 'alimentacao' | 'perguntas' | 'radar' | 'tendencias';

export interface ForYouCard {
  id: ForYouId;
  title: string;
  text: string;
  to: string;
  /** Segundo cartão de um mesmo assunto usa o tom cobre, para os dois não parecerem iguais. */
  tone: 'teal' | 'copper';
  /** Barrinha de estoque (só no cartão da dose). */
  stock?: { left: number; total: number };
}

export interface ForYouContext {
  /** Tratamento ativo em Canetas & Doses. */
  treatment?: { drugName: string; doseMg: number; howTo: string; daysToNext: number; dosesLeft: number; dosesTotal: number } | null;
  /** Variação de peso desde o começo do tratamento (kg, negativo = perdeu). */
  weight?: { deltaKg: number | null; fromKg?: number; toKg?: number; days?: number; hasAny: boolean } | null;
  /** Valores fora da faixa no último retrato (importantes + moderados). */
  abnormal: number;
  /** Tem hormônio cadastrado em Medicamentos. */
  hormone: boolean;
  /** A conta tem exame. */
  hasExams: boolean;
}

export const FOR_YOU_SNOOZE_MS = 30 * 86_400_000;
export const FOR_YOU_MAX = 2;
const num = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const kg = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Ordem de prioridade: tratamento → exame alterado → hormônio → sem pista. */
export function pickForYou(ctx: ForYouContext, dismissed: Partial<Record<ForYouId, number>> = {}, now = Date.now()): ForYouCard[] {
  const all: ForYouCard[] = [];
  const t = ctx.treatment;
  if (t) {
    const when = t.daysToNext <= 0 ? (t.daysToNext === 0 ? 'Hoje é dia de aplicar' : `Dose atrasada há ${-t.daysToNext} ${t.daysToNext === -1 ? 'dia' : 'dias'}`) : t.daysToNext === 1 ? 'Próxima dose amanhã' : `Próxima dose em ${t.daysToNext} dias`;
    all.push({
      id: 'caneta-dose', tone: 'teal', to: '/canetas-doses', title: when,
      text: `${t.drugName} ${num(t.doseMg)} mg · ${t.howTo.replace(/ na seringa$/, '')} · ${t.dosesLeft === 0 ? 'frasco no fim' : `restam ${t.dosesLeft} de ${t.dosesTotal} doses`}`,
      stock: { left: t.dosesLeft, total: t.dosesTotal },
    });
    const w = ctx.weight;
    if (w?.deltaKg != null && w.fromKg != null && w.toKg != null) {
      all.push({
        id: 'caneta-peso', tone: 'copper', to: '/canetas-doses',
        title: w.deltaKg === 0 ? 'Peso estável desde o começo' : `${w.deltaKg < 0 ? '−' : '+'}${kg(Math.abs(w.deltaKg))} kg desde o começo`,
        text: `${kg(w.fromKg)} kg → ${kg(w.toKg)} kg em ${w.days ?? 0} dias. Registre o peso de hoje.`,
      });
    } else {
      all.push({ id: 'caneta-peso', tone: 'copper', to: '/canetas-doses', title: 'Acompanhe o seu peso', text: w?.hasAny ? 'Registre mais uma medida para ver a evolução ao lado das aplicações.' : 'Registre o peso de hoje e veja a evolução ao lado de cada aplicação.' });
    }
  }
  if (ctx.abnormal > 0) {
    all.push({ id: 'alimentacao', tone: 'teal', to: '/alimentacao', title: 'O que comer pelo seu exame', text: `${ctx.abnormal} ${ctx.abnormal === 1 ? 'resultado está' : 'resultados estão'} fora da faixa: veja os alimentos que conversam com isso.` });
    all.push({ id: 'perguntas', tone: 'copper', to: '/perguntas', title: 'Perguntas para o seu médico', text: 'Prontas a partir dos pontos de atenção do seu último exame.' });
  }
  if (ctx.hormone) all.push({ id: 'radar', tone: 'teal', to: '/radar-hormonal', title: 'Seu hormônio entre as aplicações', text: 'Veja o pico e o vale e em que ponto da curva você colheu o exame.' });

  const live = (c: ForYouCard) => !(dismissed[c.id] && now - dismissed[c.id]! < FOR_YOU_SNOOZE_MS);
  const chosen = all.filter(live).slice(0, FOR_YOU_MAX);
  if (chosen.length) {
    // dois cartões seguidos nunca com o mesmo tom
    if (chosen.length === 2 && chosen[0].tone === chosen[1].tone) chosen[1] = { ...chosen[1], tone: chosen[0].tone === 'teal' ? 'copper' : 'teal' };
    return chosen;
  }
  // sem pista (ou tudo dispensado): a função mais aberta depois dos exames — só para quem já tem exame
  const fallback: ForYouCard = { id: 'tendencias', tone: 'teal', to: '/tendencias', title: 'Veja a direção dos seus exames', text: 'Tendências mostra para onde cada resultado está indo, antes de sair da faixa.' };
  return ctx.hasExams && live(fallback) ? [fallback] : [];
}
