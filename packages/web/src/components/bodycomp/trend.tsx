/**
 * Evolução da composição corporal — adaptação do bloco ReUI chart-6 ("Metric Switcher"):
 * quatro blocos que trocam um único gráfico de área. Diferenças de propósito:
 *  - cada ponto é uma AVALIAÇÃO (datas irregulares), não um dia de uma série contínua;
 *  - não existe "período anterior": a comparação é com a avaliação anterior;
 *  - o eixo Y não parte do zero (peso de 0 a 90 achataria a variação que interessa);
 *  - a variação não ganha cor de bom/ruim — subir ou descer depende do objetivo de cada um.
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { cn } from 'cn';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { Area, CartesianGrid, ComposedChart, ReferenceArea, ReferenceDot, ReferenceLine, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import { Badge } from '@/components/reui/badge';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { LastDataLabel } from '@/components/charts/LastDataLabel';
import { TodayMarker } from '@/components/charts/TodayMarker';
import { describeRecency, planTodayAxis } from '@/components/charts/recency';
import { hapticNav } from '@/utils/haptic';
import {
  METRICS, deltaOf, deviceLabel, formatDate, formatDayMonth, formatDelta, formatMetric, formatShortDate, formatWithUnit, isStale,
  type BodyReading, type MetricKey, type RangeInfo,
} from './model';

/** Apara o rótulo nas maiúsculas, para alinhar com o que estiver ao lado (linha de altura fixa). */
const CAP_BOX = '[text-box:trim-both_cap_alphabetic]';
const CAP_TRUNCATE = `${CAP_BOX} overflow-x-clip text-ellipsis whitespace-nowrap`;

/** Divisores da grade 2×2 (sm+) que vira uma linha de 4 em @xl. No celular os blocos são um
 *  carrossel de cartões com borda própria (ver TrendTiles). */
const DIVIDERS = ['', 'sm:border-s', 'sm:border-t @xl:border-s @xl:border-t-0', 'sm:border-s sm:border-t @xl:border-t-0'];
// (sm: nos divisores: abaixo de sm cada cartão do carrossel já tem a borda inteira.)

function DeltaBadge({ metric, delta }: { metric: MetricKey; delta: number | null }) {
  if (delta == null) return <span className="text-xs text-muted-foreground">Primeira avaliação</span>;
  const Icon = delta > 0 ? ArrowUpRight : delta < 0 ? ArrowDownRight : Minus;
  return (
    <Badge variant="outline">
      <Icon aria-hidden="true" />
      <span className={cn(CAP_BOX, 'tabular-nums')}>{delta === 0 ? 'Sem mudança' : formatDelta(metric, delta)}</span>
    </Badge>
  );
}

/** Um bloco por medida, de borda a borda no painel; tocar em um troca o gráfico. */
export function TrendTiles({
  keys,
  active,
  latest,
  previous,
  onSelect,
}: {
  keys: MetricKey[];
  active: MetricKey;
  latest: BodyReading;
  previous: BodyReading | undefined;
  onSelect: (key: MetricKey) => void;
}) {
  const index = Math.max(0, keys.indexOf(active));
  const slot = {
    '--bc-x2': `${(index % 2) * 100}%`,
    '--bc-y2': `${Math.floor(index / 2) * 100}%`,
    '--bc-x4': `${index * 100}%`,
  } as CSSProperties;
  return (
    // Celular: carrossel horizontal com encaixe (economiza a altura da grade 2×2 e traz o gráfico
    // para a primeira dobra). sm+: a grade de sempre, com o indicador deslizante.
    <div
      role="group"
      aria-label="Medida do gráfico"
      className={cn(
        'relative -mx-(--frame-panel-px) -my-(--frame-panel-py) grid auto-rows-fr grid-cols-2 @xl:grid-cols-4',
        'max-sm:flex max-sm:snap-x max-sm:snap-mandatory max-sm:scroll-px-(--frame-panel-px) max-sm:gap-3 max-sm:overflow-x-auto max-sm:px-(--frame-panel-px) max-sm:py-(--frame-panel-py) max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden',
      )}
    >
      {keys.map((key, position) => {
        const spec = METRICS[key];
        const value = latest[key];
        const pressed = key === active;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={pressed}
            onClick={(event) => {
              onSelect(key);
              // No carrossel, o cartão escolhido vem para a vista inteiro (sem mexer na rolagem vertical).
              event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
            }}
            className={cn(
              'flex min-w-0 cursor-pointer flex-col items-start gap-2.5 border-0 border-border bg-transparent px-(--frame-panel-px) py-(--frame-panel-py) text-start font-[inherit] text-foreground outline-none transition-colors hover:bg-muted/40 focus-visible:z-10 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset',
              // Só no celular: cartão do carrossel; o escolhido ganha a borda teal (2px = borda + anel).
              'max-sm:min-w-[145px] max-sm:shrink-0 max-sm:snap-start max-sm:rounded-xl max-sm:border max-sm:p-3.5',
              pressed && 'max-sm:border-primary max-sm:bg-primary/5 max-sm:ring-1 max-sm:ring-primary',
              DIVIDERS[position],
            )}
          >
            <span className="flex h-5 w-full min-w-0 items-center">
              <span className={cn(CAP_TRUNCATE, 'min-w-0 text-sm transition-colors', pressed ? 'text-foreground' : 'text-muted-foreground')}>
                {spec.short}
              </span>
            </span>
            <span className="flex items-baseline gap-1">
              <span className="text-2xl leading-none font-semibold tracking-tight tabular-nums">
                {value == null ? '—' : formatMetric(key, value)}
              </span>
              {value == null ? null : <span className="text-sm text-muted-foreground">{spec.unit}</span>}
            </span>
            <span className="flex h-5 min-w-0 items-center gap-1.5">
              <DeltaBadge metric={key} delta={deltaOf(key, latest, previous)} />
            </span>
          </button>
        );
      })}
      {/* O indicador desliza entre os blocos em vez de pular; com movimento reduzido, pula. */}
      <span
        aria-hidden="true"
        style={slot}
        className="pointer-events-none absolute start-0 top-0 h-1/2 w-1/2 max-sm:hidden translate-x-(--bc-x2) translate-y-(--bc-y2) transition-[translate] duration-300 ease-[cubic-bezier(0.77,0,0.175,1)] motion-reduce:transition-none @xl:h-full @xl:w-1/4 @xl:translate-x-(--bc-x4) @xl:translate-y-0"
      >
        <span className={cn('absolute inset-x-(--frame-panel-px) bottom-0 h-0.5 rounded-full transition-colors duration-300', METRICS[active].swatch)} />
      </span>
    </div>
  );
}

interface PlotRow {
  t: number;
  value: number;
  reading: BodyReading;
}

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';
const subscribeReduced = (notify: () => void) => {
  const query = window.matchMedia(REDUCED_QUERY);
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
};
const readReduced = () => window.matchMedia(REDUCED_QUERY).matches;

const MARGIN = { top: 16, right: 12, bottom: 0, left: 0 };
/** Largura do eixo Y e folga do eixo X — usadas no desenho E na conta de qual avaliação o dedo tocou. */
const Y_AXIS_WIDTH = 40;
const X_PADDING = 16;
/** Distância mínima entre dois pontos para o dedo acertar um só (abaixo disso: eixo por avaliação). */
const MIN_GAP = 36;
const ACTIVE_DOT = { r: 4.5, fill: 'currentColor', stroke: 'var(--card)', strokeWidth: 2 };
const DOT = { r: 3, fill: 'currentColor', stroke: 'var(--card)', strokeWidth: 1.5 };
/** Acima disto (relógio medindo todo dia) um ponto por avaliação vira ruído: fica só a linha. */
const DOTS_UP_TO = 40;
/** Data no padrão da tela (fuso de São Paulo), para o rótulo de recência. */
const formatRecencyDate = (date: Date) => formatDate(date.toISOString());
const STALE_NOTE = 'pode não refletir seu corpo hoje';

/** Graduações redondas que cobrem [lo, hi] com folga, em no máximo cinco intervalos. */
function valueTicks(lo: number, hi: number) {
  const pad = Math.max((hi - lo) * 0.15, hi * 0.01, 0.5);
  const from = Math.max(0, lo - pad);
  const to = hi + pad;
  const raw = (to - from) / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((unit) => unit * power).find((size) => (to - from) / size <= 5) ?? 10 * power;
  const start = Math.floor(from / step) * step;
  const ticks: number[] = [];
  for (let tick = start; tick < to + step; tick += step) ticks.push(Math.round(tick * 1000) / 1000);
  return ticks;
}

export function TrendPlot({
  readings,
  metric,
  band,
  selectedId,
  onSelect,
}: {
  /** Mais antiga primeiro. */
  readings: BodyReading[];
  metric: MetricKey;
  /** Faixa de referência desenhada atrás da série (só quando existe uma para a medida). */
  band: RangeInfo | null;
  /** Avaliação em exibição na tela: ganha a marca no gráfico. */
  selectedId?: string | null;
  /** Tocar num ponto (ou arrastar o dedo) escolhe a avaliação — o gráfico é o controle da tela. */
  onSelect?: (id: string) => void;
}) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const reduced = useSyncExternalStore(subscribeReduced, readReduced, () => false);
  const spec = METRICS[metric];
  const rows = useMemo<PlotRow[]>(
    () =>
      readings.flatMap((reading) => {
        const value = reading[metric];
        return value == null ? [] : [{ t: new Date(reading.measuredAt).getTime(), value, reading }];
      }),
    [readings, metric],
  );
  const ticks = useMemo(() => {
    const values = rows.map((row) => row.value);
    if (band) values.push(band.low, band.high);
    return values.length ? valueTicks(Math.min(...values), Math.max(...values)) : [0, 1];
  }, [rows, band]);
  // No máximo 5 datas no eixo; a primeira e a última sempre aparecem.
  const xTicks = useMemo(() => {
    if (rows.length <= 5) return rows.map((row) => row.t);
    const every = Math.ceil((rows.length - 1) / 4);
    return rows.filter((_, i) => (rows.length - 1 - i) % every === 0).map((row) => row.t);
  }, [rows]);
  const config = useMemo(() => ({ value: { label: spec.label } }), [spec.label]);
  // "Hoje" fixado na montagem: o eixo não pode mudar de domínio a cada render.
  const [now] = useState(() => Date.now());
  // Dedo no gráfico: só vira "arrastar para escolher" depois de andar mais na horizontal do que
  // na vertical — rolar a página com o dedo em cima do gráfico não pode trocar a avaliação.
  const touch = useRef<{ x: number; y: number; scrub: boolean } | null>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  // Largura disponível (para decidir entre eixo de tempo e eixo por avaliação).
  const plottable = rows.length >= 2;
  const [boxWidth, setBoxWidth] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setBoxWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, [plottable]); // o contêiner só existe com gráfico (2+ pontos)
  // Gráfico mais largo que a tela (muitas avaliações): abre mostrando as mais recentes, à direita.
  useEffect(() => {
    const el = boxRef.current;
    if (el && el.scrollWidth > el.clientWidth) el.scrollLeft = el.scrollWidth;
  }, [rows.length, boxWidth, metric]);

  if (rows.length < 2) {
    return (
      <p className="m-0 flex h-40 items-center justify-center px-4 text-center text-sm text-muted-foreground">
        {rows.length === 0
          ? `Nenhuma avaliação registrou ${spec.label.toLowerCase()}.`
          : 'O gráfico aparece a partir da segunda avaliação com esta medida.'}
      </p>
    );
  }

  const first = rows[0];
  const last = rows[rows.length - 1];
  // Linha "hoje" (a mesma marca do Radar): o eixo é tempo de verdade, então o vazio entre a
  // última avaliação e hoje fica visível. Se o vazio esmagaria os dados, fica só o texto abaixo.
  const today = planTodayAxis(first.t, last.t, now);
  const lastStale = isStale(last.reading.measuredAt, now);
  // Se a avaliação mais nova não trouxe esta medida, o rótulo diz isso (não confundir com a "Última avaliação" da tela).
  const lastNoun = readings[readings.length - 1]?.id === last.reading.id ? 'Última avaliação' : 'Última avaliação com esta medida';
  const recency = describeRecency(last.reading.measuredAt, { now, noun: lastNoun, stale: lastStale, formatDate: formatRecencyDate, staleNote: STALE_NOTE });
  const selected = selectedId ? rows.find((row) => row.reading.id === selectedId) : undefined;
  // Escolha pela posição do dedo/clique, calculada aqui (não pelo estado interno do recharts,
  // que só existe depois de um "hover" e chega atrasado no toque): a avaliação mais próxima em X.
  const timeDomainEnd = today.show && today.domainEnd != null ? today.domainEnd : last.t;
  // EIXO POR AVALIAÇÃO (30/11/26): várias medições do relógio no mesmo mês ficavam empilhadas
  // num eixo de tempo (pontos impossíveis de tocar, encostados na linha "hoje"). Se no eixo de
  // tempo dois pontos ficariam a menos de MIN_GAP px, cada avaliação ganha uma posição igual.
  // Sem escala de tempo, a linha "hoje" sai — a data do último dado segue escrita abaixo.
  const usable = boxWidth - MARGIN.left - Y_AXIS_WIDTH - MARGIN.right - X_PADDING * 2;
  const minTimeGap = rows.slice(1).reduce((gap, row, i) => Math.min(gap, ((row.t - rows[i].t) / Math.max(1, timeDomainEnd - first.t)) * usable), Infinity);
  const ordinal = boxWidth > 0 && minTimeGap < MIN_GAP;
  // Muitas avaliações: o gráfico fica mais largo que a tela e rola na horizontal (abre no fim).
  const plotWidth = ordinal ? Math.max(boxWidth, MARGIN.left + Y_AXIS_WIDTH + MARGIN.right + X_PADDING * 2 + (rows.length - 1) * MIN_GAP) : 0;
  const scrolls = ordinal && plotWidth > boxWidth;
  const xOf = (row: PlotRow, index: number) => (ordinal ? index : row.t);
  const domainStart = ordinal ? 0 : first.t;
  const domainEnd = ordinal ? rows.length - 1 : timeDomainEnd;
  const pick = (clientX: number, viaTouch: boolean) => {
    const rect = plotRef.current?.getBoundingClientRect();
    if (!onSelect || !rect) return;
    const from = rect.left + MARGIN.left + Y_AXIS_WIDTH + X_PADDING;
    const to = rect.right - MARGIN.right - X_PADDING;
    if (to <= from) return;
    const at = domainStart + ((clientX - from) / (to - from)) * (domainEnd - domainStart);
    let best = 0;
    rows.forEach((row, index) => { if (Math.abs(xOf(row, index) - at) < Math.abs(xOf(rows[best], best) - at)) best = index; });
    const row = rows[best];
    if (row.reading.id === selectedId) return;
    if (viaTouch) hapticNav();
    onSelect(row.reading.id);
  };
  const selectedIndex = selected ? rows.indexOf(selected) : -1;
  const chartRows = ordinal ? rows.map((row, index) => ({ ...row, x: index })) : rows.map((row) => ({ ...row, x: row.t }));
  // Eixo por avaliação: no máximo um rótulo a cada ~72px; o último sempre aparece.
  const maxOrdinalTicks = scrolls ? Math.max(5, Math.floor(plotWidth / 72)) : 5;
  const ordinalEvery = rows.length <= maxOrdinalTicks ? 1 : Math.ceil((rows.length - 1) / (maxOrdinalTicks - 1));
  const xTicksShown = ordinal ? rows.map((_, i) => i).filter((i) => (rows.length - 1 - i) % ordinalEvery === 0) : xTicks;
  const showToday = today.show && !ordinal;
  const formatX = (value: number) => (ordinal ? formatDayMonth(rows[Math.round(value)]?.reading.measuredAt ?? '') : formatShortDate(value));
  const label = `${spec.label} em ${rows.length} avaliações, de ${formatDate(first.reading.measuredAt)} a ${formatDate(last.reading.measuredAt)}: de ${formatWithUnit(metric, first.value)} para ${formatWithUnit(metric, last.value)}.${recency ? ` ${recency.text}.` : ''}${showToday ? ' Uma linha vertical marca o dia de hoje.' : ''}${ordinal ? ' Pontos lado a lado, um por avaliação.' : ''} Use as setas para percorrer as avaliações.${onSelect ? ' Toque em um ponto para ver aquela avaliação.' : ''}`;

  return (
    <>
    <div ref={boxRef} className={cn('w-full min-w-0', scrolls && 'overflow-x-auto overscroll-x-contain [scrollbar-width:thin]')}>
    <div
      ref={plotRef}
      style={scrolls ? { width: plotWidth } : undefined}
      // Gráfico mais largo que a tela: o dedo rola na horizontal (sem "arrastar para escolher").
      className={onSelect ? cn('cursor-pointer select-none', !scrolls && 'touch-pan-y') : undefined}
      onClick={(event) => pick(event.clientX, false)}
      onTouchStart={(event) => {
        const point = event.touches[0];
        touch.current = point && !scrolls ? { x: point.clientX, y: point.clientY, scrub: false } : null;
      }}
      onTouchMove={(event) => {
        const point = event.touches[0];
        const start = touch.current;
        if (!point || !start) return;
        if (!start.scrub) {
          const dx = Math.abs(point.clientX - start.x);
          if (dx < 8 || dx < Math.abs(point.clientY - start.y)) return;
          start.scrub = true;
        }
        pick(point.clientX, true);
      }}
    >
    <ChartContainer
      config={config}
      role="group"
      aria-label={label}
      className="aspect-auto h-64 w-full min-w-0 has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50 [&_[class*=recharts-zIndex-layer]]:outline-hidden"
      initialDimension={{ width: 340, height: 256 }}
    >
      <ComposedChart accessibilityLayer data={chartRows} margin={MARGIN}>
        <defs>
          <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1" className={spec.ink}>
            <stop offset="0%" stopColor="currentColor" stopOpacity={0.22} />
            <stop offset="100%" stopColor="currentColor" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="x"
          type="number"
          scale={ordinal ? 'linear' : 'time'}
          domain={[domainStart, domainEnd]}
          ticks={xTicksShown}
          interval="preserveStartEnd"
          minTickGap={14}
          tickFormatter={formatX}
          tickLine={false}
          axisLine={false}
          tickMargin={10}
          padding={{ left: X_PADDING, right: X_PADDING }}
        />
        <YAxis
          ticks={ticks}
          domain={[ticks[0], ticks[ticks.length - 1]]}
          tickFormatter={(value: number) => value.toLocaleString('pt-BR')}
          tickLine={false}
          axisLine={false}
          tickMargin={6}
          width={Y_AXIS_WIDTH}
        />
        {band ? (
          <ReferenceArea
            y1={band.low}
            y2={band.high}
            fill="var(--success)"
            fillOpacity={0.08}
            stroke="var(--success)"
            strokeOpacity={0.35}
            strokeDasharray="3 3"
            ifOverflow="hidden"
          />
        ) : null}
        {showToday ? <TodayMarker x={now} /> : null}
        {selected ? <ReferenceLine x={xOf(selected, selectedIndex)}stroke="var(--foreground)" strokeOpacity={0.3} strokeDasharray="3 3" ifOverflow="discard" /> : null}
        <ChartTooltip isAnimationActive={false} content={<Readout metric={metric} />} />
        <Area
          dataKey="value"
          type="monotone"
          stroke="currentColor"
          strokeWidth={2}
          fill={`url(#${id}-fill)`}
          dot={rows.length > DOTS_UP_TO && !ordinal ? false : DOT}
          activeDot={ACTIVE_DOT}
          isAnimationActive={!reduced}
          animationDuration={400}
          animationEasing="ease-out"
          className={spec.ink}
        />
        {selected ? (
          <ReferenceDot
            x={xOf(selected, selectedIndex)}
            y={selected.value}
            ifOverflow="discard"
            shape={({ cx, cy }: { cx?: number; cy?: number }) =>
              typeof cx === 'number' && typeof cy === 'number' ? (
                <circle aria-hidden="true" cx={cx} cy={cy} r={6} fill="currentColor" stroke="var(--card)" strokeWidth={2.5} className={spec.ink} />
              ) : <g />
            }
          />
        ) : null}
      </ComposedChart>
    </ChartContainer>
    </div>
    </div>
    {/* De quando é o último ponto — sempre em texto, com ou sem a linha "hoje". */}
    <p className="m-0 text-xs text-muted-foreground">
      <LastDataLabel date={last.reading.measuredAt} now={now} noun={lastNoun} stale={lastStale} formatDate={formatRecencyDate} staleNote={STALE_NOTE} />
      {ordinal ? ' · Um ponto por avaliação, lado a lado (as distâncias não são proporcionais ao tempo).' : null}
    </p>
    </>
  );
}

function ReadoutRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex h-4 items-center justify-between gap-6">
      <span className={cn(CAP_BOX, 'text-muted-foreground')}>{label}</span>
      <span className={cn(CAP_BOX, 'font-medium tabular-nums')}>{value}</span>
    </div>
  );
}

/** A avaliação lida: a data, o valor com unidade e em que aparelho foi medida. */
function Readout({
  active,
  payload,
  metric,
}: Partial<Pick<TooltipContentProps, 'active' | 'payload'>> & { metric: MetricKey }) {
  const row: PlotRow | undefined = payload?.[0]?.payload;
  if (!active || !row || !payload) return null;
  return (
    <ChartTooltipContent
      active
      payload={payload}
      className="min-w-48 gap-2"
      labelFormatter={() => <span className={CAP_BOX}>{formatDate(row.reading.measuredAt)}</span>}
      formatter={() => (
        <div className="flex flex-1 flex-col gap-1.5">
          <ReadoutRow label={METRICS[metric].label} value={formatWithUnit(metric, row.value)} />
          <ReadoutRow label="Aparelho" value={deviceLabel(row.reading)} />
        </div>
      )}
    />
  );
}
