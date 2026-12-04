import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, FileText, ImagePlus, PenLine, Plus, Trash2 } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ReuiTextarea } from '@/components/reui/form-controls';
import { Skeleton } from '@/components/ui/skeleton';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { IconTile } from '@/components/reui/icon-tile';
import { Badge } from '@/components/reui/badge';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { EMPTY_LETTERHEAD, buildLetterheadPreviewHtml, crmLabel, hasLetterhead, type DocDoctor, type Letterhead } from '../../../utils/clinicDoc';
import { A4Preview } from './A4Preview';
import { fileToLogo, fileToSignature } from './imageDataUrl';
import { activeProfilePatch, newId, useDocSettings, useLetterheadExtras, type LetterheadExtras } from './useDocSettings';

/** Quantos timbrados o médico pode guardar (um por lugar de atendimento, por exemplo). */
export const MAX_LETTERHEADS = 6;

type FieldKey = 'clinicName' | 'tagline' | 'address' | 'cityUf' | 'phone' | 'email' | 'site' | 'footerNote';
const FIELDS: { key: FieldKey; label: string; placeholder: string; max: number; wide?: boolean; inputMode?: 'tel' | 'email' | 'url' }[] = [
  { key: 'clinicName', label: 'Nome do consultório ou clínica', placeholder: 'Como aparece no topo da folha', max: 80, wide: true },
  { key: 'tagline', label: 'Linha de apoio', placeholder: 'Ex.: Endocrinologia e metabologia', max: 120, wide: true },
  { key: 'address', label: 'Endereço', placeholder: 'Rua, número, sala', max: 160, wide: true },
  { key: 'cityUf', label: 'Cidade e UF', placeholder: 'São Paulo - SP', max: 80 },
  { key: 'phone', label: 'Telefone', placeholder: '(11) 0000-0000', max: 40, inputMode: 'tel' },
  { key: 'email', label: 'E-mail', placeholder: 'contato@consultorio.com.br', max: 120, inputMode: 'email' },
  { key: 'site', label: 'Site ou rede social', placeholder: 'Opcional', max: 120, inputMode: 'url' },
  { key: 'footerNote', label: 'Linha extra do rodapé', placeholder: 'Opcional. Ex.: outra unidade de atendimento', max: 160, wide: true },
];

/** Começo sugerido a partir do que o médico já tem no cadastro. */
const defaultsFrom = (doctor: any): Letterhead => ({ ...EMPTY_LETTERHEAD, clinicName: doctor?.clinicName ?? '', cityUf: doctor?.clinicCity ?? '', phone: doctor?.phone ?? '', tagline: doctor?.specialty ?? '' });

/** Um timbrado salvo: toque usa, lixeira apaga. Rótulo curto nunca quebra em duas linhas. */
const ProfileChip = ({ label, on, busy, canDelete, onPick, onDelete }: { label: string; on: boolean; busy: boolean; canDelete: boolean; onPick: () => void; onDelete: () => void }) => (
  <span className={cn('inline-flex items-center overflow-hidden rounded-full border border-solid transition-colors', on ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card text-foreground')}>
    <button type="button" aria-pressed={on} aria-label={`Usar o timbrado ${label}`} title={label} onClick={onPick} disabled={busy}
      className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 border-0 bg-transparent px-3.5 text-sm font-medium font-[inherit] disabled:cursor-default disabled:opacity-60">
      {on ? <Check className="size-4 shrink-0" aria-hidden="true" /> : null}
      <span className="max-w-[9rem] truncate">{label}</span>
    </button>
    {canDelete ? (
      <button type="button" aria-label={`Excluir o timbrado ${label}`} onClick={onDelete} disabled={busy}
        className="flex size-11 cursor-pointer items-center justify-center border-0 border-l border-solid border-l-muted-foreground/40 bg-transparent text-muted-foreground hover:text-destructive disabled:opacity-50">
        <Trash2 className="size-4" aria-hidden="true" />
      </button>
    ) : null}
  </span>
);

/** Campos + prévia A4 ao vivo. A prévia é a mesma folha que vai para a impressão. */
export function LetterheadForm({ value, doctor, onSave, extras }: { value: Letterhead | null; doctor: any; onSave: (l: Letterhead) => Promise<string | null>; extras?: LetterheadExtras }) {
  // Timbrado salvo antes dos campos novos (nome na folha, títulos, linha extra) entra já completo.
  const initial = useMemo<Letterhead>(() => (value ? { ...EMPTY_LETTERHEAD, ...value } : null) ?? defaultsFrom(doctor), [value, doctor]);
  const [form, setForm] = useState<Letterhead>(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const sigRef = useRef<HTMLInputElement>(null);
  const [sigBusy, setSigBusy] = useState(false);
  const [busyProfile, setBusyProfile] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  useEffect(() => { setForm(initial); }, [initial]);

  const docDoctor: DocDoctor = { name: doctor?.name ?? 'Seu nome', crm: doctor?.crm, crmUf: doctor?.crmUf, specialty: doctor?.specialty };
  const sig = extras?.signatureDataUrl ?? '';
  const html = useMemo(() => buildLetterheadPreviewHtml(form, docDoctor, sig), [form, docDoctor.name, docDoctor.crm, docDoctor.crmUf, docDoctor.specialty, sig]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(form) !== JSON.stringify(initial) || !value;
  const profiles = extras?.profiles ?? [];
  const activeId = extras?.activeId ?? null;

  const pickLogo = async (f?: File | null) => {
    if (!f) return;
    try { const logoDataUrl = await fileToLogo(f); setForm((x) => ({ ...x, logoDataUrl })); setMsg(null); }
    catch { setMsg({ ok: false, text: 'Não foi possível usar essa imagem. Tente um PNG ou JPG menor.' }); }
  };

  const pickSignature = async (f?: File | null) => {
    if (!f || !extras) return;
    setSigBusy(true); setMsg(null);
    try {
      const dataUrl = await fileToSignature(f);
      const err = await extras.onSignature(dataUrl);
      if (err) setMsg({ ok: false, text: err });
    } catch { setMsg({ ok: false, text: 'Não foi possível usar essa imagem. Tente um PNG ou JPG menor.' }); }
    finally { setSigBusy(false); }
  };
  const removeSignature = async () => {
    if (!extras) return;
    setSigBusy(true); setMsg(null);
    const err = await extras.onSignature('');
    setSigBusy(false);
    if (err) setMsg({ ok: false, text: err });
  };

  const save = async () => {
    setSaving(true);
    const err = await onSave(form);
    setSaving(false);
    setMsg(err ? { ok: false, text: err } : { ok: true, text: 'Timbrado salvo. Vale para os próximos pedidos e receitas.' });
    return err;
  };

  /** Troca o timbrado em uso. Se o atual foi editado sem salvar, salva antes (nada se perde). */
  const switchProfile = async (id: string) => {
    if (!extras || busyProfile || id === activeId) return;
    setBusyProfile(true); setConfirmDel(null); setMsg(null);
    try {
      if (dirty) { const err = await save(); if (err) return; }
      const err = await extras.onProfiles(profiles, id);
      if (err) setMsg({ ok: false, text: err });
    } finally { setBusyProfile(false); }
  };

  const createProfile = async () => {
    const label = newLabel.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (label.length < 2) { setMsg({ ok: false, text: 'Dê um nome ao novo timbrado (ex.: Clínica IATO).' }); return; }
    if (profiles.length >= MAX_LETTERHEADS) { setMsg({ ok: false, text: `Você já tem ${MAX_LETTERHEADS} timbrados. Exclua um para criar outro.` }); return; }
    if (!extras || busyProfile) return;
    setBusyProfile(true); setMsg(null);
    try {
      if (dirty) { const err = await save(); if (err) return; }
      const id = newId();
      const err = await extras.onProfiles([...profiles, { id, label, letterhead: defaultsFrom(doctor) }], id);
      if (err) { setMsg({ ok: false, text: err }); return; }
      setNewOpen(false); setNewLabel('');
      setMsg({ ok: true, text: `Timbrado "${label}" criado. Preencha os campos e salve.` });
    } finally { setBusyProfile(false); }
  };

  const deleteProfile = async (id: string) => {
    if (!extras || busyProfile) return;
    if (confirmDel !== id) { setConfirmDel(id); return; } // primeiro toque só arma; o segundo confirma
    const next = profiles.filter((p) => p.id !== id);
    if (!next.length) { setConfirmDel(null); return; }
    setBusyProfile(true); setMsg(null); setConfirmDel(null);
    try {
      const err = await extras.onProfiles(next, id === activeId ? next[0].id : activeId);
      if (err) setMsg({ ok: false, text: err });
    } finally { setBusyProfile(false); }
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-16 w-28 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-dashed border-border bg-white p-1.5">
            {form.logoDataUrl ? <img src={form.logoDataUrl} alt="Logo do consultório" className="max-h-full max-w-full object-contain" /> : <ImagePlus className="size-6 text-muted-foreground" aria-hidden="true" />}
          </div>
          <div className="flex min-w-0 flex-1 flex-wrap gap-2">
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { void pickLogo(e.target.files?.[0]); e.target.value = ''; }} />
            <Button variant="outline" className="h-11 px-4" onClick={() => fileRef.current?.click()}><ImagePlus aria-hidden="true" />{form.logoDataUrl ? 'Trocar logo' : 'Enviar logo'}</Button>
            {form.logoDataUrl ? <Button variant="ghost" className="h-11 px-3 text-muted-foreground" onClick={() => setForm((x) => ({ ...x, logoDataUrl: '' }))}><Trash2 aria-hidden="true" />Tirar</Button> : null}
          </div>
        </div>

        {/* Assinatura digitalizada: mesma máquina do logo (reduzida no aparelho), vai no pé da folha. */}
        {extras ? (
          <div className="flex flex-col gap-2">
            <p className="m-0 text-sm font-medium text-foreground">Assinatura digitalizada</p>
            <div className="flex items-center gap-3">
              <div className="flex h-20 w-40 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-dashed border-border bg-white p-2">
                {sigBusy ? <Skeleton className="h-full w-full" /> : sig ? <img src={sig} alt="Sua assinatura" className="max-h-full max-w-full object-contain" /> : <PenLine className="size-6 text-muted-foreground" aria-hidden="true" />}
              </div>
              <div className="flex min-w-0 flex-1 flex-wrap gap-2">
                <input ref={sigRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" disabled={sigBusy} onChange={(e) => { void pickSignature(e.target.files?.[0]); e.target.value = ''; }} />
                <Button variant="outline" className="h-11 px-4" disabled={sigBusy} onClick={() => sigRef.current?.click()}><PenLine aria-hidden="true" />{sig ? 'Trocar assinatura' : 'Enviar assinatura'}</Button>
                {sig ? <Button variant="ghost" className="h-11 px-3 text-muted-foreground" disabled={sigBusy} onClick={() => void removeSignature()}><Trash2 aria-hidden="true" />Tirar</Button> : null}
              </div>
            </div>
            <p className="m-0 text-xs text-muted-foreground">Uma foto ou digitalização da sua assinatura, de preferência sem fundo. Sai no pé dos documentos, sobre a linha do seu nome.</p>
          </div>
        ) : null}

        {/* Timbrados: um por lugar de atendimento. O que está em uso leva o ✓. */}
        {extras ? (
          <div className="flex flex-col gap-2">
            <p className="m-0 text-sm font-medium text-foreground">Seus timbrados</p>
            <div className="flex flex-wrap items-center gap-2">
              {profiles.map((p) => (
                <ProfileChip key={p.id} label={p.label || p.letterhead.clinicName || 'Sem nome'} on={p.id === activeId} busy={busyProfile} onPick={() => void switchProfile(p.id)} canDelete={profiles.length > 1} onDelete={() => void deleteProfile(p.id)} />
              ))}
              {profiles.length < MAX_LETTERHEADS ? <Button variant="outline" className="h-11 px-3" disabled={busyProfile || newOpen} onClick={() => { setNewOpen(true); setNewLabel(''); setConfirmDel(null); }}><Plus aria-hidden="true" />Novo timbrado</Button> : null}
            </div>
            {profiles.length > 1 ? <p className="m-0 text-xs text-muted-foreground">Toque para usar. O que você editou é salvo antes da troca.</p> : null}
            {confirmDel ? (
              <div className="flex flex-col gap-2 rounded-xl border border-solid border-warning/50 bg-warning/10 p-3" role="alertdialog" aria-label="Excluir timbrado">
                <p className="m-0 text-sm text-foreground">Excluir o timbrado <span className="font-semibold">{profiles.find((p) => p.id === confirmDel)?.label}</span>? Os documentos já emitidos não mudam.</p>
                <div className="flex gap-2">
                  <Button variant="outline" className="h-11 flex-1" disabled={busyProfile} onClick={() => setConfirmDel(null)}>Manter</Button>
                  <Button variant="destructive" className="h-11 flex-1" disabled={busyProfile} onClick={() => void deleteProfile(confirmDel)}>Excluir</Button>
                </div>
              </div>
            ) : null}
            {newOpen ? (
              <div className="flex flex-col gap-2 rounded-xl border border-solid border-border bg-card p-3">
                <label className="flex min-w-0 flex-col gap-1">
                  <span className="text-sm font-medium text-foreground">Nome do novo timbrado</span>
                  <Input value={newLabel} onChange={(e) => setNewLabel(e.target.value.slice(0, 40))} placeholder="Ex.: Clínica IATO" aria-label="Nome do novo timbrado" className="h-11 bg-card text-base" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void createProfile(); } }} />
                </label>
                <div className="flex gap-2">
                  <Button variant="outline" className="h-11 flex-1" disabled={busyProfile} onClick={() => setNewOpen(false)}>Cancelar</Button>
                  <Button className="h-11 flex-1" disabled={busyProfile} onClick={() => void createProfile()}>Criar timbrado</Button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {FIELDS.map((f) => (
            <label key={f.key} className={`flex flex-col gap-1 ${f.wide ? 'sm:col-span-2' : ''}`}>
              <span className="text-sm font-medium text-foreground">{f.label}</span>
              <Input value={form[f.key] ?? ''} inputMode={f.inputMode} onChange={(e) => { setForm((x) => ({ ...x, [f.key]: e.target.value.slice(0, f.max) })); setMsg(null); }} placeholder={f.placeholder} className="h-11 bg-card text-base" />
            </label>
          ))}
        </div>
        <fieldset className="m-0 flex flex-col gap-3 rounded-xl border border-solid border-border bg-muted/30 p-3">
          <legend className="px-1 text-sm font-semibold text-foreground">Como você assina</legend>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium text-foreground">Nome na folha</span>
            <Input value={form.doctorName ?? ''} onChange={(e) => { setForm((x) => ({ ...x, doctorName: e.target.value.slice(0, 80) })); setMsg(null); }} placeholder={doctor?.name ?? 'Seu nome'} className="h-11 bg-card text-base" />
            <span className="text-xs text-muted-foreground">Em branco, sai o nome do cadastro. O CRM é sempre o do cadastro{crmLabel({ crm: doctor?.crm, crmUf: doctor?.crmUf }) ? ` (${crmLabel({ crm: doctor?.crm, crmUf: doctor?.crmUf })})` : ''}.</span>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium text-foreground">Especialidade e títulos</span>
            <ReuiTextarea value={form.credentials ?? ''} onChange={(e) => { setForm((x) => ({ ...x, credentials: e.target.value.slice(0, 240) })); setMsg(null); }} placeholder={'Uma linha por item. Ex.:\nCirurgia bariátrica e metabólica\nMembro titular da sociedade da especialidade'} className="min-h-24 bg-card text-base" />
            <span className="text-xs text-muted-foreground">Até 4 linhas, do seu jeito. Em branco, sai a especialidade do cadastro{doctor?.specialty ? ` (${doctor.specialty})` : ''}.</span>
          </label>
        </fieldset>
        <div className="flex flex-col gap-2">
          <Button className="h-12 text-base sm:self-start sm:px-6" disabled={saving || busyProfile} onClick={() => void save()}>{saving ? 'Salvando…' : 'Salvar timbrado'}</Button>
          {msg ? <p className={`m-0 flex items-start gap-1.5 text-sm ${msg.ok ? 'text-foreground' : 'text-destructive'}`} role="status">{msg.ok ? <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" /> : null}{msg.text}</p> : null}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <p className="m-0 text-xs font-medium text-muted-foreground">Prévia da folha (paciente e exames de exemplo)</p>
        <A4Preview html={html} label="Prévia do papel timbrado" className="rounded-xl border border-solid border-border bg-white" />
      </div>
    </div>
  );
}

/** Cartão do Perfil do médico. */
export function LetterheadCard({ token, doctor }: { token: string; doctor: any }) {
  useReuiThemeSync();
  const { settings, loaded, failed, extras, save, reload } = useDocSettings(token);
  const lh = useLetterheadExtras({ settings, extras, save, fallback: defaultsFrom(doctor) });

  return (
    <div id="timbrado" className="dx-island mt-5 scroll-mt-24">
      <Frame>
        <FrameHeader className="flex-row items-center gap-3">
          <IconTile variant="soft" size="sm" className="text-primary" aria-hidden="true"><FileText aria-hidden="true" /></IconTile>
          <div className="flex min-w-0 flex-1 flex-col gap-px">
            <FrameTitle role="heading" aria-level={2}>{extras ? 'Timbrado e impressão' : 'Papel timbrado'}</FrameTitle>
            <FrameDescription>{extras ? 'Seus timbrados e sua assinatura nos pedidos de exame e receitas.' : 'O cabeçalho e o rodapé dos seus pedidos de exame e receitas.'}</FrameDescription>
          </div>
          {loaded && !failed ? <Badge variant={hasLetterhead(settings.letterhead) ? 'success-light' : 'warning-light'} size="lg">{hasLetterhead(settings.letterhead) ? 'Configurado' : 'A configurar'}</Badge> : null}
        </FrameHeader>
        <FramePanel>
          {!loaded ? (
            <div className="flex flex-col gap-3" role="status" aria-label="Carregando o timbrado">
              <Skeleton className="h-16 w-48" />
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-11 w-2/3" />
            </div>
          ) : failed ? <div className="flex flex-col items-start gap-2"><p className="m-0 text-sm text-muted-foreground">Não foi possível carregar o timbrado.</p><Button variant="outline" className="h-11 px-4" onClick={() => void reload()}>Tentar de novo</Button></div>
            : extras && lh ? (
              <LetterheadForm
                value={settings.letterhead}
                doctor={doctor}
                onSave={(l) => save(activeProfilePatch(lh.profiles, lh.activeId, l))}
                extras={lh}
              />
            ) : <LetterheadForm value={settings.letterhead} doctor={doctor} onSave={(l) => save({ letterhead: l })} />}
        </FramePanel>
      </Frame>
    </div>
  );
}

/** O mesmo formulário, aberto por cima do montador (sem perder o que o médico já escolheu). */
export function LetterheadSheet({ open, onOpenChange, value, doctor, onSave, extras }: { open: boolean; onOpenChange: (o: boolean) => void; value: Letterhead | null; doctor: any; onSave: (l: Letterhead) => Promise<string | null>; extras?: LetterheadExtras }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="!w-full gap-0 overflow-y-auto bg-background p-0 text-foreground sm:!max-w-2xl">
        <SheetHeader className="border-b border-border bg-card px-4 pt-[calc(12px+env(safe-area-inset-top,0px))] pb-3 pr-14">
          <SheetTitle className="text-lg font-semibold leading-tight">Papel timbrado</SheetTitle>
          <SheetDescription className="text-sm text-muted-foreground">Vale para todos os seus pedidos e receitas. Feche para voltar ao documento.</SheetDescription>
        </SheetHeader>
        <div className="p-4 pb-[calc(24px+env(safe-area-inset-bottom,0px))] [&>div]:lg:grid-cols-1"><LetterheadForm value={value} doctor={doctor} onSave={onSave} extras={extras} /></div>
      </SheetContent>
    </Sheet>
  );
}
