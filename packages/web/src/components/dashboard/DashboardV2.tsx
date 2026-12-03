import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Stack, Typography, Box, Grid, useTheme, useMediaQuery, Dialog, DialogTitle, DialogContent, DialogActions, Button, LinearProgress, Chip, IconButton, Tooltip } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { API_URL, token } from '../../config';
import { SEM, copperText, tealText, RADIUS } from '../../theme';
import { useCountUp } from '../../hooks/useCountUp';
import { ActivationChecklist } from './ActivationChecklist';
import { deltaEntre, deltaLabel, diasAteJanela } from '../../utils/mental-delta';
import { SeverityBar } from '../mental/SeverityBar';
import { Heartbeat, Stethoscope, ChatCircle, Sparkle } from '@phosphor-icons/react';
import { useSelectedPatient } from '../../patient-context';
import { syncPushToken } from '../../push';
import { BiometricService } from '../BiometricService';
import { PageContainer } from '../layout/PageContainer';
import { DashboardHeader } from './DashboardHeader';
import { FailedExamsAlert } from './FailedExamsAlert';
import { RejectedExamsAlert } from './RejectedExamsAlert';
import { NextStepsCard } from './NextStepsCard';
import { PendenciasCard } from './PendenciasCard';
import { NextExamCard } from './NextExamCard';
import { AiCard } from './AiCard';
import { AiTip } from './AiTip';
import { speakText, stopSpeakText } from '../../utils/nativeDoc';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PauseIcon from '@mui/icons-material/Pause';
import { GamificationBadges } from '../GamificationBadges';
import { QuickActions } from './QuickActions';
import { ActivityCard } from './ActivityCard';
import { RestingHeartCard } from './RestingHeartCard';
import { CreditsCard } from './CreditsCard';
import { BiologicalAgeCard } from './BiologicalAgeCard';
import { CardioRiskTile } from './SignalTile';
import { BodyMapPreview } from './BodyMapPreview';
import type { ClinicalIndexView } from './ClinicalIndicesCard';
import { ClinicalActionsCard, type ClinicalActionView } from './ClinicalActionsCard';
import { BodyMap, type BodyRegionView } from '../BodyMap';
import { ShareHealthButton } from '../ShareHealthCard';
import { ReviewPrompt, maybeRequestReview } from '../ReviewPrompt';
import { AppCard } from '../AppCard';
import { usePrefersReducedMotion } from '../useCardPress';
import { GradientButton } from '../GradientButton';
import { Celebration } from '../Celebration';
import { NotificationBanner } from '../NotificationPopup';
import { autoModalQueue } from '../../utils/autoModalQueue';
import { Shimmer, TileShimmer } from '../Shimmer';
import { ChangesSinceExam, type Marker } from './ChangesSinceExam';
import { StaggerIn } from './StaggerIn';
import { SkeletonCard } from './SkeletonCard';
import { Section } from './Section';
import { DEMO_DASHBOARD, DEMO_CHRONO_AGE } from './demoData';
import { track } from '../../utils/analytics';
import ShowChartIcon from '@mui/icons-material/ShowChart';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import { prefetchExam } from '../../utils/examPrefetch';
import { attentionDir, refRange, type AttentionItem } from '../../utils/attention';
import CloseIcon from '@mui/icons-material/Close';
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder';
import { DrExameRobot } from '../DrExameRobot';
import PsychologyIcon from '@mui/icons-material/Psychology';
import ScienceIcon from '@mui/icons-material/Science';
import BoltIcon from '@mui/icons-material/Bolt';
import VolunteerActivismIcon from '@mui/icons-material/VolunteerActivism';
import HourglassTopIcon from '@mui/icons-material/HourglassTop';
import VisibilityIcon from '@mui/icons-material/Visibility';
import LightbulbIcon from '@mui/icons-material/Lightbulb';
import FavoriteIcon from '@mui/icons-material/Favorite';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import FingerprintIcon from '@mui/icons-material/Fingerprint';
import { getGoals, goalSubtitle, GoalQuizCard } from '../GoalQuiz';
import { useSportsProfile } from '../../hooks/useSportsProfile';
import { celebrate as fireCelebration } from '../../hooks/useCelebrate';
import { ProcessingStages } from '../ProcessingStages';
import { FirstExamExperience } from './FirstExamExperience';
import { SportsDashboard } from '../sports/SportsDashboard';
import { SportsUpsellCard } from '../sports/SportsUpsellCard';
import { PersonaSwitcher } from '../sports/PersonaSwitcher';
import { DashboardErrorBoundary } from './DashboardErrorBoundary';
import { TeleconsultaCard } from './TeleconsultaCard';
import { UpcomingCollectionsCard } from './UpcomingCollectionsCard';
import { LiveTeleconsultaBanner } from './LiveTeleconsultaBanner';
import { FalarAgoraCompact } from '../FalarAgora';
import { SecondaryButton } from '../SecondaryButton';
import { currentBucketsFromHealth, type MarkerBuckets } from '../../utils/markerBuckets';
import { EXAMS_IN_DAY_WINDOW_DAYS, examDueNote, homeExamRecency } from '../../utils/homeRecency';
import GraphicEqRoundedIcon from '@mui/icons-material/GraphicEqRounded';
import WidgetsRoundedIcon from '@mui/icons-material/WidgetsRounded';
import { useUpcomingTeleconsulta } from '../../hooks/useUpcomingTeleconsulta';
import { openTelemedicinaRoom } from '../../utils/telemedicina';
import { heroPhase } from '../../utils/heroPhase';
import VideocamRoundedIcon from '@mui/icons-material/VideocamRounded';
import { ForYouCards } from './ForYouCards';
import { PinnedShortcuts } from './PinnedShortcuts';
import RedeemStrip from './RedeemStrip';
import HeroPillars, { useServerHealthScore } from './HeroPillars';
import { healthScoreMood, type HealthScoreMood } from '@meus-exames/shared';
import TodayMedsCard from './TodayMedsCard';
import WorkoutCheckinCard from './WorkoutCheckinCard';
import { WelcomeBackCard, welcomeBackDecision, WELCOME_BACK_KEY } from './WelcomeBackCard';
import { FirstStepsCard } from './FirstStepsCard';
import { useHomePreferences, currentUserId, isHomeCardHidden, type ServerForYouItem } from '../../utils/homePrefs';
import { initRecentScreens } from '../../utils/recentScreens';

const readTotal = (r: Response) =>
  Number(r.headers.get('X-Total-Count') ?? r.headers.get('content-range')?.split('/')?.[1] ?? '0');

/** "Ordem padrão" não recebe itens do servidor — lista fixa para o prop não mudar de identidade a cada render. */
const NO_SERVER_ITEMS: ServerForYouItem[] = [];

/**
 * TAXONOMIA ÚNICA de severidade (fix vocabulário F3): uma palavra por nível, em toda
 * a UI (dashboard + painel esportivo). Substitui as variações "Normais & Saudáveis",
 * "Alteração Leve", "Requerem Atenção", "importante(s)", "moderado(s)" e o label de
 * tile "Alterados" — o mesmo nível SEMPRE usa o mesmo termo.
 */
export const SEVERITY = {
  high: 'Requer atenção',
  mid: 'Leve',
  low: 'Normal',
} as const;

/** G2 — linha de rastreamento mental (subset do que /mental-screenings/latest serializa). */
interface MentalRow {
  id: string;
  type: 'phq9' | 'gad7';
  total: number;
  /** Opcional: cache offline de versão antiga pode não ter o shape completo. */
  severity?: { key: string; label: string };
  /** F3 — ideação (item 9 do PHQ-9 > 0). Opcional: cache offline antigo pode não ter o campo. */
  suicidalIdeation?: boolean;
  createdAt: string;
}
interface MentalLatest {
  phq9: MentalRow | null;
  gad7: MentalRow | null;
  phq9Previous: MentalRow | null;
  gad7Previous: MentalRow | null;
}

// usePrefersReducedMotion — consolidado em components/useCardPress.ts (ponto único do app).

/** Busca os mesmos dados do Dashboard legacy — V2 isolada (não toca no fetch do legacy). */
function useDashboardData(pid: string | null) {
  const [stats, setStats] = useState({ exams: 0, abnormal: 0 });
  const [failed, setFailed] = useState(0);
  const [lastExam, setLastExam] = useState<string | null>(null);
  const [buckets, setBuckets] = useState<{ bons: number; alerta: number; alterados: number }>({ bons: 0, alerta: 0, alterados: 0 });
  const [score, setScore] = useState<number | null>(null);
  // Score da última VISITA (cache no mount) — alimenta o "⚡ +N desde sua última visita".
  const [prevScore, setPrevScore] = useState<number | null>(null);
  const [importante, setImportante] = useState(0);
  const [moderada, setModerada] = useState(0);
  // Buckets no ESTADO ATUAL (régua do herói) para o card "Seus Marcadores" — null quando o
  // resumo de saúde não tem marcador recente (aí o card cai nos buckets do histórico).
  const [currentBuckets, setCurrentBuckets] = useState<MarkerBuckets | null>(null);
  const [cardioRisk, setCardioRisk] = useState<any>(null);
  const [markerCount, setMarkerCount] = useState(0);
  const [credits, setCredits] = useState<number | null>(null);
  const [me, setMe] = useState<any>(null);
  const [loaded, setLoaded] = useState(false);
  const [worsened, setWorsened] = useState<Marker[]>([]);
  const [improved, setImproved] = useState<Marker[]>([]);
  const [staleWarning, setStaleWarning] = useState('');
  // E1: exames em processamento (UPLOADED/EXTRACTING) — strip global do dashboard.
  const [processing, setProcessing] = useState<{ count: number; oldestAt: string | null } | null>(null);
  // Idade biológica: espelha o MESMO /health-summary que o hook já busca (o tile não refaz o GET).
  const [bio, setBio] = useState<any>(null);
  const [bioKdm, setBioKdm] = useState<any>(null);
  const [bioAvail, setBioAvail] = useState<any>(null);
  const [hsLoaded, setHsLoaded] = useState(false);
  // Índices clínicos calculados + mapa corporal (vêm no mesmo health do dashboard-summary).
  const [indices, setIndices] = useState<ClinicalIndexView[] | null>(null);
  // Perguntas pro médico (motor determinístico clinical-actions — promessa da landing).
  const [actions, setActions] = useState<ClinicalActionView[] | null>(null);
  const [bodyRegions, setBodyRegions] = useState<BodyRegionView[] | null>(null);
  // Honestidade de estados (auditoria 2026-08): o server diz POR QUE cada feature não calculou
  // (availability) — o cliente nunca mais infere estado positivo a partir de null.
  const [availability, setAvailability] = useState<any>(null);
  const [rejected, setRejected] = useState(0);
  // G2 — rastreamento de saúde mental (/latest, fetch LEVE: não integra o job do
  // dashboard-summary nem bloqueia `loaded` — o card tem gate de render próprio).
  const [mental, setMental] = useState<MentalLatest | null>(null);
  const [mentalOffline, setMentalOffline] = useState(false);
  // CONTRATO item 3: histograma de exames/mês (sparkline do KPI "Exames") — dado
  // real do server; sem dado (conta nova) a sparkline simplesmente não desenha.
  const [examHistogram, setExamHistogram] = useState<number[]>([]);
  const [attention, setAttention] = useState<AttentionItem[]>([]);

  useEffect(() => {
    if (!pid) {
      setLoaded(true);
      return;
    }
    // Score cacheado (instantâneo na 1ª pintura, igual ao legacy).
    try {
      const c = pid ? localStorage.getItem(`dashScore:${pid}`) : null;
      if (c) {
        const parsed = JSON.parse(c);
        // Valida o shape: cache corrompido/legado nunca pode vazar pro render.
        if (parsed && typeof parsed === 'object'
          && Number.isFinite(parsed.bons) && Number.isFinite(parsed.alerta) && Number.isFinite(parsed.alterados)) {
          setBuckets(parsed);
        }
      }
      const cn = pid ? localStorage.getItem(`dashScoreNum:${pid}`) : null;
      const n = cn == null ? NaN : Number(cn);
      if (Number.isFinite(n)) { setScore(n); setPrevScore(n); } // prevScore = score da ÚLTIMA VISITA (pro badge de ganho)
    } catch { /* ignore */ }
    (async () => {
      const h = { Authorization: `Bearer ${token()}` };
      const pidQ = pid ? `&patientId=${pid}` : '';
      // G2 — saúde mental: fire-and-forget (fora dos `jobs` — não atrasa o loaded).
      // X-Offline-Empty → desconhecido (nunca "nunca fez": sem dado não se afirma estado).
      (async () => {
        try {
          const r = await fetch(`${API_URL}/patients/${pid}/mental-screenings/latest`, { headers: h });
          if (r.headers.get('X-Offline-Empty') === 'true') { setMentalOffline(true); return; }
          if (!r.ok) return;
          const dm = await r.json();
          setMental({ phq9: dm.phq9 ?? null, gad7: dm.gad7 ?? null, phq9Previous: dm.phq9Previous ?? null, gad7Previous: dm.gad7Previous ?? null });
        } catch { /* silencioso — card mental não é crítico */ }
      })();
      // CONTRATO item 3: histograma (sparkline do KPI Exames) — fire-and-forget.
      (async () => {
        try {
          const r = await fetch(`${API_URL}/patients/${pid}/exam-histogram?months=12`, { headers: h });
          if (!r.ok) return;
          const d = await r.json();
          if (Array.isArray(d?.items) && d.items.length >= 2) setExamHistogram(d.items.map((i: any) => Number(i.count) || 0));
        } catch { /* silencioso — sparkline não é crítica */ }
      })();
      // 1 ROUND-TRIP (antes: 8 GETs paralelos — exams×2, failed, rejected, flag-summary,
      // health-summary, patients, billing). /dashboard-summary consolida tudo no server com
      // a MESMA semântica de cada fonte. Catch: offline → o cache instantâneo já pintou.
      const jobs: Promise<void>[] = [
        (async () => {
          try {
          const r = await fetch(`${API_URL}/patients/${pid}/dashboard-summary`, { headers: h });
          if (!r.ok) return;
          const d = await r.json();
          // FONTE ÚNICA de "fora da faixa" (auditoria 25/11): antes este número vinha dos buckets =
          // TODA linha de resultado de TODOS os exames, enquanto o herói conta 1 por marcador (último
          // valor, medido nos últimos 12 meses) — o herói dizia 7 e o bloco logo abaixo dizia 13.
          // Agora os dois leem a mesma régua do resumo de saúde (leve + moderada + importante).
          // Sem resumo ou sem nenhum marcador recente → cai no histórico bruto, rotulado como tal.
          const cb = currentBucketsFromHealth(d.health?.byPriority, d.health?.markers);
          const currentOut = cb ? cb.alerta + cb.alterados : null;
          setCurrentBuckets(cb);
          setStats({ exams: d.exams?.total ?? 0, abnormal: currentOut ?? ((d.buckets?.alerta ?? 0) + (d.buckets?.alterados ?? 0)) });
          setLastExam(d.exams?.lastExamAt ?? null);
          setFailed(d.exams?.failed ?? 0);
          setRejected(d.exams?.rejected ?? 0);
          setProcessing(d.processing && typeof d.processing.count === 'number' ? d.processing : null);
          if (d.buckets) {
            setBuckets(d.buckets);
            try { localStorage.setItem(`dashScore:${pid}`, JSON.stringify(d.buckets)); } catch { /* ignore */ }
          }
          const hd: any = d.health;
          if (hd) {
            if (typeof hd.score === 'number') {
              setScore(hd.score);
              try { localStorage.setItem(`dashScoreNum:${pid}`, String(hd.score)); } catch { /* ignore */ }
            } else {
              // Sem score canônico agora → NÃO fica score velho do localStorage.
              try { localStorage.removeItem(`dashScoreNum:${pid}`); } catch { /* ignore */ }
              setScore(null);
            }
            setImportante(hd.byPriority?.importante ?? 0);
            setModerada(hd.byPriority?.moderada ?? 0);
            setCardioRisk(hd.cardiometabolicRisk ?? null);
            setAvailability(hd.availability ?? null);
            setMarkerCount(typeof hd.markers === 'number' ? hd.markers : 0);
            setStaleWarning(hd.staleWarning ?? '');
            setBio(hd.biologicalAge ?? null);
            setBioKdm(hd.biologicalAgeKdm ?? null);
            setBioAvail(hd.availability?.biologicalAge ?? null);
            setIndices(Array.isArray(hd.clinicalIndices) ? hd.clinicalIndices : []);
            setActions(Array.isArray(hd.clinicalActions) ? hd.clinicalActions : []);
            setBodyRegions(Array.isArray(hd.bodyRegions) ? hd.bodyRegions : []);
            // "Pioraram" = trend PIOROU mesmo (worsening) — nunca topAttention (bug da Heloisa).
            setWorsened(Array.isArray(hd.worsening) ? hd.worsening.slice(0, 3) : []);
            setImproved(Array.isArray(hd.improving) ? hd.improving.slice(0, 3) : []);
            setAttention(Array.isArray(hd.attention) ? hd.attention.filter((a: any) => a && a.name).slice(0, 3) : []);
          }
          setMe(d.me ?? null);
          setCredits(typeof d.credits === 'number' ? d.credits : null);
          } finally {
            setHsLoaded(true); // tile Idade do corpo sai do '…' mesmo se o resumo falhar
          }
        })(),
      ];
      try { await Promise.all(jobs.map((j) => j.catch(() => {}))); } finally { setLoaded(true); }
      // Streak server-side das conquistas — fire-and-forget (1x/dia, idempotente).
      fetch(`${API_URL}/achievements/heartbeat`, { method: 'POST', headers: h }).catch(() => {});
      void syncPushToken();
    })();
  }, [pid]);

  return { stats, failed, lastExam, buckets, currentBuckets, score, prevScore, importante, moderada, cardioRisk, markerCount, credits, me, loaded, worsened, improved, staleWarning, availability, rejected, bio, bioKdm, bioAvail, hsLoaded, processing, mental, mentalOffline, indices, actions, bodyRegions, examHistogram, attention };
}

/** Contraste AA nos DOIS modos: tom do texto por prioridade. */
const TONE_TEXT: Record<string, { light: string; dark: string }> = {
  success: SEM.ok,
  warning: { light: '#8a5a1f', dark: SEM.warn.dark },
  error: SEM.bad,
  primary: SEM.tealDeep,
};

/** Cor do glow por score — muda a vibe do ring. */
const scoreGlowColor = (s: number | null) => {
  if (s == null) return 'rgba(32,178,170,.08)';
  if (s >= 80) return 'rgba(5,150,105,.18)';
  if (s >= 60) return 'rgba(32,178,170,.15)';
  if (s >= 40) return 'rgba(245,158,11,.12)';
  return 'rgba(239,68,68,.12)';
};

/** Count-up extraído p/ hooks/useCountUp.ts (compartilhado com o kit de motion —
 *  Radar público, landing). O score continua animando do último valor, não de zero. */

/** E1 — strip "analisando… há 1:32" no dashboard: sinal GLOBAL de exame em processamento.
 *  Antes só existia na lista de exames — quem ficava no painel não sabia onde estava a
 *  análise (ansiedade "cadê meu exame?"). Elapsed deriva do createdAt real do exame.
 *  Exportado desde o E4: o painel esportivo reusa o MESMO strip (mesma fonte/sinal). */
export const ProcessingStrip = ({ count, oldestAt, onClick }: { count: number; oldestAt: string | null; onClick: () => void }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const start = oldestAt ? new Date(oldestAt).getTime() : 0;
  const elapsed = start ? Math.max(0, Math.floor((now - start) / 1000)) : 0;
  const mm = Math.floor(elapsed / 60);
  const ss = (elapsed % 60).toString().padStart(2, '0');
  return (
    <AppCard kind="interactive" onClick={onClick} sx={{ p: 1.75, mb: 2, borderRadius: RADIUS.card }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
        {/* Dr. Exame vivo no lugar do spinner — animação própria do mascote respeita prefers-reduced-motion */}
        <Box sx={{ flexShrink: 0, width: 44, height: 44, display: 'grid', placeItems: 'center' }}>
          <DrExameRobot size={44} />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 800, fontSize: 14, color: 'text.primary' }}>
            {count === 1 ? 'Dr. Exame está analisando seu exame' : `Dr. Exame está analisando ${count} exames`}
          </Typography>
          <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>
            {start ? `há ${mm}:${ss}` : 'agora'} · toque para acompanhar · pode usar o app normalmente
          </Typography>
        </Box>
        <ChevronRightIcon sx={{ color: 'text.disabled', flexShrink: 0 }} />
      </Box>
      <Box sx={{ mt: 1.25, px: { xs: 0.5, sm: 1.5 } }}>
        <ProcessingStages active={0} />
      </Box>
    </AppCard>
  );
};

/** G2 — Saúde mental no dashboard: atalho de STATUS (não é painel). Compacto (~72px):
 *  h2 "Saúde mental" + valor "PHQ-9 9 · Leve" + chip de delta (G3) + caption
 *  "28/09 · próxima janela 12/10"; toque → /saude-mental. Quem nunca fez vê 1× por
 *  paciente a variante educativa (flag dx-mental-intro:<pid>, dismissível no X).
 *  Desconhecido (offline/ainda carregando) → NÃO renderiza: dashboard limpo, sem estado inventado. */
export const MentalCard = ({ mental, mentalOffline, introDismissed, onDismissIntro, onOpen }: {
  mental: MentalLatest | null;
  mentalOffline: boolean;
  introDismissed: boolean;
  onDismissIntro: () => void;
  onOpen: () => void;
}) => {
  if (mentalOffline || !mental) return null;
  const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  // Instrumento mais recente entre os dois (o "como estou" da vez).
  const { phq9, gad7, phq9Previous, gad7Previous } = mental;
  const latest = phq9 && gad7 ? (phq9.createdAt >= gad7.createdAt ? phq9 : gad7) : (phq9 ?? gad7);

  // Variante educativa (1× por paciente): 🧠 + convite. X ou "Responder" setam a flag.
  if (!latest) {
    if (introDismissed) return null;
    return (
      // Convite em duas linhas: no celular o botão desce. Antes o texto era espremido numa
      // coluna de ~119px e quebrava em 5 linhas (crítica da Home, 25/11). Botão secundário — o
      // primário da tela é o do herói.
      <AppCard sx={{ p: { xs: 2, sm: 1.75 }, borderRadius: RADIUS.card }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', sm: 'center' }}>
          <Stack direction="row" spacing={1.5} alignItems="flex-start" sx={{ flex: 1, minWidth: 0 }}>
            <Box sx={{ width: 40, height: 40, borderRadius: '12px', flexShrink: 0, display: 'grid', placeItems: 'center', bgcolor: 'rgba(32,178,170,.12)' }} aria-hidden="true"><PsychologyIcon sx={{ fontSize: 22, color: 'primary.main' }} /></Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography component="h2" sx={{ fontFamily: 'Poppins, sans-serif', fontWeight: 700, fontSize: 15, lineHeight: 1.25 }}>Saúde mental</Typography>
              <Typography sx={{ fontSize: 13.5, color: 'text.secondary', lineHeight: 1.45, mt: 0.25 }}>
                Saúde mental também é saúde — 2 minutos, questionário validado, grátis
              </Typography>
            </Box>
            <IconButton aria-label="Dispensar dica de saúde mental" onClick={onDismissIntro} sx={{ flexShrink: 0, color: 'text.disabled', width: 44, height: 44, mt: -0.75, mr: -0.75 }}>
              <CloseIcon sx={{ fontSize: 18 }} />
            </IconButton>
          </Stack>
          <SecondaryButton onClick={onOpen} sx={{ width: { xs: '100%', sm: 'auto' }, flexShrink: 0 }}>
            Responder
          </SecondaryButton>
        </Stack>
      </AppCard>
    );
  }

  // 05/10 (dono: "falta um tchan"): os DOIS instrumentos lado a lado, cada um com a
  // régua de severidade (marcador animado) + delta. Selo da janela no topo.
  const dias = diasAteJanela(latest.createdAt);
  const due = dias <= 0 || !phq9 || !gad7;
  const ideation = !!(phq9?.suicidalIdeation || gad7?.suicidalIdeation);
  const Row = ({ kind, row, prev }: { kind: 'phq9' | 'gad7'; row: typeof phq9; prev: typeof phq9Previous }) => {
    const label = kind === 'phq9' ? 'Humor' : 'Ansiedade';
    if (!row) {
      return (
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'text.secondary' }}>{label}</Typography>
          <Typography sx={{ fontSize: 13, fontWeight: 700, color: (t) => tealText(t.palette.mode), mt: 0.5 }}>Responder · 2 min →</Typography>
        </Box>
      );
    }
    const d = prev ? deltaEntre(prev.total, row.total) : null;
    const tk = d ? (d.tone === 'good' ? 'ok' : d.tone === 'warn' ? 'warn' : null) : null;
    return (
      <Box sx={{ minWidth: 0 }}>
        <Stack direction="row" alignItems="baseline" spacing={0.5} sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'text.secondary' }}>{label}</Typography>
          <Box sx={{ flex: 1 }} />
          {d && prev && (
            <Typography component="span" aria-label={`Diferença desde o rastreamento anterior: ${d.dir === 'down' ? 'menos' : d.dir === 'up' ? 'mais' : 'igual'} ${d.abs} pontos`}
              title={deltaLabel(d, prev.createdAt)}
              sx={{ fontSize: 12, fontWeight: 800, color: tk ? (t) => SEM[tk][t.palette.mode] : 'text.secondary' }}>
              {d.dir === 'down' ? '↓' : d.dir === 'up' ? '↑' : '±'}{d.abs}
            </Typography>
          )}
        </Stack>
        <Stack direction="row" alignItems="baseline" spacing={0.5} sx={{ mt: 0.25 }}>
          <Typography sx={{ fontFamily: 'Poppins, sans-serif', fontWeight: 800, fontSize: 22, lineHeight: 1.1, letterSpacing: '-0.02em' }}>{row.total}</Typography>
          <Typography sx={{ fontSize: 12, color: 'text.disabled', fontWeight: 600 }}>/{kind === 'phq9' ? 27 : 21}</Typography>
          <Typography noWrap sx={{ fontSize: 12, fontWeight: 700, color: 'text.secondary', ml: 0.5 }}>{row.severity?.label ?? ''}</Typography>
        </Stack>
        <Box sx={{ mt: 0.5 }}><SeverityBar type={kind} score={row.total} compact /></Box>
      </Box>
    );
  };

  return (
    <AppCard kind="interactive" onClick={onOpen} aria-label="Saúde mental — ver rastreamentos" sx={{
      p: 1.75, borderRadius: RADIUS.card, position: 'relative', overflow: 'hidden',
      background: (t) => t.palette.mode === 'dark'
        ? `radial-gradient(120% 120% at 0% 0%, rgba(32,178,170,.14), transparent 55%), radial-gradient(100% 100% at 100% 100%, rgba(212,165,116,.10), transparent 55%), ${t.palette.background.paper}`
        : 'radial-gradient(120% 120% at 0% 0%, rgba(32,178,170,.09), transparent 55%), radial-gradient(100% 100% at 100% 100%, rgba(212,165,116,.09), transparent 55%), #fff',
    }}>
      <Stack direction="row" alignItems="center" spacing={1.25}>
        <Box sx={{ width: 38, height: 38, borderRadius: '12px', flexShrink: 0, display: 'grid', placeItems: 'center',
          background: 'linear-gradient(135deg, rgba(32,178,170,.22), rgba(212,165,116,.22))' }} aria-hidden="true"><PsychologyIcon sx={{ fontSize: 21, color: 'primary.main' }} /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="h2" sx={{ fontFamily: 'Poppins, sans-serif', fontWeight: 700, fontSize: 14.5, lineHeight: 1.2 }}>Saúde mental</Typography>
          {/* Sem noWrap (03/12): com a fonte do sistema em 140% a data ficava "Último retrato em 2…" —
              o cartão cabe em 2 linhas e a informação (de quando é o dado) nunca é cortada. */}
          <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.3 }}>Último retrato em {fmtDay(latest.createdAt)}</Typography>
        </Box>
        <Chip size="small" label={due ? 'Pode refazer' : `Refazer em ${dias}d`}
          sx={{ height: 22, fontSize: 12, fontWeight: 800, flexShrink: 0,
            bgcolor: due ? 'rgba(32,178,170,.15)' : 'action.hover',
            color: due ? (t) => tealText(t.palette.mode) : 'text.secondary' }} />
        <ChevronRightIcon sx={{ color: 'text.disabled', flexShrink: 0, ml: -0.5 }} />
      </Stack>

      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2, mt: 1.5 }}>
        {Row({ kind: 'phq9', row: phq9, prev: phq9Previous })}
        {Row({ kind: 'gad7', row: gad7, prev: gad7Previous })}
      </Box>

      {/* F3 — presença, não pânico: 1 linha discreta quando o PHQ-9 marcou ideação (item 9 > 0).
          Campo opcional (cache offline antigo não tem) → truthy check degrada com segurança. */}
      {ideation && (
        <Typography noWrap sx={{ mt: 1.25, fontSize: 12, fontWeight: 700, color: (t) => tealText(t.palette.mode) }}>
          <VolunteerActivismIcon sx={{ fontSize: 13.5, mr: 0.25, verticalAlign: '-2px' }} /> Apoio 24h, gratuito: CVV 188
        </Typography>
      )}
    </AppCard>
  );
};

/** ANÉIS DE META (lote ReUI 04/11): três GoalRings SVG com dado real do dashboard.
 *  O anel é leitura de bem-estar — nunca diagnostico: PHQ-9 vira "% de bem-estar"
 *  (100 − score/27), coerente com "quanto menor, melhor" da tela de saúde mental. */
const GoalRingsCard = ({ phq9, lastExamAt, markerCount, altered, onMental, onUpload }: {
  phq9: number | null; lastExamAt: string | null; markerCount: number; altered: number;
  onMental: () => void; onUpload: () => void;
}) => {
  const rings: { pct: number | null; tone: string; label: string; value: string; on?: () => void }[] = [];
  // 1) Bem-estar (PHQ-9 invertido; null = nunca mediceu → convite)
  rings.push(phq9 == null
    ? { pct: null, tone: '#94a3b8', label: 'Bem-estar', value: 'meça em 2 min', on: onMental }
    // Spec 05/11: cores DISTINTAS por anel (maquete: bem-estar=índigo, exames=teal,
    // estáveis=cobre) — um tom só escondia qual meta é qual.
    : { pct: Math.max(0, Math.min(100, Math.round((1 - phq9 / 27) * 100))), tone: '#6366f1', label: 'Bem-estar', value: `PHQ-9 ${phq9}/27`, on: onMental });
  // 2) Exames em dia (janela de EXAMS_IN_DAY_WINDOW_DAYS — o mesmo critério do aviso do herói)
  const days = lastExamAt ? Math.floor((Date.now() - new Date(lastExamAt).getTime()) / 86400000) : null;
  rings.push(days == null
    ? { pct: null, tone: '#94a3b8', label: 'Exames em dia', value: 'envie o 1º', on: onUpload }
    : { pct: Math.max(0, Math.min(100, Math.round((1 - days / EXAMS_IN_DAY_WINDOW_DAYS) * 100))), tone: days > 150 ? '#d97706' : '#20b2aa', label: 'Exames em dia', value: days === 0 ? 'hoje' : `há ${days} dia${days === 1 ? '' : 's'}` });
  // 3) Marcadores estáveis (total − alterados; sem marcadores → convite)
  rings.push(markerCount > 0
    ? { pct: Math.max(0, Math.round(((markerCount - altered) / markerCount) * 100)), tone: '#d4a574', label: 'Estáveis', value: `${markerCount - altered}/${markerCount}` }
    : { pct: null, tone: '#94a3b8', label: 'Estáveis', value: 'sem exames', on: onUpload });

  return (
    <AppCard sx={{ p: { xs: 2, sm: 2.5 } }}>
      <Typography sx={{ fontFamily: '"Poppins",sans-serif', fontWeight: 800, fontSize: 16, mb: 1.5 }}>Suas metas</Typography>
      <Box sx={{ display: 'flex', justifyContent: 'space-around', gap: 1, flexWrap: 'wrap' }}>
        {rings.map((r) => {
          const size = 86; const rr = (size - 12) / 2; const c = 2 * Math.PI * rr;
          const filled = (r.pct ?? 0) / 100;
          return (
            <Box
              key={r.label}
              component={r.on ? 'button' : 'div'}
              onClick={r.on ?? undefined}
              sx={{
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.75,
                border: 'none', background: 'transparent', p: 0, cursor: r.on ? 'pointer' : 'default', font: 'inherit',
              }}
            >
              <Box sx={{ position: 'relative', width: size, height: size }}>
                <svg width={size} height={size} className="-rotate-90" aria-hidden="true" style={{ transform: 'rotate(-90deg)' }}>
                  <circle cx={size / 2} cy={size / 2} r={rr} fill="none" strokeWidth="8" stroke="rgba(148,163,184,.22)" />
                  {/* 0% não desenha: com strokeLinecap round, um arco de comprimento 0 vira um ponto que parece "1%". */}
                  {r.pct != null && filled > 0 && (
                    <circle cx={size / 2} cy={size / 2} r={rr} fill="none" strokeWidth="8" stroke={r.tone} strokeLinecap="round"
                      strokeDasharray={`${(c * filled).toFixed(1)} ${c.toFixed(1)}`} />
                  )}
                </svg>
                <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
                  <Typography sx={{ fontWeight: 800, fontSize: 18, fontVariantNumeric: 'tabular-nums' }}>
                    {r.pct == null ? '—' : `${r.pct}%`}
                  </Typography>
                </Box>
              </Box>
              <Box sx={{ textAlign: 'center' }}>
                <Typography sx={{ fontSize: 13, fontWeight: 800 }}>{r.label}</Typography>
                <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{r.value}</Typography>
              </Box>
            </Box>
          );
        })}
      </Box>
    </AppCard>
  );
};

/** PÍLULAS DE GRAVIDADE DO HERÓI (03/12/26): o VISUAL continua o chip de sempre (~29px); o BOTÃO em
 *  volta é que mede 44px de alvo de toque. Cada pílula tem a sua própria caixa (nada de faixa
 *  invisível por cima da vizinha — quando as duas quebram de linha no celular, as áreas não se cruzam). */
const PILL_BUTTON_SX = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  minHeight: 44, minWidth: 44, my: -0.25, p: 0, border: 0, bgcolor: 'transparent',
  cursor: 'pointer', fontFamily: 'inherit', color: 'inherit',
  '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 1, borderRadius: '999px' },
} as const;
const PILL_COLORS = {
  high: { dot: '#ef4444', dark: { bg: 'rgba(239, 68, 68, 0.16)', border: 'rgba(239, 68, 68, 0.4)', text: '#f87171' }, light: { bg: 'rgba(254, 242, 242, 0.95)', border: 'rgba(239, 68, 68, 0.35)', text: '#b91c1c' }, hover: '0 3px 8px rgba(239,68,68,0.18)' },
  mid: { dot: '#f59e0b', dark: { bg: 'rgba(245, 158, 11, 0.16)', border: 'rgba(245, 158, 11, 0.4)', text: '#fbbf24' }, light: { bg: 'rgba(254, 243, 199, 0.95)', border: 'rgba(245, 158, 11, 0.35)', text: '#b45309' }, hover: '0 3px 8px rgba(245,158,11,0.18)' },
} as const;
const pillChipSx = (kind: 'high' | 'mid') => {
  const c = PILL_COLORS[kind];
  return {
    display: 'inline-flex', alignItems: 'center', gap: 0.75,
    px: 1.25, py: 0.5, borderRadius: '999px',
    bgcolor: (th: { palette: { mode: string } }) => (th.palette.mode === 'dark' ? c.dark.bg : c.light.bg),
    border: (th: { palette: { mode: string } }) => `1px solid ${th.palette.mode === 'dark' ? c.dark.border : c.light.border}`,
    color: (th: { palette: { mode: string } }) => (th.palette.mode === 'dark' ? c.dark.text : c.light.text),
    fontSize: 13, fontWeight: 800, whiteSpace: 'nowrap' as const, lineHeight: 1.4,
    transition: 'transform 0.2s cubic-bezier(.16,1,.3,1), box-shadow 0.2s cubic-bezier(.16,1,.3,1)',
  };
};

/** HERO — score ring com gradiente cônico animado, countup, mesh gradient bg. */
/** Circunferência do ring do hero (r=42) — o arco do score é fração dela via dashoffset. */
const RING_CIRC = 2 * Math.PI * 42;
/**
 * O QUE PEDE ATENÇÃO (27/11/26): o herói dizia "Precisa de cuidados · 1 Leve" sem dizer o quê.
 * Até 3 linhas com nome, valor e unidade, a direção (seta + palavra, não só cor) e a faixa; o toque
 * abre o exame de onde o valor veio (a busca do exame começa no toque).
 */
const AttentionList = ({ items, onOpen }: { items: AttentionItem[]; onOpen: (examId: string) => void }) => (
  <Box component="section" aria-label="O que pede atenção" sx={{ mt: 1.75, position: 'relative', zIndex: 1 }}>
    <Typography component="h3" sx={{ fontSize: 13, fontWeight: 800, color: 'text.secondary', mb: 0.75 }}>O que pede atenção</Typography>
    <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '14px', overflow: 'hidden', bgcolor: 'background.paper' }}>
      {items.map((a, i) => {
        const dir = attentionDir(a);
        const strong = a.priority === 'importante';
        const tone = (th: any) => (strong ? SEM.bad : SEM.warn)[th.palette.mode as 'light' | 'dark'];
        const label = dir === 'up' ? 'Acima' : dir === 'down' ? 'Abaixo' : 'Fora';
        const value = a.valueText ?? (a.valueNumeric != null ? String(a.valueNumeric).replace('.', ',') : '—');
        const canOpen = !!a.examId;
        return (
          <Box
            key={`${a.name}-${i}`}
            component={canOpen ? 'button' : 'div'}
            type={canOpen ? 'button' : undefined}
            onPointerDown={canOpen ? () => prefetchExam(a.examId) : undefined}
            onClick={canOpen ? () => onOpen(a.examId as string) : undefined}
            aria-label={`${a.name}: ${value}${a.unit ? ` ${a.unit}` : ''}, ${label.toLowerCase()} da faixa. ${refRange(a)}.${canOpen ? ' Abrir o exame.' : ''}`}
            sx={{
              all: 'unset', boxSizing: 'border-box', width: '100%', display: 'flex', alignItems: 'center', gap: 1.25,
              minHeight: 56, px: 1.5, py: 1, cursor: canOpen ? 'pointer' : 'default',
              borderTop: i > 0 ? '1px solid' : 0, borderColor: 'divider',
              '&:active': canOpen ? { bgcolor: (th) => alpha(th.palette.primary.main, 0.08) } : undefined,
              '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
            }}
          >
            <Box aria-hidden sx={{ width: 32, height: 32, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', color: tone, bgcolor: (th) => alpha((strong ? SEM.bad : SEM.warn)[th.palette.mode as 'light' | 'dark'], 0.12) }}>
              {dir === 'up' ? <ArrowUpwardRoundedIcon sx={{ fontSize: 18 }} /> : dir === 'down' ? <ArrowDownwardRoundedIcon sx={{ fontSize: 18 }} /> : <ErrorOutlineRoundedIcon sx={{ fontSize: 18 }} />}
            </Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontSize: 15, fontWeight: 700, lineHeight: 1.25, color: 'text.primary', overflowWrap: 'anywhere' }}>{a.name}</Typography>
              <Typography sx={{ fontSize: 13, lineHeight: 1.35, color: 'text.secondary' }}>
                <Box component="span" sx={{ color: tone, fontWeight: 800 }}>{label} da faixa</Box> · {refRange(a)}
              </Typography>
            </Box>
            <Typography component="span" sx={{ flexShrink: 0, fontFamily: 'Poppins, sans-serif', fontWeight: 800, fontSize: 18, lineHeight: 1.1, color: 'text.primary', fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>
              {value}
              {a.unit && <Box component="span" sx={{ display: 'block', fontFamily: 'Inter, sans-serif', fontSize: 12, fontWeight: 600, color: 'text.secondary' }}>{a.unit}</Box>}
            </Typography>
            {canOpen && <ChevronRightIcon aria-hidden sx={{ fontSize: 20, color: 'text.disabled', flexShrink: 0 }} />}
          </Box>
        );
      })}
    </Box>
  </Box>
);

const HeroHealthCard = ({ loaded, score, exams, importante, moderada, lastExam, staleWarning, scoreGain = 0, audioSummary, onDetails, onFirstExam, onChat, onDemo, attention = [], onOpenExam, failed = 0, demo = false }: {
  loaded: boolean; score: number | null; exams: number; importante: number; moderada: number; lastExam: string | null; staleWarning: string; scoreGain?: number; audioSummary?: string; onDetails: () => void; onFirstExam: () => void; onChat?: () => void; onDemo?: () => void;
  attention?: AttentionItem[]; onOpenExam?: (examId: string) => void;
  /** Exames com falha de leitura: muda o aviso de "envie um exame recente" para "reenvie". */
  failed?: number;
  /** Modo "ver com dados de exemplo": não busca o rótulo/áreas do paciente real. */
  demo?: boolean;
}) => {
  const t = useTheme();
  // PLACAR HONESTO (frente SCORE, 03/12/26). A NOTA não muda; o RÓTULO ganha trava: vem do
  // servidor (scoreMood — sabe da urgência, que o front não conhece) e, até chegar, da mesma
  // função pura com as contagens que o Herói já tem (importante/moderada). Com valor urgente ou
  // importante em aberto, nunca aparece "Em ótima forma".
  const [pid] = useSelectedPatient();
  // Antes do load NÃO existe "vazio" (score null + 0 exames é o estado inicial do hook).
  const phase = heroPhase(loaded, score, exams);
  const noData = phase === 'empty';
  const serverScore = useServerHealthScore(demo ? null : pid, loaded && score != null && !noData);
  const mood: HealthScoreMood = serverScore.scoreMood ?? healthScoreMood(score, { importante, moderada, leve: 0, urgent: 0 });
  const st = { label: mood.label, tone: mood.tone === 'success' ? 'success' as const : mood.tone === 'warning' ? 'warning' as const : mood.tone === 'critical' ? 'error' as const : 'primary' as const };
  // Glow acompanha o rótulo travado em aviso/crítico (âmbar/vermelho) — o visual nunca
  // tranquiliza mais do que o texto.
  const glow = mood.locked && (mood.tone === 'warning' || mood.tone === 'critical')
    ? (mood.tone === 'warning' ? 'rgba(245,158,11,.12)' : 'rgba(239,68,68,.12)')
    : scoreGlowColor(score);
  const pillars = serverScore.pillars ?? [];
  // Aviso único, dispensável (1 linha): o rótulo do placar passou a considerar a importância de cada valor.
  const [noticeOpen, setNoticeOpen] = useState(() => {
    try { return localStorage.getItem('dxHeroScoreNotice:v1') !== '1'; } catch { return false; }
  });
  const dismissNotice = () => {
    setNoticeOpen(false);
    try { localStorage.setItem('dxHeroScoreNotice:v1', '1'); } catch { /* ignore */ }
  };
  const last = lastExam ? new Date(lastExam).toLocaleDateString('pt-BR') : null;
  // Idade do último exame ao lado da data (regra do design system: nenhum dado de saúde sem
  // dizer de quando é).
  const rec = homeExamRecency(lastExam);
  // Aviso do herói: o do servidor (marcadores fora do score) ou, na falta dele, exames fora da
  // janela de "em dia" (utils/homeRecency).
  const heroNotice = staleWarning || (rec.due && rec.relative ? examDueNote(rec.relative, failed > 0) : '');
  const totalAtt = importante + moderada;
  const title = noData ? 'Começa com seu primeiro exame' : score == null ? 'Score indisponível' : st.label;
  const animatedScore = useCountUp(score); // 0 → score em ~800ms easeOutExpo (mesma curva do anel)
  const dashLen = ((score ?? 0) / 100) * RING_CIRC;
  const isDark = t.palette.mode === 'dark';
  const reduced = usePrefersReducedMotion();
  // Badge de ganho some sozinho (8s) — nunca vira ruído permanente.
  const [showGain, setShowGain] = useState(true);
  useEffect(() => {
    if (scoreGain > 0) { const tm = setTimeout(() => setShowGain(false), 8000); return () => clearTimeout(tm); }
    setShowGain(true);
  }, [scoreGain]);
  // Fix #15 — resumo em áudio vira PLAY COMPACTO dentro do hero (o card inteiro abria a
  // tela antes do score: áudio é apoio, não protagonista). Pulso só enquanto NARRA
  // (= play, único estado além de live/processing com animação infinita permitida).
  const [audioPlaying, setAudioPlaying] = useState(false);
  useEffect(() => () => { void stopSpeakText(); }, []);
  const toggleAudio = () => {
    if (audioPlaying) {
      void stopSpeakText();
      setAudioPlaying(false);
      return;
    }
    if (!audioSummary) return;
    setAudioPlaying(true);
    void speakText(audioSummary, {
      onDone: () => setAudioPlaying(false),
      onFail: () => setAudioPlaying(false),
    });
  };
  return (
    <AppCard kind="tinted" tone={st.tone} tone2="secondary" glow sx={{
      p: { xs: 2, sm: 2.25, md: 3 }, position: 'relative', overflow: 'hidden',
      borderRadius: RADIUS.hero,
      // Mesh gradient bg — sutil, só dá profundidade
      background: isDark
        ? `radial-gradient(ellipse at 20% 30%, rgba(32,178,170,.12), transparent 60%), radial-gradient(ellipse at 80% 70%, rgba(212,165,116,.06), transparent 50%), ${t.palette.background.paper}`
        : `radial-gradient(ellipse at 20% 30%, rgba(32,178,170,.08), transparent 60%), radial-gradient(ellipse at 80% 70%, rgba(212,165,116,.04), transparent 50%), #ffffff`,
      boxShadow: `0 2px 8px rgba(0,0,0,.04), 0 8px 32px ${glow}`,
      transition: 'box-shadow .6s ease',
    }}>
      {/* Barra superior de status: Data do exame à esquerda + Play de áudio à direita.
          UMA linha só, em qualquer largura: no celular a data perde o prefixo e o botão vira "Ouvir"
          (abaixo de 380px, só o ícone de 44px), para a DATA caber inteira. Reticências são o último
          recurso — o botão nunca cai para a linha de baixo. */}
      <Stack direction="row" alignItems="center" justifyContent="space-between" data-hero-status sx={{ width: '100%', mb: { xs: 1.5, sm: 1.75 }, position: 'relative', zIndex: 2, flexWrap: 'nowrap', gap: 1 }}>
        {/* Data + IDADE do último exame, em caixa normal (caixa alta miúda custa a ler aos 40+). */}
        <Box
          component="span"
          sx={{
            display: 'inline-flex',
            alignItems: 'center',
            minWidth: 0,
            flex: '0 1 auto',
            gap: 0.75,
            px: 1.25,
            py: 0.5,
            borderRadius: RADIUS.sm,
            bgcolor: (th) => alpha(th.palette.primary.main, th.palette.mode === 'dark' ? 0.16 : 0.08),
            border: (th) => `1px solid ${alpha(th.palette.primary.main, th.palette.mode === 'dark' ? 0.35 : 0.22)}`,
            fontSize: 13,
            fontWeight: 700,
            lineHeight: 1.3,
            '@media (max-width:339.95px)': { fontSize: 12, px: 1, gap: 0.5 },
            color: (th) => (th.palette.mode === 'dark' ? '#2dd4bf' : '#0f766e'),
          }}
        >
          {last && !noData ? (
            <>
              <ScienceIcon sx={{ fontSize: 15, flexShrink: 0 }} />
              <Box component="span" aria-label={`Último exame: ${last}${rec.relative ? `, ${rec.relative}` : ''}`} sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>Último exame: </Box>
                {last}{rec.relative ? ` · ${rec.relative}` : ''}
              </Box>
            </>
          ) : (
            <>Sua saúde hoje</>
          )}
        </Box>

        {/* Play compacto do resumo em áudio DENTRO do hero (pílula elegante mode-aware com IA) */}
        {audioSummary && (
          <Tooltip title={audioPlaying ? 'Pausar resumo em áudio' : 'Ouvir resumo em áudio com IA'} arrow placement="left">
            <Box
              component="button"
              type="button"
              onClick={toggleAudio}
              aria-label={audioPlaying ? 'Pausar resumo em áudio do Dr. Exame' : 'Ouvir resumo em áudio com IA'}
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                flexShrink: 0,
                ml: 'auto',
                gap: 0.75,
                minHeight: 44,
                px: { xs: 1.5, sm: 2 },
                py: 1,
                '@media (max-width:379.95px)': { width: 44, px: 0, justifyContent: 'center', '& [data-audio-label]': { display: 'none' } },
                borderRadius: '999px',
                border: '1px solid',
                borderColor: (th) => alpha(th.palette.primary.main, audioPlaying ? 0.6 : th.palette.mode === 'dark' ? 0.35 : 0.3),
                cursor: 'pointer',
                fontFamily: 'inherit',
                fontSize: 13,
                fontWeight: 800,
                whiteSpace: 'nowrap',
                // TONAL, sem gradiente: o único botão com cara de primário da Home é o CTA do herói.
                background: (th) => alpha(th.palette.primary.main, audioPlaying ? 0.28 : th.palette.mode === 'dark' ? 0.16 : 0.10),
                color: (th) => tealText(th.palette.mode),
                transition: 'background-color .2s ease, border-color .2s ease',
                '&:hover': { transform: 'scale(1.04)' },
                '&:active': { transform: 'scale(.97)' },
                ...(audioPlaying && !reduced ? {
                  animation: 'dxAudioPulse 2s ease-in-out infinite',
                  '@keyframes dxAudioPulse': {
                    '0%, 100%': { transform: 'scale(1)' },
                    '50%': { transform: 'scale(1.05)' },
                  },
                } : {}),
                '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
              }}
            >
              {audioPlaying ? (
                <>
                  <PauseIcon sx={{ fontSize: 16 }} />
                  <span data-audio-label>Pausar</span>
                </>
              ) : (
                <>
                  <GraphicEqRoundedIcon sx={{ fontSize: 18 }} />
                  <span data-audio-label>Ouvir<Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}> resumo IA</Box></span>
                </>
              )}
            </Box>
          </Tooltip>
        )}
      </Stack>

      <Stack direction="row" spacing={{ xs: 1.5, sm: 2.25 }} alignItems="center" sx={{ width: '100%', minWidth: 0, position: 'relative', zIndex: 1 }}>
        {/* Score Ring — gradiente cônico animado */}
        <Box sx={{
          position: 'relative', display: 'grid', placeItems: 'center',
          // Medido em `em` (27/11/26): com a fonte do Android ampliada o número e o "de 100" crescem e
          // invadiam o anel de 80 px. Em `em` o anel cresce junto (80/96 px na fonte normal).
          fontSize: 12, width: { xs: '6.667em', sm: '8em' }, height: { xs: '6.667em', sm: '8em' }, flexShrink: 0,
          // Glow estático atrás do ring (dieta de movimento: infinite só em live/processing/play)
          '&::before': {
            content: '""', position: 'absolute', inset: -4,
            borderRadius: '50%',
            background: glow,
            filter: 'blur(12px)',
            opacity: 0.7,
          },
          // W2 — pulso dourado quando o score subiu (4 batidas e descansa).
          ...(scoreGain > 0 && showGain ? {
            animation: 'dxGoldPulse .85s ease-in-out 4',
            '@keyframes dxGoldPulse': {
              '0%, 100%': { boxShadow: '0 0 0 0 rgba(212,165,116,0)' },
              '50%': { boxShadow: '0 0 0 10px rgba(212,165,116,.38)' },
            },
          } : {}),
          '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
        }}>
          <Box component="svg" aria-hidden="true" viewBox="0 0 100 100" sx={{ width: '100%', height: '100%', transform: 'rotate(-90deg)', position: 'relative', zIndex: 1 }}>
            <defs>
              <linearGradient id="scoreGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#20b2aa" />
                <stop offset="50%" stopColor="#059669" />
                <stop offset="100%" stopColor="#20b2aa" />
              </linearGradient>
            </defs>
            {/* Track — mais sutil */}
            <circle cx="50" cy="50" r="42" fill="none"
              stroke={alpha(t.palette.text.primary, isDark ? 0.08 : 0.06)}
              strokeWidth="8" />
            {/* Progress — anel preenche de VAZIO até o arco do score via stroke-dashoffset
                (transition pura CSS; mesma curva/duração do count-up: 800ms easeOutExpo). */}
            <circle cx="50" cy="50" r="42" fill="none"
              stroke="url(#scoreGrad)" strokeWidth="8" strokeLinecap="round"
              strokeDasharray={RING_CIRC}
              strokeDashoffset={RING_CIRC - dashLen}
              filter={score && score >= 60 ? 'drop-shadow(0 0 4px rgba(32,178,170,.4))' : undefined}
              style={reduced ? undefined : { transition: 'stroke-dashoffset .8s cubic-bezier(.16,1,.3,1)' }}
            />
          </Box>
          <Box sx={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', px: 0.5, minWidth: 0, pointerEvents: 'none', zIndex: 2 }}>
            {loaded ? (
              <Typography noWrap sx={{
                fontFamily: 'Poppins, sans-serif', fontWeight: 800,
                fontSize: { xs: 'clamp(1.375rem, 7vw, 1.75rem)', sm: 26 },
                lineHeight: 1, color: 'text.primary', fontVariantNumeric: 'tabular-nums',
              }}>{animatedScore == null ? '—' : Math.round(animatedScore)}</Typography>
            ) : <Shimmer w={40} h={26} r={8} />}
            <Typography noWrap sx={{ fontSize: 12, color: 'text.secondary', mt: 0.15 }}>de 100</Typography>
          </Box>
        </Box>

        <Box sx={{ flex: 1, minWidth: 0 }}>
          {phase === 'loading' ? <Shimmer w="70%" h={22} r={8} /> : (<Typography sx={{
            fontFamily: 'Poppins, sans-serif', fontWeight: 800, fontSize: { xs: 'clamp(1.15rem, 5.5vw, 1.375rem)', sm: 22 }, lineHeight: 1.15, color: 'text.primary', textWrap: 'balance',
            // STATUS ENTRA DEPOIS do count-up: fade + translateY(4px→0), 200ms com delay
            // 850ms (stagger sutil). GPU-friendly (só opacity/transform). Fora dos estados
            // sem score (noData/indisponível não têm count-up — aparecem direto).
            ...(score != null && !noData && !reduced ? {
              animation: 'dxStatusIn .2s cubic-bezier(.16,1,.3,1) .85s both',
              '@keyframes dxStatusIn': { from: { opacity: 0, transform: 'translateY(4px)' } },
            } : {}),
          }}>{title}</Typography>)}

          {/* W2 — comemora o progresso (só quando SUBIU; nunca pune queda). */}
          {scoreGain > 0 && showGain && (
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, mt: 0.75, px: 1.25, py: 0.4, borderRadius: RADIUS.sm, bgcolor: 'rgba(212,165,116,.14)', border: '1px solid rgba(212,165,116,.35)', fontSize: 12.5, fontWeight: 800, color: (th) => copperText(th.palette.mode) }}>
              <BoltIcon sx={{ fontSize: 14 }} /> +{scoreGain} pontos desde sua última visita
            </Box>
          )}

          {/* Pílulas de severidade clínica (Pills ergonômicas que nunca quebram palavras). Alvo de
              toque ≥ 44px no BOTÃO; o chip por dentro continua com o visual de sempre (03/12/26). */}
          <Stack direction="row" spacing={1} sx={{ mt: 0.75, flexWrap: 'wrap', gap: 0.75, alignItems: 'center' }}>
            {totalAtt > 0 ? (
              <>
                {importante > 0 && (
                  <Box
                    component="button"
                    type="button"
                    onClick={onDetails}
                    title="Ver marcadores que requerem atenção"
                    aria-label={`${importante} ${SEVERITY.high}. Ver marcadores que requerem atenção`}
                    data-hero-pill="high"
                    sx={{
                      ...PILL_BUTTON_SX,
                      '&:hover .dx-pill': { transform: 'translateY(-1px)', boxShadow: PILL_COLORS.high.hover },
                      '&:active .dx-pill': { transform: 'scale(0.97)' },
                    }}
                  >
                    <Box component="span" className="dx-pill" sx={pillChipSx('high')}>
                      <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: PILL_COLORS.high.dot, boxShadow: '0 0 6px rgba(239,68,68,0.6)' }} />
                      <span>{importante} {SEVERITY.high}</span>
                    </Box>
                  </Box>
                )}

                {moderada > 0 && (
                  <Box
                    component="button"
                    type="button"
                    onClick={onDetails}
                    title="Ver marcadores com alterações leves"
                    aria-label={`${moderada} ${SEVERITY.mid}. Ver marcadores com alterações leves`}
                    data-hero-pill="mid"
                    sx={{
                      ...PILL_BUTTON_SX,
                      '&:hover .dx-pill': { transform: 'translateY(-1px)', boxShadow: PILL_COLORS.mid.hover },
                      '&:active .dx-pill': { transform: 'scale(0.97)' },
                    }}
                  >
                    <Box component="span" className="dx-pill" sx={pillChipSx('mid')}>
                      <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: PILL_COLORS.mid.dot, boxShadow: '0 0 6px rgba(245,158,11,0.6)' }} />
                      <span>{moderada} {SEVERITY.mid}</span>
                    </Box>
                  </Box>
                )}
              </>
            ) : noData ? (
              <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>
                {goalSubtitle(getGoals()) ?? 'Envie um exame pra começarmos a construir sua visão de saúde.'}
              </Typography>
            // FALSA CALMA (27/11/26, vista no Android): o placar vem do cache do aparelho na hora, mas
            // a contagem de atenção só chega com o servidor — antes disso, "placar + zero alertas" dizia
            // "Todos marcadores normais" para quem tinha valores acima da faixa. Só afirma depois de carregar
            // e nunca com o rótulo travado (valor urgente em aberto sem flag de importância).
            ) : score != null && loaded && !mood.locked ? (
              <Box
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.75,
                  px: 1.25,
                  py: 0.45,
                  borderRadius: '999px',
                  bgcolor: (th) => (th.palette.mode === 'dark' ? 'rgba(34, 197, 94, 0.14)' : 'rgba(240, 253, 244, 0.95)'),
                  border: (th) => `1px solid ${th.palette.mode === 'dark' ? 'rgba(34, 197, 94, 0.35)' : 'rgba(34, 197, 94, 0.3)'}`,
                  color: (th) => (th.palette.mode === 'dark' ? '#4ade80' : '#15803d'),
                  fontSize: 12,
                  fontWeight: 800,
                  whiteSpace: 'nowrap',
                }}
              >
                <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: '#22c55e', boxShadow: '0 0 6px rgba(34,197,94,0.6)' }} />
                <span>Todos marcadores normais</span>
              </Box>
            ) : null}
          </Stack>
        </Box>
      </Stack>

      {/* PLACAR HONESTO: as 4 áreas (Exames · Coração · Corpo · Rotina) logo abaixo do anel, cada
          uma com dado recente e a data dele; sem dado = "Sem dados" (nunca penaliza). Aviso único
          dispensável sobre o rótulo novo — só quando as áreas chegaram (feature ativa). */}
      {!noData && pillars.length > 0 && <HeroPillars pillars={pillars} />}
      {!noData && !demo && pillars.length > 0 && noticeOpen && (
        <Box role="note" data-hero-score-notice sx={{ mt: 1, display: 'flex', alignItems: 'center', gap: 0.5, position: 'relative', zIndex: 1, minWidth: 0 }}>
          <Typography sx={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 1.45, color: 'text.secondary', overflowWrap: 'anywhere' }}>
            O rótulo do placar agora considera a importância de cada valor.
          </Typography>
          <IconButton aria-label="Dispensar aviso sobre o rótulo do placar" onClick={dismissNotice} sx={{ flexShrink: 0, width: 44, height: 44, mt: -0.75, mb: -0.75, color: 'text.disabled' }}>
            <CloseIcon sx={{ fontSize: 18 }} />
          </IconButton>
        </Box>
      )}

      {!noData && attention.length > 0 && onOpenExam && <AttentionList items={attention} onOpen={onOpenExam} />}

      {/* Faixa contextual isolada (Honestidade Clínica): dados antigos avisam com calma sem quebrar o layout */}
      {heroNotice && !noData && (
        <Box
          sx={{
            mt: 1.75,
            p: 1.25,
            borderRadius: '14px',
            bgcolor: (th) => (th.palette.mode === 'dark' ? 'rgba(245, 158, 11, 0.12)' : 'rgba(254, 243, 199, 0.65)'),
            border: (th) => `1px solid ${th.palette.mode === 'dark' ? 'rgba(245, 158, 11, 0.28)' : 'rgba(245, 158, 11, 0.25)'}`,
            display: 'flex',
            alignItems: 'flex-start',
            gap: 1,
            position: 'relative',
            zIndex: 1,
          }}
        >
          <HourglassTopIcon sx={{ fontSize: 16, color: (th) => (th.palette.mode === 'dark' ? '#fbbf24' : '#d97706'), flexShrink: 0, mt: 0.15 }} />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 13, lineHeight: 1.5, fontWeight: 600, color: (th) => (th.palette.mode === 'dark' ? '#fde68a' : '#78350f') }}>
              {heroNotice}
            </Typography>
            <Box
              component="button"
              type="button"
              onClick={onFirstExam}
              sx={{
                py: 1.75, px: 0, mt: 0.25, border: 'none', background: 'transparent', cursor: 'pointer',
                fontFamily: 'inherit', fontSize: 13, fontWeight: 800,
                color: (th) => (th.palette.mode === 'dark' ? '#2dd4bf' : '#0f766e'),
                textDecoration: 'underline', display: 'inline-flex', alignItems: 'center', gap: 0.5,
                '&:hover': { opacity: 0.8 },
              }}
            >
              Envie um exame recente para atualizar →
            </Box>
          </Box>
        </Box>
      )}

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} sx={{ mt: 2.25, width: '100%', position: 'relative', zIndex: 1 }}>
        {phase === 'loading' ? (
          <Shimmer h={44} r={12} />
        ) : noData ? (
          <>
            <GradientButton onClick={onFirstExam} endIcon={<ArrowForwardIcon />} sx={{ width: { xs: '100%', sm: 'auto' }, alignSelf: 'stretch' }}>
              Enviar primeiro exame
            </GradientButton>
            {/* Ação secundária (design system: 1 primária por tela) — "vendo o app sente vontade". */}
            {onDemo && (
              <Button variant="text" onClick={onDemo} startIcon={<VisibilityIcon sx={{ fontSize: 18 }} />} sx={{ width: { xs: '100%', sm: 'auto' }, alignSelf: 'stretch', borderRadius: RADIUS.button, textTransform: 'none', fontWeight: 700, color: (th) => tealText(th.palette.mode) }}>
                Ver com dados de exemplo
              </Button>
            )}
          </>
        ) : (
          <>
            {/* Largura natural a partir de sm: no desktop o "flex: 1" esticava o CTA a 703px. */}
            <GradientButton onClick={onDetails} endIcon={<ArrowForwardIcon />} sx={{ flex: { xs: 'none', sm: '0 0 auto' }, width: { xs: '100%', sm: 'auto' }, alignSelf: 'stretch' }}>
              Ver análise completa
            </GradientButton>
            {onChat && (
              <SecondaryButton
                onClick={onChat}
                startIcon={<Sparkle size={17} weight="fill" />}
                sx={{ flex: { xs: 'none', sm: '0 0 auto' }, width: { xs: '100%', sm: 'auto' }, alignSelf: 'stretch' }}
              >
                Tirar dúvida com IA
              </SecondaryButton>
            )}
          </>
        )}
      </Stack>
    </AppCard>
  );
};

/** Mini arc gauge SVG — semicírculo progressivo de 180°. */
const MiniArc = ({ percent, color, size = 32 }: { percent: number; color: string; size?: number }) => {
  const r = 12; const circ = Math.PI * r; const dash = (percent / 100) * circ;
  return (
    <Box component="svg" viewBox="0 0 30 18" sx={{ width: size, height: size * 0.6, mt: 0.5, display: 'block' }}>
      <path d="M3,15 A12,12 0 0,1 27,15" fill="none" stroke="rgba(0,0,0,.06)" strokeWidth="3" strokeLinecap="round" />
      <path d="M3,15 A12,12 0 0,1 27,15" fill="none" stroke={color} strokeWidth="3" strokeLinecap="round"
        strokeDasharray={`${dash} ${circ}`} style={{ transition: 'stroke-dasharray .8s ease' }} />
    </Box>
  );
};

/** Tile de indicador — SOFT BADGE MODERNO (SaaS / Hospital management). */
const IndicatorTile = ({ icon, label, value, sub, tone, onClick, idx = 0, badgeBg, badgeColor, arcPercent, arcColor, spark, progressBar }: {
  icon: ReactNode; label: string; value: string; sub?: string;
  tone: 'error' | 'primary' | 'secondary' | 'success' | 'warning' | 'info' | 'premium';
  onClick: () => void; idx?: number;
  badgeBg?: string; badgeColor?: string;
  arcPercent?: number; arcColor?: string;
  spark?: number[];
  progressBar?: { percent: number; color: string };
}) => {
  const theme = useTheme();
  const reduced = usePrefersReducedMotion();
  const bg = badgeBg ?? alpha((theme.palette as any)[tone]?.main ?? '#20b2aa', 0.12);
  const color = badgeColor ?? `${tone}.main`;

  return (
    <AppCard kind="interactive" onClick={onClick} sx={{
      p: { xs: 1.75, sm: 2 }, height: '100%',
      display: 'flex', flexDirection: 'column', justifyContent: 'flex-start', gap: 1,
      // Borda em repouso (regra de profundidade do DS): o realce fica para o hover.
      transition: 'transform .25s cubic-bezier(.16,1,.3,1), border-color .2s ease',
      '&:hover': { transform: 'translateY(-2px)', borderColor: (th) => alpha(th.palette.primary.main, 0.55) },
      '&:active': { transform: 'scale(.98)' },
      // Hover no CARD inteiro escala o ícone.
      '&:hover .dx-tile-icon': { transform: 'scale(1.06)' },
      animation: reduced ? 'none' : `dxTileSpring .45s cubic-bezier(.16,1,.3,1) ${idx * 0.08}s both`,
      '@keyframes dxTileSpring': {
        from: { opacity: 0, transform: 'translateY(14px) scale(.96)' },
        to: { opacity: 1, transform: 'translateY(0) scale(1)' },
      },
    }}>
      {/* Rótulo e ícone na mesma linha, valor na largura inteira: com o ícone ao lado, o valor
          tinha ~87px no celular e "Sem dados" saía como "Sem d…" (crítica da Home, 25/11). */}
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
        <Typography sx={{ fontSize: 13, lineHeight: 1.25, color: 'text.secondary', fontWeight: 700, textWrap: 'balance' }}>
          {label}
        </Typography>
        <Box className="dx-tile-icon" sx={{
          width: 38, height: 38,
          borderRadius: '12px', display: 'grid', placeItems: 'center', flexShrink: 0,
          bgcolor: bg, color: color,
          transition: 'transform .2s ease',
        }}>
          {icon}
        </Box>
      </Stack>
      <Box sx={{ minWidth: 0 }}>
        <Typography noWrap sx={{ fontFamily: 'Poppins, sans-serif', fontWeight: 800, fontSize: { xs: 'clamp(1.125rem, 5vw, 1.375rem)', sm: 22 }, color: 'text.primary', lineHeight: 1.2, mt: 0.25, fontVariantNumeric: 'tabular-nums' }}>
          {value}
        </Typography>
        {progressBar ? (
          <Box sx={{
            width: '100%', height: 4, borderRadius: 2, mt: 0.75, mb: 0.25, overflow: 'hidden',
            bgcolor: (th) => th.palette.mode === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.06)'
          }}>
            <Box sx={{
              width: `${Math.max(4, Math.min(100, progressBar.percent))}%`,
              height: '100%',
              borderRadius: 2,
              bgcolor: progressBar.color,
              transition: 'width .8s ease',
            }} />
          </Box>
        ) : (arcPercent != null && arcColor && <MiniArc percent={arcPercent} color={arcColor} />)}
        {sub && (
          <Typography sx={{ fontSize: 13, lineHeight: 1.35, color: 'text.secondary', fontWeight: 600, mt: 0.5 }}>
            {sub}
          </Typography>
        )}
        {/* CONTRATO item 3: sparkline com série REAL (exames/mês). height fixa 22px,
            width 100% — o path escala pelos valores; aria-hidden (o número já diz). */}
        {spark && spark.length >= 2 && (
          <Box component="svg" viewBox={`0 0 ${Math.max(spark.length - 1, 2)} 10`} preserveAspectRatio="none"
            aria-hidden="true" sx={{ display: 'block', width: '100%', height: 22, mt: 0.75, opacity: 0.9 }}>
            <Box component="polyline"
              fill="none" stroke="#20b2aa" strokeWidth="0.6" strokeLinecap="round" strokeLinejoin="round"
              points={(() => {
                const min = Math.min(...spark); const max = Math.max(...spark); const span = max - min || 1;
                return spark.map((v, i) => `${i},${(9 - ((v - min) / span) * 8).toFixed(2)}`).join(' ');
              })()}
            />
          </Box>
        )}
      </Box>
    </AppCard>
  );
};

/** Panorama de Marcadores — ReUI Intelligent Donut Ring + Stacked Bar + Interactive Breakdown.
 *  `buckets` vem da régua do herói (utils/markerBuckets) sempre que há resumo de saúde; o
 *  histórico bruto é só o fallback, e o subtítulo diz qual dos dois está na tela. */
const MarkerDistributionCard = ({ buckets, totalMarkers, onOpen, loaded = true, scope }: { buckets: { bons: number; alerta: number; alterados: number }; totalMarkers: number; onOpen: (dest: 'exams' | 'tendencias') => void; loaded?: boolean; /** De onde vêm os números: 'current' = estado atual (régua do herói), 'history' = histórico bruto. Sem valor = modo exemplo. */ scope?: 'current' | 'history' }) => {
  const t = useTheme();
  const isDark = t.palette.mode === 'dark';
  const total = (buckets.bons + buckets.alerta + buckets.alterados) || totalMarkers;
  const bonsPct = total > 0 ? Math.round((buckets.bons / total) * 100) : 0;
  const alertaPct = total > 0 ? Math.round((buckets.alerta / total) * 100) : 0;
  const alteradosPct = total > 0 ? Math.max(0, 100 - bonsPct - alertaPct) : 0;

  // Geometria do Donut Ring SVG (r=34, circunferência ≈ 213.6)
  const r = 34;
  const circ = 2 * Math.PI * r;
  const bonsLen = total > 0 ? (buckets.bons / total) * circ : 0;
  const alertaLen = total > 0 ? (buckets.alerta / total) * circ : 0;
  const alteradosLen = total > 0 ? (buckets.alterados / total) * circ : 0;

  /** F4 — linha do panorama = atalho (padrão app grande): Normal → exames;
   *  fora-da-faixa → análise (/tendencias). Teclado + hover + hint "ver". */
  const row = (label: string, count: number, pct: number, color: any, bar: string, dest: 'exams' | 'tendencias', last = false) => (
    <Box
      component="button"
      type="button"
      onClick={() => onOpen(dest)}
      aria-label={`${label}: ${count} de ${total} (${pct}%) — ver`}
      sx={{
        // Lista dentro de card usa divisória, não caixa (regra de composição do DS): antes cada
        // linha era um cartão com borda dentro do cartão.
        display: 'block', width: '100%', textAlign: 'left', border: 0,
        bgcolor: 'transparent',
        fontFamily: 'inherit', cursor: 'pointer',
        minHeight: 52,
        borderRadius: RADIUS.sm, px: 1, py: 1, m: 0,
        transition: 'background-color .18s ease',
        '&:hover': { bgcolor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(13,148,136,0.04)' },
        '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
        ...(last ? {} : { borderBottom: '1px solid', borderColor: 'divider' }),
      }}
    >
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.6 }}>
        <Stack direction="row" spacing={1} alignItems="center">
          <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: bar, flexShrink: 0, boxShadow: `0 0 0 3px ${bar}22` }} />
          <Typography sx={{ fontSize: 14, fontWeight: 700, color: 'text.primary' }}>
            {label}{' '}
            <Box component="span" sx={{ color: 'text.secondary', fontSize: 13, fontWeight: 600, ml: 0.25 }}>
              ver →
            </Box>
          </Typography>
        </Stack>
        <Stack direction="row" spacing={0.75} alignItems="center">
          <Typography sx={{ fontSize: 12.5, fontWeight: 800, color, fontVariantNumeric: 'tabular-nums' }}>
            {count}/{total}
          </Typography>
          <Box
            component="span"
            sx={{
              px: 0.8, py: 0.15, borderRadius: '6px', fontSize: 12, fontWeight: 800,
              bgcolor: `${bar}18`, color, fontVariantNumeric: 'tabular-nums',
            }}
          >
            {pct}%
          </Box>
        </Stack>
      </Stack>
      <LinearProgress
        variant="determinate"
        value={pct}
        sx={{
          height: 6,
          borderRadius: 3,
          bgcolor: isDark ? 'rgba(255,255,255,0.08)' : '#e2e8f0',
          '& .MuiLinearProgress-bar': { bgcolor: bar, borderRadius: 3 },
        }}
      />
    </Box>
  );

  return (
    <AppCard sx={{ p: { xs: 2, sm: 2.5 } }}>
      <Stack direction="row" spacing={1.5} alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0, flex: 1 }}>
          <Box sx={{ width: 38, height: 38, borderRadius: RADIUS.tile, display: 'grid', placeItems: 'center', bgcolor: 'rgba(13, 148, 136, 0.12)', color: 'primary.dark', flexShrink: 0 }}>
            <ShowChartIcon sx={{ fontSize: 20 }} />
          </Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography component="h2" sx={{ fontFamily: 'Poppins, sans-serif', fontWeight: 800, fontSize: 16, lineHeight: 1.2 }}>
              Seus Marcadores
            </Typography>
            <Typography sx={{ fontSize: 13, color: 'text.secondary', lineHeight: 1.35 }}>
              {!loaded ? 'Carregando seus marcadores…'
                : total > 0
                ? scope === 'current' ? `Seus ${total} marcadores mais recentes`
                  : scope === 'history' ? `${total} resultados no seu histórico`
                  : `Distribuição de ${total} marcadores analisados`
                : 'Nenhum exame analisado ainda'}
            </Typography>
          </Box>
        </Stack>
        {/* O selo "N total" repete o subtítulo quando os números são do estado atual — e na coluna
            lateral do desktop ele apertava o título até quebrar em duas linhas. */}
        {loaded && total > 0 && scope !== 'current' && (
          <Chip
            size="small"
            label={`${total} total`}
            sx={{
              height: 22,
              fontSize: 12,
              fontWeight: 800,
              fontVariantNumeric: 'tabular-nums',
              bgcolor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(13,148,136,0.1)',
              color: isDark ? '#5eead4' : '#0f766e',
            }}
          />
        )}
      </Stack>

      {/* GRÁFICO INTELIGENTE ReUI: Donut Ring Multi-Segmento + Barra Empilhada Proporcional */}
      {loaded && total > 0 && (
        <Box
          sx={{
            mb: 2,
            p: 1.5,
            borderRadius: RADIUS.md,
            bgcolor: 'transparent',
            border: '1px solid',
            borderColor: 'divider',
            display: 'flex',
            alignItems: 'center',
            gap: 2,
          }}
        >
          {/* SVG Donut Chart */}
          <Box sx={{ position: 'relative', width: 84, height: 84, flexShrink: 0 }}>
            <Box component="svg" viewBox="0 0 84 84" sx={{ width: 84, height: 84, transform: 'rotate(-90deg)' }}>
              <circle
                cx="42"
                cy="42"
                r={r}
                fill="none"
                stroke={isDark ? 'rgba(255,255,255,0.08)' : '#e2e8f0'}
                strokeWidth="8.5"
              />
              {bonsLen > 0 && (
                <circle
                  cx="42"
                  cy="42"
                  r={r}
                  fill="none"
                  stroke="#10b981"
                  strokeWidth="8.5"
                  strokeDasharray={`${bonsLen} ${circ}`}
                  strokeDashoffset={0}
                  strokeLinecap="butt"
                  style={{ transition: 'stroke-dasharray .8s ease' }}
                />
              )}
              {alertaLen > 0 && (
                <circle
                  cx="42"
                  cy="42"
                  r={r}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth="8.5"
                  strokeDasharray={`${alertaLen} ${circ}`}
                  strokeDashoffset={-bonsLen}
                  strokeLinecap="butt"
                  style={{ transition: 'stroke-dasharray .8s ease' }}
                />
              )}
              {alteradosLen > 0 && (
                <circle
                  cx="42"
                  cy="42"
                  r={r}
                  fill="none"
                  stroke="#ef4444"
                  strokeWidth="8.5"
                  strokeDasharray={`${alteradosLen} ${circ}`}
                  strokeDashoffset={-(bonsLen + alertaLen)}
                  strokeLinecap="butt"
                  style={{ transition: 'stroke-dasharray .8s ease' }}
                />
              )}
            </Box>
            <Box
              sx={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                textAlign: 'center',
              }}
            >
              <Typography sx={{ fontFamily: 'Poppins, sans-serif', fontWeight: 800, fontSize: 18, lineHeight: 1, color: SEM.ok[isDark ? 'dark' : 'light'], fontVariantNumeric: 'tabular-nums' }}>
                {bonsPct}%
              </Typography>
              <Typography sx={{ fontSize: 12.5, fontWeight: 700, color: 'text.secondary', lineHeight: 1.2, mt: 0.25 }}>
                na faixa
              </Typography>
            </Box>
          </Box>

          {/* Resumo + Barra Proporcional Empilhada */}
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 14, fontWeight: 800, color: 'text.primary', lineHeight: 1.25 }}>
              {buckets.bons} de {total} normais
            </Typography>
            <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.25, mb: 1.25, lineHeight: 1.35 }}>
              {buckets.alterados + buckets.alerta > 0
                ? `${buckets.alterados + buckets.alerta} fora da faixa`
                : 'Todos dentro da faixa'}
            </Typography>

            {/* Barra multi-segmento estilo ReUI Analytics */}
            <Box
              sx={{
                height: 10,
                width: '100%',
                borderRadius: '999px',
                overflow: 'hidden',
                display: 'flex',
                 gap: '2px',
                bgcolor: isDark ? 'rgba(255,255,255,0.06)' : '#e2e8f0',
              }}
            >
              {buckets.bons > 0 && (
                <Box sx={{ width: `${Math.max(4, bonsPct)}%`, bgcolor: '#10b981', transition: 'width .6s ease' }} title={`Normal: ${bonsPct}%`} />
              )}
              {buckets.alerta > 0 && (
                <Box sx={{ width: `${Math.max(4, alertaPct)}%`, bgcolor: '#f59e0b', transition: 'width .6s ease' }} title={`Leve: ${alertaPct}%`} />
              )}
              {buckets.alterados > 0 && (
                <Box sx={{ width: `${Math.max(4, alteradosPct)}%`, bgcolor: '#ef4444', transition: 'width .6s ease' }} title={`Requer atenção: ${alteradosPct}%`} />
              )}
            </Box>
          </Box>
        </Box>
      )}

      <Stack spacing={0}>
        {loaded ? (
          <>
            {row(SEVERITY.low, buckets.bons, bonsPct, (th: any) => TONE_TEXT.success[th.palette.mode === 'dark' ? 'dark' : 'light'], '#10b981', 'exams')}
            {row(SEVERITY.mid, buckets.alerta, alertaPct, (th: any) => TONE_TEXT.warning[th.palette.mode === 'dark' ? 'dark' : 'light'], '#f59e0b', 'tendencias')}
            {row(SEVERITY.high, buckets.alterados, alteradosPct, (th: any) => TONE_TEXT.error[th.palette.mode === 'dark' ? 'dark' : 'light'], '#ef4444', 'tendencias', true)}
          </>
        ) : [0, 1, 2].map((i) => <Shimmer key={i} h={36} r={8} />)}
      </Stack>

      <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 1.75, lineHeight: 1.4 }}>
        <LightbulbIcon sx={{ fontSize: 15, mr: 0.25, verticalAlign: '-2px' }} /> Comparações baseadas nas diretrizes oficiais dos laboratórios credenciados.
      </Typography>
    </AppCard>
  );
};

export const DashboardV2 = () => (
  // Boundary ESCOPADO: qualquer crash de renderização dentro do painel (shape de API
  // inesperada, cache offline de versão anterior, componente novo) vira um fallback
  // "toque para recarregar" — NUNCA tela branca, e o remontar é por key (sem reload
  // da WebView, que crasha o APK).
  <DashboardErrorBoundary>
    <DashboardV2Inner />
  </DashboardErrorBoundary>
);

/** Quando a pessoa disse "Agora não" à oferta de biometria (timestamp; reoferece após 30 dias). */
const BIO_OFFER_LATER_KEY = 'dx-bio-offer-later';
/** Id da comemoração do 1º exame na fila única de modais automáticos. */
const CELEBRATION_QUEUE_ID = 'first-exam';

const DashboardV2Inner = () => {
  const navigate = useNavigate();
  const [pid] = useSelectedPatient();
  const real = useDashboardData(pid);
  const tele = useUpcomingTeleconsulta();
  // E4.1 — perfil esportivo (GET /sports/profile, cache de sessão): só o TOGGLE ativo
  // no servidor troca o painel. Sem perfil / offline / active=false → dashboard normal.
  const sports = useSportsProfile(pid); // do paciente SELECIONADO (nunca herda a lente do titular)
  // PREFERÊNCIAS DA HOME (plano de evolução, 03/12/26): atalhos fixados, cartões dispensados, ordem
  // ("Para você" | padrão) e o ranking "Para você" do servidor. Uma leitura por sessão; falha → padrão.
  const homePrefs = useHomePreferences(pid);
  // BOM TE VER DE VOLTA: a data da visita ANTERIOR decide o cartão (≥ 14 dias longe); a de hoje é
  // gravada a cada montagem da Home. "Longe do app" = data torta/futura nunca conta. Decidido UMA
  // vez por montagem (StrictMode repete o efeito no dev e a 2ª leitura já encontraria a data de hoje).
  const [welcomeAway, setWelcomeAway] = useState<number | null>(null);
  const welcomeDecided = useRef(false);
  useEffect(() => {
    if (welcomeDecided.current) return;
    welcomeDecided.current = true;
    let prev: string | null = null;
    try {
      const key = `dx_home_last_visit:${currentUserId() ?? 'anon'}`;
      prev = localStorage.getItem(key);
      localStorage.setItem(key, new Date().toISOString());
    } catch { /* sem armazenamento: sem cartão, sem erro */ }
    const decision = welcomeBackDecision(prev);
    setWelcomeAway(decision.show ? decision.awayDays : null);
    initRecentScreens(); // registra as trocas de rota (uma única vez por app) para os favoritos do menu
  }, []);
  // MODO EXEMPLO: swap 1:1 do payload (ver demoData.ts). NÃO persiste — dado fictício
  // de saúde jamais "vira seu"; sair/recarregar volta pro app real. O hook real continua
  // rodando (hooks incondicionais) e o firstName continua o DO USUÁRIO (saudação real).
  // Deep-link `/?demo=1` (empty state "Ver com dados de exemplo"): HashRouter guarda a
  // query DENTRO do hash — parse do hash no MOUNT apenas (mudança de rota não re-seta).
  const [demo, setDemo] = useState(() => {
    try {
      const q = window.location.hash.split('?')[1] ?? '';
      return new URLSearchParams(q).get('demo') === '1';
    } catch { return false; }
  });
  const [demoAsk, setDemoAsk] = useState(false);
  // 28/09: tile Risco do coração abre os FATORES (dialog) em vez de navegar pra Tendências.
  const [cardioOpen, setCardioOpen] = useState(false);

  const d = demo ? DEMO_DASHBOARD : real;
  const th = useTheme();
  const isDark = th.palette.mode === 'dark';
  // INÍCIO ENXUTO NO CELULAR (27/11/26, pedido do dono): numa coluna só, o Início media 7,6 telas
  // com uns 10 botões disputando a atenção. No celular saem os blocos que REPETEM algo que já está
  // na tela ou na navegação (cada um diz onde continua); no computador (duas colunas) nada muda.
  const compact = useMediaQuery(th.breakpoints.down('sm'));
  // Badges dos KPI tiles a partir dos tokens SEM (mode-aware — fecha o P10 da review).
  // As tintas de fundo (rgba .12) continuam literais: são deliberadamente mode-agnósticas.
  const semC = (k: 'ok' | 'warn' | 'bad' | 'premium') => SEM[k][isDark ? 'dark' : 'light'];
  const [bioOffer, setBioOffer] = useState(false);
  const firstName = (real.me?.fullName || '').split(' ')[0];
  // Navegação guardada: no demo, telas de DADO REAL abrem dialog de conversão em vez de
  // navegar pro vazio (quebraria a ilusão e confundiria).
  const go = (to: string) => (demo ? () => setDemoAsk(true) : () => navigate(to));
  // Mapa corporal → Tendências do 1º marcador ALTERADO da região (sem alterado, o 1º da lista).
  // Guard: markers pode chegar ausente (cache offline de versão antiga / API velha).
  // Mapa corporal: selecionar a região no próprio dashboard e exibir os exames do órgão sem sair da tela.
  const openRegion = (_r: BodyRegionView) => {
    // Mantém o foco no próprio componente BodyMap no dashboard para exibir os valores dos exames locais
  };

  // MEDIÇÃO do modo exemplo (R1): started = entrou; converted = clicou "Usar meu exame"
  // (1× por sessão de demo — banner e dialog apontam pro mesmo conversor).
  const demoConvertedRef = useRef(false);
  const demoEvent = (type: 'started' | 'converted') => {
    fetch(`${API_URL}/patients/demo-event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
      body: JSON.stringify({ type }),
    }).catch(() => {});
    track(`demo_${type}`); // G4 — funil do modo exemplo no PostHog (no-op sem key)
  };
  const convertDemo = () => {
    if (!demoConvertedRef.current) { demoConvertedRef.current = true; demoEvent('converted'); }
    setDemoAsk(false);
    navigate('/exams/create');
  };

  useEffect(() => {
    // Offer por PAPEL (paciente): médico matriculado no aparelho não pode calar o offer
    // do paciente (bug: hasEnrollment "qualquer papel" escondia p/ sempre).
    if (BiometricService.isSupported() && !BiometricService.hasEnrollmentFor('patient')) {
      // FILA ÚNICA (25/11/26): a oferta abre sozinha → disputa a vaga de modal automático da
      // sessão no grupo "cadastro" (atrás de alerta de saúde e comemoração). Perdeu a vez =
      // tenta em outra sessão; o caminho manual continua em Segurança.
      // "Agora não" vale por 30 dias: sem isso a oferta (que pede a vez cedo) levaria a vaga
      // em TODA sessão e o quiz de objetivo / perfil nunca mais abririam sozinhos.
      try {
        const later = Number(localStorage.getItem(BIO_OFFER_LATER_KEY) || 0);
        if (later > 0 && Date.now() - later < 30 * 24 * 60 * 60 * 1000) return;
      } catch { /* storage bloqueado: segue oferecendo */ }
      let gone = false;
      const id = setTimeout(() => autoModalQueue.request('bio-offer', 'signup', () => { if (!gone) setBioOffer(true); }), 1500);
      return () => { gone = true; clearTimeout(id); autoModalQueue.withdraw('bio-offer'); };
    }
  }, []);
  // Demo cala o offer de biometria (ruído em cima de dado fictício).
  useEffect(() => { if (demo) setBioOffer(false); }, [demo]);
  const declineBioOffer = () => {
    try { localStorage.setItem(BIO_OFFER_LATER_KEY, String(Date.now())); } catch { /* ignore */ }
    setBioOffer(false);
  };

  // W1 — CELEBRAÇÃO DO 1º EXAME (1× por paciente): dispara quando a conta passa a ter
  // exatamente 1 exame extraído. Veteranos (exames > 1) marcam a flag em silêncio —
  // nunca celebram "1º exame" atrasado. Demo jamais dispara.
  // FILA ÚNICA (25/11/26): a comemoração abre sozinha → passa pela autoModalQueue (1 modal
  // automático por sessão, só na Home; perde só pro alerta de saúde). Enquanto o painel
  // carrega ela fica "decidindo" pra que os modais de cadastro não passem na frente. Perdeu
  // a vez = a flag `dx1st` NÃO é gravada: comemora numa próxima sessão (se ainda for o 1º exame).
  const [celebrate, setCelebrate] = useState(false);
  const firstKey = `dx1st:${pid}`;
  useEffect(() => {
    if (demo || !pid) { autoModalQueue.withdraw(CELEBRATION_QUEUE_ID); return; }
    let seen = false;
    try { seen = localStorage.getItem(firstKey) === '1'; } catch { /* ignore */ }
    if (seen) { autoModalQueue.withdraw(CELEBRATION_QUEUE_ID); return; }
    // Sem withdraw no cleanup destes ramos: entre o cleanup e a próxima execução do efeito a
    // fila daria a vaga a um modal de cadastro. Quem sai da fila é o ramo seguinte ou o unmount.
    if (!d.loaded) { autoModalQueue.announce(CELEBRATION_QUEUE_ID, 'celebration'); return; }
    if (d.stats.exams > 1) { try { localStorage.setItem(firstKey, '1'); } catch { /* ignore */ } }
    if (d.stats.exams !== 1) { autoModalQueue.withdraw(CELEBRATION_QUEUE_ID); return; }
    let stale = false;
    autoModalQueue.announce(CELEBRATION_QUEUE_ID, 'celebration');
    const tm = setTimeout(() => {
      autoModalQueue.request(CELEBRATION_QUEUE_ID, 'celebration', () => {
        if (stale) return;
        setCelebrate(true);
        track('celebration_shown');
      });
    }, 900);
    return () => { stale = true; clearTimeout(tm); };
  }, [d.loaded, d.stats.exams, pid, demo, firstKey]);
  useEffect(() => () => autoModalQueue.withdraw(CELEBRATION_QUEUE_ID), []);
  const finishCelebration = () => {
    // REVIEW (01/10, gatilho 3): celebrou e FECHOU a celebração = vitória consumida —
    // momento certo pro review nativo (mesma API/90d; nunca durante a animação).
    void maybeRequestReview();
    setCelebrate(false);
    try { localStorage.setItem(firstKey, '1'); } catch { /* ignore */ }
  };

  // SCORE SUBIU (useCelebrate): score de AGORA vs o da ÚLTIMA visita (prevScore = cache
  // do mount). Pill discreta 1×/dia por paciente — o badge "⚡ +N" do hero mostra o ganho
  // em toda visita; delta >= 3 filtra ruído de arredondamento (score 0-100).
  const scoreDelta = d.loaded && d.score != null && d.prevScore != null && d.prevScore > 0 && d.score > d.prevScore
    ? d.score - d.prevScore : 0;
  useEffect(() => {
    if (demo || !pid || scoreDelta < 3) return;
    const t = new Date();
    const key = `dx-score-celebrated:${pid}:${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    try {
      if (localStorage.getItem(key) === '1') return;
      localStorage.setItem(key, '1');
    } catch { return; }
    fireCelebration('score_improved', { delta: scoreDelta });
  }, [demo, pid, scoreDelta]);

  // G2 — variante educativa do card mental: 1× por PACIENTE (dx-mental-intro:<pid>),
  // setada ao dispensar (X) OU ao responder (entrar na tela conta como "viu").
  const mentalIntroKey = `dx-mental-intro:${pid}`;
  const [mentalIntroSeen, setMentalIntroSeen] = useState(() => {
    try { return pid ? localStorage.getItem(`dx-mental-intro:${pid}`) === '1' : true; } catch { return true; }
  });
  useEffect(() => {
    try { setMentalIntroSeen(pid ? localStorage.getItem(mentalIntroKey) === '1' : true); } catch { setMentalIntroSeen(true); }
  }, [pid, mentalIntroKey]);
  const dismissMentalIntro = () => {
    try { localStorage.setItem(mentalIntroKey, '1'); } catch { /* ignore */ }
    setMentalIntroSeen(true);
  };

  const totalResults = d.buckets.bons + d.buckets.alerta + d.buckets.alterados;
  // Base do bloco "Fora da faixa": marcadores atuais (mesma régua do herói) quando há resumo de
  // saúde; senão o total de resultados do histórico. O rótulo do bloco diz qual das duas é.
  const outOfBase = d.markerCount > 0 ? d.markerCount : totalResults;
  // O herói destaca só o que PEDE ATENÇÃO (importante + moderada); este bloco conta TUDO que está
  // fora da faixa, inclusive desvio pequeno. Mesma fonte, números diferentes ("1" lá, "5" aqui) —
  // sem dizer isso na tela, parecia divergência (visto na conta de QA em 25/11). O subtítulo
  // separa os dois grupos, e a soma dá o número grande do bloco.
  const outAttention = d.importante + d.moderada;
  const outSmall = Math.max(0, d.stats.abnormal - outAttention);
  const outOfSub = outOfBase <= 0 ? ''
    : d.markerCount <= 0 ? `de ${outOfBase} resultados no seu histórico`
    : d.stats.abnormal === 0 ? `de ${outOfBase} marcadores`
    // "em destaque acima" aponta para as pílulas do herói SEM dar outro nome à gravidade: o herói
    // chama a moderada de "Leve", e escrever aqui "pede atenção" contradizia o tom dele.
    : outAttention > 0 && outSmall > 0 ? `${outAttention} em destaque acima · ${outSmall} com desvio menor`
    : outAttention > 0 ? `em destaque acima · de ${outOfBase} marcadores`
    : `com desvio menor · de ${outOfBase} marcadores`;
  const cardioLevel: string = d.cardioRisk?.level ?? '';
  const cardioFactors: number = Array.isArray(d.cardioRisk?.factors) ? d.cardioRisk.factors.filter((f: any) => f.risk).length : 0;

  // Dica da IA SEM fetch novo: mesmos markers do ChangesSinceExam (padrão do Dashboard
  // legacy). Sem marker de atenção → fallback convida pro chat.
  const markerToTip = (m: Marker | undefined): any => (m ? {
    name: m.name,
    value: (m as any).latest?.valueNumeric ?? null,
    unit: (m as any).unit,
    flag: ((m as any).latest?.valueNumeric != null && (m as any).refHigh != null && (m as any).latest.valueNumeric > (m as any).refHigh) ? 'HIGH'
        : ((m as any).latest?.valueNumeric != null && (m as any).refLow != null && (m as any).latest.valueNumeric < (m as any).refLow) ? 'LOW'
        : ((m as any).flag || ''),
  } : null);
  const tipNode = <AiTip firstName={firstName} tipData={{ abnormal: markerToTip(d.worsened[0]), good: markerToTip(d.improved[0]) }} fallbackTip="Toque e pergunte qualquer coisa sobre seus exames — eu leio seu histórico antes de responder." />;

  // Card "Seus Marcadores" na régua do herói: estado atual quando há resumo de saúde; histórico
  // bruto só como fallback (e o subtítulo diz isso). Modo exemplo segue com os buckets fictícios.
  const markerBuckets = demo ? DEMO_DASHBOARD.buckets : (real.currentBuckets ?? real.buckets);
  const markerScope: 'current' | 'history' | undefined = demo ? undefined : real.currentBuckets ? 'current' : 'history';
  // Saudação honesta: com o último exame fora da janela de "em dia", a tela não promete "como você
  // está hoje" — promete o que ela tem, o retrato do último exame.
  const headerSubtitle = !demo && real.loaded && homeExamRecency(real.lastExam).due
    ? 'Como você estava no seu último exame'
    : undefined;

  // Síntese em áudio personalizada para o topo do Dashboard
  const audioSummaryText = useMemo(() => {
    try {
      const name = firstName || 'você';
      const scoreVal = d?.score != null ? `${d.score} pontos de 100` : null;
      const abn = d?.stats?.abnormal ?? 0;
      const examsCount = d?.stats?.exams ?? 0;
      const parts: string[] = [];
      parts.push(`Olá ${name}! Bem-vindo ao Dr. Exame.`);
      if (scoreVal) {
        parts.push(`Seu Score de Saúde geral está em ${scoreVal}.`);
      }
      if (abn > 0) {
        parts.push(`Identifiquei ${abn} marcador${abn > 1 ? 'es' : ''} que requer${abn > 1 ? 'em' : ''} atenção preventiva ${(d?.markerCount ?? 0) > 0 ? 'nos seus resultados mais recentes' : 'no seu histórico'}.`);
      } else if (examsCount > 0) {
        parts.push(`Todos os seus marcadores analisados estão dentro das faixas saudáveis de referência.`);
      }
      if (d?.bio?.age) {
        parts.push(`Sua idade biológica celular estimada é de ${d.bio.age} anos.`);
      }
      parts.push(`Toque nos órgãos no mapa abaixo para explorar cada exame e recomendação.`);
      return parts.join(' ');
    } catch {
      return '';
    }
  }, [firstName, d?.score, d?.stats?.abnormal, d?.stats?.exams, d?.bio?.age]);

  // Arc percentages para os indicator tiles (sem fetch novo — calcula dos dados que já existem).
  const cardioArc = cardioLevel === 'baixo' ? 20 : cardioLevel === 'moderado' ? 55 : cardioLevel === 'alto' ? 90 : 0;
  const cardioArcColor = cardioLevel === 'baixo' ? '#059669' : cardioLevel === 'moderado' ? '#f59e0b' : cardioLevel === 'alto' ? '#ef4444' : '#94a3b8';

  // E4.1 — SWAP POR FLAG (padrão do modo demo: troca na renderização, hooks seguem
  // rodando). Perfil esportivo ATIVO → painel "Saúde Esportiva" no lugar do grid.
  // Toggle OFF → este return não é alcançado e a renderização abaixo fica
  // EXATAMENTE igual à atual (screenshot-comparável).
  if (!demo && sports.active) {
    return (
      <>
        {/* Aviso que não pôde abrir como modal — nunca se perde, em nenhuma variante da Home. */}
        <NotificationBanner sx={{ mx: 2 }} />
        <SportsDashboard pid={pid} d={real} profile={sports.profile} firstName={firstName} />
      </>
    );
  }

  // FIRST-EXAM FLOW — conta SEM exames: uma missão só (enviar o 1º exame), zero
  // tile vazio, score vazio ou bio-idade vazia ao redor (insight Kantesti: o
  // momento de maior fricção vira o mais limpo). Exame em processamento segue
  // visível pelo strip no topo. 1º exame extraído → volta ao dashboard completo
  // e a celebração W1 assume.
  if (!demo && d.loaded && d.stats.exams === 0) {
    return (
      <PageContainer width="wide" sx={{ bgcolor: 'transparent', minHeight: '100dvh' }}>
        <DashboardHeader firstName={firstName} />
        <NotificationBanner />
        <FailedExamsAlert count={d.failed} onClick={() => navigate('/exams')} />
        <RejectedExamsAlert count={d.rejected} onClick={() => navigate('/exams')} />
        {d.processing && d.processing.count > 0 && (
          <ProcessingStrip count={d.processing.count} oldestAt={d.processing.oldestAt} onClick={() => navigate('/exams')} />
        )}
        {/* Quem chegou pela calculadora tem tratamento ativo e nenhum exame: o cartão da dose vem
            ANTES do convite de enviar exame (é o motivo de a pessoa estar aqui). Sem tratamento,
            este bloco não desenha nada. */}
        <ForYouCards pid={pid} abnormal={0} hasExams={false} />
        <FirstExamExperience
          firstName={firstName}
          onGoCreate={() => navigate('/exams/create')}
          onDemo={() => { setDemo(true); demoEvent('started'); }}
        />
        {/* Checklist de ativação AQUI: a condição exams===0 abaixo era inalcançável (este
            early-return vem antes) — o componente nunca renderizou desde que nasceu. */}
        <Box sx={{ mt: 3.5 }}>
          <ActivationChecklist exams={d.stats.exams} />
        </Box>
      </PageContainer>
    );
  }

  return (
    <PageContainer width="wide" sx={{ bgcolor: 'transparent', minHeight: '100dvh' }}>
      <DashboardHeader firstName={firstName} subtitle={headerSubtitle} />
      {/* AVISO PENDENTE (25/11/26): o alerta que não pôde abrir como modal (outra rota, vaga
          da sessão já usada) ou foi fechado sem resposta fica AQUI, no topo, sem bloquear a
          tela, até a pessoa ver ou reconhecer. Resolve para nada quando não há aviso. */}
      {!demo && <NotificationBanner />}
      {!demo && <LiveTeleconsultaBanner />}
      {/* Fila imediata "Falar agora" (spec 2026-10-27 §5) — strip compacto; some
          quando não há médicos online nem entrada ativa (mínimo invasivo). */}
      {!demo && <FalarAgoraCompact />}
      {/* BOM TE VER DE VOLTA (plano de evolução, 03/12/26) — quem ficou ≥ 14 dias longe recebe um
          cartão acolhedor entre a saudação e o herói. Dispensável (grava "welcome-back" no servidor).
          Modo exemplo nunca mostra (dado real de uso não mistura com pessoa fictícia). */}
      {!demo && welcomeAway != null && !isHomeCardHidden(WELCOME_BACK_KEY, homePrefs.prefs) && (
        <DashboardErrorBoundary>
          <WelcomeBackCard
            firstName={firstName}
            exams={d.stats.exams}
            lastExamAt={d.lastExam}
            awayDays={welcomeAway}
            onDismiss={() => { void homePrefs.hideCard(WELCOME_BACK_KEY); }}
            onNavigate={go}
          />
        </DashboardErrorBoundary>
      )}
      {/* 1. HERO — IMEDIATAMENTE após a saudação (fix #1): o dado mais importante
          abre a tela. Resumo em áudio vira play compacto DENTRO do hero (fix #15).
          STAGGER: hero entra primeiro (0ms), KPI 100ms, grid 200ms, banner 300ms. */}
      <StaggerIn delay={0}>
        <HeroHealthCard
          loaded={d.loaded}
          score={d.score}
          exams={d.stats.exams}
          importante={d.importante}
          moderada={d.moderada}
          lastExam={d.lastExam}
          staleWarning={d.staleWarning}
          scoreGain={demo ? 0 : (d.score != null && d.prevScore != null && d.score > d.prevScore ? d.score - d.prevScore : 0)}
          audioSummary={
            demo || (d?.loaded && (d?.stats?.exams ?? 0) > 0 && !!audioSummaryText)
              ? (demo ? 'Olá! No Dr. Exame eu analiso seus exames de sangue e conecto cada resultado ao órgão correspondente. Neste exemplo, o paciente fictício tem 32 marcadores analisados com Score de 84 de 100. Envie seu primeiro exame em PDF ou foto para gerar sua própria análise em áudio e 3D.' : audioSummaryText)
              : undefined
          }
          onDetails={go('/tendencias')}
          onFirstExam={() => navigate('/exams/create')}
          onChat={compact ? undefined : go('/chat')}
          onDemo={demo ? undefined : () => { setDemo(true); demoEvent('started'); }}
          attention={demo ? [] : real.attention}
          failed={demo ? 0 : d.failed}
          demo={demo}
          onOpenExam={(examId) => navigate(`/exams/${examId}/show`)}
        />
      </StaggerIn>

      {/* ALERTAS DE EXAMES — abaixo do hero (saúde crítica depois do retrato geral). */}
      <FailedExamsAlert count={d.failed} onClick={() => navigate('/exams')} />
      <RejectedExamsAlert count={d.rejected} onClick={() => navigate('/exams')} />
      {/* E1 — sinal global de análise em andamento (o exame não "some" ao sair da lista). */}
      {!demo && d.processing && d.processing.count > 0 && (
        <ProcessingStrip count={d.processing.count} oldestAt={d.processing.oldestAt} onClick={() => navigate('/exams')} />
      )}

      {/* PRÓXIMO EXAME (25/11/26) — só aparece com o prazo chegando (≤30 dias) ou já chegou;
          fora disso resolve para nada. É o chamado natural para voltar ao app.
          Quando o herói já avisa que os exames estão antigos (homeExamRecency.due, 180 dias),
          este card NÃO aparece: um assunto, um aviso. Na prática ele cobre a janela anterior —
          exame com valor fora da faixa entre ~2 e 6 meses. */}
      {!demo && !homeExamRecency(d.lastExam).due && <NextExamCard />}

      {/* PARA VOCÊ (03/12/26) — até 2 cartões (3 com urgência): os do app + os do servidor
          (GET /preferences/home → forYou: remédios, família, reteste, diário, panorama, objetivo do
          quiz, uso real). "Ordem padrão" (classic) = só os cartões do app, como na main. */}
      {!demo && d.loaded && <ForYouCards pid={pid} abnormal={(d.importante ?? 0) + (d.moderada ?? 0)} hasExams={(d.stats?.exams ?? 0) > 0} serverItems={homePrefs.prefs.homeMode === 'adaptive' ? homePrefs.prefs.forYou : NO_SERVER_ITEMS} />}
      {/* SEUS ATALHOS — grade 2×2 com o que a pessoa fixou; sem nada fixado, a faixa "Explorar" da
          main + o convite para escolher. Espera as preferências chegarem para não piscar. */}
      {!demo && d.loaded && !homePrefs.loading && (
        <DashboardErrorBoundary>
          <PinnedShortcuts
            pinned={homePrefs.prefs.pinned}
            suggestedPinned={homePrefs.prefs.suggestedPinned}
            homeMode={homePrefs.prefs.homeMode}
            onSave={(p) => { void homePrefs.patch(p); }}
            onNavigate={go}
          />
        </DashboardErrorBoundary>
      )}
      {/* CRÉDITOS PARA RESGATAR (frente SRV) — faixa curta só quando há conquista resgatável. */}
      {!demo && <RedeemStrip />}

      {/* MODO EXEMPLO — banner sempre visível: dado fictício nunca pode passar por seu. */}
      {demo && (
        <AppCard kind="accent" tone="warning" sx={{ p: { xs: 1.5, md: 2 }, borderRadius: RADIUS.card, display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap', mb: 3.5 }}>
          <Typography sx={{ flex: 1, minWidth: 180, fontSize: 13, lineHeight: 1.45 }}>
            <VisibilityIcon component="span" sx={{ fontSize: 15, mr: 0.25, verticalAlign: '-3px' }} /> <b>Modo exemplo</b> — tudo aqui é de uma pessoa fictícia. Seu app real ganha essa análise no 1º exame.
          </Typography>
          <Stack direction="row" spacing={1}>
            <Button onClick={() => setDemo(false)} sx={{ borderRadius: RADIUS.button, textTransform: 'none', fontWeight: 700, px: 2 }}>Sair</Button>
            <GradientButton onClick={convertDemo} sx={{ py: 0.9, px: 2.25, fontSize: 13 }}>Usar meu exame</GradientButton>
          </Stack>
        </AppCard>
      )}

      {/* QUIZ RESUMÍVEL (05/10) — card anuncia os metadados ANTES de entrar ("~30s · 3
          perguntas · +Y créditos") e retoma de onde parou com % de progresso. some sozinho
          quando o quiz é concluído/pulado (localStorage) ou já completo no server. */}
      {/* Celular: o questionário entra no "próximo passo" único, lá embaixo. */}
      {!demo && !compact && <GoalQuizCard />}

      {/* 2. 4 CARDS DE KPI COM SOFT BADGES (2x2 no mobile, 4x1 no desktop). W4: enquanto
          carrega, TILES EM SHIMMER (mesmo footprint) em vez de '…' — feel de app nativo. */}
      <StaggerIn delay={100}>
        {!d.loaded && !demo ? (
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', md: 'repeat(4, 1fr)' }, gap: 1.5, mt: 3.5 }}>
            {[0, 1, 2, 3].map((i) => <TileShimmer key={i} />)}
          </Box>
        ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', md: 'repeat(4, 1fr)' }, gap: 1.5, mt: 3.5 }}>
          {/* Celular: "Fora da faixa" repete o herói (que agora lista o que pede atenção) e "Exames" é a
              aba Exames — ficam só Idade do corpo e Risco cardíaco. */}
          {!compact && (<>
          {/* Severidade (antes: tile de Score — redundante com o hero logo acima, e o label
              "Alterados" virava termão solto). O score continua no HERO; aqui a métrica usa
              a MESMA taxonomia: Requer atenção (count>0) ou Normal. */}
          <IndicatorTile
            idx={0}
            icon={<FavoriteBorderIcon />}
            badgeBg={d.stats.abnormal > 0 ? 'rgba(239, 68, 68, 0.12)' : 'rgba(5, 150, 105, 0.12)'}
            badgeColor={d.stats.abnormal > 0 ? semC('bad') : semC('ok')}
            tone={d.stats.abnormal > 0 ? 'error' : 'success'}
            label={d.stats.abnormal > 0 ? 'Fora da faixa' : SEVERITY.low}
            value={d.loaded ? String(d.stats.abnormal) : '—'}
            sub={d.loaded ? outOfSub : ''}
            progressBar={outOfBase > 0 && d.loaded ? { percent: Math.min(100, Math.round((d.stats.abnormal / outOfBase) * 100)), color: '#ef4444' } : undefined}
            onClick={go('/tendencias')}
          />
          <IndicatorTile
            idx={1}
            icon={<Stethoscope size={22} weight="duotone" />}
            badgeBg="rgba(99, 102, 241, 0.12)"
            badgeColor={semC('premium')}
            tone="primary"
            label="Exames"
            value={d.loaded ? String(d.stats.exams) : '—'}
            sub={d.stats.exams === 0 && d.loaded ? 'envie o primeiro'
              : d.stats.abnormal === 0 ? 'todos na faixa'
              : 'no seu histórico'}
            spark={demo ? [1, 1, 2, 2, 1, 3, 2, 4, 3, 3, 2, 4] : (d as { examHistogram?: number[] }).examHistogram}
            onClick={go('/exams')}
          />
          </>)}
          <BiologicalAgeCard idx={2} bio={d.bio} bioKdm={d.bioKdm} bioAvail={d.bioAvail} bioLoaded={d.hsLoaded} chronoAge={demo ? DEMO_CHRONO_AGE : undefined} />
          {/* Risco cardíaco premium (28/11/26): nível em palavra + medidor de 3 faixas (SignalTile). */}
          <CardioRiskTile idx={3} risk={d.cardioRisk} loaded={d.loaded} hasExams={d.stats.exams > 0} onClick={() => setCardioOpen(true)} />
        </Box>
        )}
      </StaggerIn>

      {/* DASHBOARD PRINCIPAL — fluxo natural contínuo sem barreira de clique */}
      <Box id="dash-ver-mais" sx={{ pt: 3.5 }}>
          {/* LENTE ESPORTIVA — desceu do topo (fix #1) e só aparece pra quem JÁ TEM perfil
              esportivo (fix #3): sem perfil o toggle é ruído de um recurso desconhecido —
              o convite (aquisição) mora no FIM da página. */}
          {/* Só p/ maior de idade CONFIRMADO (eligible true): menor nem vê o alternador. */}
          {!demo && !!sports.profile && sports.eligible === true && (
            <Box>
              <PersonaSwitcher active={false} />
            </Box>
          )}

          {/* 3. GRID ASSIMÉTRICO 2 COLUNAS (Desktop 65/35, Mobile 1 coluna fluida) —
              spacing 3.5 = gap 28px entre seções (polish v2). */}
          <StaggerIn delay={200}>
          <Grid container spacing={3.5} sx={{ mt: !demo && !!sports.profile && sports.eligible === true ? 3.5 : 0 }}>
          {/* COLUNA PRINCIPAL (65%) */}
          <Grid size={{ xs: 12, md: 7, lg: 8 }}>
            {/* Cartão que resolve para nada não pode deixar um vão: some do fluxo (16/11). */}
            <Stack spacing={3.5} sx={{ '& > :empty': { display: 'none' } }}>
              {/* SEUS PRIMEIROS PASSOS (plano de evolução, 03/12/26) — na 1ª semana depois do 1º exame
                  dá continuidade ao checklist que antes sumia no instante do envio. Compacto, dispensável. */}
              {!demo && d.loaded && (
                <FirstStepsCard
                  pid={pid}
                  exams={d.stats.exams}
                  lastExamAt={d.lastExam}
                  dismissed={!!homePrefs.prefs.checklistDismissedAt}
                  onDismiss={() => { void homePrefs.patch({ checklistDismissedAt: new Date().toISOString() }); }}
                  onNavigate={go}
                />
              )}
              {/* REMÉDIOS DE HOJE (frente MEDS, 03/12/26) — logo acima do bloco; resolve null sozinho
                  quando não há remédio de uso contínuo para hoje. */}
              {!demo && (
                <DashboardErrorBoundary>
                  <TodayMedsCard />
                </DashboardErrorBoundary>
              )}
              {/* TREINOU HOJE? (frente FIT, 03/12/26) — check-in de treino em 3 toques; resolve null
                  sozinho para quem não acompanha treino ou está em semana de pausa. */}
              {!demo && (
                <DashboardErrorBoundary>
                  <WorkoutCheckinCard patientId={pid} />
                </DashboardErrorBoundary>
              )}
              {compact ? (
                // DOIS PRÓXIMOS PASSOS (celular, 03/12/26): coleta pedida pelo médico vem primeiro e
                // nunca mais fica escondida por um lembrete comum. Cada cartão some sozinho quando não
                // tem nada; ficam os DOIS primeiros não vazios (o que vem depois do 2º não vazia some).
                !demo && (
                  // Bloco vazio (cartão sem nada a mostrar) não conta para a fila.
                  <Box sx={{ '& > :empty': { display: 'none' }, '& > :not(:empty) ~ :not(:empty) ~ *': { display: 'none' } }}>
                    <DashboardErrorBoundary>
                      <UpcomingCollectionsCard />
                    </DashboardErrorBoundary>
                    <DashboardErrorBoundary>
                      <PendenciasCard />
                    </DashboardErrorBoundary>
                    {d.loaded && <NextStepsCard exams={d.stats.exams} />}
                    <GoalQuizCard />
                  </Box>
                )
              ) : (<>
              {/* PRÓXIMOS PASSOS (onboarding) — escondido no demo (checklist real não faz
                  sentido). Enquanto carrega: SkeletonCard da marca (nada de estado vazio
                  prematuro "envie o 1º exame" piscando antes dos dados chegarem). */}
              {!demo && (!d.loaded
                ? <SkeletonCard variant="content" />
                : <NextStepsCard exams={d.stats.exams} />)}

              {/* PRÓXIMAS COLETAS (T2, checklist de coleta): plano do médico — card compacto,
                  só existe quando há coleta pendente (componente resolve null sozinho). */}
              {!demo && <UpcomingCollectionsCard />}

              {/* PRA VOCÊ FAZER — fila de pendências do dia-a-dia (consulta agendada,
                  lembrete vencendo, pergunta aguardando médico). Padrão exception-queue
                  (ReUI dashboard-1) portado p/ MUI. Complementar aos cards acima — resolve
                  null sozinho quando o paciente está em dia. */}
              {!demo && (
                <DashboardErrorBoundary>
                  <PendenciasCard />
                </DashboardErrorBoundary>
              )}
              </>)}

              {/* ANÉIS DE META (lote ReUI 04/11 — chart-8 da maquete, dado REAL): bem-estar
                  (PHQ-9 invertido), exames em dia (janela 180d) e marcadores estáveis.
                  Anel vazio NÃO finge dado: sem medição, vira convite com traço cinza. */}
              {compact ? null : !d.loaded && !demo ? <SkeletonCard variant="list" /> : (
                <GoalRingsCard
                  phq9={(d as { mental?: { phq9?: { total?: number } | null } }).mental?.phq9?.total ?? null}
                  lastExamAt={demo ? new Date().toISOString() : d.lastExam}
                  markerCount={demo ? 32 : d.markerCount}
                  altered={demo ? 3 : d.importante + d.moderada}
                  onMental={go('/saude-mental')}
                  onUpload={go('/exams/create')}
                />
              )}

              {/* O QUE MUDOU — card único com 2 abas (Exames | Hábitos). Antes eram dois
                  cards irmãos dizendo a mesma coisa ("o que mudou" × "desde seu último exame").
                  Loading: skeleton de LISTA no mesmo footprint (2 grupos de marcadores). */}
              {!d.loaded && !demo
                ? <SkeletonCard variant="list" />
                : <ChangesSinceExam worsened={d.worsened} improved={d.improved} onView={go('/tendencias')} loaded={d.loaded} lastExamAt={d.lastExam} />}

              {/* MAPA CORPORAL INTERATIVO & SISTEMAS (Com Raio-X GPU Leve, blindado contra crash Web e APK) */}
              {compact ? (
                <BodyMapPreview regions={d.bodyRegions} loaded={d.loaded}>
                  <DashboardErrorBoundary>
                    <BodyMap
                      regions={d.bodyRegions}
                      loaded={d.loaded}
                      onRegionClick={openRegion}
                      onNavigateToTrend={(canonical) => navigate(`/tendencias?select=${encodeURIComponent(canonical)}`)}
                      onNavigateToExam={(examId) => navigate(`/exams/${examId}/show`)}
                      onUploadExam={go('/exams/create')}
                    />
                  </DashboardErrorBoundary>
                </BodyMapPreview>
              ) : (
              <DashboardErrorBoundary>
                <BodyMap
                  regions={d.bodyRegions}
                  loaded={d.loaded}
                  onRegionClick={openRegion}
                  onNavigateToTrend={(canonical) => navigate(`/tendencias?select=${encodeURIComponent(canonical)}`)}
                  onNavigateToExam={(examId) => navigate(`/exams/${examId}/show`)}
                  onUploadExam={go('/exams/create')}
                />
              </DashboardErrorBoundary>
              )}

              {/* PERGUNTAS PRO MÉDICO (clinical-actions determinístico) — promessa da
                  landing "Avaliação de Risco" sem cruzar fronteira SaMD: perguntas
                  graduadas com fonte de diretriz BR. Escondido no demo (dado fictício). */}
              {!demo && Array.isArray(d.actions) && d.actions.length > 0 && (
                <DashboardErrorBoundary>
                  <ClinicalActionsCard actions={d.actions} loaded={d.hsLoaded} />
                </DashboardErrorBoundary>
              )}

              {/* G2 — saúde mental: flui do "como estou" (exames) pro "como estou por
                  dentro". Dado real do paciente → JAMAIS no modo exemplo. */}
              {!demo && (
                <MentalCard
                  mental={real.mental}
                  mentalOffline={real.mentalOffline}
                  introDismissed={mentalIntroSeen}
                  onDismissIntro={dismissMentalIntro}
                  onOpen={() => { dismissMentalIntro(); navigate('/saude-mental'); }}
                />
              )}

              {/* ATIVIDADE FÍSICA & HEALTH CONNECT — escondida no demo (dado é do DEVICE, não há como fingir).
                  Os dois cards somem quando não há dado de atividade (web sem Health Connect): o título não
                  pode ficar órfão em cima do card da IA. O seletor :has(:empty) esconde a seção inteira
                  nesse caso; onde o seletor não existe, fica como antes. */}
              {!demo && (!real.me?.relationship || real.me.relationship === 'Titular') && (
                <Section label="Atividade física & Dispositivos" icon={<Heartbeat size={18} weight="duotone" />} sx={{ '&:has(.dx-activity-grid:empty)': { display: 'none' } }}>
                  <Box className="dx-activity-grid" sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(2, 1fr)' }, gap: 2 }}>
                    <ActivityCard lastExamAt={d.lastExam} />
                    <RestingHeartCard />
                  </Box>
                </Section>
              )}

              {/* DR. EXAME IA */}
              {!compact && <AiCard tip={tipNode} onChat={go('/chat')} />}
            </Stack>
          </Grid>

          {/* COLUNA LATERAL (35%) */}
          <Grid size={{ xs: 12, md: 5, lg: 4 }}>
            <Stack spacing={3.5}>
              {/* TELECONSULTA (Card Clínico em Destaque) */}
              {!demo && <TeleconsultaCard />}

              {/* PANORAMA DOS MARCADORES */}
              {!compact && <MarkerDistributionCard loaded={d.loaded} buckets={markerBuckets} totalMarkers={d.markerCount} scope={markerScope} onOpen={(dest) => go(dest === 'tendencias' ? '/tendencias' : '/exams')()} />}

              {/* AÇÕES RÁPIDAS */}
              {/* Estrelinha é o símbolo da IA no app — "Ações rápidas" não é IA, usa ícone neutro. */}
              {/* Celular: o "+" e o menu já fazem isso; o saldo já está no selo do topo. */}
              {!compact && (
              <Section label="Ações rápidas" icon={<WidgetsRoundedIcon sx={{ fontSize: 19 }} />}>
                <QuickActions />
              </Section>
              )}

              {/* CRÉDITOS DO PLANO */}
              {!compact && <CreditsCard credits={d.credits} onClick={() => navigate('/planos')} />}

              {/* CONVITE SAÚDE ESPORTIVA (07/10, redesign): desceu do topo pro FIM da
                  página (fix #1/#16) — não disputa atenção com dado clínico. Descartável
                  1x, só com exames e só pra quem AINDA NÃO tem perfil (quem tem usa o
                  PersonaSwitcher acima). CTA → Perfil com wizard aberto. */}
              {!demo && !sports.profile && sports.eligible === true && <SportsUpsellCard pid={pid} hasExams={(d?.stats?.exams ?? 0) > 0} />}

              {/* CONQUISTAS */}
              {/* Celular: Conquistas tem tela própria no menu. */}
              {!compact && <GamificationBadges examsCount={d.stats.exams} score={d.score} />}

              {/* COMPARTILHAMENTO DE SAÚDE — JAMAIS no demo (compartilhar score fictício) */}
              {!demo && (
                <Box sx={{ display: 'flex', justifyContent: 'center' }}>
                  <ShareHealthButton score={d.score ?? undefined} />
                </Box>
              )}
            </Stack>
          </Grid>
        </Grid>
          </StaggerIn>
        </Box>

      <ReviewPrompt trigger={!demo && d.loaded && d.stats.exams > 0} />

      {/* FATORES DO RISCO CARDIOMETABÓLICO (28/09): o tile promete fatores — entrega fatores.
          Nível + cada insumo (✓ dentro / ⚠ acima) + o que falta cadastrar. Educativo. */}
      <Dialog open={cardioOpen} onClose={() => setCardioOpen(false)} PaperProps={{ sx: { borderRadius: '12px', maxWidth: 440 } }}>
        <DialogTitle sx={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 0.75 }}><FavoriteIcon sx={{ fontSize: 20, color: '#ef4444' }} /> Seu risco cardiometabólico</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1.5, color: cardioArcColor }}>
            {cardioLevel === 'baixo' ? 'Baixo' : cardioLevel === 'moderado' ? 'Moderado' : cardioLevel === 'alto' ? 'Alto' : 'Sem dados'}
            {cardioFactors > 0 ? ` · ${cardioFactors} fator${cardioFactors > 1 ? 'es' : ''} de risco` : ' · nenhum fator'}
          </Typography>
          <Stack spacing={0.75}>
            {(d.cardioRisk?.factors ?? []).map((f: any, i: number) => (
              <Stack key={i} direction="row" alignItems="center" spacing={1} sx={{ p: 0.9, borderRadius: '10px', bgcolor: f.risk ? 'rgba(239,68,68,.08)' : 'rgba(16,185,129,.07)' }}>
                <Box sx={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>{f.risk ? <WarningAmberIcon sx={{ fontSize: 18, color: '#ef4444' }} /> : <CheckCircleIcon sx={{ fontSize: 18, color: '#10b981' }} />}</Box>
                <Typography sx={{ fontSize: 13.5, fontWeight: 700, flex: 1 }}>{f.label}</Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{f.risk ? 'acima do ideal' : 'dentro do esperado'}</Typography>
              </Stack>
            ))}
            {(!d.cardioRisk?.factors || d.cardioRisk.factors.length === 0) && (
              <Typography variant="body2" color="text.secondary">Envie exames com colesterol/glicose e cadastre peso e pressão em Medições pra dimensionar o risco.</Typography>
            )}
          </Stack>
          <Typography variant="caption" sx={{ display: 'block', mt: 1.5, color: 'text.secondary', lineHeight: 1.4 }}>
            Identifica fatores de risco — não calcula probabilidade individual de infarto/AVC. A avaliação completa é com seu médico.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => { setCardioOpen(false); navigate('/medicoes'); }} sx={{ textTransform: 'none', fontWeight: 700 }}>Cadastrar peso/pressão</Button>
          <Button onClick={() => setCardioOpen(false)} variant="contained" sx={{ textTransform: 'none', fontWeight: 700 }}>Fechar</Button>
        </DialogActions>
      </Dialog>

      {/* W1 — o momento "woowww" do funil de ativação. */}
      <Celebration
        open={celebrate}
        firstName={firstName}
        onDone={finishCelebration}
        onCta={() => { finishCelebration(); navigate('/tendencias'); }}
      />

      {/* Dialog de conversão do modo exemplo (clique em tela de dado real) */}
      <Dialog open={demoAsk} onClose={() => setDemoAsk(false)} PaperProps={{ sx: { borderRadius: '12px', maxWidth: 420 } }}>
        <DialogTitle sx={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 0.75 }}><VisibilityIcon sx={{ fontSize: 20, color: 'text.secondary' }} /> Isso é o modo exemplo</DialogTitle>
        <DialogContent>
          <Typography sx={{ lineHeight: 1.6 }}>
            Os números que você está vendo são de uma pessoa fictícia. Envie seu primeiro exame (PDF ou foto) e em poucos minutos o Dr. Exame monta a <b>sua</b> análise igual a essa.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDemoAsk(false)} sx={{ textTransform: 'none', fontWeight: 700 }}>Continuar no exemplo</Button>
          <GradientButton onClick={convertDemo}>Enviar meu exame</GradientButton>
        </DialogActions>
      </Dialog>

      {/* Oferta de biometria */}
      <Dialog open={bioOffer} onClose={declineBioOffer} PaperProps={{ sx: { borderRadius: '12px' } }}>
        <DialogTitle sx={{ fontWeight: 800, color: 'text.primary', display: 'flex', alignItems: 'center', gap: 0.75 }}><FingerprintIcon sx={{ fontSize: 20, color: 'primary.main' }} /> Entrar com biometria?</DialogTitle>
        <DialogContent><Typography sx={{ color: 'text.secondary' }}>Ative a entrada por face/digital neste aparelho. Na próxima vez, você entra sem digitar senha — mais rápido e seguro.</Typography></DialogContent>
        <DialogActions>
          <Button onClick={declineBioOffer} sx={{ textTransform: 'none' }}>Agora não</Button>
          <GradientButton onClick={() => { BiometricService.enroll(token() || '', false); setBioOffer(false); }}>Ativar biometria</GradientButton>
        </DialogActions>
      </Dialog>
    </PageContainer>
  );
};
