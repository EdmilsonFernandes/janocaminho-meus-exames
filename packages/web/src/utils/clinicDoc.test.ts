import { describe, it, expect } from 'vitest';
import { buildExamOrderHtml, buildPrescriptionHtml, crmLabel, escapeHtml, hasLetterhead } from './clinicDoc';

const doctor = { name: 'Dra. Teste da Silva', crm: '12345-SP', specialty: 'Endocrinologia' };
const date = new Date(2026, 11, 4);
const LOGO = 'data:image/png;base64,iVBORw0KGgo=';

describe('clinicDoc', () => {
  it('CRM no formato do carimbo', () => {
    expect(crmLabel({ crm: '12345-SP' })).toBe('CRM-SP 12345');
    expect(crmLabel({ crm: '12345', crmUf: 'rj' })).toBe('CRM-RJ 12345');
    expect(crmLabel({ crm: '12345' })).toBe('CRM 12345');
    expect(crmLabel({ crm: '' })).toBe('');
  });
  it('pedido: timbrado, paciente, data, exames e assinatura; nada do app na folha', () => {
    const html = buildExamOrderHtml({ letterhead: { clinicName: 'Clínica Exemplo', address: 'Rua A, 10', cityUf: 'São Paulo - SP', phone: '(11) 0000-0000', logoDataUrl: LOGO }, doctor, patientName: 'Paciente Teste', date, exams: ['TSH', 'T4 livre'], indication: 'Rotina' });
    expect(html).toContain('Clínica Exemplo');
    expect(html).toContain(`<img src="${LOGO}"`);
    expect(html).toContain('Paciente Teste');
    expect(html).toContain('04/12/2026');
    expect(html).toContain('<li>TSH</li><li>T4 livre</li>');
    expect(html).toContain('Indicação clínica');
    expect(html).toContain('CRM-SP 12345 · Endocrinologia');
    expect(html).toContain('São Paulo, 4 de dezembro de 2026');
    expect(html).toContain('Rua A, 10 · São Paulo - SP');
    expect(html).not.toMatch(/Dr\. Exame|Meus Exames|inteligência artificial/i);
    expect(html).not.toContain('<script');
  });
  it('sem timbrado, o cabeçalho é o próprio médico e não sobra rodapé vazio', () => {
    const html = buildExamOrderHtml({ doctor, patientName: 'P', date, exams: ['TSH'] });
    expect(html).toContain('<div class="clinic">Dra. Teste da Silva</div>');
    expect(html).not.toContain('class="foot"');
    expect(html).not.toContain('Indicação clínica');
  });
  it('mais de 12 exames saem em duas colunas; grupos viram subtítulos', () => {
    const many = Array.from({ length: 13 }, (_, i) => `Exame ${i}`);
    expect(buildExamOrderHtml({ doctor, patientName: 'P', date, exams: many })).toContain('class="exams two"');
    const g = buildExamOrderHtml({ doctor, patientName: 'P', date, exams: ['A1', 'B1'], groups: [{ label: 'Grupo A', exams: ['A1'] }, { label: 'Grupo B', exams: ['B1'] }] });
    expect(g).toContain('<div class="group">Grupo A</div>');
  });
  it('tudo que o médico digita é escapado; logo fora do padrão não entra', () => {
    const html = buildExamOrderHtml({ letterhead: { clinicName: '<b>x</b>', logoDataUrl: 'javascript:alert(1)' }, doctor: { name: '"><script>alert(1)</script>' }, patientName: '<img src=x onerror=1>', date, exams: ['<i>TSH</i>'] });
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('&lt;i&gt;TSH&lt;/i&gt;');
    expect(escapeHtml(`a&<>"'`)).toBe('a&amp;&lt;&gt;&quot;&#39;');
  });
  it('receita: itens numerados com quantidade e modo de uso; item sem nome não sai', () => {
    const html = buildPrescriptionHtml({ doctor, patientName: 'Paciente Teste', date, items: [{ name: 'Item de teste 10 mg', quantity: '30 comprimidos', instructions: 'Tomar 1 ao dia.\nPela manhã.' }, { name: ' ', quantity: '', instructions: 'x' }], notes: 'Retorno em 30 dias.' });
    expect(html).toContain('Receituário');
    expect(html).toContain('<span>Item de teste 10 mg</span>');
    expect(html).toContain('<span class="qty">30 comprimidos</span>');
    expect(html).toContain('Tomar 1 ao dia.<br>Pela manhã.');
    expect(html).toContain('Orientações');
    expect(html.match(/<li>/g)).toHaveLength(1);
  });
  it('assinatura do médico: nome e títulos escritos por ele valem na folha; o CRM continua o do cadastro', () => {
    const html = buildExamOrderHtml({ letterhead: { clinicName: 'Clínica', doctorName: 'Dr. Teste Silva', credentials: 'Cirurgia bariátrica e metabólica\nTitular da sociedade de teste', footerNote: 'Atendimento também na unidade 2' }, doctor, patientName: 'P', date, exams: ['TSH'] });
    expect(html).toContain('<b>Dr. Teste Silva</b>CRM-SP 12345<span>Cirurgia bariátrica e metabólica</span><span>Titular da sociedade de teste</span>');
    expect(html).not.toContain('Endocrinologia');
    expect(html).toContain('Atendimento também na unidade 2');
    const plain = buildExamOrderHtml({ letterhead: { clinicName: 'Clínica' }, doctor, patientName: 'P', date, exams: ['TSH'] });
    expect(plain).toContain('<b>Dra. Teste da Silva</b>CRM-SP 12345 · Endocrinologia');
  });
  it('hasLetterhead', () => {
    expect(hasLetterhead(null)).toBe(false);
    expect(hasLetterhead({ clinicName: '  ' })).toBe(false);
    expect(hasLetterhead({ clinicName: 'Clínica' })).toBe(true);
  });
});
