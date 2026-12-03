/**
 * consultLink.ts — peças PURAS do "Mostrar na consulta" (link temporário da Ficha de Consulta)
 * e do QR permanente do médico (plano de evolução 03/12/26, frente LINK). Zero DB, zero rede.
 *
 * SEGURANÇA (mesma filosofia do share de resumo em app.ts e do cartão de emergência):
 *  - token opaco: 32 bytes CSPRNG em base64url (43 chars). O banco guarda SÓ o SHA-256 —
 *    o link original não é recuperável a partir do banco;
 *  - PIN de 6 dígitos: hash HMAC amarrado ao token (secret = JWT_SECRET, como hashSharePin).
 *    sha256(pin:token) seria quebrável offline em <1s porque o token circula no link;
 *  - accessToken de curta duração (30 min) = HMAC(exp ‖ flag ‖ linkId ‖ tokenHash). Sem estado:
 *    cada uso volta a conferir a validade do LINK no banco → revogação continua imediata;
 *  - lockout: 8 PINs errados do MESMO link em 15 min → bloqueado até a janela passar.
 */
import crypto from 'crypto';
import { config } from '../config';

// ───────────────────────── token do link ─────────────────────────

export const CONSULT_TOKEN_BYTES = 32;
/** 32 bytes em base64url = 43 caracteres. Rejeita barato qualquer coisa que não é token nosso. */
export const CONSULT_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export function generateConsultToken(): string {
  return crypto.randomBytes(CONSULT_TOKEN_BYTES).toString('base64url');
}

export function isValidConsultToken(token: unknown): token is string {
  return typeof token === 'string' && CONSULT_TOKEN_RE.test(token);
}

/** SHA-256 hex do token — a ÚNICA forma do token que vai pro banco. */
export function hashConsultToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

// ───────────────────────── PIN ─────────────────────────

export const PIN_RE = /^\d{6}$/;

/** PIN de 6 dígitos por CSPRNG (pode começar com 0 — sempre 6 chars). */
export function generatePin(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

export function isValidPin(pin: unknown): pin is string {
  return typeof pin === 'string' && PIN_RE.test(pin);
}

/** HMAC-SHA256(pin : tokenHash) com o secret do servidor. Amarrado ao token: o hash de um link
 *  não serve para outro, e sem o secret não há brute-force offline do espaço de 10^6 PINs. */
export function hashConsultPin(pin: string, tokenHash: string): string {
  return crypto.createHmac('sha256', config.jwtSecret).update(`consult-pin:${pin}:${tokenHash}`).digest('hex');
}

/** Comparação em tempo constante (strings de tamanho diferente → false imediato). */
export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

export function verifyConsultPin(pin: string, tokenHash: string, storedPinHash: string | null | undefined): boolean {
  if (!storedPinHash) return false;
  return safeEqual(hashConsultPin(pin, tokenHash), storedPinHash);
}

// ───────────────────────── validade (horas) ─────────────────────────

export const ALLOWED_HOURS = [4, 24, 72] as const;
export type ConsultHours = (typeof ALLOWED_HOURS)[number];
export const DEFAULT_HOURS: ConsultHours = 24;
export const MAX_ACTIVE_LINKS = 5;

/** Aceita 4 | 24 | 72 (número ou string numérica). Qualquer outra coisa → null (a rota responde 400). */
export function normalizeHours(h: unknown): ConsultHours | null {
  const n = typeof h === 'string' && h.trim() !== '' ? Number(h) : h;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  return (ALLOWED_HOURS as readonly number[]).includes(n) ? (n as ConsultHours) : null;
}

// ───────────────────────── accessToken de curta duração ─────────────────────────

export const ACCESS_TTL_SEC = 30 * 60;
/** Tolerância de relógio para o teto do `exp` (um token nunca nasce com mais de TTL + isto). */
const ACCESS_EXP_SKEW_SEC = 60;

export type AccessFlags = { questions: boolean };

const flagChar = (f: AccessFlags): string => (f.questions ? 'q' : '-');
const parseFlags = (c: string): AccessFlags | null => (c === 'q' ? { questions: true } : c === '-' ? { questions: false } : null);

function accessSig(linkId: string, tokenHash: string, exp: number, flag: string): string {
  return crypto.createHmac('sha256', config.jwtSecret)
    .update(`consult-access:${linkId}:${tokenHash}:${exp}:${flag}`)
    .digest('base64url');
}

/** `<exp unix>.<flag>.<hmac>` — exp = agora + 30 min. A flag (perguntas do paciente incluídas?)
 *  vai ASSINADA: quem tem o link não consegue ligar o que o paciente deixou desligado. */
export function signConsultAccess(linkId: string, tokenHash: string, flags: AccessFlags, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + ACCESS_TTL_SEC;
  const flag = flagChar(flags);
  return `${exp}.${flag}.${accessSig(linkId, tokenHash, exp, flag)}`;
}

export type AccessCheck = { ok: true; flags: AccessFlags; exp: number } | { ok: false; reason: 'malformed' | 'expired' | 'invalid' };

/** Confere assinatura (tempo constante), expiração e teto do exp. Nunca lança. */
export function verifyConsultAccess(access: unknown, linkId: string, tokenHash: string, now = Date.now()): AccessCheck {
  if (typeof access !== 'string' || access.length > 200) return { ok: false, reason: 'malformed' };
  const parts = access.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'malformed' };
  const [expStr, flag, sig] = parts as [string, string, string];
  if (!/^\d{1,12}$/.test(expStr)) return { ok: false, reason: 'malformed' };
  const flags = parseFlags(flag);
  if (!flags) return { ok: false, reason: 'malformed' };
  const exp = Number(expStr);
  const nowSec = Math.floor(now / 1000);
  if (exp <= nowSec) return { ok: false, reason: 'expired' };
  if (exp > nowSec + ACCESS_TTL_SEC + ACCESS_EXP_SKEW_SEC) return { ok: false, reason: 'invalid' };
  if (!safeEqual(sig, accessSig(linkId, tokenHash, exp, flag))) return { ok: false, reason: 'invalid' };
  return { ok: true, flags, exp };
}

// ───────────────────────── lockout do PIN ─────────────────────────

export const LOCKOUT_MAX_ERRORS = 8;
export const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;

export interface LockoutCounter { count: number; windowStart: number /* epoch ms */ }

export interface LockoutStatus { locked: boolean; errors: number; attemptsLeft: number; retryAfterSec: number }

/** Contador fora da janela = zerado. `retryAfterSec` só quando travado. */
export function lockoutStatus(counter: LockoutCounter | null | undefined, now = Date.now()): LockoutStatus {
  if (!counter || !Number.isFinite(counter.windowStart) || now - counter.windowStart >= LOCKOUT_WINDOW_MS) {
    return { locked: false, errors: 0, attemptsLeft: LOCKOUT_MAX_ERRORS, retryAfterSec: 0 };
  }
  const raw = Number.isFinite(counter.count) ? Math.floor(counter.count) : 0;
  const errors = Math.max(0, raw);
  const locked = errors >= LOCKOUT_MAX_ERRORS;
  return {
    locked,
    errors,
    attemptsLeft: Math.max(0, LOCKOUT_MAX_ERRORS - errors),
    retryAfterSec: locked ? Math.max(1, Math.ceil((counter.windowStart + LOCKOUT_WINDOW_MS - now) / 1000)) : 0,
  };
}

/** Um PIN errado a mais. Janela expirada → recomeça em 1. */
export function recordLockoutError(counter: LockoutCounter | null | undefined, now = Date.now()): LockoutCounter {
  const st = lockoutStatus(counter, now);
  if (st.errors === 0) return { count: 1, windowStart: now };
  return { count: counter!.count + 1, windowStart: counter!.windowStart };
}

// ───────────────────────── ciclo de vida do link ─────────────────────────

export type LinkState = 'ok' | 'expired' | 'revoked';

export function linkState(link: { expiresAt: Date; revokedAt: Date | null }, now = Date.now()): LinkState {
  if (link.revokedAt) return 'revoked';
  if (new Date(link.expiresAt).getTime() <= now) return 'expired';
  return 'ok';
}

export function isActiveLink(link: { expiresAt: Date; revokedAt: Date | null }, now = Date.now()): boolean {
  return linkState(link, now) === 'ok';
}

// ───────────────────────── QR permanente do médico ─────────────────────────

/** Sem ambiguidade de leitura: sem 0/O, 1/I — e sem o `l` minúsculo (confundível com 1 e I). */
export const INVITE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
export const INVITE_CODE_LENGTH = 8;
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
export const INVITE_CODE_RE = new RegExp(`^[${escapeRe(INVITE_CODE_ALPHABET)}]{${INVITE_CODE_LENGTH}}$`);

/** 8 chars por CSPRNG com rejeição (sem viés de módulo). */
export function generateInviteCode(): string {
  const len = INVITE_CODE_ALPHABET.length;
  const limit = 256 - (256 % len);
  let out = '';
  while (out.length < INVITE_CODE_LENGTH) {
    const b = crypto.randomBytes(1)[0];
    if (b < limit) out += INVITE_CODE_ALPHABET[b % len];
  }
  return out;
}

export function isValidInviteCode(code: unknown): code is string {
  return typeof code === 'string' && INVITE_CODE_RE.test(code);
}

export const DOCTOR_INVITE_SCOPES = ['exams', 'evolution', 'alerts', 'summary'] as const;
export type DoctorInviteScope = (typeof DOCTOR_INVITE_SCOPES)[number];

/** Lista de escopos do convite: só os conhecidos, sem repetição, ordem canônica. Vazio → [] (a rota responde 400). */
export function normalizeInviteScopes(raw: unknown): DoctorInviteScope[] {
  if (!Array.isArray(raw)) return [];
  const set = new Set<string>();
  for (const s of raw) if (typeof s === 'string') set.add(s.trim().toLowerCase());
  return DOCTOR_INVITE_SCOPES.filter((s) => set.has(s));
}
