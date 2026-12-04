import { auditLog } from '../middleware/auditLog';
import { collapseAdjacentNearDupes } from '../analysis/dedup';
import { medianRefRange } from '../utils/range';
import { audit } from '../utils/audit';
import { synthesizeExamTitle } from '../utils/examIdentity';
import { doctorAnswerEmail, doctorPlanEmail, teleconsultaEmail, webUrl } from '../utils/emailTemplate';
import { saveAnalysisDoc, getLatestAnalysisDoc, DOC_KIND } from '../utils/analysisDoc';
import { validate, schemas } from '../middleware/validate';
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import path from 'path';
import fs from 'fs';
import { prisma } from '../prisma';
import { notifyTeleconsultaNotHeld } from '../utils/teleconsultaNotify';
import { hashPassword, comparePassword } from '../auth/jwt';
import { issueOtp, verifyOtp } from '../auth/otp';
import { sendEmail } from '../utils/mailer';
import { otpEmail } from '../utils/emailTemplate';
import { config, hasOpenPix, hasAsaas } from '../config';
import { upload } from '../middleware/upload';
import { saveDoctorPhoto, resolvePatientPhoto, resolveExamFile } from '../utils/storage';
import { sendPushToUser } from '../utils/push';
import { hasMeetConfig, meetAuthUrl, meetRedirectUri, exchangeMeetCode, createMeetSpace } from '../utils/meet';
import { hasLiveKitConfig, createLiveKitRoom } from '../utils/livekit';
import { createId } from '@paralleldrive/cuid2';
import { REMINDER_RECURRENCES } from '../utils/reminderConstants';
import { getTeleconsultaConfig } from '../utils/settings';
import { createPixCharge } from '../payments/pix-provider';
import { getAsaasPaymentStatus, ASAAS_RECEIVED_STATUSES } from '../payments/asaas-provider';
import { payerCpfFor, publicNotifyUrl } from '../utils/teleconsultaPix';
import { encryptPII, decryptPII } from '../utils/crypto';
import { evaluateMfaOnLogin, verifyChallenge, getStatus as mfaStatus, startSetup as mfaStart, confirmSetup as mfaConfirm, disableMfa as mfaDisable } from '../utils/mfa';
import { requireAuth, AuthedRequest, requirePhotoToken } from '../middleware/auth';
import { lookupCfm, cfmState, BR_UFS } from '../utils/cfm';
import { notifyKycAdmin } from '../kyc/notify';
import { buildCurrentHealthSummary, priorityOfItem, PRIORITY_RANK } from '../analysis/health-state';
import { latestRiskAssessment, buildRiskAssessment } from '../analysis/risk-service';
import { summarizePatterns } from '../analysis/health-patterns';
import { RISK_RULES } from '../analysis/risk-rules';
import { generateActionPlan } from '../analysis/risk-action-plan';
import { generateConsolidatedSummary } from '../analysis/health-summary';
import { generateSoap } from '../analysis/doctor-soap';
import { AI_REFUSAL_MESSAGE } from '../analysis/doctor-system';
import { cachedDoctorAssist, generateDoctorAssist } from '../analysis/doctor-assist';
import { appendAiFooter } from '../utils/aiFooter';
import { suggestCid10 } from '../analysis/cid10';
import { searchCid10 } from '../utils/cid10';
import { encryptedCpfData, maskStoredCpf } from '../utils/cpf';
import { dedupSourceExams } from '../utils/dedup-source-exams';
import { resolveCommissionRule, coerceSnapshot } from '../finance/rules';
import { computeCompletionSplit } from '../finance/ledger';
import { buildExamReportPdf } from '../utils/examPdf';
import { deriveTrialConditions, fetchTrials, coerceCachedStudies, type TrialStudy } from '../analysis/clinical-trials';
import { doctorWithCrm } from '../utils/doctorTitle';
import { DOCTOR_ACCESS_SELECT, doctorAccessDenial, doctorMayPractice } from '../utils/doctorAccess';

// Especialidades base (espelha o front-end). O dropdown real = base ∪ especialidades que já existem no banco.
const BASE_SPECIALTIES = [
  'Clinico Geral', 'Cardiologista', 'Endocrinologista', 'Gastroenterologista',
  'Ginecologista', 'Hematologista', 'Neurologista', 'Ortopedista', 'Pneumologista',
  'Psiquiatra', 'Reumatologista', 'Urologista', 'Dermatologista', 'Oftalmologista',
  'Otorrinolaringologista', 'Pediatra', 'Geriatra', 'Oncologista', 'Nefrologista',
  'Infectologista', 'Hepatologista', 'Cirurgiao Geral', 'Angiologista', 'Nutrologista',
  'Medico do Trabalho', 'Medico de Familia', 'Outro',
];

// Normaliza a chave do CRM. Com UF explícita → "base-UF" (remove sufixo "-XX" se já vier anexado,
// p/ não virar "12345-SP-SP"). Sem UF → mantém EXATAMENTE como digitado (compatível c/ dados legados
// como "B-SP", "999-SP" — a chave @unique continua batendo).
export function normalizeCrmKey(crm?: string, uf?: string): { crm: string; uf: string | null } | null {
  const raw = String(crm ?? '').trim();
  if (!raw) return null;
  const ufClean = String(uf ?? '').trim().match(/^[A-Za-z]{2}$/)?.[0]?.toUpperCase() || null;
  if (!ufClean) return { crm: raw, uf: null };
  const base = raw.replace(/[-/\s]\s*[A-Za-z]{2}\s*$/, '').trim() || raw;
  return { crm: `${base}-${ufClean}`, uf: ufClean };
}

/**
 * CRM CANÔNICO do cadastro (principal e convite) — revisão final do KYC (I6b/I7). Número = só dígitos (3–7; sem
 * pontuação, letras ou UF); UF = `uf` informada OU, se ausente, o sufixo do próprio CRM ("12345-SP"), e tem de
 * pertencer a BR_UFS; chave = `${número}-${UF}`. "116739-sp", "116.739" e "116739-SP-RJ" viram UMA chave (antes eram
 * chaves distintas: burlavam CRM_IN_USE_UNVERIFIED e o agrupamento das tentativas de KYC) e "000000-ZZ" não passa.
 * É a mesma chave que o lookup do paciente (`${dígitos}-${UF}`) e o KYC (dígitos + UF) usam. null = inválido.
 */
export function canonicalCrm(crm: unknown, uf?: unknown): { key: string; digits: string; uf: string } | null {
  const raw = String(crm ?? '').trim();
  const digits = raw.replace(/[-/\s]*[A-Za-z]{2}\s*$/, '').replace(/\D/g, '');
  const ufIn = String(uf || raw.match(/([A-Za-z]{2})\s*$/)?.[1] || '').trim().toUpperCase();
  if (!/^\d{3,7}$/.test(digits) || !BR_UFS.has(ufIn)) return null;
  return { key: `${digits}-${ufIn}`, digits, uf: ufIn };
}

/** E-mail NEUTRO de um placeholder (conta sem senha criada por paciente): é o que ele passa a ter quando o e-mail digitado
 *  por um paciente é solto (m5, 2ª rodada da revisão final). Único por id. */
export const placeholderEmail = (id: string): string => `pending-${id}@invite.com`;
/**
 * m5: o placeholder (passwordHash 'pending-invite') guarda o e-mail que um PACIENTE digitou ao compartilhar — dado não
 * verificado que não pode bloquear o cadastro do médico de verdade. Solta o e-mail (volta ao neutro) para o cadastro seguir.
 * false = não dá para soltar (não é placeholder, ou o e-mail já é o neutro): o chamador responde 409.
 */
export async function releasePlaceholderEmail(holder: { id: string; email: string; passwordHash: string }): Promise<boolean> {
  if (holder.passwordHash !== 'pending-invite' || holder.email === placeholderEmail(holder.id)) return false;
  await prisma.doctor.update({ where: { id: holder.id }, data: { email: placeholderEmail(holder.id) } });
  return true;
}

/**
 * ALERTA AO DONO de CRM disputado (revisão final M10): cada cadastro conflitante mandava e-mail ao dono + linha de
 * audit, sem limite (120/min/IP) — dava p/ esgotar a cota do SMTP e quebrar os e-mails de OTP. O E-MAIL passa a sair no
 * máximo 1 vez por hora por chave de CRM; a linha de audit continua em TODOS os conflitos. Map em memória do processo
 * (perder no restart = 1 e-mail a mais, sem dano); as chaves são só CRMs de contas JÁ existentes e não verificadas.
 */
const CRM_CONFLICT_ALERT_EVERY_MS = 60 * 60 * 1000;
const crmConflictAlertAt = new Map<string, number>();
export function resetCrmConflictAlertThrottleForTests(): void { crmConflictAlertAt.clear(); }
function shouldAlertCrmConflict(crmKey: string, nowMs: number = Date.now()): boolean {
  const last = crmConflictAlertAt.get(crmKey);
  if (last !== undefined && nowMs - last < CRM_CONFLICT_ALERT_EVERY_MS) return false;
  crmConflictAlertAt.set(crmKey, nowMs);
  if (crmConflictAlertAt.size > 1000) { // poda: janelas vencidas já não seguram nada
    for (const [key, at] of crmConflictAlertAt) if (nowMs - at >= CRM_CONFLICT_ALERT_EVERY_MS) crmConflictAlertAt.delete(key);
  }
  return true;
}

/**
 * CÓDIGO DE VERIFICAÇÃO do e-mail do médico (OTP). Fonte única do e-mail "Ative sua conta" — usada pelo /register e,
 * desde a 2ª rodada da revisão final (B2-2), também pelo /login de conta com e-mail NÃO verificado. Antes só o /register
 * emitia o código: o médico do CONVITE recebe o JWT sem OTP e, quando ele vence (7 dias), o login cai na tela de código
 * sem nenhum código enviado — ficava trancado para fora. No máximo 1 envio por e-mail a cada 60 s (Map em memória do
 * processo; perder no restart = 1 e-mail a mais) para o login não virar bomba de e-mail; o /register também marca a
 * janela (um login logo depois do cadastro não manda um 2º código).
 */
const DOCTOR_OTP_RESEND_MS = 60_000;
const doctorOtpSentAt = new Map<string, number>();
export function resetDoctorOtpThrottleForTests(): void { doctorOtpSentAt.clear(); }
function sendDoctorVerificationOtp(mail: string, name: string, tag: string): void {
  const nowMs = Date.now();
  doctorOtpSentAt.set(mail, nowMs);
  if (doctorOtpSentAt.size > 1000) { // poda: janelas vencidas já não seguram nada
    for (const [key, at] of doctorOtpSentAt) if (nowMs - at >= DOCTOR_OTP_RESEND_MS) doctorOtpSentAt.delete(key);
  }
  const code = issueOtp(mail);
  sendEmail({ to: mail, subject: 'Ative sua conta — Portal do Médico (Meus Exames)', html: otpEmail(String(name), code) })
    .catch((e: any) => console.error(`[${tag}] falha SMTP verificação:`, e?.message));
}

const router = Router();

function serializeDoctor<T extends Record<string, any>>(doctor: T | null): any {
  if (!doctor) return doctor;
  const { cpfEncrypted, cpfIv, cpfHash, cpfLast4, ...rest } = doctor;
  return {
    ...rest,
    cpfMasked: maskStoredCpf({ cpfLast4: doctor.cpfLast4, cpfEncrypted, cpfIv }),
    hasCpf: !!(cpfHash || cpfEncrypted),
    identityLocked: !!doctor.identityLockedAt,
  };
}

// === AUTH MÉDICO (separada do paciente) ===
const signDoctorToken = (doctorId: string) => jwt.sign({ doctorId, type: 'doctor' }, config.jwtSecret, { expiresIn: '7d' });
const verifyDoctorToken = (token: string): any => { try { const p: any = jwt.verify(token, config.jwtSecret); return p.type === 'doctor' ? p : null; } catch { return null; } };

// Política única (utils/doctorAccess.ts, spec §7): bloqueado → 403 DOCTOR_BLOCKED; quem não pode
// atender → 403 VERIFICATION_REQUIRED. Onboarding (perfil/senha/foto/MFA/plano) usa
// requireDoctorOnboarding, que só barra bloqueado.
const makeRequireDoctor = (allowUnverified: boolean) => async (req: any, res: any, next: any) => {
  const auth = req.headers.authorization;
  if (!auth?.startsWith('Bearer ')) { res.status(401).json({ error: 'Token obrigatório.' }); return; }
  const payload = verifyDoctorToken(auth.slice(7));
  if (!payload?.doctorId) { res.status(401).json({ error: 'Token médico inválido.' }); return; }
  const doc = await prisma.doctor.findUnique({ where: { id: payload.doctorId }, select: DOCTOR_ACCESS_SELECT });
  if (!doc) { res.status(401).json({ error: 'Médico não encontrado.' }); return; }
  const denial = doctorAccessDenial(doc, { allowUnverified });
  if (denial) { res.status(denial.status).json(denial.body); return; }
  req.doctorId = payload.doctorId;
  next();
};
const requireDoctor = makeRequireDoctor(false);
const requireDoctorOnboarding = makeRequireDoctor(true);
// Exportados p/ rotas do médico que vivem noutros arquivos (campaign/feedback.routes):
// opinião e patrocínio valem p/ médico ainda em verificação (onboarding), bloqueado nunca.
export { requireDoctor, requireDoctorOnboarding };

// Dr. Exame Pro (premium) — free tier: 5 features premium/mês. Depois: paywall (402).
const FREE_TIER_LIMIT = 5;
const checkPremiumFeature = async (req: any, res: any, next: any): Promise<void> => {
  try {
    const doc = await prisma.doctor.findUnique({ where: { id: req.doctorId }, select: { plan: true, planExpiresAt: true, freeUsageMonth: true, freeUsageCount: true } });
    if (!doc) { res.status(401).json({ error: 'auth' }); return; }
    if (doc.plan === 'premium' && doc.planExpiresAt && doc.planExpiresAt > new Date()) return next();
    const month = new Date().toISOString().slice(0, 7);
    if (doc.freeUsageMonth !== month) { await prisma.doctor.update({ where: { id: req.doctorId }, data: { freeUsageMonth: month, freeUsageCount: 1 } }); return next(); }
    if (doc.freeUsageCount < FREE_TIER_LIMIT) { await prisma.doctor.update({ where: { id: req.doctorId }, data: { freeUsageCount: { increment: 1 } } }); return next(); }
    res.status(402).json({ error: 'premium_required', message: 'Você usou suas 5 pré-consultas grátis deste mês. Assine o Dr. Exame Pro para uso ilimitado.' });
  } catch (e) { next(e); }
};

// Plano do médico (status premium/free + uso do mês)
router.get('/me/plan', requireDoctorOnboarding, async (req: any, res) => {
  const doc = await prisma.doctor.findUnique({ where: { id: req.doctorId }, select: { plan: true, planExpiresAt: true, freeUsageMonth: true, freeUsageCount: true } });
  const month = new Date().toISOString().slice(0, 7);
  const isPremium = doc?.plan === 'premium' && doc?.planExpiresAt && doc.planExpiresAt > new Date();
  const freeUsed = doc?.freeUsageMonth === month ? (doc?.freeUsageCount ?? 0) : 0;
  res.json({ isPremium: !!isPremium, plan: doc?.plan ?? 'free', planExpiresAt: doc?.planExpiresAt, freeUsed, freeLimit: FREE_TIER_LIMIT });
});

// Checkout Dr. Exame Pro (R$29,90/mês) — PIX QR inline OU cartão/débito
router.post('/subscription/checkout', requireDoctorOnboarding, async (req: any, res) => {
  try {
    const method = String(req.body?.method ?? 'pix').toLowerCase(); // pix | card | debit
    const externalRef = `doctor_sub_${req.doctorId}`;
    const origin = config.webOrigin || '';
    const base = (config.webBasePath ?? '').replace(/\/$/, '');

    if (method === 'pix') {
      const doc = await prisma.doctor.findUnique({ where: { id: req.doctorId } });
      let docCpf = decryptPII(doc?.cpfEncrypted, doc?.cpfIv) ?? undefined;
      if (!docCpf && doc?.payoutPixKeyType === 'cpf' && doc?.payoutPixKeyEnc) {
        docCpf = decryptPII(doc.payoutPixKeyEnc, doc.payoutPixKeyIv) ?? undefined;
      }
      if (!docCpf && req.body?.cpf) {
        const cpfData = encryptedCpfData(String(req.body.cpf));
        if (!cpfData) {
          res.status(400).json({ error: 'CPF inválido. Verifique os 11 dígitos.' });
          return;
        }
        await prisma.doctor.update({ where: { id: req.doctorId }, data: cpfData }).catch(() => {});
        docCpf = String(req.body.cpf).replace(/\D/g, '');
      }
      if (!docCpf && doc?.email) {
        const linkedUser = await prisma.user.findFirst({
          where: { email: doc.email.toLowerCase() },
          select: { id: true },
        });
        if (linkedUser) docCpf = await payerCpfFor(linkedUser.id);
      }
      if (!docCpf && hasAsaas() && !hasOpenPix() && !config.mpAccessToken) {
        res.status(422).json({
          code: 'CPF_REQUIRED',
          error: 'Informe seu CPF para emitir a cobrança PIX.',
        });
        return;
      }

      const expires = new Date(Date.now() + 15 * 60 * 1000);
      try {
        const charge = await createPixCharge({
          amountBrlCents: 2990, // R$ 29,90
          correlationID: `${externalRef}_${Date.now()}`,
          externalReference: externalRef,
          description: 'Dr. Exame Pro — Mensal',
          payerEmail: doc?.email || 'doctor@janocaminho.com.br',
          payerFirstName: (doc?.name || 'Doutor').split(' ')[0],
          userId: `doctor_${req.doctorId}`,
          payerName: doc?.name || undefined,
          payerCpfCnpj: docCpf,
          expiresAt: expires,
          notificationUrl: publicNotifyUrl(),
        });

        const qrImg = charge.qrBase64
          ? charge.qrBase64.startsWith('data:')
            ? charge.qrBase64
            : `data:image/png;base64,${charge.qrBase64}`
          : '';

        res.json({
          method: 'pix',
          paymentId: charge.id,
          qrCode: charge.qrCode,
          qrBase64: qrImg,
          expiresAt: charge.expiresAt.toISOString(),
        });
        return;
      } catch (err: any) {
        console.error('[doctor] Falha ao gerar PIX do Dr. Exame Pro:', err?.message);
        res.status(502).json({ error: 'Falha ao gerar PIX.', detail: err?.message });
        return;
      }
    } else {
      // CARTÃO / DÉBITO — Mercado Pago Checkout Pro (se configurado)
      const mpToken = config.mpAccessToken;
      if (!mpToken) { res.status(503).json({ error: 'Pagamento por cartão não configurado.' }); return; }
      const r = await fetch(`${config.mpApiBaseUrl}/checkout/preferences`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mpToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [{ title: 'Dr. Exame Pro — Mensal', unit_price: 29.90, quantity: 1, currency_id: 'BRL' }],
          back_urls: { success: `${origin}${base}/doctor?paid=1`, failure: `${origin}${base}/doctor`, pending: `${origin}${base}/doctor` },
          auto_return: 'approved' as const, external_reference: externalRef,
          notification_url: `${origin}${base}/api/billing/webhook`,
          statement_descriptor: 'DR EXAME PRO',
        }),
      });
      const pref: any = await r.json();
      if (pref.init_point) res.json({ method: 'card', url: pref.init_point });
      else res.status(500).json({ error: 'Falha ao criar checkout.' });
    }
  } catch (err: any) { res.status(500).json({ error: 'Falha ao criar checkout.', detail: err?.message }); }
});

// Status de um pagamento PIX doctor (polling do frontend enquanto mostra o QR)
router.get('/subscription/payment-status/:id', requireDoctorOnboarding, async (req: any, res) => {
  try {
    const doc = await prisma.doctor.findUnique({
      where: { id: req.doctorId },
      select: { plan: true, planExpiresAt: true },
    });
    const isApproved = doc?.plan === 'premium' && doc?.planExpiresAt && doc.planExpiresAt.getTime() > Date.now();
    if (isApproved) {
      res.json({ status: 'approved', approved: true });
      return;
    }
    // Provider Asaas (paymentId começa com pay_)
    if (hasAsaas() && String(req.params.id ?? '').startsWith('pay_')) {
      const st = await getAsaasPaymentStatus(String(req.params.id));
      if (st && ASAAS_RECEIVED_STATUSES.has(st)) {
        const expires = new Date(Date.now() + 30 * 86400000);
        await prisma.doctor.update({ where: { id: req.doctorId }, data: { plan: 'premium', planExpiresAt: expires } });
        res.json({ status: 'approved', approved: true });
        return;
      }
    }
    // Provider OpenPix
    if (hasOpenPix()) {
      try {
        const r = await fetch(`${config.openPixApiBaseUrl}/api/v1/charge/${encodeURIComponent(req.params.id)}`, {
          headers: { Authorization: config.openPixAppId },
        });
        if (r.ok) {
          const data: any = await r.json();
          if (String(data?.charge?.status ?? '').toUpperCase() === 'COMPLETED') {
            const expires = new Date(Date.now() + 30 * 86400000);
            await prisma.doctor.update({ where: { id: req.doctorId }, data: { plan: 'premium', planExpiresAt: expires } });
            res.json({ status: 'approved', approved: true });
            return;
          }
        }
      } catch {}
    }
    // Fallback se MP estiver configurado
    if (config.mpAccessToken) {
      const r = await fetch(`${config.mpApiBaseUrl}/v1/payments/${req.params.id}`, { headers: { Authorization: `Bearer ${config.mpAccessToken}` } }).catch(() => null);
      if (r && r.ok) {
        const pay: any = await r.json();
        if (pay.status === 'approved') {
          const expires = new Date(Date.now() + 30 * 86400000);
          await prisma.doctor.update({ where: { id: req.doctorId }, data: { plan: 'premium', planExpiresAt: expires } });
          res.json({ status: 'approved', approved: true });
          return;
        }
      }
    }
    res.json({ status: 'pending', approved: false });
  } catch { res.status(500).json({ error: 'falha' }); }
});

// === BUSCA de médico por CRM+UF (auth PACIENTE) ===
// Ordem: conta real reclamada (mais fidedigno) → CFM → cadastro pendente local → manual.
router.get('/lookup', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const crm = String(req.query.crm ?? '').replace(/\D/g, '');
    const uf = String(req.query.uf ?? '').trim().toUpperCase();
    if (!crm || uf.length !== 2) { res.status(400).json({ error: 'CRM e UF (2 letras) obrigatórios.' }); return; }
    const crmKey = `${crm}-${uf}`;

    // 1) conta real QUE PODE ATUAR (médico registrou/claimou e passou no KYC) — dados mais fidedignos. Conta com senha mas
    //    pendente/recusada/bloqueada/legado vencido NÃO é "perfil publicado do médico" (nome/telefone/bio são
    //    auto-declarados — revisão final I7): não sai como `base` e cai nos passos seguintes.
    const doc = await prisma.doctor.findUnique({ where: { crm: crmKey } });
    const realAccount = !!doc && doc.passwordHash !== 'pending-invite';
    const docDto = (d: any) => ({ name: d.name, specialty: d.specialty, crm: d.crm, uf: d.crmUf || uf, email: d.email?.includes('@invite.com') ? null : d.email, phone: d.phone ?? null, clinicName: d.clinicName ?? null, clinicCity: d.clinicCity ?? null, bio: d.bio ?? null });
    if (doc && realAccount && doctorMayPractice(doc)) { res.json({ source: 'base', doctor: docDto(doc) }); return; }

    // 2) fallback CFM (fonte oficial) — persiste pra virar diretório + alimentar dropdown de especialidade. Só placeholder/
    //    inexistente é gravado: o upsert reescreveria nome/especialidade de uma conta REAL (identidade travada) com o dado do CFM.
    const cfm = await lookupCfm(crm, uf);
    if (cfm) {
      if (!realAccount) {
        await prisma.doctor.upsert({
          where: { crm: crmKey },
          update: { name: cfm.name, specialty: cfm.specialty || undefined, crmUf: uf },
          create: { name: cfm.name, crm: crmKey, crmUf: uf, specialty: cfm.specialty, email: `pending-${crmKey}@invite.com`.toLowerCase(), passwordHash: 'pending-invite' },
        }).catch(() => null);
      }
      res.json({ source: 'cfm', doctor: { name: cfm.name, specialty: cfm.specialty, crm: cfm.crm, uf: cfm.uf, situation: cfm.situation } });
      return;
    }

    // 3) cadastro pendente local (paciente já tinha digitado antes) — melhor que manual. Só placeholder: conta real que
    //    não pode atuar segue p/ o manual (não apresentamos dado auto-declarado como `base`).
    if (doc && !realAccount && doc.name) { res.json({ source: 'base', doctor: docDto(doc) }); return; }

    // 4) manual
    res.json({ source: 'manual', doctor: null });
  } catch (e) { next(e); }
});

// Especialidades p/ o dropdown: base ∪ distintas que já existem no banco (auto-alimentação).
router.get('/specialties', requireAuth, async (_req, res, next) => {
  try {
    const rows = await prisma.doctor.findMany({ where: { NOT: { specialty: null } }, select: { specialty: true }, distinct: ['specialty'] });
    const fromDb = rows.map((r) => r.specialty!).filter(Boolean);
    const merged = Array.from(new Set([...BASE_SPECIALTIES, ...fromDb])).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    res.json({ specialties: merged });
  } catch (e) { next(e); }
});

// BUSCA pública de médico por CRM (consultaCRM) — auto-preenchimento no CADASTRO do médico.
// Público (o médico ainda não tem conta) + rate-limited em app.ts. Só consultaCRM (dados públicos do conselho),
// não expõe dados internos. Retorna {found, name, specialty, crm, uf, situation} ou {found:false}.
router.get('/crm', async (req, res, next) => {
  try {
    const crm = String(req.query.crm ?? '').replace(/\D/g, '');
    const uf = String(req.query.uf ?? '').trim().toUpperCase();
    if (!crm || uf.length !== 2) { res.status(400).json({ error: 'CRM e UF (2 letras) obrigatórios.' }); return; }
    const cfm = await lookupCfm(crm, uf);
    if (!cfm) { res.json({ found: false }); return; }
    res.json({ found: true, name: cfm.name, specialty: cfm.specialty, crm: cfm.crm, uf: cfm.uf, situation: cfm.situation });
  } catch (e) { next(e); }
});

// CADASTRO do médico
router.post('/register', validate(schemas.doctorRegister), async (req, res, next) => {
  try {
    const { name, crm, crmUf, specialty, email, password, cpf } = req.body ?? {};
    if (!name || !crm || !email || !password || String(password).length < 6) {
      res.status(400).json({ error: 'Nome, CRM, e-mail e senha (mín. 6) obrigatórios.' }); return;
    }
    const cpfData = encryptedCpfData(cpf);
    if (!cpfData) { res.status(400).json({ error: 'CPF inválido.' }); return; }
    // Chave CANÔNICA "numero-UF" — COERENTE com o compartilhamento do paciente, o lookup e o convite. Assim o médico
    // reclaima o Doctor pendente criado no share (herda os compartilhamentos), independente de digitar "116739",
    // "116739-SP" ou "116739" + UF. Revisão final I7: o número é só dígitos e a UF (crmUf ou o sufixo do CRM) tem de ser
    // uma das 27 — antes "000000-ZZ" passava e "116739-sp" / "116739-SP-RJ" geravam chaves distintas (burlavam
    // CRM_IN_USE_UNVERIFIED e o agrupamento das tentativas de KYC; o KYC checava um CRM diferente do exibido).
    const parsed = canonicalCrm(crm, crmUf);
    if (!parsed) { res.status(422).json({ code: 'CRM_INVALID', error: 'CRM ou UF inválidos.' }); return; }
    const crmKey = parsed.key;
    const uf = parsed.uf;
    // Validação CFM (quando CONSULTA_CRM_KEY configurada): bloqueia CRM INATIVO. Se a API do CFM
    // não estiver disponível (sem chave / falha / limite), NÃO bloqueia (graceful — não trava
    // cadastro legítimo); o cadastro já fica inativo até verificar e-mail + é auditado pro admin.
    const cfm = await lookupCfm(parsed.digits, uf).catch(() => null);
    if (cfm && cfmState(cfm.situation) === 'inactive') { // /ativo/i casava "Inativo"
      res.status(400).json({ error: `CRM ${crmKey}/${uf} consta como "${cfm.situation}" no CFM. Se for engano, contate o suporte.` }); return;
    }
    const mail = String(email).toLowerCase().trim();
    // CRM e e-mail são checados SEPARADOS (m6 da re-revisão: o `findFirst OR` devolvia uma linha arbitrária quando duas contas
    // diferentes batiam). `existing` = quem tem o CRM (placeholder reivindicável ou conta real); `emailHolder` = OUTRA conta
    // que já usa este e-mail. O placeholder (sem senha, criado por paciente) só é reivindicado pelo CRM — o e-mail previsível
    // (pending-<crm>@invite.com) NÃO basta (revisão final I6b).
    const [existing, byEmail] = await Promise.all([
      prisma.doctor.findUnique({ where: { crm: crmKey } }),
      prisma.doctor.findUnique({ where: { email: mail } }),
    ]);
    const emailHolder = byEmail && byEmail.id !== existing?.id ? byEmail : null;
    // m5 (2ª rodada): e-mail digitado por PACIENTE num placeholder de OUTRO CRM é dado não verificado e não pode bloquear o
    // médico de verdade — solta o e-mail do placeholder (volta ao neutro pending-<id>@invite.com) e o cadastro segue. E-mail
    // de conta REAL (ou placeholder que já está no neutro) continua 409.
    const clearEmailHolder = async (): Promise<boolean> => {
      if (!emailHolder) return true;
      if (await releasePlaceholderEmail(emailHolder)) return true;
      res.status(409).json(emailHolder.passwordHash === 'pending-invite'
        ? { code: 'EMAIL_IN_USE', error: 'Este e-mail já está em uso. Fale com o suporte.' }
        : { code: 'EMAIL_IN_USE', error: 'CRM ou e-mail já cadastrado. Faça login.' });
      return false;
    };
    const knownIds = [existing?.id, emailHolder?.id].filter((id): id is string => !!id);
    const duplicateCpf = await prisma.doctor.findFirst({
      where: { cpfHash: cpfData.cpfHash, ...(knownIds.length ? { id: { notIn: knownIds } } : {}) },
      select: { id: true },
    });
    if (duplicateCpf) { res.status(409).json({ error: 'CPF já cadastrado em outro médico.' }); return; }
    if (existing) {
      if (existing.passwordHash === 'pending-invite') {
        // CLAIM: paciente pré-cadastrou → médico completa dados + senha (mesmo id → herda shares).
        // Mas NÃO loga ainda: valida o e-mail (OTP), igual o paciente.
        if (!(await clearEmailHolder())) return;
        await prisma.doctor.update({
          where: { id: existing.id },
          data: { name, specialty: specialty || existing.specialty, email: mail, passwordHash: await hashPassword(String(password)), crmUf: uf ?? existing.crmUf, emailVerified: false, ...cpfData, identityLockedAt: null, verificationStatus: 'pending' }, // KYC: quem reivindica nasce pending — os shares herdados só abrem após verificação
        });
      } else {
        // Mesmo CRM, outro e-mail = alguém tentando o CRM de quem já tem conta (spec §7): fica registrado.
        const crmConflict = existing.crm === crmKey && existing.email !== mail;
        if (crmConflict) {
          void audit('DOCTOR_CRM_CONFLICT', req, { actorType: 'SYSTEM', targetType: 'DOCTOR', targetId: existing.id, after: { crm: crmKey, attemptedEmail: mail, existingStatus: existing.verificationStatus } });
          if (!['approved', 'legacy'].includes(existing.verificationStatus)) {
            // M10: no máximo 1 e-mail/hora por CRM (o audit acima segue em todos); o cadastrante sempre recebe o 409.
            if (shouldAlertCrmConflict(crmKey)) {
              void notifyKycAdmin('Dr. Exame — CRM disputado por dois cadastros', [
                `CRM ${crmKey}: já existe cadastro NÃO verificado e chegou outro com e-mail diferente.`,
                'Se o novo for o titular, libere o CRM no admin.',
              ]);
            }
            res.status(409).json({ code: 'CRM_IN_USE_UNVERIFIED', error: 'Este CRM já tem um cadastro em verificação. Se o CRM é seu, fale com o suporte: contato@janocaminho.com.br' });
            return;
          }
        }
        res.status(409).json({ error: 'CRM ou e-mail já cadastrado. Faça login.' }); return;
      }
    } else {
      // NOVO cadastro — fica INATIVO até verificar o e-mail (evita e-mail falso + CRM alheio acessar dados).
      if (!(await clearEmailHolder())) return;
      await prisma.doctor.create({ data: { name, crm: crmKey, crmUf: uf, specialty, email: mail, passwordHash: await hashPassword(String(password)), emailVerified: false, ...cpfData } });
    }
    // Envia código de verificação pro e-mail — NÃO emite token antes de confirmar.
    sendDoctorVerificationOtp(mail, String(name), 'doctor/register');
    // AUDITORIA anti-fraude: TODO cadastro de médico fica registrado (CRM/email/IP) pra revisão
    // do admin. Hoje o CRM não é validado contra o CFM — um fraudador pode usar CRM alheio e
    // roubar shares de pacientes. Esta trilha permite identificar/reverter. (Validação CFM + aprovação
    // manual = próxima fase — ver relatório.)
    try { await audit('DOCTOR_REGISTERED', req, { actorType: 'SYSTEM', targetType: 'DOCTOR', after: { crm: crmKey, email: mail, name, claim: !!existing } }); } catch { /* best-effort */ }
    res.status(201).json({ needsVerification: true, email: mail });
  } catch (e) { next(e); }
});

// VERIFICAR E-MAIL do médico (ativa a conta após o cadastro) — código por e-mail (OTP), igual o paciente.
router.post('/google', async (req: any, res: any, next: any) => {
  try {
    const credential = String(req.body?.credential ?? '');
    if (!credential) { res.status(400).json({ error: 'credential obrigatório' }); return; }
    const clientId = process.env.VITE_GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || '';
    if (!clientId) { res.status(503).json({ error: 'Google sign-in não configurado' }); return; }
    const { OAuth2Client } = await import('google-auth-library');
    const client = new OAuth2Client(clientId);
    const ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
    const email = String(ticket.getPayload()?.email ?? '').toLowerCase().trim();
    if (!email) { res.status(400).json({ error: 'E-mail não encontrado no token do Google' }); return; }
    const doctor = await prisma.doctor.findFirst({ where: { email } });
    if (!doctor) { res.status(404).json({ error: 'Nenhuma conta de médico com este e-mail. Cadastre-se com seu CRM.' }); return; }
    if (!doctor.emailVerified || doctor.passwordHash === 'pending-invite') { res.status(403).json({ error: 'Complete seu cadastro com CRM primeiro.' }); return; }
    if (doctor.blocked) {
      void audit('LOGIN_FAILED', req, { actorType: 'DOCTOR', targetType: 'DOCTOR', after: { email, via: 'google', reason: 'account_blocked', ua: String(req.headers['user-agent'] ?? '').slice(0, 90) } });
      res.status(403).json({
        blocked: true,
        error: 'Acesso suspenso pela administração. Entre em contato com o suporte: contato@janocaminho.com.br',
        reason: doctor.blockedReason || undefined,
      });
      return;
    }
    const mfa = await evaluateMfaOnLogin('DOCTOR', doctor.id, { doctorId: doctor.id }, doctor.email);
    if (mfa) { res.json(mfa); return; }
    res.json({ token: signDoctorToken(doctor.id), doctor: serializeDoctor({ id: doctor.id, name: doctor.name, crm: doctor.crm, specialty: doctor.specialty, email: doctor.email, photoUrl: doctor.photoUrl, cpfLast4: doctor.cpfLast4, identityLockedAt: doctor.identityLockedAt }) });
    try { await audit('LOGIN_SUCCESS', req, { actorType: 'DOCTOR', actorId: doctor.id, targetType: 'DOCTOR', targetId: doctor.id, after: { via: 'google', email } }); } catch {}
  } catch (e: any) { res.status(401).json({ error: 'Token do Google inválido.' }); }
});

router.post('/verify-email', async (req, res) => {
  try {
    const mail = String(req.body?.email ?? '').toLowerCase().trim();
    const code = String(req.body?.code ?? '');
    const doctor = await prisma.doctor.findFirst({ where: { email: mail } });
    if (!doctor || doctor.passwordHash === 'pending-invite') { res.status(404).json({ error: 'Conta não encontrada. Cadastre-se novamente.' }); return; }
    if (!verifyOtp(mail, code)) { res.status(401).json({ error: 'Código inválido ou expirado.' }); return; }
    const verified = await prisma.doctor.update({
      where: { id: doctor.id },
      data: { emailVerified: true, ...(doctor.cpfHash && !doctor.identityLockedAt ? { identityLockedAt: new Date() } : {}) },
    });
    const mfa = await evaluateMfaOnLogin('DOCTOR', doctor.id, { doctorId: doctor.id }, doctor.email);
    if (mfa) { res.json(mfa); return; }
    res.json({ token: signDoctorToken(verified.id), doctor: serializeDoctor({ id: verified.id, name: verified.name, crm: verified.crm, specialty: verified.specialty, email: verified.email, photoUrl: verified.photoUrl, cpfLast4: verified.cpfLast4, identityLockedAt: verified.identityLockedAt }) });
  } catch (e: any) { res.status(500).json({ error: e.message || 'Erro na verificação.' }); }
});

// LOGIN do médico — aceita E-MAIL ou CRM (o que ele lembrar mais fácil)
router.post('/login', async (req, res, next) => {
  try {
    const id = String(req.body?.email ?? req.body?.login ?? '').trim();
    // Aceita e-mail OU CRM. CRM casa: formato exato ("116739-SP"), só dígitos ("116739" → acha "116739-SP"),
    // ou com UF em qualquer caixa ("116739-sp" → canonical "116739-SP" p/ bater c/ o stored).
    const digits = id.replace(/\D/g, '');
    const orClauses: any[] = [{ email: id.toLowerCase() }, { crm: id }];
    if (digits && !id.includes('@') && !id.includes('-')) orClauses.push({ crm: { startsWith: digits + '-' } });
    if (digits && !id.includes('@') && id.includes('-')) {
      const ufTail = id.match(/-([A-Za-z]{2})$/)?.[1];
      const norm = ufTail ? normalizeCrmKey(digits, ufTail) : null;
      if (norm) orClauses.push({ crm: norm.crm });
    }
    const doctor = await prisma.doctor.findFirst({ where: { OR: orClauses } });
    // Dono 26/10: login-fail do MÉDICO auditado com quem tentou + motivo legível
    // (antes era só "login: X" sem dizer se era CRM/e-mail, senha errada ou convite pendente).
    const docUa = String(req.headers['user-agent'] ?? '').slice(0, 90);
    const docFailAudit = (reason: string) =>
      void audit('LOGIN_FAILED', req, { actorType: 'DOCTOR', targetType: 'DOCTOR', after: { login: id, email: id.includes('@') ? id.toLowerCase() : undefined, crm: id.includes('-') ? id : undefined, reason, ua: docUa } });
    if (!doctor) { docFailAudit('doctor_not_found'); res.status(401).json({ error: 'Credenciais inválidas.' }); return; }
    if (doctor.passwordHash === 'pending-invite') { docFailAudit('invite_pending'); res.status(401).json({ error: 'Credenciais inválidas.' }); return; }
    if (!(await comparePassword(String(req.body?.password ?? ''), doctor.passwordHash))) { docFailAudit('invalid_password'); res.status(401).json({ error: 'Credenciais inválidas.' }); return; }
    if (!doctor.emailVerified) {
      docFailAudit('email_unverified');
      // B2-2: a senha JÁ conferiu (senha errada nunca chega aqui — não vira oráculo de "este e-mail existe/não verificou").
      // Emite o código (o /register só emite 1x) respeitando 1 envio/60 s por e-mail; a resposta HTTP não muda.
      const lastSent = doctorOtpSentAt.get(doctor.email);
      if (lastSent === undefined || Date.now() - lastSent >= DOCTOR_OTP_RESEND_MS) sendDoctorVerificationOtp(doctor.email, doctor.name, 'doctor/login');
      res.status(403).json({ error: 'Verifique seu e-mail para ativar a conta.', needsVerification: true, email: doctor.email });
      return;
    }
    if (doctor.blocked) {
      void audit('LOGIN_BLOCKED', req, { actorType: 'DOCTOR', targetType: 'DOCTOR', targetId: doctor.id, after: { email: doctor.email, reason: 'account_blocked', detail: doctor.blockedReason, ua: docUa } });
      res.status(403).json({
        blocked: true,
        error: 'Acesso suspenso pela administração. Entre em contato com o suporte: contato@janocaminho.com.br',
        reason: doctor.blockedReason || undefined,
      });
      return;
    }
    // MFA: se ativado, cria desafio
    const mfa = await evaluateMfaOnLogin('DOCTOR', doctor.id, { doctorId: doctor.id }, doctor.email);
    if (mfa) { res.json(mfa); return; }
    void audit('LOGIN_SUCCESS', req, { actorType: 'DOCTOR', actorId: doctor.id, targetType: 'DOCTOR', targetId: doctor.id, after: { email: doctor.email, crm: doctor.crm } });
    res.json({ token: signDoctorToken(doctor.id), doctor: serializeDoctor({ id: doctor.id, name: doctor.name, crm: doctor.crm, specialty: doctor.specialty, email: doctor.email, photoUrl: doctor.photoUrl, cpfLast4: doctor.cpfLast4, identityLockedAt: doctor.identityLockedAt }) });
  } catch (e) { next(e); }
});

// MFA do médico — verifica desafio (2ª etapa do login)
router.post('/mfa/verify', async (req, res) => {
  try {
    const result = await verifyChallenge(String(req.body?.challengeToken ?? ''), String(req.body?.code ?? ''));
    const doctorId = result.sessionPayload.doctorId;
    const d = await prisma.doctor.findUnique({ where: { id: doctorId }, select: { id: true, name: true, crm: true, specialty: true, email: true, photoUrl: true, cpfLast4: true, identityLockedAt: true } });
    void audit('LOGIN_SUCCESS', req, { actorType: 'DOCTOR', actorId: doctorId, targetType: 'DOCTOR', targetId: doctorId, after: { via: 'mfa', email: d?.email, crm: d?.crm } });
    res.json({ token: signDoctorToken(doctorId), doctor: serializeDoctor(d) });
  } catch (e: any) { res.status(e.status || 500).json({ error: e.message || 'Erro no MFA' }); }
});

router.get('/mfa/status', requireDoctorOnboarding, async (req: any, res) => { res.json(await mfaStatus('DOCTOR', req.doctorId)); });

// Perfil público do médico (telefone/consultório/cidade/bio) — o médico edita no portal; o
// paciente vê ao abrir o médico na lista. Campos opcionais (string|null).
router.put('/profile', requireDoctorOnboarding, async (req: any, res, next) => {
  try {
    const pick = (v: any, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) || null : null);
    const updated = await prisma.doctor.update({
      where: { id: req.doctorId },
      data: {
        phone: pick(req.body?.phone, 40),
        clinicName: pick(req.body?.clinicName, 120),
        clinicCity: pick(req.body?.clinicCity, 80),
        bio: pick(req.body?.bio, 500),
      },
      select: { id: true, name: true, crm: true, crmUf: true, specialty: true, email: true, photoUrl: true, phone: true, clinicName: true, clinicCity: true, bio: true, cpfLast4: true, identityLockedAt: true },
    });
    res.json({ doctor: serializeDoctor(updated) });
  } catch (e) { next(e); }
});

// Dados completos do médico logado (portal carrega pra edição do perfil público).
router.get('/me', requireDoctorOnboarding, async (req: any, res) => {
  const d = await prisma.doctor.findUnique({ where: { id: req.doctorId }, select: { id: true, name: true, crm: true, crmUf: true, specialty: true, email: true, photoUrl: true, phone: true, clinicName: true, clinicCity: true, bio: true, cpfLast4: true, identityLockedAt: true, consultPriceCents: true } });
  res.json({ doctor: serializeDoctor(d) });
});
router.post('/mfa/setup/start', requireDoctorOnboarding, async (req: any, res) => { try { res.json(await mfaStart('DOCTOR', req.doctorId)); } catch (e: any) { res.status(e.status || 500).json({ error: e.message || 'Erro' }); } });
router.post('/mfa/setup/confirm', requireDoctorOnboarding, async (req: any, res) => { try { res.json(await mfaConfirm('DOCTOR', req.doctorId, String(req.body?.code ?? ''))); } catch (e: any) { res.status(e.status || 500).json({ error: e.message || 'Erro' }); } });
router.post('/mfa/disable', requireDoctorOnboarding, async (req: any, res) => { try { res.json(await mfaDisable('DOCTOR', req.doctorId, String(req.body?.code ?? ''))); } catch (e: any) { res.status(e.status || 500).json({ error: e.message || 'Erro' }); } });

// PERFIL do médico
router.get('/me', requireDoctorOnboarding, async (req: any, res) => {
  const doctor = await prisma.doctor.findUnique({ where: { id: req.doctorId }, select: { id: true, name: true, crm: true, specialty: true, email: true, photoUrl: true, cpfLast4: true, identityLockedAt: true } });
  if (!doctor) { res.status(404).json({ error: 'Médico não encontrado.' }); return; }
  res.json({ doctor: serializeDoctor(doctor) });
});

// ATUALIZAR PERFIL do médico (nome, especialidade, e-mail). CRM não é editável (identidade profissional).
router.put('/me', requireDoctorOnboarding, async (req: any, res, next) => {
  try {
    const { name, specialty, email } = req.body ?? {};
    const data: any = {};
    const current = await prisma.doctor.findUnique({ where: { id: req.doctorId }, select: { name: true, email: true, identityLockedAt: true } });
    if (!current) { res.status(404).json({ error: 'Médico não encontrado.' }); return; }
    if (name != null && String(name).trim()) {
      const nextName = String(name).trim();
      if (current.identityLockedAt && nextName !== current.name) {
        res.status(409).json({ error: 'Nome bloqueado após verificação de CPF e e-mail. Solicite correção ao suporte.' }); return;
      }
      data.name = nextName;
    }
    if (specialty != null) data.specialty = String(specialty).trim() || null;
    // Consulta particular (23/10/26): valor PADRÃO da consulta em CENTAVOS (null/0 = sem
    // cobrança). Preço é do MÉDICO, não feature Pro — qualquer médico define (v1: sem split).
    if (req.body?.consultPriceCents !== undefined) {
      if (req.body.consultPriceCents === null || Number(req.body.consultPriceCents) === 0) {
        data.consultPriceCents = null;
      } else {
        const cents = Number(req.body.consultPriceCents);
        const minCents = getTeleconsultaConfig().priceMinCents; // estorno Asaas: tarifa não volta — min dá folga
        if (!Number.isInteger(cents) || cents < minCents || cents > 2_000_000) {
          res.status(400).json({ error: `Valor inválido: mínimo R$ ${(minCents / 100).toFixed(2).replace('.', ',')} (garante estorno integral), máximo R$ 20.000,00 — ou 0 para não cobrar.` });
          return;
        }
        data.consultPriceCents = cents;
      }
    }
    if (email != null) {
      const e = String(email).toLowerCase().trim();
      if (current.identityLockedAt && e !== current.email) {
        res.status(409).json({ error: 'E-mail bloqueado após verificação de CPF. Solicite correção ao suporte.' }); return;
      }
      const dup = await prisma.doctor.findFirst({ where: { email: e, NOT: { id: req.doctorId } } });
      if (dup) { res.status(409).json({ error: 'E-mail já usado por outro médico.' }); return; }
      data.email = e;
    }
    const updated = await prisma.doctor.update({ where: { id: req.doctorId }, data, select: { id: true, name: true, crm: true, specialty: true, email: true, photoUrl: true, cpfLast4: true, identityLockedAt: true, consultPriceCents: true } });
    res.json({ doctor: serializeDoctor(updated) });
  } catch (e) { next(e); }
});

// TROCAR SENHA do médico
router.put('/me/password', requireDoctorOnboarding, async (req: any, res, next) => {
  try {
    const cur = String(req.body?.currentPassword ?? '');
    const next0 = String(req.body?.newPassword ?? '');
    if (next0.length < 6) { res.status(400).json({ error: 'Nova senha mín. 6 caracteres.' }); return; }
    const doctor = await prisma.doctor.findUnique({ where: { id: req.doctorId }, select: { passwordHash: true } });
    if (!doctor || !(await comparePassword(cur, doctor.passwordHash))) { res.status(401).json({ error: 'Senha atual incorreta.' }); return; }
    await prisma.doctor.update({ where: { id: req.doctorId }, data: { passwordHash: await hashPassword(next0) } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// UPLOAD de foto do médico — S3 (prod) ou disco (dev). Espelho da rota do paciente.
// Pro-only (dono 23/10): sem plano ativo não sobe — e NÃO consome o free tier
// (foto não é "uso" que se esgota no mês; é identidade contínua).
router.post('/me/photo', requireDoctorOnboarding, upload.single('photo'), async (req: any, res, next) => {
  try {
    if (!req.file) { res.status(400).json({ error: 'Foto não enviada' }); return; }
    const docPlan = await prisma.doctor.findUnique({ where: { id: req.doctorId }, select: { plan: true, planExpiresAt: true } });
    const pro = docPlan?.plan === 'premium' && !!docPlan.planExpiresAt && docPlan.planExpiresAt > new Date();
    if (!pro) { res.status(402).json({ error: 'premium_required', message: 'A foto de perfil é exclusiva do Dr. Exame Pro. Assine para personalizar seu perfil.' }); return; }
    const contentType = req.file.mimetype || 'image/jpeg';
    const ref = await saveDoctorPhoto(req.doctorId, req.file.buffer, contentType);
    await prisma.doctor.update({ where: { id: req.doctorId }, data: { photoUrl: ref } });
    res.json({ photoUrl: `/api/doctor/photo/${req.doctorId}` });
  } catch (e) { next(e); }
});

// SERVE a foto do médico: AUTENTICADA via ?t= (fecha o buraco da foto pública por CUID / LGPD).
// Exibição SEMPRE funciona (dono 24/10: paciente vê a do médico, médico vê a do
// paciente) — o Pro vale no UPLOAD (definir/trocar foto), não no display.
router.get('/photo/:id', requirePhotoToken, async (req, res) => {
  try {
    const doctor = await prisma.doctor.findUnique({ where: { id: String(req.params.id) }, select: { photoUrl: true } });
    if (!doctor?.photoUrl) { res.setHeader('Cache-Control', 'no-store'); res.status(404).send('sem foto'); return; }
    const r = await resolvePatientPhoto(doctor.photoUrl);
    if (r.kind === 'url') { res.setHeader('Cache-Control', 'public, max-age=600'); return res.redirect(r.url); }
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return res.sendFile(path.resolve(r.file));
  } catch { res.setHeader('Cache-Control', 'no-store'); res.status(404).send('sem foto'); }
});

// === DADOS SCOPED (médico vê SÓ o que o paciente autorizou) ===

// LISTA de pacientes que compartilharam
router.get('/patients', requireDoctor, async (req: any, res, next) => {
  try {
    const shares = await prisma.doctorShare.findMany({
      where: { doctorId: req.doctorId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      include: { patient: { select: { id: true, fullName: true, relationship: true, dateOfBirth: true, photoUrl: true, gender: true, clinicalProfile: true, owner: { select: { id: true, name: true } } } } },
      orderBy: { createdAt: 'desc' },
    });
    const pids = shares.map((s) => s.patient.id);
    // Agregados em lote (1 query cada) — idade calculada do dateOfBirth
    const [weights, examStats, abnormal, openQ] = await Promise.all([
      prisma.measurement.findMany({ where: { patientId: { in: pids }, type: 'WEIGHT' }, orderBy: { measuredAt: 'desc' }, select: { patientId: true, value: true, measuredAt: true } }),
      prisma.exam.groupBy({ by: ['patientId'], where: { patientId: { in: pids }, status: 'EXTRACTED' }, _count: { _all: true }, _max: { performedAt: true } }),
      prisma.examItem.findMany({ where: { isAbnormal: true, exam: { patientId: { in: pids }, status: 'EXTRACTED' } }, select: { valueNumeric: true, refLow: true, refHigh: true, flag: true, exam: { select: { patientId: true } } } }),
      prisma.doctorQuestion.groupBy({ by: ['patientId'], where: { doctorId: req.doctorId, status: 'open' }, _count: { _all: true } }),
    ]);
    const weightByPid = new Map<string, any>();
    for (const w of weights) if (!weightByPid.has(w.patientId)) weightByPid.set(w.patientId, w); // ordenado desc → 1º = mais recente
    const statByPid = new Map(examStats.map((e) => [e.patientId, e]));
    const alertPids = new Set(abnormal.map((a) => a.exam.patientId));
    const openQByPid = new Map(openQ.map((q) => [q.patientId, q._count._all]));
    // Fila de prioridade: pior prioridade (magnitude) de cada paciente → ordena a lista do médico.
    const PRIORITY_FROM_RANK = ['normal', 'leve', 'moderada', 'importante'] as const;
    const maxPriorityByPid = new Map<string, number>();
    for (const a of abnormal) {
      const rank = PRIORITY_RANK[priorityOfItem(a)];
      const pid = a.exam.patientId;
      if (rank > (maxPriorityByPid.get(pid) ?? -1)) maxPriorityByPid.set(pid, rank);
    }

    const items = shares
      .map((s) => ({ s, rank: maxPriorityByPid.get(s.patient.id) ?? 0 }))
      .sort((a, b) => b.rank - a.rank)
      .map(({ s, rank }) => {
        const st = statByPid.get(s.patient.id);
        return {
          shareId: s.id, scopes: s.scopes, convenio: s.convenio, createdAt: s.createdAt,
          openQuestionLimit: s.openQuestionLimit ?? 5, openQuestions: openQByPid.get(s.patient.id) ?? 0,
          patient: s.patient,
          code: '#' + s.patient.id.slice(-4).toUpperCase(),
          ownerId: s.patient.owner?.id ?? null,
          ownerName: s.patient.owner?.name ?? '',
          relationship: s.patient.relationship ?? null,
          age: s.patient.dateOfBirth ? calcAge(s.patient.dateOfBirth) : null,
          sex: s.patient.gender ?? null,
          latestWeight: weightByPid.get(s.patient.id) ?? null,
          examsCount: st?._count?._all ?? 0,
          lastExamAt: st?._max?.performedAt ?? null,
          hasAlerts: alertPids.has(s.patient.id),
          maxPriority: rank > 0 ? PRIORITY_FROM_RANK[rank] : null,
        };
      });

    res.json({ items, total: shares.length });
  } catch (e) { next(e); }
});

// Idade (anos) a partir da data de nascimento
function calcAge(dob: Date | string): number {
  const d = new Date(dob); const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--;
  return age;
}

// EXAMES do paciente (só se scope 'exams')
router.get('/patients/:patientId/exams', requireDoctor, async (req: any, res, next) => {
    void auditLog(req, 'doctor_viewed_exams', String(req.params.patientId));
  try {
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('exams')) { res.status(403).json({ error: 'Sem permissão para ver exames deste paciente.' }); return; }
    const exams = await prisma.exam.findMany({
      where: { patientId: req.params.patientId, status: 'EXTRACTED', ...(share.examIds?.length ? { id: { in: share.examIds } } : {}) },
      select: { id: true, title: true, kind: true, performedAt: true, sourceLab: true, rawExtraction: true, _count: { select: { items: true } }, items: { where: { isAbnormal: true }, select: { name: true, valueText: true, flag: true, unit: true, refText: true, refLow: true, refHigh: true } } },
      orderBy: { performedAt: 'desc' }, take: 20,
    });
    // Título sintetizado p/ genéricos (auditoria item 18): "EXAMES LABORATORIAIS" → painéis reais
    const panelRows = exams.length ? await prisma.examItem.findMany({ where: { examId: { in: exams.map((e) => e.id) } }, select: { examId: true, panel: true } }) : [];
    const panelsByExam = new Map<string, string[]>();
    for (const p of panelRows) { const arr = panelsByExam.get(p.examId) ?? []; arr.push(p.panel || ''); panelsByExam.set(p.examId, arr); }
    // Per-exam sharing: paciente selecionou exames específicos → médico só vê esses.
    // totalExtracted (23/10): brief do médico mostra "Compartilhamento parcial · N de M"
    // — sem isto o médico não sabe que existe mais exame que ele não enxerga.
    const totalExtracted = await prisma.exam.count({ where: { patientId: req.params.patientId, status: 'EXTRACTED' } });
    res.json({ items: exams.map((e) => ({ id: e.id, title: synthesizeExamTitle(e.title, panelsByExam.get(e.id) ?? []), kind: e.kind, performedAt: e.performedAt, sourceLab: e.sourceLab, requestingDoctor: (e.rawExtraction as any)?.requestingDoctor ?? null, _count: e._count, items: e.items })), totalExtracted });
  } catch (e) { next(e); }
});

// DETALHE de um exame (TODOS os itens) — só se scope 'exams'. Igual à página do paciente.
router.get('/patients/:patientId/exams/:examId', requireDoctor, async (req: any, res, next) => {
  try {
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('exams')) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    // Per-exam sharing: paciente selecionou exames específicos → médico só vê esses.
    if (share.examIds?.length && !share.examIds.includes(req.params.examId)) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const exam = await prisma.exam.findFirst({
      where: { id: req.params.examId, patientId: req.params.patientId, status: 'EXTRACTED' },
      select: { id: true, title: true, kind: true, performedAt: true, sourceLab: true, filePath: true, pageCount: true, rawExtraction: true, items: { orderBy: { name: 'asc' }, select: { id: true, name: true, nameCanonical: true, panel: true, valueText: true, valueNumeric: true, unit: true, flag: true, isAbnormal: true, refLow: true, refHigh: true, refText: true, extractedPage: true } } },
    });
    if (!exam) { res.status(404).json({ error: 'Exame não encontrado.' }); return; }
    res.json({ exam });
  } catch (e) { next(e); }
});

// PDF ORIGINAL do exame (acesso direto à fonte — validação legal do médico).
// Aceita token via header Authorization OU via query ?token= (pra abrir no navegador do celular).
router.get('/patients/:patientId/exams/:examId/file', async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
    const tok = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : queryToken;
    const payload = tok ? verifyDoctorToken(tok) : null;
    const doctorId = payload?.doctorId;
    if (!doctorId) { res.status(401).json({ error: 'Sem permissão.' }); return; }
    // Política única (spec §7): este endpoint não passava por requireDoctor — nem bloqueio checava.
    const fileDoc = await prisma.doctor.findUnique({ where: { id: doctorId }, select: DOCTOR_ACCESS_SELECT });
    if (!fileDoc) { res.status(401).json({ error: 'Sem permissão.' }); return; }
    const fileDenial = doctorAccessDenial(fileDoc);
    if (fileDenial) { res.status(fileDenial.status).json(fileDenial.body); return; }
    const share = await prisma.doctorShare.findFirst({ where: { doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('exams')) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    if (share.examIds?.length && !share.examIds.includes(req.params.examId)) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const exam = await prisma.exam.findFirst({ where: { id: req.params.examId, patientId: req.params.patientId }, select: { filePath: true } });
    if (!exam?.filePath) { res.status(404).json({ error: 'Arquivo não encontrado.' }); return; }
    const r = await resolveExamFile(exam.filePath);
    if (r.kind === 'url') res.redirect(302, r.url as string);
    else {
      res.setHeader('Content-Type', 'application/pdf');
      // AUD-001: mesmo fix do exam.routes — stream sem error handler derrubava o processo.
      const stream = fs.createReadStream(r.file as string);
      stream.on('error', () => {
        if (!res.headersSent) {
          res.setHeader('Content-Type', 'application/json'); // sobrescreve o application/pdf
          res.status(404).json({ error: 'Arquivo não encontrado' });
        } else res.end();
      });
      stream.pipe(res);
    }
  } catch (e) { next(e); }
});

// PDF PREMIUM do exame (mesmo gerador do app do paciente — 4 páginas, capa com score/idade
// biológica, resumo executivo, tabela completa, perguntas+plano). Espelha o guard do /file:
// share ativo com scope 'exams' + per-exam sharing (examIds não-vazio = só esses).
router.get('/patients/:patientId/exams/:examId/report-pdf', requireDoctor, async (req: any, res, next) => {
  try {
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('exams')) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    if (share.examIds?.length && !share.examIds.includes(req.params.examId)) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const exam = await prisma.exam.findFirst({
      where: { id: req.params.examId, patientId: req.params.patientId, status: 'EXTRACTED' },
      include: {
        items: { orderBy: [{ panel: 'asc' }, { name: 'asc' }] },
        patient: { select: { fullName: true, dateOfBirth: true } },
      },
    });
    if (!exam) { res.status(404).json({ error: 'Exame não encontrado.' }); return; }
    // Score + idade biológica — best-effort (capa segue sem eles se o cálculo falhar).
    let score: number | null = null;
    let biologicalAge: number | null = null;
    try {
      const snapshot = await buildCurrentHealthSummary(exam.patientId);
      score = snapshot.score ?? null;
      biologicalAge = snapshot.biologicalAge?.age ?? null;
    } catch { /* opcionais */ }
    const pdf = await buildExamReportPdf({
      patientName: exam.patient?.fullName ?? 'Paciente',
      patientDob: exam.patient?.dateOfBirth ?? null,
      examTitle: exam.title,
      performedAt: exam.performedAt,
      sourceLab: exam.sourceLab,
      score,
      biologicalAge,
      items: exam.items as any[],
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="relatorio-${exam.patient?.fullName ? exam.patient.fullName.toLowerCase().replace(/[^a-z0-9]+/g, '-') : 'paciente'}.pdf"`);
    res.send(pdf);
  } catch (e) { next(e); }
});

// ITENS ALTERADOS do paciente (espelha /items/abnormal do paciente) — só se scope 'exams'.
// Mesma query + mesmo shape que item.routes.ts:283-294, scoping a 1 paciente + examIds,
// enriquecido com isCurrent e isNormalizedInNewerExam (para não destacar na Prioridade Clínica
// marcadores antigos que já normalizaram em exame mais recente, ex.: TSH 12,10 → 2,41).
router.get('/patients/:patientId/items/abnormal', requireDoctor, async (req: any, res, next) => {
  try {
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('exams')) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const examScope = { patientId: req.params.patientId, status: 'EXTRACTED' as const, ...(share.examIds?.length ? { id: { in: share.examIds } } : {}) };
    const [rows, allItems] = await Promise.all([
      prisma.examItem.findMany({
        where: { isAbnormal: true, exam: examScope },
        orderBy: { exam: { performedAt: 'desc' } },
        include: { exam: { select: { id: true, title: true, performedAt: true, sourceLab: true, requestingDoctor: true, rawExtraction: true } } },
        take: 300,
      }),
      prisma.examItem.findMany({
        where: { exam: examScope },
        orderBy: [{ exam: { performedAt: 'desc' } }, { exam: { createdAt: 'desc' } }],
        select: { id: true, nameCanonical: true, isAbnormal: true, valueText: true, valueNumeric: true, unit: true, exam: { select: { performedAt: true } } },
      }),
    ]);
    const latestByCanonical = new Map<string, (typeof allItems)[number]>();
    for (const r of allItems) {
      const k = (r.nameCanonical || '').toUpperCase().trim();
      if (k && !latestByCanonical.has(k)) latestByCanonical.set(k, r);
    }
    res.json({
      items: rows.map((i) => {
        const k = (i.nameCanonical || '').toUpperCase().trim();
        const latest = k ? latestByCanonical.get(k) : undefined;
        const isCurrent = latest ? latest.id === i.id : true;
        const isNormalizedInNewerExam = latest ? !latest.isAbnormal && latest.id !== i.id : false;
        return {
          id: i.id,
          examId: i.exam.id,
          name: i.name,
          nameCanonical: i.nameCanonical,
          valueText: i.valueText,
          valueNumeric: i.valueNumeric,
          unit: i.unit,
          flag: i.flag,
          refText: i.refText,
          refLow: i.refLow,
          refHigh: i.refHigh,
          examTitle: i.exam.title,
          performedAt: i.exam.performedAt,
          requestingDoctor: i.exam.requestingDoctor || (i.exam.rawExtraction as any)?.requestingDoctor || null,
          isCurrent,
          isNormalizedInNewerExam,
          latestValueText: latest ? `${latest.valueText ?? latest.valueNumeric ?? ''}${latest.unit ? ' ' + latest.unit : ''}`.trim() : null,
          latestPerformedAt: latest?.exam?.performedAt ?? null,
        };
      }),
    });
  } catch (e) { next(e); }
});

// NOMES DISTINTOS de analitos com valor numérico (espelha /items/distinct-names do paciente,
// escopado a 1 paciente compartilhado + respeita examIds allowlist). Conta pontos PÓS-DEDUP
// (mesmo pipeline do timeseries abaixo) — count == nº de pontos do gráfico. Alimenta o dropdown
// de tendências do portal do médico.
router.get('/patients/:patientId/items/distinct-names', requireDoctor, async (req: any, res, next) => {
  try {
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('exams')) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    void auditLog(req, 'doctor_viewed_trends_names', String(req.params.patientId));
    // `from` (epoch ms): janela de período das tendências (6m/1a/2a). O count do dropdown
    // deve refletir o período selecionado — não o histórico inteiro (coerência E3).
    const fromMs = Number(req.query.from) > 0 ? Number(req.query.from) : 0;
    const rows = await prisma.examItem.findMany({
      where: { valueNumeric: { not: null }, exam: { patientId: req.params.patientId, status: 'EXTRACTED', ...(share.examIds?.length ? { id: { in: share.examIds } } : {}) } },
      include: { exam: { select: { performedAt: true, createdAt: true } } },
    });
    type P = { performedAt: Date | null; createdAt: Date; valueNumeric: number };
    const byName = new Map<string, P[]>();
    for (const r of rows) {
      if (fromMs && (!r.exam.performedAt || new Date(r.exam.performedAt).getTime() < fromMs)) continue; // fora da janela
      const arr = byName.get(r.nameCanonical) ?? [];
      arr.push({ performedAt: r.exam.performedAt, createdAt: r.exam.createdAt, valueNumeric: r.valueNumeric! });
      byName.set(r.nameCanonical, arr);
    }
    const out: { nameCanonical: string; count: number }[] = [];
    for (const [nameCanonical, items] of byName) {
      // dedup por dia: mantém o item de maior createdAt de cada dia (igual timeseries + patient /distinct-names).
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
  } catch (e) { next(e); }
});

// Pipeline ÚNICO das séries (03/12/26 — extraído da rota individual p/ o timeseries em lote).
// DEDUP por dia: 2 exames no mesmo dia com o mesmo analito viram 1 ponto — keep o do exame cujo
// upload/extração é mais recente (createdAt maior); depois collapse cross-day: mesma medição em
// datas adjacentes (ex.: TSH 05/03 + 06/03, ambos 25.7) vira 1 ponto. Faixa de referência = MEDIANA
// das faixas dos pontos (mandato 2026-08-18 — igual ao lado do paciente; fallback: item mais recente).
// Puro sobre as linhas já buscadas: a rota em lote devolve o mesmo que N chamadas individuais.
type TimeseriesRow = {
  valueNumeric: number | null; unit: string | null; flag: string | null; refLow: number | null; refHigh: number | null;
  exam: { id: string; performedAt: Date | null; title: string; createdAt: Date };
};
function timeseriesFromRows(rows: TimeseriesRow[], nameCanonical: string) {
  type KeptRow = TimeseriesRow & { valueNumeric: number };
  const byDay = new Map<string, KeptRow>();
  for (const r of rows) {
    if (r.valueNumeric == null) continue;
    const kept: KeptRow = { ...r, valueNumeric: r.valueNumeric };
    const day = r.exam.performedAt ? new Date(r.exam.performedAt).toDateString() : 's/d';
    const prev = byDay.get(day);
    if (!prev || new Date(r.exam.createdAt).getTime() > new Date(prev.exam.createdAt).getTime()) byDay.set(day, kept);
  }
  const rawPoints = [...byDay.values()]
    .sort((a, b) => new Date(a.exam.performedAt ?? 0).getTime() - new Date(b.exam.performedAt ?? 0).getTime())
    .map((r) => ({ examId: r.exam.id, performedAt: r.exam.performedAt, title: r.exam.title, valueNumeric: r.valueNumeric, unit: r.unit, flag: r.flag, refLow: r.refLow, refHigh: r.refHigh }));
  const points = collapseAdjacentNearDupes(
    rawPoints,
    (p) => new Date(p.performedAt ?? 0).getTime(),
    (p) => p.valueNumeric,
  );
  const latest = points[points.length - 1];
  const uni = medianRefRange(points);
  return { nameCanonical, unit: latest?.unit ?? null, refLow: uni.refLow ?? latest?.refLow ?? null, refHigh: uni.refHigh ?? latest?.refHigh ?? null, points };
}
const TIMESERIES_SELECT = { id: true, performedAt: true, title: true, createdAt: true } as const;

// SÉRIE TEMPORAL de um analito (espelha /items/timeseries do paciente, escopado a 1 paciente
// compartilhado + examIds). Mesmo pipeline de dedup p/ o count bater com /distinct-names acima.
router.get('/patients/:patientId/items/timeseries', requireDoctor, async (req: any, res, next) => {
  try {
    const nameCanonical = String(req.query.nameCanonical ?? '');
    if (!nameCanonical) { res.status(400).json({ error: 'nameCanonical obrigatório' }); return; }
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('exams')) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    void auditLog(req, 'doctor_viewed_trends', String(req.params.patientId));
    const rows = await prisma.examItem.findMany({
      where: { nameCanonical, exam: { patientId: req.params.patientId, status: 'EXTRACTED', ...(share.examIds?.length ? { id: { in: share.examIds } } : {}) } },
      include: { exam: { select: TIMESERIES_SELECT } },
      orderBy: { exam: { performedAt: 'asc' } },
    });
    res.json(timeseriesFromRows(rows, nameCanonical));
  } catch (e) { next(e); }
});

// SÉRIE TEMPORAL EM LOTE (03/12/26) — até TIMESERIES_BATCH_MAX analitos em 1 chamada. A Ficha da
// Consulta pedia até 8 GETs individuais por paciente (mini-gráficos atrasavam no 4G do consultório).
// Mesmo guard (scope 'exams' + examIds), mesmo query shape e mesmo pipeline do timeseries individual:
// cada entrada de `series` é byte a byte o que o GET individual devolveria. `names` aceita repetido
// (?names=A&names=B) ou lista (?names=A,B). Nome sem ponto → série vazia (points: []).
const TIMESERIES_BATCH_MAX = 12;
router.get('/patients/:patientId/items/timeseries-batch', requireDoctor, async (req: any, res, next) => {
  try {
    const raw = req.query.names;
    const names = [...new Set((Array.isArray(raw) ? raw : raw != null ? [raw] : []).flatMap((s) => String(s).split(',')).map((s) => s.trim()).filter(Boolean))].slice(0, TIMESERIES_BATCH_MAX);
    if (!names.length) { res.status(400).json({ error: 'names obrigatório' }); return; }
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('exams')) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    void auditLog(req, 'doctor_viewed_trends', String(req.params.patientId));
    const rows = await prisma.examItem.findMany({
      where: { nameCanonical: { in: names }, exam: { patientId: req.params.patientId, status: 'EXTRACTED', ...(share.examIds?.length ? { id: { in: share.examIds } } : {}) } },
      include: { exam: { select: TIMESERIES_SELECT } },
      orderBy: { exam: { performedAt: 'asc' } },
    });
    const byName = new Map<string, TimeseriesRow[]>();
    for (const r of rows) {
      const arr = byName.get(r.nameCanonical) ?? [];
      arr.push(r);
      byName.set(r.nameCanonical, arr);
    }
    const series: Record<string, ReturnType<typeof timeseriesFromRows>> = {};
    for (const n of names) series[n] = timeseriesFromRows(byName.get(n) ?? [], n);
    res.json({ series });
  } catch (e) { next(e); }
});

// RELATÓRIO CONSOLIDADO do paciente (framing do MÉDICO — audience:doctor).
// O médico LÊ o relatório; ele é gerado no tom clínico ("O paciente X apresenta..."), não no
// tom leigo do paciente ("Edmilson, seu quadre..."). Grátis pro médico (como /summary/generate).
// Upsert (1 relatório médico por paciente). Sem charge de créditos.
// ATIVIDADE FÍSICA do paciente (Health Connect → medições): TOTAIS + médias 30d p/ o tile
// do resumo. Totais em destaque (pedido do dono: "soma tudo e é dos 30 dias" — a média/dia
// sozinha escondia o volume real); médias seguem como contexto (sobre os dias COM passos).
// Scope 'exams' (mesma família dos dados de saúde do paciente); 404-equivalente = {days:0}.
router.get('/patients/:patientId/activity', requireDoctor, async (req: any, res, next) => {
  try {
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('exams')) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const since = new Date(Date.now() - 30 * 86400000);
    const rows = await prisma.measurement.findMany({
      where: { patientId: String(req.params.patientId), type: { in: ['STEPS', 'CALORIES', 'DISTANCE'] }, measuredAt: { gte: since } },
      select: { type: true, value: true, measuredAt: true },
    });
    const byDay = new Map<string, { s: number; c: number; d: number }>();
    for (const r of rows) {
      const key = r.measuredAt.toISOString().slice(0, 10);
      const acc = byDay.get(key) ?? { s: 0, c: 0, d: 0 };
      if (r.type === 'STEPS') acc.s = r.value;
      if (r.type === 'CALORIES') acc.c = r.value;
      if (r.type === 'DISTANCE') acc.d = r.value;
      byDay.set(key, acc);
    }
    const days = [...byDay.values()].filter((a) => a.s > 0);
    const avg = (k: 's' | 'c' | 'd') => (days.length ? days.reduce((t, a) => t + a[k], 0) / days.length : 0);
    const sum = (k: 's' | 'c' | 'd') => days.reduce((t, a) => t + a[k], 0);
    res.json({
      days: days.length,
      totalSteps: Math.round(sum('s')),
      totalKcal: Math.round(sum('c')),
      totalKm: Math.round(sum('d') * 10) / 10,
      avgSteps: Math.round(avg('s')),
      avgKcal: Math.round(avg('c')),
      avgKm: Math.round(avg('d') * 10) / 10,
    });
  } catch (e) { next(e); }
});

// SINAIS VITAIS do paciente (Health Connect → measurements, note='Health Connect') p/ o
// Brief da teleconsulta: série diária (últimos 90d) + summary 30d. FC aqui é a de repouso
// (o sync manda hrRest ?? hrAvg por dia); sono = minutos dormidos na noite do dia; peso =
// última medição manual WEIGHT (o bridge do Health Connect não expõe peso). Reuso da
// tabela measurements — MESMA fonte da verdade do paciente (Linha do Tempo/Evolução), sem
// tabela nova. Scope 'exams' (mesma família de dado de saúde do paciente); 403 sem share.
router.get('/patients/:patientId/vitals', requireDoctor, async (req: any, res, next) => {
  void auditLog(req, 'doctor_viewed_vitals', String(req.params.patientId));
  try {
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('exams')) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const pid = String(req.params.patientId);
    const since = new Date(Date.now() - 90 * 86400000);
    const rows = await prisma.measurement.findMany({
      where: { patientId: pid, type: { in: ['STEPS', 'CALORIES', 'HEART_RATE', 'SLEEP_MINUTES', 'EXERCISE_MINUTES'] }, note: 'Health Connect', measuredAt: { gte: since } },
      orderBy: [{ measuredAt: 'desc' }, { createdAt: 'desc' }],
      select: { type: true, value: true, measuredAt: true, createdAt: true },
    });
    // Última WEIGHT manual (qualquer note) — best-effort p/ o chip de peso do brief.
    const weight = await prisma.measurement.findFirst({ where: { patientId: pid, type: 'WEIGHT' }, orderBy: { measuredAt: 'desc' }, select: { value: true, measuredAt: true } });

    // Dedup por type+dia (sort desc → 1º visto = mais recente; syncs distintos podem cruzar
    // a janela de 90d). Mesma estratégia do /measurements/activity-summary.
    type DayAcc = { date: string; restingHr: number; sleepMinutes: number; steps: number; activeKcal: number; exerciseMin: number };
    const byDay = new Map<string, DayAcc>();
    let lastSyncAt: Date | null = null;
    for (const r of rows) {
      const date = r.measuredAt.toISOString().slice(0, 10);
      const acc = byDay.get(date) ?? { date, restingHr: 0, sleepMinutes: 0, steps: 0, activeKcal: 0, exerciseMin: 0 };
      if (r.type === 'STEPS' && !acc.steps) acc.steps = r.value;
      else if (r.type === 'HEART_RATE' && !acc.restingHr) acc.restingHr = r.value;
      else if (r.type === 'SLEEP_MINUTES' && !acc.sleepMinutes) acc.sleepMinutes = r.value;
      else if (r.type === 'CALORIES' && !acc.activeKcal) acc.activeKcal = r.value;
      else if (r.type === 'EXERCISE_MINUTES' && !acc.exerciseMin) acc.exerciseMin = r.value;
      byDay.set(date, acc);
      if (!lastSyncAt || r.createdAt > lastSyncAt) lastSyncAt = r.createdAt;
    }
    const days = [...byDay.values()].sort((a, b) => (a.date < b.date ? 1 : -1)); // DESC — mais recente primeiro

    // Composição corporal (bioimpedância): última avaliação + a anterior, p/ o médico ver a
    // direção. Mesma família de dado das medições acima → mesmo scope 'exams'. `select`
    // explícito e best-effort: tabela nova, não pode derrubar o brief se faltar em algum banco.
    const BC_SELECT = { measuredAt: true, source: true, deviceBrand: true, deviceModel: true, weightKg: true, bodyFatPct: true, fatMassKg: true, skeletalMuscleKg: true, fatFreeMassKg: true, needsReview: true } as const;
    const bodyRows = await prisma.bodyComposition.findMany({ where: { patientId: pid }, orderBy: { measuredAt: 'desc' }, take: 2, select: BC_SELECT }).catch(() => []);
    // FICHA DA CONSULTA (28/11/26): pressão aferida pelo paciente (value = sistólica,
    // valueSecondary = diastólica — mesma convenção do panorama) + altura p/ o IMC.
    // Best-effort: nunca derruba o brief.
    const [bpRows, heightRow] = await Promise.all([
      prisma.measurement.findMany({ where: { patientId: pid, type: 'BLOOD_PRESSURE', valueSecondary: { not: null } }, orderBy: { measuredAt: 'desc' }, take: 10, select: { value: true, valueSecondary: true, measuredAt: true } }).catch(() => []),
      prisma.patient.findUnique({ where: { id: pid }, select: { heightCm: true } }).catch(() => null),
    ]);

    // Summary: médias 30d sobre os dias COM dado da métrica (zero = sem registro, não conta).
    const cutoff = Date.now() - 30 * 86400000;
    const last30 = days.filter((d) => new Date(`${d.date}T12:00:00Z`).getTime() >= cutoff);
    const avgOf = (pick: (d: DayAcc) => number) => {
      const v = last30.map(pick).filter((x) => x > 0);
      return v.length ? Math.round(v.reduce((t, x) => t + x, 0) / v.length) : null;
    };
    res.json({
      days,
      summary: {
        restingHrAvg30d: avgOf((d) => d.restingHr),
        sleepAvg30dMin: avgOf((d) => d.sleepMinutes),
        stepsAvg30d: avgOf((d) => d.steps),
        activeKcalAvg30d: avgOf((d) => d.activeKcal),
        lastWeightKg: weight && weight.value > 0 ? weight.value : null,
        lastWeightAt: weight?.measuredAt ?? null,
        lastDay: days[0]?.date ?? null,
      },
      lastSyncAt,
      bodyComposition: bodyRows[0] ? { latest: bodyRows[0], previous: bodyRows[1] ?? null } : null,
      bloodPressure: bpRows.map((r) => ({ systolic: r.value, diastolic: r.valueSecondary as number, at: r.measuredAt })),
      heightCm: heightRow?.heightCm ?? null,
    });
  } catch (e) { next(e); }
});

// CID-10 (P0.3, 24/10): autocomplete de diagnóstico — base oficial DATASUS (rev. 2008,
// 12.451 subcategorias) vendorizada em utils/cid10.ts. Busca por código ou descrição
// (sem acento). Referência clínica: não expõe dado de paciente — só requireDoctor.
router.get('/cid10', requireDoctor, async (req: any, res) => {
  const q = String(req.query?.q ?? '').slice(0, 60);
  res.json({ items: searchCid10(q) });
});

// BRIEF V2 (24/10): contexto clínico do paciente pro médico — medicações em uso
// (medications ativas) + alergias + perfil. Mesmo guard do /vitals (scope 'exams' —
// família de dado de saúde). Alimenta o brief da teleconsulta (BriefClinico) e o SOAP.
router.get('/patients/:patientId/context', requireDoctor, async (req: any, res, next) => {
  void auditLog(req, 'doctor_viewed_context', String(req.params.patientId));
  try {
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('exams')) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const pid = String(req.params.patientId);
    const [medications, patient, reportedUsage] = await Promise.all([
      prisma.medication.findMany({
        where: { patientId: pid, active: true },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: { name: true, dosage: true, frequency: true },
      }),
      // Drift-safe (padrão loadAccessibleTeleconsulta): coluna allergies é nova (migration
      // aditiva pareada 20261025120000); deploy parcial sem a coluna degrada pra null
      // em vez de derrubar o brief. Erro QUE NÃO é de coluna segue adiante (não engolir).
      (prisma.patient.findUnique({ where: { id: pid }, select: { allergies: true, clinicalProfile: true } }) as Promise<any>)
        .catch((e: any) => /column .* does not exist/i.test(String(e?.message)) ? null : Promise.reject(e)),
      // USO RELATADO (blueprint AAS P0.4): substâncias declaradas p/ o brief da teleconsulta.
      // Sempre badge "não verificado" — dado autorrelatado, nunca inferido do exame.
      // Drift-safe igual ao allergies acima: colunas endStatus/endedAt/lastAdministeredAt/
      // prescriberName são novas (migration 20261027010000) — deploy parcial degrada p/ null.
      (Promise.all([
        (prisma.medication.findMany({
          where: { patientId: pid, name: { startsWith: '[' } },
          orderBy: { createdAt: 'desc' },
          take: 12,
          select: { name: true, dosage: true, startedAt: true, endStatus: true, endedAt: true, lastAdministeredAt: true, prescriberName: true, active: true },
        }) as Promise<any[]>).catch((e: any) => /column .* does not exist/i.test(String(e?.message)) ? [] : Promise.reject(e)),
        prisma.sportsProfile.findUnique({ where: { patientId: pid }, select: { collectionContext: true, active: true } })
          .catch(() => null),
      ]) as Promise<[any[], any]>)
        .then(([subs, profile]: [any[], any]) => {
          if (!subs.length && !profile?.collectionContext) return null;
          const fmt = (d: string | Date | null | undefined) => (d ? new Date(d).toLocaleDateString('pt-BR', { month: '2-digit', year: 'numeric' }) : null);
          return {
            substances: subs.map((s) => ({
              name: String(s.name).replace(/^\[[^\]]+\]\s*/, ''),
              declaredClass: (String(s.name).match(/^\[([^\]]+)\]/) || [])[1] ?? null,
              dosageReported: s.dosage ?? null, // autorrelatado — registro, nunca parâmetro
              startedAt: fmt(s.startedAt),
              endedAt: fmt(s.endedAt),
              lastAdministeredAt: s.lastAdministeredAt ? new Date(s.lastAdministeredAt).toISOString() : null,
              endStatus: s.endStatus ?? 'nao_sei',
              prescriber: s.prescriberName ?? null,
              active: s.active ?? true,
            })),
            collectionContext: profile?.collectionContext ?? null,
            verified: false,
          };
        })
        .catch(() => null),
    ]);
    res.json({
      medications: medications.map((m) => ({ name: m.name, dosage: m.dosage ?? null, frequency: m.frequency ?? null })),
      allergies: patient?.allergies ?? null,
      clinicalProfile: patient?.clinicalProfile ?? null,
      ...(reportedUsage ? { reportedUsage } : {}),
    });
  } catch (e) { next(e); }
});

router.post('/patients/:patientId/analyses/consolidated', requireDoctor, async (req: any, res, next) => {
  try {
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('summary')) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const pid = String(req.params.patientId);
    const { summary, contentMd, modelUsed, usage } = await generateConsolidatedSummary(pid, 'doctor');
    const existing = await prisma.aiAnalysis.findFirst({ where: { patientId: pid, type: 'SUMMARY', examId: null, userMessage: 'audience:doctor' }, orderBy: { createdAt: 'desc' } });
    const analysis = existing
      ? await prisma.aiAnalysis.update({ where: { id: existing.id }, data: { contentMd, structured: summary as any, modelUsed, tokenUsage: usage as any, createdAt: new Date() }, select: { id: true, createdAt: true, contentMd: true, structured: true } })
      : await prisma.aiAnalysis.create({ data: { patientId: pid, examId: null, type: 'SUMMARY', userMessage: 'audience:doctor', contentMd, structured: summary as any, modelUsed, tokenUsage: usage as any }, select: { id: true, createdAt: true, contentMd: true, structured: true } });
    const sourceExams = dedupSourceExams(await prisma.exam.findMany({ where: { patientId: pid, status: 'EXTRACTED' }, orderBy: { performedAt: 'desc' }, take: 20, select: { id: true, title: true, performedAt: true, sourceLab: true, kind: true } })).slice(0, 5);
    void auditLog(req, 'doctor_generated_consolidated', pid);
    res.status(201).json({ analysis, sourceExams });
  } catch (e: any) {
    if (e?.status === 400) res.status(400).json({ error: e?.message || 'Sem exames extraídos para consolidar.' });
    else next(e);
  }
});

// Lê o último relatório consolidado no framing do MÉDICO (userMessage:'audience:doctor' —
// isola da cópia do paciente userMessage:null e dos briefs). analysis pode ser null (ainda não gerou).
router.get('/patients/:patientId/analyses/consolidated/latest', requireDoctor, async (req: any, res, next) => {
  try {
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('summary')) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const sourceExams = dedupSourceExams(await prisma.exam.findMany({
      where: { patientId: req.params.patientId, status: 'EXTRACTED' },
      orderBy: { performedAt: 'desc' }, take: 20,
      select: { id: true, title: true, performedAt: true, sourceLab: true, kind: true },
    })).slice(0, 5);
    const last = await prisma.aiAnalysis.findFirst({ where: { patientId: req.params.patientId, type: 'SUMMARY', examId: null, userMessage: 'audience:doctor' }, orderBy: { createdAt: 'desc' } });
    res.json({ analysis: last, sourceExams });
  } catch (e) { next(e); }
});

// RASTREAMENTO DE SAÚDE MENTAL (PHQ-9/GAD-7) — só se scope 'summary' (mesma permissão do
// relatório consolidado: alimenta a linha discreta do brief/Relatório). Degrada com null
// se a migration da tabela ainda não rolou (drift gate, P2021).
router.get('/patients/:patientId/mental-screenings/latest', requireDoctor, async (req: any, res, next) => {
  try {
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('summary')) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const sel = { id: true, type: true, total: true, createdAt: true } as const;
    const [phq9, gad7] = await Promise.all([
      prisma.mentalHealthScreening.findFirst({ where: { patientId: req.params.patientId, type: 'phq9' }, orderBy: { createdAt: 'desc' }, select: sel }),
      prisma.mentalHealthScreening.findFirst({ where: { patientId: req.params.patientId, type: 'gad7' }, orderBy: { createdAt: 'desc' }, select: sel }),
    ]);
    res.json({ phq9, gad7 });
  } catch (e: any) {
    if (e?.code === 'P2021') { res.json({ phq9: null, gad7: null }); return; }
    next(e);
  }
});

// EVOLUÇÃO do paciente (só se scope 'evolution')
router.get('/patients/:patientId/evolution', requireDoctor, async (req: any, res, next) => {
  try {
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('evolution')) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const raw = await prisma.examItem.findMany({
      where: { exam: { patientId: req.params.patientId, status: 'EXTRACTED', ...(share.examIds?.length ? { id: { in: share.examIds } } : {}) }, valueNumeric: { not: null } },
      select: { name: true, nameCanonical: true, valueNumeric: true, unit: true, flag: true, isAbnormal: true, refLow: true, refHigh: true, exam: { select: { performedAt: true, sourceLab: true } } },
      orderBy: { exam: { performedAt: 'desc' } }, take: 300,
    });
    // Dedup por (analito + DIA) — mantém só a última do dia (igual patient-side item.routes L123).
    // Antes exigia valor IDÊNTICO (valueNumeric) → 2 pontos com leve diferença de arredondamento
    ///lab ficavam como 2 → zig-zag no gráfico. Agora colapsa por dia independente do valor.
    const seen = new Set<string>();
    const dayDedup = raw.filter((r) => {
      const day = r.exam?.performedAt ? new Date(r.exam.performedAt).toDateString() : 's/d';
      const k = `${r.nameCanonical}|${day}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    // DEDUP cross-day agrupado por analito: mesma medição em datas adjacentes (ex.: TSH 05/03 +
    // 06/03 = 25.7) vira 1 ponto. Mantém o portal do médico alinhado com o lado do paciente.
    const byName = new Map<string, typeof dayDedup>();
    for (const r of dayDedup) {
      let g = byName.get(r.nameCanonical);
      if (!g) { g = []; byName.set(r.nameCanonical, g); }
      g.push(r);
    }
    const items: typeof dayDedup = [];
    for (const g of byName.values()) {
      items.push(...collapseAdjacentNearDupes(
        g,
        (r) => (r.exam?.performedAt ? new Date(r.exam.performedAt).getTime() : 0),
        (r) => r.valueNumeric ?? 0,
      ));
    }
    res.json({ items });
  } catch (e) { next(e); }
});

// RESUMOS DE IA do paciente (só se scope 'summary') — análises SUMMARY já geradas
router.get('/patients/:patientId/summaries', requireDoctor, async (req: any, res, next) => {
    void auditLog(req, 'doctor_viewed_summaries', String(req.params.patientId));
  try {
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('summary')) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const raw = await prisma.aiAnalysis.findMany({
      where: { patientId: req.params.patientId, type: 'SUMMARY', examId: null }, // só consolidado (ignora por-exame)
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: { id: true, contentMd: true, structured: true, createdAt: true, userMessage: true },
    });
    // PREFERE a versão "audience:doctor" (clínica, tom médico). Antes pegava só a + recente —
    // podia devolver o resumo LEIGO do paciente pro médico. Fallback: a + recente se só houver leigo.
    const items = [raw.find((s) => s.userMessage === 'audience:doctor') ?? raw[0]].filter(Boolean);
    res.json({ items });
  } catch (e) { next(e); }
});

// SNAPSHOT DE SAÚDE (Layer 2) — visão de 1 min do médico: estado atual + prioridade + "o que mudou".
// Consome a MESMA camada M1 do app do paciente (acaba a desconexão paciente×médico). Scope 'alerts'.
router.get('/patients/:patientId/health-summary', requireDoctor, async (req: any, res, next) => {
    void auditLog(req, 'doctor_viewed_health_summary', String(req.params.patientId));
  try {
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('alerts')) { res.status(403).json({ error: 'Sem permissão para ver o estado deste paciente.' }); return; }
    const summary = await buildCurrentHealthSummary(String(req.params.patientId));
    // Resumo clínico 1-parágrafo (determinístico, instantâneo)
    try {
      const { generateClinicalSummary } = await import('../analysis/clinical-summary');
      const patient = await prisma.patient.findUnique({ where: { id: String(req.params.patientId) }, select: { gender: true, dateOfBirth: true, clinicalProfile: true } });
      const age = patient?.dateOfBirth ? Math.floor((Date.now() - new Date(patient.dateOfBirth).getTime()) / (365.25 * 86400000)) : null;
      summary.clinicalSummary = generateClinicalSummary(summary, { age, sex: patient?.gender, clinicalProfile: patient?.clinicalProfile });
    } catch { /* best-effort */ }
    res.json(summary);
  } catch (e) { next(e); }
});

// === ANOTAÇÕES CLÍNICAS (histórico de atendimento) — disponível p/ qualquer paciente compartilhado ===
const requireShare = async (doctorId: string, patientId: string) => {
  const share = await prisma.doctorShare.findFirst({ where: { doctorId, patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
  return !!share;
};

// LISTAR anotações do paciente (inclui planos de acompanhamento — category E5.6)
router.get('/patients/:patientId/notes', requireDoctor, async (req: any, res, next) => {
  try {
    if (!(await requireShare(req.doctorId, req.params.patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const items = await prisma.doctorNote.findMany({
      where: { doctorId: req.doctorId, patientId: req.params.patientId },
      orderBy: { createdAt: 'desc' }, take: 100,
      select: { id: true, content: true, category: true, sharedAt: true, createdAt: true, updatedAt: true },
    });
    res.json({ items });
  } catch (e) { next(e); }
});

// CRIAR anotação (category opcional — E5.6: 'plano' = plano de acompanhamento)
router.post('/patients/:patientId/notes', requireDoctor, async (req: any, res, next) => {
  try {
    if (!(await requireShare(req.doctorId, req.params.patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const content = String(req.body?.content ?? '').trim();
    if (!content) { res.status(400).json({ error: 'Conteúdo obrigatório.' }); return; }
    const category = req.body?.category != null ? String(req.body.category) : null;
    if (category && category !== 'plano') { res.status(400).json({ error: 'category inválida (use plano).' }); return; }
    const note = await prisma.doctorNote.create({ data: { doctorId: req.doctorId, patientId: req.params.patientId, content, category } });
    res.status(201).json({ note });
  } catch (e) { next(e); }
});

/** §19 dono (26/10/26): sinal da tx de agendamento — médico já tem consulta na janela (→ 409). */
class ScheduleConflict extends Error {
  constructor(public readonly conflict: any) { super('SCHEDULE_CONFLICT'); }
}

// AGENDAR TELECONSULTA (lote "estilo Teams" 18/10/26; F2 LiveKit 19/10/26) — o médico
// marca data/hora e escolhe o provedor: LiveKit embutido (default quando LIVEKIT_* no
// env), sala Meet gerada (Google conectado) ou link EXTERNO colado (Teams/WhatsApp).
// Cai como lembrete type=teleconsulta na conta do paciente, com push imediato +
// antecedências normais do job. Sem agenda/disponibilidade: o encontro foi combinado
// por fora; aqui só se registra e o paciente é avisado.
// O consentimento (Art. 15, Res. CFM 2.314/2022) é dado PELO PACIENTE no app antes de entrar.
router.post('/patients/:patientId/teleconsulta', requireDoctor, async (req: any, res, next) => {
  try {
    if (!(await requireShare(req.doctorId, req.params.patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const pid = String(req.params.patientId);
    const dueDate = new Date(String(req.body?.dueDate ?? ''));
    let linkUrl = String(req.body?.linkUrl ?? '').trim();
    const title = String(req.body?.title ?? '').trim() || 'Teleconsulta';
    const recurrence = REMINDER_RECURRENCES.includes(req.body?.recurrence) ? String(req.body.recurrence) : null;
    // Consulta particular (23/10/26): valor cobrado do paciente, CONGELADO no agendamento
    // (0/null = sem cobrança). Mínimo R$ 5,00 = limite do PIX Asaas; preço é do MÉDICO
    // (não é feature Pro — qualquer médico agenda com cobrança; v1 sem split de payout).
    let consultPriceCents: number | null = null;
    if (req.body?.consultPriceCents != null && Number(req.body.consultPriceCents) !== 0) {
      const cents = Number(req.body.consultPriceCents);
      const minCents = getTeleconsultaConfig().priceMinCents;
      if (!Number.isInteger(cents) || cents < minCents || cents > 2_000_000) {
        res.status(400).json({ error: `Valor da cobrança inválido (mínimo R$ ${(minCents / 100).toFixed(2).replace('.', ',')} — garante estorno integral; máximo R$ 20.000,00).` });
        return;
      }
      consultPriceCents = cents;
    }
    if (Number.isNaN(dueDate.getTime())) { res.status(400).json({ error: 'Data/hora inválida.' }); return; }
    // Review: data no passado criava consulta "já vencida" (push imediato de algo que
    // já passou + roll quicando a recorrência um intervalo inteiro à frente).
    if (dueDate.getTime() <= Date.now()) { res.status(400).json({ error: 'Escolha uma data/hora futura.' }); return; }

    // Provedor da chamada (F2): createLiveKit explícito > createMeet explícito >
    // default liveKit (env completo + nenhum link + nenhum Meet pedido) > link manual (D3).
    // P0-reviewer: Meet pedido explicitamente NUNCA vira LiveKit (o default só
    // vale quando o médico não escolheu nada).
    const wantsLiveKit = hasLiveKitConfig() && (req.body?.createLiveKit === true || (req.body?.createLiveKit == null && !linkUrl && !req.body?.createMeet));

    // Guarda anti-duplicata (bug 3-salas 19/10: médico clicou 3× "nada aconteceu" → 3
    // teleconsultas no mesmo dia). MESMO DIA = mesmo médico+paciente+tipo, não-done.
    // 409 + existing p/ o client confirmar ("criar outra?") e reenviar com force:true.
    if (req.body?.force !== true) {
      const d0 = new Date(dueDate); d0.setHours(0, 0, 0, 0);
      const d1 = new Date(d0); d1.setDate(d1.getDate() + 1);
      const dup = await prisma.reminder.findFirst({
        where: {
          patientId: pid, createdByDoctorId: req.doctorId, type: 'teleconsulta', done: false,
          dueDate: { gte: d0, lt: d1 },
        },
        select: { id: true, dueDate: true, provider: true },
      });
      if (dup) {
        res.status(409).json({
          error: `Já existe teleconsulta com este paciente hoje (${dup.dueDate.toLocaleString('pt-BR', { hour: '2-digit', minute: '2-digit' })}). Deseja criar outra mesmo assim?`,
          code: 'TELECONSULTA_DUP',
          existing: { id: dup.id, dueDate: dup.dueDate, roomCode: dup.id.slice(-5).toUpperCase(), provider: dup.provider },
        });
        return;
      }
    }

    // ── §19 dono (26/10/26): CONFLITO DE AGENDA. O médico não pode ter 2 teleconsultas
    // SOBREPOSTAS, mesmo com pacientes diferentes. Uma teleconsulta OCUPA a janela
    // dueDate ± slotMin (AppSetting 'teleconsulta.slotMin', default 30min — editável no
    // admin junto dos demais knobs). OCUPAM a agenda: scheduled (done=false, sem endedAt;
    // teleStatus null = legado = scheduled) e in_progress. Cancelada (DELETE apaga a
    // linha) / encerrada (endedAt≠null) / done → LIVRE. NÃO é sistema de agenda — só a
    // regra anti-sobreposição. Roda ANTES da criação de sala (fail fast) e TAMBÉM com
    // force:true (forçar duplicata do mesmo paciente não pode furar o horário alheio).
    const { slotMin } = getTeleconsultaConfig();
    const conflictSelect = { id: true, dueDate: true, patient: { select: { fullName: true } } } as const;
    const conflictWhere = {
      createdByDoctorId: req.doctorId as string, type: 'teleconsulta' as const, done: false, endedAt: null,
      dueDate: { gte: new Date(dueDate.getTime() - slotMin * 60_000), lte: new Date(dueDate.getTime() + slotMin * 60_000) },
      OR: [{ teleStatus: null }, { teleStatus: 'scheduled' }, { teleStatus: 'in_progress' }],
    };
    const respondConflict = (c: { id: string; dueDate: Date; patient: { fullName: string } | null }) => {
      const hhmm = c.dueDate.toLocaleString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      const who = c.patient?.fullName ?? 'outro paciente';
      res.status(409).json({
        error: `Você já tem uma teleconsulta às ${hhmm} (${who}) — escolha outro horário.`,
        code: 'SCHEDULE_CONFLICT',
        existing: { id: c.id, dueDate: c.dueDate, patientName: c.patient?.fullName ?? null },
      });
    };
    // Drift: banco legado sem endedAt/teleStatus → regra degrada (sem conflito), igual
    // aos demais gates do lifecycle (padrão subscriptions/TASK_RULES).
    const early = (await prisma.reminder.findFirst({ where: conflictWhere, select: conflictSelect as any })
      .catch((e: any) => (/column .* does not exist/i.test(String(e?.message)) ? null : Promise.reject(e)) as any)) as { id: string; dueDate: Date; patient: { fullName: string } | null } | null;
    if (early) { respondConflict(early); return; }

    let provider: string | null = null;
    let roomName: string | null = null;
    let reminderId: string | undefined;

    if (wantsLiveKit) {
      // Sala renascida (D2): roomName fixo 'teleconsulta-<id>' — id gerado ANTES
      // (cuid2, mesma família do default do Prisma) para casar o padrão do plano;
      // ocorrência recorrente reusa o mesmo nome (LiveKit recria a sala vazia).
      reminderId = createId();
      roomName = `teleconsulta-${reminderId}`;
      try {
        await createLiveKitRoom(roomName);
        provider = 'livekit';
        linkUrl = ''; // a chamada roda no app — sem link externo neste ramo
      } catch (e: any) {
        res.status(502).json({ error: `Não deu pra criar a sala de vídeo (${String(e?.message ?? '').slice(0, 80)}). Cole o link manualmente e tente de novo.` }); return;
      }
    } else if (req.body?.createMeet) {
      // Sala Meet automática: refresh do médico → space → linkUrl gerado.
      const doc = await prisma.doctor.findUnique({ where: { id: req.doctorId }, select: { googleRefreshTokenEnc: true, googleRefreshTokenIv: true } });
      const refresh = doc?.googleRefreshTokenEnc && doc.googleRefreshTokenIv ? decryptPII(doc.googleRefreshTokenEnc, doc.googleRefreshTokenIv) : null;
      if (!refresh) { res.status(400).json({ error: 'Conecte sua conta Google antes de gerar salas Meet (ou cole o link manualmente).' }); return; }
      try {
        const space = await createMeetSpace(refresh);
        linkUrl = space.uri;
        provider = 'meet';
      } catch (e: any) {
        res.status(502).json({ error: `Não deu pra criar a sala Meet (${String(e?.message ?? '').slice(0, 80)}). Cole o link manualmente e tente de novo.` }); return;
      }
    }

    // Link obrigatório SOMENTE quando a chamada não roda no app (livekit → join interno).
    if (provider !== 'livekit' && !/^https?:\/\/[^\s/]+/i.test(linkUrl)) { res.status(400).json({ error: 'Link da chamada obrigatório (http/https — Meet, Teams, WhatsApp…).' }); return; }
    const patient = await prisma.patient.findUnique({ where: { id: pid }, select: { ownerId: true, fullName: true, owner: { select: { id: true, name: true, email: true } } } });
    if (!patient?.ownerId) { res.status(404).json({ error: 'Paciente sem conta vinculada.' }); return; }
    const doctor = await prisma.doctor.findUnique({ where: { id: req.doctorId }, select: { name: true } });
    // ONDA 2 FINANCEIRA (§18.2/§15.3): cobrança → congela a regra de comissão VIGENTE
    // (específica do médico > geral > default) no agendamento. Mudança de regra nunca
    // recalcula consulta antiga. Drift: coluna nova ausente → recria sem ela (no-op).
    const commissionSnapshot = consultPriceCents ? await resolveCommissionRule(req.doctorId) : null;
    const reminderData = {
      ...(reminderId ? { id: reminderId } : {}), // id explícito = roomName previsível
      ownerId: patient.ownerId, patientId: pid, title, dueDate,
      type: 'teleconsulta', linkUrl: provider === 'livekit' ? null : linkUrl.slice(0, 500),
      recurrence, provider, roomName,
      consultPriceCents, // valor congelado no agendamento (null/0 = sem cobrança)
      teleStatus: 'scheduled', // lifecycle 24/10: nasce agendada (join/liberação no /join)
      createdByDoctorId: req.doctorId,
      notifyOffsetsMin: [1440, 60, 0], // 1 dia · 1h · na hora (padrão de consulta)
    } as any;
    // ── RACE-SAFETY (§19): dois POSTs simultâneos na MESMA janela não podem passar.
    // Unique index não serve (janela móvel ±slotMin, não valor fixo de coluna) e o
    // Prisma não expõe lock de linha — estratégia pragmática: transação INTERATIVA com
    // ADVISORY LOCK por médico (serializa a disputa) + re-check pré/pós-insert (belt-
    // and-suspenders; o pós exclui a própria linha e protege contra escrita fora do
    // lock). Se surgiu outra ocupando a janela, o throw rola a tx BACK e o commit do
    // 1º vencedor fica. Side effects EXTERNOS (sala LiveKit/Meet) ficam FORA da tx
    // de propósito: sala órfã no rollback é inócua (emptyTimeout do LiveKit a destrói).
    let r;
    try {
      r = await prisma.$transaction(async (tx) => {
        // Lock consultivo POR MÉDICO (libera no commit/rollback): serializa agendamentos
        // concorrentes. SEM ele o re-check sozinho não fecha — em Read Committed a tx B
        // não vê o insert NÃO-commitado da tx A e as duas passam (reproduzido no teste
        // "2 requests simultâneos"). Pós-lock, o pre-check já vê o commit do vencedor.
        // $executeRaw (não $queryRaw): pg_advisory_xact_lock devolve void e o queryRaw
        // do Prisma não deserializa coluna void (P2010 — descoberto no teste E2E).
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'tele-schedule:' + String(req.doctorId)}))`;
        const pre: any = await tx.reminder.findFirst({ where: conflictWhere, select: conflictSelect as any });
        if (pre) throw new ScheduleConflict(pre);
        const created = await tx.reminder.create({
          data: commissionSnapshot
            ? { ...reminderData, commissionSnapshot }
            : reminderData,
        }).catch((e: any) => /column .* does not exist/i.test(String(e?.message)) && commissionSnapshot
          ? tx.reminder.create({ data: reminderData }) // legado sem a coluna — segue sem snapshot
          : Promise.reject(e));
        const post: any = await tx.reminder.findFirst({ where: { ...conflictWhere, id: { not: created.id } }, select: conflictSelect as any });
        if (post) throw new ScheduleConflict(post); // perdedor da corrida — rollback
        return created;
      });
    } catch (e) {
      if (e instanceof ScheduleConflict) { respondConflict(e.conflict); return; }
      next(e); return;
    }
    // Push imediato: o paciente fica sabendo AGORA (não só na 1ª antecedência).
    const dateStr = dueDate.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    void sendPushToUser(patient.ownerId, `📋 Teleconsulta agendada${doctor?.name ? ` com ${doctor.name}` : ''}`, `${dateStr} — toque para autorizar e entrar na hora.`, { type: 'reminder', reminderId: r.id }).catch(() => {});
    // E-mail de agendamento (23/10): confirma no inbox com CTA direto pra sala
    // (App Link abre o app no Android; sem app, a web oferece instalar). Best-effort.
    if (patient.owner?.email) {
      void sendEmail({ to: patient.owner.email, subject: `Teleconsulta agendada${doctor?.name ? ` com ${doctor.name}` : ''} — ${dateStr}`, html: teleconsultaEmail({ name: patient.owner.name?.split(' ')[0] ?? 'Paciente', doctorName: doctor?.name, dueDate: dateStr, teleId: r.id, kind: 'scheduled' }) }).catch(() => {});
    }
    res.status(201).json({ reminder: r });
  } catch (e) { next(e); }
});

// LISTA TELECONSULTAS DO PACIENTE (para o médico ver os agendamentos)
router.get('/patients/:patientId/teleconsultas', requireDoctor, async (req: any, res, next) => {
  try {
    if (!(await requireShare(req.doctorId, req.params.patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const pid = String(req.params.patientId);
    const items = await prisma.reminder.findMany({
      where: { patientId: pid, type: 'teleconsulta' },
      orderBy: { dueDate: 'asc' },
    });
    res.json({ items });
  } catch (e) { next(e); }
});

// LISTA GERAL DE TELECONSULTAS DO MÉDICO (para o painel/overview e agenda de teleconsultas)
router.get('/teleconsultas', requireDoctor, async (req: any, res, next) => {
  try {
    // Pacientes compartilhados com o médico
    const shares = await prisma.doctorShare.findMany({
      where: { doctorId: req.doctorId, revokedAt: null },
      select: { patientId: true },
    });
    const sharedPids = shares.map((s) => s.patientId).filter(Boolean);

    const items = await prisma.reminder.findMany({
      where: {
        type: 'teleconsulta',
        OR: [
          { createdByDoctorId: req.doctorId },
          ...(sharedPids.length > 0 ? [{ patientId: { in: sharedPids } }] : []),
        ],
      },
      orderBy: { dueDate: 'asc' },
    });

    const pids = Array.from(new Set(items.map((it) => it.patientId).filter(Boolean))) as string[];
    let patientMap: Record<string, any> = {};
    if (pids.length > 0) {
      const pats = await prisma.patient.findMany({
        where: { id: { in: pids } },
        select: { id: true, fullName: true, dateOfBirth: true, gender: true, photoUrl: true },
      });
      patientMap = Object.fromEntries(pats.map((p) => [p.id, p]));
    }

    // §14.1: status do resumo pós-consulta por teleconsulta (1 query, drift-safe).
    const csRows = await (prisma as any).consultSummary.findMany({
      where: { reminderId: { in: items.map((it) => it.id) } },
      select: { reminderId: true, status: true, approvedAt: true },
    }).catch(() => []);
    const consultSummaryMap: Record<string, { status: string; approvedAt: Date | null }> = Object.fromEntries(
      (csRows as any[]).map((s) => [s.reminderId, { status: s.status, approvedAt: s.approvedAt ?? null }]),
    );
    const enriched = items.map((it) => ({
      ...it,
      patient: patientMap[it.patientId] ?? null,
      // §14.1: status do resumo pós-consulta (chip "Rascunho"/"Aprovado" no portal).
      // Drift-safe: tabela nova ausente no legado → todos null (chip não aparece).
      consultSummary: consultSummaryMap[it.id] ?? null,
    }));

    res.json({ items: enriched });
  } catch (e) { next(e); }
});

// CANCELAR / EXCLUIR TELECONSULTA AGENDADA PELO MÉDICO
router.delete('/patients/:patientId/teleconsulta/:reminderId', requireDoctor, async (req: any, res, next) => {
  try {
    if (!(await requireShare(req.doctorId, req.params.patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const pid = String(req.params.patientId);
    const rid = String(req.params.reminderId);
    const found = await prisma.reminder.findFirst({
      where: { id: rid, patientId: pid },
    });
    if (!found) { res.status(404).json({ error: 'Teleconsulta não encontrada.' }); return; }
    if (found.endedAt) { res.status(409).json({ error: 'Esta consulta já foi encerrada — veja no histórico.' }); return; }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : null;
    // F3 (20/10): pedidos de exame feitos NA chamada SOBREVIVEM ao cancelamento
    await prisma.examRequest.updateMany({ where: { reminderId: rid }, data: { reminderId: null } }).catch(() => {});
    // Dono 26/10: cancelar NÃO apaga mais — a consulta vira 'cancelled' no histórico
    // (paciente e médico veem estado+motivo) e ambos são notificados (push Android +
    // e-mail) com quem cancelou e o motivo. Antes o lembrete sumia e o paciente só
    // descobria não vendo mais a consulta na lista.
    await prisma.reminder.update({
      where: { id: rid },
      data: { endedAt: new Date(), done: true, teleStatus: 'cancelled', noShowBy: null },
    });
    const doc = await prisma.doctor.findUnique({ where: { id: req.doctorId }, select: { name: true } });
    void notifyTeleconsultaNotHeld(found, { outcome: 'cancelled', byName: doc?.name ?? null, reason }).catch(() => {});
    res.json({ success: true, id: rid, teleStatus: 'cancelled' });
  } catch (e) { next(e); }
});

// ── Google Meet OAuth (conectar 1x p/ gerar salas) ─────────────────────────────
// GET /google/status  → o portal sabe se mostra o toggle "gerar sala Meet".
router.get('/google/status', requireDoctor, async (req: any, res) => {
  const doc = await prisma.doctor.findUnique({ where: { id: req.doctorId }, select: { googleRefreshTokenEnc: true } });
  // livekit: capability p/ o portal ligar o toggle "chamada dentro do app" (P0-reviewer).
  // priceMinCents: mínimo da cobrança (AppSetting teleconsulta) — o diálogo de agendar
  // mostra/valida no campo em vez de só descobrir no 400 (27/10/26).
  res.json({ configured: hasMeetConfig(), connected: !!doc?.googleRefreshTokenEnc, livekit: hasLiveKitConfig(), priceMinCents: getTeleconsultaConfig().priceMinCents });
});

// GET /google/auth → devolve a URL de consentimento (o portal navega; link de browser
// não carrega header Authorization). state = JWT curto do médico.
router.get('/google/auth', requireDoctor, (req: any, res) => {
  if (!hasMeetConfig()) { res.status(501).json({ error: 'Meet automático não configurado neste servidor (GOOGLE_CLIENT_SECRET).' }); return; }
  const state = jwt.sign({ type: 'doctor-meet', doctorId: req.doctorId }, config.jwtSecret, { expiresIn: '10m' });
  res.json({ url: meetAuthUrl(state) });
});

// GET /google/callback → troca code, guarda refresh CRIPTOGRAFADO, volta pro portal.
// Sem requireDoctor: quem chama é o Google (browser), a autenticação vem no state JWT.
router.get('/google/callback', async (req: any, res) => {
  try {
    const payload: any = jwt.verify(String(req.query.state ?? ''), config.jwtSecret);
    if (payload?.type !== 'doctor-meet' || !payload.doctorId) throw new Error('state');
    if (!hasMeetConfig()) { res.status(501).json({ error: 'não configurado' }); return; }
    const { refresh } = await exchangeMeetCode(String(req.query.code ?? ''));
    if (!refresh) throw new Error('sem refresh_token (consentimento repetido?)');
    const enc = encryptPII(refresh);
    if (!enc) throw new Error('criptografia indisponível (APP_ENCRYPTION_KEY)');
    await prisma.doctor.update({ where: { id: payload.doctorId }, data: { googleRefreshTokenEnc: enc.enc, googleRefreshTokenIv: enc.iv } });
    res.redirect(webUrl('/#/para-medicos?meet=ok'));
  } catch {
    res.redirect(webUrl('/#/para-medicos?meet=erro'));
  }
});

// EDITAR anotação
router.patch('/notes/:id', requireDoctor, async (req: any, res, next) => {
  try {
    const content = String(req.body?.content ?? '').trim();
    const note = await prisma.doctorNote.findFirst({ where: { id: String(req.params.id), doctorId: req.doctorId } });
    if (!note) { res.status(404).json({ error: 'Anotação não encontrada.' }); return; }
    if (!content) { res.status(400).json({ error: 'Conteúdo obrigatório.' }); return; }
    const updated = await prisma.doctorNote.update({ where: { id: note.id }, data: { content } });
    res.json({ note: updated });
  } catch (e) { next(e); }
});

// EXCLUIR anotação
router.delete('/notes/:id', requireDoctor, async (req: any, res, next) => {
  try {
    const note = await prisma.doctorNote.findFirst({ where: { id: String(req.params.id), doctorId: req.doctorId } });
    if (!note) { res.status(404).json({ error: 'Anotação não encontrada.' }); return; }
    await prisma.doctorNote.delete({ where: { id: note.id } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// COMPARTILHAR PLANO com o paciente (E5.6) — só category='plano'. Envia o plano por e-mail
// ao titular do paciente (fluxo de e-mail existente) e carimba sharedAt (histórico; nunca
// reenvia sozinho — idempotente retorna alreadyShared). Auditoria registra o envio.
router.patch('/notes/:id/share', requireDoctor, async (req: any, res, next) => {
  try {
    const note = await prisma.doctorNote.findFirst({
      where: { id: String(req.params.id), doctorId: req.doctorId },
      include: { doctor: { select: { name: true, crm: true } }, patient: { select: { id: true, fullName: true, owner: { select: { email: true, name: true } } } } },
    });
    if (!note) { res.status(404).json({ error: 'Anotação não encontrada.' }); return; }
    if (note.category !== 'plano') { res.status(400).json({ error: 'Só planos de acompanhamento podem ser compartilhados.' }); return; }
    if (note.sharedAt) { res.json({ note, alreadyShared: true }); return; }

    const to = note.patient.owner?.email;
    if (to) {
      try {
        await sendEmail({
          to,
          subject: `Plano de acompanhamento de ${note.doctor.name} — Meus Exames`,
          html: doctorPlanEmail({ doctorName: note.doctor.name, crm: note.doctor.crm, patientName: note.patient.fullName, planMd: note.content, appUrl: webUrl('/') }),
        });
      } catch (e: any) { console.error('[doctor-plan] falha email:', e?.message); }
    }
    const updated = await prisma.doctorNote.update({ where: { id: note.id }, data: { sharedAt: new Date() } });
    await audit('DOCTOR_PLAN_SHARED', req, { // await: assertado em teste (flake CI família void-audit)
      actorType: 'DOCTOR', actorId: req.doctorId,
      targetType: 'PATIENT', targetId: note.patientId,
      after: { noteId: note.id, emailed: !!to },
    });
    res.json({ note: updated, alreadyShared: false });
  } catch (e) { next(e); }
});

// === RISCO + PLANO DE AÇÃO + MUDANÇAS (FASE C) + resumo clínico doctor (B3) ===
// Todas GRÁTIS pro médico (engajamento — não chamam chargeCredits). Reusa a camada de risco do app.

// LEITURA DE RISCO do paciente (C1) — reusa latestRiskAssessment (ou computa se não há).
router.get('/patients/:patientId/risk', requireDoctor, async (req: any, res, next) => {
  try {
    // Share direto (em vez do requireShare booleano) p/ respeitar o recorte examIds:
    // em share por-exame, "dados novos" só conta se o exame novo for VISÍVEL ao médico.
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    void auditLog(req, 'doctor_viewed_risk', String(req.params.patientId));
    const latestExam = await prisma.exam.findFirst({
      where: { patientId: req.params.patientId, status: 'EXTRACTED', extractedAt: { not: null }, ...(share.examIds?.length ? { id: { in: share.examIds } } : {}) },
      orderBy: { extractedAt: 'desc' },
      select: { extractedAt: true },
    });
    const latestExamExtractedAt = latestExam?.extractedAt ?? null;
    const latest = await latestRiskAssessment(String(req.params.patientId));
    // §12.4 (spec teleconsulta 24/10): exame extraído DEPOIS da última análise → recalcula
    // AGORA (reuso do buildRiskAssessment com force — mesma rotina do paciente) e devolve
    // a fresca. Nunca análise velha como atual; newDataReceived alimenta o banner do portal.
    const stale = !!latest && !!latestExamExtractedAt && new Date(latest.createdAt) < new Date(latestExamExtractedAt);
    if (!latest || stale) {
      const built = await buildRiskAssessment(String(req.params.patientId), stale ? { force: true } : {});
      const fresh = built.saved.id ? await latestRiskAssessment(String(req.params.patientId)) : null;
      res.json({
        ...(fresh ?? { id: null, createdAt: null, result: built.result, trend: built.trend, prior: built.prior }),
        latestExamExtractedAt,
        newDataReceived: stale,
      });
      return;
    }
    res.json({ ...latest, latestExamExtractedAt, newDataReceived: false });
  } catch (e) { next(e); }
});

// HISTÓRICO DE RISCO (C3) — "Mudanças desde a última visita": série de leituras + condição ao longo do tempo.
router.get('/patients/:patientId/risk/history', requireDoctor, async (req: any, res, next) => {
  try {
    if (!(await requireShare(req.doctorId, req.params.patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const history = await prisma.riskAssessment.findMany({
      where: { patientId: req.params.patientId },
      orderBy: { createdAt: 'desc' }, take: 12,
      select: { id: true, conditionKey: true, conditionLabel: true, riskLevel: true, createdAt: true },
    });
    res.json({ history });
  } catch (e) { next(e); }
});

// RASCUNHO REAPROVEITADO (04/12/26): se já existe um SOAP/plano salvo e NADA mudou nos exames do
// paciente desde então, o servidor devolve o salvo — não chama a IA de novo e não gasta a cota do
// médico. `force: true` no corpo gera de novo. A versão (v) descarta rascunhos anteriores à troca
// de instrução (tinham aviso de paciente / recusa da IA).
const DOCTOR_DOC_V = 2;
const serveSavedDoc = (kind: string) => async (req: any, res: any, next: any): Promise<void> => {
  try {
    if (req.body?.force === true) { next(); return; }
    const patientId = String(req.params.patientId);
    if (!(await requireShare(req.doctorId, patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const doc = await getLatestAnalysisDoc(patientId, kind);
    const meta = (doc?.structured ?? {}) as any;
    if (!doc?.contentMd || meta.v !== DOCTOR_DOC_V) { next(); return; }
    const changed = await prisma.exam.count({ where: { patientId, OR: [{ createdAt: { gt: doc.createdAt } }, { updatedAt: { gt: doc.createdAt } }] } });
    if (changed > 0) { next(); return; }
    if (kind === DOC_KIND.ACTION_PLAN_DOCTOR) {
      // o plano nasce da leitura de risco: leitura nova = plano novo
      const last = await prisma.riskAssessment.findFirst({ where: { patientId }, orderBy: { createdAt: 'desc' }, select: { id: true } });
      if (!last || last.id !== meta.basedOn?.assessmentId) { next(); return; }
    }
    res.json({ contentMd: doc.contentMd, modelUsed: doc.modelUsed ?? null, basedOn: meta.basedOn ?? undefined, cached: true, generatedAt: doc.createdAt });
  } catch { next(); /* dúvida = gera de novo */ }
};

// PLANO DE AÇÃO CLÍNICO (C2) — versão MÉDICO (audience='doctor', tom técnico), GRÁTIS.
router.post('/patients/:patientId/action-plan', requireDoctor, serveSavedDoc(DOC_KIND.ACTION_PLAN_DOCTOR), checkPremiumFeature, async (req: any, res, next) => {
  try {
    if (!(await requireShare(req.doctorId, req.params.patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    void auditLog(req, 'doctor_generated_action_plan', String(req.params.patientId));
    const generated = await generateActionPlan(String(req.params.patientId), 'doctor');
    // Mesmo carimbo do SOAP (Res. CFM 2.454/2026): documento clínico com apoio de IA leva o disclosure
    // já no servidor — idempotente, então o rascunho editado pelo médico não ganha 2ª cópia.
    const contentMd = appendAiFooter(generated.contentMd);
    const { basedOn } = generated;
    await saveAnalysisDoc({ patientId: String(req.params.patientId), kind: DOC_KIND.ACTION_PLAN_DOCTOR, contentMd, structured: { basedOn, v: DOCTOR_DOC_V } });
    res.json({ contentMd, basedOn, cached: false, generatedAt: new Date().toISOString() });
  } catch (e: any) {
    if (e?.status === 409) { res.status(409).json({ error: 'no_risk_assessment', message: e.message }); return; }
    // IA recusou duas vezes (prompt de médico): nada é salvo — a recusa nunca vira o rascunho da anotação.
    if (e?.status === 502) { res.status(502).json({ error: AI_REFUSAL_MESSAGE }); return; }
    if (!res.headersSent) res.status(500).json({ error: 'Não foi possível gerar o plano agora.' });
  }
});

// RESUMO CLÍNICO (B3) — gera versão MÉDICO (audience='doctor', tom técnico), GRÁTIS.
// Marca com userMessage='audience:doctor' pra diferenciar do resumo leigo do paciente (mesma tabela).
router.post('/patients/:patientId/summary/generate', requireDoctor, async (req: any, res, next) => {
  try {
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('summary')) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    void auditLog(req, 'doctor_generated_summary', String(req.params.patientId));
    const { summary, contentMd, modelUsed, usage } = await generateConsolidatedSummary(String(req.params.patientId), 'doctor');
    const existing = await prisma.aiAnalysis.findFirst({ where: { patientId: req.params.patientId, type: 'SUMMARY', examId: null, userMessage: 'audience:doctor' }, orderBy: { createdAt: 'desc' } });
    const analysis = existing
      ? await prisma.aiAnalysis.update({ where: { id: existing.id }, data: { contentMd, structured: summary as any, modelUsed, tokenUsage: usage as any, createdAt: new Date() }, select: { id: true, createdAt: true } })
      : await prisma.aiAnalysis.create({ data: { patientId: req.params.patientId, type: 'SUMMARY', examId: null, userMessage: 'audience:doctor', contentMd, structured: summary as any, modelUsed, tokenUsage: usage as any }, select: { id: true, createdAt: true } });
    res.status(201).json({ id: analysis.id, createdAt: analysis.createdAt, contentMd });
  } catch (e: any) {
    if (!res.headersSent) {
      if (e?.status === 400) res.status(400).json({ error: e?.message || 'Paciente sem exames extraídos.' });
      else res.status(500).json({ error: 'Não foi possível gerar o resumo agora.' });
    }
  }
});

// PRÉ-CONSULTA (brief automático de 1 página) — top mudanças + risco + investigar + perguntas. Grátis, determinístico.
router.get('/patients/:patientId/pre-visit', requireDoctor, async (req: any, res, next) => {
  try {
    if (!(await requireShare(req.doctorId, req.params.patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    void auditLog(req, 'doctor_pre_visit', String(req.params.patientId));
    const pid = String(req.params.patientId);
    const [snapshot, risk, chatTurns, lastNote, share, patientRow] = await Promise.all([
      buildCurrentHealthSummary(pid),
      latestRiskAssessment(pid),
      prisma.aiAnalysis.findMany({ where: { patientId: pid, type: 'CHAT', createdAt: { gt: new Date(Date.now() - 90 * 86400000) } }, orderBy: { createdAt: 'desc' }, take: 5, select: { userMessage: true, createdAt: true } }),
      prisma.doctorNote.findFirst({ where: { doctorId: req.doctorId, patientId: pid }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
      // 03/12/26 (Ficha da Consulta): recorte do share (scopes + examIds) p/ a creatinina da TFGe,
      // e idade/sexo do cadastro p/ o cálculo no cliente. `requireShare` acima só prova que há share.
      prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: pid, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, select: { scopes: true, examIds: true } }),
      prisma.patient.findUnique({ where: { id: pid }, select: { dateOfBirth: true, gender: true } }),
    ]);
    // Top 3: worsening primeiro (piorou), depois topAttention por prioridade.
    // Inclui valor anterior/atual + unidade p/ o médico VALIDAR que a % faz sentido (ex.: ↑279%
    // só é real se antes→agora for plausível — flag de lab com escala errada inflaria o delta).
    // examId/performedAt (03/12/26): a linha da Ficha abre o laudo original em 1 toque.
    const fmtIssue = (m: any) => ({
      name: m.name, nameCanonical: m.nameCanonical, delta: m.deltaPct, direction: m.trend, priority: m.priority,
      last: m.latest?.valueNumeric ?? null, lastText: m.latest?.valueText ?? null,
      prev: m.prior?.valueNumeric ?? null, prevText: m.prior?.valueText ?? null, unit: m.unit ?? null,
      examId: m.latest?.examId ?? null, performedAt: m.latest?.performedAt ?? null,
    });
    const byImportance = (a: any, b: any) => (PRIORITY_RANK[b.priority as keyof typeof PRIORITY_RANK] ?? 0) - (PRIORITY_RANK[a.priority as keyof typeof PRIORITY_RANK] ?? 0) || Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0);
    const candidates = [
      ...snapshot.worsening.map(fmtIssue),
      ...snapshot.topAttention.filter((m: any) => m.trend !== 'piorou').map(fmtIssue),
    ].sort(byImportance);
    // MELHOROU / NORMALIZOU (03/12/26 — visão do médico #3): "Desde a sua última anotação" só
    // mostrava piora. A vitória do tratamento (LDL que normalizou com estatina) também é dado de
    // consulta. Melhora = mais perto da faixa do que antes (trend 'melhorou'); "normalizou" quando
    // saiu de alterado p/ dentro da faixa. Só medição atual/recente (≤12m): melhora antiga não é
    // estado atual. Top 3 — o que piorou continua intacto em topIssues.
    const improving = snapshot.improving as any[];
    const normalized = (snapshot.normalized as any[]).filter((m) => !improving.some((i) => i.nameCanonical === m.nameCanonical));
    const improvedCandidates = [...improving, ...normalized]
      .filter((m) => m.prior && (m.temporalClass === 'atual' || m.temporalClass === 'recente'))
      .map((m) => ({ ...fmtIssue(m), direction: !m.isAbnormal && m.priorAbnormal ? 'normalizou' : 'melhorou' }))
      .sort(byImportance);
    // CREATININA mais recente (normal OU alterada): a Ficha calcula a TFGe (CKD-EPI 2021) sempre —
    // creatinina "normal" de laboratório em idoso já dá TFGe < 60. Só com scope 'exams' e dentro do
    // recorte examIds (mesma regra do /items/abnormal): este endpoint vale para qualquer share ativo.
    let creatinine: Record<string, unknown> | null = null;
    if (share?.scopes.includes('exams')) {
      const row = await prisma.examItem.findFirst({
        where: { nameCanonical: { in: ['CREATININA', 'CREATININA_SERICA'] }, valueNumeric: { not: null }, exam: { patientId: pid, status: 'EXTRACTED', ...(share.examIds?.length ? { id: { in: share.examIds } } : {}) } },
        orderBy: [{ exam: { performedAt: { sort: 'desc', nulls: 'last' } } }, { exam: { createdAt: 'desc' } }],
        select: { id: true, name: true, nameCanonical: true, valueNumeric: true, valueText: true, unit: true, refLow: true, refHigh: true, refText: true, flag: true, examId: true, exam: { select: { title: true, performedAt: true } } },
      });
      if (row) {
        const { exam, ...rest } = row;
        creatinine = { ...rest, examTitle: exam.title, performedAt: exam.performedAt };
      }
    }
    res.json({
      topIssues: candidates.slice(0, 3),
      improved: improvedCandidates.slice(0, 3),
      creatinine,
      patient: { age: patientRow?.dateOfBirth ? calcAge(patientRow.dateOfBirth) : null, gender: patientRow?.gender ?? null },
      risk: risk?.result ? { conditionLabel: risk.result.predictedCondition, riskLevel: risk.result.riskLevel, trend: risk.trend } : null,
      investigate: snapshot.stale.slice(0, 5).map((m: any) => ({ name: m.name, lastMeasured: m.latest.performedAt, ageMonths: m.latest.ageMonths })),
      patientQuestions: chatTurns.map((t: any) => ({ q: t.userMessage, at: t.createdAt })).filter((t: any) => t.q),
      lastVisit: lastNote?.createdAt ?? null,
      score: snapshot.score,
      markers: snapshot.markers,
      patterns: summarizePatterns(snapshot.topAttention),
      followUpTests: [...new Set((risk?.result?.conditions ?? []).flatMap((c: any) => (RISK_RULES.followUpTests as any)[c] ?? []))].slice(0, 8),
    });
  } catch (e) { next(e); }
});

// SOAP RASCUNHO (IA preenche, médico edita) — grátis pro médico.
router.post('/patients/:patientId/soap', requireDoctor, serveSavedDoc(DOC_KIND.SOAP), checkPremiumFeature, async (req: any, res, next) => {
  try {
    if (!(await requireShare(req.doctorId, req.params.patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    void auditLog(req, 'doctor_generated_soap', String(req.params.patientId));
    const { contentMd, modelUsed } = await generateSoap(String(req.params.patientId));
    await saveAnalysisDoc({ patientId: String(req.params.patientId), kind: DOC_KIND.SOAP, contentMd, modelUsed, structured: { v: DOCTOR_DOC_V } });
    res.status(201).json({ contentMd, modelUsed, cached: false, generatedAt: new Date().toISOString() });
  } catch (e: any) {
    if (e?.status === 400) { res.status(400).json({ error: 'Sem exames extraídos pra gerar SOAP.' }); return; }
    // IA recusou duas vezes (prompt de médico): nada é salvo.
    if (e?.status === 502) { res.status(502).json({ error: AI_REFUSAL_MESSAGE }); return; }
    if (!res.headersSent) res.status(500).json({ error: 'Não foi possível gerar o SOAP agora.' });
  }
});

// Último plano de ação do médico salvo (GRÁTIS — não regenera/premium-quota a cada abertura).
router.get('/patients/:patientId/action-plan/latest', requireDoctor, async (req: any, res, next) => {
  try {
    if (!(await requireShare(req.doctorId, req.params.patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const doc = await getLatestAnalysisDoc(String(req.params.patientId), DOC_KIND.ACTION_PLAN_DOCTOR);
    res.json({ contentMd: doc?.contentMd ?? null, basedOn: (doc?.structured as any)?.basedOn ?? null });
  } catch (e) { next(e); }
});
// Último SOAP salvo (GRÁTIS — não regenera a cada abertura).
router.get('/patients/:patientId/soap/latest', requireDoctor, async (req: any, res, next) => {
  try {
    if (!(await requireShare(req.doctorId, req.params.patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const doc = await getLatestAnalysisDoc(String(req.params.patientId), DOC_KIND.SOAP);
    res.json({ contentMd: doc?.contentMd ?? null });
  } catch (e) { next(e); }
});

// ───────────────────────── APOIO DA CONSULTA EM JSON (04/12/26) ─────────────────────────
// Contrato estruturado para a ficha e o montador de pedidos: briefing de 30s (até 3 frases),
// leitura de reposição (B12/folato/vitamina D) e exames a considerar com o motivo. A IA nunca
// sugere medicamento; com a IA fora ou recusando, a resposta sai das regras (source 'regras').

// Auxílio já gerado para ESTE médico — grátis (não regenera, não conta na cota). 404 = ainda não
// foi gerado, ou os dados mudaram desde então (a tela chama o POST).
router.get('/patients/:patientId/assist/latest', requireDoctor, async (req: any, res, next) => {
  try {
    const pid = String(req.params.patientId);
    if (!(await requireShare(req.doctorId, pid))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const hit = await cachedDoctorAssist(pid, req.doctorId);
    if (!hit) { res.status(404).json({ error: 'not_generated' }); return; }
    res.json(hit);
  } catch (e) { next(e); }
});

// Gerar (ou reaproveitar) o auxílio. 201 = montado agora; 200 = veio do cache sem chamar a IA.
router.post('/patients/:patientId/assist', requireDoctor, checkPremiumFeature, async (req: any, res, next) => {
  try {
    const pid = String(req.params.patientId);
    if (!(await requireShare(req.doctorId, pid))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    void auditLog(req, 'doctor_generated_assist', pid);
    const out = await generateDoctorAssist(pid, req.doctorId);
    res.status(out.regenerated ? 201 : 200).json(out.assist);
  } catch (e: any) {
    if (e?.status === 404) { res.status(404).json({ error: 'Paciente não encontrado.' }); return; }
    if (!res.headersSent) res.status(500).json({ error: 'Não foi possível montar o auxílio da consulta agora.' });
  }
});

// EXPORT PES — resumo clínico estruturado com CID-10 sugerido (prontuário eletrônico).
router.get('/patients/:patientId/export-pes', requireDoctor, async (req: any, res, next) => {
  try {
    if (!(await requireShare(req.doctorId, req.params.patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const pid = String(req.params.patientId);
    const [snapshot, risk, patient, lastNote] = await Promise.all([
      buildCurrentHealthSummary(pid),
      latestRiskAssessment(pid),
      prisma.patient.findUnique({ where: { id: pid }, select: { fullName: true, dateOfBirth: true, gender: true, clinicalProfile: true } }),
      prisma.doctorNote.findFirst({ where: { doctorId: req.doctorId, patientId: pid }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
    ]);
    const conditions = risk?.result?.conditions ?? (risk?.result?.predictedConditionKey && risk.result.predictedConditionKey !== 'none' ? [risk.result.predictedConditionKey] : []);
    const cid10 = suggestCid10(conditions as string[]);
    const abnormal = snapshot.topAttention.slice(0, 10).map((m: any) => `${m.name}: ${m.latest.valueText ?? m.latest.valueNumeric} ${m.unit ?? ''} (ref ${m.refText ?? `${m.refLow ?? '?'}-${m.refHigh ?? '?'}`})`).join('; ');
    const age = patient?.dateOfBirth ? Math.floor((Date.now() - new Date(patient.dateOfBirth).getTime()) / (365.25 * 86400000)) : null;
    // Texto estruturado pronto pra copiar no PES
    const text = [
      `PACIENTE: ${patient?.fullName ?? '—'}`,
      `${age ? age + ' anos' : ''} ${patient?.gender === 'female' ? 'Feminino' : patient?.gender === 'male' ? 'Masculino' : ''}`.trim(),
      ``,
      `CID-10 SUGERIDO (confirmar):`,
      ...cid10.map((c) => `  ${c.code} — ${c.label}`),
      ``,
      `MOTIVO DA CONSULTA: Avaliação de exames laboratoriais.`,
      ``,
      `ACHADOS RELEVANTES:`,
      `  ${abnormal || 'Sem alterações relevantes.'}`,
      ``,
      `RISCO: ${risk?.result?.predictedCondition ?? 'Sem leitura de risco.'} (${risk?.result?.riskLevel ?? '—'})`,
      ``,
      `PERFIL CLÍNICO: ${patient?.clinicalProfile ?? 'Não informado.'}`,
      ``,
      `Score de saúde: ${snapshot.score ?? '—'}/100 em ${snapshot.markers} marcador(es).`,
      lastNote ? `Última visita: ${new Date(lastNote.createdAt).toLocaleDateString('pt-BR')}` : '',
      ``,
      `Gerado pelo app Dr. Exame — conteúdo educativo, não substitui avaliação médica.`,
    ].filter(Boolean).join('\n');
    res.json({ cid10, text, patient: { name: patient?.fullName, age, gender: patient?.gender }, risk: { condition: risk?.result?.predictedCondition, level: risk?.result?.riskLevel }, score: snapshot.score });
  } catch (e) { next(e); }
});

// PERGUNTAS do paciente ao médico (feature pergunta-paga). Médico vê + responde.
// Lista perguntas abertas/ respondidas de um paciente compartilhado.
router.get('/patients/:patientId/questions', requireDoctor, async (req: any, res, next) => {
  try {
    if (!(await requireShare(req.doctorId, req.params.patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const items = await prisma.doctorQuestion.findMany({
      where: { patientId: String(req.params.patientId), doctorId: req.doctorId },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
      orderBy: { createdAt: 'desc' },
    });
    // marca como lidas pelo médico ao abrir
    await prisma.doctorQuestion.updateMany({ where: { patientId: String(req.params.patientId), doctorId: req.doctorId, unreadByDoctor: true }, data: { unreadByDoctor: false } }).catch(() => {});
    res.json({ items });
  } catch (e) { next(e); }
});

// Contagem de perguntas NÃO lidas (pro badge do portal)
router.get('/questions/unread', requireDoctor, async (req: any, res, next) => {
  try {
    const count = await prisma.doctorQuestion.count({ where: { doctorId: req.doctorId, unreadByDoctor: true } });
    res.json({ count });
  } catch (e) { next(e); }
});

// INBOX global de perguntas (todas, de todos os pacientes) — em aberto primeiro. Pro painel "Perguntas".
router.get('/questions', requireDoctor, async (req: any, res, next) => {
  try {
    const items = await prisma.doctorQuestion.findMany({
      where: { doctorId: req.doctorId },
      include: { patient: { select: { id: true, fullName: true } }, messages: { orderBy: { createdAt: 'asc' } } },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    });
    res.json({ items });
  } catch (e) { next(e); }
});

// Médico RESPONDE uma pergunta (status→answered; paciente é notificado)
router.post('/questions/:id/messages', requireDoctor, async (req: any, res, next) => {
  try {
    const body = String(req.body?.body ?? '').trim();
    if (!body) { res.status(400).json({ error: 'Resposta vazia.' }); return; }
    const q = await prisma.doctorQuestion.findUnique({ where: { id: String(req.params.id) }, include: { patient: { select: { ownerId: true, fullName: true } } } });
    if (!q || q.doctorId !== req.doctorId) { res.status(404).json({ error: 'Pergunta não encontrada.' }); return; }
    const updated = await prisma.doctorQuestion.update({
      where: { id: q.id },
      data: {
        status: 'answered',
        answeredAt: new Date(),
        closedReason: 'answered', // Fatia 1: registra motivo do fechamento (cron / answer / revoke)
        unreadByPatient: true,
        messages: { create: { authorRole: 'doctor', authorId: req.doctorId, body } },
      },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    // Avisa o paciente (push + notificação in-app) — best-effort
    try {
      const { sendPushToUser } = await import('../utils/push');
      await sendPushToUser(q.patient.ownerId, 'Seu médico respondeu', `Resposta à sua pergunta: ${q.subject.slice(0, 50)}`, { type: 'doctor_question', url: '/perguntas' });
    } catch { /* best-effort */ }
    // E-mail ao paciente (best-effort) — quem não tem push (iPhone web) também fica sabendo.
    try {
      const [owner, doc] = await Promise.all([
        prisma.user.findUnique({ where: { id: q.patient.ownerId }, select: { email: true, name: true } }),
        prisma.doctor.findUnique({ where: { id: String(req.doctorId) }, select: { name: true } }),
      ]);
      if (owner?.email) {
        void sendEmail({ to: owner.email, subject: `${doc?.name ?? 'Seu médico'} respondeu sua pergunta — Meus Exames`, html: doctorAnswerEmail({ patientName: q.patient.fullName, doctorName: doc?.name ?? 'Seu médico', subject: q.subject, answer: body, appUrl: webUrl('/#/notificacoes') }) }).catch(() => {});
      }
    } catch { /* best-effort */ }
    res.json({ item: updated });
  } catch (e) { next(e); }
});

// === CONVITE DE PACIENTE (funil de aquisição via médico) ===
// Médico pré-cadastra no agendamento → manda link (WhatsApp/email) → paciente aceita em
// /convite/:token (landing) → cria conta com o share JÁ aceito (utils/patient-invite.ts).
const INVITE_SCOPES_DEFAULT = ['exams', 'evolution', 'alerts', 'summary'];

// Listar convites do médico (pendentes primeiro)
router.get('/invites', requireDoctor, async (req: any, res, next) => {
  try {
    const items = await prisma.patientInvite.findMany({
      where: { doctorId: req.doctorId },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      select: { id: true, patientName: true, phone: true, email: true, status: true, scopes: true, createdAt: true, acceptedAt: true, token: true },
    });
    res.json({ items });
  } catch (e) { next(e); }
});

// Criar convite (pré-cadastro). Retorna o link público p/ mandar ao paciente.
router.post('/invites', requireDoctor, async (req: any, res, next) => {
  try {
    const patientName = String(req.body?.patientName ?? '').trim();
    const phone = String(req.body?.phone ?? '').replace(/\D/g, '');
    const email = String(req.body?.email ?? '').toLowerCase().trim();
    if (!patientName) { res.status(400).json({ error: 'Nome do paciente é obrigatório.' }); return; }
    if (!phone && !email) { res.status(400).json({ error: 'Informe o WhatsApp ou o e-mail do paciente.' }); return; }
    const scopes = Array.isArray(req.body?.scopes) && req.body.scopes.length ? req.body.scopes : INVITE_SCOPES_DEFAULT;
    const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '').slice(0, 8);
    await prisma.patientInvite.create({ data: { doctorId: req.doctorId, patientName, phone: phone || null, email: email || null, token, scopes, expiresAt: new Date(Date.now() + 14 * 86400_000) } });
    const base = (config.webBasePath ?? '').replace(/\/$/, '');
    const link = `${config.webOrigin || ''}${base}/#/convite/${token}`;
    const doc = await prisma.doctor.findUnique({ where: { id: req.doctorId }, select: { name: true } });
    res.status(201).json({ token, link, doctorName: doc?.name, scopes });
  } catch (e) { next(e); }
});

// Cancelar convite (marca expirado)
router.delete('/invites/:id', requireDoctor, async (req: any, res, next) => {
  try {
    await prisma.patientInvite.updateMany({ where: { id: String(req.params.id), doctorId: req.doctorId, status: 'pending' }, data: { status: 'expired' } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// PÚBLICO (sem auth): dados do convite pra a landing /convite/:token mostrar "Dr. X te convidou".
router.get('/invites/by-token/:token', async (req, res, next) => {
  try {
    const inv = await prisma.patientInvite.findUnique({ where: { token: String(req.params.token) }, select: { patientName: true, status: true, expiresAt: true, doctorId: true } });
    if (!inv) { res.status(404).json({ error: 'Convite não encontrado.' }); return; }
    const expired = inv.status !== 'pending' || (!!inv.expiresAt && inv.expiresAt < new Date());
    const doc = await prisma.doctor.findUnique({ where: { id: inv.doctorId }, select: { name: true, specialty: true, clinicName: true, clinicCity: true } });
    res.json({ patientName: inv.patientName, doctorName: doc?.name ?? 'seu médico', specialty: doc?.specialty ?? null, clinicName: doc?.clinicName ?? null, clinicCity: doc?.clinicCity ?? null, expired, status: inv.status });
  } catch (e) { next(e); }
});

// "Atendi" — registra consulta + libera +1 pergunta em aberto pro paciente (cap 10). Retorna o novo limite.
router.post('/patients/:patientId/consultation', requireDoctor, async (req: any, res, next) => {
  try {
    if (!(await requireShare(req.doctorId, req.params.patientId))) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    await prisma.$transaction([
      prisma.consultation.create({ data: { doctorId: req.doctorId, patientId: String(req.params.patientId), note: String(req.body?.note ?? '').slice(0, 500) || undefined } }),
      prisma.doctorShare.updateMany({ where: { patientId: String(req.params.patientId), doctorId: req.doctorId, openQuestionLimit: { lt: 10 } }, data: { openQuestionLimit: { increment: 1 } } }),
    ]);
    const share = await prisma.doctorShare.findUnique({ where: { patientId_doctorId: { patientId: String(req.params.patientId), doctorId: req.doctorId } }, select: { openQuestionLimit: true } });
    res.status(201).json({ ok: true, openQuestionLimit: share?.openQuestionLimit ?? 5 });
  } catch (e) { next(e); }
});

// REMÉDIOS do paciente + interações CRÍTICAS (viewer clínico — contexto pra consulta:
// ex.: anticoagulante ↔ exame de coagulação). Read-only, igual ao resto do portal.
router.get('/patients/:patientId/medications', requireDoctor, async (req: any, res, next) => {
  try {
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    void auditLog(req, 'doctor_viewed_medications', String(req.params.patientId));
    const medications = await prisma.medication.findMany({ where: { patientId: req.params.patientId }, orderBy: [{ active: 'desc' }, { name: 'asc' }] });
    const rules = await prisma.interactionRule.findMany();
    const { matchInteractions, isCritical } = await import('../utils/interactions');
    const hits = matchInteractions(medications.filter((m) => m.active), rules);
    res.json({ medications, critical: hits.filter((h) => isCritical(h.severity)) });
  } catch (e) { next(e); }
});

// FEATURE E — PESQUISAS CLÍNICAS RECRUTANDO (ClinicalTrials.gov API v2, pública, sem chave).
// Visão do Relatório/brief (scope 'summary', igual ao consolidado e ao mental-screening).
// LGPD: do servidor só sai a palavra-chave EN da condição (map estático de
// clinical-trials.ts) — nenhum PII/dado de saúde individual na chamada externa.
// Cache 7d em clinical_trial_cache (chave = condição, compartilhada entre pacientes).
// Degradação: condição que falha vira studies:[] + failed; header X-Trials-Partial —
// NUNCA 500 na cara do médico. Tabela ausente (P2021, drift gate) → busca ao vivo sem cache.
const TRIAL_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
router.get('/patients/:patientId/clinical-trials', requireDoctor, async (req: any, res, next) => {
  try {
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId: req.params.patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('summary')) { res.status(403).json({ error: 'Sem permissão.' }); return; }
    const pid = String(req.params.patientId);
    const [patient, meds, abnormalItems] = await Promise.all([
      prisma.patient.findUnique({ where: { id: pid }, select: { clinicalProfile: true } }),
      prisma.medication.findMany({ where: { patientId: pid, active: true }, select: { name: true, activeIngredient: true } }),
      prisma.examItem.findMany({
        where: { exam: { patientId: pid, status: 'EXTRACTED' }, isAbnormal: true },
        select: { nameCanonical: true, flag: true, examId: true },
        orderBy: { exam: { performedAt: 'desc' } }, take: 400,
      }),
    ]);
    const conditions = deriveTrialConditions({
      clinicalProfile: patient?.clinicalProfile ?? null,
      medications: meds,
      abnormalItems,
    });
    // Sem sinal → card não renderiza (não inventa condição).
    if (!conditions.length) { res.json({ conditions: [], degraded: false }); return; }

    const entries = await Promise.all(conditions.map(async (c) => {
      // Cache (7d) — tolera tabela ausente (drift gate): segue ao vivo sem persistir.
      try {
        const cached = await prisma.clinicalTrialCache.findUnique({ where: { condKey: c.condition } });
        if (cached && Date.now() - new Date(cached.fetchedAt).getTime() < TRIAL_CACHE_TTL_MS) {
          const studies = coerceCachedStudies(cached.data);
          if (studies) return { ...c, studies, failed: false };
        }
      } catch { /* P2021 (tabela nova pré-migration) → sem cache, busca ao vivo */ }
      try {
        const studies = await fetchTrials(c.condition);
        try {
          await prisma.clinicalTrialCache.upsert({
            where: { condKey: c.condition },
            update: { data: studies as any, fetchedAt: new Date() },
            create: { condKey: c.condition, data: studies as any },
          });
        } catch { /* cache best-effort */ }
        return { ...c, studies, failed: false };
      } catch {
        return { ...c, studies: [] as TrialStudy[], failed: true };
      }
    }));

    const degraded = entries.some((e) => e.failed);
    if (degraded) res.setHeader('X-Trials-Partial', 'true');
    res.json({ conditions: entries, degraded });
  } catch (e) { next(e); }
});

// === METAS CLÍNICAS (E2.2 — camada 2 da política de referências, RELATORIO §4) ===
// Meta clínica individual: alvo terapêutico definido SÓ pelo médico, com justificativa
// e fonte. Paciente JAMAIS escreve (requireDoctor rejeita token de paciente com 401);
// médico só em paciente com DoctorShare ATIVO; expiração via validTo (nunca DELETE
// físico); meta NUNCA altera isAbnormal/flag/healthNudges (camada 4 intocada).
// Auditoria: toda criação/expiração → auditLog com autor + before/after.
const goalInclude = {
  setByDoctor: { select: { name: true, crm: true } },
  supersedes: { select: { id: true } },
} as const;

const isVigente = (g: { validTo: Date | null }) => g.validTo == null || g.validTo.getTime() > Date.now();

/** Garante: token é do médico da URL + share ATIVO com o paciente. 403 senão. */
const requireGoalAccess = async (req: any, res: any, patientId: string): Promise<boolean> => {
  if (String(req.params.doctorId ?? '') !== String(req.doctorId)) {
    res.status(403).json({ error: 'Token não corresponde a este médico.' });
    return false;
  }
  const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
  if (!share) { res.status(403).json({ error: 'Sem permissão para este paciente.' }); return false; }
  return true;
};

// LISTA metas do paciente — vigentes primeiro; expiradas vêm marcadas (histórico preservado).
router.get('/:doctorId/clinical-goals', requireDoctor, async (req: any, res, next) => {
  try {
    const patientId = String(req.query.patientId ?? '');
    if (!patientId) { res.status(400).json({ error: 'patientId obrigatório.' }); return; }
    if (!(await requireGoalAccess(req, res, patientId))) return;
    const goals = await prisma.clinicalGoal.findMany({
      where: { patientId },
      include: goalInclude,
      orderBy: [{ validTo: 'asc' }, { validFrom: 'desc' }],
    });
    const serialized = goals.map((g) => ({
      ...g,
      vigente: isVigente(g),
      setBy: doctorWithCrm(g.setByDoctor.name, g.setByDoctor.crm),
    }));
    serialized.sort((a, b) => Number(b.vigente) - Number(a.vigente));
    res.json({ goals: serialized });
  } catch (e) { next(e); }
});

// CRIA meta. Justificativa OBRIGATÓRIA (≤500). Se já existe meta VIGENTE p/ o mesmo
// (patient, analyte) → a nova recebe supersedesId=antiga.id e a antiga validTo=now
// (histórico encadeado, nunca DELETE físico).
router.post('/:doctorId/clinical-goals', requireDoctor, async (req: any, res, next) => {
  try {
    const patientId = String(req.body?.patientId ?? '');
    const analyte = String(req.body?.analyte ?? '').trim().toUpperCase();
    const justification = String(req.body?.justification ?? '').trim();
    const source = req.body?.source != null ? String(req.body.source).trim().slice(0, 300) : null;
    const unit = req.body?.unit != null ? String(req.body.unit).trim().slice(0, 40) || null : null;
    const num = (v: unknown) => (v == null || v === '' ? null : Number(v));
    const targetLow = num(req.body?.targetLow);
    const targetHigh = num(req.body?.targetHigh);

    if (!patientId || !analyte) { res.status(400).json({ error: 'patientId e analyte são obrigatórios.' }); return; }
    if (analyte.length > 120) { res.status(400).json({ error: 'analyte longo demais (máx. 120).' }); return; }
    if (!justification) { res.status(400).json({ error: 'justification é obrigatória — a meta precisa de motivo clínico visível ao paciente.' }); return; }
    if (justification.length > 500) { res.status(400).json({ error: 'justification longa demais (máx. 500 caracteres).' }); return; }
    if (targetLow == null && targetHigh == null) { res.status(400).json({ error: 'Informe ao menos um limite da meta (targetLow e/ou targetHigh).' }); return; }
    for (const [k, v] of [['targetLow', targetLow], ['targetHigh', targetHigh]] as const) {
      if (v != null && !Number.isFinite(v)) { res.status(400).json({ error: `${k} deve ser numérico.` }); return; }
    }
    if (targetLow != null && targetHigh != null && targetLow > targetHigh) {
      res.status(400).json({ error: 'targetLow não pode ser maior que targetHigh.' }); return;
    }
    if (!(await requireGoalAccess(req, res, patientId))) return;

    const now = new Date();
    const created = await prisma.$transaction(async (tx) => {
      // Vigente p/ o mesmo (patient, analyte) — de QUALQUER médico (a meta é do paciente):
      // a nova supersede a antiga, que expira AGORA (histórico preservado).
      const current = await tx.clinicalGoal.findFirst({
        where: { patientId, analyte, OR: [{ validTo: null }, { validTo: { gt: now } }] },
        orderBy: { validFrom: 'desc' },
      });
      if (current) {
        await tx.clinicalGoal.update({ where: { id: current.id }, data: { validTo: now } });
      }
      return tx.clinicalGoal.create({
        data: {
          patientId, analyte, unit, targetLow, targetHigh,
          setByDoctorId: req.doctorId,
          justification, source,
          validFrom: now,
          supersedesId: current?.id ?? null,
        },
        include: goalInclude,
      });
    });
    await audit('CLINICAL_GOAL_CREATED', req, { // await: assertado em teste (flake CI família void-audit)
      actorType: 'DOCTOR', actorId: req.doctorId,
      targetType: 'PATIENT', targetId: patientId,
      after: { goalId: created.id, analyte, targetLow, targetHigh, unit, justification, source, superseded: created.supersedesId ?? null },
    });
    res.status(201).json({ goal: { ...created, vigente: true, setBy: doctorWithCrm(created.setByDoctor.name, created.setByDoctor.crm) } });
  } catch (e) { next(e); }
});

// EXPIRA meta (só seta validTo — nunca DELETE físico). Idempotente p/ meta já expirada.
router.post('/:doctorId/clinical-goals/:id/expire', requireDoctor, async (req: any, res, next) => {
  try {
    const goal = await prisma.clinicalGoal.findUnique({ where: { id: String(req.params.id) }, include: goalInclude });
    if (!goal) { res.status(404).json({ error: 'Meta não encontrada.' }); return; }
    if (!(await requireGoalAccess(req, res, goal.patientId))) return;
    if (!isVigente(goal)) { res.json({ goal: { ...goal, vigente: false, setBy: doctorWithCrm(goal.setByDoctor.name, goal.setByDoctor.crm) } }); return; }
    const now = new Date();
    const updated = await prisma.clinicalGoal.update({
      where: { id: goal.id },
      data: { validTo: now },
      include: goalInclude,
    });
    // await (não void): teste lê o auditLog logo após a resposta — 3º flake da família
    // fire-and-forget no CI (DOCTOR_REVIEW, RESET_MFA, e este). audit() engole erro interno.
    await audit('CLINICAL_GOAL_EXPIRED', req, {
      actorType: 'DOCTOR', actorId: req.doctorId,
      targetType: 'CLINICAL_GOAL', targetId: goal.id,
      before: { validTo: goal.validTo }, after: { validTo: now },
    });
    res.json({ goal: { ...updated, vigente: false, setBy: doctorWithCrm(updated.setByDoctor.name, updated.setByDoctor.crm) } });
  } catch (e) { next(e); }
});

// SUGESTÕES de meta (E2.6) — lista ESTÁTICA baseada no knowledge. A IA nunca cria a meta
// sozinha: `requiresReview: true` sempre; o card de configuração fica no portal (E5).
// Regra atual: paciente com TESTOSTERONA_TOTAL medida + substância/hormônio declarado
// (Medication com prefixo "Hormônio" — convenção E1.4) → alvo terapêutico de sociedade
// médica p/ TRT prescrito, com citação. Novas regras entram aqui (E3 consome knowledge/).
const GOAL_SUGGESTION_RULES: { analyte: string; targetLow: number; targetHigh: number; unit: string; source: string; reason: string; needsHormoneDeclared?: boolean }[] = [
  {
    analyte: 'TESTOSTERONA_TOTAL', targetLow: 450, targetHigh: 600, unit: 'ng/dL',
    source: 'Diretrizes TRT (uso prescrito) — meta terapêutica de sociedade médica; revisar caso a caso',
    reason: 'Paciente com testosterona total medida e hormônio declarado',
    needsHormoneDeclared: true,
  },
];

router.get('/:doctorId/clinical-goal-suggestions', requireDoctor, async (req: any, res, next) => {
  try {
    const patientId = String(req.query.patientId ?? '');
    if (!patientId) { res.status(400).json({ error: 'patientId obrigatório.' }); return; }
    if (!(await requireGoalAccess(req, res, patientId))) return;

    // Analitos já medidos do paciente (EXTRACTED) — sugestão só p/ o que existe na prática.
    const measured = new Set(
      (await prisma.examItem.findMany({
        where: { exam: { patientId, status: 'EXTRACTED' } },
        select: { nameCanonical: true }, distinct: ['nameCanonical'],
      })).map((i) => i.nameCanonical),
    );
    // Substância declarada (E1.4): Medication do paciente com name prefixado "Hormônio".
    const hormoneDeclared = await prisma.medication.count({
      where: { patientId, active: true, name: { startsWith: 'Hormônio' } },
    });

    const suggestions = GOAL_SUGGESTION_RULES
      .filter((r) => measured.has(r.analyte) && (!r.needsHormoneDeclared || hormoneDeclared > 0))
      .map((r) => ({ analyte: r.analyte, unit: r.unit, targetLow: r.targetLow, targetHigh: r.targetHigh, source: r.source, reason: r.reason, requiresReview: true as const }));
    res.json({ suggestions });
  } catch (e) { next(e); }
});

// === CONTEXTO ESPORTIVO (E5.2) — leitura pelo portal médico ===
// Exige share ATIVO com scope 'sports' (escopo OPCIONAL, pago — E5.1). Sem o escopo: 403
// e NADA esportivo vaza (gate único espelhado nas abas do portal). Tudo aqui é DECLARADO
// pelo paciente — o front rotula "DECLARADO PELO PACIENTE — não verificado" (nunca dado
// verificado de prontuário). Modo esportivo desligado pelo paciente (SportsProfile.active
// =false) → contexto não é servido (coerência client↔server do E1.5).
router.get('/:doctorId/sports-context', requireDoctor, async (req: any, res, next) => {
  try {
    const patientId = String(req.query.patientId ?? '');
    if (!patientId) { res.status(400).json({ error: 'patientId obrigatório.' }); return; }
    if (String(req.params.doctorId ?? '') !== String(req.doctorId)) { res.status(403).json({ error: 'Token não corresponde a este médico.' }); return; }
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share?.scopes.includes('sports')) { res.status(403).json({ error: 'Sem permissão para o contexto esportivo deste paciente.' }); return; }

    const profile = await prisma.sportsProfile.findUnique({ where: { patientId } });
    if (profile && !profile.active) {
      // paciente desligou o modo: a aba avisa; nada de contexto é servido
      res.json({ profile: null, disabledByPatient: true, medications: [] });
      return;
    }
    // Substâncias declaradas (E1.4): Medication ativa com prefixo de classe esportiva.
    // Nome + posologia VÊM do cadastro declarado — dose aparece SEMPRE rotulada como
    // "declarado pelo paciente" (o front não apresenta como prescrição).
    const medications = await prisma.medication.findMany({
      where: {
        patientId, active: true,
        OR: [{ name: { startsWith: 'Hormônio' } }, { name: { startsWith: 'Suplemento' } }],
      },
      select: { id: true, name: true, dosage: true, frequency: true, notes: true },
      orderBy: { name: 'asc' },
      take: 50,
    });
    void auditLog(req, 'doctor_viewed_sports_context', patientId);
    res.json({ profile, disabledByPatient: false, medications });
  } catch (e) { next(e); }
});

// === REVISÃO DE ACHADOS (E5.3) — estado particular do médico por achado/exame/meta ===
// Triagem do médico no portal: marca o que já revisou, o que está acompanhando e o que
// resolveu. NUNCA DELETE físico — transição é UPDATE de status (histórico preservado);
// auditoria registra cada upsert. Upsert determinístico por (doctorId, kind, examItemId)
// via findFirst (NULL do examItemId não colide no unique do PG — a rota resolve).
const REVIEW_STATUSES = ['REVISADO', 'EM_ACOMPANHAMENTO', 'RESOLVIDO'] as const;
const REVIEW_KINDS = ['exam', 'item', 'goal'] as const;

/** Gate de review: token = médico da URL + share ativo com o scope do kind. */
const requireReviewAccess = async (req: any, res: any, patientId: string, kind: string): Promise<boolean> => {
  if (String(req.params.doctorId ?? '') !== String(req.doctorId)) {
    res.status(403).json({ error: 'Token não corresponde a este médico.' });
    return false;
  }
  const needed = kind === 'goal' ? 'sports' : 'exams';
  const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
  if (!share?.scopes.includes(needed)) {
    res.status(403).json({ error: 'Sem permissão para revisar achados deste paciente.' });
    return false;
  }
  return true;
};

// UPSERT de review (cria ou muda status/nota; nunca apaga).
router.post('/:doctorId/reviews', requireDoctor, async (req: any, res, next) => {
  try {
    const patientId = String(req.body?.patientId ?? '');
    const kind = String(req.body?.kind ?? '');
    const status = String(req.body?.status ?? '');
    const examItemId = req.body?.examItemId != null && req.body.examItemId !== '' ? String(req.body.examItemId) : null;
    let examId = req.body?.examId != null && req.body.examId !== '' ? String(req.body.examId) : null;
    const note = req.body?.note != null ? String(req.body.note).trim().slice(0, 1000) || null : null;

    if (!patientId) { res.status(400).json({ error: 'patientId obrigatório.' }); return; }
    if (!REVIEW_KINDS.includes(kind as any)) { res.status(400).json({ error: `kind inválido (use ${REVIEW_KINDS.join('|')}).` }); return; }
    if (!REVIEW_STATUSES.includes(status as any)) { res.status(400).json({ error: `status inválido (use ${REVIEW_STATUSES.join('|')}).` }); return; }
    if (!(await requireReviewAccess(req, res, patientId, kind))) return;

    // Posse do alvo: item/exame precisa pertencer ao paciente (e ao recorte examIds do share).
    if (kind === 'item') {
      if (!examItemId) { res.status(400).json({ error: 'examItemId obrigatório para kind=item.' }); return; }
      const item = await prisma.examItem.findFirst({
        where: { id: examItemId, exam: { patientId, status: 'EXTRACTED' } },
        select: { examId: true, exam: { select: { id: true } } },
      });
      if (!item) { res.status(404).json({ error: 'Achado não encontrado para este paciente.' }); return; }
      const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
      if (share?.examIds?.length && !share.examIds.includes(item.exam.id)) {
        res.status(403).json({ error: 'Exame fora do recorte compartilhado.' }); return;
      }
      examId = item.exam.id;
    } else if (kind === 'exam') {
      if (!examId) { res.status(400).json({ error: 'examId obrigatório para kind=exam.' }); return; }
      const exam = await prisma.exam.findFirst({ where: { id: examId, patientId, status: 'EXTRACTED' }, select: { id: true } });
      if (!exam) { res.status(404).json({ error: 'Exame não encontrado para este paciente.' }); return; }
      const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
      if (share?.examIds?.length && !share.examIds.includes(examId)) {
        res.status(403).json({ error: 'Exame fora do recorte compartilhado.' }); return;
      }
    }

    const existing = await prisma.doctorReview.findFirst({
      where: { doctorId: req.doctorId, patientId, kind, examItemId },
    });
    const review = existing
      ? await prisma.doctorReview.update({ where: { id: existing.id }, data: { status, note, examId } })
      : await prisma.doctorReview.create({ data: { doctorId: req.doctorId, patientId, kind, examItemId, examId, status, note } });
    // await (não void): o contrato E5.3 é "audita" — o teste lê o auditLog logo após
    // a resposta; fire-and-forget perdia a corrida no runner lento do CI (flake: 2→1 logs).
    await audit('DOCTOR_REVIEW_UPSERTED', req, {
      actorType: 'DOCTOR', actorId: req.doctorId,
      targetType: 'PATIENT', targetId: patientId,
      before: existing ? { status: existing.status, note: existing.note ?? null } : null,
      after: { reviewId: review.id, kind, examItemId, status, note },
    });
    res.status(existing ? 200 : 201).json({ review });
  } catch (e) { next(e); }
});

// LISTA de reviews do médico p/ o paciente (join do médico p/ exibição).
router.get('/:doctorId/reviews', requireDoctor, async (req: any, res, next) => {
  try {
    const patientId = String(req.query.patientId ?? '');
    if (!patientId) { res.status(400).json({ error: 'patientId obrigatório.' }); return; }
    if (String(req.params.doctorId ?? '') !== String(req.doctorId)) {
      res.status(403).json({ error: 'Token não corresponde a este médico.' }); return;
    }
    const share = await prisma.doctorShare.findFirst({ where: { doctorId: req.doctorId, patientId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
    if (!share) { res.status(403).json({ error: 'Sem permissão para este paciente.' }); return; }
    const reviews = await prisma.doctorReview.findMany({
      where: { doctorId: req.doctorId, patientId },
      include: { doctor: { select: { name: true, crm: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 500,
    });
    res.json({ reviews });
  } catch (e) { next(e); }
});

// ═════════════════════════════════════════════════════════════════════════════════
// ONDA 3 — §18.1 FINANCEIRO DO MÉDICO (24/10/26). Só LEITURA do ledger da onda 2
// (src/finance/*) + snapshot congelada por consulta; nenhum cálculo novo aqui além
// de derivar saldos/estados por consulta. Período = data da CONSULTA (dueDate).
// Sem jargão financeiro interno nas respostas (UI traduz; §18.11).
// ═════════════════════════════════════════════════════════════════════════════════

type FinanceStatus = 'previsto' | 'em_validacao' | 'liberado' | 'em_processamento' | 'repassado' | 'estornado';

const PIX_KEY_TYPES = ['cpf', 'cnpj', 'email', 'phone', 'random'] as const;
type PixKeyType = (typeof PIX_KEY_TYPES)[number];

/** Chave PIX SEMPRE mascarada em toda resposta (§18.5) — nunca a chave completa. */
export function maskPixKey(key: string, type: string | null | undefined): string {
  const k = String(key ?? '').trim();
  if (!k) return '';
  if (type === 'email' && k.includes('@')) {
    const domain = k.split('@')[1] || '';
    const tld = domain.slice(domain.lastIndexOf('.'));
    return '****@***' + tld;
  }
  if (/^\d+$/.test(k)) return '****' + k.slice(-4); // cpf/cnpj/telefone → últimos 4
  if (k.includes('-')) return k.slice(0, 4) + '••••' + k.slice(-4); // chave aleatória
  return '****';
}

/** from/to opcionais (YYYY-MM-DD); default = últimos 30 dias, `to` inclusivo (fim do dia). */
function financeRange(q: Record<string, unknown>): { from: Date; to: Date } {
  const now = new Date();
  const parse = (v: unknown): Date | null => {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return null;
    const d = new Date(v.trim() + 'T12:00:00');
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const from = parse(q.from) ?? new Date(now.getTime() - 30 * 86_400_000);
  const to = new Date(parse(q.to) ?? now);
  to.setHours(23, 59, 59, 999);
  return { from, to };
}

interface FinanceRow {
  reminderId: string;
  title: string;
  data: Date; // data da CONSULTA (dueDate) — base do período
  valorContratadoCents: number;
  descontosCents: number; // =0 por ora (sem descontos configuráveis na onda 3)
  baseCents: number;
  platformBps: number;
  taxaPlataformaCents: number;
  honorariosCents: number;
  statusFinanceiro: FinanceStatus;
  situacao: string; // texto curto da situação (sem jargão)
  liberadoEm: Date | null;
  payoutId: string | null;
  repassadoEm: Date | null;
}

const STATUS_SITUACAO: Record<FinanceStatus, string> = {
  previsto: 'Pago — aguardando a consulta ser realizada',
  em_validacao: 'Atendimento concluído — em período de validação',
  liberado: 'Disponível para repasse',
  em_processamento: 'Repasse em processamento',
  repassado: 'Repassado',
  estornado: 'Devolvido (ou reservado para devolução) ao paciente',
};

/** Linhas financeiras por consulta do médico (dueDate no período, pagas). */
async function doctorFinanceRows(doctorId: string, from: Date, to: Date): Promise<FinanceRow[]> {
  const reminders = await prisma.reminder.findMany({
    where: {
      type: 'teleconsulta', createdByDoctorId: doctorId, consultPriceCents: { gt: 0 },
      paidAt: { not: null }, dueDate: { gte: from, lte: to },
    },
    select: { id: true, title: true, dueDate: true, paidAt: true, teleStatus: true, consultPriceCents: true, commissionSnapshot: true, releaseEligibleAt: true },
    orderBy: { dueDate: 'desc' },
    take: 500,
  });
  if (!reminders.length) return [];
  const ids = reminders.map((r) => r.id);
  const [entries, payouts] = await Promise.all([
    prisma.ledgerEntry.findMany({
      where: { reminderId: { in: ids } },
      select: { reminderId: true, txnId: true, account: true, debitCents: true, creditCents: true },
    }).catch(() => [] as { reminderId: string | null; txnId: string; account: string; debitCents: number; creditCents: number }[]),
    prisma.payout.findMany({ where: { reminderId: { in: ids } }, select: { id: true, reminderId: true, status: true, requestedAt: true, completedAt: true } }).catch(() => [] as { id: string; reminderId: string; status: string; requestedAt: Date; completedAt: Date | null }[]),
  ]);
  const byRem = new Map<string, { reminderId: string | null; txnId: string; account: string; debitCents: number; creditCents: number }[]>();
  for (const e of entries) {
    const list = byRem.get(e.reminderId ?? '') ?? [];
    list.push(e);
    byRem.set(e.reminderId ?? '', list);
  }
  const payoutByRem = new Map(payouts.map((p) => [p.reminderId, p]));
  const now = Date.now();
  const rows: FinanceRow[] = [];
  for (const r of reminders) {
    const total = r.consultPriceCents ?? 0;
    const snap = coerceSnapshot(r.commissionSnapshot ?? (await resolveCommissionRule(doctorId)));
    const split = computeCompletionSplit(total, snap);
    const led = byRem.get(r.id) ?? [];
    const hasRefund = led.some((e) => e.account === 'refund');
    const hasReserve = led.some((e) => e.account === 'reserve');
    const completion = led.find((e) => e.account === 'doctor_payable' && e.txnId.startsWith('completion_'));
    const honorariosReais = completion ? completion.creditCents : null;
    const payout = payoutByRem.get(r.id);
    let status: FinanceStatus;
    let liberadoEm: Date | null = null;
    let repassadoEm: Date | null = null;
    if (hasRefund || hasReserve) {
      status = 'estornado';
    } else if (r.teleStatus === 'completed') {
      const rel = r.releaseEligibleAt ?? (r.paidAt ? new Date(r.paidAt.getTime() + snap.releaseDelayDays * 86_400_000) : null);
      if (payout?.status === 'completed') { status = 'repassado'; repassadoEm = payout.completedAt; }
      else if (payout && ['requested', 'processing', 'unknown'].includes(payout.status)) { status = 'em_processamento'; }
      else { status = rel && rel.getTime() <= now ? 'liberado' : 'em_validacao'; liberadoEm = rel; }
    } else {
      status = 'previsto';
    }
    rows.push({
      reminderId: r.id,
      title: r.title || 'Consulta',
      data: r.dueDate,
      valorContratadoCents: total,
      descontosCents: 0,
      baseCents: total,
      platformBps: snap.platformBps,
      taxaPlataformaCents: split.platformGrossCents,
      honorariosCents: status === 'estornado' ? 0 : (honorariosReais ?? split.doctorCents),
      statusFinanceiro: status,
      situacao: STATUS_SITUACAO[status],
      liberadoEm,
      payoutId: payout?.id ?? null,
      repassadoEm,
    });
  }
  return rows;
}

// Resumo por período — as 4 perguntas do médico (§18.11.3): a receber, a caminho,
// já recebido e quando vem o próximo. Todos os valores = HONORÁRIOS do médico
// (nunca o total pago pelo paciente).
router.get('/finance/summary', requireDoctor, async (req: any, res, next) => {
  try {
    const { from, to } = financeRange(req.query);
    const rows = await doctorFinanceRows(req.doctorId, from, to);
    const sum = (st: FinanceStatus) => rows.filter((r) => r.statusFinanceiro === st).reduce((a, r) => a + r.honorariosCents, 0);
    const previstosCents = sum('previsto');
    const emValidacaoCents = sum('em_validacao');
    const liberadosCents = sum('liberado');
    const emProcessamentoCents = sum('em_processamento');
    const repassadosCents = sum('repassado');

    // Próximo repasse (estimativa): piso minPayoutCents da regra VIGENTE do médico.
    // Liberado ≥ piso → pronto agora; senão a 1ª data de liberação que cruza o piso.
    const rule = await resolveCommissionRule(req.doctorId);
    let proximoRepasse: { quando: string; valorEstimadoCents: number } | null = null;
    if (liberadosCents >= rule.minPayoutCents && liberadosCents > 0) {
      proximoRepasse = { quando: new Date().toISOString(), valorEstimadoCents: liberadosCents };
    } else {
      let acc = liberadosCents;
      const pendentes = rows
        .filter((r) => r.statusFinanceiro === 'em_validacao' && r.liberadoEm)
        .sort((a, b) => (a.liberadoEm as Date).getTime() - (b.liberadoEm as Date).getTime());
      for (const p of pendentes) {
        acc += p.honorariosCents;
        if (acc >= rule.minPayoutCents) { proximoRepasse = { quando: (p.liberadoEm as Date).toISOString(), valorEstimadoCents: acc }; break; }
      }
    }

    res.json({
      periodo: { from: from.toISOString(), to: to.toISOString() },
      periodoBase: 'data_da_consulta',
      previstosCents, emValidacaoCents, liberadosCents, emProcessamentoCents, repassadosCents,
      estornadosCents: rows.filter((r) => r.statusFinanceiro === 'estornado').reduce((a, r) => a + r.valorContratadoCents, 0),
      proximoRepasse,
    });
  } catch (e) { next(e); }
});

// Extrato por consulta (§18.1): contratado/descontos/base/% plataforma/honorários/
// situação + dados do repasse. `?format=csv` = export SEM dado clínico (título da
// consulta ok; nunca notas/exames).
router.get('/finance/statement', requireDoctor, async (req: any, res, next) => {
  try {
    const { from, to } = financeRange(req.query);
    const status = typeof req.query.status === 'string' && req.query.status ? String(req.query.status) : null;
    let rows = await doctorFinanceRows(req.doctorId, from, to);
    if (status) rows = rows.filter((r) => r.statusFinanceiro === status);

    if (req.query.format === 'csv') {
      const brl = (c: number) => 'R$ ' + (c / 100).toFixed(2).replace('.', ',');
      const dt = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('/');
      const esc = (v: string) => v.replace(/;/g, ',').replace(/\r?\n/g, ' ');
      const header = 'Data da consulta;Consulta;Situação;Valor contratado;Descontos;Base;Plataforma (%);Taxa da plataforma;Honorários;Repasse em';
      const lines = rows.map((r) => [
        dt(r.data), esc(r.title), STATUS_SITUACAO[r.statusFinanceiro], brl(r.valorContratadoCents), brl(r.descontosCents),
        brl(r.baseCents), (r.platformBps / 100).toFixed(0) + '%', brl(r.taxaPlataformaCents), brl(r.honorariosCents),
        r.repassadoEm ? dt(r.repassadoEm) : '',
      ].join(';'));
      const csv = '﻿' + [header].concat(lines).join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="extrato-financeiro.csv"');
      res.send(csv);
      return;
    }

    res.json({
      periodo: { from: from.toISOString(), to: to.toISOString() },
      periodoBase: 'data_da_consulta',
      rows: rows.map((r) => ({ ...r, data: r.data.toISOString(), liberadoEm: r.liberadoEm ? r.liberadoEm.toISOString() : null, repassadoEm: r.repassadoEm ? r.repassadoEm.toISOString() : null })),
    });
  } catch (e) { next(e); }
});

// Dados de recebimento (§18.1/§18.5): chave PIX MASCARADA + histórico de trocas
// (auditLog). Troca = auth reforçada (senha atual) + audit — nunca retroativo.
router.get('/finance/payout-details', requireDoctor, async (req: any, res, next) => {
  try {
    const doc = await prisma.doctor.findUnique({
      where: { id: req.doctorId },
      select: { payoutPixKeyEnc: true, payoutPixKeyIv: true, payoutPixKeyType: true },
    });
    const key = doc && doc.payoutPixKeyEnc ? decryptPII(doc.payoutPixKeyEnc, doc.payoutPixKeyIv) : null;
    const changes = await prisma.auditLog.findMany({
      where: { action: 'TELECONSULTA_PAYOUT_DETAILS_CHANGED', targetId: req.doctorId },
      orderBy: { createdAt: 'desc' }, take: 20,
      select: { createdAt: true, after: true },
    }).catch(() => [] as { createdAt: Date; after: unknown }[]);
    res.json({
      hasPixKey: !!key,
      pixKeyMasked: key ? maskPixKey(key, doc ? doc.payoutPixKeyType : null) : null,
      pixKeyType: doc ? doc.payoutPixKeyType : null,
      changes: changes.map((c) => ({ when: c.createdAt.toISOString(), after: (c.after as any) ? (c.after as any).pixKeyMasked : null })),
    });
  } catch (e) { next(e); }
});

// Troca da chave PIX — auth reforçada (§18.5): exige a senha ATUAL; grava audit
// TELECONSULTA_PAYOUT_DETAILS_CHANGED (before/after mascarados); resposta mascarada.
router.put('/finance/payout-details', requireDoctor, async (req: any, res, next) => {
  try {
    const body = req.body ?? {};
    const currentPassword = body.currentPassword;
    const key = String(body.pixKey ?? '').trim();
    const type = String(body.pixKeyType ?? '').trim() as PixKeyType;
    if (!currentPassword || typeof currentPassword !== 'string') { res.status(400).json({ error: 'Informe sua senha atual para confirmar a troca.' }); return; }
    if (!PIX_KEY_TYPES.includes(type)) { res.status(400).json({ error: 'Tipo de chave PIX inválido.' }); return; }
    if (key.length < 5) { res.status(400).json({ error: 'Chave PIX inválida.' }); return; }
    if (type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key)) { res.status(400).json({ error: 'E-mail inválido para chave PIX.' }); return; }
    if ((type === 'cpf' || type === 'phone') && !/^\d{10,11}$/.test(key.replace(/\D/g, ''))) { res.status(400).json({ error: 'Chave PIX inválida para o tipo escolhido.' }); return; }
    if (type === 'cnpj' && !/^\d{14}$/.test(key.replace(/\D/g, ''))) { res.status(400).json({ error: 'CNPJ deve ter 14 dígitos.' }); return; }

    const doc = await prisma.doctor.findUnique({ where: { id: req.doctorId }, select: { passwordHash: true, payoutPixKeyEnc: true, payoutPixKeyIv: true, payoutPixKeyType: true } });
    if (!doc || !(await comparePassword(currentPassword, doc.passwordHash))) {
      res.status(403).json({ error: 'Senha atual incorreta.' }); return;
    }
    const enc = encryptPII(type === 'email' ? key.toLowerCase() : key);
    if (!enc) { res.status(500).json({ error: 'Falha ao proteger a chave PIX.' }); return; }
    const prevKey = doc.payoutPixKeyEnc ? decryptPII(doc.payoutPixKeyEnc, doc.payoutPixKeyIv) : null;
    await prisma.doctor.update({ where: { id: req.doctorId }, data: { payoutPixKeyEnc: enc.enc, payoutPixKeyIv: enc.iv, payoutPixKeyType: type } });
    await audit('TELECONSULTA_PAYOUT_DETAILS_CHANGED', req, {
      actorType: 'DOCTOR', actorId: req.doctorId, targetType: 'DOCTOR', targetId: req.doctorId,
      before: prevKey ? { pixKeyMasked: maskPixKey(prevKey, doc.payoutPixKeyType), pixKeyType: doc.payoutPixKeyType } : null,
      after: { pixKeyMasked: maskPixKey(key, type), pixKeyType: type },
    });
    res.json({ hasPixKey: true, pixKeyMasked: maskPixKey(key, type), pixKeyType: type });
  } catch (e) { next(e); }
});

// ── MÉDICO ONLINE (dono 05/11): heartbeat + notificação ─────────────────────────
// POST /api/doctor/presence — atualiza lastOnlineAt. Na TRANSIÇÃO offline→online
// (era >5min desde o último heartbeat), notifica pacientes com share ativo:
// Android = push (FCM), web/iOS = e-mail. Cooldown de 8h por médico→paciente.
// Só em horário comercial (8h–20h BRT). Médico pode desativar (opt-out).
router.post('/presence', requireDoctor, async (req: any, res, next) => {
  try {
    const now = new Date();
    const doc = await prisma.doctor.findUnique({ where: { id: req.doctorId }, select: { lastOnlineAt: true, name: true, notifyOnline: true } });
    if (!doc) { res.status(404).json({ error: 'Médico não encontrado.' }); return; }

    const wasOffline = !doc.lastOnlineAt || (now.getTime() - doc.lastOnlineAt.getTime()) > 5 * 60_000;
    await prisma.doctor.update({ where: { id: req.doctorId }, data: { lastOnlineAt: now } });

    // TRANSIÇÃO: acabou de ficar online → notifica (se opt-in e horário comercial)
    if (wasOffline && doc.notifyOnline !== false) {
      const hourBRT = Number(now.toISOString().slice(11, 13)) - 3; // UTC-3
      if (hourBRT >= 8 && hourBRT < 20) {
        // Pacientes com share ativo (máx 20 por vez — não spamma carteira gigante)
        const shares = await prisma.doctorShare.findMany({
          where: { doctorId: req.doctorId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          select: { patient: { select: { id: true, fullName: true, owner: { select: { id: true } } } } },
          take: 20,
        });

        const firstName = doc.name.replace(/^Dr[aº.]*\s+/i, '').split(' ')[0] || doc.name;

        for (const s of shares) {
          if (!s.patient?.owner?.id) continue;
          try {
            // Cooldown: auditLog com action='DOCTOR_ONLINE_NOTIFIED' nas últimas 8h
            const recent = await prisma.auditLog.findFirst({
              where: {
                action: 'DOCTOR_ONLINE_NOTIFIED',
                actorType: 'USER', actorId: s.patient.owner.id,
                targetId: req.doctorId,
                createdAt: { gte: new Date(now.getTime() - 8 * 3600_000) },
              },
              select: { id: true },
            });
            if (recent) continue; // já notificado nas últimas 8h

            // Push (FCM) — se o paciente tem device tokens
            const tokens = await prisma.deviceToken.findMany({
              where: { userId: s.patient.owner.id },
              select: { token: true },
              take: 2,
            });
            if (tokens.length > 0) {
              // push fica num try separado — falha de push não derruba o heartbeat
              void (async () => {
                try {
                  const { getMessaging } = await import('firebase-admin/messaging');
                  await getMessaging().sendEachForMulticast({
                    tokens: tokens.map((t) => t.token),
                    notification: {
                      title: `🩺 Dr(a). ${firstName} está online`,
                      body: 'Aquele exame que você queria conversar pode ser discutido agora — que tal marcar?',
                    },
                    android: { priority: 'high' },
                  });
                } catch { /* push best-effort */ }
              })();
            } else {
              // E-mail (web/iOS sem push)
              void (async () => {
                try {
                  const { sendEmail } = await import('../utils/mailer');
                  const owner = await prisma.user.findUnique({ where: { id: s.patient.owner.id }, select: { email: true } });
                  if (owner?.email) {
                    await sendEmail({
                      to: owner.email,
                      subject: `Sua médica está com a agenda aberta — agora`,
                      html: `<p>Olá, ${s.patient.fullName?.split(' ')[0] || ''}.</p><p>O(a) Dr(a). ${doc.name} acabou de entrar no portal. Se aquela dúvida ainda tá aí, este é um bom momento.</p>`,
                    });
                  }
                } catch { /* email best-effort */ }
              })();
            }

            // Registra cooldown
            await prisma.auditLog.create({
              data: {
                action: 'DOCTOR_ONLINE_NOTIFIED',
                actorType: 'USER', actorId: s.patient.owner.id,
                targetId: req.doctorId,
                after: { notifiedAt: now.toISOString() },
              },
            }).catch(() => {}); // best-effort
          } catch { /* notificação individual nunca derruba o heartbeat */ }
        }
      }
    }

    res.json({ online: true, notified: wasOffline });
  } catch (e) { next(e); }
});

// Opt-out de notificação "estou online"
router.put('/presence/opt', requireDoctor, async (req: any, res, next) => {
  try {
    await prisma.doctor.update({ where: { id: req.doctorId }, data: { notifyOnline: req.body?.notify === true } });
    res.json({ notifyOnline: req.body?.notify === true });
  } catch (e) { next(e); }
});

// ── MOTOR DE SLOTS (item 7, peça 3/4): GRADE do paciente ────────────────────────
// GET /api/doctor/availability/:doctorId/slots?date=YYYY-MM-DD — horários do dia:
// janelas semanais ativas − teleconsultas já marcadas. requireAuth de USUÁRIO
// (paciente consulta a grade; não exige login de médico). Hoje: corta passado+30min.
// Timezone: Brasil (UTC-3) — o produto é 100% BR; weekday via meio-dia (à prova de DST).
router.get('/availability/:doctorId/slots', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const dateStr = String(req.query?.date ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) { res.status(400).json({ error: 'date=YYYY-MM-DD obrigatório.' }); return; }
    const doctorId = String(req.params.doctorId);
    const doc = await prisma.doctor.findUnique({ where: { id: doctorId }, select: { id: true } });
    if (!doc) { res.status(404).json({ error: 'Médico não encontrado.' }); return; }

    // Weekday local à prova de DST (meio-dia); janela do dia em UTC-3 fixo.
    const weekday = new Date(`${dateStr}T12:00:00-03:00`).getUTCDay();
    const windows = await prisma.doctorAvailability.findMany({
      where: { doctorId, active: true, weekday },
      orderBy: { startMinutes: 'asc' },
    });
    if (windows.length === 0) { res.json({ date: dateStr, hasAvailability: false, slots: [] }); return; }

    // Dia em minutos UTC-3 (para comparar com now): hoje corta slots já passados +30min.
    const dayStartUtc = Date.parse(`${dateStr}T00:00:00-03:00`);
    const nowMs = Date.now();

    // Ocupados: teleconsultas do médico nesse dia (dueDate no intervalo do dia).
    const busy = await prisma.reminder.findMany({
      where: {
        type: 'teleconsulta',
        createdByDoctorId: doctorId,
        dueDate: { gte: new Date(dayStartUtc), lt: new Date(dayStartUtc + 86400_000) },
      },
      select: { dueDate: true },
    });
    const busyMinutes = new Set(busy.map((r) => Math.round((r.dueDate.getTime() - dayStartUtc) / 60000)));

    const slots: { time: string; minutes: number; available: boolean }[] = [];
    for (const w of windows) {
      for (let m = w.startMinutes; m + w.slotMinutes <= w.endMinutes; m += w.slotMinutes) {
        const isToday = nowMs >= dayStartUtc && nowMs < dayStartUtc + 86400_000;
        const passed = isToday && (dayStartUtc + m * 60000) < nowMs + 30 * 60000;
        slots.push({
          time: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`,
          minutes: m,
          available: !passed && !busyMinutes.has(m),
        });
      }
    }
    res.json({ date: dateStr, hasAvailability: true, slots });
  } catch (e) { next(e); }
});

// ── MOTOR DE SLOTS (item 7, peça 2/4): disponibilidade semanal do médico ─────────
// GET: janelas ativas do médico logado. PUT: substituição ATÔMICA do conjunto
// (transação delete+create) — o médico edita a semana inteira num save, como a
// maquete (não há edição linha-a-linha: a grade é derivada, não editada).
// Validação server-side: weekday 0-6, 0 ≤ start < end ≤ 1440, slot 5-120min,
// end-start ≥ slot (cabe pelo menos 1 horário), máx. 21 janelas (3/dia).
router.get('/availability', requireDoctor, async (req: any, res, next) => {
  try {
    const items = await prisma.doctorAvailability.findMany({
      where: { doctorId: req.doctorId, active: true },
      orderBy: [{ weekday: 'asc' }, { startMinutes: 'asc' }],
      select: { id: true, weekday: true, startMinutes: true, endMinutes: true, slotMinutes: true },
    });
    res.json({ items });
  } catch (e) { next(e); }
});

router.put('/availability', requireDoctor, async (req: any, res, next) => {
  try {
    const raw = Array.isArray(req.body?.items) ? req.body.items : null;
    if (!raw) { res.status(400).json({ error: 'Corpo inválido: { items: [...] }' }); return; }
    if (raw.length > 21) { res.status(400).json({ error: 'Máximo de 21 janelas por semana.' }); return; }
    for (const w of raw) {
      const wd = Number(w?.weekday), s = Number(w?.startMinutes), e = Number(w?.endMinutes), sm = Number(w?.slotMinutes ?? 30);
      if (!Number.isInteger(wd) || wd < 0 || wd > 6) { res.status(400).json({ error: 'Dia da semana inválido (0-6).' }); return; }
      if (!Number.isInteger(s) || !Number.isInteger(e) || s < 0 || e > 1440 || s >= e) { res.status(400).json({ error: 'Janela inválida (minutos 00:00–24:00, início < fim).' }); return; }
      if (!Number.isInteger(sm) || sm < 5 || sm > 120) { res.status(400).json({ error: 'Duração do horário deve ser 5–120 minutos.' }); return; }
      if (e - s < sm) { res.status(400).json({ error: 'Janela menor que a duração de um horário.' }); return; }
    }
    const items = await prisma.$transaction(async (tx) => {
      await tx.doctorAvailability.deleteMany({ where: { doctorId: req.doctorId } });
      if (raw.length === 0) return [];
      return tx.doctorAvailability.createMany({
        data: raw.map((w: any) => ({
          doctorId: req.doctorId,
          weekday: Number(w.weekday),
          startMinutes: Number(w.startMinutes),
          endMinutes: Number(w.endMinutes),
          slotMinutes: Number(w.slotMinutes ?? 30),
          active: true,
        })),
      }).then(() => tx.doctorAvailability.findMany({
        where: { doctorId: req.doctorId, active: true },
        orderBy: [{ weekday: 'asc' }, { startMinutes: 'asc' }],
        select: { id: true, weekday: true, startMinutes: true, endMinutes: true, slotMinutes: true },
      }));
    });
    res.json({ items });
  } catch (e) { next(e); }
});

export default router;
