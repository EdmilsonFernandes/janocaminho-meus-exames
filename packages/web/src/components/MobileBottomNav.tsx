import { useEffect, useRef, useState } from 'react';
import { Box, Typography, useMediaQuery, useTheme } from '@mui/material';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslate } from 'react-admin';
import { useAppDrawer } from './drawerState';
import { RobotOrb } from './RobotOrb';
// Uma família só (Material Symbols "Rounded" cheio na aba ativa, "Outlined" nas outras): mesmo
// traço, mesmo canto e mesma caixa de 24px — antes misturava Alarm/Videocam/Menu de famílias
// diferentes e cada ícone parecia de um app.
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import HomeRoundedIcon from '@mui/icons-material/HomeRounded';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import DescriptionRoundedIcon from '@mui/icons-material/DescriptionRounded';
import CalendarMonthOutlinedIcon from '@mui/icons-material/CalendarMonthOutlined';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import GridViewOutlinedIcon from '@mui/icons-material/GridViewOutlined';
import GridViewRoundedIcon from '@mui/icons-material/GridViewRounded';
import { hapticNav } from '../utils/haptic';
import { afterPaint } from '../utils/snappy';
import { NAV_PILL } from '../theme';
import { primaryTabFor } from '../utils/menuPosition';

/**
 * MobileBottomNav Ultra-Premium — "Floating Glass Island" (Cápsula de Vidro Flutuante).
 * Design moderno em cápsula suspensa com lente óptica 3D, desfoque de fundo e micro-pontos de indicação.
 */
const NAV = [
  { icon: 'home', label: 'nav.home', to: '/' },
  { icon: 'exam', label: 'nav.exams', to: '/exams' },
  { icon: '', label: 'nav.ia', to: '/chat', robot: true },
  // Lembretes volta pra barra (dono 24/10: "sumiu" no drawer).
  { icon: 'lembretes', label: 'nav.reminders', to: '/lembretes' },
] as const;
// BARRA MAIS LIMPA (28/11/26, pedido do dono): Consultas saiu da barra — 2 abas de cada lado do
// robô, que agora fica no centro exato. Consultas continua no menu ("Consultas e médicos", com o
// selo "hoje"/"ao vivo") e na aba Consultas da Agenda; a teleconsulta do dia segue no Início.
// "MAIS" NUNCA APAGA (03/12/26): a lista fixa de rotas "secundárias" esquecia 12 telas (/diario,
// /saude-mental, /faq, /carteira…) e nelas a barra inteira ficava apagada. Agora vale a regra
// inversa: "Mais" acende em QUALQUER tela que não seja uma das 4 abas (utils/menuPosition.ts).

export const MobileBottomNav = () => {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const isDark = theme.palette.mode === 'dark';
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { openDrawer } = useAppDrawer();
  const translate = useTranslate();
  const navRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    // Altura REALMENTE coberta (30/11/26): do ponto mais alto da barra — o robô central sobe ~12px
    // acima dela — até o fim da tela, incluindo o recuo inferior (10px ou a área de gesto). Antes era
    // offsetHeight+16 e o último card ficava encostado/escondido atrás da barra em telas com
    // barra de gestos. O shell (App.tsx) soma +14px em cima disto no .RaLayout-content.
    const update = () => {
      const r = el.getBoundingClientRect();
      if (!r.height) return;
      let top = r.top;
      // Filho escondido (display:none → retângulo todo zero) devolvia top=0 e a barra "cobria" a tela
      // inteira: ~850px de vazio no fim de TODA tela (bug do 648). Ignora caixa sem tamanho e limita
      // o quanto um filho pode subir acima da barra (o robô sobe ~12px; 40px é folga).
      el.querySelectorAll('button > *').forEach((c) => {
        const cr = (c as HTMLElement).getBoundingClientRect();
        if (!cr.width || !cr.height) return;
        if (cr.top < top) top = cr.top;
      });
      top = Math.max(top, r.top - 40);
      const covered = Math.ceil(window.innerHeight - top) + 8;
      document.documentElement.style.setProperty('--me-bottom-nav-h', `${Math.min(Math.max(covered, 76), 200)}px`);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('resize', update);
    return () => { ro.disconnect(); window.removeEventListener('resize', update); document.documentElement.style.removeProperty('--me-bottom-nav-h'); };
  }, []);

  // ABA ACENDE NO TOQUE: a tela nova pode levar centenas de ms para montar; sem isto a barra só
  // mudava quando a tela inteira ficava pronta ("toquei e demorou"). A aba tocada acende já, a
  // navegação começa no quadro seguinte, e o estado otimista sai quando a rota muda de fato.
  const [pendingTo, setPendingTo] = useState<string | null>(null);
  useEffect(() => { setPendingTo(null); }, [pathname]);
  const go = (to: string) => {
    if (to === pathname) return;
    setPendingTo(to);
    afterPaint(() => navigate(to));
  };

  if (!isMobile) return null;
  const shownPath = pendingTo ?? pathname;
  const active = (to: string) => (to === '/' ? shownPath === '/' : shownPath.startsWith(to));
  // "Mais" acende sempre que a tela atual NÃO é uma das abas principais (antes /lembretes acendia Agenda e Mais juntos).
  const maisActive = primaryTabFor(shownPath) === null;

  const item = (it: { icon: string; label: string; to: string; robot?: boolean }, onClick?: () => void, on?: boolean) => (
    <Box key={it.to} component="button" type="button" aria-current={on ? 'page' : undefined}
      aria-label={it.robot ? 'Dr. Exame — conversar com a IA' : translate(it.label)}
      onClick={() => { hapticNav(); (onClick ?? (() => go(it.to)))(); }} sx={{
      // 5 colunas iguais: o robô fica no centro exato e cada ícone na mesma posição em toda tela.
      flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      py: 0.5, cursor: 'pointer', userSelect: 'none',
      background: 'transparent', border: 'none', fontFamily: 'inherit', textAlign: 'center',
      borderRadius: '12px', outline: 'none',
      '&:focus-visible': { boxShadow: '0 0 0 3px rgba(32,178,170,0.55)' },
      color: on ? (isDark ? '#5fc9c3' : '#178f89') : (isDark ? 'rgba(255,255,255,0.55)' : 'rgba(30,41,59,0.68)'),
      position: 'relative',
      transition: 'color .18s ease, transform .12s ease, background-color .25s cubic-bezier(.16,1,.3,1), padding .25s cubic-bezier(.16,1,.3,1), border-radius .25s cubic-bezier(.16,1,.3,1)',
      '&:active': { transform: 'scale(.94)' },
      // Pill da tab ativa (polish 10/26): fundo teal translúcido + padding generoso.
      // O robô não ganha a pílula: o "aceso" dele é a própria aura (RobotOrb).
      // Pílula com 2px nas laterais (30/11/26): o NAV_PILL.padding de 14px comia 28px da coluna e era
      // ISSO que cortava "Agenda" em "Agen…" quando a aba estava ativa.
      ...(on && !it.robot ? { background: NAV_PILL.bg, padding: '6px 2px', borderRadius: NAV_PILL.radius, alignSelf: 'stretch' } : {}),
    }}>
      {it.robot ? (
        <RobotOrb on={!!on} dark={isDark} />
      ) : (
        <Box sx={{
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          height: 24,
          transform: on ? 'scale(1.12) translateY(-1px)' : 'scale(1)',
          filter: on ? 'drop-shadow(0 2px 8px rgba(32,178,170,0.45))' : 'none',
          transition: 'transform .2s cubic-bezier(.16,1,.3,1), filter .2s ease',
          '& svg': { fontSize: 22 }
        }}>
          {it.icon === 'home' && (on ? <HomeRoundedIcon /> : <HomeOutlinedIcon />)}
          {it.icon === 'exam' && (on ? <DescriptionRoundedIcon /> : <DescriptionOutlinedIcon />)}
          {it.icon === 'lembretes' && (on ? <CalendarMonthRoundedIcon /> : <CalendarMonthOutlinedIcon />)}
        </Box>
      )}
      <Typography sx={{
        // 11px (30/11/26): "Agenda" saía "Agen…" em 360–430px. Com 5 colunas iguais e px 0, 11px cabe
        // inteiro (6 letras ≈ 38px numa coluna ≥ 64px); clip em vez de "…" se a fonte do sistema for enorme.
        fontSize: 11,
        fontWeight: on ? 800 : 500,
        // LEGENDA "IA" SOB O ROBÔ (03/12/26): o botão central grande não dizia o que abre. A legenda
        // entra na folga que já existia embaixo do robô (o orb é elevado -9px) sem crescer a cápsula
        // (60px) nem empurrar nada: margem negativa -7px + linha de 11px. 10px cabe até em 320px.
        mt: it.robot ? '-7px' : 0.2,
        ...(it.robot ? { fontSize: 10, lineHeight: '11px', fontWeight: 800 } : {}),
        fontFamily: 'Poppins, sans-serif',
        textAlign: 'center',
        // FONTE AMPLIADA (27/11/26, Android a 130%): com 'visible' os rótulos invadiam o vizinho
        // ("ExamesConsultas", "AgendaMais"). Agora cada rótulo fica na sua coluna e, se não couber,
        // termina em "…" — o ícone e o nome completo (aria-label) continuam lá.
        overflow: 'hidden',
        textOverflow: 'clip',
        whiteSpace: 'nowrap',
        maxWidth: '100%',
        px: 0,
        letterSpacing: '-0.01em',
        display: 'block',
      }}>
        {translate(it.label)}
      </Typography>
    </Box>
  );

  const maisItem = (on: boolean, onClick?: () => void) => (
    <Box component="button" type="button" aria-label={translate('nav.more')} aria-current={on ? 'page' : undefined} onClick={() => { hapticNav(); onClick?.(); }} sx={{
      // 5 colunas iguais: o robô fica no centro exato e cada ícone na mesma posição em toda tela.
      flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      py: 0.5, cursor: 'pointer', userSelect: 'none',
      background: 'transparent', border: 'none', fontFamily: 'inherit', textAlign: 'center',
      borderRadius: '12px', outline: 'none',
      '&:focus-visible': { boxShadow: '0 0 0 3px rgba(32,178,170,0.55)' },
      color: on ? (isDark ? '#5fc9c3' : '#178f89') : (isDark ? 'rgba(255,255,255,0.55)' : 'rgba(30,41,59,0.68)'),
      position: 'relative',
      transition: 'color .18s ease, transform .12s ease, background-color .25s cubic-bezier(.16,1,.3,1), padding .25s cubic-bezier(.16,1,.3,1), border-radius .25s cubic-bezier(.16,1,.3,1)',
      '&:active': { transform: 'scale(.94)' },
      // Pill da tab ativa (polish 10/26): fundo teal translúcido + padding generoso.
      ...(on ? { background: NAV_PILL.bg, padding: '6px 2px', borderRadius: NAV_PILL.radius, alignSelf: 'stretch' } : {}),
    }}>
      <Box sx={{
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        height: 24,
        transform: on ? 'scale(1.12) translateY(-1px)' : 'scale(1)',
        filter: on ? 'drop-shadow(0 2px 8px rgba(32,178,170,0.45))' : 'none',
        transition: 'transform .25s cubic-bezier(.16,1,.3,1), filter .25s ease',
        '& svg': { fontSize: 22 }
      }}>
        {on ? <GridViewRoundedIcon /> : <GridViewOutlinedIcon />}
      </Box>
      <Typography sx={{
        fontSize: 11,
        fontWeight: on ? 800 : 500,
        mt: 0.2,
        fontFamily: 'Poppins, sans-serif',
        letterSpacing: '-0.01em',
        textAlign: 'center',
        // FONTE AMPLIADA (27/11/26, Android a 130%): com 'visible' os rótulos invadiam o vizinho
        // ("ExamesConsultas", "AgendaMais"). Agora cada rótulo fica na sua coluna e, se não couber,
        // termina em "…" — o ícone e o nome completo (aria-label) continuam lá.
        overflow: 'hidden',
        textOverflow: 'clip',
        whiteSpace: 'nowrap',
        maxWidth: '100%',
        px: 0,
      }}>
        {translate('nav.more')}
      </Typography>
    </Box>
  );

  return (
    <Box ref={navRef} component="nav" sx={{
      position: 'fixed',
      bottom: 'max(10px, env(safe-area-inset-bottom))',
      left: { xs: 12, sm: 24 },
      right: { xs: 12, sm: 24 },
      maxWidth: 460,
      '@media (max-width:359.95px)': { left: 6, right: 6 },
      margin: '0 auto',
      height: 60,
      borderRadius: '16px',
      zIndex: 1100,
      display: 'flex', justifyContent: 'space-around', alignItems: 'center',
      // Vidro Flutuante 3D (Floating Island Lens):
      // Fosco de ALTA opacidade (30/11/26): a 72% o conteúdo atrás "vazava" e brigava com os rótulos.
      bgcolor: isDark ? 'rgba(18, 28, 28, 0.95)' : 'rgba(255, 255, 255, 0.95)',
      backdropFilter: 'blur(12px) saturate(160%)',
      WebkitBackdropFilter: 'blur(12px) saturate(160%)',
      border: '1px solid',
      borderColor: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(226,232,240,0.8)',
      // sombra = só o que flutua (design system), mas discreta e neutra — sem halo teal.
      boxShadow: isDark
        ? '0 8px 24px rgba(0,0,0,0.5)'
        : '0 6px 20px rgba(15,23,42,0.08), 0 1px 3px rgba(15,23,42,0.05)',
    }}>
      {NAV.map((it) => item(it, undefined, active(it.to)))}
      {maisItem(maisActive, () => openDrawer())}
    </Box>
  );
};
