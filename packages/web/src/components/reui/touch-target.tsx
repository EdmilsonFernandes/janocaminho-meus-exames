import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface TouchTargetProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode;
}

/**
 * TouchTarget — alvo de toque ≥ 44px SEM mudar o visual (evolução 03/12, frente TOUCH).
 *
 * O botão de verdade mede 44px de altura mínima (WCAG 2.5.5 / regra de acabamento do app); o
 * conteúdo — a pílula, o texto, o quadrado com borda — continua do tamanho original no centro.
 * A margem vertical negativa (-6px) devolve o espaço que a área invisível ocuparia, então a barra
 * onde o botão vive fica com a mesma altura de antes; os 6px a mais caem DENTRO do padding do pai
 * (use em contêiner com ≥ 6px de respiro vertical em volta).
 *
 * O filho NÃO deve ser outro botão/link (controle aninhado é HTML inválido): o visual é um <span>.
 * Hover do visual: use `group-hover:` no filho (o botão leva a classe `group`).
 *
 *   <TouchTarget onClick={…} aria-label="Voltar ao início" className="-mx-1.5">
 *     <span className="flex size-8 items-center justify-center rounded-xl border border-border/70 bg-background group-hover:bg-muted">
 *       <ArrowLeft className="size-4" />
 *     </span>
 *   </TouchTarget>
 */
export function TouchTarget({ children, className, type = 'button', ...props }: TouchTargetProps) {
  return (
    <button
      type={type}
      {...props}
      className={cn(
        'group -my-1.5 inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        className,
      )}
    >
      {children}
    </button>
  );
}
