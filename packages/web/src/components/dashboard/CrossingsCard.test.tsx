// @vitest-environment node
/**
 * CrossingsCard (frente CROSS, 03/12/26): cabeçalho, gravidade em PALAVRA + ícone (nunca só cor),
 * fatos com valor/unidade, botão "Levar pergunta para a consulta", aviso e rodapé fixos, limite,
 * e `null` sem cruzamento (vazio, carregando ou erro).
 */
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { MemoryRouter } from 'react-router-dom';
import CrossingsCard from './CrossingsCard';
import { CROSSINGS_CTA, CROSSINGS_FOOTER, CROSSINGS_NOTICE, CROSSINGS_TITLE, type Crossing } from '../../utils/crossings';

const theme = createTheme();
const html = (el: React.ReactElement) =>
  renderToString(<ThemeProvider theme={theme}><MemoryRouter>{el}</MemoryRouter></ThemeProvider>).replace(/<!-- -->/g, '');

const mk = (over: Partial<Crossing>): Crossing => ({
  id: 'peso_glicemia', kind: 'peso', tone: 'positive', title: 'Peso e açúcar no sangue caíram juntos',
  text: 'Entre 05/08 e 13/11/2026, seu peso foi de 92,4 para 88,1 kg e, no mesmo período, a glicemia caiu.',
  questionForDoctor: 'Meu peso caiu 4,7% e minha glicemia caiu — está de acordo com o plano?',
  source: { label: 'ADA — Standards of Care in Diabetes 2026' },
  period: { from: '2026-08-05T12:00:00.000Z', to: '2026-11-13T12:00:00.000Z' },
  facts: [
    { label: 'Período', value: '05/08/2026 → 13/11/2026' },
    { label: 'Peso', value: '92,4 → 88,1 kg' },
    { label: 'Glicemia de jejum', value: '112 → 96 mg/dL (-14,3%)' },
  ], ...over,
});

describe('CrossingsCard', () => {
  it('sem itens (null/[]), devolve null — nunca cartão vazio', () => {
    expect(html(<CrossingsCard items={null} />)).toBe('');
    expect(html(<CrossingsCard items={[]} />)).toBe('');
  });

  it('um cartão por cruzamento: cabeçalho, tom em palavra, fatos com valor + unidade + data, botão, avisos', () => {
    const out = html(<CrossingsCard items={[mk({})]} />);
    expect(out).toContain(CROSSINGS_TITLE);
    expect(out).toContain('Bom sinal'); // tom em PALAVRA
    expect(out).toContain('Peso × exame'); // família em palavra
    expect(out).toContain('data-crossing-id="peso_glicemia"');
    expect(out).toContain('92,4 → 88,1 kg');
    expect(out).toContain('112 → 96 mg/dL (-14,3%)');
    expect(out).toContain('05/08/2026 → 13/11/2026');
    expect(out).toContain(CROSSINGS_CTA);
    expect(out).toContain(CROSSINGS_NOTICE);
    expect(out).toContain(CROSSINGS_FOOTER);
    expect(out).toContain('ADA — Standards of Care in Diabetes 2026');
    // ícone de gravidade presente (svg dentro do cartão do cruzamento)
    expect(out).toContain('data-slot="icon-tile"');
    expect(out).toContain('data-slot="frame-panel"');
    // botão acessível pelo nome + título do cruzamento
    expect(out).toContain(`aria-label="${CROSSINGS_CTA}: Peso e açúcar no sangue caíram juntos"`);
    // 1 cruzamento → contagem no singular
    expect(out).toContain('1 cruzamento');
  });

  it('atenção e info saem com a palavra certa, nunca "Bom sinal"', () => {
    const att = html(<CrossingsCard items={[mk({ id: 'metformina_b12', kind: 'remedio', tone: 'attention', title: 'Metformina e vitamina B12 baixa' })]} />);
    expect(att).toContain('Vale atenção');
    expect(att).toContain('Remédio × exame');
    expect(att).not.toContain('Bom sinal');
    const info = html(<CrossingsCard items={[mk({ id: 'levotiroxina_tsh', kind: 'remedio', tone: 'info', title: 'TSH logo depois da levotiroxina' })]} />);
    expect(info).toContain('Saiba mais');
    expect(info).not.toContain('Bom sinal');
  });

  it('ordena atenção → positivo → info e respeita o limite', () => {
    const items = [
      mk({ id: 'pos', tone: 'positive', title: 'Positivo' }),
      mk({ id: 'att', tone: 'attention', title: 'Atenção' }),
      mk({ id: 'inf', tone: 'info', title: 'Info' }),
    ];
    const out = html(<CrossingsCard items={items} />);
    const iAtt = out.indexOf('data-crossing-id="att"');
    const iPos = out.indexOf('data-crossing-id="pos"');
    const iInf = out.indexOf('data-crossing-id="inf"');
    expect(iAtt).toBeLessThan(iPos);
    expect(iPos).toBeLessThan(iInf);
    expect(out).toContain('3 cruzamentos');
    const limited = html(<CrossingsCard items={items} limit={2} />);
    expect(limited).toContain('data-crossing-id="att"');
    expect(limited).toContain('data-crossing-id="pos"');
    expect(limited).not.toContain('data-crossing-id="inf"');
    expect(limited).toContain('Mostrando os 2 mais importantes de 3');
    expect(html(<CrossingsCard items={items} limit={0} />)).toBe('');
  });

  it('modo embutido mantém o mesmo conteúdo e o marco do bloco (fica dentro de "O que mudou")', () => {
    const out = html(<CrossingsCard embedded items={[mk({})]} />);
    expect(out).toContain('data-testid="crossings-card"');
    expect(out).toContain(CROSSINGS_TITLE);
    expect(out).toContain(CROSSINGS_NOTICE);
    expect(out).toContain('data-slot="frame-panel"'); // um nível de caixa por cruzamento
  });

  it('item sem fonte não quebra; family desconhecida vira rótulo genérico', () => {
    const out = html(<CrossingsCard items={[mk({ source: undefined, kind: 'xyz' })]} />);
    expect(out).not.toContain('Base:');
    expect(out).toContain('Exame × hábito');
  });
});
