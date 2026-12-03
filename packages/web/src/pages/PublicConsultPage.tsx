// Ficha de Consulta PÚBLICA (frente LINK, 03/12/26) — /consulta/:token, FORA do shell logado (mesmo
// padrão de /emergencia/:token). O médico abre no navegador do consultório, digita o PIN de 6 dígitos
// que o paciente passou e vê a ficha somente leitura. Sem conta, sem cadastro, sem cache.
//
// Segurança: dado de saúde → nada em localStorage; o accessToken (30 min, amarrado ao link) fica em
// sessionStorage só para um recarregar não pedir o PIN de novo; página noindex; tema claro/escuro
// segue o do navegador/app (useReuiThemeSync).
import { useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { Skeleton, Typography } from '@mui/material';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import LinkOffOutlinedIcon from '@mui/icons-material/LinkOffOutlined';
import { copyText } from '../utils/clipboard';
import {
  ConsultError, fetchConsultFicha, fetchConsultMeta, forgetAccess, isCompletePin, normalizePinInput, recallAccess, rememberAccess,
  unlockConsult, consultPdfUrl, type ConsultFichaPayload, type ConsultMeta,
} from '../utils/consultLink';
import { PublicConsultFicha } from '../components/consult/PublicConsultFicha';
import { Frame, FramePanel } from '../components/reui/frame';
import { IconTile } from '../components/reui/patterns';
import { Alert, AlertTitle, AlertDescription } from '../components/reui/alert';
import { useReuiThemeSync } from '../components/reui/use-reui-theme';

type Phase = 'loading' | 'pin' | 'ficha' | 'gone' | 'error';
interface PinError { text: string; attemptsLeft?: number; minutes?: number }

const GONE_MESSAGE = 'Este link expirou ou foi revogado pelo paciente. Peça ao paciente para gerar um novo.';

/** Traduz o erro da API em frase amigável + tentativas restantes (o consultório não vê stacktrace). */
export const describeUnlockError = (e: unknown): PinError => {
  if (e instanceof ConsultError) {
    const left = Number(e.body.attemptsLeft);
    if (e.status === 429) return { text: e.message, minutes: Math.max(1, Math.ceil(Number(e.body.retryAfterSec ?? 0) / 60)) };
    if (e.status === 401 && e.code === 'PIN_WRONG') return { text: 'PIN incorreto.', attemptsLeft: Number.isFinite(left) ? left : undefined };
    if (e.status === 401) return { text: 'Digite o PIN de 6 dígitos que o paciente te passou.' };
    return { text: e.message || 'Não foi possível abrir a ficha.' };
  }
  return { text: 'Não foi possível abrir agora. Verifique a conexão e tente de novo.' };
};

export const PublicConsultPage = () => {
  const isDark = useReuiThemeSync();
  const { token = '' } = useParams<{ token: string }>();
  const [phase, setPhase] = useState<Phase>('loading');
  const [meta, setMeta] = useState<ConsultMeta | null>(null);
  const [goneCode, setGoneCode] = useState<'expired' | 'invalid'>('expired');
  const [access, setAccess] = useState<string | null>(null);
  const [payload, setPayload] = useState<ConsultFichaPayload | null>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<PinError | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Dado de saúde: nunca indexado; título genérico (sem nome).
  useEffect(() => {
    document.title = 'Ficha de consulta · Dr. Exame';
    let tag = document.querySelector('meta[name="robots"]');
    if (!tag) { tag = document.createElement('meta'); tag.setAttribute('name', 'robots'); document.head.appendChild(tag); }
    tag.setAttribute('content', 'noindex, nofollow, noarchive');
    return () => { tag?.remove(); };
  }, []);

  useEffect(() => {
    if (!token) { setPhase('gone'); setGoneCode('invalid'); return; }
    let cancelled = false;
    const goGone = (e: unknown) => {
      if (e instanceof ConsultError && e.status === 404) { setGoneCode('invalid'); } else { setGoneCode('expired'); }
      setPhase('gone');
    };
    (async () => {
      // 1) access lembrado (recarregar a página em até 30 min não pede o PIN de novo)
      const remembered = recallAccess(token);
      if (remembered) {
        try {
          const r = await fetchConsultFicha(token, remembered);
          if (cancelled) return;
          setAccess(remembered); setPayload(r.payload); setPhase('ficha');
          return;
        } catch (e) {
          forgetAccess(token);
          if (cancelled) return;
          if (e instanceof ConsultError && (e.status === 404 || e.status === 410)) { goGone(e); return; }
          // access vencido/inválido → cai para a tela do PIN
        }
      }
      // 2) metadados do link (404 = não existe, 410 = expirado/revogado)
      try {
        const m = await fetchConsultMeta(token);
        if (cancelled) return;
        setMeta(m);
        if (m.locked) setErr({ text: 'Muitas tentativas com PIN errado.', minutes: Math.max(1, Math.ceil(m.retryAfterSec / 60)) });
        setPhase('pin');
      } catch (e) {
        if (cancelled) return;
        if (e instanceof ConsultError && (e.status === 404 || e.status === 410)) { goGone(e); return; }
        setPhase('error');
      }
    })();
    return () => { cancelled = true; };
  }, [token, attempt]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isCompletePin(pin) || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await unlockConsult(token, pin);
      rememberAccess(token, r.accessToken);
      setAccess(r.accessToken);
      setPayload(r.payload);
      setPin('');
      setPhase('ficha');
    } catch (e2) {
      if (e2 instanceof ConsultError && (e2.status === 404 || e2.status === 410)) { goGoneFromUnlock(e2); return; }
      setErr(describeUnlockError(e2));
      setPin('');
    } finally {
      setBusy(false);
    }
  };
  const goGoneFromUnlock = (e: unknown) => {
    if (e instanceof ConsultError && e.status === 404) setGoneCode('invalid'); else setGoneCode('expired');
    setPhase('gone');
  };

  const openExam = (examId: string) => {
    if (!access) return;
    window.open(consultPdfUrl(token, examId, access), '_blank', 'noopener,noreferrer');
  };

  return (
    <div className={`dx-island ${isDark ? 'dark' : ''} min-h-dvh bg-background`} style={{ padding: '16px', paddingBottom: 'calc(24px + env(safe-area-inset-bottom, 0px))', maxWidth: 640, margin: '0 auto' }}>
      {phase === 'loading' && (
        <div className="space-y-3" aria-busy="true" aria-label="Abrindo a ficha">
          <Skeleton height={72} />
          <Skeleton height={120} />
          <Skeleton height={96} />
        </div>
      )}

      {phase === 'error' && (
        <Frame>
          <FramePanel className="p-5 text-center">
            <Typography variant="body1" sx={{ fontWeight: 600, mb: 0.5 }}>Não foi possível abrir a ficha</Typography>
            <Typography variant="body2" sx={{ color: 'text.secondary', mb: 2 }}>Verifique a conexão do consultório e tente de novo.</Typography>
            <button type="button" className="min-h-11 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-primary-foreground" onClick={() => { setErr(null); setPhase('loading'); setAttempt((a) => a + 1); }}>
              Tentar de novo
            </button>
          </FramePanel>
        </Frame>
      )}

      {phase === 'gone' && (
        <Frame>
          <FramePanel className="p-5 text-center">
            <IconTile tone="warning" size="lg" className="mx-auto mb-2">
              <LinkOffOutlinedIcon sx={{ fontSize: 24 }} />
            </IconTile>
            <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>{goneCode === 'invalid' ? 'Link inválido' : 'Link expirado ou revogado'}</Typography>
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>
              {goneCode === 'invalid' ? 'Este link não corresponde a nenhuma ficha. Confira se foi copiado inteiro.' : GONE_MESSAGE}
            </Typography>
          </FramePanel>
        </Frame>
      )}

      {phase === 'pin' && (
        <div className="space-y-3">
          <div className="flex items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3.5">
            <IconTile tone="primary" size="lg">
              <LockOutlinedIcon sx={{ fontSize: 24 }} />
            </IconTile>
            <div className="min-w-0">
              <Typography variant="h6" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
                Ficha de consulta{meta?.patientFirstName ? ` · ${meta.patientFirstName}` : ''}
              </Typography>
              <Typography variant="caption" sx={{ color: 'text.secondary' }}>Somente leitura · Dr. Exame</Typography>
            </div>
          </div>

          <Alert variant="warning" role="note">
            <AlertTitle>Dado de saúde: não encaminhe este link</AlertTitle>
            <AlertDescription><p className="m-0">Abra só no computador do consultório. O link expira sozinho e o paciente pode revogá-lo a qualquer momento.</p></AlertDescription>
          </Alert>

          <Frame spacing="sm">
            <FramePanel className="p-4">
              <form onSubmit={submit} className="flex flex-col gap-3" aria-label="Digite o PIN">
                <label htmlFor="consult-pin" className="text-sm font-semibold text-foreground">
                  Digite o PIN de 6 dígitos que o paciente te passou
                </label>
                <input
                  id="consult-pin"
                  name="pin"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="one-time-code"
                  autoFocus
                  maxLength={6}
                  value={pin}
                  onChange={(e) => { setPin(normalizePinInput(e.target.value)); if (err) setErr(null); }}
                  placeholder="••• •••"
                  aria-invalid={!!err}
                  aria-describedby={err ? 'consult-pin-error' : undefined}
                  disabled={busy || !!err?.minutes}
                  className="h-14 w-full rounded-xl border border-input bg-background px-4 text-center text-2xl font-bold tracking-[0.4em] text-foreground tabular-nums outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
                />
                {err && (
                  <p id="consult-pin-error" role="alert" className="m-0 text-sm font-semibold text-destructive-foreground">
                    {err.text}
                    {err.attemptsLeft != null && err.attemptsLeft > 0 ? ` Restam ${err.attemptsLeft} tentativa${err.attemptsLeft > 1 ? 's' : ''}.` : ''}
                    {err.minutes ? ` Aguarde ${err.minutes} min e tente de novo.` : ''}
                  </p>
                )}
                <button type="submit" disabled={busy || !isCompletePin(pin) || !!err?.minutes} className="min-h-12 rounded-xl bg-primary px-4 py-2.5 text-base font-bold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50">
                  {busy ? 'Abrindo…' : 'Abrir ficha'}
                </button>
              </form>
            </FramePanel>
          </Frame>
        </div>
      )}

      {phase === 'ficha' && payload && (
        <PublicConsultFicha payload={payload} onOpenExam={openExam} onCopySummary={(text) => copyText(text)} />
      )}
    </div>
  );
};

export default PublicConsultPage;
