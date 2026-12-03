// REATIVAÇÃO DE QUEM SUMIU E NÃO TEM PUSH (03/12/26) — jobs/activityNudges.ts.
// O gatilho `reactivate` (≥ 14 dias sem abrir, com exame) só alcançava quem tinha device token:
// navegador, iPhone e quem desligou a notificação nunca recebiam nada. Agora há fallback por
// e-mail (respeitando nudgeEmails/descadastro) e o texto é específico: há quantos meses foi o
// último exame e o marcador que pediu atenção — sem cobrança.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { resetDb, createUser, createExam, createItem } from './helpers';
import { prisma } from '../src/prisma';
import { sendEmail } from '../src/utils/mailer';
import { monthsSince, reactivationMessage, reactivationContext, reactivateByEmail } from '../src/jobs/activityNudges';

const sendEmailMock = vi.mocked(sendEmail);
const DIA = 86400_000;
const dayStr = (offset: number) => new Date(Date.now() - offset * DIA).toISOString().slice(0, 10);

async function sumidoSemPush(opts: { days?: number; nudgeEmails?: boolean; emailVerified?: boolean; exam?: boolean } = {}) {
  const u = await createUser();
  await prisma.user.update({
    where: { id: u.user.id },
    data: {
      lastActiveDay: dayStr(opts.days ?? 30),
      nudgeEmails: opts.nudgeEmails ?? true,
      emailVerified: opts.emailVerified ?? true,
    },
  });
  if (opts.exam !== false) {
    const exam = await createExam(u.patient.id, { performedAt: new Date(Date.now() - 75 * DIA) });
    await createItem(exam.id, { name: 'Colesterol LDL', nameCanonical: 'COLESTEROL_LDL', valueNumeric: 165, unit: 'mg/dL', refLow: 0, refHigh: 130, flag: 'HIGH', isAbnormal: true });
  }
  return { ...u, examOwnerId: u.user.id };
}

describe('texto da reativação (puro) — específico, sem cobrança', () => {
  it('monthsSince: arredonda em meses, 0 para datas recentes, null sem data', () => {
    const now = new Date('2026-12-03T12:00:00Z');
    expect(monthsSince(null, now)).toBeNull();
    expect(monthsSince(new Date('2026-12-01T12:00:00Z'), now)).toBe(0);
    expect(monthsSince(new Date('2026-11-01T12:00:00Z'), now)).toBe(1);
    expect(monthsSince(new Date('2026-06-01T12:00:00Z'), now)).toBe(6);
    expect(monthsSince(new Date('2027-01-01T12:00:00Z'), now)).toBe(0); // data no futuro não vira negativo
  });

  it('cita há quantos meses foi o último exame e o marcador em atenção', () => {
    const m = reactivationMessage({ name: 'Maria Souza', monthsSinceLastExam: 2, attentionMarker: 'Colesterol LDL' });
    expect(m.title).toContain('Maria');
    expect(m.body).toContain('há 2 meses');
    expect(m.body).toContain('Colesterol LDL');
    expect(m.body).not.toContain('{{');
  });

  it('sem marcador em atenção: só o tempo do último exame; sem data: versão neutra', () => {
    expect(reactivationMessage({ name: 'João', monthsSinceLastExam: 1, attentionMarker: null }).body).toContain('há 1 mês');
    expect(reactivationMessage({ name: 'João', monthsSinceLastExam: 0, attentionMarker: null }).body).toContain('nas últimas semanas');
    const semData = reactivationMessage({ name: '', monthsSinceLastExam: null, attentionMarker: null });
    expect(semData.title).toContain('Você');
    expect(semData.body).toContain('guardado');
  });

  it('nunca cobra pelo sumiço', () => {
    for (const c of [{ monthsSinceLastExam: 6, attentionMarker: 'TGO' }, { monthsSinceLastExam: 0, attentionMarker: null }, { monthsSinceLastExam: null, attentionMarker: null }]) {
      const t = reactivationMessage({ name: 'Ana', ...c });
      expect((t.title + t.body).toLowerCase()).not.toMatch(/sumiu|cadê|onde você|obrigad|cobr|deveria|abandonou|perdeu/);
    }
  });
});

describe('reactivationContext — última extração e marcador em atenção', () => {
  beforeEach(async () => { await resetDb(); });

  it('devolve meses desde o último exame e o marcador de sinalização mais forte', async () => {
    const u = await sumidoSemPush();
    const exam = await prisma.exam.findFirstOrThrow({ where: { patientId: u.patient.id } });
    await createItem(exam.id, { name: 'TGO', nameCanonical: 'TGO', valueNumeric: 90, unit: 'U/L', refLow: 10, refHigh: 40, flag: 'CRITICAL', isAbnormal: true });
    const ctx = await reactivationContext(u.user.id);
    expect(ctx.monthsSinceLastExam).toBeGreaterThanOrEqual(2); // exame há 75 dias
    expect(ctx.attentionMarker).toBe('TGO');
  });

  it('conta sem exame extraído → contexto vazio', async () => {
    const u = await sumidoSemPush({ exam: false });
    expect(await reactivationContext(u.user.id)).toEqual({ monthsSinceLastExam: null, attentionMarker: null });
  });
});

describe('reactivateByEmail — fallback por e-mail para quem NÃO tem push', () => {
  beforeEach(async () => { await resetDb(); sendEmailMock.mockClear(); });

  it('quem sumiu (30d), tem exame, não tem token e aceita e-mail recebe 1 e-mail com o texto específico + registro in-app', async () => {
    const u = await sumidoSemPush({ days: 30 });
    const sent = await reactivateByEmail(new Set([u.user.id]));
    expect(sent).toBe(1);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const mail = sendEmailMock.mock.calls[0]![0];
    expect(mail.to).toBe(u.user.email);
    expect(mail.subject).toContain('histórico continua aqui');
    const row = await prisma.notification.findFirstOrThrow({ where: { userId: u.user.id, type: 'reactivate' } });
    expect(row.data).toMatchObject({ type: 'reactivate', route: '/evolucao', channel: 'email' });
    expect(row.body).toContain('Colesterol LDL');
  });

  it('cooldown de 30 dias por conta: 2ª passada no mesmo dia não envia de novo', async () => {
    const u = await sumidoSemPush({ days: 30 });
    expect(await reactivateByEmail(new Set([u.user.id]))).toBe(1);
    expect(await reactivateByEmail(new Set([u.user.id]))).toBe(0);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
  });

  it('não entra: quem descadastrou e-mail (nudgeEmails=false), sem e-mail verificado, sem exame, ainda ativo ou com push', async () => {
    const descadastrado = await sumidoSemPush({ days: 30, nudgeEmails: false });
    const naoVerificado = await sumidoSemPush({ days: 30, emailVerified: false });
    const semExame = await sumidoSemPush({ days: 30, exam: false });
    const ativo = await sumidoSemPush({ days: 3 });
    const comPush = await sumidoSemPush({ days: 30 });
    await prisma.deviceToken.create({ data: { userId: comPush.user.id, token: 'tok-1', platform: 'android' } });
    // `owners` é quem TEM exame extraído (vem do banco no job): o "sem exame" fica fora dele.
    const owners = new Set([descadastrado.user.id, naoVerificado.user.id, ativo.user.id, comPush.user.id]);
    expect(await reactivateByEmail(owners)).toBe(0);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });
});
