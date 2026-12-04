// @vitest-environment node
/**
 * Aba Pacientes (04/12/26): lista densa com total, ordenação, busca e pílulas de triagem.
 * Renderização estática (padrão da casa, sem jsdom).
 */
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { MemoryRouter } from 'react-router-dom';
import { PatientList } from './PatientList';

// A foto do paciente pede o token da sessão (localStorage): fora do navegador, um stub.
vi.mock('../../../config', () => ({ photoUrlFor: (id: string) => `/foto/${id}?t=x`, API_URL: '' }));

const theme = createTheme();
const noop = () => undefined;
const DAY = 86_400_000;
const ago = (d: number) => new Date(Date.now() - d * DAY).toISOString();

const pat = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  shareId: `s-${id}`, scopes: ['exams'], convenio: 'Amil', createdAt: ago(50), openQuestions: 0,
  patient: { id, fullName: name, gender: 'female', dateOfBirth: '1980-02-01', clinicalProfile: '' },
  code: `#${id.toUpperCase()}`, relationship: 'Titular', age: 45, sex: 'female', examsCount: 2, lastExamAt: ago(12), hasAlerts: false, maxPriority: null, ...over,
});
const LIST = [
  pat('ana', 'Ana Beatriz Souza', { hasAlerts: true, maxPriority: 'importante', openQuestions: 1, convenio: 'Unimed Nacional' }),
  pat('bia', 'Bianca Torres', { patient: { id: 'bia', fullName: 'Bianca Torres', clinicalProfile: 'Usa Ozempic; pós-bariátrica' } }),
  pat('caio', 'Caio Menezes', { examsCount: 0, lastExamAt: null }),
  pat('davi', 'Davi Rocha'),
];
const render = (patients: any[], filter: any = 'all', query?: string) =>
  renderToString(
    <MemoryRouter><ThemeProvider theme={theme}>
      {/* o texto da busca é estado interno: o teste de busca roda pelo util (doctorPatients.test.ts) */}
      {query ? null : <PatientList patients={patients} onOpenPatient={noop} onNewInvite={noop} filter={filter} onFilterChange={noop} />}
    </ThemeProvider></MemoryRouter>,
  ).replace(/<!-- -->/g, '');

describe('PatientList — aba Pacientes', () => {
  it('título com o total, ação de convite e as pílulas de triagem que têm paciente', () => {
    const html = render(LIST);
    expect(html).toContain('Pacientes');
    expect(html).toContain('(4)');
    expect(html).toContain('aria-label="Convidar paciente"');
    for (const pill of ['Todos', 'Críticos', 'Alertas', 'Dúvidas', 'GLP-1', 'Pós-Bariátrica', 'Renovar']) expect(html, pill).toContain(`>${pill}<`);
    expect(html).not.toContain('>Hormonal<'); // ninguém no perfil → a pílula não aparece
  });

  it('critico com dúvida → renovar → quem está em dia (ordem de prioridade clínica)', () => {
    const html = render(LIST);
    const order = ['Ana Beatriz Souza', 'Caio Menezes', 'Bianca Torres', 'Davi Rocha'].map((n) => html.indexOf(n));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('cada linha diz o que a pessoa tem (convênio, pendência, tempo do último exame) para o leitor de tela', () => {
    const html = render(LIST);
    expect(html).toContain('Ana Beatriz Souza, 45a · F · Unimed Nacional');
    expect(html).toContain('Fora da faixa · alta · 1 dúvida');
    expect(html).toContain('GLP-1 · Pós-Bariátrica');
    expect(html).toContain('Sem exames compartilhados');
    expect(html).toContain('Abrir ficha');
  });

  it('filtro da Home (ex.: "Em dia") aparece como aviso com botão de limpar', () => {
    const html = render(LIST, 'ok');
    expect(html).toContain('Filtro: Em dia (2)');
    expect(html).toContain('aria-label="Tirar o filtro Em dia"');
    expect(html).not.toContain('Ana Beatriz Souza');
    expect(html).not.toContain('Caio Menezes');
    expect(html).toContain('Bianca Torres');
    expect(html).toContain('Davi Rocha');
  });

  it('sem paciente no filtro: estado que ensina a sair dele', () => {
    const html = render([pat('ana', 'Ana Souza')], 'stale');
    expect(html).toContain('Nenhum paciente encontrado');
    expect(html).toContain('Ver todos os pacientes');
  });
});
