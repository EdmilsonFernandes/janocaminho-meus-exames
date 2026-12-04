import * as React from 'react';
import { MinusIcon } from 'lucide-react';
import { cn } from 'cn';

interface InputOTPContextValue {
  value: string;
  maxLength: number;
  isFocused: boolean;
  activeIndex: number;
  focusInput: () => void;
}

const InputOTPContext = React.createContext<InputOTPContextValue | null>(null);

export interface InputOTPProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'maxLength' | 'pattern'> {
  value?: string;
  onChange?: (value: string) => void;
  maxLength: number;
  /** Filtro de caracteres aceitos (padrão: somente dígitos). */
  pattern?: RegExp;
  containerClassName?: string;
  children: React.ReactNode;
}

/** Sanitiza entrada/colagem de código OTP (extrai dígitos e respeita maxLength). */
export function sanitizeOtpValue(raw: string, maxLength: number, digitsOnly = true): string {
  const cleaned = digitsOnly ? String(raw ?? '').replace(/\D/g, '') : String(raw ?? '').replace(/\s+/g, '');
  return cleaned.slice(0, maxLength);
}

/**
 * InputOTP (padrão ReUI / Base Nova — c-input-otp-6):
 * Usa UM único <input> nativo transparente sobre os slots visuais.
 * Isso elimina todos os bugs de foco/Backspace/colar/autofill do Gboard/Android WebView:
 *  - Backspace apaga instantaneamente, quantas vezes quiser;
 *  - Colar ("123456" ou "Código: 123-456") preenche todos os slots;
 *  - Autofill one-time-code funciona direto.
 */
export function InputOTP({
  value = '',
  onChange,
  maxLength,
  pattern,
  containerClassName,
  className,
  children,
  disabled,
  id,
  name,
  autoFocus,
  'aria-label': ariaLabel = 'Código de verificação',
  ...props
}: InputOTPProps) {
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [isFocused, setIsFocused] = React.useState(false);
  const digitsOnly = !pattern;

  const normalized = sanitizeOtpValue(value, maxLength, digitsOnly);
  const activeIndex = Math.min(normalized.length, maxLength - 1);

  const focusInput = React.useCallback(() => {
    const el = inputRef.current;
    if (!el || disabled) return;
    el.focus();
    const end = el.value.length;
    try { el.setSelectionRange(end, end); } catch { /* browsers sem selectionRange em numeric */ }
  }, [disabled]);

  const emit = React.useCallback(
    (raw: string) => {
      const next = pattern
        ? String(raw ?? '').split('').filter((ch) => pattern.test(ch)).join('').slice(0, maxLength)
        : sanitizeOtpValue(raw, maxLength, true);
      onChange?.(next);
    },
    [maxLength, onChange, pattern],
  );

  const ctx = React.useMemo<InputOTPContextValue>(
    () => ({ value: normalized, maxLength, isFocused, activeIndex, focusInput }),
    [normalized, maxLength, isFocused, activeIndex, focusInput],
  );

  return (
    <InputOTPContext.Provider value={ctx}>
      <div
        data-slot="input-otp"
        onClick={focusInput}
        className={cn('relative inline-flex items-center justify-center gap-2 select-none has-disabled:opacity-50', containerClassName)}
      >
        {children}
        <input
          {...props}
          ref={inputRef}
          id={id}
          name={name}
          type="text"
          inputMode={digitsOnly ? 'numeric' : 'text'}
          autoComplete="one-time-code"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          autoFocus={autoFocus}
          disabled={disabled}
          aria-label={ariaLabel}
          maxLength={maxLength}
          value={normalized}
          onChange={(e) => emit(e.target.value)}
          onPaste={(e) => {
            e.preventDefault();
            const pasted = e.clipboardData?.getData('text') ?? '';
            if (pasted) emit(pasted);
          }}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          className={cn(
            'absolute inset-0 h-full w-full cursor-text opacity-0 caret-transparent selection:bg-transparent',
            className,
          )}
        />
      </div>
    </InputOTPContext.Provider>
  );
}

export function InputOTPGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="input-otp-group"
      className={cn('flex items-center', className)}
      {...props}
    />
  );
}

export function InputOTPSlot({ index, className, ...props }: React.ComponentProps<'div'> & { index: number }) {
  const ctx = React.useContext(InputOTPContext);
  const char = ctx?.value[index] ?? '';
  const isActive = !!ctx?.isFocused && ctx.activeIndex === index;
  const hasFakeCaret = isActive && !char;

  return (
    <div
      data-slot="input-otp-slot"
      data-active={isActive ? 'true' : 'false'}
      data-filled={char ? 'true' : 'false'}
      className={cn(
        'relative flex h-12 w-11 items-center justify-center border-y border-r border-input bg-card text-xl font-bold text-foreground tabular-nums transition-all first:rounded-l-xl first:border-l last:rounded-r-xl',
        char && 'border-primary/70 bg-primary/5',
        isActive && 'z-10 border-primary ring-[3px] ring-primary/25',
        className,
      )}
      {...props}
    >
      {char}
      {hasFakeCaret && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true">
          <span className="h-5 w-0.5 animate-pulse rounded-full bg-primary" />
        </span>
      )}
    </div>
  );
}

export function InputOTPSeparator({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="input-otp-separator"
      role="separator"
      aria-hidden="true"
      className={cn('flex items-center text-muted-foreground/70', className)}
      {...props}
    >
      <MinusIcon className="size-4" />
    </div>
  );
}
