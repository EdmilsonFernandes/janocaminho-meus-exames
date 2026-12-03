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

// ORIGEM DO RETORNO (03/12/26): POST /notifications/:id/opened grava `openedAt` quando a pessoa
// ABRE o aviso. `read` sozinho não distinguia quem voltou por causa de um aviso de quem só
// limpou a lista ("marcar todas").
describe('POST /notifications/:id/opened — origem do retorno', () => {
  const criar = (userId: string, title: string) =>
    prisma.notification.create({ data: { userId, type: 'alert', title, body: '…' }, select: { id: true } });
  const abrir = (token: string, id: string) => api().post(`/api/notifications/${id}/opened`).set(authHeader(token));

  it('marca openedAt + read na 1ª abertura; repetir NÃO troca o openedAt (idempotente)', async () => {
    await resetDb();
    const u = await createUser();
    const n = await criar(u.user.id, 'Aviso A');
    const r1 = await abrir(u.token, n.id);
    expect(r1.status).toBe(200);
    const dep = await prisma.notification.findUniqueOrThrow({ where: { id: n.id } });
    expect(dep.read).toBe(true);
    expect(dep.openedAt).toBeInstanceOf(Date);

    // Volta no tempo e abre de novo: a PRIMEIRA abertura é a que fica.
    const primeira = new Date('2026-12-01T12:00:00Z');
    await prisma.notification.update({ where: { id: n.id }, data: { openedAt: primeira } });
    const r2 = await abrir(u.token, n.id);
    expect(r2.status).toBe(200);
    const deNovo = await prisma.notification.findUniqueOrThrow({ where: { id: n.id } });
    expect(deNovo.openedAt?.getTime()).toBe(primeira.getTime());
  });

  it('não marca a notificação de outro usuário (dono only), sem revelar existência', async () => {
    await resetDb();
    const dono = await createUser();
    const outro = await createUser();
    const n = await criar(dono.user.id, 'Aviso do dono');
    const r = await abrir(outro.token, n.id);
    expect(r.status).toBe(200);
    const row = await prisma.notification.findUniqueOrThrow({ where: { id: n.id } });
    expect(row.openedAt).toBeNull();
    expect(row.read).toBe(false);
  });

  it('"marcar todas como lidas" NÃO grava openedAt (só read)', async () => {
    await resetDb();
    const u = await createUser();
    const [a, b] = await Promise.all([criar(u.user.id, 'A'), criar(u.user.id, 'B')]);
    const r = await api().patch('/api/notifications/read-all').set(authHeader(u.token));
    expect(r.status).toBe(200);
    const rows = await prisma.notification.findMany({ where: { userId: u.user.id } });
    expect(rows.every((x) => x.read && x.openedAt == null)).toBe(true);
    expect(rows).toHaveLength(2);
    void a; void b;
  });

  it('PATCH /:id/read continua sem gravar openedAt', async () => {
    await resetDb();
    const u = await createUser();
    const n = await criar(u.user.id, 'Só leitura');
    await api().patch(`/api/notifications/${n.id}/read`).set(authHeader(u.token));
    const row = await prisma.notification.findUniqueOrThrow({ where: { id: n.id } });
    expect(row.read).toBe(true);
    expect(row.openedAt).toBeNull();
  });
});
