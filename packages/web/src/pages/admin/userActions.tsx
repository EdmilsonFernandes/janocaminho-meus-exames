import { useState } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Stack, TextField, Typography } from '@mui/material';
import { API_URL, token } from '../../config';
import { confirmDialog } from '../../components/ConfirmDialog';

/**
 * Ações de conta compartilhadas entre a lista (UsersTab) e o Usuário 360 (UserJourney):
 * mesmos endpoints, mesmas mensagens — uma fonte só.
 */
type Notify = (msg: string, opts?: { type?: 'success' | 'error' | 'info' | 'warning' }) => void;
type Target = { id: string; name?: string | null; email: string; credits: number; planExpiresAt?: string | null; blocked?: boolean };

const authH = () => ({ Authorization: `Bearer ${token()}` });

/** Bloquear/desbloquear com confirmação. Devolve true quando mudou. */
export async function toggleBlockUser(u: Target, notify: Notify): Promise<boolean> {
  const blocking = !u.blocked;
  if (!(await confirmDialog(blocking
    ? { title: `Bloquear ${u.email}`, message: 'Ele não vai conseguir mais entrar — verá uma mensagem pedindo pra contatar o suporte.', confirmLabel: 'Bloquear' }
    : { title: `Desbloquear ${u.email}`, message: 'Ele voltará a conseguir entrar normalmente.', confirmLabel: 'Desbloquear', tone: 'primary' }
  ))) return false;
  try {
    const r = await fetch(`${API_URL}/admin/users/${u.id}/${blocking ? 'block' : 'unblock'}`, { method: 'POST', headers: authH() });
    if (r.ok) { notify(blocking ? 'Usuário bloqueado.' : 'Usuário desbloqueado.', { type: 'success' }); return true; }
    const d = await r.json().catch(() => ({}));
    notify(d.error || 'Falha', { type: 'error' });
  } catch { notify('Falha de conexão.', { type: 'error' }); }
  return false;
}

/** Diálogo "Editar créditos e plano" (era inline no UsersTab). */
export function EditUserDialog({ user, onClose, onSaved, notify }: { user: Target | null; onClose: () => void; onSaved: () => void; notify: Notify }) {
  const [credits, setCredits] = useState(0);
  const [plan, setPlan] = useState('');
  const [forId, setForId] = useState<string | null>(null);
  // sincroniza o formulário quando abre p/ outra conta (sem efeito: deriva no render)
  if (user && user.id !== forId) {
    setForId(user.id);
    setCredits(user.credits);
    setPlan(user.planExpiresAt ? user.planExpiresAt.split('T')[0] : '');
  }
  const save = async (path: 'credits' | 'plan') => {
    if (!user) return;
    try {
      const body = path === 'credits' ? { credits } : { planExpiresAt: plan || null };
      const r = await fetch(`${API_URL}/admin/users/${user.id}/${path}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...authH() }, body: JSON.stringify(body) });
      if (!r.ok) { notify('Falha ao salvar. Tente de novo.', { type: 'error' }); return; }
      notify(path === 'credits' ? 'Créditos atualizados!' : 'Plano atualizado!', { type: 'success' });
      setForId(null);
      onSaved();
    } catch { notify('Falha ao salvar. Tente de novo.', { type: 'error' }); }
  };
  return (
    <Dialog open={!!user} onClose={() => { setForId(null); onClose(); }} PaperProps={{ sx: { borderRadius: '12px' } }}>
      <DialogTitle>Editar: {user?.name || user?.email}</DialogTitle>
      <DialogContent>
        <Typography variant="subtitle2" sx={{ mt: 1, mb: 0.5 }}>Créditos</Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <TextField type="number" value={credits} onChange={(e) => setCredits(Number(e.target.value))} size="small" sx={{ width: 120 }} />
          <Button size="small" variant="contained" onClick={() => void save('credits')}>Salvar</Button>
        </Stack>
        <Divider sx={{ my: 2 }} />
        <Typography variant="subtitle2" sx={{ mb: 0.5 }}>Plano Premium (data expiração ou vazio = grátis)</Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <TextField type="date" value={plan} onChange={(e) => setPlan(e.target.value)} size="small" InputLabelProps={{ shrink: true }} />
          <Button size="small" variant="contained" onClick={() => void save('plan')}>Salvar</Button>
        </Stack>
        <Button size="small" color="error" onClick={() => setPlan('2099-12-31')} sx={{ mt: 1 }}>VIP (2099)</Button>
      </DialogContent>
      <DialogActions><Button onClick={() => { setForId(null); onClose(); }}>Fechar</Button></DialogActions>
    </Dialog>
  );
}
