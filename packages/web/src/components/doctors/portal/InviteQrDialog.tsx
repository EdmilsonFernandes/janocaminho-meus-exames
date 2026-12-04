import { useEffect, useState } from 'react';
import { AlertTriangle, Check, Copy, Loader2, MessageCircle, QrCode, ShieldAlert, Users, X } from 'lucide-react';
import { cn } from 'cn';
import QRCode from 'qrcode';
import { API_URL } from '../../../config';
import { copyText } from '../../../utils/clipboard';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/reui/alert';

export type InviteQrState = 'loading' | 'ready' | 'none' | 'forbidden' | 'error';

type QrCode = { code: string; url: string };

/** Botão de 44px (contrato de acabamento: alvo de toque mínimo em todo controle). */
const BTN = 'h-11 rounded-xl px-4 text-sm font-semibold';
const BTN_GHOST = cn(BTN, 'border-border bg-card text-foreground hover:bg-muted');

/**
 * "Convidar paciente" do cabeçalho (04/12/26): o QR permanente de consultório + o link copiável +
 * o convite nominal pelo WhatsApp, num diálogo só. Antes o QR morava dentro da aba Convites e o
 * botão de WhatsApp ocupava um cartão inteiro na Home.
 *
 * O QR aponta para /#/convite-medico/<código>: o paciente escaneia, entra no app e ESCOLHE o que
 * compartilhar — o código sozinho não libera nada. Só médico com identidade verificada gera.
 */
export function InviteQrDialog({ open, onOpenChange, doctorName, pendingInvites, onNewInvite, onManageInvites, onVerifyIdentity }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  doctorName?: string | null;
  pendingInvites: number;
  /** Convite nominal (nome + WhatsApp/e-mail): abre o diálogo que já existia no portal. */
  onNewInvite: () => void;
  onManageInvites: () => void;
  /** Identidade ainda não verificada: leva para a verificação. */
  onVerifyIdentity: () => void;
}) {
  useReuiThemeSync();
  const [state, setState] = useState<InviteQrState>('loading');
  const [code, setCode] = useState<QrCode | null>(null);
  const [qrImg, setQrImg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const headers = { Authorization: `Bearer ${localStorage.getItem('doctorToken') ?? ''}` };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setState('loading');
    setQrImg(null);
    setCopied(false);
    fetch(`${API_URL}/consult-links/doctor-invite-code`, { headers })
      .then(async (r) => {
        if (cancelled) return;
        if (r.ok) { setCode((await r.json()) as QrCode); setState('ready'); }
        else { setCode(null); setState(r.status === 403 ? 'forbidden' : r.status === 404 ? 'none' : 'error'); }
      })
      .catch(() => { if (!cancelled) { setCode(null); setState('error'); } });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!code) { setQrImg(null); return; }
    let cancelled = false;
    QRCode.toDataURL(code.url, { width: 320, margin: 1, errorCorrectionLevel: 'M' })
      .then((url) => { if (!cancelled) setQrImg(url); })
      .catch(() => { if (!cancelled) setQrImg(null); });
    return () => { cancelled = true; };
  }, [code]);

  const generate = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await fetch(`${API_URL}/consult-links/doctor-invite-code`, { method: 'POST', headers });
      if (r.ok) { setCode((await r.json()) as QrCode); setState('ready'); }
      else if (r.status === 403) setState('forbidden');
      else setState('error');
    } catch {
      setState('error');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!code) return;
    setCopied(await copyText(code.url));
    setTimeout(() => setCopied(false), 1800);
  };

  const firstName = (doctorName || 'seu médico').replace(/^Dr[aº.]*\s+/i, '').split(' ')[0];
  const waText = code ? `Olá! Aqui é ${firstName}. Entre no app Dr. Exame por este link para eu acompanhar seus exames: ${code.url}` : '';
  const wa = `https://wa.me/?text=${encodeURIComponent(waText)}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Fechar próprio, de 44px (o padrão do diálogo tem 28px — abaixo do alvo de toque). */}
      <DialogContent showCloseButton={false} className="dx-island gap-4 sm:max-w-md">
        <DialogClose render={<Button variant="ghost" className="absolute top-1 right-1 size-11" />} aria-label="Fechar">
          <X aria-hidden="true" />
        </DialogClose>
        <div className="flex items-center gap-2.5 pr-8">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary" aria-hidden="true"><QrCode className="size-5" /></span>
          <div className="min-w-0">
            <DialogTitle className="text-base font-semibold leading-tight">Convidar paciente</DialogTitle>
            <DialogDescription className="mt-0.5 text-xs">O paciente escaneia na recepção, entra no app e escolhe o que compartilhar.</DialogDescription>
          </div>
        </div>

        {state === 'loading' && (
          <div className="flex flex-col items-center gap-3 py-2" role="status" aria-live="polite">
            <div className="size-[196px] animate-pulse rounded-2xl bg-muted" aria-hidden="true" />
            <span className="text-xs text-muted-foreground">Buscando seu QR de consultório…</span>
          </div>
        )}

        {state === 'ready' && code && (
          <div className="flex flex-col gap-3">
            <div className="flex justify-center">
              <div className="rounded-2xl border border-border bg-white p-2">
                {qrImg
                  ? <img src={qrImg} alt={`QR de consultório — código ${code.code}`} width={196} height={196} className="block size-[196px]" />
                  : <div className="size-[196px] animate-pulse rounded-xl bg-muted" aria-hidden="true" />}
              </div>
            </div>
            <p className="m-0 break-all text-center text-xs text-muted-foreground">Aponta para <span className="font-mono text-foreground">{code.url}</span></p>
            <Button variant="outline" className={BTN_GHOST} onClick={() => void copy()} aria-label="Copiar link do QR">
              {copied ? <Check className="text-success" aria-hidden="true" /> : <Copy aria-hidden="true" />}
              {copied ? 'Link copiado' : 'Copiar link'}
            </Button>
            <a
              href={wa}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(BTN, 'inline-flex items-center justify-center gap-2 border border-border bg-[#25D366] text-white no-underline hover:bg-[#1ea952]')}
            >
              <MessageCircle aria-hidden="true" />
              Enviar link no WhatsApp
            </a>
          </div>
        )}

        {state === 'none' && (
          <div className="flex flex-col items-start gap-2">
            <p className="m-0 text-sm text-muted-foreground">Imprima para a recepção, use na assinatura do WhatsApp ou no rodapé da receita. Cada paciente que escanear entra no app já vinculado a você, só depois do consentimento dele.</p>
            <Button className={BTN} onClick={() => void generate()} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <QrCode aria-hidden="true" />}
              {busy ? 'Gerando…' : 'Gerar QR de consultório'}
            </Button>
          </div>
        )}

        {state === 'forbidden' && (
          <Alert variant="warning" role="status">
            <ShieldAlert aria-hidden="true" />
            <AlertTitle>Confirme sua identidade para liberar o QR</AlertTitle>
            <AlertDescription>
              <p className="m-0">O QR de consultório só existe para médico com identidade verificada — é o que garante ao paciente que o convite é seu.</p>
              <Button variant="outline" className={cn(BTN_GHOST, 'mt-2')} onClick={() => { onOpenChange(false); onVerifyIdentity(); }}>Verificar identidade</Button>
            </AlertDescription>
          </Alert>
        )}

        {state === 'error' && (
          <Alert variant="default" role="status">
            <AlertTriangle aria-hidden="true" />
            <AlertDescription>
              <p className="m-0">Não foi possível carregar seu QR agora. Verifique a conexão e tente de novo.</p>
              <Button variant="outline" className={cn(BTN_GHOST, 'mt-2')} onClick={() => void generate()} disabled={busy}>Tentar de novo</Button>
            </AlertDescription>
          </Alert>
        )}

        <div className="border-t border-border pt-3">
          <Button variant="outline" className={cn(BTN_GHOST, 'w-full')} onClick={() => { onOpenChange(false); onNewInvite(); }}>
            <MessageCircle aria-hidden="true" />
            Convite nominal (nome + WhatsApp)
          </Button>
          <button
            type="button"
            onClick={() => { onOpenChange(false); onManageInvites(); }}
            className="mt-1 flex min-h-11 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border-0 bg-transparent px-2 text-sm font-medium text-primary hover:bg-muted"
          >
            <Users aria-hidden="true" />
            {pendingInvites > 0 ? `${pendingInvites} ${pendingInvites === 1 ? 'convite aguardando' : 'convites aguardando'} · gerenciar` : 'Gerenciar convites'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
