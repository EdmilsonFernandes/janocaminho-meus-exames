import { describe, it, expect } from 'vitest';
import { defaultRoute, doseOptions, medicineLine, posologyText, quantityText, totalUnits, unitText, type Posology } from './posology';

const base: Posology = { dose: 1, unit: 'comprimido', route: 'oral', freq: '8h', days: 7, when: null };

describe('posology', () => {
  it('escreve a frase a partir dos toques', () => {
    expect(posologyText(base)).toBe('Tomar 1 comprimido por via oral de 8 em 8 horas, por 7 dias.');
    expect(posologyText({ ...base, dose: 2, freq: '12h', days: 'continuo', when: 'após as refeições' })).toBe('Tomar 2 comprimidos por via oral de 12 em 12 horas, uso contínuo, após as refeições.');
    expect(posologyText({ ...base, dose: 0.5, freq: '24h', days: null, when: 'à noite' })).toBe('Tomar ½ comprimido por via oral 1 vez ao dia, à noite.');
    expect(posologyText({ dose: 5, unit: 'mL', route: 'oral', freq: '6h', days: 5, when: null })).toBe('Tomar 5 mL por via oral de 6 em 6 horas, por 5 dias.');
    expect(posologyText({ dose: 20, unit: 'gota', route: 'oral', freq: 'sn', days: null, when: null })).toBe('Tomar 20 gotas por via oral se necessário.');
    expect(posologyText({ dose: 2, unit: 'jato', route: 'inalatória', freq: '12h', days: 30, when: null })).toBe('Inalar 2 jatos de 12 em 12 horas, por 30 dias.');
    expect(posologyText({ dose: 1, unit: 'aplicação', route: 'tópica', freq: '12h', days: 10, when: null })).toBe('Aplicar 1 aplicação na área afetada de 12 em 12 horas, por 10 dias.');
    expect(posologyText({ dose: 1, unit: 'gota', route: 'oftálmica', freq: '8h', days: 1, when: null })).toBe('Pingar 1 gota em cada olho de 8 em 8 horas, por 1 dia.');
  });
  it('sem frequência não escreve frase pela metade', () => {
    expect(posologyText({ ...base, freq: null })).toBe('');
    expect(posologyText({ ...base, dose: 0 })).toBe('');
  });
  it('conta as unidades do tratamento (contínuo = 30 dias; se necessário não conta)', () => {
    expect(totalUnits(base)).toBe(21);
    expect(totalUnits({ ...base, freq: '24h', days: 'continuo' })).toBe(30);
    expect(totalUnits({ ...base, freq: 'semanal', days: 28 })).toBe(4);
    expect(totalUnits({ ...base, freq: 'sn' })).toBeNull();
    expect(totalUnits({ ...base, days: null })).toBeNull();
  });
  it('quantidade: menor caixa que cobre o tratamento, ou várias da maior; ignora embalagem hospitalar', () => {
    expect(quantityText(base, { q: [15, 21, 30, 280, 500], qu: 'un' })).toBe('1 caixa com 21 comprimidos');
    expect(quantityText({ ...base, days: 14 }, { q: [15, 21, 30, 500], qu: 'un' })).toBe('2 caixas com 30 comprimidos');
    expect(quantityText({ ...base, freq: '24h', days: 'continuo' }, { q: [30, 60, 600], qu: 'un' })).toBe('1 caixa com 30 comprimidos');
    expect(quantityText({ dose: 5, unit: 'mL', route: 'oral', freq: '8h', days: 7, when: null }, { q: [60, 150], qu: 'mL' })).toBe('1 frasco de 150 mL');
  });
  it('sem tamanho de caixa conta as unidades; gotas, jatos e pomadas saem por frasco/unidade; "se necessário" fica em branco', () => {
    expect(quantityText(base)).toBe('21 comprimidos');
    expect(quantityText({ ...base, unit: 'cápsula' }, { q: [100], qu: 'mL' })).toBe('21 cápsulas');
    expect(quantityText({ dose: 20, unit: 'gota', route: 'oral', freq: '6h', days: 3, when: null }, { q: [20], qu: 'mL' })).toBe('1 frasco');
    expect(quantityText({ dose: 1, unit: 'aplicação', route: 'tópica', freq: '12h', days: 10, when: null })).toBe('1 unidade');
    expect(quantityText({ ...base, freq: 'sn' }, { q: [30], qu: 'un' })).toBe('');
  });
  it('apoios', () => {
    expect(unitText('aplicação', 2)).toBe('aplicações');
    expect(unitText('mL', 5)).toBe('mL');
    expect(defaultRoute('jato')).toBe('inalatória');
    expect(doseOptions('comprimido')).toContain(0.5);
    expect(medicineLine('Losartana Potássica', { c: '50 mg', f: 'comprimido revestido' })).toBe('Losartana Potássica 50 mg, comprimido revestido');
  });
});
