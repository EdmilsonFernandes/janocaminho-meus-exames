import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.QA_BASE_URL || 'http://127.0.0.1:4179';
const OUT_DIR = path.resolve(process.env.QA_OUT_DIR || 'e2e/screenshots/landing-redesign');
fs.mkdirSync(OUT_DIR, { recursive: true });

const WIDTHS = [360, 390, 768, 1440];
const HEIGHTS = { 360: 800, 390: 844, 768: 1024, 1440: 900 };

const MOCK_PUBLIC_CONFIG = {
  freeSignup: 45,
  referralBonus: 10,
  cardEnabled: true,
  shareMessage: '',
  referral: { newUser: 10, recommender: 10, shareMessage: '' },
  motd: { enabled: 0, title: '', message: '', ctaLabel: '', ctaRoute: '' },
  sportsMode: { enabled: 1 },
};

const MOCK_PLANS = {
  plans: [{ id: 'monthly', price: 29.9, periodDays: 30, label: 'Mensal', credits: 300, effectivePrice: 19.9, founder: true }],
  creditPacks: [
    { id: 'p30', credits: 30, price: 4.9, label: 'Primeira compra', popular: false },
    { id: 'p50', credits: 50, price: 9.9, label: 'Início', popular: false },
    { id: 'p140', credits: 140, price: 24.9, label: 'Popular', popular: true },
    { id: 'p320', credits: 320, price: 49.9, label: 'Bônus', popular: false },
  ],
  freeExamLimit: 2,
  mercadoPagoEnabled: true,
  pixEnabled: true,
  signupBonus: 45,
  pixProvider: 'asaas',
  creditCosts: { extraction: 0, summary: 10, consolidated: 3, chat: 3, actionPlan: 8, question: 2, bodyReport: 5, foodSummary: 5 },
  uploadRules: { freeCost: 1, premiumFreeQuota: 6, premiumCost: 8 },
  shares: { exams: 0, evolution: 0, alerts: 0, summary: 0, sports: 0 },
  reportPack: { enabled: 1, price: 9.9, label: 'Relatório completo' },
  premiumPerks: { consolidatedFree: true, familyLimit: 10 },
  founder: { price: 19.9, remaining: 100 },
};

async function installApiMocks(page) {
  await page.route('**/api/public/config', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_PUBLIC_CONFIG) }),
  );
  await page.route('**/api/billing/plans', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_PLANS) }),
  );
  await page.route('**/api/public/visit', (route) =>
    route.fulfill({ status: 204, body: '' }),
  );
  await page.route('**/api/app/version', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ minVersion: '1.0.0', latestVersion: '2.7.414' }) }),
  );
}

/** Espera as fontes da marca (Google Fonts) com teto de tempo: a rede externa pode oscilar e
 *  não pode travar a captura — depois de 8 s segue com a fonte de fallback. */
async function settleFonts(page, maxMs = 8000) {
  await Promise.race([
    page.evaluate(() => (document.fonts ? document.fonts.ready : Promise.resolve())).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, maxMs)),
  ]);
  await page.waitForTimeout(350);
}

const report = {
  base: BASE,
  outDir: OUT_DIR,
  viewports: {},
  interactions: {},
  publicRoutes: {},
  errors: [],
};

const browser = await chromium.launch({ headless: true });

try {
  // 1. Capturas + métricas DOM em 360, 390, 768, 1440 (light) + dark (390 e 1440)
  for (const w of WIDTHS) {
    const h = HEIGHTS[w];
    const context = await browser.newContext({
      viewport: { width: w, height: h },
      deviceScaleFactor: w <= 390 ? 2 : 1,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(`pageerror: ${e.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') pageErrors.push(`console.error: ${msg.text()}`);
    });
    await installApiMocks(page);

    await page.addInitScript(() => {
      try {
        localStorage.setItem('RaStore.theme', JSON.stringify('light'));
        localStorage.setItem('dx_smart_banner_dismissed_until', String(Date.now() + 86400000));
        sessionStorage.setItem('lead_popup_seen_session', '1');
      } catch {}
    });

    await page.goto(`${BASE}/#/landing`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForSelector('#hero-heading', { timeout: 20000 });
    await settleFonts(page);
    await page.waitForTimeout(450);

    // Sem splash de abertura em página pública (LCP direto no hero)
    // Raiz do SplashIntro = Box fixo com este aria-label (z 9999). Em página pública ele não deve existir.
    const splashPresent = await page.evaluate(() =>
      Boolean(document.querySelector('[aria-label="Dr. Exame — seu assistente de saúde com IA"]')),
    );

    // Captura do topo (above the fold) com header real
    await page.screenshot({ path: path.join(OUT_DIR, `top-${w}.png`) });

    // Cabeçalho nunca cobre o H1 (hero usa a altura real do header)
    const headerVsH1 = await page.evaluate(() => {
      const h = document.querySelector('header')?.getBoundingClientRect();
      const h1 = document.querySelector('h1')?.getBoundingClientRect();
      return h && h1 ? { headerBottom: Math.round(h.bottom), h1Top: Math.round(h1.top) } : null;
    });

    // Ocultar header fixo apenas durante capturas isoladas de seções abaixo da dobra
    await page.evaluate(() => {
      const hEl = document.querySelector('header');
      if (hEl) hEl.style.visibility = 'hidden';
    });

    // Captura da seção de canetas / calculadora GLP-1 (lazy)
    await page.locator('#canetas').waitFor({ state: 'visible', timeout: 8000 });
    await page.locator('#canetas').scrollIntoViewIfNeeded();
    await page.waitForTimeout(350);
    await page.locator('#canetas').screenshot({ path: path.join(OUT_DIR, `canetas-${w}.png`) });

    // Captura do painel de resultados
    await page.locator('#painel').scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await page.locator('#painel').screenshot({ path: path.join(OUT_DIR, `panel-${w}.png`) });

    // Captura da seção do relógio
    await page.locator('#relogio').scrollIntoViewIfNeeded();
    await page.waitForTimeout(350);
    await page.locator('#relogio').screenshot({ path: path.join(OUT_DIR, `watch-${w}.png`) });

    // Captura da seção de teleconsulta (lazy)
    await page.locator('#teleconsulta').waitFor({ state: 'visible', timeout: 8000 });
    await page.locator('#teleconsulta').scrollIntoViewIfNeeded();
    await page.waitForTimeout(350);
    await page.locator('#teleconsulta').screenshot({ path: path.join(OUT_DIR, `teleconsulta-${w}.png`) });

    // Rolar até o rodapé para disparar loading="lazy" de todas as imagens da página
    await page.evaluate(async () => {
      window.scrollTo(0, document.body.scrollHeight);
    });
    await page.waitForTimeout(450);

    // Restaurar header fixo e voltar ao topo
    await page.evaluate(() => {
      const hEl = document.querySelector('header');
      if (hEl) hEl.style.visibility = '';
      window.scrollTo(0, 0);
    });
    await page.waitForTimeout(250);

    // Página inteira: header oculto só nesta captura (o fixo seria pintado no meio da costura do fullPage)
    await page.evaluate(() => {
      const hEl = document.querySelector('header');
      if (hEl) hEl.style.visibility = 'hidden';
    });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(250);
    if (w === 390 || w === 1440) {
      await page.screenshot({ path: path.join(OUT_DIR, `full-${w}.png`), fullPage: true });
    }
    await page.evaluate(() => {
      const hEl = document.querySelector('header');
      if (hEl) hEl.style.visibility = '';
    });

    const domAudit = await page.evaluate(() => {
      const overflowX = document.documentElement.scrollWidth - window.innerWidth;
      const imgs = [...document.querySelectorAll('img')]
        .filter((img) => {
          const st = getComputedStyle(img);
          return st.display !== 'none' && st.visibility !== 'hidden';
        })
        .map((img) => ({
          src: img.getAttribute('src'),
          ok: img.complete && img.naturalWidth > 0,
          w: img.naturalWidth,
          h: img.naturalHeight,
        }));
      const brokenImgs = imgs.filter((i) => !i.ok);
      const smallTargets = [...document.querySelectorAll('main button, main a, header button, header a')]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          const st = getComputedStyle(el);
          if (r.width === 0 || r.height === 0 || st.visibility === 'hidden' || st.display === 'none') return false;
          // ignorar links sr-only
          if (el.className && String(el.className).includes('sr-only')) return false;
          return r.height < 42 || r.width < 42;
        })
        .map((el) => ({
          tag: el.tagName,
          text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40),
          w: Math.round(el.getBoundingClientRect().width),
          h: Math.round(el.getBoundingClientRect().height),
        }));
      const bodyText = document.body.innerText;
      return {
        overflowX,
        docHeight: document.body.scrollHeight,
        imgCount: imgs.length,
        brokenImgs,
        smallTargetsCount: smallTargets.length,
        smallTargets: smallTargets.slice(0, 10),
        hasHeadline: bodyText.includes('Entenda seus exames e acompanhe o que mudou.'),
        hasWatchSection: bodyText.includes('Google Health Connect'),
        hasNoAppleHealth: !/apple health/i.test(bodyText),
        hasDynamicPrice: bodyText.includes('R$ 19,90') && bodyText.includes('45 créditos'),
      };
    });

    report.viewports[w] = {
      splashPresent,
      headerVsH1,
      headerClearsH1: headerVsH1 ? headerVsH1.h1Top >= headerVsH1.headerBottom : null,
      ...domAudit,
      pageErrors,
    };
    if (pageErrors.length) report.errors.push({ scope: `viewport-${w}`, pageErrors });
    await context.close();
  }

  // Dark mode sanity captures (390 & 1440)
  for (const w of [390, 1440]) {
    const context = await browser.newContext({
      viewport: { width: w, height: HEIGHTS[w] },
      deviceScaleFactor: w <= 390 ? 2 : 1,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await installApiMocks(page);
    await page.addInitScript(() => {
      try {
        localStorage.setItem('RaStore.theme', JSON.stringify('dark'));
        localStorage.setItem('dx_smart_banner_dismissed_until', String(Date.now() + 86400000));
        sessionStorage.setItem('lead_popup_seen_session', '1');
      } catch {}
    });
    await page.goto(`${BASE}/#/landing`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForSelector('#hero-heading', { timeout: 20000 });
    await settleFonts(page);
    await page.waitForTimeout(450);
    // header oculto só nas capturas isoladas de seção (o fixo seria pintado no meio do elemento)
    await page.evaluate(() => {
      const hEl = document.querySelector('header');
      if (hEl) hEl.style.visibility = 'hidden';
    });
    await page.screenshot({ path: path.join(OUT_DIR, `dark-top-${w}.png`) });
    await page.locator('#relogio').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await page.locator('#relogio').screenshot({ path: path.join(OUT_DIR, `dark-watch-${w}.png`) });
    await page.locator('#planos').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await page.locator('#planos').screenshot({ path: path.join(OUT_DIR, `dark-plans-${w}.png`) });
    await page.evaluate(() => {
      const hEl = document.querySelector('header');
      if (hEl) hEl.style.visibility = '';
    });

    // LeadPopup no modo escuro: contexto NOVO (sem a flag de sessão), rola além de 55% e espera abrir.
    {
      const popupCtx = await browser.newContext({
        viewport: { width: w, height: HEIGHTS[w] },
        deviceScaleFactor: w <= 390 ? 2 : 1,
        reducedMotion: 'reduce',
      });
      const popupPage = await popupCtx.newPage();
      await installApiMocks(popupPage);
      await popupPage.addInitScript(() => {
        try {
          localStorage.setItem('RaStore.theme', JSON.stringify('dark'));
          localStorage.setItem('dx_smart_banner_dismissed_until', String(Date.now() + 86400000));
        } catch {}
      });
      await popupPage.goto(`${BASE}/#/landing`, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await popupPage.waitForSelector('#hero-heading', { timeout: 20000 });
      await settleFonts(popupPage);
      await popupPage.evaluate(() => window.scrollTo(0, (document.body.scrollHeight - window.innerHeight) * 0.62));
      let popupInfo = { open: false };
      try {
        await popupPage
          .locator('[role="dialog"][aria-label="Receber link do Dr. Exame por e-mail"]')
          .waitFor({ state: 'visible', timeout: 8000 });
        popupInfo = await popupPage.evaluate(() => {
          const dlg = document.querySelector('[role="dialog"][aria-label="Receber link do Dr. Exame por e-mail"]');
          const parse = (c) => c.match(/[\d.]+/g).map(Number);
          const bg = parse(getComputedStyle(dlg).backgroundColor);
          const title = dlg.querySelector('p') || dlg.querySelector('*');
          const titleColor = parse(getComputedStyle(title).color);
          const input = dlg.querySelector('input[type="email"]');
          const inputBg = parse(getComputedStyle(input).backgroundColor);
          const inputColor = parse(getComputedStyle(input).color);
          return {
            open: true,
            cardBg: bg,
            titleColor,
            inputBg,
            inputColor,
            cardIsDark: bg[0] < 80 && bg[1] < 80 && bg[2] < 80,
            titleIsLight: titleColor[0] > 200 && titleColor[1] > 200,
            inputIsDark: inputBg[0] < 80 && inputBg[1] < 80,
          };
        });
        await popupPage.screenshot({ path: path.join(OUT_DIR, `dark-lead-popup-${w}.png`) });
      } catch {
        popupInfo = { open: false, reason: 'popup did not open within 8s' };
      }
      report.interactions[`leadPopupDark_${w}`] = popupInfo;
      await popupCtx.close();
    }
    await context.close();
  }

  // 2b. Visitante mobile REAL: User-Agent Android com SmartAppBanner ativo (sem dismiss prévio)
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      reducedMotion: 'reduce',
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
    });
    const page = await context.newPage();
    await installApiMocks(page);
    await page.goto(`${BASE}/#/landing`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForSelector('#hero-heading', { timeout: 20000 });
    await settleFonts(page);
    await page.waitForTimeout(600);
    const banner = await page.evaluate(() => {
      const h = document.querySelector('header')?.getBoundingClientRect();
      const h1 = document.querySelector('h1')?.getBoundingClientRect();
      const btn = [...document.querySelectorAll('header button')].find((b) => b.textContent?.trim() === 'Abrir');
      const r = btn?.getBoundingClientRect();
      return {
        headerBottom: h ? Math.round(h.bottom) : null,
        h1Top: h1 ? Math.round(h1.top) : null,
        openBtn: r ? { w: Math.round(r.width), h: Math.round(r.height) } : null,
        text: document.querySelector('header')?.innerText.replace(/\s+/g, ' ').slice(0, 160),
      };
    });
    banner.headerClearsH1 = banner.headerBottom != null && banner.h1Top != null && banner.h1Top >= banner.headerBottom;
    await page.screenshot({ path: path.join(OUT_DIR, 'mobile-banner-390.png') });
    report.interactions.mobileWithSmartBanner = banner;
    await context.close();
  }

  // 2c. Botão fechar do menu mobile: 44px e rótulo em português (light + dark)
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await installApiMocks(page);
    await page.addInitScript(() => {
      try {
        localStorage.setItem('dx_smart_banner_dismissed_until', String(Date.now() + 86400000));
        sessionStorage.setItem('lead_popup_seen_session', '1');
      } catch {}
    });
    await page.goto(`${BASE}/#/landing`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForSelector('#hero-heading', { timeout: 20000 });
    await settleFonts(page);
    await page.getByRole('button', { name: 'Abrir menu de navegação' }).click();
    await page.waitForTimeout(300);
    const closeBtn = await page.evaluate(() => {
      const b = document.querySelector('[data-slot="sheet-close"]');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      const st = getComputedStyle(b);
      return { w: Math.round(r.width), h: Math.round(r.height), label: b.textContent?.trim(), bg: st.backgroundColor };
    });
    report.interactions.mobileMenuCloseButton = closeBtn;
    await context.close();
  }

  // 2d. Contraste WCAG dos CTAs primários (texto branco sobre as duas pontas do gradiente teal profundo)
  {
    const lum = (hex) => {
      const c = hex.match(/[\da-f]{2}/gi).map((v) => parseInt(v, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a, b) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
    };
    report.interactions.primaryCtaContrast = {
      whiteOnGradientStart_147d77: ratio('#ffffff', '#147d77'),
      whiteOnGradientEnd_0f5f5a: ratio('#ffffff', '#0f5f5a'),
      whiteOnOld_20b2aa: ratio('#ffffff', '#20b2aa'),
      whiteOnOld_178f89: ratio('#ffffff', '#178f89'),
      passesAA: ratio('#ffffff', '#147d77') >= 4.5 && ratio('#ffffff', '#0f5f5a') >= 4.5,
    };
  }

  // 2. Testes funcionais de interação (Desktop 1440 + Mobile 390)
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await installApiMocks(page);
    await page.addInitScript(() => {
      try {
        localStorage.setItem('RaStore.theme', JSON.stringify('light'));
        sessionStorage.setItem('lead_popup_seen_session', '1');
      } catch {}
    });

    // Testar captura de UTM + abas do Hero + troca de marcador no Painel + Decifre + links
    await page.goto(`${BASE}/?utm_source=qa_redesign&utm_campaign=lancamento#/landing`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForSelector('#hero-heading', { timeout: 20000 });
    await settleFonts(page);

    const utmStored = await page.evaluate(() => localStorage.getItem('signup_source'));
    report.interactions.utmPreserved = utmStored;

    // Abas da demonstração no Hero
    const tabResumo = page.getByRole('tab', { name: /Resumo/i });
    await tabResumo.click();
    await page.waitForTimeout(200);
    const resumoVisible = await page.getByText('Explicação em português simples').isVisible();
    await page.screenshot({ path: path.join(OUT_DIR, 'demo-tab-resumo-1440.png') });

    const tabEvolucao = page.getByRole('tab', { name: /Evolução/i });
    await tabEvolucao.click();
    await page.waitForTimeout(250);
    const evolucaoVisible = await page.getByText(/Último exame: 14\/10\/2026/).isVisible();
    await page.screenshot({ path: path.join(OUT_DIR, 'demo-tab-evolucao-1440.png') });

    // Trocar marcador na aba Evolução
    await page.locator('[aria-label="Escolher marcador na evolução"] button', { hasText: 'Glicemia' }).click();
    await page.waitForTimeout(150);
    const glicemiaSelected = await page.getByText(/Glicemia de jejum: 92 mg\/dL/).isVisible();

    report.interactions.heroTabs = { resumoVisible, evolucaoVisible, glicemiaSelected };

    // Seção de Canetas: alternar entre Caneta (cliques) e Seringa (UI)
    await page.locator('#canetas').waitFor({ state: 'visible', timeout: 8000 });
    await page.locator('#canetas').scrollIntoViewIfNeeded();
    await page.locator('#canetas').getByRole('tab', { name: /Seringa/i }).click();
    await page.waitForTimeout(200);
    const syringeVisible = await page.locator('#canetas').getByText(/25 UI/).isVisible();
    await page.screenshot({ path: path.join(OUT_DIR, 'canetas-seringa-1440.png') });
    report.interactions.glp1Showcase = { syringeVisible };

    // Painel: clicar em Colesterol HDL na tabela e verificar atualização do gráfico + pílula ativa sincronizada
    await page.locator('#painel').scrollIntoViewIfNeeded();
    await page.locator('#painel table tbody tr', { hasText: 'Colesterol HDL' }).click();
    await page.waitForTimeout(250);
    const panelUpdated = await page.locator('#painel h3', { hasText: 'Colesterol HDL' }).isVisible();
    const pressedPillsAfterHdlClick = await page.locator('#painel [aria-label="Selecionar biomarcador no gráfico"] button[aria-pressed="true"]').count();
    report.interactions.panelTableUpdatesChart = { panelUpdated, pressedPillsAfterHdlClick };

    // FAQ tabs (Paciente / Médico / Privacidade e LGPD)
    await page.locator('#duvidas').scrollIntoViewIfNeeded();
    await page.getByRole('tab', { name: 'Sou médico' }).click();
    await page.waitForTimeout(150);
    const faqMedicoOk = await page.getByText('Sou médico. Como começo a usar o portal?').isVisible();
    await page.getByRole('tab', { name: 'Privacidade e LGPD' }).click();
    await page.waitForTimeout(150);
    const privacyHref = await page.locator('#duvidas a', { hasText: /Política de Privacidade/i }).getAttribute('href');
    report.interactions.faqTabs = { faqMedicoOk, privacyHref };

    // Play Store href
    const playHref = await page.locator('a[href*="play.google.com"]').first().getAttribute('href');
    report.interactions.playStoreHref = playHref;

    // Botão Decifre sem cadastro
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByRole('button', { name: /Testar PDF sem cadastro/i }).click();
    await page.waitForTimeout(300);
    const decifreVisible = await page.locator('#demo').getByText(/Cole o texto|Enviar PDF|PDF/i).first().isVisible();
    report.interactions.decifreOpens = decifreVisible;

    // CTA principal → /registrar
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByRole('button', { name: /Enviar meu primeiro exame grátis/i }).first().click();
    await page.waitForTimeout(300);
    report.interactions.primaryCtaRoute = page.url();

    // Voltar e testar Login → /entrar
    await page.goto(`${BASE}/#/landing`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForSelector('#hero-heading', { timeout: 20000 });
    await settleFonts(page);
    await page.locator('header').getByRole('button', { name: 'Entrar' }).click();
    await page.waitForTimeout(300);
    report.interactions.loginRoute = page.url();

    // Voltar e testar Para médicos → /para-medicos
    await page.goto(`${BASE}/#/landing`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForSelector('#hero-heading', { timeout: 20000 });
    await settleFonts(page);
    await page.locator('#para-quem').getByRole('button', { name: /Conhecer o Portal do Médico/i }).click();
    await page.waitForTimeout(400);
    report.interactions.doctorRoute = page.url();

    // Voltar e testar Entrar com CRM → /entrar/medico
    await page.goto(`${BASE}/#/landing`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForSelector('#hero-heading', { timeout: 20000 });
    await settleFonts(page);
    await page.locator('#para-quem').getByRole('button', { name: /Entrar com CRM/i }).click();
    await page.waitForTimeout(300);
    report.interactions.doctorLoginRoute = page.url();

    await context.close();
  }

  // 3. Menu mobile (390px)
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await installApiMocks(page);
    await page.addInitScript(() => {
      try {
        localStorage.setItem('RaStore.theme', JSON.stringify('light'));
        localStorage.setItem('dx_smart_banner_dismissed_until', String(Date.now() + 86400000));
        sessionStorage.setItem('lead_popup_seen_session', '1');
      } catch {}
    });
    await page.goto(`${BASE}/#/landing`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForSelector('#hero-heading', { timeout: 20000 });
    await settleFonts(page);
    await page.getByRole('button', { name: 'Abrir menu de navegação' }).click();
    await page.waitForSelector('nav[aria-label="Menu mobile"]', { state: 'visible', timeout: 5000 });
    const menuVisible = true;
    await page.screenshot({ path: path.join(OUT_DIR, 'mobile-menu-390.png') });

    // Escape fecha o menu (aguarda a transição de saída terminar)
    await page.keyboard.press('Escape');
    let closedByEscape = true;
    try {
      await page.getByRole('navigation', { name: 'Menu mobile' }).waitFor({ state: 'hidden', timeout: 5000 });
    } catch {
      closedByEscape = false;
    }
    const triggerExpandedAfterEsc = await page
      .getByRole('button', { name: 'Abrir menu de navegação' })
      .getAttribute('aria-expanded');

    // Botão "Fechar" também fecha
    let closedByButton = null;
    if (closedByEscape) {
      await page.getByRole('button', { name: 'Abrir menu de navegação' }).click();
      await page.waitForSelector('[data-slot="sheet-close"]', { state: 'visible', timeout: 5000 });
      await page.locator('[data-slot="sheet-close"]').click();
      try {
        await page.getByRole('navigation', { name: 'Menu mobile' }).waitFor({ state: 'hidden', timeout: 5000 });
        closedByButton = true;
      } catch {
        closedByButton = false;
      }
    }
    report.interactions.mobileMenu = { menuVisible, closedByEscape, triggerExpandedAfterEsc, closedByButton };
    await context.close();
  }

  // 4. Acessos diretos às páginas públicas
  const publicRoutes = [
    '/#/landing',
    '/#/landing?sports=1',
    '/#/como-funciona',
    '/#/saude-esportiva',
    '/#/calculadora-mounjaro',
    '/#/simulador-hormonal',
    '/#/features',
    '/#/faq',
    '/#/como-validamos',
    '/#/para-medicos',
    '/#/termos',
  ];
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await installApiMocks(page);
    for (const r of publicRoutes) {
      const errs = [];
      const onErr = (e) => errs.push(e.message);
      page.on('pageerror', onErr);
      await page.goto(`${BASE}${r}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForFunction(() => document.body.innerText.trim().length > 80, { timeout: 12000 }).catch(() => {});
      await page.waitForTimeout(250);
      const textLen = await page.evaluate(() => document.body.innerText.trim().length);
      const heading = await page.evaluate(() => document.querySelector('h1, h2')?.textContent?.trim().slice(0, 70) || '');
      report.publicRoutes[r] = { ok: textLen > 80 && errs.length === 0, textLen, heading, errs };
      page.off('pageerror', onErr);
    }
    await context.close();
  }
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
