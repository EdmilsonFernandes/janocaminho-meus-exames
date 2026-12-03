/**
 * PLACAR DE SAÚDE HONESTO (frente SCORE, 03/12/26) — integração com banco.
 * REGRA INEGOCIÁVEL: a conta do NÚMERO não muda — buildCurrentHealthSummary devolve o mesmo
 * `score` de sempre (Math.round(normal / total * 100)) em caso COM alterados. O que entra:
 * `scoreMood` (rótulo com trava) e `pillars` (4 áreas), lidos do banco (measurements, perfil,
 * body_compositions) e expostos por GET /patients/:id/health-summary.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { api, authHeader, resetDb, createUser, createExam, createItem } from './helpers';
import { prisma } from '../src/prisma';
import { buildCurrentHealthSummary } from '../src/analysis/health-state';
import type { HealthPillar } from '@meus-exames/shared';

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const pillarOf = (list: HealthPillar[] | undefined, key: HealthPillar['key']) => list!.find((p) => p.key === key)!;

/** 19 marcadores claramente dentro da faixa (longe das bordas → priority 'normal'). */
const NORMALS: [string, number, number, number, string][] = [
  ['HEMOGLOBINA', 14, 13, 17, 'g/dL'], ['HEMATOCRITO', 44, 36, 46, '%'], ['HEMACIAS', 4.8, 4.0, 5.4, '10⁶/µL'],
  ['VCM', 90, 80, 96, 'fL'], ['HCM', 30, 27, 33, 'pg'], ['CHCM', 33, 32, 36, 'g/dL'], ['RDW', 13, 11.5, 14.5, '%'],
  ['LEUCOCITOS', 7000, 4000, 11000, '/µL'], ['NEUTROFILOS', 4000, 1500, 7000, '/µL'], ['LINFOCITOS', 2500, 1000, 4000, '/µL'],
  ['MONOCITOS', 400, 200, 900, '/µL'], ['EOSINOFILOS', 200, 20, 500, '/µL'], ['BASOFILOS', 50, 10, 200, '/µL'],
  ['PLAQUETAS', 250000, 150000, 450000, '/µL'], ['CREATININA', 0.9, 0.6, 1.2, 'mg/dL'], ['UREIA', 30, 15, 45, 'mg/dL'],
  ['ACIDO_URICO', 4.5, 2.6, 7.2, 'mg/dL'], ['TGO', 25, 7, 40, 'U/L'], ['TGP', 28, 7, 45, 'U/L'],
];
async function seedPanel(examId: string) {
  for (const [name, value, refLow, refHigh, unit] of NORMALS) {
    await createItem(examId, { name, nameCanonical: name, valueNumeric: value, unit, refLow, refHigh, flag: 'NORMAL', isAbnormal: false });
  }
}

describe('health-score: a conta do número NÃO muda; o rótulo ganha trava', () => {
  beforeEach(async () => { await resetDb(); });

  it('19 normais + HbA1c 9,2% → score continua 95 (mesma fórmula) e o rótulo diz o valor importante', async () => {
    const { patient } = await createUser();
    const exam = await createExam(patient.id, { performedAt: ago(30) });
    await seedPanel(exam.id);
    await createItem(exam.id, { name: 'Hemoglobina glicada', nameCanonical: 'HEMOGLOBINA_GLICADA', valueNumeric: 9.2, unit: '%', refLow: 4, refHigh: 6, flag: 'HIGH', isAbnormal: true });

    const s = await buildCurrentHealthSummary(patient.id);
    // NÚMERO intacto: % de marcadores na faixa, deduzido por marcador, só < 12 meses.
    expect(s.byPriority).toEqual({ normal: 19, leve: 0, moderada: 0, importante: 1 });
    expect(s.markers).toBe(20);
    expect(s.score).toBe(95);
    expect(s.score).toBe(Math.round((s.byPriority.normal / s.markers) * 100));
    // RÓTULO com trava: nunca "Em ótima forma" com valor importante em aberto.
    expect(s.scoreMood).toEqual({ label: 'Atenção: 1 valor importante fora da faixa', tone: 'warning', locked: true });
    // 4 áreas, cada uma dizendo de quando é o dado.
    expect(s.pillars!.map((p) => p.key)).toEqual(['exams', 'heart', 'body', 'routine']);
    expect(pillarOf(s.pillars, 'exams')).toMatchObject({ status: 'ready', score: 95, date: isoDay(ago(30)) });
    expect(pillarOf(s.pillars, 'heart')).toMatchObject({ status: 'partial' }); // só a HbA1c cardíaca está presente
    expect(pillarOf(s.pillars, 'heart').detail).toContain('HbA1c');
    expect(pillarOf(s.pillars, 'body')).toMatchObject({ status: 'no_data', score: null, date: null }); // nunca pesou
    expect(pillarOf(s.pillars, 'routine')).toMatchObject({ status: 'no_data', score: null, date: null }); // sem relógio
    // os campos existentes continuam lá
    expect(s.topAttention).toHaveLength(1);
    expect(s.availability?.healthScore.status).toBe('ready');
    expect(s.recency?.current).toHaveLength(20);
  });

  it('caso com alterados mistos: score igual à fórmula de sempre (leve continua valendo como "fora")', async () => {
    const { patient } = await createUser();
    const exam = await createExam(patient.id, { performedAt: ago(10) });
    await seedPanel(exam.id);
    // Glicose 110 (70–99): (110−99)/29 = 0,38 → moderada | TSH 7 (0,4–4): 0,93 → moderada | Ferritina 350 (30–300): 0,19 → leve
    await createItem(exam.id, { nameCanonical: 'GLICEMIA', name: 'Glicose', valueNumeric: 110, unit: 'mg/dL', refLow: 70, refHigh: 99, flag: 'HIGH', isAbnormal: true });
    await createItem(exam.id, { nameCanonical: 'TSH', name: 'TSH', valueNumeric: 7, unit: 'µUI/mL', refLow: 0.4, refHigh: 4, flag: 'HIGH', isAbnormal: true });
    await createItem(exam.id, { nameCanonical: 'FERRITINA', name: 'Ferritina', valueNumeric: 350, unit: 'ng/mL', refLow: 30, refHigh: 300, flag: 'HIGH', isAbnormal: true });

    const s = await buildCurrentHealthSummary(patient.id);
    expect(s.byPriority).toEqual({ normal: 19, leve: 1, moderada: 2, importante: 0 });
    expect(s.markers).toBe(22);
    expect(s.score).toBe(Math.round((19 / 22) * 100)); // 86 — leve NÃO conta como normal (como sempre)
    expect(s.score).toBe(86);
    expect(s.scoreMood).toEqual({ label: 'Bom caminho, com pontos de atenção', tone: 'info', locked: true });
    expect(pillarOf(s.pillars, 'exams').score).toBe(s.score);
  });

  it('valor urgente (potássio 6,5 — moderada pela faixa, CRÍTICO pela urgência) vence o rótulo', async () => {
    const { patient } = await createUser();
    const exam = await createExam(patient.id, { performedAt: ago(5) });
    await seedPanel(exam.id);
    await createItem(exam.id, { nameCanonical: 'POTASSIO', name: 'Potássio', valueNumeric: 6.5, unit: 'mEq/L', refLow: 3.5, refHigh: 5.1, flag: 'HIGH', isAbnormal: true });
    const s = await buildCurrentHealthSummary(patient.id);
    expect(s.byPriority.moderada).toBe(1);
    expect(s.score).toBe(95);
    expect(s.scoreMood).toEqual({ label: 'Há um valor que pede avaliação médica', tone: 'critical', locked: true });
  });

  it('tudo normal → o rótulo de sempre, sem trava', async () => {
    const { patient } = await createUser();
    const exam = await createExam(patient.id, { performedAt: ago(5) });
    await seedPanel(exam.id);
    const s = await buildCurrentHealthSummary(patient.id);
    expect(s.score).toBe(100);
    expect(s.scoreMood).toEqual({ label: 'Em ótima forma', tone: 'success', locked: false });
  });
});

describe('health-score: as 4 áreas lidas do banco', () => {
  beforeEach(async () => { await resetDb(); });

  it('peso + altura → IMC; 3 medidas de pressão fora da meta contam; sono e passos com 15 dias → média; 4 de 4 áreas', async () => {
    const { patient, token } = await createUser();
    await prisma.patient.update({ where: { id: patient.id }, data: { heightCm: 175, dateOfBirth: new Date('1986-05-01T00:00:00Z') } });
    const exam = await createExam(patient.id, { performedAt: ago(20) });
    await createItem(exam.id, { nameCanonical: 'HDL', name: 'HDL', valueNumeric: 55, unit: 'mg/dL', refLow: 40, refHigh: 130, flag: 'NORMAL', isAbnormal: false });
    await createItem(exam.id, { nameCanonical: 'LDL', name: 'LDL', valueNumeric: 110, unit: 'mg/dL', refLow: 0, refHigh: 130, flag: 'NORMAL', isAbnormal: false });
    const weightAt = ago(4);
    await prisma.measurement.create({ data: { patientId: patient.id, type: 'WEIGHT', value: 80, unit: 'kg', measuredAt: weightAt } });
    // value = sistólica, valueSecondary = diastólica; uma por dia.
    for (const [i, [sys, dia]] of [[135, 86], [138, 88], [140, 90]].entries()) {
      await prisma.measurement.create({ data: { patientId: patient.id, type: 'BLOOD_PRESSURE', value: sys, valueSecondary: dia, unit: 'mmHg', measuredAt: ago(2 + i * 3) } });
    }
    for (let i = 0; i < 15; i++) {
      await prisma.measurement.create({ data: { patientId: patient.id, type: 'STEPS', value: 7000, unit: 'passos', measuredAt: ago(1 + i), note: 'Health Connect' } });
      await prisma.measurement.create({ data: { patientId: patient.id, type: 'SLEEP_MINUTES', value: 480, unit: 'min', measuredAt: ago(1 + i), note: 'Health Connect' } });
    }

    const s = await buildCurrentHealthSummary(patient.id);
    expect(s.score).toBe(100);
    expect(pillarOf(s.pillars, 'exams')).toMatchObject({ status: 'ready', score: 100, date: isoDay(ago(20)) });
    // Coração: HDL em faixa + LDL em faixa + pressão média 138×88 (fora da meta 130×85) → 2 de 3 = 67
    const heart = pillarOf(s.pillars, 'heart');
    expect(heart).toMatchObject({ status: 'ready', score: 67, date: isoDay(ago(2)) });
    expect(heart.detail).toContain('Pressão média em casa 138×88 mmHg (3 medidas');
    // Corpo: 80 kg / 1,75 m = IMC 26,1 → 70
    expect(pillarOf(s.pillars, 'body')).toMatchObject({ status: 'ready', score: 70, date: isoDay(weightAt) });
    expect(pillarOf(s.pillars, 'body').detail).toContain('IMC 26,1');
    // Rotina: 8 h (100) e 7.000 passos (100) em 15 dias → 100
    expect(pillarOf(s.pillars, 'routine')).toMatchObject({ status: 'ready', score: 100, date: isoDay(ago(1)) });

    // Rota (cache do resumo) expõe os campos novos; tudo sobrevive ao JSON.
    const r = await api().get(`/api/patients/${patient.id}/health-summary`).set(authHeader(token));
    expect(r.status).toBe(200);
    expect(r.body.scoreMood).toEqual({ label: 'Em ótima forma', tone: 'success', locked: false });
    expect(r.body.pillars).toHaveLength(4);
    expect(r.body.pillars.map((p: HealthPillar) => [p.key, p.status, p.score])).toEqual([
      ['exams', 'ready', 100], ['heart', 'ready', 67], ['body', 'ready', 70], ['routine', 'ready', 100],
    ]);
    for (const p of r.body.pillars) expect(typeof p.date).toBe('string');
  });

  it('bioimpedância recente com gordura na faixa do aparelho: Corpo fica parcial (IMC alto não dá nota); menor de 18 → sem dados', async () => {
    const { patient } = await createUser();
    await prisma.patient.update({ where: { id: patient.id }, data: { heightCm: 175, dateOfBirth: new Date('1986-05-01T00:00:00Z'), gender: 'male' } });
    await prisma.measurement.create({ data: { patientId: patient.id, type: 'WEIGHT', value: 88, unit: 'kg', measuredAt: ago(3) } });
    const fatAt = ago(30);
    await prisma.bodyComposition.create({
      data: {
        patientId: patient.id, measuredAt: fatAt, source: 'INBODY_QR', deviceBrand: 'InBody', deviceModel: '270',
        weightKg: 88, heightCm: 175, bodyFatPct: 14.5, fatMassKg: 12.8, skeletalMuscleKg: 38, fatFreeMassKg: 75.2,
        ranges: { weightKg: [61.5, 83.3], fatMassKg: [8.8, 17.4], bodyWaterL: [49.2, 60.2], proteinKg: [13.3, 16.3], mineralKg: [4.6, 5.6] },
      },
    });
    const s = await buildCurrentHealthSummary(patient.id);
    expect(pillarOf(s.pillars, 'body')).toMatchObject({ status: 'partial', score: null, date: isoDay(fatAt) });
    expect(pillarOf(s.pillars, 'body').detail).toBe('Gordura corporal 14,5% em faixa (referência por sexo e idade) — o IMC não distingue músculo de gordura.');

    // Dependente de 12 anos com peso registrado: IMC infantil não se calcula aqui.
    const user = await prisma.patient.findUnique({ where: { id: patient.id }, select: { ownerId: true } });
    const kid = await prisma.patient.create({ data: { ownerId: user!.ownerId, fullName: 'Filho', relationship: 'Filho', dateOfBirth: new Date('2014-03-10T00:00:00Z'), identityLockedAt: new Date() } });
    await prisma.measurement.create({ data: { patientId: kid.id, type: 'WEIGHT', value: 40, unit: 'kg', measuredAt: ago(2) } });
    const ks = await buildCurrentHealthSummary(kid.id);
    expect(ks.score).toBeNull();
    expect(ks.scoreMood).toEqual({ label: 'Sem dados por enquanto', tone: 'info', locked: false });
    expect(pillarOf(ks.pillars, 'body')).toMatchObject({ status: 'no_data', score: null, date: isoDay(ago(2)) });
    expect(pillarOf(ks.pillars, 'body').detail).toContain('Menor de 18 anos');
  });

  it('sem exame nenhum: score null, rótulo de sem dados, Exames/Coração sem dados e o resumo não quebra', async () => {
    const { patient } = await createUser();
    const s = await buildCurrentHealthSummary(patient.id);
    expect(s.score).toBeNull();
    expect(s.scoreMood).toEqual({ label: 'Sem dados por enquanto', tone: 'info', locked: false });
    expect(s.pillars!.map((p) => p.status)).toEqual(['no_data', 'no_data', 'no_data', 'no_data']);
  });
});
