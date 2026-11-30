// @vitest-environment node
/**
 * ExamDetour — parte pura do desvio de documento (pedido de exame, receita, comprovante): a data sugerida
 * para o lembrete e os rótulos. O diálogo em si precisa de DOM, rede e roteador; fica para o roteiro de navegador.
 */
import { describe, expect, it } from 'vitest';
import { DETOUR_CHIP, DETOUR_LINE, defaultDetourDate, detourCtaLabel } from './ExamDetour';

const NOW = new Date(2026, 10, 30, 9, 0, 0); // 30/11/2026, 9h (horário local)

describe('data sugerida para o lembrete do desvio', () => {
  it('usa a data do documento quando é hoje ou depois', () => {
    expect(defaultDetourDate('exam_order', '2026-12-10', NOW)).toBe('2026-12-10');
    expect(defaultDetourDate('exam_order', '2026-11-30', NOW)).toBe('2026-11-30');
  });

  it('data do documento no passado ou ilegível: pedido cai numa semana, comprovante em 3 dias', () => {
    expect(defaultDetourDate('exam_order', '2026-10-02', NOW)).toBe('2026-12-07');
    expect(defaultDetourDate('booking_ticket', '2026-10-02', NOW)).toBe('2026-12-03');
    expect(defaultDetourDate('booking_ticket', '', NOW)).toBe('2026-12-03');
    expect(defaultDetourDate('exam_order', 'amanhã', NOW)).toBe('2026-12-07');
  });

  it('virada de mês e de ano sem erro de arredondamento', () => {
    const fimDeDezembro = new Date(2026, 11, 30, 22, 0, 0);
    expect(defaultDetourDate('exam_order', '', fimDeDezembro)).toBe('2027-01-06');
    expect(defaultDetourDate('booking_ticket', '', new Date(2027, 1, 26))).toBe('2027-03-01');
  });
});

describe('rótulos do desvio', () => {
  it('todo tipo de documento tem chip, frase e botão', () => {
    for (const k of ['exam_order', 'booking_ticket', 'prescription'] as const) {
      expect(DETOUR_CHIP[k]).toBeTruthy();
      expect(DETOUR_LINE[k].length).toBeGreaterThan(20);
      expect(detourCtaLabel(k)).toBeTruthy();
    }
    expect(detourCtaLabel('prescription')).toBe('Cadastrar os remédios');
    expect(detourCtaLabel('exam_order')).toBe('Criar lembrete');
    expect(detourCtaLabel('tipo-desconhecido')).toBe('Criar lembrete');
  });
});
