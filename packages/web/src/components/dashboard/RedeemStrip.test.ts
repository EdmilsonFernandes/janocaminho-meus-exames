// @vitest-environment node
// FAIXA DE RESGATE (03/12/26) — "Você tem +N créditos para resgatar" só quando há marco resgatável.
// Regra pura: soma dos marcos claimable; mensal não conta com o saldo no teto do mês.
import { describe, expect, it } from 'vitest';
import { redeemableCredits, MONTHLY_CLAIM_CAP } from './RedeemStrip';

const badge = (claimable: boolean, reward: number, period?: string) => ({ claimable, reward, period });

describe('redeemableCredits — quanto há para resgatar agora', () => {
  it('soma só os marcos resgatáveis', () => {
    expect(redeemableCredits([badge(true, 2), badge(true, 5), badge(false, 10), badge(true, 3)], 0)).toBe(10);
    expect(redeemableCredits([], 0)).toBe(0);
    expect(redeemableCredits([badge(false, 5)], 0)).toBe(0);
  });

  it('mensal NÃO conta quando o saldo já bateu o teto do mês (o resgate não pagaria)', () => {
    expect(redeemableCredits([badge(true, 4, 'monthly'), badge(true, 2)], MONTHLY_CLAIM_CAP - 1)).toBe(6);
    expect(redeemableCredits([badge(true, 4, 'monthly'), badge(true, 2)], MONTHLY_CLAIM_CAP)).toBe(2);
    expect(redeemableCredits([badge(true, 4, 'monthly')], MONTHLY_CLAIM_CAP)).toBe(0);
  });

  it('recompensa inválida (0, negativa, NaN) não entra na soma; lista com lixo não quebra', () => {
    expect(redeemableCredits([badge(true, 0), badge(true, -3), badge(true, Number.NaN), badge(true, 7)], 0)).toBe(7);
    expect(redeemableCredits([null as any, undefined as any, badge(true, 1)], 0)).toBe(1);
  });
});
