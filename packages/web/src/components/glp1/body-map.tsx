/**
 * Mapa corporal anatômico para rodízio subcutâneo (03/12/26).
 *
 * Substitui o boneco geométrico por uma silhueta orgânica limpa (estilo Apple Health), com zona de
 * segurança de 2 dedos (5 cm) ao redor do umbigo e alternador de modo:
 *   - "Só Abdômen (4 pontos)" — 4 quadrantes ao redor do umbigo (padrão recomendado);
 *   - "Corpo Todo (6 pontos)" — abdômen, coxa e braço (esquerdo e direito).
 * Vista de frente: o lado esquerdo da pessoa aparece à direita da figura.
 */
import { cn } from 'cn';
import { ABDOMEN_SITES, SITES, siteInfo, type SiteId, type SiteMode } from '@/utils/glp1Calculator';

const BODY_POS: Record<SiteId, { x: number; y: number }> = {
  // 6 pontos (Corpo Todo)
  'braco-d': { x: 48, y: 120 },
  'braco-e': { x: 212, y: 120 },
  'abd-d': { x: 102, y: 162 },
  'abd-e': { x: 158, y: 162 },
  'coxa-d': { x: 94, y: 244 },
  'coxa-e': { x: 166, y: 244 },
  // 4 quadrantes (Só Abdômen — 2 dedos ao redor do umbigo em 130, 162)
  'abd-sd': { x: 106, y: 138 },
  'abd-se': { x: 154, y: 138 },
  'abd-id': { x: 106, y: 186 },
  'abd-ie': { x: 154, y: 186 },
};

export interface BodyMapProps {
  value: SiteId;
  suggested: SiteId;
  lastUsed?: SiteId | null;
  mode: SiteMode;
  onModeChange: (m: SiteMode) => void;
  onChange: (s: SiteId) => void;
}

export function BodyMap({ value, suggested, lastUsed, mode, onModeChange, onChange }: BodyMapProps) {
  const sites = mode === 'abdomen' ? ABDOMEN_SITES : SITES;
  const active = siteInfo(value);
  const activePos = BODY_POS[value] ?? BODY_POS[sites[0].id];
  const lastInView = lastUsed && lastUsed !== value && sites.some((s) => s.id === lastUsed) ? siteInfo(lastUsed) : null;
  const lastPos = lastInView ? BODY_POS[lastInView.id] : null;

  return (
    <div className="flex flex-col items-center gap-2.5">
      {/* Alternador: Só Abdômen (4 pontos) vs Corpo Todo (6 pontos) — alvos >= 44px */}
      <div role="tablist" aria-label="Modo de rodízio" className="grid w-full grid-cols-2 gap-1 rounded-xl bg-muted p-1">
        {([
          { id: 'abdomen', label: 'Só Abdômen (4 pontos)' },
          { id: 'corpo', label: 'Corpo Todo (6 pontos)' },
        ] as const).map((t) => {
          const on = mode === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => onModeChange(t.id)}
              className={cn(
                'flex min-h-11 cursor-pointer touch-manipulation items-center justify-center rounded-lg border-0 px-2 font-[inherit] text-xs font-semibold transition-[background-color,color,box-shadow] duration-150 select-none',
                on ? 'bg-card text-foreground shadow-sm' : 'bg-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Silhueta humana anatômica orgânica */}
      <div className="relative flex w-full justify-center overflow-hidden rounded-2xl border border-border/60 bg-background/60 py-1">
        <svg viewBox="0 0 260 288" className="h-64 w-auto max-w-full select-none" role="group" aria-label="Escolha o local da aplicação">
          {/* Contorno orgânico contínuo: ombros, braços, tronco, cintura, quadril e coxas */}
          <path
            d="M 96 10 C 90 20 84 26 68 32 C 50 38 42 54 38 80 L 24 156 C 20 176 14 196 8 210 C 4 220 10 228 18 225 C 24 222 28 214 32 204 L 40 218 C 44 223 50 220 49 213 L 44 196 L 56 146 L 68 96 L 74 116 C 78 138 78 158 72 182 C 66 206 64 238 66 286 L 122 286 L 124 224 C 125 216 135 216 136 224 L 138 286 L 194 286 C 196 238 194 206 188 182 C 182 158 182 138 186 116 L 192 96 L 204 146 L 216 196 L 211 213 C 210 220 216 223 220 218 L 228 204 C 232 214 236 222 242 225 C 250 228 256 220 252 210 C 246 196 240 176 236 156 L 222 80 C 218 54 210 38 192 32 C 176 26 170 20 164 10 Z"
            className="fill-[#dce6e5] stroke-[#7a8d8b] dark:fill-[#1d2e2d] dark:stroke-[#517270]"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* Linhas anatômicas sutis (peitoral, cintura, virilha) */}
          <g className="fill-none stroke-[#7a8d8b]/70 dark:stroke-[#517270]/80" strokeWidth="1.6" strokeLinecap="round">
            <path d="M 80 86 Q 102 96 122 88" />
            <path d="M 180 86 Q 158 96 138 88" />
            <path d="M 82 156 Q 88 166 92 174" />
            <path d="M 178 156 Q 172 166 168 174" />
            <path d="M 108 204 Q 130 224 152 204" />
          </g>

          {/* Umbigo + círculo tracejado da zona de segurança (2 dedos / 5 cm) */}
          <circle cx="130" cy="162" r="2.8" className="fill-[#647b79] dark:fill-[#6f9491]" />
          <circle
            cx="130"
            cy="162"
            r="22"
            fill="none"
            className="stroke-[#647b79]/80 dark:stroke-[#6f9491]/80"
            strokeWidth="1.5"
            strokeDasharray="4 4"
          />

          {/* Pontos clicáveis (área de toque mínima >= 44px via círculo transparente r=24) */}
          {sites.map((s) => {
            const p = BODY_POS[s.id];
            const on = value === s.id;
            const hint = suggested === s.id;
            const isLast = lastUsed === s.id;
            return (
              <g
                key={s.id}
                role="button"
                tabIndex={0}
                aria-label={`${s.label}${hint ? ' (sugerido)' : ''}${isLast ? ' (último usado)' : ''}`}
                aria-pressed={on}
                onClick={() => onChange(s.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onChange(s.id);
                  }
                }}
                className="cursor-pointer outline-none"
              >
                {/* Área de toque invisível generosa (>= 44px) */}
                <circle cx={p.x} cy={p.y} r="24" fill="transparent" />

                {/* Halo concêntrico */}
                {on ? (
                  <>
                    <circle cx={p.x} cy={p.y} r="17" className="fill-primary/14 stroke-primary/30" strokeWidth="1" />
                    <circle cx={p.x} cy={p.y} r="12" className="origin-center animate-ping fill-primary/35 motion-reduce:hidden" style={{ transformBox: 'fill-box' }} />
                    <circle cx={p.x} cy={p.y} r="10" className="fill-primary stroke-card" strokeWidth="2.5" />
                    {/* Pino teal acima do ponto selecionado (igual à referência) */}
                    <g transform={`translate(${p.x}, ${p.y - 4})`} aria-hidden="true">
                      <path
                        d="M 0 0 C -5 -6 -8 -10 -8 -14 A 8 8 0 1 1 8 -14 C 8 -10 5 -6 0 0 Z"
                        className="fill-[#0f5b55] stroke-card dark:fill-primary"
                        strokeWidth="1.4"
                      />
                      <circle cx="0" cy="-14" r="2.6" className="fill-card" />
                    </g>
                  </>
                ) : isLast ? (
                  <>
                    <circle cx={p.x} cy={p.y} r="14" className="fill-muted-foreground/12 stroke-muted-foreground/35" strokeWidth="1" strokeDasharray="3 2" />
                    <circle cx={p.x} cy={p.y} r="8" className="fill-muted-foreground/25 stroke-muted-foreground/70" strokeWidth="1.8" />
                    <circle cx={p.x} cy={p.y} r="3.5" className="fill-muted-foreground/80" />
                  </>
                ) : (
                  <>
                    {hint ? (
                      <circle cx={p.x} cy={p.y} r="12" className="origin-center animate-ping fill-primary/35 motion-reduce:hidden" style={{ transformBox: 'fill-box' }} />
                    ) : null}
                    <circle cx={p.x} cy={p.y} r="13" className="fill-primary/12" />
                    <circle cx={p.x} cy={p.y} r="9" className="fill-card stroke-primary" strokeWidth="2.2" />
                  </>
                )}
              </g>
            );
          })}
        </svg>

        {/* Etiqueta flutuante do último ponto usado (quando visível e diferente do selecionado) */}
        {lastInView && lastPos ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute rounded-lg border border-border bg-card/95 px-2 py-1 text-[11px] leading-tight shadow-sm backdrop-blur-xs"
            style={{
              top: `${Math.max(6, Math.min(72, (lastPos.y / 288) * 100 - 4))}%`,
              ...(lastPos.x > 130 ? { right: '8px' } : { left: '8px' }),
            }}
          >
            <div className="font-semibold text-foreground">{lastInView.short}</div>
            <div className="text-[10px] text-muted-foreground">Último</div>
          </div>
        ) : null}

        {/* Etiqueta flutuante do ponto selecionado */}
        <div
          aria-live="polite"
          className="pointer-events-none absolute max-w-[92%] truncate rounded-lg border border-primary/30 bg-card/95 px-2.5 py-1 text-xs font-semibold text-foreground shadow-sm backdrop-blur-xs"
          style={{
            top: `${Math.max(4, Math.min(78, (activePos.y / 288) * 100 - 18))}%`,
            left: '50%',
            transform: 'translateX(-50%)',
          }}
        >
          {active.label}
          {value === suggested ? <span className="ml-1 font-bold text-primary">· Sugerido</span> : null}
        </div>
      </div>

      {/* Dica clínica concisa */}
      <p className="m-0 text-center text-xs text-muted-foreground">
        Aplique a 2 dedos do umbigo · absorção igual em todos os locais
      </p>
    </div>
  );
}
