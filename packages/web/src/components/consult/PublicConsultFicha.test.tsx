// @vitest-environment node
// Frente LINK (03/12/26) — Ficha de Consulta pública: contrato de render via renderToString (SSR
// puro, sem jsdom — mesma convenção de Celebration.test/fichaComponents.test) + imports das telas
// novas resolvendo (grafo @/alias, ReUI, Base UI) + tradução do erro do PIN.
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { PublicConsultFicha } from './PublicConsultFicha';
import { ALLERGY_UNREPORTED } from '../doctors/ficha/fichaModel';
import { ConsultError, type ConsultFichaPayload } from '../../utils/consultLink';
import { describeUnlockError } from '../../pages/PublicConsultPage';
import { ConsultLinkPage } from '../../pages/ConsultLinkPage';
import { DoctorInviteAcceptPage, DoctorInviteGatePage, doctorDisplayName } from '../../pages/DoctorInviteAcceptPage';
import { PortalInvites } from '../doctors/portal/PortalInvites';

const payload: ConsultFichaPayload = {
  generatedAt: '2026-12-03T14:05:00.000Z',
  patient: { firstName: 'Maria', age: 76, sex: 'female' },
  allergies: null,
  conditions: ['Hipertensão', 'Diabetes tipo 2'],
  medications: [{ name: 'Losartana', dosage: '50 mg', frequency: '1× dia', since: '2024-01-10T00:00:00.000Z' }],
  abnormal: [
    { name: 'HEMOGLOBINA GLICADA', nameCanonical: 'HEMOGLOBINA_GLICADA', value: 8.5, valueText: '8,5', unit: '%', refLow: 4, refHigh: 6, refText: null, flag: 'HIGH', priority: 'moderada', at: '2026-10-01T00:00:00.000Z', examId: 'exam-1', prev: { value: 7.9, valueText: null, unit: '%', at: '2026-07-01T00:00:00.000Z' }, deltaPct: 7.6, trend: 'piorou', direction: 'piorou', historical: false },
    { name: 'LDL', nameCanonical: 'LDL', value: 190, valueText: '190', unit: 'mg/dL', refLow: 0, refHigh: 130, refText: null, flag: 'HIGH', priority: 'leve', at: '2025-01-01T00:00:00.000Z', examId: 'exam-1', prev: null, deltaPct: null, trend: 'primeiro', historical: true },
  ],
  changed: {
    worse: [{ name: 'HEMOGLOBINA GLICADA', nameCanonical: 'HEMOGLOBINA_GLICADA', value: 8.5, valueText: '8,5', unit: '%', refLow: 4, refHigh: 6, refText: null, flag: 'HIGH', priority: 'moderada', at: '2026-10-01T00:00:00.000Z', examId: 'exam-1', prev: { value: 7.9, valueText: null, unit: '%', at: '2026-07-01T00:00:00.000Z' }, deltaPct: 7.6, trend: 'piorou', direction: 'piorou', historical: false }],
    better: [{ name: 'CREATININA', nameCanonical: 'CREATININA', value: 1.0, valueText: '1,0', unit: 'mg/dL', refLow: 0.6, refHigh: 1.3, refText: null, flag: 'NORMAL', priority: 'normal', at: '2026-10-01T00:00:00.000Z', examId: 'exam-1', prev: { value: 1.4, valueText: null, unit: 'mg/dL', at: '2026-07-01T00:00:00.000Z' }, deltaPct: -28, trend: 'melhorou', direction: 'normalizou', historical: false }],
  },
  indices: [{ key: 'egfr', name: 'eGFR — Filtração Glomerular', value: 52, unit: 'mL/min/1,73m²', level: 'atencao', interpretation: 'Redução da filtração (30-59) — acompanhamento médico recomendado', source: 'CKD-EPI 2021', howTo: 'x', at: '2026-10-01T00:00:00.000Z' }],
  bp: { systolic: 142, diastolic: 88, n: 5, above: 3, lastAt: '2026-12-01T00:00:00.000Z', firstAt: '2026-11-25T00:00:00.000Z' },
  weight: { kg: 72.4, at: '2026-12-02T00:00:00.000Z', bmi: 28.3, deltaKg: -1.2, heightCm: 160 },
  exams: [{ id: 'exam-1', title: 'Hemograma', performedAt: '2026-10-01T00:00:00.000Z', sourceLab: 'Lab X' }],
  questions: [{ id: 'q1', text: 'Posso tomar com alimentos?', createdAt: '2026-12-01T00:00:00.000Z' }],
};

const render = (p: ConsultFichaPayload) => renderToString(
  <ThemeProvider theme={createTheme()}>
    <PublicConsultFicha payload={p} onOpenExam={() => {}} onCopySummary={async () => true} />
  </ThemeProvider>,
);
const strip = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');

describe('PublicConsultFicha — contrato de render', () => {
  it('alergia vazia nunca parece "sem alergia"; alergia informada vai em destaque', () => {
    const html = render(payload);
    expect(strip(html)).toContain(ALLERGY_UNREPORTED);
    expect(html).toContain('border-warning/35');
    const withAllergy = render({ ...payload, allergies: 'Penicilina; AAS' });
    expect(strip(withAllergy)).toContain('Penicilina; AAS');
    expect(withAllergy).toContain('border-destructive/35');
    expect(strip(withAllergy)).not.toContain(ALLERGY_UNREPORTED);
  });

  it('cabeçalho: primeiro nome + idade + sexo; identificação completa nunca aparece', () => {
    const s = strip(render(payload));
    expect(s).toContain('Maria');
    expect(s).toContain('76 anos');
    expect(s).toContain('Feminino');
    expect(s).toContain('somente leitura');
  });

  it('remédios, o que mudou (piorou × normalizou), eixos clínicos, TFGe com data, PA e peso, perguntas', () => {
    const s = strip(render(payload));
    expect(s).toContain('Losartana');
    expect(s).toContain('50 mg · 1× dia');
    expect(s).toContain('7,9 → 8,5 %');
    expect(s).toContain('normalizou');
    expect(s).toContain('1,4 → 1 mg/dL');
    expect(s).toContain('Glicêmico');
    expect(s).toContain('Lipídios');
    expect(s).toContain('TFGe (CKD-EPI 2021)');
    expect(s).toContain('52 mL/min/1,73m²');
    expect(s).toMatch(/142\s*\/\s*88/);
    expect(s).toContain('IMC 28,3');
    expect(s).toContain('Posso tomar com alimentos?');
    expect(s).toContain('desatualizado'); // LDL de 2025 → mais de 90 dias
  });

  it('ações com alvo de toque ≥ 44px, aviso de dado de saúde, rodapé com origem e convite da conta médica', () => {
    const html = render(payload);
    expect(html).toContain('Copiar resumo para o prontuário');
    expect(html).toContain('Laudo');
    expect(html).toContain('Dado de saúde: não encaminhe este link');
    expect(html).toContain('confira os laudos originais');
    expect(html).toContain('a avaliação é do médico');
    expect(html).toContain('Crie sua conta médica grátis para acompanhar este paciente');
    expect(html).toContain('#/para-medicos');
    // todo <button> tocável tem min-h-11 (44px)
    const buttons = html.match(/<button[^>]*>/g) ?? [];
    expect(buttons.length).toBeGreaterThan(1);
    for (const b of buttons) expect(b).toContain('min-h-11');
    expect(html).toContain('class="dx-island');
  });

  it('sem exames alterados, sem perguntas e sem remédios: seções vazias não aparecem e há texto honesto', () => {
    const empty: ConsultFichaPayload = { ...payload, abnormal: [], changed: { worse: [], better: [] }, questions: [], medications: [], indices: [], bp: null, weight: null, conditions: [] };
    const s = strip(render(empty));
    expect(s).toContain('Nenhum remédio ativo registrado');
    expect(s).not.toContain('Fora da faixa');
    expect(s).not.toContain('Perguntas do paciente');
    expect(s).not.toContain('O que mudou');
    expect(s).toContain(ALLERGY_UNREPORTED);
    expect(s).toContain('Copiar resumo para o prontuário');
  });
});

describe('páginas novas importam limpo e traduzem o erro do PIN', () => {
  it('ConsultLinkPage, DoctorInviteAcceptPage, DoctorInviteGatePage e PortalInvites são componentes', () => {
    expect(typeof ConsultLinkPage).toBe('function');
    expect(typeof DoctorInviteAcceptPage).toBe('function');
    expect(typeof DoctorInviteGatePage).toBe('function');
    expect(typeof PortalInvites).toBe('function');
    expect(doctorDisplayName('Carlos')).toBe('Carlos');
  });

  it('describeUnlockError: tentativas restantes no PIN errado, minutos no bloqueio, frase amigável sem rede', () => {
    expect(describeUnlockError(new ConsultError(401, { code: 'PIN_WRONG', error: 'PIN incorreto.', attemptsLeft: 5 }))).toEqual({ text: 'PIN incorreto.', attemptsLeft: 5 });
    expect(describeUnlockError(new ConsultError(401, { code: 'PIN_REQUIRED', error: 'x' }))).toEqual({ text: 'Digite o PIN de 6 dígitos que o paciente te passou.' });
    expect(describeUnlockError(new ConsultError(429, { code: 'PIN_LOCKED', error: 'Muitas tentativas.', retryAfterSec: 601 }))).toEqual({ text: 'Muitas tentativas.', minutes: 11 });
    expect(describeUnlockError(new ConsultError(500, {})).text).toBe('erro 500');
    expect(describeUnlockError(new TypeError('fetch failed')).text).toMatch(/Verifique a conexão/);
  });
});
