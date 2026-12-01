import { useState, useEffect } from 'react';
import { API_URL, token } from './config';

const KEY = 'selPatientId';
const EVENT = 'selPatientChanged';

/** Paciente selecionado no momento (default = paciente principal do usuário). */
export function getSelectedPatient(): string | null {
  return localStorage.getItem(KEY) || localStorage.getItem('patientId');
}

export function setSelectedPatient(id: string) {
  localStorage.setItem(KEY, id);
  window.dispatchEvent(new Event(EVENT));
}

/** Nome do paciente da conta, conferindo na lista de pacientes do próprio usuário. Devolve null se o id NÃO
 *  pertence à conta (link antigo ou forjado) ou se a lista não veio — quem chama decide se troca. */
export async function ownedPatientName(id: string): Promise<string | null> {
  try {
    const r = await fetch(`${API_URL}/patients`, { headers: { Authorization: `Bearer ${token()}` } });
    if (!r.ok) return null;
    const list = await r.json();
    const hit = (Array.isArray(list) ? list : []).find((p: any) => p?.id === id);
    return hit ? String(hit.fullName || 'paciente') : null;
  } catch {
    return null;
  }
}

/** Hook reativo: re-renderiza quando o paciente selecionado muda. */
export function useSelectedPatient(): [string | null, (id: string) => void] {
  const [pid, setPid] = useState<string | null>(getSelectedPatient());
  useEffect(() => {
    const handler = () => setPid(getSelectedPatient());
    window.addEventListener(EVENT, handler);
    return () => window.removeEventListener(EVENT, handler);
  }, []);
  return [pid, setSelectedPatient];
}
