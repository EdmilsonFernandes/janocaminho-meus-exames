/**
 * Ícones próprios de Canetas & Doses (duotone, mesmo traço dos de components/reui/icons).
 * Desenhados à mão: a biblioteca não tem caneta aplicadora nem frasco-ampola, e logo de marca
 * de remédio não pode ser usado.
 */
import type { SVGProps } from 'react';
import { cn } from 'cn';

export interface DoseIconProps extends SVGProps<SVGSVGElement> { size?: number }

const base = (size: number, className: string | undefined, props: SVGProps<SVGSVGElement>) => ({
  xmlns: 'http://www.w3.org/2000/svg', width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
  className: cn('shrink-0', className), ...props,
});
const line = { stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

/** Caneta aplicadora: tampa, janela da dose e seletor giratório. */
export function InjectorPenIcon({ size = 24, className, ...props }: DoseIconProps) {
  return (
    <svg {...base(size, className, props)}>
      <path opacity="0.24" d="M8.2 11.6l4.2 4.2-4.9 4.9a1.5 1.5 0 0 1-2.1 0l-2.1-2.1a1.5 1.5 0 0 1 0-2.1l4.9-4.9z" fill="currentColor" />
      <path {...line} d="M15.6 4.2l4.2 4.2-12.3 12.3a1.5 1.5 0 0 1-2.1 0l-2.1-2.1a1.5 1.5 0 0 1 0-2.1L15.6 4.2z" />
      <path {...line} d="M8.2 11.6l4.2 4.2M12.6 7.2l4.2 4.2M17.7 6.3l2.8-2.8M19.4 2.4l2.2 2.2" />
      <path {...line} d="M12.3 11.7l1 1" />
    </svg>
  );
}

/** Frasco-ampola com líquido pronto. */
export function VialLiquidIcon({ size = 24, className, ...props }: DoseIconProps) {
  return (
    <svg {...base(size, className, props)}>
      <path opacity="0.24" d="M7 13h10v5.5A2.5 2.5 0 0 1 14.5 21h-5A2.5 2.5 0 0 1 7 18.5V13z" fill="currentColor" />
      <path {...line} d="M8.5 3h7v3h-7zM9.5 6v1.6c0 .5-.3 1-.8 1.3A3.4 3.4 0 0 0 7 11.8v6.7A2.5 2.5 0 0 0 9.500 21h5a2.5 2.5 0 0 0 2.5-2.5v-6.7c0-1.200-.6-2.300-1.700-2.900-.500-.300-.800-.800-.800-1.300V6" />
      <path {...line} d="M7 13h10" />
    </svg>
  );
}

/** Frasco de pó + gota de água (reconstituição). */
export function VialPowderIcon({ size = 24, className, ...props }: DoseIconProps) {
  return (
    <svg {...base(size, className, props)}>
      <path opacity="0.24" d="M4 16.500h8v2A2.500 2.500 0 0 1 9.500 21h-3A2.500 2.500 0 0 1 4 18.500v-2z" fill="currentColor" />
      <path {...line} d="M5.500 6h5v2.500h-5zM6.200 8.500v1.200c0 .400-.200.800-.600 1A3 3 0 0 0 4 13.400v5.100A2.500 2.500 0 0 0 6.500 21h3a2.500 2.500 0 0 0 2.500-2.500v-5.100a3 3 0 0 0-1.600-2.700c-.400-.200-.600-.600-.600-1V8.500" />
      <path {...line} d="M6.500 18h.01M9 17.200h.01M8 19h.01" />
      <path opacity="0.24" d="M18 4.500c1.700 2.100 2.600 3.600 2.600 4.800a2.600 2.600 0 0 1-5.200 0c0-1.200.900-2.700 2.600-4.800z" fill="currentColor" />
      <path {...line} d="M18 4.500c1.700 2.100 2.600 3.600 2.600 4.800a2.600 2.600 0 0 1-5.200 0c0-1.200.900-2.700 2.600-4.800zM18 14.500v3.500m-1.750-1.750h3.500" />
    </svg>
  );
}

/** Seringa de insulina com a régua e o líquido. */
export function InsulinSyringeIcon({ size = 24, className, ...props }: DoseIconProps) {
  return (
    <svg {...base(size, className, props)}>
      <path opacity="0.24" d="M7.400 12.400l4.200 4.200-2.300 2.300a1.200 1.200 0 0 1-1.700 0l-2.500-2.500a1.200 1.200 0 0 1 0-1.700l2.300-2.300z" fill="currentColor" />
      <path {...line} d="M13.900 5.900l4.200 4.200-8.800 8.800a1.200 1.200 0 0 1-1.700 0l-2.500-2.500a1.200 1.200 0 0 1 0-1.700l8.800-8.800z" />
      <path {...line} d="M16 8l3.500-3.500M17.900 2.900l3.200 3.200M5.800 18.200L3 21M10.300 9.500l1.400 1.400M7.900 11.900l1.400 1.400M12.700 7.100l1.400 1.400" />
    </svg>
  );
}

/* ── Ilustrações detalhadas dos 3 formatos (Ampola pronta · Pó + água · Caneta) — 03/12/26 ── */

/** Frasco-ampola com líquido transparente pronto para uso. */
export function VialReadyArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 56" fill="none" className={cn('h-12 w-14 shrink-0', className)} aria-hidden="true">
      {/* Tampa / lacre */}
      <rect x="23" y="4" width="18" height="5" rx="2" className="fill-muted stroke-foreground/60" strokeWidth="1.5" />
      <rect x="25" y="9" width="14" height="5" rx="1" className="fill-primary/15 stroke-foreground/60" strokeWidth="1.4" />
      {/* Corpo do frasco de vidro */}
      <path d="M25 14 L21 19 C20 20.3 19.5 21.8 19.5 23.5 V46 C19.5 48.8 21.7 51 24.5 51 H39.5 C42.3 51 44.5 48.8 44.5 46 V23.5 C44.5 21.8 44 20.3 43 19 L39 14 Z" className="fill-card stroke-foreground/70" strokeWidth="1.6" strokeLinejoin="round" />
      {/* Líquido */}
      <path d="M20.8 28 H43.2 V45.5 C43.2 47.8 41.4 49.6 39.2 49.6 H24.8 C22.6 49.6 20.8 47.8 20.8 45.5 Z" className="fill-primary/22" />
      <path d="M21 28 C25 29.4 39 29.4 43 28" className="stroke-primary/60" strokeWidth="1.3" />
      {/* Brilho sutil do vidro */}
      <path d="M23.5 23 V44" className="stroke-card/90" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/** Frasco de pó liofilizado + ampola de água bacteriostática lado a lado. */
export function PowderWaterArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 56" fill="none" className={cn('h-12 w-14 shrink-0', className)} aria-hidden="true">
      {/* Frasco de pó (esquerda) */}
      <rect x="12" y="13" width="16" height="4.5" rx="1.5" className="fill-muted stroke-foreground/60" strokeWidth="1.4" />
      <rect x="14" y="17.5" width="12" height="3.5" className="fill-primary/15 stroke-foreground/60" strokeWidth="1.3" />
      <path d="M14 21 L10.5 25 V46.5 C10.5 49 12.5 51 15 51 H25 C27.5 51 29.5 49 29.5 46.5 V25 L26 21 Z" className="fill-card stroke-foreground/70" strokeWidth="1.5" strokeLinejoin="round" />
      {/* Pó no fundo */}
      <path d="M11.8 39 C15 37 25 37 28.2 39 V46.2 C28.2 48.1 26.7 49.6 24.8 49.6 H15.2 C13.3 49.6 11.8 48.1 11.8 46.2 Z" className="fill-muted-foreground/20" />
      <circle cx="16.5" cy="43.5" r="1" className="fill-muted-foreground/60" />
      <circle cx="20.5" cy="45.5" r="1" className="fill-muted-foreground/60" />
      <circle cx="24" cy="43" r="1" className="fill-muted-foreground/60" />
      {/* Ampola de água (direita) */}
      <path d="M43 6 L47 6 L46.5 14 L49.5 21 C50.5 23 51 24.5 51 27 V46.5 C51 49 49 51 46.5 51 H43.5 C41 51 39 49 39 46.5 V27 C39 24.5 39.5 23 40.5 21 L43.5 14 Z" className="fill-card stroke-foreground/70" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M40.3 29 H49.7 V46.2 C49.7 48.1 48.2 49.6 46.3 49.6 H43.7 C41.8 49.6 40.3 48.1 40.3 46.2 Z" className="fill-info/30" />
      <path d="M42.5 14 H47.5" className="stroke-primary/70" strokeWidth="1.4" />
    </svg>
  );
}

/** Caneta aplicadora em diagonal com janela de dose e botão seletor. */
export function PenArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 56" fill="none" className={cn('h-12 w-14 shrink-0', className)} aria-hidden="true">
      <g transform="rotate(-40 32 28)">
        {/* Ponta fina */}
        <path d="M8 26.5 L15 24.5 V31.5 L8 29.5 Z" className="fill-muted stroke-foreground/65" strokeWidth="1.4" strokeLinejoin="round" />
        {/* Corpo da caneta */}
        <rect x="15" y="22.5" width="33" height="11" rx="3" className="fill-card stroke-foreground/70" strokeWidth="1.6" />
        {/* Reservatório translúcido */}
        <rect x="17" y="24.5" width="11" height="7" rx="1.5" className="fill-primary/22" />
        {/* Janela da dose */}
        <rect x="33" y="25.5" width="8" height="5" rx="1" className="fill-muted stroke-foreground/50" strokeWidth="1.1" />
        <line x1="35.5" y1="28" x2="38.5" y2="28" className="stroke-primary" strokeWidth="1.5" strokeLinecap="round" />
        {/* Botão / seletor de cliques */}
        <rect x="48" y="23.5" width="7" height="9" rx="2" className="fill-primary/25 stroke-foreground/70" strokeWidth="1.5" />
        <line x1="51.5" y1="25" x2="51.5" y2="31" className="stroke-foreground/50" strokeWidth="1.2" />
      </g>
    </svg>
  );
}
