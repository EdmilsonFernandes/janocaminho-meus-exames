/**
 * Abas de "família de telas" (03/12/26) — o menu enxuto.
 *
 * O menu tinha 18 itens só em "Meus exames" e "Rotina de saúde"; vários eram jeitos diferentes
 * de ver a mesma coisa (Evolução, Tendências, Linha do tempo, Panorama). Agora o menu mostra UMA
 * entrada por família e, dentro dela, estas abas levam às telas irmãs.
 *
 * NENHUMA tela foi removida nem trocou de endereço: cada aba é a rota de sempre. Quem tem link
 * salvo, push antigo ou atalho continua abrindo a mesma tela — só ganhou as abas no topo.
 */
import { Box, ButtonBase } from '@mui/material';
import { useLocation, useNavigate } from 'react-router-dom';

export interface Hub { id: string; label: string; tabs: Array<{ to: string; label: string }> }

export const HUBS: Hub[] = [
  { id: 'evolucao', label: 'Evolução', tabs: [
    { to: '/evolucao', label: 'Gráficos' },
    { to: '/tendencias', label: 'Tendências' },
    { to: '/linha-do-tempo', label: 'Linha do tempo' },
    { to: '/relatorio', label: 'Panorama' },
  ] },
  { id: 'corpo', label: 'Corpo e medidas', tabs: [
    { to: '/medicoes', label: 'Peso e medidas' },
    { to: '/sinais', label: 'Sinais vitais' },
    { to: '/composicao', label: 'Composição' },
  ] },
  { id: 'diario', label: 'Diário e humor', tabs: [
    { to: '/diario', label: 'Diário de saúde' },
    { to: '/saude-mental', label: 'Humor e mente' },
  ] },
  { id: 'historico', label: 'Vacinas, gastos e conquistas', tabs: [
    { to: '/vacinas', label: 'Vacinas' },
    { to: '/despesas', label: 'Gastos' },
    { to: '/conquistas', label: 'Conquistas' },
  ] },
];

/** A família da rota atual (casa a rota exata ou uma subrota dela). */
export function hubFor(pathname: string): { hub: Hub; active: string } | null {
  for (const hub of HUBS) {
    const hit = hub.tabs.find((t) => pathname === t.to || pathname.startsWith(`${t.to}/`));
    if (hit) return { hub, active: hit.to };
  }
  return null;
}

/** Todas as rotas de uma família — para o item do menu ficar aceso em qualquer aba dela. */
export const hubRoutes = (id: string): string[] => HUBS.find((h) => h.id === id)?.tabs.map((t) => t.to) ?? [];

export function HubTabs() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const found = hubFor(pathname);
  if (!found) return null;
  const { hub, active } = found;
  return (
    <Box component="nav" aria-label={hub.label} sx={{ px: { xs: 2, md: 3 }, pt: { xs: 1.25, md: 2 }, pb: 0, maxWidth: 1180, mx: 'auto', width: '100%' }}>
      <Box role="tablist" sx={{
        display: 'flex', gap: 0.5, p: 0.5, borderRadius: '14px', overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' },
        bgcolor: (t) => (t.palette.mode === 'dark' ? 'rgba(255,255,255,.06)' : '#e6efee'),
      }}>
        {hub.tabs.map((t) => {
          const on = t.to === active;
          return (
            <ButtonBase key={t.to} role="tab" aria-selected={on} onClick={() => { if (!on) navigate(t.to); }}
              sx={{
                flex: '1 0 auto', minHeight: 44, px: 1.75, borderRadius: '10px', whiteSpace: 'nowrap', fontFamily: 'inherit', fontSize: 13.5, fontWeight: on ? 700 : 600,
                color: on ? 'text.primary' : 'text.secondary', bgcolor: on ? 'background.paper' : 'transparent',
                boxShadow: on ? '0 1px 3px rgba(0,0,0,.08)' : 'none', transition: 'background-color .2s, color .2s',
              }}>
              {t.label}
            </ButtonBase>
          );
        })}
      </Box>
    </Box>
  );
}
