import { describe, it, expect } from 'vitest';
import { EXAM_GUIDES, buildExamOrderHtml, buildExamOrderText, buildPrescriptionHtml, buildPrescriptionText, crmLabel, escapeHtml, hasLetterhead, normalizeRoute } from './clinicDoc';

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

const SIG = 'data:image/png;base64,iVBORw0KGgo=';
const CLINIC = { clinicName: 'Clínica Exemplo', address: 'Rua A, 10', cityUf: 'São Paulo - SP', phone: '(11) 0000-0000' };

describe('clinicDoc — convênio, numeração, guias separadas e assinatura', () => {
  it('convênio sai ao lado do paciente; sem convênio a linha fica como era', () => {
    const withPlan = buildExamOrderHtml({ doctor, patientName: 'Paciente Teste', date, exams: ['TSH'], convenio: 'Unimed' });
    expect(withPlan).toContain('<b>Paciente:</b> Paciente Teste · <b>Convênio:</b> Unimed');
    expect(withPlan).toContain('04/12/2026');
    expect(withPlan).not.toContain('Convênio:</b> &lt;');
    const noPlan = buildExamOrderHtml({ doctor, patientName: 'Paciente Teste', date, exams: ['TSH'], convenio: '   ' });
    expect(noPlan).toContain('<b>Paciente:</b> Paciente Teste</span>');
    expect(noPlan).not.toContain('Convênio');
    // texto digitado é escapado
    expect(buildExamOrderHtml({ doctor, patientName: 'P', date, exams: ['TSH'], convenio: '<b>x</b>' })).toContain('<b>Convênio:</b> &lt;b&gt;x&lt;/b&gt;');
    // a receita também leva
    expect(buildPrescriptionHtml({ doctor, patientName: 'P', date, items: [{ name: 'A', quantity: '', instructions: '' }], convenio: 'Amil' })).toContain('<b>Convênio:</b> Amil');
  });

  it('lista numerada: contagem corrida, sem recomeçar nos subtítulos de grupo', () => {
    const html = buildExamOrderHtml({ doctor, patientName: 'P', date, exams: ['A1', 'A2', 'B1'], groups: [{ label: 'Grupo A', exams: ['A1', 'A2'] }, { label: 'Grupo B', exams: ['B1'] }] });
    expect(html).toContain('<div class="examwrap">');
    expect(html.match(/<div class="group">/g)).toHaveLength(2);
    // a contagem mora num único elemento (a numeração segue entre os grupos) e é incrementada por item
    expect(html.match(/\.examwrap \{ counter-reset: ex; \}/g)).toHaveLength(1);
    expect(html.match(/counter-increment: ex/g)).toHaveLength(1);
    expect(html).toContain(`content: counter(ex) '.'`);
    expect(html).toContain('<li>A1</li><li>A2</li>');
  });

  it('assinatura digitalizada entra no bloco de assinatura; sem ela fica o espaço para assinar e carimbar', () => {
    const withSig = buildExamOrderHtml({ letterhead: CLINIC, doctor, patientName: 'P', date, exams: ['TSH'], signatureDataUrl: SIG });
    expect(withSig).toContain('class="sign digital"');
    expect(withSig).toContain(`<img class="sig" src="${SIG}" alt="">`);
    expect(withSig).not.toContain('assinatura e carimbo');
    expect(withSig).toContain('<b>Dra. Teste da Silva</b>');
    // fora do padrão de imagem embutida não entra (mesma regra do logo)
    const bad = buildExamOrderHtml({ doctor, patientName: 'P', date, exams: ['TSH'], signatureDataUrl: 'javascript:alert(1)' });
    expect(bad).toContain('class="sign"');
    expect(bad).toContain('assinatura e carimbo');
    expect(bad).not.toContain('javascript:');
    expect(buildPrescriptionHtml({ doctor, patientName: 'P', date, items: [{ name: 'A', quantity: '', instructions: '' }], signatureDataUrl: SIG })).toContain('class="sign digital"');
  });

  it('guias separadas: laboratório e imagem saem em duas folhas no mesmo documento, cada uma completa', () => {
    const html = buildExamOrderHtml({ letterhead: CLINIC, doctor, patientName: 'Paciente Teste', date, exams: ['TSH', 'Endoscopia digestiva alta', 'Ultrassom de abdome total', 'T4 livre'], indication: 'Investigar', convenio: 'Unimed', splitGuides: true });
    expect(html.match(/<div class="sheet">/g)).toHaveLength(2);
    expect(html).toContain(`<h1>${EXAM_GUIDES.laboratorio}</h1>`);
    expect(html).toContain(`<h1>${EXAM_GUIDES.imagem}</h1>`);
    const [lab, img] = html.split('<div class="sheet">').slice(1);
    expect(lab).toContain('<li>TSH</li><li>T4 livre</li>');
    expect(lab).not.toContain('Endoscopia digestiva alta');
    expect(img).toContain('<li>Endoscopia digestiva alta</li><li>Ultrassom de abdome total</li>');
    // cada guia se sustenta sozinha: paciente, convênio, indicação, assinatura
    for (const part of [lab, img]) {
      expect(part).toContain('<b>Paciente:</b> Paciente Teste · <b>Convênio:</b> Unimed');
      expect(part).toContain('Indicação clínica');
      expect(part).toContain('<b>Dra. Teste da Silva</b>');
    }
    // rodapé uma vez só (no papel ele é fixo e se repete); quebra de página entre as folhas
    expect(html.match(/class="foot"/g)).toHaveLength(1);
    expect(html).toContain('.sheet + .sheet { break-before: page;');
    expect(html).not.toContain('<h1>Solicitação de exames</h1>');
  });

  it('sem as duas categorias (ou com a opção desligada) sai uma folha como sempre', () => {
    const onlyLab = buildExamOrderHtml({ doctor, patientName: 'P', date, exams: ['TSH', 'T4 livre'], splitGuides: true });
    expect(onlyLab.match(/<div class="sheet">/g)).toHaveLength(1);
    expect(onlyLab).toContain('<h1>Solicitação de exames</h1>');
    const onlyImg = buildExamOrderHtml({ doctor, patientName: 'P', date, exams: ['Colonoscopia'], splitGuides: true });
    expect(onlyImg.match(/<div class="sheet">/g)).toHaveLength(1);
    const off = buildExamOrderHtml({ doctor, patientName: 'P', date, exams: ['TSH', 'Colonoscopia'] });
    expect(off.match(/<div class="sheet">/g)).toHaveLength(1);
    expect(off).toContain('<li>TSH</li><li>Colonoscopia</li>');
  });

  it('guias separadas respeitam os subtítulos de grupo', () => {
    const html = buildExamOrderHtml({ doctor, patientName: 'P', date, exams: ['TSH', 'Colonoscopia', 'Endoscopia digestiva alta', 'Ultrassom de abdome total'], groups: [{ label: 'Tireoide', exams: ['TSH'] }, { label: 'Endoscopia', exams: ['Colonoscopia', 'Endoscopia digestiva alta'] }, { label: 'Imagem', exams: ['Ultrassom de abdome total'] }], splitGuides: true });
    const [lab, img] = html.split('<div class="sheet">').slice(1);
    // guia com um grupo só não ganha subtítulo (o título da folha já diz o que é)
    expect(lab).toContain('<li>TSH</li>');
    expect(lab).not.toContain('class="group"');
    expect(img).toContain('<div class="group">Endoscopia</div>');
    expect(img).toContain('<div class="group">Imagem</div>');
    expect(img).not.toContain('Tireoide');
    expect(img).toContain('<ol class="exams"><li>Colonoscopia</li><li>Endoscopia digestiva alta</li></ol>');
    expect(img).toContain('<ol class="exams"><li>Ultrassom de abdome total</li></ol>');
    // a numeração segue entre os grupos: uma contagem só, incrementada a cada item
    expect(html.match(/counter-reset: ex/g)).toHaveLength(1);
  });
});

describe('clinicDoc — receita por via e texto do WhatsApp', () => {
  const item = (name: string, via?: string, duration?: string) => ({ name, quantity: name === 'D' ? '1 caixa' : '', instructions: name === 'A' ? 'Tomar 1 ao dia.' : '', via, duration });

  it('itens agrupados por via, com a via como título e a duração na linha do item', () => {
    const html = buildPrescriptionHtml({ doctor, patientName: 'P', date, items: [item('A', 'USO ORAL', '3 meses'), item('B', 'USO SUBCUTÂNEO', 'Uso contínuo'), item('C', 'via inventada'), item('D', 'USO ORAL')] });
    expect(html.match(/<div class="via">USO ORAL<\/div>/g)).toHaveLength(1); // um grupo só, mesmo com 2 itens
    expect(html).toContain('<div class="via">USO SUBCUTÂNEO</div>');
    // sem via (ou com via que não existe) fica no fim, sem título
    expect(html.indexOf('<span>C</span>')).toBeGreaterThan(html.indexOf('USO SUBCUTÂNEO'));
    expect(html).not.toContain('via inventada');
    // duração na linha do item
    expect(html).toContain('<span class="dur">3 meses</span>');
    expect(html).toContain('<span class="dur">Uso contínuo</span>');
    // item com quantidade e sem duração não ganha o campo
    expect(html).toContain('<span class="qty">1 caixa</span></div>');
    expect(html).toContain('Tomar 1 ao dia.');
    // numeração corrida entre os grupos
    expect(html.match(/<div class="rxwrap"/g)).toHaveLength(1);
    expect(html.match(/<ol class="rx( loose)?">/g)).toHaveLength(3);
    // a lista sem via vem depois dos grupos: leva uma divisória para não parecer do grupo de cima
    expect(html.match(/<ol class="rx loose">/g)).toHaveLength(1);
    expect(html.indexOf('<ol class="rx loose">')).toBeGreaterThan(html.indexOf('USO SUBCUTÂNEO'));
    // sem nenhum grupo com via não há divisória
    expect(buildPrescriptionHtml({ doctor, patientName: 'P', date, items: [item('A'), item('B')] })).not.toContain('<ol class="rx loose">');
    expect(html).toContain('Receituário');
    expect(normalizeRoute('uso oral')).toBe('USO ORAL');
    expect(normalizeRoute('USO SUBCUTÂNEO')).toBe('USO SUBCUTÂNEO');
    expect(normalizeRoute('')).toBe('');
    expect(normalizeRoute(undefined)).toBe('');
    expect(normalizeRoute('INTRAVENOSA')).toBe('');
  });

  it('sem via nenhuma a receita sai como antes (sem título de grupo)', () => {
    const html = buildPrescriptionHtml({ doctor, patientName: 'P', date, items: [item('A'), item('B')] });
    expect(html).not.toContain('class="via"');
    expect(html.match(/<li>/g)).toHaveLength(2);
  });

  it('texto do pedido para o WhatsApp', () => {
    expect(buildExamOrderText({ doctor, patientName: 'Paciente Teste', date, convenio: 'Unimed', exams: ['TSH', 'T4 livre'], indication: 'Rotina' })).toBe(
      ['Pedido de exames', 'Paciente: Paciente Teste · Convênio: Unimed', 'Data: 04/12/2026', '', '1. TSH', '2. T4 livre', '', 'Indicação clínica: Rotina', '', 'Dra. Teste da Silva · CRM-SP 12345 · Endocrinologia'].join('\n'),
    );
    expect(buildExamOrderText({ doctor, patientName: 'P', date, exams: [] })).not.toContain('Indicação');
  });

  it('texto da receita para o WhatsApp: via como título, duração na linha, numeração corrida', () => {
    const text = buildPrescriptionText({ doctor, patientName: 'P', date, items: [item('A', 'USO ORAL', '3 meses'), item('B', 'USO SUBCUTÂNEO'), item('C')], notes: 'Retorno em 30 dias.' });
    expect(text).toBe(
      ['Receita', 'Paciente: P', 'Data: 04/12/2026', '', 'USO ORAL', '', '1. A — 3 meses', 'Tomar 1 ao dia.', '', 'USO SUBCUTÂNEO', '', '2. B', '', '3. C', '', 'Orientações: Retorno em 30 dias.', '', 'Dra. Teste da Silva · CRM-SP 12345 · Endocrinologia'].join('\n'),
    );
  });
});
