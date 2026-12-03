// @vitest-environment node
// Frente LINK (03/12/26) — utilitários puros do "Mostrar na consulta" e do convite pelo QR do médico,
// e os clientes de fetch com `fetch` injetável (sem rede).
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  ConsultError, HOURS_OPTIONS, checkedScopes, consultPdfUrl, consultUrl, crmLabel, doctorInviteUrl, expiresLabel, fetchConsultFicha,
  fetchConsultMeta, fetchDoctorInvite, fmtPin, forgetAccess, isCompletePin, isConsultHours, normalizePinInput, recallAccess,
  rememberAccess, shareOrCopy, shareText, unlockConsult, buildConsultSummary, CONSULT_FOOTER, type ConsultFichaPayload,
} from './consultLink';

const TOKEN = 'A'.repeat(43);
const CODE = 'ABCDEFG2';

const json = (status: number, body: unknown): Response => ({ ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response);

const payload: ConsultFichaPayload = {
  generatedAt: '2026-12-03T14:00:00.000Z',
  patient: { firstName: 'Maria', age: 76, sex: 'female' },
  allergies: null,
  conditions: ['Hipertensão'],
  medications: [{ name: 'Losartana', dosage: '50 mg', frequency: '1× dia', since: '2024-01-10T00:00:00.000Z' }],
  abnormal: [{
    name: 'HEMOGLOBINA GLICADA', nameCanonical: 'HEMOGLOBINA_GLICADA', value: 8.5, valueText: '8,5', unit: '%', refLow: 4, refHigh: 6, refText: '4 - 6',
    flag: 'HIGH', priority: 'moderada', at: '2026-10-01T00:00:00.000Z', examId: 'exam-1', prev: { value: 7.9, valueText: null, unit: '%', at: '2026-07-01T00:00:00.000Z' }, deltaPct: 7.6, trend: 'piorou', direction: 'piorou', historical: false,
  }],
  changed: {
    worse: [{ name: 'HEMOGLOBINA GLICADA', nameCanonical: 'HEMOGLOBINA_GLICADA', value: 8.5, valueText: '8,5', unit: '%', refLow: 4, refHigh: 6, refText: null, flag: 'HIGH', priority: 'moderada', at: '2026-10-01T00:00:00.000Z', examId: 'exam-1', prev: { value: 7.9, valueText: null, unit: '%', at: '2026-07-01T00:00:00.000Z' }, deltaPct: 7.6, trend: 'piorou', direction: 'piorou', historical: false }],
    better: [{ name: 'LDL', nameCanonical: 'LDL', value: 120, valueText: '120', unit: 'mg/dL', refLow: 0, refHigh: 130, refText: null, flag: 'NORMAL', priority: 'normal', at: '2026-10-01T00:00:00.000Z', examId: 'exam-1', prev: { value: 150, valueText: null, unit: 'mg/dL', at: '2026-07-01T00:00:00.000Z' }, deltaPct: -20, trend: 'melhorou', direction: 'normalizou', historical: false }],
  },
  indices: [{ key: 'egfr', name: 'eGFR — Filtração Glomerular', value: 52, unit: 'mL/min/1,73m²', level: 'atencao', interpretation: 'Redução da filtração', source: 'CKD-EPI 2021', howTo: 'x', at: '2026-10-01T00:00:00.000Z' }],
  bp: { systolic: 142, diastolic: 88, n: 5, above: 3, lastAt: '2026-12-01T00:00:00.000Z', firstAt: '2026-11-25T00:00:00.000Z' },
  weight: { kg: 72.4, at: '2026-12-02T00:00:00.000Z', bmi: 28.3, deltaKg: -1.2, heightCm: 160 },
  exams: [{ id: 'exam-1', title: 'Hemograma', performedAt: '2026-10-01T00:00:00.000Z', sourceLab: 'Lab X' }],
  questions: [{ id: 'q1', text: 'Posso tomar com alimentos?', createdAt: '2026-12-01T00:00:00.000Z' }],
};

describe('consultLink (web) — URLs, PIN e textos', () => {
  it('links compartilháveis apontam para a web pública (nunca localhost/capacitor)', () => {
    expect(consultUrl(TOKEN)).toBe('https://drexame.janocaminho.com.br/#/consulta/' + TOKEN);
    expect(doctorInviteUrl(CODE)).toBe('https://drexame.janocaminho.com.br/#/convite-medico/' + CODE);
    expect(consultPdfUrl(TOKEN, 'exam-1', '1.q.sig')).toContain('/api/public/consult/' + TOKEN + '/exams/exam-1/pdf?access=1.q.sig');
    const pdfUrl = consultPdfUrl('a/b', 'x y', 's');
    expect(pdfUrl).toContain(encodeURIComponent('a/b'));
    expect(pdfUrl).toContain(encodeURIComponent('x y'));
  });

  it('PIN: formata em 2 grupos, aceita só dígitos (6) e sabe quando está completo', () => {
    expect(fmtPin('482913')).toBe('482 913');
    expect(fmtPin('000001')).toBe('000 001');
    expect(normalizePinInput('48a2913')).toBe('482913');
    expect(normalizePinInput('123456789')).toBe('123456');
    expect(isCompletePin('123456')).toBe(true);
    expect(isCompletePin('12345')).toBe(false);
    expect(isCompletePin('12a456')).toBe(false);
    expect(isCompletePin('')).toBe(false);
    expect(HOURS_OPTIONS.map((o) => o.value)).toEqual([4, 24, 72]);
    expect(isConsultHours(24)).toBe(true);
    expect(isConsultHours(5)).toBe(false);
  });

  it('validade: relativa ("em 2 h") e absoluta; texto de compartilhamento leva link + PIN + aviso', () => {
    const now = new Date('2026-12-03T12:00:00Z').getTime();
    const in2h = new Date(now + 2 * 3_600_000).toISOString();
    expect(expiresLabel(in2h, now)).toMatch(/^vale até .*\(em 2 h\)$/);
    expect(expiresLabel(new Date(now + 50 * 3_600_000).toISOString(), now)).toMatch(/em 2 d/);
    expect(expiresLabel(new Date(now - 1000).toISOString(), now)).toBe('expirado');
    expect(expiresLabel('lixo')).toBe('');
    const txt = shareText('https://x/#/consulta/abc', '482913', in2h);
    expect(txt).toContain('https://x/#/consulta/abc');
    expect(txt).toContain('PIN: 482 913 (482913)');
    expect(txt).toContain('não encaminhe este link');
    expect(txt).toContain('somente leitura');
  });

  it('convite do médico: rótulo do CRM sem repetir UF; escopos marcados na ordem canônica', () => {
    expect(crmLabel({ crm: '116739-SP', crmUf: 'SP' })).toBe('CRM 116739-SP');
    expect(crmLabel({ crm: '116739', crmUf: 'SP' })).toBe('CRM 116739-SP');
    expect(crmLabel({ crm: '116739', crmUf: null })).toBe('CRM 116739');
    expect(crmLabel({ crm: null, crmUf: 'SP' })).toBe('CRM-SP');
    expect(crmLabel({})).toBe('');
    expect(checkedScopes({ exams: true, summary: true, evolution: false, alerts: false })).toEqual(['exams', 'summary']);
    expect(checkedScopes({ exams: false, summary: false, evolution: false, alerts: false })).toEqual([]);
  });
});

describe('consultLink (web) — resumo para o prontuário (determinístico)', () => {
  it('junta identificação, alergia (não informada), remédios, mudanças, alterados, TFGe, PA, peso, perguntas e rodapé', () => {
    const s = buildConsultSummary(payload);
    expect(s).toContain('Maria, 76a, F.');
    expect(s).toContain('Alergias: não informadas pelo paciente (confirmar).');
    expect(s).toContain('Medicações em uso: Losartana 1× dia');
    expect(s).toContain('Últimos exames: HbA1c 7,9→8,5 %');
    expect(s).toContain('Melhorou: LDL 150→120 mg/dL');
    expect(s).toContain('TFGe 52 mL/min/1,73m² (CKD-EPI 2021, creatinina de '); // data local do fuso do navegador
    expect(s).toContain('PA domiciliar: média 142/88 mmHg (5 medidas, 3 ≥135/85)');
    expect(s).toContain('Peso 72,4 kg (IMC 28,3), -1,2 kg');
    expect(s).toContain('Perguntas do paciente: Posso tomar com alimentos?');
    expect(s.endsWith(CONSULT_FOOTER)).toBe(true);
    // nunca dado que não está na ficha
    expect(s).not.toMatch(/cpf|telefone|@|Silva/i);
  });

  it('com alergia informada e sem perguntas, o resumo reflete', () => {
    const s = buildConsultSummary({ ...payload, allergies: 'Penicilina; AAS', questions: [], changed: { worse: [], better: [] }, abnormal: [] });
    expect(s).toContain('Alergias: Penicilina; AAS.');
    expect(s).not.toContain('Perguntas do paciente');
    expect(s).not.toContain('Últimos exames');
  });
});

describe('consultLink (web) — clientes de fetch com fetch injetável', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('metadados: 200 devolve o corpo; 404/410 viram ConsultError com status e código', async () => {
    const meta = { expiresAt: 'x', hasPin: true, patientFirstName: 'Maria', locked: false, attemptsLeft: 8, retryAfterSec: 0 };
    const ok = vi.fn<typeof fetch>(async () => json(200, meta));
    expect(await fetchConsultMeta(TOKEN, ok as unknown as typeof fetch)).toEqual(meta);
    expect(String(ok.mock.calls[0][0])).toContain('/api/public/consult/' + TOKEN);
    expect((ok.mock.calls[0][1] as RequestInit).cache).toBe('no-store');
    await expect(fetchConsultMeta(TOKEN, vi.fn(async () => json(410, { code: 'LINK_EXPIRED', error: 'expirou' })) as unknown as typeof fetch)).rejects.toMatchObject({ status: 410, code: 'LINK_EXPIRED', message: 'expirou' });
    await expect(fetchConsultMeta(TOKEN, vi.fn(async () => json(404, {})) as unknown as typeof fetch)).rejects.toBeInstanceOf(ConsultError);
  });

  it('unlock manda o PIN no corpo; 401 traz tentativas restantes; 429 traz retryAfterSec; 200 devolve accessToken', async () => {
    const post = vi.fn<typeof fetch>(async () => json(200, { accessToken: '1.q.sig', payload, expiresAt: 'e', accessExpiresAt: 'a' }));
    const r = await unlockConsult(TOKEN, '482913', post as unknown as typeof fetch);
    expect(r.accessToken).toBe('1.q.sig');
    const [, init] = post.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ pin: '482913' });
    const wrong = vi.fn(async () => json(401, { code: 'PIN_WRONG', error: 'PIN incorreto.', attemptsLeft: 7 }));
    const e1 = await unlockConsult(TOKEN, '000000', wrong as unknown as typeof fetch).catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(ConsultError);
    expect((e1 as ConsultError).body.attemptsLeft).toBe(7);
    const locked = vi.fn(async () => json(429, { code: 'PIN_LOCKED', error: 'Muitas tentativas.', retryAfterSec: 600 }));
    const e2 = await unlockConsult(TOKEN, '482913', locked as unknown as typeof fetch).catch((e: unknown) => e);
    expect((e2 as ConsultError).status).toBe(429);
    expect((e2 as ConsultError).body.retryAfterSec).toBe(600);
  });

  it('ficha por accessToken e convite público usam as rotas públicas com no-store', async () => {
    const f = vi.fn<typeof fetch>(async () => json(200, { accessToken: 'x', payload, expiresAt: 'e', accessExpiresAt: 'a' }));
    await fetchConsultFicha(TOKEN, '1.q.sig', f as unknown as typeof fetch);
    expect(String(f.mock.calls[0][0])).toContain(`/api/public/consult/${TOKEN}/ficha?access=1.q.sig`);
    expect(String(f.mock.calls[0][0])).toMatch(/^https?:\/\//); // API_URL absoluta (APK não alcança relativa)
    const d = vi.fn<typeof fetch>(async () => json(200, { name: 'Dr Carlos', specialty: null, crm: '1-SP', crmUf: 'SP', clinicName: null, city: null }));
    expect((await fetchDoctorInvite(CODE, d as unknown as typeof fetch)).name).toBe('Dr Carlos');
    expect(String(d.mock.calls[0][0])).toContain('/api/public/doctor-invite/' + CODE);
    await expect(fetchDoctorInvite(CODE, vi.fn(async () => json(404, { code: 'INVITE_NOT_FOUND', error: 'não' })) as unknown as typeof fetch)).rejects.toMatchObject({ status: 404 });
  });

  it('accessToken em sessionStorage nunca lança (mesmo sem storage) e esquece quando pedido', () => {
    expect(() => { rememberAccess(TOKEN, 'abc'); recallAccess(TOKEN); forgetAccess(TOKEN); }).not.toThrow();
  });

  it('compartilhar: navigator.share quando existe; senão copia; falha vira "failed"', async () => {
    const share = vi.fn(async () => undefined);
    expect(await shareOrCopy('oi', 't', { share: share as unknown as (d: ShareData) => Promise<void> }, async () => true)).toBe('shared');
    expect(share).toHaveBeenCalledTimes(1);
    const copy = vi.fn(async () => true);
    expect(await shareOrCopy('oi', 't', null, copy)).toBe('copied');
    expect(copy).toHaveBeenCalledWith('oi');
    expect(await shareOrCopy('oi', 't', { share: (async () => { throw new Error('cancel'); }) as unknown as (d: ShareData) => Promise<void> }, async () => true)).toBe('copied');
    expect(await shareOrCopy('oi', 't', { canShare: () => false, share: share as unknown as (d: ShareData) => Promise<void> }, async () => false)).toBe('failed');
  });
});
