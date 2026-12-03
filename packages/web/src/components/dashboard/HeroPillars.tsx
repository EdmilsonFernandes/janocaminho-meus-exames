import { useEffect, useId, useState } from 'react';
import { Box, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { API_URL, token } from '../../config';
import { SEM } from '../../theme';
import { Badge } from '../reui/badge';
import { useReuiThemeSync } from '../reui/use-reui-theme';
import { pillarsSummary, PILLAR_ORDER, type HealthPillar, type HealthScoreMood, type PillarKey } from '@meus-exames/shared';

/**
 * HERO PILLARS — as 4 áreas do placar honesto (frente SCORE, 03/12/26): Exames · Coração · Corpo ·
 * Rotina, em 4 linhas compactas abaixo do anel. Cada linha: nome, barra, valor (ou "Sem dados" /
 * "Parcial", em PALAVRA — nunca só cor) e o mês do último dado. Toque (≥ 44px) abre a explicação
 * de tudo o que entrou naquela área. Fecha com a linha "Calculado com N de 4 áreas".
 *
 * Dado: vem do servidor (`pillars` do health-summary, computado em analysis/health-state.ts pela
 * função pura `computePillars` de @meus-exames/shared). Este componente só desenha — nunca
 * calcula nota. Sem áreas (resposta antiga/erro) → `null`.
 */
export interface HeroPillarsProps {
  pillars: HealthPillar[];
  /** Área que já abre expandida (ex.: toque numa notificação). */
  defaultOpen?: PillarKey | null;
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'] as const;

/** "2026-10-24" → "out/26" (fixo, sem depender do ICU do aparelho); sem data → "—". */
export function pillarMonthLabel(date: string | null | undefined): string {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(date)) return '—';
  const m = Number(date.slice(5, 7));
  return `${MONTHS[m - 1] ?? '—'}/${date.slice(2, 4)}`;
}

type BarTone = 'success' | 'info' | 'warning' | 'critical' | 'none';

/** Tom da barra: pela nota da área (mesmos cortes do anel); sem nota → neutro (barra vazia). */
export function pillarTone(p: Pick<HealthPillar, 'score' | 'status'>): BarTone {
  if (p.score == null) return 'none';
  if (p.score >= 80) return 'success';
  if (p.score >= 60) return 'info';
  if (p.score >= 40) return 'warning';
  return 'critical';
}

const TONE_SEM: Record<Exclude<BarTone, 'none'>, { light: string; dark: string }> = {
  success: SEM.ok, info: SEM.info, warning: SEM.warn, critical: SEM.bad,
};
const toneColor = (tone: BarTone) => (mode: 'light' | 'dark') => (tone === 'none' ? (mode === 'dark' ? '#94a3b8' : '#64748b') : TONE_SEM[tone][mode]);

export const PILLARS_FOOTER = 'regras do app (sem IA) · não substitui a avaliação médica';
export const PILLARS_TITLE = 'Como está cada área';

/** Texto do valor à direita: pronto = a nota; parcial = "Parcial" (+ nota quando existe); sem dados = "Sem dados". */
export function pillarValueText(p: HealthPillar): string {
  if (p.status === 'no_data') return 'Sem dados';
  if (p.status === 'partial') return p.score == null ? 'Parcial' : `Parcial · ${p.score}`;
  return String(p.score);
}

export default function HeroPillars({ pillars, defaultOpen = null }: HeroPillarsProps) {
  useReuiThemeSync(); // Tailwind/ReUI (Badge) sincronizado com o tema MUI
  const [open, setOpen] = useState<PillarKey | null>(defaultOpen);
  const idBase = useId();
  if (!pillars || pillars.length === 0) return null; // resposta antiga/erro → nada (todos os hooks já rodaram)

  return (
    <Box component="section" aria-label={PILLARS_TITLE} data-testid="hero-pillars" sx={{ mt: 1.75, minWidth: 0, position: 'relative', zIndex: 1 }}>
      <Typography component="h3" sx={{ fontSize: 12.5, fontWeight: 800, color: 'text.secondary', mb: 0.25 }}>{PILLARS_TITLE}</Typography>
      <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '14px', overflow: 'hidden', bgcolor: 'background.paper' }}>
        {pillars.map((p, i) => {
          const tone = pillarTone(p);
          const isOpen = open === p.key;
          const detailId = `${idBase}-${p.key}-detail`;
          const value = pillarValueText(p);
          const pct = Math.max(0, Math.min(100, p.score ?? 0));
          return (
            <Box key={p.key} sx={{ ...(i > 0 ? { borderTop: '1px solid', borderColor: 'divider' } : {}) }}>
              <Box
                component="button"
                type="button"
                onClick={() => setOpen(isOpen ? null : p.key)}
                aria-expanded={isOpen}
                aria-controls={detailId}
                aria-label={`${p.label}: ${value}${p.date ? `, último dado em ${pillarMonthLabel(p.date)}` : ''}. ${isOpen ? 'Fechar' : 'Abrir'} a explicação`}
                sx={{
                  all: 'unset', boxSizing: 'border-box', display: 'block', width: '100%', minHeight: 44, py: 0.75, px: 1.5,
                  cursor: 'pointer', fontFamily: 'inherit', color: 'inherit',
                  '&:hover': { bgcolor: (th) => alpha(th.palette.primary.main, 0.05) },
                  '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 1, rowGap: 0.25, minWidth: 0 }}>
                  <Typography component="span" sx={{ fontSize: 13, fontWeight: 800, color: 'text.primary', overflowWrap: 'anywhere' }}>{p.label}</Typography>
                  <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', columnGap: 0.75, rowGap: 0.25 }}>
                    {p.status !== 'ready' && (
                      <Badge variant={p.status === 'partial' ? 'info-light' : 'outline'} size="sm" radius="full">
                        {p.status === 'partial' ? 'Parcial' : 'Sem dados'}
                      </Badge>
                    )}
                    {p.score != null && (
                      <Typography component="span" sx={{ fontSize: 14.5, fontWeight: 800, lineHeight: 1, color: (th) => toneColor(tone)(th.palette.mode as 'light' | 'dark'), fontVariantNumeric: 'tabular-nums' }}>
                        {p.score}
                      </Typography>
                    )}
                    {p.date && (
                      <Typography component="span" sx={{ fontSize: 11.5, color: 'text.secondary', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                        {pillarMonthLabel(p.date)}
                      </Typography>
                    )}
                  </Box>
                </Box>
                <Box
                  role="progressbar"
                  aria-label={`${p.label}: ${value}`}
                  aria-valuenow={p.score ?? undefined}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  sx={{ mt: 0.75, height: 6, borderRadius: '999px', overflow: 'hidden', bgcolor: (th) => alpha(th.palette.text.primary, th.palette.mode === 'dark' ? 0.14 : 0.08) }}
                >
                  <Box sx={{ width: `${pct}%`, height: '100%', borderRadius: '999px', bgcolor: (th) => toneColor(tone)(th.palette.mode as 'light' | 'dark'), transition: 'width .6s cubic-bezier(.16,1,.3,1)', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }} />
                </Box>
              </Box>
              {isOpen && (
                <Box
                  id={detailId}
                  component="p"
                  sx={{ m: 0, px: 1.5, pb: 1.25, pt: 0.25, fontSize: 12.5, lineHeight: 1.5, color: 'text.secondary', overflowWrap: 'anywhere' }}
                >
                  {p.detail}
                </Box>
              )}
            </Box>
          );
        })}
      </Box>
      <Typography sx={{ fontSize: 11.5, lineHeight: 1.45, color: 'text.secondary', mt: 0.75, overflowWrap: 'anywhere' }}>
        {pillarsSummary(pillars)} · {PILLARS_FOOTER}
      </Typography>
    </Box>
  );
}

// ───────────────────────── leitura do servidor (scoreMood + pillars) ─────────────────────────

export interface ServerHealthScore {
  /** Rótulo com trava calculado no servidor (inclui a urgência, que o front não conhece). */
  scoreMood: HealthScoreMood | null;
  /** As 4 áreas; null = resposta sem o campo (servidor antigo/offline), [] = servidor devolveu vazio. */
  pillars: HealthPillar[] | null;
}
const EMPTY_SERVER_SCORE: ServerHealthScore = { scoreMood: null, pillars: null };
const MOOD_TONES: readonly HealthScoreMood['tone'][] = ['success', 'info', 'warning', 'critical'];
const PILLAR_STATUSES: readonly HealthPillar['status'][] = ['ready', 'no_data', 'partial'];

const isPillar = (x: unknown): x is HealthPillar => {
  if (!x || typeof x !== 'object') return false;
  const p = x as Record<string, unknown>;
  return (PILLAR_ORDER as readonly string[]).includes(String(p.key))
    && PILLAR_STATUSES.includes(p.status as HealthPillar['status'])
    && typeof p.detail === 'string'
    && (p.score === null || (typeof p.score === 'number' && Number.isFinite(p.score)))
    && (p.date === null || typeof p.date === 'string');
};

/** Valida a resposta: dado torto nunca derruba o Herói (vira "não tem"). */
export function parseServerHealthScore(json: unknown): ServerHealthScore {
  const j = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const sm = j.scoreMood as Partial<HealthScoreMood> | null | undefined;
  const scoreMood = sm && typeof sm === 'object' && typeof sm.label === 'string' && sm.label.trim()
    && MOOD_TONES.includes(sm.tone as HealthScoreMood['tone']) && typeof sm.locked === 'boolean'
    ? { label: sm.label, tone: sm.tone as HealthScoreMood['tone'], locked: sm.locked }
    : null;
  const pillars = Array.isArray(j.pillars) ? j.pillars.filter(isPillar) : null;
  return { scoreMood, pillars };
}

/**
 * Busca 1× o health-summary do paciente (já em cache no servidor — o dashboard-summary acabou de
 * calcular o mesmo resumo) e devolve `scoreMood` + `pillars`. Silencioso: offline, erro ou
 * servidor antigo → fica o fallback local do Herói. `enabled` deve ser ligado só depois que a
 * nota já está na tela (pedir antes duplicaria o cálculo no servidor).
 */
export function useServerHealthScore(patientId: string | null, enabled: boolean): ServerHealthScore {
  const [data, setData] = useState<ServerHealthScore>(EMPTY_SERVER_SCORE);
  useEffect(() => {
    if (!enabled || !patientId) return;
    let alive = true;
    setData(EMPTY_SERVER_SCORE); // trocou de paciente → nunca mostrar o rótulo do anterior
    (async () => {
      try {
        const r = await fetch(`${API_URL}/patients/${patientId}/health-summary`, { headers: { Authorization: `Bearer ${token()}` } });
        if (!r.ok) return;
        const parsed = parseServerHealthScore(await r.json());
        if (alive) setData(parsed);
      } catch { /* offline/erro → o Herói segue com o fallback local */ }
    })();
    return () => { alive = false; };
  }, [patientId, enabled]);
  return data;
}
