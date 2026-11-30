import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../config', () => ({ API_URL: 'https://api.teste/api', token: () => 'tok' }));
vi.mock('../generated/buildInfo', () => ({ APP_BUILD_INFO: { version: '9.9.9' } }));
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => 'android' } }));

import { normalizeScreen, trackScreen, flushScreens, __resetScreenTracker, __bufferSnapshot, closeScreen, isNewSession, MAX_SCREEN_MS, __eventsSnapshot, __lifecycle } from './screenTracker';

describe('normalizeScreen — nunca deixa id, token ou busca sair do aparelho', () => {
  it('mantém rota simples', () => {
    expect(normalizeScreen('/tendencias')).toBe('/tendencias');
    expect(normalizeScreen('/')).toBe('/');
    expect(normalizeScreen('')).toBe('/');
    expect(normalizeScreen('/Radar-Hormonal/')).toBe('/radar-hormonal');
  });
  it('troca ids por :id', () => {
    expect(normalizeScreen('/exams/cmvqws02w00oknu1fezuvet4e/show')).toBe('/exams/:id/show');
    expect(normalizeScreen('/suporte/8841')).toBe('/suporte/:id');
    expect(normalizeScreen('/convite/a1b2c3d4e5f6a7b8c9d0')).toBe('/convite/:id');
    expect(normalizeScreen('/teleconsulta/3f2b9c1e-77aa-4c1d-9b11-0a2b3c4d5e6f')).toBe('/teleconsulta/:id');
    expect(normalizeScreen('/x/ab12cd34')).toBe('/x/:id');
  });
  it('mantém parâmetro que é nome de tela, não id', () => {
    expect(normalizeScreen('/medicoes/historico/peso')).toBe('/medicoes/historico/peso');
    expect(normalizeScreen('/exams/create')).toBe('/exams/create');
  });
  it('descarta query string, hash e texto livre', () => {
    expect(normalizeScreen('/chat?pergunta=minha%20glicose')).toBe('/chat');
    expect(normalizeScreen('/lembretes?tab=hoje#topo')).toBe('/lembretes');
    expect(normalizeScreen('/busca/minha glicose alta')).toBe('/busca/:id');
    expect(normalizeScreen('/busca/Jo%C3%A3o')).toBe('/busca/:id');
  });
});

describe('trackScreen — acumula e manda em lote', () => {
  beforeEach(() => {
    __resetScreenTracker();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-25T12:00:00Z'));
  });

  it('conta aberturas por tela e ignora render duplicado em sequência', () => {
    trackScreen('/tendencias');
    trackScreen('/tendencias'); // duplicado imediato
    vi.advanceTimersByTime(2000);
    trackScreen('/chat');
    vi.advanceTimersByTime(2000);
    trackScreen('/tendencias');
    expect(__bufferSnapshot()).toEqual({ '/tendencias': 2, '/chat': 1 });
  });

  it('envia o lote com a plataforma e esvazia o acumulado', () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    trackScreen('/exams/cmvqws02w00oknu1fezuvet4e/show');
    flushScreens();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.teste/api/usage/screens');
    expect(JSON.parse(init.body)).toEqual({ platform: 'android', views: [{ screen: '/exams/:id/show', n: 1 }] });
    expect(init.headers.Authorization).toBe('Bearer tok');
    expect(__bufferSnapshot()).toEqual({});
    flushScreens(); // nada acumulado → não chama de novo
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('manda sozinho depois de 20s e não quebra se a rede falhar', () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);
    trackScreen('/radar-hormonal');
    vi.advanceTimersByTime(19_000);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('jornada — ordem e tempo por tela', () => {
  beforeEach(() => {
    __resetScreenTracker();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T12:00:00Z'));
  });

  it('closeScreen: duração, limite de 30 min e piscada ignorada', () => {
    const t0 = Date.parse('2026-11-30T12:00:00Z');
    expect(closeScreen(null, t0, 's')).toBeNull();
    expect(closeScreen({ screen: '/x', enteredAt: t0 }, t0 + 200, 's')).toBeNull(); // redirect
    expect(closeScreen({ screen: '/x', enteredAt: t0 }, t0 + 5_000, 's')).toEqual({ sessionId: 's', screen: '/x', enteredAt: '2026-11-30T12:00:00.000Z', ms: 5000 });
    expect(closeScreen({ screen: '/x', enteredAt: t0 }, t0 + 3 * 3600_000, 's')!.ms).toBe(MAX_SCREEN_MS);
  });

  it('isNewSession: só depois de mais de 30 min no fundo', () => {
    expect(isNewSession(null, 1e9)).toBe(false);
    expect(isNewSession(0, 29 * 60_000)).toBe(false);
    expect(isNewSession(0, 31 * 60_000)).toBe(true);
  });

  it('troca de rota fecha a tela anterior; ir p/ o fundo fecha e envia; voltar tarde abre sessão nova', () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    trackScreen('/');
    vi.advanceTimersByTime(8_000);
    trackScreen('/exams');
    expect(__eventsSnapshot()).toEqual([expect.objectContaining({ screen: '/', ms: 8000 })]);
    const s1 = __lifecycle.sessionId();
    vi.advanceTimersByTime(3_000);
    __lifecycle.background(); // fecha /exams e manda o lote
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.appVersion).toBe('9.9.9');
    expect(body.events.map((e: any) => [e.screen, e.ms, e.sessionId])).toEqual([['/', 8000, s1], ['/exams', 3000, s1]]);
    vi.advanceTimersByTime(45 * 60_000);
    __lifecycle.foreground();
    expect(__lifecycle.sessionId()).not.toBe(s1);
    vi.advanceTimersByTime(4_000);
    trackScreen('/chat'); // fecha a tela reaberta (/exams) na sessão nova
    expect(__eventsSnapshot()).toEqual([expect.objectContaining({ screen: '/exams', ms: 4000, sessionId: __lifecycle.sessionId() })]);
  });
});
