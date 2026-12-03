import { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Skeleton } from '@mui/material';
import { useTranslate } from 'react-admin';
import { cn } from '@/lib/utils';
import { API_URL, apiHeaders } from '../../config';
import { RADIUS } from '../../theme';
import { SecondaryButton } from '../SecondaryButton';
import { useReuiThemeSync } from '../reui/useReuiThemeSync';
import { shortDate, type Locale, type Translate } from '../../utils/panoramaPresenter';
import { focusRing, StoryBody, StoryCardSurface, StoryTitle } from './StoryLens.primitives';

/**
 * História da saúde em 3 lentes (Semana · Mês · Ano) — a carcaça do lado do app.
 *
 * O TEXTO dos cartões vem pronto do servidor (GET /patients/:id/story?lens=…, pt-BR, determinístico,
 * sem IA); aqui ficam o tipo do contrato, o `useStoryLens` (busca uma lente por vez, guarda em cache
 * enquanto a folha está aberta), o seletor de 44px e os cartões de estado (carregando / erro).
 * O modo "agora" (a história de cada área) continua sendo o StorySheet.
 */
export type StoryLens = 'week' | 'month' | 'year';
export type StoryTone = 'ok' | 'info' | 'warn' | 'neutral';
export type StoryCardKind =
  | 'summary' | 'sleep' | 'steps' | 'weight' | 'pen' | 'blood_pressure' | 'exams' | 'diary'
  | 'meds' | 'changes' | 'retro' | 'improved' | 'followup' | 'share' | 'empty';
export interface StoryFact { label: string; value: string; date?: string }
export interface StoryAction { label: string; route?: string; copyText?: string }
export interface StoryPoint { at: string; v: number }
export interface StoryCard {
  id: string;
  kind: StoryCardKind;
  title: string;
  text: string;
  tone: StoryTone;
  facts?: StoryFact[];
  series?: StoryPoint[];
  unit?: string;
  action?: StoryAction;
}
export interface StoryPeriod { from: string; to: string; label: string }
export interface StoryLensResult {
  lens: StoryLens;
  available: boolean;
  reason: string | null;
  period: StoryPeriod;
  cards: StoryCard[];
}
export type LensEntry =
  | { status: 'loading'; data: null }
  | { status: 'ready'; data: StoryLensResult }
  | { status: 'error'; data: null };

export const STORY_LENSES: readonly StoryLens[] = ['week', 'month', 'year'];
/** Rótulo de cada tipo de cartão (chave i18n). */
export const LENS_KIND_KEY: Record<StoryCardKind, string> = {
  summary: 'panorama.lens.kind.summary',
  sleep: 'panorama.lens.kind.sleep',
  steps: 'panorama.lens.kind.steps',
  weight: 'panorama.lens.kind.weight',
  pen: 'panorama.lens.kind.pen',
  blood_pressure: 'panorama.lens.kind.blood_pressure',
  exams: 'panorama.lens.kind.exams',
  diary: 'panorama.lens.kind.diary',
  meds: 'panorama.lens.kind.meds',
  changes: 'panorama.lens.kind.changes',
  retro: 'panorama.lens.kind.retro',
  improved: 'panorama.lens.kind.improved',
  followup: 'panorama.lens.kind.followup',
  share: 'panorama.lens.kind.share',
  empty: 'panorama.lens.kind.empty',
};
export const lensTitleKey = (lens: StoryLens): string => `panorama.lens.title_${lens}`;

export interface LensChart { points: number[]; unit: string; x: [string, string] }
/**
 * Série do cartão para o gráfico (StoryLine): precisa de ≥ 2 pontos; sono vem em minutos e vira
 * horas ("7 h 10" lê-se melhor do que "430 min"). PURA — testada em StoryLens.test.tsx.
 */
export function chartOf(card: Pick<StoryCard, 'series' | 'unit'>, locale: Locale = 'pt'): LensChart | null {
  const pts = card.series ?? [];
  if (pts.length < 2) return null;
  const unit = card.unit ?? '';
  const toH = unit === 'min';
  return {
    points: pts.map((p) => (toH ? p.v / 60 : p.v)),
    unit: toH ? 'h' : unit,
    x: [shortDate(pts[0].at, locale), shortDate(pts[pts.length - 1].at, locale)],
  };
}

export interface LensFactRow { label: string; value: string; iso: string | null; when: string }
/** Fatos prontos para a lista: label, valor e o "de quando" ("em 27 nov") — todo dado datado diz a data. PURA. */
export function factRows(card: Pick<StoryCard, 'facts'>, t: Translate, locale: Locale = 'pt'): LensFactRow[] {
  return (card.facts ?? []).map((f) => {
    const iso = f.date ?? null;
    const date = iso ? shortDate(iso, locale) : '';
    return { label: f.label, value: f.value, iso, when: iso && date ? t('panorama.lens.fact_date', { date }) : '' };
  });
}

/**
 * Busca a lente pedida, uma por vez. `lens === null` = modo "agora" (não busca nada). O resultado
 * fica em cache enquanto a folha estiver aberta (trocar de lente e voltar não refaz o GET);
 * `retry` refaz. Resposta de paciente/lente antigo que chegue tarde é ignorada.
 */
export function useStoryLens(patientId: string | null | undefined) {
  const [lens, setLens] = useState<StoryLens | null>(null);
  const [entry, setEntry] = useState<LensEntry>({ status: 'loading', data: null });
  const [attempt, setAttempt] = useState(0);
  const cache = useRef<Partial<Record<StoryLens, StoryLensResult>>>({});

  useEffect(() => {
    if (!patientId || !lens) return;
    const cached = cache.current[lens];
    if (cached) { setEntry({ status: 'ready', data: cached }); return; }
    let dead = false;
    setEntry({ status: 'loading', data: null });
    fetch(`${API_URL}/patients/${patientId}/story?lens=${lens}`, { headers: apiHeaders() })
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((d: StoryLensResult) => {
        if (dead) return;
        if (!d || typeof d !== 'object' || !Array.isArray(d.cards)) throw new Error('story vazio');
        cache.current[lens] = d;
        setEntry({ status: 'ready', data: d });
      })
      .catch(() => { if (!dead) setEntry({ status: 'error', data: null }); });
    return () => { dead = true; };
  }, [patientId, lens, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { lens, setLens, entry, retry };
}

/** O que o StoryFrame precisa das lentes: o controle do hook + se o seletor aparece (há paciente). */
export type LensControl = ReturnType<typeof useStoryLens> & { enabled: boolean };

/**
 * O seletor curto "Semana · Mês · Ano" (ReUI, 3 segmentos de 44px). Tocar a lente ativa não faz
 * nada — voltar ao modo "agora" é o botão "Voltar às áreas" do cabeçalho da folha.
 */
export const StoryLensSelector = ({ lens, onChange, disabled = false }: { lens: StoryLens | null; onChange: (lens: StoryLens) => void; disabled?: boolean }) => {
  const translate = useTranslate();
  const themeClass = useReuiThemeSync();
  return (
    <div className={`reui-scope ${themeClass}`} role="group" aria-label={translate('panorama.lens.choose')} data-testid="story-lens-selector">
      <div className="flex w-full gap-1 rounded-full border border-border bg-muted/60 p-1">
        {STORY_LENSES.map((l) => {
          const active = l === lens;
          return (
            <button
              key={l}
              type="button"
              aria-pressed={active}
              disabled={disabled}
              onClick={() => onChange(l)}
              data-testid={`story-lens-${l}`}
              className={cn(
                'min-h-11 flex-1 rounded-full px-2 text-sm font-bold whitespace-nowrap transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
                active ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-background/70',
              )}
            >
              {translate(`panorama.lens.${l}`)}
            </button>
          );
        })}
      </div>
    </div>
  );
};

/** Cartão de estado da lente: carregando (esqueleto) ou erro com "Tentar de novo" (44px). */
export const StoryLensStatus = ({ status, onRetry }: { status: 'loading' | 'error'; onRetry: () => void }) => {
  const translate = useTranslate();
  return (
    <StoryCardSurface label={translate(status === 'loading' ? 'panorama.lens.loading' : 'panorama.lens.error')}>
      <Box sx={{ my: 'auto', display: 'flex', flexDirection: 'column', gap: 1.25 }} aria-busy={status === 'loading'}>
        {status === 'loading' ? (
          <>
            <StoryTitle>{translate('panorama.lens.loading')}</StoryTitle>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mt: 0.5 }}>
              <Skeleton variant="rounded" height={20} width="60%" sx={{ borderRadius: 1 }} />
              <Skeleton variant="rounded" height={16} sx={{ borderRadius: 1 }} />
              <Skeleton variant="rounded" height={16} width="82%" sx={{ borderRadius: 1 }} />
              <Skeleton variant="rounded" height={72} sx={{ borderRadius: 2, mt: 0.5 }} />
            </Box>
          </>
        ) : (
          <Box role="alert" sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
            <StoryTitle>{translate('panorama.lens.error')}</StoryTitle>
            <StoryBody muted>{translate('ra.message.error')}</StoryBody>
            <SecondaryButton onClick={onRetry} sx={{ minHeight: 44, borderRadius: RADIUS.pill, px: 1.75, fontSize: 14, mt: 0.5, '&:focus-visible': focusRing }}>
              {translate('panorama.lens.retry')}
            </SecondaryButton>
          </Box>
        )}
      </Box>
    </StoryCardSurface>
  );
};
