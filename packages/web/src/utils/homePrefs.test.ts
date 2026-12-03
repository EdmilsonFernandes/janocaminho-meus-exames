// @vitest-environment node
/**
 * Preferências da Home — lado do app (plano de evolução, 03/12/26). As partes puras: a resposta do
 * servidor vira um estado sempre válido (dado torto nunca quebra a Home) e o patch otimista aplica
 * na hora o que o toque pediu (inclusive dispensar item "Para você" e limpar a sugestão de atalhos).
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../config', () => ({ API_URL: 'http://test/api', token: () => null }));

import {
  DEFAULT_HOME_PREFERENCES, applyHomePrefsPatch, forYouHiddenKey, hideHomeCard, isHomeCardHidden, normalizeHomePreferences,
} from './homePrefs';

const iso = '2026-12-10T00:00:00.000Z';

describe('normalizeHomePreferences', () => {
  it('resposta vazia ou torta vira o padrão completo', () => {
    expect(normalizeHomePreferences({})).toEqual(DEFAULT_HOME_PREFERENCES);
    expect(normalizeHomePreferences(null)).toEqual(DEFAULT_HOME_PREFERENCES);
    expect(normalizeHomePreferences('lixo')).toEqual(DEFAULT_HOME_PREFERENCES);
  });

  it('mantém o que é válido e descarta o que não é (rotas repetidas, meta fora de 2–5, data inválida, item sem título)', () => {
    const p = normalizeHomePreferences({
      homeMode: 'classic',
      pinned: ['/chat', '/chat', 42, 'https://evil.com', '/medicamentos', '/familia', '/diario', '/faq', '/perfil'],
      hiddenCards: ['welcome-back', 'for-you:retest', 'welcome-back'],
      workoutGoal: 7,
      workoutPausedUntil: 'amanhã',
      checklistDismissedAt: iso,
      forYou: [
        { key: 'retest', route: '/exams/create', title: 'Hora de repetir o exame', reason: 'prazo', badge: 'vence hoje', urgency: 'high' },
        { key: 'x', route: '/x' },
        { key: 'medicamentos', route: '/medicamentos', title: 'Remédios', reason: 'Sua rotina', urgency: 'alta' },
      ],
      suggestedPinned: ['/exams', '/alterados'],
    });
    expect(p).toEqual({
      homeMode: 'classic',
      pinned: ['/chat', '/medicamentos', '/familia', '/diario'],
      hiddenCards: ['welcome-back', 'for-you:retest'],
      workoutGoal: null,
      workoutPausedUntil: null,
      checklistDismissedAt: iso,
      forYou: [
        { key: 'retest', route: '/exams/create', title: 'Hora de repetir o exame', reason: 'prazo', badge: 'vence hoje', urgency: 'high' },
        { key: 'medicamentos', route: '/medicamentos', title: 'Remédios', reason: 'Sua rotina', badge: undefined, urgency: 'normal' },
      ],
      suggestedPinned: ['/exams', '/alterados'],
    });
  });

  it("homeMode desconhecido cai em 'adaptive'; meta 2..5 inteira passa", () => {
    expect(normalizeHomePreferences({ homeMode: 'x' }).homeMode).toBe('adaptive');
    expect(normalizeHomePreferences({ workoutGoal: 3 }).workoutGoal).toBe(3);
    expect(normalizeHomePreferences({ workoutGoal: 2.5 }).workoutGoal).toBeNull();
  });
});

describe('applyHomePrefsPatch — o que a tela mostra na hora do toque', () => {
  const base = normalizeHomePreferences({
    pinned: [], suggestedPinned: ['/exams', '/alterados'],
    forYou: [
      { key: 'retest', route: '/exams/create', title: 'Hora de repetir o exame', reason: 'prazo', urgency: 'high' },
      { key: 'medicamentos', route: '/medicamentos', title: 'Remédios', reason: 'Sua rotina', badge: '2 em uso', urgency: 'normal' },
    ],
  });

  it('fixar atalhos na hora limpa a sugestão (e a ordem da Home junto, se vier)', () => {
    const p = applyHomePrefsPatch(base, { pinned: ['/chat', '/faq'], homeMode: 'classic' });
    expect(p.pinned).toEqual(['/chat', '/faq']);
    expect(p.suggestedPinned).toEqual([]);
    expect(p.homeMode).toBe('classic');
    expect(p.forYou).toHaveLength(2); // patch de atalho não mexe no "Para você"
  });

  it('dispensar um item "Para você" (for-you:<chave>) some da lista na hora; os outros ficam', () => {
    const p = applyHomePrefsPatch(base, { hiddenCards: [...base.hiddenCards, forYouHiddenKey('medicamentos')] });
    expect(p.hiddenCards).toEqual(['for-you:medicamentos']);
    expect(p.forYou.map((i) => i.key)).toEqual(['retest']);
    expect(isHomeCardHidden('for-you:medicamentos', p)).toBe(true);
    expect(isHomeCardHidden('welcome-back', p)).toBe(false);
  });

  it('campo que não veio no patch não muda; null limpa data e meta', () => {
    const withMeta = applyHomePrefsPatch(base, { workoutGoal: 3, workoutPausedUntil: iso });
    expect(withMeta.workoutGoal).toBe(3);
    expect(withMeta.workoutPausedUntil).toBe(iso);
    const cleared = applyHomePrefsPatch(withMeta, { workoutGoal: null, workoutPausedUntil: null });
    expect(cleared.workoutGoal).toBeNull();
    expect(cleared.workoutPausedUntil).toBeNull();
    expect(cleared.pinned).toEqual([]);
    expect(applyHomePrefsPatch(withMeta, {}).pinned).toEqual(withMeta.pinned);
  });

  it('nunca quebra com patch torto', () => {
    expect(applyHomePrefsPatch(base, { pinned: 'x' as unknown as string[], workoutGoal: 'alta' as unknown as number })).toMatchObject({ pinned: [], workoutGoal: null });
  });
});

describe('hideHomeCard — otimista e nunca rejeita', () => {
  it('sem sessão (fetch falha): aplica no estado local, resolve, e não repete a chave', async () => {
    const p = await hideHomeCard('welcome-back');
    expect(p.hiddenCards).toContain('welcome-back');
    const again = await hideHomeCard('welcome-back');
    expect(again.hiddenCards.filter((k) => k === 'welcome-back')).toHaveLength(1);
  });
});
