import { useState, useMemo, type ReactNode } from 'react';
import { Box, Stack, Typography, Button, CardContent, Avatar, LinearProgress, Chip, Divider, useTheme } from '@mui/material';
import GroupsIcon from '@mui/icons-material/Groups';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import QuestionAnswerIcon from '@mui/icons-material/QuestionAnswer';
import AssignmentTurnedInOutlinedIcon from '@mui/icons-material/AssignmentTurnedInOutlined';
import PersonAddAlt1Icon from '@mui/icons-material/PersonAddAlt1';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import { AppCard } from '../../AppCard';
import { photoUrlFor } from '../../../config';
import { CalendarBlank, Stethoscope, ChartLineUp, Lightning, Diamond } from '@phosphor-icons/react';
import VideocamIcon from '@mui/icons-material/Videocam';
import { a11yClick, focusRingSx, COPPER, statusDot, inlineStat, premiumText } from './shared';
import { tealText } from '../../../theme';
import { openTelemedicinaRoom } from '../../../utils/telemedicina';
import { Frame, FrameHeader, FrameTitle, FrameDescription, FramePanel, FrameFooter } from '@/components/reui/frame';
import { Badge as ReuiBadge } from '@/components/reui/badge';
import { IconTile } from '@/components/reui/icon-tile';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import FiberNewRoundedIcon from '@mui/icons-material/FiberNewRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { hasNewExam, pickToday, queueWeight, type SeenMap, type TodayKind } from '../../../utils/doctorToday';

/** Cor e rótulo de cada motivo do "Para hoje" (o rótulo escrito acompanha a cor: nunca só cor). */
const TODAY_TONE: Record<TodayKind, { label: string; light: string; dark: string; icon: ReactNode }> = {
  consulta: { label: 'Consulta', light: '#0e7490', dark: '#67e8f9', icon: <VideocamIcon /> },
  'exame-novo': { label: 'Exame novo', light: '#0f766e', dark: '#5eead4', icon: <FiberNewRoundedIcon /> },
  pedido: { label: 'Seu pedido', light: '#0f766e', dark: '#5eead4', icon: <AssignmentTurnedInOutlinedIcon /> },
  pergunta: { label: 'Pergunta', light: '#b45309', dark: '#fbbf24', icon: <QuestionAnswerIcon /> },
  alteracao: { label: 'Fora da faixa', light: '#b91c1c', dark: '#fca5a5', icon: <WarningAmberIcon /> },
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
  onSetPatAlertOnly: (v: boolean) => void;
  onCancelTele?: (reminderId: string, patientId?: string) => void;
  onEnterTele?: (tc: any, patientName?: string) => void;
  onViewTeleconsultas?: () => void;
}

/**
 * View PAINEL (overview) do portal médico — organização POR PACIENTE.
 * (Reclamação do dono: "dashboard muito solto, vejo várias vezes o mesmo paciente".)
 * 1 card compacto por paciente com QUALQUER pendência — consulta próxima, exames
 * alterados, dúvida em aberto, renovação — ordenado por urgência:
 * alerta > consulta hoje > alterados > pergunta > consulta futura > renovar.
 * Globais sem paciente (máx. 2): Panorama da Carteira + Ações do consultório (Pro embutido).
 */
export const PortalOverview = ({
  orderResults,
  patients,
  invites,
  teleconsultas,
  seen = {},
  doctorName,
  planInfo,
  onStartCheckout,
  payLoading,
  onOpenPatient,
  onSetView,
  onLoadAllQ,
  onNewInvite,
  onSetPatAlertOnly,
  onCancelTele,
  onEnterTele,
  onViewTeleconsultas,
}: PortalOverviewProps) => {
  useReuiThemeSync();
  const t = useTheme();
  const premium = premiumText(t.palette.mode); // indigo AA no modo atual (dark usa o claro)

  const [queueFilter, setQueueFilter] = useState<'all' | 'tele' | 'alerts' | 'questions' | 'stale' | 'ok'>('all');

  // Alfabética: organização previsível pro médico
  const alerts = useMemo(() => [...patients]
    .filter((p) => p.hasAlerts)
    .sort((a, b) => (a.patient?.fullName ?? '').localeCompare(b.patient?.fullName ?? '', 'pt-BR', { sensitivity: 'base' })),
    [patients]
  );

  // Mais perguntas primeiro; desempate alfabético
  const openQP = useMemo(() => [...patients]
    .filter((p) => (p.openQuestions ?? 0) > 0)
    .sort((a, b) => (b.openQuestions ?? 0) - (a.openQuestions ?? 0) || (a.patient?.fullName ?? '').localeCompare(b.patient?.fullName ?? '', 'pt-BR', { sensitivity: 'base' })),
    [patients]
  );

  const pendingInv = invites.filter((i) => i.status === 'pending');
  const openQCount = patients.reduce((n, p) => n + (p.openQuestions ?? 0), 0);

  const relDays = (d?: string | null) => {
    if (!d) return null;
    const n = Math.floor((Date.now() - new Date(d).getTime()) / 86400000);
    return n < 1 ? 'hoje' : n < 30 ? `há ${n} ${n === 1 ? 'dia' : 'dias'}` : n < 365 ? `há ${Math.floor(n / 30)} ${Math.floor(n / 30) === 1 ? 'mês' : 'meses'}` : `há ${Math.floor(n / 365)} ${Math.floor(n / 365) === 1 ? 'ano' : 'anos'}`;
  };

  // "24/10 14h" (ou "24/10 14h30") — data compacta pro chip de consulta do card
  const fmtTeleShort = (d?: string | null) => {
    if (!d) return '';
    const dt = new Date(d);
    const time = dt.getMinutes() === 0 ? `${dt.getHours()}h` : `${dt.getHours()}h${String(dt.getMinutes()).padStart(2, '0')}`;
    return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')} ${time}`;
  };

  const fmtTeleTime = (d?: string | null) => {
    if (!d) return '';
    const dt = new Date(d);
    return `${String(dt.getHours()).padStart(2, '0')}h${dt.getMinutes() === 0 ? '' : String(dt.getMinutes()).padStart(2, '0')}`;
  };

  const isTeleLiveNow = (d?: string | null) => {
    if (!d) return false;
    const due = new Date(d).getTime();
    const diffMin = (Date.now() - due) / 60000;
    return diffMin >= -15 && diffMin <= 60;
  };

  // Renovação: exame antigo (>1 ano) ou nenhum exame compartilhado
  const stale = useMemo(() => patients
    .filter((p) => !p.hasAlerts && ((p.examsCount ?? 0) === 0 || (p.lastExamAt && Date.now() - new Date(p.lastExamAt).getTime() > 365 * 86400000)))
    .sort((a, b) => new Date(a.lastExamAt ?? 0).getTime() - new Date(b.lastExamAt ?? 0).getTime()),
    [patients]
  );

  // CONSOLIDAÇÃO: cada paciente aparece EXATAMENTE UMA VEZ — 1 card com TODAS as pendências.
  // Teleconsulta só é pendência se AINDA NÃO aconteceu (a mais próxima de cada paciente).
  // Consultas passadas ficam só na agenda dedicada — antes, uma tele antiga pinava o
  // paciente no topo da fila para sempre (endpoint devolve todas, ordenadas pela mais antiga).
  const unifiedList = useMemo(() => {
    const startToday = new Date(); startToday.setHours(0, 0, 0, 0);
    const startTodayTs = startToday.getTime();
    const endTodayTs = startTodayTs + 86_400_000;
    const dueTs = (tc: any) => (tc?.dueDate ? new Date(tc.dueDate).getTime() : 0);

    const teleMap = new Map<string, any>(); // pid → PRÓXIMA teleconsulta (>= hoje)
    for (const tc of (teleconsultas ?? [])) {
      const pid = tc.patientId || tc.patient?.id;
      if (!pid || dueTs(tc) < startTodayTs) continue; // já aconteceu → não é pendência
      const cur = teleMap.get(pid);
      if (!cur || dueTs(tc) < dueTs(cur)) teleMap.set(pid, tc);
    }

    const orderMap = new Map((orderResults ?? []).map((o) => [o.patientId, o]));
    const list = patients.map((p) => {
      const pid = p.patient?.id;
      const tele = pid ? teleMap.get(pid) ?? null : null;
      const teleToday = !!tele && dueTs(tele) < endTodayTs;
      const hasTele = !!tele;
      const hasAlert = !!p.hasAlerts;
      const hasQuestions = (p.openQuestions ?? 0) > 0;
      const isStale = !hasAlert && ((p.examsCount ?? 0) === 0 || (p.lastExamAt && Date.now() - new Date(p.lastExamAt).getTime() > 365 * 86400000));

      // Urgência: alerta > consulta hoje > pergunta > consulta futura > renovar.
      // (alerta/alterados são o mesmo sinal no payload: hasAlerts + maxPriority.)
      // 03/12/26: peso em utils/doctorToday (testado). Antes o alerta era permanente e ficava acima
      // até da consulta de hoje — o crônico nunca saía do topo. Agora: hoje → novo → pergunta →
      // alteração ainda não vista → consulta futura → alteração já vista → renovar.
      const orderResult = pid ? orderMap.get(pid) ?? null : null;
      const priorityWeight = queueWeight({ ...p, teleToday, hasTele, hasAlert, isStale, orderResult }, seen);
      const isNew = hasNewExam(p, seen);

      return {
        ...p,
        orderResult,
        tele,
        teleToday,
        hasTele,
        hasAlert,
        hasQuestions,
        isStale,
        isNew,
        priorityWeight,
      };
    });

    // Teleconsultas de pacientes fora do array `patients` (ex.: share revogado, tele futura)
    for (const tc of (teleconsultas ?? [])) {
      const pid = tc.patientId || tc.patient?.id;
      if (!pid || dueTs(tc) < startTodayTs) continue;
      if (list.some((item) => item.patient?.id === pid)) continue;
      const teleToday = dueTs(tc) < endTodayTs;
      list.push({
        shareId: `tele-${tc.id}`,
        patient: tc.patient,
        tele: tc,
        teleToday,
        hasTele: true,
        hasAlert: false,
        maxPriority: null,
        hasQuestions: false,
        openQuestions: 0,
        isStale: false,
        examsCount: 0,
        lastExamAt: null,
        isNew: false,
        priorityWeight: teleToday ? 2000 : 300,
      });
    }

    return list.sort((a, b) => b.priorityWeight - a.priorityWeight);
  }, [patients, teleconsultas, seen, orderResults]);

  // PARA HOJE: até 3 cartões, um por paciente, pelo motivo mais forte (consulta, exame novo, pergunta).
  const todayCards = useMemo(() => pickToday(unifiedList, seen), [unifiedList, seen]);
  /** Pendentes que NÃO estão num cartão do "Para hoje" — a mesma conta da fila "Demais pendências". */
  const restCount = useMemo(() => {
    const inToday = new Set(todayCards.map((c) => c.patient.patient?.id));
    return unifiedList.filter((p) => (p.hasTele || p.hasAlert || p.hasQuestions || p.isStale) && !inToday.has(p.patient?.id)).length;
  }, [unifiedList, todayCards]);

  const teleCount = useMemo(() => unifiedList.filter((p) => p.hasTele).length, [unifiedList]);
  const alertCount = alerts.length;
  const questionCount = openQCount;
  const staleCount = stale.length;
  const totalActionCount = useMemo(() => unifiedList.filter((p) => p.hasTele || p.hasAlert || p.hasQuestions || p.isStale).length, [unifiedList]);

  const filteredList = useMemo(() => {
    if (queueFilter === 'tele') return unifiedList.filter((p) => p.hasTele);
    if (queueFilter === 'alerts') return unifiedList.filter((p) => p.hasAlert);
    if (queueFilter === 'questions') return unifiedList.filter((p) => p.hasQuestions);
    if (queueFilter === 'stale') return unifiedList.filter((p) => p.isStale);
    if (queueFilter === 'ok') return unifiedList.filter((p) => !p.hasTele && !p.hasAlert && !p.hasQuestions && !p.isStale);
    // 'all': SÓ quem tem pendência — sem pendências, o empty state assume
    // (antes: despejava a carteira inteira na "fila prioritária" = painel solto).
    // Quem já está num cartão do "Para hoje" não se repete logo abaixo (revisão de UX 03/12).
    const inToday = new Set(todayCards.map((c) => c.patient.patient?.id));
    return unifiedList.filter((p) => (p.hasTele || p.hasAlert || p.hasQuestions || p.isStale) && !inToday.has(p.patient?.id));
  }, [unifiedList, queueFilter, todayCards]);

  // Métricas para as barras de progresso (Panorama da Carteira)
  const totalPatients = patients.length;
  const upToDateCount = Math.max(0, totalPatients - alertCount - staleCount);
  const upToDatePct = totalPatients > 0 ? Math.round((upToDateCount / totalPatients) * 100) : 0;
  const alertPct = totalPatients > 0 ? Math.round((alertCount / totalPatients) * 100) : 0;
  const stalePct = totalPatients > 0 ? Math.round((staleCount / totalPatients) * 100) : 0;

  const firstName = (doctorName || 'Doutor(a)').replace(/^Dr[aº.]*\s+/i, '').split(' ')[0];
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  const today = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });

  // Configuração dos 4 KPIs com títulos objetivos e sem corte de texto no mobile
  const kpis = [
    {
      label: 'Pacientes',
      value: patients.length,
      sub: 'carteira ativa',
      color: '#0d9488',
      bg: 'rgba(13, 148, 136, 0.12)',
      icon: <GroupsIcon sx={{ fontSize: 26, color: (t) => tealText(t.palette.mode) }} />,
      onClick: () => onSetView('patients'),
    },
    {
      label: 'Alertas',
      value: alerts.length,
      sub: alerts.length === 1 ? '1 em atenção' : `${alerts.length} em atenção`,
      color: '#ef4444',
      bg: 'rgba(239, 68, 68, 0.12)',
      icon: <WarningAmberIcon sx={{ fontSize: 26, color: '#ef4444' }} />,
      onClick: () => {
        onSetPatAlertOnly(true);
        onSetView('patients');
      },
    },
    {
      label: 'Dúvidas',
      value: openQCount,
      sub: openQCount === 1 ? '1 pendente' : `${openQCount} pendentes`,
      color: '#d97706',
      bg: 'rgba(245, 158, 11, 0.12)',
      icon: <QuestionAnswerIcon sx={{ fontSize: 26, color: '#d97706' }} />,
      onClick: () => {
        onSetView('questions');
        onLoadAllQ();
      },
    },
    {
      label: 'Convites',
      value: pendingInv.length,
      sub: pendingInv.length === 1 ? '1 aguardando' : `${pendingInv.length} aguardando`,
      color: premium,
      bg: 'rgba(99, 102, 241, 0.12)',
      icon: <PersonAddAlt1Icon sx={{ fontSize: 26, color: premium } as any} />,
      onClick: () => onSetView('invites'),
    },
  ];

  return (
    <Stack spacing={2.5}>
      {/* HERO BANNER: ReUI Executive Copilot — Clean, Modern & High-Contrast */}
      <Box
        sx={(t) => ({
          borderRadius: '20px',
          position: 'relative',
          overflow: 'hidden',
          bgcolor: t.palette.mode === 'dark' ? '#0f172a' : '#ffffff',
          backgroundImage:
            t.palette.mode === 'dark'
              ? 'radial-gradient(ellipse 80% 60% at 5% 0%, rgba(20,184,166,0.14), transparent 70%), linear-gradient(180deg, rgba(30,41,59,0.6) 0%, rgba(15,23,42,0.9) 100%)'
              : 'radial-gradient(ellipse 80% 60% at 5% 0%, rgba(20,184,166,0.08), transparent 70%), linear-gradient(180deg, #ffffff 0%, #f8fafc 100%)',
          border: '1px solid',
          borderColor: t.palette.mode === 'dark' ? 'rgba(20,184,166,0.25)' : 'rgba(20,184,166,0.20)',
          boxShadow: t.palette.mode === 'dark' ? '0 10px 30px rgba(0,0,0,0.35)' : '0 8px 24px rgba(13,148,136,0.06)',
          p: { xs: 2.25, md: 2.75 },
          '&::before': {
            content: '""',
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: '3px',
            background: 'linear-gradient(90deg, #0d9488, #14b8a6, #2dd4bf)',
          },
        })}
      >
        <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'flex-start', sm: 'center' }} justifyContent="space-between" spacing={1.5}>
          <Box sx={{ minWidth: 0 }}>
            <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 0.5 }}>
              <Typography component="h1" sx={{ fontWeight: 800, fontFamily: 'Poppins, sans-serif', fontSize: { xs: 19, md: 22 }, color: 'text.primary', lineHeight: 1.2 }}>
                {greet}, Dr(a). {firstName} 👋
              </Typography>
              <Chip
                label="Painel Clínico"
                size="small"
                icon={<Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: '#10b981', display: 'inline-block' }} />}
                sx={{
                  height: 22,
                  fontSize: 12,
                  fontWeight: 800,
                  bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(16,185,129,0.15)' : 'rgba(16,185,129,0.10)',
                  color: (t) => t.palette.mode === 'dark' ? '#34d399' : '#059669',
                  border: '1px solid rgba(16,185,129,0.3)',
                  display: { xs: 'none', sm: 'inline-flex' },
                }}
              />
            </Stack>
            {/* Fix 04/11 (dono: "label jogado quebra linha e perde o contexto"): o resumo
                era TEXTO CORRIDO com spans bold — no mobile quebrava no meio da frase.
                Agora cada métrica é uma PILL autocontida (padrão Badge ReUI): quebra
                ENTRE pills, nunca dentro. Ícone + número + frase curta completa. */}
            <Stack direction="row" useFlexGap flexWrap="wrap" spacing={0.75} sx={{ mt: 0.5 }}>
              {alerts.length > 0 && todayCards.length === 0 && (
                <Stack
                  direction="row" alignItems="center" spacing={0.5}
                  sx={{ px: 1, py: 0.4, borderRadius: '999px', whiteSpace: 'nowrap', bgcolor: 'rgba(239,68,68,.10)', border: '1px solid rgba(239,68,68,.25)', cursor: 'pointer', '&:hover': { bgcolor: 'rgba(239,68,68,.16)' } }}
                  onClick={() => { onSetPatAlertOnly(true); onSetView('patients'); }}
                >
                  <WarningAmberIcon sx={{ fontSize: 13, color: 'error.main' }} />
                  <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'error.main' }}>
                    {alerts.length === 1 ? '1 paciente em atenção' : `${alerts.length} pacientes em atenção`}
                  </Typography>
                </Stack>
              )}
              {openQP.length > 0 && todayCards.length === 0 && (
                <Stack
                  direction="row" alignItems="center" spacing={0.5}
                  sx={{ px: 1, py: 0.4, borderRadius: '999px', whiteSpace: 'nowrap', bgcolor: 'rgba(245,158,11,.10)', border: '1px solid rgba(245,158,11,.25)', cursor: 'pointer', '&:hover': { bgcolor: 'rgba(245,158,11,.16)' } }}
                  onClick={() => { onSetView('questions'); onLoadAllQ(); }}
                >
                  <QuestionAnswerIcon sx={{ fontSize: 13, color: 'warning.main' }} />
                  <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'warning.main' }}>
                    {openQCount === 1 ? '1 dúvida pendente' : `${openQCount} dúvidas pendentes`}
                  </Typography>
                </Stack>
              )}
              {alerts.length === 0 && openQP.length === 0 && (
                <Stack direction="row" alignItems="center" spacing={0.5} sx={{ px: 1, py: 0.4, borderRadius: '999px', whiteSpace: 'nowrap', bgcolor: 'rgba(16,185,129,.10)', border: '1px solid rgba(16,185,129,.25)' }}>
                  <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: '#10b981' }} />
                  <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'success.main' }}>Tudo em ordem ✅</Typography>
                </Stack>
              )}
            </Stack>
          </Box>

          <Box sx={{ alignSelf: { xs: 'flex-start', sm: 'center' } }}>
            <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700, textTransform: 'capitalize', display: 'inline-flex', alignItems: 'center', gap: 0.75, px: 1.25, py: 0.5, borderRadius: '999px', bgcolor: 'action.hover' }}>
              <CalendarBlank size={14} weight="bold" />
              {today}
            </Typography>
          </Box>
        </Stack>
      </Box>

      {/* PARA HOJE (03/12/26) — o que pede o médico AGORA, com o motivo escrito. Borda sutil +
          fundo tingido leve; sem sombra. Some quando não há novidade (nunca inventa cartão). */}
      {todayCards.length > 0 && (
        <Box component="section" aria-label="Para hoje">
          <Stack direction="row" alignItems="baseline" justifyContent="space-between" sx={{ mb: 1, px: 0.25 }}>
            <Typography component="h2" sx={{ fontFamily: 'Poppins, Inter, sans-serif', fontWeight: 700, fontSize: 17 }}>Para hoje</Typography>
            <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{`${todayCards.length} agora${restCount > 0 ? ` · ${restCount} depois` : ''}`}</Typography>
          </Stack>
          <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' } }}>
            {todayCards.map((c) => {
              const tt = TODAY_TONE[c.kind];
              const tone = { ...tt, color: t.palette.mode === 'dark' ? tt.dark : tt.light };
              return (
                <Box
                  key={`${c.kind}-${c.patient.patient?.id}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${tone.label}: ${c.title}. ${c.reason}`}
                  {...a11yClick(() => { if (c.kind === 'consulta' && onEnterTele && c.patient.tele && isTeleLiveNow(c.patient.tele.dueDate)) onEnterTele(c.patient.tele, c.patient.patient?.fullName); else onOpenPatient(c.patient, c.kind === 'pedido' ? 'notes' : undefined); })}
                  sx={{
                    ...focusRingSx, cursor: 'pointer', borderRadius: '16px', border: '1px solid', p: 1.5, minHeight: 76, display: 'flex', alignItems: 'center', gap: 1.5,
                    borderColor: (th) => (th.palette.mode === 'dark' ? `${tone.color}55` : `${tone.color}44`),
                    background: (th) => `linear-gradient(135deg, ${tone.color}${th.palette.mode === 'dark' ? '26' : '14'}, ${th.palette.background.paper} 72%)`,
                    transition: 'transform .15s', '&:active': { transform: 'scale(.985)' },
                  }}
                >
                  <Box aria-hidden sx={{ width: 44, height: 44, borderRadius: '13px', flex: 'none', display: 'grid', placeItems: 'center', bgcolor: `${tone.color}22`, color: tone.color }}>{tone.icon}</Box>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography sx={{ fontSize: 12, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: tone.color }}>{tone.label}</Typography>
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

      {/* 4 CARDS DE KPI (Estilo SaaS / Hospital Management com Soft Badges) */}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, gap: 1.75, order: 9 }}>
        {kpis.map((kpi) => (
          <AppCard
            kind="interactive"
            key={kpi.label}
            role="button"
            tabIndex={0}
            {...a11yClick(kpi.onClick)}
            sx={{
              ...focusRingSx,
              p: { xs: 1.75, sm: 2 },
              borderRadius: '18px',
              border: '1px solid',
              borderColor: 'divider',
              transition: 'transform 0.18s cubic-bezier(0.4, 0, 0.2, 1), box-shadow 0.18s',
              '&:hover': {
                transform: 'translateY(-3px)',
                boxShadow: '0 8px 24px rgba(0,0,0,0.06)',
              },
            }}
          >
            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography
                  variant="caption"
                  sx={{
                    color: 'text.secondary',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.04em',
                    fontSize: { xs: 12, sm: 12 },
                    display: 'block',
                    mb: 0.25,
                    lineHeight: 1.2,
                  }}
                >
                  {kpi.label}
                </Typography>
                <Typography sx={{ fontWeight: 800, fontSize: { xs: 22, sm: 28 }, color: 'text.primary', lineHeight: 1.1 }}>
                  {kpi.value}
                </Typography>
                <Typography
                  variant="caption"
                  sx={{
                    color: kpi.value > 0 && kpi.color === '#ef4444' ? 'error.main' : 'text.secondary',
                    fontWeight: 600,
                    mt: 0.5,
                    display: 'block',
                    fontSize: { xs: 12, sm: 12 },
                    lineHeight: 1.2,
                  }}
                >
                  {kpi.sub}
                </Typography>
              </Box>
              <Box
                sx={{
                  width: { xs: 42, sm: 48 },
                  height: { xs: 42, sm: 48 },
                  borderRadius: '14px',
                  bgcolor: kpi.bg,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                {kpi.icon}
              </Box>
            </Stack>
          </AppCard>
        ))}
      </Box>

      {/* LAYOUT ASSIMÉTRICO EM 2 COLUNAS (DESKTOP) */}
      {/* Fix 05/11 (dono: "dashboard do médico corta pra direita no celular"): grid
          track '1fr' tem mínimo AUTOMÁTICO = min-content da coluna — chips nowrap dos
          filtros empurravam a trilha p/ 478px (104px fora da tela) e o flexWrap dos
          chips nunca agia. minWidth: 0 nas trilhas força o track ao viewport e o wrap
          passa a funcionar (QA: 39 elementos right=494 → 0). */}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) 340px' }, gap: 2.5, alignItems: 'flex-start' }}>
        {/* COLUNA PRINCIPAL (65%) — FILA CLÍNICA (minWidth 0: herda o fix do grid) */}
        <Stack spacing={2.5} sx={{ minWidth: 0 }}>
          {/* PRECISA DE ATENÇÃO — 1 card por paciente com qualquer pendência (zero repetição) */}
          {(patients.length > 0 || unifiedList.length > 0) && (
            <Box>
              <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1.5 }} flexWrap="wrap" gap={1}>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <Stethoscope size={22} weight="duotone" color={COPPER.deep} />
                  <Typography component="h2" sx={{ fontWeight: 800, fontFamily: 'Poppins, sans-serif', fontSize: { xs: 16, sm: 17 }, color: 'text.primary' }}>
                    {todayCards.length > 0 && queueFilter === 'all' ? 'Demais pendências' : 'Precisa de atenção'}
                  </Typography>
                  <Chip
                    size="small"
                    label={`${filteredList.length} ${filteredList.length === 1 ? 'paciente' : 'pacientes'}`}
                    sx={{ height: 22, fontSize: 12, fontWeight: 800, bgcolor: 'rgba(15,118,110,0.12)', color: (t) => tealText(t.palette.mode), borderRadius: '8px' }}
                  />
                </Stack>
                {onViewTeleconsultas && (
                  <Button size="small" onClick={onViewTeleconsultas} sx={{ textTransform: 'none', fontWeight: 700, color: (t) => tealText(t.palette.mode), borderRadius: '999px', fontSize: 12.5 }}>
                    Ver agenda completa ›
                  </Button>
                )}
              </Stack>

              {/* Filtros rápidos — só fazem sentido quando há pendências */}
              {totalActionCount > 0 && (
                <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
                  <Chip
                    clickable
                    label={todayCards.length > 0 ? `Demais (${restCount})` : `Todos com ação (${totalActionCount})`}
                    onClick={() => setQueueFilter('all')}
                    sx={{
                      fontWeight: 700, fontSize: 12, borderRadius: '999px',
                      bgcolor: queueFilter === 'all' ? '#178f89' : 'action.hover',
                      color: queueFilter === 'all' ? '#ffffff' : 'text.primary',
                      '&:hover': { bgcolor: queueFilter === 'all' ? '#137a74' : 'action.selected' },
                    }}
                  />
                  {teleCount > 0 && (
                    <Chip
                      clickable
                      icon={<VideocamIcon sx={{ fontSize: 15, color: queueFilter === 'tele' ? '#fff !important' : '#178f89 !important' }} />}
                      label={`Teleconsultas (${teleCount})`}
                      onClick={() => setQueueFilter('tele')}
                      sx={{
                        fontWeight: 700, fontSize: 12, borderRadius: '999px',
                        bgcolor: queueFilter === 'tele' ? '#178f89' : 'rgba(15,118,110,0.1)',
                        color: queueFilter === 'tele' ? '#ffffff' : '#178f89',
                        '&:hover': { bgcolor: queueFilter === 'tele' ? '#137a74' : 'rgba(15,118,110,0.2)' },
                      }}
                    />
                  )}
                  {alertCount > 0 && (
                    <Chip
                      clickable
                      icon={<WarningAmberIcon sx={{ fontSize: 15, color: queueFilter === 'alerts' ? '#fff !important' : '#ef4444 !important' }} />}
                      label={`Alertas (${alertCount})`}
                      onClick={() => setQueueFilter('alerts')}
                      sx={{
                        fontWeight: 700, fontSize: 12, borderRadius: '999px',
                        bgcolor: queueFilter === 'alerts' ? '#ef4444' : 'rgba(239,68,68,0.1)',
                        color: queueFilter === 'alerts' ? '#ffffff' : '#ef4444',
                        '&:hover': { bgcolor: queueFilter === 'alerts' ? '#dc2626' : 'rgba(239,68,68,0.2)' },
                      }}
                    />
                  )}
                  {questionCount > 0 && (
                    <Chip
                      clickable
                      icon={<QuestionAnswerIcon sx={{ fontSize: 15, color: queueFilter === 'questions' ? '#fff !important' : '#d97706 !important' }} />}
                      label={`Dúvidas (${questionCount})`}
                      onClick={() => setQueueFilter('questions')}
                      sx={{
                        fontWeight: 700, fontSize: 12, borderRadius: '999px',
                        bgcolor: queueFilter === 'questions' ? '#d97706' : 'rgba(245,158,11,0.12)',
                        color: queueFilter === 'questions' ? '#ffffff' : '#d97706',
                        '&:hover': { bgcolor: queueFilter === 'questions' ? '#b45309' : 'rgba(245,158,11,0.2)' },
                      }}
                    />
                  )}
                  {staleCount > 0 && (
                    <Chip
                      clickable
                      icon={<CalendarBlank size={14} color={queueFilter === 'stale' ? '#fff' : '#64748b'} />}
                      label={`Renovar (${staleCount})`}
                      onClick={() => setQueueFilter('stale')}
                      sx={{
                        fontWeight: 700, fontSize: 12, borderRadius: '999px',
                        bgcolor: queueFilter === 'stale' ? '#475569' : 'rgba(100,116,139,0.1)',
                        color: queueFilter === 'stale' ? '#ffffff' : 'text.secondary',
                        '&:hover': { bgcolor: queueFilter === 'stale' ? '#334155' : 'rgba(100,116,139,0.2)' },
                      }}
                    />
                  )}
                </Stack>
              )}

              {/* Lista unificada: 1 card compacto por paciente — clique abre o prontuário */}
              <Stack spacing={1.25}>
                {filteredList.map((p: any) => {
                  const who = [p.age != null ? `${p.age}a` : null, p.sex === 'female' ? 'F' : p.sex === 'male' ? 'M' : null].filter(Boolean).join(' · ');
                  const patName = p.patient?.fullName ?? 'Paciente';
                  const alertSuffix = p.maxPriority === 'importante' ? ' · alta' : p.maxPriority === 'moderada' ? ' · moderada' : '';
                  const isCritical = p.maxPriority === 'importante';
                  const isLive = isTeleLiveNow(p.tele?.dueDate);

                  return (
                    <AppCard
                      key={p.patient?.id || p.shareId}
                      kind="interactive"
                      onClick={() => {
                        if (!p.patient) return;
                        // Deep-link esperto: abre direto na aba da pendência principal
                        // (openPatient valida se o paciente autorizou o escopo da aba).
                        // 03/12/26: SEMPRE no Resumo. Antes abria em Alterados/Perguntas e o paciente com
                        // alteração pulava justamente a ficha organizada (que já lista o que está fora da faixa
                        // e o que o paciente quer saber).
                        onOpenPatient(p);
                      }}
                      sx={{
                        border: '1px solid',
                        borderColor: isLive
                          ? 'rgba(239,68,68,0.4)'
                          : p.hasAlert
                            ? isCritical
                              ? 'rgba(239,68,68,0.35)'
                              : 'rgba(245,158,11,0.35)'
                            : p.hasQuestions
                              ? 'rgba(217,119,6,0.3)'
                              : 'divider',
                        p: { xs: 1.5, sm: 1.75 },
                        boxShadow: isLive ? '0 4px 16px rgba(239,68,68,0.08)' : '0 2px 8px rgba(0,0,0,0.02)',
                      }}
                    >
                      <Stack direction="row" spacing={1.5} alignItems="center">
                        <Box sx={{ position: 'relative', flexShrink: 0 }}>
                          <Avatar
                            src={p.patient?.id ? photoUrlFor(p.patient.id) : undefined}
                            sx={{
                              width: 48,
                              height: 48,
                              fontSize: 17,
                              fontWeight: 800,
                              bgcolor: 'rgba(32,178,170,.1)',
                              color: (t) => tealText(t.palette.mode),
                              border: '2px solid',
                              borderColor: isLive
                                ? '#ef4444'
                                : p.hasAlert
                                  ? isCritical
                                    ? '#ef4444'
                                    : '#f59e0b'
                                  : p.hasQuestions
                                    ? '#d97706'
                                    : 'rgba(32,178,170,.3)',
                              borderRadius: '14px',
                            }}
                          >
                            {patName.charAt(0)}
                          </Avatar>
                          {p.teleToday && (
                            <Box
                              sx={{
                                position: 'absolute',
                                bottom: -2,
                                right: -2,
                                width: 18,
                                height: 18,
                                borderRadius: '50%',
                                bgcolor: isLive ? '#ef4444' : '#178f89',
                                color: '#fff',
                                display: 'grid',
                                placeItems: 'center',
                                border: '2px solid',
                                borderColor: 'background.paper',
                                boxShadow: isLive ? '0 0 0 3px rgba(239, 68, 68, 0.35)' : 'none',
                                animation: isLive ? 'telePulseRing 1.8s infinite' : 'none',
                                '@keyframes telePulseRing': {
                                  '0%': { boxShadow: '0 0 0 0 rgba(239, 68, 68, 0.6)' },
                                  '70%': { boxShadow: '0 0 0 6px rgba(239, 68, 68, 0)' },
                                  '100%': { boxShadow: '0 0 0 0 rgba(239, 68, 68, 0)' },
                                },
                              }}
                            >
                              <VideocamIcon sx={{ fontSize: 12 }} />
                            </Box>
                          )}
                        </Box>

                        <Box sx={{ minWidth: 0, flex: 1 }}>
                          <Stack direction="row" alignItems="center" spacing={1}>
                            <Typography noWrap sx={{ fontWeight: 800, fontSize: 15, color: 'text.primary', fontFamily: 'Poppins, sans-serif', lineHeight: 1.25, minWidth: 0 }}>
                              {patName}
                            </Typography>
                            {p.code && (
                              <Typography variant="caption" sx={{ color: 'text.disabled', fontFamily: 'monospace', fontSize: 12, fontWeight: 700, flexShrink: 0 }}>
                                {p.code}
                              </Typography>
                            )}
                          </Stack>
                          <Typography variant="caption" noWrap sx={{ color: 'text.secondary', display: 'block', mt: 0.25, fontSize: 12 }}>
                            {[who || 'Paciente acompanhado', p.lastExamAt ? `último exame ${relDays(p.lastExamAt)}` : null].filter(Boolean).join(' · ')}
                          </Typography>

                          {/* Chips compactos — um por pendência; o clique no card abre o prontuário */}
                          <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" sx={{ mt: 0.85 }}>
                            {p.tele && (() => {
                              const timeStr = fmtTeleTime(p.tele.dueDate);
                              const dateStr = fmtTeleShort(p.tele.dueDate);

                              if (isLive) {
                                return (
                                  <Chip
                                    size="small"
                                    icon={<VideocamIcon sx={{ fontSize: 13 }} />}
                                    label={`🔴 Agora · ${timeStr}`}
                                    sx={{
                                      height: 24, fontSize: 12, fontWeight: 800, maxWidth: '100%',
                                      bgcolor: 'rgba(239,68,68,0.12)', color: '#dc2626',
                                      border: '1px solid rgba(239,68,68,0.3)',
                                      '& .MuiChip-icon': { color: '#dc2626' }, borderRadius: '8px',
                                    }}
                                  />
                                );
                              }

                              if (p.teleToday) {
                                return (
                                  <Chip
                                    size="small"
                                    icon={<VideocamIcon sx={{ fontSize: 13 }} />}
                                    label={p.tele.consentAt ? `Hoje ${timeStr}` : `Hoje ${timeStr} · aceite pendente`}
                                    sx={{
                                      height: 24, fontSize: 12, fontWeight: 700, maxWidth: '100%',
                                      bgcolor: p.tele.consentAt ? 'rgba(15,118,110,0.08)' : 'rgba(245,158,11,0.08)',
                                      color: p.tele.consentAt ? '#178f89' : '#d97706',
                                      border: '1px solid',
                                      borderColor: p.tele.consentAt ? 'rgba(15,118,110,0.2)' : 'rgba(245,158,11,0.25)',
                                      '& .MuiChip-icon': { color: 'inherit' }, borderRadius: '8px',
                                    }}
                                  />
                                );
                              }

                              return (
                                <Chip
                                  size="small"
                                  icon={<VideocamIcon sx={{ fontSize: 13 }} />}
                                  label={`Consulta ${dateStr}`}
                                  sx={{
                                    height: 24, fontSize: 12, fontWeight: 700, maxWidth: '100%',
                                    bgcolor: 'action.hover', color: 'text.secondary',
                                    '& .MuiChip-icon': { color: 'text.secondary' }, borderRadius: '8px',
                                  }}
                                />
                              );
                            })()}
                            {p.hasAlert && (
                              <Chip
                                size="small"
                                icon={<WarningAmberIcon sx={{ fontSize: 13 }} />}
                                label={`Alterados${alertSuffix}`}
                                sx={{
                                  height: 24, fontSize: 12, fontWeight: 700, maxWidth: '100%',
                                  bgcolor: isCritical ? 'rgba(239,68,68,0.08)' : 'rgba(245,158,11,0.08)',
                                  color: isCritical ? '#ef4444' : '#d97706',
                                  '& .MuiChip-icon': { color: isCritical ? '#ef4444' : '#d97706' }, borderRadius: '8px',
                                }}
                              />
                            )}
                            {p.hasQuestions && (
                              <Chip
                                size="small"
                                icon={<QuestionAnswerIcon sx={{ fontSize: 13 }} />}
                                label={`${p.openQuestions} ${p.openQuestions > 1 ? 'dúvidas' : 'dúvida'}`}
                                sx={{
                                  height: 24, fontSize: 12, fontWeight: 700,
                                  bgcolor: 'rgba(245,158,11,0.08)', color: '#d97706',
                                  '& .MuiChip-icon': { color: '#d97706' }, borderRadius: '8px',
                                }}
                              />
                            )}
                            {p.isNew && (
                              <Chip
                                size="small"
                                icon={<FiberNewRoundedIcon sx={{ fontSize: 15 }} />}
                                label="Exame novo"
                                sx={{ height: 24, fontSize: 12, fontWeight: 700, borderRadius: '8px', bgcolor: 'rgba(15,118,110,.12)', color: (th) => tealText(th.palette.mode), '& .MuiChip-icon': { color: 'inherit' } }}
                              />
                            )}
                            {p.isStale && !p.hasAlert && (
                              <Chip
                                size="small"
                                icon={<CalendarBlank size={13} />}
                                label={(p.examsCount ?? 0) === 0 ? 'Sem exames compartilhados' : 'Exames > 1 ano'}
                                sx={{
                                  height: 24, fontSize: 12, fontWeight: 600,
                                  bgcolor: 'action.hover', color: 'text.secondary', borderRadius: '8px',
                                }}
                              />
                            )}
                            {/* Fix 05/11 (dono: "pacientes sem label"): no filtro "Todos",
                                quem não tem NENHUMA pendência aparecia como card solto —
                                agora diz o que é ("paciente em dia"), nunca fica mudo. */}
                            {!p.tele && !p.hasAlert && !p.hasQuestions && !p.isStale && (
                              <Chip
                                size="small"
                                label="👤 Paciente em dia"
                                sx={{
                                  height: 24, fontSize: 12, fontWeight: 600,
                                  bgcolor: 'rgba(16,185,129,.08)', color: 'success.main', borderRadius: '8px',
                                }}
                              />
                            )}
                          </Stack>

                        </Box>

                        {/* Botão de Teleconsulta: proeminente quando Ao Vivo; discreto no desktop quando hoje */}
                        {p.tele && (isLive || p.teleToday) && (
                          <Button
                            variant={isLive ? 'contained' : 'outlined'}
                            size="small"
                            aria-label={`Entrar na teleconsulta com ${patName}`}
                            startIcon={<VideocamIcon />}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (onEnterTele) onEnterTele(p.tele, patName);
                              else void openTelemedicinaRoom(p.tele.linkUrl);
                            }}
                            sx={{
                              borderRadius: '999px',
                              textTransform: 'none',
                              fontWeight: 800,
                              fontSize: 12,
                              bgcolor: isLive ? '#ef4444' : 'transparent',
                              borderColor: isLive ? '#ef4444' : 'rgba(15,118,110,0.4)',
                              color: isLive ? '#ffffff' : '#178f89',
                              boxShadow: isLive ? '0 2px 8px rgba(239,68,68,0.3)' : 'none',
                              '&:hover': {
                                bgcolor: isLive ? '#dc2626' : 'rgba(15,118,110,0.08)',
                                borderColor: isLive ? '#dc2626' : '#178f89',
                              },
                              flexShrink: 0,
                              px: 1.5,
                              py: 0.5,
                              display: isLive ? 'inline-flex' : { xs: 'none', sm: 'inline-flex' },
                            }}
                          >
                            {isLive ? 'Entrar' : 'Entrar'}
                          </Button>
                        )}
                      </Stack>
                    </AppCard>
                  );
                })}

                {filteredList.length === 0 && patients.length > 0 && (
                  <AppCard sx={{ p: { xs: 3, sm: 4 }, textAlign: 'center', borderRadius: '18px', border: '1px dashed', borderColor: 'divider' }}>
                    {queueFilter === 'all' ? (
                      <>
                        <Box sx={{ fontSize: 44, mb: 1, lineHeight: 1 }}>🎉</Box>
                        <Typography sx={{ fontWeight: 800, fontFamily: 'Poppins, sans-serif', fontSize: { xs: 16, sm: 17 }, color: 'text.primary' }}>
                          Nada precisando de atenção agora
                        </Typography>
                        <Typography sx={{ color: 'text.secondary', fontSize: 13.5, mt: 0.75, maxWidth: 420, mx: 'auto', lineHeight: 1.5 }}>
                          Exames alterados, dúvidas e consultas dos seus pacientes aparecem aqui automaticamente.
                        </Typography>
                      </>
                    ) : (
                      <Typography sx={{ fontWeight: 700, color: 'text.secondary', fontSize: 14 }}>
                        Nenhum paciente pendente nesta categoria ✅
                      </Typography>
                    )}
                  </AppCard>
                )}
              </Stack>
            </Box>
          )}

          {/* EMPTY STATE (quando não há pacientes ainda) */}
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
                  startIcon={<WhatsAppIcon />}
                  onClick={onNewInvite}
                  sx={{
                    borderRadius: '999px',
                    textTransform: 'none',
                    fontWeight: 700,
                    bgcolor: '#25D366',
                    color: '#fff',
                    px: 3,
                    py: 1,
                    '&:hover': { bgcolor: '#1ea952' },
                  }}
                >
                  Convidar paciente pelo WhatsApp
                </Button>
              </CardContent>
            </AppCard>
          )}
        </Stack>

        {/* COLUNA LATERAL (35%) — GESTÃO DO CONSULTÓRIO (ReUI Frame Unificado e Enxuto) */}
        <Stack spacing={2} sx={{ minWidth: 0 }}>
          <Frame>
            <FrameHeader className="flex flex-row items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <IconTile variant="soft" size="sm" className="text-primary shrink-0">
                  <ChartLineUp size={18} weight="bold" />
                </IconTile>
                <div className="min-w-0">
                  <FrameTitle className="text-sm font-extrabold tracking-tight">
                    Saúde da Carteira
                  </FrameTitle>
                  <FrameDescription className="text-xs truncate">
                    Triagem automática por exames compartilhados
                  </FrameDescription>
                </div>
              </div>
              <ReuiBadge variant="primary-light" size="sm" className="shrink-0 font-bold tabular-nums">
                {totalPatients} {totalPatients === 1 ? 'paciente' : 'pacientes'}
              </ReuiBadge>
            </FrameHeader>

            <FramePanel className="space-y-4">
              {/* Barra proporcional única de distribuição da carteira */}
              <div>
                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted p-0.5 gap-0.5">
                  {upToDatePct > 0 && (
                    <div
                      style={{ width: `${Math.max(upToDatePct, 6)}%` }}
                      className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                      title={`Em dia: ${upToDateCount} (${upToDatePct}%)`}
                    />
                  )}
                  {alertPct > 0 && (
                    <div
                      style={{ width: `${Math.max(alertPct, 6)}%` }}
                      className="h-full rounded-full bg-rose-500 transition-all duration-500"
                      title={`Com alterações: ${alertCount} (${alertPct}%)`}
                    />
                  )}
                  {stalePct > 0 && (
                    <div
                      style={{ width: `${Math.max(stalePct, 6)}%` }}
                      className="h-full rounded-full bg-amber-500 transition-all duration-500"
                      title={`A renovar (>1 ano): ${staleCount} (${stalePct}%)`}
                    />
                  )}
                </div>

                {/* 3 Pílulas interativas de filtro rápido */}
                <div className="mt-3 grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setQueueFilter(queueFilter === 'ok' ? 'all' : 'ok')}
                    className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition-all cursor-pointer ${queueFilter === 'ok'
                        ? 'border-emerald-500/40 bg-emerald-500/10'
                        : 'border-border bg-card hover:bg-muted/50'
                      }`}
                  >
                    <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400">
                      <span className="size-2 rounded-full bg-emerald-500" />
                      Em dia
                    </span>
                    <span className="mt-1 text-base font-extrabold text-foreground tabular-nums">
                      {upToDateCount}
                      <span className="ml-1 text-xs font-semibold text-muted-foreground">
                        ({upToDatePct}%)
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setQueueFilter(queueFilter === 'alerts' ? 'all' : 'alerts')}
                    className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition-all cursor-pointer ${queueFilter === 'alerts'
                        ? 'border-rose-500/50 bg-rose-500/10 ring-1 ring-rose-500/30'
                        : 'border-border bg-card hover:bg-muted/50'
                      }`}
                  >
                    <span className="flex items-center gap-1.5 text-xs font-bold text-rose-600 dark:text-rose-400">
                      <span className="size-2 rounded-full bg-rose-500" />
                      Alterados
                    </span>
                    <span className="mt-1 text-base font-extrabold text-foreground tabular-nums">
                      {alertCount}
                      <span className="ml-1 text-xs font-semibold text-muted-foreground">
                        ({alertPct}%)
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setQueueFilter(queueFilter === 'stale' ? 'all' : 'stale')}
                    className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition-all cursor-pointer ${queueFilter === 'stale'
                        ? 'border-amber-500/50 bg-amber-500/10 ring-1 ring-amber-500/30'
                        : 'border-border bg-card hover:bg-muted/50'
                      }`}
                  >
                    <span className="flex items-center gap-1.5 text-xs font-bold text-amber-600 dark:text-amber-400">
                      <span className="size-2 rounded-full bg-amber-500" />
                      Renovar
                    </span>
                    <span className="mt-1 text-base font-extrabold text-foreground tabular-nums">
                      {staleCount}
                      <span className="ml-1 text-xs font-semibold text-muted-foreground">
                        ({stalePct}%)
                      </span>
                    </span>
                  </button>
                </div>
              </div>

              {/* Ação principal de crescimento da carteira */}
              <div className="pt-1 flex flex-col gap-2">
                <Button
                  fullWidth
                  variant="contained"
                  startIcon={<WhatsAppIcon />}
                  onClick={onNewInvite}
                  sx={{
                    borderRadius: '12px',
                    textTransform: 'none',
                    fontWeight: 800,
                    bgcolor: '#178f89',
                    color: '#fff',
                    py: 1.1,
                    boxShadow: '0 4px 14px rgba(23,143,137,0.22)',
                    '&:hover': { bgcolor: '#0f766e' },
                  }}
                >
                  Convidar paciente pelo WhatsApp
                </Button>
              </div>
            </FramePanel>

            {/* Rodapé integrado Dr. Exame Pro */}
            {planInfo && !planInfo.isPremium ? (
              <FrameFooter className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2 w-full">
                  <div className="flex items-center gap-1.5">
                    <Diamond size={16} weight="fill" color={premium} />
                    <span className="text-xs font-extrabold" style={{ color: premium }}>
                      Dr. Exame Pro
                    </span>
                  </div>
                  <ReuiBadge variant="warning-light" size="xs" className="tabular-nums font-semibold">
                    {planInfo.freeUsed}/{planInfo.freeLimit} usos IA grátis
                  </ReuiBadge>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed m-0">
                  Libere rascunhos SOAP ilimitados, planos de conduta com IA e destaque no diretório de especialistas.
                </p>
                <Button
                  fullWidth
                  size="small"
                  variant="contained"
                  onClick={() => onStartCheckout?.('pix')}
                  disabled={payLoading}
                  sx={{
                    bgcolor: COPPER.main,
                    color: '#fff',
                    textTransform: 'none',
                    borderRadius: '10px',
                    fontWeight: 800,
                    py: 0.85,
                    '&:hover': { bgcolor: COPPER.deep },
                  }}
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
                <ReuiBadge variant="success-light" size="xs">
                  Ilimitado
                </ReuiBadge>
              </FrameFooter>
            ) : null}
          </Frame>
        </Stack>
      </Box>
    </Stack>
  );
};
