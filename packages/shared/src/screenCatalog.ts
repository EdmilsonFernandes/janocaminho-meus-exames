// Catálogo de telas do app do paciente (plano de evolução, 03/12/26).
// Fonte ÚNICA do "onde dá para chegar" — usada por:
//   • favoritos fixados na Home e no menu "Mais" (o servidor só aceita rota desta lista);
//   • busca do app (achar tela por nome ou apelido);
//   • "Para você" (ordenar o que aparece primeiro para cada pessoa).
// A rota é sempre o caminho normalizado (igual ao utils/screenTracker.ts do app). Tela nova
// que deva poder ser fixada entra aqui — e só aqui.

export type ScreenGroup = 'exames' | 'consultas' | 'rotina' | 'conta';

export interface ScreenDef {
  /** Nome curto pelo qual os outros módulos conhecem a tela. */
  key: string;
  /** Rota normalizada dentro do app. */
  route: string;
  /** Grupo do menu "Mais". */
  group: ScreenGroup;
}

export const SCREEN_DEFS: readonly ScreenDef[] = [
  // Exames e análises
  { key: 'exams', route: '/exams', group: 'exames' },
  { key: 'alterados', route: '/alterados', group: 'exames' },
  { key: 'evolucao', route: '/evolucao', group: 'exames' },
  { key: 'tendencias', route: '/tendencias', group: 'exames' },
  { key: 'linha-do-tempo', route: '/linha-do-tempo', group: 'exames' },
  { key: 'relatorio', route: '/relatorio', group: 'exames' },
  // Consultas e médicos
  { key: 'lembretes', route: '/lembretes', group: 'consultas' },
  { key: 'consultas', route: '/consultas', group: 'consultas' },
  // Evolução 03/12 (VISIT): resumo determinístico da véspera da consulta.
  { key: 'preparar-consulta', route: '/preparar-consulta', group: 'consultas' },
  { key: 'medicos', route: '/medicos', group: 'consultas' },
  { key: 'perguntas', route: '/perguntas', group: 'consultas' },
  { key: 'encontrar', route: '/encontrar', group: 'consultas' },
  // Meu dia a dia e corpo
  { key: 'medicamentos', route: '/medicamentos', group: 'rotina' },
  { key: 'medicoes', route: '/medicoes', group: 'rotina' },
  { key: 'composicao', route: '/composicao', group: 'rotina' },
  { key: 'sinais', route: '/sinais', group: 'rotina' },
  { key: 'canetas-doses', route: '/canetas-doses', group: 'rotina' },
  { key: 'diario', route: '/diario', group: 'rotina' },
  { key: 'saude-mental', route: '/saude-mental', group: 'rotina' },
  { key: 'alimentacao', route: '/alimentacao', group: 'rotina' },
  { key: 'radar-hormonal', route: '/radar-hormonal', group: 'rotina' },
  { key: 'vacinas', route: '/vacinas', group: 'rotina' },
  { key: 'conquistas', route: '/conquistas', group: 'rotina' },
  { key: 'despesas', route: '/despesas', group: 'rotina' },
  // Conta, família e ajuda
  { key: 'familia', route: '/familia', group: 'conta' },
  { key: 'chat', route: '/chat', group: 'conta' },
  { key: 'perfil', route: '/perfil', group: 'conta' },
  { key: 'planos', route: '/planos', group: 'conta' },
  { key: 'carteira', route: '/carteira', group: 'conta' },
  { key: 'indique', route: '/indique', group: 'conta' },
  { key: 'suporte', route: '/suporte', group: 'conta' },
  { key: 'faq', route: '/faq', group: 'conta' },
  { key: 'emergencia', route: '/emergencia', group: 'conta' },
];

export const SCREEN_ROUTE_TO_KEY: Readonly<Record<string, string>> = Object.fromEntries(
  SCREEN_DEFS.map((s) => [s.route, s.key]),
);

/** Quantos atalhos a pessoa pode fixar. Trava dura: a grade da Home é 2×2. */
export const MAX_PINNED_SCREENS = 4;

/** Rota que pode ser fixada? (só caminho interno desta lista — nunca URL de fora.) */
export function isPinnableRoute(v: unknown): v is string {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(SCREEN_ROUTE_TO_KEY, v);
}

/** Limpa uma lista de favoritos vinda do cliente: só rotas válidas, sem repetição, no máximo MAX_PINNED_SCREENS. */
export function sanitizePinned(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const v of list) {
    if (isPinnableRoute(v) && !out.includes(v) && out.length < MAX_PINNED_SCREENS) out.push(v);
  }
  return out;
}
