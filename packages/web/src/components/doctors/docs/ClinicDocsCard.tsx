import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronRight, ClipboardList, FileText, Pill, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { IconTile } from '@/components/reui/icon-tile';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { API_URL } from '../../../config';
import { buildExamOrderHtml, buildPrescriptionHtml, hasLetterhead, type DocDoctor, type RxItem } from '../../../utils/clinicDoc';
import { groupSelection } from '../../../utils/examCatalog';
import { ExamOrderBuilder } from './ExamOrderBuilder';
import { PrescriptionBuilder } from './PrescriptionBuilder';
import { LetterheadSheet } from './Letterhead';
import { ORDER_STATE, OrderProgress, OrderSheet, orderDay, type ExamOrder, type OrderItem } from './OrderSheet';
import { Badge } from '@/components/reui/badge';
import { outputDocument, useDocSettings } from './useDocSettings';

type Issued = { id: string; kind: 'exam-order' | 'prescription'; payload: any; createdAt: string };
export type DocKind = 'exam-order' | 'prescription';

const when = (iso: string) => {
  const d = new Date(iso);
  return d.toLocaleDateString('pt-BR', d.getFullYear() === new Date().getFullYear() ? { day: '2-digit', month: 'short' } : { day: '2-digit', month: 'short', year: 'numeric' }).replace('.', '');
};

/** Botão grande de ação (um por tipo de documento). */
const BigAction = ({ icon, title, text, onClick }: { icon: React.ReactNode; title: string; text: string; onClick: () => void }) => (
  <button type="button" onClick={onClick} className="flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-xl border border-solid border-border bg-card px-3.5 py-3 text-left font-[inherit] transition-colors hover:border-primary/50 hover:bg-primary/5">
    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">{icon}</span>
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="text-sm font-semibold text-foreground">{title}</span>
      <span className="text-xs text-muted-foreground">{text}</span>
    </span>
    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  </button>
);

/**
 * "Documentos" na ficha do paciente: as duas ações (pedido de exames, receita) e o que já foi
 * emitido para ele, para reimprimir ou usar de base. `openKind`/`openTick` deixam a barra de
 * ações do portal abrir um montador direto.
 */
export function ClinicDocsCard({ token, patientId, patientName, doctor, suggested, openKind, openTick, onChanged }: {
  token: string;
  patientId: string;
  patientName: string;
  doctor: any;
  suggested: readonly string[];
  openKind?: DocKind | null;
  openTick?: number;
  /** Um pedido com plano de coleta foi emitido: o painel do plano precisa recarregar. */
  onChanged?: () => void;
}) {
  useReuiThemeSync();
  const { settings, save } = useDocSettings(token);
  const [issued, setIssued] = useState<Issued[]>([]);
  const [order, setOrder] = useState<{ open: boolean; base?: string[] }>({ open: false });
  const [rx, setRx] = useState<{ open: boolean; base?: { items: RxItem[]; notes?: string } }>({ open: false });
  const [lhOpen, setLhOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [orders, setOrders] = useState<ExamOrder[]>([]);
  const [openOrderId, setOpenOrderId] = useState<string | null>(null);
  const [showAllOrders, setShowAllOrders] = useState(false);

  const docDoctor: DocDoctor = useMemo(() => ({ name: doctor?.name ?? '', crm: doctor?.crm, crmUf: doctor?.crmUf, specialty: doctor?.specialty }), [doctor?.name, doctor?.crm, doctor?.crmUf, doctor?.specialty]);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`${API_URL}/doctor/patients/${patientId}/documents`, { headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) return;
      const d = await r.json();
      setIssued(d.items ?? []);
    } catch { /* histórico é complemento: sem ele as ações continuam */ }
    try {
      const r = await fetch(`${API_URL}/doctor/patients/${patientId}/orders`, { headers: { Authorization: `Bearer ${token}` } });
      if (r.ok) setOrders((await r.json()).orders ?? []);
    } catch { /* idem */ }
  }, [patientId, token]);
  useEffect(() => { setIssued([]); setOrders([]); setOpenOrderId(null); setShowAll(false); setShowAllOrders(false); void load(); }, [load]);

  const openOrder = orders.find((o) => o.id === openOrderId) ?? null;
  const markReceived = async (order: ExamOrder, item: OrderItem, received: boolean) => {
    try {
      const r = await fetch(`${API_URL}/doctor/patients/${patientId}/orders/${order.id}/received`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ exam: item.name, received }),
      });
      if (!r.ok) return;
      const d = await r.json();
      if (d.order) setOrders((xs) => xs.map((o) => (o.id === d.order.id ? d.order : o)));
      onChanged?.();
    } catch { /* sem conexão: a linha continua como estava */ }
  };
  const reprintOrder = (o: ExamOrder) => {
    const exams = o.items.map((i) => i.name);
    void outputDocument({ title: `Pedido de exames - ${patientName}`, token, patientId, pdf: { kind: 'exam-order', exams, indication: o.indication, at: o.createdAt }, html: buildExamOrderHtml({ letterhead: settings.letterhead, doctor: docDoctor, patientName, date: new Date(o.createdAt), exams, groups: exams.length > 12 ? groupSelection(exams) : undefined, indication: o.indication }) });
  };
  // Pedidos de exame aparecem como PEDIDO (com progresso); a lista "emitidos" fica só com as receitas.
  const rxIssued = issued.filter((d) => d.kind !== 'exam-order');
  const orderList = showAllOrders ? orders : orders.slice(0, 3);

  useEffect(() => {
    if (!openTick || !openKind) return;
    if (openKind === 'exam-order') setOrder({ open: true }); else setRx({ open: true });
  }, [openTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const reprint = (d: Issued) => {
    const date = new Date(d.createdAt);
    if (d.kind === 'exam-order') {
      const exams: string[] = d.payload?.exams ?? [];
      void outputDocument({ title: `Pedido de exames - ${patientName}`, token, patientId, pdf: { kind: 'exam-order', exams, indication: d.payload?.indication, at: d.createdAt }, html: buildExamOrderHtml({ letterhead: settings.letterhead, doctor: docDoctor, patientName, date, exams, groups: exams.length > 12 ? groupSelection(exams) : undefined, indication: d.payload?.indication }) });
    } else {
      void outputDocument({ title: `Receita - ${patientName}`, token, patientId, pdf: { kind: 'prescription', items: d.payload?.items ?? [], notes: d.payload?.notes, at: d.createdAt }, html: buildPrescriptionHtml({ letterhead: settings.letterhead, doctor: docDoctor, patientName, date, items: d.payload?.items ?? [], notes: d.payload?.notes }) });
    }
  };
  const reuse = (d: Issued) => {
    if (d.kind === 'exam-order') setOrder({ open: true, base: d.payload?.exams ?? [] });
    else setRx({ open: true, base: { items: d.payload?.items ?? [], notes: d.payload?.notes } });
  };
  const issuedDone = () => { void load(); onChanged?.(); };
  const list = showAll ? rxIssued : rxIssued.slice(0, 3);

  return (
    <div id="documentos" className="dx-island scroll-mt-36">
      <Frame>
        <FrameHeader className="flex flex-row items-center gap-3">
          <IconTile variant="soft" size="sm" className="text-primary" aria-hidden="true"><FileText aria-hidden="true" /></IconTile>
          <div className="flex min-w-0 flex-1 flex-col gap-px">
            <FrameTitle role="heading" aria-level={2}>Documentos</FrameTitle>
            <FrameDescription>Pedido de exames e receita no seu papel timbrado.</FrameDescription>
          </div>
        </FrameHeader>
        <FramePanel className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <BigAction icon={<ClipboardList className="size-5" aria-hidden="true" />} title="Pedir exames" text="Kits, catálogo ou texto livre" onClick={() => setOrder({ open: true })} />
            <BigAction icon={<Pill className="size-5" aria-hidden="true" />} title="Fazer receita" text="Dos seus modelos ou do zero" onClick={() => setRx({ open: true })} />
          </div>

          {!hasLetterhead(settings.letterhead) ? (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-solid border-border bg-muted/50 px-3.5 py-2">
              <p className="m-0 min-w-0 flex-1 text-sm text-muted-foreground">Sem timbrado, a folha sai com seu nome e CRM.</p>
              <Button variant="link" className="bg-transparent hover:bg-transparent h-11 px-1 text-sm font-semibold" onClick={() => setLhOpen(true)}>Configurar timbrado</Button>
            </div>
          ) : null}

          {orders.length ? (
            <div className="flex flex-col gap-2">
              <p className="m-0 text-xs font-medium text-muted-foreground">Pedidos de exames deste paciente</p>
              {orderList.map((o) => (
                <button key={o.id} type="button" onClick={() => setOpenOrderId(o.id)} aria-label={`Pedido de ${orderDay(o.createdAt)}: ${o.done} de ${o.total} com resultado. ${ORDER_STATE[o.state].label}. Abrir`}
                  className="flex w-full cursor-pointer flex-col gap-2 rounded-xl border border-solid border-border bg-card px-3.5 py-3 text-left font-[inherit] transition-colors hover:border-primary/50 hover:bg-primary/5">
                  <span className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-sm font-semibold text-foreground">Pedido de {orderDay(o.createdAt)}</span>
                    <Badge variant={ORDER_STATE[o.state].variant} size="sm">{ORDER_STATE[o.state].label}</Badge>
                  </span>
                  <OrderProgress done={o.done} total={o.total} />
                  <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span><span className="font-semibold text-foreground tabular-nums">{o.done} de {o.total}</span> com resultado{o.abnormal > 0 ? ` · ${o.abnormal} fora da faixa` : ''}</span>
                    <span className="flex shrink-0 items-center gap-0.5 font-semibold text-primary">Ver<ChevronRight className="size-4" aria-hidden="true" /></span>
                  </span>
                </button>
              ))}
              {orders.length > 3 ? <Button variant="link" className="bg-transparent hover:bg-transparent h-11 self-start px-1 text-sm font-semibold" onClick={() => setShowAllOrders((v) => !v)}>{showAllOrders ? 'Mostrar menos' : `Ver todos os pedidos (${orders.length})`}</Button> : null}
            </div>
          ) : null}

          {rxIssued.length ? (
            <div className="flex flex-col">
              <p className="m-0 mb-1 text-xs font-medium text-muted-foreground">Receitas emitidas para este paciente</p>
              <ul className="m-0 flex list-none flex-col p-0">
                {list.map((d) => {
                  const isOrder = d.kind === 'exam-order';
                  const names: string[] = isOrder ? d.payload?.exams ?? [] : (d.payload?.items ?? []).map((i: RxItem) => i.name);
                  return (
                    <li key={d.id} className="flex items-center gap-2 border-0 border-t border-solid border-border/70 py-1 first:border-t-0">
                      <button type="button" onClick={() => reuse(d)} className="flex min-h-11 min-w-0 flex-1 cursor-pointer flex-col justify-center rounded-lg border-0 bg-transparent px-1 text-left font-[inherit] hover:bg-muted/60" aria-label={`${isOrder ? 'Pedido de exames' : 'Receita'} de ${when(d.createdAt)}: usar como base`}>
                        <span className="text-sm font-medium text-foreground">{isOrder ? 'Pedido de exames' : 'Receita'} <span className="font-normal text-muted-foreground">· {when(d.createdAt)} · {names.length} {names.length === 1 ? 'item' : 'itens'}</span></span>
                        <span className="w-full truncate text-xs text-muted-foreground">{names.join(', ')}</span>
                      </button>
                      <Button variant="ghost" size="icon" className="size-11 shrink-0 text-muted-foreground" aria-label={`Imprimir de novo ${isOrder ? 'o pedido' : 'a receita'} de ${when(d.createdAt)}`} onClick={() => reprint(d)}><Printer aria-hidden="true" /></Button>
                    </li>
                  );
                })}
              </ul>
              {rxIssued.length > 3 ? <Button variant="link" className="bg-transparent hover:bg-transparent h-11 self-start px-1 text-sm font-semibold" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Mostrar menos' : `Ver todas (${rxIssued.length})`}</Button> : null}
            </div>
          ) : null}
        </FramePanel>
      </Frame>

      <ExamOrderBuilder open={order.open} onOpenChange={(o) => setOrder((s) => ({ ...s, open: o }))} token={token} patientId={patientId} patientName={patientName} doctor={docDoctor}
        settings={settings} saveSettings={save} suggested={suggested} initialExams={order.base} onIssued={issuedDone} onEditLetterhead={() => setLhOpen(true)} />
      <PrescriptionBuilder open={rx.open} onOpenChange={(o) => setRx((s) => ({ ...s, open: o }))} token={token} patientId={patientId} patientName={patientName} doctor={docDoctor}
        settings={settings} saveSettings={save} initial={rx.base} onIssued={issuedDone} onEditLetterhead={() => setLhOpen(true)} />
      <OrderSheet order={openOrder} patientName={patientName} onOpenChange={(o) => { if (!o) setOpenOrderId(null); }} onReceived={markReceived} onReprint={reprintOrder}
        onReorder={(exams) => { setOpenOrderId(null); setOrder({ open: true, base: exams }); }} />
      <LetterheadSheet open={lhOpen} onOpenChange={setLhOpen} value={settings.letterhead} doctor={doctor} onSave={(l) => save({ letterhead: l })} />
    </div>
  );
}
