/**
 * QA da evolução (03/12/26) — o que o painel de usuários simulados cobrou, conferido de novo.
 *
 * Roda no navegador real, em 4 perfis de celular (320/360/390/430 px, fonte 125% a 140%, claro e
 * escuro) e mede por DOM (não por imagem):
 *  layout    — rolagem lateral, texto cortado, alvo de toque < 36/44 px, cartão branco no escuro, barra inferior
 *   menu      — busca do app, favoritos, "Falar com o suporte", item ≥ 44 px
 *   atalhos   — "+ Registrar peso" em /medicoes; "Tomei agora" em /medicamentos
 *   exame     — "Compartilhar com médico" na tela do exame
 *   busca     — /exams?q=… já preenche a busca; voltar do exame mantém o filtro
 *   dependente— trocar de paciente no avatar não sai da tela compatível
 *   canetas   — pílula de receptores nos 3 cartões, ⓘ com explicação e fileira de doses sem corte
 *   telas     — Preparar consulta, Mostrar na consulta, Treinos, Marcos (layout)
 *   historia  — seletor Semana · Mês · Ano no modo história do Panorama
 *   consulta  — link + PIN abrem a ficha pública; revogado, o link morre
 *
 * Só roda contra o ambiente LOCAL (127.0.0.1). Dev: web 5173 · API 4001 a partir desta árvore.
 * Uso (de dentro de packages/web): node e2e/qa-evolucao.mjs
 *   QA_ONLY=layout,menu,atalhos,exame,busca,dependente,canetas,telas,historia,consulta
 */
import { chromium } from '@playwright/test';
import fs from 'node:fs';

const WEB = process.env.QA_WEB ?? 'http://127.0.0.1:5173';
const API = process.env.QA_API ?? 'http://127.0.0.1:4001/api';
if (!/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(API)) { console.error('recusa: só roda contra 127.0.0.1'); process.exit(2); }
const OUT = 'e2e/screenshots/qa-evolucao';
fs.mkdirSync(OUT, { recursive: true });

const login = async (username, password) => {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  if (!r.ok) throw new Error(`login falhou (${r.status})`);
  return r.json();
};
const auth = await login('edmilson@exemplo.com', 'troque123');
const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}` };
const pid = auth.patientId;

// Um exame já lido da conta e um dependente (se houver).
const exames = await (await fetch(`${API}/exams?patientId=${pid}&_start=0&_end=50`, { headers: H })).json();
const exame = (Array.isArray(exames) ? exames : []).find((e) => e.status === 'EXTRACTED') ?? null;
const pacientes = await (await fetch(`${API}/patients`, { headers: H })).json();
const dependente = (Array.isArray(pacientes) ? pacientes : []).find((p) => p.id !== pid) ?? null;

const PERFIS = [
  { id: 'p320', w: 320, h: 640, scale: 1.25, dark: true },
  { id: 'p360', w: 360, h: 740, scale: 1.4, dark: false },
  { id: 'p390', w: 390, h: 844, scale: 1, dark: false },
  { id: 'p430', w: 430, h: 932, scale: 1.15, dark: true },
];
// Onde cada bloco roda (os de fluxo rodam em 390 claro para não repetir 4× o mesmo clique).
const TODOS = PERFIS.map((p) => p.id);
const SO390 = ['p390'];

const browser = await chromium.launch();
let fails = 0;
let oks = 0;
const check = (nome, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FALHA'} ${nome}${extra ? ' · ' + extra : ''}`);
  if (ok) oks++; else fails++;
};
const ONLY = (process.env.QA_ONLY ?? '').split(',').filter(Boolean);
const passa = async (nome, fn, pageRef = {}) => {
  if (ONLY.length && !ONLY.some((o) => nome.includes(o))) return;
  try { await fn(); } catch (e) {
    const p = pageRef.page;
    if (p) {
      await p.screenshot({ path: `${OUT}/falha-${nome.replace(/\W+/g, '-')}.png`, fullPage: false }).catch(() => {});
      console.log(`     (na hora da falha: rota ${await p.evaluate(() => location.hash).catch(() => '?')})`);
    }
    check(`${nome}: passo concluído`, false, String(e?.message ?? e).split('\n')[0].slice(0, 170));
  }
};

// "Novidades do Dr. Exame" (1× por conteúdo): o id vigente vem do servidor. Nos testes de layout ele
// fica marcado como já visto para não cobrir a tela; a seção "novidades" abre de propósito.
const whatsNewId = await fetch(`${API}/whats-new`).then((r) => r.json()).then((d) => String(d?.id ?? '')).catch(() => '');

const abrir = async (route, p, { whatsNew = false } = {}) => {
  const ctx = await browser.newContext({ viewport: { width: p.w, height: p.h }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await ctx.addInitScript(({ x, isDark, scale, mainPid, seenId, showWhatsNew }) => {
    localStorage.setItem('token', x.token); localStorage.setItem('user', JSON.stringify(x.user));
    localStorage.setItem('patientId', mainPid); localStorage.setItem('selPatientId', mainPid);
    localStorage.setItem('onboarded', '1'); localStorage.setItem('lead_popup_dismissed_at', String(Date.now()));
    if (seenId && !showWhatsNew) localStorage.setItem('whatsnew_seen_id', seenId);
    // Tema = useStore('theme') do react-admin (valor JSON).
    if (isDark) localStorage.setItem('RaStore.theme', JSON.stringify('dark'));
    else localStorage.removeItem('RaStore.theme');
    // Fonte do sistema maior: quase todo texto do app é em rem → basta crescer a raiz.
    if (scale !== 1) {
      const aplicar = () => { document.documentElement.style.fontSize = `${Math.round(16 * scale)}px`; };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', aplicar, { once: true });
      else aplicar();
    }
  }, { x: auth, isDark: p.dark, scale: p.scale, mainPid: pid, seenId: whatsNewId, showWhatsNew: whatsNew });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  await page.goto(`${WEB}/#${route}`, { waitUntil: 'commit', timeout: 90_000 });
  return { ctx, page, errs };
};
const hash = (page) => page.evaluate(() => location.hash.split('?')[0].split('#').pop() || '/');
/** Espera a tela de verdade (não o esqueleto "Carregando a tela…") e o texto pedido aparecer. */
const esperarConteudo = async (page, re, timeout = 90_000) => {
  await page.waitForFunction((src) => {
    const t = document.querySelector('main, [class*="RaLayout-content"]')?.innerText || '';
    return t.length > 60 && !t.includes('Carregando a tela') && new RegExp(src, 'i').test(t);
  }, re.source, { timeout }).catch(() => {});
  await page.waitForTimeout(600);
};
const semErros = (nome, errs) => {
  const reais = errs.filter((e) => !e.includes('Failed to fetch dynamically imported module'));
  check(`${nome}: sem erro de página`, reais.length === 0, reais[0] ?? '');
};
/** Fecha o que abre sozinho (popup de aviso, toast do sino, Novidades) para medir a tela de verdade. */
const fecharPopups = async (page) => {
  await page.getByRole('button', { name: /^(Depois|Ver depois|Agora não|Legal!)$/ }).first().click({ timeout: 800 }).catch(() => {});
  const x = page.locator('.MuiSnackbar-root [role="alert"] button').first();
  if (await x.isVisible().catch(() => false)) await x.click().catch(() => {});
  await page.waitForTimeout(500);
};

/** Medição de layout por DOM. Retorna os números crus; quem chama decide o que é falha. */
const medir = (page, dark) => page.evaluate((isDark) => {
  const vw = document.documentElement.clientWidth;
  const overflowX = Math.max(0, document.documentElement.scrollWidth - vw);
  const vis = (el) => { const s = getComputedStyle(el); return s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0'; };
  // Só para leitores de tela (position absolute de 1px, clip rect): não é texto cortado na tela.
  const soLeitorDeTela = (el, st, rc) => rc.width <= 2 || rc.height <= 2 || (st.clip !== 'auto' && st.clip !== '') || st.clipPath !== 'none';
  // Dentro de uma fileira que rola na horizontal (abas, chips): o que passa da borda está em outra "página" do scroll.
  const emFileiraQueRola = (el, st) => {
    if (/(auto|scroll)/.test(st.overflowX)) return true;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowX)) return true;
    return false;
  };

  // Texto cortado: o conteúdo é maior que a caixa com overflow escondido/reticência, ou passa da borda da tela.
  const clipped = [];
  for (const el of document.querySelectorAll('h1,h2,h3,h4,p,span,button,a,label')) {
    if (!vis(el)) continue;
    const rc = el.getBoundingClientRect();
    if (rc.width < 10 || rc.height < 8 || rc.bottom < 0 || rc.left > vw + 5) continue;
    const txt = (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ');
    if (!txt || txt.length < 3) continue;
    const st = getComputedStyle(el);
    if (soLeitorDeTela(el, st, rc)) continue;
    const rola = emFileiraQueRola(el, st);
    const corta = !rola && (st.overflowX === 'hidden' || st.overflow === 'hidden') && el.scrollWidth > el.clientWidth + 3;
    const estoura = !rola && rc.right > vw + 4;
    if (corta || estoura) clipped.push({ text: txt.slice(0, 44), w: Math.round(rc.width), sw: el.scrollWidth, estoura });
  }

  // Alvos de toque por rótulo: < 36 px é o que erra o dedo; 36–43 é apertado.
  // A área vale a do botão INTEIRO, incluindo o ::before/::after absoluto que só estende o toque
  // (padrão do app para ícone de 24px com 44px de área: "after:-inset-2.5").
  const hitBox = (el) => {
    const rc = el.getBoundingClientRect();
    // top/left/right/bottom negativos estendem a área para fora da caixa (after:-inset-2.5 = 10px por lado).
    const l0 = rc.left, t0 = rc.top, r0 = rc.right, b0 = rc.bottom;
    let l = l0, t = t0, r = r0, b = b0;
    for (const pseudo of ['::before', '::after']) {
      const s = getComputedStyle(el, pseudo);
      if (!s.content || s.content === 'none' || s.position !== 'absolute') continue;
      const px = (v) => (v.endsWith('px') ? parseFloat(v) : 0);
      l = Math.min(l, l0 + px(s.left)); t = Math.min(t, t0 + px(s.top));
      r = Math.max(r, r0 - px(s.right)); b = Math.max(b, b0 - px(s.bottom));
    }
    return { w: r - l, h: b - t };
  };
  const small = [];
  let apertados = 0;
  for (const el of document.querySelectorAll('button,a[href],[role="button"],[role="tab"],[role="switch"],[role="checkbox"]')) {
    if (!vis(el) || el.disabled) continue;
    const rc = el.getBoundingClientRect();
    if (rc.width === 0 || rc.height === 0) continue;
    const hb = hitBox(el);
    const lado = Math.round(Math.min(hb.w, hb.h));
    const lbl = (el.getAttribute('aria-label') || el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 34);
    if (lado < 36) small.push(`${lbl || el.tagName}(${Math.round(rc.width)}×${Math.round(rc.height)})`);
    else if (lado < 44) apertados++;
  }

  // Cabeçalho: algum botão sai da tela?
  let headerOverflow = false;
  const header = document.querySelector('header,[class*="MuiAppBar-root"]');
  if (header) {
    for (const b of header.querySelectorAll('button')) {
      if (!vis(b)) continue;
      const r = b.getBoundingClientRect();
      if (r.width > 0 && (r.right > vw + 2 || r.left < -2)) headerOverflow = true;
    }
  }

  // Modo escuro: bloco grande pintado de branco puro.
  const whiteCards = new Set();
  if (isDark) {
    for (const el of document.querySelectorAll('div,section,article')) {
      const rc = el.getBoundingClientRect();
      if (rc.width < 120 || rc.height < 40) continue;
      if (getComputedStyle(el).backgroundColor === 'rgb(255, 255, 255)') whiteCards.add((el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40));
    }
  }

  // Barra inferior: visível? Algum item aceso? Qual?
  const nav = document.querySelector('nav[aria-label*="aviga"], nav[class*="Bottom"], nav');
  let navInfo = null;
  if (nav) {
    const ativos = [...nav.querySelectorAll('[aria-current="page"],[aria-current="true"],[data-active="true"],.active')]
      .map((e) => (e.innerText || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ')).filter(Boolean);
    navInfo = { visivel: getComputedStyle(nav).display !== 'none', ativos };
  }
  return { overflowX, clipped, small, apertados, headerOverflow, whiteCards: [...whiteCards].slice(0, 3), navInfo, bg: getComputedStyle(document.body).backgroundColor };
}, dark);

const rotaDe = (page) => page.evaluate(() => location.hash.split('?')[0].split('#').pop() || '/');

// ── LAYOUT: Home + telas novas em 4 perfis ──────────────────────────────────────────────────
const TELAS_LAYOUT = ['/', '/medicoes', '/medicamentos', '/notificacoes', '/canetas-doses', '/relatorio', '/exams'];
await passa('layout', async () => {
  for (const p of PERFIS) {
    for (const rota of TELAS_LAYOUT) {
      const ref = {};
      const { ctx, page, errs } = await abrir(rota, p);
      ref.page = page;
      try {
        await page.waitForFunction(() => !!document.querySelector('main, [class*="RaLayout-content"]'), null, { timeout: 60_000 }).catch(() => {});
        await page.waitForTimeout(2200);
        await fecharPopups(page);
        const m = await medir(page, p.dark);
        const tag = `${p.id} ${rota}`;
        check(`${tag}: sem rolagem lateral`, m.overflowX <= 2, m.overflowX ? `${m.overflowX}px` : '');
        check(`${tag}: sem texto cortado`, m.clipped.length === 0, m.clipped.slice(0, 3).map((c) => `${c.text}(${c.w}/${c.sw})`).join(' | '));
        check(`${tag}: sem alvo < 36 px`, m.small.length === 0, m.small.slice(0, 4).join(' | '));
        check(`${tag}: cabeçalho dentro da tela`, !m.headerOverflow);
        if (p.dark) check(`${tag}: sem bloco branco no modo escuro`, m.whiteCards.length === 0, m.whiteCards.join(' | '));
        if (rota === '/') {
          // A barra inferior precisa estar visível e com "Início" aceso; fora do Início/Exames, "Mais" aceso.
          check(`${tag}: barra inferior com item aceso`, !!m.navInfo?.visivel && (m.navInfo.ativos.length > 0), m.navInfo?.ativos.join(',') ?? 'sem nav');
          await page.screenshot({ path: `${OUT}/${p.id}-home.png`, fullPage: false });
        }
        semErros(tag, errs);
      } finally { await ctx.close(); }
    }
  }
}, {});

// ── MENU: busca, favoritos, suporte, barra inferior acesa em tela secundária ─────────────────
await passa('menu', async () => {
  for (const p of PERFIS) {
    const ref = {};
    const { ctx, page } = await abrir('/diario', p); // tela "secundária": antes a barra ficava toda apagada
    ref.page = page;
    try {
      await esperarConteudo(page, /diário|humor|registro|como você/i);
      await fecharPopups(page);
      // Botão "Mais" da barra inferior (a cápsula flutuante do celular).
      const mais = page.getByRole('button', { name: /^Mais$/ }).locator('visible=true').first();
      await mais.waitFor({ timeout: 30_000 });
      const aceso = await mais.evaluate((b) => b.getAttribute('aria-current') === 'page' || !!b.closest('nav')?.querySelector('[aria-current="page"],[aria-current="true"],[data-active="true"],.active'));
      check(`${p.id}: em /diario a barra inferior tem item aceso`, aceso);
      await page.screenshot({ path: `${OUT}/${p.id}-diario.png`, fullPage: false });
      await mais.click({ timeout: 8000 });
      await page.waitForTimeout(900);
      // Busca do app: o campo do topo da gaveta é um botão com cara de campo (abre a folha de busca).
      const busca = page.getByRole('button', { name: /Buscar no app/i }).locator('visible=true').first();
      check(`${p.id}: menu tem o campo "Buscar no app"`, await busca.isVisible().catch(() => false));
      const suporte = page.getByRole('link', { name: /Falar com o suporte/i }).first().or(page.getByText(/Falar com o suporte/i).first());
      check(`${p.id}: menu tem "Falar com o suporte"`, await suporte.isVisible().catch(() => false));
      const m = await medir(page, p.dark);
      check(`${p.id}: menu sem alvo < 36 px`, m.small.length === 0, m.small.slice(0, 5).join(' | '));
      check(`${p.id}: menu sem texto cortado`, m.clipped.length === 0, m.clipped.slice(0, 3).map((c) => c.text).join(' | '));
      if (p.id === 'p360' || p.id === 'p430') await page.screenshot({ path: `${OUT}/${p.id}-menu.png`, fullPage: false });
      // Busca: digita "peso" e abre "Peso e medições" (o nome do hub/aba pode variar: aceita "peso").
      if (await busca.isVisible().catch(() => false)) {
        await busca.click();
        await page.waitForTimeout(500);
        const campo = page.locator('input[type="search"], input[placeholder*="uscar"]').last();
        await campo.fill('peso');
        await page.waitForTimeout(600);
        const res = page.getByRole('button').filter({ hasText: /peso/i }).first();
        const achou = await res.isVisible().catch(() => false);
        check(`${p.id}: busca acha a tela de peso`, achou);
        if (achou) {
          await res.click();
          await page.waitForTimeout(2500);
          check(`${p.id}: resultado da busca abre /medicoes`, (await rotaDe(page)) === '/medicoes', `foi para ${await rotaDe(page)}`);
        }
      }
    } finally { await ctx.close(); }
  }
}, {});

// ── ATALHOS: peso em 2 toques; "Tomei agora" nos remédios ─────────────────────────────────────
await passa('atalhos', async () => {
  const p = PERFIS[2];
  const ref = {};
  // O botão "+ Registrar peso" vive no cartão de quem JÁ tem peso: a conta dev não tem → registra uma
  // medição só para o teste e apaga no fim (a tela sem peso tem o atalho "Peso + Adicionar").
  let pesoQA = null;
  const { ctx, page, errs } = await abrir('/medicoes', p);
  ref.page = page;
  try {
    await esperarConteudo(page, /peso|press[iã]o|mediç/i);
    let peso = page.getByRole('button', { name: /Registrar peso/i }).first();
    if (!(await peso.isVisible().catch(() => false))) {
      const criado = await fetch(`${API}/measurements`, { method: 'POST', headers: H, body: JSON.stringify({ patientId: pid, type: 'WEIGHT', value: 80.5, unit: 'kg', measuredAt: new Date().toISOString() }) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      pesoQA = criado?.id ?? null;
      await page.reload({ waitUntil: 'commit' });
      await esperarConteudo(page, /peso|press[iã]o|mediç/i);
      peso = page.getByRole('button', { name: /Registrar peso/i }).first();
    }
    check('medicoes: tem o botão "+ Registrar peso"', await peso.isVisible().catch(() => false));
    if (await peso.isVisible().catch(() => false)) {
      const alt = await peso.evaluate((b) => Math.round(b.getBoundingClientRect().height));
      check('medicoes: "+ Registrar peso" tem ≥ 44 px de altura', alt >= 44, `${alt}px`);
      await peso.click();
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${OUT}/${p.id}-registrar-peso.png`, fullPage: false });
    }
    // Peso: variação sem julgamento (não pode ser o amarelo de alerta só porque subiu).
    const textoPeso = await page.evaluate(() => (document.querySelector('main, [class*="RaLayout-content"]')?.innerText || '').slice(0, 6000));
    check('medicoes: não chama subida de peso de "alerta"', !/subiu[^.\n]{0,40}(alerta|atenção)/i.test(textoPeso));
    semErros('medicoes', errs);
  } finally {
    if (pesoQA) await fetch(`${API}/measurements/${pesoQA}`, { method: 'DELETE', headers: H }).catch(() => {});
    await ctx.close();
  }

  const r2 = await abrir('/medicamentos', p);
  ref.page = r2.page;
  try {
    await fecharPopups(r2.page);
    const tome = r2.page.getByRole('button', { name: /Tomei (agora|hoje)/i }).first();
    await tome.waitFor({ timeout: 60_000 }).catch(() => {});
    const tem = await tome.isVisible().catch(() => false);
    if (!tem) check('remédios: tem o botão "Tomei agora" (a conta dev precisa ter um remédio ativo)', false);
    else {
      const alt = await tome.evaluate((b) => Math.round(b.getBoundingClientRect().height));
      check('remédios: "Tomei agora" tem ≥ 44 px de altura', alt >= 44, `${alt}px`);
      await tome.click();
      await r2.page.waitForTimeout(1500);
      check('remédios: depois de marcar aparece "Tomado hoje"', (await r2.page.getByText(/Tomado hoje/i).count()) > 0);
      const desfazer = r2.page.getByRole('button', { name: /Desfazer/i }).first();
      if (await desfazer.isVisible().catch(() => false)) { await desfazer.click(); await r2.page.waitForTimeout(1200); }
      await r2.page.screenshot({ path: `${OUT}/${p.id}-remedios.png`, fullPage: false });
    }
    semErros('remédios', r2.errs);
  } finally { await r2.ctx.close(); }
}, {});

// ── EXAME: "Compartilhar com médico" na tela do exame ─────────────────────────────────────────
await passa('exame', async () => {
  if (!exame) { check('exame: a conta dev tem exame extraído', false); return; }
  for (const p of [PERFIS[2], PERFIS[0]]) {
    const ref = {};
    const { ctx, page, errs } = await abrir(`/exams/${exame.id}/show`, p);
    ref.page = page;
    try {
      await page.waitForFunction(() => !!document.querySelector('main, [class*="RaLayout-content"]'), null, { timeout: 60_000 }).catch(() => {});
      await page.waitForTimeout(3200);
      await fecharPopups(page);
      const comp = page.getByRole('button', { name: /Compartilhar com (meu )?m[eé]dico/i }).first();
      check(`${p.id} exame: tem a ação "Compartilhar com médico"`, await comp.isVisible().catch(() => false));
      if (await comp.isVisible().catch(() => false)) {
        const alt = await comp.evaluate((b) => Math.round(Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)));
        check(`${p.id} exame: ação "Compartilhar com médico" ≥ 44 px`, alt >= 44, `${alt}px`);
        await comp.scrollIntoViewIfNeeded();
        await comp.click();
        await page.waitForTimeout(1800);
        const dlg = page.getByRole('dialog').last();
        check(`${p.id} exame: abre a lista de médicos`, await dlg.isVisible().catch(() => false));
        if (await dlg.isVisible().catch(() => false)) {
          const m = await medir(page, p.dark);
          check(`${p.id} exame: lista de médicos sem alvo < 36 px`, m.small.length === 0, m.small.slice(0, 5).join(' | '));
          await page.screenshot({ path: `${OUT}/${p.id}-compartilhar-medico.png`, fullPage: false });
        }
      }
      semErros(`${p.id} exame`, errs);
    } finally { await ctx.close(); }
  }
}, {});

// ── BUSCA: /exams?q= preenche; voltar do exame mantém ─────────────────────────────────────────
await passa('busca', async () => {
  const p = PERFIS[2];
  const ref = {};
  const { ctx, page } = await abrir('/exams?q=glicose', p);
  ref.page = page;
  try {
    await esperarConteudo(page, /buscar|exame/i);
    await fecharPopups(page);
    const campo = page.locator('input[placeholder*="uscar"]').first();
    const valor = await campo.inputValue().catch(() => '');
    check('busca: /exams?q=glicose já preenche o campo', valor.toLowerCase().includes('glicose'), `valor="${valor}"`);
    // A busca por DENTRO do laudo (nome do marcador): conta quantos cartões de exame sobraram na lista.
    const antes = await page.locator('main p').filter({ hasText: /laborat[oó]rio|hemograma|exame|laudo/i }).count().catch(() => -1);
    await campo.fill('');
    await page.waitForTimeout(1500);
    const todos = await page.locator('main p').filter({ hasText: /laborat[oó]rio|hemograma|exame|laudo/i }).count().catch(() => -1);
    check('busca: "glicose" filtra a lista pelos marcadores (menos exames que sem busca)', antes >= 0 && todos > antes, `com busca=${antes} · sem busca=${todos}`);
    await campo.fill('glicose');
    await page.waitForTimeout(1500);
    // O resultado é o CARTÃO de um exame (linha clicável), não o chip de categoria com o mesmo nome.
    if (!exame) { check('busca: a conta dev tem exame extraído', false); return; }
    const pedaco = String(exame.title || '').trim().slice(0, 14);
    const primeiro = page.locator('main p').filter({ hasText: pedaco }).first();
    const achou = await primeiro.count();
    check('busca: o resultado leva à tela de um exame', achou > 0, pedaco);
    if (achou) {
      await primeiro.click();
      await page.waitForTimeout(3500);
      const foi = await rotaDe(page);
      if (/^\/exams\/[^/]+\/show$/.test(foi)) {
        await page.goBack();
        await esperarConteudo(page, /buscar|exame/i);
        const depois = await page.locator('input[placeholder*="uscar"]').first().inputValue().catch(() => '');
        check('busca: voltar do exame mantém a busca', depois.toLowerCase().includes('glicose'), `valor="${depois}"`);
      } else check('busca: abrir um resultado leva à tela do exame', false, `foi para ${foi}`);
    }
  } finally { await ctx.close(); }
}, {});

// ── DEPENDENTE: trocar no avatar não sai da tela compatível ──────────────────────────────────
await passa('dependente', async () => {
  if (!dependente) { check('dependente: a conta dev tem um dependente', false); return; }
  const p = PERFIS[2];
  const ref = {};
  const { ctx, page } = await abrir('/vacinas', p);
  ref.page = page;
  try {
    await esperarConteudo(page, /vacina|dose|aplicad/i);
    await fecharPopups(page);
    // Gatilho do trocador de paciente no topo: o botão com a conta ("Conta de …").
    const avatar = page.getByRole('button', { name: /^Conta de / }).locator('visible=true').first();
    await avatar.click({ timeout: 8000 });
    await page.waitForTimeout(800);
    const primeiroNome = String(dependente.fullName || 'dependente').split(' ')[0];
    const alvo = page.getByRole('menuitem', { name: new RegExp(primeiroNome, 'i') }).locator('visible=true').first();
    check('dependente: o menu do avatar lista o dependente', (await alvo.count()) > 0, primeiroNome);
    await alvo.click({ timeout: 8000 });
    await page.waitForTimeout(2500);
    const rota = await rotaDe(page);
    check('dependente: trocar de paciente em /vacinas continua em /vacinas', rota === '/vacinas', `foi para ${rota}`);
    const sel = await page.evaluate(() => localStorage.getItem('selPatientId'));
    check('dependente: o paciente selecionado mudou', sel === dependente.id, `sel=${sel}`);
    await page.screenshot({ path: `${OUT}/${p.id}-vacinas-dependente.png`, fullPage: false });
  } finally { await ctx.close(); }
}, {});

// ── CANETAS: receptores nos 3 cartões, ⓘ com explicação e fileira de doses sem corte (pedido do dono) ──
await passa('canetas', async () => {
  for (const p of PERFIS) {
    const ref = {};
    const { ctx, page, errs } = await abrir('/canetas-doses', p);
    ref.page = page;
    try {
      await page.getByText('Qual medicamento?').first().waitFor({ timeout: 90_000 });
      await page.waitForTimeout(800);
      await fecharPopups(page);
      const html = await page.evaluate(() => document.querySelector('main, [class*="RaLayout-content"]')?.innerHTML || '');
      for (const b of ['GLP-1 + GIP', 'GLP-1 · GIP · GCG']) check(`${p.id} canetas: cartão com "${b}"`, html.includes(b));
      check(`${p.id} canetas: pílula só de GLP-1 no Ozempic`, />GLP-1</.test(html.replace(/GLP-1 · GIP · GCG/g, '').replace(/GLP-1 \+ GIP/g, '')));
      // Os 3 cartões lado a lado ficam com a mesma altura e a pílula não vaza para fora do cartão.
      const cards = page.locator('button[aria-pressed]').filter({ hasText: /Mounjaro|Ozempic|Retatrutida/ });
      const alturas = await cards.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
      check(`${p.id} canetas: os 3 cartões têm a mesma altura`, alturas.length === 3 && Math.max(...alturas) - Math.min(...alturas) <= 1, alturas.join('/'));
      const vaza = await cards.evaluateAll((els) => els.some((card) => {
        const c = card.getBoundingClientRect();
        return [...card.querySelectorAll('span')].some((s) => { const r = s.getBoundingClientRect(); return r.width > 0 && (r.right > c.right + 0.5 || r.left < c.left - 0.5); });
      }));
      check(`${p.id} canetas: a pílula fica dentro do cartão`, !vaza);
      // ⓘ abre a explicação (folha no celular) com os 3 receptores.
      const info = page.getByRole('button', { name: 'O que são GLP-1, GIP e GCG?' }).first();
      await info.click({ timeout: 8000 });
      await page.waitForTimeout(900);
      const dlg = page.getByRole('dialog').last();
      const abriu = await dlg.isVisible().catch(() => false);
      check(`${p.id} canetas: o ⓘ abre a explicação dos receptores`, abriu);
      if (abriu) {
        const txt = await dlg.innerText();
        check(`${p.id} canetas: explica GLP-1, GIP e GCG`, /GLP-1/.test(txt) && /GIP/.test(txt) && /glucagon/i.test(txt));
        check(`${p.id} canetas: lembra que a escolha é do médico`, /médico/i.test(txt));
        const m = await medir(page, p.dark);
        check(`${p.id} canetas: explicação sem alvo < 36 px`, m.small.length === 0, m.small.slice(0, 4).join(' | '));
        await page.screenshot({ path: `${OUT}/${p.id}-canetas-receptores.png`, fullPage: false });
        await dlg.getByRole('button', { name: /^Fechar$/ }).click().catch(() => {});
        await page.waitForTimeout(500);
      }
      // Fileira de doses: respira na borda direita (≥ 16px) e esmaece onde ainda há chip (não corta o texto).
      const fileira = await page.evaluate(() => {
        const label = [...document.querySelectorAll('span')].find((s) => (s.textContent || '').startsWith('Dose da semana'));
        const el = label?.parentElement?.querySelector('div');
        return el ? { mask: getComputedStyle(el).maskImage || getComputedStyle(el).webkitMaskImage || 'none', overflow: el.scrollWidth > el.clientWidth, pr: parseFloat(getComputedStyle(el).paddingRight) } : null;
      });
      check(`${p.id} canetas: fileira de doses com respiro e esmaecimento na borda`, !!fileira && fileira.overflow && fileira.pr >= 16 && /linear-gradient/.test(fileira.mask), fileira ? `pr=${fileira.pr} mask=${fileira.mask.slice(0, 40)} rola=${fileira.overflow}` : 'fileira não achada');
      const m = await medir(page, p.dark);
      check(`${p.id} canetas: sem rolagem lateral`, m.overflowX <= 2, m.overflowX ? `${m.overflowX}px` : '');
      semErros(`${p.id} canetas`, errs);
    } finally { await ctx.close(); }
  }
}, {});

// ── TELAS NOVAS: Preparar consulta, Mostrar na consulta, Treinos, História, Marcos ─────────────────
const TELAS_NOVAS = ['/preparar-consulta', '/mostrar-na-consulta', '/sinais', '/conquistas'];
await passa('telas-novas', async () => {
  for (const p of [PERFIS[2], PERFIS[1], PERFIS[0]]) {
    for (const rota of TELAS_NOVAS) {
      const ref = {};
      const { ctx, page, errs } = await abrir(rota, p);
      ref.page = page;
      try {
        await esperarConteudo(page, /consulta|treinos|marcos|conquista|link|gerar/i);
        await fecharPopups(page);
        const m = await medir(page, p.dark);
        const tag = `${p.id} ${rota}`;
        check(`${tag}: sem rolagem lateral`, m.overflowX <= 2, m.overflowX ? `${m.overflowX}px` : '');
        check(`${tag}: sem texto cortado`, m.clipped.length === 0, m.clipped.slice(0, 3).map((c) => `${c.text}(${c.w}/${c.sw})`).join(' | '));
        check(`${tag}: sem alvo < 36 px`, m.small.length === 0, m.small.slice(0, 4).join(' | '));
        if (p.dark) check(`${tag}: sem bloco branco no modo escuro`, m.whiteCards.length === 0, m.whiteCards.join(' | '));
        check(`${tag}: tela carregou (tem conteúdo)`, (await page.evaluate(() => (document.querySelector('main, [class*="RaLayout-content"]')?.innerText || '').length)) > 80);
        await page.screenshot({ path: `${OUT}/${p.id}-${rota.replace(/\W+/g, '_')}.png`, fullPage: false });
        semErros(tag, errs);
      } finally { await ctx.close(); }
    }
  }
}, {});

// ── HISTÓRIA: seletor Semana · Mês · Ano no modo história do Panorama ──────────────────────────────
await passa('historia', async () => {
  const p = PERFIS[2];
  const ref = {};
  const { ctx, page, errs } = await abrir('/relatorio', p);
  ref.page = page;
  try {
    await esperarConteudo(page, /panorama|áreas|exames/i);
    await fecharPopups(page);
    // No Panorama, tocar em qualquer área (ex.: "Exames") abre a folha do modo história.
    const modo = page.locator('main button, [class*="RaLayout-content"] button').filter({ hasText: /^Exames\b/i }).first();
    check('história: o Panorama tem a entrada para o modo história', await modo.isVisible().catch(() => false));
    if (await modo.isVisible().catch(() => false)) {
      await modo.click();
      await page.waitForTimeout(1500);
      const lente = page.getByRole('tab', { name: /^M[eê]s$/ }).or(page.getByRole('button', { name: /^M[eê]s$/ })).first();
      check('história: seletor Semana · Mês · Ano aparece', await lenseVisible(lente));
      if (await lenseVisible(lente)) {
        await lente.click().catch(() => {});
        await page.waitForTimeout(1800);
        const m = await medir(page, p.dark);
        check('história: lente do mês sem alvo < 36 px', m.small.length === 0, m.small.slice(0, 4).join(' | '));
        await page.screenshot({ path: `${OUT}/${p.id}-historia-mes.png`, fullPage: false });
      }
    }
    semErros('história', errs);
  } finally { await ctx.close(); }
}, {});
async function lenseVisible(loc) { return loc.isVisible().catch(() => false); }

// ── CONSULTA PÚBLICA: link + PIN abrem a ficha; revogado, o link morre ────────────────────────────
await passa('consulta-publica', async () => {
  const p = PERFIS[2];
  const criado = await fetch(`${API}/consult-links`, { method: 'POST', headers: H, body: JSON.stringify({ patientId: pid, hours: 4 }) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!criado?.token) { check('consulta: link criado pela API', false); return; }
  const browser2 = browser;
  const ctx = await browser2.newContext({ viewport: { width: p.w, height: p.h }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  try {
    // SEM login no navegador: é a tela que o médico abre no consultório.
    await page.goto(`${WEB}/#/consulta/${criado.token}`, { waitUntil: 'commit', timeout: 90_000 });
    const campo = page.locator('input[inputmode="numeric"]').first();
    await campo.waitFor({ timeout: 60_000 }).catch(() => {});
    // Aguarda eventual SplashIntro terminar o fade antes de interagir.
    await page.waitForTimeout(2500);
    check('consulta: pedido de PIN aparece para quem não tem login', await campo.isVisible().catch(() => false));
    if (await campo.isVisible().catch(() => false)) {
      const m = await medir(page, false);
      check('consulta: pedido de PIN sem alvo < 36 px', m.small.length === 0, m.small.slice(0, 4).join(' | '));
      await page.screenshot({ path: `${OUT}/${p.id}-consulta-pin.png`, fullPage: false });
      const abrirBtn = page.getByRole('button', { name: /Abrir ficha/i }).first();
      await campo.fill('000000');
      await abrirBtn.click();
      await page.waitForTimeout(2000);
      check('consulta: PIN errado não abre a ficha', (await page.getByText(/PIN incorreto/i).count()) > 0 && (await page.getByRole('button', { name: /Copiar resumo/i }).count()) === 0);
      await campo.fill(criado.pin);
      await abrirBtn.click();
      await page.getByRole('button', { name: /Copiar resumo/i }).first().waitFor({ timeout: 15_000 }).catch(() => {});
      const copiar = page.getByRole('button', { name: /Copiar resumo/i }).first();
      check('consulta: PIN certo abre a ficha somente leitura', await copiar.isVisible().catch(() => false));
      if (await copiar.isVisible().catch(() => false)) {
        const txt = await page.evaluate(() => document.body.innerText);
        check('consulta: ficha avisa que a avaliação é do médico', /médico/i.test(txt));
        check('consulta: ficha tem os laudos para abrir', (await page.getByText(/Abrir laudo/i).count()) > 0);
        const m = await medir(page, false);
        check('consulta: ficha sem alvo < 36 px', m.small.length === 0, m.small.slice(0, 4).join(' | '));
        await page.screenshot({ path: `${OUT}/${p.id}-consulta-ficha.png`, fullPage: false });
      }
    }
    semErros('consulta', errs);
  } finally { await ctx.close(); }
  // Revogação: com o accessToken já emitido, o link para de abrir na hora.
  const rev = await fetch(`${API}/consult-links/${criado.id}`, { method: 'DELETE', headers: H });
  check('consulta: paciente revoga o link', rev.ok);
  const meta = await fetch(`${API}/public/consult/${criado.token}`).then((r) => r.status).catch(() => 0);
  check('consulta: link revogado responde 410 (não abre mais)', meta === 410, `status=${meta}`);
}, {});

await browser.close();
console.log(`\n${fails === 0 ? 'TUDO OK' : `${fails} FALHA(S)`} · ${oks} ok`);
process.exit(fails ? 1 : 0);
