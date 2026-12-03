/**
 * Busca do app (evolução 03/12, NAV) — folha inferior que acha qualquer tela pelo nome ou apelido.
 *
 * Quem abre: o campo "Buscar no app…" no topo do menu "Mais" (`openGlobalSearch()`, evento
 * `app:openSearch` — mesmo padrão do `app:closeDrawer`). Quem responde: `searchScreens()` do
 * catálogo (utils/screenCatalog.ts), 100% no aparelho, sem servidor.
 *
 * O que a pessoa vê:
 *  - sem digitar: "Telas que você mais usa" (as 6 primeiras do catálogo, na ordem dos grupos);
 *  - digitando: as telas que casam (nome, apelido ou ajuda) + "Ver em Exames", que leva o termo
 *    para a lista de exames (`/exams?q=…`, lido pela própria lista);
 *  - sem resultado: aviso claro + o mesmo "Ver em Exames".
 *
 * Fechar: "×" (44px), toque fora, Esc (teclado) e Voltar do Android (o handler nativo fecha o
 * modal do topo — utils/backNavigation.ts `closeTopModal`). Enter / tecla de busca do teclado
 * abre o 1º resultado (ou "Ver em Exames"). Tocar num resultado navega e fecha.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Box, ButtonBase, Divider, Drawer, Stack, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, FileText, Search, SearchX, X } from 'lucide-react';
import { ReuiInput } from '@/components/reui/form-controls';
import { IconTile } from '@/components/reui/patterns';
import { ListEmpty } from '@/components/reui/list-empty';
import { Button } from '@/components/ui/button';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { SCREENS, searchScreens, type ScreenMeta } from '../utils/screenCatalog';
import { hapticNav } from '../utils/haptic';
import { afterPaint } from '../utils/snappy';

/** Evento que abre a busca de qualquer lugar do app. */
export const OPEN_SEARCH_EVENT = 'app:openSearch';
export function openGlobalSearch(): void {
  window.dispatchEvent(new CustomEvent(OPEN_SEARCH_EVENT));
}

/** Quantas telas a lista "que você mais usa" mostra. */
export const DEFAULT_SCREEN_COUNT = 6;

/** Estado vazio útil: as primeiras telas do catálogo, na ordem dos grupos (Exames → Conta). */
export function defaultSearchScreens(): ScreenMeta[] {
  return SCREENS.slice(0, DEFAULT_SCREEN_COUNT);
}

/** Link para a lista de exames com o termo (a lista lê `?q=`). Sem termo → a lista limpa. */
export function examsSearchUrl(term: string): string {
  const q = term.trim();
  return q ? `/exams?q=${encodeURIComponent(q)}` : '/exams';
}

/** A linha "Ver em Exames", no formato de uma tela do catálogo (mesma linha das outras). */
export function examsRow(term: string): ScreenMeta {
  const q = term.trim();
  return {
    key: 'exams-search', route: examsSearchUrl(q), group: 'exames', label: 'Ver em Exames',
    hint: q ? `Procurar “${q}” nos laudos enviados` : 'Lista de exames', keywords: [], icon: FileText,
  };
}

/** O que Enter / a tecla de busca do teclado abre: 1º resultado; sem resultado, "Ver em Exames". */
export function enterTarget(term: string): string | null {
  const q = term.trim();
  if (!q) return null;
  return searchScreens(q, 1)[0]?.route ?? examsSearchUrl(q);
}

const SectionLabel = ({ children }: { children: string }) => (
  <Typography
    component="div"
    sx={{ px: 1.5, pt: 0.75, pb: 0.25, fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', color: 'var(--muted-foreground)' }}
  >
    {children}
  </Typography>
);

const focusRing = { outline: 'none', boxShadow: '0 0 0 3px rgba(32,178,170,0.45)' } as const;

/** Uma linha de resultado (≥ 44px): ícone do catálogo + nome + ajuda + seta. */
const ScreenRow = ({ screen, onPick }: { screen: ScreenMeta; onPick: (route: string) => void }) => {
  const Icon = screen.icon;
  return (
    <ButtonBase
      component="button"
      type="button"
      onClick={() => onPick(screen.route)}
      aria-label={`${screen.label} — ${screen.hint}`}
      sx={{
        width: '100%', minHeight: 60, alignItems: 'center', gap: 1.5, px: 1.5, py: 1, borderRadius: 14,
        textAlign: 'left', cursor: 'pointer', transition: 'background-color .15s ease',
        '&:hover': { bgcolor: 'var(--muted)' },
        '&:focus-visible': focusRing,
      }}
    >
      <IconTile tone="primary" size="sm" aria-hidden="true">
        <Icon />
      </IconTile>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography component="div" sx={{ fontSize: 14.5, fontWeight: 600, lineHeight: 1.25, color: 'var(--foreground)', overflowWrap: 'anywhere' }}>
          {screen.label}
        </Typography>
        <Typography component="div" sx={{ fontSize: 12, lineHeight: 1.35, color: 'var(--muted-foreground)', overflowWrap: 'anywhere' }}>
          {screen.hint}
        </Typography>
      </Box>
      <ChevronRight size={18} aria-hidden="true" style={{ flexShrink: 0, color: 'var(--muted-foreground)' }} />
    </ButtonBase>
  );
};

/** O miolo da folha. Puro (sem router) — é a parte testada em render. */
export const SearchResults = ({ term, onPick }: { term: string; onPick: (route: string) => void }) => {
  const q = term.trim();
  const results = useMemo(() => searchScreens(q, 8), [q]);

  if (!q) {
    return (
      <Box>
        <SectionLabel>Telas que você mais usa</SectionLabel>
        <Stack spacing={0.25}>
          {defaultSearchScreens().map((s) => (
            <ScreenRow key={s.key} screen={s} onPick={onPick} />
          ))}
        </Stack>
      </Box>
    );
  }

  return (
    <Box>
      {results.length > 0 ? (
        <Stack spacing={0.25}>
          <SectionLabel>Telas</SectionLabel>
          {results.map((s) => (
            <ScreenRow key={s.key} screen={s} onPick={onPick} />
          ))}
        </Stack>
      ) : (
        <Box sx={{ px: 1, pt: 1 }}>
          <ListEmpty
            icon={<SearchX aria-hidden="true" />}
            title={`Nada encontrado para “${q}”`}
            description="Tente outra palavra, ou procure o termo nos seus exames."
          />
        </Box>
      )}
      <Divider sx={{ mt: 1.5, mb: 0.75, mx: 1.5, borderColor: 'var(--border)' }} />
      <SectionLabel>Exames</SectionLabel>
      <Stack spacing={0.25}>
        <ScreenRow screen={examsRow(q)} onPick={onPick} />
      </Stack>
    </Box>
  );
};

/** Folha inferior com a busca. Fica montada uma vez no AppLayout; abre pelo evento. */
export const GlobalSearch = () => {
  useReuiThemeSync();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const h = () => setOpen(true);
    window.addEventListener(OPEN_SEARCH_EVENT, h);
    return () => window.removeEventListener(OPEN_SEARCH_EVENT, h);
  }, []);

  // Cada abertura começa com o campo limpo (a última busca não fica presa).
  useEffect(() => {
    if (open) setTerm('');
  }, [open]);

  // Hooks todos antes de qualquer return (regra do React #310).
  const close = () => setOpen(false);
  const go = (route: string) => {
    hapticNav();
    setOpen(false);
    afterPaint(() => navigate(route));
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const target = enterTarget(term);
    if (!target) return;
    e.preventDefault();
    go(target);
  };

  return (
    <Drawer
      anchor="bottom"
      open={open}
      onClose={close}
      disableAutoFocus
      slotProps={{
        // Foco no campo quando a folha termina de entrar (o autoFocus do React já tenta no monte;
        // este é o reforço caso o MUI tenha movido o foco).
        transition: { onEntered: () => inputRef.current?.focus() },
        backdrop: { sx: { bgcolor: (t) => (t.palette.mode === 'dark' ? 'rgba(0,0,0,0.55)' : 'rgba(10,32,32,0.35)') } },
        paper: {
          sx: {
            width: '100%', maxWidth: 560, mx: 'auto', overflow: 'hidden',
            borderTopLeftRadius: 24, borderTopRightRadius: 24,
            bgcolor: 'background.paper', backgroundImage: 'none',
            boxShadow: (t) => (t.palette.mode === 'dark' ? '0 -12px 40px rgba(0,0,0,0.6)' : '0 -12px 40px rgba(15,23,42,0.18)'),
          },
        },
      }}
    >
      <Box role="search" className="dx-island" sx={{ display: 'flex', flexDirection: 'column', maxHeight: '88dvh', minHeight: 0 }}>
        {/* pegador: diz "é uma folha, dá para arrastar/fechar" */}
        <Box aria-hidden sx={{ width: 36, height: 4, borderRadius: 99, bgcolor: 'var(--border)', mx: 'auto', mt: 1, mb: 0.5 }} />

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, px: 1.25, pt: 0.5, pb: 0.75 }}>
          <Box sx={{ position: 'relative', flex: 1, minWidth: 0 }}>
            <Search
              size={18}
              aria-hidden="true"
              style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--muted-foreground)', pointerEvents: 'none' }}
            />
            <ReuiInput
              ref={inputRef}
              autoFocus
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              onKeyDown={onKey}
              type="text"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="Buscar no app…"
              aria-label="Buscar no app"
              style={{ height: 46, paddingLeft: 40, paddingRight: 14, borderRadius: 14, backgroundColor: 'var(--card)', borderColor: 'var(--border)', fontSize: 16 }}
            />
          </Box>
          <Button
            type="button"
            variant="ghost"
            aria-label="Fechar busca"
            title="Fechar"
            onClick={close}
            style={{ width: 44, height: 44, borderRadius: 999, fontFamily: 'inherit', color: 'var(--muted-foreground)', flexShrink: 0 }}
          >
            <X aria-hidden="true" />
          </Button>
        </Box>

        <Box
          sx={{
            flex: 1, minHeight: 0, overflowY: 'auto', px: 1, pt: 0.5,
            pb: 'calc(12px + env(safe-area-inset-bottom, 0px))',
          }}
        >
          <SearchResults term={term} onPick={go} />
        </Box>
      </Box>
    </Drawer>
  );
};

export default GlobalSearch;
