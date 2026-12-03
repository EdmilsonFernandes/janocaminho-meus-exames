import type { ComponentType } from 'react';
import { Box, Button, Typography } from '@mui/material';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import InsightsIcon from '@mui/icons-material/Insights';
import { useNavigate } from 'react-router-dom';
import { Frame, FrameHeader, FramePanel } from '@/components/reui/frame';
import { Badge } from '@/components/reui/badge';
import { Alert, AlertDescription } from '@/components/reui/alert';
import { IconTile } from '@/components/reui/patterns';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { tealText } from '../../theme';
import {
  CROSSINGS_CTA, CROSSINGS_DEFAULT_LIMIT, CROSSINGS_FOOTER, CROSSINGS_NOTICE, CROSSINGS_TITLE,
  KIND_LABEL, TONE_LABEL, questionRoute, sortCrossings, useCrossings,
  type Crossing, type CrossingTone,
} from '../../utils/crossings';

/**
 * CrossingsCard — "Exames × peso × hábitos" (frente CROSS, 03/12/26): cruzamentos determinísticos
 * do servidor (GET /api/crossings) em cartões ReUI. Gravidade sempre em cor + ícone + PALAVRA.
 *
 * Contrato: `CrossingsCard({ limit? })` é autossuficiente (busca os dados do paciente selecionado
 * e reage à troca). Quem já tem os itens (ChangesSinceExam) passa `items` e o fetch é pulado.
 * Devolve `null` sem cruzamento, enquanto carrega ou em erro — nunca um cartão vazio.
 * `embedded` = bloco dentro de outro cartão (sem a moldura do Frame → no máx. 2 níveis de caixa).
 */
export interface CrossingsCardProps {
  /** Quantos cruzamentos mostrar (padrão 3; o servidor manda no máx 8, já ordenados). */
  limit?: number;
  /** Itens já buscados pelo pai. Ausente = o cartão busca sozinho. */
  items?: Crossing[] | null;
  /** Bloco sem moldura, para viver dentro de um cartão existente (Home › "O que mudou"). */
  embedded?: boolean;
}

type ReuiTone = 'primary' | 'warning' | 'info' | 'success';

const TONE: Record<CrossingTone, { badge: 'success-light' | 'warning-light' | 'info-light'; tile: ReuiTone; icon: ComponentType<{ sx?: object }> }> = {
  positive: { badge: 'success-light', tile: 'success', icon: CheckCircleOutlineIcon },
  attention: { badge: 'warning-light', tile: 'warning', icon: ErrorOutlineIcon },
  info: { badge: 'info-light', tile: 'info', icon: InfoOutlinedIcon },
};

const textSx = { overflowWrap: 'anywhere' as const };

export default function CrossingsCard(props: CrossingsCardProps) {
  const { limit = CROSSINGS_DEFAULT_LIMIT, items: providedItems, embedded = false } = props;
  useReuiThemeSync(); // Tailwind/ReUI carregado + classe .dark sincronizada com o tema MUI
  const navigate = useNavigate();
  const ownsFetch = providedItems === undefined;
  const fetched = useCrossings({ enabled: ownsFetch });
  const all = ownsFetch ? fetched.items : providedItems ?? [];
  const list = sortCrossings(all).slice(0, Math.max(0, limit));
  if (list.length === 0) return null; // vazio, carregando ou erro → nada (todos os hooks já rodaram)

  const total = all.length;
  return (
    <Box
      className="dx-island"
      data-testid="crossings-card"
      sx={{
        ...(embedded
          ? { mt: 1.5, pt: 1.5, borderTop: '1px dashed', borderColor: 'divider', '& [data-slot="frame"]': { border: 0, backgroundColor: 'transparent', px: 0 } }
          : { mt: 1.5 }),
        minWidth: 0,
      }}
    >
      <Frame spacing="sm">
        <FrameHeader>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 40, flexWrap: 'wrap', rowGap: 0.5 }}>
            <IconTile tone="primary" size="sm">
              <InsightsIcon sx={{ fontSize: 18 }} />
            </IconTile>
            <Typography component="h3" sx={{ fontSize: 14.5, fontWeight: 800, color: 'text.primary', minWidth: 0, ...textSx }}>
              {CROSSINGS_TITLE}
            </Typography>
            <Box sx={{ flex: 1 }} />
            <Badge variant="outline" size="sm">
              {total} {total === 1 ? 'cruzamento' : 'cruzamentos'}
            </Badge>
          </Box>
        </FrameHeader>

        <Alert variant="default" role="note">
          <InfoOutlinedIcon />
          <AlertDescription>{CROSSINGS_NOTICE}</AlertDescription>
        </Alert>

        {list.map((c) => {
          const t = TONE[c.tone] ?? TONE.info;
          const Icon = t.icon;
          const kind = KIND_LABEL[c.kind] ?? 'Exame × hábito';
          return (
            <FramePanel key={c.id} data-crossing-id={c.id} style={{ minWidth: 0 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.75, mb: 0.75 }}>
                <IconTile tone={t.tile} size="sm">
                  <Icon sx={{ fontSize: 18 }} />
                </IconTile>
                <Badge variant={t.badge} size="sm">{TONE_LABEL[c.tone] ?? TONE_LABEL.info}</Badge>
                <Badge variant="outline" size="sm">{kind}</Badge>
              </Box>
              <Typography component="h4" sx={{ fontSize: 14, fontWeight: 800, lineHeight: 1.35, color: 'text.primary', ...textSx }}>{c.title}</Typography>
              <Typography sx={{ fontSize: 13, lineHeight: 1.55, color: 'text.primary', mt: 0.5, ...textSx }}>{c.text}</Typography>

              <Box component="dl" sx={{ m: 0, mt: 1, minWidth: 0 }}>
                {c.facts.map((f, i) => (
                  <Box
                    key={`${c.id}-${i}`}
                    component="div"
                    sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 1, py: 0.4, ...(i > 0 ? { borderTop: '1px dashed', borderColor: 'divider' } : {}), minWidth: 0 }}
                  >
                    <Box component="dt" sx={{ fontSize: 12, color: 'text.secondary', minWidth: 0, ...textSx }}>{f.label}</Box>
                    <Box component="dd" sx={{ m: 0, fontSize: 13, fontWeight: 700, color: 'text.primary', fontVariantNumeric: 'tabular-nums', textAlign: 'right', minWidth: 0, ...textSx }}>
                      {f.value}
                    </Box>
                  </Box>
                ))}
              </Box>

              {c.source?.label && (
                <Typography sx={{ fontSize: 11.5, lineHeight: 1.4, color: 'text.secondary', mt: 0.75, ...textSx }}>
                  Base: {c.source.label}
                </Typography>
              )}

              <Button
                variant="text"
                fullWidth
                endIcon={<ArrowForwardIcon />}
                onClick={() => navigate(questionRoute(c))}
                aria-label={`${CROSSINGS_CTA}: ${c.title}`}
                sx={{
                  mt: 0.5, minHeight: 44, justifyContent: 'space-between', textTransform: 'none', fontWeight: 800, fontSize: 13.5,
                  color: (th) => tealText(th.palette.mode), '&:hover': { bgcolor: 'rgba(32,178,170,.08)' },
                }}
              >
                {CROSSINGS_CTA}
              </Button>
            </FramePanel>
          );
        })}

        <Typography sx={{ fontSize: 11.5, lineHeight: 1.45, color: 'text.secondary', mt: 0.5, ...textSx }}>
          {total > list.length ? `Mostrando os ${list.length} mais importantes de ${total}. ` : ''}{CROSSINGS_FOOTER}
        </Typography>
      </Frame>
    </Box>
  );
}
