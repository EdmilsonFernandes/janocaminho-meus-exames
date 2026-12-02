/**
 * Seletor giratório da caneta: o anel serrilhado gira até a fração da dose cheia e o número
 * mostra os cliques.
 */
import { cn } from 'cn';
import { CountUp } from '@/components/motion/CountUp';

export function PenDial({ clicks, clicksFull, over = false, className }: { clicks: number; clicksFull: number; over?: boolean; className?: string }) {
  const frac = Math.max(0, Math.min(1, clicks / clicksFull));
  const R = 62; const C = 2 * Math.PI * R;
  const marks = Array.from({ length: 30 }, (_, i) => i);
  return (
    <div className={cn('relative size-32 shrink-0', className)} role="img" aria-label={`${clicks} cliques de ${clicksFull}`}>
      <svg viewBox="0 0 160 160" className="size-full">
        {/* anel serrilhado que gira (o "botão" da caneta) */}
        <g style={{ transform: `rotate(${frac * 360}deg)`, transformOrigin: '80px 80px', transition: 'transform 600ms cubic-bezier(0.22, 1, 0.36, 1)' }}>
          {marks.map((i) => {
            const a = (i / marks.length) * 2 * Math.PI;
            const x1 = 80 + Math.cos(a) * 72; const y1 = 80 + Math.sin(a) * 72;
            const x2 = 80 + Math.cos(a) * 77; const y2 = 80 + Math.sin(a) * 77;
            return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} className="stroke-foreground/30" strokeWidth={i === 0 ? 2.4 : 1.2} strokeLinecap="round" />;
          })}
        </g>
        <circle cx="80" cy="80" r={R} className="fill-card stroke-muted" strokeWidth="9" />
        <circle cx="80" cy="80" r={R} fill="none" strokeWidth="9" strokeLinecap="round"
          className={cn(over ? 'stroke-destructive' : 'stroke-primary')}
          strokeDasharray={C} strokeDashoffset={C * (1 - frac)}
          transform="rotate(-90 80 80)"
          style={{ transition: 'stroke-dashoffset 600ms cubic-bezier(0.22, 1, 0.36, 1)' }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <CountUp value={clicks} duration={450} className={cn('text-4xl leading-none font-bold tabular-nums', over ? 'text-destructive' : 'text-foreground')} />
        <span className="mt-0.5 text-xs font-medium text-muted-foreground">cliques</span>
      </div>
    </div>
  );
}
