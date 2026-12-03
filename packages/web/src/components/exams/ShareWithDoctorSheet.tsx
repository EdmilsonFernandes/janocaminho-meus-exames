/**
 * "Compartilhar com médico" NA TELA DO EXAME (evolução 03/12/26 — frente EXAM).
 *
 * Atrito 4 do inventário de navegação: o momento em que a pessoa pensa "quero mandar este exame
 * pro meu médico" é enquanto olha o exame — e ali só havia "baixar PDF". Este bottom sheet (ReUI)
 * lista os médicos dela com o estado DESTE exame e libera o exame em 1 toque:
 *
 *   - "Já tem acesso a este exame" — compartilhamento ativo, escopo de exames, recorte aberto ou já com ele.
 *   - "Liberar este exame" — quando o recorte do compartilhamento não inclui este exame
 *     (POST /doctor-shares/:id/exams), quando o médico vê outros dados mas nenhum exame
 *     (PATCH /doctor-shares/:id, grátis) ou quando só está salvo na lista, sem compartilhamento
 *     (POST /doctor-shares com escopo de exames e só este exame — pode custar créditos).
 *   - Compartilhamento revogado ou expirado NÃO é reativado aqui (daria acesso mais amplo que
 *     "este exame"): a pessoa vai para Meus médicos.
 *   - "Adicionar médico" → /medicos.
 *
 * Fonte: GET /api/my-doctors (vínculos + shares). 402 mostra a mensagem do servidor sem travar a
 * tela; falha de rede vira mensagem amigável + "Tentar de novo". As regras são funções puras
 * (testáveis); o sheet só busca e desenha.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Skeleton, Stack, Typography } from '@mui/material';
import LocalHospitalOutlinedIcon from '@mui/icons-material/LocalHospitalOutlined';
import MedicalServicesIcon from '@mui/icons-material/MedicalServices';
import PersonAddIcon from '@mui/icons-material/PersonAdd';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import type { BadgeProps } from '@/components/reui/badge';
import { SettingRow, type ReuiTone } from '@/components/reui/patterns';
import { useReuiThemeSync } from '@/components/reui/useReuiThemeSync';
import { SecondaryButton } from '../SecondaryButton';
import { API_URL, token } from '../../config';
import { fmtDateShort } from '../../utils/format';
import { snackbar } from '../ConfirmDialog';

// ── fatos (puros) ─────────────────────────────────────────────────────────────

/** O pedaço do DoctorShare que decide o acesso a um exame (portal: escopo 'exams' + recorte examIds). */
export interface ShareLike {
  id: string;
  scopes: string[];
  examIds: string[];
  state: 'active' | 'expired' | 'revoked';
  expiresAt?: string | null;
  revokedAt?: string | null;
}

export interface DoctorLike {
  id: string;
  name: string;
  crm?: string | null;
  crmUf?: string | null;
  specialty?: string | null;
}

/** Item de GET /api/my-doctors (vínculo com ou sem share; share órfão legado vem com linked=false). */
export interface MyDoctorItem {
  id?: string | null;
  patientId?: string | null;
  doctor?: DoctorLike | null;
  share?: ShareLike | null;
}

export type ExamAccessState = 'has-access' | 'grant-restricted' | 'grant-scope' | 'link-only' | 'paused';

/** Estado deste exame para um médico, a partir do compartilhamento dele. */
export function examAccessState(share: ShareLike | null | undefined, examId: string): ExamAccessState {
  if (!share) return 'link-only'; // salvo em Meus médicos, sem compartilhamento (§1: vínculo não dá acesso)
  if (share.state !== 'active') return 'paused';
  const scopes = Array.isArray(share.scopes) ? share.scopes : [];
  const examIds = Array.isArray(share.examIds) ? share.examIds : [];
  if (!scopes.includes('exams')) return 'grant-scope';
  return examIds.length === 0 || examIds.includes(examId) ? 'has-access' : 'grant-restricted';
}

export interface DoctorRow {
  key: string;
  doctorId: string;
  name: string;
  specialty: string | null;
  crm: string | null;
  crmUf: string | null;
  state: ExamAccessState;
  shareId: string | null;
  scopes: string[];
  examIds: string[];
  expiresAt: string | null;
  revokedAt: string | null;
}

function isMyDoctorItem(x: unknown): x is MyDoctorItem {
  if (!x || typeof x !== 'object') return false;
  const d = (x as { doctor?: unknown }).doctor;
  return !!d && typeof d === 'object' && typeof (d as { id?: unknown }).id === 'string' && typeof (d as { name?: unknown }).name === 'string';
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);

/** Médicos do paciente deste exame, um por médico, com o estado do exame. Só quem tem médico entra. */
export function buildDoctorRows(items: MyDoctorItem[], p: { examId: string; patientId: string }): DoctorRow[] {
  const byDoctor = new Map<string, DoctorRow>();
  for (const it of items) {
    if (!isMyDoctorItem(it)) continue;
    if (p.patientId && it.patientId && it.patientId !== p.patientId) continue; // médico de outro dependente
    const d = it.doctor as DoctorLike;
    const share = it.share && typeof it.share.id === 'string' ? it.share : null;
    const prev = byDoctor.get(d.id);
    if (prev && prev.shareId && !share) continue; // vínculo + share órfão do mesmo médico: fica o que tem share
    byDoctor.set(d.id, {
      key: d.id,
      doctorId: d.id,
      name: d.name,
      specialty: str(d.specialty),
      crm: str(d.crm),
      crmUf: str(d.crmUf),
      state: examAccessState(share, p.examId),
      shareId: share?.id ?? null,
      scopes: strList(share?.scopes),
      examIds: strList(share?.examIds),
      expiresAt: str(share?.expiresAt),
      revokedAt: str(share?.revokedAt),
    });
  }
  return [...byDoctor.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

/** Depois de liberar, a linha vira "já tem acesso" na hora (antes da recarga do servidor). */
export function grantedRow(row: DoctorRow, examId: string): DoctorRow {
  return { ...row, state: 'has-access', scopes: [...new Set([...row.scopes, 'exams'])], examIds: [...new Set([...row.examIds, examId])] };
}

export const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name;

export interface AccessText {
  badge?: string;
  badgeVariant?: NonNullable<BadgeProps['variant']>;
  tone: ReuiTone;
  /** O que o médico enxerga hoje, em uma linha. */
  line: string;
  action: 'grant' | 'manage' | 'none';
  actionLabel?: string;
}

export function accessText(row: Pick<DoctorRow, 'state' | 'expiresAt' | 'revokedAt'>): AccessText {
  switch (row.state) {
    case 'has-access':
      return { badge: 'Já tem acesso a este exame', badgeVariant: 'success-light', tone: 'success', line: 'Enxerga este exame no portal dele.', action: 'none' };
    case 'grant-restricted':
      return { tone: 'primary', line: 'Vê só alguns exames seus — este ainda não.', action: 'grant', actionLabel: 'Liberar este exame' };
    case 'grant-scope':
      return { tone: 'primary', line: 'Vê outros dados seus, mas nenhum exame.', action: 'grant', actionLabel: 'Liberar este exame' };
    case 'paused':
      return row.revokedAt
        ? { tone: 'muted', line: 'Você revogou o acesso a este médico.', action: 'manage', actionLabel: 'Ver em Meus médicos' }
        : row.expiresAt
          ? { tone: 'muted', line: `O acesso expirou em ${fmtDateShort(row.expiresAt)}.`, action: 'manage', actionLabel: 'Ver em Meus médicos' }
          : { tone: 'muted', line: 'O acesso está pausado.', action: 'manage', actionLabel: 'Ver em Meus médicos' };
    default:
      return { tone: 'primary', line: 'Está na sua lista, mas não vê nenhum dado seu.', action: 'grant', actionLabel: 'Liberar este exame' };
  }
}

/** "116739-SP" → { crm: "116739", uf: "SP" }; sem sufixo, usa o crmUf do cadastro. */
export function splitCrm(crm: string | null | undefined, crmUf: string | null | undefined): { crm: string; uf: string } {
  const raw = String(crm ?? '').trim();
  const m = raw.match(/^(.*?)-([A-Za-z]{2})$/);
  if (m) return { crm: m[1].replace(/\D/g, ''), uf: m[2].toUpperCase() };
  return { crm: raw.replace(/\D/g, ''), uf: String(crmUf ?? '').trim().toUpperCase() };
}

export type LoadResult = { ok: true; rows: DoctorRow[] } | { ok: false; kind: 'network' | 'error' };

/** GET /api/my-doctors → linhas do sheet. Nunca lança. */
export async function loadDoctorRows(p: { examId: string; patientId: string }, fetchFn: typeof fetch = fetch): Promise<LoadResult> {
  let r: Response;
  try {
    r = await fetchFn(`${API_URL}/my-doctors`, { headers: { Authorization: `Bearer ${token()}` } });
  } catch {
    return { ok: false, kind: 'network' };
  }
  if (!r.ok) return { ok: false, kind: 'error' };
  const d = (await r.json().catch(() => null)) as { items?: unknown } | null;
  const items = Array.isArray(d?.items) ? (d as { items: unknown[] }).items : [];
  return { ok: true, rows: buildDoctorRows(items.filter(isMyDoctorItem), p) };
}

export type GrantResult =
  | { ok: true }
  | { ok: false; kind: 'credits'; message: string }
  | { ok: false; kind: 'paused'; message: string }
  | { ok: false; kind: 'error'; message: string }
  | { ok: false; kind: 'network' };

const msg = (v: unknown): string => (typeof v === 'string' && v.trim() ? v.trim() : '');

/** Libera ESTE exame para o médico, pelo caminho que o estado dele permite. Nunca lança. */
export async function grantExamAccess(row: DoctorRow, p: { examId: string; patientId: string }, fetchFn: typeof fetch = fetch): Promise<GrantResult> {
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` };
  let url: string;
  let method: string;
  let body: unknown;
  if (row.state === 'link-only') {
    const { crm, uf } = splitCrm(row.crm, row.crmUf);
    if (!crm || !uf || !row.name) return { ok: false, kind: 'error', message: 'Faltam dados do médico para liberar. Abra Meus médicos.' };
    url = `${API_URL}/doctor-shares`; method = 'POST';
    body = { doctorCrm: crm, doctorUf: uf, doctorName: row.name, scopes: ['exams'], patientId: p.patientId, examIds: [p.examId] };
  } else if (row.state === 'grant-restricted') {
    url = `${API_URL}/doctor-shares/${encodeURIComponent(row.shareId ?? '')}/exams`; method = 'POST';
    body = { examId: p.examId };
  } else if (row.state === 'grant-scope') {
    url = `${API_URL}/doctor-shares/${encodeURIComponent(row.shareId ?? '')}`; method = 'PATCH';
    body = { scopes: [...new Set([...row.scopes, 'exams'])], examIds: row.examIds.length ? [...new Set([...row.examIds, p.examId])] : [p.examId] };
  } else {
    return { ok: false, kind: 'error', message: 'Este médico já tem acesso a este exame.' };
  }
  let r: Response;
  try {
    r = await fetchFn(url, { method, headers, body: JSON.stringify(body) });
  } catch {
    return { ok: false, kind: 'network' };
  }
  if (r.ok) return { ok: true };
  const d = (await r.json().catch(() => ({}))) as { error?: unknown; message?: unknown };
  if (r.status === 402) return { ok: false, kind: 'credits', message: msg(d.message) || msg(d.error) || 'Créditos insuficientes.' };
  if (r.status === 409) return { ok: false, kind: 'paused', message: msg(d.error) || 'Este compartilhamento está pausado. Reative em Meus médicos.' };
  return { ok: false, kind: 'error', message: msg(d.error) || msg(d.message) || 'Não foi possível liberar. Tente de novo.' };
}

// ── apresentação ─────────────────────────────────────────────────────────────

const ACTION_BTN = { minHeight: 44, borderRadius: '12px', textTransform: 'none', fontWeight: 700, fontSize: 14 } as const;

interface RowViewProps {
  row: DoctorRow;
  busy?: boolean;
  /** Falha da última tentativa (por linha). Sucesso troca o estado da própria linha. */
  failure?: GrantResult | null;
  onGrant: (row: DoctorRow) => void;
  onManage: (row: DoctorRow) => void;
}

/** Uma linha: médico + estado deste exame + ação. Pura (sem rede/router) — testada por HTML. */
export const ShareDoctorRow = ({ row, busy = false, failure = null, onGrant, onManage }: RowViewProps) => {
  const t = accessText(row);
  const creds = row.crm ? `CRM ${row.crm}${row.crmUf && !/-[A-Za-z]{2}$/.test(row.crm) ? `-${row.crmUf}` : ''}` : '';
  const detail = [row.specialty, creds].filter(Boolean).join(' · ');
  return (
    <div data-testid="share-doctor-row" data-state={row.state} data-doctor={row.name}>
      <SettingRow
        tone={t.tone}
        icon={<MedicalServicesIcon sx={{ fontSize: 20 }} />}
        title={`Dr. ${row.name}`}
        badge={t.badge}
        badgeVariant={t.badgeVariant}
        stackOnMobile
        description={
          <>
            {detail && <span data-testid="share-doctor-detail">{detail}</span>}
            {detail && t.line ? ' — ' : ''}
            <span data-testid="share-doctor-access">{t.line}</span>
            {failure && !failure.ok && (
              <Typography component="span" role="alert" sx={{ display: 'block', mt: 0.5, fontWeight: 700, color: (th) => (th.palette.mode === 'dark' ? '#f87171' : '#b91c1c') }}>
                {failure.kind === 'network' ? 'Sem conexão. Verifique sua internet e tente de novo.' : failure.message}
              </Typography>
            )}
          </>
        }
        action={
          t.action === 'none' ? undefined : (
            <>
              {t.action === 'grant' && (
                <SecondaryButton sx={{ width: { xs: '100%', sm: 'auto' }, whiteSpace: 'normal', textAlign: 'left' }} disabled={busy}
                  onClick={() => onGrant(row)} data-testid="share-doctor-grant">
                  {busy ? 'Liberando…' : failure && !failure.ok && failure.kind === 'network' ? 'Tentar de novo' : t.actionLabel}
                </SecondaryButton>
              )}
              {t.action === 'manage' && (
                <Button variant="outlined" sx={{ ...ACTION_BTN, width: { xs: '100%', sm: 'auto' }, whiteSpace: 'normal' }} onClick={() => onManage(row)} data-testid="share-doctor-manage">
                  {t.actionLabel}
                </Button>
              )}
            </>
          )
        }
      />
    </div>
  );
};

const SHEET_STYLE: CSSProperties = {
  maxWidth: 480,
  margin: '0 auto',
  maxHeight: '90dvh',
  overflowY: 'auto',
  borderTopLeftRadius: 28,
  borderTopRightRadius: 28,
  paddingBottom: 'max(24px, env(safe-area-inset-bottom))',
};

interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  examId: string;
  patientId: string;
  examTitle?: string | null;
  examDate?: string | null;
}

export const ShareWithDoctorSheet = ({ open, onOpenChange, examId, patientId, examTitle, examDate }: SheetProps) => {
  useReuiThemeSync();
  const navigate = useNavigate();
  const [rows, setRows] = useState<DoctorRow[] | null>(null);
  const [loadErr, setLoadErr] = useState<'network' | 'error' | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [failures, setFailures] = useState<Record<string, GrantResult>>({});
  const [reloadTick, setReloadTick] = useState(0);
  // Recarga silenciosa = conferir com o servidor depois de liberar, sem piscar a lista nem apagar mensagens.
  const silentReload = useRef(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const silent = silentReload.current;
    silentReload.current = false;
    if (!silent) { setRows(null); setLoadErr(null); setFailures({}); }
    void loadDoctorRows({ examId, patientId }).then((res) => {
      if (!active) return;
      if (res.ok) { setRows(res.rows); setLoadErr(null); } else if (!silent) setLoadErr(res.kind);
    });
    return () => { active = false; };
  }, [open, examId, patientId, reloadTick]);

  const go = (path: string) => { onOpenChange(false); navigate(path); };

  const grant = async (row: DoctorRow) => {
    if (busyKey) return;
    setBusyKey(row.key);
    setFailures((f) => { const next = { ...f }; delete next[row.key]; return next; });
    const res = await grantExamAccess(row, { examId, patientId });
    setBusyKey(null);
    if (res.ok) {
      snackbar({ message: `Exame liberado para Dr. ${firstName(row.name)}`, severity: 'success' });
      // Pode ter custado créditos (compartilhamento novo) → o saldo do topo refaz na hora.
      try { window.dispatchEvent(new Event('creditsChanged')); } catch { /* sem window — ignora */ }
      setRows((cur) => (cur ?? []).map((r) => (r.key === row.key ? grantedRow(r, examId) : r)));
      silentReload.current = true;
      setReloadTick((t) => t + 1); // confere com o servidor sem piscar a lista
    } else {
      setFailures((f) => ({ ...f, [row.key]: res }));
    }
  };

  const subtitle = [examTitle, examDate ? `exame de ${fmtDateShort(examDate)}` : ''].filter(Boolean).join(' · ');

  return (
    <Sheet open={open} onOpenChange={(o) => onOpenChange(o)}>
      <SheetContent side="bottom" showCloseButton={false} className="dx-island" style={SHEET_STYLE}>
        <Box aria-hidden="true" sx={{ width: 40, height: 6, borderRadius: 999, bgcolor: 'action.disabledBackground', mx: 'auto', mb: 1 }} />
        <SheetHeader>
          <SheetTitle>Compartilhar com médico</SheetTitle>
          <SheetDescription>{subtitle}</SheetDescription>
        </SheetHeader>
        <Box sx={{ px: 2, display: 'flex', flexDirection: 'column', gap: 1 }} data-testid="share-doctor-body">
          {loadErr && (
            <Stack spacing={1.5} alignItems="stretch" role="alert" data-testid="share-doctor-load-error">
              <Typography sx={{ fontSize: 14, lineHeight: 1.5 }}>
                {loadErr === 'network' ? 'Sem conexão. Verifique sua internet e tente de novo.' : 'Não foi possível carregar seus médicos agora. Tente de novo em instantes.'}
              </Typography>
              <SecondaryButton startIcon={<LocalHospitalOutlinedIcon />} onClick={() => setReloadTick((t) => t + 1)} sx={{ alignSelf: 'flex-start', minHeight: 44 }}>
                Tentar de novo
              </SecondaryButton>
            </Stack>
          )}
          {!loadErr && rows === null && (
            <Stack spacing={0} divider={<Box sx={{ height: 1, bgcolor: 'divider' }} />} data-testid="share-doctor-loading">
              {[0, 1, 2].map((i) => (
                <Stack key={i} direction="row" spacing={1.5} alignItems="center" sx={{ py: 2.25 }}>
                  <Skeleton variant="circular" width={40} height={40} />
                  <Stack sx={{ flex: 1 }}><Skeleton variant="text" width="42%" /><Skeleton variant="text" width="68%" /></Stack>
                </Stack>
              ))}
            </Stack>
          )}
          {!loadErr && rows !== null && rows.length === 0 && (
            <Typography sx={{ fontSize: 14, lineHeight: 1.5, py: 1.5 }} data-testid="share-doctor-empty" role="status">
              Você ainda não tem médico na lista. Adicione um para liberar este exame para ele.
            </Typography>
          )}
          {!loadErr && rows !== null && rows.length > 0 && (
            // Cada linha já traz a própria divisória e o próprio respiro (SettingRow); mx:-2 estica
            // a linha de borda a borda do sheet, e o padding dela volta a alinhar com o cabeçalho.
            <Stack spacing={0} role="list" aria-label="Seus médicos" data-testid="share-doctor-list">
              {rows.map((row) => (
                <Box key={row.key} role="listitem" sx={{ mx: -2 }}>
                  <ShareDoctorRow row={row} busy={busyKey === row.key} failure={failures[row.key] ?? null} onGrant={grant} onManage={() => go('/medicos')} />
                </Box>
              ))}
            </Stack>
          )}
        </Box>
        <Stack spacing={1} sx={{ px: 4, pb: 2 }}>
          <SecondaryButton startIcon={<PersonAddIcon />} onClick={() => go('/medicos')} sx={{ minHeight: 44 }} data-testid="share-doctor-add">
            Adicionar médico
          </SecondaryButton>
          <Button onClick={() => onOpenChange(false)} sx={{ ...ACTION_BTN, minHeight: 44, color: 'text.secondary' }}>Fechar</Button>
        </Stack>
      </SheetContent>
    </Sheet>
  );
};

export default ShareWithDoctorSheet;
