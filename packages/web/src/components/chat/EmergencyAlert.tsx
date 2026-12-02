/**
 * Cartão de socorro do chat (02/12/26) — a "rede de emergência".
 *
 * Aparece na hora em que a pessoa envia uma mensagem com frase de sintoma grave
 * ("estou com dor no peito") ou de crise ("quero me matar"), SEM esperar a IA, e nunca some:
 * nem quando a IA falha, nem quando falta crédito, nem quando a conexão cai.
 *
 * Por que existe: as regras da IA mandam "não alarme" e nunca dizer que algo é grave — sem isto,
 * a resposta dependia só do modelo. A detecção é a MESMA do servidor (`detectEmergency`, pacote
 * shared), então o cartão e a regra que a IA recebe nunca divergem.
 *
 * Tom (risco 3 do health-human-factors — nem falsa urgência nem falsa calma): o texto é
 * CONDICIONAL ("se isso está acontecendo com você agora"), porque a mesma frase pode ser uma
 * pergunta sobre outra pessoa ou sobre o que já passou. Uma ação principal por cartão (ligar),
 * alvos de 48px, cor nunca sozinha (ícone + título).
 */
import { Box, Link, Stack, Typography } from '@mui/material';
import { useTranslate } from 'react-admin';
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder';
import LocalHospitalOutlinedIcon from '@mui/icons-material/LocalHospitalOutlined';
import PhoneInTalkIcon from '@mui/icons-material/PhoneInTalk';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import SearchOutlinedIcon from '@mui/icons-material/SearchOutlined';
import type { SxProps, Theme } from '@mui/material/styles';
import type { EmergencyKind } from '@meus-exames/shared';
import { tealText } from '../../theme';

/** Link-botão de 48px. `tel:` funciona no navegador e no APK (mesmo caminho da Ficha de Emergência). */
const actionLink: SxProps<Theme> = {
  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1, flex: 1,
  minHeight: 48, px: 1.5, borderRadius: '12px', fontWeight: 800, fontSize: 14, textAlign: 'left',
};
/** Ação principal: sólida na cor de erro (contraste garantido pelo tema nos dois modos). */
const primaryAction: SxProps<Theme> = {
  ...actionLink, bgcolor: 'error.main', color: 'error.contrastText',
  '&:hover, &:focus-visible': { bgcolor: 'error.dark', color: 'error.contrastText' },
};
/** Ação secundária de emergência: contorno, mesmo tom. Texto escuro no claro / claro no escuro. */
const emergencySecondary: SxProps<Theme> = {
  ...actionLink, border: '1.5px solid', borderColor: 'error.main',
  color: (t) => (t.palette.mode === 'dark' ? '#fca5a5' : '#991b1b'),
  '&:hover, &:focus-visible': { bgcolor: 'rgba(220,38,38,.10)' },
};
/** Crise: o mesmo recurso da tela de saúde mental — presença, não pânico (teal da marca). */
const crisisAction: SxProps<Theme> = {
  ...actionLink, border: '1.5px solid', borderColor: 'rgba(32,178,170,.55)', bgcolor: 'rgba(32,178,170,.10)',
  color: (t) => tealText(t.palette.mode),
  '&:hover, &:focus-visible': { bgcolor: 'rgba(32,178,170,.18)' },
};
const cardBase: SxProps<Theme> = {
  p: 2, borderRadius: '14px', border: '1.5px solid', textAlign: 'left',
};

const MAPS_SEARCH = 'https://www.google.com/maps/search/pronto+socorro+mais+pr%C3%B3ximo';

const EmergencyCard = () => {
  const t = useTranslate();
  return (
    <Box component="section" role="alert" aria-label={t('chat.emergency.title')}
      sx={{ ...cardBase, borderColor: 'rgba(220,38,38,.55)', bgcolor: 'rgba(220,38,38,.07)' }}>
      <Stack direction="row" spacing={1.25} alignItems="flex-start">
        <LocalHospitalOutlinedIcon sx={{ fontSize: 22, color: 'error.main', mt: '2px' }} aria-hidden="true" />
        <Typography component="p" sx={{ fontSize: 15, fontWeight: 800, lineHeight: 1.4, color: 'text.primary' }}>
          {t('chat.emergency.title')}
        </Typography>
      </Stack>
      <Typography sx={{ fontSize: 14, lineHeight: 1.55, mt: 0.75, color: 'text.primary' }}>
        {t('chat.emergency.text')}
      </Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1.5 }}>
        <Link href="tel:192" underline="none" sx={primaryAction}
          aria-label={`${t('chat.emergency.call')} — ${t('chat.emergency.title')}`}>
          <PhoneInTalkIcon sx={{ fontSize: 20 }} aria-hidden="true" />
          {t('chat.emergency.call')}
        </Link>
        <Link href={MAPS_SEARCH} target="_blank" rel="noopener noreferrer" underline="none" sx={emergencySecondary}
          title={t('chat.emergency.find_hint')}>
          <SearchOutlinedIcon sx={{ fontSize: 20 }} aria-hidden="true" />
          {t('chat.emergency.find')}
        </Link>
      </Stack>
    </Box>
  );
};

const CrisisCard = () => {
  const t = useTranslate();
  return (
    <Box component="section" role="alert" aria-label={t('chat.crisis.title')}
      sx={{ ...cardBase, borderColor: 'rgba(32,178,170,.45)', bgcolor: 'rgba(32,178,170,.08)' }}>
      <Stack direction="row" spacing={1.25} alignItems="flex-start">
        <FavoriteBorderIcon sx={{ fontSize: 20, color: (th) => tealText(th.palette.mode), mt: '2px' }} aria-hidden="true" />
        <Typography component="p" sx={{ fontSize: 15, fontWeight: 800, lineHeight: 1.4, color: 'text.primary' }}>
          {t('chat.crisis.title')}
        </Typography>
      </Stack>
      <Typography sx={{ fontSize: 14, lineHeight: 1.55, mt: 0.75, color: 'text.primary' }}>
        {t('chat.crisis.text')}
      </Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1.5 }}>
        <Link href="tel:188" underline="none" sx={crisisAction}
          aria-label={`${t('chat.crisis.call')} — ${t('chat.crisis.title')}`}>
          <PhoneInTalkIcon sx={{ fontSize: 20 }} aria-hidden="true" />
          {t('chat.crisis.call')}
        </Link>
        <Link href="https://www.cvv.org.br/" target="_blank" rel="noopener noreferrer" underline="none" sx={crisisAction}>
          <ChatBubbleOutlineIcon sx={{ fontSize: 20 }} aria-hidden="true" />
          {t('chat.crisis.chat')}
        </Link>
      </Stack>
      <Typography sx={{ fontSize: 13, mt: 1.25, lineHeight: 1.55, color: 'text.secondary' }}>
        {t('chat.crisis.urgent')}
      </Typography>
    </Box>
  );
};

/**
 * `kinds` vem de `detectEmergency` (envio local, para não esperar a rede) ou do servidor
 * (evento `emergency` do stream / histórico salvo). Ordem fixa: emergência antes de crise —
 * a ligação de socorro é a ação mais urgente quando as duas vêm juntas.
 */
export const EmergencyAlert = ({ kinds }: { kinds: readonly EmergencyKind[] }) => {
  const hasEmergency = kinds.includes('emergency');
  const hasCrisis = kinds.includes('crisis');
  if (!hasEmergency && !hasCrisis) return null;
  return (
    <Stack spacing={1} sx={{ mb: 1.5 }}>
      {hasEmergency && <EmergencyCard />}
      {hasCrisis && <CrisisCard />}
    </Stack>
  );
};
