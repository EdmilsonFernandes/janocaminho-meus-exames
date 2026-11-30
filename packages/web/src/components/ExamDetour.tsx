import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, Stack, Typography, useTheme } from '@mui/material';
import EventAvailableOutlinedIcon from '@mui/icons-material/EventAvailableOutlined';
import MedicationOutlinedIcon from '@mui/icons-material/MedicationOutlined';
import { DrExame } from './DrExame';
import { ExamFilePreview } from './ExamFilePreview';
import { API_URL, token } from '../config';

/**
 * ExamDetourDialog — "isso não é um exame, mas dá pra aproveitar" (30/11/26, ideia do dono).
 *
 * Quem envia pedido de exame, receita ou comprovante de agendamento no lugar do resultado recebia um
 * cartão vermelho de "falhou". Medido em prod (90 dias): depois de 12 das 18 rejeições por documento
 * errado, a pessoa nunca mais enviava nada. Aqui o documento ganha destino, em 2 passos:
 *   1. o app lê o documento e mostra a lista (exames pedidos / remédios);
 *   2. a pessoa confirma (pode desmarcar) → lembrete ou remédios criados → o documento sai da lista.
 * Segurança do dado: a lista vem só do que está escrito no documento (regra no servidor); nada de dose,
 * conduta ou interpretação — só "o que está no papel".
 */
export type DetourKind = 'exam_order' | 'booking_ticket' | 'prescription';
export const DETOUR_CHIP: Record<DetourKind, string> = { exam_order: 'Pedido de exame', booking_ticket: 'Comprovante', prescription: 'Receita' };
/** Frase neutra do cartão: diz o que o documento é e o que dá para fazer com ele. */
export const DETOUR_LINE: Record<DetourKind, string> = {
  exam_order: 'Este documento é o pedido do exame e ainda não tem os valores. Dá para criar um lembrete para fazê-lo.',
  booking_ticket: 'Este comprovante ainda não tem o resultado. Dá para criar o lembrete da coleta.',
  prescription: 'Esta receita não é um exame. Dá para cadastrar os remédios dela no app.',
};
export const detourCtaLabel = (kind: string): string => (kind === 'prescription' ? 'Cadastrar os remédios' : 'Criar lembrete');

interface Suggestion { kind: DetourKind; handled: boolean; items: { name: string; detail: string }[]; date: string; prep: string }
export interface DetourResult { kind: DetourKind; created: number; dismissed: boolean }

const DAY_MS = 86400000;
const toDay = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
/** Data sugerida para o lembrete: a do documento, se for hoje ou depois; senão daqui a alguns dias. */
export function defaultDetourDate(kind: DetourKind, docDate: string, now = new Date()): string {
  const today = toDay(now);
  if (/^\d{4}-\d{2}-\d{2}$/.test(docDate) && docDate >= today) return docDate;
  return toDay(new Date(now.getTime() + (kind === 'booking_ticket' ? 3 : 7) * DAY_MS));
}

const COPY: Record<DetourKind, {
  title: string; body: string; listLabel: string; confirm: (n: number) => string; done: (n: number) => string;
  emptyBody: string; go: string; to: string;
}> = {
  exam_order: {
    title: 'Isso é o pedido do exame',
    body: 'O médico pediu estes exames, mas este documento ainda não tem os valores. Quer que a gente lembre você de fazê-los? Quando o resultado sair, é só enviar.',
    listLabel: 'Exames no pedido',
    confirm: (n) => (n === 0 ? 'Criar lembrete para buscar o resultado' : n === 1 ? 'Criar lembrete' : `Criar lembrete dos ${n} exames`),
    done: () => 'Lembrete criado. Ele aparece na sua agenda.',
    emptyBody: 'Não consegui ler os nomes dos exames neste documento. Quer um lembrete para buscar o resultado com o médico?',
    go: 'Ver agenda', to: '/lembretes',
  },
  booking_ticket: {
    title: 'Isso é o comprovante de agendamento',
    body: 'Este documento confirma a coleta, mas ainda não tem os valores. Quer que a gente lembre você do dia?',
    listLabel: 'Exames agendados',
    confirm: (n) => (n === 0 ? 'Criar lembrete para buscar o resultado' : 'Criar lembrete da coleta'),
    done: () => 'Lembrete da coleta criado. Ele aparece na sua agenda.',
    emptyBody: 'Não consegui ler quais exames foram agendados. Quer um lembrete para buscar o resultado?',
    go: 'Ver agenda', to: '/lembretes',
  },
  prescription: {
    title: 'Isso é uma receita',
    body: 'Estes são os remédios escritos na receita. Cadastre-os para ter a lista no app e conferir se um interfere no outro.',
    listLabel: 'Remédios na receita',
    confirm: (n) => (n === 1 ? 'Cadastrar 1 remédio' : `Cadastrar ${n} remédios`),
    done: (n) => `${n} ${n === 1 ? 'remédio cadastrado' : 'remédios cadastrados'} na sua lista.`,
    emptyBody: 'Não consegui ler os nomes dos remédios neste documento. Você pode cadastrá-los em Remédios.',
    go: 'Ver remédios', to: '/medicamentos',
  },
};

const btnSx = { minHeight: 46, borderRadius: '14px', fontWeight: 800, textTransform: 'none' as const };
const quietBtnSx = { minHeight: 44, borderRadius: '12px', fontWeight: 700, textTransform: 'none' as const, color: 'text.secondary' };

export const ExamDetourDialog = ({ exam, open, onOpenChange, onDone }: {
  exam: { id: string; detourKind: string; fileKind?: 'image' | 'pdf' } | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Depois que a pessoa cuidou do documento (criou lembrete/remédios ou dispensou): a lista atualiza. */
  onDone: (result: DetourResult) => void;
}) => {
  const theme = useTheme();
  const navigate = useNavigate();
  const [data, setData] = useState<Suggestion | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [checked, setChecked] = useState<boolean[]>([]);
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const kind: DetourKind = exam?.detourKind === 'prescription' || exam?.detourKind === 'booking_ticket' ? exam.detourKind : 'exam_order';
  const copy = COPY[kind];
  const examId = exam?.id ?? '';

  const close = () => onOpenChange(false);

  useEffect(() => {
    if (!open || !examId) return;
    let alive = true;
    setLoading(true); setError(false); setData(null); setDone(null); setBusy(false);
    fetch(`${API_URL}/exams/${examId}/detour`, { headers: { Authorization: `Bearer ${token()}` } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: Suggestion) => {
        if (!alive) return;
        setData(d);
        setChecked(d.items.map(() => true));
        setDate(defaultDetourDate(kind, d.date ?? ''));
      })
      .catch(() => { if (alive) setError(true); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [open, examId, kind, tick]);

  const items = data?.items ?? [];
  const chosen = items.filter((_, i) => checked[i]);
  const authed = { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' };

  const dismiss = async (thenGo?: string) => {
    setBusy(true);
    try { await fetch(`${API_URL}/exams/${examId}/detour/dismiss`, { method: 'POST', headers: authed }); } catch { /* offline: o documento só continua na lista */ }
    setBusy(false);
    onDone({ kind, created: 0, dismissed: true });
    if (thenGo) navigate(thenGo);
  };

  const confirm = async () => {
    setBusy(true); setSaveError(false);
    try {
      const r = await fetch(`${API_URL}/exams/${examId}/detour`, {
        method: 'POST', headers: authed,
        // meio-dia local: a data escolhida vale em qualquer fuso
        body: JSON.stringify({ items: chosen, dueDate: date ? new Date(`${date}T12:00:00`).toISOString() : undefined, prep: data?.prep }),
      });
      if (!r.ok) throw new Error(String(r.status));
      const res = await r.json();
      setDone(Number(res.created) || 0);
      onDone({ kind, created: Number(res.created) || 0, dismissed: false });
    } catch {
      setBusy(false); setSaveError(true);
    }
  };

  const Icon = kind === 'prescription' ? MedicationOutlinedIcon : EventAvailableOutlinedIcon;

  return (
    <Dialog open={open} onClose={busy ? undefined : close} fullWidth maxWidth="xs"
      aria-labelledby="detour-title"
      slotProps={{ paper: { sx: { position: { xs: 'absolute', sm: 'relative' }, bottom: 0, m: 0, width: '100%', borderRadius: { xs: '22px 22px 0 0', sm: '22px' }, p: 0.5 } } }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ px: 2, pt: 2, pb: 1 }}>
        <DrExame size={38} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'text.secondary', letterSpacing: '0.04em' }}>Dr. Exame · agora</Typography>
          <Typography id="detour-title" sx={{ fontWeight: 800, fontSize: 15.5, lineHeight: 1.2, fontFamily: 'Poppins, sans-serif' }}>{copy.title}</Typography>
        </Box>
      </Stack>

      <DialogContent sx={{ px: 2, pb: 1.5, minHeight: 180 }}>
        {exam?.fileKind === 'image' && (
          <Box sx={{ mb: 1.25, display: 'flex', justifyContent: 'center' }}>
            <ExamFilePreview examId={examId} size={120} sx={{ borderRadius: '12px' }} />
          </Box>
        )}
        {done !== null && (
          <Box>
            <Typography sx={{ fontWeight: 800, fontSize: 16, lineHeight: 1.35 }}>{copy.done(done)}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75, lineHeight: 1.6 }}>
              {kind === 'prescription' ? 'Confira os nomes e as doses na lista de remédios.' : 'Você pode mudar a data na agenda.'}
            </Typography>
          </Box>
        )}
        {done === null && loading && (
          <Stack alignItems="center" spacing={1.5} sx={{ py: 4 }}>
            <CircularProgress size={26} />
            <Typography variant="body2" color="text.secondary">Lendo o documento…</Typography>
          </Stack>
        )}
        {done === null && !loading && error && (
          <Box>
            <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.65 }}>{copy.body}</Typography>
            <Typography variant="body2" sx={{ mt: 1.5, fontWeight: 700 }}>Não consegui ler o documento agora. Tente de novo em instantes.</Typography>
          </Box>
        )}
        {done === null && !loading && !error && data && (
          <Box>
            <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.65 }}>{items.length ? copy.body : copy.emptyBody}</Typography>
            {items.length > 0 && (
              <Box sx={{ mt: 1.5 }}>
                <Typography sx={{ fontSize: 12.5, fontWeight: 800, color: 'text.secondary', mb: 0.5 }}>{copy.listLabel}</Typography>
                <Stack spacing={0.5}>
                  {items.map((it, i) => (
                    <Button
                      key={`${it.name}-${i}`}
                      fullWidth
                      onClick={() => setChecked((c) => c.map((v, j) => (j === i ? !v : v)))}
                      aria-pressed={checked[i]}
                      startIcon={<Checkbox checked={!!checked[i]} edge="start" tabIndex={-1} inputProps={{ 'aria-hidden': true, tabIndex: -1 }} sx={{ p: 0, mr: 0.5, color: 'text.disabled' }} />}
                      sx={{ justifyContent: 'flex-start', minHeight: 48, px: 1, borderRadius: '12px', textTransform: 'none', fontWeight: 700, fontSize: 14.5, color: 'text.primary', textAlign: 'left', '&:hover': { bgcolor: 'action.hover' } }}
                    >
                      <Box component="span" sx={{ minWidth: 0 }}>
                        <Box component="span" sx={{ display: 'block', whiteSpace: 'normal' }}>{it.name}</Box>
                        {/* dose só em linha própria quando o nome já não a traz ("Losartana 50 mg" + "50 mg" repetia) */}
                        {it.detail && !it.name.toLowerCase().includes(it.detail.toLowerCase()) && <Box component="span" sx={{ display: 'block', fontSize: 12.5, fontWeight: 500, color: 'text.secondary' }}>{it.detail}</Box>}
                      </Box>
                    </Button>
                  ))}
                </Stack>
              </Box>
            )}
            {kind !== 'prescription' && (
              <Box sx={{ mt: 2 }}>
                <Typography component="label" htmlFor="detour-date" sx={{ display: 'block', fontSize: 12.5, fontWeight: 800, color: 'text.secondary', mb: 0.5 }}>
                  {kind === 'booking_ticket' ? 'Dia da coleta' : 'Quando fazer'}
                </Typography>
                <Box
                  component="input"
                  id="detour-date"
                  type="date"
                  value={date}
                  onChange={(e: any) => setDate(e.target.value)}
                  sx={{
                    width: '100%', minHeight: 46, px: 1.5, borderRadius: '12px', border: '1px solid', borderColor: 'divider',
                    bgcolor: 'background.paper', color: 'text.primary', fontFamily: 'Inter, sans-serif', fontSize: 15, fontWeight: 700,
                    '&:focus-visible': { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: 1 },
                  }}
                />
                {data.prep && (
                  <Typography sx={{ mt: 1, fontSize: 13, color: 'text.secondary', lineHeight: 1.5 }}>
                    <b style={{ color: 'text.primary' }}>Preparo escrito no documento:</b> {data.prep}
                  </Typography>
                )}
              </Box>
            )}
          </Box>
        )}
      </DialogContent>

      {done === null && (
        <DialogActions sx={{ px: 2, pb: 2, flexDirection: 'column', gap: 1 }}>
          {loading && <Box sx={{ width: '100%', height: 46 }} />}
          {!loading && error && (
            <>
              <Button fullWidth variant="contained" onClick={() => setTick((n) => n + 1)} sx={btnSx}>Tentar de novo</Button>
              <Button fullWidth color="inherit" onClick={close} sx={quietBtnSx}>Fechar</Button>
            </>
          )}
          {!loading && !error && data && (
            <>
              {saveError && (
                <Typography role="alert" sx={{ fontSize: 13, fontWeight: 700, color: 'error.main', textAlign: 'center' }}>
                  Não consegui salvar agora. Tente de novo em instantes.
                </Typography>
              )}
              {kind === 'prescription' && items.length === 0 ? (
                <Button fullWidth variant="contained" startIcon={<MedicationOutlinedIcon />} disabled={busy} onClick={() => void dismiss(copy.to)} sx={btnSx}>Cadastrar à mão</Button>
              ) : (
                <Button fullWidth variant="contained" startIcon={<Icon />} disabled={busy || (items.length > 0 && chosen.length === 0)} onClick={() => void confirm()} sx={btnSx}>
                  {copy.confirm(chosen.length)}
                </Button>
              )}
              <Button fullWidth color="inherit" disabled={busy} onClick={() => void dismiss()} sx={quietBtnSx}>Não quero, tirar da lista</Button>
            </>
          )}
        </DialogActions>
      )}
      {done !== null && (
        <DialogActions sx={{ px: 2, pb: 2, flexDirection: 'column', gap: 1 }}>
          <Button fullWidth variant="contained" onClick={() => { close(); navigate(copy.to); }} sx={btnSx}>{copy.go}</Button>
          <Button fullWidth color="inherit" onClick={close} sx={quietBtnSx}>Fechar</Button>
        </DialogActions>
      )}
    </Dialog>
  );
};
