/**
 * "Tomei" (evolução 03/12, frente MEDS) — lógica PURA do que é "hoje" para remédio.
 *  • `takenTodayAt`         → o autorrelato "tomado" (Medication.lastAdministeredAt) é de HOJE?
 *  • `dueTodayMedReminders` → lembretes de remédio de uso contínuo (recorrentes) que vencem HOJE.
 * Sem fetch, sem relógio próprio (recebe `now`), sem JSX — testado em takenToday.test.ts.
 *
 * REGRA DE SAÚDE: tudo aqui é REGISTRO da própria pessoa. Nada deriva dose, atraso, adesão ou
 * conduta — por isso nenhum texto diz "atrasou", "pulou" ou cita dose.
 */

export const DAY_MS = 86_400_000;

/** Início do dia de calendário LOCAL (meia-noite) do instante `t`. */
export function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

const toMs = (v: string | number | Date | null | undefined): number => {
  if (v == null) return Number.NaN;
  if (typeof v === 'number') return v;
  if (v instanceof Date) return v.getTime();
  return new Date(v).getTime();
};

const pad2 = (n: number) => String(n).padStart(2, '0');

/** "HH:MM" no fuso local. Instante inválido/ausente → string vazia. */
export function fmtClock(v: string | number | Date | null | undefined): string {
  const t = toMs(v);
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** "dd/mm às HH:MM" no fuso local — legenda de um registro anterior. Instante inválido → ''. */
export function fmtDayClock(v: string | number | Date | null | undefined): string {
  const t = toMs(v);
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} às ${fmtClock(t)}`;
}

/**
 * "HH:MM" quando o autorrelato "tomado" é de HOJE (dia de calendário local de `now`);
 * senão `null` — ontem, amanhã, inválido ou nulo. É o que liga o estado "Tomado hoje às HH:MM".
 * Um registro de ONTEM não vira "você não tomou": só devolve null e o botão volta a aparecer.
 */
export function takenTodayAt(iso: string | number | Date | null | undefined, now: number): string | null {
  const t = toMs(iso);
  if (!Number.isFinite(t)) return null;
  const start = startOfDay(now);
  if (t < start || t >= start + DAY_MS) return null;
  return fmtClock(t);
}

// ── Lembretes de remédio que vencem hoje (cartão da Home) ───────────────────────────────────

/** Tipo do lembrete de remédio na Agenda (utils/reminderConstants do servidor: 'medicamento'). */
export const MED_REMINDER_TYPE = 'medicamento';
/** Teto de linhas no cartão da Home; o resto fica no "Ver todos" (evita cartão-lista na Home). */
export const MAX_TODAY_MEDS = 6;

/** O mínimo que a função lê de um lembrete vindo de GET /reminders (campos soltos de propósito). */
export interface MedReminderInput {
  id?: unknown;
  patientId?: unknown;
  type?: unknown;
  recurrence?: unknown;
  dueDate?: unknown;
  done?: unknown;
  endedAt?: unknown;
  title?: unknown;
}

export interface DueTodayMed {
  id: string;
  title: string;
  /** ISO da ocorrência de hoje. */
  dueDate: string;
  /** "HH:MM" do horário. */
  time: string;
  /** Já marcado como tomado hoje (ainda dá para desfazer enquanto o servidor não rolar a série). */
  done: boolean;
}

/**
 * Lembretes de remédio de USO CONTÍNUO (recorrentes) que vencem HOJE para o paciente selecionado.
 *  • só `type === 'medicamento'` com recorrência (lembrete pontual fica no "Pra você fazer");
 *  • só o paciente selecionado (a conta pode ter dependentes);
 *  • dueDate dentro do dia de calendário de `now` — ontem já rolou/já foi, amanhã não é hoje;
 *  · lembrete já concluído HOJE entra com `done: true` (para mostrar o riscado e o "Desfazer")
 *    e sai sozinho quando o servidor rola a série para amanhã.
 * Ordem: pendentes primeiro, por horário; depois os marcados. Nunca lança — dado torto é ignorado.
 */
export function dueTodayMedReminders(reminders: unknown, now: number, patientId: string | null | undefined): DueTodayMed[] {
  if (!Array.isArray(reminders) || !patientId) return [];
  const start = startOfDay(now);
  const end = start + DAY_MS;
  const out: DueTodayMed[] = [];
  for (const item of reminders as MedReminderInput[]) {
    if (!item || typeof item !== 'object') continue;
    if (item.type !== MED_REMINDER_TYPE) continue;
    if (!item.recurrence) continue;
    if (item.patientId !== patientId) continue;
    if (item.endedAt) continue;
    const due = toMs(item.dueDate as string | number | Date | null | undefined);
    if (!Number.isFinite(due) || due < start || due >= end) continue;
    out.push({
      id: String(item.id),
      title: String(item.title || 'Remédio').trim() || 'Remédio',
      dueDate: new Date(due).toISOString(),
      time: fmtClock(due),
      done: item.done === true,
    });
  }
  out.sort((a, b) => Number(a.done) - Number(b.done) || a.dueDate.localeCompare(b.dueDate));
  return out.slice(0, MAX_TODAY_MEDS);
}

/** Quantos ainda não foram marcados hoje. */
export const pendingTodayMeds = (rows: DueTodayMed[]): number => rows.filter((r) => !r.done).length;

// ── Aviso entre cartões ─────────────────────────────────────────────────────────────────────

/**
 * Evento de `window` disparado depois de marcar/desfazer um lembrete — mesmo mecanismo que o app
 * já usa entre telas (`creditsChanged`, `notificationsChanged`, `selPatientChanged`). Quem escuta
 * (este cartão, "Pra você fazer", a Agenda) recarrega os próprios dados.
 */
export const REMINDERS_CHANGED_EVENT = 'remindersChanged';

/** Dispara o evento. Fora do navegador (teste/SSR) é no-op. */
export function notifyRemindersChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(REMINDERS_CHANGED_EVENT));
}
