// @vitest-environment node
// ORIGEM DO RETORNO (03/12/26): abrir um aviso avisa o servidor (POST /notifications/:id/opened),
// sem bloquear a navegação. `read` sozinho não dizia quem voltou por causa de um aviso.
import { describe, expect, it, vi } from 'vitest';
import { markNotificationOpened, openNotificationTarget } from './openNotification';

const deps = (fetchFn: any, tok: string | null = 'tok-123') => ({ fetchFn, tokenFn: () => tok, apiUrl: 'http://api.test/api' });

describe('markNotificationOpened — registra a abertura sem esperar', () => {
  it('POST /notifications/:id/opened com o token, sem aguardar resposta', () => {
    const fetchFn = vi.fn().mockResolvedValue({ ok: true });
    markNotificationOpened({ id: 'abc123' }, deps(fetchFn));
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('http://api.test/api/notifications/abc123/opened');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ Authorization: 'Bearer tok-123' });
  });

  it('sem id, sem token ou storage bloqueado → não chama nada', () => {
    const fetchFn = vi.fn();
    markNotificationOpened(null, deps(fetchFn));
    markNotificationOpened({} as { id?: string | number }, deps(fetchFn));
    markNotificationOpened({ id: 'x' }, deps(fetchFn, null));
    markNotificationOpened({ id: 'x' }, { fetchFn, tokenFn: () => { throw new Error('localStorage is not defined'); }, apiUrl: 'http://a/api' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('falha de rede é engolida (nunca quebra a navegação)', () => {
    const fetchFn = vi.fn().mockRejectedValue(new Error('offline'));
    expect(() => markNotificationOpened({ id: 'n1' }, deps(fetchFn))).not.toThrow();
    const throws = vi.fn(() => { throw new Error('fetch is not defined'); });
    expect(() => markNotificationOpened({ id: 'n1' }, deps(throws))).not.toThrow();
  });

  it('id com caractere especial vai codificado na URL', () => {
    const fetchFn = vi.fn().mockResolvedValue({});
    markNotificationOpened({ id: 'a/b c' }, deps(fetchFn));
    expect(fetchFn.mock.calls[0][0]).toBe('http://api.test/api/notifications/a%2Fb%20c/opened');
  });
});

describe('openNotificationTarget — abre E registra', () => {
  // Node sem localStorage: a marcação do módulo sai em silêncio (token() falha → return), então aqui
  // só a decisão de destino interessa — o POST em si é coberto em markNotificationOpened.
  it('aviso sem destino conhecido: devolve null e não navega (quem chamou mostra o texto)', async () => {
    const navigate = vi.fn();
    const r = await openNotificationTarget({ title: 'Aviso', body: 'Texto solto.' }, navigate);
    expect(r).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('aviso com rota carimbada navega para ela e devolve a rota', async () => {
    const navigate = vi.fn();
    const r = await openNotificationTarget({ id: 'n9', type: 'achievement', data: { type: 'achievement', route: '/conquistas' } }, navigate);
    expect(r).toBe('/conquistas');
    expect(navigate).toHaveBeenCalledWith('/conquistas');
  });
});
