// @vitest-environment node
// "Compartilhar com médico" na tela do exame (evolução 03/12/26 — frente EXAM). Padrão da casa:
// HTML da linha (view pura) + regras e chamadas com fetch mockado. O que importa: médico sem
// acesso → botão "Liberar este exame"; com acesso → "já tem acesso"; cada estado chama a rota
// certa; 402 devolve a mensagem do servidor; erro de rede vira "Tentar de novo".
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import {
  accessText,
  buildDoctorRows,
  examAccessState,
  grantedRow,
  grantExamAccess,
  loadDoctorRows,
  ShareDoctorRow,
  splitCrm,
  type DoctorRow,
  type GrantResult,
  type MyDoctorItem,
  type ShareLike,
} from './ShareWithDoctorSheet';

// SecondaryButton puxa theme.ts (createTheme quebra em teste node) — vira um <button> simples.
vi.mock('../SecondaryButton', () => ({
  SecondaryButton: (props: { children?: ReactNode } & Record<string, unknown>) => {
    const { children, ...rest } = props;
    return <button {...(rest as unknown as ComponentPropsWithoutRef<'button'>)}>{children}</button>;
  },
}));

// O token da sessão vem do localStorage (config.ts) — aqui não há navegador.
vi.stubGlobal('localStorage', { getItem: () => 'tk', setItem: () => {}, removeItem: () => {} });

const theme = createTheme();
const render = (row: DoctorRow, failure?: GrantResult | null, busy = false) =>
  renderToString(
    <ThemeProvider theme={theme}>
      <ShareDoctorRow row={row} failure={failure ?? null} busy={busy} onGrant={() => undefined} onManage={() => undefined} />
    </ThemeProvider>,
  );
const conta = (html: string, trecho: string) => html.split(trecho).length - 1;

const EXAM = 'exam-1';
const PATIENT = 'pat-1';
const share = (over: Partial<ShareLike> = {}): ShareLike => ({ id: 'share-1', scopes: ['exams'], examIds: [], state: 'active', ...over });
const item = (over: Partial<MyDoctorItem> = {}): MyDoctorItem => ({ id: 'link-1', patientId: PATIENT, doctor: { id: 'doc-1', name: 'Ana Souza', specialty: 'Cardiologia', crm: '116739-SP', crmUf: 'SP' }, share: null, ...over });

const rowsOf = (items: MyDoctorItem[]) => buildDoctorRows(items, { examId: EXAM, patientId: PATIENT });
const row = (state: DoctorRow['state'], over: Partial<DoctorRow> = {}): DoctorRow => ({
  key: 'doc-1', doctorId: 'doc-1', name: 'Ana Souza', specialty: 'Cardiologia', crm: '116739-SP', crmUf: 'SP',
  state, shareId: state === 'link-only' ? null : 'share-1', scopes: state === 'grant-scope' ? ['evolution'] : ['exams'],
  examIds: state === 'grant-restricted' ? ['exam-outro'] : [], expiresAt: null, revokedAt: null, ...over,
});

describe('buildDoctorRows — estado deste exame por médico (fetch: GET /my-doctors)', () => {
  it('médico salvo sem compartilhamento → link-only', () => {
    expect(rowsOf([item()])[0].state).toBe('link-only');
  });

  it('compartilhamento ativo com todos os exames, ou já com este exame no recorte → has-access', () => {
    expect(rowsOf([item({ share: share() })])[0].state).toBe('has-access');
    expect(rowsOf([item({ share: share({ examIds: [EXAM] }) })])[0].state).toBe('has-access');
  });

  it('compartilhamento ativo, mas o recorte não inclui este exame → grant-restricted', () => {
    expect(rowsOf([item({ share: share({ examIds: ['exam-outro'] }) })])[0].state).toBe('grant-restricted');
  });

  it('compartilhamento ativo sem o escopo de exames → grant-scope; revogado ou expirado → paused', () => {
    expect(rowsOf([item({ share: share({ scopes: ['evolution'] }) })])[0].state).toBe('grant-scope');
    expect(rowsOf([item({ share: share({ state: 'revoked' }) })])[0].state).toBe('paused');
    expect(rowsOf([item({ share: share({ state: 'expired' }) })])[0].state).toBe('paused');
    expect(examAccessState(undefined, EXAM)).toBe('link-only');
  });

  it('só entra médico do paciente do exame; médico sem nome/id e lixo ficam fora; sem duplicar médico', () => {
    const items = [
      item(),
      item({ id: 'link-2', patientId: 'pat-outro', doctor: { id: 'doc-2', name: 'Outro Paciente' } }),
      item({ id: 'link-3', patientId: PATIENT, doctor: { id: 'doc-3', name: 'Bia Lima', specialty: 'Endocrinologia' } }),
      // share órfão legado do mesmo doc-3 + item sem share: fica um só, com o share
      { id: null, patientId: PATIENT, linked: false, doctor: { id: 'doc-3', name: 'Bia Lima' }, share: share({ id: 'share-3' }) },
      { id: 'x' }, null, 'lixo',
    ] as unknown as MyDoctorItem[];
    const rows = rowsOf(items);
    expect(rows.map((r) => r.doctorId).sort()).toEqual(['doc-1', 'doc-3']);
    expect(rows.find((r) => r.doctorId === 'doc-3')?.shareId).toBe('share-3');
    // ordenado pelo nome
    expect(rows.map((r) => r.name)).toEqual(['Ana Souza', 'Bia Lima']);
  });
});

describe('ShareDoctorRow — o que a pessoa vê', () => {
  it('médico sem acesso → botão "Liberar este exame", sem o selo de acesso', () => {
    const html = render(row('link-only'));
    expect(html).toContain('Liberar este exame');
    expect(html).toContain('data-testid="share-doctor-grant"');
    expect(html).not.toContain('Já tem acesso a este exame');
    expect(html).toContain('Dr. Ana Souza');
    expect(html).toContain('Cardiologia');
    expect(html).toContain('CRM 116739-SP');
    expect(html).toContain('não vê nenhum dado seu');
  });

  it('médico com acesso → "já tem acesso a este exame" e nenhum botão de liberar', () => {
    const html = render(row('has-access'));
    expect(html).toContain('Já tem acesso a este exame');
    expect(html).not.toContain('Liberar este exame');
    expect(html).not.toContain('data-testid="share-doctor-grant"');
  });

  it('recorte restrito e sem escopo de exames também oferecem "Liberar este exame"', () => {
    expect(render(row('grant-restricted'))).toContain('Liberar este exame');
    expect(render(row('grant-restricted'))).toContain('este ainda não');
    expect(render(row('grant-scope'))).toContain('Liberar este exame');
    expect(render(row('grant-scope'))).toContain('nenhum exame');
  });

  it('acesso revogado ou expirado NÃO oferece liberar aqui: manda para Meus médicos', () => {
    const rev = render(row('paused', { revokedAt: '2026-10-01T00:00:00.000Z' }));
    expect(rev).toContain('Você revogou o acesso a este médico.');
    expect(rev).toContain('Ver em Meus médicos');
    expect(rev).not.toContain('Liberar este exame');
    const exp = render(row('paused', { expiresAt: '2026-10-05T12:00:00.000Z' }));
    expect(exp).toContain('O acesso expirou em 05 out 2026.');
  });

  it('402 de créditos: mostra a mensagem do servidor e mantém o botão de liberar', () => {
    const html = render(row('link-only'), { ok: false, kind: 'credits', message: 'Compartilhar custa 3 créditos.' });
    expect(html).toContain('Compartilhar custa 3 créditos.');
    expect(html).toContain('role="alert"');
    expect(html).toContain('Liberar este exame');
    expect(html).not.toContain('Tentar de novo');
  });

  it('falha de rede: mensagem amigável e o botão vira "Tentar de novo"', () => {
    const html = render(row('link-only'), { ok: false, kind: 'network' });
    expect(html).toContain('Sem conexão. Verifique sua internet e tente de novo.');
    expect(html).toContain('Tentar de novo');
    expect(html).not.toContain('Liberar este exame');
  });

  it('enquanto libera: botão desabilitado dizendo "Liberando…"', () => {
    const html = render(row('link-only'), null, true);
    expect(html).toContain('Liberando…');
    expect(html).toContain('disabled');
  });

  it('depois de liberar, a linha vira "já tem acesso"', () => {
    const after = grantedRow(row('link-only'), EXAM);
    expect(after.state).toBe('has-access');
    expect(accessText(after).action).toBe('none');
    const html = render(after);
    expect(html).toContain('Já tem acesso a este exame');
    expect(html).not.toContain('Liberar este exame');
  });
});

describe('grantExamAccess — cada estado chama a rota certa (fetch mockado)', () => {
  type FetchMock = ReturnType<typeof vi.fn>;
  type Call = [string, RequestInit];
  const calls = (f: typeof fetch) => (f as FetchMock).mock.calls as unknown as Call[];
  const ok = (status = 200) => vi.fn(async () => new Response(JSON.stringify({ share: { id: 'share-1' } }), { status })) as unknown as typeof fetch;
  const fail = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it('só vinculado → POST /doctor-shares com escopo de exames e este exame (paciente do exame)', async () => {
    const f = ok(201);
    expect(await grantExamAccess(row('link-only'), { examId: EXAM, patientId: PATIENT }, f)).toEqual({ ok: true });
    const [[url, init]] = calls(f);
    expect(url).toMatch(/\/doctor-shares$/);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ doctorCrm: '116739', doctorUf: 'SP', doctorName: 'Ana Souza', scopes: ['exams'], patientId: PATIENT, examIds: [EXAM] });
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tk');
  });

  it('recorte restrito → POST /doctor-shares/:id/exams só com o examId (sem cobrar)', async () => {
    const f = ok();
    expect(await grantExamAccess(row('grant-restricted'), { examId: EXAM, patientId: PATIENT }, f)).toEqual({ ok: true });
    const [[url, init]] = calls(f);
    expect(url).toMatch(/\/doctor-shares\/share-1\/exams$/);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ examId: EXAM });
  });

  it('sem escopo de exames → PATCH do share somando o escopo e limitando ao(s) exame(s)', async () => {
    const f = ok();
    expect(await grantExamAccess(row('grant-scope'), { examId: EXAM, patientId: PATIENT }, f)).toEqual({ ok: true });
    let [[url, init]] = calls(f);
    expect(url).toMatch(/\/doctor-shares\/share-1$/);
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ scopes: ['evolution', 'exams'], examIds: [EXAM] });
    // com recorte já existente, soma este exame sem repetir
    const f2 = ok();
    await grantExamAccess(row('grant-scope', { examIds: ['exam-a'] }), { examId: EXAM, patientId: PATIENT }, f2);
    [[url, init]] = calls(f2);
    expect(JSON.parse(String(init.body))).toEqual({ scopes: ['evolution', 'exams'], examIds: ['exam-a', EXAM] });
  });

  it('402 → mensagem do servidor (créditos), sem exceção', async () => {
    const f = fail(402, { error: 'insufficient_credits', message: 'Compartilhar custa 3 créditos.' });
    expect(await grantExamAccess(row('link-only'), { examId: EXAM, patientId: PATIENT }, f)).toEqual({ ok: false, kind: 'credits', message: 'Compartilhar custa 3 créditos.' });
    const f2 = fail(402, { error: 'Saldo insuficiente.' });
    expect(await grantExamAccess(row('link-only'), { examId: EXAM, patientId: PATIENT }, f2)).toEqual({ ok: false, kind: 'credits', message: 'Saldo insuficiente.' });
  });

  it('409 (compartilhamento pausado) → orientação de reativar em Meus médicos', async () => {
    const f = fail(409, { error: 'Compartilhamento revogado — reative antes de compartilhar exames.' });
    expect(await grantExamAccess(row('grant-restricted'), { examId: EXAM, patientId: PATIENT }, f)).toEqual({ ok: false, kind: 'paused', message: 'Compartilhamento revogado — reative antes de compartilhar exames.' });
  });

  it('erro de rede → kind network; outro erro → mensagem do servidor; quem já tem acesso não chama a rede', async () => {
    const offline = vi.fn(async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
    expect(await grantExamAccess(row('link-only'), { examId: EXAM, patientId: PATIENT }, offline)).toEqual({ ok: false, kind: 'network' });
    const f = fail(500, { error: 'Falha interna' });
    expect(await grantExamAccess(row('link-only'), { examId: EXAM, patientId: PATIENT }, f)).toEqual({ ok: false, kind: 'error', message: 'Falha interna' });
    const f0 = ok();
    const already = await grantExamAccess(row('has-access'), { examId: EXAM, patientId: PATIENT }, f0);
    expect(already.ok).toBe(false);
    expect(f0).not.toHaveBeenCalled();
  });

  it('vínculo sem CRM/UF do médico não inventa chamada: orienta abrir Meus médicos', async () => {
    const f = ok();
    const res = await grantExamAccess(row('link-only', { crm: null, crmUf: null }), { examId: EXAM, patientId: PATIENT }, f);
    expect(res).toEqual({ ok: false, kind: 'error', message: 'Faltam dados do médico para liberar. Abra Meus médicos.' });
    expect(f).not.toHaveBeenCalled();
  });
});

describe('loadDoctorRows — GET /my-doctors com fetch mockado', () => {
  const ok = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;

  it('devolve as linhas prontas e manda o token', async () => {
    const f = ok({ items: [item(), item({ id: 'l2', doctor: { id: 'doc-2', name: 'Bia Lima' }, share: share({ id: 'share-2' }) })] });
    const res = await loadDoctorRows({ examId: EXAM, patientId: PATIENT }, f);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.rows.map((r) => [r.doctorId, r.state])).toEqual([['doc-1', 'link-only'], ['doc-2', 'has-access']]);
    const [url, init] = (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(url).toMatch(/\/my-doctors$/);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tk');
  });

  it('sem médicos → lista vazia (não é erro)', async () => {
    const res = await loadDoctorRows({ examId: EXAM, patientId: PATIENT }, ok({ items: [] }));
    expect(res).toEqual({ ok: true, rows: [] });
    expect(await loadDoctorRows({ examId: EXAM, patientId: PATIENT }, ok({}))).toEqual({ ok: true, rows: [] });
  });

  it('erro de rede → kind network; 500 → kind error; nunca lança', async () => {
    const offline = vi.fn(async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
    expect(await loadDoctorRows({ examId: EXAM, patientId: PATIENT }, offline)).toEqual({ ok: false, kind: 'network' });
    const f = vi.fn(async () => new Response('{}', { status: 500 })) as unknown as typeof fetch;
    expect(await loadDoctorRows({ examId: EXAM, patientId: PATIENT }, f)).toEqual({ ok: false, kind: 'error' });
  });
});

describe('splitCrm', () => {
  it('separa "116739-SP"; sem sufixo usa o crmUf do cadastro', () => {
    expect(splitCrm('116739-SP', 'RJ')).toEqual({ crm: '116739', uf: 'SP' });
    expect(splitCrm('116739', 'sp')).toEqual({ crm: '116739', uf: 'SP' });
    expect(splitCrm('116.739', null)).toEqual({ crm: '116739', uf: '' });
    expect(splitCrm(null, undefined)).toEqual({ crm: '', uf: '' });
  });
});
