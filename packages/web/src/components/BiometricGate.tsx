import { useEffect, useRef, useState } from 'react';
import { Box, Typography, Button, CircularProgress } from '@mui/material';
import { Capacitor } from '@capacitor/core';
import { useNavigate } from 'react-router-dom';
import { BiometricService } from './BiometricService';
import { tealText } from '../theme';

/**
 * Porta de biometria na abertura e no retorno (foreground) do app.
 * Se a biometria está ativada (hasEnrollment), bloqueia a tela com um overlay
 * até o usuário autenticar. Resolve a inconsistência entre versões do Android
 * (antes o app entrava direto usando o token do localStorage, sem nunca pedir
 * a biometria — agora pede sempre que o app abre ou volta do background).
 */
export const BiometricGate = ({ children }: { children: React.ReactNode }) => {
  const navigate = useNavigate();
  // Só trava se a biometria está ativada E disponível. Sem o "disponível" o usuário
  // que removeu todas as digitais ficava preso (hasEnrollment=true, mas sem sensor).
  const active = BiometricService.isSupported() && BiometricService.hasEnrollment();
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);

  // busyRef evita empilhar 2 prompts biométricos (appStateChange pode disparar
  // rápido 2x no resume). try/finally garante que NUNCA fique preso em busy=true
  // — se o verify() rejectar/lançar (sensor falho após ocioso), o botão volta a
  // ficar disponível e o usuário consegue tentar de novo ou entrar com senha.
  // Sem isso o overlay verde (z 9999) travava TODOS os toques depois de ocioso.
  const busyRef = useRef(false);
  const prompt = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const ok = await BiometricService.verify();
      if (ok) {
        setLocked(false);
        (window as any).__dxBioLocked = false;
        window.dispatchEvent(new Event('dx:biometric-unlocked'));
      }
      // se !ok (cancelou/falhou): mantém travado, mas o botão fica clicável pra retry.
    } catch {
      /* verify rejectou — não trava: finally reseta o busy */
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  // Escape: se a biometria falhar/for removida, o usuário pode voltar pro login com senha.
  const logoutEscape = () => {
    try { BiometricService.forget(); localStorage.removeItem('token'); localStorage.removeItem('patientId'); localStorage.removeItem('selPatientId'); } catch {}
    navigate('/entrar', { replace: true });
  };

  useEffect(() => {
    if (!active) return;
    (window as any).__dxBioLocked = true;
    setLocked(true);
    void prompt();
    let remove: (() => void) | undefined;
    (async () => {
      try {
        const { App } = await import('@capacitor/app');
        const h = await App.addListener('appStateChange', ({ isActive }: { isActive: boolean }) => {
          if (isActive) {
            // INTENT NATIVO EM CURSO (fix 337): a sheet de permissão do Health Connect PAUSA o
            // app; travar com biometria no retorno engolia o resultado ("autentica e nada acontece").
            // A flag é CONSUMÍVEL (um resume só) e o bridge a limpa sozinho — a trava normal
            // continua valendo em qualquer outro retorno do background.
            const w = window as any;
            if (w.__dxNativeIntent) { w.__dxNativeIntent = false; return; }
            w.__dxBioLocked = true;
            setLocked(true); void prompt();
          }
        });
        remove = () => { h.remove(); };
      } catch { /* web */ }
    })();
    return () => { (window as any).__dxBioLocked = false; remove?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Children ficam SEMPRE montados — o overlay de biometria é renderizado POR CIMA quando locked.
  // Antes, `if (!locked) return children; else return <overlay/>` DESMONTAVA os children ao travar;
  // ao voltar da câmera/seletor de foto (intent nativa → resume → lock), o ExamCreate remontava
  // ZERADO e a foto selecionada (useState local) se perdia. Manter children montados preserva o estado.
  return (
    <>
      {children}
      {locked && (
        <Box sx={{ position: 'fixed', inset: 0, zIndex: 9999, bgcolor: 'rgba(15,61,58,.98)', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1.5, p: 3, textAlign: 'center' }}>
          <Box sx={{ fontSize: 60, mb: 1, animation: 'drBob 1.6s ease-in-out infinite' }}>🔐</Box>
          <Typography sx={{ fontWeight: 800, fontFamily: 'Poppins, sans-serif', fontSize: 21 }}>Meus Exames está bloqueado</Typography>
          <Typography sx={{ opacity: 0.85, fontSize: 14, mb: 1.5, maxWidth: 300 }}>Confirme sua biometria (digital ou rosto) para continuar.</Typography>
          {busy
            ? <CircularProgress sx={{ color: (t) => tealText(t.palette.mode) }} />
            : <Button variant="contained" onClick={() => void prompt()} sx={{ borderRadius: '999px', px: 4, py: 1.1, textTransform: 'none', fontWeight: 800, fontSize: 15, bgcolor: '#20b2aa', '&:hover': { bgcolor: '#0f766e' } }}>Usar biometria</Button>}
          <Button variant="text" onClick={logoutEscape} sx={{ mt: 1, color: 'rgba(255,255,255,.7)', textTransform: 'none', fontSize: 13, '&:hover': { color: '#fff', bgcolor: 'transparent' } }}>Entrar com senha</Button>
        </Box>
      )}
    </>
  );
};
