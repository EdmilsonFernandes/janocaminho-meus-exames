import { Router } from 'express';
import { prisma } from '../prisma';
import { requireAuth, AuthedRequest } from '../middleware/auth';
import { evaluateUserBadges, newAchievementAlerts, notifiedAchievementKeys, achievementNudgeText, type BadgeDef } from '../utils/achievements';
import { getSettings } from '../utils/settings';

const router = Router();
router.use(requireAuth);

const dayStr = (d = new Date()) => d.toISOString().slice(0, 10); // YYYY-MM-DD (UTC)

/** Lista configurada pelo admin (AppSetting badges) — undefined = padrão do código. */
const liveBadges = (): BadgeDef[] | undefined => getSettings().badges as BadgeDef[] | undefined;
/** Teto do saldo acima do qual o desafio MENSAL não paga (grants.monthlyClaimCap; admin edita live). */
const cap = (): number => Number(getSettings().grants?.monthlyClaimCap ?? 150);

/**
 * Conquistas com recompensa em CRÉDITO (gamificação). Anti-farm: tudo server-side.
 * - earned: computado do banco (exams/score/streak) — UMA avaliação (`evaluateUserBadges`) para a
 *   tela, o resgate e o aviso de conquista nova (jobs/achievementNudge).
 * - streak: atualizado só aqui (heartbeat no abre-app) — cliente não farma.
 * - resgate: 1 crédito por badge, 1x só (AchievementGrant @@unique).
 */

// POST /heartbeat — conta o dia no streak (idempotente no dia). Chamado no mount do Dashboard.
router.post('/heartbeat', async (req: AuthedRequest, res, next) => {
  try {
    const today = dayStr();
    const u = await prisma.user.findUnique({ where: { id: req.userId! }, select: { lastActiveDay: true, streakDays: true } });
    if (!u) { res.status(404).json({ error: 'Usuário não encontrado' }); return; }
    if (u.lastActiveDay === today) { res.json({ streak: u.streakDays, advanced: false }); return; }
    const yesterday = dayStr(new Date(Date.now() - 86400000));
    const streak = u.lastActiveDay === yesterday ? u.streakDays + 1 : 1;
    await prisma.user.update({ where: { id: req.userId! }, data: { lastActiveDay: today, streakDays: streak } });
    res.json({ streak, advanced: true });
  } catch (e) { next(e); }
});

// GET / — badges com estado (earned/progress/claimed/claimable) + streak + saldo + total resgatado.
// Mensais: claimed = claim-key `id:YYYY-MM` (renova sozinho a cada mês calendário).
router.get('/', async (req: AuthedRequest, res, next) => {
  try {
    const userId = req.userId!;
    const [account, grants] = await Promise.all([
      evaluateUserBadges(userId, liveBadges()),
      prisma.achievementGrant.findMany({ where: { userId }, select: { badgeId: true } }),
    ]);
    const { badges, metrics, achievementAlerts, balance } = account;

    // Aviso in-app de conquista desbloqueada (1x por claim-key — mensais avisam 1x por mês). A mesma
    // regra do job diário (`newAchievementAlerts`): quem abre a tela já encontra o aviso na central.
    if (achievementAlerts) {
      const notified = notifiedAchievementKeys(await prisma.notification.findMany({ where: { userId, type: 'achievement' }, select: { data: true } }));
      const toNotify = newAchievementAlerts(badges, { balance, monthlyClaimCap: cap(), notified });
      for (const b of toNotify) {
        const text = achievementNudgeText(b);
        await prisma.notification.create({ data: { userId, type: 'achievement', ...text, data: { badgeId: b.claimKey, route: '/conquistas' } } }).catch(() => {});
      }
    }

    const monthLabel = new Date().toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    res.json({
      badges,
      streak: metrics.streak,
      creditsClaimed: grants.length,
      creditsAvailable: badges.length,
      balance,
      achievementAlerts,
      monthLabel,
    });
  } catch (e) { next(e); }
});

// POST /claim — resgata o crédito de badges earned+!claimed (mensais: do mês corrente).
// body { badgeId? } → vazio = todas.
router.post('/claim', async (req: AuthedRequest, res, next) => {
  try {
    const userId = req.userId!;
    const wantId = req.body?.badgeId ? String(req.body.badgeId) : null;
    const { badges } = await evaluateUserBadges(userId, liveBadges());
    const targets = badges.filter((b) => b.claimable && (!wantId || b.id === wantId));

    // CAP DOS MENSAIS (auditoria 18/10): desafios mensais são "créditos do mês" — não
    // formam poupança infinita p/ uso leve. Com saldo >= cap o mensal fica claimable
    // (badge NÃO é consumido — volta a pagar quando o saldo baixar); abaixo do cap paga
    // no máximo até o cap. Permanentes NÃO são afetados. Kill-switch: admin sobe
    // grants.monthlyClaimCap p/ 999999 (settings, sem deploy).
    const claimCap = cap();
    let balance = (await prisma.user.findUnique({ where: { id: userId }, select: { credits: true } }))?.credits ?? 0;
    const granted: string[] = [];
    let monthlySkipped = 0;
    for (const b of targets) {
      const key = b.claimKey;
      let reward = b.reward;
      if (b.period === 'monthly') {
        if (balance >= claimCap) { monthlySkipped++; continue; }
        reward = Math.min(reward, claimCap - balance);
      }
      try {
        await prisma.$transaction([
          prisma.achievementGrant.create({ data: { userId, badgeId: key } }),
          prisma.user.update({ where: { id: userId }, data: { credits: { increment: reward } } }),
          prisma.creditTransaction.create({ data: { userId, delta: reward, kind: 'achievement', label: `Conquista: ${b.title}`, refId: key } }),
        ]);
        granted.push(b.id);
        balance += reward;
      } catch (e: any) {
        if (e?.code !== 'P2002') throw e; // P2002 = já resgatado entre GET e POST → ignora
      }
    }
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { credits: true } });
    res.json({ granted, count: granted.length, newBalance: u?.credits ?? 0, monthlyCapReached: monthlySkipped > 0 || undefined });
  } catch (e) { next(e); }
});

export default router;
