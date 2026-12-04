import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import {
  DEMO_EXAM_META,
  DEMO_MARKERS,
  DEMO_SUMMARY,
  DEMO_WEARABLE_METRICS,
} from './demoExamData';
import { HeroInteractiveDemo } from './HeroInteractiveDemo';
import { WatchPhoneSection } from './WatchPhoneSection';
import { AudiencePathsSection } from './AudiencePathsSection';
import { MoreFeaturesSection } from './MoreFeaturesSection';
import { PricingSection } from './PricingSection';
import { Glp1PenShowcaseSection } from './Glp1PenShowcaseSection';

const PLANS = {
  plan: {
    price: 29.9,
    effectivePrice: 19.9,
    founder: true,
    founderPrice: 19.9,
    founderRemaining: 100,
    periodDays: 30,
    label: 'Mensal',
    monthlyCredits: 300,
  },
  packs: [{ id: 'p30', credits: 30, price: 4.9, label: 'Primeira compra', popular: false }],
  premiumPerks: { consolidatedFree: true, familyLimit: 10 },
  summaryCost: 10,
  signupBonus: 45,
  pixEnabled: true,
  creditCosts: { extraction: 0, summary: 10, consolidated: 3, chat: 3 },
  uploadRules: { freeCost: 1, premiumFreeQuota: 6, premiumCost: 8 },
};

const strip = (html: string) => html.replace(/<!-- -->/g, '');

describe('Landing redesign — contratos de produto e dados', () => {
  it('mantém coerência total entre o último ponto de cada série histórica e o valor da tabela', () => {
    for (const marker of DEMO_MARKERS) {
      expect(marker.series.length).toBeGreaterThanOrEqual(4);
      const last = marker.series[marker.series.length - 1];
      expect(last.value).toBe(marker.value);
      expect(last.dateIso).toBe(DEMO_EXAM_META.collectionDateIso);
      // penúltimo ponto = valor "comparado ao exame anterior" citado na tabela
      expect(marker.series[marker.series.length - 2].dateIso).toBe('2026-02-18');
    }
  });

  it('abas Laudo e Resumo por IA do hero mostram o MESMO exame (todos os marcadores)', () => {
    const html = strip(
      renderToString(
        <MemoryRouter>
          <HeroInteractiveDemo onTryOwnExam={() => {}} />
        </MemoryRouter>,
      ),
    );
    for (const m of DEMO_MARKERS) {
      expect(html).toContain(m.name);
      expect(html).toContain(`${m.valueDisplay}`);
    }
    expect(html).toContain('2 acima da ref. · 4 na faixa');
    expect(html).toContain('Demonstração · fictício');
    // A aba Resumo por IA não monta no SSR (só o painel ativo), então a coerência é conferida
    // na fonte única: o texto do resumo cita o MESMO valor + unidade de cada marcador da aba Laudo.
    for (const m of DEMO_MARKERS) {
      // percentual é escrito colado ("5,5%"); as demais unidades vêm depois do valor
      expect(DEMO_SUMMARY.body).toContain(m.unit === '%' ? `${m.valueDisplay}%` : `${m.valueDisplay} ${m.unit}`);
    }
  });

  it('usa apenas métricas confirmadas no Health Connect (sem sono, Apple Health nem Garmin)', () => {
    const ids = DEMO_WEARABLE_METRICS.map((m) => m.id);
    expect(ids).toEqual(['steps', 'hr', 'kcal', 'distance']);

    const html = strip(
      renderToString(
        <MemoryRouter>
          <WatchPhoneSection />
        </MemoryRouter>,
      ),
    );
    expect(html).toContain('Google Health Connect');
    expect(html).toContain('Android');
    expect(html).toContain('Acima da ref.');
    const lower = html.toLowerCase();
    expect(lower).not.toContain('apple health');
    expect(lower).not.toContain('sono');
    expect(lower).not.toContain('garmin');
  });

  it('planos vêm da API e nunca inventam número quando a API falha', () => {
    const withApi = strip(
      renderToString(
        <MemoryRouter>
          <PricingSection welcomeCredits={45} planInfo={PLANS} cardEnabled />
        </MemoryRouter>,
      ),
    );
    expect(withApi).toContain('R$ 19,90');
    expect(withApi).toContain('R$ 29,90');
    expect(withApi).toContain('300 créditos de IA por mês');
    expect(withApi).toContain('45 créditos de boas-vindas');
    expect(withApi).toContain('Chat IA:</span> 3 créditos');
    expect(withApi).toContain('PIX ou cartão');
    expect(withApi).not.toContain('não expiram');

    const noCard = strip(
      renderToString(
        <MemoryRouter>
          <PricingSection welcomeCredits={45} planInfo={{ ...PLANS, pixEnabled: true }} cardEnabled={false} />
        </MemoryRouter>,
      ),
    );
    expect(noCard).toContain('Pagamento via PIX');
    expect(noCard).not.toContain('ou cartão');

    const offline = strip(
      renderToString(
        <MemoryRouter>
          <PricingSection welcomeCredits={null} planInfo={null} cardEnabled={false} />
        </MemoryRouter>,
      ),
    );
    expect(offline).toContain('Créditos de boas-vindas após o 1º exame lido');
    expect(offline).not.toContain('45 créditos');
    expect(offline).not.toContain('R$ 19,90');
  });

  it('CTA primário com texto branco usa o teal profundo AA (nunca o gradiente claro #20b2aa→#178f89)', () => {
    const html = strip(
      renderToString(
        <MemoryRouter>
          <AudiencePathsSection />
          <MoreFeaturesSection familyLimit={10} sportsEnabled />
          <PricingSection welcomeCredits={45} planInfo={PLANS} cardEnabled />
        </MemoryRouter>,
      ),
    );
    const classAttrs = [...html.matchAll(/class="([^"]*)"/g)].map((m) => m[1]);
    const offenders = classAttrs.filter(
      (cls) => cls.includes('linear-gradient(135deg,#20b2aa,#178f89)]') && cls.includes('text-white'),
    );
    expect(offenders).toEqual([]);
    expect(classAttrs.some((cls) => cls.includes('linear-gradient(135deg,#147d77,#0f5f5a)') && cls.includes('text-white'))).toBe(true);
    expect(DEMO_SUMMARY.disclaimer).toContain('não realiza diagnóstico');
  });

  it('destaca a calculadora de canetas com atalhos reais e aviso de que não indica dose', () => {
    const html = strip(
      renderToString(
        <MemoryRouter>
          <Glp1PenShowcaseSection />
        </MemoryRouter>,
      ),
    );
    for (const route of [
      '/calculadora-mounjaro',
      '/calculadora-tirzepatida',
      '/calculadora-ozempic',
      '/calculadora-wegovy',
      '/calculadora-retatrutida',
    ]) {
      expect(html).toContain(route);
    }
    expect(html).toContain('não indica dose');
    expect(html).toContain('30 cliques');
  });

  it('links de privacidade respeitam a base do app (funciona em /minhasaude/ e no domínio próprio)', () => {
    const html = strip(
      renderToString(
        <MemoryRouter>
          <MoreFeaturesSection familyLimit={10} sportsEnabled />
        </MemoryRouter>,
      ),
    );
    const href = html.match(/href="([^"]*privacidade)"/)?.[1];
    expect(href).toBe(`${import.meta.env.BASE_URL}privacidade`);
  });
});
