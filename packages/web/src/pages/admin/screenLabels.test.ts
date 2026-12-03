import { describe, it, expect } from 'vitest';
import {
  MATRIX_COLUMNS, MATRIX_GROUPS, MATRIX_MAX_ROWS, MATRIX_MOBILE_KEYS, NOT_IN_APP_SCREENS,
  byArea, daysMeasuring, firstName, initials, isKnownScreen, matrixRows, neverOpened, neverOpenedGroups,
  screenArea, screenLabel, PATIENT_SCREENS, type ScreenRow,
} from './screenLabels';

const row = (screen: string, users: number, views: number): ScreenRow => ({ screen, users, users7: users, views, lastDay: '2026-11-25', android: users, web: 0 });

describe('rótulos das telas medidas', () => {
  it('nomeia tela conhecida, subrota e tela desconhecida', () => {
    expect(screenLabel('/tendencias')).toBe('Tendências');
    expect(screenLabel('/exams/:id/show')).toBe('Exame aberto');
    expect(screenLabel('/medicoes/historico/peso')).toBe('Medições › historico/peso');
    expect(screenLabel('/tela-nova')).toBe('/tela-nova');
    expect(screenArea('/medicoes/historico/peso')).toBe('rotina');
    expect(screenArea('/tela-nova')).toBe('outros');
  });

  it('lista de "ninguém abriu" ignora admin, rotas com id e telas cuja subrota foi aberta', () => {
    expect(PATIENT_SCREENS).not.toContain('/admin');
    expect(PATIENT_SCREENS).not.toContain('/exams/:id/show');
    const unused = neverOpened([row('/', 5, 20), row('/medicoes/historico/peso', 1, 1), row('/chat', 2, 3)]);
    expect(unused).not.toContain('/');
    expect(unused).not.toContain('/chat');
    expect(unused).not.toContain('/medicoes'); // abriu uma subrota de Medições
    expect(unused).toContain('/radar-hormonal');
    expect(unused).toContain('/vacinas');
  });

  it('agrupa por área: soma aberturas e guarda o maior número de pessoas', () => {
    const areas = byArea([row('/tendencias', 4, 10), row('/evolucao', 2, 3), row('/chat', 3, 9)]);
    expect(areas[0]).toMatchObject({ area: 'exames', views: 13, topUsers: 4, screens: 2 });
    expect(areas[1]).toMatchObject({ area: 'ia', views: 9, topUsers: 3, screens: 1 });
  });
});

describe('"ninguém abriu" e onde a tela fica (30/11)', () => {
  it('páginas de marketing e rota antiga não entram na conta', () => {
    expect(PATIENT_SCREENS).not.toContain('/features');
    expect(PATIENT_SCREENS).not.toContain('/como-funciona');
    expect(PATIENT_SCREENS).not.toContain('/simulador-hormonal');
    expect(PATIENT_SCREENS).not.toContain('/saude-esportiva');
    expect(PATIENT_SCREENS).not.toContain('/patients');
    expect(PATIENT_SCREENS).toContain('/familia'); // Família é a tela que substituiu Dependentes
    expect(Object.keys(NOT_IN_APP_SCREENS)).toHaveLength(7);
  });

  it('tira da tabela caminho que não é tela do app, mas aceita subrota e rota com id', () => {
    expect(isKnownScreen('/:id/:id/git/exams')).toBe(false);
    expect(isKnownScreen('/tela-qualquer/xyz')).toBe(false);
    expect(isKnownScreen('/exams')).toBe(true);
    expect(isKnownScreen('/exams/:id/show')).toBe(true);
    expect(isKnownScreen('/teleconsulta/:id')).toBe(true);
    expect(isKnownScreen('/medicoes/historico/:id')).toBe(true); // subrota de Medições
  });

  it('separa as telas que ninguém abriu pela profundidade no menu', () => {
    const groups = neverOpenedGroups([row('/', 5, 20), row('/chat', 2, 3), row('/familia', 1, 1)]);
    const two = groups.find((g) => g.key === 'two');
    const one = groups.find((g) => g.key === 'one');
    expect(two?.items.map((i) => i.path)).toContain('/medicamentos');
    expect(two?.items.find((i) => i.path === '/medicamentos')?.where).toContain('Rotina de saúde');
    expect(one?.items.map((i) => i.path)).toEqual(expect.arrayContaining(['/faq', '/relatorio', '/alterados', '/suporte']));
    expect(one?.items.map((i) => i.path)).not.toContain('/familia'); // foi aberta
    // (03/12) "Falar com o suporte" ganhou entrada no menu → nenhuma tela do paciente fica sem caminho
    expect(groups.find((g) => g.key === 'none')?.items.map((i) => i.path) ?? []).not.toContain('/suporte');
    // cada tela sem abertura aparece uma única vez, em um só grupo
    const all = groups.flatMap((g) => g.items.map((i) => i.path));
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('quem abriu: mapa pessoas × telas (30/11)', () => {
  const person = (id: string, name: string, screens: number) => ({ id, name, views: 10, screens, lastDay: '2026-11-30', android: true });
  const ana = person('u1', 'Ana Souza', 5), bruno = person('u2', 'Bruno Lima', 2), carla = person('u3', 'Carla Mendes', 1);
  const at = (id: string, name: string, views = 1) => ({ id, name, views, lastDay: '2026-11-30', android: true });
  const data = {
    people: [ana, bruno, carla],
    screens: {
      '/': [at('u1', 'Ana Souza'), at('u2', 'Bruno Lima'), at('u3', 'Carla Mendes')],
      '/exams/create': [at('u1', 'Ana Souza'), at('u2', 'Bruno Lima')],
      '/exams': [at('u1', 'Ana Souza')],
      '/exams/:id/show': [at('u1', 'Ana Souza')],
      '/chat': [at('u1', 'Ana Souza')],
      '/diario': [at('u2', 'Bruno Lima')],
      '/vacinas': [at('u2', 'Bruno Lima')],
    } as Record<string, ReturnType<typeof at>[]>,
  };

  it('conta, por coluna, quantas telas daquela coluna a pessoa abriu', () => {
    const { rows, hidden } = matrixRows(data);
    expect(hidden).toBe(0);
    const col = (key: string) => MATRIX_COLUMNS.findIndex((c) => c.key === key);
    const a = rows[0], b = rows[1], c = rows[2];
    expect([a.name, a.total]).toEqual(['Ana Souza', 5]);
    expect([a.counts[col('inicio')], a.counts[col('enviar')], a.counts[col('lista')], a.counts[col('exame')], a.counts[col('chat')], a.counts[col('rotina')]]).toEqual([1, 1, 1, 1, 1, 0]);
    // Rotina junta Diário e Vacinas: 2 telas abertas na mesma coluna
    expect([b.counts[col('inicio')], b.counts[col('enviar')], b.counts[col('rotina')], b.total]).toEqual([1, 1, 2, 4]);
    expect(c.counts).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('limita a quantidade de linhas e diz quantas ficaram de fora', () => {
    const many = { people: Array.from({ length: 30 }, (_, i) => person(`u${i}`, `Pessoa ${i}`, 1)), screens: { '/': Array.from({ length: 30 }, (_, i) => at(`u${i}`, `Pessoa ${i}`)) } };
    const { rows, hidden } = matrixRows(many as typeof data);
    expect(rows).toHaveLength(MATRIX_MAX_ROWS);
    expect(hidden).toBe(5);
  });

  it('toda coluna do mapa aponta para telas conhecidas, e o grupo cobre todas as colunas', () => {
    for (const c of MATRIX_COLUMNS) for (const s of c.screens) expect(isKnownScreen(s)).toBe(true);
    const grouped = MATRIX_GROUPS.flatMap((g) => g.keys).sort();
    expect(grouped).toEqual(MATRIX_COLUMNS.map((c) => c.key).sort());
    expect(MATRIX_MOBILE_KEYS.every((k) => grouped.includes(k))).toBe(true);
  });

  it('nome curto e iniciais para avatar', () => {
    expect(firstName('Ana Souza')).toBe('Ana');
    expect(firstName('  ')).toBe('?');
    expect(firstName('X'.repeat(20))).toBe(`${'X'.repeat(15)}…`);
    expect(initials('Ana Souza')).toBe('AS');
    expect(initials('Ana')).toBe('A');
    expect(initials('')).toBe('?');
  });

  it('dias de medição contam o dia de hoje', () => {
    expect(daysMeasuring('2026-11-25', new Date(2026, 10, 30))).toBe(6);
    expect(daysMeasuring('2026-11-30', new Date(2026, 10, 30))).toBe(1);
    expect(daysMeasuring(null)).toBe(0);
  });
});
