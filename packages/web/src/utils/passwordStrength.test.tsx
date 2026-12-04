// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { evaluatePasswordStrength, isStrongPassword, passwordsMatch } from './passwordStrength';
import { PasswordStrengthFields } from '@/components/reui/password-strength-field';

const theme = createTheme();
const renderFields = (password: string, confirmPassword: string) =>
  renderToString(
    <ThemeProvider theme={theme}>
      <PasswordStrengthFields
        password={password}
        onPasswordChange={vi.fn()}
        confirmPassword={confirmPassword}
        onConfirmPasswordChange={vi.fn()}
      />
    </ThemeProvider>,
  ).replace(/<!-- -->/g, '');

describe('passwordStrength — regra de senha forte + confirmação (ReUI c-input-23)', () => {
  it('avalia cada requisito individualmente e só aprova quando os 5 são cumpridos', () => {
    expect(evaluatePasswordStrength('').score).toBe(0);
    expect(isStrongPassword('123456')).toBe(false);
    expect(isStrongPassword('senha123')).toBe(false);
    expect(isStrongPassword('Senha123')).toBe(false);
    expect(isStrongPassword('Senha@1')).toBe(false); // 7 chars
    expect(isStrongPassword('Senha@12')).toBe(true);
    expect(evaluatePasswordStrength('Senha@12')).toMatchObject({ score: 5, maxScore: 5, strong: true, label: 'Senha forte' });
  });

  it('passwordsMatch exige confirmação preenchida e idêntica', () => {
    expect(passwordsMatch('Senha@12', '')).toBe(false);
    expect(passwordsMatch('Senha@12', 'Senha@13')).toBe(false);
    expect(passwordsMatch('Senha@12', 'Senha@12')).toBe(true);
  });

  it('renderiza requisitos ficando verdes (emerald) conforme cumpridos + feedback da confirmação', () => {
    const weak = renderFields('abc', 'abd');
    expect(weak).toContain('aria-valuenow="1"');
    expect(weak).toContain('1/5 requisitos');
    expect(weak.match(/data-met="true"/g)).toHaveLength(1);
    expect(weak).toContain('As senhas não conferem');

    const strong = renderFields('Senha@123', 'Senha@123');
    expect(strong).toContain('aria-valuenow="5"');
    expect(strong).toContain('5/5 requisitos');
    expect(strong).toContain('Senha forte');
    expect(strong.match(/data-met="true"/g)).toHaveLength(5);
    expect(strong).toContain('text-emerald-600');
    expect(strong).toContain('As senhas conferem');
  });
});
