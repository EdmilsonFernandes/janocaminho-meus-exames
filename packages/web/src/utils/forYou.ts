/**
 * "Para você" da Home (03/12/26) — escolha dos cartões. Lógica pura, testada em forYou.test.ts.
 *
 * Por quê: no estudo de uso (30 dias), 17 de 18 contas ativas abriam só a Home e os Exames; as
 * outras funções ficam três toques abaixo, em "Mais › Rotina de saúde". Aqui a função certa
 * vai até a pessoa, escolhida pelo que a conta JÁ TEM — nunca por palpite.
 *
 * Regras: no máximo 2 cartões (3 quando entra um item de urgência do servidor, ex.: reteste
 * vencido); cartão dispensado não volta por 30 dias; sem nenhuma pista, um só cartão com a
 * função mais aberta pelas outras contas (Tendências).
 *
 * Duas fontes, uma lista: os cartões do APP (mais específicos — próxima dose, peso da caneta,
 * alimentação pelo exame) vêm primeiro; depois entram os itens que o SERVIDOR calculou
 * (GET /api/preferences/home → forYou: remédios, família, reteste, diário, panorama, objetivo do
 * quiz, uso real) que não repitam o assunto dos anteriores.
 */

import type { ServerForYouItem } from './homePrefs';

/** `srv:<chave do servidor>` = cartão vindo do ranking do servidor. */
export type ForYouId = 'caneta-dose' | 'caneta-peso' | 'alimentacao' | 'perguntas' | 'radar' | 'tendencias' | `srv:${string}`;

export interface ForYouCard {
  id: ForYouId;
  title: string;
  text: string;
  to: string;
  /** Segundo cartão de um mesmo assunto usa o tom cobre, para os dois não parecerem iguais. */
  tone: 'teal' | 'copper';
  /** Barrinha de estoque (só no cartão da dose). */
  stock?: { left: number; total: number };
  /** Só nos cartões do servidor: a chave dispensável e se é urgente (saúde primeiro). */
  fromServer?: { key: string; urgency: 'high' | 'normal' };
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
/** Com um item de urgência do servidor na lista, cabe um terceiro cartão. */
export const FOR_YOU_MAX_WITH_URGENCY = 3;
const num = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const kg = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Item do servidor que fala do MESMO assunto que um cartão do app (a rota pode ser outra). */
const SERVER_SAME_SUBJECT: Readonly<Record<string, readonly ForYouId[]>> = {
  'canetas-doses': ['caneta-dose', 'caneta-peso'],
  alterados: ['alimentacao', 'perguntas'],
  'radar-hormonal': ['radar'],
};

const toServerCard = (item: ServerForYouItem): ForYouCard => ({
  id: `srv:${item.key}` as ForYouId,
  title: item.title,
  text: [item.reason, item.badge].filter(Boolean).join(' · '),
  to: item.route,
  tone: 'teal',
  fromServer: { key: item.key, urgency: item.urgency },
});

/** Ordem de prioridade: tratamento → exame alterado → hormônio → sem pista. Os cartões do app
 *  vêm primeiro; os do servidor entram depois, sem repetir assunto. */
export function pickForYou(
  ctx: ForYouContext,
  dismissed: Partial<Record<ForYouId, number>> = {},
  now = Date.now(),
  serverItems: readonly ServerForYouItem[] = [],
): ForYouCard[] {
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
  const own = all.filter(live);

  // Itens do servidor: já vêm ordenados (urgente primeiro) e sem os dispensados no servidor;
  // aqui só sai o que repete o assunto de um cartão do app, o dispensado neste aparelho e a
  // chave repetida.
  const seenKeys = new Set<string>();
  const ownRoutes = new Set(own.map((c) => c.to));
  const fromServer: ForYouCard[] = [];
  for (const item of serverItems) {
    const card = toServerCard(item);
    if (seenKeys.has(item.key) || !live(card)) continue;
    const sameSubject = own.some((c) => c.to === item.route || (SERVER_SAME_SUBJECT[item.key] ?? []).includes(c.id));
    if (sameSubject) continue;
    seenKeys.add(item.key);
    fromServer.push(card);
  }

  // Os cartões do app ocupam até 2 vagas (como na main); as vagas que sobram vão aos do servidor —
  // e com urgência do servidor abre uma 3ª. Urgente vai primeiro na fila do servidor.
  const ownTop = own.slice(0, FOR_YOU_MAX);
  const urgent = fromServer.some((c) => c.fromServer?.urgency === 'high');
  const serverQueue = [...fromServer.filter((c) => c.fromServer?.urgency === 'high'), ...fromServer.filter((c) => c.fromServer?.urgency !== 'high')];
  const room = (urgent ? FOR_YOU_MAX_WITH_URGENCY : FOR_YOU_MAX) - ownTop.length;
  const chosen = [...ownTop, ...(room > 0 ? serverQueue.slice(0, room) : [])];
  if (chosen.length) {
    // dois cartões seguidos nunca com o mesmo tom
    for (let i = 1; i < chosen.length; i++) if (chosen[i].tone === chosen[i - 1].tone) chosen[i] = { ...chosen[i], tone: chosen[i - 1].tone === 'teal' ? 'copper' : 'teal' };
    return chosen;
  }
  // sem pista (ou tudo dispensado): a função mais aberta depois dos exames — só para quem já tem exame
  const fallback: ForYouCard = { id: 'tendencias', tone: 'teal', to: '/tendencias', title: 'Veja a direção dos seus exames', text: 'Tendências mostra para onde cada resultado está indo, antes de sair da faixa.' };
  return ctx.hasExams && live(fallback) ? [fallback] : [];
}
