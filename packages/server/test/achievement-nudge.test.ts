// AVISO DE CONQUISTA FORA DO MODO MUDO (03/12/26) — jobs/achievementNudge + utils/achievements.
// Antes a notificação de conquista só nascia quando a pessoa abria /conquistas e nunca virava push.
// Agora: avaliação diária determinística, 1 push por conta/dia, só para conquista NOVA ainda não
// avisada, respeitando `achievementAlerts` e o teto mensal.
import { describe, it, expect, beforeEach } from 'vitest';
import { api, authHeader, resetDb, createUser, createExam } from './helpers';
import { prisma } from '../src/prisma';
import {
  newAchievementAlerts, notifiedAchievementKeys, achievementNudgeText, evaluateUserBadges, BADGES, MONTHLY_BADGES,
} from '../src/utils/achievements';
import { bootDelayMs, lastSlotStart, msUntilNextSlot, nudgeAchievementsFor, runAchievementNudgeTick } from '../src/jobs/achievementNudge';

const state = (b: (typeof BADGES)[number], over: Partial<{ earned: boolean; claimed: boolean; claimable: boolean; claimKey: string; period: 'monthly' }> = {}) => ({
  ...b, progress: 1, earned: true, claimed: false, claimable: true, claimKey: b.id, ...over,
});

describe('newAchievementAlerts — dedupe puro', () => {
  it('só conquista resgatável e ainda não avisada; mensal no teto do mês fica de fora', () => {
    const first = state(BADGES[0]!); // first_exam, reward 2
    const collector = state(BADGES[1]!); // reward 3
    const notEarned = state(BADGES[2]!, { earned: false, claimable: false });
    const alreadyClaimed = state(BADGES[3]!, { claimed: true, claimable: false });
    const monthly = state(MONTHLY_BADGES[0]!, { period: 'monthly', claimKey: 'm_upload1:2026-12' });
    const monthly2 = state(MONTHLY_BADGES[1]!, { period: 'monthly', claimKey: 'm_upload3:2026-12', reward: 5 });

    const notified = new Set(['first_exam']);
    const out = newAchievementAlerts([first, collector, notEarned, alreadyClaimed, monthly, monthly2], { balance: 10, monthlyClaimCap: 150, notified });
    expect(out.map((b) => b.claimKey)).toEqual(['collector', 'm_upload3:2026-12', 'm_upload1:2026-12']); // permanente 1º, maior recompensa 1º

    // Saldo no teto: mensal não paga → não avisa (permanente segue)
    const noCap = newAchievementAlerts([collector, monthly], { balance: 150, monthlyClaimCap: 150, notified: new Set() });
    expect(noCap.map((b) => b.id)).toEqual(['collector']);
    // Tudo avisado → nada
    expect(newAchievementAlerts([first], { balance: 0, monthlyClaimCap: 150, notified })).toEqual([]);
  });

  it('notifiedAchievementKeys lê data.badgeId e ignora lixo', () => {
    const s = notifiedAchievementKeys([{ data: { badgeId: 'first_exam' } }, { data: { badgeId: 'streak3' } }, { data: null }, { data: { badgeId: 42 } }, { data: { outro: 'x' } }]);
    expect([...s].sort()).toEqual(['first_exam', 'streak3']);
  });

  it('texto do aviso celebra o cuidado, sem cobrança por sequência perdida', () => {
    const t = achievementNudgeText(BADGES[7]!); // 'Mestre da saúde' (+20)
    expect(t.title).toContain('Marco de cuidado');
    expect(t.body).toContain('+20 créditos');
    expect(t.body.toLowerCase()).not.toMatch(/perdeu|quebrou|falhou|cobrança|sumiu/);
    expect(achievementNudgeText(BADGES[0]!).body).toContain('+2 créditos');
    expect(achievementNudgeText({ title: 'x', desc: 'y', reward: 1 }).body).toContain('+1 crédito ');
  });
});

describe('achievementNudge — agendamento (puro)', () => {
  it('boot DEPOIS das 09h BRT roda em até 5 min; ANTES, espera até o slot', () => {
    const after = new Date(Date.UTC(2026, 11, 3, 15, 0, 0)); // 12h BRT
    expect(bootDelayMs(after, 300_000, () => 0.5)).toBe(150_000);
    expect(bootDelayMs(after)).toBeLessThanOrEqual(300_000);
    const before = new Date(Date.UTC(2026, 11, 3, 10, 0, 0)); // 07h BRT
    expect(bootDelayMs(before)).toBe(2 * 3600_000);
  });

  it('"dia" do job = desde o slot das 09h BRT (antes das 09h vale o slot de ontem)', () => {
    expect(lastSlotStart(new Date(Date.UTC(2026, 11, 3, 15, 0, 0))).toISOString()).toBe('2026-12-03T12:00:00.000Z');
    expect(lastSlotStart(new Date(Date.UTC(2026, 11, 3, 10, 0, 0))).toISOString()).toBe('2026-12-02T12:00:00.000Z');
    expect(msUntilNextSlot(new Date(Date.UTC(2026, 11, 3, 15, 0, 0)))).toBe(21 * 3600_000);
  });
});

describe('nudgeAchievementsFor — uma conta (banco)', () => {
  beforeEach(async () => { await resetDb(); });

  it('conta com conquista nova recebe 1 push com badgeId + rota; repetir no mesmo dia não manda de novo', async () => {
    const u = await createUser();
    await createExam(u.patient.id); // 1º exame extraído → "Primeiro exame"
    const now = new Date();
    expect(await nudgeAchievementsFor(u.user.id, now)).toBe('sent');
    const rows = await prisma.notification.findMany({ where: { userId: u.user.id, type: 'achievement' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.data).toMatchObject({ badgeId: 'first_exam', route: '/conquistas', link: '/conquistas' });
    expect(rows[0]!.title).toContain('Marco de cuidado');

    expect(await nudgeAchievementsFor(u.user.id, now)).toBe('already-today'); // máx. 1 por dia
    // No dia seguinte sobra o desafio MENSAL do mesmo upload (1 exame no mês) → é a vez dele, 1 por dia
    expect(await nudgeAchievementsFor(u.user.id, new Date(now.getTime() + 26 * 3600_000))).toBe('sent');
    const second = await prisma.notification.findMany({ where: { userId: u.user.id, type: 'achievement' }, orderBy: { createdAt: 'asc' } });
    expect(second).toHaveLength(2);
    expect((second[1]!.data as any).badgeId).toMatch(/^m_upload1:\d{4}-\d{2}$/);
    // Terceiro dia: tudo avisado → nada novo
    expect(await nudgeAchievementsFor(u.user.id, new Date(now.getTime() + 52 * 3600_000))).toBe('nothing-new');
    expect(await prisma.notification.count({ where: { userId: u.user.id, type: 'achievement' } })).toBe(2);
  });

  it('quem desligou o aviso de conquista (achievementAlerts=false) não recebe push', async () => {
    const u = await createUser();
    await createExam(u.patient.id);
    await prisma.user.update({ where: { id: u.user.id }, data: { achievementAlerts: false } });
    expect(await nudgeAchievementsFor(u.user.id)).toBe('alerts-off');
    expect(await prisma.notification.count({ where: { userId: u.user.id } })).toBe(0);
  });

  it('sem conquista nova → nothing-new, nada gravado', async () => {
    const u = await createUser();
    expect(await nudgeAchievementsFor(u.user.id)).toBe('nothing-new');
  });

  it('conquista já avisada pela TELA (GET /achievements) não vira push duplicado', async () => {
    const u = await createUser();
    await createExam(u.patient.id);
    const r = await api().get('/api/achievements').set(authHeader(u.token));
    expect(r.status).toBe(200);
    expect(r.body.badges.find((b: any) => b.id === 'first_exam')).toMatchObject({ earned: true, claimable: true, claimKey: 'first_exam' });
    expect(await nudgeAchievementsFor(u.user.id)).toBe('already-today'); // a tela já avisou hoje
  });

  it('tick: só contas reais, não bloqueadas, ativas nos últimos 60 dias e com aviso ligado', async () => {
    const agora = new Date();
    const ativo = async (u: { user: { id: string } }) => prisma.user.update({ where: { id: u.user.id }, data: { lastActiveAt: agora } });
    const ok = await createUser(); await createExam(ok.patient.id); await ativo(ok);
    const teste = await createUser(); await createExam(teste.patient.id); await ativo(teste);
    await prisma.user.update({ where: { id: teste.user.id }, data: { isTest: true } });
    const bloqueado = await createUser(); await createExam(bloqueado.patient.id); await ativo(bloqueado);
    await prisma.user.update({ where: { id: bloqueado.user.id }, data: { blocked: true } });
    const sumido = await createUser(); await createExam(sumido.patient.id);
    await prisma.user.update({ where: { id: sumido.user.id }, data: { lastActiveAt: new Date(Date.now() - 90 * 86400_000) } });
    const desligou = await createUser(); await createExam(desligou.patient.id); await ativo(desligou);
    await prisma.user.update({ where: { id: desligou.user.id }, data: { achievementAlerts: false } });
    // Ativo, sem bloqueio, mas sem conquista nova → elegível e pulado.
    const semNovidade = await createUser(); await ativo(semNovidade);

    const r = await runAchievementNudgeTick();
    expect(r).toEqual({ eligible: 2, sent: 1, skipped: 1, failed: 0 });
    const rows = await prisma.notification.findMany({ where: { type: 'achievement' }, select: { userId: true } });
    expect(rows.map((x) => x.userId)).toEqual([ok.user.id]);
  });

  it('evaluateUserBadges devolve o estado da conta (claimKey, métricas, saldo, preferência)', async () => {
    const u = await createUser({ credits: 42 });
    await createExam(u.patient.id);
    const acc = await evaluateUserBadges(u.user.id);
    expect(acc.balance).toBe(42);
    expect(acc.achievementAlerts).toBe(true);
    expect(acc.metrics.exams).toBe(1);
    expect(acc.badges.find((b) => b.id === 'first_exam')).toMatchObject({ earned: true, claimable: true, claimKey: 'first_exam' });
    expect(acc.badges.find((b) => b.id === 'm_upload1')!.claimKey).toMatch(/^m_upload1:\d{4}-\d{2}$/);
  });
});
