// @vitest-environment node
/**
 * TodayMedsCard — "Remédios de hoje" da Home (evolução 03/12, frente MEDS).
 * Mesmo estilo do PendenciasCard.test.ts (node + renderToString: zero dependência nova). O
 * contêiner tem efeito/fetch; testa-se o contrato em duas pontas: (1) a view pura (HTML é o
 * contrato: nome + horário, círculo marcado/desmarcado, contador, "Ver todos") e (2) os acessos
 * ao servidor com fetch mockado — a MESMA chamada de conclusão que a Agenda usa (PUT { done }).
 */
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ThemeProvider, createTheme } from '@mui/material/styles';

vi.mock('react-router-dom', () => ({ useNavigate: () => () => undefined }));
vi.mock('../../config', () => ({ API_URL: 'http://test/api', token: () => 'tok' }));
vi.mock('../../patient-context', () => ({ useSelectedPatient: () => ['p1', () => undefined] }));
// Sincroniza a classe .dark do ReUI importando CSS — fora do navegador vira no-op.
vi.mock('@/components/reui/use-reui-theme', () => ({ useReuiThemeSync: () => false }));

import { loadTodayMedReminders, setReminderDone, TodayMedsView } from './TodayMedsCard';
import { dueTodayMedReminders, MAX_TODAY_MEDS, type DueTodayMed } from '../../utils/takenToday';

const theme = createTheme();
const html = (el: React.ReactElement) => renderToString(<ThemeProvider theme={theme}>{el}</ThemeProvider>).replace(/<!-- -->/g, '');
const noop = () => undefined;

const NOW = new Date(2026, 11, 3, 12, 0, 0).getTime();
const iso = (h: number) => new Date(NOW + h * 3_600_000).toISOString();
const med = (id: string, title: string, h: number, extra: Record<string, unknown> = {}): DueTodayMed =>
  dueTodayMedReminders([{ id, title, dueDate: iso(h), done: false, type: 'medicamento', recurrence: 'diario', patientId: 'p1', ...extra }], NOW, 'p1')[0]!;

describe('TodayMedsView — linhas de hoje', () => {
  it('título "Remédios de hoje", cada linha com nome + horário e o link "Ver todos"', () => {
    const out = html(<TodayMedsView rows={[med('a', 'Levoid', -4), med('b', 'Losartana', 5)]} onToggle={noop} onSeeAll={noop} />);
    expect(out).toContain('Remédios de hoje');
    expect(out).toContain('Levoid');
    expect(out).toContain('hoje às 08:00');
    expect(out).toContain('Losartana');
    expect(out).toContain('hoje às 17:00');
    expect(out).toContain('Ver todos');
  });

  it('contador do selo = quantos ainda não foram marcados', () => {
    const rows = [med('a', 'Levoid', -4), med('b', 'Losartana', 5, { done: true }), med('c', 'Metformina', 8)];
    expect(html(<TodayMedsView rows={rows} onToggle={noop} onSeeAll={noop} />)).toMatch(/>2<\/span>/);
    expect(html(<TodayMedsView rows={[rows[1]!]} onToggle={noop} onSeeAll={noop} />)).toContain('tudo marcado');
  });

  it('linha marcada: círculo riscado, "Tomado · toque para desfazer" e aria-checked=true', () => {
    const done = med('a', 'Levoid', -4, { done: true });
    const out = html(<TodayMedsView rows={[done]} onToggle={noop} onSeeAll={noop} />);
    expect(out).toContain('aria-checked="true"');
    expect(out).toContain('line-through');
    expect(out).toContain('Tomado · toque para desfazer');
    expect(out).not.toContain('hoje às');
  });

  it('linha pendente: aria-checked=false, sem risco e sem "atraso"/"dose" (registro, nunca culpa)', () => {
    const out = html(<TodayMedsView rows={[med('a', 'Levoid 25 mcg', -6)]} onToggle={noop} onSeeAll={noop} />);
    expect(out).toContain('aria-checked="false"');
    expect(out).not.toContain('line-through');
    expect(out).not.toMatch(/atras|pulou|dose/i);
  });

  it('lista é role=list com um checkbox por linha; a linha desabilitada (pedido em voo) aparece data-disabled', () => {
    const rows = [med('a', 'Levoid', -4), med('b', 'Losartana', 5)];
    const out = html(<TodayMedsView rows={rows} busy={new Set(['a'])} onToggle={noop} onSeeAll={noop} />);
    expect(out).toContain('role="list"');
    expect(out.match(/role="checkbox"/g)).toHaveLength(2);
    expect(out.match(/role="listitem"/g)).toHaveLength(2);
    expect(out).toContain('data-disabled');
  });

  it('modo compacto esconde a instrução e mantém título, linhas e "Ver todos"', () => {
    const out = html(<TodayMedsView rows={[med('a', 'Levoid', -4)]} compact onToggle={noop} onSeeAll={noop} />);
    expect(out).not.toContain('Marque o círculo ao tomar');
    expect(out).toContain('Remédios de hoje');
    expect(out).toContain('Levoid');
    expect(out).toContain('Ver todos');
  });

  it('nome longo quebra (break-words) em vez de estourar a largura no celular', () => {
    const long = med('a', 'Nome muito longo de remédio composto com várias palavras', -4);
    expect(html(<TodayMedsView rows={[long]} onToggle={noop} onSeeAll={noop} />)).toContain('break-words');
  });
});

describe('TodayMedsCard — acesso ao servidor (fetch mockado)', () => {
  const res = (body: unknown, ok = true, status = 200) => ({ ok, status, json: async () => body });
  /** fetch fake que SEMPRE devolve `r` (Response-like ou uma Promise rejeitada). */
  const makeFetch = (r: unknown) => vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => r);
  type FetchMock = ReturnType<typeof makeFetch>;
  const asFetch = (m: FetchMock): typeof fetch => m as unknown as typeof fetch;
  const offline = () => Promise.reject(new Error('offline'));

  it('GET /reminders?patientId=… com Authorization; devolve a lista', async () => {
    const list = [{ id: 'r1', title: 'Levoid', dueDate: iso(-4), done: false, type: 'medicamento', recurrence: 'diario', patientId: 'p1' }];
    const fetchMock = makeFetch(res(list));
    const rows = await loadTodayMedReminders('p1', asFetch(fetchMock));
    expect(rows).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('http://test/api/reminders?patientId=p1');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });

  it('GET falho (não-ok, JSON torto, rede caída) → lista vazia, nunca exceção', async () => {
    expect(await loadTodayMedReminders('p1', asFetch(makeFetch(res({ error: 'x' }, false, 500))))).toEqual([]);
    expect(await loadTodayMedReminders('p1', asFetch(makeFetch({ ok: true, status: 200, json: async () => { throw new Error('vazio'); } })))).toEqual([]);
    expect(await loadTodayMedReminders('p1', asFetch(makeFetch(offline())))).toEqual([]);
    expect(await loadTodayMedReminders('p1', asFetch(makeFetch(res({ items: [] }))))).toEqual([]); // não-array → []
  });

  it('marcar usa a MESMA chamada da Agenda: PUT /reminders/:id com { done: true } e JSON', async () => {
    const fetchMock = makeFetch(res({ id: 'r1', done: true }));
    expect(await setReminderDone('r1', true, asFetch(fetchMock))).toBe(true);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('http://test/api/reminders/r1');
    expect(init?.method).toBe('PUT');
    expect((init?.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(JSON.parse(String(init?.body))).toEqual({ done: true });
  });

  it('desfazer é o mesmo PUT com { done: false }; falha (500/rede) devolve false sem lançar', async () => {
    const ok = makeFetch(res({ id: 'r1', done: false }));
    expect(await setReminderDone('r1', false, asFetch(ok))).toBe(true);
    expect(JSON.parse(String(ok.mock.calls[0]![1]?.body))).toEqual({ done: false });
    expect(await setReminderDone('r1', true, asFetch(makeFetch(res({}, false, 500))))).toBe(false);
    expect(await setReminderDone('r1', true, asFetch(makeFetch(offline())))).toBe(false);
  });

  it('ponta a ponta: a lista do fetch mockado vira as linhas do cartão; sem remédio contínuo hoje → nada para mostrar', async () => {
    const list = [
      { id: 'r1', title: 'Levoid', dueDate: iso(-4), done: false, type: 'medicamento', recurrence: 'diario', patientId: 'p1' },
      { id: 'r2', title: 'Renovar receita', dueDate: iso(2), done: false, type: 'medicamento', recurrence: null, patientId: 'p1' },
      { id: 'r3', title: 'Da filha', dueDate: iso(2), done: false, type: 'medicamento', recurrence: 'diario', patientId: 'p2' },
      { id: 'r4', title: 'Metformina', dueDate: iso(-25), done: false, type: 'medicamento', recurrence: 'diario', patientId: 'p1' },
    ];
    const rows = dueTodayMedReminders(await loadTodayMedReminders('p1', asFetch(makeFetch(res(list)))), NOW, 'p1');
    expect(rows.map((r) => r.title)).toEqual(['Levoid']);
    const out = html(<TodayMedsView rows={rows} onToggle={noop} onSeeAll={noop} />);
    expect(out).toContain('Levoid');
    expect(out).not.toContain('Renovar receita');
    expect(out).not.toContain('Da filha');
    expect(out).not.toContain('Metformina');

    // sem nada de hoje a lista é vazia — é o que faz o contêiner devolver null (sem título vazio)
    expect(dueTodayMedReminders(await loadTodayMedReminders('p1', asFetch(makeFetch(res([])))), NOW, 'p1')).toEqual([]);
  });

  it('teto de linhas vem da função pura (MAX_TODAY_MEDS)', () => {
    expect(MAX_TODAY_MEDS).toBe(6);
  });
});
