// @vitest-environment node
/**
 * História da saúde — a carcaça do lado do app (StoryLens.tsx): tipo do contrato, rótulo de cada tipo
 * de cartão, conversão da série para o gráfico (sono em horas) e os fatos com o "de quando".
 * O TEXTO dos cartões vem pronto do servidor e é testado lá (packages/server/src/analysis/story.test.ts).
 */
import { describe, expect, it } from 'vitest';
import polyglotI18nProvider from 'ra-i18n-polyglot';
import { enMessages, ptMessages } from '../../i18n';
import type { Translate } from '../../utils/panoramaPresenter';
import { LENS_KIND_KEY, STORY_LENSES, chartOf, factRows, lensTitleKey, type StoryCard, type StoryCardKind } from './StoryLens';

const t: Translate = polyglotI18nProvider(() => ptMessages, 'pt').translate;
const te: Translate = polyglotI18nProvider(() => enMessages, 'en').translate;

const KINDS: StoryCardKind[] = [
  'summary', 'sleep', 'steps', 'weight', 'pen', 'blood_pressure', 'exams', 'diary', 'meds', 'changes', 'retro', 'improved', 'followup', 'share', 'empty',
];

describe('StoryLens — rótulos', () => {
  it('as 3 lentes e o título de cada uma existem em pt e en', () => {
    expect(STORY_LENSES).toEqual(['week', 'month', 'year']);
    expect(lensTitleKey('week')).toBe('panorama.lens.title_week');
    expect(t(lensTitleKey('week'))).toBe('Sua semana');
    expect(t(lensTitleKey('month'))).toBe('Seu mês');
    expect(t(lensTitleKey('year'))).toBe('Seu ano');
    expect(te(lensTitleKey('year'))).toBe('Your year');
    expect(t('panorama.lens.week')).toBe('Semana');
    expect(t('panorama.lens.month')).toBe('Mês');
    expect(t('panorama.lens.year')).toBe('Ano');
    expect(t('panorama.lens.back')).toBe('Voltar às áreas');
    expect(te('panorama.lens.back')).toBe('Back to areas');
  });

  it('todo tipo de cartão do contrato tem rótulo traduzido (nunca chave crua na tela)', () => {
    for (const k of KINDS) {
      expect(LENS_KIND_KEY[k], k).toBe(`panorama.lens.kind.${k}`);
      expect(t(LENS_KIND_KEY[k]), k).not.toBe(LENS_KIND_KEY[k]);
      expect(te(LENS_KIND_KEY[k]), k).not.toBe(LENS_KIND_KEY[k]);
    }
    expect(t(LENS_KIND_KEY.followup)).toBe('Acompanhamento');
    expect(t(LENS_KIND_KEY.share)).toBe('Para o médico');
    expect(t(LENS_KIND_KEY.empty)).toBe('Sem dados ainda');
  });
});

describe('StoryLens — série para o gráfico', () => {
  it('sem série ou com 1 ponto só não há gráfico (uma "linha" de 1 ponto não diz nada)', () => {
    expect(chartOf({ series: undefined, unit: 'kg' })).toBeNull();
    expect(chartOf({ series: [{ at: '2026-12-01T12:00:00.000Z', v: 81 }], unit: 'kg' })).toBeNull();
  });

  it('sono vem em minutos e vira horas; os rótulos do eixo são o primeiro e o último dia', () => {
    const out = chartOf({ series: [{ at: '2026-12-01T12:00:00.000Z', v: 420 }, { at: '2026-12-02T12:00:00.000Z', v: 430 }], unit: 'min' });
    expect(out).toEqual({ points: [7, 7.166666666666667], unit: 'h', x: ['1 dez', '2 dez'] });
    const en = chartOf({ series: [{ at: '2026-12-01T12:00:00.000Z', v: 420 }, { at: '2026-12-02T12:00:00.000Z', v: 430 }], unit: 'min' }, 'en');
    expect(en?.x).toEqual(['Dec 1', 'Dec 2']);
  });

  it('outras unidades passam como vieram (kg, mmHg, passos)', () => {
    expect(chartOf({ series: [{ at: '2026-12-01T12:00:00.000Z', v: 82 }, { at: '2026-12-04T12:00:00.000Z', v: 81.1 }], unit: 'kg' })).toEqual({ points: [82, 81.1], unit: 'kg', x: ['1 dez', '4 dez'] });
    expect(chartOf({ series: [{ at: '2026-12-01T12:00:00.000Z', v: 6400 }, { at: '2026-12-02T12:00:00.000Z', v: 7600 }], unit: 'passos' })?.unit).toBe('passos');
    expect(chartOf({ series: [{ at: '2026-12-01T12:00:00.000Z', v: 1 }, { at: '2026-12-02T12:00:00.000Z', v: 2 }], unit: undefined })?.unit).toBe('');
  });
});

describe('StoryLens — fatos com a data', () => {
  const card: Pick<StoryCard, 'facts'> = {
    facts: [
      { label: 'Último registro', value: '81,1 kg', date: '2026-12-03T12:00:00.000Z' },
      { label: 'Registros no período', value: '3' },
    ],
  };

  it('todo fato datado ganha o "em <dia>"; contagem sem data não ganha texto de data', () => {
    expect(factRows(card, t)).toEqual([
      { label: 'Último registro', value: '81,1 kg', iso: '2026-12-03T12:00:00.000Z', when: 'em 3 dez' },
      { label: 'Registros no período', value: '3', iso: null, when: '' },
    ]);
    expect(factRows(card, te, 'en')[0].when).toBe('on Dec 3');
  });

  it('cartão sem fatos devolve lista vazia', () => {
    expect(factRows({}, t)).toEqual([]);
    expect(factRows({ facts: [] }, t)).toEqual([]);
  });
});
