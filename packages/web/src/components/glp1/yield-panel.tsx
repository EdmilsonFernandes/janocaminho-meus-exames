/**
 * "Quanto rende": quantas doses o frasco ou a caneta dá, por quantas semanas, até que dia —
 * e, se a pessoa disser quanto pagou, quanto sai cada dose e cada mês.
 *
 * Cada dose é um gomo da barra (entram em cascata). Na caneta, os gomos que ficam depois da
 * validade em uso aparecem tracejados: é remédio que sobra, mas vence.
 */
import { useId, useState } from 'react';
import { CalendarClock, Layers, TriangleAlert, Wallet } from 'lucide-react';
import { cn } from 'cn';
import { Input } from '@/components/ui/input';

const DAY = 86_400_000;
const num = (n: number, d = 2) => n.toLocaleString('pt-BR', { maximumFractionDigits: d });
// mínimo e máximo de casas juntos: só o máximo em 0 dá RangeError em WebView antigo (o mínimo padrão é 2)
const brl = (n: number) => { const d = n >= 100 ? 0 : 2; return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: d, maximumFractionDigits: d }); };
/** "1.500,50" e "1500,5" → 1500.5; "89.90" → 89.9 (ponto só é milhar quando vem seguido de 3 dígitos). */
export const parseBrl = (t: string): number => {
  const clean = t.replace(/[^\d.,]/g, '');
  const n = Number(clean.includes(',') ? clean.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(clean) ? clean.replace(/\./g, '') : clean);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const shortDay = (d: Date) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '').replace(' de ', ' ');

export function YieldPanel({ kind, totalMg, doseMg, doses, validDoses, inUseDays, leftoverMg, price, onPrice }: {
  kind: 'frasco' | 'caneta'; totalMg: number; doseMg: number; doses: number;
  /** Doses que cabem na validade em uso (só caneta). */
  validDoses?: number; inUseDays?: number; leftoverMg: number;
  price: number; onPrice: (n: number) => void;
}) {
  const priceId = useId();
  const [text, setText] = useState(() => (price > 0 ? price.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : ''));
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

      {/* Custo do tratamento: cartão próprio, com os três números lado a lado. */}
      <div className="flex flex-col rounded-xl border border-primary/25 bg-linear-to-br from-primary/8 to-card p-3">
        <div className="flex items-center justify-between gap-3">
          <label htmlFor={priceId} className="flex min-w-0 items-center gap-2">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary"><Wallet className="size-4" aria-hidden="true" /></span>
            <span className="flex min-w-0 flex-col">
              <span className="text-[0.8125rem] leading-tight font-semibold text-foreground">Custo do tratamento</span>
              <span className="text-xs leading-tight text-muted-foreground">Quanto pagou {kind === 'caneta' ? 'na caneta' : 'no frasco'}?</span>
            </span>
          </label>
          <span className="relative flex w-[7.25rem] shrink-0 items-center">
            <span className="pointer-events-none absolute left-3 text-sm font-medium text-muted-foreground">R$</span>
            <Input id={priceId} inputMode="decimal" value={text} placeholder="0" className="h-11 pl-9 text-right text-base font-semibold tabular-nums"
              onChange={(e) => {
                const t = e.target.value.replace(/[^\d.,]/g, '');
                setText(t);
                onPrice(parseBrl(t));
              }} />
          </span>
        </div>
        {perDose > 0 ? (
          <div className="mt-3 grid grid-cols-3 gap-2 border-0 border-t border-solid border-primary/15 pt-3" aria-live="polite">
            <Kpi label="por dose" value={brl(perDose)} main />
            <Kpi label="por mês" value={brl(perDose * 4.345)} />
            <Kpi label="por mg" value={brl(price / totalMg)} />
          </div>
        ) : (
          <p className="m-0 mt-2 text-xs text-muted-foreground">Digite o valor e veja quanto sai cada dose, cada mês e cada mg.</p>
        )}
        {perDose > 0 && expires ? <p className="m-0 mt-2 text-xs text-muted-foreground">Contando só as {usable} doses dentro da validade.</p> : null}
      </div>
    </div>
  );
}

function Kpi({ label, value, main }: { label: string; value: string; main?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col">
      <span className={cn('truncate leading-tight font-bold tabular-nums', main ? 'text-lg text-primary' : 'text-base text-foreground')}>{value}</span>
      <span className="text-[0.6875rem] text-muted-foreground">{label}</span>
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
