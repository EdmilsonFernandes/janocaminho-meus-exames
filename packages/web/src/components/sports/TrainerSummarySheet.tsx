/**
 * "Resumo para meu personal" — bottom sheet com o resumo de 30 dias (plano de evolução 03/12/26,
 * proposta #5 do relatório do personal trainer).
 *
 * O que a pessoa vê, na ordem: (1) o aviso de que NADA é enviado sozinho; (2) a prévia do texto
 * que será copiado — treinos da semana × meta, peso/massa muscular, sono e energia, alertas de dor
 * articular; (3) o bloco "Incluir exames", COMEÇA DESMARCADO, um `CardCheckbox` por marcador
 * disponível — só o que ela marcar entra no texto; (4) "Copiar texto" (formato de WhatsApp).
 *
 * Privacidade: o servidor devolve os fatos da rotina e a lista de exames DISPONÍVEIS; o texto nasce
 * aqui no celular (utils/trainerSummary.ts), só com as chaves marcadas. Não há envio automático,
 * link público nem imagem gerada — quem envia é a pessoa, colando onde quiser.
 *
 * Estrutura: `TrainerSummaryPanel` (prévia + opt-in + copiar) e `TrainerSummaryEmpty` são puros
 * (props → tela, sem portal nem router) e é isso que o teste renderiza; o sheet padrão só busca,
 * guarda o estado de carga e navega para /medicoes no vazio.
 */
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, Dumbbell, Scale, ShieldCheck, TriangleAlert, X } from 'lucide-react';
import { cn } from 'cn';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Alert, AlertDescription, AlertTitle } from '@/components/reui/alert';
import { Badge } from '@/components/reui/badge';
import { CardCheckbox } from '@/components/reui/form-controls';
import { ListEmpty } from '@/components/reui/list-empty';
import { useReuiThemeSync } from '@/components/reui/useReuiThemeSync';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { copyText } from '../../utils/clipboard';
import {
  fetchTrainerSummary, formatTrainerSummaryText, hasRoutineData, markerRangeText, markerValueText, selectedMarkerCount, type TrainerSummary,
} from '../../utils/trainerSummary';

// ── prévia + opt-in + copiar (puro) ──────────────────────────────────────────

export interface TrainerSummaryPanelProps {
  summary: TrainerSummary;
  /** Copiador injetável (teste); padrão = utils/clipboard, que nunca rejeita. */
  copyFn?: (text: string) => Promise<boolean>;
}

type CopyState = 'idle' | 'ok' | 'fail';

/** Alvo de toque ≥ 44px que cresce com a fonte: altura mínima fixa + respiro em rem, rótulo quebra linha. */
const TOUCH_BUTTON = 'h-auto min-h-11 whitespace-normal py-2 text-start leading-snug [overflow-wrap:anywhere]';

export function TrainerSummaryPanel({ summary, copyFn = copyText }: TrainerSummaryPanelProps) {
  // Opt-in de exames: começa DESMARCADO — nada de exame entra no texto sem marcação explícita.
  const [selected, setSelected] = useState<string[]>([]);
  const [copyState, setCopyState] = useState<CopyState>('idle');
  const text = useMemo(() => formatTrainerSummaryText(summary, selected), [summary, selected]);
  const picked = selectedMarkerCount(summary, selected);

  const toggle = (key: string, on: boolean) => {
    setCopyState('idle');
    setSelected((cur) => (on ? [...cur.filter((k) => k !== key), key] : cur.filter((k) => k !== key)));
  };
  const copy = async () => {
    const ok = await copyFn(text);
    setCopyState(ok ? 'ok' : 'fail');
  };

  const hint = copyState === 'ok'
    ? 'Texto copiado. Cole no WhatsApp do seu personal ou nutricionista.'
    : copyState === 'fail'
      ? 'Não consegui copiar sozinho. Selecione o texto da prévia acima e copie à mão.'
      : picked > 0
        ? `${picked} ${picked === 1 ? 'exame incluído' : 'exames incluídos'} no texto. Desmarque o que não quiser enviar.`
        : 'O texto não leva nenhum exame. Marque abaixo só o que quiser incluir.';

  return (
    <div className="dx-island flex min-w-0 flex-col gap-4" data-testid="trainer-summary-panel">
      <Alert variant="info">
        <ShieldCheck aria-hidden="true" />
        <AlertTitle>Nada é enviado sozinho</AlertTitle>
        <AlertDescription>Você copia o texto e envia para quem quiser. O app não compartilha com ninguém.</AlertDescription>
      </Alert>

      {/* Prévia: exatamente o texto que será copiado */}
      <section className="flex min-w-0 flex-col gap-2" aria-labelledby="trainer-summary-preview-title">
        <h3 id="trainer-summary-preview-title" className="m-0 text-sm font-semibold">Prévia do texto</h3>
        <div
          data-testid="trainer-summary-preview"
          tabIndex={0}
          aria-label="Texto do resumo. Se a cópia falhar, selecione aqui e copie à mão."
          className="max-h-72 overflow-y-auto rounded-xl border border-border bg-card p-3 text-sm leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] select-text"
        >
          {text}
        </div>
      </section>

      {/* Incluir exames: opt-in, um cartão por marcador disponível */}
      <section className="flex min-w-0 flex-col gap-2" aria-labelledby="trainer-summary-exams-title">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h3 id="trainer-summary-exams-title" className="m-0 text-sm font-semibold">Incluir exames (opcional)</h3>
          <Badge variant={picked > 0 ? 'primary-light' : 'outline'} data-testid="trainer-summary-exams-badge">
            {picked > 0 ? `${picked} ${picked === 1 ? 'selecionado' : 'selecionados'}` : 'Nenhum selecionado'}
          </Badge>
        </div>
        {summary.markers.length ? (
          <div role="group" aria-label="Exames que podem entrar no texto" className="flex min-w-0 flex-col gap-2">
            {summary.markers.map((m) => (
              <CardCheckbox
                key={m.key}
                checked={selected.includes(m.key)}
                onCheckedChange={(on) => toggle(m.key, on)}
                title={m.label}
                description={`${markerValueText(m)} · exame de ${m.last.date} · ${markerRangeText(m)}`}
                className="min-h-11 [overflow-wrap:anywhere]"
              />
            ))}
          </div>
        ) : (
          <p className="m-0 text-sm text-muted-foreground">Nenhum exame recente para incluir.</p>
        )}
      </section>

      <div className="flex min-w-0 flex-col gap-2">
        <Button size="lg" className={cn(TOUCH_BUTTON, 'w-full')} onClick={() => void copy()} data-testid="trainer-summary-copy">
          <Copy aria-hidden="true" />
          {copyState === 'ok' ? 'Copiado' : 'Copiar texto'}
        </Button>
        <p
          role="status"
          aria-live="polite"
          data-testid="trainer-summary-copy-status"
          className={cn('m-0 text-sm leading-relaxed [overflow-wrap:anywhere]', copyState === 'fail' ? 'font-medium text-foreground' : 'text-muted-foreground')}
        >
          {hint}
        </p>
      </div>
    </div>
  );
}

// ── vazio honesto (puro) ─────────────────────────────────────────────────────

export function TrainerSummaryEmpty({ onGoMeasure }: { onGoMeasure: () => void }) {
  return (
    <ListEmpty
      icon={<Scale aria-hidden="true" />}
      title="Nada registrado nos últimos 30 dias"
      description="Sem treino e sem peso neste período. Registre um treino ou o seu peso em Medições: o resumo fica pronto na hora."
      action={(
        <Button size="lg" className={cn(TOUCH_BUTTON, 'text-center')} onClick={onGoMeasure} data-testid="trainer-summary-go-measure">
          Ir para Medições
        </Button>
      )}
    />
  );
}

// ── carga e erro ─────────────────────────────────────────────────────────────

function LoadingSkeleton() {
  return (
    <div className="flex flex-col gap-4" role="status" aria-label="Carregando seu resumo" data-testid="trainer-summary-loading">
      <Skeleton className="h-16 w-full rounded-xl" />
      <Skeleton className="h-40 w-full rounded-xl" />
      <Skeleton className="h-11 w-full rounded-lg" />
    </div>
  );
}

// ── o sheet (busca + portal) ─────────────────────────────────────────────────

const SHEET_STYLE: CSSProperties = {
  maxWidth: 480,
  margin: '0 auto',
  maxHeight: '90dvh',
  overflowY: 'auto',
  borderTopLeftRadius: 28,
  borderTopRightRadius: 28,
  paddingBottom: 'max(24px, env(safe-area-inset-bottom))',
};

type LoadState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; summary: TrainerSummary };

export interface TrainerSummarySheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientId: string | null | undefined;
}

export default function TrainerSummarySheet({ open, onOpenChange, patientId }: TrainerSummarySheetProps) {
  useReuiThemeSync();
  const navigate = useNavigate();
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setState({ status: 'loading' });
    fetchTrainerSummary(patientId)
      .then((summary) => { if (active) setState({ status: 'ready', summary }); })
      .catch(() => { if (active) setState({ status: 'error' }); });
    return () => { active = false; };
  }, [open, patientId, retryTick]);

  const goMeasure = () => { onOpenChange(false); navigate('/medicoes'); };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" showCloseButton={false} className="dx-island" style={SHEET_STYLE}>
        <div aria-hidden="true" className="mx-auto mb-1 h-1.5 w-10 shrink-0 rounded-full bg-muted-foreground/25" />
        <SheetHeader>
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-col gap-0.5">
              <SheetTitle className="flex items-center gap-2 [overflow-wrap:anywhere]">
                <Dumbbell className="size-4 shrink-0 text-primary" aria-hidden="true" />
                Resumo para meu personal
              </SheetTitle>
              <SheetDescription>Últimos 30 dias de treino, peso, sono e energia, num texto pronto para o WhatsApp.</SheetDescription>
            </div>
            <Button variant="ghost" size="icon-lg" className="-me-2 -mt-1 size-11 shrink-0 bg-transparent" aria-label="Fechar" onClick={() => onOpenChange(false)}>
              <X aria-hidden="true" />
            </Button>
          </div>
        </SheetHeader>
        <div className="flex min-w-0 flex-col gap-4 px-4 pb-2" data-testid="trainer-summary-body">
          {state.status === 'loading' ? <LoadingSkeleton /> : null}
          {state.status === 'error' ? (
            <Alert variant="destructive">
              <TriangleAlert aria-hidden="true" />
              <AlertTitle>Não foi possível montar seu resumo</AlertTitle>
              <AlertDescription>
                <p className="m-0">Sem conexão ou o servidor está fora do ar agora.</p>
                <Button variant="outline" size="lg" className={cn(TOUCH_BUTTON, 'mt-2 w-full')} onClick={() => setRetryTick((t) => t + 1)}>
                  Tentar de novo
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
          {state.status === 'ready' ? (
            hasRoutineData(state.summary)
              ? <TrainerSummaryPanel key={retryTick} summary={state.summary} />
              : <TrainerSummaryEmpty onGoMeasure={goMeasure} />
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
