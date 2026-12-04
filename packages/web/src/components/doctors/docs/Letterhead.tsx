import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, FileText, ImagePlus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ReuiTextarea } from '@/components/reui/form-controls';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { IconTile } from '@/components/reui/icon-tile';
import { Badge } from '@/components/reui/badge';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { EMPTY_LETTERHEAD, buildLetterheadPreviewHtml, crmLabel, hasLetterhead, type DocDoctor, type Letterhead } from '../../../utils/clinicDoc';
import { A4Preview } from './A4Preview';
import { useDocSettings } from './useDocSettings';

const MAX_LOGO_CHARS = 380_000;

/** Reduz o logo no aparelho (até 520px de largura) e devolve como imagem embutida. */
async function fileToLogo(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('img')); i.src = url; });
    const draw = (maxW: number, type: 'image/png' | 'image/jpeg') => {
      const k = Math.min(1, maxW / img.naturalWidth, 320 / img.naturalHeight);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('canvas');
      if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
      ctx.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL(type, 0.86);
    };
    // PNG mantém o fundo transparente; se ficar pesado, cai para JPEG e depois para um tamanho menor.
    for (const [w, t] of [[520, 'image/png'], [520, 'image/jpeg'], [320, 'image/jpeg']] as const) {
      const out = draw(w, t);
      if (out.length <= MAX_LOGO_CHARS) return out;
    }
    throw new Error('big');
  } finally { URL.revokeObjectURL(url); }
}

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

/** Campos + prévia A4 ao vivo. A prévia é a mesma folha que vai para a impressão. */
export function LetterheadForm({ value, doctor, onSave }: { value: Letterhead | null; doctor: any; onSave: (l: Letterhead) => Promise<string | null> }) {
  const initial = useMemo<Letterhead>(() => (value ? { ...EMPTY_LETTERHEAD, ...value } : null) ?? { ...EMPTY_LETTERHEAD, clinicName: doctor?.clinicName ?? '', cityUf: doctor?.clinicCity ?? '', phone: doctor?.phone ?? '', tagline: doctor?.specialty ?? '' }, [value, doctor]);
  const [form, setForm] = useState<Letterhead>(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { setForm(initial); }, [initial]);

  const docDoctor: DocDoctor = { name: doctor?.name ?? 'Seu nome', crm: doctor?.crm, crmUf: doctor?.crmUf, specialty: doctor?.specialty };
  const html = useMemo(() => buildLetterheadPreviewHtml(form, docDoctor), [form, docDoctor.name, docDoctor.crm, docDoctor.crmUf, docDoctor.specialty]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(form) !== JSON.stringify(initial) || !value;

  const pickLogo = async (f?: File | null) => {
    if (!f) return;
    try { const logoDataUrl = await fileToLogo(f); setForm((x) => ({ ...x, logoDataUrl })); setMsg(null); }
    catch { setMsg({ ok: false, text: 'Não foi possível usar essa imagem. Tente um PNG ou JPG menor.' }); }
  };
  const save = async () => {
    setSaving(true);
    const err = await onSave(form);
    setSaving(false);
    setMsg(err ? { ok: false, text: err } : { ok: true, text: 'Timbrado salvo. Vale para os próximos pedidos e receitas.' });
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
          <Button className="h-12 text-base sm:self-start sm:px-6" disabled={saving || !dirty} onClick={() => void save()}>{saving ? 'Salvando…' : 'Salvar timbrado'}</Button>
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
  const { settings, loaded, failed, save, reload } = useDocSettings(token);
  return (
    <div id="timbrado" className="dx-island mt-5 scroll-mt-24">
      <Frame>
        <FrameHeader className="flex flex-row items-center gap-3">
          <IconTile variant="soft" size="sm" className="text-primary" aria-hidden="true"><FileText aria-hidden="true" /></IconTile>
          <div className="flex min-w-0 flex-1 flex-col gap-px">
            <FrameTitle role="heading" aria-level={2}>Papel timbrado</FrameTitle>
            <FrameDescription>O cabeçalho e o rodapé dos seus pedidos de exame e receitas.</FrameDescription>
          </div>
          {loaded && !failed ? <Badge variant={hasLetterhead(settings.letterhead) ? 'success-light' : 'warning-light'} size="lg">{hasLetterhead(settings.letterhead) ? 'Configurado' : 'A configurar'}</Badge> : null}
        </FrameHeader>
        <FramePanel>
          {!loaded ? <p className="m-0 text-sm text-muted-foreground">Carregando…</p>
            : failed ? <div className="flex flex-col items-start gap-2"><p className="m-0 text-sm text-muted-foreground">Não foi possível carregar o timbrado.</p><Button variant="outline" className="h-11 px-4" onClick={() => void reload()}>Tentar de novo</Button></div>
            : <LetterheadForm value={settings.letterhead} doctor={doctor} onSave={(l) => save({ letterhead: l })} />}
        </FramePanel>
      </Frame>
    </div>
  );
}

/** O mesmo formulário, aberto por cima do montador (sem perder o que o médico já escolheu). */
export function LetterheadSheet({ open, onOpenChange, value, doctor, onSave }: { open: boolean; onOpenChange: (o: boolean) => void; value: Letterhead | null; doctor: any; onSave: (l: Letterhead) => Promise<string | null> }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="!w-full gap-0 overflow-y-auto bg-background p-0 text-foreground sm:!max-w-2xl">
        <SheetHeader className="border-b border-border bg-card px-4 pt-[calc(12px+env(safe-area-inset-top,0px))] pb-3 pr-14">
          <SheetTitle className="text-lg font-semibold leading-tight">Papel timbrado</SheetTitle>
          <SheetDescription className="text-sm text-muted-foreground">Vale para todos os seus pedidos e receitas. Feche para voltar ao documento.</SheetDescription>
        </SheetHeader>
        <div className="p-4 pb-[calc(24px+env(safe-area-inset-bottom,0px))] [&>div]:lg:grid-cols-1"><LetterheadForm value={value} doctor={doctor} onSave={onSave} /></div>
      </SheetContent>
    </Sheet>
  );
}
