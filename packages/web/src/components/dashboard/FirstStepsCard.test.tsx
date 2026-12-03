// @vitest-environment node
/**
 * "Seus primeiros passos" (plano de evolução, 03/12/26): a janela é pura — aparece na 1ª semana
 * depois do 1º exame lido, até completar ou dispensar; veterano nunca vê.
 */
import { describe, expect, it } from 'vitest';
import { FIRST_STEPS_DAYS, firstStepsWindow } from './FirstStepsCard';

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 3, 9, 0, 0).getTime();
const iso = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();

describe('firstStepsWindow', () => {
  it('sem exame, sem exame lido (data nula) ou já dispensado → não mostra', () => {
    expect(firstStepsWindow({ exams: 0, lastExamAt: null, anchorIso: null, dismissed: false, now: NOW }).show).toBe(false);
    expect(firstStepsWindow({ exams: 1, lastExamAt: null, anchorIso: null, dismissed: false, now: NOW }).show).toBe(false);
    expect(firstStepsWindow({ exams: 1, lastExamAt: iso(1), anchorIso: iso(1), dismissed: true, now: NOW }).show).toBe(false);
  });

  it('1º exame visto hoje (sem âncora guardada) começa a semana hoje e pede para guardar a âncora', () => {
    expect(firstStepsWindow({ exams: 1, lastExamAt: iso(0), anchorIso: null, dismissed: false, now: NOW })).toEqual({ show: true, anchorToSave: new Date(NOW).toISOString(), daysSince: 0 });
  });

  it('com âncora guardada mostra até o 7º dia (mesmo com 2º exame na semana); no 8º some', () => {
    for (const d of [0, 1, 7]) expect(firstStepsWindow({ exams: 2, lastExamAt: iso(0), anchorIso: iso(d), dismissed: false, now: NOW }).show).toBe(true);
    const late = firstStepsWindow({ exams: 2, lastExamAt: iso(0), anchorIso: iso(FIRST_STEPS_DAYS + 1), dismissed: false, now: NOW });
    expect(late.show).toBe(false);
    expect(late.anchorToSave).toBeNull();
  });

  it('veterano (vários exames, sem âncora) nunca vê o cartão', () => {
    expect(firstStepsWindow({ exams: 5, lastExamAt: iso(2), anchorIso: null, dismissed: false, now: NOW })).toEqual({ show: false, anchorToSave: null, daysSince: null });
    expect(firstStepsWindow({ exams: 5, lastExamAt: iso(2), anchorIso: 'lixo', dismissed: false, now: NOW }).show).toBe(false);
  });

  it('âncora no futuro (relógio do aparelho mudou) não mostra', () => {
    expect(firstStepsWindow({ exams: 1, lastExamAt: iso(0), anchorIso: new Date(NOW + 2 * DAY).toISOString(), dismissed: false, now: NOW }).show).toBe(false);
  });
});
