// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { OtpInput } from './OtpInput';
import { sanitizeOtpValue } from './ui/input-otp';

const theme = createTheme();
const render = (value: string, length = 6) =>
  renderToString(
    <ThemeProvider theme={theme}>
      <OtpInput value={value} onChange={vi.fn()} length={length} />
    </ThemeProvider>,
  ).replace(/<!-- -->/g, '');

describe('OtpInput (ReUI c-input-otp-6) — colar, apagar e renderização', () => {
  it('sanitizeOtpValue extrai dígitos ao colar código com texto/hífen e permite apagar tudo', () => {
    expect(sanitizeOtpValue('123456', 6)).toBe('123456');
    expect(sanitizeOtpValue('Seu código é 482-910!', 6)).toBe('482910');
    expect(sanitizeOtpValue('123456789', 6)).toBe('123456');
    // simula Backspace sucessivo até zerar o campo
    expect(sanitizeOtpValue('12345', 6)).toBe('12345');
    expect(sanitizeOtpValue('', 6)).toBe('');
  });

  it('renderiza 6 slots ReUI (3-3 com separador), 1 input nativo one-time-code e botão Colar código', () => {
    const empty = render('');
    expect(empty.match(/data-slot="input-otp-slot"/g)).toHaveLength(6);
    expect(empty).toContain('data-slot="input-otp-separator"');
    expect(empty).toContain('autoComplete="one-time-code"');
    expect(empty).toContain('inputMode="numeric"');
    expect(empty).toContain('Colar código');
    expect(empty).not.toContain('aria-label="Limpar código"');

    const filled = render('482910');
    expect(filled.match(/data-filled="true"/g)).toHaveLength(6);
    expect(filled).toContain('value="482910"');
    expect(filled).toContain('aria-label="Limpar código"');
  });
});
