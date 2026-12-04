/**
 * doctor-soap.ts — Gera SOAP (Subjetivo/Objetivo/Avaliação/Plano) com IA pro médico.
 *
 * O médico clica "Gerar SOAP" e a IA preenche o rascunho a partir dos dados reais do
 * paciente (snapshot + risk + perfil clínico). O médico revisa/edita — não é definitivo.
 * Grátis (engajamento médico). Reusa getLlm + buildCurrentHealthSummary + latestRiskAssessment.
 */
import { prisma } from '../prisma';
import { getLlm, getModel } from '../llm';
import { DOCTOR_SYSTEM } from './system';
import { buildCurrentHealthSummary, formatSnapshotContext } from './health-state';
import { latestRiskAssessment } from './risk-service';
import { appendAiFooter } from '../utils/aiFooter';

export async function generateSoap(patientId: string): Promise<{ contentMd: string; modelUsed: string }> {
  const patient = await prisma.patient.findUnique({ where: { id: patientId } });
  if (!patient) { const err = new Error('Paciente não encontrado'); (err as any).status = 404; throw err; }

  const snapshot = await buildCurrentHealthSummary(patientId);
  if (snapshot.markers === 0) { const err = new Error('Sem exames extraídos'); (err as any).status = 400; throw err; }

  const risk = await latestRiskAssessment(patientId);
  const perfil = patient.clinicalProfile?.trim() || 'Não informado.';
  // Brief v2 (24/10): medicações ativas + alergias — dado crítico pro contexto clínico
  // do SOAP (o paciente registra no app; aqui a IA não inventa medicação).
  const [meds] = await Promise.all([
    prisma.medication.findMany({ where: { patientId, active: true }, orderBy: { createdAt: 'desc' }, take: 15, select: { name: true, dosage: true, frequency: true } }),
  ]);
  const allergies = patient.allergies?.trim() || 'Não informadas.';

  const abnormal = snapshot.topAttention.slice(0, 6).map((m) =>
    `${m.name}: ${m.latest.valueText ?? m.latest.valueNumeric ?? '—'} ${m.unit ?? ''} (ref ${m.refText ?? `${m.refLow ?? '?'}-${m.refHigh ?? '?'}`}, ${m.flag}, ${m.priority})`
  ).join('\n');

  const riskTxt = risk?.result
    ? `Risco: ${risk.result.predictedCondition} (${risk.result.riskLevel}). Findings: ${(risk.result.detectedFindings ?? []).join('; ')}.`
    : 'Sem leitura de risco.';

  const userContent =
    `Gere um SOAP (Subjetivo, Objetivo, Avaliação, Plano) em Markdown clínico para o médico, ` +
    `baseado APENAS nos dados abaixo. Tom técnico, objetivo, SEM diagnóstico definitivo, SEM prescrever.\n\n` +
    `PACIENTE: ${patient.fullName} (${patient.gender ?? 'sexo NI'}, ${patient.dateOfBirth ? Math.floor((Date.now() - new Date(patient.dateOfBirth).getTime()) / (365.25 * 86400000)) + ' anos' : 'idade NI'})\n` +
    `PERFIL CLÍNICO: ${perfil}\n` +
    `ALERGIAS: ${allergies}\n` +
    `MEDICAÇÕES EM USO (registradas no app): ${meds.length ? meds.map((m) => `${m.name}${m.dosage ? ` ${m.dosage}` : ''}${m.frequency ? ` (${m.frequency})` : ''}`).join('; ') : 'nenhuma registrada'}\n\n` +
    `VALORES ALTERADOS / EM ATENÇÃO:\n${abnormal || '(sem alterações relevantes)'}\n\n` +
    `${riskTxt}\n\n` +
    `ESTADO ATUAL + TENDÊNCIAS:\n${formatSnapshotContext(snapshot)}\n\n` +
    `Monte o SOAP em Markdown:\n` +
    `## S (Subjetivo)\n- Queixa/perfil contextualizado (1-2 linhas)\n\n` +
    `## O (Objetivo)\n- Valores alterados com referência (bullet points)\n\n` +
    `## A (Avaliação)\n- Possível interpretação clínica (linguagem de risco, SEM diagnóstico fechado)\n\n` +
    `## P (Plano)\n- Investigações sugeridas, follow-up, orientaçõs ao paciente\n\n` +
    `Máx ~300 palavras. Sem prescrever medicamentos.`;

  const s = await getLlm().stream({
    model: getModel(), maxTokens: 2000,
    system: DOCTOR_SYSTEM + '\n\nNesta tarefa você gera um SOAP para o prontuário. Use exatamente os quatro cabeçalhos pedidos (## S, ## O, ## A, ## P), com itens em lista curta; em O, um valor por linha, com o nome do exame em negrito.',
    messages: [{ role: 'user', content: userContent }] as any,
  });
  const response = await s.final();
  if (!response) throw new Error('SOAP: resposta vazia');

  // Sem o aviso educativo do paciente (diagnosticGuard): o leitor é o médico. Fica só o carimbo da Res. CFM.
  const contentMd = appendAiFooter((response.text || '').trim());
  return { contentMd, modelUsed: response.model || getModel() };
}
