// Plano de evolução (03/12/26) — "Mostrar na consulta" (link temporário da ficha de consulta,
// somente leitura) e QR permanente do médico.
//   router       (autenticado, /api/consult-links)          — cria/lista/revoga links do paciente;
//                                                                código de convite do médico; aceite do convite.
//   publicRouter (público, /api/public/consult e /doctor-invite) — metadados, unlock por PIN, ficha,
//                                                                PDF do laudo e dados públicos do convite.
//
// SEGURANÇA (dado de saúde fora do shell logado — mesma filosofia do share de resumo em app.ts):
//   - token opaco de 32 bytes; o banco guarda SÓ o SHA-256; PIN de 6 dígitos com hash HMAC
//     amarrado ao token (utils/consultLink.ts);
//   - expiração curta (4/24/72 h, padrão 24), revogação em 1 toque, máx. 5 links ativos por paciente;
//   - accessToken de 30 min (HMAC) para ficha/PDF — cada uso reconfere o link no banco;
//   - lockout: 8 PINs errados do mesmo link em 15 min → 429 (além do rate-limit por IP do mount);
//   - toda abertura vira AuditLog (CONSULT_LINK_VIEW); resposta pública sempre `Cache-Control: no-store`;
//   - payload MÍNIMO (analysis/consult-ficha.ts): nunca CPF, telefone, e-mail, endereço, foto;
//   - PDF só por endpoint próprio, só de exame que está na ficha, exigindo token + PIN (via accessToken).
import { Router, type Response, type NextFunction } from 'express';
import fs from 'fs';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { prisma } from '../prisma';
import { requireAuth, userPatientIds, type AuthedRequest } from '../middleware/auth';
import { audit } from '../utils/audit';
import { DOCTOR_ACCESS_SELECT, doctorAccessDenial, doctorMayPractice } from '../utils/doctorAccess';
import { resolveExamFile, mediaTypeFromRef } from '../utils/storage';
import { webUrl } from '../utils/emailTemplate';
import { loadConsultFicha, listConsultExamIds, firstNameOf } from '../analysis/consult-ficha';
import {
  ACCESS_TTL_SEC, DEFAULT_HOURS, MAX_ACTIVE_LINKS,
  generateConsultToken, generateInviteCode, generatePin, hashConsultPin, hashConsultToken,
  isValidConsultToken, isValidInviteCode, isValidPin, linkState, lockoutStatus, normalizeHours,
  normalizeInviteScopes, recordLockoutError, signConsultAccess, verifyConsultAccess, verifyConsultPin,
  type LinkState, type LockoutCounter,
} from '../utils/consultLink';

// ───────────────────────── tipos e helpers locais ─────────────────────────

/** Request com identidade de médico (JWT type:'doctor') — middleware LOCAL abaixo. */
interface DoctorRequest extends AuthedRequest {
  doctorId?: string;
}

const LINK_SELECT = {
  id: true, patientId: true, tokenHash: true, pinHash: true,
  expiresAt: true, revokedAt: true, accessCount: true, lastAccessAt: true, createdAt: true,
} as const;
type LinkRow = {
  id: string; patientId: string; tokenHash: string; pinHash: string | null;
  expiresAt: Date; revokedAt: Date | null; accessCount: number; lastAccessAt: Date | null; createdAt: Date;
};

/** Tabela/coluna nova ainda ausente em produção (migration roda no boot do container): nunca 500. */
const isMissingSchema = (e: unknown): boolean => {
  const code = (e as { code?: string } | null)?.code;
  return code === 'P2021' || code === 'P2022';
};
const SCHEMA_PENDING = { code: 'SCHEMA_PENDING', error: 'Recurso em atualização. Tente novamente em alguns minutos.' };

// Preferência (perguntas incluídas?) e lockout do link vivem em app_settings (KV JSON) — sem mexer no schema.
const OPTS_KEY = (linkId: string): string => `consult_link_opts:${linkId}`;
const LOCK_KEY = (linkId: string): string => `consult_lockout:${linkId}`;

async function readOpts(linkId: string): Promise<{ includeQuestions: boolean }> {
  const row = await prisma.appSetting.findUnique({ where: { key: OPTS_KEY(linkId) }, select: { value: true } });
  return { includeQuestions: (row?.value as { includeQuestions?: unknown } | null)?.includeQuestions === true };
}

async function readLockout(linkId: string): Promise<LockoutCounter | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: LOCK_KEY(linkId) }, select: { value: true } });
  const v = row?.value as LockoutCounter | null;
  return v && Number.isFinite(v.windowStart) && Number.isFinite(v.count) ? v : null;
}

async function writeLockout(linkId: string, counter: LockoutCounter): Promise<void> {
  await prisma.appSetting.upsert({ where: { key: LOCK_KEY(linkId) }, update: { value: { ...counter } }, create: { key: LOCK_KEY(linkId), value: { ...counter } } });
}

/** Paciente alvo: `patientId` do body quando pertence ao usuário; ausente → 1º paciente. */
function pickPatientId(pids: string[], raw: unknown): { ok: true; pid: string } | { ok: false; status: number; error: string } {
  if (!pids.length) return { ok: false, status: 400, error: 'Nenhum paciente vinculado.' };
  if (raw == null || raw === '') return { ok: true, pid: pids[0] };
  const id = String(raw);
  if (!pids.includes(id)) return { ok: false, status: 404, error: 'Paciente não encontrado.' };
  return { ok: true, pid: id };
}

const LINK_GONE_MESSAGE = 'Este link expirou ou foi revogado pelo paciente. Peça ao paciente para gerar um novo.';
const NOT_FOUND_BODY = { code: 'LINK_NOT_FOUND', error: 'Link inválido ou não encontrado.' };

type LinkStateRow = Awaited<ReturnType<typeof loadLinkRaw>>;
async function loadLinkRaw(token: string): Promise<{ kind: 'missing' } | { kind: 'gone'; state: Exclude<LinkState, 'ok'> } | { kind: 'ok'; link: LinkRow }> {
  const link = await prisma.consultLink.findUnique({ where: { tokenHash: hashConsultToken(token) }, select: LINK_SELECT });
  if (!link) return { kind: 'missing' };
  const state = linkState(link);
  if (state !== 'ok') return { kind: 'gone', state };
  return { kind: 'ok', link };
}

/** Link USÁVEL pelo token bruto. Em erro responde (404 inexistente, 410 expirado/revogado, 503
 *  schema ausente, 500 pelo errorHandler) e devolve null. */
async function loadLinkOrRespond(token: string, res: Response, next: NextFunction): Promise<LinkRow | null> {
  if (!isValidConsultToken(token)) { res.status(404).json(NOT_FOUND_BODY); return null; }
  let found: LinkStateRow;
  try { found = await loadLinkRaw(token); } catch (e) {
    if (isMissingSchema(e)) { res.status(503).json(SCHEMA_PENDING); return null; }
    next(e);
    return null;
  }
  if (found.kind === 'missing') { res.status(404).json(NOT_FOUND_BODY); return null; }
  if (found.kind === 'gone') { res.status(410).json({ code: found.state === 'revoked' ? 'LINK_REVOKED' : 'LINK_EXPIRED', error: LINK_GONE_MESSAGE }); return null; }
  return found.link;
}

/** Metadados do link MESMO expirado/revogado (a rota de metadados distingue 404 de 410). */
async function loadLinkAnyState(token: string, res: Response, next: NextFunction): Promise<{ link: LinkRow; state: LinkState } | null> {
  if (!isValidConsultToken(token)) { res.status(404).json(NOT_FOUND_BODY); return null; }
  let found: LinkRow | null = null;
  try {
    found = await prisma.consultLink.findUnique({ where: { tokenHash: hashConsultToken(token) }, select: LINK_SELECT });
  } catch (e) {
    if (isMissingSchema(e)) { res.status(503).json(SCHEMA_PENDING); return null; }
    next(e);
    return null;
  }
  if (!found) { res.status(404).json(NOT_FOUND_BODY); return null; }
  const link: LinkRow = found;
  return { link, state: linkState(link) };
}

/** Confere accessToken e link; em erro responde (401/410/404) e devolve null. */
async function guardAccess(req: AuthedRequest, res: Response, next: NextFunction, token: string): Promise<{ link: LinkRow; flags: { questions: boolean }; exp: number } | null> {
  const link = await loadLinkOrRespond(token, res, next);
  if (!link) return null;
  const check = verifyConsultAccess(req.query.access, link.id, link.tokenHash);
  if (!check.ok) {
    const msg = check.reason === 'expired' ? 'Seu acesso expirou. Digite o PIN novamente.' : 'Digite o PIN para abrir a ficha.';
    res.status(401).json({ code: 'ACCESS_REQUIRED', reason: check.reason, error: msg });
    return null;
  }
  return { link, flags: check.flags, exp: check.exp };
}

// ───────────────────────── router AUTENTICADO (paciente) ─────────────────────────

const router = Router();

/** Auth de MÉDICO local (padrão requireJoinIdentity / examRequest.routes.ts — auth.ts é de outro
 *  dono e rejeita token de médico). Valida existência, bloqueio e KYC antes de qualquer dados. */
async function requireDoctorIdentity(req: DoctorRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) { res.status(401).json({ error: 'Não autenticado' }); return; }
  let payload: { type?: string; doctorId?: string };
  try { payload = jwt.verify(header.slice(7), config.jwtSecret) as { type?: string; doctorId?: string }; } catch { res.status(401).json({ error: 'Token inválido ou expirado' }); return; }
  if (payload?.type !== 'doctor' || !payload?.doctorId) { res.status(401).json({ error: 'Token médico inválido.' }); return; }
  const doc = await prisma.doctor.findUnique({ where: { id: payload.doctorId }, select: DOCTOR_ACCESS_SELECT });
  if (!doc) { res.status(401).json({ error: 'Token médico inválido.' }); return; }
  const denial = doctorAccessDenial(doc);
  if (denial) { res.status(denial.status).json(denial.body); return; }
  req.doctorId = doc.id;
  next();
}

/** Cria um link temporário. Token e PIN aparecem SÓ nesta resposta (o banco guarda hashes). */
router.post('/', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const body = req.body ?? {};
    const picked = pickPatientId(pids, body.patientId);
    if (!picked.ok) { res.status(picked.status).json({ error: picked.error }); return; }
    const hours = body.hours == null || body.hours === '' ? DEFAULT_HOURS : normalizeHours(body.hours);
    if (!hours) { res.status(400).json({ error: 'Validade inválida. Use 4, 24 ou 72 horas.' }); return; }
    const customPin = typeof body.pin === 'string' ? body.pin.trim() : '';
    if (customPin && !isValidPin(customPin)) { res.status(400).json({ error: 'O PIN deve ter 6 dígitos.' }); return; }
    const includeQuestions = body.includeQuestions === true;
    const now = new Date();

    const active = await prisma.consultLink.count({ where: { patientId: picked.pid, revokedAt: null, expiresAt: { gt: now } } });
    if (active >= MAX_ACTIVE_LINKS) {
      res.status(409).json({ code: 'CONSULT_LINK_LIMIT', error: `Você já tem ${MAX_ACTIVE_LINKS} links ativos. Revogue um para gerar outro.` });
      return;
    }

    // Token novo a cada tentativa: colisão do tokenHash único é astronômica, mas o retry custa nada.
    let created: LinkRow | null = null;
    let token = '';
    let pinFinal = '';
    for (let attempt = 0; attempt < 3 && !created; attempt++) {
      token = generateConsultToken();
      pinFinal = customPin || generatePin();
      const tokenHash = hashConsultToken(token);
      created = await prisma.consultLink.create({
        data: {
          patientId: picked.pid,
          ownerId: req.userId!,
          tokenHash,
          pinHash: hashConsultPin(pinFinal, tokenHash),
          expiresAt: new Date(now.getTime() + hours * 3_600_000),
        },
        select: LINK_SELECT,
      }).catch((e: unknown) => { if ((e as { code?: string })?.code === 'P2002') return null; throw e; });
    }
    if (!created) { res.status(500).json({ error: 'Não foi possível gerar o link. Tente novamente.' }); return; }

    await prisma.appSetting.upsert({ where: { key: OPTS_KEY(created.id) }, update: { value: { includeQuestions } }, create: { key: OPTS_KEY(created.id), value: { includeQuestions } } });
    await audit('CONSULT_LINK_CREATE', req, { actorType: 'USER', actorId: req.userId, targetType: 'CONSULT_LINK', targetId: created.id, after: { patientId: picked.pid, hours, includeQuestions } });
    res.status(201).json({
      id: created.id,
      token,
      url: webUrl(`/#/consulta/${token}`),
      pin: pinFinal,
      expiresAt: created.expiresAt.toISOString(),
      includeQuestions,
    });
  } catch (e) {
    if (!isMissingSchema(e)) next(e);
    else res.status(503).json(SCHEMA_PENDING);
  }
});

/** Links ATIVOS (não expirados, não revogados) do paciente — sem token. */
router.get('/', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const q = req.query.patientId;
    const only = typeof q === 'string' && q ? q : null;
    if (only && !pids.includes(only)) { res.status(404).json({ error: 'Paciente não encontrado.' }); return; }
    const rows = await prisma.consultLink.findMany({
      where: { patientId: only ?? { in: pids }, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: { ...LINK_SELECT, patient: { select: { fullName: true } } },
    });
    const opts = rows.length
      ? await prisma.appSetting.findMany({ where: { key: { in: rows.map((r) => OPTS_KEY(r.id)) } }, select: { key: true, value: true } })
      : [];
    const withQuestions = new Set(opts.filter((o) => (o.value as { includeQuestions?: unknown })?.includeQuestions === true).map((o) => o.key));
    res.json({
      items: rows.map((r) => ({
        id: r.id,
        patientId: r.patientId,
        patientFirstName: firstNameOf(r.patient.fullName),
        createdAt: r.createdAt.toISOString(),
        expiresAt: r.expiresAt.toISOString(),
        accessCount: r.accessCount,
        lastAccessAt: r.lastAccessAt ? r.lastAccessAt.toISOString() : null,
        hasPin: !!r.pinHash,
        includeQuestions: withQuestions.has(OPTS_KEY(r.id)),
      })),
    });
  } catch (e) {
    if (!isMissingSchema(e)) next(e);
    else res.status(503).json(SCHEMA_PENDING);
  }
});

/** Revoga em 1 toque: o link para de abrir na hora (inclusive com accessToken já emitido). */
router.delete('/:id', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const row = await prisma.consultLink.findFirst({ where: { id: String(req.params.id), patientId: { in: pids } }, select: { id: true, revokedAt: true, patientId: true } });
    if (!row) { res.status(404).json({ error: 'Link não encontrado.' }); return; }
    if (!row.revokedAt) {
      await prisma.consultLink.update({ where: { id: row.id }, data: { revokedAt: new Date() } });
      await audit('CONSULT_LINK_REVOKE', req, { actorType: 'USER', actorId: req.userId, targetType: 'CONSULT_LINK', targetId: row.id, after: { patientId: row.patientId } });
    }
    await prisma.appSetting.deleteMany({ where: { key: { in: [OPTS_KEY(row.id), LOCK_KEY(row.id)] } } });
    res.json({ ok: true });
  } catch (e) {
    if (!isMissingSchema(e)) next(e);
    else res.status(503).json(SCHEMA_PENDING);
  }
});

// ───────────────────────── QR permanente do médico ─────────────────────────

/** Código atual do médico (para o cartão do portal sem regenerar). 404 quando ainda não gerou. */
router.get('/doctor-invite-code', requireDoctorIdentity, async (req: DoctorRequest, res, next) => {
  try {
    const doc = await prisma.doctor.findUnique({ where: { id: req.doctorId! }, select: { ...DOCTOR_ACCESS_SELECT, inviteCode: true } });
    if (!doc || !doctorMayPractice(doc)) {
      res.status(403).json({ code: 'VERIFICATION_REQUIRED', error: 'Confirme sua identidade para usar o QR de consultório.' });
      return;
    }
    if (!doc.inviteCode) { res.status(404).json({ code: 'NO_INVITE_CODE', error: 'Gere seu QR de consultório.' }); return; }
    res.json({ code: doc.inviteCode, url: webUrl(`/#/convite-medico/${doc.inviteCode}`) });
  } catch (e) {
    if (!isMissingSchema(e)) next(e);
    else res.status(503).json(SCHEMA_PENDING);
  }
});

/** Só médico com identidade verificada (doctorMayPractice) gera/regenera. O código antigo deixa de valer. */
router.post('/doctor-invite-code', requireDoctorIdentity, async (req: DoctorRequest, res, next) => {
  try {
    const doc = await prisma.doctor.findUnique({ where: { id: req.doctorId! }, select: DOCTOR_ACCESS_SELECT });
    if (!doc || !doctorMayPractice(doc)) {
      res.status(403).json({ code: 'VERIFICATION_REQUIRED', error: 'Confirme sua identidade para gerar o QR de consultório.' });
      return;
    }
    let code = generateInviteCode();
    for (let attempt = 0; attempt < 5; attempt++) {
      const clash = await prisma.doctor.findUnique({ where: { inviteCode: code }, select: { id: true } });
      if (!clash) break;
      code = generateInviteCode();
    }
    await prisma.doctor.update({ where: { id: doc.id }, data: { inviteCode: code } });
    await audit('DOCTOR_INVITE_CODE_CREATED', req, { actorType: 'DOCTOR', actorId: doc.id, targetType: 'DOCTOR', targetId: doc.id });
    res.status(201).json({ code, url: webUrl(`/#/convite-medico/${code}`) });
  } catch (e) {
    if (!isMissingSchema(e)) next(e);
    else res.status(503).json(SCHEMA_PENDING);
  }
});

/** Paciente (logado) aceita o convite do médico: cria/reativa o DoctorShare com os escopos que ele
 *  ESCOLHEU (creditsCharged 0 — compartilhar é grátis) + o vínculo privado "Meus médicos". */
router.post('/doctor-invite/:code/accept', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const code = String(req.params.code);
    if (!isValidInviteCode(code)) { res.status(404).json({ code: 'INVITE_NOT_FOUND', error: 'Convite não encontrado.' }); return; }
    const pids = await userPatientIds(req.userId!);
    const picked = pickPatientId(pids, req.body?.patientId);
    if (!picked.ok) { res.status(picked.status).json({ error: picked.error }); return; }
    const scopes = normalizeInviteScopes(req.body?.scopes);
    if (!scopes.length) { res.status(400).json({ error: 'Escolha pelo menos uma opção de compartilhamento.' }); return; }

    const doctor = await prisma.doctor.findUnique({
      where: { inviteCode: code },
      select: { id: true, name: true, specialty: true, crm: true, crmUf: true, blocked: true, verificationStatus: true },
    });
    if (!doctor) { res.status(404).json({ code: 'INVITE_NOT_FOUND', error: 'Convite não encontrado. Peça um novo QR ao médico.' }); return; }
    if (!doctorMayPractice(doctor)) {
      res.status(403).json({ code: 'VERIFICATION_REQUIRED', error: 'Este médico ainda não confirmou a identidade no Dr. Exame. O vínculo fica para depois disso.' });
      return;
    }

    // examIds: só exames DESTE paciente (id de outra conta cai fora, sem vazar existência).
    const wanted = Array.isArray(req.body?.examIds) ? req.body.examIds.filter((x: unknown): x is string => typeof x === 'string').slice(0, 200) : [];
    const examIds = wanted.length
      ? (await prisma.exam.findMany({ where: { id: { in: wanted }, patientId: picked.pid }, select: { id: true } })).map((e) => e.id)
      : [];

    const existing = await prisma.doctorShare.findUnique({ where: { patientId_doctorId: { patientId: picked.pid, doctorId: doctor.id } }, select: { id: true, examIds: true } });
    // Reativar um compartilhamento que JÁ tinha recorte de exames sem alargar o alcance na calada:
    // se a pessoa não escolheu exames agora (lista vazia = "todos" neste app), fica o recorte antigo.
    const finalExamIds = existing && !wanted.length ? existing.examIds : examIds;
    const share = existing
      ? await prisma.doctorShare.update({ where: { id: existing.id }, data: { active: true, scopes, examIds: finalExamIds, revokedAt: null, expiresAt: null } })
      : await prisma.doctorShare.create({ data: { patientId: picked.pid, doctorId: doctor.id, scopes, examIds: finalExamIds, creditsCharged: 0, active: true } });

    // Vínculo privado em "Meus médicos" (best-effort: falha aqui nunca derruba o compartilhamento).
    await prisma.patientDoctorLink.upsert({
      where: { patientId_doctorId: { patientId: picked.pid, doctorId: doctor.id } },
      update: {},
      create: { patientId: picked.pid, doctorId: doctor.id, source: 'invite' },
    }).catch(() => {});

    await audit('DOCTOR_INVITE_ACCEPTED', req, {
      actorType: 'USER', actorId: req.userId, targetType: 'DOCTOR_SHARE', targetId: share.id,
      after: { patientId: picked.pid, doctorId: doctor.id, scopes, exams: finalExamIds.length, reactivated: !!existing },
    });
    res.status(existing ? 200 : 201).json({
      doctor: { id: doctor.id, name: doctor.name, specialty: doctor.specialty, crm: doctor.crm, crmUf: doctor.crmUf },
      scopes,
      examIds: finalExamIds,
    });
  } catch (e) {
    if (!isMissingSchema(e)) next(e);
    else res.status(503).json(SCHEMA_PENDING);
  }
});

// ───────────────────────── router PÚBLICO (sem login; rate-limit por IP no mount) ─────────────────────────

export const publicRouter = Router();

// Dado de saúde em navegador de consultório: nada em cache (nem o HTML/JSON de erro).
publicRouter.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

/** Metadados mínimos antes do PIN (o consultório confere que é o paciente certo). Códigos de 8 chars
 *  do QR do médico caem aqui também (mesmo router montado em /doctor-invite); qualquer outra coisa
 *  naquele mount é o convite antigo por token (app.ts) e segue adiante. */
publicRouter.get('/:key', async (req: AuthedRequest, res, next) => {
  try {
    const key = String(req.params.key);
    if (isValidInviteCode(key)) {
      const doctor = await prisma.doctor.findUnique({
        where: { inviteCode: key },
        select: { name: true, specialty: true, crm: true, crmUf: true, clinicName: true, city: true, clinicCity: true, blocked: true, verificationStatus: true },
      });
      // 404 também para médico bloqueado/não verificado: o QR só vale para quem pode atender.
      if (!doctor || !doctorMayPractice(doctor)) { res.status(404).json({ code: 'INVITE_NOT_FOUND', error: 'Convite não encontrado.' }); return; }
      res.json({
        name: doctor.name, specialty: doctor.specialty ?? null, crm: doctor.crm ?? null, crmUf: doctor.crmUf ?? null,
        clinicName: doctor.clinicName ?? null, city: doctor.city ?? doctor.clinicCity ?? null,
      });
      return;
    }
    if (!isValidConsultToken(key)) {
      if (req.baseUrl.endsWith('/doctor-invite')) { next(); return; }
      res.status(404).json(NOT_FOUND_BODY);
      return;
    }
    const any = await loadLinkAnyState(key, res, next);
    if (!any) return;
    if (any.state !== 'ok') {
      res.status(410).json({ code: any.state === 'revoked' ? 'LINK_REVOKED' : 'LINK_EXPIRED', error: LINK_GONE_MESSAGE });
      return;
    }
    const lock = lockoutStatus(await readLockout(any.link.id));
    const patient = await prisma.patient.findUnique({ where: { id: any.link.patientId }, select: { fullName: true } });
    res.json({
      expiresAt: any.link.expiresAt.toISOString(),
      hasPin: !!any.link.pinHash,
      patientFirstName: firstNameOf(patient?.fullName),
      locked: lock.locked,
      attemptsLeft: lock.attemptsLeft,
      retryAfterSec: lock.retryAfterSec,
    });
  } catch (e) {
    if (!isMissingSchema(e)) next(e);
    else res.status(503).json(SCHEMA_PENDING);
  }
});

/** PIN certo → accessToken de 30 min + payload. PIN errado → 401 e conta no lockout (8 em 15 min → 429). */
publicRouter.post('/:token/unlock', async (req: AuthedRequest, res, next) => {
  try {
    const link = await loadLinkOrRespond(String(req.params.token), res, next);
    if (!link) return;

    const counter = await readLockout(link.id);
    const lock = lockoutStatus(counter);
    if (lock.locked) {
      res.status(429).json({ code: 'PIN_LOCKED', error: `Muitas tentativas. Aguarde ${Math.ceil(lock.retryAfterSec / 60)} min e tente de novo.`, attemptsLeft: 0, retryAfterSec: lock.retryAfterSec });
      return;
    }

    const pin = req.body?.pin;
    if (!isValidPin(pin)) {
      res.status(401).json({ code: 'PIN_REQUIRED', error: 'Informe o PIN de 6 dígitos que o paciente te passou.', attemptsLeft: lock.attemptsLeft });
      return;
    }
    if (!verifyConsultPin(pin, link.tokenHash, link.pinHash)) {
      const updated = recordLockoutError(counter);
      await writeLockout(link.id, updated);
      const after = lockoutStatus(updated);
      await audit('CONSULT_LINK_PIN_FAILED', req, { actorType: 'SYSTEM', targetType: 'CONSULT_LINK', targetId: link.id, after: { patientId: link.patientId, errors: after.errors } });
      if (after.locked) {
        res.status(429).json({ code: 'PIN_LOCKED', error: `Muitas tentativas. Aguarde ${Math.ceil(after.retryAfterSec / 60)} min e tente de novo.`, attemptsLeft: 0, retryAfterSec: after.retryAfterSec });
        return;
      }
      res.status(401).json({ code: 'PIN_WRONG', error: 'PIN incorreto.', attemptsLeft: after.attemptsLeft });
      return;
    }

    // PIN certo: zeramos o contador e abrimos a ficha como ela está AGORA (nada é cacheado).
    await prisma.appSetting.deleteMany({ where: { key: LOCK_KEY(link.id) } });
    const opts = await readOpts(link.id);
    const now = new Date();
    const payload = await loadConsultFicha(link.patientId, { includeQuestions: opts.includeQuestions, now });
    await prisma.consultLink.update({ where: { id: link.id }, data: { accessCount: { increment: 1 }, lastAccessAt: now } });
    await audit('CONSULT_LINK_VIEW', req, { actorType: 'SYSTEM', targetType: 'CONSULT_LINK', targetId: link.id, after: { kind: 'unlock', patientId: link.patientId, questions: opts.includeQuestions } });
    res.json({
      accessToken: signConsultAccess(link.id, link.tokenHash, { questions: opts.includeQuestions }, now.getTime()),
      payload,
      expiresAt: link.expiresAt.toISOString(),
      accessExpiresAt: new Date(now.getTime() + ACCESS_TTL_SEC * 1000).toISOString(),
    });
  } catch (e) {
    if (!isMissingSchema(e)) next(e);
    else res.status(503).json(SCHEMA_PENDING);
  }
});

/** Ficha completa com o accessToken (recarregar a página em até 30 min sem redigitar o PIN). */
publicRouter.get('/:token/ficha', async (req: AuthedRequest, res, next) => {
  try {
    const access = await guardAccess(req, res, next, String(req.params.token));
    if (!access) return;
    const now = new Date();
    const payload = await loadConsultFicha(access.link.patientId, { includeQuestions: access.flags.questions, now });
    await audit('CONSULT_LINK_VIEW', req, { actorType: 'SYSTEM', targetType: 'CONSULT_LINK', targetId: access.link.id, after: { kind: 'ficha', patientId: access.link.patientId } });
    res.json({ payload, expiresAt: access.link.expiresAt.toISOString(), accessExpiresAt: new Date(access.exp * 1000).toISOString() });
  } catch (e) {
    if (!isMissingSchema(e)) next(e);
    else res.status(503).json(SCHEMA_PENDING);
  }
});

/** Laudo original (PDF) — só de exame que está na ficha, só com accessToken. */
publicRouter.get('/:token/exams/:examId/pdf', async (req: AuthedRequest, res, next) => {
  try {
    const access = await guardAccess(req, res, next, String(req.params.token));
    if (!access) return;
    const examId = String(req.params.examId);
    const allowed = await listConsultExamIds(access.link.patientId);
    if (!allowed.has(examId)) { res.status(404).json({ error: 'Laudo não disponível neste link.' }); return; }
    const exam = await prisma.exam.findUnique({ where: { id: examId }, select: { filePath: true, title: true } });
    if (!exam?.filePath) { res.status(404).json({ error: 'Arquivo não encontrado.' }); return; }
    await audit('CONSULT_LINK_VIEW', req, { actorType: 'SYSTEM', targetType: 'CONSULT_LINK', targetId: access.link.id, after: { kind: 'pdf', patientId: access.link.patientId, examId } });

    // Mesmo leitor de /api/exams/:id/file (S3 → redirect pré-assinado 15 min; disco → stream).
    // Nome do arquivo sem dado do paciente (só o título do exame, ASCII).
    const safeTitle = String(exam.title || 'laudo').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).toLowerCase() || 'laudo';
    res.setHeader('Content-Type', mediaTypeFromRef(exam.filePath)); // application/pdf para .pdf; imagem enviada como exame mantém o tipo certo
    res.setHeader('Content-Disposition', `inline; filename="${safeTitle}.pdf"`);
    const r = await resolveExamFile(exam.filePath);
    if (r.kind === 'url') { res.redirect(302, r.url as string); return; }
    const stream = fs.createReadStream(r.file as string);
    stream.on('error', () => {
      if (!res.headersSent) { res.setHeader('Content-Type', 'application/json'); res.status(404).json({ error: 'Arquivo não encontrado.' }); }
      else res.end();
    });
    stream.pipe(res);
  } catch (e) {
    if (!isMissingSchema(e)) next(e);
    else res.status(503).json(SCHEMA_PENDING);
  }
});

export default router;
