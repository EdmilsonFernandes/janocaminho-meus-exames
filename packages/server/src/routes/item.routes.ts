import { Router } from 'express';
import { prisma } from '../prisma';
import { FOOD_GUIDES, matchFoodGuides, foodValuesFor, toPublicGuide, type FoodMatch, type FoodValue } from '../analysis/food-guide';
import { UnsafeFoodSummaryError, foodSignature, generateFoodSummary } from '../analysis/food-summary';
import { CREDIT_COSTS, chargeCredits, refundCredits } from '../utils/credits';
import { logPaywallHit } from '../utils/paywall';
import { requireAuth, AuthedRequest, userPatientIds } from '../middleware/auth';
import { parseListParams, setListHeaders } from '../utils/list';
import { getOrCreateExplanation } from '../analysis/explain';
import { getOrCreateCompoundExplanation, UnknownCompoundError, UnsafeCompoundTextError } from '../analysis/compound-explain';
import { ageBandAt, applyPediatricRange } from '../analysis/pediatric-ranges';
import { collapseAdjacentNearDupes } from '../analysis/dedup';
import { medianRefRange } from '../utils/range';
import { reconcileScaleFlag } from '../utils/normalize';
import { isExcludedByIdentity } from '../utils/examIdentity';
import { verifyToken } from '../auth/jwt';
import { invalidateHealthSummary } from '../analysis/hs-cache';

const router = Router();

// EXPLICA um exame/analito em linguagem simples. Cache em banco (exam_knowledge) primeiro;
// só chama a IA se não tiver (ou se a versão do prompt mudou) — e então grava pra reaproveitar.
// Próximos usuários que clicarem pegam do banco, sem chamar a IA. Ver analysis/explain.ts.
//
// ⚠️ DECLARADO ANTES de `router.use(requireAuth)` com auth LEVE DUAL (paciente OU médico,
// mesmo padrão do requirePhotoToken): o conteúdo é DICIONÁRIO EDUCATIVO GLOBAL por nome —
// não expõe dado de paciente nenhum. Bug: o "?" do portal do médico mandava o token de
// PACIENTE (inexistente/expirado no dispositivo do médico) → "token inválido" (o requireAuth
// rejeita token de médico por isolamento, o que é CORTO nas rotas de dado, mas aqui sobra).
router.post('/explain', async (req, res) => {
  try {
    const auth = req.headers.authorization;
    if (!auth?.startsWith('Bearer ')) { res.status(401).json({ error: 'Não autenticado' }); return; }
    try {
      const payload: any = verifyToken(auth.slice(7));
      const ok = payload?.userId || payload?.doctorId; // paciente OU médico
      if (!ok) throw new Error('tipo');
    } catch { res.status(401).json({ error: 'Token inválido ou expirado.' }); return; }

    const name = String((req.body as any)?.name ?? '').trim();
    if (!name) { res.status(400).json({ error: 'name obrigatório' }); return; }
    const data = await getOrCreateExplanation(name);
    res.json(data);
  } catch (e: any) {
    console.error('[explain] erro:', e?.message);
    res.status(502).json({ error: 'Não consegui explicar agora. Tente novamente.' });
  }
});

router.use(requireAuth);

// EXPLICA um composto do Radar Hormonal em linguagem leiga (botão "?"). Mesmo conceito do
// /explain: banco primeiro, IA só na 1ª vez. Só aceita ids do catálogo. Ver compound-explain.ts.
router.post('/compound-explain', async (req, res) => {
  try {
    const id = String((req.body as any)?.id ?? '').trim();
    const out = await getOrCreateCompoundExplanation(id);
    res.json({ id, name: out.name, sections: out.sections });
  } catch (e: any) {
    if (e instanceof UnknownCompoundError) { res.status(404).json({ error: 'Composto não encontrado.' }); return; }
    if (!(e instanceof UnsafeCompoundTextError)) console.error('[compound-explain] erro:', e?.message);
    res.status(502).json({ error: 'Não consegui preparar esta explicação agora. Tente de novo mais tarde.' });
  }
});

// ATUALIZAR item (corrigir valor extraído — usuário corrige erro de OCR; recalc flag)
router.patch('/:id', async (req: AuthedRequest, res, next) => {
  try {
    const existing = await prisma.examItem.findUnique({ where: { id: String(req.params.id) }, include: { exam: { select: { patientId: true, performedAt: true, patient: { select: { dateOfBirth: true } } } } } });
    if (!existing) { res.status(404).json({ error: 'Item não encontrado' }); return; }
    const pids = await userPatientIds(req.userId!);
    if (!pids.includes(existing.exam.patientId)) { res.status(403).json({ error: 'Sem permissão' }); return; }
    const b = req.body ?? {};
    const valueText = b.valueText != null ? String(b.valueText) : existing.valueText;
    const valueNumeric = b.valueNumeric != null ? (b.valueNumeric === '' || b.valueNumeric == null ? null : Number(b.valueNumeric)) : existing.valueNumeric;
    const unit = b.unit != null ? (b.unit || null) : existing.unit;
    const manualRef = b.refLow != null || b.refHigh != null; // usuário digitou faixa própria — respeita
    const refLow = b.refLow != null ? (b.refLow === '' || b.refLow == null ? null : Number(b.refLow)) : existing.refLow;
    const refHigh = b.refHigh != null ? (b.refHigh === '' || b.refHigh == null ? null : Number(b.refHigh)) : existing.refHigh;
    // PEDIÁTRICO (Lote 2): mesma régua por idade da extração — quando o usuário NÃO digitou faixa
    // manual e o item é de criança, reclassifica com a banda etária (consistente com pipeline).
    let effLow = refLow; let effHigh = refHigh; let refAppliesTo = existing.refAppliesTo;
    if (!manualRef) {
      const ped = applyPediatricRange(existing.nameCanonical, refLow, refHigh, ageBandAt(existing.exam.patient?.dateOfBirth, existing.exam.performedAt));
      if (ped) { effLow = ped.low; effHigh = ped.high; refAppliesTo = ped.appliesTo; }
    }
    let flag = existing.flag; let isAbnormal = existing.isAbnormal;
    if (valueNumeric != null && effLow != null && effHigh != null) {
      // Mesmo reconcile de escala da extração (revisão 2026-07): antes a edição manual usava só
      // computeFlag (< / >) e divergia da extração — valor em escala conflitante (ex.: cálcio em
      // mg% vs ref em outra escala) ficava com flag errado persistente. reconcileScaleFlag rebaixa
      // conflitos claros a UNKNOWN (igual pipeline.ts).
      const rec = reconcileScaleFlag(valueNumeric, effLow, effHigh, unit);
      flag = rec.flag; isAbnormal = rec.isAbnormal;
    } else if (valueNumeric != null && (effLow != null || effHigh != null)) {
      // PATCH PARCIAL (auditoria 2026-08-17): só UM dos limites presente → impossível classificar.
      // Antes a flag ANTIGA sobrevivia intacta contradizendo a faixa editada — agora desclassifica.
      flag = 'UNKNOWN'; isAbnormal = false;
    }
    const updated = await prisma.examItem.update({ where: { id: String(req.params.id) }, data: { valueText, valueNumeric, unit, refLow: effLow, refHigh: effHigh, refAppliesTo, flag, isAbnormal } });
    invalidateHealthSummary(existing.exam.patientId); // edição muda score/"o que mudou" do paciente
    res.json(updated);
  } catch (e) { next(e); }
});

// SÉRIE TEMPORAL de um analito (para o gráfico de evolução)
router.get('/timeseries', async (req: AuthedRequest, res, next) => {
  try {
    const nameCanonical = String(req.query.nameCanonical ?? '');
    if (!nameCanonical) {
      res.status(400).json({ error: 'nameCanonical obrigatório' });
      return;
    }
    const pids = await userPatientIds(req.userId!);
    const patientId = req.query.patientId ? String(req.query.patientId) : undefined;
    const where: any = {
      nameCanonical,
      exam: { patientId: patientId && pids.includes(patientId) ? patientId : { in: pids } },
    };
    const rows = (await prisma.examItem.findMany({
      where,
      include: { exam: { select: { id: true, performedAt: true, title: true, createdAt: true, rawExtraction: true } } },
      orderBy: { exam: { performedAt: 'asc' } },
    })).filter((r) => !isExcludedByIdentity((r.exam as any).rawExtraction));
    // DEDUP por dia: 2 exames no mesmo dia com o mesmo analito (reenvio de arquivo, ou
    // hemograma + painel amplo sobreposto) viram 1 ponto só — keep o do exame cujo
    // upload/extração é mais recente (createdAt maior). Sem isto a curva mostra duplicados.
    const byDay = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      if (r.valueNumeric == null) continue;
      const day = r.exam.performedAt ? new Date(r.exam.performedAt).toDateString() : 's/d';
      const prev = byDay.get(day);
      if (!prev || new Date(r.exam.createdAt).getTime() > new Date(prev.exam.createdAt).getTime()) {
        byDay.set(day, r);
      }
    }
    const rawPoints = [...byDay.values()]
      .sort((a, b) => new Date(a.exam.performedAt ?? 0).getTime() - new Date(b.exam.performedAt ?? 0).getTime())
      .map((r) => ({
        examId: r.exam.id,
        performedAt: r.exam.performedAt,
        title: r.exam.title,
        valueNumeric: r.valueNumeric,
        unit: r.unit,
        method: r.method, // E2.5 — métodos diferentes bloqueiam comparação na tendência
        flag: r.flag,
        refLow: r.refLow,
        refHigh: r.refHigh,
      }));
    // DEDUP cross-day: mesma medição em 2 PDFs/datas adjacentes (ex.: TSH 05/03 + 06/03, ambos 25.7)
    // vira 1 ponto — mantém a data de coleta (mais antiga). Centralizado em analysis/dedup.
    const points = collapseAdjacentNearDupes(
      rawPoints,
      (p) => new Date(p.performedAt ?? 0).getTime(),
      (p) => p.valueNumeric ?? 0,
    );
    // Faixa de referência UNIFICADA da série (mandato do dono 2026-08-18): MEDIANA das faixas
    // dos pontos — todo o gráfico e o histórico classificam contra esta UMA faixa (labs usam
    // faixas diferentes; antes ia a do item mais recente e as linhas do histórico contradiziam
    // o header "mediana dos exames" — ex.: 12,9 "Abaixo" pela faixa 13–16.5 de um exame antigo).
    // Fallback: faixa do item mais recente quando nenhum ponto tem faixa válida.
    const latest = points[points.length - 1];
    const uni = medianRefRange(points);
    res.json({
      nameCanonical,
      unit: latest?.unit ?? null,
      refLow: uni.refLow ?? latest?.refLow ?? null,
      refHigh: uni.refHigh ?? latest?.refHigh ?? null,
      points,
    });
  } catch (e) {
    next(e);
  }
});

// NOMES DISTINTOS de analitos com valor numérico (alimenta o seletor de tendência).
// Conta pontos PÓS-DEDUP — mesmo pipeline do /timeseries (dedup por dia [maior createdAt]
// + collapseAdjacentNearDupes cross-day). Antes usávamos groupBy _count _all, que inflava
// o count com duplicatas (mesmo PDF re-enviado, cross-day, intra-doc) e ficava divergente
// do gráfico (ex.: "TSH (9)" mas só 7 pontos plotados).
router.get('/distinct-names', async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const patientId = req.query.patientId ? String(req.query.patientId) : undefined;
    const pidFilter = patientId && pids.includes(patientId) ? patientId : { in: pids };
    const rows = (await prisma.examItem.findMany({
      where: { valueNumeric: { not: null }, exam: { patientId: pidFilter } },
      include: { exam: { select: { performedAt: true, createdAt: true, rawExtraction: true } } },
    })).filter((r) => !isExcludedByIdentity((r.exam as any).rawExtraction));
    // Agrupa por analito e aplica o MESMO dedup do timeseries → count == nº de pontos do gráfico.
    type P = { performedAt: Date | null; createdAt: Date; valueNumeric: number };
    const byName = new Map<string, P[]>();
    for (const r of rows) {
      const arr = byName.get(r.nameCanonical) ?? [];
      arr.push({ performedAt: r.exam.performedAt, createdAt: r.exam.createdAt, valueNumeric: r.valueNumeric! });
      byName.set(r.nameCanonical, arr);
    }
    const out: { nameCanonical: string; count: number }[] = [];
    for (const [nameCanonical, items] of byName) {
      // dedup por dia: mantém o item de maior createdAt de cada dia (igual timeseries).
      const byDay = new Map<string, P>();
      for (const it of items) {
        const day = it.performedAt ? new Date(it.performedAt).toDateString() : 's/d';
        const prev = byDay.get(day);
        if (!prev || new Date(it.createdAt).getTime() > new Date(prev.createdAt).getTime()) byDay.set(day, it);
      }
      // dedup cross-day: mesma medição em datas adjacentes (janela 3d, tol 1%) vira 1 ponto.
      const deduped = collapseAdjacentNearDupes(
        [...byDay.values()],
        (p) => new Date(p.performedAt ?? 0).getTime(),
        (p) => p.valueNumeric,
      );
      out.push({ nameCanonical, count: deduped.length });
    }
    out.sort((a, b) => a.nameCanonical.localeCompare(b.nameCanonical));
    res.json(out);
  } catch (e) {
    next(e);
  }
});

// EVOLUÇÃO por analito (timeline narrativa): analitos com >=2 pontos numéricos,
// com variação %, direção e previsão de sair da faixa — alimenta a página "Evolução".
/**
 * Alimentação e exames: cruza o resultado MAIS RECENTE de cada exame com o dicionário curado
 * (analysis/food-guide.ts). O dicionário e o cruzamento são grátis e sem IA. O resumo
 * personalizado (POST /food-guide/summary) usa IA e cobra créditos (creditCosts.foodSummary).
 */
/**
 * Gerações do resumo em andamento ou que falharam, em memória. Limite conhecido: se o servidor
 * reiniciar NO MEIO de uma geração, o crédito já cobrado não é estornado sozinho (mesma limitação
 * do laudo de bioimpedância).
 */
const foodJobs = new Map<string, { status: 'pending' | 'error'; at: number; error?: string }>();
const FOOD_JOB_TTL_MS = 10 * 60 * 1000;
function foodJobFor(pid: string) {
  const job = foodJobs.get(pid);
  if (job && Date.now() - job.at > FOOD_JOB_TTL_MS) { foodJobs.delete(pid); return null; }
  return job ?? null;
}

async function loadFoodMatches(userId: string, requested: unknown) {
  const pids = await userPatientIds(userId);
  const pid = typeof requested === 'string' && pids.includes(requested) ? requested : pids[0] ?? null;
  if (!pid) return { pid: null, matches: [] as Array<FoodMatch & { points: Array<{ value: number; date: string }> }>, values: [] as Array<FoodValue & { points: Array<{ value: number; date: string }> }>, examsRead: 0 };
  const rows = (await prisma.examItem.findMany({
    where: { valueNumeric: { not: null }, exam: { patientId: pid, status: 'EXTRACTED' } },
    select: { nameCanonical: true, valueNumeric: true, unit: true, refLow: true, refHigh: true, flag: true, exam: { select: { performedAt: true, createdAt: true, rawExtraction: true } } },
  })).filter((r) => !isExcludedByIdentity((r.exam as any).rawExtraction));
  const latest = new Map<string, { nameCanonical: string; value: number | null; unit: string | null; refLow: number | null; refHigh: number | null; flag: string; date: Date }>();
  const history = new Map<string, Array<{ value: number; date: Date }>>();
  for (const r of rows) {
    const date = new Date(r.exam.performedAt ?? r.exam.createdAt);
    const cur = latest.get(r.nameCanonical);
    if (!cur || date.getTime() >= cur.date.getTime()) latest.set(r.nameCanonical, { nameCanonical: r.nameCanonical, value: r.valueNumeric, unit: r.unit, refLow: r.refLow, refHigh: r.refHigh, flag: String(r.flag), date });
    if (r.valueNumeric != null) { const h = history.get(r.nameCanonical) ?? []; h.push({ value: r.valueNumeric, date }); history.set(r.nameCanonical, h); }
  }
  // Histórico do exame (até 12 pontos) para o mini gráfico de cada linha.
  const matches = matchFoodGuides([...latest.values()]).map((m) => ({
    ...m,
    points: (history.get(m.nameCanonical) ?? []).sort((x, y) => x.date.getTime() - y.date.getTime()).slice(-12).map((p) => ({ value: p.value, date: p.date.toISOString() })),
  }));
  const pointsOf = (name: string) => (history.get(name) ?? []).sort((x, y) => x.date.getTime() - y.date.getTime()).slice(-12).map((p) => ({ value: p.value, date: p.date.toISOString() }));
  // Os números do paciente nos exames que o dicionário cobre (dentro ou fora da faixa).
  const values = foodValuesFor([...latest.values()]).map((v) => ({ ...v, points: pointsOf(v.nameCanonical) }));
  return { pid, matches, values, examsRead: latest.size };
}

router.get('/food-guide', async (req: AuthedRequest, res, next) => {
  try {
    const { pid, matches, values, examsRead } = await loadFoodMatches(req.userId!, req.query.patientId);
    // Resumo já gerado para ESTE conjunto de exames (se os exames mudaram, não vale mais).
    let summary: unknown = null;
    if (pid && matches.length) {
      const saved = await prisma.foodSummary.findUnique({ where: { patientId: pid }, select: { signature: true, content: true, updatedAt: true } }).catch(() => null);
      if (saved && saved.signature === foodSignature(matches)) summary = { content: saved.content, generatedAt: saved.updatedAt };
    }
    const job = pid ? foodJobFor(pid) : null;
    res.json({
      matches, values, dictionary: FOOD_GUIDES.map(toPublicGuide), examsRead, summary,
      summaryCost: Math.max(0, Math.round(CREDIT_COSTS.foodSummary ?? 0)),
      summaryStatus: summary ? null : job?.status ?? null,
      summaryError: summary ? null : job?.error ?? null,
    });
  } catch (e) { next(e); }
});

router.post('/food-guide/summary', async (req: AuthedRequest, res, next) => {
  try {
    const { pid, matches } = await loadFoodMatches(req.userId!, req.body?.patientId);
    if (!pid || !matches.length) { res.status(400).json({ error: 'Não há exame fora da faixa com orientação de alimentação.' }); return; }
    const signature = foodSignature(matches);
    const saved = await prisma.foodSummary.findUnique({ where: { patientId: pid }, select: { signature: true, content: true, updatedAt: true } });
    // Mesmo conjunto de exames: devolve o que já foi pago, sem cobrar de novo.
    if (saved && saved.signature === signature) { res.json({ content: saved.content, generatedAt: saved.updatedAt, charged: 0, cached: true }); return; }

    // Já está gerando para este paciente: não cobra de novo.
    if (foodJobFor(pid)?.status === 'pending') { res.status(202).json({ status: 'pending', charged: 0 }); return; }

    const cost = Math.max(0, Math.round(CREDIT_COSTS.foodSummary ?? 0));
    if (cost > 0 && !(await chargeCredits(req.userId!, cost, 'food_summary', 'Resumo de alimentação (IA)'))) {
      void logPaywallHit(req.userId!, 'FOOD_SUMMARY'); // 402 era invisível no admin (30/11/26)
      res.status(402).json({ error: `Você precisa de ${cost} créditos para gerar o resumo. O dicionário abaixo continua grátis.`, code: 'INSUFFICIENT_CREDITS', cost });
      return;
    }
    // A IA leva cerca de 1 minuto e o proxy de produção corta aos 60 s: responde JÁ (202) e a
    // tela acompanha por GET /food-guide (summaryStatus). Mesmo esquema do laudo de bioimpedância.
    foodJobs.set(pid, { status: 'pending', at: Date.now() });
    const userId = req.userId!;
    void generateFoodSummary(matches)
      .then(async (content) => {
        await prisma.foodSummary.upsert({ where: { patientId: pid }, create: { patientId: pid, signature, content: content as never }, update: { signature, content: content as never } });
        foodJobs.delete(pid);
      })
      .catch(async (e) => {
        // IA fora do ar ou texto reprovado pelas travas: nada é salvo e o crédito volta.
        if (cost > 0) await refundCredits(userId, cost, 'food_summary_refund', 'Estorno: resumo de alimentação não gerado');
        foodJobs.set(pid, {
          status: 'error', at: Date.now(),
          error: e instanceof UnsafeFoodSummaryError ? 'Não consegui gerar um resumo seguro agora. Seus créditos foram devolvidos.' : 'A IA não respondeu agora. Seus créditos foram devolvidos; tente de novo em instantes.',
        });
      });
    res.status(202).json({ status: 'pending', charged: cost });
  } catch (e) { next(e); }
});

router.get('/evolution', async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const patientId = req.query.patientId ? String(req.query.patientId) : undefined;
    const scope = patientId && pids.includes(patientId) ? patientId : { in: pids };
    const rows = (await prisma.examItem.findMany({
      where: { valueNumeric: { not: null }, exam: { patientId: scope, status: 'EXTRACTED' } },
      include: { exam: { select: { id: true, performedAt: true, createdAt: true, title: true, rawExtraction: true } } },
      orderBy: { exam: { performedAt: 'asc' } },
    })).filter((r) => !isExcludedByIdentity((r.exam as any).rawExtraction));
    // Exame mais recente do paciente com valores (max performedAt; createdAt desempata/faz
    // fallback quando performedAt é null) — referência do badge "Novo" do front: item cujo
    // último ponto vem deste exame = valor do último processamento (pedido do dono 10/2026:
    // com muitos resultados, o user não sabe quais valores são novos).
    let latestExamId: string | null = null;
    let latestKey = -Infinity;
    for (const r of rows) {
      const k = new Date(r.exam.performedAt ?? r.exam.createdAt).getTime();
      if (k > latestKey) { latestKey = k; latestExamId = r.exam.id; }
    }
    // Dedup por (analito + DIA): várias medições do mesmo analito no MESMO dia viram 1 ponto só.
    // Mantém a mais recente do dia (rows vêm orderBy performedAt asc, então o último set do dia vence).
    // Antes o dedup exigia valor IDÊNTICO — 2 medições no mesmo dia com valores ligeiramente diferentes
    // (2 extrações do mesmo PDF, 2 laboratórios, arredondamento) não colapsavam: geravam 2 pontos no
    // mesmo dia, a linha do gráfico "caía" entre eles e o tooltip repetia a data. (#9)
    const byName = new Map<string, Map<string, any>>();
    for (const r of rows) {
      const day = r.exam.performedAt ? new Date(r.exam.performedAt).toDateString() : 's/d';
      let dayMap = byName.get(r.nameCanonical);
      if (!dayMap) { dayMap = new Map(); byName.set(r.nameCanonical, dayMap); }
      dayMap.set(day, r); // sobrescreve: a última medição daquele dia vence (mais recente)
    }
    const out: any[] = [];
    for (const [name, dayMap] of byName) {
      // DEDUP cross-day: mesma medição em datas adjacentes (ex.: TSH 05/03 + 06/03 = 25.7) vira 1 ponto.
      const items = collapseAdjacentNearDupes(
        [...dayMap.values()],
        (i) => new Date(i.exam.performedAt ?? 0).getTime(),
        (i) => i.valueNumeric!,
      ); // 1 ponto por dia (pós cross-day), ordem asc
      // Mostra TODOS os analitos medidos (mesmo com 1 exame só = "primeiro exame"); antes exigia >=2.
      const first = items[0];
      const last = items[items.length - 1];
      const v0 = first.valueNumeric!, v1 = last.valueNumeric!;
      const pct = v0 !== 0 ? Math.round(((v1 - v0) / Math.abs(v0)) * 100) : 0;
      const t0 = new Date(first.exam.performedAt ?? Date.now()).getTime();
      const xs = items.map((i) => (new Date(i.exam.performedAt ?? Date.now()).getTime() - t0) / 86400000);
      const ys = items.map((i) => i.valueNumeric!);
      const n = xs.length, sx = xs.reduce((a, b) => a + b, 0), sy = ys.reduce((a, b) => a + b, 0);
      const sxy = xs.reduce((a, _, i) => a + xs[i] * ys[i], 0), sxx = xs.reduce((a, x) => a + x * x, 0);
      const slope = n * sxx - sx * sx !== 0 ? (n * sxy - sx * sy) / (n * sxx - sx * sx) : 0;
      const span = Math.max(...ys) - Math.min(...ys) || 1;
      let dir: 'up' | 'down' | 'stable' = 'stable';
      // GUARD anti-cruzamento de escala: se a série mistura unidades (ex.: pg/mL + nmol/L no mesmo
      // nameCanonical), NÃO calcular tendência/previsão — a regressão cruzaria escalas ("+182/mês").
      const distinctUnits = new Set(items.map((i) => (i.unit ?? '').trim()).filter(Boolean));
      const mixedUnits = distinctUnits.size > 1;
      if (!mixedUnits && Math.abs(slope) > 0.0001 && (Math.abs(slope) * 365) / span > 0.02) dir = slope > 0 ? 'up' : 'down';
      let predictMonths: number | null = null;
      // Faixa UNIFICADA da série (mandato do dono 2026-08-18): MEDIANA das faixas dos pontos —
      // o texto "Faixa:", a área do gráfico e o tooltip classificam contra esta UMA faixa (não
      // mais a do último item, que contradizia o header "mediana dos exames" das Tendências).
      // Fallback: faixa do último item quando nenhum ponto tem faixa válida.
      const uni = medianRefRange(items);
      const refLow = uni.refLow ?? last.refLow, refHigh = uni.refHigh ?? last.refHigh;
      if (!mixedUnits && dir !== 'stable' && (refLow != null || refHigh != null)) {
        const intercept = (sy - slope * sx) / n;
        const ref = dir === 'up' ? refHigh : refLow;
        if (ref != null && slope !== 0) {
          const daysExit = (ref - intercept) / slope;
          const daysFromNow = daysExit - xs[xs.length - 1];
          if (daysFromNow > 0 && daysFromNow <= 1825) predictMonths = Math.round(daysFromNow / 30);
        }
      }
      out.push({
        nameCanonical: name,
        unit: items[0].unit ?? null,
        refLow, refHigh,
        firstValue: v0, lastValue: v1,
        firstDate: first.exam.performedAt, lastDate: last.exam.performedAt,
        pctChange: pct, direction: dir, predictMonths,
        inRange: (refLow == null || v1 >= refLow) && (refHigh == null || v1 <= refHigh),
        // 'abnormal' = isAbnormal STORED do último item (já passa pelo reconcileScaleFlag, que
        // rebaixa conflitos de escala a UNKNOWN). Alinha o 'fora da faixa' da Evolução com o
        // Dashboard/CurrentStateCard — antes o recompute (inRange) ignorava a reconciliação e
        // contava marcadores incertos (conflito de escala) como 'fora', inflando o número.
        abnormal: !!last.isAbnormal,
        count: items.length,
        // Badge "Novo": o último ponto desta série pertence ao exame mais recente do paciente.
        isNew: latestExamId != null && last.exam.id === latestExamId,
        points: items.map((i) => ({ value: i.valueNumeric, date: i.exam.performedAt, flag: i.flag, examId: i.exam.id, examTitle: i.exam.title, method: i.method, refLow: i.refLow, refHigh: i.refHigh })),
      });
    }
    // ordem: do exame mais recente pro mais antigo
    out.sort((a, b) => new Date(b.lastDate ?? 0).getTime() - new Date(a.lastDate ?? 0).getTime());
    res.json({ patientId: patientId ?? null, items: out });
  } catch (e) { next(e); }
});

// RESUMO POR FLAG — alimenta o donut do dashboard (bons / alerta / alterados)
router.get('/flag-summary', async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const patientId = req.query.patientId ? String(req.query.patientId) : undefined;
    const scope = patientId && pids.includes(patientId) ? patientId : { in: pids };
    // groupBy não permite filtrar JSON (identityMatch) — busca + agrupa em código,
    // excluindo exames com CPF divergente do perfil (isExcludedByIdentity).
    const rows = await prisma.examItem.findMany({
      where: { exam: { patientId: scope, status: 'EXTRACTED' } },
      select: { flag: true, exam: { select: { rawExtraction: true } } },
    });
    const c: Record<string, number> = {};
    for (const r of rows) {
      if (isExcludedByIdentity((r.exam as any).rawExtraction)) continue;
      c[r.flag] = (c[r.flag] ?? 0) + 1;
    }
    res.json({
      buckets: {
        // CORREÇÃO (revisão 2026-07): UNKNOWN (sem classificação — extração falhou/sem faixa) NÃO
        // é "bom". Antes somava em `bons`, mascarando dado faltante como normalidade.
        bons: c.NORMAL ?? 0,
        semClassificacao: c.UNKNOWN ?? 0,
        alerta: c.LOW ?? 0,
        alterados: (c.HIGH ?? 0) + (c.ABNORMAL ?? 0) + (c.CRITICAL ?? 0),
      },
      raw: c,
    });
  } catch (e) {
    next(e);
  }
});

// VALORES ALTERADOS (todos os fora-da-faixa do paciente, do mais recente) — alimenta a página "Valores alterados"
router.get('/abnormal', async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const patientId = req.query.patientId ? String(req.query.patientId) : undefined;
    const scope = patientId && pids.includes(patientId) ? patientId : { in: pids };
    const rows = (await prisma.examItem.findMany({
      where: { isAbnormal: true, exam: { patientId: scope, status: 'EXTRACTED' } },
      orderBy: { exam: { performedAt: 'desc' } },
      include: { exam: { select: { id: true, title: true, performedAt: true, sourceLab: true, requestingDoctor: true, rawExtraction: true } } },
      take: 300,
    })).filter((r) => !isExcludedByIdentity((r.exam as any).rawExtraction));
    const items = rows.map((i) => ({ id: i.id, examId: i.exam.id, name: i.name, nameCanonical: i.nameCanonical, valueText: i.valueText, valueNumeric: i.valueNumeric, unit: i.unit, flag: i.flag, refText: i.refText, refLow: i.refLow, refHigh: i.refHigh, examTitle: i.exam.title, performedAt: i.exam.performedAt, requestingDoctor: i.exam.requestingDoctor || (i.exam.rawExtraction as any)?.requestingDoctor || null }));

    // ── ESTADO ATUAL POR ANALITO (dono 09/11: "TSH alterado há 3 meses não pode
    // ficar na lista depois que normalizou"). `items` flat segue p/ consumidores
    // existentes (ExamList/Timeline/Sports); `current`/`normalized` são a visão
    // smart: último valor por nameCanonical — igual à régua do portal do médico.
    const allItems = await prisma.examItem.findMany({
      where: { exam: { patientId: scope, status: 'EXTRACTED' } },
      orderBy: [{ exam: { performedAt: 'desc' } }, { exam: { createdAt: 'desc' } }],
      select: { id: true, name: true, nameCanonical: true, valueText: true, valueNumeric: true, unit: true, flag: true, refText: true, refLow: true, refHigh: true, isAbnormal: true, examId: true, exam: { select: { title: true, performedAt: true } } },
    });
    type Row = (typeof allItems)[number];
    // Exame com CPF DIVERGENTE (de outra pessoa) fica fora do estado atual — a lista `items` acima
    // e os contadores da Home já filtravam; aqui não, então um exame de terceiro podia entrar em
    // "valores alterados" (auditoria 25/11). Busca os ids uma vez (o rawExtraction é grande para
    // vir repetido em cada item).
    const mismatchExamIds = new Set(
      (await prisma.exam.findMany({ where: { patientId: scope, status: 'EXTRACTED' }, select: { id: true, rawExtraction: true } }))
        .filter((e) => isExcludedByIdentity(e.rawExtraction as any))
        .map((e) => e.id),
    );
    const byCanonical = new Map<string, Row[]>();
    for (const r of allItems) {
      if (mismatchExamIds.has(r.examId)) continue;
      const k = (r.nameCanonical || '').toUpperCase().trim();
      if (!k) continue;
      if (!byCanonical.has(k)) byCanonical.set(k, []);
      byCanonical.get(k)!.push(r); // desc: [0] é o mais recente
    }
    const NORMALIZED_WINDOW_DAYS = 90; // comemora por 90d; depois vira só histórico
    const current: any[] = [];
    const normalized: any[] = [];
    for (const [k, hist] of byCanonical) {
      const latest = hist[0];
      if (!latest.isAbnormal) {
        // última ocorrência ALTERADA antes do latest (pode não existir → nunca alterou)
        const priorAbn = hist.find((h) => h.isAbnormal);
        if (priorAbn) {
          const days = latest.exam.performedAt ? Math.floor((Date.now() - new Date(latest.exam.performedAt).getTime()) / 86_400_000) : null;
          normalized.push({
            name: latest.name, nameCanonical: k,
            from: { valueText: priorAbn.valueText, performedAt: priorAbn.exam.performedAt, flag: priorAbn.flag },
            to: { valueText: latest.valueText, valueNumeric: latest.valueNumeric, unit: latest.unit, refText: latest.refText, performedAt: latest.exam.performedAt, examTitle: latest.exam.title },
            normalizedPerformedAt: latest.exam.performedAt,
            withinWindow: days === null ? true : days <= NORMALIZED_WINDOW_DAYS,
            abnormalCount: hist.filter((h) => h.isAbnormal).length,
          });
        }
        continue;
      }
      const prior = hist[1];
      current.push({
        id: latest.id, examId: latest.examId, name: latest.name, nameCanonical: k,
        valueText: latest.valueText, valueNumeric: latest.valueNumeric, unit: latest.unit,
        flag: latest.flag, refText: latest.refText, refLow: latest.refLow, refHigh: latest.refHigh,
        examTitle: latest.exam.title, performedAt: latest.exam.performedAt,
        prev: prior ? { valueText: prior.valueText, performedAt: prior.exam.performedAt, isAbnormal: prior.isAbnormal } : null,
        abnormalStreak: (() => { let n = 0; for (const h of hist) { if (h.isAbnormal) n++; else break; } return n; })(),
        spark: hist.filter((h) => h.valueNumeric != null).slice(0, 6).map((h) => ({ d: h.exam.performedAt, v: h.valueNumeric, abn: h.isAbnormal })).reverse(),
      });
    }
    // Ordena por timestamp (performedAt aqui é Date do Prisma — localeCompare é
    // de string; bug pego pelo items.test.ts no CI: sort de 1 elemento nunca chama
    // o comparator, por que o teste novo não pegou localmente).
    const ts = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() : 0);
    current.sort((a, b) => ts(b.performedAt) - ts(a.performedAt));
    normalized.sort((a, b) => ts(b.normalizedPerformedAt) - ts(a.normalizedPerformedAt));
    res.json({ items, current, normalized });
  } catch (e) { next(e); }
});

// NOMES DOS MARCADORES POR EXAME — busca de /exames por dentro do laudo (evolução 03/12, TOUCH).
// O campo prometia "Buscar exame (TSH, glicose...)" e só casava com título/laboratório. Aqui vai o
// par (examId, nomes distintos) dos exames EXTRAÍDOS do paciente; o casamento em si (acentos,
// sinônimos "glicemia"/"HbA1c") é no cliente (web/src/utils/examSearch.ts) — a rota fica fina.
// `select` explícito: só as 4 colunas que a busca usa (sem value/rawExtraction — payload mínimo).
router.get('/exam-names', async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const patientId = req.query.patientId ? String(req.query.patientId) : undefined;
    const pidFilter = patientId && pids.includes(patientId) ? patientId : { in: pids };
    const rows = await prisma.examItem.findMany({
      where: { exam: { patientId: pidFilter, status: 'EXTRACTED' } },
      select: { examId: true, name: true, nameCanonical: true, panel: true },
      distinct: ['examId', 'name', 'nameCanonical', 'panel'],
    });
    const byExam = new Map<string, Set<string>>();
    for (const r of rows) {
      const set = byExam.get(r.examId) ?? new Set<string>();
      for (const n of [r.name, r.nameCanonical, r.panel]) if (n && n.trim()) set.add(n.trim().slice(0, 80));
      byExam.set(r.examId, set);
    }
    res.json({ items: [...byExam].map(([examId, names]) => ({ examId, names: [...names] })) });
  } catch (e) {
    next(e);
  }
});

// LIST (react-admin)
router.get('/', async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const { start, take } = parseListParams(req);
    const q = req.query as Record<string, string | undefined>;
    const where: any = { exam: { patientId: { in: pids } } };
    if (q.patientId) where.exam = { patientId: q.patientId }; // escopo por paciente específico
    if (q.examId) where.examId = q.examId;
    if (q.abnormal === 'true') where.isAbnormal = true;
    const [total, rows] = await prisma.$transaction([
      prisma.examItem.count({ where }),
      prisma.examItem.findMany({ where, skip: start, take, orderBy: { name: 'asc' } }),
    ]);
    setListHeaders(res, start, start + take, total);
    res.json(rows);
  } catch (e) {
    next(e);
  }
});

export default router;
