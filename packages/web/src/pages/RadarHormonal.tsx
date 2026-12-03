/**
 * Radar Hormonal — /radar-hormonal (2ª versão, 13/11/26).
 *
 * Plano ReUI: superfície operacional · arquétipo "Frame stack" · família Frame · regiões (25/11):
 * placar de hoje → suas aplicações (registrar) → curva → leitura em português claro →
 * "Ajustar meu protocolo" (recolhido para quem já tem protocolo salvo) → seus exames × protocolo →
 * para a consulta → como calculamos. O que se faz toda semana (registrar) vem antes do que se faz
 * uma vez (configurar). Sem animação de entrada.
 *
 * Olhar de paciente: cada número vem com o que ele significa; o gráfico diz de onde saem
 * pico e vale; os exames são os DELE (GET /items/evolution), com a faixa do próprio laudo.
 * Educativo: mostra tendência e o que costuma mexer em quais exames. Não sugere dose,
 * não diagnostica — quem ajusta protocolo é o médico.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useNotify } from 'react-admin';
import {
  Activity, BellPlus, CalendarDays, ChevronDown, ChevronRight, ClipboardList, Copy, FlaskConical, Gauge, Info, Lightbulb, Plus, Printer, Sparkles, Syringe, TrendingDown, TrendingUp, TriangleAlert, Waves,
} from 'lucide-react';
import { cn } from 'cn';
import { API_URL, token } from '../config';
import { useSelectedPatient } from '../patient-context';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { CREDIT_COSTS } from '../components/CreditBadge';
import { printDocument } from '../utils/nativeDoc';
import { HormoneRadarIcon } from '@/components/reui/icons';
import { Frame, FrameDescription, FrameFooter, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { Badge } from '@/components/reui/badge';
import { IconTile } from '@/components/reui/icon-tile';
import { Alert, AlertDescription, AlertTitle } from '@/components/reui/alert';
import { CircleCheckboxRow } from '@/components/reui/form-controls';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { CountUp } from '../components/motion/CountUp';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Slider } from '@/components/ui/slider';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { CompoundExplainDialog } from '@/components/radar/compound-explain';
import { DoseLog, type HormoneDose } from '@/components/radar/dose-log';
import { MarkerSpark } from '@/components/radar/marker-spark';
import { ProtocolItem } from '@/components/radar/protocol-item';
import { RadarChart, radarDash } from '@/components/radar/radar-chart';
import {
  RADAR_FAMILIES, RADAR_FREQUENCIES, calendarDayDiff, calibrationRange, compoundById, computeRadarSeries, computeRadarStats, doctorQuestions, doseBoard, doseBoardRows, estimateReleaseFromDoses, examAlerts, familyTotal, findMarker, getDoseMg,
  lastDoseLabel, markersForProtocol, nextComparableDraws, nextDoseLabel, positionInSwing, staleMarkers, type EvolutionRow, type LoggedDose, type RadarProtocolItem,
} from '@/utils/hormoneRadar';

const WEEK_OPTIONS = [8, 12, 16, 24];
const PRESETS = [
  { kind: 'trt1', label: 'Reposição 1x/sem' },
  { kind: 'trt2', label: 'Reposição 2x/sem' },
  { kind: 'dura', label: 'Durateston + Masteron' },
] as const;
/** id do campo "Quando começou?" (o convite do placar abre a seção e leva o foco até ele). */
const START_DATE_ID = 'radar-start-date';
const DAY_MS = 86_400_000;
const n1 = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const n0 = (v: number) => Math.round(v).toLocaleString('pt-BR');
/** Faixa do laudo em palavras; com um lado só não vira "40 a —". */
const rangeText = (low: number | null, high: number | null) => {
  const f = (v: number) => v.toLocaleString('pt-BR');
  if (low != null && high != null) return `${f(low)} a ${f(high)}`;
  if (low != null) return `a partir de ${f(low)}`;
  return high != null ? `até ${f(high)}` : '';
};
const shortDate = (d: Date) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '').replace(' de ', ' ');
const monthsAgo = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / (30.44 * DAY_MS));
const weekdayDate = (d: Date) => d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' }).replace(/\./g, '').replace(' de ', ' ');
const fullDate = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/\./g, '').replace(/ de /g, ' ');

interface Saved {
  protocol: RadarProtocolItem[];
  weeks: number;
  startDate: string;
  variationPct: number;
  /** Quando ESTE aparelho alterou o protocolo pela última vez (ms). Ausente = salvo antes da sincronização. */
  savedAt?: number;
}
/** Só o conteúdo (sem savedAt), para comparar aparelho × conta. */
const contentOf = (x: Pick<Saved, 'protocol' | 'weeks' | 'startDate' | 'variationPct'>) =>
  JSON.stringify({ protocol: x.protocol, weeks: x.weeks, startDate: x.startDate, variationPct: x.variationPct });

const DEFAULT_PROTOCOL: RadarProtocolItem[] = [
  { uid: '1', compoundId: 'test_cyp', unit: 'ml', amount: 1, conc: 200, freqDays: 7, startWeek: 1, endWeek: 12 },
];
const storageKey = (pid: string | null | undefined) => `dx-radar-v2:${pid || 'anon'}`;

function loadSaved(pid: string | null | undefined): Saved | null {
  try {
    // Sem nada salvo para este paciente, aproveita o que a pessoa montou no simulador público.
    const raw = localStorage.getItem(storageKey(pid)) ?? localStorage.getItem(storageKey(null));
    const parsed = raw ? (JSON.parse(raw) as Saved) : null;
    return parsed && Array.isArray(parsed.protocol) && parsed.protocol.length ? parsed : null;
  } catch {
    return null;
  }
}

/** Rótulo curto acima de um campo (a ilha não tem preflight: label precisa de display). */
function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

const STABILITY = {
  estavel: { label: 'Estável', variant: 'success-light', phrase: 'fica bem estável entre uma aplicação e outra' },
  moderado: { label: 'Oscila um pouco', variant: 'warning-light', phrase: 'oscila de forma moderada entre uma aplicação e outra' },
  alto: { label: 'Oscila bastante', variant: 'warning-light', phrase: 'sobe e desce bastante entre uma aplicação e outra' },
} as const;

export default function RadarHormonal() {
  useReuiThemeSync();
  const navigate = useNavigate();
  const notify = useNotify();
  const [pid] = useSelectedPatient();

  const [protocol, setProtocol] = useState<RadarProtocolItem[]>(DEFAULT_PROTOCOL);
  const [weeks, setWeeks] = useState(12);
  const [startDate, setStartDate] = useState('');
  const [variationPct, setVariationPct] = useState(0);
  const [compare2x, setCompare2x] = useState(false);
  const [showAllMarkers, setShowAllMarkers] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  /** Composto com o formulário aberto (um por vez); null = todos em modo leitura. */
  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [manualLabDay, setManualLabDay] = useState(28);
  const [rows, setRows] = useState<EvolutionRow[] | null>(null);
  const [rowsFailed, setRowsFailed] = useState(false);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [explainId, setExplainId] = useState<string | null>(null);
  const [reminding, setReminding] = useState(false);
  const [doses, setDoses] = useState<HormoneDose[]>([]);
  const [dosesLoading, setDosesLoading] = useState(true);
  const [dosesFailed, setDosesFailed] = useState(false);
  const [dosesTick, setDosesTick] = useState(0);
  /** Abas segmentadas ReUI (03/12/26): elimina o scroll infinito mantendo 100% dos dados. */
  const [activeTab, setActiveTab] = useState<'curve' | 'exams' | 'consult'>('curve');
  /** Gaveta (Sheet) unificada para registrar aplicação e ver histórico completo. */
  const [doseSheetOpen, setDoseSheetOpen] = useState(false);
  /** Perguntas marcadas como "já perguntei" na aba Consulta. */
  const [askedQuestions, setAskedQuestions] = useState<Record<string, boolean>>({});
  /** "Ajustar meu protocolo": recolhido só para quem JÁ tem protocolo salvo; na 1ª vez abre (senão não dá para saber de onde vêm os números). */
  const [configOpen, setConfigOpen] = useState(() => !loadSaved(pid));

  // Protocolo: salvo no aparelho (abre na hora, funciona sem rede) E na conta (25/11/26 — antes só
  // no aparelho: o que se montava no app não aparecia na web). Regras de quem vence:
  //  · conta vazia → o deste aparelho sobe;
  //  · aparelho sem nada → adota o da conta;
  //  · os dois têm e são diferentes → vence o mais recente; se o deste aparelho é de ANTES da
  //    sincronização (sem data), NÃO decide sozinho: pergunta qual manter (remoteOffer).
  const pushedRef = useRef(''); // conteúdo que a conta já tem
  const loadContentRef = useRef(''); // conteúdo logo após carregar (para saber se a pessoa mexeu)
  const hadSavedRef = useRef(false);
  const [syncKey, setSyncKey] = useState<string | null>(null); // chave liberada para enviar à conta
  const [remoteOffer, setRemoteOffer] = useState<{ data: Saved; at: number } | null>(null);
  const applySaved = (x: Saved) => {
    setProtocol(x.protocol);
    setWeeks(x.weeks && WEEK_OPTIONS.includes(x.weeks) ? x.weeks : 12);
    setStartDate(x.startDate ?? '');
    setVariationPct(x.variationPct ?? 0);
  };
  useEffect(() => {
    const saved = loadSaved(pid);
    const initial: Saved = { protocol: saved?.protocol ?? DEFAULT_PROTOCOL, weeks: saved?.weeks && WEEK_OPTIONS.includes(saved.weeks) ? saved.weeks : 12, startDate: saved?.startDate ?? '', variationPct: saved?.variationPct ?? 0 };
    applySaved(initial);
    setHidden(new Set());
    setConfigOpen(!saved);
    setLoadedKey(storageKey(pid));
    setRemoteOffer(null);
    setSyncKey(null);
    pushedRef.current = '';
    loadContentRef.current = contentOf(initial);
    hadSavedRef.current = !!saved;
    if (!pid) return;
    let alive = true;
    fetch(`${API_URL}/hormone-doses/protocol?patientId=${encodeURIComponent(pid)}`, { headers: { Authorization: `Bearer ${token()}` } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { data: Saved | null; updatedAt: string | null }) => {
        if (!alive) return;
        const remote = d.data && Array.isArray(d.data.protocol) && d.data.protocol.length ? d.data : null;
        const remoteAt = d.updatedAt ? new Date(d.updatedAt).getTime() : 0;
        if (remote) {
          const same = contentOf(remote) === contentOf(initial);
          if (same) pushedRef.current = contentOf(remote);
          else if (!saved || (saved.savedAt != null && remoteAt > saved.savedAt)) {
            pushedRef.current = contentOf(remote);
            applySaved(remote);
            setConfigOpen(false);
          } else if (saved.savedAt == null) {
            setRemoteOffer({ data: remote, at: remoteAt }); // aparelho antigo × conta: a pessoa escolhe
            return; // não libera o envio até ela decidir
          }
        }
        setSyncKey(storageKey(pid));
      })
      .catch(() => { /* sem rede ou servidor antigo: segue só com o do aparelho, sem enviar */ });
    return () => { alive = false; };
  }, [pid]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (loadedKey !== storageKey(pid)) return;
    const current = { protocol, weeks, startDate, variationPct };
    const content = contentOf(current);
    try {
      const raw = localStorage.getItem(loadedKey);
      const stored = raw ? (JSON.parse(raw) as Saved) : null;
      // savedAt só anda quando o CONTEÚDO muda (abrir a tela não pode fazer este aparelho parecer "o mais recente")
      if (!stored || !Array.isArray(stored.protocol) || contentOf(stored) !== content) {
        localStorage.setItem(loadedKey, JSON.stringify({ ...current, savedAt: Date.now() } satisfies Saved));
      }
    } catch { /* cota cheia: segue sem salvar */ }
    // Envia à conta: só com a chave liberada, se mudou em relação ao que a conta tem, e nunca o
    // protocolo-padrão intocado de quem só abriu a tela.
    if (!pid || syncKey !== loadedKey || content === pushedRef.current) return;
    if (!hadSavedRef.current && content === loadContentRef.current) return;
    const t = setTimeout(() => {
      fetch(`${API_URL}/hormone-doses/protocol`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ patientId: pid, data: current }),
      }).then((r) => { if (r.ok) pushedRef.current = content; }).catch(() => { /* tenta de novo na próxima mudança */ });
    }, 800);
    return () => clearTimeout(t);
  }, [protocol, weeks, startDate, variationPct, pid, loadedKey, syncKey]);
  /** Resposta ao aviso "há outro protocolo na sua conta". */
  const resolveOffer = (useAccount: boolean) => {
    if (!remoteOffer) return;
    if (useAccount) {
      pushedRef.current = contentOf(remoteOffer.data);
      applySaved(remoteOffer.data);
      setConfigOpen(false);
    } else {
      hadSavedRef.current = true; // manter o deste aparelho = enviar para a conta
    }
    setRemoteOffer(null);
    setSyncKey(storageKey(pid));
  };

  // Exames reais do paciente (último valor de cada analito, com a faixa do próprio laudo).
  useEffect(() => {
    if (!pid) return;
    let cancelled = false;
    setRows(null);
    setRowsFailed(false);
    fetch(`${API_URL}/items/evolution?patientId=${encodeURIComponent(pid)}`, { headers: { Authorization: `Bearer ${token()}` } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      // A API devolve { patientId, items: [...] } (aceita lista pura por compatibilidade).
      .then((data) => { if (!cancelled) setRows(Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : []); })
      .catch(() => { if (!cancelled) { setRows([]); setRowsFailed(true); } });
    return () => { cancelled = true; };
  }, [pid]);

  // Aplicações que o paciente registrou (diário). Falhar aqui não derruba a tela: a curva
  // volta para o calendário do protocolo.
  useEffect(() => {
    if (!pid) return;
    let cancelled = false;
    setDosesLoading(true);
    setDosesFailed(false);
    fetch(`${API_URL}/hormone-doses?patientId=${encodeURIComponent(pid)}`, { headers: { Authorization: `Bearer ${token()}` } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data) => { if (!cancelled) setDoses(Array.isArray(data?.items) ? data.items : []); })
      .catch(() => { if (!cancelled) { setDoses([]); setDosesFailed(true); } })
      .finally(() => { if (!cancelled) setDosesLoading(false); });
    return () => { cancelled = true; };
  }, [pid, dosesTick]);

  const totalDays = weeks * 7;
  // Registro → "dias desde o início". Sem data de início não há onde encaixar.
  const logged = useMemo(() => {
    if (!startDate || !doses.length) return undefined;
    const startMs = new Date(`${startDate}T12:00:00`).getTime();
    const map: Record<string, LoggedDose[]> = {};
    for (const d of doses) (map[d.compoundId] ??= []).push({ day: (new Date(d.takenAt).getTime() - startMs) / DAY_MS, mg: d.doseMg });
    return map;
  }, [doses, startDate]);
  const series = useMemo(() => computeRadarSeries(protocol, totalDays, variationPct, false, logged), [protocol, totalDays, variationPct, logged]);
  const stats = useMemo(() => computeRadarStats(series), [series]);
  const canSplit = protocol.some((p) => p.freqDays >= 7);
  const compare = useMemo(
    () => (compare2x && canSplit ? computeRadarSeries(protocol, totalDays, variationPct, true) : null),
    [compare2x, canSplit, protocol, totalDays, variationPct],
  );
  const compareStats = useMemo(() => (compare ? computeRadarStats(compare) : null), [compare]);
  // Resultado de dividir em 2x por semana — SEMPRE calculado (alimenta a dica "o que fazer", mesmo com o gráfico desligado).
  const splitStats = useMemo(
    () => (canSplit ? computeRadarStats(computeRadarSeries(protocol, totalDays, variationPct, true)) : null),
    [canSplit, protocol, totalDays, variationPct],
  );
  const mixedFamilies = new Set(series.seriesPerItem.map((s) => s.comp.family)).size > 1;

  // Só a testosterona se compara com o exame de testosterona.
  const testoValues = useMemo(() => familyTotal(series, 'testosterona'), [series]);
  const testoStats = useMemo(
    () => (testoValues ? computeRadarStats(series, testoValues, series.seriesPerItem.filter((s) => s.comp.family === 'testosterona')) : null),
    [series, testoValues],
  );

  const markers = useMemo(() => markersForProtocol(protocol), [protocol]);
  const found = useMemo(() => markers.map((marker) => ({ marker, row: rows ? findMarker(rows, marker) : null })), [markers, rows]);
  const testoRow = found.find((f) => f.marker.key === 'testosterona')?.row ?? null;
  const testoInProtocolEarly = !!testoValues;

  // Dia do exame: automático quando há data de início e o exame cai dentro do período.
  const start = startDate ? new Date(`${startDate}T12:00:00`) : null;
  const autoDay = start && testoRow?.lastDate ? Math.round((new Date(testoRow.lastDate).getTime() - start.getTime()) / DAY_MS) : null;
  const autoInRange = autoDay != null && autoDay >= 0 && autoDay <= totalDays;
  const examDay = autoInRange ? autoDay : Math.min(totalDays, Math.max(0, manualLabDay));
  const examStep = Math.round(examDay * series.stepsPerDay);
  const testoAtExam = testoValues ? testoValues[examStep] ?? 0 : 0;
  const swingPos = testoStats ? positionInSwing(testoAtExam, testoStats) : 0.5;
  const afterSettle = testoStats ? examDay >= testoStats.settleDay - 0.5 : false;
  const factor = testoRow && testoAtExam > 0.5 ? testoRow.lastValue / testoAtExam : null;
  // Há quantos dias foi a última aplicação de testosterona antes da coleta (para repetir no mesmo ponto).
  const lastShot = Math.max(-1, ...series.seriesPerItem.filter((s) => s.comp.family === 'testosterona').flatMap((s) => s.injectionDays.filter((d) => d <= examDay + 1e-6)));
  const daysAfterShot = lastShot >= 0 ? Math.round(examDay - lastShot) : null;

  const dayLabel = (day: number) => {
    const week = Math.floor(day / 7) + 1;
    if (!start) return `Dia ${Math.floor(day) + 1} · semana ${week}`;
    return `${shortDate(new Date(start.getTime() + day * DAY_MS))} · semana ${week}`;
  };

  const update = (uid: string, patch: Partial<RadarProtocolItem>) => setProtocol((prev) => prev.map((p) => (p.uid === uid ? { ...p, ...patch } : p)));
  const changeCompound = (uid: string, compoundId: string) => {
    const comp = compoundById(compoundId);
    const current = protocol.find((p) => p.uid === uid);
    update(uid, comp.isOral
      ? { compoundId, conc: comp.defaultConc, unit: 'mg', amount: 20, freqDays: 1 }
      : { compoundId, conc: comp.defaultConc, unit: current?.unit === 'mg' && !compoundById(current.compoundId).isOral ? 'mg' : 'ml', amount: current && !compoundById(current.compoundId).isOral ? current.amount : 1, freqDays: current && current.freqDays > 1 ? current.freqDays : 7 });
  };
  const changeUnit = (item: RadarProtocolItem, unit: 'ml' | 'mg') => {
    if (unit === item.unit) return;
    update(item.uid, { unit, amount: unit === 'mg' ? Math.round(item.amount * item.conc) : Number((item.amount / Math.max(1, item.conc)).toFixed(2)) });
  };
  const add = () => {
    const uid = String(Date.now());
    setProtocol((prev) => [...prev, { uid, compoundId: 'test_enan', unit: 'ml', amount: 1, conc: 250, freqDays: 7, startWeek: 1, endWeek: weeks }]);
    setEditingUid(uid);
  };
  const preset = (kind: 'trt1' | 'trt2' | 'dura') => {
    const uid = String(Date.now());
    setCompare2x(kind === 'trt1');
    setHidden(new Set());
    setEditingUid(null);
    if (kind === 'trt1') setProtocol([{ uid, compoundId: 'test_cyp', unit: 'ml', amount: 1, conc: 200, freqDays: 7, startWeek: 1, endWeek: weeks }]);
    else if (kind === 'trt2') setProtocol([{ uid, compoundId: 'test_cyp', unit: 'ml', amount: 0.5, conc: 200, freqDays: 3.5, startWeek: 1, endWeek: weeks }]);
    else setProtocol([
      { uid, compoundId: 'sustanon', unit: 'ml', amount: 1, conc: 250, freqDays: 7, startWeek: 1, endWeek: weeks },
      { uid: `${uid}b`, compoundId: 'mast_prop', unit: 'ml', amount: 1, conc: 100, freqDays: 3.5, startWeek: 1, endWeek: weeks },
    ]);
  };

  /** Leva protocolo + exames para o chat do Dr. Exame; o usuário revisa e envia (custa créditos do chat). */
  const askDrExame = () => {
    const lines = protocol.map((p) => {
      const comp = compoundById(p.compoundId);
      const freq = RADAR_FREQUENCIES.find((f) => f.days === p.freqDays)?.label.toLowerCase() ?? `a cada ${p.freqDays} dias`;
      return `- ${comp.name}: ${n0(getDoseMg(p))} mg, ${freq}, da semana ${p.startWeek} à ${p.endWeek}`;
    });
    const exams = found.filter((f) => f.row).map((f) => `- ${f.marker.label}: ${f.row!.lastValue.toLocaleString('pt-BR')}${f.row!.unit ? ` ${f.row!.unit}` : ''}${f.row!.lastDate ? ` (${fullDate(f.row!.lastDate)})` : ''}${f.row!.inRange ? '' : ' — fora da faixa do laudo'}`);
    const text = [
      'Estou usando este protocolo hormonal:',
      ...lines,
      '',
      exams.length ? 'Meus exames mais recentes ligados a ele:' : 'Ainda não tenho exames ligados a ele no app.',
      ...exams,
      '',
      'Com base nisso, me explique de forma simples: o que cada um desses exames está mostrando, quais devo acompanhar com mais atenção, quando faz sentido repetir a coleta em relação à aplicação, e que perguntas devo levar ao meu médico.',
    ].join('\n');
    try { sessionStorage.setItem('dx-chat-prefill', text); } catch { /* sem sessionStorage: abre o chat vazio */ }
    navigate('/chat');
  };

  // Próximas coletas no MESMO ponto da curva (só com a data de início: precisa saber que dia é hoje).
  const testoShots = series.seriesPerItem.filter((s) => s.comp.family === 'testosterona').flatMap((s) => s.injectionDays);
  const todayDay = start ? Math.floor((Date.now() - start.getTime()) / DAY_MS) : null;
  const nextDraws = start && todayDay != null && daysAfterShot != null && testoRow
    ? nextComparableDraws(testoShots, daysAfterShot, todayDay, 2).map((d) => new Date(start.getTime() + d * DAY_MS))
    : [];
  const stale = rows ? staleMarkers(found) : [];
  const alerts = rows ? examAlerts({ found, protocolStart: start ? start.getTime() : null }) : [];
  const calibration = testoInProtocolEarly ? calibrationRange(testoRow?.points, testoValues, series.stepsPerDay, start ? start.getTime() : null, totalDays) : null;
  const usingLog = series.seriesPerItem.some((x) => x.loggedDays.length > 0);
  const questions = rows ? doctorQuestions({ found, swingPct: stats.swingPct, drawPosition: testoInProtocolEarly && testoRow ? swingPos : null, settled: stats.settled }) : [];

  const remindExams = async () => {
    if (reminding) return;
    setReminding(true);
    try {
      const due = new Date(Date.now() + 7 * DAY_MS); due.setHours(8, 0, 0, 0);
      const names = Array.from(new Set(alerts.map((a) => a.title.split(' acima')[0].split(' abaixo')[0].split(' subiu')[0].split(' caiu')[0]).filter((t) => !/meses de protocolo/.test(t))));
      const r = await fetch(`${API_URL}/reminders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ patientId: pid, title: 'Exames de controle (Radar Hormonal)', dueDate: due.toISOString(), type: 'exame', note: names.length ? `Conversar com o médico e repetir: ${names.join(', ')}.` : 'Conversar com o médico sobre os exames de controle.' }),
      });
      if (!r.ok) throw new Error(String(r.status));
      notify(`Lembrete criado para ${weekdayDate(due)}.`, { type: 'success' });
    } catch {
      notify('Não foi possível criar o lembrete. Tente de novo.', { type: 'error' });
    } finally {
      setReminding(false);
    }
  };

  const remindNextDraw = async () => {
    if (!nextDraws.length) return;
    setReminding(true);
    try {
      const due = new Date(nextDraws[0]); due.setHours(8, 0, 0, 0);
      const r = await fetch(`${API_URL}/reminders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ patientId: pid, title: 'Colher testosterona (mesmo ponto da curva)', dueDate: due.toISOString(), type: 'exame', note: `Para comparar com o exame anterior: colher ${daysAfterShot === 0 ? 'no dia da aplicação' : `${daysAfterShot} dia(s) depois da aplicação`}.` }),
      });
      if (!r.ok) throw new Error(String(r.status));
      notify(`Lembrete criado para ${weekdayDate(nextDraws[0])}.`, { type: 'success' });
    } catch {
      notify('Não foi possível criar o lembrete. Tente de novo.', { type: 'error' });
    } finally {
      setReminding(false);
    }
  };

  const copyQuestions = async () => {
    try { await navigator.clipboard.writeText(questions.map((q, i) => `${i + 1}. ${q}`).join('\n')); notify('Perguntas copiadas.', { type: 'success' }); }
    catch { notify('Não foi possível copiar. Selecione o texto e copie manualmente.', { type: 'info' }); }
  };

  /** Resumo de 1 página para a consulta: o que uso, o que os exames mostram e minhas dúvidas. */
  const printSummary = () => {
    const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
    const protoRows = protocol.map((p) => {
      const comp = compoundById(p.compoundId);
      const freq = RADAR_FREQUENCIES.find((f) => f.days === p.freqDays)?.label ?? `A cada ${p.freqDays} dias`;
      return `<tr><td>${esc(comp.name)}</td><td>${n0(getDoseMg(p))} mg</td><td>${esc(freq)}</td><td>semana ${p.startWeek} a ${p.endWeek}</td></tr>`;
    }).join('');
    const examRows = found.map(({ marker, row }) => row
      ? `<tr><td>${esc(marker.label)}</td><td>${esc(row.lastValue.toLocaleString('pt-BR'))} ${esc(row.unit ?? '')}</td><td>${row.lastDate ? esc(fullDate(row.lastDate)) : '—'}</td><td>${row.refLow == null && row.refHigh == null ? 'sem faixa no laudo' : esc(rangeText(row.refLow, row.refHigh))}</td><td>${row.refLow == null && row.refHigh == null ? '' : row.inRange ? 'na faixa' : '<strong>fora da faixa</strong>'}</td></tr>`
      : `<tr><td>${esc(marker.label)}</td><td colspan="4" style="color:#667">sem resultado no app</td></tr>`).join('');
    const draw = testoInProtocolEarly && testoRow && testoRow.lastDate
      ? `<p>Testosterona colhida em ${esc(fullDate(testoRow.lastDate))}${autoInRange && daysAfterShot != null ? `, ${daysAfterShot} dia(s) depois da aplicação, ${swingPos > 0.72 ? 'perto do pico' : swingPos < 0.28 ? 'perto do vale' : 'no meio da oscilação'}` : ''}.</p>`
      : '';
    const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Resumo para a consulta</title><style>
      body{font-family:'Segoe UI',Arial,sans-serif;padding:28px;line-height:1.5;color:#15233b;max-width:760px;margin:auto}
      h1{font-size:20px;margin:0 0 2px}h2{font-size:14px;margin:22px 0 6px;text-transform:uppercase;letter-spacing:.04em;color:#0f766e}
      table{border-collapse:collapse;width:100%;font-size:13px}td,th{border:1px solid #d5dde0;padding:6px 8px;text-align:left}th{background:#f1f5f5}
      p{margin:6px 0;font-size:13px}ol{font-size:13px;padding-left:18px}li{margin:6px 0}.muted{color:#5b6b7a;font-size:11.5px}</style></head><body>
      <h1>Resumo para a consulta</h1><p class="muted">Gerado no Dr. Exame em ${esc(new Date().toLocaleDateString('pt-BR'))}${start ? ` · protocolo iniciado em ${esc(start.toLocaleDateString('pt-BR'))}` : ''}. Informado pelo próprio paciente.</p>
      <h2>O que estou usando</h2><table><tr><th>Composto</th><th>Dose por aplicação</th><th>Frequência</th><th>Período</th></tr>${protoRows}</table>
      <h2>Meus exames ligados a isso</h2>${draw}<table><tr><th>Exame</th><th>Resultado</th><th>Data</th><th>Faixa do laudo</th><th></th></tr>${examRows}</table>
      <h2>Minhas dúvidas</h2><ol>${questions.map((q) => `<li>${esc(q)}</li>`).join('')}</ol>
      <p class="muted">Documento educativo, montado a partir do que o paciente informou e dos exames enviados ao app. Não é laudo, não sugere dose e não substitui a avaliação médica.</p>
      </body></html>`;
    void printDocument('Resumo para a consulta', html);
  };

  // ── Placar de hoje: resume o conjunto (um item por composto, como no diário). ──
  const boardNow = Date.now();
  const boardItems = protocol.filter((p, i) => protocol.findIndex((q) => q.compoundId === p.compoundId) === i);
  const board = doseBoard(
    boardItems.map((p) => ({ freqDays: p.freqDays, takenAtMs: doses.filter((d) => d.compoundId === p.compoundId).map((d) => new Date(d.takenAt).getTime()) })),
    boardNow,
  );
  const boardMulti = boardItems.length > 1;
  // Uma linha por composto (dono 25/11: Durateston + Masteron mostrava só um no topo).
  const boardRows = doseBoardRows(
    boardItems.map((p) => ({ name: compoundById(p.compoundId).short, freqDays: p.freqDays, takenAtMs: doses.filter((d) => d.compoundId === p.compoundId).map((d) => new Date(d.takenAt).getTime()) })),
    boardNow,
  );
  const boardLastName = boardMulti && board.lastIndex >= 0 ? compoundById(boardItems[board.lastIndex].compoundId).short : null;
  const boardNextName = boardMulti && board.nextIndex >= 0 ? compoundById(boardItems[board.nextIndex].compoundId).short : null;
  // Estimativa de HOJE: usa o ponto da curva quando hoje cai dentro da janela; se hoje já passou
  // das `weeks` semanas do gráfico (ou sem data de início) MAS há aplicações registradas, calcula
  // direto pelas doses reais (corrige o bug "— hoje está fora do período do gráfico" mesmo com dose ontem).
  const todayInPeriod = todayDay != null && todayDay >= 0 && todayDay <= totalDays;
  const protocolCompoundIds = useMemo(() => new Set(protocol.map((p) => p.compoundId)), [protocol]);
  const estimateFromDoses = estimateReleaseFromDoses(doses, boardNow, variationPct, protocolCompoundIds);
  const estimateToday = todayInPeriod && todayDay != null
    ? (series.total[Math.round(todayDay * series.stepsPerDay)] ?? estimateFromDoses)
    : estimateFromDoses;
  const boardNextIn = board.next != null ? calendarDayDiff(board.next, boardNow) : null;
  const boardLate = boardNextIn != null && boardNextIn < 0;
  const activePreset =
    protocol.length === 1 && protocol[0].compoundId === 'test_cyp' && protocol[0].freqDays === 7
      ? 'trt1'
      : protocol.length === 1 && protocol[0].compoundId === 'test_cyp' && protocol[0].freqDays === 3.5
        ? 'trt2'
        : protocol.length === 2 && protocol[0].compoundId === 'sustanon' && protocol[1].compoundId === 'mast_prop'
          ? 'dura'
          : null;
  /** Convite do placar: abre a configuração e leva até "Quando começou?". */
  const informStart = () => {
    setConfigOpen(true);
    window.setTimeout(() => {
      const el = document.getElementById(START_DATE_ID);
      el?.scrollIntoView({ block: 'center' });
      el?.focus({ preventScroll: true });
    }, 80);
  };

  const stab = STABILITY[stats.stability];
  const settleWeek = Math.ceil(stats.settleDay / 7);
  const testoInProtocol = !!testoValues;
  const withExam = found.filter((f) => f.row).length;
  const examCountLabel = withExam > 0 ? withExam : markers.length;
  // Primeiro os exames que a pessoa já tem; os que faltam ficam atrás de "ver mais".
  const restMarkers = rows == null ? [] : found.filter((f) => !f.row);
  const shownMarkers = rows == null || showAllMarkers || withExam === 0 ? found : found.filter((f) => f.row);

  // Narrativa em linguagem de gente: o que uso → como se comporta → o que fazer → ligação com o exame.
  const protoSummary = protocol.map((pr) => {
    const comp = compoundById(pr.compoundId);
    const f = RADAR_FREQUENCIES.find((x) => x.days === pr.freqDays)?.label.toLowerCase() ?? `a cada ${pr.freqDays} dias`;
    return { id: pr.uid, name: comp.name, detail: `${n0(getDoseMg(pr))} mg · ${f}` };
  });
  const verdict = stats.stability === 'alto'
    ? { head: 'Você vive numa montanha-russa:', rest: ' pico logo depois de aplicar e vale antes da próxima aplicação.' }
    : stats.stability === 'moderado'
      ? { head: 'Seu nível oscila um pouco:', rest: ' há um pico depois de aplicar e um vale antes da próxima.' }
      : { head: 'Seu nível fica estável:', rest: ' quase não muda entre uma aplicação e outra.' };
  const meterTone = stats.stability === 'estavel' ? 'bg-success' : stats.stability === 'moderado' ? 'bg-warning' : 'bg-destructive';
  const meterOn = Math.min(10, Math.max(1, Math.round((Math.min(100, stats.swingPct) / 100) * 10)));
  const splitHelps = !!splitStats && splitStats.swingPct < stats.swingPct - 5;
  const examPoint = swingPos > 0.72 ? 'perto do pico' : swingPos < 0.28 ? 'perto do vale' : 'no meio da oscilação';
  const examHint = swingPos > 0.72
    ? 'Por isso o resultado pode ter vindo mais ALTO que a sua média real.'
    : swingPos < 0.28
      ? 'Por isso o resultado pode ter vindo mais BAIXO que a sua média real.'
      : 'Esse ponto representa bem a sua média.';
  const showExamLink = testoInProtocol && !!testoRow?.lastDate && autoInRange && daysAfterShot != null && !!testoStats;

  return (
    <PageContainer width={1140} sx={{ pb: { xs: 14, sm: 6 } }}>
      <PageHeader
        title="Radar Hormonal"
        subtitle="Veja como o hormônio se comporta no seu corpo entre as aplicações e o que isso tem a ver com os seus exames."
        icon={<HormoneRadarIcon size={24} />}
      />

      <div className="dx-island flex flex-col gap-4 [&_button]:font-[inherit]">
        {/* Aparelho × conta com protocolos diferentes: a pessoa escolhe (nunca sobrescreve em silêncio). */}
        {remoteOffer ? (
          <Frame>
            <FramePanel className="flex flex-col gap-3" data-radar-offer>
              <div className="flex flex-col gap-1">
                <h2 className="m-0 text-sm font-semibold text-foreground">Há outro protocolo salvo na sua conta</h2>
                <p className="m-0 text-sm text-muted-foreground">
                  Na conta: <strong className="font-semibold text-foreground">{remoteOffer.data.protocol.map((p) => compoundById(p.compoundId).short).join(' + ')}</strong>
                  {remoteOffer.at ? ` (salvo em ${shortDate(new Date(remoteOffer.at))})` : ''}. Neste aparelho:{' '}
                  <strong className="font-semibold text-foreground">{protocol.map((p) => compoundById(p.compoundId).short).join(' + ')}</strong>. Qual você quer usar?
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="lg" className="h-11 px-4" onClick={() => resolveOffer(true)}>Usar o da conta</Button>
                <Button variant="outline" size="lg" className="h-11 px-4" onClick={() => resolveOffer(false)}>Manter o deste aparelho</Button>
              </div>
              <p className="m-0 text-xs text-muted-foreground">O que você escolher passa a valer no app e na web.</p>
            </FramePanel>
          </Frame>
        ) : null}

        {/* ───────── Navegação em 3 abas ReUI (fim da tripa vertical no mobile) ───────── */}
        <div
          role="tablist"
          aria-label="Seções do Radar Hormonal"
          className="grid w-full grid-cols-3 gap-1 rounded-xl bg-muted p-1"
          data-testid="radar-tabs"
        >
          {([
            { id: 'curve', label: 'Curva & Dose', count: null },
            { id: 'exams', label: 'Exames', count: examCountLabel },
            { id: 'consult', label: 'Consulta', count: questions.length },
          ] as const).map((t) => {
            const on = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setActiveTab(t.id)}
                className={cn(
                  'flex min-h-11 cursor-pointer touch-manipulation items-center justify-center gap-1 rounded-lg border-0 px-2 font-[inherit] text-xs font-bold whitespace-nowrap transition-[background-color,color,box-shadow] duration-150 select-none sm:text-sm',
                  on ? 'bg-card text-foreground shadow-sm' : 'bg-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                <span>{t.label}</span>
                {t.count != null && t.count > 0 ? (
                  <span className={cn('rounded-full px-1.5 py-px text-[11px] tabular-nums', on ? 'bg-primary/15 text-primary' : 'bg-muted-foreground/10')}>
                    {t.count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {/* ═══════════════ ABA 1 · CURVA & DOSE ═══════════════ */}
        {activeTab === 'curve' ? (
          <>
            {/* Card unificado de protocolo & ação (elimina blocos repetidos + botão duplicado) */}
            <Frame>
              <FramePanel className="flex flex-col gap-3" data-testid="radar-protocol-card">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-muted-foreground">Seu dia · {weekdayDate(new Date(boardNow))}</span>
                  <button
                    type="button"
                    onClick={() => setDoseSheetOpen(true)}
                    className="-my-1.5 inline-flex min-h-11 shrink-0 cursor-pointer touch-manipulation items-center gap-0.5 rounded-lg border-0 bg-transparent px-2 font-[inherit] text-xs font-bold text-primary transition-colors hover:bg-primary/8"
                  >
                    Histórico ({doses.length})
                    <ChevronRight className="size-3.5" aria-hidden="true" />
                  </button>
                </div>

                {/* 3 métricas compactas lado a lado (com estimativa real de hoje corrigida) */}
                <dl className="m-0 grid grid-cols-3 gap-x-2">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <dt className="text-[11px] font-medium text-muted-foreground">Última</dt>
                    <dd className="m-0 truncate text-base font-bold text-foreground tabular-nums">
                      {dosesLoading ? '…' : lastDoseLabel(board.last, boardNow)}
                    </dd>
                    <dd className="m-0 truncate text-[11px] text-muted-foreground">
                      {board.last != null ? `${shortDate(new Date(board.last))}${boardLastName ? ` · ${boardLastName}` : ''}` : 'sem registro'}
                    </dd>
                  </div>

                  <div className="flex min-w-0 flex-col gap-0.5 border-0 border-s border-solid border-border ps-2">
                    <dt className="text-[11px] font-medium text-muted-foreground">Próxima</dt>
                    <dd className={cn('m-0 truncate text-base font-bold tabular-nums', boardNextIn === 0 ? 'text-primary' : boardLate ? 'text-warning-foreground dark:text-warning' : 'text-foreground')}>
                      {dosesLoading ? '…' : nextDoseLabel(board.next, boardNow)}
                    </dd>
                    <dd className="m-0 truncate text-[11px] text-muted-foreground">
                      {board.next != null ? `${weekdayDate(new Date(board.next))}${boardNextName ? ` · ${boardNextName}` : ''}` : 'após 1º registro'}
                    </dd>
                  </div>

                  <div className="flex min-w-0 flex-col gap-0.5 border-0 border-s border-solid border-border ps-2">
                    <dt className="text-[11px] font-medium text-muted-foreground">Hoje (est.)</dt>
                    <dd className="m-0 flex flex-wrap items-baseline gap-x-1">
                      {estimateToday != null ? (
                        <>
                          <CountUp value={estimateToday} format={n1} className="text-base font-bold text-foreground tabular-nums" />
                          <span className="text-[11px] text-muted-foreground">mg/d</span>
                        </>
                      ) : (
                        <span className="text-base font-bold text-foreground">—</span>
                      )}
                    </dd>
                    <dd className="m-0 truncate text-[11px] text-muted-foreground">
                      {estimateToday != null ? (series.seriesPerItem.length > 1 ? 'soma estimada' : 'simulação') : 'registre 1 dose'}
                    </dd>
                  </div>
                </dl>

                {/* Pílulas clicáveis dos compostos ativos (toque abre edição do protocolo) */}
                <div className="flex flex-wrap gap-2">
                  {protocol.map((pr) => {
                    const comp = compoundById(pr.compoundId);
                    return (
                      <button
                        key={pr.uid}
                        type="button"
                        onClick={() => { setConfigOpen(true); setEditingUid(pr.uid); }}
                        className="inline-flex min-h-11 cursor-pointer touch-manipulation items-center gap-1.5 rounded-full border border-border bg-muted/40 px-3 text-xs font-semibold text-foreground transition-colors hover:border-primary/50 hover:bg-primary/5"
                      >
                        <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: comp.color }} />
                        <span>{comp.short}</span>
                        <span className="text-muted-foreground tabular-nums">{n0(getDoseMg(pr))} mg</span>
                      </button>
                    );
                  })}
                </div>

                {/* CTA único primário (abre a gaveta para registrar hoje / outra data / ver histórico) */}
                <Button size="lg" className="h-11 w-full" onClick={() => setDoseSheetOpen(true)}>
                  <Syringe aria-hidden="true" />
                  + Registrar aplicação
                </Button>
              </FramePanel>
            </Frame>

            {/* ───────── Curva interativa com switch 1x/sem vs 2x/sem no cabeçalho ───────── */}
            <Frame>
              <FrameHeader className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <div className="flex min-w-0 flex-1 basis-48 items-center gap-3">
                  <IconTile variant="soft" size="sm" className="text-primary" aria-hidden="true"><Waves aria-hidden="true" /></IconTile>
                  <div className="flex min-w-0 flex-col gap-px">
                    <FrameTitle role="heading" aria-level={2}>Liberação diária · mg/dia</FrameTitle>
                    <FrameDescription>Simulação do depósito da injeção — não é o exame de sangue.</FrameDescription>
                  </div>
                </div>
                {canSplit && splitStats ? (
                  <div role="group" aria-label="Comparar frequência no gráfico" className="grid w-full grid-cols-2 gap-1 rounded-xl bg-muted p-1 sm:w-auto">
                    <button
                      type="button"
                      aria-pressed={!compare2x}
                      onClick={() => setCompare2x(false)}
                      className={cn(
                        'min-h-10 cursor-pointer touch-manipulation rounded-lg border-0 px-2.5 font-[inherit] text-xs font-bold whitespace-nowrap transition-[background-color,color,box-shadow] duration-150 select-none',
                        !compare2x ? 'bg-card text-foreground shadow-sm' : 'bg-transparent text-muted-foreground hover:text-foreground',
                      )}
                    >
                      Atual ({n0(stats.swingPct)}%)
                    </button>
                    <button
                      type="button"
                      aria-pressed={compare2x}
                      onClick={() => setCompare2x(true)}
                      className={cn(
                        'min-h-10 cursor-pointer touch-manipulation rounded-lg border-0 px-2.5 font-[inherit] text-xs font-bold whitespace-nowrap transition-[background-color,color,box-shadow] duration-150 select-none',
                        compare2x ? 'bg-card text-primary shadow-sm' : 'bg-transparent text-muted-foreground hover:text-foreground',
                      )}
                    >
                      2x/sem (≈{n0(splitStats.swingPct)}%)
                    </button>
                  </div>
                ) : null}
              </FrameHeader>
              <FramePanel className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {series.seriesPerItem.map((s, index) => {
                      const off = hidden.has(s.item.uid);
                      const dashed = series.seriesPerItem.length > 1 ? radarDash(index) : '';
                      return (
                        <button
                          key={s.item.uid}
                          type="button"
                          aria-pressed={!off}
                          title={off ? 'Mostrar no gráfico' : 'Esconder do gráfico'}
                          onClick={() => setHidden((prev) => { const next = new Set(prev); if (off) next.delete(s.item.uid); else next.add(s.item.uid); return next; })}
                          className={cn('flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-transparent px-3 text-xs text-foreground transition-colors hover:bg-muted', off && 'text-muted-foreground line-through')}
                        >
                          <svg aria-hidden="true" width="18" height="6" viewBox="0 0 20 6" className={cn('shrink-0', off && 'opacity-30')}>
                            <line x1="1" x2="19" y1="3" y2="3" stroke={s.comp.color} strokeWidth="2.5" strokeLinecap="round" strokeDasharray={dashed ? dashed.split(' ').map((n) => Number(n) / 2.2).join(' ') : undefined} />
                          </svg>
                          {s.comp.short}
                        </button>
                      );
                    })}
                  </div>
                  <ToggleGroup value={[String(weeks)]} onValueChange={(next) => { if (next[0]) setWeeks(Number(next[0])); }} variant="outline" size="sm" spacing={0} aria-label="Período mostrado" className="w-fit">
                    {WEEK_OPTIONS.map((w) => <ToggleGroupItem key={w} value={String(w)} className="h-9 min-w-10 px-2 text-xs">{w}s</ToggleGroupItem>)}
                  </ToggleGroup>
                </div>

                <RadarChart series={series} compare={compare} stats={stats} weeks={weeks} examDay={testoInProtocol && testoRow ? examDay : null} hidden={hidden} dayLabel={dayLabel} todayDay={todayDay} />

                {/* Faixa compacta de insight (atualiza ao vivo no switch Atual vs 2x/sem) */}
                <div className={cn(
                  'flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs',
                  compare2x && compareStats
                    ? 'border-primary/40 bg-primary/8 text-foreground'
                    : stats.stability === 'alto'
                      ? 'border-warning/50 bg-warning/10 text-foreground'
                      : 'border-border bg-muted/50 text-foreground',
                )}>
                  <Lightbulb aria-hidden="true" className={cn('mt-0.5 size-4 shrink-0', compare2x ? 'text-primary' : 'text-warning-foreground dark:text-warning')} />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    {compare2x && compareStats ? (
                      <>
                        <strong className="font-semibold tabular-nums">
                          Simulação 2x/sem: oscilação ≈{n0(compareStats.swingPct)}% (antes {n0(stats.swingPct)}%)
                        </strong>
                        <span className="text-muted-foreground tabular-nums">
                          Pico {n1(compareStats.peakMg)} · Vale {n1(compareStats.troughMg)} · Média {n1(compareStats.avgDailyMg)} mg/dia. Mesma dose semanal — converse com seu médico antes de mudar.
                        </span>
                      </>
                    ) : (
                      <>
                        <strong className="font-semibold tabular-nums">
                          Oscilação {n0(stats.swingPct)}% ({stats.stability === 'alto' ? 'Montanha-russa' : stab.label})
                          {splitHelps && splitStats ? ` · Dividir 2x/sem reduz para ≈${n0(splitStats.swingPct)}%` : ''}
                        </strong>
                        <span className="text-muted-foreground tabular-nums">
                          Pico {n0(stats.peakMg)} · Vale {n0(stats.troughMg)} · Média {n1(stats.avgDailyMg)} mg/dia (simulação).
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {showExamLink ? (
                  <Alert variant="info">
                    <Info aria-hidden="true" />
                    <AlertTitle>Ligando com o seu exame de testosterona</AlertTitle>
                    <AlertDescription>
                      <p className="m-0">
                        Foi colhido {daysAfterShot === 0 ? 'no dia da aplicação' : `${daysAfterShot} dia(s) depois da aplicação`}, {examPoint}. {examHint}
                      </p>
                    </AlertDescription>
                  </Alert>
                ) : null}

                {!stats.settled ? (
                  <Alert variant="info">
                    <Info aria-hidden="true" />
                    <AlertTitle>O nível ainda está subindo neste período</AlertTitle>
                    <AlertDescription>
                      <p className="m-0">Estabiliza por volta da semana {settleWeek}; os números acima são do último trecho mostrado.</p>
                    </AlertDescription>
                  </Alert>
                ) : null}

                <details className="group rounded-lg border border-border">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
                    Como ler este gráfico e barra de estabilidade
                    <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-open:rotate-180 motion-reduce:transition-none" />
                  </summary>
                  <div className="flex flex-col gap-3 border-t border-border px-3 py-3">
                    <div className="flex flex-col gap-1.5">
                      <p className="m-0 text-xs font-medium text-foreground">{verdict.head}<span className="font-normal text-muted-foreground">{verdict.rest}</span></p>
                      <div aria-hidden="true" className="flex h-2 w-full items-center gap-0.5">
                        {Array.from({ length: 10 }).map((_, idx) => (
                          <span key={idx} className={cn('h-2 flex-1 rounded-full', idx < meterOn ? meterTone : 'bg-foreground/10')} />
                        ))}
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                        <span>Estável</span>
                        <span className="font-semibold text-foreground tabular-nums">{stab.label} · {n0(stats.swingPct)}%</span>
                        <span>Montanha-russa</span>
                      </div>
                    </div>
                    <ul className="m-0 grid list-none gap-x-5 gap-y-1.5 p-0 text-xs text-muted-foreground sm:grid-cols-2">
                      <li className="flex items-start gap-2">
                        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" className="mt-0.5 shrink-0 text-foreground"><path d="M7,2L12.5,12H1.5Z" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" /></svg>
                        <span><strong className="font-medium text-foreground">Aplicação prevista:</strong> triângulo vazado na base.</span>
                      </li>
                      {usingLog ? (
                        <li className="flex items-start gap-2">
                          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" className="mt-0.5 shrink-0 text-foreground"><circle cx="7" cy="7" r="5.5" fill="currentColor" /></svg>
                          <span><strong className="font-medium text-foreground">Aplicação registrada:</strong> bolinha cheia no dia anotado.</span>
                        </li>
                      ) : null}
                      <li className="flex items-start gap-2"><span aria-hidden="true" className="mt-0.5 size-3 shrink-0 rounded-full border-2 border-foreground" /><span><strong className="font-medium text-foreground">Pico e vale:</strong> pontos mais alto e mais baixo estimados.</span></li>
                      <li className="flex items-start gap-2"><span aria-hidden="true" className="mt-0.5 size-3 shrink-0 rounded-sm bg-muted-foreground/25" /><span><strong className="font-medium text-foreground">Faixa cinza:</strong> ciclo completo usado no cálculo.</span></li>
                    </ul>
                  </div>
                </details>
              </FramePanel>
            </Frame>

            {/* ───────── Ajustar meu protocolo: configuração (feita uma vez), recolhida para quem já tem protocolo ───────── */}
            <Frame>
          <FrameHeader className="relative min-h-14 flex-row items-center gap-3">
            <IconTile variant="soft" size="sm" className="text-info" aria-hidden="true"><FlaskConical aria-hidden="true" /></IconTile>
            <div className="flex min-w-0 flex-1 flex-col gap-px">
              <FrameTitle role="heading" aria-level={2}>
                <button
                  type="button"
                  aria-expanded={configOpen}
                  onClick={() => setConfigOpen((v) => !v)}
                  className="cursor-pointer border-0 bg-transparent p-0 text-start text-sm font-semibold text-foreground outline-none after:absolute after:inset-0 after:rounded-lg after:content-[''] focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
                >
                  Ajustar meu protocolo
                </button>
              </FrameTitle>
              <FrameDescription>
                {configOpen
                  ? 'O que você usa, quando começou e o ritmo do seu corpo. Fica salvo só neste aparelho.'
                  : protoSummary.map((x) => `${x.name} · ${x.detail}`).join(' + ')}
              </FrameDescription>
            </div>
            <ChevronDown aria-hidden="true" className={cn('size-5 shrink-0 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none', configOpen && 'rotate-180')} />
          </FrameHeader>

          {configOpen ? (
            <>
              {protocol.map((item, index) => (
                <FramePanel key={item.uid}>
                  <ProtocolItem
                    item={item} index={index} weeks={weeks}
                    dash={protocol.length > 1 ? radarDash(index) : ''}
                    canRemove={protocol.length > 1}
                    editing={editingUid === item.uid}
                    onEdit={() => setEditingUid(item.uid)}
                    onDone={() => setEditingUid(null)}
                    onUpdate={(patch) => update(item.uid, patch)}
                    onChangeCompound={(id) => changeCompound(item.uid, id)}
                    onChangeUnit={(unit) => changeUnit(item, unit)}
                    onExplain={() => setExplainId(item.compoundId)}
                    onRemove={() => { setEditingUid(null); setProtocol((prev) => (prev.length <= 1 ? prev : prev.filter((x) => x.uid !== item.uid))); }}
                  />
                </FramePanel>
              ))}

              <FramePanel className="flex flex-col gap-4">
                <button
                  type="button" onClick={add}
                  className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-transparent px-4 text-sm font-medium text-foreground transition-colors hover:border-primary/60 hover:bg-primary/5"
                >
                  <Plus aria-hidden="true" className="size-4" />
                  Adicionar outro composto
                </button>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="flex min-w-0 flex-col gap-2 rounded-lg border border-border px-3 py-3">
                    <span className="flex items-center gap-2 text-sm font-medium text-foreground"><CalendarDays aria-hidden="true" className="size-4 text-muted-foreground" />Quando começou? <span className="text-xs font-normal text-muted-foreground">(opcional)</span></span>
                    <Input id={START_DATE_ID} type="date" className="h-11" value={startDate} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setStartDate(e.target.value)} />
                    <span className="text-xs text-muted-foreground">Com a data, o gráfico mostra dias de verdade, o placar mostra a estimativa de hoje e o seu exame cai no dia certo, sozinho.</span>
                  </label>
                  <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border px-3 py-3">
                    <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-sm font-medium text-foreground">
                      <span className="flex items-center gap-2"><Gauge aria-hidden="true" className="size-4 text-muted-foreground" />Ritmo do seu corpo</span>
                      <Badge variant={variationPct === 0 ? 'outline' : 'info-light'}>{variationPct === 0 ? 'Na média' : variationPct > 0 ? `${variationPct}% mais rápido` : `${-variationPct}% mais devagar`}</Badge>
                    </span>
                    <Slider min={-30} max={30} step={5} value={[variationPct]} onValueChange={(v) => setVariationPct(Array.isArray(v) ? v[0] : v)} aria-label="Velocidade com que o corpo elimina, em relação à média" className="py-4" />
                    <span aria-hidden="true" className="flex justify-between text-xs text-muted-foreground"><span>Elimina devagar</span><span>Média</span><span>Elimina rápido</span></span>
                    <span className="text-xs text-muted-foreground">Cada pessoa elimina num ritmo. Deixe no meio se não souber.</span>
                  </div>
                </div>
              </FramePanel>

              <FramePanel className="flex flex-col gap-2">
                <span className="text-xs font-medium text-muted-foreground">Testar outro protocolo</span>
                <div className="flex flex-wrap gap-2">
                  {PRESETS.map((opt) => (
                    <Button
                      key={opt.kind}
                      variant="outline"
                      size="lg"
                      aria-pressed={activePreset === opt.kind}
                      onClick={() => preset(opt.kind)}
                      className={cn('h-11 px-3.5', activePreset === opt.kind && 'border-primary/50 bg-primary/10 text-primary hover:bg-primary/15')}
                    >
                      {opt.label}
                    </Button>
                  ))}
                </div>
                <span className="text-xs text-muted-foreground">São exemplos para ver como a curva muda. Tocar em um deles troca o que está cadastrado acima.</span>
              </FramePanel>
            </>
          ) : null}
        </Frame>
          </>
        ) : null}

        {/* ═══════════════ ABA 2 · EXAMES ═══════════════ */}
        {activeTab === 'exams' ? (
        <Frame>
          <FrameHeader className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
              <IconTile variant="soft" size="sm" className="text-success" aria-hidden="true"><Activity aria-hidden="true" /></IconTile>
              <div className="flex min-w-0 flex-col gap-px">
                <FrameTitle role="heading" aria-level={2}>Seus exames e este protocolo</FrameTitle>
                <FrameDescription>
                  {rows == null ? 'Buscando seus exames…' : `${markers.length} exames que estes compostos costumam mexer · ${withExam} já no app`}
                </FrameDescription>
              </div>
            </div>
          </FrameHeader>

          {/* Em que momento da curva o exame de testosterona foi colhido */}
          {testoInProtocol && testoStats ? (
            <FramePanel className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="m-0 flex items-center gap-2 text-sm font-semibold"><CalendarDays aria-hidden="true" className="size-4 text-muted-foreground" />Em que momento você colheu a testosterona?</h3>
                {testoRow ? <Badge variant="outline" className="tabular-nums">{testoRow.lastValue.toLocaleString('pt-BR')} {testoRow.unit ?? ''}{testoRow.lastDate ? ` · ${fullDate(testoRow.lastDate)}` : ''}</Badge> : null}
              </div>
              {!testoRow ? (
                <p className="m-0 text-sm text-muted-foreground">Ainda não há exame de testosterona total no app. Quando você enviar um, mostramos aqui se ele foi colhido perto do pico ou do vale — isso muda muito a leitura do número.</p>
              ) : (
                <>
                  {!autoInRange ? (
                    <Field label={autoDay != null ? 'O exame é de fora deste período. Arraste para simular outro dia:' : `Informe a data de início em "Ajustar meu protocolo", ou arraste até o dia da coleta: ${dayLabel(examDay)}`}>
                      <input type="range" min={0} max={totalDays} step={1} value={examDay} onChange={(e) => setManualLabDay(Number(e.target.value))} className="h-11 w-full accent-[var(--primary)]" aria-label="Dia da coleta do exame" />
                    </Field>
                  ) : null}
                  {/* Régua vale → pico com o marcador da coleta */}
                  <div className="flex flex-col gap-1.5" role="img" aria-label={`Coleta ${swingPos > 0.72 ? 'perto do pico' : swingPos < 0.28 ? 'perto do vale' : 'no meio da oscilação'}.`}>
                    <div className="relative h-2.5 rounded-full bg-muted">
                      <span aria-hidden="true" className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-destructive ring-2 ring-card" style={{ left: `${swingPos * 100}%` }} />
                    </div>
                    <div aria-hidden="true" className="flex justify-between text-xs text-muted-foreground"><span>Vale (antes de aplicar)</span><span>Pico (depois de aplicar)</span></div>
                  </div>
                  <p className="m-0 text-sm text-foreground">
                    {autoInRange ? <>Seu exame de {fullDate(testoRow.lastDate!)} caiu em <strong className="font-semibold">{dayLabel(examDay)}</strong>, </> : <>Nesse dia você estaria </>}
                    <strong className="font-semibold">{swingPos > 0.72 ? 'perto do pico' : swingPos < 0.28 ? 'perto do vale' : 'no meio da oscilação'}</strong>
                    {swingPos > 0.72 ? ': o número do laudo é dos mais altos do seu ciclo, não a sua média.' : swingPos < 0.28 ? ': o número do laudo é dos mais baixos do seu ciclo, não a sua média.' : ': o número do laudo fica próximo da sua média.'}
                  </p>
                  {daysAfterShot != null ? (
                    <p className="m-0 rounded-lg bg-muted/60 px-3 py-2 text-xs text-foreground">
                      <strong className="font-semibold">Para comparar exames, colha sempre no mesmo ponto da curva.</strong>{' '}
                      Esta coleta foi {daysAfterShot === 0 ? 'no dia da aplicação' : `${daysAfterShot} ${daysAfterShot === 1 ? 'dia' : 'dias'} depois da aplicação`}; repetir nesse mesmo intervalo deixa o próximo resultado comparável com este.
                    </p>
                  ) : null}
                  {nextDraws.length ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
                      <p className="m-0 text-sm text-foreground">
                        Próximas datas equivalentes: <strong className="font-semibold">{nextDraws.map(weekdayDate).join(' ou ')}</strong>
                        <span className="block text-xs text-muted-foreground">Servem para comparar com o exame anterior; quem define quando repetir é o seu médico.</span>
                      </p>
                      <Button variant="outline" size="lg" className="h-11" disabled={reminding} onClick={() => void remindNextDraw()}>
                        <BellPlus aria-hidden="true" />
                        Lembrar-me
                      </Button>
                    </div>
                  ) : daysAfterShot != null && !start ? (
                    <p className="m-0 text-xs text-muted-foreground">Informe a data de início do protocolo para ver as próximas datas equivalentes e criar um lembrete.</p>
                  ) : null}
                  {calibration && testoStats.peakMg > testoStats.troughMg ? (
                    <p className="m-0 text-xs text-muted-foreground tabular-nums">
                      <strong className="font-medium text-foreground">Ajustado com {calibration.n} exames seus:</strong> ao longo do ciclo sua testosterona ficaria entre ~{n0(testoStats.troughMg * calibration.lo)} e ~{n0(testoStats.peakMg * calibration.hi)} {testoRow.unit ?? ''}. A faixa é larga de propósito: é o quanto os seus exames se afastaram da curva.
                    </p>
                  ) : factor && afterSettle && testoStats.peakMg > testoStats.troughMg ? (
                    <p className="m-0 text-xs text-muted-foreground tabular-nums">
                      Estimativa grosseira, só para dar ideia: ao longo do ciclo sua testosterona ficaria entre ~{n0(testoStats.troughMg * factor)} e ~{n0(testoStats.peakMg * factor)} {testoRow.unit ?? ''}. Só outro exame, colhido em outro momento, confirma.
                    </p>
                  ) : !afterSettle ? (
                    <p className="m-0 text-xs text-muted-foreground">Nesse dia o nível ainda estava subindo (antes da semana {Math.ceil(testoStats.settleDay / 7)}); por isso não estimamos pico e vale a partir deste exame.</p>
                  ) : null}
                </>
              )}
            </FramePanel>
          ) : (
            <FramePanel>
              <p className="m-0 text-sm text-muted-foreground">Este protocolo não tem testosterona. Nesse caso o exame de testosterona mede a sua produção natural, que costuma cair enquanto se usa outros andrógenos.</p>
            </FramePanel>
          )}

          <FramePanel className="p-0!">
            {rowsFailed ? (
              <Alert variant="destructive" className="m-3">
                <TriangleAlert aria-hidden="true" />
                <AlertTitle>Não consegui buscar seus exames agora</AlertTitle>
                <AlertDescription><p className="m-0">A lista abaixo mostra o que acompanhar; os seus valores aparecem quando a conexão voltar.</p></AlertDescription>
              </Alert>
            ) : null}
            {alerts.length ? (
              <details className="group border-b border-border" open={alerts.length <= 2}>
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-4 py-2.5 text-sm font-semibold text-foreground [&::-webkit-details-marker]:hidden">
                  <span className="flex items-center gap-2">
                    <TriangleAlert aria-hidden="true" className="size-4 text-warning" />
                    Pontos de atenção
                    <Badge variant="warning-light" size="sm">{alerts.length}</Badge>
                  </span>
                  <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180" />
                </summary>
                <div className="flex flex-col gap-2.5 px-4 pb-3.5">
                  <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
                    {alerts.map((a) => (
                      <li key={a.key} className="flex items-start gap-2.5">
                        {a.level === 'atencao'
                          ? <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
                          : <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <strong className="text-sm font-medium text-foreground">{a.title}</strong>
                          <span className="text-xs text-muted-foreground">{a.text}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <Button variant="outline" size="lg" className="h-11" disabled={reminding} onClick={() => void remindExams()}><BellPlus aria-hidden="true" />Lembrar de fazer os exames</Button>
                    <span className="text-xs text-muted-foreground">Avisos pela faixa do seu laudo e pela evolução. Quem avalia é o médico.</span>
                  </div>
                </div>
              </details>
            ) : null}
            {stale.length ? (
              <p className="m-0 border-b border-border px-4 py-3 text-xs text-muted-foreground">
                <strong className="font-semibold text-foreground">Sem resultado recente:</strong>{' '}
                {stale.map((m) => `${m.label} (${m.monthsAgo == null ? 'nunca enviado' : `há ${m.monthsAgo} meses`})`).join(', ')}. Converse com o seu médico sobre quais acompanhar.
              </p>
            ) : null}
            <ul className="m-0 flex list-none flex-col divide-y divide-border p-0">
              {shownMarkers.map(({ marker, row }) => {
                const Dir = marker.direction === 'sobe' ? TrendingUp : marker.direction === 'cai' ? TrendingDown : Activity;
                return (
                  <li key={marker.key} className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <div className="flex min-w-0 items-start gap-3">
                      <IconTile variant="soft" size="sm" className="mt-0.5 text-muted-foreground" aria-hidden="true"><Dir aria-hidden="true" /></IconTile>
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium">
                          {marker.label}
                          <span className="text-xs font-normal text-muted-foreground">costuma {marker.direction === 'sobe' ? 'subir' : marker.direction === 'cai' ? 'cair' : 'variar'}</span>
                        </span>
                        <span className="text-xs text-muted-foreground">{marker.why}</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2 ps-10 sm:ps-0">
                      {rows == null ? (
                        <span className="text-xs text-muted-foreground">…</span>
                      ) : row ? (
                        <>
                          {row.points && row.points.length >= 2 ? (
                            <MarkerSpark points={row.points} protocolStart={start ? start.getTime() : null} protocolEnd={start ? start.getTime() + totalDays * DAY_MS : null} />
                          ) : null}
                          <span className="flex flex-col items-start sm:items-end">
                            <span className="text-sm font-semibold tabular-nums">
                              {row.points && row.points.length >= 2 && row.points[0].value != null && row.points[0].value !== row.lastValue ? <span className="font-normal text-muted-foreground">{row.points[0].value.toLocaleString('pt-BR')} → </span> : null}
                              {row.lastValue.toLocaleString('pt-BR')} {row.unit ?? ''}
                            </span>
                            {row.lastDate ? <span className="text-xs text-muted-foreground tabular-nums">{fullDate(row.lastDate)}{monthsAgo(row.lastDate) >= 6 ? ` · há ${monthsAgo(row.lastDate)} meses` : ''}</span> : null}
                          </span>
                          {row.refLow == null && row.refHigh == null
                            ? <Badge variant="outline">Sem faixa no laudo</Badge>
                            : <Badge variant={row.inRange ? 'success-light' : 'warning-light'}>{row.inRange ? 'Na faixa do laudo' : row.refHigh != null && row.lastValue > row.refHigh ? 'Acima da faixa do laudo' : 'Abaixo da faixa do laudo'}</Badge>}
                        </>
                      ) : (
                        <Badge variant="outline">Sem exame no app</Badge>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            {withExam > 0 && restMarkers.length > 0 ? (
              <div className="border-t border-border p-1.5">
                <Button variant="ghost" size="lg" className="h-11 w-full" aria-expanded={showAllMarkers} onClick={() => setShowAllMarkers((v) => !v)}>
                  {showAllMarkers ? 'Mostrar só os que já tenho' : `Ver mais ${restMarkers.length} ${restMarkers.length === 1 ? 'exame' : 'exames'} para acompanhar`}
                  <ChevronDown aria-hidden="true" className={cn('transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none', showAllMarkers && 'rotate-180')} />
                </Button>
              </div>
            ) : null}
          </FramePanel>

          <FrameFooter className="flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="m-0 text-xs text-muted-foreground">
              A faixa é a do seu laudo, que vale para quem não usa hormônio. Em reposição ou ciclo, o que conta é a avaliação do seu médico.
            </p>
            <div className="flex shrink-0 flex-wrap gap-2">
              <Button variant="outline" size="lg" className="h-11 px-3" onClick={() => navigate('/exams/create')}>Enviar exame</Button>
              <Button size="lg" className="h-11 px-3" onClick={askDrExame}>
                <Sparkles aria-hidden="true" />
                Perguntar ao Dr. Exame
                <span className="text-xs font-normal opacity-80 tabular-nums">💎 {CREDIT_COSTS.chat}</span>
              </Button>
            </div>
          </FrameFooter>
        </Frame>
        ) : null}

        {/* ═══════════════ ABA 3 · CONSULTA ═══════════════ */}
        {activeTab === 'consult' ? (
          <>
            {questions.length ? (
              <Frame>
                <FrameHeader className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
                    <IconTile variant="soft" size="sm" className="text-copper-600" aria-hidden="true"><ClipboardList aria-hidden="true" /></IconTile>
                    <div className="flex min-w-0 flex-col gap-px">
                      <FrameTitle role="heading" aria-level={2}>Para levar à consulta</FrameTitle>
                      <FrameDescription>Toque nas perguntas para marcar o que já conversou com seu médico</FrameDescription>
                    </div>
                  </div>
                </FrameHeader>
                <div className="flex flex-col gap-2">
                  {questions.map((q, i) => (
                    <div
                      key={q}
                      className="cursor-pointer"
                      onClick={(e) => { if (!(e.target as HTMLElement).closest('[data-slot="checkbox"]')) setAskedQuestions((prev) => ({ ...prev, [q]: !prev[q] })); }}
                    >
                      <CircleCheckboxRow
                        checked={!!askedQuestions[q]}
                        onCheckedChange={() => setAskedQuestions((prev) => ({ ...prev, [q]: !prev[q] }))}
                        title={`${i + 1}. ${q}`}
                      />
                    </div>
                  ))}
                </div>
                <FrameFooter className="flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="m-0 text-xs text-muted-foreground">O resumo junta o que você usa, seus exames e estas perguntas numa página. Quem decide é o médico.</p>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Button variant="outline" size="lg" className="h-11 px-3" onClick={() => void copyQuestions()}><Copy aria-hidden="true" />Copiar perguntas</Button>
                    <Button size="lg" className="h-11 px-3" onClick={printSummary}><Printer aria-hidden="true" />Resumo para a consulta</Button>
                  </div>
                </FrameFooter>
              </Frame>
            ) : (
              <Frame>
                <FramePanel className="flex flex-col gap-2">
                  <p className="m-0 text-sm text-muted-foreground">Envie seus exames para montar perguntas personalizadas para levar ao médico.</p>
                  <Button variant="outline" size="lg" className="h-11 self-start px-3" onClick={() => navigate('/exams/create')}>Enviar exame</Button>
                </FramePanel>
              </Frame>
            )}

            {/* ───────── Como calculamos ───────── */}
            <Frame>
              <FramePanel className="p-0!">
                <details className="group">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
                    Como o Radar chega nesses números
                    <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180" />
                  </summary>
                  <ol className="m-0 grid list-none gap-4 border-t border-border p-4 sm:grid-cols-2">
                    <li className="flex flex-col gap-1"><strong className="text-sm font-medium">1. Tira o peso do éster</strong><span className="text-xs text-muted-foreground">O frasco traz o hormônio preso a um éster, que é o que faz durar. Ex.: 250 mg de enantato têm 180 mg de testosterona de verdade.</span></li>
                    <li className="flex flex-col gap-1"><strong className="text-sm font-medium">2. Desenha a curva de cada aplicação</strong><span className="text-xs text-muted-foreground">Sobe até o pico e depois cai pela metade a cada meia-vida. Durateston é calculado como os 4 ésteres que ele realmente tem.</span></li>
                    <li className="flex flex-col gap-1"><strong className="text-sm font-medium">3. Soma as aplicações</strong><span className="text-xs text-muted-foreground">Antes de uma dose acabar, vem a próxima; o que sobrou soma com a nova até estabilizar (cerca de 5 meias-vidas).</span></li>
                    <li className="flex flex-col gap-1"><strong className="text-sm font-medium">4. Mede o trecho estável</strong><span className="text-xs text-muted-foreground">Pico, vale e "sobe e desce" (pico − vale, dividido pela média) saem do último ciclo completo de aplicações, a faixa cinza do gráfico.</span></li>
                  </ol>
                </details>
              </FramePanel>
              <FrameFooter>
                <p className="m-0 text-xs text-muted-foreground">
                  O Radar é educativo. Usa médias de estudos (meia-vida, tempo até o pico) que variam de pessoa para pessoa, e mostra o que entra no corpo, não o nível no sangue — isso só o exame mede. Não substitui prescrição nem acompanhamento médico, e não sugere doses. {Object.values(RADAR_FAMILIES).length} hormônios cobertos.
                </p>
              </FrameFooter>
            </Frame>
          </>
        ) : null}
      </div>

      {/* ───────── Gaveta (Sheet) de Aplicações e Histórico completo ───────── */}
      <Sheet open={doseSheetOpen} onOpenChange={setDoseSheetOpen} swipeDirection="down">
        <SheetContent side="bottom" className="max-h-[86vh] overflow-y-auto rounded-t-2xl p-4 pb-8">
          <SheetHeader className="p-0 pb-2 text-left">
            <SheetTitle className="text-base font-bold text-foreground">Registrar aplicação e histórico</SheetTitle>
          </SheetHeader>
          <DoseLog
            pid={pid}
            protocol={protocol}
            doses={doses}
            loading={dosesLoading}
            failed={dosesFailed}
            hasStartDate={!!startDate}
            onReload={() => setDosesTick((n) => n + 1)}
            onChange={setDoses}
          />
        </SheetContent>
      </Sheet>

      <CompoundExplainDialog compoundId={explainId} onClose={() => setExplainId(null)} />
    </PageContainer>
  );
}
