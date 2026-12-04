/**
 * Sinais Vitais — hub de sinais integrados do Health Connect / Google Fit / Apple Health.
 *
 * Inspirado nos melhores apps de saúde do mundo (Google Fit, Apple Health, Telemedicina Morsch,
 * Consultorio.me e Unimed):
 * - Herói com anel de metas concêntrico + chips de métricas (zero quebra de texto).
 * - Indicador dos 7 dias da semana (S T Q Q S S D) com dias de meta batida (do Google Fit).
 * - Destaques & Insights clínicos em linguagem natural (do Apple Health).
 * - Ficha de Sinais para a consulta médica / teleconsulta (com 1 toque para copiar).
 * - Tendências com variação percentual semântica e marco científico (OMS / The Lancet).
 * - Atalhos integrados de medicamentos e saúde mental.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNotify } from 'react-admin';
import { useNavigate } from 'react-router-dom';
import {
  Box, Stack, Typography, Skeleton, ToggleButtonGroup, ToggleButton,
  IconButton, Alert, Button, Chip, Tooltip, alpha, useTheme,
} from '@mui/material';
import DirectionsWalkIcon from '@mui/icons-material/DirectionsWalk';
import LocalFireDepartmentIcon from '@mui/icons-material/LocalFireDepartment';
import RouteIcon from '@mui/icons-material/Route';
import FavoriteIcon from '@mui/icons-material/Favorite';
import TimerIcon from '@mui/icons-material/Timer';
import BedtimeIcon from '@mui/icons-material/Bedtime';
import MonitorHeartIcon from '@mui/icons-material/MonitorHeart';
import SyncIcon from '@mui/icons-material/Sync';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import MedicationIcon from '@mui/icons-material/Medication';
import PsychologyIcon from '@mui/icons-material/Psychology';
import AssignmentIcon from '@mui/icons-material/Assignment';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';

import { AppCard } from '../components/AppCard';
import { GradientButton } from '../components/GradientButton';
import { PageContainer } from '../components/layout/PageContainer';
import { hapticLight } from '../utils/haptic';
import { SEM } from '../theme';
import {
  bindHealthConnectToCurrentUser, fetchActivityDays, hasHealthPermissions, healthConnectSupported,
  isHealthConnectLinkedForCurrentUser, isHealthConnectOwnedByOtherAccount, permissionOutcomeMessage,
  requestHealthPermissions, syncActivityToServer,
} from '../services/healthConnect';
import { fetchActivitySummary, summaryToDays, syncStamp } from '../services/activitySummary';
import {
  barHeight, fmtKcal, fmtKm, fmtSleep, fmtSteps, summarize, STEPS_GOAL,
  type ActivityDay, type ActivityRange,
} from '../utils/activityStats';
import { Badge } from '@/components/reui/badge';
import { Frame, FramePanel } from '@/components/reui/frame';
import { IconTile } from '@/components/reui/icon-tile';
import { PulseIcon } from '@/components/reui/icons';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Button as ReuiButton } from '@/components/ui/button';
import { Dumbbell } from 'lucide-react';
import { RingGauge } from '../components/motion/RingGauge';
import { CountUp } from '../components/motion/CountUp';
import { GlassGlow } from '../components/motion/GlassGlow';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { useHomePreferences } from '../utils/homePrefs';
import { nextMondayIso, progressText, spToday, useWorkoutWeek, weekStartOf, type WorkoutWeek } from '../utils/workout';
import WorkoutCheckinCard, { WeekDots } from '../components/dashboard/WorkoutCheckinCard';

const RANGES: Array<{ value: ActivityRange; label: string }> = [
  { value: 'today', label: 'Hoje' },
  { value: '7d', label: '7 dias' },
  { value: '30d', label: '30 dias' },
];

/** Meta de sono por noite (min) — consenso de higiene do sono 7-9h; barras cheias a partir de 7h. */
const SLEEP_GOAL_MIN = 420;
/** Exercício: 30 min/dia ≈ os 150 min/semana da OMS. */
const EXERCISE_DAILY_MIN = 30;

export const SinaisPage = () => {
  useReuiThemeSync();
  const theme = useTheme();
  const notify = useNotify();
  const navigate = useNavigate();
  const supported = useMemo(healthConnectSupported, []);
  const [phase, setPhase] = useState<'loading' | 'denied' | 'data'>('loading');
  const [days, setDays] = useState<ActivityDay[] | null>(null);
  const [range, setRange] = useState<ActivityRange>('7d');
  const [syncing, setSyncing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [cloudSyncedAt, setCloudSyncedAt] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<string | undefined>();
  const [copiedMedical, setCopiedMedical] = useState(false);

  const load = async (): Promise<ActivityDay[] | null> => {
    if (!supported) {
      setPhase('loading');
      const s = await fetchActivitySummary(30);
      const d = s ? summaryToDays(s) : [];
      setCloudSyncedAt(s?.lastSyncAt ?? null);
      setDays(d.length ? d : null);
      setPhase('data');
      return d.length ? d : null;
    }
    if (!isHealthConnectLinkedForCurrentUser()) { setPhase('denied'); return null; }
    setPhase('loading');
    const d = await fetchActivityDays(30);
    setDays(d);
    setUpdatedAt(d ? new Date() : null);
    setPhase('data');
    return d;
  };

  useEffect(() => {
    void (async () => {
      const d = await load();
      if (supported && d?.length) { try { await syncActivityToServer(d); } catch { /* staleness não bloqueia */ } }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refresh = async () => {
    setSyncing(true);
    try {
      const d = await load();
      if (supported && d?.length) { try { await syncActivityToServer(d); } catch { /* idem */ } }
      hapticLight();
    } finally { setSyncing(false); }
  };

  const connect = async () => {
    setConnectError(undefined);
    if (hasHealthPermissions() && isHealthConnectOwnedByOtherAccount()) {
      bindHealthConnectToCurrentUser();
      notify('Dados de atividade vinculados a esta conta 🎉', { type: 'success' });
      const d = await load();
      if (supported && d?.length) { try { await syncActivityToServer(d); } catch { /* best-effort */ } }
      return;
    }
    const outcome = await requestHealthPermissions();
    if (outcome.granted) {
      bindHealthConnectToCurrentUser();
      notify('Dados de atividade conectados 🎉', { type: 'success' });
      const d = await load();
      if (supported && d?.length) { try { await syncActivityToServer(d); } catch { /* best-effort */ } }
      return;
    }
    if (outcome.code === 'denied') return;
    setConnectError(permissionOutcomeMessage(outcome.code));
  };

  const s = summarize(days ?? [], range);
  const goalPct = Math.round(s.goalRatio * 100);
  const primarySteps = range === 'today' ? s.steps : s.totalSteps;

  // Cálculo das metas alcançadas nos últimos 7 dias (inspirado no Google Fit do vídeo WhatsApp)
  const last7DaysList = useMemo(() => {
    if (!days?.length) return [];
    return days.slice(0, 7).reverse();
  }, [days]);

  const daysGoalMetCount = useMemo(() => {
    return last7DaysList.filter((d) => d.steps >= STEPS_GOAL).length;
  }, [last7DaysList]);

  // Copiar Ficha de Sinais para o Médico (estilo Telemedicina Morsch / Consultorio.me)
  const handleCopyMedicalSummary = () => {
    hapticLight();
    const text = `📋 *Ficha de Sinais Vitais - Dr. Exame*\n` +
      `• Passos médios: ${fmtSteps(s.avgSteps)} passos/dia (${rangeLabel(range)})\n` +
      `• Frequência cardíaca mais baixa registrada no dia (média do período): ${s.hrRest ? Math.round(s.hrRest) + ' bpm' : 'Não registrada'}\n` +
      `• Sono médio: ${fmtSleep(avgOf(days, 'sleepMin', range)) || 'Não registrado'}\n` +
      `• Atividade/Exercício: ${Math.round(s.totalExercise ?? 0)} min acumulados no período\n` +
      `• Gasto Calórico Médio: ${fmtKcal(s.avgKcal)} kcal/dia\n` +
      `_Dados lidos via Health Connect e consolidados no Dr. Exame._`;

    navigator.clipboard.writeText(text).then(() => {
      setCopiedMedical(true);
      notify('Resumo copiado! Pronto para colar no WhatsApp do seu médico.', { type: 'success' });
      setTimeout(() => setCopiedMedical(false), 3000);
    }).catch(() => {
      notify('Não foi possível copiar automaticamente.', { type: 'warning' });
    });
  };

  return (
    <PageContainer>
      {/* Barra de Navegação Superior Refinada com Voltar */}
      <Stack direction="row" justifyContent="flex-end" alignItems="center" sx={{ mb: 1.5, minHeight: 28 }}>
        <Stack direction="row" spacing={1} alignItems="center">
          {!supported && cloudSyncedAt && (() => {
            const st = syncStamp(cloudSyncedAt);
            return (
              <Chip
                size="small"
                variant="outlined"
                label={`Sincronizado ${st.label}${st.stale ? ' · pelo celular' : ''}`}
                sx={{ fontSize: 12, fontWeight: 600, borderColor: 'divider' }}
              />
            );
          })()}
          {supported && updatedAt && (
            <Chip
              size="small"
              variant="outlined"
              label={`Sincronizado ${updatedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`}
              sx={{ fontSize: 12, fontWeight: 600, borderColor: 'divider' }}
            />
          )}
          {supported && phase === 'data' && (
            <IconButton
              size="small"
              aria-label="Atualizar e sincronizar"
              title="Atualizar do celular e sincronizar"
              disabled={syncing}
              onClick={() => void refresh()}
              sx={{
                color: 'primary.dark',
                bgcolor: alpha(theme.palette.primary.main, 0.10),
                '&:hover': { bgcolor: alpha(theme.palette.primary.main, 0.18) },
                '@keyframes DxSpin': { to: { transform: 'rotate(360deg)' } },
                '& .MuiSvgIcon-root': { fontSize: 18, ...(syncing ? { animation: 'DxSpin 1s linear infinite' } : {}) },
              }}
            >
              <SyncIcon />
            </IconButton>
          )}
        </Stack>
      </Stack>

      {/* Cabeçalho da Página com Identidade Visual Premium (ReUI IconTile Duotone) */}
      <Box sx={{ mb: 2.5 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 0.5 }}>
          <IconTile variant="soft" size="lg" className="text-primary">
            <PulseIcon className="size-6" />
          </IconTile>
          <Box>
            <div className="flex flex-wrap items-center gap-2">
              <Typography sx={{ fontFamily: '"Poppins",sans-serif', fontWeight: 800, fontSize: { xs: 22, sm: 26 }, color: 'text.primary', lineHeight: 1.15 }}>
                Sinais Vitais
              </Typography>
              <Badge variant="primary-light" size="sm">
                Smartwatch & Health Connect
              </Badge>
            </div>
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
              Seus sinais contínuos entre um exame e outro — lidos do Health Connect
            </Typography>
          </Box>
        </Stack>
      </Box>

      {/* ── TREINOS (03/12/26, frente FIT): meta semanal, resumo da semana, pausa e o check-in.
          Vem ANTES do Health Connect de propósito: funciona sem relógio. ── */}
      <WorkoutsSection />

      {/* Estado sem conexão */}
      {(phase === 'denied' || (phase === 'data' && !days?.length)) && (
        <AppCard sx={{ p: 4, textAlign: 'center', display: 'grid', placeItems: 'center', minHeight: '42vh', borderRadius: '20px' }}>
          <Box sx={{ width: 64, height: 64, mx: 'auto', mb: 2, borderRadius: '20px', display: 'grid', placeItems: 'center', bgcolor: alpha(theme.palette.primary.main, 0.10), color: 'primary.dark' }}>
            <MonitorHeartIcon sx={{ fontSize: 32 }} />
          </Box>
          <Typography sx={{ fontFamily: '"Poppins",sans-serif', fontWeight: 800, fontSize: 19, mb: 0.75 }}>
            {phase === 'denied' ? 'Conecte o Health Connect' : cloudSyncedAt ? 'Sem leituras nos últimos 30 dias' : 'Aguardando seus primeiros sinais'}
          </Typography>
          <Typography sx={{ fontSize: 14, color: 'text.secondary', lineHeight: 1.6, maxWidth: 440, mx: 'auto', mb: 2 }}>
            {phase === 'denied'
              ? 'Sua rotina — passos, sono, calorias, distância e frequência cardíaca — entra aqui e conversa com seus exames de sangue.'
              : cloudSyncedAt
                ? `A última sincronização foi ${syncStamp(cloudSyncedAt).label}. Abra o app no celular para trazer os dados novos; o que já foi registrado continua em Medições.`
                : 'Assim que o app do celular sincronizar sua primeira leitura do Health Connect, seus sinais aparecem aqui.'}
          </Typography>
          {supported && phase === 'denied' && (
            <GradientButton sx={{ px: 4, py: 1.25, borderRadius: '12px' }} onClick={() => void connect()}>
              Conectar agora
            </GradientButton>
          )}
          {phase !== 'denied' && cloudSyncedAt && (
            <Button variant="outlined" onClick={() => navigate('/medicoes')} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 700, minHeight: 44, px: 3 }}>
              Ver minhas medições
            </Button>
          )}
          {connectError && <Alert severity="warning" sx={{ mt: 2, borderRadius: '12px', fontSize: 13, textAlign: 'left' }}>{connectError}</Alert>}
        </AppCard>
      )}

      {phase === 'loading' && (
        <Stack spacing={2}>
          <Skeleton variant="rounded" height={160} sx={{ borderRadius: '16px' }} />
          <Skeleton variant="rounded" height={100} sx={{ borderRadius: '16px' }} />
          <Skeleton variant="rounded" height={120} sx={{ borderRadius: '16px' }} />
        </Stack>
      )}

      {/* ── PAINEL PRINCIPAL COM DADOS ── */}
      {phase === 'data' && !!days?.length && (
        <Stack spacing={2.5}>
          {/* Seletor de Período Estilo Apple Health */}
          <Box sx={{ display: 'flex', justifyContent: 'flex-start' }}>
            <ToggleButtonGroup
              exclusive
              size="small"
              value={range}
              onChange={(_, v) => { if (v) { hapticLight(); setRange(v as ActivityRange); } }}
              aria-label="Período dos sinais"
              sx={{
                bgcolor: alpha(theme.palette.text.primary, 0.04),
                p: 0.4,
                borderRadius: '99px',
                border: '1px solid',
                borderColor: 'divider',
                '& .MuiToggleButton-root': {
                  px: 2,
                  py: 0.5,
                  minHeight: 44, // alvo de toque (03/12): eram 33px
                  borderRadius: '99px !important',
                  border: 'none',
                  textTransform: 'none',
                  fontWeight: 700,
                  fontSize: 13,
                  color: 'text.secondary',
                  '&.Mui-selected': {
                    bgcolor: 'background.paper',
                    color: 'primary.dark',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
                  },
                },
              }}
            >
              {RANGES.map((r) => (
                <ToggleButton key={r.value} value={r.value} disabled={!supported && r.value === 'today'} title={!supported && r.value === 'today' ? 'O dado de hoje chega pela sincronização do app no celular' : undefined}>
                  {r.label}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>

          {/* 1. HERO CARD: ANEL CONCÊNTRICO + PASSOS + CHIPS DE SINAIS (ZERO QUEBRA VERTICAL) */}
          <AppCard sx={{ p: { xs: 2, sm: 2.5 }, borderRadius: '20px', position: 'relative', overflow: 'hidden' }}>
            <div className="dx-island"><GlassGlow /></div>
            <Stack spacing={2} sx={{ position: 'relative' }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2.5} alignItems="center">
                <div className="dx-island">
                  <RingGauge
                    size={164}
                    thickness={14}
                    segments={[{ fraction: Math.min(1, s.goalRatio), className: s.goalRatio >= 1 ? 'stroke-success' : 'stroke-primary' }]}
                    label={`${goalPct}% da meta diária de ${fmtSteps(STEPS_GOAL)} passos`}
                  >
                    <DirectionsWalkIcon aria-hidden="true" sx={{ fontSize: 18, color: 'primary.dark', mb: 0.25 }} />
                    <CountUp value={range === 'today' ? s.steps : s.avgSteps} format={(v) => Math.round(v).toLocaleString('pt-BR')} className="text-3xl leading-none font-semibold tracking-tight text-foreground tabular-nums" />
                    <span className="mt-1 text-xs text-muted-foreground">{range === 'today' ? 'passos hoje' : 'passos por dia'}</span>
                  </RingGauge>
                </div>
                <Box sx={{ flex: 1, minWidth: 0, textAlign: { xs: 'center', sm: 'left' } }}>
                  <Stack direction="row" alignItems="center" spacing={0.75} justifyContent={{ xs: 'center', sm: 'flex-start' }}>
                    <Typography sx={{ fontFamily: '"Poppins",sans-serif', fontWeight: 800, fontSize: 18, lineHeight: 1.25, color: 'text.primary' }}>
                      {s.goalRatio >= 1 ? 'Meta do dia batida' : `${goalPct}% da meta do dia`}
                    </Typography>
                    {s.goalRatio >= 1 && <CheckCircleIcon sx={{ fontSize: 20, color: 'success.main' }} aria-hidden="true" />}
                  </Stack>
                  <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.25, lineHeight: 1.45 }}>
                    Meta de {fmtSteps(STEPS_GOAL)} passos por dia
                    {range !== 'today' ? ` · ${fmtSteps(primarySteps)} no total em ${rangeLabel(range).toLowerCase()}` : ''}
                  </Typography>
                </Box>
              </Stack>

            </Stack>
          </AppCard>

          {/* 2. CARD DO GOOGLE FIT: METAS SEMANAIS DOS 7 DIAS (S T Q Q S S D) + OMS */}
          {last7DaysList.length > 0 && (
            <AppCard sx={{ p: 2, borderRadius: '18px', bgcolor: (t) => alpha(t.palette.primary.main, 0.03), border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.12) }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }}>
                <Box>
                  <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                    Suas metas diárias · Últimos 7 dias
                  </Typography>
                  <Stack direction="row" spacing={0.75} alignItems="baseline" sx={{ mt: 0.5 }}>
                    <Typography sx={{ fontFamily: '"Poppins",sans-serif', fontWeight: 800, fontSize: 20, color: 'text.primary' }}>
                      {daysGoalMetCount} de {last7DaysList.length}
                    </Typography>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>dias alcançados</Typography>
                  </Stack>
                </Box>

                {/* As 7 bolinhas da semana (S T Q Q S S D) inspiradas no Google Fit */}
                <Stack direction="row" spacing={1} alignItems="center">
                  {last7DaysList.map((d) => {
                    const dt = new Date(`${d.date}T12:00:00`);
                    const dayLetter = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'][dt.getDay()];
                    const met = d.steps >= STEPS_GOAL;
                    return (
                      <Tooltip key={d.date} title={`${dt.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit' })}: ${fmtSteps(d.steps)} passos`}>
                        <Stack spacing={0.5} alignItems="center">
                          <Box
                            sx={{
                              width: 28,
                              height: 28,
                              borderRadius: '50%',
                              display: 'grid',
                              placeItems: 'center',
                              bgcolor: met ? '#059669' : alpha(theme.palette.text.disabled, 0.18),
                              color: met ? '#fff' : 'text.disabled',
                              fontSize: 12,
                              fontWeight: 800,
                              boxShadow: met ? '0 2px 6px rgba(5,150,105,0.35)' : 'none',
                              transition: 'transform .15s ease',
                              '&:hover': { transform: 'scale(1.1)' },
                            }}
                          >
                            {met ? '✓' : ''}
                          </Box>
                          <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'text.secondary' }}>
                            {dayLetter}
                          </Typography>
                        </Stack>
                      </Tooltip>
                    );
                  })}
                </Stack>
              </Stack>

              {/* Mensagem OMS */}
              <Box sx={{ mt: 1.5, pt: 1.25, borderTop: '1px solid', borderColor: 'divider', display: 'flex', alignItems: 'center', gap: 1 }}>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                  🏛️ <strong>Meta OMS:</strong> 150 min de atividade aeróbica moderada por semana ajudam a reduzir em até 30% o risco cardiovascular e melhoram marcadores de glicose e triglicerídeos.
                </Typography>
              </Box>
            </AppCard>
          )}

          {/* 3. DESTAQUES & INSIGHTS DE SAÚDE (ESTILO APPLE HEALTH "HIGHLIGHTS") */}
          <Box>
            <Typography sx={{ fontFamily: '"Poppins",sans-serif', fontWeight: 800, fontSize: 16, mb: 1.25, display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <AutoAwesomeIcon sx={{ fontSize: 19, color: 'primary.main' }} /> Destaques & Insights de Saúde
            </Typography>

            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(2, 1fr)' }, gap: 1.5 }}>
              {/* Insight 1: Frequência Cardíaca de Repouso */}
              {(s.hrRest ?? 0) > 0 && (
                <AppCard sx={{ p: 2, borderRadius: '16px' }}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
                    <FavoriteIcon sx={{ fontSize: 18, color: '#ef4444' }} />
                    <Typography sx={{ fontSize: 12, fontWeight: 700, color: '#ef4444', textTransform: 'uppercase' }}>
                      Coração
                    </Typography>
                  </Stack>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 700, color: 'text.primary', lineHeight: 1.45, mb: 0.5 }}>
                    Suas leituras mais baixas de frequência cardíaca ficaram em {Math.round(s.hrRest ?? 0)} bpm.
                  </Typography>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.45 }}>
                    É a parte mais baixa das leituras que o relógio enviou em cada dia. Se ele só envia leituras durante atividade, esse número fica acima da sua frequência de repouso real. Acompanhe a tendência, não o valor isolado.
                  </Typography>
                </AppCard>
              )}

              {/* Insight 2: Passos e Longevidade */}
              <AppCard sx={{ p: 2, borderRadius: '16px' }}>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
                  <DirectionsWalkIcon sx={{ fontSize: 18, color: 'primary.main' }} />
                  <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'primary.dark', textTransform: 'uppercase' }}>
                    Passos & Longevidade
                  </Typography>
                </Stack>
                <Typography sx={{ fontSize: 13.5, fontWeight: 700, color: 'text.primary', lineHeight: 1.45, mb: 0.5 }}>
                  {s.avgSteps >= 7000
                    ? `Média de ${fmtSteps(s.avgSteps)} passos/dia — você ultrapassou o marco científico!`
                    : `Média de ${fmtSteps(s.avgSteps)} passos/dia — meta recomendada é de 7.000 a 8.000.`}
                </Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.45 }}>
                  Estudos no The Lancet confirmam que atingir 7.000 passos diários promove o maior salto de proteção preventiva contra doenças metabólicas.
                </Typography>
              </AppCard>
            </Box>
          </Box>

          {/* 4. CARDS DE TENDÊNCIAS COM ESTÉTICA APPLE HEALTH */}
          <Box>
            <Typography sx={{ fontFamily: '"Poppins",sans-serif', fontWeight: 800, fontSize: 16, mb: 1.25 }}>
              Seus sinais no período
            </Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1.25 }}>
              {avgOf(days, 'sleepMin', range) > 0 && (
              <TrendCard
                icon={<BedtimeIcon sx={{ fontSize: 16 }} />} tone={SEM.info[theme.palette.mode]} label="Sono"
                value={fmtSleep(avgOf(days, 'sleepMin', range))} valueSub="média/noite"
                series={s.series.map((d) => ({ date: d.date, v: d.sleepMin }))}
                goal={SLEEP_GOAL_MIN} fmtBar={(v) => `${fmtSleep(v)} de sono`}
                delta={deltaPct(days, 'sleepMin', range)} deltaGoodWhenLower={false}
                footer="Consenso AASM: 7 a 9 horas diárias para reparação física e cognitiva."
              />
              )}
              {(s.hrRest ?? 0) > 0 && (
                <TrendCard
                  icon={<FavoriteIcon sx={{ fontSize: 16 }} />} tone={SEM.bad[theme.palette.mode]} label="FC mais baixa do dia"
                  value={`${Math.round(s.hrRest ?? 0)}`} valueSub="bpm"
                  series={fcSeries(days, range)}
                  goal={undefined} fmtBar={(v) => `${Math.round(v)} bpm`}
                  delta={deltaPct(days, 'hrRest', range)} deltaGoodWhenLower={true}
                  footer="A tendência de médio prazo importa mais do que uma variação isolada."
                />
              )}
              <TrendCard
                icon={<RouteIcon sx={{ fontSize: 16 }} />} tone={SEM.info[theme.palette.mode]} label="Distância"
                value={`${s.kmEstimated ? '≈ ' : ''}${fmtKm(range === 'today' ? s.km : s.avgKm)}`} valueSub={`${range === 'today' ? 'hoje' : 'média/dia'}${s.kmEstimated ? ' · pelos passos' : ''}`}
                series={s.series.map((d) => ({ date: d.date, v: d.km }))}
                goal={undefined} fmtBar={(v) => `${fmtKm(v)} km`}
                delta={deltaPct(days, 'km', range)} deltaGoodWhenLower={false}
              />
              <TrendCard
                icon={<LocalFireDepartmentIcon sx={{ fontSize: 16 }} />} tone={SEM.warn[theme.palette.mode]} label={s.kcalIsTotal ? 'Calorias totais' : 'Calorias'}
                value={fmtKcal(range === 'today' ? s.kcal : s.avgKcal)} valueSub={range === 'today' ? 'hoje' : 'média/dia'}
                series={s.series.map((d) => ({ date: d.date, v: d.kcal }))}
                goal={undefined} fmtBar={(v) => `${fmtKcal(v)} kcal`}
                delta={deltaPct(days, 'kcal', range)} deltaGoodWhenLower={false}
              />
              {(s.exerciseMin ?? 0) > 0 && (
                <TrendCard
                  icon={<TimerIcon sx={{ fontSize: 16 }} />} tone={SEM.ok[theme.palette.mode]} label="Exercício"
                  value={`${Math.round(range === 'today' ? (s.exerciseMin ?? 0) : (s.totalExercise ?? 0))}`} valueSub={range === 'today' ? 'min hoje' : 'min no período'}
                  series={exerciseSeries(days, range)}
                  goal={EXERCISE_DAILY_MIN} fmtBar={(v) => `${Math.round(v)} min`}
                  footer="OMS recomenda 150 min de atividade moderada por semana."
                  delta={deltaPct(days, 'exerciseMin', range)} deltaGoodWhenLower={false}
                />
              )}
            </Box>
          </Box>

          {/* 5. FICHA DE SINAIS PARA O MÉDICO (ESTILO TELEMEDICINA MORSCH / CONSULTORIO.ME) */}
          <AppCard sx={{ p: 2.5, borderRadius: '18px', bgcolor: (t) => alpha(t.palette.background.paper, 0.95), border: '1px solid', borderColor: 'divider' }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }}>
              <Box>
                <Typography sx={{ fontFamily: '"Poppins",sans-serif', fontWeight: 800, fontSize: 16, display: 'flex', alignItems: 'center', gap: 1 }}>
                  <AssignmentIcon sx={{ color: 'primary.main', fontSize: 20 }} /> Preparar para sua Consulta Médica
                </Typography>
                <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.25 }}>
                  Resumo pronto dos seus sinais vitais dos últimos 30 dias para você levar à teleconsulta ou ao seu médico.
                </Typography>
              </Box>

              <Button
                variant="contained"
                onClick={handleCopyMedicalSummary}
                startIcon={<ContentCopyIcon sx={{ fontSize: 16 }} />}
                sx={{
                  borderRadius: '12px',
                  fontWeight: 700,
                  fontSize: 13,
                  textTransform: 'none',
                  px: 2,
                  py: 0.85,
                  bgcolor: copiedMedical ? '#059669' : 'primary.main',
                  '&:hover': { bgcolor: copiedMedical ? '#047857' : 'primary.dark' },
                }}
              >
                {copiedMedical ? 'Copiado! ✓' : 'Copiar Resumo Médico'}
              </Button>
            </Stack>
          </AppCard>

          {/* 6. ATALHOS DO ECOSSISTEMA: MEDICAMENTOS & SAÚDE MENTAL */}
          <Box>
            <Typography sx={{ fontFamily: '"Poppins",sans-serif', fontWeight: 700, fontSize: 14, color: 'text.secondary', mb: 1, textTransform: 'uppercase', letterSpacing: 0.5 }}>
              Rotina & Saúde Preventiva
            </Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)' }, gap: 1.5 }}>
              <AppCard
                onClick={() => navigate('/medicamentos')}
                sx={{
                  p: 2,
                  borderRadius: '16px',
                  cursor: 'pointer',
                  transition: 'all .2s ease',
                  '&:hover': { transform: 'translateY(-2px)', borderColor: 'primary.main' },
                }}
              >
                <Stack direction="row" spacing={1.5} alignItems="center">
                  <Box sx={{ width: 40, height: 40, borderRadius: '12px', display: 'grid', placeItems: 'center', bgcolor: alpha('#0284c7', 0.12), color: '#0284c7' }}>
                    <MedicationIcon />
                  </Box>
                  <Box sx={{ flex: 1 }}>
                    <Typography sx={{ fontWeight: 800, fontSize: 14.5 }}>Medicamentos & Lembretes</Typography>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Horários, dosagens e adesão do tratamento</Typography>
                  </Box>
                  <ChevronRightIcon sx={{ color: 'text.disabled' }} />
                </Stack>
              </AppCard>

              <AppCard
                onClick={() => navigate('/saude-mental')}
                sx={{
                  p: 2,
                  borderRadius: '16px',
                  cursor: 'pointer',
                  transition: 'all .2s ease',
                  '&:hover': { transform: 'translateY(-2px)', borderColor: 'primary.main' },
                }}
              >
                <Stack direction="row" spacing={1.5} alignItems="center">
                  <Box sx={{ width: 40, height: 40, borderRadius: '12px', display: 'grid', placeItems: 'center', bgcolor: alpha('#8b5cf6', 0.12), color: '#8b5cf6' }}>
                    <PsychologyIcon />
                  </Box>
                  <Box sx={{ flex: 1 }}>
                    <Typography sx={{ fontWeight: 800, fontSize: 14.5 }}>Saúde Mental & Humor</Typography>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Diário de humor, estresse e bem-estar</Typography>
                  </Box>
                  <ChevronRightIcon sx={{ color: 'text.disabled' }} />
                </Stack>
              </AppCard>
            </Box>
          </Box>

          {/* Rodapé informativo */}
          <Alert severity="info" icon={false} sx={{ mt: 1, borderRadius: '14px', fontSize: 12, bgcolor: alpha(theme.palette.primary.main, 0.05), border: `1px solid ${alpha(theme.palette.primary.main, 0.15)}`, color: 'text.secondary' }}>
            Dados sincronizados com segurança pelo <strong>Google Health Connect</strong>. Esta página é informativa e não substitui avaliação médica clínica.
          </Alert>
        </Stack>
      )}
    </PageContainer>
  );
};

const GOAL_OPTIONS = [2, 3, 4, 5] as const;
const SP_TZ = 'America/Sao_Paulo';
const brDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: SP_TZ }).format(d);

/** "hoje (03/12)" / "ontem" / "há N dias" — todo dado diz de quando é. Puro. */
export function relDayLabel(iso: string | null, today: string): string {
  if (!iso || !Number.isFinite(Date.parse(iso))) return 'ainda sem registro';
  const day = brDay(new Date(iso));
  const diff = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`)) / 86_400_000);
  const ddmm = new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: SP_TZ });
  if (diff <= 0) return `hoje (${ddmm})`;
  if (diff === 1) return `ontem (${ddmm})`;
  return `há ${diff} dias (${ddmm})`;
}

/**
 * Seção "Treinos" do hub (03/12/26, frente FIT): meta semanal (2–5, ou "Não acompanhar" → null), resumo
 * da semana (feitas/meta, bolinhas, semanas seguidas, último treino), "Semana de pausa" até a próxima
 * segunda / "Voltar a acompanhar" e o cartão de check-in. Autorrelato: nada aqui prescreve nem cobra.
 */
export function WorkoutsSection() {
  const { prefs, loading, patch } = useHomePreferences();
  const { week, loading: weekLoading } = useWorkoutWeek();
  const goal = prefs.workoutGoal;
  const paused = prefs.workoutPausedUntil != null && Date.parse(prefs.workoutPausedUntil) > Date.now();
  const pausedLabel = paused ? new Date(prefs.workoutPausedUntil as string).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: SP_TZ }) : null;
  const today = spToday();
  const summary: WorkoutWeek | null = week;
  const emptyWeek = { days: [], weekStart: weekStartOf(today), today, goal, done: 0 };

  const setGoal = (g: number | null) => { void patch({ workoutGoal: g }); };
  const pause = () => { void patch({ workoutPausedUntil: nextMondayIso() }); };
  const resume = () => { void patch({ workoutPausedUntil: null }); };

  if (loading) return null;

  return (
    <div className="dx-island mb-3 [&_button]:font-[inherit]" data-testid="sinais-treinos">
      <Frame spacing="sm">
        <FramePanel className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <IconTile variant="soft" size="sm" className="text-primary" aria-hidden="true"><Dumbbell /></IconTile>
              <h2 className="text-base font-semibold text-foreground">Treinos</h2>
              {goal != null && !paused && <Badge variant="primary-light" size="sm">{goal} por semana</Badge>}
              {paused && <Badge variant="info-light" size="sm">Semana de pausa até {pausedLabel}</Badge>}
            </div>
            {goal != null && (
              <ReuiButton variant="outline" className="h-11 px-3 text-xs text-muted-foreground" onClick={paused ? resume : pause} data-testid={paused ? 'workout-resume' : 'workout-pause'}>
                {paused ? 'Voltar a acompanhar' : 'Semana de pausa'}
              </ReuiButton>
            )}
          </div>

          {goal == null ? (
            <p className="text-sm leading-snug text-muted-foreground">
              Quer acompanhar quantas vezes treina por semana? Escolha um número — dá para mudar quando quiser, e descansar não zera nada.
            </p>
          ) : (
            <div className="flex flex-col gap-2" aria-live="polite">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-2xl font-semibold leading-none tabular-nums text-foreground">
                    {weekLoading ? '…' : (summary?.done ?? 0)}
                    <span className="text-base font-medium text-muted-foreground"> de {goal} treinos</span>
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {weekLoading ? 'Carregando a semana…' : `${progressText(summary ?? emptyWeek)} · último treino ${relDayLabel(summary?.lastWorkoutAt ?? null, today)}`}
                  </p>
                </div>
                {!weekLoading && (summary?.streakWeeks ?? 0) > 0 && (
                  <Badge variant="success-light" size="sm">{summary!.streakWeeks} {summary!.streakWeeks === 1 ? 'semana' : 'semanas'} seguidas</Badge>
                )}
              </div>
              <WeekDots week={summary ?? emptyWeek} />
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">{goal == null ? 'Meta semanal' : 'Mudar a meta'}</span>
            <ToggleGroup
              value={goal != null ? [String(goal)] : []}
              onValueChange={(v) => { const g = Number(v[0]); if (GOAL_OPTIONS.includes(g as (typeof GOAL_OPTIONS)[number])) setGoal(g); }}
              variant="outline" spacing={2} aria-label="Meta de treinos por semana" className="w-full flex-wrap"
            >
              {GOAL_OPTIONS.map((g) => <ToggleGroupItem key={g} value={String(g)} className="h-11 px-3 text-sm">{g} por semana</ToggleGroupItem>)}
            </ToggleGroup>
            {goal != null && (
              <ReuiButton variant="ghost" className="h-11 w-full text-muted-foreground" onClick={() => setGoal(null)} data-testid="workout-unfollow">Não acompanhar</ReuiButton>
            )}
          </div>
        </FramePanel>
      </Frame>
      {goal != null && !paused && <WorkoutCheckinCard showGoalShortcut={false} sx={{ mt: 2 }} />}
    </div>
  );
}

const rangeLabel = (r: ActivityRange): string => {
  switch (r) {
    case 'today': return 'Hoje';
    case '7d': return '7 dias';
    case '30d': return '30 dias';
  }
};

/** Média de um campo no range (ignora 0 = sem dado). */
const avgOf = (days: ActivityDay[] | null, key: 'sleepMin' | 'hrRest', range: ActivityRange): number => {
  if (!days?.length) return 0;
  const slice = days.slice(0, range === 'today' ? 1 : range === '7d' ? 7 : 30).filter((d) => (d[key] ?? 0) > 0);
  if (!slice.length) return 0;
  return slice.reduce((t, d) => t + (d[key] ?? 0), 0) / slice.length;
};

/** Série ASC da FC de repouso. */
const fcSeries = (days: ActivityDay[] | null, range: ActivityRange): { date: string; v: number }[] =>
  (days ?? []).slice(0, range === 'today' ? 1 : range === '7d' ? 7 : 30).reverse().map((d) => ({ date: d.date, v: d.hrRest ?? 0 }));

/** Série ASC de minutos de exercício. */
const exerciseSeries = (days: ActivityDay[] | null, range: ActivityRange): { date: string; v: number }[] =>
  (days ?? []).slice(0, range === 'today' ? 1 : range === '7d' ? 7 : 30).reverse().map((d) => ({ date: d.date, v: d.exerciseMin ?? 0 }));

/** Delta percentual entre 1ª e 2ª metade do período. */
const deltaPct = (days: ActivityDay[] | null, key: 'sleepMin' | 'hrRest' | 'steps' | 'km' | 'kcal' | 'exerciseMin', range: ActivityRange): number | null => {
  if (!days?.length || range === 'today') return null;
  const n = range === '7d' ? 7 : 30;
  const slice = days.slice(0, n);
  if (slice.length < 4) return null;
  const half = Math.floor(slice.length / 2);
  const v = (arr: ActivityDay[]) => arr.filter((d) => (d[key] ?? 0) > 0);
  const a = v(slice.slice(0, half));
  const b = v(slice.slice(half));
  if (!a.length || !b.length) return null;
  const avgA = a.reduce((t, d) => t + (d[key] ?? 0), 0) / a.length;
  const avgB = b.reduce((t, d) => t + (d[key] ?? 0), 0) / b.length;
  if (avgA <= 0) return null;
  return Math.round(((avgB - avgA) / avgA) * 100);
};

/**
 * TrendCard — cartão de tendência de UMA métrica (ReUI Frame + chart-46 interactive bars):
 * valor do período, barras interativas por dia com inspeção ao toque/hover, delta comparativo e nota clínica.
 */
const TrendCard = ({ icon, tone, label, value, valueSub, series, goal, fmtBar, delta, deltaGoodWhenLower, footer }: {
  icon: React.ReactNode; tone: string; label: string; value: string; valueSub: string;
  series: { date: string; v: number }[]; goal?: number; fmtBar: (v: number) => string;
  delta?: number | null; deltaGoodWhenLower?: boolean; footer?: string;
}) => {
  const theme = useTheme();
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const vals = series.filter((p) => p.v > 0);
  const max = Math.max(...vals.map((p) => p.v), 1);
  const activePoint = activeIdx != null ? series[activeIdx] : null;
  const activeDateStr = activePoint ? `${activePoint.date.slice(8, 10)}/${activePoint.date.slice(5, 7)}` : null;

  return (
    <Frame spacing="sm" className="h-full">
      <FramePanel className="flex h-full flex-col justify-between gap-2.5">
        <div>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
            <Box sx={{ width: 28, height: 28, borderRadius: '9px', display: 'grid', placeItems: 'center', bgcolor: `${tone}1E`, color: tone }}>{icon}</Box>
            <Typography sx={{ fontSize: 13, fontWeight: 700, color: 'text.secondary', flex: 1 }}>{label}</Typography>
            {typeof delta === 'number' && delta !== 0 && (() => {
              const good = deltaGoodWhenLower ? delta < 0 : delta > 0;
              return (
                <Badge variant={good ? 'success-light' : 'warning-light'} size="sm" title="Comparando a 1ª com a 2ª metade do período">
                  {delta > 0 ? '+' : ''}{delta}%
                </Badge>
              );
            })()}
          </Stack>

          <Stack direction="row" alignItems="baseline" justifyContent="space-between" spacing={0.5} sx={{ mb: 1 }}>
            <Stack direction="row" alignItems="baseline" spacing={0.5}>
              <Typography sx={{ fontFamily: '"Poppins",sans-serif', fontWeight: 800, fontSize: 24, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>
                {activePoint && activePoint.v > 0 ? fmtBar(activePoint.v) : value}
              </Typography>
              <Typography sx={{ fontSize: 12, color: 'text.disabled', fontWeight: 600 }}>
                {activeDateStr ? `em ${activeDateStr}` : valueSub}
              </Typography>
            </Stack>
            {activePoint && goal && activePoint.v >= goal && (
              <Badge variant="success-light" size="xs">Meta ✓</Badge>
            )}
          </Stack>
        </div>

        <div>
          {vals.length > 1 && (
            <Box
              onMouseLeave={() => setActiveIdx(null)}
              sx={{ display: 'flex', alignItems: 'flex-end', gap: '3px', height: 38, pt: 0.5 }}
              role="img"
              aria-label={vals.map((p) => `${p.date.slice(8, 10)}/${p.date.slice(5, 7)}: ${fmtBar(p.v)}`).join(', ')}
            >
              {series.map((p, idx) => {
                const isHovered = activeIdx === idx;
                return (
                  <Box
                    key={p.date}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => {
                      hapticLight();
                      setActiveIdx(isHovered ? null : idx);
                    }}
                    sx={{
                      flex: 1,
                      minWidth: 3,
                      maxWidth: 18,
                      height: `${Math.max(10, barHeight(p.v, max) * 100)}%`,
                      borderRadius: '4px',
                      cursor: 'pointer',
                      transition: 'all .15s ease',
                      transform: isHovered ? 'scaleY(1.08)' : 'none',
                      bgcolor: p.v <= 0
                        ? alpha(theme.palette.text.primary, 0.08)
                        : isHovered
                          ? tone
                          : goal && p.v >= goal
                            ? tone
                            : alpha(tone as string, 0.36),
                    }}
                  />
                );
              })}
            </Box>
          )}
          {footer && <Typography sx={{ fontSize: 12, color: 'text.disabled', mt: 1, lineHeight: 1.45 }}>{footer}</Typography>}
        </div>
      </FramePanel>
    </Frame>
  );
};
