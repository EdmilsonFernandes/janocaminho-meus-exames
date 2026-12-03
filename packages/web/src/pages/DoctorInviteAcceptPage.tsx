// CONSENTIMENTO DO PACIENTE pelo QR permanente do médico (frente LINK, 03/12/26) —
// /convite-medico/:code, DENTRO do shell logado (quem não está logado cai no login e volta para cá
// via dxAfterLogin). O paciente escaneia o QR do consultório, vê quem convida e ESCOLHE o que
// compartilhar: o código sozinho não libera nada.
import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Button, Skeleton } from '@mui/material';
import MedicalServicesOutlinedIcon from '@mui/icons-material/MedicalServicesOutlined';
import QrCode2OutlinedIcon from '@mui/icons-material/QrCode2Outlined';
import CheckCircleOutlineRoundedIcon from '@mui/icons-material/CheckCircleOutlineRounded';
import { useNotify, useTranslate } from 'react-admin';
import { API_URL, apiHeaders } from '../config';
import { useSelectedPatient } from '../patient-context';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { Frame, FrameHeader, FrameTitle, FrameDescription, FramePanel } from '@/components/reui/frame';
import { IconTile } from '@/components/reui/patterns';
import { Alert, AlertTitle, AlertDescription } from '@/components/reui/alert';
import { CardCheckbox } from '@/components/reui/form-controls';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import {
  ConsultError, INVITE_SCOPE_OPTIONS, checkedScopes, crmLabel, fetchDoctorInvite, type DoctorInvitePublic, type InviteScope,
} from '../utils/consultLink';

type Phase = 'loading' | 'ready' | 'notfound' | 'error' | 'done';

/** "Dr(a). Fulano" — tratamento pelo final do nome quando dá; senão o nome como veio. */
export const doctorDisplayName = (name: string): string => {
  const n = name.trim();
  if (/^dr\.?\s/i.test(n) || /^dra\.?\s/i.test(n) || /^doutor/i.test(n)) return n;
  return n;
};

/**
 * Variante ANÔNIMA da rota (montada no CustomRoutes noLayout só quando não há token, como o /faq):
 * guarda o destino em dxAfterLogin e manda pro login — o LoginPage devolve para cá depois do login.
 * Sem isto, o guard do AppLayout mandava para /entrar e a pessoa caía no dashboard.
 */
export const DoctorInviteGatePage = () => {
  const { code = '' } = useParams<{ code: string }>();
  useEffect(() => {
    try { localStorage.setItem('dxAfterLogin', `/convite-medico/${code}`); } catch { /* storage bloqueado: segue sem retorno */ }
  }, [code]);
  return <Navigate to="/entrar" replace />;
};

export const DoctorInviteAcceptPage = () => {
  useReuiThemeSync();
  const translate = useTranslate();
  const notify = useNotify();
  const navigate = useNavigate();
  const { code = '' } = useParams<{ code: string }>();
  const [pid] = useSelectedPatient();
  const [phase, setPhase] = useState<Phase>('loading');
  const [doc, setDoc] = useState<DoctorInvitePublic | null>(null);
  const [scopes, setScopes] = useState<Record<InviteScope, boolean>>({ exams: true, evolution: false, alerts: false, summary: false });
  const [busy, setBusy] = useState(false);
  const [doneName, setDoneName] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchDoctorInvite(code)
      .then((d) => { if (!cancelled) { setDoc(d); setPhase('ready'); } })
      .catch((e) => { if (!cancelled) setPhase(e instanceof ConsultError && e.status === 404 ? 'notfound' : 'error'); });
    return () => { cancelled = true; };
  }, [code]);

  // "Pronto!" → /medicos depois de uma pausa curta (a pessoa lê a confirmação antes de trocar de tela).
  useEffect(() => {
    if (phase !== 'done') return;
    const t = setTimeout(() => navigate('/medicos'), 2200);
    return () => clearTimeout(t);
  }, [phase, navigate]);

  const accept = async () => {
    if (busy) return;
    const chosen = checkedScopes(scopes);
    if (!chosen.length) { notify('Escolha pelo menos uma opção de compartilhamento.', { type: 'warning' }); return; }
    setBusy(true);
    try {
      const r = await fetch(`${API_URL}/consult-links/doctor-invite/${encodeURIComponent(code)}/accept`, {
        method: 'POST', headers: apiHeaders(true), body: JSON.stringify({ patientId: pid, scopes: chosen }),
      });
      const body = (await r.json().catch(() => ({}))) as { doctor?: { name?: string }; error?: string };
      if (!r.ok) { notify(body.error || 'Não foi possível criar o vínculo. Tente de novo.', { type: 'error' }); return; }
      setDoneName(body.doctor?.name ?? doc?.name ?? 'Seu médico');
      setPhase('done');
    } catch {
      notify('Sem conexão. Tente de novo.', { type: 'error' });
    } finally { setBusy(false); }
  };

  return (
    <PageContainer width="narrow" sx={{ pb: { xs: 10, sm: 5 } }}>
      <PageHeader
        icon={<QrCode2OutlinedIcon />}
        title={translate('page.doctor_invite', { _: 'Convite do médico' })}
        subtitle={translate('page.doctor_invite_sub', { _: 'Você escaneou o QR do consultório. Confira quem convida e escolha o que compartilhar — o código sozinho não libera nada.' })}
      />

      <div className="dx-island space-y-4">
        {phase === 'loading' && (
          <div className="space-y-2" aria-busy="true">
            <Skeleton variant="rectangular" height={120} sx={{ borderRadius: 3 }} />
            <Skeleton variant="rectangular" height={220} sx={{ borderRadius: 3 }} />
          </div>
        )}

        {phase === 'notfound' && (
          <Alert variant="destructive" role="alert">
            <AlertTitle>Convite não encontrado</AlertTitle>
            <AlertDescription><p className="m-0">Este QR não corresponde a um médico verificado no Dr. Exame. Peça um QR novo ao consultório.</p></AlertDescription>
          </Alert>
        )}

        {phase === 'error' && (
          <Alert variant="destructive" role="alert">
            <AlertTitle>Não foi possível carregar o convite</AlertTitle>
            <AlertDescription><p className="m-0">Verifique a conexão e tente de novo.</p></AlertDescription>
          </Alert>
        )}

        {phase === 'ready' && doc && (
          <>
            <Frame spacing="sm">
              <FramePanel className="p-4">
                <div className="flex items-start gap-3">
                  <IconTile tone="primary" size="lg" className="shrink-0"><MedicalServicesOutlinedIcon sx={{ fontSize: 24 }} /></IconTile>
                  <div className="min-w-0">
                    <h2 className="m-0 text-lg font-extrabold tracking-tight text-foreground break-words">{doctorDisplayName(doc.name)}</h2>
                    <div className="text-sm text-muted-foreground">{[crmLabel(doc), doc.specialty].filter(Boolean).join(' · ')}</div>
                    {(doc.clinicName || doc.city) && <div className="text-xs text-muted-foreground">{[doc.clinicName, doc.city].filter(Boolean).join(' · ')}</div>}
                  </div>
                </div>
                <p className="mb-0 mt-3 text-sm text-foreground">
                  te convidou para acompanhar seus exames. Ele só vê o que você marcar abaixo — e você pode revogar a qualquer hora em Meus médicos.
                </p>
              </FramePanel>
            </Frame>

            <Frame spacing="sm">
              <FrameHeader>
                <FrameTitle className="text-base font-bold">O que ele vai poder ver</FrameTitle>
                <FrameDescription className="text-xs">"Exames" já vem marcado; os demais são opcionais.</FrameDescription>
              </FrameHeader>
              <FramePanel className="space-y-2 p-4">
                {INVITE_SCOPE_OPTIONS.map((o) => (
                  <CardCheckbox key={o.key} checked={scopes[o.key]} onCheckedChange={(v) => setScopes((s) => ({ ...s, [o.key]: v }))} title={o.title} description={o.description} />
                ))}
              </FramePanel>
            </Frame>

            <Button variant="contained" onClick={accept} disabled={busy || !pid} sx={{ minHeight: 48, borderRadius: '12px', fontWeight: 800, textTransform: 'none' }}>
              {busy ? 'Criando vínculo…' : 'Criar vínculo'}
            </Button>
          </>
        )}

        {phase === 'done' && (
          <Alert variant="success" role="status">
            <CheckCircleOutlineRoundedIcon sx={{ fontSize: 20 }} />
            <AlertTitle>Pronto! {doneName} já vê o que você autorizou</AlertTitle>
            <AlertDescription>
              <p className="m-0">Abrindo Meus médicos… Você pode mudar o que ele vê ou revogar quando quiser.</p>
            </AlertDescription>
          </Alert>
        )}
      </div>
    </PageContainer>
  );
};

export default DoctorInviteAcceptPage;
