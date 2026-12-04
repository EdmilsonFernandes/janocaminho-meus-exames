import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowUp, Check, ChevronRight, ClipboardList, Clock, Upload } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { IconTile } from '@/components/reui/icon-tile';
import { Badge } from '@/components/reui/badge';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { API_URL, token } from '../../config';
import { ORDER_STATE, OrderProgress, orderDay, type ExamOrder, type OrderItem } from '../doctors/docs/OrderSheet';

/**
 * Pedidos de exames que os médicos fizeram para o paciente (04/12/26).
 * O paciente vê o que foi pedido e o que já voltou, envia o resultado já ligado ao pedido e
 * marca "já fiz" o que não passa pelo app (imagem, laudo em papel).
 */
export type PatientOrder = ExamOrder & { patientId: string; doctorId: string; doctorName: string; doctorSpecialty: string | null };

/** Pedido a que os PRÓXIMOS envios respondem (escolhido na tela de envio). null = nenhum. */
let orderForUploads: string | null = null;
export const setOrderForUploads = (id: string | null) => { orderForUploads = id; };
/** Chamado pelo envio do exame quando o servidor devolve o id: liga o exame ao pedido escolhido. */
export function linkUploadedExam(examId?: string | null): void {
  const orderId = orderForUploads;
  if (!orderId || !examId) return;
  void fetch(`${API_URL}/collection-checklist/orders/${orderId}/link`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` }, body: JSON.stringify({ examId }),
  }).catch(() => { /* sem conexão: o cruzamento automático por data continua valendo */ });
}

export function usePatientOrders(pid?: string | null) {
  const [orders, setOrders] = useState<PatientOrder[]>([]);
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => {
    try {
      const r = await fetch(`${API_URL}/collection-checklist/orders${pid ? `?patientId=${encodeURIComponent(pid)}` : ''}`, { headers: { Authorization: `Bearer ${token()}` } });
      if (r.ok) setOrders((await r.json()).orders ?? []);
    } catch { /* lista é complemento */ } finally { setLoaded(true); }
  }, [pid]);
  useEffect(() => { void load(); }, [load]);
  return { orders, loaded, reload: load };
}

const pendingOf = (o: ExamOrder) => o.items.filter((i) => i.status === 'pending').length;
const doctorLabel = (o: PatientOrder) => (/^dr/i.test(o.doctorName.trim()) ? o.doctorName : `Dr(a). ${o.doctorName}`);

/**
 * Tela de envio: "este exame é de um pedido médico?". Só aparece quando há pedido em aberto.
 * Com um pedido só em aberto, ele já vem escolhido (um toque troca para "não é de pedido").
 */
export function OrderLinkPicker({ pid, preselect }: { pid?: string | null; preselect?: string | null }) {
  useReuiThemeSync();
  const { orders, loaded } = usePatientOrders(pid);
  const open = orders.filter((o) => pendingOf(o) > 0);
  const [choice, setChoice] = useState<string | null | undefined>(undefined); // undefined = ainda não decidiu
  useEffect(() => {
    if (!loaded || choice !== undefined) return;
    const pre = preselect && open.some((o) => o.id === preselect) ? preselect : open.length === 1 ? open[0].id : null;
    setChoice(pre);
  }, [loaded, open, preselect, choice]);
  useEffect(() => { setOrderForUploads(choice ?? null); return () => setOrderForUploads(null); }, [choice]);
  if (!loaded || open.length === 0) return null;
  const Row = ({ id, title, text }: { id: string | null; title: string; text?: string }) => {
    const on = (choice ?? null) === id;
    return (
      <button type="button" role="radio" aria-checked={on} onClick={() => setChoice(id)}
        className={cn('flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-xl border border-solid px-3 py-2 text-left font-[inherit] transition-colors', on ? 'border-primary bg-primary/8' : 'border-border bg-card hover:bg-muted/60')}>
        <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-full border border-solid', on ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card')}>{on ? <Check className="size-3.5" aria-hidden="true" /> : null}</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-semibold text-foreground">{title}</span>
          {text ? <span className="text-xs text-muted-foreground">{text}</span> : null}
        </span>
      </button>
    );
  };
  return (
    <div className="dx-island mb-4">
      <div className="flex flex-col gap-2 rounded-2xl border border-solid border-border bg-card p-3.5" role="radiogroup" aria-label="Este exame é de um pedido médico?">
        <div className="flex items-center gap-2">
          <ClipboardList className="size-5 shrink-0 text-primary" aria-hidden="true" />
          <p className="m-0 text-sm font-semibold text-foreground">Este exame é de um pedido médico?</p>
        </div>
        <p className="m-0 text-xs text-muted-foreground">Assim o médico vê o resultado dentro do pedido que ele fez.</p>
        {open.slice(0, 4).map((o) => (
          <Row key={o.id} id={o.id} title={`Pedido de ${doctorLabel(o)}`} text={`De ${orderDay(o.createdAt)} · ${pendingOf(o) === 1 ? 'falta 1 exame' : `faltam ${pendingOf(o)} de ${o.total} exames`}`} />
        ))}
        <Row id={null} title="Não é de um pedido" />
      </div>
    </div>
  );
}

const num = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });

/** Cartão em "Meus médicos": os pedidos de cada médico, com o que falta. */
export function PatientOrdersCard({ pid }: { pid?: string | null }) {
  useReuiThemeSync();
  const navigate = useNavigate();
  const { orders, loaded, reload } = usePatientOrders(pid);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  if (!loaded || orders.length === 0) return null;
  const current = orders.find((o) => o.id === openId) ?? null;
  // em aberto primeiro; completos depois
  const sorted = [...orders].sort((a, b) => Number(pendingOf(b) > 0) - Number(pendingOf(a) > 0) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const list = showAll ? sorted : sorted.slice(0, 3);
  const openCount = orders.filter((o) => pendingOf(o) > 0).length;

  const mark = async (o: PatientOrder, it: OrderItem, done: boolean) => {
    setBusy(it.canonical);
    try {
      await fetch(`${API_URL}/collection-checklist/orders/${o.id}/done`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` }, body: JSON.stringify({ exam: it.name, done }) });
      await reload();
    } catch { /* sem conexão: fica como estava */ } finally { setBusy(null); }
  };
  const send = (o: PatientOrder) => { setOpenId(null); navigate(`/exams/create?order=${encodeURIComponent(o.id)}`); };

  return (
    <div className="dx-island mb-5">
      <Frame>
        <FrameHeader className="flex flex-row items-center gap-3">
          <IconTile variant="soft" size="sm" className="text-primary" aria-hidden="true"><ClipboardList aria-hidden="true" /></IconTile>
          <div className="flex min-w-0 flex-1 flex-col gap-px">
            <FrameTitle role="heading" aria-level={2}>Exames que seus médicos pediram</FrameTitle>
            <FrameDescription>{openCount > 0 ? (openCount === 1 ? '1 pedido com exame por fazer.' : `${openCount} pedidos com exame por fazer.`) : 'Todos os pedidos estão completos.'}</FrameDescription>
          </div>
        </FrameHeader>
        <FramePanel className="flex flex-col gap-2">
          {list.map((o) => (
            <button key={o.id} type="button" onClick={() => setOpenId(o.id)} aria-label={`Pedido de ${doctorLabel(o)}, de ${orderDay(o.createdAt)}: ${o.done} de ${o.total} feitos. Abrir`}
              className="flex w-full cursor-pointer flex-col gap-2 rounded-xl border border-solid border-border bg-card px-3.5 py-3 text-left font-[inherit] transition-colors hover:border-primary/50 hover:bg-primary/5">
              <span className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-sm font-semibold text-foreground">{doctorLabel(o)}</span>
                <Badge variant={ORDER_STATE[o.state].variant} size="sm">{o.state === 'waiting' ? 'Por fazer' : ORDER_STATE[o.state].label}</Badge>
              </span>
              <OrderProgress done={o.done} total={o.total} />
              <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>Pedido de {orderDay(o.createdAt)} · <span className="font-semibold text-foreground tabular-nums">{o.done} de {o.total}</span> feitos</span>
                <span className="flex shrink-0 items-center gap-0.5 font-semibold text-primary">Ver<ChevronRight className="size-4" aria-hidden="true" /></span>
              </span>
            </button>
          ))}
          {orders.length > 3 ? <Button variant="link" className="h-11 self-start bg-transparent px-1 text-sm font-semibold hover:bg-transparent" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Mostrar menos' : `Ver todos (${orders.length})`}</Button> : null}
        </FramePanel>
      </Frame>

      <Sheet open={!!current} onOpenChange={(o) => { if (!o) setOpenId(null); }}>
        <SheetContent side="bottom" className="mx-auto flex max-h-[92dvh] w-full max-w-md flex-col gap-0 rounded-t-2xl bg-background p-0 text-foreground">
          {current ? (
            <>
              <SheetHeader className="gap-2 border-b border-border bg-card px-4 pt-4 pb-3 pr-14">
                <div className="flex min-w-0 flex-col">
                  <SheetTitle className="text-lg font-semibold leading-tight">Pedido de {doctorLabel(current)}</SheetTitle>
                  <SheetDescription className="text-sm text-muted-foreground">De {orderDay(current.createdAt)}{current.dueAt && pendingOf(current) > 0 ? ` · fazer até ${orderDay(current.dueAt)}` : ''}</SheetDescription>
                </div>
                <div className="flex items-center gap-3">
                  <OrderProgress done={current.done} total={current.total} className="flex-1" />
                  <span className="shrink-0 text-xs font-semibold text-foreground tabular-nums">{current.done} de {current.total}</span>
                </div>
              </SheetHeader>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
                <ul className="m-0 flex list-none flex-col overflow-hidden rounded-xl border border-solid border-border bg-card p-0">
                  {current.items.map((it, i) => {
                    const r = it.result;
                    const side = r && r.isAbnormal ? (r.flag === 'HIGH' ? 'acima' : r.flag === 'LOW' ? 'abaixo' : 'fora') : null;
                    return (
                      <li key={it.canonical || it.name} className={cn('flex items-center gap-3 px-3 py-2.5', i > 0 && 'border-0 border-t border-solid border-border')}>
                        <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-full', it.status === 'pending' ? 'bg-muted text-muted-foreground' : 'bg-primary/12 text-primary')} aria-hidden="true">
                          {it.status === 'pending' ? <Clock className="size-4" /> : <Check className="size-4" />}
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="text-sm font-semibold text-foreground">{it.name}</span>
                          {r ? (
                            <span className="flex flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground">
                              <span>Resultado enviado{r.valueNumeric != null ? `: ${num(r.valueNumeric)}${r.unit ? ` ${r.unit}` : ''}` : ''}</span>
                              {side ? <span className="inline-flex items-center gap-0.5 font-semibold text-warning">{side === 'acima' ? <ArrowUp className="size-3" aria-hidden="true" /> : side === 'abaixo' ? <ArrowDown className="size-3" aria-hidden="true" /> : null}{side === 'fora' ? 'fora da faixa' : `${side} da faixa`}</span> : null}
                            </span>
                          ) : it.status === 'manual' ? (
                            <span className="text-xs text-muted-foreground">{it.by === 'patient' ? 'Você marcou como feito.' : 'O médico já recebeu este resultado.'}</span>
                          ) : (
                            <span className="text-xs text-muted-foreground">Ainda por fazer ou enviar.</span>
                          )}
                        </div>
                        {it.status === 'pending' ? (
                          <Button variant="outline" className="h-11 shrink-0 px-3 text-xs" disabled={busy === it.canonical} onClick={() => void mark(current, it, true)}>Já fiz</Button>
                        ) : it.status === 'manual' && it.by === 'patient' ? (
                          <Button variant="ghost" className="h-11 shrink-0 bg-transparent px-3 text-xs text-muted-foreground underline underline-offset-2" disabled={busy === it.canonical} onClick={() => void mark(current, it, false)}>Desfazer</Button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
                <p className="m-0 mt-3 text-xs text-muted-foreground">Envie o laudo pelo app para o médico ver o resultado dentro do pedido. Use “Já fiz” para exame de imagem ou laudo entregue em mãos.</p>
              </div>
              <div className="border-t border-border bg-card px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom,0px))]">
                <Button className="h-12 w-full text-base" onClick={() => send(current)}><Upload aria-hidden="true" />Enviar resultado deste pedido</Button>
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}
