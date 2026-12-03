// @vitest-environment node
/**
 * TouchTarget (03/12, TOUCH): o botão de verdade carrega a área de 44px (min-h-11/min-w-11) e a
 * margem negativa que devolve o espaço à linha; o filho continua sendo só o visual.
 */
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { TouchTarget } from './touch-target';

const html = (el: React.ReactElement) => renderToString(el);

describe('TouchTarget', () => {
  it('é um <button type="button"> com alvo de 44px e margem negativa', () => {
    const out = html(<TouchTarget onClick={() => {}} aria-label="Voltar"><span className="size-8" /></TouchTarget>);
    expect(out).toMatch(/^<button type="button"/);
    expect(out).toContain('min-h-11');
    expect(out).toContain('min-w-11');
    expect(out).toContain('-my-1.5');
    expect(out).toContain('aria-label="Voltar"');
    expect(out).toContain('<span class="size-8');
  });

  it('classes extras (className) entram depois das bases e props ARIA passam', () => {
    const out = html(<TouchTarget className="-mx-1.5 rounded-full" aria-pressed={false}><span /></TouchTarget>);
    expect(out).toContain('-mx-1.5');
    expect(out).toContain('rounded-full');
    expect(out).toContain('aria-pressed="false"');
  });

  it('aceita outro type quando pedido', () => {
    expect(html(<TouchTarget type="submit"><span /></TouchTarget>)).toContain('type="submit"');
  });
});
