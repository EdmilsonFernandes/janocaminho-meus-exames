/**
 * "Quanto rende": quantas doses o frasco ou a caneta dá, por quantas semanas, até que dia —
 * e, se a pessoa disser quanto pagou, quanto sai cada dose e cada mês.
 *
 * Cada dose é um gomo da barra (entram em cascata). Na caneta, os gomos que ficam depois da
 * validade em uso aparecem tracejados: é remédio que sobra, mas vence.
 */
import { useState } from 'react';
import { CalendarClock, Coins, Layers, TriangleAlert } from 'lucide-react';
import { cn } from 'cn';
import { NumField } from './num-field';

const DAY = 86_400_000;
const num = (n: number, d = 2) => n.toLocaleString('pt-BR', { maximumFractionDigits: d });
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: n >= 100 ? 0 : 2 });
const shortDay = (d: Date) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '').replace(' de ', ' ');

export function YieldPanel({ kind, totalMg, doseMg, doses, validDoses, inUseDays, leftoverMg, price, onPrice }: {
  kind: 'frasco' | 'caneta'; totalMg: number; doseMg: number; doses: number;
  /** Doses que cabem na validade em uso (só caneta). */
  validDoses?: number; inUseDays?: number; leftoverMg: number;
  price: number; onPrice: (n: number) => void;
}) {
  const [askPrice, setAskPrice] = useState(price > 0);
  const usable = Math.min(doses, validDoses ?? doses);
  const expires = usable < doses;
  const until = usable > 0 ? new Date(Date.now() + (usable - 1) * 7 * DAY) : null;
  const cells = Math.min(doses, 24);
  const perDose = price > 0 && usable > 0 ? price / usable : 0;

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">Quanto rende {kind === 'caneta' ? 'esta caneta' : 'este frasco'}</span>
        <span className="text-xs text-muted-foreground tabular-nums">{num(totalMg)} mg{kind === 'caneta' ? ' totais' : ''} ÷ {num(doseMg)} mg</span>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {expires ? (
          <>
            <Stat icon={Layers} value={String(doses)} label="doses na caneta" />
            <Stat icon={CalendarClock} value={String(usable)} label={`dentro de ${inUseDays} dias`} />
          </>
        ) : (
          <>
            <Stat icon={Layers} value={String(usable)} label={usable === 1 ? 'dose' : 'doses'} />
            <Stat icon={CalendarClock} value={String(usable)} label={usable === 1 ? 'semana' : 'semanas'} />
          </>
        )}
        <Stat icon={CalendarClock} value={until ? shortDay(until) : '—'} label="acaba em" small />
      </div>

      {/* um gomo por dose */}
      <div className="flex gap-[3px]" role="img" aria-label={`${usable} doses de ${num(doseMg)} mg${expires ? `; ${doses - usable} ficam fora da validade` : ''}`}>
        {Array.from({ length: cells }, (_, i) => {
          const late = i >= usable;
          return (
            <span key={`${cells}-${i}`}
              className={cn('h-3 min-w-0 flex-1 origin-bottom rounded-[3px] motion-safe:animate-[dx-yield-in_.35s_ease-out_both]', late ? 'border border-dashed border-warning/70 bg-transparent' : i === 0 ? 'bg-primary' : 'bg-primary/45')}
              style={{ animationDelay: `${i * 22}ms` }} />
          );
        })}
      </div>
      <style>{'@keyframes dx-yield-in{from{opacity:0;transform:scaleY(.3)}to{opacity:1;transform:scaleY(1)}}'}</style>

      {expires ? (
        <p className="m-0 flex items-start gap-1.5 text-xs text-warning-foreground"><TriangleAlert className="mt-px size-3.5 shrink-0 text-warning" aria-hidden="true" />
          A caneta vale {inUseDays} dias depois do primeiro uso: o remédio daria para {doses} doses, mas só {usable} cabem no prazo.
        </p>
      ) : leftoverMg > 0 ? (
        <p className="m-0 text-xs text-muted-foreground">Sobram {num(leftoverMg)} mg no fim, menos que uma dose.</p>
      ) : null}

      {askPrice ? (
        <div className="flex items-end gap-3">
          <div className="w-32 shrink-0"><NumField label={`Quanto pagou (${kind === 'caneta' ? 'caneta' : 'frasco'})`} unit="R$" value={price} onChange={onPrice} placeholder="0" /></div>
          {perDose > 0 ? (
            <div className="flex min-w-0 flex-col pb-1">
              <span className="text-lg leading-tight font-bold text-foreground tabular-nums">{brl(perDose)} <span className="text-xs font-medium text-muted-foreground">por dose</span></span>
              <span className="text-xs text-muted-foreground tabular-nums">{brl(perDose * 4.345)} por mês · {brl(price / totalMg)} por mg{expires ? ' (contando só as doses dentro da validade)' : ''}</span>
            </div>
          ) : <span className="pb-2 text-xs text-muted-foreground">Mostra o custo de cada dose e de cada mês.</span>}
        </div>
      ) : (
        <button type="button" onClick={() => setAskPrice(true)} className="flex h-11 cursor-pointer touch-manipulation items-center gap-1.5 self-start border-0 bg-transparent p-0 font-[inherit] text-sm font-medium text-primary select-none">
          <Coins className="size-4" aria-hidden="true" />Quanto sai cada dose?
        </button>
      )}
    </div>
  );
}

function Stat({ icon: Icon, value, label, small }: { icon: typeof Layers; value: string; label: string; small?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col rounded-lg bg-muted/60 px-2.5 py-2">
      <span className="flex items-center gap-1 text-[0.6875rem] leading-tight text-muted-foreground"><Icon className="size-3 shrink-0" aria-hidden="true" /><span className="truncate">{label}</span></span>
      <span className={cn('truncate leading-tight font-bold text-foreground tabular-nums', small ? 'text-base' : 'text-xl')}>{value}</span>
    </div>
  );
}
