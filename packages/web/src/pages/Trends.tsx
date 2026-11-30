import { useEffect, useMemo, useRef, useState } from 'react';
import { Autocomplete, Box, Button, ButtonBase, Card, CardContent, InputAdornment, TextField, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { Title } from 'react-admin';
import { PageContainer } from '../components/layout/PageContainer';
import { ListSkeleton } from '../components/Skeleton';
import { API_URL, token } from '../config';
import { useSelectedPatient } from '../patient-context';
import { useNavigate, useLocation } from 'react-router-dom';
import { displayStatus } from '../utils/examStatus';
import { TrendsChart, type TrendMarker } from '../components/TrendsChart';
import { useClinicalGoals } from '../hooks/useClinicalGoals';
import { goalFor } from '../utils/clinicalGoals';

import type { TimeSeriesByName as TS, EvolutionItem as EvoItem } from '@meus-exames/shared';
import { prettyName } from '../utils/prettyName';
import { PageHeader } from '../components/layout/PageHeader';
import ShowChartIcon from '@mui/icons-material/ShowChart';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { ListEmpty } from '@/components/reui/list-empty';

/** Valor numérico p/ exibição (4 casas, vírgula decimal) — evita floats longos da conversão (91.33627999...). */
const fmtNum = (n: number | null | undefined) => n == null ? '—' : String(Number(n.toFixed(4))).replace('.', ',');
/** Quantas pílulas de acesso rápido (o resto se acha pela busca). */
const QUICK_MAX = 12;
const DOT = { critico: '#ef4444', atencao: '#f59e0b' } as const;

/**
 * Tendências (redesign 30/11/26 — seleção unificada):
 *  - UM controle principal: busca (combobox) entre todos os exames com ≥2 resultados;
 *  - UMA barra de acesso rápido com rolagem horizontal: alterados primeiro (pontinho), depois
 *    os com mais medições; o exame escolhido — pela busca ou pela pílula — fica sempre ativo
 *    nela (antes: 10 pílulas + um <select> que não conversavam entre si).
 */
export const TrendsPage = () => {
  useReuiThemeSync();
  const [pid] = useSelectedPatient();
  const navigate = useNavigate();
  const location = useLocation();
  const queryParamSelect = new URLSearchParams(location.search).get('select');
  // Meta clínica vigente (E2.4): banda cobre tracejada ALEM da régua do laboratório.
  const clinicalGoals = useClinicalGoals();
  const [names, setNames] = useState<{ nameCanonical: string; count: number }[]>([]);
  const [sel, setSel] = useState('');
  const [ts, setTs] = useState<TS | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetch(`${API_URL}/items/distinct-names${pid ? `?patientId=${pid}` : ''}`, { headers: { Authorization: `Bearer ${token()}` } })
      .then((r) => r.json()).then(setNames).catch(() => setNames([]));
  }, [pid]);

  useEffect(() => {
    if (!sel) return;
    setLoading(true);
    const q = new URLSearchParams({ nameCanonical: sel, ...(pid ? { patientId: pid } : {}) });
    fetch(`${API_URL}/items/timeseries?${q}`, { headers: { Authorization: `Bearer ${token()}` } })
      .then((r) => r.json()).then((d) => setTs(d)).finally(() => setLoading(false));
  }, [sel, pid]);

  // MARCOS DE TRATAMENTO: medicações ATIVAS com data de início viram a linha vertical
  // "💊 remédio" na curva (TrendsChart). Best-effort: sem dados → nada aparece.
  const [markers, setMarkers] = useState<TrendMarker[]>([]);
  useEffect(() => {
    setMarkers([]);
    fetch(`${API_URL}/medications${pid ? `?patientId=${pid}` : ''}`, { headers: { Authorization: `Bearer ${token()}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const list = Array.isArray(d) ? d : Array.isArray(d?.items) ? d.items : [];
        setMarkers(list
          .filter((m: any) => m?.active !== false && m?.startedAt)
          .slice(0, 6)
          .map((m: any) => ({ date: m.startedAt, label: String(m.name ?? m.medication ?? 'Medicação').slice(0, 40) })));
      })
      .catch(() => setMarkers([]));
  }, [pid]);

  // Tendência precisa de ≥2 pontos p/ comparar — esconde analitos com só 1 resultado.
  const multi = useMemo(() => names.filter((n) => n.count >= 2), [names]);

  // Tons e último valor por analito — /items/evolution é POR PACIENTE (sem vazamento entre
  // dependentes) e o tom vem do VALOR ATUAL (analito normalizado não fica vermelho).
  const [abnNames, setAbnNames] = useState<string[]>([]);
  const [toneByName, setToneByName] = useState<Record<string, 'atencao' | 'critico'>>({});
  const [lastByName, setLastByName] = useState<Record<string, number | undefined>>({});
  useEffect(() => {
    if (!pid) { setAbnNames([]); setToneByName({}); return; }
    fetch(`${API_URL}/items/evolution?patientId=${pid}`, { headers: { Authorization: `Bearer ${token()}` } })
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d) => {
        const items: EvoItem[] = d.items ?? [];
        const abn: string[] = [];
        const tones: Record<string, 'atencao' | 'critico'> = {};
        const lasts: Record<string, number | undefined> = {};
        for (const it of items) {
          const lp = it.points[it.points.length - 1];
          const s = displayStatus(lp?.flag, it.nameCanonical, it.refLow, it.refHigh, lp?.value);
          if (it.abnormal || s.tone === 'atencao' || s.tone === 'critico') abn.push(it.nameCanonical);
          if (s.tone === 'atencao' || s.tone === 'critico') tones[it.nameCanonical] = s.tone;
          lasts[it.nameCanonical] = typeof lp?.value === 'number' ? lp.value : undefined;
        }
        setAbnNames(abn);
        setToneByName(tones);
        setLastByName(lasts);
      })
      .catch(() => { setAbnNames([]); setToneByName({}); setLastByName({}); });
  }, [pid]);

  // AUTO-SELECT: (1) ?select=..., (2) 1º marcador ALTERADO, (3) mais medições.
  useEffect(() => {
    if (sel || names.length === 0) return;
    if (queryParamSelect && names.some((n) => n.nameCanonical === queryParamSelect)) {
      setSel(queryParamSelect);
      return;
    }
    if (multi.length === 0) return;
    const abn = multi.find((n) => abnNames.includes(n.nameCanonical));
    const best = abn ?? [...multi].sort((a, b) => b.count - a.count)[0];
    setSel(best?.nameCanonical ?? '');
  }, [multi, abnNames, queryParamSelect, names, sel]);

  // Ordem única (busca e barra): com tom (crítico > atenção) primeiro, depois mais medições, depois A→Z.
  const ordered = useMemo(() => {
    const rank = (n: string) => (toneByName[n] === 'critico' ? 0 : toneByName[n] === 'atencao' ? 1 : 2);
    return [...multi].sort((a, b) => rank(a.nameCanonical) - rank(b.nameCanonical) || b.count - a.count || prettyName(a.nameCanonical).localeCompare(prettyName(b.nameCanonical), 'pt-BR'));
  }, [multi, toneByName]);
  // Barra rápida: o selecionado SEMPRE presente (1º se não estava entre os destaques).
  const quick = useMemo(() => {
    const top = ordered.slice(0, QUICK_MAX);
    const selItem = ordered.find((n) => n.nameCanonical === sel);
    return selItem && !top.includes(selItem) ? [selItem, ...top.slice(0, QUICK_MAX - 1)] : top;
  }, [ordered, sel]);

  // Pílula ativa rola para dentro da vista (escolha feita pela busca aparece na barra).
  const pillRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  useEffect(() => {
    const el = sel ? pillRefs.current[sel] : null;
    el?.scrollIntoView?.({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [sel, quick]);

  const selOption = ordered.find((n) => n.nameCanonical === sel) ?? null;

  return (
    <PageContainer width="wide" sx={{ pb: { xs: 10, sm: 5 } }}>
      <Title title="Tendências" />

      <PageHeader
        icon={<ShowChartIcon />}
        title="Tendências"
        subtitle="O gráfico de um exame ao longo do tempo, com a faixa do laudo."
      />

      {multi.length > 0 && (
        <Box sx={{ mb: 2, minWidth: 0 }}>
          {/* BUSCA — controle principal (combobox): digita "plaq" e acha entre todos os exames. */}
          <Autocomplete
            options={ordered}
            value={selOption}
            onChange={(_, v) => { if (v) setSel(v.nameCanonical); }}
            getOptionLabel={(o) => prettyName(o.nameCanonical)}
            isOptionEqualToValue={(a, b) => a.nameCanonical === b.nameCanonical}
            filterOptions={(opts, { inputValue }) => {
              const q = inputValue.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
              if (!q) return opts;
              return opts.filter((o) => `${prettyName(o.nameCanonical)} ${o.nameCanonical}`.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(q));
            }}
            blurOnSelect autoHighlight
            noOptionsText="Nenhum exame com esse nome"
            slotProps={{ paper: { sx: { borderRadius: '14px', mt: 0.5, border: '1px solid', borderColor: 'divider', boxShadow: '0 12px 32px rgba(15,23,42,.12)' } }, listbox: { sx: { maxHeight: 360, py: 0.5 } } }}
            renderOption={(props, o) => {
              const { key, ...rest } = props as any;
              const tone = toneByName[o.nameCanonical];
              const last = lastByName[o.nameCanonical];
              return (
                <Box component="li" key={key} {...rest} sx={{ minHeight: 44, display: 'flex', alignItems: 'center', gap: 1.25, px: 1.75, fontSize: 14.5 }}>
                  <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', flexShrink: 0, bgcolor: tone ? DOT[tone] : 'transparent' }} />
                  <Box component="span" sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: o.nameCanonical === sel ? 800 : 600 }}>
                    {prettyName(o.nameCanonical)}
                    {tone && <Box component="span" sx={{ ml: 0.75, fontSize: 12, fontWeight: 700, color: 'text.secondary' }}>· alterado</Box>}
                  </Box>
                  <Box component="span" sx={{ fontSize: 12.5, color: 'text.secondary', flexShrink: 0 }}>
                    {last != null ? `${fmtNum(last)} · ` : ''}{o.count} exames
                  </Box>
                </Box>
              );
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                placeholder={`Buscar entre ${multi.length} exames…`}
                inputProps={{ ...params.inputProps, 'aria-label': 'Buscar exame para ver a tendência', enterKeyHint: 'search' }}
                InputProps={{
                  ...params.InputProps,
                  startAdornment: <InputAdornment position="start"><SearchRoundedIcon sx={{ color: 'text.secondary' }} /></InputAdornment>,
                }}
                sx={{
                  '& .MuiOutlinedInput-root': { borderRadius: '14px', bgcolor: 'background.paper', minHeight: 48, pl: 1.5 },
                  '& input': { fontSize: 16 }, // ≥16px: o iOS não dá zoom ao focar
                }}
              />
            )}
          />

          {/* ACESSO RÁPIDO — uma linha só, rolagem horizontal (nunca quebra em 3 linhas). */}
          {quick.length > 1 && (
            <Box
              role="tablist" aria-label="Exames em destaque"
              sx={{
                mt: 1.25, mx: { xs: -2, sm: 0 }, px: { xs: 2, sm: 0 }, display: 'flex', gap: 0.75, overflowX: 'auto', overscrollBehaviorX: 'contain',
                scrollSnapType: 'x proximity', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' },
                maskImage: { xs: 'linear-gradient(90deg, transparent 0, #000 16px, #000 calc(100% - 24px), transparent 100%)', sm: 'none' },
              }}
            >
              {quick.map((n) => {
                const tone = toneByName[n.nameCanonical];
                const active = sel === n.nameCanonical;
                const lastV = lastByName[n.nameCanonical];
                return (
                  <ButtonBase
                    key={n.nameCanonical} role="tab" aria-selected={active}
                    ref={(el: HTMLButtonElement | null) => { pillRefs.current[n.nameCanonical] = el; }}
                    onClick={() => setSel(n.nameCanonical)}
                    sx={{
                      flexShrink: 0, scrollSnapAlign: 'start', minHeight: 44, px: 1.6, gap: 0.75, borderRadius: '999px',
                      fontSize: 13.5, fontWeight: 700, whiteSpace: 'nowrap', border: '1px solid',
                      borderColor: active ? 'primary.main' : 'divider',
                      bgcolor: active ? 'primary.main' : 'background.paper',
                      color: active ? '#fff' : 'text.primary',
                      transition: 'background-color .15s ease, border-color .15s ease',
                      '@media (hover: hover) and (pointer: fine)': { '&:hover': { borderColor: 'primary.main', bgcolor: active ? 'primary.main' : (t: any) => alpha(t.palette.primary.main, 0.06) } },
                      '&:active': { transform: 'scale(.97)' },
                    }}
                  >
                    {tone && <Box component="span" aria-label="alterado" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: DOT[tone], boxShadow: active ? '0 0 0 2px #fff' : 'none' }} />}
                    {prettyName(n.nameCanonical)}
                    {lastV != null && <Box component="span" sx={{ fontWeight: 800, opacity: active ? 1 : 0.8 }}>{fmtNum(lastV)}</Box>}
                  </ButtonBase>
                );
              })}
            </Box>
          )}
        </Box>
      )}

      {/* EMPTY STATE (sem dados) */}
      {!sel && multi.length === 0 && (
        <Card sx={{ borderRadius: '20px', textAlign: 'center', py: 5 }}>
          <CardContent>
            <Box sx={{ fontSize: 56, mb: 1 }}>📊</Box>
            <Typography variant="h6" sx={{ fontWeight: 800, color: 'text.primary', mb: 0.5 }}>
              {names.length === 0 ? 'Nada pra comparar ainda' : 'Quase lá!'}
            </Typography>
            <Typography color="text.secondary" sx={{ maxWidth: 340, mx: 'auto' }}>
              {names.length === 0
                ? 'Envie ao menos um exame laboratorial para começar a acompanhar suas tendências.'
                : 'Você já tem exames, mas precisa de um 2º resultado do mesmo tipo para comparar a evolução.'}
            </Typography>
            <Button variant="contained" onClick={() => navigate('/exams/create')} sx={{
              mt: 2.5, borderRadius: '999px', textTransform: 'none', fontWeight: 800, px: 3.5, py: 1.1,
              background: 'linear-gradient(135deg,#20b2aa,#178f89)', boxShadow: '0 4px 14px rgba(32,178,170,.3)',
            }}>{names.length === 0 ? 'Enviar exame' : 'Enviar outro exame'}</Button>
          </CardContent>
        </Card>
      )}

      {/* LOADING */}
      {loading && <Card sx={{ borderRadius: '20px' }}><CardContent><ListSkeleton count={4} /></CardContent></Card>}

      {/* GRÁFICO + DETALHES — primitiva compartilhada (dedup paciente↔médico). */}
      {!loading && ts && ts.points.length > 0 && (
        <TrendsChart ts={ts} goal={goalFor(clinicalGoals, ts.nameCanonical, pid)} markers={markers} todayMarker />
      )}
      {!loading && ts && ts.points.length === 0 && sel && (
        <Card sx={{ borderRadius: '20px', textAlign: 'center', py: 4 }}>
          <CardContent><ListEmpty title="Sem pontos numéricos para este analito" /></CardContent>
        </Card>
      )}
    </PageContainer>
  );
};
