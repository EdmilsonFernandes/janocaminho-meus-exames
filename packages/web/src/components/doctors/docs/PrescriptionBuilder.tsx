import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Plus, Printer, Trash2, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ReuiTextarea } from '@/components/reui/form-controls';
import { API_URL } from '../../../config';
import { printDocument } from '../../../utils/nativeDoc';
import { buildPrescriptionHtml, hasLetterhead, type DocDoctor, type RxItem } from '../../../utils/clinicDoc';
import { A4Preview } from './A4Preview';
import { DocSection, DocSheet, PickChip } from './DocSheet';
import { newId, type DocSettings, type RxTemplate } from './useDocSettings';

const STEPS = ['Escrever', 'Revisar e imprimir'] as const;
const BLANK: RxItem = { name: '', quantity: '', instructions: '' };
const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Receita em papel timbrado. O app é a máquina de escrever: o conteúdo é do médico, vindo do que
 * ele digita ou dos modelos que ELE salvou. Não há lista de medicamentos nem sugestão automática.
 */
export function PrescriptionBuilder({ open, onOpenChange, token, patientId, patientName, doctor, settings, saveSettings, initial, onIssued, onEditLetterhead }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  token: string;
  patientId: string;
  patientName: string;
  doctor: DocDoctor;
  settings: DocSettings;
  saveSettings: (patch: Partial<DocSettings>) => Promise<string | null>;
  initial?: { items: readonly RxItem[]; notes?: string };
  onIssued: () => void;
  onEditLetterhead: () => void;
}) {
  const [step, setStep] = useState(0);
  const [items, setItems] = useState<RxItem[]>([{ ...BLANK }]);
  const [notes, setNotes] = useState('');
  const [tplName, setTplName] = useState('');
  const [tplMsg, setTplMsg] = useState('');
  const [status, setStatus] = useState<'idle' | 'saving' | 'done' | 'unsaved'>('idle');

  useEffect(() => {
    if (!open) return;
    setStep(0); setItems(initial?.items.length ? initial.items.map((i) => ({ ...i })) : [{ ...BLANK }]); setNotes(initial?.notes ?? '');
    setTplName(''); setTplMsg(''); setStatus('idle'); setPendingTpl(null);
  }, [open, initial]);

  const filled = useMemo(() => items.filter((i) => i.name.trim().length >= 2), [items]);
  const n = filled.length;
  const html = useMemo(() => buildPrescriptionHtml({ letterhead: settings.letterhead, doctor, patientName, items: filled, notes }), [settings.letterhead, doctor, patientName, filled, notes]);
  const set = (i: number, patch: Partial<RxItem>) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const dirty = n > 0 || notes.trim().length > 0;
  const [pendingTpl, setPendingTpl] = useState<RxTemplate | null>(null);
  const applyTpl = (t: RxTemplate) => { setItems(t.items.map((i) => ({ ...i }))); setNotes(t.notes ?? ''); setPendingTpl(null); };

  const issue = async () => {
    void printDocument(`Receita - ${patientName}`, html);
    setStatus('saving');
    try {
      const r = await fetch(`${API_URL}/doctor/patients/${patientId}/documents`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ kind: 'prescription', items: filled, notes }),
      });
      if (!r.ok) throw new Error();
      setStatus('done');
      onIssued();
    } catch { setStatus('unsaved'); }
  };

  const saveTemplate = async () => {
    const name = tplName.replace(/\s+/g, ' ').trim();
    if (name.length < 2) { setTplMsg('Dê um nome ao modelo.'); return; }
    const err = await saveSettings({ rxTemplates: [{ id: newId(), name, items: filled, notes }, ...settings.rxTemplates.filter((t) => norm(t.name) !== norm(name))] });
    setTplMsg(err ?? `Modelo "${name}" salvo. Ele aparece no topo do passo 1.`);
    if (!err) setTplName('');
  };

  const footer = status === 'done' || status === 'unsaved' ? (
    <div className="flex flex-col gap-2.5">
      <p className="m-0 flex items-start gap-2 text-sm text-foreground" role="status">
        {status === 'done' ? <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />}
        <span>{status === 'done' ? 'Receita registrada no histórico deste paciente.' : 'A receita foi para a impressão, mas não ficou registrada no histórico (sem conexão). Você pode tentar de novo.'}</span>
      </p>
      <div className="flex gap-2">
        <Button variant="outline" className="h-12 flex-1 text-base" onClick={() => void printDocument(`Receita - ${patientName}`, html)}><Printer aria-hidden="true" />Imprimir de novo</Button>
        {status === 'unsaved'
          ? <Button className="h-12 flex-1 text-base" onClick={() => void issue()}>Tentar registrar</Button>
          : <Button className="h-12 flex-1 text-base" onClick={() => onOpenChange(false)}>Concluir</Button>}
      </div>
    </div>
  ) : step === 0 ? (
    <div className="flex items-center gap-3">
      <p className="m-0 min-w-0 flex-1 text-sm text-muted-foreground" aria-live="polite">
        {n === 0 ? 'Escreva ao menos um item' : <><span className="font-semibold text-foreground tabular-nums">{n}</span> {n === 1 ? 'item na receita' : 'itens na receita'}</>}
      </p>
      <Button className="h-12 px-5 text-base" disabled={n === 0} onClick={() => setStep(1)}>Revisar<ArrowRight aria-hidden="true" /></Button>
    </div>
  ) : (
    <div className="flex gap-2">
      <Button variant="outline" className="h-12 px-4 text-base" onClick={() => setStep(0)}><ArrowLeft aria-hidden="true" />Voltar</Button>
      <Button className="h-12 flex-1 text-base" disabled={n === 0 || status === 'saving'} onClick={() => void issue()}><Printer aria-hidden="true" />{status === 'saving' ? 'Registrando…' : 'Gerar e imprimir'}</Button>
    </div>
  );

  return (
    <DocSheet open={open} onOpenChange={onOpenChange} title="Receita" patientName={patientName} steps={STEPS} step={step} onStep={(i) => { if (status === 'idle') setStep(i); }} footer={footer}>
      {step === 0 ? (
        <div className="flex flex-col divide-y divide-border">
          <DocSection title="Seus modelos" hint={settings.rxTemplates.length ? 'Um toque preenche a receita; depois ajuste o que precisar.' : 'Você ainda não tem modelos. Escreva uma receita e salve como modelo no passo 2.'}>
            {settings.rxTemplates.length ? (
              <div className="flex flex-wrap gap-2">
                {settings.rxTemplates.map((t) => (
                  <PickChip key={t.id} on={false} count={t.items.length} onClick={() => (dirty ? setPendingTpl(t) : applyTpl(t))}>{t.name}</PickChip>
                ))}
              </div>
            ) : null}
            {pendingTpl ? (
              <div className="flex flex-col gap-2 rounded-xl border border-solid border-warning/50 bg-warning/10 p-3" role="alertdialog" aria-label="Trocar pelo modelo">
                <p className="m-0 text-sm text-foreground">Trocar o que já está escrito pelo modelo <span className="font-semibold">{pendingTpl.name}</span>?</p>
                <div className="flex gap-2">
                  <Button variant="outline" className="h-11 flex-1" onClick={() => setPendingTpl(null)}>Manter o que escrevi</Button>
                  <Button className="h-11 flex-1" onClick={() => applyTpl(pendingTpl)}>Trocar</Button>
                </div>
              </div>
            ) : null}
          </DocSection>

          <DocSection title="Itens da receita" hint="Nome com apresentação, quantidade e modo de usar, como você escreveria no papel.">
            <div className="flex flex-col gap-3">
              {items.map((it, i) => (
                <div key={i} className="flex flex-col gap-2 rounded-xl border border-solid border-border bg-card p-3">
                  <div className="flex items-center gap-2">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary tabular-nums">{i + 1}</span>
                    <Input value={it.name} onChange={(e) => set(i, { name: e.target.value.slice(0, 160) })} placeholder="Nome e apresentação" aria-label={`Item ${i + 1}: nome e apresentação`} className="h-11 flex-1 text-base" />
                    {items.length > 1 ? <Button variant="ghost" size="icon" className="size-11 shrink-0 text-muted-foreground" aria-label={`Remover item ${i + 1}`} onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))}><Trash2 aria-hidden="true" /></Button> : null}
                  </div>
                  <Input value={it.quantity} onChange={(e) => set(i, { quantity: e.target.value.slice(0, 60) })} placeholder="Quantidade (ex.: 1 caixa)" aria-label={`Item ${i + 1}: quantidade`} className="h-11 text-base" />
                  <ReuiTextarea value={it.instructions} onChange={(e) => set(i, { instructions: e.target.value.slice(0, 400) })} placeholder="Modo de usar" aria-label={`Item ${i + 1}: modo de usar`} className="min-h-16 text-base" />
                </div>
              ))}
              <Button variant="outline" className="h-11 self-start px-4" disabled={items.length >= 30} onClick={() => setItems((xs) => [...xs, { ...BLANK }])}><Plus aria-hidden="true" />Adicionar item</Button>
            </div>
          </DocSection>

          <DocSection title="Orientações" hint="Opcional. Sai no fim da receita.">
            <ReuiTextarea value={notes} onChange={(e) => setNotes(e.target.value.slice(0, 1000))} placeholder="Ex.: retorno em 30 dias" aria-label="Orientações" className="min-h-20 text-base" />
          </DocSection>
        </div>
      ) : (
        <div className="flex flex-col divide-y divide-border">
          <DocSection title="Prévia da folha" hint={hasLetterhead(settings.letterhead) ? 'Com o timbrado do seu consultório.' : 'Sem timbrado: sai com seu nome e CRM no cabeçalho.'}
            action={<Button variant="link" className="bg-transparent hover:bg-transparent h-11 shrink-0 px-1 text-sm font-semibold" onClick={onEditLetterhead}>{hasLetterhead(settings.letterhead) ? 'Editar timbrado' : 'Configurar timbrado'}</Button>}>
            <A4Preview html={html} label="Prévia da receita" className="rounded-xl border border-solid border-border bg-white" />
            <p className="m-0 text-xs text-muted-foreground">Receita simples, para imprimir e assinar. Medicamento controlado exige o receituário próprio.</p>
          </DocSection>

          <DocSection title="Salvar como modelo" hint="Para reaproveitar esta receita com um toque.">
            <div className="flex gap-2">
              <Input value={tplName} onChange={(e) => { setTplName(e.target.value.slice(0, 60)); setTplMsg(''); }} placeholder="Nome do modelo" aria-label="Nome do modelo" className="h-11 flex-1 bg-card text-base" />
              <Button variant="outline" className="h-11 px-4" disabled={n === 0} onClick={() => void saveTemplate()}>Salvar modelo</Button>
            </div>
            {tplMsg ? <p className="m-0 text-xs text-muted-foreground" role="status">{tplMsg}</p> : null}
          </DocSection>
        </div>
      )}
    </DocSheet>
  );
}
