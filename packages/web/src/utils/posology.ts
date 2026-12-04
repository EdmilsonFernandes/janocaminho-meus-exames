/**
 * Modo de usar por toques (04/12/26). Lógica pura, testada em posology.test.ts.
 *
 * O médico toca em dose, frequência, duração e momento; o app escreve a frase e calcula a
 * quantidade. As opções são GRAMÁTICA, iguais para qualquer medicamento — nada aqui sabe qual
 * remédio é nem sugere esquema. O texto final continua editável.
 */

export type FreqKey = '24h' | '12h' | '8h' | '6h' | '4h' | 'semanal' | 'sn';
export interface Posology {
  dose: number;
  unit: string;
  route: string;
  freq: FreqKey | null;
  /** dias de uso; 'continuo' = uso contínuo; null = não informar */
  days: number | 'continuo' | null;
  when: string | null;
}
export interface PackInfo { q: readonly number[]; qu: string }

export const FREQS: readonly { k: FreqKey; label: string; text: string; perDay: number | null }[] = [
  { k: '24h', label: '1x ao dia', text: '1 vez ao dia', perDay: 1 },
  { k: '12h', label: '12/12h', text: 'de 12 em 12 horas', perDay: 2 },
  { k: '8h', label: '8/8h', text: 'de 8 em 8 horas', perDay: 3 },
  { k: '6h', label: '6/6h', text: 'de 6 em 6 horas', perDay: 4 },
  { k: '4h', label: '4/4h', text: 'de 4 em 4 horas', perDay: 6 },
  { k: 'semanal', label: '1x por semana', text: '1 vez por semana', perDay: 1 / 7 },
  { k: 'sn', label: 'Se necessário', text: 'se necessário', perDay: null },
];
export const DURATIONS: readonly (number | 'continuo')[] = [3, 5, 7, 10, 14, 30, 'continuo'];
export const WHENS: readonly string[] = ['em jejum', 'após as refeições', 'pela manhã', 'à noite'];
export const UNITS: readonly string[] = ['comprimido', 'cápsula', 'mL', 'gota', 'aplicação', 'jato'];

/** Doses oferecidas por unidade (o campo aceita qualquer outro número). */
export function doseOptions(unit: string): number[] {
  if (unit === 'mL') return [2.5, 5, 10, 15];
  if (unit === 'gota') return [10, 20, 30, 40];
  if (unit === 'comprimido') return [0.5, 1, 2];
  if (unit === 'jato' || unit === 'aplicação') return [1, 2];
  return [1, 2, 3];
}

const PLURAL: Record<string, string> = { aplicação: 'aplicações', mL: 'mL', UI: 'UI' };
export const unitText = (unit: string, n: number): string => (n > 1 ? PLURAL[unit] ?? `${unit}s` : unit);
const num = (n: number) => (n === 0.5 ? '½' : n.toLocaleString('pt-BR', { maximumFractionDigits: 2 }));

const VERB: Record<string, string> = { oral: 'Tomar', sublingual: 'Tomar', inalatória: 'Inalar', oftálmica: 'Pingar', otológica: 'Pingar' };
const WHERE: Record<string, string> = {
  oral: ' por via oral', sublingual: ' por via sublingual', tópica: ' na área afetada', nasal: ' em cada narina', oftálmica: ' em cada olho',
  otológica: ' no ouvido', vaginal: ' por via vaginal', retal: ' por via retal', transdérmica: ' sobre a pele', subcutânea: ' por via subcutânea',
};
export const defaultRoute = (unit: string): string => (unit === 'aplicação' ? 'tópica' : unit === 'jato' ? 'inalatória' : 'oral');

/** A frase do modo de usar. Sem frequência escolhida, devolve vazio (não escreve frase pela metade). */
export function posologyText(p: Posology): string {
  const f = FREQS.find((x) => x.k === p.freq);
  if (!f || !(p.dose > 0)) return '';
  const verb = VERB[p.route] ?? 'Aplicar';
  const dur = p.days === 'continuo' ? ', uso contínuo' : typeof p.days === 'number' && p.days > 0 ? `, por ${p.days} ${p.days === 1 ? 'dia' : 'dias'}` : '';
  return `${verb} ${num(p.dose)} ${unitText(p.unit, p.dose)}${WHERE[p.route] ?? ''} ${f.text}${dur}${p.when ? `, ${p.when}` : ''}.`;
}

const COUNTABLE = new Set(['comprimido', 'cápsula', 'drágea', 'envelope', 'adesivo', 'supositório', 'óvulo', 'pastilha', 'unidade']);
const CONTAINER: Record<string, string> = { gota: '1 frasco', jato: '1 frasco', aplicação: '1 unidade' };

/** Total de unidades do tratamento (uso contínuo = 30 dias). null quando não dá para contar ("se necessário"). */
export function totalUnits(p: Posology): number | null {
  const f = FREQS.find((x) => x.k === p.freq);
  if (!f || f.perDay == null || !(p.dose > 0) || p.days == null) return null;
  const days = p.days === 'continuo' ? 30 : p.days;
  return Math.ceil(p.dose * f.perDay * days - 1e-9);
}

/**
 * Quantidade a dispensar. Com o tamanho da caixa conhecido, escolhe a menor caixa que cobre o
 * tratamento (ou várias da maior); sem isso, conta as unidades. Vazio = o médico escreve.
 */
export function quantityText(p: Posology, pack?: PackInfo | null): string {
  if (CONTAINER[p.unit]) return CONTAINER[p.unit];
  const total = totalUnits(p);
  if (total == null) return '';
  const sizes = [...(pack?.q ?? [])].filter((n) => n > 0).sort((a, b) => a - b);
  const sameKind = pack && ((pack.qu === 'un' && COUNTABLE.has(p.unit)) || (pack.qu === 'mL' && p.unit === 'mL'));
  if (sameKind && sizes.length) {
    // caixa de farmácia: ignora embalagem hospitalar (centenas de unidades) quando há menor
    const retail = sizes.filter((n) => n <= (p.unit === 'mL' ? 1000 : 120));
    const pool = retail.length ? retail : sizes;
    const fit = pool.find((n) => n >= total);
    const size = fit ?? pool[pool.length - 1];
    const boxes = fit ? 1 : Math.ceil(total / size);
    return p.unit === 'mL'
      ? `${boxes} ${boxes === 1 ? 'frasco' : 'frascos'} de ${num(size)} mL`
      : `${boxes} ${boxes === 1 ? 'caixa' : 'caixas'} com ${num(size)} ${unitText(p.unit, size)}`;
  }
  if (p.unit === 'mL') return `${num(total)} mL`;
  return COUNTABLE.has(p.unit) ? `${num(total)} ${unitText(p.unit, total)}` : '';
}

/** Nome que entra na receita a partir do catálogo: "Losartana Potássica 50 mg, comprimido revestido". */
export const medicineLine = (product: string, pres: { c: string; f: string }): string => [product, pres.c].filter(Boolean).join(' ') + (pres.f ? `, ${pres.f}` : '');
