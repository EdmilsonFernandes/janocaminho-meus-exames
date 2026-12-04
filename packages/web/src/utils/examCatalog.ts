/**
 * Catálogo de exames do pedido médico (04/12/26). Lógica pura, testada em examCatalog.test.ts.
 *
 * É um atalho de digitação, não uma regra: o médico marca o que quiser e escreve o que não
 * achar. Os nomes são os de uso corrente em pedido de laboratório no Brasil; os kits prontos
 * são agrupamentos comuns de rotina — o médico pode salvar os próprios.
 */

export interface ExamGroup { id: string; label: string; exams: readonly string[] }
export interface ExamKit { id: string; name: string; exams: readonly string[]; own?: boolean }

export const EXAM_GROUPS: readonly ExamGroup[] = [
  { id: 'hemato', label: 'Hematologia e coagulação', exams: ['Hemograma completo', 'Plaquetas', 'Reticulócitos', 'VHS', 'Coagulograma', 'TAP / INR', 'TTPA', 'Fibrinogênio', 'D-dímero', 'Tipagem sanguínea ABO/Rh'] },
  { id: 'glicemia', label: 'Glicemia e insulina', exams: ['Glicemia de jejum', 'Hemoglobina glicada (HbA1c)', 'Insulina de jejum', 'HOMA-IR', 'Curva glicêmica (TOTG 75 g)', 'Frutosamina', 'Peptídeo C'] },
  { id: 'lipidios', label: 'Lipídios e risco cardiovascular', exams: ['Colesterol total', 'HDL colesterol', 'LDL colesterol', 'VLDL colesterol', 'Colesterol não-HDL', 'Triglicerídeos', 'Apolipoproteína A1', 'Apolipoproteína B', 'Lipoproteína (a)', 'PCR ultrassensível', 'Homocisteína'] },
  { id: 'renal', label: 'Rins e eletrólitos', exams: ['Creatinina', 'Ureia', 'Ácido úrico', 'Sódio', 'Potássio', 'Cloro', 'Cálcio total', 'Cálcio iônico', 'Magnésio', 'Fósforo', 'Cistatina C', 'Urina tipo 1 (EAS)', 'Urocultura com antibiograma', 'Microalbuminúria (relação albumina/creatinina)', 'Proteinúria de 24 horas'] },
  { id: 'figado', label: 'Fígado e pâncreas', exams: ['TGO (AST)', 'TGP (ALT)', 'Gama GT', 'Fosfatase alcalina', 'Bilirrubinas totais e frações', 'Proteínas totais e frações', 'Albumina', 'Amilase', 'Lipase', 'DHL (LDH)'] },
  { id: 'tireoide', label: 'Tireoide', exams: ['TSH', 'T4 livre', 'T3 livre', 'T3 total', 'T4 total', 'T3 reverso', 'Anti-TPO', 'Antitireoglobulina', 'TRAb', 'Tireoglobulina'] },
  { id: 'hormonios', label: 'Hormônios', exams: ['Testosterona total', 'Testosterona livre', 'SHBG', 'Estradiol', 'Progesterona', 'LH', 'FSH', 'Prolactina', 'DHEA-S', 'Androstenediona', 'Di-hidrotestosterona (DHT)', '17-OH progesterona', 'Cortisol basal (8h)', 'ACTH', 'IGF-1', 'GH', 'Hormônio antimülleriano', 'Beta-hCG quantitativo', 'PTH'] },
  { id: 'vitaminas', label: 'Vitaminas, ferro e minerais', exams: ['Vitamina D (25-OH)', 'Vitamina B12', 'Ácido fólico', 'Ferro sérico', 'Ferritina', 'Transferrina', 'Saturação de transferrina', 'Capacidade total de ligação do ferro (TIBC)', 'Zinco', 'Selênio', 'Cobre', 'Vitamina A', 'Vitamina E', 'Vitamina C'] },
  { id: 'inflamacao', label: 'Inflamação, músculo e reumatologia', exams: ['Proteína C reativa (PCR)', 'CPK (CK total)', 'CK-MB', 'Troponina', 'Aldolase', 'Fator reumatoide', 'FAN', 'Anti-CCP', 'Complemento C3 e C4', 'NT-proBNP'] },
  { id: 'sorologias', label: 'Sorologias', exams: ['HIV 1 e 2 (antígeno/anticorpo)', 'VDRL', 'HBsAg', 'Anti-HBs', 'Anti-HBc total', 'Anti-HCV', 'Anti-HAV IgG e IgM', 'Toxoplasmose IgG e IgM', 'Rubéola IgG e IgM', 'Citomegalovírus IgG e IgM', 'Epstein-Barr (VCA IgG e IgM)'] },
  { id: 'marcadores', label: 'Próstata e marcadores', exams: ['PSA total', 'PSA livre', 'CEA', 'CA 125', 'CA 19-9', 'CA 15-3', 'Alfafetoproteína'] },
  { id: 'fezes', label: 'Fezes', exams: ['Parasitológico de fezes (3 amostras)', 'Sangue oculto nas fezes', 'Coprocultura', 'Calprotectina fecal', 'Pesquisa de H. pylori (antígeno fecal)'] },
  { id: 'imagem', label: 'Imagem e cardiologia', exams: ['Eletrocardiograma (ECG)', 'Ecocardiograma transtorácico', 'Teste ergométrico', 'MAPA 24 horas', 'Holter 24 horas', 'Ultrassom de abdome total', 'Ultrassom de tireoide', 'Ultrassom transvaginal', 'Ultrassom de mamas', 'Ultrassom de próstata', 'Ultrassom de rins e vias urinárias', 'Mamografia bilateral', 'Densitometria óssea', 'Radiografia de tórax (PA e perfil)', 'Bioimpedância', 'Polissonografia'] },
  // Endoscopia conta como "imagem" na separação de guias (vai para o centro de diagnóstico); os testes
  // de H. pylori que não dependem de aparelho ficam aqui só por afinidade e saem como laboratório.
  { id: 'endoscopia', label: 'Endoscopia e testes de H. pylori', exams: ['Endoscopia digestiva alta', 'Colonoscopia', 'Retossigmoidoscopia', 'Pesquisa de H. pylori (teste rápido da urease)', 'Teste respiratório da ureia (13C/14C) para H. pylori', 'Serologia para H. pylori (IgG)'] },
];

export const BUILTIN_KITS: readonly ExamKit[] = [
  { id: 'checkup', name: 'Check-up de rotina', exams: ['Hemograma completo', 'Glicemia de jejum', 'Hemoglobina glicada (HbA1c)', 'Colesterol total', 'HDL colesterol', 'LDL colesterol', 'Triglicerídeos', 'Creatinina', 'Ureia', 'TGO (AST)', 'TGP (ALT)', 'Gama GT', 'TSH', 'Vitamina D (25-OH)', 'Vitamina B12', 'Ferritina', 'Urina tipo 1 (EAS)'] },
  { id: 'lipidico', name: 'Perfil lipídico', exams: ['Colesterol total', 'HDL colesterol', 'LDL colesterol', 'VLDL colesterol', 'Colesterol não-HDL', 'Triglicerídeos'] },
  { id: 'glicemico', name: 'Perfil glicêmico', exams: ['Glicemia de jejum', 'Hemoglobina glicada (HbA1c)', 'Insulina de jejum', 'HOMA-IR'] },
  { id: 'tireoide', name: 'Tireoide', exams: ['TSH', 'T4 livre', 'T3 livre', 'Anti-TPO', 'Antitireoglobulina'] },
  { id: 'renal', name: 'Função renal', exams: ['Creatinina', 'Ureia', 'Ácido úrico', 'Sódio', 'Potássio', 'Urina tipo 1 (EAS)', 'Microalbuminúria (relação albumina/creatinina)'] },
  { id: 'hepatico', name: 'Função hepática', exams: ['TGO (AST)', 'TGP (ALT)', 'Gama GT', 'Fosfatase alcalina', 'Bilirrubinas totais e frações', 'Albumina'] },
  { id: 'ferro', name: 'Anemia e ferro', exams: ['Hemograma completo', 'Reticulócitos', 'Ferro sérico', 'Ferritina', 'Transferrina', 'Saturação de transferrina', 'Vitamina B12', 'Ácido fólico'] },
  { id: 'horm-masc', name: 'Hormonal masculino', exams: ['Testosterona total', 'Testosterona livre', 'SHBG', 'Estradiol', 'LH', 'FSH', 'Prolactina', 'DHEA-S', 'PSA total', 'Hemograma completo'] },
  { id: 'horm-fem', name: 'Hormonal feminino', exams: ['Estradiol', 'Progesterona', 'LH', 'FSH', 'Prolactina', 'Testosterona total', 'SHBG', 'DHEA-S', 'TSH', 'Hormônio antimülleriano'] },
  { id: 'vitaminas', name: 'Vitaminas e minerais', exams: ['Vitamina D (25-OH)', 'Vitamina B12', 'Ácido fólico', 'Ferritina', 'Zinco', 'Magnésio'] },
  // Os três abaixo são ATALHOS DE DIGITAÇÃO, não protocolo: reúnem exames de acompanhamento comuns
  // no Brasil. O médico marca, desfaz e ajusta ao paciente — nada aqui é recomendação do app.
  { id: 'pos-bariatrica', name: 'Pós-bariátrica', exams: ['Hemograma completo', 'Ferro sérico', 'Ferritina', 'Transferrina', 'Saturação de transferrina', 'Vitamina B12', 'Ácido fólico', 'Vitamina D (25-OH)', 'Cálcio total', 'PTH', 'Albumina', 'Proteínas totais e frações', 'Glicemia de jejum', 'Hemoglobina glicada (HbA1c)', 'Colesterol total', 'LDL colesterol', 'HDL colesterol', 'Triglicerídeos', 'TSH', 'Creatinina', 'Urina tipo 1 (EAS)'] },
  { id: 'metabolico-glp1', name: 'Metabólico / GLP-1', exams: ['Glicemia de jejum', 'Hemoglobina glicada (HbA1c)', 'Insulina de jejum', 'HOMA-IR', 'Colesterol total', 'Colesterol não-HDL', 'LDL colesterol', 'HDL colesterol', 'Triglicerídeos', 'Apolipoproteína B', 'TSH', 'Creatinina', 'Ácido úrico', 'Hemograma completo', 'Vitamina D (25-OH)'] },
  { id: 'endoscopia-hpylori', name: 'Endoscopia + H. pylori', exams: ['Endoscopia digestiva alta', 'Pesquisa de H. pylori (teste rápido da urease)'] },
];

/** Chave de comparação: sem acento, sem caixa, espaços únicos. */
export const examKey = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const ALL: readonly { name: string; key: string; group: string }[] = EXAM_GROUPS.flatMap((g) => g.exams.map((name) => ({ name, key: examKey(name), group: g.id })));

/** Nome do catálogo equivalente ao texto (se houver) — evita "tsh" e "TSH" no mesmo pedido. */
export function catalogName(name: string): string {
  const k = examKey(name);
  return ALL.find((e) => e.key === k)?.name ?? name.replace(/\s+/g, ' ').trim();
}

/** Busca por pedaços: "vit d" acha "Vitamina D (25-OH)". Vazio devolve nada (a tela mostra os grupos). */
export function searchExams(query: string, limit = 30): string[] {
  const parts = examKey(query).split(' ').filter(Boolean);
  if (!parts.length) return [];
  const hits = ALL.filter((e) => parts.every((p) => e.key.includes(p)));
  // quem começa pelo termo vem antes
  hits.sort((a, b) => Number(b.key.startsWith(parts[0])) - Number(a.key.startsWith(parts[0])));
  return [...new Set(hits.map((h) => h.name))].slice(0, limit);
}

/** Há um exame igual no catálogo? (para oferecer "Adicionar como texto livre" só quando não há). */
export const inCatalog = (name: string): boolean => ALL.some((e) => e.key === examKey(name));

/** Liga/desliga um exame na seleção, sem repetir (compara sem acento/caixa). */
export function toggleExam(selected: readonly string[], name: string): string[] {
  const k = examKey(name);
  return selected.some((s) => examKey(s) === k) ? selected.filter((s) => examKey(s) !== k) : [...selected, catalogName(name)];
}

/** Soma um kit à seleção, sem repetir e mantendo a ordem de quem já estava. */
export function addKit(selected: readonly string[], kit: Pick<ExamKit, 'exams'>): string[] {
  const have = new Set(selected.map(examKey));
  const out = [...selected];
  for (const e of kit.exams) { const k = examKey(e); if (!have.has(k)) { have.add(k); out.push(catalogName(e)); } }
  return out;
}

/** O kit já está inteiro na seleção? */
export const kitFullySelected = (selected: readonly string[], kit: Pick<ExamKit, 'exams'>): boolean => {
  const have = new Set(selected.map(examKey));
  return kit.exams.length > 0 && kit.exams.every((e) => have.has(examKey(e)));
};

/** Tira um kit da seleção (segundo toque no kit já marcado). */
export function removeKit(selected: readonly string[], kit: Pick<ExamKit, 'exams'>): string[] {
  const drop = new Set(kit.exams.map(examKey));
  return selected.filter((s) => !drop.has(examKey(s)));
}

export type ExamCategory = 'laboratorio' | 'imagem';

/** Dentro do grupo de endoscopia, só o que de fato usa aparelho conta como imagem. */
const SCOPE_RE = /endoscop|colonoscop|sigmoidoscop/i;
/** Texto livre fora do catálogo: nome que claramente descreve exame de imagem ou endoscopia. */
const IMAGE_FREE_RE = /ultrasson|ecocardiograf|eletrocardiogram|\becg\b|mamografia|radiograf|raio-?x|tomograf|ressonancia|densitometr|polissonograf|\bmapa\b|holter|ergometric|ergometrico|bioimpedancia|cintilograf|angiograf|doppler|endoscop|colonoscop|sigmoidoscop|transvaginal|transretal|flebografia|mielografia|artroscopia/i;

/** Onde o exame é realizado: laboratório ou imagem/endoscopia. Decide a separação de guias. */
export function examCategory(name: string): ExamCategory {
  const k = examKey(name);
  const hit = ALL.find((e) => e.key === k);
  if (hit) return hit.group === 'imagem' || (hit.group === 'endoscopia' && SCOPE_RE.test(hit.key)) ? 'imagem' : 'laboratorio';
  return IMAGE_FREE_RE.test(k) ? 'imagem' : 'laboratorio';
}

/** A seleção repartida por guia, na ordem em que o médico marcou. */
export function splitSelection(selected: readonly string[]): { laboratorio: string[]; imagem: string[] } {
  const out = { laboratorio: [] as string[], imagem: [] as string[] };
  for (const s of selected) out[examCategory(s)].push(s);
  return out;
}

/** Seleção organizada pelos grupos do catálogo; o que é texto livre vai em "Outros", no fim. */
export function groupSelection(selected: readonly string[]): { label: string; exams: string[] }[] {
  const out: { label: string; exams: string[] }[] = [];
  const used = new Set<string>();
  for (const g of EXAM_GROUPS) {
    const keys = new Set(g.exams.map(examKey));
    const exams = selected.filter((s) => keys.has(examKey(s)) && !used.has(examKey(s)));
    exams.forEach((e) => used.add(examKey(e)));
    if (exams.length) out.push({ label: g.label, exams });
  }
  const rest = selected.filter((s) => !used.has(examKey(s)));
  if (rest.length) out.push({ label: 'Outros', exams: rest });
  return out;
}
