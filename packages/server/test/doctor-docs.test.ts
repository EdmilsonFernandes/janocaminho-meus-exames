// DOCUMENTOS DO MÉDICO (04/12/26) — timbrado/kits/modelos e emissão de pedido de exames e receita.
// 2ª leva: assinatura digitalizada, vários timbrados com ativo, convênio e "separar guias" no pedido,
// via e duração no item da receita — tudo sanitizado do mesmo jeito.
import { describe, it, expect, beforeEach } from 'vitest';
import { api, authHeader, resetDb, createUser, createDoctor, createExam, createItem } from './helpers';
import { prisma } from '../src/prisma';
import {
  LETTERHEADS_MAX, normalizeVia, planDocSettingsUpdate, readDocExtras, sanitizeExamList, sanitizeLetterhead, sanitizeLetterheads, sanitizeRxItems,
} from '../src/routes/doctorDocs.routes';

const itR = (n: string, f: () => Promise<void>) => it(n, { retry: 2 }, f);

async function shareWith(doctorId: string, patientId: string, scopes: string[] = ['exams']) {
  return prisma.doctorShare.upsert({
    where: { patientId_doctorId: { patientId, doctorId } },
    update: { active: true, scopes },
    create: { patientId, doctorId, scopes, active: true },
  });
}

const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const SIGN = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGA59WqQAAAAABJRU5ErkJggg==';
const EMPTY_EXTRAS = { signatureDataUrl: '', letterheads: [], activeLetterheadId: null };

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

  it('via do item: normalizada para a lista fechada; fora da lista é removida', () => {
    expect(normalizeVia('uso oral')).toBe('USO ORAL');
    expect(normalizeVia('Uso Subcutâneo')).toBe('USO SUBCUTÂNEO');
    expect(normalizeVia('USO SUBCUTÂNEA')).toBe('USO SUBCUTÂNEO');
    expect(normalizeVia('sc')).toBe('USO SUBCUTÂNEO');
    expect(normalizeVia('INALATÓRIO')).toBe('USO INALATÓRIO');
    expect(normalizeVia('intravenosa')).toBeUndefined();
    expect(normalizeVia('')).toBeUndefined();
    expect(normalizeVia(null)).toBeUndefined();
    const items = sanitizeRxItems([{ name: 'Item A', via: 'uso oral', duration: 'Uso contínuo' }, { name: 'Item B', via: 'intravenosa', duration: '' }, { name: 'Item C' }]);
    expect(items[0]).toEqual({ name: 'Item A', quantity: '', instructions: '', via: 'USO ORAL', duration: 'Uso contínuo' });
    // sem via/duração o item continua no formato de sempre (payload antigo não muda de forma)
    expect(items[1]).toEqual({ name: 'Item B', quantity: '', instructions: '' });
    expect(items[2]).toEqual({ name: 'Item C', quantity: '', instructions: '' });
  });

  it('lista de timbrados: vazio fora, rótulo cai no nome da clínica, id repetido ganha outro, teto de 6', () => {
    const list = sanitizeLetterheads([
      { id: 'a', label: 'IATO', letterhead: { clinicName: 'IATO', logoDataUrl: LOGO } },
      { id: 'a', letterhead: { clinicName: 'Consultório Particular' } },
      { letterhead: {} },
      { letterhead: 'x' },
      null,
    ]);
    expect(list).toHaveLength(2);
    // o timbrado carrega também "como você assina" (nome na folha, títulos, linha extra do rodapé)
    expect(list[0]).toEqual({ id: 'a', label: 'IATO', letterhead: { clinicName: 'IATO', tagline: '', address: '', cityUf: '', phone: '', email: '', site: '', doctorName: '', credentials: '', footerNote: '', logoDataUrl: LOGO } });
    expect(list[1].id).not.toBe('a');
    expect(list[1].label).toBe('Consultório Particular');
    expect(sanitizeLetterheads(Array.from({ length: 12 }, (_, i) => ({ letterhead: { clinicName: `Local ${i}` } })))).toHaveLength(LETTERHEADS_MAX);
    expect(sanitizeLetterheads('nope')).toEqual([]);
  });

  it('readDocExtras: JSON antigo ou editado à mão não quebra (assinatura inválida sai, ativo órfão vira null)', () => {
    expect(readDocExtras(null)).toEqual(EMPTY_EXTRAS);
    expect(readDocExtras({ signatureDataUrl: 'javascript:alert(1)', letterheads: [{ id: 'a', letterhead: { clinicName: 'X' } }], activeLetterheadId: 'zzz' }))
      .toEqual({ signatureDataUrl: '', letterheads: [{ id: 'a', label: 'X', letterhead: expect.objectContaining({ clinicName: 'X' }) }], activeLetterheadId: null });
    expect(readDocExtras({ signatureDataUrl: SIGN, letterheads: [{ id: 'a', letterhead: { clinicName: 'X' } }], activeLetterheadId: 'a' }).activeLetterheadId).toBe('a');
  });
});

describe('doctor-docs: atualização parcial das configurações (lógica pura)', () => {
  const IATO = { clinicName: 'IATO', cityUf: 'São José dos Campos - SP' };
  const PARTICULAR = { clinicName: 'Consultório Particular' };
  const withList = (activeLetterheadId: string | null = 'a') => ({ letterhead: IATO, extras: { ...EMPTY_EXTRAS, letterheads: [ { id: 'a', label: 'IATO', letterhead: IATO }, { id: 'b', label: 'Particular', letterhead: PARTICULAR } ], activeLetterheadId } });

  it('escolher o ativo copia esse timbrado para `letterhead` (quem só lê `letterhead` vê o ativo)', () => {
    const { data, error } = planDocSettingsUpdate(withList(), { activeLetterheadId: 'b' });
    expect(error).toBeUndefined();
    expect(data.letterhead.clinicName).toBe('Consultório Particular');
    expect(data.extras).toMatchObject({ activeLetterheadId: 'b', letterheads: [ { id: 'a' }, { id: 'b' } ] });
    expect(data.examKits).toBeUndefined(); // atualização parcial: só o que veio
  });

  it('salvar `letterhead` direto (tela antiga) atualiza o timbrado ATIVO dentro da lista', () => {
    const { data } = planDocSettingsUpdate(withList('b'), { letterhead: { clinicName: 'Particular Novo' } });
    expect(data.letterhead.clinicName).toBe('Particular Novo');
    expect((data.extras as any).letterheads).toEqual([
      { id: 'a', label: 'IATO', letterhead: expect.objectContaining({ clinicName: 'IATO' }) },
      { id: 'b', label: 'Particular', letterhead: expect.objectContaining({ clinicName: 'Particular Novo' }) },
    ]);
    expect((data.extras as any).activeLetterheadId).toBe('b');
  });

  it('lista nova sem o ativo: o primeiro vira o ativo; lista vazia deixa `letterhead` como está', () => {
    const { data } = planDocSettingsUpdate(withList('b'), { letterheads: [{ id: 'c', letterhead: { clinicName: 'Nova Clínica' } }] });
    expect(data.letterhead.clinicName).toBe('Nova Clínica');
    expect((data.extras as any).activeLetterheadId).toBe('c');
    const emptied = planDocSettingsUpdate(withList('b'), { letterheads: [] });
    expect(emptied.data.letterhead).toBeUndefined();
    expect(emptied.data.extras).toEqual({ ...EMPTY_EXTRAS, letterheads: [] });
  });

  it('ativo que não está na lista → 400 com orientação; assinatura inválida → 400; vazia apaga', () => {
    expect(planDocSettingsUpdate(withList(), { activeLetterheadId: 'zzz' }).error).toMatch(/Timbrado não encontrado/);
    expect(planDocSettingsUpdate(withList(), { signatureDataUrl: 'javascript:alert(1)' }).error).toMatch(/Assinatura inválida/);
    expect(planDocSettingsUpdate(withList(), { signatureDataUrl: 'data:image/svg+xml;base64,AAAA' }).error).toMatch(/Assinatura inválida/);
    expect(planDocSettingsUpdate(withList(), { signatureDataUrl: 'x'.repeat(400_001) }).error).toMatch(/Assinatura inválida/);
    const ok = planDocSettingsUpdate({ ...withList(), extras: { ...withList().extras, signatureDataUrl: SIGN } }, { signatureDataUrl: '' });
    expect((ok.data.extras as any).signatureDataUrl).toBe('');
    expect(ok.data.letterhead).toBeUndefined(); // só a assinatura mudou
    expect(planDocSettingsUpdate(withList(), { letterheads: [{ letterhead: { clinicName: 'X', logoDataUrl: 'data:text/html;base64,AA' } }] }).error).toMatch(/Logo do timbrado 1/);
  });

  it('banco sem a coluna `extras`: o que sempre teve continua salvando; nada de extras é gravado', () => {
    const { data, error } = planDocSettingsUpdate({ letterhead: null, extras: null }, { letterhead: PARTICULAR, examKits: [] });
    expect(error).toBeUndefined();
    expect(data).toEqual({ letterhead: expect.objectContaining(PARTICULAR), examKits: [] });
    expect(planDocSettingsUpdate({ letterhead: null, extras: null }, {}).data).toEqual({});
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
    expect(empty.body).toEqual({ letterhead: null, examKits: [], rxTemplates: [], ...EMPTY_EXTRAS });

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

  itR('assinatura digital e vários timbrados: salvar, escolher o ativo e manter o resto', async () => {
    const sig = await api().put('/api/doctor/doc-settings').set(authHeader(doc.token)).send({ signatureDataUrl: SIGN });
    expect(sig.status).toBe(200);
    expect(sig.body.signatureDataUrl).toBe(SIGN);
    expect(sig.body.letterhead).toBeNull(); // só a assinatura mudou

    const list = await api().put('/api/doctor/doc-settings').set(authHeader(doc.token))
      .send({ letterheads: [{ id: 'a', label: 'Timbrado IATO', letterhead: { clinicName: 'IATO', logoDataUrl: LOGO } }, { id: 'b', label: 'Consultório Particular', letterhead: { clinicName: 'Particular' } }] });
    expect(list.status).toBe(200);
    expect(list.body.letterheads.map((l: any) => l.label)).toEqual(['Timbrado IATO', 'Consultório Particular']);
    expect(list.body.signatureDataUrl).toBe(SIGN); // a lista não apagou a assinatura
    expect(list.body.activeLetterheadId).toBeNull();

    const active = await api().put('/api/doctor/doc-settings').set(authHeader(doc.token)).send({ activeLetterheadId: 'b' });
    expect(active.status).toBe(200);
    expect(active.body.activeLetterheadId).toBe('b');
    expect(active.body.letterhead.clinicName).toBe('Particular'); // ativo espelhado no campo de sempre
    expect(active.body.letterheads).toHaveLength(2);

    expect((await api().put('/api/doctor/doc-settings').set(authHeader(doc.token)).send({ activeLetterheadId: 'zzz' })).status).toBe(400);
    expect((await api().put('/api/doctor/doc-settings').set(authHeader(doc.token)).send({ signatureDataUrl: 'data:text/html;base64,AA' })).status).toBe(400);
    // quem só lê `letterhead` (versão antiga da tela) continua funcionando
    const again = await api().get('/api/doctor/doc-settings').set(authHeader(doc.token));
    expect(again.body.letterhead.clinicName).toBe('Particular');
    expect(again.body.letterheads.map((l: any) => l.id)).toEqual(['a', 'b']);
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

  itR('pedido guarda convênio e "separar guias"; sem plano de coleta não cria item; validações', async () => {
    const r = await api().post(`/api/doctor/patients/${ctx.patient.id}/documents`).set(authHeader(doc.token))
      .send({ kind: 'exam-order', exams: ['TSH', 'Ultrassom de abdome total'], convenio: '  Unimed   Nacional  ', splitGuides: true });
    expect(r.status).toBe(201);
    expect(r.body.planned).toBe(0);
    expect(r.body.document.payload).toEqual({ exams: ['TSH', 'Ultrassom de abdome total'], indication: '', convenio: 'Unimed Nacional', split: true });
    // pedido antigo (sem os campos novos) continua igual a antes
    const plain = await api().post(`/api/doctor/patients/${ctx.patient.id}/documents`).set(authHeader(doc.token)).send({ kind: 'exam-order', exams: ['TSH'] });
    expect(plain.body.document.payload).toEqual({ exams: ['TSH'], indication: '', convenio: '', split: false });
    expect(await prisma.collectionChecklistItem.count({ where: { patientId: ctx.patient.id } })).toBe(0);

    const post = (body: any) => api().post(`/api/doctor/patients/${ctx.patient.id}/documents`).set(authHeader(doc.token)).send(body);
    expect((await post({ kind: 'exam-order', exams: [] })).status).toBe(400);
    expect((await post({ kind: 'exam-order', exams: ['TSH'], collectionPlan: { dueInDays: 7 } })).status).toBe(400);
    expect((await post({ kind: 'atestado', exams: ['TSH'] })).status).toBe(400);
    expect((await post({ kind: 'prescription', items: [] })).status).toBe(400);
  });

  itR('receita: guarda só o que o médico escreveu (com via, duração e convênio); outro médico do paciente não vê', async () => {
    const r = await api().post(`/api/doctor/patients/${ctx.patient.id}/documents`).set(authHeader(doc.token))
      .send({ kind: 'prescription', items: [{ name: 'Item de teste 10 mg', quantity: '30 comprimidos', instructions: 'Tomar 1 ao dia.', via: 'uso oral', duration: '3 meses' }, { name: 'Item sem via', via: 'intravenosa' }], notes: 'Retorno em 30 dias.', convenio: 'Amil' });
    expect(r.status).toBe(201);
    expect(r.body.document.payload).toEqual({
      items: [
        { name: 'Item de teste 10 mg', quantity: '30 comprimidos', instructions: 'Tomar 1 ao dia.', via: 'USO ORAL', duration: '3 meses' },
        { name: 'Item sem via', quantity: '', instructions: '' },
      ],
      notes: 'Retorno em 30 dias.',
      convenio: 'Amil',
    });
    // receita sem convênio nem via: payload idêntico ao de antes
    const legacy = await api().post(`/api/doctor/patients/${ctx.patient.id}/documents`).set(authHeader(doc.token))
      .send({ kind: 'prescription', items: [{ name: 'Item de teste 10 mg', quantity: '30 comprimidos', instructions: 'Tomar 1 ao dia.' }], notes: 'Retorno em 30 dias.' });
    expect(legacy.body.document.payload).toEqual({ items: [{ name: 'Item de teste 10 mg', quantity: '30 comprimidos', instructions: 'Tomar 1 ao dia.' }], notes: 'Retorno em 30 dias.' });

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
  itR('pedido como unidade: resultado enviado depois do pedido dá baixa no item; exame antigo não conta; baixa manual completa', async () => {
    const order = await api().post(`/api/doctor/patients/${ctx.patient.id}/documents`).set(authHeader(doc.token))
      .send({ kind: 'exam-order', exams: ['TSH', 'Ferritina', 'Hemograma completo'], collectionPlan: { dueInDays: 30 } });
    expect(order.status).toBe(201);
    const orderId = order.body.document.id;
    const get = async () => (await api().get(`/api/doctor/patients/${ctx.patient.id}/orders`).set(authHeader(doc.token))).body.orders;

    let o = (await get())[0];
    expect(o).toMatchObject({ id: orderId, total: 3, done: 0, state: 'waiting', planned: true });
    expect(o.items.map((i: any) => i.status)).toEqual(['pending', 'pending', 'pending']);

    // exame colhido MUITO antes do pedido, enviado agora: não responde o pedido
    await createItem((await createExam(ctx.patient.id, { performedAt: new Date(Date.now() - 200 * 86400000) })).id, { nameCanonical: 'FERRITINA', valueNumeric: 80, unit: 'ng/mL' });
    expect((await get())[0].done).toBe(0);

    // resultado novo de TSH
    await createItem((await createExam(ctx.patient.id, { performedAt: new Date() })).id, { nameCanonical: 'TSH', valueNumeric: 9.1, unit: 'mUI/L', refLow: 0.4, refHigh: 4, isAbnormal: true, flag: 'HIGH' });
    o = (await get())[0];
    expect(o).toMatchObject({ done: 1, state: 'partial', abnormal: 1 });
    const tsh = o.items.find((i: any) => i.name === 'TSH');
    expect(tsh.status).toBe('done');
    expect(tsh.result).toMatchObject({ valueNumeric: 9.1, unit: 'mUI/L', isAbnormal: true });

    // os itens do pedido saem da lista avulsa do plano de coleta
    const loose = await api().get(`/api/doctor/patients/${ctx.patient.id}/checklist?loose=1`).set(authHeader(doc.token));
    expect(loose.body.items).toEqual([]);
    const all = await api().get(`/api/doctor/patients/${ctx.patient.id}/checklist`).set(authHeader(doc.token));
    expect(all.body.items).toHaveLength(3);
    expect(all.body.items.every((i: any) => i.orderId === orderId)).toBe(true);

    // baixa manual ("recebi em papel") nos dois que faltam → completo; desfazer volta a parcial
    const put = (exam: string, received = true) => api().put(`/api/doctor/patients/${ctx.patient.id}/orders/${orderId}/received`).set(authHeader(doc.token)).send({ exam, received });
    expect((await put('Ferritina')).body.order.done).toBe(2);
    const full = await put('Hemograma completo');
    expect(full.body.order).toMatchObject({ done: 3, state: 'complete' });
    expect((await put('Ferritina', false)).body.order).toMatchObject({ done: 2, state: 'partial' });
    expect((await put('Exame fora do pedido')).status).toBe(400);

    // outro médico do mesmo paciente não vê nem altera o pedido alheio
    const other = await createDoctor({ crm: '99104-SP' });
    await shareWith(other.doctor.id, ctx.patient.id);
    expect((await api().get(`/api/doctor/patients/${ctx.patient.id}/orders`).set(authHeader(other.token))).body.orders).toEqual([]);
    expect((await api().put(`/api/doctor/patients/${ctx.patient.id}/orders/${orderId}/received`).set(authHeader(other.token)).send({ exam: 'TSH' })).status).toBe(404);
  });
  itR('painel: resultado de pedido aparece por paciente; sem resultado ou com acesso revogado, não aparece', async () => {
    await api().post(`/api/doctor/patients/${ctx.patient.id}/documents`).set(authHeader(doc.token)).send({ kind: 'exam-order', exams: ['TSH', 'Ferritina'] });
    const get = async () => (await api().get('/api/doctor/orders/results').set(authHeader(doc.token))).body.items;
    expect(await get()).toEqual([]); // pedido sem resultado ainda

    await createItem((await createExam(ctx.patient.id, { performedAt: new Date() })).id, { nameCanonical: 'TSH', valueNumeric: 9.1, unit: 'mUI/L', isAbnormal: true, flag: 'HIGH' });
    const items = await get();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ patientId: ctx.patient.id, done: 1, total: 2, abnormal: 1 });
    expect(items[0].lastResultAt).toBeTruthy();

    await prisma.doctorShare.updateMany({ where: { doctorId: doc.doctor.id, patientId: ctx.patient.id }, data: { active: false } });
    expect(await get()).toEqual([]);
    expect((await api().get('/api/doctor/orders/results')).status).toBe(401);
  });
  itR('paciente: vê os pedidos com o nome do médico, liga um exame ao pedido e marca "já fiz"; outro usuário não acessa', async () => {
    const order = await api().post(`/api/doctor/patients/${ctx.patient.id}/documents`).set(authHeader(doc.token)).send({ kind: 'exam-order', exams: ['TSH', 'Ultrassom de abdome total'] });
    const orderId = order.body.document.id;
    const mine = async () => (await api().get('/api/collection-checklist/orders').set(authHeader(ctx.token))).body.orders;

    let o = (await mine())[0];
    expect(o).toMatchObject({ id: orderId, total: 2, done: 0 });
    expect(o.doctorName).toBeTruthy();

    // exame colhido ANTES do pedido: só conta porque o paciente disse que é deste pedido
    const exam = await createExam(ctx.patient.id, { performedAt: new Date(Date.now() - 40 * 86400000) });
    await createItem(exam.id, { nameCanonical: 'TSH', valueNumeric: 2.1, unit: 'mUI/L' });
    expect((await mine())[0].done).toBe(0);
    expect((await api().put(`/api/collection-checklist/orders/${orderId}/link`).set(authHeader(ctx.token)).send({ examId: exam.id })).status).toBe(200);
    expect((await mine())[0].done).toBe(1);
    expect((await api().put(`/api/collection-checklist/orders/${orderId}/link`).set(authHeader(ctx.token)).send({ examId: 'nao-existe' })).status).toBe(400);

    // "já fiz" no exame de imagem → o médico vê a baixa como informada pelo paciente
    expect((await api().put(`/api/collection-checklist/orders/${orderId}/done`).set(authHeader(ctx.token)).send({ exam: 'Ultrassom de abdome total' })).status).toBe(200);
    const seenByDoctor = (await api().get(`/api/doctor/patients/${ctx.patient.id}/orders`).set(authHeader(doc.token))).body.orders[0];
    expect(seenByDoctor).toMatchObject({ done: 2, state: 'complete' });
    expect(seenByDoctor.items.find((i: any) => i.name === 'Ultrassom de abdome total')).toMatchObject({ status: 'manual', by: 'patient' });

    // outra conta não enxerga nem altera
    const stranger = await createUser();
    expect((await api().get('/api/collection-checklist/orders').set(authHeader(stranger.token))).body.orders).toEqual([]);
    expect((await api().put(`/api/collection-checklist/orders/${orderId}/done`).set(authHeader(stranger.token)).send({ exam: 'TSH' })).status).toBe(404);
    expect((await api().put(`/api/collection-checklist/orders/${orderId}/link`).set(authHeader(stranger.token)).send({ examId: exam.id })).status).toBe(404);
    expect((await api().get('/api/collection-checklist/orders')).status).toBe(401);
  });
});
