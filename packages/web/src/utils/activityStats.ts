/**
 * activityStats — matemática pura do Activity Widget (Health Connect).
 * SEM React/DFS nativo: 100% testável em unidade (vitest node).
 *
 * Contrato de dados: o bridge nativo devolve dias com passos (u), kcal (energia
 * total do dia) e km (distância já convertida). Toda formatação/agregação da UI
 * passa por aqui — o componente só desenha o que estas funções calculam.
 */

export interface ActivityDay {
  /** YYYY-MM-DD (local do aparelho) */
  date: string;
  steps: number;
  kcal: number;
  /** true quando kcal veio do FALLBACK TotalCaloriesBurned (Samsung Health não publica
   *  caloria ativa no HC) — inclui metabolismo basal; a UI rotula "total do dia". */
  kcalIsTotal?: boolean;
  km: number;
  /** true quando a distância foi ESTIMADA pelos passos (ver normalizeDays) — a UI mostra "≈". */
  kmEstimated?: boolean;
  /** FR média do dia (bpm) — 0 se sem dado */
  hrAvg?: number;
  /** FR máxima do dia (bpm) — 0 se sem dado */
  hrMax?: number;
  /** FC de REPOUSO do dia (percentil 10 das amostras) — 0 se sem dado */
  hrRest?: number;
  /** Minutos de exercício formal (esteira, corrida, etc) */
  exerciseMin?: number;
  /** Minutos DORMIDOS atribuídos ao dia (noite que TERMINOU nesse dia — "ontem à noite").
   *  0 = sem dado (relógio/app não escreve sono no HC) — NÃO significa "não dormiu". */
  sleepMin?: number;
}

export type ActivityRange = 'today' | '7d' | '30d';

export const STEPS_GOAL = 8000;

/** Metros → km com 2 casas (Health Connect DISTANCE vem em metros/Length). */
export const metersToKm = (meters: number): number => Math.round((meters / 1000) * 100) / 100;

/** Média de um campo NUMÉRICO dos últimos N dias (incluindo hoje), ignorando dias ausentes. */
const avg = (days: ActivityDay[], key: 'steps' | 'kcal' | 'km', n: number): number => {
  const slice = days.slice(0, n);
  if (!slice.length) return 0;
  return slice.reduce((a, d) => a + (d[key] || 0), 0) / slice.length;
};

export interface ActivitySummary {
  /** Métrica principal legada do período (hoje = valor do dia; 7d/30d = média/dia). */
  steps: number;
  kcal: number;
  /** true se ALGUM dia contabilizado usa kcal TOTAL (fallback Samsung) — o rótulo
   *  do período precisa ser honesto (média mistura ativas + totais). */
  kcalIsTotal: boolean;
  km: number;
  /** true se algum dia do período teve a distância estimada pelos passos. */
  kmEstimated: boolean;
  /** Totais do período selecionado. */
  totalSteps: number;
  totalKcal: number;
  totalKm: number;
  /** Médias do período selecionado. */
  avgSteps: number;
  avgKcal: number;
  avgKm: number;
  /** FR média (bpm) do período */
  hrAvg: number;
  /** FR máxima (bpm) do período */
  hrMax: number;
  /** FC de REPOUSO aproximada (percentil baixo das amostras — a média simples sai
   *  enviesada p/ cima porque o aparelho só grava FC durante atividade/treino). */
  hrRest: number;
  /** Minutos de exercício: hoje = valor do dia; 7d/30d = TOTAL do período (média/dia
   *  era rótulo mentiroso: "14min" era 98min÷7 — incoerente com passos/km que são totais). */
  exerciseMin: number;
  /** Total de exercício do período (soma bruta — hoje = exerciseMin). */
  totalExercise: number;
  /** Sono (min): hoje = última noite; períodos = MÉDIA por noite (só noites com dado). */
  sleepMin: number;
  /** Série p/ o sparkline (mais antigo → mais recente), já recortada ao range.
   *  kcal/km por dia alimentam o DETALHE ao tocar numa barra (gráfico interativo). */
  series: { date: string; steps: number; kcal: number; kcalIsTotal: boolean; km: number; sleepMin: number }[];
  daysCounted: number;
  goalRatio: number;
}

/** Resumo do range a partir da série de dias (esperada em ordem DESC — mais recente primeiro). */
export const summarize = (days: ActivityDay[], range: ActivityRange): ActivitySummary => {
  if (!days.length) {
    return { steps: 0, kcal: 0, kcalIsTotal: false, km: 0, kmEstimated: false, totalSteps: 0, totalKcal: 0, totalKm: 0, avgSteps: 0, avgKcal: 0, avgKm: 0, hrAvg: 0, hrMax: 0, hrRest: 0, exerciseMin: 0, totalExercise: 0, sleepMin: 0, series: [], daysCounted: 0, goalRatio: 0 };
  }
  if (range === 'today') {
    const d = days[0];
    return {
      steps: d.steps, kcal: d.kcal, kcalIsTotal: d.kcal > 0 && !!d.kcalIsTotal, km: d.km, kmEstimated: !!d.kmEstimated,
      totalSteps: d.steps, totalKcal: d.kcal, totalKm: d.km,
      avgSteps: d.steps, avgKcal: d.kcal, avgKm: d.km,
      hrAvg: d.hrAvg ?? 0, hrMax: d.hrMax ?? 0, hrRest: d.hrRest ?? 0,
      exerciseMin: d.exerciseMin ?? 0, totalExercise: d.exerciseMin ?? 0,
      sleepMin: d.sleepMin ?? 0,
      series: [{ date: d.date, steps: d.steps, kcal: d.kcal, kcalIsTotal: !!d.kcalIsTotal, km: d.km, sleepMin: d.sleepMin ?? 0 }],
      daysCounted: 1,
      goalRatio: Math.min(1, d.steps / STEPS_GOAL),
    };
  }
  const n = range === '7d' ? 7 : 30;
  const slice = days.slice(0, n);
  const hrDays = slice.filter((d) => (d.hrAvg ?? 0) > 0);
  const hrRestDays = slice.filter((d) => (d.hrRest ?? 0) > 0);
  // Sono: média só nas noites COM dado (0 = sem registro, não "não dormiu")
  const sleepNights = slice.filter((d) => (d.sleepMin ?? 0) > 0);
  const totalSteps = slice.reduce((a, d) => a + d.steps, 0);
  const totalKcal = slice.reduce((a, d) => a + d.kcal, 0);
  const totalKm = Math.round(slice.reduce((a, d) => a + d.km, 0) * 10) / 10;
  const totalExercise = Math.round(slice.reduce((t, d) => t + (d.exerciseMin ?? 0), 0));
  const avgSteps = Math.round(avg(days, 'steps', n));
  const avgKcal = Math.round(avg(days, 'kcal', n));
  const avgKm = Math.round(avg(days, 'km', n) * 10) / 10;
  return {
    steps: avgSteps,
    kcal: avgKcal,
    // Período: rótulo honesto se QUALQUER dia com kcal caiu no fallback total
    // (Samsung) — a média mistura semânticas e o usuário merece saber.
    kcalIsTotal: slice.some((d) => d.kcal > 0 && !!d.kcalIsTotal),
    km: avgKm,
    kmEstimated: slice.some((d) => !!d.kmEstimated),
    totalSteps,
    totalKcal,
    totalKm,
    avgSteps,
    avgKcal,
    avgKm,
    hrAvg: hrDays.length ? Math.round(hrDays.reduce((t, d) => t + (d.hrAvg ?? 0), 0) / hrDays.length) : 0,
    hrMax: slice.reduce((m, d) => Math.max(m, d.hrMax ?? 0), 0),
    // Repouso: média dos percentis diários (fallback: média simples se o bridge não mandou)
    hrRest: hrRestDays.length
      ? Math.round(hrRestDays.reduce((t, d) => t + (d.hrRest ?? 0), 0) / hrRestDays.length)
      : hrDays.length ? Math.round(hrDays.reduce((t, d) => t + (d.hrAvg ?? 0), 0) / hrDays.length) : 0,
    exerciseMin: totalExercise, // períodos mostram o TOTAL (consistente com passos/km)
    totalExercise,
    sleepMin: sleepNights.length ? Math.round(sleepNights.reduce((t, d) => t + (d.sleepMin ?? 0), 0) / sleepNights.length) : 0,
    series: [...slice].reverse().map((d) => ({ date: d.date, steps: d.steps, kcal: d.kcal, kcalIsTotal: !!d.kcalIsTotal, km: d.km, sleepMin: d.sleepMin ?? 0 })),
    daysCounted: slice.length,
    goalRatio: Math.min(1, avgSteps / STEPS_GOAL),
  };
};

/** 8432 → "8.432"; 12450 → "12,4 mil" (compacto acima de 10k p/ caber no mobile). */
export const fmtSteps = (steps: number): string =>
  steps >= 10000
    ? `${(steps / 1000).toFixed(1).replace('.', ',').replace(',0', '')} mil`
    : Math.round(steps).toLocaleString('pt-BR');

/** 5.42 → "5,4 km" (1 casa; a unidade acompanha no rótulo quando o card já diz "km"). */
export const fmtKm = (km: number): string => km.toFixed(1).replace('.', ',').replace(',0', ',0');

export const fmtKcal = (kcal: number): string => Math.round(kcal).toLocaleString('pt-BR');

/** 440 → "7h20" · 480 → "8h" · 95 → "1h35" (minutos → horas dormidas, linguagem Fitbit). */
export const fmtSleep = (minutes: number): string => {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`;
};

/** Altura relativa (0..1) da barra do sparkline p/ o valor, com mínimo visível. */
export const barHeight = (value: number, max: number): number =>
  max <= 0 ? 0 : Math.max(0.08, Math.min(1, value / max));

/**
 * Contexto da semana do último exame (Onda 2 — "Dashboard sábio"):
 * média de atividade na janela [exame-6d, exame]. Só retorna se houver >=3 dias
 * com dados nessa janela — sem dados suficientes, NADA aparece (nada inventado).
 */
export const weekOfExam = (days: ActivityDay[], examDate: string): { avgSteps: number; avgKcal: number; kcalIsTotal: boolean; avgKm: number; daysCounted: number } | null => {
  const end = new Date(`${examDate}T12:00:00`);
  if (Number.isNaN(end.getTime())) return null;
  const start = new Date(end.getTime() - 6 * 86400000);
  const inWindow = days.filter((d) => {
    const t = new Date(`${d.date}T12:00:00`).getTime();
    return !Number.isNaN(t) && t >= start.getTime() && t <= end.getTime();
  });
  if (inWindow.length < 3) return null;
  const avg = (k: 'steps' | 'kcal' | 'km') => inWindow.reduce((a, d) => a + d[k], 0) / inWindow.length;
  return { avgSteps: Math.round(avg('steps')), avgKcal: Math.round(avg('kcal')), kcalIsTotal: inWindow.some((d) => d.kcal > 0 && !!d.kcalIsTotal), avgKm: Math.round(avg('km') * 10) / 10, daysCounted: inWindow.length };
};

/** Passada média de adulto (~0,76 m) — a mesma conta que os apps de saúde usam sem altura. */
export const STRIDE_KM = 0.000762;

/**
 * Distância do dia. O Samsung Health grava PASSOS o dia inteiro no Health Connect, mas DISTÂNCIA
 * só nos treinos registrados — o card ficava parado em "1,2 km" (a caminhada da manhã) enquanto os
 * passos subiam (reporte do dono 30/11/26). Quando a distância gravada é menos de 60% do que os
 * passos dão, usa a estimativa pelos passos e marca como estimada; senão fica a gravada (GPS/relógio).
 */
export const resolveKm = (steps: number, km: number): { km: number; estimated: boolean } => {
  const fromSteps = steps * STRIDE_KM;
  if (steps >= 300 && km < fromSteps * 0.6) return { km: Math.round(fromSteps * 100) / 100, estimated: true };
  return { km, estimated: false };
};

/** Normaliza o payload cru do bridge p/ ActivityDay[] (ORDENA desc + dedup por data). */
export const normalizeDays = (raw: Array<Partial<ActivityDay>>): ActivityDay[] => {
  const byDate = new Map<string, ActivityDay>();
  for (const r of raw) {
    if (!r?.date) continue;
    const steps = Math.max(0, Math.round(Number(r.steps ?? 0)));
    // Bridge já envia KM (não metros) — NÃO converter (bug: metersToKm dividia por 1000)
    const dist = resolveKm(steps, Math.max(0, Number(r.km ?? 0)));
    byDate.set(r.date, {
      date: r.date,
      steps,
      kcal: Math.max(0, Number(r.kcal ?? 0)),
      // Flag do fallback (Samsung): só faz sentido acompanhando um valor > 0
      kcalIsTotal: Number(r.kcal ?? 0) > 0 && !!r.kcalIsTotal,
      km: dist.km,
      kmEstimated: dist.estimated,
      hrAvg: Math.max(0, Math.round(Number(r.hrAvg ?? 0))),
      hrMax: Math.max(0, Math.round(Number(r.hrMax ?? 0))),
      hrRest: Math.max(0, Math.round(Number(r.hrRest ?? 0))),
      exerciseMin: Math.max(0, Math.round(Number(r.exerciseMin ?? 0))),
      sleepMin: Math.max(0, Math.round(Number(r.sleepMin ?? 0))),
    });
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
};
