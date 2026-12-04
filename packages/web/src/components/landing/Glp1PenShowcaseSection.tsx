import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, BellRing, Calculator, Package, RotateCw, Sparkles, Syringe, ShieldCheck } from 'lucide-react';
import { AnimatedSyringe } from '@/components/glp1/animated-syringe';
import { PenDial } from '@/components/glp1/pen-dial';

type PenPreset = {
  id: string;
  label: string;
  penLabel: string;
  targetDose: string;
  clicks: number;
  clicksFull: number;
  route: string;
};

const PEN_PRESETS: PenPreset[] = [
  {
    id: 'mounjaro',
    label: 'Mounjaro',
    penLabel: 'KwikPen 5 mg · dose de 2,5 mg',
    targetDose: '2,5 mg',
    clicks: 30,
    clicksFull: 60,
    route: '/calculadora-mounjaro',
  },
  {
    id: 'ozempic',
    label: 'Ozempic',
    penLabel: 'FlexTouch 1 mg · dose de 0,5 mg',
    targetDose: '0,5 mg',
    clicks: 37,
    clicksFull: 74,
    route: '/calculadora-ozempic',
  },
  {
    id: 'wegovy',
    label: 'Wegovy',
    penLabel: 'FlexTouch 2,4 mg · dose de 1 mg',
    targetDose: '1,0 mg',
    clicks: 31,
    clicksFull: 74,
    route: '/calculadora-wegovy',
  },
];

const QUICK_ROUTES = [
  { label: 'Mounjaro', route: '/calculadora-mounjaro' },
  { label: 'Tirzepatida', route: '/calculadora-tirzepatida' },
  { label: 'Ozempic', route: '/calculadora-ozempic' },
  { label: 'Wegovy', route: '/calculadora-wegovy' },
  { label: 'Retatrutida', route: '/calculadora-retatrutida' },
] as const;

/** Exemplo fixo educativo para a seringa interativa: frasco 60 mg em 3 mL (20 mg/mL → 5 UI = 1 mg). */
const MG_PER_ML = 20;
const SYRINGE_DOSE_PRESETS = [2.5, 5, 7.5, 10] as const;

export const Glp1PenShowcaseSection = () => {
  const navigate = useNavigate();
  const [mode, setMode] = useState<'caneta' | 'seringa'>('caneta');
  const [penId, setPenId] = useState<string>('mounjaro');
  const [syringeUnits, setSyringeUnits] = useState<number>(25);

  const activePen = useMemo(
    () => PEN_PRESETS.find((p) => p.id === penId) ?? PEN_PRESETS[0],
    [penId],
  );

  // 1 mL = 100 UI → mg = (units / 100) * MG_PER_ML
  const syringeMg = useMemo(
    () => ((syringeUnits / 100) * MG_PER_ML).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    [syringeUnits],
  );
  const syringeMl = useMemo(
    () => (syringeUnits / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    [syringeUnits],
  );

  return (
    <section
      id="canetas"
      className="scroll-mt-20 py-12 sm:py-18"
      aria-labelledby="glp1-heading"
    >
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6 lg:px-8">
        <div className="relative overflow-hidden rounded-[24px] border border-[#20b2aa]/30 bg-[linear-gradient(150deg,#071e1d_0%,#0c2e2b_55%,#091a19_100%)] p-5 text-white shadow-[0_24px_60px_-28px_rgba(6,32,30,0.65)] sm:p-8 lg:p-10">
          {/* Luzes de estúdio clínicas por trás do vidro */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 right-0 size-80 rounded-full bg-[#20b2aa]/20 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-24 left-0 size-72 rounded-full bg-[#d4a574]/16 blur-3xl"
          />

          <div className="relative grid grid-cols-1 items-center gap-7 lg:grid-cols-12 lg:gap-10">
            {/* Coluna esquerda: Proposta de valor + atalhos diretos por medicamento */}
            <div className="min-w-0 lg:col-span-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-bold text-[#9ef0ea] backdrop-blur-md">
                <span className="inline-flex size-5 items-center justify-center rounded-full bg-[#115e59] text-white" aria-hidden="true">
                  <Sparkles className="size-3 text-white" />
                </span>
                <span>Calculadora gratuita · sem cadastro</span>
              </div>

              <h2
                id="glp1-heading"
                className="mt-4 mb-0 font-heading text-2xl font-extrabold leading-[1.1] tracking-tight text-white sm:text-4xl"
              >
                Usa Mounjaro, Ozempic, Wegovy ou tirzepatida?
              </h2>

              <p className="mt-3 mb-0 max-w-xl text-sm leading-relaxed text-[#c6e2df] sm:text-base">
                Calcule na hora quantos cliques girar na caneta ou quantas UI puxar na seringa — e no app acompanhe estoque, rodízio do local e seus exames de sangue no mesmo lugar.
              </p>

              {/* Atalhos diretos por medicamento (SEO + acesso em 1 toque) */}
              <div className="mt-5">
                <p className="m-0 mb-2 text-xs font-semibold text-[#9bc8c3]">
                  Abrir calculadora pronta para:
                </p>
                <div className="flex flex-wrap gap-2">
                  {QUICK_ROUTES.map((item) => (
                    <a
                      key={item.route}
                      href={`#${item.route}`}
                      onClick={(e) => {
                        e.preventDefault();
                        navigate(item.route);
                      }}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/18 bg-white/10 px-3.5 text-xs font-bold text-white no-underline backdrop-blur-md transition-colors hover:border-[#5fc9c3]/60 hover:bg-white/16 sm:text-sm"
                    >
                      <Calculator className="size-3.5 text-[#5fc9c3]" aria-hidden="true" />
                      <span>{item.label}</span>
                    </a>
                  ))}
                </div>
              </div>

              {/* 3 diferenciais do app para quem faz tratamento com caneta */}
              <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {[
                  { icon: Package, title: 'Estoque e rendimento', desc: 'Mostra quantas doses restam no frasco ou caneta.' },
                  { icon: RotateCw, title: 'Rodízio do local', desc: 'Alterna abdômen, coxa e braço sem repetir ponto.' },
                  { icon: BellRing, title: 'Lembrete + exames', desc: 'Avisa no dia da dose junto com glicemia e lipídios.' },
                ].map((f) => {
                  const Icon = f.icon;
                  return (
                    <div
                      key={f.title}
                      className="rounded-xl border border-white/12 bg-white/[0.06] p-3 backdrop-blur-md"
                    >
                      <Icon className="size-4 text-[#5fc9c3]" aria-hidden="true" />
                      <p className="mt-1.5 mb-0 font-heading text-xs font-bold text-white">{f.title}</p>
                      <p className="mt-0.5 mb-0 text-xs leading-snug text-[#b4d4d0]">{f.desc}</p>
                    </div>
                  );
                })}
              </div>

              {/* CTAs em destaque AA */}
              <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
                <button
                  type="button"
                  onClick={() => navigate(activePen.route)}
                  className="inline-flex min-h-12 shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl border-0 bg-[#5fc9c3] bg-[linear-gradient(135deg,#66d6cf,#42b8b0)] px-5 text-sm font-extrabold text-[#04201e] transition-[transform,filter] hover:brightness-105 active:scale-[0.98]"
                >
                  <span>Abrir calculadora grátis</span>
                  <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/registrar')}
                  className="inline-flex min-h-12 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-xl border border-white/25 bg-white/[0.06] px-4 text-sm font-bold text-white backdrop-blur-md transition-colors hover:bg-white/14"
                >
                  Controlar no app
                </button>
              </div>
            </div>

            {/* Coluna direita: Cartão interativo de vidro com PenDial e AnimatedSyringe REAIS do app */}
            <div className="min-w-0 lg:col-span-6">
              <div className="rounded-2xl border border-white/20 bg-card/95 p-4 text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.6),0_20px_50px_-20px_rgba(0,0,0,0.45)] backdrop-blur-xl sm:p-5">
                {/* Alternador Caneta (cliques) | Seringa (UI) */}
                <div
                  role="tablist"
                  aria-label="Modo da prévia da calculadora de doses"
                  className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-muted/60 p-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'caneta'}
                    onClick={() => setMode('caneta')}
                    className={[
                      'inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border-0 px-2.5 text-xs font-bold transition-colors sm:text-sm',
                      mode === 'caneta'
                        ? 'bg-[#115e59] text-white'
                        : 'bg-transparent text-muted-foreground hover:text-foreground',
                    ].join(' ')}
                  >
                    <Calculator className="size-4 shrink-0" aria-hidden="true" />
                    <span>Caneta · cliques</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'seringa'}
                    onClick={() => setMode('seringa')}
                    className={[
                      'inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border-0 px-2.5 text-xs font-bold transition-colors sm:text-sm',
                      mode === 'seringa'
                        ? 'bg-[#115e59] text-white'
                        : 'bg-transparent text-muted-foreground hover:text-foreground',
                    ].join(' ')}
                  >
                    <Syringe className="size-4 shrink-0" aria-hidden="true" />
                    <span className="hidden sm:inline">Seringa · puxe na tela</span>
                    <span className="sm:hidden">Seringa · UI</span>
                  </button>
                </div>

                {mode === 'caneta' ? (
                  <div className="mt-4 space-y-4">
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Escolher caneta de exemplo">
                      {PEN_PRESETS.map((p) => {
                        const selected = p.id === activePen.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => setPenId(p.id)}
                            className={[
                              'inline-flex min-h-11 cursor-pointer items-center rounded-xl border px-3 text-xs font-bold transition-colors sm:text-sm',
                              selected
                                ? 'border-primary bg-primary/12 text-primary'
                                : 'border-border bg-background text-foreground hover:bg-muted',
                            ].join(' ')}
                          >
                            {p.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-col items-center gap-4 rounded-xl border border-border bg-background/80 p-4 sm:flex-row sm:items-center">
                      <PenDial clicks={activePen.clicks} clicksFull={activePen.clicksFull} />
                      <div className="min-w-0 flex-1 text-center sm:text-left">
                        <p className="m-0 text-xs font-bold text-primary">Simulação de exemplo</p>
                        <h3 className="mt-1 mb-0 font-heading text-lg font-extrabold text-foreground">
                          {activePen.penLabel}
                        </h3>
                        <p className="mt-1.5 mb-0 text-sm text-muted-foreground">
                          <strong className="text-foreground">{activePen.clicks} cliques</strong> de{' '}
                          {activePen.clicksFull} na caneta cheia equivalem aproximadamente a{' '}
                          <strong className="text-foreground">{activePen.targetDose}</strong>.
                        </p>
                        <p className="mt-2 mb-0 text-xs text-muted-foreground">
                          Contagem de referência usada por pacientes; o fabricante não publica tabela oficial de fracionamento.
                        </p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Escolher dose de exemplo na seringa">
                        {SYRINGE_DOSE_PRESETS.map((mg) => {
                          const targetUi = Math.round((mg / MG_PER_ML) * 100);
                          const selected = Math.abs(syringeUnits - targetUi) < 1;
                          return (
                            <button
                              key={mg}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => setSyringeUnits(targetUi)}
                              className={[
                                'inline-flex min-h-11 cursor-pointer items-center rounded-xl border px-3 text-xs font-bold tabular-nums transition-colors',
                                selected
                                  ? 'border-primary bg-primary/12 text-primary'
                                  : 'border-border bg-background text-foreground hover:bg-muted',
                              ].join(' ')}
                            >
                              {mg.toLocaleString('pt-BR')} mg
                            </button>
                          );
                        })}
                      </div>
                      <span className="text-xs font-semibold tabular-nums text-muted-foreground">
                        Exemplo: 60 mg / 3 mL
                      </span>
                    </div>

                    <div className="rounded-xl border border-border bg-background/80 p-3.5">
                      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                        <span className="font-heading text-2xl font-extrabold tabular-nums text-foreground">
                          {syringeUnits} UI{' '}
                          <span className="text-sm font-semibold text-primary">= {syringeMg} mg</span>
                        </span>
                        <span className="text-xs font-semibold tabular-nums text-muted-foreground">
                          {syringeMl} mL · seringa 100 UI
                        </span>
                      </div>
                      <AnimatedSyringe
                        units={syringeUnits}
                        size={100}
                        onUnits={setSyringeUnits}
                        invite
                      />
                    </div>
                  </div>
                )}

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                    <span>Simulação matemática · o Dr. Exame não indica dose.</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate(activePen.route)}
                    className="inline-flex min-h-11 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-xs font-bold text-primary hover:underline"
                  >
                    <span>Personalizar com meu frasco</span>
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
