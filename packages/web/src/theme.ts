import { defaultTheme } from 'react-admin';
import { createTheme, alpha, Theme } from '@mui/material/styles';

// Tema "Dr. Exame" — teal (#20B2AA) + cobre (#D4A574), robô mascote, cards arredondados,
// fontes Poppins (títulos) + Inter (texto). Vibe clínica + amigável + premium.
//
// DARK MODE: buildTheme(mode) gera um tema por modo. O react-admin recebe `theme` (light)
// + `darkTheme` (dark) e troca sozinho conforme a escolha do usuário (persistida em localStorage).
// Cores de MARCA (teal/cobre, gradientes dos botões) são idênticas nos dois modos — são acentos
// e legíveis nos dois. Só as SUPERFÍCIES (bg, texto, bordas) mudam, via tokens da paleta.

const FONT_BODY = '"Inter", "Segoe UI", Roboto, system-ui, -apple-system, sans-serif';
const FONT_HEAD = '"Poppins", "Inter", "Segoe UI", Roboto, system-ui, sans-serif';

// Paletas por modo. primary/secondary (marca) e semânticas iguais; só superfícies mudam.
const LIGHT_PALETTE = {
  background: { default: '#FAFBFC', paper: '#ffffff' },
  text: { primary: '#1a202c', secondary: '#64748b' },
  divider: 'rgba(0,0,0,.06)',
};
const DARK_PALETTE = {
  background: { default: '#0f1818', paper: '#1a2424' },
  text: { primary: '#e8eef0', secondary: '#94a3b8' },
  divider: '#2a3636',
};

const BRAND = {
  primary: { main: '#20b2aa', dark: '#178f89', light: '#5fc9c3', contrastText: '#fff' },
  secondary: { main: '#d4a574', dark: '#b88a54', light: '#e0bc97', contrastText: '#fff' },
  // AA (auditoria 8K 19/11): -500 com branco dava 3.6–3.9:1 ("Pronto", botões de erro).
  // Agora -700 — pares DOS MESMOS tons que SEM.ok/warn/bad/info.light e dangerText:
  // contained (bg+branco) E outlined (texto sobre papel claro) passam em 4.5:1.
  success: { main: '#047857', contrastText: '#fff' },
  warning: { main: '#b45309', contrastText: '#fff' },
  error: { main: '#dc2626', contrastText: '#fff' },
  info: { main: '#0369a1', contrastText: '#fff' },
  // Premium (Dr. Exame Pro / acentos "especiais") — indigo. Antes espalhado como #6366f1/#4f46e5
  // em vários componentes (BiologicalAge, DoctorPortal, NextBestAction). Centralizado p/ consistência.
  premium: { main: '#6366f1', dark: '#4f46e5', light: '#818cf8', contrastText: '#fff' },
};

// Sombras com tom teal. No dark, sombras mais profundas/escuras ficam melhor.
const SHADOWS_LIGHT = [
  'none',
  '0 1px 2px rgba(32,178,170,0.05)',
  '0 2px 6px rgba(0,0,0,0.05)',
  '0 4px 10px rgba(0,0,0,0.06)',
  '0 6px 14px rgba(0,0,0,0.07)',
  '0 8px 18px rgba(0,0,0,0.08)',
  '0 12px 24px rgba(0,0,0,0.08)',
  '0 16px 32px rgba(0,0,0,0.09)',
  '0 20px 40px rgba(32,178,170,0.12)',
  ...Array(16).fill('0 20px 40px rgba(32,178,170,0.12)'),
];
const SHADOWS_DARK = [
  'none',
  '0 1px 2px rgba(0,0,0,0.4)',
  '0 2px 6px rgba(0,0,0,0.45)',
  '0 4px 10px rgba(0,0,0,0.5)',
  '0 6px 14px rgba(0,0,0,0.55)',
  '0 8px 18px rgba(0,0,0,0.55)',
  '0 12px 24px rgba(0,0,0,0.6)',
  '0 16px 32px rgba(0,0,0,0.6)',
  '0 20px 40px rgba(0,0,0,0.65)',
  ...Array(16).fill('0 20px 40px rgba(0,0,0,0.65)'),
];

const TYPOGRAPHY = {
  fontFamily: FONT_BODY,
  h1: { fontFamily: FONT_HEAD, fontWeight: 800, fontSize: 'clamp(2rem, 5vw, 3rem)', letterSpacing: '-0.03em' },
  h2: { fontFamily: FONT_HEAD, fontWeight: 800, fontSize: 'clamp(1.6rem, 4vw, 2.25rem)', letterSpacing: '-0.02em' },
  h3: { fontFamily: FONT_HEAD, fontWeight: 800, fontSize: 'clamp(1.3rem, 3vw, 1.75rem)', letterSpacing: '-0.01em' },
  h4: { fontFamily: FONT_HEAD, fontSize: '1.75rem', fontWeight: 800, letterSpacing: '-0.02em' },
  h5: { fontFamily: FONT_HEAD, fontSize: '1.35rem', fontWeight: 700, letterSpacing: '-0.02em' },
  h6: { fontFamily: FONT_HEAD, fontSize: '1.1rem', fontWeight: 700, letterSpacing: '-0.02em' },
  subtitle1: { fontFamily: FONT_HEAD, fontWeight: 600 },
  subtitle2: { fontFamily: FONT_HEAD, fontWeight: 600 },
  fontSize: 14,
  body1: { fontSize: '1rem', lineHeight: 1.6 },
  body2: { fontSize: '0.875rem', lineHeight: 1.5 },
  button: { fontFamily: FONT_HEAD, fontSize: '0.875rem', textTransform: 'none', fontWeight: 700 },
  caption: { fontSize: '0.75rem' },
};

/**
 * Tokens de LAYOUT (single source of truth p/ maxWidth/padding das páginas).
 * Usar via <PageContainer>. Elimina os maxWidth inventados tela-a-tela
 * (400/480/520/.../1080). ADITIVO — não altera nada existente, só centraliza.
 */
export const LAYOUT = {
  content: 1280, // páginas de conteúdo/config/listas — preenche a área no desktop (mobile continua 100%). Antes 720 = "fininho" vs dashboard wide.
  wide: 1440,    // data-heavy (Dashboard, Trends, ValoresAlterados, ExamShow) — preenche a área de conteúdo no desktop (shell centrado em 1728 → área ~1488px). Mobile continua 100%.
  narrow: 480,   // cartão único (EmergencyCard)
  // OBS: o padding inferior (clearance da MobileBottomNav) é responsabilidade do SHELL
  // (AppLayout → .RaLayout-content usa calc(var(--me-bottom-nav-h) + 14px)). Páginas NÃO
  // devem somar o próprio pb p/ o rodapé — dobra o espaço (ex.: ExamList tinha +84px).
} as const;

/**
 * Raios consolidados (theme já define shape 14 / Card 16 / Button 12 / Chip 8).
 * ⚠️ DEVEM SER STRING (com px). O `sx` do MUI multiplica borderRadius NUMÉRICO por
 * `theme.shape.borderRadius` (14) — ex.: `12` vira `168px` (=12×14) → vira "blob/pílula"
 * em elementos baixos (items do Alterados). String NÃO é multiplicada (probe `12px`→12px).
 * Já validado via DOM eval (commit anterior usava `${RADIUS.x}px` como escape manual).
 */
/**
 * ESCALA DE RAIO OFICIAL (auditoria DS 04/09: 401 literais em 14 valores distintos):
 *   sm='8px'    → chips, inputs, ícones-box pequenos
 *   md='12px'   → list items, cards internos, botões (aliases: button/tile)
 *   card='16px' → cards de conteúdo (padrão AppCard)
 *   pill='999px'→ pílulas/badges arredondados
 * sectionCard 14→12 e pill 99→999: harmoniza os 21+15 usos do token com a escala
 * (o codemod desta auditoria normalizou os literais 6/9/10→8, 14→12, 18/20/22/24→16).
 */
// Tokens PUROS vivem em ./tokens.ts (sem MUI — carregáveis em testes node; importar
// theme.ts em ambiente de teste node quebra no createTheme). Aqui só RE-EXPORTA p/
// compatibilidade dos imports existentes `from '../theme'`.
export { RADIUS, COPPER, SEM } from './tokens';
export type { SemKey } from './tokens';
import { COPPER } from './tokens';
/** Texto cobre AA nos dois modos: tom 800 no light (≥4,5:1 sobre papel), tom claro no dark. */
export const copperText = (mode: 'light' | 'dark') => (mode === 'dark' ? COPPER.main : COPPER.textAA);
/** Texto teal AA nos dois modos (D3 27/09): #20b2aa/#178f89 como TEXTO no light davam 2,5–3,9:1
 *  sobre papel — links/ações passam a usar teal-700 no light e o teal claro no dark. */
export const tealText = (mode: 'light' | 'dark') => (mode === 'dark' ? '#5fc9c3' : '#0f766e');
// 28/09 (bug bash do dono): vermelho #ef4444/#dc2626 ilegível em dark — mesmo padrão
// do tealText: tom AA por modo p/ texto/ícone de ALERTA.
export const dangerText = (mode: 'light' | 'dark') => (mode === 'dark' ? '#f87171' : '#dc2626');

/**
 * Pill da TAB ATIVA do MobileBottomNav (polish 10/26): fundo teal da marca a ~10%,
 * padding 8px 14px e raio 14px. Fonte única p/ o nav não inventar literal.
 */
export const NAV_PILL = {
  bg: 'rgba(32,178,170,.10)',
  padding: '8px 14px',
  radius: '14px',
} as const;

export type ThemeMode = 'light' | 'dark';

/**
 * F7 (29/09 — "letrinhas difíceis de ler no Samsung Ultra"): escala de texto do USUÁRIO.
 *
 * COMO O MUI v7 REALMENTE ESCALA (verificado): as variantes de typography são strings em
 * REM ('0.875rem'…) — `typography.fontSize`/`htmlFontSize` NÃO as recalculam (createTypography
 * só usa htmlFontSize no `pxToRem`). O que amplia TUDO proporcionalmente é o font-size RAIZ
 * do <html> (1rem = esse valor). Então o tema 'large' sobe o html de 16→18px (×1,125):
 * variantes do tema (body1/2, títulos, caption, button), textos de componentes MUI que usam
 * pxToRem (Chip, Tabs…) e literais rem do sx crescem JUNTOS. `typography.fontSize` 14→16 é
 * o bump semântico do par (não move variantes sozinho — fica p/ quem lê theme.typography.fontSize).
 *
 * LIMITAÇÃO HONESTA (documentada no toggle do Perfil): fontSize px EXPLÍCITO no sx (tiles
 * do dashboard, números grandes, labels de listas) NÃO escala — esses seguem o piso de 12px
 * do F7. Layout NÃO estica: espaçamento MUI é px e nenhum width/height/padding do app usa rem.
 */
export type TextScale = 'normal' | 'large';

export const buildTheme = (mode: ThemeMode, textScale: TextScale = 'normal'): Theme => {
  const isDark = mode === 'dark';
  const isLarge = textScale === 'large';
  const surfaces = isDark ? DARK_PALETTE : LIGHT_PALETTE;
  const hoverAlpha = alpha('#20b2aa', isDark ? 0.12 : 0.07);
  const activeAlpha = alpha('#20b2aa', isDark ? 0.20 : 0.12);
  const activeColor = isDark ? '#5fc9c3' : '#178f89';

  return createTheme({
    ...defaultTheme,
    palette: {
      mode,
      ...BRAND,
      ...surfaces,
    },
    shape: { borderRadius: 14 }, // base do tema (multiplicador) — DEVE ser número. Não mexer (codemod pegou por engano).
    typography: isLarge ? { ...TYPOGRAPHY, fontSize: 16 } : TYPOGRAPHY,
    shadows: (isDark ? SHADOWS_DARK : SHADOWS_LIGHT) as any,
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          // DADOS CLÍNICOS (auditoria 8K 19/11: tabular-nums 0/27 no laudo — colunas de
          // valores desalinhadas). Dígito tabular GERAL: exames, datas e contagens alinham
          // em qualquer contexto, herança global pela body.
          body: { fontVariantNumeric: 'tabular-nums', WebkitFontSmoothing: 'antialiased' },
          // TROCA DE TEMA: nada de `'*': { transition }` (26/11/26). Aquela regra animava fundo, borda
          // e texto de CADA elemento da página ao mesmo tempo e ainda atrasava em 180 ms toda resposta
          // de toque (o "pressionado" esmaecia em vez de aparecer). A troca agora é um esmaecer único
          // da tela (View Transition, utils/snappy.ts), feito pela placa de vídeo.
          '::view-transition-old(root), ::view-transition-new(root)': { animationDuration: '170ms', animationTimingFunction: 'ease-out' },
          // Focus ring teal global (a11y WCAG 2.4.7) — antes: zero focus rings visíveis (MUI default é azul).
          '*:focus-visible': { outline: `2px solid ${isDark ? '#5fc9c3' : '#178f89'}`, outlineOffset: 2 },
          'button:focus-visible, a:focus-visible, [role="button"]:focus-visible': { outlineOffset: 3 },
          // SUPERFÍCIES DO NAVEGADOR (craft-floor): as peças que não desenhamos ainda carregam o
          // design. Seleção teal, scrollbar fina e discreta, sem flash azul no toque — o sinal
          // barato de "app grande" (iFood-nível) que quase ninguém tematiza.
          '::selection': { background: isDark ? 'rgba(32,178,170,.35)' : 'rgba(32,178,170,.22)', color: 'inherit' },
          '*::-webkit-scrollbar': { width: 10, height: 10 },
          '*::-webkit-scrollbar-track': { background: 'transparent' },
          '*::-webkit-scrollbar-thumb': {
            background: isDark ? 'rgba(148,163,184,.25)' : 'rgba(100,116,139,.22)',
            borderRadius: 999,
            border: '2px solid transparent',
            backgroundClip: 'content-box',
            '&:hover': { background: isDark ? 'rgba(148,163,184,.4)' : 'rgba(23,143,137,.38)', backgroundClip: 'content-box' },
          },
          'html': {
            WebkitTapHighlightColor: 'transparent', scrollBehavior: 'smooth', overscrollBehavior: 'none',
            // F7 "Aa Texto grande": raiz rem maior = toda a tipografia rem do app cresce ×1,125.
            // Mantemos typography.htmlFontSize no default (16) DE PROPÓSITO: o pxToRem continua
            // dividindo por 16, então os tamanhos que ele gera (Chip, Tabs…) também escalam.
            ...(isLarge ? { fontSize: '18px' } : {}),
          },
          // MOBILE-NATIVE (skill): tap sem o delay de double-tap-zoom em tudo que é tocável.
          'button, a, [role="button"]': { touchAction: 'manipulation' },
          // MOBILE-NATIVE (skill): iOS Safari dá zoom da página ao focar input <16px e NÃO
          // volta ao dar blur. Em telas touch o piso dos campos é 16px (desktop mantém o
          // desenho fino). Zoom do usuário NUNCA é desativado (regra de acessibilidade).
          '@media (hover: none) and (pointer: coarse)': {
            'input, textarea, select, .MuiInputBase-input': { fontSize: 16 },
          },
        },
      },
      // RESPOSTA AO TOQUE: a ondulação do MUI espera ~80 ms para começar (para não disparar ao rolar).
      // Em tela de toque, o botão também escurece NA HORA em que o dedo encosta, como botão nativo.
      MuiButtonBase: {
        styleOverrides: {
          root: {
            '@media (hover: none) and (pointer: coarse)': {
              transition: 'opacity 90ms ease-out',
              '&:active': { opacity: 0.72 },
            },
          },
        },
      },
      MuiInputBase: {
        styleOverrides: {
          input: {
            // PISO 16px EM TELA TOUCH (zoom do iOS Safari): campo com fonte <16px dá zoom
            // da página ao focar — e o zoom NÃO volta ao desfocar (drub no layout inteiro).
            // Medição 10/2026: inputs resolviam 15px — a regra do MuiCssBaseline PERDE a
            // cascata para o `font: inherit` do próprio componente; styleOverrides é a
            // camada que ganha. max() preserva campos maiores (tema "Aa Texto grande" e
            // sx >16px). Zoom do usuário permanece LIVRE (nada de user-scalable=no).
            '@media (hover: none) and (pointer: coarse)': { fontSize: 'max(1rem, 1em)' },
          },
        },
      },
      MuiDrawer: {
        styleOverrides: {
          paper: {
            background: isDark
              ? 'linear-gradient(180deg,#1a2424 0%, #121818 100%)'
              : '#ffffff',
            borderRight: `1px solid ${surfaces.divider}`,
            width: 264,
          },
        },
      },
      // Avisos (toast) sobem acima da barra inferior no celular: antes cobriam Início/Exames/Agenda.
      // A variável só existe enquanto a barra está na tela; fora dela (login, páginas públicas) vale 0.
      MuiSnackbar: {
        styleOverrides: {
          root: { '@media (max-width:599.95px)': { bottom: 'calc(var(--me-bottom-nav-h, 0px) + 12px)' } },
        },
      },
      MuiCard: {
        styleOverrides: {
          root: {
            borderRadius: '20px',
            // HAIRLINE-FIRST (auditoria 8K 19/11 + craft-floor: elevação declarada UMA vez —
            // borda OU sombra, nunca as duas = "ghost card"). Superfície em REPOUSO = borda
            // 1px; sombra fica para flutuantes (dialog/menu) e para o press (abaixo).
            boxShadow: 'none',
            border: `1px solid ${isDark ? '#2a3636' : '#d8ece9'}`,
            // Press state (feel nativo): card 'respira' leve ao toque E a sombra afunda junto
            // (0 2px 12px → 0 1px 6px) — o par transform+shadow vende a sensação de profundidade.
            transition: 'transform .12s ease, box-shadow .2s ease',
            '&:active': {
              transform: 'scale(0.985)',
              boxShadow: isDark
                ? '0 1px 6px rgba(0,0,0,.45)'
                : '0 1px 6px rgba(0,0,0,.06)',
            },
            // prefers-reduced-motion: desliga o motion do press (transform) e as transições.
            '@media (prefers-reduced-motion: reduce)': {
              transition: 'none',
              '&:active': { transform: 'none' },
            },
          },
        },
      },
      MuiButton: {
        styleOverrides: {
          root: {
            borderRadius: '12px', padding: '10px 20px', fontWeight: 700, fontFamily: FONT_HEAD,
            // DARK: mains agora -700 (AA no contained); o TEXTO dos outlined clareia para o
            // par SEM.dark — legível sobre paper escuro sem abdicar do AA no contained.
            ...(isDark ? {
              '&.MuiButton-outlinedError': { color: '#f87171', borderColor: 'rgba(248,113,113,.5)' },
              '&.MuiButton-outlinedSuccess': { color: '#34d399', borderColor: 'rgba(52,211,153,.5)' },
              '&.MuiButton-outlinedWarning': { color: '#fbbf24', borderColor: 'rgba(251,191,36,.5)' },
              '&.MuiButton-outlinedInfo': { color: '#38bdf8', borderColor: 'rgba(56,189,248,.5)' },
            } : {}),
            // DESABILITADO NÃO PODE PARECER O BOTÃO PRINCIPAL (25/11/26): o gradiente de marca é
            // `background` (imagem) e o estado disabled do MUI só troca `background-color` — o
            // "Continuar" desabilitado ficava teal com texto escuro por cima (parecia ativo, não
            // respondia e mal se lia). Vale para todo `contained` (inclusive GradientButton e
            // gradientes via sx: este seletor tem especificidade maior). Superfície neutra, texto
            // cinza legível (≥4,5:1), sem gradiente e sem sombra. O habilitado não é tocado.
            '&.MuiButton-contained.Mui-disabled': {
              background: isDark ? 'rgba(255,255,255,0.10)' : '#e5e9ec',
              color: isDark ? 'rgba(255,255,255,0.58)' : '#5b6670',
              boxShadow: 'none',
            },
          },
          containedPrimary: {
            background: 'linear-gradient(135deg, #20b2aa, #178f89)',
            boxShadow: '0 4px 12px rgba(32,178,170,0.30)',
            '&:hover': { background: 'linear-gradient(135deg, #1ba39c, #137a74)', boxShadow: '0 6px 16px rgba(32,178,170,0.40)' },
            // HOVER PRESO (skill mobile-native): no toque o :hover aplica no tap e FICA.
            // Em telas touch o hover repete o estado base — o feedback fica pro ripple/active.
            '@media (hover: none)': {
              '&:hover': { background: 'linear-gradient(135deg, #20b2aa, #178f89)', boxShadow: '0 4px 12px rgba(32,178,170,0.30)' },
            },
          },
          containedSecondary: {
            background: 'linear-gradient(135deg, #d4a574, #b88a54)',
            boxShadow: '0 4px 12px rgba(212,165,116,0.30)',
            '&:hover': { background: 'linear-gradient(135deg, #c89863, #a87a4a)' },
            '@media (hover: none)': {
              '&:hover': { background: 'linear-gradient(135deg, #d4a574, #b88a54)' },
            },
          },
        },
      },
      MuiChip: { styleOverrides: { root: { fontWeight: 600, borderRadius: '12px' } } },
      MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
      MuiAppBar: {
        styleOverrides: {
          root: {
            position: 'sticky',
            top: 0,
            paddingTop: 'env(safe-area-inset-top)',
            background: isDark ? 'rgba(15,22,22,0.68)' : 'rgba(255,255,255,0.72)',
            // FROSTED GLASS real (direção "vidro clean / app grande"): blur alto + saturate
            // realça o que passa por trás — era blur(12) opaco .92, parecia só cinza claro.
            backdropFilter: 'blur(18px) saturate(160%)',
            WebkitBackdropFilter: 'blur(18px) saturate(160%)',
            borderBottom: `1px solid ${surfaces.divider}`,
            boxShadow: 'none',
            color: surfaces.text.primary,
          },
        },
      },
      MuiListItemButton: {
        styleOverrides: {
          root: {
            borderRadius: '12px',
            margin: '3px 10px',
            transition: 'transform .1s ease, background-color .15s ease',
            '&:hover': { background: hoverAlpha },
            // HOVER PRESO (skill mobile-native): menu lateral era o pior caso — o item tocado
            // ficava teal até tocar em outro. No toque, hover não pinta (item ativo tem classe
            // própria abaixo e NÃO é afetado).
            '@media (hover: none)': { '&:hover': { background: 'transparent' } },
            '&:active': { transform: 'scale(0.97)' },
            '&.RaMenuItem-activeMenuItem, &[class*="active"]': {
              background: activeAlpha,
              color: activeColor,
              fontWeight: 700,
            },
          },
        },
      },
      // ReUI Alert soft (dono 30/10): UM override restyla os ~42 arquivos com <Alert> —
      // fundo suave por severidade + borda da mesma família + ícone forte + radius 14.
      // Vale pros variants standard (os usados no app); filled/outlined ficam do MUI.
      MuiAlert: {
        styleOverrides: {
          root: { borderRadius: '14px', fontWeight: 500, alignItems: 'center' },
          standardSuccess: isDark
            ? { backgroundColor: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.35)', color: '#6ee7b7', '& .MuiAlert-icon': { color: '#34d399' } }
            : { backgroundColor: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.3)', color: '#065f46', '& .MuiAlert-icon': { color: '#059669' } },
          standardError: isDark
            ? { backgroundColor: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5', '& .MuiAlert-icon': { color: '#f87171' } }
            : { backgroundColor: 'rgba(239,68,68,0.07)', border: '1px solid rgba(239,68,68,0.3)', color: '#991b1b', '& .MuiAlert-icon': { color: '#dc2626' } },
          standardWarning: isDark
            ? { backgroundColor: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.35)', color: '#fcd34d', '& .MuiAlert-icon': { color: '#fbbf24' } }
            : { backgroundColor: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.32)', color: '#92400e', '& .MuiAlert-icon': { color: '#d97706' } },
          standardInfo: isDark
            ? { backgroundColor: 'rgba(32,178,170,0.12)', border: '1px solid rgba(32,178,170,0.35)', color: '#7fe0d9', '& .MuiAlert-icon': { color: '#5fc9c3' } }
            : { backgroundColor: 'rgba(32,178,170,0.08)', border: '1px solid rgba(32,178,170,0.3)', color: '#0f766e', '& .MuiAlert-icon': { color: '#178f89' } },
        },
      },
      MuiAlertTitle: {
        styleOverrides: {
          root: { fontWeight: 800, fontFamily: '"Poppins","Inter",sans-serif', marginBottom: 2 },
        },
      },
      // ReUI autocomplete (dono 30/10): os 8+ Autocomplete do app ganham dropdown
      // premium — papel radius 16, sombra funda, opção com hover/selected teal.
      MuiAutocomplete: {
        styleOverrides: {
          paper: {
            borderRadius: '16px',
            boxShadow: isDark ? '0 16px 40px rgba(0,0,0,0.5)' : '0 16px 40px rgba(15,90,86,0.16)',
            border: `1px solid ${surfaces.divider}`,
          },
          option: {
            borderRadius: '10px',
            margin: '2px 6px',
            fontWeight: 500,
            '&[aria-selected="true"]': { backgroundColor: isDark ? 'rgba(32,178,170,0.18)' : 'rgba(32,178,170,0.12)', fontWeight: 700 },
            '&.Mui-focused': { backgroundColor: isDark ? 'rgba(32,178,170,0.12)' : 'rgba(32,178,170,0.08)' },
          },
          listbox: { padding: '6px 0' },
        },
      },
      // TOUCH (craft-floor): icon-buttons pequenos (28px) ganham hitbox fantasma de ~44px em
      // telas touch — ::after invisível estica a área de toque SEM mudar o visual/composição.
      // Resolve de uma vez os "?" de explicação (alterados/relatório), unfocus etc.
      MuiIconButton: {
        styleOverrides: {
          root: {
            // ALVO DE TOQUE 44px (auditoria 8K 19/11: ~8 alvos <44 por tela, majoritariamente
            // IconButton 40px). min* não encolhe os maiores, só ergue os pequenos ao piso WCAG.
            minWidth: 44,
            minHeight: 44,
            '@media (hover: none)': {
              '&.MuiIconButton-sizeSmall': {
                position: 'relative',
                '&::after': { content: '""', position: 'absolute', inset: -8, borderRadius: '50%' },
              },
            },
          },
        },
      },
      MuiMenuItem: { styleOverrides: { root: { borderRadius: '12px', margin: '2px 8px' } } },
      MuiTableCell: {
        styleOverrides: {
          root: { borderBottom: `1px solid ${isDark ? '#243030' : '#eef3f3'}` },
          head: { fontWeight: 700, color: surfaces.text.primary },
        },
      },
      MuiOutlinedInput: { styleOverrides: { root: { borderRadius: '12px', fontSize: 15 } } },
      MuiInputLabel: { styleOverrides: { root: { fontSize: 14 } } },
      MuiToolbar: { styleOverrides: { root: { minHeight: '64px !important' } } },
      MuiAvatar: { styleOverrides: { root: { fontFamily: FONT_HEAD, fontWeight: 700 } } },
    },
  });
};

export const lightTheme = buildTheme('light');
export const darkTheme = buildTheme('dark');
// F7: par alternativo do toggle "Aa Texto grande" — mesmos tokens, raiz rem maior (18px).
export const lightThemeLarge = buildTheme('light', 'large');
export const darkThemeLarge = buildTheme('dark', 'large');

// Retrocompatibilidade: imports existentes de { theme } continuam funcionando (modo claro).
export const theme = lightTheme;
