// @vitest-environment node
/**
 * Utilitários dos cruzamentos (frente CROSS): validação do shape do servidor (payload
 * estranho nunca vaza pro render), ordem atenção → positivo → info e a rota da pergunta.
 */
import { describe, expect, it } from 'vitest';
import {
  CROSSINGS_CTA, CROSSINGS_FOOTER, CROSSINGS_NOTICE, KIND_LABEL, TONE_LABEL,
  parseCrossings, questionRoute, sortCrossings, crossingsUrl, type Crossing,
} from './crossings';

const mk = (over: Partial<Crossing>): Crossing => ({
  id: 'peso_glicemia', kind: 'peso', tone: 'positive', title: 'Peso e açúcar no sangue caíram juntos',
  text: 'No mesmo período…', questionForDoctor: 'Essa evolução está de acordo com o plano?',
  source: { label: 'ADA 2026' }, period: { from: '2026-08-05T12:00:00.000Z', to: '2026-11-13T12:00:00.000Z' },
  facts: [{ label: 'Peso', value: '92,4 → 88,1 kg' }], ...over,
});

describe('parseCrossings — shape do servidor', () => {
  it('payload não-objeto ou sem items → []', () => {
    expect(parseCrossings(null)).toEqual([]);
    expect(parseCrossings(undefined)).toEqual([]);
    expect(parseCrossings('x')).toEqual([]);
    expect(parseCrossings({})).toEqual([]);
    expect(parseCrossings({ items: 'nope' })).toEqual([]);
    expect(parseCrossings({ items: [] })).toEqual([]);
  });

  it('descarta item sem id/título/texto/pergunta e mantém os válidos', () => {
    const out = parseCrossings({ items: [null, {}, { id: 'x' }, mk({ title: '' }), mk({ text: '   ' }), mk({ questionForDoctor: '' }), mk({})] });
    expect(out.length).toBe(1);
    expect(out[0].id).toBe('peso_glicemia');
    expect(out[0].facts).toEqual([{ label: 'Peso', value: '92,4 → 88,1 kg' }]);
    expect(out[0].source).toEqual({ label: 'ADA 2026' });
  });

  it('tom desconhecido vira "info" (nunca "bom sinal"); fatos inválidos são filtrados', () => {
    const badFacts = [{ label: 'Ok', value: '1' }, null, { label: 3, value: '2' }, { label: 'sem valor' }] as unknown as Crossing['facts'];
    const out = parseCrossings({ items: [mk({ tone: 'xyz' as Crossing['tone'], facts: badFacts })] });
    expect(out[0].tone).toBe('info');
    expect(out[0].facts).toEqual([{ label: 'Ok', value: '1' }]);
  });

  it('período faltante não quebra (strings vazias); kind desconhecido vira string vazia', () => {
    const raw = mk({});
    const out = parseCrossings({ items: [{ ...raw, period: undefined, kind: 42 } as unknown as Crossing] });
    expect(out[0].period).toEqual({ from: '', to: '' });
    expect(out[0].kind).toBe('');
  });

  it('ordena atenção → positivo → info (mesma ordem do servidor)', () => {
    const out = parseCrossings({ items: [mk({ id: 'i', tone: 'info' }), mk({ id: 'p', tone: 'positive' }), mk({ id: 'a', tone: 'attention' })] });
    expect(out.map((c) => c.id)).toEqual(['a', 'p', 'i']);
    expect(sortCrossings([mk({ id: 'i', tone: 'info' }), mk({ id: 'p', tone: 'positive' }), mk({ id: 'a', tone: 'attention' })]).map((c) => c.id)).toEqual(['a', 'p', 'i']);
  });
});

describe('rotas e textos fixos', () => {
  it('botão leva a /perguntas com a pergunta pronta (contrato ?ask= do Chat)', () => {
    expect(questionRoute(mk({ questionForDoctor: 'Meu peso caiu 4,7% — segue o plano?' }))).toBe(`/perguntas?ask=${encodeURIComponent('Meu peso caiu 4,7% — segue o plano?')}`);
    expect(questionRoute(mk({ questionForDoctor: 'x'.repeat(1500) })).length).toBeLessThan(1500); // corta em 1000 como a tela de perguntas
  });

  it('URL leva o paciente selecionado quando existe', () => {
    expect(crossingsUrl('abc')).toMatch(/\/api\/crossings\?patientId=abc$/);
    expect(crossingsUrl(null)).toMatch(/\/api\/crossings$/);
  });

  it('gravidade sempre em palavra + textos de segurança presentes', () => {
    expect(TONE_LABEL).toEqual({ positive: 'Bom sinal', attention: 'Vale atenção', info: 'Saiba mais' });
    expect(KIND_LABEL.peso).toBe('Peso × exame');
    expect(CROSSINGS_NOTICE).toContain('não provam causa');
    expect(CROSSINGS_FOOTER).toContain('sem IA');
    expect(CROSSINGS_FOOTER).toContain('não substitui a avaliação médica');
    expect(CROSSINGS_CTA).toBe('Levar pergunta para a consulta');
  });
});
