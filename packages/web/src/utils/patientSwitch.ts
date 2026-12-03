/**
 * Troca de dependente sem perder o lugar (evolução 03/12, frente TOUCH).
 *
 * Ao trocar o paciente selecionado no avatar, o app obrigava `navigate('/')`: quem estava em
 * /vacinas ou /medicoes era expulso da tela só para ver a mesma tela do filho. Estas rotas não
 * carregam id de exame/consulta/conversa — valem para QUALQUER paciente da conta, e todas leem o
 * paciente pelo `useSelectedPatient()` (refetch quando `pid` muda). Nas demais (exame aberto,
 * chat, teleconsulta…) continua indo para a Home, como antes.
 */
export const PATIENT_AGNOSTIC_ROUTES = [
  '/',
  '/exams',
  '/lembretes',
  '/consultas',
  '/medicoes',
  '/medicamentos',
  '/vacinas',
  '/evolucao',
  '/alterados',
  '/relatorio',
  '/tendencias',
  '/linha-do-tempo',
  '/composicao',
  '/sinais',
  '/diario',
  '/familia',
  '/perguntas',
  '/canetas-doses',
  '/radar-hormonal',
  '/alimentacao',
  '/saude-mental',
  '/despesas',
  '/conquistas',
] as const;

/** Rotas cujas SUB-rotas (sem id de registro) também valem para qualquer paciente.
 *  `/medicoes/historico/STEPS` = histórico da métrica do paciente selecionado. `/exams` fica
 *  de fora de propósito: `/exams/:id/show` e `/exams/create` NÃO são compatíveis com a troca. */
const PATIENT_AGNOSTIC_PREFIXES = ['/medicoes'] as const;

const AGNOSTIC_SET: ReadonlySet<string> = new Set(PATIENT_AGNOSTIC_ROUTES);

/** Normaliza um pathname para comparação: sem query/hash, sem barras finais duplicadas. */
export function normalizePathname(pathname: string): string {
  const bare = (pathname || '').split(/[?#]/)[0];
  const trimmed = bare.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

/** `true` quando a rota é compatível com qualquer paciente — trocar o dependente mantém a tela.
 *  Pathname ausente (fora do router, teste) → `false`: sem rota conhecida, vai para a Home. */
export function isPatientAgnosticRoute(pathname: string): boolean {
  if (!pathname) return false;
  const path = normalizePathname(pathname);
  if (AGNOSTIC_SET.has(path)) return true;
  return PATIENT_AGNOSTIC_PREFIXES.some((p) => path.startsWith(`${p}/`));
}

/** Destino após trocar o paciente selecionado: a própria rota (compatível) ou a Home. */
export function targetAfterPatientSwitch(pathname: string): string {
  return isPatientAgnosticRoute(pathname) ? normalizePathname(pathname) : '/';
}
