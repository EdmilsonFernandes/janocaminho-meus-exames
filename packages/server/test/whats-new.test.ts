// "NOVIDADES DO DR. EXAME" SERVIDAS PELO SERVIDOR (03/12/26) — GET /api/whats-new.
// O conteúdo saiu do app (mapa fixo por versionCode, parado no build 444) e passou a vir daqui:
// editável no banco sem novo AAB, mostrado 1× por `id`. Regra pura (parseWhatsNew) + rota pública.
import { describe, it, expect, beforeEach } from 'vitest';
import { api, resetDb } from './helpers';
import { prisma } from '../src/prisma';
import { parseWhatsNew, currentWhatsNew, WHATS_NEW_SETTING_KEY } from '../src/routes/whats-new.routes';
import { DEFAULT_SETTINGS } from '../src/utils/settings';

describe('parseWhatsNew — regra pura', () => {
  it('sem config / forma errada → items: [] (nunca lança)', () => {
    expect(parseWhatsNew(undefined).items).toEqual([]);
    expect(parseWhatsNew(null).items).toEqual([]);
    expect(parseWhatsNew('x').items).toEqual([]);
    expect(parseWhatsNew({ id: 'a', items: 'nope' }).items).toEqual([]);
  });

  it('config válida → id + itens na ordem; body opcional', () => {
    const p = parseWhatsNew({ id: 'v2', items: [{ title: 'Panorama', body: '12 áreas', route: '/relatorio' }, { title: 'Diário' }] });
    expect(p).toEqual({ id: 'v2', items: [{ title: 'Panorama', body: '12 áreas', route: '/relatorio' }, { title: 'Diário' }] });
  });

  it('rota externa é DESCARTADA (item continua, sem botão); rota interna é mantida', () => {
    const p = parseWhatsNew({
      id: 'x',
      items: [
        { title: 'A', route: 'https://evil.com' },
        { title: 'B', route: '//evil.com' },
        { title: 'C', route: 'javascript:alert(1)' },
        { title: 'D', route: '/conquistas' },
        { title: 'E', route: '/exams/abc/show?x=1' },
      ],
    });
    expect(p.items.map((i) => i.route)).toEqual([undefined, undefined, undefined, '/conquistas', '/exams/abc/show?x=1']);
    expect(JSON.stringify(p)).not.toContain('evil');
  });

  it('item sem título some; título repetido fica 1×; título/body são aparados e limitados', () => {
    const p = parseWhatsNew({
      items: [{ body: 'sem título' }, { title: '  Título   com   espaços  ' }, { title: 'Título com espaços' }, { title: 'x'.repeat(300) }, 42, null],
    });
    expect(p.items).toHaveLength(2);
    expect(p.items[0].title).toBe('Título com espaços');
    expect(p.items[1].title).toHaveLength(120);
  });

  it('máximo de itens respeitado', () => {
    const p = parseWhatsNew({ items: Array.from({ length: 30 }, (_, i) => ({ title: `n${i}` })) });
    expect(p.items.length).toBeLessThanOrEqual(8);
  });

  it('sem `id`: id derivado do conteúdo — estável para o mesmo conteúdo, muda quando o conteúdo muda', () => {
    const a = parseWhatsNew({ items: [{ title: 'A', route: '/a' }] });
    const b = parseWhatsNew({ items: [{ title: 'A', route: '/a' }] });
    const c = parseWhatsNew({ items: [{ title: 'A', route: '/b' }] });
    expect(a.id).toBe(b.id);
    expect(a.id).not.toBe(c.id);
    expect(a.id).not.toBe('');
  });
});

describe('GET /api/whats-new — pública, conteúdo do servidor', () => {
  beforeEach(async () => { await resetDb(); });

  it('sem linha no banco → conteúdo inicial em código (as novidades reais), rotas só internas, cacheável', async () => {
    const r = await api().get('/api/whats-new');
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toContain('max-age');
    expect(r.body.id).toBe(DEFAULT_SETTINGS.whatsNew.id);
    expect(r.body.items.length).toBeGreaterThanOrEqual(5);
    const titles = r.body.items.map((i: any) => i.title).join('|');
    for (const esperado of ['Panorama', 'Diário', 'Canetas', 'Compartilhar', 'calendário']) expect(titles).toContain(esperado);
    for (const it of r.body.items) {
      expect(it.title).toBeTruthy();
      if (it.route) expect(it.route.startsWith('/')).toBe(true);
    }
  });

  it('com config no banco → os itens do banco vencem o default', async () => {
    await prisma.appSetting.create({
      data: { key: WHATS_NEW_SETTING_KEY, value: { id: 'editado-1', items: [{ title: 'Novidade do admin', body: 'Sem deploy', route: '/indique' }] } },
    });
    const r = await api().get('/api/whats-new');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ id: 'editado-1', items: [{ title: 'Novidade do admin', body: 'Sem deploy', route: '/indique' }] });
  });

  it('config do banco com rota externa → rota descartada no servidor', async () => {
    await prisma.appSetting.create({
      data: { key: WHATS_NEW_SETTING_KEY, value: { id: 'x', items: [{ title: 'A', route: 'https://evil.com' }] } },
    });
    const r = await api().get('/api/whats-new');
    expect(r.body.items).toEqual([{ title: 'A' }]);
  });

  it('sem config no banco e sem default → vazio (o app não mostra nada)', async () => {
    // `undefined` acionaria o default real (parâmetro default do JS) — por isso as formas abaixo.
    expect(await currentWhatsNew({ items: [] })).toEqual({ id: '', items: [] });
    expect(await currentWhatsNew(null)).toEqual({ id: '', items: [] });
    expect(await currentWhatsNew({ id: 'x', items: 'errado' })).toEqual({ id: '', items: [] });
  });
});
