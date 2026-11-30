// Usuário 360 do admin (30/11/26): linha do tempo de telas (events no POST /usage/screens),
// ficha da conta (summary), jornada por dia (journey) e os segmentos da lista de usuários.
import { describe, it, expect, beforeEach } from 'vitest';
import { prisma } from '../src/prisma';
import { createUser, api, authHeader, resetDb } from './helpers';
import { cleanEvents } from '../src/routes/usage.routes';
import { computeFunnel, stageOf, groupSessions, weekKey, isOwnerTestEmail } from '../src/routes/adminUser360';

const now = Date.now();
const ago = (ms: number) => new Date(now - ms).toISOString();

describe('Usuário 360 — regras puras', () => {
  it('cleanEvents valida sessão, tela, janela de tempo e limita a duração', () => {
    const ev = cleanEvents([
      { sessionId: 'sess-abc123', screen: '/tendencias', enteredAt: ago(60_000), ms: 12_000 },
      { sessionId: 'sess-abc123', screen: '/exams/cmvqws02w00oknu1fezuvet4e', enteredAt: ago(1000), ms: 1 }, // id cru
      { sessionId: 'x', screen: '/chat', enteredAt: ago(1000), ms: 1 }, // sessão curta demais
      { sessionId: 'sess-abc123', screen: '/chat', enteredAt: ago(5 * 86400_000), ms: 1 }, // fora da janela
      { sessionId: 'sess-abc123', screen: '/planos', enteredAt: ago(1000), ms: 99 * 60_000 }, // clamp 30 min
      { sessionId: 'sess-abc123', screen: '/', enteredAt: 'lixo', ms: 5 },
    ], now);
    expect(ev.map((e) => e.screen)).toEqual(['/tendencias', '/planos']);
    expect(ev[1].durationMs).toBe(30 * 60_000);
    expect(cleanEvents('nada')).toEqual([]);
  });

  it('funil e estágio: primeiro passo que falta, paywall sem compra pesa mais', () => {
    const base = { createdAt: new Date('2026-11-01T12:00:00Z'), emailVerified: true, firstAiAt: null, activeDays: ['2026-11-01'], firstPaywallAt: null, firstPurchaseAt: null, firstPaidAt: null };
    expect(stageOf(computeFunnel({ ...base, emailVerified: false, examDates: [] })).key).toBe('unverified');
    expect(stageOf(computeFunnel({ ...base, examDates: [] })).key).toBe('no_exam');
    expect(stageOf(computeFunnel({ ...base, examDates: [new Date()] })).key).toBe('no_ai');
    expect(stageOf(computeFunnel({ ...base, examDates: [new Date()], firstAiAt: new Date(), firstPaywallAt: new Date() })).key).toBe('paywall_no_buy');
    const f = computeFunnel({ ...base, examDates: [new Date(), new Date()], firstAiAt: new Date(), activeDays: ['2026-11-02', '2026-11-10'], firstPaidAt: new Date() });
    expect(f.find((s) => s.key === 'returned2w')?.at).toBeTruthy();
    expect(stageOf(f)).toEqual({ key: 'paying', label: 'Pagante' });
    expect(weekKey('2026-11-30')).toBe('2026-11-30'); // segunda
    expect(weekKey('2026-12-06')).toBe('2026-11-30'); // domingo da mesma semana
  });

  it('groupSessions agrupa por sessão em ordem e calcula o fim', () => {
    const s = groupSessions([
      { sessionId: 'b', screen: '/chat', enteredAt: new Date('2026-11-30T10:05:00Z'), durationMs: 1000, platform: 'web' },
      { sessionId: 'a', screen: '/', enteredAt: new Date('2026-11-30T09:00:00Z'), durationMs: 40_000, platform: 'android' },
      { sessionId: 'a', screen: '/exams', enteredAt: new Date('2026-11-30T09:00:40Z'), durationMs: 20_000, platform: null },
    ]);
    expect(s.map((x) => x.sessionId)).toEqual(['a', 'b']);
    expect(s[0].screens.map((x) => x.screen)).toEqual(['/', '/exams']);
    expect(s[0].end).toBe('2026-11-30T09:01:00.000Z');
    expect(s[0].platform).toBe('android');
  });

  it('contas do dono sem isTest contam como teste', () => {
    expect(isOwnerTestEmail('edmls2008pj@gmail.com')).toBe(true);
    expect(isOwnerTestEmail('qa.dono.271026@x.com')).toBe(true);
    expect(isOwnerTestEmail('maria@x.com')).toBe(false);
  });
});

describe('Usuário 360 — rotas', () => {
  beforeEach(async () => { await resetDb(); });

  it('POST /usage/screens grava a linha do tempo (events) e continua aceitando só views', async () => {
    const u = await createUser();
    const r = await api().post('/api/usage/screens').set(authHeader(u.token)).send({
      platform: 'android', appVersion: '2.7.397',
      views: [{ screen: '/tendencias', n: 1 }],
      events: [{ sessionId: 'sess-001aaa', screen: '/tendencias', enteredAt: ago(30_000), ms: 25_000 }, { sessionId: 'sess-001aaa', screen: '/lixo x', enteredAt: ago(1000), ms: 1 }],
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ saved: 1, savedEvents: 1 });
    const rows = await prisma.screenEvent.findMany({ where: { userId: u.user.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ screen: '/tendencias', durationMs: 25_000, platform: 'android', appVersion: '2.7.397' });
    const old = await api().post('/api/usage/screens').set(authHeader(u.token)).send({ views: [{ screen: '/chat', n: 1 }] });
    expect(old.body).toMatchObject({ saved: 1, savedEvents: 0 });
  });

  it('summary: só admin, contrato completo e "não medido" ≠ zero', async () => {
    const admin = await createUser({ role: 'ADMIN' });
    const u = await createUser({ credits: 0 });
    expect((await api().get(`/api/admin/users/${u.user.id}/summary`).set(authHeader(u.token))).status).toBe(403);

    await prisma.paywallHit.create({ data: { userId: u.user.id, feature: 'CHAT', balance: 0 } });
    const r = await api().get(`/api/admin/users/${u.user.id}/summary`).set(authHeader(admin.token));
    expect(r.status).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual(['funnel', 'kpis', 'measuredSince', 'monetization', 'profile', 'stage']);
    expect(r.body.profile).toMatchObject({ id: u.user.id, credits: 0, emailVerified: true });
    expect(r.body.funnel.map((s: { key: string }) => s.key)).toEqual(['signup', 'verified', 'firstExam', 'aiUse', 'secondExam', 'returned2w', 'paywall', 'purchaseAttempt', 'paid']);
    expect(r.body.stage.key).toBe('no_exam');
    expect(r.body.kpis.sessions30).toBeNull(); // sem screen_events = não medido
    expect(r.body.kpis.avgSessionMs).toBeNull();
    expect(r.body.monetization.paywall).toEqual([expect.objectContaining({ feature: 'CHAT', count: 1 })]);
    expect(r.body.monetization.daysSinceLastPaywallWithoutPurchase).toBe(0);

    const audit = await prisma.auditLog.findFirst({ where: { action: 'ADMIN_VIEW_JOURNEY', targetId: u.user.id } });
    expect(audit).toBeTruthy();
    expect((await api().get('/api/admin/users/nao-existe/summary').set(authHeader(admin.token))).status).toBe(404);
  });

  it('journey: sessões com telas+duração e eventos do dia, mais recente primeiro', async () => {
    const admin = await createUser({ role: 'ADMIN' });
    const u = await createUser();
    await prisma.screenEvent.createMany({ data: [
      { userId: u.user.id, sessionId: 's1', screen: '/', enteredAt: new Date(now - 120_000), durationMs: 40_000, platform: 'web' },
      { userId: u.user.id, sessionId: 's1', screen: '/planos', enteredAt: new Date(now - 80_000), durationMs: 8_000, platform: 'web' },
    ] });
    await prisma.paywallHit.create({ data: { userId: u.user.id, feature: 'SUMMARY', balance: 0 } });
    await prisma.creditTransaction.create({ data: { userId: u.user.id, delta: -10, kind: 'summary', label: 'Resumo do exame' } });

    const r = await api().get(`/api/admin/users/${u.user.id}/journey?days=7`).set(authHeader(admin.token));
    expect(r.status).toBe(200);
    expect(r.body.days.length).toBeGreaterThanOrEqual(1);
    const day = r.body.days[0];
    expect(day.sessions[0].screens.map((s: { screen: string; ms: number }) => [s.screen, s.ms])).toEqual([['/', 40_000], ['/planos', 8_000]]);
    const kinds = day.events.map((e: { kind: string }) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(['paywall', 'credit_spent']));
    expect(day.events.find((e: { kind: string }) => e.kind === 'paywall').label).toMatch(/resumo do exame/);
  });

  it('lista: esconde teste por padrão, segmento paywall_no_buy e colunas novas', async () => {
    const admin = await createUser({ role: 'ADMIN' });
    const buyer = await createUser({ email: 'buyer@x.com' });
    const stuck = await createUser({ email: 'stuck@x.com', credits: 0 });
    await createUser({ email: 'edmls2008pj@gmail.com' }); // dono sem isTest
    await prisma.paywallHit.createMany({ data: [
      { userId: stuck.user.id, feature: 'CHAT', balance: 0 },
      { userId: stuck.user.id, feature: 'CHAT', balance: 0 },
      { userId: buyer.user.id, feature: 'CHAT', balance: 0 },
    ] });
    await prisma.subscription.create({ data: { userId: buyer.user.id, amount: 19.9, periodDays: 30, status: 'APPROVED' } });

    const all = await api().get('/api/admin/users?limit=50').set(authHeader(admin.token));
    expect(all.status).toBe(200);
    const emails = all.body.users.map((x: { email: string }) => x.email);
    expect(emails).not.toContain('edmls2008pj@gmail.com');
    const withTest = await api().get('/api/admin/users?limit=50&includeTest=1').set(authHeader(admin.token));
    expect(withTest.body.users.map((x: { email: string }) => x.email)).toContain('edmls2008pj@gmail.com');

    const seg = await api().get('/api/admin/users?segment=paywall_no_buy').set(authHeader(admin.token));
    expect(seg.body.users.map((x: { email: string }) => x.email)).toEqual(['stuck@x.com']);
    expect(seg.body.users[0]).toMatchObject({ paywallHits: 2, purchased: false, stageKey: expect.any(String) });

    const sorted = await api().get('/api/admin/users?sort=paywall&limit=50').set(authHeader(admin.token));
    expect(sorted.body.users[0].email).toBe('stuck@x.com');
    const b = sorted.body.users.find((x: { email: string }) => x.email === 'buyer@x.com');
    expect(b).toMatchObject({ purchased: true, stageKey: 'paying' });
  });
});
