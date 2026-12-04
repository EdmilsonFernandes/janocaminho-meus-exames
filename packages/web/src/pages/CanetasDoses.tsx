/**
 * Canetas & Doses — /canetas-doses (02/12/26).
 *
 * Mounjaro, Ozempic, Wegovy, tirzepatida e retatrutida: simular a dose (ampola pronta, pó + água
 * ou cliques da caneta) e acompanhar o tratamento — estoque do frasco, rodízio do local, curva
 * estimada no corpo e lembrete semanal na Agenda.
 *
 * Plano ReUI: superfície operacional · família Frame. Resumo primeiro: quem já ativou um
 * tratamento vê o dia da próxima dose, o estoque e "Registrar aplicação" antes do simulador
 * (que fica recolhido). Quem chega pela primeira vez vê o simulador.
 *
 * Simulação educativa: só faz conta com os números da receita e do rótulo. Não indica dose.
 * Guardado na conta (GET/PUT /api/glp1, uma linha por paciente) com cópia no aparelho
 * (`dx-glp1-v1:<paciente>`) para abrir sem internet; vale o que foi salvo por último. A página
 * pública grava em `:anon` e esta tela herda na primeira abertura.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useNotify, useNotificationContext } from 'react-admin';
import { BellPlus, Check, ChevronDown, ChevronRight, Clock, TriangleAlert, FlaskConical, MoreVertical, Package, Pencil, Pill, Plus, RefreshCw, Scale, Syringe, TestTubeDiagonal, Trash2, Waves, XCircle } from 'lucide-react';
import { cn } from 'cn';
import { API_URL, token } from '../config';
import { useSelectedPatient } from '../patient-context';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { Badge } from '@/components/reui/badge';
import { IconTile } from '@/components/reui/icon-tile';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { BodyMap } from '@/components/glp1/body-map';
import { InjectorPenIcon } from '@/components/glp1/icons';
import { LevelCurve } from '@/components/glp1/level-curve';
import { WeightTrend } from '@/components/glp1/weight-trend';
import { DEFAULT_SIM, Glp1Simulator, deriveSim, type SimState } from '@/components/glp1/glp1-simulator';
import { ABDOMEN_SITES, DRUGS, doseQuickOptions, nextSite, siteInfo, stockInfo, type DrugId, type SiteId, type SiteMode, type WeightPoint } from '@/utils/glp1Calculator';

const DAY = 86_400_000;
const KEY = (pid: string | null | undefined) => `dx-glp1-v1:${pid || 'anon'}`;

interface Protocol { label: string; drug: DrugId; totalMg: number; doseMg: number; howTo: string; startedAt: string; stockSince: string }
interface LogEntry { id: string; takenAt: string; mg: number; site: SiteId }
interface Saved { sim: SimState; protocol: Protocol | null; log: LogEntry[]; savedAt?: number }

function load(pid: string | null | undefined): Saved {
  try {
    const raw = localStorage.getItem(KEY(pid)) ?? localStorage.getItem(KEY(null));
    if (raw) {
      const p = JSON.parse(raw) as Partial<Saved>;
      return { sim: { ...DEFAULT_SIM, ...(p.sim ?? {}) }, protocol: p.protocol ?? null, log: Array.isArray(p.log) ? p.log : [], savedAt: Number(p.savedAt) || 0 };
    }
  } catch { /* dado corrompido: começa do zero */ }
  return { sim: DEFAULT_SIM, protocol: null, log: [] };
}

const num = (n: number, d = 2) => n.toLocaleString('pt-BR', { maximumFractionDigits: d });
const dayLabel = (d: Date) => d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' });
const shortDay = (d: Date) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
const toInputDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

/** Mesmo princípio ativo, nomes diferentes: serve para não oferecer o que já está na lista. */
const SAME_DRUG: Record<DrugId, RegExp | null> = {
  tirzepatida: /tirzepatid|mounjaro|zepbound/i,
  semaglutida: /semaglutid|ozempic|wegovy|rybelsus/i,
  retatrutida: null, // sem registro: não entra em Meus Medicamentos (sem preço nem base de interações)
};
/** Nome que vai para Meus Medicamentos: a marca quando é caneta, o princípio ativo quando é frasco. */
function medName(p: Protocol): string {
  const brand = /^(Mounjaro|Ozempic|Wegovy)\b/.exec(p.label)?.[1];
  return brand ?? DRUGS[p.drug].name;
}
const MED_SKIP = (pid: string | null | undefined, drug: DrugId) => `dx-glp1-med-skip:${pid || 'anon'}:${drug}`;

const EXAMS = ['Glicemia', 'Hemoglobina glicada', 'Lipase e amilase', 'Creatinina', 'TGO e TGP', 'Colesterol e triglicérides', 'Vitamina B12'];

export default function CanetasDosesPage() {
  useReuiThemeSync();
  const notify = useNotify();
  const navigate = useNavigate();
  const [pid] = useSelectedPatient();
  // aviso desta tela não acompanha a pessoa para outra rota (ex.: a calculadora pública)
  const { resetNotifications } = useNotificationContext();
  useEffect(() => () => resetNotifications(), [resetNotifications]);

  const [data, setRaw] = useState<Saved>(() => load(pid));
  const [loadedFor, setLoadedFor] = useState(pid);
  const [synced, setSynced] = useState(false);
  const dirty = useRef(false);
  /** Toda mudança feita pela pessoa carimba a hora e marca para enviar à conta. */
  const setData = (fn: (d: Saved) => Saved) => { dirty.current = true; setRaw((d) => ({ ...fn(d), savedAt: Date.now() })); };
  const [simOpen, setSimOpen] = useState(false);
  /** 'edit' preserva o estoque atual (ajusta dose/frasco sem zerar o ciclo); 'new-vial' inicia novo frasco. */
  const [simModeAction, setSimModeAction] = useState<'edit' | 'new-vial'>('new-vial');
  const [endDialogOpen, setEndDialogOpen] = useState(false);
  const simCardRef = useRef<HTMLDivElement>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [siteMode, setSiteMode] = useState<SiteMode>(() => {
    try { return localStorage.getItem(`dx-glp1-sitemode:${pid || 'anon'}`) === 'corpo' ? 'corpo' : 'abdomen'; } catch { return 'abdomen'; }
  });
  const [site, setSite] = useState<SiteId>('abd-se');
  const [logDoseMg, setLogDoseMg] = useState<number>(5);
  const [customDoseOpen, setCustomDoseOpen] = useState(false);
  const [customDoseText, setCustomDoseText] = useState('');
  const [when, setWhen] = useState(() => toInputDate(new Date()));
  const [busy, setBusy] = useState(false);
  /** null = ainda não sei; true = já está em Meus Medicamentos (ou a pessoa dispensou). */
  const [medKnown, setMedKnown] = useState<boolean | null>(null);
  const [medAdded, setMedAdded] = useState(false);

  // troca de perfil (titular ↔ dependente): cada um tem o seu tratamento
  useEffect(() => { if (pid !== loadedFor) { dirty.current = false; setSynced(false); setRaw(load(pid)); setLoadedFor(pid); } }, [pid, loadedFor]);
  useEffect(() => { try { localStorage.setItem(KEY(loadedFor), JSON.stringify(data)); } catch { /* armazenamento cheio */ } }, [data, loadedFor]);

  // Conta ↔ aparelho: ao abrir, vale o que foi salvo por último. Sem internet, segue com o do aparelho.
  useEffect(() => {
    if (!pid || pid !== loadedFor) return;
    let alive = true;
    fetch(`${API_URL}/glp1?patientId=${encodeURIComponent(pid)}`, { headers: { Authorization: `Bearer ${token()}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!alive) return;
        const remote = (j?.data ?? null) as Saved | null;
        setRaw((cur) => {
          const localHas = !!cur.protocol || cur.log.length > 0;
          if (remote && (!localHas || (Number(remote.savedAt) || 0) >= (cur.savedAt ?? 0))) {
            return { sim: { ...DEFAULT_SIM, ...remote.sim }, protocol: remote.protocol ?? null, log: Array.isArray(remote.log) ? remote.log : [], savedAt: Number(remote.savedAt) || 0 };
          }
          if (localHas) dirty.current = true; // o aparelho tem algo que a conta ainda não tem
          return cur;
        });
        setSynced(true);
      })
      .catch(() => { /* offline: tenta de novo na próxima abertura */ });
    return () => { alive = false; };
  }, [pid, loadedFor]);

  useEffect(() => {
    if (!synced || !pid || pid !== loadedFor || !dirty.current) return;
    const t = window.setTimeout(() => {
      dirty.current = false;
      fetch(`${API_URL}/glp1`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` }, body: JSON.stringify({ patientId: pid, data }) })
        .then((r) => { if (!r.ok) dirty.current = true; })
        .catch(() => { dirty.current = true; });
    }, 900);
    return () => window.clearTimeout(t);
  }, [data, synced, pid, loadedFor]);

  const { sim, protocol, log } = data;
  const derived = useMemo(() => deriveSim(sim), [sim]);
  const sorted = useMemo(() => [...log].sort((a, b) => Date.parse(b.takenAt) - Date.parse(a.takenAt)), [log]);
  const last = sorted[0] ?? null;
  const suggested = useMemo(() => nextSite(log, siteMode), [log, siteMode]);
  const changeSiteMode = (next: SiteMode) => {
    setSiteMode(next);
    try { localStorage.setItem(`dx-glp1-sitemode:${pid || 'anon'}`, next); } catch { /* */ }
    const poolIds = next === 'abdomen' ? ABDOMEN_SITES.map((s) => s.id as string) : [];
    const curFits = next === 'abdomen' ? poolIds.includes(site) : !ABDOMEN_SITES.some((s) => s.id === site);
    if (!curFits) setSite(nextSite(log, next));
  };

  const usedMg = protocol ? log.filter((l) => Date.parse(l.takenAt) >= Date.parse(protocol.stockSince)).reduce((s, l) => s + l.mg, 0) : 0;
  const stock = protocol ? stockInfo(protocol.totalMg, protocol.doseMg, usedMg) : null;

  const today = startOfDay(new Date());
  const nextDose = last ? startOfDay(new Date(Date.parse(last.takenAt) + 7 * DAY)) : today;
  const daysToNext = Math.round((nextDose.getTime() - today.getTime()) / DAY);
  /** Estado do ciclo semanal — decide selo, título, barra e o peso do botão (sem falsa urgência). */
  const cycle: 'primeira' | 'em-dia' | 'amanha' | 'hoje' | 'atrasada' = !last ? 'primeira' : daysToNext >= 2 ? 'em-dia' : daysToNext === 1 ? 'amanha' : daysToNext === 0 ? 'hoje' : 'atrasada';
  const due = cycle === 'primeira' || cycle === 'hoje' || cycle === 'atrasada';
  /** Dia do ciclo de 7 (1 = dia da última aplicação). */
  const cycleDay = last ? Math.min(7, Math.max(1, 8 - daysToNext)) : 0;
  const weekdayShort = (d: Date) => d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '');
  const cycleTitle = cycle === 'primeira' ? 'Registre a primeira aplicação'
    : cycle === 'em-dia' ? `Próxima em ${daysToNext} dias`
    : cycle === 'amanha' ? 'Próxima amanhã'
    : cycle === 'hoje' ? 'Hoje é dia de aplicar'
    : `Atrasada há ${-daysToNext} ${daysToNext === -1 ? 'dia' : 'dias'}`;

  const drug = DRUGS[protocol?.drug ?? derived.drug];
  const curveDoses = useMemo(() => {
    if (log.length) return log.map((l) => ({ at: Date.parse(l.takenAt), mg: l.mg }));
    // sem registro: simula uma dose por semana, com a próxima hoje
    const now = Date.now();
    return [-4, -3, -2, -1, 0, 1].map((w) => ({ at: now + w * 7 * DAY, mg: derived.doseMg || 0 })).filter((x) => x.mg > 0);
  }, [log, derived.doseMg]);

  // Sugestão de levar o tratamento para Meus Medicamentos (preço em farmácia, interações, resumo do médico).
  const activeDrug = data.protocol?.drug ?? null;
  useEffect(() => {
    setMedAdded(false);
    const rx = activeDrug ? SAME_DRUG[activeDrug] : null;
    if (!pid || !activeDrug || !rx) { setMedKnown(null); return; }
    if (localStorage.getItem(MED_SKIP(pid, activeDrug))) { setMedKnown(true); return; }
    let alive = true;
    fetch(`${API_URL}/medications?patientId=${encodeURIComponent(pid)}&active=true`, { headers: { Authorization: `Bearer ${token()}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((list) => { if (alive && Array.isArray(list)) setMedKnown(list.some((m: { name?: string }) => rx.test(String(m?.name ?? '')))); })
      .catch(() => { /* offline: não oferece */ });
    return () => { alive = false; };
  }, [pid, activeDrug]);

  const addToMeds = async () => {
    if (!protocol || !pid || busy) return;
    setBusy(true);
    try {
      const pen = /^(Mounjaro|Ozempic|Wegovy)\b/.test(protocol.label);
      const r = await fetch(`${API_URL}/medications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ patientId: pid, name: medName(protocol), dosage: `${num(protocol.doseMg)} mg`, frequency: '1 vez por semana', startedAt: protocol.startedAt, notes: `Adicionado por Canetas & Doses (${protocol.label}).`, ...(pen ? { packQty: 1 } : {}) }),
      });
      if (!r.ok) throw new Error(String(r.status));
      setMedAdded(true);
      notify('Adicionado aos Meus Medicamentos.', { type: 'success' });
    } catch {
      notify('Não foi possível adicionar agora. Tente de novo.', { type: 'error' });
    } finally { setBusy(false); }
  };
  const skipMeds = () => { if (activeDrug) { try { localStorage.setItem(MED_SKIP(pid, activeDrug), '1'); } catch { /* */ } } setMedKnown(true); };

  // Peso ao longo do tratamento (Medições › peso): a linha do peso ao lado das aplicações.
  const [weights, setWeights] = useState<WeightPoint[]>([]);
  const [savingWeight, setSavingWeight] = useState(false);
  const hasProtocol = !!data.protocol;
  useEffect(() => {
    if (!pid || !hasProtocol) { setWeights([]); return; }
    let alive = true;
    fetch(`${API_URL}/measurements?patientId=${encodeURIComponent(pid)}&type=WEIGHT&_start=0&_end=200`, { headers: { Authorization: `Bearer ${token()}` } })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => { if (alive && Array.isArray(rows)) setWeights(rows.map((m: { measuredAt: string; value: number }) => ({ at: Date.parse(m.measuredAt), kg: Number(m.value) })).filter((w: WeightPoint) => Number.isFinite(w.at) && Number.isFinite(w.kg))); })
      .catch(() => { /* offline: o cartão mostra o convite para registrar */ });
    return () => { alive = false; };
  }, [pid, hasProtocol]);
  const addWeight = async (kgValue: number) => {
    if (!pid || savingWeight) return;
    setSavingWeight(true);
    try {
      const r = await fetch(`${API_URL}/measurements`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ patientId: pid, type: 'WEIGHT', value: kgValue, unit: 'kg', measuredAt: toInputDate(new Date()) }),
      });
      if (!r.ok) throw new Error(String(r.status));
      const m = await r.json();
      setWeights((w) => [...w, { at: Date.parse(m.measuredAt), kg: Number(m.value) }]);
      notify('Peso registrado.', { type: 'success' });
    } catch { notify('Não foi possível registrar o peso agora. Tente de novo.', { type: 'error' }); }
    finally { setSavingWeight(false); }
  };

  const createReminder = async (p: Protocol) => {
    if (!pid) return false;
    const due = new Date(nextDose.getTime() <= today.getTime() ? Date.now() + 7 * DAY : nextDose.getTime()); due.setHours(8, 0, 0, 0);
    const r = await fetch(`${API_URL}/reminders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
      body: JSON.stringify({ patientId: pid, title: `Aplicar ${p.label}`, dueDate: due.toISOString(), type: 'medicamento', recurrence: 'semanal', note: `${num(p.doseMg)} mg · ${p.howTo}. Faça o rodízio do local (veja em Canetas & Doses).` }),
    });
    return r.ok;
  };

  const activate = async () => {
    if (!derived.valid || busy) return;
    setBusy(true);
    const nowIso = new Date().toISOString();
    const editingExisting = !!protocol && simModeAction === 'edit';
    const p: Protocol = {
      label: derived.label,
      drug: derived.drug,
      totalMg: derived.totalMg,
      doseMg: derived.doseMg,
      howTo: derived.howTo,
      startedAt: protocol?.startedAt ?? nowIso,
      // Editar protocolo mantém a data de início do frasco atual; novo frasco recomeça o estoque hoje.
      stockSince: editingExisting ? protocol.stockSince : startOfDay(new Date()).toISOString(),
    };
    setData((d) => ({ ...d, protocol: p }));
    setSimOpen(false);
    setSimModeAction('new-vial');
    try {
      const ok = protocol ? true : await createReminder(p);
      notify(
        editingExisting
          ? 'Alterações do protocolo salvas.'
          : protocol
            ? 'Novo frasco ou caneta iniciado. O estoque recomeça hoje e seu histórico foi mantido.'
            : ok
              ? 'Tratamento ativado e lembrete semanal criado na Agenda.'
              : 'Tratamento ativado. Não deu para criar o lembrete agora; crie pela Agenda.',
        { type: ok ? 'success' : 'warning' },
      );
    } catch {
      notify('Tratamento ativado. Sem internet para criar o lembrete; crie pela Agenda.', { type: 'warning' });
    } finally { setBusy(false); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  };

  const openEditor = (action: 'edit' | 'new-vial') => {
    setSimModeAction(action);
    setSimOpen(true);
    window.setTimeout(() => simCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  };

  const quickDoses = useMemo(() => (protocol ? doseQuickOptions(protocol.drug, protocol.doseMg) : []), [protocol]);
  /** Converte qualquer dose em mg para UI ou cliques de acordo com o frasco/caneta atual. */
  const howToForDose = (mg: number): string => {
    if (!(mg > 0)) return '';
    const d = deriveSim(sim.mode === 'caneta' ? { ...sim, penDose: mg } : { ...sim, doseMg: mg });
    if (d.draw) return `${num(d.draw.units, 1)} UI`;
    if (d.pen) return `${d.pen.clicks} cliques`;
    return '';
  };

  const openLog = () => {
    const defaultDose = protocol?.doseMg ?? 5;
    setSite(suggested);
    setLogDoseMg(defaultDose);
    setCustomDoseOpen(false);
    setCustomDoseText(String(defaultDose).replace('.', ','));
    setWhen(toInputDate(new Date()));
    setLogOpen(true);
  };
  const saveLog = () => {
    if (!protocol) return;
    const dose = Number(logDoseMg);
    if (!(dose > 0) || dose > 50) { notify('Informe uma dose válida em mg.', { type: 'warning' }); return; }
    const [y, m, dd] = when.split('-').map(Number);
    const at = new Date(y, (m || 1) - 1, dd || 1, 12, 0, 0);
    if (at.getTime() > Date.now() + DAY) { notify('A data não pode ser no futuro.', { type: 'warning' }); return; }
    const entry: LogEntry = { id: `${Date.now()}`, takenAt: at.toISOString(), mg: dose, site };
    setData((d) => ({ ...d, log: [...d.log, entry] }));
    setLogOpen(false);
    notify(`Aplicação de ${num(dose)} mg registrada.`, { type: 'success' });
  };
  const removeLog = (id: string) => setData((d) => ({ ...d, log: d.log.filter((l) => l.id !== id) }));
  const [historyOpen, setHistoryOpen] = useState(false);
  const [toDelete, setToDelete] = useState<LogEntry | null>(null);
  const confirmEndProtocol = () => {
    setData((d) => ({ ...d, protocol: null }));
    setSimOpen(false);
    setEndDialogOpen(false);
    notify('Tratamento encerrado. Você voltou ao simulador — seu histórico continua guardado.', { type: 'info' });
  };

  const simulator = (
    <div className="flex flex-col gap-3">
      <Glp1Simulator value={sim} onChange={(next) => setData((d) => ({ ...d, sim: next }))} />
      <div className="flex flex-col gap-2">
        <Button size="lg" className="h-12 w-full text-base" disabled={!derived.valid || busy} onClick={() => void activate()}>
          {protocol
            ? simModeAction === 'edit'
              ? <><Check aria-hidden="true" />Salvar alterações</>
              : <><RefreshCw aria-hidden="true" />Iniciar novo frasco ou caneta</>
            : <><Plus aria-hidden="true" />Ativar tratamento e agendar</>}
        </Button>
        {protocol ? (
          <Button variant="ghost" size="lg" className="h-11 w-full text-muted-foreground" onClick={() => setSimOpen(false)}>
            Cancelar edição
          </Button>
        ) : null}
      </div>
      {!protocol ? <p className="m-0 text-center text-xs text-muted-foreground">Guarda o frasco ou a caneta, controla o estoque e cria um lembrete semanal na Agenda.</p> : null}
    </div>
  );

  return (
    <PageContainer width={760}>
      <PageHeader
        title="Canetas & Doses"
        subtitle="Tirzepatida, semaglutida e retatrutida"
        icon={<InjectorPenIcon size={26} />}
      />

      <div className="dx-island flex flex-col gap-4 [&_button]:font-[inherit]">
        {protocol && stock ? (
          <Frame>
            <FrameHeader className="flex-row items-center gap-3">
              <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
                <Badge variant={cycle === 'atrasada' ? 'warning-light' : cycle === 'em-dia' || cycle === 'amanha' ? 'success-light' : 'primary-light'} size="lg" className="gap-1">
                  {cycle === 'atrasada' ? <TriangleAlert className="size-3.5" aria-hidden="true" /> : cycle === 'em-dia' || cycle === 'amanha' ? <Check className="size-3.5" aria-hidden="true" /> : <Clock className="size-3.5" aria-hidden="true" />}
                  {cycle === 'atrasada' ? 'Dose atrasada' : cycle === 'em-dia' || cycle === 'amanha' ? 'Dose em dia' : cycle === 'hoje' ? 'Dia de aplicar' : 'Tratamento ativo'}
                </Badge>
                <FrameTitle role="heading" aria-level={2} className="text-lg leading-tight">{cycleTitle}{cycle === 'em-dia' || cycle === 'amanha' ? <span className="text-sm font-medium whitespace-nowrap text-muted-foreground"> · {weekdayShort(nextDose)}</span> : null}</FrameTitle>
              </div>
              {/* Menu de logística do tratamento ativo: editar, trocar frasco ou cancelar sem precisar caçar no rodapé */}
              <DropdownMenu>
                <DropdownMenuTrigger render={
                  <Button variant="outline" size="sm" aria-label="Editar ou gerenciar tratamento" className="min-h-11 gap-1 px-2.5 text-xs font-semibold">
                    <span>Editar</span>
                    <MoreVertical className="size-4" aria-hidden="true" />
                  </Button>
                } />
                <DropdownMenuContent align="end" className="dx-island w-60">
                  <DropdownMenuItem className="min-h-11 gap-2" onClick={() => openEditor('edit')}>
                    <Pencil className="size-4 text-primary" aria-hidden="true" />
                    Editar protocolo / dose
                  </DropdownMenuItem>
                  <DropdownMenuItem className="min-h-11 gap-2" onClick={() => openEditor('new-vial')}>
                    <RefreshCw className="size-4 text-primary" aria-hidden="true" />
                    Trocar frasco ou caneta
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="min-h-11 gap-2 text-destructive" onClick={() => setEndDialogOpen(true)}>
                    <XCircle className="size-4" aria-hidden="true" />
                    Cancelar / Encerrar tratamento
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </FrameHeader>
            <FramePanel className="flex flex-col gap-4">
              {/* ciclo de 7 dias: um traço por dia, hoje marcado — a pessoa vê onde está na semana sem ler */}
              {last ? (
                <div className="flex flex-col gap-1.5" role="img" aria-label={cycle === 'atrasada' ? `Ciclo semanal vencido há ${-daysToNext} ${daysToNext === -1 ? 'dia' : 'dias'}` : `Dia ${cycleDay} de 7 do ciclo semanal`}>
                  <div className="flex gap-1">
                    {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                      <span key={d} className={cn('h-2 flex-1 rounded-full', cycle === 'atrasada' ? 'bg-warning' : d < cycleDay ? 'bg-primary/45' : d === cycleDay ? 'bg-primary' : 'bg-muted')} />
                    ))}
                  </div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Aplicou {shortDay(new Date(last.takenAt))}</span>
                    <span className="font-medium text-foreground">{cycle === 'atrasada' ? 'semana vencida' : `hoje · dia ${cycleDay} de 7`}</span>
                    <span>{shortDay(nextDose)}</span>
                  </div>
                </div>
              ) : null}

              <div className="flex flex-col gap-0.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="m-0 min-w-0 truncate text-sm text-muted-foreground">{protocol.label}</p>
                  <button type="button" onClick={() => openEditor('edit')} className="-my-2 flex min-h-11 shrink-0 cursor-pointer items-center gap-1 rounded-lg border-0 bg-transparent px-2 font-[inherit] text-sm font-semibold text-primary hover:bg-primary/8"><Pencil className="size-3.5" aria-hidden="true" />Alterar dose</button>
                </div>
                <p className="m-0 text-2xl font-bold tracking-tight text-foreground tabular-nums">{num(protocol.doseMg)} mg <span className="text-base font-medium text-muted-foreground">· {protocol.howTo}</span></p>
              </div>

              {/* estoque vivo */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="flex items-center gap-1.5 font-medium text-foreground"><Package className="size-4 text-muted-foreground" aria-hidden="true" />Estoque</span>
                  <span className="text-muted-foreground tabular-nums">{stock.remainingDoses}/{Math.floor(protocol.totalMg / protocol.doseMg + 1e-9)} doses · {num(stock.remainingMg)} mg</span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={stock.pct} aria-valuemin={0} aria-valuemax={100} aria-label="Estoque restante">
                  <div className={cn('h-full origin-left rounded-full transition-transform duration-700 ease-out', stock.remainingDoses <= 1 ? 'bg-warning' : 'bg-primary')} style={{ transform: `scaleX(${stock.pct / 100})` }} />
                </div>
                <p className="m-0 text-xs text-muted-foreground">
                  {stock.remainingDoses === 0 ? 'Acabou. Simule o próximo frasco ou caneta abaixo.' : `Dura até ${shortDay(new Date(Math.max(nextDose.getTime(), today.getTime()) + (stock.remainingDoses - 1) * 7 * DAY))}, com uma dose por semana.`}
                </p>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5">
                <div className="flex min-w-0 flex-col">
                  <span className="text-xs text-muted-foreground">Próximo local (rodízio)</span>
                  <span className="truncate text-sm font-semibold text-foreground">{siteInfo(suggested).label}</span>
                </div>
                {last ? <span className="shrink-0 text-xs text-muted-foreground">último: {siteInfo(last.site).short}</span> : null}
              </div>

              {due ? (
                <Button size="lg" className="h-12 w-full text-base" onClick={openLog}><Syringe aria-hidden="true" />Registrar aplicação</Button>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <Button variant="outline" size="lg" className="h-12 w-full text-base" onClick={openLog}><Plus aria-hidden="true" />Registrar aplicação antes do dia</Button>
                  <p className="m-0 text-center text-xs text-muted-foreground">Você já aplicou nesta semana. Use só se aplicou de novo ou antecipou a dose.</p>
                </div>
              )}

              {last ? (
                <button type="button" onClick={() => setHistoryOpen(true)} className="-mx-1 flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-lg border-0 border-t border-solid border-border/70 bg-transparent px-1 pt-1 text-left font-[inherit] hover:bg-muted/60">
                  <span className="min-w-0 truncate text-xs text-muted-foreground">Última: <span className="font-medium text-foreground tabular-nums">{shortDay(new Date(last.takenAt))}</span> · {num(last.mg)} mg ({siteInfo(last.site).short})</span>
                  <span className="flex shrink-0 items-center gap-0.5 text-xs font-semibold text-primary">Histórico ({sorted.length})<ChevronRight className="size-4" aria-hidden="true" /></span>
                </button>
              ) : null}
            </FramePanel>
          </Frame>
        ) : null}

        {protocol && SAME_DRUG[protocol.drug] && (medAdded || medKnown === false) ? (
          <div className="flex flex-col gap-2.5 rounded-2xl border border-primary/30 bg-primary/6 p-4">
            <div className="flex items-start gap-3">
              <IconTile variant="soft" size="sm" className="shrink-0 text-primary" aria-hidden="true">{medAdded ? <Check aria-hidden="true" /> : <Pill aria-hidden="true" />}</IconTile>
              <div className="flex min-w-0 flex-col gap-0.5">
                <h2 className="m-0 text-sm font-semibold text-foreground">{medAdded ? `${medName(protocol)} está nos seus medicamentos` : `Adicionar ${medName(protocol)} aos Meus Medicamentos?`}</h2>
                <p className="m-0 text-sm text-muted-foreground">{medAdded ? 'Lá você compara o preço nas farmácias e confere interações com os outros remédios.' : 'Assim o app compara o preço nas farmácias, confere interações com os seus outros remédios e leva tudo para o resumo do médico.'}</p>
              </div>
            </div>
            {medAdded ? (
              <Button variant="outline" size="lg" className="h-11 w-full" onClick={() => navigate('/medicamentos')}>Ver Meus Medicamentos</Button>
            ) : (
              <div className="flex gap-2">
                <Button size="lg" className="h-11 flex-1" disabled={busy} onClick={() => void addToMeds()}><Plus aria-hidden="true" />Adicionar</Button>
                <Button variant="ghost" size="lg" className="h-11 text-muted-foreground" onClick={skipMeds}>Agora não</Button>
              </div>
            )}
          </div>
        ) : null}

        {protocol ? (
          <Frame>
            <FrameHeader className="flex-row items-center gap-3">
              <IconTile variant="soft" size="sm" className="text-primary" aria-hidden="true"><Scale aria-hidden="true" /></IconTile>
              <div className="flex min-w-0 flex-col gap-px">
                <FrameTitle role="heading" aria-level={2}>Seu peso no tratamento</FrameTitle>
                <FrameDescription>A evolução do peso ao lado de cada aplicação.</FrameDescription>
              </div>
            </FrameHeader>
            <FramePanel>
              <WeightTrend weights={weights} doses={log.map((l) => ({ at: Date.parse(l.takenAt), mg: l.mg }))} startedAt={Date.parse(protocol.startedAt)} onAdd={(v) => void addWeight(v)} saving={savingWeight} />
            </FramePanel>
          </Frame>
        ) : null}

        {!protocol ? simulator : null}

        <Frame>
          <FrameHeader className="flex-row items-center gap-3">
            <IconTile variant="soft" size="sm" className="text-primary" aria-hidden="true"><Waves aria-hidden="true" /></IconTile>
            <div className="flex min-w-0 flex-col gap-px">
              <FrameTitle role="heading" aria-level={2}>{drug.name} no corpo</FrameTitle>
              <FrameDescription>Pico em cerca de {drug.tmaxHours} h; cai pela metade a cada {drug.halfLifeDays} dias.</FrameDescription>
            </div>
          </FrameHeader>
          <FramePanel className="flex flex-col gap-2">
            <LevelCurve doses={curveDoses} drug={drug} simulated={!log.length} />
            <p className="m-0 text-sm text-muted-foreground">Perto do fim da semana o nível estimado já caiu bastante. É comum a fome voltar nesses dias.</p>
          </FramePanel>
        </Frame>

        {protocol ? (
          <div ref={simCardRef}>
            <Frame>
              <button type="button" onClick={() => setSimOpen((o) => !o)} aria-expanded={simOpen} className="flex min-h-14 w-full cursor-pointer touch-manipulation items-center gap-3 border-0 bg-transparent px-3 text-left font-[inherit] select-none">
                <IconTile variant="soft" size="sm" className="text-primary" aria-hidden="true"><FlaskConical aria-hidden="true" /></IconTile>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm font-semibold text-foreground">{simModeAction === 'edit' && simOpen ? 'Editando protocolo e dose' : 'Simular outra dose ou trocar de frasco'}</span>
                  <span className="text-xs text-muted-foreground">Ampola pronta, pó + água ou cliques da caneta</span>
                </span>
                <ChevronDown className={cn('size-5 text-muted-foreground transition-transform duration-200', simOpen && 'rotate-180')} aria-hidden="true" />
              </button>
              {simOpen ? <FramePanel>{simulator}</FramePanel> : null}
            </Frame>
          </div>
        ) : null}

        <Frame>
          <FrameHeader className="flex-row items-center gap-3">
            <IconTile variant="soft" size="sm" className="text-info" aria-hidden="true"><TestTubeDiagonal aria-hidden="true" /></IconTile>
            <div className="flex min-w-0 flex-col gap-px">
              <FrameTitle role="heading" aria-level={2}>Exames para conversar com o médico</FrameTitle>
              <FrameDescription>Os que costumam ser acompanhados durante o tratamento.</FrameDescription>
            </div>
          </FrameHeader>
          <FramePanel className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-1.5">{EXAMS.map((e) => <Badge key={e} variant="outline" size="xl">{e}</Badge>)}</div>
            <p className="m-0 text-sm text-muted-foreground">Envie o laudo e o Dr. Exame mostra a evolução de cada um. A Composição corporal ajuda a ver se o peso que saiu foi gordura ou músculo.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="lg" className="h-11 flex-1 px-3" onClick={() => navigate('/exams/create')}>Enviar exame</Button>
              <Button variant="outline" size="lg" className="h-11 flex-1 px-3" onClick={() => navigate('/composicao')}>Composição corporal</Button>
            </div>
          </FramePanel>
        </Frame>

        {protocol ? (
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="ghost" size="lg" className="h-11" disabled={busy} onClick={() => { setBusy(true); createReminder(protocol).then((ok) => notify(ok ? 'Lembrete semanal criado na Agenda.' : 'Não deu para criar o lembrete agora.', { type: ok ? 'success' : 'warning' })).catch(() => notify('Sem internet para criar o lembrete.', { type: 'warning' })).finally(() => setBusy(false)); }}><BellPlus aria-hidden="true" />Criar lembrete semanal</Button>
            <Button variant="ghost" size="lg" className="h-11 text-muted-foreground" onClick={() => setEndDialogOpen(true)}>Encerrar tratamento</Button>
          </div>
        ) : null}

        <p className="m-0 px-2 pb-2 text-center text-xs text-muted-foreground">
          Simulação educativa, sem caráter oficial. O Dr. Exame não indica dose: use os números da sua receita e siga sempre o seu médico.
        </p>
      </div>

      {/* Confirmação para cancelar ou encerrar o tratamento ativo (volta ao simulador limpo) */}
      <AlertDialog open={endDialogOpen} onOpenChange={setEndDialogOpen}>
        <AlertDialogContent className="dx-island">
          <AlertDialogHeader>
            <AlertDialogTitle>Encerrar ou cancelar tratamento?</AlertDialogTitle>
            <AlertDialogDescription>
              Deseja encerrar este tratamento ou cancelar caso tenha ativado por engano? Você volta na hora para o simulador e o seu histórico de aplicações continua guardado.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">Voltar</AlertDialogCancel>
            <AlertDialogAction variant="destructive" className="min-h-11" onClick={confirmEndProtocol}>
              Encerrar e voltar ao simulador
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
        <SheetContent side="bottom" className="dx-island mx-auto max-h-[85dvh] w-full max-w-md gap-0 overflow-y-auto rounded-t-2xl bg-card pb-[env(safe-area-inset-bottom)] text-foreground">
          <SheetHeader className="pb-2">
            <SheetTitle>Histórico de aplicações</SheetTitle>
            <SheetDescription>{sorted.length === 1 ? '1 aplicação registrada.' : `${sorted.length} aplicações registradas.`} Apagar um registro recalcula o estoque e a curva.</SheetDescription>
          </SheetHeader>
          <ul className="m-0 flex list-none flex-col px-4 pb-4">
            {sorted.map((l, i) => {
              const prev = sorted[i + 1];
              const gap = prev ? Math.round((startOfDay(new Date(l.takenAt)).getTime() - startOfDay(new Date(prev.takenAt)).getTime()) / DAY) : null;
              return (
                <li key={l.id} className="flex items-center gap-3 border-t border-border/70 py-1.5 first:border-t-0">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Syringe className="size-4" aria-hidden="true" /></span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-semibold text-foreground tabular-nums">{num(l.mg)} mg · {siteInfo(l.site).label}</span>
                    <span className="text-xs text-muted-foreground first-letter:uppercase">{dayLabel(new Date(l.takenAt))}{gap != null ? ` · ${gap} ${gap === 1 ? 'dia' : 'dias'} após a anterior` : ''}</span>
                  </span>
                  <Button variant="ghost" size="icon" className="size-11 text-muted-foreground" aria-label={`Apagar aplicação de ${shortDay(new Date(l.takenAt))}`} onClick={() => setToDelete(l)}><Trash2 aria-hidden="true" /></Button>
                </li>
              );
            })}
          </ul>
        </SheetContent>
      </Sheet>

      <AlertDialog open={!!toDelete} onOpenChange={(o) => { if (!o) setToDelete(null); }}>
        <AlertDialogContent className="dx-island">
          <AlertDialogHeader>
            <AlertDialogTitle>Apagar esta aplicação?</AlertDialogTitle>
            <AlertDialogDescription>
              {toDelete ? `${num(toDelete.mg)} mg em ${shortDay(new Date(toDelete.takenAt))} (${siteInfo(toDelete.site).short}). ` : ''}O estoque, a próxima dose e a curva serão recalculados.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">Manter</AlertDialogCancel>
            <AlertDialogAction variant="destructive" className="min-h-11" onClick={() => { if (toDelete) { removeLog(toDelete.id); if (sorted.length <= 1) setHistoryOpen(false); } setToDelete(null); }}>
              Apagar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Sheet open={logOpen} onOpenChange={setLogOpen}>
        <SheetContent side="bottom" className="dx-island mx-auto max-h-[92dvh] w-full max-w-md gap-0 overflow-y-auto rounded-t-2xl bg-card pb-[env(safe-area-inset-bottom,0px)] text-foreground">
          <SheetHeader className="pb-2">
            <SheetTitle>Onde você aplicou?</SheetTitle>
            <SheetDescription>Escolha a dose desta aplicação e toque no local.</SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-3 px-4">
            {/* Seletor de dose flexível (fracionamento livre: ex. 5 mg hoje e 2 mg depois) */}
            <div className="flex flex-col gap-2">
              <div role="radiogroup" aria-label="Dose desta aplicação" className="grid grid-cols-4 gap-1.5">
                {quickDoses.map((mg) => {
                  const on = !customDoseOpen && Math.abs(logDoseMg - mg) < 1e-6;
                  const sub = howToForDose(mg);
                  return (
                    <button
                      key={mg}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => { setCustomDoseOpen(false); setLogDoseMg(mg); }}
                      className={cn(
                        'flex min-h-13 cursor-pointer touch-manipulation flex-col items-center justify-center rounded-xl border border-solid px-1 py-1.5 font-[inherit] transition-colors select-none',
                        on ? 'border-primary bg-primary text-primary-foreground shadow-sm' : 'border-border bg-muted/40 text-foreground hover:bg-muted',
                      )}
                    >
                      <span className="text-sm leading-tight font-bold tabular-nums">{num(mg)} mg</span>
                      {on && sub ? <span className="mt-0.5 text-[10px] leading-none font-medium opacity-90 tabular-nums">{sub}</span> : null}
                    </button>
                  );
                })}
                <button
                  type="button"
                  role="radio"
                  aria-checked={customDoseOpen}
                  onClick={() => { setCustomDoseOpen(true); setCustomDoseText(String(logDoseMg).replace('.', ',')); }}
                  className={cn(
                    'flex min-h-13 cursor-pointer touch-manipulation flex-col items-center justify-center rounded-xl border border-solid px-1 py-1.5 font-[inherit] transition-colors select-none',
                    customDoseOpen ? 'border-primary bg-primary text-primary-foreground shadow-sm' : 'border-border bg-muted/40 text-foreground hover:bg-muted',
                  )}
                >
                  <span className="text-sm leading-tight font-bold">Outra</span>
                  {customDoseOpen && howToForDose(logDoseMg) ? <span className="mt-0.5 text-[10px] leading-none font-medium opacity-90 tabular-nums">{howToForDose(logDoseMg)}</span> : null}
                </button>
              </div>
              {customDoseOpen ? (
                <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2">
                  <label htmlFor="custom-log-dose" className="text-xs font-semibold text-muted-foreground whitespace-nowrap">Dose (mg):</label>
                  <Input
                    id="custom-log-dose"
                    inputMode="decimal"
                    value={customDoseText}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setCustomDoseText(raw);
                      const parsed = Number(raw.replace(',', '.'));
                      if (Number.isFinite(parsed) && parsed > 0) setLogDoseMg(parsed);
                    }}
                    placeholder="Ex.: 2,5"
                    className="h-11 flex-1 text-base tabular-nums"
                  />
                  {howToForDose(logDoseMg) ? (
                    <Badge variant="primary-light" size="sm" className="shrink-0 tabular-nums">{howToForDose(logDoseMg)}</Badge>
                  ) : null}
                </div>
              ) : null}
            </div>

            <BodyMap value={site} suggested={suggested} lastUsed={last?.site ?? null} mode={siteMode} onModeChange={changeSiteMode} onChange={setSite} />

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-muted-foreground">Dia da aplicação</span>
              <Input type="date" value={when} max={toInputDate(new Date())} onChange={(e) => setWhen(e.target.value)} className="h-11 text-base" />
            </label>
          </div>
          <SheetFooter>
            <Button size="lg" className="h-12 w-full text-base" onClick={saveLog}>
              Salvar aplicação ({num(logDoseMg)} mg)
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </PageContainer>
  );
}
