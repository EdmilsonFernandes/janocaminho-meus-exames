// FIM DA RECUSA NO RASCUNHO DO MÉDICO (04/12/26). O SOAP e o plano de conduta (público 'doctor') passaram a
// usar o prompt de médico e a chamada com trava anti-recusa (doctor-system.ts). Aqui as funções REAIS
// rodam com o LLM mockado (o setup global entrega versões enlatadas — por isso vi.importActual), sobre
// dados de verdade no banco de teste. O público 'patient' do plano tem de continuar exatamente como era.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { prisma } from '../src/prisma';
import { api, createUser, createExam, createItem, createDoctor, resetDb } from './helpers';
import { AI_DISCLOSURE_MARK } from '../src/utils/aiFooter';
import { AI_REFUSAL_MESSAGE, AiRefusalError } from '../src/analysis/doctor-system';
import { DOC_KIND } from '../src/utils/analysisDoc';

const llm = vi.hoisted(() => ({ replies: [] as string[], calls: [] as { system: string; user: string }[], fail: false }));
vi.mock('../src/llm', () => ({
  getModel: () => 'test-model',
  getLlm: () => ({
    stream: async (req: { system?: string | string[]; messages: { content: string }[] }) => {
      llm.calls.push({ system: Array.isArray(req.system) ? req.system.join('\n') : String(req.system ?? ''), user: String(req.messages[0]?.content ?? '') });
      if (llm.fail) throw new Error('relay 429 simulado');
      return { final: async () => ({ text: llm.replies[Math.min(llm.calls.length - 1, llm.replies.length - 1)] ?? '' }) };
    },
  }),
}));

const REFUSAL = 'Não posso montar um plano de conduta clínica, pois não sou médico. Recomendo que você consulte um profissional.';
const REFUSAL_2 = 'Como uma IA, não tenho autorização para gerar este documento.';
const SOAP_OK = '## S (Subjetivo)\nPaciente em acompanhamento.\n## O (Objetivo)\nGlicemia 168 mg/dL.\n## A (Avaliação)\nAchado compatível com descontrole glicêmico.\n## P (Plano)\nRepetir glicemia em 3 meses.';
const PLAN_OK = '### Contexto objetivo\nGlicemia de jejum elevada em 13/11/2026.\n### Investigação complementar\n- Hemoglobina glicada\n### Follow-up\nReavaliar em 3 meses.';
const PATIENT_GUARD_NOTE = 'esta análise é apenas educativa e não substitui uma avaliação médica';

let real: typeof import('../src/analysis/doctor-soap') & typeof import('../src/analysis/risk-action-plan');
beforeAll(async () => {
  // funções de verdade: o setup global troca doctor-soap e risk-action-plan por versões enlatadas
  const soap = await vi.importActual<typeof import('../src/analysis/doctor-soap')>('../src/analysis/doctor-soap');
  const plan = await vi.importActual<typeof import('../src/analysis/risk-action-plan')>('../src/analysis/risk-action-plan');
  real = { ...soap, ...plan } as typeof real;
});

let crmSeq = 49300;
const nextCrm = () => `${crmSeq++}-SP`;
const authH = (t: string) => ({ Authorization: `Bearer ${t}` });

/** Paciente com glicemia 168 mg/dL (alterada) + médico com share + última avaliação de risco. */
async function setup() {
  const { patient } = await createUser();
  await createItem((await createExam(patient.id)).id, { nameCanonical: 'GLICEMIA', valueNumeric: 168, unit: 'mg/dL', refLow: 70, refHigh: 100, isAbnormal: true, flag: 'HIGH' });
  await prisma.riskAssessment.create({
    data: {
      patientId: patient.id, conditionKey: 'diabetes', conditionLabel: 'Possível risco de diabetes', riskLevel: 'high', confidence: 0.8, ruleConfidence: 'alta',
      findings: [{ key: 'glicemia', namePt: 'Glicemia de jejum', value: 168, unit: 'mg/dL', finding: 'elevada' }], snapshot: {},
    },
  });
  const { doctor, token } = await createDoctor({ crm: nextCrm() });
  await prisma.doctorShare.create({ data: { doctorId: doctor.id, patientId: patient.id, scopes: ['exams', 'alerts', 'summary'], active: true } });
  return { patientId: patient.id, token };
}

beforeEach(async () => { await resetDb(); llm.calls.length = 0; llm.fail = false; llm.replies = []; });

describe('SOAP do médico (função real) — recusa nunca vira rascunho', () => {
  it('usa o prompt de médico (não o do paciente) e carimba a Res. CFM sem o aviso leigo', async () => {
    const { patientId } = await setup();
    llm.replies = [SOAP_OK];
    const r = await real.generateSoap(patientId);
    expect(llm.calls).toHaveLength(1);
    // a base é a DOCTOR_SYSTEM dos documentos do médico (analysis/system.ts) + a tarefa do SOAP
    expect(llm.calls[0].system).toContain('APOIO À DECISÃO');
    expect(llm.calls[0].system).toContain('SOAP');
    expect(llm.calls[0].system).not.toMatch(/voc[eê] n[ãa]o [eé] m[ée]dico/i);
    expect(r.contentMd.startsWith(SOAP_OK)).toBe(true);
    expect(r.contentMd).toContain(AI_DISCLOSURE_MARK);
    // "compatível com …" é linguagem normal de prontuário: o filtro do paciente não carimba mais o texto do médico
    expect(r.contentMd).not.toContain(PATIENT_GUARD_NOTE);
    expect(r.modelUsed).toBe('test-model');
  });

  it('recusa na primeira → tenta de novo com instrução reforçada e entrega a segunda resposta', async () => {
    const { patientId } = await setup();
    llm.replies = [REFUSAL, SOAP_OK];
    const r = await real.generateSoap(patientId);
    expect(llm.calls).toHaveLength(2);
    expect(llm.calls[1].user).toContain('ATENÇÃO: a resposta anterior não atendeu');
    expect(r.contentMd).toContain('## P (Plano)');
    expect(r.contentMd).not.toMatch(/não posso|Não posso/);
  });

  it('recusa nas duas → erro 502 com a mensagem única (nada de recusa no retorno)', async () => {
    const { patientId } = await setup();
    llm.replies = [REFUSAL, REFUSAL_2];
    const err = await real.generateSoap(patientId).catch((e) => e);
    expect(err).toBeInstanceOf(AiRefusalError);
    expect((err as AiRefusalError).status).toBe(502);
    expect((err as AiRefusalError).message).toBe(AI_REFUSAL_MESSAGE);
    expect(llm.calls).toHaveLength(2);
  });

  it('erro do provedor continua subindo como erro (a rota responde 500, como antes)', async () => {
    const { patientId } = await setup();
    llm.fail = true;
    await expect(real.generateSoap(patientId)).rejects.toThrow('relay 429 simulado');
  });
});

describe('Plano de conduta do médico (função real, audience doctor)', () => {
  it('prompt de médico; texto vem sem o filtro nem o aviso do paciente (o carimbo vai na rota)', async () => {
    const { patientId } = await setup();
    llm.replies = [PLAN_OK];
    const r = await real.generateActionPlan(patientId, 'doctor');
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0].system).toContain('APOIO À DECISÃO');
    expect(llm.calls[0].system).toContain('PLANO DE ACOMPANHAMENTO');
    expect(llm.calls[0].system).not.toMatch(/voc[eê] n[ãa]o [eé] m[ée]dico/i);
    expect(r.contentMd).toBe(PLAN_OK);
    expect(r.basedOn.conditionKey).toBe('diabetes');
  });

  it('recusa → segunda tentativa; recusa persistente → 502', async () => {
    const { patientId } = await setup();
    llm.replies = [REFUSAL, PLAN_OK];
    expect((await real.generateActionPlan(patientId, 'doctor')).contentMd).toContain('Follow-up');
    expect(llm.calls).toHaveLength(2);

    llm.calls.length = 0;
    llm.replies = [REFUSAL_2, REFUSAL];
    const err = await real.generateActionPlan(patientId, 'doctor').catch((e) => e);
    expect((err as AiRefusalError).status).toBe(502);
    expect((err as AiRefusalError).message).toBe(AI_REFUSAL_MESSAGE);
  });

  it('sem avaliação de risco → 409 (como antes)', async () => {
    const { patient } = await createUser();
    const err = await real.generateActionPlan(patient.id, 'doctor').catch((e) => e);
    expect((err as any).status).toBe(409);
  });
});

describe('Plano de ação do PACIENTE — não muda em nada', () => {
  it('segue com o prompt do paciente, o filtro de diagnóstico e o aviso leigo', async () => {
    const { patientId } = await setup();
    llm.replies = ['### Contexto\nEste exame sugere diabetes.\n### O que você pode fazer\n- Mantenha acompanhamento.'];
    const r = await real.generateActionPlan(patientId, 'patient');
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0].system).toMatch(/Voc[eê] NÃO é médico/);
    expect(r.contentMd).toContain(PATIENT_GUARD_NOTE); // "sugere …" disparou o filtro do paciente, como sempre
    expect(r.contentMd).toMatch(/\*[A-Za-z].*\*$/); // disclaimer leigo no fim
    expect(r.contentMd).not.toContain(AI_DISCLOSURE_MARK);
  });

  it('resposta em branco do paciente não ganha segunda tentativa nem 502 (comportamento anterior preservado)', async () => {
    const { patientId } = await setup();
    llm.replies = [''];
    const r = await real.generateActionPlan(patientId, 'patient');
    expect(llm.calls).toHaveLength(1);
    expect(r.contentMd.startsWith('\n\n*')).toBe(true); // só o disclaimer leigo, como antes
    expect(r.contentMd).toContain('*');
  });
});

describe('Rotas: a recusa persistente vira 502 e nada é salvo (versões enlatadas do setup)', () => {
  it('POST /soap → 502 com a mensagem única; nenhum documento gravado', async () => {
    const { patientId, token } = await setup();
    const { generateSoap } = await import('../src/analysis/doctor-soap');
    vi.mocked(generateSoap).mockRejectedValueOnce(Object.assign(new Error(AI_REFUSAL_MESSAGE), { status: 502 }));
    const r = await api().post(`/api/doctor/patients/${patientId}/soap`).set(authH(token));
    expect(r.status).toBe(502);
    expect(r.body).toEqual({ error: AI_REFUSAL_MESSAGE });
    expect(await prisma.aiAnalysis.count({ where: { patientId, userMessage: DOC_KIND.SOAP } })).toBe(0);
    // a chamada seguinte volta ao normal
    expect((await api().post(`/api/doctor/patients/${patientId}/soap`).set(authH(token))).status).toBe(201);
  });

  it('POST /action-plan (médico) → 502 com a mensagem única; nenhum documento gravado', async () => {
    const { patientId, token } = await setup();
    const { generateActionPlan } = await import('../src/analysis/risk-action-plan');
    vi.mocked(generateActionPlan).mockRejectedValueOnce(Object.assign(new Error(AI_REFUSAL_MESSAGE), { status: 502 }));
    const r = await api().post(`/api/doctor/patients/${patientId}/action-plan`).set(authH(token));
    expect(r.status).toBe(502);
    expect(r.body).toEqual({ error: AI_REFUSAL_MESSAGE });
    expect(await prisma.aiAnalysis.count({ where: { patientId, userMessage: DOC_KIND.ACTION_PLAN_DOCTOR } })).toBe(0);
    // a chamada seguinte volta ao normal (200, como essa rota sempre respondeu)
    expect((await api().post(`/api/doctor/patients/${patientId}/action-plan`).set(authH(token))).status).toBe(200);
  });
});
