// @vitest-environment node
/**
 * Seta dos hábitos desde o último exame (03/12, TOUCH): o teste antigo `metric.includes('peso')` nunca
 * batia — o servidor manda `avgWeightKg` — e a queda de peso saía azul (nem neutra, nem coerente).
 * Peso = neutro nos dois sentidos; atividade subindo = bom; pressão caindo = bom.
 */
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { SinceExamCard, type SinceExamData } from './SinceExamCard';

const theme = createTheme();
const html = (el: React.ReactElement) => renderToString(<ThemeProvider theme={theme}>{el}</ThemeProvider>).replace(/<!-- -->/g, '');
const tones = (data: SinceExamData) => [...html(<SinceExamCard data={data} />).matchAll(/data-tone="(\w+)"/g)].map((m) => m[1]);

const row = (metric: string, label: string, direction: 'up' | 'down', deltaPct: number) => ({
  metric, label, emoji: '•', unit: '', from: 100, to: 110, deltaPct, direction,
});
const data = (habitChanges: SinceExamData['habitChanges']): SinceExamData => ({ hasData: true, lastExamDate: '2026-10-01', habitChanges });

describe('SinceExamCard — tom da seta por hábito', () => {
  it('peso caindo NÃO é verde: neutro (avgWeightKg do servidor)', () => {
    expect(tones(data([row('avgWeightKg', 'Peso', 'down', -5)]))).toEqual(['neutral']);
  });

  it('peso subindo também é neutro (quem busca ganhar massa não merece alerta)', () => {
    expect(tones(data([row('avgWeightKg', 'Peso', 'up', 6)]))).toEqual(['neutral']);
  });

  it('atividade subindo = bom; pressão caindo = bom; pressão subindo = neutro (antes era verde)', () => {
    expect(tones(data([
      row('avgSteps', 'Atividade', 'up', 12),
      row('avgSystolic', 'Pressão', 'down', -8),
      row('avgSystolic', 'Pressão', 'up', 9),
    ]))).toEqual(['good', 'good', 'neutral']);
  });

  it('sem hábito mudado não renderiza nada', () => {
    expect(html(<SinceExamCard data={data([])} />)).toBe('');
    expect(html(<SinceExamCard data={null} />)).toBe('');
  });

  it('o texto continua dizendo a variação com sinal e % (sinal U+2212 do toLocaleString pt-BR)', () => {
    const out = html(<SinceExamCard data={data([row('avgWeightKg', 'Peso', 'down', -5)])} />);
    expect(out).toMatch(/[-−]5%/);
    expect(out).toContain('Peso');
  });
});
