import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Plus, Printer, TriangleAlert } from 'lucide-react';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ReuiTextarea } from '@/components/reui/form-controls';
import { API_URL } from '../../../config';
import { copyText } from '../../../utils/clipboard';
import { buildPrescriptionHtml, buildPrescriptionText, hasLetterhead, type DocDoctor, type RxItem } from '../../../utils/clinicDoc';
import { A4Preview } from './A4Preview';
import { RxItemEditor, type RxAux } from './RxItemEditor';
import { DocSection, DocSheet, PickChip, type DocAllergy } from './DocSheet';
import { newId, outputDocument, type DocSettings, type RxTemplate } from './useDocSettings';
import { openWhatsAppText } from './shareText';

const STEPS = ['Escolher', 'Revisar e imprimir'] as const;
const BLANK: RxItem = { name: '', quantity: '', instructions: '' };
const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
const full = (i: Partial<RxItem>): RxItem => ({ ...BLANK, ...i });

/**
 * Receita em papel timbrado. O app é a máquina de escrever: o conteúdo é do médico — vem do que ele
 * digita, do catálogo de produtos (nome e apresentação, sem dose) e dos modelos que ELE salvou.
 * Na folha os itens saem agrupados por via quando o médico informou a via de cada um.
 */
export function PrescriptionBuilder({ open, onOpenChange, token, patientId, patientName, doctor, settings, saveSettings, initial, convenio, allergy, onIssued, onEditLetterhead }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  token: string;
  patientId: string;
  patientName: string;
  doctor: DocDoctor;
  /** Alergia do paciente no cabeçalho da folha: receita nunca abre sem dizer em que pé ela está. */
  allergy?: DocAllergy | null;
  settings: DocSettings;
  saveSettings: (patch: Partial<DocSettings>) => Promise<string | null>;
  initial?: { items: readonly RxItem[]; notes?: string };
  /** Convênio do paciente no cadastro (o médico pode ajustar na revisão). */
  convenio?: string | null;
  onIssued: () => void;
  onEditLetterhead: () => void;
}) {
  const [step, setStep] = useState(0);
  const [items, setItems] = useState<RxItem[]>([{ ...BLANK }]);
  const [aux, setAux] = useState<RxAux[]>([]); // estado de tela por item (toques do modo de usar, tarja)
  const [notes, setNotes] = useState('');
  const [convenioField, setConvenioField] = useState('');
  const [tplName, setTplName] = useState('');
  const [tplMsg, setTplMsg] = useState('');
  const [status, setStatus] = useState<'idle' | 'saving' | 'done' | 'unsaved'>('idle');
  const [wa, setWa] = useState<{ opened: boolean; text: string; copied: boolean } | null>(null);
  const [pendingTpl, setPendingTpl] = useState<RxTemplate | null>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open && !wasOpen.current) {
      setStep(0); setItems(initial?.items.length ? initial.items.map(full) : [{ ...BLANK }]); setNotes(initial?.notes ?? '');
      setConvenioField((convenio ?? '').trim());
      setTplName(''); setTplMsg(''); setStatus('idle'); setWa(null); setPendingTpl(null); setAux([]);
    }
    wasOpen.current = open;
  }, [open, initial, convenio]);

  const filled = useMemo(() => items.filter((i) => i.name.trim().length >= 2), [items]);
  const n = filled.length;
  const convenioTrim = convenioField.trim();
  const html = useMemo(() => buildPrescriptionHtml({ letterhead: settings.letterhead, doctor, patientName, items: filled, notes, convenio: convenioTrim, signatureDataUrl: settings.signatureDataUrl }), [settings.letterhead, settings.signatureDataUrl, doctor, patientName, filled, notes, convenioTrim]);
  const set = (i: number, patch: Partial<RxItem>) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const dirty = n > 0 || notes.trim().length > 0;
  const applyTpl = (t: RxTemplate) => { setItems(t.items.length ? t.items.map(full) : [{ ...BLANK }]); setAux([]); setNotes(t.notes ?? ''); setPendingTpl(null); };
  /** Em quantas vias a receita está dividida (vai no resumo do passo 2). */
  const viaCount = useMemo(() => new Set(filled.map((i) => i.via).filter(Boolean)).size, [filled]);

  /** PDF de verdade no app (servidor) ou impressão da folha no computador — o mesmo conteúdo nos dois. */
  const output = () => outputDocument({ title: `Receita - ${patientName}`, html, token, patientId, pdf: { kind: 'prescription', items: filled, notes, convenio: convenioTrim } });

  const issue = async () => {
    void output();
    setStatus('saving');
    try {
      const r = await fetch(`${API_URL}/doctor/patients/${patientId}/documents`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ kind: 'prescription', items: filled, notes, ...(convenioTrim ? { convenio: convenioTrim } : {}) }),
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

  const rxText = () => buildPrescriptionText({ doctor, patientName, convenio: convenioTrim, items: filled, notes });

  const footer = status === 'done' || status === 'unsaved' ? (
    <div className="flex flex-col gap-2.5">
      <p className="m-0 flex items-start gap-2 text-sm text-foreground" role="status">
        {status === 'done' ? <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />}
        <span>{status === 'done' ? 'Receita registrada no histórico deste paciente.' : 'A receita foi para a impressão, mas não ficou registrada no histórico (sem conexão). Você pode tentar de novo.'}</span>
      </p>
      <div className="flex gap-2">
        <Button variant="outline" className="h-12 flex-1 text-base" onClick={() => void output()}><Printer aria-hidden="true" />Imprimir de novo</Button>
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
    <div className="flex flex-col gap-2.5">
      <p className="m-0 text-xs leading-relaxed text-muted-foreground">
        A receita vale impressa e assinada. O texto enviado pelo WhatsApp é só uma cópia.
      </p>
      {wa ? (
        <div className="flex flex-col gap-1 text-xs leading-relaxed text-muted-foreground">
          <p className="m-0" role="status">
            {wa.copied ? 'Texto da receita copiado. Cole na conversa do paciente.' : wa.opened ? 'O WhatsApp abriu com o texto da receita: escolha a conversa e envie.' : 'O navegador bloqueou a abertura do WhatsApp. Copie o texto abaixo e cole na conversa.'}
          </p>
          <button type="button" className="min-h-11 self-start cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold text-primary underline underline-offset-4"
            onClick={() => void copyText(wa.text).then((ok) => setWa({ ...wa, copied: ok }))}>
            {wa.copied ? 'Copiar de novo' : 'Copiar o texto da receita'}
          </button>
        </div>
      ) : null}
      <div className="flex gap-2">
        <Button variant="outline" className="h-12 px-4 text-base" onClick={() => setStep(0)} aria-label="Voltar para escrever a receita"><ArrowLeft aria-hidden="true" /><span className="hidden sm:inline">Voltar</span></Button>
        <Button variant="outline" className="h-12 px-4 text-base" disabled={n === 0 || status === 'saving'} onClick={() => void openWhatsAppText(rxText()).then((opened) => setWa({ opened, text: rxText(), copied: false }))} aria-label="Enviar a receita no WhatsApp"><WhatsAppIcon /><span className="hidden sm:inline">Enviar no WhatsApp</span></Button>
        <Button className="h-12 flex-1 text-base" disabled={n === 0 || status === 'saving'} onClick={() => void issue()}><Printer aria-hidden="true" />{status === 'saving' ? 'Registrando…' : 'Gerar e imprimir'}</Button>
      </div>
    </div>
  );

  return (
    <DocSheet open={open} onOpenChange={onOpenChange} title="Receita" patientName={patientName} steps={STEPS} step={step} allergy={allergy} onStep={(i) => { if (status === 'idle') setStep(i); }} footer={footer}>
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

          <DocSection title="Itens da receita" hint="Digite 3 letras do medicamento e escolha; depois toque em dose, frequência e duração. Tudo pode ser editado.">
            <div className="flex flex-col gap-3">
              {items.map((it, i) => (
                <RxItemEditor key={i} index={i} item={it} aux={aux[i] ?? {}} token={token} canRemove={items.length > 1}
                  onChange={(patch) => set(i, patch)} onAux={(a) => setAux((xs) => { const next = [...xs]; next[i] = a; return next; })}
                  onRemove={() => { setItems((xs) => xs.filter((_, j) => j !== i)); setAux((xs) => xs.filter((_, j) => j !== i)); }} />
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
          <DocSection title="Paciente e convênio" hint="O convênio sai no cabeçalho da receita, ao lado do nome.">
            <Input value={convenioField} onChange={(e) => setConvenioField(e.target.value.slice(0, 80))} placeholder="Ex.: Unimed, Amil, particular" aria-label="Convênio ou plano do paciente" className="h-11 bg-card text-base" />
          </DocSection>

          <DocSection title="Prévia da folha" hint={hasLetterhead(settings.letterhead) ? 'Com o timbrado do seu consultório.' : 'Sem timbrado: sai com seu nome e CRM no cabeçalho.'}
            action={<Button variant="link" className="h-11 shrink-0 bg-transparent px-1 text-sm font-semibold hover:bg-transparent" onClick={onEditLetterhead}>{hasLetterhead(settings.letterhead) ? 'Editar timbrado' : 'Configurar timbrado'}</Button>}>
            <A4Preview html={html} label="Prévia da receita" className="rounded-xl border border-solid border-border bg-white" />
            <p className="m-0 text-xs text-muted-foreground">
              {viaCount > 0
                ? `Os itens aparecem agrupados por via (${viaCount} ${viaCount === 1 ? 'via' : 'vias'}). Receita simples, para imprimir e assinar; medicamento controlado exige o receituário próprio.`
                : 'Receita simples, para imprimir e assinar. Medicamento controlado exige o receituário próprio.'}
            </p>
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
