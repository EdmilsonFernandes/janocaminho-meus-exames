import { describe, it, expect, vi } from 'vitest';
import { closeTopModal, decideBackAction, topBarBackAction } from './backNavigation';

/**
 * Testa a LÓGICA do handler de voltar do Android (extraída p/ decideBackAction).
 * O gesto-fecha-app em si é comportamento do OS (só num device), mas a decisão
 * "volta / vai pro dashboard / engole" é JS puro e fica provada aqui.
 */
describe('decideBackAction — handler do voltar (Android/Capacitor)', () => {
  it('volta no histórico in-app quando há tela anterior (idx > 0)', () => {
    expect(decideBackAction({ historyState: { idx: 1 }, pathname: '/exams', inAppStackLength: 2 })).toBe('back');
    expect(decideBackAction({ historyState: { idx: 3 }, pathname: '/exams/123', inAppStackLength: 4 })).toBe('back');
  });

  it('NÃO volta na raiz após ter navegado — reprovação exata do bug do gesto sair do app', () => {
    // Cenário real do bug: Início → Exames → Início. window.history.length fica >1 PRA SEMPRE,
    // mas idx volta a 0. A lógica antiga (window.history.length > 1) chamava history.back() no
    // índice 0 do WebView → SAÍA do app no gesto. A nova (idx > 0) corretamente ENGOLE o back.
    expect(decideBackAction({ historyState: { idx: 0 }, pathname: '/', inAppStackLength: 1 })).toBe('stay');
    // Mesmo simulando o length alto (não passado à função, mas o ponto é: idx=0 manda ficar).
    expect(decideBackAction({ historyState: { idx: 0 }, pathname: '/', inAppStackLength: 5 })).toBe('stay');
  });

  it('vai ao dashboard (fica no app) quando não há histórico mas está fora da raiz (deep link)', () => {
    expect(decideBackAction({ historyState: { idx: 0 }, pathname: '/exams', inAppStackLength: 1 })).toBe('go-home');
    expect(decideBackAction({ historyState: { idx: 0 }, pathname: '/relatorio', inAppStackLength: 1 })).toBe('go-home');
  });

  it('usa inAppStack como fallback quando idx é nulo (antes da 1ª navegação)', () => {
    expect(decideBackAction({ historyState: null, pathname: '/exams', inAppStackLength: 2 })).toBe('back');
    expect(decideBackAction({ historyState: null, pathname: '/', inAppStackLength: 1 })).toBe('stay');
  });

  it('engole o back no dashboard mesmo sem idx nem histórico', () => {
    expect(decideBackAction({ historyState: null, pathname: '/', inAppStackLength: 1 })).toBe('stay');
  });
});

describe('topBarBackAction — seta "← Voltar" do topo segue a mesma regra do gesto (03/12)', () => {
  it('tem tela anterior no app → volta', () => {
    expect(topBarBackAction({ historyState: { idx: 2 }, pathname: '/exams/abc/show', inAppStackLength: 3 })).toBe('back');
  });

  it('sem histórico (deep link, reload, endereço digitado) → vai para a Home em vez de sair do app', () => {
    // history.length seria > 1 (outras abas/sites do navegador): a regra antiga fazia navigate(-1)
    // e levava a pessoa para fora do app. idx = 0 manda para a Home.
    expect(topBarBackAction({ historyState: { idx: 0 }, pathname: '/exams', inAppStackLength: 1 })).toBe('home');
    expect(topBarBackAction({ historyState: null, pathname: '/relatorio', inAppStackLength: 1 })).toBe('home');
  });

  it('sem idx (antes da 1ª navegação) usa a pilha própria como o gesto', () => {
    expect(topBarBackAction({ historyState: null, pathname: '/exams', inAppStackLength: 2 })).toBe('back');
    expect(topBarBackAction({ historyState: { idx: undefined }, pathname: '/vacinas', inAppStackLength: 1 })).toBe('home');
  });

  it('Início → Exames → Início → Exames: voltar de Exames volta (idx 1), nunca a regra do length', () => {
    expect(topBarBackAction({ historyState: { idx: 1 }, pathname: '/exams', inAppStackLength: 5 })).toBe('back');
    expect(topBarBackAction({ historyState: { idx: 0 }, pathname: '/exams', inAppStackLength: 5 })).toBe('home');
  });
});

describe('closeTopModal — Voltar fecha o diálogo do topo', () => {
  const modal = (hidden = false, ariaHidden = false) => ({
    classList: { contains: (c: string) => hidden && c === 'MuiModal-hidden' },
    getAttribute: (a: string) => (a === 'aria-hidden' && ariaHidden ? 'true' : null),
    dispatchEvent: vi.fn(() => true),
  });
  const esc = () => ({ type: 'keydown', key: 'Escape' }) as unknown as Event;

  it('sem diálogo aberto: não faz nada (o Voltar segue o caminho normal)', () => {
    const fechado = modal(true);
    expect(closeTopModal({ querySelectorAll: () => [fechado] }, esc)).toBe(false);
    expect(fechado.dispatchEvent).not.toHaveBeenCalled();
  });

  it('com diálogos empilhados: manda Esc só para o de cima', () => {
    const baixo = modal();
    const cima = modal();
    expect(closeTopModal({ querySelectorAll: () => [baixo, cima] }, esc)).toBe(true);
    expect(cima.dispatchEvent).toHaveBeenCalledTimes(1);
    expect(baixo.dispatchEvent).not.toHaveBeenCalled();
  });

  it('ignora modal escondido para leitor de tela (fica por trás de outro)', () => {
    const atras = modal(false, true);
    expect(closeTopModal({ querySelectorAll: () => [atras] }, esc)).toBe(false);
  });
});
