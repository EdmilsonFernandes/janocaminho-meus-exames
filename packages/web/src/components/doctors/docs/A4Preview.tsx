import { useEffect, useRef, useState } from 'react';

const W = 820;
const H = 1160;

/** Prévia fiel da folha A4: o MESMO HTML que vai para a impressão, reduzido para caber. Sem script (sandbox). */
export function A4Preview({ html, label, className }: { html: string; label: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.4);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setScale(Math.min(1, el.clientWidth / W));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className={className} style={{ height: H * scale, overflow: 'hidden', position: 'relative' }}>
      <iframe
        title={label}
        sandbox=""
        tabIndex={-1}
        srcDoc={html}
        style={{ width: W, height: H, border: 0, transform: `scale(${scale})`, transformOrigin: '0 0', pointerEvents: 'none', display: 'block' }}
      />
    </div>
  );
}
