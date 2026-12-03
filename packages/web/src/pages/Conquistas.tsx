import { useEffect, useState } from 'react';
import { Box, Card, CardContent, Typography, Stack, Chip, Button, LinearProgress, IconButton, CircularProgress } from '@mui/material';
import { keyframes } from '@mui/material/styles';
import { useNavigate } from 'react-router-dom';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import EmojiEventsIcon from '@mui/icons-material/EmojiEvents';
import { API_URL, token } from '../config';
import { snackbar } from '../components/ConfirmDialog';
import { PageContainer } from '../components/layout/PageContainer';
import { tealText } from '../theme';

const shimmer = keyframes`0%{background-position:-200% 0}100%{background-position:200% 0}`;
const pop = keyframes`0%{transform:scale(.85)}60%{transform:scale(1.08)}100%{transform:scale(1)}`;

interface Badge {
  id: string; emoji: string; title: string; desc: string;
  metric: string; threshold: number; reward: number;
  earned: boolean; progress: number; claimed: boolean; claimable: boolean;
  period?: 'monthly';
}
interface State {
  badges: Badge[]; streak: number; creditsClaimed: number; creditsAvailable: number;
  balance: number; achievementAlerts: boolean; monthLabel?: string;
}

/** Página /conquistas — "Marcos de cuidado" (03/12/26): gamificação com recompensa em crédito
 *  (1 por marco, server-side). A linguagem celebra o cuidado ACUMULADO — nada de culpa por
 *  sequência quebrada; quem volta recomeça e é bem-vindo. */
export const ConquistasPage = () => {
  const navigate = useNavigate();
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState<string | null>(null); // badgeId em resgate, ou 'all'

  const load = () =>
    fetch(`${API_URL}/achievements`, { headers: { Authorization: `Bearer ${token()}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) setState(d); });

  useEffect(() => { load(); }, []);

  const claim = async (badgeId?: string) => {
    setBusy(badgeId ?? 'all');
    try {
      const r = await fetch(`${API_URL}/achievements/claim`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(badgeId ? { badgeId } : {}),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        // Feedback honesto (bug do "resgata e não dá nada"): antes a falha era engolida.
        snackbar({ message: d?.error || 'Não foi possível resgatar agora. Tenta de novo.', severity: 'error' });
        return;
      }
      if (d?.count > 0) {
        window.dispatchEvent(new Event('creditsChanged')); // atualiza o 💎 do header
        snackbar({ message: `🎉 ${d.count} crédito${d.count > 1 ? 's' : ''} resgatado${d.count > 1 ? 's' : ''}!`, severity: 'success' });
      } else if (d?.monthlyCapReached) {
        // CAP dos mensais (auditoria 18/10): saldo ≥ cap → o desafio mensal NÃO paga (não
        // é bug) — mas antes isto acontecia em SILÊNCIO e parecia que o botão morria.
        snackbar({ message: 'Limite de resgate do mês atingido (150 💎). Os desafios mensais voltam a pagar quando seu saldo baixar.', severity: 'info' });
      } else {
        snackbar({ message: 'Nada para resgatar ainda — complete uma meta primeiro.', severity: 'info' });
      }
      await load();
    } catch {
      snackbar({ message: 'Sem conexão — não foi possível resgatar.', severity: 'error' });
    } finally {
      setBusy(null);
    }
  };

  if (!state) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress /></Box>;
  const claimable = state.badges.filter((b) => b.claimable);
  const earnedCount = state.badges.filter((b) => b.earned).length;
  // Desafios do mês (renováveis) × conquistas permanentes (feedback: quem completa tudo
  // ficava sem conteúdo — os mensais recomeçam a cada mês calendário).
  const monthly = state.badges.filter((b) => b.period === 'monthly');
  const permanent = state.badges.filter((b) => b.period !== 'monthly');
  const totalBadges = state.badges.length;
  const pct = totalBadges > 0 ? Math.round((earnedCount / totalBadges) * 100) : 0;

  const badgeCard = (b: Badge) => (
    <Card key={b.id} sx={{
      borderRadius: '20px', p: 0, textAlign: 'center', position: 'relative',
      border: b.claimed ? '1.5px solid rgba(32,178,170,.45)' : b.earned ? '1.5px solid rgba(32,178,170,.3)' : '1px solid',
      borderColor: b.claimed || b.earned ? undefined : 'divider',
      background: (t: any) => b.claimed
        ? 'rgba(32,178,170,.07)'
        : b.earned
        ? (t.palette.mode === 'dark' ? 'rgba(32,178,170,.06)' : 'rgba(32,178,170,.04)')
        : t.palette.background.paper,
      boxShadow: b.earned ? '0 8px 24px rgba(32,178,170,0.12)' : '0 2px 10px rgba(0,0,0,0.02)',
      transition: 'all .2s ease',
      overflow: 'hidden',
      '&:hover': { transform: 'translateY(-3px)', boxShadow: '0 12px 28px rgba(32,178,170,0.18)' }
    }}>
      {/* Shimmer de brilho nos badges desbloqueados */}
      {b.earned && (
        <Box sx={{
          position: 'absolute', inset: 0, zIndex: 0, opacity: 0.14,
          background: 'linear-gradient(110deg, transparent 30%, rgba(212,165,116,.6) 50%, transparent 70%)',
          backgroundSize: '200% 100%',
          animation: `${shimmer} 3s ease-in-out infinite`,
        }} />
      )}
      <Box sx={{ position: 'relative', zIndex: 1, p: 2.25 }}>
        {b.period === 'monthly' && (
          <Chip size="small" label="♻️ mensal" sx={{ position: 'absolute', top: 8, right: 8, height: 20, fontSize: 12, fontWeight: 800, bgcolor: 'rgba(32,178,170,.14)', color: (t) => tealText(t.palette.mode) }} />
        )}
        <Box sx={{
          fontSize: 44, mb: 0.75, lineHeight: 1,
          filter: b.earned ? 'none' : 'grayscale(1)',
          opacity: b.earned ? 1 : 0.35,
          transition: 'all .3s ease',
          animation: b.claimable ? `${pop} .5s ease both` : 'none',
        }}>{b.emoji}</Box>
        <Typography sx={{ fontSize: 14, fontWeight: 800, color: b.earned ? 'text.primary' : 'text.secondary', lineHeight: 1.25 }}>{b.title}</Typography>
        <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.35, mt: 0.5, minHeight: 32 }}>{b.desc}</Typography>
        <Chip size="small" label={`🎁 ${b.reward} crédito${b.reward > 1 ? 's' : ''}`} sx={{ height: 22, mt: 0.75, bgcolor: 'rgba(184,138,84,.14)', color: '#b88a54', fontWeight: 800, fontSize: 12 }} />
        {b.claimed ? (
          <Typography sx={{ fontSize: 12, fontWeight: 800, color: (t) => tealText(t.palette.mode), mt: 1 }}>✓ {b.period === 'monthly' ? 'Resgatado este mês' : 'Resgatado'}</Typography>
        ) : b.claimable ? (
          <Button size="small" fullWidth disabled={busy === b.id} onClick={() => claim(b.id)} sx={{ mt: 1, minHeight: 44, borderRadius: '999px', textTransform: 'none', fontWeight: 800, fontSize: 13, bgcolor: '#20b2aa', color: '#fff', boxShadow: '0 6px 16px rgba(32,178,170,0.3)', '&:hover': { bgcolor: 'primary.dark' } }}>
            {busy === b.id ? 'Resgatando…' : 'Resgatar'}
          </Button>
        ) : (
          <Box sx={{ mt: 1 }}>
            <LinearProgress variant="determinate" value={b.progress * 100} sx={{ height: 6, borderRadius: '999px', bgcolor: 'rgba(0,0,0,0.06)', '& .MuiLinearProgress-bar': { bgcolor: '#20b2aa', borderRadius: '999px' } }} />
            <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.5, fontVariantNumeric: 'tabular-nums' }}>{Math.round(b.progress * 100)}%</Typography>
          </Box>
        )}
      </Box>
    </Card>
  );

  return (
    <PageContainer width={780} sx={{ pb: { xs: 10, sm: 5 } }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
        <IconButton onClick={() => navigate(-1)} aria-label="Voltar" sx={{ mr: 0.5, minWidth: 44, minHeight: 44 }}><ArrowBackIcon /></IconButton>
        <Typography variant="h6" sx={{ fontWeight: 800, fontFamily: 'Poppins, sans-serif' }}>Marcos de cuidado</Typography>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2, pl: { xs: 0, sm: 6 } }}>
        Cada exame enviado, cada dia no app e cada compartilhamento com o médico conta. Comemore no seu ritmo.
      </Typography>

      {/* Resumo + resgatar tudo */}
      <Card sx={{
        borderRadius: '20px', mb: 3,
        background: 'linear-gradient(135deg, #0c4a46 0%, #137a72 50%, #178f89 100%)',
        color: '#fff', boxShadow: '0 16px 36px rgba(15,61,58,.25)', border: '1px solid rgba(255,255,255,0.2)',
        overflow: 'hidden', position: 'relative'
      }}>
        {/* Decoração de fundo com mesh sutil */}
        <Box sx={{ position: 'absolute', top: '-40%', right: '-15%', width: 260, height: 260, borderRadius: '50%', background: 'radial-gradient(circle, rgba(212,165,116,.2), transparent 70%)', pointerEvents: 'none' }} />
        <CardContent sx={{ p: { xs: 2.5, sm: 3 }, position: 'relative', zIndex: 1 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
            <Box>
              <Typography sx={{ fontWeight: 900, fontSize: 28, fontFamily: 'Poppins, sans-serif', letterSpacing: '-0.02em' }}>
                {state.creditsClaimed}
                <Box component="span" sx={{ fontSize: 14, opacity: 0.85, fontWeight: 500, ml: 1 }}>{' '}de {state.creditsAvailable} créditos resgatados</Box>
              </Typography>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.75 }} useFlexGap flexWrap="wrap">
                <Chip size="small" label={`🏆 ${earnedCount}/${totalBadges} marcos`} sx={{ bgcolor: 'rgba(255,255,255,.18)', color: '#fff', fontWeight: 700, fontSize: 12 }} />
                <Chip size="small" label={`💎 ${state.balance} saldo`} sx={{ bgcolor: 'rgba(255,255,255,.18)', color: '#fff', fontWeight: 700, fontSize: 12 }} />
                {state.streak > 0 && (
                  <Chip icon={<Box component="span" sx={{ ml: 0.5 }}>🔥</Box>} label={`${state.streak} ${state.streak === 1 ? 'dia' : 'dias'}`} sx={{ bgcolor: 'rgba(255,200,50,.25)', color: '#fff', fontWeight: 800, fontSize: 13, border: '1px solid rgba(255,200,50,0.4)' }} />
                )}
              </Stack>
            </Box>
          </Stack>

          {/* Barra de progresso geral */}
          <Box sx={{ mt: 2.5 }}>
            <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
              <Typography sx={{ fontSize: 12, opacity: 0.85, fontWeight: 600 }}>Progresso geral</Typography>
              <Typography sx={{ fontSize: 12, fontWeight: 800 }}>{pct}%</Typography>
            </Stack>
            <LinearProgress variant="determinate" value={pct} sx={{ height: 8, borderRadius: '999px', bgcolor: 'rgba(255,255,255,.15)', '& .MuiLinearProgress-bar': { background: 'linear-gradient(90deg, #fff, #d4a574)', borderRadius: '999px' } }} />
          </Box>

          {claimable.length > 0 && (
            <Button fullWidth variant="contained" disabled={busy === 'all'} onClick={() => claim()} sx={{ mt: 2.5, minHeight: 44, bgcolor: '#ffffff', color: '#0f5f5a', fontWeight: 800, fontSize: 15, borderRadius: '999px', textTransform: 'none', py: 1.25, boxShadow: '0 8px 20px rgba(0,0,0,0.2)', '&:hover': { bgcolor: '#f0fafa' }, '&.Mui-disabled': { bgcolor: 'rgba(255,255,255,.6)' } }}>
              {busy === 'all' ? 'Resgatando…' : `🎁 Resgatar tudo (${claimable.length} crédito${claimable.length > 1 ? 's' : ''})`}
            </Button>
          )}
        </CardContent>
      </Card>

      {/* DESAFIOS DO MÊS — renováveis (recomeçam no 1º dia de cada mês) */}
      {monthly.length > 0 && (
        <Box sx={{ mb: 3 }}>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.25 }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 900, color: 'text.primary', fontFamily: 'Poppins, sans-serif', fontSize: 15 }}>♻️ Desafios do mês</Typography>
            {state.monthLabel && <Chip size="small" label={state.monthLabel} sx={{ height: 22, fontSize: 12, fontWeight: 700, bgcolor: 'rgba(32,178,170,.10)', color: (t) => tealText(t.palette.mode) }} />}
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.25 }}>
            Recomeçam todo mês. Cada um que você alcançar vira crédito — o que ficar para o mês que vem não pesa em nada.
          </Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: '1fr 1fr 1fr' }, gap: 1.5 }}>
            {monthly.map(badgeCard)}
          </Box>
        </Box>
      )}

      {/* CONQUISTAS PERMANENTES */}
      <Typography variant="subtitle2" sx={{ fontWeight: 900, color: 'text.primary', mb: 1.25, fontFamily: 'Poppins, sans-serif', fontSize: 15 }}>🏆 Marcos permanentes</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: '1fr 1fr 1fr' }, gap: 1.5 }}>
        {permanent.map(badgeCard)}
      </Box>

      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'center', mt: 2.5 }}>
        Marcos celebram o cuidado que você acumula — exames, dias no app, conversa com o médico. Os créditos de IA (resumo, relatório, chat) são um bônus por continuar.
      </Typography>
    </PageContainer>
  );
};
