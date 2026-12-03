// @vitest-environment node
/**
 * "Bom te ver de volta" (plano de evolução, 03/12/26): as regras puras — quando o cartão aparece
 * (visita anterior há ≥ 14 dias, nunca dispensado, data torta não conta) e os textos de tempo.
 */
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { WelcomeBackCard, awayLabel, lastExamLine, welcomeBackDecision, WELCOME_BACK_MIN_DAYS } from './WelcomeBackCard';

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 3, 9, 0, 0).getTime();
const iso = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();
const theme = createTheme();
const render = (el: React.ReactElement) => renderToString(<ThemeProvider theme={theme}>{el}</ThemeProvider>).replace(/<!-- -->/g, '');

describe('welcomeBackDecision', () => {
  it('14 dias ou mais longe → cartão; 13 dias, não', () => {
    expect(welcomeBackDecision(iso(14), NOW)).toEqual({ show: true, awayDays: 14 });
    expect(welcomeBackDecision(iso(WELCOME_BACK_MIN_DAYS), NOW).show).toBe(true);
    expect(welcomeBackDecision(iso(13), NOW)).toEqual({ show: false, awayDays: 13 });
    expect(welcomeBackDecision(iso(90), NOW)).toEqual({ show: true, awayDays: 90 });
  });

  it('1ª visita, data inválida ou no futuro, ou já dispensado → sem cartão', () => {
    expect(welcomeBackDecision(null, NOW)).toEqual({ show: false, awayDays: null });
    expect(welcomeBackDecision('ontem', NOW)).toEqual({ show: false, awayDays: null });
    expect(welcomeBackDecision(new Date(NOW + 5 * DAY).toISOString(), NOW)).toEqual({ show: false, awayDays: null });
    expect(welcomeBackDecision(iso(60), NOW, true)).toEqual({ show: false, awayDays: null });
  });
});

describe('awayLabel / lastExamLine', () => {
  it('tempo longe do app em dias, semanas e meses (singular certo)', () => {
    expect(awayLabel(14)).toBe('14 dias');
    expect(awayLabel(31)).toBe('4 semanas');
    expect(awayLabel(60)).toBe('2 meses');
  });

  it('último exame sempre com a idade; sem exame, diz que não há', () => {
    expect(lastExamLine(new Date(NOW).toISOString(), NOW)).toBe('Seu último exame foi hoje.');
    expect(lastExamLine(iso(150), NOW)).toMatch(/^Seu último exame foi há \d+ meses\.$/);
    expect(lastExamLine(null, NOW)).toBe('Você ainda não tem exame guardado aqui.');
  });
});

describe('WelcomeBackCard — texto', () => {
  it('sauda pelo nome, diz o tempo longe e quantos exames estão guardados; dois botões e o ×', () => {
    const html = render(<WelcomeBackCard firstName="Roberto" exams={6} lastExamAt={iso(150)} awayDays={60} onDismiss={() => {}} onNavigate={() => {}} />);
    expect(html).toContain('Bom te ver de volta, Roberto');
    expect(html).toMatch(/Faz 2 meses que você não abre o app\. 6 exames continuam guardados\. Seu último exame foi há \d+ meses\./);
    expect(html).toContain('Enviar exame novo');
    expect(html).toContain('Ver meu resumo');
    expect(html).toContain('Dispensar boas-vindas');
    expect(html).not.toMatch(/sumiu|culpa|perdeu/i);
  });

  it('com 1 exame ainda não lido e sem nome: singular, diz que o envio não foi lido e não inventa data', () => {
    const html = render(<WelcomeBackCard exams={1} lastExamAt={null} awayDays={20} onDismiss={() => {}} onNavigate={() => {}} />);
    expect(html).toContain('Bom te ver de volta</h2>');
    expect(html).toContain('1 exame continua guardado. Seu último envio ainda não foi lido.');
  });

  it('sem exame nenhum não fala em contagem', () => {
    const html = render(<WelcomeBackCard exams={0} lastExamAt={null} awayDays={20} onDismiss={() => {}} onNavigate={() => {}} />);
    expect(html).toContain('Faz 20 dias que você não abre o app. Você ainda não tem exame guardado aqui.');
  });
});
