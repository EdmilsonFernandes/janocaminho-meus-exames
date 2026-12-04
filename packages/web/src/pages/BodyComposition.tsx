/**
 * Composição corporal (bioimpedância) — /composicao.
 *
 * Plano ReUI: superfície operacional · arquétipo "Frame stack" · família Frame ·
 * densidade padrão (alvos de toque de celular) · regiões: avaliação em exibição (anel do
 * corpo), evolução (blocos + gráfico + o que mudou), indicadores com régua, histórico por
 * mês · cada região com vazio/carregando/erro.
 *
 * O GRÁFICO É O CONTROLE DA TELA (26/11/26): tocar num ponto, arrastar o dedo, as setas do
 * topo ou uma linha do histórico escolhem UMA avaliação, e anel, blocos, variações e
 * indicadores passam a mostrar aquela. Fora da mais recente, a tela diz isso em faixa
 * visível e oferece voltar — dado antigo nunca passa por atual.
 *
 * Blocos de origem: chart-6 (blocos + gráfico), stats-18 (medidor segmentado),
 * chart-8 (célula de indicador: título + selo, valor, fatos), timeline (histórico — o mesmo
 * componente da linha do tempo dos exames).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useNotify } from 'react-admin';
import { Activity, ArrowDownRight, ArrowUpRight, ChartLine, ChevronDown, ChevronLeft, ChevronRight, Dumbbell, History, Minus, Pause, Play, Plus, RotateCw, Scale, Trash2, TriangleAlert } from 'lucide-react';
import { cn } from 'cn';
import { API_URL, token } from '../config';
import { useSelectedPatient } from '../patient-context';
import {
  bindHealthConnectToCurrentUser, bodyCompositionSupported, fetchBodyReadingsDetailed, hasBodyPermissions,
  isBodyCompositionLinkedForCurrentUser, permissionOutcomeMessage, requestBodyPermissions, syncBodyReadings,
} from '../services/healthConnect';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { Frame, FrameDescription, FrameFooter, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { Badge } from '@/components/reui/badge';
import { IconTile } from '@/components/reui/icon-tile';
import { Alert, AlertDescription, AlertTitle } from '@/components/reui/alert';
import { ListEmpty } from '@/components/reui/list-empty';
import { SettingRow } from '@/components/reui/setting-row';
import { Timeline, TimelineIndicator, TimelineItem, TimelineSeparator } from '@/components/reui/timeline';
import { SourceIcon } from '@/components/bodycomp/source-icon';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { RangeMeter, type CompositionPart } from '@/components/bodycomp/meters';
import { RingGauge } from '../components/motion/RingGauge';
import { CountUp } from '../components/motion/CountUp';
import { GlassGlow } from '../components/motion/GlassGlow';
import { TrendPlot, TrendTiles } from '@/components/bodycomp/trend';
import { NewReadingDialog } from '@/components/bodycomp/new-reading-dialog';
import TrainerSummarySheet from '@/components/sports/TrainerSummarySheet';
import {
  METRICS, RANGE_LABEL, TREND_KEYS, ZONE_LABEL, availableRanges, deltaOf, deviceLabel, formatDate, formatDayMonth, formatDelta, formatMetric,
  formatNumber, formatWeekday, groupByMonth, inRange, isStale, rangeFor, sampleSteps, timeAgo, zoneOf,
  type BodyCompositionResponse, type BodyReading, type ChartRange, type MetricKey,
} from '@/components/bodycomp/model';

/** Indicadores da última avaliação, na ordem de leitura; só aparece o que foi medido. */
const INDICATORS: MetricKey[] = [
  'bodyFatPct', 'skeletalMuscleKg', 'bmi', 'fatMassKg', 'bodyWaterL', 'bmrKcal', 'proteinKg', 'mineralKg', 'visceralFatLevel', 'waistHipRatio',
];

/** Por que uma medida sem faixa não ganha selo — dito, em vez de um vazio. */
const NO_RANGE_NOTE: Partial<Record<MetricKey, string>> = {
  skeletalMuscleKg: 'Sem faixa única: acompanhe a tendência, sempre no mesmo aparelho.',
  bmrKcal: 'Estimativa do aparelho para a energia gasta em repouso.',
  visceralFatLevel: 'Escala própria de cada marca — não compare aparelhos diferentes.',
  waistHipRatio: 'Estimativa do aparelho, não medida com fita.',
  bodyFatPct: 'Sem faixa de referência para a sua idade.',
};

/** Com o que a última avaliação é comparada (dono, 16/11: "não só entre uma e outra"). */
type Baseline = 'anterior' | '30d' | 'inicio';

/**
 * Mini gráfico do histórico de UM indicador (da mais antiga para a mais recente).
 * Decorativo: o número e a variação escrita ao lado já dizem o mesmo para leitor de tela.
 */
function MiniTrend({ values, tone }: { values: number[]; tone: 'in' | 'out' | 'none' }) {
  if (values.length < 2) return null;
  const W = 76, H = 26, pad = 3;
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [pad + (i * (W - pad * 2)) / (values.length - 1), H - pad - ((v - min) / span) * (H - pad * 2)]);
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg aria-hidden="true" width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="shrink-0 overflow-visible">
      <polyline points={pts.map((p) => p.join(',')).join(' ')} fill="none" stroke="currentColor" strokeOpacity={0.35} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={lx} cy={ly} r={3.25} className={tone === 'in' ? 'fill-success' : tone === 'out' ? 'fill-warning' : 'fill-foreground'} />
    </svg>
  );
}

function IndicatorCell({
  metric,
  reading,
  previous,
  reference,
  sinceLabel,
  history,
}: {
  metric: MetricKey;
  reading: BodyReading;
  previous: BodyReading | undefined;
  reference: BodyCompositionResponse['reference'];
  /** Ex.: "desde a anterior", "desde 02 nov 2026". */
  sinceLabel: string;
  /** Valores deste indicador, da avaliação mais antiga para a mais recente. */
  history: number[];
}) {
  const value = reading[metric];
  if (value == null) return null;
  const spec = METRICS[metric];
  const range = rangeFor(metric, reading, reference);
  const zone = range ? zoneOf(value, range.low, range.high) : null;
  const delta = deltaOf(metric, reading, previous);
  const DeltaIcon = delta == null ? null : delta > 0 ? ArrowUpRight : delta < 0 ? ArrowDownRight : Minus;

  return (
    <div className="flex min-w-0 flex-col gap-3 bg-card p-4 sm:last:odd:col-span-2">
      <div className="flex min-h-5 items-center justify-between gap-2">
        <h3 className="m-0 min-w-0 truncate text-sm font-medium text-muted-foreground">{spec.label}</h3>
        {zone ? <Badge variant={zone === 'in' ? 'success-light' : 'warning-light'}>{ZONE_LABEL[zone]}</Badge> : null}
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="flex items-center gap-3">
          <p className="m-0 flex items-baseline gap-1">
            <span className="text-2xl leading-none font-semibold tracking-tight tabular-nums">{formatMetric(metric, value)}</span>
            {spec.unit ? <span className="text-sm text-muted-foreground">{spec.unit}</span> : null}
          </p>
          <MiniTrend values={history} tone={zone == null ? 'none' : zone === 'in' ? 'in' : 'out'} />
        </div>
        {delta != null && DeltaIcon ? (
          <span className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
            <DeltaIcon className="size-3.5" aria-hidden="true" />
            {delta === 0 ? `sem mudança ${sinceLabel}` : `${formatDelta(metric, delta)} ${sinceLabel}`}
          </span>
        ) : null}
      </div>
      {range ? (
        <>
          <RangeMeter value={value} range={range} unit={spec.unit} decimals={spec.decimals} label={spec.label} />
          <p className="m-0 text-xs text-muted-foreground">{range.owner}</p>
        </>
      ) : (
        <p className="m-0 text-xs text-muted-foreground">{NO_RANGE_NOTE[metric] ?? 'Sem faixa de referência nesta avaliação.'}</p>
      )}
    </div>
  );
}

/** Cor do traço do anel para cada parte do corpo (mesmas cores da legenda). */
const RING_STROKE: Record<string, string> = {
  fat: 'stroke-copper-500',
  muscle: 'stroke-sky-600 dark:stroke-sky-400',
  lean: 'stroke-sky-600 dark:stroke-sky-400',
  rest: 'stroke-muted-foreground/35',
};

/** Rótulo curto do período no cabeçalho do gráfico (o longo vai no aria-label). */
const RANGE_SHORT: Record<ChartRange, string> = { '3m': '3M', '6m': '6M', '1a': '1A', tudo: 'Tudo' };

/** Quantos indicadores aparecem antes do "ver todos" (os fora da faixa sempre aparecem). */
const INDICATORS_SHORT = 4;

/** Do que o peso é feito. Sem músculo medido, reparte só em gordura e massa livre de gordura. */
function partsOf(reading: BodyReading): CompositionPart[] | null {
  const { weightKg, fatMassKg, skeletalMuscleKg } = reading;
  if (weightKg == null || fatMassKg == null || fatMassKg <= 0 || fatMassKg >= weightKg) return null;
  const fat: CompositionPart = { key: 'fat', label: 'Gordura', kg: fatMassKg, swatch: 'bg-copper-500' };
  if (skeletalMuscleKg != null && skeletalMuscleKg > 0 && fatMassKg + skeletalMuscleKg < weightKg) {
    return [
      fat,
      { key: 'muscle', label: 'Músculo esquelético', kg: skeletalMuscleKg, swatch: 'bg-sky-600 dark:bg-sky-400' },
      { key: 'rest', label: 'Restante (água, ossos, órgãos)', kg: weightKg - fatMassKg - skeletalMuscleKg, swatch: 'bg-muted-foreground/35' },
    ];
  }
  return [fat, { key: 'lean', label: 'Massa livre de gordura', kg: weightKg - fatMassKg, swatch: 'bg-sky-600 dark:bg-sky-400' }];
}

/** As três medidas de cada linha do histórico (as mesmas que quase todo aparelho entrega). */
const HISTORY_KEYS: MetricKey[] = ['weightKg', 'bodyFatPct', 'skeletalMuscleKg'];
/** Tempo de cada avaliação no "Reproduzir". */
const PLAY_STEP_MS = 800;

/**
 * Uma avaliação no histórico: data, aparelho e três números com a variação desde a avaliação
 * anterior NO TEMPO. A variação só aparece entre avaliações do mesmo aparelho (aparelhos
 * diferentes medem diferente) e não ganha cor de bom/ruim.
 */
function HistoryRow({
  item,
  before,
  active,
  onOpen,
  onDelete,
}: {
  item: BodyReading;
  /** A avaliação imediatamente anterior no tempo (qualquer aparelho). */
  before: BodyReading | undefined;
  active: boolean;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const comparable = !!before && deviceLabel(before) === deviceLabel(item);
  return (
    <TimelineItem step={0} role="listitem" className="pb-0">
      <TimelineSeparator className="group-data-[orientation=vertical]/timeline-item:top-10" />
      <TimelineIndicator className={cn('top-3.5 ring-card', active && 'border-primary bg-primary group-data-completed/timeline-item:bg-primary')}>
        {active ? <span className="size-2 rounded-full bg-white" /> : null}
      </TimelineIndicator>
      <button
        type="button"
        aria-current={active ? 'true' : undefined}
        aria-label={`Ver avaliação de ${formatDate(item.measuredAt)}`}
        onClick={onOpen}
        className={cn(
          'flex w-full cursor-pointer flex-col gap-2.5 rounded-lg border-0 bg-transparent px-2 py-3 text-start text-foreground outline-none transition-colors hover:bg-muted/40 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset',
          active && 'bg-primary/6',
        )}
      >
        <span className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 pe-11">
          <span className="text-sm font-semibold tabular-nums">{formatDayMonth(item.measuredAt)}</span>
          <span className="text-xs text-muted-foreground">{formatWeekday(item.measuredAt)}</span>
          <Badge variant="outline" size="sm">
            {item.source === 'HEALTH_CONNECT' ? <SourceIcon brand={item.deviceBrand} className="size-3 rounded-[3px]" /> : null}
            {deviceLabel(item)}
          </Badge>
          {active ? <Badge variant="primary-light" size="sm">Em exibição</Badge> : null}
        </span>
        <span className="grid w-full grid-cols-3 gap-2">
          {HISTORY_KEYS.map((key) => {
            const value = item[key];
            const delta = comparable ? deltaOf(key, item, before) : null;
            const DeltaIcon = delta == null || delta === 0 ? null : delta > 0 ? ArrowUpRight : ArrowDownRight;
            return (
              <span key={key} className="flex min-w-0 flex-col gap-1">
                <span className="truncate text-xs text-muted-foreground">{METRICS[key].short}</span>
                <span className="flex items-baseline gap-1 whitespace-nowrap">
                  <span className="text-base leading-none font-semibold tracking-tight tabular-nums">{value == null ? '—' : formatMetric(key, value)}</span>
                  {value == null ? null : <span className="text-xs text-muted-foreground">{METRICS[key].unit}</span>}
                </span>
                <span className="flex h-4 items-center gap-0.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                  {delta == null ? null : delta === 0 ? 'igual' : (
                    <>
                      {DeltaIcon ? <DeltaIcon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
                      {formatDelta(key, delta)}
                    </>
                  )}
                </span>
              </span>
            );
          })}
        </span>
        {before && !comparable ? <span className="text-xs text-muted-foreground">Aparelho diferente da avaliação anterior: sem variação.</span> : null}
      </button>
      <Button
        variant="ghost"
        size="icon-lg"
        className="absolute end-0 top-1 size-11 bg-transparent text-muted-foreground"
        aria-label={`Excluir avaliação de ${formatDate(item.measuredAt)}`}
        onClick={onDelete}
      >
        <Trash2 aria-hidden="true" />
      </Button>
    </TimelineItem>
  );
}

function LoadingState() {
  return (
    <Frame role="status" aria-label="Carregando suas avaliações">
      <FrameHeader>
        <Skeleton className="h-5 w-40" />
      </FrameHeader>
      <FramePanel className="flex flex-col gap-4">
        <Skeleton className="h-8 w-32" />
        <Skeleton className="h-6 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </FramePanel>
      <FramePanel className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </FramePanel>
    </Frame>
  );
}

export const BodyCompositionPage = () => {
  useReuiThemeSync();
  const notify = useNotify();
  const [pid] = useSelectedPatient();
  const [data, setData] = useState<BodyCompositionResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  // "Resumo para meu personal" (03/12/26): texto de 30 dias para copiar e enviar; exames só por opt-in.
  const [trainerOpen, setTrainerOpen] = useState(false);
  const [metric, setMetric] = useState<MetricKey>('weightKg');
  const [toDelete, setToDelete] = useState<BodyReading | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [allIndicators, setAllIndicators] = useState(false);
  const [baseline, setBaseline] = useState<Baseline>('anterior');
  // A avaliação em exibição (null = a mais recente), a janela do gráfico e o "reproduzir".
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [range, setRange] = useState<ChartRange>('tudo');
  const [playing, setPlaying] = useState(false);
  const [openMonths, setOpenMonths] = useState<Record<string, boolean>>({});
  const playTimer = useRef<number | undefined>(undefined);
  const heroRef = useRef<HTMLDivElement>(null);
  const indicatorsRef = useRef<HTMLDivElement>(null);
  // Só no app Android com Health Connect e ponte nova (AAB 585+); no navegador o botão não existe.
  const canImport = useMemo(() => bodyCompositionSupported(), []);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const query = pid ? `?patientId=${encodeURIComponent(pid)}` : '';
      const response = await fetch(`${API_URL}/body-composition${query}`, { headers: { Authorization: `Bearer ${token()}` } });
      if (!response.ok) throw new Error(String(response.status));
      setData(await response.json());
    } catch {
      setFailed(true);
    }
  }, [pid]);

  useEffect(() => {
    setData(null);
    setSelectedId(null);
    void load();
  }, [load]);

  const stopPlay = useCallback(() => {
    window.clearInterval(playTimer.current);
    playTimer.current = undefined;
    setPlaying(false);
  }, []);
  useEffect(() => () => window.clearInterval(playTimer.current), []);
  /** Escolha feita pela pessoa (gráfico, setas, histórico): interrompe o "reproduzir". */
  const select = useCallback((id: string | null) => { stopPlay(); setSelectedId(id); }, [stopPlay]);
  const scrollTo = (target: HTMLElement | null) => {
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  };

  // Já conectado ao relógio? Sincroniza sozinho ao abrir a tela (1x por visita, em silêncio:
  // só avisa quando entra medição nova). Falha aqui nunca incomoda — o botão continua lá.
  // TAMBÉM ao voltar para o app (14/11: antes era 1x por abertura da tela; quem media no relógio e
  // voltava para o app já aberto não via a medição nova). No máximo 1 leitura por minuto.
  const lastAutoSync = useRef(0);
  const autoSyncing = useRef(false);
  useEffect(() => {
    if (!canImport || !pid) return;
    const silentSync = async () => {
      if (autoSyncing.current || document.visibilityState !== 'visible' || Date.now() - lastAutoSync.current < 60_000) return;
      autoSyncing.current = true;
      lastAutoSync.current = Date.now();
      try {
        if (!isBodyCompositionLinkedForCurrentUser()) return;
        const read = await fetchBodyReadingsDetailed(730);
        if (!read?.readings.length) return;
        const result = await syncBodyReadings(read.readings, pid);
        if (result.imported > 0) {
          notify(`${result.imported} ${result.imported === 1 ? 'medição nova' : 'medições novas'} do relógio.`, { type: 'success' });
          await load();
        }
      } catch { /* silencioso de propósito */ } finally { autoSyncing.current = false; }
    };
    void silentSync();
    const onVisible = () => { void silentSync(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => { document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', onVisible); };
  }, [canImport, pid, load, notify]);

  const items = data?.items ?? [];
  const latest = items[0];
  // A avaliação em exibição. Tudo abaixo (anel, variações, indicadores) é calculado a partir DELA
  // e das que vieram antes — vendo uma avaliação antiga, o "anterior" é o anterior a ela.
  const currentIndex = Math.max(0, selectedId ? items.findIndex((item) => item.id === selectedId) : 0);
  const current = items[currentIndex];
  const viewingOld = currentIndex > 0;
  const pool = items.slice(currentIndex);
  const previous = pool[1];
  // Mesma marca de aparelho: comparar InBody com relógio mistura erro de aparelho com mudança
  // do corpo, então o "início" e os mini gráficos ficam dentro da mesma marca.
  const sameDevice = current ? pool.filter((item) => deviceLabel(item) === deviceLabel(current)) : [];
  const trendSource = sameDevice.length >= 2 ? sameDevice : pool;
  const startReading = sameDevice.length >= 2 ? sameDevice[sameDevice.length - 1] : pool[pool.length - 1];
  const monthReading = current
    ? [...pool].reverse().find((item) => item.id !== current.id && new Date(current.measuredAt).getTime() - new Date(item.measuredAt).getTime() <= 30 * 86_400_000)
    : undefined;
  const has30d = !!monthReading && monthReading.id !== previous?.id;
  const hasStart = !!startReading && startReading.id !== current?.id && startReading.id !== previous?.id;
  // A opção escolhida pode não existir para a avaliação em exibição: aí vale "anterior".
  const activeBaseline: Baseline = (baseline === '30d' && !has30d) || (baseline === 'inicio' && !hasStart) ? 'anterior' : baseline;
  const compareTo = activeBaseline === 'inicio' ? startReading : activeBaseline === '30d' ? monthReading : previous;
  const sinceLabel = !compareTo ? '' : activeBaseline === 'anterior' ? 'desde a anterior' : `desde ${formatDate(compareTo.measuredAt)}`;
  const historyOf = (key: MetricKey) => [...trendSource].reverse().map((item) => item[key]).filter((v): v is number => v != null);
  // O que mudou no peso, e de onde veio: gordura ou o resto (massa livre de gordura).
  const change = (() => {
    if (!current || !compareTo) return null;
    const weight = deltaOf('weightKg', current, compareTo);
    if (weight == null) return null;
    const fat = deltaOf('fatMassKg', current, compareTo);
    const days = Math.round((new Date(current.measuredAt).getTime() - new Date(compareTo.measuredAt).getTime()) / 86_400_000);
    return { weight, fat, lean: fat == null ? null : Math.round((weight - fat) * 100) / 100, days, mixed: deviceLabel(current) !== deviceLabel(compareTo) };
  })();
  const oldestFirst = useMemo(() => [...(data?.items ?? [])].reverse(), [data]);
  const parts = current ? partsOf(current) : null;
  const trendBand = current ? (metric === 'bodyFatPct' ? rangeFor(metric, current, data?.reference ?? null) : null) : null;
  const devices = useMemo(() => new Set((data?.items ?? []).map((item) => deviceLabel(item))), [data]);
  // Janela do gráfico e os passos do "reproduzir" (só avaliações que têm a medida do gráfico).
  const ranges = useMemo(() => availableRanges(oldestFirst), [oldestFirst]);
  const activeRange: ChartRange = ranges.includes(range) ? range : 'tudo';
  const plotReadings = useMemo(() => inRange(oldestFirst, activeRange), [oldestFirst, activeRange]);
  const plotIds = plotReadings.filter((item) => item[metric] != null).map((item) => item.id);
  const months = useMemo(() => groupByMonth(data?.items ?? []), [data]);
  // Resumo primeiro: o que está fora da faixa sobe; o resto fica atrás de "ver todos".
  const measured = current ? INDICATORS.filter((key) => current[key] != null) : [];
  const isOut = (key: MetricKey) => {
    if (!current) return false;
    const range = rangeFor(key, current, data?.reference ?? null);
    return !!range && zoneOf(current[key] as number, range.low, range.high) !== 'in';
  };
  const orderedIndicators = [...measured].sort((a, b) => Number(isOut(b)) - Number(isOut(a)));
  const outCount = measured.filter(isOut).length;
  const shortCount = Math.max(INDICATORS_SHORT, outCount);
  const shownIndicators = allIndicators ? orderedIndicators : orderedIndicators.slice(0, shortCount);
  const hiddenIndicators = orderedIndicators.length - shownIndicators.length;

  /** Passa pelas avaliações do gráfico, da mais antiga à mais recente, uma a cada instante. */
  const togglePlay = () => {
    if (playing) { stopPlay(); return; }
    const steps = sampleSteps(plotIds);
    if (steps.length < 2) return;
    let at = 0;
    setPlaying(true);
    setSelectedId(steps[0]);
    playTimer.current = window.setInterval(() => {
      at += 1;
      setSelectedId(steps[at]);
      if (at >= steps.length - 1) stopPlay();
    }, PLAY_STEP_MS);
  };
  // Avaliação vizinha (setas, deslizar o card): "mais antiga" = à esquerda, "mais nova" = à direita.
  const canOlder = currentIndex < items.length - 1;
  const canNewer = currentIndex > 0;
  const goOlder = () => { if (canOlder) select(items[currentIndex + 1].id); };
  const goNewer = () => { if (canNewer) select(currentIndex === 1 ? null : items[currentIndex - 1].id); };
  // Deslizar o card na horizontal troca de avaliação; a rolagem vertical segue com o navegador
  // (touch-action: pan-y). O card acompanha o dedo um pouco (com resistência) para o gesto ter resposta.
  const swipe = useRef<{ x: number; y: number; id: number } | null>(null);
  const [dragX, setDragX] = useState(0);
  const onSwipeStart = (event: ReactPointerEvent) => {
    if (items.length < 2 || event.pointerType === 'mouse') return;
    swipe.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
  };
  const onSwipeMove = (event: ReactPointerEvent) => {
    const start = swipe.current;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    if (Math.abs(dx) < Math.abs(event.clientY - start.y)) return;
    // Sem vizinha naquela direção: quase não anda (sinal de "fim").
    const blocked = (dx > 0 && !canOlder) || (dx < 0 && !canNewer);
    setDragX(dx * (blocked ? 0.08 : 0.35));
  };
  const onSwipeEnd = (event: ReactPointerEvent) => {
    const start = swipe.current;
    swipe.current = null;
    setDragX(0);
    if (!start || start.id !== event.pointerId || event.type === 'pointercancel') return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx > 0) goOlder(); else goNewer();
  };
  // Bolinhas: uma por avaliação (da mais antiga à mais nova); com muitas, uma janela de 9 em volta.
  const position = items.length - 1 - currentIndex;
  const DOTS = 9;
  const dotFrom = Math.max(0, Math.min(position - Math.floor(DOTS / 2), items.length - DOTS));
  const dotIndexes = Array.from({ length: Math.min(DOTS, items.length) }, (_, i) => dotFrom + i);

  /** Abre uma avaliação a partir do histórico: o gráfico volta a mostrar tudo e a tela sobe até ela. */
  const openFromHistory = (id: string | null) => {
    select(id);
    setRange('tudo');
    scrollTo(heroRef.current);
  };

  const remove = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      const response = await fetch(`${API_URL}/body-composition/${toDelete.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token()}` } });
      if (!response.ok && response.status !== 404) throw new Error(String(response.status));
      setToDelete(null);
      stopPlay();
      notify('Avaliação excluída.', { type: 'info' });
      await load();
    } catch {
      notify('Não foi possível excluir. Tente de novo.', { type: 'error' });
    } finally {
      setDeleting(false);
    }
  };

  /** Relógio/balança via Health Connect: pede permissão (1ª vez), lê 2 anos e grava só o que é novo. */
  const importFromWatch = async () => {
    setImporting(true);
    try {
      if (!hasBodyPermissions()) {
        const outcome = await requestBodyPermissions();
        if (!outcome.granted) { notify(permissionOutcomeMessage(outcome.code), { type: 'info', autoHideDuration: 9000 }); return; }
      }
      bindHealthConnectToCurrentUser();
      const read = await fetchBodyReadingsDetailed(730);
      if (!read) { notify('Não consegui ler o Health Connect agora. Tente de novo.', { type: 'error' }); return; }
      const { readings, stats } = read;
      // Quando o Health Connect recebeu a medição mais recente (para saber de quem é o atraso).
      const latestIso = stats?.latestFat ?? readings.map((r) => r.time).sort().pop();
      const latestLabel = latestIso ? new Date(latestIso).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).replace('.', '') : null;
      if (readings.length === 0 && stats && stats.fats > 0) {
        notify(`O Health Connect tem ${stats.fats} ${stats.fats === 1 ? 'medição' : 'medições'} de gordura, mas nenhum registro de peso para completar. No Samsung Health, registre o seu peso e sincronize de novo.`, { type: 'info', autoHideDuration: 12000 });
        return;
      }
      if (readings.length === 0) {
        notify('Nenhuma medição de composição corporal no Health Connect. No Samsung Health, ative a sincronização com o Health Connect e faça uma medição no relógio.', { type: 'info', autoHideDuration: 12000 });
        return;
      }
      const result = await syncBodyReadings(readings, pid);
      notify(
        result.imported > 0
          ? `${result.imported} ${result.imported === 1 ? 'avaliação importada' : 'avaliações importadas'} do relógio.`
          : latestLabel
            ? `Nada novo. A medição mais recente que o Health Connect tem é de ${latestLabel}. Se você mediu depois disso, abra o Samsung Health para ele enviar e toque aqui de novo.`
            : 'Tudo em dia: nenhuma medição nova no relógio.',
        { type: result.imported > 0 ? 'success' : 'info', autoHideDuration: result.imported > 0 ? 5000 : 12000 },
      );
      await load();
    } catch (e) {
      notify((e as Error).message || 'Não foi possível importar as medições.', { type: 'error' });
    } finally {
      setImporting(false);
    }
  };

  // Bloco "Relógio e balança": a fonte (com o ícone dela), o que já veio e a ação.
  const watchItems = items.filter((item) => item.source === 'HEALTH_CONNECT');
  const watchBrand = watchItems[0]?.deviceBrand ?? 'Samsung Health';
  // Ainda não conectou (e pode conectar)? O convite vai para o topo; depois, linha discreta no fim.
  const watchOnTop = canImport && watchItems.length === 0 && !!latest;
  const watchFrame = (
    <Frame>
      {/* Convite ilustrado só enquanto nada veio do relógio; depois fica a linha compacta. */}
      {watchItems.length === 0 ? (
        <FramePanel className="grid items-center gap-4 sm:grid-cols-[minmax(0,15rem)_1fr]">
          {/* Limite de largura no WRAPPER: o CSS global do app (img { max-width:100% }, fora de layer) vence a utility no próprio <img>. */}
          <div className="mx-auto w-full max-w-60">
            <img
              src={`${import.meta.env.BASE_URL}bodycomp-connect.webp`}
              alt=""
              aria-hidden="true"
              loading="lazy"
              width={352}
              height={254}
              className="block h-auto w-full rounded-lg"
            />
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <h2 className="m-0 text-base font-semibold tracking-tight">Bioimpedância direto do relógio</h2>
            <p className="m-0 text-sm text-muted-foreground">
              Mediu no Galaxy Watch ou numa balança inteligente? As medições chegam sozinhas, com a data certa, sem digitar nada.
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="outline">Peso</Badge>
              <Badge variant="outline">Gordura corporal</Badge>
              <Badge variant="outline">Metabolismo basal</Badge>
            </div>
          </div>
        </FramePanel>
      ) : null}
      <FramePanel className="p-0!">
        <SettingRow
          icon={<SourceIcon brand={watchBrand} className="size-6" />}
          iconVariant="outline"
          title="Relógio e balança"
          badge={!canImport ? 'No app Android' : watchItems.length > 0 ? `${watchItems.length} ${watchItems.length === 1 ? 'importada' : 'importadas'}` : 'Não importado'}
          badgeVariant={!canImport ? 'outline' : watchItems.length > 0 ? 'success-light' : 'outline'}
          stackOnMobile
          description={
            canImport
              ? watchItems.length > 0
                ? `${watchBrand} · última medição em ${formatDate(watchItems[0].measuredAt)}. Sincroniza sozinho ao abrir esta tela.`
                : 'Galaxy Watch e balanças inteligentes: traga peso, gordura e metabolismo basal do Samsung Health pelo Health Connect. Grátis.'
              : 'No app Android, importe as medições do Galaxy Watch e de balanças inteligentes (Samsung Health, via Health Connect).'
          }
          action={
            canImport ? (
              <Button variant={watchItems.length > 0 ? 'outline' : 'default'} size="lg" className="h-10 w-full sm:w-auto" disabled={importing} onClick={() => void importFromWatch()}>
                {importing ? <Spinner aria-hidden="true" /> : null}
                {watchItems.length > 0 ? 'Sincronizar' : 'Importar'}
              </Button>
            ) : undefined
          }
        />
      </FramePanel>
    </Frame>
  );

  const newButton = (
    <Button size="lg" className="h-10" onClick={() => setDialogOpen(true)}>
      <Plus aria-hidden="true" />
      Nova avaliação
    </Button>
  );
  // Alvo de toque ≥ 44px; rótulo quebra linha com fonte grande.
  const trainerButton = (
    <Button variant="outline" size="lg" className="h-auto min-h-11 whitespace-normal py-2" onClick={() => setTrainerOpen(true)}>
      <Dumbbell aria-hidden="true" />
      Resumo para meu personal
    </Button>
  );

  return (
    // pb 112px no celular: nada fica atrás da barra inferior (nem o fim do gráfico/histórico).
    <PageContainer width="content" sx={{ pb: { xs: 14, sm: 5 } }}>
      {/* Título com a largura toda no celular; o botão vai para a linha de baixo (largura total)
          e só fica à direita do título a partir de md. */}
      <PageHeader
        icon={<Scale className="size-6" />}
        title="Composição corporal"
        subtitle="Gordura, músculo e água do seu corpo, avaliação por avaliação."
        actions={data && !failed ? (
          <div className="dx-island hidden flex-wrap justify-end gap-2 md:flex [&_button]:font-[inherit]">
            {trainerButton}
            {items.length > 0 ? newButton : null}
          </div>
        ) : undefined}
      />

      <div className="dx-island flex flex-col gap-4 [&_button]:font-[inherit]">
        {items.length > 0 ? (
          <Button size="lg" className="h-11 w-full md:hidden" onClick={() => setDialogOpen(true)}>
            <Plus aria-hidden="true" />
            Nova avaliação
          </Button>
        ) : null}
        {data && !failed ? <div className="md:hidden [&_button]:w-full">{trainerButton}</div> : null}
        {failed ? (
          <Alert variant="destructive">
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>Não foi possível carregar suas avaliações</AlertTitle>
            <AlertDescription>
              <Button variant="outline" size="lg" className="mt-2" onClick={() => void load()}>
                <RotateCw aria-hidden="true" />
                Tentar de novo
              </Button>
            </AlertDescription>
          </Alert>
        ) : !data ? (
          <LoadingState />
        ) : !latest ? (
          <Frame>
            <FramePanel>
              <ListEmpty
                icon={<Scale aria-hidden="true" />}
                title="Nenhuma avaliação ainda"
                description="Fez uma bioimpedância? Envie o laudo (PDF ou foto) de qualquer aparelho, leia o QR da folha InBody ou digite os valores para acompanhar gordura, músculo e água ao longo do tempo."
                action={newButton}
              />
            </FramePanel>
          </Frame>
        ) : (
          <>
            {watchOnTop ? watchFrame : null}
            {isStale(latest.measuredAt) ? (
              <Alert variant="warning">
                <TriangleAlert aria-hidden="true" />
                <AlertTitle>Sua última avaliação é de {timeAgo(latest.measuredAt)}</AlertTitle>
                <AlertDescription>
                  <p className="m-0">Os valores abaixo são de {formatDate(latest.measuredAt)} e podem não refletir seu corpo hoje.</p>
                </AlertDescription>
              </Alert>
            ) : null}

            {/* Avaliação em exibição */}
            <div
              ref={heroRef}
              className="scroll-mt-24 touch-pan-y"
              onPointerDown={onSwipeStart}
              onPointerMove={onSwipeMove}
              onPointerUp={onSwipeEnd}
              onPointerCancel={onSwipeEnd}
            >
              <Frame
                style={dragX ? { transform: `translateX(${dragX}px)` } : undefined}
                className={cn(!dragX && 'transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none')}
              >
                <FrameHeader className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
                    <IconTile variant="frame" size="sm" aria-hidden="true">
                      <Scale aria-hidden="true" />
                    </IconTile>
                    <div className="flex min-w-0 flex-col gap-px">
                      <FrameTitle role="heading" aria-level={2}>{viewingOld ? 'Avaliação anterior' : 'Última avaliação'}</FrameTitle>
                      <FrameDescription className="tabular-nums" aria-live="polite">
                        {formatDate(current.measuredAt)} · {timeAgo(current.measuredAt)}
                      </FrameDescription>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline">
                      {current.source === 'HEALTH_CONNECT' ? <SourceIcon brand={current.deviceBrand} className="size-3 rounded-[3px]" /> : null}
                      {deviceLabel(current)}
                    </Badge>
                    {current.needsReview ? <Badge variant="warning-light">Conferir com a folha</Badge> : null}
                  </div>
                </FrameHeader>

                {/* Vendo uma avaliação que não é a mais recente: dito em faixa, com a volta a um toque. */}
                {viewingOld ? (
                  <FramePanel className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 bg-warning/10 py-2!">
                    <p className="m-0 min-w-0 flex-1 basis-44 text-sm">
                      Você está vendo <span className="font-medium tabular-nums">{formatDate(current.measuredAt)}</span>, não a avaliação mais recente.
                    </p>
                    <Button variant="outline" size="lg" className="h-10 shrink-0" onClick={() => select(null)}>
                      Voltar para a última
                    </Button>
                  </FramePanel>
                ) : null}

                {current.weightKg != null ? (
                  <FramePanel className="dx-glass flex flex-wrap items-center justify-center gap-x-6 gap-y-4">
                    <GlassGlow />
                    <RingGauge
                      size={148}
                      thickness={13}
                      segments={(parts ?? []).map((part) => ({ fraction: part.kg / current.weightKg!, className: RING_STROKE[part.key] ?? 'stroke-primary' }))}
                      label={parts ? `Do peso de ${formatMetric('weightKg', current.weightKg)} kg: ${parts.map((part) => `${part.label} ${formatNumber((part.kg / current.weightKg!) * 100, 0)} por cento`).join(', ')}` : `Peso ${formatMetric('weightKg', current.weightKg)} kg`}
                    >
                      <CountUp value={current.weightKg} format={(v) => formatMetric('weightKg', v)} className="text-3xl leading-none font-semibold tracking-tight tabular-nums" />
                      <span className="mt-1 text-xs text-muted-foreground">kg de peso</span>
                    </RingGauge>
                    <div className="flex min-w-0 flex-1 basis-44 flex-col gap-3">
                      {deltaOf('weightKg', current, compareTo) != null ? (
                        <p className="m-0 text-xs text-muted-foreground tabular-nums">
                          <span className="font-medium text-foreground">{deltaOf('weightKg', current, compareTo) === 0 ? 'Sem mudança' : formatDelta('weightKg', deltaOf('weightKg', current, compareTo)!)}</span> {sinceLabel}
                        </p>
                      ) : null}
                      {parts ? (
                        <dl className="m-0 flex flex-col gap-2.5">
                          {parts.map((part) => (
                            <div key={part.key} className="flex items-center justify-between gap-3 text-sm">
                              <dt className="flex min-w-0 items-center gap-2">
                                <span aria-hidden="true" className={cn('size-2.5 shrink-0 rounded-full', part.swatch)} />
                                <span className="min-w-0 truncate">{part.label}</span>
                              </dt>
                              <dd className="m-0 flex shrink-0 items-baseline gap-2 tabular-nums">
                                <span className="font-medium">{formatNumber(part.kg, 1)} kg</span>
                                <span className="w-10 text-end text-xs text-muted-foreground">{formatNumber((part.kg / current.weightKg!) * 100, 0)} %</span>
                              </dd>
                            </div>
                          ))}
                        </dl>
                      ) : null}
                      {outCount > 0 ? (
                        <Button variant="outline" size="lg" className="h-10 w-fit" onClick={() => scrollTo(indicatorsRef.current)}>
                          {outCount === 1 ? '1 indicador fora da faixa' : `${outCount} indicadores fora da faixa`}
                          <ChevronDown aria-hidden="true" />
                        </Button>
                      ) : null}
                    </div>
                  </FramePanel>
                ) : null}

                {/* De uma avaliação para a outra, sem sair do topo */}
                {/* Paginação: setas de 44px, "25 nov · 6 de 6" e bolinhas. O card também desliza. */}
                {items.length >= 2 ? (
                  <FramePanel className="flex items-center justify-between gap-2 p-1.5!">
                    <Button
                      variant="ghost"
                      size="icon-lg"
                      className="size-11 min-h-11 min-w-11 bg-transparent"
                      aria-label="Avaliação mais antiga"
                      disabled={!canOlder}
                      onClick={goOlder}
                    >
                      <ChevronLeft aria-hidden="true" />
                    </Button>
                    <div className="flex min-w-0 flex-col items-center gap-1.5">
                      <span className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
                        <span className="font-medium text-foreground">{formatDayMonth(current.measuredAt)}</span> · {position + 1} de {items.length}
                      </span>
                      <span aria-hidden="true" className="flex items-center gap-1.5">
                        {dotIndexes.map((at) => {
                          const edge = items.length > DOTS && ((at === dotIndexes[0] && at > 0) || (at === dotIndexes[dotIndexes.length - 1] && at < items.length - 1));
                          return (
                            <span
                              key={at}
                              className={cn(
                                'block rounded-full transition-all duration-200 motion-reduce:transition-none',
                                at === position ? 'h-1.5 w-4 bg-primary' : 'size-1.5 bg-muted-foreground/30',
                                edge && 'size-1 opacity-60',
                              )}
                            />
                          );
                        })}
                      </span>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon-lg"
                      className="size-11 min-h-11 min-w-11 bg-transparent"
                      aria-label="Avaliação mais recente"
                      disabled={!canNewer}
                      onClick={goNewer}
                    >
                      <ChevronRight aria-hidden="true" />
                    </Button>
                  </FramePanel>
                ) : null}
              </Frame>
            </div>

            {/* Evolução: os blocos e o gráfico mostram a avaliação em exibição; o gráfico também a escolhe */}
            <Frame>
              <FrameHeader className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <div className="flex min-w-0 flex-1 basis-48 items-center gap-3">
                  <IconTile variant="frame" size="sm" aria-hidden="true">
                    <ChartLine aria-hidden="true" />
                  </IconTile>
                  <div className="flex min-w-0 flex-col gap-px">
                    <FrameTitle role="heading" aria-level={2}>Evolução</FrameTitle>
                    <FrameDescription>
                      {items.length === 1 ? '1 avaliação registrada' : `${items.length} avaliações${sinceLabel ? ` · variação ${sinceLabel}` : ''}`}
                    </FrameDescription>
                  </div>
                </div>
                {/* Comparar com: muda todas as variações da tela de uma vez */}
                {has30d || hasStart ? (
                  <ToggleGroup value={[activeBaseline]} onValueChange={(next) => { if (next[0]) setBaseline(next[0] as Baseline); }} variant="outline" size="sm" spacing={0} aria-label="Comparar com">
                    <ToggleGroupItem value="anterior" className="h-10 px-3">Anterior</ToggleGroupItem>
                    {has30d ? <ToggleGroupItem value="30d" className="h-10 px-3">30 dias</ToggleGroupItem> : null}
                    {hasStart ? <ToggleGroupItem value="inicio" className="h-10 px-3">Início</ToggleGroupItem> : null}
                  </ToggleGroup>
                ) : null}
              </FrameHeader>
              <FramePanel className="@container">
                <TrendTiles keys={TREND_KEYS} active={metric} latest={current} previous={compareTo} onSelect={(key) => { stopPlay(); setMetric(key); }} />
              </FramePanel>
              <FramePanel className="flex flex-col gap-3">
                {/* Cabeçalho do gráfico: o que está plotado à esquerda; período e ▶ à direita (antes no rodapé). */}
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
                    <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', METRICS[metric].swatch)} />
                    <span className="truncate">{METRICS[metric].label}{METRICS[metric].unit ? <span className="font-normal text-muted-foreground">, em {METRICS[metric].unit}</span> : null}</span>
                  </span>
                  {ranges.length > 0 || plotIds.length >= 3 ? (
                    <div className="ms-auto flex items-center gap-1.5">
                      {ranges.length > 0 ? (
                        <ToggleGroup value={[activeRange]} onValueChange={(next) => { if (next[0]) { stopPlay(); setRange(next[0] as ChartRange); } }} variant="outline" size="sm" spacing={0} aria-label="Período do gráfico">
                          {ranges.map((option) => (
                            <ToggleGroupItem key={option} value={option} aria-label={RANGE_LABEL[option]} className="h-11 min-w-11 px-2.5">{RANGE_SHORT[option]}</ToggleGroupItem>
                          ))}
                        </ToggleGroup>
                      ) : null}
                      {plotIds.length >= 3 ? (
                        <Button variant="outline" size="icon-lg" className="size-11" aria-pressed={playing} aria-label={playing ? 'Pausar' : 'Reproduzir a evolução'} onClick={togglePlay}>
                          {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                {trendBand ? (
                  <span className="-mt-1 flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                    <span aria-hidden="true" className="h-2 w-3 rounded-sm border border-dashed border-success/60 bg-success/15" />
                    Faixa de referência: {formatNumber(trendBand.low, 1)} a {formatNumber(trendBand.high, 1)} %
                  </span>
                ) : null}
                <TrendPlot readings={plotReadings} metric={metric} band={trendBand} selectedId={current.id} onSelect={(id) => select(id === latest.id ? null : id)} />
                {plotIds.length >= 2 ? (
                  <p className="m-0 text-xs text-muted-foreground">Toque num ponto ou arraste o dedo no gráfico para ver aquela avaliação.</p>
                ) : null}
                {devices.size > 1 ? (
                  <p className="m-0 text-xs text-muted-foreground">
                    Há avaliações de aparelhos diferentes ({[...devices].join(', ')}). Parte da variação pode ser do aparelho, não do corpo.
                  </p>
                ) : null}
              </FramePanel>

              {/* O que mudou: o peso e de onde veio a diferença */}
              {change && compareTo && change.weight !== 0 ? (
                <FramePanel className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <h3 className="m-0 text-sm font-medium text-muted-foreground">O que mudou {sinceLabel}</h3>
                    <span className="text-xs text-muted-foreground tabular-nums">{change.days <= 0 ? 'no mesmo dia' : change.days === 1 ? 'em 1 dia' : `em ${change.days} dias`}</span>
                  </div>
                  <p className="m-0 flex items-baseline gap-1.5">
                    <span className="text-3xl leading-none font-semibold tracking-tight tabular-nums">{formatDelta('weightKg', change.weight)}</span>
                    <span className="text-sm text-muted-foreground">de peso</span>
                  </p>
                  {change.fat != null && change.lean != null ? (
                    <dl className="m-0 flex flex-col gap-2.5">
                      {([['Gordura', change.fat, 'bg-copper-500'], ['Massa livre de gordura', change.lean, 'bg-sky-600 dark:bg-sky-400']] as const).map(([label, value, swatch]) => {
                        const total = Math.abs(change.fat!) + Math.abs(change.lean!) || 1;
                        return (
                          <div key={label} className="flex flex-col gap-1">
                            <div className="flex items-baseline justify-between gap-3 text-sm">
                              <dt className="min-w-0 truncate">{label}</dt>
                              <dd className="m-0 shrink-0 font-medium tabular-nums">{Math.abs(value) < 0.05 ? 'sem mudança' : formatDelta('fatMassKg', value)}</dd>
                            </div>
                            <span aria-hidden="true" className="block h-1.5 w-full rounded-full bg-muted">
                              <span className={cn('block h-full rounded-full transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none', swatch)} style={{ width: `${Math.max(4, (Math.abs(value) / total) * 100)}%` }} />
                            </span>
                          </div>
                        );
                      })}
                    </dl>
                  ) : null}
                  {change.mixed ? (
                    <p className="m-0 text-xs text-muted-foreground">As duas avaliações são de aparelhos diferentes: parte da diferença pode ser do aparelho, não do corpo.</p>
                  ) : null}
                </FramePanel>
              ) : null}
            </Frame>

            {/* Indicadores da avaliação em exibição */}
            <div ref={indicatorsRef} className="scroll-mt-24">
              <Frame>
                <FrameHeader className="flex-row items-center gap-3">
                  <IconTile variant="frame" size="sm" aria-hidden="true">
                    <Activity aria-hidden="true" />
                  </IconTile>
                  <div className="flex min-w-0 flex-col gap-px">
                    <FrameTitle role="heading" aria-level={2}>Indicadores</FrameTitle>
                    <FrameDescription className="tabular-nums">
                      Avaliação de {formatDate(current.measuredAt)}{viewingOld ? ' · não é a mais recente' : ''}
                    </FrameDescription>
                  </div>
                </FrameHeader>
                <FramePanel className="grid gap-px bg-border p-0! sm:grid-cols-2">
                  {shownIndicators.map((key) => (
                    <IndicatorCell key={key} metric={key} reading={current} previous={compareTo} reference={data.reference} sinceLabel={sinceLabel} history={historyOf(key)} />
                  ))}
                </FramePanel>
                {orderedIndicators.length > shortCount ? (
                  <FramePanel className="p-1.5!">
                    <Button variant="ghost" size="lg" className="h-10 w-full" aria-expanded={allIndicators} onClick={() => setAllIndicators((v) => !v)}>
                      {allIndicators ? 'Mostrar só o resumo' : `Ver mais ${hiddenIndicators} ${hiddenIndicators === 1 ? 'indicador' : 'indicadores'}`}
                      <ChevronDown aria-hidden="true" className={cn('transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none', allIndicators && 'rotate-180')} />
                    </Button>
                  </FramePanel>
                ) : null}
                <FrameFooter>
                  <p className="m-0 text-xs text-muted-foreground">
                    Bioimpedância é uma estimativa e varia com hidratação, refeição e horário. As faixas são educativas e não substituem a avaliação de um profissional de saúde.
                  </p>
                </FrameFooter>
              </Frame>
            </div>

            {/* Histórico, mês a mês: cada linha traz a variação desde a avaliação anterior */}
            <Frame>
              <FrameHeader className="flex-row items-center gap-3">
                <IconTile variant="frame" size="sm" aria-hidden="true">
                  <History aria-hidden="true" />
                </IconTile>
                <div className="flex min-w-0 flex-col gap-px">
                  <FrameTitle role="heading" aria-level={2}>Histórico</FrameTitle>
                  <FrameDescription>Toque numa avaliação para ver tudo dela no topo.</FrameDescription>
                </div>
              </FrameHeader>
              {months.map((month, monthIndex) => {
                const open = openMonths[month.key] ?? (monthIndex < 2 || items.length <= 8);
                const weights = month.items.map((item) => item.weightKg).filter((v): v is number => v != null);
                // Peso da primeira à última avaliação do mês (a lista vem da mais recente para a mais antiga).
                const span = weights.length >= 2 ? `${formatNumber(weights[weights.length - 1], 1)} → ${formatNumber(weights[0], 1)} kg` : weights.length === 1 ? `${formatNumber(weights[0], 1)} kg` : null;
                return (
                  <FramePanel key={month.key} className="p-0!">
                    <h3 className="m-0">
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setOpenMonths((state) => ({ ...state, [month.key]: !open }))}
                        className="flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 border-0 bg-transparent px-4 py-2 text-start text-foreground outline-none transition-colors hover:bg-muted/40 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
                      >
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="text-sm font-semibold">{month.label}</span>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {month.items.length === 1 ? '1 avaliação' : `${month.items.length} avaliações`}{span ? ` · peso ${span}` : ''}
                          </span>
                        </span>
                        <ChevronDown aria-hidden="true" className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none', open && 'rotate-180')} />
                      </button>
                    </h3>
                    {open ? (
                      <Timeline value={0} role="list" className="border-t border-border py-1 ps-4 pe-2">
                        {month.items.map((item) => {
                          const at = items.indexOf(item);
                          return (
                            <HistoryRow
                              key={item.id}
                              item={item}
                              before={items[at + 1]}
                              active={item.id === current.id}
                              onOpen={() => openFromHistory(at === 0 ? null : item.id)}
                              onDelete={() => setToDelete(item)}
                            />
                          );
                        })}
                      </Timeline>
                    ) : null}
                  </FramePanel>
                );
              })}
            </Frame>
          </>
        )}
        {data && !failed && !watchOnTop ? watchFrame : null}
      </div>

      <NewReadingDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        patientId={pid}
        onSaved={({ duplicate }) => {
          notify(duplicate ? 'Esta folha já estava registrada.' : 'Avaliação salva.', { type: duplicate ? 'info' : 'success' });
          void load();
        }}
      />

      <TrainerSummarySheet open={trainerOpen} onOpenChange={setTrainerOpen} patientId={pid} />

      <AlertDialog open={!!toDelete} onOpenChange={(open) => { if (!open && !deleting) setToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir esta avaliação?</AlertDialogTitle>
            <AlertDialogDescription>
              {toDelete ? `A avaliação de ${formatDate(toDelete.measuredAt)} sai do histórico e do gráfico. Não dá para desfazer.` : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="lg" disabled={deleting}>Cancelar</AlertDialogCancel>
            <AlertDialogAction variant="destructive" size="lg" disabled={deleting} onClick={() => void remove()}>
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageContainer>
  );
};
