import { useEffect, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';

/** Campo numérico curto (16px: o iPhone não dá zoom). Aceita vírgula. 0 = vazio. */
export function NumField({ label, unit, value, onChange, placeholder }: { label: string; unit: string; value: number; onChange: (n: number) => void; placeholder?: string }) {
  const [text, setText] = useState(() => (value > 0 ? String(value).replace('.', ',') : ''));
  const ref = useRef<HTMLInputElement>(null);
  // O valor também muda por fora (arrastar a seringa): acompanha, menos enquanto a pessoa digita aqui.
  useEffect(() => {
    if (document.activeElement === ref.current) return;
    setText(value > 0 ? String(Math.round(value * 1000) / 1000).replace('.', ',') : '');
  }, [value]);
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <span className="relative flex items-center">
        <Input ref={ref} inputMode="decimal" value={text} placeholder={placeholder} className="h-11 pr-10 text-base tabular-nums"
          onChange={(e) => {
            const t = e.target.value.replace(/[^\d.,]/g, '');
            setText(t);
            const n = Number(t.replace(',', '.'));
            onChange(Number.isFinite(n) && n > 0 ? n : 0);
          }} />
        <span className="pointer-events-none absolute right-3 text-sm text-muted-foreground">{unit}</span>
      </span>
    </label>
  );
}
