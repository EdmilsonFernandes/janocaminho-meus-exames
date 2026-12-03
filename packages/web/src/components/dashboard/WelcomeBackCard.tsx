// "Bom te ver de volta" (plano de evolução, 03/12/26) — cartão acolhedor para quem ficou 14 dias
// ou mais sem abrir o app. Situa no tempo (há quanto tempo foi o último exame, com o dado que a
// Home já tem — nunca um número sem data) e dá dois caminhos: enviar um exame novo ou rever o
// resumo. Sem culpa, sem cobrança. Dispensável: o "×" grava "welcome-back" em hiddenCards (PATCH),
// então não volta em nenhum aparelho. A visita é datada em quem monta (DashboardV2).
import { Box, Button, IconButton, Stack, Typography } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import WavingHandRoundedIcon from '@mui/icons-material/WavingHandRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import { Frame, FramePanel } from '@/components/reui/frame';
import { IconTile } from '@/components/reui/icon-tile';
import { useReuiThemeSync } from '@/components/reui/useReuiThemeSync';
import { homeExamRecency } from '../../utils/homeRecency';

export const WELCOME_BACK_KEY = 'welcome-back';
export const WELCOME_BACK_MIN_DAYS = 14;
const DAY_MS = 86_400_000;

/** Pura: a visita de hoje merece o cartão? `prevVisitIso` = data da visita anterior (null = 1ª visita). */
export function welcomeBackDecision(
  prevVisitIso: string | null | undefined,
  now = Date.now(),
  dismissed = false,
): { show: boolean; awayDays: number | null } {
  if (dismissed || !prevVisitIso) return { show: false, awayDays: null };
  const prev = Date.parse(prevVisitIso);
  if (!Number.isFinite(prev) || prev > now) return { show: false, awayDays: null };
  const awayDays = Math.floor((now - prev) / DAY_MS);
  return { show: awayDays >= WELCOME_BACK_MIN_DAYS, awayDays };
}

/** Pura: "há quanto tempo" legível para o tempo longe do app (dias → semanas → meses). */
export function awayLabel(days: number): string {
  if (days < 30) return days === 1 ? '1 dia' : `${days} dias`;
  if (days < 60) return `${Math.round(days / 7)} semanas`;
  const months = Math.round(days / 30);
  return months <= 1 ? '1 mês' : `${months} meses`;
}

/** Pura: frase do último exame — "hoje", "há 5 meses" (describeRecency); sem exame, diz que não há. */
export function lastExamLine(lastExamAt: string | null | undefined, now = Date.now()): string {
  const r = homeExamRecency(lastExamAt, now);
  if (!r.relative) return 'Você ainda não tem exame guardado aqui.';
  return `Seu último exame foi ${r.relative}.`;
}

export interface WelcomeBackCardProps {
  firstName?: string | null;
  exams: number;
  /** Data (ISO) do último exame lido — a mesma do herói. */
  lastExamAt: string | null;
  awayDays: number;
  onDismiss: () => void;
  onNavigate: (route: string) => void;
}

export function WelcomeBackCard({ firstName, exams, lastExamAt, awayDays, onDismiss, onNavigate }: WelcomeBackCardProps) {
  useReuiThemeSync(); // tokens do ReUI (claro/escuro) seguem o tema do app
  // Contagem e leitura vêm de fontes diferentes: "1 exame" sem data de leitura = envio que ainda
  // não foi lido (falhou, em leitura) — nunca dizer "não tem exame" nem "último exame foi…".
  const countLine = exams === 1 ? '1 exame continua guardado.' : exams > 1 ? `${exams} exames continuam guardados.` : '';
  const readLine = exams > 0 && !lastExamAt ? 'Seu último envio ainda não foi lido.' : lastExamLine(lastExamAt);
  const sentence = `Faz ${awayLabel(awayDays)} que você não abre o app. ${[countLine, readLine].filter(Boolean).join(' ')}`.trim();
  return (
    <Frame className="mt-2" data-testid="welcome-back" role="region" aria-label="Bom te ver de volta">
      <FramePanel className="flex flex-col gap-3 p-4">
        <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5 }}>
          <IconTile variant="soft" size="lg" className="text-primary mt-0.5" aria-hidden="true">
            <WavingHandRoundedIcon />
          </IconTile>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography component="h2" sx={{ fontFamily: 'Poppins, Inter, sans-serif', fontWeight: 700, fontSize: 17, lineHeight: 1.2 }}>
              Bom te ver de volta{firstName ? `, ${firstName}` : ''}
            </Typography>
            <Typography sx={{ fontSize: 13.5, color: 'text.secondary', mt: 0.5, lineHeight: 1.45 }}>
              {sentence}
            </Typography>
          </Box>
          <IconButton aria-label="Dispensar boas-vindas" onClick={onDismiss} sx={{ width: 44, height: 44, flexShrink: 0, color: 'text.disabled', mt: -0.5, mr: -1 }}>
            <CloseRoundedIcon sx={{ fontSize: 18 }} />
          </IconButton>
        </Box>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: 'stretch' }}>
          <Button
            variant="contained"
            disableElevation
            onClick={() => onNavigate('/exams/create')}
            startIcon={<UploadFileRoundedIcon />}
            sx={{ minHeight: 44, borderRadius: '12px', textTransform: 'none', fontWeight: 700, px: 2, background: 'linear-gradient(135deg,#20b2aa,#178f89)', '&:hover': { background: 'linear-gradient(135deg,#178f89,#178f89)' } }}
          >
            Enviar exame novo
          </Button>
          <Button onClick={() => onNavigate('/relatorio')} sx={{ minHeight: 44, borderRadius: '12px', textTransform: 'none', fontWeight: 700, px: 2, color: 'text.primary', borderColor: 'divider' }} variant="outlined">
            Ver meu resumo
          </Button>
        </Stack>
      </FramePanel>
    </Frame>
  );
}

export default WelcomeBackCard;
