// CATÁLOGO DE MEDICAMENTOS DA RECEITA (04/12/26) — atalho de digitação do médico.
// Fonte: lista de preços da CMED/ANVISA (pública), reduzida por scripts/build-medicine-catalog.py
// para knowledge/medicines/cmed.json: nome, substância, concentração, forma, unidade da dose,
// via e tamanhos de caixa. NÃO traz dose nem indicação: quem prescreve é o médico.
// Lido uma vez, em memória. Sem o arquivo (deploy sem a pasta), a busca devolve vazio e a
// receita continua funcionando por texto livre.
import fs from 'fs';
import path from 'path';

export interface MedPresentation { c: string; f: string; u: string; r: string; q: number[]; qu: string }
export interface MedProduct { p: string; s: string; t: string; j: string; a: MedPresentation[] }
type Indexed = MedProduct & { kp: string; ks: string };

export const foldText = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

let cache: Indexed[] | null = null;
function load(): Indexed[] {
  if (cache) return cache;
  const candidates = [
    path.resolve(__dirname, '../../knowledge/medicines/cmed.json'),
    path.resolve(__dirname, '../../../knowledge/medicines/cmed.json'),
  ];
  for (const file of candidates) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
      const items: MedProduct[] = Array.isArray(raw?.items) ? raw.items : [];
      cache = items.map((m) => ({ ...m, kp: foldText(m.p), ks: foldText(m.s) }));
      return cache;
    } catch { /* tenta o próximo caminho */ }
  }
  console.warn('[medicines] catálogo não encontrado — a busca de medicamentos fica vazia');
  cache = [];
  return cache;
}

/** Só para teste: troca o catálogo em memória. */
export function __setMedicineCatalog(items: MedProduct[] | null): void {
  cache = items ? items.map((m) => ({ ...m, kp: foldText(m.p), ks: foldText(m.s) })) : null;
}

/**
 * Busca por pedaços do nome comercial ou da substância ("losar 50" não: só nome).
 * Ordem: nome que COMEÇA pelo termo → substância que começa → o resto; genérico antes de marca.
 */
export function searchMedicines(query: string, limit = 12): MedProduct[] {
  const parts = foldText(query).split(' ').filter((p) => p.length >= 2);
  if (!parts.length || foldText(query).length < 3) return [];
  const first = parts[0];
  const hits: Array<{ m: Indexed; w: number }> = [];
  for (const m of load()) {
    if (!parts.every((p) => m.kp.includes(p) || m.ks.includes(p))) continue;
    const w = (m.kp.startsWith(first) ? 0 : m.ks.startsWith(first) ? 10 : m.kp.includes(' ' + first) ? 20 : 30) + (m.t === 'G' ? 0 : 3);
    hits.push({ m, w });
  }
  hits.sort((a, b) => a.w - b.w || a.m.kp.length - b.m.kp.length || a.m.kp.localeCompare(b.m.kp));
  return hits.slice(0, limit).map(({ m }) => ({ p: m.p, s: m.s, t: m.t, j: m.j, a: m.a }));
}
