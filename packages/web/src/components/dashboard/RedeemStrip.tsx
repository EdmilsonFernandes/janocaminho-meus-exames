import { useEffect, useState } from 'react';
import { Box, Button } from '@mui/material';
import type { SxProps, Theme } from '@mui/material/styles';
import { useNavigate } from 'react-router-dom';
import RedeemIcon from '@mui/icons-material/Redeem';
import { API_URL, token } from '../../config';
import { Frame, FramePanel } from '@/components/reui/frame';
import { IconTile } from '@/components/reui/patterns';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';

/**
 * FAIXA DE RESGATE (plano de evolução 03/12/26) — "Você tem +N créditos para resgatar".
 *
 * No celular o cartão de conquistas não aparece na Home e os créditos de "Marcos de cuidado"
 * ficavam parados sem ninguém saber. Esta faixa curta aparece só quando há marco resgatável,
 * leva a /conquistas em 1 toque (≥ 44px) e some sozinha depois do resgate (escuta `creditsChanged`,
 * o mesmo evento que o resgate já dispara; refaz ao voltar ao app).
 *
 * Contrato: `export default function RedeemStrip()` — renderiza null sem crédito resgatável.
 * Não usa alerta de saúde nem modal: é conteúdo, com borda sutil (ReUI Frame).
 */

/** Teto do saldo acima do qual o desafio MENSAL não paga (espelha grants.monthlyClaimCap do servidor). */
export const MONTHLY_CLAIM_CAP = 150;
const CACHE_TTL_MS = 60_000;

export interface RedeemableBadge {
  claimable: boolean;
  reward: number;
  period?: string;
}

/** Créditos resgatáveis AGORA: soma dos marcos resgatáveis; mensal não conta com saldo no teto do mês. Puro. */
export function redeemableCredits(badges: readonly RedeemableBadge[], balance: number, monthlyCap: number = MONTHLY_CLAIM_CAP): number {
  return badges.reduce((sum, b) => {
    if (!b?.claimable || !(b.reward > 0)) return sum;
    if (b.period === 'monthly' && balance >= monthlyCap) return sum;
    return sum + b.reward;
  }, 0);
}

let cache: { total: number; at: number } | null = null;
let inflight: Promise<number> | null = null;

/** Soma resgatável da conta: GET /achievements → redeemableCredits. Cache de módulo (TTL 60s) + inflight. */
async function loadRedeemable(force = false): Promise<number> {
  const tok = token();
  if (!tok) return 0;
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.total;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const r = await fetch(`${API_URL}/achievements`, { headers: { Authorization: `Bearer ${tok}` } });
      const d = r.ok ? await r.json() : null;
      const total = redeemableCredits(Array.isArray(d?.badges) ? d.badges : [], Number(d?.balance ?? 0));
      cache = { total, at: Date.now() };
      return total;
    } catch {
      return cache?.total ?? 0; // offline: mantém o último conhecido
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Teste only: esquece o cache de módulo. */
export function resetRedeemableCache(): void {
  cache = null;
  inflight = null;
}

export default function RedeemStrip({ sx }: { sx?: SxProps<Theme> } = {}) {
  useReuiThemeSync();
  const navigate = useNavigate();
  const [total, setTotal] = useState(0);

  useEffect(() => {
    let active = true;
    const refresh = (forced: boolean) => {
      void loadRedeemable(forced).then((n) => { if (active) setTotal(n); });
    };
    refresh(false);
    // Resgatou na tela de marcos → `creditsChanged` → refaz e a faixa some. Foco/visibilidade = rede de segurança.
    const onCredits = () => refresh(true);
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(true); };
    window.addEventListener('creditsChanged', onCredits);
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.removeEventListener('creditsChanged', onCredits);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  if (total <= 0) return null;
  const n = Math.round(total);

  return (
    <Box sx={sx} aria-live="polite">
      <Frame spacing="sm">
        <FramePanel className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <IconTile tone="warning" size="sm" className="mt-0.5">
              <RedeemIcon sx={{ fontSize: 18 }} />
            </IconTile>
            <div className="min-w-0">
              <div className="text-sm font-semibold break-words text-foreground">
                Você tem +{n} crédito{n === 1 ? '' : 's'} para resgatar
              </div>
              <div className="text-xs text-muted-foreground">
                Marcos de cuidado que você já alcançou.
              </div>
            </div>
          </div>
          <Button
            variant="contained"
            onClick={() => navigate('/conquistas')}
            aria-label={`Resgatar ${n} crédito${n === 1 ? '' : 's'} em Marcos de cuidado`}
            sx={{
              minHeight: 44, minWidth: 44, px: 2.5, flexShrink: 0, borderRadius: '12px', textTransform: 'none', fontWeight: 800,
              background: 'linear-gradient(135deg,#20b2aa,#178f89)',
              '&:hover': { background: 'linear-gradient(135deg,#178f89,#14655f)' },
            }}
          >
            Resgatar
          </Button>
        </FramePanel>
      </Frame>
    </Box>
  );
}
