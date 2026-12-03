// "MOSTRAR NA CONSULTA" (frente LINK, 03/12/26) — /mostrar-na-consulta. O paciente gera um link
// temporário + QR com PIN de 6 dígitos; o médico abre no navegador do consultório a Ficha de Consulta
// SOMENTE LEITURA, sem criar conta. Nada é enviado sozinho: o paciente gera quando quer e revoga em
// 1 toque. Mesmo padrão visual do Cartão de Emergência (ReUI + QR da lib `qrcode`).
import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Box, Button, Skeleton } from '@mui/material';
import QrCode2OutlinedIcon from '@mui/icons-material/QrCode2Outlined';
import ShareOutlinedIcon from '@mui/icons-material/ShareOutlined';
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import { useNotify, useTranslate } from 'react-admin';
import { API_URL, apiHeaders } from '../config';
import { useSelectedPatient } from '../patient-context';
import { copyText } from '../utils/clipboard';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { Frame, FrameHeader, FrameTitle, FrameDescription, FramePanel } from '@/components/reui/frame';
import { Badge as ReuiBadge } from '@/components/reui/badge';
import { IconTile } from '@/components/reui/patterns';
import { Alert, AlertTitle, AlertDescription } from '@/components/reui/alert';
import { CardCheckbox } from '@/components/reui/form-controls';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import {
  HOURS_OPTIONS, expiresLabel, fmtDateTime, fmtPin, isCompletePin, isConsultHours, normalizePinInput, shareOrCopy, shareText,
  type ActiveConsultLink, type ConsultHours, type CreatedConsultLink,
} from '../utils/consultLink';

/** Botão-alvo ≥ 44px no padrão ReUI (chip de validade, ação secundária). */
const chip = 'inline-flex min-h-11 flex-1 items-center justify-center rounded-xl border px-3 py-2 text-center text-sm font-bold transition-colors cursor-pointer';
const chipOff = `${chip} border-border bg-card text-foreground hover:border-primary/40`;
const chipOn = `${chip} border-primary bg-primary/10 text-primary`;
const ghostBtn = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-sm font-bold text-foreground transition-colors hover:border-primary/40 hover:bg-muted/40 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50';
const dangerBtn = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-bold text-destructive-foreground transition-colors hover:bg-destructive/10 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50';

export const ConsultLinkPage = () => {
  useReuiThemeSync();
  const translate = useTranslate();
  const notify = useNotify();
  const [pid] = useSelectedPatient();
  const [hours, setHours] = useState<ConsultHours>(24);
  const [includeQuestions, setIncludeQuestions] = useState(false);
  const [pinMode, setPinMode] = useState<'auto' | 'choose'>('auto');
  const [customPin, setCustomPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<CreatedConsultLink | null>(null);
  const [qrImg, setQrImg] = useState<string | null>(null);
  const [items, setItems] = useState<ActiveConsultLink[]>([]);
  const [loadingList, setLoadingList] = useState(true);

  const loadList = useCallback(async () => {
    if (!pid) return;
    try {
      const r = await fetch(`${API_URL}/consult-links?patientId=${encodeURIComponent(pid)}`, { headers: apiHeaders() });
      if (r.ok) setItems(((await r.json()).items ?? []) as ActiveConsultLink[]);
      else if (r.status === 401 || r.status === 503) setItems([]);
    } catch { /* offline: a lista anterior continua na tela */ } finally { setLoadingList(false); }
  }, [pid]);

  useEffect(() => { void loadList(); }, [loadList]);

  const generate = async () => {
    if (busy) return;
    if (pinMode === 'choose' && !isCompletePin(customPin)) { notify('O PIN precisa ter 6 dígitos.', { type: 'warning' }); return; }
    setBusy(true);
    try {
      const r = await fetch(`${API_URL}/consult-links`, {
        method: 'POST',
        headers: apiHeaders(true),
        body: JSON.stringify({ patientId: pid, hours, includeQuestions, ...(pinMode === 'choose' ? { pin: customPin } : {}) }),
      });
      const body = (await r.json().catch(() => ({}))) as Partial<CreatedConsultLink> & { error?: string };
      if (!r.ok || !body.token) {
        notify(body.error || 'Não foi possível gerar o link. Tente de novo.', { type: 'error' });
        if (r.status === 409) void loadList();
        return;
      }
      const link = body as CreatedConsultLink;
      setCreated(link);
      setQrImg(await QRCode.toDataURL(link.url, { width: 360, margin: 1, errorCorrectionLevel: 'M' }));
      setCustomPin('');
      await loadList();
    } catch {
      notify('Sem conexão. Tente de novo.', { type: 'error' });
    } finally { setBusy(false); }
  };

  const revoke = async (id: string) => {
    try {
      const r = await fetch(`${API_URL}/consult-links/${encodeURIComponent(id)}`, { method: 'DELETE', headers: apiHeaders() });
      if (!r.ok) { notify('Não foi possível revogar. Tente de novo.', { type: 'error' }); return; }
      if (created?.id === id) { setCreated(null); setQrImg(null); }
      notify('Link revogado. Ele parou de abrir na hora.', { type: 'success' });
      await loadList();
    } catch { notify('Sem conexão. Tente de novo.', { type: 'error' }); }
  };

  const share = async () => {
    if (!created) return;
    const out = await shareOrCopy(shareText(created.url, created.pin, created.expiresAt), 'Ficha de consulta — Dr. Exame', typeof navigator !== 'undefined' ? navigator : null, copyText);
    notify(out === 'shared' ? 'Compartilhado.' : out === 'copied' ? 'Link e PIN copiados.' : 'Não deu para compartilhar. Copie o link e o PIN.', { type: out === 'failed' ? 'error' : 'success' });
  };

  const copyPin = async () => {
    if (!created) return;
    notify((await copyText(fmtPin(created.pin))) ? 'PIN copiado.' : 'Não deu para copiar o PIN.', { type: 'success' });
  };

  return (
    <PageContainer width="narrow" sx={{ pb: { xs: 10, sm: 5 } }}>
      <PageHeader
        icon={<QrCode2OutlinedIcon />}
        title={translate('page.consult_link', { _: 'Mostrar na consulta' })}
        subtitle={translate('page.consult_link_sub', { _: 'Gere um link temporário com QR e PIN. O médico abre no navegador do consultório, sem criar conta, e vê sua ficha de consulta somente leitura.' })}
      />

      <div className="dx-island space-y-4">
        {/* Vazio: explica em 2 linhas e deixa claro que nada é enviado sozinho */}
        {!created && items.length === 0 && !loadingList && (
          <Alert variant="info" role="status">
            <QrCode2OutlinedIcon sx={{ fontSize: 18 }} />
            <AlertTitle>Como funciona</AlertTitle>
            <AlertDescription>
              <p className="m-0">
                Você gera um link com validade curta (4 h, 24 h ou 3 dias) e um PIN de 6 dígitos. O médico escaneia o QR ou abre o link, digita o PIN e vê sua ficha — nada é enviado sozinho, e você revoga quando quiser.
              </p>
            </AlertDescription>
          </Alert>
        )}

        {/* Formulário */}
        <Frame>
          <FrameHeader className="flex-row flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <IconTile tone="primary" size="md"><QrCode2OutlinedIcon sx={{ fontSize: 20 }} /></IconTile>
              <div>
                <FrameTitle>Gerar link e QR</FrameTitle>
                <FrameDescription>Escolha a validade. O PIN sempre acompanha o link.</FrameDescription>
              </div>
            </div>
            {items.length > 0 && <ReuiBadge variant="primary-light" size="sm">{items.length}/5 ativo{items.length > 1 ? 's' : ''}</ReuiBadge>}
          </FrameHeader>
          <FramePanel className="space-y-3 p-4">
            <div>
              <div className="mb-1.5 text-sm font-semibold text-foreground">Validade do link</div>
              <div role="radiogroup" aria-label="Validade do link" className="grid grid-cols-3 gap-2">
                {HOURS_OPTIONS.map((o) => (
                  <button key={o.value} type="button" role="radio" aria-checked={hours === o.value} onClick={() => setHours(o.value)} className={`${hours === o.value ? chipOn : chipOff} flex-col items-center justify-center gap-0.5 px-2 py-2.5 text-center`}>
                    <span className="whitespace-nowrap font-bold">{o.label}</span>
                    <span className="text-[0.6875rem] leading-tight font-medium text-muted-foreground">{o.hint}</span>
                  </button>
                ))}
              </div>
            </div>

            <CardCheckbox
              checked={includeQuestions}
              onCheckedChange={setIncludeQuestions}
              title="Incluir minhas perguntas para o médico"
              description="Só o texto das perguntas que você deixou em aberto — sem anexos."
            />

            <div>
              <div className="mb-1.5 text-sm font-semibold text-foreground">PIN de 6 dígitos</div>
              <div role="radiogroup" aria-label="PIN" className="flex flex-wrap gap-2">
                <button type="button" role="radio" aria-checked={pinMode === 'auto'} onClick={() => setPinMode('auto')} className={pinMode === 'auto' ? chipOn : chipOff}>Gerar um PIN</button>
                <button type="button" role="radio" aria-checked={pinMode === 'choose'} onClick={() => setPinMode('choose')} className={pinMode === 'choose' ? chipOn : chipOff}>Escolher meu PIN</button>
              </div>
              {pinMode === 'choose' && (
                <input
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  aria-label="PIN de 6 dígitos"
                  value={customPin}
                  onChange={(e) => setCustomPin(normalizePinInput(e.target.value))}
                  placeholder="6 dígitos"
                  className="mt-2 h-12 w-full rounded-xl border border-input bg-background px-4 text-center text-xl font-bold tracking-[0.3em] text-foreground tabular-nums outline-none placeholder:tracking-normal placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
                />
              )}
            </div>

            <Button variant="contained" onClick={generate} disabled={busy || !pid || !isConsultHours(hours)} sx={{ minHeight: 48, borderRadius: '12px', fontWeight: 800, textTransform: 'none' }}>
              {busy ? 'Gerando…' : 'Gerar link e QR'}
            </Button>
            <p className="m-0 text-xs text-muted-foreground">
              <VerifiedUserOutlinedIcon sx={{ fontSize: 14, verticalAlign: 'text-bottom', mr: 0.5 }} />
              O médico vê só o essencial (alergias, remédios, exames, pressão e peso) — nunca CPF, telefone ou foto. Cada abertura fica registrada.
            </p>
          </FramePanel>
        </Frame>

        {/* Resultado: QR grande, link, PIN, validade, ações */}
        {created && (
          <Frame spacing="sm">
            <FrameHeader className="flex-row flex-wrap items-center justify-between gap-2">
              <div>
                <FrameTitle className="text-base font-bold">Seu link está pronto</FrameTitle>
                <FrameDescription className="text-xs">{expiresLabel(created.expiresAt)}</FrameDescription>
              </div>
              <ReuiBadge variant="success-light" size="sm">ativo</ReuiBadge>
            </FrameHeader>
            <FramePanel className="flex flex-col items-center gap-3 p-4">
              {qrImg ? (
                <Box component="img" src={qrImg} alt="QR da ficha de consulta" sx={{ width: { xs: 232, sm: 280 }, height: { xs: 232, sm: 280 }, borderRadius: '16px', border: '1px solid', borderColor: 'divider', p: 1, bgcolor: '#fff' }} />
              ) : (
                <Skeleton variant="rectangular" width={232} height={232} sx={{ borderRadius: '16px' }} />
              )}
              <div className="w-full rounded-xl border border-border bg-muted/40 px-3 py-2.5">
                <div className="text-[0.6875rem] font-bold uppercase tracking-wider text-muted-foreground">Link</div>
                <div className="break-all font-mono text-xs text-foreground">{created.url}</div>
              </div>
              <div className="w-full rounded-xl border border-primary/20 bg-primary/10 px-3 py-2.5 text-center">
                <div className="text-[0.6875rem] font-bold uppercase tracking-wider text-muted-foreground">PIN — diga ou envie separado do link</div>
                <div className="text-3xl font-black tracking-[0.2em] text-primary tabular-nums">{fmtPin(created.pin)}</div>
              </div>
              <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-3">
                <button type="button" className={ghostBtn} onClick={async () => notify((await copyText(created.url)) ? 'Link copiado.' : 'Não deu para copiar.', { type: 'success' })}>
                  <ContentCopyOutlinedIcon sx={{ fontSize: 18 }} />
                  Copiar link
                </button>
                <button type="button" className={ghostBtn} onClick={copyPin}>
                  <ContentCopyOutlinedIcon sx={{ fontSize: 18 }} />
                  Copiar PIN
                </button>
                <button type="button" className={ghostBtn} onClick={share}>
                  <ShareOutlinedIcon sx={{ fontSize: 18 }} />
                  Compartilhar
                </button>
              </div>
              <button type="button" className={dangerBtn} onClick={() => revoke(created.id)}>
                <BlockOutlinedIcon sx={{ fontSize: 18 }} />
                Revogar este link
              </button>
              <p className="m-0 text-center text-xs text-muted-foreground">Dica: mostre o QR na tela do seu celular — o médico escaneia com a câmera. Depois diga o PIN.</p>
            </FramePanel>
          </Frame>
        )}

        {/* Links ativos */}
        {items.length > 0 && (
          <Frame spacing="sm">
            <FrameHeader>
              <FrameTitle className="text-base font-bold">Links ativos</FrameTitle>
              <FrameDescription className="text-xs">Vencem sozinhos; revogue para cortar antes.</FrameDescription>
            </FrameHeader>
            <FramePanel className="divide-y divide-border/70 p-0">
              {items.map((it) => (
                <div key={it.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3">
                  <div className="min-w-0 flex-1 basis-48">
                    <div className="text-sm font-bold text-foreground">{it.patientFirstName}{it.includeQuestions ? ' · com perguntas' : ''}</div>
                    <div className="text-xs text-muted-foreground tabular-nums">
                      criado {fmtDateTime(it.createdAt)} · {expiresLabel(it.expiresAt)}
                    </div>
                    <div className="text-xs text-muted-foreground tabular-nums">
                      {it.accessCount === 0 ? 'ainda não aberto' : `aberto ${it.accessCount}×${it.lastAccessAt ? `, última em ${fmtDateTime(it.lastAccessAt)}` : ''}`}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {created?.id === it.id && <ReuiBadge variant="success-light" size="sm">mostrado acima</ReuiBadge>}
                    <button type="button" className={dangerBtn} onClick={() => revoke(it.id)}>
                      <BlockOutlinedIcon sx={{ fontSize: 18 }} />
                      Revogar
                    </button>
                  </div>
                </div>
              ))}
            </FramePanel>
          </Frame>
        )}

        {loadingList && items.length === 0 && <Skeleton variant="rectangular" height={72} sx={{ borderRadius: 2 }} />}
      </div>
    </PageContainer>
  );
};

export default ConsultLinkPage;
