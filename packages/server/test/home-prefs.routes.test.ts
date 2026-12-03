// Preferências da Home (plano de evolução, 03/12/26): GET /api/preferences/home devolve padrão sem
// linha, PATCH valida e persiste (atalhos, cartões dispensados, ordem, meta de treino, datas),
// cada conta lê só a si, "Para você" sai do banco e some quando dispensado. E os atalhos de uso
// (GET /api/usage/my-shortcuts) devolvem só telas do próprio login.
import { describe, it, expect, beforeEach } from 'vitest';
import { prisma } from '../src/prisma';
import { createUser, createPatient, api, authHeader, resetDb, createExam, createItem, mintToken } from './helpers';

const day = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * day);

describe('GET /api/preferences/home', () => {
  beforeEach(async () => { await resetDb(); });

  it('exige login', async () => {
    expect((await api().get('/api/preferences/home')).status).toBe(401);
  });

  it('sem linha no banco devolve o padrão completo (adaptive, nada fixado, sugestão básica, Para você vazio)', async () => {
    const u = await createUser();
    const r = await api().get('/api/preferences/home').set(authHeader(u.token));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      homeMode: 'adaptive', pinned: [], hiddenCards: [], workoutGoal: null, workoutPausedUntil: null, checklistDismissedAt: null,
      forYou: [], suggestedPinned: ['/exams', '/alterados', '/evolucao', '/relatorio'],
    });
  });

  it('patientId de outra conta → 404; o próprio patientId funciona; conta sem paciente → 404', async () => {
    const a = await createUser();
    const b = await createUser();
    expect((await api().get(`/api/preferences/home?patientId=${a.patient.id}`).set(authHeader(b.token))).status).toBe(404);
    expect((await api().get(`/api/preferences/home?patientId=${a.patient.id}`).set(authHeader(a.token))).status).toBe(200);
    const semPaciente = await prisma.user.create({ data: { email: 'sem-paciente@exemplo.com', name: 'Sem', passwordHash: 'x' } });
    expect((await api().get('/api/preferences/home').set(authHeader(mintToken(semPaciente.id)))).status).toBe(404);
  });
});

describe('PATCH /api/preferences/home', () => {
  beforeEach(async () => { await resetDb(); });

  it('fixa rota válida e descarta inválida, repetida e acima de 4; persiste no banco', async () => {
    const u = await createUser();
    const r = await api().patch('/api/preferences/home').set(authHeader(u.token)).send({
      pinned: ['/canetas-doses', '/medicamentos', '/familia', '/diario', '/chat', '/chat', 'https://evil.com', '/nao-existe', 42, '/exams'],
    });
    expect(r.status).toBe(200);
    expect(r.body.pinned).toEqual(['/canetas-doses', '/medicamentos', '/familia', '/diario']);
    expect(r.body.suggestedPinned).toEqual([]); // quem já fixou não recebe sugestão
    const row = await prisma.userUiPreference.findUnique({ where: { userId: u.user.id } });
    expect(row?.pinned).toEqual(['/canetas-doses', '/medicamentos', '/familia', '/diario']);
    expect(row?.homeMode).toBe('adaptive');
  });

  it('ordem da Home, meta de treino e datas: grava e devolve em ISO; null limpa', async () => {
    const u = await createUser();
    const iso = '2026-12-10T00:00:00.000Z';
    const r = await api().patch('/api/preferences/home').set(authHeader(u.token))
      .send({ homeMode: 'classic', workoutGoal: 3, workoutPausedUntil: iso, checklistDismissedAt: iso, hiddenCards: ['welcome-back', 'for-you:retest'] });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ homeMode: 'classic', workoutGoal: 3, workoutPausedUntil: iso, checklistDismissedAt: iso, hiddenCards: ['welcome-back', 'for-you:retest'] });

    const limpa = await api().patch('/api/preferences/home').set(authHeader(u.token)).send({ workoutGoal: null, workoutPausedUntil: null, checklistDismissedAt: null, homeMode: 'adaptive' });
    expect(limpa.status).toBe(200);
    expect(limpa.body).toMatchObject({ homeMode: 'adaptive', workoutGoal: null, workoutPausedUntil: null, checklistDismissedAt: null, hiddenCards: ['welcome-back', 'for-you:retest'] });
  });

  it('workoutGoal inválido → 400 (fora de 2–5, não inteiro, texto); nulo e 2..5 passam', async () => {
    const u = await createUser();
    for (const bad of [1, 6, 2.5, '3', true]) {
      const r = await api().patch('/api/preferences/home').set(authHeader(u.token)).send({ workoutGoal: bad });
      expect(r.status).toBe(400);
    }
    for (const ok of [null, 2, 3, 4, 5]) {
      expect((await api().patch('/api/preferences/home').set(authHeader(u.token)).send({ workoutGoal: ok })).status).toBe(200);
    }
  });

  it('datas inválidas, ordem desconhecida, hiddenCards inválido ou acima de 30 → 400 ou truncado', async () => {
    const u = await createUser();
    expect((await api().patch('/api/preferences/home').set(authHeader(u.token)).send({ workoutPausedUntil: 'amanhã' })).status).toBe(400);
    expect((await api().patch('/api/preferences/home').set(authHeader(u.token)).send({ checklistDismissedAt: 123 })).status).toBe(400);
    expect((await api().patch('/api/preferences/home').set(authHeader(u.token)).send({ homeMode: 'aleatoria' })).status).toBe(400);
    expect((await api().patch('/api/preferences/home').set(authHeader(u.token)).send({ hiddenCards: 'welcome-back' })).status).toBe(400);
    expect((await api().patch('/api/preferences/home').set(authHeader(u.token)).send({ hiddenCards: ['Welcome Back', 'x'.repeat(41)] })).status).toBe(400);
    const many = Array.from({ length: 40 }, (_, i) => `card-${i}`);
    const r = await api().patch('/api/preferences/home').set(authHeader(u.token)).send({ hiddenCards: [...many, 'welcome-back', 'welcome-back'] });
    expect(r.status).toBe(200);
    expect(r.body.hiddenCards).toHaveLength(30);
    expect(r.body.hiddenCards).not.toContain('welcome-back'); // 30 já foram ocupados antes
    expect((await prisma.userUiPreference.findUnique({ where: { userId: u.user.id } }))?.hiddenCards).toHaveLength(30);
  });

  it('campo que não veio no corpo não muda; corpo vazio devolve o estado atual', async () => {
    const u = await createUser();
    await api().patch('/api/preferences/home').set(authHeader(u.token)).send({ pinned: ['/chat'], homeMode: 'classic' });
    const r = await api().patch('/api/preferences/home').set(authHeader(u.token)).send({ hiddenCards: ['welcome-back'] });
    expect(r.body).toMatchObject({ pinned: ['/chat'], homeMode: 'classic', hiddenCards: ['welcome-back'] });
    expect((await api().patch('/api/preferences/home').set(authHeader(u.token)).send({})).body.pinned).toEqual(['/chat']);
  });

  it('conta A não lê prefs da conta B (e o cache não mistura as contas)', async () => {
    const a = await createUser();
    const b = await createUser();
    await api().patch('/api/preferences/home').set(authHeader(a.token)).send({ pinned: ['/chat'], homeMode: 'classic', workoutGoal: 4 });
    const rb = await api().get('/api/preferences/home').set(authHeader(b.token));
    expect(rb.body).toMatchObject({ pinned: [], homeMode: 'adaptive', workoutGoal: null });
    const ra = await api().get('/api/preferences/home').set(authHeader(a.token));
    expect(ra.body).toMatchObject({ pinned: ['/chat'], homeMode: 'classic', workoutGoal: 4 });
    expect((await api().get('/api/preferences/home').set(authHeader(b.token))).body.pinned).toEqual([]);
  });

  it('exige login', async () => {
    expect((await api().patch('/api/preferences/home').send({ pinned: ['/chat'] })).status).toBe(401);
  });
});

describe('Para você e sugestões vêm do banco', () => {
  beforeEach(async () => { await resetDb(); });

  it('tratamento GLP-1 ativo → Canetas e doses com selo da próxima dose; dispensado some da lista', async () => {
    const u = await createUser();
    await prisma.glp1Treatment.create({
      data: {
        patientId: u.patient.id, ownerId: u.user.id,
        data: { sim: { mode: 'caneta' }, protocol: { label: 'Mounjaro', drug: 'tirzepatida', totalMg: 40, doseMg: 5, startedAt: ago(30).toISOString(), stockSince: ago(30).toISOString() }, log: [{ id: '1', takenAt: ago(5).toISOString(), mg: 5, site: 'abd-e' }] },
      },
    });
    const r = await api().get('/api/preferences/home').set(authHeader(u.token));
    // tratamento ativo também acende Composição corporal ("Acompanhe seu tratamento")
    expect(r.body.forYou.map((i: { key: string }) => i.key)).toEqual(['canetas-doses', 'composicao']);
    expect(r.body.forYou[0]).toMatchObject({ key: 'canetas-doses', route: '/canetas-doses', urgency: 'normal', reason: 'Seu tratamento ativo' });
    expect(r.body.forYou[0].badge).toMatch(/^Próxima dose: \d{2}\/\d{2}$/);
    expect(r.body.forYou[1].reason).toBe('Acompanhe seu tratamento');
    expect(r.body.suggestedPinned[0]).toBe('/canetas-doses');

    const dispensado = await api().patch('/api/preferences/home').set(authHeader(u.token)).send({ hiddenCards: ['for-you:canetas-doses'] });
    expect(dispensado.body.forYou.map((i: { key: string }) => i.key)).toEqual(['composicao']);
  });

  it('reteste vencido vem primeiro com urgência alta; dependente menor → vacinas; 2 exames → panorama', async () => {
    const u = await createUser();
    await createPatient(u.user.id, { fullName: 'Filha', relationship: 'Filha', dateOfBirth: ago(5 * 365) });
    const e1 = await createExam(u.patient.id, { status: 'EXTRACTED', performedAt: ago(100) });
    await createItem(e1.id, { name: 'Colesterol LDL', isAbnormal: true });
    await createExam(u.patient.id, { status: 'EXTRACTED', performedAt: ago(110) });
    const r = await api().get('/api/preferences/home').set(authHeader(u.token));
    const keys = r.body.forYou.map((i: { key: string }) => i.key);
    expect(keys).toEqual(['retest', 'familia', 'relatorio', 'vacinas']);
    expect(r.body.forYou[0]).toMatchObject({ route: '/exams/create', title: 'Hora de repetir o exame', urgency: 'high' });
    expect(r.body.forYou[1].badge).toBe('2 perfis');
    expect(r.body.suggestedPinned).toEqual(['/familia', '/relatorio', '/vacinas', '/exams']);
  });

  it('valor fora da faixa em exame dos últimos 30 dias conta; em exame antigo, não', async () => {
    const u = await createUser();
    const recente = await createExam(u.patient.id, { status: 'EXTRACTED', performedAt: ago(10) });
    await createItem(recente.id, { name: 'Glicose', isAbnormal: true });
    await createItem(recente.id, { name: 'TGO', isAbnormal: true });
    const antigo = await createExam(u.patient.id, { status: 'EXTRACTED', performedAt: ago(200) });
    await createItem(antigo.id, { name: 'TSH', isAbnormal: true });
    const r = await api().get('/api/preferences/home').set(authHeader(u.token));
    const alterados = r.body.forYou.find((i: { key: string }) => i.key === 'alterados');
    expect(alterados).toMatchObject({ badge: '2 valores', urgency: 'high' });
  });

  it('objetivo "consulta" do quiz → perguntas; telas mais abertas (últimos 7 dias valem ×2) entram por último', async () => {
    const u = await createUser();
    await prisma.quizParticipation.create({ data: { userId: u.user.id, quizId: 'onboarding-2026-10', answers: { 0: ['consulta'] }, currentIndex: 1 } });
    const d = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(ago(n));
    await prisma.screenView.createMany({ data: [
      { userId: u.user.id, screen: '/tendencias', day: d(20), views: 10 },
      { userId: u.user.id, screen: '/diario', day: d(2), views: 6 },
      { userId: u.user.id, screen: '/', day: d(1), views: 99 },
      { userId: u.user.id, screen: '/exams/:id/show', day: d(1), views: 50 },
    ] });
    const r = await api().get('/api/preferences/home').set(authHeader(u.token));
    expect(r.body.forYou.map((i: { key: string; badge?: string }) => [i.key, i.badge])).toEqual([['perguntas', undefined], ['diario', '12 aberturas'], ['tendencias', '10 aberturas']]);
    expect(r.body.forYou[1].reason).toBe('Você usa com frequência');
  });
});

describe('GET /api/usage/my-shortcuts', () => {
  beforeEach(async () => { await resetDb(); });

  it('exige login; sem uso devolve listas vazias', async () => {
    expect((await api().get('/api/usage/my-shortcuts')).status).toBe(401);
    const u = await createUser();
    expect((await api().get('/api/usage/my-shortcuts').set(authHeader(u.token))).body).toEqual({ top: [], recent: [] });
  });

  it('devolve só telas do próprio usuário, fora Home/login/admin/avisos; top ordenada e ≤ 8, recent ≤ 6 única', async () => {
    const a = await createUser();
    const b = await createUser();
    const send = (token: string, views: { screen: string; n: number }[]) =>
      api().post('/api/usage/screens').set(authHeader(token)).send({ views });
    await send(a.token, [{ screen: '/tendencias', n: 4 }, { screen: '/diario', n: 9 }, { screen: '/', n: 50 }, { screen: '/login', n: 5 }, { screen: '/admin', n: 5 }, { screen: '/notificacoes', n: 5 }]);
    await send(b.token, [{ screen: '/relatorio', n: 100 }]);
    for (let i = 0; i < 10; i++) await send(a.token, [{ screen: `/tela-${i}`, n: 1 }]);

    const d1 = ago(1), d2 = ago(2), d3 = ago(3), d0 = ago(0);
    await prisma.screenEvent.createMany({ data: [
      { userId: a.user.id, sessionId: 'aaaaaa1', screen: '/diario', enteredAt: d1, durationMs: 1000 },
      { userId: a.user.id, sessionId: 'aaaaaa1', screen: '/diario', enteredAt: d2, durationMs: 1000 },
      { userId: a.user.id, sessionId: 'aaaaaa1', screen: '/canetas-doses', enteredAt: d3, durationMs: 1000 },
      { userId: a.user.id, sessionId: 'aaaaaa1', screen: '/', enteredAt: d0, durationMs: 1000 },
      { userId: b.user.id, sessionId: 'bbbbbb1', screen: '/relatorio', enteredAt: d0, durationMs: 1000 },
    ] });

    const r = await api().get('/api/usage/my-shortcuts').set(authHeader(a.token));
    expect(r.status).toBe(200);
    expect(r.body.top).toHaveLength(8);
    expect(r.body.top[0]).toEqual({ screen: '/diario', views: 9 });
    expect(r.body.top[1]).toEqual({ screen: '/tendencias', views: 4 });
    expect(r.body.top.some((t: { screen: string }) => ['/tela-0', '/tela-1', '/tela-2', '/tela-3', '/tela-4', '/tela-5', '/tela-6'].includes(t.screen))).toBe(true);
    expect(r.body.top.some((t: { screen: string }) => ['/', '/login', '/admin', '/notificacoes', '/relatorio'].includes(t.screen))).toBe(false);
    expect(r.body.recent).toEqual([{ screen: '/diario', lastAt: d1.toISOString() }, { screen: '/canetas-doses', lastAt: d3.toISOString() }]);

    const rb = await api().get('/api/usage/my-shortcuts').set(authHeader(b.token));
    expect(rb.body.top).toEqual([{ screen: '/relatorio', views: 100 }]);
    expect(rb.body.recent).toEqual([{ screen: '/relatorio', lastAt: d0.toISOString() }]);
  });
});
