// @vitest-environment node
// Convite de lembrete para repetir o exame (evolução 03/12/26 — frente EXAM). Padrão da casa: HTML
// da view pura (renderToString) + os fatos que decidem o convite a partir das respostas da agenda
// e do plano de reteste do servidor. O que importa: pergunta + explicação + de quando é; três
// ações (≥ 44px); o botão principal diz o prazo de verdade; erro aparece sem sumir com o cartão.
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { factsFromResponses, RetestInviteView } from './RetestInviteCard';

// SecondaryButton puxa theme.ts (createTheme quebra em teste node) — vira um <button> simples.
vi.mock('../SecondaryButton', () => ({
  SecondaryButton: (props: { children?: ReactNode } & Record<string, unknown>) => {
    const { children, ...rest } = props;
    return <button {...(rest as unknown as ComponentPropsWithoutRef<'button'>)}>{children}</button>;
  },
}));

const theme = createTheme();
const render = (p: Partial<Parameters<typeof RetestInviteView>[0]> = {}) =>
  renderToString(
    <ThemeProvider theme={theme}>
      <RetestInviteView examDateLabel="07 mar 2026" dueDateLabel="07 jun 2026" days={90} onConfirm={() => undefined} onPickDate={() => undefined} onDismiss={() => undefined} {...p} />
    </ThemeProvider>,
  );
const conta = (html: string, trecho: string) => html.split(trecho).length - 1;

describe('RetestInviteView — o cartão', () => {
  it('pergunta, explica e devolve o prazo ao médico; diz de quando é o exame e para quando é o lembrete', () => {
    const html = render();
    expect(html).toContain('Quer que eu lembre de repetir este exame?');
    expect(html).toContain('Muitos médicos pedem para repetir em 3 meses quando algum valor sai da faixa — o prazo certo é o que o seu médico indicar.');
    // renderToString separa nós de texto vizinhos com "<!-- -->" — asserção por fragmento.
    expect(html).toContain('Exame de <!-- -->07 mar 2026<!-- --> · lembrete para <!-- -->07 jun 2026');
  });

  it('três ações: "Sim, me lembre em 3 meses", "Escolher data" e "Agora não"', () => {
    const html = render();
    expect(html).toContain('Sim, me lembre em 3 meses');
    expect(html).toContain('Escolher data');
    expect(html).toContain('Agora não');
    expect(html).toContain('data-testid="retest-invite-confirm"');
    expect(html).toContain('data-testid="retest-invite-pick-date"');
    expect(html).toContain('data-testid="retest-invite-dismiss"');
    // as duas ações de texto (MUI) têm 44px de altura mínima
    expect(conta(html, 'min-height:44px')).toBeGreaterThanOrEqual(2);
  });

  it('perto do prazo, o botão principal diz os dias em vez de "3 meses"', () => {
    expect(render({ days: 12 })).toContain('Sim, me lembre em 12 dias');
    expect(render({ days: 12 })).not.toContain('Sim, me lembre em 3 meses');
  });

  it('erro aparece no cartão (sem sumir com as ações) e ocupa o lugar de um aviso', () => {
    const html = render({ error: 'Sem conexão — o lembrete não foi criado. Verifique sua internet e tente de novo.' });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Sem conexão — o lembrete não foi criado.');
    expect(html).toContain('Sim, me lembre em 3 meses');
  });

  it('enquanto salva: botão principal diz "Salvando…" e as ações ficam desabilitadas', () => {
    const html = render({ busy: true });
    expect(html).toContain('Salvando…');
    expect(conta(html, 'disabled')).toBeGreaterThanOrEqual(3);
  });
});

describe('factsFromResponses — agenda + plano de reteste do servidor', () => {
  const exam = { id: 'e1', title: 'Hemograma completo', patientId: 'p1', performedAt: '2026-03-07T10:00:00.000Z' };
  const now = new Date('2026-03-10T12:00:00.000Z');

  it('sem lembrete na agenda e sem plano → 3 meses da data do exame', () => {
    const f = factsFromResponses(exam, [], { plan: null }, now);
    expect(f.hasRetestReminder).toBe(false);
    expect(f.dueAt).toBe('2026-06-07T10:00:00.000Z');
    expect(f.days).toBe(89); // 10/03 12:00 → 07/06 10:00, arredondado para cima
  });

  it('reconhece o lembrete de repetição já criado (tipo exame, título "Refazer …")', () => {
    const reminders = [{ type: 'consulta', title: 'Consulta com Dr. X' }, { type: 'exame', title: 'Refazer Hemograma completo', done: false }];
    expect(factsFromResponses(exam, reminders, null, now).hasRetestReminder).toBe(true);
    expect(factsFromResponses(exam, [{ type: 'exame', title: 'Refazer Glicemia' }], null, now).hasRetestReminder).toBe(false);
    expect(factsFromResponses(exam, 'não é lista', null, now).hasRetestReminder).toBe(false);
  });

  it('plano do servidor DESTE exame manda no prazo; plano de outro exame é ignorado', () => {
    expect(factsFromResponses(exam, [], { plan: { examId: 'e1', dueAt: '2026-07-01T00:00:00.000Z', months: 4 } }, now).dueAt).toBe('2026-07-01T00:00:00.000Z');
    expect(factsFromResponses(exam, [], { plan: { examId: 'e-outro', dueAt: '2026-07-01T00:00:00.000Z' } }, now).dueAt).toBe('2026-06-07T10:00:00.000Z');
  });

  it('exame sem data → sem prazo (o cartão não aparece)', () => {
    const f = factsFromResponses({ id: 'e2', patientId: 'p1', title: 'X' }, [], null, now);
    expect(f.dueAt).toBeNull();
    expect(f.days).toBeNull();
  });
});
