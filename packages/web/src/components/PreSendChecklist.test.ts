// @vitest-environment node
/**
 * Aviso pré-envio pelo NOME do arquivo (30/11): pedido, receita, comprovante e afins avisam antes de gastar
 * envio; resultado e foto de câmera não atrapalham ninguém.
 */
import { describe, expect, it } from 'vitest';
import { shortFileName, suspectDocName } from './PreSendChecklist';

describe('aviso pré-envio pelo nome do arquivo', () => {
  it('pedido, receita, comprovante, atestado, vacina e nota fiscal avisam, com acento ou sem', () => {
    expect(suspectDocName([{ name: 'pedido_de_exames.pdf' }])).toEqual({ name: 'pedido_de_exames.pdf', what: 'um pedido de exame' });
    expect(suspectDocName([{ name: 'Solicitação de exames Dr Carlos.pdf' }])?.what).toBe('um pedido de exame');
    expect(suspectDocName([{ name: 'receita.jpg' }])?.what).toBe('uma receita');
    expect(suspectDocName([{ name: 'Prescricão_médica.pdf' }])?.what).toBe('uma receita');
    expect(suspectDocName([{ name: 'comprovante_de_agendamento.pdf' }])?.what).toBe('um comprovante de agendamento');
    expect(suspectDocName([{ name: 'Confirmacao_Hemograma.pdf' }])?.what).toBe('um comprovante de agendamento');
    expect(suspectDocName([{ name: 'atestado.jpeg' }])?.what).toBe('um atestado');
    expect(suspectDocName([{ name: 'cartao_de_vacina.png' }])?.what).toBe('um comprovante de vacina');
    expect(suspectDocName([{ name: 'NOTA FISCAL 1234.pdf' }])?.what).toBe('uma nota fiscal ou recibo');
    expect(suspectDocName([{ name: 'boleto.pdf' }])?.what).toBe('uma nota fiscal ou recibo');
    expect(suspectDocName([{ name: 'guia_tiss.pdf' }])?.what).toBe('um documento do plano de saúde');
  });

  it('resultado, laudo e foto de câmera não avisam', () => {
    // laboratório nomeia assim: tem "pedido", mas é o resultado
    expect(suspectDocName([{ name: 'resultado_do_pedido_123456.pdf' }])).toBeNull();
    expect(suspectDocName([{ name: 'Laudo_Hemograma_2026-11-30.pdf' }])).toBeNull();
    expect(suspectDocName([{ name: 'IMG_20261130_101522.jpg' }])).toBeNull();
    expect(suspectDocName([{ name: 'WhatsApp Image 2026-11-30 at 10.15.00.jpeg' }])).toBeNull();
    expect(suspectDocName([{ name: 'Hemograma completo.pdf' }])).toBeNull();
    expect(suspectDocName([])).toBeNull();
  });

  it('com vários arquivos, vale o primeiro que parece não ser resultado', () => {
    expect(suspectDocName([{ name: 'Hemograma.pdf' }, { name: 'receita.pdf' }, { name: 'atestado.pdf' }])?.name).toBe('receita.pdf');
  });

  it('nome longo é encurtado no meio para caber no aviso', () => {
    const longo = 'pedido_de_exames_dr_carlos_alberto_souza_2026_11_30.pdf';
    const curto = shortFileName(longo);
    expect(curto.length).toBeLessThan(40);
    expect(curto.startsWith('pedido_de_')).toBe(true);
    expect(curto.endsWith('.pdf')).toBe(true);
    expect(shortFileName('receita.pdf')).toBe('receita.pdf');
  });
});
