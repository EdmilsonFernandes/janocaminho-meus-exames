import { describe, it, expect, beforeEach } from 'vitest';
import { api, authHeader, resetDb, createUser, getUserCredits } from './helpers';
import { prisma } from '../src/prisma';
import { getSettings, loadSettings } from '../src/utils/settings';

// COMPARTILHAR É GRÁTIS (03/12/26): mostrar o exame ao médico não custa créditos — nunca 402 por
// causa de share, nunca débito, nunca linha no extrato. Antes a criação cobrava a soma dos escopos
// (AppSetting `shares`) e a pessoa parava justo ao levar o resultado à consulta.
describe('doctor-share: compartilhar com o médico não custa créditos', () => {
  beforeEach(async () => { await resetDb(); });

  it('criar share NÃO cobra: saldo intacto, creditsCharged 0, nada no extrato (mesmo com todos os escopos)', async () => {
    const { user, token } = await createUser({ credits: 100 });
    const r = await api().post('/api/doctor-shares').set(authHeader(token))
      .send({ doctorName: 'Dra Teste', doctorCrm: '12345-SP', scopes: ['exams', 'evolution', 'alerts', 'summary'] });
    expect(r.status).toBe(201);
    expect(r.body.chargedCredits).toBe(0);
    expect(await getUserCredits(user.id)).toBe(100); // nada debitado
    const share = await prisma.doctorShare.findFirst({ where: { patient: { ownerId: user.id } }, select: { creditsCharged: true, scopes: true } });
    expect(share?.creditsCharged).toBe(0);
    expect(share?.scopes).toEqual(['exams', 'evolution', 'alerts', 'summary']);
    const ext = await api().get('/api/billing/credits/history').set(authHeader(token));
    expect((ext.body.items as any[]).some((it) => it.kind === 'share' || it.label === 'Compartilhamento com médico')).toBe(false);
  });

  it('conta com 0 créditos compartilha do mesmo jeito (201, não 402)', async () => {
    const poor = await createUser({ credits: 0 });
    const r = await api().post('/api/doctor-shares').set(authHeader(poor.token))
      .send({ doctorName: 'Dr Outro', doctorCrm: '99999-SP', scopes: ['exams', 'evolution', 'alerts', 'summary'] });
    expect(r.status).toBe(201);
    expect(r.body.chargedCredits).toBe(0);
    expect(await prisma.doctorShare.count()).toBe(1);
    expect(await getUserCredits(poor.user.id)).toBe(0);
  });

  it('custo configurado em app_settings `shares` NÃO volta a cobrar (rota independe do valor)', async () => {
    // Linha legada de produção com os preços antigos: a rota ignora, e o loadSettings também.
    await prisma.appSetting.create({ data: { key: 'shares', value: { exams: 5, evolution: 5, alerts: 3, summary: 5, sports: 3 } } });
    await loadSettings();
    expect(getSettings().shares.exams).toBe(0); // default (grátis) prevalece sobre a linha antiga

    const { user, token } = await createUser({ credits: 7 });
    const r = await api().post('/api/doctor-shares').set(authHeader(token))
      .send({ doctorName: 'Dra Teste', doctorCrm: '12345-SP', scopes: ['exams', 'evolution', 'alerts', 'summary'] }); // antes 18
    expect(r.status).toBe(201);
    expect(await getUserCredits(user.id)).toBe(7);
  });

  it('reativar o MESMO médico (share já existe) segue sem cobrar (200)', async () => {
    const { user, token } = await createUser({ credits: 100 });
    await api().post('/api/doctor-shares').set(authHeader(token))
      .send({ doctorName: 'Dra Teste', doctorCrm: '12345-SP', scopes: ['exams', 'evolution'] });
    const r2 = await api().post('/api/doctor-shares').set(authHeader(token))
      .send({ doctorName: 'Dra Teste', doctorCrm: '12345-SP', scopes: ['exams'] });
    expect(r2.status).toBe(200);
    expect(await getUserCredits(user.id)).toBe(100);
  });
});
