/**
 * Peso ao longo do tratamento: a linha do peso com uma marca em cada aplicação e a variação
 * desde o começo. Mostra o que aconteceu — não atribui a mudança ao remédio nem promete
 * resultado. Sem peso registrado, convida a registrar o de hoje.
 */
import { useId, useMemo, useState } from 'react';
import { Scale, TrendingDown, TrendingUp } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CountUp } from '@/components/motion/CountUp';
import { weightSummary, type WeightPoint } from '@/utils/glp1Calculator';

const W = 340; const H = 150; const PL = 8; const PR = 8; const PT = 22; const PB = 24;
const DAY = 86_400_000;
const kg = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const shortDay = (t: number) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

export function WeightTrend({ weights, doses, startedAt, onAdd, saving = false, now = Date.now() }: {
  weights: WeightPoint[];
  doses: Array<{ at: number; mg: number }>;
  startedAt: number;
  /** Registrar o peso de hoje (kg). */
  onAdd: (kg: number) => void;
  saving?: boolean;
  now?: number;
}) {
  const uid = useId().replace(/:/g, '');
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const sum = useMemo(() => weightSummary(weights, startedAt), [weights, startedAt]);

  const chart = useMemo(() => {
    const from = Math.min(startedAt, sum.baseline?.at ?? startedAt) - 3 * DAY;
    const pts = weights.filter((w) => w.at >= from && w.kg > 20 && w.kg < 400).sort((a, b) => a.at - b.at);
    if (pts.length < 2) return null;
    const to = Math.max(now, pts[pts.length - 1].at) + 2 * DAY;
    const lo = Math.min(...pts.map((p) => p.kg)); const hi = Math.max(...pts.map((p) => p.kg));
    const pad = Math.max(0.6, (hi - lo) * 0.18);
    const x = (t: number) => PL + ((t - from) / (to - from)) * (W - PL - PR);
    const y = (v: number) => PT + (1 - (v - (lo - pad)) / (hi + pad - (lo - pad))) * (H - PT - PB);
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.at).toFixed(1)} ${y(p.kg).toFixed(1)}`).join(' ');
    // marca de aplicação; o rótulo em mg aparece só quando a dose muda
    let prev = -1;
    const marks = doses.filter((q) => q.at >= from && q.at <= to).sort((a, b) => a.at - b.at).map((q) => { const changed = q.mg !== prev; prev = q.mg; return { x: x(q.at), mg: q.mg, changed }; });
    return { d, area: `${d} L${x(pts[pts.length - 1].at).toFixed(1)} ${H - PB} L${x(pts[0].at).toFixed(1)} ${H - PB} Z`, dots: pts.map((p) => ({ x: x(p.at), y: y(p.kg) })), marks, todayX: x(now), first: pts[0], last: pts[pts.length - 1], xLast: x(pts[pts.length - 1].at), yLast: y(pts[pts.length - 1].kg), from, to };
  }, [weights, doses, startedAt, sum.baseline, now]);

  const submit = () => {
    const n = Number(text.replace(',', '.'));
    if (!(n > 20 && n < 400)) return;
    onAdd(Math.round(n * 10) / 10);
    setText(''); setAdding(false);
  };
  const down = (sum.deltaKg ?? 0) < 0;
  const flat = sum.deltaKg === 0;

  return (
    <div className="flex flex-col gap-3">
      {sum.deltaKg != null && sum.baseline && sum.latest ? (
        <div className="flex items-end justify-between gap-3">
          <div className="flex min-w-0 flex-col">
            <span className="text-xs font-medium text-muted-foreground">Desde o começo do tratamento</span>
            <span className={cn('flex items-baseline gap-1.5 text-4xl leading-none font-bold tracking-tight tabular-nums', flat ? 'text-foreground' : down ? 'text-success' : 'text-foreground')}>
              {flat ? null : down ? <TrendingDown className="size-6 self-center" aria-hidden="true" /> : <TrendingUp className="size-6 self-center" aria-hidden="true" />}
              <CountUp value={sum.deltaKg} duration={700} format={(v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${kg(Math.abs(v))}`} />
              <span className="text-lg">kg</span>
            </span>
            <span className="mt-1 text-xs text-muted-foreground tabular-nums">{kg(sum.baseline.kg)} kg em {shortDay(sum.baseline.at)} → {kg(sum.latest.kg)} kg em {shortDay(sum.latest.at)} · {sum.days} dias</span>
          </div>
        </div>
      ) : sum.latest ? (
        <p className="m-0 text-sm text-muted-foreground">Último peso: <strong className="font-semibold text-foreground tabular-nums">{kg(sum.latest.kg)} kg</strong> em {shortDay(sum.latest.at)}. {sum.baseline ? 'Registre mais um para ver a evolução.' : 'Não há peso registrado perto do início do tratamento; a evolução aparece a partir das próximas medidas.'}</p>
      ) : (
        <p className="m-0 text-sm text-muted-foreground">Registre o seu peso para acompanhar a evolução ao lado das aplicações.</p>
      )}

      {chart ? (
        <figure className="m-0 flex flex-col gap-1.5">
          <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`Peso de ${kg(chart.first.kg)} kg para ${kg(chart.last.kg)} kg, com ${chart.marks.length} aplicações marcadas`}>
            <defs>
              <linearGradient id={`${uid}-w`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" style={{ stopColor: 'var(--primary)', stopOpacity: 0.22 }} />
                <stop offset="1" style={{ stopColor: 'var(--primary)', stopOpacity: 0.02 }} />
              </linearGradient>
            </defs>
            <line x1={PL} y1={H - PB} x2={W - PR} y2={H - PB} style={{ stroke: 'var(--border)' }} strokeWidth="1" />
            {/* aplicações: traço fino de cima a baixo + bolinha na base */}
            {chart.marks.map((m, i) => (
              <g key={i}>
                <line x1={m.x} y1={PT - 4} x2={m.x} y2={H - PB} style={{ stroke: 'var(--primary)', strokeOpacity: 0.18 }} strokeWidth="1" />
                <circle cx={m.x} cy={H - PB} r="3" strokeWidth="1.5" style={{ fill: 'var(--card)', stroke: 'var(--primary)' }} />
                {m.changed ? <text x={Math.min(W - 18, Math.max(18, m.x))} y={PT - 8} textAnchor="middle" fontSize="9" fontWeight="600" style={{ fill: 'var(--primary)' }} className="tabular-nums">{m.mg.toLocaleString('pt-BR')} mg</text> : null}
              </g>
            ))}
            <path d={chart.area} fill={`url(#${uid}-w)`} />
            <path d={chart.d} fill="none" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" style={{ stroke: 'var(--primary)' }} pathLength={1} strokeDasharray="1" className="motion-safe:animate-[dx-draw_.9s_ease-out_both]" />
            {chart.dots.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="2.6" strokeWidth="1.4" style={{ fill: 'var(--card)', stroke: 'var(--primary)' }} />)}
            <circle cx={chart.xLast} cy={chart.yLast} r="4.5" strokeWidth="2" style={{ fill: 'var(--primary)', stroke: 'var(--card)' }} />
            {/* a linha do hoje */}
            <line x1={chart.todayX} y1={PT - 2} x2={chart.todayX} y2={H - PB} style={{ stroke: 'var(--foreground)', strokeOpacity: 0.35 }} strokeWidth="1" strokeDasharray="3 3" />
            <text x={Math.min(W - 14, chart.todayX)} y={H - 8} textAnchor="middle" fontSize="9" fontWeight="600" style={{ fill: 'var(--muted-foreground)' }}>hoje</text>
            <text x={PL} y={H - 8} fontSize="9" style={{ fill: 'var(--muted-foreground)' }} className="tabular-nums">{shortDay(chart.from + 3 * DAY)}</text>
          </svg>
          <style>{'@keyframes dx-draw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}'}</style>
          <figcaption className="text-xs text-muted-foreground">Linha = seu peso. Bolinhas na base = aplicações; o número em mg aparece quando a dose muda.</figcaption>
        </figure>
      ) : null}

      {adding ? (
        <div className="flex items-end gap-2">
          <label className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">Peso de hoje</span>
            <span className="relative flex items-center">
              <Input autoFocus inputMode="decimal" value={text} placeholder="ex.: 84,5" className="h-11 pr-10 text-base tabular-nums"
                onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, '').slice(0, 6))} onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} />
              <span className="pointer-events-none absolute right-3 text-sm text-muted-foreground">kg</span>
            </span>
          </label>
          <Button size="lg" className="h-11 px-5" disabled={saving || !(Number(text.replace(',', '.')) > 20)} onClick={submit}>Salvar</Button>
        </div>
      ) : (
        <Button variant="outline" size="lg" className="h-11 w-full" onClick={() => setAdding(true)}><Scale aria-hidden="true" />Registrar peso de hoje</Button>
      )}
      <p className="m-0 text-xs text-muted-foreground">O gráfico mostra o que aconteceu com o seu peso; ele não diz o motivo. Converse com o seu médico sobre o resultado.</p>
    </div>
  );
}
