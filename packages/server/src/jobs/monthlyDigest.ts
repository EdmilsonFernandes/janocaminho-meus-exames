// Plano de evolução (03/12/26) — "seu mês em saúde": o resumo mensal que dá motivo real para voltar
// ao app mesmo sem exame novo.
//
// Dia 1º de cada mês, 09h (America/Sao_Paulo): para cada conta dona (não bloqueada, não teste) com
// ≥ 1 exame extraído, que aceita e-mail (nudgeEmails) e que teve ≥ 1 FATO REAL no mês anterior
// (exame enviado, medição, lembrete cumprido, consulta, registro no diário) →
//   1) notificação na central (sendPushToUser → também push para quem tem token) com
//      type 'monthly_digest' e route '/relatorio' (o Panorama, onde está a lente "Mês");
//   2) e-mail curto pelo emailTemplate — SÓ CONTAGENS, nenhum valor de exame no corpo (LGPD), com o
//      link de descadastro que já existe (utils/nudgeMail.ts usa o mesmo).
// Sem fato real, ninguém recebe nada. Dedupe por usuário + mês (tabela notifications, data.month):
// nunca duas vezes no mesmo mês — sobrevive a restart/deploy no mesmo dia.
//
// No boot: o job roda na hora se ainda pode não ter rodado no mês (dia 1–3) e não há nenhum
// monthly_digest criado neste mês; senão só agenda. Lote pequeno por rodada (t2.micro); lote cheio
// → continua em 5 min de onde parou (cursor por id), até esvaziar.
import { config } from '../config';
import { prisma } from '../prisma';
import { sendPushToUser } from '../utils/push';
import { sendEmail } from '../utils/mailer';
import { emailTemplate } from '../utils/emailTemplate';
import { makeUnsubToken } from '../utils/unsubscribeToken';
import { isExcludedByIdentity } from '../utils/examIdentity';
import { monthKeyOf, monthWindow, monthLong, wallParts, zonedDayStart, dayKeyOf } from '../analysis/story';

export const DIGEST_TYPE = 'monthly_digest';
export const DIGEST_ROUTE = '/relatorio';
/** Hora do disparo no fuso do usuário. */
export const RUN_HOUR_BR = 9;
/** Teto de contas por rodada (lote pequeno — t2.micro). Lote cheio continua em 5 min. */
export const MAX_PER_RUN = 100;
const CONTINUATION_MS = 5 * 60_000;
const MAX_CONTINUATIONS = 60;
/** No boot, até este dia do mês ainda vale tentar (cobre servidor fora do ar no dia 1 às 09h). */
const BOOT_WINDOW_DAYS = 3;
/** setTimeout não aceita mais que 2^31−1 ms (~24,8 dias): o agendador nunca espera mais que 1 dia. */
const MAX_TIMEOUT_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export interface MonthFacts {
  examsSent: number;
  measurements: number;
  remindersDone: number;
  consults: number;
  diaryDays: number;
}
const NO_FACTS: MonthFacts = { examsSent: 0, measurements: 0, remindersDone: 0, consults: 0, diaryDays: 0 };

/** "Tem fato real?" — pelo menos UM acontecimento do usuário no mês. Zero em tudo = não recebe. */
export function hasRealFacts(f: MonthFacts): boolean {
  return f.examsSent + f.measurements + f.remindersDone + f.consults + f.diaryDays > 0;
}

const part = (n: number, one: string, many: string): string => (n > 0 ? `${n} ${n === 1 ? one : many}` : '');
const join = (parts: string[]): string => {
  const p = parts.filter(Boolean);
  if (p.length <= 1) return p[0] ?? '';
  return `${p.slice(0, -1).join(', ')} e ${p[p.length - 1]}`;
};
const capitalize = (s: string): string => (s ? `${s.charAt(0).toUpperCase()}${s.slice(1)}` : s);

/** Título e texto do resumo — só contagens, nunca valor de exame. PURA. */
export function digestMessage(f: MonthFacts, monthKey: string): { title: string; body: string } {
  const what = join([
    part(f.examsSent, 'exame organizado', 'exames organizados'),
    part(f.measurements, 'medição anotada', 'medições anotadas'),
    part(f.remindersDone, 'lembrete cumprido', 'lembretes cumpridos'),
    part(f.consults, 'consulta', 'consultas'),
    part(f.diaryDays, 'dia de diário', 'dias de diário'),
  ]);
  return {
    title: 'Seu mês no Dr. Exame',
    body: `${capitalize(monthLong(monthKey))} ficou registrado: ${what}. Abra o Panorama da saúde para ver o que mudou em 30 segundos.`,
  };
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** HTML do e-mail (emailTemplate): saudação, as contagens, 1 botão para o Panorama e o descadastro. PURA. */
export function digestEmailHtml(o: { name: string; body: string; monthKey: string; ctaUrl: string; unsubUrl: string }): string {
  return emailTemplate({
    title: 'Seu mês no Dr. Exame',
    preheader: o.body.slice(0, 140),
    content: `
      <p style="font-size:16px;color:#15233b;margin:0 0 10px">Olá <strong>${esc(o.name)}</strong>,</p>
      <h2 style="font-size:19px;color:#0f3d3a;margin:0 0 12px;line-height:1.35">Seu mês em ${esc(monthLong(o.monthKey))}</h2>
      <p style="font-size:15px;color:#51607a;line-height:1.6;margin:0 0 22px">${esc(o.body)}</p>
      <div style="text-align:center;margin:0 0 22px">
        <a href="${esc(o.ctaUrl)}" style="display:inline-block;background:#20b2aa;color:#fff;font-size:16px;font-weight:700;padding:14px 36px;border-radius:99px;text-decoration:none">Abrir o Panorama da saúde</a>
      </div>
      <p style="font-size:13px;color:#8b9bb4;line-height:1.55;margin:0 0 6px">Resumo calculado direto dos seus registros (sem IA). Por privacidade, este e-mail não traz valor de exame — os detalhes ficam só dentro do app, com a sua conta.</p>
      <p style="font-size:13px;margin:0"><a href="${esc(o.unsubUrl)}" style="color:#8b9bb4;text-decoration:underline">Não quero receber estes avisos por e-mail</a></p>`,
  });
}

/** Mês ANTERIOR no fuso do usuário (o mês que o resumo conta). */
export function previousMonthWindow(now: Date): { key: string; from: Date; to: Date } {
  return monthWindow(now, 1);
}

/** É o momento do disparo? Dia 1º do mês, a partir das 09h, no fuso do usuário. PURA. */
export function isDigestMoment(now: Date): boolean {
  const p = wallParts(now);
  return p.day === 1 && p.hour >= RUN_HOUR_BR;
}

/** Quanto falta para o próximo dia 1º às 09h (fuso do usuário). PURA. */
export function msUntilNextDigest(now: Date): number {
  const p = wallParts(now);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const next = new Date(Date.UTC(p.year, p.month, 1)); // mês seguinte (month é 1-based)
  const firstKey = p.day === 1 && p.hour < RUN_HOUR_BR ? `${p.year}-${pad2(p.month)}-01` : `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-01`;
  return zonedDayStart(firstKey).getTime() + RUN_HOUR_BR * HOUR_MS - now.getTime();
}

/** No boot, vale rodar agora? Dia 1 (a partir das 09h) até dia 3. PURA. */
export function isDigestDueAtBoot(now: Date): boolean {
  const p = wallParts(now);
  if (p.day > BOOT_WINDOW_DAYS) return false;
  return !(p.day === 1 && p.hour < RUN_HOUR_BR);
}

/** Já recebeu o resumo deste mês? (âncora: a própria notificação da central, por `data.month`.) */
export async function alreadySentThisMonth(userId: string, monthKey: string): Promise<boolean> {
  return !!(await prisma.notification.findFirst({
    where: { userId, type: DIGEST_TYPE, data: { path: ['month'], equals: monthKey } },
    select: { id: true },
  }));
}

/** Os fatos reais do usuário (todos os seus pacientes) dentro da janela do mês. */
export async function collectFacts(userId: string, w: { key: string; from: Date; to: Date }): Promise<MonthFacts> {
  const pids = (await prisma.patient.findMany({ where: { ownerId: userId }, select: { id: true } })).map((p) => p.id);
  if (!pids.length) return NO_FACTS;
  const fromKey = dayKeyOf(w.from);
  const toKey = dayKeyOf(w.to);
  const [exams, measurements, remindersDone, consults, diaryDays] = await Promise.all([
    prisma.exam.findMany({ where: { patientId: { in: pids }, status: 'EXTRACTED', createdAt: { gte: w.from, lt: w.to } }, select: { rawExtraction: true } }),
    // medição MANUAL (balança, pressão, glicemia): dado do Health Connect não é "medição anotada"
    prisma.measurement.count({ where: { patientId: { in: pids }, measuredAt: { gte: w.from, lt: w.to }, OR: [{ note: null }, { note: { not: 'Health Connect' } }] } }),
    prisma.reminder.count({ where: { patientId: { in: pids }, done: true, dueDate: { gte: w.from, lt: w.to } } }),
    prisma.patientConsultation.count({ where: { patientId: { in: pids }, scheduledAt: { gte: w.from, lt: w.to }, status: { not: 'cancelled' } } }),
    prisma.dailyLog.count({ where: { patientId: { in: pids }, date: { gte: new Date(`${fromKey}T00:00:00.000Z`), lt: new Date(`${toKey}T00:00:00.000Z`) } } }),
  ]);
  return {
    examsSent: exams.filter((e) => !isExcludedByIdentity(e.rawExtraction)).length,
    measurements,
    remindersDone,
    consults,
    diaryDays,
  };
}

export interface DigestRunResult { monthKey: string; sent: number; full: boolean; cursor: string | null }

/**
 * Uma rodada do mês anterior a `now`. `cursor` = último id processado (continuação de lote cheio).
 * Exportada para teste; devolve quantos resumos saíram e se o lote encheu.
 */
export async function runMonthlyDigest(now: Date = new Date(), cursor?: string): Promise<DigestRunResult> {
  const w = previousMonthWindow(now);
  const appUrl = `${config.webOrigin}${config.webBasePath}`;
  const users = await prisma.user.findMany({
    where: {
      blocked: false, isTest: false, role: 'OWNER', nudgeEmails: true,
      patients: { some: { exams: { some: { status: 'EXTRACTED' } } } },
      ...(cursor ? { id: { gt: cursor } } : {}),
    },
    select: { id: true, name: true, email: true, emailVerified: true },
    orderBy: { id: 'asc' }, take: MAX_PER_RUN,
  });
  let sent = 0;
  for (const u of users) {
    try {
      if (await alreadySentThisMonth(u.id, w.key)) continue; // dedupe por usuário + mês
      const facts = await collectFacts(u.id, w);
      if (!hasRealFacts(facts)) continue; // sem fato real, ninguém recebe nada
      const { title, body } = digestMessage(facts, w.key);
      // 1) central do app (+ push para quem tem token). A notificação gravada é a âncora do dedupe.
      await sendPushToUser(u.id, title, body, { type: DIGEST_TYPE, route: DIGEST_ROUTE, month: w.key });
      // 2) e-mail — só com e-mail verificado (sem bounce para endereço falso). Best-effort.
      if (u.emailVerified) {
        const html = digestEmailHtml({
          name: (u.name || '').split(' ')[0] || '', body, monthKey: w.key,
          ctaUrl: `${appUrl}/#${DIGEST_ROUTE}`,
          unsubUrl: `${appUrl}/api/notifications/unsubscribe?token=${makeUnsubToken(u.id)}`,
        });
        await sendEmail({ to: u.email, subject: title, html });
      }
      sent++;
    } catch (e) {
      console.error('[monthlyDigest] erro usuário', u.id, (e as Error).message);
    }
  }
  const full = users.length >= MAX_PER_RUN;
  return { monthKey: w.key, sent, full, cursor: full ? users[users.length - 1].id : null };
}

/**
 * Inicia o job: agenda o dia 1º às 09h (fuso do usuário) e, no boot, roda na hora se o disparo do
 * mês ainda pode não ter acontecido (dia 1–3) e ninguém recebeu ainda este mês.
 */
export function startMonthlyDigestJob(): void {
  let lastRunMonth: string | null = null;
  let continuations = 0;

  const run = async (opts: { cursor?: string; force?: boolean } = {}): Promise<void> => {
    const now = new Date();
    const thisMonth = monthKeyOf(now);
    try {
      if (!opts.cursor) {
        // tick agendado fora da hora (o agendador nunca espera mais que 1 dia) ou já rodou neste processo
        if (!opts.force && (!isDigestMoment(now) || lastRunMonth === thisMonth)) { schedule(); return; }
        lastRunMonth = thisMonth;
        continuations = 0;
      }
      const r = await runMonthlyDigest(now, opts.cursor);
      const nextCursor: string | undefined = r.full ? r.cursor ?? undefined : undefined;
      console.log(`[monthlyDigest] rodada (${r.monthKey}): ${r.sent} resumo(s)${r.full ? ' — lote cheio, continua em 5 min' : ''}`);
      if (nextCursor && continuations < MAX_CONTINUATIONS) {
        continuations++;
        setTimeout(() => void run({ cursor: nextCursor }), CONTINUATION_MS);
        return;
      }
    } catch (e) {
      console.error('[monthlyDigest] job error:', (e as Error).message);
    }
    schedule();
  };
  const schedule = () => {
    const ms = msUntilNextDigest(new Date());
    setTimeout(() => void run(), Math.min(ms, MAX_TIMEOUT_MS));
  };

  console.log('[monthlyDigest] job iniciado (dia 1º às 09h BRT; só com fato real no mês anterior)');
  void (async () => {
    const now = new Date();
    if (!isDigestDueAtBoot(now)) { schedule(); return; }
    const monthStart = zonedDayStart(`${monthKeyOf(now)}-01`);
    const anyThisMonth = await prisma.notification.count({ where: { type: DIGEST_TYPE, createdAt: { gte: monthStart } } }).catch(() => 1);
    if (anyThisMonth > 0) { lastRunMonth = monthKeyOf(now); schedule(); return; } // já rodou (outro processo)
    await run({ force: true });
  })();
}
