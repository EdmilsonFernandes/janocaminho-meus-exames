// CRUZAMENTOS LABORATORIAIS EM PRODUÇÃO (03/12/26) — as 7 regras clínicas existiam (cross-insights.ts)
// mas só rodavam em teste: ninguém as chamava. Agora: (1) GET /exams/:id/cross-insights alimenta a
// tela do exame; (2) notifyExamCrossInsight é o gatilho pós-extração, 1× por assinatura.
import { describe, it, expect, beforeEach } from 'vitest';
import { api, authHeader, resetDb, createUser, createExam, createItem } from './helpers';
import { prisma } from '../src/prisma';
import { evaluateCrossInsights, flattenCrossInsights, notifyExamCrossInsight, examCrossInsights } from '../src/analysis/cross-insights';

describe('flattenCrossInsights — lista plana com assinatura (pura)', () => {
  it('sem cruzamento → []; com principal + secundário → 2 itens, crítico primeiro, cada um assinado', () => {
    const none = evaluateCrossInsights([{ name: 'Hemoglobina', valueNumeric: 14.2 }]);
    expect(flattenCrossInsights(none)).toEqual([]);

    const both = evaluateCrossInsights(
      [
        { name: 'CK', valueNumeric: 1200, refHigh: 190 }, { name: 'TGO', valueNumeric: 120, refHigh: 40 },
        { name: 'GGT', valueNumeric: 25, refHigh: 50 }, { name: 'TGP', valueNumeric: 50, refHigh: 45 },
        { name: 'Plaquetas', valueNumeric: 150 },
      ],
      { ageYears: 47 },
    );
    const items = flattenCrossInsights(both);
    expect(items.map((i) => i.insight_id)).toEqual(['fib4_elevado', 'musculo_vs_figado']);
    expect(items.every((i) => i.signature && i.signature.startsWith(i.insight_id))).toBe(true);
    expect(flattenCrossInsights(null)).toEqual([]);
  });
});

describe('GET /api/exams/:id/cross-insights — tela do exame', () => {
  beforeEach(async () => { await resetDb(); });

  it('exame sem itens → { items: [] } (200, nunca 500)', async () => {
    const u = await createUser();
    const exam = await createExam(u.patient.id);
    const r = await api().get(`/api/exams/${exam.id}/cross-insights`).set(authHeader(u.token));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ items: [] });
  });

  it('itens que casam regra → item com métricas, resumo e pergunta ao médico', async () => {
    const u = await createUser();
    const exam = await createExam(u.patient.id);
    // HOMA-IR = (90 × 18) / 405 = 4.0 > 2.7
    await createItem(exam.id, { name: 'Glicemia de Jejum', nameCanonical: 'GLICEMIA_DE_JEJUM', valueNumeric: 90, unit: 'mg/dL', refLow: 70, refHigh: 99 });
    await createItem(exam.id, { name: 'Insulina', nameCanonical: 'INSULINA', valueNumeric: 18, unit: 'µUI/mL', refLow: 2, refHigh: 25 });
    const r = await api().get(`/api/exams/${exam.id}/cross-insights`).set(authHeader(u.token));
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(1);
    const it = r.body.items[0];
    expect(it.insight_id).toBe('homa_ir_elevado');
    expect(it.has_cross_insight).toBe(true);
    expect(it.calculated_indexes.homa_ir).toBe(4);
    expect(it.doctor_question).toContain('Doutor');
    expect(it.signature).toMatch(/^homa_ir_elevado_/);
  });

  it('contexto do paciente conta: FIB-4 só dispara com idade (dateOfBirth)', async () => {
    const u = await createUser();
    await prisma.patient.update({ where: { id: u.patient.id }, data: { dateOfBirth: new Date('1979-06-01T00:00:00Z') } });
    const exam = await createExam(u.patient.id);
    await createItem(exam.id, { name: 'TGO', nameCanonical: 'TGO', valueNumeric: 80, unit: 'U/L' });
    await createItem(exam.id, { name: 'TGP', nameCanonical: 'TGP', valueNumeric: 64, unit: 'U/L' });
    await createItem(exam.id, { name: 'Plaquetas', nameCanonical: 'PLAQUETAS', valueNumeric: 150, unit: 'mil/mm³' });
    const r = await api().get(`/api/exams/${exam.id}/cross-insights`).set(authHeader(u.token));
    expect(r.body.items.map((i: any) => i.insight_id)).toEqual(['fib4_elevado']);
    expect(r.body.items[0].severity).toBe('critical');
  });

  it('exame de OUTRO usuário → 404 (dono only)', async () => {
    const dono = await createUser();
    const outro = await createUser();
    const exam = await createExam(dono.patient.id);
    const r = await api().get(`/api/exams/${exam.id}/cross-insights`).set(authHeader(outro.token));
    expect(r.status).toBe(404);
    expect(await examCrossInsights('exame-inexistente')).toEqual([]);
  });

  it('regra 07 (hematócrito) dispara com reposição hormonal DECLARADA (medicação); creatina não conta', async () => {
    const u = await createUser();
    await prisma.patient.update({ where: { id: u.patient.id }, data: { gender: 'male' } });
    const exam = await createExam(u.patient.id);
    await createItem(exam.id, { name: 'Hematócrito', nameCanonical: 'HEMATOCRITO', valueNumeric: 54.5, unit: '%', refLow: 40, refHigh: 52, flag: 'HIGH', isAbnormal: true });
    await prisma.medication.create({ data: { patientId: u.patient.id, name: 'Creatina monohidratada', active: true } });
    // Só creatina: não é reposição hormonal → nenhum cruzamento
    expect((await api().get(`/api/exams/${exam.id}/cross-insights`).set(authHeader(u.token))).body.items).toEqual([]);

    await prisma.medication.create({ data: { patientId: u.patient.id, name: '[Hormônio] Undecilato de testosterona', active: true } });
    const r = await api().get(`/api/exams/${exam.id}/cross-insights`).set(authHeader(u.token));
    expect(r.body.items.map((i: any) => i.insight_id)).toEqual(['viscosidade_trt']);
    expect(r.body.items[0].doctor_question).toContain('54.5');
  });
});

describe('notifyExamCrossInsight — gatilho pós-extração (1× por assinatura)', () => {
  beforeEach(async () => { await resetDb(); });

  async function examComHoma(userId: string) {
    const exam = await createExam((await prisma.patient.findFirstOrThrow({ where: { ownerId: userId } })).id);
    await createItem(exam.id, { name: 'Glicemia de Jejum', nameCanonical: 'GLICEMIA_DE_JEJUM', valueNumeric: 90, unit: 'mg/dL' });
    await createItem(exam.id, { name: 'Insulina', nameCanonical: 'INSULINA', valueNumeric: 18, unit: 'µUI/mL' });
    return exam;
  }

  it('avisa 1× com type cross_insight + assinatura + rota; repetir o mesmo resultado não reenvia', async () => {
    const u = await createUser();
    const exam = await examComHoma(u.user.id);
    expect(await notifyExamCrossInsight(u.user.id, exam.id)).toBe(true);
    // Outro registro de exame com os MESMOS valores → mesma assinatura → silêncio (anti-spam).
    expect(await notifyExamCrossInsight(u.user.id, (await examComHoma(u.user.id)).id)).toBe(false);

    const rows = await prisma.notification.findMany({ where: { userId: u.user.id, type: 'cross_insight' } });
    expect(rows).toHaveLength(1);
    const d = rows[0]!.data as any;
    expect(d.signature).toMatch(/^homa_ir_elevado_/);
    expect(d.route).toBe('/notificacoes'); // a folha do cruzamento abre por cima da central
    expect(typeof d.crossInsight).toBe('string');
    expect(JSON.parse(d.crossInsight).insight_id).toBe('homa_ir_elevado');
  });

  it('exame sem cruzamento não avisa; exame inexistente não lança', async () => {
    const u = await createUser();
    const exam = await createExam(u.patient.id);
    await createItem(exam.id, { name: 'Hemoglobina', nameCanonical: 'HEMOGLOBINA', valueNumeric: 14.2, unit: 'g/dL', refLow: 13, refHigh: 17 });
    expect(await notifyExamCrossInsight(u.user.id, exam.id)).toBe(false);
    expect(await notifyExamCrossInsight(u.user.id, 'não-existe')).toBe(false);
    expect(await prisma.notification.count({ where: { userId: u.user.id, type: 'cross_insight' } })).toBe(0);
  });
});
