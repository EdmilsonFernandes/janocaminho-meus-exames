/**
 * Cruzamentos laboratoriais NA TELA do exame (evolução 03/12/26 — frente EXAM).
 *
 * O servidor já calcula as 7 regras clínicas determinísticas (analysis/cross-insights.ts: FIB-4,
 * HOMA-IR, ApoB × LDL, creatinina × cistatina…). Antes elas só apareciam como aviso passageiro
 * (bottom sheet da central de notificações); aqui viram um bloco compacto logo depois dos valores,
 * no momento em que a pessoa está lendo o exame.
 *
 * Contrato: GET /api/exams/:id/cross-insights → { items: CrossInsightItem[] } (dono: frente SRV).
 * Rota ausente (404), erro de rede ou lista vazia → NÃO renderiza nada.
 *
 * Regras de saúde: gravidade sempre por cor + ícone + texto (nunca só cor); selo "Cálculo direto
 * dos seus dados (sem IA)" no que é determinístico; a pergunta vai para a tela "Perguntas para o
 * médico" — o app educa, não diagnostica.
 */
import { useEffect, useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Divider, Stack, Typography } from '@mui/material';
import CalculateOutlinedIcon from '@mui/icons-material/CalculateOutlined';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import DirectionsRunRoundedIcon from '@mui/icons-material/DirectionsRunRounded';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import FavoriteRoundedIcon from '@mui/icons-material/FavoriteRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import LocalHospitalRoundedIcon from '@mui/icons-material/LocalHospitalRounded';
import MonitorHeartRoundedIcon from '@mui/icons-material/MonitorHeartRounded';
import QuestionAnswerOutlinedIcon from '@mui/icons-material/QuestionAnswerOutlined';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import { Badge as ReuiBadge, type BadgeProps } from '@/components/reui/badge';
import { Frame, FrameHeader, FramePanel } from '@/components/reui/frame';
import { IconTile, type ReuiTone } from '@/components/reui/patterns';
import { useReuiThemeSync } from '@/components/reui/useReuiThemeSync';
import type { CrossInsightData } from '../clinical/CrossInsightBottomSheet';
import { SecondaryButton } from '../SecondaryButton';
import { API_URL, token } from '../../config';
import { fmtDateShort } from '../../utils/format';

export type CrossInsightItem = CrossInsightData;

/** Título de cartão no nível dos outros da tela do exame (Poppins 17/700). */
const SECTION_TITLE = { component: 'h2', fontFamily: '"Poppins", sans-serif', fontWeight: 700, fontSize: 17, lineHeight: 1.25 } as const;

export interface SeverityMeta {
  /** Palavra legível da gravidade — nunca só a cor. */
  label: string;
  badge: NonNullable<BadgeProps['variant']>;
  tone: ReuiTone;
  icon: ReactElement;
}

const ICON = { sx: { fontSize: 16 } };

/** Gravidade → cor + ícone + texto. "Critical" vira "Importante" para não soar como urgência médica. */
export function severityMeta(severity: CrossInsightData['severity']): SeverityMeta {
  switch (severity) {
    case 'critical':
      return { label: 'Importante', badge: 'destructive', tone: 'destructive', icon: <ErrorOutlineRoundedIcon {...ICON} /> };
    case 'warning':
      return { label: 'Atenção', badge: 'warning', tone: 'warning', icon: <WarningAmberRoundedIcon {...ICON} /> };
    case 'success':
      return { label: 'Sem alerta', badge: 'success', tone: 'success', icon: <CheckCircleRoundedIcon {...ICON} /> };
    default:
      return { label: 'Informativo', badge: 'info', tone: 'info', icon: <InfoOutlinedIcon {...ICON} /> };
  }
}

function categoryIcon(category: CrossInsightData['category']): ReactElement {
  switch (category) {
    case 'sports':
      return <DirectionsRunRoundedIcon {...ICON} />;
    case 'cardio':
      return <FavoriteRoundedIcon {...ICON} />;
    case 'hepatic':
      return <LocalHospitalRoundedIcon {...ICON} />;
    default:
      return <MonitorHeartRoundedIcon {...ICON} />;
  }
}

function isInsight(x: unknown): x is CrossInsightItem {
  if (!x || typeof x !== 'object') return false;
  const o = x as Record<string, unknown>;
  return typeof o.title === 'string' && typeof o.severity === 'string' && (o.has_cross_insight === undefined || o.has_cross_insight === true);
}

/** Busca os cruzamentos do exame. Nunca lança: rota ausente, erro ou resposta estranha → lista vazia. */
export async function loadCrossInsights(examId: string, fetchFn: typeof fetch = fetch): Promise<CrossInsightItem[]> {
  if (!examId) return [];
  let r: Response;
  try {
    r = await fetchFn(`${API_URL}/exams/${encodeURIComponent(examId)}/cross-insights`, { headers: { Authorization: `Bearer ${token()}` } });
  } catch {
    return [];
  }
  if (!r.ok) return [];
  const d = (await r.json().catch(() => null)) as unknown;
  const items = Array.isArray((d as { items?: unknown } | null)?.items) ? (d as { items: unknown[] }).items : [];
  return items.filter(isInsight).filter((it) => it.title.trim().length > 0);
}

interface ViewProps {
  items: CrossInsightItem[];
  /** Data do exame já formatada ("07 mar 2026") — todo dado de saúde diz de quando é. */
  examDateLabel?: string;
  onAsk: (question: string) => void;
}

/** Rótulo de status dos chips quando o payload vem sem `label` (status nunca só pela cor). */
const STATUS_LABEL: Record<CrossInsightData['metrics'][number]['status'], string> = { high: 'Elevado', normal: 'Normal', low: 'Baixo' };
const metricLabel = (mc: CrossInsightData['metrics'][number]): string => mc.label || STATUS_LABEL[mc.status] || mc.status;

/** Apresentação pura do bloco (sem rede, sem router) — o HTML é o contrato testado. */
export const CrossInsightListView = ({ items, examDateLabel, onAsk }: ViewProps) => {
  const themeClass = useReuiThemeSync();
  if (!items.length) return null;
  return (
    <Box className={`reui-scope ${themeClass}`} data-testid="cross-insight-list" sx={{ mt: 2, minWidth: 0 }}>
      <Frame>
        <FrameHeader>
          <Stack direction="row" spacing={1.25} alignItems="flex-start" sx={{ minWidth: 0 }}>
            <Box sx={{ flexShrink: 0 }} aria-hidden="true">
              <IconTile tone="primary" size="lg">
                <MonitorHeartRoundedIcon sx={{ fontSize: 22 }} />
              </IconTile>
            </Box>
            <Stack spacing={0.5} sx={{ minWidth: 0, flex: 1 }}>
              <Typography {...SECTION_TITLE}>Cruzamentos laboratoriais</Typography>
              <Typography variant="body2" sx={{ color: 'text.secondary', lineHeight: 1.5 }}>
                Combinações entre os valores {examDateLabel ? `do exame de ${examDateLabel}` : 'deste exame'} que vale conversar com o médico.
              </Typography>
              <ReuiBadge variant="outline" size="sm" data-testid="cross-insight-seal">
                <CalculateOutlinedIcon sx={{ fontSize: 14 }} aria-hidden="true" />
                Cálculo direto dos seus dados (sem IA)
              </ReuiBadge>
            </Stack>
          </Stack>
        </FrameHeader>
        <FramePanel>
          <Stack role="list" divider={<Divider sx={{ borderColor: 'divider' }} />} data-testid="cross-insight-rows">
            {items.map((it, i) => {
              const m = severityMeta(it.severity);
              return (
                <Stack key={it.insight_id || `${it.severity}-${i}`} role="listitem" data-testid="cross-insight-row" data-severity={it.severity}
                  direction="row" spacing={1.25} alignItems="flex-start" sx={{ px: { xs: 2, sm: 3 }, py: 2, minWidth: 0 }}>
                  <Box sx={{ flexShrink: 0 }} aria-hidden="true">
                    <IconTile tone={m.tone} size="default">{categoryIcon(it.category)}</IconTile>
                  </Box>
                  <Stack spacing={0.75} sx={{ minWidth: 0, flex: 1 }}>
                    <Stack direction="row" spacing={0.75} alignItems="center" useFlexGap flexWrap="wrap" sx={{ minWidth: 0 }}>
                      <ReuiBadge variant={m.badge} size="sm" radius="full" data-testid="cross-insight-severity">
                        {m.icon}
                        {m.label}
                      </ReuiBadge>
                      <Typography component="h3" sx={{ fontWeight: 700, fontSize: '1rem', lineHeight: 1.3, minWidth: 0, overflowWrap: 'anywhere' }}>{it.title}</Typography>
                    </Stack>
                    <Typography variant="body2" sx={{ color: 'text.secondary', lineHeight: 1.55, overflowWrap: 'anywhere' }}>{it.clinical_summary}</Typography>
                    {Array.isArray(it.metrics) && it.metrics.length > 0 && (
                      <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" aria-label="Valores usados no cruzamento">
                        {it.metrics.map((mc, mi) => (
                          <ReuiBadge key={`${mc.key}-${mi}`} variant="outline" size="sm" data-testid="cross-insight-metric">
                            <strong>{mc.key}:</strong>&nbsp;{mc.value} · {metricLabel(mc)}
                          </ReuiBadge>
                        ))}
                      </Stack>
                    )}
                    {it.doctor_question && (
                      <>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', fontWeight: 700 }}>Pergunta para a consulta</Typography>
                          <Typography variant="body2" sx={{ fontStyle: 'italic', lineHeight: 1.5, overflowWrap: 'anywhere' }}>“{it.doctor_question}”</Typography>
                        </Box>
                        <SecondaryButton sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' }, whiteSpace: 'normal', textAlign: 'left' }}
                          startIcon={<QuestionAnswerOutlinedIcon />} onClick={() => onAsk(it.doctor_question)} data-testid="cross-insight-ask">
                          Levar para a consulta
                        </SecondaryButton>
                      </>
                    )}
                  </Stack>
                </Stack>
              );
            })}
          </Stack>
        </FramePanel>
      </Frame>
    </Box>
  );
};

/**
 * Bloco completo: busca os cruzamentos ao montar e some sozinho quando não há nada a dizer.
 * `examDate` entra só para o bloco dizer de quando são os valores.
 */
export const CrossInsightList = ({ examId, examDate }: { examId: string; examDate?: string | null }) => {
  const navigate = useNavigate();
  const [items, setItems] = useState<CrossInsightItem[] | null>(null);

  useEffect(() => {
    let active = true;
    setItems(null);
    void loadCrossInsights(examId).then((list) => { if (active) setItems(list); });
    return () => { active = false; };
  }, [examId]);

  // Carregando, vazio ou com erro: nada aparece (o bloco nunca ocupa espaço à toa).
  if (!items || items.length === 0) return null;
  return (
    <CrossInsightListView
      items={items}
      examDateLabel={examDate ? fmtDateShort(examDate) : ''}
      // Mesmo atalho do chat: a tela de perguntas abre o formulário já preenchido (?ask=).
      onAsk={(q) => navigate(`/perguntas?ask=${encodeURIComponent(q.slice(0, 600))}`)}
    />
  );
};

export default CrossInsightList;
