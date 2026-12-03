// @vitest-environment node
/**
 * GlobalSearch — busca do app (evolução 03/12, NAV). A folha em si precisa de router/DOM; aqui fica
 * o que decide o que ela mostra: o alvo do Enter, o link "Ver em Exames", a lista padrão e o
 * render do miolo (SearchResults) via renderToString (SSR puro, convenção dos outros testes).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import {
  DEFAULT_SCREEN_COUNT, OPEN_SEARCH_EVENT, SearchResults, defaultSearchScreens, enterTarget, examsRow, examsSearchUrl, openGlobalSearch,
} from './GlobalSearch';

const count = (html: string, needle: string) => html.split(needle).length - 1;
const noop = () => {};

describe('enterTarget — o que Enter / a tecla de busca do teclado abre', () => {
  it('com resultado: o 1º (nome antes de apelido)', () => {
    expect(enterTarget('peso')).toBe('/medicoes');
    expect(enterTarget('mounjaro')).toBe('/canetas-doses');
    expect(enterTarget('  suporte ')).toBe('/suporte');
    expect(enterTarget('evolucao')).toBe('/evolucao');
  });

  it('sem resultado: a lista de exames com o termo', () => {
    expect(enterTarget('zzzz')).toBe('/exams?q=zzzz');
  });

  it('campo vazio: não faz nada', () => {
    expect(enterTarget('')).toBeNull();
    expect(enterTarget('   ')).toBeNull();
  });
});

describe('examsSearchUrl / examsRow — "Ver em Exames" leva o termo para a lista', () => {
  it('codifica o termo, aparando espaços; sem termo fica a lista limpa', () => {
    expect(examsSearchUrl('vitamina D')).toBe('/exams?q=vitamina%20D');
    expect(examsSearchUrl('  TSH ')).toBe('/exams?q=TSH');
    expect(examsSearchUrl('ação&ç')).toBe('/exams?q=a%C3%A7%C3%A3o%26%C3%A7');
    expect(examsSearchUrl('')).toBe('/exams');
  });

  it('a linha tem o formato de uma tela do catálogo', () => {
    const row = examsRow('glicose');
    expect(row.route).toBe('/exams?q=glicose');
    expect(row.label).toBe('Ver em Exames');
    expect(row.hint).toContain('glicose');
    expect(examsRow('').route).toBe('/exams');
    expect(examsRow('').hint).toBe('Lista de exames');
  });
});

describe('defaultSearchScreens — estado vazio útil', () => {
  it('são as 6 primeiras do catálogo, na ordem dos grupos (Exames primeiro)', () => {
    expect(DEFAULT_SCREEN_COUNT).toBe(6);
    expect(defaultSearchScreens().map((s) => s.key)).toEqual(['exams', 'alterados', 'evolucao', 'tendencias', 'linha-do-tempo', 'relatorio']);
  });
});

describe('SearchResults (render)', () => {
  it('sem termo: "Telas que você mais usa" com 6 linhas e SEM "Ver em Exames"', () => {
    const html = renderToString(<SearchResults term="" onPick={noop} />);
    expect(html).toContain('Telas que você mais usa');
    expect(count(html, '<button')).toBe(6);
    expect(html).toContain('Todos os exames');
    expect(html).toContain('Panorama da saúde');
    expect(html).not.toContain('Ver em Exames');
    expect(html).not.toContain('Nada encontrado');
  });

  it('com termo: só as telas que casam + a linha "Ver em Exames" com o termo', () => {
    const html = renderToString(<SearchResults term="peso" onPick={noop} />);
    expect(html).toContain('Peso e medições');
    expect(html).toContain('Ver em Exames');
    expect(html).toContain('Procurar “peso” nos laudos enviados');
    expect(html).not.toContain('Telas que você mais usa');
    expect(count(html, '<button')).toBe(count(html, 'data-slot="icon-tile"'));
    expect(count(html, '<button')).toBeGreaterThan(1);
  });

  it('a busca ignora acento e maiúscula (apelidos do catálogo)', () => {
    const html = renderToString(<SearchResults term="Pressão" onPick={noop} />);
    expect(html).toContain('Peso e medições');
  });

  it('sem resultado: aviso com o termo + só o "Ver em Exames"', () => {
    const html = renderToString(<SearchResults term="zzzz" onPick={noop} />);
    expect(html).toContain('Nada encontrado para “zzzz”');
    expect(count(html, '<button')).toBe(1);
    expect(html).toContain('Ver em Exames');
  });

  it('cada linha tem ícone e um aria-label "nome — ajuda"', () => {
    const html = renderToString(<SearchResults term="suporte" onPick={noop} />);
    expect(html).toContain('Falar com o suporte — Abrir ou acompanhar um chamado');
  });
});

describe('openGlobalSearch — evento que abre a folha de qualquer lugar', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('dispara app:openSearch na window', () => {
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    let got: Event | undefined;
    target.addEventListener(OPEN_SEARCH_EVENT, (e) => { got = e; });
    openGlobalSearch();
    expect(OPEN_SEARCH_EVENT).toBe('app:openSearch');
    expect(got?.type).toBe('app:openSearch');
  });
});
