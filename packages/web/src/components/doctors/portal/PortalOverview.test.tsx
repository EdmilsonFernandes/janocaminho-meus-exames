// @vitest-environment node
/**
 * Home do médico (04/12/26): cockpit com "Para hoje", três números, fila de atenção com abas e
 * máximo de 3 linhas. Renderização estática (padrão da casa, sem jsdom) sobre dados simulados.
 */
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { PortalOverview } from './PortalOverview';

const theme = createTheme();
const noop = () => undefined;
const DAY = 86_400_000;
const ago = (d: number) => new Date(Date.now() - d * DAY).toISOString();
const future = (min: number) => new Date(Date.now() + min * 60_000).toISOString();

const pat = (id: string, over: Record<string, unknown> = {}) => ({
  shareId: `s-${id}`, scopes: ['exams', 'summary'], convenio: 'Unimed', createdAt: ago(100), openQuestionLimit: 5, openQuestions: 0,
  patient: { id, fullName: id.toUpperCase(), gender: 'male', dateOfBirth: '1972-04-11', clinicalProfile: '' },
  code: `#${id.toUpperCase()}`, relationship: 'Titular', age: 54, sex: 'male', examsCount: 3, lastExamAt: ago(40), hasAlerts: false, maxPriority: null, ...over,
});

const render = (patients: any[], over: Partial<React.ComponentProps<typeof PortalOverview>> = {}) =>
  renderToString(
    <ThemeProvider theme={theme}>
      <PortalOverview
        patients={patients} invites={[]} doctorName="Dra. Helena" planInfo={{ isPremium: true }}
        onOpenPatient={noop} onSetView={noop} onLoadAllQ={noop} onNewInvite={noop} onOpenPatients={noop} {...over}
      />
    </ThemeProvider>,
  ).replace(/<!-- -->/g, '');

describe('PortalOverview — cockpit da Home', () => {
  it('NUNCA comemora "nada pendente" quando os pendentes estão no "Para hoje" (o bug do 🎉)', () => {
    const html = render([
      pat('ana', { hasAlerts: true, maxPriority: 'importante', lastExamAt: ago(2) }),
      pat('bia', { openQuestions: 1 }),
    ]);
    expect(html).toContain('Para hoje');
    expect(html).toContain('Além do');
    expect(html).not.toContain('Nada precisando de atenção agora');
  });

  it('carteira em dia: mostra "Nada precisando de atenção" e não inventa "Para hoje"', () => {
    const html = render([pat('ana'), pat('bia')]);
    expect(html).toContain('Nada precisando de atenção agora');
    expect(html).not.toContain('Para hoje');
  });

  it('fila: no máximo 3 linhas, com o resto contado, abas Todos · Alertas · Dúvidas e "Ver todos"', () => {
    const patients = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => pat(id, { hasAlerts: true, maxPriority: 'moderada' }));
    const html = render(patients);
    expect((html.match(/>Abrir ficha</g) ?? []).length).toBe(3);
    expect(html).toContain('Mostrando 3 de 7');
    expect(html).toContain('Mais 4 na aba Pacientes');
    expect(html).toContain('Ver todos os 7 pacientes');
    expect(html).toContain('>Todos<');
    expect(html).toContain('>Alertas<');
    expect(html).toContain('>Dúvidas<');
  });

  it('três números no lugar da saudação e da data; "Convites" saiu do painel (mora no QR do cabeçalho)', () => {
    const html = render([pat('ana', { hasAlerts: true }), pat('bia', { openQuestions: 3 }), pat('caio')]);
    expect(html).toContain('Pacientes: 3');
    expect(html).toContain('Alertas: 1');
    expect(html).toContain('Dúvidas: 3');
    expect(html).not.toMatch(/Bom dia|Boa tarde|Boa noite/);
    expect(html).not.toContain('>Convites<');
    expect(html).not.toContain('Convidar paciente pelo WhatsApp');
  });

  it('linha com dúvida traz "Abrir ficha" e "Responder (n)"; consulta de hoje traz "Entrar na consulta"', () => {
    // "Para hoje" leva no máximo 3: com 4 consultas hoje, a quarta fica na fila (com "Entrar na consulta").
    const teles = ['t1', 't2', 't3', 't4'].map((id, i) => ({ id: `tele-${id}`, patientId: id, dueDate: future(25 + i), consentAt: ago(1) }));
    const html = render(
      [...['t1', 't2', 't3', 't4'].map((id) => pat(id)), pat('q1', { openQuestions: 2 }), pat('q2', { openQuestions: 1 })],
      { teleconsultas: teles },
    );
    expect(html).toContain('Responder (2)');
    expect(html).toContain('Entrar na consulta');
    expect(html).toContain('Consulta hoje');
  });
});
