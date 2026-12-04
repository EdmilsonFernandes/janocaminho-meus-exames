import { useMemo, useState } from 'react';
import { Avatar, Box, Stack, Typography, Button, CardContent, useTheme } from '@mui/material';
import { CheckCircle2, ChevronRight } from 'lucide-react';
import { cn } from 'cn';
import VideocamIcon from '@mui/icons-material/Videocam';
import QuestionAnswerIcon from '@mui/icons-material/QuestionAnswer';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import AssignmentTurnedInOutlinedIcon from '@mui/icons-material/AssignmentTurnedInOutlined';
import { AppCard } from '../../AppCard';
import { photoUrlFor } from '../../../config';
import { ChartLineUp, Diamond } from '@phosphor-icons/react';
import FiberNewRoundedIcon from '@mui/icons-material/FiberNewRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { a11yClick, focusRingSx, COPPER, premiumText } from './shared';
import { openTelemedicinaRoom } from '../../../utils/telemedicina';
import { Frame, FrameHeader, FrameTitle, FrameDescription, FramePanel, FrameFooter } from '@/components/reui/frame';
import { Badge as ReuiBadge } from '@/components/reui/badge';
import { IconTile } from '@/components/reui/icon-tile';
import { Button as ReuiButton } from '@/components/ui/button';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { pickToday, type SeenMap, type TodayKind } from '../../../utils/doctorToday';
import {
  QUEUE_MAX, buildQueue, hasAnyPending, queueCounts, queueRows, queueSecondaryAction, queueTags, queueTabs, shortAgo, todayIdsOf,
  type QueueRow, type QueueTab, type QueueTag,
} from '../../../utils/doctorQueue';
import type { TriageFilter } from '../../../utils/doctorPatients';

/** Cor e rótulo de cada motivo do "Para hoje" (o rótulo escrito acompanha a cor: nunca só cor). */
const TODAY_TONE: Record<TodayKind, { label: string; light: string; dark: string }> = {
  consulta: { label: 'Consulta', light: '#0e7490', dark: '#67e8f9' },
  'exame-novo': { label: 'Exame novo', light: '#0f766e', dark: '#5eead4' },
  pedido: { label: 'Seu pedido', light: '#0f766e', dark: '#5eead4' },
  pergunta: { label: 'Pergunta', light: '#b45309', dark: '#fbbf24' },
  alteracao: { label: 'Fora da faixa', light: '#b91c1c', dark: '#fca5a5' },
};
const TODAY_ICON: Record<TodayKind, React.ReactNode> = {
  consulta: <VideocamIcon />,
  'exame-novo': <FiberNewRoundedIcon />,
  pedido: <AssignmentTurnedInOutlinedIcon />,
  pergunta: <QuestionAnswerIcon />,
  alteracao: <WarningAmberIcon />,
};

interface PortalOverviewProps {
  patients: any[];
  invites: any[];
  teleconsultas?: any[];
  /** paciente → quando o médico abriu a ficha pela última vez (para o que é NOVO). */
  seen?: SeenMap;
  /** Por paciente: pedido de exames deste médico com resultado já enviado (GET /doctor/orders/results). */
  orderResults?: Array<{ patientId: string; orderId?: string; done: number; total: number; abnormal?: number; lastResultAt: string }>;
  doctorName?: string;
  planInfo?: any;
  onStartCheckout?: (method: 'pix' | 'card') => void;
  payLoading?: boolean;
  onOpenPatient: (p: any, tab?: string) => void;
  onSetView: (v: string) => void;
  onLoadAllQ: () => void;
  onNewInvite: () => void;
  /** Aba Pacientes já com a triagem escolhida (KPI, legenda da carteira e "Ver todos"). */
  onOpenPatients?: (filter?: TriageFilter) => void;
  onCancelTele?: (reminderId: string, patientId?: string) => void;
  onEnterTele?: (tc: any, patientName?: string) => void;
  onViewTeleconsultas?: () => void;
}

/** A consulta está ao vivo (de 15 min antes até 60 min depois do horário)? */
const isTeleLiveNow = (d?: string | null) => {
  if (!d) return false;
  const diffMin = (Date.now() - new Date(d).getTime()) / 60000;
  return diffMin >= -15 && diffMin <= 60;
};

/** Uma etiqueta clínica da fila (ReUI Badge: cor + texto escrito, nunca só cor). */
const TAG_VARIANT: Record<QueueTag['tone'], 'destructive-light' | 'warning-light' | 'info-light' | 'primary-light' | 'outline'> = {
  critical: 'destructive-light', alert: 'warning-light', ask: 'warning-light', tele: 'info-light', new: 'primary-light', stale: 'outline',
};
const Tag = ({ tag }: { tag: QueueTag }) => (
  <ReuiBadge variant={TAG_VARIANT[tag.tone]} size="xl" radius="full" className="max-w-full">{tag.label}</ReuiBadge>
);

/** Ponto de status do avatar — a cor nunca vai sozinha: as etiquetas dizem o motivo. */
const DOT = {
  critical: { bg: 'bg-destructive', label: 'crítico' },
  attention: { bg: 'bg-warning', label: 'atenção' },
  order: { bg: 'bg-primary', label: 'resultado do pedido' },
  tele: { bg: 'bg-info', label: 'consulta agendada' },
  stale: { bg: 'bg-muted-foreground/50', label: 'renovar exames' },
} as const;
const dotOf = (r: QueueRow) => {
  if (r.critical) return DOT.critical;
  if (r.hasAlert || r.hasQuestions) return DOT.attention;
  if (r.hasOrderResult) return DOT.order;
  if (r.tele) return DOT.tele;
  return DOT.stale;
};

/**
 * View PAINEL (overview) do portal médico — cockpit da consulta (04/12/26).
 *
 * Ordem pensada para 10 minutos de consulta, no celular: "Para hoje" (os até 3 motivos mais fortes)
 * → três números da carteira → fila de atenção com abas e no máximo 3 linhas → saúde da carteira.
 * O cabeçalho (foto, nome, "Atender agora" e o QR de convite) mora no portal, não aqui: por isso
 * saíram a saudação e a data repetidas. Regras da fila em utils/doctorQueue.ts (testadas).
 */
export const PortalOverview = ({
  orderResults,
  patients,
  invites,
  teleconsultas,
  seen = {},
  planInfo,
  onStartCheckout,
  payLoading,
  onOpenPatient,
  onSetView,
  onLoadAllQ,
  onNewInvite,
  onOpenPatients,
  onEnterTele,
  onViewTeleconsultas,
}: PortalOverviewProps) => {
  useReuiThemeSync();
  const t = useTheme();
  const premium = premiumText(t.palette.mode); // indigo AA no modo atual (dark usa o claro)
  const [queueTab, setQueueTab] = useState<QueueTab>('all');

  // Resultado de pedido DESTE médico (GET /doctor/orders/results) entra na fila como qualquer pendência.
  const rows = useMemo(() => buildQueue(patients, teleconsultas, seen, undefined, orderResults), [patients, teleconsultas, seen, orderResults]);
  // PARA HOJE: até 3 cartões, um por paciente, pelo motivo mais forte (consulta, exame novo, pergunta).
  const todayCards = useMemo(() => pickToday(rows, seen), [rows, seen]);
  const todayIds = useMemo(() => todayIdsOf(todayCards), [todayCards]);
  // Fila logo abaixo: quem tem pendência e NÃO está num cartão do "Para hoje" (sem repetição).
  const counts = useMemo(() => queueCounts(rows, todayIds), [rows, todayIds]);
  const tabs = queueTabs(counts);
  const tabRows = useMemo(() => queueRows(rows, queueTab, todayIds), [rows, queueTab, todayIds]);
  const shown = tabRows.slice(0, QUEUE_MAX);
  const rest = tabRows.length - shown.length;
  const anyPending = hasAnyPending(rows);

  const pendingInv = invites.filter((i) => i.status === 'pending');
  const alertCount = patients.filter((p) => p.hasAlerts).length;
  const openQCount = patients.reduce((n, p) => n + (p.openQuestions ?? 0), 0);
  const staleCount = rows.filter((r) => r.isStale).length;
  const totalPatients = patients.length;
  const upToDateCount = Math.max(0, totalPatients - alertCount - staleCount);
  const pct = (n: number) => (totalPatients > 0 ? Math.round((n / totalPatients) * 100) : 0);

  const goPatients = (f?: TriageFilter) => { if (onOpenPatients) onOpenPatients(f); else onSetView('patients'); };

  /** Um número da carteira, tocável (leva à aba Pacientes já filtrada). */
  const kpi = (label: string, value: number, sub: string, tone: 'neutral' | 'alert', onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${label}: ${value} (${sub})`}
      className={cn(
        'flex min-h-[76px] cursor-pointer touch-manipulation flex-col items-start justify-center rounded-2xl border border-solid px-3 py-2.5 text-left font-[inherit] transition-[border-color,background-color,transform] duration-150 select-none active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        tone === 'alert' ? 'border-destructive/25 bg-card hover:bg-destructive/6' : 'border-border bg-card hover:bg-muted/60',
      )}
    >
      <span className={cn('text-xs font-semibold whitespace-nowrap', tone === 'alert' ? 'text-destructive-foreground dark:text-destructive' : 'text-muted-foreground')}>{label}</span>
      <span className="text-2xl leading-none font-extrabold text-foreground tabular-nums">{value}</span>
      <span className="mt-1 text-xs text-muted-foreground whitespace-nowrap">{sub}</span>
    </button>
  );

  /** Linha da fila: quem, por que está aqui e as duas ações diretas. */
  const queueRow = (r: QueueRow) => {
    const tags = queueTags(r);
    const second = queueSecondaryAction(r);
    const dot = dotOf(r);
    const enter = () => (onEnterTele && r.tele ? onEnterTele(r.tele, r.name) : r.tele?.linkUrl ? void openTelemedicinaRoom(r.tele.linkUrl) : onViewTeleconsultas?.());
    return (
      <div key={r.key || r.pid || r.name} className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:gap-3" data-patient-id={r.pid ?? undefined}>
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="relative flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-sm font-bold text-primary">
            {r.name.charAt(0).toUpperCase()}
            <span aria-hidden="true" className={cn('absolute top-0 right-0 size-3 rounded-full border-2 border-card', dot.bg)} />
            <span className="sr-only">Status: {dot.label}</span>
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-sm font-semibold text-foreground">{r.name}</span>
              {r.lastExamAt ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums" title={`Último exame compartilhado ${shortAgo(r.lastExamAt)}`}>exame {shortAgo(r.lastExamAt)}</span> : null}
            </div>
            {tags.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {tags.map((t) => <Tag key={t.key} tag={t} />)}
              </div>
            )}
          </div>
        </div>
        <div className="flex gap-2 sm:shrink-0">
          {r.src ? (
            <ReuiButton className="h-11 flex-1 px-3 sm:flex-none" onClick={() => onOpenPatient(r.src)}>Abrir ficha</ReuiButton>
          ) : null}
          {second?.kind === 'answer' && r.src ? (
            <ReuiButton variant="outline" className="h-11 flex-1 px-3 sm:flex-none" onClick={() => onOpenPatient(r.src, 'questions')}>{second.label}</ReuiButton>
          ) : second?.kind === 'order' && r.src ? (
            <ReuiButton variant="outline" className="h-11 flex-1 px-3 sm:flex-none" onClick={() => onOpenPatient(r.src, 'orders')}>{second.label}</ReuiButton>
          ) : second?.kind === 'enter' ? (
            <ReuiButton variant="outline" className="h-11 flex-1 px-3 sm:flex-none" onClick={enter}>{second.label}</ReuiButton>
          ) : null}
          {!r.src && !second ? (
            <ReuiButton variant="outline" className="h-11 flex-1 px-3 sm:flex-none" onClick={() => onViewTeleconsultas?.()}>Ver agenda</ReuiButton>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <Stack spacing={2}>
      {/* PARA HOJE (03/12/26) — o que pede o médico AGORA, com o motivo escrito. Some quando não há novidade. */}
      {todayCards.length > 0 && (
        <Box component="section" aria-label="Para hoje">
          <Stack direction="row" alignItems="baseline" justifyContent="space-between" sx={{ mb: 1, px: 0.25 }}>
            <Typography component="h2" sx={{ fontFamily: 'Poppins, Inter, sans-serif', fontWeight: 700, fontSize: 17 }}>Para hoje</Typography>
            <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{`${todayCards.length} agora${counts.all > 0 ? ` · ${counts.all} depois` : ''}`}</Typography>
          </Stack>
          <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' } }}>
            {todayCards.map((c) => {
              const tt = TODAY_TONE[c.kind];
              const color = t.palette.mode === 'dark' ? tt.dark : tt.light;
              return (
                <Box
                  key={`${c.kind}-${c.patient.pid}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${tt.label}: ${c.title}. ${c.reason}`}
                  {...a11yClick(() => {
                    // "Resultado do seu pedido" cai na sub-aba dos pedidos (o cartão do pedido com cada exame).
                    if (c.kind === 'consulta' && onEnterTele && c.patient.tele && isTeleLiveNow(c.patient.tele.dueDate)) onEnterTele(c.patient.tele, c.patient.name);
                    else if (c.patient.src) onOpenPatient(c.patient.src, c.kind === 'pedido' ? 'orders' : undefined);
                    else if (onEnterTele && c.patient.tele) onEnterTele(c.patient.tele, c.patient.name);
                  })}
                  sx={{
                    ...focusRingSx, cursor: 'pointer', borderRadius: '16px', border: '1px solid', p: 1.5, minHeight: 76, display: 'flex', alignItems: 'center', gap: 1.5,
                    borderColor: `${color}44`,
                    background: `linear-gradient(135deg, ${color}${t.palette.mode === 'dark' ? '26' : '14'}, ${t.palette.background.paper} 72%)`,
                    transition: 'transform .15s', '&:active': { transform: 'scale(.985)' },
                  }}
                >
                  <Box aria-hidden sx={{ width: 44, height: 44, borderRadius: '13px', flex: 'none', display: 'grid', placeItems: 'center', bgcolor: `${color}22`, color }}>{TODAY_ICON[c.kind] ?? <WarningAmberIcon />}</Box>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography sx={{ fontSize: 12, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color }}>{tt.label}</Typography>
                    <Typography sx={{ fontFamily: 'Poppins, Inter, sans-serif', fontWeight: 700, fontSize: 14.5, lineHeight: 1.2 }}>{c.title}</Typography>
                    <Typography sx={{ fontSize: 12.5, color: 'text.secondary', lineHeight: 1.35 }}>{c.reason}</Typography>
                  </Box>
                  <ChevronRightRoundedIcon sx={{ color: 'text.secondary', flex: 'none' }} />
                </Box>
              );
            })}
          </Box>
        </Box>
      )}

      {/* TRÊS NÚMEROS DA CARTEIRA — um toque leva à aba Pacientes (ou às dúvidas) já filtrada. */}
      <div className="grid grid-cols-3 gap-2.5" aria-label="Resumo da carteira">
        {kpi('Pacientes', totalPatients, 'na carteira', 'neutral', () => goPatients())}
        {kpi('Alertas', alertCount, alertCount === 1 ? '1 em atenção' : 'em atenção', alertCount > 0 ? 'alert' : 'neutral', () => goPatients('alerts'))}
        {kpi('Dúvidas', openQCount, openQCount === 1 ? '1 pendente' : 'pendentes', openQCount > 0 ? 'alert' : 'neutral', () => { onSetView('questions'); onLoadAllQ(); })}
      </div>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) 340px' }, gap: 2.5, alignItems: 'start' }}>
        {/* COLUNA PRINCIPAL: FILA DE ATENÇÃO */}
        <div className="flex min-w-0 flex-col gap-2">
          {patients.length > 0 && anyPending && (
            <Box component="section" aria-label="Fila de atenção">
              <Stack direction="row" alignItems="baseline" justifyContent="space-between" sx={{ mb: 1.5, px: 0.25 }} flexWrap="wrap" columnGap={1}>
                <Typography component="h2" sx={{ fontWeight: 800, fontFamily: 'Poppins, sans-serif', fontSize: { xs: 16, sm: 17 }, color: 'text.primary' }}>
                  {todayCards.length > 0 ? 'Demais pendências' : 'Precisa de atenção'}
                </Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
                  {rest > 0 ? `Mostrando ${shown.length} de ${tabRows.length}` : `${tabRows.length} ${tabRows.length === 1 ? 'paciente' : 'pacientes'}`}
                </Typography>
              </Stack>

              {/* Abas segmentadas: a contagem é SEMPRE o número de pacientes que a aba lista. */}
              <div role="tablist" aria-label="Filtrar a fila" className="mb-2 grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
                {tabs.map((t) => {
                  const on = queueTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={on}
                      onClick={() => setQueueTab(t.id)}
                      className={cn(
                        'flex min-h-11 cursor-pointer touch-manipulation items-center justify-center gap-1.5 rounded-lg border-0 px-2 font-[inherit] text-xs font-bold whitespace-nowrap transition-[background-color,color,box-shadow] duration-150 select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                        on ? 'bg-card text-foreground shadow-sm' : 'bg-transparent text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {t.label}
                      <span className={cn('rounded-full px-1.5 text-[11px] tabular-nums', on ? 'bg-primary/15 text-primary' : 'bg-muted-foreground/10')}>{t.count}</span>
                    </button>
                  );
                })}
              </div>

              <div className="overflow-hidden rounded-2xl border border-border bg-card">
                {shown.length > 0 ? (
                  <div className="flex flex-col divide-y divide-border/70">{shown.map(queueRow)}</div>
                ) : (
                  /* Sem repetição do "Para hoje": quando todo pendente já está lá em cima, a fila de
                     baixo diz isso — e NUNCA comemora "nada pendente" com alerta ou dúvida abertos. */
                  <div className="flex items-start gap-2.5 px-3.5 py-3" role="status">
                    {queueTab === 'all' ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" /> : null}
                    <p className="m-0 text-sm text-muted-foreground">
                      {queueTab === 'all'
                        ? todayCards.length > 0 ? 'Além do “Para hoje”, ninguém mais precisa de atenção agora.' : 'Nenhum paciente pendente nesta categoria.'
                        : `Nenhum paciente com ${queueTab === 'alerts' ? 'alerta' : 'dúvida'} aberto${queueTab === 'questions' ? ' fora do “Para hoje”' : ''}.`}
                    </p>
                  </div>
                )}
              </div>

              {rest > 0 && (
                <p className="m-0 mt-1.5 px-0.5 text-xs text-muted-foreground tabular-nums">Mais {rest} na aba Pacientes.</p>
              )}
            </Box>
          )}

          {patients.length > 0 && !anyPending && (
            <div className="flex items-start gap-3 rounded-2xl border border-border bg-card px-3.5 py-4" role="status">
              <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
              <div className="min-w-0">
                <p className="m-0 text-sm font-semibold text-foreground">Nada precisando de atenção agora</p>
                <p className="mb-0 mt-0.5 text-xs text-muted-foreground">Exames alterados, resultados dos seus pedidos, dúvidas e consultas dos seus pacientes aparecem aqui automaticamente.</p>
              </div>
            </div>
          )}

          {patients.length === 0 && (
            <AppCard sx={{ borderRadius: '20px', border: '1px solid', borderColor: 'divider' }}>
              <CardContent sx={{ textAlign: 'center', py: 5 }}>
                <Box sx={{ fontSize: 56, mb: 1.5, opacity: 0.4 }}>🩺</Box>
                <Typography sx={{ fontWeight: 800, fontFamily: 'Poppins, sans-serif', fontSize: 18, mb: 0.5, color: 'text.primary' }}>
                  Seu painel começa com seu primeiro paciente
                </Typography>
                <Typography color="text.secondary" sx={{ mb: 2.5, maxWidth: 420, mx: 'auto', fontSize: 14 }}>
                  Envie o convite pelo WhatsApp — o paciente instala o app, sincroniza os laudos e você acompanha exames alterados e tendências clínicas por aqui.
                </Typography>
                <Button
                  variant="contained"
                  onClick={onNewInvite}
                  sx={{
                    borderRadius: '999px',
                    textTransform: 'none',
                    fontWeight: 700,
                    bgcolor: '#178f89',
                    color: '#fff',
                    px: 3,
                    py: 1.25,
                    minHeight: 44,
                    '&:hover': { bgcolor: '#0f766e' },
                  }}
                >
                  Convidar paciente
                </Button>
              </CardContent>
            </AppCard>
          )}

          {/* Toda a carteira, quando a fila não mostra todo mundo. */}
          {patients.length > 0 && (
            <button
              type="button"
              onClick={() => goPatients()}
              className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-1 rounded-xl border-0 bg-transparent px-2 font-[inherit] text-sm font-semibold text-primary hover:bg-muted"
            >
              Ver todos os {totalPatients} {totalPatients === 1 ? 'paciente' : 'pacientes'}
              <ChevronRight className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* SAÚDE DA CARTEIRA — barra proporcional única + legenda tocável. Acima da barra inferior no celular. */}
        <Frame className="min-w-0">
          <FrameHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <IconTile variant="soft" size="sm" className="text-primary shrink-0">
                <ChartLineUp size={18} weight="bold" />
              </IconTile>
              <div className="min-w-0">
                <FrameTitle className="text-sm font-extrabold tracking-tight">Saúde da carteira</FrameTitle>
                <FrameDescription className="text-xs truncate">Pacientes por situação dos exames</FrameDescription>
              </div>
            </div>
            <ReuiBadge variant="primary-light" size="sm" className="shrink-0 font-bold tabular-nums">
              {totalPatients} {totalPatients === 1 ? 'paciente' : 'pacientes'}
            </ReuiBadge>
          </FrameHeader>

          <FramePanel className="space-y-3">
            <div
              className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted p-0.5 gap-0.5"
              role="img"
              aria-label={`Em dia ${upToDateCount}, com alterações ${alertCount}, a renovar ${staleCount}`}
            >
              {upToDateCount > 0 && <div style={{ width: `${Math.max(pct(upToDateCount), 6)}%` }} className="h-full rounded-full bg-success transition-all duration-500" />}
              {alertCount > 0 && <div style={{ width: `${Math.max(pct(alertCount), 6)}%` }} className="h-full rounded-full bg-destructive transition-all duration-500" />}
              {staleCount > 0 && <div style={{ width: `${Math.max(pct(staleCount), 6)}%` }} className="h-full rounded-full bg-warning transition-all duration-500" />}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {([
                { id: 'ok' as const, label: 'Em dia', n: upToDateCount, dot: 'bg-success', text: 'text-success-foreground dark:text-success' },
                { id: 'alerts' as const, label: 'Alterados', n: alertCount, dot: 'bg-destructive', text: 'text-destructive-foreground dark:text-destructive' },
                { id: 'stale' as const, label: 'Renovar', n: staleCount, dot: 'bg-warning', text: 'text-warning-foreground dark:text-warning' },
              ]).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => goPatients(s.id)}
                  aria-label={`${s.label}: ${s.n} pacientes. Ver na aba Pacientes`}
                  className="flex min-h-11 cursor-pointer flex-col items-start rounded-xl border border-solid border-border bg-card px-2.5 py-2 text-left font-[inherit] transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <span className={cn('flex items-center gap-1.5 text-xs font-bold whitespace-nowrap', s.text)}>
                    <span className={cn('size-2 rounded-full', s.dot)} aria-hidden="true" />
                    {s.label}
                  </span>
                  <span className="mt-0.5 text-base font-extrabold text-foreground tabular-nums">
                    {s.n}
                    <span className="ml-1 text-xs font-semibold text-muted-foreground">({pct(s.n)}%)</span>
                  </span>
                </button>
              ))}
            </div>
          </FramePanel>

          {/* Plano: Dr. Exame Pro (grátis tem cota; Pro é ilimitado). */}
          {planInfo && !planInfo.isPremium ? (
            <FrameFooter className="flex flex-col gap-2.5">
              <div className="flex w-full items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Diamond size={16} weight="fill" color={premium} />
                  <span className="text-xs font-extrabold" style={{ color: premium }}>Dr. Exame Pro</span>
                </div>
                <ReuiBadge variant="warning-light" size="xs" className="font-semibold tabular-nums">{planInfo.freeUsed}/{planInfo.freeLimit} usos IA grátis</ReuiBadge>
              </div>
              <p className="m-0 text-xs text-muted-foreground leading-relaxed">Libere rascunhos SOAP ilimitados, planos de conduta com IA e destaque no diretório de especialistas.</p>
              <Button
                fullWidth
                size="small"
                variant="contained"
                onClick={() => onStartCheckout?.('pix')}
                disabled={payLoading}
                sx={{ bgcolor: COPPER.main, color: '#fff', textTransform: 'none', borderRadius: '10px', fontWeight: 800, py: 0.85, minHeight: 44, '&:hover': { bgcolor: COPPER.deep } }}
              >
                {payLoading ? 'Gerando PIX...' : 'Ativar Dr. Exame Pro · R$ 29,90/mês'}
              </Button>
            </FrameFooter>
          ) : planInfo?.isPremium ? (
            <FrameFooter className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <Diamond size={15} weight="fill" color={COPPER.main} />
                Dr. Exame Pro Ativo
              </span>
              <ReuiBadge variant="success-light" size="xs">Ilimitado</ReuiBadge>
            </FrameFooter>
          ) : null}
        </Frame>
      </Box>
    </Stack>
  );
};
