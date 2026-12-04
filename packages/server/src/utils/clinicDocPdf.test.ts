import { describe, it, expect } from 'vitest';
import { inflateSync } from 'node:zlib';
import { buildClinicDocPdf, crmLabel, winAnsi } from './clinicDocPdf';

const doctor = { name: 'Dra. Teste da Silva', crm: '12345-SP', specialty: 'Endocrinologia' };
const pages = (b: Buffer) => (b.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
/** O que foi ESCRITO na folha: descomprime os fluxos de conteúdo e junta os pedaços de texto de cada
 *  linha (o pdfkit grava hexadecimal e quebra as palavras em ajustes de espaçamento). Uma linha por texto. */
const content = (b: Buffer): string => {
  const s = b.toString('latin1');
  const out: string[] = [];
  const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    try { out.push(inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1')); } catch { /* imagem ou fonte: não é texto */ }
  }
  return out.join('\n').split('\n')
    .filter((l) => /\bT[Jj]\b/.test(l))
    .map((l) => [...l.matchAll(/<([0-9A-Fa-f]+)>/g)].map((x) => Buffer.from(x[1], 'hex').toString('latin1')).join(''))
    .filter(Boolean)
    .join('\n');
};

describe('clinicDocPdf', () => {
  it('gera um PDF de uma página para um pedido comum, com e sem timbrado', async () => {
    const plain = await buildClinicDocPdf({ kind: 'exam-order', doctor, patientName: 'Paciente Teste', exams: ['TSH', 'T4 livre', 'Ferritina'], indication: 'Rotina' });
    expect(plain.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pages(plain)).toBe(1);
    const lh = await buildClinicDocPdf({
      kind: 'exam-order', doctor, patientName: 'Paciente Teste', exams: Array.from({ length: 20 }, (_, i) => `Exame de teste ${i + 1}`),
      letterhead: { clinicName: 'Clínica Exemplo', tagline: 'Endocrinologia', address: 'Rua A, 10', cityUf: 'São Paulo - SP', phone: '(11) 0000-0000', doctorName: 'Dr. Teste', credentials: 'Linha 1\nLinha 2', footerNote: 'Unidade 2', logoDataUrl: 'data:image/webp;base64,AAAA' },
    });
    expect(pages(lh)).toBe(1); // rodapé não pode abrir página extra
  });
  it('receita: itens com quantidade e modo de usar; lista longa quebra em mais páginas sem falhar', async () => {
    const one = await buildClinicDocPdf({ kind: 'prescription', doctor, patientName: 'P', items: [{ name: 'Item de teste 10 mg', quantity: '1 caixa com 30 comprimidos', instructions: 'Tomar 1 comprimido por via oral 1 vez ao dia.' }], notes: 'Retorno em 30 dias.' });
    expect(pages(one)).toBe(1);
    const many = await buildClinicDocPdf({ kind: 'prescription', doctor, patientName: 'P', letterhead: { clinicName: 'Clínica', address: 'Rua A' }, items: Array.from({ length: 30 }, (_, i) => ({ name: `Item ${i + 1}`, quantity: '1 caixa', instructions: 'Linha 1\nLinha 2' })) });
    expect(pages(many)).toBeGreaterThan(1);
  });
  it('tira o que a fonte padrão não escreve e formata o CRM', () => {
    expect(winAnsi('Ação ✓ 😀 ½ – ok')).toBe('Ação ½ – ok');
    expect(crmLabel({ crm: '12345-SP' })).toBe('CRM-SP 12345');
    expect(crmLabel({ crm: '12345', crmUf: 'rj' })).toBe('CRM-RJ 12345');
  });
  it('"Separar guias": uma página inteira por guia; sem guia continua uma página só', async () => {
    const guides = await buildClinicDocPdf({
      kind: 'exam-order', doctor, patientName: 'Paciente Teste', exams: ['TSH', 'Ultrassom de abdome total'], indication: 'Rotina', convenio: 'Unimed',
      guides: [{ label: 'Exames de laboratório', exams: ['TSH'] }, { label: 'Imagem e endoscopia', exams: ['Ultrassom de abdome total'] }],
    });
    expect(pages(guides)).toBe(2);
    // cada guia se sustenta sozinha: título da guia, timbrado e espaço de assinatura nas duas páginas
    const t = content(guides);
    expect(t.split('\n').filter((l) => l === 'EXAMES DE LABORATÓRIO')).toHaveLength(1);
    expect(t.split('\n').filter((l) => l === 'IMAGEM E ENDOSCOPIA')).toHaveLength(1);
    // o título genérico não se empilha por cima do título da 1ª guia
    expect(t).not.toContain('SOLICITAÇÃO DE EXAMES');
    expect(t.split('\n').filter((l) => l === 'assinatura e carimbo')).toHaveLength(2);
    // timbrado nas duas folhas: nome no cabeçalho e no espaço de assinatura, em cada uma
    expect(t.split('\n').filter((l) => l === 'Dra. Teste da Silva')).toHaveLength(4);
    expect(t).toContain('Convênio: '); // convênio ao lado do paciente
    expect(t).toContain('Rotina'); // a indicação vai nas duas guias
    // guia com lista vazia (ou só com exame fora do pedido) é descartada: não abre página em branco
    const one = await buildClinicDocPdf({ kind: 'exam-order', doctor, patientName: 'P', exams: ['TSH'], guides: [{ label: 'Vazia', exams: [] }] });
    expect(pages(one)).toBe(1);
  });
  it('receita: itens agrupados por via (numeração corrida) e assinatura digitalizada no lugar do "assinatura e carimbo"', async () => {
    const SIG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const items = [
      { name: 'Item A', quantity: '1 caixa', instructions: 'Tomar 1 ao dia.', via: 'USO ORAL' },
      { name: 'Item B', quantity: '', instructions: 'Aplicar 1 mL ao dia.', via: 'USO SUBCUTÂNEO', duration: '3 meses' },
      { name: 'Item C', quantity: '1 frasco', instructions: 'Uso externo.', via: 'via inventada' }, // fora da lista: cai no bloco sem título
    ];
    const rx = await buildClinicDocPdf({ kind: 'prescription', doctor, patientName: 'P', convenio: 'Amil', items, signatureDataUrl: SIG });
    const t = content(rx);
    expect(pages(rx)).toBe(1);
    expect(t).toContain('USO ORAL');
    expect(t).toContain('USO SUBCUTÂNEO');
    expect(t).not.toContain('VIA INVENTADA'); // via fora da lista: item no bloco sem título
    expect(t).toContain('· 3 meses'); // duração vai na linha da quantidade
    // numeração corrida pelos grupos: 1., 2. e 3., uma vez cada
    for (const n of ['1.', '2.', '3.']) expect(t.split('\n').filter((l) => l === n)).toHaveLength(1);
    expect(rx.toString('latin1')).toContain('/Subtype /Image'); // a assinatura entrou como imagem
    expect(t).not.toContain('assinatura e carimbo');
    const plain = await buildClinicDocPdf({ kind: 'prescription', doctor, patientName: 'P', items: items.slice(0, 1) });
    expect(content(plain)).toContain('assinatura e carimbo');
  });
});
