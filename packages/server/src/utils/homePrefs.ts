// "Para você" da Home (plano de evolução, 03/12/26) — regra DETERMINÍSTICA que decide quais telas
// ganham uma linha na Home de cada pessoa. Sem IA e sem custo: entram os sinais do banco, sai uma
// lista ordenada (urgente primeiro). A rota (routes/preferences.routes.ts) só carrega os sinais e
// chama `rankForYou`; a lógica mora aqui para ser testada sem banco.
//
// Pontuação (soma por chave; a chave aparece UMA vez):
//   urgência de saúde +60 · rotina ativa +35 · objetivo do quiz +25 · uso real até +30.
// Segurança de saúde: o item de reteste LEMBRA o prazo comum e devolve a decisão ao médico — nunca
// manda repetir exame nem cita dose (o selo da caneta é o que a própria tela Canetas e doses mostra).
import { prisma } from '../prisma';
import { SCREEN_ROUTE_TO_KEY, isPinnableRoute } from '@meus-exames/shared';
import { getRetestPlan, RETEST_SOON_DAYS } from '../analysis/retest';

export type ForYouUrgency = 'high' | 'normal';

export interface ForYouItem {
  /** Chave estável ( = chave do catálogo quando a rota é do catálogo; `retest` para o aviso de prazo). */
  key: string;
  route: string;
  title: string;
  reason: string;
  badge?: string;
  urgency: ForYouUrgency;
}

/** Tela mais aberta da conta nos últimos 30 dias, já com o peso ×2 dos últimos 7 dias. */
export interface ScreenUse { screen: string; views: number }

/** Sinais do banco — cada um só entra quando há dado de verdade (ausente = não considera). */
export interface ForYouSignals {
  glp1Active?: boolean;
  /** ISO da próxima aplicação semanal (última + 7 dias); null = tratamento sem aplicação registrada. */
  glp1NextDoseAt?: string | null;
  medicationsActive?: number;
  /** Perfis da conta (titular + dependentes). Só conta quando > 1. */
  familyProfiles?: number;
  minorDependent?: boolean;
  /** Valores fora da faixa em exame feito nos últimos 30 dias. */
  abnormalRecent?: number;
  retest?: { status: 'chegando' | 'chegou'; daysUntil: number };
  hasFoodGuide?: boolean;
  hasBodyComp?: boolean;
  hasHormoneProtocol?: boolean;
  hasMentalScreening?: boolean;
  /** Registros do diário nos últimos 14 dias. */
  diaryEntries?: number;
  extractedExams?: number;
  /** Objetivo principal do quiz de boas-vindas (answers['0'][0]). */
  quizGoal?: string | null;
  /** Já ordenada do mais aberto ao menos. */
  topScreens?: ScreenUse[];
}

export const SCORE = { urgency: 60, routine: 35, goal: 25, usageMax: 30 } as const;
export const MAX_FOR_YOU = 6;
export const MAX_SUGGESTED_PINNED = 4;
export const DAY_MS = 86_400_000;

/** Sem sinal nenhum, a Home sugere o básico de exames (nada de mobília vazia). */
export const DEFAULT_SUGGESTED_PINNED: readonly string[] = ['/exams', '/alterados', '/evolucao', '/relatorio'];
/** Chaves de rotina diária — entram primeiro na sugestão de atalhos. */
const ROUTINE_FIRST: readonly string[] = ['canetas-doses', 'medicamentos', 'familia', 'diario'];
const GOALS: readonly string[] = ['entender', 'tendencia', 'alterados', 'familia', 'consulta', 'prevencao'];

/** Nomes curtos das telas do catálogo (o servidor não tem o catálogo visual do app). */
const ROUTE_TITLES: Readonly<Record<string, string>> = {
  '/exams': 'Todos os exames', '/alterados': 'O que está alterado', '/evolucao': 'Evolução', '/tendencias': 'Tendências',
  '/linha-do-tempo': 'Linha do tempo', '/relatorio': 'Panorama da saúde', '/lembretes': 'Agenda', '/consultas': 'Minhas consultas',
  '/medicos': 'Meus médicos', '/perguntas': 'Perguntas para o médico', '/encontrar': 'Encontrar médicos', '/medicamentos': 'Remédios',
  '/medicoes': 'Peso e medições', '/composicao': 'Composição corporal', '/sinais': 'Sinais vitais', '/canetas-doses': 'Canetas e doses',
  '/diario': 'Diário de saúde', '/saude-mental': 'Saúde mental', '/alimentacao': 'Alimentação e exames', '/radar-hormonal': 'Radar hormonal',
  '/vacinas': 'Vacinas', '/conquistas': 'Marcos de cuidado', '/despesas': 'Despesas médicas', '/familia': 'Família', '/chat': 'Dr. Exame (IA)',
  '/perfil': 'Meu perfil', '/planos': 'Planos e créditos', '/carteira': 'Carteira', '/indique': 'Indique e ganhe', '/suporte': 'Falar com o suporte',
  '/faq': 'Dúvidas frequentes', '/emergencia': 'Cartão de emergência',
};

const plural = (n: number, one: string, many: string) => (Math.abs(n) === 1 ? one : many);

/** Tela que vale como atalho: fora a Home, login/cadastro, área admin e avisos. */
export function isUsefulScreen(screen: string): boolean {
  if (!screen || screen === '/') return false;
  if (screen.startsWith('/admin')) return false;
  if (/^\/(?:login|entrar|register|registro|cadastro|auth|esqueci|recuperar|reset|verificar|ativar|oauth|google|notific)/.test(screen)) return false;
  return true;
}

/** Selo da caneta: mesma conta semanal da tela Canetas e doses (última aplicação + 7 dias). */
export function glp1Badge(nextDoseAt: string | null | undefined, now = new Date()): string | undefined {
  if (!nextDoseAt) return undefined;
  const t = Date.parse(nextDoseAt);
  if (!Number.isFinite(t)) return undefined;
  const days = Math.round((t - now.getTime()) / DAY_MS);
  if (days > 0) {
    const d = new Date(t);
    return `Próxima dose: ${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' })}`;
  }
  return days === 0 ? 'Dose de hoje' : `Atrasada há ${-days} ${plural(days, 'dia', 'dias')}`;
}

/** Função PURA: sinais → até `limit` itens ordenados (maior pontuação primeiro; empate = ordem de
 *  inclusão: urgência, rotina, objetivo, uso). Chave repetida soma a pontuação e aparece uma vez. */
export function rankForYou(signals: ForYouSignals | null | undefined, opts: { limit?: number; now?: Date } = {}): ForYouItem[] {
  const limit = opts.limit ?? MAX_FOR_YOU;
  const now = opts.now ?? new Date();
  const s = signals ?? {};
  type Cand = ForYouItem & { score: number; order: number };
  const byKey = new Map<string, Cand>();
  let order = 0;
  const add = (item: ForYouItem, score: number) => {
    const cur = byKey.get(item.key);
    if (cur) { cur.score += score; return; }
    byKey.set(item.key, { ...item, score, order: order++ });
  };

  // 1) Urgência de saúde — sempre na frente (reteste só na janela de 30 dias ou já vencido).
  if (s.retest && (s.retest.status === 'chegou' || (s.retest.status === 'chegando' && s.retest.daysUntil <= RETEST_SOON_DAYS))) {
    const d = s.retest.daysUntil;
    const badge = d > 0 ? `em ${d} ${plural(d, 'dia', 'dias')}` : d === 0 ? 'vence hoje' : `venceu há ${-d} ${plural(d, 'dia', 'dias')}`;
    add({
      key: 'retest', route: '/exams/create', title: 'Hora de repetir o exame',
      reason: s.retest.status === 'chegou' ? 'O prazo comum do seu último exame chegou' : 'O prazo comum do seu exame está perto',
      badge, urgency: 'high',
    }, SCORE.urgency);
  }
  const abnormal = s.abnormalRecent ?? 0;
  if (abnormal > 0) {
    add({ key: 'alterados', route: '/alterados', title: 'O que está alterado', reason: 'Pelo seu exame dos últimos 30 dias', badge: `${abnormal} ${plural(abnormal, 'valor', 'valores')}`, urgency: 'high' }, SCORE.urgency);
  }

  // 2) Rotina ativa — o que a pessoa já usa de verdade.
  if (s.glp1Active) {
    add({ key: 'canetas-doses', route: '/canetas-doses', title: 'Canetas e doses', reason: 'Seu tratamento ativo', badge: glp1Badge(s.glp1NextDoseAt, now), urgency: 'normal' }, SCORE.routine);
  }
  const meds = s.medicationsActive ?? 0;
  if (meds > 0) {
    add({ key: 'medicamentos', route: '/medicamentos', title: 'Remédios', reason: 'Sua rotina de remédios', badge: `${meds} em uso`, urgency: 'normal' }, SCORE.routine);
  }
  const family = s.familyProfiles ?? 0;
  if (family > 1) {
    add({ key: 'familia', route: '/familia', title: 'Família', reason: 'Quem você cuida', badge: `${family} perfis`, urgency: 'normal' }, SCORE.routine);
  }
  const diary = s.diaryEntries ?? 0;
  if (diary >= 2) {
    add({ key: 'diario', route: '/diario', title: 'Diário de saúde', reason: 'Você anda anotando', badge: `${diary} ${plural(diary, 'registro', 'registros')}`, urgency: 'normal' }, SCORE.routine);
  }
  if (s.hasFoodGuide) add({ key: 'alimentacao', route: '/alimentacao', title: 'Alimentação e exames', reason: 'Seu guia alimentar está pronto', urgency: 'normal' }, SCORE.routine);
  if (s.hasBodyComp) {
    add({ key: 'composicao', route: '/composicao', title: 'Composição corporal', reason: s.glp1Active ? 'Acompanhe seu tratamento' : 'Sua bioimpedância recente', urgency: 'normal' }, SCORE.routine);
  }
  if (s.hasHormoneProtocol) add({ key: 'radar-hormonal', route: '/radar-hormonal', title: 'Radar hormonal', reason: 'Seu protocolo ativo', urgency: 'normal' }, SCORE.routine);
  if (s.hasMentalScreening) add({ key: 'saude-mental', route: '/saude-mental', title: 'Saúde mental', reason: 'Você já fez o rastreio', urgency: 'normal' }, SCORE.routine);
  if ((s.extractedExams ?? 0) >= 2) add({ key: 'relatorio', route: '/relatorio', title: 'Panorama da saúde', reason: 'Para ver tudo junto', urgency: 'normal' }, SCORE.routine);
  if (s.minorDependent) add({ key: 'vacinas', route: '/vacinas', title: 'Vacinas', reason: 'Carteira de quem você cuida', urgency: 'normal' }, SCORE.routine);

  // 3) Objetivo declarado no quiz de boas-vindas — o app cumpre o que prometeu.
  if (s.quizGoal === 'consulta') add({ key: 'perguntas', route: '/perguntas', title: 'Perguntas para o médico', reason: 'Pelo seu objetivo', urgency: 'normal' }, SCORE.goal);
  if (s.quizGoal === 'familia') add({ key: 'familia', route: '/familia', title: 'Família', reason: 'Pelo seu objetivo', urgency: 'normal' }, SCORE.goal);

  // 4) Uso real: telas mais abertas em 30 dias (peso ×2 na última semana). Só rota do catálogo —
  //    "Para você" leva a uma tela que existe, nunca a "/exams/:id/show".
  for (const u of s.topScreens ?? []) {
    if (!isPinnableRoute(u.screen) || !(u.views > 0)) continue;
    const views = Math.round(u.views);
    add({ key: SCREEN_ROUTE_TO_KEY[u.screen], route: u.screen, title: ROUTE_TITLES[u.screen] ?? u.screen, reason: 'Você usa com frequência', badge: `${views} ${plural(views, 'abertura', 'aberturas')}`, urgency: 'normal' }, Math.min(SCORE.usageMax, views));
  }

  return [...byKey.values()]
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, Math.max(0, limit))
    .map(({ score: _s, order: _o, ...item }) => item);
}

/** Atalhos sugeridos para quem ainda não fixou nada: rotina diária primeiro, depois o resto do
 *  ranking; o que faltar até `limit` vem do básico de exames. */
export function suggestPinned(signals: ForYouSignals | null | undefined, opts: { limit?: number; now?: Date } = {}): string[] {
  const limit = opts.limit ?? MAX_SUGGESTED_PINNED;
  const ranked = rankForYou(signals, { limit: 50, now: opts.now }).filter((i) => isPinnableRoute(i.route));
  const ordered = [
    ...ROUTINE_FIRST.map((k) => ranked.find((i) => i.key === k)).filter((i): i is ForYouItem => !!i),
    ...ranked.filter((i) => !ROUTINE_FIRST.includes(i.key)),
  ].map((i) => i.route);
  for (const d of DEFAULT_SUGGESTED_PINNED) if (ordered.length < limit && !ordered.includes(d)) ordered.push(d);
  return ordered.slice(0, limit);
}

/** Erro de banco = sinal ausente (tabela nova sem migration, P2021/P2022, ou fonte pendurada):
 *  "Para você" fica mais pobre nesta visita, mas a Home nunca cai por causa disso. */
async function safe<T>(p: Promise<T>, fallback: T): Promise<T> {
  try { return await p; } catch { return fallback; }
}

/** Dia "YYYY-MM-DD" em São Paulo — a mesma régua de `screen_views.day` (brDay em usage.routes.ts). */
function spDay(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
}

/** Monta os sinais do banco para o paciente selecionado (todas as leituras em paralelo, cada uma
 *  tolerante a erro). `select` explícito em toda tabela. */
export async function loadForYouSignals(userId: string, patientId: string, now = new Date()): Promise<ForYouSignals> {
  const since30 = new Date(now.getTime() - 30 * DAY_MS);
  const since180 = new Date(now.getTime() - 180 * DAY_MS);
  const since14 = new Date(now.getTime() - 14 * DAY_MS);
  const day30 = spDay(since30);
  const day7 = spDay(new Date(now.getTime() - 7 * DAY_MS));

  const [patients, glp1, medicationsActive, abnormalRecent, retest, food, bodyComp, hormone, mental, diaryEntries, extractedExams, quiz, views] = await Promise.all([
    safe(prisma.patient.findMany({ where: { ownerId: userId }, select: { dateOfBirth: true } }), []),
    safe(prisma.glp1Treatment.findUnique({ where: { patientId }, select: { data: true } }), null),
    safe(prisma.medication.count({ where: { patientId, active: true } }), 0),
    safe(prisma.examItem.count({
      where: {
        isAbnormal: true,
        exam: { patientId, status: 'EXTRACTED', OR: [{ performedAt: { gte: since30 } }, { performedAt: null, createdAt: { gte: since30 } }] },
      },
    }), 0),
    safe(getRetestPlan(patientId, now), null),
    safe(prisma.foodSummary.findUnique({ where: { patientId }, select: { id: true } }), null),
    safe(prisma.bodyComposition.count({ where: { patientId, measuredAt: { gte: since180 } } }), 0),
    safe(prisma.hormoneProtocol.findUnique({ where: { patientId }, select: { id: true } }), null),
    safe(prisma.mentalHealthScreening.count({ where: { patientId } }), 0),
    safe(prisma.dailyLog.count({ where: { patientId, date: { gte: since14 } } }), 0),
    safe(prisma.exam.count({ where: { patientId, status: 'EXTRACTED' } }), 0),
    safe(prisma.quizParticipation.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' }, select: { answers: true } }), null),
    safe(prisma.screenView.findMany({ where: { userId, day: { gte: day30 } }, select: { screen: true, views: true, day: true }, take: 1000 }), []),
  ] as const);

  // Canetas & Doses: tratamento ativo = frasco/caneta cadastrado (data.protocol); a próxima dose é
  // a última aplicação + 7 dias (a conta da própria tela).
  const data = (glp1?.data ?? null) as { protocol?: unknown; log?: Array<{ takenAt?: unknown }> } | null;
  const glp1Active = !!data?.protocol && typeof data.protocol === 'object';
  const log = Array.isArray(data?.log) ? data.log : [];
  let lastTaken = 0;
  for (const l of log) {
    const t = typeof l?.takenAt === 'string' ? Date.parse(l.takenAt) : NaN;
    if (Number.isFinite(t) && t > lastTaken) lastTaken = t;
  }

  const answers = (quiz?.answers ?? null) as Record<string, unknown> | null;
  const goals = answers?.['0'];
  const quizGoal = Array.isArray(goals) && typeof goals[0] === 'string' && GOALS.includes(goals[0]) ? goals[0] : null;

  // Uso real: soma dos últimos 30 dias; a última semana conta em dobro.
  const sum = new Map<string, number>();
  for (const v of views) {
    if (!isUsefulScreen(v.screen)) continue;
    const w = v.day >= day7 ? 2 : 1;
    sum.set(v.screen, (sum.get(v.screen) ?? 0) + v.views * w);
  }
  const topScreens = [...sum.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([screen, views]) => ({ screen, views }));

  const adultHorizon = new Date(now.getTime());
  adultHorizon.setFullYear(adultHorizon.getFullYear() - 18);

  return {
    glp1Active,
    glp1NextDoseAt: glp1Active && lastTaken ? new Date(lastTaken + 7 * DAY_MS).toISOString() : null,
    medicationsActive,
    familyProfiles: patients.length,
    minorDependent: patients.some((p) => p.dateOfBirth != null && p.dateOfBirth > adultHorizon),
    abnormalRecent,
    retest: retest && retest.status !== 'longe' ? { status: retest.status, daysUntil: retest.daysUntil } : undefined,
    hasFoodGuide: !!food,
    hasBodyComp: bodyComp > 0 || glp1Active,
    hasHormoneProtocol: !!hormone,
    hasMentalScreening: mental > 0,
    diaryEntries,
    extractedExams,
    quizGoal,
    topScreens,
  };
}
