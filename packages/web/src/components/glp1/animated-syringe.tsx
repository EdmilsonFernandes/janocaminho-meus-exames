/**
 * Seringa de insulina (U-100) em SVG + lupa do risco — nos dois sentidos.
 *
 * Em cima, a seringa inteira: agulha de aço com bisel, canhão, cilindro de vidro graduado,
 * êmbolo de borracha, abas e a pega. Embaixo, a "lupa": a régua ampliada corre por trás de uma
 * agulha fixa e para no risco onde a pessoa deve parar.
 *
 * Com `onUnits`, a pessoa PUXA: arrasta o êmbolo (ajuste grosso) ou a régua da lupa (fino).
 * O gesto horizontal é da seringa (touch-action: pan-y no <svg>); a rolagem vertical da página
 * continua funcionando por cima do desenho.
 * Movimento só com transform; durante o arraste a transição sai para o êmbolo seguir o dedo.
 */
import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { cn } from 'cn';
import type { SyringeSize } from '@/utils/glp1Calculator';

const X0 = 58; // início do cilindro (lado da agulha)
const LEN = 148; // comprimento útil (a haste do êmbolo sai inteira pela direita)
const Y = 20; const H = 40;
const W = 408;
const MID = Y + H / 2;

// lupa
const LY = Y + H + 28; const LH = 78; const LX = 40; const LW = W - 80; const CX = W / 2;

/** A demonstração (êmbolo vai e volta) roda uma vez por visita, não a cada troca de aba. */
let demoDone = false;

const fmtUi = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });

/** Passo do arraste: 1 UI na seringa de 100; meia UI nas de 50 e 30. */
export const dragStep = (size: SyringeSize) => (size === 100 ? 1 : 0.5);

export function AnimatedSyringe({ units: realUnits, size, over = false, className, onUnits, invite = false, onDragChange }: {
  units: number; size: SyringeSize; over?: boolean; className?: string;
  /** true = a pessoa ainda não mexeu: a pega pulsa e o êmbolo faz uma demonstração curta. */
  invite?: boolean;
  /** Presente = seringa interativa: recebe as UI escolhidas ao arrastar. */
  onUnits?: (units: number) => void;
  onDragChange?: (dragging: boolean) => void;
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
    const go = window.setTimeout(() => setDemo(size === 100 ? 10 : 5), 900);
    const back = window.setTimeout(() => setDemo(0), 1600);
    return () => { window.clearTimeout(go); window.clearTimeout(back); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const units = dragging ? realUnits : Math.min(size, realUnits + demo); // só o desenho anda; a dose não muda
  const frac = Math.max(0, Math.min(1, units / size));
  const minor = size === 100 ? 2 : 1;
  const major = size === 100 ? 10 : 5;
  const labelEvery = size === 100 ? 20 : size === 50 ? 10 : 5;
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
  const setDrag = (v: boolean) => { setDragging(v); onDragChange?.(v); };
  const start = (kind: 'barrel' | 'loupe') => (e: ReactPointerEvent<SVGRectElement>) => {
    if (!onUnits) return;
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ponteiro já solto */ }
    const x = toSvgX(e.clientX);
    // No cilindro, tocar num ponto leva o êmbolo até lá; na haste (fora do cilindro), puxa a partir de onde está.
    const mode = kind === 'loupe' ? 'loupe' : x >= X0 - 8 && x <= X0 + LEN + 4 ? 'abs' : 'rel';
    drag.current = { kind: mode, x, from: Math.min(realUnits, size) };
    setDemo(0);
    setDrag(true);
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
  const end = () => { if (drag.current) { drag.current = null; setDrag(false); } };
  const hit = onUnits ? { onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end } : null;

  return (
    <svg ref={svgRef} viewBox={`0 0 ${W} ${LY + LH + 26}`} role="img"
      aria-label={over ? `A dose de ${fmtUi(units)} UI não cabe na seringa de ${size} UI` : `Seringa de ${size} UI preenchida até ${fmtUi(units)} UI`}
      className={cn('block h-auto w-full select-none', className)}
      // touch-action tem de estar no <svg>: nas peças internas (rect) o navegador ignora e cancela o
      // arrasto no meio para rolar a página — era o "tenho que passar o dedo várias vezes" (02/12).
      // pan-y: arrasto horizontal é da seringa; rolagem vertical da página continua valendo.
      style={{ WebkitTapHighlightColor: 'transparent', touchAction: onUnits ? 'pan-y' : undefined }}>
      <defs>
        <linearGradient id={`${uid}-liq`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" style={{ stopColor: tone, stopOpacity: 0.78 }} />
          <stop offset="0.38" style={{ stopColor: tone, stopOpacity: 0.5 }} />
          <stop offset="1" style={{ stopColor: tone, stopOpacity: 0.86 }} />
        </linearGradient>
        <linearGradient id={`${uid}-glass`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.75" />
          <stop offset="0.3" stopColor="#fff" stopOpacity="0.05" />
          <stop offset="0.82" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.1" />
        </linearGradient>
        <linearGradient id={`${uid}-steel`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#e9eef2" />
          <stop offset="0.5" stopColor="#8f9aa6" />
          <stop offset="1" stopColor="#c8d0d8" />
        </linearGradient>
        <linearGradient id={`${uid}-rubber`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#4a5560" />
          <stop offset="0.5" stopColor="#1f262d" />
          <stop offset="1" stopColor="#3a444e" />
        </linearGradient>
        <linearGradient id={`${uid}-fade`} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" style={{ stopColor: 'var(--card)', stopOpacity: 1 }} />
          <stop offset="0.14" style={{ stopColor: 'var(--card)', stopOpacity: 0 }} />
          <stop offset="0.86" style={{ stopColor: 'var(--card)', stopOpacity: 0 }} />
          <stop offset="1" style={{ stopColor: 'var(--card)', stopOpacity: 1 }} />
        </linearGradient>
        <clipPath id={`${uid}-clip`}><rect x={LX} y={LY} width={LW} height={LH} rx="16" /></clipPath>
        <clipPath id={`${uid}-barrel`}><rect x={X0} y={Y + 1.5} width={LEN} height={H - 3} rx="4" /></clipPath>
      </defs>

      {/* ───── agulha de aço com bisel + canhão ───── */}
      <path d={`M3 ${MID + 0.2} L10 ${MID - 1.3} H${X0 - 20} V${MID + 1.3} H10 Z`} fill={`url(#${uid}-steel)`} stroke="#7b8792" strokeWidth="0.4" />
      <path d={`M${X0 - 20} ${MID - 4} h5 l5 -6 h4 v20 h-4 l-5 -6 h-5 z`} style={{ fill: tone, fillOpacity: 0.22, stroke: tone, strokeOpacity: 0.55 }} strokeWidth="1" strokeLinejoin="round" />
      <rect x={X0 - 6} y={Y + 6} width="6" height={H - 12} rx="1.5" style={{ fill: 'var(--muted)', stroke: 'var(--foreground)', strokeOpacity: 0.35 }} strokeWidth="1" />

      {/* ───── cilindro: fundo de vidro, líquido, êmbolo ───── */}
      <rect x={X0} y={Y} width={LEN} height={H} rx="5" style={{ fill: 'var(--card)' }} />
      <g clipPath={`url(#${uid}-barrel)`}>
        <rect x={X0} y={Y + 1.5} width={LEN} height={H - 3} fill={`url(#${uid}-liq)`}
          style={{ transform: `scaleX(${frac})`, transformBox: 'fill-box', transformOrigin: 'left center', transition: ease }} />
      </g>
      <g style={{ transform: `translateX(${dx}px)`, transition: ease }}>
        {/* haste em cruz */}
        <rect x={X0 + 10} y={MID - 5} width={LEN + 8} height="10" rx="1.5" style={{ fill: 'var(--muted)', stroke: 'var(--foreground)', strokeOpacity: 0.3 }} strokeWidth="1" />
        <line x1={X0 + 10} y1={MID} x2={X0 + LEN + 18} y2={MID} style={{ stroke: 'var(--foreground)', strokeOpacity: 0.18 }} strokeWidth="1" />
        {/* apoio do polegar */}
        <rect x={X0 + LEN + 17} y={Y - 2} width="7" height={H + 4} rx="3" style={{ fill: 'var(--muted)', stroke: 'var(--foreground)', strokeOpacity: 0.4 }} strokeWidth="1" />
        {/* tampa de borracha com dois frisos */}
        <rect x={X0} y={Y + 1.5} width="11" height={H - 3} rx="2.5" fill={`url(#${uid}-rubber)`} />
        <line x1={X0 + 3.6} y1={Y + 3} x2={X0 + 3.6} y2={Y + H - 3} stroke="#fff" strokeOpacity="0.28" strokeWidth="0.8" />
        <line x1={X0 + 7.4} y1={Y + 3} x2={X0 + 7.4} y2={Y + H - 3} stroke="#fff" strokeOpacity="0.28" strokeWidth="0.8" />
        {/* pega: botão redondo com setas ↔ na ponta do êmbolo; pulsa até a pessoa mexer */}
        {onUnits ? (
          <g>
            {invite && !dragging ? <circle cx={X0 + LEN + 34} cy={MID} r="13" className="origin-center animate-ping motion-reduce:hidden" style={{ fill: tone, opacity: 0.4, transformBox: 'fill-box' }} /> : null}
            <circle cx={X0 + LEN + 34} cy={MID} r="13" strokeWidth="2.5" style={{ fill: tone, stroke: 'var(--card)', transform: dragging ? 'scale(1.15)' : undefined, transformBox: 'fill-box', transformOrigin: 'center', transition: 'transform 150ms ease-out', filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.22))' }} />
            <path d={`M${X0 + LEN + 31} ${MID - 4} l-4 4 4 4 M${X0 + LEN + 37} ${MID - 4} l4 4 -4 4`} fill="none" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        ) : null}
      </g>
      {/* vidro por cima: contorno firme, brilho e abas */}
      <rect x={X0} y={Y} width={LEN} height={H} rx="5" fill={`url(#${uid}-glass)`} />
      <rect x={X0} y={Y} width={LEN} height={H} rx="5" fill="none" style={{ stroke: 'var(--foreground)', strokeOpacity: 0.62 }} strokeWidth="1.6" />
      <rect x={X0 + LEN - 1.5} y={Y - 11} width="7" height={H + 22} rx="3.5" style={{ fill: 'var(--muted)', stroke: 'var(--foreground)', strokeOpacity: 0.5 }} strokeWidth="1.2" />
      {ticks.map(({ u, big }) => {
        const x = X0 + (u / size) * LEN;
        return (
          <g key={u}>
            <line x1={x} y1={Y + 1} x2={x} y2={Y + (big ? 13 : 7)} style={{ stroke: 'var(--foreground)', strokeOpacity: big ? 0.8 : 0.5 }} strokeWidth={big ? 1.1 : 0.6} />
            {u > 0 && u < size && u % labelEvery === 0 ? <text x={x} y={Y - 5} textAnchor="middle" fontSize="9" fontWeight="600" style={{ fill: 'var(--muted-foreground)' }} className="tabular-nums">{u}</text> : null}
          </g>
        );
      })}

      {/* cone que liga o ponto da seringa à lupa */}
      <polygon points={`${X0 + dx},${Y + H} ${LX + 16},${LY} ${LX + LW - 16},${LY}`} style={{ fill: tone }} opacity="0.1" />
      <circle cx={X0} cy={Y + H} r="4" strokeWidth="1.8" style={{ fill: tone, stroke: 'var(--card)', transform: `translateX(${dx}px)`, transition: ease }} />

      {/* ───── lupa: a régua corre, a agulha fica parada ───── */}
      <rect x={LX} y={LY} width={LW} height={LH} rx="16" strokeOpacity={dragging ? 0.9 : 0.5} strokeWidth={dragging ? 2.6 : 1.5} style={{ fill: 'var(--card)', stroke: tone, transition: 'stroke-width 150ms ease-out, stroke-opacity 150ms ease-out' }} />
      <g clipPath={`url(#${uid}-clip)`}>
        <g style={{ transform: `translateX(${CX - shown * px}px)`, transition: ease }}>
          {/* líquido até a dose */}
          <rect x={-400} y={LY + LH - 30} width={400 + shown * px} height="30" style={{ fill: tone }} opacity="0.3" />
          {ticks.map(({ u, big }) => (
            <g key={u}>
              <line x1={u * px} y1={LY + LH - (big ? 34 : 18)} x2={u * px} y2={LY + LH} style={{ stroke: 'var(--foreground)', strokeOpacity: big ? 0.85 : 0.55 }} strokeWidth={big ? 1.8 : 1} />
              {big ? <text x={u * px} y={LY + LH - 40} textAnchor="middle" fontSize="14" fontWeight="600" style={{ fill: 'var(--foreground)', fillOpacity: 0.75 }} className="tabular-nums">{u}</text> : null}
            </g>
          ))}
        </g>
        <rect x={LX} y={LY} width={LW} height={LH} fill={`url(#${uid}-fade)`} />
      </g>
      {/* agulha fixa no centro */}
      <line x1={CX} y1={LY + 14} x2={CX} y2={LY + LH + 2} style={{ stroke: tone }} strokeWidth="2.8" strokeLinecap="round" />
      <path d={`M${CX - 7} ${LY + LH + 10} L${CX} ${LY + LH + 1} L${CX + 7} ${LY + LH + 10} Z`} style={{ fill: tone }} />
      <g style={{ transform: dragging ? 'scale(1.18)' : undefined, transformBox: 'fill-box', transformOrigin: 'center bottom', transition: 'transform 150ms ease-out' }}>
        <rect x={CX - 30} y={LY - 14} width="60" height="27" rx="13.5" style={{ fill: tone, filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.2))' }} />
        <text x={CX} y={LY + 5} textAnchor="middle" fontSize="14.5" fontWeight="700" fill="#fff" className="tabular-nums">{fmtUi(units)}</text>
      </g>
      <text x={CX} y={LY + LH + 23} textAnchor="middle" fontSize="11.5" style={{ fill: 'var(--muted-foreground)' }}>
        {over ? `passa do fim da seringa de ${size} UI` : onTick ? `o êmbolo para no risco ${fmtUi(units)}` : `entre os riscos ${lo} e ${lo + minor}`}
      </text>

      {/* áreas de toque (por cima de tudo): seringa inteira = ajuste grosso; lupa = ajuste fino */}
      {hit ? (
        <>
          <rect x={0} y={0} width={W} height={LY - 4} fill="transparent" onPointerDown={start('barrel')} {...hit} style={{ cursor: dragging ? 'grabbing' : 'grab' }} />
          <rect x={LX - 8} y={LY - 4} width={LW + 16} height={LH + 8} rx="16" fill="transparent" onPointerDown={start('loupe')} {...hit} style={{ cursor: 'ew-resize' }} />
        </>
      ) : null}
    </svg>
  );
}
