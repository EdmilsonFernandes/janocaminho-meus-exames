import { useState } from 'react';
import { Card, CardContent, Box, Stack, Typography, Tooltip as MuiTooltip, ToggleButton, ToggleButtonGroup, useMediaQuery, useTheme } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceArea, ReferenceLine } from 'recharts';
import { displayStatus } from '../utils/examStatus';
import { ExplainButton } from './ExplainItem';
import { UnitLabel } from './UnitLabel';
import { Flag } from './Flag';
import { RADIUS, tealText } from '../theme';
import { prettyName } from '../utils/prettyName';
import { goalRangeText, withinGoal, withinRef, dualStatusText, hasMixedMethods, lineBreakFlags } from '../utils/clinicalGoals';
import { TodayMarker } from './charts/TodayMarker';
import { LAB_STALE_AFTER_DAYS, planTodayAxis } from './charts/recency';
import type { ClinicalGoalView } from '@meus-exames/shared';
import type { Theme } from '@mui/material/styles';
import type { TimeSeriesByName as TS } from '@meus-exames/shared';

/**
 * TrendsChart — card de tendência de um marcador (primitiva compartilhada).
 *
 * Dedup do gráfico de Tendências, que era ~80% copy-paste entre pages/Trends.tsx
 * (paciente) e components/doctors/DoctorTrends.tsx (médico). Ambos buscam o `ts`
 * (TimeSeriesByName) à sua maneira e renderizam <TrendsChart ts={ts} />.
 *
 * Contém: regressão linear (predict), variação %, tooltip premium, header empilhado
 * (valor → tendência → última data → referência), gráfico recharts responsivo (minWidth:0,
 * sem margin negativa → nunca sangra nem corta), previsão de sair da faixa, histórico.
 *
 * Puro: sem fetch, sem hooks de app (react-admin/patient-context). Só recebe `ts` e,
 * opcionalmente, a META CLÍNICA vigente do analito (E2.4 — camada 2): banda tracejada
 * COBRE + legenda de 2 entradas, SEMPRE além da régua do laboratório (nunca substitui;
 * isAbnormal/flag seguem intocados — camada 4).
 */

/** Meta clínica p/ desenho da banda (subconjunto da ClinicalGoalView). */
export interface TrendsGoalBand {
  targetLow: number | null;
  targetHigh: number | null;
  unit?: string | null;
  setBy?: string;
  justification?: string;
  source?: string | null;
  validFrom?: string;
}

/** Cobre da marca (DESIGN_SYSTEM) — cor da meta clínica, distinta do teal e do verde da régua. */
const GOAL_COLOR = '#d4a574';
const fmtNum = (n: number | null | undefined) => n == null ? '—' : String(Number(n.toFixed(4))).replace('.', ',');
/** Limite de faixa em pt-BR premium: 57.11→"57,11", 15.8→"15,8", 12→"12" (sem zeros à toa). */
const fmtRef = (n: number | null | undefined) => n == null ? '—' : n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const fmt2 = (d?: string | null) => (d ? new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : 's/d');
const fmt4 = (d?: string | null) => (d ? new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : 's/d');

/** Eixo Y com degraus "redondos" (1·2·2,5·5 × 10ⁿ) cobrindo dados + faixa + meta:
 *  130/210/290/370/450 virava 100/200/300/400/500 — leitura de relance, espaçamento regular. */
export const niceTicks = (lo: number, hi: number, target = 5): { domain: [number, number]; ticks: number[] } => {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { domain: [0, 1], ticks: [0, 1] };
  if (hi === lo) { const pad = Math.abs(hi) * 0.1 || 1; lo -= pad; hi += pad; }
  const raw = (hi - lo) / Math.max(1, target - 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((st) => st >= raw) ?? 10 * mag;
  const start = Math.floor(lo / step) * step;
  const end = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step / 1e6; v += step) ticks.push(Number(v.toFixed(10)));
  return { domain: [start, end], ticks };
};

/** Selo "💊 Nome" no topo da linha do marco (SVG puro — vive dentro do recharts). */
const MarkerBadge = ({ viewBox, text, row, dark }: { viewBox?: { x?: number; y?: number }; text: string; row: number; dark: boolean }) => {
  if (!viewBox || viewBox.x == null || viewBox.y == null) return null;
  const label = `💊 ${text.length > 18 ? `${text.slice(0, 17)}…` : text}`;
  const w = Math.round(label.length * 6.4 + 16);
  const y = viewBox.y - 24 - row * 22;
  return (
    <g pointerEvents="none">
      <rect x={viewBox.x - w / 2} y={y} width={w} height={20} rx={10} fill={dark ? '#2a2118' : '#fff8f0'} stroke={GOAL_COLOR} strokeOpacity={0.8} />
      <text x={viewBox.x} y={y + 14} textAnchor="middle" fontSize={11} fontWeight={700} fill={dark ? '#e0bc97' : '#8a6240'}>{label}</text>
    </g>
  );
};

/** "[Hormônio] Durateston" → "Durateston" (rótulo cru do cadastro de medicação). */
export const cleanMarkerLabel = (l: string) => l.replace(/^\s*\[[^\]]*\]\s*/, '').trim() || l;

/** Marcos de tratamento sobre a curva (lote ReUI — chart-6): "início de remédio" no
 *  dia em que a medicação começou. A promessa "vi o efeito do tratamento" vira visível. */
export interface TrendMarker { date: string; label: string }

/**
 * `todayMarker` (DESLIGADO por padrão — o portal do médico não muda): assinatura de tempo
 * do paciente. Com eixo de tempo e "hoje" cabendo sem esmagar os dados, desenha a linha
 * vertical "hoje" (a mesma do Radar); e a "Última medição" passa a dizer HÁ QUANTO TEMPO
 * foi, marcando quando pode estar desatualizada (> 12 meses, régua do servidor).
 */
export const TrendsChart = ({ ts, action, goal, markers, todayMarker = false }: { ts: TS; action?: React.ReactNode; goal?: TrendsGoalBand | null; markers?: TrendMarker[]; todayMarker?: boolean }) => {
  const theme = useTheme<Theme>();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const tealMain = theme.palette.primary.main;
  // CONTRATO item 4 (maquete chart-6): janela da série — 6M/12M/Tudo. Padrão 12M
  // (foco no que importa); "Tudo" devolve o comportamento antigo (série completa).
  const [win, setWin] = useState<'6m' | '12m' | 'all'>('12m');
  // "Hoje" da linha vertical, fixado na montagem (o domínio do eixo não muda a cada render).
  const [todayMs] = useState(() => Date.now());
  const winMs = win === '6m' ? 183 * 86400e3 : win === '12m' ? 365 * 86400e3 : Infinity;
  const winStart = Date.now() - winMs;
  // Quem passa `action` (portal médico) traz o PRÓPRIO seletor de período e já entrega a série
  // recortada — aqui a janela interna fica em "Tudo" e o segmentado interno não aparece.
  const ownWindow = !action;
  const inWin = (p: any) => !ownWindow || win === 'all' || !p.performedAt || new Date(p.performedAt).getTime() >= winStart;
  // 28/09 bug bash (dark): shades `.dark` de palette CUSTOM (BRAND) não flipam no dark do
  // MUI — error.dark/info.dark/success.dark = darken(main,30%) nos DOIS modos → ~2:1 sobre
  // paper escuro (valor grande, tendência e "estável" ficavam invisíveis no dark).
  // TEXTO ganha tom claro no dark; light inalterado. BG/borda seguem nos tons originais.
  const isDark = theme.palette.mode === 'dark';
  const errText = isDark ? '#f87171' : theme.palette.error.dark;
  const infoText = isDark ? '#7dd3fc' : theme.palette.info.dark;
  const okText = isDark ? '#6ee7b7' : theme.palette.success.dark;
  const titleText = tealText(theme.palette.mode);

  // REFERÊNCIA UNIFICADA do gráfico (feedback do dono): pontos de labs diferentes podem ter
  // faixas próprias (ex.: hemoglobina 12–15.8 num exame, 13–16.5 noutro). Uma faixa única na
  // tela = MEDIANA dos limits dos pontos (mediana > média: imune a outlier tipo refHigh=0.03
  // de extração ruim). Se todos os pontos têm a mesma faixa, mediana == ela mesma (comportamento
  // antigo preservado). `refMerged=true` → label avisa que é faixa média dos exames.
  const pointRanges = (ts.points ?? []).filter((p) => p.refLow != null && p.refHigh != null && (p.refHigh as number) > (p.refLow as number));
  const distinctRanges = new Set(pointRanges.map((p) => `${p.refLow}|${p.refHigh}`));
  const median = (arr: number[]) => { const s = [...arr].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const uniLow = pointRanges.length ? median(pointRanges.map((p) => p.refLow as number)) : ts.refLow;
  const uniHigh = pointRanges.length ? median(pointRanges.map((p) => p.refHigh as number)) : ts.refHigh;
  const refMerged = distinctRanges.size > 1;

  // META CLÍNICA (E2.4): banda só com os DOIS limites (meia-banda não é desenhável no
  // ReferenceArea); chip/legenda/tooltip cobrem o resto. Domínio do eixo inclui a meta.
  const gLow = goal?.targetLow ?? null;
  const gHigh = goal?.targetHigh ?? null;
  const goalBandBoth = gLow != null && gHigh != null;
  const lastVal = (ts.points ?? []).length ? (ts.points ?? [])[(ts.points ?? []).length - 1].valueNumeric : null;
  const lastGoalStatus = dualStatusText(withinGoal(lastVal, goal ?? null), withinRef(lastVal, uniLow, uniHigh));

  // E2.5 — MÉTODOS DIFERENTES: não compara. A linha "pula" o ponto cujo método difere do
  // anterior (valor=null abre gap; connectNulls=false por padrão no recharts); os pontos
  // continuam visíveis pela série paralela "valorDot" (stroke none, só dots).
  const methodList = (ts.points ?? []).map((p) => ({ method: (p as { method?: string | null }).method ?? null }));
  const mixedMethods = hasMixedMethods(methodList);
  const breaks = lineBreakFlags(methodList);
  // EIXO LINEAR NO TEMPO (pedido do dono 30/10, padrão dos line-charts ReUI chart-4/26): o XAxis
  // categórico deixava 3 exames de 2024 e 1 de 2026 equidistantes. Com todos os pontos datados,
  // o eixo vira numérico (timestamp) e a distância horizontal é proporcional ao tempo real entre
  // coletas — anos "vazios" aparecem como vazio. Algum ponto sem data → cai no eixo antigo.
  const allDated = (ts.points ?? []).length >= 2 && (ts.points ?? []).every((p) => !!p.performedAt);
  // CONTRATO item 4 (ghost line — maquete chart-6/52): série do ANO ANTERIOR
  // alinhada por mês civil, plotada em cinza tracejado. Só quando há dados de
  // ambos os anos (nunca linha fantasma sem dado real).
  const prevYearData = (ts.points ?? []).filter((p) => {
    if (!p.performedAt) return false;
    const t = new Date(p.performedAt).getTime();
    return t >= winStart - winMs && t < winStart; // janela anterior
  });
  const hasGhost = ownWindow && prevYearData.length >= 2 && win !== 'all';

  const data = (ts.points ?? []).filter(inWin).map((p, i) => ({
    t: p.performedAt ? new Date(p.performedAt).getTime() : i,
    name: p.performedAt ? new Date(p.performedAt).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: isMobile ? '2-digit' : 'numeric' }) : 's/d',
    valor: breaks[i] ? null : p.valueNumeric,
    valorDot: p.valueNumeric, flag: p.flag, title: p.title,
    // ghost: valor do mesmo mês civil no período anterior (null se não há)
    ghost: hasGhost ? (() => {
      if (!p.performedAt) return null;
      const cur = new Date(p.performedAt);
      const targetMonth = cur.getMonth();
      const targetYear = cur.getFullYear() - 1;
      const match = prevYearData.find((pp) => {
        if (!pp.performedAt) return false;
        const pd = new Date(pp.performedAt);
        return pd.getMonth() === targetMonth && pd.getFullYear() === targetYear;
      });
      return match ? match.valueNumeric : null;
    })() : null,
  }));
  // LINHA "HOJE" (opcional): só no eixo de tempo e só se o vazio último ponto → hoje não
  // esmagar a série (senão fica o texto de recência no cabeçalho).
  const todayPlan = todayMarker && allDated && data.length >= 2 ? planTodayAxis(data[0].t, data[data.length - 1].t, todayMs) : null;
  const showToday = !!todayPlan?.show;
  const fmtTick = (t: number) => new Date(t).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }).replace(' de ', '/').replace('.', '');

  const TooltipBox = ({ active, payload }: any) => {    if (!active || !payload?.length) return null;
    const d = payload[0].payload;
    return (
      <Box sx={{ bgcolor: alpha(theme.palette.background.paper, 0.92), color: theme.palette.text.primary, p: 1.25, borderRadius: '12px', boxShadow: theme.shadows[4], minWidth: 120, border: `1px solid ${theme.palette.divider}` }}>
        <Box sx={{ fontWeight: 700, fontSize: 12, opacity: 0.8 }}>{d.name}</Box>
        <Box sx={{ fontSize: 19, fontWeight: 800 }}>{fmtNum(d.valor)} {ts.unit ? <UnitLabel unit={ts.unit} fontSize="1.19rem" /> : null}</Box>
        {(() => {
          // Classifica contra a faixa UNIFICADA (a mesma do header) — nunca contra a faixa do
          // próprio ponto (mandato 2026-08-18: UMA faixa classifica a série inteira).
          const s = displayStatus(d.flag as string, d.name, uniLow, uniHigh, d.valor as number | undefined);
          if (s.tone === 'normal') return null;
          const color = s.tone === 'atencao' || s.tone === 'critico' ? theme.palette.error.light : alpha(theme.palette.text.primary, 0.7);
          const arrow = (uniHigh != null && (d.valor as number) > uniHigh) || (uniLow != null && (d.valor as number) < uniLow) ? '⚠ ' : '';
          return <Box sx={{ color, fontSize: 12, fontWeight: 700 }}>{arrow}{s.label}</Box>;
        })()}
      </Box>
    );
  };

  /** Dot colorido por flag — compartilhado pela linha principal (sem métodos mistos) e
   *  pela série só-de-dots (E2.5: pontos isolados quando o método muda entre coletas). */
  const renderFlagDot = (props: any) => {
    const { cx, cy, payload } = props;
    if (cx == null || cy == null || !payload) return <g key={props.key} />;
    const v = (payload.valor ?? payload.valorDot) as number;
    const flag = payload.flag as string;
    const isHigh = flag === 'HIGH' || (uniHigh != null && v > uniHigh);
    const isLow = flag === 'LOW' || (uniLow != null && v < uniLow);
    const color = isHigh ? '#fb923c' : isLow ? '#60a5fa' : tealMain;
    const r = isHigh || isLow ? 6 : 4.5; // alterados = maiores (destaque visual)
    return (
      <g key={props.key}>
        {(isHigh || isLow) && <circle cx={cx} cy={cy} r={r + 3} fill={color} fillOpacity={0.18} />}
        <circle cx={cx} cy={cy} r={r} fill={color} stroke={theme.palette.background.paper} strokeWidth={1.5} />
      </g>
    );
  };

  // Regressão linear simples p/ indicar direção da tendência.
  let predict: { dir: string; months?: number } | null = null;
  const pts = ts.points ?? [];
  if (pts.length >= 2) {
    const t0 = new Date(pts[0].performedAt ?? Date.now()).getTime();
    const xs = pts.map((p) => (new Date(p.performedAt ?? Date.now()).getTime() - t0) / 86400000);
    const ys = pts.map((p) => p.valueNumeric);
    const n = xs.length, sx = xs.reduce((a, b) => a + b, 0), sy = ys.reduce((a, b) => a + b, 0);
    const sxy = xs.reduce((a, _, i) => a + xs[i] * ys[i], 0), sxx = xs.reduce((a, x) => a + x * x, 0);
    const denom = n * sxx - sx * sx;
    const slope = denom !== 0 ? (n * sxy - sx * sy) / denom : 0;
    if (Math.abs(slope) < 0.0001) { predict = { dir: 'stable' }; }
    else {
      const intercept = (sy - slope * sx) / n;
      const dir = slope > 0 ? 'up' : 'down';
      const ref = dir === 'up' ? uniHigh : uniLow;
      if (ref != null && slope !== 0) {
        const daysExit = (ref - intercept) / slope;
        const daysFromNow = daysExit - xs[xs.length - 1];
        if (daysFromNow > 0 && daysFromNow <= 1825) predict = { dir, months: Math.round(daysFromNow / 30) };
        else predict = { dir };
      } else predict = { dir };
    }
  }

  const lastPt = pts[pts.length - 1];
  // MAGNITUDE como delta absoluto (sem seta/% própria): o % primeiro→último exibia seta
  // OPOSTA à da regressão no mesmo card (↑105% vs ↓queda — bug de confiança clínica
  // reportado 2026-08-19). Direção é UMA só: o veredito da regressão abaixo.
  // Cor do número = SITUAÇÃO ATUAL (dentro ou fora da faixa), não a direção da reta. Antes um
  // valor que já tinha voltado à faixa aparecia vermelho só porque a tendência era de alta
  // (falsa urgência); e subir nem sempre é ruim (HDL).
  const lastV = lastPt?.valueNumeric;
  const lastHigh = !!lastPt && ((lastPt as any).flag === 'HIGH' || (uniHigh != null && lastV != null && lastV > uniHigh));
  const lastLow = !!lastPt && !lastHigh && ((lastPt as any).flag === 'LOW' || (uniLow != null && lastV != null && lastV < uniLow));

  // Eixo Y: dados da janela + faixa + meta, em degraus redondos (domínio fixo → a banda da
  // faixa e a meta nunca são descartadas pelo recharts, mesmo fora dos dados).
  const yVals = [
    ...data.map((d) => d.valorDot).filter((v): v is number => typeof v === 'number' && Number.isFinite(v)),
    ...[uniLow, uniHigh, gLow, gHigh].filter((v): v is number => v != null && Number.isFinite(v)),
  ];
  const yScale = yVals.length ? niceTicks(Math.min(...yVals), Math.max(...yVals), isMobile ? 4 : 5) : { domain: ['auto', 'auto'] as any, ticks: undefined as number[] | undefined };

  // Marcos de tratamento DENTRO do eixo de tempo visível (fora dele não há onde desenhar).
  const xStart = data.length ? data[0].t : 0;
  const xEnd = data.length ? (showToday && todayPlan?.domainEnd != null ? todayPlan.domainEnd : data[data.length - 1].t) : 0;
  const chartMarkers = allDated
    ? (markers ?? [])
      .map((m) => ({ t: new Date(m.date).getTime(), label: cleanMarkerLabel(m.label) }))
      .filter((m) => Number.isFinite(m.t) && m.t >= xStart && m.t <= xEnd)
      .slice(0, 4)
    : [];

  return (
    <Card sx={{ borderRadius: RADIUS.sectionCard }}><CardContent sx={{ p: { xs: 1.5, md: 3 } }}>
      {/* LINHA 1 — nome + ajuda à esquerda; período (6M|12M|Tudo) à direita, na MESMA altura
          do título (redesign 30/11: o segmentado solto acima do gráfico custava ~45px).
          `action` (portal médico) ocupa esse lugar com o período dele. */}
      <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mb: 0.75, minWidth: 0 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 800, color: titleText, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{prettyName(ts.nameCanonical)}</Typography>
        <ExplainButton name={ts.nameCanonical} nameCanonical={ts.nameCanonical} />
        <Box sx={{ ml: 'auto', flexShrink: 0 }}>
          {action ?? (
            <ToggleButtonGroup
              exclusive size="small" value={win} aria-label="Período do gráfico"
              onChange={(_, v: '6m' | '12m' | 'all' | null) => { if (v) setWin(v); }}
              sx={{
                bgcolor: isDark ? 'rgba(255,255,255,.05)' : '#f1f5f5', borderRadius: '999px', p: '3px', gap: '2px',
                '& .MuiToggleButton-root': {
                  border: 0, borderRadius: '999px !important', px: { xs: 1.25, sm: 1.6 }, minHeight: { xs: 38, sm: 32 }, minWidth: 44,
                  fontSize: 12.5, fontWeight: 800, textTransform: 'none', color: 'text.secondary',
                  '&.Mui-selected, &.Mui-selected:hover': { bgcolor: 'primary.main', color: '#fff' },
                },
              }}
            >
              <ToggleButton value="6m">6M</ToggleButton>
              <ToggleButton value="12m">12M</ToggleButton>
              <ToggleButton value="all">Tudo</ToggleButton>
            </ToggleButtonGroup>
          )}
        </Box>
      </Stack>

      {/* LINHA 2 — KPI: valor + unidade UMA vez + selo de situação (texto, nunca só cor);
          à direita, as datas num chip discreto (todo dado diz de quando é). */}
      {(() => {
        const prevPt = pts.length >= 2 ? pts[pts.length - 2] : null;
        const lv = lastPt?.valueNumeric ?? null;
        const pv = prevPt?.valueNumeric ?? null;
        const faixa = uniLow != null || uniHigh != null;
        const inRange = (v: number) => (uniLow == null || v >= uniLow) && (uniHigh == null || v <= uniHigh);
        const lastIn = faixa && lv != null ? inRange(lv) : null;
        const prevIn = faixa && pv != null ? inRange(pv) : null;
        const side = lastHigh ? 'acima' : lastLow ? 'abaixo' : null;
        const status = lastIn == null ? null
          : lastIn && prevIn === false ? { txt: 'Voltou para a faixa', tone: 'ok' as const }
          : lastIn ? { txt: prevIn ? 'Estável na faixa' : 'Na faixa', tone: 'ok' as const }
          : prevIn ? { txt: `Saiu da faixa — ${side ?? 'fora'}`, tone: 'warn' as const }
          : { txt: side ? `${side === 'acima' ? 'Acima' : 'Abaixo'} da faixa` : 'Fora da faixa', tone: 'warn' as const };
        const warnText = isDark ? '#fbbf24' : '#b45309';
        const delta = lv != null && pv != null ? lv - pv : null;
        const pct = delta != null && pv ? (delta / Math.abs(pv)) * 100 : null;
        const stale = lastPt?.performedAt ? (todayMs - new Date(lastPt.performedAt).getTime()) / 86400e3 > LAB_STALE_AFTER_DAYS : false;
        return (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', columnGap: 2, rowGap: 1, mb: 1.25, minWidth: 0 }}>
            <Box sx={{ minWidth: 0 }}>
              <Stack direction="row" alignItems="center" spacing={1.25} useFlexGap flexWrap="wrap">
                <Typography sx={{ fontSize: { xs: 30, md: 34 }, fontWeight: 800, lineHeight: 1.05, letterSpacing: '-0.02em', color: lastHigh ? errText : lastLow ? infoText : 'text.primary' }}>
                  {fmtNum(lv)}{' '}
                  {ts.unit ? <Box component="span" sx={{ fontSize: '0.6em', fontWeight: 600, color: 'text.secondary' }}><UnitLabel unit={ts.unit} /></Box> : null}
                </Typography>
                {status && (
                  <Box component="span" sx={{
                    display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1.1, py: 0.35, borderRadius: '999px', fontSize: 12.5, fontWeight: 800,
                    color: status.tone === 'ok' ? okText : warnText,
                    bgcolor: alpha(status.tone === 'ok' ? theme.palette.success.main : '#f59e0b', isDark ? 0.16 : 0.1),
                    border: '1px solid', borderColor: alpha(status.tone === 'ok' ? theme.palette.success.main : '#f59e0b', 0.35),
                  }}>
                    {status.tone === 'ok' ? '✓' : '!'} {status.txt}
                  </Box>
                )}
              </Stack>
              {delta != null && delta !== 0 && (
                <Typography sx={{ mt: 0.5, fontSize: 13.5, color: 'text.secondary', fontWeight: 600 }}>
                  <Box component="span" sx={{ fontWeight: 800, color: 'text.primary' }}>
                    {delta > 0 ? '↑ +' : '↓ −'}{fmtNum(Math.abs(delta))}{pct != null ? ` (${delta > 0 ? '+' : '−'}${Math.abs(pct).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%)` : ''}
                  </Box>{' '}vs anterior
                </Typography>
              )}
              {delta === 0 && <Typography sx={{ mt: 0.5, fontSize: 13.5, color: 'text.secondary', fontWeight: 600 }}>= igual ao anterior</Typography>}
            </Box>
            {lastPt && (
              <Box component="span" sx={{
                display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.75, px: 1.25, py: 0.5, borderRadius: '10px',
                fontSize: 12.5, fontWeight: 600, color: 'text.secondary', bgcolor: isDark ? 'rgba(255,255,255,.05)' : '#f1f5f5',
              }}>
                <span>Última: <strong style={{ color: stale ? warnText : undefined }}>{fmt4(lastPt.performedAt)}</strong>{stale ? ' · pode estar desatualizada' : ''}</span>
                {prevPt && pv != null && <span aria-hidden>·</span>}
                {prevPt && pv != null && <span title={`Exame anterior em ${fmt4(prevPt.performedAt)}`}>Anterior: <strong>{fmtNum(pv)}</strong> ({fmt2(prevPt.performedAt)})</span>}
              </Box>
            )}
          </Box>
        );
      })()}

      {/* Gráfico — linha teal + área verde (faixa de referência). Sem margin negativa (não sangra). */}
      <ResponsiveContainer width="100%" height={isMobile ? 240 : 340}>
        <LineChart data={data} margin={{ top: chartMarkers.length ? (chartMarkers.length > 1 ? 52 : 30) : showToday ? 20 : 10, right: isMobile ? 26 : 34, bottom: 10, left: isMobile ? 0 : 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={theme.palette.divider} />
          {allDated ? (
            <XAxis
              dataKey="t" type="number" scale="time" domain={['dataMin', showToday && todayPlan?.domainEnd != null ? todayPlan.domainEnd : 'dataMax']}
              tickFormatter={fmtTick} minTickGap={isMobile ? 28 : 44}
              tick={{ fontSize: isMobile ? 9.5 : 11, fill: theme.palette.text.secondary }} axisLine={{ stroke: theme.palette.divider }}
            />
          ) : (
            <XAxis dataKey="name" minTickGap={isMobile ? 24 : 40} tick={{ fontSize: isMobile ? 9.5 : 11, fill: theme.palette.text.secondary }} axisLine={{ stroke: theme.palette.divider }} />
          )}
          {/* Domínio EXPLÍCITO inclui a faixa de referência E a meta clínica: sem isto o
              recharts 3.x usa [dataMin,dataMax] e DESCARTA o ReferenceArea que ultrapasse
              os dados (a banda verde/cobre simplesmente não renderizava). */}
          <YAxis
            domain={yScale.domain} ticks={yScale.ticks} interval={0} allowDecimals
            tickFormatter={(v: number) => fmtRef(v)} width={isMobile ? 38 : 48}
            tick={{ fontSize: isMobile ? 10 : 12, fill: theme.palette.text.secondary }} axisLine={{ stroke: theme.palette.divider }}
          />
          {/* MARCOS DE TRATAMENTO na linha do tempo (redesign 30/11): linha vertical pontilhada
              cobre no dia em que o remédio começou + selo "💊 Nome" no topo — o paciente vê o
              antes/depois do tratamento na própria curva (antes: chips com colchetes no rodapé). */}
          {chartMarkers.map((m, i) => (
            <ReferenceLine key={`mk-${m.t}-${i}`} x={m.t} stroke={GOAL_COLOR} strokeDasharray="3 4" strokeWidth={1.5} ifOverflow="hidden"
              label={(props: any) => <MarkerBadge viewBox={props?.viewBox} text={m.label} row={i % 2} dark={isDark} />} />
          ))}
          <Tooltip content={<TooltipBox />} />
          {showToday && <TodayMarker x={todayMs} color={tealMain} labelColor={titleText} />}
          {uniLow != null && uniHigh != null && (
            /* ifOverflow="extendDomain": sem isto o recharts 3.x DESCARTA a faixa quando ela
               ultrapassa o domínio dos dados (ex.: Plaquetas 116–238k vs faixa até 450k) —
               a banda simplesmente não renderizava. Extendendo o domínio, o paciente/médico
               vê o quão longe da faixa o valor está (comportamento Apple Health). */
            <ReferenceArea y1={uniLow} y2={uniHigh} fill={theme.palette.success.main} fillOpacity={0.08} ifOverflow="extendDomain" />
          )}
          {/* LINHAS DE LIMITE da faixa (pedido do dono 30/10): a banda a 8% era sutil demais pra
              responder "passou da faixa?" de relance. Os limites viram linhas tracejadas verdes com
              o valor na ponta — e séries com UM limite só (só refHigh ou só refLow), que antes não
              desenhavam NADA, agora mostram a linha. */}
          {uniHigh != null && (
            <ReferenceLine y={uniHigh} stroke={theme.palette.success.main} strokeDasharray="4 4" strokeOpacity={0.55} ifOverflow="extendDomain"
              label={{ value: `máx ${fmtRef(uniHigh)}`, position: 'insideTopRight', fontSize: 10, fill: okText, fontWeight: 700 }} />
          )}
          {uniLow != null && (
            <ReferenceLine y={uniLow} stroke={theme.palette.success.main} strokeDasharray="4 4" strokeOpacity={0.55} ifOverflow="extendDomain"
              label={{ value: `mín ${fmtRef(uniLow)}`, position: 'insideBottomRight', fontSize: 10, fill: okText, fontWeight: 700 }} />
          )}
          {/* META CLÍNICA (E2.4): SEGUNDA banda, tracejada em COBRE — visualmente DISTINTA
              da régua do laboratório (verde sólido). Nunca substitui a banda acima. */}
          {goal && goalBandBoth && (
            <ReferenceArea
              y1={gLow} y2={gHigh} ifOverflow="extendDomain"
              fill={GOAL_COLOR} fillOpacity={0.10}
              stroke={GOAL_COLOR} strokeDasharray="6 4" strokeOpacity={0.75}
            />
          )}
          {/* Dots COLORIDOS por flag (bolinhas dos alterados): HIGH=laranja, LOW=azul, normal=teal.
              O paciente vê a alteração ANTES de ler o número — mesmo padrão do app.
              E2.5: com métodos mistos, a linha principal fica SEM dots (só o traço, com gaps
              onde o método muda); os dots (TODOS os pontos, isolados incluídos) vêm da série
              "valorDot" — sem linha conectando ensaios diferentes. */}
          {/* GHOST LINE (contrato item 4 — chart-6/52): ano anterior em cinza
              tracejado, mesmo mês civil. Só quando há dados de ambos os anos. */}
          {hasGhost && (
            <Line
              type="monotone" dataKey="ghost" stroke="#94a3b8" strokeWidth={1.5}
              strokeDasharray="6 4" dot={{ r: 2.5, fill: '#94a3b8', strokeWidth: 0 }}
              connectNulls isAnimationActive={false} legendType="none"
            />
          )}
          <Line
            type="monotone" dataKey="valor" stroke={tealMain} strokeWidth={3}
            dot={mixedMethods ? false : renderFlagDot}
            activeDot={{ r: 8, stroke: theme.palette.background.paper, strokeWidth: 2 }}
          />
          {mixedMethods && (
            <Line
              type="monotone" dataKey="valorDot" stroke="none" legendType="none" activeDot={false} isAnimationActive={false}
              dot={renderFlagDot}
            />
          )}
        </LineChart>
      </ResponsiveContainer>
      {/* LEGENDA abaixo do gráfico: faixa do laudo (+ "mediana" quando os labs variam), meta
          clínica e aviso de métodos diferentes — saiu do cabeçalho p/ o gráfico subir. */}
      <Box sx={{ mt: 1 }}>
        {/* E2.5 — métodos diferentes entre coletas: NÃO comparam (pontos isolados no gráfico). */}
        {mixedMethods && (
          <MuiTooltip title="Os exames desta série usam métodos de ensaio diferentes. Valores entre métodos não são diretamente comparáveis — os pontos aparecem isolados, sem linha conectando." arrow>
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, mt: 0.5, px: 1, py: 0.25, borderRadius: '999px', bgcolor: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.35)', cursor: 'help' }}>
              <Typography component="span" sx={{ fontSize: 12.5, fontWeight: 700, color: isDark ? '#fbbf24' : '#b45309' }}>⚠️ Métodos diferentes</Typography>
            </Box>
          </MuiTooltip>
        )}
        {/* Faixa de referência em CHIP sutil (feedback: texto cru "57.11–178.53 pg/mL" era
            feio/nada premium). Formata pt-BR (vírgula, sem zeros à toa) e, quando os exames
            têm faixas diferentes, usa a MEDIANA e avisa "mediana dos exames". */}
        {(uniLow != null && uniHigh != null) || uniLow != null || uniHigh != null ? (
          <Stack direction="row" alignItems="center" spacing={0.75} sx={{ mt: 0.5, flexWrap: 'wrap' }}>
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.25, borderRadius: '999px', bgcolor: alpha(theme.palette.success.main, 0.10), border: `1px solid ${alpha(theme.palette.success.main, 0.22)}` }}>
              <Box component="span" sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: alpha(theme.palette.success.main, 0.55), display: 'inline-block' }} />
              <Typography component="span" sx={{ fontSize: 13, fontWeight: 700, color: 'text.secondary' }}>
                {(uniLow != null && uniHigh != null)
                  ? `${fmtRef(uniLow)} – ${fmtRef(uniHigh)}${ts.unit ? ` ${ts.unit}` : ''}`
                  : `${fmtRef(uniLow ?? uniHigh)}${ts.unit ? ` ${ts.unit}` : ''}`}
              </Typography>
            </Box>
            {refMerged && (
              <Typography component="span" variant="caption" sx={{ color: 'text.secondary' }}>mediana dos exames (faixas variam entre laboratórios)</Typography>
            )}
            {/* LEGENDA de 2 entradas (E2.4): régua do laboratório × meta clínica. A meta é
                SEMPRE identificada com autoria (Dr. X) — o paciente sabe quem definiu. */}
            {goal && (
              <MuiTooltip
                title={
                  <Box sx={{ p: 0.5, maxWidth: 280 }}>
                    <Typography sx={{ fontWeight: 800, fontSize: 13 }}>{goalRangeText(goal)}</Typography>
                    {goal.setBy && <Typography sx={{ fontSize: 12, opacity: 0.85, mt: 0.5 }}>{goal.setBy}</Typography>}
                    {goal.justification && <Typography sx={{ fontSize: 12, opacity: 0.85, mt: 0.5 }}>{goal.justification}</Typography>}
                    {goal.source && <Typography sx={{ fontSize: 12, opacity: 0.7, mt: 0.5 }}>Fonte: {goal.source}</Typography>}
                  </Box>
                }
                arrow
              >
                <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.25, borderRadius: '999px', bgcolor: alpha(GOAL_COLOR, 0.14), border: `1px dashed ${alpha(GOAL_COLOR, 0.7)}`, cursor: 'help' }}>
                  <Box component="span" aria-hidden sx={{ width: 14, height: 0, borderTop: `2px dashed ${GOAL_COLOR}`, display: 'inline-block' }} />
                  <Typography component="span" sx={{ fontSize: 13, fontWeight: 700, color: 'text.secondary' }}>
                    🎯 Meta clínica{goal.setBy ? ` — ${goal.setBy.split(' (CRM')[0]}` : ''}
                  </Typography>
                </Box>
              </MuiTooltip>
            )}
          </Stack>
        ) : (
          <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mt: 0.5 }}>Sem faixa de referência informada</Typography>
        )}
        {/* Duplo-estado explícito (REGRA DURA §4): meta atingida NÃO "explica" alteração. */}
        {goal && lastGoalStatus && (
          <Typography variant="caption" sx={{ display: 'block', mt: 0.5, color: 'text.secondary', fontWeight: 700 }}>
            {lastGoalStatus}
          </Typography>
        )}
      </Box>

      {/* MARCOS DE TRATAMENTO (lote ReUI — chart-6): trilha de chips com o início de
          cada medicação dentro da janela da série. O eixo X é categórico (nomes de
          data) — linha vertical quebraria a curva (null entre pontos), então os
          marcos vivem ABAIXO do gráfico: "vi quando o tratamento começou". */}
      {!allDated && (markers ?? []).length > 0 && (
        <Box sx={{ mt: 1.25, display: 'flex', flexWrap: 'wrap', gap: 0.75, alignItems: 'center' }}>
          <Typography component="span" sx={{ fontSize: 12, fontWeight: 700, color: 'text.secondary' }}>
            Tratamento no período:
          </Typography>
          {(markers ?? []).map((m, i) => (
            <Box key={`${m.date}-${i}`} sx={{
              display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.35, borderRadius: '999px',
              bgcolor: alpha('#d4a574', 0.10), border: '1px solid', borderColor: alpha('#d4a574', 0.45),
              whiteSpace: 'nowrap',
            }}>
              <Box component="span" sx={{ color: '#d4a574', fontWeight: 800, fontSize: 12 }}>◆</Box>
              <Typography component="span" sx={{ fontSize: 12, fontWeight: 700, color: isDark ? '#e0bc97' : '#8a6240' }}>
                {cleanMarkerLabel(m.label)}
              </Typography>
              <Typography component="span" sx={{ fontSize: 12, color: 'text.secondary', fontWeight: 600 }}>
                {new Date(m.date).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }).replace('.', '')}
              </Typography>
            </Box>
          ))}
        </Box>
      )}

      {/* Previsão de sair da faixa (linear) — informativo, médico valida. */}
      {predict && predict.dir !== 'stable' && predict.months && (
        /* Âmbar nos dois sentidos (30/11/26): é PROJEÇÃO linear, não alarme — vermelho aqui era
           falsa urgência (health-human-factors: o valor atual pode estar dentro da faixa). */
        <Box sx={{ mt: 2, p: 1.5, borderRadius: '12px', background: alpha('#f59e0b', isDark ? 0.12 : 0.08), border: `1px solid ${alpha('#f59e0b', 0.3)}` }}>
          <Typography sx={{ fontWeight: 700, color: isDark ? '#fbbf24' : '#b45309' }}>{predict.dir === 'up' ? '📈' : '📉'} Tendência: {predict.dir === 'up' ? 'subindo' : 'caindo'}</Typography>
          <Typography variant="body2" sx={{ mt: 0.5 }}>Neste ritmo, {prettyName(ts.nameCanonical)} {predict.dir === 'up' ? 'ultrapassa' : 'fica abaixo de'} a faixa em <strong>~{predict.months} {predict.months === 1 ? 'mês' : 'meses'}</strong>.</Typography>
        </Box>
      )}
      {predict && predict.dir === 'stable' && (
        <Box sx={{ mt: 2, p: 1.5, borderRadius: '12px', background: alpha(theme.palette.success.main, 0.08) }}>
          <Typography sx={{ color: okText, fontWeight: 600 }}>✅ Tendência estável.</Typography>
        </Box>
      )}

      {/* Histórico (do mais recente). TODAS as linhas classificam contra a faixa UNIFICADA
          (mediana, a mesma do header) — mandato do dono 2026-08-18: uma faixa só classifica a
          série inteira; antes cada linha usava a faixa do próprio exame e contradizia o header
          ("12,9 Abaixo" pela faixa 13–16.5 daquele exame, com 12–15.8 no header). O chip é
          NUMÉRICO-PRIMEIRO e grauado (Abaixo/Muito abaixo/Acima/Muito acima). */}
      <Box sx={{ mt: 2 }}>
        <Typography variant="subtitle2" sx={{ mb: 0.5 }}>Histórico (do mais recente)</Typography>
        <Stack spacing={0.5}>
          {[...data].reverse().map((d, i) => (
            <Box key={i} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, p: 0.75, borderRadius: '8px', bgcolor: 'action.hover' }}>
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography variant="body2" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{d.name}</Typography>
                {d.title && (
                  <Typography variant="caption" title={d.title} sx={{ color: 'text.secondary', display: '-webkit-box', WebkitLineClamp: 1, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{d.title}</Typography>
                )}
              </Box>
              <Stack direction="row" alignItems="center" spacing={0.75} sx={{ flexShrink: 0 }}>
                <Typography sx={{ fontWeight: 800 }}>{fmtNum(d.valor)} {ts.unit ? <UnitLabel unit={ts.unit} /> : null}</Typography>
                <Flag flag={d.flag} name={d.name} refLow={uniLow} refHigh={uniHigh} value={d.valor} />
              </Stack>
            </Box>
          ))}
        </Stack>
      </Box>
    </CardContent></Card>
  );
};
