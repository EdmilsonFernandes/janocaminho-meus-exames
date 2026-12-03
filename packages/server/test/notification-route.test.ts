// NOTIFICAÇÃO → TELA CERTA (03/12/26, pedido do dono: "quando clica na notificação tem que levar pra
// tela em questão; se falar de exame, levar pra rota do exame").
//
// O que o SERVIDOR entrega:
//  1. toda notificação que passa pelo envio de push sai com o destino carimbado (`route` + `link`);
//  2. destino de outro site, enviado por engano numa campanha, não chega ao app;
//  3. registro interno do servidor (auditoria, controle de nudge) não aparece na central nem no sino;
//  4. notificação antiga, gravada sem destino, ganha o destino na hora da listagem.
// A regra em si (tipo → tela) está em src/utils/notificationRoute.test.ts.
import { describe, it, expect } from 'vitest';
import { api, authHeader, createUser, resetDb } from './helpers';
import { prisma } from '../src/prisma';
import { sendPushToUser } from '../src/utils/push';

const enviar = (userId: string, title: string, body: string, data?: Record<string, string>) => sendPushToUser(userId, title, body, data);

async function listar(token: string) {
  const r = await api().get('/api/notifications').set(authHeader(token));
  expect(r.status).toBe(200);
  return { ...r.body, porTitulo: Object.fromEntries((r.body.items as any[]).map((n) => [n.title, n])) };
}

describe('servidor carimba o destino da notificação', () => {
  it('tudo que passa pelo envio de push sai com route e link (o app antigo só lê link)', async () => {
    await resetDb();
    const u = await createUser();
    await enviar(u.user.id, 'Meta batida', '…', { type: 'activity_goal', route: '/evolucao' });
    await enviar(u.user.id, 'Exame pronto', '…', { type: 'exam_ready', examId: 'e1', patientId: u.patient.id });
    await enviar(u.user.id, 'Na fila', '…', { type: 'teleconsulta-queue' });
    await enviar(u.user.id, 'Dica', '…', { type: 'tip', theme: 'hormonal', patientId: u.patient.id });

    const { porTitulo } = await listar(u.token);
    expect(porTitulo['Meta batida'].data).toMatchObject({ route: '/evolucao', link: '/evolucao' });
    expect(porTitulo['Exame pronto'].data).toMatchObject({ route: '/exams/e1/show', link: '/exams/e1/show', examId: 'e1', patientId: u.patient.id });
    expect(porTitulo['Na fila'].data).toMatchObject({ route: '/consultas', link: '/consultas' });
    expect(porTitulo['Dica'].data).toMatchObject({ route: '/radar-hormonal', link: '/radar-hormonal' });

    // O destino fica GRAVADO junto (o push sai com o mesmo payload da notificação).
    const salvo = await prisma.notification.findFirstOrThrow({ where: { userId: u.user.id, title: 'Exame pronto' } });
    expect(salvo.type).toBe('exam_ready');
    expect((salvo.data as any).route).toBe('/exams/e1/show');
  });

  it('destino de outro site enviado por engano não chega ao app', async () => {
    await resetDb();
    const u = await createUser();
    await enviar(u.user.id, 'Campanha', '…', { type: 'manual_push', route: '//evil.com' });
    const { items } = await listar(u.token);
    expect(items[0].data.route).toBe('/notificacoes');
    expect(JSON.stringify(items[0].data)).not.toContain('evil');
  });

  it('registro interno do servidor não aparece na central nem conta no sino', async () => {
    await resetDb();
    const u = await createUser();
    await prisma.notification.createMany({
      data: [
        { userId: u.user.id, type: 'audit', title: 'EXAM_VIEW', body: 'Paciente: x | IP: 1.1.1.1' },
        { userId: u.user.id, type: 'first_exam_deferred', title: 'Retorno agendado', body: 'interno' },
        { userId: u.user.id, type: 'exam_ready', title: 'Exame pronto', body: '…' },
      ],
    });
    const { items, unread } = await listar(u.token);
    expect(items.map((n: any) => n.title)).toEqual(['Exame pronto']);
    expect(unread).toBe(1);
  });

  it('notificação antiga (gravada sem destino) ganha o destino na listagem, sem alterar o banco', async () => {
    await resetDb();
    const u = await createUser();
    await createUser(); // outra conta: nada dela pode vazar
    await prisma.notification.create({ data: { userId: u.user.id, type: 'achievement', title: 'Conquista', body: '…', data: { badgeId: 'b1' } } });
    await prisma.notification.create({ data: { userId: u.user.id, type: 'referral', title: 'Você indicou e ganhou!', body: '…' } });
    await prisma.notification.create({ data: { userId: u.user.id, type: 'alert', title: 'Valor precisa de atenção', body: '…', data: { examId: 'e7', patientId: u.patient.id } } });

    const { porTitulo } = await listar(u.token);
    expect(Object.keys(porTitulo)).toHaveLength(3);
    expect(porTitulo['Conquista'].data).toMatchObject({ badgeId: 'b1', route: '/conquistas', link: '/conquistas' });
    expect(porTitulo['Você indicou e ganhou!'].data).toMatchObject({ route: '/indique', link: '/indique' });
    expect(porTitulo['Valor precisa de atenção'].data).toMatchObject({ route: '/exams/e7/show', link: '/exams/e7/show' });

    const cru = await prisma.notification.findFirstOrThrow({ where: { title: 'Conquista' } });
    expect((cru.data as any).route).toBeUndefined();
  });
});
