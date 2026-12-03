// @vitest-environment node
/**
 * MenuFavorites — "Meus favoritos" no topo do menu "Mais" (evolução 03/12, NAV).
 * Contrato de render via renderToString (SSR puro, convenção dos outros testes de componente) para a
 * grade; a leitura de GET /api/preferences/home é testada pelas funções puras (404/corpo estranho →
 * some em silêncio, nunca quebra o menu).
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { FavoritesGrid, MenuFavorites, isPinnedActive, pinnedFromResponse, pinnedOf } from './MenuFavorites';
import { SCREEN_BY_KEY } from '../utils/screenCatalog';

const count = (html: string, needle: string) => html.split(needle).length - 1;
const noop = () => {};

describe('pinnedOf — o que pode virar favorito', () => {
  it('só rota do catálogo, sem repetição, no máximo 4, na ordem recebida', () => {
    const r = pinnedOf({ pinned: ['/medicoes', '/canetas-doses', 'x', '//evil.com', '/admin', '/medicoes', '/vacinas', '/diario', '/faq'] });
    expect(r.map((s) => s.key)).toEqual(['medicoes', 'canetas-doses', 'vacinas', 'diario']);
    expect(r.map((s) => s.label)).toEqual(['Peso e medições', 'Canetas e doses', 'Vacinas', 'Diário de saúde']);
  });

  it('payload estranho → vazio, nunca quebra', () => {
    expect(pinnedOf(null)).toEqual([]);
    expect(pinnedOf(undefined)).toEqual([]);
    expect(pinnedOf({})).toEqual([]);
    expect(pinnedOf({ pinned: 'nope' })).toEqual([]);
    expect(pinnedOf([])).toEqual([]);
    expect(pinnedOf({ pinned: [1, null, { a: 1 }, ''] })).toEqual([]);
  });

  it('rota fora do catálogo do app (exame aberto, admin) não vira atalho', () => {
    expect(pinnedOf({ pinned: ['/exams/abc/show', '/admin', '/notificacoes'] })).toEqual([]);
  });
});

describe('pinnedFromResponse — a rota pode ainda não existir em produção', () => {
  it('404/500 → vazio, sem tentar ler o corpo', async () => {
    const json = vi.fn();
    expect(await pinnedFromResponse({ ok: false, json })).toEqual([]);
    expect(json).not.toHaveBeenCalled();
  });

  it('corpo que não é JSON (HTML de erro, gateway) → vazio', async () => {
    expect(await pinnedFromResponse({ ok: true, json: async () => { throw new Error('not json'); } })).toEqual([]);
  });

  it('200 com favoritos → telas do catálogo, com nome e ícone', async () => {
    const r = await pinnedFromResponse({ ok: true, json: async () => ({ homeMode: 'adaptive', pinned: ['/vacinas', '/suporte'] }) });
    expect(r.map((s) => s.label)).toEqual(['Vacinas', 'Falar com o suporte']);
    expect(r.every((s) => s.icon)).toBe(true);
  });

  it('200 sem favorito (quem nunca fixou) → vazio (o bloco some)', async () => {
    expect(await pinnedFromResponse({ ok: true, json: async () => ({ homeMode: 'classic', pinned: [], suggestedPinned: ['/relatorio'] }) })).toEqual([]);
  });
});

describe('isPinnedActive — o azulejo da tela atual acende', () => {
  it('casa a rota exata e sub-rota, mas não prefixo parecido', () => {
    expect(isPinnedActive('/medicoes', '/medicoes')).toBe(true);
    expect(isPinnedActive('/medicoes/historico/peso', '/medicoes')).toBe(true);
    expect(isPinnedActive('/medicoes2', '/medicoes')).toBe(false);
    expect(isPinnedActive('/vacinas', '/medicoes')).toBe(false);
  });
});

describe('FavoritesGrid (render)', () => {
  const items = ['medicoes', 'canetas-doses', 'vacinas', 'diario'].map((k) => SCREEN_BY_KEY[k]);

  it('um botão por favorito (≥ 44px), com nome + ajuda acessíveis e o ícone do catálogo', () => {
    const html = renderToString(<FavoritesGrid items={items} current="/exams" onOpen={noop} />);
    expect(count(html, '<button')).toBe(4);
    for (const s of items) expect(html).toContain(`${s.label}: ${s.hint}`);
    expect(count(html, 'data-slot="icon-tile"')).toBe(4);
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Meus favoritos"');
    expect(html).not.toContain('aria-current="page"');
    // (o tamanho do alvo — min-height 76px — é CSS do emotion, que não vai para o HTML no renderToString)
  });

  it('marca só o favorito da tela atual (inclui sub-rota)', () => {
    expect(count(renderToString(<FavoritesGrid items={items} current="/medicoes/historico/peso" onOpen={noop} />), 'aria-current="page"')).toBe(1);
    expect(count(renderToString(<FavoritesGrid items={items} current="/diario" onOpen={noop} />), 'aria-current="page"')).toBe(1);
  });

  it('aceita menos de 4 e lista vazia', () => {
    expect(count(renderToString(<FavoritesGrid items={items.slice(0, 2)} current="/" onOpen={noop} />), '<button')).toBe(2);
    expect(renderToString(<FavoritesGrid items={[]} current="/" onOpen={noop} />)).not.toContain('<button');
  });
});

describe('MenuFavorites (render)', () => {
  beforeAll(() => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  });

  it('enquanto carrega não desenha nada (sem pulo no menu) e não quebra sem dados', () => {
    const html = renderToString(
      <MemoryRouter>
        <MenuFavorites load={async () => []} />
      </MemoryRouter>,
    );
    expect(html.replace(/<!-- -->/g, '')).toBe('');
  });
});
