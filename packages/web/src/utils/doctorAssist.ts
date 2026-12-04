/**
 * "Assistente da consulta" do médico (04/12/26) — contrato da resposta de
 * `POST/GET /doctor/patients/:id/assist`. Quem monta o contrato é o servidor
 * (`analysis/doctor-assist.ts`, saída em JSON validada); aqui ficam o tipo e a normalização
 * defensiva do que chega: a ficha nunca quebra com um payload inesperado.
 *
 * Limite que vale nos dois lados: a IA nunca sugere medicamento. Ela devolve, no máximo, três
 * frases de briefing, uma releitura de marcador (com o motivo) e EXAMES que vale considerar —
 * tudo rascunho, sempre desmarcado, para o médico validar (Res. CFM 2.454/2026).
 */

export type OverrideStatus = 'meta_atingida' | 'melhora' | 'atencao';

export interface BiomarkerOverride { name: string; status: OverrideStatus; reason: string }
export interface AssistExam { name: string; reason: string }

export interface DoctorAssist {
  /** `ia` = texto gerado pelo modelo; `regras` = a IA falhou/recusou e veio o determinístico. */
  source: 'ia' | 'regras';
  briefing30s: string[];
  biomarkerOverrides: BiomarkerOverride[];
  suggestions: { clinicalJustification: string; exams: AssistExam[] };
  generatedAt: string | null;
  modelUsed: string | null;
}

export const ASSIST_MAX_BRIEFING = 3;
export const ASSIST_MAX_EXAMS = 8;
const OVERRIDE_STATUS: readonly OverrideStatus[] = ['meta_atingida', 'melhora', 'atencao'];

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Payload do servidor → objeto que a tela usa. Forma inesperada → null (a ficha segue sem síntese). */
export function normalizeAssist(d: unknown): DoctorAssist | null {
  if (!d || typeof d !== 'object') return null;
  const o = d as Record<string, unknown>;
  const source: DoctorAssist['source'] = o.source === 'ia' ? 'ia' : 'regras';
  const briefing30s = (Array.isArray(o.briefing30s) ? o.briefing30s : []).map((s) => str(s, 220)).filter(Boolean).slice(0, ASSIST_MAX_BRIEFING);
  const biomarkerOverrides = (Array.isArray(o.biomarkerOverrides) ? o.biomarkerOverrides : [])
    .map((x) => {
      const r = (x ?? {}) as Record<string, unknown>;
      const status = OVERRIDE_STATUS.find((s) => s === r.status);
      const name = str(r.name, 80);
      return name && status ? { name, status, reason: str(r.reason, 160) } : null;
    })
    .filter((x): x is BiomarkerOverride => x !== null)
    .slice(0, 12);
  const sugg = (o.suggestions ?? {}) as Record<string, unknown>;
  const exams = (Array.isArray(sugg.exams) ? sugg.exams : [])
    .map((x) => {
      const r = (x ?? {}) as Record<string, unknown>;
      const name = str(r.name, 120);
      return name ? { name, reason: str(r.reason, 120) } : null;
    })
    .filter((x): x is AssistExam => x !== null)
    .slice(0, ASSIST_MAX_EXAMS);
  if (!briefing30s.length && !exams.length && !biomarkerOverrides.length) return null;
  return {
    source,
    briefing30s,
    biomarkerOverrides,
    suggestions: { clinicalJustification: str(sugg.clinicalJustification, 400), exams },
    generatedAt: str(o.generatedAt, 40) || null,
    modelUsed: str(o.modelUsed, 80) || null,
  };
}

/** Releitura de um marcador vinda da IA (para a ficha mostrar o motivo ao lado do valor). */
export function overrideFor(a: DoctorAssist | null | undefined, nameCanonical: string | null | undefined, name?: string | null): BiomarkerOverride | null {
  if (!a?.biomarkerOverrides?.length) return null;
  const key = (s: string | null | undefined) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
  const want = [key(nameCanonical), key(name)].filter(Boolean);
  if (!want.length) return null;
  return a.biomarkerOverrides.find((o) => want.includes(key(o.name)) || want.some((w) => w.includes(key(o.name)) && key(o.name).length >= 4)) ?? null;
}

export const OVERRIDE_LABEL: Record<OverrideStatus, string> = { meta_atingida: 'Meta atingida', melhora: 'Melhorou', atencao: 'Atenção' };
