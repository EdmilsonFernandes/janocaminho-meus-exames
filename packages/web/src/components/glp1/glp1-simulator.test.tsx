// @vitest-environment node
// Canetas & Doses (03/12/26, pedido do dono): cada cartão de medicamento diz quais receptores o
// composto ativa (GLP-1, GIP, GCG), o ⓘ explica cada um em linguagem simples e a fileira de doses
// não corta mais o último chip na borda. Renderização estática (padrão da casa, sem jsdom).
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Glp1Simulator, DEFAULT_SIM, RECEPTOR_BADGE, PEN_RECEPTOR_BADGE, RECEPTOR_HELP_TITLE } from './glp1-simulator';
import { DRUGS, PEN_FAMILIES } from '@/utils/glp1Calculator';

const htmlOf = (patch: Partial<typeof DEFAULT_SIM> = {}) =>
  renderToString(<Glp1Simulator value={{ ...DEFAULT_SIM, ...patch }} onChange={vi.fn()} />);

describe('Canetas & Doses — receptores em cada cartão', () => {
  it('todo medicamento e toda marca de caneta tem a sua pílula de receptores (sem dose, sem "mg")', () => {
    for (const id of Object.keys(DRUGS) as Array<keyof typeof RECEPTOR_BADGE>) {
      expect(RECEPTOR_BADGE[id]).toMatch(/^GLP-1/);
      expect(RECEPTOR_BADGE[id]).not.toMatch(/mg/i);
    }
    for (const f of PEN_FAMILIES) expect(PEN_RECEPTOR_BADGE[f.id]).toMatch(/^GLP-1/);
    // o triplo agonista usa a sigla GCG para caber no cartão mais estreito do celular
    expect(RECEPTOR_BADGE.retatrutida).toBe('GLP-1 · GIP · GCG');
    expect(RECEPTOR_BADGE.tirzepatida).toBe('GLP-1 + GIP');
    expect(RECEPTOR_BADGE.semaglutida).toBe('GLP-1');
  });

  it('nos modos de frasco, os 3 cartões trazem a pílula e o grupo tem nome e o ⓘ de explicação', () => {
    for (const mode of ['pronta', 'po'] as const) {
      const html = htmlOf({ mode });
      expect(html).toContain('Qual medicamento?');
      expect(html).toContain(`aria-label="${RECEPTOR_HELP_TITLE}"`);
      for (const badge of Object.values(RECEPTOR_BADGE)) expect(html).toContain(badge);
    }
  });

  it('no modo caneta, as 3 marcas trazem a pílula e o grupo passa a se chamar "Qual caneta?"', () => {
    const html = htmlOf({ mode: 'caneta' });
    expect(html).toContain('Qual caneta?');
    expect(html).not.toContain('Qual medicamento?');
    for (const badge of Object.values(PEN_RECEPTOR_BADGE)) expect(html).toContain(badge);
    expect(html).not.toContain(RECEPTOR_BADGE.retatrutida); // retatrutida não é caneta
  });

  it('a fileira de doses respira na borda direita (o último chip não cola no corte)', () => {
    const html = htmlOf({ mode: 'po' });
    const row = html.slice(html.indexOf('Dose da semana'), html.indexOf('Dose da semana') + 900);
    expect(row).toContain('pr-4');
    expect(row).toContain('overflow-x-auto');
  });
});
