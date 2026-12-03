/**
 * Peso: mudança sem julgamento (evolução 03/12, frente TOUCH).
 *
 * Subir o peso era sempre amarelo "alerta" e cair sempre verde "sucesso". Para quem busca ganhar
 * massa (persona do painel: "Ganhei 1 kg de massa muscular e o app pintou meu peso de amarelo
 * como alerta") isso quebra a confiança — o app não sabe a intenção de quem está se pesando.
 * Regra: para PESO, os dois sentidos são neutros; o texto diz o que aconteceu ("subiu 1,2 kg").
 * Os demais hábitos (atividade, pressão) mantêm o tom que já tinham.
 *
 * Lógica pura — coberta por weightChange.test.ts. Usada em pages/Measurements.tsx e
 * components/dashboard/SinceExamCard.tsx (o servidor manda `avgWeightKg`, não "peso").
 */

export type HabitTone = 'good' | 'neutral';

/** Métricas de peso: `avgWeightKg` (activity-baseline) ou qualquer nome/label que fale em peso/IMC. */
export function isWeightMetric(metric: string | null | undefined, label?: string | null): boolean {
  const hay = `${metric ?? ''} ${label ?? ''}`.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  return /weight|peso|bmi|\bimc\b/.test(hay);
}

/** Pressão arterial: cair é o sentido favorável; subir fica NEUTRO (contexto, não alarme). */
function isPressureMetric(metric: string): boolean {
  return /systolic|diastolic|pressao|press/i.test(metric.normalize('NFD').replace(/\p{Diacritic}/gu, ''));
}

/** Tom da seta de um hábito que mudou desde o último exame. */
export function habitTone(metric: string, direction: 'up' | 'down' | 'stable', label?: string | null): HabitTone {
  if (isWeightMetric(metric, label)) return 'neutral';
  if (direction === 'stable') return 'neutral';
  if (isPressureMetric(metric)) return direction === 'down' ? 'good' : 'neutral';
  return direction === 'up' ? 'good' : 'neutral';
}

export type WeightChange = {
  direction: 'up' | 'down';
  diffKg: number;
  /** Diferença já formatada ("0,7") — o texto "subiu/caiu" quem monta é a tela (i18n). */
  diff: string;
};

/** Variação em relação à medida anterior; `null` sem variação ou sem anterior. */
export function weightChange(
  latest: number | string | null | undefined,
  prev: number | string | null | undefined,
  format: (n: number) => string = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 }),
): WeightChange | null {
  // Number(null) é 0 — "sem medida anterior" precisa ser barrado antes da conversão.
  const a = latest == null || latest === '' ? NaN : Number(latest);
  const b = prev == null || prev === '' ? NaN : Number(prev);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const diffKg = Math.round(Math.abs(a - b) * 100) / 100; // 80.5 - 79.8 ≠ 0.7 na vírgula flutuante
  if (diffKg === 0) return null;
  return { direction: a > b ? 'up' : 'down', diffKg, diff: format(diffKg) };
}
