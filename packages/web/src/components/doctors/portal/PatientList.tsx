import { useMemo, useState } from 'react';
import { Box, Typography } from '@mui/material';
import { ArrowUpDown, ChevronRight, Plus, Search, UserPlus, X } from 'lucide-react';
import { cn } from 'cn';
import { photoUrlFor } from '../../../config';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  PROTOCOL_LABEL, TRIAGE_LABEL, matchesFilter, matchesQuery, patientTriage, pendingText, shortAgo, sortPatients, triagePills,
  type PatientRow, type SortMode, type Triage, type TriageFilter,
} from '../../../utils/doctorPatients';

const SORT_OPTIONS: Array<{ id: SortMode; label: string; hint: string }> = [
  { id: 'priority', label: 'Prioridade', hint: 'Quem mais precisa de você primeiro' },
  { id: 'recent', label: 'Recentes', hint: 'Último exame mais novo primeiro' },
  { id: 'az', label: 'A–Z', hint: 'Pelo nome do paciente' },
];
const SORT_NAME: Record<SortMode, string> = { priority: 'Prioridade clínica', recent: 'Atividade recente', az: 'Nome, de A a Z' };

const DOT_BG: Record<Triage['dot'], string> = { red: 'bg-destructive', amber: 'bg-warning', green: 'bg-success' };
const DOT_LABEL: Record<Triage['dot'], string> = { red: 'crítico', amber: 'atenção', green: 'em dia' };

/** Chip de triagem (44px de alvo; a fileira desliza no celular). */
const Pill = ({ label, count, on, onClick }: { label: string; count: number; on: boolean; onClick: () => void }) => (
  <button
    type="button"
    aria-pressed={on}
    onClick={onClick}
    className={cn(
      'inline-flex min-h-11 shrink-0 cursor-pointer touch-manipulation items-center gap-1.5 rounded-full border border-solid px-3.5 font-[inherit] text-sm font-semibold whitespace-nowrap transition-colors select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
      on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:bg-muted',
    )}
  >
    {label}
    <span className={cn('rounded-full px-1.5 text-xs tabular-nums', on ? 'bg-primary-foreground/20' : 'bg-muted text-muted-foreground')}>{count}</span>
  </button>
);

/**
 * Aba Pacientes do portal (04/12/26) — feita para a carteira de 30 a 300+ pacientes.
 *
 * Antes cada paciente era um cartão alto (3 linhas + chip de "alerta"): cabiam 4 por tela e não
 * havia busca por convênio nem ordenação. Agora: título com o total, ordenação, convite compacto,
 * busca em vários campos, pílulas de triagem e linhas densas (2 linhas). A triagem, a busca e a
 * ordem moram em utils/doctorPatients.ts (testadas).
 *
 * O "protocolo" (GLP-1, Pós-Bariátrica, Hormonal) é um atalho deduzido do texto do perfil que o
 * paciente compartilhou — não é diagnóstico nem dado estruturado; o título da linha diz "perfil menciona".
 */
export function PatientList({ patients, onOpenPatient, onNewInvite, filter, onFilterChange }: {
  patients: any[];
  onOpenPatient: (p: any) => void;
  onNewInvite: () => void;
  /** Triagem escolhida (a Home pode pré-definir: KPI "Alertas", legenda "Renovar"). */
  filter: TriageFilter;
  onFilterChange: (f: TriageFilter) => void;
}) {
  useReuiThemeSync();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortMode>('priority');
  /** Fotos que não existem (o endpoint devolve 404): o avatar cai na inicial do nome. */
  const [brokenPhotos, setBrokenPhotos] = useState<ReadonlySet<string>>(new Set());

  // Triagem calculada 1× por paciente (a lista pode ter centenas).
  const triaged = useMemo(() => (patients as PatientRow[]).map((p) => ({ p, t: patientTriage(p) })), [patients]);
  const pills = useMemo(() => triagePills(triaged.map((x) => x.t), patients.length), [triaged, patients.length]);
  const visible = useMemo(() => {
    const kept = triaged.filter(({ p, t }) => matchesFilter(t, filter) && matchesQuery(p, t, query));
    // A ordenação compara pacientes; a triagem viaja junto numa cópia rasa. O ORIGINAL (que abre a
    // a ficha) é devolvido no fim — a cópia só existe para ordenar.
    const tagged = kept.map(({ p, t }) => ({ ...p, __src: p, __t: t }));
    return sortPatients(tagged, sort, (x) => x.__t).map((x) => ({ p: x.__src, t: x.__t }));
  }, [triaged, filter, query, sort]);

  const filterIsExtra = filter !== 'all' && !pills.some((p) => p.id === filter);
  const sortLabel = SORT_OPTIONS.find((o) => o.id === sort)?.label ?? '';

  return (
    <Box className="dx-island flex flex-col gap-2.5" data-testid="doctor-patients">
      <div className="flex items-center justify-between gap-2">
        <Typography component="h1" sx={{ fontWeight: 800, fontFamily: 'Poppins, sans-serif', fontSize: { xs: 17, sm: 20 }, color: 'text.primary', minWidth: 0 }}>
          Pacientes <span className="align-baseline text-sm font-semibold text-muted-foreground tabular-nums">({patients.length})</span>
        </Typography>
        <div className="flex shrink-0 items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button type="button" variant="outline" className="h-11 max-w-[38vw] rounded-xl px-3" aria-label={`Ordenação: ${SORT_NAME[sort]}. Trocar`} />
              }
            >
              <ArrowUpDown className="text-muted-foreground" aria-hidden="true" />
              <span className="truncate">{sortLabel}</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuRadioGroup value={sort} onValueChange={(v) => setSort(String(v) as SortMode)}>
                {SORT_OPTIONS.map((o) => (
                  <DropdownMenuRadioItem key={o.id} value={o.id} className="min-h-11 items-start py-2">
                    <span className="flex flex-col">
                      <span className="font-semibold">{SORT_NAME[o.id]}</span>
                      <span className="text-xs text-muted-foreground">{o.hint}</span>
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button type="button" className="h-11 min-w-11 rounded-xl px-3" onClick={onNewInvite} aria-label="Convidar paciente">
            <span className="sm:hidden" aria-hidden="true"><UserPlus className="size-4" /></span>
            <span className="hidden sm:inline" aria-hidden="true"><Plus className="size-4" /></span>
            <span className="hidden sm:inline">Convidar</span>
          </Button>
        </div>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Nome, convênio ou condição"
          aria-label="Buscar paciente por nome, convênio, condição ou protocolo"
          enterKeyHint="search"
          autoCapitalize="none"
          className="h-12 rounded-xl bg-card pr-11 pl-9 text-base"
        />
        {query ? (
          <button type="button" aria-label="Limpar busca" onClick={() => setQuery('')} className="absolute top-1/2 right-0.5 flex size-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-muted-foreground hover:text-foreground">
            <X className="size-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {patients.length > 0 && (
        <div className="-mx-2 flex gap-2 overflow-x-auto px-2 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {pills.map((p) => (
            <Pill key={p.id} label={p.label} count={p.count} on={filter === p.id} onClick={() => onFilterChange(filter === p.id ? 'all' : p.id)} />
          ))}
        </div>
      )}

      {filterIsExtra && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-solid border-primary/30 bg-primary/5 px-3 py-1" role="status">
          <span className="text-sm font-semibold text-foreground">Filtro: {TRIAGE_LABEL[filter]} ({visible.length})</span>
          <button type="button" onClick={() => onFilterChange('all')} className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-lg border-0 bg-transparent px-2 font-[inherit] text-sm font-semibold text-primary hover:bg-primary/10" aria-label={`Tirar o filtro ${TRIAGE_LABEL[filter]}`}>
            <X className="size-4" aria-hidden="true" />
            Limpar
          </button>
        </div>
      )}

      {visible.length === 0 && patients.length > 0 && (
        <div className="flex flex-col items-start gap-2 rounded-2xl border border-solid border-border bg-card px-3.5 py-4" role="status">
          <p className="m-0 text-sm font-semibold text-foreground">Nenhum paciente encontrado</p>
          <p className="m-0 text-xs text-muted-foreground">Ninguém corresponde a esta busca e a esta triagem.</p>
          <button type="button" onClick={() => { setQuery(''); onFilterChange('all'); }} className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border-0 bg-transparent px-2 font-[inherit] text-sm font-semibold text-primary hover:bg-primary/10">
            Ver todos os pacientes
          </button>
        </div>
      )}

      <ul className="m-0 list-none overflow-hidden rounded-2xl border border-solid border-border bg-card p-0">
        {visible.map(({ p, t }) => {
          const name = p.patient?.fullName || 'Paciente';
          const who = [p.age != null ? `${p.age}a` : null, p.sex === 'female' ? 'F' : p.sex === 'male' ? 'M' : null, p.convenio || 'Particular'].filter(Boolean).join(' · ');
          const isDependente = !!p.relationship && !/titular|respons/i.test(p.relationship);
          const staleText = (p.examsCount ?? 0) === 0 ? 'Sem exames compartilhados' : 'Exames há mais de 1 ano';
          const protocol = t.hints.map((h) => PROTOCOL_LABEL[h]).join(' · ');
          const pending = [pendingText(t), t.stale ? staleText : ''].filter(Boolean).join(' · ');
          const last = p.lastExamAt ? shortAgo(p.lastExamAt) : '';
          const line2 = [protocol, pending, isDependente ? `${p.relationship}${p.ownerName ? ` · titular: ${p.ownerName}` : ''}` : ''].filter(Boolean).join(' · ');
          const pid = p.patient?.id;
          const photo = pid ? photoUrlFor(pid) : undefined;
          return (
            <li key={p.shareId ?? p.patient?.id ?? name} className="border-0 border-t border-solid border-border first:border-t-0">
              <button
                type="button"
                onClick={() => onOpenPatient(p)}
                aria-label={`${name}${who ? `, ${who}` : ''}. ${line2 || 'Em dia'}. ${last ? `Último exame ${last}` : 'Sem exame compartilhado'}. Abrir ficha`}
                className="flex min-h-16 w-full cursor-pointer touch-manipulation items-center gap-3 border-0 bg-transparent px-3 py-2.5 text-left font-[inherit] hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <span className="relative flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-primary/10 text-sm font-bold text-primary">
                  <span aria-hidden="true">{name.charAt(0).toUpperCase()}</span>
                  {photo && pid && !brokenPhotos.has(pid) ? (
                    <img src={photo} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" onError={() => setBrokenPhotos((prev) => new Set(prev).add(pid))} />
                  ) : null}
                  <span aria-hidden="true" className={cn('absolute top-0 right-0 size-3 rounded-full border-2 border-card', DOT_BG[t.dot])} />
                  <span className="sr-only">Status: {DOT_LABEL[t.dot]}</span>
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    {/* O nome tem prioridade (até 60% da linha); idade e convênio cortam primeiro. */}
                    <span className="min-w-0 max-w-[60%] shrink-0 truncate text-sm font-semibold text-foreground">{name}</span>
                    <span className="min-w-0 truncate text-xs text-muted-foreground">{who}</span>
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{last || 'sem exame'}</span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  </span>
                  <span className="block truncate text-xs text-muted-foreground" title={protocol ? `Perfil menciona: ${protocol}` : undefined}>{line2 || 'Em dia'}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Box>
  );
}
