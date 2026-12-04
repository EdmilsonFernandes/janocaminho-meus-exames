// APOIO DA CONSULTA EM JSON (portal do médico, 04/12/26): contrato validado com zod, leitura tolerante
// do JSON do modelo, regras determinísticas quando a IA falta e cache por paciente + médico.
// LLM mockado no nível do arquivo (mesmo padrão dos outros testes): nenhuma chamada externa.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { prisma } from '../src/prisma';
import { api, authHeader, resetDb, createUser, createExam, createItem, createDoctor } from './helpers';

const llm = vi.hoisted(() => ({ replies: [] as string[], calls: [] as { system: string; user: string }[], fail: false }));
vi.mock('../src/llm', () => ({
  getModel: () => 'test-model',
  getLlm: () => ({
    stream: async (req: { system?: string; messages: { content: string }[] }) => {
      llm.calls.push({ system: String(req.system ?? ''), user: String(req.messages[0]?.content ?? '') });
      if (llm.fail) throw new Error('relay 429 simulado');
      // cada chamada consome a próxima resposta; a última repete (uma IA que insiste na recusa)
      return { final: async () => ({ text: llm.replies.length > 1 ? llm.replies.shift() : llm.replies[0] ?? '' }) };
    },
  }),
}));

import {
  ASSIST_LIMITS, DoctorAssistSchema, buildFactsText, buildRulesAssist, coerceAiAssist, hasReplacementContext, looksLikeMedication, markerLists, prettyMarker,
} from '../src/analysis/doctor-assist';
import { buildCurrentHealthSummary, buildMarkerState } from '../src/analysis/health-state';

const authH = (t: string) => ({ Authorization: `Bearer ${t}` });
let crmSeq = 48100;
const nextCrm = () => `${crmSeq++}-SP`;
const itR = (n: string, f: () => Promise<void>) => it(n, { retry: 2 }, f);

/** B12 401 → 1.077 pg/mL (faixa 200–900) e LDL 148 → 102 mg/dL (faixa 0–130): o caso real do dono. */
async function seedPatient(opts: { b12Prior?: number; b12Last?: number; med?: string; profile?: string } = {}) {
  const { patient } = await createUser();
  const prior = await createExam(patient.id, { performedAt: new Date('2026-08-05T12:00:00Z'), sha: `p-${patient.id}` });
  const last = await createExam(patient.id, { performedAt: new Date('2026-11-13T12:00:00Z'), sha: `l-${patient.id}` });
  await createItem(prior.id, { name: 'Vitamina B12', nameCanonical: 'VITAMINA_B12', valueNumeric: opts.b12Prior ?? 401, unit: 'pg/mL', refLow: 200, refHigh: 900 });
  await createItem(prior.id, { name: 'Colesterol LDL', nameCanonical: 'LDL', valueNumeric: 148, unit: 'mg/dL', refLow: 0, refHigh: 130, flag: 'HIGH', isAbnormal: true });
  await createItem(last.id, { name: 'Vitamina B12', nameCanonical: 'VITAMINA_B12', valueNumeric: opts.b12Last ?? 1077, unit: 'pg/mL', refLow: 200, refHigh: 900, flag: 'HIGH', isAbnormal: true });
  await createItem(last.id, { name: 'Colesterol LDL', nameCanonical: 'LDL', valueNumeric: 102, unit: 'mg/dL', refLow: 0, refHigh: 130 });
  if (opts.med) await prisma.medication.create({ data: { patientId: patient.id, name: opts.med, active: true } });
  if (opts.profile) await prisma.patient.update({ where: { id: patient.id }, data: { clinicalProfile: opts.profile } });
  const { doctor, token } = await createDoctor({ crm: nextCrm() });
  await prisma.doctorShare.create({ data: { doctorId: doctor.id, patientId: patient.id, scopes: ['exams', 'alerts', 'summary'], active: true } });
  return { patient, doctor, token };
}

const openQuestion = (patientId: string, doctorId: string, subject: string) =>
  prisma.doctorQuestion.create({ data: { patientId, doctorId, subject, status: 'open' } });

const GOOD_JSON = {
  briefing30s: ['LDL caiu de 148 para 102 mg/dL (13/11/2026).', 'Vitamina B12 em 1.077 pg/mL, acima da faixa (13/11/2026).', 'O paciente quer saber se pode manter o remédio atual.'],
  biomarkerOverrides: [{ examName: 'VITAMINA B12', status: 'meta_atingida', reason: 'Subiu de 401 para 1.077 pg/mL em reposição.' }],
  medicalOrderSuggestions: { clinicalJustification: 'Acompanhamento do perfil lipídico.', suggestedExams: [{ name: 'Perfil lipídico', reasonTag: 'LDL 102 mg/dL em 13/11/2026' }] },
};

// Banco limpo antes de cada teste (mesmo padrão dos outros arquivos): o CRM do médico de teste é uma
// sequência que recomeça a cada execução — sem o reset, a 2ª execução isolada bateria em 409.
beforeEach(async () => { await resetDb(); llm.calls.length = 0; llm.fail = false; llm.replies = []; });

describe('doctor-assist: funções puras', () => {
  it('prettyMarker: CAIXA ALTA do laudo vira título sem estragar siglas', () => {
    expect(prettyMarker('VITAMINA B12')).toBe('Vitamina B12');
    expect(prettyMarker('COLESTEROL LDL')).toBe('Colesterol LDL');
    expect(prettyMarker('TGO (AST)')).toBe('TGO (AST)');
    expect(prettyMarker('HBA1C')).toBe('HbA1c');
    expect(prettyMarker('HEMOGLOBINA GLICADA')).toBe('HbA1c');
    expect(prettyMarker('TSH')).toBe('TSH');
    expect(prettyMarker('Ácido Úrico')).toBe('Ácido Úrico'); // já legível: intacto
    expect(prettyMarker('')).toBe('—');
  });

  it('looksLikeMedication: dose e apresentação contam; unidade de laboratório com barra não', () => {
    expect(looksLikeMedication('Tomar 50 mg ao dia')).toBe(true);
    expect(looksLikeMedication('30 comprimidos')).toBe(true);
    expect(looksLikeMedication('2.000 UI')).toBe(true);
    expect(looksLikeMedication('LDL 148 mg/dL (13/11/2026)')).toBe(false);
    expect(looksLikeMedication('Vitamina B12 1.077 pg/mL')).toBe(false);
    expect(looksLikeMedication('TFGe 72 mL/min/1,73m²')).toBe(false);
    expect(looksLikeMedication('HbA1c 8,1 %')).toBe(false);
  });

  it('hasReplacementContext: reposição de vitamina declarada conta; "suplemento"/"reposição" genérico não', () => {
    expect(hasReplacementContext(['Metilcobalamina 500 mcg'], null)).toBe(true);
    expect(hasReplacementContext([], 'Pós-bariátrica (bypass)')).toBe(true);
    expect(hasReplacementContext(['Polivitamínico'], null)).toBe(true);
    expect(hasReplacementContext(['Whey protein'], 'usa suplemento e faz reposição hormonal')).toBe(false);
    expect(hasReplacementContext([], null)).toBe(false);
  });

  it('coerceAiAssist: o que não passa é descartado sem reprovar o resto', () => {
    const allowed = new Map([['VITAMINA B12', 'Vitamina B12'], ['LDL', 'Colesterol LDL']]);
    const out = coerceAiAssist({
      briefing30s: ['**Melhorou**: LDL 148 → 102 mg/dL (13/11/2026).', 'Tomar 50 mg ao dia.', '', 'Atenção: B12 1.077 pg/mL (13/11/2026).', 'Terceira frase válida.', 'Quarta frase válida.'],
      biomarkerOverrides: [
        { examName: 'VITAMINA B12', status: 'Meta atingida', reason: 'Subiu em reposição.' },
        { examName: 'vitamina b12', status: 'melhora', reason: 'repetido' }, // repetido: sai
        { examName: 'HEMOGLOBINA', status: 'atencao', reason: 'não estava nos dados' }, // inventado: sai
        { examName: 'LDL', status: 'sic', reason: 'status desconhecido' }, // sai
        { examName: 'LDL', status: 'melhorou', reason: 'Tomar 50 mg' }, // dose: motivo sai → item sai
        { examName: 'LDL', status: 'atencao', reason: 'LDL 102 mg/dL em 13/11/2026' },
        'lixo',
      ],
      medicalOrderSuggestions: { clinicalJustification: 'Acompanhamento do perfil lipídico.', suggestedExams: [{ name: 'Perfil lipídico', reasonTag: 'LDL 102 mg/dL' }, { name: 'Perfil lipídico' }, { name: 'Tomar 50 mg' }, { examName: 'TSH', reason: 'rotina' }] },
    }, allowed);
    expect(out).not.toBeNull();
    expect(out!.briefing30s).toEqual(['Melhorou: LDL 148 → 102 mg/dL (13/11/2026).', 'Atenção: B12 1.077 pg/mL (13/11/2026).', 'Terceira frase válida.']); // o que sobra depois de 3 sai
    // frase longa é cortada no limite, sem cortar palavra no meio
    const long = coerceAiAssist({ briefing30s: ['z'.repeat(400), 'palavra '.repeat(40)] }, allowed)!;
    expect(long.briefing30s).toHaveLength(2);
    expect(long.briefing30s[0]).toBe('z'.repeat(179) + '…'); // sem espaço onde voltar: corta cheio
    expect(long.briefing30s[1].length).toBeLessThanOrEqual(ASSIST_LIMITS.briefingChars);
    expect(long.briefing30s[1].endsWith('palavra…')).toBe(true); // palavra inteira antes da reticência
    expect(out!.biomarkerOverrides).toEqual([
      { name: 'Vitamina B12', status: 'meta_atingida', reason: 'Subiu em reposição.' },
      { name: 'Colesterol LDL', status: 'atencao', reason: 'LDL 102 mg/dL em 13/11/2026' },
    ]);
    expect(out!.exams).toEqual([{ name: 'Perfil lipídico', reason: 'LDL 102 mg/dL' }, { name: 'TSH', reason: 'rotina' }]);
    expect(out!.clinicalJustification).toBe('Acompanhamento do perfil lipídico.');
  });

  it('coerceAiAssist: aceita as chaves alternativas do contrato e devolve null sem nada aproveitável', () => {
    const allowed = new Map([['VITAMINA_D', 'Vitamina D']]);
    const alt = coerceAiAssist({ briefing30s: ['Frase útil.'], biomarkerOverrides: [{ name: 'VITAMINA_D', status: 'melhora', reason: 'ok' }], suggestions: { clinicalJustification: 'J', exams: [{ name: 'Vitamina D', reason: 'r' }] } }, allowed);
    expect(alt).toEqual({ briefing30s: ['Frase útil.'], biomarkerOverrides: [{ name: 'Vitamina D', status: 'melhora', reason: 'ok' }], exams: [{ name: 'Vitamina D', reason: 'r' }], clinicalJustification: 'J' });
    expect(coerceAiAssist({ briefing30s: [], biomarkerOverrides: [], medicalOrderSuggestions: { suggestedExams: [] } }, allowed)).toBeNull();
    expect(coerceAiAssist({ briefing30s: ['Tomar 50 mg'], biomarkerOverrides: [{ examName: 'X', status: 'atencao', reason: 'y' }] }, allowed)).toBeNull();
    expect(coerceAiAssist(null, allowed)).toBeNull();
    expect(coerceAiAssist({ briefing30s: 'texto' }, allowed)).toBeNull();
  });
});

describe('doctor-assist: regras determinísticas (sem IA)', () => {
  itR('B12 subiu de 401 para 1.077: o briefing não diz que piorou; leitura de reposição com motivo; exame sugerido', async () => {
    const { patient } = await seedPatient();
    const markers = await buildMarkerState(patient.id);
    const rules = buildRulesAssist({ markers, openQuestions: [{ subject: 'Posso manter o remédio atual?' }], medNames: [], lastExamAt: new Date('2026-11-13T12:00:00Z') });

    expect(rules.briefing30s).toHaveLength(3);
    expect(rules.briefing30s[0]).toMatch(/^Melhorou ou normalizou: Colesterol LDL 148 → 102 mg\/dL \(13\/11\/2026\)\.$/);
    expect(rules.briefing30s[1]).toBe('Atenção agora: 1 resultado fora da faixa — Vitamina B12 1077 pg/mL (13/11/2026).'); // sem "piorou"
    expect(rules.briefing30s[2]).toBe('Dúvidas abertas do paciente (1): “Posso manter o remédio atual?”.');
    expect(rules.briefing30s.some((b) => /piorou/i.test(b))).toBe(false);

    expect(rules.biomarkerOverrides).toEqual([{ name: 'Vitamina B12', status: 'atencao', reason: 'Subiu de 401 para 1077 pg/mL (13/11/2026); acima da faixa sem reposição registrada — confirmar se faz reposição.' }]);
    expect(rules.suggestions.exams).toEqual([{ name: 'Vitamina B12', reason: 'Fora da faixa: 1077 pg/mL (13/11/2026)' }]);
    expect(rules.suggestions.clinicalJustification).toBe('Acompanhamento de 1 resultado fora da faixa no exame de 13/11/2026.');
    // tudo dentro dos limites do contrato
    expect(DoctorAssistSchema.safeParse({ source: 'regras', ...rules, basedOn: { lastExamAt: null, openQuestions: 1, latestQuestionAt: null, examsFingerprint: 'x' }, generatedAt: new Date().toISOString(), modelUsed: null }).success).toBe(true);
  });

  itR('com reposição declarada (remédio ou pós-bariátrica) a subida vira "meta atingida" e o exame sai da lista', async () => {
    for (const opts of [{ med: 'Cianocobalamina' }, { profile: 'Pós-bariátrica, bypass gástrico' }, { b12Prior: 150, b12Last: 1077 }]) {
      const { patient } = await seedPatient(opts);
      const markers = await buildMarkerState(patient.id);
      const meds = await prisma.medication.findMany({ where: { patientId: patient.id, active: true }, select: { name: true } });
      const p = await prisma.patient.findUnique({ where: { id: patient.id } });
      const rules = buildRulesAssist({ markers, openQuestions: [], medNames: meds.map((m) => m.name), profile: p?.clinicalProfile, lastExamAt: null });
      expect(rules.biomarkerOverrides, JSON.stringify(opts)).toHaveLength(1);
      expect(rules.biomarkerOverrides[0].status, JSON.stringify(opts)).toBe('meta_atingida');
      expect(rules.suggestions.exams.some((e) => e.name === 'Vitamina B12'), JSON.stringify(opts)).toBe(false);
    }
  });

  itR('sem exame, só dúvida: resposta honesta e nunca vazia; com exame antigo, diz que não há resultado recente', async () => {
    const empty = buildRulesAssist({ markers: [], openQuestions: [], medNames: [], lastExamAt: null });
    expect(empty.briefing30s).toEqual(['Sem exames compartilhados até agora.']);
    expect(empty.suggestions).toEqual({ clinicalJustification: 'Acompanhamento clínico de rotina.', exams: [] });

    const { patient } = await createUser();
    const old = await createExam(patient.id, { performedAt: new Date('2024-02-10T12:00:00Z') });
    await createItem(old.id, { name: 'Ferritina', nameCanonical: 'FERRITINA', valueNumeric: 30, unit: 'ng/mL', refLow: 30, refHigh: 400 });
    const rules = buildRulesAssist({ markers: await buildMarkerState(patient.id), openQuestions: [], medNames: [], lastExamAt: null });
    expect(rules.briefing30s[0]).toBe('Sem resultado recente: o último exame é de 10/02/2024 (mais de 1 ano).');
    expect(rules.suggestions.exams[0]).toMatchObject({ name: 'Ferritina' });
    expect(rules.suggestions.exams[0].reason).toMatch(/^Último resultado há \d+ meses$/);
  });

  itR('as listas do auxílio são as mesmas do resumo de saúde (buildCurrentHealthSummary)', async () => {
    const { patient } = await seedPatient();
    const markers = await buildMarkerState(patient.id);
    const L = markerLists(markers);
    const snap = await buildCurrentHealthSummary(patient.id);
    expect(L.attention.map((m) => m.nameCanonical)).toEqual(snap.topAttention.map((m) => m.nameCanonical));
    expect(L.improving.map((m) => m.nameCanonical)).toEqual(snap.improving.map((m) => m.nameCanonical));
    expect(L.worsening.map((m) => m.nameCanonical)).toEqual(snap.worsening.map((m) => m.nameCanonical));
    expect(L.normalized.map((m) => m.nameCanonical)).toEqual(snap.normalized.map((m) => m.nameCanonical));
  });

  it('fatos para o modelo: entre marcadores de dado bruto, sem nome/CPF, com valores, datas, remédios e dúvidas', () => {
    const txt = buildFactsText({
      markers: [], openQuestions: [{ subject: 'Posso tomar com comida?', createdAt: new Date() }], chatTurns: ['minha visão está normal?'],
      age: 54, sex: 'male', profile: 'Hipertensão', medNames: ['Losartana'], lastExamAt: new Date('2026-11-13T12:00:00Z'),
    });
    expect(txt.startsWith('=== DADOS DO PACIENTE')).toBe(true);
    expect(txt).toContain('SEXO E IDADE: masculino, 54 anos');
    expect(txt).toContain('PERFIL CLÍNICO (texto informado pelo paciente): Hipertensão');
    expect(txt).toContain('REMÉDIOS ATIVOS (só os nomes, informados pelo paciente): Losartana');
    expect(txt).toContain('ÚLTIMO EXAME: 13/11/2026');
    expect(txt).toContain('Posso tomar com comida?');
    expect(txt).toContain('minha visão está normal?');
    expect(txt).toContain('Monte o JSON pedido a partir só destes dados.');
    expect(txt).not.toMatch(/cpf/i);
  });
});

describe('doctor-assist: rotas (POST /assist · GET /assist/latest)', () => {
  itR('IA devolve JSON limpo: source ia, contrato válido, gravado e reaproveitado sem nova chamada', async () => {
    const { patient, token } = await seedPatient({ med: 'Metilcobalamina' });
    llm.replies = [JSON.stringify(GOOD_JSON)];
    const r = await api().post(`/api/doctor/patients/${patient.id}/assist`).set(authH(token));
    expect(r.status).toBe(201);
    expect(r.body.source).toBe('ia');
    expect(r.body.briefing30s).toEqual(GOOD_JSON.briefing30s);
    expect(r.body.modelUsed).toBe('test-model');
    expect(r.body.basedOn).toMatchObject({ lastExamAt: '2026-11-13T12:00:00.000Z', openQuestions: 0, latestQuestionAt: null });
    // regras já leram a reposição declarada (meta atingida); a IA repete o mesmo marcador → não duplica
    expect(r.body.biomarkerOverrides).toEqual([{ name: 'Vitamina B12', status: 'meta_atingida', reason: expect.stringContaining('em reposição o valor alto é o esperado') }]);
    expect(r.body.suggestions).toEqual({ clinicalJustification: 'Acompanhamento do perfil lipídico.', exams: [{ name: 'Perfil lipídico', reason: 'LDL 102 mg/dL em 13/11/2026' }] });
    expect(DoctorAssistSchema.safeParse(r.body).success).toBe(true);
    expect(llm.calls).toHaveLength(1);
    // o prompt é o de médico + a tarefa em JSON; os fatos vão entre marcadores de dado bruto
    expect(llm.calls[0].system).toContain('MÉDICO responsável');
    expect(llm.calls[0].system).toContain('Nunca nomeie medicamento');
    expect(llm.calls[0].system).toContain('"briefing30s"');
    expect(llm.calls[0].system).not.toMatch(/voc[eê] n[ãa]o [eé] m[ée]dico/i);
    expect(llm.calls[0].user.startsWith('=== DADOS DO PACIENTE')).toBe(true);
    expect(llm.calls[0].user).toContain('Metilcobalamina');
    expect(llm.calls[0].user).not.toContain(patient.fullName); // nome do paciente não viaja

    // GET latest devolve o mesmo (grátis) e o POST seguinte reaproveita: nenhuma chamada nova
    const latest = await api().get(`/api/doctor/patients/${patient.id}/assist/latest`).set(authH(token));
    expect(latest.status).toBe(200);
    expect(latest.body.generatedAt).toBe(r.body.generatedAt);
    const again = await api().post(`/api/doctor/patients/${patient.id}/assist`).set(authH(token));
    expect(again.status).toBe(200);
    expect(again.body.generatedAt).toBe(r.body.generatedAt);
    expect(llm.calls).toHaveLength(1);
  });

  itR('JSON com cerca de código e texto em volta é lido; recusa vira regras e não vai para o cache', async () => {
    const { patient, token } = await seedPatient();
    llm.replies = ['Claro! Segue:\n```json\n' + JSON.stringify({ briefing30s: ['Primeira frase útil com data 13/11/2026.'], biomarkerOverrides: [], medicalOrderSuggestions: {} }) + '\n```'];
    const r = await api().post(`/api/doctor/patients/${patient.id}/assist`).set(authH(token));
    expect(r.status).toBe(201);
    expect(r.body.source).toBe('ia');
    expect(r.body.briefing30s).toEqual(['Primeira frase útil com data 13/11/2026.']);
    // sem exames sugeridos pela IA → os das regras
    expect(r.body.suggestions.exams[0].name).toBe('Vitamina B12');

    // outro paciente: a IA recusa nas duas tentativas → resposta das regras, nada gravado
    const other = await seedPatient();
    llm.replies = ['Não posso gerar este resumo, pois não sou médico.', 'Como IA, não posso ajudar com isso.'];
    const refused = await api().post(`/api/doctor/patients/${other.patient.id}/assist`).set(authH(other.token));
    expect(refused.status).toBe(201);
    expect(refused.body.source).toBe('regras');
    expect(refused.body.modelUsed).toBeNull();
    expect(refused.body.briefing30s[1]).toContain('Atenção agora');
    expect(refused.body.briefing30s.join(' ')).not.toMatch(/não posso|nao posso/);
    expect(llm.calls).toHaveLength(3); // 1 do primeiro paciente + 2 (recusa → nova tentativa)
    expect((await api().get(`/api/doctor/patients/${other.patient.id}/assist/latest`).set(authH(other.token))).status).toBe(404);
  });

  itR('IA fora do ar (erro do provedor) ou JSON que não é JSON → regras', async () => {
    const a = await seedPatient();
    llm.fail = true;
    const down = await api().post(`/api/doctor/patients/${a.patient.id}/assist`).set(authH(a.token));
    expect(down.status).toBe(201);
    expect(down.body.source).toBe('regras');
    expect(down.body.briefing30s.length).toBeGreaterThan(0);

    const b = await seedPatient();
    llm.fail = false;
    llm.replies = ['Não há dados suficientes para um briefing estruturado.'];
    const notJson = await api().post(`/api/doctor/patients/${b.patient.id}/assist`).set(authH(b.token));
    expect(notJson.body.source).toBe('regras');
    expect(notJson.body.briefing30s[0]).toContain('Melhorou ou normalizou');
  });

  itR('sem exame compartilhado a IA não é chamada e a resposta ainda é honesta', async () => {
    const { patient } = await createUser();
    const { doctor, token } = await createDoctor({ crm: nextCrm() });
    await prisma.doctorShare.create({ data: { doctorId: doctor.id, patientId: patient.id, scopes: ['exams'], active: true } });
    await openQuestion(patient.id, doctor.id, 'Quando repito o exame?');
    llm.replies = [JSON.stringify(GOOD_JSON)];
    const r = await api().post(`/api/doctor/patients/${patient.id}/assist`).set(authH(token));
    expect(r.status).toBe(201);
    expect(r.body.source).toBe('regras');
    expect(r.body.briefing30s).toEqual(['Sem exames compartilhados até agora.', 'Dúvidas abertas do paciente (1): “Quando repito o exame?”.']);
    expect(r.body.basedOn.openQuestions).toBe(1);
    expect(llm.calls).toHaveLength(0);
  });

  itR('dúvida nova invalida o cache: o POST volta a chamar a IA', async () => {
    const { patient, doctor, token } = await seedPatient();
    llm.replies = [JSON.stringify(GOOD_JSON)];
    await api().post(`/api/doctor/patients/${patient.id}/assist`).set(authH(token));
    expect((await api().get(`/api/doctor/patients/${patient.id}/assist/latest`).set(authH(token))).status).toBe(200);
    await openQuestion(patient.id, doctor.id, 'E o exame de urina?');
    expect((await api().get(`/api/doctor/patients/${patient.id}/assist/latest`).set(authH(token))).status).toBe(404); // base mudou
    const r = await api().post(`/api/doctor/patients/${patient.id}/assist`).set(authH(token));
    expect(r.status).toBe(201);
    expect(r.body.basedOn.openQuestions).toBe(1);
    expect(llm.calls).toHaveLength(2);
    expect(llm.calls[1].user).toContain('E o exame de urina?');
  });

  itR('o cache é por médico: outro médico do mesmo paciente não herda o auxílio', async () => {
    const { patient, doctor, token } = await seedPatient();
    llm.replies = [JSON.stringify(GOOD_JSON)];
    await api().post(`/api/doctor/patients/${patient.id}/assist`).set(authH(token));
    const second = await createDoctor({ crm: nextCrm() });
    await prisma.doctorShare.create({ data: { doctorId: second.doctor.id, patientId: patient.id, scopes: ['exams'], active: true } });
    expect((await api().get(`/api/doctor/patients/${patient.id}/assist/latest`).set(authH(second.token))).status).toBe(404);
    const r = await api().post(`/api/doctor/patients/${patient.id}/assist`).set(authH(second.token));
    expect(r.status).toBe(201);
    expect(llm.calls).toHaveLength(2);
    expect(await prisma.aiAnalysis.count({ where: { patientId: patient.id, type: 'SUMMARY', examId: null, userMessage: { startsWith: 'kind:assist:doctor' } } })).toBe(2);
  });

  itR('sem compartilhamento ativo → 403 nas duas rotas; sem token → 401', async () => {
    const { patient } = await createUser();
    const { token } = await createDoctor({ crm: nextCrm() });
    expect((await api().post(`/api/doctor/patients/${patient.id}/assist`).set(authH(token))).status).toBe(403);
    expect((await api().get(`/api/doctor/patients/${patient.id}/assist/latest`).set(authH(token))).status).toBe(403);
    expect((await api().post(`/api/doctor/patients/${patient.id}/assist`)).status).toBe(401);
    // paciente inexistente: não há compartilhamento → mesma resposta de sempre
    expect((await api().post(`/api/doctor/patients/nao-existe/assist`).set(authH(token))).status).toBe(403);
  });

  itR('cota do plano grátis esgotada → 402 antes de chamar a IA', async () => {
    const { patient, doctor, token } = await seedPatient();
    await prisma.doctor.update({ where: { id: doctor.id }, data: { freeUsageMonth: new Date().toISOString().slice(0, 7), freeUsageCount: 5 } });
    llm.replies = [JSON.stringify(GOOD_JSON)];
    const r = await api().post(`/api/doctor/patients/${patient.id}/assist`).set(authH(token));
    expect(r.status).toBe(402);
    expect(r.body.error).toBe('premium_required');
    expect(llm.calls).toHaveLength(0);
  });
});
