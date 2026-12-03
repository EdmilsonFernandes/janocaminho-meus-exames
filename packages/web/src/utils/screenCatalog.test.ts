// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MAX_PINNED_SCREENS, SCREEN_DEFS, isPinnableRoute, sanitizePinned } from '@meus-exames/shared';
import { GROUP_LABEL, SCREENS, SCREEN_BY_ROUTE, screenForRoute, searchScreens } from './screenCatalog';

describe('catálogo de telas (favoritos, busca e Para você)', () => {
  it('toda tela do catálogo compartilhado tem nome, ajuda e ícone no app', () => {
    expect(SCREENS.map((s) => s.key).sort()).toEqual(SCREEN_DEFS.map((s) => s.key).sort());
    for (const s of SCREENS) {
      expect(s.label.length, s.key).toBeGreaterThan(2);
      expect(s.hint.length, s.key).toBeGreaterThan(5);
      expect(s.keywords.length, s.key).toBeGreaterThan(0);
      expect(s.icon, s.key).toBeTruthy();
      expect(GROUP_LABEL[s.group], s.key).toBeTruthy();
    }
  });

  it('as rotas são caminhos internos únicos', () => {
    const routes = SCREENS.map((s) => s.route);
    expect(new Set(routes).size).toBe(routes.length);
    for (const r of routes) expect(r.startsWith('/')).toBe(true);
  });

  it('busca acha a tela pelo nome e pelo apelido, com ou sem acento', () => {
    expect(searchScreens('pressao')[0]?.key).toBe('medicoes');
    expect(searchScreens('Pressão')[0]?.key).toBe('medicoes');
    expect(searchScreens('mounjaro')[0]?.key).toBe('canetas-doses');
    expect(searchScreens('panorama')[0]?.key).toBe('relatorio');
    expect(searchScreens('suporte')[0]?.key).toBe('suporte');
    // Evolução 03/12 (VISIT): "Preparar consulta" aparece por "preparo" e por "consulta" (depois de Minhas consultas).
    expect(searchScreens('preparo')[0]?.key).toBe('preparar-consulta');
    expect(searchScreens('consulta').map((s) => s.key)).toEqual(expect.arrayContaining(['consultas', 'preparar-consulta']));
    expect(searchScreens('consulta')[0]?.key).toBe('consultas');
    expect(searchScreens('').length).toBe(0);
    expect(searchScreens('zzzz').length).toBe(0);
  });

  it('nome exato vem antes de apelido: "Evolução" abre Evolução, não Tendências', () => {
    const r = searchScreens('evolucao');
    expect(r[0]?.key).toBe('evolucao');
  });

  it('acha a tela de uma rota e devolve null para rota desconhecida', () => {
    expect(screenForRoute('/canetas-doses')?.key).toBe('canetas-doses');
    expect(screenForRoute('/admin')).toBeNull();
    expect(screenForRoute(undefined)).toBeNull();
    expect(SCREEN_BY_ROUTE['/medicoes'].label).toBe('Peso e medições');
  });
});

describe('favoritos: o que o servidor aceita fixar', () => {
  it('só rota do catálogo é fixável', () => {
    expect(isPinnableRoute('/medicoes')).toBe(true);
    expect(isPinnableRoute('//evil.com')).toBe(false);
    expect(isPinnableRoute('/admin')).toBe(false);
    expect(isPinnableRoute('/exams/abc/show')).toBe(false);
    expect(isPinnableRoute(null)).toBe(false);
  });

  it('limpa a lista: descarta rota inválida, repetida e o que passar do máximo', () => {
    expect(sanitizePinned(['/medicoes', '/medicoes', 'x', '//evil.com', '/chat', '/vacinas', '/diario', '/planos', '/faq'])).toEqual(['/medicoes', '/chat', '/vacinas', '/diario']);
    expect(sanitizePinned(null)).toEqual([]);
    expect(sanitizePinned('nope')).toEqual([]);
    expect(MAX_PINNED_SCREENS).toBe(4);
  });
});
