/**
 * QA da correção "notificação leva à tela certa" (03/12/26, pedido do dono: "quando você entra não
 * leva pra tela em questão; se falar de exame, levar pra rota de exame; e as outras notificações
 * têm que ter um caminho quando clica").
 *
 * Confere por DOM (não por imagem) e tira fotos em 390 (claro e escuro):
 *   A. central de avisos — cada tipo abre a tela certa; registro interno não aparece; abas mostram todos os tipos
 *   B. aviso ao abrir o app (popup ou faixa da Home) — "Ver agora" abre o exame
 *   C. toque no push do celular — abre a tela e, para dependente, troca o paciente
 *   D. aviso SOBRE consulta não toca como ligação; chamada de verdade mostra "Atender"
 *
 * Só roda contra o ambiente LOCAL (127.0.0.1): semeia avisos de teste no banco de desenvolvimento
 * e apaga tudo no fim. Dev: web 5173 · API 4001 a partir desta árvore.
 * Uso (de dentro de packages/web): node e2e/qa-notificacao-rota.mjs  ·  QA_ONLY=central|abertura|push|chamada
 */
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const WEB = process.env.QA_WEB ?? 'http://127.0.0.1:5173';
const API = process.env.QA_API ?? 'http://127.0.0.1:4001/api';
if (!/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(API)) { console.error('recusa: só roda contra 127.0.0.1'); process.exit(2); }
const OUT = 'e2e/screenshots/qa-notificacao-rota';
fs.mkdirSync(OUT, { recursive: true });

const TAG = 'QA notif ·';
const login = async (username, password) => {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  if (!r.ok) throw new Error(`login falhou (${r.status})`);
  return r.json();
};
const auth = await login('edmilson@exemplo.com', 'troque123');
const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}` };
const pid = auth.patientId;

// Um exame já lido da conta (para os avisos que falam de exame).
const exames = await (await fetch(`${API}/exams?patientId=${pid}&_start=0&_end=50`, { headers: H })).json();
const exame = (Array.isArray(exames) ? exames : []).find((e) => e.status === 'EXTRACTED');
if (!exame) { console.error('a conta dev não tem exame extraído — não dá para testar aviso de exame'); process.exit(2); }
// Dependente da conta (para o aviso "de outra pessoa da família").
const pacientes = await (await fetch(`${API}/patients`, { headers: H })).json();
const dependente = (Array.isArray(pacientes) ? pacientes : []).find((p) => p.id !== pid) ?? null;

// ── semente: avisos de teste direto no banco local ──
const require = createRequire(import.meta.url);
const dep = (name) => require(require.resolve(name, { paths: [path.resolve('../server'), path.resolve('../..')] }));
const { PrismaClient } = dep('@prisma/client');
const prisma = new PrismaClient({ datasources: { db: { url: 'postgresql://meus_exames:meus_exames_dev@127.0.0.1:5433/meus_exames' } } });
const limpar = () => prisma.notification.deleteMany({ where: { title: { startsWith: TAG } } });
await limpar();
const dono = await prisma.user.findUniqueOrThrow({ where: { email: 'edmilson@exemplo.com' }, select: { id: true } });
const T = (sufixo) => `${TAG} ${sufixo}`;
const SEM_ROTA_GRAVADA = { examId: exame.id, patientId: pid }; // gravado como era ANTES da correção (sem route/link)
await prisma.notification.createMany({
  data: [
    { userId: dono.id, type: 'exam_ready', title: T('exame pronto'), body: 'Sua leitura ficou pronta.', data: { type: 'exam_ready', ...SEM_ROTA_GRAVADA } },
    { userId: dono.id, type: 'tip', title: T('dica da semana'), body: 'Uma dica sobre hormônios.', data: { type: 'tip', theme: 'hormonal', patientId: pid } },
    { userId: dono.id, type: 'achievement', title: T('conquista antiga'), body: 'Você ganhou uma conquista.', data: { badgeId: 'b1' } },
    { userId: dono.id, type: 'activity_goal', title: T('meta de passos'), body: 'Meta batida ontem!', data: { type: 'activity_goal', route: '/evolucao' } },
    { userId: dono.id, type: 'teleconsulta_update', title: T('consulta encerrada'), body: 'O médico encerrou a teleconsulta.', data: { type: 'teleconsulta_update', reminderId: 'r-qa' } },
    // Registro interno do servidor: NÃO pode aparecer para a pessoa.
    { userId: dono.id, type: 'audit', title: T('interno auditoria'), body: 'Paciente: x | IP: 127.0.0.1', data: {} },
    { userId: dono.id, type: 'first_exam_deferred', title: T('interno retorno'), body: 'controle interno', data: {} },
    ...(dependente
      ? [{ userId: dono.id, type: 'reminder', title: T('lembrete da dependente'), body: 'Lembrete de outra pessoa da conta.', data: { type: 'reminder', reminderId: 'r-qa', patientId: dependente.id } }]
      : []),
  ],
});
console.log(`semente ok · exame ${exame.id}${dependente ? ` · dependente ${dependente.id}` : ' · (sem dependente na conta: teste de dependente pulado)'}`);

const browser = await chromium.launch();
let fails = 0;
const check = (nome, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FALHA'} ${nome}${extra ? ' · ' + extra : ''}`);
  if (!ok) fails++;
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

const abrir = async (route, { width = 390, height = 844, dark = false } = {}) => {
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: width < 800, hasTouch: width < 800, deviceScaleFactor: 2 });
  await ctx.addInitScript(({ x, isDark, mainPid }) => {
    localStorage.setItem('token', x.token); localStorage.setItem('user', JSON.stringify(x.user));
    localStorage.setItem('patientId', mainPid); localStorage.setItem('selPatientId', mainPid);
    localStorage.setItem('onboarded', '1'); localStorage.setItem('lead_popup_dismissed_at', String(Date.now()));
    localStorage.removeItem('meDismissedNotif');
    // Tema escuro = useStore('theme') do react-admin: a chave é "RaStore.theme" com valor JSON.
    if (isDark) localStorage.setItem('RaStore.theme', JSON.stringify('dark'));
  }, { x: auth, isDark: dark, mainPid: pid });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  await page.goto(`${WEB}/#${route}`, { waitUntil: 'commit', timeout: 90_000 });
  await page.getByRole('button', { name: 'Depois' }).click({ timeout: 1500 }).catch(() => {});
  return { ctx, page, errs };
};
const hash = (page) => page.evaluate(() => location.hash.split('?')[0].split('#').pop() || '/');
const item = (page, titulo) => page.getByRole('button').filter({ hasText: titulo }).first();
const semErros = (nome, errs) => {
  const reais = errs.filter((e) => !e.includes('Failed to fetch dynamically imported module'));
  check(`${nome}: sem erro de página`, reais.length === 0, reais[0] ?? '');
};

// A) CENTRAL DE AVISOS
let centralPage = {};
await passa('central', async () => {
  const { ctx, page, errs } = await abrir('/notificacoes');
  centralPage.page = page;
  await item(page, TAG).first().waitFor({ timeout: 90_000 });

  // Registro interno do servidor não aparece.
  const titulos = await page.getByRole('button').evaluateAll((els, tag) => els.map((e) => e.textContent || '').filter((t) => t.includes(tag)), TAG);
  check('central: registro interno (auditoria, controle de nudge) não aparece', !titulos.some((t) => t.includes('interno')), `${titulos.length} avisos de teste visíveis`);

  // Cada aviso abre a tela de que ele fala.
  const destinos = [
    ['exame pronto', `/exams/${exame.id}/show`],
    ['dica da semana', '/radar-hormonal'],
    ['conquista antiga', '/conquistas'],
    ['meta de passos', '/evolucao'],
    ['consulta encerrada', '/consultas'],
    ...(dependente ? [['lembrete da dependente', '/lembretes']] : []),
  ];
  for (const [titulo, esperado] of destinos) {
    if (!titulos.some((t) => t.includes(titulo))) { check(`central: "${titulo}" está na lista`, false); continue; }
    await item(page, `${TAG} ${titulo}`).click();
    await page.waitForFunction((h) => (location.hash.split('?')[0].split('#').pop() || '/') === h, esperado, { timeout: 15_000 }).catch(() => {});
    check(`central: "${titulo}" abre ${esperado}`, (await hash(page)) === esperado, `foi para ${await hash(page)}`);
    await page.goBack();
    await item(page, TAG).first().waitFor({ timeout: 60_000 });
    await page.waitForTimeout(600); // assenta a lista depois de voltar
  }

  // Abas: todo tipo de aviso aparece em alguma aba (antes vários sumiam ao filtrar).
  // O sino dispara um toast no topo quando muda o aviso mais recente; se estiver aberto,
  // fechamos pelo "×" antes de tocar na aba (no MUI, o cursor parado em cima pausa o timer).
  const clicarAba = async (loc) => {
    const fecharToast = page.locator('.MuiSnackbar-root [role="alert"] button').first();
    if (await fecharToast.isVisible().catch(() => false)) {
      await fecharToast.click().catch(() => {});
      await page.locator('.MuiSnackbar-root [role="alert"]').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    }
    await loc.click({ timeout: 10_000 });
  };
  await clicarAba(page.getByRole('button', { name: /^Alertas/ }));
  const naAba = async () => page.getByRole('button').evaluateAll((els, tag) => els.map((e) => e.textContent || '').filter((t) => t.includes(tag)), TAG);
  let visiveis = await naAba();
  check(
    'aba Alertas traz encerramento de consulta e o lembrete',
    ['consulta encerrada', ...(dependente ? ['lembrete da dependente'] : [])].every((t) => visiveis.some((v) => v.includes(t))),
    visiveis.join(' | ').slice(0, 150),
  );
  check('aba Alertas não traz dica nem meta de passos', !visiveis.some((v) => v.includes('dica da semana') || v.includes('meta de passos')));
  await clicarAba(page.getByRole('button', { name: /Dicas & IA/ }));
  visiveis = await naAba();
  check('aba Dicas & IA traz leitura de exame, dica, meta de passos e conquista', ['exame pronto', 'dica da semana', 'meta de passos', 'conquista antiga'].every((t) => visiveis.some((v) => v.includes(t))), visiveis.join(' | ').slice(0, 150));
  await clicarAba(page.getByRole('button', { name: /^Todas/ }));

  check('central (390): sem rolagem horizontal', (await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 2);
  await item(page, TAG).first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/central-390.png`, fullPage: false });
  semErros('central', errs);
  await ctx.close();
}, centralPage);

await passa('central escuro', async () => {
  const { ctx, page } = await abrir('/notificacoes', { dark: true });
  await item(page, TAG).first().waitFor({ timeout: 90_000 });
  const fundo = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check('central em modo escuro aplicado', /^rgb\(15, 24, 24\)$/.test(fundo), fundo);
  await item(page, TAG).first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/central-390-dark.png`, fullPage: false });
  await ctx.close();
});

// B) AVISO AO ABRIR O APP — o "Ver agora" abre o exame (popup; se outro modal ganhar a vaga, vira a faixa da Home)
await passa('abertura', async () => {
  const aviso = await prisma.notification.create({ data: { userId: dono.id, type: 'exam_ready', title: T('aviso de abertura'), body: 'Sua leitura ficou pronta — veja o que mudou.', data: { type: 'exam_ready', ...SEM_ROTA_GRAVADA } } });
  const { ctx, page, errs } = await abrir('/');
  const botao = page.getByRole('button', { name: /^Ver agora$/ }).first();
  await botao.waitFor({ timeout: 30_000 });
  const onde = await botao.evaluate((b) => (b.closest('[role="dialog"]') ? 'popup' : 'faixa'));
  await botao.click();
  const esperado = `/exams/${exame.id}/show`;
  await page.waitForFunction((h) => (location.hash.split('?')[0].split('#').pop() || '/') === h, esperado, { timeout: 15_000 }).catch(() => {});
  check(`abertura: "Ver agora" (${onde}) abre o exame`, (await hash(page)) === esperado, `foi para ${await hash(page)}`);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/apos-ver-agora-390.png`, fullPage: false });
  const ficouLida = await prisma.notification.findUniqueOrThrow({ where: { id: aviso.id }, select: { read: true } });
  check('abertura: o aviso foi marcado como lido', ficouLida.read === true);
  semErros('abertura', errs);
  await ctx.close();
});

// C) TOQUE NO PUSH DO CELULAR
await passa('push', async () => {
  const { ctx, page, errs } = await abrir('/');
  await page.waitForFunction(() => !!document.querySelector('textarea, nav, header, [class*="BottomNav"], main'), null, { timeout: 60_000 }).catch(() => {});
  const tocar = (data) => page.evaluate((d) => { window.dispatchEvent(new CustomEvent('pushTapped', { detail: { data: d } })); }, data);
  const esperarRota = async (esperado) => {
    await page.waitForFunction((h) => (location.hash.split('?')[0].split('#').pop() || '/') === h, esperado, { timeout: 15_000 }).catch(() => {});
    return hash(page);
  };

  check('push: leitura pronta abre o exame', (await esperarRota((await tocar({ type: 'exam_ready', examId: exame.id, patientId: pid, route: `/exams/${exame.id}/show`, link: `/exams/${exame.id}/show` }), `/exams/${exame.id}/show`))) === `/exams/${exame.id}/show`);
  await page.goBack();
  check('push: meta de passos abre a evolução', (await esperarRota((await tocar({ type: 'activity_goal', route: '/evolucao', link: '/evolucao' }), '/evolucao'))) === '/evolucao');
  await page.goBack();
  check('push: aviso SEM rota carimbada (servidor antigo) ainda abre o exame pelo tipo', (await esperarRota((await tocar({ type: 'exam_ready', examId: exame.id }), `/exams/${exame.id}/show`))) === `/exams/${exame.id}/show`);
  await page.goBack();
  if (dependente) {
    const nome = String(dependente.fullName || 'dependente').split(' ')[0];
    await tocar({ type: 'reminder', reminderId: 'r-qa', patientId: dependente.id, route: '/lembretes', link: '/lembretes' });
    check('push de dependente: abre a agenda', (await esperarRota('/lembretes')) === '/lembretes');
    await page.waitForTimeout(1200);
    const selecionado = await page.evaluate(() => localStorage.getItem('selPatientId'));
    check('push de dependente: o app passa a mostrar os dados dele', selecionado === dependente.id, `selecionado=${selecionado}`);
    check('push de dependente: a pessoa é avisada da troca', (await page.getByText(`mostrando os dados de ${nome}`).count()) > 0);
  }
  semErros('push', errs);
  await ctx.close();
});

// D) CHAMADA DE VERDADE x AVISO SOBRE A CONSULTA
await passa('chamada', async () => {
  // Sem aviso não lido na conta: senão o popup de abertura (que abre ~2,5 s depois da Home) disputa
  // a mesma janela com o push simulado e o teste mediria uma corrida, não a regra.
  await prisma.notification.updateMany({ where: { userId: dono.id, read: false }, data: { read: true } });
  const { ctx, page, errs } = await abrir('/');
  await page.waitForFunction(() => !!document.querySelector('textarea, nav, header, [class*="BottomNav"], main'), null, { timeout: 60_000 }).catch(() => {});
  const receber = (title, body, data) => page.evaluate(([t, b, d]) => { window.dispatchEvent(new CustomEvent('pushReceived', { detail: { title: t, body: b, data: d } })); }, [title, body, data]);

  await receber('Consulta encerrada', 'O médico encerrou a teleconsulta. Toque para ver o resumo.', { type: 'teleconsulta_update', reminderId: 'r-qa', route: '/consultas', link: '/consultas' });
  const dialogo = page.getByRole('dialog').first();
  await dialogo.waitFor({ timeout: 10_000 });
  check('aviso sobre consulta: NÃO aparece como ligação (sem "Atender")', (await dialogo.getByRole('button', { name: /Atender/ }).count()) === 0);
  await dialogo.getByRole('button', { name: /^Ver agora$/ }).click();
  await page.waitForFunction(() => (location.hash.split('?')[0].split('#').pop() || '/') === '/consultas', null, { timeout: 15_000 }).catch(() => {});
  check('aviso sobre consulta: "Ver agora" abre as consultas', (await hash(page)) === '/consultas', `foi para ${await hash(page)}`);

  await receber('📞 Dr. QA está te chamando', 'Toque para atender a teleconsulta agora.', { type: 'teleconsulta', reminderId: 'r-qa', call: '1', route: '/teleconsulta/r-qa', link: '/teleconsulta/r-qa' });
  // Pelo TEXTO da chamada: a janela anterior fica um instante no DOM enquanto fecha.
  const chamada = page.getByRole('dialog').filter({ hasText: 'está te chamando' }).first();
  await chamada.waitFor({ timeout: 10_000 });
  check('chamada de verdade: aparece "Atender"', (await chamada.getByRole('button', { name: /Atender/ }).count()) === 1);
  await page.screenshot({ path: `${OUT}/chamada-recebida-390.png`, fullPage: false });
  await chamada.getByRole('button', { name: /^Agora não$/ }).click();
  semErros('chamada', errs);
  await ctx.close();
});

await browser.close();
await limpar();
await prisma.$disconnect();
console.log(fails ? `\n${fails} VERIFICAÇÃO(ÕES FALHARAM` : '\nTUDO OK');
process.exit(fails ? 1 : 0);
