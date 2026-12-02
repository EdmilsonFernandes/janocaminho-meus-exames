/**
 * Seringa de insulina (U-100) em SVG + lupa do risco — nos dois sentidos.
 *
 * Em cima, a seringa inteira: o êmbolo desliza e o líquido para na dose. Embaixo, a "lupa":
 * a régua ampliada corre por trás de uma agulha fixa e para no risco onde a pessoa deve parar.
 *
 * Com `onUnits`, a pessoa também PUXA: arrasta o êmbolo (ajuste grosso) ou a régua da lupa
 * (ajuste fino) e quem chama converte as UI em mg. Arraste só na horizontal (touch-action:
 * pan-y), então a página continua rolando na vertical por cima do desenho.
 * Movimento só com transform (550ms, ease-out); durante o arraste a transição sai, para o
 * êmbolo acompanhar o dedo sem atraso.
 */
import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { cn } from 'cn';
import type { SyringeSize } from '@/utils/glp1Calculator';

const X0 = 50; // início do cilindro (lado da agulha)
const LEN = 156; // comprimento útil (a haste do êmbolo sai inteira pela direita)
const Y = 16; const H = 30;
const W = 408; // sobra à direita para a pega do êmbolo no fim do curso

/** A demonstração (êmbolo vai e volta) roda uma vez por visita, não a cada troca de aba. */
let demoDone = false;

// lupa
const LY = 78; const LH = 74; const LX = 46; const LW = W - 92; const CX = W / 2;

const fmtUi = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });

/** Passo do arraste: 1 UI na seringa de 100; meia UI nas de 50 e 30. */
export const dragStep = (size: SyringeSize) => (size === 100 ? 1 : 0.5);

export function AnimatedSyringe({ units: realUnits, size, over = false, className, onUnits, invite = false }: {
  units: number; size: SyringeSize; over?: boolean; className?: string;
  /** true = a pessoa ainda não mexeu: a pega pulsa e o êmbolo faz uma demonstração curta. */
  invite?: boolean;
  /** Presente = seringa interativa: recebe as UI escolhidas ao arrastar. */
  onUnits?: (units: number) => void;
}) {
  const uid = useId().replace(/:/g, '');
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ kind: 'abs' | 'rel' | 'loupe'; x: number; from: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  // Demonstração: uma vez, o êmbolo anda alguns riscos e volta — mostra que dá para puxar.
  const [demo, setDemo] = useState(0);
  useEffect(() => {
    if (!onUnits || !invite || demoDone) return;
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    demoDone = true;
    const go = window.setTimeout(() => setDemo(size === 100 ? 8 : 4), 900);
    const back = window.setTimeout(() => setDemo(0), 1500);
    return () => { window.clearTimeout(go); window.clearTimeout(back); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const units = dragging ? realUnits : Math.min(size, realUnits + demo); // só o desenho anda; a dose não muda
  const frac = Math.max(0, Math.min(1, units / size));
  const minor = size === 100 ? 2 : 1;
  const major = size === 100 ? 10 : 5;
  const ticks: Array<{ u: number; big: boolean }> = [];
  for (let u = 0; u <= size; u += minor) ticks.push({ u, big: u % major === 0 });
  const dx = frac * LEN;
  const px = size === 100 ? 9 : 17; // px por UI dentro da lupa
  const shown = Math.min(units, size);
  const onTick = Math.abs(units / minor - Math.round(units / minor)) < 0.03;
  const lo = Math.floor(units / minor) * minor;
  const tone = over ? 'var(--destructive)' : 'var(--primary)'; // var() só vale em style, não em atributo SVG
  const ease = dragging ? 'none' : 'transform 550ms cubic-bezier(0.22, 1, 0.36, 1)';
  const step = dragStep(size);

  /** clientX → coordenada x do viewBox. */
  const toSvgX = (clientX: number) => {
    const r = svgRef.current?.getBoundingClientRect();
    return r && r.width ? ((clientX - r.left) * W) / r.width : 0;
  };
  const emit = (raw: number) => {
    if (!onUnits) return;
    const u = Math.min(size, Math.max(step, Math.round(raw / step) * step));
    if (Math.abs(u - realUnits) < 0.001) return;
    try { if (Number.isInteger(u)) navigator.vibrate?.(4); } catch { /* sem vibração */ }
    onUnits(u);
  };
  const start = (kind: 'barrel' | 'loupe') => (e: ReactPointerEvent<SVGRectElement>) => {
    if (!onUnits) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const x = toSvgX(e.clientX);
    // No cilindro, tocar num ponto leva o êmbolo até lá; na haste (fora do cilindro), puxa a partir de onde está.
    const mode = kind === 'loupe' ? 'loupe' : x <= X0 + LEN + 4 ? 'abs' : 'rel';
    drag.current = { kind: mode, x, from: Math.min(realUnits, size) };
    setDemo(0);
    setDragging(true);
    if (mode === 'abs') emit(((x - X0) / LEN) * size);
  };
  const move = (e: ReactPointerEvent<SVGRectElement>) => {
    const d = drag.current;
    if (!d) return;
    const x = toSvgX(e.clientX);
    if (d.kind === 'abs') emit(((x - X0) / LEN) * size);
    else if (d.kind === 'rel') emit(d.from + ((x - d.x) / LEN) * size);
    else emit(d.from - (x - d.x) / px); // a régua anda com o dedo: puxar para a esquerda aumenta
  };
  const end = () => { drag.current = null; setDragging(false); };
  const hit = onUnits ? { onPointerMove: move, onPointerUp: end, onPointerCancel: end, style: { touchAction: 'pan-y' as const, cursor: dragging ? 'grabbing' : 'grab' } } : null;

  return (
    <svg ref={svgRef} viewBox={`0 0 ${W} ${LY + LH + 26}`} role="img"
      aria-label={over ? `A dose de ${fmtUi(units)} UI não cabe na seringa de ${size} UI` : `Seringa de ${size} UI preenchida até ${fmtUi(units)} UI`}
      className={cn('block h-auto w-full select-none', className)}>
      <defs>
        <linearGradient id={`${uid}-liq`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" style={{ stopColor: tone, stopOpacity: 0.5 }} />
          <stop offset="0.45" style={{ stopColor: tone, stopOpacity: 0.28 }} />
          <stop offset="1" style={{ stopColor: tone, stopOpacity: 0.55 }} />
        </linearGradient>
        <linearGradient id={`${uid}-glass`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="0.35" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${uid}-fade`} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" style={{ stopColor: 'var(--card)', stopOpacity: 1 }} />
          <stop offset="0.16" style={{ stopColor: 'var(--card)', stopOpacity: 0 }} />
          <stop offset="0.84" style={{ stopColor: 'var(--card)', stopOpacity: 0 }} />
          <stop offset="1" style={{ stopColor: 'var(--card)', stopOpacity: 1 }} />
        </linearGradient>
        <clipPath id={`${uid}-clip`}><rect x={LX} y={LY} width={LW} height={LH} rx="14" /></clipPath>
      </defs>

      {/* ───── seringa inteira ───── */}
      <line x1="4" y1={Y + H / 2} x2={X0 - 12} y2={Y + H / 2} className="stroke-muted-foreground" strokeWidth="1.3" strokeLinecap="round" />
      <path d={`M${X0 - 12} ${Y + H / 2 - 4} h6 l6 -5 v18 l-6 -5 h-6 z`} className="fill-muted stroke-border" strokeWidth="1" />
      <rect x={X0} y={Y + 2} width={LEN} height={H - 4} rx="2" fill={`url(#${uid}-liq)`}
        style={{ transform: `scaleX(${frac})`, transformBox: 'fill-box', transformOrigin: 'left center', transition: ease }} />
      <g style={{ transform: `translateX(${dx}px)`, transition: ease }}>
        <rect x={X0 + 8} y={Y + H / 2 - 3} width={LEN + 8} height="6" rx="1" className="fill-muted stroke-border" strokeWidth="1" />
        <rect x={X0 + LEN + 16} y={Y - 5} width="6" height={H + 10} rx="2.5" className="fill-muted stroke-border" strokeWidth="1" />
        {/* pega: botão redondo com setas ↔ na ponta do êmbolo; pulsa até a pessoa mexer */}
        {onUnits ? (
          <g>
            {invite && !dragging ? <circle cx={X0 + LEN + 30} cy={Y + H / 2} r="11" className="origin-center animate-ping motion-reduce:hidden" style={{ fill: tone, opacity: 0.35, transformBox: 'fill-box' }} /> : null}
            <circle cx={X0 + LEN + 30} cy={Y + H / 2} r="11" strokeWidth="2" style={{ fill: tone, stroke: 'var(--card)', transform: dragging ? 'scale(1.12)' : undefined, transformBox: 'fill-box', transformOrigin: 'center', transition: 'transform 150ms ease-out' }} />
            <path d={`M${X0 + LEN + 27.5} ${Y + H / 2 - 3.5} l-3.5 3.5 3.5 3.5 M${X0 + LEN + 32.5} ${Y + H / 2 - 3.5} l3.5 3.5 -3.5 3.5`} fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        ) : null}
        <rect x={X0} y={Y + 1} width="8" height={H - 2} rx="2" className="fill-foreground/80" />
        {/* pega do êmbolo: três risquinhos que dizem "dá para arrastar" */}
        {onUnits ? (
          <g className="stroke-background" strokeWidth="1" strokeLinecap="round" opacity="0.9">
            <line x1={X0 + 2.5} y1={Y + 10} x2={X0 + 2.5} y2={Y + H - 10} />
            <line x1={X0 + 5.5} y1={Y + 10} x2={X0 + 5.5} y2={Y + H - 10} />
          </g>
        ) : null}
      </g>
      <rect x={X0} y={Y} width={LEN} height={H} rx="4" fill="none" className="stroke-foreground/40" strokeWidth="1.3" />
      <rect x={X0 + 1} y={Y + 1} width={LEN - 2} height={H - 2} rx="3" fill={`url(#${uid}-glass)`} />
      <rect x={X0 + LEN - 1} y={Y - 8} width="5" height={H + 16} rx="2.5" className="fill-muted stroke-foreground/30" strokeWidth="1" />
      {ticks.map(({ u, big }) => {
        const x = X0 + (u / size) * LEN;
        return <line key={u} x1={x} y1={Y} x2={x} y2={Y + (big ? 10 : 5)} className="stroke-foreground/50" strokeWidth={big ? 1 : 0.5} />;
      })}

      {/* cone que liga o ponto da seringa à lupa */}
      <polygon points={`${X0 + dx},${Y + H} ${LX + 14},${LY} ${LX + LW - 14},${LY}`} style={{ fill: tone }} opacity="0.07" />
      <circle cx={X0} cy={Y + H} r="3.5" strokeWidth="1.5" style={{ fill: tone, stroke: 'var(--card)', transform: `translateX(${dx}px)`, transition: ease }} />

      {/* ───── lupa: a régua corre, a agulha fica parada ───── */}
      <rect x={LX} y={LY} width={LW} height={LH} rx="14" strokeOpacity={dragging ? 0.75 : 0.35} strokeWidth={dragging ? 2.2 : 1.2} style={{ fill: 'var(--card)', stroke: tone, transition: 'stroke-width 150ms ease-out, stroke-opacity 150ms ease-out' }} />
      <g clipPath={`url(#${uid}-clip)`}>
        <g style={{ transform: `translateX(${CX - shown * px}px)`, transition: ease }}>
          {/* líquido até a dose */}
          <rect x={-400} y={LY + LH - 26} width={400 + shown * px} height="26" style={{ fill: tone }} opacity="0.2" />
          {ticks.map(({ u, big }) => (
            <g key={u}>
              <line x1={u * px} y1={LY + LH - (big ? 30 : 16)} x2={u * px} y2={LY + LH} className="stroke-foreground/60" strokeWidth={big ? 1.6 : 0.9} />
              {big ? <text x={u * px} y={LY + LH - 36} textAnchor="middle" fontSize="13" className="fill-muted-foreground tabular-nums">{u}</text> : null}
            </g>
          ))}
        </g>
        <rect x={LX} y={LY} width={LW} height={LH} fill={`url(#${uid}-fade)`} />
      </g>
      {/* agulha fixa no centro */}
      <line x1={CX} y1={LY + 14} x2={CX} y2={LY + LH + 2} style={{ stroke: tone }} strokeWidth="2.4" strokeLinecap="round" />
      <path d={`M${CX - 6} ${LY + LH + 9} L${CX} ${LY + LH + 1} L${CX + 6} ${LY + LH + 9} Z`} style={{ fill: tone }} />
      <g style={{ transform: dragging ? 'scale(1.14)' : undefined, transformBox: 'fill-box', transformOrigin: 'center bottom', transition: 'transform 150ms ease-out' }}>
        <rect x={CX - 27} y={LY - 12} width="54" height="24" rx="12" style={{ fill: tone }} />
        <text x={CX} y={LY + 5} textAnchor="middle" fontSize="13" fontWeight="700" fill="#fff" className="tabular-nums">{fmtUi(units)}</text>
      </g>
      <text x={CX} y={LY + LH + 22} textAnchor="middle" fontSize="11" className="fill-muted-foreground">
        {over ? `passa do fim da seringa de ${size} UI` : onTick ? `o êmbolo para no risco ${fmtUi(units)}` : `entre os riscos ${lo} e ${lo + minor}`}
      </text>

      {/* áreas de toque (por cima de tudo): cilindro + haste = ajuste grosso; lupa = ajuste fino */}
      {hit ? (
        <>
          <rect x={X0 - 14} y={Y - 12} width={W - X0 + 10} height={H + 24} fill="transparent" onPointerDown={start('barrel')} {...hit} />
          <rect x={LX} y={LY} width={LW} height={LH} rx="14" fill="transparent" onPointerDown={start('loupe')} {...hit} style={{ ...hit.style, cursor: 'ew-resize' }} />
        </>
      ) : null}
    </svg>
  );
}
