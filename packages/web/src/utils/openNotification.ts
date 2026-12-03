/**
 * Abrir uma notificação no paciente certo e na tela certa (03/12/26).
 *
 * Aviso de um dependente (exame da filha, lembrete da mãe) chegava na tela com OUTRO paciente
 * selecionado — a pessoa via "nada aqui". Antes de navegar, o paciente do aviso vira o selecionado,
 * com o mesmo aviso discreto que a agenda já usa ("Agora mostrando os dados de …").
 *
 * Só troca se o id do aviso pertence mesmo à conta (conferido na lista de pacientes do próprio
 * usuário) e se a confirmação chega rápido: offline ou com a rede lenta, abre sem trocar em vez de
 * ficar esperando.
 */
import { getSelectedPatient, ownedPatientName, setSelectedPatient } from '../patient-context';
import { notifRoute } from './notifRoute';

const LOOKUP_TIMEOUT_MS = 1500;

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T | 'timeout'> =>
  new Promise((resolve) => {
    const t = setTimeout(() => resolve('timeout'), ms);
    p.then(
      (v) => { clearTimeout(t); resolve(v); },
      () => { clearTimeout(t); resolve('timeout'); },
    );
  });

/** Seleciona o paciente do aviso, se for outro e for da conta. true = trocou. */
export async function focusNotificationPatient(n: any, onPatient?: (name: string) => void): Promise<boolean> {
  const pid = n?.data?.patientId ? String(n.data.patientId) : '';
  if (!pid || pid === getSelectedPatient()) return false;
  const name = await withTimeout(ownedPatientName(pid), LOOKUP_TIMEOUT_MS);
  if (!name || name === 'timeout') return false;
  setSelectedPatient(pid);
  onPatient?.(name);
  return true;
}

/**
 * Navega para o destino da notificação (no paciente certo). Devolve a rota usada, ou null quando a
 * notificação não tem destino — aí quem chamou decide o que mostrar.
 */
export async function openNotificationTarget(
  n: any,
  navigate: (route: string) => void,
  onPatient?: (name: string) => void,
): Promise<string | null> {
  const route = notifRoute(n);
  if (!route) return null;
  await focusNotificationPatient(n, onPatient);
  navigate(route);
  return route;
}
