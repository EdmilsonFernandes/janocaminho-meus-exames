import { describe, it, expect } from 'vitest';
import { computeIdentityMatch, computeNameMatch } from '../src/extraction/pipeline';
import { isExcludedByIdentity, isUnattestedNameMismatch } from '../src/utils/examIdentity';
import { cpfFingerprint } from '../src/utils/cpf';

const CPF_A = '123.456.789-09';
const CPF_B = '987.654.321-00';

describe('computeIdentityMatch — gate de identidade (bloqueia bônus de 1º exame se CPF diverge)', () => {
  it('CPF do doc = CPF do perfil → cpfMatch true (identidade OK → ganha bônus)', () => {
    const m = computeIdentityMatch({ patientCpf: CPF_A }, { cpfHash: cpfFingerprint(CPF_A) });
    expect(m.method).toBe('cpf');
    expect(m.cpfMatch).toBe(true);
    expect(m.mismatch).toBe(false);
  });

  it('CPF do doc ≠ CPF do perfil → cpfMatch false (hard_block → BLOQUEIA bônus, anti-farm)', () => {
    const m = computeIdentityMatch({ patientCpf: CPF_A }, { cpfHash: cpfFingerprint(CPF_B) });
    expect(m.method).toBe('cpf');
    expect(m.cpfMatch).toBe(false);
    expect(m.mismatch).toBe(true);
    expect(m.severity).toBe('hard_block');
  });

  it('doc sem CPF → name_fallback (não invalida → concede, não há como comparar)', () => {
    const m = computeIdentityMatch({}, { cpfHash: cpfFingerprint(CPF_A) });
    expect(m.method).toBe('name_fallback');
    expect(m.cpfMatch).toBeNull();
    expect(m.mismatch).toBe(false);
  });

  it('perfil sem cpfHash → name_fallback (usuário sem CPF cadastrado)', () => {
    const m = computeIdentityMatch({ patientCpf: CPF_A }, { cpfHash: null });
    expect(m.method).toBe('name_fallback');
    expect(m.cpfMatch).toBeNull();
  });

  it('aceita CPF em chaves alternativas (cpf / patientCPF)', () => {
    expect(computeIdentityMatch({ cpf: CPF_A }, { cpfHash: cpfFingerprint(CPF_A) }).cpfMatch).toBe(true);
    expect(computeIdentityMatch({ patientCPF: CPF_A }, { cpfHash: cpfFingerprint(CPF_A) }).cpfMatch).toBe(true);
  });
});

describe('computeNameMatch & isExcludedByIdentity — exame de outra pessoa não entra em timeline nem gera bônus', () => {
  it('nome diferente sem CPF → mismatch true e excluído dos agregados', () => {
    const nm = computeNameMatch('Edmilson Fernandes dos Santos', 'Conta Fake Teste');
    expect(nm.mismatch).toBe(true);
    const raw = { identityMatch: { method: 'name_fallback', cpfMatch: null }, nameMatch: nm };
    expect(isUnattestedNameMismatch(raw)).toBe(true);
    expect(isExcludedByIdentity(raw)).toBe(true);
  });

  it('perfil com primeiro nome contido no laudo completo não dá falso-positivo', () => {
    expect(computeNameMatch('EDMILSON FERNANDES DOS SANTOS', 'Edmilson').mismatch).toBe(false);
    expect(computeNameMatch('Maria Aparecida Silva', 'Maria Silva').mismatch).toBe(false);
  });

  it('CPF batendo OU atesto manual libera o exame nos agregados', () => {
    const nm = computeNameMatch('Maria Solteira', 'Maria Casada');
    expect(isExcludedByIdentity({ identityMatch: { method: 'cpf', cpfMatch: true }, nameMatch: nm })).toBe(false);
    expect(isExcludedByIdentity({ identityMatch: { method: 'name_fallback', cpfMatch: null }, nameMatch: nm, nameAttested: true })).toBe(false);
  });
});
