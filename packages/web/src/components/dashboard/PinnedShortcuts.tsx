// "Seus atalhos" (plano de evolução, 03/12/26) — as até 4 telas que a pessoa mais usa, a 1 toque
// no Início, no celular e no computador. Com favoritos fixados: grade 2×2 (4 colunas a partir de
// sm) + "Editar" no cabeçalho. Sem nenhum fixado: a faixa "Explorar" da main fica no lugar, igual,
// e um convite "Escolher seus atalhos" abre a folha com as sugestões já marcadas.
// Cartão: 100% clicável, ≥ 88px, nome em até 2 linhas (fonte do sistema em 140% não corta palavra).
// Dado e gravação vêm de quem monta (DashboardV2 + useHomePreferences) — aqui só desenho.
import { useState } from 'react';
import { Box, ButtonBase, Typography } from '@mui/material';
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import { IconTile } from '@/components/reui/icon-tile';
import { useReuiThemeSync } from '@/components/reui/useReuiThemeSync';
import { screenForRoute, type ScreenMeta } from '../../utils/screenCatalog';
import { MAX_PINNED_SCREENS, type HomeMode } from '../../utils/homePrefs';
import { ExploreTiles } from './ForYouCards';
import { EditPinnedSheet } from './EditPinnedSheet';

/** Altura mínima do cartão de atalho (alvo de toque folgado, ícone + 2 linhas). */
export const SHORTCUT_MIN_HEIGHT = 88;

export interface PinnedShortcutsProps {
  /** Rotas fixadas (catálogo compartilhado). Vazio = ainda não escolheu. */
  pinned: string[];
  /** Sugestões do servidor para a 1ª escolha. */
  suggestedPinned: string[];
  homeMode: HomeMode;
  /** Grava atalhos (e a ordem da Home) no servidor. */
  onSave: (patch: { pinned: string[]; homeMode: HomeMode }) => void;
  onNavigate: (route: string) => void;
}

/** Rotas fixadas que existem no catálogo, na ordem escolhida (rota desconhecida não vira tile). */
export function pinnedTiles(pinned: readonly string[]): ScreenMeta[] {
  return pinned.map((r) => screenForRoute(r)).filter((s): s is ScreenMeta => !!s).slice(0, MAX_PINNED_SCREENS);
}

export function PinnedShortcuts({ pinned, suggestedPinned, homeMode, onSave, onNavigate }: PinnedShortcutsProps) {
  useReuiThemeSync(); // tokens do ReUI (claro/escuro) seguem o tema do app
  const [editing, setEditing] = useState(false);
  const tiles = pinnedTiles(pinned);

  const sheet = editing ? (
    <EditPinnedSheet
      open
      pinned={pinned}
      suggestions={suggestedPinned}
      homeMode={homeMode}
      onClose={() => setEditing(false)}
      onSave={onSave}
    />
  ) : null;

  // Primeira vez: a faixa "Explorar" da main (mesmo visual) + convite para escolher.
  if (!tiles.length) {
    return (
      <Box>
        <ExploreTiles />
        <ButtonBase
          onClick={() => setEditing(true)}
          data-testid="pinned-choose"
          sx={{
            mt: 1, width: '100%', minHeight: 44, px: 1.5, py: 1, borderRadius: '12px', gap: 1, justifyContent: 'center',
            color: (t) => (t.palette.mode === 'dark' ? '#5fc9c3' : '#0f766e'), fontWeight: 700, fontSize: 13.5,
            '&:hover': { bgcolor: 'action.hover' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' },
          }}
        >
          <PushPinOutlinedIcon sx={{ fontSize: 18 }} aria-hidden="true" /> Escolher seus atalhos
        </ButtonBase>
        {sheet}
      </Box>
    );
  }

  return (
    <Box component="section" aria-label="Seus atalhos" data-testid="pinned-shortcuts" sx={{ mt: 2 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1, px: 0.25 }}>
        <Typography component="h2" sx={{ fontFamily: 'Poppins, Inter, sans-serif', fontWeight: 700, fontSize: 17 }}>Seus atalhos</Typography>
        <ButtonBase
          onClick={() => setEditing(true)}
          aria-label="Editar atalhos"
          data-testid="pinned-edit"
          sx={{ minHeight: 44, minWidth: 44, px: 1.25, borderRadius: '12px', gap: 0.5, color: (t) => (t.palette.mode === 'dark' ? '#5fc9c3' : '#0f766e'), fontWeight: 700, fontSize: 13.5, '&:hover': { bgcolor: 'action.hover' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}
        >
          <EditRoundedIcon sx={{ fontSize: 16 }} aria-hidden="true" /> Editar
        </ButtonBase>
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: `repeat(${MAX_PINNED_SCREENS}, minmax(0, 1fr))` }, gap: 1 }}>
        {tiles.map((s) => (
          <ButtonBase
            key={s.route}
            onClick={() => onNavigate(s.route)}
            aria-label={`Abrir ${s.label}`}
            data-testid={`pinned-tile-${s.key}`}
            sx={{
              minHeight: SHORTCUT_MIN_HEIGHT, width: '100%', borderRadius: '16px', p: 1.25, textAlign: 'left',
              display: 'flex', flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'space-between', gap: 0.75,
              border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', transition: 'transform .15s, border-color .15s',
              '&:hover': { borderColor: (t) => `${t.palette.primary.main}88` }, '&:active': { transform: 'scale(.97)' },
              '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
            }}
          >
            <IconTile variant="soft" size="lg" className="text-primary" aria-hidden="true"><s.icon /></IconTile>
            <Typography sx={{ fontWeight: 700, fontSize: 13.5, lineHeight: 1.2, color: 'text.primary', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}>
              {s.label}
            </Typography>
          </ButtonBase>
        ))}
      </Box>
      {sheet}
    </Box>
  );
}

export default PinnedShortcuts;
