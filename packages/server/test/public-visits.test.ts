// Visitas das páginas públicas (02/12/26): contador anônimo + números do painel do admin.
import { describe, it, expect, beforeEach } from 'vitest';
import { api, resetDb } from './helpers';
import { prisma } from '../src/prisma';
import { cleanPage, cleanSource, cleanVisitor, publicVisitStats } from '../src/routes/publicVisit.routes';

describe('limpeza do que o site manda', () => {
  it('página só da lista fechada; tira query e barra final', () => {
    expect(cleanPage('/calculadora-mounjaro')).toBe('/calculadora-mounjaro');
    expect(cleanPage('/Calculadora-Mounjaro/?utm=x')).toBe('/calculadora-mounjaro');
    expect(cleanPage('/')).toBe('/');
    expect(cleanPage('/conta-criada')).toBe('/conta-criada');
    expect(cleanPage('/exams')).toBeNull();
    expect(cleanPage('/qualquer-coisa')).toBeNull();
    expect(cleanPage(42)).toBeNull();
  });
  it('visitante é um código simples', () => {
    expect(cleanVisitor('abc12345-XYZ_9')).toBe('abc12345-XYZ_9');
    expect(cleanVisitor('curto')).toBeNull();
    expect(cleanVisitor('com espaço e <tag>')).toBeNull();
  });
  it('origem vira texto curto, nunca endereço inteiro', () => {
    expect(cleanSource('instagram/bio')).toBe('instagram/bio');
    expect(cleanSource('https://www.google.com/search?q=mounjaro')).toBe('google.com/search');
    expect(cleanSource('')).toBe('direto');
    expect(cleanSource('<script>')).toBe('script');
  });
});

describe('POST /api/public/visit + painel', () => {
  beforeEach(async () => { await resetDb(); });
  const visit = (visitorId: string, page: string, source?: string) => api().post('/api/public/visit').send({ visitorId, page, source });

  it('sem login; conta visitante uma vez por página e dia e soma as aberturas', async () => {
    expect((await visit('visitante-0001', '/calculadora-mounjaro', 'google.com')).status).toBe(204);
    await visit('visitante-0001', '/calculadora-mounjaro');
    await visit('visitante-0002', '/calculadora-mounjaro', 'instagram/bio');
    expect(await prisma.publicVisit.count()).toBe(2);
    const row = await prisma.publicVisit.findFirst({ where: { visitorId: 'visitante-0001' } });
    expect(row?.views).toBe(2);
    expect(row?.source).toBe('google.com'); // a origem é a da primeira visita do dia
  });

  it('lixo não grava e não devolve erro', async () => {
    expect((await visit('x', '/calculadora-mounjaro')).status).toBe(204);
    expect((await visit('visitante-0001', '/admin')).status).toBe(204);
    expect(await prisma.publicVisit.count()).toBe(0);
  });

  it('painel: visitantes por página, quem abriu o cadastro, quem criou conta e a origem', async () => {
    await visit('visitante-0001', '/calculadora-mounjaro', 'google.com');
    await visit('visitante-0001', '/registrar');
    await visit('visitante-0001', '/conta-criada');
    await visit('visitante-0002', '/calculadora-mounjaro', 'instagram/bio');
    await visit('visitante-0002', '/registrar');
    await visit('visitante-0003', '/simulador-hormonal');
    const s = await publicVisitStats(30);
    expect(s.totals).toEqual({ visitors: 3, views: 5, openedSignup: 2, created: 1 });
    const calc = s.pages.find((p) => p.page === '/calculadora-mounjaro')!;
    expect(calc).toMatchObject({ visitors: 2, openedSignup: 2, created: 1 });
    expect(s.pages.find((p) => p.page === '/simulador-hormonal')).toMatchObject({ visitors: 1, openedSignup: 0, created: 0 });
    expect(s.pages.some((p) => p.page === '/registrar' || p.page === '/conta-criada')).toBe(false);
    expect(s.sources.find((x) => x.source === 'google.com')).toMatchObject({ visitors: 1, created: 1 });
    expect(s.sources.find((x) => x.source === 'direto')).toMatchObject({ visitors: 1, created: 0 });
    expect(s.daily).toHaveLength(1);
    expect(s.trackingSince).toBeTruthy();
  });
});
