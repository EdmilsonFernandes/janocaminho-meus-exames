/**
 * Nome legível e área de cada tela medida (painel "Telas abertas" do admin).
 * A chave é o caminho normalizado que o app envia (ver utils/screenTracker.ts).
 * Tela nova sem entrada aqui aparece no painel com o próprio caminho — nada quebra.
 */
export type ScreenArea = 'inicio' | 'exames' | 'ia' | 'rotina' | 'medicos' | 'conta' | 'admin' | 'outros';

export const AREA_LABEL: Record<ScreenArea, string> = {
  inicio: 'Início',
  exames: 'Exames',
  ia: 'IA',
  rotina: 'Rotina e saúde',
  medicos: 'Médicos',
  conta: 'Conta',
  admin: 'Admin',
  outros: 'Outros',
};

export const SCREENS: Record<string, { label: string; area: ScreenArea }> = {
  '/': { label: 'Tela inicial', area: 'inicio' },
  '/notificacoes': { label: 'Notificações', area: 'inicio' },

  '/exams': { label: 'Lista de exames', area: 'exames' },
  '/exams/create': { label: 'Enviar exame', area: 'exames' },
  '/exams/:id/show': { label: 'Exame aberto', area: 'exames' },
  '/alterados': { label: 'Valores alterados', area: 'exames' },
  '/tendencias': { label: 'Tendências', area: 'exames' },
  '/evolucao': { label: 'Evolução', area: 'exames' },
  '/linha-do-tempo': { label: 'Linha do tempo', area: 'exames' },
  '/sinais': { label: 'Sinais de risco', area: 'exames' },

  '/chat': { label: 'Chat com IA', area: 'ia' },
  '/relatorio': { label: 'Panorama completo', area: 'ia' },
  '/alimentacao': { label: 'Alimentação e exames', area: 'ia' },

  '/medicoes': { label: 'Medições', area: 'rotina' },
  '/medicamentos': { label: 'Remédios', area: 'rotina' },
  '/lembretes': { label: 'Agenda e lembretes', area: 'rotina' },
  '/radar-hormonal': { label: 'Radar hormonal', area: 'rotina' },
  '/simulador-hormonal': { label: 'Simulador hormonal', area: 'rotina' },
  '/canetas-doses': { label: 'Canetas e doses', area: 'rotina' },
  '/para-voce': { label: 'Para você (toque no cartão da Home)', area: 'rotina' },
  '/calculadora-mounjaro': { label: 'Calculadora de doses (pública)', area: 'rotina' },
  '/composicao': { label: 'Composição corporal', area: 'rotina' },
  '/saude-esportiva': { label: 'Saúde esportiva', area: 'rotina' },
  '/saude-mental': { label: 'Saúde mental', area: 'rotina' },
  '/diario': { label: 'Diário de saúde', area: 'rotina' },
  '/vacinas': { label: 'Vacinas', area: 'rotina' },
  '/despesas': { label: 'Gastos', area: 'rotina' },
  '/emergencia': { label: 'Cartão de emergência', area: 'rotina' },

  '/medicos': { label: 'Meus médicos', area: 'medicos' },
  '/consultas': { label: 'Consultas', area: 'medicos' },
  '/perguntas': { label: 'Perguntas ao médico', area: 'medicos' },
  '/encontrar': { label: 'Encontrar especialistas', area: 'medicos' },
  '/preparar-consulta': { label: 'Preparar consulta (resumo para levar)', area: 'medicos' },
  '/mostrar-na-consulta': { label: 'Mostrar na consulta (link temporário)', area: 'medicos' },
  '/teleconsulta/:id': { label: 'Teleconsulta', area: 'medicos' },

  '/perfil': { label: 'Perfil', area: 'conta' },
  '/patients': { label: 'Dependentes', area: 'conta' },
  '/familia': { label: 'Família', area: 'conta' },
  '/planos': { label: 'Planos e créditos', area: 'conta' },
  '/carteira': { label: 'Carteira de créditos', area: 'conta' },
  '/indique': { label: 'Indique e ganhe', area: 'conta' },
  '/conquistas': { label: 'Conquistas', area: 'conta' },
  '/seguranca': { label: 'Segurança', area: 'conta' },
  '/suporte': { label: 'Suporte', area: 'conta' },
  '/faq': { label: 'Perguntas frequentes', area: 'conta' },
  '/features': { label: 'O que o app faz', area: 'conta' },
  '/como-funciona': { label: 'Como funciona', area: 'conta' },

  '/admin': { label: 'Painel admin', area: 'admin' },
};

/** Telas que a lista "ninguém abriu" NÃO conta (30/11): página de marketing fora do app logado ou rota
 *  antiga. Continuam com rótulo — se alguém abrir, aparecem na tabela normalmente. */
export const NOT_IN_APP_SCREENS: Record<string, string> = {
  '/patients': 'rota antiga — hoje é Família',
  '/simulador-hormonal': 'página de marketing',
  '/calculadora-mounjaro': 'página de marketing',
  '/para-voce': 'atalho da Home, não é uma tela',
  '/saude-esportiva': 'página de marketing',
  '/features': 'página de marketing',
  '/como-funciona': 'página de marketing',
};

/** Telas do paciente que entram na lista "ninguém abriu" (admin, rotas com id e páginas fora do app ficam de fora). */
export const PATIENT_SCREENS: string[] = Object.entries(SCREENS)
  .filter(([path, s]) => s.area !== 'admin' && !path.includes(':id') && !NOT_IN_APP_SCREENS[path])
  .map(([path]) => path);

export function screenLabel(path: string): string {
  if (SCREENS[path]) return SCREENS[path].label;
  // "/medicoes/historico/peso" → usa o rótulo do pai quando existir
  const parent = Object.keys(SCREENS).filter((k) => k !== '/' && path.startsWith(k + '/')).sort((a, b) => b.length - a.length)[0];
  return parent ? `${SCREENS[parent].label} › ${path.slice(parent.length + 1)}` : path;
}

export function screenArea(path: string): ScreenArea {
  if (SCREENS[path]) return SCREENS[path].area;
  const parent = Object.keys(SCREENS).filter((k) => k !== '/' && path.startsWith(k + '/')).sort((a, b) => b.length - a.length)[0];
  return parent ? SCREENS[parent].area : 'outros';
}

export interface ScreenRow { screen: string; users: number; users7: number; views: number; lastDay: string; android: number; web: number }

/** Telas do paciente sem nenhuma abertura no período (candidatas a esconder/repensar). */
export function neverOpened(rows: ScreenRow[]): string[] {
  const seen = new Set(rows.map((r) => r.screen));
  return PATIENT_SCREENS.filter((p) => !seen.has(p) && ![...seen].some((s) => s.startsWith(p === '/' ? '//' : p + '/')));
}

/** Soma pessoas/aberturas por área — pessoas é o MÁXIMO da área (não dá para somar pessoas distintas). */
export function byArea(rows: ScreenRow[]): { area: ScreenArea; label: string; views: number; topUsers: number; screens: number }[] {
  const acc = new Map<ScreenArea, { views: number; topUsers: number; screens: number }>();
  for (const r of rows) {
    const a = screenArea(r.screen);
    const cur = acc.get(a) ?? { views: 0, topUsers: 0, screens: 0 };
    acc.set(a, { views: cur.views + r.views, topUsers: Math.max(cur.topUsers, r.users), screens: cur.screens + 1 });
  }
  return [...acc.entries()].map(([area, v]) => ({ area, label: AREA_LABEL[area], ...v })).sort((x, y) => y.views - x.views);
}

/** Onde a tela fica no app. 0 = barra de baixo · 1 = um toque (atalho da Home, sino, item direto da gaveta) ·
 *  2 = dois toques (gaveta "Mais" + grupo fechado) · 3 = sem entrada no menu.
 *  (03/12, menu enxuto) Telas irmãs viraram ABAS no topo do conteúdo: o caminho é
 *  "Mais › grupo › entrada da família › aba" — a profundidade continua 2 (um toque a mais que o item
 *  direto, mas dentro do mesmo grupo). Quem FIXOU a tela nos favoritos chega com 1 toque (Mais › favorito)
 *  e a busca do app acha qualquer tela digitando — o caminho abaixo é o do menu, sem favorito. */
export type ScreenDepth = 0 | 1 | 2 | 3;
export const SCREEN_WHERE: Record<string, { depth: ScreenDepth; path: string }> = {
  '/': { depth: 0, path: 'barra de baixo' },
  '/exams': { depth: 0, path: 'barra de baixo' },
  '/chat': { depth: 0, path: 'barra de baixo (robô IA)' },
  '/lembretes': { depth: 0, path: 'barra de baixo' },
  '/exams/create': { depth: 1, path: 'botão Enviar exame (Início e lista)' },
  '/notificacoes': { depth: 1, path: 'sino do topo' },
  '/emergencia': { depth: 1, path: 'Mais › rodapé do menu' },
  '/familia': { depth: 1, path: 'Mais › pílula da família' },
  '/faq': { depth: 1, path: 'Mais › Suporte' },
  '/suporte': { depth: 1, path: 'Mais › Suporte › Falar com o suporte' },
  '/alterados': { depth: 1, path: 'atalho na Home · ou Mais › Meus exames' },
  // Família "Evolução · tendências e panorama" (abas: Gráficos, Tendências, Linha do tempo, Panorama)
  '/evolucao': { depth: 1, path: 'atalho na Home · ou Mais › Meus exames › Evolução · tendências e panorama' },
  '/relatorio': { depth: 1, path: 'atalho na Home · ou Mais › Meus exames › Evolução · tendências e panorama › aba Panorama' },
  '/tendencias': { depth: 2, path: 'Mais › Meus exames › Evolução · tendências e panorama › aba Tendências · ou atalho na Home' },
  '/linha-do-tempo': { depth: 2, path: 'Mais › Meus exames › Evolução · tendências e panorama › aba Linha do tempo' },
  '/consultas': { depth: 2, path: 'Mais › Consultas e médicos' },
  '/medicos': { depth: 2, path: 'Mais › Consultas e médicos' },
  '/encontrar': { depth: 2, path: 'Mais › Consultas e médicos' },
  '/perguntas': { depth: 2, path: 'Mais › Consultas e médicos' },
  '/preparar-consulta': { depth: 2, path: 'Mais › Consultas e médicos · ou botão em Perguntas para o médico' },
  '/mostrar-na-consulta': { depth: 2, path: 'Mais › Consultas e médicos' },
  // Rotina de saúde › Corpo (família "Corpo · peso, sinais e composição": Peso e medidas, Sinais vitais, Composição)
  '/medicoes': { depth: 2, path: 'Mais › Rotina de saúde › Corpo · peso, sinais e composição' },
  '/sinais': { depth: 2, path: 'Mais › Rotina de saúde › Corpo · peso, sinais e composição › aba Sinais vitais' },
  '/composicao': { depth: 2, path: 'Mais › Rotina de saúde › Corpo · peso, sinais e composição › aba Composição' },
  '/canetas-doses': { depth: 2, path: 'Mais › Rotina de saúde › Corpo · Canetas & Doses' },
  '/radar-hormonal': { depth: 2, path: 'Mais › Rotina de saúde › Corpo · Radar Hormonal' },
  // Rotina de saúde › Dia a dia (família "Diário e humor": Diário de saúde, Humor e mente)
  '/diario': { depth: 2, path: 'Mais › Rotina de saúde › Dia a dia · Diário e humor' },
  '/saude-mental': { depth: 2, path: 'Mais › Rotina de saúde › Dia a dia · Diário e humor › aba Humor e mente' },
  '/alimentacao': { depth: 2, path: 'Mais › Rotina de saúde › Dia a dia · Alimentação pelo exame' },
  '/medicamentos': { depth: 2, path: 'Mais › Rotina de saúde › Dia a dia · Remédios e receitas' },
  // Rotina de saúde › Histórico (família "Vacinas, gastos e conquistas": Vacinas, Gastos, Conquistas)
  '/vacinas': { depth: 2, path: 'Mais › Rotina de saúde › Histórico · Vacinas, gastos e conquistas' },
  '/despesas': { depth: 2, path: 'Mais › Rotina de saúde › Histórico · Vacinas, gastos e conquistas › aba Gastos' },
  '/conquistas': { depth: 2, path: 'Mais › Rotina de saúde › Histórico · Vacinas, gastos e conquistas › aba Conquistas' },
  '/perfil': { depth: 2, path: 'Mais › Conta e planos · ou toque no nome no cartão do topo do menu' },
  '/carteira': { depth: 2, path: 'Mais › Conta e planos › Créditos · ou selo de leituras do topo' },
  '/planos': { depth: 2, path: 'Mais › Conta e planos › Créditos' },
  '/indique': { depth: 2, path: 'Mais › Conta e planos › Créditos' },
  '/seguranca': { depth: 2, path: 'Mais › Conta e planos › Proteção' },
  '/privacidade': { depth: 2, path: 'Mais › Conta e planos › Proteção' },
};

const NOWHERE: { depth: ScreenDepth; path: string } = { depth: 3, path: 'sem entrada no menu' };
export function screenWhere(path: string): { depth: ScreenDepth; path: string } {
  return SCREEN_WHERE[path] ?? NOWHERE;
}

/** Caminho que o medidor mandou mas não é tela do app (visto em 25/11: "/:id/:id/git/exams") fica fora da tabela. */
export function isKnownScreen(path: string): boolean {
  if (SCREENS[path]) return true;
  const base = '/' + path.split('/').filter((s) => s && s !== ':id').join('/');
  return base.length > 1 && Object.keys(SCREENS).some((k) => k !== '/' && base.startsWith(k + '/'));
}

export interface UnusedItem { path: string; label: string; where: string }
export interface UnusedGroup { key: 'two' | 'one' | 'none'; title: string; sub: string; items: UnusedItem[] }
const UNUSED_GROUPS: { key: UnusedGroup['key']; title: string; sub: string; depths: ScreenDepth[] }[] = [
  { key: 'two', title: 'A 2 toques de profundidade', sub: 'Dentro da gaveta “Mais”, ainda dentro de um grupo fechado.', depths: [2] },
  { key: 'one', title: 'A 1 toque', sub: 'Na barra de baixo ou atrás de um toque simples.', depths: [0, 1] },
  { key: 'none', title: 'Sem entrada no menu', sub: 'Só chegam por outro caminho (dúvidas, perfil, link).', depths: [3] },
];
/** "Ninguém abriu" separado por quanto custa chegar na tela — é o que explica a maioria dos zeros. */
export function neverOpenedGroups(rows: ScreenRow[]): UnusedGroup[] {
  const unused = neverOpened(rows);
  return UNUSED_GROUPS.map((g) => ({ ...g, items: unused.filter((p) => g.depths.includes(screenWhere(p).depth)).map((p) => ({ path: p, label: screenLabel(p), where: screenWhere(p).path })) }))
    .filter((g) => g.items.length > 0);
}

/* ── Quem abriu (30/11): nomes por tela e o mapa pessoas × telas ───────────────────────── */
export interface ScreenPerson { id: string; name: string; views: number; lastDay: string; android: boolean }
export interface PersonRow extends ScreenPerson { screens: number }
export interface PeopleData {
  days: number; since: string;
  /** Contas reais que usaram o app desde o começo da medição (não do período): base do aviso de amostra. */
  activeReal: number; peopleTotal: number; truncatedPeople: boolean; trackingSince?: string | null;
  people: PersonRow[]; screens: Record<string, ScreenPerson[]>;
}

/** Colunas do mapa: as 9 primeiras são telas; as 3 últimas juntam o resto por grupo (sai da lista de telas, então
 *  tela nova entra sozinha). */
const areaScreens = (area: ScreenArea, except: string[] = []): string[] =>
  Object.entries(SCREENS).filter(([p, s]) => s.area === area && !p.includes(':id') && !except.includes(p) && !NOT_IN_APP_SCREENS[p]).map(([p]) => p);
export const MATRIX_COLUMNS: { key: string; label: string; screens: string[] }[] = [
  { key: 'inicio', label: 'Início', screens: ['/'] },
  { key: 'enviar', label: 'Enviar', screens: ['/exams/create'] },
  { key: 'lista', label: 'Lista', screens: ['/exams'] },
  { key: 'exame', label: 'Exame', screens: ['/exams/:id/show'] },
  { key: 'chat', label: 'Chat', screens: ['/chat'] },
  { key: 'panorama', label: 'Panorama', screens: ['/relatorio'] },
  { key: 'consultas', label: 'Consultas', screens: ['/consultas'] },
  { key: 'tendencias', label: 'Tendências', screens: ['/tendencias'] },
  { key: 'lembretes', label: 'Lembretes', screens: ['/lembretes'] },
  { key: 'analises', label: 'Análises', screens: ['/alterados', '/evolucao', '/linha-do-tempo'] },
  { key: 'rotina', label: 'Rotina', screens: [...areaScreens('rotina', ['/lembretes']), '/alimentacao'] },
  { key: 'conta', label: 'Conta', screens: areaScreens('conta', ['/faq']) },
];
export const MATRIX_GROUPS: { label: string; keys: string[] }[] = [
  { label: 'Caminho do exame', keys: ['inicio', 'enviar', 'lista', 'exame'] },
  { label: 'IA', keys: ['chat', 'panorama'] },
  { label: 'Uso', keys: ['consultas', 'tendencias', 'lembretes'] },
  { label: 'Grupos', keys: ['analises', 'rotina', 'conta'] },
];
/** No celular só cabem as colunas do caminho principal + Chat e Consultas. */
export const MATRIX_MOBILE_KEYS: string[] = ['inicio', 'enviar', 'lista', 'exame', 'chat', 'consultas'];
export const MATRIX_MAX_ROWS = 25;

export interface MatrixRow { id: string; name: string; total: number; counts: number[] }
/** Uma linha por pessoa (as que mais exploram primeiro), quantas telas de cada coluna ela abriu (0 = não abriu). */
export function matrixRows(data: Pick<PeopleData, 'people' | 'screens'>, max = MATRIX_MAX_ROWS): { rows: MatrixRow[]; hidden: number } {
  const byPerson = new Map<string, Set<string>>();
  for (const [screen, list] of Object.entries(data.screens)) {
    for (const p of list) {
      if (!byPerson.has(p.id)) byPerson.set(p.id, new Set());
      byPerson.get(p.id)!.add(screen);
    }
  }
  const all = data.people.map((p) => {
    const set = byPerson.get(p.id) ?? new Set<string>();
    return { id: p.id, name: p.name, total: set.size, counts: MATRIX_COLUMNS.map((c) => c.screens.filter((s) => set.has(s)).length) };
  });
  return { rows: all.slice(0, max), hidden: Math.max(0, all.length - max) };
}

export function firstName(name: string): string {
  const f = (name || '').trim().split(/\s+/)[0] || '?';
  return f.length > 16 ? `${f.slice(0, 15)}…` : f;
}
export function initials(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  return (parts.length ? parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '') : '?').toUpperCase();
}

/** Dias de medição até hoje (inclusive), a partir da 1ª abertura registrada. 0 se ainda não começou. */
export function daysMeasuring(trackingSince: string | null | undefined, today = new Date()): number {
  if (!trackingSince) return 0;
  const [y, m, d] = trackingSince.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return 0;
  const start = Date.UTC(y, m - 1, d);
  const end = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.max(0, Math.round((end - start) / 86400000) + 1);
}
