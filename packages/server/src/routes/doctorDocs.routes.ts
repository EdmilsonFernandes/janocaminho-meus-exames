// DOCUMENTOS DO MÉDICO (04/12/26) — pedido de exames e receita em papel timbrado.
// Montado em /api/doctor:
//   GET/PUT  /doc-settings                      → timbrado, kits de exame e modelos de receita do médico
//   GET/POST /patients/:patientId/documents      → documentos emitidos (para reimprimir) e emissão
// Regras:
//  - A receita guarda SÓ o que o médico escreveu. Nenhuma rota aqui chama IA nem sugere medicamento.
//  - O pedido de exames pode virar plano de coleta do paciente (mesma tabela do checklist): UM
//    lembrete e UM push NEUTRO por pedido — nenhum nome de exame viaja na notificação.
//  - O PDF/impressão é montado no aparelho do médico; o servidor guarda só os dados do documento.
//
// 2ª leva (04/12/26, coluna aditiva `extras`): assinatura digitalizada, vários timbrados (um por
//  local de atendimento) e qual é o ativo. `letterhead` continua sendo o timbrado ATIVO — quem
//  ainda lê só ele (versão antiga da tela) não percebe a lista. Banco sem a coluna: GET responde
//  sem os campos novos e PUT recusa só o que depende deles.
import { Router } from 'express';
import { prisma } from '../prisma';
import { canonicalName } from '../utils/normalize';
import { sendPushToUser } from '../utils/push';
import { requireDoctor, requireExamsShare } from './collection.routes';
import { requireAuth, userPatientIds, type AuthedRequest } from '../middleware/auth';
import { foldText, searchMedicines } from '../utils/medicineCatalog';
import { buildClinicDocPdf } from '../utils/clinicDocPdf';

const MS_DAY = 86_400_000;
const ALLOWED_DUE_DAYS = new Set([30, 60, 90, 180]);
const KINDS = new Set(['exam-order', 'prescription']);
/** Logo do timbrado e assinatura: imagem pequena embutida (o aparelho reduz antes de enviar). */
const IMG_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const IMG_MAX_CHARS = 400_000;
const LOGO_MAX_CHARS = IMG_MAX_CHARS;
export const LETTERHEADS_MAX = 6;

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, max);
/** Texto com quebras de linha preservadas (posologia, orientações). */
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v : '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const id = (v: unknown): string => str(v, 40) || Math.random().toString(36).slice(2, 12);

export function sanitizeLetterhead(raw: any) {
  const logo = typeof raw?.logoDataUrl === 'string' && raw.logoDataUrl.length <= LOGO_MAX_CHARS && IMG_RE.test(raw.logoDataUrl) ? raw.logoDataUrl : '';
  return {
    clinicName: str(raw?.clinicName, 80),
    tagline: str(raw?.tagline, 120),
    address: str(raw?.address, 160),
    cityUf: str(raw?.cityUf, 80),
    phone: str(raw?.phone, 40),
    email: str(raw?.email, 120),
    site: str(raw?.site, 120),
    // Como o médico se apresenta NA FOLHA (o CRM vem sempre do cadastro verificado, não é editável aqui).
    doctorName: str(raw?.doctorName, 80),
    credentials: text(raw?.credentials, 240),
    footerNote: str(raw?.footerNote, 160),
    logoDataUrl: logo,
  };
}

export function sanitizeExamList(raw: unknown, max = 60): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of raw) {
    const name = str(v, 120);
    const key = name.toLowerCase();
    if (name.length < 2 || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= max) break;
  }
  return out;
}

/** Vias aceitas no item da receita (normalizadas; fora da lista o campo é removido). */
export const RX_VIAS = ['USO ORAL', 'USO SUBCUTÂNEO', 'USO EXTERNO', 'USO OFTÁLMICO', 'USO NASAL', 'USO VAGINAL', 'USO RETAL', 'USO INALATÓRIO', 'OUTRA'] as const;
export type RxVia = (typeof RX_VIAS)[number];
const VIA_ALIAS: Record<string, RxVia> = {
  'USO ORAL': 'USO ORAL', ORAL: 'USO ORAL',
  'USO SUBCUTANEO': 'USO SUBCUTÂNEO', 'USO SUBCUTANEA': 'USO SUBCUTÂNEO', SUBCUTANEO: 'USO SUBCUTÂNEO', SUBCUTANEA: 'USO SUBCUTÂNEO', SC: 'USO SUBCUTÂNEO',
  'USO EXTERNO': 'USO EXTERNO', EXTERNO: 'USO EXTERNO', EXTERNA: 'USO EXTERNO',
  'USO OFTALMICO': 'USO OFTÁLMICO', OFTALMICO: 'USO OFTÁLMICO',
  'USO NASAL': 'USO NASAL', NASAL: 'USO NASAL',
  'USO VAGINAL': 'USO VAGINAL', VAGINAL: 'USO VAGINAL',
  'USO RETAL': 'USO RETAL', RETAL: 'USO RETAL',
  'USO INALATORIO': 'USO INALATÓRIO', INALATORIO: 'USO INALATÓRIO', INALATORIA: 'USO INALATÓRIO',
  OUTRA: 'OUTRA',
};
/** "uso oral" / "Uso Oral" / "subcutânea" → "USO ORAL" / "USO SUBCUTÂNEO". Desconhecida → undefined. */
export function normalizeVia(v: unknown): RxVia | undefined {
  const k = String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
  return VIA_ALIAS[k];
}

export function sanitizeRxItems(raw: unknown, max = 30) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((it: any) => {
      const via = normalizeVia(it?.via);
      const duration = str(it?.duration, 60);
      return {
        name: str(it?.name, 160), quantity: str(it?.quantity, 60), instructions: text(it?.instructions, 400),
        ...(via ? { via } : {}),
        ...(duration ? { duration } : {}),
      };
    })
    .filter((it) => it.name.length >= 2)
    .slice(0, max);
}

const sanitizeKits = (raw: unknown) => (Array.isArray(raw) ? raw : [])
  .map((k: any) => ({ id: id(k?.id), name: str(k?.name, 60), exams: sanitizeExamList(k?.exams) }))
  .filter((k) => k.name && k.exams.length)
  .slice(0, 30);

/** Guias de um pedido ("Separar guias" — laboratório / imagem): no máximo 4, e em cada uma só entra
 *  exame que está no pedido. Rótulo curto; lista vazia é descartada. */
const sanitizeGuides = (raw: unknown, exams: readonly string[]): Array<{ label: string; exams: string[] }> => {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set(exams.map((e) => e.toLowerCase()));
  return raw.slice(0, 4)
    .map((g: any) => ({ label: str(g?.label, 60), exams: sanitizeExamList(g?.exams).filter((e) => allowed.has(e.toLowerCase())) }))
    .filter((g) => g.label && g.exams.length);
};

const sanitizeRxTemplates = (raw: unknown) => (Array.isArray(raw) ? raw : [])
  .map((t: any) => ({ id: id(t?.id), name: str(t?.name, 60), items: sanitizeRxItems(t?.items), notes: text(t?.notes, 1000) }))
  .filter((t) => t.name && t.items.length)
  .slice(0, 40);

/* ── extras: assinatura + timbrados (coluna aditiva) ─────────────────────────── */

export interface LetterheadProfile { id: string; label: string; letterhead: ReturnType<typeof sanitizeLetterhead> }
export interface DocExtras { signatureDataUrl: string; letterheads: LetterheadProfile[]; activeLetterheadId: string | null }
export type LetterheadInput = ReturnType<typeof sanitizeLetterhead>;

const letterheadEmpty = (l: LetterheadInput): boolean =>
  !(l.clinicName || l.tagline || l.address || l.cityUf || l.phone || l.email || l.site || l.logoDataUrl || l.doctorName || l.credentials || l.footerNote);

/** Logo inválido/grande demais numa lista de timbrados: campo e índice, para a mensagem. */
const badLogoIn = (raw: unknown): { index: number } | null => {
  if (!Array.isArray(raw)) return null;
  for (let i = 0; i < raw.length; i++) {
    const logo = (raw[i] as any)?.letterhead?.logoDataUrl;
    if (typeof logo === 'string' && logo && (logo.length > LOGO_MAX_CHARS || !IMG_RE.test(logo))) return { index: i + 1 };
  }
  return null;
};

export function sanitizeLetterheads(raw: unknown): LetterheadProfile[] {
  if (!Array.isArray(raw)) return [];
  const out: LetterheadProfile[] = [];
  const used = new Set<string>();
  for (const x of raw.slice(0, LETTERHEADS_MAX)) {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    const letterhead = sanitizeLetterhead(o.letterhead);
    if (letterheadEmpty(letterhead)) continue; // timbrado em branco não entra na lista
    let pid = str(o.id, 40);
    if (!pid || used.has(pid)) pid = id(undefined);
    used.add(pid);
    out.push({ id: pid, label: str(o.label, 40) || str(letterhead.clinicName, 40) || `Timbrado ${out.length + 1}`, letterhead });
  }
  return out;
}

/** Lê a coluna `extras` (JSON nosso, mas lido com defesa: dado antigo ou editado à mão não quebra). */
export function readDocExtras(raw: unknown): DocExtras {
  if (!raw || typeof raw !== 'object') return { signatureDataUrl: '', letterheads: [], activeLetterheadId: null };
  const o = raw as Record<string, unknown>;
  const signatureDataUrl = typeof o.signatureDataUrl === 'string' && o.signatureDataUrl.length <= IMG_MAX_CHARS && IMG_RE.test(o.signatureDataUrl) ? o.signatureDataUrl : '';
  const letterheads = sanitizeLetterheads(o.letterheads);
  const activeLetterheadId = typeof o.activeLetterheadId === 'string' && letterheads.some((l) => l.id === o.activeLetterheadId) ? o.activeLetterheadId : null;
  return { signatureDataUrl, letterheads, activeLetterheadId };
}

const usesExtras = (body: Record<string, unknown>): boolean => 'signatureDataUrl' in body || 'letterheads' in body || 'activeLetterheadId' in body;

/**
 * Decisão pura do PUT (atualização PARCIAL): só o que veio no corpo muda. Regras de coerência:
 *  - escolher `activeLetterheadId` copia esse timbrado para `letterhead` (o ativo, lido por todo mundo);
 *  - salvar `letterhead` direto (tela antiga) atualiza o timbrado ativo DENTRO da lista;
 *  - lista nova sem o ativo → o primeiro da lista vira o ativo.
 * `current.extras === null` = banco sem a coluna: nada de extras é gravado.
 */
export function planDocSettingsUpdate(
  current: { letterhead: unknown; extras: DocExtras | null },
  body: Record<string, unknown>,
): { data: Record<string, unknown>; error?: string } {
  const data: Record<string, unknown> = {};
  if ('letterhead' in body) {
    const logo = (body.letterhead as any)?.logoDataUrl;
    if (typeof logo === 'string' && logo && (logo.length > LOGO_MAX_CHARS || !IMG_RE.test(logo))) {
      return { data, error: 'Logo inválido ou grande demais. Use PNG ou JPG menor.' };
    }
    data.letterhead = sanitizeLetterhead(body.letterhead);
  }
  if ('examKits' in body) data.examKits = sanitizeKits(body.examKits);
  if ('rxTemplates' in body) data.rxTemplates = sanitizeRxTemplates(body.rxTemplates);
  if (!usesExtras(body) && !('letterhead' in body)) return { data };

  // Banco antigo (sem a coluna): segue só com o que sempre teve.
  if (current.extras === null) return { data };

  const ex = current.extras;
  const signatureDataUrl = (() => {
    if (!('signatureDataUrl' in body)) return ex.signatureDataUrl;
    const v = body.signatureDataUrl;
    if (v === '') return ''; // apagar
    return typeof v === 'string' && v.length <= IMG_MAX_CHARS && IMG_RE.test(v) ? v : null;
  })();
  if (signatureDataUrl === null) return { data, error: 'Assinatura inválida ou grande demais. Use PNG ou JPG menor.' };
  const badLogo = badLogoIn(body.letterheads);
  if (badLogo) return { data, error: `Logo do timbrado ${badLogo.index} inválido ou grande demais. Use PNG ou JPG menor.` };
  let letterheads = 'letterheads' in body ? sanitizeLetterheads(body.letterheads) : ex.letterheads;
  let activeLetterheadId = ex.activeLetterheadId;

  if ('letterhead' in body && letterheads.length) {
    // timbrado salvo direto: é o ATIVO que mudou
    let idx = letterheads.findIndex((l) => l.id === activeLetterheadId);
    if (idx < 0) idx = 0;
    activeLetterheadId = letterheads[idx].id;
    letterheads = letterheads.map((l, i) => (i === idx ? { ...l, letterhead: data.letterhead as LetterheadInput } : l));
  }
  if ('activeLetterheadId' in body) {
    const v = body.activeLetterheadId;
    if (v !== null && v !== '' && !letterheads.some((l) => l.id === String(v))) {
      return { data, error: 'Timbrado não encontrado. Salve os timbrados antes de escolher o ativo.' };
    }
    activeLetterheadId = v === null || v === '' ? null : String(v);
  }
  if ('letterheads' in body && activeLetterheadId && !letterheads.some((l) => l.id === activeLetterheadId)) {
    activeLetterheadId = letterheads[0]?.id ?? null; // o ativo saiu da lista: o primeiro assume
  }
  if ('activeLetterheadId' in body || ('letterheads' in body && letterheads.length)) {
    const active = letterheads.find((l) => l.id === activeLetterheadId);
    if (active) data.letterhead = active.letterhead;
  }
  data.extras = { signatureDataUrl, letterheads, activeLetterheadId };
  return { data };
}

const SETTINGS_SELECT = { letterhead: true, examKits: true, rxTemplates: true, extras: true } as const;
const LEGACY_SELECT = { letterhead: true, examKits: true, rxTemplates: true } as const;
/** `withExtras` = o banco tem a coluna `extras` (true sempre que a consulta com ela rodou, mesmo sem linha). */
const settingsOut = (row: any, withExtras = true) => {
  const out: Record<string, unknown> = {
    letterhead: row?.letterhead ?? null,
    examKits: Array.isArray(row?.examKits) ? row.examKits : [],
    rxTemplates: Array.isArray(row?.rxTemplates) ? row.rxTemplates : [],
  };
  // Banco sem a coluna `extras`: a resposta sai sem os campos novos.
  if (withExtras) {
    const x = readDocExtras(row?.extras);
    out.signatureDataUrl = x.signatureDataUrl;
    out.letterheads = x.letterheads;
    out.activeLetterheadId = x.activeLetterheadId;
  }
  return out;
};
const missingTable = (e: unknown) => /relation "doctor_(doc_settings|documents)" does not exist/i.test(String((e as Error)?.message));
const missingExtrasColumn = (e: unknown) => (e as any)?.code === 'P2022' && /extras/i.test(String((e as Error)?.message));

const router = Router();

router.get('/doc-settings', requireDoctor, async (req: any, res, next) => {
  try {
    const row = await prisma.doctorDocSettings.findUnique({ where: { doctorId: req.doctorId }, select: SETTINGS_SELECT });
    res.json(settingsOut(row));
  } catch (e) {
    if (missingTable(e)) { res.json(settingsOut(null, false)); return; }
    if (missingExtrasColumn(e)) {
      try {
        res.json(settingsOut(await prisma.doctorDocSettings.findUnique({ where: { doctorId: req.doctorId }, select: LEGACY_SELECT }), false));
      } catch (e2) {
        if (missingTable(e2)) { res.json(settingsOut(null, false)); return; }
        next(e2);
      }
      return;
    }
    next(e);
  }
});

// Atualização PARCIAL: só o que veio no corpo muda (o timbrado é salvo no Perfil; kits e modelos,
// de dentro do montador; assinatura e lista de timbrados, no Perfil). Assim uma tela não apaga o
// que a outra gravou.
router.put('/doc-settings', requireDoctor, async (req: any, res, next) => {
  try {
    const body = req.body ?? {};
    // Estado atual (a coluna `extras` é aditiva: banco antigo não tem).
    let current: { letterhead: unknown; extras: DocExtras | null };
    try {
      const row = await prisma.doctorDocSettings.findUnique({ where: { doctorId: req.doctorId }, select: { letterhead: true, extras: true } });
      current = { letterhead: row?.letterhead ?? null, extras: readDocExtras(row?.extras) };
    } catch (e) {
      if (!missingExtrasColumn(e)) throw e;
      if (usesExtras(body)) {
        res.status(400).json({ error: 'Assinatura e vários timbrados ainda não estão disponíveis neste servidor: falta a atualização do banco. Tente mais tarde.' });
        return;
      }
      const row = await prisma.doctorDocSettings.findUnique({ where: { doctorId: req.doctorId }, select: LEGACY_SELECT });
      current = { letterhead: row?.letterhead ?? null, extras: null };
    }
    const plan = planDocSettingsUpdate(current, body);
    if (plan.error) { res.status(400).json({ error: plan.error }); return; }
    if (!Object.keys(plan.data).length) { res.status(400).json({ error: 'Nada para salvar.' }); return; }
    const row = await prisma.doctorDocSettings.upsert({
      where: { doctorId: req.doctorId },
      update: plan.data,
      create: { doctorId: req.doctorId, ...plan.data },
      select: SETTINGS_SELECT,
    });
    res.json(settingsOut(row));
  } catch (e) { next(e); }
});

const DOC_SELECT = { id: true, kind: true, payload: true, createdAt: true } as const;

router.get('/patients/:patientId/documents', requireDoctor, async (req: any, res, next) => {
  try {
    const patientId = String(req.params.patientId);
    if (!(await requireExamsShare(req.doctorId, patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    // Só os documentos DESTE médico — outro médico do mesmo paciente não vê a receita alheia.
    const items = await prisma.doctorDocument.findMany({
      where: { doctorId: req.doctorId, patientId },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: DOC_SELECT,
    });
    res.json({ items });
  } catch (e) {
    if (missingTable(e)) { res.json({ items: [] }); return; }
    next(e);
  }
});

router.post('/patients/:patientId/documents', requireDoctor, async (req: any, res, next) => {
  try {
    const patientId = String(req.params.patientId);
    if (!(await requireExamsShare(req.doctorId, patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const kind = String(req.body?.kind ?? '');
    if (!KINDS.has(kind)) { res.status(400).json({ error: 'Tipo de documento inválido.' }); return; }

    const patient = await prisma.patient.findUnique({ where: { id: patientId }, select: { id: true, ownerId: true } });
    if (!patient) { res.status(404).json({ error: 'Paciente não encontrado.' }); return; }

    // Convênio/plano que o médico informou para este documento (até 80 caracteres; vazio = não informado).
    const convenio = str(req.body?.convenio, 80);

    if (kind === 'prescription') {
      const items = sanitizeRxItems(req.body?.items);
      if (!items.length) { res.status(400).json({ error: 'Inclua ao menos um item na receita.' }); return; }
      const doc = await prisma.doctorDocument.create({
        data: { doctorId: req.doctorId, patientId, kind, payload: { items, notes: text(req.body?.notes, 1000), ...(convenio ? { convenio } : {}) } },
        select: DOC_SELECT,
      });
      res.status(201).json({ document: doc, planned: 0 });
      return;
    }

    const exams = sanitizeExamList(req.body?.exams);
    if (!exams.length) { res.status(400).json({ error: 'Selecione ao menos um exame.' }); return; }
    const rawDue = req.body?.collectionPlan?.dueInDays;
    const dueInDays = rawDue == null ? null : Number(rawDue);
    if (dueInDays != null && !ALLOWED_DUE_DAYS.has(dueInDays)) { res.status(400).json({ error: 'Prazo inválido (use 30, 60, 90 ou 180 dias).' }); return; }
    // "Separar guias": laboratório e imagem/endoscopia saem em páginas distintas do documento.
    const split = req.body?.splitGuides === true;

    const doc = await prisma.doctorDocument.create({
      data: { doctorId: req.doctorId, patientId, kind, payload: { exams, indication: text(req.body?.indication, 300), convenio, split, ...(dueInDays != null ? { dueAt: new Date(Date.now() + dueInDays * MS_DAY).toISOString() } : {}) } },
      select: DOC_SELECT,
    });

    // Plano de coleta do paciente: um item por exame que ainda NÃO está pendente (não duplica).
    let planned = 0;
    if (dueInDays != null) {
      const dueAt = new Date(Date.now() + dueInDays * MS_DAY);
      const pending = await prisma.collectionChecklistItem.findMany({ where: { patientId, status: 'pending' }, select: { analyteCanonical: true } });
      const have = new Set(pending.map((p) => p.analyteCanonical));
      const fresh = exams
        .map((name) => ({ analyteName: name, analyteCanonical: canonicalName(name) }))
        .filter((x) => x.analyteCanonical && !have.has(x.analyteCanonical) && (have.add(x.analyteCanonical), true));
      if (fresh.length) {
        const r = await prisma.collectionChecklistItem.createMany({
          data: fresh.map((x) => ({ patientId, doctorId: req.doctorId, analyteName: x.analyteName, analyteCanonical: x.analyteCanonical, dueAt, orderId: doc.id })),
        });
        planned = r.count;
        await prisma.reminder.create({
          data: {
            patientId, ownerId: patient.ownerId, title: 'Plano de coleta', dueDate: dueAt,
            note: 'Você tem exames para coletar — toque para ver.', type: 'exame',
            createdByDoctorId: req.doctorId, notifyOffsetsMin: [1440, 0],
          },
        }).catch(() => { /* o plano vive sem o lembrete */ });
        await sendPushToUser(patient.ownerId, 'Plano de coleta', 'Você tem exames para coletar — toque para ver', { type: 'collection_checklist', patientId: patient.id })
          .catch((e: any) => console.error('[doctor-docs] push do plano falhou:', e?.message));
      }
    }
    res.status(201).json({ document: doc, planned });
  } catch (e) { next(e); }
});

// PDF DE VERDADE (04/12/26): no celular não há impressão direta; o app pede o PDF e abre a folha
// de compartilhamento. Nome do médico, CRM, timbrado e nome do paciente saem do BANCO — o corpo do
// pedido só traz o conteúdo (exames / itens). `at` reimprime um documento antigo com a data dele.
router.post('/patients/:patientId/documents/pdf', requireDoctor, async (req: any, res, next) => {
  try {
    const patientId = String(req.params.patientId);
    if (!(await requireExamsShare(req.doctorId, patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const kind = String(req.body?.kind ?? '');
    if (!KINDS.has(kind)) { res.status(400).json({ error: 'Tipo de documento inválido.' }); return; }
    const exams = sanitizeExamList(req.body?.exams);
    const items = sanitizeRxItems(req.body?.items);
    if (kind === 'exam-order' ? !exams.length : !items.length) { res.status(400).json({ error: 'Documento vazio.' }); return; }
    const [doctor, patient, settings] = await Promise.all([
      prisma.doctor.findUnique({ where: { id: req.doctorId }, select: { name: true, crm: true, crmUf: true, specialty: true } }),
      prisma.patient.findUnique({ where: { id: patientId }, select: { fullName: true } }),
      // Timbrado ATIVO + assinatura (coluna `extras`, aditiva: banco sem ela sai só com o timbrado).
      prisma.doctorDocSettings.findUnique({ where: { doctorId: req.doctorId }, select: { letterhead: true, extras: true } })
        .then((row) => ({ letterhead: (row?.letterhead as any) ?? null, signatureDataUrl: readDocExtras(row?.extras).signatureDataUrl }))
        .catch(() => prisma.doctorDocSettings.findUnique({ where: { doctorId: req.doctorId }, select: { letterhead: true } })
          .then((row) => ({ letterhead: (row?.letterhead as any) ?? null, signatureDataUrl: '' })).catch(() => null)),
    ]);
    if (!doctor || !patient) { res.status(404).json({ error: 'Não encontrado.' }); return; }
    const at = req.body?.at ? new Date(String(req.body.at)) : new Date();
    const pdf = await buildClinicDocPdf({
      kind: kind as 'exam-order' | 'prescription',
      letterhead: settings?.letterhead ?? null,
      signatureDataUrl: settings?.signatureDataUrl ?? '',
      doctor, patientName: patient.fullName, date: Number.isNaN(at.getTime()) ? new Date() : at,
      exams, indication: text(req.body?.indication, 300), items, notes: text(req.body?.notes, 1000),
      convenio: str(req.body?.convenio, 80),
      // "Separar guias": cada guia vira uma folha do mesmo PDF (só entra exame que está no pedido).
      guides: kind === 'exam-order' ? sanitizeGuides(req.body?.guides, exams) : [],
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${kind === 'prescription' ? 'receita' : 'pedido-de-exames'}.pdf"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(pdf);
  } catch (e) { next(e); }
});

// ═══════════════════ RECEITA: BUSCA DE MEDICAMENTO (04/12/26) ═══════════════════
// Atalho de digitação. Duas fontes, nesta ordem:
//  1) o que ESTE médico já prescreveu (nome + a quantidade e o modo de usar que ELE escreveu);
//  2) o catálogo público da CMED/ANVISA (nome, concentração, forma, caixa, tarja).
// Nada aqui sugere dose: o histórico devolve o texto do próprio médico; o catálogo não tem posologia.
router.get('/medicines', requireDoctor, async (req: any, res, next) => {
  try {
    const q = str(req.query?.q, 60);
    const key = foldText(q);
    if (key.length < 3) { res.json({ mine: [], catalog: [] }); return; }
    let mine: Array<{ name: string; quantity: string; instructions: string }> = [];
    try {
      const docs = await prisma.doctorDocument.findMany({ where: { doctorId: req.doctorId, kind: 'prescription' }, orderBy: { createdAt: 'desc' }, take: 150, select: { payload: true } });
      const seen = new Set<string>();
      for (const d of docs) {
        for (const it of sanitizeRxItems((d.payload as any)?.items)) {
          const k = foldText(it.name);
          if (seen.has(k) || !key.split(' ').every((p) => k.includes(p))) continue;
          seen.add(k);
          mine.push(it);
          if (mine.length >= 5) break;
        }
        if (mine.length >= 5) break;
      }
    } catch (e) { if (!missingTable(e)) throw e; mine = []; }
    res.json({ mine, catalog: searchMedicines(q, 12) });
  } catch (e) { next(e); }
});

// ═══════════════════ PEDIDO COMO UNIDADE (04/12/26) ═══════════════════
// O médico vê UM cartão por pedido: quantos exames voltaram e, em cada um, o resultado.
// O resultado de um item é o primeiro valor daquele exame que o paciente enviou DEPOIS do pedido
// (e colhido depois dele) — exame antigo enviado mais tarde não "responde" o pedido.
const DAY_BEFORE = 86_400_000;
type OrderItem = { name: string; canonical: string; status: 'done' | 'manual' | 'pending'; by?: 'doctor' | 'patient'; result: any | null };

/** Pedidos de UM paciente (ficha) ou, sem `patientId`, de toda a carteira nos últimos 180 dias (painel). */
export async function buildOrders(doctorId: string | null, patientId?: string, ownPatientIds?: string[]) {
  // doctorId null = visão do PACIENTE (pedidos de todos os médicos para os perfis dele).
  const docs = await prisma.doctorDocument.findMany({
    where: {
      kind: 'exam-order', ...(doctorId ? { doctorId } : {}),
      ...(patientId ? { patientId } : { createdAt: { gte: new Date(Date.now() - 180 * MS_DAY) }, ...(ownPatientIds ? { patientId: { in: ownPatientIds } } : {}) }),
    },
    orderBy: { createdAt: 'desc' }, take: patientId ? 30 : 200, select: { ...DOC_SELECT, patientId: true, doctorId: true },
  });
  if (!docs.length) return [];
  const pids = Array.from(new Set(docs.map((d) => d.patientId)));
  const oldest = docs[docs.length - 1].createdAt;
  const perDoc = docs.map((d) => ({ d, exams: sanitizeExamList((d.payload as any)?.exams).map((name) => ({ name, canonical: canonicalName(name) })) }));
  const canon = Array.from(new Set(perDoc.flatMap((x) => x.exams.map((e) => e.canonical)).filter(Boolean)));
  const results = canon.length ? await prisma.examItem.findMany({
    where: { nameCanonical: { in: canon }, exam: { patientId: { in: pids }, createdAt: { gte: oldest } } },
    select: {
      nameCanonical: true, valueNumeric: true, valueText: true, unit: true, refLow: true, refHigh: true, refText: true, flag: true, isAbnormal: true, examId: true,
      exam: { select: { createdAt: true, performedAt: true, title: true, patientId: true } },
    },
    orderBy: { exam: { createdAt: 'asc' } },
    take: 4000,
  }) : [];
  let dueByOrder = new Map<string, Date>();
  try {
    const cl = await prisma.collectionChecklistItem.findMany({ where: { orderId: { in: docs.map((d) => d.id) } }, select: { orderId: true, dueAt: true } });
    dueByOrder = new Map(cl.map((c) => [c.orderId as string, c.dueAt]));
  } catch { /* coluna ainda não migrada: segue sem o prazo do plano */ }

  const now = Date.now();
  return perDoc.map(({ d, exams }) => {
    const p = (d.payload ?? {}) as any;
    const received = new Set<string>(Array.isArray(p.received) ? p.received.map(String) : []);
    const patientDone = new Set<string>(Array.isArray(p.patientDone) ? p.patientDone.map(String) : []);
    // Exame que o paciente DISSE ser deste pedido ao enviar: vale mesmo com coleta anterior ao pedido.
    const linked = new Set<string>(Array.isArray(p.linkedExams) ? p.linkedExams.map(String) : []);
    const since = d.createdAt.getTime();
    const items: OrderItem[] = exams.map((e) => {
      const hit = results.find((r) => r.nameCanonical === e.canonical && r.exam.patientId === d.patientId
        && (linked.has(r.examId) || (r.exam.createdAt.getTime() >= since
          && (!r.exam.performedAt || r.exam.performedAt.getTime() >= since - DAY_BEFORE))));
      if (hit) {
        return { ...e, status: 'done', result: {
          examId: hit.examId, examTitle: hit.exam.title ?? null, at: hit.exam.performedAt ?? hit.exam.createdAt, arrivedAt: hit.exam.createdAt,
          valueNumeric: hit.valueNumeric, valueText: hit.valueText, unit: hit.unit, refLow: hit.refLow, refHigh: hit.refHigh, refText: hit.refText,
          flag: hit.flag, isAbnormal: hit.isAbnormal,
        } };
      }
      if (received.has(e.canonical)) return { ...e, status: 'manual', by: 'doctor', result: null };
      if (patientDone.has(e.canonical)) return { ...e, status: 'manual', by: 'patient', result: null };
      return { ...e, status: 'pending', result: null };
    });
    const done = items.filter((i) => i.status !== 'pending').length;
    const dueAt = (p.dueAt ? new Date(p.dueAt) : dueByOrder.get(d.id)) ?? null;
    const state = done === items.length && items.length ? 'complete' : dueAt && dueAt.getTime() < now ? 'expired' : done > 0 ? 'partial' : 'waiting';
    const arrived = items.map((i) => (i.result ? new Date(i.result.arrivedAt).getTime() : 0));
    const lastResultAt = Math.max(0, ...arrived) ? new Date(Math.max(...arrived)) : null;
    // convenio/split: o pedido guarda como saiu na hora — reimprimir repete a mesma folha.
    return {
      id: d.id, patientId: d.patientId, doctorId: d.doctorId, lastResultAt, createdAt: d.createdAt, dueAt, indication: p.indication ?? '', planned: !!dueAt,
      convenio: typeof p.convenio === 'string' ? p.convenio : '', split: p.split === true,
      items, done, total: items.length, abnormal: items.filter((i) => i.result?.isAbnormal).length, state,
    };
  });
}

router.get('/patients/:patientId/orders', requireDoctor, async (req: any, res, next) => {
  try {
    const patientId = String(req.params.patientId);
    if (!(await requireExamsShare(req.doctorId, patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    res.json({ orders: await buildOrders(req.doctorId, patientId) });
  } catch (e) {
    if (missingTable(e)) { res.json({ orders: [] }); return; }
    next(e);
  }
});

// PAINEL: por paciente, o pedido mais recente que JÁ TEM resultado enviado — o "Para hoje" do
// médico mostra "resultado do seu pedido" sem ele precisar abrir ficha por ficha. Só pacientes com
// compartilhamento ATIVO de exames (acesso revogado não vaza resultado pelo painel).
router.get('/orders/results', requireDoctor, async (req: any, res, next) => {
  try {
    const shares = await prisma.doctorShare.findMany({
      where: { doctorId: req.doctorId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      select: { patientId: true, scopes: true },
    });
    const allowed = new Set(shares.filter((s) => s.scopes.includes('exams')).map((s) => s.patientId));
    const orders = (await buildOrders(req.doctorId)).filter((o) => allowed.has(o.patientId) && o.lastResultAt);
    const byPatient = new Map<string, any>();
    for (const o of orders) {
      const cur = byPatient.get(o.patientId);
      if (!cur || o.lastResultAt!.getTime() > new Date(cur.lastResultAt).getTime()) {
        byPatient.set(o.patientId, { patientId: o.patientId, orderId: o.id, orderedAt: o.createdAt, done: o.done, total: o.total, abnormal: o.abnormal, lastResultAt: o.lastResultAt });
      }
    }
    res.json({ items: Array.from(byPatient.values()) });
  } catch (e) {
    if (missingTable(e)) { res.json({ items: [] }); return; }
    next(e);
  }
});

// "Recebi em papel" / desfazer: o médico dá baixa num exame do pedido que não veio pelo app.
router.put('/patients/:patientId/orders/:orderId/received', requireDoctor, async (req: any, res, next) => {
  try {
    const patientId = String(req.params.patientId);
    if (!(await requireExamsShare(req.doctorId, patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const doc = await prisma.doctorDocument.findFirst({ where: { id: String(req.params.orderId), doctorId: req.doctorId, patientId, kind: 'exam-order' }, select: DOC_SELECT });
    if (!doc) { res.status(404).json({ error: 'Pedido não encontrado.' }); return; }
    const p = (doc.payload ?? {}) as any;
    const canonical = canonicalName(str(req.body?.exam, 120));
    const inOrder = sanitizeExamList(p.exams).some((n) => canonicalName(n) === canonical);
    if (!canonical || !inOrder) { res.status(400).json({ error: 'Esse exame não está no pedido.' }); return; }
    const set = new Set<string>(Array.isArray(p.received) ? p.received.map(String) : []);
    const on = req.body?.received !== false;
    if (on) set.add(canonical); else set.delete(canonical);
    await prisma.doctorDocument.update({ where: { id: doc.id }, data: { payload: { ...p, received: Array.from(set) } }, select: { id: true } });
    // o plano do paciente acompanha a baixa (best-effort; some da lista de pendentes dele)
    await prisma.collectionChecklistItem.updateMany({
      where: { patientId, orderId: doc.id, analyteCanonical: canonical, status: on ? 'pending' : 'collected', ...(on ? {} : { collectedExamId: null }) },
      data: on ? { status: 'collected', collectedAt: new Date() } : { status: 'pending', collectedAt: null },
    }).catch(() => { /* coluna ainda não migrada */ });
    const orders = await buildOrders(req.doctorId, patientId);
    res.json({ order: orders.find((o) => o.id === doc.id) ?? null });
  } catch (e) { next(e); }
});

// ═══════════════════ PACIENTE: os pedidos que os médicos fizeram para ele ═══════════════════
// Montado em /api/collection-checklist. O paciente vê cada pedido (de quem é, o que foi pedido, o
// que já voltou), diz a qual pedido um exame enviado responde e marca "já fiz" o que não passa
// pelo app (imagem, laudo em papel).
export const patientRouter = Router();

async function ownOrder(userId: string, orderId: string) {
  const ids = await userPatientIds(userId);
  if (!ids.length) return null;
  return prisma.doctorDocument.findFirst({ where: { id: orderId, kind: 'exam-order', patientId: { in: ids } }, select: { ...DOC_SELECT, patientId: true } });
}

patientRouter.get('/orders', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const ids = await userPatientIds(req.userId!);
    const wanted = typeof req.query.patientId === 'string' && ids.includes(req.query.patientId) ? [req.query.patientId] : ids;
    if (!wanted.length) { res.json({ orders: [] }); return; }
    const orders = await buildOrders(null, undefined, wanted);
    const doctors = orders.length ? await prisma.doctor.findMany({ where: { id: { in: Array.from(new Set(orders.map((o) => o.doctorId))) } }, select: { id: true, name: true, specialty: true } }) : [];
    const byId = new Map(doctors.map((d) => [d.id, d]));
    res.json({ orders: orders.map((o) => ({ ...o, doctorName: byId.get(o.doctorId)?.name ?? 'Médico', doctorSpecialty: byId.get(o.doctorId)?.specialty ?? null })) });
  } catch (e) {
    if (missingTable(e)) { res.json({ orders: [] }); return; }
    next(e);
  }
});

// "Este exame é do pedido X": o envio fica ligado ao pedido (o resultado conta para ele).
patientRouter.put('/orders/:orderId/link', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const doc = await ownOrder(req.userId!, String(req.params.orderId));
    if (!doc) { res.status(404).json({ error: 'Pedido não encontrado.' }); return; }
    const examId = str(req.body?.examId, 60);
    const exam = examId ? await prisma.exam.findFirst({ where: { id: examId, patientId: doc.patientId }, select: { id: true } }) : null;
    if (!exam) { res.status(400).json({ error: 'Exame não encontrado neste perfil.' }); return; }
    const p = (doc.payload ?? {}) as any;
    const linked = Array.from(new Set<string>([...(Array.isArray(p.linkedExams) ? p.linkedExams.map(String) : []), exam.id])).slice(-20);
    await prisma.doctorDocument.update({ where: { id: doc.id }, data: { payload: { ...p, linkedExams: linked } }, select: { id: true } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// "Já fiz" (ou desfazer) num exame que não passa pelo app. O médico vê "paciente informou que fez".
patientRouter.put('/orders/:orderId/done', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const doc = await ownOrder(req.userId!, String(req.params.orderId));
    if (!doc) { res.status(404).json({ error: 'Pedido não encontrado.' }); return; }
    const p = (doc.payload ?? {}) as any;
    const canonical = canonicalName(str(req.body?.exam, 120));
    if (!canonical || !sanitizeExamList(p.exams).some((n) => canonicalName(n) === canonical)) { res.status(400).json({ error: 'Esse exame não está no pedido.' }); return; }
    const set = new Set<string>(Array.isArray(p.patientDone) ? p.patientDone.map(String) : []);
    const on = req.body?.done !== false;
    if (on) set.add(canonical); else set.delete(canonical);
    await prisma.doctorDocument.update({ where: { id: doc.id }, data: { payload: { ...p, patientDone: Array.from(set) } }, select: { id: true } });
    await prisma.collectionChecklistItem.updateMany({
      where: { patientId: doc.patientId, orderId: doc.id, analyteCanonical: canonical, status: on ? 'pending' : 'collected', ...(on ? {} : { collectedExamId: null }) },
      data: on ? { status: 'collected', collectedAt: new Date() } : { status: 'pending', collectedAt: null },
    }).catch(() => { /* coluna ainda não migrada */ });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

export default router;
