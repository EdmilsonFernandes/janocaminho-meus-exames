// ── Destino do toque numa notificação ─────────────────────────────────────────────
// UMA regra para o servidor (carimba a rota ao criar a notificação) e para o app (recalcula
// para notificações antigas e para o toque no push do celular). Mesmo princípio do resto deste
// pacote: uma implementação só, para as duas pontas nunca divergirem.
//
// Por que existe (03/12/26, pedido do dono: "quando clica na notificação tem que levar pra tela
// em questão"): cada lugar do servidor mandava a rota com um nome diferente (`route`, `link`,
// `url`, ou nenhum) e o app só lia alguns. O toque caía na central de notificações em vez de
// abrir o exame, a consulta ou o plano.

export interface NotificationLike {
  type?: string | null;
  data?: Record<string, unknown> | null;
}

/** Telas do app para onde uma notificação pode levar (rotas da SPA, sempre começando por "/"). */
export const NOTIFICATION_ROUTES = {
  home: '/',
  exams: '/exams',
  examCreate: '/exams/create',
  reminders: '/lembretes',
  consultas: '/consultas',
  altered: '/alterados',
  evolution: '/evolucao',
  panorama: '/relatorio',
  mental: '/saude-mental',
  family: '/familia',
  hormonal: '/radar-hormonal',
  food: '/alimentacao',
  plans: '/planos',
  wallet: '/carteira',
  invite: '/indique',
  achievements: '/conquistas',
  questions: '/perguntas',
  api: '/api',
  notifications: '/notificacoes',
} as const;

/** Só rota interna da SPA: começa com "/" e o resto é caminho (nunca "//host", que seria outro site). */
const INTERNAL_ROUTE = /^\/[A-Za-z0-9_.\-/?=&%~:+@]*$/;

export function isInternalRoute(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.startsWith('/') && !v.startsWith('//') && INTERNAL_ROUTE.test(v);
}

const id = (v: unknown): string | null => {
  const s = v == null ? '' : String(v).trim();
  return s ? encodeURIComponent(s) : null;
};

/** Tipos que são registro interno do servidor (rastro, controle de nudge) e NÃO são aviso para a pessoa. */
export const INTERNAL_NOTIFICATION_TYPES: readonly string[] = ['audit', 'first_exam_deferred'];

/**
 * "Chamada" = o médico está chamando/esperando ou acabou de ficar disponível. É o ÚNICO caso em que
 * o celular toca campainha e vibra. Antes qualquer aviso com `type: 'teleconsulta'` (estorno,
 * cancelamento, transcrição pronta) fazia o celular tocar como se fosse ligação.
 */
export function isCallNotification(n: NotificationLike | null | undefined): boolean {
  const d = (n?.data ?? {}) as Record<string, unknown>;
  return d.call === '1' || d.type === 'teleconsulta_call' || d.type === 'teleconsulta_match';
}

/** Dica semanal: o tema diz de onde ela vem — a tela mais próxima é o destino do toque. */
const TIP_ROUTE: Record<string, string> = {
  hormonal: NOTIFICATION_ROUTES.hormonal,
  melhora: NOTIFICATION_ROUTES.evolution,
  atencao: NOTIFICATION_ROUTES.altered,
  cardio: NOTIFICATION_ROUTES.panorama,
  movimento: NOTIFICATION_ROUTES.evolution,
  mente: NOTIFICATION_ROUTES.mental,
  crianca: NOTIFICATION_ROUTES.family,
  'exame-velho': NOTIFICATION_ROUTES.exams,
  rotina: NOTIFICATION_ROUTES.reminders,
};

/** Aviso que fala de um exame: abre o exame; sem exame identificado, a lista de alterados. */
const examRoute = (d: Record<string, unknown>, fallback: string): string => {
  const examId = id(d.examId);
  return examId ? `/exams/${examId}/show` : fallback;
};

/**
 * Para onde o toque leva. null = não se sabe (notificação sem tipo conhecido: quem chama mostra o
 * texto inteiro, em vez de navegar para um lugar aleatório).
 *
 * Ordem: (1) rota que o servidor declarou — `route` (nome atual), `link` e `url` (nomes antigos);
 * (2) o que o tipo diz. A rota declarada ganha porque é o servidor quem sabe de onde o aviso veio.
 */
export function resolveNotificationRoute(n: NotificationLike | null | undefined): string | null {
  if (!n) return null;
  const d = (n.data ?? {}) as Record<string, unknown>;
  const type = String(d.type ?? n.type ?? '').trim();

  for (const key of ['route', 'link', 'url']) {
    if (isInternalRoute(d[key])) return d[key];
  }

  // Paciente do aviso (pode ser um dependente): as duas telas que já leem ?paciente= recebem o id.
  const patientQ = id(d.patientId) ? `?paciente=${id(d.patientId)}` : '';

  // Consultas por vídeo
  const reminderId = id(d.reminderId);
  if (reminderId && (type === 'teleconsulta' || isCallNotification(n))) return `/teleconsulta/${reminderId}`;
  if (type === 'teleconsulta_update' || type === 'teleconsulta_transcript' || type === 'teleconsulta-queue' || type === 'teleconsulta') {
    return NOTIFICATION_ROUTES.consultas;
  }

  // Alerta e dica com guia de alimentação para aquele exame
  if (d.screen === 'alimentacao') return `${NOTIFICATION_ROUTES.food}${patientQ}`;

  // Exames
  if (type === 'exam_ready' || type === 'retest' || type === 'share_exam_prompt' || type === 'exam_alert') return examRoute(d, NOTIFICATION_ROUTES.exams);
  if (type === 'first_exam' || type === 'first_exam_nudge') return NOTIFICATION_ROUTES.examCreate;
  if (type === 'email_upload_no_credits' || type === 'pix_warning' || type === 'pix_expired' || type === 'plan_expiry') return NOTIFICATION_ROUTES.plans;

  // Avisos clínicos
  if (type === 'alert' || type === 'trend') return examRoute(d, NOTIFICATION_ROUTES.altered);
  if (type === 'tip') return TIP_ROUTE[String(d.theme ?? '')] ?? NOTIFICATION_ROUTES.panorama;

  // Rotina. O plano de coleta também vira lembrete na agenda → o toque abre a agenda do paciente.
  if (type === 'reminder' || type === 'collection_checklist') return `${NOTIFICATION_ROUTES.reminders}${patientQ}`;
  if (id(d.examRequestId)) return `${NOTIFICATION_ROUTES.reminders}${patientQ}`;
  if (id(d.ticketId)) return `/suporte/${id(d.ticketId)}`;
  if (type === 'doctor_question' || id(d.questionId)) return NOTIFICATION_ROUTES.questions;

  // Atividade
  if (type === 'activity_goal' || type === 'activity_drop') return NOTIFICATION_ROUTES.evolution;
  if (type === 'streak7' || type === 'reactivate') return NOTIFICATION_ROUTES.home;

  // Conta
  if (type === 'api_access') return NOTIFICATION_ROUTES.api;
  if (type === 'achievement') return NOTIFICATION_ROUTES.achievements;
  if (type === 'referral' || type === 'indication') return NOTIFICATION_ROUTES.invite;
  if (type === 'bonus') return NOTIFICATION_ROUTES.home;
  if (type === 'cross_insight' || d.crossInsight || d.insight_id) return NOTIFICATION_ROUTES.notifications;
  // "Seu mês em saúde" (plano de evolução, 03/12/26): a lente "Mês" mora no Panorama.
  if (type === 'monthly_digest') return '/relatorio';

  // Tipo desconhecido, mas com um exame identificável: o exame é o lugar certo.
  if (id(d.examId)) return examRoute(d, NOTIFICATION_ROUTES.exams);
  return null;
}

/**
 * Carimba o destino no payload de uma notificação/push. O servidor chama antes de gravar e de
 * enviar; devolve um payload novo (não mexe no que recebeu).
 *
 * - `route`: destino, nas notificações novas e nas antigas (para as antigas quem carimba é a
 *   rota de listagem).
 * - `link`: o mesmo valor, para os app já instalados — as versões anteriores do app só liam
 *   `link`. Com isso, quem ainda não atualizou também passa a cair na tela certa.
 *
 * `fallbackType` é o tipo da notificação quando ele não vem dentro do payload (notificações
 * gravadas direto no banco, sem passar pelo envio de push).
 */
export function stampNotificationData(data?: Record<string, string> | null, fallbackType?: string | null): Record<string, string> {
  const out: Record<string, string> = { ...(data ?? {}) };
  const type = String(out.type || fallbackType || '').trim() || 'push';
  out.type = type;
  if (!isInternalRoute(out.route)) out.route = resolveNotificationRoute({ type, data: out }) ?? NOTIFICATION_ROUTES.notifications;
  if (!isInternalRoute(out.link)) out.link = out.route;
  return out;
}
