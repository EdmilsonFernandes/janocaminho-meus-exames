import { type ReactNode } from 'react';
import { Box, Button, ButtonBase, Chip, Typography, Skeleton } from '@mui/material';
import { alpha } from '@mui/material/styles';
import type { Theme } from '@mui/material/styles';
import AutoAwesomeRoundedIcon from '@mui/icons-material/AutoAwesomeRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import FormatQuoteRoundedIcon from '@mui/icons-material/FormatQuoteRounded';
import WarningRoundedIcon from '@mui/icons-material/WarningRounded';
import { SEM, tealText } from '../../../theme';
import { AI_DRAFT_NOTICE, type BriefingBullet } from './fichaModel';

const H = { fontFamily: 'Poppins, sans-serif' } as const;
const sem = (k: keyof typeof SEM) => (t: Theme) => SEM[k][t.palette.mode];

/** Ícone de cada tipo de frase (nunca só cor). */
const TONE_ICON: Record<BriefingBullet['tone'], ReactNode> = {
  ok: <CheckRoundedIcon sx={{ fontSize: 18 }} />,
  warn: <WarningRoundedIcon sx={{ fontSize: 18 }} />,
  ask: <FormatQuoteRoundedIcon sx={{ fontSize: 18 }} />,
  none: null,
};

/**
 * "Briefing da consulta" (04/12/26) — o primeiro cartão do Resumo: três frases do que importa
 * antes de o médico descer a ficha (o que melhorou, o que pede atenção agora, as dúvidas do
 * paciente). As três vêm dos dados compartilhados, sem IA, na hora.
 *
 * "Síntese por IA" é opcional: troca as três frases pelas do assistente (rascunho), sempre com o
 * aviso de rascunho e a marca da Res. CFM — e o médico volta para as dos dados com um toque.
 * A origem está sempre escrita: "dados dos exames" × "IA · rascunho".
 */
export function Briefing30s({ bullets, aiText, aiBusy, aiError, canAskAi, onAskAi, onShowData, onOpenTab }: {
  bullets: BriefingBullet[];
  /** Frases do assistente (quando o médico pediu a síntese por IA). */
  aiText?: string[] | null;
  aiBusy?: boolean;
  aiError?: string | null;
  canAskAi?: boolean;
  onAskAi: () => void;
  onShowData: () => void;
  onOpenTab: (tab: string) => void;
}) {
  const showingAi = !!aiText && aiText.length > 0;
  const rows: BriefingBullet[] = showingAi
    ? aiText.map((text, i) => ({ tone: i === 1 ? 'warn' : i === 2 ? 'ask' : 'ok', title: '', text }))
    : bullets;

  return (
    <Box component="section" aria-label="Briefing da consulta" data-testid="briefing-consulta" sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '16px', overflow: 'hidden' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, pt: 1.75, pb: 1 }}>
        <Typography component="h3" sx={{ ...H, fontWeight: 700, fontSize: 15, letterSpacing: '-0.01em', minWidth: 0 }}>Briefing da consulta</Typography>
        <Chip
          size="small"
          label={showingAi ? 'IA · rascunho' : 'dados dos exames'}
          aria-label={showingAi ? 'Frases geradas por IA: rascunho para o médico validar' : 'Frases montadas a partir dos dados dos exames, sem IA'}
          sx={{ ml: 'auto', height: 22, fontSize: 11.5, fontWeight: 700, borderRadius: '6px', flexShrink: 0,
            ...(showingAi
              ? { bgcolor: (t) => alpha('#6366f1', t.palette.mode === 'dark' ? 0.24 : 0.12), color: (t) => (t.palette.mode === 'dark' ? '#c7d2fe' : '#4338ca') }
              : { bgcolor: 'action.hover', color: 'text.secondary' }) }}
        />
      </Box>

      <Box sx={{ '& > * + *': { borderTop: '1px solid', borderColor: 'divider' } }}>
        {rows.map((b, i) => {
          const toneColor = (th: Theme) => (b.tone === 'warn' ? SEM.warn[th.palette.mode] : b.tone === 'ok' ? SEM.ok[th.palette.mode] : th.palette.text.disabled);
          const inner = (
            <>
              <Box aria-hidden="true" sx={{ width: 28, height: 28, borderRadius: '9px', flexShrink: 0, display: 'grid', placeItems: 'center', mt: 0.25, bgcolor: (t) => alpha(toneColor(t), t.palette.mode === 'dark' ? 0.2 : 0.1), color: toneColor }}>
                {TONE_ICON[b.tone] ?? <CheckRoundedIcon sx={{ fontSize: 18, opacity: 0.45 }} />}
              </Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                {b.title ? <Typography sx={{ fontSize: 14, fontWeight: 700, lineHeight: 1.3, color: b.tone === 'warn' ? sem('warn') : 'text.primary' }}>{b.title}</Typography> : null}
                <Typography sx={{ fontSize: 13, lineHeight: 1.45, color: b.title ? 'text.secondary' : 'text.primary', overflowWrap: 'anywhere' }}>{b.text}</Typography>
              </Box>
              {b.tab ? <ChevronRightRoundedIcon sx={{ fontSize: 18, color: 'text.secondary', flexShrink: 0 }} /> : null}
            </>
          );
          const pad = { px: 2, py: 1.25, minHeight: 52 } as const;
          return b.tab ? (
            <ButtonBase key={i} onClick={() => b.tab && onOpenTab(b.tab)} aria-label={`${b.title}. ${b.text} — ver`} sx={{ display: 'flex', width: '100%', textAlign: 'left', alignItems: 'flex-start', gap: 1.25, ...pad }}>{inner}</ButtonBase>
          ) : (
            <Box key={i} sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.25, ...pad }}>{inner}</Box>
          );
        })}
      </Box>

      {/* Origem e ação: "Síntese por IA" (rascunho) ou voltar para as frases dos dados. */}
      <Box sx={{ px: 2, py: 1.25, borderTop: '1px solid', borderColor: 'divider', display: 'flex', flexDirection: 'column', gap: 0.75 }}>
        {aiError ? <Typography role="alert" sx={{ fontSize: 12.5, color: 'text.secondary', lineHeight: 1.45 }}>{aiError}</Typography> : null}
        {showingAi ? (
          <>
            <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.5 }}>{AI_DRAFT_NOTICE}</Typography>
            <Button onClick={onShowData} sx={{ alignSelf: 'flex-start', p: 0, minHeight: 44, textTransform: 'none', fontWeight: 700, fontSize: 13, color: (t) => tealText(t.palette.mode) }}>
              Ver as frases dos dados
            </Button>
          </>
        ) : canAskAi === false ? null : aiBusy ? (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 44 }} role="status" aria-live="polite">
            <Skeleton variant="circular" width={18} height={18} />
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Montando a síntese…</Typography>
          </Box>
        ) : (
          <Button
            onClick={onAskAi}
            startIcon={<AutoAwesomeRoundedIcon />}
            aria-label="Gerar síntese por IA (rascunho para o médico validar)"
            sx={{ alignSelf: 'flex-start', minHeight: 44, px: 1.25, borderRadius: '10px', textTransform: 'none', fontWeight: 700, fontSize: 13, color: (t) => tealText(t.palette.mode), '&:hover': { bgcolor: 'rgba(32,178,170,.08)' } }}
          >
            Síntese por IA
          </Button>
        )}
      </Box>
    </Box>
  );
}
