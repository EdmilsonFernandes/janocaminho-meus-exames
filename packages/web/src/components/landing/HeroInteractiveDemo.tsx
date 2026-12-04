import { useMemo, useState } from 'react';
import { Tabs } from '@base-ui/react/tabs';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  ReferenceArea,
  ReferenceLine,
  Tooltip,
} from 'recharts';
import {
  FileText,
  Sparkles,
  TrendingUp,
  ArrowUp,
  Check,
  BookOpen,
  MessageSquare,
  Upload,
  Info,
} from 'lucide-react';
import { DrExame } from '../DrExame';
import { Badge } from '@/components/reui/badge';
import { ChartContainer, type ChartConfig } from '@/components/ui/chart';
import { TodayMarker } from '@/components/charts/TodayMarker';
import { planTodayAxis } from '@/components/charts/recency';
import {
  DEMO_EXAM_META,
  DEMO_MARKERS,
  DEMO_SUMMARY,
  getDemoMarker,
  type DemoMarker,
  type DemoMarkerKey,
} from './demoExamData';

interface HeroInteractiveDemoProps {
  onTryOwnExam: () => void;
}

const EVOLUTION_KEYS: DemoMarkerKey[] = ['ldl', 'triglicerideos', 'glicemia'];

const chartConfig: ChartConfig = {
  value: {
    label: 'Resultado',
    theme: { light: '#115e59', dark: '#5fc9c3' },
  },
};

function MiniRangeBar({ marker }: { marker: DemoMarker }) {
  const span = marker.scaleMax - marker.scaleMin;
  const clampPct = (v: number) => Math.max(2, Math.min(98, ((v - marker.scaleMin) / span) * 100));
  const refStart = clampPct(Math.max(marker.scaleMin, marker.refLow));
  const refEnd = clampPct(Math.min(marker.scaleMax, marker.refHigh));
  const valPos = clampPct(marker.value);
  const dotColor = marker.status === 'above' ? 'bg-warning' : 'bg-success';

  return (
    <div className="relative mt-2 h-2 w-full rounded-full bg-muted" aria-hidden="true">
      <div
        className="absolute top-0 bottom-0 rounded-full bg-success/25"
        style={{ left: `${refStart}%`, width: `${Math.max(8, refEnd - refStart)}%` }}
      />
      <span
        className={`absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card ${dotColor}`}
        style={{ left: `${valPos}%` }}
      />
    </div>
  );
}

export const HeroInteractiveDemo = ({ onTryOwnExam }: HeroInteractiveDemoProps) => {
  const [selectedEvolution, setSelectedEvolution] = useState<DemoMarkerKey>('ldl');
  const [showAllMobileMarkers, setShowAllMobileMarkers] = useState(false);
  const activeMarker = useMemo(() => getDemoMarker(selectedEvolution), [selectedEvolution]);

  const nowMs = useMemo(() => Date.now(), []);
  const axisPlan = useMemo(() => {
    const first = activeMarker.series[0].ts;
    const last = activeMarker.series[activeMarker.series.length - 1].ts;
    return planTodayAxis(first, last, nowMs);
  }, [activeMarker, nowMs]);

  const xDomain = useMemo<[number, number]>(() => {
    const first = activeMarker.series[0].ts;
    const last = activeMarker.series[activeMarker.series.length - 1].ts;
    return [first, axisPlan.show && axisPlan.domainEnd ? axisPlan.domainEnd : last];
  }, [activeMarker, axisPlan]);

  const yDomain = useMemo<[number, number]>(() => {
    const vals = activeMarker.series.map((p) => p.value);
    const refFloor = activeMarker.refLow > 0 ? activeMarker.refLow : Math.max(0, activeMarker.refHigh - 25);
    const min = Math.min(...vals, refFloor);
    const max = Math.max(...vals, activeMarker.refHigh);
    const pad = Math.max(4, Math.round((max - min) * 0.14));
    return [Math.max(0, Math.floor(min - pad)), Math.ceil(max + pad)];
  }, [activeMarker]);

  const aboveCount = useMemo(() => DEMO_MARKERS.filter((m) => m.status === 'above').length, []);
  const normalCount = DEMO_MARKERS.length - aboveCount;

  return (
    <div
      className="dx-glass-surface w-full min-w-0 overflow-hidden rounded-2xl text-foreground"
      aria-label="Demonstração interativa do Dr. Exame com dados fictícios"
    >
      {/* Cabeçalho estilo app Dr. Exame com aviso claro de demonstração */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-white/40 px-4 py-3 dark:bg-white/[0.03]">
        <div className="flex min-w-0 items-center gap-2.5">
          <DrExame size={28} sx={{ borderRadius: '12px', flexShrink: 0 }} />
          <div className="min-w-0">
            <p className="m-0 font-heading text-sm font-bold leading-snug text-foreground">
              {DEMO_EXAM_META.examTitle}
            </p>
            <p className="m-0 text-xs text-muted-foreground">
              {DEMO_EXAM_META.patientLabel} · Coleta {DEMO_EXAM_META.collectionDateLabel}
            </p>
          </div>
        </div>
        <Badge variant="info-light" radius="full" size="lg" className="font-semibold">
          <Info className="size-3.5" aria-hidden="true" />
          Demonstração · fictício
        </Badge>
      </div>

      {/* 3 abas funcionais sem cadastro (Base UI Tabs em pílula de vidro) */}
      <Tabs.Root defaultValue="laudo" className="flex flex-col">
        <Tabs.List
          aria-label="Visualizações do exame de demonstração"
          className="grid grid-cols-3 gap-1 border-b border-border/80 bg-muted/30 p-1.5"
        >
          {[
            { value: 'laudo', label: 'Laudo', icon: FileText },
            { value: 'resumo', label: 'Resumo por IA', shortLabel: 'Resumo IA', icon: Sparkles },
            { value: 'evolucao', label: 'Evolução', icon: TrendingUp },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <Tabs.Tab
                key={tab.value}
                value={tab.value}
                className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-transparent bg-transparent px-2 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground data-[active]:border-border data-[active]:bg-card data-[active]:text-primary data-[active]:shadow-xs sm:text-sm"
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">{tab.label}</span>
                <span className="sm:hidden">{tab.shortLabel ?? tab.label}</span>
              </Tabs.Tab>
            );
          })}
        </Tabs.List>

        {/* ABA 1: LAUDO (todos os 6 marcadores — compacto no mobile com expansão para não esticar a 1ª dobra) */}
        <Tabs.Panel value="laudo" className="p-3.5 sm:p-5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{DEMO_EXAM_META.labLabel}</span>
            <span className="font-semibold text-foreground">
              {aboveCount} acima da ref. · {normalCount} na faixa
            </span>
          </div>

          <div className="divide-y divide-border/80 rounded-xl border border-border/80 bg-card/80">
            {DEMO_MARKERS.map((m, idx) => {
              const isAbove = m.status === 'above';
              const hiddenOnCompactMobile = !showAllMobileMarkers && idx >= 4;
              return (
                <div
                  key={m.key}
                  className={hiddenOnCompactMobile ? 'hidden px-3.5 py-2.5 sm:block' : 'px-3.5 py-2.5'}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-1.5">
                    <div className="min-w-0">
                      <span className="text-sm font-bold text-foreground">{m.name}</span>
                      <span className="ml-2 text-xs text-muted-foreground">Ref. {m.refText}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-heading text-base font-extrabold tabular-nums text-foreground">
                        {m.valueDisplay}{' '}
                        <span className="text-xs font-semibold text-muted-foreground">{m.unit}</span>
                      </span>
                      <Badge
                        variant={isAbove ? 'warning-light' : 'success-light'}
                        radius="full"
                        size="default"
                        className="font-bold"
                      >
                        {isAbove ? (
                          <ArrowUp className="size-3" aria-hidden="true" />
                        ) : (
                          <Check className="size-3" aria-hidden="true" />
                        )}
                        {m.statusLabel}
                      </Badge>
                    </div>
                  </div>
                  <MiniRangeBar marker={m} />
                </div>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setShowAllMobileMarkers((v) => !v)}
            className="mt-2.5 inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-xl border border-border/80 bg-card/70 px-3 text-xs font-bold text-primary transition-colors hover:bg-muted sm:hidden"
          >
            {showAllMobileMarkers ? 'Mostrar menos marcadores' : `Ver todos os ${DEMO_MARKERS.length} marcadores do laudo`}
          </button>
        </Tabs.Panel>

        {/* ABA 2: RESUMO POR IA */}
        <Tabs.Panel value="resumo" className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className="inline-flex size-7 items-center justify-center rounded-lg bg-[#115e59] text-white"
                aria-hidden="true"
              >
                <Sparkles className="size-4 text-white" />
              </span>
              <span className="font-heading text-sm font-bold text-foreground">
                Explicação em português simples
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
              <BookOpen className="size-3.5" aria-hidden="true" />
              <span>Fontes: {DEMO_SUMMARY.sources.join(' · ')}</span>
            </div>
          </div>

          <div className="rounded-xl border border-warning/25 bg-warning/10 p-3.5">
            <p className="m-0 text-sm font-bold text-warning-foreground dark:text-warning">
              {DEMO_SUMMARY.headline}
            </p>
            <p className="mt-1.5 mb-0 text-sm leading-relaxed text-foreground/90">
              {DEMO_SUMMARY.body}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-background/60 p-3.5">
            <p className="m-0 mb-2 flex items-center gap-1.5 text-xs font-bold text-foreground">
              <MessageSquare className="size-3.5 text-primary" aria-hidden="true" />
              <span>Perguntas prontas para levar ao seu médico</span>
            </p>
            <ul className="m-0 space-y-2 pl-4 text-sm leading-snug text-muted-foreground">
              {DEMO_SUMMARY.questionsForDoctor.slice(0, 2).map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ul>
          </div>

          <p className="m-0 text-xs font-medium text-muted-foreground">
            {DEMO_SUMMARY.disclaimer}
          </p>
        </Tabs.Panel>

        {/* ABA 3: EVOLUÇÃO */}
        <Tabs.Panel value="evolucao" className="space-y-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Escolher marcador na evolução">
              {EVOLUTION_KEYS.map((key) => {
                const m = getDemoMarker(key);
                const selected = key === selectedEvolution;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setSelectedEvolution(key)}
                    className={[
                      'inline-flex min-h-11 cursor-pointer items-center rounded-xl border px-3 text-xs font-bold transition-colors',
                      selected
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-foreground hover:bg-muted',
                    ].join(' ')}
                  >
                    {m.shortName}
                  </button>
                );
              })}
            </div>
            <span className="text-xs font-semibold tabular-nums text-muted-foreground">
              Último exame: {DEMO_EXAM_META.collectionDateLabel}
            </span>
          </div>

          <p className="m-0 text-sm leading-snug text-foreground">
            <strong className="font-bold">
              {activeMarker.name}: {activeMarker.valueDisplay} {activeMarker.unit}
            </strong>{' '}
            <span className="text-muted-foreground">— {activeMarker.takeaway}</span>
          </p>

          <ChartContainer
            config={chartConfig}
            className="aspect-auto h-[205px] w-full"
            aria-label={`Gráfico de evolução de ${activeMarker.name} entre jan/25 e out/26 (dados fictícios)`}
          >
            <LineChart data={activeMarker.series} margin={{ top: 22, right: 20, left: 0, bottom: 4 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" strokeWidth={1} />
              <ReferenceArea
                y1={activeMarker.refLow > 0 ? activeMarker.refLow : yDomain[0]}
                y2={activeMarker.refHigh}
                fill="var(--success)"
                fillOpacity={0.11}
              />
              <ReferenceLine
                y={activeMarker.refHigh}
                stroke="var(--success)"
                strokeOpacity={0.65}
                strokeWidth={1}
              />
              <XAxis
                dataKey="ts"
                type="number"
                scale="time"
                domain={xDomain}
                ticks={activeMarker.series.map((p) => p.ts)}
                tickFormatter={(v) => {
                  const found = activeMarker.series.find((p) => p.ts === v);
                  return found ? found.label : '';
                }}
                tickLine={false}
                interval={0}
                axisLine={{ stroke: 'var(--border)' }}
                tick={{ fontSize: 12 }}
              />
              <YAxis
                domain={yDomain}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 12 }}
                width={44}
              />
              <Tooltip
                cursor={{ stroke: 'var(--border)', strokeWidth: 1 }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const pt = payload[0].payload as { label: string; value: number };
                  return (
                    <div className="rounded-xl border border-border bg-popover px-3 py-2 text-xs shadow-md">
                      <p className="m-0 font-bold text-foreground">{pt.label}</p>
                      <p className="mt-0.5 mb-0 tabular-nums text-muted-foreground">
                        {activeMarker.shortName}:{' '}
                        <strong className="text-foreground">
                          {String(pt.value).replace('.', ',')} {activeMarker.unit}
                        </strong>
                      </p>
                      <p className="mt-0.5 mb-0 text-xs text-muted-foreground">
                        Ref.: {activeMarker.refText}
                      </p>
                    </div>
                  );
                }}
              />
              {axisPlan.show && <TodayMarker x={nowMs} />}
              <Line
                type="monotone"
                dataKey="value"
                stroke="var(--color-value)"
                strokeWidth={2.5}
                dot={{ r: 5, fill: 'var(--color-value)', stroke: 'var(--card)', strokeWidth: 2 }}
                activeDot={{ r: 6.5, fill: 'var(--color-value)', stroke: 'var(--card)', strokeWidth: 2 }}
                isAnimationActive={false}
              />
            </LineChart>
          </ChartContainer>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>Faixa verde = referência do laboratório ({activeMarker.refText})</span>
            <span>Dados fictícios para demonstração</span>
          </div>
        </Tabs.Panel>
      </Tabs.Root>

      {/* Rodapé da demo ligando ao fluxo real sem cadastro */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/30 px-4 py-2.5">
        <span className="text-xs text-muted-foreground">
          Valores no app vêm direto do seu laudo.
        </span>
        <button
          type="button"
          onClick={onTryOwnExam}
          className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-transparent px-2 text-xs font-bold text-primary transition-colors hover:underline"
        >
          <Upload className="size-3.5" aria-hidden="true" />
          <span>Testar com um PDF ou texto seu</span>
        </button>
      </div>
    </div>
  );
};
