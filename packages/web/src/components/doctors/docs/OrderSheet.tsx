import { useState } from 'react';
import { ArrowDown, ArrowUp, Check, Clock, FileCheck2, Printer, RotateCcw } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Badge } from '@/components/reui/badge';

export type OrderResult = { examId: string; examTitle: string | null; at: string; valueNumeric: number | null; valueText: string | null; unit: string | null; refLow: number | null; refHigh: number | null; refText: string | null; flag: string | null; isAbnormal: boolean };
export type OrderItem = { name: string; canonical: string; status: 'done' | 'manual' | 'pending'; by?: 'doctor' | 'patient'; result: OrderResult | null };
export type ExamOrder = {
  id: string; createdAt: string; dueAt: string | null; indication: string; planned: boolean; items: OrderItem[]; done: number; total: number; abnormal: number; state: 'waiting' | 'partial' | 'complete' | 'expired';
  /** Como o pedido saiu na hora (imprimir de novo repete a mesma folha). Ausente em resposta de servidor antigo. */
  convenio?: string; split?: boolean;
};

export const ORDER_STATE: Record<ExamOrder['state'], { label: string; variant: 'success-light' | 'primary-light' | 'warning-light' | 'outline' }> = {
  complete: { label: 'Completo', variant: 'success-light' },
  partial: { label: 'Parcial', variant: 'primary-light' },
  waiting: { label: 'Aguardando', variant: 'outline' },
  expired: { label: 'Prazo vencido', variant: 'warning-light' },
};

const num = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
export const orderDay = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
const valueOf = (r: OrderResult) => (r.valueNumeric != null ? `${num(r.valueNumeric)}${r.unit ? ` ${r.unit}` : ''}` : r.valueText ?? '—');
const refOf = (r: OrderResult) => r.refText ? `ref. ${r.refText}` : r.refLow != null && r.refHigh != null ? `ref. ${num(r.refLow)}–${num(r.refHigh)}` : r.refHigh != null ? `ref. até ${num(r.refHigh)}` : r.refLow != null ? `ref. a partir de ${num(r.refLow)}` : '';
/** Direção escrita junto da cor (nunca só cor): usa a sinalização do próprio laudo. */
const sideOf = (r: OrderResult): 'acima' | 'abaixo' | 'fora' | null => {
  if (!r.isAbnormal) return null;
  if (r.flag === 'HIGH' || (r.valueNumeric != null && r.refHigh != null && r.valueNumeric > r.refHigh)) return 'acima';
  if (r.flag === 'LOW' || (r.valueNumeric != null && r.refLow != null && r.valueNumeric < r.refLow)) return 'abaixo';
  return 'fora';
};

/** Barra de progresso do pedido: quantos exames já têm resultado. */
export const OrderProgress = ({ done, total, className }: { done: number; total: number; className?: string }) => (
  <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', className)} role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label={`${done} de ${total} exames com resultado`}>
    <div className="h-full rounded-full bg-primary" style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} />
  </div>
);

/**
 * O pedido aberto: cada exame pedido e, logo abaixo, o resultado que o paciente enviou depois dele.
 * O que não veio fica "aguardando", com baixa manual para laudo recebido em papel.
 */
export function OrderSheet({ order, patientName, onOpenChange, onReceived, onReprint, onReorder }: {
  order: ExamOrder | null;
  patientName: string;
  onOpenChange: (o: boolean) => void;
  onReceived: (order: ExamOrder, item: OrderItem, received: boolean) => Promise<void>;
  onReprint: (order: ExamOrder) => void;
  /** Abre um pedido novo já com estes exames (os pendentes, ou todos quando não há pendente). */
  onReorder: (exams: string[]) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const pending = order ? order.items.filter((i) => i.status === 'pending') : [];
  const mark = async (item: OrderItem, received: boolean) => {
    if (!order) return;
    setBusy(item.canonical);
    try { await onReceived(order, item, received); } finally { setBusy(null); }
  };
  return (
    <Sheet open={!!order} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="!w-full gap-0 bg-background p-0 text-foreground sm:!max-w-xl">
        {order ? (
          <>
            <SheetHeader className="gap-2.5 border-b border-border bg-card px-4 pt-[calc(12px+env(safe-area-inset-top,0px))] pb-3 pr-14">
              <div className="flex min-w-0 flex-col">
                <SheetTitle className="text-lg font-semibold leading-tight">Pedido de {orderDay(order.createdAt)}</SheetTitle>
                <SheetDescription className="truncate text-sm text-muted-foreground">Para <span className="font-semibold text-foreground">{patientName}</span></SheetDescription>
              </div>
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="m-0 text-sm text-foreground"><span className="font-semibold tabular-nums">{order.done} de {order.total}</span> com resultado{order.abnormal > 0 ? <span className="text-muted-foreground"> · {order.abnormal} fora da faixa</span> : null}</p>
                  <Badge variant={ORDER_STATE[order.state].variant} size="lg">{ORDER_STATE[order.state].label}</Badge>
                </div>
                <OrderProgress done={order.done} total={order.total} />
                {order.dueAt && order.state !== 'complete' ? <p className="m-0 text-xs text-muted-foreground">{order.state === 'expired' ? 'Prazo de coleta venceu em' : 'Prazo de coleta até'} {orderDay(order.dueAt)}</p> : null}
              </div>
            </SheetHeader>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
              {order.indication ? <p className="m-0 mb-3 rounded-xl border border-solid border-border bg-card px-3 py-2 text-sm text-foreground"><span className="text-xs font-medium text-muted-foreground">Indicação clínica: </span>{order.indication}</p> : null}
              <ul className="m-0 flex list-none flex-col overflow-hidden rounded-xl border border-solid border-border bg-card p-0">
                {order.items.map((it, i) => {
                  const r = it.result;
                  const side = r ? sideOf(r) : null;
                  return (
                    <li key={it.canonical || it.name} className={cn('flex items-start gap-3 px-3 py-2.5', i > 0 && 'border-0 border-t border-solid border-border')}>
                      <span className={cn('mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full', it.status === 'done' ? 'bg-primary/12 text-primary' : it.status === 'manual' ? 'bg-muted text-foreground' : 'bg-muted text-muted-foreground')} aria-hidden="true">
                        {it.status === 'done' ? <Check className="size-4" /> : it.status === 'manual' ? <FileCheck2 className="size-4" /> : <Clock className="size-4" />}
                      </span>
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="text-sm font-semibold text-foreground">{it.name}</span>
                        {r ? (
                          <>
                            <span className="flex flex-wrap items-baseline gap-x-2">
                              <span className="text-base font-semibold text-foreground tabular-nums">{valueOf(r)}</span>
                              {side ? (
                                <span className="inline-flex items-center gap-0.5 text-xs font-bold text-warning">
                                  {side === 'acima' ? <ArrowUp className="size-3.5" aria-hidden="true" /> : side === 'abaixo' ? <ArrowDown className="size-3.5" aria-hidden="true" /> : null}
                                  {side === 'fora' ? 'fora da faixa' : `${side} da faixa`}
                                </span>
                              ) : <span className="text-xs text-muted-foreground">dentro da faixa</span>}
                            </span>
                            <span className="text-xs text-muted-foreground">{[refOf(r), `resultado de ${orderDay(r.at)}`].filter(Boolean).join(' · ')}</span>
                          </>
                        ) : it.status === 'manual' ? (
                          <span className="text-xs text-muted-foreground">{it.by === 'patient' ? 'O paciente informou que fez; o laudo não veio pelo app.' : 'Baixa manual: resultado recebido fora do app.'}</span>
                        ) : (
                          <span className="text-xs text-muted-foreground">Aguardando o paciente enviar o resultado.</span>
                        )}
                      </div>
                      {it.status === 'pending' ? (
                        <Button variant="outline" className="h-11 shrink-0 px-3 text-xs" disabled={busy === it.canonical} onClick={() => void mark(it, true)}>Recebi em papel</Button>
                      ) : it.status === 'manual' && it.by !== 'patient' ? (
                        <Button variant="ghost" className="h-11 shrink-0 bg-transparent px-3 text-xs text-muted-foreground underline underline-offset-2" disabled={busy === it.canonical} onClick={() => void mark(it, false)}>Desfazer</Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              <p className="m-0 mt-3 text-xs text-muted-foreground">Um exame é dado como feito quando o paciente envia, depois do pedido, um laudo com esse exame. Exames de imagem e laudos em papel precisam de baixa manual.</p>
            </div>

            <div className="flex gap-2 border-t border-border bg-card px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom,0px))] shadow-[0_-6px_20px_rgba(15,23,42,.06)]">
              <Button variant="outline" className="h-12 shrink-0 px-4 text-base" onClick={() => onReprint(order)}><Printer aria-hidden="true" />Imprimir</Button>
              <Button className="h-12 min-w-0 flex-1 text-base" onClick={() => onReorder((pending.length ? pending : order.items).map((i) => i.name))}>
                <RotateCcw aria-hidden="true" /><span className="truncate">{pending.length && pending.length < order.total ? (pending.length === 1 ? 'Pedir o pendente' : `Pedir os ${pending.length} pendentes`) : 'Pedir de novo'}</span>
              </Button>
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
