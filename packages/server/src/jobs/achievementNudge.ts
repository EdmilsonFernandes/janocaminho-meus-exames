// Plano de evolução (03/12/26) — aviso de conquista desbloqueada ("Marcos de cuidado").
//
// Antes a notificação de conquista só nascia quando a pessoa ABRIA /conquistas: quem desbloqueou
// longe do app (enviou o 5º exame, fechou uma semana de uso) nunca ficava sabendo — e os créditos
// ficavam parados lá. Este job avalia as conquistas uma vez por dia (regras determinísticas de
// utils/achievements.ts, sem IA) e manda UM push por conta para a conquista NOVA ainda não avisada.
//
// Regras:
//  - 09h BRT (12h UTC). No boot: se o horário já passou hoje, roda em até 5 min (deploy de tarde
//    não espera até amanhã); senão espera até as 09h.
//  - Só contas não bloqueadas, não teste, com atividade nos últimos 60 dias e que NÃO desligaram
//    o aviso (`User.achievementAlerts`).
//  - Dedupe por claim-key (notification `achievement` → data.badgeId): conquista avisada 1×.
//  - Máx. 1 push por conta por dia (dia = desde o slot das 09h BRT) — um restart não duplica.
//  - Mensal não é avisado quando o saldo já bateu o teto do mês (o resgate não pagaria).
//  - Lote pequeno por tick (50 contas, 1,5 s entre lotes): t2.micro, sem rajada de queries.
import { prisma } from '../prisma';
import { sendPushToUser } from '../utils/push';
import { evaluateUserBadges, newAchievementAlerts, notifiedAchievementKeys, achievementNudgeText, type BadgeDef } from '../utils/achievements';
import { getSettings } from '../utils/settings';

const NUDGE_UTC_HOUR = 12; // 09h BRT
const ACTIVE_WINDOW_DAYS = 60;
const BATCH_SIZE = 50;
const BATCH_GAP_MS = 1500;
const BOOT_RUN_MAX_MS = 5 * 60 * 1000;
const MAX_ACCOUNTS = 5000;

/** Lista configurada pelo admin (AppSetting badges) — undefined = padrão do código. */
const liveBadges = (): BadgeDef[] | undefined => getSettings().badges as BadgeDef[] | undefined;

/** Início do slot de hoje (12h UTC); antes das 09h BRT vale o slot de ONTEM (o "dia" do job). */
export function lastSlotStart(now: Date = new Date()): Date {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), NUDGE_UTC_HOUR, 0, 0, 0));
  return now.getTime() >= today.getTime() ? today : new Date(today.getTime() - 24 * 60 * 60 * 1000);
}

/** Quando rodar após o boot: já passou o horário → em até `max` ms (espalhado); senão → no horário. */
export function bootDelayMs(now: Date = new Date(), max: number = BOOT_RUN_MAX_MS, rand: () => number = Math.random): number {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), NUDGE_UTC_HOUR, 0, 0, 0));
  if (now.getTime() >= today.getTime()) return Math.floor(rand() * max);
  return today.getTime() - now.getTime();
}

/** Próximo slot (amanhã às 09h BRT, ou hoje se ainda não chegou). */
export function msUntilNextSlot(now: Date = new Date()): number {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), NUDGE_UTC_HOUR, 0, 0, 0));
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
}

export type NudgeOutcome = 'sent' | 'already-today' | 'nothing-new' | 'alerts-off';

/**
 * Avalia UMA conta e manda o push se houver conquista nova ainda não avisada.
 * Devolve o que decidiu (para teste/telemetria). Nunca lança para o chamado do job.
 */
export async function nudgeAchievementsFor(userId: string, now: Date = new Date()): Promise<NudgeOutcome> {
  const account = await evaluateUserBadges(userId, liveBadges());
  if (!account.achievementAlerts) return 'alerts-off';
  const rows = await prisma.notification.findMany({ where: { userId, type: 'achievement' }, select: { data: true, createdAt: true } });
  if (rows.some((r) => r.createdAt >= lastSlotStart(now))) return 'already-today';
  const notified = notifiedAchievementKeys(rows);
  const [pick] = newAchievementAlerts(account.badges, {
    balance: account.balance,
    monthlyClaimCap: Number(getSettings().grants?.monthlyClaimCap ?? 150),
    notified,
  });
  if (!pick) return 'nothing-new';
  const text = achievementNudgeText(pick);
  await sendPushToUser(userId, text.title, text.body, { type: 'achievement', badgeId: pick.claimKey, route: '/conquistas' });
  return 'sent';
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Um tick completo: todas as contas elegíveis, em lotes pequenos. Devolve o resumo (para log/teste). */
export async function runAchievementNudgeTick(now: Date = new Date()): Promise<{ eligible: number; sent: number; skipped: number; failed: number }> {
  const since = new Date(now.getTime() - ACTIVE_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const users = await prisma.user.findMany({
    where: { blocked: false, isTest: false, achievementAlerts: true, lastActiveAt: { gte: since } },
    select: { id: true },
    orderBy: { lastActiveAt: 'desc' },
    take: MAX_ACCOUNTS,
  });
  const counts = { eligible: users.length, sent: 0, skipped: 0, failed: 0 };
  for (let i = 0; i < users.length; i++) {
    if (i > 0 && i % BATCH_SIZE === 0) await sleep(BATCH_GAP_MS); // respiro entre lotes (t2.micro)
    try {
      const out = await nudgeAchievementsFor(users[i]!.id, now);
      if (out === 'sent') counts.sent++; else counts.skipped++;
    } catch (e) {
      counts.failed++;
      console.error('[achievementNudge] erro user', users[i]!.id, (e as Error).message);
    }
  }
  return counts;
}

export function startAchievementNudgeJob(): void {
  const run = async () => {
    try {
      console.log(`[achievementNudge] tick 09h BRT @ ${new Date().toISOString()}`);
      const c = await runAchievementNudgeTick();
      console.log(`[achievementNudge] elegíveis=${c.eligible} enviados=${c.sent} sem novidade=${c.skipped} erros=${c.failed}`);
    } catch (e) {
      console.error('[achievementNudge] job error:', (e as Error).message);
    }
    scheduleNext();
  };
  const scheduleNext = () => {
    const ms = msUntilNextSlot();
    console.log(`[achievementNudge] próximo disparo 09h BRT em ${Math.round(ms / 60000)} min`);
    setTimeout(run, ms);
  };
  const boot = bootDelayMs();
  console.log(`[achievementNudge] job iniciado (1×/dia 09h BRT; 1º disparo em ${Math.round(boot / 60000)} min)`);
  setTimeout(run, boot);
}
