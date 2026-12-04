import { useId, useMemo, useState } from 'react';
import { Check, Eye, EyeOff, Lock, X } from 'lucide-react';
import { cn } from 'cn';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { evaluatePasswordStrength, passwordsMatch } from '@/utils/passwordStrength';

export interface PasswordStrengthFieldsProps {
  password: string;
  onPasswordChange: (value: string) => void;
  confirmPassword: string;
  onConfirmPasswordChange: (value: string) => void;
  passwordLabel?: string;
  confirmLabel?: string;
  disabled?: boolean;
}

const BAR_COLOR: Record<number, string> = {
  0: 'bg-border',
  1: 'bg-red-500',
  2: 'bg-orange-500',
  3: 'bg-amber-500',
  4: 'bg-green-500',
  5: 'bg-emerald-500',
};

/**
 * Campos de Senha Forte + Confirmar Senha no padrão oficial ReUI Ultimate (`c-input-23`):
 * - Barra segmentada de 5 níveis;
 * - Checklist ao vivo ficando verde conforme cada requisito é atendido;
 * - Segundo campo obrigatório "Confirmar senha" com validação instantânea.
 */
export function PasswordStrengthFields({
  password,
  onPasswordChange,
  confirmPassword,
  onConfirmPasswordChange,
  passwordLabel = 'Senha',
  confirmLabel = 'Confirmar senha',
  disabled = false,
}: PasswordStrengthFieldsProps) {
  useReuiThemeSync();
  const id = useId();
  const confirmId = `${id}-confirm`;
  const [showPwd, setShowPwd] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const strength = useMemo(() => evaluatePasswordStrength(password), [password]);
  const hasConfirm = confirmPassword.length > 0;
  const matches = passwordsMatch(password, confirmPassword);
  const activeColor = BAR_COLOR[strength.score] ?? 'bg-border';

  return (
    <div className="dx-island flex flex-col gap-3 [&_button]:font-[inherit]">
      {/* Campo 1: Senha */}
      <Field>
        <FieldLabel htmlFor={id} className="text-xs font-semibold text-muted-foreground">
          {passwordLabel}
        </FieldLabel>
        <div className="relative flex items-center">
          <Lock className="pointer-events-none absolute start-3 size-4 text-muted-foreground" aria-hidden="true" />
          <Input
            id={id}
            type={showPwd ? 'text' : 'password'}
            required
            disabled={disabled}
            autoComplete="new-password"
            aria-describedby={`${id}-strength`}
            placeholder="Crie uma senha forte"
            value={password}
            onChange={(e) => onPasswordChange(e.target.value)}
            className="h-12 rounded-xl border-border bg-card ps-9 pe-11 text-[15px] font-medium text-foreground"
          />
          <button
            type="button"
            disabled={disabled}
            aria-label={showPwd ? 'Ocultar senha' : 'Mostrar senha'}
            aria-pressed={showPwd}
            onClick={() => setShowPwd((v) => !v)}
            className="absolute end-0.5 flex size-11 cursor-pointer items-center justify-center rounded-xl border-0 bg-transparent text-muted-foreground transition-colors hover:text-foreground"
          >
            {showPwd ? <EyeOff className="size-4.5" aria-hidden="true" /> : <Eye className="size-4.5" aria-hidden="true" />}
          </button>
        </div>
      </Field>

      {/* Medidor segmentado ReUI c-input-23 + checklist verde ao vivo */}
      <div className="rounded-xl border border-border/80 bg-muted/35 p-3" id={`${id}-strength`}>
        <div
          role="progressbar"
          aria-label="Força da senha"
          aria-valuemin={0}
          aria-valuemax={strength.maxScore}
          aria-valuenow={strength.score}
          className="mb-2 flex gap-1.5"
        >
          {Array.from({ length: strength.maxScore }).map((_, i) => (
            <div
              key={i}
              className={cn(
                'h-1.5 flex-1 rounded-full transition-colors duration-300',
                i < strength.score ? activeColor : 'bg-border',
              )}
            />
          ))}
        </div>

        <div className="mb-2 flex items-center justify-between gap-2">
          <p className={cn(
            'm-0 text-xs font-bold',
            strength.strong ? 'text-emerald-600 dark:text-emerald-400' : 'text-foreground',
          )}>
            {strength.label}
          </p>
          <span className="text-[11px] font-semibold text-muted-foreground tabular-nums">
            {strength.score}/{strength.maxScore} requisitos
          </span>
        </div>

        <ul aria-label="Requisitos da senha" className="m-0 flex list-none flex-col gap-1 p-0">
          {strength.requirements.map((req) => (
            <li key={req.key} data-rule={req.key} data-met={req.met ? 'true' : 'false'} className="flex items-center gap-1.5">
              {req.met ? (
                <Check className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <X className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden="true" />
              )}
              <span className={cn(
                'text-xs transition-colors',
                req.met ? 'font-medium text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground',
              )}>
                {req.text}
                <span className="sr-only">{req.met ? ' — atendido' : ' — pendente'}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>

      {/* Campo 2: Confirmar senha */}
      <Field>
        <FieldLabel htmlFor={confirmId} className="text-xs font-semibold text-muted-foreground">
          {confirmLabel}
        </FieldLabel>
        <div className="relative flex items-center">
          <Lock className="pointer-events-none absolute start-3 size-4 text-muted-foreground" aria-hidden="true" />
          <Input
            id={confirmId}
            type={showConfirm ? 'text' : 'password'}
            required
            disabled={disabled}
            autoComplete="new-password"
            aria-invalid={hasConfirm && !matches}
            placeholder="Digite a senha novamente"
            value={confirmPassword}
            onChange={(e) => onConfirmPasswordChange(e.target.value)}
            className={cn(
              'h-12 rounded-xl border-border bg-card ps-9 pe-11 text-[15px] font-medium text-foreground',
              hasConfirm && !matches && 'border-destructive focus-visible:ring-destructive/25',
              hasConfirm && matches && 'border-emerald-500/70',
            )}
          />
          <button
            type="button"
            disabled={disabled}
            aria-label={showConfirm ? 'Ocultar confirmação de senha' : 'Mostrar confirmação de senha'}
            aria-pressed={showConfirm}
            onClick={() => setShowConfirm((v) => !v)}
            className="absolute end-0.5 flex size-11 cursor-pointer items-center justify-center rounded-xl border-0 bg-transparent text-muted-foreground transition-colors hover:text-foreground"
          >
            {showConfirm ? <EyeOff className="size-4.5" aria-hidden="true" /> : <Eye className="size-4.5" aria-hidden="true" />}
          </button>
        </div>
        {hasConfirm && (
          <p
            role="status"
            className={cn(
              'm-0 mt-1 flex items-center gap-1 text-xs font-semibold',
              matches ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive',
            )}
          >
            {matches ? <Check className="size-3.5" aria-hidden="true" /> : <X className="size-3.5" aria-hidden="true" />}
            {matches ? 'As senhas conferem' : 'As senhas não conferem'}
          </p>
        )}
      </Field>
    </div>
  );
}
