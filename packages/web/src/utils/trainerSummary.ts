/**
 * Resumo de 30 dias para o personal/nutri (plano de evolução 03/12/26) — tipos, busca e o TEXTO.
 *
 * Privacidade (inegociável): o servidor (GET /api/trainer-summary) devolve os fatos da rotina e a
 * lista de exames DISPONÍVEIS; o texto de WhatsApp nasce AQUI, no celular, só com os marcadores que
 * a pessoa MARCOU. Sem marcação, nenhum nome nem valor de exame entra no texto — `markers` é a única
 * fonte de dado de exame e `formatTrainerSummaryText` só lê dela, e só pelas chaves recebidas.
 *
 * Peso é fato, sem julgamento: o texto diz a variação, nunca "bom", "ruim", "melhorou".
 */
import { API_URL, token } from '../config';

export type WeightTrend4w = 'up' | 'down' | 'stable';

/** Item da lista opt-in de exames (nome, valor, data) — igual ao payload do servidor. */
export interface TrainerMarker {
  key: string;
  label: string;
  last: { value: number | string | null; valueText: string | null; unit: string | null; date: string };
  inRange: boolean;
  /** Flag do laudo: NORMAL | HIGH | LOW | ABNORMAL | CRITICAL | UNKNOWN (sem faixa de referência). */
  flag: string;
}

export interface TrainerSummary {
  days: number;
  from: string;
  to: string;
  goal: number | null;
  weekDone: number;
  workouts: { count: number; byKind: Record<string, number>; byEffort: Record<string, number>; minutes: number };
  weight: { first?: { kg: number; date: string }; last?: { kg: number; date: string }; deltaKg?: number; trend4w?: WeightTrend4w };
  bodyComposition?: { date: string; weightKg: number | null; skeletalMuscleKg: number | null; bodyFatPct: number | null; fatMassKg: number | null };
  sleepAvgMin?: number;
  sleepNights?: number;
  diary: { days: number; jointPainDays: number; lowEnergyDays: number; musclePainDays?: number };
  markers: TrainerMarker[];
}

/** Rótulos dos tipos de treino do check-in ('atividade' = dia só com o relógio/Health Connect). */
export const KIND_LABEL: Record<string, string> = {
  forca: 'força',
  cardio: 'cardio',
  esporte: 'esporte',
  caminhada: 'caminhada',
  atividade: 'atividade do relógio',
};
export const EFFORT_LABEL: Record<string, string> = { leve: 'leve', moderado: 'moderado', pesado: 'pesado', limite: 'no limite' };

const label = (map: Record<string, string>, key: string) => map[key] ?? key;

/** GET /api/trainer-summary?patientId= → resumo. Lança `Error('network')` sem conexão ou `Error(status)`. */
export async function fetchTrainerSummary(patientId: string | null | undefined, fetchFn: typeof fetch = fetch): Promise<TrainerSummary> {
  const query = patientId ? `?patientId=${encodeURIComponent(patientId)}` : '';
  let r: Response;
  try {
    r = await fetchFn(`${API_URL}/trainer-summary${query}`, { headers: { Authorization: `Bearer ${token()}` } });
  } catch {
    throw new Error('network');
  }
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as TrainerSummary;
}

/** Vazio honesto: nenhum treino E nenhum peso no período → a tela manda registrar em /medicoes. */
export function hasRoutineData(summary: Pick<TrainerSummary, 'workouts' | 'weight'>): boolean {
  return summary.workouts.count > 0 || !!summary.weight.last;
}

// ───────────────────────── formatação ─────────────────────────

/** Número em pt-BR (vírgula), sem zeros à direita: 79.4 → "79,4"; 80 → "80". */
export const fmtNum = (v: number, decimals = 1): string =>
  (Number.isFinite(v) ? v : 0).toFixed(decimals).replace('.', ',').replace(/,(\d*?)0+$/, ',$1').replace(/,$/, '');

/** 405 min → "6h45"; 45 min → "45 min". */
export const fmtDuration = (min: number): string => {
  const total = Math.max(0, Math.round(min));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h ? `${h}h${String(m).padStart(2, '0')}` : `${m} min`;
};

/** "força 5, caminhada 3" na ordem decrescente (empate alfabética); com `order`, na ordem dada (leve → pesado). */
const countList = (by: Record<string, number>, labels: Record<string, string>, order?: readonly string[]): string =>
  Object.entries(by ?? {})
    .sort((a, b) => (order ? rank(a[0], order) - rank(b[0], order) : b[1] - a[1] || a[0].localeCompare(b[0])))
    .map(([k, n]) => `${label(labels, k)} ${n}`)
    .join(', ');
const rank = (key: string, order: readonly string[]) => {
  const i = order.indexOf(key);
  return i === -1 ? order.length : i;
};
/** Esforço sempre do leve ao pesado, independentemente da contagem. */
const EFFORT_ORDER: readonly string[] = ['leve', 'moderado', 'pesado', 'limite'];

/** Valor de um marcador como vai no texto: texto do laudo se houver, senão o número em pt-BR + unidade. */
export function markerValueText(marker: TrainerMarker): string {
  const raw = marker.last.valueText ?? (typeof marker.last.value === 'number' ? fmtNum(marker.last.value, 2) : marker.last.value);
  const value = raw == null ? '—' : String(raw);
  return marker.last.unit ? `${value} ${marker.last.unit}` : value;
}

/** Leitura do laudo em linguagem neutra: nunca "normal" como diagnóstico. */
export function markerRangeText(marker: TrainerMarker): string {
  if (marker.flag === 'UNKNOWN') return 'sem faixa de referência';
  return marker.inRange ? 'na faixa do laboratório' : 'fora da faixa do laboratório';
}

export const SUMMARY_HEADER = 'Resumo de 30 dias · Dr. Exame';
export const SUMMARY_FOOTER =
  'Gerado por mim no app Dr. Exame. É um registro de rotina: não é avaliação médica nem prescrição de treino ou dieta. ' +
  'Dor, lesão ou mudança de treino e alimentação: converse com médico, educador físico ou nutricionista.';

/**
 * Texto de WhatsApp do resumo. `markerKeys` = chaves dos exames que a pessoa MARCOU na tela; qualquer
 * chave fora disso (ou que não existe na lista) é ignorada — sem marcação, o texto não traz nada de exame.
 */
export function formatTrainerSummaryText(summary: TrainerSummary, markerKeys: readonly string[] = []): string {
  const w = summary.workouts;
  const lines: string[] = [`*${SUMMARY_HEADER}*`, `_período: ${summary.from} a ${summary.to}_`, ''];

  const count = (n: number, singular: string, plural: string) => (n === 1 ? `1 ${singular}` : `${n} ${plural}`);

  // Treinos
  lines.push('*Treinos*');
  const goal = summary.goal != null ? ` · meta: ${summary.goal} por semana (${summary.weekDone} até hoje nesta semana)` : '';
  lines.push(`• ${count(w.count, 'treino registrado', 'treinos registrados')}${goal}`);
  const kinds = countList(w.byKind, KIND_LABEL);
  if (kinds) lines.push(`• Por tipo: ${kinds}`);
  const efforts = countList(w.byEffort, EFFORT_LABEL, EFFORT_ORDER);
  if (efforts) lines.push(`• Esforço: ${efforts}`);
  if (w.count > 0) lines.push(`• Duração: ${fmtDuration(w.minutes)} no total (${fmtDuration(w.minutes / w.count)} por treino, em média)`);
  lines.push('');

  // Peso e corpo — fato, sem julgamento
  const { first, last, deltaKg } = summary.weight;
  if (first && last && deltaKg != null) {
    const sign = deltaKg > 0 ? '+' : deltaKg < 0 ? '−' : '';
    lines.push('*Peso e corpo*', `• Peso: ${fmtNum(first.kg)} kg (${first.date}) → ${fmtNum(last.kg)} kg (${last.date}) · variação de ${sign}${fmtNum(Math.abs(deltaKg))} kg`);
  } else if (last) {
    lines.push('*Peso e corpo*', `• Peso: ${fmtNum(last.kg)} kg (${last.date})`);
  } else {
    lines.push('*Peso e corpo*', '• Peso: sem registro no período');
  }
  const bc = summary.bodyComposition;
  const parts = [
    bc?.bodyFatPct != null ? `${fmtNum(bc.bodyFatPct)}% de gordura` : '',
    bc?.skeletalMuscleKg != null ? `${fmtNum(bc.skeletalMuscleKg)} kg de músculo esquelético` : '',
    bc?.fatMassKg != null ? `${fmtNum(bc.fatMassKg)} kg de massa gorda` : '',
  ].filter(Boolean);
  if (bc && parts.length) lines.push(`• Composição corporal (${bc.date}): ${parts.join(' · ')}`);
  lines.push('');

  // Sono e energia
  lines.push('*Sono e energia*');
  lines.push(summary.sleepAvgMin != null ? `• Sono: média de ${fmtDuration(summary.sleepAvgMin)} por noite (${summary.sleepNights ?? 0} noites registradas)` : '• Sono: sem registro no período');
  const d = summary.diary;
  const low = d.lowEnergyDays;
  lines.push(d.days > 0 ? `• Diário: ${count(d.days, 'dia preenchido', 'dias preenchidos')} · ${low ? count(low, 'com energia baixa', 'com energia baixa') : 'nenhum com energia baixa'}` : '• Diário: não preenchido no período');
  lines.push('');

  // Alertas de dor — só os que existem; educativo, nunca "pode/não pode treinar"
  const alerts: string[] = [];
  const trainingDays = (n: number) => (n === 1 ? '1 dia de treino' : `${n} dias de treino`);
  if (d.jointPainDays > 0) alerts.push(`• Dor articular relatada em ${trainingDays(d.jointPainDays)} — vale mencionar ao médico ou ao educador físico`);
  if ((d.musclePainDays ?? 0) > 0) alerts.push(`• Dor muscular relatada em ${trainingDays(d.musclePainDays ?? 0)}`);
  if (alerts.length) lines.push('*Alertas*', ...alerts, '');

  // Exames — SÓ o que a pessoa marcou
  const chosen = new Set(markerKeys);
  const picked = (summary.markers ?? []).filter((m) => chosen.has(m.key));
  if (picked.length) {
    lines.push('*Exames*');
    for (const m of picked) lines.push(`• ${m.label}: ${markerValueText(m)} (${m.last.date}) — ${markerRangeText(m)}`);
    lines.push('');
  }

  lines.push(`_${SUMMARY_FOOTER}_`);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}

/** Quantos exames a pessoa marcou (para o selo do bloco "Incluir exames"). */
export const selectedMarkerCount = (summary: TrainerSummary, markerKeys: readonly string[]): number =>
  (summary.markers ?? []).filter((m) => markerKeys.includes(m.key)).length;
