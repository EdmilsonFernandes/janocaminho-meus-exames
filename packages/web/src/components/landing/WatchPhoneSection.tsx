import { useMemo } from 'react';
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
import { Footprints, HeartPulse, Flame, Route, Smartphone, ArrowDownRight, ArrowUp, Check } from 'lucide-react';
import { DrExame } from '../DrExame';
import { Badge } from '@/components/reui/badge';
import { ChartContainer, type ChartConfig } from '@/components/ui/chart';
import { TodayMarker } from '@/components/charts/TodayMarker';
import { planTodayAxis } from '@/components/charts/recency';
import { DEMO_EXAM_META, DEMO_WEARABLE_METRICS, getDemoMarker } from './demoExamData';

const METRIC_ICONS = {
  steps: Footprints,
  hr: HeartPulse,
  kcal: Flame,
  distance: Route,
} as const;

const trendChartConfig: ChartConfig = {
  value: {
    label: 'Triglicerídeos',
    theme: { light: '#115e59', dark: '#5fc9c3' },
  },
};

export const WatchPhoneSection = () => {
  const base = import.meta.env.BASE_URL;
  const trigMarker = useMemo(() => getDemoMarker('triglicerideos'), []);
  const nowMs = useMemo(() => Date.now(), []);

  const axisPlan = useMemo(() => {
    const first = trigMarker.series[0].ts;
    const last = trigMarker.series[trigMarker.series.length - 1].ts;
    return planTodayAxis(first, last, nowMs);
  }, [trigMarker, nowMs]);

  const xDomain = useMemo<[number, number]>(() => {
    const first = trigMarker.series[0].ts;
    const last = trigMarker.series[trigMarker.series.length - 1].ts;
    return [first, axisPlan.show && axisPlan.domainEnd ? axisPlan.domainEnd : last];
  }, [trigMarker, axisPlan]);

  return (
    <section
      id="relogio"
      className="scroll-mt-20 border-y border-border/80 bg-card/55 py-12 sm:py-18"
      aria-labelledby="watch-heading"
    >
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-10">
          {/* Coluna esquerda: Palco visual Smartwatch 3D realista + Celular Dr. Exame LADO A LADO em todos os tamanhos */}
          <div className="min-w-0 lg:col-span-7">
            <div className="dx-glass-surface relative overflow-hidden rounded-2xl p-4 sm:p-7">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-20 right-0 size-72 rounded-full bg-primary/14 blur-3xl"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-24 -left-12 size-64 rounded-full bg-copper-500/12 blur-3xl"
              />

              {/* Palco de estúdio: Relógio e Celular SEMPRE lado a lado (cabe limpo em 360px e 390px!) */}
              <div className="relative mx-auto flex flex-row items-center justify-center gap-2.5 py-2 sm:gap-7">
                {/* Smartwatch 3D realista */}
                <div className="relative w-[118px] shrink-0 sm:w-[178px]">
                  <img
                    src={`${base}landing/smartwatch-studio.webp`}
                    alt="Smartwatch compatível com Google Health Connect no Android"
                    loading="lazy"
                    decoding="async"
                    width={540}
                    height={960}
                    className="block h-auto w-full select-none drop-shadow-[0_18px_28px_rgba(15,23,42,0.28)]"
                  />
                  {/* Anel de progresso e indicadores renderizados em React sobre o mostrador escuro */}
                  <div
                    className="pointer-events-none absolute inset-x-0 top-[50%] flex -translate-y-1/2 items-center justify-center"
                    aria-hidden="true"
                  >
                    <div className="relative flex size-[86px] flex-col items-center justify-center text-center sm:size-[130px]">
                      <svg
                        viewBox="0 0 120 120"
                        className="absolute inset-0 size-full -rotate-90"
                        focusable="false"
                      >
                        <circle
                          cx="60"
                          cy="60"
                          r="52"
                          fill="none"
                          stroke="rgba(95, 201, 195, 0.16)"
                          strokeWidth="6"
                        />
                        <circle
                          cx="60"
                          cy="60"
                          r="52"
                          fill="none"
                          stroke="#5fc9c3"
                          strokeWidth="6"
                          strokeLinecap="round"
                          strokeDasharray="326.73"
                          strokeDashoffset="52.28"
                        />
                      </svg>
                      <span className="font-heading text-sm font-extrabold leading-none tabular-nums text-white sm:text-xl">
                        8.420
                      </span>
                      <span className="mt-0.5 text-[11px] font-semibold text-[#5fc9c3] sm:text-xs">
                        passos
                      </span>
                      <span className="mt-1 hidden items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-xs font-bold tabular-nums text-white/95 sm:inline-flex">
                        <HeartPulse className="size-3 text-[#5fc9c3]" />
                        62 bpm
                      </span>
                    </div>
                  </div>
                </div>

                {/* Smartphone mostrando a interface viva do Dr. Exame */}
                <div
                  className="relative w-[190px] shrink-0 rounded-[24px] border-[4px] border-[#1c2426] bg-[#101819] p-1 shadow-[0_24px_48px_-16px_rgba(15,23,42,0.34)] dark:border-[#2e3d3f] dark:ring-1 dark:ring-white/15 sm:w-[276px] sm:rounded-[28px] sm:border-[5px]"
                  aria-label="Celular exibindo a tela Sinais e exames do aplicativo Dr. Exame (exemplo ilustrativo)"
                >
                  <div
                    aria-hidden="true"
                    className="mx-auto mt-1 mb-1 size-1.5 rounded-full bg-[#2a3436] sm:mt-1.5 sm:size-2"
                  />
                  <div className="overflow-hidden rounded-[18px] bg-card text-foreground sm:rounded-[20px]">
                    {/* AppBar fiel ao app */}
                    <div className="flex items-center justify-between border-b border-border px-2.5 py-2 sm:px-3 sm:py-2.5">
                      <div className="flex items-center gap-1.5 sm:gap-2">
                        <DrExame size={20} sx={{ borderRadius: '6px' }} />
                        <span className="font-heading text-xs font-extrabold text-foreground">
                          Dr. Exame
                        </span>
                      </div>
                      <span className="rounded-full bg-primary/12 px-2 py-0.5 text-xs font-bold text-primary">
                        Sinais
                      </span>
                    </div>

                    <div className="space-y-2 p-2.5 sm:space-y-2.5 sm:p-3">
                      {/* Grade de atividade do celular aparece a partir de sm — no celular estreito as 4 métricas ficam nos cards logo abaixo */}
                      <div className="hidden rounded-xl border border-border bg-background p-2.5 sm:block">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-foreground">Atividade hoje</span>
                          <span className="text-xs font-semibold text-primary">Health Connect</span>
                        </div>
                        <div className="mt-2 grid grid-cols-2 gap-2">
                          <div className="rounded-lg bg-card p-2">
                            <p className="m-0 text-xs text-muted-foreground">Passos</p>
                            <p className="m-0 font-heading text-sm font-extrabold tabular-nums text-foreground">
                              8.420
                            </p>
                          </div>
                          <div className="rounded-lg bg-card p-2">
                            <p className="m-0 text-xs text-muted-foreground">FC repouso</p>
                            <p className="m-0 font-heading text-sm font-extrabold tabular-nums text-foreground">
                              62 bpm
                            </p>
                          </div>
                          <div className="rounded-lg bg-card p-2">
                            <p className="m-0 text-xs text-muted-foreground">Ativas</p>
                            <p className="m-0 font-heading text-sm font-extrabold tabular-nums text-foreground">
                              485 kcal
                            </p>
                          </div>
                          <div className="rounded-lg bg-card p-2">
                            <p className="m-0 text-xs text-muted-foreground">Distância</p>
                            <p className="m-0 font-heading text-sm font-extrabold tabular-nums text-foreground">
                              6,1 km
                            </p>
                          </div>
                        </div>
                      </div>

                      <div className="rounded-xl border border-border bg-background p-2 sm:p-2.5">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-xs font-bold text-foreground">Último exame</span>
                          <span className="hidden text-xs tabular-nums text-muted-foreground sm:inline">
                            {DEMO_EXAM_META.collectionDateLabel}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center justify-between gap-1 text-xs">
                          <span className="text-muted-foreground">Glicemia</span>
                          <span className="inline-flex items-center gap-0.5 font-bold tabular-nums text-success-foreground dark:text-success">
                            <Check className="size-3 shrink-0" aria-hidden="true" />
                            92
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-1 text-xs">
                          <span className="text-muted-foreground">Triglic.</span>
                          <span className="inline-flex items-center gap-0.5 font-bold tabular-nums text-warning-foreground dark:text-warning">
                            <ArrowUp className="size-3 shrink-0" aria-hidden="true" />
                            186
                          </span>
                        </div>
                        <p className="mt-1 mb-0 text-right text-xs font-semibold text-warning-foreground dark:text-warning">
                          Acima da ref. (&lt; 150)
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* 4 métricas confirmadas do Health Connect em componentes reais da página — sempre 100% legíveis */}
              <div className="mt-5 grid grid-cols-2 gap-2.5 sm:mt-6 sm:grid-cols-4">
                {DEMO_WEARABLE_METRICS.map((item) => {
                  const Icon = METRIC_ICONS[item.id];
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-border/80 bg-card/85 p-3"
                    >
                      <div className="flex items-center gap-1.5 text-xs font-semibold leading-tight text-muted-foreground">
                        <Icon className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                        <span>{item.label}</span>
                      </div>
                      <p className="mt-1 mb-0 font-heading text-lg font-extrabold tabular-nums text-foreground">
                        {item.value}{' '}
                        <span className="text-xs font-semibold text-muted-foreground">{item.unit}</span>
                      </p>
                      <p className="mt-0.5 mb-0 text-xs text-muted-foreground">{item.note}</p>
                    </div>
                  );
                })}
              </div>

              {/* Selo explícito de plataforma compatível e integração real */}
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border/80 pt-4">
                <div className="flex items-center gap-2.5">
                  <img
                    src={`${base}hc-icon.png`}
                    alt="Logotipo Google Health Connect"
                    loading="lazy"
                    decoding="async"
                    width={28}
                    height={28}
                    className="size-7 shrink-0 rounded-lg"
                  />
                  <div>
                    <p className="m-0 text-xs font-bold text-foreground">
                      Integração via Google Health Connect (Android 8+)
                    </p>
                    <p className="m-0 text-xs text-muted-foreground">
                      Recebe dados de apps de saúde compatíveis com o Health Connect no Android, como o Samsung Health (Galaxy Watch).
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Coluna direita: Explicação + Tendência de exame no mesmo ambiente */}
          <div className="min-w-0 space-y-5 lg:col-span-5">
            <div>
              <h2
                id="watch-heading"
                className="m-0 font-heading text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl"
              >
                Dados do relógio e histórico de exames no mesmo ambiente
              </h2>
              <p className="mt-2.5 mb-0 text-sm leading-relaxed text-muted-foreground sm:text-base">
                No app Android, o Dr. Exame lê sob sua permissão os registros de <strong>passos</strong>,{' '}
                <strong>frequência cardíaca</strong>, <strong>calorias ativas</strong>,{' '}
                <strong>distância</strong>, <strong>exercício</strong> e <strong>composição corporal</strong> do Google Health Connect — e reúne tudo ao lado dos seus exames de sangue.
              </p>
            </div>

            {/* Card de tendência do exame ao lado dos sinais sincronizados */}
            <div className="dx-glass-surface rounded-2xl p-4 sm:p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h3 className="m-0 font-heading text-base font-bold text-foreground">
                    Tendência de Triglicerídeos
                  </h3>
                  <p className="mt-0.5 mb-0 text-xs text-muted-foreground">
                    Consulte junto com sua rotina de passos e frequência cardíaca · exemplo fictício
                  </p>
                </div>
                <Badge variant="success-light" radius="full" size="default" className="font-bold">
                  <ArrowDownRight className="size-3.5" aria-hidden="true" />
                  228 → 186 mg/dL
                </Badge>
              </div>

              <div className="mt-3">
                <ChartContainer
                  config={trendChartConfig}
                  className="aspect-auto h-[185px] w-full"
                  aria-label="Gráfico ilustrativo de tendência de Triglicerídeos junto à rotina sincronizada"
                >
                  <LineChart data={trigMarker.series} margin={{ top: 20, right: 16, left: 0, bottom: 4 }}>
                    <CartesianGrid vertical={false} stroke="var(--border)" strokeWidth={1} />
                    <ReferenceArea
                      y1={110}
                      y2={150}
                      fill="var(--success)"
                      fillOpacity={0.11}
                    />
                    <ReferenceLine
                      y={150}
                      stroke="var(--success)"
                      strokeOpacity={0.65}
                      strokeWidth={1}
                    />
                    <XAxis
                      dataKey="ts"
                      type="number"
                      scale="time"
                      domain={xDomain}
                      ticks={trigMarker.series.map((p) => p.ts)}
                      tickFormatter={(v) => {
                        const found = trigMarker.series.find((p) => p.ts === v);
                        return found ? found.label : '';
                      }}
                      tickLine={false}
                      interval={0}
                      axisLine={{ stroke: 'var(--border)' }}
                      tick={{ fontSize: 12 }}
                    />
                    <YAxis
                      domain={[110, 240]}
                      ticks={[110, 150, 195, 240]}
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
                              Triglicerídeos: <strong className="text-foreground">{pt.value} mg/dL</strong>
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
                      strokeWidth={2.25}
                      dot={{ r: 4.5, fill: 'var(--color-value)', stroke: 'var(--background)', strokeWidth: 2 }}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ChartContainer>
              </div>

              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>Último exame (exemplo): {DEMO_EXAM_META.collectionDateLabel}</span>
                <span>Ref. desejável: &lt; 150 mg/dL</span>
              </div>
            </div>

            <div className="flex items-start gap-2.5 rounded-xl border border-border bg-background/70 p-3.5 text-xs leading-relaxed text-muted-foreground">
              <Smartphone className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
              <span>
                Disponível exclusivamente no aplicativo <strong>Android</strong> (API 26+). Leitura somente mediante sua autorização — você pode desconectar no Health Connect quando quiser.
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
