import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Box, Button, IconButton, Menu, MenuItem, Skeleton, Tooltip, useMediaQuery, useTheme } from '@mui/material';
import { useNotify } from 'react-admin';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import MoreHorizRoundedIcon from '@mui/icons-material/MoreHorizRounded';
import CalendarMonthOutlinedIcon from '@mui/icons-material/CalendarMonthOutlined';
import TimerOutlinedIcon from '@mui/icons-material/TimerOutlined';
import RepeatRoundedIcon from '@mui/icons-material/RepeatRounded';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import TollOutlinedIcon from '@mui/icons-material/TollOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import ShoppingCartOutlinedIcon from '@mui/icons-material/ShoppingCartOutlined';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import { API_URL, token } from '../../config';
import { Frame, FramePanel } from '@/components/reui/frame';
import { Badge } from '@/components/reui/badge';
import { IconTile } from '@/components/reui/icon-tile';
import { Alert, AlertDescription, AlertTitle } from '@/components/reui/alert';
import { Timeline, TimelineContent, TimelineDate, TimelineHeader, TimelineIndicator, TimelineItem, TimelineSeparator, TimelineTitle } from '@/components/reui/timeline';
import { ListEmpty } from '@/components/reui/list-empty';
import { screenLabel } from './screenLabels';
import { EditUserDialog, toggleBlockUser } from './userActions';
import { agoDay, exitScreens, fmtDuration, funnelProgress, sessionMs, type JourneyDay, type JourneyPage, type JourneySession, type UserSummary } from './journeyModel';
import '../../doctor-v2/tw.css';

/**
 * Usuário 360 (admin, 30/11/26): tudo o que UMA conta fez — funil pessoal, onde travou
 * (paywall/compra/última tela antes de sair) e a jornada por dia com tempo em cada tela.
 * Objetivo de negócio: entender por que a pessoa não paga. Dado não medido = "—", nunca zero.
 */

const authH = () => ({ Authorization: `Bearer ${token()}` });
const fmtDate = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—');
const fmtTime = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
const fmtDayLong = (day: string) => new Date(day + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' });
const brl = (v: number | null | undefined) => (v == null ? '' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const PURCHASE_STATUS: Record<string, string> = { PENDING: 'pendente', ACTIVE: 'aprovada', APPROVED: 'aprovada', PAID: 'paga', CANCELLED: 'cancelada', CANCELED: 'cancelada', EXPIRED: 'expirou', FAILED: 'falhou' };

/* ── blocos pequenos ─────────────────────────────────────────────────────────── */

const FEATURE_LABEL: Record<string, string> = {
  SUMMARY: 'Resumo de IA', AUDIO_SUMMARY: 'Resumo em áudio', CONSOLIDATED: 'Panorama completo', CHAT: 'Chat com IA', UPLOAD: 'Envio de exame',
  ANALYSIS: 'Análise de IA', DOCTOR_QUESTION: 'Pergunta ao médico', DOCTOR_SHARE: 'Compartilhar com médico', MEDICATION: 'Remédios',
  RISK: 'Score de risco', BODY_COMPOSITION: 'Composição corporal', FOOD_SUMMARY: 'Alimentação e exames',
};
const featureLabel = (k: string) => FEATURE_LABEL[k] ?? k.toLowerCase().replace(/_/g, ' ');

function Kpi({ icon, label, value, hint, notMeasured }: { icon: ReactNode; label: string; value: ReactNode; hint?: ReactNode; notMeasured?: boolean }) {
  const body = (
    <div className="flex min-w-[150px] snap-start items-start gap-3 rounded-xl border border-border bg-card p-3 md:min-w-0">
      <IconTile variant="outline" size="sm">{icon}</IconTile>
      <div className="min-w-0">
        <p className="truncate text-xs font-medium text-muted-foreground">{label}</p>
        <p className="text-lg font-extrabold tabular-nums text-foreground">{notMeasured ? '—' : value}</p>
        {hint && <p className="truncate text-[11px] text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
  return notMeasured ? <Tooltip title="Ainda não medimos — começa a contar com a medição de tempo por tela.">{body}</Tooltip> : body;
}

function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-heading text-sm font-extrabold uppercase tracking-wider text-muted-foreground">{children}</h3>
      {aside}
    </div>
  );
}

/** Uma sessão: barras proporcionais ao tempo em cada tela; a última leva "→ saiu". */
function SessionBars({ s }: { s: JourneySession }) {
  const total = sessionMs(s);
  const max = Math.max(1, ...s.screens.map((x) => x.ms || 0));
  return (
    <div className="rounded-lg border border-border/70 p-2.5">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground tabular-nums">{fmtTime(s.start)}–{fmtTime(s.end)}</span>
        <span>· {s.screens.length} {s.screens.length === 1 ? 'tela' : 'telas'} · {fmtDuration(total)}</span>
        {s.platform && <Badge variant="outline" size="xs">{s.platform === 'android' ? 'Android' : s.platform === 'ios' ? 'iPhone' : 'Web'}</Badge>}
      </div>
      <ol className="m-0 list-none p-0 space-y-1">
        {s.screens.map((x, i) => {
          const last = i === s.screens.length - 1;
          return (
            <Tooltip key={i} title={`${fmtTime(x.at)} · ${x.screen}`} placement="top-start">
              <li className="grid grid-cols-[minmax(0,9.5rem)_1fr_auto] items-center gap-2 text-xs sm:grid-cols-[minmax(0,12rem)_1fr_auto]">
                <span className="truncate font-medium text-foreground">{screenLabel(x.screen)}</span>
                <span className="h-2 rounded-full bg-muted">
                  <span className={'block h-2 rounded-full ' + (last ? 'bg-amber-500/80' : 'bg-primary/70')} style={{ width: `${Math.max(4, Math.round(((x.ms || 0) / max) * 100))}%` }} />
                </span>
                <span className="whitespace-nowrap tabular-nums text-muted-foreground">
                  {fmtDuration(x.ms)}{last && <span className="ml-1 font-semibold text-amber-700 dark:text-amber-400">→ saiu</span>}
                </span>
              </li>
            </Tooltip>
          );
        })}
      </ol>
    </div>
  );
}

function DayBlock({ d, defaultOpen }: { d: JourneyDay; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const measured = d.sessions.length > 0;
  const total = d.sessions.reduce((a, s) => a + sessionMs(s), 0);
  // sessões e eventos intercalados por horário
  const items = useMemo(() => {
    const arr: { at: number; node: ReactNode }[] = [];
    d.sessions.forEach((s) => arr.push({ at: Date.parse(s.start), node: <SessionBars key={'s' + s.sessionId} s={s} /> }));
    d.events.forEach((e, i) => arr.push({
      at: Date.parse(e.at),
      node: (
        <div key={'e' + i} className="flex items-start gap-2 px-1 text-xs">
          <span className="w-10 shrink-0 tabular-nums text-muted-foreground">{fmtTime(e.at)}</span>
          <span className="mt-1 size-1.5 shrink-0 rounded-full bg-primary" />
          <span className="text-foreground">{e.label}</span>
        </div>
      ),
    }));
    return arr.sort((a, b) => a.at - b.at);
  }, [d]);
  return (
    <li className="rounded-xl border border-border bg-card">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="m-0 flex min-h-11 w-full cursor-pointer appearance-none items-center gap-2 rounded-xl border-0 bg-transparent px-3 py-2 text-left font-[inherit]">
        <ExpandMoreRoundedIcon sx={{ fontSize: 20, transition: 'transform .15s', transform: open ? 'none' : 'rotate(-90deg)', color: 'text.secondary' }} />
        <span className="text-sm font-bold capitalize text-foreground">{fmtDayLong(d.day)}</span>
        <span className="text-xs text-muted-foreground">
          {measured
            ? `· ${d.sessions.length} ${d.sessions.length === 1 ? 'sessão' : 'sessões'} · ${fmtDuration(total)}`
            : `· ${d.screenCounts.reduce((a, x) => a + x.views, 0)} aberturas de tela`}
          {d.events.length > 0 && ` · ${d.events.length} ${d.events.length === 1 ? 'ação' : 'ações'}`}
        </span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-border/70 px-3 py-3">
          {items.map((x) => x.node)}
          {!measured && d.screenCounts.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {d.screenCounts.map((c) => <Badge key={c.screen} variant="outline" size="sm" title={c.screen}>{screenLabel(c.screen)} ×{c.views}</Badge>)}
            </div>
          )}
          {items.length === 0 && d.screenCounts.length === 0 && <p className="text-xs text-muted-foreground">Sem registro neste dia.</p>}
        </div>
      )}
    </li>
  );
}

/* ── página ──────────────────────────────────────────────────────────────────── */

export function UserJourney({ userId, onBack }: { userId: string; onBack: () => void }) {
  const notify = useNotify();
  const theme = useTheme();
  const isDesktop = useMediaQuery(theme.breakpoints.up('md'));
  const [summary, setSummary] = useState<UserSummary | null>(null);
  const [sumErr, setSumErr] = useState(false);
  const [days, setDays] = useState<JourneyDay[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loadingDays, setLoadingDays] = useState(true);
  const [dayErr, setDayErr] = useState(false);
  const [menuEl, setMenuEl] = useState<HTMLElement | null>(null);
  const [editing, setEditing] = useState(false);

  const loadSummary = useCallback(async () => {
    setSumErr(false);
    try {
      const r = await fetch(`${API_URL}/admin/users/${userId}/summary`, { headers: authH() });
      if (!r.ok) throw new Error(String(r.status));
      setSummary(await r.json());
    } catch { setSumErr(true); }
  }, [userId]);

  const loadDays = useCallback(async (before?: string | null) => {
    setLoadingDays(true); setDayErr(false);
    try {
      const q = new URLSearchParams({ days: '7', ...(before ? { before } : {}) });
      const r = await fetch(`${API_URL}/admin/users/${userId}/journey?${q}`, { headers: authH() });
      if (!r.ok) throw new Error(String(r.status));
      const page: JourneyPage = await r.json();
      setDays((prev) => (before ? [...prev, ...(page.days ?? [])] : page.days ?? []));
      setNextBefore(page.nextBefore ?? null);
    } catch { setDayErr(true); }
    setLoadingDays(false);
  }, [userId]);

  useEffect(() => { setSummary(null); setDays([]); void loadSummary(); void loadDays(null); }, [loadSummary, loadDays]);

  const exits = useMemo(() => exitScreens(days), [days]);

  const p = summary?.profile;
  const premium = !!p?.planExpiresAt && new Date(p.planExpiresAt) > new Date();
  const funnel = summary?.funnel ?? [];
  const { reached, stoppedAt } = funnelProgress(funnel);
  const paywallTotal = summary?.monetization.paywall.reduce((a, x) => a + x.count, 0) ?? 0;
  const measuredSince = summary?.measuredSince ?? null;

  const blockToggle = async () => {
    if (!p) return;
    if (await toggleBlockUser({ id: p.id, email: p.email, name: p.name, credits: p.credits, blocked: p.blocked }, notify)) void loadSummary();
  };

  const actions = (
    <>
      {isDesktop ? (
        <div className="flex gap-2">
          <Button size="small" variant="outlined" onClick={() => setEditing(true)} disabled={!p} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 700, minHeight: 40 }}>Créditos e plano</Button>
          <Button size="small" variant="outlined" color={p?.blocked ? 'success' : 'warning'} onClick={() => void blockToggle()} disabled={!p} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 700, minHeight: 40 }}>
            {p?.blocked ? 'Desbloquear' : 'Bloquear'}
          </Button>
        </div>
      ) : (
        <>
          <IconButton aria-label="Ações da conta" onClick={(e) => setMenuEl(e.currentTarget)} sx={{ width: 44, height: 44 }}><MoreHorizRoundedIcon /></IconButton>
          <Menu anchorEl={menuEl} open={!!menuEl} onClose={() => setMenuEl(null)}>
            <MenuItem onClick={() => { setMenuEl(null); setEditing(true); }}>Créditos e plano</MenuItem>
            <MenuItem onClick={() => { setMenuEl(null); void blockToggle(); }}>{p?.blocked ? 'Desbloquear' : 'Bloquear'}</MenuItem>
          </Menu>
        </>
      )}
    </>
  );

  return (
    <Box className="dx-island" sx={{ pb: { xs: 10, md: 4 } }}>
      <div className="space-y-4">
        {/* CABEÇALHO */}
        <div className="flex items-start gap-2">
          <IconButton onClick={onBack} aria-label="Voltar para a lista de usuários" sx={{ width: 44, height: 44, flexShrink: 0 }}><ArrowBackRoundedIcon /></IconButton>
          {p ? (
            <div className="flex min-w-0 flex-1 flex-wrap items-start gap-3">
              <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-primary/10 text-lg font-extrabold text-primary">{(p.name || p.email || '?').charAt(0).toUpperCase()}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h2 className="truncate font-heading text-lg font-extrabold text-foreground">{p.name || '—'}</h2>
                  {premium ? <Badge variant="primary-light" size="sm">Premium até {fmtDate(p.planExpiresAt)}</Badge> : <Badge variant="outline" size="sm">Grátis</Badge>}
                  <Badge variant={p.credits > 0 ? 'success-light' : 'warning-light'} size="sm">saldo {p.credits.toLocaleString('pt-BR')} cr</Badge>
                  {summary?.stage && <Badge variant="info-light" size="sm" className="h-auto max-w-full whitespace-normal py-0.5 text-left leading-tight">Estágio: {summary.stage.label}</Badge>}
                  {p.blocked && <Badge variant="destructive-light" size="sm">Bloqueado</Badge>}
                  {p.isTest && <Badge variant="outline" size="sm">Conta de teste</Badge>}
                </div>
                <p className="truncate text-xs text-muted-foreground">{p.email}{p.emailVerified ? '' : ' · e-mail não verificado'}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Cadastro {fmtDate(p.createdAt)} · último uso {agoDay(p.lastActiveDay)}
                  {p.acquisitionSource ? ` · origem: ${p.acquisitionSource}` : ' · origem não informada'}
                  {p.platform ? ` · ${p.platform}` : ''}
                </p>
              </div>
              <div className="shrink-0">{actions}</div>
            </div>
          ) : sumErr ? (
            <div className="flex-1"><Alert variant="destructive"><AlertTitle>Não foi possível carregar a conta.</AlertTitle><AlertDescription><button type="button" className="cursor-pointer appearance-none border-0 bg-transparent p-0 font-[inherit] text-inherit underline" onClick={() => void loadSummary()}>Tentar de novo</button></AlertDescription></Alert></div>
          ) : (
            <div className="flex-1"><Skeleton variant="rounded" height={64} sx={{ borderRadius: '12px' }} /></div>
          )}
        </div>

        {/* MEDIÇÃO: honestidade sobre o que ainda não existe */}
        {summary && (
          <div className="flex items-start gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            <InfoOutlinedIcon sx={{ fontSize: 16, mt: '1px' }} />
            <span>
              {measuredSince
                ? <>Tempo por tela gravado desde <b className="text-foreground">{fmtDate(measuredSince)}</b> (app 647+ / web atual). Antes disso: só as telas abertas por dia.</>
                : <>Tempo por tela ainda não foi gravado para esta conta (começa com o app 647+ / web atual). Abaixo: telas abertas por dia.</>}
            </span>
          </div>
        )}

        {/* KPIs */}
        {summary ? (
          <div className="-mx-1 flex snap-x snap-mandatory gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] md:mx-0 md:grid md:grid-cols-4 md:overflow-visible md:px-0">
            <Kpi icon={<CalendarMonthOutlinedIcon />} label="Dias ativos (30 d)" value={summary.kpis.activeDays30} hint="de 30" />
            <Kpi icon={<RepeatRoundedIcon />} label="Sessões (30 d)" value={summary.kpis.sessions30} notMeasured={summary.kpis.sessions30 == null} />
            <Kpi icon={<TimerOutlinedIcon />} label="Sessão média" value={fmtDuration(summary.kpis.avgSessionMs)} notMeasured={summary.kpis.avgSessionMs == null} />
            <Kpi icon={<DescriptionOutlinedIcon />} label="Exames" value={summary.kpis.exams} />
            <Kpi icon={<AutoAwesomeOutlinedIcon />} label="Usos de IA" value={summary.kpis.aiUses} />
            <Kpi icon={<TollOutlinedIcon />} label="Créditos gastos" value={summary.kpis.creditsSpent} hint={`ganhou ${summary.kpis.creditsEarned}`} />
            <Kpi icon={<LockOutlinedIcon />} label="Bateu no paywall" value={`${paywallTotal}×`} />
            <Kpi icon={<ShoppingCartOutlinedIcon />} label="Tentativas de compra" value={summary.monetization.purchases.length} hint={summary.monetization.payments.length ? `${summary.monetization.payments.length} paga(s)` : 'nenhuma paga'} />
          </div>
        ) : !sumErr && <Skeleton variant="rounded" height={84} sx={{ borderRadius: '12px' }} />}

        {/* FUNIL PESSOAL */}
        {summary && funnel.length > 0 && (
          <Frame variant="default">
            <FramePanel className="p-4">
              <SectionTitle aside={summary.kpis.topScreen ? <span className="text-xs text-muted-foreground">Tela mais usada: <b className="text-foreground">{screenLabel(summary.kpis.topScreen)}</b></span> : undefined}>Funil desta pessoa</SectionTitle>
              <Timeline value={reached + 1} orientation={isDesktop ? 'horizontal' : 'vertical'} className={isDesktop ? 'gap-2' : ''}>
                {funnel.map((f, i) => {
                  const done = !!f.at;
                  const stopped = stoppedAt === i;
                  return (
                    <TimelineItem key={f.key} step={i + 1} className={isDesktop ? 'min-w-0' : ''}>
                      <TimelineHeader className={isDesktop ? 'flex-col items-start gap-0.5' : ''}>
                        <TimelineSeparator className={isDesktop ? 'absolute left-7 right-1 top-3 h-px' : ''} />
                        <TimelineIndicator className={done ? 'border-primary bg-primary text-white' : stopped ? 'border-amber-500 bg-amber-50 text-amber-700 dark:bg-amber-500/15' : 'border-border bg-muted'}>
                          {done ? <span className="text-[11px] font-black">✓</span> : <span className={'size-1.5 rounded-full ' + (stopped ? 'bg-amber-500' : 'bg-muted-foreground/40')} />}
                        </TimelineIndicator>
                        <TimelineTitle className={'text-xs ' + (done ? '' : 'text-muted-foreground')}>{f.label}</TimelineTitle>
                        <TimelineDate>{done ? fmtDate(f.at) : stopped ? <span className="font-semibold text-amber-700 dark:text-amber-400">parou aqui</span> : '—'}</TimelineDate>
                      </TimelineHeader>
                    </TimelineItem>
                  );
                })}
              </Timeline>
            </FramePanel>
          </Frame>
        )}

        {/* ONDE TRAVOU + JORNADA */}
        <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_1fr]">
          <div className="space-y-3">
            {summary && (
              <Alert variant="warning">
                <WarningAmberRoundedIcon />
                <AlertTitle>Onde travou</AlertTitle>
                <AlertDescription>
                  <ul className="m-0 list-none p-0 mt-1 space-y-1.5 text-xs">
                    <li>
                      <b>Saiu do app em:</b>{' '}
                      {exits.length
                        ? exits.slice(0, 3).map((x) => `${screenLabel(x.screen)} (${x.count}×)`).join(' · ')
                        : measuredSince ? 'sem sessões no período carregado' : 'ainda não medimos'}
                    </li>
                    <li>
                      <b>Paywall:</b>{' '}
                      {summary.monetization.paywall.length
                        ? summary.monetization.paywall.map((x) => `${featureLabel(x.feature)} ${x.count}× (últ. ${fmtDate(x.lastAt)})`).join(' · ')
                        : 'nunca bateu em falta de crédito'}
                    </li>
                    {summary.monetization.daysSinceLastPaywallWithoutPurchase != null && (
                      <li><b>{summary.monetization.daysSinceLastPaywallWithoutPurchase} {summary.monetization.daysSinceLastPaywallWithoutPurchase === 1 ? 'dia' : 'dias'}</b> desde o último bloqueio, sem compra</li>
                    )}
                    <li>
                      <b>Compras:</b>{' '}
                      {summary.monetization.purchases.length
                        ? summary.monetization.purchases.slice(0, 4).map((x) => `${fmtDate(x.createdAt)} ${PURCHASE_STATUS[x.status] ?? x.status.toLowerCase()}${x.plan ? ` (${x.plan})` : ''}${x.amount != null ? ` ${brl(x.amount)}` : ''}`).join(' · ')
                        : 'nenhuma tentativa'}
                    </li>
                    {summary.monetization.payments.length > 0 && (
                      <li><b>Pagou:</b> {summary.monetization.payments.map((x) => `${fmtDate(x.paidAt)} ${brl(x.amount)}${x.refundedAt ? ' (estornado)' : ''}`).join(' · ')}</li>
                    )}
                  </ul>
                </AlertDescription>
              </Alert>
            )}
          </div>

          <div>
            <SectionTitle>Jornada</SectionTitle>
            {dayErr && days.length === 0 ? (
              <Alert variant="destructive"><AlertTitle>Não foi possível carregar a jornada.</AlertTitle><AlertDescription><button type="button" className="cursor-pointer appearance-none border-0 bg-transparent p-0 font-[inherit] text-inherit underline" onClick={() => void loadDays(null)}>Tentar de novo</button></AlertDescription></Alert>
            ) : loadingDays && days.length === 0 ? (
              <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} variant="rounded" height={48} sx={{ borderRadius: '12px' }} />)}</div>
            ) : days.length === 0 ? (
              <ListEmpty title="Sem atividade registrada" description="Nenhuma tela aberta ou ação nos últimos dias carregados." />
            ) : (
              <ul className="m-0 list-none p-0 space-y-2">
                {days.map((d, i) => <DayBlock key={d.day} d={d} defaultOpen={i === 0} />)}
              </ul>
            )}
            {nextBefore && (
              <div className="mt-3 flex justify-center">
                <Button onClick={() => void loadDays(nextBefore)} disabled={loadingDays} variant="outlined" sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 700, minHeight: 44 }}>
                  {loadingDays ? 'Carregando…' : 'Carregar dias anteriores'}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>

      <EditUserDialog
        user={editing && p ? { id: p.id, name: p.name, email: p.email, credits: p.credits, planExpiresAt: p.planExpiresAt } : null}
        onClose={() => setEditing(false)}
        onSaved={() => { setEditing(false); void loadSummary(); }}
        notify={notify}
      />
    </Box>
  );
}
