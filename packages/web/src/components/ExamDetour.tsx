import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, Stack, ToggleButton, Typography, useTheme } from '@mui/material';
import type { Theme } from '@mui/material/styles';
import EventAvailableOutlinedIcon from '@mui/icons-material/EventAvailableOutlined';
import MedicationOutlinedIcon from '@mui/icons-material/MedicationOutlined';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import VaccinesOutlinedIcon from '@mui/icons-material/VaccinesOutlined';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { DrExame } from './DrExame';
import { ExamFilePreview } from './ExamFilePreview';
import { API_URL, token } from '../config';
import { openExamFile } from '../utils/examFile';
import { EXPENSE_CATEGORIES, detectExpenseCategory } from '../utils/expenseCategory';

/**
 * ExamDetourDialog — "isso não é um exame, mas dá pra aproveitar" (30/11/26, ideia do dono).
 *
 * Quem envia pedido de exame, receita ou comprovante no lugar do resultado recebia um cartão vermelho de
 * "falhou". Medido em prod (90 dias): depois de 12 das 18 rejeições por documento errado, a pessoa nunca
 * mais enviava nada. Aqui o documento ganha destino, em 2 passos:
 *   1. o app lê o documento e mostra a lista (exames pedidos / remédios / vacinas / valor);
 *   2. a pessoa confirma (pode desmarcar) → lembrete, remédios, vacinas ou gasto criados → o documento sai da lista.
 * Segurança do dado: a lista vem só do que está escrito no documento (regra no servidor); nada de dose,
 * conduta ou interpretação — só "o que está no papel". O documento original fica anexado ao que foi criado.
 */
export type DetourKind = 'exam_order' | 'booking_ticket' | 'prescription' | 'vaccine' | 'expense' | 'other';
const KINDS: DetourKind[] = ['exam_order', 'booking_ticket', 'prescription', 'vaccine', 'expense', 'other'];
export const DETOUR_CHIP: Record<DetourKind, string> = {
  exam_order: 'Pedido de exame', booking_ticket: 'Comprovante', prescription: 'Receita', vaccine: 'Vacina', expense: 'Nota fiscal', other: 'Não é exame',
};
/** Frase neutra do cartão: diz o que o documento é e o que dá para fazer com ele. */
export const DETOUR_LINE: Record<DetourKind, string> = {
  exam_order: 'Este documento é o pedido do exame e ainda não tem os valores. Dá para criar um lembrete para fazê-lo.',
  booking_ticket: 'Este comprovante ainda não tem o resultado. Dá para criar o lembrete da coleta.',
  prescription: 'Esta receita não é um exame. Dá para cadastrar os remédios dela no app.',
  vaccine: 'Este documento é o comprovante de uma vacina. Dá para registrar as vacinas dele no app.',
  expense: 'Este documento é uma nota fiscal ou recibo. Dá para lançar o valor em Gastos.',
  other: 'Este documento não é um resultado de exame. Dá para guardá-lo na agenda ou tirá-lo da lista.',
};
export const detourCtaLabel = (kind: string): string => (kind === 'prescription' ? 'Cadastrar os remédios'
  : kind === 'vaccine' ? 'Registrar em Vacinas'
  : kind === 'expense' ? 'Lançar em Gastos'
  : kind === 'other' ? 'Guardar na agenda'
  : 'Criar lembrete');
export const detourIcon = (kind: string) => (kind === 'prescription' ? <MedicationOutlinedIcon />
  : kind === 'vaccine' ? <VaccinesOutlinedIcon />
  : kind === 'expense' ? <ReceiptLongOutlinedIcon />
  : kind === 'other' ? <DescriptionOutlinedIcon />
  : <EventAvailableOutlinedIcon />);

interface Suggestion {
  kind: DetourKind; handled: boolean; items: { name: string; detail: string }[]; date: string; prep: string;
  /** Valor total escrito na nota fiscal, quando deu para ler. */
  amount: number | null;
  /** "Outro documento": o que ele parece ser, em palavras simples ("um atestado médico"). */
  what?: string | null;
}
export interface DetourResult { kind: DetourKind; created: number; dismissed: boolean }

const DAY_MS = 86400000;
const toDay = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
export const isIsoDay = (v: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(v);
const brDate = (iso: string): string => iso.split('-').reverse().join('/');

/** Data sugerida. Lembrete (pedido, comprovante, agenda): a do documento se ainda vale, senão daqui a
 *  alguns dias. Gasto: a do papel ou hoje — nunca uma data futura. Vacina: nenhuma — a data da aplicação
 *  só entra se estiver no comprovante ou se a pessoa escolher (é registro de saúde, não é sugestão). */
export function defaultDetourDate(kind: DetourKind, docDate: string, now = new Date()): string {
  if (kind === 'vaccine') return '';
  const today = toDay(now);
  if (kind === 'expense') return isIsoDay(docDate) && docDate <= today ? docDate : today;
  if (isIsoDay(docDate) && docDate >= today) return docDate;
  return toDay(new Date(now.getTime() + (kind === 'booking_ticket' ? 3 : 7) * DAY_MS));
}

/** "R$ 225,00" / "1.234,56" / "30" → número; vazio, zero ou letra → null (o botão fica desabilitado). */
export function parseBrl(v: string): number | null {
  if (!v.trim()) return null;
  const n = Number(v.replace(/[R$\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

/** "um atestado médico" → "Atestado médico"; "uma autorização de procedimento (a aprovação do convênio)" →
 *  "Autorização de procedimento". É só o nome inicial do lembrete: a pessoa pode trocar. */
export function titleFromWhat(what: string | null | undefined): string {
  const s = (what ?? '').replace(/\s*\(.*\)\s*$/, '').replace(/^(o|a|um|uma|os|as)\s+/i, '').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

/** Categoria inicial do gasto: o mesmo leitor de palavras que a tela de Gastos já usa (remédio com dose
 *  em "mg" também vai para Farmácia). É só a sugestão — quem decide é a pessoa, na tela. */
export function guessCategory(text: string): string {
  return detectExpenseCategory(text) ?? (/\d\s?(mg|mcg|ml)\b|comprimido|\bcp\b/i.test(text) ? 'Farmácia' : 'Exame');
}

const COPY: Record<DetourKind, {
  title: string; body: string; listLabel: string; confirm: (n: number) => string; done: (n: number) => string;
  doneHint: string; emptyBody: string; go: string; to: string;
}> = {
  exam_order: {
    title: 'Isso é o pedido do exame',
    body: 'O médico pediu estes exames, mas este documento ainda não tem os valores. Quer que a gente lembre você de fazê-los? Quando o resultado sair, é só enviar.',
    listLabel: 'Exames no pedido',
    confirm: (n) => (n === 0 ? 'Criar lembrete para buscar o resultado' : n === 1 ? 'Criar lembrete' : `Criar lembrete dos ${n} exames`),
    done: () => 'Lembrete criado. Ele aparece na sua agenda.',
    doneHint: 'Você pode mudar a data na agenda.',
    emptyBody: 'Não consegui ler os nomes dos exames neste documento. Quer um lembrete para buscar o resultado com o médico?',
    go: 'Ver agenda', to: '/lembretes',
  },
  booking_ticket: {
    title: 'Isso é o comprovante de agendamento',
    body: 'Este documento confirma a coleta, mas ainda não tem os valores. Quer que a gente lembre você do dia?',
    listLabel: 'Exames agendados',
    confirm: (n) => (n === 0 ? 'Criar lembrete para buscar o resultado' : 'Criar lembrete da coleta'),
    done: () => 'Lembrete da coleta criado. Ele aparece na sua agenda.',
    doneHint: 'Você pode mudar a data na agenda.',
    emptyBody: 'Não consegui ler quais exames foram agendados. Quer um lembrete para buscar o resultado?',
    go: 'Ver agenda', to: '/lembretes',
  },
  prescription: {
    title: 'Isso é uma receita',
    body: 'Estes são os remédios escritos na receita. Cadastre-os para ter a lista no app e conferir se um interfere no outro.',
    listLabel: 'Remédios na receita',
    confirm: (n) => (n === 1 ? 'Cadastrar 1 remédio' : `Cadastrar ${n} remédios`),
    done: (n) => `${n} ${n === 1 ? 'remédio cadastrado' : 'remédios cadastrados'} na sua lista.`,
    doneHint: 'Confira os nomes e as doses na lista de remédios.',
    emptyBody: 'Não consegui ler os nomes dos remédios neste documento. Você pode cadastrá-los em Remédios.',
    go: 'Ver remédios', to: '/medicamentos',
  },
  vaccine: {
    title: 'Isso é o comprovante de vacina',
    body: 'Estas vacinas estão escritas no comprovante. Quer registrá-las no app? Depois elas aparecem em Vacinas, com a data de cada dose.',
    listLabel: 'Vacinas no comprovante',
    confirm: (n) => (n === 1 ? 'Registrar 1 vacina' : `Registrar ${n} vacinas`),
    done: (n) => `${n} ${n === 1 ? 'vacina registrada' : 'vacinas registradas'} em Vacinas.`,
    doneHint: 'Confira as datas na tela de Vacinas.',
    emptyBody: 'Não consegui ler quais vacinas estão neste documento. Você pode registrá-las à mão em Vacinas.',
    go: 'Ver Vacinas', to: '/vacinas',
  },
  expense: {
    title: 'Isso é uma nota fiscal ou recibo',
    body: 'Confira o gasto para lançar em Gastos e ter o total do que você gastou com saúde.',
    listLabel: '',
    confirm: () => 'Lançar em Gastos',
    done: () => 'Gasto lançado.',
    doneHint: 'Você pode editar o valor e a categoria em Gastos.',
    emptyBody: 'Preencha o gasto para lançar em Gastos e ter o total do que você gastou com saúde.',
    go: 'Ver Gastos', to: '/despesas',
  },
  other: {
    title: 'Isso não é um resultado de exame',
    body: '',
    listLabel: '',
    confirm: () => 'Guardar na agenda',
    done: () => 'Documento guardado na sua agenda.',
    doneHint: 'No lembrete, toque em "Ver documento" para abri-lo quando precisar.',
    emptyBody: '',
    go: 'Ver agenda', to: '/lembretes',
  },
};

const btnSx = { minHeight: 46, borderRadius: '14px', fontWeight: 800, textTransform: 'none' as const };
const quietBtnSx = { minHeight: 44, borderRadius: '12px', fontWeight: 700, textTransform: 'none' as const, color: 'text.secondary' };
const labelSx = { display: 'block', fontSize: 12.5, fontWeight: 800, color: 'text.secondary', mb: 0.5 } as const;
const inputSx = (theme: Theme) => ({
  width: '100%', minHeight: 46, px: 1.5, py: 0.75, borderRadius: '12px', border: '1px solid', borderColor: 'divider',
  bgcolor: 'background.paper', color: 'text.primary', fontFamily: 'Inter, sans-serif', fontSize: 15, fontWeight: 700,
  '&:focus-visible': { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: 1 },
});

export const ExamDetourDialog = ({ exam, open, onOpenChange, onDone }: {
  exam: { id: string; detourKind: string; fileKind?: 'image' | 'pdf' } | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Depois que a pessoa cuidou do documento (criou algo ou dispensou): a lista atualiza. */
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
  // gasto (nota fiscal) e lembrete de "outro documento"
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('Outro');
  const [title, setTitle] = useState('');
  const [docError, setDocError] = useState(false);
  const rawKind = exam?.detourKind ?? '';
  const kind: DetourKind = KINDS.includes(rawKind as DetourKind) ? (rawKind as DetourKind) : 'exam_order';
  const copy = COPY[kind];
  const examId = exam?.id ?? '';

  const close = () => onOpenChange(false);

  useEffect(() => {
    if (!open || !examId) return;
    let alive = true;
    setLoading(true); setError(false); setData(null); setDone(null); setBusy(false); setDocError(false); setSaveError(false);
    fetch(`${API_URL}/exams/${examId}/detour`, { headers: { Authorization: `Bearer ${token()}` } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: Suggestion) => {
        if (!alive) return;
        setData(d);
        setChecked(d.items.map(() => true));
        setDate(d.handled ? '' : defaultDetourDate(kind, d.date ?? ''));
        const names = d.items.map((i) => i.name).join(', ');
        setDescription(names.slice(0, 120));
        setCategory(guessCategory(names));
        setAmount(d.amount != null ? d.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
        setTitle(titleFromWhat(d.what));
      })
      .catch(() => { if (alive) setError(true); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [open, examId, kind, tick]);

  const items = data?.handled ? [] : data?.items ?? [];
  const chosen = items.filter((_, i) => checked[i]);
  const authed = { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' };
  const today = toDay(new Date());
  // vacinas: a data de cada dose vem do comprovante; as que não trazem data usam o campo "Data da aplicação"
  const needCommonDate = kind === 'vaccine' && chosen.some((it) => !isIsoDay(it.detail));
  const amountValue = parseBrl(amount);
  const ready = kind === 'prescription' || kind === 'exam_order' || kind === 'booking_ticket'
    ? !(items.length > 0 && chosen.length === 0)
    : kind === 'vaccine'
      ? chosen.length > 0 && (!needCommonDate || isIsoDay(date))
      : kind === 'expense'
        ? description.trim().length >= 3 && amountValue !== null
        : title.trim().length >= 3 && isIsoDay(date);
  const manual = (kind === 'prescription' || kind === 'vaccine') && items.length === 0;
  // campo de data: lembretes e gasto sempre; vacina só quando alguma dose não traz data; receita nunca
  const showDate = kind !== 'prescription' && (kind !== 'vaccine' || needCommonDate);
  const isPast = kind === 'expense' || kind === 'vaccine'; // data de algo que já aconteceu
  const body = kind === 'other'
    ? (data?.what
      ? `Este documento parece ser ${data.what}. O Dr. Exame lê resultados de exames, então ele não entra nas suas análises. Se quiser tê-lo em mãos depois, guarde-o na agenda: o documento fica anexado ao lembrete.`
      : 'Este documento não tem valores de exame, então ele não entra nas suas análises. Se quiser tê-lo em mãos depois, guarde-o na agenda: o documento fica anexado ao lembrete.')
    : items.length ? copy.body : copy.emptyBody;

  const dismiss = async (thenGo?: string) => {
    setBusy(true);
    try { await fetch(`${API_URL}/exams/${examId}/detour/dismiss`, { method: 'POST', headers: authed }); } catch { /* offline: o documento só continua na lista */ }
    setBusy(false);
    onDone({ kind, created: 0, dismissed: true });
    if (thenGo) navigate(thenGo);
  };

  const confirm = async () => {
    setBusy(true); setSaveError(false);
    // data solta vai como AAAA-MM-DD (vale em qualquer fuso); data de lembrete vai ao meio-dia local
    const dueIso = date && isIsoDay(date) ? new Date(`${date}T12:00:00`).toISOString() : undefined;
    const payload = kind === 'prescription' ? { items: chosen }
      : kind === 'vaccine' ? { items: chosen, date: needCommonDate ? date : undefined }
      : kind === 'expense' ? { description: description.trim(), amount: amountValue, date, category }
      : kind === 'other' ? { title: title.trim(), dueDate: dueIso }
      : { items: chosen, dueDate: dueIso, prep: data?.prep };
    try {
      const r = await fetch(`${API_URL}/exams/${examId}/detour`, { method: 'POST', headers: authed, body: JSON.stringify(payload) });
      if (!r.ok) throw new Error(String(r.status));
      const res = await r.json();
      setDone(Number(res.created) || 0);
      onDone({ kind, created: Number(res.created) || 0, dismissed: false });
    } catch {
      setBusy(false); setSaveError(true);
    }
  };

  const openSource = async () => {
    setDocError(false);
    if (!(await openExamFile(examId))) setDocError(true);
  };

  const Icon = detourIcon(kind);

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
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75, lineHeight: 1.6 }}>{copy.doneHint}</Typography>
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
        {done === null && !loading && !error && data?.handled && (
          <Box sx={{ py: 3, textAlign: 'center' }}>
            <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.65 }}>Você já cuidou deste documento.</Typography>
          </Box>
        )}
        {done === null && !loading && !error && data && !data.handled && (
          <Box>
            <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.65 }}>{body}</Typography>

            {/* gasto tem o formulário abaixo (a descrição já vem do que está na nota): a lista repetiria o mesmo texto */}
            {items.length > 0 && kind !== 'expense' && (
              <Box sx={{ mt: 1.5 }}>
                <Typography sx={{ ...labelSx }}>{copy.listLabel}</Typography>
                <Stack spacing={0.5}>
                  {items.map((it, i) => (
                    <Button
                      key={`${it.name}-${i}`}
                      fullWidth
                      onClick={() => setChecked((c) => c.map((v, j) => (j === i ? !v : v)))}
                      aria-pressed={!!checked[i]}
                      startIcon={<Checkbox checked={!!checked[i]} edge="start" tabIndex={-1} inputProps={{ 'aria-hidden': true, tabIndex: -1 }} sx={{ p: 0, mr: 0.5, color: 'text.disabled' }} />}
                      sx={{ justifyContent: 'flex-start', minHeight: 48, px: 1, borderRadius: '12px', textTransform: 'none', fontWeight: 700, fontSize: 14.5, color: 'text.primary', textAlign: 'left', '&:hover': { bgcolor: 'action.hover' } }}
                    >
                      <Box component="span" sx={{ minWidth: 0 }}>
                        <Box component="span" sx={{ display: 'block', whiteSpace: 'normal' }}>{it.name}</Box>
                        {/* dose só em linha própria quando o nome já não a traz ("Losartana 50 mg" + "50 mg" repetia) */}
                        {kind === 'prescription' && it.detail && !it.name.toLowerCase().includes(it.detail.toLowerCase()) && <Box component="span" sx={{ display: 'block', fontSize: 12.5, fontWeight: 500, color: 'text.secondary' }}>{it.detail}</Box>}
                        {kind === 'vaccine' && (
                          <Box component="span" sx={{ display: 'block', fontSize: 12.5, fontWeight: 500, color: 'text.secondary' }}>
                            {isIsoDay(it.detail) ? `Aplicada em ${brDate(it.detail)}` : 'Sem data no comprovante'}
                          </Box>
                        )}
                      </Box>
                    </Button>
                  ))}
                </Stack>
              </Box>
            )}

            {kind === 'expense' && (
              <Stack spacing={1.5} sx={{ mt: 2 }}>
                <Box>
                  <Typography component="label" htmlFor="detour-description" sx={labelSx}>O que foi pago</Typography>
                  <Box component="input" id="detour-description" value={description} maxLength={120} onChange={(e: any) => setDescription(e.target.value)} placeholder="Ex.: exame de sangue" sx={inputSx(theme)} />
                </Box>
                <Box>
                  <Typography component="label" htmlFor="detour-amount" sx={labelSx}>Valor</Typography>
                  <Box sx={{ position: 'relative' }}>
                    <Box component="span" aria-hidden="true" sx={{ position: 'absolute', left: 12, top: 0, bottom: 0, display: 'flex', alignItems: 'center', fontWeight: 800, color: 'text.secondary' }}>R$</Box>
                    <Box component="input" id="detour-amount" inputMode="decimal" autoComplete="off" value={amount} onChange={(e: any) => setAmount(e.target.value)} placeholder="0,00" sx={{ ...inputSx(theme), pl: '44px' }} />
                  </Box>
                </Box>
              </Stack>
            )}

            {kind === 'other' && (
              <Box sx={{ mt: 2 }}>
                <Typography component="label" htmlFor="detour-title-input" sx={labelSx}>Nome do lembrete</Typography>
                <Box component="input" id="detour-title-input" value={title} maxLength={90} onChange={(e: any) => setTitle(e.target.value)} placeholder="Ex.: atestado médico" sx={inputSx(theme)} />
              </Box>
            )}

            {showDate && (
              <Box sx={{ mt: 2 }}>
                <Typography component="label" htmlFor="detour-date" sx={labelSx}>
                  {kind === 'booking_ticket' ? 'Dia da coleta' : kind === 'vaccine' ? 'Data da aplicação' : kind === 'expense' ? 'Data do gasto' : kind === 'other' ? 'Quando lembrar' : 'Quando fazer'}
                </Typography>
                <Box
                  component="input"
                  id="detour-date"
                  type="date"
                  value={date}
                  min={isPast ? undefined : today}
                  max={isPast ? today : undefined}
                  onChange={(e: any) => setDate(e.target.value)}
                  sx={inputSx(theme)}
                />
                {kind === 'vaccine' && (
                  <Typography sx={{ mt: 0.75, fontSize: 13, color: 'text.secondary', lineHeight: 1.5 }}>
                    Vale para as vacinas que não trazem data no comprovante.
                  </Typography>
                )}
              </Box>
            )}

            {kind === 'vaccine' && items.length > 0 && !needCommonDate && (
              <Typography sx={{ mt: 1.5, fontSize: 13, color: 'text.secondary', lineHeight: 1.5 }}>As datas são as que estão escritas no comprovante.</Typography>
            )}

            {kind === 'expense' && (
              <Box sx={{ mt: 2 }}>
                <Typography id="detour-category-label" sx={labelSx}>Categoria</Typography>
                {/* cinco opções não cabem numa fila no celular: quebram em duas linhas */}
                <Box role="radiogroup" aria-labelledby="detour-category-label" sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                  {EXPENSE_CATEGORIES.map((c) => (
                    <ToggleButton
                      key={c}
                      value={c}
                      role="radio"
                      aria-checked={category === c}
                      selected={category === c}
                      onChange={() => setCategory(c)}
                      sx={{ minHeight: 44, px: 1.75, borderRadius: '12px', border: '1px solid', borderColor: 'divider', fontWeight: 700, fontSize: 13.5, textTransform: 'none', color: 'text.secondary', '&.Mui-selected': { bgcolor: 'primary.main', color: '#fff', '&:hover': { bgcolor: 'primary.dark' } } }}
                    >
                      {c}
                    </ToggleButton>
                  ))}
                </Box>
              </Box>
            )}

            {data.prep && (
              <Typography sx={{ mt: 1.5, fontSize: 13, color: 'text.secondary', lineHeight: 1.5 }}>
                <b style={{ color: 'text.primary' }}>Preparo escrito no documento:</b> {data.prep}
              </Typography>
            )}
          </Box>
        )}

        {done === null && !loading && !error && data && !data.handled && (
          <Box sx={{ mt: 1.5 }}>
            <Button fullWidth color="inherit" startIcon={<OpenInNewIcon />} onClick={() => void openSource()} sx={{ ...quietBtnSx, minHeight: 44 }}>
              Ver o documento que enviei
            </Button>
            {docError && <Typography role="alert" sx={{ fontSize: 13, fontWeight: 700, color: 'error.main', textAlign: 'center' }}>Não consegui abrir o documento. Verifique sua conexão.</Typography>}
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
          {!loading && !error && data?.handled && (
            <Button fullWidth color="inherit" onClick={close} sx={quietBtnSx}>Fechar</Button>
          )}
          {!loading && !error && data && !data.handled && (
            <>
              {saveError && (
                <Typography role="alert" sx={{ fontSize: 13, fontWeight: 700, color: 'error.main', textAlign: 'center' }}>
                  Não consegui salvar agora. Tente de novo em instantes.
                </Typography>
              )}
              {manual ? (
                <Button fullWidth variant="contained" startIcon={Icon} disabled={busy} onClick={() => void dismiss(copy.to)} sx={btnSx}>
                  {kind === 'prescription' ? 'Cadastrar à mão' : 'Registrar à mão'}
                </Button>
              ) : (
                <Button fullWidth variant="contained" startIcon={Icon} disabled={busy || !ready} onClick={() => void confirm()} sx={btnSx}>
                  {copy.confirm(chosen.length)}
                </Button>
              )}
              <Button fullWidth color="inherit" disabled={busy} onClick={() => void dismiss()} sx={quietBtnSx}>
                {kind === 'other' ? 'Tirar da lista' : 'Não quero, tirar da lista'}
              </Button>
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
