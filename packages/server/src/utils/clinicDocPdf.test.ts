import { describe, it, expect } from 'vitest';
import { buildClinicDocPdf, crmLabel, winAnsi } from './clinicDocPdf';

const doctor = { name: 'Dra. Teste da Silva', crm: '12345-SP', specialty: 'Endocrinologia' };
const pages = (b: Buffer) => (b.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;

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
});
