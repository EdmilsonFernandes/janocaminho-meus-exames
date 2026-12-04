import { useState, useEffect, useMemo, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLogin, useNotify, useTranslate } from 'react-admin';

/** Pós-login inteligente (05/11 — consulta Dr. Enrico): quem chega NUMA ROTA de
 *  mão dada (ex.: link de teleconsulta no iPhone do médico), loga e VOLTA pra ela.
 *  A rota de origem grava 'postLoginGo' ANTES de redirecionar pro login (ex.: 401
 *  da teleconsulta). Helper consome e limpa — nunca vaza pra outra sessão. */
export const postLoginGo = (): string | null => {
  try {
    const go = sessionStorage.getItem('postLoginGo');
    if (go) sessionStorage.removeItem('postLoginGo');
    return go;
  } catch { return null; }
};
import { GoogleLogin } from '@react-oauth/google';
import { Box, ButtonBase, Typography, Button, Link, CircularProgress, Stack, TextField, InputAdornment, IconButton, Checkbox, FormControlLabel, Accordion, AccordionSummary, AccordionDetails } from '@mui/material';
import { keyframes } from '@mui/material/styles';
import { DrExame } from '../components/DrExame';
import { MascotPulse } from '../components/MascotPulse';
import { API_URL, fetchPublicConfig } from '../config';
import { signupSource } from '../utils/signupSource';
import { Capacitor } from '@capacitor/core';
import { nativeGoogleLogin } from '../utils/nativeGoogleAuth';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { OtpInput } from '../components/OtpInput';
import { PasswordStrengthFields } from '@/components/reui/password-strength-field';
import { isStrongPassword, passwordsMatch } from '../utils/passwordStrength';
import { getCurrentUserId, recordHealthAccountBoundary } from '../services/healthConnect';
import { clearOfflineApiCache } from '../utils/fetch-cache';
import { MfaChallengeDialog } from '../components/mfa/MfaChallengeDialog';
import { BiometricService, getDeviceId } from '../components/BiometricService';
import { formatCpf, isValidCpf } from '../utils/cpf';
import { tealText } from '../theme';
import { suggestEmailFix, looksLikeCrm } from '../utils/loginHints';
import { trackPublicVisit } from '../utils/publicVisit';
import { isAndroidBrowser, openAppOrPlayStore } from '../utils/playStore';

/* ---------- ícones inline (sem dependência de @mui/icons-material) ---------- */
const I = {
  Person: (p?: any) => (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}><circle cx="12" cy="8" r="4" /><path d="M4 20c0-3.3 3.6-5 8-5s8 1.7 8 5" /></svg>),
  Mail: (p?: any) => (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>),
  Fingerprint: (p?: any) => (<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p}><path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4" /><path d="M14 13.12c0 2.38 0 6.38-1 8.88" /><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02" /><path d="M2 12a10 10 0 0 1 18-6" /><path d="M2 16h.01" /><path d="M21.8 16c.2-2 .131-5.354 0-6" /><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2" /><path d="M8.65 22c.21-.66.45-1.32.57-2" /><path d="M9 6.8a6 6 0 0 1 9 5.2v2" /></svg>),
  Lock: (p?: any) => (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>),
  Eye: (p?: any) => (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>),
  EyeOff: (p?: any) => (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}><path d="M3 3l18 18" /><path d="M10.6 5.1A10.9 10.9 0 0 1 12 5c6.5 0 10 7 10 7a18 18 0 0 1-3.2 4M6.6 6.6A18 18 0 0 0 2 12s3.5 7 10 7a10.8 10.8 0 0 0 5.4-1.5" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></svg>),
  ArrowRight: (p?: any) => (<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" {...p}><path d="M5 12h14M13 6l6 6-6 6" /></svg>),
  ChevronDown: (p?: any) => (<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" {...p}><path d="m6 9 6 6 6-6" /></svg>),
  Key: (p?: any) => (<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}><circle cx="8" cy="15" r="4" /><path d="M10.8 12.2 21 2m-4 4 3 3m-6 1 3 3" /></svg>),
  Shield: (p?: any) => (<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#178f89" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3Z" /><path d="m9 12 2 2 4-4" /></svg>),
  Doctor: (p?: any) => (<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}><path d="M5 3v5a4 4 0 0 0 8 0V3" /><path d="M9 12v2.5A5.5 5.5 0 0 0 20 14.5V13" /><circle cx="20" cy="11" r="2" /></svg>),
  User: (p?: any) => (<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}><circle cx="12" cy="8" r="4" /><path d="M4 20c0-3.3 3.6-5 8-5s8 1.7 8 5" /></svg>),
  GoogleG: (p?: any) => (<svg width="20" height="20" viewBox="0 0 48 48" {...p}><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.5 2.6 30.1 0 24 0 14.6 0 6.4 5.4 2.6 13.3l7.8 6.1C12.2 13.7 17.6 9.5 24 9.5z" /><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.5 3-2.2 5.5-4.7 7.2l7.3 5.7C43.9 38 46.5 31.8 46.5 24.5z" /><path fill="#FBBC05" d="M10.4 28.6c-.5-1.4-.7-2.9-.7-4.6s.3-3.2.7-4.6l-7.8-6.1C1.6 16.5 0 20 0 24s1.6 7.5 2.6 8.7l7.8-6.1z" /><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.3-5.7c-2 1.4-4.6 2.2-8.6 2.2-6.4 0-11.8-4.2-13.6-9.9l-7.8 6.1C6.4 42.6 14.6 48 24 48z" /></svg>),
};

// Micro-animações premium: mascote "respira" (vivo, não estático) + card entra suave.
const breathe = keyframes`0%,100%{transform:scale(1);box-shadow:0 0 0 0 rgba(32,178,170,0)}50%{transform:scale(1.035);box-shadow:0 0 0 7px rgba(32,178,170,.10)}`;
const cardIn = keyframes`from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}`;
/** Entrada da folha: sobe de baixo (bottom-sheet nativo). */
const sheetIn = keyframes`from{opacity:0;transform:translateY(34px)}to{opacity:1;transform:translateY(0)}`;
/** Cartão "não está conseguindo entrar?" e destaque do botão do Google (conta sem senha). */
const helpIn = keyframes`from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}`;
const googlePulse = keyframes`0%,100%{box-shadow:0 0 0 0 rgba(32,178,170,0)}50%{box-shadow:0 0 0 6px rgba(32,178,170,.18)}`;

/* Contraste WCAG: o teal assinatura #20b2aa fica em aura/mascote/acentos; superfícies que
 * CARREGAM TEXTO BRANCO usam o intervalo escuro da mesma família (#178f89 ≈ 5.3:1, #0f766e ≈ 6.6:1).
 * Links em #178f89 (5.3:1) substituem #178f89 (4.3:1, reprovava por pouco). */
const CTA_BG = 'linear-gradient(135deg, #178f89, #0f766e)';
const CTA_BG_HOVER = 'linear-gradient(135deg, #006a5f, #00564e)';
const LINK = '#178f89';
/** Fundo da faixa da marca (04/12/26): gradiente profundo NA FAMÍLIA TEAL da marca + dois orbes de
 *  luz difusa. Os orbes são radial-gradient (sem filter: blur) — custo zero em WebView antigo. */
const BRAND_BG = [
  'radial-gradient(circle at 16% 20%, rgba(94,234,212,.22), transparent 30%)',
  'radial-gradient(circle at 88% 36%, rgba(45,212,191,.18), transparent 26%)',
  'radial-gradient(circle at 50% 0%, rgba(32,178,170,.30), transparent 58%)',
  'linear-gradient(180deg, #0b4f4a 0%, #0f766e 46%, #178f89 100%)',
].join(', ');
const BRAND_BG_DARK = [
  'radial-gradient(circle at 16% 20%, rgba(94,234,212,.12), transparent 30%)',
  'radial-gradient(circle at 88% 36%, rgba(45,212,191,.10), transparent 26%)',
  'radial-gradient(circle at 50% 0%, rgba(32,178,170,.30), transparent 60%)',
  '#0f1818',
].join(', ');

/** Card centralizado sobre fundo teal com profundidade (radial + linear). Mascote respirando,
 *  card com fade-in, sombra/glow teal — feel premium clínico (sem poluir com marketing).
 *  100dvh + margin:auto (em vez de align-center): quando o card for mais alto que a viewport
 *  (teclado aberto em tela curta), a página rola sem cortar o topo. */
const Shell = ({ children, subtitle }: { children: ReactNode; subtitle?: string }) => {
  const translate = useTranslate();
  return (
  /* Padrão app nativo (estudo Soufix): FAIXA DA MARCA no topo (gradiente teal contínuo
   * nos dois modos — cor de marca não muda c/ tema) + FOLHA branca/escura com cantos
   * 32px subindo por cima (bottom-sheet). Substitui o card flutuante centrado. */
  <Box sx={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column',
    background: (t) => (t.palette.mode === 'dark' ? BRAND_BG_DARK : BRAND_BG) }}>
    {/* header da marca — mascote + título na faixa teal */}
    <Stack alignItems="center" spacing={0.5} sx={{ pt: { xs: 4.5, sm: 6 }, pb: 5, px: 2, textAlign: 'center', position: 'relative' }}>
      {/* Círculo do mascote com AURA PULSANTE (anéis que expandem — "vivo", padrão de
          app nativo; branco porque a faixa já é teal, marca sobre marca não lê). */}
      <MascotPulse size={92} ringColor="rgba(255,255,255,.5)">
        <Box sx={{
          width: 92, height: 92, borderRadius: '50%',
          background: 'radial-gradient(circle at 50% 30%, rgba(255,255,255,.34), rgba(255,255,255,.10) 72%)',
          border: '1px solid rgba(255,255,255,.38)',
          backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          animation: `${breathe} 3.6s ease-in-out infinite`,
          boxShadow: '0 10px 30px rgba(0,50,45,.35)',
        }}>
          <DrExame size={62} sx={{ borderRadius: '50%' }} />
        </Box>
      </MascotPulse>
      {/* Marca única (auditoria 29/10): o app inteiro, a landing e o portal se apresentam
          como "Dr. Exame" — o login dizia "Meus Exames" e quebrava a continuidade
          exatamente na porta de entrada. "Meus Exames" segue como nome legal nos Termos. */}
      <Typography sx={{ fontWeight: 800, color: '#fff', fontFamily: '"Poppins",sans-serif', letterSpacing: '-0.02em', lineHeight: 1.15, fontSize: { xs: 25, sm: 27 }, mt: 1.5, textShadow: '0 1px 8px rgba(0,60,55,.35)' }}>
        Dr. Exame
      </Typography>
      <Typography sx={{ fontFamily: '"Inter",sans-serif', fontSize: 14, fontWeight: 500, letterSpacing: '.01em', color: 'rgba(255,255,255,.9)', mt: 0.25 }}>
        {subtitle ?? translate('auth.subtitle')}
      </Typography>
    </Stack>

    {/* folha (sheet) — sobe sobre a faixa, cantos arredondados no topo */}
    <Box sx={{
      width: '100%', maxWidth: 430, mx: 'auto', flexGrow: 1,
      bgcolor: '#ffffff',
      borderTopLeftRadius: { xs: 28, sm: 32 }, borderTopRightRadius: { xs: 28, sm: 32 },
      borderTop: '1px solid rgba(255,255,255,.7)',
      boxShadow: '0 -14px 40px rgba(4,47,43,.28)',
      px: { xs: 2.5, sm: 4 }, pt: { xs: 2.5, sm: 3 }, pb: 'calc(24px + env(safe-area-inset-bottom, 0px))',
      animation: `${sheetIn} .5s cubic-bezier(.16,1,.3,1) both`,
    }}>
      {children}
      <Box sx={{ mt: 3, p: 1.5, borderRadius: '12px', bgcolor: '#f8fafc', border: '1px solid #e2e8f0' }}>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
          <Box sx={{ flexShrink: 0, display: 'flex', color: (t) => tealText(t.palette.mode) }}><I.Shield /></Box>
          <Typography sx={{ fontSize: 12, fontWeight: 700, color: '#0f172a', lineHeight: 1.45 }}>{translate('auth.lgpd')}</Typography>
        </Box>
        <Typography sx={{ fontSize: 12, color: '#64748b', lineHeight: 1.5, mt: 0.5 }}>
          <strong style={{ color: '#475569' }}>{translate('auth.disclaimer_strong')}</strong> {translate('auth.disclaimer')}
        </Typography>
      </Box>
    </Box>
  </Box>
  );
};

const fieldSx = {
  '& .MuiOutlinedInput-root': {
    borderRadius: '12px',
    bgcolor: '#ffffff',
    transition: 'border-color 0.18s ease, box-shadow 0.18s ease',
    '& fieldset': { borderColor: '#e2e8f0', borderWidth: '1px' },
    '&:hover fieldset': { borderColor: '#94a3b8' },
    '&.Mui-focused fieldset': { borderColor: '#0d9488', borderWidth: '1.5px' },
    '&.Mui-focused': {
      boxShadow: '0 0 0 3px rgba(13, 148, 136, 0.12)',
    },
    '& input': {
      color: '#0f172a',
      fontSize: 15,
      fontWeight: 500,
      '&:-webkit-autofill': {
        WebkitBoxShadow: '0 0 0 1000px #ffffff inset !important',
        WebkitTextFillColor: '#0f172a !important',
        caretColor: '#0f172a !important',
      },
    },
  },
  '& .MuiInputLabel-root': {
    color: '#64748b',
    fontSize: 14.5,
    '&.Mui-focused': { color: '#0d9488', fontWeight: 600 },
  },
} as const;

const primaryBtnSx = {
  borderRadius: '12px',
  py: 1.4,
  fontWeight: 700,
  textTransform: 'none',
  fontSize: 15.5,
  letterSpacing: '-0.01em',
  background: 'linear-gradient(135deg, #0d9488 0%, #0f766e 100%)',
  color: '#ffffff',
  boxShadow: '0 4px 14px rgba(13, 148, 136, 0.28)',
  transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
  '&:hover': {
    background: 'linear-gradient(135deg, #0f766e 0%, #115e59 100%)',
    boxShadow: '0 6px 20px rgba(13, 148, 136, 0.38)',
    transform: 'translateY(-1px)',
  },
  '&:active': { transform: 'translateY(0)' },
} as const;

const tokenBtnSx = {
  borderRadius: '12px',
  py: 1.25,
  fontWeight: 700,
  textTransform: 'none',
  fontSize: 14.5,
  color: '#0d9488',
  borderColor: '#0d9488',
  borderWidth: '1.5px',
  bgcolor: '#ffffff',
  transition: 'all 0.18s ease',
  '&:hover': {
    borderColor: '#0f766e',
    borderWidth: '1.5px',
    bgcolor: 'rgba(13, 148, 136, 0.05)',
  },
} as const;

export const LoginPage = ({ fixedRole }: { fixedRole?: 'paciente' | 'medico' }) => {
  const login = useLogin();
  const notify = useNotify();
  const translate = useTranslate();
  const navigate = useNavigate();
  // Deep-link pós-login: fluxos públicos (ex.: painel da API sem login) guardam o destino em
  // dxAfterLogin — o login devolve o usuário PRA ONDE ele estava indo, não pro dashboard.
  const afterLogin = () => {
    let dest = '/';
    try {
      const d = localStorage.getItem('dxAfterLogin');
      if (d) localStorage.removeItem('dxAfterLogin');
      if (d && d.startsWith('/') && !d.startsWith('//')) dest = d;
    } catch { /* */ }
    navigate(dest, { replace: true });
  };
  const [email, setEmail] = useState('');
  const [pwd, setPwd] = useState('');
  const [code, setCode] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [mode, setMode] = useState<'password' | 'otp'>('password');
  const [loading, setLoading] = useState(false);
  const [role, setRole] = useState<'paciente' | 'medico'>(fixedRole ?? (new URLSearchParams(window.location.hash.split('?')[1] || '').get('role') === 'medico' ? 'medico' : 'paciente'));
  const [errs, setErrs] = useState<{ email?: string; pwd?: string }>({});
  const [capsOn, setCapsOn] = useState(false);
  const [showForm, setShowForm] = useState(false); // biometria primeiro: form de senha começa recolhido quando há enrolment
  const [mfaChallenge, setMfaChallenge] = useState<{ token: string; account?: string; verifyUrl: string; isDoctor: boolean } | null>(null);
  // Login mais interativo (falhas reais de prod 01/12/26): conta Google tentando senha,
  // e-mail com domínio errado, CRM no login de paciente, e-mail ainda não ativado.
  const [failCount, setFailCount] = useState(0);
  const [googleHint, setGoogleHint] = useState(false);
  const [emailTouched, setEmailTouched] = useState(false);
  const [otpReason, setOtpReason] = useState<'login' | 'activation'>('login');
  const [resendIn, setResendIn] = useState(0);
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);
  const emailFix = role === 'paciente' && emailTouched ? suggestEmailFix(email) : null;
  const crmInPatient = role === 'paciente' && emailTouched && looksLikeCrm(email);
  const [invite] = useState(() => new URLSearchParams(window.location.hash.split('?')[1] || '').get('invite') || '');
  // Quick-login só aparece se a aba atual bate com o role matriculado (paciente ≠ médico)
  const enrolledRole = BiometricService.getEnrolledRole();
  const bioReady = BiometricService.isSupported() && BiometricService.hasEnrollment() && enrolledRole === (role === 'medico' ? 'doctor' : 'patient');

  /** Primeiro nome de quem entrou por último neste aparelho (só para a saudação da biometria). */
  const bioFirstName = useMemo(() => {
    if (role === 'medico') return '';
    try { return String(JSON.parse(localStorage.getItem('user') || 'null')?.name ?? '').trim().split(/\s+/)[0].slice(0, 24); } catch { return ''; }
  }, [role]);

  const trackCaps = (e: React.KeyboardEvent) => { try { setCapsOn(!!e.getModifierState?.('CapsLock')); } catch { /* alguns WebView não expõem */ } };

  const bioLogin = async () => {
    setLoading(true);
    try {
      const r = await BiometricService.loginWithBiometric();
      if (!r) { notify(translate('auth.bio_cancel'), { type: 'error' }); return; }
      if (r.isDoctor) { localStorage.setItem('doctorToken', r.token); localStorage.setItem('doctorPhotoToken', r.token); navigate('/doctor'); }
      else {
        localStorage.setItem('token', r.token);
        localStorage.setItem('photoToken', r.token);
        // Bio login só guardava o token → drawer ficava "Olá" e admin sumia. Popula user/paciente.
        // BUG: se o token da biometria EXPIROU (JWT 7d), /auth/me dá 401 e antes o app entrava
        // SEM dados (não populava user/paciente mas navegava pra '/'). Agora: só entra se /me
        // for OK; se expirou, limpa o token stale do Keystore e pede re-login por senha.
        try {
          const me = await fetch(`${API_URL}/auth/me`, { headers: { Authorization: `Bearer ${r.token}` } });
          if (me.ok) {
            const d = await me.json();
            // Sliding session: /me devolve um token FRESCO → renova localStorage + Keystore da
            // biometria. Assim a biometria não expira pra quem usa o app (só pra quem fica 7d sem abrir).
            if (d.token) { localStorage.setItem('token', d.token); localStorage.setItem('photoToken', d.token); BiometricService.enroll(d.token, false); }
            if (d.patientId) { localStorage.setItem('patientId', d.patientId); localStorage.setItem('selPatientId', d.patientId); }
            if (d.user) localStorage.setItem('user', JSON.stringify(d.user));
            window.dispatchEvent(new Event('selPatientChanged'));
            afterLogin();
          } else {
            // 401 = token do Keystore expirou. Limpa pra não reusar; usuário re-loga por senha.
            localStorage.removeItem('token');
            BiometricService.forget();
            notify(translate('auth.bio_expired'), { type: 'warning' });
            setShowForm(true); // biometria inutilizável → mostra o caminho de senha
          }
        } catch {
          localStorage.removeItem('token');
          notify(translate('auth.bio_fail'), { type: 'error' });
        }
      }
    } finally { setLoading(false); }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Validação INLINE antes de tudo — erro mora no campo, não num toast que some
    const nextErrs: { email?: string; pwd?: string } = {};
    if (!email.trim()) nextErrs.email = translate('auth.err_email');
    if (!pwd) nextErrs.pwd = translate('auth.err_pwd');
    if (nextErrs.email || nextErrs.pwd) { setErrs(nextErrs); return; }
    setErrs({});
    setLoading(true);
    if (role === 'medico') {
      try {
        const r = await fetch(`${API_URL}/doctor/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.trim(), password: pwd }) });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Falha');
        if (d.mfaRequired) { setMfaChallenge({ token: d.challengeToken, account: d.account, verifyUrl: `${API_URL}/doctor/mfa/verify`, isDoctor: true }); return; }
        localStorage.setItem('doctorToken', d.token);
        localStorage.setItem('doctorPhotoToken', d.token); // token ESTÁVEL p/ cache de fotos (não rotaciona c/ a sessão)
        // Veio de um link (ex.: teleconsulta)? Volta PRA ELE, não pro portal.
        navigate(postLoginGo() ?? '/doctor');
      } catch (err: any) { setErrs({ pwd: err.message }); }
      finally { setLoading(false); }
      return;
    }
    try {
      await login({ username: email.trim(), password: pwd, inviteToken: invite || undefined });
      // RA redireciona pro '/' — se havia destino salvo (teleconsulta etc.), volta
      // pra ELE por último (rAF vence a navegação padrão do react-admin).
      const go = postLoginGo();
      if (go) requestAnimationFrame(() => navigate(go, { replace: true }));
    }
    catch (e: any) {
      if (e?.mfaRequired) { setMfaChallenge({ token: e.challengeToken, account: e.account, verifyUrl: `${API_URL}/auth/mfa/verify`, isDoctor: false }); return; }
      // Conta não verificada → manda um código NOVO de verdade e abre a tela de ativação.
      // BUG (prod): antes só dizia "enviamos o token" sem enviar nada — quem tentava entrar
      // minutos depois do cadastro ficava esperando um e-mail que não vinha.
      if (e?.needsVerification) { setLoading(false); setOtpReason('activation'); await sendOtp(); return; }
      // Conta criada pelo Google não tem senha → aponta pro botão do Google.
      if (e?.googleAccount) {
        setGoogleHint(true);
        setFailCount((n) => n + 1);
        setErrs({ pwd: 'Sua conta foi criada com o Google. Toque em "Continuar com Google" abaixo.' });
        return;
      }
      // Conta bloqueada → mensagem amigável (i18n) de contato com suporte (mesmo se errou a senha).
      if (e?.blocked) { notify(translate('auth.errors.blocked'), { type: 'error' }); setLoading(false); return; }
      setFailCount((n) => n + 1);
      setEmailTouched(true);
      setErrs({ pwd: translate('auth.err_wrong') });
    }
    finally { setLoading(false); }
  };

  const onMfaSuccess = (d: any) => {
    setMfaChallenge(null);
    if (mfaChallenge?.isDoctor) { localStorage.setItem('doctorToken', d.token); localStorage.setItem('doctorPhotoToken', d.token); navigate('/doctor'); return; }
    const prevUid = getCurrentUserId();
    if (prevUid && d.user?.id && prevUid !== String(d.user.id)) clearOfflineApiCache();
    recordHealthAccountBoundary({ prevUserId: prevUid, nextUserId: d.user?.id ? String(d.user.id) : null });
    localStorage.setItem('token', d.token);
    localStorage.setItem('photoToken', d.token);
    if (d.patientId) { localStorage.setItem('patientId', d.patientId); localStorage.setItem('selPatientId', d.patientId); }
    localStorage.setItem('user', JSON.stringify(d.user));
    window.dispatchEvent(new Event('selPatientChanged'));
    afterLogin();
  };

  const sendOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!email.trim()) { setErrs({ email: translate('auth.otp_need_email') }); return; }
    setLoading(true);
    try {
      const r = await fetch(`${API_URL}/auth/otp/request`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.trim() }),
      });
      if (!r.ok) { const d = await r.json().catch(() => ({})); notify(d.error || translate('auth.otp_send_fail'), { type: 'error' }); return; }
      notify(translate('auth.otp_sent'), { type: 'success' });
      setResendIn(30);
      setMode('otp');
    } catch { notify(translate('auth.otp_send_fail2'), { type: 'error' }); }
    finally { setLoading(false); }
  };

  const verifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const r = await fetch(`${API_URL}/auth/otp/verify`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.trim(), code, deviceId: getDeviceId() }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Token inválido');
      const prevUid = getCurrentUserId();
      if (prevUid && d.user?.id && prevUid !== String(d.user.id)) clearOfflineApiCache();
      recordHealthAccountBoundary({ prevUserId: prevUid, nextUserId: d.user?.id ? String(d.user.id) : null });
      localStorage.setItem('token', d.token);
      localStorage.setItem('photoToken', d.token);
      localStorage.removeItem('selPatientId');
      if (d.patientId) { localStorage.setItem('patientId', d.patientId); localStorage.setItem('selPatientId', d.patientId); }
      localStorage.setItem('user', JSON.stringify(d.user));
      window.dispatchEvent(new Event('selPatientChanged'));
      notify(translate('auth.welcome'), { type: 'success' });
      afterLogin();
    } catch (err: any) { notify(err.message, { type: 'error' }); }
    finally { setLoading(false); }
  };

  // Google Sign-in — troca o idToken (web GIS ou nativo Capgo) pela sessão do app.
  // Mesmo /auth/google p/ ambas as plataformas; o server valida o JWT id_token igual.
  // SÓ para paciente: médico autentica por CRM (o Google não valida CRM).
  const exchangeGoogleCredential = async (idToken: string, isDoctor = false) => {
    try {
      setLoading(true);
      const endpoint = isDoctor ? `${API_URL}/doctor/google` : `${API_URL}/auth/google`;
      const r = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        // origem do cadastro também no Google (antes só o formulário mandava → quem entrava
        // pelo Google ficava sem origem no admin)
        body: JSON.stringify({ credential: idToken, source: signupSource() || undefined }),
      });
      const d = await r.json();
      if (d.token) {
        if (d.isNew && !isDoctor) trackPublicVisit('/conta-criada');
        if (isDoctor) {
          localStorage.setItem('doctorToken', d.token);
          localStorage.setItem('doctorPhotoToken', d.token);
          navigate('/doctor');
        } else {
          const prevUid = getCurrentUserId();
          if (d.isNew || (prevUid && d.user?.id && prevUid !== String(d.user.id))) clearOfflineApiCache();
          recordHealthAccountBoundary({ prevUserId: prevUid, nextUserId: d.user?.id ? String(d.user.id) : null, isNewAccount: !!d.isNew });
          localStorage.setItem('token', d.token);
          localStorage.setItem('photoToken', d.token); // igual authProvider.login — sem isto o Google ficava sem ?t= estável
          if (d.user) localStorage.setItem('user', JSON.stringify(d.user));
          localStorage.removeItem('selPatientId');
          if (d.patientId) { localStorage.setItem('patientId', d.patientId); localStorage.setItem('selPatientId', d.patientId); }
          window.dispatchEvent(new Event('selPatientChanged'));
          navigate(postLoginGo() ?? '/', { replace: true });
        }
      }
      else { notify(d.error || translate('auth.google_fail'), { type: 'error' }); }
    } catch { notify(translate('auth.conn_fail'), { type: 'error' }); }
    finally { setLoading(false); }
  };

  const handleNativeGoogle = async () => {
    const tok = await nativeGoogleLogin();
    if (!tok) { notify(translate('auth.google_fail'), { type: 'error' }); return; }
    await exchangeGoogleCredential(tok);
  };

  return (
    <Shell subtitle={role === 'medico' ? translate('auth.doctor_portal') : undefined}>
      {mode === 'password' ? (
        <>
        {/* Toggle Paciente / Médico — segmented control moderno estilo iOS nativo */}
        <Box
          sx={{
            display: 'flex',
            p: '4px',
            mb: 2.5,
            gap: '4px',
            borderRadius: '14px',
            bgcolor: '#f1f5f9',
            border: '1px solid #e2e8f0',
          }}
        >
          <Button
            onClick={() => { setRole('paciente'); setErrs({}); }}
            startIcon={<I.User />}
            fullWidth
            disableRipple
            sx={{
              py: 1.1,
              borderRadius: '10px',
              textTransform: 'none',
              fontWeight: role === 'paciente' ? 700 : 500,
              fontSize: 14,
              minHeight: 40,
              transition: 'all .2s cubic-bezier(0.4, 0, 0.2, 1)',
              background: role === 'paciente' ? '#ffffff' : 'transparent',
              color: role === 'paciente' ? '#0f172a' : '#64748b',
              boxShadow: role === 'paciente' ? '0 1px 3px rgba(0,0,0,0.08), 0 1px 2px rgba(0,0,0,0.04)' : 'none',
              '&:hover': {
                background: role === 'paciente' ? '#ffffff' : 'rgba(0,0,0,0.03)',
                color: role === 'paciente' ? '#0f172a' : '#334155',
              },
            }}
          >
            Paciente
          </Button>
          <Button
            onClick={() => { setRole('medico'); setErrs({}); }}
            startIcon={<I.Doctor />}
            fullWidth
            disableRipple
            sx={{
              py: 1.1,
              borderRadius: '10px',
              textTransform: 'none',
              fontWeight: role === 'medico' ? 700 : 500,
              fontSize: 14,
              minHeight: 40,
              transition: 'all .2s cubic-bezier(0.4, 0, 0.2, 1)',
              background: role === 'medico' ? '#ffffff' : 'transparent',
              color: role === 'medico' ? '#0f766e' : '#64748b',
              boxShadow: role === 'medico' ? '0 1px 3px rgba(0,0,0,0.08), 0 1px 2px rgba(0,0,0,0.04)' : 'none',
              '&:hover': {
                background: role === 'medico' ? '#ffffff' : 'rgba(0,0,0,0.03)',
                color: role === 'medico' ? '#0f766e' : '#334155',
              },
            }}
          >
            Médico
          </Button>
        </Box>
        {bioReady && !showForm ? (
          /* Caminho de zero-fricção (padrão app de banco): com biometria matriculada, ela É a
           * ação primária; o form de senha fica a um toque — não na frente do usuário. */
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', pt: 1.5, pb: 0.5 }}>
            {/* Volta de quem já tem a digital cadastrada (04/12/26): o SENSOR é a tela — um alvo
                redondo no centro, como em app de banco; a senha vira um caminho discreto. */}
            <Typography component="h2" sx={{ fontFamily: '"Poppins",sans-serif', fontWeight: 700, fontSize: 20, letterSpacing: '-0.01em', color: 'text.primary', lineHeight: 1.25 }}>
              {bioFirstName ? `Que bom te ver, ${bioFirstName}` : 'Que bom te ver de novo'}
            </Typography>
            <Typography sx={{ fontSize: 14, color: 'text.secondary', mt: 0.5, mb: 3 }}>
              Sua conta está protegida neste aparelho.
            </Typography>
            <ButtonBase
              onClick={bioLogin} disabled={loading} aria-label={translate('auth.biometry_cta')}
              sx={{
                position: 'relative', width: 104, height: 104, borderRadius: '50%', color: '#fff',
                background: 'linear-gradient(145deg, #20b2aa 0%, #0f766e 100%)',
                boxShadow: '0 0 0 8px rgba(32,178,170,.14), 0 12px 28px rgba(15,118,110,.32)',
                transition: 'transform .15s ease-out',
                '&:active': { transform: 'scale(.96)' },
                '&.Mui-disabled': { opacity: 0.85 },
                '&:focus-visible': { outline: '3px solid #0f766e', outlineOffset: 6 },
                '&::after': {
                  content: '""', position: 'absolute', inset: -8, borderRadius: '50%', border: '2px solid rgba(32,178,170,.55)',
                  animation: 'bioPulse 2.2s ease-out infinite', pointerEvents: 'none',
                },
                '@keyframes bioPulse': { '0%': { transform: 'scale(1)', opacity: 0.9 }, '70%, 100%': { transform: 'scale(1.32)', opacity: 0 } },
                '@media (prefers-reduced-motion: reduce)': { '&::after': { animation: 'none', opacity: 0 }, transition: 'none' },
              }}
            >
              {loading ? <CircularProgress size={34} color="inherit" /> : <I.Fingerprint width={48} height={48} strokeWidth={1.6} />}
            </ButtonBase>
            <Typography sx={{ fontSize: 15, fontWeight: 600, color: 'text.primary', mt: 2.5 }} aria-live="polite">
              {loading ? 'Confirmando…' : 'Toque para entrar com a biometria'}
            </Typography>
            <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.25 }}>Digital ou rosto, como no desbloqueio do celular.</Typography>
            <Button type="button" variant="text" startIcon={<I.Lock />} onClick={() => setShowForm(true)}
              sx={{ mt: 2.5, minHeight: 44, px: 2, borderRadius: '12px', textTransform: 'none', fontWeight: 600, fontSize: 14, color: LINK }}>
              {translate('auth.use_password')}
            </Button>
          </Box>
        ) : (
        <Box component="form" noValidate onSubmit={submit} sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <TextField
            label={role === 'medico' ? translate('auth.email_or_crm') : translate('auth.email')} type={role === 'medico' ? 'text' : 'email'} required autoComplete="username" value={email}
            error={!!errs.email} helperText={errs.email ?? (role === 'medico' ? translate('auth.crm_hint') : undefined)}
            onChange={(e) => { setEmail(e.target.value); setGoogleHint(false); if (errs.email) setErrs({ ...errs, email: undefined }); }} sx={fieldSx}
            onBlur={() => setEmailTouched(true)}
            slotProps={{ input: { startAdornment: <InputAdornment position="start"><I.Mail /></InputAdornment> } }}
          />
          {emailFix && (
            <Typography sx={{ fontSize: 13, mt: -1, color: 'text.secondary' }}>
              Você quis dizer{' '}
              <Link component="button" type="button" sx={{ fontWeight: 700, color: LINK, py: 1.5, my: -1.5, verticalAlign: 'baseline' }} onClick={() => { setEmail(emailFix); setErrs({}); }}>{emailFix}</Link>?
            </Typography>
          )}
          {crmInPatient && (
            <Typography sx={{ fontSize: 13, mt: -1, color: 'text.secondary' }}>
              Isso parece um CRM. É médico?{' '}
              <Link component="button" type="button" sx={{ fontWeight: 700, color: LINK, py: 1.5, my: -1.5, verticalAlign: 'baseline' }} onClick={() => { setRole('medico'); setErrs({}); }}>Entrar como médico</Link>
            </Typography>
          )}
          <TextField
            label={translate('auth.password')} type={showPwd ? 'text' : 'password'} required autoComplete="current-password" value={pwd}
            error={!!errs.pwd}
            helperText={capsOn ? translate('auth.capslock') : errs.pwd ?? undefined}
            onChange={(e) => { setPwd(e.target.value); if (errs.pwd) setErrs({ ...errs, pwd: undefined }); }}
            onKeyDown={trackCaps} onKeyUp={trackCaps} sx={fieldSx}
            slotProps={{ input: {
              startAdornment: <InputAdornment position="start"><I.Lock /></InputAdornment>,
              endAdornment: <InputAdornment position="end"><IconButton onClick={() => setShowPwd((s) => !s)} edge="end" size="small" aria-label={translate('auth.show_password')}>{showPwd ? <I.EyeOff /> : <I.Eye />}</IconButton></InputAdornment>,
            } }}
          />
          <Box sx={{ textAlign: 'right', mt: -0.5 }}>
            <Link component="button" type="button" variant="body2" sx={{ fontSize: 13, color: LINK, fontWeight: 600, py: 1.5, my: -1.5, px: 0.5 }} onClick={() => navigate('/recuperar-senha')}>{translate('auth.forgot')}</Link>
          </Box>
          <Box sx={{ display: 'flex', gap: 1.25, alignItems: 'stretch' }}>
            <Button type="submit" variant="contained" size="large" fullWidth disabled={loading} endIcon={<I.ArrowRight />} sx={{ ...primaryBtnSx, flex: 1 }}>
              {loading ? <CircularProgress size={22} color="inherit" /> : translate('auth.signin')}
            </Button>
            {bioReady && (
              <Button type="button" variant="contained" onClick={bioLogin} disabled={loading} aria-label={translate('auth.biometry_cta')}
                sx={{ ...primaryBtnSx, flex: '0 0 52px', minWidth: 52, width: 52, px: 0 }}>
                <I.Fingerprint />
              </Button>
            )}
          </Box>
          {role === 'paciente' && failCount >= 2 && !googleHint && (
            <Box role="status" sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '14px', p: 1.75, display: 'flex', flexDirection: 'column', gap: 1, animation: `${helpIn} .25s ease-out` }}>
              <Typography sx={{ fontWeight: 700, fontSize: 14.5 }}>Não está conseguindo entrar?</Typography>
              <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: -0.5 }}>Escolha um caminho — leva menos de um minuto.</Typography>
              <Button type="button" variant="outlined" fullWidth startIcon={<I.Mail />} disabled={loading} onClick={() => { setOtpReason('login'); sendOtp(); }} sx={{ ...tokenBtnSx, minHeight: 44 }}>
                Entrar com código no e-mail
              </Button>
              <Button type="button" variant="text" fullWidth onClick={() => navigate('/recuperar-senha')} sx={{ minHeight: 44, textTransform: 'none', fontWeight: 600, color: LINK }}>
                Criar uma senha nova
              </Button>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary', textAlign: 'center' }}>
                Criou a conta com o Google? Use o botão do Google abaixo. Ainda não tem conta?{' '}
                <Link component="button" type="button" sx={{ fontWeight: 700, color: LINK, py: 1.5, my: -1.5, verticalAlign: 'baseline' }} onClick={() => navigate('/registrar')}>Criar conta</Link>
              </Typography>
            </Box>
          )}
          {/* Google Sign-in — só paciente (médico precisa de CRM, Google não valida) e só se
              VITE_GOOGLE_CLIENT_ID configurado. No APK (WebView) o botão GIS não renderiza
              (origem https://localhost não autorizada) → plugin nativo Capgo; no browser, GIS web. */}
          {role === 'paciente' && import.meta.env.VITE_GOOGLE_CLIENT_ID && (
            <>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, my: 0.5 }}>
                <Box sx={{ flex: 1, height: 1, bgcolor: 'divider' }} />
                <Typography variant="caption" color="text.secondary">ou</Typography>
                <Box sx={{ flex: 1, height: 1, bgcolor: 'divider' }} />
              </Box>
              {googleHint && (
                <Typography role="status" align="center" sx={{ fontSize: 13, fontWeight: 600, color: (t) => tealText(t.palette.mode), mb: -0.5 }}>
                  ↓ Sua conta é do Google — entre por aqui
                </Typography>
              )}
              <Box sx={{ display: 'flex', justifyContent: 'center', ...(googleHint ? { p: 0.75, borderRadius: '16px', border: '2px solid #20b2aa', animation: `${googlePulse} 1.6s ease-in-out 3` } : {}) }}>
                {Capacitor.isNativePlatform() ? (
                  <Button
                    type="button" variant="outlined" size="large"
                    startIcon={<I.GoogleG />} onClick={() => handleNativeGoogle()} disabled={loading}
                    sx={{ borderRadius: '12px', borderColor: '#e2e8f0', bgcolor: '#fff', color: '#0f172a', textTransform: 'none', fontWeight: 600, py: 1.2, width: '100%', minHeight: 48 }}
                  >
                    {translate('auth.google')}
                  </Button>
                ) : (
                  <GoogleLogin
                    onSuccess={async (cred) => { if (cred.credential) await exchangeGoogleCredential(cred.credential); }}
                    onError={() => notify(translate('auth.google_fail'), { type: 'error' })}
                    text="continue_with" shape="pill" size="large"
                  />
                )}
              </Box>
            </>
          )}
          {/* FUNIL DO MÉDICO: cadastro de médico mora no /doctor?mode=register (form próprio com
              CRM+UF, busca no conselho e OTP). Aqui ele é AÇÃO (botão destacado), não link miúdo —
              médico frio vindo do CTA da landing precisa ver o caminho de criar conta. */}
          {role === 'medico' ? (
            <Box sx={{ mt: 0.5, display: 'flex', flexDirection: 'column', gap: 0.75 }}>
              <Button type="button" variant="outlined" size="large" fullWidth startIcon={<I.Doctor />} disabled={loading} onClick={() => navigate('/doctor?mode=register')} sx={tokenBtnSx}>
                Criar conta com meu CRM
              </Button>
              <Typography align="center" sx={{ fontSize: 12.5, color: 'text.secondary' }}>
                Primeiro acesso? Valide seu CRM e receba seus pacientes em minutos.
              </Typography>
            </Box>
          ) : (
            <Typography align="center" sx={{ mt: 1, fontSize: 13 }}>
              {translate('auth.no_account')} <Link component="button" type="button" sx={{ fontWeight: 700, color: LINK, py: 1.5, my: -1.5, px: 0.5 }} onClick={() => navigate('/registrar')}>{translate('auth.create_account')}</Link>
            </Typography>
          )}
          {isAndroidBrowser() && role === 'paciente' && (
            <Box
              component="button"
              type="button"
              aria-label="Abrir pelo aplicativo oficial na Google Play"
              onClick={() => openAppOrPlayStore('')}
              sx={{
                // A2 (AUD-015): era <Box onClick> — sem foco/teclado. Como <button>
                // nativo mantém o visual dashed e vira alcançável por Tab/leitor.
                width: '100%',
                font: 'inherit',
                mt: 2,
                py: 1.1,
                px: 1.5,
                borderRadius: '12px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 1,
                bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(32,178,170,0.06)' : 'rgba(0,121,107,0.04)',
                border: '1px dashed',
                borderColor: (t) => t.palette.mode === 'dark' ? 'rgba(32,178,170,0.3)' : 'rgba(32,178,170,0.35)',
                transition: 'all 0.2s',
                '&:hover': {
                  bgcolor: (t) => t.palette.mode === 'dark' ? 'rgba(32,178,170,0.12)' : 'rgba(0,121,107,0.08)',
                },
              }}
            >
              <Typography sx={{ fontSize: 12.5, fontWeight: 700, color: (t) => tealText(t.palette.mode) }}>
                📱 Abrir pelo Aplicativo Oficial (Google Play)
              </Typography>
            </Box>
          )}
        </Box>
        )}
        </>
      ) : (
        <Box component="form" onSubmit={verifyOtp} sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {otpReason === 'activation' && (
            <Typography sx={{ fontWeight: 700, fontSize: 15 }}>Falta só ativar sua conta</Typography>
          )}
          <Typography color="text.secondary" sx={{ fontSize: 14 }}>{translate('auth.otp_sent_to')} <strong>{email}</strong></Typography>
          <OtpInput value={code} onChange={setCode} />
          <Typography color="text.secondary" sx={{ fontSize: 12.5, mt: -1 }}>Não chegou? Veja o spam e a aba Promoções. O código vale por alguns minutos.</Typography>
          <Button type="submit" variant="contained" size="large" fullWidth disabled={loading} endIcon={<I.ArrowRight />} sx={primaryBtnSx}>
            {loading ? <CircularProgress size={22} color="inherit" /> : translate('auth.otp_verify')}
          </Button>
          <Stack direction="row" spacing={2} justifyContent="center" sx={{ mt: 0.5 }}>
            <Link component="button" type="button" variant="body2" disabled={resendIn > 0 || loading} sx={{ fontSize: 13, color: resendIn > 0 ? 'text.disabled' : LINK, py: 1.5, my: -1.5, px: 0.5, cursor: resendIn > 0 ? 'default' : 'pointer' }} onClick={() => { if (resendIn <= 0) sendOtp(); }}>
              {resendIn > 0 ? `Reenviar em ${resendIn}s` : translate('auth.otp_resend')}
            </Link>
            <Link component="button" type="button" variant="body2" sx={{ fontSize: 13, color: 'text.secondary', py: 1.5, my: -1.5, px: 0.5 }} onClick={() => setMode('password')}>{translate('auth.otp_back')}</Link>
          </Stack>
        </Box>
      )}
      <MfaChallengeDialog open={!!mfaChallenge} challengeToken={mfaChallenge?.token || ''} account={mfaChallenge?.account} verifyUrl={mfaChallenge?.verifyUrl || ''} onSuccess={onMfaSuccess} onClose={() => setMfaChallenge(null)} />
    </Shell>
  );
};

export const RegisterPage = () => {
  const navigate = useNavigate();
  const translate = useTranslate();
  const notify = useNotify();
  const [name, setName] = useState('');
  const [cpf, setCpf] = useState('');
  const [email, setEmail] = useState('');
  const [pwd, setPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [referral, setReferral] = useState(() => new URLSearchParams(window.location.hash.split('?')[1] || '').get('ref') || '');
  const [invite] = useState(() => new URLSearchParams(window.location.hash.split('?')[1] || '').get('invite') || '');
  const [loading, setLoading] = useState(false);
  const [verifyEmail, setVerifyEmail] = useState<string | null>(null);
  const [verifyCode, setVerifyCode] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [refBonus, setRefBonus] = useState(10);
  // DOIS LADOS (05/10): quem está se cadastrando é o AMIGO → o badge mostra o lado
  // newUser (AppSetting referral). Campo manual "Já tenho um código" (Accordion) aplica
  // o código digitado NO MESMO estado do deep link ?ref= — mesma porta de entrada.
  const [manualCode, setManualCode] = useState('');
  const [manualError, setManualError] = useState('');
  useEffect(() => { fetchPublicConfig().then((c) => setRefBonus(c.referral.newUser || c.referralBonus)); }, []);

  /** Formato do código de indicação: NOME-XXXX (ex.: ANA-7QK2) — validação instantânea
   *  de FORMATO no front (a validação de existência continua no server: 400 no register). */
  const isValidReferralCode = (c: string) => /^[A-Z0-9]{2,12}-[A-Z0-9]{3,8}$/.test(c);
  const applyManualCode = () => {
    const code = manualCode.trim().toUpperCase();
    if (!isValidReferralCode(code)) {
      setManualError('Formato esperado: NOME-XXXX (ex.: ANA-7QK2).');
      return;
    }
    setManualError('');
    setReferral(code); // mesmo estado que o deep link /registrar?ref= preenche
    setManualCode('');
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accepted) { notify('Você precisa aceitar os Termos de Uso e a Política de Privacidade.', { type: 'error' }); return; }
    if (!isValidCpf(cpf)) { notify('Informe um CPF válido.', { type: 'error' }); return; }
    if (!isStrongPassword(pwd)) { notify('Crie uma senha forte atendendo todos os 5 requisitos.', { type: 'error' }); return; }
    if (!passwordsMatch(pwd, confirmPwd)) { notify('As duas senhas precisam ser iguais.', { type: 'error' }); return; }
    setLoading(true);
    try {
      const r = await fetch(`${API_URL}/auth/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), cpf, email: email.trim(), password: pwd, referral: referral.trim() || undefined, inviteToken: invite || undefined, deviceId: getDeviceId(), source: signupSource() || undefined }),
      });
      const d = await r.json();
      // AUD-090: NÃO navegar em caso de 409 — navigate('/') levava ao dashboard com a
      // sessão ANTERIOR de outro usuário persistida no navegador (login cruzado).
      if (r.status === 409) { notify('Este e-mail já tem conta. Use sua senha, "entrar com token" ou "esqueci a senha".', { type: 'warning' }); return; }
      if (r.status === 429) { notify('Muitas tentativas de cadastro deste dispositivo. Aguarde alguns minutos e tente novamente.', { type: 'warning' }); return; }
      if (!r.ok) throw new Error(d.message || d.error || 'Falha no cadastro');
      if (d.needsVerification) { setVerifyEmail(d.email); notify('Enviamos um código de ativação no seu e-mail (cheque o spam).', { type: 'success' }); return; }
      const prevUid = getCurrentUserId();
      clearOfflineApiCache();
      recordHealthAccountBoundary({ prevUserId: prevUid, nextUserId: d.user?.id ? String(d.user.id) : null, isNewAccount: true });
      localStorage.setItem('token', d.token);
      localStorage.setItem('photoToken', d.token);
      localStorage.removeItem('selPatientId');
      if (d.patientId) { localStorage.setItem('patientId', d.patientId); localStorage.setItem('selPatientId', d.patientId); }
      localStorage.setItem('user', JSON.stringify(d.user));
      window.dispatchEvent(new Event('selPatientChanged'));
      trackPublicVisit('/conta-criada');
      notify('Conta criada! Bem-vindo! 🎉', { type: 'success' });
      navigate(postLoginGo() ?? '/', { replace: true });
    } catch (err: any) { notify(err.message, { type: 'error' }); }
    finally { setLoading(false); }
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const r = await fetch(`${API_URL}/auth/verify-email`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: verifyEmail, code: verifyCode }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Código inválido');
      const prevUid = getCurrentUserId();
      clearOfflineApiCache();
      recordHealthAccountBoundary({ prevUserId: prevUid, nextUserId: d.user?.id ? String(d.user.id) : null, isNewAccount: true });
      localStorage.setItem('token', d.token);
      localStorage.setItem('photoToken', d.token);
      localStorage.removeItem('selPatientId');
      if (d.patientId) { localStorage.setItem('patientId', d.patientId); localStorage.setItem('selPatientId', d.patientId); }
      localStorage.setItem('user', JSON.stringify(d.user));
      window.dispatchEvent(new Event('selPatientChanged'));
      trackPublicVisit('/conta-criada');
      notify('Conta ativada! Bem-vindo! 🎉', { type: 'success' });
      navigate(postLoginGo() ?? '/', { replace: true });
    } catch (err: any) { notify(err.message, { type: 'error' }); }
    finally { setLoading(false); }
  };

  return (
    <Shell>
      {verifyEmail ? (
        <Box component="form" onSubmit={verify} sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <Typography sx={{ fontSize: 14, color: 'text.secondary' }}>Enviamos um código de ativação para <strong>{verifyEmail}</strong>. Digite abaixo pra ativar sua conta.</Typography>
          <OtpInput value={verifyCode} onChange={setVerifyCode} />
          <Button type="submit" variant="contained" size="large" fullWidth disabled={loading} endIcon={<I.ArrowRight />} sx={primaryBtnSx}>{loading ? <CircularProgress size={22} color="inherit" /> : 'Ativar conta'}</Button>
          <Link component="button" type="button" variant="body2" sx={{ fontSize: 13, color: 'text.secondary', py: 1.5, my: -1.5, px: 0.5 }} onClick={() => setVerifyEmail(null)}>Voltar ao cadastro</Link>
        </Box>
      ) : (
        <>
      <Box component="form" onSubmit={submit} sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <Typography sx={{ fontSize: 14, color: 'text.secondary' }}>Crie sua conta gratuita em segundos.</Typography>
        {isAndroidBrowser() && (
          <Box
            sx={{
              p: 1.75,
              borderRadius: '16px',
              background: (t) => t.palette.mode === 'dark'
                ? 'linear-gradient(135deg, rgba(32,178,170,0.18) 0%, rgba(15,118,110,0.10) 100%)'
                : 'linear-gradient(135deg, #f0fdf9 0%, #e6fffa 100%)',
              border: '1px solid',
              borderColor: (t) => t.palette.mode === 'dark' ? 'rgba(32,178,170,0.3)' : 'rgba(32,178,170,0.35)',
              boxShadow: '0 4px 14px rgba(23,143,137,0.08)',
              display: 'flex',
              flexDirection: 'column',
              gap: 1.25,
            }}
          >
            <Stack direction="row" spacing={1.25} alignItems="center">
              <DrExame size={38} sx={{ borderRadius: '10px', boxShadow: '0 2px 8px rgba(23,143,137,0.25)' }} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontWeight: 800, fontSize: 13.5, color: 'text.primary', lineHeight: 1.2 }}>
                  Prefere se cadastrar pelo app oficial?
                </Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.25 }}>
                  ★ 5,0 no Google Play · Acesso biométrico e notificações
                </Typography>
              </Box>
            </Stack>
            <Button
              variant="contained"
              size="small"
              onClick={() => openAppOrPlayStore(referral ? `registrar?ref=${referral}` : 'registrar')}
              sx={{
                borderRadius: '999px',
                textTransform: 'none',
                fontWeight: 800,
                fontSize: 12.5,
                py: 0.85,
                background: 'linear-gradient(135deg, #178f89 0%, #0d5f5a 100%)',
                color: '#ffffff',
                boxShadow: '0 2px 8px rgba(23,143,137,0.25)',
                '&:hover': {
                  background: 'linear-gradient(135deg, #20b2aa 0%, #178f89 100%)',
                },
              }}
            >
              Abrir no Google Play Store
            </Button>
            <Typography variant="caption" sx={{ textAlign: 'center', fontSize: 12, color: 'text.secondary' }}>
              ou preencha os dados abaixo pelo navegador
            </Typography>
          </Box>
        )}
        <TextField label="Seu nome" required value={name} autoComplete="name" onChange={(e) => setName(e.target.value)} sx={fieldSx}
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><I.Person /></InputAdornment> } }} />
        <TextField label="CPF" required value={cpf} autoComplete="off" onChange={(e) => setCpf(formatCpf(e.target.value))} sx={fieldSx} error={!!cpf && cpf.length === 14 && !isValidCpf(cpf)} helperText={!!cpf && cpf.length === 14 && !isValidCpf(cpf) ? 'CPF inválido.' : 'Usado para confirmar que o exame pertence ao perfil.'}
          slotProps={{ input: { inputMode: 'numeric', startAdornment: <InputAdornment position="start"><I.Shield /></InputAdornment> } }} />
        <TextField label="E-mail" type="email" required value={email} autoComplete="email" onChange={(e) => setEmail(e.target.value)} sx={fieldSx}
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><I.Mail /></InputAdornment> } }} />
        <PasswordStrengthFields
          password={pwd}
          onPasswordChange={setPwd}
          confirmPassword={confirmPwd}
          onConfirmPasswordChange={setConfirmPwd}
          disabled={loading}
        />
        {referral ? (
          <Box sx={{ p: 1, borderRadius: '12px', bgcolor: 'rgba(32,178,170,0.10)', border: '1px solid', borderColor: 'divider', display: 'flex', alignItems: 'center', gap: 1 }}>
            <Typography sx={{ fontSize: 12, color: (t) => tealText(t.palette.mode), fontWeight: 700 }}>🎁 Indicado por <strong>{referral}</strong>: você ganha +{refBonus} créditos!</Typography>
          </Box>
        ) : (
          /* Campo manual (05/10): código recebido por VOZ/PAPEL não vem no deep link —
             Accordion discreto (não compete com o CTA), valida o formato e aplica no
             MESMO estado que /registrar?ref= preenche (badge acima aparece). */
          <Accordion elevation={0} disableGutters sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px !important', '&:before': { display: 'none' }, '& .MuiAccordionSummary-root': { minHeight: 44, px: 1.5 } }}>
            <AccordionSummary expandIcon={<I.ChevronDown />}>
              <Typography sx={{ fontSize: 13, fontWeight: 700, color: 'text.secondary' }}>🎁 Já tenho um código de indicação</Typography>
            </AccordionSummary>
            <AccordionDetails sx={{ pt: 0, px: 1.5, pb: 1.5 }}>
              <Stack direction="row" spacing={1} alignItems="flex-start">
                <TextField
                  label="Código (ex.: ANA-7QK2)" value={manualCode} error={!!manualError} helperText={manualError || undefined}
                  onChange={(e) => { setManualCode(e.target.value.toUpperCase()); setManualError(''); }}
                  sx={{ ...fieldSx, flex: 1 }} inputProps={{ autoCapitalize: 'characters', autoCorrect: 'off' }}
                />
                <Button variant="outlined" onClick={applyManualCode} sx={{ mt: 0.5, borderRadius: '12px', textTransform: 'none', fontWeight: 700, borderColor: '#20b2aa', color: (t) => tealText(t.palette.mode) }}>Aplicar</Button>
              </Stack>
            </AccordionDetails>
          </Accordion>
        )}
        <FormControlLabel
          control={<Checkbox checked={accepted} onChange={(e) => setAccepted(e.target.checked)} size="small" sx={{ color: (t) => tealText(t.palette.mode), '&.Mui-checked': { color: (t) => tealText(t.palette.mode) } }} />}
          label={<Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Li e aceito os <Link component="a" href="#/termos" target="_blank" rel="noopener" sx={{ color: LINK, fontWeight: 700 }}>Termos de Uso e Política de Privacidade</Link>.</Typography>}
          sx={{ alignItems: 'flex-start', m: 0, '& .MuiCheckbox-root': { pt: 0.5 } }}
        />
        <Button type="submit" variant="contained" size="large" fullWidth disabled={loading} endIcon={<I.ArrowRight />} sx={primaryBtnSx}>
          {loading ? <CircularProgress size={22} color="inherit" /> : 'Criar conta'}
        </Button>
        {/* 02/10 (dono): criar com GOOGLE também no registro — o /auth/google cria a
            conta (user+titular+termos) se não existir. Antes o botão só existia no login. */}
        <GoogleSignInButton label={translate('auth.google')} />
      </Box>
      <Typography align="center" sx={{ mt: 2, fontSize: 13 }}>
        {translate('auth.have_account')} <Link component="button" type="button" sx={{ fontWeight: 700, color: LINK }} onClick={() => navigate('/')}>{translate('auth.signin')}</Link>
      </Typography>
        </>
      )}
    </Shell>
  );
};

export const ResetPage = () => {
  const navigate = useNavigate();
  const notify = useNotify();
  const hashQuery = window.location.hash.split('?')[1] || '';
  const params = new URLSearchParams(hashQuery || window.location.search);
  const token = params.get('token') || '';
  const [pwd, setPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [stage, setStage] = useState<'request' | 'reset' | 'done'>(token ? 'reset' : 'request');

  const requestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await fetch(`${API_URL}/auth/forgot`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      });
      notify('Se o e-mail existir, enviamos o link de redefinição.', { type: 'success' });
      setStage('done');
    } finally { setLoading(false); }
  };

  const doReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isStrongPassword(pwd)) { notify('Crie uma senha forte atendendo todos os 5 requisitos.', { type: 'error' }); return; }
    if (!passwordsMatch(pwd, confirmPwd)) { notify('As duas senhas precisam ser iguais.', { type: 'error' }); return; }
    setLoading(true);
    try {
      const r = await fetch(`${API_URL}/auth/reset`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password: pwd }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Token inválido');
      notify('Senha redefinida! Faça login.', { type: 'success' });
      navigate('/');
    } catch (err: any) { notify(err.message, { type: 'error' }); }
    finally { setLoading(false); }
  };

  return (
    <Shell>
      {stage === 'done' ? (
        <Box sx={{ py: 2, textAlign: 'center' }}>
          <Typography sx={{ mb: 1 }}>📩 Se o e-mail existir, enviamos um link.</Typography>
          <Typography variant="body2" color="text.secondary">Abra o e-mail e clique no link para criar uma nova senha. Confira o <strong>spam</strong>.</Typography>
        </Box>
      ) : stage === 'reset' ? (
        <Box component="form" onSubmit={doReset} sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <PasswordStrengthFields
            password={pwd}
            onPasswordChange={setPwd}
            confirmPassword={confirmPwd}
            onConfirmPasswordChange={setConfirmPwd}
            passwordLabel="Nova senha"
            confirmLabel="Confirmar nova senha"
            disabled={loading}
          />
          <Button type="submit" variant="contained" size="large" fullWidth disabled={loading} sx={primaryBtnSx}>{loading ? <CircularProgress size={22} color="inherit" /> : 'Redefinir senha'}</Button>
        </Box>
      ) : (
        <Box component="form" onSubmit={requestReset} sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <Typography sx={{ fontSize: 14, color: 'text.secondary' }}>Informe seu e-mail e enviaremos um link para redefinir a senha.</Typography>
          <TextField label="Seu e-mail" type="email" required value={email} autoComplete="email" onChange={(e) => setEmail(e.target.value)} sx={fieldSx}
            slotProps={{ input: { startAdornment: <InputAdornment position="start"><I.Mail /></InputAdornment> } }} />
          <Button type="submit" variant="contained" size="large" fullWidth disabled={loading} endIcon={<I.ArrowRight />} sx={primaryBtnSx}>{loading ? <CircularProgress size={22} color="inherit" /> : 'Enviar link'}</Button>
        </Box>
      )}
      <Typography align="center" sx={{ mt: 2, fontSize: 13 }}>
        <Link component="button" type="button" sx={{ color: 'text.secondary' }} onClick={() => navigate('/')}>Voltar ao login</Link>
      </Typography>
    </Shell>
  );
};
