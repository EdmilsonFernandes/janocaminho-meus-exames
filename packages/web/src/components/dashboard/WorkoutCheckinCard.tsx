// CHECK-IN DE TREINO (plano de evolução 03/12/26, frente FIT) — "Treinou hoje?" em 3 toques, sem relógio.
// Contrato: `export default function WorkoutCheckinCard()` — autossuficiente (busca a própria semana e a
// meta de useHomePreferences); devolve null para quem não acompanha treino (meta null) ou está em
// "Semana de pausa". Quem monta na Home é o integrador (DashboardV2).
//
// Fluxo: tipo (Força · Cardio · Esporte/Luta · Caminhada) → esforço (Leve · Moderado · Pesado · No limite)
// + duração (NumberField, padrão 45 min; caminhada 30) → "Salvar". "Como o corpo está?" (sono, dor) é
// opcional e vem recolhido. "Descanso" não grava nada no servidor: mostra "Bom descanso" e lembra no
// aparelho para não perguntar de novo no dia. Dor ARTICULAR dois dias seguidos → nota calma (nunca
// prescreve, nunca proíbe). Nenhum tom de culpa: descanso faz parte, sequência não zera.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Box, type SxProps, type Theme } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronUp, Dumbbell, Moon, Undo2 } from 'lucide-react';
import { cn } from 'cn';
import { Frame, FramePanel } from '@/components/reui/frame';
import { IconTile } from '@/components/reui/patterns';
import { Badge } from '@/components/reui/badge';
import { NumberField, NumberFieldDecrement, NumberFieldGroup, NumberFieldIncrement, NumberFieldInput } from '@/components/reui/number-field';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Button } from '@/components/ui/button';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { useHomePreferences } from '../../utils/homePrefs';
import {
  DEFAULT_MINUTES, EFFORT_LABEL, KIND_LABEL, PAIN_LABEL, SLEEP_LABEL, WORKOUT_EFFORTS, WORKOUT_KINDS, WORKOUT_MAX_MINUTES, WORKOUT_MIN_MINUTES,
  WORKOUT_EVENT, articularTwoDaysInARow, checkinLine, deleteWorkoutCheckin, fetchWorkoutWeek, forgetRest, isWorkoutEffort, isWorkoutKind, loadPainLog,
  progressText, readRestToday, rememberRest, savePainLog, saveWorkoutCheckin, todayCheckin, weekSlots, withPain,
  type PainSignal, type SleepSignal, type WorkoutEffort, type WorkoutKind, type WorkoutSignals, type WorkoutWeek,
} from '../../utils/workout';

export type CheckinView = 'ask' | 'detail' | 'saved' | 'rest';

/** Pura: qual tela o cartão mostra a partir da semana e do lembrete de descanso. */
export function checkinView(week: Pick<WorkoutWeek, 'days' | 'today'>, restToday: boolean, step: 'ask' | 'detail' = 'ask'): CheckinView {
  if (todayCheckin(week)) return 'saved';
  if (restToday) return 'rest';
  return step;
}

/** Chips: 44px de altura e texto que quebra linha (fonte do sistema em 140% não corta palavra). */
const CHIP = 'h-11 px-3 text-sm whitespace-normal text-left';
export const NOTE_ARTICULAR = 'Dor articular duas vezes seguidas vale uma conversa com médico ou fisioterapeuta antes de voltar ao treino.';

function Caption({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('text-xs leading-snug text-muted-foreground', className)}>{children}</p>;
}

export function WeekDots({ week }: { week: Pick<WorkoutWeek, 'days' | 'weekStart' | 'today' | 'goal'> }) {
  const slots = weekSlots(week);
  const done = slots.filter((s) => s.done).map((s) => s.letter).join(', ');
  const progress = progressText({ done: week.days.length, goal: week.goal });  return (
    <div role="img" aria-label={`Treinos esta semana: ${progress}${done ? `. Dias feitos: ${done}` : ''}`} className="flex flex-col gap-1">
      <div aria-hidden="true" className="flex items-center gap-1">
        {slots.map((s) => (
          <span key={s.date} className="flex min-w-0 flex-1 flex-col items-center gap-0.5">
            <span
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-full border text-xs font-bold',
                s.done ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-muted-foreground',
                s.today && 'ring-2 ring-ring ring-offset-1 ring-offset-card',
              )}
            >
              {s.done ? '✓' : ''}
            </span>
            <span className={cn('text-xs font-semibold', s.today ? 'text-foreground' : 'text-muted-foreground')}>{s.letter}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export interface WorkoutCheckinBodyProps {
  view: CheckinView;
  week: WorkoutWeek;
  kind: WorkoutKind | null;
  effort: WorkoutEffort | null;
  minutes: number;
  signals: WorkoutSignals;
  showSignals: boolean;
  busy: boolean;
  /** Dor articular hoje e ontem → a nota calma aparece. */
  painNote: boolean;
  showGoalShortcut: boolean;
  onKind: (k: WorkoutKind) => void;
  onRest: () => void;
  onEffort: (e: WorkoutEffort) => void;
  onMinutes: (m: number) => void;
  onToggleSignals: () => void;
  onSignal: (patch: WorkoutSignals) => void;
  onBack: () => void;
  onSave: () => void;
  onUndo: () => void;
  onOpenGoal: () => void;
  onMarkWorkout: () => void;
}

/** A parte visual do cartão (sem dados próprios) — exportada para teste. */
export function WorkoutCheckinBody(p: WorkoutCheckinBodyProps) {
  const { week } = p;
  const goal = week.goal;
  const today = todayCheckin(week);
  const footer = (
    <>
      <WeekDots week={week} />
      <div className="flex flex-wrap items-center gap-2">
        <Caption className="font-semibold text-foreground">{progressText(week)}</Caption>
        {goal != null && week.streakWeeks > 0 && (
          <Badge variant="success-light" size="sm">{week.streakWeeks} {week.streakWeeks === 1 ? 'semana' : 'semanas'} seguidas</Badge>
        )}
        {p.showGoalShortcut && (
          <Button variant="outline" className="h-11 px-3 text-xs text-muted-foreground" onClick={p.onOpenGoal} data-testid="workout-goal">
            Meta: {goal != null ? `${goal} por semana` : 'não acompanha'} · alterar
          </Button>
        )}
      </div>
    </>
  );

  if (p.view === 'saved' && today) {
    return (
      <div className="flex flex-col gap-3" data-testid="workout-saved">
        <div className="flex items-start gap-3">
          <IconTile tone="success" size="sm" className="mt-0.5"><Dumbbell /></IconTile>
          <div className="min-w-0 flex-1">
            <Caption>Hoje</Caption>
            <p className="break-words text-base font-semibold leading-snug text-foreground">{checkinLine(today)}</p>
          </div>
        </div>
        {footer}
        {p.painNote && (
          <p role="note" data-testid="workout-pain-note" className="rounded-xl border border-warning/25 bg-warning/10 px-3 py-2 text-xs leading-snug text-foreground">
            {NOTE_ARTICULAR}
          </p>
        )}
        <Button variant="ghost" className="h-11 w-full text-muted-foreground" onClick={p.onUndo} disabled={p.busy}>
          <Undo2 /> Desfazer
        </Button>
      </div>
    );
  }

  if (p.view === 'rest') {
    return (
      <div className="flex flex-col gap-3" data-testid="workout-rest">
        <div className="flex items-start gap-3">
          <IconTile tone="info" size="sm" className="mt-0.5"><Moon /></IconTile>
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold leading-snug text-foreground">Bom descanso</p>
            <Caption>Descansar também faz parte. Quando voltar, é só marcar aqui.</Caption>
          </div>
        </div>
        {footer}
        <Button variant="outline" className="h-11 w-full" onClick={p.onMarkWorkout}>Registrei um treino</Button>
      </div>
    );
  }

  if (p.view === 'detail' && p.kind) {
    const minutes = Number.isFinite(p.minutes) ? p.minutes : DEFAULT_MINUTES[p.kind];
    return (
      <div className="flex flex-col gap-3" data-testid="workout-detail">
        <div className="flex items-start gap-3">
          <IconTile size="sm" className="mt-0.5"><Dumbbell /></IconTile>
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold leading-snug text-foreground">{KIND_LABEL[p.kind]} — como foi?</p>
            <Caption>Escolha o esforço e confirme a duração.</Caption>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Esforço</span>
          <ToggleGroup
            value={p.effort ? [p.effort] : []}
            onValueChange={(v) => { const e = v[0]; if (isWorkoutEffort(e)) p.onEffort(e); }}
            variant="outline" spacing={2} aria-label="Esforço do treino" className="w-full flex-wrap"
          >
            {WORKOUT_EFFORTS.map((e) => <ToggleGroupItem key={e} value={e} className={CHIP}>{EFFORT_LABEL[e]}</ToggleGroupItem>)}
          </ToggleGroup>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Duração</span>
          <NumberField
            value={minutes}
            onValueChange={(v) => p.onMinutes(typeof v === 'number' && Number.isFinite(v) ? v : DEFAULT_MINUTES[p.kind!])}
            min={WORKOUT_MIN_MINUTES} max={WORKOUT_MAX_MINUTES} step={5} largeStep={15} allowWheelScrub={false}
            format={{ maximumFractionDigits: 0 }} locale="pt-BR" className="w-full"
          >
            <NumberFieldGroup className="h-11 w-full">
              <NumberFieldDecrement aria-label="Diminuir duração" className="w-11 border-y-0 border-s-0 border-e border-solid border-input bg-transparent px-0 text-foreground" />
              <NumberFieldInput aria-label="Duração do treino em minutos" className="text-base font-semibold text-foreground" />
              <NumberFieldIncrement aria-label="Aumentar duração" className="w-11 border-y-0 border-e-0 border-s border-solid border-input bg-transparent px-0 text-foreground" />
            </NumberFieldGroup>
          </NumberField>
        </div>

        <Button variant="ghost" className="h-11 w-full justify-between text-muted-foreground" aria-expanded={p.showSignals} onClick={p.onToggleSignals}>
          <span className="text-left">Como o corpo está? <span className="text-xs">(opcional)</span></span>
          {p.showSignals ? <ChevronUp /> : <ChevronDown />}
        </Button>
        {p.showSignals && (
          <div className="flex flex-col gap-2 border-t border-border pt-2" data-testid="workout-signals">
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">Sono</span>
              <ToggleGroup
                value={p.signals.sleep ? [p.signals.sleep] : []}
                onValueChange={(v) => p.onSignal({ sleep: (v[0] ?? undefined) as SleepSignal | undefined })}
                variant="outline" spacing={2} aria-label="Como dormiu" className="w-full flex-wrap"
              >
                {(['bom', 'ruim'] as const).map((s) => <ToggleGroupItem key={s} value={s} className={CHIP}>{SLEEP_LABEL[s]}</ToggleGroupItem>)}
              </ToggleGroup>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">Dor</span>
              <ToggleGroup
                value={p.signals.pain ? [p.signals.pain] : []}
                onValueChange={(v) => p.onSignal({ pain: (v[0] ?? undefined) as PainSignal | undefined })}
                variant="outline" spacing={2} aria-label="Dor" className="w-full flex-wrap"
              >
                {(['muscular', 'articular', 'nenhuma'] as const).map((s) => <ToggleGroupItem key={s} value={s} className={CHIP}>{PAIN_LABEL[s]}</ToggleGroupItem>)}
              </ToggleGroup>
            </div>
          </div>
        )}

        <Button className="h-11 w-full text-base font-semibold" onClick={p.onSave} disabled={p.busy || !p.effort} data-testid="workout-save">Salvar</Button>
        <Button variant="ghost" className="h-11 w-full text-muted-foreground" onClick={p.onBack} disabled={p.busy}>Trocar o tipo</Button>
      </div>
    );
  }

  // 'ask' — a pergunta do dia
  return (
    <div className="flex flex-col gap-3" data-testid="workout-ask">
      <div className="flex items-start gap-3">
        <IconTile size="sm" className="mt-0.5"><Dumbbell /></IconTile>
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold leading-snug text-foreground">Treinou hoje?</p>
          <Caption>Em 3 toques a semana fica registrada — sem relógio.</Caption>
        </div>
      </div>
      <ToggleGroup
        value={[]}
        onValueChange={(v) => { const k = v[0]; if (isWorkoutKind(k)) p.onKind(k); }}
        variant="outline" spacing={2} aria-label="Tipo de treino" className="w-full flex-wrap"
      >
        {WORKOUT_KINDS.map((k) => <ToggleGroupItem key={k} value={k} className={CHIP}>{KIND_LABEL[k]}</ToggleGroupItem>)}
      </ToggleGroup>
      <Button variant="outline" className="h-11 w-full text-muted-foreground" onClick={p.onRest} data-testid="workout-rest-btn">Descanso</Button>
      {footer}
    </div>
  );
}

export interface WorkoutCheckinCardProps {
  sx?: SxProps<Theme>;
  /** Paciente selecionado (sem = o titular, resolvido no servidor). */
  patientId?: string | null;
  /** Atalho "Meta: N por semana · alterar" (leva a /sinais). Default true. */
  showGoalShortcut?: boolean;
}

export default function WorkoutCheckinCard({ sx, patientId = null, showGoalShortcut = true }: WorkoutCheckinCardProps = {}) {
  useReuiThemeSync();
  const navigate = useNavigate();
  const { prefs, loading: prefsLoading } = useHomePreferences(patientId);
  const [week, setWeek] = useState<WorkoutWeek | null>(null);
  const [loading, setLoading] = useState(true);
  const [step, setStep] = useState<'ask' | 'detail'>('ask');
  const [kind, setKind] = useState<WorkoutKind | null>(null);
  const [effort, setEffort] = useState<WorkoutEffort | null>(null);
  const [minutes, setMinutes] = useState(45);
  const [signals, setSignals] = useState<WorkoutSignals>({});
  const [showSignals, setShowSignals] = useState(false);
  const [busy, setBusy] = useState(false);
  const [restToday, setRestToday] = useState(false);
  const [painLog, setPainLog] = useState<Record<string, PainSignal>>({});

  // Regras de null do contrato: meta null (não acompanha) ou "Semana de pausa" valendo → não renderiza.
  const paused = prefs.workoutPausedUntil != null && Date.parse(prefs.workoutPausedUntil) > Date.now();
  const hidden = prefsLoading || prefs.workoutGoal == null || paused;

  const applyWeek = (w: WorkoutWeek) => {
    setWeek(w);
    setRestToday(readRestToday(w.today));
    setPainLog(loadPainLog(w.today, w.days));
  };

  useEffect(() => {
    if (hidden) return;
    let alive = true;
    setLoading(true);
    void fetchWorkoutWeek(patientId).then((w) => { if (alive && w) applyWeek(w); }).finally(() => { if (alive) setLoading(false); });
    // Outro lugar gravou/desfez (ex.: /sinais) ou a pessoa voltou ao app → a semana aqui também muda.
    const onChange = () => { void fetchWorkoutWeek(patientId, { force: true }).then((w) => { if (alive && w) applyWeek(w); }); };
    window.addEventListener(WORKOUT_EVENT, onChange);
    window.addEventListener('focus', onChange);
    return () => {
      alive = false;
      window.removeEventListener(WORKOUT_EVENT, onChange);
      window.removeEventListener('focus', onChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden, patientId]);

  // Hooks sempre antes de qualquer return (React #310).
  const view = useMemo(() => (week ? checkinView(week, restToday, step) : 'ask'), [week, restToday, step]);
  const painNote = useMemo(() => (week ? articularTwoDaysInARow(painLog, week.today) : false), [painLog, week]);

  if (hidden || loading || !week) return null;

  const pickKind = (k: WorkoutKind) => { setKind(k); setMinutes(DEFAULT_MINUTES[k]); setStep('detail'); };
  const save = async () => {
    if (!kind || !effort || busy) return;
    setBusy(true);
    try {
      const minutesOk = Number.isFinite(minutes) ? Math.min(WORKOUT_MAX_MINUTES, Math.max(WORKOUT_MIN_MINUTES, Math.round(minutes))) : DEFAULT_MINUTES[kind];
      const payload: WorkoutSignals = {};
      if (signals.sleep) payload.sleep = signals.sleep;
      if (signals.pain) payload.pain = signals.pain;
      const next = await saveWorkoutCheckin({ patientId: patientId ?? '', kind, effort, minutes: minutesOk, signals: Object.keys(payload).length ? payload : undefined });
      if (!next) return; // offline: mantém o passo para tentar de novo
      forgetRest();
      const log = withPain(painLog, next.today, payload.pain);
      savePainLog(log);
      applyWeek(next);
      setStep('ask'); setKind(null); setEffort(null); setShowSignals(false); setSignals({});
    } finally { setBusy(false); }
  };
  const undo = async () => {
    const t = todayCheckin(week);
    if (!t || busy) return;
    setBusy(true);
    try {
      const next = await deleteWorkoutCheckin(t.id);
      if (next) {
        const log = withPain(painLog, next.today, undefined);
        savePainLog(log);
        applyWeek(next);
      }
    } finally { setBusy(false); }
  };

  return (
    <Box sx={sx} data-testid="workout-checkin" aria-live="polite">
      <div className="dx-island [&_button]:font-[inherit]">
        <Frame spacing="sm">
          <FramePanel className="flex flex-col gap-1">
            <WorkoutCheckinBody
              view={view} week={week} kind={kind} effort={effort} minutes={minutes} signals={signals} showSignals={showSignals} busy={busy}
              painNote={painNote} showGoalShortcut={showGoalShortcut}
              onKind={pickKind}
              onRest={() => { rememberRest(week.today); setRestToday(true); }}
              onEffort={setEffort}
              onMinutes={setMinutes}
              onToggleSignals={() => setShowSignals((v) => !v)}
              onSignal={(patch) => setSignals((s) => ({ ...s, ...patch }))}
              onBack={() => setStep('ask')}
              onSave={() => void save()}
              onUndo={() => void undo()}
              onOpenGoal={() => navigate('/sinais')}
              onMarkWorkout={() => { forgetRest(); setRestToday(false); }}
            />
          </FramePanel>
        </Frame>
      </div>
    </Box>
  );
}
