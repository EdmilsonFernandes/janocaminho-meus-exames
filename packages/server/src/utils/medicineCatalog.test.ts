import { describe, it, expect, afterAll } from 'vitest';
import { __setMedicineCatalog, foldText, searchMedicines } from './medicineCatalog';

const P = (p: string, s: string, t = 'S', j = 'V') => ({ p, s, t, j, a: [{ c: '50 mg', f: 'comprimido', u: 'comprimido', r: 'oral', q: [30], qu: 'un' }] });

describe('medicineCatalog', () => {
  afterAll(() => __setMedicineCatalog(null));

  it('busca sem acento/caixa, por nome ou substância; menos de 3 letras não busca', () => {
    __setMedicineCatalog([P('Losartana Potássica', 'Losartana Potássica', 'G'), P('Cozaar', 'Losartana Potássica', 'R'), P('Amoxicilina', 'Amoxicilina', 'G', 'R')]);
    expect(searchMedicines('LOSAR').map((m) => m.p)).toEqual(['Losartana Potássica', 'Cozaar']);
    expect(searchMedicines('potassica').map((m) => m.p)).toContain('Cozaar');
    expect(searchMedicines('lo')).toEqual([]);
    expect(searchMedicines('zzz')).toEqual([]);
    expect(foldText('  Ácido  Fólico ')).toBe('acido folico');
  });

  it('nome que começa pelo termo vem antes de quem só tem o termo na substância; genérico antes de marca', () => {
    __setMedicineCatalog([P('Zetron', 'Bupropiona', 'S'), P('Bupropiona', 'Cloridrato de Bupropiona', 'G'), P('Bup', 'Bupropiona', 'R')]);
    expect(searchMedicines('bup').map((m) => m.p)).toEqual(['Bupropiona', 'Bup', 'Zetron']);
  });

  it('o catálogo de verdade carrega e acha um genérico comum, sem campo de dose', () => {
    __setMedicineCatalog(null);
    const hit = searchMedicines('losartana')[0];
    expect(hit).toBeTruthy();
    expect(hit.a.length).toBeGreaterThan(0);
    expect(Object.keys(hit.a[0]).sort()).toEqual(['c', 'f', 'q', 'qu', 'r', 'u']);
  });
});
