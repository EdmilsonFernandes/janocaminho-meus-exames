/**
 * Saúde mental — regras puras do histórico (30/11/26).
 *
 * BUG corrigido: o gráfico ordenava pela data JÁ formatada "dd/mm" como texto → "02/11" vinha
 * antes de "28/09". Agora tudo ordena pela data ISO (YYYY-MM-DD) e só formata na exibição.
 */
import type { ScreeningType, ScreeningSeverity } from '@meus-exames/shared';

export interface ScreeningRow {
  id: string;
  type: ScreeningType;
  total: number;
  severity: { key: ScreeningSeverity; label: string };
  createdAt: string;
}

const dayKey = (iso: string) => String(iso).slice(0, 10);
const fmtDay = (key: string) => `${key.slice(8, 10)}/${key.slice(5, 7)}`;

/** Histórico em ordem cronológica crescente (a API costuma mandar assim, mas não confiamos). */
export const sortAsc = <T extends { createdAt: string }>(rows: T[]): T[] =>
  [...rows].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

export interface ChartPoint { day: string; date: string; phq9?: number; gad7?: number }

/** Um ponto por dia (o mais recente do dia vence), do mais ANTIGO para o mais recente. */
export function buildChartData(rows: ScreeningRow[]): ChartPoint[] {
  const byDay = new Map<string, ChartPoint>();
  for (const h of sortAsc(rows)) {
    const k = dayKey(h.createdAt);
    const p = byDay.get(k) ?? { day: k, date: fmtDay(k) };
    if (h.type === 'phq9') p.phq9 = h.total; else p.gad7 = h.total;
    byDay.set(k, p);
  }
  return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

export interface HistoryDay { day: string; date: string; phq9: ScreeningRow | null; gad7: ScreeningRow | null }

/** Agrupa por data (PHQ-9 e GAD-7 do mesmo dia num item), do mais RECENTE para o mais antigo. */
export function groupByDay(rows: ScreeningRow[]): HistoryDay[] {
  const byDay = new Map<string, HistoryDay>();
  for (const h of sortAsc(rows)) {
    const k = dayKey(h.createdAt);
    const g = byDay.get(k) ?? { day: k, date: fmtDay(k), phq9: null, gad7: null };
    g[h.type] = h; // o mais recente do dia vence
    byDay.set(k, g);
  }
  return [...byDay.values()].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
}

/** Faixa que pede atenção (moderada para cima) — muda o tom do aviso do CVV. */
export const isElevated = (key?: ScreeningSeverity | null) =>
  key === 'moderada' || key === 'moderadamente_grave' || key === 'grave';
