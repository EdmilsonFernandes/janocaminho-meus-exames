import { useState, useEffect, useRef, useCallback } from 'react';
import { Dialog, DialogTitle, DialogContent, DialogActions, Button, Typography, Box } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { token } from '../config';
import { resetColdDialogIfStale } from '../utils/coldDialog';
import { autoModalQueue } from '../utils/autoModalQueue';
import { tealText } from '../theme';
import { fetchWhatsNew, markWhatsNewSeen, shouldShowWhatsNew, type WhatsNewItem, type WhatsNewPayload } from '../utils/whatsNew';
import { useNudgeQueue } from '../hooks/useNudgeQueue';

/** Deixa o boot assentar (alerta de saúde / MOTD decidem primeiro) enquanto o `announce('celebration')`
 *  segura modais de cadastro (ex.: bio-offer em 1,5 s no Android, que antes roubava a vaga). */
export const WHATS_NEW_BOOT_DELAY_MS = 1800;
const QUEUE_ID = 'whatsnew';

/** localStorage pode lançar (modo privado restrito): devolve um storage vazio em vez de quebrar. */
const safeLocal = (): Storage => {
  try { return window.localStorage; } catch { return { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {}, key: () => null, length: 0 } as Storage; }
};

/**
 * "✨ Novidades do Dr. Exame" — conteúdo servido pelo SERVIDOR (03/12/26; antes mapa fixo por
 * versionCode parado no build 444). Gatilho = onboarded + não viu ESTE id (`whatsnew_seen_id`) +
 * fila única de modais automáticos (`autoModalQueue`, prioridade `celebration`: abaixo de alerta
 * de saúde, acima de biometria/cadastro — resolve o bug em que `bio-offer` a 1,5 s roubava o slot
 * no app Android e o sessionStorage do WebView bloqueava novidades por dias).
 * Mostra 1× por id; o admin troca o id quando edita o conteúdo, sem novo AAB.
 * Sem alvo de toque menor que 44px: "Ver agora" e "Legal!" são botões de verdade, não link fino.
 */
export const WhatsNew = () => {
  const navigate = useNavigate();
  const { enqueue } = useNudgeQueue();
  const [show, setShow] = useState(false);
  const [payload, setPayload] = useState<WhatsNewPayload | null>(null);
  const closeQueueRef = useRef<(() => void) | null>(null);
  const openedRef = useRef(false);

  useEffect(() => {
    if (!token()) return; // só quem tem conta
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const runCheck = (delayMs: number, forceFetch = false) => {
      if (cancelled || openedRef.current) return;
      if ((window as any).__dxBioLocked) return; // espera a biometria destravar no app nativo
      if (timer) clearTimeout(timer);
      autoModalQueue.announce(QUEUE_ID, 'celebration');
      timer = setTimeout(() => {
        if (cancelled || openedRef.current || (window as any).__dxBioLocked) {
          autoModalQueue.withdraw(QUEUE_ID);
          return;
        }
        void fetchWhatsNew({ force: forceFetch }).then((p) => {
          if (cancelled || openedRef.current) { autoModalQueue.withdraw(QUEUE_ID); return; }
          if (!shouldShowWhatsNew(p, safeLocal(), () => true)) {
            autoModalQueue.withdraw(QUEUE_ID);
            return;
          }
          autoModalQueue.request(
            QUEUE_ID,
            'celebration',
            () => {
              if (cancelled || openedRef.current) return;
              openedRef.current = true;
              setPayload(p);
              enqueue('whatsnew', 60, () => new Promise<void>((resolve) => {
                closeQueueRef.current = resolve;
                setShow(true);
              }));
            },
            () => { /* perdeu a vez (ex.: alerta de saúde) — tenta de novo no próximo retorno */ },
          );
        });
      }, delayMs);
    };

    // Boot inicial: anuncia já no mount (mesmo com biometria travada) para segurar bio-offer (1,5 s) e cadastros.
    autoModalQueue.announce(QUEUE_ID, 'celebration');
    if (!(window as any).__dxBioLocked) runCheck(WHATS_NEW_BOOT_DELAY_MS, false);

    // No app nativo: ao destravar a biometria ou voltar de background após nova sessão (≥ 30 min / novo dia),
    // reavalia para que o popup de novidades não fique preso no sessionStorage do WebView.
    const onUnlocked = () => {
      if (resetColdDialogIfStale()) autoModalQueue.resetSession();
      runCheck(600, false);
    };
    const onVisible = () => {
      if (document.hidden) return;
      const refreshed = resetColdDialogIfStale();
      if (refreshed) autoModalQueue.resetSession();
      runCheck(600, refreshed);
    };
    window.addEventListener('dx:biometric-unlocked', onUnlocked);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      autoModalQueue.withdraw(QUEUE_ID);
      window.removeEventListener('dx:biometric-unlocked', onUnlocked);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enqueue]);

  const close = useCallback(() => {
    if (payload) markWhatsNewSeen(payload.id, safeLocal());
    setShow(false);
    closeQueueRef.current?.(); // libera a fila pro próximo nudge
    closeQueueRef.current = null;
  }, [payload]);

  // "Ver agora" marca como visto E navega (deep-link). Nada de reload() — crasha o APK.
  const go = (to: string) => {
    close();
    navigate(to);
  };

  if (!show || !payload || payload.items.length === 0) return null;
  const items = payload.items;

  return (
    <Dialog open={show} onClose={close} PaperProps={{ sx: { borderRadius: '16px', maxWidth: 420, width: '100%' } }}>
      <DialogTitle sx={{ textAlign: 'center', fontWeight: 800, fontFamily: 'Poppins, sans-serif', pb: 0.5, px: 2.5 }}>
        ✨ Novidades do Dr. Exame
      </DialogTitle>
      <DialogContent sx={{ px: 2.5 }}>
        {/* Máx 5 itens visíveis; além disso rola (mobile: menos que metade da tela). */}
        <Box sx={{ maxHeight: { xs: '46vh', sm: 360 }, overflowY: 'auto', pr: 0.5, display: 'flex', flexDirection: 'column', gap: 1.5 }} role="list">
          {items.map((f) => <WhatsNewRow key={f.title} item={f} onGo={go} />)}
        </Box>
      </DialogContent>
      <DialogActions sx={{ justifyContent: 'center', px: 2.5, pb: 2.5, pt: 1 }}>
        <Button
          variant="contained"
          onClick={close}
          fullWidth
          sx={{ borderRadius: '999px', py: 1.25, minHeight: 44, px: 4, textTransform: 'none', fontWeight: 800, background: 'linear-gradient(135deg,#20b2aa,#178f89)', '&:hover': { background: 'linear-gradient(135deg,#178f89,#14655f)' } }}
        >
          Legal! →
        </Button>
      </DialogActions>
    </Dialog>
  );
};

/** Uma novidade: título, texto e — só quando há rota interna — o botão de ir até ela (≥ 44px). */
const WhatsNewRow = ({ item, onGo }: { item: WhatsNewItem; onGo: (to: string) => void }) => (
  <Box role="listitem" sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, minWidth: 0 }}>
    <Typography sx={{ fontWeight: 800, fontSize: 14.5, lineHeight: 1.3, color: 'text.primary', overflowWrap: 'anywhere' }}>{item.title}</Typography>
    {item.body && (
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: 12.5, lineHeight: 1.45, overflowWrap: 'anywhere' }}>{item.body}</Typography>
    )}
    {item.route && (
      <Button
        onClick={() => { if (item.route) onGo(item.route); }}
        sx={{
          alignSelf: 'flex-start', mt: 0.5, minHeight: 44, minWidth: 44, px: 1.5, borderRadius: '12px',
          textTransform: 'none', fontWeight: 700, fontSize: 13.5,
          color: (t) => tealText(t.palette.mode),
          '&:hover': { bgcolor: 'action.hover' },
        }}
      >
        Ver agora →
      </Button>
    )}
  </Box>
);
