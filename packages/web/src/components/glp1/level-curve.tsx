/**
 * Curva estimada do remédio no corpo (média de estudos, não é medida). Marca o dia de hoje
 * e cada aplicação. Sem biblioteca de gráfico: um caminho SVG leve.
 */
import { useMemo } from 'react';
import { levelSeries, type DrugInfo } from '@/utils/glp1Calculator';

const DAY = 86_400_000;
const W = 340; const H = 150; const PAD_L = 6; const PAD_R = 6; const PAD_T = 14; const PAD_B = 22;

export function LevelCurve({ doses, drug, now = Date.now(), simulated = false }: { doses: Array<{ at: number; mg: number }>; drug: DrugInfo; now?: number; simulated?: boolean }) {
  const { path, area, todayX, todayY, marks, labels, peak } = useMemo(() => {
    const first = doses.length ? Math.min(...doses.map((d) => d.at)) : now;
    const from = Math.max(first - DAY, now - 42 * DAY);
    const to = now + 14 * DAY;
    const pts = levelSeries(doses, drug, from, to, 6);
    const max = Math.max(0.0001, ...pts.map((p) => p.mg)) * 1.12;
    const x = (t: number) => PAD_L + ((t - from) / (to - from)) * (W - PAD_L - PAD_R);
    const y = (mg: number) => PAD_T + (1 - mg / max) * (H - PAD_T - PAD_B);
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.mg).toFixed(1)}`).join(' ');
    const nowMg = levelSeries(doses, drug, now, now, 6)[0]?.mg ?? 0;
    const lab: Array<{ x: number; text: string }> = [];
    for (let t = from; t <= to; t += 7 * DAY) lab.push({ x: x(t), text: new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) });
    return {
      path: d,
      area: `${d} L${x(to).toFixed(1)} ${H - PAD_B} L${x(from).toFixed(1)} ${H - PAD_B} Z`,
      todayX: x(now), todayY: y(nowMg),
      marks: doses.filter((q) => q.at >= from && q.at <= to).map((q) => x(q.at)),
      labels: lab,
      peak: Math.max(...pts.map((p) => p.mg)),
    };
  }, [doses, drug, now]);

  return (
    <figure className="m-0 flex flex-col gap-1.5">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`Curva estimada de ${drug.name} no corpo; pico estimado de ${peak.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mg`}>
        <defs>
          <linearGradient id="glp1-area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" style={{ stopColor: 'var(--primary)', stopOpacity: 0.28 }} />
            <stop offset="1" style={{ stopColor: 'var(--primary)', stopOpacity: 0.02 }} />
          </linearGradient>
        </defs>
        <line x1={PAD_L} y1={H - PAD_B} x2={W - PAD_R} y2={H - PAD_B} className="stroke-border" strokeWidth="1" />
        <path d={area} fill="url(#glp1-area)" />
        <path d={path} fill="none" className="stroke-primary" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {marks.map((mx, i) => <circle key={i} cx={mx} cy={H - PAD_B} r="3" className="fill-background stroke-primary" strokeWidth="1.5" />)}
        {/* a linha do hoje */}
        <line x1={todayX} y1={PAD_T - 4} x2={todayX} y2={H - PAD_B} className="stroke-primary" strokeWidth="1.2" strokeDasharray="3 3" />
        <circle cx={todayX} cy={todayY} r="4" className="fill-primary stroke-background" strokeWidth="2" />
        <text x={Math.min(W - 18, Math.max(18, todayX))} y={PAD_T - 6} textAnchor="middle" fontSize="9.5" className="fill-primary font-semibold">hoje</text>
        {labels.map((l, i) => <text key={i} x={l.x} y={H - 6} textAnchor="middle" fontSize="8.5" className="fill-muted-foreground tabular-nums">{l.text}</text>)}
      </svg>
      <figcaption className="text-xs text-muted-foreground">
        {simulated ? 'Simulação com uma dose por semana.' : 'Usa as datas das aplicações que você registrou.'} Bolinhas na base = aplicações. Estimativa pela meia-vida média de {drug.halfLifeDays} dias; o seu corpo pode variar.
      </figcaption>
    </figure>
  );
}
