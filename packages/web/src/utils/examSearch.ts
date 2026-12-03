/**
 * Busca de exames de verdade (evolução 03/12, frente TOUCH).
 *
 * O campo de /exams promete "Buscar exame (TSH, glicose...)", mas só casava com o TÍTULO do exame
 * e o laboratório. Se o laudo subiu como "Exame de sangue — Lab X", digitar "TSH" dava vazio.
 * Agora a busca também casa com o NOME DOS MARCADORES de dentro do laudo (GET /api/items/exam-names,
 * indexado por examId), sem acento e com sinônimos que o paciente usa no dia a dia
 * ("glicemia" = "glicose", "hemoglobina glicada" = "HbA1c").
 *
 * Lógica pura (sem React, sem rede) — coberta por examSearch.test.ts.
 */

export interface ExamSearchable {
  title?: string | null;
  sourceLab?: string | null;
}

/** Resposta de GET /api/items/exam-names: nomes distintos dos marcadores de cada exame. */
export interface ExamMarkerNames {
  examId: string;
  names: string[];
}

/** Palavras que o paciente digita e o laudo escreve de outro jeito. Termos já normalizados
 *  (sem acento, minúsculos). Um grupo vale nos dois sentidos: "glicemia" acha "Glicose" e
 *  "glicose" acha "Glicemia em jejum". */
const SYNONYMS: string[][] = [
  ['glicose', 'glicemia'],
  ['hba1c', 'a1c', 'hemoglobina glicada', 'hemoglobina glicosilada', 'hemoglobina glicossilada'],
  ['tsh', 'hormonio tireoestimulante', 'tirotrofina'],
  ['t4 livre', 'tiroxina livre', 't4l'],
  ['vitamina d', '25 hidroxivitamina d', '25 oh d', 'calcidiol'],
  ['tgo', 'ast', 'transaminase glutamico oxalacetica'],
  ['tgp', 'alt', 'transaminase glutamico piruvica'],
  ['pcr', 'proteina c reativa'],
  ['triglicerideos', 'triglicerides', 'trigliceridios'],
  ['acido urico', 'urato'],
  ['ldl', 'lipoproteina de baixa densidade'],
  ['hdl', 'lipoproteina de alta densidade'],
  ['homa', 'homa ir', 'indice homa'],
];

/** minúsculas, sem acento, pontuação virando espaço, espaços colapsados. "HbA1c"→"hba1c",
 *  "25(OH)D"→"25 oh d", "T4-LIVRE"→"t4 livre". */
export function normalizeSearch(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Variações da busca: a própria + trocas por sinônimo (o termo achado é substituído). */
export function queryVariants(query: string): string[] {
  const out = new Set<string>([query]);
  if (!query) return [];
  for (const group of SYNONYMS) {
    // maior termo primeiro: em "hba1c" casa "hba1c", não o pedaço "a1c".
    const terms = [...group].sort((a, b) => b.length - a.length);
    const hit = terms.find((t) => query.includes(t));
    if (!hit) continue;
    for (const alt of terms) {
      if (alt !== hit) out.add(query.replace(hit, alt).replace(/\s+/g, ' ').trim());
    }
  }
  return [...out];
}

/** Todas as palavras da busca aparecem no texto (ordem livre): "glicose jejum" acha "Glicose em jejum". */
function tokensContained(query: string, text: string): boolean {
  return query.split(' ').filter(Boolean).every((t) => text.includes(t));
}

/** Índice examId → nomes de marcadores JÁ normalizados (normaliza uma vez, não a cada tecla). */
export function buildMarkerIndex(items: ExamMarkerNames[] | null | undefined): Map<string, string[]> {
  const idx = new Map<string, string[]>();
  for (const it of items ?? []) {
    if (!it?.examId || !Array.isArray(it.names)) continue;
    const names = it.names.map((n) => normalizeSearch(n)).filter(Boolean);
    if (names.length) idx.set(it.examId, names);
  }
  return idx;
}

/** A busca casa com este exame? Título/laboratório (como antes, agora sem acento) OU qualquer
 *  marcador do laudo. Busca vazia casa com tudo. */
export function examMatchesQuery(
  query: string,
  exam: ExamSearchable,
  markerNames?: readonly string[] | null,
): boolean {
  const q = normalizeSearch(query);
  if (!q) return true;
  const variants = queryVariants(q);
  const hay = [normalizeSearch(exam.title), normalizeSearch(exam.sourceLab)].filter(Boolean);
  if (variants.some((v) => hay.some((h) => h.includes(v) || tokensContained(v, h)))) return true;
  if (!markerNames?.length) return false;
  return variants.some((v) => markerNames.some((n) => n.includes(v) || tokensContained(v, n)));
}
