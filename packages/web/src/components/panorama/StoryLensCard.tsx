import { useMemo, useState, type ComponentType } from 'react';
import { Box, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArrowForwardRoundedIcon from '@mui/icons-material/ArrowForwardRounded';
import AssignmentLateRoundedIcon from '@mui/icons-material/AssignmentLateRounded';
import BedtimeRoundedIcon from '@mui/icons-material/BedtimeRounded';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import CompareArrowsRoundedIcon from '@mui/icons-material/CompareArrowsRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import DescriptionRoundedIcon from '@mui/icons-material/DescriptionRounded';
import DirectionsWalkRoundedIcon from '@mui/icons-material/DirectionsWalkRounded';
import EventNoteRoundedIcon from '@mui/icons-material/EventNoteRounded';
import FavoriteBorderRoundedIcon from '@mui/icons-material/FavoriteBorderRounded';
import IosShareRoundedIcon from '@mui/icons-material/IosShareRounded';
import MedicationRoundedIcon from '@mui/icons-material/MedicationRounded';
import MenuBookRoundedIcon from '@mui/icons-material/MenuBookRounded';
import MonitorWeightRoundedIcon from '@mui/icons-material/MonitorWeightRounded';
import SummarizeRoundedIcon from '@mui/icons-material/SummarizeRounded';
import TrendingUpRoundedIcon from '@mui/icons-material/TrendingUpRounded';
import VaccinesRoundedIcon from '@mui/icons-material/VaccinesRounded';
import { useLocale, useTranslate } from 'react-admin';
import { GradientButton } from '../GradientButton';
import { snackbar } from '../ConfirmDialog';
import { IconTile, type ReuiTone } from '../reui/patterns';
import { ListEmpty } from '../reui/list-empty';
import { Timeline, TimelineContent, TimelineDate, TimelineHeader, TimelineIndicator, TimelineItem, TimelineSeparator, TimelineTitle } from '../reui/timeline';
import { useReuiThemeSync } from '../reui/useReuiThemeSync';
import type { Locale } from '../../utils/panoramaPresenter';
import { StoryLine } from './StoryCharts';
import { chartOf, factRows, LENS_KIND_KEY, type StoryCard } from './StoryLens';
import { HEAD, focusRing, StoryBody, StoryCardSurface, StoryEyebrow, StoryTitle } from './StoryLens.primitives';

/** Tom do azulejo do olho por tipo de cartão — cor nunca sozinha: o rótulo de tipo está ao lado. */
const KIND_TONE: Record<StoryCard['kind'], ReuiTone> = {
  summary: 'primary', sleep: 'primary', steps: 'primary', weight: 'info', pen: 'info', blood_pressure: 'info',
  exams: 'success', diary: 'primary', meds: 'info', changes: 'success', retro: 'success', improved: 'success',
  followup: 'warning', share: 'muted', empty: 'muted',
};

/** Copia para a área de transferência; false quando o aparelho não deixou (aí o texto aparece selecionável). */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* cai no fallback abaixo */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Um cartão da História da saúde (lente Semana/Mês/Ano). Mesma superfície, olho, título e corpo dos
 * cartões do modo "agora"; a lista de fatos é a Timeline do ReUI (cada fato com o seu "de quando");
 * a série vira o StoryLine já usado pelo modo história. `action.copyText` = o botão copia (levar ao
 * médico); `action.route` = fecha a folha e navega. Selo de origem em todo cartão: cálculo direto, sem IA.
 */
export const StoryLensCardView = ({ card, active, onClose, navigate }: {
  card: StoryCard; active: boolean; onClose: () => void; navigate: (to: string) => void;
}) => {
  const translate = useTranslate();
  const locale: Locale = (useLocale() as string) === 'en' ? 'en' : 'pt';
  const themeClass = useReuiThemeSync();
  const [copyState, setCopyState] = useState<'idle' | 'ok' | 'manual'>('idle');
  const rows = useMemo(() => factRows(card, translate, locale), [card, translate, locale]);
  const chart = useMemo(() => chartOf(card, locale), [card, locale]);
  const kindLabel = translate(LENS_KIND_KEY[card.kind]);

  const copy = async (text: string) => {
    const ok = await copyToClipboard(text);
    if (ok) { setCopyState('ok'); snackbar({ message: translate('panorama.lens.copied'), severity: 'success' }); }
    else setCopyState('manual');
  };
  const act = () => {
    const a = card.action;
    if (!a) return;
    if (a.copyText) { void copy(a.copyText); return; }
    if (a.route) { onClose(); navigate(a.route); }
  };

  // Lente sem dado mínimo: motivo em 1 linha + a ação que resolve (ReUI ListEmpty).
  if (card.kind === 'empty') {
    return (
      <StoryCardSurface label={kindLabel}>
        <Box className={`reui-scope ${themeClass}`} sx={{ my: 'auto' }}>
          <ListEmpty
            icon={<EventNoteRoundedIcon />}
            title={<Typography component="p" sx={{ fontFamily: HEAD, fontSize: 21, fontWeight: 800, lineHeight: 1.25, overflowWrap: 'break-word' }}>{card.title}</Typography>}
            description={<Typography component="p" sx={{ fontSize: 15, lineHeight: 1.5, color: 'text.secondary' }}>{card.text}</Typography>}
            action={card.action ? (
              <GradientButton endIcon={<ArrowForwardRoundedIcon />} tabIndex={active ? 0 : -1} onClick={act} sx={{ minHeight: 44, '&:focus-visible': focusRing }}>
                {card.action.label}
              </GradientButton>
            ) : undefined}
          />
        </Box>
        <Typography component="p" sx={{ mt: 'auto', pt: 1, fontSize: 13, fontWeight: 600, lineHeight: 1.4, color: 'text.secondary' }}>{translate('panorama.lens.origin')}</Typography>
      </StoryCardSurface>
    );
  }

  const hasAction = !!card.action;
  return (
    <StoryCardSurface label={kindLabel}>
      {/* olho: azulejo ReUI com o rótulo do tipo de cartão (cor + palavra, nunca só cor) */}
      <Box className={`reui-scope ${themeClass}`} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <IconTile tone={KIND_TONE[card.kind]} size="sm">
          <KindIcon kind={card.kind} />
        </IconTile>
        <StoryEyebrow>{kindLabel}</StoryEyebrow>
      </Box>
      <Box sx={{ my: 'auto', display: 'flex', flexDirection: 'column', gap: 1.25 }}>
        <StoryTitle>{card.title}</StoryTitle>
        {chart && (
          <StoryLine
            points={chart.points} ref={null} unit={chart.unit} x={chart.x}
            ariaLabel={`${kindLabel}: ${translate('panorama.story.chart_value', { value: chart.points[chart.points.length - 1], unit: chart.unit ? ` ${chart.unit}` : '' })}. ${card.text}`}
          />
        )}
        <StoryBody>{card.text}</StoryBody>
        {rows.length > 0 && (
          <Box className={`reui-scope ${themeClass}`} role="list" aria-label={kindLabel} sx={{ mt: 0.5 }}>
            <Timeline value={rows.length}>
              {rows.map((r, i) => (
                <TimelineItem key={i} step={i + 1} role="listitem">
                  <TimelineSeparator />
                  <TimelineIndicator />
                  <TimelineHeader>
                    <TimelineTitle>{r.label}</TimelineTitle>
                    {r.iso && <TimelineDate><time dateTime={r.iso}>{r.when}</time></TimelineDate>}
                  </TimelineHeader>
                  <TimelineContent className="text-foreground font-semibold">{r.value}</TimelineContent>
                </TimelineItem>
              ))}
            </Timeline>
          </Box>
        )}
        {card.action?.copyText && copyState === 'manual' && (
          <Box role="group" aria-label={translate('panorama.lens.copy_fail')} sx={{ p: 1.25, borderRadius: 2, border: '1px dashed', borderColor: 'divider' }}>
            <Typography component="p" sx={{ fontSize: 13, fontWeight: 700, mb: 0.5 }}>{translate('panorama.lens.copy_fail')}</Typography>
            <Box component="pre" tabIndex={0} sx={{ m: 0, whiteSpace: 'pre-wrap', overflowWrap: 'break-word', font: 'inherit', fontSize: 14, lineHeight: 1.5, userSelect: 'text', WebkitUserSelect: 'text', '&:focus-visible': focusRing }}>{card.action.copyText}</Box>
          </Box>
        )}
        {hasAction && (
          card.action?.copyText
            ? (
              <GradientButton fullWidth startIcon={<ContentCopyRoundedIcon />} tabIndex={active ? 0 : -1} onClick={act} sx={{ mt: 0.5, '&:focus-visible': focusRing }}>
                {card.action.label}
              </GradientButton>
            )
            : (
              <GradientButton fullWidth endIcon={<ArrowForwardRoundedIcon />} tabIndex={active ? 0 : -1} onClick={act} sx={{ mt: 0.5, '&:focus-visible': focusRing }}>
                {card.action?.label}
              </GradientButton>
            )
        )}
      </Box>
      <Box component="p" sx={{ mt: 'auto', pt: 1, fontSize: 13, fontWeight: 600, lineHeight: 1.4, color: 'text.secondary', display: 'flex', alignItems: 'center', gap: 0.75 }}>
        <Box component="span" aria-hidden sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.primary.main, 0.8), flexShrink: 0 }} />
        {translate('panorama.lens.origin')}
      </Box>
    </StoryCardSurface>
  );
};

/** Ícone do olho por tipo de cartão (SVG; o ReUI dimensiona dentro do azulejo). */
const KIND_ICON: Record<StoryCard['kind'], ComponentType<{ sx?: object }>> = {
  summary: SummarizeRoundedIcon,
  sleep: BedtimeRoundedIcon,
  steps: DirectionsWalkRoundedIcon,
  weight: MonitorWeightRoundedIcon,
  pen: VaccinesRoundedIcon,
  blood_pressure: FavoriteBorderRoundedIcon,
  exams: DescriptionRoundedIcon,
  diary: MenuBookRoundedIcon,
  meds: MedicationRoundedIcon,
  changes: CompareArrowsRoundedIcon,
  retro: CalendarMonthRoundedIcon,
  improved: TrendingUpRoundedIcon,
  followup: AssignmentLateRoundedIcon,
  share: IosShareRoundedIcon,
  empty: EventNoteRoundedIcon,
};
const KindIcon = ({ kind }: { kind: StoryCard['kind'] }) => {
  const Icon = KIND_ICON[kind];
  return <Icon />;
};
