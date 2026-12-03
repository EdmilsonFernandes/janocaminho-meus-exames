// @vitest-environment node
/**
 * Telas recentes no aparelho (plano de evolução, 03/12/26): só rota do catálogo, sem repetição,
 * no máximo 8, por conta. A Home não mostra fileira de recentes — quem usa é o menu "Mais"/busca.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./homePrefs', () => ({ currentUserId: () => 'u1' }));

import { RECENT_MAX, getRecentScreens, initRecentScreens, normalizeRecentRoute, pushRecentScreen, readRecentScreens } from './recentScreens';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, dump: () => m };
};

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('normalizeRecentRoute', () => {
  it('aceita rota do catálogo com hash, query, caixa alta e barra final', () => {
    expect(normalizeRecentRoute('/tendencias')).toBe('/tendencias');
    expect(normalizeRecentRoute('#/tendencias?select=TSH')).toBe('/tendencias');
    expect(normalizeRecentRoute('/Canetas-Doses/')).toBe('/canetas-doses');
    expect(normalizeRecentRoute('//diario')).toBe('/diario');
  });

  it('fora do catálogo não vira recente: Home, login, rota com id, URL externa, vazio', () => {
    for (const bad of ['/', '/login', '/exams/cmvqws02w00oknu1fezuvet4e/show', 'https://evil.com/tendencias', '', null, undefined, 42]) {
      expect(normalizeRecentRoute(bad as string)).toBeNull();
    }
  });
});

describe('pushRecentScreen / getRecentScreens', () => {
  it('guarda a mais recente primeiro, sem repetição, e nunca passa de 8', () => {
    const s = mem();
    expect(pushRecentScreen('/tendencias', 'u1', s)).toEqual(['/tendencias']);
    pushRecentScreen('/diario', 'u1', s);
    pushRecentScreen('/medicoes', 'u1', s);
    expect(pushRecentScreen('/tendencias', 'u1', s)).toEqual(['/tendencias', '/medicoes', '/diario']);
    for (let i = 0; i < 12; i++) pushRecentScreen(`/tela-${i}`, 'u1', s); // fora do catálogo: ignorado
    expect(readRecentScreens('u1', s)).toHaveLength(3);
    for (const r of ['/chat', '/faq', '/perfil', '/planos', '/carteira', '/indique', '/suporte', '/emergencia']) pushRecentScreen(r, 'u1', s);
    const list = readRecentScreens('u1', s);
    expect(list).toHaveLength(RECENT_MAX);
    expect(list[0]).toBe('/emergencia');
    expect(new Set(list).size).toBe(RECENT_MAX);
  });

  it('contas diferentes não se misturam; sem usuário ou sem armazenamento, não registra', () => {
    const s = mem();
    pushRecentScreen('/tendencias', 'a', s);
    pushRecentScreen('/diario', 'b', s);
    expect(getRecentScreens('a', [], 8, s)).toEqual(['/tendencias']);
    expect(getRecentScreens('b', [], 8, s)).toEqual(['/diario']);
    expect(getRecentScreens(null, [], 8, s)).toEqual([]);
    expect(pushRecentScreen('/chat', 'a', null)).toBeNull();
  });

  it('usa a conta logada quando não vem id (homePrefs.currentUserId)', () => {
    const s = mem();
    expect(pushRecentScreen('/chat', undefined, s)).toEqual(['/chat']);
    expect(readRecentScreens('u1', s)).toEqual(['/chat']);
  });

  it('getRecentScreens respeita exclude e limit', () => {
    const s = mem();
    for (const r of ['/chat', '/faq', '/perfil', '/planos']) pushRecentScreen(r, 'u1', s); // ordem: planos, perfil, faq, chat
    expect(getRecentScreens('u1', ['/perfil'], 2, s)).toEqual(['/planos', '/faq']);
    expect(getRecentScreens('u1', [], 0, s)).toEqual([]);
  });

  it('dado torto no armazenamento nunca quebra', () => {
    const s = mem();
    s.setItem('dx_recent_screens:u1', 'não é json');
    expect(readRecentScreens('u1', s)).toEqual([]);
    s.setItem('dx_recent_screens:u1', JSON.stringify({ a: 1 }));
    expect(readRecentScreens('u1', s)).toEqual([]);
    s.setItem('dx_recent_screens:u1', JSON.stringify(['/chat', 42, '/rota-antiga', '/faq']));
    expect(readRecentScreens('u1', s)).toEqual(['/chat', '/faq']);
  });
});

describe('initRecentScreens', () => {
  it('sem window (servidor/teste) não faz nada; com window, escuta hashchange uma única vez e registra a troca', () => {
    expect(initRecentScreens()).toBe(false);
    const handlers: Record<string, () => void> = {};
    const added: string[] = [];
    const storage = mem();
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
    (globalThis as { window?: unknown }).window = {
      location: { hash: '#/tendencias' },
      addEventListener: (type: string, fn: () => void) => { added.push(type); handlers[type] = fn; },
    };
    expect(initRecentScreens()).toBe(true);
    expect(initRecentScreens()).toBe(true);
    expect(added).toEqual(['hashchange']);
    handlers.hashchange();
    expect(readRecentScreens('u1')).toEqual(['/tendencias']);
  });
});
