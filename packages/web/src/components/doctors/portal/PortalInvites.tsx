import { useEffect, useState } from 'react';
import { Avatar } from '@mui/material';
import QRCode from 'qrcode';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import PersonAddAlt1Icon from '@mui/icons-material/PersonAddAlt1';
import InboxOutlinedIcon from '@mui/icons-material/InboxOutlined';
import CheckCircleOutlinedIcon from '@mui/icons-material/CheckCircleOutlined';
import ScheduleOutlinedIcon from '@mui/icons-material/ScheduleOutlined';
import QrCode2OutlinedIcon from '@mui/icons-material/QrCode2Outlined';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import { API_URL } from '../../../config';
import { useReuiThemeSync } from '@/components/reui/useReuiThemeSync';
import {
  Frame,
  FrameHeader,
  FrameTitle,
  FrameDescription,
  FramePanel,
} from '@/components/reui/frame';
import { Badge as ReuiBadge } from '@/components/reui/badge';
import { Alert, AlertTitle, AlertDescription } from '@/components/reui/alert';
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
} from '@/components/ui/empty';
import { IconTile } from '@/components/reui/patterns';
import { CopyableInput } from '@/components/reui/form-controls';

export interface InviteItem {
  id: string;
  patientName?: string;
  phone?: string;
  email?: string;
  status: string;
  token: string;
  createdAt?: string;
  acceptedAt?: string;
}

type SnackbarFn = (msg: string, sev: 'success' | 'error') => void;

/**
 * QR PERMANENTE DO MÉDICO (frente LINK, 03/12/26) — recepciona o paciente sem digitar nada: o QR
 * aponta para <origem do app>/#/convite-medico/<código>; o paciente escaneia, entra no app e ESCOLHE
 * o que compartilhar (o código sozinho não libera nada). Só médico com identidade verificada gera.
 * "Gerar novo código" troca o código — o QR impresso antigo deixa de valer na hora (aviso antes).
 */
const DoctorQrCard = ({ onSnackbar }: { onSnackbar: SnackbarFn }) => {
  const [code, setCode] = useState<{ code: string; url: string } | null>(null);
  const [state, setState] = useState<'loading' | 'none' | 'ready' | 'forbidden'>('loading');
  const [qrImg, setQrImg] = useState<string | null>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const headers = { Authorization: `Bearer ${localStorage.getItem('doctorToken') ?? ''}` };

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_URL}/consult-links/doctor-invite-code`, { headers })
      .then(async (r) => {
        if (cancelled) return;
        if (r.ok) { setCode(await r.json()); setState('ready'); }
        else setState(r.status === 403 ? 'forbidden' : 'none');
      })
      .catch(() => { if (!cancelled) setState('none'); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!code) { setQrImg(null); return; }
    QRCode.toDataURL(code.url, { width: 320, margin: 1, errorCorrectionLevel: 'M' }).then(setQrImg).catch(() => setQrImg(null));
  }, [code]);

  const generate = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await fetch(`${API_URL}/consult-links/doctor-invite-code`, { method: 'POST', headers });
      if (r.ok) {
        setCode(await r.json());
        setState('ready');
        setConfirmNew(false);
        onSnackbar('Novo QR gerado. O anterior parou de valer.', 'success');
      } else if (r.status === 403) {
        setState('forbidden');
      } else {
        onSnackbar('Não foi possível gerar o QR. Tente de novo.', 'error');
      }
    } catch {
      onSnackbar('Sem conexão. Tente de novo.', 'error');
    } finally { setBusy(false); }
  };

  const download = () => {
    if (!qrImg || !code) return;
    const a = document.createElement('a');
    a.href = qrImg;
    a.download = `qr-consultorio-${code.code}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const btn = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-4 py-2 text-xs font-extrabold transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-50';
  const btnPrimary = `${btn} bg-primary text-primary-foreground shadow-sm hover:opacity-95`;
  const btnGhost = `${btn} border border-border bg-card text-foreground hover:border-primary/40`;

  return (
    <Frame id="qr-consultorio">
      <FrameHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <IconTile tone="primary" size="md">
            <QrCode2OutlinedIcon sx={{ fontSize: 20 }} />
          </IconTile>
          <div>
            <FrameTitle>Seu QR de consultório</FrameTitle>
            <FrameDescription>O paciente escaneia, entra no app e escolhe o que compartilhar.</FrameDescription>
          </div>
        </div>
        <ReuiBadge variant="primary-light" size="sm">Permanente</ReuiBadge>
      </FrameHeader>
      <FramePanel className="space-y-3 p-4">
        {state === 'loading' && <div className="text-xs text-muted-foreground">Carregando seu QR…</div>}

        {state === 'forbidden' && (
          <Alert variant="warning" role="status">
            <VerifiedUserOutlinedIcon sx={{ fontSize: 18 }} />
            <AlertTitle>Confirme sua identidade para liberar o QR</AlertTitle>
            <AlertDescription><p className="m-0">O QR de consultório só existe para médico com identidade verificada — é o que garante ao paciente que o convite é seu.</p></AlertDescription>
          </Alert>
        )}

        {state === 'none' && (
          <div className="flex flex-col items-start gap-2">
            <p className="m-0 text-sm text-muted-foreground">
              Imprima para a recepção, use na assinatura do WhatsApp ou no rodapé da receita. Cada paciente que escanear entra no app já vinculado a você — só depois do consentimento dele.
            </p>
            <button type="button" className={btnPrimary} onClick={generate} disabled={busy}>
              <QrCode2OutlinedIcon sx={{ fontSize: 16 }} />
              {busy ? 'Gerando…' : 'Gerar QR de consultório'}
            </button>
          </div>
        )}

        {state === 'ready' && code && (
          <>
            <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
              <div className="shrink-0 rounded-2xl border border-border bg-white p-2">
                {qrImg ? (
                  <img src={qrImg} alt={`QR de consultório — código ${code.code}`} width={196} height={196} className="block size-[196px]" />
                ) : (
                  <div className="size-[196px] animate-pulse rounded-xl bg-muted" aria-hidden />
                )}
              </div>
              <div className="w-full min-w-0 flex-1 space-y-2">
                <p className="m-0 text-xs text-muted-foreground break-words">
                  Aponta para <span className="font-mono text-foreground">{code.url}</span>
                </p>
                <CopyableInput value={code.url} onCopied={() => onSnackbar('Link do QR copiado!', 'success')} />
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={btnGhost} onClick={download} disabled={!qrImg}>
                    <DownloadOutlinedIcon sx={{ fontSize: 16 }} />
                    Baixar QR
                  </button>
                  <button type="button" className={btnGhost} onClick={() => setConfirmNew(true)}>
                    <RefreshRoundedIcon sx={{ fontSize: 16 }} />
                    Gerar novo código
                  </button>
                </div>
              </div>
            </div>
            {confirmNew && (
              <Alert variant="warning" role="alertdialog" aria-label="Gerar novo código">
                <AlertTitle>O código anterior deixa de valer imediatamente</AlertTitle>
                <AlertDescription>
                  <p className="m-0">Quem ainda tiver o QR impresso antigo não conseguirá entrar — imprima e troque os cartazes da recepção.</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" className={btnPrimary} onClick={generate} disabled={busy}>Gerar novo</button>
                    <button type="button" className={btnGhost} onClick={() => setConfirmNew(false)} disabled={busy}>Cancelar</button>
                  </div>
                </AlertDescription>
              </Alert>
            )}
          </>
        )}
      </FramePanel>
    </Frame>
  );
};

/** View CONVITES do portal — ReUI Frame + CopyableInput (c-input-group-11). */
export const PortalInvites = ({
  invites,
  doctorName,
  onNewInvite,
  onCancel,
  linkFor,
  onSnackbar,
  onPrefill,
}: {
  invites: InviteItem[];
  doctorName?: string;
  onNewInvite: (prefill?: Partial<InviteItem>) => void;
  onCancel: (id: string) => void;
  linkFor: (token: string) => string;
  onSnackbar: (msg: string, sev: 'success' | 'error') => void;
  onPrefill: (p: { name?: string; phone?: string; email?: string }) => void;
}) => {
  const themeClass = useReuiThemeSync();
  const pending = invites.filter((i) => i.status === 'pending');
  const accepted = invites.filter((i) => i.status === 'accepted');
  const expired = invites.filter((i) => i.status === 'expired');
  const relDate = (d?: string) =>
    d ? new Date(d).toLocaleDateString('pt-BR') : '';

  return (
    <div className={`reui-scope ${themeClass} space-y-4`}>
      {/* QR PERMANENTE do consultório (frente LINK): entra primeiro — é o convite sem digitar. */}
      <DoctorQrCard onSnackbar={onSnackbar} />

      {/* Header + KPI Rail */}
      <Frame>
        <FrameHeader className="flex flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <IconTile tone="primary" size="md">
              <PersonAddAlt1Icon sx={{ fontSize: 20 }} />
            </IconTile>
            <div>
              <FrameTitle>Convites de Pacientes</FrameTitle>
              <FrameDescription>
                Convide pacientes para o Dr. Exame — ao instalarem, o vínculo com seu consultório já fica ativo
              </FrameDescription>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNewInvite()}
            className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-extrabold text-primary-foreground shadow-sm transition hover:opacity-95 cursor-pointer"
          >
            <PersonAddAlt1Icon sx={{ fontSize: 16 }} />
            Convidar
          </button>
        </FrameHeader>

        <FramePanel className="grid grid-cols-3 divide-x divide-border p-0">
          <div className="p-3.5 text-center sm:p-4">
            <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Pendentes
            </div>
            <div className="mt-0.5 font-heading text-xl font-extrabold text-amber-600 dark:text-amber-400 tabular-nums sm:text-2xl">
              {pending.length}
            </div>
          </div>
          <div className="p-3.5 text-center sm:p-4">
            <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Aceitos
            </div>
            <div className="mt-0.5 font-heading text-xl font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums sm:text-2xl">
              {accepted.length}
            </div>
          </div>
          <div className="p-3.5 text-center sm:p-4">
            <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Expirados
            </div>
            <div className="mt-0.5 font-heading text-xl font-extrabold text-muted-foreground tabular-nums sm:text-2xl">
              {expired.length}
            </div>
          </div>
        </FramePanel>
      </Frame>

      {/* Pendentes */}
      {pending.length > 0 && (
        <Frame spacing="sm">
          <FrameHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <FrameTitle className="flex items-center gap-2">
                <InboxOutlinedIcon sx={{ fontSize: 17 }} className="text-primary" />
                Aguardando aceite
              </FrameTitle>
              <FrameDescription>
                Envie o link pelo WhatsApp ou copie para compartilhar com o paciente
              </FrameDescription>
            </div>
            <ReuiBadge variant="warning-light" size="sm">
              {pending.length} pendente{pending.length > 1 ? 's' : ''}
            </ReuiBadge>
          </FrameHeader>

          {pending.map((it) => {
            const url = linkFor(it.token);
            const waBase = it.phone
              ? `https://wa.me/${it.phone.startsWith('55') ? '' : '55'}${it.phone}`
              : '';
            const waMsg = waBase
              ? `${waBase}?text=${encodeURIComponent(
                  `Olá! Aqui é ${
                    doctorName || 'seu médico'
                  }. Cadastre-se no app Dr. Exame para eu acompanhar seus exames: ${url}`
                )}`
              : '';

            return (
              <FramePanel key={it.id} className="space-y-3 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar
                      sx={{
                        bgcolor: 'rgba(234,88,12,.14)',
                        color: '#c2410c',
                        fontWeight: 800,
                        width: 40,
                        height: 40,
                      }}
                    >
                      {it.patientName?.charAt(0) || 'P'}
                    </Avatar>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-extrabold text-foreground">
                        {it.patientName}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {[
                          it.phone,
                          it.email,
                          it.createdAt ? `enviado em ${relDate(it.createdAt)}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                  </div>
                  <ReuiBadge variant="warning-light" size="xs">
                    Pendente
                  </ReuiBadge>
                </div>

                {/* Copyable Invite Link (ReUI c-input-group-11) */}
                <CopyableInput
                  value={url}
                  onCopied={() => onSnackbar('Link copiado!', 'success')}
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={!waMsg}
                    onClick={() => waMsg && window.open(waMsg, '_blank')}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#25D366] px-3.5 py-1.5 text-xs font-extrabold text-white shadow-xs transition hover:bg-[#047857] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                  >
                    <WhatsAppIcon sx={{ fontSize: 15 }} />
                    Enviar via WhatsApp
                  </button>

                  <button
                    type="button"
                    onClick={() => onCancel(it.id)}
                    className="rounded-full px-3 py-1 text-xs font-bold text-destructive transition hover:bg-destructive/10 cursor-pointer"
                  >
                    Cancelar convite
                  </button>
                </div>
              </FramePanel>
            );
          })}
        </Frame>
      )}

      {/* Aceitos */}
      {accepted.length > 0 && (
        <Frame spacing="sm">
          <FrameHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <FrameTitle className="flex items-center gap-2">
                <CheckCircleOutlinedIcon
                  sx={{ fontSize: 17 }}
                  className="text-emerald-600 dark:text-emerald-400"
                />
                Convites aceitos
              </FrameTitle>
              <FrameDescription>
                Pacientes conectados e ativos na sua carteira
              </FrameDescription>
            </div>
            <ReuiBadge variant="success-light" size="sm">
              {accepted.length} ativo{accepted.length > 1 ? 's' : ''}
            </ReuiBadge>
          </FrameHeader>

          <FramePanel className="divide-y divide-border p-0 overflow-hidden">
            {accepted.map((it) => (
              <div
                key={it.id}
                className="flex items-center justify-between gap-3 px-4 py-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar
                    sx={{
                      bgcolor: 'rgba(22,163,74,.14)',
                      color: '#047857',
                      fontWeight: 800,
                      width: 38,
                      height: 38,
                    }}
                  >
                    {it.patientName?.charAt(0) || 'P'}
                  </Avatar>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-foreground">
                      {it.patientName}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      Conta criada em {relDate(it.acceptedAt)} · já disponível em Pacientes
                    </div>
                  </div>
                </div>
                <ReuiBadge variant="success-light" size="xs">
                  Ativo
                </ReuiBadge>
              </div>
            ))}
          </FramePanel>
        </Frame>
      )}

      {/* Expirados */}
      {expired.length > 0 && (
        <Frame spacing="sm">
          <FrameHeader>
            <FrameTitle className="flex items-center gap-2 text-muted-foreground">
              <ScheduleOutlinedIcon sx={{ fontSize: 17 }} />
              Expirados ou cancelados ({expired.length})
            </FrameTitle>
          </FrameHeader>
          <FramePanel className="divide-y divide-border p-0 overflow-hidden">
            {expired.map((it) => (
              <div
                key={it.id}
                className="flex items-center justify-between gap-3 px-4 py-3 opacity-80"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar
                    sx={{
                      width: 36,
                      height: 36,
                      fontWeight: 800,
                    }}
                  >
                    {it.patientName?.charAt(0) || 'P'}
                  </Avatar>
                  <span className="truncate text-sm font-bold text-foreground">
                    {it.patientName}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onPrefill({
                      name: it.patientName,
                      phone: it.phone || '',
                      email: it.email || '',
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-full border border-primary/35 bg-primary/10 px-3 py-1 text-xs font-bold text-primary transition hover:bg-primary/20 cursor-pointer"
                >
                  <PersonAddAlt1Icon sx={{ fontSize: 14 }} />
                  Reenviar
                </button>
              </div>
            ))}
          </FramePanel>
        </Frame>
      )}

      {/* Empty state */}
      {invites.length === 0 && (
        <Frame>
          <FramePanel className="p-6">
            <Empty className="border-0 p-4 md:p-6">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <PersonAddAlt1Icon sx={{ fontSize: 22 }} />
                </EmptyMedia>
                <EmptyTitle>Nenhum convite enviado ainda</EmptyTitle>
                <EmptyDescription>
                  Toque em “Convidar” para gerar um link exclusivo para seu paciente — quando ele instalar o app, vocês já ficam conectados automaticamente.
                </EmptyDescription>
              </EmptyHeader>
              <button
                type="button"
                onClick={() => onNewInvite()}
                className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-extrabold text-primary-foreground shadow-sm transition hover:opacity-95 cursor-pointer"
              >
                <PersonAddAlt1Icon sx={{ fontSize: 16 }} />
                Convidar primeiro paciente
              </button>
            </Empty>
          </FramePanel>
        </Frame>
      )}
    </div>
  );
};
