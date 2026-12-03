/**
 * Simulador de doses (ampola pronta · pó + água · caneta). Usado na tela do app e na página
 * pública. Só faz conta com os números da pessoa; o estado mora em quem chama.
 *
 * Compacto de propósito: abas → 3 cartões de remédio → no máximo 2 linhas de configuração →
 * resultado. O resultado (UI ou cliques) cabe na primeira dobra de um celular de 390px.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComponentType } from 'react';
import { BookOpen, Check, ChevronDown, CircleHelp, Droplets, Info, Minus, MoveHorizontal, Plus, Ruler, Sparkles, Syringe, TriangleAlert } from 'lucide-react';
import { InjectorPenIcon, PenArt, PowderWaterArt, VialLiquidIcon, VialPowderIcon, VialReadyArt } from './icons';
import { cn } from 'cn';
import { Badge } from '@/components/reui/badge';
import { Alert, AlertDescription } from '@/components/reui/alert';
import { CountUp } from '@/components/motion/CountUp';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { AnimatedSyringe, dragStep } from './animated-syringe';
import { PenDial } from './pen-dial';
import { YieldPanel } from './yield-panel';
import { NumField } from './num-field';
import {
  CLINICAL_EVIDENCE, DRUGS, PENS, PEN_FAMILIES, SYRINGES, computeDraw, computePen, idealWaterMl,
  type DrawResult, type DrugId, type PenFamily, type PenModel, type PenResult, type SyringeSize,
} from '@/utils/glp1Calculator';

export type SimMode = 'pronta' | 'po' | 'caneta';

export interface SimState {
  mode: SimMode;
  drug: DrugId;
  vialMg: number; vialMl: number;
  powderMg: number; waterMl: number;
  doseMg: number;
  syringe: SyringeSize;
  penFamily: PenFamily; penId: string; penDose: number;
  /** Quanto a pessoa pagou pelo frasco/caneta (R$). 0 = não informou. */
  price: number;
}

export const DEFAULT_SIM: SimState = {
  mode: 'po', drug: 'tirzepatida',
  vialMg: 15, vialMl: 1,
  powderMg: 60, waterMl: 3,
  doseMg: 5, syringe: 100,
  penFamily: 'mounjaro', penId: 'mounjaro-15', penDose: 5,
  price: 0,
};

export interface SimDerived {
  drug: DrugId;
  /** mg totais do frasco ou da caneta. */
  totalMg: number;
  doseMg: number;
  /** Nome curto do que a pessoa tem na mão (para o estoque e o lembrete). */
  label: string;
  /** Como aplicar, em uma linha (ex.: "25 UI na seringa" / "20 cliques"). */
  howTo: string;
  draw: DrawResult | null;
  pen: PenResult | null;
  penModel: PenModel | null;
  valid: boolean;
}

const num = (n: number, d = 2) => n.toLocaleString('pt-BR', { maximumFractionDigits: d });

export function deriveSim(s: SimState): SimDerived {
  if (s.mode === 'caneta') {
    const penModel = PENS.find((p) => p.id === s.penId) ?? PENS[0];
    const pen = computePen(penModel, s.penDose);
    const fam = PEN_FAMILIES.find((f) => f.id === penModel.family)!.name;
    return {
      drug: penModel.drug, totalMg: penModel.totalMg, doseMg: s.penDose,
      label: `${fam} ${penModel.label}`, howTo: pen ? `${pen.clicks} cliques` : '',
      draw: null, pen, penModel, valid: !!pen && !pen.aboveFullDose,
    };
  }
  const po = s.mode === 'po';
  const totalMg = po ? s.powderMg : s.vialMg;
  const totalMl = po ? s.waterMl : s.vialMl;
  const draw = computeDraw(totalMg, totalMl, s.doseMg, s.syringe, po ? 'po' : 'pronta');
  return {
    drug: s.drug, totalMg, doseMg: s.doseMg,
    label: `${DRUGS[s.drug].name} ${num(totalMg)} mg${po ? ` + ${num(totalMl)} mL` : ` / ${num(totalMl)} mL`}`,
    howTo: draw ? `${num(draw.units, 1)} UI (${num(draw.volumeMl)} mL) na seringa` : '',
    draw, pen: null, penModel: null, valid: !!draw && !draw.exceedsSyringe,
  };
}

// ───────────────────────── peças ─────────────────────────

const DOSES: Record<DrugId, number[]> = {
  tirzepatida: [2.5, 5, 7.5, 10, 12.5, 15],
  semaglutida: [0.25, 0.5, 1, 1.7, 2.4],
  retatrutida: [2, 4, 6, 8, 10, 12],
};
const VIAL_PRESETS = [{ mg: 15, ml: 1 }, { mg: 15, ml: 0.5 }, { mg: 30, ml: 1 }, { mg: 60, ml: 2 }];
const POWDERS = [10, 15, 30, 60];
const WATERS = [1, 2, 3, 5];
const OTHER = 'outro';

type IconType = ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
const DRUG_CARDS: Array<{ id: DrugId; title: string; sub: string; icon: IconType }> = [
  { id: 'tirzepatida', title: 'Mounjaro', sub: 'Tirzepatida', icon: Droplets },
  { id: 'semaglutida', title: 'Ozempic', sub: 'Semaglutida', icon: Syringe },
  { id: 'retatrutida', title: 'Retatrutida', sub: 'Triplo agonista', icon: Sparkles },
];
const PEN_CARDS: Array<{ id: PenFamily; title: string; sub: string }> = [
  { id: 'mounjaro', title: 'Mounjaro', sub: 'Tirzepatida' },
  { id: 'ozempic', title: 'Ozempic', sub: 'Semaglutida' },
  { id: 'wegovy', title: 'Wegovy', sub: 'Semaglutida' },
];

/**
 * Receptores que cada medicamento ativa (03/12/26, pedido do dono) — o "por quê" de cada cartão em
 * uma pílula curta: explica por que a dose e a resposta mudam de um para o outro. A sigla GCG
 * (glucagon) mantém os 3 cartões com a mesma altura no celular; o ⓘ ao lado explica cada uma.
 * Só o nome dos receptores (fármaco-básico, público em bula) — nunca dose nem recomendação.
 */
export const RECEPTOR_BADGE: Record<DrugId, string> = { tirzepatida: 'GLP-1 + GIP', semaglutida: 'GLP-1', retatrutida: 'GLP-1 · GIP · GCG' };
export const PEN_RECEPTOR_BADGE: Record<PenFamily, string> = { mounjaro: 'GLP-1 + GIP', ozempic: 'GLP-1', wegovy: 'GLP-1' };
export const RECEPTOR_HELP_TITLE = 'O que são GLP-1, GIP e GCG?';
const RECEPTOR_HELP: Array<{ key: string; name: string; text: string }> = [
  { key: 'GLP-1', name: 'GLP-1', text: 'Aumenta a saciedade, desacelera o esvaziamento do estômago e ajuda o pâncreas a liberar insulina quando a glicose está alta.' },
  { key: 'GIP', name: 'GIP', text: 'Age junto com o GLP-1 e ajuda no controle da glicose e da gordura.' },
  { key: 'GCG', name: 'GCG (glucagon)', text: 'Aumenta o gasto de energia do corpo e a queima de gordura no fígado.' },
];

/** Botão-ícone discreto: 24px de visual, 44px de área de toque (o ::after estende o clique). */
const HELP_BTN = "relative flex size-6 cursor-pointer touch-manipulation items-center justify-center rounded-full border-0 bg-transparent p-0 text-muted-foreground after:absolute after:-inset-2.5 after:content-[''] hover:text-foreground";

function ReceptorHelpBody() {
  return (
    <>
      <dl className="m-0 flex list-none flex-col gap-2.5 p-0">
        {RECEPTOR_HELP.map((r) => (
          <div key={r.key} className="flex flex-col gap-1">
            <dt><Badge variant="primary-light" size="xs">{r.name}</Badge></dt>
            <dd className="m-0 text-sm leading-relaxed text-muted-foreground">{r.text}</dd>
          </div>
        ))}
      </dl>
      <p className="m-0 text-xs leading-relaxed text-muted-foreground">
        Cada medicamento ativa um conjunto diferente de receptores — por isso a dose e a resposta mudam de um para o outro.
        A escolha do remédio e da dose é sempre do seu médico.
      </p>
    </>
  );
}

/** O ⓘ do grupo de medicamentos: no celular abre uma folha inferior; na tela larga, um popover. */
function ReceptorHelp() {
  return (
    <>
      <Sheet>
        <SheetTrigger render={
          <button type="button" aria-label={RECEPTOR_HELP_TITLE} className={cn(HELP_BTN, 'md:hidden')}>
            <Info className="size-4" aria-hidden="true" />
          </button>
        } />
        <SheetContent side="bottom" showCloseButton={false}
          className="dx-island mx-auto max-h-[85dvh] w-full max-w-md gap-4 overflow-y-auto rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))] p-4 [&>*]:shrink-0 [&_button]:font-[inherit]">
          <SheetHeader className="p-0">
            <SheetTitle className="text-base leading-tight font-semibold text-foreground">{RECEPTOR_HELP_TITLE}</SheetTitle>
          </SheetHeader>
          <ReceptorHelpBody />
          <SheetClose render={
            <button type="button" className="h-11 w-full shrink-0 cursor-pointer rounded-xl border border-solid border-border bg-card px-4 text-sm font-semibold text-foreground hover:bg-muted">
              Fechar
            </button>
          } />
        </SheetContent>
      </Sheet>
      <Popover>
        <PopoverTrigger render={
          <button type="button" aria-label={RECEPTOR_HELP_TITLE} className={cn(HELP_BTN, 'hidden md:flex')}>
            <Info className="size-4" aria-hidden="true" />
          </button>
        } />
        <PopoverContent align="end" className="dx-island w-80 gap-3 p-3.5">
          <PopoverHeader><PopoverTitle className="m-0 text-base leading-tight font-semibold">{RECEPTOR_HELP_TITLE}</PopoverTitle></PopoverHeader>
          <ReceptorHelpBody />
        </PopoverContent>
      </Popover>
    </>
  );
}

function ClinicalEvidenceCard({ drug }: { drug: DrugId }) {
  const [open, setOpen] = useState(true);
  const ev = CLINICAL_EVIDENCE[drug];
  return (
    <div className="overflow-hidden rounded-xl border border-primary/25 bg-card">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex min-h-11 w-full cursor-pointer touch-manipulation items-center justify-between gap-2 border-0 bg-[#0f5b55] px-3.5 py-2.5 text-left font-[inherit] text-xs font-semibold text-white transition-colors hover:bg-[#0d4f4a] dark:bg-[#134e4a] dark:hover:bg-[#165b56]"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Info className="size-4 shrink-0 opacity-90" aria-hidden="true" />
          <span className="truncate">{ev.header}</span>
        </span>
        <ChevronDown className={cn('size-4 shrink-0 transition-transform duration-200', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open ? (
        <div className="flex flex-col gap-2.5 p-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-border bg-background/60 px-2.5 py-2">
              <div className="text-[11px] leading-tight text-muted-foreground">Perda média nos estudos:</div>
              <div className="mt-0.5 text-base leading-tight font-bold text-primary tabular-nums">{ev.weightLoss}</div>
            </div>
            <div className="rounded-lg border border-border bg-background/60 px-2.5 py-2">
              <div className="text-[11px] leading-tight text-muted-foreground">Duração e dose alvo:</div>
              <div className="mt-0.5 text-sm leading-tight font-bold text-foreground tabular-nums">{ev.durationAndDose}</div>
            </div>
          </div>
          <p className="m-0 text-xs leading-relaxed text-foreground">{ev.mechanism}</p>
          <div className="flex items-start gap-1.5 border-t border-border/70 pt-2 text-[11px] leading-snug text-muted-foreground">
            <BookOpen className="mt-0.5 size-3.5 shrink-0 text-primary/80" aria-hidden="true" />
            <span>{ev.source} Resultados variam por pessoa; converse com seu médico.</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PickCard({ on, title, sub, badge, icon: Icon, onClick }: { on: boolean; title: string; sub: string; badge?: string; icon: IconType; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={cn(
        'relative flex min-h-[4.25rem] min-w-0 cursor-pointer touch-manipulation flex-col items-start gap-1 rounded-xl border border-solid p-2.5 font-[inherit] text-left transition-[background-color,border-color,box-shadow,transform] duration-150 select-none active:scale-[0.98]',
        on ? 'border-primary bg-primary/8 ring-1 ring-primary' : 'border-border bg-card hover:bg-muted/60',
      )}>
      {on ? (
        <span aria-hidden="true" className="absolute top-2 right-2 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Check className="size-2.5" strokeWidth={3} />
        </span>
      ) : null}
      <Icon className={cn('size-5', on ? 'text-primary' : 'text-muted-foreground')} aria-hidden="true" />
      <span className="w-full text-[0.8125rem] leading-tight font-semibold text-balance text-foreground">{title}</span>
      <span className="w-full truncate text-[0.6875rem] leading-none text-muted-foreground">{sub}</span>
      {/* Receptores que o medicamento ativa. `overflow-wrap: anywhere` de propósito: em 320px com fonte
          do sistema ampliada a pílula quebra em 2 linhas em vez de vazar para fora do cartão. */}
      {badge ? <span className="mt-0.5 inline-block max-w-full rounded-md bg-primary/10 px-1.5 py-0.5 text-[0.625rem] leading-tight font-semibold text-primary" style={{ overflowWrap: 'anywhere' }}>{badge}</span> : null}
    </button>
  );
}

/** Chip compacto (36px de altura, 44px de área de toque pelo ::after). */
function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={cn(
        "relative inline-flex h-9 shrink-0 cursor-pointer touch-manipulation items-center rounded-lg border border-solid px-3 font-[inherit] text-[0.8125rem] font-medium whitespace-nowrap tabular-nums transition-[background-color,border-color,color,transform] duration-150 select-none after:absolute after:inset-x-0 after:-inset-y-1 after:content-[''] active:scale-[0.97]",
        on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:bg-muted',
      )}>
      {children}
    </button>
  );
}

function StepBtn({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} disabled={disabled} onClick={onClick}
      className="flex size-11 shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-full border border-solid border-border bg-card font-[inherit] text-foreground transition-[background-color,transform] duration-150 select-none hover:bg-muted active:scale-95 disabled:cursor-default disabled:opacity-40 [&_svg]:size-4">
      {children}
    </button>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <span className="text-xs font-medium text-muted-foreground">{children}</span>;
}

function Pick({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: Array<{ value: string; label: string; badge?: string }> }) {
  const cur = options.find((o) => o.value === value);
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1">
      <Label>{label}</Label>
      <Select value={value} onValueChange={(next) => { if (next != null) onChange(String(next)); }}>
        {/* 44px de altura (03/12): o gatilho padrão do Select tem 32px — menos que o alvo de toque do app.
            A altura padrão vem de data-[size=default]:h-8, que vence um h-11 simples; daí o override igual. */}
        <SelectTrigger className="w-full text-base data-[size=default]:h-11">
          <SelectValue>{() => (
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-medium tabular-nums">{cur?.label ?? 'Escolha'}</span>
              {cur?.badge ? <Badge variant="success-light" size="sm">{cur.badge}</Badge> : null}
            </span>
          )}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value} className="min-h-11 text-base">
              <span className="flex items-center gap-2 tabular-nums">{o.label}{o.badge ? <Badge variant="success-light" size="sm">{o.badge}</Badge> : null}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
}

/** Respiro de cada lado da fileira de doses (a fileira "vaza" 12px para cada lado do cartão). */
const DOSE_ROW_PAD = 12;
/** Largura do esmaecimento na borda onde ainda há chip para ver. */
const DOSE_ROW_FADE = 16;

/**
 * Fileira de doses. A borda onde ainda há chip esmaece (em vez de cortar o texto no meio) e some
 * quando a fileira chega ao fim — 03/12/26: o último chip parecia cortado na borda direita.
 */
function DoseRow({ label, doses, value, onChange }: { label: string; doses: number[]; value: number; onChange: (n: number) => void }) {
  const [typing, setTyping] = useState(() => !doses.includes(value));
  const listed = doses.includes(value);
  const custom = typing || !listed; // dose fora dos botões (ex.: veio de arrastar a seringa) acende "Outra"
  const setCustom = setTyping;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setMore((m) => {
      const next = { left: el.scrollLeft > 2, right: el.scrollLeft < max - 2 };
      return next.left === m.left && next.right === m.right ? m : next;
    });
  }, []);
  // Confere no montar, quando a lista muda e quando a largura muda (girar o celular, fonte maior).
  useEffect(() => {
    measure();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure, doses.length]);
  const onScroll = (el: HTMLDivElement) => {
    const max = el.scrollWidth - el.clientWidth;
    setMore({ left: el.scrollLeft > 2, right: el.scrollLeft < max - 2 });
  };
  const mask =
    more.left || more.right
      ? `linear-gradient(to right, ${more.left ? 'transparent' : '#000'} ${DOSE_ROW_PAD}px, #000 ${DOSE_ROW_PAD}px, #000 calc(100% - ${DOSE_ROW_FADE}px), ${more.right ? 'transparent' : '#000'})`
      : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <Label>{label}</Label>
      <div ref={scrollRef} onScroll={(e) => onScroll(e.currentTarget)}
        className="-mx-3 flex gap-2 overflow-x-auto py-1 pr-4 pl-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}>
        {doses.map((mg) => <Chip key={mg} on={!custom && value === mg} onClick={() => { setCustom(false); onChange(mg); }}>{num(mg)} mg</Chip>)}
        <Chip on={custom} onClick={() => setCustom(true)}>{custom && !listed ? `Outra · ${num(value)} mg` : 'Outra'}</Chip>
      </div>
      {typing ? <NumField label="Dose da sua receita" unit="mg" value={value} onChange={(n) => { if (n > 0) onChange(n); }} /> : null}
    </div>
  );
}

function Steps({ steps }: { steps: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-t border-border/70">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="flex h-11 w-full cursor-pointer touch-manipulation items-center justify-between border-0 bg-transparent p-0 font-[inherit] text-sm font-medium text-muted-foreground select-none">
        Ver passo a passo da conta
        <ChevronDown className={cn('size-4 transition-transform duration-200', open && 'rotate-180')} aria-hidden="true" />
      </button>
      <div className={cn('grid transition-[grid-template-rows] duration-300 ease-out', open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}>
        <ol className="m-0 flex list-none flex-col gap-1.5 overflow-hidden p-0">
          {steps.map((s, i) => (
            <li key={i} className="flex gap-2 text-sm text-foreground last:pb-2">
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">{i + 1}</span>
              <span className="tabular-nums">{s}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

const TABS: Array<{ id: SimMode; label: string; icon: IconType; art: ComponentType<{ className?: string }> }> = [
  { id: 'pronta', label: 'Ampola pronta', icon: VialLiquidIcon, art: VialReadyArt },
  { id: 'po', label: 'Pó + água', icon: VialPowderIcon, art: PowderWaterArt },
  { id: 'caneta', label: 'Caneta', icon: InjectorPenIcon, art: PenArt },
];

// ───────────────────────── simulador ─────────────────────────

export function Glp1Simulator({ value, onChange }: { value: SimState; onChange: (next: SimState) => void }) {
  const s = value;
  const set = (patch: Partial<SimState>) => onChange({ ...s, ...patch });
  const d = deriveSim(s);
  const presetKey = VIAL_PRESETS.find((v) => v.mg === s.vialMg && v.ml === s.vialMl);
  const [customVial, setCustomVial] = useState(!presetKey);
  const [customPowder, setCustomPowder] = useState(() => !POWDERS.includes(s.powderMg));
  const ideal = s.mode === 'po' ? idealWaterMl(s.powderMg, s.doseMg, WATERS) : null;
  const famPens = PENS.filter((p) => p.family === s.penFamily);
  const penDoses = d.penModel ? Array.from(new Set([...DOSES[d.penModel.drug].filter((x) => x <= d.penModel!.fullDoseMg), d.penModel.fullDoseMg])).sort((a, b) => a - b) : [];
  const investigational = s.mode !== 'caneta' && DRUGS[s.drug].investigational;
  const [touched, setTouched] = useState(false);
  const [pulling, setPulling] = useState(false);
  /** A dose bate com um dos botões (2,5 · 5 · 7,5…)? Fica verde: a pessoa vê que chegou numa dose conhecida. */
  const known = s.mode !== 'caneta' && DOSES[s.drug].includes(s.doseMg);
  /** Caminho de volta (UI → mg): UI ÷ 100 = mL; mL × concentração = mg. 3 casas para o êmbolo voltar ao mesmo risco. */
  const exactConc = s.mode === 'po' ? s.powderMg / s.waterMl : s.vialMg / s.vialMl; // sem arredondar: 10 mg em 3 mL = 3,333…
  const unitsToMg = (u: number) => Math.round((u / 100) * exactConc * 1000) / 1000;
  /** Puxou a seringa: UI → mg. Se o risco cair colado numa dose dos botões, gruda nela (ímã). */
  const pullTo = (u: number) => {
    const st = dragStep(s.syringe);
    const near = DOSES[s.drug].find((mg) => Math.abs((mg / exactConc) * 100 - u) < st * 0.6);
    if (near != null && near !== s.doseMg) { try { navigator.vibrate?.(14); } catch { /* sem vibração */ } }
    setTouched(true);
    set({ doseMg: near ?? unitsToMg(u) });
  };
  const nudge = (dir: 1 | -1) => {
    if (!d.draw) return;
    const st = dragStep(s.syringe);
    const next = Math.min(s.syringe, Math.max(st, Math.round((d.draw.units + dir * st) / st) * st));
    setTouched(true);
    set({ doseMg: unitsToMg(next) });
  };
  const clickNudge = (dir: 1 | -1) => {
    if (!d.pen || !d.penModel) return;
    const next = Math.min(d.penModel.clicksFull, Math.max(1, d.pen.clicks + dir));
    set({ penDose: Math.round((next / d.penModel.clicksFull) * d.penModel.fullDoseMg * 1000) / 1000 });
  };

  // um aviso só, o mais importante
  let alert: { tone: 'destructive' | 'warning' | 'info'; node: React.ReactNode } | null = null;
  if (d.draw?.exceedsSyringe) {
    alert = { tone: 'destructive', node: <>{num(d.draw.units, 1)} UI não cabem na seringa de {s.syringe} UI.{' '}{d.draw.suggestedSyringe ? <button type="button" className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] font-semibold text-inherit underline underline-offset-2" onClick={() => set({ syringe: d.draw!.suggestedSyringe! })}>Usar a de {d.draw.suggestedSyringe} UI</button> : 'Passa de 1 mL: confira a concentração com quem prescreveu.'}</> };
  } else if (d.draw?.lowPrecision) {
    alert = { tone: 'warning', node: <>Menos de 10 UI é difícil de medir.{s.mode === 'po' && ideal ? <>{' '}<button type="button" className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] font-semibold text-inherit underline underline-offset-2" onClick={() => set({ waterMl: ideal })}>Usar {ideal} mL de água</button> deixa a leitura mais fácil.</> : s.syringe !== 30 ? ' A seringa de 30 UI lê melhor volumes pequenos.' : ''}</> };
  } else if (d.pen?.aboveFullDose && d.penModel) {
    alert = { tone: 'destructive', node: <>Essa dose é maior que a dose cheia desta caneta ({num(d.penModel.fullDoseMg)} mg). Escolha uma caneta de dose maior.</> };
  } else if (investigational) {
    alert = { tone: 'warning', node: <>A retatrutida ainda está em estudo, sem registro na Anvisa. Aqui é só a conta, a título de simulação.</> };
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Passo 1 — Formato (cartões ilustrados: Ampola pronta · Pó + água · Caneta) */}
      <div className="flex flex-col gap-2">
        <span className="inline-flex w-fit items-center rounded-full border border-border bg-card px-2.5 py-0.5 text-xs font-semibold text-foreground">
          1 · Formato
        </span>
        <div role="tablist" aria-label="O que você tem em mãos" className="grid grid-cols-3 gap-2">
          {TABS.map((t) => {
            const on = s.mode === t.id;
            const Art = t.art;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => set({ mode: t.id })}
                className={cn(
                  'flex min-h-[5.5rem] min-w-0 cursor-pointer touch-manipulation flex-col items-center justify-center gap-1.5 rounded-xl border border-solid px-1.5 py-2.5 font-[inherit] text-center transition-[background-color,border-color,box-shadow,transform] duration-150 select-none active:scale-[0.98]',
                  on ? 'border-primary bg-primary/6 text-foreground ring-1 ring-primary' : 'border-border bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                )}
              >
                <Art />
                <span className="text-xs leading-tight font-bold text-foreground">{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Passo 2 — Medicamento (ou caneta): cada cartão diz quais receptores ativa; o ⓘ explica */}
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center rounded-full border border-border bg-card px-2.5 py-0.5 text-xs font-semibold text-foreground">
          {s.mode === 'caneta' ? '2 · Qual caneta?' : '2 · Qual medicamento?'}
        </span>
        <ReceptorHelp />
      </div>
      <div className="grid grid-cols-3 gap-2">
        {s.mode === 'caneta'
          ? PEN_CARDS.map((c) => (
            <PickCard key={c.id} on={s.penFamily === c.id} title={c.title} sub={c.sub} badge={PEN_RECEPTOR_BADGE[c.id]} icon={InjectorPenIcon} onClick={() => {
              const list = PENS.filter((p) => p.family === c.id); const pick = list[list.length - 1];
              set({ penFamily: c.id, penId: pick.id, penDose: Math.min(s.penDose, pick.fullDoseMg) });
            }} />
          ))
          : DRUG_CARDS.map((c) => (
            <PickCard key={c.id} on={s.drug === c.id} title={c.title} sub={c.sub} badge={RECEPTOR_BADGE[c.id]} icon={c.icon}
              onClick={() => set({ drug: c.id, doseMg: DOSES[c.id].includes(s.doseMg) ? s.doseMg : DOSES[c.id][1] })} />
          ))}
      </div>

      {/* Evidência clínica com fonte científica (NEJM) — atualiza conforme o composto selecionado */}
      <ClinicalEvidenceCard drug={d.drug} />

      {/* configuração: no máximo 2 linhas */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-3">
        {s.mode === 'pronta' ? (
          <>
            <p className="m-0 flex items-center gap-1.5 rounded-lg border border-info/25 bg-info/6 px-2.5 py-1.5 text-xs text-info-foreground"><Info className="size-3.5 shrink-0 text-info" aria-hidden="true" />Líquido pronto para uso: não adicione água.</p>
            {s.drug === 'tirzepatida' ? (
              <Pick label="Rótulo do frasco" value={customVial ? OTHER : `${s.vialMg}|${s.vialMl}`}
                onChange={(v) => { if (v === OTHER) { setCustomVial(true); return; } const [mg, ml] = v.split('|').map(Number); setCustomVial(false); set({ vialMg: mg, vialMl: ml }); }}
                options={[...VIAL_PRESETS.map((v) => ({ value: `${v.mg}|${v.ml}`, label: `${num(v.mg)} mg / ${num(v.ml)} mL` })), { value: OTHER, label: 'Outro rótulo' }]} />
            ) : null}
            {customVial || s.drug !== 'tirzepatida' ? (
              <div className="flex gap-2.5">
                <NumField label="Total no frasco" unit="mg" value={s.vialMg} onChange={(n) => { if (n > 0) set({ vialMg: n }); }} />
                <NumField label="Volume do frasco" unit="mL" value={s.vialMl} onChange={(n) => { if (n > 0) set({ vialMl: n }); }} />
              </div>
            ) : null}
            {d.draw ? (
              <p className="m-0 -mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground tabular-nums" aria-live="polite">
                <span>Este frasco:</span>
                <strong key={`c${d.draw.concentration}`} className="rounded bg-primary/10 px-1.5 py-0.5 font-semibold text-primary motion-safe:animate-[dx-flash_.6s_ease-out]">{num(d.draw.concentration)} mg em cada mL</strong>
                <span>·</span>
                <strong key={`n${d.draw.dosesInVial}`} className="rounded bg-primary/10 px-1.5 py-0.5 font-semibold text-primary motion-safe:animate-[dx-flash_.6s_ease-out]">rende {d.draw.dosesInVial} {d.draw.dosesInVial === 1 ? 'dose' : 'doses'}</strong>
              </p>
            ) : null}
            <DoseRow key={s.drug} label="Dose da semana (a da sua receita)" doses={DOSES[s.drug]} value={s.doseMg} onChange={(n) => set({ doseMg: n })} />
          </>
        ) : s.mode === 'po' ? (
          <>
            <div className="grid grid-cols-2 gap-2.5">
              <Pick label="Frasco (pó)" value={customPowder ? OTHER : String(s.powderMg)}
                onChange={(v) => { if (v === OTHER) { setCustomPowder(true); return; } setCustomPowder(false); set({ powderMg: Number(v) }); }}
                options={[...POWDERS.map((mg) => ({ value: String(mg), label: `${mg} mg` })), { value: OTHER, label: 'Outro' }]} />
              <Pick label="Água adicionada" value={String(s.waterMl)} onChange={(v) => set({ waterMl: Number(v) })}
                options={WATERS.map((ml) => ({ value: String(ml), label: `${ml} mL`, badge: ideal === ml ? 'Ideal' : undefined }))} />
            </div>
            {customPowder ? <NumField label="Pó no frasco" unit="mg" value={s.powderMg} onChange={(n) => { if (n > 0) set({ powderMg: n }); }} /> : null}
            {d.draw ? (
              <p className="m-0 -mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground tabular-nums" aria-live="polite">
                <span>Este frasco:</span>
                <strong key={`c${d.draw.concentration}`} className="rounded bg-primary/10 px-1.5 py-0.5 font-semibold text-primary motion-safe:animate-[dx-flash_.6s_ease-out]">{num(d.draw.concentration)} mg em cada mL</strong>
                <span>·</span>
                <strong key={`n${d.draw.dosesInVial}`} className="rounded bg-primary/10 px-1.5 py-0.5 font-semibold text-primary motion-safe:animate-[dx-flash_.6s_ease-out]">rende {d.draw.dosesInVial} {d.draw.dosesInVial === 1 ? 'dose' : 'doses'}</strong>
              </p>
            ) : null}
            <DoseRow key={s.drug} label="Dose da semana (a da sua receita)" doses={DOSES[s.drug]} value={s.doseMg} onChange={(n) => set({ doseMg: n })} />
          </>
        ) : (
          <>
            <Pick label={`Caneta · ${d.penModel?.clicksFull ?? 60} cliques = dose cheia`} value={s.penId}
              onChange={(v) => { const p = PENS.find((x) => x.id === v); if (p) set({ penId: p.id, penDose: Math.min(s.penDose, p.fullDoseMg) }); }}
              options={famPens.map((p) => ({ value: p.id, label: `${PEN_FAMILIES.find((f) => f.id === p.family)?.name} ${p.label}` }))} />
            <DoseRow key={s.penId} label="Dose a aplicar (a da sua receita)" doses={penDoses} value={s.penDose} onChange={(n) => set({ penDose: n })} />
          </>
        )}
      </div>

      <style>{'@keyframes dx-pop{0%{transform:scale(.9)}60%{transform:scale(1.1)}100%{transform:scale(1)}}@keyframes dx-fade{from{opacity:0;transform:translateY(-2px)}to{opacity:1;transform:none}}@keyframes dx-flash{0%{background-color:color-mix(in oklab,var(--primary) 45%,transparent);transform:scale(1.06)}100%{transform:scale(1)}}'}</style>
      {/* resultado */}
      <div className="flex flex-col gap-3 rounded-2xl border border-primary/30 bg-linear-to-b from-primary/8 to-card p-4" aria-live="polite">
        {d.draw ? (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col">
                <span className="text-xs font-medium text-muted-foreground">Na seringa</span>
                <div className={cn('flex items-baseline gap-1.5 font-bold tabular-nums', d.draw.exceedsSyringe ? 'text-destructive' : 'text-foreground')}>
                  <CountUp value={d.draw.units} duration={450} format={(v) => num(v, 1)} className="text-5xl leading-none tracking-tight" />
                  <span className="text-xl">UI</span>
                </div>
                <span key={known ? `k${s.doseMg}` : 'u'} className={cn(
                  'mt-1.5 inline-flex items-center gap-1 self-start rounded-full px-3 py-1 text-lg leading-tight font-bold tabular-nums transition-[background-color,color,transform] duration-200',
                  known ? 'bg-success/15 text-success motion-safe:animate-[dx-pop_.35s_ease-out]' : 'bg-primary/10 text-primary', pulling && 'scale-105',
                )}>
                  {known ? <Check className="size-4" aria-hidden="true" /> : <span className="text-sm font-semibold opacity-70">=</span>}
                  {num(s.doseMg)} mg
                </span>
                <span className="mt-1 text-xs text-muted-foreground tabular-nums">{num(d.draw.volumeMl)} mL · {num(d.draw.concentration)} mg/mL</span>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                <span className="flex items-center gap-1">
                  <Label>Sua seringa</Label>
                  <Popover>
                    <PopoverTrigger render={
                      <button type="button" aria-label="O que é UI e qual seringa escolher"
                        className="relative flex size-6 cursor-pointer touch-manipulation items-center justify-center rounded-full border-0 bg-transparent p-0 text-muted-foreground after:absolute after:-inset-2.5 after:content-[''] hover:text-foreground">
                        <CircleHelp className="size-4" aria-hidden="true" />
                      </button>
                    } />
                    <PopoverContent align="end" className="dx-island w-72 gap-2 p-3.5">
                      <PopoverHeader><PopoverTitle className="m-0 text-base leading-tight font-semibold">UI é a marca da seringa</PopoverTitle></PopoverHeader>
                      <PopoverDescription className="text-sm leading-relaxed text-muted-foreground">
                        Na seringa de insulina, <strong className="font-semibold text-foreground">100 UI = 1 mL</strong>, seja qual for o tamanho dela. Por isso a dose em UI não muda quando você troca de seringa.
                      </PopoverDescription>
                      <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm text-foreground">
                        {SYRINGES.map((y) => (
                          <li key={y.size} className="flex items-baseline justify-between gap-2 tabular-nums">
                            <span className="font-semibold">{y.label}</span>
                            <span className="text-muted-foreground">cabe {num(y.ml)} mL · risco a cada {y.tick} UI</span>
                          </li>
                        ))}
                      </ul>
                      <p className="m-0 text-xs text-muted-foreground">Escolha a que você tem em casa: o desenho mostra onde o êmbolo para nela.</p>
                    </PopoverContent>
                  </Popover>
                </span>
                <div role="radiogroup" aria-label="Tamanho da sua seringa" className="flex gap-0.5 rounded-xl bg-muted p-0.5">
                  {SYRINGES.map((y) => {
                    const on = s.syringe === y.size;
                    return (
                      <button key={y.size} type="button" role="radio" aria-checked={on} aria-label={`Seringa de ${y.label}, cabe ${num(y.ml)} mL`} onClick={() => set({ syringe: y.size })}
                        className={cn('flex h-11 min-w-12 cursor-pointer touch-manipulation flex-col items-center justify-center rounded-[10px] border-0 px-1.5 font-[inherit] leading-none tabular-nums transition-[background-color,color,box-shadow] duration-150 select-none', on ? 'bg-card text-foreground shadow-sm' : 'bg-transparent text-muted-foreground')}>
                        <span className="text-sm font-bold">{y.size}</span>
                        <span className={cn('mt-0.5 text-[0.625rem] font-medium', on ? 'text-primary' : 'text-muted-foreground')}>{num(y.ml)} mL</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            {/* o que muda (e o que não muda) ao trocar de seringa */}
            <p key={s.syringe} className="m-0 -mt-1 flex items-start gap-1.5 rounded-lg bg-muted/60 px-2.5 py-1.5 text-xs text-muted-foreground motion-safe:animate-[dx-fade_.3s_ease-out]">
              <Ruler className="mt-px size-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span>Seringa de <strong className="font-semibold text-foreground">{s.syringe} UI</strong>: cabe {num(SYRINGES.find((y) => y.size === s.syringe)!.ml)} mL, com um risco a cada {SYRINGES.find((y) => y.size === s.syringe)!.tick} UI. A dose é a mesma em qualquer seringa; muda só o tamanho e os riscos.</span>
            </p>
            <AnimatedSyringe className="mx-auto max-w-lg" units={d.draw.units} size={s.syringe} over={d.draw.exceedsSyringe} invite={!touched} onDragChange={setPulling} onUnits={pullTo} />
            {/* ajuste fino: um risco por toque. Puxar a seringa muda a dose (UI → mg). */}
            <div className="mx-auto -mt-1 flex w-full max-w-lg items-center justify-between gap-2">
              <StepBtn label={`Menos ${num(dragStep(s.syringe), 1)} UI`} disabled={d.draw.units <= dragStep(s.syringe)} onClick={() => nudge(-1)}><Minus aria-hidden="true" /></StepBtn>
              {touched ? (
                <span className={cn('flex min-w-0 items-center justify-center gap-1.5 rounded-full px-3.5 py-2 text-center text-base leading-tight font-bold tabular-nums transition-colors duration-200', known ? 'bg-success/15 text-success' : 'bg-muted text-foreground')}>
                  {known ? <Check className="size-4 shrink-0" aria-hidden="true" /> : null}{num(d.draw.units, 1)} UI = {num(s.doseMg)} mg
                </span>
              ) : (
                <span className="flex min-w-0 items-center justify-center gap-1.5 rounded-full bg-primary/10 px-3 py-1.5 text-center text-[0.8125rem] leading-tight font-medium text-primary">
                  <MoveHorizontal className="size-4 shrink-0 motion-safe:animate-[dx-swipe_1.6s_ease-in-out_infinite]" aria-hidden="true" />Puxe o êmbolo ou deslize a régua
                </span>
              )}
              <style>{'@keyframes dx-swipe{0%,100%{transform:translateX(-3px)}50%{transform:translateX(3px)}}'}</style>
              <StepBtn label={`Mais ${num(dragStep(s.syringe), 1)} UI`} disabled={d.draw.units >= s.syringe} onClick={() => nudge(1)}><Plus aria-hidden="true" /></StepBtn>
            </div>
          </>
        ) : d.pen && d.penModel ? (
          <div className="flex items-center gap-3">
            <div className="flex shrink-0 flex-col items-center gap-1.5">
              <PenDial clicks={d.pen.clicks} clicksFull={d.penModel.clicksFull} over={d.pen.aboveFullDose} />
              <div className="flex items-center gap-2">
                <StepBtn label="Menos 1 clique" disabled={d.pen.clicks <= 1} onClick={() => clickNudge(-1)}><Minus aria-hidden="true" /></StepBtn>
                <StepBtn label="Mais 1 clique" disabled={d.pen.clicks >= d.penModel.clicksFull} onClick={() => clickNudge(1)}><Plus aria-hidden="true" /></StepBtn>
              </div>
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-muted-foreground">Gire o seletor</span>
              <span className="text-lg leading-tight font-bold text-foreground tabular-nums">{d.pen.clicks} cliques</span>
              <span className="text-sm text-muted-foreground tabular-nums">≈ {num(d.pen.deliveredMg)} mg · {num(d.pen.approxUnits / 100)} mL</span>
              <span className="text-xs text-muted-foreground">de {d.penModel.clicksFull} cliques da dose cheia</span>
            </div>
          </div>
        ) : (
          <p className="m-0 py-6 text-center text-sm text-muted-foreground">Preencha os campos acima para ver a dose.</p>
        )}

        {alert ? (
          <Alert variant={alert.tone}><TriangleAlert aria-hidden="true" /><AlertDescription>{alert.node}</AlertDescription></Alert>
        ) : null}

        {d.valid ? (
          <YieldPanel
            kind={s.mode === 'caneta' ? 'caneta' : 'frasco'}
            totalMg={d.totalMg} doseMg={d.doseMg}
            doses={d.draw ? d.draw.dosesInVial : d.pen!.dosesInPen}
            validDoses={d.pen ? d.pen.dosesWithinValidity : undefined}
            inUseDays={d.penModel?.inUseDays}
            leftoverMg={d.draw?.leftoverMg ?? 0}
            price={s.price} onPrice={(n) => set({ price: n })}
          />
        ) : null}

        {s.mode === 'caneta' ? <p className="m-0 text-xs text-muted-foreground">Contagem aproximada, feita por usuários. O fabricante não publica tabela de cliques nem orienta fracionar a caneta.</p> : null}
        {(d.draw ?? d.pen) ? <Steps steps={(d.draw ?? d.pen)!.steps} /> : null}
      </div>
    </div>
  );
}
