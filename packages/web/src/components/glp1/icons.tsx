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
