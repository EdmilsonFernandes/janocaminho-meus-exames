// RETENÇÃO DE 30 DIAS NO ADMIN (02/12/26) — /admin/feature-usage → presence.d30.
// O admin já media quem voltou no dia +1 e na 1ª semana (D1/D7, cadastros dos últimos 30 dias).
// Faltava o número que diz se a pessoa virou usuária: quem VOLTOU ENTRE O 2º E O 31º DIA, entre os
// cadastros com 31 a 180 dias (a janela do mês já fechou para todos eles).
import { describe, it, expect } from 'vitest';
import bcrypt from 'bcryptjs';
import { api, authHeader, createUser, mintToken, resetDb } from './helpers';
import { prisma } from '../src/prisma';

async function createAdmin() {
  const passwordHash = await bcrypt.hash('senha123', 10);
  const row = await prisma.user.create({ data: { email: `admin-${Date.now().toString(36)}@exemplo.com`, name: 'Admin Teste', passwordHash, role: 'ADMIN', credits: 0, emailVerified: true } });
  return { id: row.id, token: mintToken(row.id) };
}

const DIA = 86400000;
const diasAtras = (n: number) => new Date(Date.now() - n * DIA);

/** Move o cadastro para o passado e, se pedido, registra um login X dias depois do cadastro. */
async function cadastroDe(userId: string, idadeDias: number, loginAposDias?: number) {
  await prisma.user.update({ where: { id: userId }, data: { createdAt: diasAtras(idadeDias) } });
  if (loginAposDias != null) {
    await prisma.auditLog.create({
      data: { actorType: 'USER', actorId: userId, action: 'LOGIN_SUCCESS', createdAt: diasAtras(idadeDias - loginAposDias) },
    });
  }
}

describe('Admin /feature-usage — retenção de 30 dias (presence.d30)', () => {
  // resetDb DENTRO de cada teste (não em beforeEach): em máquina lenta o truncate passa dos 10 s
  // do timeout de hook; dentro do teste valem os 20 s padrão.
  it('conta quem voltou entre o 2º e o 31º dia, só entre cadastros com 31 a 180 dias', async () => {
    await resetDb();
    // VOLTOU no mês: cadastro há 60 dias, login 10 dias depois do cadastro.
    const voltou = await createUser();
    await cadastroDe(voltou.user.id, 60, 10);
    // Nunca entrou depois do cadastro.
    const sumiu = await createUser();
    await cadastroDe(sumiu.user.id, 60);
    // Só entrou nas primeiras 24h (é retorno de D1, não do mês).
    const soNoPrimeiroDia = await createUser();
    await cadastroDe(soNoPrimeiroDia.user.id, 60, 0.5);
    // Só voltou depois da janela (40 dias depois do cadastro).
    const tarde = await createUser();
    await cadastroDe(tarde.user.id, 100, 40);
    // Cadastro novo demais (10 dias): ainda não teve tempo de completar o mês — fica fora da população.
    const novo = await createUser();
    await cadastroDe(novo.user.id, 10, 5);
    // Cadastro antigo demais (200 dias): fora da janela de 180 dias.
    const antigo = await createUser();
    await cadastroDe(antigo.user.id, 200, 10);

    const admin = await createAdmin();
    const r = await api().get('/api/admin/feature-usage').set(authHeader(admin.token));
    expect(r.status).toBe(200);
    expect(r.body.presence.d30).toEqual({ total: 4, voltou: 1 });
    // D1 e D7 continuam como eram: a população deles é a dos cadastros dos últimos 30 dias (só o
    // "novo"). O login dele, 5 dias depois do cadastro, conta na 1ª semana e não no dia +1.
    expect(r.body.presence.d1).toEqual({ total: 1, voltou: 0 });
    expect(r.body.presence.d7).toEqual({ total: 1, voltou: 1 });
  });

  it('sem cadastro na faixa: zera sem quebrar', async () => {
    await resetDb();
    const admin = await createAdmin();
    const r = await api().get('/api/admin/feature-usage').set(authHeader(admin.token));
    expect(r.status).toBe(200);
    expect(r.body.presence.d30).toEqual({ total: 0, voltou: 0 });
  });
});
