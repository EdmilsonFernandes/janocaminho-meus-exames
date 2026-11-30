import { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { useTable, type ColumnDef } from '@tanstack/react-table';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { Frame, FramePanel } from '@/components/reui/frame';
import { Badge } from '@/components/reui/badge';
import { DataGrid, DataGridContainer, dataGridFeatures } from '@/components/reui/data-grid/data-grid';
import { DataGridTable } from '@/components/reui/data-grid/data-grid-table';
import { DataGridColumnHeader } from '@/components/reui/data-grid/data-grid-column-header';
import { API_URL, token } from '../../config';
import '../../doctor-v2/tw.css';
import { UserJourney } from './UserJourney';
import {
  AREA_LABEL, MATRIX_COLUMNS, MATRIX_GROUPS, MATRIX_MOBILE_KEYS, NOT_IN_APP_SCREENS,
  byArea, daysMeasuring, firstName, initials, isKnownScreen, matrixRows, neverOpenedGroups, screenArea, screenLabel,
  type PeopleData, type ScreenPerson, type ScreenRow,
} from './screenLabels';

/**
 * TELAS ABERTAS (25/11/26) — o que as contas reais abrem no app, por tela.
 * Fonte: /admin/screen-usage (tabela screen_views, uma linha por conta+tela+dia).
 * Complementa a "Adoção de Funcionalidades" (que só enxerga o que a pessoa GRAVA).
 *
 * QUEM ABRIU (30/11/26, pedido do dono): além dos números, nomes — coluna "Quem abriu" na tabela, mapa
 * pessoas × telas e a lista de quem abriu cada tela (com atalho para a jornada da pessoa). Fonte:
 * /admin/screen-usage/people (mesmas regras: contas reais; abrir fica no AuditLog).
 */
interface DayRow { day: string; users: number; views: number }
interface Data {
  days: number; since: string; trackingSince: string | null;
  totals: { users: number; views: number; screens: number };
  daily: DayRow[]; screens: ScreenRow[];
}

const PERIODS = [7, 30, 90] as const;
const dailyConfig = { users: { label: 'Pessoas', color: 'var(--primary)' } } satisfies ChartConfig;
const rankConfig = { users: { label: 'Pessoas', color: 'var(--primary)' } } satisfies ChartConfig;
const nf = (n: number) => n.toLocaleString('pt-BR');
const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);
const shortDay = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const plural = (n: number, um: string, varios: string) => (n === 1 ? um : varios);

async function getJson<T>(path: string): Promise<T> {
  const r = await fetch(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${token()}` } });
  if (!r.ok) throw new Error(String(r.status));
  return r.json() as Promise<T>;
}

function Tile({ value, label, hint }: { value: string; label: string; hint?: string }) {
  return (
    <Frame>
      <FramePanel className="px-3.5 py-3">
        <div className="text-[24px] font-extrabold leading-tight tabular-nums text-foreground">{value}</div>
        <div className="text-[12.5px] font-semibold text-muted-foreground">{label}</div>
        {hint && <div className="mt-0.5 text-[11.5px] text-muted-foreground">{hint}</div>}
      </FramePanel>
    </Frame>
  );
}

const AVATAR_TONES = [
  'bg-[#d9f1ef] text-[#0f5f5a] dark:bg-[#153533] dark:text-[#9fe3de]',
  'bg-[#f3e4d0] text-[#6b4318] dark:bg-[#3a2a14] dark:text-[#f3d9b8]',
  'bg-[#dfe7f3] text-[#27446b] dark:bg-[#1b2740] dark:text-[#c9d8f3]',
  'bg-[#e6ddf3] text-[#4a2b73] dark:bg-[#2c2140] dark:text-[#dccdf3]',
  'bg-[#f3dfe4] text-[#6e2436] dark:bg-[#3a1c24] dark:text-[#f3cdd7]',
];
function toneOf(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length];
}
function Avatar({ id, name, className = '' }: { id: string; name: string; className?: string }) {
  return (
    <span aria-hidden className={`inline-grid size-[26px] shrink-0 place-items-center rounded-full text-[11px] font-extrabold leading-none ${toneOf(id)} ${className}`}>
      {initials(name)}
    </span>
  );
}

/** Coluna "Quem abriu": dois nomes + "+N". Clicar abre a lista da tela. */
function WhoCell({ list, onOpen }: { list: ScreenPerson[] | undefined; onOpen: () => void }) {
  if (!list || list.length === 0) return <span className="text-[12.5px] text-muted-foreground">—</span>;
  return (
    <button
      type="button"
      onClick={onOpen}
      title="Ver quem abriu"
      className="flex min-h-[44px] items-center gap-2 rounded-[10px] text-left transition-colors hover:bg-primary/10 sm:min-h-0 sm:gap-2.5 sm:px-1.5 sm:py-1"
    >
      {list.slice(0, 2).map((p) => (
        <span key={p.id} className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
          <Avatar id={p.id} name={p.name} />
          <span className="max-w-[92px] truncate">{firstName(p.name)}</span>
        </span>
      ))}
      {list.length > 2 && <span className="text-xs font-bold tabular-nums text-muted-foreground">+{list.length - 2}</span>}
    </button>
  );
}

function ScreensGrid({ rows, people, onOpen, totalUsers }: { rows: ScreenRow[]; people: PeopleData | null; onOpen: (s: string) => void; totalUsers: number }) {
  const columns = useMemo<ColumnDef<any, any, any>[]>(() => [
    {
      id: 'tela', size: 230, accessorFn: (r: ScreenRow) => screenLabel(r.screen),
      header: (c) => <DataGridColumnHeader column={c.column as any} title="Tela" />,
      cell: (c) => {
        const r = c.row.original as ScreenRow;
        return (
          <button type="button" onClick={() => onOpen(r.screen)} className="flex min-h-[44px] w-full min-w-0 flex-col rounded-[10px] text-left transition-colors hover:bg-primary/10 sm:min-h-0 sm:py-1" title="Ver quem abriu">
            <span className="truncate text-[13.5px] font-bold text-foreground">{screenLabel(r.screen)}</span>
            <span className="truncate text-[11.5px] text-muted-foreground">{AREA_LABEL[screenArea(r.screen)]} · {r.screen}</span>
          </button>
        );
      },
    },
    {
      accessorKey: 'users', size: 150,
      header: (c) => <DataGridColumnHeader column={c.column as any} title="Pessoas" />,
      cell: (c) => {
        const n = c.getValue() as number;
        return (
          <div className="flex items-center gap-2 whitespace-nowrap">
            <span className="w-8 text-right text-[13.5px] font-extrabold tabular-nums text-foreground">{nf(n)}</span>
            <div className="h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-primary/15">
              <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, pct(n, totalUsers))}%` }} />
            </div>
            <span className="text-xs font-bold tabular-nums text-muted-foreground">{pct(n, totalUsers)}%</span>
          </div>
        );
      },
    },
    {
      id: 'quem', size: 230, enableSorting: false,
      header: () => <span className="text-xs font-semibold text-muted-foreground">Quem abriu</span>,
      cell: (c) => {
        const r = c.row.original as ScreenRow;
        return <WhoCell list={people?.screens?.[r.screen]} onOpen={() => onOpen(r.screen)} />;
      },
    },
    {
      accessorKey: 'users7', size: 90,
      header: (c) => <DataGridColumnHeader column={c.column as any} title="7 dias" />,
      cell: (c) => <span className="text-[13px] font-semibold tabular-nums text-muted-foreground">{nf(c.getValue() as number)}</span>,
    },
    {
      accessorKey: 'views', size: 100,
      header: (c) => <DataGridColumnHeader column={c.column as any} title="Aberturas" />,
      cell: (c) => <span className="text-[13px] font-semibold tabular-nums text-foreground">{nf(c.getValue() as number)}</span>,
    },
    {
      id: 'media', size: 110, accessorFn: (r: ScreenRow) => (r.users ? r.views / r.users : 0),
      header: (c) => <DataGridColumnHeader column={c.column as any} title="Por pessoa" />,
      cell: (c) => <span className="text-[13px] tabular-nums text-muted-foreground">{(c.getValue() as number).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}×</span>,
    },
    {
      id: 'origem', size: 130, enableSorting: false,
      header: () => <span className="text-xs font-semibold text-muted-foreground">App / Web</span>,
      cell: (c) => {
        const r = c.row.original as ScreenRow;
        return <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{r.android} app · {r.web} web</span>;
      },
    },
    {
      accessorKey: 'lastDay', size: 100,
      header: (c) => <DataGridColumnHeader column={c.column as any} title="Última" />,
      cell: (c) => <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{shortDay(c.getValue() as string)}</span>,
    },
  ], [totalUsers, people, onOpen]);

  const table = useTable({
    features: dataGridFeatures,
    data: rows as any[],
    columns,
    getRowId: (r: any) => r.screen,
    initialState: { sorting: [{ id: 'users', desc: true }] },
  } as any);

  return (
    <DataGrid table={table} recordCount={rows.length} tableLayout={{ headerBackground: true, rowBorder: true }}>
      <DataGridContainer><DataGridTable /></DataGridContainer>
    </DataGrid>
  );
}

/** No celular a tabela não cabe: um cartão por tela, com os nomes sem rolar de lado. */
function ScreenCards({ rows, people, onOpen, totalUsers }: { rows: ScreenRow[]; people: PeopleData | null; onOpen: (s: string) => void; totalUsers: number }) {
  return (
    <div className="flex flex-col gap-2">
      {rows.map((r) => {
        const list = people?.screens?.[r.screen];
        return (
          <button
            key={r.screen} type="button" onClick={() => onOpen(r.screen)}
            className="flex min-h-[44px] w-full flex-col items-stretch gap-2 rounded-[14px] border border-border bg-card px-3.5 py-3 text-left transition-colors hover:bg-primary/10"
          >
            <span className="min-w-0">
              <span className="block truncate text-[14px] font-bold text-foreground">{screenLabel(r.screen)}</span>
              <span className="block text-[12px] text-muted-foreground">
                {AREA_LABEL[screenArea(r.screen)]} · {nf(r.users)} {plural(r.users, 'pessoa', 'pessoas')} ({pct(r.users, totalUsers)}%) · {nf(r.views)} {plural(r.views, 'abertura', 'aberturas')} · última {shortDay(r.lastDay)}
              </span>
            </span>
            {list && list.length > 0 ? (
              <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                {list.slice(0, 3).map((p) => (
                  <span key={p.id} className="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
                    <Avatar id={p.id} name={p.name} />
                    {firstName(p.name)}
                  </span>
                ))}
                {list.length > 3 && <span className="text-xs font-bold tabular-nums text-muted-foreground">+{list.length - 3}</span>}
              </span>
            ) : (
              <span className="text-[12.5px] text-muted-foreground">{people ? 'ninguém medido abriu' : ' '}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Mapa pessoas × telas: uma linha por pessoa, um ponto por coluna. */
function PeopleMatrix({ data }: { data: PeopleData }) {
  const { rows, hidden } = useMemo(() => matrixRows(data), [data]);
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[12px]">
          <thead>
            <tr className="hidden sm:table-row">
              <th className="w-[172px]" />
              {MATRIX_GROUPS.map((g) => (
                <th key={g.label} colSpan={g.keys.length} className="border-b-2 border-primary pb-1.5 text-center text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{g.label}</th>
              ))}
              <th className="border-b-2 border-primary pb-1.5" />
            </tr>
            <tr>
              <th className="pb-2" />
              {MATRIX_COLUMNS.map((c) => (
                <th key={c.key} className={`pb-2 text-center text-[10.5px] font-semibold text-muted-foreground sm:text-[12px] ${MATRIX_MOBILE_KEYS.includes(c.key) ? '' : 'hidden sm:table-cell'}`}>{c.label}</th>
              ))}
              <th className="pb-2 text-right text-[10.5px] font-semibold text-muted-foreground sm:text-[12px]">Telas</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id} className="border-t border-border/70">
                <th className="max-w-[172px] py-1.5 pr-2 text-left font-bold text-foreground">
                  <span className="flex min-w-0 items-center gap-2"><Avatar id={p.id} name={p.name} /><span className="truncate">{p.name}</span></span>
                </th>
                {MATRIX_COLUMNS.map((c, i) => (
                  <td key={c.key} className={`py-1.5 text-center ${MATRIX_MOBILE_KEYS.includes(c.key) ? '' : 'hidden sm:table-cell'}`}>
                    <span title={p.counts[i] ? `${p.counts[i]} ${plural(p.counts[i], 'tela', 'telas')} aberta${p.counts[i] === 1 ? '' : 's'}` : 'não abriu'}
                      className={`inline-block size-[14px] rounded-full ${p.counts[i] ? 'bg-primary' : 'border border-border'}`} />
                  </td>
                ))}
                <td className="whitespace-nowrap py-1.5 text-right text-[11.5px] font-semibold tabular-nums text-muted-foreground">{p.total} {plural(p.total, 'tela', 'telas')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hidden > 0 && <div className="mt-2 text-[12px] text-muted-foreground">Mais {nf(hidden)} {plural(hidden, 'pessoa que abriu poucas telas', 'pessoas que abriram poucas telas')} ficaram fora do mapa.</div>}
      {data.truncatedPeople && <div className="mt-2 text-[12px] text-muted-foreground">A lista de nomes mostra as 300 pessoas que mais abriram telas.</div>}
    </>
  );
}

function WhoDetail({ screen, list, onJourney, onClose }: { screen: string; list: ScreenPerson[]; onJourney: (id: string) => void; onClose: () => void }) {
  const views = list.reduce((n, p) => n + p.views, 0);
  return (
    <Frame>
      <FramePanel className="px-4 py-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[14px] font-bold text-foreground">Quem abriu · {screenLabel(screen)}</div>
            <div className="text-[12px] text-muted-foreground">{nf(list.length)} {plural(list.length, 'pessoa', 'pessoas')} · {nf(views)} {plural(views, 'abertura', 'aberturas')}</div>
          </div>
          <button type="button" onClick={onClose} className="min-h-[44px] rounded-[10px] px-3 text-[13px] font-bold text-muted-foreground transition-colors hover:bg-primary/10 hover:text-foreground sm:min-h-0 sm:py-1">Fechar</button>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-x-5 gap-y-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((p) => (
            <div key={p.id} className="flex min-w-0 items-center gap-2.5">
              <Avatar id={p.id} name={p.name} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-bold text-foreground">{p.name}</div>
                <div className="text-[12px] text-muted-foreground">{nf(p.views)}× · {shortDay(p.lastDay)} · {p.android ? 'app' : 'web'}</div>
              </div>
              <button type="button" onClick={() => onJourney(p.id)} className="min-h-[44px] shrink-0 rounded-[10px] px-2 text-[12.5px] font-bold text-primary transition-colors hover:bg-primary/10 sm:min-h-0 sm:py-1">Ver jornada</button>
            </div>
          ))}
        </div>
        {list.length >= 60 && <div className="mt-3 text-[12px] text-muted-foreground">Mostrando as 60 pessoas que mais abriram esta tela.</div>}
      </FramePanel>
    </Frame>
  );
}

export function ScreenUsagePanel() {
  const [days, setDays] = useState<(typeof PERIODS)[number]>(30);
  const [data, setData] = useState<Data | null>(null);
  const [people, setPeople] = useState<PeopleData | null>(null);
  const [failed, setFailed] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
  const [openScreen, setOpenScreen] = useState<string | null>(null);
  const [journey, setJourney] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    Promise.all([
      getJson<Data>(`/admin/screen-usage?days=${days}`),
      // os nomes são um extra: se falharem, o painel de números continua funcionando
      getJson<PeopleData>(`/admin/screen-usage/people?days=${days}`).catch(() => null),
    ])
      .then(([d, p]) => { if (alive) { setData(d); setPeople(p); } })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [days]);

  // caminho que o medidor mandou mas não é tela do app (visto: "/:id/:id/git/exams") não entra em nada
  const known = useMemo(() => (data?.screens ?? []).filter((r) => isKnownScreen(r.screen)), [data]);
  const rows = useMemo(() => known.filter((r) => showAdmin || screenArea(r.screen) !== 'admin'), [known, showAdmin]);
  const top = useMemo(() => rows.slice().sort((a, b) => b.users - a.users || b.views - a.views).slice(0, 10).map((r) => ({ ...r, label: screenLabel(r.screen) })), [rows]);
  const areas = useMemo(() => byArea(rows), [rows]);
  const groups = useMemo(() => neverOpenedGroups(known), [known]);
  const unusedCount = useMemo(() => groups.reduce((n, g) => n + g.items.length, 0), [groups]);
  const maxAreaViews = Math.max(1, ...areas.map((a) => a.views));
  const hasData = (data?.totals.views ?? 0) > 0;
  const measuringDays = daysMeasuring(data?.trackingSince);
  const openList = openScreen && people?.screens?.[openScreen] ? people.screens[openScreen] : null;

  if (journey) return <UserJourney userId={journey} onBack={() => setJourney(null)} />;

  return (
    <div className="dx-island flex min-w-0 max-w-full flex-col gap-4 overflow-hidden" data-screen-usage>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[18px] font-extrabold text-foreground">Telas abertas</div>
          <div className="text-[13px] text-muted-foreground">
            Quais telas as contas reais abrem no app e na web, e quem abriu. Contas de teste e de administrador ficam de fora.
            {data?.trackingSince && <> Medindo desde {shortDay(data.trackingSince)}/{data.trackingSince.slice(0, 4)}.</>}
          </div>
        </div>
        <div className="flex gap-1.5" role="group" aria-label="Período">
          {PERIODS.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={days === p}
              onClick={() => setDays(p)}
              className={`min-h-[44px] rounded-[10px] border px-3.5 text-[13px] font-bold transition-colors sm:min-h-[36px] ${days === p ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-transparent text-foreground hover:bg-primary/10'}`}
            >
              {p} dias
            </button>
          ))}
        </div>
      </div>

      {failed && (
        <Frame><FramePanel className="px-4 py-3 text-[13px] text-muted-foreground">
          Não consegui carregar as telas abertas agora. Tente atualizar a página.
        </FramePanel></Frame>
      )}

      {!failed && data && !hasData && (
        <Frame><FramePanel className="px-4 py-4">
          <div className="text-[14px] font-bold text-foreground">Ainda sem aberturas registradas neste período</div>
          <div className="mt-1 text-[13px] text-muted-foreground">
            A medição começa a contar quando as pessoas usam a versão do app que já mede telas (a partir do AAB 627) ou a web atual.
            Quem ainda está em versão antiga do app não aparece aqui.
          </div>
        </FramePanel></Frame>
      )}

      {!failed && data && hasData && (
        <>
          {/* Amostra: o número de "ninguém abriu" só quer dizer algo sabendo de quantas pessoas e de quantos dias. */}
          <div role="note" className="rounded-[12px] border border-[#f6d7a6] bg-[#fff6e6] px-3.5 py-2.5 text-[13px] leading-snug text-[#8a4b08] dark:border-[#5a3d12] dark:bg-[#2b2113] dark:text-[#fcd9a6]">
            <b>Atenção à amostra:</b>{' '}
            {people && people.activeReal > 0
              ? <>medindo <b>{nf(data.totals.users)} de {nf(people.activeReal)}</b> pessoas que usaram o app desde o começo da medição ({pct(data.totals.users, people.activeReal)}%) </>
              : <>medindo <b>{nf(data.totals.users)}</b> pessoas que abriram telas </>}
            há <b>{measuringDays} {plural(measuringDays, 'dia', 'dias')}</b>. Quem está em versão antiga do app ainda não aparece.
            {' '}“Ninguém abriu” só vale como sinal depois de algumas semanas.
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile value={nf(data.totals.users)} label="Pessoas que abriram algo" hint={`em ${data.days} dias`} />
            <Tile value={nf(data.totals.views)} label="Aberturas de tela" hint={data.totals.users ? `${(data.totals.views / data.totals.users).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} por pessoa` : undefined} />
            <Tile value={nf(known.length)} label="Telas diferentes abertas" />
            <Tile value={nf(unusedCount)} label="Telas do app que ninguém abriu" hint={`em ${data.days} dias · lista no fim`} />
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <Frame><FramePanel className="px-4 py-3.5">
              <div className="text-[14px] font-bold text-foreground">Pessoas ativas por dia</div>
              <div className="mb-2 text-[12px] text-muted-foreground">Contas reais que abriram ao menos uma tela no dia.</div>
              <ChartContainer config={dailyConfig} className="aspect-auto! h-[220px] w-full" initialDimension={{ width: 480, height: 220 }}>
                <BarChart data={data.daily} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="day" tickFormatter={shortDay} tickLine={false} axisLine={false} minTickGap={24} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
                  <ChartTooltip isAnimationActive={false} content={<ChartTooltipContent labelFormatter={(v) => shortDay(String(v))} />} />
                  <Bar dataKey="users" fill="var(--color-users)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ChartContainer>
            </FramePanel></Frame>

            <Frame><FramePanel className="px-4 py-3.5">
              <div className="text-[14px] font-bold text-foreground">As 10 telas mais abertas</div>
              <div className="mb-2 text-[12px] text-muted-foreground">Por número de pessoas diferentes no período.</div>
              <ChartContainer config={rankConfig} className="aspect-auto! w-full" style={{ height: Math.max(120, top.length * 30 + 20) }} initialDimension={{ width: 480, height: 300 }}>
                <BarChart data={top} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} />
                  <YAxis type="category" dataKey="label" width={150} tickLine={false} axisLine={false} />
                  <ChartTooltip isAnimationActive={false} content={<ChartTooltipContent />} />
                  <Bar dataKey="users" fill="var(--color-users)" radius={[0, 4, 4, 0]} isAnimationActive={false} />
                </BarChart>
              </ChartContainer>
            </FramePanel></Frame>
          </div>

          <Frame><FramePanel className="px-4 py-3.5">
            <div className="text-[14px] font-bold text-foreground">Por área do app</div>
            <div className="mb-3 text-[12px] text-muted-foreground">Aberturas somadas por área; ao lado, quantas pessoas abriram a tela mais usada da área.</div>
            <div className="flex flex-col gap-2">
              {areas.map((a) => (
                // celular: nome + números em cima, barra embaixo; desktop: nome | barra | números
                <div key={a.area} data-area-row className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[8rem_minmax(0,1fr)_auto]">
                  <span className="min-w-0 truncate text-[13px] font-semibold text-foreground">{a.label}</span>
                  <span className="text-right text-xs tabular-nums text-muted-foreground sm:order-3">
                    {nf(a.views)} {plural(a.views, 'abertura', 'aberturas')} · até {nf(a.topUsers)} {plural(a.topUsers, 'pessoa', 'pessoas')}
                  </span>
                  <div className="col-span-2 h-2 min-w-0 overflow-hidden rounded-full bg-primary/15 sm:order-2 sm:col-span-1">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${Math.round((a.views / maxAreaViews) * 100)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </FramePanel></Frame>

          {people && people.people.length > 0 && (
            <Frame><FramePanel className="px-4 py-3.5">
              <div className="text-[14px] font-bold text-foreground">Quem abriu o quê</div>
              <div className="mb-3 text-[12px] text-muted-foreground">Uma linha por pessoa, um ponto para cada grupo de telas que ela abriu. Passe o dedo ou o mouse no ponto para ver quantas.</div>
              <PeopleMatrix data={people} />
            </FramePanel></Frame>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[14px] font-bold text-foreground">Todas as telas</div>
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-[13px] text-muted-foreground sm:min-h-0">
              <input type="checkbox" checked={showAdmin} onChange={(e) => setShowAdmin(e.target.checked)} />
              Incluir telas do painel admin
            </label>
          </div>
          <div className="hidden sm:block"><ScreensGrid rows={rows} people={people} onOpen={setOpenScreen} totalUsers={data.totals.users} /></div>
          <div className="sm:hidden"><ScreenCards rows={rows} people={people} onOpen={setOpenScreen} totalUsers={data.totals.users} /></div>

          {openScreen && (
            openList && openList.length > 0
              ? <WhoDetail screen={openScreen} list={openList} onJourney={setJourney} onClose={() => setOpenScreen(null)} />
              : (
                <Frame><FramePanel className="px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[13px] text-muted-foreground">{people ? `Ninguém abriu “${screenLabel(openScreen)}” neste período.` : 'A lista de nomes não carregou agora. Tente atualizar a página.'}</span>
                    <button type="button" onClick={() => setOpenScreen(null)} className="min-h-[44px] rounded-[10px] px-3 text-[13px] font-bold text-muted-foreground hover:text-foreground sm:min-h-0 sm:py-1">Fechar</button>
                  </div>
                </FramePanel></Frame>
              )
          )}

          <div className="text-[14px] font-bold text-foreground">Telas que ninguém abriu em {data.days} dias</div>
          <div className="-mt-2 text-[12px] text-muted-foreground">Separadas por quanto custa chegar na tela, que é o que explica a maioria dos zeros.</div>
          {groups.length === 0
            ? <Frame><FramePanel className="px-4 py-3 text-[13px] text-muted-foreground">Todas as telas do app tiveram ao menos uma abertura.</FramePanel></Frame>
            : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {groups.map((g) => (
                  <Frame key={g.key}><FramePanel className="px-4 py-3.5">
                    <div className="text-[14px] font-bold text-foreground">{g.title} · {g.items.length}</div>
                    <div className="mb-2 text-[12px] text-muted-foreground">{g.sub}</div>
                    <ul className="m-0 flex list-none flex-col gap-2 p-0">
                      {g.items.map((i) => (
                        <li key={i.path}>
                          <span className="text-[13px] font-bold text-foreground">{i.label}</span>
                          <span className="mt-0.5 block text-[12px] font-semibold text-muted-foreground">{i.where}</span>
                        </li>
                      ))}
                    </ul>
                  </FramePanel></Frame>
                ))}
              </div>
            )}
          <p className="m-0 text-[12px] text-muted-foreground">
            {Object.keys(NOT_IN_APP_SCREENS).length} páginas que não são telas do app ({Object.values(NOT_IN_APP_SCREENS).filter((v) => v === 'página de marketing').length} de marketing e {Object.keys(NOT_IN_APP_SCREENS).length - Object.values(NOT_IN_APP_SCREENS).filter((v) => v === 'página de marketing').length} rota antiga) não entram nessa conta.
            Só vale decidir sair do menu ou mudar de lugar depois de algumas semanas de medição.
          </p>
        </>
      )}
    </div>
  );
}
