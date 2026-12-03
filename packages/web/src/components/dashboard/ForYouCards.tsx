/**
 * "Para você" — até 2 cartões na Home (3 com urgência do servidor), escolhidos pelo que a conta
 * já tem (03/12/26). A escolha mora em utils/forYou.ts (testada). Aqui: buscar os sinais, desenhar
 * e medir o toque.
 *
 * Sinais do app: tratamento ativo em Canetas & Doses (+ peso), valores fora da faixa (vem da Home),
 * hormônio em Medicamentos. Cada busca falha em silêncio: sem o sinal, o cartão só não aparece.
 * Itens do SERVIDOR (`serverItems`, de GET /api/preferences/home → forYou): remédios, família,
 * reteste, diário, panorama, objetivo do quiz, uso real — entram depois dos do app, sem repetir
 * assunto (plano de evolução, 03/12/26). Dispensar grava `for-you:<chave>` em hiddenCards (PATCH),
 * então vale em todos os aparelhos.
 * Profundidade: borda sutil + fundo tingido leve (é um convite, não um alerta); sem sombra.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, ButtonBase, IconButton, Typography } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import EventRepeatRoundedIcon from '@mui/icons-material/EventRepeatRounded';
import TrendingDownRoundedIcon from '@mui/icons-material/TrendingDownRounded';
import RestaurantRoundedIcon from '@mui/icons-material/RestaurantRounded';
import QuizOutlinedIcon from '@mui/icons-material/QuizOutlined';
import InsightsRoundedIcon from '@mui/icons-material/InsightsRounded';
import WavesRoundedIcon from '@mui/icons-material/WavesRounded';
import AccessibilityNewRoundedIcon from '@mui/icons-material/AccessibilityNewRounded';
import EditNoteRoundedIcon from '@mui/icons-material/EditNoteRounded';
import { API_URL, token } from '../../config';
import { trackScreen } from '../../utils/screenTracker';
import { screenForRoute } from '../../utils/screenCatalog';
import { hideForYou, type ServerForYouItem } from '../../utils/homePrefs';
import { InjectorPenIcon } from '../glp1/icons';
import { DRUGS, weightSummary, type DrugId } from '../../utils/glp1Calculator';
import { pickForYou, type ForYouCard, type ForYouContext, type ForYouId } from '../../utils/forYou';

const DAY = 86_400_000;
const SNOOZE_KEY = (pid: string | null) => `dx-foryou-snooze:${pid || 'anon'}`;
const HORMONE = /\[horm|testoster|durateston|deposteron|nebido|enantato|cipionato|undecanoato|nandrolon|deca\b|oxandrolon|trembolon|boldenon|stanozolol|masteron|somatropin|\bhgh\b/i;
/** Ids dos cartões feitos no app (os do servidor são `srv:<chave>` e usam o ícone do catálogo). */
type OwnId = Exclude<ForYouId, `srv:${string}`>;

const ICON: Record<OwnId, React.ReactNode> = {
  'caneta-dose': <InjectorPenIcon size={24} />,
  'caneta-peso': <TrendingDownRoundedIcon />,
  alimentacao: <RestaurantRoundedIcon />,
  perguntas: <QuizOutlinedIcon />,
  radar: <WavesRoundedIcon />,
  tendencias: <InsightsRoundedIcon />,
};

const get = async <T,>(path: string): Promise<T | null> => {
  try {
    const r = await fetch(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${token()}` } });
    return r.ok ? ((await r.json()) as T) : null;
  } catch { return null; }
};

interface Glp1Saved { protocol?: { label: string; drug: DrugId; totalMg: number; doseMg: number; howTo: string; startedAt: string; stockSince: string } | null; log?: Array<{ takenAt: string; mg: number }> }

const EXPLORE: Array<{ to: string; label: string; hint: string; icon: React.ReactNode }> = [
  { to: '/evolucao', label: 'Evolução', hint: 'gráficos e tendências', icon: <InsightsRoundedIcon /> },
  { to: '/medicoes', label: 'Corpo', hint: 'peso, sinais, composição', icon: <AccessibilityNewRoundedIcon /> },
  { to: '/diario', label: 'Dia a dia', hint: 'diário e humor', icon: <EditNoteRoundedIcon /> },
];

/** "Explorar": três portas para as famílias de telas do menu enxuto. Borda sutil, sem sombra. */
export function ExploreTiles() {
  const navigate = useNavigate();
  return (
    <Box component="section" aria-label="Explorar" sx={{ mt: 2 }}>
      <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', mb: 1, px: 0.25 }}>
        <Typography component="h2" sx={{ fontFamily: 'Poppins, Inter, sans-serif', fontWeight: 700, fontSize: 17 }}>Explorar</Typography>
        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>mais do que o app faz</Typography>
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 1 }}>
        {EXPLORE.map((e) => (
          <ButtonBase key={e.to} onClick={() => { trackScreen(`/para-voce/explorar`); navigate(e.to); }}
            sx={{ minHeight: 84, borderRadius: '16px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', p: 1.25, display: 'flex', flexDirection: 'column', gap: 0.5, textAlign: 'center', transition: 'transform .15s, background-color .15s', '&:active': { transform: 'scale(.97)' } }}>
            <Box aria-hidden sx={{ color: (t) => (t.palette.mode === 'dark' ? '#5fc9c3' : '#115e59'), display: 'grid', placeItems: 'center' }}>{e.icon}</Box>
            <Typography sx={{ fontWeight: 700, fontSize: 13.5, lineHeight: 1.15 }}>{e.label}</Typography>
            <Typography sx={{ fontSize: 11, color: 'text.secondary', lineHeight: 1.2 }}>{e.hint}</Typography>
          </ButtonBase>
        ))}
      </Box>
    </Box>
  );
}

/** Ícone de um cartão do servidor: o da tela no catálogo; rota fora do catálogo (ex.: enviar exame) usa o relógio. */
function serverIcon(route: string): React.ReactNode {
  const Icon = screenForRoute(route)?.icon;
  return Icon ? <Icon aria-hidden="true" /> : <EventRepeatRoundedIcon />;
}

export function ForYouCards({ pid, abnormal, hasExams, serverItems = [] }: {
  pid: string | null;
  abnormal: number;
  hasExams: boolean;
  /** Ranking "Para você" do servidor (GET /api/preferences/home). Vazio = só os cartões do app. */
  serverItems?: ServerForYouItem[];
}) {
  const navigate = useNavigate();
  const [signals, setSignals] = useState<Pick<ForYouContext, 'treatment' | 'weight' | 'hormone'> | null>(null);
  const [snooze, setSnooze] = useState<Partial<Record<ForYouId, number>>>({});

  useEffect(() => {
    try { setSnooze(JSON.parse(localStorage.getItem(SNOOZE_KEY(pid)) || '{}')); } catch { setSnooze({}); }
    setSignals(null);
    if (!pid) return;
    let alive = true;
    const q = encodeURIComponent(pid);
    Promise.all([
      get<{ data: Glp1Saved | null }>(`/glp1?patientId=${q}`),
      get<Array<{ name?: string }>>(`/medications?patientId=${q}&active=true`),
    ]).then(async ([g, meds]) => {
      try {
      const p = g?.data?.protocol ?? null;
      const log = Array.isArray(g?.data?.log) ? g!.data!.log! : [];
      let treatment: ForYouContext['treatment'] = null;
      let weight: ForYouContext['weight'] = null;
      if (p && p.doseMg > 0) {
        const today = new Date(); today.setHours(0, 0, 0, 0);
        const last = log.map((l) => Date.parse(l.takenAt)).filter(Number.isFinite).sort((a, b) => b - a)[0];
        const next = last ? new Date(last + 7 * DAY) : today; next.setHours(0, 0, 0, 0);
        const used = log.filter((l) => Date.parse(l.takenAt) >= Date.parse(p.stockSince)).reduce((s, l) => s + (Number(l.mg) || 0), 0);
        const total = Math.floor(p.totalMg / p.doseMg + 1e-9);
        treatment = { drugName: DRUGS[p.drug]?.name ?? 'Tratamento', doseMg: p.doseMg, howTo: p.howTo, daysToNext: Math.round((next.getTime() - today.getTime()) / DAY), dosesLeft: Math.max(0, Math.floor((p.totalMg - used) / p.doseMg + 1e-9)), dosesTotal: total };
        const rows = await get<Array<{ measuredAt: string; value: number }>>(`/measurements?patientId=${q}&type=WEIGHT&_start=0&_end=200`);
        const pts = (Array.isArray(rows) ? rows : []).map((m) => ({ at: Date.parse(m.measuredAt), kg: Number(m.value) }));
        const s = weightSummary(pts, Date.parse(p.startedAt));
        weight = { deltaKg: s.deltaKg, fromKg: s.baseline?.kg, toKg: s.latest?.kg, days: s.days, hasAny: pts.length > 0 };
      }
      if (alive) setSignals({ treatment, weight, hormone: (Array.isArray(meds) ? meds : []).some((m) => HORMONE.test(String(m?.name ?? ''))) });
      } catch { if (alive) setSignals({ treatment: null, weight: null, hormone: false }); } // resposta em formato inesperado: segue só com os sinais da Home
    });
    return () => { alive = false; };
  }, [pid]);

  const cards = useMemo<ForYouCard[]>(
    () => (signals ? pickForYou({ ...signals, abnormal, hasExams }, snooze, Date.now(), serverItems) : []),
    [signals, abnormal, hasExams, snooze, serverItems],
  );
  if (!cards.length) return null;

  const open = (c: ForYouCard) => { trackScreen(`/para-voce/${c.id}`); navigate(c.to); };
  // Dispensar: silencia neste aparelho por 30 dias e grava `for-you:<chave>` no servidor (todos os aparelhos).
  const dismiss = (id: ForYouId) => {
    const next = { ...snooze, [id]: Date.now() };
    setSnooze(next);
    try { localStorage.setItem(SNOOZE_KEY(pid), JSON.stringify(next)); } catch { /* sem armazenamento */ }
    void hideForYou(id.startsWith('srv:') ? id.slice(4) : id, pid);
  };

  return (
    <Box component="section" aria-label="Para você" sx={{ mt: 2, mb: 0.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', mb: 1, px: 0.25 }}>
        <Typography component="h2" sx={{ fontFamily: 'Poppins, Inter, sans-serif', fontWeight: 700, fontSize: 17 }}>Para você</Typography>
        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>escolhido pelo seu uso</Typography>
      </Box>
      <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', md: cards.length > 1 ? '1fr 1fr' : '1fr' } }}>
        {cards.map((c, i) => {
          const copper = c.tone === 'copper';
          return (
            <Box key={c.id} sx={{
              position: 'relative', borderRadius: '18px', border: '1px solid',
              borderColor: (t) => (copper ? (t.palette.mode === 'dark' ? 'rgba(212,165,116,.35)' : '#ecd9c2') : (t.palette.mode === 'dark' ? 'rgba(32,178,170,.35)' : '#bfe3df')),
              background: (t) => (t.palette.mode === 'dark'
                ? `linear-gradient(135deg, ${copper ? 'rgba(212,165,116,.12)' : 'rgba(32,178,170,.12)'}, ${t.palette.background.paper} 70%)`
                : `linear-gradient(135deg, ${copper ? '#fbf3ea' : '#e7f6f4'}, #fff 70%)`),
              '@keyframes dxForYouIn': { from: { opacity: 0, transform: 'translateY(8px)' }, to: { opacity: 1, transform: 'none' } },
              animation: `dxForYouIn .35s cubic-bezier(.22,1,.36,1) ${i * 80}ms both`,
              '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
            }}>
              <ButtonBase onClick={() => open(c)} sx={{ width: '100%', textAlign: 'left', borderRadius: '18px', p: 1.75, pr: 5.5, display: 'flex', alignItems: 'center', gap: 1.5, minHeight: 76, transition: 'transform .15s', '&:active': { transform: 'scale(.985)' } }}>
                <Box aria-hidden sx={{ width: 46, height: 46, borderRadius: '14px', flex: 'none', display: 'grid', placeItems: 'center', bgcolor: copper ? 'rgba(212,165,116,.22)' : 'rgba(32,178,170,.18)', color: (t) => (copper ? (t.palette.mode === 'dark' ? '#e6c39c' : '#7a4f1c') : (t.palette.mode === 'dark' ? '#5fc9c3' : '#115e59')) }}>
                  {c.fromServer ? serverIcon(c.to) : ICON[c.id as OwnId]}
                </Box>
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography sx={{ fontFamily: 'Poppins, Inter, sans-serif', fontWeight: 700, fontSize: 15, lineHeight: 1.2 }}>{c.title}</Typography>
                  <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.25, lineHeight: 1.35 }}>{c.text}</Typography>
                  {c.stock && c.stock.total > 0 && c.stock.total <= 16 ? (
                    <Box aria-hidden sx={{ display: 'flex', gap: '4px', mt: 1 }}>
                      {Array.from({ length: c.stock.total }, (_, k) => {
                        const used = k < c.stock!.total - c.stock!.left;
                        return <Box key={k} sx={{ flex: 1, height: 6, borderRadius: '3px', bgcolor: used ? 'action.disabledBackground' : k === c.stock!.total - c.stock!.left ? 'primary.dark' : 'rgba(32,178,170,.45)' }} />;
                      })}
                    </Box>
                  ) : null}
                </Box>
                <ChevronRightRoundedIcon sx={{ color: 'text.secondary', flex: 'none', mt: 1.5 }} />
              </ButtonBase>
              {/* O X fica num Box absoluto: o tema fixa position:relative nos botões e o sx do próprio botão não vencia. */}
              <Box sx={{ position: 'absolute', top: 0, right: 0 }}>
                <IconButton aria-label={`Dispensar: ${c.title}`} onClick={() => dismiss(c.id)} size="small" sx={{ width: 44, height: 44, color: 'text.disabled' }}>
                  <CloseRoundedIcon sx={{ fontSize: 16 }} />
                </IconButton>
              </Box>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}
