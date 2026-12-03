// Frente LINK (03/12/26) — peças puras do "Mostrar na consulta": token/hash/PIN, accessToken de
// curta duração, lockout, ciclo de vida do link e código de convite do médico.
import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import {
  ACCESS_TTL_SEC, CONSULT_TOKEN_RE, INVITE_CODE_ALPHABET, INVITE_CODE_RE, LOCKOUT_MAX_ERRORS, LOCKOUT_WINDOW_MS, MAX_ACTIVE_LINKS,
  generateConsultToken, generateInviteCode, generatePin, hashConsultPin, hashConsultToken, isActiveLink, isValidConsultToken,
  isValidInviteCode, isValidPin, linkState, lockoutStatus, normalizeHours, normalizeInviteScopes, recordLockoutError, safeEqual,
  signConsultAccess, verifyConsultAccess, verifyConsultPin,
} from './consultLink';

describe('consultLink — token do link', () => {
  it('token opaco de 32 bytes em base64url (43 chars), único a cada chamada, e só o formato nosso passa', () => {
    const a = generateConsultToken();
    const b = generateConsultToken();
    expect(a).toMatch(CONSULT_TOKEN_RE);
    expect(a).toHaveLength(43);
    expect(a).not.toBe(b);
    expect(isValidConsultToken(a)).toBe(true);
    expect(isValidConsultToken('abc')).toBe(false);
    expect(isValidConsultToken(a + 'x')).toBe(false);
    expect(isValidConsultToken(null)).toBe(false);
    expect(isValidConsultToken(123)).toBe(false);
  });

  it('banco guarda SÓ o SHA-256 (hex 64) — determinístico e sem o token cru', () => {
    const token = generateConsultToken();
    const h = hashConsultToken(token);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hashConsultToken(token)).toBe(h);
    expect(h).not.toContain(token);
    expect(hashConsultToken(token)).toBe(crypto.createHash('sha256').update(token, 'utf8').digest('hex'));
  });
});

describe('consultLink — PIN', () => {
  it('PIN gerado tem sempre 6 dígitos (CSPRNG, pode começar com 0)', () => {
    for (let i = 0; i < 50; i++) {
      const pin = generatePin();
      expect(pin).toMatch(/^\d{6}$/);
      expect(isValidPin(pin)).toBe(true);
    }
    expect(isValidPin('12345')).toBe(false);
    expect(isValidPin('1234567')).toBe(false);
    expect(isValidPin('12a456')).toBe(false);
    expect(isValidPin(123456)).toBe(false);
    expect(isValidPin(undefined)).toBe(false);
  });

  it('hash do PIN é HMAC amarrado ao token: mesmo PIN em outro link dá hash diferente; nunca o PIN cru', () => {
    const tokenHash = hashConsultToken(generateConsultToken());
    const otherHash = hashConsultToken(generateConsultToken());
    const h = hashConsultPin('482913', tokenHash);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hashConsultPin('482913', tokenHash)).toBe(h);
    expect(hashConsultPin('482913', otherHash)).not.toBe(h);
    expect(hashConsultPin('482914', tokenHash)).not.toBe(h);
    expect(h).not.toContain('482913');
  });

  it('verifyConsultPin: certo → true; errado/sem hash → false', () => {
    const tokenHash = hashConsultToken(generateConsultToken());
    const stored = hashConsultPin('000000', tokenHash);
    expect(verifyConsultPin('000000', tokenHash, stored)).toBe(true);
    expect(verifyConsultPin('000001', tokenHash, stored)).toBe(false);
    expect(verifyConsultPin('000000', tokenHash, null)).toBe(false);
    expect(verifyConsultPin('000000', tokenHash, undefined)).toBe(false);
  });

  it('safeEqual compara em tempo constante e rejeita tamanhos diferentes', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'ab')).toBe(false);
    expect(safeEqual('', '')).toBe(true);
  });
});

describe('consultLink — validade em horas', () => {
  it('aceita 4, 24 e 72 (número ou string numérica); padrão 24; qualquer outra coisa → null', () => {
    expect(normalizeHours(4)).toBe(4);
    expect(normalizeHours(24)).toBe(24);
    expect(normalizeHours(72)).toBe(72);
    expect(normalizeHours('72')).toBe(72);
    expect(normalizeHours(5)).toBeNull();
    expect(normalizeHours(0)).toBeNull();
    expect(normalizeHours(100)).toBeNull();
    expect(normalizeHours('amanhã')).toBeNull();
    expect(normalizeHours(null)).toBeNull();
    expect(normalizeHours(undefined)).toBeNull();
    expect(MAX_ACTIVE_LINKS).toBe(5);
  });
});

describe('consultLink — accessToken de curta duração', () => {
  const linkId = 'link-1';
  const tokenHash = hashConsultToken(generateConsultToken());

  it('token válido agora, com a flag de perguntas assinada dentro dele', () => {
    const now = Date.now();
    const withQ = signConsultAccess(linkId, tokenHash, { questions: true }, now);
    const noQ = signConsultAccess(linkId, tokenHash, { questions: false }, now);
    const a = verifyConsultAccess(withQ, linkId, tokenHash, now + 1000);
    const b = verifyConsultAccess(noQ, linkId, tokenHash, now + 1000);
    expect(a).toEqual({ ok: true, flags: { questions: true }, exp: Math.floor(now / 1000) + ACCESS_TTL_SEC });
    expect(b.ok).toBe(true);
    expect(b.ok && b.flags).toEqual({ questions: false });
  });

  it('expira em 30 min e nunca aceita exp muito no futuro', () => {
    const now = Date.now();
    const t = signConsultAccess(linkId, tokenHash, { questions: false }, now);
    const justBefore = now + ACCESS_TTL_SEC * 1000 - 2000;
    expect(verifyConsultAccess(t, linkId, tokenHash, justBefore).ok).toBe(true);
    expect(verifyConsultAccess(t, linkId, tokenHash, now + ACCESS_TTL_SEC * 1000 + 2000)).toEqual({ ok: false, reason: 'expired' });
    // assinatura de um exp futuro demais (forjada com o secret, mas fora do teto) → inválida
    const [exp, flag, sig] = t.split('.');
    const far = `${Number(exp) + ACCESS_TTL_SEC}.${flag}.${sig}`;
    expect(verifyConsultAccess(far, linkId, tokenHash, now)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('amarrado ao link e ao token: outro linkId/tokenHash, assinatura alterada ou flag trocada → inválido', () => {
    const now = Date.now();
    const t = signConsultAccess(linkId, tokenHash, { questions: false }, now);
    expect(verifyConsultAccess(t, 'link-2', tokenHash, now)).toEqual({ ok: false, reason: 'invalid' });
    expect(verifyConsultAccess(t, linkId, hashConsultToken(generateConsultToken()), now)).toEqual({ ok: false, reason: 'invalid' });
    const [exp, flag, sig] = t.split('.');
    expect(verifyConsultAccess(`${exp}.${flag}.${sig.slice(0, -2)}xx`, linkId, tokenHash, now)).toEqual({ ok: false, reason: 'invalid' });
    // virar a flag sem reassinar: a assinatura cobre a flag
    expect(verifyConsultAccess(`${exp}.q.${sig}`, linkId, tokenHash, now)).toEqual({ ok: false, reason: 'invalid' });
    expect(verifyConsultAccess(`${exp}.x.${sig}`, linkId, tokenHash, now)).toEqual({ ok: false, reason: 'malformed' });
  });

  it('malformado nunca lança', () => {
    for (const bad of [undefined, null, '', 'abc', '1.2', 'a.b.c', '1.q.sig.extra', 42, {}, 'x'.repeat(300)]) {
      expect(verifyConsultAccess(bad, linkId, tokenHash).ok).toBe(false);
    }
  });
});

describe('consultLink — lockout do PIN', () => {
  it('8 erros em 15 min travam; antes disso mostra as tentativas que restam', () => {
    const t0 = 1_700_000_000_000;
    let c: ReturnType<typeof recordLockoutError> | null = null;
    for (let i = 1; i < LOCKOUT_MAX_ERRORS; i++) {
      c = recordLockoutError(c, t0 + i * 1000);
      const st = lockoutStatus(c, t0 + i * 1000);
      expect(st.locked).toBe(false);
      expect(st.errors).toBe(i);
      expect(st.attemptsLeft).toBe(LOCKOUT_MAX_ERRORS - i);
    }
    c = recordLockoutError(c, t0 + 10_000);
    const locked = lockoutStatus(c, t0 + 10_000);
    expect(locked.locked).toBe(true);
    expect(locked.attemptsLeft).toBe(0);
    expect(locked.retryAfterSec).toBeGreaterThan(800);
    expect(locked.retryAfterSec).toBeLessThanOrEqual(900);
  });

  it('janela de 15 min: contador zerado, contador velho é ignorado e recomeça em 1', () => {
    const t0 = 1_700_000_000_000;
    expect(LOCKOUT_WINDOW_MS).toBe(15 * 60 * 1000);
    expect(lockoutStatus(null, t0)).toEqual({ locked: false, errors: 0, attemptsLeft: LOCKOUT_MAX_ERRORS, retryAfterSec: 0 });
    expect(lockoutStatus(undefined, t0).attemptsLeft).toBe(LOCKOUT_MAX_ERRORS);
    const old = { count: LOCKOUT_MAX_ERRORS, windowStart: t0 };
    expect(lockoutStatus(old, t0 + LOCKOUT_WINDOW_MS - 1).locked).toBe(true);
    expect(lockoutStatus(old, t0 + LOCKOUT_WINDOW_MS).locked).toBe(false);
    expect(recordLockoutError(old, t0 + LOCKOUT_WINDOW_MS)).toEqual({ count: 1, windowStart: t0 + LOCKOUT_WINDOW_MS });
    expect(lockoutStatus({ count: Number.NaN, windowStart: t0 }, t0).errors).toBe(0);
  });
});

describe('consultLink — ciclo de vida do link', () => {
  it('revogado vence expirado; expirado vence ok; expiração exata no limite conta como expirado', () => {
    const now = Date.now();
    const base = { expiresAt: new Date(now + 60_000), revokedAt: null };
    expect(linkState(base, now)).toBe('ok');
    expect(isActiveLink(base, now)).toBe(true);
    expect(linkState({ ...base, expiresAt: new Date(now) }, now)).toBe('expired');
    expect(linkState({ ...base, expiresAt: new Date(now - 1) }, now)).toBe('expired');
    expect(linkState({ ...base, expiresAt: new Date(now - 1), revokedAt: new Date(now - 2) }, now)).toBe('revoked');
    expect(isActiveLink({ ...base, revokedAt: new Date() }, now)).toBe(false);
  });
});

describe('consultLink — código do QR permanente do médico', () => {
  it('8 chars do alfabeto sem ambiguidade (sem 0/O/1/I/l), sempre pelo CSPRNG', () => {
    expect(INVITE_CODE_ALPHABET).not.toMatch(/[0OI1l]/);
    expect(INVITE_CODE_ALPHABET).toHaveLength(55);
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const code = generateInviteCode();
      expect(code).toMatch(INVITE_CODE_RE);
      expect(code).toHaveLength(8);
      for (const ch of code) expect(INVITE_CODE_ALPHABET).toContain(ch);
      seen.add(code);
    }
    expect(seen.size).toBe(40);
  });

  it('validação: só 8 chars do alfabeto', () => {
    expect(isValidInviteCode('ABCDEFG2')).toBe(true);
    expect(isValidInviteCode('abcdefg2')).toBe(true);
    expect(isValidInviteCode('ABCDEFG0')).toBe(false);
    expect(isValidInviteCode('ABCDEFGO')).toBe(false);
    expect(isValidInviteCode('ABCDEFG1')).toBe(false);
    expect(isValidInviteCode('ABCDEFGI')).toBe(false);
    expect(isValidInviteCode('ABCDEFGl')).toBe(false);
    expect(isValidInviteCode('ABCDEFG')).toBe(false);
    expect(isValidInviteCode('ABCDEFGHJ')).toBe(false);
    expect(isValidInviteCode('ABCD-EFG')).toBe(false);
    expect(isValidInviteCode(null)).toBe(false);
  });

  it('escopos do convite: só os conhecidos, sem repetição, na ordem canônica; vazio → []', () => {
    expect(normalizeInviteScopes(['summary', 'exams', 'exams', 'ALERTS'])).toEqual(['exams', 'alerts', 'summary']);
    expect(normalizeInviteScopes(['exams'])).toEqual(['exams']);
    expect(normalizeInviteScopes([])).toEqual([]);
    expect(normalizeInviteScopes('exams')).toEqual([]);
    expect(normalizeInviteScopes(['sports', 'cpf', 1, null])).toEqual([]);
    expect(normalizeInviteScopes(undefined)).toEqual([]);
  });
});
