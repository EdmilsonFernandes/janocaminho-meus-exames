// DOCUMENTOS DO MÉDICO (04/12/26) — timbrado/kits/modelos e emissão de pedido de exames e receita.
import { describe, it, expect, beforeEach } from 'vitest';
import { api, authHeader, resetDb, createUser, createDoctor } from './helpers';
import { prisma } from '../src/prisma';
import { sanitizeExamList, sanitizeLetterhead, sanitizeRxItems } from '../src/routes/doctorDocs.routes';

const itR = (n: string, f: () => Promise<void>) => it(n, { retry: 2 }, f);

async function shareWith(doctorId: string, patientId: string, scopes: string[] = ['exams']) {
  return prisma.doctorShare.upsert({
    where: { patientId_doctorId: { patientId, doctorId } },
    update: { active: true, scopes },
    create: { patientId, doctorId, scopes, active: true },
  });
}

const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('doctor-docs: saneamento (lógica pura)', () => {
  it('lista de exames: tira vazio, repetido (sem diferenciar maiúscula) e corta no teto', () => {
    expect(sanitizeExamList(['TSH', ' tsh ', '', 'a', 'T4 livre', 7])).toEqual(['TSH', 'T4 livre']);
    expect(sanitizeExamList(Array.from({ length: 80 }, (_, i) => `Exame ${i}`))).toHaveLength(60);
    expect(sanitizeExamList('TSH')).toEqual([]);
  });
  it('timbrado: logo só como imagem embutida válida; campos cortados', () => {
    expect(sanitizeLetterhead({ clinicName: '  Clínica   Boa  ', logoDataUrl: LOGO }).clinicName).toBe('Clínica Boa');
    expect(sanitizeLetterhead({ logoDataUrl: LOGO }).logoDataUrl).toBe(LOGO);
    expect(sanitizeLetterhead({ logoDataUrl: 'javascript:alert(1)' }).logoDataUrl).toBe('');
    expect(sanitizeLetterhead({ logoDataUrl: 'data:image/svg+xml;base64,AAAA' }).logoDataUrl).toBe('');
    expect(sanitizeLetterhead({ clinicName: 'x'.repeat(200) }).clinicName).toHaveLength(80);
  });
  it('itens da receita: item sem nome sai; posologia mantém quebra de linha', () => {
    const items = sanitizeRxItems([{ name: 'Item A', quantity: '1 cx', instructions: 'linha 1\r\nlinha 2' }, { name: '', instructions: 'x' }]);
    expect(items).toEqual([{ name: 'Item A', quantity: '1 cx', instructions: 'linha 1\nlinha 2' }]);
  });
});

describe('doctor-docs: rotas', () => {
  let ctx: { user: any; patient: any; token: string };
  let doc: { doctor: any; token: string };

  beforeEach(async () => {
    await resetDb();
    ctx = await createUser();
    doc = await createDoctor({ crm: '99101-SP' });
    await shareWith(doc.doctor.id, ctx.patient.id);
  });

  itR('configuração: vazia por padrão; salvar o timbrado não apaga os kits (atualização parcial)', async () => {
    const empty = await api().get('/api/doctor/doc-settings').set(authHeader(doc.token));
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({ letterhead: null, examKits: [], rxTemplates: [] });

    const kits = await api().put('/api/doctor/doc-settings').set(authHeader(doc.token))
      .send({ examKits: [{ id: 'k1', name: 'Tireoide', exams: ['TSH', 'T4 livre'] }, { name: 'vazio', exams: [] }] });
    expect(kits.status).toBe(200);
    expect(kits.body.examKits).toEqual([{ id: 'k1', name: 'Tireoide', exams: ['TSH', 'T4 livre'] }]);

    const lh = await api().put('/api/doctor/doc-settings').set(authHeader(doc.token))
      .send({ letterhead: { clinicName: 'Clínica Teste', phone: '(11) 0000-0000', logoDataUrl: LOGO, doctorName: 'Dr. Teste', credentials: 'Linha 1\nLinha 2' } });
    expect(lh.body.letterhead.doctorName).toBe('Dr. Teste');
    expect(lh.body.letterhead.credentials).toBe('Linha 1\nLinha 2');
    expect(lh.status).toBe(200);
    expect(lh.body.letterhead.clinicName).toBe('Clínica Teste');
    expect(lh.body.letterhead.logoDataUrl).toBe(LOGO);
    expect(lh.body.examKits).toHaveLength(1);

    const bad = await api().put('/api/doctor/doc-settings').set(authHeader(doc.token)).send({ letterhead: { logoDataUrl: 'data:text/html;base64,AAAA' } });
    expect(bad.status).toBe(400);
    expect((await api().put('/api/doctor/doc-settings').set(authHeader(doc.token)).send({})).status).toBe(400);
    expect((await api().get('/api/doctor/doc-settings')).status).toBe(401);
  });

  itR('pedido de exames com plano de coleta: itens criados sem duplicar, UM lembrete e push neutro', async () => {
    const r = await api().post(`/api/doctor/patients/${ctx.patient.id}/documents`).set(authHeader(doc.token))
      .send({ kind: 'exam-order', exams: ['Hemoglobina glicada', 'TSH', 'tsh'], indication: 'Rotina', collectionPlan: { dueInDays: 30 } });
    expect(r.status).toBe(201);
    expect(r.body.document.kind).toBe('exam-order');
    expect(r.body.document.payload.exams).toEqual(['Hemoglobina glicada', 'TSH']);
    expect(r.body.planned).toBe(2);

    // segundo pedido repetindo um exame ainda pendente: só o novo entra no plano
    const again = await api().post(`/api/doctor/patients/${ctx.patient.id}/documents`).set(authHeader(doc.token))
      .send({ kind: 'exam-order', exams: ['TSH', 'Ferritina'], collectionPlan: { dueInDays: 60 } });
    expect(again.body.planned).toBe(1);
    expect(await prisma.collectionChecklistItem.count({ where: { patientId: ctx.patient.id, status: 'pending' } })).toBe(3);

    expect(await prisma.reminder.count({ where: { patientId: ctx.patient.id, type: 'exame' } })).toBe(2); // um por pedido
    const notif = await prisma.notification.findFirst({ where: { userId: ctx.user.id, type: 'collection_checklist' } });
    expect(notif).toBeTruthy();
    expect(notif!.body).not.toMatch(/glicada|tsh|ferritina/i);

    const list = await api().get(`/api/doctor/patients/${ctx.patient.id}/documents`).set(authHeader(doc.token));
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(2);
  });

  itR('pedido sem plano de coleta não cria item; validações', async () => {
    const r = await api().post(`/api/doctor/patients/${ctx.patient.id}/documents`).set(authHeader(doc.token)).send({ kind: 'exam-order', exams: ['TSH'] });
    expect(r.status).toBe(201);
    expect(r.body.planned).toBe(0);
    expect(await prisma.collectionChecklistItem.count({ where: { patientId: ctx.patient.id } })).toBe(0);

    const post = (body: any) => api().post(`/api/doctor/patients/${ctx.patient.id}/documents`).set(authHeader(doc.token)).send(body);
    expect((await post({ kind: 'exam-order', exams: [] })).status).toBe(400);
    expect((await post({ kind: 'exam-order', exams: ['TSH'], collectionPlan: { dueInDays: 7 } })).status).toBe(400);
    expect((await post({ kind: 'atestado', exams: ['TSH'] })).status).toBe(400);
    expect((await post({ kind: 'prescription', items: [] })).status).toBe(400);
  });

  itR('receita: guarda só o que o médico escreveu; outro médico do paciente não vê', async () => {
    const r = await api().post(`/api/doctor/patients/${ctx.patient.id}/documents`).set(authHeader(doc.token))
      .send({ kind: 'prescription', items: [{ name: 'Item de teste 10 mg', quantity: '30 comprimidos', instructions: 'Tomar 1 ao dia.' }], notes: 'Retorno em 30 dias.' });
    expect(r.status).toBe(201);
    expect(r.body.document.payload).toEqual({ items: [{ name: 'Item de teste 10 mg', quantity: '30 comprimidos', instructions: 'Tomar 1 ao dia.' }], notes: 'Retorno em 30 dias.' });

    const other = await createDoctor({ crm: '99102-SP' });
    await shareWith(other.doctor.id, ctx.patient.id);
    const seen = await api().get(`/api/doctor/patients/${ctx.patient.id}/documents`).set(authHeader(other.token));
    expect(seen.status).toBe(200);
    expect(seen.body.items).toEqual([]);
  });

  itR('sem compartilhamento ativo → 403 (listar e emitir)', async () => {
    const outsider = await createDoctor({ crm: '99103-SP' });
    expect((await api().get(`/api/doctor/patients/${ctx.patient.id}/documents`).set(authHeader(outsider.token))).status).toBe(403);
    expect((await api().post(`/api/doctor/patients/${ctx.patient.id}/documents`).set(authHeader(outsider.token)).send({ kind: 'exam-order', exams: ['TSH'] })).status).toBe(403);
  });
});
