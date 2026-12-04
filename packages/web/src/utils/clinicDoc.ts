/**
 * Documento do médico em papel timbrado (04/12/26): pedido de exames e receita.
 * Lógica pura (monta o HTML de uma folha A4), testada em clinicDoc.test.ts.
 *
 * O documento sai LIMPO: timbrado do consultório, paciente, data, a lista e o espaço de
 * assinatura e carimbo. Nada do app (marca, aviso, resultado de exame) entra na folha — ela é
 * do médico. Todo texto é escapado; o logo só entra como imagem embutida (png/jpeg/webp).
 */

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
export interface RxItem { name: string; quantity: string; instructions: string }

export const EMPTY_LETTERHEAD: Letterhead = { clinicName: '', tagline: '', address: '', cityUf: '', phone: '', email: '', site: '', logoDataUrl: '', doctorName: '', credentials: '', footerNote: '' };

const LOGO_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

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

/** O timbrado tem o mínimo para sair com cara de consultório? (senão a tela convida a configurar) */
export const hasLetterhead = (l?: Partial<Letterhead> | null): boolean => !!(l && (l.clinicName?.trim() || l.logoDataUrl || l.credentials?.trim()));

export const longDate = (d: Date): string => d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });

const CSS = `
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: Inter, 'Segoe UI', system-ui, sans-serif; color: #1c2733; font-size: 12.5pt; line-height: 1.5; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.sheet { width: 210mm; min-height: 297mm; margin: 0 auto; padding: 16mm 18mm 30mm; position: relative; background: #fff; }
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
ul.exams { list-style: none; margin: 0; padding: 0; }
ul.exams.two { columns: 2; column-gap: 28px; }
ul.exams li { break-inside: avoid; padding: 3px 0 3px 18px; position: relative; }
ul.exams li::before { content: ''; position: absolute; left: 2px; top: .62em; width: 6px; height: 6px; border-radius: 50%; background: #1f8f88; }
.group { font-size: 9pt; letter-spacing: .1em; text-transform: uppercase; color: #55636f; margin: 14px 0 4px; break-after: avoid; }
ol.rx { margin: 0; padding: 0; list-style: none; counter-reset: rx; }
ol.rx li { counter-increment: rx; break-inside: avoid; padding: 9px 0; border-bottom: .75pt dotted #c3ccd3; }
ol.rx li:last-child { border-bottom: 0; }
ol.rx .line { display: flex; align-items: baseline; gap: 8px; font-weight: 600; }
ol.rx .line::before { content: counter(rx) '.'; color: #1f8f88; font-weight: 700; min-width: 18px; }
ol.rx .line .dots { flex: 1; border-bottom: .75pt dotted #8794a0; transform: translateY(-3px); min-width: 24px; }
ol.rx .line .qty { font-weight: 500; white-space: nowrap; }
ol.rx .how { margin: 3px 0 0 26px; color: #2c3945; }
.note { margin-top: 18px; padding-top: 10px; border-top: .75pt solid #d5dde3; font-size: 11.5pt; }
.note b { display: block; font-size: 9pt; letter-spacing: .1em; text-transform: uppercase; color: #55636f; margin-bottom: 2px; font-weight: 600; }
.sign { margin: 64px 0 0 auto; width: 78mm; text-align: center; break-inside: avoid; font-size: 11pt; }
.sign .where { text-align: right; width: auto; margin-bottom: 46px; color: #33414d; }
.sign .rule { border-top: .9pt solid #1c2733; padding-top: 5px; }
.sign .rule b { display: block; font-size: 11.5pt; }
.sign .stamp { font-size: 8.5pt; color: #6c7985; margin-top: 3px; }
.foot { position: absolute; left: 18mm; right: 18mm; bottom: 11mm; border-top: .75pt solid #d5dde3; padding-top: 6px; font-size: 9pt; color: #55636f; text-align: center; line-height: 1.45; }
@media print { .sheet { margin: 0; } .foot { position: fixed; } }
@media screen { body { background: #e9eef1; } .sheet { box-shadow: 0 2px 18px rgba(16,48,46,.14); margin: 12px auto; } }
@media screen and (max-width: 700px) { .sheet { width: 100%; min-height: 0; margin: 0; padding: 20px 18px 96px; box-shadow: none; } ul.exams.two { columns: 1; } .foot { left: 18px; right: 18px; bottom: 18px; } }
`;

interface Frame { title: string; letterhead?: Partial<Letterhead> | null; doctor: DocDoctor; patientName: string; date: Date; heading: string; body: string }

function sheet(f: Frame): string {
  const l = { ...EMPTY_LETTERHEAD, ...(f.letterhead ?? {}) };
  const logo = LOGO_RE.test(l.logoDataUrl) ? `<img src="${l.logoDataUrl}" alt="">` : '';
  const crm = crmLabel(f.doctor);
  const name = l.doctorName?.trim() || f.doctor.name;
  // Especialidade e títulos escritos pelo médico (uma linha cada); sem isso, a especialidade do cadastro.
  const creds = (l.credentials ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 4);
  const lines = creds.length ? creds : f.doctor.specialty ? [f.doctor.specialty] : [];
  const docLine = [crm, ...(creds.length ? [] : lines)].filter(Boolean).map(escapeHtml).join(' · ')
    + creds.map((c) => `<span>${escapeHtml(c)}</span>`).join('');
  // Sem timbrado configurado, o cabeçalho é o próprio médico (o documento continua apresentável).
  const who = l.clinicName
    ? `<div class="who"><div class="clinic">${escapeHtml(l.clinicName)}</div>${l.tagline ? `<div class="tag">${escapeHtml(l.tagline)}</div>` : ''}</div><div class="doc"><b>${escapeHtml(name)}</b>${docLine}</div>`
    : `<div class="who"><div class="clinic">${escapeHtml(name)}</div>${docLine ? `<div class="tag">${docLine}</div>` : ''}</div>`;
  const footParts = [[l.address, l.cityUf].filter(Boolean).join(' · '), [l.phone, l.email, l.site].filter(Boolean).join(' · '), l.footerNote ?? ''].filter(Boolean).map(escapeHtml);
  const city = l.cityUf.split(/\s*[-–/]\s*/)[0]?.trim();
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(f.title)}</title><style>${CSS}</style></head><body><div class="sheet">`
    + `<div class="head">${logo}${who}</div>`
    + `<h1>${escapeHtml(f.heading)}</h1>`
    + `<div class="meta"><span><b>Paciente:</b> ${escapeHtml(f.patientName)}</span><span><b>Data:</b> ${f.date.toLocaleDateString('pt-BR')}</span></div>`
    + f.body
    + `<div class="sign"><div class="where">${escapeHtml(city ? `${city}, ${longDate(f.date)}` : longDate(f.date))}</div><div class="rule"><b>${escapeHtml(name)}</b>${docLine}<div class="stamp">assinatura e carimbo</div></div></div>`
    + (footParts.length ? `<div class="foot">${footParts.join('<br>')}</div>` : '')
    + `</div></body></html>`;
}

export interface ExamOrderInput {
  letterhead?: Partial<Letterhead> | null;
  doctor: DocDoctor;
  patientName: string;
  date?: Date;
  /** Lista simples ou já organizada em grupos (a tela decide). */
  exams: readonly string[];
  groups?: readonly { label: string; exams: readonly string[] }[];
  indication?: string;
}

export function buildExamOrderHtml(o: ExamOrderInput): string {
  const two = o.exams.length > 12 ? ' two' : '';
  const list = (xs: readonly string[]) => `<ul class="exams${two}">${xs.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>`;
  const grouped = o.groups && o.groups.length > 1
    ? o.groups.map((g) => `<div class="group">${escapeHtml(g.label)}</div>${list(g.exams)}`).join('')
    : list(o.exams);
  const body = `<p class="lead">Solicito a realização dos exames abaixo:</p>${grouped}`
    + (o.indication?.trim() ? `<div class="note"><b>Indicação clínica</b>${multiline(o.indication.trim())}</div>` : '');
  return sheet({ title: `Pedido de exames - ${o.patientName}`, letterhead: o.letterhead, doctor: o.doctor, patientName: o.patientName, date: o.date ?? new Date(), heading: 'Solicitação de exames', body });
}

export interface PrescriptionInput {
  letterhead?: Partial<Letterhead> | null;
  doctor: DocDoctor;
  patientName: string;
  date?: Date;
  items: readonly RxItem[];
  notes?: string;
}

export function buildPrescriptionHtml(o: PrescriptionInput): string {
  const items = o.items.filter((i) => i.name.trim());
  const body = `<ol class="rx" style="margin-top:14px">${items.map((i) => `<li><div class="line"><span>${escapeHtml(i.name.trim())}</span>${i.quantity.trim() ? `<span class="dots"></span><span class="qty">${escapeHtml(i.quantity.trim())}</span>` : ''}</div>${i.instructions.trim() ? `<div class="how">${multiline(i.instructions.trim())}</div>` : ''}</li>`).join('')}</ol>`
    + (o.notes?.trim() ? `<div class="note"><b>Orientações</b>${multiline(o.notes.trim())}</div>` : '');
  return sheet({ title: `Receita - ${o.patientName}`, letterhead: o.letterhead, doctor: o.doctor, patientName: o.patientName, date: o.date ?? new Date(), heading: 'Receituário', body });
}

/** Folha de exemplo para a prévia do timbrado no Perfil (dados fictícios, só para ver o resultado). */
export function buildLetterheadPreviewHtml(letterhead: Partial<Letterhead>, doctor: DocDoctor): string {
  return buildExamOrderHtml({ letterhead, doctor, patientName: 'Nome do paciente', exams: ['Hemograma completo', 'Glicemia de jejum', 'Colesterol total', 'TSH'] });
}
