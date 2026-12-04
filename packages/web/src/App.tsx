import { tealText } from './theme';
import { Admin, Resource, CustomRoutes, Layout, AppBar, TitlePortal, AppBarProps, useLogout, useLocale, useSetLocale, useRefresh, useNotify, useTranslate, useSidebarState, useStore, LoadingIndicator } from 'react-admin';
import { ConfirmDialogProvider } from './components/ConfirmDialog';
import { Route, useNavigate, useLocation, Navigate } from 'react-router-dom';
import { Activity, memo, useContext, useEffect, useMemo, useState, useRef, lazy, Suspense } from 'react';
import { MenuSyncContext, groupOpen, menuScrollFor, type GroupChoice } from './utils/menuPosition';
import { afterPaint, whenIdle, withThemeTransition } from './utils/snappy';
import { Capacitor } from '@capacitor/core';
import { Box, Typography, IconButton, Button, useMediaQuery, useTheme, MenuItem, Divider, ListItemIcon, ListItemText, Collapse, ListItemButton, Dialog, DialogTitle, DialogContent, DialogActions, Chip, SwipeableDrawer, Avatar, Stack, Link as MuiLink } from '@mui/material';
import LogoutIcon from '@mui/icons-material/Logout';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import CloseIcon from '@mui/icons-material/Close';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import MenuIcon from '@mui/icons-material/Menu';
// Menu V2 seção E — família Outlined consistente no AppMenu (audit navegação: peso visual
// irregular com filled misturado; Emergência≠Privacidade resolvem o ícone duplicado).
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import WarningAmberOutlinedIcon from '@mui/icons-material/WarningAmberOutlined';
import InsightsOutlinedIcon from '@mui/icons-material/InsightsOutlined';
import MonitorHeartOutlinedIcon from '@mui/icons-material/MonitorHeartOutlined';
import AccessibilityNewOutlinedIcon from '@mui/icons-material/AccessibilityNewOutlined';
import RestaurantOutlinedIcon from '@mui/icons-material/RestaurantOutlined';
import MedicationOutlinedIcon from '@mui/icons-material/MedicationOutlined';
import VaccinesOutlinedIcon from '@mui/icons-material/VaccinesOutlined';
import FavoriteBorderOutlinedIcon from '@mui/icons-material/FavoriteBorderOutlined';
import EventAvailableOutlinedIcon from '@mui/icons-material/EventAvailableOutlined';
import EmergencyOutlinedIcon from '@mui/icons-material/EmergencyOutlined';
import BoltOutlinedIcon from '@mui/icons-material/BoltOutlined';
import CardGiftcardOutlinedIcon from '@mui/icons-material/CardGiftcardOutlined';
import Diversity3OutlinedIcon from '@mui/icons-material/Diversity3Outlined';
import MedicalServicesOutlinedIcon from '@mui/icons-material/MedicalServicesOutlined';
import QuestionAnswerOutlinedIcon from '@mui/icons-material/QuestionAnswerOutlined';
import QrCode2OutlinedIcon from '@mui/icons-material/QrCode2Outlined';
import ManageAccountsOutlinedIcon from '@mui/icons-material/ManageAccountsOutlined';
import AccountCircleOutlinedIcon from '@mui/icons-material/AccountCircleOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import HealthAndSafetyOutlinedIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import WorkspacePremiumOutlinedIcon from '@mui/icons-material/WorkspacePremiumOutlined';
import AdminPanelSettingsOutlinedIcon from '@mui/icons-material/AdminPanelSettingsOutlined';
// Preparar consulta (evolução 03/12, VISIT): mesmo ícone do cartão "Preparar visita ao médico" da tela do exame.
import AssignmentTurnedInOutlinedIcon from '@mui/icons-material/AssignmentTurnedInOutlined';
import HelpOutlineOutlinedIcon from '@mui/icons-material/HelpOutlineOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import VideocamIcon from '@mui/icons-material/Videocam';
import { DrExame } from './components/DrExame';
import { FeedbackProvider } from './components/feedback/FeedbackProvider';
import { MascotPulse } from './components/MascotPulse';
import { dataProvider } from './dataProvider';
import { API_URL, token, photoUrlFor } from './config';
import { trackScreen } from './utils/screenTracker';
import { PatientSwitchFx } from './components/PatientSwitchFx';
import { HubTabs, hubRoutes } from './components/layout/HubTabs';
import { authProvider } from './authProvider';
import { useUpcomingTeleconsulta } from './hooks/useUpcomingTeleconsulta';
import { openTelemedicinaRoom } from './utils/telemedicina';
import { lightTheme, darkTheme, lightThemeLarge, darkThemeLarge } from './theme';
import { alpha } from '@mui/material/styles';
import { i18nProvider } from './i18n';
import { APP_BUILD_INFO } from './generated/buildInfo';
import { DashboardV2 as Dashboard } from './components/dashboard/DashboardV2';
// Dashboard v2 EMBUTIDO (ilha ReUI dentro do shell, com side-effects reais):
// ativo SÓ pra quem tem a flag dx.dashV2 (rollout dono → beta → todos).
const DashboardV2Embedded = lazy(() => import('./doctor-v2/DashboardV2Embedded').then(m => ({ default: m.DashboardV2Embedded })));
const FlagDashboard = () => {
  try {
    if (localStorage.getItem('dx.dashV2') === '1') {
      return <Suspense fallback={<PageSkeleton />}><DashboardV2Embedded /></Suspense>;
    }
  } catch { /* localStorage indisponível → dashboard clássico */ }
  return <Dashboard />;
};
import { ExamList } from './resources/Exams/ExamList';
import { ExamShow } from './resources/Exams/ExamShow';
import { ExamCreate } from './resources/Exams/ExamCreate';
import { PatientList, PatientEdit, PatientCreate } from './resources/Patients/Patients';
import { hapticLight, hapticNav } from './utils/haptic';
// Code splitting — páginas pesadas carregam sob demanda (bundle inicial menor)
const ChatPage = lazy(() => import('./pages/Chat').then(m => ({ default: m.ChatPage })));
const DoctorPortalPage = lazy(() => import('./pages/DoctorPortal').then(m => ({ default: m.DoctorPortalPage })));
// REMOVIDO 06/11 (dono): spikes de comparação da migração ReUI — doctor-v2 e
// dashboard-v2 eram protótipos internos, não deviam ser rotas acessíveis.
// Landing premium de aquisição de médicos (24/10): vende a FERRAMENTA (brief, transcrição,
// PIX) — NÃO marketplace. Callback OAuth Meet (#/para-medicos?meet=ok|erro) é repassado
// pro /doctor pela própria página ANTES de renderizar (ver ParaMedicos.tsx).
const ParaMedicosPage = lazy(() => import('./pages/ParaMedicos').then(m => ({ default: m.ParaMedicosPage })));
const LandingPage = lazy(() => import('./pages/Landing').then(m => ({ default: m.LandingPage })));
const FeaturesPage = lazy(() => import('./pages/Features').then(m => ({ default: m.FeaturesPage })));
const SportsLandingPage = lazy(() => import('./pages/SportsLanding').then(m => ({ default: m.SportsLandingPage })));
const RadarPublicoPage = lazy(() => import('./pages/RadarPublico').then(m => ({ default: m.RadarPublicoPage })));
const PlansPage = lazy(() => import('./pages/Plans').then(m => ({ default: m.PlansPage })));
const WalletPage = lazy(() => import('./pages/Wallet').then(m => ({ default: m.WalletPage })));
const InvitePage = lazy(() => import('./pages/Invite').then(m => ({ default: m.InvitePage })));
const RemindersPage = lazy(() => import('./pages/Reminders').then(m => ({ default: m.RemindersPage })));
const MinhasConsultasPage = lazy(() => import('./pages/MinhasConsultas').then(m => ({ default: m.MinhasConsultasPage })));
const QuestionsPage = lazy(() => import('./pages/Questions').then(m => ({ default: m.QuestionsPage })));
// Evolução 03/12 (VISIT): "Vou ao médico — preparar resumo" — resumo determinístico da véspera da consulta.
const PrepareConsultPage = lazy(() => import('./pages/PrepareConsult').then(m => ({ default: m.PrepareConsultPage })));
// Encontrar especialistas (§3, 28/10/26): busca no diretório próprio (zero integração paga).
const EncontrarEspecialistasPage = lazy(() => import('./pages/EncontrarEspecialistas').then(m => ({ default: m.EncontrarEspecialistasPage })));
const FaqPage = lazy(() => import('./pages/Faq').then(m => ({ default: m.FaqPage })));
// Showcase ReUI × Dr. Exame (04/11): maquete interativa dos padrões ReUI portados a MUI.
// Rota pública (noLayout) + item de menu — dados 100% fictícios, sem API.
const HowWeValidatePage = lazy(() => import('./pages/HowWeValidate').then(m => ({ default: m.HowWeValidatePage })));
const BodyCompositionPage = lazy(() => import('./pages/BodyComposition').then(m => ({ default: m.BodyCompositionPage })));
const FoodGuidePage = lazy(() => import('./pages/FoodGuide').then(m => ({ default: m.FoodGuidePage })));
const MedicationsPage = lazy(() => import('./pages/Medications').then(m => ({ default: m.MedicationsPage })));
const MeasurementHistoryPage = lazy(() => import('./pages/MeasurementHistory').then(m => ({ default: m.MeasurementHistoryPage })));
const SaudeMentalPage = lazy(() => import('./pages/SaudeMental').then(m => ({ default: m.SaudeMentalPage })));
const SinaisPage = lazy(() => import('./pages/Sinais').then(m => ({ default: m.SinaisPage })));
const RadarHormonalPage = lazy(() => import('./pages/RadarHormonal'));
const CanetasDosesPage = lazy(() => import('./pages/CanetasDoses'));
const CalculadoraCanetasPage = lazy(() => import('./pages/CalculadoraCanetas').then(m => ({ default: m.CalculadoraCanetasPage })));
// Teleconsulta LiveKit (F2) — página imersiva (fora do AppLayout, sem bottom-nav).
const TeleconsultaPage = lazy(() => import('./pages/Teleconsulta').then(m => ({ default: m.TeleconsultaPage })));
import { NotFoundPage } from './pages/NotFound';
import { LoginPage, RegisterPage, ResetPage } from './pages/Auth';
import { InviteLandingPage } from './pages/InviteLanding';
import { DoctorInviteLandingPage } from './pages/DoctorInviteLanding';
import { TermsPage } from './pages/Terms';
import { PatientSwitcher } from './components/PatientSwitcher';
import { CreditsChip } from './components/CreditsChip';
import { ArrowLeft, Menu as MenuLucide, Search } from 'lucide-react';
import { HeaderIconButton, HeaderWordmark } from '@/components/reui/app-header';
import { HormoneRadarIcon } from '@/components/reui/icons';
import { InjectorPenIcon } from '@/components/glp1/icons';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { BootSplash } from './components/BootSplash';
import { SplashIntro, pickSplashMode, SPLASH_HOLD_MS } from './components/SplashIntro';
import { AppCrashPage } from './components/AppCrashPage';
import { MobileBottomNav } from './components/MobileBottomNav';
import { ExamCreateFab } from './components/ExamCreateFab';
import { BiometricGate } from './components/BiometricGate';
import { DrawerProvider, useAppDrawer } from './components/drawerState';
import { readsOf, useReadsDivisor } from './utils/creditsLabel';
import { NudgeQueueProvider } from './hooks/useNudgeQueue';
import { ForceUpdate } from './components/ForceUpdate';
import { checkAppUpdate, checkPlayUpdate } from './utils/version';
import { closeTopModal, decideBackAction, topBarBackAction } from './utils/backNavigation';
import { NotificationBell } from './components/NotificationBell';
import { NotificationPopup } from './components/NotificationPopup';
import { OfflineBanner } from './components/OfflineBanner';
import { initDeepLinks } from './utils/deepLinks';
import { initShareTarget } from './utils/shareTarget';
import { Onboarding } from './components/Onboarding';
import { WhatsNew } from './components/WhatsNew';
import { PageSkeleton } from './components/PageSkeleton';
// Evolução 03/12 (NAV): busca do app (folha inferior) + favoritos no topo do menu "Mais".
import { GlobalSearch, openGlobalSearch } from './components/GlobalSearch';
import { MenuFavorites } from './components/MenuFavorites';
import { ScrollToTopOnNavigate } from './components/ScrollToTopOnNavigate';
import { CompleteProfileModal } from './components/CompleteProfileModal';
import { GoalQuiz } from './components/GoalQuiz';
import { Motd } from './components/Motd';
import { CreditRewardFx } from './components/CreditRewardFx';
import { CelebrateFx } from './components/CelebrateFx';
import { useCredits } from './hooks/useCredits';
import { InsufficientCreditsDialog } from './components/InsufficientCreditsDialog';
import TravelExploreRoundedIcon from '@mui/icons-material/TravelExploreRounded';
import SupportAgentOutlinedIcon from '@mui/icons-material/SupportAgentOutlined';
const ApiDocsPage = lazy(() => import('./pages/ApiDocs').then(m => ({ default: m.ApiDocsPage })));

const TrendsPage = lazy(() => import('./pages/Trends').then(m => ({ default: m.TrendsPage })));

const MeasurementsPage = lazy(() => import('./pages/Measurements').then(m => ({ default: m.MeasurementsPage })));

const VaccinesPage = lazy(() => import('./pages/Vaccines').then(m => ({ default: m.VaccinesPage })));

const EmergencyCardPage = lazy(() => import('./pages/EmergencyCard').then(m => ({ default: m.EmergencyCardPage })));
const DiarioPage = lazy(() => import('./pages/Diario').then(m => ({ default: m.DiarioPage })));
const EmergencyPublicPage = lazy(() => import('./pages/EmergencyPublic').then(m => ({ default: m.EmergencyPublicPage })));
// Frente LINK (03/12/26): "Mostrar na consulta" (paciente), ficha pública por link+PIN e convite pelo QR do médico.
const ConsultLinkPage = lazy(() => import('./pages/ConsultLinkPage').then(m => ({ default: m.ConsultLinkPage })));
const PublicConsultPage = lazy(() => import('./pages/PublicConsultPage').then(m => ({ default: m.PublicConsultPage })));
const DoctorInviteAcceptPage = lazy(() => import('./pages/DoctorInviteAcceptPage').then(m => ({ default: m.DoctorInviteAcceptPage })));
const DoctorInviteGatePage = lazy(() => import('./pages/DoctorInviteAcceptPage').then(m => ({ default: m.DoctorInviteGatePage })));

const TimelinePage = lazy(() => import('./pages/Timeline').then(m => ({ default: m.TimelinePage })));

const ExpensesPage = lazy(() => import('./pages/Expenses').then(m => ({ default: m.ExpensesPage })));

const EvolutionPage = lazy(() => import('./pages/Evolution').then(m => ({ default: m.EvolutionPage })));

const FamilyPage = lazy(() => import('./pages/Family').then(m => ({ default: m.FamilyPage })));

// 26/11: /relatorio passou a ser o "Panorama da sua saúde"; o relatório consolidado virou seção dela.
const PanoramaPage = lazy(() => import('./pages/PanoramaPage').then(m => ({ default: m.PanoramaPage })));

const ValoresAlteradosPage = lazy(() => import('./pages/ValoresAlterados').then(m => ({ default: m.ValoresAlteradosPage })));

const ProfilePage = lazy(() => import('./pages/Profile').then(m => ({ default: m.ProfilePage })));

const SecurityPage = lazy(() => import('./pages/Security').then(m => ({ default: m.SecurityPage })));

const PrivacyPage = lazy(() => import('./pages/Privacy').then(m => ({ default: m.PrivacyPage })));

const NotificationsPage = lazy(() => import('./pages/Notifications').then(m => ({ default: m.NotificationsPage })));

const MedicosPage = lazy(() => import('./pages/Medicos').then(m => ({ default: m.MedicosPage })));

const SupportPage = lazy(() => import('./pages/Support').then(m => ({ default: m.SupportPage })));

const ApiPanelPage = lazy(() => import('./pages/ApiPanel').then(m => ({ default: m.ApiPanelPage })));

const ConquistasPage = lazy(() => import('./pages/Conquistas').then(m => ({ default: m.ConquistasPage })));

const AdminPage = lazy(() => import('./pages/admin').then(m => ({ default: m.AdminPage })));
import { initPush } from './push';
import { syncCreditCosts } from './components/CreditBadge';

// AppBar premium: esquerda = ☰/Voltar + MARCA OFICIAL (robô Dr.Exame integrado, preenche o gap que
// ficava vazio); direita = 🔔 + avatar (menu ÚNICO: dependentes, tema, idioma, sair). Sem ⋮ separado
// e sem refresh duplicado (atualizar = arrastar a tela / pull-to-refresh).
const CustomAppBar = (props: AppBarProps) => {
  useReuiThemeSync();
  const theme = useTheme();
  const isDesktop = useMediaQuery(theme.breakpoints.up('sm'));
  const isDark = theme.palette.mode === 'dark';
  // Abaixo de 480px o nome some e fica só o ícone. Medido: com o nome, sobravam 85px para o saldo
  // em telas de 412px e ele precisa de 102px, então aparecia cortado ("4…", caso real num Motorola).
  // O saldo é informação; o nome ao lado do ícone é enfeite.
  const showWordmark = useMediaQuery(theme.breakpoints.up(480));
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const canBack = !isDesktop && pathname !== '/';
  const { openDrawer } = useAppDrawer();
  // SETA "←" DO TOPO = MESMA REGRA DO GESTO VOLTAR DO ANDROID (evolução 03/12, NAV,
  // utils/backNavigation.ts): só volta quando existe tela anterior DE VERDADE no app (idx do
  // react-router > 0); sem histórico (deep link, reload, endereço digitado) vai para a Home em vez
  // de sair do app. Antes era `window.history.length > 1` — que só cresce: depois da 1ª navegação a
  // seta mandava navigate(-1) no índice 0 e a pessoa caía fora do app no navegador.
  const goBack = () => {
    hapticLight();
    const action = topBarBackAction({
      historyState: window.history.state as { idx?: number } | null,
      pathname,
      inAppStackLength: inAppStack.length,
    });
    if (action === 'back') navigate(-1);
    else navigate('/', { replace: true }); // "home": a Home substitui a entrada sem histórico (Voltar dali não quica de volta)
  };
  const tele = useUpcomingTeleconsulta();

  const [patientName, setPatientName] = useState('Edmilson');
  useEffect(() => {
    const update = () => {
      try {
        const u = typeof localStorage !== 'undefined' ? localStorage.getItem('user') : null;
        const parsed = u ? JSON.parse(u) : null;
        setPatientName(parsed?.name || parsed?.fullName || 'Paciente');
      } catch { }
    };
    update();
    window.addEventListener('storage', update);
    window.addEventListener('userChanged', update);
    return () => {
      window.removeEventListener('storage', update);
      window.removeEventListener('userChanged', update);
    };
  }, []);

  return (
    <AppBar
      {...props}
      userMenu={false}
      toolbar={isDesktop ? <LoadingIndicator /> : <span />}
      sx={{
        // Vidro de verdade: translúcido quando o WebView desfoca; quase opaco quando não.
        bgcolor: CAN_BLUR ? (isDark ? 'rgba(15, 24, 24, 0.68)' : 'rgba(255, 255, 255, 0.70)') : (isDark ? 'rgba(15, 24, 24, 0.96)' : 'rgba(255, 255, 255, 0.97)'),
        backdropFilter: 'blur(24px) saturate(180%)',
        WebkitBackdropFilter: 'blur(24px) saturate(180%)',
        // Header limpo (padrão ReUI navbar): só uma linha inferior ultra suave, sem sombra,
        // e mais respiro vertical/horizontal.
        borderBottom: '1px solid',
        borderColor: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.06)',
        boxShadow: 'none',
        color: 'text.primary',
        px: { xs: 1, sm: 3 },
        '& .MuiToolbar-root': { minHeight: { xs: 60, sm: 64 }, gap: 0.5 },
      }}
    >
      {!isDesktop && (
        canBack ? (
          <HeaderIconButton label="Voltar" onClick={goBack}>
            <ArrowLeft aria-hidden="true" />
          </HeaderIconButton>
        ) : (
          <HeaderIconButton label="Menu" onClick={openDrawer}>
            <MenuLucide aria-hidden="true" />
          </HeaderIconButton>
        )
      )}
      {!isDesktop && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0, ml: 0.25 }}>
          <Box sx={{
            width: 32, height: 32, borderRadius: '10px', flexShrink: 0, display: 'grid', placeItems: 'center',
            background: 'linear-gradient(135deg,#20b2aa 0%,#178f89 100%)', overflow: 'hidden'
          }}>
            <DrExame size={24} sx={{ borderRadius: '22%' }} />
          </Box>
          {showWordmark && (
            <HeaderWordmark>Dr. Exame</HeaderWordmark>
          )}
        </Box>
      )}
      {isDesktop && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, minWidth: 0, py: 0.5 }}>
          <Box sx={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <TitlePortal />
            </Box>
            <Typography variant="caption" sx={{ color: 'text.secondary', fontSize: 11.5, fontWeight: 500, lineHeight: 1.2 }}>
              {new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })} · dados de {patientName} (titular)
            </Typography>
          </Box>
        </Box>
      )}
      {/* Centro: selo de leituras (no desktop encosta à direita, junto das ações). */}
      <Box sx={{
        flex: 1, minWidth: 0, display: 'flex', justifyContent: { xs: 'center', sm: 'flex-end' }, px: 0.5,
        // O selo mede o espaço que SOBROU no cabeçalho: se não couber "4 leituras", mostra só "4".
        containerType: 'inline-size',
        '& .dx-reads-short': { display: 'none' },
        '@container (max-width: 113.95px)': { '& .dx-reads-long': { display: 'none' }, '& .dx-reads-short': { display: 'inline' } },
      }}>
        <CreditsChip />
      </Box>
      {/* Lado direito do header: SEMPRE fixo e estável — nunca empurra o avatar ou o sino pra fora */}
      <Stack direction="row" alignItems="center" spacing={{ xs: 0.25, sm: 1 }} sx={{ flexShrink: 0 }}>
        {/* No desktop, pílula compacta de Teleconsulta Viva / Hoje */}
        {isDesktop && tele.isLive && tele.item && (
          <Button
            size="small"
            variant="contained"
            onClick={() => {
              if (tele.item?.linkUrl) void openTelemedicinaRoom(tele.item.linkUrl);
              else navigate(`/teleconsulta/${tele.item?.id}`);
            }}
            startIcon={<Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: '#fff', boxShadow: '0 0 0 3px rgba(255,255,255,0.4)', animation: 'dxPulseLive 1.6s infinite' }} />}
            sx={{
              borderRadius: '999px',
              bgcolor: '#b91c1c',
              color: '#fff',
              fontSize: 12,
              fontWeight: 800,
              textTransform: 'none',
              px: 1.5,
              height: 32,
              boxShadow: '0 4px 14px rgba(185,28,28,.4)',
              '&:hover': { bgcolor: '#991b1b' },
              '@keyframes dxPulseLive': {
                '0%': { transform: 'scale(0.8)', opacity: 1 },
                '100%': { transform: 'scale(2.2)', opacity: 0 },
              },
            }}
          >
            Entrar na consulta
          </Button>
        )}
        {isDesktop && tele.isToday && !tele.isLive && tele.item && (
          <Chip
            size="small"
            icon={<VideocamIcon sx={{ fontSize: 16, color: '#20b2aa !important' }} />}
            label={`Consulta ${tele.startsInText || 'hoje'}`}
            onClick={() => navigate('/lembretes?tab=consultas')}
            clickable
            sx={{
              height: 30,
              borderRadius: '999px',
              bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(32,178,170,.18)' : 'rgba(32,178,170,.08)',
              color: (t) => t.palette.mode === 'dark' ? '#5fc9c3' : '#0d9488',
              border: '1px solid',
              borderColor: 'rgba(32,178,170,.3)',
              fontWeight: 700,
              fontSize: 12,
              '&:hover': { bgcolor: 'rgba(32,178,170,.18)' },
            }}
          />
        )}
        <NotificationBell />
        <PatientSwitcher />
      </Stack>
      {/* 402 de qualquer feature de IA → dialog animado com o pack mais barato (portal). */}
      <InsufficientCreditsDialog />
    </AppBar>
  );
};

// Rota ativa? ('/' é exato; o resto é startsWith p/ cobrir sub-rotas)
const routeMatches = (route: string, pathname: string) => (route === '/' ? pathname === '/' : pathname.startsWith(route));

// ——— Menu "vidro premium" (direção A aprovada no mock; base visual: bloco ReUI app-shell-31) ———
// Aro de luz das superfícies translúcidas: claro = rim forte top-left; escuro = só um fio de
// brilho (mais que isso e cada pílula "acende como neon", regra do próprio bloco original).
const glassRim = (dark: boolean) => dark
  ? 'inset 1px 1px 0 rgba(255,255,255,0.12), inset -1px -1px 0 rgba(255,255,255,0.04)'
  : 'inset 1px 1px 0 rgba(255,255,255,0.95), inset -1px -1px 0 rgba(255,255,255,0.55)';
// WebView sem backdrop-filter (APK antigo)? → fundo quase opaco no lugar do vidro.
const CAN_BLUR = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' &&
  (CSS.supports('backdrop-filter', 'blur(1px)') || CSS.supports('-webkit-backdrop-filter', 'blur(1px)'));

// Seção COLAPSÁVEL do menu (acordeão) estilo Consultório Premium (Direção A):
// Header discreto e elegante com chip de ícone e chevron suave, contrastando sobre o rail profundo.
const MenuSectionAccordion = ({
  title,
  icon,
  children,
  routes,
  badge,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  routes: string[];
  badge?: string;
}) => {
  const { pathname } = useLocation();
  const { epoch, syncing } = useContext(MenuSyncContext);
  const [choice, setChoice] = useState<GroupChoice>(null);
  const hasActiveChild = routes.some((r) => routeMatches(r, pathname));
  // ONDE EU ESTOU (27/11/26): antes, todo grupo ABERTO ganhava o destaque teal — com dois ou três
  // abertos, nada dizia qual era o da tela atual. Agora o destaque (`here`) é só do grupo que
  // contém a tela aberta; grupo aberto por curiosidade fica neutro. E a cada abertura do menu só
  // o grupo atual vem aberto (utils/menuPosition.ts).
  const here = hasActiveChild;
  const open = groupOpen(choice, epoch, hasActiveChild);

  return (
    <Box sx={{ mb: 0.5 }}>
      <ListItemButton
        onClick={() => setChoice({ epoch, current: hasActiveChild, open: !open })}
        aria-expanded={open}
        data-here={here ? 'true' : undefined}
        sx={{
          borderRadius: '16px',
          m: '3px 8px',
          pl: 1,
          pr: 1,
          minHeight: 48,
          bgcolor: (t) => {
            const isDark = t.palette.mode === 'dark';
            if (here) return isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.94)';
            return 'transparent';
          },
          boxShadow: (t) => {
            const isDark = t.palette.mode === 'dark';
            if (!here) return 'none';
            return isDark
              ? 'inset 1px 1px 0 rgba(255,255,255,0.14), 0 10px 22px -12px rgba(0,0,0,0.6)'
              : 'inset 0 0 0 1px rgba(32,178,170,0.25), inset 1px 1px 0 #fff, 0 10px 22px -12px rgba(15,90,86,0.35)';
          },
          transition: 'all .2s ease',
          '&:hover': {
            bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.06)' : 'rgba(255, 255, 255, 0.7)',
            boxShadow: (t) => glassRim(t.palette.mode === 'dark'),
          },
        }}
      >
        <Box
          component="span"
          sx={{
            width: 34,
            height: 34,
            borderRadius: '11px',
            mr: 1.5,
            flexShrink: 0,
            display: 'grid',
            placeItems: 'center',
            background: here ? 'linear-gradient(135deg, #20b2aa, #178f89)' : (t) => t.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.06)' : 'rgba(255, 255, 255, 0.72)',
            color: here ? '#fff' : (t) => t.palette.mode === 'dark' ? '#7fe0d9' : '#0e6f69',
            boxShadow: here
              ? 'inset 1px 1px 0 rgba(255,255,255,0.35), 0 8px 16px -6px rgba(23,143,137,0.6)'
              : (t) => `inset 0 0 0 1px rgba(32,178,170,${t.palette.mode === 'dark' ? 0.3 : 0.22})`,
            transition: 'all .2s ease',
            '& svg': { fontSize: 18 },
          }}
        >
          {icon}
        </Box>
        <ListItemText
          primary={title}
          sx={{ flex: '1 1 auto', minWidth: 0, mr: 0.5, my: 0 }}
          primaryTypographyProps={{
            fontSize: 14,
            fontWeight: here ? 700 : 600,
            letterSpacing: '0.01em',
            noWrap: true,
            sx: {
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              color: (t) => {
                const isDark = t.palette.mode === 'dark';
                if (here) return isDark ? '#8ff0e8' : '#0b5c57';
                return isDark ? 'rgba(241, 245, 249, 0.9)' : '#1f2d2d';
              },
            },
          }}
        />
        {badge && (
          <Chip
            size="small"
            label={badge}
            sx={{
              mr: 0.5,
              height: 20,
              flexShrink: 0,
              fontSize: 10,
              fontWeight: 800,
              whiteSpace: 'nowrap',
              bgcolor: badge === 'ao vivo' ? '#ef4444' : badge === 'hoje' ? 'rgba(245, 158, 11, 0.16)' : 'rgba(13, 148, 136, 0.14)',
              color: badge === 'ao vivo' ? '#ffffff' : badge === 'hoje' ? '#d97706' : '#0d9488',
              borderRadius: '99px',
              border: badge === 'ao vivo' ? 'none' : '1px solid',
              borderColor: badge === 'hoje' ? 'rgba(245, 158, 11, 0.3)' : 'rgba(13, 148, 136, 0.25)',
              '& .MuiChip-label': {
                px: 0.8,
                py: 0,
                whiteSpace: 'nowrap',
                lineHeight: 1,
                overflow: 'visible',
              },
            }}
          />
        )}
        <ExpandMoreIcon
          sx={{
            flexShrink: 0,
            transform: open ? 'rotate(0deg)' : 'rotate(-90deg)',
            transition: 'transform .25s cubic-bezier(.34,1.56,.64,1)',
            color: (t) => (open ? '#0d9488' : t.palette.mode === 'dark' ? 'rgba(241, 245, 249, 0.45)' : '#94a3b8'),
            fontSize: 18,
          }}
        />
      </ListItemButton>
      <Collapse in={open} timeout={syncing ? 0 : 280} easing="cubic-bezier(.34,1.56,.64,1)" sx={{ pb: 0.25 }}>
        <Box
          sx={{
            ml: '12px',
            pl: 0.75,
            borderLeft: '2px solid rgba(13, 148, 136, 0.22)',
          }}
        >
          {children}
        </Box>
      </Collapse>
    </Box>
  );
};

// Item de navegação Dr. Exame:
// Ativo = fundo translúcido teal, texto destacado, acento lateral indicador na cor oficial #0d9488.
const NavItem = ({
  to,
  primaryText,
  icon,
  badge,
  isSos,
  tile,
  dot,
  also,
}: {
  to: string;
  primaryText: string;
  icon: React.ReactNode;
  highlight?: boolean;
  badge?: string;
  isSos?: boolean;
  /** Item de topo no estilo "azulejo" do mock A (ícone em tile 34px, pílula elevada quando ativo). */
  tile?: boolean;
  /** Ponto teal sutil (novidade discreta) — no lugar de mais uma pílula "Novo". */
  dot?: boolean;
  /** Rotas irmãs (abas da mesma família): o item fica aceso em qualquer uma delas. */
  also?: string[];
}) => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const active = to === '/' ? pathname === '/' : pathname.startsWith(to) || !!also?.some((r) => pathname.startsWith(r));

  const go = () => {
    hapticNav();
    // O menu começa a fechar NA HORA; a tela nova (trabalho pesado) começa no quadro seguinte,
    // com a animação de fechar já rodando — antes as duas coisas travavam juntas.
    window.dispatchEvent(new CustomEvent('app:closeDrawer'));
    afterPaint(() => navigate(to));
  };

  if (isSos) {
    // Cartão de emergência FIXO no rodapé do menu (30/11/26): sempre à mão, mesmo com a sanfona
    // "Rotina de saúde" fechada. Vermelho suave (não grita) + selo SOS; 48px de toque.
    return (
      <ListItemButton
        onClick={go}
        selected={active}
        aria-current={active ? 'page' : undefined}
        aria-label="Cartão de emergência (SOS)"
        sx={{
          borderRadius: '14px',
          m: '0 8px',
          py: 0.75,
          px: 1.25,
          minHeight: 48,
          border: '1px solid',
          borderColor: (t) => t.palette.mode === 'dark' ? 'rgba(248,113,113,0.32)' : 'rgba(225,29,72,0.18)',
          bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(127,29,29,0.28) !important' : 'rgba(255,241,242,0.9) !important',
          color: (t) => t.palette.mode === 'dark' ? '#fecdd3' : '#9f1239',
          transition: 'background-color .15s ease',
          '@media (hover: hover)': {
            '&:hover': { bgcolor: (t: any) => t.palette.mode === 'dark' ? 'rgba(127,29,29,0.42) !important' : 'rgba(255,228,230,1) !important' },
          },
        }}
      >
        <ListItemIcon sx={{ minWidth: 32, color: (t) => t.palette.mode === 'dark' ? '#fb7185' : '#e11d48', '& svg': { fontSize: 20 } }}>
          {icon}
        </ListItemIcon>
        <ListItemText
          primary={primaryText}
          primaryTypographyProps={{ fontSize: 13.5, fontWeight: 650, color: 'inherit', noWrap: true }}
          sx={{ minWidth: 0, my: 0, mr: 0.75 }}
        />
        <Chip
          size="small"
          label="SOS"
          sx={{
            height: 20, flexShrink: 0, fontSize: 10, fontWeight: 800, borderRadius: '99px',
            bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(244,63,94,0.18)' : '#fff1f2',
            color: (t) => t.palette.mode === 'dark' ? '#fecdd3' : '#be123c',
            border: '1px solid', borderColor: (t) => t.palette.mode === 'dark' ? 'rgba(244,63,94,0.4)' : '#fecdd3',
            '& .MuiChip-label': { px: 0.8, py: 0, lineHeight: 1 },
          }}
        />
      </ListItemButton>
    );
  }

  if (tile) {
    // Azulejo de topo (mock A): ícone num tile 34px com anel teal; ativo = pílula clara elevada
    // com aro de luz (o aro + tile em gradiente marcam o ativo — sem barra lateral aqui).
    return (
      <ListItemButton
        onClick={go}
        selected={active}
      aria-current={active ? 'page' : undefined}
        sx={{
          borderRadius: '16px',
          m: '3px 8px',
          py: 0.6,
          pl: 1,
          pr: 1.25,
          minHeight: 48,
          transition: 'all .15s ease',
          color: (t) => {
            const d = t.palette.mode === 'dark';
            if (active) return d ? '#8ff0e8' : '#0b5c57';
            return d ? 'rgba(241,245,249,0.9)' : '#1f2d2d';
          },
          ...(active
            ? {
              bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(255,255,255,0.08) !important' : 'rgba(255,255,255,0.94) !important',
              boxShadow: (t) => t.palette.mode === 'dark'
                ? 'inset 1px 1px 0 rgba(255,255,255,0.14), 0 10px 22px -12px rgba(0,0,0,0.6)'
                : 'inset 0 0 0 1px rgba(32,178,170,0.25), inset 1px 1px 0 #fff, 0 10px 22px -12px rgba(15,90,86,0.45)',
            }
            : {
              bgcolor: 'transparent',
              '&:hover': {
                bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.7)',
                boxShadow: (t) => glassRim(t.palette.mode === 'dark'),
              },
            }),
        }}
      >
        <Box component="span" sx={{
          width: 34, height: 34, mr: 1.5, flexShrink: 0, borderRadius: '11px', display: 'grid', placeItems: 'center',
          transition: 'all .2s ease',
          background: active
            ? 'linear-gradient(135deg, #20b2aa, #178f89)'
            : (t: any) => t.palette.mode === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.72)',
          color: active ? '#fff' : (t: any) => t.palette.mode === 'dark' ? '#7fe0d9' : '#0e6f69',
          boxShadow: active
            ? 'inset 1px 1px 0 rgba(255,255,255,0.35), 0 8px 16px -6px rgba(23,143,137,0.6)'
            : (t: any) => `inset 0 0 0 1px rgba(32,178,170,${t.palette.mode === 'dark' ? 0.3 : 0.22})`,
          '& svg': { fontSize: 18 },
        }}>
          {icon}
        </Box>
        <ListItemText
          primary={primaryText}
          primaryTypographyProps={{ fontSize: 14, fontWeight: active ? 700 : 500, color: 'inherit', noWrap: true }}
          sx={{ minWidth: 0, mr: 0.75, my: 0 }}
        />
        {badge && (
          <Chip
            size="small"
            label={badge}
            sx={{
              height: 21, flexShrink: 0, fontSize: 11, fontWeight: 700, borderRadius: '99px',
              bgcolor: badge === 'ao vivo' ? '#ef4444' : badge === 'hoje' ? 'rgba(245, 158, 11, 0.16)' : 'rgba(13, 148, 136, 0.14)',
              color: badge === 'ao vivo' ? '#ffffff' : badge === 'hoje' ? '#d97706' : '#0d9488',
              border: badge === 'ao vivo' ? 'none' : '1px solid',
              borderColor: badge === 'hoje' ? 'rgba(245, 158, 11, 0.3)' : 'rgba(13, 148, 136, 0.25)',
              '& .MuiChip-label': { px: 0.8, py: 0, lineHeight: 1 },
            }}
          />
        )}
      </ListItemButton>
    );
  }

  return (
    <ListItemButton
      onClick={go}
      selected={active}
      aria-current={active ? 'page' : undefined}
      sx={{
        borderRadius: '12px',
        m: '2px 8px',
        py: 0.65,
        pl: 1.25,
        pr: 1,
        minHeight: 44,
        flex: '0 0 auto',
        transition: 'all .15s ease, transform .15s ease',
        color: (t) => {
          const isDark = t.palette.mode === 'dark';
          if (active) return isDark ? '#2dd4bf' : '#0f766e';
          return isDark ? 'rgba(241, 245, 249, 0.78)' : '#334155';
        },
        // Ativo (30/11/26): fundo teal suave + barra à esquerda + texto semibold + ícone teal.
        // Sem sombra (sombra é só do que flutua) e sem o "• AQUI" — a barra já diz onde estou.
        borderLeft: active ? '4px solid #0d9488' : '4px solid transparent',
        ...(active
          ? {
            bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(13, 148, 136, 0.18) !important' : 'rgba(13, 148, 136, 0.09) !important',
          }
          : {
            bgcolor: 'transparent',
            '&:hover': {
              bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.06)' : 'rgba(13, 148, 136, 0.05)',
              color: (t) => t.palette.mode === 'dark' ? '#ffffff' : '#0f766e',
              transform: 'translateX(3px)',
            },
          }),
      }}
    >
      <ListItemIcon
        sx={{
          minWidth: 30,
          color: (t) => {
            const isDark = t.palette.mode === 'dark';
            // Inativo: TODOS na mesma cor neutra (antes metade teal via highlight, metade cinza).
            if (active) return isDark ? '#2dd4bf' : '#0d9488';
            return isDark ? 'rgba(241, 245, 249, 0.55)' : '#64748b';
          },
          '& svg': { fontSize: 19 },
        }}
      >
        {icon}
      </ListItemIcon>
      <ListItemText
        primary={primaryText}
        primaryTypographyProps={{
          fontSize: 13,
          fontWeight: active ? 650 : 500,
          color: 'inherit',
          noWrap: true,
        }}
        sx={{ minWidth: 0, mr: 0.75, my: 0 }}
      />
      {badge && (
        <Chip
          size="small"
          label={badge}
          sx={{
            height: 20,
            flexShrink: 0,
            whiteSpace: 'nowrap',
            fontSize: 10,
            fontWeight: 800,
            bgcolor: badge === 'ao vivo' ? '#ef4444' : badge === 'hoje' ? 'rgba(245, 158, 11, 0.16)' : 'rgba(13, 148, 136, 0.14)',
            color: badge === 'ao vivo' ? '#ffffff' : badge === 'hoje' ? '#d97706' : '#0d9488',
            borderRadius: '99px',
            border: badge === 'ao vivo' ? 'none' : '1px solid',
            borderColor: badge === 'hoje' ? 'rgba(245, 158, 11, 0.3)' : 'rgba(13, 148, 136, 0.25)',
            mr: 0.5,
            '& .MuiChip-label': {
              px: 0.8,
              py: 0,
              whiteSpace: 'nowrap',
              lineHeight: 1,
              overflow: 'visible',
            },
          }}
        />
      )}
      {dot && !badge && (
        <Box component="span" aria-label="novidade" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: '#14b8a6', flexShrink: 0, mr: 0.75 }} />
      )}
      {!active && (
        <ChevronRightIcon
          sx={{
            fontSize: 17,
            flexShrink: 0,
            color: (t) => t.palette.mode === 'dark' ? 'rgba(241,245,249,0.3)' : '#94a3b8',
            opacity: 0.6,
          }}
        />
      )}
    </ListItemButton>
  );
};

// Card de perfil do usuário — perfeitamente harmonizado com a sidebar de Consultório
/** Rótulo de seção do menu (mock-nav-menu-redesign ②④): SAÚDE / SUPORTE. Só texto, ~26px. */
const MenuSectionLabel = ({ children }: { children: React.ReactNode }) => (
  <Typography
    component="div"
    sx={{
      px: 2.25, pt: 1.25, pb: 0.25,
      fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase',
      color: (t) => (t.palette.mode === 'dark' ? 'rgba(241,245,249,0.5)' : '#64748b'),
      userSelect: 'none',
      pointerEvents: 'none',
    }}
  >
    {children}
  </Typography>
);

/** Sub-rótulo dentro de um acordeão (Créditos / Proteção). Só texto, sem clique. */
const MenuSubLabel = ({ children }: { children: React.ReactNode }) => (
  <Typography
    component="div"
    sx={{
      px: 1.5, pt: 0.9, pb: 0.15, fontSize: 10.5, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase',
      color: (t) => (t.palette.mode === 'dark' ? 'rgba(241,245,249,0.45)' : '#64748b'), userSelect: 'none', pointerEvents: 'none',
    }}
  >
    {children}
  </Typography>
);

/** Rodapé fixo do menu com o Cartão de emergência. `sticky` = dentro de um container que
 *  rola (sidebar do desktop); no drawer do celular ele fica FORA da área que rola. */
const EmergencyMenuFooter = ({ sticky }: { sticky?: boolean }) => (
  <Box sx={{
    flexShrink: 0, pt: 1, pb: sticky ? 1 : 'calc(10px + env(safe-area-inset-bottom, 0px))',
    borderTop: '1px solid', borderColor: (t) => t.palette.mode === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(226,232,240,0.8)',
    ...(sticky ? {
      position: 'sticky', bottom: 0, zIndex: 2, mt: 'auto',
      bgcolor: (t) => alpha(t.palette.background.paper, 0.96),
    } : {}),
  }}>
    <NavItem to="/emergencia" primaryText="Cartão de emergência" icon={<EmergencyOutlinedIcon />} isSos />
  </Box>
);

/**
 * Família como pílula roxa compacta (mock-nav-menu-redesign ③): nome + sublinha e
 * "+ Adicionar" (abre /familia?novo=1). Mantém ListItemButton (haptic, foco, ripple, 48px+).
 */
const FamilyMenuPill = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const active = pathname.startsWith('/familia');
  const go = (target = '/familia') => {
    hapticNav();
    window.dispatchEvent(new CustomEvent('app:closeDrawer'));
    navigate(target);
  };
  return (
    <ListItemButton
      onClick={() => go('/familia')}
      selected={active}
      aria-current={active ? 'page' : undefined}
      sx={{
        m: '4px 8px', px: 1.25, py: 0.75, minHeight: 52, borderRadius: '16px', gap: 1.25,
        bgcolor: (t) => (t.palette.mode === 'dark' ? 'rgba(167,139,250,0.10)' : 'rgba(124,58,237,0.07)'),
        border: '1px solid',
        borderColor: (t) => (t.palette.mode === 'dark' ? 'rgba(167,139,250,0.24)' : 'rgba(124,58,237,0.18)'),
        transition: 'background-color .15s ease',
        '&:hover, &.Mui-selected, &.Mui-selected:hover': {
          bgcolor: (t) => (t.palette.mode === 'dark' ? 'rgba(167,139,250,0.16)' : 'rgba(124,58,237,0.12)'),
        },
      }}
    >
      <Box component="span" sx={{
        width: 34, height: 34, borderRadius: '11px', flexShrink: 0, display: 'grid', placeItems: 'center',
        bgcolor: (t) => (t.palette.mode === 'dark' ? 'rgba(167,139,250,0.16)' : 'rgba(124,58,237,0.11)'),
        color: (t) => (t.palette.mode === 'dark' ? '#c4b5fd' : '#7c3aed'),
        boxShadow: (t) => `inset 0 0 0 1px ${t.palette.mode === 'dark' ? 'rgba(167,139,250,0.3)' : 'rgba(124,58,237,0.18)'}`,
        '& svg': { fontSize: 20 },
      }}>
        <Diversity3OutlinedIcon />
      </Box>
      <ListItemText
        sx={{ my: 0, minWidth: 0 }}
        primary="Família"
        secondary="Dependentes e perfis"
        primaryTypographyProps={{ fontSize: 14, fontWeight: active ? 700 : 600, noWrap: true, sx: { color: (t: any) => (t.palette.mode === 'dark' ? '#f1f5f9' : '#0f172a') } }}
        secondaryTypographyProps={{ fontSize: 11.5, noWrap: true, sx: { color: (t: any) => (t.palette.mode === 'dark' ? 'rgba(241,245,249,0.6)' : '#64748b') } }}
      />
      <Box
        component="span"
        role="button"
        tabIndex={0}
        aria-label="Adicionar dependente"
        onClick={(e: React.MouseEvent) => { e.stopPropagation(); go('/familia?novo=1'); }}
        onKeyDown={(e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); go('/familia?novo=1'); } }}
        sx={{
          flexShrink: 0, display: 'inline-flex', alignItems: 'center', minHeight: 30, px: 1.25, borderRadius: 99,
          fontSize: 11.5, fontWeight: 700, whiteSpace: 'nowrap', cursor: 'pointer',
          // Alvo de toque ≥ 44px (03/12): o pílula mede 30px; o ::after estende o toque sem crescer a pílula.
          position: 'relative', '&::after': { content: '""', position: 'absolute', inset: '-8px -4px' },
          bgcolor: (t) => (t.palette.mode === 'dark' ? 'rgba(167,139,250,0.18)' : 'rgba(124,58,237,0.12)'),
          color: (t) => (t.palette.mode === 'dark' ? '#ddd6fe' : '#6d28d9'),
          border: '1px solid',
          borderColor: (t) => (t.palette.mode === 'dark' ? 'rgba(167,139,250,0.32)' : 'rgba(124,58,237,0.22)'),
          // container estreito (drawer < 240px): esconde o "+ Adicionar" p/ nunca quebrar o rótulo
          '@container (max-width: 239px)': { display: 'none' },
        }}
      >
        + Adicionar
      </Box>
    </ListItemButton>
  );
};

const UserProfileCard = ({ onClose }: { onClose?: () => void }) => {
  const navigate = useNavigate();
  const { credits } = useCredits();
  const readsDivisor = useReadsDivisor();
  const [userInfo, setUserInfo] = useState<{ name: string; photo?: string; isPremium: boolean }>({
    name: 'Usuário',
    isPremium: false,
  });

  const updateUserInfo = () => {
    try {
      const s = typeof localStorage !== 'undefined' ? localStorage.getItem('user') : null;
      const u = s ? JSON.parse(s) : null;
      const pid = typeof localStorage !== 'undefined' ? (localStorage.getItem('selPatientId') || localStorage.getItem('patientId')) : null;
      const photo = pid ? photoUrlFor(pid) : undefined;
      const name = u?.name || u?.fullName || u?.email?.split('@')[0] || 'Usuário';
      const isPrem = !!(u?.planExpiresAt && new Date(u.planExpiresAt) > new Date());
      setUserInfo({ name, photo, isPremium: isPrem });
    } catch {
      setUserInfo({ name: 'Usuário', isPremium: false });
    }
  };

  useEffect(() => {
    updateUserInfo();
    window.addEventListener('storage', updateUserInfo);
    window.addEventListener('userChanged', updateUserInfo);
    return () => {
      window.removeEventListener('storage', updateUserInfo);
      window.removeEventListener('userChanged', updateUserInfo);
    };
  }, []);

  return (
    <Box sx={{ px: 1.25, pb: 1, pt: onClose ? 0.75 : 1 }}>
      <Box
        sx={{
          p: 1.25,
          borderRadius: '20px',
          bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.05)' : 'rgba(255, 255, 255, 0.6)',
          border: '1px solid',
          borderColor: (t) => t.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.09)' : 'rgba(15, 90, 86, 0.08)',
          boxShadow: (t) => `${glassRim(t.palette.mode === 'dark')}, 0 0 6px rgba(0,0,0,0.05)`,
          transition: 'background .15s ease',
          '&:hover': {
            bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.07)' : 'rgba(32, 178, 170, 0.05)',
          },
        }}
      >
        <Stack direction="row" alignItems="center" spacing={1.25}>
          <Box
            component="button"
            onClick={() => {
              onClose?.();
              navigate('/perfil');
            }}
            aria-label="Abrir meu perfil"
            title="Ver e editar meu perfil"
            sx={{
              p: 0,
              border: 'none',
              bgcolor: 'transparent',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 1.25,
              flex: 1,
              minWidth: 0,
              textAlign: 'left',
              color: 'inherit',
              borderRadius: '12px',
              '&:hover': {
                '& .dx-user-name': { color: '#0d9488' },
                '& .dx-profile-chevron': { color: '#0d9488', transform: 'translateX(2px)' },
              },
            }}
          >
            <Box sx={{ position: 'relative', flexShrink: 0 }}>
              <Avatar
                src={userInfo.photo}
                sx={{
                  width: 44,
                  height: 44,
                  fontSize: 16,
                  background: 'linear-gradient(135deg, #20b2aa, #178f89)',
                  color: '#fff',
                  fontWeight: 800,
                  border: '2px solid rgba(255,255,255,0.45)',
                  boxShadow: '0 8px 16px -8px rgba(23,143,137,0.7)',
                }}
              >
                {userInfo.name.charAt(0)?.toUpperCase() || '👤'}
              </Avatar>
            </Box>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Stack direction="row" alignItems="center" spacing={0.5} sx={{ minWidth: 0 }}>
                <Typography
                  className="dx-user-name"
                  sx={{
                    fontWeight: 800,
                    fontSize: 14.5,
                    color: (t) => t.palette.mode === 'dark' ? '#f1f5f9' : '#0f172a',
                    lineHeight: 1.2,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    flex: 1,
                    transition: 'color .15s ease',
                  }}
                >
                  {userInfo.name}
                </Typography>
                <ChevronRightIcon
                  className="dx-profile-chevron"
                  sx={{ fontSize: 18, color: (t) => t.palette.mode === 'dark' ? 'rgba(241,245,249,0.4)' : '#94a3b8', flexShrink: 0, transition: 'all .15s ease' }}
                />
              </Stack>
              <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mt: 0.5, flexWrap: 'wrap', gap: 0.5 }}>
                <Chip
                  size="small"
                  label={userInfo.isPremium ? '👑 Premium' : 'Plano grátis'}
                  sx={{
                    height: 20,
                    fontSize: 11,
                    fontWeight: 800,
                    bgcolor: userInfo.isPremium ? 'rgba(212,165,116,0.22)' : (t) => t.palette.mode === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)',
                    color: userInfo.isPremium ? '#b45309' : (t) => t.palette.mode === 'dark' ? 'rgba(241,245,249,0.7)' : '#64748b',
                  }}
                />
                {credits != null && (
                  <Chip
                    size="small"
                    onClick={(e) => {
                      e.stopPropagation();
                      onClose?.();
                      navigate('/planos');
                    }}
                    label={(() => { const r = readsOf(Number(credits), readsDivisor); return r > 0 ? `⚡ ${r.toLocaleString('pt-BR')} ${r === 1 ? 'leitura' : 'leituras'}` : `⚡ ${Number(credits).toLocaleString('pt-BR')} 💎`; })()}
                    sx={{
                      height: 20,
                      fontSize: 11,
                      fontWeight: 700,
                      bgcolor: 'rgba(32,178,170,0.15)',
                      color: (t) => t.palette.mode === 'dark' ? '#5fc9c3' : '#0d9488',
                      cursor: 'pointer',
                      '&:hover': { bgcolor: 'rgba(32,178,170,0.25)' },
                    }}
                  />
                )}
              </Stack>
            </Box>
          </Box>
          {onClose && (
            <IconButton
              onClick={onClose}
              size="small"
              title="Fechar menu"
              sx={{
                width: 38,
                height: 38,
                borderRadius: '50%',
                flexShrink: 0,
                bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.65)',
                color: (t) => t.palette.mode === 'dark' ? 'rgba(241,245,249,0.7)' : '#5b7070',
                boxShadow: (t) => `inset 0 0 0 1px ${t.palette.mode === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(15,90,86,0.08)'}`,
                '&:hover': { bgcolor: 'rgba(32,178,170,0.15)', color: '#0d9488' },
              }}
            >
              <CloseIcon sx={{ fontSize: 18 }} />
            </IconButton>
          )}
        </Stack>
      </Box>
    </Box>
  );
};

/**
 * Claro / Escuro. Componente próprio DE PROPÓSITO: o botão tocado marca na hora (só este pedaço
 * redesenha) e a troca real — que refaz a tela inteira — começa no quadro seguinte, com um
 * esmaecer único. Antes o botão só marcava quando o app todo terminava de trocar de tema.
 */
const ThemeModeToggle = memo(() => {
  const [themeMode, setThemeMode] = useStore<'light' | 'dark'>('theme', 'light');
  const [pending, setPending] = useState<'light' | 'dark' | null>(null);
  useEffect(() => { setPending(null); }, [themeMode]);
  const choose = (m: 'light' | 'dark') => {
    if (m === (pending ?? themeMode)) return;
    hapticNav();
    setPending(m);
    afterPaint(() => withThemeTransition(() => setThemeMode(m)));
  };
  return (
  <Box sx={{ mx: 2, mt: 0.75, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
    <Typography sx={{ fontSize: 12, fontWeight: 600, color: 'text.secondary' }}>Aparência</Typography>
    <Box role="group" aria-label="Aparência" sx={{ display: 'flex', p: '3px', borderRadius: 99, bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(15,90,86,0.07)' }}>
      {(['light', 'dark'] as const).map((m) => {
        const sel = (pending ?? themeMode) === m;
        const MIcon = m === 'light' ? LightModeOutlinedIcon : DarkModeOutlinedIcon;
        return (
          <Box
            key={m}
            component="button"
            type="button"
            aria-pressed={sel}
            onClick={() => choose(m)}
            sx={{
              display: 'flex', alignItems: 'center', gap: 0.6, height: 34, px: 1.5,
              border: 0, borderRadius: 99, cursor: 'pointer', fontFamily: 'inherit',
              // Alvo de toque ≥ 44px (03/12): o botão mede 34px; o ::after estende o toque sem crescer a cápsula.
              position: 'relative', '&::after': { content: '""', position: 'absolute', inset: '-5px 0' },
              fontSize: 12.5, fontWeight: sel ? 700 : 500,
              bgcolor: sel ? ((t: any) => t.palette.mode === 'dark' ? 'rgba(255,255,255,0.12)' : '#ffffff') : 'transparent',
              color: sel
                ? ((t: any) => t.palette.mode === 'dark' ? '#ffffff' : '#0b5c57')
                : ((t: any) => t.palette.mode === 'dark' ? 'rgba(241,245,249,0.65)' : '#556b6b'),
              boxShadow: sel
                ? ((t: any) => t.palette.mode === 'dark' ? 'inset 1px 1px 0 rgba(255,255,255,0.14)' : '0 1px 2px rgba(0,0,0,0.12), inset 1px 1px 0 #fff')
                : 'none',
              transition: 'all .15s ease',
              '& svg': { fontSize: 15 },
            }}
          >
            <MIcon />
            {m === 'light' ? 'Claro' : 'Escuro'}
          </Box>
        );
      })}
    </Box>
  </Box>
  );
});

/**
 * Campo "Buscar no app…" no topo da gaveta (evolução 03/12, NAV). Não é um input de verdade: é um
 * botão com cara de campo (≥ 44px) que abre a folha de busca (GlobalSearch) já com o teclado — e
 * fecha a gaveta ANTES, para o Voltar do Android fechar a folha, não o menu por baixo dela.
 * Discreto de propósito: mesma borda/cor de cartão dos itens ao redor, sem caixa a mais.
 */
const MenuSearchField = ({ label }: { label: string }) => {
  const openSearch = () => {
    hapticLight();
    window.dispatchEvent(new CustomEvent('app:closeDrawer'));
    openGlobalSearch();
  };
  return (
    <Box
      component="button"
      type="button"
      onClick={openSearch}
      aria-label={label}
      sx={{
        display: 'flex', alignItems: 'center', gap: 1, mx: 1, my: 0.5, minHeight: 46, px: 1.5,
        borderRadius: '14px', border: '1px solid', borderColor: 'var(--border)', bgcolor: 'var(--card)',
        color: 'var(--muted-foreground)', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', fontSize: 14,
        transition: 'border-color .15s ease, background-color .15s ease',
        '&:hover': { borderColor: 'var(--ring)' },
        '&:focus-visible': { outline: 'none', boxShadow: '0 0 0 3px rgba(32,178,170,0.45)' },
      }}
    >
      <Search size={18} aria-hidden="true" />
      <Typography component="span" sx={{ fontSize: 14, fontWeight: 500, color: 'var(--muted-foreground)' }}>{label}</Typography>
    </Box>
  );
};

// Menu lateral — com agrupamento clínico de alta clareza e autoridade
const AppMenu = () => {
  const logout = useLogout();
  const navigate = useNavigate();
  const translate = useTranslate();
  const { pathname } = useLocation();
  const [aboutOpen, setAboutOpen] = useState(false);
  const tele = useUpcomingTeleconsulta();
  const userStr = typeof localStorage !== 'undefined' ? localStorage.getItem('user') : null;
  const isAdmin = (() => { try { return userStr ? (JSON.parse(userStr)?.role === 'ADMIN') : false; } catch { return false; } })();
  const isDesktop = useMediaQuery((t: any) => t.breakpoints.up('sm'));
  const [sidebarOpen] = useSidebarState();
  // A posição do menu ao abrir (topo ou item da tela atual) é decidida no AppDrawer.

  // 🟢 Admin: nº de usuários online no item "Painel Admin" (mobile+web). Só busca p/ ADMIN,
  // ao montar e a cada abertura do drawer — endpoint leve /admin/presence.
  const [onlineNow, setOnlineNow] = useState<number | null>(null);
  useEffect(() => {
    if (!isAdmin) return;
    if (!isDesktop && !sidebarOpen && onlineNow !== null) return;
    let alive = true;
    fetch(`${API_URL}/admin/presence`, { headers: { Authorization: `Bearer ${token()}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && d) setOnlineNow(Number(d.onlineNow ?? 0)); })
      .catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, sidebarOpen, isDesktop]);

  return (
    <Box
      component="nav"
      sx={{
        py: 1,
        display: 'flex',
        flexDirection: 'column',
        minHeight: '100%',
        width: '100%',
        minWidth: 0,
        maxWidth: '100%',
        containerType: 'inline-size',
        overflowX: 'hidden',
        overflowY: isDesktop ? 'auto' : 'visible',
        // 65px = barra do topo (o menu começa abaixo dela): sem descontar, o pé do menu — onde mora o
        // Cartão de emergência fixo — ficava 65px abaixo da tela (medido no Playwright, 30/11/26).
        maxHeight: isDesktop ? 'calc(100dvh - 65px)' : 'none',
        color: (t) => t.palette.mode === 'dark' ? '#f1f5f9' : '#0f172a',
        '& .MuiListItemButton-root, & .MuiMenuItem-root': { flex: '0 0 auto' },
      }}
    >
      {isDesktop && (
        <Box sx={{ px: 2, pt: 1.25, pb: 1, display: 'flex', alignItems: 'center', gap: 1.25 }}>
          <Box sx={{
            width: 36, height: 36, borderRadius: '10px', flexShrink: 0, display: 'grid', placeItems: 'center',
            background: 'linear-gradient(135deg,#20b2aa 0%,#0d9488 100%)',
            boxShadow: '0 4px 14px rgba(32,178,170,.25), inset 0 1px 0 rgba(255,255,255,.3)', overflow: 'hidden'
          }}>
            <DrExame size={26} sx={{ borderRadius: '22%' }} />
          </Box>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Typography sx={{ fontWeight: 800, fontFamily: '"Poppins", sans-serif', fontSize: 16, letterSpacing: '-0.02em', color: (t) => t.palette.mode === 'dark' ? '#fff' : '#0f172a', lineHeight: 1.1 }}>
              Dr. Exame
            </Typography>
            <Typography sx={{ fontSize: 11, color: (t) => t.palette.mode === 'dark' ? 'rgba(241,245,249,0.6)' : '#64748b', fontWeight: 500, mt: 0.2 }}>
              Saúde Inteligente
            </Typography>
          </Box>
        </Box>
      )}

      {isDesktop && <UserProfileCard />}
      {isDesktop && <Divider sx={{ borderColor: (t) => t.palette.mode === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)', mx: 2, mb: 1 }} />}

      {/* TOPO INTELIGENTE (evolução 03/12, NAV): busca do app + favoritos, logo depois do cartão
          do usuário e antes das sanfonas. A busca abre a folha GlobalSearch; os favoritos somem
          sozinhos enquanto não há nenhum (ou enquanto a rota não existe em produção). */}
      <MenuSearchField label={translate('menu.nav.search', { _: 'Buscar no app…' })} />
      <MenuFavorites
        title={translate('menu.nav.favorites', { _: 'Meus favoritos' })}
        editLabel={translate('menu.nav.favorites_edit', { _: 'Editar' })}
      />

      {/* Início fora dos acordeões: acesso direto */}
      <NavItem to="/" primaryText={translate('menu.home', { _: 'Início' })} icon={<HomeOutlinedIcon />} tile />

      <MenuSectionLabel>Saúde</MenuSectionLabel>

      {/* Grupo 1: Meus Exames */}
      <MenuSectionAccordion
        title={translate('menu.section.exams', { _: 'Meus exames' })}
        icon={<FactCheckOutlinedIcon />}
        routes={['/exams', '/alterados', '/evolucao', '/tendencias', '/linha-do-tempo', '/relatorio']}
      >
        <NavItem to="/exams" primaryText={translate('menu.exams', { _: 'Todos os exames' })} icon={<FactCheckOutlinedIcon />} />
        <NavItem to="/alterados" primaryText={translate('menu.alterados', { _: 'Valores alterados' })} icon={<WarningAmberOutlinedIcon />} highlight />
        {/* MENU ENXUTO (03/12/26, aprovado pelo dono): Evolução, Tendências, Linha do tempo e Panorama
            são 4 visões da mesma coisa → UMA entrada; as 4 telas seguem existindo e viram abas no topo
            (components/layout/HubTabs). Nenhuma rota mudou. */}
        <NavItem to="/evolucao" also={hubRoutes('evolucao')} primaryText="Evolução · tendências e panorama" icon={<InsightsOutlinedIcon />} />
      </MenuSectionAccordion>

      {/* Grupo 2: Consultas & Médicos (Teleconsulta integrada!) */}
      <MenuSectionAccordion
        title="Consultas e médicos"
        icon={<MedicalServicesOutlinedIcon />}
        routes={['/consultas', '/preparar-consulta', '/lembretes', '/medicos', '/encontrar', '/perguntas', '/mostrar-na-consulta', '/convite-medico']}
        badge={tele.isLive ? 'ao vivo' : tele.isToday ? 'hoje' : tele.item ? '1' : undefined}
      >
        <NavItem
          to="/consultas"
          primaryText="Minhas consultas"
          icon={<EventAvailableOutlinedIcon />}
          highlight={tele.isToday || tele.isLive}
          badge={tele.isLive ? 'ao vivo' : tele.isToday ? 'hoje' : undefined}
        />
        {/* Evolução 03/12 (VISIT): o único item que entrou no menu simplificado — a véspera da consulta. */}
        <NavItem to="/preparar-consulta" primaryText={translate('menu.prepare_consult', { _: 'Preparar consulta' })} icon={<AssignmentTurnedInOutlinedIcon />} />
        <NavItem to="/medicos" primaryText={translate('menu.doctors', { _: 'Meus médicos' })} icon={<MedicalServicesOutlinedIcon />} />
        <NavItem to="/encontrar" primaryText={translate('menu.find_specialists', { _: 'Encontrar especialistas' })} icon={<TravelExploreRoundedIcon />} />
        <NavItem to="/perguntas" primaryText={translate('menu.questions', { _: 'Perguntas para o médico' })} icon={<QuestionAnswerOutlinedIcon />} />
        {/* Evolução 03/12 (LINK): link temporário + QR + PIN da ficha de consulta, sem conta do médico. */}
        <NavItem to="/mostrar-na-consulta" primaryText={translate('menu.consult_link', { _: 'Mostrar na consulta' })} icon={<QrCode2OutlinedIcon />} />
      </MenuSectionAccordion>

      {/* Grupo 3: Rotina de Saúde — 3 subgrupos (30/11/26): 11 itens numa lista plana viravam
          carga cognitiva. Só o Radar leva "Novo"; Diário leva um ponto teal discreto. O Cartão de
          emergência saiu daqui e mora FIXO no rodapé do menu (EmergencyMenuFooter). */}
      <MenuSectionAccordion
        title="Rotina de saúde"
        icon={<MonitorHeartOutlinedIcon />}
        routes={['/diario', '/medicamentos', '/radar-hormonal', '/canetas-doses', '/sinais', '/medicoes', '/composicao', '/alimentacao', '/saude-mental', '/vacinas', '/despesas', '/conquistas']}
      >
        {/* MENU ENXUTO (03/12/26): 12 linhas → 7. Telas irmãs viram abas (HubTabs); todas continuam
            existindo nos mesmos endereços. */}
        <MenuSubLabel>Corpo</MenuSubLabel>
        <NavItem to="/medicoes" also={hubRoutes('corpo')} primaryText="Corpo · peso, sinais e composição" icon={<AccessibilityNewOutlinedIcon />} />
        <NavItem to="/canetas-doses" primaryText="Canetas & Doses" icon={<InjectorPenIcon size={20} />} badge="Novo" />
        <NavItem to="/radar-hormonal" primaryText="Radar Hormonal" icon={<HormoneRadarIcon size={20} />} />
        <MenuSubLabel>Dia a dia</MenuSubLabel>
        <NavItem to="/diario" also={hubRoutes('diario')} primaryText="Diário e humor" icon={<FavoriteBorderOutlinedIcon />} dot />
        <NavItem to="/alimentacao" primaryText="Alimentação pelo exame" icon={<RestaurantOutlinedIcon />} />
        <NavItem to="/medicamentos" primaryText="Remédios e receitas" icon={<MedicationOutlinedIcon />} />
        <MenuSubLabel>Histórico</MenuSubLabel>
        <NavItem to="/vacinas" also={hubRoutes('historico')} primaryText="Vacinas, gastos e conquistas" icon={<VaccinesOutlinedIcon />} />
      </MenuSectionAccordion>

      {/* Grupo 4: Família e Dependentes — pílula roxa (mock-nav-menu-redesign ③) */}
      <FamilyMenuPill />

      {/* Grupo 5: Conta & Configurações */}
      <MenuSectionAccordion
        title="Conta e planos"
        icon={<ManageAccountsOutlinedIcon />}
        routes={['/perfil', '/carteira', '/indique', '/seguranca', '/privacidade', '/planos', '/admin']}
      >
        <NavItem to="/perfil" primaryText={translate('menu.profile', { _: 'Meu perfil' })} icon={<AccountCircleOutlinedIcon />} />
        <MenuSubLabel>Créditos</MenuSubLabel>
        <NavItem to="/carteira" primaryText="Carteira · saldo e extrato" icon={<BoltOutlinedIcon />} highlight />
        <NavItem to="/planos" primaryText="Planos e créditos · comprar" icon={<WorkspacePremiumOutlinedIcon />} />
        <NavItem to="/indique" primaryText={translate('menu.invite', { _: 'Indique e ganhe 🎁' })} icon={<CardGiftcardOutlinedIcon />} highlight />
        <MenuSubLabel>Proteção</MenuSubLabel>
        <NavItem to="/seguranca" primaryText={translate('menu.security_pwd', { _: 'Segurança e senha' })} icon={<LockOutlinedIcon />} />
        <NavItem to="/privacidade" primaryText="Privacidade e termos" icon={<HealthAndSafetyOutlinedIcon />} />
        {isAdmin && (
          <>
            <Box sx={{ mx: 1.5, my: 0.75, height: '1px', background: (t) => t.palette.mode === 'dark' ? 'rgba(255,255,255,.10)' : 'rgba(0,0,0,.08)' }} />
            <NavItem to="/admin" primaryText={translate('menu.admin', { _: 'Painel Admin' })} icon={<AdminPanelSettingsOutlinedIcon />} badge={onlineNow !== null ? `🟢 ${onlineNow} online` : undefined} />
          </>
        )}
      </MenuSectionAccordion>

      <MenuSectionLabel>Suporte</MenuSectionLabel>

      <NavItem to="/faq" primaryText={translate('menu.faq', { _: 'Dúvidas frequentes' })} icon={<HelpOutlineOutlinedIcon />} tile />
      {/* Suporte (evolução 03/12, NAV): /suporte existia mas não tinha entrada no menu — só FAQ e Sobre. */}
      <NavItem to="/suporte" primaryText={translate('menu.nav.support', { _: 'Falar com o suporte' })} icon={<SupportAgentOutlinedIcon />} tile />
      <MenuItem onClick={() => setAboutOpen(true)} sx={{ m: '3px 8px', pl: 1, borderRadius: '16px', py: 0.6, minHeight: 48, color: (t) => t.palette.mode === 'dark' ? 'rgba(241,245,249,0.9)' : '#1f2d2d', '&:hover': { bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(255,255,255,.06)' : 'rgba(255,255,255,.7)', boxShadow: (t) => glassRim(t.palette.mode === 'dark') } }}>
        <ListItemIcon sx={{
          minWidth: 0, mr: 1.5, width: 34, height: 34, borderRadius: '11px', display: 'grid', placeItems: 'center',
          bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.72)',
          color: (t) => t.palette.mode === 'dark' ? '#7fe0d9' : '#0e6f69',
          boxShadow: (t) => `inset 0 0 0 1px rgba(32,178,170,${t.palette.mode === 'dark' ? 0.3 : 0.22})`,
        }}><InfoOutlinedIcon fontSize="small" /></ListItemIcon>
        <ListItemText primaryTypographyProps={{ fontSize: 14, fontWeight: 500 }}>{translate('menu.about')}</ListItemText>
      </MenuItem>

      {/* Divisor pesado — sinaliza ação destrutiva a seguir */}
      <Box sx={{ mx: 1.5, my: 0.75, height: '1px', background: (t) => t.palette.mode === 'dark' ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.10)' }} />

      <MenuItem onClick={() => logout('/entrar')} sx={{
        m: '3px 8px', borderRadius: '16px', py: 0.6, minHeight: 48, color: (t) => t.palette.mode === 'dark' ? '#ffb4ab' : '#b42318',
        transition: 'background-color .15s ease',
        '&:hover': { bgcolor: 'rgba(239,68,68,.10)', color: (t) => t.palette.mode === 'dark' ? '#fecaca' : '#912018', '& .MuiListItemIcon-root svg': { animation: 'dxShake .4s ease' } },
        '@keyframes dxShake': {
          '0%, 100%': { transform: 'rotate(0)' },
          '25%': { transform: 'rotate(-8deg)' },
          '75%': { transform: 'rotate(8deg)' },
        },
      }}>
        <ListItemIcon sx={{
          minWidth: 0, mr: 1.5, width: 34, height: 34, borderRadius: '11px', display: 'grid', placeItems: 'center',
          bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(248,113,113,0.14)' : 'rgba(217,45,32,0.10)',
          color: (t) => t.palette.mode === 'dark' ? '#ffb4ab' : '#b42318',
          boxShadow: (t) => `inset 0 0 0 1px rgba(217,45,32,${t.palette.mode === 'dark' ? 0.26 : 0.16})`,
        }}><LogoutIcon fontSize="small" /></ListItemIcon>
        <ListItemText primaryTypographyProps={{ fontSize: 14, fontWeight: 600 }}>{translate('menu.logout')}</ListItemText>
      </MenuItem>

      {/* Aparência (mock A): expõe no menu o MESMO toggle de tema do AppBar (useStore 'theme'). */}
      <ThemeModeToggle />

      <Box sx={{ px: 2, pt: 1.5, pb: { xs: 'calc(1.5rem + env(safe-area-inset-bottom, 16px))', sm: 2 }, textAlign: 'center' }}>
        <Box sx={{
          display: 'inline-flex', alignItems: 'center', gap: 0.75,
          px: 1.5, py: 0.6, borderRadius: 99,
          bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)',
          border: '1px solid',
          borderColor: (t) => t.palette.mode === 'dark' ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)',
        }}>
          <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: '#0d9488', boxShadow: '0 0 8px rgba(13,148,136,0.6)' }} />
          <Typography variant="caption" sx={{ fontSize: 11.5, fontWeight: 700, color: 'text.primary', letterSpacing: '0.01em' }}>
            Dr. Exame · Saúde
          </Typography>
          <Typography variant="caption" sx={{ fontSize: 10.5, fontWeight: 700, color: 'text.secondary' }}>
            v{APP_BUILD_INFO.version}
          </Typography>
        </Box>
      </Box>

      {/* Desktop: Cartão de emergência grudado no pé da sidebar (que rola). No celular ele mora
          fora da área que rola do drawer (ver AppDrawer). */}
      {isDesktop && <EmergencyMenuFooter sticky />}

      <Dialog open={aboutOpen} onClose={() => setAboutOpen(false)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '22px', p: 0.5 } }}>
        <DialogTitle sx={{ textAlign: 'center', pb: 0.5 }}>
          {/* Mascote com aura pulsante (mesmo efeito do login — presença viva da marca) */}
          <Box sx={{ mb: 1.25, display: 'flex', justifyContent: 'center' }}>
            <MascotPulse size={80} ringColor="rgba(32,178,170,.45)">
              <Box sx={{
                width: 80, height: 80, borderRadius: '50%',
                background: 'radial-gradient(circle at 50% 38%, rgba(32,178,170,.22), rgba(32,178,170,.06) 72%)',
                border: '1px solid rgba(32,178,170,.35)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <DrExame size={54} sx={{ borderRadius: '50%' }} />
              </Box>
            </MascotPulse>
          </Box>
          <Typography sx={{ fontFamily: 'Poppins, sans-serif', fontWeight: 800, fontSize: 20 }}>
            Dr. Exame
          </Typography>
          <Typography variant="caption" sx={{ color: (t) => tealText(t.palette.mode), fontWeight: 700, display: 'block' }}>
            Versão v{APP_BUILD_INFO.version} · Inteligência Clínica em Saúde
          </Typography>
        </DialogTitle>
        <DialogContent sx={{ textAlign: 'center', pt: 1 }}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2, lineHeight: 1.55 }}>{translate('about.tagline')}</Typography>
          <Box sx={{ display: 'flex', gap: 0.75, justifyContent: 'center', flexWrap: 'wrap', mb: 2 }}>
            <Chip size="small" label="✨ IA Clínica" sx={{ bgcolor: 'rgba(32,178,170,0.12)', color: (t) => tealText(t.palette.mode), fontWeight: 700, borderRadius: '8px' }} />
            <Chip size="small" label="📄 Extração Determinística" sx={{ bgcolor: 'rgba(32,178,170,0.12)', color: (t) => tealText(t.palette.mode), fontWeight: 700, borderRadius: '8px' }} />
            <Chip size="small" label="🔒 Conformidade LGPD" sx={{ bgcolor: 'rgba(32,178,170,0.12)', color: (t) => tealText(t.palette.mode), fontWeight: 700, borderRadius: '8px' }} />
          </Box>
          <Box sx={{ p: 1.5, borderRadius: '14px', bgcolor: 'action.hover', border: '1px solid', borderColor: 'divider', mb: 1.5 }}>
            <Stack spacing={0.5}>
              <MuiLink href="mailto:contato@janocaminho.com.br" sx={{ fontSize: 13, fontWeight: 700 }}>📧 contato@janocaminho.com.br</MuiLink>
              <MuiLink href="https://drexame.janocaminho.com.br" target="_blank" rel="noopener noreferrer" sx={{ fontSize: 13, fontWeight: 700 }}>🌐 drexame.janocaminho.com.br</MuiLink>
            </Stack>
          </Box>
          <Typography variant="caption" sx={{ color: 'text.secondary', mt: 1, display: 'block', lineHeight: 1.4 }}>
            {translate('about.disclaimer')}
          </Typography>
        </DialogContent>
        <DialogActions sx={{ justifyContent: 'center', pb: 2 }}>
          <Button onClick={() => setAboutOpen(false)} variant="contained" sx={{ borderRadius: '999px', px: 5, textTransform: 'none', fontWeight: 800, bgcolor: '#178f89' }}>{translate('ra.action.close')}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

// Menu lateral UNIFICADO (mobile). O ☰ do AppBar e o "Mais" do rodapé abem o
// MESMO AppDrawer aqui — mesma fonte de verdade (AppMenu), zero divergência de layout.
const AppDrawer = () => {
  const { open, closeDrawer } = useAppDrawer();
  const { pathname } = useLocation();
  // MENU FECHADO NÃO TRABALHA: ele fica montado (para abrir rápido), e cada item lê a rota — então
  // o menu INTEIRO era refeito a cada troca de tela, invisível. Com <Activity mode="hidden"> o
  // React adia isso para quando o aparelho está ocioso. Continua "visível" durante a animação de fechar.
  const [menuLive, setMenuLive] = useState(open);
  useEffect(() => {
    if (open) { setMenuLive(true); return; }
    const timer = window.setTimeout(() => setMenuLive(false), 450);
    return () => window.clearTimeout(timer);
  }, [open]);

  // O MESMO elemento a cada render: abrir e fechar o menu (que só muda `open`) não refaz os itens.
  const menu = useMemo(() => <AppMenu />, []);

  // ABRE ANCORADO NA TELA ATUAL (utils/menuPosition.ts): a cada abertura, só o grupo da tela
  // aberta vem expandido (sem animação — o menu já aparece arrumado) e a rolagem vai para o item
  // marcado "aqui": no topo se ele cabe na primeira tela, no meio se fica abaixo da dobra.
  const [menuSync, setMenuSync] = useState({ epoch: 0, syncing: false });
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    setMenuSync((m) => ({ epoch: m.epoch + 1, syncing: true }));
    const place = () => {
      const box = scrollRef.current;
      if (!box) return;
      const cur = box.querySelector<HTMLElement>('[aria-current="page"]');
      if (!cur) { box.scrollTop = 0; return; }
      const b = box.getBoundingClientRect();
      const c = cur.getBoundingClientRect();
      box.scrollTop = menuScrollFor({
        itemTop: c.top - b.top + box.scrollTop, itemHeight: c.height,
        viewHeight: box.clientHeight, contentHeight: box.scrollHeight,
      });
    };
    // Dois quadros: o 1º aplica os grupos abertos/fechados, o 2º já mede a altura final.
    let raf = requestAnimationFrame(() => { raf = requestAnimationFrame(place); });
    const again = window.setTimeout(place, 140);
    const settle = window.setTimeout(() => setMenuSync((m) => ({ ...m, syncing: false })), 400);
    return () => { cancelAnimationFrame(raf); window.clearTimeout(again); window.clearTimeout(settle); };
  }, [open]);

  useEffect(() => { closeDrawer(); }, [pathname]);
  useEffect(() => {
    (window as any).__drawerOpen = open;
    const onClose = () => closeDrawer();
    window.addEventListener('app:closeDrawer', onClose);
    return () => { (window as any).__drawerOpen = false; window.removeEventListener('app:closeDrawer', onClose); };
  }, [open, closeDrawer]);

  return (
    <SwipeableDrawer anchor="left" open={open} onClose={closeDrawer} onOpen={() => {}} disableSwipeToOpen disableDiscovery keepMounted
      slotProps={{ backdrop: { sx: { bgcolor: (t: any) => t.palette.mode === 'dark' ? 'rgba(0,0,0,0.45)' : 'rgba(10,32,32,0.30)' } } }}
      PaperProps={{
        sx: {
          // Vidro flutuante (mock A / ReUI app-shell-31): painel solto com cantos cheios e aro de
          // luz; o blur só liga onde o WebView suporta — senão cai pro fundo quase opaco.
          width: { xs: 'min(85vw, 316px)', sm: 340 }, maxWidth: 360, display: 'flex', flexDirection: 'column',
          m: '10px', height: 'calc(100dvh - 20px)', borderRadius: '28px', border: 'none',
          background: (t) => t.palette.mode === 'dark'
            ? (CAN_BLUR ? 'linear-gradient(100deg, rgba(22,32,32,0.72), rgba(22,32,32,0.9))' : 'linear-gradient(180deg, #121c1c, #0f1818)')
            : (CAN_BLUR ? 'linear-gradient(100deg, rgba(255,255,255,0.55), rgba(255,255,255,0.8))' : 'linear-gradient(100deg, rgba(252,254,254,0.98), #ffffff)'),
          color: (t) => t.palette.mode === 'dark' ? '#f1f5f9' : '#0f172a',
          backdropFilter: CAN_BLUR ? 'blur(26px) saturate(1.5)' : 'none',
          WebkitBackdropFilter: CAN_BLUR ? 'blur(26px) saturate(1.5)' : 'none',
          boxShadow: (t) => t.palette.mode === 'dark'
            ? `${glassRim(true)}, 0 30px 70px -18px rgba(0,0,0,0.7)`
            : `${glassRim(false)}, 0 0 6px rgba(0,0,0,0.05), 0 30px 70px -18px rgba(10,60,58,0.45)`,
        }
      }}>
      <UserProfileCard onClose={closeDrawer} />
      <Divider sx={{ borderColor: (t) => t.palette.mode === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)', mx: 2 }} />
      <Box ref={scrollRef} sx={{
        flex: 1, overflowY: 'auto', px: 1, py: 1,
        '& > *': {
          animation: 'dxDrawerItemFade 0.35s cubic-bezier(0.16, 1, 0.3, 1) backwards',
        },
        '& > *:nth-of-type(1)': { animationDelay: '0.04s' },
        '& > *:nth-of-type(2)': { animationDelay: '0.08s' },
        '& > *:nth-of-type(3)': { animationDelay: '0.12s' },
        '& > *:nth-of-type(4)': { animationDelay: '0.16s' },
        '& > *:nth-of-type(5)': { animationDelay: '0.20s' },
        '& > *:nth-of-type(6)': { animationDelay: '0.24s' },
        '@keyframes dxDrawerItemFade': {
          '0%': { opacity: 0, transform: 'translateX(-12px)' },
          '100%': { opacity: 1, transform: 'translateX(0)' },
        },
      }}>
        <MenuSyncContext.Provider value={menuSync}>
          <Activity mode={open || menuLive ? 'visible' : 'hidden'}>
            {menu}
          </Activity>
        </MenuSyncContext.Provider>
      </Box>
      <EmergencyMenuFooter />
    </SwipeableDrawer>
  );
};

// Seletor de idioma PT/EN (persiste em localStorage)
const LangToggle = () => {
  const locale = useLocale();
  const setLocale = useSetLocale();
  return (
    <Button size="small" color="inherit"
      onClick={() => { const l = locale === 'pt' ? 'en' : 'pt'; setLocale(l); try { localStorage.setItem('lang', l); } catch { } }}
      sx={{ minWidth: 0, px: 1, fontSize: 12, fontWeight: 700, bgcolor: 'rgba(0,0,0,.06)', '&:hover': { bgcolor: 'rgba(0,0,0,.12)' } }}
      title="Trocar idioma">
      🌐 {locale === 'pt' ? 'EN' : 'PT'}
    </Button>
  );
};

// Pull-to-refresh no mobile: puxa a tela no topo e o MASCOTE Dr. Exame desce com o
// dedo — o robô É o indicador (sem spinner padrão). Ao soltar no gatilho, ele
// BALANÇA (rotação -10°→10°→0) enquanto o refresh roda, e sai quando termina.
const PullToRefresh = () => {
  const [shown, setShown] = useState(0);
  const [wiggle, setWiggle] = useState(false);
  const dist = useRef(0);
  const fired = useRef(false); // haptic dispara 1x por gesto (ao cruzar o limite), não a cada frame
  const wiggleTm = useRef<number | undefined>(undefined);
  const refresh = useRefresh();
  useEffect(() => {
    let startY = 0; let active = false;
    const onStart = (e: TouchEvent) => { if ((window.scrollY ?? 0) <= 0) { startY = e.touches[0].clientY; active = true; fired.current = false; window.clearTimeout(wiggleTm.current); setWiggle(false); } };
    const onMove = (e: TouchEvent) => {
      if (!active) return;
      const d = Math.min(e.touches[0].clientY - startY, 100);
      dist.current = d; setShown(d);
      // Tátil estilo PTR nativo (padrão observado em apps maduros): um "tique" ao
      // cruzar o gatilho — o usuário sente que soltar ali atualiza.
      if (d > 70 && !fired.current) { fired.current = true; hapticLight(); }
    };
    // refresh() (refetch via dataProvider) em vez de window.location.reload():
    // reload recarrega o WebView inteiro e crasha o app nativo (Capacitor).
    // Ao soltar no gatilho: robô balança ~650ms (o refresh já disparou) e então recolhe.
    const onEnd = () => {
      if (active && dist.current > 70) {
        setWiggle(true);
        refresh();
        window.clearTimeout(wiggleTm.current);
        wiggleTm.current = window.setTimeout(() => { setWiggle(false); setShown(0); }, 650);
      } else {
        setShown(0);
      }
      active = false; dist.current = 0;
    };
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onEnd);
    // touchcancel: se o toque é interrompido pelo sistema (scroll/gesto), reseta o
    // active — senão ele podia ficar true e o spinner pipocar nos toques seguintes.
    window.addEventListener('touchcancel', onEnd);
    return () => { window.removeEventListener('touchstart', onStart); window.removeEventListener('touchmove', onMove); window.removeEventListener('touchend', onEnd); window.removeEventListener('touchcancel', onEnd); window.clearTimeout(wiggleTm.current); };
  }, []);
  if (shown <= 5 && !wiggle) return null;
  const pull = Math.min(shown / 70, 1); // 0→1 no caminho até o gatilho (70px)
  return (
    <Box sx={{ position: 'fixed', top: 0, left: 0, right: 0, display: 'flex', justifyContent: 'center', alignItems: 'flex-start', height: shown, zIndex: 1500, pointerEvents: 'none' }}>
      {/* O robô desce COM o gesto (container cresce com o dedo + translateY/scale
          seguem o progresso — feedback contínuo, como o indicador nativo). No gatilho
          ele "infla" (scale 1.08): pronto pra soltar. Solto: balança e recolhe. */}
      <DrExame
        size={34}
        sx={{
          mt: '6px',
          opacity: wiggle ? 1 : Math.max(pull, 0.15),
          transform: `translateY(${Math.round(shown * 0.15)}px) scale(${1 + pull * 0.08})`,
          ...(wiggle ? { animation: 'dxPtrWiggle .65s ease-in-out' } : {}),
          '@keyframes dxPtrWiggle': {
            '0%': { transform: 'rotate(0deg) scale(1.08)' },
            '20%': { transform: 'rotate(-10deg) scale(1.08)' },
            '40%': { transform: 'rotate(10deg) scale(1.08)' },
            '60%': { transform: 'rotate(-6deg) scale(1.08)' },
            '80%': { transform: 'rotate(6deg) scale(1.08)' },
            '100%': { transform: 'rotate(0deg) scale(1)' },
          },
          // Reduced-motion: sem balanço autônomo (seguir o dedo é gesto do usuário).
          '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
        }}
      />
    </Box>
  );
};

/** Notificação persistente "relatório pronto" — sobrevive a trocar de tela (listener global).
 *  As páginas de geração despacham 'me:reportReady' quando a IA termina. Se o usuário saiu da
 *  tela, ele ainda fica sabendo (o resultado já tá salvo no servidor; é só voltar pra ver). */
const ReportReadyToast = () => {
  const notify = useNotify();
  useEffect(() => {
    const h = (e: any) => notify(e?.detail?.message || '✅ Seu relatório está pronto.', { type: 'success' });
    window.addEventListener('me:reportReady', h);
    return () => window.removeEventListener('me:reportReady', h);
  }, [notify]);
  return null;
};

/**
 * Wallpaper do app (camada "vidro premium"): gradiente fixo ATRÁS de todo o shell.
 * O vidro das barras (AppBar/BottomNav frostados) só lê como vidro quando há COR
 * passando por trás — com o bg chapado o blur não tinha nada pra desfocar.
 * Div FIXED (não background-attachment:fixed, que o iOS Safari renderiza mal):
 * uma camada só, não repinta no scroll, zero custo de interação.
 * Alfas 0.06-0.13: muda o tom, não o contraste AA dos dados clínicos.
 */
const ScreenBackdrop = () => {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';
  return (
    <Box aria-hidden sx={{
      position: 'fixed', inset: 0, zIndex: -1, pointerEvents: 'none',
      background: isDark
        ? `radial-gradient(ellipse 80% 42% at 14% -4%, rgba(32,178,170,0.22), transparent 62%),
           radial-gradient(ellipse 70% 40% at 88% 104%, rgba(99,102,241,0.14), transparent 58%),
           radial-gradient(ellipse 60% 36% at 6% 100%, rgba(32,178,170,0.12), transparent 58%),
           #0f1818`
        : `radial-gradient(ellipse 80% 42% at 14% -4%, rgba(32,178,170,0.26), transparent 62%),
           radial-gradient(ellipse 60% 34% at 96% 8%, rgba(99,160,241,0.14), transparent 60%),
           radial-gradient(ellipse 70% 40% at 88% 104%, rgba(212,165,116,0.22), transparent 58%),
           radial-gradient(ellipse 60% 36% at 6% 100%, rgba(32,178,170,0.16), transparent 58%),
           #eef7f6`,
    }} />
  );
};

/** Conta a tela aberta a cada troca de rota (só o caminho; ids viram ":id"). Não desenha nada. */
const ScreenTracker = () => {
  const { pathname } = useLocation();
  useEffect(() => { trackScreen(pathname); }, [pathname]);
  // Com o app parado, baixa os pedaços das telas do rodapé: o 1º toque em cada aba não espera download.
  useEffect(() => {
    whenIdle(() => {
      void import('./pages/Chat');
      void import('./pages/Reminders');
      void import('./pages/MinhasConsultas');
    });
  }, []);
  return null;
};

const AppLayout = (props: any) => {
  const theme = useTheme();
  const isDesktop = useMediaQuery(theme.breakpoints.up('sm'));
  // WEB/DESKTOP: a Sidebar nativa do react-admin vinha FECHADA por default → o AppMenu ficava c/ width 0
  // e o menu lateral sumia (5ª vez). Força aberta no desktop; no mobile o menu é o AppDrawer (☰), não esta Sidebar.
  const [sidebarOpen, setSidebarOpen] = useSidebarState();
  useEffect(() => { if (isDesktop && !sidebarOpen) setSidebarOpen(true); }, [isDesktop]); // eslint-disable-line react-hooks/exhaustive-deps
  // MEDIDOR DE TELAS (25/11): conta a tela aberta a cada troca de rota — só o caminho, ids viram ":id".
  // Hook ANTES do return do guard abaixo (regra de hooks); sem token o trackScreen não faz nada.
  // Num componente-filho: lido aqui, o `useLocation` refazia o layout inteiro (e o `sx` enorme
  // abaixo) a cada troca de tela.
  // GUARD (bug do dono: deslogado entrava na área do usuário e via telas vazias): sem token,
  // nenhuma tela autenticada renderiza — vai pro login (que volta pro destino via dxAfterLogin).
  // Rotas públicas vivem no CustomRoutes noLayout (fora deste shell).
  if (!token()) return <Navigate to="/entrar" replace />;
  return (
    <ConfirmDialogProvider>
      {/* FILA DE NUDGES (05/10): serializa modais de cold-load (MOTD/WhatsNew/…) —
        um por vez, prioridade, gap 400ms. Morde só a ORDEM de abrir, não o conteúdo. */}
      <NudgeQueueProvider>
        <DrawerProvider>
          <BiometricGate>
            <ScreenBackdrop />
            {/* Toda troca de tela começa no topo (dono, 26/11/26): antes a tela nova herdava a rolagem da anterior. */}
            <ScrollToTopOnNavigate />
            <ScreenTracker />
            <PatientSwitchFx />
            {/* gap reduzido + espaço pra não cobrir conteúdo com o menu rodapé (mobile) */}
            <Layout {...props} menu={AppMenu} appBar={CustomAppBar} error={AppCrashPage}
              sx={{
                // Esconde o ☰ nativo do react-admin (menuButton). Mobile usa o AppDrawer (☰ do CustomAppBar);
                // Desktop NÃO tem toggle — a Sidebar fica sempre aberta (useSidebarState força). Antes o ☰ no desktop
                // colapsava a Sidebar p/ um rail estreito e o AppMenu (c/ texto) era "esmagado" mostrando parte dos itens.
                '& .RaAppBar-menuButton': { display: 'none' },
                // TRAVA o frame na largura do viewport no mobile. O react-admin põe min-width:fit-content no
                // .layout (pensando na sidebar de desktop) — no mobile isso deixa o frame inflar além do
                // viewport (ex.: admin com 5 Tabs de 90px = 450px + AppBar) e CLIPA a direita (overflow hidden
                // corta em vez de caber). min-width:0 mata o fit-content no mobile; sm+ mantém p/ desktop.
                // bg TRANSPARENTE no root/appFrame: deixa o ScreenBackdrop (wallpaper glass) aparecer —
                // o bg chapado do RA cobria o gradiente inteiro.
                '&': { minWidth: { xs: '0 !important', sm: 'fit-content' }, maxWidth: '100vw', backgroundColor: 'transparent' },
                // SHELL CENTRADO em telas largas (premium): app inteiro (topo+menu+content) num bloco de
                // até 1728px centrado → gutters simétricos nas BORDAS (intencional, estilo Linear/GitHub),
                // NÃO espaço morto entre menu e dashboard. Em laptop (≤1728) preenche tudo; em ultrawide
                // (≥1920) centraliza c/ margens premium. Mobile (xs) continua 100% (intocado).
                // APPFRAME preenche (width 100%!) no desktop — antes era flex-item c/ mx:auto → shrink-to-fit ao conteúdo
                // (dashboard largo=1115, listas estreitas=648 → "página encolhe ao clicar"). Agora preenche até o cap 1728
                // e centraliza além. !important bate o maxWidth:100% que o react-admin põe no appFrame.
                // bg transparente: deixa o ScreenBackdrop (wallpaper glass) aparecer por trás do shell.
                '& .RaLayout-appFrame': { backgroundColor: 'transparent', width: { sm: '100% !important' }, maxWidth: { xs: '100%', sm: '1728px !important' }, mx: { sm: 'auto' } },
                // Menu lateral: constraine o conteúdo ao sidebar (min-width:0 + clip) — sem isto o grid
                // de atalhos (e itens largos) escapa da largura do sidebar e transborda sobre a página.
                '& .RaLayout-menu': { minWidth: 0, maxWidth: '100%', overflowX: 'hidden' },
                // SIDEBAR DESKTOP: in-flow + width 280px + fundo premium Dr. Exame
                '& .RaSidebar-root': { width: { sm: '280px !important' }, minWidth: { sm: '280px !important' }, flexShrink: 0 },
                '& .RaSidebar-fixed, & .RaSidebar-paper, & .RaSidebar-root .MuiPaper-root': {
                  position: { sm: 'static !important' },
                  width: { sm: '280px !important' },
                  minWidth: { sm: '280px !important' },
                  maxWidth: { sm: '280px !important' },
                  height: { sm: 'auto !important' },
                  minHeight: { sm: '100dvh' },
                  background: (t: any) => t.palette.mode === 'dark' ? 'linear-gradient(180deg, #0b1120 0%, #0f172a 100%) !important' : '#ffffff !important',
                  color: (t: any) => (t.palette.mode === 'dark' ? '#f1f5f9 !important' : '#0f172a !important'),
                  borderRight: (t: any) => t.palette.mode === 'dark' ? '1px solid rgba(255,255,255,0.08) !important' : '1px solid rgba(0,0,0,0.06) !important',
                  boxShadow: (t: any) => t.palette.mode === 'dark' ? '4px 0 24px rgba(0,0,0,0.25)' : '4px 0 24px rgba(0,0,0,0.03)',
                },
                '& .RaLayout-appFrame, & .RaLayout-contentWithSidebar': { minWidth: 0, maxWidth: '100%' },
                // CONTEÚDO do <List> (.RaList-main) TAMBÉM é flex-item com min-width:auto → sem min-width:0,
                // o card de exame infla além do viewport (medido: 627px numa tela de 360px) e o overflow-hidden
                // do .RaLayout-content CLIPA o canto direito (🗑 e › somem). Vale p/ TODA lista RA (exames,
                // dependentes…). Mesmo remédio do frame acima: min-width:0 libera p/ encolher.
                '& .RaList-main, & .RaList-main > .MuiPaper-root': { minWidth: 0, maxWidth: '100%' },
                // Espaço embaixo pra NÃO cobrir conteúdo com o menu rodapé (mobile). Usa a altura REAL medida do
                // MobileBottomNav (var publicada por ResizeObserver) — nunca px fixo (o robô elevado deixou o nav
                // maior que o chute antigo de 72px e cortava o rodapé de TODA tela, inclusive admin). +14px respiro.
                // SÓ no .RaLayout-content: o <main> do RA é o pai dele — somar nos dois dobrava o vazio.
                '& .RaLayout-content': { padding: { xs: '2px 0 calc(var(--me-bottom-nav-h, 76px) + 14px)', sm: '6px 0 28px' } },
                '& .RaList-toolbar, [class*="List-toolbar"]': { minHeight: '40px !important', paddingBottom: '4px !important' },
              }}>
              {/* Abas da família de telas (menu enxuto): aparecem acima do conteúdo só nas rotas que têm irmãs. */}
              <HubTabs />
              {props.children}
            </Layout>
            {/* Notificação "relatório pronto" (sobrevive a trocar de tela durante a geração). */}
            <ReportReadyToast />
            {/* Menu lateral UNIFICADO (mobile) — ☰ e "Mais" abem o mesmo drawer */}
            <AppDrawer />
            {/* Busca do app (folha inferior) — aberta pelo campo "Buscar no app…" do menu (evento app:openSearch). */}
            <GlobalSearch />
            {/* FloatingChat REMOVIDO (pedido do dono): o robô flutuante ocupava tela em
          todas as páginas — o acesso à IA já existe no rodapé (Dr. Exame) e no menu. */}
            <ExamCreateFab />
            <OfflineBanner />
            <PullToRefresh />
            <MobileBottomNav />
            <NotificationPopup />
            <Onboarding />
            <WhatsNew />
            <CompleteProfileModal />
            <GoalQuiz />
            <Motd />
            <CreditRewardFx />
            <CelebrateFx />
          </BiometricGate>
        </DrawerProvider>
      </NudgeQueueProvider>
    </ConfirmDialogProvider>
  );
};

// "Dar minha opinião" (Perfil) precisa do provider em volta: sem ele a chamada caía num no-op e o botão
// não abria nada desde 04/11/26. invites=false: só o acesso permanente — nenhum cartão de convite automático
// (regra de composição: cartão automático só no Início, com prioridade de alerta de saúde).
const PatientLayout = (props: any) => (
  <FeedbackProvider mode="patient" invites={false}>
    <AppLayout {...props} />
  </FeedbackProvider>
);

// === Pilha de navegação IN-APP para o botão/gesto VOLTAR (Android/Capacitor) ===
// App.tsx é a raiz (fora do contexto do Router), então não temos useNavigate/useLocation.
// Em vez disso, rastreamos a navegação patcheando history.pushState/replaceState + popstate.
// Assim sabemos se existe uma tela anterior REAL dentro do app, e só chamamos history.back()
// quando faz sentido — nunca deixa o gesto levar o app de volta pra Google Play.
//
// BUG ANTERIOR: o handler lia window.location.hash, que é SEMPRE vazio no BrowserRouter do
// react-admin → acreditava estar sempre na raiz ("/") → NUNCA voltava; o gesto só saía do app.
const readPath = (): string => {
  // Suporta BrowserRouter (pathname) e HashRouter (hash) — whichever tiver conteúdo.
  const h = typeof window !== 'undefined' && window.location.hash ? window.location.hash.replace(/^#/, '') : '';
  if (h) return h;
  return (typeof window !== 'undefined' && window.location.pathname) || '/';
};
const inAppStack: string[] = [readPath()];
const recordPush = () => {
  const p = readPath();
  const last = inAppStack[inAppStack.length - 1];
  if (p === last) return;
  const idx = inAppStack.lastIndexOf(p); // voltou pra uma tela conhecida → trunca (evita crescer p/ sempre)
  if (idx >= 0) inAppStack.length = idx + 1;
  else inAppStack.push(p);
};
const recordReplace = () => { inAppStack[inAppStack.length - 1] = readPath(); }; // replaceState = mesma entrada
if (typeof window !== 'undefined' && !(window as any).__navPatched) {
  (window as any).__navPatched = true;
  const origPush = history.pushState.bind(history);
  const origReplace = history.replaceState.bind(history);
  history.pushState = function (data: any, unused: string, url?: string | URL | null) { const r = origPush(data, unused, url ?? null); setTimeout(recordPush, 0); return r; };
  history.replaceState = function (data: any, unused: string, url?: string | URL | null) { const r = origReplace(data, unused, url ?? null); setTimeout(recordReplace, 0); return r; };
  window.addEventListener('popstate', recordPush); // gesto/botão voltar nativo do browser → atualiza pilha
}

// Porta de entrada pública: o react-admin mostra o "loginPage" sempre que um anônimo
// cai em / (dashboard → checkAuth falha → Navigate /login) ou quando a sessão expira.
// Setamos loginPage = LandingPage, então o anônimo sempre vê a VITRINE. O formulário
// real de login fica numa rota dedicada /entrar (CustomRoutes noLayout), alcançável só
// via o botão "Entrar" — path dedicado é confiável (query param ?login=1 não funcionava:
/** Páginas PÚBLICAS na web abrem sem o splash de abertura: quem está avaliando o produto não
 *  espera 1,5 s pela "abertura do app" (LCP da landing) e o splash não vaza por cima do hero
 *  durante a saída. No app nativo e nas telas logadas a abertura continua igual. */
const PUBLIC_BOOT_PATHS = new Set([
  '/landing', '/como-funciona', '/entender-exames-de-sangue', '/features', '/faq', '/como-validamos',
  '/para-medicos', '/saude-esportiva', '/exames-para-atletas', '/simulador-hormonal', '/calculadora-de-esteres',
  '/calculadora-mounjaro', '/calculadora-tirzepatida', '/calculadora-ozempic', '/calculadora-wegovy', '/calculadora-retatrutida',
  '/termos', '/privacidade', '/entrar', '/entrar/medico', '/registrar',
]);
const skipSplashOnPublicWeb = (): boolean => {
  try {
    if (Capacitor.isNativePlatform()) return false;
    const { pathname, hash } = window.location;
    const base = pathname.startsWith('/minhasaude') ? '/minhasaude' : '';
    const rota = (hash.startsWith('#/') ? hash.slice(1) : pathname.slice(base.length) || '/')
      .split('?')[0].replace(/\/+$/, '') || '/';
    if (rota === '/') return !localStorage.getItem('token'); // anônimo na raiz → landing
    return PUBLIC_BOOT_PATHS.has(rota);
  } catch {
    return false;
  }
};

// o react-admin normaliza /login e descarta a query).
export const App = () => {
  const [booted, setBooted] = useState(skipSplashOnPublicWeb);
  const [bootExiting, setBootExiting] = useState(false);
  // Abertura "o pulso que vira nome": completa na 1ª abertura do dia, curta nas demais.
  const [splashMode] = useState(pickSplashMode);
  const [forceUpdate, setForceUpdate] = useState<string | null>(null);
  const isNativeApp = Capacitor.isNativePlatform();
  // G2 — App Links https abrem o app direto na rota (convite de médico, e-mails).
  useEffect(() => { initDeepLinks(); }, []);
  // "Compartilhar → Meus Exames" (Android, 02/12/26): PDF/foto de exame vindos de outro app caem
  // prontos na tela de envio. No navegador é no-op.
  useEffect(() => { initShareTarget(); }, []);
  // F7 (29/09) — "Aa Texto grande" (Perfil → Preferências): px não escala com o "Tamanho da
  // fonte" do Android no WebView, então a escolha é no app. O toggle grava dx_text_large no
  // localStorage e dispara 'dx-text-large' (padrão dx-profile-updated); aqui trocamos o PAR
  // de temas do react-admin pela variante com raiz rem maior (html 16→18px = ×1,125).
  const [textLarge, setTextLarge] = useState(() => { try { return localStorage.getItem('dx_text_large') === '1'; } catch { return false; } });
  useEffect(() => {
    const read = () => setTextLarge(() => { try { return localStorage.getItem('dx_text_large') === '1'; } catch { return false; } });
    window.addEventListener('dx-text-large', read); // toggle no Perfil (mesma sessão)
    window.addEventListener('storage', read); // mudou em outra aba/janela
    return () => { window.removeEventListener('dx-text-large', read); window.removeEventListener('storage', read); };
  }, []);
  useEffect(() => {
    let cancelled = false; // previne setState após unmount (race condition)
    // WEB: anônimo na raiz → landing (porta pública/vitrine). APK: abre direto no LOGIN (app instalado não precisa de vitrine).
    // replaceState muda a URL em SILÊNCIO, sem reload — seguro no APK (reload recarrega o WebView e crasha o app nativo).
    try {
      const p = window.location.pathname || '/';
      const hasHashRoute = window.location.hash.startsWith('#/');
      // ROOT sob basename: o app é servido em /minhasaude/ — a condição antiga (p === '/')
      // nunca casava em produção e o anônimo caía no LOGIN em vez da vitrine (critique
      // 2026-08-26). Também corrige o destino: '/landing' absoluto dava 404 no refresh
      // sob o subpath — o replace precisa manter o prefixo real.
      const isAppRoot = p === '/' || p === '' || /\/minhasaude\/?$/i.test(p);
      if (!isNativeApp && !hasHashRoute && isAppRoot && !localStorage.getItem('token')) {
        const base = p.replace(/\/+$/, '');
        window.history.replaceState({}, '', `${base}/landing`);
      }
    } catch { /* ignore */ }
    // COLD-START FIX (web): o react-admin roteia por HASH (HashRouter). Quem cai direto numa
    // rota real — deep-link de push, reload F5 em /alterados — viaja pro Dashboard default porque
    // o router não casa (o caminho está em location.pathname, não em location.hash). Redireciona
    // path→hash ANTES do boot; no reload o hash casa a rota certa e o ida-e-volta some. APK abre
    // em '/' e navega por SPA (hash nativo), então o shim é só web.
    try {
      if (!isNativeApp) {
        const { pathname, hash, search } = window.location;
        // Em produção o app é servido em /minhasaude (basename); em dev/localhost, na raiz.
        // Stripa o basename do pathname pra achar a ROTA e redireciona MANTENDO o basename.
        // BUG ANTERIOR: mandava pra `origin/#${pathname}` = `origin/#/minhasaude/rota` = RAIZ
        // (app do EdEspeto) com hash — perdia o basename e o usuário caía no app errado (sem
        // labels, layout quebrado) ao acessar janocaminho.com.br/minhasaude/.
        const base = pathname.startsWith('/minhasaude') ? '/minhasaude' : '';
        const rota = base ? (pathname.slice(base.length) || '/') : pathname;
        if (rota && rota !== '/' && !hash) {
          window.location.replace(`${window.location.origin}${base}/#${rota}${search}`);
          return; // a página recarrega no replace — ignora o resto (remonta limpo)
        }
      }
    } catch { /* ignore */ }
    const bootTimer = setTimeout(() => {
      if (!cancelled) {
        setBootExiting(true);
        setTimeout(() => { if (!cancelled) setBooted(true); }, 420);
      }
    }, SPLASH_HOLD_MS[splashMode]); // splash visível na abertura (completa 2,6 s · curta 1,1 s)
    void initPush();
    void checkAppUpdate().then((r) => { if (!cancelled && r.required) setForceUpdate(r.latest); }); // força-update se versão instalada < mínima
    void checkPlayUpdate(); // in-app update NATIVO do Google Play (baixa e atualiza sozinho) — só em builds da Play Store
    // RE-CHECA atualização a cada 10 min enquanto o app tá aberto (Play Store publica versão nova → aparece sem precisar reiniciar)
    const updateInterval = setInterval(() => { if (!cancelled) void checkPlayUpdate(); }, 10 * 60 * 1000);
    void syncCreditCosts();
    // SLIDING SESSION no boot: sempre que há token, busca /auth/me para (a) renovar o token
    // fresco que o server devolve (previne expiração pra quem volta após dias sem usar),
    // (b) popular user/paciente se faltar (login antigo por biometria só guardava o token) e
    // (c) SE o token já expirou (401), limpar a sessão stale — sem isso o usuário fica
    // "logado" com token morto e toda request falha (ex.: upload "Token inválido ou expirado").
    const __tk = localStorage.getItem('token');
    if (__tk) {
      fetch(`${API_URL}/auth/me`, { headers: { Authorization: `Bearer ${__tk}` } })
        .then(async (r) => {
          if (r && r.ok) return r.json();
          // 401 = token expirado/inválido → limpa sessão stale (não limpa em 5xx: pode ser blip do server)
          if (r && r.status === 401) { try { localStorage.removeItem('token'); localStorage.removeItem('user'); } catch { } }
          return null;
        })
        .then((d) => {
          if (!cancelled && d?.user) {
            localStorage.setItem('user', JSON.stringify(d.user)); if (d.token) { try { localStorage.setItem('token', d.token); } catch { } } if (d.patientId) {
              localStorage.setItem('patientId', d.patientId); // selPatientId só se FALTAR (comentário prometia "popular se faltar"): sobrescrever sempre
              // no boot jogava o usuário de volta no TITULAR — modo cuidador (dependente selecionado) se perdia a cada reabertura.
              if (!localStorage.getItem('selPatientId')) { localStorage.setItem('selPatientId', d.patientId); window.dispatchEvent(new Event('selPatientChanged')); }
            }
          }
        })
        .catch(() => { });
    }
    // Botão/gesto de voltar do Android (Capacitor) — fecha o que estiver aberto, volta no histórico IN-APP
    // ou, na tela inicial, manda o app para segundo plano (nunca fecha o app).
    let remove: (() => void) | undefined;
    (async () => {
      try {
        const [{ App }, { Capacitor }] = await Promise.all([import('@capacitor/app'), import('@capacitor/core')]);
        if (Capacitor.isNativePlatform()) {
          const h = await App.addListener('backButton', () => {
            // Telas podem interceptar o back (ex.: portal médico fecha exame/paciente, dialogs fecham).
            const ev = new CustomEvent('app:back', { cancelable: true });
            window.dispatchEvent(ev);
            if (ev.defaultPrevented) return;
            // Drawer aberto? → fecha (AppDrawer via drawerState)
            if ((window as any).__drawerOpen) { window.dispatchEvent(new Event('app:closeDrawer')); return; }
            // Diálogo/folha/menu aberto? → fecha o de cima, e NÃO navega por baixo dele (27/11/26).
            if (closeTopModal()) return;
            // Decisão (lógica pura, testada em utils/backNavigation.test.ts):
            //   back     → tem histórico in-app (idx > 0) → volta
            //   go-home  → sem histórico mas fora da raiz (deep link) → dashboard
            //   stay     → raiz → engole o back (NUNCA sai do app)
            // Sinal confiável: window.history.state.idx (índice real do react-router, DIMINUI ao
            // voltar). BUG ANTERIOR: window.history.length (nunca diminui) → após a 1ª navegação
            // ficava travado em > 1, e history.back() no índice 0 do WebView SAÍA do app no gesto.
            const action = decideBackAction({
              historyState: window.history.state as { idx?: number } | null,
              pathname: window.location.pathname,
              inAppStackLength: inAppStack.length,
            });
            if (action === 'back') { window.history.back(); return; }
            if (action === 'go-home') { window.history.pushState({}, '', '/'); window.dispatchEvent(new PopStateEvent('popstate')); return; }
            // action === 'stay' → tela inicial sem nada para voltar: o app vai para segundo plano, como
            // todo app Android (27/11/26). Antes o Voltar era engolido e a pessoa ficava presa na tela
            // inicial; minimizar não fecha o app nem perde nada (ele continua onde estava ao reabrir).
            void App.minimizeApp().catch(() => { /* versão sem o método: fica como estava */ });
          });
          remove = () => { h.remove(); };
        }
      } catch { /* web: sem @capacitor — browser back já funciona */ }
    })();
    return () => { cancelled = true; clearTimeout(bootTimer); clearInterval(updateInterval); remove?.(); };
  }, []);
  if (forceUpdate) return <ForceUpdate latest={forceUpdate} />;
  return (
    <>
      {!booted && <SplashIntro mode={splashMode} isExiting={bootExiting} />}
      <Admin
        dataProvider={dataProvider}
        authProvider={authProvider}
        theme={textLarge ? lightThemeLarge : lightTheme}
        darkTheme={textLarge ? darkThemeLarge : darkTheme}
        defaultTheme="light"
        i18nProvider={i18nProvider}
        layout={PatientLayout}
        dashboard={FlagDashboard}
        loginPage={isNativeApp ? LoginPage : LandingPage}
        title="Meus Exames"
        loading={() => <BootSplash />}
        // Crash de tela: página amigável pt-BR no lugar do "Something went wrong / A client error
        // occurred…" do RA. Cobre também rotas noLayout (/admin, /doctor, /teleconsulta).
        error={AppCrashPage}
        disableTelemetry
      >
        <CustomRoutes noLayout>
          <Route path="/entrar" element={<LoginPage key="paciente" />} />
          <Route path="/entrar/medico" element={<LoginPage key="medico" fixedRole="medico" />} />
          <Route path="/landing" element={<Suspense fallback={<PageSkeleton />}><LandingPage /></Suspense>} />
          {/* Rotas Públicas de SEO e Aquisição (Saúde Esportiva, Atletas, Como Funciona) */}
          <Route path="/saude-esportiva" element={<Suspense fallback={<PageSkeleton />}><SportsLandingPage /></Suspense>} />
          {/* Simulador hormonal público (sem login): isca para o Radar do app, que cruza com exames. */}
          <Route path="/simulador-hormonal" element={<Suspense fallback={<PageSkeleton />}><RadarPublicoPage /></Suspense>} />
          <Route path="/calculadora-de-esteres" element={<Suspense fallback={<PageSkeleton />}><RadarPublicoPage /></Suspense>} />
          {/* Calculadora pública de doses (sem login): isca para Canetas & Doses do app. */}
          <Route path="/calculadora-mounjaro" element={<Suspense fallback={<PageSkeleton />}><CalculadoraCanetasPage /></Suspense>} />
          <Route path="/calculadora-tirzepatida" element={<Suspense fallback={<PageSkeleton />}><CalculadoraCanetasPage /></Suspense>} />
          <Route path="/calculadora-ozempic" element={<Suspense fallback={<PageSkeleton />}><CalculadoraCanetasPage /></Suspense>} />
          <Route path="/calculadora-wegovy" element={<Suspense fallback={<PageSkeleton />}><CalculadoraCanetasPage /></Suspense>} />
          <Route path="/calculadora-retatrutida" element={<Suspense fallback={<PageSkeleton />}><CalculadoraCanetasPage /></Suspense>} />
          <Route path="/features" element={<Suspense fallback={<PageSkeleton />}><FeaturesPage /></Suspense>} />
          <Route path="/exames-para-atletas" element={<Suspense fallback={<PageSkeleton />}><SportsLandingPage /></Suspense>} />
          <Route path="/como-funciona" element={<Suspense fallback={<PageSkeleton />}><LandingPage /></Suspense>} />
          <Route path="/entender-exames-de-sangue" element={<Suspense fallback={<PageSkeleton />}><LandingPage /></Suspense>} />
          <Route path="/convite/:token" element={<InviteLandingPage />} />
          <Route path="/dr/vinculo" element={<DoctorInviteLandingPage />} />
          <Route path="/doctor/vincular" element={<DoctorInviteLandingPage />} />
          <Route path="/termos" element={<TermsPage />} />
          {/* Cartão de emergência PÚBLICO (socorrista sem login): lê o QR impresso do paciente.
              Estudo Guava gap #3 — payload mínimo via /api/public/emergency/:token. */}
          <Route path="/emergencia/:token" element={<Suspense fallback={<PageSkeleton />}><EmergencyPublicPage /></Suspense>} />
          {/* Ficha de consulta PÚBLICA (frente LINK, 03/12): link temporário + PIN que o médico abre no
              navegador do consultório — sem login, payload mínimo via /api/public/consult/:token. */}
          <Route path="/consulta/:token" element={<Suspense fallback={<PageSkeleton />}><PublicConsultPage /></Suspense>} />
          {/* FAQ PÚBLICO (tela solta) só p/ visitante da web. No app e p/ quem está logado, a rota
              noLayout NÃO pode existir: ela vence a do layout e a tela ficava "solta" (sem barra,
              sem voltar, sem menu). Aí quem atende é a /faq de dentro do layout, mais abaixo. */}
          {!isNativeApp && !localStorage.getItem('token') && (
            <Route path="/faq" element={<Suspense fallback={<PageSkeleton />}><FaqPage /></Suspense>} />
          )}
          {/* Convite pelo QR do médico SEM login (frente LINK): guarda o destino (dxAfterLogin) e manda pro
              login — depois do login a pessoa volta para /convite-medico/:code (rota autenticada, abaixo). */}
          {!localStorage.getItem('token') && (
            <Route path="/convite-medico/:code" element={<Suspense fallback={<PageSkeleton />}><DoctorInviteGatePage /></Suspense>} />
          )}
          <Route path="/como-validamos" element={<Suspense fallback={<PageSkeleton />}><HowWeValidatePage /></Suspense>} />
          {/* Portal de documentação da API: PÚBLICO (prospects leem antes de solicitar) — fora do shell autenticado. */}
          <Route path="/api-docs" element={<Suspense fallback={<PageSkeleton />}><ApiDocsPage /></Suspense>} />
          <Route path="/registrar" element={<RegisterPage />} />
          <Route path="/recuperar-senha" element={<ResetPage />} />
          <Route path="/doctor" element={<Suspense fallback={<PageSkeleton />}><DoctorPortalPage /></Suspense>} />
          {/* REMOVIDO 06/11 (dono): rotas de spike/comparação da migração ReUI não
              deviam ser acessíveis — eram protótipos internos. */}
          <Route path="/para-medicos" element={<Suspense fallback={<PageSkeleton />}><ParaMedicosPage /></Suspense>} />
          {/* Teleconsulta in-app (LiveKit): imersiva, SEM layout/menu/bottom-nav. Paciente e médico. */}
          <Route path="/teleconsulta/:id" element={<Suspense fallback={<PageSkeleton />}><TeleconsultaPage /></Suspense>} />
          {/* Backoffice ISOLADO do app do paciente: shell próprio (sem AppLayout/BottomNav/FloatingChat/menu de saúde). */}
          <Route path="/admin" element={<Suspense fallback={<PageSkeleton />}><AdminPage /></Suspense>} />
        </CustomRoutes>

        <Resource name="exams" list={ExamList} show={ExamShow} create={ExamCreate} options={{ label: 'Exames' }} icon={FactCheckOutlinedIcon} />
        {/* create é OBRIGATÓRIO: sem ele /patients/create caía na rota de EDIT com id="create" →
        403 da guarda de PII → checkError derrubava a sessão (bug do dono 28/09: biometria + expulso). */}
        <Resource name="patients" list={PatientList} edit={PatientEdit} create={PatientCreate} options={{ label: 'Dependentes' }} icon={Diversity3OutlinedIcon} />
        <Resource name="items" options={{ label: 'Itens' }} />
        <Resource name="analyses" options={{ label: 'Análises' }} />

        <CustomRoutes>
          <Route path="/perfil" element={<Suspense fallback={<PageSkeleton />}><ProfilePage /></Suspense>} />
          <Route path="/carteira" element={<Suspense fallback={<PageSkeleton />}><WalletPage /></Suspense>} />
          <Route path="/indique" element={<Suspense fallback={<PageSkeleton />}><InvitePage /></Suspense>} />
          <Route path="/perguntas" element={<Suspense fallback={<PageSkeleton />}><QuestionsPage /></Suspense>} />
          {/* Evolução 03/12 (VISIT): resumo da véspera da consulta (determinístico, sem IA). */}
          <Route path="/preparar-consulta" element={<Suspense fallback={<PageSkeleton />}><PrepareConsultPage /></Suspense>} />
          <Route path="/seguranca" element={<Suspense fallback={<PageSkeleton />}><SecurityPage /></Suspense>} />
          <Route path="/privacidade" element={<Suspense fallback={<PageSkeleton />}><PrivacyPage /></Suspense>} />
          {/* FAQ dentro do layout (era noLayout = "tela solta": sem voltar/menu/rodapé, e o link
          "voltar" jogava pra /landing). Agora é tela do app, com CTA de suporte in-app. */}
          <Route path="/faq" element={<Suspense fallback={<PageSkeleton />}><FaqPage /></Suspense>} />
          <Route path="*" element={<NotFoundPage />} />
          <Route path="/evolucao" element={<Suspense fallback={<PageSkeleton />}><EvolutionPage /></Suspense>} />
          <Route path="/familia" element={<Suspense fallback={<PageSkeleton />}><FamilyPage /></Suspense>} />
          <Route path="/tendencias" element={<Suspense fallback={<PageSkeleton />}><TrendsPage /></Suspense>} />
          <Route path="/linha-do-tempo" element={<Suspense fallback={<PageSkeleton />}><TimelinePage /></Suspense>} />
          <Route path="/relatorio" element={<Suspense fallback={<PageSkeleton />}><PanoramaPage /></Suspense>} />
          <Route path="/alterados" element={<Suspense fallback={<PageSkeleton />}><ValoresAlteradosPage /></Suspense>} />
          <Route path="/lembretes" element={<Suspense fallback={<PageSkeleton />}><RemindersPage /></Suspense>} />
          <Route path="/consultas" element={<Suspense fallback={<PageSkeleton />}><MinhasConsultasPage /></Suspense>} />
          <Route path="/medicoes" element={<Suspense fallback={<PageSkeleton />}><MeasurementsPage /></Suspense>} />
          {/* Histórico por métrica — detalhe da central de sinais (sub-rota: back-gesture
          Android funciona nativo; gráfico+períodos+tabela não cabem em dialog 360px). */}
          <Route path="/medicoes/historico/:type" element={<Suspense fallback={<PageSkeleton />}><MeasurementHistoryPage /></Suspense>} />
          {/* Saúde mental (PHQ-9/GAD-7) — entra pelo card da página Medições (sem item de menu). */}
          <Route path="/saude-mental" element={<Suspense fallback={<PageSkeleton />}><SaudeMentalPage /></Suspense>} />
          {/* Sinais Vitais (hub Health Connect) — PORTA pelo ActivityCard conectado: sem item
          de menu de propósito (exclusiva de quem conecta o celular; sem dado → convite). */}
          <Route path="/sinais" element={<Suspense fallback={<PageSkeleton />}><SinaisPage /></Suspense>} />
          <Route path="/composicao" element={<Suspense fallback={<PageSkeleton />}><BodyCompositionPage /></Suspense>} />
          <Route path="/alimentacao" element={<Suspense fallback={<PageSkeleton />}><FoodGuidePage /></Suspense>} />
          {/* /medicamentos era a única rota lazy SEM Suspense: sem fallback, a tela ficava em branco
              (ou estourava "component suspended") até o pedaço baixar. Mesmo esqueleto das outras. */}
          <Route path="/medicamentos" element={<Suspense fallback={<PageSkeleton />}><MedicationsPage /></Suspense>} />
          <Route path="/radar-hormonal" element={<Suspense fallback={<PageSkeleton />}><RadarHormonalPage /></Suspense>} />
          <Route path="/canetas-doses" element={<Suspense fallback={<PageSkeleton />}><CanetasDosesPage /></Suspense>} />
          <Route path="/vacinas" element={<Suspense fallback={<PageSkeleton />}><VaccinesPage /></Suspense>} />
          <Route path="/despesas" element={<Suspense fallback={<PageSkeleton />}><ExpensesPage /></Suspense>} />
          <Route path="/emergencia" element={<Suspense fallback={<PageSkeleton />}><EmergencyCardPage /></Suspense>} />
          <Route path="/diario" element={<Suspense fallback={<PageSkeleton />}><DiarioPage /></Suspense>} />
          <Route path="/chat" element={<Suspense fallback={<PageSkeleton />}><ChatPage /></Suspense>} />
          <Route path="/notificacoes" element={<Suspense fallback={<PageSkeleton />}><NotificationsPage /></Suspense>} />
          <Route path="/planos" element={<Suspense fallback={<PageSkeleton />}><PlansPage /></Suspense>} />
          <Route path="/medicos" element={<Suspense fallback={<PageSkeleton />}><MedicosPage /></Suspense>} />
          {/* Frente LINK (03/12): "Mostrar na consulta" e o consentimento pelo QR permanente do médico
              (dentro do shell logado: quem não está logado cai no login e volta pelo dxAfterLogin). */}
          <Route path="/mostrar-na-consulta" element={<Suspense fallback={<PageSkeleton />}><ConsultLinkPage /></Suspense>} />
          <Route path="/convite-medico/:code" element={<Suspense fallback={<PageSkeleton />}><DoctorInviteAcceptPage /></Suspense>} />
          <Route path="/encontrar" element={<Suspense fallback={<PageSkeleton />}><EncontrarEspecialistasPage /></Suspense>} />
          <Route path="/conquistas" element={<Suspense fallback={<PageSkeleton />}><ConquistasPage /></Suspense>} />
          <Route path="/suporte" element={<Suspense fallback={<PageSkeleton />}><SupportPage /></Suspense>} />
          <Route path="/suporte/:id" element={<Suspense fallback={<PageSkeleton />}><SupportPage /></Suspense>} />
          <Route path="/api" element={<Suspense fallback={<PageSkeleton />}><ApiPanelPage /></Suspense>} />
        </CustomRoutes>
      </Admin>
    </>
  );
};
