import { useEffect, useState } from 'react';
import { Box, Typography } from '@mui/material';
import type { ScreeningType } from '@meus-exames/shared';

/** Faixas validadas (limites inclusivos) — espelham PHQ9_BANDS/GAD7_BANDS do shared.
 *  Cor = régua contínua verde → vermelho (tom fixo, legível em claro/escuro). */
export const MENTAL_BANDS: Record<ScreeningType, { from: number; to: number; short: string; color: string }[]> = {
  phq9: [
    { from: 0, to: 4, short: 'mínima', color: '#22c55e' },
    { from: 5, to: 9, short: 'leve', color: '#a3c447' },
    { from: 10, to: 14, short: 'moderada', color: '#f59e0b' },
    { from: 15, to: 19, short: 'mod. grave', color: '#f97316' },
    { from: 20, to: 27, short: 'grave', color: '#ef4444' },
  ],
  gad7: [
    { from: 0, to: 4, short: 'mínima', color: '#22c55e' },
    { from: 5, to: 9, short: 'leve', color: '#a3c447' },
    { from: 10, to: 14, short: 'moderada', color: '#f59e0b' },
    { from: 15, to: 21, short: 'grave', color: '#ef4444' },
  ],
};

export const bandOf = (type: ScreeningType, score: number) =>
  MENTAL_BANDS[type].find((b) => score >= b.from && score <= b.to) ?? MENTAL_BANDS[type][MENTAL_BANDS[type].length - 1];

const REDUCED = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

/** Régua segmentada de severidade com marcador do score. Cada segmento tem largura
 *  proporcional ao nº de pontos da faixa → o marcador cai no lugar certo da escala.
 *  `compact` = dashboard (sem rótulos). Marcador desliza do 0 até o score no mount. */
export const SeverityBar = ({ type, score, compact = false }: { type: ScreeningType; score: number; compact?: boolean }) => {
  const bands = MENTAL_BANDS[type];
  const max = bands[bands.length - 1].to;
  const target = ((Math.min(Math.max(score, 0), max) + 0.5) / (max + 1)) * 100;
  const [pct, setPct] = useState(REDUCED ? target : 0);
  useEffect(() => {
    if (REDUCED) { setPct(target); return; }
    const t = setTimeout(() => setPct(target), 60);
    return () => clearTimeout(t);
  }, [target]);
  const cur = bandOf(type, score);
  const h = compact ? 6 : 8;

  // Selo do nível ancorado acima do marcador. translateX(-pct%) = encosta à esquerda no 0 e à
  // direita no máximo → nunca estoura a borda do card (30/11/26: rótulos do meio cortavam).
  const label = cur.short === 'mod. grave' ? 'Mod. grave' : cur.short.charAt(0).toUpperCase() + cur.short.slice(1);

  return (
    <Box role="img" aria-label={`Score ${score} de ${max}, faixa ${cur.short}`}>
      {!compact && (
        <Box sx={{ position: 'relative', height: 26 }}>
          <Box sx={{
            position: 'absolute', bottom: 2, left: `${pct}%`, transform: `translateX(-${pct}%)`,
            transition: REDUCED ? 'none' : 'left .9s cubic-bezier(.22,1,.36,1), transform .9s cubic-bezier(.22,1,.36,1)',
            px: 1, py: '2px', borderRadius: '8px', whiteSpace: 'nowrap',
            fontSize: 12, fontWeight: 800, lineHeight: 1.4, color: 'text.primary',
            bgcolor: `${cur.color}26`, border: `1px solid ${cur.color}80`,
          }}>
            {label}
          </Box>
        </Box>
      )}
      <Box sx={{ position: 'relative', py: compact ? '4px' : '5px' }}>
        <Box sx={{ display: 'flex', gap: '3px', height: h }}>
          {bands.map((b) => {
            const on = b === cur;
            return (
              <Box key={b.short} sx={{
                flex: b.to - b.from + 1, borderRadius: 99, bgcolor: b.color,
                opacity: on ? 1 : 0.22, transition: 'opacity .4s ease',
              }} />
            );
          })}
        </Box>
        <Box sx={{
          position: 'absolute', top: '50%', left: `${pct}%`,
          width: compact ? 14 : 18, height: compact ? 14 : 18, borderRadius: '50%',
          transform: 'translate(-50%, -50%)',
          bgcolor: 'background.paper', border: `3px solid ${cur.color}`,
          boxShadow: `0 0 0 4px ${cur.color}29, 0 2px 6px rgba(0,0,0,.18)`,
          transition: REDUCED ? 'none' : 'left .9s cubic-bezier(.22,1,.36,1)',
        }} />
      </Box>
      {!compact && (
        // Só os extremos: os rótulos do meio ("mode…", "mod. …") cortavam no celular.
        <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 0.5 }}>
          <Typography sx={{ fontSize: 12, lineHeight: 1.3, color: 'text.secondary' }}>Mínima</Typography>
          <Typography sx={{ fontSize: 12, lineHeight: 1.3, color: 'text.secondary' }}>Grave</Typography>
        </Box>
      )}
    </Box>
  );
};
