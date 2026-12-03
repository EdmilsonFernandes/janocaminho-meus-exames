// Catálogo de telas do app do paciente (plano de evolução, 03/12/26) — lado do app.
// As rotas vêm de @meus-exames/shared (fonte única, que o servidor também usa para validar
// favoritos). Aqui entra o que só o app precisa: nome curto, uma frase de ajuda, palavras que
// a pessoa digita ao buscar e o ícone. Textos em pt-BR — a busca é por apelido, não por chave.
import { SCREEN_DEFS, type ScreenGroup } from '@meus-exames/shared';
import {
  Activity, Bot, Brain, CalendarDays, CircleHelp, ClipboardList, Crown, FileText, Gift, HeartPulse, History, LayoutDashboard,
  LifeBuoy, MapPin, MessageCircle, NotebookPen, PersonStanding, Pill, QrCode, Radar, Receipt, Scale, ShieldPlus,
  Stethoscope, Syringe, TrendingUp, TriangleAlert, Trophy, User, Users, Utensils, Wallet, type LucideIcon,
} from 'lucide-react';

export type { ScreenGroup };

export interface ScreenMeta {
  key: string;
  route: string;
  group: ScreenGroup;
  /** Nome curto (cabe em 2 linhas num cartão de 160px com fonte 140%). */
  label: string;
  /** Uma linha de ajuda (editor de favoritos e resultado da busca). */
  hint: string;
  /** Apelidos que a pessoa pode digitar. Sem acento e em minúsculas. */
  keywords: string[];
  icon: LucideIcon;
}

export const GROUP_LABEL: Record<ScreenGroup, string> = {
  exames: 'Exames e análises',
  consultas: 'Consultas e médicos',
  rotina: 'Meu dia a dia e corpo',
  conta: 'Conta, família e ajuda',
};

const META: Record<string, Omit<ScreenMeta, 'key' | 'route' | 'group'>> = {
  exams: { label: 'Todos os exames', hint: 'Laudos enviados, com leitura da IA', keywords: ['exames', 'laudo', 'pdf', 'resultado'], icon: FileText },
  alterados: { label: 'O que está alterado', hint: 'Valores fora da faixa de referência', keywords: ['alterados', 'fora da faixa', 'anormal', 'atencao'], icon: TriangleAlert },
  evolucao: { label: 'Evolução', hint: 'Compare este exame com os anteriores', keywords: ['evolucao', 'comparar', 'antes e depois', 'grafico'], icon: Activity },
  tendencias: { label: 'Tendências', hint: 'Para onde cada valor está indo', keywords: ['tendencia', 'subindo', 'caindo', 'grafico'], icon: TrendingUp },
  'linha-do-tempo': { label: 'Linha do tempo', hint: 'Tudo em ordem de data', keywords: ['historico', 'cronologia', 'linha do tempo'], icon: History },
  relatorio: { label: 'Panorama da saúde', hint: 'As 12 áreas da sua saúde em uma tela', keywords: ['panorama', 'relatorio', 'completo', 'resumo', '12 areas'], icon: LayoutDashboard },
  lembretes: { label: 'Agenda', hint: 'Consultas, exames, remédios e lembretes', keywords: ['agenda', 'lembrete', 'compromisso', 'consulta marcada'], icon: CalendarDays },
  consultas: { label: 'Minhas consultas', hint: 'Consultas feitas e marcadas', keywords: ['consulta', 'video', 'teleconsulta', 'retorno'], icon: Stethoscope },
  // Evolução 03/12 (VISIT): o resumo da véspera da consulta (entra também como atalho fixável).
  'preparar-consulta': { label: 'Preparar consulta', hint: 'Resumo para levar ao médico', keywords: ['consulta', 'medico', 'perguntas', 'resumo', 'preparo'], icon: ClipboardList },
  medicos: { label: 'Meus médicos', hint: 'Compartilhar exames com quem te acompanha', keywords: ['medico', 'doutor', 'compartilhar', 'crm'], icon: Users },
  perguntas: { label: 'Perguntas para o médico', hint: 'O que perguntar na próxima consulta', keywords: ['pergunta', 'duvida', 'consulta'], icon: MessageCircle },
  encontrar: { label: 'Encontrar médicos', hint: 'Especialistas para marcar consulta', keywords: ['encontrar', 'especialista', 'buscar medico', 'agendar'], icon: MapPin },
  medicamentos: { label: 'Remédios', hint: 'Remédios de uso contínuo e receitas', keywords: ['remedio', 'medicamento', 'receita', 'tomei', 'dose'], icon: Pill },
  medicoes: { label: 'Peso e medições', hint: 'Peso, pressão, glicemia e outras medidas', keywords: ['peso', 'pressao', 'glicemia', 'medicao', 'balanca', 'imc'], icon: Scale },
  composicao: { label: 'Composição corporal', hint: 'Gordura, músculo e bioimpedância', keywords: ['composicao', 'bioimpedancia', 'gordura', 'musculo', 'inbody'], icon: PersonStanding },
  sinais: { label: 'Sinais vitais', hint: 'Passos, sono e dados do relógio/celular', keywords: ['sinais', 'passos', 'sono', 'health connect', 'relogio', 'atividade'], icon: HeartPulse },
  'canetas-doses': { label: 'Canetas e doses', hint: 'Mounjaro, Ozempic, Wegovy e outras', keywords: ['caneta', 'glp1', 'glp-1', 'mounjaro', 'ozempic', 'wegovy', 'tirzepatida', 'semaglutida', 'dose'], icon: Syringe },
  diario: { label: 'Diário de saúde', hint: 'Como você se sentiu a cada dia', keywords: ['diario', 'sintoma', 'humor', 'anotacao'], icon: NotebookPen },
  'saude-mental': { label: 'Saúde mental', hint: 'Humor, ansiedade e bem-estar', keywords: ['mental', 'ansiedade', 'depressao', 'humor', 'phq'], icon: Brain },
  alimentacao: { label: 'Alimentação e exames', hint: 'O que a comida muda nos seus exames', keywords: ['alimentacao', 'comida', 'dieta', 'nutricao'], icon: Utensils },
  'radar-hormonal': { label: 'Radar hormonal', hint: 'Hormônios, doses e protocolos', keywords: ['hormonio', 'hormonal', 'trt', 'testosterona', 'radar'], icon: Radar },
  vacinas: { label: 'Vacinas', hint: 'Carteira de vacinação', keywords: ['vacina', 'imunizacao', 'dose'], icon: ShieldPlus },
  conquistas: { label: 'Marcos de cuidado', hint: 'Conquistas e créditos para resgatar', keywords: ['conquista', 'marco', 'credito', 'premio', 'resgatar'], icon: Trophy },
  despesas: { label: 'Despesas médicas', hint: 'Gastos com saúde', keywords: ['despesa', 'gasto', 'custo', 'dinheiro'], icon: Receipt },
  familia: { label: 'Família', hint: 'Exames e rotina de quem você cuida', keywords: ['familia', 'dependente', 'filho', 'mae', 'pai'], icon: Users },
  chat: { label: 'Dr. Exame (IA)', hint: 'Converse e tire dúvidas sobre seus exames', keywords: ['chat', 'ia', 'assistente', 'pergunta', 'robo', 'duvida'], icon: Bot },
  perfil: { label: 'Meu perfil', hint: 'Seus dados e preferências', keywords: ['perfil', 'conta', 'dados'], icon: User },
  planos: { label: 'Planos e créditos', hint: 'Saldo, extrato e como comprar mais', keywords: ['plano', 'credito', 'premium', 'comprar', 'assinatura', 'extrato'], icon: Crown },
  carteira: { label: 'Carteira', hint: 'Saldo e extrato de créditos', keywords: ['carteira', 'saldo', 'extrato', 'credito'], icon: Wallet },
  indique: { label: 'Indique e ganhe', hint: 'Convide amigos e ganhe créditos', keywords: ['indique', 'convite', 'amigo', 'indicacao'], icon: Gift },
  suporte: { label: 'Falar com o suporte', hint: 'Abrir ou acompanhar um chamado', keywords: ['suporte', 'chamado', 'ajuda', 'problema', 'reclamacao'], icon: LifeBuoy },
  faq: { label: 'Dúvidas frequentes', hint: 'Respostas rápidas sobre o app', keywords: ['faq', 'duvida', 'pergunta', 'ajuda'], icon: CircleHelp },
  emergencia: { label: 'Cartão de emergência', hint: 'Seus dados para uma emergência (QR)', keywords: ['emergencia', 'sos', 'socorro', 'qr'], icon: QrCode },
};

export const SCREENS: ScreenMeta[] = SCREEN_DEFS.map((def) => {
  const meta = META[def.key];
  if (!meta) throw new Error(`screenCatalog: tela "${def.key}" sem nome/ícone no app`);
  return { ...def, ...meta };
});

export const SCREEN_BY_ROUTE: Readonly<Record<string, ScreenMeta>> = Object.fromEntries(SCREENS.map((s) => [s.route, s]));
export const SCREEN_BY_KEY: Readonly<Record<string, ScreenMeta>> = Object.fromEntries(SCREENS.map((s) => [s.key, s]));

export function screenForRoute(route: string | null | undefined): ScreenMeta | null {
  if (!route) return null;
  return SCREEN_BY_ROUTE[route] ?? null;
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Busca por nome, apelido ou ajuda. Sem termo = nada (quem chama decide o que mostrar). */
export function searchScreens(term: string, limit = 8): ScreenMeta[] {
  const q = fold(term ?? '');
  if (!q) return [];
  const scored = SCREENS.map((s) => {
    const label = fold(s.label);
    let score = 0;
    if (label === q) score = 100;
    else if (label.startsWith(q)) score = 80;
    else if (label.split(' ').some((w) => w.startsWith(q))) score = 60;
    else if (label.includes(q)) score = 50;
    else if (s.keywords.some((k) => k === q)) score = 45;
    else if (s.keywords.some((k) => k.startsWith(q) || k.includes(q))) score = 30;
    else if (fold(s.hint).includes(q)) score = 20;
    return { s, score };
  }).filter((x) => x.score > 0);
  scored.sort((a, b) => b.score - a.score || a.s.label.localeCompare(b.s.label, 'pt-BR'));
  return scored.slice(0, limit).map((x) => x.s);
}
