/**
 * Rodízio do local de aplicação: 6 pontos (abdômen, coxa e braço, esquerdo e direito). O
 * ponto sugerido pulsa; o escolhido fica cheio. Vista de frente: o lado esquerdo da pessoa
 * aparece à direita da figura.
 */
import { cn } from 'cn';
import { SITES, type SiteId } from '@/utils/glp1Calculator';

const POS: Record<SiteId, { x: number; y: number }> = {
  'braco-d': { x: 38, y: 92 },
  'braco-e': { x: 162, y: 92 },
  'abd-d': { x: 84, y: 128 },
  'abd-e': { x: 116, y: 128 },
  'coxa-d': { x: 82, y: 196 },
  'coxa-e': { x: 118, y: 196 },
};

export function BodyMap({ value, suggested, lastUsed, onChange }: { value: SiteId; suggested: SiteId; lastUsed?: SiteId | null; onChange: (s: SiteId) => void }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <svg viewBox="0 0 200 270" className="h-64 w-auto" role="group" aria-label="Escolha o local da aplicação">
        {/* figura simples */}
        <g className="fill-muted stroke-border" strokeWidth="1.5">
          <circle cx="100" cy="30" r="18" />
          <rect x="68" y="54" width="64" height="100" rx="18" />
          <rect x="26" y="60" width="24" height="78" rx="12" />
          <rect x="150" y="60" width="24" height="78" rx="12" />
          <rect x="68" y="150" width="29" height="108" rx="14" />
          <rect x="103" y="150" width="29" height="108" rx="14" />
        </g>
        {SITES.map((s) => {
          const p = POS[s.id]; const on = value === s.id; const hint = suggested === s.id;
          return (
            <g key={s.id} role="button" tabIndex={0} aria-label={`${s.label}${hint ? ' (sugerido)' : ''}${lastUsed === s.id ? ' (último usado)' : ''}`} aria-pressed={on}
              onClick={() => onChange(s.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onChange(s.id); } }}
              className="cursor-pointer outline-none [&:focus-visible>circle:last-child]:stroke-foreground">
              <circle cx={p.x} cy={p.y} r="22" fill="transparent" />
              {hint && !on ? <circle cx={p.x} cy={p.y} r="9" className="origin-center animate-ping fill-primary/50 motion-reduce:hidden" style={{ transformBox: 'fill-box' }} /> : null}
              <circle cx={p.x} cy={p.y} r="9" strokeWidth="2"
                className={cn('transition-colors', on ? 'fill-primary stroke-primary' : lastUsed === s.id ? 'fill-background stroke-muted-foreground/60' : 'fill-background stroke-primary')}
                strokeDasharray={lastUsed === s.id && !on ? '3 3' : undefined} />
            </g>
          );
        })}
      </svg>
      <p className="m-0 text-center text-sm text-muted-foreground">
        <strong className="font-semibold text-foreground">{SITES.find((s) => s.id === value)?.label}</strong>
        {value === suggested ? ' · sugerido pelo rodízio' : ''}
      </p>
    </div>
  );
}
