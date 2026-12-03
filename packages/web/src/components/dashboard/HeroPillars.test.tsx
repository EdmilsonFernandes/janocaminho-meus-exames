// @vitest-environment node
/**
 * HeroPillars (frente SCORE, 03/12/26): 4 linhas (Exames · Coração · Corpo · Rotina) com valor ou a
 * PALAVRA do estado ("Sem dados" / "Parcial" — nunca só cor), o mês do último dado, a linha
 * "Calculado com N de 4 áreas" e a explicação que abre no toque. Sem áreas → null.
 */
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import HeroPillars, {
  PILLARS_FOOTER, PILLARS_TITLE, parseServerHealthScore, pillarMonthLabel, pillarTone, pillarValueText,
} from './HeroPillars';
import { computePillars, type HealthPillar } from '@meus-exames/shared';

const theme = createTheme();
const html = (el: React.ReactElement) =>
  renderToString(<ThemeProvider theme={theme}>{el}</ThemeProvider>).replace(/<!-- -->/g, '');

const NOW = new Date('2026-12-03T12:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
/** Exames pronto (95, out/26) · Coração parcial (1 dado) · Corpo e Rotina sem dados. */
const MIXED: HealthPillar[] = computePillars({
  now: NOW,
  exams: { score: 95, latestAt: ago(40) },
  heart: { markers: [{ key: 'LDL', label: 'LDL', value: 110, outOfRange: false, judged: true, at: ago(30) }] },
});
const ALL_READY: HealthPillar[] = computePillars({
  now: NOW,
  exams: { score: 100, latestAt: ago(5) },
  heart: { markers: [{ key: 'LDL', label: 'LDL', value: 110, outOfRange: false, judged: true, at: ago(5) }, { key: 'HDL', label: 'HDL', value: 55, outOfRange: false, judged: true, at: ago(5) }] },
  body: { ageYears: 40, heightCm: 175, weight: { value: 71, at: ago(3) } },
  routine: {
    steps: Array.from({ length: 15 }, (_, i) => ({ value: 7000, at: ago(1 + i) })),
    sleepMinutes: Array.from({ length: 15 }, (_, i) => ({ value: 480, at: ago(1 + i) })),
  },
});

describe('HeroPillars — texto', () => {
  it('sem áreas ([] / null) devolve null — nunca um bloco vazio', () => {
    expect(html(<HeroPillars pillars={[]} />)).toBe('');
    expect(html(<HeroPillars pillars={null as unknown as HealthPillar[]} />)).toBe('');
  });

  it('4 linhas na ordem, com o título e a linha "Calculado com N de 4 áreas · regras do app (sem IA) · …"', () => {
    const out = html(<HeroPillars pillars={MIXED} />);
    expect(out).toContain(PILLARS_TITLE);
    expect(out).toContain(`Calculado com 2 de 4 áreas · ${PILLARS_FOOTER}`);
    const order = ['Exames', 'Coração', 'Corpo', 'Rotina'].map((l) => out.indexOf(`>${l}</span>`));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('estado em PALAVRA, nunca só cor: pronto mostra a nota e o mês; parcial "Parcial"; sem dados "Sem dados"', () => {
    const out = html(<HeroPillars pillars={MIXED} />);
    expect(out).toContain('95');
    expect(out).toContain('out/26'); // último exame há 40 dias (24/10/2026)
    expect(out).toContain('Parcial');
    expect(out.match(/>Sem dados<\/span>/g)).toHaveLength(2); // Corpo e Rotina, como palavra visível
    expect(out).not.toMatch(/NaN|undefined/);
  });

  it('tudo pronto não fala em "Sem dados" nem "Parcial"; parcial sem nota mostra só a palavra', () => {
    const out = html(<HeroPillars pillars={ALL_READY} />);
    expect(out).not.toContain('Sem dados');
    expect(out).not.toContain('Parcial');
    expect(out).toContain('Calculado com 4 de 4 áreas');
    const bodyPartial = computePillars({ now: NOW, body: { ageYears: 40, heightCm: 175, weight: { value: 95, at: ago(5) }, bodyFat: { pct: 15, inRange: true, at: ago(30), rangeOwner: 'faixa do aparelho' } } });
    const out2 = html(<HeroPillars pillars={bodyPartial} defaultOpen="body" />);
    expect(out2).toContain('Parcial');
    expect(out2).toContain('Gordura corporal 15% em faixa (faixa do aparelho) — o IMC não distingue músculo de gordura');
    expect(out2).not.toContain('aria-valuenow'); // parcial sem nota: barra vazia, sem número
  });

  it('cada linha é um botão (alvo de toque) com estado expandido e a nota no progressbar; explicação só abre no toque', () => {
    const closed = html(<HeroPillars pillars={MIXED} />);
    expect(closed.match(/<button/g)).toHaveLength(4);
    expect(closed.match(/aria-expanded="false"/g)).toHaveLength(4);
    expect(closed).toContain('aria-valuenow="95"');
    expect(closed).not.toContain('Proporção de marcadores'); // fechado: sem a explicação
    const opened = html(<HeroPillars pillars={MIXED} defaultOpen="exams" />);
    expect(opened).toContain('Proporção de marcadores dentro da faixa nos últimos 12 meses — 95 de cada 100');
    expect(opened.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(opened.match(/aria-expanded="false"/g)).toHaveLength(3);
  });
});

describe('HeroPillars — helpers puros', () => {
  it('mês do último dado fixo em pt-BR (sem depender do aparelho); sem data → —', () => {
    expect(pillarMonthLabel('2026-10-24')).toBe('out/26');
    expect(pillarMonthLabel('2026-01-01T12:00:00.000Z')).toBe('jan/26');
    expect(pillarMonthLabel(null)).toBe('—');
    expect(pillarMonthLabel(undefined)).toBe('—');
    expect(pillarMonthLabel('ontem')).toBe('—');
  });

  it('tom pela nota (cortes do anel); sem nota → neutro', () => {
    expect(pillarTone({ score: 95, status: 'ready' })).toBe('success');
    expect(pillarTone({ score: 80, status: 'ready' })).toBe('success');
    expect(pillarTone({ score: 70, status: 'ready' })).toBe('info');
    expect(pillarTone({ score: 45, status: 'ready' })).toBe('warning');
    expect(pillarTone({ score: 10, status: 'ready' })).toBe('critical');
    expect(pillarTone({ score: null, status: 'partial' })).toBe('none');
    expect(pillarTone({ score: null, status: 'no_data' })).toBe('none');
  });

  it('texto do valor: pronto = nota; parcial = palavra (+ nota quando existe); sem dados = palavra', () => {
    expect(pillarValueText({ key: 'exams', label: 'Exames', score: 95, status: 'ready', detail: '', date: null })).toBe('95');
    expect(pillarValueText({ key: 'heart', label: 'Coração', score: 100, status: 'partial', detail: '', date: null })).toBe('Parcial · 100');
    expect(pillarValueText({ key: 'body', label: 'Corpo', score: null, status: 'partial', detail: '', date: null })).toBe('Parcial');
    expect(pillarValueText({ key: 'routine', label: 'Rotina', score: null, status: 'no_data', detail: '', date: null })).toBe('Sem dados');
  });

  it('parseServerHealthScore: aceita o resumo do servidor e descarta dado torto sem derrubar o Herói', () => {
    const ok = parseServerHealthScore({
      scoreMood: { label: 'Atenção: 1 valor importante fora da faixa', tone: 'warning', locked: true },
      pillars: [...MIXED, { key: 'x', status: 'ready' }, null, 42, { ...MIXED[0], score: 'NaN' }],
    });
    expect(ok.scoreMood).toEqual({ label: 'Atenção: 1 valor importante fora da faixa', tone: 'warning', locked: true });
    expect(ok.pillars).toHaveLength(4);
    expect(parseServerHealthScore({ scoreMood: { label: 'ok', tone: 'neon', locked: false }, pillars: 'nope' })).toEqual({ scoreMood: null, pillars: null });
    expect(parseServerHealthScore({ scoreMood: { label: '', tone: 'info', locked: false }, pillars: [] })).toEqual({ scoreMood: null, pillars: [] });
    expect(parseServerHealthScore({})).toEqual({ scoreMood: null, pillars: null });
    expect(parseServerHealthScore(null)).toEqual({ scoreMood: null, pillars: null });
    expect(parseServerHealthScore('{}')).toEqual({ scoreMood: null, pillars: null });
  });
});
