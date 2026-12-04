/**
 * Documento do médico em papel timbrado (04/12/26): pedido de exames e receita.
 * Lógica pura (monta o HTML de uma folha A4), testada em clinicDoc.test.ts.
 *
 * O documento sai LIMPO: timbrado do consultório, paciente, data, a lista e o espaço de assinatura e
 * carimbo. Nada do app (marca, aviso, resultado de exame) entra na folha — ela é do médico. Todo texto
 * é escapado; logo e assinatura só entram como imagem embutida (png/jpeg/webp).
 */

import { examCategory, splitSelection } from './examCatalog';

export interface Letterhead {
  clinicName: string;
  tagline: string;
  address: string;
  cityUf: string;
  phone: string;
  email: string;
  site: string;
  logoDataUrl: string;
  /** Como o médico assina na folha (vazio = nome do cadastro). O CRM vem sempre do cadastro. */
  doctorName?: string;
  /** Especialidade e títulos, uma linha por item (vazio = especialidade do cadastro). */
  credentials?: string;
  /** Linha extra do rodapé (ex.: outra unidade, convênios, horário). */
  footerNote?: string;
}

export interface DocDoctor { name: string; crm?: string | null; crmUf?: string | null; specialty?: string | null }
export interface RxItem { name: string; quantity: string; instructions: string; via?: string; duration?: string }

/** Vias que a receita aceita (a lista do servidor é a mesma). Fora dela, o campo é ignorado. */
export const RX_ROUTES = ['USO ORAL', 'USO SUBCUTÂNEO', 'USO EXTERNO', 'USO OFTÁLMICO', 'USO NASAL', 'USO VAGINAL', 'USO RETAL', 'USO INALATÓRIO', 'OUTRA'] as const;
export type RxRoute = (typeof RX_ROUTES)[number];

export const EMPTY_LETTERHEAD: Letterhead = { clinicName: '', tagline: '', address: '', cityUf: '', phone: '', email: '', site: '', logoDataUrl: '', doctorName: '', credentials: '', footerNote: '' };

/** Logo e assinatura: imagem pequena embutida (o aparelho reduz antes de salvar). */
const IMG_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, max);

export const escapeHtml = (s: unknown): string => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Texto com quebras de linha → HTML seguro. */
const multiline = (s: string): string => escapeHtml(s).replace(/\r?\n/g, '<br>');

/** "116739-SP" → "CRM-SP 116739"; sem UF no número, usa a UF do cadastro. */
export function crmLabel(d: Pick<DocDoctor, 'crm' | 'crmUf'>): string {
  const raw = String(d.crm ?? '').trim();
  if (!raw) return '';
  const m = raw.match(/^(\d+)\s*[-/]\s*([A-Za-z]{2})$/);
  const num = m ? m[1] : raw.replace(/\D/g, '') || raw;
  const uf = (m ? m[2] : d.crmUf ?? '').toUpperCase();
  return uf ? `CRM-${uf} ${num}` : `CRM ${num}`;
}

/** A via digitada/escolhida, no vocabulário da receita; vazia quando não é uma via conhecida. */
export function normalizeRoute(v: unknown): string {
  const s = str(v, 40).toUpperCase();
  return (RX_ROUTES as readonly string[]).find((r) => r === s) ?? '';
}

/** O timbrado tem o mínimo para sair com cara de consultório? (senão a tela convida a configurar) */
export const hasLetterhead = (l?: Partial<Letterhead> | null): boolean => !!(l && (l.clinicName?.trim() || l.logoDataUrl || l.credentials?.trim()));

export const longDate = (d: Date): string => d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });

const CSS = `
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: Inter, 'Segoe UI', system-ui, sans-serif; color: #1c2733; font-size: 12.5pt; line-height: 1.5; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.sheet { width: 210mm; min-height: 297mm; margin: 0 auto; padding: 16mm 18mm 30mm; position: relative; background: #fff; }
.sheet + .sheet { break-before: page; page-break-before: always; }
.head { display: flex; align-items: center; gap: 14px; padding-bottom: 10px; border-bottom: 1.5pt solid #1f8f88; }
.head img { max-height: 68px; max-width: 190px; object-fit: contain; }
.head .who { min-width: 0; flex: 1; }
.head .clinic { font-size: 17pt; font-weight: 700; letter-spacing: -.01em; color: #10302e; line-height: 1.2; }
.head .tag { font-size: 10pt; color: #55636f; margin-top: 2px; }
.head .doc { text-align: right; font-size: 10pt; color: #33414d; line-height: 1.35; }
.head .doc b { display: block; font-size: 11pt; color: #10302e; }
.head .doc span, .head .tag span, .sign .rule span { display: block; }
.sign .rule span { font-size: 9.5pt; color: #33414d; line-height: 1.35; }
h1 { font-size: 12pt; letter-spacing: .16em; text-transform: uppercase; text-align: center; margin: 22px 0 16px; color: #10302e; font-weight: 700; }
.meta { display: flex; justify-content: space-between; gap: 16px; font-size: 11.5pt; padding: 8px 0; border-bottom: .75pt solid #d5dde3; }
.meta span b { font-weight: 600; }
.lead { margin: 18px 0 8px; font-size: 12pt; }
.examwrap { counter-reset: ex; }
ol.exams { list-style: none; margin: 0; padding: 0; }
ol.exams.two { columns: 2; column-gap: 28px; }
ol.exams li { counter-increment: ex; break-inside: avoid; padding: 3px 0 3px 24px; position: relative; }
ol.exams li::before { content: counter(ex) '.'; position: absolute; left: 2px; top: 3px; color: #1f8f88; font-weight: 700; }
.group { font-size: 9pt; letter-spacing: .1em; text-transform: uppercase; color: #55636f; margin: 14px 0 4px; break-after: avoid; }
.rxwrap { counter-reset: rx; }
.via { font-size: 10pt; letter-spacing: .12em; text-transform: uppercase; color: #10302e; margin: 16px 0 0; font-weight: 700; break-after: avoid; }
.via:first-child { margin-top: 0; }
ol.rx { margin: 0; padding: 0; list-style: none; }
ol.rx.loose { margin-top: 12px; padding-top: 8px; border-top: .75pt dotted #c3ccd3; }
ol.rx li { counter-increment: rx; break-inside: avoid; padding: 9px 0; border-bottom: .75pt dotted #c3ccd3; }
ol.rx li:last-child { border-bottom: 0; }
ol.rx .line { display: flex; align-items: baseline; gap: 8px; font-weight: 600; }
ol.rx .line::before { content: counter(rx) '.'; color: #1f8f88; font-weight: 700; min-width: 18px; }
ol.rx .line .dots { flex: 1; border-bottom: .75pt dotted #8794a0; transform: translateY(-3px); min-width: 24px; }
ol.rx .line .qty { font-weight: 500; white-space: nowrap; }
ol.rx .line .dur { font-size: 10.5pt; font-weight: 500; color: #33414d; white-space: nowrap; }
ol.rx .how { margin: 3px 0 0 26px; color: #2c3945; }
.note { margin-top: 18px; padding-top: 10px; border-top: .75pt solid #d5dde3; font-size: 11.5pt; }
.note b { display: block; font-size: 9pt; letter-spacing: .1em; text-transform: uppercase; color: #55636f; margin-bottom: 2px; font-weight: 600; }
.sign { margin: 64px 0 0 auto; width: 78mm; text-align: center; break-inside: avoid; font-size: 11pt; }
.sign .where { text-align: right; width: auto; margin-bottom: 46px; color: #33414d; }
.sign img.sig { display: block; max-width: 72mm; max-height: 28mm; margin: -18px auto -8px; }
.sign.digital .where { margin-bottom: 18px; }
.sign .rule { border-top: .9pt solid #1c2733; padding-top: 5px; }
.sign .rule b { display: block; font-size: 11.5pt; }
.sign .stamp { font-size: 8.5pt; color: #6c7985; margin-top: 3px; }
.foot { position: absolute; left: 18mm; right: 18mm; bottom: 11mm; border-top: .75pt solid #d5dde3; padding-top: 6px; font-size: 9pt; color: #55636f; text-align: center; line-height: 1.45; }
@media print { .sheet { margin: 0; } .foot { position: fixed; } }
@media screen { body { background: #e9eef1; } .sheet { box-shadow: 0 2px 18px rgba(16,48,46,.14); margin: 12px auto; } }
@media screen and (max-width: 700px) { .sheet { width: 100%; min-height: 0; margin: 0 0 12px; padding: 20px 18px 96px; box-shadow: none; } .sheet:last-child { margin-bottom: 0; } ol.exams.two { columns: 1; } .foot { left: 18px; right: 18px; bottom: 18px; } }
`;

/** O que toda folha leva: timbrado, médico, paciente, data e (quando há) convênio e assinatura. */
interface SheetCommon {
  letterhead?: Partial<Letterhead> | null;
  doctor: DocDoctor;
  patientName: string;
  /** Sem data, vale a data de hoje. */
  date?: Date;
  convenio?: string | null;
  /** Assinatura digitalizada do médico; fora do padrão de imagem embutida, não entra. */
  signatureDataUrl?: string | null;
}
interface SheetFrame { title: string; body: string; heading: string }

/** Uma folha A4 (o miolo da página). `withFoot` só na última: no papel o rodapé é fixo e se repete. */
function sheetDiv(f: SheetFrame, c: SheetCommon, withFoot: boolean): string {
  const date = c.date ?? new Date();
  const l = { ...EMPTY_LETTERHEAD, ...(c.letterhead ?? {}) };
  const logo = IMG_RE.test(l.logoDataUrl) ? `<img src="${l.logoDataUrl}" alt="">` : '';
  const sig = IMG_RE.test(c.signatureDataUrl ?? '') ? (c.signatureDataUrl as string) : '';
  const crm = crmLabel(c.doctor);
  const name = l.doctorName?.trim() || c.doctor.name;
  // Especialidade e títulos escritos pelo médico (uma linha cada); sem isso, a especialidade do cadastro.
  const creds = (l.credentials ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 4);
  const docLine = [crm, ...(creds.length ? [] : c.doctor.specialty ? [c.doctor.specialty] : [])].filter(Boolean).map(escapeHtml).join(' · ')
    + creds.map((x) => `<span>${escapeHtml(x)}</span>`).join('');
  // Sem timbrado configurado, o cabeçalho é o próprio médico (o documento continua apresentável).
  const who = l.clinicName
    ? `<div class="who"><div class="clinic">${escapeHtml(l.clinicName)}</div>${l.tagline ? `<div class="tag">${escapeHtml(l.tagline)}</div>` : ''}</div><div class="doc"><b>${escapeHtml(name)}</b>${docLine}</div>`
    : `<div class="who"><div class="clinic">${escapeHtml(name)}</div>${docLine ? `<div class="tag">${docLine}</div>` : ''}</div>`;
  const footParts = [[l.address, l.cityUf].filter(Boolean).join(' · '), [l.phone, l.email, l.site].filter(Boolean).join(' · '), l.footerNote ?? ''].filter(Boolean).map(escapeHtml);
  const city = l.cityUf.split(/\s*[-–/]\s*/)[0]?.trim();
  const convenio = str(c.convenio, 80);
  return `<div class="sheet">`
    + `<div class="head">${logo}${who}</div>`
    + `<h1>${escapeHtml(f.heading)}</h1>`
    + `<div class="meta"><span><b>Paciente:</b> ${escapeHtml(c.patientName)}${convenio ? ` · <b>Convênio:</b> ${escapeHtml(convenio)}` : ''}</span><span><b>Data:</b> ${date.toLocaleDateString('pt-BR')}</span></div>`
    + f.body
    + `<div class="sign${sig ? ' digital' : ''}"><div class="where">${escapeHtml(city ? `${city}, ${longDate(date)}` : longDate(date))}</div>${sig ? `<img class="sig" src="${sig}" alt="">` : ''}<div class="rule"><b>${escapeHtml(name)}</b>${docLine}${sig ? '' : '<div class="stamp">assinatura e carimbo</div>'}</div></div>`
    + (withFoot && footParts.length ? `<div class="foot">${footParts.join('<br>')}</div>` : '')
    + `</div>`;
}

function document(title: string, inner: string): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>${CSS}</style></head><body>${inner}</body></html>`;
}

/** Uma folha. */
function sheet(f: SheetFrame, c: SheetCommon): string {
  return document(f.title, sheetDiv(f, c, true));
}

/** Duas ou mais folhas no mesmo documento (cada uma é uma página). O rodapé vai só na última: na
 *  impressão ele é fixo e aparece em todas as páginas. */
function sheets(frames: SheetFrame[], c: SheetCommon): string {
  return document(frames[0].title, frames.map((f, i) => sheetDiv(f, c, i === frames.length - 1)).join(''));
}

function indicationBlock(indication?: string): string {
  const t = indication?.trim();
  return t ? `<div class="note"><b>Indicação clínica</b>${multiline(t)}</div>` : '';
}

export interface ExamOrderInput extends SheetCommon {
  /** Lista simples ou já organizada em grupos (a tela decide). */
  exams: readonly string[];
  groups?: readonly { label: string; exams: readonly string[] }[];
  indication?: string;
  /** Laboratório e imagem/endoscopia em folhas distintas (só tem efeito quando há as duas categorias). */
  splitGuides?: boolean;
}

export const EXAM_GUIDES = { laboratorio: 'Exames de laboratório', imagem: 'Imagem e endoscopia' } as const;

/** As guias de um pedido para o PDF do servidor — o mesmo corte de `splitGuides` na folha HTML.
 *  Vazio quando o pedido não tem laboratório E imagem (aí é uma lista só). */
export function examGuides(exams: readonly string[]): Array<{ label: string; exams: string[] }> {
  const sp = splitSelection(exams);
  return sp.laboratorio.length && sp.imagem.length
    ? [{ label: EXAM_GUIDES.laboratorio, exams: sp.laboratorio }, { label: EXAM_GUIDES.imagem, exams: sp.imagem }]
    : [];
}

/** As listas do pedido com numeração corrida (os subtítulos de grupo não recomeçam a contagem). */
function examLists(exams: readonly string[], groups?: ExamOrderInput['groups']): string {
  const list = (xs: readonly string[]) => `<ol class="exams${exams.length > 12 ? ' two' : ''}">${xs.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ol>`;
  const grouped = groups && groups.length > 1
    ? groups.map((g) => `<div class="group">${escapeHtml(g.label)}</div>${list(g.exams)}`).join('')
    : list(exams);
  return `<div class="examwrap">${grouped}</div>`;
}

export function buildExamOrderHtml(o: ExamOrderInput): string {
  const date = o.date ?? new Date();
  const common: SheetCommon = { letterhead: o.letterhead, doctor: o.doctor, patientName: o.patientName, date, convenio: o.convenio, signatureDataUrl: o.signatureDataUrl };
  const title = `Pedido de exames - ${o.patientName}`;
  const section = (exams: readonly string[], groups?: ExamOrderInput['groups']) => `<p class="lead">Solicito a realização dos exames abaixo:</p>${examLists(exams, groups)}${indicationBlock(o.indication)}`;

  if (o.splitGuides) {
    const sp = splitSelection(o.exams);
    if (sp.laboratorio.length && sp.imagem.length) {
      // A indicação vai nas duas: cada guia é entregue em um lugar e precisa se sustentar sozinha.
      const part = (cat: 'laboratorio' | 'imagem') => ({
        exams: sp[cat],
        groups: o.groups && o.groups.length > 1
          ? o.groups.map((g) => ({ label: g.label, exams: g.exams.filter((e) => examCategory(e) === cat) })).filter((g) => g.exams.length)
          : undefined,
      });
      const lab = part('laboratorio');
      const img = part('imagem');
      return sheets([
        { title, heading: EXAM_GUIDES.laboratorio, body: section(lab.exams, lab.groups) },
        { title, heading: EXAM_GUIDES.imagem, body: section(img.exams, img.groups) },
      ], common);
    }
  }
  return sheet({ title, heading: 'Solicitação de exames', body: section(o.exams, o.groups) }, common);
}

export interface PrescriptionInput extends SheetCommon {
  items: readonly RxItem[];
  notes?: string;
}

export function buildPrescriptionHtml(o: PrescriptionInput): string {
  const items = o.items.filter((i) => i.name.trim()).map((i) => ({ ...i, via: normalizeRoute(i.via) }));
  const line = (i: RxItem) => `<li><div class="line"><span>${escapeHtml(i.name.trim())}</span>${i.quantity.trim() || i.duration?.trim() ? '<span class="dots"></span>' : ''}${i.quantity.trim() ? `<span class="qty">${escapeHtml(i.quantity.trim())}</span>` : ''}${i.duration?.trim() ? `<span class="dur">${i.quantity.trim() ? '· ' : ''}${escapeHtml(i.duration.trim())}</span>` : ''}</div>${i.instructions.trim() ? `<div class="how">${multiline(i.instructions.trim())}</div>` : ''}</li>`;
  // Agrupa por via na ordem em que as vias aparecem; item sem via fica no fim, sem título.
  const order: string[] = [];
  for (const i of items) if (i.via && !order.includes(i.via)) order.push(i.via);
  const groups = order.map((via) => ({ via, rows: items.filter((i) => i.via === via) }));
  const plain = items.filter((i) => !i.via);
  const body = `<div class="rxwrap" style="margin-top:14px">`
    + groups.map((g) => `<div class="via">${escapeHtml(g.via)}</div><ol class="rx">${g.rows.map(line).join('')}</ol>`).join('')
    // Item sem via depois de grupos com via leva uma divisória: não parece que pertence ao grupo de cima.
    + (plain.length ? `<ol class="rx${groups.length ? ' loose' : ''}">${plain.map(line).join('')}</ol>` : '')
    + `</div>`
    + (o.notes?.trim() ? `<div class="note"><b>Orientações</b>${multiline(o.notes.trim())}</div>` : '');
  return sheet({ title: `Receita - ${o.patientName}`, heading: 'Receituário', body }, { letterhead: o.letterhead, doctor: o.doctor, patientName: o.patientName, date: o.date, convenio: o.convenio, signatureDataUrl: o.signatureDataUrl });
}

/** Folha de exemplo para a prévia do timbrado no Perfil (dados fictícios, só para ver o resultado). */
export function buildLetterheadPreviewHtml(letterhead: Partial<Letterhead>, doctor: DocDoctor, signatureDataUrl?: string | null): string {
  return buildExamOrderHtml({ letterhead, doctor, patientName: 'Nome do paciente', exams: ['Hemograma completo', 'Glicemia de jejum', 'Colesterol total', 'TSH'], signatureDataUrl });
}

/* ── texto simples (para enviar no WhatsApp) ─────────────────────────────────── */

const whoLine = (c: Pick<SheetCommon, 'doctor'>) => [c.doctor.name, crmLabel(c.doctor), c.doctor.specialty].filter(Boolean).join(' · ');
const plainMeta = (c: Pick<SheetCommon, 'patientName' | 'date' | 'convenio'>) => [
  `Paciente: ${c.patientName}${str(c.convenio, 80) ? ` · Convênio: ${str(c.convenio, 80)}` : ''}`,
  `Data: ${(c.date ?? new Date()).toLocaleDateString('pt-BR')}`,
];

export interface ExamOrderTextInput extends Pick<SheetCommon, 'doctor' | 'patientName' | 'date' | 'convenio'> { exams: readonly string[]; indication?: string }

/** O pedido em texto corrido. A folha impressa e assinada continua sendo o documento. */
export function buildExamOrderText(o: ExamOrderTextInput): string {
  const L: string[] = ['Pedido de exames', ...plainMeta(o), '', ...o.exams.map((e, i) => `${i + 1}. ${e}`)];
  if (o.indication?.trim()) L.push('', `Indicação clínica: ${o.indication.trim()}`);
  L.push('', whoLine(o));
  return L.join('\n');
}

export interface PrescriptionTextInput extends Pick<SheetCommon, 'doctor' | 'patientName' | 'date' | 'convenio'> { items: readonly RxItem[]; notes?: string }

/** A receita em texto corrido: via como título de grupo, duração na linha do item. */
export function buildPrescriptionText(o: PrescriptionTextInput): string {
  const items = o.items.filter((i) => i.name.trim()).map((i) => ({ ...i, via: normalizeRoute(i.via) }));
  const order: string[] = [];
  for (const i of items) if (i.via && !order.includes(i.via)) order.push(i.via);
  const L: string[] = ['Receita', ...plainMeta(o)];
  let n = 0;
  const block = (rows: RxItem[]) => rows.forEach((i) => {
    n += 1;
    L.push('', `${n}. ${i.name.trim()}${i.quantity.trim() ? ` — ${i.quantity.trim()}` : ''}${i.duration?.trim() ? ` — ${i.duration.trim()}` : ''}`);
    if (i.instructions.trim()) L.push(i.instructions.trim());
  });
  for (const via of order) { L.push('', via); block(items.filter((i) => i.via === via)); }
  const plain = items.filter((i) => !i.via);
  if (plain.length) block(plain);
  if (o.notes?.trim()) L.push('', `Orientações: ${o.notes.trim()}`);
  L.push('', whoLine(o));
  return L.join('\n');
}
