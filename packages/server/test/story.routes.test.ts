// E2E do GET /api/patients/:id/story?lens=week|month|year — "História da saúde" em 3 lentes.
// Contrato: analysis/story.ts. Cobre: auth/posse, lente inválida, lente padrão, disponível/indisponível
// com fixture real (diário, medição, Health Connect, exame), todo fato com data, mês que cai no
// anterior quando o corrente ainda não tem história, e grátis (nenhum crédito/IA).
//
// O banco de teste (meus_exames_test) é compartilhado com as outras frentes rodando em paralelo: um
// TRUNCATE alheio pode deadlockar (40P01) uma escrita/leitura daqui. A instrução abortada faz
// rollback, então `db()`/`getStory()` repetem só nesse erro — no CI (um processo) nunca dispara.
import { describe, it, expect, beforeEach } from 'vitest';
import { api, authHeader, resetDb, createUser, createPatient, createExam, getUserCredits, mintToken } from './helpers';
import { prisma } from '../src/prisma';
import { lastBrDays } from '../src/analysis/daily-log-utils';
import { monthWindow, dayKeyOf, USER_TZ, STORY_ROUTES } from '../src/analysis/story';

const DAY = 86_400_000;
const now = () => new Date();
const iso = (d: Date) => d.toISOString();
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const labelOf = (key: string) => `${MONTHS[Number(key.slice(5, 7)) - 1].charAt(0).toUpperCase()}${MONTHS[Number(key.slice(5, 7)) - 1].slice(1)} de ${key.slice(0, 4)}`;

const isDeadlock = (e: unknown): boolean => /40P01|deadlock detected/i.test(String((e as Error)?.message ?? e));
/** Repete só em deadlock do banco compartilhado (a instrução abortou — reexecutar é seguro). */
async function db<T>(fn: () => Promise<T>, attempts = 5): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await fn(); }
    catch (e) { if (!isDeadlock(e) || i >= attempts) throw e; await new Promise((r) => setTimeout(r, 150 * i)); }
  }
}
const getStory = (token: string, patientId: string, lens?: string) =>
  db(() => api().get(`/api/patients/${patientId}/story${lens ? `?lens=${lens}` : ''}`).set(authHeader(token)));

describe('GET /patients/:id/story — auth e contrato', () => {
  beforeEach(async () => { await resetDb(); });

  it('sem token → 401', async () => {
    const r = await api().get('/api/patients/qualquer/story?lens=week');
    expect(r.status).toBe(401);
  });

  it('paciente de outro usuário → 403 (mesma posse do panorama)', async () => {
    const a = await createUser();
    const b = await createUser();
    const r = await getStory(a.token, b.patient.id, 'week');
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('Paciente não pertence ao usuário');
  });

  it('lente fora de week|month|year → 400; sem lente = week', async () => {
    const u = await createUser();
    const bad = await getStory(u.token, u.patient.id, 'decade');
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain('Lente inválida');
    const dflt = await getStory(u.token, u.patient.id);
    expect(dflt.status).toBe(200);
    expect(dflt.body.lens).toBe('week');
  });

  it('paciente novo: lente padrão indisponível, com motivo e o convite — nada inventado', async () => {
    const u = await createUser();
    const r = await getStory(u.token, u.patient.id);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ patientId: u.patient.id, lens: 'week', available: false, reason: 'Sem registros esta semana — nada de errado nisso.' });
    expect(iso(new Date(r.body.generatedAt))).toBe(r.body.generatedAt);
    expect(Object.keys(r.body).sort()).toEqual(['available', 'cards', 'generatedAt', 'lens', 'patientId', 'period', 'reason']);
    expect(r.body.cards).toHaveLength(1);
    expect(r.body.cards[0]).toMatchObject({ id: 'week_empty', kind: 'empty', tone: 'neutral', action: { label: 'Registrar peso', route: STORY_ROUTES.weight } });
    expect(r.body.period.from).toBeTruthy();
    expect(r.body.period.label).toBeTruthy();
    // as outras duas também respondem 200 com motivo (sem exame, sem medição)
    const m = await getStory(u.token, u.patient.id, 'month');
    expect(m.body).toMatchObject({ lens: 'month', available: false });
    expect(m.body.cards[0].action).toEqual({ label: 'Enviar exame novo', route: STORY_ROUTES.examCreate });
    const y = await getStory(u.token, u.patient.id, 'year');
    expect(y.body).toMatchObject({ lens: 'year', available: false, reason: 'Nenhum exame organizado em ' + now().getFullYear() + ' até agora.' });
    expect(y.body.cards[0].action.route).toBe(STORY_ROUTES.examCreate);
  });

  it('dependente do mesmo usuário também abre (posse pelo dono)', async () => {
    const u = await createUser();
    const dep = await createPatient(u.user.id, { fullName: 'Dependente Story' });
    const r = await getStory(u.token, dep.id, 'month');
    expect(r.status).toBe(200);
    expect(r.body.patientId).toBe(dep.id);
  });
});

describe('GET /patients/:id/story — lentes com dado', () => {
  beforeEach(async () => { await resetDb(); });

  it('semana: 3 registros abrem; sono vs. semana anterior, peso com data, diário; grátis', async () => {
    const u = await createUser({ credits: 100 });
    const pid = u.patient.id;
    const t = Date.now(); // um só relógio: as datas das fixtures têm que bater com as esperadas
    const [d2, d1] = lastBrDays(3);
    await db(() => prisma.dailyLog.createMany({ data: [
      { patientId: pid, date: new Date(`${d2}T12:00:00.000Z`), mood: 4, energy: 4, symptoms: [] },
      { patientId: pid, date: new Date(`${d1}T12:00:00.000Z`), mood: 3, energy: 3, symptoms: ['DOR_CABECA'] },
    ] }));
    const wAt = new Date(t - 2 * 3600_000);
    const wBefore = new Date(t - 10 * DAY);
    await db(() => prisma.measurement.createMany({ data: [
      { patientId: pid, type: 'WEIGHT', value: 81.1, unit: 'kg', measuredAt: wAt },
      { patientId: pid, type: 'WEIGHT', value: 81.5, unit: 'kg', measuredAt: wBefore },
    ] }));
    // Health Connect pelo endpoint real: semana anterior 400 min de sono, esta semana 430 min
    const days = lastBrDays(14).map((date, i) => ({ date, steps: i < 7 ? 6000 : 7000, hr: 70, exerciseMin: 20, sleepMin: i < 7 ? 400 : 430 }));
    const sync = await db(() => api().post('/api/measurements/activity-sync').set(authHeader(u.token)).send({ patientId: pid, days }));
    expect(sync.status).toBe(201);

    const r = await getStory(u.token, pid, 'week');
    expect(r.status).toBe(200);
    const b = r.body;
    expect(b.available).toBe(true);
    expect(b.reason).toBeNull();
    expect(b.cards.map((c: { id: string }) => c.id)).toEqual(['week_summary', 'week_sleep', 'week_steps', 'week_weight', 'week_diary']);
    expect(b.cards[0].title).toBe('Semana estável');
    expect(b.cards[0].text).toBe('sono +30 min por noite, passos +1.000 por dia, 1 dia sem sintomas, peso -0,4 kg.');
    const sleep = b.cards[1];
    expect(sleep.facts.find((f: { label: string }) => f.label === 'Média da semana').value).toBe('7 h 10');
    expect(sleep.facts.find((f: { label: string }) => f.label === 'Semana anterior').value).toBe('6 h 40');
    expect(sleep.series).toHaveLength(7);
    // todo fato com data tem ISO válido
    for (const c of b.cards) for (const f of c.facts ?? []) if (f.date != null) expect(iso(new Date(f.date))).toBe(f.date);
    const weight = b.cards[3];
    expect(weight.facts[0]).toEqual({ label: 'Medição anterior', value: '81,5 kg', date: iso(wBefore) });
    expect(weight.facts[1]).toEqual({ label: 'Último registro', value: '81,1 kg', date: iso(wAt) });
    expect(weight.series.map((p: { v: number }) => p.v)).toEqual([81.5, 81.1]);
    expect(b.cards[4].facts).toEqual(expect.arrayContaining([{ label: 'Dias registrados', value: '2', date: `${d1}T12:00:00.000Z` }, { label: 'Dor de cabeça', value: '1 dia' }]));
    expect(b.period.from).toBeTruthy();
    expect(dayKeyOf(new Date(b.period.from), USER_TZ)).toBe(lastBrDays(7)[0]);

    // grátis: nenhum crédito mexido, nenhum uso de IA
    expect(await db(() => getUserCredits(u.user.id))).toBe(100);
    expect(await db(() => prisma.creditTransaction.count({ where: { userId: u.user.id } }))).toBe(0);
    expect(await db(() => prisma.aiUsageLog.count({ where: { userId: u.user.id } }))).toBe(0);
  });

  it('semana com 2 registros: indisponível, diz quanto falta, sem bronca', async () => {
    const u = await createUser();
    const [d1] = lastBrDays(2);
    await db(() => prisma.dailyLog.create({ data: { patientId: u.patient.id, date: new Date(`${d1}T12:00:00.000Z`), mood: 3 } }));
    await db(() => prisma.measurement.create({ data: { patientId: u.patient.id, type: 'WEIGHT', value: 80, unit: 'kg', measuredAt: new Date(now().getTime() - 3600_000) } }));
    const r = await getStory(u.token, u.patient.id, 'week');
    expect(r.body.available).toBe(false);
    expect(r.body.reason).toBe('2 registros esta semana — com 3 a semana ganha um resumo.');
    expect(r.body.cards[0].text).toContain('Quase lá');
  });

  it('mês: sem nada no mês corrente, conta o anterior quando ele tem exame (o rótulo diz o mês)', async () => {
    const u = await createUser();
    const pid = u.patient.id;
    const prev = monthWindow(now(), 1);
    const performedAt = new Date(prev.from.getTime() + 12 * DAY);
    const exam = await createExam(pid, { title: 'Painel de novembro', performedAt });
    await db(() => prisma.exam.update({ where: { id: exam.id }, data: { createdAt: new Date(prev.from.getTime() + 13 * DAY) } }));
    const r = await getStory(u.token, pid, 'month');
    expect(r.status).toBe(200);
    expect(r.body.available).toBe(true);
    expect(r.body.period.label).toBe(labelOf(prev.key));
    expect(r.body.cards.map((c: { id: string }) => c.id)).toEqual(['month_summary', 'month_exams']);
    expect(r.body.cards[1].facts[0]).toEqual({ label: 'Painel de novembro', value: 'exame coletado', date: iso(performedAt) });
  });

  it('mês corrente com 3 medições: rótulo "até hoje", linha do peso e pressão', async () => {
    const u = await createUser();
    const pid = u.patient.id;
    const cur = monthWindow(now(), 0);
    const base = Math.max(cur.from.getTime() + 60_000, now().getTime() - 3 * DAY);
    await db(() => prisma.measurement.createMany({ data: [
      { patientId: pid, type: 'WEIGHT', value: 82, unit: 'kg', measuredAt: new Date(base) },
      { patientId: pid, type: 'WEIGHT', value: 81.5, unit: 'kg', measuredAt: new Date(base + 60_000) },
      { patientId: pid, type: 'BLOOD_PRESSURE', value: 120, valueSecondary: 76, unit: 'mmHg', measuredAt: new Date(base + 120_000) },
    ] }));
    const r = await getStory(u.token, pid, 'month');
    expect(r.body.available).toBe(true);
    expect(r.body.period.label).toBe(`${labelOf(cur.key)} · até hoje`);
    expect(r.body.cards.map((c: { id: string }) => c.id)).toEqual(['month_summary', 'month_weight', 'month_bp']);
    expect(r.body.cards[0].text).toContain('3 medições');
    expect(r.body.cards[1].facts.find((f: { label: string }) => f.label === 'Variação').value).toBe('-0,5 kg');
    expect(r.body.cards[2].facts[0]).toMatchObject({ label: 'Última aferição', value: '120/76 mmHg' });
  });

  it('ano: 2 exames organizados abrem a retrospectiva (voltou à faixa pelo health-state, levar ao médico); exame de outra pessoa fica fora', async () => {
    const u = await createUser();
    const pid = u.patient.id;
    const recent = new Date(now().getTime() - 20 * DAY);
    const latest = new Date(now().getTime() - 5 * DAY);
    const a = await createExam(pid, { title: 'Hemograma A', performedAt: recent });
    const b = await createExam(pid, { title: 'Painel B', performedAt: latest });
    await db(() => prisma.examItem.createMany({ data: [
      { examId: a.id, name: 'TSH', nameCanonical: 'TSH', valueNumeric: 6.5, valueText: '6.5', unit: 'mUI/L', refLow: 0.4, refHigh: 4, flag: 'HIGH', isAbnormal: true, extractedPage: 1 },
      { examId: a.id, name: 'LDL', nameCanonical: 'LDL', valueNumeric: 170, valueText: '170', unit: 'mg/dL', refLow: 0, refHigh: 130, flag: 'HIGH', isAbnormal: true, extractedPage: 1 },
    ] }));
    await db(() => prisma.examItem.createMany({ data: [
      { examId: b.id, name: 'TSH', nameCanonical: 'TSH', valueNumeric: 2.1, valueText: '2.1', unit: 'mUI/L', refLow: 0.4, refHigh: 4, extractedPage: 1 },
      { examId: b.id, name: 'LDL', nameCanonical: 'LDL', valueNumeric: 165, valueText: '165', unit: 'mg/dL', refLow: 0, refHigh: 130, flag: 'HIGH', isAbnormal: true, extractedPage: 1 },
    ] }));
    // exame de OUTRA pessoa (CPF divergente), o mais recente, com um valor absurdo
    const c = await createExam(pid, { title: 'Exame de outra pessoa', performedAt: new Date(now().getTime() - DAY) });
    await db(() => prisma.examItem.create({ data: { examId: c.id, name: 'GLICEMIA', nameCanonical: 'GLICEMIA', valueNumeric: 999, valueText: '999', unit: 'mg/dL', refLow: 70, refHigh: 100, flag: 'CRITICAL', isAbnormal: true, extractedPage: 1 } }));
    await db(() => prisma.exam.update({ where: { id: c.id }, data: { rawExtraction: { identityMatch: { method: 'cpf', cpfMatch: false } } } }));

    const r = await getStory(u.token, pid, 'year');
    expect(r.status).toBe(200);
    const b2 = r.body;
    expect(b2.available).toBe(true);
    expect(b2.period.label).toMatch(/^\d{4}( · até hoje)?$/);
    expect(b2.cards.map((c: { id: string }) => c.id)).toEqual(['year_retro', 'year_improved', 'year_followup', 'year_share']);
    expect(b2.cards[0].text).toBe('Você organizou 2 exames este ano. 1 marcador voltou à faixa de referência: TSH.');
    // os 2 que mais melhoraram (réguas do health-state): TSH (−67%) antes de LDL (170 → 165, mais perto da faixa);
    // a data é a da ÚLTIMA medição de cada um
    expect(b2.cards[1].facts).toEqual([
      { label: 'TSH', value: '6.5 → 2.1 mUI/L', date: iso(latest) },
      { label: 'LDL', value: '170 → 165 mg/dL', date: iso(latest) },
    ]);
    expect(b2.cards[2].facts).toEqual([{ label: 'LDL', value: '165 mg/dL · acima da faixa', date: iso(latest) }]);
    expect(b2.cards[2].action).toEqual({ label: 'Ver valores alterados', route: STORY_ROUTES.altered });
    const share = b2.cards[3];
    expect(share.action.label).toBe('Copiar resumo do ano');
    expect(share.action.copyText).toContain('Marcadores que voltaram à faixa neste ano: TSH');
    expect(share.action.copyText).not.toContain('999'); // CPF divergente fora de tudo
    expect(share.action.route).toBeUndefined();
  });

  it('ano com 1 exame só: indisponível; token de outra conta continua 403', async () => {
    const u = await createUser();
    const other = await createUser();
    await createExam(u.patient.id, { performedAt: new Date(now().getTime() - 30 * DAY) });
    const r = await getStory(u.token, u.patient.id, 'year');
    expect(r.body.available).toBe(false);
    expect(r.body.cards[0].action.route).toBe(STORY_ROUTES.examCreate);
    expect((await getStory(u.token, u.patient.id, 'year')).status).toBe(200);
    expect((await db(() => api().get(`/api/patients/${u.patient.id}/story?lens=year`).set(authHeader(mintToken(other.user.id))))).status).toBe(403);
  });
});
