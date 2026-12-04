/**
 * risk-action-plan.ts — "Plano de ação do Dr. Exame" (ALAVANCA DE CRÉDITOS).
 *
 * O RiskCard (grátis) mostra a LEITURA de risco (camada de regras). Aqui geramos o
 * PLANO DE AÇÃO em linguagem natural via GLM — o upsell que consome créditos.
 *
 * Segurança (igual ao health-summary.ts): o GLM é EXPLICADOR. Os findings do último
 * RiskAssessment entram como FATO decidido pelas regras; a IA só redige próximos passos
 * concretos (hábitos, quando refazer, o que perguntar ao médico). Proibido diagnosticar,
 * receitar ou inventar valores. Pós-filtro diagnosticGuard + HEALTH_SYSTEM.
 *
 * Porta o build_glm_prompt do risk-ml (Python) pra TS.
 *
 * 04/12/26 — público 'doctor' (pré-consulta no portal do médico) usa a instrução de MÉDICO
 * (DOCTOR_SYSTEM, em analysis/system.ts) por meio de callDoctorDraft. Com o prompt do paciente
 * ("você não é médico…") o modelo recusava ("Não posso montar um plano de conduta…") e a recusa
 * virava o rascunho da anotação. Agora: recusa → nova tentativa → se insistir, 502 e nada é salvo;
 * o texto do médico não passa pelo filtro de frase de diagnóstico do paciente nem ganha o aviso
 * leigo (o carimbo da Res. CFM 2.454/2026 é posto pela rota). O público 'patient' NÃO muda em nada.
 */
import { prisma } from '../prisma';
import { getLlm, getModel } from '../llm';
import { HEALTH_SYSTEM, diagnosticGuard } from './system';
import { MEDICAL_DISCLAIMER } from './risk-rules';
import { knowledgeFor } from './knowledge';
import { AiRefusalError, callDoctorDraft, type DoctorDraft } from './doctor-system';

const PLAN_SYSTEM =
  HEALTH_SYSTEM +
  '\n\nNesta tarefa você escreve um PLANO DE AÇÃO EDUCATIVO a partir de achados de risco JÁ DECIDIDOS pelo sistema (não inferir novos). ' +
  'Estruture em Markdown curto, prático e não-alarmista. NÃO repita diagnósticos, NÃO prescreva. ' +
  'Foque em: o que o paciente pode fazer (hábitos/prevenção), quando refazer exames, e perguntas concretas para o médico. ' +
  'IMPORTANTE: devolva o Markdown DIRETAMENTE no corpo da resposta — NÃO envolva o texto em bloco de código (três crases ```); escreva o conteúdo normalmente, começando direto pelos cabeçalhos (###, **negrito**, listas).';

/** Tarefa do plano para o médico; a instrução-base é a DOCTOR_SYSTEM (postas por callDoctorDraft). */
const DOCTOR_PLAN_TASK =
  'Nesta tarefa você escreve um PLANO DE ACOMPANHAMENTO para o médico, a partir de achados de risco JÁ CALCULADOS pelo sistema (não inferir novos). ' +
  'Use os cabeçalhos pedidos, em Markdown curto, com itens em lista. ' +
  'Devolva o Markdown DIRETAMENTE — NÃO envolva em bloco de código (três crases); comece direto pelo primeiro cabeçalho.';

export interface ActionResult {
  contentMd: string;
  modelUsed: string;
  usage: any;
  basedOn: { conditionKey: string; riskLevel: string; findingsCount: number; assessmentId: string; knowledgeUsed: boolean };
}

/** Rascunho do plano para o MÉDICO. Recusa persistente sobe como AiRefusalError (502); erro do
 *  provedor vira a mensagem amigável de sempre. */
async function doctorPlanDraft(userContent: string): Promise<DoctorDraft> {
  try {
    return await callDoctorDraft({ user: userContent, taskInstruction: DOCTOR_PLAN_TASK });
  } catch (e: any) {
    if (e instanceof AiRefusalError) throw e; // 502: a rota responde e não salva nada
    console.error('[risk-action-plan] erro GLM:', e?.status, e?.message);
    throw new Error('Não foi possível gerar o plano agora (serviço de IA). Tente novamente em instantes.');
  }
}

/** Gera o plano de ação baseado no último RiskAssessment do paciente.
 *  audience='doctor' → plano de CONDUTA CLÍNICA (tom técnico pro médico); 'patient' → educativo leigo. */
export async function generateActionPlan(patientId: string, audience: 'patient' | 'doctor' = 'patient'): Promise<ActionResult> {
  const last = await prisma.riskAssessment.findFirst({
    where: { patientId },
    orderBy: { createdAt: 'desc' },
  });
  if (!last) {
    const err = new Error('Gere sua leitura de risco antes de pedir o plano de ação.');
    (err as any).status = 409;
    throw err;
  }

  const findings = (last.findings as any[]) ?? [];
  const facts = findings.length
    ? findings.map((f) => `- ${f.namePt ?? f.name_pt}: ${f.value} ${f.unit ?? ''} → ${f.finding}`).join('\n')
    : '- (sem alterações relevantes nos marcadores analisados)';

  // RAG: injeta o card de conhecimento clínico curado da condição (deixa a IA mais rica/consistente).
  const kb = knowledgeFor(last.conditionKey);

  const isDoctor = audience === 'doctor';
  const userContent =
    (isDoctor
      ? `Escreva um PLANO DE CONDUTA CLÍNICA em português, para o MÉDICO (pré-consulta), baseado APENAS nestes achados de risco já calculados pelo sistema. Tom clínico, técnico e objetivo — foque em conduta: investigação complementar, diferenciais, follow-up.\n\n`
      : `Escreva um PLANO DE AÇÃO em português, para o paciente, baseado APENAS nestes achados de risco já calculados pelo sistema.\n\n`) +
    `CONDIÇÃO: ${last.conditionLabel}\n` +
    `NÍVEL DE RISCO: ${last.riskLevel}\n` +
    `ACHADOS (use só estes como fato — não invente outros):\n${facts}\n\n` +
    (kb ? `BASE DE CONHECIMENTO CLÍNICO (use como referência factual; NÃO invente além do que está aqui):\n${kb}\n\n` : '') +
    (isDoctor
      ? `Monte em Markdown CLÍNICO (sem prescrever, sem diagnóstico fechado, máx ~250 palavras):\n` +
        `## Contexto\n- achados e possível significado clínico\n\n` +
        `## Investigação complementar\n- exames e diferenciais a considerar\n\n` +
        `## Seguimento\n- quando reavaliar e sinais de alerta\n\n` +
        `## Pontos para a consulta\n- o que conferir com o paciente\n`
      : `Monte o plano em Markdown com:\n` +
        `- 1 parágrafo curto de contexto (o que os achados podem indicar, em linguagem de risco/possível)\n` +
        `- "O que você pode fazer" (3 a 4 ações práticas de hábito/prevenção, educativas — sem prescrever)\n` +
        `- "Quando refazer os exames" (sugestão de periodicidade, se aplicável)\n` +
        `- "Perguntas para levar ao médico" (2 a 4 perguntas objetivas)\n` +
        `- Feche sempre reforçando que é educativo e não substitui consulta.\n` +
        `Máx. ~250 palavras. Tom calmo e respeitoso.`);

  const basedOn = { conditionKey: last.conditionKey, riskLevel: last.riskLevel, findingsCount: findings.length, assessmentId: last.id, knowledgeUsed: !!kb };

  if (isDoctor) {
    // Sem o filtro nem o aviso do paciente: o texto é rascunho para médico (o rodapé da Res. CFM vai na rota).
    const draft = await doctorPlanDraft(userContent);
    return { contentMd: draft.text, modelUsed: draft.model, usage: draft.usage, basedOn };
  }

  let response: any;
  try {
    const s = await getLlm().stream({
      model: getModel(),
      maxTokens: 2000,
      system: PLAN_SYSTEM, // o plano do médico retorna antes, com a instrução própria (callDoctorDraft)
      messages: [{ role: 'user', content: userContent }],
    });
    response = await s.final();
  } catch (e: any) {
    console.error('[risk-action-plan] erro GLM:', e?.status, e?.message);
    throw new Error('Não foi possível gerar o plano agora (serviço de IA). Tente novamente em instantes.');
  }

  const raw = response.text;
  // Paciente: filtro de frase de diagnóstico + aviso educativo, como sempre.
  const contentMd = diagnosticGuard(raw).text + `\n\n*${MEDICAL_DISCLAIMER}*`;

  return {
    contentMd,
    modelUsed: response.model,
    usage: response.usage,
    basedOn,
  };
}
