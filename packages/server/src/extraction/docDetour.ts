/**
 * DESVIO (30/11/26, ideia do dono) — documento que NÃO é exame, mas tem destino útil no app.
 *
 * Problema medido em prod (30/11, 90 dias): 18 envios rejeitados por "não é um exame"; metade era pedido
 * de exame (5) ou receita (4); depois da rejeição, 12 dessas 18 pessoas nunca mais enviaram nada.
 *
 * O que muda: a identificação continua determinística e grátis (classifyDoc, antes da IA). Quando o
 * documento é um dos tipos desviáveis, o app oferece o destino certo e a pessoa CONFIRMA uma lista:
 *   - exam_order     (pedido de exame)      → um lembrete por exame pedido
 *   - booking_ticket (comprovante)          → lembrete da coleta, com preparo/jejum se escrito
 *   - prescription   (receita)              → cadastro dos remédios
 * Cuidado do dado: só entra na lista o que está ESCRITO no documento (checagem por palavra, tolerante a
 * OCR); a IA falhou → lista vazia e o app cai no lembrete genérico. Nunca sugere dose, conduta ou exame.
 */
import type { DetourKind } from './docPatterns';
import { readExamFile, mediaTypeFromRef } from '../utils/storage';

export interface DetourItem { name: string; detail: string }
export interface DetourSuggestion { kind: DetourKind; items: DetourItem[]; date: string; prep: string }

export const DETOUR_MAX_ITEMS = 12;
const NAME_MAX: Record<DetourKind, number> = { exam_order: 90, booking_ticket: 90, prescription: 60 };

const clean = (v: unknown, max: number): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
export const stripAccents = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** O nome tem respaldo no texto do documento? Pelo menos uma palavra de 4+ letras aparece (OCR pode trocar
 *  outras). Sem respaldo = a IA inventou → fora da lista. */
export function isBackedByName(name: string, text: string): boolean {
  const t = ` ${stripAccents(text)} `;
  const words = stripAccents(name).split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
  return words.length === 0 || words.some((w) => t.includes(w));
}

/** " 1. Hemograma  completo " → "Hemograma completo"; tira numeração de lista e rótulos de formulário. */
export function tidyItemName(raw: string): string {
  return clean(raw, 120)
    .replace(/^\d+[.)]\s+/, '')
    .replace(/^[-–•]\s+/, '')
    .replace(/^(exames?\s*[:\-]\s*|procedimentos?\s*[:\-]\s*|item\s*\d*\s*[:\-]\s*)/i, '')
    .replace(/[:\-]\s*$/, '')
    .trim();
}

/** Normaliza a resposta da IA e descarta o que não está escrito no documento. Função pura (testada). */
export function sanitizeDetour(kind: DetourKind, parsed: unknown, text: string): DetourSuggestion {
  const p = parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : {};
  const rawList: any[] = Array.isArray(p.items) ? p.items : Array.isArray(p.exams) ? p.exams : Array.isArray(p.medications) ? p.medications : [];
  const seen = new Set<string>();
  const items: DetourItem[] = [];
  for (const m of rawList) {
    const name = tidyItemName(m?.name ?? m?.exam ?? '').slice(0, NAME_MAX[kind]);
    const key = stripAccents(name);
    if (name.length < 3 || !isBackedByName(name, text) || seen.has(key)) continue;
    seen.add(key);
    items.push({ name, detail: kind === 'prescription' ? clean(m?.dosage ?? m?.detail, 40) : '' });
    if (items.length >= DETOUR_MAX_ITEMS) break;
  }
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(p.date ?? '')) && !Number.isNaN(Date.parse(String(p.date))) ? String(p.date) : '';
  return { kind, items, date, prep: kind === 'prescription' ? '' : clean(p.prep, 160) };
}

const PRESCRIPTION_SYS = [
  'Você extrai NOMES DE MEDICAMENTOS de receitas e prescrições médicas (texto em português, pode ter erros de OCR).',
  'Devolva SEMPRE JSON: {"items":[{"name":"...","dosage":"..."}]}.',
  '"name" = o nome do medicamento EXATAMENTE como está escrito no documento (não troque por genérico);',
  '"dosage" = a dose escrita (ex.: "50 mcg"), sem a posologia; senão string vazia;',
  'ignore posologia, médico, CRM, data, farmácia e qualquer coisa que não seja medicamento;',
  'sem medicamentos no documento → {"items":[]}; NUNCA invente um medicamento que não esteja escrito.',
].join(' ');
const ORDER_SYS = [
  'Você lê pedidos de exame e comprovantes de agendamento de laboratórios (texto em português, pode ter erros de OCR).',
  'Devolva SEMPRE JSON: {"items":[{"name":"..."}],"date":"AAAA-MM-DD","prep":"..."}.',
  '"name" = o nome de CADA exame solicitado, exatamente como está escrito (um item por exame);',
  '"date" = a data da coleta ou do agendamento, SOMENTE se o documento disser; senão string vazia;',
  '"prep" = preparo ou jejum em 1 frase curta, somente se estiver escrito; senão string vazia;',
  'ignore hipótese diagnóstica, médico, CRM, convênio, senhas e códigos;',
  'sem exames → {"items":[],"date":"","prep":""}; NUNCA invente exame, data ou preparo.',
].join(' ');

/** Lê o documento guardado e devolve a lista sugerida. Falha (IA fora, arquivo ilegível) → lista vazia. */
export async function suggestDetour(kind: DetourKind, text: string): Promise<DetourSuggestion> {
  const empty: DetourSuggestion = { kind, items: [], date: '', prep: '' };
  const t = (text || '').trim();
  if (t.length < 15) return empty;
  try {
    const { getLlm, getModel } = await import('../llm');
    const { extractJsonObject } = await import('../utils/json');
    const r = await getLlm().complete({
      model: getModel(), maxTokens: 700,
      system: kind === 'prescription' ? PRESCRIPTION_SYS : ORDER_SYS,
      messages: [{ role: 'user', content: `Texto do documento (leitura automática):\n${t.slice(0, 5000)}` }],
    });
    return sanitizeDetour(kind, extractJsonObject(r.text), t);
  } catch {
    return empty;
  }
}

/** Texto do arquivo já guardado do exame: PDF → texto nativo (OCR da página se for foto salva como PDF);
 *  imagem → OCR. Mesmo caminho do pre-check do pipeline, repetido aqui para não guardar o texto no banco. */
export async function textFromExamFile(filePath: string): Promise<string> {
  const buffer = await readExamFile(filePath);
  if (mediaTypeFromRef(filePath) === 'application/pdf') {
    const { readPdf } = await import('./pdfutil');
    let text = (await readPdf(buffer)).text;
    if (text.trim().length < 50) {
      try {
        const ocr = await (await import('./ocrPdf')).ocrPdfPages(buffer);
        if (ocr.trim().length > 50) text = ocr;
      } catch { /* fica com o texto que tem */ }
    }
    return text;
  }
  try { return await (await import('./imageToText')).imageToText(buffer); } catch { return ''; }
}

export const DETOUR_LABEL: Record<DetourKind, string> = {
  exam_order: 'pedido de exame',
  booking_ticket: 'comprovante de agendamento',
  prescription: 'receita',
};
