import { getLlm, getModel } from '../llm';
import { withRateLimitRetry, withQuickRetry } from '../utils/retry';
import { HealthSummarySchema, type HealthSummary } from '../extraction/schemas';
import { prisma } from '../prisma';
import { HEALTH_SYSTEM, diagnosticGuard } from './system';
import { JSON_SUFFIX, extractJsonObject } from '../utils/json';
import { patientSlug, memoryDigest, appendPatientMemory, saveFullReport } from './agent-memory';
import { buildCurrentHealthSummary, formatSnapshotContext, type MarkerState, type CurrentHealthSummary } from './health-state';
import { normalizeKey } from '../utils/normalize';
import { guidelinesContext, extractSources, mergeSources } from './guidelines';
import { guidelinesEnabled } from '../utils/settings';
import { sportsContextBlocks } from './sports-context';
import { getUrgencyDetail, type UrgencyItem } from './urgency';
import { getPossibleCauses, buildCausesContext, type CausesContext } from './possibleCauses';

/**
 * ANTI-ALUCINAÇÃO (resumo): a IA só pode comentar o que está EXPLICITAMENTE nos dados
 * extraídos — nunca citar analitos/achados que não foram medidos (caso real: IA citou
 * "espermatozoide" num exame de urina de paciente feminina, analito inexistente no laudo).
 * Exportada p/ teste unitário e reuso nos dois prompts (por-exame e consolidado).
 */
export const ANTI_HALLUCINATION_RULES =
  `ANTI-ALUCINAÇÃO (OBRIGATÓRIO): NUNCA mencione analitos, condições ou achados que não estejam ` +
  `EXPLICITAMENTE nos dados extraídos do exame fornecidos no contexto. Se um valor não foi ` +
  `medido, NÃO comente sobre ele — nem como hipótese, nem como comparação.\n`;

/**
 * Contexto de GÊNERO p/ o prompt do resumo: a interpretação precisa respeitar o sexo do
 * paciente (IA generalizava achados de urina p/ contexto masculino). Vazio quando o sexo
 * não é informado (não trava o prompt). Função pura — testável isoladamente.
 */
export function genderContextText(gender?: string | null): string {
  const g = String(gender ?? '').trim().toLowerCase();
  if (['female', 'f', 'feminino', 'feminina'].includes(g)) {
    return `\nCONTEXTO DE GÊNERO: Paciente do sexo feminino — interprete achados nesse contexto clínico (não cite achados exclusivos do sexo masculino, ex.: espermatozoide, PSA).\n`;
  }
  if (['male', 'm', 'masculino', 'masculina'].includes(g)) {
    return `\nCONTEXTO DE GÊNERO: Paciente do sexo masculino — interprete achados nesse contexto clínico (não cite achados exclusivos do sexo feminino, ex.: gravidez, menopausa).\n`;
  }
  return '';
}

/**
 * PÓS-COERÇÃO (anti-alucinação): substitui os valores que a IA escreveu no comparativo pelos
 * REAIS do banco (MarkerState do snapshot). A IA só interpreta; os números vêm do DB. Previne
 * "TSH 3" quando o real é "2,75". Casa comparativo.name com marker por name/nameCanonical
 * (includes bidirecional após normalizeKey). Função PURA — testável isoladamente.
 */
export function coerceComparativo(summary: HealthSummary, markers: MarkerState[]): HealthSummary {
  if (!Array.isArray(summary.comparativo) || !summary.comparativo.length || !markers.length) return summary;
  return {
    ...summary,
    comparativo: summary.comparativo.map((c) => {
      const cn = normalizeKey(c.name ?? '');
      if (!cn) return c;
      const m = markers.find((mm) => {
        const a = normalizeKey(mm.name), b = normalizeKey(mm.nameCanonical);
        return cn === a || cn === b || (a && (a.includes(cn) || cn.includes(a))) || (b && (b.includes(cn) || cn.includes(b)));
      });
      if (m) return { ...c, atual: m.latest.valueText ?? c.atual ?? null, anterior: m.prior?.valueText ?? c.anterior ?? null };
      return c;
    }),
  };
}

/**
 * Pós-coerÇÃO ANTI-ALUCINAÇÃO DE PRAZO. A IA às vezes afirma "exame não medido há X meses"
 * olhando o histórico antigo e ignorando a medição RECENTE — mesmo quando o paciente TEM
 * outros marcadores realmente desatualizados (>12m), ela estende o prazo pra marcadores
 * recentes (ex: TGO/TGP de 12/06 viram "não medidos há 14 meses"). Por isso SEMPRE removemos
 * afirmações de PRAZO inventado ("há N meses/anos") do texto livre. A info de desatualização
 * REAL fica no comparativo estruturado (datas do DB) e na tag [DESATUALIZADO] do contexto —
 * a IA pode dizer "desatualizado" (sem prazo) mas NÃO inventar "há X meses".
 */
const STALENESS_RE = /(?:n[ãa]o\s+)?(?:foi\s+|foi\s+)?(?:medid[oa]|atualizad[oa]|desatualizad[oa]|coletad[oa]|feito|realizado|est[áa]|estava|est[áa]o)\s+h[áa]\s+(?:mais\s+de\s+)?\d+\s*(?:meses|anos|m[êe]s|ano)|h[áa]\s+(?:mais\s+de\s+)?\d+\s*(?:meses|anos|m[êe]s|ano)\s+(?:sem|que\s+n[ãa]o)/i;

export function coerceStaleness(summary: HealthSummary, _staleMarkers?: MarkerState[]): HealthSummary {
  const strip = (t: string | null | undefined): string => {
    if (!t) return '';
    return t
      .split(/(?<=[.!\n])\s+/)
      .filter((s) => !STALENESS_RE.test(s))
      .join(' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
  };
  return {
    ...summary,
    resumoGeral: strip(summary.resumoGeral),
    leituraFinal: strip(summary.leituraFinal),
    pontosAtencao: (summary.pontosAtencao ?? [])
      .map((p) => ({ ...p, detalhe: strip(p.detalhe) }))
      .filter((p) => p.titulo?.trim() && p.detalhe?.trim()),
    perguntasParaOMedico: (summary.perguntasParaOMedico ?? [])
      .map((q) => strip(typeof q === 'string' ? q : ''))
      .filter((q) => q.trim()),
  };
}

/**
 * GUARD PÓS-IA: impede que a IA apresente um marcador HISTÓRICO/DESATUALIZADO como atenção ATUAL.
 * Mesmo com o contexto rotulado ([HISTÓRICO]/[DESATUALIZADO]) e as regras de prompt, a IA às vezes
 * puxa do CONTEXTO HISTÓRICO e lista em `pontosAtencao` um marcador cuja única medição é antiga —
 * gerando o bug "TGP muito elevada" quando o único alterado é de 2018 (e há resultado normal em 2026).
 *
 * Validação ESTRUTURAL (não textual): cada `pontosAtencao.titulo` que casa (normalizeKey) com um
 * marcador do snapshot que é stale/outdated/histórico E sem versão fresca é REMOVIDO das atenções
 * atuais e reescrito como orientação de "sem medição recente" (anexado em `leituraFinal`).
 *
 * Conservador: casa só pelo `titulo`; se não casa com marcador conhecido, NÃO mexe (evita remover
 * atenções legítimas descritas com palavras próprias da IA). Função PURA — testável isoladamente.
 */
export function guardHistoricalAsCurrent(summary: HealthSummary, snapshot: CurrentHealthSummary): HealthSummary {
  const all = [...snapshot.topAttention, ...snapshot.improving, ...snapshot.worsening, ...snapshot.stale];
  if (!all.length || !Array.isArray(summary.pontosAtencao) || !summary.pontosAtencao.length) return summary;

  const keyOf = (m: MarkerState) => normalizeKey(m.nameCanonical) || normalizeKey(m.name);
  const isStale = (m: MarkerState) =>
    m.latest.stale || m.outdated || m.temporalClass === 'historico' || m.temporalClass === 'antigo' || m.temporalClass === 'desatualizado';

  const staleNames = new Set(all.filter(isStale).map(keyOf).filter(Boolean) as string[]);
  const freshNames = new Set(all.filter((m) => !isStale(m)).map(keyOf).filter(Boolean) as string[]);
  if (!staleNames.size) return summary; // nada stale → nada a corrigir

  const matches = (cn: string, set: Set<string>) =>
    !!cn && [...set].some((s) => s === cn || s.includes(cn) || cn.includes(s));

  const kept: HealthSummary['pontosAtencao'] = [];
  const cited: MarkerState[] = [];
  for (const p of summary.pontosAtencao) {
    const cn = normalizeKey(p.titulo ?? '');
    if (cn && matches(cn, staleNames) && !matches(cn, freshNames)) {
      const m = all.find((mm) => isStale(mm) && (keyOf(mm) === cn || (keyOf(mm) && (keyOf(mm).includes(cn) || cn.includes(keyOf(mm))))));
      if (m) cited.push(m);
      else kept.push(p); // não casou estruturalmente — mantém (conservador)
    } else {
      kept.push(p);
    }
  }
  if (!cited.length) return summary;

  // Reescreve os marcadores stale citados como atenção ATUAL → orientação "sem medição recente".
  const notas = cited.map((m) => {
    const ha = m.latest.ageMonths != null && m.latest.ageMonths >= 1 ? ` há cerca de ${Math.round(m.latest.ageMonths)} meses` : '';
    const val = m.latest.valueText ?? (m.latest.valueNumeric != null ? String(m.latest.valueNumeric).replace('.', ',') : '—');
    return `${m.name} (${val}${m.unit ? ' ' + m.unit : ''}, última medição${ha}) não tem medição recente, então não é possível afirmar o estado atual. Pode ser útil conversar com seu médico sobre refazer esse exame.`;
  });
  const append = `\n\nℹ️ Aviso de histórico: ${notas.join(' ')}`;
  return {
    ...summary,
    pontosAtencao: kept,
    leituraFinal: (summary.leituraFinal ?? '') + append,
  };
}

/**
 * Preenche a seção estruturada `desatualizados[]` a partir do snapshot (fonte: DB). Cada marcador
 * stale (medido há >staleMonths) vira {marcador, ultimoResultado, data, haMeses, situacao}. Mais
 * confiável que pedir à IA (que não tem as datas reais) e atende ao pedido de seção nomeada
 * "Acompanhamentos desatualizados". Função PURA — testável isoladamente.
 */
export function attachDesatualizados(summary: HealthSummary, snapshot: CurrentHealthSummary): HealthSummary {
  if (!snapshot.stale?.length) return summary;
  const fmtDate = (d: Date | null) => (d ? new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : null);
  const desatualizados = snapshot.stale.map((m) => ({
    marcador: m.name,
    ultimoResultado: m.latest.valueText ?? (m.latest.valueNumeric != null ? String(m.latest.valueNumeric).replace('.', ',') : null),
    data: fmtDate(m.latest.performedAt),
    haMeses: m.latest.ageMonths != null ? Math.round(m.latest.ageMonths) : null,
    situacao: m.flag && m.flag !== 'NORMAL' ? `alterado (${m.flag.toLowerCase()}) na última medição` : 'sem classificação de alteração no laudo',
  }));
  return { ...summary, desatualizados };
}

/**
 * Preenche `evolucao[]` a partir do snapshot.whatChanged (DB — deltas já calculados server-side).
 * Cada marcador com histórico vira {name, direcao (melhorou/piorou/estável/...), detalhe (Δ%)}.
 * Mais confiável que pedir à IA (que poderia inventar a direção/o número). Função PURA.
 */
export function attachEvolucao(summary: HealthSummary, snapshot: CurrentHealthSummary): HealthSummary {
  if (!snapshot.whatChanged?.length) return summary;
  const evolucao = snapshot.whatChanged.map((w) => ({
    name: w.name,
    direcao: w.trend,
    detalhe: w.deltaPct != null ? `${w.deltaPct > 0 ? '+' : ''}${Math.round(w.deltaPct)}%` : null,
  }));
  return { ...summary, evolucao };
}

/**
 * Preenche `antigosNormalizados[]` a partir do snapshot.normalized (DB): marcadores que eram
 * anormais no passado (priorAbnormal) e estão normais agora (!isAbnormal). Atende ao pedido de
 * seção "Alterações antigas já normalizadas" — reforço positivo + clareza de que NÃO é condição atual.
 */
export function attachAntigosNormalizados(summary: HealthSummary, snapshot: CurrentHealthSummary): HealthSummary {
  if (!snapshot.normalized?.length) return summary;
  const fmtDate = (d: Date | null) => (d ? new Date(d).toLocaleDateString('pt-BR', { month: '2-digit', year: 'numeric' }) : null);
  const antigosNormalizados = snapshot.normalized.map((m) => ({
    name: m.name,
    quando: fmtDate(m.latest.performedAt),
    detalhe: `estava alterado antes e voltou ao normal na última medição (${m.latest.valueText ?? 'valor na faixa'})`,
  }));
  return { ...summary, antigosNormalizados };
}

/**
 * TRIAGEM DE URGÊNCIA (camada 1, determinística): anexa `urgency {level, message}` ao resumo
 * com base nas regras hardcoded de analysis/urgency.ts — SEM IA decidindo. Só grava quando
 * há algo a dizer (CRITICO/ATENCAO); NORMAL/ACOMPANHAR não geram banner no front e o campo
 * fica ausente (relatórios antigos e novos convivem sem migração). Função PURA — testável.
 */
export function attachUrgency(summary: HealthSummary, items: readonly UrgencyItem[]): HealthSummary {
  if (!items.length) return summary;
  const u = getUrgencyDetail(items);
  if (u.level === 'NORMAL' || u.level === 'ACOMPANHAR') return summary;
  return { ...summary, urgency: u };
}

/** Item avaliável pelas hipóteses educacionais (compatível c/ ExamItem do Prisma). */
export interface CausesItem {
  name?: string | null;
  nameCanonical: string;
  valueNumeric?: number | null;
  refLow?: number | null;
  refHigh?: number | null;
  flag?: string | null;
  isAbnormal?: boolean | null;
}

/**
 * HIPÓTESES EDUCACIONAIS (camada 2): para cada linha do comparativo que casa com um item
 * ALTERADO, anexa `possibleCauses[]` da tabela determinística de analysis/possibleCauses.ts
 * (contextualizada pelo que o paciente declarou — treino recente/hormônio). A IA NÃO escolhe
 * as hipóteses; o front mostra o card "ℹ️ Possíveis explicações" com disclaimer. Função PURA.
 */
export function attachPossibleCauses(summary: HealthSummary, items: readonly CausesItem[], ctx: CausesContext): HealthSummary {
  if (!Array.isArray(summary.comparativo) || !summary.comparativo.length) return summary;
  const abnormal = items.filter((i) => i.isAbnormal);
  if (!abnormal.length) return summary;
  const directionOf = (i: CausesItem): 'high' | 'low' => {
    if (i.flag === 'LOW') return 'low';
    if (i.refLow != null && i.valueNumeric != null && i.valueNumeric < i.refLow) return 'low';
    return 'high';
  };
  const comparativo = summary.comparativo.map((c) => {
    const cn = normalizeKey(c.name ?? '');
    if (!cn) return c;
    // mesmo casamento do coerceComparativo: name/nameCanonical com includes bidirecional
    const item = abnormal.find((it) => {
      const a = normalizeKey(it.name ?? ''), b = normalizeKey(it.nameCanonical);
      return cn === a || cn === b || (a && (a.includes(cn) || cn.includes(a))) || (b && (b.includes(cn) || cn.includes(b)));
    });
    if (!item) return c;
    const causes = getPossibleCauses(item.nameCanonical, { ...ctx, direction: directionOf(item) });
    return causes?.length ? { ...c, possibleCauses: causes } : c;
  });
  return { ...summary, comparativo };
}

/**
 * Carrega o CONTEXTO DECLARADO pelo paciente p/ as hipóteses educacionais: SportsProfile
 * (coleta <24h pós-treino, substâncias declaradas) + medicações ativas + perfil clínico.
 * Degrada p/ contexto vazio em erro de rede/drift (nunca trava o resumo).
 */
async function loadCausesContext(patientId: string, clinicalProfile?: string | null): Promise<CausesContext> {
  const [sportsProfile, meds] = await Promise.all([
    prisma.sportsProfile
      .findUnique({ where: { patientId }, select: { active: true, collectionContext: true, declaredSubstances: true } })
      .catch(() => null),
    prisma.medication
      .findMany({ where: { patientId, active: true }, select: { name: true } })
      .catch(() => [] as { name: string }[]),
  ]);
  return buildCausesContext({ clinicalProfile, sportsProfile, medications: meds.map((m) => m.name) });
}

/**
 * CAMADA 3 — lead do prompt consolidado: âncora temporal explícita. O resumo é BASEADO no
 * exame mais recente; exames anteriores só entram como evolução. Data interpolada (nunca
 * colchete-placeholder). Função PURA — testável isoladamente.
 */
export function consolidatedLead(latestExamAt: Date | string | null): string {
  const d = latestExamAt instanceof Date ? latestExamAt : latestExamAt ? new Date(latestExamAt) : null;
  const label = d && !Number.isNaN(d.getTime())
    ? d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
    : 'data não informada pelo laboratório';
  return `Baseado no exame mais recente do paciente (${label}).`;
}

/**
 * CAMADA 3 — frescor estruturado do consolidado: anexa ao summary a data-base (exame mais
 * recente) + idade de cada marcador, tudo do DB (snapshot.recency). O front usa p/ header
 * "Baseado no exame de dd/mm/aaaa", chip "há X meses" em marcador envelhecido e banner
 * quando TUDO passa de 6m. Função PURA — testável isoladamente.
 */
export function attachRecency(summary: HealthSummary, snapshot: CurrentHealthSummary): HealthSummary {
  const r = snapshot.recency;
  if (!r) return summary;
  return {
    ...summary,
    recency: {
      baseDate: r.latestExamAt ? new Date(r.latestExamAt).toLocaleDateString('pt-BR') : null,
      allOutdated: r.allOutdated,
      markers: [...r.current, ...r.aging, ...r.historical].map((m) => ({
        name: m.name,
        nameCanonical: m.nameCanonical,
        monthsSinceLast: m.latest.monthsSinceLast ?? (m.latest.ageMonths != null ? Math.round(m.latest.ageMonths) : null),
        historical: !!m.historical,
      })),
    },
  };
}

/**
 * ATIVIDADE FÍSICA (Health Connect) como contexto de estilo de vida pro prompt da IA.
 * Médias dos últimos 30 dias de STEPS/CALORIES/DISTANCE (medições sincronizadas do
 * celular). Só retorna texto com ≥10 dias de dados — menos que isso não representa o
 * estilo de vida e o prompt fica limpo.
 *
 * Regra anti-abuso (mesma linha do perfil clínico): contextualiza, NUNCA diagnostica
 * e JAMAIS afirma causalidade ("melhorou POR CAUSA dos passos") — só correlação educativa.
 */
export async function activityContextText(patientId: string): Promise<string> {
  const since = new Date(Date.now() - 30 * 86400000);
  const rows = await prisma.measurement.findMany({
    where: { patientId, type: { in: ['STEPS', 'CALORIES', 'DISTANCE'] }, measuredAt: { gte: since } },
    select: { type: true, value: true, measuredAt: true },
  }).catch(() => []);
  if (!rows.length) return '';
  const byDay = new Map<string, { s: number; c: number; d: number }>();
  for (const r of rows) {
    const key = r.measuredAt.toISOString().slice(0, 10);
    const acc = byDay.get(key) ?? { s: 0, c: 0, d: 0 };
    if (r.type === 'STEPS') acc.s = r.value;
    if (r.type === 'CALORIES') acc.c = r.value;
    if (r.type === 'DISTANCE') acc.d = r.value;
    byDay.set(key, acc);
  }
  const days = [...byDay.values()].filter((a) => a.s > 0); // dia conta se teve passos
  if (days.length < 10) return '';
  const avg = (k: 's' | 'c' | 'd') => days.reduce((t, a) => t + a[k], 0) / days.length;
  const fmt = (n: number) => Math.round(n).toLocaleString('pt-BR');
  return `\nATIVIDADE FÍSICA (Health Connect, últimos 30 dias — CONTEXTO de estilo de vida):\n` +
    `Média de ${fmt(avg('s'))} passos/dia, ${fmt(avg('c'))} kcal/dia e ${avg('d').toFixed(1).replace('.', ',')} km/dia (${days.length} dias registrados).\n` +
    `Use como contexto ao interpretar glicose, lipídios, pressão e peso — CORRELAÇÃO EDUCATIVA apenas ("coincidiu com período de atividade alta"). ` +
    `JAMAIS afirme causalidade nem prescreva exercício como tratamento; perguntas sobre isso vão para o médico.\n`;
}

/** Resumo CONSOLIDADO: junta os últimos exames (sangue/imagem/laudo) num documento único — "segunda opinião documental". */
export async function generateConsolidatedSummary(patientId: string, audience: 'patient' | 'doctor' = 'patient'): Promise<{ summary: HealthSummary; contentMd: string; modelUsed: string; usage: any }> {
  const patient = await prisma.patient.findUnique({ where: { id: patientId } });
  if (!patient) {
    const err = new Error('Paciente não encontrado');
    (err as any).status = 404;
    throw err;
  }
  // M1/M2: snapshot ESTRUTURAL do estado de saúde. Priorização temporal = dado rotulado
  // (ESTADO ATUAL / TENDÊNCIAS / CONTEXTO HISTÓRICO), não instrução de prompt.
  // Antes: take 3 exames + "priorize o 1º". Agora: buildCurrentHealthSummary (Layer 2).
  // includeStale: se o paciente só tem exames antigos (>12m), gera mesmo assim (com caveat de
  // desatualização) em vez de travar. markers===0 agora só acontece se NÃO há NENHUM exame extraído.
  const snapshot = await buildCurrentHealthSummary(patientId, { includeStale: true });
  if (snapshot.markers === 0) {
    const err = new Error('Você ainda não tem exames lidos pelo Dr. Exame. Envie um exame (PDF ou foto) para gerar o relatório.');
    (err as any).status = 400;
    throw err;
  }

  const perfil = patient.clinicalProfile?.trim();
  const perfilText = perfil ? `\nPERFIL CLÍNICO DO PACIENTE (use para contextualizar, nunca para diagnosticar):\n${perfil}\n` : '';
  const genderText = genderContextText(patient.gender);
  // ATIVIDADE FÍSICA (Health Connect, Onda "inteligência"): média 30d de passos/calorias/km
  // como CONTEXTO de estilo de vida. Só entra no prompt com dados suficientes (≥10 dias) —
  // e a regra é explícita: correlação educativa, JAMAIS causalidade.
  const activityText = await activityContextText(patientId);
  const slug = patientSlug(patient.fullName, patientId);
  const digest = memoryDigest(slug);
  const memoryText = digest ? `\nHISTÓRICO DE ANÁLISES ANTERIORES (use como contexto; não repita):\n${digest}\n` : '';

  // Data REAL do exame mais recente interpolada no prompt: antes a instrução dizia "exames de
  // [mês/ano mais recente]" e a IA copiava o COLCHETE literal pro texto final (visto em produção:
  // "exames de [data não informada no contexto]").
  const latestExam = await prisma.exam.findFirst({ where: { patientId, status: 'EXTRACTED' }, orderBy: { performedAt: 'desc' }, select: { performedAt: true } });
  // Camada 3: âncora = exame MAIS RECENTE (data cheia dd/mm/aaaa — não só mês/ano).
  const latestDate: Date | null = latestExam?.performedAt ?? snapshot.recency?.latestExamAt ?? null;
  const latestLabel = latestDate
    ? latestDate.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
    : 'seu exame mais recente';
  const lead = consolidatedLead(latestDate);

  // CORRELAÇÕES (Fase 2): hábitos × exames detectados pelo CorrelationEngine.
  // A IA recebe a conclusão ESTRUTURADA e só humaniza — NUNCA inventa correlação.
  const { detectCorrelations } = await import('./correlation-engine');
  const correlations = await detectCorrelations(patientId).catch(() => []);
  const correlationText = correlations.length
    ? `\nCORRELAÇÕES HÁBITO-EXAME (JÁ CALCULADAS — use como contexto, NUNCA afirme causalidade):\n` +
      correlations.slice(0, 3).map((c) =>
        `- ${c.biomarker}: ${c.biomarkerFrom}→${c.biomarkerTo} (${c.biomarkerDelta > 0 ? '+' : ''}${c.biomarkerDelta}%) COINCIDIU com ${c.hcMetricLabel} ${c.hcFrom}→${c.hcTo} (${c.hcDelta > 0 ? '+' : ''}${c.hcDelta}%). Evidência: ${c.evidenceLevel} (${c.evidenceSource}). Diga "coincidiu com" ou "ocorreu no mesmo período" — NUNCA "por causa de".`
      ).join('\n') + '\n'
    : '';

  // FEATURE C — diretrizes de sociedades médicas com citação: mesmos analitos do snapshot
  // (nameCanonical dos exames recentes) casam contra knowledge/guidelines/*.md; os pontos-chave
  // entram no prompt com a instrução de citar [FONTE ANO] inline. Kill-switch: guidelines.enabled.
  // Analito fora da faixa entra antes dos normais (teto de cards); `sources` = fontes dos cards
  // injetados, que vão ao relatório mesmo se a IA não citar.
  const recentForGuidelines = await prisma.exam.findMany({
    where: { patientId, status: 'EXTRACTED' },
    orderBy: { performedAt: 'desc' },
    take: 8,
    select: { items: { select: { nameCanonical: true, isAbnormal: true } } },
  }).catch(() => []);
  const { block: guidelinesTxt, topics: guidelineTopics, sources: guidelineSources } = guidelinesContext(
    recentForGuidelines.flatMap((e) => e.items.map((i) => i.nameCanonical)),
    undefined,
    guidelinesEnabled(),
    recentForGuidelines.flatMap((e) => e.items.filter((i) => i.isAbnormal).map((i) => i.nameCanonical)),
  );
  // E3.2 (Saúde Esportiva) — addendum declarado + knowledge/sports por analito. Gate duplo
  // (flag + SportsProfile) dentro do sportsContextBlocks; off/sem perfil → '' → o prompt
  // abaixo fica BYTE-IDÊNTICO ao atual (não-regressão testada em sports-context.test.ts).
  const sports = await sportsContextBlocks(
    patientId,
    recentForGuidelines.flatMap((e) => e.items.map((i) => i.nameCanonical)),
  );

  const messages = [
    {
      role: 'user',
      content:
        (audience === 'doctor'
          ? `Atue como um assistente clínico. Produza um resumo OBJETIVO para o MÉDICO (pré-consulta) — tom clínico, direto, SEM acolhimento/parabéns. Foque em alterações relevantes e pontos a investigar na consulta.\n`
          : `Atue como um consultor de SAÚDE de alto nível. `) +
        `${lead} O contexto abaixo JÁ está organizado por RECÊNCIA em torno desse exame — use cada seção conforme seu papel:\n` +
        `- MARCADORES ATUAIS (ESTADO ATUAL) = valores do EXAME MAIS RECENTE (verdade presente; BASEIE o resumo aqui). Um exame de 2024 NÃO vale o mesmo que um de ontem.\n` +
        `- Marcador com "⚠️ última medição há X meses" (6–12m): ainda é o valor mais recente, MAS cite o aviso de frescor com o NÚMERO exato dado ("última medição há X meses — valor pode ter mudado").\n` +
        `- TENDÊNCIAS = direção (melhorou/piorou/estável/1º exame) + variação % JÁ calculada (não reinvente o número).\n` +
        `- CONTEXTO HISTÓRICO = marcadores medidos há >1 ano — NÃO é estado atual; NÃO entra no corpo principal. Use só como tendência/contexto ("dosar novamente se relevante").\n\n` +
        `REGRAS TEMPORAIS OBRIGATÓRIAS (NÃO VIOLAR):\n` +
        `- O valor ATUAL de cada marcador é o da MEDIÇÃO MAIS RECENTE. Medições antigas servem SÓ de comparação (ex.: "14,2 (↓ vs 15,1 em 03/06)") — nunca como valor de hoje.\n` +
        `- ESTADO ATUAL = SOMENTE marcadores classificados como [ATUAL] (≤6 meses) ou [RECENTE] (≤12 meses).\n` +
        `- Marcadores [HISTÓRICO] (>1 ano) ou [ANTIGO] (>3 anos): NUNCA apresentar como condição atual. Só em "Evolução" ou "Histórico relevante".\n` +
        `- Marcadores [DESATUALIZADO]: estava alterado no passado + sem medição recente. Diga "pode estar desatualizado, converse com seu médico sobre refazer" — NUNCA afirme que está alterado hoje.\n` +
        `- Se um marcador estava alterado em 2018 mas normal em 2026: o resultado ATUAL é NORMAL. Diga "houve melhora" (não "está alterado").\n` +
        `- COMECE o resumoGeral com: "${audience === 'doctor' ? `Baseado no exame mais recente (${latestLabel})` : `Baseado no seu exame mais recente (${latestLabel})`}. Exames anteriores foram usados apenas para avaliar a evolução."\n` +
        `- NUNCA escreva colchetes "[...]" no texto final — placeholder entre colchetes é bug, não estilo.\n\n` +
        `REGRAS DE PESO TEMPORAL (obrigatórias):\n` +
        `- Baseie o quadro atual no ESTADO ATUAL; use TENDÊNCIAS só pra indicar direção/mudança.\n` +
        `- NUNCA conclua tendência de marcador marcado [confiança baixa] ou [DESATUALIZADO] sem ≥2 exames recentes.\n` +
        `- Sem exame recente de um marcador? sugira refazer com o médico — não invente conclusão.\n` +
        `- PRAZOS (OBRIGATÓRIO): NUNCA escreva "não medido há X meses/anos" INVENTANDO prazo. Exceções com NÚMERO: (1) marcadores com "⚠️ última medição há X meses" no contexto — repita o número EXATO dado; (2) seção de desatualizados, quando o backend fornecer. Fora disso, não comente prazo.\n` +
        `- VALORES NUMÉRICOS (OBRIGATÓRIO): cite APENAS os números do ESTADO ATUAL/TENDÊNCIAS abaixo. NUNCA arredonde (2,75 NÃO vira "3" nem "2,8"), NUNCA estime, NUNCA invente. Se não há valor, escreva "sem dado".\n` +
        `- SEM REFERÊNCIA (OBRIGATÓRIO): marcadores rotulados [SEM REFERÊNCIA] no ESTADO ATUAL não têm faixa no laudo. NUNCA afirme "normal/alterado/melhorou/piorou" — sem faixa não há classificação. Use "depende do contexto clínico" (LDL, colesterol não-HDL — metas variam por risco cardiovascular) ou "referência não informada pelo laboratório" (demais). Tendência (se ≥2 exames comparáveis) só numérica ("aumentou/reduziu X%"), nunca juízo clínico. Sempre oriente a confirmar com o médico.\n\n` +
        ANTI_HALLUCINATION_RULES + '\n' +
        (audience === 'doctor'
          ? `PACIENTE (refira-se SEMPRE em 3ª pessoa — "O paciente ${String(patient.fullName || '').split(' ')[0] || 'o paciente'} apresenta/relata..."; NUNCA em 2ª pessoa "você/seu/sua"): ${String(patient.fullName || '').split(' ')[0] || 'paciente'}\n`
          : `PACIENTE: ${String(patient.fullName || '').split(' ')[0] || 'paciente'}\n`) +
        `Score atual: ${snapshot.score ?? '—'}/100 em ${snapshot.markers} marcador(es). Distribuição: ${JSON.stringify(snapshot.byPriority)}.\n` +
        perfilText + genderText + activityText + correlationText + '\n' + memoryText +
        (guidelinesTxt ?? '') + sports.addendum + sports.knowledge +
        `${formatSnapshotContext(snapshot)}\n\n` +
        (audience === 'doctor'
          ? `ESTILO (médico): tom clínico e objetivo; cite valores e variações reais; liste pontos a investigar na consulta; coisasBoas pode ser vazio. Sem diagnóstico definitivo. REFIRA-SE AO PACIENTE EM 3ª PESSOA ("o paciente apresenta...", "quadro do paciente"), NUNCA "você/seu/sua".\n\n`
          : `ESTILO: português simples, SEM jargão, SEM diagnóstico, SEM receitar. Cite o NOME do paciente + valores reais (ex: "Edmilson, sua glicose caiu 10%").\n\n`) +
        `Monte o JSON com:\n` +
        `- resumoGeral: visão integrada em 2-3 frases (o que está bem + o que pede atenção)\n` +
        `- comparativo (array de {name, anterior, atual, leitura, entenda}): itens alterados. "leitura" = Melhorou/Piorou/Estável/Atenção/Primeiro exame. "entenda" = UMA frase SIMPLES sobre o que é o exame.\n` +
        `- pontosAtencao (array de {titulo, detalhe}): o que requer ação AGORA\n` +
        `- coisasBoas (array de strings): o que melhorou (reforço positivo)\n` +
        `- leituraFinal: 1 parágrafo direto, amigável, com TOM HUMANO\n` +
        `- perguntasParaOMedico (array de 3-5 strings): perguntas OBJETIVAS com valores reais\n` +
        `- metasSaude (array de {analito, meta, prazo}): metas práticas\n` +
        `- interacoesMedicamentos, sugestoesNutricao, comparacaoFamiliar, disclaimer.\n` +
        JSON_SUFFIX,
    },
  ];
  let response: any;
  try {
    // withQuickRetry (dono 10/11): 3 tentativas rápidas (2s/4s) cobrindo 429 da GLM E
    // transientes de rede/stream — o usuário espera a resposta na tela, backoff longo
    // (withRateLimitRetry, 5-40s) é pra extração em background, não praqui.
    response = await withQuickRetry(async () => {
      // maxTokens 12k (era 6k): o glm-5.3 emite bloco thinking ANTES do texto — com 6k o
      // raciocínio consumia o orçamento e o JSON vinha VAZIO ("A IA não devolveu JSON.
      // Início da resposta: "). Streaming já suporta; paga-se só o que gerar.
      const s = await getLlm().stream({ model: getModel(), maxTokens: 12000, system: HEALTH_SYSTEM, messages: messages as any });
      return s.final();
    });
  } catch (e: any) {
    console.error('[IA] erro ao gerar consolidado (status/msg):', e?.status, e?.message);
    throw new Error('Não foi possível gerar agora (serviço de IA indisponível). Tente novamente em instantes.');
  }

  const text = response.text;
  const json = extractJsonObject(text);
  const z = HealthSummarySchema.safeParse(json);
  let summary = (z.success ? z.data : json) as HealthSummary;
  // PÓS-COERÇÃO (anti-alucinação): substitui os valores da IA pelos REAIS do banco (snapshot).
  // Função pura coerceComparativo — testada em health-summary.test.ts.
  summary = coerceComparativo(summary, [...snapshot.topAttention, ...snapshot.improving, ...snapshot.worsening, ...snapshot.stale]);
  summary = coerceStaleness(summary, snapshot.stale); // remove prazos inventados se nada está desatualizado
  summary = guardHistoricalAsCurrent(summary, snapshot); // IA não pode listar marcador só histórico como atenção ATUAL
  summary = sanitizePlaceholders(summary) as HealthSummary; // remove "[...não informada...]" que a IA copiou do template
  summary = attachDesatualizados(summary, snapshot); // seção estruturada de desatualizados (fonte: DB, confiável)
  summary = attachEvolucao(summary, snapshot); // seção de evolução (direção + Δ% do DB)
  summary = attachAntigosNormalizados(summary, snapshot); // seção de alterações antigas normalizadas
  summary = attachRecency(summary, snapshot); // Camada 3: frescor (data-base + idade por marcador, do DB)
  // TRIAGEM DE URGÊNCIA (camada 1, determinística): regras hardcoded sobre o valor MAIS
  // RECENTE de cada analito (exames dos últimos 12 meses em ordem desc + dedup por
  // nameCanonical). Sem IA no caminho — banner do front lê `summary.urgency`.
  const urgencyExams = await prisma.exam.findMany({
    where: { patientId, status: 'EXTRACTED', performedAt: { gte: new Date(Date.now() - 365 * 86400000) } },
    orderBy: { performedAt: 'desc' },
    select: { items: { select: { nameCanonical: true, name: true, valueNumeric: true, refLow: true, refHigh: true, flag: true, isAbnormal: true } } },
  }).catch(() => [] as { items: Array<UrgencyItem & CausesItem> }[]);
  const seenCanon = new Set<string>();
  const urgencyItems: Array<UrgencyItem & CausesItem> = [];
  for (const e of urgencyExams) {
    for (const it of e.items) {
      if (seenCanon.has(it.nameCanonical)) continue;
      seenCanon.add(it.nameCanonical);
      urgencyItems.push(it);
    }
  }
  summary = attachUrgency(summary, urgencyItems);
  // HIPÓTESES EDUCACIONAIS (camada 2): tabela determinística por analito alterado (última
  // medição de 12m — mesma base do urgency acima), contextualizada pelo declarado do paciente.
  summary = attachPossibleCauses(summary, urgencyItems, await loadCausesContext(patientId, perfil));
  // FEATURE C — fontes: as dos cards de diretriz injetados no prompt (determinístico) + o parse
  // determinístico do texto BRUTO da IA (antes de qualquer coerção — as citações [FONTE ANO] vêm
  // inline no texto/JSON). Sobrescreve qualquer campo `sources` que o modelo inventou sozinho.
  const citedSources = extractSources(text, [...guidelineTopics, ...sports.topics]);
  summary = { ...summary, sources: mergeSources(guidelineSources, citedSources) };
  let contentMd = renderSummaryMd(summary);
  contentMd = diagnosticGuard(contentMd).text;
  appendPatientMemory(slug, `Relatório consolidado (${snapshot.markers} marcadores)`,
    `${summary.resumoGeral ?? ''}\nPontos de atenção: ${(summary.pontosAtencao ?? []).map((p) => p.titulo).join('; ')}\nPerguntas p/ médico: ${(summary.perguntasParaOMedico ?? []).join('; ')}`);
  // Persiste o relatório COMPLETO em .md (não se perde; pode ser relido sem regenerar)
  saveFullReport(slug, `Relatório consolidado (${snapshot.markers} marcadores)`, contentMd);
  return { summary, contentMd, modelUsed: response.model, usage: response.usage };
}

/** PÓS-FILTRO anti-placeholder (visto em produção): a IA copiou literalmente o template
 * "exames de [mês/ano mais recente]" → "[data não informada no contexto]" para o texto final.
 * O prompt agora interpola a data real, mas este guard varre qualquer colchete com cara de
 * template dos campos de texto antes de persistir/exibir. */
const PLACEHOLDER_RX = /\[[^\]\n]{0,80}(?:não informad|mês\s*\/\s*ano|mes\/ano|mais recente|contexto|indefinid|desconhecid|placeholder|todo|xxx)[^\]\n]{0,40}\]/gi;

function scrubString(s: string): string {
  return s.replace(PLACEHOLDER_RX, '').replace(/[ \t]{2,}/g, ' ').replace(/\s+([.,;!?])/g, '$1').trim();
}

/** Deep-scrub de placeholders em todos os strings do summary (recursivo em objetos/arrays). */
export function sanitizePlaceholders<T>(value: T): T {
  if (typeof value === 'string') return scrubString(value) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => sanitizePlaceholders(v)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = sanitizePlaceholders(v);
    return out as T;
  }
  return value;
}

/** Carrega o exame + itens + paciente (para o perfil clínico). */
export async function loadExamContext(examId: string) {
  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    include: { items: { orderBy: { name: 'asc' } }, patient: true },
  });
  if (!exam) {
    const err = new Error('Exame não encontrado');
    (err as any).status = 404;
    throw err;
  }
  return exam;
}

/** Busca o exame anterior (mesmo paciente, já extraído) para servir de comparação. */
async function loadPriorExam(patientId: string, currentId: string) {
  return prisma.exam.findFirst({
    where: { patientId, status: 'EXTRACTED', id: { not: currentId } },
    orderBy: { performedAt: 'desc' },
    include: { items: true },
  });
}

/** Gera o resumo de saúde (não-diagnóstico) estilo "comparativo anterior x atual". */
export async function generateHealthSummary(examId: string): Promise<{ summary: HealthSummary; contentMd: string; modelUsed: string; usage: any }> {
  const exam = await loadExamContext(examId);
  const prior = await loadPriorExam(exam.patientId, exam.id);

  // Memória do agente: lê o histórico de análises anteriores do paciente (continuidade + economia de token)
  const slug = patientSlug(exam.patient.fullName, exam.patient.id);
  const digest = memoryDigest(slug);
  const memoryText = digest
    ? `\nHISTÓRICO DE ANÁLISES ANTERIORES DESTE PACIENTE (use como contexto p/ manter coerência; não repita):\n${digest}\n`
    : '';

  const priorMap = new Map<string, string>();
  for (const it of prior?.items ?? []) {
    if (it.valueText) priorMap.set(it.nameCanonical, it.valueText);
  }

  // itens atuais enriquecidos com o valor anterior (quando há), prontos p/ o comparativo
  const comparativoInput = exam.items.map((i) => ({
    name: i.name,
    atual: i.valueText ?? null,
    anterior: priorMap.get(i.nameCanonical) ?? null,
    ref: i.refText ?? [i.refLow, i.refHigh].filter((x) => x != null).join(' a '),
    flag: i.flag,
  }));
  const foraDaFaixa = exam.items.filter((i) => i.isAbnormal).map((i) => ({ name: i.name, atual: i.valueText, ref: i.refText, flag: i.flag }));

  const profile = exam.patient.clinicalProfile?.trim();
  const profileText = profile
    ? `\nPERFIL CLÍNICO DO PACIENTE (use para contextualizar, nunca para diagnosticar):\n${profile}\n`
    : '';
  const genderText = genderContextText(exam.patient.gender);

  // FEATURE C — diretrizes com citação: analitos DESTE exame (nameCanonical) contra os
  // cards de knowledge/guidelines/*.md. Kill-switch: AppSetting guidelines.enabled.
  // Analito fora da faixa entra antes dos normais; `sources` = fontes dos cards injetados.
  const { block: guidelinesTxt, topics: guidelineTopics, sources: guidelineSources } = guidelinesContext(
    exam.items.map((i) => i.nameCanonical),
    undefined,
    guidelinesEnabled(),
    exam.items.filter((i) => i.isAbnormal).map((i) => i.nameCanonical),
  );
  // E3.2 — idem consolidado: addendum + knowledge esportivo deste exame (gate no helper).
  const sports = await sportsContextBlocks(exam.patientId, exam.items.map((i) => i.nameCanonical));

  const s = await withQuickRetry(() => getLlm().stream({
    model: getModel(),
    maxTokens: 12000, // idem consolidado: folga p/ thinking do glm-5.3 antes do texto
    system: HEALTH_SYSTEM,
    messages: [
      {
        role: 'user',
        content:
          `Analise o exame abaixo em português, no estilo "comparativo do atual vs. anterior".\n` +
          `PACIENTE: ${String(exam.patient?.fullName || '').split(' ')[0] || 'paciente'}\n` +
          `EXAME: ${exam.title} (tipo: ${exam.kind})` +
          (exam.performedAt ? ` — data: ${exam.performedAt.toLocaleDateString('pt-BR')}` : '') + '\n' +
          `LABORATÓRIO: ${exam.sourceLab ?? (exam.rawExtraction as any)?.sourceLab ?? 'Não identificado'}\n` +
          `MÉDICO SOLICITANTE: ${(exam.rawExtraction as any)?.requestingDoctor ?? 'Não identificado'}\n` +
          (prior ? `Exame anterior de comparação: ${prior.title} (${prior.performedAt?.toLocaleDateString('pt-BR') ?? 's/d'}).\n` : 'Não há exame anterior para comparar; use apenas o atual.\n') +
          profileText + genderText + '\n' + memoryText + (guidelinesTxt ?? '') + sports.addendum + sports.knowledge +
          `ITENS (atual x anterior x referência):\n${JSON.stringify(comparativoInput, null, 2)}\n\n` +
          `VALORES FORA DA FAIXA NO ATUAL:\n${JSON.stringify(foraDaFaixa, null, 2)}\n\n` +
          ANTI_HALLUCINATION_RULES + '\n' +
          `Monte o JSON com estas chaves:\n` +
          `- resumoGeral (string, 1-2 parágrafos)\n` +
          `- comparativo (array de {name, anterior, atual, leitura, entenda}) — "anterior" = valor do exame anterior (ou null); "leitura" = Melhorou/Piorou/Estável/Atenção; "entenda" = UMA frase curta e SIMPLES sobre o que é o exame e o que o valor significa (ex.: "Hemoglobina leva oxigênio no sangue; 13,8 está normal")\n` +
          `- pontosAtencao (array de {titulo, detalhe}) — contextualize pelo perfil clínico, sem diagnosticar\n` +
          `- coisasBoas (array de strings)\n` +
          `- leituraFinal (string, 1 parágrafo direto)\n` +
          `- perguntasParaOMedico (array de strings, 3 a 5)\n` +
          `- interacoesMedicamentos (array de {medicamento, analito, observacao}) — CRUZE cada medicação do perfil clínico com os valores alterados. Ex.: {medicamento:"testosterona", analito:"Hemoglobina", observacao:"A testosterona pode elevar hemoglobina/hematócrito"}. Se não houver medicação relevante, array vazio.\n` +
          `- sugestoesNutricao (array de strings) — sugestões alimentares EDUCATIVAS baseadas nos valores alterados. Ex.: "LDL alto: reduza carnes vermelhas e frituras; aumente aveia e azeite". 3-5 sugestões práticas.\n` +
          `- comparacaoFamiliar (string ou null) — se o perfil sugere predisposição familiar (ex.: vários com colesterol alto), comente. Se não houver dados familiares, null.\n` +
          `- metasSaude (array de {analito, meta, prazo}) — metas concretas para os próximos 3-6 meses baseadas nos valores atuais. Ex.: {analito:"LDL", meta:"Reduzir para abaixo de 100", prazo:"3 meses com dieta"}.\n` +
          `- disclaimer (string curta)` +
          JSON_SUFFIX,
      },
    ],
  })); // fecha o withQuickRetry(() => stream({...}))
  let response: any;
  try {
    response = await s.final();
  } catch (e: any) {
    console.error('[IA] erro ao gerar (status/msg):', e?.status, e?.message);
    throw new Error('Não foi possível gerar agora (serviço de IA indisponível). Tente novamente em instantes.');
  }

  const text = response.text;
  const json = extractJsonObject(text);
  const z = HealthSummarySchema.safeParse(json);
  let summary = (z.success ? z.data : json) as HealthSummary;
  // FEATURE C — fontes: as dos cards de diretriz injetados + o parse determinístico das citações
  // [FONTE ANO] que a IA escreveu no texto/JSON. Sobrescreve campo `sources` inventado pelo modelo.
  summary = { ...summary, sources: mergeSources(guidelineSources, extractSources(text, [...guidelineTopics, ...sports.topics])) };
  // TRIAGEM DE URGÊNCIA (camada 1): regras determinísticas sobre os itens DESTE exame.
  summary = attachUrgency(summary, exam.items);
  // HIPÓTESES EDUCACIONAIS (camada 2): idem consolidado, sobre os itens alterados DESTE exame.
  summary = attachPossibleCauses(summary, exam.items, await loadCausesContext(exam.patientId, profile));

  let contentMd = renderSummaryMd(summary);
  contentMd = diagnosticGuard(contentMd).text;

  appendPatientMemory(slug, `${exam.title} (${exam.performedAt ? new Date(exam.performedAt as Date).toLocaleDateString('pt-BR') : 's/d'})`,
    `${summary.resumoGeral ?? ''}\nPontos de atenção: ${(summary.pontosAtencao ?? []).map((p) => p.titulo).join('; ')}\nPerguntas p/ médico: ${(summary.perguntasParaOMedico ?? []).join('; ')}`);

  return { summary, contentMd, modelUsed: response.model, usage: response.usage };
}

/** Renderiza o resumo estruturado em Markdown legível (estilo do paciente). */
export function renderSummaryMd(s: HealthSummary): string {
  const out: string[] = [];
  // Camada 3: âncora temporal no topo — o leitor vê DE QUAL exame o relatório fala antes
  // de qualquer conclusão (um consolidado de 2024 não pode parecer "atual").
  if (s.recency?.baseDate) {
    out.push(`📅 **Baseado no exame mais recente (${s.recency.baseDate})** — exames anteriores entram só como evolução.`, '');
  }
  out.push('### Resumo geral', s.resumoGeral);

  if (s.comparativo?.length) {
    out.push('', '### Comparativo (anterior × atual)');
    for (const c of s.comparativo) {
      out.push(`- **${c.name}** — anterior: ${c.anterior ?? '—'} | atual: ${c.atual ?? '—'} → ${c.leitura ?? ''}`);
    }
  }
  if (s.pontosAtencao?.length) {
    out.push('', '### 🚩 Pontos que merecem atenção');
    s.pontosAtencao.forEach((p, i) => out.push(`${i + 1}. **${p.titulo}** — ${p.detalhe}`));
  }
  if (s.coisasBoas?.length) {
    out.push('', '### ✅ Coisas boas no exame');
    for (const b of s.coisasBoas) out.push(`- ${b}`);
  }
  out.push('', '### Leitura final', s.leituraFinal);

  if (s.perguntasParaOMedico?.length) {
    // Label neutro: no app do paciente funciona como "pontos pra levar à consulta"; no portal do
    // médico não faz sentido "levar ao médico" (ele É o médico) — "pontos para a consulta" serve aos dois.
    out.push('', '### 🩺 Pontos de atenção para a consulta');
    s.perguntasParaOMedico.forEach((q, i) => out.push(`${i + 1}. ${q}`));
  }
  if (s.evolucao?.length) {
    out.push('', '### 📈 Evolução desde os exames anteriores');
    for (const e of s.evolucao) {
      out.push(`- **${e.name}** — ${e.direcao}${e.detalhe ? ` (${e.detalhe})` : ''}`);
    }
  }
  if (s.antigosNormalizados?.length) {
    out.push('', '### ✅ Alterações antigas já normalizadas',
      '*Eram alteradas antes e voltaram ao normal — NÃO representam condição atual.*');
    for (const a of s.antigosNormalizados) {
      out.push(`- **${a.name}**${a.quando ? ` (${a.quando})` : ''} — ${a.detalhe ?? ''}`);
    }
  }
  if (s.desatualizados?.length) {
    out.push('', '### 📅 Acompanhamentos que podem estar desatualizados',
      '*Marcadores sem medição recente — converse com seu médico sobre a necessidade de refazer.*');
    for (const d of s.desatualizados) {
      const ha = d.haMeses != null ? ` há ~${d.haMeses} meses` : '';
      out.push(`- **${d.marcador}** — último: ${d.ultimoResultado ?? '—'}${d.data ? ` (${d.data}${ha})` : ''}. ${d.situacao ?? ''}`);
    }
  }
  out.push('', '---', `*${s.disclaimer || 'Análise educativa. Leve ao seu médico para interpretação clínica.'}*`);
  return out.join('\n');
}
