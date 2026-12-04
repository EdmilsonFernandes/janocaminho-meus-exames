import { useMemo, useRef, useState } from 'react';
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
import { ArrowUp, Check, AlertTriangle, Calendar, Sparkles, ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { Badge } from '@/components/reui/badge';
import { ChartContainer, type ChartConfig } from '@/components/ui/chart';
import { TodayMarker } from '@/components/charts/TodayMarker';
import { planTodayAxis } from '@/components/charts/recency';
import {
  DEMO_EXAM_META,
  DEMO_MARKERS,
  DEMO_SUMMARY,
  getDemoMarker,
  type DemoMarkerKey,
} from './demoExamData';

const PANEL_CHART_KEYS: DemoMarkerKey[] = DEMO_MARKERS.map((m) => m.key);

const chartConfig: ChartConfig = {
  value: {
    label: 'Resultado',
    theme: { light: '#115e59', dark: '#5fc9c3' },
  },
};

export const ClinicalPanelSection = () => {
  const [activeKey, setActiveKey] = useState<DemoMarkerKey>('ldl');
  const [mobileView, setMobileView] = useState<'evolucao' | 'tabela' | 'resumo'>('evolucao');
  const chartCardRef = useRef<HTMLDivElement>(null);
  const activeMarker = useMemo(() => getDemoMarker(activeKey), [activeKey]);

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

  return (
    <section
      id="painel"
      className="scroll-mt-20 bg-transparent py-12 sm:py-18"
      aria-labelledby="panel-heading"
    >
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div className="max-w-2xl">
            <h2
              id="panel-heading"
              className="m-0 font-heading text-2xl font-extrabold tracking-tight text-foreground sm:text-4xl"
            >
              Reúna exames antigos e acompanhe cada indicador ao longo do tempo
            </h2>
            <p className="mt-2.5 mb-0 text-sm leading-relaxed text-muted-foreground sm:text-base">
              Um exame isolado mostra apenas uma foto. No Dr. Exame, laudos de meses e anos anteriores ficam lado a lado no gráfico e na tabela.
            </p>
          </div>
          <Badge variant="info-light" radius="full" size="lg" className="self-start font-semibold sm:self-end">
            Exemplo ilustrativo · {DEMO_EXAM_META.collectionDateLabel}
          </Badge>
        </div>

        {/* Barra segmentada de vidro só no mobile (< lg) — corta 2 telas de rolagem empilhada */}
        <div
          role="tablist"
          aria-label="Visualizações do painel de exames no celular"
          className="dx-glass-pill mt-5 grid grid-cols-3 gap-1 rounded-2xl p-1 lg:hidden"
        >
          {(
            [
              ['evolucao', 'Evolução'],
              ['tabela', `Resultados (${DEMO_MARKERS.length})`],
              ['resumo', 'Resumo'],
            ] as const
          ).map(([id, label]) => {
            const active = mobileView === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setMobileView(id)}
                className={[
                  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border-0 px-2 text-xs font-bold transition-colors',
                  active
                    ? 'bg-[#115e59] text-white'
                    : 'bg-transparent text-muted-foreground hover:text-foreground',
                ].join(' ')}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* Grade responsiva: no desktop mostra os 3 juntos; no mobile alterna pela barra acima */}
        <div className="mt-5 grid grid-cols-1 gap-5 lg:mt-8 lg:grid-cols-12">
          {/* Card 1: Gráfico de evolução */}
          <div
            ref={chartCardRef}
            className={[
              'dx-glass-surface min-w-0 scroll-mt-24 flex-col rounded-2xl p-4 sm:p-5 lg:col-span-7 lg:flex',
              mobileView === 'evolucao' ? 'flex' : 'hidden',
            ].join(' ')}
          >
            <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <div
                className="dx-snap-row -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0"
                role="group"
                aria-label="Selecionar biomarcador no gráfico"
              >
                {PANEL_CHART_KEYS.map((key) => {
                  const m = getDemoMarker(key);
                  const isActive = key === activeKey;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setActiveKey(key)}
                      className={[
                        'inline-flex min-h-11 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-xl border px-3 text-xs font-bold transition-colors sm:text-sm',
                        isActive
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-card/80 text-foreground hover:bg-muted',
                      ].join(' ')}
                    >
                      {m.shortName}
                    </button>
                  );
                })}
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                <Calendar className="size-3.5 text-primary" aria-hidden="true" />
                Último resultado: {DEMO_EXAM_META.collectionDateLabel}
              </span>
            </div>

            {/* Take-away textual obrigatório (IEC 62366 / Health Human Factors) */}
            <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-3">
              <div>
                <h3 className="m-0 font-heading text-lg font-bold text-foreground">
                  {activeMarker.name}
                </h3>
                <p className="mt-1 mb-0 text-sm text-muted-foreground">{activeMarker.takeaway}</p>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-heading text-2xl font-extrabold text-foreground">
                  {activeMarker.valueDisplay}{' '}
                  <span className="text-sm font-semibold text-muted-foreground">{activeMarker.unit}</span>
                </span>
                <Badge
                  variant={activeMarker.status === 'above' ? 'warning-light' : 'success-light'}
                  radius="full"
                  size="lg"
                  className="font-bold"
                >
                  {activeMarker.status === 'above' ? (
                    <ArrowUp className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Check className="size-3.5" aria-hidden="true" />
                  )}
                  {activeMarker.statusLabel}
                </Badge>
              </div>
            </div>

            <div className="mt-4 min-w-0 flex-1">
              <ChartContainer
                config={chartConfig}
                className="aspect-auto h-[230px] w-full sm:h-[250px]"
                aria-label={`Evolução de ${activeMarker.name} de jan/25 a out/26 (dados fictícios)`}
              >
                <LineChart data={activeMarker.series} margin={{ top: 22, right: 20, left: 0, bottom: 6 }}>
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
                    width={46}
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
                            {activeMarker.name}:{' '}
                            <strong className="text-foreground">
                              {String(pt.value).replace('.', ',')} {activeMarker.unit}
                            </strong>
                          </p>
                          <p className="mt-0.5 mb-0 text-xs text-muted-foreground">
                            Referência: {activeMarker.refText}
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
                    activeDot={{ r: 7, fill: 'var(--color-value)', stroke: 'var(--card)', strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ChartContainer>
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>Faixa verde: referência do laboratório ({activeMarker.refText})</span>
              <span>Toque em qualquer indicador da tabela para ver a curva</span>
            </div>
          </div>

          {/* Card 2: Resumo e alertas do mesmo exame */}
          <div
            className={[
              'dx-glass-surface min-w-0 flex-col justify-between gap-4 rounded-2xl p-4 sm:p-5 lg:col-span-5 lg:flex',
              mobileView === 'resumo' ? 'flex' : 'hidden',
            ].join(' ')}
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex size-8 items-center justify-center rounded-xl bg-[#115e59] text-white">
                    <Sparkles className="size-4 text-white" aria-hidden="true" />
                  </span>
                  <h3 className="m-0 font-heading text-lg font-bold text-foreground">
                    Resumo e pontos de atenção
                  </h3>
                </div>
              </div>

              {/* Estado tingido SOMENTE por ser bloco semântico de atenção */}
              <div className="rounded-xl border border-warning/25 bg-warning/10 p-4">
                <div className="flex items-center gap-2 text-warning-foreground dark:text-warning">
                  <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                  <span className="text-sm font-bold">2 marcadores acima da faixa de referência</span>
                </div>
                <p className="mt-2 mb-0 text-sm leading-relaxed text-foreground/90">
                  <strong>Colesterol LDL (148 mg/dL)</strong> e <strong>Triglicerídeos (186 mg/dL)</strong> ficaram acima do valor de referência do laboratório em {DEMO_EXAM_META.collectionDateLabel}, mas ambos recuaram em comparação a {DEMO_EXAM_META.previousDateLabel}.
                </p>
              </div>

              {/* Comparativo objetivo com o exame anterior */}
              <div className="divide-y divide-border rounded-xl border border-border bg-background/60">
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                  <span className="min-w-0 text-muted-foreground">Colesterol LDL</span>
                  <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-bold tabular-nums text-foreground">
                    <ArrowDownRight className="size-4 shrink-0 text-success" aria-hidden="true" />
                    158 → 148 mg/dL
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                  <span className="min-w-0 text-muted-foreground">Triglicerídeos</span>
                  <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-bold tabular-nums text-foreground">
                    <ArrowDownRight className="size-4 shrink-0 text-success" aria-hidden="true" />
                    210 → 186 mg/dL
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                  <span className="min-w-0 text-muted-foreground">Vitamina D (25-OH)</span>
                  <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-bold tabular-nums text-foreground">
                    <ArrowUpRight className="size-4 shrink-0 text-success" aria-hidden="true" />
                    27 → 38 ng/mL
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-background/60 p-3.5">
                <p className="m-0 text-xs font-bold text-foreground">Para levar à consulta</p>
                <p className="mt-1.5 mb-0 text-sm leading-relaxed text-muted-foreground">
                  {DEMO_SUMMARY.questionsForDoctor[0]}
                </p>
              </div>
            </div>

            <p className="m-0 border-t border-border pt-3 text-xs text-muted-foreground">
              {DEMO_SUMMARY.disclaimer}
            </p>
          </div>

          {/* Card 3: Tabela compacta de resultados (coerente com o gráfico acima) */}
          <div
            className={[
              'dx-glass-surface min-w-0 rounded-2xl lg:col-span-12 lg:block',
              mobileView === 'tabela' ? 'block' : 'hidden',
            ].join(' ')}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3.5">
              <div>
                <h3 className="m-0 font-heading text-base font-bold text-foreground">
                  Resultados do último exame ({DEMO_EXAM_META.collectionDateLabel})
                </h3>
                <p className="mt-0.5 mb-0 text-xs text-muted-foreground">
                  Selecione uma linha para atualizar o gráfico de evolução acima.
                </p>
              </div>
              <span className="text-xs font-semibold text-muted-foreground">
                6 indicadores · exemplo fictício
              </span>
            </div>

            {/* Desktop / Tablet: tabela semântica */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/35 text-xs font-semibold text-muted-foreground">
                    <th scope="col" className="px-5 py-3">Indicador</th>
                    <th scope="col" className="px-4 py-3">Resultado</th>
                    <th scope="col" className="px-4 py-3">Unidade</th>
                    <th scope="col" className="px-4 py-3">Faixa de referência</th>
                    <th scope="col" className="px-4 py-3">Comparado a fev/26</th>
                    <th scope="col" className="px-5 py-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {DEMO_MARKERS.map((m) => {
                    const isSelected = m.key === activeKey;
                    const isAbove = m.status === 'above';
                    return (
                      <tr
                        key={m.key}
                        onClick={() => setActiveKey(m.key)}
                        className={[
                          'cursor-pointer transition-colors',
                          isSelected ? 'bg-primary/8' : 'hover:bg-muted/40',
                        ].join(' ')}
                      >
                        <td className="px-5 py-1 font-bold text-foreground">
                          <button
                            type="button"
                            onClick={() => setActiveKey(m.key)}
                            aria-pressed={isSelected}
                            className="inline-flex min-h-11 w-full cursor-pointer items-center border-0 bg-transparent p-0 text-left font-bold text-foreground hover:text-primary"
                          >
                            {m.name}
                          </button>
                        </td>
                        <td className="px-4 py-3.5 font-heading font-extrabold tabular-nums text-foreground">
                          {m.valueDisplay}
                        </td>
                        <td className="px-4 py-3.5 text-muted-foreground">{m.unit}</td>
                        <td className="px-4 py-3.5 tabular-nums text-muted-foreground">{m.refText}</td>
                        <td className="px-4 py-3.5 tabular-nums text-muted-foreground">{m.deltaText}</td>
                        <td className="px-5 py-3.5 text-right">
                          <Badge
                            variant={isAbove ? 'warning-light' : 'success-light'}
                            radius="full"
                            size="lg"
                            className="font-bold"
                          >
                            {isAbove ? (
                              <ArrowUp className="size-3.5" aria-hidden="true" />
                            ) : (
                              <Check className="size-3.5" aria-hidden="true" />
                            )}
                            {m.statusLabel}
                          </Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile (360–767px): lista legível sem scroll horizontal forçado */}
            <div className="divide-y divide-border md:hidden">
              {DEMO_MARKERS.map((m) => {
                const isSelected = m.key === activeKey;
                const isAbove = m.status === 'above';
                return (
                  <button
                    key={m.key}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setActiveKey(m.key);
                      setMobileView('evolucao');
                      chartCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    }}
                    className={[
                      'flex w-full cursor-pointer flex-col gap-1.5 border-0 px-4 py-3.5 text-left transition-colors',
                      isSelected ? 'bg-primary/8' : 'bg-transparent hover:bg-muted/40',
                    ].join(' ')}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-foreground">{m.name}</span>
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
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                      <span className="font-heading text-base font-extrabold tabular-nums text-foreground">
                        {m.valueDisplay}{' '}
                        <span className="text-xs font-semibold text-muted-foreground">{m.unit}</span>
                      </span>
                      <span className="tabular-nums text-muted-foreground">Ref. {m.refText}</span>
                    </div>
                    <span className="text-xs text-muted-foreground">{m.deltaText}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
