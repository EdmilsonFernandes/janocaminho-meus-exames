import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NOTIFY_OFFSETS,
  RETEST_INVITE_SNOOZE_DAYS,
  addMonthsUtc,
  clearRetestSnooze,
  currentUserId,
  isRetestReminder,
  isSnoozed,
  readRetestSnooze,
  retestDueAt,
  retestPrimaryLabel,
  retestReminderPayload,
  retestReminderTitle,
  shouldShowRetestInvite,
  snoozeRetestInvite,
  type StorageLike,
} from './retestInvite';

const DAY = 86_400_000;
const now = new Date('2026-12-03T12:00:00.000Z');
const iso = (daysAgo: number) => new Date(now.getTime() - daysAgo * DAY).toISOString();

/** localStorage de mentira: só o que o módulo usa, com as mesmas exceções do real quando bloqueado. */
function fakeStorage(initial: Record<string, string> = {}): StorageLike & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, String(v)); },
    removeItem: (k) => { data.delete(k); },
  };
}

describe('shouldShowRetestInvite — quando o convite aparece', () => {
  it('mostra quando há valor fora da faixa e ainda não há lembrete', () => {
    expect(shouldShowRetestInvite({ hasAbnormal: true, hasRetestReminder: false, snoozedAt: null, now })).toBe(true);
    // com prazo informado no futuro, continua mostrando
    expect(shouldShowRetestInvite({ hasAbnormal: true, hasRetestReminder: false, snoozedAt: null, dueAt: iso(-80), now })).toBe(true);
  });

  it('não mostra com tudo normal', () => {
    expect(shouldShowRetestInvite({ hasAbnormal: false, hasRetestReminder: false, snoozedAt: null, now })).toBe(false);
    expect(shouldShowRetestInvite({ hasAbnormal: false, hasRetestReminder: false, snoozedAt: null, dueAt: iso(-80), now })).toBe(false);
  });

  it('não mostra quando já existe lembrete de repetição para o exame', () => {
    expect(shouldShowRetestInvite({ hasAbnormal: true, hasRetestReminder: true, snoozedAt: null, now })).toBe(false);
  });

  it('não mostra se a pessoa respondeu "agora não" há menos de 30 dias', () => {
    expect(shouldShowRetestInvite({ hasAbnormal: true, hasRetestReminder: false, snoozedAt: iso(1), now })).toBe(false);
    expect(shouldShowRetestInvite({ hasAbnormal: true, hasRetestReminder: false, snoozedAt: iso(29), now })).toBe(false);
    expect(isSnoozed(iso(RETEST_INVITE_SNOOZE_DAYS - 1), now)).toBe(true);
  });

  it('volta a mostrar depois de 30 dias', () => {
    expect(shouldShowRetestInvite({ hasAbnormal: true, hasRetestReminder: false, snoozedAt: iso(30), now })).toBe(true);
    expect(shouldShowRetestInvite({ hasAbnormal: true, hasRetestReminder: false, snoozedAt: iso(45), now })).toBe(true);
    expect(isSnoozed(iso(RETEST_INVITE_SNOOZE_DAYS), now)).toBe(false);
  });

  it('"agora não" ilegível ou ausente não bloqueia', () => {
    expect(shouldShowRetestInvite({ hasAbnormal: true, hasRetestReminder: false, snoozedAt: 'não é data', now })).toBe(true);
    expect(shouldShowRetestInvite({ hasAbnormal: true, hasRetestReminder: false, snoozedAt: '', now })).toBe(true);
  });

  it('prazo já passado (ou é hoje) não pergunta — exame antigo; o "próximo exame" da Home já cuida disso', () => {
    expect(shouldShowRetestInvite({ hasAbnormal: true, hasRetestReminder: false, snoozedAt: null, dueAt: iso(1), now })).toBe(false);
    expect(shouldShowRetestInvite({ hasAbnormal: true, hasRetestReminder: false, snoozedAt: null, dueAt: iso(95), now })).toBe(false);
    expect(shouldShowRetestInvite({ hasAbnormal: true, hasRetestReminder: false, snoozedAt: null, dueAt: now.toISOString(), now })).toBe(false);
    // prazo a partir de amanhã ainda vale
    expect(shouldShowRetestInvite({ hasAbnormal: true, hasRetestReminder: false, snoozedAt: null, dueAt: iso(-1), now })).toBe(true);
  });
});

describe('"Agora não" — guarda por usuário e por exame', () => {
  it('grava com timestamp, lê de volta e limpa', () => {
    const s = fakeStorage();
    expect(readRetestSnooze(s, 'u1', 'e1')).toBeNull();
    const saved = snoozeRetestInvite(s, 'u1', 'e1', now);
    expect(saved).toBe(now.toISOString());
    expect(readRetestSnooze(s, 'u1', 'e1')).toBe(now.toISOString());
    clearRetestSnooze(s, 'u1', 'e1');
    expect(readRetestSnooze(s, 'u1', 'e1')).toBeNull();
  });

  it('o "agora não" de um exame não cala o de outro, nem o de outro usuário', () => {
    const s = fakeStorage();
    snoozeRetestInvite(s, 'u1', 'e1', now);
    expect(isSnoozed(readRetestSnooze(s, 'u1', 'e1'), now)).toBe(true);
    expect(isSnoozed(readRetestSnooze(s, 'u1', 'e2'), now)).toBe(false);
    expect(isSnoozed(readRetestSnooze(s, 'u2', 'e1'), now)).toBe(false);
  });

  it('storage ausente ou bloqueado não quebra: grava devolve null e leitura devolve null', () => {
    expect(snoozeRetestInvite(null, 'u1', 'e1', now)).toBeNull();
    expect(readRetestSnooze(undefined, 'u1', 'e1')).toBeNull();
    const blocked: StorageLike = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
      removeItem: () => { throw new Error('blocked'); },
    };
    expect(snoozeRetestInvite(blocked, 'u1', 'e1', now)).toBeNull();
    expect(readRetestSnooze(blocked, 'u1', 'e1')).toBeNull();
    expect(() => clearRetestSnooze(blocked, 'u1', 'e1')).not.toThrow();
  });

  it('usuário sem id cai numa chave "anon" (nunca undefined no localStorage)', () => {
    const s = fakeStorage();
    snoozeRetestInvite(s, null, 'e1', now);
    expect(isSnoozed(readRetestSnooze(s, null, 'e1'), now)).toBe(true);
    expect(isSnoozed(readRetestSnooze(s, 'u1', 'e1'), now)).toBe(false);
  });
});

describe('currentUserId — lê o usuário do localStorage', () => {
  it('devolve o id guardado pelo login', () => {
    expect(currentUserId(fakeStorage({ user: JSON.stringify({ id: 'u-99', name: 'Ana' }) }))).toBe('u-99');
  });
  it('sem usuário, JSON quebrado ou sem id → null', () => {
    expect(currentUserId(fakeStorage())).toBeNull();
    expect(currentUserId(fakeStorage({ user: '{oops' }))).toBeNull();
    expect(currentUserId(fakeStorage({ user: JSON.stringify({ name: 'Ana' }) }))).toBeNull();
    expect(currentUserId(fakeStorage({ user: JSON.stringify({ id: 42 }) }))).toBeNull();
  });
});

describe('prazo de repetição — mesma conta do servidor (analysis/retest.ts)', () => {
  it('3 meses depois da data do exame, em UTC; dia que não existe no mês alvo vira o último dia dele', () => {
    expect(retestDueAt('2026-03-07T10:00:00.000Z')).toBe('2026-06-07T10:00:00.000Z');
    expect(retestDueAt('2026-01-31T12:00:00.000Z')).toBe('2026-04-30T12:00:00.000Z'); // 31/04 não existe → 30/04
    expect(addMonthsUtc(new Date('2026-11-30T00:00:00Z'), 3).toISOString()).toBe('2027-02-28T00:00:00.000Z'); // 30/02 não existe → 28/02
  });
  it('sem data válida → null', () => {
    expect(retestDueAt(null)).toBeNull();
    expect(retestDueAt('')).toBeNull();
    expect(retestDueAt('amanhã')).toBeNull();
  });
});

describe('retestPrimaryLabel — o botão diz o prazo de verdade', () => {
  it('marco de 3 meses quando o prazo está longe', () => {
    expect(retestPrimaryLabel(90)).toBe('Sim, me lembre em 3 meses');
    expect(retestPrimaryLabel(60)).toBe('Sim, me lembre em 3 meses');
  });
  it('perto do prazo diz os dias (nunca "3 meses" para daqui a 10 dias)', () => {
    expect(retestPrimaryLabel(10)).toBe('Sim, me lembre em 10 dias');
    expect(retestPrimaryLabel(1)).toBe('Sim, me lembre amanhã');
  });
});

describe('lembrete de repetição — título, reconhecimento e payload', () => {
  it('título "Refazer <exame>", com o nome limpo', () => {
    expect(retestReminderTitle('Hemograma completo')).toBe('Refazer Hemograma completo');
    expect(retestReminderTitle('  Exame   de  sangue  ')).toBe('Refazer Exame de sangue');
    expect(retestReminderTitle('')).toBe('Refazer este exame');
  });

  it('reconhece o lembrete deste exame (tipo exame + mesmo título), concluído ou não', () => {
    expect(isRetestReminder({ type: 'exame', title: 'Refazer Hemograma completo', done: false }, 'Hemograma completo')).toBe(true);
    expect(isRetestReminder({ type: 'exame', title: '  Refazer Hemograma completo ', done: true }, 'Hemograma completo')).toBe(true);
    expect(isRetestReminder({ type: 'consulta', title: 'Refazer Hemograma completo' }, 'Hemograma completo')).toBe(false);
    expect(isRetestReminder({ type: 'exame', title: 'Refazer Glicemia' }, 'Hemograma completo')).toBe(false);
    expect(isRetestReminder(null, 'Hemograma completo')).toBe(false);
    expect(isRetestReminder({ type: 'exame' }, 'Hemograma completo')).toBe(false);
  });

  it('payload igual ao da agenda: type exame, paciente do exame, 09:00 do dia do prazo e antecedências padrão', () => {
    const p = retestReminderPayload({ examTitle: 'Hemograma completo', patientId: 'p-1', dueAt: '2027-03-07T10:00:00.000Z' });
    expect(p).toMatchObject({
      patientId: 'p-1',
      title: 'Refazer Hemograma completo',
      type: 'exame',
      notifyOffsetsMin: [...DEFAULT_NOTIFY_OFFSETS],
    });
    const local = new Date(p.dueDate); // 09:00 no horário local, no dia do prazo
    expect([local.getFullYear(), local.getMonth() + 1, local.getDate(), local.getHours()]).toEqual([2027, 3, 7, 9]);
    expect(p.note).toContain('médico');
  });
});
