import { Router } from 'express';
import { prisma } from '../prisma';
import {
  signToken, signResetToken, verifyToken, verifyResetToken, hashPassword, comparePassword,
} from '../auth/jwt';
import { issueOtp, verifyOtp, canIssueOtp } from '../auth/otp';
import { requireAuth, AuthedRequest, firstPatientId } from '../middleware/auth';
import { sendEmail } from '../utils/mailer';
import { savePatientPhoto } from '../utils/storage';

/** Bônus de indicação — referrer E indicado ganham este valor. Constante (sem config no banco),
 *  exposta em GET /api/public/config pra a UI (landing, card, link compartilhado) ficar coerente. */
export const REFERRAL_BONUS = 10;
import { otpEmail, resetEmail } from '../utils/emailTemplate';
import { getSettings } from '../utils/settings';
import { evaluateMfaOnLogin, verifyChallenge, getStatus as mfaStatus, startSetup as mfaStart, confirmSetup as mfaConfirm, disableMfa as mfaDisable } from '../utils/mfa';
import fs from 'fs';
import path from 'path';
import { config } from '../config';
import { deleteExamFile, patientSlug } from '../utils/storage';
import { validate, schemas, isStrongPassword, STRONG_PASSWORD_MSG } from '../middleware/validate';
import { isBlockedDomain } from '../utils/blockedDomains';
import { logCredit } from '../utils/credits';
import { audit } from '../utils/audit';
import { encryptedCpfData } from '../utils/cpf';
import { consumePatientInvite } from '../utils/patient-invite';
import { sendPushToUser } from '../utils/push';

const router = Router();

async function issueSession(userId: string) {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { tokenVersion: true } });
  const token = signToken({ userId, ver: u?.tokenVersion ?? 0 });
  const patientId = await firstPatientId(userId);
  return { token, patientId };
}

/** Marca o dispositivo como já tendo resgatado o bônus de boas-vindas.
 *  Retorna true se era a 1ª vez nesse aparelho (pode dar bônus), false se já resgatou.
 *  Race-safe: o deviceId é UNIQUE no banco — 2 cadastros simultâneos no mesmo aparelho
 *  só conseguem 1 bônus (o 2º create falha na constraint). Sem deviceId (web) → libera. */
/** Auditoria LGPD (01/10): qual documento o usuário aceitou. Bump na versão a
 *  cada mudança real dos termos → a trilha sabe qual texto valeu pra cada aceite. */
const TERMS_VERSION = 'v1-2026-10';
const TERMS_URL = 'https://janocaminho.com.br/minhasaude/#/termos';

async function claimDeviceBonus(deviceId?: string | null): Promise<boolean> {
  const d = String(deviceId ?? '').trim();
  if (!d) return true;
  try {
    await prisma.deviceClaim.create({ data: { deviceId: d } });
    return true;
  } catch { return false; } // unique violado → aparelho já resgatou
}

/** Avisa o admin (dev) de cada novo cadastro — cópia pra edmls2008@gmail.com (ou ADMIN_EMAIL). */
async function notifyNewUser(name: string, email: string) {
  const admin = process.env.ADMIN_EMAIL || 'edmls2008@gmail.com';
  try {
    await sendEmail({
      to: admin,
      subject: `Novo cadastro no Meus Exames: ${name}`,
      html: `<div style="font-family:Segoe UI,Arial,sans-serif;color:#15233b"><h3 style="color:#178f89">Novo usuário 🎉</h3><p><b>Nome:</b> ${name}</p><p><b>E-mail:</b> ${email}</p><p style="color:#888;font-size:12px;margin-top:16px">Notificação automática — toda conta criada chega aqui.</p></div>`,
    });
    // 28/09: envio agora deixa rastro (o dono reportou "não chega" — sem log não dava pra
    // distinguir falha de SMTP de entrega no spam; o sendEmail real não loga nada).
    console.log(`[notifyNewUser] aviso enviado p/ ${admin}: ${email}`);
  } catch (e: any) { console.error('[notifyNewUser] falhou:', e?.message); }
}

/** Baixa a foto do Google, comprime (optimizeAvatar) e salva no storage (S3/disco) igual a um
 *  upload manual. Best-effort: falhou → null (avatar fica vazio, usa a inicial). Evita salvar a
 *  URL bruta do googleusercontent (multi-MB) que deixava a foto pesada e quebrava o handler de foto. */
async function persistGoogleAvatar(patientId: string, url: string): Promise<string | null> {
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const buf = Buffer.from(await resp.arrayBuffer());
    return await savePatientPhoto(patientId, patientId, buf, 'image/jpeg');
  } catch (e: any) { console.error('[persistGoogleAvatar] falhou:', e?.message); return null; }
}

// LOGIN (react-admin envia {username, password})
router.post('/login', validate(schemas.login), async (req, res, next) => {
  try {
    const { username, email, password } = req.body ?? {};
    const mail = String(email ?? username ?? '').toLowerCase().trim();
    const user = await prisma.user.findUnique({ where: { email: mail } });
    // Dono 26/10 ("tudo genérico coloca detalhes"): TODO login-fail é auditado com
    // email tentado + MOTIVO legível + user-agent curto — o admin vê quem/por quê.
    const uaShort = String(req.headers['user-agent'] ?? '').slice(0, 90);
    const failAudit = (reason: string) =>
      void audit('LOGIN_FAILED', req, { actorType: 'USER', targetType: 'USER', after: { email: mail, reason, ua: uaShort } });
    // BLOQUEADO vem ANTES da checagem de senha: o usuário bloqueado vê a mensagem de
    // contato com o suporte MESMO se errar a senha (não recebe "credenciais inválidas",
    // que o faria tentar trocar senha em vão). A mensagem amigável é montada no front (i18n).
    if (user?.blocked) { failAudit('account_blocked'); res.status(403).json({ blocked: true }); return; }
    // Conta criada pelo Google NÃO tem senha ('google-oauth'). Antes a pessoa digitava
    // qualquer senha e via só "credenciais inválidas" (prod 01/12: paciente com 7 exames errou
    // 9x em 4 min). Agora a resposta diz pra usar o botão do Google.
    if (user && user.passwordHash === 'google-oauth') {
      failAudit('google_account');
      res.status(401).json({ error: 'invalid_credentials', googleAccount: true });
      return;
    }
    if (!user || !(await comparePassword(String(password ?? ''), user.passwordHash))) {
      failAudit(user ? 'invalid_password' : 'user_not_found');
      res.status(401).json({ error: 'invalid_credentials' });
      return;
    }
    if (!user.emailVerified) { failAudit('email_unverified'); res.status(403).json({ error: 'Verifique seu e-mail para ativar a conta.', needsVerification: true }); return; }
    // MFA: se ativado, cria desafio (senha OK mas precisa do código TOTP pra entrar)
    const mfa = await evaluateMfaOnLogin('USER', user.id, { userId: user.id }, user.email);
    if (mfa) { res.json(mfa); return; }
    const { token, patientId } = await issueSession(user.id);
    // FUNIL DO MÉDICO: se veio de um convite, ativa o share (paciente que já tinha conta).
    const inviteToken = String(req.body?.inviteToken ?? '').trim();
    if (inviteToken && patientId) await consumePatientInvite(inviteToken, user.id, patientId).catch(() => {});
    void audit('LOGIN_SUCCESS', req, { actorType: 'USER', actorId: user.id, targetType: 'USER', targetId: user.id, after: { email: user.email, role: user.role } });
    res.json({
      token,
      user: { id: user.id, email: user.email, name: user.name, role: user.role, planExpiresAt: user.planExpiresAt, credits: user.credits },
      patientId,
    });
  } catch (e) { next(e); }
});

// MFA — verifica o código do desafio (2ª etapa do login; pública — tem o challengeToken)
router.post('/mfa/verify', async (req, res) => {
  try {
    const result = await verifyChallenge(String(req.body?.challengeToken ?? ''), String(req.body?.code ?? ''));
    const { token, patientId } = await issueSession(result.sessionPayload.userId);
    const u = await prisma.user.findUnique({ where: { id: result.sessionPayload.userId }, select: { id: true, email: true, name: true, role: true, planExpiresAt: true, credits: true, blocked: true } });
    if (!u) { res.status(401).json({ error: 'auth' }); return; }
    if (u.blocked) { res.status(403).json({ blocked: true }); return; }
    void audit('LOGIN_SUCCESS', req, { actorType: 'USER', actorId: u.id, targetType: 'USER', targetId: u.id, after: { via: 'mfa', email: u.email, role: u.role } });
    res.json({ token, user: u, patientId });
  } catch (e: any) { res.status(e.status || 500).json({ error: e.message || 'Erro no MFA' }); }
});

// MFA — status (autenticado)
router.get('/mfa/status', requireAuth, async (req: AuthedRequest, res) => {
  res.json(await mfaStatus('USER', req.userId!));
});

// MFA — setup start (autenticado): gera secret + QR
router.post('/mfa/setup/start', requireAuth, async (req: AuthedRequest, res) => {
  try { res.json(await mfaStart('USER', req.userId!)); } catch (e: any) { res.status(e.status || 500).json({ error: e.message || 'Erro' }); }
});

// MFA — setup confirm (autenticado): valida 1º código → ativa
router.post('/mfa/setup/confirm', requireAuth, async (req: AuthedRequest, res) => {
  try { res.json(await mfaConfirm('USER', req.userId!, String(req.body?.code ?? ''))); } catch (e: any) { res.status(e.status || 500).json({ error: e.message || 'Erro' }); }
});

// MFA — disable (autenticado)
router.post('/mfa/disable', requireAuth, async (req: AuthedRequest, res) => {
  try { res.json(await mfaDisable('USER', req.userId!, String(req.body?.code ?? ''))); } catch (e: any) { res.status(e.status || 500).json({ error: e.message || 'Erro' }); }
});

// REGISTRO (auto-atendimento — Play Store)
// POST /api/auth/google — login/cadastro via Google ID token (One Tap / botão "Entrar com Google")
// Fluxo: credential (ID token) do Google → verifica → cria usuário se novo (sem CPF — pede depois).
router.post('/google', async (req, res, next) => {
  try {
    const { credential } = req.body ?? {};
    if (!credential) { res.status(400).json({ error: 'Token do Google ausente.' }); return; }
    const clientId = process.env.GOOGLE_CLIENT_ID || '';
    if (!clientId) { res.status(500).json({ error: 'Google Sign-in não configurado no servidor.' }); return; }
    const { OAuth2Client } = await import('google-auth-library');
    const client = new OAuth2Client(clientId);
    const ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
    const payload = ticket.getPayload();
    if (!payload?.email) { res.status(400).json({ error: 'Não foi possível obter seu e-mail do Google.' }); return; }
    const mail = payload.email.toLowerCase().trim();
    const name = payload.name || payload.email.split('@')[0];
    const picture = payload.picture || null;

    // Usuário já existe? → loga direto + atualiza foto do Google se o Patient não tiver
    const existing = await prisma.user.findUnique({ where: { email: mail } });
    if (existing) {
      if (existing.blocked) { res.status(403).json({ error: 'Identificamos um problema com a sua conta. Para resolver, entre em contato: contato@janocaminho.com.br' }); return; }
      if (picture) {
        const pat = await prisma.patient.findFirst({ where: { ownerId: existing.id, photoUrl: null } });
        if (pat) { const key = await persistGoogleAvatar(pat.id, picture); if (key) await prisma.patient.update({ where: { id: pat.id }, data: { photoUrl: key } }).catch(() => {}); }
      }
      void audit('LOGIN_SUCCESS', req, { actorType: 'USER', actorId: existing.id, targetType: 'USER', targetId: existing.id, after: { via: 'google', email: existing.email, role: existing.role } });
      // Mesma shape do /login (token + user + patientId). Sem user, o front não popula
      // localStorage.user → perde a role (ex.: ADMIN) e o drawer fica "Olá" sem nome.
      const { token, patientId } = await issueSession(existing.id);
      res.json({ token, user: { id: existing.id, email: existing.email, name: existing.name, role: existing.role, planExpiresAt: existing.planExpiresAt, credits: existing.credits }, patientId });
      return;
    }
    // ANTI-BOT no signup Google (vetor favorito de farm: o Google auto-verifica o e-mail, dispensa
    // clique de confirmação → criação em massa barata). Bloqueia quando:
    //  (a) email com padrão gerado "XXXX.NNNNN@gmail.com" (letra + ponto + 5+ dígitos — os bots usam
    //      firstnameLastname.5digitos; usuário real raramente tem 5+ dígitos após um ponto antes do @); OU
    //  (b) mesmo User-Agent criando >=3 contas em 24h (onda de bot, mesmo device/emulador).
    // Usuário real NÃO é afetado (não cadastra de datacenter nem cria dezenas de contas do mesmo aparelho).
    const ua = String(req.headers['user-agent'] || '');
    const botEmail = /[a-z]\.[0-9]{5,}@gmail\.com$/i.test(mail);
    let recentSameUa = 0;
    try {
      recentSameUa = await prisma.auditLog.count({
        where: { action: 'REGISTER', userAgent: ua, createdAt: { gte: new Date(Date.now() - 86_400_000) } },
      });
    } catch { /* audit indisponível → só usa o padrão de email */ }
    if (botEmail || recentSameUa >= 3) {
      void audit('BOT_BLOCKED', req, { actorType: 'USER', actorId: 'google-signup', targetType: 'USER', targetId: mail, after: { via: 'google', email: mail, ua: ua.slice(0, 80), reason: botEmail ? 'email_pattern' : 'velocity', recentSameUa } });
      res.status(403).json({ error: 'Não conseguimos concluir este cadastro agora. Se é você mesmo, entre em contato: contato@janocaminho.com.br' });
      return;
    }

    // Novo usuário — Google já verificou o e-mail. Cria sem CPF (pede depois no profile.complete).
    const firstName = String(name).split(' ')[0].toUpperCase().replace(/[^A-Z]/g, '').slice(0, 10) || 'USER';
    let referralCode = '';
    for (let i = 0; i < 10; i++) {
      const candidate = `${firstName}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      if (!(await prisma.user.findFirst({ where: { referralCode: candidate } }))) { referralCode = candidate; break; }
    }
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        // acquisitionSource: mesma origem do /register (antes o cadastro pelo Google ficava sem origem)
        data: { email: mail, name: String(name), passwordHash: 'google-oauth', credits: 0, emailVerified: true, referralCode, termsAcceptedAt: new Date(), termsVersion: TERMS_VERSION, termsUrl: TERMS_URL, acquisitionSource: String(req.body?.source ?? '').replace(/[^\w\-./:?=&%]/g, '').slice(0, 120) || null },
      });
      await tx.patient.create({ data: { ownerId: created.id, fullName: String(name), relationship: 'Titular', photoUrl: null } });
      return created;
    });
    // BÔNUS REMOVIDO do cadastro — agora só após o 1º exame extraído (anti-farm de bots).
    // Google já verificou o e-mail → ativa a conta, mas NÃO dá créditos aqui.
    const refreshed = user;
    void audit('REGISTER', req, { actorType: 'USER', actorId: user.id, targetType: 'USER', targetId: user.id, after: { via: 'google', email: user.email } });
    void notifyNewUser(String(name), mail); // avisa o dono (igual /register) — antes só email/senha disparava.
    // Avatar do Google → baixa + comprime + S3 (não salva URL bruta pesada). Best-effort, não bloqueia cadastro.
    if (picture) {
      const pat = await prisma.patient.findFirst({ where: { ownerId: user.id } });
      if (pat) { const key = await persistGoogleAvatar(pat.id, picture); if (key) await prisma.patient.update({ where: { id: pat.id }, data: { photoUrl: key } }).catch(() => {}); }
    }
    const { token, patientId } = await issueSession(refreshed.id);
    res.status(201).json({ token, user: { id: refreshed.id, email: refreshed.email, name: refreshed.name, role: refreshed.role, planExpiresAt: refreshed.planExpiresAt, credits: refreshed.credits }, patientId, isNew: true });
  } catch (e) { next(e); }
});

router.post('/register', validate(schemas.register), async (req, res, next) => {
  try {
    const { name, email, password, referral, cpf } = req.body ?? {};
    const mail = String(email ?? '').toLowerCase().trim();
    const pwd = String(password ?? '');
    const cpfData = encryptedCpfData(cpf);
    if (!name || !mail || !isStrongPassword(pwd)) {
      res.status(400).json({ error: !name || !mail ? 'Informe nome, e-mail e senha forte.' : STRONG_PASSWORD_MSG });
      return;
    }
    if (!cpfData) { res.status(400).json({ error: 'CPF inválido.' }); return; }
    if (isBlockedDomain(mail)) { res.status(400).json({ error: 'Não aceitamos e-mails temporários. Use um e-mail válido (Gmail, Outlook, etc.).' }); return; }
    const existing = await prisma.user.findUnique({ where: { email: mail } });
    if (existing) { res.status(409).json({ error: 'Já existe conta com este e-mail.' }); return; }
    const existingCpf = await prisma.patient.findUnique({ where: { cpfHash: cpfData.cpfHash } });
    if (existingCpf) { res.status(409).json({ error: 'CPF já cadastrado.' }); return; }

    // === REFERRAL: valida código de indicação (se veio) ===
    // REFERRAL_BONUS vem do module-level (export const).
    let referrer: any = null;
    const refCode = String(referral ?? '').trim().toUpperCase();
    if (refCode) {
      referrer = await prisma.user.findFirst({ where: { referralCode: refCode, emailVerified: true } });
      if (!referrer) { res.status(400).json({ error: 'Código de indicação inválido.' }); return; }
    }

    // Gera código de indicação único pro novo usuário (PRIMEIRO-NOME + 4 chars)
    const firstName = String(name).split(' ')[0].toUpperCase().replace(/[^A-Z]/g, '').slice(0, 10) || 'USER';
    let referralCode = '';
    for (let i = 0; i < 10; i++) {
      const candidate = `${firstName}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const clash = await prisma.user.findFirst({ where: { referralCode: candidate } });
      if (!clash) { referralCode = candidate; break; }
    }

    const passwordHash = await hashPassword(pwd);
    // Bônus de boas-vindas (freeSignup) NÃO é mais dado aqui — só após verificar o e-mail
    // (verify-email). Conta recém-criada fica com 0 créditos (e não consegue logar sem verificar).
    // Evita farm: pra pegar o bônus precisa acessar a caixa de entrada de cada e-mail.
    const deviceId = String(req.body?.deviceId ?? '').trim();
    // ORIGEM DO CADASTRO (auditoria 18/10 — "16/semana... de onde?"): utm_source/campaign
    // ou referrer capturado no front. Sanitizado (sem lixo de URL); vira "(direto)" no admin.
    const acquisitionSource = String(req.body?.source ?? '').replace(/[^\w\-./:?=&%]/g, '').slice(0, 120) || null;
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: { email: mail, name: String(name), passwordHash, credits: 0, referralCode, referredBy: referrer?.referralCode ?? null, deviceId: deviceId || null, acquisitionSource, termsAcceptedAt: new Date(), termsVersion: TERMS_VERSION, termsUrl: TERMS_URL },
      });
      await tx.patient.create({ data: { ownerId: created.id, fullName: String(name), relationship: 'Titular', ...cpfData } });
      return created;
    });

    // FUNIL DO MÉDICO: se veio de um convite (/convite/:token), ativa o share médico↔paciente
    // já com os escopos pré-autorizados pelo médico — paciente não precisa configurar nada.
    const inviteToken = String(req.body?.inviteToken ?? '').trim();
    if (inviteToken) {
      const pat = await prisma.patient.findFirst({ where: { ownerId: user.id, relationship: 'Titular' } });
      if (pat) await consumePatientInvite(inviteToken, user.id, pat.id).catch(() => {});
    }

    notifyNewUser(String(name), mail);
    const code = issueOtp(mail);
    // Fire-and-forget: NÃO espera o SMTP concluir. Antes o `await` travava a resposta HTTP
    // até o Zoho responder (lento/instável) → o app dava "failed to fetch" mesmo a conta
    // tendo sido criada (aí o usuário tentava de novo e pegava 409 "já existe").
    sendEmail({ to: mail, subject: 'Ative sua conta — Meus Exames', html: otpEmail(String(name), code) })
      .catch((e: any) => console.error('[register] falha SMTP verificação:', e?.message));
    res.status(201).json({ needsVerification: true, email: mail, referralBonus: !!referrer });
  } catch (e) { next(e); }
});

// VERIFICAR E-MAIL (ativa conta após cadastro) — código por e-mail
router.post('/verify-email', async (req, res, next) => {
  try {
    const mail = String(req.body?.email ?? '').toLowerCase().trim();
    const code = String(req.body?.code ?? '');
    const user = await prisma.user.findUnique({ where: { email: mail } });
    if (!user) { res.status(404).json({ error: 'Conta não encontrada. Cadastre-se novamente.' }); return; }
    if (!verifyOtp(mail, code)) { res.status(401).json({ error: 'Código inválido ou expirado.' }); return; }

    // REFERRAL BONUS — só aqui (depois de verificar e-mail).
    // BÔNUS DE CADASTRO REMOVIDO — créditos agora só após o 1º exame extraído (anti-farm).
    // Indicação continua: indicador ganha REFERRAL_BONUS quando o indicado ativa a conta.
    const REFERRAL_MONTHLY_LIMIT = 10;
    const canClaim = await claimDeviceBonus(user.deviceId); // 1 bônus de INDICAÇÃO por dispositivo
    let bonusCredits = 0; // NÃO dá créditos de signup — só bônus de indicação (se houver)
    if (canClaim && user.referredBy) {
      const referrer = await prisma.user.findFirst({ where: { referralCode: user.referredBy } });
      if (referrer) {
        // Conta quantas indicações ativou este mês
        const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
        const monthReferrals = await prisma.subscription.count({
          where: { userId: referrer.id, status: 'APPROVED', periodDays: 0, createdAt: { gte: monthStart } },
        });
        if (monthReferrals < REFERRAL_MONTHLY_LIMIT) {
          // Bônus pro INDICADOR + registra no extrato (Subscription periodDays=0 = pacote avulso)
          await prisma.$transaction([
            prisma.user.update({ where: { id: referrer.id }, data: { credits: { increment: REFERRAL_BONUS } } }),
            prisma.subscription.create({ data: { userId: referrer.id, amount: REFERRAL_BONUS, periodDays: 0, status: 'APPROVED', mpPreferenceId: `referral_${user.id}` } }),
            prisma.creditTransaction.create({ data: { userId: referrer.id, delta: REFERRAL_BONUS, kind: 'referral', label: 'Bônus de indicação', refId: `referral_${user.id}` } }),
          ]);
          // Aviso ao INDICADOR sai por PUSH + central (03/12/26): antes era uma linha muda no sininho,
          // e a alegria de "indiquei e ganhei" — o que leva a indicar o 2º amigo — nunca chegava.
          try { await sendPushToUser(referrer.id, '🎉 Você indicou e ganhou!', `${user.name} ativou a conta com seu código. +${REFERRAL_BONUS} créditos pra você!`, { type: 'referral', route: '/indique' }); } catch {}
          console.log(`[referral] ${referrer.email} +${REFERRAL_BONUS} (${monthReferrals + 1}/${REFERRAL_MONTHLY_LIMIT} este mês)`);
          bonusCredits = REFERRAL_BONUS; // só bônus de indicação (não + signup)
        } else {
          console.log(`[referral] ${referrer.email} atingiu limite mensal (${REFERRAL_MONTHLY_LIMIT})`);
        }
      }
    }
    // Bônus de indicação para o INDICADO (não o de cadastro) — mantém o incentivo de indicar amigos.
    if (canClaim && user.referredBy && bonusCredits === 0) {
      // Indicador não tinha espaço (limite mensal) → indicado não ganha bônus de indicação extra.
      // Mas o bônus de 1º exame (no pipeline) ainda vale.
    }

    await prisma.$transaction([
      prisma.user.update({ where: { id: user.id }, data: { emailVerified: true, credits: { increment: bonusCredits } } }),
      prisma.patient.updateMany({
        where: { ownerId: user.id, relationship: 'Titular', cpfHash: { not: null }, identityLockedAt: null },
        data: { identityLockedAt: new Date() },
      }),
    ]);
    if (bonusCredits > 0) await logCredit(user.id, bonusCredits, 'signup', 'Bônus de boas-vindas');
    const freshUser = await prisma.user.findUnique({ where: { id: user.id }, select: { id: true, email: true, name: true, role: true, planExpiresAt: true, credits: true, referralCode: true, referredBy: true } });
    const { token, patientId } = await issueSession(user.id);
    void audit('REGISTER', req, { actorType: 'USER', actorId: user.id, targetType: 'USER', targetId: user.id, after: { email: mail } });
    res.json({ token, patientId, user: freshUser });
  } catch (e) { next(e); }
});

// ESQUECI A SENHA — envia link de reset por e-mail (dev: loga no console)
router.post('/forgot', async (req, res, next) => {
  try {
    const { email } = req.body ?? {};
    const mail = String(email ?? '').toLowerCase().trim();
    const user = await prisma.user.findUnique({ where: { email: mail } });
    // Rastro no admin: quem pediu "esqueci a senha" (antes não ficava salvo — não dava pra
    // saber se quem errou a senha tentou recuperar).
    void audit('PASSWORD_RESET_REQUEST', req, { actorType: 'USER', actorId: user?.id, targetType: 'USER', targetId: user?.id, after: { email: mail, found: !!user, google: user?.passwordHash === 'google-oauth' } });
    // não revela se o e-mail existe (segurança). Throttle por e-mail: se excedeu, NÃO envia
    // (anti-spam/DoS de e-mail via botnet) — mas devolve a mesma resposta genérica (sem vazar).
    if (user && canIssueOtp(mail)) {
      const token = signResetToken(user.id, user.tokenVersion ?? 0);
      const base = (process.env.WEB_BASE_PATH ?? '').replace(/\/$/, '');
      // Token na QUERY REAL (email clients rastreiam normal) + rota no HASH (HashRouter).
      // Antes vinha "#/recuperar-senha?token=" (token no fragmento) — alguns clientes não clicavam.
      const link = `${process.env.WEB_ORIGIN || 'http://localhost:5173'}${base}/?token=${token}#/recuperar-senha`;
      try {
        await sendEmail({
          to: user.email,
          subject: 'Redefinição de senha — Meus Exames',
          html: resetEmail(user.name, link),
        });
      } catch (e: any) {
        console.error('[forgot] falha SMTP:', e?.message);
      }
    }
    res.json({ ok: true, message: 'Se o e-mail existir, enviamos o link de redefinição.' });
  } catch (e) { next(e); }
});

// REDEFINIR SENHA — com token (single-use + invalida sessões antigas via tokenVersion)
router.post('/reset', async (req, res, next) => {
  try {
    const { token, password } = req.body ?? {};
    const pwd = String(password ?? '');
    if (!token || pwd.length < 6) {
      res.status(400).json({ error: 'Token inválido ou senha muito curta (mín. 6).' });
      return;
    }
    const decoded = verifyResetToken(String(token));
    const user = await prisma.user.findUnique({ where: { id: decoded.userId }, select: { tokenVersion: true } });
    // SINGLE-USE: se o ver do token não casa o tokenVersion atual, o reset JÁ FOI usado
    // (ou a senha já foi trocada depois). Tolerante a tokens legados (sem ver) na transição.
    if (!user || (decoded.ver != null && decoded.ver !== user.tokenVersion)) {
      res.status(400).json({ error: 'Token inválido ou expirado.' });
      return;
    }
    const passwordHash = await hashPassword(pwd);
    // tokenVersion++ invalida TODAS as sessões JWT antigas (senha vazada → reset → token antigo
    // morre) E o próprio reset token (single-use: reuso não casa mais o ver).
    await prisma.user.update({ where: { id: decoded.userId }, data: { passwordHash, tokenVersion: { increment: 1 } } });
    void audit('PASSWORD_RESET_SUCCESS', req, { actorType: 'USER', actorId: decoded.userId, targetType: 'USER', targetId: decoded.userId });
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: 'Token inválido ou expirado.' });
  }
});

// OTP — pedir código por e-mail (login sem senha)
router.post('/otp/request', async (req, res, next) => {
  try {
    const email = String(req.body?.email ?? '').toLowerCase().trim();
    if (!email) { res.status(400).json({ error: 'Informe o e-mail.' }); return; }
    if (isBlockedDomain(email)) { res.status(400).json({ error: 'Não aceitamos e-mails temporários. Use um e-mail válido.' }); return; }
    if (!canIssueOtp(email)) { res.status(429).json({ error: 'Muitos códigos pedidos para este e-mail. Aguarde alguns minutos.' }); return; }
    const code = issueOtp(email);
    const masked = email.replace(/^(.{1,2}).*(@)/, '$1***$2');
    try {
      const r = await sendEmail({
        to: email,
        subject: 'Seu código de acesso — Meus Exames',
        html: otpEmail(email.split('@')[0], code),
      });
      if (!r.sent) console.warn('[otp] e-mail NÃO enviado (sem SMTP / dev) p/', masked);
      else console.log('[otp] código enviado p/', masked);
    } catch (e: any) {
      // Falha de transporte (auth/config/conexão/rejeição síncrona) — feedback real, não "mentira".
      console.error('[otp] falha SMTP p/', masked, ':', e?.message);
      res.status(502).json({ error: 'Não conseguimos enviar o e-mail agora. Verifique o endereço e tente novamente.' });
      return;
    }
    res.json({ ok: true, message: 'Se o e-mail for válido, enviamos o código.' });
  } catch (e) { next(e); }
});

// OTP — verificar código (cria a conta se for 1º acesso)
router.post('/otp/verify', async (req, res, next) => {
  try {
    const email = String(req.body?.email ?? '').toLowerCase().trim();
    const code = String(req.body?.code ?? '');
    if (!verifyOtp(email, code)) { res.status(401).json({ error: 'Código inválido ou expirado.' }); return; }
    let user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      res.status(400).json({ error: 'Crie sua conta informando nome, CPF, e-mail e senha antes de usar o token.' });
      return;
    }
    if (!user.emailVerified) { await prisma.user.update({ where: { id: user.id }, data: { emailVerified: true } }); }
    if (user.blocked) { res.status(403).json({ blocked: true }); return; }
    const { token, patientId } = await issueSession(user.id);
    res.json({ token, patientId, user: { id: user.id, email: user.email, name: user.name, role: user.role, planExpiresAt: user.planExpiresAt, credits: user.credits } });
  } catch (e) { next(e); }
});

// ME
router.get('/me', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.userId! },
      select: { id: true, email: true, name: true, role: true, planExpiresAt: true, credits: true, referralCode: true, referredBy: true, achievementAlerts: true, firstExamBonusGranted: true, librasEnabled: true },
    });
    const patientId = user ? await firstPatientId(user.id) : null;
    // Backfill: usuários antigos sem referralCode → gera um (pra ReferralCard aparecer)
    if (user && !user.referralCode) {
      const fn = String(user.name).split(' ')[0].toUpperCase().replace(/[^A-Z]/g, '').slice(0, 10) || 'USER';
      for (let i = 0; i < 10; i++) {
        const candidate = `${fn}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
        const clash = await prisma.user.findFirst({ where: { referralCode: candidate } });
        if (!clash) { await prisma.user.update({ where: { id: user.id }, data: { referralCode: candidate } }); user.referralCode = candidate; break; }
      }
    }
    // Sliding session: devolve um token FRESCO (renova os 7d) a cada /me. Assim a biometria
    // e o app se renovam a cada uso — não expira pra usuários ativos (fix do bug da biometria).
    res.json({ user, patientId, token: user ? signToken({ userId: user.id }) : undefined });
  } catch (e) { next(e); }
});

// PATCH /me — atualiza preferências do perfil (extensível: achievementAlerts, name...).
router.patch('/me', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const data: any = {};
    if (typeof req.body?.achievementAlerts === 'boolean') data.achievementAlerts = req.body.achievementAlerts;
    if (typeof req.body?.librasEnabled === 'boolean') data.librasEnabled = req.body.librasEnabled;
    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      const nextName = req.body.name.trim();
      const current = await prisma.user.findUnique({ where: { id: req.userId! }, select: { name: true } });
      const locked = await prisma.patient.findFirst({ where: { ownerId: req.userId!, relationship: 'Titular', identityLockedAt: { not: null } }, select: { id: true } });
      if (locked && current?.name && nextName !== current.name) {
        res.status(409).json({ error: 'Nome bloqueado após verificação de CPF e e-mail. Solicite correção ao suporte.' });
        return;
      }
      data.name = nextName;
    }
    if (!Object.keys(data).length) { res.status(400).json({ error: 'Nada para atualizar' }); return; }
    await prisma.user.update({ where: { id: req.userId! }, data });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// TROCAR SENHA (usuário logado informa a atual)
router.post('/change-password', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body ?? {};
    const pwd = String(newPassword ?? '');
    if (!currentPassword || pwd.length < 6) {
      res.status(400).json({ error: 'Informe a senha atual e a nova (mín. 6 caracteres).' });
      return;
    }
    const user = await prisma.user.findUnique({ where: { id: req.userId! } });
    if (!user || !(await comparePassword(String(currentPassword), user.passwordHash))) {
      res.status(401).json({ error: 'Senha atual incorreta.' });
      return;
    }
    // Invalida sessões antigas (outro device / token vazado): tokenVersion++ e emite um token
    // NOVO (com o novo ver) no header X-Renewed-Token. O front (fetch-cache) troca o token
    // transparente → o user que trocou a senha CONTINUA logado; tokens antigos morrem na próxima
    // req (requireAuth rejeita ver != atual). Sem AAB — o front JÁ lê X-Renewed-Token.
    const tokenVersion = (user.tokenVersion ?? 0) + 1;
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(pwd), tokenVersion } });
    res.setHeader('X-Renewed-Token', signToken({ userId: user.id, ver: tokenVersion }));
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// EXCLUIR CONTA + TODOS OS DADOS (LGPD) — exigência p/ Play Store
router.delete('/account', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const userId = req.userId!;
    // MOTIVO da saída (auditoria 18/10 — antes a deleção era 100% invisível pro dono):
    // o front pergunta em 1 clique ANTES de confirmar. Audit é best-effort (nunca bloqueia).
    const reason = String(req.body?.reason ?? '').slice(0, 120) || 'unspecified';
    await audit('ACCOUNT_DELETED', req, { targetType: 'USER', targetId: userId, after: { reason } });
    const patients = await prisma.patient.findMany({ where: { ownerId: userId }, select: { id: true, fullName: true } });
    const pids = patients.map((p) => p.id);
    // 1) análises órfãs (chat/consolidado sem exame) por paciente
    if (pids.length) await prisma.aiAnalysis.deleteMany({ where: { patientId: { in: pids } } });
    // 2) arquivos dos exames (PDFs/imagens no disco/S3)
    const exams = await prisma.exam.findMany({ where: { patientId: { in: pids } }, select: { filePath: true } });
    for (const e of exams) { try { await deleteExamFile(e.filePath); } catch { /* */ } }
    // 3) fotos dos pacientes (disco)
    try {
      const pdir = path.resolve(config.photosDir);
      if (fs.existsSync(pdir)) {
        for (const id of pids) {
          for (const f of fs.readdirSync(pdir).filter((x) => x.startsWith(`patient-${id}.`))) {
            try { fs.unlinkSync(path.join(pdir, f)); } catch { /* */ }
          }
        }
      }
    } catch { /* */ }
    // 4) memória do agente (.md por paciente)
    for (const p of patients) {
      try { fs.rmSync(path.join(path.resolve(config.agentDir), patientSlug(p.fullName ?? 'paciente', p.id)), { recursive: true, force: true }); } catch { /* */ }
    }
    // 5) usuário (cascata: Patient→Exam→Itens/Análises, Subscription, DeviceToken, lembretes, medições, vacinas, despesas)
    await prisma.user.delete({ where: { id: userId } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ESTATÍSTICAS DE INDICAÇÃO — quantos amigos indicou, créditos ganhos
router.get('/referrals/stats', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.userId! }, select: { referralCode: true } });
    if (!user?.referralCode) { res.json({ code: '', count: 0, creditsEarned: 0 }); return; }
    const referred = await prisma.user.findMany({
      where: { referredBy: user.referralCode },
      select: { id: true, name: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ code: user.referralCode, count: referred.length, creditsEarned: referred.length * REFERRAL_BONUS, friends: referred.map((r) => ({ name: r.name.split(' ')[0], date: r.createdAt })) });
  } catch (e) { next(e); }
});

export default router;
