/**
 * Regras de senha forte (padrão ReUI c-input-23, 03/12/26).
 * Compartilhadas entre cadastro, redefinição e validação em testes — mesmas regras do backend.
 */
export interface PasswordRequirement {
  key: 'length' | 'lower' | 'upper' | 'number' | 'special';
  text: string;
  met: boolean;
}

export interface PasswordStrengthResult {
  requirements: PasswordRequirement[];
  score: number;
  maxScore: number;
  strong: boolean;
  label: string;
  tone: 'empty' | 'weak' | 'medium' | 'strong';
}

export const PASSWORD_RULES: Array<{ key: PasswordRequirement['key']; text: string; test: (s: string) => boolean }> = [
  { key: 'length', text: 'Pelo menos 8 caracteres', test: (s) => s.length >= 8 },
  { key: 'lower', text: 'Pelo menos 1 letra minúscula', test: (s) => /[a-z]/.test(s) },
  { key: 'upper', text: 'Pelo menos 1 letra maiúscula', test: (s) => /[A-Z]/.test(s) },
  { key: 'number', text: 'Pelo menos 1 número', test: (s) => /[0-9]/.test(s) },
  { key: 'special', text: 'Pelo menos 1 caractere especial (!@#$...)', test: (s) => /[^A-Za-z0-9]/.test(s) },
];

export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  const pwd = String(password ?? '');
  const requirements = PASSWORD_RULES.map((r) => ({ key: r.key, text: r.text, met: r.test(pwd) }));
  const score = requirements.filter((r) => r.met).length;
  const maxScore = requirements.length;
  const strong = score === maxScore;
  const tone: PasswordStrengthResult['tone'] =
    score === 0 ? 'empty' : score <= 2 ? 'weak' : score < maxScore ? 'medium' : 'strong';
  const label =
    score === 0 ? 'Crie uma senha forte' : score <= 2 ? 'Senha fraca' : score < maxScore ? 'Senha média' : 'Senha forte';
  return { requirements, score, maxScore, strong, label, tone };
}

export function isStrongPassword(password: string): boolean {
  return evaluatePasswordStrength(password).strong;
}

export function passwordsMatch(password: string, confirm: string): boolean {
  return confirm.length > 0 && password === confirm;
}
