import { Router } from 'express';
import { prisma } from '../prisma';
import { requireAuth, AuthedRequest, userPatientIds } from '../middleware/auth';
import { parseListParams, setListHeaders } from '../utils/list';
import { isPremium } from '../utils/credits';
import { getPremiumPerks } from '../utils/settings';
import { upload } from '../middleware/upload';
import fs from 'fs';
import path from 'path';
import { config } from '../config';
import { savePatientPhoto, patientSlug, deleteExamFile } from '../utils/storage';
import { logCredit } from '../utils/credits';
import { buildCurrentHealthSummary } from '../analysis/health-state';

// Cache LRU do health-summary: recomputar a cada GET do Dashboard = ~70% da carga do DB.
// TTL 5 min. Módulo próprio (analysis/hs-cache) p/ outros módulos INVALIDAREM em mutações
// (delete de exame, extração, edição de item) — antes o painel mostrava dado morto por 5 min.
import { getCachedHealthSummary } from '../analysis/hs-cache';
import { encryptedCpfData, maskStoredCpf } from '../utils/cpf';
import { isExcludedByIdentity } from '../utils/examIdentity';
import { sendEmail } from '../utils/mailer';

/** Avisa o admin de cada dependente cadastrado — caso Napoleão 13/10: a esposa (Claiza)
 *  era invisível no admin e no e-mail de cadastro, gerando falso "usuário sumido". */
function notifyNewDependent(ownerId: string, dependentName: string, relationship: string | null) {
  void (async () => {
    try {
      const owner = await prisma.user.findUnique({ where: { id: ownerId }, select: { name: true, email: true } });
      if (!owner) return;
      const admin = process.env.ADMIN_EMAIL || 'edmls2008@gmail.com';
      await sendEmail({
        to: admin,
        subject: `Novo dependente no Meus Exames: ${dependentName}`,
        html: `<div style="font-family:Segoe UI,Arial,sans-serif;color:#15233b"><h3 style="color:#178f89">Novo dependente 👨‍👩‍👧</h3><p><b>Dependente:</b> ${dependentName}${relationship ? ` (${relationship})` : ''}</p><p><b>Titular:</b> ${owner.name} — ${owner.email}</p><p style="color:#888;font-size:12px;margin-top:16px">Notificação automática — todo dependente cadastrado chega aqui.</p></div>`,
      });
      console.log(`[notifyNewDependent] aviso enviado p/ ${admin}: ${dependentName} (${owner.email})`);
    } catch (e: any) { console.error('[notifyNewDependent] falhou:', e?.message); }
  })();
}

const router = Router();
router.use(requireAuth);

// MODO EXEMPLO — medição de conversão (R1 da pesquisa de ativação): started = entrou no
// demo; converted = clicou "Usar meu exame". Contadores em AppSetting (chave demoMetrics).
router.post('/demo-event', async (req: AuthedRequest, res, next) => {
  try {
    const type = String((req.body as any)?.type);
    if (type !== 'started' && type !== 'converted') { res.status(400).json({ error: 'type inválido' }); return; }
    const row = await prisma.appSetting.findUnique({ where: { key: 'demoMetrics' } });
    const cur = (row?.value as any) ?? {};
    const next = { started: Number(cur.started ?? 0) + (type === 'started' ? 1 : 0), converted: Number(cur.converted ?? 0) + (type === 'converted' ? 1 : 0) };
    await prisma.appSetting.upsert({ where: { key: 'demoMetrics' }, create: { key: 'demoMetrics', value: next as any }, update: { value: next as any } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

function serializePatient<T extends Record<string, any>>(patient: T | null): any {
  if (!patient) return patient;
  const { cpfEncrypted, cpfIv, cpfHash, cpfLast4, ...rest } = patient;
  return {
    ...rest,
    cpfMasked: maskStoredCpf({ cpfLast4: patient.cpfLast4, cpfEncrypted, cpfIv }),
    hasCpf: !!(cpfHash || cpfEncrypted),
    identityLocked: !!patient.identityLockedAt,
  };
}

// CRIAR paciente/dependente
router.post('/', async (req: AuthedRequest, res, next) => {
  try {
    const { fullName, relationship, dateOfBirth, clinicalProfile, heightCm, ethnicity, cpf } = req.body ?? {};
    if (!fullName || !String(fullName).trim()) {
      res.status(400).json({ error: 'Informe o nome.' });
      return;
    }
    const cpfData = encryptedCpfData(cpf);
    if (!cpfData) { res.status(400).json({ error: 'CPF inválido.' }); return; }
    const existingCpf = await prisma.patient.findUnique({ where: { cpfHash: cpfData.cpfHash }, select: { id: true } });
    if (existingCpf) { res.status(409).json({ error: 'CPF já cadastrado em outro paciente.' }); return; }
    // LIMITE DE DEPENDENTES: free = titular + 3 (extra custa 50 créditos). PREMIUM = limite
    // maior (perk, settings) e sem cobrança até o limite — família grande é assinante ideal.
    const FREE_LIMIT = 4; // titular + 3
    const EXTRA_COST = 50;
    const premiumActive = await isPremium(req.userId!);
    const limit = premiumActive ? getPremiumPerks().familyLimit : FREE_LIMIT;
    const count = await prisma.patient.count({ where: { ownerId: req.userId! } });
    if (count >= limit) {
      if (premiumActive) {
        res.status(402).json({ error: 'dependent_limit', message: `Seu plano permite até ${limit - 1} dependentes.` });
        return;
      }
      const user = await prisma.user.findUnique({ where: { id: req.userId! }, select: { credits: true } });
      if (!user || user.credits < EXTRA_COST) {
        res.status(402).json({ error: 'dependent_limit', message: `Você atingiu o limite de ${FREE_LIMIT - 1} dependentes grátis. Compre 50 créditos pra adicionar mais.` });
        return;
      }
      // debita 50 créditos
      await prisma.user.update({ where: { id: req.userId! }, data: { credits: { decrement: EXTRA_COST } } });
      await logCredit(req.userId!, -EXTRA_COST, 'patient_extra', 'Dependente adicional');
    }
    const p = await prisma.patient.create({
      data: {
        ownerId: req.userId!,
        fullName: String(fullName),
        relationship: relationship ? String(relationship) : null,
        dateOfBirth: dateOfBirth ? new Date(dateOfBirth) : null,
        clinicalProfile: clinicalProfile ? String(clinicalProfile) : null,
        heightCm: heightCm != null && heightCm !== '' && Number.isFinite(Number(heightCm)) ? Math.round(Number(heightCm)) : null,
        ethnicity: ethnicity ? String(ethnicity) : null,
        ...cpfData,
        identityLockedAt: new Date(),
      },
    });
    notifyNewDependent(req.userId!, String(fullName), relationship ? String(relationship) : null); // fire-and-forget (não trava a resposta)
    res.status(201).json(serializePatient(p));
  } catch (e) { next(e); }
});

router.get('/', async (req: AuthedRequest, res, next) => {
  try {
    const { start, take } = parseListParams(req);
    const where = { ownerId: req.userId };
    const [total, rows] = await prisma.$transaction([
      prisma.patient.count({ where }),
      prisma.patient.findMany({ where, skip: start, take, orderBy: { createdAt: 'asc' } }),
    ]);
    setListHeaders(res, start, start + take, total);
    res.json(rows.map(serializePatient));
  } catch (e) {
    next(e);
  }
});

// SCORE DE SAÚDE (0-100) — do exame laboratorial mais recente com referência
// Cache em memória do score: só recalcula quando muda o último exame (id + qtd de itens).
// Sem schema/migration; resetado no restart (recomputado na próxima chamada — ok).
const scoreCache = new Map<string, { sig: string; data: any }>();

router.get('/:id/health-score', async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const id = String(req.params.id);
    if (!pids.includes(id)) { res.status(403).json({ error: 'Paciente não pertence ao usuário' }); return; }
    // PROBE leve: só id/título/data/qtd do último exame (sem carregar todos os itens)
    const latest = await prisma.exam.findFirst({
      where: { patientId: id, status: 'EXTRACTED' },
      orderBy: { performedAt: 'desc' },
      select: { id: true, title: true, performedAt: true, _count: { select: { items: true } } },
    });
    if (!latest) { res.json({ score: null, message: 'Envie um exame para calcular seu score.' }); return; }
    const sig = `${latest.id}:${latest._count.items}`;
    const hit = scoreCache.get(id);
    if (hit && hit.sig === sig) { res.json(hit.data); return; } // cache válido → não recalcula
    // MISS: carrega os itens e calcula (só acontece quando entra exame novo / muda o último)
    const exam = await prisma.exam.findUnique({ where: { id: latest.id }, include: { items: true } });
    const withRef = (exam?.items ?? []).filter((i) => i.refLow != null || i.refHigh != null);
    const abnormal = withRef.filter((i) => i.isAbnormal).length;
    const score = withRef.length ? Math.round((100 * (withRef.length - abnormal)) / withRef.length) : null;
    const data = { score, total: withRef.length, abnormal, examTitle: latest.title, performedAt: latest.performedAt };
    scoreCache.set(id, { sig, data });
    res.json(data);
  } catch (e) { next(e); }
});

// SNAPSHOT DE SAÚDE (Layer 2) — estado atual + tendência + "o que mudou" por marcador.
// Base do dashboard do paciente, da visão de 1-min do médico e do contexto estrutural da IA.
// Leitura pura sobre ExamItem (zero migration). Priorização temporal = dado, não prompt.
router.get('/:id/health-summary', async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const id = String(req.params.id);
    if (!pids.includes(id)) { res.status(403).json({ error: 'Paciente não pertence ao usuário' }); return; }
    res.json(await getCachedHealthSummary(id));
  } catch (e) { next(e); }
});

// EXAM-HISTOGRAM (contrato ReUI item 3 — "cards com gráficos internos reais"):
// contagem de exames EXTRACTED por mês civil na janela (default 12). Alimenta a
// sparkline do KPI "Exames" do dashboard — número E gráfico, nunca decorativo.
router.get('/:id/exam-histogram', async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const id = String(req.params.id);
    if (!pids.includes(id)) { res.status(403).json({ error: 'Paciente não pertence ao usuário' }); return; }
    const months = Math.min(24, Math.max(3, Number((req.query as any)?.months) || 12));
    const since = new Date();
    since.setMonth(since.getMonth() - (months - 1));
    since.setDate(1); since.setHours(0, 0, 0, 0);
    const rows = await prisma.$queryRawUnsafe(
      `SELECT date_trunc('month', "performedAt") AS m, COUNT(*)::int AS c
         FROM exams WHERE "patientId" = $1 AND "performedAt" >= $2 AND status = 'EXTRACTED'
        GROUP BY 1 ORDER BY 1`,
      id, since,
    ) as { m: Date; c: number }[];
    res.json({ months, items: rows.map((r) => ({ month: new Date(r.m).toISOString().slice(0, 7), count: r.c })) });
  } catch (e) { next(e); }
});

/** Exames FAILED que são falha de leitura (com "Re-extrair"). Documento desviável (pedido de exame, receita,
 *  comprovante — 30/11/26) fica fora. A coluna é aditiva: banco sem ela conta como antes. */
async function countReadFailures(patientId: string): Promise<number> {
  try {
    return await prisma.exam.count({ where: { patientId, status: 'FAILED', detourKind: null } });
  } catch (e: any) {
    if (e?.code !== 'P2022') throw e;
    return prisma.exam.count({ where: { patientId, status: 'FAILED' } });
  }
}

// DASHBOARD-SUMMARY (1 round-trip) — consolida os 8 GETs que o Dashboard V2 fazia no load
// (exams×2, failed, rejected, flag-summary, health-summary, patients, billing). Em 3G o
// first paint do APK pagava 8 RTTs; agora paga 1. Mesma semântica de cada fonte (drift-zero
// na UI): counts espelham as queries originais, buckets = flag-summary (mesma exclusão de
// CPF divergente), health = Layer 2 cacheada, credits = user.credits.
router.get('/:id/dashboard-summary', async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const id = String(req.params.id);
    if (!pids.includes(id)) { res.status(403).json({ error: 'Paciente não pertence ao usuário' }); return; }
    const [total, last, failed, rejected, processing, flagRows, health, me, user] = await Promise.all([
      prisma.exam.count({ where: { patientId: id } }),
      // DESC no Postgres = NULLS FIRST: sem o filtro, um exame sem data "rouba" a
      // primeira posição e lastExamAt volta null mesmo com exames datados (bug
      // pego na bateria de regressão 06/10 — ActivityCard perdia o marcador).
      // Só exame LIDO (27/11/26, decisão do dono): é a data dos valores que a Home mostra. Exame com
      // falha, rejeitado (CPF de outra pessoa) ou em leitura não tem valor nenhum — antes virava o
      // "último exame" e a Home dizia "hoje" sobre resultados de meses atrás. A falha aparece à parte
      // (exams.failed + faixa de reenvio).
      prisma.exam.findFirst({ where: { patientId: id, status: 'EXTRACTED', performedAt: { not: null } }, orderBy: { performedAt: 'desc' }, select: { performedAt: true } }),
      // Falha de leitura de verdade (Home: "falhou na leitura — toque em Re-extrair"). Documento desviável
      // (pedido de exame, receita, comprovante) não entra: não tem "Re-extrair", tem outro destino na lista.
      countReadFailures(id),
      prisma.exam.count({ where: { patientId: id, status: 'REJECTED' } }),
      // Em processamento (E1): alimenta a strip "analisando… há 1:32" do dashboard.
      prisma.exam.findMany({ where: { patientId: id, status: { in: ['UPLOADED', 'EXTRACTING'] } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
      prisma.examItem.findMany({ where: { exam: { patientId: id, status: 'EXTRACTED' } }, select: { flag: true, exam: { select: { rawExtraction: true } } } }),
      getCachedHealthSummary(id).catch(() => null),
      prisma.patient.findUnique({ where: { id }, select: { id: true, fullName: true, relationship: true } }),
      prisma.user.findUnique({ where: { id: req.userId! }, select: { credits: true } }),
    ]);
    const c: Record<string, number> = {};
    for (const r of flagRows) {
      if (isExcludedByIdentity((r.exam as any).rawExtraction)) continue;
      c[r.flag] = (c[r.flag] ?? 0) + 1;
    }
    const hd: any = health;
    res.json({
          exams: { total, lastExamAt: last?.performedAt ?? null, failed, rejected },
      processing: { count: processing.length, oldestAt: processing[0]?.createdAt ?? null },
      buckets: { bons: c.NORMAL ?? 0, alerta: c.LOW ?? 0, alterados: (c.HIGH ?? 0) + (c.ABNORMAL ?? 0) + (c.CRITICAL ?? 0) },
      health: hd ? {
        score: hd.score ?? null,
        byPriority: hd.byPriority ?? null,
        cardiometabolicRisk: hd.cardiometabolicRisk ?? null,
        availability: hd.availability ?? null,
        markers: hd.markers ?? 0,
        staleWarning: hd.staleWarning ?? null,
        worsening: hd.worsening ?? [],
        improving: hd.improving ?? [],
        biologicalAge: hd.biologicalAge ?? null,
        clinicalIndices: hd.clinicalIndices ?? [],
        clinicalActions: hd.clinicalActions ?? [],
        bodyRegions: hd.bodyRegions ?? [],
        // O QUE PEDE ATENÇÃO (27/11/26): o herói da Home dizia "Precisa de cuidados · 1 Leve" sem
        // dizer O QUÊ — a pessoa precisava abrir outra tela para descobrir. São os mesmos marcadores
        // que o herói já conta (importante + moderada), com o exame de onde veio o valor, para o
        // toque ir direto ao resultado. Campo novo: app antigo ignora.
        attention: (hd.topAttention ?? [])
          .filter((m: any) => m?.priority === 'importante' || m?.priority === 'moderada')
          .slice(0, 3)
          .map((m: any) => ({
            name: m.name,
            valueText: m.latest?.valueText ?? null,
            valueNumeric: m.latest?.valueNumeric ?? null,
            unit: m.unit ?? null,
            refLow: m.refLow ?? null,
            refHigh: m.refHigh ?? null,
            flag: m.flag ?? null,
            priority: m.priority,
            examId: m.latest?.examId ?? null,
            performedAt: m.latest?.performedAt ?? null,
          })),
      } : null,
      me,
      credits: user?.credits ?? null,
    });
  } catch (e) { next(e); }
});

// VISÃO DA FAMÍLIA: score + alterações de cada dependente + alertas cruzados (>=2 com mesmo analito alterado).
// Score = MESMA fórmula do Dashboard e do Portal do Médico (buildCurrentHealthSummary / Layer 2):
// dedup por marcador + só últimos 12 meses + exclui borderline. ANTES a família tinha fórmula
// própria (só o último exame, sem dedup) que divergia do painel e do médico ("score não bate").
router.get('/family-overview', async (req: AuthedRequest, res, next) => {
  try {
    const patients = await prisma.patient.findMany({
      where: { ownerId: req.userId },
      orderBy: { createdAt: 'asc' },
      select: { id: true, fullName: true, relationship: true, photoUrl: true },
    });
    const result: any[] = [];
    const abnormalByAnalyte = new Map<string, string[]>();
    for (const p of patients) {
      const snap = await getCachedHealthSummary(p.id); // Layer 2 (canônico) — igual ao painel/médico
      // Último exame só para título/data (NÃO entra no score — evita voltar a divergir).
      const exam = await prisma.exam.findFirst({
        where: { patientId: p.id, status: 'EXTRACTED' },
        orderBy: { performedAt: 'desc' },
        select: { title: true, performedAt: true },
      });
      const topAbnormal = snap.topAttention.slice(0, 6).map((m: any) => ({
        name: m.name,
        value: m.latest?.valueText ?? (m.latest?.valueNumeric != null ? String(m.latest.valueNumeric) : null),
        flag: m.flag ?? '',
      }));
      // Padrão familiar: TODOS os analitos anormais do membro (não só o top 6).
      for (const canon of snap.abnormalAnalytes ?? []) {
        const arr = abnormalByAnalyte.get(canon) ?? [];
        arr.push(p.fullName);
        abnormalByAnalyte.set(canon, arr);
      }
      result.push({
        ...p,
        score: snap.score,
        markers: snap.markers,
        abnormalCount: (snap.byPriority?.moderada ?? 0) + (snap.byPriority?.importante ?? 0),
        topAbnormal,
        examTitle: exam?.title ?? null,
        performedAt: exam?.performedAt ?? null,
      });
    }
    const crossAlerts = [...abnormalByAnalyte.entries()]
      .filter(([, names]) => new Set(names).size >= 2)
      .map(([analyte, names]) => ({ analyte, patients: [...new Set(names)] }));
    res.json({ patients: result, crossAlerts });
  } catch (e) { next(e); }
});

// COMPARATIVO familiar por analito (último valor de cada membro; analitos presentes em 2+ membros)
router.get('/family-compare', async (req: AuthedRequest, res, next) => {
  try {
    const patients = await prisma.patient.findMany({
      where: { ownerId: req.userId },
      select: { id: true, fullName: true, relationship: true },
    });

    // Ordena membros consistentemente: Titular primeiro, depois cônjuge/filhos
    patients.sort((a, b) => {
      const isTitularA = a.relationship === 'Titular' || !a.relationship;
      const isTitularB = b.relationship === 'Titular' || !b.relationship;
      if (isTitularA && !isTitularB) return -1;
      if (!isTitularA && isTitularB) return 1;
      return (a.fullName || '').localeCompare(b.fullName || '');
    });

    const byAnalyte = new Map<string, any>();

    for (const p of patients) {
      // Busca exames extraídos mais recentes para capturar todos os analitos comparáveis
      const exams = await prisma.exam.findMany({
        where: { patientId: p.id, status: 'EXTRACTED', performedAt: { not: null } },
        orderBy: { performedAt: 'desc' },
        include: { items: true },
        take: 15,
      });

      const seenInPatient = new Set<string>();

      for (const exam of exams) {
        for (const it of exam.items) {
          const canonical = (it.nameCanonical || it.name || '').trim();
          if (!canonical) continue;
          if (seenInPatient.has(canonical.toUpperCase())) continue; // mantém o valor mais recente deste paciente
          seenInPatient.add(canonical.toUpperCase());

          const e = byAnalyte.get(canonical) ?? { unit: it.unit, members: [] as any[] };
          e.members.push({
            patientId: p.id,
            name: p.fullName,
            relationship: p.relationship,
            value: it.valueText ?? String(it.valueNumeric ?? ''),
            valueNumeric: it.valueNumeric,
            refLow: it.refLow,
            refHigh: it.refHigh,
            refText: it.refText,
            refAppliesTo: it.refAppliesTo,
            unit: it.unit,
            flag: it.flag,
            date: exam.performedAt,
          });
          byAnalyte.set(canonical, e);
        }
      }
    }

    // Ordena membros de cada analito para que o Titular venha sempre na mesma posição do array
    const patientOrder = new Map(patients.map((p, idx) => [p.id, idx]));
    const rows = [...byAnalyte.entries()]
      .filter(([, v]) => v.members.length >= 2)
      .map(([analyte, v]) => {
        v.members.sort((a: any, b: any) => (patientOrder.get(a.patientId) ?? 99) - (patientOrder.get(b.patientId) ?? 99));
        return { analyte, unit: v.unit, members: v.members };
      });

    // Ordena: analitos com divergências/alertas primeiro, depois pelo número de membros
    rows.sort((a, b) => {
      const abnA = a.members.some((m: any) => ['HIGH', 'LOW', 'ABNORMAL', 'CRITICAL'].includes(m.flag));
      const abnB = b.members.some((m: any) => ['HIGH', 'LOW', 'ABNORMAL', 'CRITICAL'].includes(m.flag));
      if (abnA && !abnB) return -1;
      if (!abnA && abnB) return 1;
      return b.members.length - a.members.length;
    });

    res.json({ rows });
  } catch (e) { next(e); }
});

// GET ONE
router.get('/:id', async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    // IDOR fix: só o DONO lê o paciente (nome, perfil clínico, telefone, foto, DoB).
    // Antes era findUnique direto → qualquer user logado lia qualquer paciente (vazamento de PII/LGPD).
    const pids = await userPatientIds(req.userId!);
    if (!pids.includes(id)) { res.status(403).json({ error: 'Paciente não pertence ao usuário' }); return; }
    const p = await prisma.patient.findUnique({ where: { id } });
    if (!p) {
      res.status(404).json({ error: 'Paciente não encontrado' });
      return;
    }
    // Completude de perfil + peso atual — fonte única p/ onboarding progressivo, dashboard e Perfil.
    // Essenciais = os 5 dados que os cálculos de fato usam (etnia é opcional: nenhum cálculo lê hoje).
    // Peso NÃO é campo do Patient: vem da última medição WEIGHT (mesma query do IMC no health-state).
    const latestWeight = await prisma.measurement.findFirst({
      where: { patientId: id, type: 'WEIGHT' },
      orderBy: { measuredAt: 'desc' },
      select: { value: true, measuredAt: true },
    });
    const missing: string[] = [];
    if (!p.gender) missing.push('gender');
    if (!p.dateOfBirth) missing.push('dateOfBirth');
    if (p.heightCm == null) missing.push('heightCm');
    if (!latestWeight) missing.push('weight');
    if (!(p.cpfHash || p.cpfEncrypted)) missing.push('cpf');
    res.json({
      ...serializePatient(p),
      weightKg: latestWeight?.value ?? null,
      weightMeasuredAt: latestWeight?.measuredAt ?? null,
      profileCompleteness: {
        pct: Math.round(((5 - missing.length) / 5) * 100),
        missing,
      },
    });
  } catch (e) {
    next(e);
  }
});

// UPLOAD de foto do paciente — S3 (prod) ou disco (dev)
router.post('/:id/photo', upload.single('photo'), async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const pids = await userPatientIds(req.userId!);
    if (!pids.includes(id)) { res.status(403).json({ error: 'Sem permissão' }); return; }
    if (!req.file) { res.status(400).json({ error: 'Foto não enviada' }); return; }
    const patient = await prisma.patient.findUnique({ where: { id }, select: { fullName: true } });
    const slug = patientSlug(patient?.fullName ?? 'paciente', id);
    const contentType = req.file.mimetype || 'image/jpeg';
    const ref = await savePatientPhoto(id, slug, req.file.buffer, contentType);
    await prisma.patient.update({ where: { id }, data: { photoUrl: ref } }); // guarda o REF (chave S3 ou caminho disco)
    res.json({ photoUrl: `/api/patients/${id}/photo` }); // URL pública estável pro <img>
  } catch (e) { next(e); }
});

// (Handler de foto removido — era duplicado e SEM auth, um landmine de segurança/LGPD.
//  A foto do paciente é servida por app.ts: requirePhotoToken + ETag + Cache-Control.)

// Atualiza perfil clínico (condições/medicações que alimentam a IA) e dados básicos
router.put('/:id', async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const pids = await userPatientIds(req.userId!);
    if (!pids.includes(id)) {
      res.status(403).json({ error: 'Paciente não pertence ao usuário' });
      return;
    }
    const existing = await prisma.patient.findUnique({ where: { id }, select: { fullName: true, cpfHash: true, identityLockedAt: true } });
    if (!existing) { res.status(404).json({ error: 'Paciente não encontrado' }); return; }
    const { fullName, relationship, dateOfBirth, clinicalProfile, allergies, phone, photoUrl, gender, heightCm, ethnicity, cpf } = req.body ?? {};
    const data: any = {};
    if (fullName != null) {
      const nextName = String(fullName).trim();
      if (existing.identityLockedAt && nextName !== existing.fullName) {
        res.status(409).json({ error: 'Nome bloqueado após verificação de CPF e e-mail. Solicite correção ao suporte.' });
        return;
      }
      data.fullName = nextName;
    }
    if (cpf !== undefined) {
      const cpfData = encryptedCpfData(cpf);
      if (!cpfData) { res.status(400).json({ error: 'CPF inválido.' }); return; }
      if (existing.cpfHash && existing.cpfHash !== cpfData.cpfHash) {
        res.status(409).json({ error: 'CPF bloqueado após cadastro. Solicite correção ao suporte.' });
        return;
      }
      if (!existing.cpfHash) {
        const dup = await prisma.patient.findFirst({ where: { cpfHash: cpfData.cpfHash, NOT: { id } }, select: { id: true } });
        if (dup) { res.status(409).json({ error: 'CPF já cadastrado em outro paciente.' }); return; }
        Object.assign(data, cpfData, { identityLockedAt: existing.identityLockedAt ?? new Date() });
      }
    }
    if (gender !== undefined) data.gender = gender ? String(gender) : null;
    if (heightCm !== undefined) data.heightCm = heightCm != null && heightCm !== '' && Number.isFinite(Number(heightCm)) ? Math.round(Number(heightCm)) : null;
    if (ethnicity !== undefined) data.ethnicity = ethnicity ? String(ethnicity) : null;
    if (relationship !== undefined) data.relationship = relationship ? String(relationship) : null;
    if (dateOfBirth !== undefined) data.dateOfBirth = dateOfBirth ? new Date(dateOfBirth) : null;
    if (clinicalProfile != null) data.clinicalProfile = String(clinicalProfile);
    if (allergies !== undefined) data.allergies = allergies ? String(allergies) : null;
    if (phone !== undefined) data.phone = phone ? String(phone) : null;
    if (photoUrl !== undefined) data.photoUrl = photoUrl ? String(photoUrl) : null;
    const updated = await prisma.patient.update({ where: { id }, data });
    res.json(serializePatient(updated));
  } catch (e) {
    next(e);
  }
});

// DELETE paciente (dependente) + cascata de exames/análises
router.delete('/:id', async (req: AuthedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const pids = await userPatientIds(req.userId!);
    if (!pids.includes(id)) {
      res.status(403).json({ error: 'Paciente não pertence ao usuário' });
      return;
    }
    // não deleta o TITULAR (precisa de pelo menos 1)
    const patient = await prisma.patient.findUnique({ where: { id }, select: { relationship: true, ownerId: true } });
    if (patient?.relationship === 'Titular') {
      const count = await prisma.patient.count({ where: { ownerId: patient.ownerId } });
      if (count <= 1) { res.status(400).json({ error: 'Não é possível excluir o perfil titular.' }); return; }
    }
    // deleta arquivos dos exames (PDFs/fotos no S3/disco)
    const exams = await prisma.exam.findMany({ where: { patientId: id }, select: { filePath: true } });
    for (const e of exams) { try { await deleteExamFile(e.filePath); } catch { /* */ } }
    // cascade: Patient → Exam → ExamItem/AiAnalysis, etc (onDelete: Cascade no schema)
    await prisma.patient.delete({ where: { id } });
    res.json({ ok: true, id });
  } catch (e) {
    next(e);
  }
});

export default router;
