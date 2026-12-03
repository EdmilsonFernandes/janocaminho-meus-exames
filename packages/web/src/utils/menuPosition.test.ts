import { describe, it, expect } from 'vitest';
import { PRIMARY_TAB_ROUTES, groupOpen, menuScrollFor, primaryTabFor, routeMatches } from './menuPosition';

describe('primaryTabFor — aba acesa na barra inferior (regra inversa do "Mais")', () => {
  it('as 4 abas primárias acendem na sua tela (e em sub-rotas delas)', () => {
    expect(primaryTabFor('/')).toBe('home');
    expect(primaryTabFor('/exams')).toBe('exams');
    expect(primaryTabFor('/exams/create')).toBe('exams');
    expect(primaryTabFor('/exams/abc/show')).toBe('exams');
    expect(primaryTabFor('/chat')).toBe('chat');
    expect(primaryTabFor('/lembretes')).toBe('reminders');
  });

  it('QUALQUER outra tela devolve null → é o "Mais" que acende (nunca a barra toda apagada)', () => {
    // as 12 que a lista antiga SECONDARY_ROUTES esquecia:
    for (const p of ['/diario', '/saude-mental', '/alimentacao', '/sinais', '/radar-hormonal', '/canetas-doses', '/carteira', '/indique', '/encontrar', '/faq', '/notificacoes', '/api']) {
      expect(primaryTabFor(p), p).toBeNull();
    }
    // e as que já contavam como secundárias:
    for (const p of ['/consultas', '/alterados', '/evolucao', '/tendencias', '/linha-do-tempo', '/relatorio', '/medicoes', '/composicao', '/medicamentos', '/vacinas', '/emergencia', '/conquistas', '/familia', '/patients', '/medicos', '/perguntas', '/despesas', '/perfil', '/seguranca', '/privacidade', '/planos', '/suporte', '/admin', '/tela-que-nao-existe']) {
      expect(primaryTabFor(p), p).toBeNull();
    }
  });

  it('"/" casa só exato: "/x" não é a Home', () => {
    expect(routeMatches('/', '/')).toBe(true);
    expect(routeMatches('/', '/exams')).toBe(false);
    expect(primaryTabFor('/x')).toBeNull();
  });

  it('as rotas primárias não são prefixo umas das outras (senão a ordem decidiria)', () => {
    const list = [...PRIMARY_TAB_ROUTES];
    expect(list).toEqual(['/', '/exams', '/chat', '/lembretes']);
    for (const a of list) for (const b of list) {
      if (a !== b && a !== '/') expect(b.startsWith(a), `${a} × ${b}`).toBe(false);
    }
  });
});

describe('menuScrollFor — o menu abre ancorado na tela atual', () => {
  const view = { viewHeight: 600, contentHeight: 1400, itemHeight: 40 };

  it('item na primeira tela → abre no topo', () => {
    expect(menuScrollFor({ ...view, itemTop: 0 })).toBe(0);
    expect(menuScrollFor({ ...view, itemTop: 300 })).toBe(0);
    expect(menuScrollFor({ ...view, itemTop: 548 })).toBe(0);
  });

  it('item abaixo da dobra → fica no meio da área visível', () => {
    // meio: 900 - (600 - 40) / 2 = 620
    expect(menuScrollFor({ ...view, itemTop: 900 })).toBe(620);
  });

  it('item cortado pela borda de baixo conta como fora da tela', () => {
    expect(menuScrollFor({ ...view, itemTop: 570 })).toBe(290);
  });

  it('item no fim do menu → rola até o limite, nunca além', () => {
    expect(menuScrollFor({ ...view, itemTop: 1350 })).toBe(800);
  });

  it('menu que cabe inteiro, ou medida inválida → topo', () => {
    expect(menuScrollFor({ itemTop: 700, itemHeight: 40, viewHeight: 600, contentHeight: 500 })).toBe(0);
    expect(menuScrollFor({ itemTop: 700, itemHeight: 0, viewHeight: 600, contentHeight: 1400 })).toBe(0);
    expect(menuScrollFor({ itemTop: 700, itemHeight: 40, viewHeight: 0, contentHeight: 1400 })).toBe(0);
  });
});

describe('groupOpen — um caminho aberto por vez', () => {
  it('sem escolha da pessoa: só o grupo da tela atual abre', () => {
    expect(groupOpen(null, 3, true)).toBe(true);
    expect(groupOpen(null, 3, false)).toBe(false);
  });

  it('o toque no cabeçalho manda enquanto o menu está aberto', () => {
    expect(groupOpen({ epoch: 3, current: false, open: true }, 3, false)).toBe(true);
    expect(groupOpen({ epoch: 3, current: true, open: false }, 3, true)).toBe(false);
  });

  it('abrir o menu de novo descarta a escolha antiga', () => {
    expect(groupOpen({ epoch: 3, current: false, open: true }, 4, false)).toBe(false);
  });

  it('a pessoa foi para uma tela do grupo que tinha fechado → ele reabre', () => {
    expect(groupOpen({ epoch: 3, current: false, open: false }, 3, true)).toBe(true);
  });
});
