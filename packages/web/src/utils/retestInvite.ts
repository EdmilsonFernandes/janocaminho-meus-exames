/**
 * Convite de lembrete para repetir o exame — lógica PURA (evolução 03/12/26, frente EXAM).
 *
 * "Convite de lembrete no momento aha" (Ideia 1 da pesquisa de retenção): a pessoa acabou de ver
 * que um valor saiu da faixa e o app pergunta ali, na tela do exame, se ela quer ser lembrada de
 * repetir. As regras de QUANDO perguntar moram aqui (sem React, testáveis); o cartão
 * (components/exams/RetestInviteCard.tsx) só busca os fatos e desenha.
 *
 * Limite de saúde (o app educa, não prescreve): o prazo é o da regra já existente no servidor
 * (server/src/analysis/retest.ts — 3 meses com valor fora da faixa, 12 com tudo normal) e o texto
 * sempre devolve a decisão ao médico.
 */
import { cleanExtractedLabel } from './examDisplay';

/** Meses até repetir quando há valor fora da faixa — espelha RETEST_MONTHS_ABNORMAL do servidor. */
export const RETEST_MONTHS_ABNORMAL = 3;
/** "Agora não" vale 30 dias (por exame e por usuário). */
export const RETEST_INVITE_SNOOZE_DAYS = 30;
/** Antecedências padrão da agenda (1 dia · 5 h · na hora), em minutos — igual ao formulário dela. */
export const DEFAULT_NOTIFY_OFFSETS = [1440, 300, 0] as const;

const SNOOZE_PREFIX = 'dx_retest_invite_snooze_';
const DAY_MS = 86_400_000;

/** O mínimo que o convite precisa saber do localStorage (facilita o teste com um objeto falso). */
export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** localStorage do navegador, ou null quando não existe/está bloqueado (modo privado, teste node). */
export function safeLocalStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null; // modo privado / storage bloqueado
  }
}

// ── quando perguntar ──────────────────────────────────────────────────────────

export interface RetestInviteFacts {
  /** O exame tem ao menos um valor fora da faixa. */
  hasAbnormal: boolean;
  /** Já existe na agenda um lembrete de repetição para este exame. */
  hasRetestReminder: boolean;
  /** ISO do "Agora não" (null = nunca adiou). */
  snoozedAt: string | null;
  /** Prazo de repetição (ISO). Já passado → não pergunta (o "próximo exame" da Home já avisa). */
  dueAt?: string | null;
  now?: Date;
}

/** "Agora não" recente (< 30 dias) impede o convite. Data ilegível não impede nada. */
export function isSnoozed(snoozedAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!snoozedAt) return false;
  const t = Date.parse(snoozedAt);
  if (!Number.isFinite(t)) return false;
  return now.getTime() - t < RETEST_INVITE_SNOOZE_DAYS * DAY_MS;
}

/** Dias até a data (arredondado para cima, como o servidor; negativo = já passou). */
export function daysUntil(iso: string, now: Date = new Date()): number {
  return Math.ceil((Date.parse(iso) - now.getTime()) / DAY_MS);
}

/** O convite aparece UMA vez: valor fora da faixa, sem lembrete, sem "Agora não" recente e com o prazo no futuro. */
export function shouldShowRetestInvite(f: RetestInviteFacts): boolean {
  if (!f.hasAbnormal || f.hasRetestReminder) return false;
  if (isSnoozed(f.snoozedAt, f.now)) return false;
  if (f.dueAt != null && daysUntil(f.dueAt, f.now) <= 0) return false;
  return true;
}

// ── "Agora não" (localStorage, por usuário + exame) ───────────────────────────

export function snoozeStorageKey(userId: string | null | undefined, examId: string): string {
  return `${SNOOZE_PREFIX}${userId || 'anon'}:${examId}`;
}

export function readRetestSnooze(storage: StorageLike | null | undefined, userId: string | null | undefined, examId: string): string | null {
  try {
    return storage?.getItem(snoozeStorageKey(userId, examId)) ?? null;
  } catch {
    return null;
  }
}

/** Grava o "Agora não". Devolve o ISO guardado, ou null se o armazenamento não está disponível (não gravou). */
export function snoozeRetestInvite(storage: StorageLike | null | undefined, userId: string | null | undefined, examId: string, now: Date = new Date()): string | null {
  if (!storage) return null;
  const iso = now.toISOString();
  try {
    storage.setItem(snoozeStorageKey(userId, examId), iso);
    return iso;
  } catch {
    return null;
  }
}

export function clearRetestSnooze(storage: StorageLike | null | undefined, userId: string | null | undefined, examId: string): void {
  try {
    storage?.removeItem(snoozeStorageKey(userId, examId));
  } catch {
    /* sem storage — nada a limpar */
  }
}

/** Id do usuário logado (o app guarda o objeto `user` no localStorage no login). null se não dá pra saber. */
export function currentUserId(storage: StorageLike | null | undefined = safeLocalStorage()): string | null {
  try {
    const raw = storage?.getItem('user');
    if (!raw) return null;
    const id = (JSON.parse(raw) as { id?: unknown } | null)?.id;
    return typeof id === 'string' && id ? id : null;
  } catch {
    return null;
  }
}

// ── prazo e lembrete ──────────────────────────────────────────────────────────

/** Soma meses em UTC com ajuste de fim de mês (31/11 → 30/11) — idêntico ao addMonths do servidor. */
export function addMonthsUtc(d: Date, months: number): Date {
  const out = new Date(d.getTime());
  const day = out.getUTCDate();
  out.setUTCMonth(out.getUTCMonth() + months);
  if (out.getUTCDate() !== day) out.setUTCDate(0);
  return out;
}

/** Prazo de repetição (ISO) a partir da data do exame. null sem data válida. */
export function retestDueAt(examDate: string | Date | null | undefined, months: number = RETEST_MONTHS_ABNORMAL): string | null {
  if (!examDate) return null;
  const d = new Date(examDate);
  if (Number.isNaN(d.getTime())) return null;
  return addMonthsUtc(d, months).toISOString();
}

/** Rótulo do botão principal. O padrão é o marco de 3 meses; perto do prazo, diz os dias (nunca promete "3 meses" para daqui a 10 dias). */
export function retestPrimaryLabel(days: number): string {
  if (days >= 60) return 'Sim, me lembre em 3 meses';
  return days === 1 ? 'Sim, me lembre amanhã' : `Sim, me lembre em ${days} dias`;
}

/** Título do lembrete na agenda: "Refazer <nome do exame>" (o mesmo texto reconhece o lembrete depois). */
export function retestReminderTitle(examTitle: string | null | undefined): string {
  const pretty = cleanExtractedLabel(examTitle, 'este exame', 80).text;
  return `Refazer ${pretty}`;
}

export interface ReminderLike {
  type?: string | null;
  title?: string | null;
  done?: boolean | null;
}

/** É o lembrete de repetição deste exame? (tipo "exame" + título "Refazer …" deste exame). */
export function isRetestReminder(r: ReminderLike | null | undefined, examTitle: string | null | undefined): boolean {
  if (!r || r.type !== 'exame' || typeof r.title !== 'string') return false;
  return r.title.trim() === retestReminderTitle(examTitle);
}

export interface RetestReminderPayload {
  patientId: string;
  title: string;
  dueDate: string;
  note: string;
  type: 'exame';
  notifyOffsetsMin: number[];
}

/** Corpo do POST /api/reminders — mesmo formato que o formulário da agenda envia. */
export function retestReminderPayload(p: { examTitle: string | null | undefined; patientId: string; dueAt: string; notifyOffsetsMin?: number[] }): RetestReminderPayload {
  // 09:00 no horário local do aparelho, como a agenda (o prazo do servidor é só a DATA).
  const day = p.dueAt.slice(0, 10);
  return {
    patientId: p.patientId,
    title: retestReminderTitle(p.examTitle),
    dueDate: new Date(`${day}T09:00`).toISOString(),
    note: 'Lembrete de repetição criado a partir do exame. O prazo certo é o que o seu médico indicar.',
    type: 'exame',
    notifyOffsetsMin: [...(p.notifyOffsetsMin ?? DEFAULT_NOTIFY_OFFSETS)],
  };
}
