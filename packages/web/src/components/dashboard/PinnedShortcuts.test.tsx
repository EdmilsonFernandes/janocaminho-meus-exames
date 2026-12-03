// @vitest-environment node
/**
 * "Seus atalhos" da Home (plano de evolução, 03/12/26): com favoritos fixados é a grade 2×2 com
 * "Editar"; sem nenhum, a faixa "Explorar" da main fica no lugar com o convite "Escolher seus
 * atalhos". Renderização estática (renderToString) — o que se trava é o que a pessoa vê.
 */
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../config', () => ({ API_URL: 'http://test/api', token: () => 't' }));
vi.mock('../../utils/screenTracker', () => ({ trackScreen: () => undefined }));

import { PinnedShortcuts, pinnedTiles, SHORTCUT_MIN_HEIGHT } from './PinnedShortcuts';

const theme = createTheme();
const noop = () => undefined;
const render = (el: React.ReactElement) =>
  renderToString(<MemoryRouter><ThemeProvider theme={theme}>{el}</ThemeProvider></MemoryRouter>).replace(/<!-- -->/g, '');
const card = (p: Partial<React.ComponentProps<typeof PinnedShortcuts>> = {}) =>
  <PinnedShortcuts pinned={[]} suggestedPinned={['/exams', '/alterados', '/evolucao', '/relatorio']} homeMode="adaptive" onSave={noop} onNavigate={noop} {...p} />;

describe('pinnedTiles', () => {
  it('só vira tile rota do catálogo, na ordem recebida, no máximo 4', () => {
    expect(pinnedTiles(['/medicamentos', '/nao-existe', '/chat', 'https://evil.com', '/familia']).map((s) => s.route)).toEqual(['/medicamentos', '/chat', '/familia']);
    expect(pinnedTiles(['/exams', '/alterados', '/evolucao', '/relatorio', '/chat'])).toHaveLength(4);
    expect(pinnedTiles([])).toEqual([]);
  });
});

describe('PinnedShortcuts — com favoritos fixados', () => {
  it('mostra a grade "Seus atalhos" com nome, ícone e ação "Editar" — e não a faixa Explorar', () => {
    const out = render(card({ pinned: ['/medicamentos', '/canetas-doses', '/familia', '/diario'] }));
    expect(out).toContain('Seus atalhos');
    expect(out).toContain('Editar atalhos');
    for (const label of ['Remédios', 'Canetas e doses', 'Família', 'Diário de saúde']) expect(out).toContain(label);
    expect(out.match(/data-testid="pinned-tile-/g)).toHaveLength(4);
    expect(out).toContain('Abrir Remédios');
    expect(out).not.toContain('Explorar');
    expect(out).not.toContain('Escolher seus atalhos');
  });

  it('nome longo fica em até 2 linhas (line-clamp) e o cartão tem a altura mínima de toque', () => {
    const out = render(card({ pinned: ['/relatorio'] }));
    expect(out).toContain('Panorama da saúde');
    expect(out).toContain('-webkit-line-clamp:2');
    expect(out).toContain(`min-height:${SHORTCUT_MIN_HEIGHT}px`);
    expect(SHORTCUT_MIN_HEIGHT).toBeGreaterThanOrEqual(88);
  });

  it('rota que não está mais no catálogo não vira tile; todas inválidas caem no convite', () => {
    const out = render(card({ pinned: ['/rota-antiga', 'https://evil.com'] }));
    expect(out).toContain('Escolher seus atalhos');
    expect(out).not.toContain('data-testid="pinned-tile-');
  });
});

describe('PinnedShortcuts — sem nada fixado (1ª vez)', () => {
  it('mostra a faixa "Explorar" da main como está e, logo abaixo, o convite "Escolher seus atalhos"', () => {
    const out = render(card());
    expect(out).toContain('aria-label="Explorar"');
    for (const label of ['Evolução', 'Corpo', 'Dia a dia']) expect(out).toContain(label);
    expect(out).toContain('Escolher seus atalhos');
    expect(out.indexOf('Escolher seus atalhos')).toBeGreaterThan(out.indexOf('aria-label="Explorar"'));
    expect(out).not.toContain('data-testid="pinned-shortcuts"');
  });
});
