/**
 * Convite de lembrete para repetir o exame (evolução 03/12/26 — frente EXAM; Ideia 1 da pesquisa
 * de retenção — "convite no momento aha"). Fica logo depois da leitura/sumário do exame e aparece
 * UMA vez, quando:
 *   - o exame tem ao menos um valor fora da faixa (regra do servidor: 3 meses);
 *   - ainda não existe lembrete de repetição para ele na agenda;
 *   - a pessoa não respondeu "Agora não" nos últimos 30 dias (localStorage, por exame e por usuário);
 *   - o prazo ainda está no futuro (exame antigo não pergunta — o "próximo exame" da Home já avisa).
 *
 * "Sim" cria o lembrete pela API que a agenda já usa (POST /api/reminders, type 'exame', título
 * "Refazer <exame>", paciente do exame, 09:00 do dia do prazo). "Escolher data" leva ao formulário
 * de novo lembrete da agenda. "Agora não" só adia — nunca cria nada.
 *
 * Saúde: o app educa, não prescreve — o texto devolve o prazo ao médico. As regras de decisão são
 * puras (utils/retestInvite.ts, testadas); este cartão busca os fatos e desenha.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Stack, Typography } from '@mui/material';
import EventRepeatRoundedIcon from '@mui/icons-material/EventRepeatRounded';
import { Frame, FrameHeader, FramePanel } from '@/components/reui/frame';
import { IconTile } from '@/components/reui/patterns';
import { useReuiThemeSync } from '@/components/reui/useReuiThemeSync';
import { SecondaryButton } from '../SecondaryButton';
import { API_URL, token } from '../../config';
import { fmtDateShort } from '../../utils/format';
import { snackbar } from '../ConfirmDialog';
import {
  currentUserId, daysUntil, isRetestReminder, readRetestSnooze, retestDueAt, retestPrimaryLabel, retestReminderPayload,
  safeLocalStorage, shouldShowRetestInvite, snoozeRetestInvite, type ReminderLike,
} from '../../utils/retestInvite';

/** Título de cartão no nível dos outros da tela do exame (Poppins 17/700). */
const SECTION_TITLE = { component: 'h2', fontFamily: '"Poppins", sans-serif', fontWeight: 700, fontSize: 17, lineHeight: 1.25 } as const;
const TEXT_BTN = { minHeight: 44, borderRadius: '12px', textTransform: 'none', fontWeight: 700, fontSize: 14, color: 'text.secondary' } as const;

export interface RetestInviteExam {
  id: string;
  title?: string | null;
  patientId: string;
  performedAt?: string | null;
  createdAt?: string | null;
}

export interface RetestFacts {
  /** Prazo de repetição (ISO): o do servidor quando o plano é deste exame; senão, 3 meses da data do exame. */
  dueAt: string | null;
  days: number | null;
  hasRetestReminder: boolean;
}

/** Fatos do convite a partir das respostas já buscadas (puro — a agenda e o plano de reteste). */
export function factsFromResponses(exam: RetestInviteExam, reminders: unknown, plan: unknown, now: Date = new Date()): RetestFacts {
  const hasRetestReminder = Array.isArray(reminders) && reminders.some((r) => isRetestReminder(r as ReminderLike, exam.title));
  let dueAt = retestDueAt(exam.performedAt ?? exam.createdAt);
  const p = (plan as { plan?: { examId?: unknown; dueAt?: unknown } } | null)?.plan;
  if (p && p.examId === exam.id && typeof p.dueAt === 'string' && !Number.isNaN(Date.parse(p.dueAt))) dueAt = p.dueAt;
  return { dueAt, days: dueAt ? daysUntil(dueAt, now) : null, hasRetestReminder };
}

interface ViewProps {
  examDateLabel: string;
  dueDateLabel: string;
  /** Dias até o prazo (≥ 1 — prazo no passado não chega aqui). */
  days: number;
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onPickDate: () => void;
  onDismiss: () => void;
}

/** Apresentação pura do convite (sem rede, sem router) — o HTML é o contrato testado. */
export const RetestInviteView = ({ examDateLabel, dueDateLabel, days, busy = false, error = null, onConfirm, onPickDate, onDismiss }: ViewProps) => {
  const themeClass = useReuiThemeSync();
  return (
    <Box className={`reui-scope ${themeClass}`} data-testid="retest-invite" sx={{ mt: 2, minWidth: 0 }}>
      <Frame>
        <FrameHeader>
          <Stack direction="row" spacing={1.25} alignItems="flex-start" sx={{ minWidth: 0 }}>
            <Box sx={{ flexShrink: 0 }} aria-hidden="true">
              <IconTile tone="primary" size="lg">
                <EventRepeatRoundedIcon sx={{ fontSize: 22 }} />
              </IconTile>
            </Box>
            <Stack spacing={0.5} sx={{ minWidth: 0, flex: 1 }}>
              <Typography {...SECTION_TITLE}>Quer que eu lembre de repetir este exame?</Typography>
              <Typography variant="body2" sx={{ color: 'text.secondary', lineHeight: 1.5 }}>
                Muitos médicos pedem para repetir em 3 meses quando algum valor sai da faixa — o prazo certo é o que o seu médico indicar.
              </Typography>
              <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700 }} data-testid="retest-invite-dates">
                Exame de {examDateLabel} · lembrete para {dueDateLabel}
              </Typography>
            </Stack>
          </Stack>
        </FrameHeader>
        <FramePanel>
          <Stack spacing={0.75} sx={{ px: { xs: 2, sm: 3 }, py: 2 }}>
            {error && (
              <Typography role="alert" data-testid="retest-invite-error" sx={{ fontSize: 14, fontWeight: 700, lineHeight: 1.5, color: (t) => (t.palette.mode === 'dark' ? '#f87171' : '#b91c1c') }}>
                {error}
              </Typography>
            )}
            {/* Ação principal do convite no estilo secundário da tela: o destaque continua sendo "Gerar resumo". */}
            <SecondaryButton disabled={busy} onClick={onConfirm} startIcon={<EventRepeatRoundedIcon />}
              sx={{ minHeight: 44, whiteSpace: 'normal', textAlign: 'left' }} data-testid="retest-invite-confirm">
              {busy ? 'Salvando…' : retestPrimaryLabel(days)}
            </SecondaryButton>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={0.5} useFlexGap>
              <Button onClick={onPickDate} disabled={busy} sx={{ ...TEXT_BTN, flex: { xs: 1, sm: '0 0 auto' } }} data-testid="retest-invite-pick-date">
                Escolher data
              </Button>
              <Button onClick={onDismiss} disabled={busy} sx={{ ...TEXT_BTN, flex: { xs: 1, sm: '0 0 auto' } }} data-testid="retest-invite-dismiss">
                Agora não
              </Button>
            </Stack>
          </Stack>
        </FramePanel>
      </Frame>
    </Box>
  );
};

interface CardProps {
  exam: RetestInviteExam;
  /** O exame tem ao menos um valor fora da faixa (a tela já calcula). */
  hasAbnormal: boolean;
}

export const RetestInviteCard = ({ exam, hasAbnormal }: CardProps) => {
  useReuiThemeSync(); // ReUI dentro da tela MUI: carrega os tokens e acompanha o tema claro/escuro
  const navigate = useNavigate();
  const [facts, setFacts] = useState<RetestFacts | null>(null);
  const [decision, setDecision] = useState<'pending' | 'show' | 'hide'>('pending');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const { id: examId, patientId, title, performedAt, createdAt } = exam;
  useEffect(() => {
    let active = true;
    setDecision('pending'); setFacts(null); setErr(null);
    if (!hasAbnormal || !patientId) { setDecision('hide'); return; }
    const headers = { Authorization: `Bearer ${token()}` };
    void (async () => {
      // A agenda diz se já existe o lembrete; o plano de reteste do servidor diz o prazo (mesma regra: 3 meses).
      const [rem, plan] = await Promise.allSettled([
        fetch(`${API_URL}/reminders?patientId=${encodeURIComponent(patientId)}&_start=0&_end=500`, { headers }),
        fetch(`${API_URL}/retest?patientId=${encodeURIComponent(patientId)}`, { headers }),
      ]);
      if (!active) return;
      // Sem saber se já existe o lembrete, não pergunta (evita duplicar o que a pessoa já criou).
      if (rem.status !== 'fulfilled' || !rem.value.ok) { setDecision('hide'); return; }
      const reminders = await rem.value.json().catch(() => null);
      const planJson = plan.status === 'fulfilled' && plan.value.ok ? await plan.value.json().catch(() => null) : null;
      if (!active) return;
      const f = factsFromResponses({ id: examId, title, patientId, performedAt, createdAt }, reminders, planJson);
      setFacts(f);
      const snoozedAt = readRetestSnooze(safeLocalStorage(), currentUserId(), examId);
      setDecision(shouldShowRetestInvite({ hasAbnormal, hasRetestReminder: f.hasRetestReminder, snoozedAt, dueAt: f.dueAt }) ? 'show' : 'hide');
    })();
    return () => { active = false; };
  }, [examId, patientId, title, performedAt, createdAt, hasAbnormal]);

  const confirm = async () => {
    if (busy || !facts?.dueAt) return;
    setBusy(true); setErr(null);
    let r: Response;
    try {
      r = await fetch(`${API_URL}/reminders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
        body: JSON.stringify(retestReminderPayload({ examTitle: title, patientId, dueAt: facts.dueAt })),
      });
    } catch {
      setErr('Sem conexão — o lembrete não foi criado. Verifique sua internet e tente de novo.');
      setBusy(false);
      return;
    }
    if (!r.ok) {
      const d = (await r.json().catch(() => ({}))) as { error?: unknown; message?: unknown };
      setErr(typeof d.error === 'string' && d.error ? d.error : typeof d.message === 'string' && d.message ? d.message : 'Não foi possível salvar o lembrete. Tente de novo.');
      setBusy(false);
      return;
    }
    snackbar({ message: `Lembrete criado para ${fmtDateShort(facts.dueAt)}.`, severity: 'success' });
    setBusy(false);
    setDecision('hide');
  };

  const dismiss = () => {
    snoozeRetestInvite(safeLocalStorage(), currentUserId(), examId); // 30 dias sem perguntar deste exame
    setDecision('hide');
  };

  // Pendente, oculto (regra disse não) ou sem prazo: não ocupa espaço.
  if (decision !== 'show' || !facts?.dueAt || facts.days == null) return null;

  return (
    <RetestInviteView
      examDateLabel={fmtDateShort(performedAt ?? createdAt)}
      dueDateLabel={fmtDateShort(facts.dueAt)}
      days={facts.days}
      busy={busy}
      error={err}
      onConfirm={confirm}
      // A agenda abre na aba de lembretes (tipo "exame" já selecionado no formulário "Novo").
      onPickDate={() => navigate('/lembretes?tab=lembretes')}
      onDismiss={dismiss}
    />
  );
};

export default RetestInviteCard;
