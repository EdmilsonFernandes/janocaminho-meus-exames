// @vitest-environment node
// Configuração de documentos do médico (assinatura e timbrados múltiplos) — regras puras.
import { describe, it, expect } from 'vitest';
import { EMPTY_LETTERHEAD } from '../../../utils/clinicDoc';
import { activeProfilePatch, parseDocSettings, profilesPatch, serverHasDocExtras, type LetterheadProfile } from './useDocSettings';

const LH = (name: string) => ({ ...EMPTY_LETTERHEAD, clinicName: name });

describe('parseDocSettings — servidor antigo não quebra, servidor novo entrega os campos', () => {
  it('resposta vazia ou inválida vira configuração vazia', () => {
    expect(parseDocSettings(null)).toEqual({ letterhead: null, examKits: [], rxTemplates: [], signatureDataUrl: '', letterheads: [], activeLetterheadId: null });
    expect(parseDocSettings('x')).toEqual(parseDocSettings(null));
  });

  it('servidor antigo (sem os campos novos): timbrado, kits e modelos como antes, sem assinatura e sem lista', () => {
    const d = parseDocSettings({ letterhead: LH('Clínica A'), examKits: [{ id: 'k', name: 'Kit', exams: ['TSH'] }], rxTemplates: [] });
    expect(d.letterhead?.clinicName).toBe('Clínica A');
    expect(d.examKits).toHaveLength(1);
    expect(d.signatureDataUrl).toBe('');
    expect(d.letterheads).toEqual([]);
    expect(d.activeLetterheadId).toBeNull();
    expect(serverHasDocExtras({ letterhead: LH('A'), examKits: [], rxTemplates: [] })).toBe(false);
  });

  it('servidor novo: assinatura, lista de timbrados (entrada inválida é descartada) e o ativo', () => {
    const r = {
      letterhead: LH('IATO'), examKits: [], rxTemplates: [],
      signatureDataUrl: 'data:image/png;base64,AAAA',
      letterheads: [{ id: 'a', label: 'Particular', letterhead: LH('Particular') }, { id: '', label: 'sem id', letterhead: LH('x') }, { id: 'c', label: 'sem timbrado' }, null, 'texto'],
      activeLetterheadId: 'a',
    };
    const d = parseDocSettings(r);
    expect(d.signatureDataUrl).toBe('data:image/png;base64,AAAA');
    expect(d.letterheads.map((p: LetterheadProfile) => p.id)).toEqual(['a']);
    expect(d.activeLetterheadId).toBe('a');
    expect(serverHasDocExtras(r)).toBe(true);
    // assinatura que não é texto não entra
    expect(parseDocSettings({ signatureDataUrl: 12 }).signatureDataUrl).toBe('');
  });
});

describe('profilesPatch / activeProfilePatch — o ativo é sempre o timbrado dos documentos', () => {
  const list: LetterheadProfile[] = [{ id: 'a', label: 'Particular', letterhead: LH('Particular') }, { id: 'b', label: 'IATO', letterhead: LH('IATO') }];

  it('salva a lista com o ativo pedido; ativo inexistente cai no primeiro; lista vazia é erro', () => {
    expect(profilesPatch(list, 'b')).toEqual({ letterhead: LH('IATO'), letterheads: list, activeLetterheadId: 'b' });
    expect(profilesPatch(list, null)).toMatchObject({ letterhead: LH('Particular'), activeLetterheadId: 'a' });
    expect(profilesPatch(list, 'zzz')).toMatchObject({ activeLetterheadId: 'a' });
    expect(typeof profilesPatch([], null)).toBe('string');
  });

  it('editar o timbrado em uso atualiza a cópia da lista e não mexe nos outros', () => {
    const out = activeProfilePatch(list, 'b', LH('IATO novo'));
    expect(out.letterhead).toStrictEqual(LH('IATO novo'));
    expect(out.activeLetterheadId).toBe('b');
    expect(out.letterheads?.map((p) => p.letterhead.clinicName)).toEqual(['Particular', 'IATO novo']);
  });
});
