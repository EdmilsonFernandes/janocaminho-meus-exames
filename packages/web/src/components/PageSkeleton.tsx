import { Box, Skeleton, Stack, Typography, useTheme } from '@mui/material';

/**
 * Placeholder de página (esqueleto) — fallback de Suspense das telas `lazy()` do App.tsx e dos
 * loaders de página (Perfil, Perguntas, Linha do tempo).
 *
 * O que a pessoa vê enquanto o pedaço da tela baixa: cabeçalho + 3 cartões pulsando. Feito para
 * ser LIDO como "está carregando" nos dois temas — no escuro o cinza padrão do Skeleton sumia no
 * fundo e a tela parecia vazia (relato de usuário, 03/12: "Canetas & Doses ficou escura e vazia
 * por 3 segundos"). Por isso cada cartão é uma superfície de papel com borda, e as barras usam um
 * tom com contraste real no claro (teal 12%) e no escuro (branco 16%).
 *
 * Leitor de tela: `role="status"` + texto "Carregando a tela…" (os blocos são decorativos).
 * Reduced-motion: as barras ficam paradas (a pulsação é só animação).
 */

/** Cor das barras por tema (o `action.disabledBackground` do MUI é quase invisível sobre o vidro). */
const BAR_BG = { light: 'rgba(15, 90, 86, 0.12)', dark: 'rgba(255, 255, 255, 0.16)' } as const;

/** Texto só para leitor de tela (mesmo clip do MUI `visuallyHidden`, sem depender de @mui/utils). */
const SR_ONLY = {
  position: 'absolute', width: 1, height: 1, padding: 0, margin: -1,
  overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0,
} as const;

/** Quantidade saneada: sempre 1–8 cartões (o padrão é 3). */
export const skeletonCount = (cards?: number): number => Math.max(1, Math.min(Math.floor(cards ?? 3) || 3, 8));

/** Cor da barra por tema. */
export const skeletonBarBg = (dark: boolean): string => (dark ? BAR_BG.dark : BAR_BG.light);

export const PageSkeleton = ({ cards = 3, label = 'Carregando a tela…' }: { cards?: number; label?: string }) => {
  const theme = useTheme();
  const dark = theme.palette.mode === 'dark';
  const n = skeletonCount(cards);
  const bar = {
    bgcolor: skeletonBarBg(dark),
    borderRadius: '8px',
    '@media (prefers-reduced-motion: reduce)': { '&::after': { animation: 'none' } },
  };
  return (
    <Box role="status" aria-busy="true" sx={{ width: '100%', boxSizing: 'border-box', p: { xs: 1.5, md: 3 }, maxWidth: 980, mx: 'auto' }}>
      <Typography sx={SR_ONLY}>{label}</Typography>

      {/* Cabeçalho: avatar + título + subtítulo */}
      <Box aria-hidden sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2 }}>
        <Skeleton variant="circular" width={40} height={40} sx={bar} />
        <Stack spacing={0.75} sx={{ flex: 1, minWidth: 0 }}>
          <Skeleton variant="rectangular" width="45%" height={18} sx={bar} />
          <Skeleton variant="rectangular" width="70%" height={11} sx={bar} />
        </Stack>
      </Box>

      {/* Cartões: o 1º com um bloco grande (hero), os outros com duas linhas + faixa */}
      <Stack spacing={1.5}>
        {Array.from({ length: n }).map((_, i) => (
          <Box
            key={i}
            aria-hidden
            sx={{
              p: 2, borderRadius: '16px', border: '1px solid', borderColor: 'divider',
              bgcolor: 'background.paper',
            }}
          >
            <Stack spacing={1}>
              <Skeleton variant="rectangular" width="40%" height={14} sx={bar} />
              <Skeleton variant="rectangular" width="88%" height={10} sx={bar} />
              <Skeleton variant="rectangular" width="62%" height={10} sx={bar} />
              <Skeleton variant="rectangular" height={i === 0 ? 96 : 56} sx={{ ...bar, borderRadius: '12px' }} />
            </Stack>
          </Box>
        ))}
      </Stack>
    </Box>
  );
};
