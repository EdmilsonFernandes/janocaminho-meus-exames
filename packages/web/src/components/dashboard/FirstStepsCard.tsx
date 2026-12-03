// "Seus primeiros passos" (plano de evolução, 03/12/26) — conserta o sumiço do checklist de ativação:
// ele desaparecia no instante do 1º envio, antes de a pessoa descobrir a IA e o convite do médico.
// Na 1ª semana depois do 1º exame (ou até completar/dispensar), este cartão compacto continua o
// roteiro: 1º exame lido (já marcado), "Tire 1 dúvida com a IA", "Convide seu médico". Mesma fonte
// de dados do ActivationChecklist (servidor). Dispensável: "×" grava checklistDismissedAt (PATCH).
import { useEffect, useState } from 'react';
import { Box, ButtonBase, IconButton, LinearProgress, Typography, alpha } from '@mui/material';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import MedicalServicesOutlinedIcon from '@mui/icons-material/MedicalServicesOutlined';
import { Frame, FramePanel } from '@/components/reui/frame';
import { IconTile } from '@/components/reui/icon-tile';
import { Badge } from '@/components/reui/badge';
import { useReuiThemeSync } from '@/components/reui/useReuiThemeSync';
import { useActivationProgress } from './ActivationChecklist';

export const FIRST_STEPS_DAYS = 7;
const DAY_MS = 86_400_000;
/** Quando a Home viu a conta com 1 exame pela 1ª vez (por paciente, neste aparelho). */
export const FIRST_EXAM_ANCHOR_KEY = (pid: string | null | undefined) => `dx_first_exam_at:${pid || 'anon'}`;

export interface FirstStepsWindowInput {
  /** Total de exames da conta (como a Home conta). */
  exams: number;
  /** Data do último exame LIDO (ISO). null = nenhum exame lido ainda (falhou, em leitura) → sem cartão. */
  lastExamAt: string | null;
  /** Data do 1º exame guardada numa visita anterior (ISO ou null). */
  anchorIso: string | null;
  dismissed: boolean;
  now?: number;
}

/** Pura: o cartão aparece na 1ª semana depois do 1º exame lido. Sem âncora guardada, só a conta com
 *  EXATAMENTE 1 exame lido começa a contar hoje (veterano com vários exames nunca vê). Devolve a
 *  âncora a guardar (null = nada a guardar). */
export function firstStepsWindow({ exams, lastExamAt, anchorIso, dismissed, now = Date.now() }: FirstStepsWindowInput): { show: boolean; anchorToSave: string | null; daysSince: number | null } {
  const no = { show: false, anchorToSave: null as string | null, daysSince: null as number | null };
  if (dismissed || exams < 1 || !lastExamAt) return no;
  let t = Date.parse(anchorIso ?? '');
  if (!Number.isFinite(t)) {
    if (exams !== 1) return no;
    t = now; // 1º exame lido visto agora: a semana começa hoje
  }
  const daysSince = Math.floor((now - t) / DAY_MS);
  if (daysSince < 0 || daysSince > FIRST_STEPS_DAYS) return { ...no, daysSince };
  return { show: true, anchorToSave: new Date(t).toISOString(), daysSince };
}

interface Step { key: string; title: string; sub: string; to: string; done: boolean; icon: React.ReactNode }

export interface FirstStepsCardProps {
  pid: string | null;
  exams: number;
  lastExamAt: string | null;
  /** checklistDismissedAt da conta (já dispensado em qualquer aparelho). */
  dismissed: boolean;
  onDismiss: () => void;
  onNavigate: (route: string) => void;
}

export function FirstStepsCard({ pid, exams, lastExamAt, dismissed, onDismiss, onNavigate }: FirstStepsCardProps) {
  useReuiThemeSync(); // tokens do ReUI (claro/escuro) seguem o tema do app
  const { aiUsed, doctorInvited } = useActivationProgress();
  const [anchor, setAnchor] = useState<string | null>(null);

  useEffect(() => {
    try { setAnchor(localStorage.getItem(FIRST_EXAM_ANCHOR_KEY(pid))); } catch { setAnchor(null); }
  }, [pid]);

  const win = firstStepsWindow({ exams, lastExamAt, anchorIso: anchor, dismissed });
  const anchorToSave = win.anchorToSave;
  useEffect(() => {
    if (!anchorToSave || anchorToSave === anchor) return;
    setAnchor(anchorToSave);
    try { localStorage.setItem(FIRST_EXAM_ANCHOR_KEY(pid), anchorToSave); } catch { /* sem armazenamento: vale só nesta visita */ }
  }, [anchorToSave, anchor, pid]);

  const steps: Step[] = [
    { key: 'exam', title: '1º exame lido', sub: 'A IA já explicou cada valor', to: '/exams', done: true, icon: <UploadFileOutlinedIcon /> },
    { key: 'ai', title: 'Tire 1 dúvida com a IA', sub: 'Pergunte qualquer coisa sobre o seu exame', to: '/chat', done: aiUsed === true, icon: <AutoAwesomeOutlinedIcon /> },
    { key: 'doctor', title: 'Convide seu médico', sub: 'Ele acompanha sua evolução pelo portal dele', to: '/medicos', done: doctorInvited === true, icon: <MedicalServicesOutlinedIcon /> },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const complete = doneCount === steps.length;

  if (!win.show || complete) return null;

  return (
    <Frame className="mt-2" data-testid="first-steps" role="region" aria-label="Seus primeiros passos">
      <FramePanel className="flex flex-col gap-2 p-4">
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Typography component="h2" sx={{ fontFamily: 'Poppins, Inter, sans-serif', fontWeight: 700, fontSize: 16, lineHeight: 1.2, flex: 1, minWidth: 0 }}>
            Seus primeiros passos
          </Typography>
          <Badge variant="primary-light" size="lg">{doneCount} de {steps.length}</Badge>
          <IconButton aria-label="Dispensar primeiros passos" onClick={onDismiss} sx={{ width: 44, height: 44, color: 'text.disabled', mt: -0.5, mb: -0.5 }}>
            <CloseRoundedIcon sx={{ fontSize: 18 }} />
          </IconButton>
        </Box>
        <LinearProgress
          variant="determinate"
          value={Math.round((doneCount / steps.length) * 100)}
          aria-label={`${doneCount} de ${steps.length} passos feitos`}
          sx={{ height: 6, borderRadius: 3, bgcolor: (t) => alpha(t.palette.primary.main, 0.12), '& .MuiLinearProgress-bar': { borderRadius: 3, background: 'linear-gradient(90deg,#20b2aa,#178f89)' } }}
        />
        <Box sx={{ display: 'flex', flexDirection: 'column' }}>
          {steps.map((s, i) => (
            <ButtonBase
              key={s.key}
              onClick={() => onNavigate(s.to)}
              disabled={s.done}
              aria-label={s.done ? `${s.title} — concluído` : `${s.title}. ${s.sub}. Abrir`}
              sx={{
                width: '100%', minHeight: 52, px: 0.5, py: 0.75, textAlign: 'left', gap: 1.25,
                display: 'flex', alignItems: 'center', opacity: s.done ? 0.66 : 1, cursor: s.done ? 'default' : 'pointer',
                '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' },
                ...(i > 0 ? { borderTop: '1px solid', borderColor: 'divider' } : {}),
              }}
            >
              <IconTile variant={s.done ? 'solid' : 'soft'} size="default" className={s.done ? '' : 'text-primary'} aria-hidden="true">
                {s.done ? <CheckRoundedIcon /> : s.icon}
              </IconTile>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontSize: 14, fontWeight: 700, lineHeight: 1.25, color: 'text.primary' }}>
                  {s.title}
                </Typography>
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary', lineHeight: 1.35, mt: 0.25 }}>{s.sub}</Typography>
              </Box>
              {!s.done && <ChevronRightRoundedIcon sx={{ color: 'text.disabled', flexShrink: 0 }} />}
            </ButtonBase>
          ))}
        </Box>
      </FramePanel>
    </Frame>
  );
}

export default FirstStepsCard;
