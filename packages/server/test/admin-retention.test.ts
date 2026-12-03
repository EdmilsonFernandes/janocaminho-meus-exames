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

// RETENÇÃO MEDIDA CERTO (03/12/26) — "voltou" é ATIVIDADE no dia-alvo, não só login.
// O app renova a sessão sozinho (token deslizante), então quem volta todo dia pelo celular nunca
// gera LOGIN_SUCCESS e ficava fora da conta. Contam agora: screen_views (por dia de São Paulo),
// screen_events (com hora exata) e o login.
describe('Admin /feature-usage — D1/D7/D30 contam atividade (app renova a sessão sozinho)', () => {
  /** Dia de São Paulo (YYYY-MM-DD) de um instante. */
  const brDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const cadastroHaDias = async (userId: string, n: number) => prisma.user.update({ where: { id: userId }, data: { createdAt: diasAtras(n) } });
  const view = (userId: string, at: Date, screen = '/evolucao') =>
    prisma.screenView.create({ data: { userId, screen, day: brDay(at) }, select: { id: true } });
  const evento = (userId: string, at: Date) =>
    prisma.screenEvent.create({ data: { userId, sessionId: 'sess-test-1', screen: '/relatorio', enteredAt: at, durationMs: 1200 }, select: { id: true } });

  it('quem só tem screen_views no dia-alvo (nenhum login) conta como "voltou" em D30', async () => {
    await resetDb();
    // Sem push de login: só abriu telas 10 dias depois do cadastro (sessão renovada sozinha).
    const soView = await createUser();
    await cadastroHaDias(soView.user.id, 60);
    await view(soView.user.id, diasAtras(50));
    // Nunca abriu nada depois do cadastro.
    const sumiu = await createUser();
    await cadastroHaDias(sumiu.user.id, 60);
    const admin = await createAdmin();
    const r = await api().get('/api/admin/feature-usage').set(authHeader(admin.token));
    expect(r.body.presence.d30).toEqual({ total: 2, voltou: 1 });
    expect(r.body.presence.d7).toEqual({ total: 0, voltou: 0 }); // cadastros de 60 dias ficam fora do D7
  });

  it('abertura no DIA DO CADASTRO não é retorno (é a própria sessão de cadastro); o dia seguinte é', async () => {
    await resetDb();
    const admin = await createAdmin();
    // Cadastro às 10h de São Paulo; abriu o app no mesmo dia e no dia seguinte → D1 conta 1.
    const base = diasAtras(5);
    const voltouAmanha = await createUser();
    await prisma.user.update({ where: { id: voltouAmanha.user.id }, data: { createdAt: base } });
    await view(voltouAmanha.user.id, base); // dia +0
    await view(voltouAmanha.user.id, new Date(base.getTime() + 30 * 3600_000)); // dia +1 (dentro de 20h–48h)
    // Só abriu no dia do cadastro, nunca mais.
    const soNoDia0 = await createUser();
    await prisma.user.update({ where: { id: soNoDia0.user.id }, data: { createdAt: base } });
    await view(soNoDia0.user.id, base, '/exams');
    const r = await api().get('/api/admin/feature-usage').set(authHeader(admin.token));
    expect(r.body.presence.d1).toEqual({ total: 2, voltou: 1 });
  });

  it('screen_events (hora exata) também conta, respeitando a janela', async () => {
    await resetDb();
    const base = diasAtras(5);
    const u = await createUser();
    await prisma.user.update({ where: { id: u.user.id }, data: { createdAt: base } });
    // Atividade 30h depois do cadastro: dentro de 20h–48h (D1) e de 24h–8d (D7).
    await evento(u.user.id, new Date(base.getTime() + 30 * 3600_000));
    const fora = await createUser();
    await prisma.user.update({ where: { id: fora.user.id }, data: { createdAt: base } });
    await evento(fora.user.id, new Date(base.getTime() + 2 * 3600_000)); // 2h depois: ainda é a 1ª sessão
    const admin = await createAdmin();
    const r = await api().get('/api/admin/feature-usage').set(authHeader(admin.token));
    expect(r.body.presence.d1).toEqual({ total: 2, voltou: 1 });
    expect(r.body.presence.d7).toEqual({ total: 2, voltou: 1 });
  });

  it('login continua contando como antes (regressão do teste original)', async () => {
    await resetDb();
    const voltou = await createUser();
    await cadastroDe(voltou.user.id, 60, 10);
    const admin = await createAdmin();
    const r = await api().get('/api/admin/feature-usage').set(authHeader(admin.token));
    expect(r.body.presence.d30).toEqual({ total: 1, voltou: 1 });
  });
});
