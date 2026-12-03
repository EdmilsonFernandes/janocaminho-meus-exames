// @vitest-environment node
// Canetas & Doses (03/12/26, pedido do dono): cada cartão de medicamento diz quais receptores o
// composto ativa (GLP-1, GIP, GCG), o ⓘ explica cada um em linguagem simples e a fileira de doses
// não corta mais o último chip na borda. Renderização estática (padrão da casa, sem jsdom).
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Glp1Simulator, DEFAULT_SIM, RECEPTOR_BADGE, PEN_RECEPTOR_BADGE, RECEPTOR_HELP_TITLE } from './glp1-simulator';
import { BodyMap } from './body-map';
import { ABDOMEN_SITES, CLINICAL_EVIDENCE, DRUGS, PEN_FAMILIES, SITES, doseQuickOptions, nextSite, siteInfo } from '@/utils/glp1Calculator';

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

  it('nos modos de frasco, os 3 cartões trazem a pílula, os 3 formatos ilustrados e o ⓘ de explicação', () => {
    for (const mode of ['pronta', 'po'] as const) {
      const html = htmlOf({ mode });
      expect(html).toContain('1 · Formato');
      expect(html).toContain('Ampola pronta');
      expect(html).toContain('Pó + água');
      expect(html).toContain('Caneta');
      expect(html).toContain('2 · Qual medicamento?');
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

  it('accordion de evidência clínica muda conforme o medicamento e traz a fonte NEJM', () => {
    const tirz = htmlOf({ mode: 'pronta', drug: 'tirzepatida' });
    expect(tirz).toContain('SURMOUNT-1');
    expect(tirz).toContain('até 20,9%');
    expect(tirz).toContain('72 semanas (15 mg)');
    expect(tirz).toContain('Jastreboff et al. · N Engl J Med (NEJM), 2022');

    const sema = htmlOf({ mode: 'pronta', drug: 'semaglutida' });
    expect(sema).toContain('STEP 1');
    expect(sema).toContain('até 14,9%');
    expect(sema).toContain('Wilding et al. · N Engl J Med (NEJM), 2021');

    const reta = htmlOf({ mode: 'po', drug: 'retatrutida' });
    expect(reta).toContain('Ensaio Fase 2');
    expect(reta).toContain('até 24,2%');
    expect(reta).toContain('Jastreboff et al. · N Engl J Med (NEJM), 2023');

    // no modo caneta acompanha o princípio ativo da caneta escolhida
    const ozempicPen = htmlOf({ mode: 'caneta', penFamily: 'ozempic', penId: 'ozempic-1', penDose: 0.5 });
    expect(ozempicPen).toContain(CLINICAL_EVIDENCE.semaglutida.header);
  });

  it('opções rápidas de dose flexível sempre incluem a dose do protocolo', () => {
    expect(doseQuickOptions('tirzepatida', 5)).toEqual([2, 2.5, 5]);
    expect(doseQuickOptions('semaglutida', 1)).toEqual([0.25, 0.5, 1]);
    expect(doseQuickOptions('tirzepatida', 2.5)).toEqual([2, 2.5, 5]);
  });

  it('mapa corporal orgânico suporta Só Abdômen (4 pontos) e Corpo Todo (6 pontos) com zona de segurança', () => {
    const abd = renderToString(
      <BodyMap value="abd-se" suggested="abd-se" lastUsed="abd-sd" mode="abdomen" onModeChange={vi.fn()} onChange={vi.fn()} />,
    );
    expect(abd).toContain('Só Abdômen (4 pontos)');
    expect(abd).toContain('Corpo Todo (6 pontos)');
    expect(abd).toContain('Abdômen sup. esquerdo');
    expect(abd).toContain('Sugerido');
    expect(abd).toContain('stroke-dasharray="4 4"');
    expect(abd).toContain('Aplique a 2 dedos do umbigo');

    const corpo = renderToString(
      <BodyMap value="abd-e" suggested="abd-e" lastUsed="braco-e" mode="corpo" onModeChange={vi.fn()} onChange={vi.fn()} />,
    );
    expect(corpo).toContain('Abdômen esquerdo');
    expect(corpo).toContain('Braço E');
    expect(corpo).toContain('Último');

    // rodízio nos 4 quadrantes do abdômen
    expect(nextSite([], 'abdomen')).toBe(ABDOMEN_SITES[0].id);
    expect(nextSite([{ site: 'abd-se', takenAt: '2026-12-01T12:00:00Z' }], 'abdomen')).toBe('abd-sd');
    expect(nextSite([], 'corpo')).toBe(SITES[0].id);
    expect(siteInfo('abd-ie').short).toBe('Abd. inf. E');
  });
});
