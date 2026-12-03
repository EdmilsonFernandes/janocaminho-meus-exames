import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Portal, Snackbar } from '@mui/material';
import MedicationIcon from '@mui/icons-material/Medication';
import { Checkbox as CheckboxPrimitive } from '@base-ui/react/checkbox';
import { CheckIcon, ArrowRightIcon } from 'lucide-react';
import { Frame, FrameHeader, FrameTitle, FrameDescription, FrameFooter } from '@/components/reui/frame';
import { IconTile } from '@/components/reui/patterns';
import { Badge } from '@/components/reui/badge';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { cn } from '@/lib/utils';
import { API_URL, token } from '../../config';
import { useSelectedPatient } from '../../patient-context';
import {
  dueTodayMedReminders, pendingTodayMeds, notifyRemindersChanged, REMINDERS_CHANGED_EVENT,
  type DueTodayMed, type MedReminderInput,
} from '../../utils/takenToday';

/**
 * "Remédios de hoje" (evolução 03/12, frente MEDS) — os lembretes de remédio de uso contínuo que
 * vencem HOJE para o paciente selecionado, com um círculo que marca como tomado em 1 toque.
 *
 * Por que existe: o "Pra você fazer" da Home ignora lembretes recorrentes (`PendenciasCard`
 * filtra `recurrence` — rotina não é pendência) e o remédio de todo dia só aparecia na aba
 * Medicamentos da Agenda. Quem toma remédio diariamente não tinha onde marcar na Home.
 *
 * Como marca: a MESMA API que a Agenda usa (`PUT /reminders/:id { done }`) — nenhuma rota nova.
 * Cuidado com a série: lembrete recorrente marcado como feito ROLA para a próxima ocorrência
 * (job do servidor, a cada 5 min). Por isso a linha marcada continua à vista com "Desfazer"
 * enquanto o servidor ainda a tem como feita; rolou, ela sai sozinha (nada mais para hoje).
 *
 * Contrato: `TodayMedsCard({ compact? })`. Busca os próprios dados, devolve `null` quando não há
 * remédio contínuo para hoje (nem título vazio). Trocou o paciente no avatar → a lista troca.
 * Depois de marcar/desfazer dispara `window` → `remindersChanged` (mesmo mecanismo de
 * `creditsChanged`/`notificationsChanged`) para os outros cartões recarregarem.
 *
 * Regra de saúde: "tomado" é AUTORRELATO da própria pessoa. O cartão é só registro — nunca
 * calcula atraso, adesão ou dose, e nenhum texto culpa por "pulou".
 */

export interface TodayMedsCardProps {
  /** Modo apertado da Home no celular: sem descrição e com menos respiro. */
  compact?: boolean;
}

type FetchLike = typeof fetch;

/** GET /reminders do paciente selecionado (sem paginação → o servidor devolve a lista inteira). Nunca lança: offline/erro → []. */
export async function loadTodayMedReminders(pid: string, fetchFn: FetchLike = fetch): Promise<MedReminderInput[]> {
  try {
    const r = await fetchFn(`${API_URL}/reminders?patientId=${encodeURIComponent(pid)}`, { headers: { Authorization: `Bearer ${token()}` } });
    if (!r.ok) return [];
    const body: unknown = await r.json();
    return Array.isArray(body) ? (body as MedReminderInput[]) : [];
  } catch {
    return []; // fetch-cache devolve 200-VAZIO quando offline sem cache → json() estoura → lista vazia
  }
}

/** Mesma chamada de conclusão da Agenda (`PUT /reminders/:id { done }`). Devolve `false` quando falha. */
export async function setReminderDone(id: string, done: boolean, fetchFn: FetchLike = fetch): Promise<boolean> {
  try {
    const r = await fetchFn(`${API_URL}/reminders/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
      body: JSON.stringify({ done }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

// ── Apresentação (pura) ──────────────────────────────────────────────────────────────────────

/** O círculo + a linha INTEIRA são o mesmo controle (≥ 44px de alvo). */
function TodayMedRow({ row, busy, onToggle }: { row: DueTodayMed; busy: boolean; onToggle: (row: DueTodayMed) => void }) {
  return (
    <div role="listitem">
      <CheckboxPrimitive.Root
        checked={row.done}
        disabled={busy}
        onCheckedChange={() => onToggle(row)}
        className={cn(
          'flex w-full items-start gap-3 rounded-xl border border-border/70 bg-card px-3.5 py-2.5 text-left transition-colors',
          'hover:border-primary/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background data-checked:bg-muted/35 data-disabled:opacity-60',
        )}
      >
        <span
          aria-hidden
          className={cn(
            'mt-0.5 grid size-5 shrink-0 place-content-center rounded-full border transition-colors',
            row.done ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card dark:bg-input/30',
          )}
        >
          <CheckboxPrimitive.Indicator className="grid place-content-center">
            <CheckIcon className="size-3.5" />
          </CheckboxPrimitive.Indicator>
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block break-words text-sm font-semibold text-foreground', row.done && 'line-through text-muted-foreground')}>
            {row.title}
          </span>
          <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
            {row.done ? 'Tomado · toque para desfazer' : `hoje às ${row.time}`}
          </span>
        </span>
      </CheckboxPrimitive.Root>
    </div>
  );
}

export interface TodayMedsViewProps {
  rows: DueTodayMed[];
  compact?: boolean;
  /** Ids com pedido em voo (linha desabilitada até o servidor responder). */
  busy?: ReadonlySet<string>;
  onToggle?: (row: DueTodayMed) => void;
  onSeeAll?: () => void;
}

/** Cartão em si — recebe a lista já calculada (`dueTodayMedReminders`), sem fetch nem relógio. */
export function TodayMedsView({ rows, compact, busy, onToggle, onSeeAll }: TodayMedsViewProps) {
  const pending = pendingTodayMeds(rows);
  const busySet = busy ?? new Set<string>();
  return (
    <Frame className="w-full" spacing={compact ? 'xs' : 'sm'} aria-label="Remédios de hoje">
      <FrameHeader>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <IconTile tone="primary" size="sm">
              <MedicationIcon sx={{ fontSize: 18 }} />
            </IconTile>
            <div className="min-w-0">
              <FrameTitle className="break-words font-['Poppins',sans-serif] text-base font-extrabold leading-tight text-foreground">
                Remédios de hoje
              </FrameTitle>
              {!compact && <FrameDescription className="text-xs">Marque o círculo ao tomar.</FrameDescription>}
            </div>
          </div>
          {pending > 0 ? (
            <Badge variant="primary-light" size="sm">{pending}</Badge>
          ) : (
            <Badge variant="success-light" size="sm">tudo marcado</Badge>
          )}
        </div>
      </FrameHeader>
      <div role="list" className="flex flex-col gap-2">
        {rows.map((row) => (
          <TodayMedRow key={row.id} row={row} busy={busySet.has(row.id)} onToggle={(r) => onToggle?.(r)} />
        ))}
      </div>
      <FrameFooter>
        <button
          type="button"
          onClick={onSeeAll}
          className={cn(
            'inline-flex min-h-11 items-center gap-1 rounded-lg text-sm font-semibold text-primary hover:underline',
            'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none',
          )}
        >
          Ver todos
          <ArrowRightIcon className="size-4" aria-hidden />
        </button>
      </FrameFooter>
    </Frame>
  );
}

// ── Contêiner (dados + interação) ────────────────────────────────────────────────────────────

type Toast = { seq: number; text: string; undoRow?: DueTodayMed };

export default function TodayMedsCard({ compact }: TodayMedsCardProps) {
  useReuiThemeSync();
  const [pid] = useSelectedPatient();
  const navigate = useNavigate();
  const [server, setServer] = useState<MedReminderInput[] | null>(null);
  const [now, setNow] = useState<number>(() => Date.now());
  /** Marcação otimista (id → done) enquanto o PUT não volta; casa com o servidor no próximo GET. */
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [toast, setToast] = useState<Toast | null>(null);
  const inFlight = useRef<Set<string>>(new Set());
  const toastSeq = useRef(0);

  useEffect(() => {
    if (!pid) return;
    let alive = true;
    setOverrides({});
    const load = async () => {
      const rows = await loadTodayMedReminders(pid);
      if (!alive) return;
      setServer(rows);
      setNow(Date.now());
      // o que o servidor já confirmou dispensa a otimista; o que está em voo continua valendo
      setOverrides((prev) => {
        const next: Record<string, boolean> = {};
        for (const [id, v] of Object.entries(prev)) if (inFlight.current.has(id)) next[id] = v;
        return next;
      });
    };
    void load();
    // Refetch leve no retorno à aba (padrão da casa — o push chega antes da lista atualizar).
    const refresh = () => { if (document.visibilityState === 'visible') void load(); };
    const onChanged = () => { void load(); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener(REMINDERS_CHANGED_EVENT, onChanged);
    return () => {
      alive = false;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener(REMINDERS_CHANGED_EVENT, onChanged);
    };
  }, [pid]);

  const rows = useMemo<DueTodayMed[]>(() => {
    if (!server || !pid) return [];
    return dueTodayMedReminders(server, now, pid).map((r) => (r.id in overrides ? { ...r, done: overrides[r.id] } : r));
  }, [server, now, pid, overrides]);

  const showToast = useCallback((text: string, undoRow?: DueTodayMed) => {
    toastSeq.current += 1;
    setToast({ seq: toastSeq.current, text, undoRow });
  }, []);

  const toggle = useCallback(async (row: DueTodayMed) => {
    if (inFlight.current.has(row.id)) return;
    inFlight.current.add(row.id);
    setBusy((prev) => new Set(prev).add(row.id));
    const target = !row.done;
    setOverrides((prev) => ({ ...prev, [row.id]: target })); // otimista: o círculo responde no toque
    try {
      const ok = await setReminderDone(row.id, target);
      if (ok) {
        showToast(target ? 'Tomado registrado.' : 'Desfeito.', target ? { ...row, done: true } : undefined);
        // Avisa este cartão e os outros ("Pra você fazer", Agenda): todo mundo recarrega os próprios dados.
        notifyRemindersChanged();
      } else {
        setOverrides((prev) => { const next = { ...prev }; delete next[row.id]; return next; }); // volta ao que o servidor tem
        showToast('Não foi possível salvar. Tente de novo.');
      }
    } finally {
      inFlight.current.delete(row.id);
      setBusy((prev) => { const n = new Set(prev); n.delete(row.id); return n; });
    }
  }, [showToast]);

  // Aviso curto próprio (em Portal): sobrevive ao cartão sumir quando o último de hoje é marcado.
  const toastEl = toast ? (
    <Portal>
      <Snackbar
        key={toast.seq}
        open
        autoHideDuration={toast.undoRow ? 6000 : 4000}
        onClose={(_e, reason) => { if (reason !== 'clickaway') setToast(null); }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        message={toast.text}
        action={toast.undoRow ? (
          <Button
            size="small"
            onClick={() => { if (toast.undoRow) { const r = toast.undoRow; setToast(null); void toggle(r); } }}
            sx={{ minHeight: 44, minWidth: 44, px: 1.5, color: '#5fc9c3', fontWeight: 800, textTransform: 'none' }}
          >
            Desfazer
          </Button>
        ) : undefined}
        sx={{ bottom: { xs: 'calc(88px + env(safe-area-inset-bottom, 0px))', sm: 24 } }}
      />
    </Portal>
  ) : null;

  if (rows.length === 0) return toastEl; // nada de remédio contínuo hoje → o cartão some (sem mobília, sem título vazio)

  return (
    <>
      <TodayMedsView
        rows={rows}
        compact={compact}
        busy={busy}
        onToggle={(row) => { void toggle(row); }}
        onSeeAll={() => navigate('/lembretes')}
      />
      {toastEl}
    </>
  );
}
