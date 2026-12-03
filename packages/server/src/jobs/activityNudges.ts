import { prisma } from '../prisma';
import { sendPushToUser } from '../utils/push';
import { sendNudgeEmail } from '../utils/nudgeMail';
import { applyMergeFields, hcStepsByOwner } from '../utils/pushAudience';
import { addDays, brDayKey, dayDiffSp, groupWorkoutDays, isMissingSchema, loadWorkoutRows, noonUtc, validGoal } from '../analysis/workout-week';

/**
 * Scheduler de TRIGGERS AUTOMÁTICOS de atividade/engajamento (tick diário 08h BRT).
 *
 * 5 gatilhos (1 por usuário/dia, por prioridade — nunca dois no mesmo dia):
 *  1. GOAL       🎉 bateu a meta de passos (8k) ONTEM — celebração. Cooldown 3d.
 *  2. STREAK7    🔥 streak ≥ 7 dias e ativo ontem. Cooldown 30d (não celebra toda semana).
 *  3. WORKOUT    🤸 4 a 6 dias sem treino, com meta semanal e fora de pausa — convite leve, sem
 *                culpa ("15 minutinhos leves"). Silencioso com sintoma agudo no Diário. Cooldown 7d.
 *  4. DROP       📉 média 3d < 50% da própria média 30d (base ≥ 4k/dia) — reengajio
 *                educativo ("10 min de caminhada"), NÃO cobrança. Cooldown 7d.
 *  5. REACTIVATE 📂 sumido ≥ 14d com exames no histórico — "seus exames continuam aqui".
 *                Cooldown 30d. Desde 03/12/26 também por E-MAIL para quem não tem push (4b).
 *
 * Anti-spam por Notification type (mesmo padrão do firstExamNudge). Só usuários
 * não bloqueados. Voz educativa do Dr. Exame — celebra comportamento, nunca diagnostica.
 */
const NUDGE_UTC_HOUR = 11; // 08h BRT
const STEPS_GOAL = 8000;
const DAY_MS = 24 * 60 * 60 * 1000;
const REACTIVATE_COOLDOWN_DAYS = 30;
const TYPE_REACTIVATE = 'reactivate';

const dayStr = (offsetDays: number): string => new Date(Date.now() - offsetDays * DAY_MS).toISOString().slice(0, 10);

function msUntilNextUtcHour(targetHour: number): number {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), targetHour, 0, 0, 0));
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
}

/** Já recebeu notificação desse type dentro do cooldown (dias)? */
async function inCooldown(userId: string, type: string, days: number): Promise<boolean> {
  return !!(await prisma.notification.findFirst({
    where: { userId, type, createdAt: { gte: new Date(Date.now() - days * DAY_MS) } },
    select: { id: true },
  }));
}

const avgOf = (days: { date: string; value: number }[], from: number, to: number): number | null => {
  const lo = dayStr(to), hi = dayStr(from);
  const sel = days.filter((d) => d.date >= lo && d.date <= hi);
  return sel.length ? sel.reduce((t, d) => t + d.value, 0) / sel.length : null;
};

// ───────────────────────── REACTIVAÇÃO (texto específico, sem cobrança) ─────────────────────────
// "Faz um tempinho desde sua última visita" não dizia nada daquela conta. Agora o aviso cita há
// quantos meses foi o último exame e, se houve, o marcador que pediu atenção — o valor acumulado
// que a pessoa deixou aqui. Voz de volta bem-vinda, nunca cobrança por ter sumido.

/** "Meses" (arredondado) desde uma data; null sem data. Puro. */
export function monthsSince(date: Date | null | undefined, now: Date = new Date()): number | null {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const days = Math.floor((now.getTime() - date.getTime()) / DAY_MS);
  return Math.max(0, Math.round(days / 30));
}

/** Força da sinalização do marcador (CRITICAL > HIGH/LOW > ABNORMAL > UNKNOWN). */
const FLAG_RANK: Record<string, number> = { CRITICAL: 3, HIGH: 2, LOW: 2, ABNORMAL: 1, UNKNOWN: 0 };

export interface ReactivationContext { monthsSinceLastExam: number | null; attentionMarker: string | null }

/** Da conta: há quantos meses foi o último exame extraído e qual marcador dele pediu atenção. */
export async function reactivationContext(ownerId: string, now: Date = new Date()): Promise<ReactivationContext> {
  const last = await prisma.exam.findFirst({
    where: { patient: { ownerId }, status: 'EXTRACTED' },
    orderBy: [{ performedAt: 'desc' }, { createdAt: 'desc' }],
    select: { performedAt: true, createdAt: true, items: { where: { isAbnormal: true }, select: { name: true, flag: true }, take: 30 } },
  }).catch(() => null);
  if (!last) return { monthsSinceLastExam: null, attentionMarker: null };
  const marker = [...last.items].sort((a, b) => (FLAG_RANK[b.flag] ?? 0) - (FLAG_RANK[a.flag] ?? 0))[0]?.name ?? null;
  return { monthsSinceLastExam: monthsSince(last.performedAt ?? last.createdAt, now), attentionMarker: marker };
}

/** Texto do reativação: específico da conta (último exame, marcador em atenção), sem cobrança. Puro. */
export function reactivationMessage(ctx: { name: string; monthsSinceLastExam: number | null; attentionMarker: string | null }): { title: string; body: string } {
  const first = String(ctx.name || '').split(' ')[0] || 'Você';
  const m = ctx.monthsSinceLastExam;
  const quando = m == null ? '' : m <= 0 ? 'nas últimas semanas' : m === 1 ? 'há 1 mês' : `há ${m} meses`;
  if (ctx.attentionMarker && quando) {
    return {
      title: `${first}, seu histórico continua aqui`,
      body: `Seu último exame foi ${quando} e ${ctx.attentionMarker} precisou de atenção naquela ocasião. Que tal conferir como você está hoje? Tudo o que você já enviou segue guardado. 📋`,
    };
  }
  return {
    title: `${first}, seus exames continuam aqui`,
    body: quando
      ? `Seu último exame foi ${quando}. Seus resultados seguem guardados, com a evolução pronta para quando você quiser olhar. 📋`
      : 'Seu histórico de exames segue guardado aqui, com a evolução pronta para quando você quiser olhar. 📋',
  };
}

// ───────────────────────── RETORNO AO TREINO SEM CULPA (03/12/26, frente FIT) ─────────────────────────
// Quem acompanha treino (meta gravada) e fica 4 a 6 dias sem registrar nenhum treino recebe UM
// convite leve — nunca cobrança. Silencioso para quem está em "semana de pausa", quem marcou
// sintoma agudo (febre, falta de ar, dor) no Diário nos últimos dias, quem nunca treinou e quem
// já recebeu o aviso há menos de 7 dias. A janela é curta de propósito: antes do 14º dia (quando
// a pessoa já esfriou) e depois do 3º (descanso normal de quem treina 3×/semana).

export const WORKOUT_RETURN_TYPE = 'workout_return';
export const WORKOUT_RETURN_COOLDOWN_DAYS = 7;
export const WORKOUT_GAP_MIN_DAYS = 4;
export const WORKOUT_GAP_MAX_DAYS = 6;
/** "≥ 1 treino nos 30 dias anteriores": dias com treino de hoje−30 a ontem. */
export const WORKOUT_LOOKBACK_DAYS = 30;
/** Sintomas do Diário que pedem silêncio ("dor forte" = dor no corpo / dor abdominal). */
export const ACUTE_SYMPTOMS = ['FEBRE', 'FALTA_AR', 'DOR_CORPO', 'DOR_ABDOMINAL'] as const;
/** Sintoma agudo há até N dias (contando hoje) → não insiste. */
export const ACUTE_WINDOW_DAYS = 3;

export interface WorkoutReturnInput {
  /** Meta semanal (2–5); null = não acompanha treino → nunca dispara. */
  goal: number | null;
  pausedUntil: Date | null;
  now?: Date;
  lastWorkoutAt: Date | null;
  workoutsLast30: number;
  acuteSymptomAt: Date | null;
  lastNudgeAt: Date | null;
}

/** Decide se o convite de retorno ao treino dispara. Puro. */
export function shouldNudgeWorkoutReturn(i: WorkoutReturnInput): boolean {
  const now = i.now ?? new Date();
  if (i.goal == null) return false;
  if (i.pausedUntil instanceof Date && i.pausedUntil.getTime() > now.getTime()) return false;
  if (!(i.lastWorkoutAt instanceof Date) || Number.isNaN(i.lastWorkoutAt.getTime())) return false;
  if (!(i.workoutsLast30 >= 1)) return false;
  const gap = dayDiffSp(i.lastWorkoutAt, now);
  if (gap < WORKOUT_GAP_MIN_DAYS || gap > WORKOUT_GAP_MAX_DAYS) return false;
  if (i.acuteSymptomAt instanceof Date && !Number.isNaN(i.acuteSymptomAt.getTime()) && dayDiffSp(i.acuteSymptomAt, now) <= ACUTE_WINDOW_DAYS) return false;
  if (i.lastNudgeAt instanceof Date && now.getTime() - i.lastNudgeAt.getTime() < WORKOUT_RETURN_COOLDOWN_DAYS * DAY_MS) return false;
  return true;
}

/** Texto do convite: acolhedor, sem culpa, com reentrada mínima. Puro. */
export function workoutReturnMessage(name: string): { title: string; body: string } {
  const first = String(name || '').trim().split(/\s+/)[0] || 'Você';
  return {
    title: `Semana corrida, ${first}?`,
    body: 'Tudo bem pausar. Que tal 15 minutinhos leves hoje só para destravar o corpo?',
  };
}

/** Dados da conta para a decisão: último treino (check-in ou Health Connect ≥ 15 min), treinos dos
 *  últimos 30 dias e o sintoma agudo mais recente do Diário (date é @db.Date → dia civil = 1ºs 10 chars). */
export async function workoutReturnContext(ownerId: string, now: Date = new Date()): Promise<Omit<WorkoutReturnInput, 'goal' | 'pausedUntil' | 'lastNudgeAt' | 'now'>> {
  const today = brDayKey(now);
  const since = new Date(`${addDays(today, -(WORKOUT_LOOKBACK_DAYS + WORKOUT_GAP_MAX_DAYS))}T00:00:00Z`);
  const byDay = groupWorkoutDays(await loadWorkoutRows({ patient: { ownerId } }, since));
  const dates = [...byDay.keys()].sort();
  const lastKey = dates[dates.length - 1] ?? null;
  const acute = await prisma.dailyLog.findFirst({
    where: { patient: { ownerId }, symptoms: { hasSome: [...ACUTE_SYMPTOMS] }, date: { gte: noonUtc(addDays(today, -ACUTE_WINDOW_DAYS)) } },
    orderBy: { date: 'desc' },
    select: { date: true },
  }).catch(() => null);
  return {
    lastWorkoutAt: lastKey ? noonUtc(lastKey) : null,
    workoutsLast30: dates.filter((k) => k >= addDays(today, -WORKOUT_LOOKBACK_DAYS) && k < today).length,
    acuteSymptomAt: acute ? noonUtc(acute.date.toISOString().slice(0, 10)) : null,
  };
}

/** Avalia e envia o convite de retorno (1 push + registro in-app, que é o controle do cooldown).
 *  Devolve true se enviou. Exportado p/ teste; o job chama dentro da passada diária. */
export async function sendWorkoutReturnIfDue(userId: string, name: string, prefs: { goal: number | null; pausedUntil: Date | null }, now: Date = new Date()): Promise<boolean> {
  const last = await prisma.notification.findFirst({ where: { userId, type: WORKOUT_RETURN_TYPE }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
  const ctx = await workoutReturnContext(userId, now);
  if (!shouldNudgeWorkoutReturn({ ...prefs, ...ctx, now, lastNudgeAt: last?.createdAt ?? null })) return false;
  const msg = workoutReturnMessage(name);
  await sendPushToUser(userId, msg.title, msg.body, { type: WORKOUT_RETURN_TYPE, route: '/' });
  return true;
}

/** Metas de treino de todas as contas que acompanham (tabela nova: ausente em produção → ninguém). */
async function loadAllWorkoutPrefs(): Promise<Map<string, { goal: number | null; pausedUntil: Date | null }>> {
  try {
    const rows = await prisma.userUiPreference.findMany({ where: { workoutGoal: { not: null } }, select: { userId: true, workoutGoal: true, workoutPausedUntil: true } });
    return new Map(rows.map((r) => [r.userId, { goal: validGoal(r.workoutGoal), pausedUntil: r.workoutPausedUntil }]));
  } catch (e) {
    if (isMissingSchema(e)) return new Map();
    throw e;
  }
}

export function startActivityNudgeJob(): void {
  const run = async () => {
    try {
      console.log(`[activityNudges] tick 08h BRT @ ${new Date().toISOString()}`);

      // Candidatos: alcançáveis (push chega) e não bloqueados.
      const users = await prisma.user.findMany({
        where: { blocked: false, deviceTokens: { some: {} } },
        select: { id: true, name: true, streakDays: true, lastActiveDay: true },
        take: 5000,
      });
      const stepsByOwner = await hcStepsByOwner(35);
      const workoutPrefs = await loadAllWorkoutPrefs();
      const withExtractedExam = new Set(
        (await prisma.patient.findMany({
          where: { exams: { some: { status: 'EXTRACTED' } } },
          select: { ownerId: true },
        })).map((p) => p.ownerId),
      );

      let counts = { goal: 0, streak7: 0, workoutReturn: 0, drop: 0, reactivate: 0, reactivateEmail: 0 };
      for (const u of users) {
        const steps = stepsByOwner.get(u.id);
        const stepsYesterday = steps?.find((d) => d.date === dayStr(1))?.value;
        const ctx = { name: u.name, streakDays: u.streakDays, stepsYesterday };
        const send = (type: string, title: string, body: string, route: string) =>
          sendPushToUser(u.id, applyMergeFields(title, ctx), applyMergeFields(body, ctx), { type, route });

        // 1. GOAL — meta batida ontem (celebração; 3d de cooldown p/ não virar rotina)
        if (stepsYesterday != null && stepsYesterday >= STEPS_GOAL && !(await inCooldown(u.id, 'activity_goal', 3))) {
          await send('activity_goal',
            '🎉 {{nome}}, meta batida ontem!',
            `Foram {{passosOntem}} passos — a partir de 8 mil por dia é onde a ciência vê o maior ganho pra coração e metabolismo. Segue esse ritmo! 💚`,
            '/evolucao');
          counts.goal++;
          continue;
        }

        // 2. STREAK7 — constância rara (≥7d e ativo ontem); celebra 1x/mês no máximo
        if (u.streakDays >= 7 && u.lastActiveDay === dayStr(1) && !(await inCooldown(u.id, 'streak7', 30))) {
          await send('streak7',
            '🔥 {{streak}} dias seguidos, {{nome}}!',
            'Constância é o que muda exame de verdade — e você está entregando. O Dr. Exame registrou (e aplaudiu).',
            '/');
          counts.streak7++;
          continue;
        }

        // 3. WORKOUT_RETURN — 4 a 6 dias sem treino, com meta semanal e fora de pausa: convite leve,
        //    sem culpa (a decisão pura + o silêncio por sintoma agudo ficam em shouldNudgeWorkoutReturn)
        const wp = workoutPrefs.get(u.id);
        if (wp && !(await inCooldown(u.id, WORKOUT_RETURN_TYPE, WORKOUT_RETURN_COOLDOWN_DAYS))
          && await sendWorkoutReturnIfDue(u.id, u.name, wp)) {
          counts.workoutReturn++;
          continue;
        }

        // 4. DROP — atividade caiu pela metade vs. a própria média (convite, não cobrança)
        if (steps?.length) {
          const avg3 = avgOf(steps, 1, 3);
          const avg30 = avgOf(steps, 4, 33);
          const daysWithData = steps.filter((d) => d.date >= dayStr(3) && d.date <= dayStr(1)).length;
          if (avg3 != null && avg30 != null && avg30 >= 4000 && avg3 < avg30 * 0.5 && daysWithData >= 2
            && !(await inCooldown(u.id, 'activity_drop', 7))) {
            await send('activity_drop',
              '{{nome}}, o corpo sente a pausa',
              'Sua média de passos caiu pela metade nos últimos 3 dias. 10 minutos de caminhada já ajudam pressão, açúcar e humor — dá pra encaixar um hoje?',
              '/evolucao');
            counts.drop++;
            continue;
          }
        }

        // 5. REACTIVATE — sumido 14d+, com histórico (o app tem valor acumulado a relembrar)
        if (u.lastActiveDay && u.lastActiveDay <= dayStr(14) && withExtractedExam.has(u.id)
          && !(await inCooldown(u.id, TYPE_REACTIVATE, REACTIVATE_COOLDOWN_DAYS))) {
          const msg = reactivationMessage({ name: u.name, ...(await reactivationContext(u.id)) });
          await sendPushToUser(u.id, msg.title, msg.body, { type: TYPE_REACTIVATE, route: '/evolucao', channel: 'push' });
          counts.reactivate++;
        }
      }

      // 4b. REACTIVATE por E-MAIL (03/12/26) — quem NÃO tem push (navegador, iPhone, notificação
      // desligada no Android) antes nunca era chamado de volta: o gatilho filtrava por token.
      try {
        counts.reactivateEmail = await reactivateByEmail(withExtractedExam);
      } catch (e) {
        console.error('[activityNudges] reativação por e-mail falhou:', (e as Error).message);
      }
      console.log(`[activityNudges] goal=${counts.goal} streak7=${counts.streak7} workoutReturn=${counts.workoutReturn} drop=${counts.drop} reactivate=${counts.reactivate} reactivateEmail=${counts.reactivateEmail}`);
    } catch (e) {
      console.error('[activityNudges] job error:', (e as Error).message);
    }
    scheduleNext();
  };
  const scheduleNext = () => {
    const ms = msUntilNextUtcHour(NUDGE_UTC_HOUR);
    console.log(`[activityNudges] próximo disparo 08h BRT em ${Math.round(ms / 60000)} min`);
    setTimeout(run, ms);
  };
  console.log('[activityNudges] job iniciado (meta 8k, streak 7d, retorno ao treino 4–6d, queda de atividade, reativação 14d — push e e-mail)');
  scheduleNext();
}

/**
 * Reativação por E-MAIL (4b, 03/12/26): contas sem token de push, não bloqueadas, com exame
 * extraído, sem abrir há ≥ `inactiveDay`, que aceitam e-mail de dica e verificaram a conta.
 * Mesma regra e o MESMO cooldown de 30 dias por conta do canal push — o registro in-app tipo
 * 'reactivate' é o controle dos dois. O texto é o mesmo (específico, sem cobrança). Devolve
 * quantos enviou. Exportado para teste; o job chama depois da passada de push.
 */
export async function reactivateByEmail(examOwners: ReadonlySet<string>, inactiveDay: string = dayStr(14)): Promise<number> {
  const candidates = await prisma.user.findMany({
    where: { blocked: false, deviceTokens: { none: {} }, nudgeEmails: true, emailVerified: true, lastActiveDay: { lte: inactiveDay } },
    select: { id: true, name: true, email: true },
    take: 5000,
  });
  let sent = 0;
  for (const u of candidates) {
    if (!examOwners.has(u.id) || (await inCooldown(u.id, TYPE_REACTIVATE, REACTIVATE_COOLDOWN_DAYS))) continue;
    const msg = reactivationMessage({ name: u.name, ...(await reactivationContext(u.id)) });
    await prisma.notification.create({
      data: { userId: u.id, type: TYPE_REACTIVATE, title: msg.title, body: msg.body, data: { type: TYPE_REACTIVATE, route: '/evolucao', channel: 'email' } },
    }).catch(() => {});
    await sendNudgeEmail({ to: u.email, userId: u.id, firstName: u.name.split(' ')[0] || 'Você', title: msg.title, body: msg.body });
    sent++;
  }
  return sent;
}
