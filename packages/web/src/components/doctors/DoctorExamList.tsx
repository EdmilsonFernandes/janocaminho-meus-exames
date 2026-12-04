import { Fragment, useEffect, useMemo, useState } from 'react';
import { Box, Stack, useMediaQuery, useTheme } from '@mui/material';
import { ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react';
import { cn } from 'cn';
import { API_URL } from '../../config';
import { ExamCard } from '../exams/ExamCard';
import { ListSkeleton } from '../Skeleton';
import { EmptyState } from '../EmptyState';
import { groupByYear } from '../../utils/groupByYear';
import { categorizeExam, CATS } from '../../utils/medicalData';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { Badge } from '@/components/reui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';

type Cat = { key: string; cat: string; icon: React.ElementType; color: string };

/** Filtros rápidos da linha de pílulas (os quatro de uso mais frequente). */
const PRIMARY_FILTERS: Array<{ id: string; label: string; test: (r: any) => boolean }> = [
  { id: 'all', label: 'Todos', test: () => true },
  { id: 'abnormal', label: 'Fora da faixa', test: (r) => (r.items?.length ?? 0) > 0 },
  { id: 'horm', label: 'Hormônios', test: (r) => categorizeExam(r).key === 'horm' },
  { id: 'image', label: 'Imagem', test: (r) => categorizeExam(r).key === 'image' },
];

const norm = (s: any) => (s == null ? '' : String(s)).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const catLabel = (key: string) => CATS.find((c) => c.key === key)?.cat ?? 'Outros';

/**
 * DoctorExamList — laudos do paciente compartilhados com o médico (READ-ONLY), dentro da aba
 * "Exames › Laudos". Busca /api/doctor/patients/:pid/exams (Bearer doctorToken).
 *
 * Fim das camadas de filtro (04/12/26): antes a tela empilhava título, busca, "Por data /
 * Por categoria", fileira de TODAS as categorias e uma faixa "Foco recente". Agora é uma busca,
 * UMA linha de pílulas (Todos · Fora da faixa · Hormônios · Imagem) e os laudos agrupados por ano
 * com a contagem de itens alterados. As categorias de menor uso e o "agrupar por categoria"
 * continuam existindo, atrás de "Mais filtros" (uma folha).
 */
export const DoctorExamList = ({ patientId, token, onOpen }: { patientId: string; token: string; onOpen: (examId: string) => void }) => {
  useReuiThemeSync();
  const theme = useTheme();
  const desktop = useMediaQuery(theme.breakpoints.up('md'));
  const [exams, setExams] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  // ERRO ≠ VAZIO (critique P1 26/08): catch silencioso transformava falha de rede em
  // "Nenhum exame compartilhado" — o médico concluía que o paciente não tem exames.
  const [error, setError] = useState(false);
  const [q, setQ] = useState('');
  const [view, setView] = useState<'date' | 'category'>('date');
  const [cat, setCat] = useState('all');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [showAllYears, setShowAllYears] = useState(false);
  /** Grupos recolhidos pelo médico (por chave). Mora na lista, não no grupo: o grupo é recriado a cada render. */
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  const load = () => {
    setLoading(true); setError(false);
    const h: Record<string, string> = { Authorization: `Bearer ${token}` };
    fetch(`${API_URL}/doctor/patients/${patientId}/exams`, { headers: h })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => setExams(d.items ?? []))
      .catch(() => { setError(true); setExams([]); })
      .finally(() => setLoading(false));
  };
  useEffect(load, [patientId, token]); // eslint-disable-line react-hooks/exhaustive-deps

  const query = norm(q);
  const primary = PRIMARY_FILTERS.find((f) => f.id === cat);
  const matchesCat = (r: any) => cat === 'all' || (primary ? primary.test(r) : categorizeExam(r).key === cat);
  const matchesSearch = (r: any) => !query || norm(r.title).includes(query) || norm(r.sourceLab).includes(query);
  const visible = exams.filter((r) => matchesSearch(r) && matchesCat(r));

  const catCounts: Record<string, number> = {};
  for (const r of exams) { const k = categorizeExam(r).key; catCounts[k] = (catCounts[k] ?? 0) + 1; }
  const presentCats: Cat[] = CATS.filter((c) => catCounts[c.key] && !PRIMARY_FILTERS.some((f) => f.id === c.key)).sort((a, b) => catCounts[b.key] - catCounts[a.key]);
  const alteredOf = (rows: any[]) => rows.reduce((n, r) => n + (r.items?.length ?? 0), 0);
  const isFiltering = query.length > 0 || cat !== 'all';

  const dateGroups = useMemo(() => groupByYear(visible, (r: any) => r.performedAt ?? r.createdAt), [visible]);
  const catGroups = useMemo(() => CATS.map((c) => ({ cat: c, items: visible.filter((r: any) => categorizeExam(r).key === c.key) })).filter((g) => g.items.length), [visible]);

  // Sem filtro: o ano mais recente vem aberto; os anteriores ficam atrás de "Ver exames anteriores".
  const initialDateGroups = useMemo(() => (isFiltering ? dateGroups : dateGroups.slice(0, 1)), [dateGroups, isFiltering]);
  const hiddenDateGroups = useMemo(() => (isFiltering ? [] : dateGroups.slice(1)), [dateGroups, isFiltering]);
  const hiddenExamsCount = useMemo(() => hiddenDateGroups.reduce((acc, g) => acc + g.items.length, 0), [hiddenDateGroups]);

  /** openPdf — abre o PDF original do exame (try Capacitor Browser, fallback window.open). */
  const openPdf = async (examId: string) => {
    const url = `${API_URL}/doctor/patients/${patientId}/exams/${examId}/file?token=${encodeURIComponent(token)}`;
    try {
      const { Capacitor } = await import('@capacitor/core');
      if (Capacitor.isNativePlatform()) {
        const { Browser } = await import('@capacitor/browser');
        await Browser.open({ url });
        return;
      }
    } catch { /* web fallback */ }
    window.open(url, '_blank');
  };

  const cards = (rows: any[]) => (
    <div className="flex flex-col gap-1.5 border-t border-solid border-border p-2">
      {rows.map((r: any) => <ExamCard key={r.id} exam={r} onOpen={onOpen} onOpenPdf={r.filePath ? () => openPdf(r.id) : undefined} />)}
    </div>
  );

  /** Grupo (ano ou categoria): cabeçalho de 44px com as contagens; abre e fecha. */
  const group = (key: string, label: string, rows: any[], icon?: React.ReactNode) => {
    const open = !collapsed.has(key);
    const altered = alteredOf(rows);
    return (
      <div className="overflow-hidden rounded-2xl border border-solid border-border bg-card">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setCollapsed((prev) => { const next = new Set(prev); if (open) next.add(key); else next.delete(key); return next; })}
          className="flex min-h-12 w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-3.5 py-2 text-left font-[inherit] hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          {icon}
          <span className="min-w-0 truncate text-sm font-bold text-foreground">{label}</span>
          <Badge variant="primary-light" size="sm" className="tabular-nums">{rows.length}</Badge>
          {altered > 0 ? <Badge variant="destructive-light" size="sm" className="tabular-nums">{altered} {altered === 1 ? 'item alterado' : 'itens alterados'}</Badge> : null}
          <ChevronDown className={cn('ml-auto size-4 shrink-0 text-muted-foreground transition-transform duration-200', open && 'rotate-180')} aria-hidden="true" />
        </button>
        {open ? cards(rows) : null}
      </div>
    );
  };

  const pill = (id: string, label: string, count: number) => {
    const on = cat === id;
    return (
      <button
        key={id}
        type="button"
        aria-pressed={on}
        onClick={() => setCat(on ? 'all' : id)}
        className={cn(
          'inline-flex min-h-11 shrink-0 cursor-pointer touch-manipulation items-center gap-1.5 rounded-full border border-solid px-3.5 font-[inherit] text-sm font-semibold whitespace-nowrap transition-colors select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
          on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:bg-muted',
        )}
      >
        {label}
        <span className={cn('rounded-full px-1.5 text-xs tabular-nums', on ? 'bg-primary-foreground/20' : 'bg-muted text-muted-foreground')}>{count}</span>
      </button>
    );
  };

  return (
    <Box className="dx-island flex flex-col gap-2.5" data-testid="doctor-exam-list">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar exame ou laboratório…"
            aria-label="Buscar exame ou laboratório"
            enterKeyHint="search"
            autoCapitalize="none"
            className="h-12 rounded-xl bg-card pr-11 pl-9 text-base"
          />
          {q ? (
            <button type="button" aria-label="Limpar busca" onClick={() => setQ('')} className="absolute top-1/2 right-0.5 flex size-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-muted-foreground hover:text-foreground">
              <X className="size-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <Button variant="outline" className="h-12 w-12 shrink-0 rounded-xl" aria-label="Mais filtros" aria-haspopup="dialog" onClick={() => setSheetOpen(true)}>
          <SlidersHorizontal aria-hidden="true" />
        </Button>
      </div>

      {exams.length > 0 && (
        <div className="-mx-2 flex gap-2 overflow-x-auto px-2 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {pill('all', 'Todos', exams.length)}
          {pill('abnormal', 'Fora da faixa', exams.filter((r) => (r.items?.length ?? 0) > 0).length)}
          {/* Hormônios e Imagem só quando o paciente tem exame desses tipos (pílula com zero é ruído). */}
          {(catCounts.horm ?? 0) > 0 || cat === 'horm' ? pill('horm', 'Hormônios', catCounts.horm ?? 0) : null}
          {(catCounts.image ?? 0) > 0 || cat === 'image' ? pill('image', 'Imagem', catCounts.image ?? 0) : null}
          {/* Categoria escolhida em "Mais filtros" aparece aqui, para o médico saber o que está filtrando. */}
          {!primary && cat !== 'all' ? pill(cat, catLabel(cat), catCounts[cat] ?? 0) : null}
        </div>
      )}

      {loading ? (
        <ListSkeleton count={3} />
      ) : error ? (
        <EmptyState emoji="📡" title="Não consegui carregar os exames" desc="Falha de conexão — o paciente pode ter exames; não é lista vazia." cta="Tentar de novo" onCta={load} />
      ) : exams.length === 0 ? (
        <EmptyState emoji="📄" title="Nenhum exame compartilhado" desc="Este paciente ainda não compartilhou exames com você." />
      ) : visible.length === 0 ? (
        <div className="flex flex-col items-start gap-2 rounded-2xl border border-solid border-border bg-card px-3.5 py-4" role="status">
          <p className="m-0 text-sm font-semibold text-foreground">Nenhum exame encontrado</p>
          <p className="m-0 text-xs text-muted-foreground">Nada corresponde a esta busca e a estes filtros.</p>
          <button type="button" onClick={() => { setQ(''); setCat('all'); }} className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border-0 bg-transparent px-2 font-[inherit] text-sm font-semibold text-primary hover:bg-primary/10">
            Ver todos os exames
          </button>
        </div>
      ) : view === 'date' ? (
        <>
          <Stack spacing={1.25}>
            {initialDateGroups.map((g) => <Fragment key={String(g.year ?? 'sdata')}>{group(String(g.year ?? 'sdata'), g.label, g.items)}</Fragment>)}
          </Stack>
          {hiddenDateGroups.length > 0 && !isFiltering && (
            <>
              {showAllYears ? (
                <Stack spacing={1.25} sx={{ pt: 1.25 }}>
                  {hiddenDateGroups.map((g) => <Fragment key={String(g.year ?? 'sdata')}>{group(String(g.year ?? 'sdata'), g.label, g.items)}</Fragment>)}
                </Stack>
              ) : null}
              <button
                type="button"
                onClick={() => setShowAllYears((v) => !v)}
                aria-expanded={showAllYears}
                className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-1.5 rounded-2xl border border-dashed border-primary/45 bg-transparent px-3 font-[inherit] text-sm font-semibold text-primary hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <ChevronDown className={cn('size-4 transition-transform duration-200', showAllYears && 'rotate-180')} aria-hidden="true" />
                {showAllYears ? 'Recolher para o ano mais recente' : `Ver exames anteriores (+${hiddenExamsCount})`}
              </button>
            </>
          )}
        </>
      ) : (
        <Stack spacing={1.25}>
          {catGroups.map((g) => (
            <Fragment key={g.cat.key}>{group(g.cat.key, g.cat.cat, g.items, <Box component={g.cat.icon} sx={{ fontSize: 18, color: g.cat.color }} aria-hidden="true" />)}</Fragment>
          ))}
        </Stack>
      )}

      {/* MAIS FILTROS: agrupar por (data ou categoria) e as categorias de menor uso. */}
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side={desktop ? 'right' : 'bottom'} className="dx-island gap-0 bg-background p-0 sm:!max-w-sm data-[side=bottom]:max-h-[85dvh] data-[side=bottom]:rounded-t-2xl">
          <SheetHeader className="border-b border-border bg-card px-4 pt-[calc(12px+env(safe-area-inset-top,0px))] pb-3">
            <SheetTitle className="text-base font-semibold">Mais filtros</SheetTitle>
            <SheetDescription className="text-xs">Como agrupar e as outras categorias de exame.</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain p-4 pb-[calc(16px+env(safe-area-inset-bottom,0px))]">
            <p className="m-0 pb-1 text-xs font-semibold text-muted-foreground">Agrupar por</p>
            <div role="radiogroup" aria-label="Agrupar por" className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
              {([['date', 'Ano'], ['category', 'Categoria']] as const).map(([id, label]) => (
                <button key={id} type="button" role="radio" aria-checked={view === id} onClick={() => setView(id)}
                  className={cn('min-h-10 cursor-pointer rounded-lg border-0 font-[inherit] text-sm font-semibold transition-colors', view === id ? 'bg-card text-foreground shadow-sm' : 'bg-transparent text-muted-foreground hover:text-foreground')}>
                  {label}
                </button>
              ))}
            </div>
            {presentCats.length > 0 ? (
              <>
                <p className="m-0 pt-2 pb-1 text-xs font-semibold text-muted-foreground">Outras categorias</p>
                <div role="radiogroup" aria-label="Categoria do exame" className="flex flex-col gap-1">
                  {[{ key: 'all', cat: 'Todas as categorias' }, ...presentCats].map((c) => {
                    const on = cat === c.key;
                    return (
                      <button key={c.key} type="button" role="radio" aria-checked={on} onClick={() => { setCat(c.key); setSheetOpen(false); }}
                        className={cn('flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-xl border border-solid px-3 text-left font-[inherit] text-sm transition-colors',
                          on ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card text-foreground hover:bg-muted/60')}>
                        <span className="min-w-0 truncate">{c.cat}</span>
                        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{c.key === 'all' ? exams.length : catCounts[c.key]}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            ) : null}
            {(q || cat !== 'all') ? (
              <Button variant="ghost" className="mt-2 h-11 self-start bg-transparent px-2 hover:bg-transparent hover:underline" onClick={() => { setQ(''); setCat('all'); setSheetOpen(false); }}>
                <X aria-hidden="true" />Limpar filtros
              </Button>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </Box>
  );
};
