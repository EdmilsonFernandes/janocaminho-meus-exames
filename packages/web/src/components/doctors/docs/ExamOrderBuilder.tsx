import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronDown, Plus, Printer, Search, TriangleAlert, X } from 'lucide-react';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ReuiTextarea } from '@/components/reui/form-controls';
import { Badge } from '@/components/reui/badge';
import { API_URL } from '../../../config';
import { copyText } from '../../../utils/clipboard';
import { buildExamOrderHtml, buildExamOrderText, examGuides, hasLetterhead, type DocDoctor } from '../../../utils/clinicDoc';
import { BUILTIN_KITS, EXAM_GROUPS, addKit, examKey, groupSelection, inCatalog, kitFullySelected, removeKit, searchExams, splitSelection, toggleExam, catalogName } from '../../../utils/examCatalog';
import { A4Preview } from './A4Preview';
import { DocSection, DocSheet, PickChip, type DocAllergy } from './DocSheet';
import { newId, outputDocument, type DocSettings, type LetterheadProfile } from './useDocSettings';
import { openWhatsAppText } from './shareText';

const DUE = [30, 60, 90, 180] as const;
const STEPS = ['Escolher', 'Revisar e imprimir'] as const;

/** O que a IA sugere para este paciente: rascunho que o médico valida. Nada vem marcado. */
export interface ExamAssistant {
  clinicalJustification?: string;
  exams?: { name: string; reason?: string }[];
}

/** Linha marcável do catálogo (alvo de 44px, caixa + texto). */
const ExamRow = ({ name, on, onToggle }: { name: string; on: boolean; onToggle: () => void }) => (
  <button type="button" role="checkbox" aria-checked={on} onClick={onToggle}
    className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left font-[inherit] hover:bg-muted/70">
    <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-md border border-solid', on ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card')}>
      {on ? <Check className="size-3.5" aria-hidden="true" /> : null}
    </span>
    <span className={cn('min-w-0 flex-1 text-sm', on ? 'font-semibold text-foreground' : 'text-foreground')}>{name}</span>
  </button>
);

/** Linha marcável com o motivo por baixo do nome. O motivo nunca quebra em duas linhas: trunca e
 *  deixa o texto inteiro no atributo title e no nome acessível. */
const ReasonRow = ({ name, reason, on, onToggle, ai }: { name: string; reason?: string; on: boolean; onToggle: () => void; ai?: boolean }) => (
  <button type="button" role="checkbox" aria-checked={on} aria-label={reason ? `${name} — ${reason}` : name} title={reason || undefined} onClick={onToggle}
    className="flex min-h-11 w-full cursor-pointer items-start gap-3 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left font-[inherit] hover:bg-muted/70">
    <span aria-hidden="true" className={cn('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border border-solid', on ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card')}>
      {on ? <Check className="size-3.5" /> : null}
    </span>
    <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-2">
      <span className={cn('truncate text-sm leading-5', on ? 'font-semibold text-foreground' : 'text-foreground')}>{name}</span>
      {reason ? (
        <Badge variant={ai ? 'info-light' : 'outline'} radius="full" className="max-w-full font-normal">
          <span className={cn('min-w-0 truncate', !ai && 'text-muted-foreground')}>{reason}</span>
        </Badge>
      ) : null}
    </span>
  </button>
);

/** Interruptor de 44px com o estado escrito (nunca só pela posição da bolinha). */
const SwitchRow = ({ on, onToggle, label, offLabel }: { on: boolean; onToggle: () => void; label: string; offLabel: string }) => (
  <button type="button" role="switch" aria-checked={on} onClick={onToggle}
    className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl border border-solid border-border bg-card px-3 py-2 text-left font-[inherit]">
    <span aria-hidden="true" className={cn('relative h-6 w-10 shrink-0 rounded-full transition-colors', on ? 'bg-primary' : 'bg-muted-foreground/40')}><span className={cn('absolute top-0.5 size-5 rounded-full bg-white transition-all', on ? 'left-[18px]' : 'left-0.5')} /></span>
    <span className="min-w-0 flex-1 text-sm font-medium text-foreground">{on ? label : offLabel}</span>
  </button>
);

export function ExamOrderBuilder({ open, onOpenChange, token, patientId, patientName, doctor, settings, saveSettings, suggested, suggestions, assistant, assistantLoading, convenio, allergy, initialExams, initialConvenio, onIssued, onEditLetterhead }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  token: string;
  patientId: string;
  patientName: string;
  doctor: DocDoctor;
  settings: DocSettings;
  saveSettings: (patch: Partial<DocSettings>) => Promise<string | null>;
  /** Exames fora da faixa no último resultado do paciente: aparecem como atalho, NUNCA pré-marcados. */
  suggested: readonly string[];
  /** Sugestões com o motivo (ex.: "último há 8 meses"). Quando vem, substitui o atalho `suggested`. */
  suggestions?: readonly { name: string; reason: string }[];
  /** Rascunho da IA para este paciente. Nada vem marcado. */
  assistant?: ExamAssistant | null;
  assistantLoading?: boolean;
  /** Alergia do paciente no cabeçalho da folha (contraste, exames com preparo). */
  allergy?: DocAllergy | null;
  /** Convênio do paciente no cadastro (o médico pode ajustar no pedido). */
  convenio?: string | null;
  /** Reabrir um pedido anterior como ponto de partida. */
  initialExams?: readonly string[];
  initialConvenio?: string;
  onIssued: () => void;
  onEditLetterhead: () => void;
}) {
  const [step, setStep] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [convenioField, setConvenioField] = useState('');
  const [indication, setIndication] = useState('');
  /** A indicação veio da IA e o médico ainda não mexeu: o aviso de rascunho fica visível. */
  const [indicationFromAi, setIndicationFromAi] = useState(false);
  /** A sugestão da IA já foi usada nesta abertura (limpar o campo depois não a traz de volta). */
  const [aiApplied, setAiApplied] = useState(false);
  const [plan, setPlan] = useState(true);
  const [due, setDue] = useState<number>(30);
  const [split, setSplit] = useState(true);
  const [kitName, setKitName] = useState('');
  const [kitMsg, setKitMsg] = useState('');
  const [status, setStatus] = useState<'idle' | 'saving' | 'done' | 'unsaved'>('idle');
  const [planned, setPlanned] = useState(0);
  const [wa, setWa] = useState<{ opened: boolean; text: string; copied: boolean } | null>(null);
  const [lhSaving, setLhSaving] = useState(false);
  const [lhMsg, setLhMsg] = useState<string | null>(null);
  const wasOpen = useRef(false);

  // Abriu: recomeça do passo 1 com o pedido anterior (quando veio "usar como base").
  useEffect(() => {
    if (open && !wasOpen.current) {
      setStep(0); setSelected(initialExams ? initialExams.map(catalogName) : []); setQuery(''); setOpenGroup(null);
      setConvenioField((initialConvenio ?? convenio ?? '').trim()); setIndication(''); setIndicationFromAi(false); setAiApplied(false);
      setPlan(true); setDue(30); setSplit(true); setKitName(''); setKitMsg(''); setStatus('idle'); setPlanned(0); setWa(null); setLhMsg(null);
    }
    wasOpen.current = open;
  }, [open, initialExams, initialConvenio, convenio]);

  // A indicação sugerida pela IA preenche o campo UMA vez por abertura, e só se o médico ainda não escreveu.
  const aiJustification = assistant?.clinicalJustification?.trim() ?? '';
  useEffect(() => {
    if (!open || !aiJustification || aiApplied || indication || status !== 'idle') return;
    setAiApplied(true);
    setIndication(aiJustification.slice(0, 300));
    setIndicationFromAi(true);
  }, [open, aiJustification, aiApplied, indication, status]);

  const has = useMemo(() => { const s = new Set(selected.map(examKey)); return (n: string) => s.has(examKey(n)); }, [selected]);
  const toggle = (n: string) => setSelected((s) => toggleExam(s, n));
  const results = useMemo(() => searchExams(query), [query]);
  const freeText = query.replace(/\s+/g, ' ').trim();
  const canAddFree = freeText.length >= 2 && !inCatalog(freeText) && !has(freeText);
  const kits = useMemo(() => [...settings.examKits.map((k) => ({ ...k, own: true })), ...BUILTIN_KITS], [settings.examKits]);
  const groups = useMemo(() => groupSelection(selected), [selected]);
  // Guia de laboratório × guia de imagem/endoscopia: só separam quando há as duas.
  const guides = useMemo(() => splitSelection(selected), [selected]);
  const bothGuides = guides.laboratorio.length > 0 && guides.imagem.length > 0;
  const splitActive = split && bothGuides;
  const convenioTrim = convenioField.trim();
  const html = useMemo(() => buildExamOrderHtml({
    letterhead: settings.letterhead, doctor, patientName, exams: selected, groups: selected.length > 12 ? groups : undefined, indication,
    convenio: convenioTrim, signatureDataUrl: settings.signatureDataUrl, splitGuides: splitActive,
  }), [settings.letterhead, settings.signatureDataUrl, doctor, patientName, selected, groups, indication, convenioTrim, splitActive]);
  const n = selected.length;

  // Timbrado ativo: só aparece quando o médico tem mais de um.
  const profiles = settings.letterheads;
  const activeId = settings.activeLetterheadId ?? profiles[0]?.id ?? null;
  const pickLetterhead = async (p: LetterheadProfile) => {
    if (lhSaving || p.id === activeId) return;
    setLhSaving(true); setLhMsg(null);
    const err = await saveSettings({ letterhead: p.letterhead, letterheads: profiles, activeLetterheadId: p.id });
    setLhSaving(false);
    if (err) setLhMsg(err);
  };

  /** PDF de verdade no app (servidor) ou impressão da folha no computador — o mesmo conteúdo nos dois. */
  const output = () => outputDocument({
    title: `Pedido de exames - ${patientName}`, html, token, patientId,
    pdf: {
      kind: 'exam-order', exams: selected, indication, convenio: convenioTrim,
      guides: splitActive ? examGuides(selected) : [],
    },
  });

  const issue = async () => {
    // A janela de impressão abre AGORA (dentro do toque); o registro vai em seguida.
    void output();
    setStatus('saving');
    try {
      const r = await fetch(`${API_URL}/doctor/patients/${patientId}/documents`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ kind: 'exam-order', exams: selected, indication, ...(convenioTrim ? { convenio: convenioTrim } : {}), splitGuides: splitActive, ...(plan ? { collectionPlan: { dueInDays: due } } : {}) }),
      });
      if (!r.ok) throw new Error();
      const d = await r.json();
      setPlanned(d.planned ?? 0);
      setStatus('done');
      onIssued();
    } catch { setStatus('unsaved'); }
  };

  const orderText = () => buildExamOrderText({ doctor, patientName, convenio: convenioTrim, exams: selected, indication });

  const saveKit = async () => {
    const name = kitName.replace(/\s+/g, ' ').trim();
    if (name.length < 2) { setKitMsg('Dê um nome ao kit.'); return; }
    const err = await saveSettings({ examKits: [{ id: newId(), name, exams: selected }, ...settings.examKits.filter((k) => examKey(k.name) !== examKey(name))] });
    setKitMsg(err ?? `Kit "${name}" salvo. Ele aparece primeiro na lista de kits.`);
    if (!err) setKitName('');
  };

  const waNote = wa ? (
    <div className="flex flex-col gap-1 text-xs leading-relaxed text-muted-foreground">
      <p className="m-0" role="status">
        {wa.copied ? 'Texto do pedido copiado. Cole na conversa do paciente.' : wa.opened ? 'O WhatsApp abriu com o texto do pedido: escolha a conversa e envie.' : 'O navegador bloqueou a abertura do WhatsApp. Copie o texto abaixo e cole na conversa.'}
      </p>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <button type="button" className="min-h-11 cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold text-primary underline underline-offset-4"
          onClick={() => void copyText(wa.text).then((ok) => setWa({ ...wa, copied: ok }))}>
          {wa.copied ? 'Copiar de novo' : 'Copiar o texto do pedido'}
        </button>
        <span>A folha impressa e assinada continua sendo o documento.</span>
      </div>
    </div>
  ) : null;

  const footer = status === 'done' || status === 'unsaved' ? (
    <div className="flex flex-col gap-2.5">
      <p className="m-0 flex items-start gap-2 text-sm text-foreground" role="status">
        {status === 'done' ? <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />}
        <span>{status === 'done'
          ? `Pedido registrado${planned > 0 ? ` e ${planned} ${planned === 1 ? 'exame entrou' : 'exames entraram'} no plano de coleta do paciente` : ''}.`
          : 'O pedido foi para a impressão, mas não ficou registrado no histórico (sem conexão). Você pode tentar de novo.'}</span>
      </p>
      <div className="flex gap-2">
        <Button variant="outline" className="h-12 flex-1 text-base" onClick={() => void output()}><Printer aria-hidden="true" />Imprimir de novo</Button>
        {status === 'unsaved'
          ? <Button className="h-12 flex-1 text-base" onClick={() => void issue()}>Tentar registrar</Button>
          : <Button className="h-12 flex-1 text-base" onClick={() => onOpenChange(false)}>Concluir</Button>}
      </div>
    </div>
  ) : step === 0 ? (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-3">
        <p className="m-0 min-w-0 flex-1 text-sm text-muted-foreground" aria-live="polite">
          {n === 0 ? 'Nenhum exame escolhido' : <><span className="font-semibold text-foreground tabular-nums">{n}</span> {n === 1 ? 'exame escolhido' : 'exames escolhidos'}</>}
        </p>
        <Button className="h-12 px-5 text-base" disabled={n === 0} onClick={() => setStep(1)}>Revisar<ArrowRight aria-hidden="true" /></Button>
      </div>
      {lhMsg ? <p className="m-0 text-xs text-destructive" role="status">{lhMsg}</p> : null}
    </div>
  ) : (
    <div className="flex flex-col gap-2.5">
      {waNote}
      <div className="flex gap-2">
        <Button variant="outline" className="h-12 px-4 text-base" onClick={() => setStep(0)} aria-label="Voltar para escolher exames"><ArrowLeft aria-hidden="true" /><span className="hidden sm:inline">Voltar</span></Button>
        <Button variant="outline" className="h-12 px-4 text-base" disabled={n === 0 || status === 'saving'} onClick={() => void openWhatsAppText(orderText()).then((opened) => setWa({ opened, text: orderText(), copied: false }))} aria-label="Enviar o pedido no WhatsApp"><WhatsAppIcon /><span className="hidden sm:inline">Enviar no WhatsApp</span></Button>
        <Button className="h-12 flex-1 text-base" disabled={n === 0 || status === 'saving'} onClick={() => void issue()}><Printer aria-hidden="true" />{status === 'saving' ? 'Registrando…' : 'Gerar e imprimir'}</Button>
      </div>
    </div>
  );

  const aiExams = assistant?.exams?.filter((e) => e?.name?.trim()) ?? [];

  return (
    <DocSheet open={open} onOpenChange={onOpenChange} title="Pedido de exames" patientName={patientName} steps={STEPS} step={step} allergy={allergy} onStep={(i) => { if (status === 'idle') setStep(i); }} footer={footer}>
      {step === 0 ? (
        <div className="flex flex-col divide-y divide-border">
          <div className="sticky top-0 z-10 bg-background px-4 py-3">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar exame ou escrever um novo" aria-label="Buscar exame" enterKeyHint="search" autoCapitalize="none" className="h-12 bg-card pr-11 pl-9 text-base" />
              {query ? <button type="button" aria-label="Limpar busca" onClick={() => setQuery('')} className="absolute top-1/2 right-0.5 flex size-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-muted-foreground hover:text-foreground"><X className="size-4" aria-hidden="true" /></button> : null}
            </div>
          </div>

          {query.trim() ? (
            <DocSection title="Resultado da busca" hint={results.length ? undefined : 'Nada no catálogo com esse nome.'}>
              <div className="flex flex-col">
                {results.map((r) => <ExamRow key={r} name={r} on={has(r)} onToggle={() => toggle(r)} />)}
                {canAddFree ? (
                  <button type="button" onClick={() => { toggle(freeText); setQuery(''); }} className="mt-1 flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg border border-dashed border-primary/50 bg-primary/5 px-3 py-2 text-left font-[inherit] hover:bg-primary/10">
                    <Plus className="size-5 shrink-0 text-primary" aria-hidden="true" />
                    <span className="min-w-0 flex-1 text-sm text-foreground">Adicionar <span className="font-semibold">“{freeText}”</span> como está escrito</span>
                  </button>
                ) : null}
              </div>
            </DocSection>
          ) : (
            <>
              {profiles.length > 1 ? (
                <DocSection title="Timbrado" hint={lhSaving ? 'Salvando…' : 'O timbrado ativo sai no pedido. Toque para trocar.'}>
                  <div className="flex flex-wrap gap-2">
                    {profiles.map((p) => <PickChip key={p.id} on={p.id === activeId} onClick={() => void pickLetterhead(p)}>{p.label || p.letterhead.clinicName || 'Sem nome'}</PickChip>)}
                  </div>
                </DocSection>
              ) : null}

              <DocSection title="Kits" hint="Um toque marca o conjunto; outro toque tira.">
                <div className="flex flex-wrap gap-2">
                  {kits.map((k) => {
                    const on = kitFullySelected(selected, k);
                    return <PickChip key={`${k.own ? 'own' : 'std'}-${k.id}`} on={on} count={k.exams.length} onClick={() => setSelected((s) => (on ? removeKit(s, k) : addKit(s, k)))}>{k.name}</PickChip>;
                  })}
                </div>
              </DocSection>

              {suggestions?.length ? (
                <DocSection title="Sugeridos pelo histórico" hint="Exames que costumam ser repetidos para este paciente. Nada vem marcado: a escolha é sua.">
                  <div className="flex flex-col">
                    {suggestions.map((s) => <ReasonRow key={s.name} name={s.name} reason={s.reason} on={has(s.name)} onToggle={() => toggle(s.name)} />)}
                  </div>
                </DocSection>
              ) : !suggestions && suggested.length ? (
                <DocSection title="Fora da faixa no último exame deste paciente" hint="Atalho para repetir. Nada vem marcado: a escolha é sua.">
                  <div className="flex flex-wrap gap-2">
                    {suggested.map((s) => <PickChip key={s} on={has(s)} onClick={() => toggle(s)}>{s}</PickChip>)}
                  </div>
                </DocSection>
              ) : null}

              {aiExams.length > 0 || assistantLoading ? (
                <DocSection title="Sugerido pela IA" hint="Rascunho a partir dos dados compartilhados do paciente. Você decide o que pedir; nada vem marcado.">
                  {aiExams.length > 0 ? (
                    <div className="flex flex-col">
                      {aiExams.map((e) => <ReasonRow key={e.name} ai name={e.name} reason={e.reason} on={has(e.name)} onToggle={() => toggle(e.name)} />)}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2" role="status" aria-label="Gerando sugestões">
                      <Skeleton className="h-11 w-full" />
                      <Skeleton className="h-11 w-5/6" />
                      <Skeleton className="h-11 w-4/6" />
                    </div>
                  )}
                </DocSection>
              ) : null}

              <DocSection title="Catálogo" hint="Abra um grupo para marcar exame por exame.">
                <div className="overflow-hidden rounded-xl border border-solid border-border bg-card">
                  {EXAM_GROUPS.map((g, gi) => {
                    const cnt = g.exams.filter(has).length;
                    const isOpen = openGroup === g.id;
                    return (
                      <div key={g.id} className={cn(gi > 0 && 'border-0 border-t border-solid border-border')}>
                        <button type="button" aria-expanded={isOpen} onClick={() => setOpenGroup(isOpen ? null : g.id)} className="flex min-h-12 w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-3 text-left font-[inherit] hover:bg-muted/60">
                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{g.label}</span>
                          {cnt > 0 ? <Badge variant="primary-light" size="sm">{cnt} de {g.exams.length}</Badge> : <span className="text-xs text-muted-foreground tabular-nums">{g.exams.length}</span>}
                          <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', isOpen && 'rotate-180')} aria-hidden="true" />
                        </button>
                        {isOpen ? <div className="grid grid-cols-1 gap-x-2 px-1.5 pb-2 sm:grid-cols-2">{g.exams.map((e) => <ExamRow key={e} name={e} on={has(e)} onToggle={() => toggle(e)} />)}</div> : null}
                      </div>
                    );
                  })}
                </div>
              </DocSection>
            </>
          )}
        </div>
      ) : (
        <div className="flex flex-col divide-y divide-border">
          <DocSection title={`No pedido (${n})`} hint="Toque no × para tirar um exame.">
            <div className="flex flex-col gap-3">
              {groups.map((g) => (
                <div key={g.label} className="flex flex-col gap-1.5">
                  {groups.length > 1 ? <p className="m-0 text-xs font-medium text-muted-foreground">{g.label}</p> : null}
                  <div className="flex flex-wrap gap-1.5">
                    {g.exams.map((e) => (
                      <span key={e} className="inline-flex min-h-11 items-center gap-0.5 rounded-full border border-solid border-border bg-card pl-3.5 text-sm text-foreground">
                        {e}
                        <button type="button" aria-label={`Tirar ${e}`} disabled={status !== 'idle'} onClick={() => toggle(e)} className="flex size-11 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-muted-foreground hover:text-foreground disabled:opacity-40"><X className="size-4" aria-hidden="true" /></button>
                      </span>
                    ))}
                  </div>
                </div>
              ))}
              {n === 0 ? <p className="m-0 text-sm text-muted-foreground">Nenhum exame no pedido. Volte ao passo 1 para escolher.</p> : null}
            </div>
          </DocSection>

          <DocSection title="Paciente e convênio" hint="O convênio sai no cabeçalho do pedido, ao lado do nome.">
            <Input value={convenioField} onChange={(e) => setConvenioField(e.target.value.slice(0, 80))} placeholder="Ex.: Unimed, Amil, particular" aria-label="Convênio ou plano do paciente" className="h-11 bg-card text-base" />
          </DocSection>

          <DocSection title="Indicação clínica" hint="Opcional. Sai no pedido, abaixo da lista.">
            <ReuiTextarea value={indication} onChange={(e) => { setIndication(e.target.value.slice(0, 300)); setIndicationFromAi(false); }} placeholder="Ex.: acompanhamento de rotina" className="min-h-20 text-base" aria-label="Indicação clínica" />
            {indicationFromAi ? <p className="m-0 text-xs text-muted-foreground" role="status">Preenchido pela IA como rascunho. Revise e ajuste antes de imprimir.</p> : null}
          </DocSection>

          {bothGuides ? (
            <DocSection title="Separar guias" hint="Laboratório e imagem/endoscopia saem em folhas distintas no mesmo documento, para entregar cada uma no seu lugar.">
              <SwitchRow on={split} onToggle={() => setSplit((v) => !v)} label="Separar guias (Laboratório / Imagem)" offLabel="Uma folha só" />
              {split ? (
                <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm text-muted-foreground">
                  <li>Guia 1 · Exames de laboratório · {guides.laboratorio.length}</li>
                  <li>Guia 2 · Imagem e endoscopia · {guides.imagem.length}</li>
                </ul>
              ) : null}
            </DocSection>
          ) : null}

          <DocSection title="Acompanhar a coleta no app" hint="O paciente recebe um aviso (sem o nome dos exames) e cada item é marcado quando o resultado chegar.">
            <SwitchRow on={plan} onToggle={() => setPlan((p) => !p)} label="Colocar no plano de coleta do paciente" offLabel="Só imprimir, sem avisar o paciente" />
            {plan ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground">Prazo para coletar:</span>
                {DUE.map((d) => <PickChip key={d} on={due === d} onClick={() => setDue(d)}>{d} dias</PickChip>)}
              </div>
            ) : null}
          </DocSection>

          <DocSection title="Prévia da folha" hint={splitActive ? 'Duas folhas no mesmo documento. A prévia mostra a primeira.' : hasLetterhead(settings.letterhead) ? 'Com o timbrado do seu consultório.' : 'Sem timbrado: sai com seu nome e CRM no cabeçalho.'}
            action={<Button variant="link" className="h-11 shrink-0 bg-transparent px-1 text-sm font-semibold hover:bg-transparent" onClick={onEditLetterhead}>{hasLetterhead(settings.letterhead) ? 'Editar timbrado' : 'Configurar timbrado'}</Button>}>
            <A4Preview html={html} label={splitActive ? 'Prévia do pedido de exames (primeira folha)' : 'Prévia do pedido de exames'} className="rounded-xl border border-solid border-border bg-white" />
          </DocSection>

          <DocSection title="Salvar como kit" hint="Para pedir este mesmo conjunto com um toque na próxima vez.">
            <div className="flex gap-2">
              <Input value={kitName} onChange={(e) => { setKitName(e.target.value.slice(0, 60)); setKitMsg(''); }} placeholder="Nome do kit" aria-label="Nome do kit" className="h-11 flex-1 bg-card text-base" />
              <Button variant="outline" className="h-11 px-4" disabled={n === 0} onClick={() => void saveKit()}>Salvar kit</Button>
            </div>
            {kitMsg ? <p className="m-0 text-xs text-muted-foreground" role="status">{kitMsg}</p> : null}
          </DocSection>
        </div>
      )}
    </DocSheet>
  );
}
