import type { ReactNode } from 'react';
import { Check, TriangleAlert } from 'lucide-react';
import { cn } from 'cn';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';

/**
 * Alergia do paciente, para a folha dizer sempre em que pé ela está. "Não informada" e "não carregou"
 * são estados diferentes de "negada": os dois primeiros pedem confirmação, nunca sugerem que não há.
 */
export type DocAllergy =
  | { state: 'has'; text: string }
  | { state: 'unreported' }
  | { state: 'denied' }
  | { state: 'unavailable' };

/**
 * Moldura única dos montadores (pedido de exames e receita): o médico sempre vê
 * O QUE está fazendo (título), PARA QUEM (paciente), EM QUE PASSO está (1 · 2) e a
 * próxima ação (uma só, fixa no rodapé). O miolo rola; cabeçalho e rodapé ficam.
 * O cabeçalho também leva a alergia do paciente (04/12/26): a folha abre por cima da ficha e, sem isto,
 * o médico prescrevia sem ver que o paciente é alérgico.
 */
export function DocSheet({ open, onOpenChange, title, patientName, steps, step, onStep, children, footer, allergy }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  patientName: string;
  steps: readonly string[];
  step: number;
  /** Só permite voltar para um passo já feito. */
  onStep: (i: number) => void;
  children: ReactNode;
  footer: ReactNode;
  /** null = ainda carregando (não mostra nada); ausência de alergia só se afirma quando o paciente negou. */
  allergy?: DocAllergy | null;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="!w-full gap-0 bg-background p-0 text-foreground sm:!max-w-2xl">
        <SheetHeader className="gap-2.5 border-b border-border bg-card px-4 pt-[calc(12px+env(safe-area-inset-top,0px))] pb-3 pr-14">
          <div className="flex min-w-0 flex-col">
            <SheetTitle className="text-lg font-semibold leading-tight">{title}</SheetTitle>
            {/* nome inteiro em até 2 linhas: "Para Maria Aparecida Fernandes da S…" não identifica o paciente */}
            <SheetDescription className="line-clamp-2 break-words text-sm text-muted-foreground">Para <span className="font-semibold text-foreground">{patientName}</span></SheetDescription>
          </div>
          {allergy?.state === 'has' ? (
            <p role="note" aria-label={`Alergia: ${allergy.text}`} className="m-0 flex items-start gap-1.5 rounded-lg border border-solid border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-sm leading-snug text-foreground">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
              <span><span className="font-semibold text-destructive">Alergia:</span> {allergy.text}</span>
            </p>
          ) : allergy?.state === 'unreported' ? (
            <p role="note" className="m-0 flex items-start gap-1.5 rounded-lg border border-solid border-warning/50 bg-warning/10 px-2.5 py-1.5 text-sm leading-snug text-foreground">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
              <span>Alergias <span className="font-semibold">não informadas</span> pelo paciente — confirme antes de prescrever.</span>
            </p>
          ) : allergy?.state === 'unavailable' ? (
            <p role="note" className="m-0 flex items-start gap-1.5 rounded-lg border border-solid border-warning/50 bg-warning/10 px-2.5 py-1.5 text-sm leading-snug text-foreground">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
              <span>Alergias <span className="font-semibold">não carregaram</span> — confirme com o paciente antes de prescrever.</span>
            </p>
          ) : allergy?.state === 'denied' ? (
            <p role="note" className="m-0 text-xs text-muted-foreground">Paciente informa que não tem alergias.</p>
          ) : null}
          <ol className="m-0 flex list-none items-center gap-2 p-0" aria-label="Passos">
            {steps.map((s, i) => {
              const state = i < step ? 'done' : i === step ? 'current' : 'next';
              const inner = (
                <>
                  <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums', state === 'current' ? 'bg-primary text-primary-foreground' : state === 'done' ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground')}>
                    {state === 'done' ? <Check className="size-3.5" aria-hidden="true" /> : i + 1}
                  </span>
                  <span className={cn('truncate text-sm', state === 'current' ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground')}>{s}</span>
                </>
              );
              return (
                <li key={s} className="flex min-w-0 items-center gap-2" aria-current={state === 'current' ? 'step' : undefined}>
                  {i > 0 ? <span className="h-px w-5 shrink-0 bg-border" aria-hidden="true" /> : null}
                  {state === 'done'
                    ? <button type="button" onClick={() => onStep(i)} className="-my-2 flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent p-0 font-[inherit] hover:opacity-80">{inner}</button>
                    : <span className="flex min-w-0 items-center gap-2">{inner}</span>}
                </li>
              );
            })}
          </ol>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
        <div className="border-t border-border bg-card px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom,0px))] shadow-[0_-6px_20px_rgba(15,23,42,.06)]">{footer}</div>
      </SheetContent>
    </Sheet>
  );
}

/** Título de seção dentro do miolo. */
export const DocSection = ({ title, hint, action, children, className }: { title: string; hint?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={cn('flex flex-col gap-2.5 px-4 py-4', className)}>
    <div className="flex items-end justify-between gap-3">
      <div className="flex min-w-0 flex-col">
        <h3 className="m-0 text-sm font-semibold text-foreground">{title}</h3>
        {hint ? <p className="m-0 text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      {action}
    </div>
    {children}
  </section>
);

/** Chip de escolha (44px de alvo): marcado = cor da marca + ✓ (nunca só cor). */
export const PickChip = ({ on, onClick, children, count }: { on: boolean; onClick: () => void; children: ReactNode; count?: number }) => (
  <button type="button" aria-pressed={on} onClick={onClick}
    className={cn('inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-solid px-3.5 text-sm font-medium font-[inherit] transition-colors',
      on ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card text-foreground hover:bg-muted')}>
    {on ? <Check className="size-4 shrink-0" aria-hidden="true" /> : null}
    <span className="truncate">{children}</span>
    {count != null ? <span className={cn('text-xs tabular-nums', on ? 'text-primary/80' : 'text-muted-foreground')}>{count}</span> : null}
  </button>
);
