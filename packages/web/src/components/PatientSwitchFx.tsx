/**
 * Troca de perfil (titular ↔ familiar): o conteúdo da tela "pisca" suave para ficar claro que
 * os dados mudaram de pessoa. Antes a troca era instantânea e dava para não perceber de quem
 * eram os números.
 *
 * Só opacidade (sem transform): transform num ancestral quebra elementos `position: fixed`
 * de dentro da tela. Respeita "reduzir movimento". Não desenha nada.
 */
import { useEffect, useRef } from 'react';
import { getSelectedPatient } from '../patient-context';

export function PatientSwitchFx() {
  const last = useRef<string | null>(getSelectedPatient());
  useEffect(() => {
    const onChange = () => {
      const now = getSelectedPatient();
      if (now === last.current) return; // o evento também dispara no login, sem troca real
      last.current = now;
      try {
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
        const el = document.querySelector<HTMLElement>('.RaLayout-content');
        el?.animate?.([{ opacity: 0.15 }, { opacity: 1 }], { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
      } catch { /* WebView sem Web Animations: a troca segue instantânea */ }
    };
    window.addEventListener('selPatientChanged', onChange);
    return () => window.removeEventListener('selPatientChanged', onChange);
  }, []);
  return null;
}
