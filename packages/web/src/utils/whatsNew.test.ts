// @vitest-environment node
/**
 * Novidades do Dr. Exame — conteúdo servido pelo servidor (03/12/26): parse da resposta, gatilho
 * (onboarded + não viu ESTE id + slot de cold-dialog), timeout, cache em memória e fallback offline.
 * Tudo puro, sem DOM: fetch e storage entram por parâmetro.
 */
import { describe, expect, it, beforeEach } from 'vitest';
import {
  SEEN_KEY, PAYLOAD_KEY, MAX_ITEMS,
  fetchWhatsNew, markWhatsNewSeen, parseWhatsNew, resetWhatsNewCache, shouldShowWhatsNew,
} from './whatsNew';

const mkStorage = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v); },
    _map: m,
  };
};
const okFetch = (body: unknown) => (async () => ({ ok: true, json: async () => body })) as any;
const failFetch = (async () => { throw new Error('offline'); }) as any;
const PAYLOAD = { id: '2026-12-01', items: [{ title: 'Panorama', body: '12 áreas', route: '/relatorio' }, { title: 'Diário' }] };

beforeEach(() => resetWhatsNewCache());

describe('parseWhatsNew — validação da resposta do servidor', () => {
  it('payload válido passa; rota externa é descartada; sem id/sem items → null', () => {
    expect(parseWhatsNew(PAYLOAD)).toEqual(PAYLOAD);
    expect(parseWhatsNew({ id: 'x', items: [{ title: 'A', route: 'https://evil.com' }, { title: 'B', route: '//evil.com' }, { title: 'C', route: '/conquistas' }] }))
      .toEqual({ id: 'x', items: [{ title: 'A' }, { title: 'B' }, { title: 'C', route: '/conquistas' }] });
    expect(parseWhatsNew({ items: [] })).toBeNull();
    expect(parseWhatsNew({ id: 'x' })).toBeNull();
    expect(parseWhatsNew(null)).toBeNull();
    expect(parseWhatsNew({ id: 'x', items: 'nope' })).toBeNull();
  });

  it('item sem título some; máximo de itens do dialog', () => {
    expect(parseWhatsNew({ id: 'x', items: [{ body: 'só body' }, { title: 'ok' }] })!.items).toEqual([{ title: 'ok' }]);
    expect(parseWhatsNew({ id: 'x', items: Array.from({ length: 20 }, (_, i) => ({ title: `n${i}` })) })!.items).toHaveLength(MAX_ITEMS);
  });
});

describe('shouldShowWhatsNew — gatilho por id', () => {
  const claimTrue = () => true;
  const claimFalse = () => false;

  it('abre 1× por id (onboarded, não visto, slot ganho)', () => {
    const s = mkStorage({ onboarded: '1' });
    expect(shouldShowWhatsNew(PAYLOAD, s, claimTrue)).toBe(true);
  });

  it('não abre sem onboarding, sem conteúdo, depois de visto ou sem o slot', () => {
    expect(shouldShowWhatsNew(PAYLOAD, mkStorage({}), claimTrue)).toBe(false);
    expect(shouldShowWhatsNew({ id: 'x', items: [] }, mkStorage({ onboarded: '1' }), claimTrue)).toBe(false);
    expect(shouldShowWhatsNew(null, mkStorage({ onboarded: '1' }), claimTrue)).toBe(false);
    expect(shouldShowWhatsNew(PAYLOAD, mkStorage({ onboarded: '1', [SEEN_KEY]: '2026-12-01' }), claimTrue)).toBe(false);
    expect(shouldShowWhatsNew(PAYLOAD, mkStorage({ onboarded: '1' }), claimFalse)).toBe(false);
  });

  it('admin trocou o id (mesmo título) → mostra de novo', () => {
    const s = mkStorage({ onboarded: '1', [SEEN_KEY]: '2026-11-01' });
    expect(shouldShowWhatsNew(PAYLOAD, s, claimTrue)).toBe(true);
  });

  it('storage bloqueado não trava: claim decide', () => {
    const blocked = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(shouldShowWhatsNew(PAYLOAD, blocked, claimTrue)).toBe(true);
    expect(shouldShowWhatsNew(PAYLOAD, blocked, claimFalse)).toBe(false);
  });
});

describe('markWhatsNewSeen', () => {
  it('grava o id visto e a leitura seguinte não reabre; storage bloqueado não quebra', () => {
    const s = mkStorage({ onboarded: '1' });
    markWhatsNewSeen(PAYLOAD.id, s);
    expect(s.getItem(SEEN_KEY)).toBe('2026-12-01');
    expect(shouldShowWhatsNew(PAYLOAD, s, () => true)).toBe(false);
    const blocked = { getItem: () => null, setItem: () => { throw new Error('denied'); } };
    expect(() => markWhatsNewSeen('x', blocked)).not.toThrow();
  });
});

describe('fetchWhatsNew — rede com timeout, cache e fallback offline', () => {
  it('pede a rota do servidor e devolve o payload; guarda a última carga no storage', async () => {
    const calls: string[] = [];
    const fetchFn = (async (url: string) => { calls.push(url); return { ok: true, json: async () => PAYLOAD }; }) as any;
    const storage = mkStorage();
    const p = await fetchWhatsNew({ fetchFn, apiUrl: 'http://api.test/api', storage });
    expect(p).toEqual(PAYLOAD);
    expect(calls).toEqual(['http://api.test/api/whats-new']);
    expect(JSON.parse(storage.getItem(PAYLOAD_KEY)!).payload.id).toBe('2026-12-01');
  });

  it('falha de rede → null sem payload conhecido; com carga anterior no storage, usa ela', async () => {
    expect(await fetchWhatsNew({ fetchFn: failFetch, apiUrl: 'http://api.test/api', storage: mkStorage() })).toBeNull();

    const storage = mkStorage({ [PAYLOAD_KEY]: JSON.stringify({ at: Date.now(), payload: PAYLOAD }) });
    expect(await fetchWhatsNew({ fetchFn: failFetch, apiUrl: 'http://api.test/api', storage })).toEqual(PAYLOAD);
  });

  it('carga antiga demais no storage (> 30 dias) não volta', async () => {
    const storage = mkStorage({ [PAYLOAD_KEY]: JSON.stringify({ at: Date.now() - 31 * 86400_000, payload: PAYLOAD }) });
    expect(await fetchWhatsNew({ fetchFn: failFetch, apiUrl: 'http://api.test/api', storage })).toBeNull();
  });

  it('servidor sem conteúdo (items: [] e id vazio) → null, e o gatilho não abre', async () => {
    const empty = await fetchWhatsNew({ fetchFn: okFetch({ id: '', items: [] }), apiUrl: 'http://api.test/api', storage: mkStorage() });
    expect(empty).toBeNull();
    expect(shouldShowWhatsNew(empty, mkStorage({ onboarded: '1' }), () => true)).toBe(false);
  });

  it('cache em memória: 2ª chamada dentro do TTL não refaz o pedido; force refaz', async () => {
    let n = 0;
    const fetchFn = (async () => { n++; return { ok: true, json: async () => PAYLOAD }; }) as any;
    await fetchWhatsNew({ fetchFn, apiUrl: 'http://a/api', storage: mkStorage() });
    await fetchWhatsNew({ fetchFn, apiUrl: 'http://a/api', storage: mkStorage() });
    expect(n).toBe(1);
    await fetchWhatsNew({ fetchFn, apiUrl: 'http://a/api', storage: mkStorage(), force: true });
    expect(n).toBe(2);
  });

  it('timeout: fetch que nunca responde devolve null em vez de pendurar', async () => {
    const hanging = ((_url: string, init?: RequestInit) => new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    })) as any;
    const p = await fetchWhatsNew({ fetchFn: hanging, apiUrl: 'http://a/api', storage: mkStorage(), timeoutMs: 30 });
    expect(p).toBeNull();
  });
});
