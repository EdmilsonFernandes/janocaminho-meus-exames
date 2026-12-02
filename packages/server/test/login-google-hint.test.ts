import { describe, it, expect, beforeEach } from 'vitest';
import { api, resetDb } from './helpers';
import { prisma } from '../src/prisma';

// Regressão (prod 01/12/26): conta criada pelo Google não tem senha; quem digitava senha
// recebia só "credenciais inválidas" e ficava preso. Agora o login avisa googleAccount.
describe('POST /api/auth/login — conta do Google', () => {
  beforeEach(async () => { await resetDb(); });

  it('responde 401 com googleAccount=true e audita o motivo', async () => {
    await prisma.user.create({ data: { email: 'g@exemplo.com', name: 'G', passwordHash: 'google-oauth', credits: 0, emailVerified: true } });
    const r = await api().post('/api/auth/login').send({ username: 'g@exemplo.com', password: 'qualquer123' });
    expect(r.status).toBe(401);
    expect(r.body.googleAccount).toBe(true);
    await new Promise((ok) => setTimeout(ok, 50));
    const log = await prisma.auditLog.findFirst({ where: { action: 'LOGIN_FAILED' }, orderBy: { createdAt: 'desc' } });
    expect((log?.after as any)?.reason).toBe('google_account');
  });

  it('e-mail sem conta continua genérico (sem googleAccount)', async () => {
    const r = await api().post('/api/auth/login').send({ username: 'ninguem@exemplo.com', password: 'x12345' });
    expect(r.status).toBe(401);
    expect(r.body.googleAccount).toBeUndefined();
  });

  it('"esqueci a senha" fica registrado no admin', async () => {
    const r = await api().post('/api/auth/forgot').send({ email: 'ninguem@exemplo.com' });
    expect(r.status).toBe(200);
    await new Promise((ok) => setTimeout(ok, 50));
    const log = await prisma.auditLog.findFirst({ where: { action: 'PASSWORD_RESET_REQUEST' } });
    expect((log?.after as any)?.found).toBe(false);
  });
});
