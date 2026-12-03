import type { ReactNode } from 'react';
import { Box, Typography } from '@mui/material';
import { tealText } from '../../theme';

/**
 * Peças compartilhadas dos cartões do modo história: as mesmas que o StorySheet sempre usou
 * (olho, corpo, título, superfície do cartão, anel de foco), agora também nos cartões das lentes
 * "Semana · Mês · Ano" (StoryLensCard). Uma definição só — as duas famílias de cartão não divergem.
 */
export const HEAD = 'Poppins, sans-serif';
export const focusRing = { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 } as const;

export const StoryEyebrow = ({ children }: { children: string }) => (
  <Typography component="p" sx={{ fontSize: 13, fontWeight: 800, lineHeight: 1.35, color: (t) => tealText(t.palette.mode) }}>{children}</Typography>
);

export const StoryBody = ({ children, muted }: { children: string; muted?: boolean }) => (
  <Typography component="p" sx={{ fontSize: muted ? 13 : 15, lineHeight: 1.5, color: muted ? 'text.secondary' : 'text.primary', overflowWrap: 'break-word' }}>{children}</Typography>
);

export const StoryTitle = ({ children }: { children: string }) => (
  <Typography component="p" sx={{ fontFamily: HEAD, fontSize: 23, fontWeight: 800, lineHeight: 1.2, overflowWrap: 'break-word' }}>{children}</Typography>
);

/** A superfície de um cartão: papel, borda sutil, cantos de 20. Sem altura fixa — rola por dentro se o texto aumentar. */
export const StoryCardSurface = ({ children, label }: { children: ReactNode; label?: string }) => (
  <Box
    component={label ? 'section' : 'div'}
    {...(label ? { 'aria-label': label } : {})}
    sx={{
      flex: 1, minWidth: 0, my: 0.5,
      bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '20px',
      px: { xs: 2.25, md: 2.5 }, pt: 2.5, pb: 2.25,
      display: 'flex', flexDirection: 'column', gap: 1.25,
      overflowY: 'auto', overscrollBehaviorY: 'contain',
    }}
  >
    {children}
  </Box>
);
