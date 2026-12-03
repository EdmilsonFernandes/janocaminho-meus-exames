// @vitest-environment node
/**
 * PageSkeleton — fallback de Suspense das telas lazy (evolução 03/12, NAV). Contrato de render via
 * renderToString (SSR puro, mesma convenção dos outros testes de componente): o esqueleto precisa
 * dizer "carregando" pro leitor de tela e ter cabeçalho + N cartões. Cores e animação são CSS
 * (emotion não vai para o HTML no renderToString) → testadas pelas funções puras.
 */
import { describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { PageSkeleton, skeletonBarBg, skeletonCount } from './PageSkeleton';

// O renderToString do emotion também embute <style> com regras ".MuiSkeleton-root{…}" — por isso
// contamos só o que é CLASSE de elemento (dentro de class="…"), não qualquer ocorrência do texto.
const count = (html: string, needle: string) => html.split(needle).length - 1;
const classHits = (html: string, cls: string) => (html.match(new RegExp(`class="[^"]*\\b${cls}\\b[^"]*"`, 'g')) ?? []).length;
const skeletons = (html: string) => classHits(html, 'MuiSkeleton-root');
const circular = (html: string) => classHits(html, 'MuiSkeleton-circular');
const rectangular = (html: string) => classHits(html, 'MuiSkeleton-rectangular');

const render = (ui: ReactElement, dark = false) =>
  renderToString(<ThemeProvider theme={createTheme({ palette: { mode: dark ? 'dark' : 'light' } })}>{ui}</ThemeProvider>);

describe('PageSkeleton — esqueleto de carregamento', () => {
  it('default: cabeçalho (avatar + 2 barras) + 3 cartões de 4 barras, nos dois temas', () => {
    for (const dark of [false, true]) {
      const html = render(<PageSkeleton />, dark);
      // 3 do cabeçalho + 3 cartões × (título, 2 linhas, bloco) = 15 blocos
      expect(skeletons(html), dark ? 'dark' : 'light').toBe(3 + 3 * 4);
      expect(circular(html)).toBe(1);
      expect(rectangular(html)).toBe(14);
    }
  });

  it('respeita `cards` (Perfil e Linha do tempo usam 4) e nunca quebra com valor inválido', () => {
    expect(skeletons(render(<PageSkeleton cards={4} />))).toBe(3 + 4 * 4);
    expect(skeletons(render(<PageSkeleton cards={0} />))).toBe(3 + 3 * 4); // 0 = "não informado" → padrão
    expect(skeletons(render(<PageSkeleton cards={2.7} />))).toBe(3 + 2 * 4);
    expect(skeletons(render(<PageSkeleton cards={99} />))).toBe(3 + 8 * 4);
    expect(skeletons(render(<PageSkeleton cards={-3} />))).toBe(3 + 1 * 4);
    expect(skeletonCount(undefined)).toBe(3);
    expect(skeletonCount(0)).toBe(3);
    expect(skeletonCount(-3)).toBe(1);
    expect(skeletonCount(NaN)).toBe(3);
    expect(skeletonCount(99)).toBe(8);
  });

  it('anuncia "carregando" para leitor de tela e esconde os blocos decorativos', () => {
    const html = render(<PageSkeleton />);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Carregando a tela…');
    // tudo que é desenho está aria-hidden: 1 cabeçalho + 3 cartões
    expect(count(html, 'aria-hidden="true"')).toBe(4);
  });

  it('aceita um rótulo próprio', () => {
    expect(render(<PageSkeleton label="Abrindo seus exames…" />)).toContain('Abrindo seus exames…');
    expect(render(<PageSkeleton label="Abrindo seus exames…" />)).not.toContain('Carregando a tela…');
  });

  it('cor das barras por tema: claro = teal 12%, escuro = branco 16% (o cinzinho do MUI sumia no fundo)', () => {
    expect(skeletonBarBg(false)).toBe('rgba(15, 90, 86, 0.12)');
    expect(skeletonBarBg(true)).toBe('rgba(255, 255, 255, 0.16)');
    // e a cor certa vai para o CSS gerado em cada tema
    const light = render(<PageSkeleton />, false);
    const dark = render(<PageSkeleton />, true);
    expect(light).toContain('rgba(15, 90, 86, 0.12)');
    expect(light).not.toContain('rgba(255, 255, 255, 0.16)');
    expect(dark).toContain('rgba(255, 255, 255, 0.16)');
    expect(dark).not.toContain('rgba(15, 90, 86, 0.12)');
    expect(dark).toContain('prefers-reduced-motion');
  });
});
