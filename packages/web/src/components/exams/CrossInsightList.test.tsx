// @vitest-environment node
// Cruzamentos laboratoriais na tela do exame (evolução 03/12/26 — frente EXAM). Padrão da casa:
// renderToString (o HTML da view pura é o contrato) + a busca com fetch mockado. O que importa:
// vazio/erro → nada; N itens → N linhas, cada uma com a gravidade em TEXTO (nunca só cor); a
// pergunta da consulta com o botão de levá-la; e o selo "sem IA" sempre visível.
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { CrossInsightListView, loadCrossInsights, severityMeta, type CrossInsightItem } from './CrossInsightList';

// SecondaryButton puxa theme.ts (createTheme quebra em teste node) — vira um <button> simples:
// o que se valida é o texto e a quantidade de ações, não o visual do botão.
vi.mock('../SecondaryButton', () => ({
  SecondaryButton: (props: { children?: ReactNode } & Record<string, unknown>) => {
    const { children, ...rest } = props;
    return <button {...(rest as unknown as ComponentPropsWithoutRef<'button'>)}>{children}</button>;
  },
}));

// O token da sessão vem do localStorage (config.ts) — aqui não há navegador.
vi.stubGlobal('localStorage', { getItem: () => 'tk', setItem: () => {}, removeItem: () => {} });

const theme = createTheme();
const render = (items: CrossInsightItem[], examDateLabel?: string) =>
  renderToString(<ThemeProvider theme={theme}><CrossInsightListView items={items} examDateLabel={examDateLabel} onAsk={() => undefined} /></ThemeProvider>);
const conta = (html: string, trecho: string) => html.split(trecho).length - 1;

const mk = (over: Partial<CrossInsightItem>): CrossInsightItem => ({
  has_cross_insight: true,
  insight_id: 'insight',
  category: 'metabolic',
  severity: 'info',
  badge_text: 'Metabolismo',
  title: 'Título do cruzamento',
  metrics: [],
  clinical_summary: 'Explicação curta do cruzamento.',
  doctor_question: 'Doutor, posso conversar sobre isso?',
  ...over,
});

const fib4 = mk({
  insight_id: 'fib4_elevado', category: 'hepatic', severity: 'critical', title: 'Atenção ao Escore de Fibrose Hepática (FIB-4)',
  metrics: [{ key: 'FIB-4', value: '3.1', status: 'high', label: 'Elevado' }],
  clinical_summary: 'Escore FIB-4 elevado, apontando necessidade de investigação com seu médico.',
  doctor_question: 'Doutor, o cálculo de FIB-4 deu alterado. Seria indicado uma elastografia?',
});
const homa = mk({
  insight_id: 'homa_ir_elevado', category: 'metabolic', severity: 'warning', title: 'Resistência Insulínica Precoce (HOMA-IR)',
  metrics: [{ key: 'HOMA-IR', value: '3.4', status: 'high', label: 'Elevado' }],
  clinical_summary: 'Índice HOMA-IR em 3.4, indicando resistência à ação da insulina.',
  doctor_question: 'Doutor, meu HOMA-IR indicou resistência à insulina.',
});

describe('CrossInsightListView — apresentação', () => {
  it('lista vazia não renderiza nada', () => {
    expect(render([])).toBe('');
  });

  it('2 itens → 2 linhas, cada uma com a gravidade em texto, o título, a explicação e a pergunta', () => {
    const html = render([fib4, homa], '07 mar 2026');
    expect(conta(html, 'data-testid="cross-insight-row"')).toBe(2);
    expect(html).toContain('data-severity="critical"');
    expect(html).toContain('data-severity="warning"');
    expect(html).toContain('Importante');
    expect(html).toContain('Atenção');
    expect(html).toContain('Atenção ao Escore de Fibrose Hepática (FIB-4)');
    expect(html).toContain('Resistência Insulínica Precoce (HOMA-IR)');
    expect(html).toContain('Escore FIB-4 elevado');
    expect(html).toContain('Índice HOMA-IR em 3.4');
    expect(html).toContain('Seria indicado uma elastografia?');
    expect(html).toContain('meu HOMA-IR indicou resistência');
    expect(html).toContain('Pergunta para a consulta');
  });

  it('cada cruzamento tem o botão "Levar para a consulta" (ação ≥ 44px é do SecondaryButton)', () => {
    const html = render([fib4, homa]);
    expect(conta(html, 'Levar para a consulta')).toBe(2);
    expect(conta(html, 'data-testid="cross-insight-ask"')).toBe(2);
  });

  it('cruzamento sem pergunta não ganha botão nem o rótulo "Pergunta para a consulta"', () => {
    const html = render([mk({ doctor_question: '' })]);
    expect(html).not.toContain('Levar para a consulta');
    expect(html).not.toContain('Pergunta para a consulta');
  });

  it('o selo "Cálculo direto dos seus dados (sem IA)" aparece e o bloco diz de quando é o exame', () => {
    const html = render([homa], '07 mar 2026');
    expect(conta(html, 'Cálculo direto dos seus dados (sem IA)')).toBe(1);
    expect(html).toContain('do exame de 07 mar 2026');
    const semData = render([homa]);
    expect(semData).toContain('deste exame');
  });

  it('os valores usados no cruzamento aparecem com nome, número e status em texto', () => {
    const html = render([homa]);
    // renderToString separa nós de texto vizinhos com "<!-- -->" — asserção por fragmento.
    expect(html).toContain('<strong>HOMA-IR<!-- -->:</strong>');
    expect(html).toContain('<!-- -->3.4<!-- --> · <!-- -->Elevado');
  });
});

describe('severityMeta — gravidade nunca só pela cor', () => {
  it('cada severidade tem rótulo, variante de cor, tom e ícone', () => {
    const all = (['critical', 'warning', 'info', 'success'] as const).map((s) => [s, severityMeta(s)] as const);
    for (const [s, m] of all) {
      expect(m.label, s).not.toBe('');
      expect(m.badge, s).not.toBe('default');
      expect(m.icon, s).toBeTruthy();
    }
    expect(severityMeta('critical').label).toBe('Importante');
    expect(severityMeta('warning').label).toBe('Atenção');
    expect(severityMeta('success').label).toBe('Sem alerta');
  });
});

describe('loadCrossInsights — fetch mockado', () => {
  type FetchMock = ReturnType<typeof vi.fn>;
  const ok = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
  const status = (code: number) => vi.fn(async () => new Response('{}', { status: code })) as unknown as typeof fetch;

  it('2 itens válidos → 2; a chamada vai para a rota do exame com o token', async () => {
    const f = ok({ items: [fib4, homa] });
    const out = await loadCrossInsights('e1', f);
    expect(out.map((i) => i.insight_id)).toEqual(['fib4_elevado', 'homa_ir_elevado']);
    const [url, init] = (f as FetchMock).mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/exams/e1/cross-insights');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tk');
  });

  it('vazio → lista vazia (o bloco não aparece)', async () => {
    expect(await loadCrossInsights('e1', ok({ items: [] }))).toEqual([]);
    expect(await loadCrossInsights('e1', ok({}))).toEqual([]);
  });

  it('404 (rota ainda não no ar), 500 e erro de rede → lista vazia, nunca exceção', async () => {
    expect(await loadCrossInsights('e1', status(404))).toEqual([]);
    expect(await loadCrossInsights('e1', status(500))).toEqual([]);
    const offline = vi.fn(async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
    expect(await loadCrossInsights('e1', offline)).toEqual([]);
  });

  it('descarta o placeholder "nenhum cruzamento" e itens sem título', async () => {
    const none = mk({ has_cross_insight: false, insight_id: 'nenhum_cruzamento', title: 'Padrão Laboratorial Estável' });
    const semTitulo = mk({ title: '   ' });
    const out = await loadCrossInsights('e1', ok({ items: [none, semTitulo, homa, 'lixo', null] }));
    expect(out.map((i) => i.insight_id)).toEqual(['homa_ir_elevado']);
  });

  it('sem id de exame não chama a rede', async () => {
    const f = ok({ items: [homa] });
    expect(await loadCrossInsights('', f)).toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });
});
