// Resumo mensal ("Seu mês no Dr. Exame") — jobs/monthlyDigest.ts.
// Puras: "tem fato real?", texto só com contagens, janela do mês anterior, agendador (dia 1 09h BR),
// regra de boot. Integração: quem recebe (≥1 exame + nudgeEmails + fato real), dedupe por usuário+mês,
// opt-out/teste/bloqueado/sem fato ficam fora, e-mail sem valor de exame, e-mail não verificado → só central.
//
// O banco de teste é compartilhado com as outras frentes (TRUNCATE alheio pode deadlockar, 40P01):
// `db()` repete só nesse erro — a instrução abortada fez rollback, reexecutar é seguro. No CI nunca dispara.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { resetDb, createUser, createExam } from './helpers';
import { prisma } from '../src/prisma';
import { sendEmail } from '../src/utils/mailer';
import {
  hasRealFacts, digestMessage, digestEmailHtml, previousMonthWindow, msUntilNextDigest, isDigestMoment, isDigestDueAtBoot,
  runMonthlyDigest, alreadySentThisMonth, DIGEST_TYPE, DIGEST_ROUTE,
} from '../src/jobs/monthlyDigest';
import { zonedDayStart } from '../src/analysis/story';

const D = (s: string) => new Date(s);
const DAY = 86_400_000;
// 15/12/2026 12h BR → o resumo conta novembro de 2026 (janela BR: 1/11 00:00 → 1/12 00:00 BR)
const NOW = D('2026-12-15T15:00:00.000Z');
const NOV = (day: number) => new Date(zonedDayStart('2026-11-01').getTime() + (day - 1) * DAY + 6 * 3600_000);
const ZERO = { examsSent: 0, measurements: 0, remindersDone: 0, consults: 0, diaryDays: 0 };

const sendEmailMock = vi.mocked(sendEmail);
const sentEmails = () => sendEmailMock.mock.calls;

const isDeadlock = (e: unknown): boolean => /40P01|deadlock detected/i.test(String((e as Error)?.message ?? e));
async function db<T>(fn: () => Promise<T>, attempts = 5): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await fn(); }
    catch (e) { if (!isDeadlock(e) || i >= attempts) throw e; await new Promise((r) => setTimeout(r, 150 * i)); }
  }
}

async function examAt(patientId: string, createdAt: Date, withValue = false) {
  const exam = await db(() => createExam(patientId, { title: 'Hemograma', performedAt: createdAt }));
  await db(() => prisma.exam.update({ where: { id: exam.id }, data: { createdAt } }));
  if (withValue) {
    await db(() => prisma.examItem.create({ data: { examId: exam.id, name: 'GLICEMIA', nameCanonical: 'GLICEMIA', valueNumeric: 987654, valueText: '987654', unit: 'mg/dL', refLow: 70, refHigh: 100, flag: 'HIGH', isAbnormal: true, extractedPage: 1 } }));
  }
  return exam;
}
const run = (cursor?: string) => db(() => runMonthlyDigest(NOW, cursor));
const notes = (userId: string) => db(() => prisma.notification.findMany({ where: { userId } }));

describe('monthlyDigest — funções puras', () => {
  it('hasRealFacts: zero em tudo = não; qualquer um = sim', () => {
    expect(hasRealFacts(ZERO)).toBe(false);
    for (const k of Object.keys(ZERO) as (keyof typeof ZERO)[]) {
      expect(hasRealFacts({ ...ZERO, [k]: 1 }), k).toBe(true);
    }
  });

  it('digestMessage: só contagens (plural certo), o mês, e nenhum valor de exame', () => {
    const m = digestMessage({ examsSent: 2, measurements: 1, remindersDone: 0, consults: 1, diaryDays: 4 }, '2026-11');
    expect(m.title).toBe('Seu mês no Dr. Exame');
    expect(m.body).toBe('Novembro ficou registrado: 2 exames organizados, 1 medição anotada, 1 consulta e 4 dias de diário. Abra o Panorama da saúde para ver o que mudou em 30 segundos.');
    expect(digestMessage({ ...ZERO, examsSent: 1 }, '2026-11').body).toBe('Novembro ficou registrado: 1 exame organizado. Abra o Panorama da saúde para ver o que mudou em 30 segundos.');
    expect(digestMessage({ ...ZERO, examsSent: 1, measurements: 1 }, '2026-11').body).toContain('1 exame organizado e 1 medição anotada');
    expect(m.body).not.toMatch(/mg\/dL|glicemia|valor/i);
  });

  it('digestEmailHtml: template com CTA, descadastro e texto escapado', () => {
    const html = digestEmailHtml({ name: 'Ana <b>', body: 'Novembro ficou registrado: 1 exame organizado.', monthKey: '2026-11', ctaUrl: 'https://x.app/#/relatorio', unsubUrl: 'https://x.app/api/notifications/unsubscribe?token=t' });
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('Seu mês em novembro');
    expect(html).toContain('Ana &lt;b&gt;');
    expect(html).toContain('href="https://x.app/#/relatorio"');
    expect(html).toContain('Abrir o Panorama da saúde');
    expect(html).toContain('href="https://x.app/api/notifications/unsubscribe?token=t"');
    expect(html).toContain('não traz valor de exame');
  });

  it('previousMonthWindow: o mês anterior no fuso do usuário, inclusive na virada do ano', () => {
    const w = previousMonthWindow(NOW);
    expect(w.key).toBe('2026-11');
    expect(zonedDayStart('2026-11-01').getTime()).toBe(w.from.getTime());
    expect(zonedDayStart('2026-12-01').getTime()).toBe(w.to.getTime());
    expect(previousMonthWindow(D('2026-01-15T15:00:00Z')).key).toBe('2025-12');
  });

  it('agendador: próximo dia 1º às 09h de Brasília; momento do disparo; regra de boot', () => {
    // 09h BRT = 12h UTC
    expect(msUntilNextDigest(D('2026-12-15T15:00:00Z'))).toBe(D('2027-01-01T12:00:00Z').getTime() - D('2026-12-15T15:00:00Z').getTime());
    expect(msUntilNextDigest(D('2026-12-31T23:00:00Z'))).toBe(D('2027-01-01T12:00:00Z').getTime() - D('2026-12-31T23:00:00Z').getTime());
    // dia 1 antes das 09h BR (10h UTC = 07h BR) → ainda hoje
    expect(msUntilNextDigest(D('2026-12-01T10:00:00Z'))).toBe(2 * 3600_000);
    // dia 1 depois das 09h BR → próximo mês
    expect(msUntilNextDigest(D('2026-12-01T15:00:00Z'))).toBe(D('2027-01-01T12:00:00Z').getTime() - D('2026-12-01T15:00:00Z').getTime());

    expect(isDigestMoment(D('2026-12-01T12:00:00Z'))).toBe(true);
    expect(isDigestMoment(D('2026-12-01T11:59:00Z'))).toBe(false);
    expect(isDigestMoment(D('2026-12-02T12:00:00Z'))).toBe(false);

    expect(isDigestDueAtBoot(D('2026-12-01T12:00:00Z'))).toBe(true);   // dia 1, 09h BR
    expect(isDigestDueAtBoot(D('2026-12-01T10:00:00Z'))).toBe(false);  // dia 1, 07h BR — ainda não é hora
    expect(isDigestDueAtBoot(D('2026-12-03T03:00:00Z'))).toBe(true);   // dia 3, 00h BR
    expect(isDigestDueAtBoot(D('2026-12-04T03:00:00Z'))).toBe(false);  // dia 4
  });
});

describe('monthlyDigest — rodada (DB)', () => {
  beforeEach(async () => { await resetDb(); sendEmailMock.mockClear(); });

  it('quem tem exame, aceita e-mail e teve fato real recebe: central (route /relatorio, mês) + e-mail sem valor de exame', async () => {
    const a = await createUser({ name: 'Ana Souza' });
    await examAt(a.patient.id, NOV(10), true); // valor 987654 NÃO pode vazar pro e-mail
    const r = await run();
    expect(r).toMatchObject({ monthKey: '2026-11', sent: 1, full: false, cursor: null });

    const n = (await notes(a.user.id)).filter((x) => x.type === DIGEST_TYPE);
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ type: DIGEST_TYPE, title: 'Seu mês no Dr. Exame', read: false });
    expect(n[0].data).toMatchObject({ type: DIGEST_TYPE, route: DIGEST_ROUTE, link: DIGEST_ROUTE, month: '2026-11' });
    expect(n[0].body).toBe('Novembro ficou registrado: 1 exame organizado. Abra o Panorama da saúde para ver o que mudou em 30 segundos.');

    expect(sentEmails()).toHaveLength(1);
    const mail = sentEmails()[0][0];
    expect(mail.to).toBe(a.user.email);
    expect(mail.subject).toBe('Seu mês no Dr. Exame');
    expect(mail.html).toContain('Olá <strong>Ana</strong>');
    expect(mail.html).toContain('1 exame organizado');
    expect(mail.html).toContain('/#/relatorio');
    expect(mail.html).toContain('/api/notifications/unsubscribe?token=');
    expect(mail.html).not.toContain('987654'); // LGPD: nenhum valor de exame no corpo
    expect(mail.html).not.toContain('Glicemia');
    expect(await db(() => alreadySentThisMonth(a.user.id, '2026-11'))).toBe(true);
  });

  it('dedupe por usuário + mês: a 2ª rodada no mesmo mês não manda de novo (nem e-mail nem central)', async () => {
    const a = await createUser();
    await examAt(a.patient.id, NOV(10));
    expect((await run()).sent).toBe(1);
    sendEmailMock.mockClear();
    expect((await run()).sent).toBe(0);
    expect(await db(() => prisma.notification.count({ where: { userId: a.user.id, type: DIGEST_TYPE } }))).toBe(1);
    expect(sentEmails()).toHaveLength(0);
    // no mês seguinte é outro resumo (outro mês contado) — a âncora é o mês, não a data do envio
    expect(await db(() => alreadySentThisMonth(a.user.id, '2026-12'))).toBe(false);
  });

  it('fica fora: opt-out de e-mail, conta teste, bloqueada, sem exame, ou sem fato real no mês', async () => {
    const optOut = await createUser(); await examAt(optOut.patient.id, NOV(5)); await db(() => prisma.user.update({ where: { id: optOut.user.id }, data: { nudgeEmails: false } }));
    const test = await createUser(); await examAt(test.patient.id, NOV(5)); await db(() => prisma.user.update({ where: { id: test.user.id }, data: { isTest: true } }));
    const blocked = await createUser(); await examAt(blocked.patient.id, NOV(5)); await db(() => prisma.user.update({ where: { id: blocked.user.id }, data: { blocked: true } }));
    const noExam = await createUser(); // diário em novembro, mas nunca enviou exame
    await db(() => prisma.dailyLog.create({ data: { patientId: noExam.patient.id, date: D('2026-11-10T12:00:00.000Z'), mood: 4 } }));
    const idle = await createUser(); await examAt(idle.patient.id, D('2026-08-10T12:00:00Z')); // exame só em agosto
    const novFuture = await createUser(); await examAt(novFuture.patient.id, D('2026-12-01T12:00:00Z')); // exame em dezembro, não novembro

    const r = await run();
    expect(r.sent).toBe(0);
    expect(await db(() => prisma.notification.count({ where: { type: DIGEST_TYPE } }))).toBe(0);
    expect(sentEmails()).toHaveLength(0);
    for (const u of [optOut, test, blocked, noExam, idle, novFuture]) expect(await db(() => prisma.notification.count({ where: { userId: u.user.id } }))).toBe(0);
  });

  it('fato real pode ser medição, lembrete cumprido, consulta ou diário — e soma todos os pacientes do dono', async () => {
    const u = await createUser({ name: 'Bia Lima' });
    await examAt(u.patient.id, D('2026-09-01T12:00:00Z')); // exame antigo só dá a elegibilidade
    const dep = await db(() => prisma.patient.create({ data: { ownerId: u.user.id, fullName: 'Filha', relationship: 'Filha' } }));
    const user = await db(() => prisma.user.findUniqueOrThrow({ where: { id: u.user.id } }));
    await db(() => prisma.measurement.createMany({ data: [
      { patientId: u.patient.id, type: 'WEIGHT', value: 80, unit: 'kg', measuredAt: NOV(3) },
      { patientId: dep.id, type: 'BLOOD_PRESSURE', value: 120, valueSecondary: 76, unit: 'mmHg', measuredAt: NOV(4) },
      { patientId: u.patient.id, type: 'STEPS', value: 5000, unit: 'passos', measuredAt: NOV(5), note: 'Health Connect' }, // não conta
    ] }));
    await db(() => prisma.reminder.create({ data: { patientId: u.patient.id, ownerId: user.id, title: 'Refazer hemograma', dueDate: NOV(8), done: true } }));
    await db(() => prisma.patientConsultation.create({ data: { patientId: u.patient.id, ownerId: user.id, doctorName: 'Dr Beto', scheduledAt: NOV(9), status: 'completed' } }));
    await db(() => prisma.dailyLog.create({ data: { patientId: dep.id, date: D('2026-11-11T12:00:00.000Z'), mood: 5 } }));
    await db(() => prisma.dailyLog.create({ data: { patientId: dep.id, date: D('2026-10-11T12:00:00.000Z'), mood: 5 } })); // outubro, não conta

    expect((await run()).sent).toBe(1);
    const n = (await notes(u.user.id)).find((x) => x.type === DIGEST_TYPE)!;
    expect(n.body).toBe('Novembro ficou registrado: 2 medições anotadas, 1 lembrete cumprido, 1 consulta e 1 dia de diário. Abra o Panorama da saúde para ver o que mudou em 30 segundos.');
    expect(sentEmails()[0][0].html).toContain('Olá <strong>Bia</strong>');
  });

  it('e-mail não verificado: recebe só a central (sem risco de bounce); conta sem paciente nenhum não quebra', async () => {
    const u = await createUser();
    await examAt(u.patient.id, NOV(10));
    await db(() => prisma.user.update({ where: { id: u.user.id }, data: { emailVerified: false } }));
    const orphan = await db(() => prisma.user.create({ data: { email: `orphan-${Date.now()}@exemplo.com`, name: 'Orfão', passwordHash: 'x', emailVerified: true } }));
    expect((await run()).sent).toBe(1);
    expect(await db(() => prisma.notification.count({ where: { userId: u.user.id, type: DIGEST_TYPE } }))).toBe(1);
    expect(sentEmails()).toHaveLength(0);
    expect(await db(() => prisma.notification.count({ where: { userId: orphan.id } }))).toBe(0);
  });

  it('lote: cursor por id continua de onde parou sem repetir quem já recebeu', async () => {
    const users = [];
    for (let i = 0; i < 3; i++) { const u = await createUser(); await examAt(u.patient.id, NOV(3 + i)); users.push(u); }
    users.sort((a, b) => (a.user.id < b.user.id ? -1 : 1));
    const first = await run();
    expect(first.sent).toBe(3);
    expect(first.full).toBe(false);
    // segunda rodada com cursor no 1º id: só os 2 seguintes são candidatos — e todos já receberam
    const second = await run(users[0].user.id);
    expect(second.sent).toBe(0);
    expect(await db(() => prisma.notification.count({ where: { type: DIGEST_TYPE } }))).toBe(3);
  });
});
