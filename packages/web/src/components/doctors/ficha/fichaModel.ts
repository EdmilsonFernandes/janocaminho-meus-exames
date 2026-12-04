/**
 * FICHA DA CONSULTA — regras puras (28/11/26).
 *
 * Decidido com o painel de médicos (MFC, endocrino, cardio — "30 consultas por dia"):
 *  - nada de escore inventado pelo app; vermelho SÓ para alergia e interação confirmada
 *    por exame (ex.: K alto em uso de Losartana + Espironolactona) — o resto é âmbar/neutro;
 *  - todo valor com data; mais de 90 dias = "desatualizado";
 *  - TFGe calculada (CKD-EPI 2021, sem raça) ao lado da creatinina, com a fonte escrita;
 *  - marcadores agrupados por eixo clínico (não alfabético);
 *  - "Copiar resumo": texto pronto para colar no prontuário da clínica — determinístico,
 *    sem IA, só o que o paciente compartilhou.
 * Linguagem: o app descreve dados; a conduta é do médico (nada de "suspender", "diagnóstico").
 */

export type Sex = 'male' | 'female' | null | undefined;

const norm = (s: string) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();

/* ── datas ─────────────────────────────────────────────────────────────────────── */

export const daysSince = (iso?: string | null, now = Date.now()): number | null => {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 86400000)) : null;
};

/** "hoje" · "há 9 dias" · "há 4 meses" · "há 1 ano" */
export const ago = (iso?: string | null, now = Date.now()): string => {
  const d = daysSince(iso, now);
  if (d == null) return '';
  if (d === 0) return 'hoje';
  if (d === 1) return 'ontem';
  if (d < 30) return `há ${d} dias`;
  const m = Math.floor(d / 30.4);
  if (m < 12) return m <= 1 ? 'há 1 mês' : `há ${m} meses`;
  const y = Math.floor(m / 12);
  return y === 1 ? 'há 1 ano' : `há ${y} anos`;
};

export const STALE_DAYS = 90;
export const isStale = (iso?: string | null, now = Date.now()) => (daysSince(iso, now) ?? 0) > STALE_DAYS;

export const fmtDate = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '');

/** 8.1 → "8,1" · 162 → "162" · 1.42 → "1,42" */
export const fmtNum = (v: number | null | undefined): string => {
  if (v == null || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
  return Number(v.toFixed(digits)).toLocaleString('pt-BR', { maximumFractionDigits: digits });
};

/* ── perfil ────────────────────────────────────────────────────────────────────── */

/** Texto livre do perfil clínico → chips curtos ("Hipertensão, diabetes tipo 2; ex-tabagista"). */
export const parseConditions = (profile?: string | null): string[] => {
  if (!profile) return [];
  const parts = profile.split(/[,;\n•]+|\s+e\s+(?=[a-záéíóúâêôãõç])/i).map((s) => s.trim().replace(/\.$/, '')).filter((s) => s.length >= 2);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const k = norm(p);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(p.charAt(0).toUpperCase() + p.slice(1));
  }
  return out;
};

export interface AllergyInfo {
  has: boolean;
  text: string;
  /** O paciente NEGOU alergia em palavras ("não tenho", "nenhuma", "nega", "não tenho conhecimento…"). */
  denied: boolean;
}

// Campo vazio ou "não sei" sozinho: não é informação.
const ALLERGY_NO_INFO = /^(-+|n\/?a|ni|nao informad[oa]s?|sem informacao|nao sei( dizer| informar| ao certo)?|desconhec[oa]s?)$/;

/** Palavras que SÓ negam alergia de forma genérica ("nega alergias medicamentosas", "não tenho alergia a
 *  nenhum remédio"). Qualquer palavra fora desta lista (um alérgeno, "tolero", "reação"...) faz o texto
 *  valer como alergia informada — na dúvida, a Ficha mostra o que o paciente escreveu. Por isso aqui é
 *  uma lista do que PODE aparecer numa negação, e não uma lista de exceções: ninguém precisa lembrar
 *  de todos os alérgenos. Só substantivos/verbos da negação entram: nunca nome de remédio ou alimento. */
const DENIAL_START = new Set(['nega', 'nao', 'sem', 'nenhum', 'nenhuma', 'desconheco', 'desconhece', 'nkda', 'nka', 'nunca']);
const DENIAL_WORDS = new Set([...DENIAL_START, 'tenho', 'possuo', 'sei', 'conheco', 'ha', 'apresenta', 'apresento', 'refere', 'refiro', 'alergia', 'alergias', 'alergico', 'alergica',
  'alergicos', 'alergicas', 'conhecida', 'conhecidas', 'conhecimento', 'medicamentosa', 'medicamentosas', 'alimentar', 'alimentares', 'a', 'de', 'e', 'ou', 'nem', 'medicamento', 'medicamentos',
  'remedio', 'remedios', 'alimento', 'alimentos', 'nada', 'que', 'eu', 'saiba', 'informada', 'informadas', 'ate', 'o', 'momento', 'qualquer', 'tipo', 'sou', 'tive']);
export const isGenericDenial = (bare: string): boolean => {
  const words = bare.replace(/[.,;:!()]/g, ' ').split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= 14 && DENIAL_START.has(words[0]) && words.every((w) => DENIAL_WORDS.has(w));
};

/** Alergia em texto livre do paciente → limpo para a linha da ficha.
 *  Três saídas, porque são três situações clínicas diferentes (04/12/26):
 *   · declarada → `has: true` (alerta vermelho);
 *   · NEGADA pelo paciente ("Não tenho conhecimento de alergias", "Nenhuma", "Nega") → `denied: true`
 *     (antes entrava no vermelho como se fosse uma alergia chamada "Não tenho conhecimento…");
 *   · não informada → nenhum dos dois, e a ficha pede a confirmação (nunca parece "sem alergia").
 *  Negação com ressalva ("nenhuma, exceto dipirona") tem palavra fora da lista: continua sendo alergia
 *  declarada, e o médico lê o texto inteiro.
 *  Tira o "Sim," / "Alergia a" do começo e junta quebras de linha com vírgula. */
export const parseAllergy = (raw?: string | null): AllergyInfo => {
  const t = (raw || '').replace(/\s*[\r\n]+\s*/g, ', ').replace(/\s+/g, ' ').trim();
  const bare = t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[.!]+$/, '').trim();
  if (!bare || ALLERGY_NO_INFO.test(bare)) return { has: false, text: '', denied: false };
  if (isGenericDenial(bare)) return { has: false, text: '', denied: true };
  const text = t.replace(/^(sim[,:;.\s-]*)/i, '').replace(/^(tenho\s+)?alergias?\s+(a|ao|à|aos|às|de)\s+/i, '').trim();
  return { has: true, text: text ? text.charAt(0).toUpperCase() + text.slice(1) : t, denied: false };
};

export const bmi = (weightKg?: number | null, heightCm?: number | null): number | null =>
  weightKg && heightCm && heightCm > 80 ? weightKg / ((heightCm / 100) ** 2) : null;

/** Ausência de informação ≠ ausência de alergia: quem não informou vê este aviso (âmbar). */
export const ALLERGY_UNREPORTED = 'Alergias não informadas — confirmar';
/** O paciente negou alergia: verde discreto, com "conhecidas" (é o que ELE informou, não um atestado). */
export const ALLERGY_DENIED = 'Sem alergias conhecidas';

/* ── TFGe (CKD-EPI 2021, sem coeficiente de raça) ──────────────────────────────── */

export const egfrCkdEpi2021 = (creatinineMgDl: number | null | undefined, age: number | null | undefined, sex: Sex): number | null => {
  if (!creatinineMgDl || creatinineMgDl <= 0 || !age || age < 18 || (sex !== 'male' && sex !== 'female')) return null;
  const female = sex === 'female';
  const k = female ? 0.7 : 0.9;
  const a = female ? -0.241 : -0.302;
  const r = creatinineMgDl / k;
  const v = 142 * Math.min(r, 1) ** a * Math.max(r, 1) ** -1.2 * 0.9938 ** age * (female ? 1.012 : 1);
  return Math.round(v);
};

/** Creatinina em mg/dL (unidade da fórmula). Laboratório brasileiro reporta mg/dL; µmol/L (SI) é
 *  convertido. Unidade ausente = mg/dL (padrão nacional). Outra unidade → null: não chuta escala. */
export const creatinineMgDl = (value: number | null | undefined, unit?: string | null): number | null => {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  const u = (unit || '').toLowerCase().replace(/\s+/g, '');
  if (!u || /mg\/?dl/.test(u)) return value;
  if (/(µ|μ|u)mol\/?l/.test(u)) return value / 88.4;
  return null;
};

export interface CreatinineInput { valueNumeric?: number | null; unit?: string | null; performedAt?: string | null }
export type EgfrInfo =
  | { status: 'ok'; value: number; creatMgDl: number }
  | { status: 'low'; value: number; creatMgDl: number }
  | { status: 'not_calculable'; value: null; reason: string };

/** TFGe para TODA creatinina (normal ou alterada): creatinina "normal" de laboratório em idoso já
 *  dá TFGe < 60 (DRC 3a mínima pelo KDIGO). `< 60` = 'low' (destaque âmbar, nunca vermelho).
 *  Sem creatinina → null (nada a mostrar). Sem data de nascimento/sexo no cadastro, menor de 18
 *  ou unidade desconhecida → 'not_calculable' com o motivo — o app nunca inventa número. */
export const egfrInfo = (creat?: CreatinineInput | null, age?: number | null, sex?: Sex): EgfrInfo | null => {
  if (!creat || creat.valueNumeric == null) return null;
  const creatMgDl = creatinineMgDl(creat.valueNumeric, creat.unit);
  if (creatMgDl == null) return { status: 'not_calculable', value: null, reason: `unidade da creatinina (${creat.unit?.trim() || 'não informada'}) não reconhecida` };
  const value = egfrCkdEpi2021(creatMgDl, age, sex);
  if (value == null) {
    const reason = age == null ? 'cadastro do paciente sem data de nascimento' : age < 18 ? 'a fórmula vale para adultos (18+)' : 'cadastro do paciente sem sexo';
    return { status: 'not_calculable', value: null, reason };
  }
  return value < 60 ? { status: 'low', value, creatMgDl } : { status: 'ok', value, creatMgDl };
};

/* ── mudanças: o que pede atenção × o que melhorou ─────────────────────────────── */

export interface ChangeRow {
  name: string; nameCanonical?: string | null; direction?: string | null;
  prev?: number | null; prevText?: string | null; last?: number | null; lastText?: string | null;
  unit?: string | null; examId?: string | null; performedAt?: string | null;
}
export const isImprovement = (direction?: string | null): boolean => direction === 'melhorou' || direction === 'normalizou';

/** "Desde a sua última anotação" em dois grupos. A vitória do tratamento (LDL que normalizou) não
 *  pode sumir entre as pioras — e o que melhorou mas segue fora da faixa fica em `attention`
 *  (continua sendo achado atual), sem repetir em `improved`. */
export const groupChanges = (topIssues?: ChangeRow[] | null, improved?: ChangeRow[] | null): { attention: ChangeRow[]; improved: ChangeRow[] } => {
  const hasValue = (c: ChangeRow) => c?.last != null || c?.lastText != null;
  const key = (c: ChangeRow) => norm(String(c?.nameCanonical || c?.name || ''));
  const better = (improved ?? []).filter((c) => hasValue(c));
  const betterKeys = new Set(better.map(key));
  const attention = (topIssues ?? []).filter((c) => hasValue(c) && !betterKeys.has(key(c)));
  return { attention, improved: better };
};

/* ── eixos clínicos ────────────────────────────────────────────────────────────── */

export const AXES = [
  { key: 'glic', label: 'Glicêmico', re: /GLICAD|A1C|GLICOSE|GLICEMIA|INSULINA|HOMA|PEPTIDEO C/ },
  { key: 'renal', label: 'Rim e eletrólitos', re: /CREATININ|UREIA|POTASSIO|SODIO|MICROALBUMIN|ALBUMINURIA|TFG|FILTRACAO|ACIDO URICO|MAGNESIO|CALCIO/ },
  { key: 'lip', label: 'Lipídios', re: /COLESTEROL|LDL|HDL|TRIGLICER|APOLIPO|LIPOPROTEINA/ },
  { key: 'tir', label: 'Tireoide', re: /TSH|T4|T3|TIREO|TPO/ },
  { key: 'hep', label: 'Fígado', re: /TGO|TGP|AST|ALT|GAMA|GGT|BILIRRUB|FOSFATASE/ },
  { key: 'hemo', label: 'Sangue', re: /HEMOGLOBINA$|HEMATOCRIT|HEMACIA|ERITRO|LEUCO|PLAQUET|FERRITIN|FERRO|VCM|HCM|B12|FOLATO|INR|TAP/ },
  { key: 'horm', label: 'Hormônios', re: /TESTOSTERON|ESTRADIOL|PROLACTIN|LH|FSH|CORTISOL|DHEA|SHBG|PROGESTERON/ },
  { key: 'vit', label: 'Vitaminas', re: /VITAMINA|25.?OH/ },
] as const;
export type AxisKey = (typeof AXES)[number]['key'] | 'outros';

export const axisOf = (name: string): { key: AxisKey; label: string } => {
  const n = norm(name);
  // HbA1c antes de "HEMOGLOBINA" do hemograma
  for (const a of AXES) if (a.re.test(n)) return { key: a.key, label: a.label };
  return { key: 'outros', label: 'Outros' };
};

/** Nome amigável e curto (o laudo vem em CAIXA ALTA). */
const NICE: [RegExp, string][] = [
  [/HEMOGLOBINA GLICADA|HBA1C|A1C/, 'HbA1c'],
  [/^GLICOSE|GLICEMIA DE JEJUM/, 'Glicemia de jejum'],
  [/COLESTEROL LDL|^LDL/, 'LDL'],
  [/COLESTEROL HDL|^HDL/, 'HDL'],
  [/NAO.?HDL/, 'Não-HDL'],
  [/COLESTEROL TOTAL/, 'Colesterol total'],
  [/TRIGLICER/, 'Triglicerídeos'],
  [/CREATININ/, 'Creatinina'],
  [/POTASSIO/, 'Potássio'],
  [/SODIO/, 'Sódio'],
  [/^TSH/, 'TSH'],
  [/T4 LIVRE/, 'T4 livre'],
  [/VITAMINA D|25.?OH/, 'Vitamina D'],
  [/VITAMINA B12/, 'Vitamina B12'],
  [/HEMATOCRIT/, 'Hematócrito'],
  [/^HEMOGLOBINA$/, 'Hemoglobina'],
  [/FERRITIN/, 'Ferritina'],
  [/MICROALBUMIN/, 'Microalbuminúria'],
  [/ACIDO URICO/, 'Ácido úrico'],
];
export const niceName = (name: string): string => {
  const n = norm(name);
  for (const [re, label] of NICE) if (re.test(n)) return label;
  const s = name.toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/* ── interação × exame ─────────────────────────────────────────────────────────── */

/** Qual exame confirma o risco de cada interação (pela descrição do efeito). */
const EFFECT_TO_MARKER: [RegExp, RegExp][] = [
  [/HIPERCALEM|POTASSIO ALTO|HIPERPOTASS/, /POTASSIO/],
  [/HIPOCALEM|POTASSIO BAIXO/, /POTASSIO/],
  [/HIPOGLIC/, /GLICOSE|GLICAD/],
  [/SANGRAMENTO|HEMORRAG|INR|ANTICOAG/, /INR|TAP|PLAQUET/],
  [/NEFRO|RENAL|RIM|CREATININ/, /CREATININ/],
  [/HIPONATREM|SODIO/, /SODIO/],
  [/MIOPATIA|RABDOMI|CK\b|CPK/, /CPK|CK\b|CREATINOFOSFOQUINASE/],
  [/HEPAT|FIGADO|TRANSAMIN/, /TGO|TGP|AST|ALT/],
];

export interface InteractionHit { drugA: string; drugB: string; severity?: string; effect?: string; recommendation?: string }
export interface MarkerNow { name: string; value: number | null; valueText?: string | null; unit?: string | null; at?: string | null; abnormal: boolean; prev?: number | null }

export interface SafetyLine { level: 'red' | 'amber'; title: string; detail: string }

/** Interação vira VERMELHO só quando o exame ligado ao efeito está fora da faixa agora. */
export const linkInteractions = (hits: InteractionHit[], markers: MarkerNow[]): SafetyLine[] =>
  hits.map((h) => {
    const eff = norm(`${h.effect ?? ''} ${h.recommendation ?? ''}`);
    const pair = EFFECT_TO_MARKER.find(([e]) => e.test(eff));
    const m = pair ? markers.find((x) => pair[1].test(norm(x.name))) : undefined;
    const drugs = `${h.drugA} + ${h.drugB}`;
    if (m && m.abnormal) {
      const prev = m.prev != null ? ` (era ${fmtNum(m.prev)})` : '';
      return { level: 'red' as const, title: `${niceName(m.name)} ${m.value != null ? fmtNum(m.value) : m.valueText ?? ''}${m.unit ? ' ' + m.unit : ''}${prev} em uso de ${drugs}`, detail: `${h.effect ?? 'Interação registrada'} — avaliar.` };
    }
    return { level: 'amber' as const, title: `Interação: ${drugs}`, detail: `${h.effect ?? ''}${m ? ` ${niceName(m.name)} na faixa (${fmtNum(m.value)}${m.unit ? ' ' + m.unit : ''}).` : ''}`.trim() };
  }).sort((a, b) => (a.level === b.level ? 0 : a.level === 'red' ? -1 : 1));

/* ── pressão arterial domiciliar ───────────────────────────────────────────────── */

export interface BpReading { systolic: number; diastolic: number; at: string }
export const bpSummary = (rows: BpReading[] | null | undefined) => {
  const r = (rows ?? []).filter((x) => x.systolic > 0 && x.diastolic > 0).slice(0, 7);
  if (!r.length) return null;
  const s = Math.round(r.reduce((t, x) => t + x.systolic, 0) / r.length);
  const d = Math.round(r.reduce((t, x) => t + x.diastolic, 0) / r.length);
  const above = r.filter((x) => x.systolic >= 135 || x.diastolic >= 85).length;
  return { systolic: s, diastolic: d, n: r.length, above, lastAt: r[0].at, elevated: s >= 135 || d >= 85 };
};

/* ── resumo para colar ─────────────────────────────────────────────────────────── */

export interface SummaryInput {
  name: string; age?: number | null; sex?: Sex; convenio?: string | null;
  allergy?: string | null;
  /** O paciente negou alergia em palavras (o resumo diz isso, em vez de "não informadas"). */
  allergyDenied?: boolean; conditions?: string[];
  meds?: { name: string; dosage?: string | null; frequency?: string | null }[];
  safety?: SafetyLine[];
  changes?: { name: string; prev: number | null; last: number | null; unit?: string | null }[];
  changesSince?: string | null;
  /** O que melhorou/normalizou no mesmo período (03/12/26) — linha "Melhorou:" no resumo. */
  improved?: { name: string; prev: number | null; last: number | null; unit?: string | null }[];
  abnormalNow?: MarkerNow[];
  egfr?: number | null;
  /** Data da creatinina que gerou a TFGe — todo dado de saúde diz de quando é. */
  egfrAt?: string | null;
  bp?: ReturnType<typeof bpSummary>;
  weightKg?: number | null; bmi?: number | null; weightDelta?: number | null;
  pending?: string[];
}

export const buildCopySummary = (s: SummaryInput): string => {
  const L: string[] = [];
  const sexL = s.sex === 'male' ? 'M' : s.sex === 'female' ? 'F' : '';
  L.push([s.name, s.age != null ? `${s.age}a` : '', sexL, s.convenio || ''].filter(Boolean).join(', ') + '.');
  if (s.conditions?.length) L.push(`Condições: ${s.conditions.join(', ')}.`);
  L.push(`Alergias: ${s.allergy ? s.allergy : s.allergyDenied ? 'sem alergias conhecidas (informado pelo paciente)' : 'não informadas pelo paciente (confirmar)'}.`);
  if (s.meds?.length) L.push(`Medicações em uso: ${s.meds.map((m) => [m.name, m.frequency].filter(Boolean).join(' ')).join('; ')}.`);
  for (const x of s.safety ?? []) L.push(`${x.level === 'red' ? 'Atenção' : 'Obs.'}: ${x.title}.`);
  if (s.changes?.length) L.push(`${s.changesSince ? `Desde ${fmtDate(s.changesSince)}` : 'Últimos exames'}: ${s.changes.map((c) => `${niceName(c.name)} ${fmtNum(c.prev)}→${fmtNum(c.last)}${c.unit ? ' ' + c.unit : ''}`).join('; ')}.`);
  if (s.improved?.length) L.push(`Melhorou: ${s.improved.map((c) => `${niceName(c.name)} ${fmtNum(c.prev)}→${fmtNum(c.last)}${c.unit ? ' ' + c.unit : ''}`).join('; ')}.`);
  const extra = (s.abnormalNow ?? []).filter((m) => !(s.changes ?? []).some((c) => norm(niceName(c.name)) === norm(niceName(m.name))));
  if (extra.length) L.push(`Fora da faixa: ${extra.map((m) => `${niceName(m.name)} ${m.value != null ? fmtNum(m.value) : m.valueText ?? ''}${m.unit ? ' ' + m.unit : ''}${m.at ? ` (${fmtDate(m.at)})` : ''}`).join('; ')}.`);
  if (s.egfr != null) L.push(`TFGe ${s.egfr} mL/min/1,73m² (CKD-EPI 2021${s.egfrAt ? `, creatinina de ${fmtDate(s.egfrAt)}` : ''}).`);
  if (s.bp) L.push(`PA domiciliar: média ${s.bp.systolic}/${s.bp.diastolic} mmHg (${s.bp.n} medidas${s.bp.above ? `, ${s.bp.above} ≥135/85` : ''}).`);
  if (s.weightKg) L.push(`Peso ${fmtNum(s.weightKg)} kg${s.bmi ? ` (IMC ${fmtNum(s.bmi)})` : ''}${s.weightDelta ? `, ${s.weightDelta > 0 ? '+' : ''}${fmtNum(s.weightDelta)} kg` : ''}.`);
  if (s.pending?.length) L.push(`A pedir: ${s.pending.join(', ')}.`);
  L.push('Fonte: dados compartilhados pelo paciente no Dr. Exame (valores extraídos de laudo — conferir o original).');
  return L.join('\n');
};

/* ── rascunho de IA (co-piloto SOAP / plano) ───────────────────────────────────── */

/** Marca da Res. CFM 2.454/2026 (art. 4º, V: registrar no prontuário o uso de IA como apoio).
 *  Mesma string do servidor (`utils/aiFooter.ts`) — os dois lados reconhecem o carimbo um do outro. */
export const AI_DISCLOSURE_MARK = 'Res. CFM 2.454/2026';

/** Aviso fixo acima de qualquer rascunho de IA: é rascunho, o médico revisa, a conduta é dele. */
export const AI_DRAFT_NOTICE = 'Rascunho gerado por IA a partir dos dados compartilhados pelo paciente. Revise e edite antes de usar: a avaliação e a conduta são exclusivamente do médico (Res. CFM 2.454/2026).';

const AI_FOOTER =
  '\n\n---\n' +
  '> 📋 Documento elaborado com apoio de ferramenta de IA (Dr. Exame), revisado e validado ' +
  `pelo médico responsável (${AI_DISCLOSURE_MARK}). A decisão clínica é do médico.`;

/** Garante o carimbo no texto que vai para o prontuário (Copiar / Salvar na anotação). Idempotente.
 *  O servidor já carimba o SOAP; o plano de acompanhamento ainda não — por isso o lado do app. */
export const ensureAiFooter = (text: string): string =>
  !text.trim() || text.includes(AI_DISCLOSURE_MARK) ? text : text.trimEnd() + AI_FOOTER;

/** Erro da geração em linguagem do médico: cota do plano grátis (402), permissão, sem exames, rede. */
export const draftErrorMessage = (status: number, body?: { message?: string; error?: string } | null): string => {
  if (status === 402) return `${body?.message ?? 'Você usou suas gerações grátis deste mês.'} Para continuar, assine o Dr. Exame Pro no painel lateral — SOAP e planos ilimitados.`;
  if (status === 403) return 'Sem permissão para este paciente — o compartilhamento pode ter expirado.';
  if (status === 409) return body?.message ?? 'Gere a leitura de risco do paciente antes de pedir o plano de acompanhamento.';
  if (status === 400) return body?.message ?? 'Sem dados suficientes para gerar o rascunho agora.';
  if (status === 404) return 'Paciente não encontrado.';
  return 'Não foi possível gerar agora. Tente de novo em instantes.';
}

/**
 * Texto de RECUSA da IA ("não posso montar um plano de conduta…", "procure um médico") nunca entra
 * no rascunho que o médico edita e salva como anotação (04/12/26). O servidor já filtra; isto é a
 * segunda trava, para servidor antigo. Função pura: olha só o começo do texto.
 */
export function isAiRefusal(text: string | null | undefined): boolean {
  const head = String(text ?? '').replace(/[#*_>`\s]+/g, ' ').trim().slice(0, 260).toLowerCase();
  if (!head) return false;
  return /(n[aã]o posso (montar|gerar|sugerir|fazer|escrever|criar|recomendar|indicar)|n[aã]o sou (um )?m[eé]dico|como (uma )?(ia|intelig[eê]ncia artificial)|n[aã]o tenho autoriza|n[aã]o estou autoriz|procure (um|um médico|um profissional)|orienta[cç][aã]o m[eé]dica|debate com o (seu )?m[eé]dico|ferramenta educativa)/.test(head)
    && !/res\. cfm 2\.454/.test(head);
}

/* ── briefing da consulta (30 segundos) ───────────────────────────────────────── */

export type BriefingTone = 'ok' | 'warn' | 'ask' | 'none';
export interface BriefingBullet { tone: BriefingTone; title: string; text: string; /** Aba que abre ao tocar (opcional). */ tab?: string | null }

export interface BriefingInput {
  /** O que melhorou / normalizou desde a última anotação (pre.improved). */
  improved?: readonly ChangeRow[] | null;
  /** Quantos valores estão fora da faixa no resultado mais recente. */
  abnormalNow?: number;
  /** Nomes (já legíveis) dos valores fora da faixa agora. */
  abnormalNames?: readonly string[];
  /** Assuntos das perguntas abertas do paciente. */
  openQuestions?: readonly { subject?: string | null }[];
  lastExamAt?: string | null;
  examsCount?: number;
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const valText = (v: number | null | undefined, t?: string | null) => (v != null ? fmtNum(v) : t ?? '—');

/**
 * Três frases do que importa na consulta, só com dado compartilhado (sem IA, sem chute):
 *  1. o que melhorou ou normalizou; 2. o que pede atenção agora; 3. as dúvidas do paciente.
 * Cada frase diz de quando é o dado. Função pura, testada em briefing (fichaModel.test.ts).
 */
export function buildBriefing(i: BriefingInput): BriefingBullet[] {
  const up = (i.improved ?? []).filter((c) => c && (c.last != null || c.lastText != null)).slice(0, 3);
  const improved: BriefingBullet = up.length
    ? {
        tone: 'ok',
        title: up.every((c) => c.direction === 'normalizou') ? 'Normalizou' : 'Melhorou',
        text: up.map((c) => `${niceName(c.name)} ${valText(c.prev, c.prevText)} → ${valText(c.last, c.lastText)}${c.unit ? ` ${c.unit}` : ''}`).join(' · '),
      }
    : { tone: 'none', title: 'Sem melhora para registrar', text: (i.examsCount ?? 0) < 2 ? 'Primeiro exame compartilhado: ainda não há outro para comparar.' : 'Nenhum valor voltou à faixa desde a última anotação.' };

  const n = i.abnormalNow ?? 0;
  const names = (i.abnormalNames ?? []).slice(0, 3);
  const attention: BriefingBullet = n > 0
    ? {
        tone: 'warn', tab: 'alterados',
        title: `${n} ${n === 1 ? 'valor fora da faixa' : 'valores fora da faixa'} agora`,
        text: `${names.join(', ')}${n > names.length ? ` e mais ${n - names.length}` : ''}${i.lastExamAt ? ` · exame de ${fmtDate(i.lastExamAt)}` : ''}`,
      }
    : {
        tone: 'ok', tab: 'alterados',
        title: 'Nada fora da faixa agora',
        text: i.lastExamAt ? `Os marcadores do exame de ${fmtDate(i.lastExamAt)} estão na faixa de referência.` : 'Este paciente ainda não compartilhou exame.',
      };

  const qs = (i.openQuestions ?? []).map((q) => String(q?.subject ?? '').trim()).filter(Boolean);
  const ask: BriefingBullet = qs.length
    ? { tone: 'ask', tab: 'questions', title: `${qs.length} ${qs.length === 1 ? 'dúvida aberta' : 'dúvidas abertas'}`, text: qs.slice(0, 2).map((s) => `“${cut(s, 70)}”`).join(' · ') }
    : { tone: 'none', title: 'Nenhuma dúvida em aberto', text: 'O paciente não está esperando resposta.' };

  return [improved, attention, ask];
};
