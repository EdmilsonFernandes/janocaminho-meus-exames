// "Para você" da Home (plano de evolução, 03/12/26): a regra é pura — entram sinais, sai a lista
// ordenada. Aqui se trava a ordem (urgência > rotina > objetivo > uso), o teto, a ausência de
// repetição e o que acontece sem sinal nenhum (vazio / sugestão básica).
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SUGGESTED_PINNED, SCORE, glp1Badge, isUsefulScreen, rankForYou, suggestPinned, type ForYouSignals,
} from './homePrefs';

const NOW = new Date('2026-12-03T12:00:00Z');
const DAY = 86_400_000;
const keys = (s: ForYouSignals, limit?: number) => rankForYou(s, { limit, now: NOW }).map((i) => i.key);

describe('rankForYou — sem sinal', () => {
  it('sem sinal nenhum devolve lista vazia (a seção some da Home)', () => {
    expect(rankForYou({}, { now: NOW })).toEqual([]);
    expect(rankForYou(null, { now: NOW })).toEqual([]);
    expect(rankForYou(undefined)).toEqual([]);
  });

  it('sinal "vazio" não conta: 0 remédios, 1 perfil (só titular), 1 registro de diário, 1 exame', () => {
    expect(rankForYou({ medicationsActive: 0, familyProfiles: 1, diaryEntries: 1, extractedExams: 1 }, { now: NOW })).toEqual([]);
    expect(rankForYou({ retest: { status: 'chegando', daysUntil: 31 } }, { now: NOW })).toEqual([]);
  });
});

describe('rankForYou — pontuação e ordem', () => {
  it('urgência (+60) vem antes de rotina (+35), que vem antes do objetivo do quiz (+25)', () => {
    const out = keys({
      retest: { status: 'chegou', daysUntil: -2 }, medicationsActive: 2, quizGoal: 'consulta',
    });
    expect(out).toEqual(['retest', 'medicamentos', 'perguntas']);
  });

  it('uso real vale até +30 e nunca passa a rotina sozinho', () => {
    const out = rankForYou({ topScreens: [{ screen: '/tendencias', views: 90 }, { screen: '/diario', views: 3 }], diaryEntries: 2 }, { now: NOW });
    expect(out.map((i) => i.key)).toEqual(['diario', 'tendencias']);
  });

  it('chave repetida soma a pontuação e aparece UMA vez (diário por rotina + uso; família por rotina + objetivo)', () => {
    const out = rankForYou({
      diaryEntries: 3, familyProfiles: 3, quizGoal: 'familia',
      topScreens: [{ screen: '/diario', views: 10 }],
    }, { now: NOW });
    const dk = out.filter((i) => i.key === 'diario');
    const fk = out.filter((i) => i.key === 'familia');
    expect(dk).toHaveLength(1);
    expect(fk).toHaveLength(1);
    expect(out.map((i) => i.key)).toEqual(['familia', 'diario']); // 60 (35+25) > 45 (35+10)
  });

  it('objetivo "consulta" → perguntas com motivo "Pelo seu objetivo"; "familia" sem dependente também entra', () => {
    expect(rankForYou({ quizGoal: 'consulta' }, { now: NOW })[0]).toMatchObject({ key: 'perguntas', route: '/perguntas', reason: 'Pelo seu objetivo', urgency: 'normal' });
    expect(rankForYou({ quizGoal: 'familia' }, { now: NOW })[0]).toMatchObject({ key: 'familia', route: '/familia', reason: 'Pelo seu objetivo' });
    expect(rankForYou({ quizGoal: 'prevencao' }, { now: NOW })).toEqual([]); // objetivo sem tela própria
  });

  it('reteste a vencer ou vencido: título fixo, rota /exams/create, urgência alta, selo com o prazo', () => {
    const chegou = rankForYou({ retest: { status: 'chegou', daysUntil: -3 } }, { now: NOW })[0];
    expect(chegou).toMatchObject({ key: 'retest', route: '/exams/create', title: 'Hora de repetir o exame', urgency: 'high', badge: 'venceu há 3 dias' });
    expect(rankForYou({ retest: { status: 'chegou', daysUntil: -1 } }, { now: NOW })[0].badge).toBe('venceu há 1 dia');
    expect(rankForYou({ retest: { status: 'chegou', daysUntil: 0 } }, { now: NOW })[0].badge).toBe('vence hoje');
    const chegando = rankForYou({ retest: { status: 'chegando', daysUntil: 12 } }, { now: NOW })[0];
    expect(chegando.badge).toBe('em 12 dias');
    expect(chegando.urgency).toBe('high');
  });

  it('valores fora da faixa em exame recente: "N valores", urgência alta; plural certo', () => {
    expect(rankForYou({ abnormalRecent: 4 }, { now: NOW })[0]).toMatchObject({ key: 'alterados', route: '/alterados', badge: '4 valores', urgency: 'high' });
    expect(rankForYou({ abnormalRecent: 1 }, { now: NOW })[0].badge).toBe('1 valor');
  });

  it('rotina ativa: canetas (com selo da próxima dose), remédios "N em uso", família "N perfis", diário, os demais sem selo', () => {
    const out = rankForYou({
      glp1Active: true, glp1NextDoseAt: new Date(NOW.getTime() + 2 * DAY).toISOString(), medicationsActive: 3, familyProfiles: 2, diaryEntries: 2,
      hasFoodGuide: true, hasBodyComp: true, hasHormoneProtocol: true, hasMentalScreening: true, extractedExams: 2, minorDependent: true,
    }, { now: NOW, limit: 20 });
    expect(out).toHaveLength(10);
    const by = Object.fromEntries(out.map((i) => [i.key, i]));
    expect(by['canetas-doses']).toMatchObject({ route: '/canetas-doses', badge: 'Próxima dose: 05/12' });
    expect(by.medicamentos.badge).toBe('3 em uso');
    expect(by.familia.badge).toBe('2 perfis');
    expect(by.diario.badge).toBe('2 registros');
    expect(by.alimentacao.badge).toBeUndefined();
    expect(by.composicao.reason).toBe('Acompanhe seu tratamento');
    expect(by.vacinas.route).toBe('/vacinas');
    expect(out.every((i) => i.urgency === 'normal')).toBe(true);
    // empate de pontuação: ordem de inclusão estável (canetas, remédios, família, diário, …)
    expect(out.map((i) => i.key)).toEqual(['canetas-doses', 'medicamentos', 'familia', 'diario', 'alimentacao', 'composicao', 'radar-hormonal', 'saude-mental', 'relatorio', 'vacinas']);
  });

  it('composição sem caneta usa o motivo da bioimpedância; sem exame lido suficiente, sem panorama', () => {
    expect(rankForYou({ hasBodyComp: true }, { now: NOW })[0].reason).toBe('Sua bioimpedância recente');
    expect(rankForYou({ extractedExams: 1 }, { now: NOW })).toEqual([]);
  });

  it('uso real: só rota do catálogo entra (nunca "/exams/:id/show", "/" ou admin), com selo de aberturas', () => {
    const out = rankForYou({ topScreens: [{ screen: '/exams/:id/show', views: 50 }, { screen: '/', views: 40 }, { screen: '/admin', views: 30 }, { screen: '/relatorio', views: 7 }] }, { now: NOW });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ key: 'relatorio', route: '/relatorio', reason: 'Você usa com frequência', badge: '7 aberturas' });
    expect(rankForYou({ topScreens: [{ screen: '/chat', views: 1 }] }, { now: NOW })[0].badge).toBe('1 abertura');
  });
});

describe('rankForYou — limite', () => {
  it('devolve no máximo 6 por padrão (os melhores colocados) e respeita limit menor', () => {
    const s: ForYouSignals = { retest: { status: 'chegou', daysUntil: -1 }, abnormalRecent: 2, medicationsActive: 1, familyProfiles: 2, diaryEntries: 2, hasFoodGuide: true, hasHormoneProtocol: true, hasMentalScreening: true };
    const full = keys(s);
    expect(full).toHaveLength(6);
    expect(full.slice(0, 2)).toEqual(['retest', 'alterados']);
    expect(keys(s, 3)).toEqual(full.slice(0, 3));
    expect(keys(s, 0)).toEqual([]);
  });

  it('as chaves nunca se repetem, em qualquer combinação', () => {
    const out = rankForYou({ diaryEntries: 2, quizGoal: 'familia', familyProfiles: 2, topScreens: [{ screen: '/diario', views: 5 }, { screen: '/familia', views: 5 }] }, { now: NOW });
    expect(new Set(out.map((i) => i.key)).size).toBe(out.length);
  });

  it('o item sai sem os campos internos de ordenação', () => {
    expect(Object.keys(rankForYou({ hasFoodGuide: true }, { now: NOW })[0]).sort()).toEqual(['key', 'reason', 'route', 'title', 'urgency']);
  });

  it('constantes do contrato', () => {
    expect(SCORE).toEqual({ urgency: 60, routine: 35, goal: 25, usageMax: 30 });
  });
});

describe('suggestPinned — atalhos sugeridos para quem não fixou nada', () => {
  it('sem sinal: o básico de exames', () => {
    expect(suggestPinned({}, { now: NOW })).toEqual([...DEFAULT_SUGGESTED_PINNED]);
    expect(suggestPinned(null)).toEqual(['/exams', '/alterados', '/evolucao', '/relatorio']);
  });

  it('rotina diária primeiro (canetas, remédios, família, diário), depois o resto do ranking', () => {
    const s: ForYouSignals = { glp1Active: true, medicationsActive: 1, familyProfiles: 2, diaryEntries: 3, quizGoal: 'consulta', extractedExams: 2 };
    expect(suggestPinned(s, { now: NOW })).toEqual(['/canetas-doses', '/medicamentos', '/familia', '/diario']);
  });

  it('sinais que não rendem 4 completam com o básico, sem repetir; aviso de reteste nunca vira atalho', () => {
    const out = suggestPinned({ retest: { status: 'chegou', daysUntil: -1 }, quizGoal: 'consulta' }, { now: NOW });
    expect(out).toEqual(['/perguntas', '/exams', '/alterados', '/evolucao']);
    expect(suggestPinned({ extractedExams: 2 }, { now: NOW })).toEqual(['/relatorio', '/exams', '/alterados', '/evolucao']);
  });

  it('respeita o limite', () => {
    expect(suggestPinned({ medicationsActive: 1, diaryEntries: 2 }, { limit: 2, now: NOW })).toEqual(['/medicamentos', '/diario']);
  });
});

describe('glp1Badge e isUsefulScreen', () => {
  it('selo da caneta: futura com data, hoje, atrasada; sem data ou inválida → sem selo', () => {
    expect(glp1Badge(new Date(NOW.getTime() + 3 * DAY).toISOString(), NOW)).toBe('Próxima dose: 06/12');
    expect(glp1Badge(new Date(NOW.getTime() + 6 * 3600_000).toISOString(), NOW)).toBe('Dose de hoje'); // arredonda p/ 0 dia
    expect(glp1Badge(new Date(NOW.getTime() - 2 * DAY).toISOString(), NOW)).toBe('Atrasada há 2 dias');
    expect(glp1Badge(new Date(NOW.getTime() - DAY).toISOString(), NOW)).toBe('Atrasada há 1 dia');
    expect(glp1Badge(null, NOW)).toBeUndefined();
    expect(glp1Badge('não é data', NOW)).toBeUndefined();
  });

  it('tela útil: fora Home, login/cadastro, admin, avisos; rotas com id não são atalho do catálogo mas são úteis', () => {
    for (const s of ['/', '/login', '/entrar', '/register', '/admin', '/admin/users', '/notificacoes', '/esqueci-senha']) expect(isUsefulScreen(s)).toBe(false);
    for (const s of ['/tendencias', '/canetas-doses', '/exams/create', '/exams/:id/show', '/chat']) expect(isUsefulScreen(s)).toBe(true);
  });
});
