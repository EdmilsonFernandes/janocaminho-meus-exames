import { describe, it, expect } from 'vitest';
import { suggestEmailFix, looksLikeCrm } from './loginHints';

describe('suggestEmailFix', () => {
  it('corrige domínio com erro de digitação', () => {
    expect(suggestEmailFix('paulo@gotmail.com')).toBe('paulo@hotmail.com');
    expect(suggestEmailFix('ana@gmial.com')).toBe('ana@gmail.com');
    expect(suggestEmailFix('ana@gmail.con')).toBe('ana@gmail.com');
    expect(suggestEmailFix('ze@yahoo.com.bt')).toBe('ze@yahoo.com.br');
  });
  it('não sugere quando o domínio é conhecido ou totalmente diferente', () => {
    expect(suggestEmailFix('ana@gmail.com')).toBeNull();
    expect(suggestEmailFix('ana@empresa.com.br')).toBeNull();
    expect(suggestEmailFix('sem-arroba')).toBeNull();
  });
});

describe('looksLikeCrm', () => {
  it('reconhece CRM', () => {
    expect(looksLikeCrm('116739')).toBe(true);
    expect(looksLikeCrm('116739-SP')).toBe(true);
    expect(looksLikeCrm('CRM 116739/SP')).toBe(true);
  });
  it('não confunde e-mail nem texto', () => {
    expect(looksLikeCrm('a@b.com')).toBe(false);
    expect(looksLikeCrm('maria')).toBe(false);
    expect(looksLikeCrm('123')).toBe(false);
  });
});
