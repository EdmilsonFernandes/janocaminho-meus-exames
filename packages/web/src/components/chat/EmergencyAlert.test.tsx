// @vitest-environment node
// Cartão de socorro do chat (rede de emergência, 02/12/26) — renderizado no servidor (padrão dos
// testes de componente da casa). O que importa: cada tipo traz o telefone CERTO como link de ligação,
// os dois juntos mostram os dois cartões, e nenhum tipo conhecido renderiza cartão.
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { EmergencyAlert } from './EmergencyAlert';

// A tradução é trocada por uma leitura direta do dicionário português (mesmas chaves que o app
// usa): o provedor de idioma do react-admin renderiza vazio fora do <Admin>, e aqui o que importa
// é o cartão. Chave sem tradução apareceria como o próprio nome da chave — os testes pegariam.
// (Os imports ficam DENTRO da factory: o vi.mock sube para o topo do arquivo.)
vi.mock('react-admin', async (importOriginal) => {
  const [actual, { ptMessages }] = await Promise.all([
    importOriginal<typeof import('react-admin')>(),
    import('../../i18n'),
  ]);
  // O dicionário também traz o objeto `ra` (textos do react-admin): só interessa aqui o que é string.
  const PT: Record<string, unknown> = ptMessages;
  return { ...actual, useTranslate: () => (key: string) => (typeof PT[key] === 'string' ? (PT[key] as string) : key) };
});

const render = (kinds: ('emergency' | 'crisis')[]) =>
  renderToString(
    <ThemeProvider theme={createTheme()}>
      <EmergencyAlert kinds={kinds} />
    </ThemeProvider>,
  );

const conta = (html: string, trecho: string) => html.split(trecho).length - 1;

describe('EmergencyAlert — cartão de socorro do chat', () => {
  it('emergência: cartão de alerta com a ligação para o SAMU e a busca do pronto-socorro', () => {
    const html = render(['emergency']);
    expect(conta(html, 'role="alert"')).toBe(1);
    expect(html).toContain('Atendimento de emergência');
    expect(html).toContain('Se isso está acontecendo com você agora');
    expect(html).toContain('href="tel:192"');
    expect(html).toContain('Ligar SAMU 192');
    expect(html).toContain('Pronto-socorro mais próximo');
    expect(html).toContain('https://www.google.com/maps/search/');
    expect(html).not.toContain('href="tel:188"');
  });

  it('crise: cartão com a ligação para o CVV e o chat, mais a orientação de emergência', () => {
    const html = render(['crisis']);
    expect(conta(html, 'role="alert"')).toBe(1);
    expect(html).toContain('Você não precisa passar por isso sozinho(a)');
    expect(html).toContain('href="tel:188"');
    expect(html).toContain('Ligar CVV 188 (grátis, 24h)');
    expect(html).toContain('https://www.cvv.org.br/');
    expect(html).toContain('Se sentir risco imediato');
    expect(html).not.toContain('href="tel:192"');
  });

  it('os dois tipos juntos: dois cartões, a ligação de socorro (SAMU) antes da crise', () => {
    const html = render(['emergency', 'crisis']);
    expect(conta(html, 'role="alert"')).toBe(2);
    expect(html.indexOf('href="tel:192"')).toBeLessThan(html.indexOf('href="tel:188"'));
  });

  it('sem tipo (ou tipo desconhecido): não renderiza nada', () => {
    expect(render([])).toBe('');
    expect(render(['x' as 'emergency'])).toBe('');
  });

  it('os links de ação são alvos de 48px (toque no celular) e o ícone não é lido duas vezes', () => {
    const html = render(['emergency']);
    // Duas ações no cartão de emergência (ligar e pronto-socorro), cada uma com 48px de altura mínima.
    expect(conta(html, 'min-height:48px')).toBeGreaterThanOrEqual(2);
    expect(conta(html, 'aria-hidden="true"')).toBeGreaterThanOrEqual(3);
  });
});
