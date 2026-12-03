/**
 * "Meus favoritos" — atalhos fixados no topo do menu "Mais" (evolução 03/12, NAV).
 *
 * Mostra até 4 telas que a pessoa fixou na Home (GET /api/preferences/home → `pinned`). Cada
 * atalho é um azulejo com o ícone do catálogo (utils/screenCatalog.ts) + nome; tocar abre a tela.
 * "Editar" leva à Home, onde os favoritos são escolhidos.
 *
 * some em SILÊNCIO quando não há favorito, quando a rota ainda não existe em produção (404),
 * quando o banco ainda não tem a tabela (drift gate) ou quando a internet falhou — o menu nunca
 * fica com um buraco nem um erro à toa. Enquanto carrega também não desenha nada (sem "pulo").
 *
 * Busca de novo a cada abertura da gaveta (`epoch` do MenuSyncContext) e quando a pessoa troca o
 * paciente — assim, depois de editar na Home, o menu já vem atualizado.
 */
import { useContext, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Box, ButtonBase, Typography, alpha } from '@mui/material';
import { sanitizePinned } from '@meus-exames/shared';
import { Frame } from '@/components/reui/frame';
import { IconTile } from '@/components/reui/patterns';
import { Button } from '@/components/ui/button';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { API_URL, apiHeaders, token } from '../config';
import { getSelectedPatient, useSelectedPatient } from '../patient-context';
import { MenuSyncContext } from '../utils/menuPosition';
import { screenForRoute, type ScreenMeta } from '../utils/screenCatalog';
import { hapticNav } from '../utils/haptic';
import { afterPaint } from '../utils/snappy';

export type PinnedLoader = () => Promise<ScreenMeta[]>;

/** Favoritos válidos de um payload de preferências: só rota do catálogo, sem repetição, máx. 4. */
export function pinnedOf(data: unknown): ScreenMeta[] {
  const pinned = data && typeof data === 'object' ? (data as { pinned?: unknown }).pinned : null;
  return sanitizePinned(pinned).map((route) => screenForRoute(route)).filter((s): s is ScreenMeta => s !== null);
}

/** Favoritos a partir da resposta de GET /api/preferences/home. Não-OK (404/500) → vazio. */
export async function pinnedFromResponse(res: Pick<Response, 'ok' | 'json'>): Promise<ScreenMeta[]> {
  if (!res.ok) return [];
  return pinnedOf(await res.json().catch(() => null));
}

/** Carga padrão: GET /api/preferences/home?patientId=… (contrato em docs/design/2026-12-03-evolucao-contratos.md). */
export const loadPinnedScreens: PinnedLoader = async () => {
  if (!token()) return [];
  const pid = getSelectedPatient();
  const res = await fetch(`${API_URL}/preferences/home?patientId=${encodeURIComponent(pid ?? '')}`, { headers: apiHeaders() });
  return pinnedFromResponse(res);
};

/** A tela atual é a do atalho? Casa a rota exata ou uma sub-rota dela (/medicoes/historico/peso). */
export const isPinnedActive = (current: string, route: string): boolean =>
  current === route || current.startsWith(`${route}/`);

type GridProps = { items: ScreenMeta[]; current: string; onOpen: (route: string) => void; groupLabel?: string };

/** Grade 2×2 dos atalhos (grupo com nome; cada atalho é um botão de verdade). Pura — sem router/fetch. */
export const FavoritesGrid = ({ items, current, onOpen, groupLabel = 'Meus favoritos' }: GridProps) => (
  <Box
    role="group"
    aria-label={groupLabel}
    sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 0.75 }}
  >
    {items.map((s) => {
      const on = isPinnedActive(current, s.route);
      const Icon = s.icon;
      return (
        <ButtonBase
          key={s.route}
          component="button"
          type="button"
          onClick={() => onOpen(s.route)}
          aria-current={on ? 'page' : undefined}
          aria-label={`${s.label}: ${s.hint}`}
          sx={{
            flexDirection: 'column', gap: 0.75, minHeight: 76, p: 1, borderRadius: '14px',
            border: '1px solid', borderColor: on ? 'primary.main' : 'var(--border)',
            bgcolor: on ? (t) => alpha(t.palette.primary.main, 0.10) : 'var(--card)',
            textAlign: 'center', cursor: 'pointer',
            transition: 'background-color .15s ease, border-color .15s ease',
            '&:hover': { bgcolor: on ? (t) => alpha(t.palette.primary.main, 0.16) : 'var(--muted)' },
            '&:focus-visible': { outline: 'none', boxShadow: '0 0 0 3px rgba(32,178,170,0.45)' },
          }}
        >
          <IconTile tone="primary" size="sm" aria-hidden="true">
            <Icon />
          </IconTile>
          <Typography
            component="span"
            sx={{ fontSize: 12.5, fontWeight: 600, lineHeight: 1.25, color: 'var(--foreground)', overflowWrap: 'anywhere', maxWidth: '100%' }}
          >
            {s.label}
          </Typography>
        </ButtonBase>
      );
    })}
  </Box>
);

/**
 * `title` / `editLabel` entram por props (o menu é bilíngue; quem monta traduz). `load` é
 * injetável (testes / outra fonte) e deve ter identidade estável — vira dependência do efeito.
 */
export const MenuFavorites = ({
  title = 'Meus favoritos',
  editLabel = 'Editar',
  load = loadPinnedScreens,
}: {
  title?: string;
  editLabel?: string;
  load?: PinnedLoader;
} = {}) => {
  useReuiThemeSync();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { epoch } = useContext(MenuSyncContext);
  const [pid] = useSelectedPatient();
  const [items, setItems] = useState<ScreenMeta[] | null>(null);
  // A gaveta fica montada (Activity "hidden"): ao reaparecer, o efeito remonta com o epoch ANTIGO e
  // em seguida o epoch novo sobe. Sem esta chave haveria 2 pedidos por abertura — com ela, só 1.
  const lastKey = useRef<string | null>(null);

  useEffect(() => {
    const key = `${epoch}|${pid ?? ''}`;
    if (lastKey.current === key) return;
    lastKey.current = key;
    let alive = true;
    load()
      .then((list) => { if (alive) setItems(list); })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, [load, epoch, pid]);

  // Hooks todos antes de qualquer return (regra do React #310).
  if (!items || items.length === 0) return null;

  const open = (route: string) => {
    hapticNav();
    window.dispatchEvent(new CustomEvent('app:closeDrawer'));
    afterPaint(() => navigate(route));
  };

  return (
    <div className="dx-island">
      <Frame style={{ margin: '6px 8px 4px' }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
          <Typography
            component="div"
            sx={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', color: 'var(--muted-foreground)' }}
          >
            {title}
          </Typography>
          <Button
            type="button"
            variant="ghost"
            aria-label={`${editLabel}: escolher favoritos na Home`}
            style={{ minHeight: 44, height: 44, fontFamily: 'inherit', color: 'var(--primary)' }}
            onClick={() => open('/')}
          >
            {editLabel}
          </Button>
        </Box>
        <FavoritesGrid items={items.slice(0, 4)} current={pathname} onOpen={open} groupLabel={title} />
      </Frame>
    </div>
  );
};

export default MenuFavorites;
