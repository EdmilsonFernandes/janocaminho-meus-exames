import { API_URL } from './config';
import { getCurrentUserId, recordHealthAccountBoundary } from './services/healthConnect';
import { clearOfflineApiCache } from './utils/fetch-cache';

interface User {
  id: string;
  email: string;
  name: string;
  role: string;
}

export const authProvider = {
  async login({ username, password, inviteToken }: { username: string; password: string; inviteToken?: string }) {
    const r = await fetch(`${API_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, inviteToken: inviteToken || undefined }),
    });
    const data = await r.json().catch(() => ({}));
    // Conta não verificada → sinaliza pra UI redirecionar pra ativação por e-mail
    if (r.status === 403 && data.needsVerification) throw { needsVerification: true, email: username };
    // Conta bloqueada pelo admin → sinaliza com flag (a mensagem amigável é i18n, montada no Auth).
    if (r.status === 403 && data.blocked) throw { blocked: true };
    // Conta criada pelo Google (sem senha) → a tela manda usar o botão do Google.
    if (r.status === 401 && data.googleAccount) throw { googleAccount: true };
    if (!r.ok) throw new Error('Credenciais inválidas');
    // MFA: senha OK mas 2FA ativo → sinaliza pra UI mostrar o desafio (não grava token)
    if (data.mfaRequired) throw { mfaRequired: true, challengeToken: data.challengeToken, account: data.account };
    const { token, patientId, user } = data;
    const prevUid = getCurrentUserId();
    if (prevUid && user?.id && prevUid !== String(user.id)) clearOfflineApiCache();
    recordHealthAccountBoundary({ prevUserId: prevUid, nextUserId: user?.id ? String(user.id) : null });
    localStorage.setItem('token', token);
    localStorage.setItem('photoToken', token); // token ESTÁVEL p/ cache de fotos (?t= não rotaciona c/ a sessão)
    // Zera perfil de outra conta (evita vazar paciente de sessão anterior) e fixa o do usuário logado
    localStorage.removeItem('selPatientId');
    if (patientId) { localStorage.setItem('patientId', patientId); localStorage.setItem('selPatientId', patientId); }
    localStorage.setItem('user', JSON.stringify(user));
    window.dispatchEvent(new Event('selPatientChanged'));
  },

  async logout() {
    const prevUid = getCurrentUserId();
    recordHealthAccountBoundary({ prevUserId: prevUid, nextUserId: null });
    clearOfflineApiCache();
    localStorage.removeItem('token');
    localStorage.removeItem('photoToken'); // não deixa JWT expirado fazer sombra no próximo login (fotos 401)
    localStorage.removeItem('doctorPhotoToken');
    localStorage.removeItem('patientId');
    localStorage.removeItem('selPatientId');
    localStorage.removeItem('user');
    window.dispatchEvent(new Event('selPatientChanged'));
  },

  async checkAuth() {
    // Sem token: redireciona pro login SEM notificação.
    // Objeto {message:false} faz o react-admin pular o toast (useCheckAuth: shouldSkipNotify).
    if (!localStorage.getItem('token')) throw { message: false };
  },

  async checkError(error: any) {
    const status = error?.status ?? error?.message?.status;
    if (status === 401 || status === 403) {
      localStorage.removeItem('token');
      // Sessão expirada: mensagem amigável em PT (não o cru "session-expired").
      throw new Error('Sua sessão expirou. Faça login novamente.');
    }
  },

  async getIdentity() {
    const raw = localStorage.getItem('user');
    if (!raw) throw new Error('no-identity');
    const user: User = JSON.parse(raw);
    return { id: user.id, fullName: user.name };
  },

  async getPermissions() {
    return null;
  },
};
