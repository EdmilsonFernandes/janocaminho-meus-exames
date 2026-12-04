import { useState } from 'react';
import { ClipboardPaste, X } from 'lucide-react';
import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot, sanitizeOtpValue } from '@/components/ui/input-otp';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';

export interface OtpInputProps {
  value: string;
  onChange: (v: string) => void;
  length?: number;
  disabled?: boolean;
}

/**
 * Input de código OTP no padrão ReUI (c-input-otp-6).
 * - Um único <input> nativo sobre os slots visuais: Backspace apaga sem travar,
 *   Ctrl+V / colar do Gboard / autofill one-time-code preenchem todos os dígitos.
 * - Ações rápidas acessíveis (≥ 44px): "Colar código" e "Limpar".
 */
export const OtpInput = ({ value, onChange, length = 6, disabled = false }: OtpInputProps) => {
  useReuiThemeSync();
  const [pasteHint, setPasteHint] = useState<string | null>(null);
  const splitAt = length === 6 ? 3 : 0;

  const handlePasteClick = async () => {
    setPasteHint(null);
    try {
      const text = await navigator.clipboard.readText();
      const digits = sanitizeOtpValue(text, length, true);
      if (digits) {
        onChange(digits);
      } else {
        setPasteHint('Nenhum número encontrado na área de transferência.');
      }
    } catch {
      setPasteHint('Toque nos quadradinhos e segure para colar o código.');
    }
  };

  return (
    <div className="dx-island flex flex-col items-center gap-2.5 [&_button]:font-[inherit]">
      <InputOTP
        value={value}
        onChange={onChange}
        maxLength={length}
        disabled={disabled}
        autoFocus
        aria-label="Código de verificação"
      >
        {splitAt > 0 ? (
          <>
            <InputOTPGroup>
              {Array.from({ length: splitAt }).map((_, i) => (
                <InputOTPSlot key={i} index={i} />
              ))}
            </InputOTPGroup>
            <InputOTPSeparator />
            <InputOTPGroup>
              {Array.from({ length: length - splitAt }).map((_, i) => (
                <InputOTPSlot key={splitAt + i} index={splitAt + i} />
              ))}
            </InputOTPGroup>
          </>
        ) : (
          <InputOTPGroup>
            {Array.from({ length }).map((_, i) => (
              <InputOTPSlot key={i} index={i} />
            ))}
          </InputOTPGroup>
        )}
      </InputOTP>

      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => void handlePasteClick()}
          className="inline-flex min-h-11 cursor-pointer touch-manipulation items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-primary transition-colors hover:border-primary/50 hover:bg-primary/5 disabled:opacity-50"
        >
          <ClipboardPaste className="size-3.5" aria-hidden="true" />
          Colar código
        </button>
        {value.length > 0 && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => { setPasteHint(null); onChange(''); }}
            aria-label="Limpar código"
            className="inline-flex min-h-11 cursor-pointer touch-manipulation items-center gap-1 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            <X className="size-3.5" aria-hidden="true" />
            Limpar
          </button>
        )}
      </div>

      {pasteHint && (
        <p role="status" className="m-0 text-center text-xs text-muted-foreground">
          {pasteHint}
        </p>
      )}
    </div>
  );
};
