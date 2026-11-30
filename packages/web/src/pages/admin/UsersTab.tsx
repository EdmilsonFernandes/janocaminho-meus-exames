import { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Card, CardContent, Typography, Stack, Chip, TextField, IconButton, FormControlLabel, Switch, MenuItem, Select } from '@mui/material';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useNotify } from 'react-admin';
import DeleteIcon from '@mui/icons-material/Delete';
import BlockIcon from '@mui/icons-material/Block';
import LockOpenIcon from '@mui/icons-material/LockOpen';
import LockResetIcon from '@mui/icons-material/LockReset';
import EditIcon from '@mui/icons-material/Edit';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { API_URL, token, photoUrlFor } from '../../config';
import { confirmDialog } from '../../components/ConfirmDialog';
import { U, TabLoader, SectionError, ConfirmDialog, PhotoZoom } from './parts';
import { ListEmpty } from '@/components/reui/list-empty';
import { useTable, type ColumnDef } from '@tanstack/react-table';
import { DataGrid, DataGridContainer, dataGridFeatures } from '@/components/reui/data-grid/data-grid';
import { DataGridTable } from '@/components/reui/data-grid/data-grid-table';
import { DataGridColumnHeader } from '@/components/reui/data-grid/data-grid-column-header';
import { Badge } from '@/components/reui/badge';
import { UserJourney } from './UserJourney';
import { EditUserDialog, toggleBlockUser } from './userActions';
import { SEGMENTS, agoDay, stageLabel } from './journeyModel';
import '../../doctor-v2/tw.css';

const PAGE_SIZE = 15;
const authH = () => ({ Authorization: `Bearer ${token()}` });

const fmtDay = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');
const isPremium = (u: U) => !!u.planExpiresAt && new Date(u.planExpiresAt) > new Date();

/** Campos novos da lista (Usuário 360). Podem faltar com servidor antigo → "—". */
type Row360 = U & { lastActiveDay?: string | null; paywallHits?: number | null; purchased?: boolean | null; stageKey?: string | null };

interface UserActions {
  onOpen: (u: U) => void;
  onEdit: (u: U) => void;
  onToggleBlock: (u: U) => void;
  onResetMfa: (u: U) => void;
  onDelete: (u: U) => void;
}

/** ReUI DataGrid de usuários (desktop): uma linha por conta, ordenável na página carregada;
 *  a paginação/busca continuam no servidor (rodapé). No celular seguem os cards. */
function UsersGrid({ rows, onOpen, onEdit, onToggleBlock, onResetMfa, onDelete }: { rows: U[] } & UserActions) {
  const columns: ColumnDef<any, any>[] = [
    {
      id: 'user', size: 300, accessorFn: (r: U) => (r.name || r.email || '').toLowerCase(),
      header: (c) => <DataGridColumnHeader column={c.column as any} title="Usuário" />,
      cell: (c) => {
        const u = c.row.original as U & { hasPhoto?: boolean; patientId?: string; dependents?: { fullName: string; relationship?: string }[] };
        const photo = u.hasPhoto && u.patientId ? photoUrlFor(u.patientId) : null;
        return (
          <div className={'flex min-w-0 items-center gap-3 ' + (u.blocked ? 'opacity-60' : '')}>
            <PhotoZoom src={photo} caption={<span>{u.name || u.email}</span>}>
              <span className={'grid size-9 shrink-0 place-items-center overflow-hidden rounded-lg bg-primary/10 text-sm font-extrabold text-primary ' + (u.blocked ? 'grayscale' : '')}>
                {photo ? <img src={photo} alt="" loading="lazy" className="size-full object-cover" /> : (u.name || u.email || '?').charAt(0).toUpperCase()}
              </span>
            </PhotoZoom>
            <button type="button" onClick={() => onOpen(u)} className="m-0 min-w-0 cursor-pointer appearance-none border-0 bg-transparent p-0 text-left font-[inherit] text-inherit hover:underline" title="Abrir o Usuário 360">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-[13.5px] font-bold text-foreground underline-offset-2 hover:text-primary hover:underline">{u.name || '—'}</span>
                {u.role === 'ADMIN' && <Badge variant="warning-light" size="xs">Admin</Badge>}
                {u.blocked && <Badge variant="destructive-light" size="xs">Bloqueado</Badge>}
              </div>
              <p className="truncate text-xs text-muted-foreground">{u.email}</p>
              {Array.isArray(u.dependents) && u.dependents.length > 0 && (
                <p className="truncate text-xs text-muted-foreground">
                  Dependentes: {u.dependents.map((d) => d.fullName + (d.relationship ? ' (' + d.relationship + ')' : '')).join(' · ')}
                </p>
              )}
            </button>
          </div>
        );
      },
    },
    {
      id: 'stage', size: 140, accessorFn: (r: Row360) => r.stageKey ?? '',
      header: (c) => <DataGridColumnHeader column={c.column as any} title="Estágio" />,
      cell: (c) => { const k = (c.row.original as Row360).stageKey; return k ? <Badge variant={k === 'paying' || k === 'paid' ? 'success-light' : k === 'paywall_no_buy' || k === 'attempt_no_pay' || k === 'paywall' || k === 'purchaseAttempt' ? 'warning-light' : 'info-light'} size="lg" className="h-auto max-w-[11rem] whitespace-normal py-1 text-left leading-tight">{stageLabel(k)}</Badge> : <span className="text-xs text-muted-foreground">—</span>; },
    },
    {
      id: 'lastActive', size: 110, accessorFn: (r: Row360) => r.lastActiveDay ?? '',
      header: (c) => <DataGridColumnHeader column={c.column as any} title="Último uso" />,
      cell: (c) => <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{agoDay((c.row.original as Row360).lastActiveDay)}</span>,
    },
    {
      id: 'paywall', size: 90, accessorFn: (r: Row360) => r.paywallHits ?? -1,
      header: (c) => <DataGridColumnHeader column={c.column as any} title="Paywall" />,
      cell: (c) => { const n = (c.row.original as Row360).paywallHits; return <span className={'text-[13.5px] font-bold tabular-nums ' + (n ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>{n == null ? '—' : n + '×'}</span>; },
    },
    {
      id: 'purchased', size: 90, accessorFn: (r: Row360) => (r.purchased ? 1 : 0),
      header: (c) => <DataGridColumnHeader column={c.column as any} title="Comprou" />,
      cell: (c) => { const v = (c.row.original as Row360).purchased; return v == null ? <span className="text-xs text-muted-foreground">—</span> : v ? <Badge variant="success-light" size="lg">Sim</Badge> : <span className="text-xs text-muted-foreground">Não</span>; },
    },
    {
      accessorKey: 'credits', size: 90,
      header: (c) => <DataGridColumnHeader column={c.column as any} title="Saldo" />,
      cell: (c) => { const n = Number(c.getValue() ?? 0); return <span className={'text-[13.5px] font-extrabold tabular-nums ' + (n > 0 ? 'text-foreground' : 'text-muted-foreground')}>{n.toLocaleString('pt-BR')}</span>; },
    },
    {
      id: 'plan', size: 120, accessorFn: (r: U) => (isPremium(r) ? 1 : 0),
      header: (c) => <DataGridColumnHeader column={c.column as any} title="Plano" />,
      cell: (c) => {
        const u = c.row.original as U;
        return isPremium(u)
          ? <div><Badge variant="primary-light" size="lg">Premium</Badge><p className="mt-0.5 text-xs text-muted-foreground">até {fmtDay(u.planExpiresAt)}</p></div>
          : <Badge variant="outline" size="lg">Grátis</Badge>;
      },
    },
    {
      id: 'terms', size: 180, accessorFn: (r: any) => (r.termsAcceptedAt ? new Date(r.termsAcceptedAt).getTime() : 0),
      header: (c) => <DataGridColumnHeader column={c.column as any} title="Termos" />,
      cell: (c) => {
        const u = c.row.original as any;
        return u.termsAcceptedAt
          ? <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{u.termsVersion ? u.termsVersion + ' · ' : ''}{fmtDay(u.termsAcceptedAt)}</span>
          : <span className="text-xs text-muted-foreground" title="Aceite anterior ao registro de trilha">sem trilha</span>;
      },
    },
    {
      id: 'createdAt', size: 110, accessorFn: (r: U) => (r.createdAt ? new Date(r.createdAt).getTime() : 0),
      header: (c) => <DataGridColumnHeader column={c.column as any} title="Criado em" />,
      cell: (c) => <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{fmtDay((c.row.original as U).createdAt)}</span>,
    },
    {
      id: 'actions', header: 'Ações', size: 150, enableSorting: false,
      cell: (c) => {
        const u = c.row.original as U & { mfaEnabled?: boolean };
        return (
          <div className="flex items-center gap-0.5">
            <IconButton size="small" onClick={() => onEdit(u)} aria-label={'Editar ' + u.email} title="Editar créditos e plano"><EditIcon fontSize="small" /></IconButton>
            <IconButton size="small" onClick={() => onToggleBlock(u)} aria-label={(u.blocked ? 'Desbloquear ' : 'Bloquear ') + u.email} title={u.blocked ? 'Desbloquear' : 'Bloquear'} sx={{ color: u.blocked ? 'success.main' : 'warning.main' }}>
              {u.blocked ? <LockOpenIcon fontSize="small" /> : <BlockIcon fontSize="small" />}
            </IconButton>
            {u.mfaEnabled && <IconButton size="small" onClick={() => onResetMfa(u)} aria-label={'Resetar MFA de ' + u.email} title="Resetar MFA (ativo)" sx={{ color: 'info.main' }}><LockResetIcon fontSize="small" /></IconButton>}
            {u.role !== 'ADMIN' && <IconButton size="small" color="error" onClick={() => onDelete(u)} aria-label={'Excluir ' + u.email} title="Excluir"><DeleteIcon fontSize="small" /></IconButton>}
          </div>
        );
      },
    },
  ];
  const table = useTable({ features: dataGridFeatures, data: rows as any[], columns, getRowId: (r: any) => r.id });
  return (
    <DataGrid table={table} recordCount={rows.length} tableLayout={{ headerBackground: true, rowBorder: true }}>
      <DataGridContainer><DataGridTable /></DataGridContainer>
    </DataGrid>
  );
}

export const UsersTab = () => {
  const notify = useNotify();
  const navigate = useNavigate();
  // Estado da lista NA URL (busca, página, segmento, ordem, contas de teste) + o usuário aberto:
  // abrir o 360 empilha uma entrada → o "voltar" do navegador devolve à lista como estava.
  const [sp, setSp] = useSearchParams();
  const openUserId = sp.get('user');
  const segment = sp.get('seg') ?? '';
  const sort = sp.get('sort') ?? '';
  const includeTest = sp.get('test') === '1';
  const setParam = useCallback((patch: Record<string, string | null>, push = false) => {
    setSp((prev) => {
      const n = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(patch)) { if (v == null || v === '') n.delete(k); else n.set(k, v); }
      return n;
    }, { replace: !push });
  }, [setSp]);
  const openedHere = useRef(false);
  const openUser = (u: U) => { openedHere.current = true; setParam({ user: u.id }, true); };
  const closeUser = () => {
    if (openedHere.current) { openedHere.current = false; navigate(-1); return; }
    setParam({ user: null }, true);
  };
  const [q, setQ] = useState(sp.get('uq') ?? '');
  const [committedQ, setCommittedQ] = useState(sp.get('uq') ?? '');
  const [page, setPageState] = useState(() => Math.max(1, Number(sp.get('upage')) || 1));
  const setPage = (v: number | ((p: number) => number)) => {
    const next = typeof v === 'function' ? v(page) : v;
    setPageState(next);
    setParam({ upage: next > 1 ? String(next) : null });
  };
  const [data, setData] = useState<{ users: U[]; total: number; hasMore: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const [editUser, setEditUser] = useState<U | null>(null);

  const [delTarget, setDelTarget] = useState<{ id: string; email: string; impact: { patients: number; exams: number; analyses: number } } | null>(null);
  const [delLoading, setDelLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError(false);
    try {
      const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
      if (committedQ) params.set('q', committedQ);
      if (segment) params.set('segment', segment);
      if (sort) params.set('sort', sort);
      if (includeTest) params.set('includeTest', '1');
      const r = await fetch(`${API_URL}/admin/users?${params.toString()}`, { headers: authH() });
      if (r.ok) { const d = await r.json(); setData({ users: d.users ?? [], total: d.total ?? 0, hasMore: !!d.hasMore }); }
      else setError(true);
    } catch { setError(true); }
    setLoading(false);
  }, [page, committedQ, segment, sort, includeTest]);

  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [load]);

  // Debounce da busca: commita após 350ms e volta pra página 1.
  useEffect(() => {
    if (q === committedQ) return;
    const t = setTimeout(() => { setCommittedQ(q); setPageState(1); setParam({ uq: q || null, upage: null }); }, 350);
    return () => clearTimeout(t);
  }, [q, committedQ, setParam]);

  const openEdit = (u: U) => setEditUser(u);
  const openDelete = async (u: U) => {
    try {
      const ir = await fetch(`${API_URL}/admin/users/${u.id}/impact`, { headers: authH() });
      const impact = ir.ok ? await ir.json() : { patients: 0, exams: 0, analyses: 0 };
      setDelTarget({ id: u.id, email: u.email, impact });
    } catch { setDelTarget({ id: u.id, email: u.email, impact: { patients: 0, exams: 0, analyses: 0 } }); }
  };
  const confirmDelete = async () => {
    if (!delTarget) return;
    setDelLoading(true);
    const r = await fetch(`${API_URL}/admin/users/${delTarget.id}`, { method: 'DELETE', headers: authH() });
    setDelLoading(false);
    if (r.ok) { notify('Usuário + documentos excluídos', { type: 'success' }); setDelTarget(null); void load(); }
    else notify('Erro ao excluir', { type: 'error' });
  };

  if (openUserId) return <UserJourney userId={openUserId} onBack={closeUser} />;
  if (loading && !data) return <TabLoader />;
  if (error && !data) return <SectionError message="Não foi possível carregar os usuários." onRetry={() => void load()} />;

  const users = data?.users ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(page * PAGE_SIZE, total);

  const toggleBlock = async (u: U) => { if (await toggleBlockUser(u, notify)) void load(); };

  // Reset MFA — admin desativa o 2FA de um usuário (lockout recovery, sem código TOTP).
  const resetMfa = async (u: U) => {
    if (!(await confirmDialog({ title: `Resetar MFA de ${u.name || u.email}?`, message: 'Desativa a autenticação de 2 fatores. Ele poderá logar só com senha e reconfigurar o MFA.', confirmLabel: 'Resetar MFA', tone: 'primary' }))) return;
    try {
      const r = await fetch(`${API_URL}/admin/users/${u.id}/reset-mfa`, { method: 'POST', headers: authH() });
      if (r.ok) { const d = await r.json(); notify(d.message || 'MFA resetado.', { type: 'success' }); void load(); }
      else { const d = await r.json().catch(() => ({})); notify(d.error || 'Falha', { type: 'error' }); }
    } catch { notify('Falha de conexão.', { type: 'error' }); }
  };

  return (
    <Box>
      <TextField placeholder="Buscar por nome ou e-mail..." value={q} onChange={(e) => setQ(e.target.value)} size="small" fullWidth sx={{ mb: 2, '& .MuiOutlinedInput-root': { borderRadius: '12px' } }} />
      {/* Segmentos = perguntas de negócio (quem estudar). Tocar de novo limpa. */}
      <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 2 }}>
        {SEGMENTS.map((sg) => (
          <Chip key={sg.key} label={sg.label} title={sg.hint} clickable
            color={segment === sg.key ? 'primary' : 'default'} variant={segment === sg.key ? 'filled' : 'outlined'}
            onClick={() => { setPageState(1); setParam({ seg: segment === sg.key ? null : sg.key, upage: null }); }}
            sx={{ height: 36, fontWeight: 700, borderRadius: '999px' }} />
        ))}
        <Box sx={{ flex: 1 }} />
        <Select size="small" value={sort || 'created'} onChange={(e) => { setPageState(1); setParam({ sort: e.target.value === 'created' ? null : String(e.target.value), upage: null }); }}
          sx={{ borderRadius: '10px', minHeight: 40, fontSize: 13 }} aria-label="Ordenar">
          <MenuItem value="created">Mais recentes (cadastro)</MenuItem>
          <MenuItem value="lastActive">Último uso</MenuItem>
          <MenuItem value="paywall">Mais bateu no paywall</MenuItem>
        </Select>
        <FormControlLabel control={<Switch size="small" checked={includeTest} onChange={(e) => { setPageState(1); setParam({ test: e.target.checked ? '1' : null, upage: null }); }} />}
          label={<Typography variant="caption" sx={{ fontWeight: 600 }}>Contas de teste</Typography>} sx={{ ml: 0.5 }} />
      </Stack>
      {error && <Box sx={{ mb: 2 }}><SectionError message="Falha ao atualizar a lista." onRetry={() => void load()} /></Box>}
      {users.length > 0 && (
        <Box className="dx-island" sx={{ display: { xs: 'none', md: 'block' } }}>
          <UsersGrid rows={users} onOpen={openUser} onEdit={openEdit} onToggleBlock={(u) => { void toggleBlock(u); }} onResetMfa={(u) => { void resetMfa(u); }} onDelete={(u) => { void openDelete(u); }} />
        </Box>
      )}
      <Stack spacing={1.5} sx={{ display: { xs: 'flex', md: users.length > 0 ? 'none' : 'flex' } }}>
        {users.map((u, idx) => (
          <Card key={u.id} variant="outlined" sx={{
            borderRadius: '16px',
            boxShadow: '0 1px 2px rgba(0,0,0,.03), 0 2px 8px rgba(0,0,0,.04), 0 8px 20px rgba(0,0,0,.03)',
            transition: 'box-shadow .15s, border-color .15s',
            '&:hover': { borderColor: 'rgba(32,178,170,.3)', boxShadow: '0 2px 4px rgba(32,178,170,.06), 0 8px 24px rgba(32,178,170,.1)' },
            opacity: u.blocked ? 0.6 : 1,
            animation: `userCardIn .3s ease ${idx * 0.04}s both`,
            '@keyframes userCardIn': { from: { opacity: 0, transform: 'translateY(8px)' }, to: { opacity: u.blocked ? 0.6 : 1, transform: 'translateY(0)' } },
          }}>
            <CardContent sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap', py: 1.5, '&:last-child': { pb: 1.5 } }}>
              {/* AVATAR com foto (se tiver) ou inicial colorida — clicável p/ ZOOM */}
              <PhotoZoom
                src={(u as any).hasPhoto && (u as any).patientId ? photoUrlFor((u as any).patientId) : null}
                caption={<span>{u.name || u.email}{u.email ? ` · ${u.email}` : ''}</span>}
              >
                <Box sx={{
                  width: 44, height: 44, borderRadius: '12px', flexShrink: 0,
                  display: 'grid', placeItems: 'center', overflow: 'hidden',
                  bgcolor: 'rgba(32,178,170,.1)', color: '#178f89', fontWeight: 800, fontSize: 17, fontFamily: 'Poppins, sans-serif',
                  ...(u.blocked ? { filter: 'grayscale(1)' } : {}),
                  ...((u as any).hasPhoto ? { position: 'relative' } : {}),
                }}>
                  {(u as any).hasPhoto && (u as any).patientId
                    ? <Box component="img" src={photoUrlFor((u as any).patientId)} alt={u.name || '?'} loading="lazy" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    : (u.name || u.email || '?').charAt(0).toUpperCase()}
                </Box>
              </PhotoZoom>
              <Box role="button" tabIndex={0} aria-label={'Abrir o Usuário 360 de ' + (u.name || u.email)}
                onClick={() => openUser(u)} onKeyDown={(e) => { if (e.key === 'Enter') openUser(u); }}
                sx={{ flex: 1, minWidth: { xs: 120, sm: 180 }, cursor: 'pointer', borderRadius: '10px' }}>
                <Typography component="div" sx={{ fontWeight: 700, fontSize: 15, wordBreak: 'break-word', display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                  {u.name || '—'}
                  {u.role === 'ADMIN' && <Chip size="small" label="ADMIN" color="warning" sx={{ height: 18, fontSize: 12 }} />}
                  {u.blocked && <Chip size="small" label="Bloqueado" color="error" sx={{ height: 18, fontSize: 12 }} />}
                </Typography>
                <Typography variant="caption" color="text.secondary">{u.email}</Typography>
                {/* Usuário 360: estágio · último uso · paywall (campos podem faltar com servidor antigo) */}
                <Typography variant="caption" sx={{ display: 'block', fontSize: 12, color: 'text.secondary', fontWeight: 600 }}>
                  {stageLabel((u as Row360).stageKey)} · {agoDay((u as Row360).lastActiveDay)} · paywall {(u as Row360).paywallHits == null ? '—' : (u as Row360).paywallHits + '×'}{(u as Row360).purchased ? ' · comprou' : ''}
                </Typography>
                {/* 01/10 (dono): trilha de aceite dos termos — auditoria LGPD. Antigos = null. */}
                {(u as any).termsAcceptedAt ? (
                  <Typography variant='caption' sx={{ display: 'block', fontSize: 12, color: 'text.disabled' }}>
                    📜 Termos {(u as any).termsVersion ? (u as any).termsVersion + String.fromCharCode(32) : String.fromCharCode(32)}aceitos em {new Date((u as any).termsAcceptedAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                  </Typography>
                ) : (
                  <Typography variant='caption' sx={{ display: 'block', fontSize: 12, color: 'text.disabled' }}>📜 Aceite dos termos: anterior ao registro de trilha</Typography>
                )}
                {/* 28/09 (dono): data de criação visível — saber QUANDO a conta surgiu. */}
                {(u as any).createdAt && (
                  <Typography variant="caption" sx={{ display: 'block', fontSize: 12, color: 'text.disabled' }}>
                    Criado em {new Date((u as any).createdAt).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })}
                  </Typography>
                )}
                {/* 13/10 (dono): dependentes visíveis no admin — caso "Claiza": dependente
                    invisível na lista = falso mistério de "usuário sumido". */}
                {Array.isArray((u as any).dependents) && (u as any).dependents.length > 0 && (
                  <Typography variant="caption" sx={{ display: 'block', fontSize: 12, color: 'text.secondary', mt: 0.25 }}>
                    👨‍👩‍👧 {(u as any).dependents.map((d: any) => `${d.fullName}${d.relationship ? ` (${d.relationship})` : ''}`).join(' · ')}
                  </Typography>
                )}
              </Box>
              <Box sx={{ textAlign: 'center', minWidth: 56 }}>
                <Typography sx={{ fontWeight: 800, fontSize: 16, fontVariantNumeric: 'tabular-nums', color: u.credits > 0 ? 'success.main' : 'text.disabled' }}>{u.credits}</Typography>
                <Typography variant="caption" color="text.secondary">créditos</Typography>
              </Box>
              <Box>{u.planExpiresAt && new Date(u.planExpiresAt) > new Date()
                ? <Chip size="small" label="💎 Premium" color="primary" sx={{ fontWeight: 700 }} />
                : <Chip size="small" label="Grátis" variant="outlined" />}</Box>
              <Stack direction="row" spacing={0.5}>
                <IconButton size="small" onClick={() => openEdit(u)} title="Editar" sx={{ '&:hover': { color: 'primary.main' } }}><EditIcon fontSize="small" /></IconButton>
                <IconButton size="small" onClick={() => { void toggleBlock(u); }} title={u.blocked ? 'Desbloquear' : 'Bloquear'} sx={{ color: u.blocked ? 'success.main' : 'warning.main', '&:hover': { bgcolor: u.blocked ? 'rgba(5,150,105,.08)' : 'rgba(245,158,11,.08)' } }}>
                  {u.blocked ? <LockOpenIcon fontSize="small" /> : <BlockIcon fontSize="small" />}
                </IconButton>
                {(u as any).mfaEnabled && <IconButton size="small" onClick={() => { void resetMfa(u); }} title="Resetar MFA (ativo)" sx={{ color: 'info.main' }}>
                  <LockResetIcon fontSize="small" />
                </IconButton>}
                {u.role !== 'ADMIN' && <IconButton size="small" color="error" onClick={() => void openDelete(u)} title="Excluir" sx={{ '&:hover': { bgcolor: 'rgba(239,68,68,.08)' } }}><DeleteIcon fontSize="small" /></IconButton>}
              </Stack>
            </CardContent>
          </Card>
        ))}
        {!loading && users.length === 0 && <ListEmpty title="Nenhum usuário encontrado" description="Ajuste a busca." />}
      </Stack>

      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mt: 2 }}>
        <Typography variant="caption" color="text.secondary">{total > 0 ? `${rangeStart}–${rangeEnd} de ${total}` : '—'}</Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <IconButton size="small" disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}><ChevronLeftIcon fontSize="small" /></IconButton>
          <Typography variant="body2">{page}/{totalPages}</Typography>
          <IconButton size="small" disabled={!data?.hasMore || loading} onClick={() => setPage((p) => p + 1)}><ChevronRightIcon fontSize="small" /></IconButton>
        </Stack>
      </Stack>

      {/* EDITAR (compartilhado com o Usuário 360) */}
      <EditUserDialog user={editUser} onClose={() => setEditUser(null)} onSaved={() => { setEditUser(null); void load(); }} notify={notify} />

      {/* CONFIRMAR EXCLUSÃO */}
      <ConfirmDialog
        open={!!delTarget} onClose={() => setDelTarget(null)} onConfirm={() => void confirmDelete()}
        title={delTarget ? `Excluir ${delTarget.email}?` : 'Excluir usuário?'} tone="danger" confirmLabel="Excluir" loading={delLoading}
        desc={delTarget ? `Isso vai apagar DEFINITIVAMENTE:\n• ${delTarget.impact.patients} perfil(is)\n• ${delTarget.impact.exams} exame(s) + PDFs\n• ${delTarget.impact.analyses} análise(s)\n\nNÃO dá pra desfazer.` : ''} />
    </Box>
  );
};
