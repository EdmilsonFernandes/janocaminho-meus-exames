// PDF do documento do médico (pedido de exames / receita) em papel timbrado — 04/12/26.
//
// No celular o WebView não imprime: antes o app compartilhava um arquivo HTML. Aqui o servidor
// monta um PDF de verdade (pdfkit, Helvetica padrão — WinAnsi cobre os acentos do PT-BR), que o
// médico abre, imprime ou manda pelo WhatsApp. Mesmo desenho da folha HTML (utils/clinicDoc.ts do
// web): timbrado, paciente, data, lista, assinatura e rodapé. Nada do app aparece na folha.
import PDFDocument from 'pdfkit';

const INK = '#1c2733';
const SOFT = '#55636f';
const TEAL = '#1f8f88';
const RULE = '#d5dde3';
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 51; // ~18 mm
const W = PAGE_W - M * 2;
const FOOT_Y = PAGE_H - 62;

export interface ClinicPdfLetterhead {
  clinicName?: string; tagline?: string; address?: string; cityUf?: string; phone?: string; email?: string; site?: string;
  logoDataUrl?: string; doctorName?: string; credentials?: string; footerNote?: string;
}
export interface ClinicPdfInput {
  kind: 'exam-order' | 'prescription';
  letterhead?: ClinicPdfLetterhead | null;
  doctor: { name: string; crm?: string | null; crmUf?: string | null; specialty?: string | null };
  patientName: string;
  date?: Date;
  exams?: string[];
  indication?: string;
  /** `via` (USO ORAL, USO SUBCUTÂNEA…) agrupa os itens sob um título; `duration` vai ao lado da quantidade. */
  items?: Array<{ name: string; quantity: string; instructions: string; via?: string; duration?: string }>;
  notes?: string;
  /** Convênio/plano informado para este documento: sai ao lado do nome do paciente. */
  convenio?: string | null;
  /** "Separar guias" (só pedido de exames): cada guia é uma folha inteira do PDF — timbrado, lista,
   *  indicação e assinatura — porque cada uma é entregue em um lugar. Sem isto, uma lista só. */
  guides?: Array<{ label: string; exams: string[] }>;
  /** Assinatura digitalizada do médico (png/jpeg embutido); fora do padrão, não entra. */
  signatureDataUrl?: string | null;
}

/** Helvetica padrão só tem WinAnsi: o que estiver fora (emoji etc.) sai, para não virar lixo na folha. */
export const winAnsi = (s: unknown): string => String(s ?? '')
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...')
  // eslint-disable-next-line no-control-regex
  .replace(/[^\x09\x0A\x20-\x7E -ÿ–—•ŒœŠšŸŽž]/g, '')
  .replace(/[ \t]+/g, ' ').trim();

export function crmLabel(d: { crm?: string | null; crmUf?: string | null }): string {
  const raw = String(d.crm ?? '').trim();
  if (!raw) return '';
  const m = raw.match(/^(\d+)\s*[-/]\s*([A-Za-z]{2})$/);
  const num = m ? m[1] : raw.replace(/\D/g, '') || raw;
  const uf = (m ? m[2] : d.crmUf ?? '').toUpperCase();
  return uf ? `CRM-${uf} ${num}` : `CRM ${num}`;
}

const longDate = (d: Date) => d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Sao_Paulo' });
const shortDate = (d: Date) => d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });

/** Imagem embutida (png/jpeg: logo ou assinatura) → Buffer; webp ou formato estranho fica de fora (o pdfkit não lê). */
function logoBuffer(dataUrl?: string | null): Buffer | null {
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl ?? '');
  if (!m) return null;
  try { return Buffer.from(m[2], 'base64'); } catch { return null; }
}

const RX_VIAS = ['USO ORAL', 'USO SUBCUTÂNEO', 'USO EXTERNO', 'USO OFTÁLMICO', 'USO NASAL', 'USO VAGINAL', 'USO RETAL', 'USO INALATÓRIO', 'OUTRA'];

export function buildClinicDocPdf(input: ClinicPdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const l = input.letterhead ?? {};
      const date = input.date ?? new Date();
      const name = winAnsi(l.doctorName) || winAnsi(input.doctor.name);
      const crm = crmLabel(input.doctor);
      const creds = String(l.credentials ?? '').split(/\r?\n/).map(winAnsi).filter(Boolean).slice(0, 4);
      const credLines = creds.length ? creds : input.doctor.specialty ? [winAnsi(input.doctor.specialty)] : [];
      const isRx = input.kind === 'prescription';
      const title = isRx ? 'Receita' : 'Pedido de exames';
      const sig = logoBuffer(input.signatureDataUrl);

      const doc = new PDFDocument({ size: 'A4', margins: { top: 45, bottom: 78, left: M, right: M }, bufferPages: true, info: { Title: `${title} - ${winAnsi(input.patientName)}`, Author: name } });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      // ── Cabeçalho, título e identificação (função: cada guia de um pedido separado repete tudo) ──
      const drawHead = (heading: string): number => {
        let x = M;
        const top = 45;
        let headBottom = top;
        const logo = logoBuffer(l.logoDataUrl);
        if (logo) {
          try { doc.image(logo, x, top, { fit: [140, 52] }); x += 152; headBottom = top + 52; } catch { /* logo ilegível: segue sem */ }
        }
        const clinic = winAnsi(l.clinicName);
        const rightW = clinic ? 190 : 0;
        const leftW = M + W - x - (rightW ? rightW + 12 : 0);
        doc.fillColor('#10302e').font('Helvetica-Bold').fontSize(16).text(clinic || name, x, top + 2, { width: leftW, lineGap: 1 });
        const sub = clinic ? winAnsi(l.tagline) : [crm, ...credLines].filter(Boolean).join(' · ');
        if (sub) doc.fillColor(SOFT).font('Helvetica').fontSize(9.5).text(sub, x, doc.y + 1, { width: leftW });
        headBottom = Math.max(headBottom, doc.y);
        if (clinic) {
          const rx = M + W - rightW;
          doc.fillColor('#10302e').font('Helvetica-Bold').fontSize(10.5).text(name, rx, top + 2, { width: rightW, align: 'right' });
          doc.fillColor('#33414d').font('Helvetica').fontSize(9.5);
          for (const line of [crm, ...credLines].filter(Boolean)) doc.text(line, rx, doc.y + 1, { width: rightW, align: 'right' });
          headBottom = Math.max(headBottom, doc.y);
        }
        const ruleY = headBottom + 9;
        doc.moveTo(M, ruleY).lineTo(M + W, ruleY).lineWidth(1.4).strokeColor(TEAL).stroke();

        doc.fillColor('#10302e').font('Helvetica-Bold').fontSize(11.5).text(heading, M, ruleY + 20, { width: W, align: 'center', characterSpacing: 2 });
        const metaY = doc.y + 12;
        const dateStr = shortDate(date);
        const dateW = doc.font('Helvetica').fontSize(10.5).widthOfString(dateStr);
        const labelW = doc.font('Helvetica-Bold').fontSize(10.5).widthOfString('Data: ');
        const convenio = winAnsi(input.convenio);
        // O nome (e o convênio) ocupam só o espaço antes da data: nome longo quebra de linha em vez de em cima dela.
        doc.fillColor(INK).fontSize(10.5).font('Helvetica-Bold').text('Paciente: ', M, metaY, { continued: true, width: W - dateW - labelW - 16 })
          .font('Helvetica').text(winAnsi(input.patientName), { continued: !!convenio, lineBreak: true });
        if (convenio) doc.font('Helvetica-Bold').text(' · Convênio: ', { continued: true }).font('Helvetica').text(convenio);
        doc.font('Helvetica-Bold').text('Data: ', M + W - dateW - labelW, metaY, { lineBreak: false });
        doc.font('Helvetica').text(dateStr, M + W - dateW, metaY, { lineBreak: false });
        const metaBottom = Math.max(metaY + 19, doc.y + 5);
        doc.moveTo(M, metaBottom).lineTo(M + W, metaBottom).lineWidth(0.7).strokeColor(RULE).stroke();
        return metaBottom + 13;
      };

      /** Bloco de texto ao pé (indicação clínica / orientações). */
      const drawNote = (raw: unknown, label: string) => {
        const note = String(raw ?? '').split(/\r?\n/).map(winAnsi).filter(Boolean).join('\n');
        if (!note) return;
        if (doc.y > PAGE_H - 190) doc.addPage();
        const y = doc.y + 10;
        doc.moveTo(M, y).lineTo(M + W, y).lineWidth(0.7).strokeColor(RULE).stroke();
        doc.fillColor(SOFT).font('Helvetica-Bold').fontSize(8).text(label, M, y + 9, { characterSpacing: 1 });
        doc.fillColor(INK).font('Helvetica').fontSize(10.5).text(note, M, doc.y + 3, { width: W, lineGap: 1.5 });
      };

      /** Lugar, data e a linha com nome, CRM e títulos. Com assinatura digitalizada, ela vem sobre a linha. */
      const drawSignature = () => {
        const signH = (sig ? 62 : 0) + 118 + credLines.length * 12;
        if (doc.y + signH > FOOT_Y - 8) doc.addPage();
        const sw = 222;
        const sx = M + W - sw;
        const city = winAnsi(String(l.cityUf ?? '').split(/\s*[-–/]\s*/)[0]);
        let sy = doc.y + (sig ? 84 : 44);
        doc.fillColor('#33414d').font('Helvetica').fontSize(10).text(city ? `${city}, ${longDate(date)}` : longDate(date), M, sy, { width: W, align: 'right' });
        sy = doc.y + 46;
        if (sig) {
          try { doc.image(sig, sx, sy - 54, { fit: [sw - 12, 60], align: 'center', valign: 'bottom' }); } catch { /* assinatura ilegível: segue com a linha em branco */ }
        }
        doc.moveTo(sx, sy).lineTo(sx + sw, sy).lineWidth(0.9).strokeColor(INK).stroke();
        doc.fillColor(INK).font('Helvetica-Bold').fontSize(10.5).text(name, sx, sy + 6, { width: sw, align: 'center' });
        doc.font('Helvetica').fontSize(9.5).fillColor('#33414d');
        for (const line of [crm, ...credLines].filter(Boolean)) doc.text(line, sx, doc.y + 1, { width: sw, align: 'center' });
        if (!sig) doc.fillColor('#6c7985').fontSize(8).text('assinatura e carimbo', sx, doc.y + 3, { width: sw, align: 'center' });
      };

      // ── Corpo (cada ramo desenha o próprio cabeçalho: no pedido com guias, uma por folha) ──
      if (isRx) {
        doc.y = drawHead('RECEITUÁRIO');
        const items = (input.items ?? []).filter((i) => winAnsi(i.name));
        const viaOf = (i: { via?: string }) => { const v = winAnsi(i.via); return v && RX_VIAS.includes(v) ? v : ''; };
        // Agrupa por via na ordem em que as vias aparecem; item sem via (ou fora da lista) fica no fim, sem título.
        const vias: string[] = [];
        for (const it of items) { const v = viaOf(it); if (v && !vias.includes(v)) vias.push(v); }
        const blocks = [
          ...vias.map((v) => ({ via: v, rows: items.filter((i) => viaOf(i) === v) })),
          ...(items.some((i) => !viaOf(i)) ? [{ via: '', rows: items.filter((i) => !viaOf(i)) }] : []),
        ];
        let idx = 0;
        for (const b of blocks) {
          if (b.via) {
            if (doc.y > PAGE_H - 190) doc.addPage();
            doc.fillColor('#10302e').font('Helvetica-Bold').fontSize(9.5).text(b.via, M, doc.y + 6, { width: W, characterSpacing: 1, lineBreak: false });
            doc.y += 14;
          } else if (idx > 0) {
            // Itens sem via vêm depois dos grupos: uma divisória sutil para não parecerem do grupo de cima.
            if (doc.y > PAGE_H - 190) doc.addPage();
            doc.moveTo(M, doc.y + 5).lineTo(M + W, doc.y + 5).lineWidth(0.6).dash(1, { space: 2.5 }).strokeColor('#c3ccd3').stroke().undash();
            doc.y += 13;
          }
          for (const it of b.rows) {
            idx += 1;
            if (doc.y > PAGE_H - 170) doc.addPage();
            const y = doc.y;
            const n = `${idx}.`;
            const dur = winAnsi(it.duration);
            const qty = [winAnsi(it.quantity), dur ? `· ${dur}` : ''].filter(Boolean).join(' ');
            doc.fillColor(TEAL).font('Helvetica-Bold').fontSize(11).text(n, M, y, { width: 20 });
            const qtyW = qty ? Math.min(190, doc.font('Helvetica').fontSize(11).widthOfString(qty) + 4) : 0;
            const nameW = W - 22 - (qtyW ? qtyW + 14 : 0);
            doc.fillColor(INK).font('Helvetica-Bold').fontSize(11).text(winAnsi(it.name), M + 22, y, { width: nameW });
            const afterName = doc.y;
            if (qty) {
              doc.font('Helvetica').fontSize(11).text(qty, M + W - qtyW, y, { width: qtyW, align: 'right' });
              const nameEnd = M + 22 + Math.min(nameW, doc.font('Helvetica-Bold').fontSize(11).widthOfString(winAnsi(it.name))) + 6;
              const dotsEnd = M + W - qtyW - 6;
              if (afterName - y < 18 && dotsEnd - nameEnd > 16) doc.moveTo(nameEnd, y + 9).lineTo(dotsEnd, y + 9).lineWidth(0.6).dash(1, { space: 2.5 }).strokeColor('#8794a0').stroke().undash();
            }
            doc.y = Math.max(afterName, doc.y);
            const how = String(it.instructions ?? '').split(/\r?\n/).map(winAnsi).filter(Boolean).join('\n');
            if (how) doc.fillColor('#2c3945').font('Helvetica').fontSize(10.5).text(how, M + 22, doc.y + 2, { width: W - 22, lineGap: 1.5 });
            doc.y += 11;
          }
        }
        drawNote(input.notes, 'ORIENTAÇÕES');
        drawSignature();
      } else {
        const drawExams = (list: string[]) => {
          const exams = list.map(winAnsi).filter(Boolean);
          doc.fillColor(INK).font('Helvetica').fontSize(11).text('Solicito a realização dos exames abaixo:', M, doc.y, { width: W });
          doc.y += 8;
          const two = exams.length > 12;
          const colW = two ? (W - 24) / 2 : W;
          const half = two ? Math.ceil(exams.length / 2) : exams.length;
          const startY = doc.y;
          let maxY = startY;
          [exams.slice(0, half), exams.slice(half)].forEach((col, ci) => {
            if (!col.length) return;
            const cx = M + ci * (colW + 24);
            let y = startY;
            for (const e of col) {
              if (y > PAGE_H - 150) { doc.addPage(); y = doc.y; }
              doc.circle(cx + 4, y + 6, 2.2).fillColor(TEAL).fill();
              doc.fillColor(INK).font('Helvetica').fontSize(11).text(e, cx + 15, y, { width: colW - 15 });
              y = doc.y + 4;
            }
            maxY = Math.max(maxY, y);
          });
          doc.y = maxY;
        };
        // "Separar guias": uma folha inteira por guia (a lista de cada uma já veio pronta do app, só com
        // exames do pedido). A indicação e o espaço de assinatura se repetem: cada guia se sustenta sozinha.
        const guides = (input.guides ?? []).filter((g) => g.exams.map(winAnsi).filter(Boolean).length > 0);
        if (guides.length) {
          guides.forEach((g, gi) => {
            if (gi > 0) doc.addPage();
            doc.y = drawHead(winAnsi(g.label).toUpperCase() || 'SOLICITAÇÃO DE EXAMES');
            drawExams(g.exams);
            drawNote(input.indication, 'INDICAÇÃO CLÍNICA');
            drawSignature();
          });
        } else {
          doc.y = drawHead('SOLICITAÇÃO DE EXAMES');
          drawExams(input.exams ?? []);
          drawNote(input.indication, 'INDICAÇÃO CLÍNICA');
          drawSignature();
        }
      }

      // ── Rodapé em todas as páginas ──
      const foot = [[l.address, l.cityUf].map(winAnsi).filter(Boolean).join(' · '), [l.phone, l.email, l.site].map(winAnsi).filter(Boolean).join(' · '), winAnsi(l.footerNote)].filter(Boolean);
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        if (!foot.length) continue;
        doc.page.margins.bottom = 0; // senão o pdfkit abre página nova ao escrever abaixo da margem
        doc.moveTo(M, FOOT_Y).lineTo(M + W, FOOT_Y).lineWidth(0.7).strokeColor(RULE).stroke();
        let fy = FOOT_Y + 7;
        doc.fillColor(SOFT).font('Helvetica').fontSize(8.5);
        for (const line of foot.slice(0, 3)) { doc.text(line, M, fy, { width: W, align: 'center', lineBreak: false }); fy += 11; }
      }
      doc.end();
    } catch (e) { reject(e); }
  });
}
