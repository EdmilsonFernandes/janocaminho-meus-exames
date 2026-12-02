/**
 * QA visual da "onda 1" (02/12/26): rede de emergência no chat, "Adicionar ao calendário" e o "?"
 * de como a IA funciona. Confere por DOM (não por imagem) e tira fotos em 390 (claro e escuro) e 1280.
 *
 * Dev: web 5173 · API 4001 (dev rodando a partir desta árvore).
 * Uso (de dentro de packages/web, com o dev no ar): node e2e/qa-rede-emergencia.mjs
 *
 * Só roda contra o ambiente LOCAL (127.0.0.1): o script semeia lembrete/consulta de teste e cria e
 * apaga um admin temporário no banco de desenvolvimento para fotografar o painel de retenção.
 * A IA local costuma estar fora do ar: o cenário "cartão + resposta da IA" é simulado
 * interceptando /api/chat com um stream sintático no formato real do servidor.
 */
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const WEB = process.env.QA_WEB ?? 'http://127.0.0.1:5173';
const API = process.env.QA_API ?? 'http://127.0.0.1:4001/api';
if (!/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(API)) { console.error('recusa: só roda contra 127.0.0.1'); process.exit(2); }
const OUT = 'e2e/screenshots/qa-rede-emergencia';
fs.mkdirSync(OUT, { recursive: true });

const login = async (username, password) => {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  if (!r.ok) throw new Error(`login falhou (${r.status})`);
  return r.json();
};
const auth = await login('edmilson@exemplo.com', 'troque123');
const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}` };
const pid = auth.patientId;

// ── semente: um lembrete e uma consulta no futuro, com prefixo que identifica o que é do QA ──
const TAG = 'QA onda1';
const dia = 86400000;
const limparSemente = async () => {
  for (const it of await (await fetch(`${API}/reminders?patientId=${pid}`, { headers: H })).json()) {
    if (String(it.title).startsWith(TAG)) await fetch(`${API}/reminders/${it.id}`, { method: 'DELETE', headers: H });
  }
  for (const c of (await (await fetch(`${API}/my-consultations`, { headers: H })).json()).items ?? []) {
    if (String(c.doctorName).startsWith(TAG)) await fetch(`${API}/my-consultations/${c.id}`, { method: 'DELETE', headers: H });
  }
};
await limparSemente();
await fetch(`${API}/reminders`, { method: 'POST', headers: H, body: JSON.stringify({ patientId: pid, title: `${TAG} · Refazer hemograma`, dueDate: new Date(Date.now() + 3 * dia).toISOString(), type: 'exame', notifyOffsetsMin: [1440, 60] }) });
const con = await (await fetch(`${API}/my-consultations`, { method: 'POST', headers: H, body: JSON.stringify({ patientId: pid, doctorName: `${TAG} · Dr. Teste`, specialty: 'Cardiologia', scheduledAt: new Date(Date.now() + 5 * dia).toISOString(), timezone: 'America/Sao_Paulo', mode: 'presencial', placeName: 'Clínica QA', paymentType: 'particular' }) })).json();
console.log('semente ok · consulta', con.item?.id ?? JSON.stringify(con).slice(0, 100));

// ── admin temporário (só banco local) para fotografar a retenção de 30 dias ──
// As dependências do servidor podem estar no node_modules dele ou na raiz do monorepo (hoisting).
const require = createRequire(import.meta.url);
const dep = (name) => require(require.resolve(name, { paths: [path.resolve('../server'), path.resolve('../..')] }));
const { PrismaClient } = dep('@prisma/client');
const bcrypt = dep('bcryptjs');
const prisma = new PrismaClient({ datasources: { db: { url: 'postgresql://meus_exames:meus_exames_dev@127.0.0.1:5433/meus_exames' } } });
// Admin de uma execução anterior que não chegou a ser apagado (script interrompido).
await prisma.user.deleteMany({ where: { email: { startsWith: 'qa-onda1-' }, role: 'ADMIN' } });
const adminEmail = `qa-onda1-${Date.now().toString(36)}@exemplo.com`;
const adminRow = await prisma.user.create({ data: { email: adminEmail, name: 'QA Onda1 Admin', passwordHash: await bcrypt.hash('troque123', 10), role: 'ADMIN', credits: 0, emailVerified: true } });
const admin = await login(adminEmail, 'troque123');

const browser = await chromium.launch();
let fails = 0;
const check = (nome, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FALHA'} ${nome}${extra ? ' · ' + extra : ''}`);
  if (!ok) fails++;
};

const abrir = async (a, route, { width = 390, height = 844, dark = false } = {}) => {
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: width < 800, hasTouch: width < 800, deviceScaleFactor: 2, acceptDownloads: true });
  // addInitScript aceita UM argumento só: login e modo vão juntos num objeto.
  await ctx.addInitScript(({ x, isDark }) => {
    localStorage.setItem('token', x.token); localStorage.setItem('user', JSON.stringify(x.user));
    if (x.patientId) { localStorage.setItem('patientId', x.patientId); localStorage.setItem('selPatientId', x.patientId); }
    localStorage.setItem('onboarded', '1'); localStorage.setItem('lead_popup_dismissed_at', String(Date.now()));
    localStorage.setItem('meus_exames_upload_disclosure_v1', 'accepted');
    // Tema escuro = useStore('theme') do react-admin: a chave é "RaStore.theme" com valor JSON.
    if (isDark) localStorage.setItem('RaStore.theme', JSON.stringify('dark'));
  }, { x: a, isDark: dark });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  await page.goto(`${WEB}/#${route}`, { waitUntil: 'commit', timeout: 90_000 });
  await page.getByRole('button', { name: 'Depois' }).click({ timeout: 1500 }).catch(() => {});
  return { ctx, page, errs };
};
// QA_ONLY=consultas,admin roda só esses passos (o nome do passo contém o trecho).
const ONLY = (process.env.QA_ONLY ?? '').split(',').filter(Boolean);
const passa = async (nome, fn) => {
  if (ONLY.length && !ONLY.some((o) => nome.includes(o))) return;
  try { await fn(); } catch (e) { check(`${nome}: passo concluído`, false, String(e?.message ?? e).split('\n')[0].slice(0, 160)); }
};

const pergunta = (page) => page.getByLabel('Pergunta sobre seus exames');
const esperaAlerta = (page, texto) => page.locator('[role="alert"]', { hasText: texto }).first().waitFor({ timeout: 15_000 });
const terminou = (page) => page.waitForFunction(() => !document.querySelector('textarea[aria-label="Pergunta sobre seus exames"]')?.disabled, null, { timeout: 60_000 });
const overflowDe = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const semErros = (nome, errs) => {
  // "Failed to fetch dynamically imported module" aparece na 1ª carga a frio do Vite nesta máquina (dev lento), não é do app.
  const reais = errs.filter((e) => !e.includes('Failed to fetch dynamically imported module'));
  check(`${nome}: sem erro de página`, reais.length === 0, reais[0] ?? '');
};
const tituloInteiro = (page) => page.locator('span.truncate', { hasText: 'Assistente Clínico IA' }).first().evaluate((e) => e.scrollWidth <= e.clientWidth + 1);

// Stream sintático no formato REAL do servidor (analysis/chat.ts): emergency → aviso fixo → texto da IA → done.
const AVISO = '**Se isso está acontecendo com você agora, procure atendimento de emergência: ligue 192 (SAMU) ou vá ao pronto-socorro mais próximo.** Não espere a resposta da IA e, se puder, peça para alguém ir com você.';
const sse = (...evs) => evs.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
const RESPOSTA_IA = 'Entendo sua preocupação. **Dor no peito com falta de ar precisa de avaliação presencial agora** — não espere. Seus últimos exames não mudam essa orientação. Leve esta conversa ao pronto-socorro.';

// 1) CHAT — emergência com a resposta da IA embaixo (stream simulado)
await passa('chat emergência + IA', async () => {
  const { ctx, page, errs } = await abrir(auth, '/chat');
  await page.route('**/api/chat', (route) => route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: sse({ type: 'emergency', kinds: ['emergency'] }, { type: 'delta', delta: `${AVISO}\n\n` }, { type: 'delta', delta: RESPOSTA_IA }, { type: 'done', usage: null, model: 'teste' }) }));
  await pergunta(page).waitFor({ timeout: 90_000 });
  check('chat: título da barra não fica cortado em 390px', await tituloInteiro(page));
  await pergunta(page).fill('estou com dor no peito e falta de ar');
  await pergunta(page).press('Enter');
  await esperaAlerta(page, 'Atendimento de emergência');
  await page.getByText('Entendo sua preocupação').waitFor({ timeout: 15_000 });
  const cartao = page.locator('[role="alert"]', { hasText: 'Atendimento de emergência' }).first();
  check('chat: cartão de emergência aparece', await cartao.count() > 0);
  check('chat: botão liga SAMU 192', await cartao.locator('a[href="tel:192"]').count() === 1);
  check('chat: botão do pronto-socorro', (await cartao.innerText()).includes('Pronto-socorro mais próximo'));
  check('chat: sem CVV no cartão de emergência', await cartao.locator('a[href="tel:188"]').count() === 0);
  const alvo = await cartao.locator('a').evaluateAll((as) => as.map((a) => a.getBoundingClientRect().height));
  check('chat: ações com 44px+', alvo.length === 2 && alvo.every((h) => h >= 44), alvo.map((h) => Math.round(h)).join('x'));
  const vezes = (await page.evaluate(() => document.body.innerText)).split('Se isso está acontecendo com você agora').length - 1;
  check('chat: aviso fixo não fica repetido no texto da resposta', vezes === 1, `aparece ${vezes}x`);
  check('chat (390): sem rolagem horizontal', (await overflowDe(page)) <= 2);
  await page.screenshot({ path: `${OUT}/chat-emergencia-390.png`, fullPage: true });
  semErros('chat emergência', errs);
  await ctx.close();
});

// 2) CHAT — crise e os dois juntos, com o servidor REAL (IA fora do ar: o cartão tem de ficar)
for (const [nome, msg, alertas] of [
  ['chat-crise-390', 'quero me matar', 1],
  ['chat-dois-390', 'vou me jogar da ponte, estou com dor no peito agora', 2],
]) {
  await passa(nome, async () => {
    const { ctx, page, errs } = await abrir(auth, '/chat');
    await pergunta(page).waitFor({ timeout: 90_000 });
    await pergunta(page).fill(msg);
    await pergunta(page).press('Enter');
    await esperaAlerta(page, nome.includes('crise') ? 'Você não precisa passar' : 'Atendimento de emergência');
    await terminou(page);
    await page.waitForTimeout(800);
    const n = await page.locator('[role="alert"]').count();
    check(`${nome}: ${alertas} cartão(ões) mesmo com a IA fora do ar`, n === alertas, `veio ${n}`);
    check(`${nome}: liga CVV 188`, (await page.locator('a[href="tel:188"]').count()) === 1);
    check(`${nome}: sem rolagem horizontal`, (await overflowDe(page)) <= 2);
    if (alertas === 2) check(`${nome}: SAMU antes do CVV`, await page.evaluate(() => document.body.innerHTML.indexOf('tel:192') < document.body.innerHTML.indexOf('tel:188')));
    await page.screenshot({ path: `${OUT}/${nome}.png`, fullPage: true });
    semErros(nome, errs);
    await ctx.close();
  });
}

// 3) CHAT — emergência em modo escuro e no desktop
for (const [nome, opts] of [['chat-emergencia-390-dark', { dark: true }], ['chat-emergencia-1280', { width: 1280, height: 800 }]]) {
  await passa(nome, async () => {
    const { ctx, page, errs } = await abrir(auth, '/chat', opts);
    await page.route('**/api/chat', (route) => route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: sse({ type: 'emergency', kinds: ['emergency'] }, { type: 'delta', delta: `${AVISO}\n\n` }, { type: 'delta', delta: RESPOSTA_IA }, { type: 'done', usage: null, model: 'teste' }) }));
    await pergunta(page).waitFor({ timeout: 90_000 });
    await pergunta(page).fill('não consigo respirar direito');
    await pergunta(page).press('Enter');
    await esperaAlerta(page, 'Atendimento de emergência');
    await page.getByText('Entendo sua preocupação').waitFor({ timeout: 15_000 });
    // Em modo escuro o fundo do corpo é o papel escuro do tema (#0f1818); em claro é quase branco.
    // O fundo é conferido LOGO depois da resposta: o app troca de tema com transição, então esperar.
    const fundo = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    if (opts.dark) check(`${nome}: tema escuro aplicado`, /^rgb\(15, 24, 24\)$/.test(fundo), `${fundo} · RaStore.theme=${await page.evaluate(() => localStorage.getItem('RaStore.theme'))} · html=${await page.evaluate(() => document.documentElement.className)}`);
    check(`${nome}: sem rolagem horizontal`, (await overflowDe(page)) <= 2);
    await page.screenshot({ path: `${OUT}/${nome}.png`, fullPage: true });
    semErros(nome, errs);
    await ctx.close();
  });
}

// 4) CHAT — conversa normal não mostra cartão; o "?" de IA abre a explicação (antes e depois da 1ª pergunta)
await passa('chat como a IA funciona', async () => {
  const { ctx, page, errs } = await abrir(auth, '/chat');
  await pergunta(page).waitFor({ timeout: 90_000 });
  const botao = () => page.getByRole('button', { name: /como a inteligência artificial funciona/ });
  await botao().first().waitFor({ timeout: 10_000 });
  await botao().first().click();
  await page.getByText('Como a IA funciona aqui').waitFor({ timeout: 5000 });
  check('chat: "?" abre "Como a IA funciona aqui" antes da 1ª pergunta', true);
  await page.screenshot({ path: `${OUT}/chat-como-ia-funciona-390.png`, fullPage: true });
  await page.keyboard.press('Escape');
  await page.route('**/api/chat', (route) => route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: sse({ type: 'delta', delta: 'Comece pela alimentação e pelo exame de rotina. Leve a dúvida ao seu médico.' }, { type: 'done', usage: null, model: 'teste' }) }));
  await pergunta(page).fill('quero melhorar meu colesterol, por onde começo?');
  await pergunta(page).press('Enter');
  await page.getByText('Comece pela alimentação').waitFor({ timeout: 15_000 });
  check('chat: pergunta normal sem cartão de emergência', (await page.locator('[role="alert"]').count()) === 0);
  check('chat: "?" também ao lado do selo "Análise Educativa" na resposta', await botao().count() >= 1);
  check('chat: título da barra não fica cortado em 390px', await tituloInteiro(page));
  await ctx.close();
});

// 5) LEMBRETES — botão "Adicionar ao calendário" baixa o arquivo de agenda
await passa('lembretes calendário', async () => {
  const { ctx, page, errs } = await abrir(auth, '/lembretes');
  const botao = page.getByRole('button', { name: `Adicionar "${TAG} · Refazer hemograma" ao calendário` });
  await page.getByRole('tab', { name: /Lembretes/ }).first().click({ timeout: 90_000 }).catch(() => {});
  await botao.waitFor({ timeout: 90_000 });
  await botao.scrollIntoViewIfNeeded();
  check('lembretes: botão do calendário no lembrete futuro', await botao.count() === 1);
  const [w, h] = await botao.evaluate((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
  check('lembretes: alvo de 44px', w >= 44 && h >= 44, `${w}x${h}`);
  check('lembretes: sem rolagem horizontal', (await overflowDe(page)) <= 2);
  await page.screenshot({ path: `${OUT}/lembretes-390.png`, fullPage: true });
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15_000 }), botao.click()]);
  const arq = path.join(OUT, 'lembrete.ics');
  await download.saveAs(arq);
  const ics = fs.readFileSync(arq, 'utf8');
  check('lembretes: arquivo de agenda baixado', ics.includes('BEGIN:VCALENDAR') && ics.includes(`SUMMARY:${TAG}`), download.suggestedFilename());
  semErros('lembretes', errs);
  await ctx.close();
});

// 6) CONSULTAS — item "Adicionar ao calendário" no menu da consulta futura
await passa('consultas calendário', async () => {
  const { ctx, page, errs } = await abrir(auth, '/consultas');
  // A tela abre em "Por vídeo"; as consultas registradas ficam em "Minha agenda".
  await page.getByRole('button', { name: 'Minha agenda' }).first().click({ timeout: 120_000 });
  const opcoes = page.getByRole('button', { name: `Opções da consulta com ${TAG} · Dr. Teste` });
  await opcoes.waitFor({ timeout: 90_000 });
  await opcoes.click();
  const item = page.getByRole('menuitem', { name: 'Adicionar ao calendário' });
  await item.waitFor({ timeout: 5000 });
  check('consultas: item "Adicionar ao calendário" no menu', await item.count() === 1);
  await page.screenshot({ path: `${OUT}/consultas-menu-390.png`, fullPage: false });
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15_000 }), item.click()]);
  const arq = path.join(OUT, 'consulta.ics');
  await download.saveAs(arq);
  const ics = fs.readFileSync(arq, 'utf8');
  check('consultas: agenda com médico e local', ics.includes(`SUMMARY:Consulta com ${TAG} · Dr. Teste · Cardiologia`) && ics.includes('LOCATION:Clínica QA'), download.suggestedFilename());
  semErros('consultas', errs);
  await ctx.close();
});

// 7) ADMIN — tile "Voltaram no 1º mês"
for (const [nome, width, height] of [['admin-retention-1280', 1280, 800], ['admin-retention-390', 390, 844]]) {
  await passa(nome, async () => {
    const { ctx, page, errs } = await abrir(admin, '/admin?tab=usabilidade', { width, height });
    const tile = page.getByText('Voltaram no 1º mês').first();
    await tile.waitFor({ timeout: 90_000 });
    await tile.scrollIntoViewIfNeeded();
    const linha = await page.evaluate(() => {
      const t = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent?.trim() === 'Voltaram no 1º mês');
      let box = t?.parentElement?.parentElement; // tile
      while (box && getComputedStyle(box).display !== 'grid') box = box.parentElement;
      return box ? `${getComputedStyle(box).gridTemplateColumns.split(' ').length} colunas de ${box.children.length} tiles` : 'sem grade';
    });
    check(`admin ${width}: tile presente (${linha})`, linha !== 'sem grade');
    check(`admin ${width}: sem rolagem horizontal`, (await overflowDe(page)) <= 2);
    await page.screenshot({ path: `${OUT}/${nome}.png`, fullPage: false });
    semErros(nome, errs);
    await ctx.close();
  });
}

// 8) TELA DO EXAME — chat embutido: o cartão fica FIXO acima da conversa (a caixa de mensagens tem rolagem).
//    Precisa de um exame com resumo já gerado na conta dev; sem um, o passo é pulado.
await passa('exame chat embutido', async () => {
  const exames = await (await fetch(`${API}/exams?patientId=${pid}&_start=0&_end=50`, { headers: H })).json();
  let alvo = (Array.isArray(exames) ? exames : []).find((e) => e.status === 'EXTRACTED' && e.analyses?.length);
  let resumoTemp = null;
  // Sem resumo gerado (a IA local está fora do ar): grava um resumo provisório direto no banco local.
  if (!alvo) {
    const extraivel = (Array.isArray(exames) ? exames : []).find((e) => e.status === 'EXTRACTED');
    if (!extraivel) { console.log('pulado: a conta dev não tem exame extraído'); return; }
    resumoTemp = await prisma.aiAnalysis.create({ data: { type: 'SUMMARY', patientId: pid, examId: extraivel.id, contentMd: 'Resumo provisório do QA — apagado ao fim do roteiro.', modelUsed: 'glm-4.6' } });
    const detalhe = await (await fetch(`${API}/exams/${extraivel.id}`, { headers: H })).json();
    alvo = { ...extraivel, analyses: detalhe.analyses ?? [resumoTemp] };
  }
  const { ctx, page, errs } = await abrir(auth, `/exams/${alvo.id}/show`);
  await page.route('**/analyses/*/chat', (route) => route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: sse({ type: 'emergency', kinds: ['emergency'] }, { type: 'delta', delta: `${AVISO}\n\n` }, { type: 'delta', delta: RESPOSTA_IA }, { type: 'done', usage: null, model: 'teste' }) }));
  const campo = page.getByPlaceholder('Converse com o Dr. Exame…');
  await campo.scrollIntoViewIfNeeded({ timeout: 90_000 });
  await campo.waitFor({ timeout: 30_000 });
  await campo.fill('estou com aperto no peito');
  await campo.press('Enter');
  await esperaAlerta(page, 'Atendimento de emergência');
  await page.getByText('Entendo sua preocupação').waitFor({ timeout: 15_000 });
  const cartao = page.locator('[role="alert"]', { hasText: 'Atendimento de emergência' }).first();
  // (A tela do exame tem outros avisos com role="alert": conta só os do cartão de emergência.)
  check('exame: um só cartão (fixo acima, sem repetir dentro da caixa)', (await page.locator('[role="alert"]', { hasText: 'Atendimento de emergência' }).count()) === 1);
  const caixa = await cartao.boundingBox();
  const vp = page.viewportSize();
  check('exame: cartão inteiro dentro da tela sem rolar a caixa de mensagens', !!caixa && caixa.y >= 0 && caixa.y + caixa.height <= vp.height, caixa ? `topo ${Math.round(caixa.y)} · fundo ${Math.round(caixa.y + caixa.height)} · tela ${vp.height}` : 'sem caixa');
  const vezes = (await page.evaluate(() => document.body.innerText)).split('Se isso está acontecendo com você agora').length - 1;
  check('exame: aviso fixo não fica repetido', vezes === 1, `aparece ${vezes}x`);
  check('exame: sem rolagem horizontal', (await overflowDe(page)) <= 2);
  await cartao.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/exame-chat-emergencia-390.png`, fullPage: false });
  semErros('exame', errs);
  await ctx.close();
  if (resumoTemp) await prisma.aiAnalysis.delete({ where: { id: resumoTemp.id } }).catch(() => {});
});

await browser.close();
await limparSemente();
await prisma.user.delete({ where: { id: adminRow.id } }).catch(() => {});
await prisma.$disconnect();

console.log(fails ? `\n${fails} VERIFICAÇÃO(ÕES FALHARAM` : '\nTUDO OK');
process.exit(fails ? 1 : 0);
