// @vitest-environment node
/**
 * ExamDetour — parte pura do desvio de documento (pedido de exame, receita, comprovante, vacina, nota fiscal,
 * atestado): a data sugerida, o valor em reais e os rótulos. O diálogo em si precisa de DOM, rede e roteador;
 * fica para o roteiro de navegador.
 */
import { describe, expect, it } from 'vitest';
import { DETOUR_CHIP, DETOUR_LINE, defaultDetourDate, detourCtaLabel, guessCategory, parseBrl, titleFromWhat } from './ExamDetour';

const NOW = new Date(2026, 10, 30, 9, 0, 0); // 30/11/2026, 9h (horário local)

describe('data sugerida para o lembrete do desvio', () => {
  it('usa a data do documento quando é hoje ou depois', () => {
    expect(defaultDetourDate('exam_order', '2026-12-10', NOW)).toBe('2026-12-10');
    expect(defaultDetourDate('exam_order', '2026-11-30', NOW)).toBe('2026-11-30');
  });

  it('data do documento no passado ou ilegível: pedido cai numa semana, comprovante em 3 dias', () => {
    expect(defaultDetourDate('exam_order', '2026-10-02', NOW)).toBe('2026-12-07');
    expect(defaultDetourDate('booking_ticket', '2026-10-02', NOW)).toBe('2026-12-03');
    expect(defaultDetourDate('booking_ticket', '', NOW)).toBe('2026-12-03');
    expect(defaultDetourDate('exam_order', 'amanhã', NOW)).toBe('2026-12-07');
  });

  it('virada de mês e de ano sem erro de arredondamento', () => {
    const fimDeDezembro = new Date(2026, 11, 30, 22, 0, 0);
    expect(defaultDetourDate('exam_order', '', fimDeDezembro)).toBe('2027-01-06');
    expect(defaultDetourDate('booking_ticket', '', new Date(2027, 1, 26))).toBe('2027-03-01');
  });

  it('gasto usa a data do papel ou hoje, nunca uma data futura; atestado (agenda) cai numa semana', () => {
    expect(defaultDetourDate('expense', '2026-11-20', NOW)).toBe('2026-11-20');
    expect(defaultDetourDate('expense', '', NOW)).toBe('2026-11-30');
    expect(defaultDetourDate('expense', '2027-01-10', NOW)).toBe('2026-11-30');
    expect(defaultDetourDate('other', '', NOW)).toBe('2026-12-07');
  });

  it('vacina nunca vem com data sugerida: a data da aplicação é a do comprovante ou a que a pessoa escolher', () => {
    expect(defaultDetourDate('vaccine', '', NOW)).toBe('');
    expect(defaultDetourDate('vaccine', '2026-05-12', NOW)).toBe(''); // a data do papel vai em cada vacina, não no campo comum
  });
});

describe('valor e nome iniciais', () => {
  it('valor em reais: aceita o formato do Brasil e recusa vazio, zero e letra', () => {
    expect(parseBrl('225,00')).toBe(225);
    expect(parseBrl('R$ 1.234,56')).toBe(1234.56);
    expect(parseBrl('30')).toBe(30);
    expect(parseBrl('12.50')).toBe(12.5);
    expect(parseBrl('')).toBeNull();
    expect(parseBrl('   ')).toBeNull();
    expect(parseBrl('0,00')).toBeNull();
    expect(parseBrl('-10')).toBeNull();
    expect(parseBrl('de graça')).toBeNull();
  });

  it('nome do lembrete sai do "o que parece ser", sem artigo nem parêntese', () => {
    expect(titleFromWhat('um atestado médico')).toBe('Atestado médico');
    expect(titleFromWhat('a carteirinha do plano de saúde')).toBe('Carteirinha do plano de saúde');
    expect(titleFromWhat('uma autorização de procedimento (a aprovação do convênio)')).toBe('Autorização de procedimento');
    expect(titleFromWhat(null)).toBe('');
    expect(titleFromWhat(undefined)).toBe('');
  });

  it('categoria inicial do gasto: o leitor da tela de Gastos, e remédio com dose vai para Farmácia', () => {
    expect(guessCategory('Consulta clínica geral')).toBe('Consulta');
    expect(guessCategory('Retorno com cardiologista')).toBe('Consulta');
    expect(guessCategory('Farmácia São João')).toBe('Farmácia');
    expect(guessCategory('Losartana 50 mg')).toBe('Farmácia');
    expect(guessCategory('Endoscopia digestiva alta')).toBe('Procedimento');
    expect(guessCategory('Hemograma completo')).toBe('Exame');
    expect(guessCategory('Taxa de coleta')).toBe('Exame'); // não deu para saber: o mais provável de quem enviou no lugar do exame
    expect(guessCategory('')).toBe('Exame');
  });
});

describe('rótulos do desvio', () => {
  it('todo tipo de documento tem chip, frase e botão', () => {
    for (const k of ['exam_order', 'booking_ticket', 'prescription', 'vaccine', 'expense', 'other'] as const) {
      expect(DETOUR_CHIP[k]).toBeTruthy();
      expect(DETOUR_LINE[k].length).toBeGreaterThan(20);
      expect(detourCtaLabel(k)).toBeTruthy();
    }
    expect(detourCtaLabel('prescription')).toBe('Cadastrar os remédios');
    expect(detourCtaLabel('exam_order')).toBe('Criar lembrete');
    expect(detourCtaLabel('vaccine')).toBe('Registrar em Vacinas');
    expect(detourCtaLabel('expense')).toBe('Lançar em Gastos');
    expect(detourCtaLabel('other')).toBe('Guardar na agenda');
    expect(detourCtaLabel('tipo-desconhecido')).toBe('Criar lembrete');
  });
});
