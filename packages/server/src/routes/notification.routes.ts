import { Router } from 'express';
import { prisma } from '../prisma';
import { requireAuth, AuthedRequest } from '../middleware/auth';
import { INTERNAL_NOTIFICATION_TYPES, stampNotificationData } from '@meus-exames/shared';

const router = Router();
router.use(requireAuth);

// LIST (recentes primeiro) + contagem de não lidas
//
// 03/12/26 (dono: "quando clica na notificação tem que levar pra tela em questão"):
// - `audit` (rastro de auditoria) e `first_exam_deferred` (controle do nudge) são registro interno
//   do servidor gravado nesta mesma tabela — NÃO são aviso para a pessoa. Antes apareciam na central
//   e inflavam o número do sininho.
// - Notificações criadas ANTES de o servidor carimbar o destino saem daqui com `route`/`link`
//   calculados, então as antigas também abrem na tela certa ao toque.
const VISIBLE = { type: { notIn: [...INTERNAL_NOTIFICATION_TYPES] } };

router.get('/', async (req: AuthedRequest, res, next) => {
  try {
    const [rows, unread] = await Promise.all([
      prisma.notification.findMany({ where: { userId: req.userId!, ...VISIBLE }, orderBy: { createdAt: 'desc' }, take: 50 }),
      prisma.notification.count({ where: { userId: req.userId!, read: false, ...VISIBLE } }),
    ]);
    const items = rows.map(({ data, ...n }) => ({ ...n, data: stampNotificationData(data as Record<string, string> | null, n.type) }));
    res.json({ items, unread });
  } catch (e) { next(e); }
});

// MARCAR TODAS como lidas
router.patch('/read-all', async (req: AuthedRequest, res, next) => {
  try {
    await prisma.notification.updateMany({ where: { userId: req.userId!, read: false }, data: { read: true } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// MARCAR UMA como lida (ao clicar nela). Antes só existia "marcar todas" — clicar numa notificação
// não mudava o estado, ela continuava "nova" e o badge não baixava.
router.patch('/:id/read', async (req: AuthedRequest, res, next) => {
  try {
    await prisma.notification.updateMany({ where: { id: String(req.params.id), userId: req.userId! }, data: { read: true } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

export default router;
