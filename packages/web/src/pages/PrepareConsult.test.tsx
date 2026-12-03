// @vitest-environment node
/**
 * Preparar consulta (frente VISIT, 03/12/26) — a tela com o resumo montado por loadPrepareConsult
 * (fetch mockado). Convenção dos outros testes de componente do app: renderToString (SSR puro),
 * sem DOM — o que se trava é o que a pessoa vê. Com dado → só as seções que têm conteúdo; sem dado →
 * vazio honesto com a ação que resolve; todo botão com alvo de 44px.
 */
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../config', () => ({ API_URL: 'http://test/api', token: () => 'tok' }));
vi.mock('../components/DocPreview', () => ({ DocPreview: () => null }));
vi.mock('../components/ConfirmDialog', () => ({ snackbar: () => undefined }));

import {
  PrepareConsultView, MARKERS_SHOWN, TOUCH_MIN,
} from './PrepareConsult';
import {
  ALLERGY_UNREPORTED, COPY_CTA, DOCTOR_PAGE_CTA, EMPTY_BODY, EMPTY_CTA, EMPTY_TITLE, PAGE_TITLE, PREPARE_FOOTER,
  PREPARE_NOTICE, SECTION, SHARE_CTA, VISIT_REASONS,
  emptyPrepareData, loadPrepareConsult, pickQuestions,
  type PrepareData, type VisitReason,
} from '../utils/prepareConsult';

const theme = createTheme();
const noop = () => undefined;
const EXAM = '2026-11-13T12:00:00.000Z';
const PRIOR = '2026-08-05T12:00:00.000Z';

const render = (el: React.ReactElement) =>
  renderToString(<MemoryRouter><ThemeProvider theme={theme}>{el}</ThemeProvider></MemoryRouter>).replace(/<!-- -->/g, '');

const view = (data: PrepareData, over: Partial<React.ComponentProps<typeof PrepareConsultView>> = {}) => (
  <PrepareConsultView
    data={data} reason={null} onReason={noop} asked={{}} onToggleAsked={noop} onCopy={noop} onOpenDoctorPage={noop}
    onShare={noop} onNavigate={noop} {...over}
  />
);

const res = (body: unknown, ok = true, status = 200) => ({ ok, status, json: async () => body }) as unknown as Response;
const mockFetch = (routes: Record<string, unknown>) => {
  const fn = (async (url: string) => {
    const hit = Object.entries(routes).find(([k]) => String(url).includes(k));
    if (!hit) return res({}, false, 404);
    const v = hit[1];
    if (v instanceof Error) throw v;
    if (typeof v === 'number') return res({}, false, v);
    return res(v);
  }) as unknown as typeof fetch;
  return fn;
};

const LDL = {
  nameCanonical: 'COLESTEROL_LDL', name: 'Colesterol LDL', unit: 'mg/dL',
  latest: { examId: 'e1', valueNumeric: 148, valueText: '148', performedAt: EXAM },
  prior: { valueNumeric: 121, valueText: '121', performedAt: PRIOR, unit: 'mg/dL' }, deltaPct: 22.3, priority: 'importante', trend: 'piorou',
};
const GLICOSE = {
  nameCanonical: 'GLICOSE', name: 'Glicose', unit: 'mg/dL', latest: { examId: 'e1', valueNumeric: 96, valueText: '96', performedAt: EXAM },
  prior: { valueNumeric: 112, valueText: '112', performedAt: PRIOR, unit: 'mg/dL' }, deltaPct: -14.3, priority: 'normal', trend: 'melhorou',
};
const q = (key: string, domain: string, timeframe: 'agora' | 'semanas' | 'rotina', question: string) => ({ domain, title: `${domain} — título`, question, rationale: 'x', source: 'SBC', timeframe, key });

const ROUTES = (): Record<string, unknown> => ({
  'dashboard-summary': {
    exams: { total: 3, lastExamAt: EXAM },
    health: {
      worsening: [LDL],
      improving: [GLICOSE],
      attention: [{ name: 'Triglicerídeos', valueText: '210', unit: 'mg/dL', performedAt: EXAM, examId: 'e1', priority: 'moderada' }],
      clinicalActions: [
        q('a', 'Coração & vasos', 'semanas', 'Com meu painel lipídico atual, vale repetir a dosagem em 4–12 semanas?'),
        q('b', 'Glicemia & metabolismo', 'semanas', 'Meus valores glicêmicos sugerem resistência à insulina — vale dosar HbA1c?'),
        q('c', 'Rim', 'agora', 'Como está minha função renal (filtração/creatinina)?'),
        q('d', 'Fígado', 'rotina', 'Meus exames sugerem possível esteatose — vale investigar com ultrassom?'),
      ],
    },
    me: { id: 'p1', fullName: 'Fulano de Tal' },
  },
  '/exams?': [{ id: 'e1', title: 'Hemograma', performedAt: EXAM, status: 'EXTRACTED' }],
  'type=WEIGHT': [{ type: 'WEIGHT', value: 93.6, measuredAt: EXAM }, { type: 'WEIGHT', value: 92.4, measuredAt: PRIOR }],
  'type=BLOOD_PRESSURE': [130, 126, 128].map((s, i) => ({ type: 'BLOOD_PRESSURE', value: s, valueSecondary: 80 + i, measuredAt: `2026-11-1${i}T12:00:00.000Z` })),
  'type=STEPS': [1, 2, 3].map((d) => ({ type: 'STEPS', value: 6000 + d, measuredAt: `2026-11-1${d}T12:00:00.000Z` })),
  'type=SLEEP_MINUTES': [],
  '/medications?': [{ id: 'm1', name: 'Losartana', dosage: '50 mg', frequency: '1× ao dia', active: true, startedAt: PRIOR }],
  '/patients/p1': { id: 'p1', fullName: 'Fulano de Tal', allergies: 'Dipirona' },
  'collection-checklist': { items: [{ id: 'c1', patientId: 'p1', analyteName: 'Hemoglobina glicada', instruction: 'jejum de 8h', status: 'pending', dueAt: '2999-12-20T12:00:00.000Z' }] },
});

const load = async (routes: Record<string, unknown> = ROUTES()) =>
  loadPrepareConsult({ patientId: 'p1', fetchFn: mockFetch(routes), token: 'tok', apiUrl: 'http://test/api' });

describe('PrepareConsultView — com dado', () => {
  it('mostra só as seções que têm conteúdo, com título, valor e data', async () => {
    const out = render(view(await load()));
    for (const id of ['prepare-reason', 'prepare-exams', 'prepare-body', 'prepare-meds', 'prepare-questions', 'prepare-collections', 'prepare-actions']) {
      expect(out, id).toContain(`data-testid="${id}"`);
    }
    for (const title of Object.values(SECTION)) expect(out).toContain(title);
    // marcador: nome, valor e data do dado (e a data do anterior)
    expect(out).toContain('Colesterol LDL');
    expect(out).toContain('148 mg/dL');
    expect(out).toContain('em 13/11/2026');
    expect(out).toContain('antes 121 mg/dL (05/08/2026)');
    expect(out).toContain('1 piorou');
    expect(out).toContain('1 melhorou');
    expect(out).toContain('1 pede atenção');
    expect(out).toContain('Triglicerídeos');
    // corpo: peso neutro, pressão com contagem e data, aviso fixo
    expect(out).toContain('subiu 1,2 kg');
    expect(out).not.toMatch(/alerta|sucesso|bom sinal/);
    expect(out).toContain('128/81 mmHg');
    expect(out).toContain('média das últimas 3 medidas');
    expect(out).toContain('6.002/dia');
    expect(out).toContain(PREPARE_NOTICE);
    // remédios + alergia informada
    expect(out).toContain('Losartana');
    expect(out).toContain('50 mg · 1× ao dia');
    expect(out).toContain('desde 05/08/2026');
    expect(out).toContain('Alergias:</strong> Dipirona');
    expect(out).not.toContain(ALLERGY_UNREPORTED);
    // perguntas: 3 linhas, "agora" primeiro; coleta com prazo
    expect(out.match(/data-question-key=/g)).toHaveLength(3);
    expect(out.indexOf('Como está minha função renal')).toBeLessThan(out.indexOf('Com meu painel lipídico atual'));
    expect(out).toContain('Conversar logo');
    expect(out).toContain('Hemoglobina glicada');
    expect(out).toContain('jejum de 8h');
    expect(out).toContain(PREPARE_FOOTER);
    expect(out).not.toMatch(/\bparcial\b/i);
  });

  it('ações: uma primária (Copiar) + duas secundárias, todas com alvo de 44px; link "Ver análise completa" e "Ver todas" também', async () => {
    const out = render(view(await load()));
    expect(out).toContain(COPY_CTA);
    expect(out).toContain(DOCTOR_PAGE_CTA);
    expect(out).toContain(SHARE_CTA);
    expect(TOUCH_MIN).toBeGreaterThanOrEqual(44);
    expect(out.match(/min-height:44px/g)?.length ?? 0).toBeGreaterThanOrEqual(5); // 3 ações + 2 links
    expect(out.match(/<button/g)?.length ?? 0).toBeGreaterThanOrEqual(8); // + 5 chips de motivo
    // "Copiar resumo" é o único botão contained (uma ação primária por tela)
    expect(out.match(/<button[^>]*MuiButton-contained[\s"][^>]*>/g)?.length ?? 0).toBe(1);
    expect(out).toContain('aria-label="Ver análise completa"');
    expect(out).toContain('aria-label="Ver todas"');
    // os chips do motivo também têm 44px de altura mínima
    expect(out.match(/min-h-11/g)?.length ?? 0).toBeGreaterThanOrEqual(VISIT_REASONS.length);
  });

  it('seção sem dado não aparece (sem corpo, sem perguntas, sem coleta, sem remédio)', async () => {
    const out = render(view(await load({
      ...ROUTES(),
      'type=WEIGHT': [], 'type=BLOOD_PRESSURE': [], 'type=STEPS': [], '/medications?': [], 'collection-checklist': { items: [] },
      'dashboard-summary': { exams: { lastExamAt: EXAM }, health: { worsening: [LDL], improving: [], attention: [], clinicalActions: [] }, me: null },
    })));
    expect(out).not.toContain('prepare-body');
    expect(out).not.toContain('prepare-questions');
    expect(out).not.toContain('prepare-collections');
    expect(out).not.toContain(PREPARE_NOTICE);
    expect(out).toContain('prepare-exams');
    expect(out).toContain('prepare-meds'); // a linha de alergia nunca falta
    expect(out).toContain('Alergias:</strong> Dipirona');
  });

  it('alergia não informada aparece como "não informadas — confirme", com o atalho para informar no perfil', async () => {
    const out = render(view(await load({ ...ROUTES(), '/patients/p1': { id: 'p1', allergies: '   ' } })));
    expect(out).toContain('data-testid="prepare-allergy"');
    expect(out).toContain(ALLERGY_UNREPORTED);
    expect(out).toContain('Informar no perfil');
    expect(out).not.toContain('Sem alergia');
    expect(out).not.toContain('Nenhuma alergia');
  });

  it('no máximo 4 marcadores por grupo na tela', async () => {
    const many = ['A', 'B', 'C', 'D', 'E', 'F'].map((n) => ({ ...LDL, nameCanonical: `M_${n}`, name: `Marcador ${n}` }));
    const out = render(view(await load({ ...ROUTES(), 'dashboard-summary': { exams: { lastExamAt: EXAM }, health: { worsening: many, improving: [], attention: [], clinicalActions: [] }, me: null } })));
    expect(out.match(/Marcador [A-F]/g)).toHaveLength(MARKERS_SHOWN);
    expect(out).toContain(`6 pioraram`);
  });

  it('sem exame lido, "Abrir página para o médico" fica desabilitado (neutro) e o resto segue habilitado', async () => {
    const out = render(view(await load({ ...ROUTES(), '/exams?': [] })));
    // a tag de abertura do botão que contém o rótulo (o <button ...> mais próximo antes do texto)
    const tagOf = (label: string) => { const i = out.indexOf(label); const s = out.lastIndexOf('<button', i); return out.slice(s, out.indexOf('>', s)); };
    expect(tagOf(DOCTOR_PAGE_CTA)).toContain('disabled=""');
    expect(tagOf(SHARE_CTA)).not.toContain('disabled');
    expect(tagOf(COPY_CTA)).not.toContain('disabled');
  });

  it('sem NENHUM dado: vazio honesto com a ação "Enviar exame", sem seções e sem "parcial"', () => {
    const out = render(view(emptyPrepareData()));
    expect(out).toContain('data-testid="prepare-empty"');
    expect(out).toContain(EMPTY_TITLE);
    expect(out).toContain(EMPTY_BODY);
    expect(out).toContain(EMPTY_CTA);
    expect(out).toContain(PREPARE_FOOTER);
    for (const id of ['prepare-view', 'prepare-reason', 'prepare-exams', 'prepare-body', 'prepare-meds', 'prepare-questions', 'prepare-actions']) {
      expect(out).not.toContain(`data-testid="${id}"`);
    }
    expect(out).not.toContain('Remédios e alergias');
    expect(out).not.toMatch(/\bparcial\b/i);
  });
});

describe('PrepareConsultView — motivo da consulta', () => {
  it('cinco chips opcionais em um radiogroup; nenhum marcado por padrão', async () => {
    const out = render(view(await load()));
    expect(out).toContain('role="radiogroup"');
    expect(out.match(/role="radio"/g)).toHaveLength(VISIT_REASONS.length);
    for (const r of VISIT_REASONS) expect(out).toContain(r.label);
    expect(out).not.toContain('aria-checked="true"');
    expect(out).toContain('não é diagnóstico e não fica salva');
  });

  it('o motivo escolhido fica marcado e reordena as perguntas (emagrecimento: glicemia antes do coração)', async () => {
    const data = await load();
    const out = render(view(data, { reason: 'emagrecimento' as VisitReason }));
    expect(out.match(/aria-checked="true"/g)).toHaveLength(1);
    expect(out.match(/<button[^>]*data-reason="emagrecimento"[^>]*>/)?.[0]).toContain('aria-checked="true"');
    const first = pickQuestions(data.questions, 'emagrecimento')[0];
    const second = pickQuestions(data.questions, 'emagrecimento')[1];
    expect(first.domain).toBe('Rim'); // "agora" continua em primeiro
    expect(second.domain).toBe('Glicemia & metabolismo');
    expect(out.indexOf(second.question)).toBeLessThan(out.indexOf('Com meu painel lipídico atual'));
    // a ordem padrão (servidor) põe coração antes de glicemia dentro do mesmo prazo
    const plain = render(view(data));
    expect(plain.indexOf('Com meu painel lipídico atual')).toBeLessThan(plain.indexOf('Meus valores glicêmicos'));
  });

  it('pergunta já feita: o checkbox circular marca a linha (riscado)', async () => {
    const data = await load();
    const first = pickQuestions(data.questions, null)[0];
    const out = render(view(data, { asked: { [first.key]: true } }));
    expect(out.match(/line-through/g)?.length ?? 0).toBeGreaterThanOrEqual(1);
    expect(out).toContain('aria-checked="true"');
    expect(render(view(data))).not.toContain('line-through');
  });
});
