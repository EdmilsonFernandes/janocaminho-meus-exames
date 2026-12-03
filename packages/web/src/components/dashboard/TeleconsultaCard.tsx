import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box,
  Stack,
  Typography,
  Button,
  Chip,
  IconButton,
  Tooltip,
  Avatar,
  useTheme,
} from '@mui/material';
import VideocamRoundedIcon from '@mui/icons-material/VideocamRounded';
import AccessTimeRoundedIcon from '@mui/icons-material/AccessTimeRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import LockRoundedIcon from '@mui/icons-material/LockRounded';
import MicNoneRoundedIcon from '@mui/icons-material/MicNoneRounded';
import VerifiedRoundedIcon from '@mui/icons-material/VerifiedRounded';
import ArrowForwardRoundedIcon from '@mui/icons-material/ArrowForwardRounded';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import { useUpcomingTeleconsulta } from '../../hooks/useUpcomingTeleconsulta';
import { openTelemedicinaRoom } from '../../utils/telemedicina';
import { doctorPhotoUrl } from '../../config';
import { safeAvatar } from '../../utils/safeAvatar';
import { AppCard } from '../AppCard';
import { tealText } from '../../theme';
import { copyText } from '../../utils/copyText';

export const TeleconsultaCard: React.FC = () => {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';
  const navigate = useNavigate();
  const tele = useUpcomingTeleconsulta();
  const [copied, setCopied] = useState(false);

  // Se não houver teleconsulta agendada ou ao vivo, não exibe o card
  if (tele.status === 'none' || !tele.item) {
    return null;
  }

  const isLive = tele.status === 'live';
  const isToday = tele.status === 'today';

  const handleJoin = () => {
    if (tele.item?.linkUrl) {
      void openTelemedicinaRoom(tele.item.linkUrl);
    } else if (tele.item?.id) {
      navigate(`/teleconsulta/${tele.item.id}`);
    } else {
      // Fallback (03/12, NAV): era /telemedicina — rota inexistente (404). A lista de consultas é onde a teleconsulta vive.
      navigate('/consultas');
    }
  };

  const handleCopyCode = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (tele.roomCode) {
      void copyText(tele.roomCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const doctorDisplayName = tele.doctorName
    ? tele.doctorName.toLowerCase().startsWith('dr')
      ? tele.doctorName
      : `Dr(a). ${tele.doctorName}`
    : 'Consulta médica online';

  const rawCrm = String(tele.item?.doctor?.crm ?? '').trim();
  const crmHasUf = /-?\b[A-Za-z]{2}$/.test(rawCrm);
  const doctorCrm = rawCrm
    ? `CRM ${rawCrm}${!crmHasUf && tele.item?.doctor?.crmUf ? `-${tele.item.doctor.crmUf}` : ''}`
    : null;

  // Foto REAL do médico — PAYLOAD primeiro (doctor.photoUrl vem no /reminders e não
  // depende de vínculo/share; a rota autenticada /doctor/photo/:id falha 403 p/ médico
  // sem share — agendamentos do próprio paciente — e o card caía na inicial; inconsistente
  // com a Agenda, que usa o payload). Rota vira fallback; sem nada → inicial (safeAvatar).
  // Fix 05/11 (foto do médico nunca aparecia pro paciente): photoUrl do payload é
  // REF DE STORAGE (key S3 em prod "/fotos-doctor/..." ou path absoluto) — NÃO é URL
  // de <img>. src SEMPRE pela rota /doctor/photo/:id (serve arquivo local OU redirect
  // pro S3 presigned; aceita token de paciente — provado no QA local).
  const docId = tele.item?.doctor?.id || tele.item?.createdByDoctorId;
  const docPhoto = safeAvatar(docId ? doctorPhotoUrl(String(docId)) : undefined, doctorDisplayName);

  return (
    <AppCard
      sx={{
        p: { xs: 2.25, md: 2.75 },
        position: 'relative',
        overflow: 'hidden',
        bgcolor: isDark ? '#0f172a' : '#ffffff',
        color: isDark ? '#f8fafc' : '#0f172a',
        border: '1.5px solid',
        borderColor: isLive
          ? isDark ? 'rgba(16, 185, 129, 0.45)' : 'rgba(16, 185, 129, 0.35)'
          : isDark ? 'rgba(13, 148, 136, 0.35)' : 'rgba(13, 148, 136, 0.22)',
        boxShadow: isLive
          ? isDark ? '0 12px 36px rgba(0, 0, 0, 0.5)' : '0 12px 36px rgba(16, 185, 129, 0.12)'
          : isDark ? '0 8px 30px rgba(0, 0, 0, 0.4)' : '0 8px 26px rgba(13, 148, 136, 0.08)',
        borderRadius: '20px',
        transition: 'transform 0.25s ease, opacity 0.25s ease, box-shadow 0.25s ease, background-color 0.25s ease, border-color 0.25s ease, color 0.25s ease',
        '&:hover': {
          borderColor: '#0d9488',
          boxShadow: isDark
            ? '0 14px 40px rgba(0, 0, 0, 0.6)'
            : '0 14px 36px rgba(13, 148, 136, 0.14)',
        },
      }}
    >
      {/* Ambient gradient glow decorativo */}
      <Box
        sx={{
          position: 'absolute',
          top: -60,
          right: -60,
          width: 170,
          height: 170,
          borderRadius: '50%',
          background: isLive
            ? 'radial-gradient(circle, rgba(16, 185, 129, 0.18) 0%, transparent 70%)'
            : 'radial-gradient(circle, rgba(13, 148, 136, 0.14) 0%, transparent 70%)',
          pointerEvents: 'none',
        }}
      />

      {/* Top Header do Card: Status pill + Horário */}
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 2 }}>
        <Stack direction="row" alignItems="center" spacing={0.75} sx={{ minWidth: 0, flex: 1 }}>
          {isLive ? (
            <Chip
              size="small"
              icon={
                <Box
                  sx={{
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    bgcolor: '#10b981',
                    animation: 'tcPulse 1.6s infinite',
                    '@keyframes tcPulse': {
                      '0%, 100%': { opacity: 1, transform: 'scale(1)' },
                      '50%': { opacity: 0.4, transform: 'scale(1.4)' },
                    },
                    '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
                  }}
                />
              }
              label="SALA LIBERADA"
              sx={{
                flexShrink: 0,
                whiteSpace: 'nowrap',
                bgcolor: isDark ? 'rgba(16, 185, 129, 0.15)' : 'rgba(16, 185, 129, 0.10)',
                color: isDark ? '#34d399' : '#059669',
                fontWeight: 800,
                fontSize: 12,
                border: '1px solid',
                borderColor: isDark ? 'rgba(52, 211, 153, 0.3)' : 'rgba(16, 185, 129, 0.3)',
                letterSpacing: '0.03em',
                '& .MuiChip-label': { px: 0.9, whiteSpace: 'nowrap' },
              }}
            />
          ) : isToday ? (
            <Chip
              size="small"
              icon={<AccessTimeRoundedIcon sx={{ fontSize: '14px !important', color: '#0d9488 !important' }} />}
              label="HOJE"
              sx={{
                flexShrink: 0,
                whiteSpace: 'nowrap',
                bgcolor: isDark ? 'rgba(13, 148, 136, 0.18)' : 'rgba(13, 148, 136, 0.10)',
                color: isDark ? '#2dd4bf' : '#0f766e',
                fontWeight: 800,
                fontSize: 12,
                border: '1px solid rgba(13, 148, 136, 0.3)',
                letterSpacing: '0.04em',
                '& .MuiChip-label': { px: 0.9, whiteSpace: 'nowrap' },
              }}
            />
          ) : (
            <Chip
              size="small"
              icon={<CalendarMonthRoundedIcon sx={{ fontSize: '14px !important', color: '#0d9488 !important' }} />}
              label="CONSULTA AGENDADA"
              sx={{
                flexShrink: 0,
                whiteSpace: 'nowrap',
                bgcolor: isDark ? 'rgba(13, 148, 136, 0.15)' : 'rgba(13, 148, 136, 0.08)',
                color: isDark ? '#2dd4bf' : '#0d9488',
                fontWeight: 700,
                fontSize: 12,
                border: '1px solid rgba(13, 148, 136, 0.25)',
                '& .MuiChip-label': { px: 0.9, whiteSpace: 'nowrap' },
              }}
            />
          )}

          {isLive ? (
            <Typography noWrap sx={{ fontSize: 12, fontWeight: 700, color: isDark ? '#34d399' : '#059669' }}>
              • Médico aguardando
            </Typography>
          ) : tele.relativeLabel ? (
            <Typography noWrap sx={{ fontSize: 12, fontWeight: 700, color: 'text.secondary' }}>
              {tele.relativeLabel}
            </Typography>
          ) : null}
        </Stack>

        {tele.roomCode && (
          <Tooltip title={copied ? 'Código copiado!' : 'Copiar código da sala'}>
            <Chip
              size="small"
              onClick={handleCopyCode}
              icon={
                copied ? (
                  <CheckCircleRoundedIcon sx={{ fontSize: '13px !important', color: '#10b981 !important' }} />
                ) : (
                  <ContentCopyRoundedIcon sx={{ fontSize: '13px !important', color: 'text.secondary !important' }} />
                )
              }
              label={`Sala #${tele.roomCode}`}
              sx={{
                flexShrink: 0,
                whiteSpace: 'nowrap',
                bgcolor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.05)',
                color: 'text.primary',
                fontSize: 12,
                fontFamily: 'monospace',
                fontWeight: 700,
                cursor: 'pointer',
                height: 24,
                border: '1px solid',
                borderColor: isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.08)',
                '&:hover': {
                  bgcolor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.09)',
                },
                '& .MuiChip-label': { px: 0.8, whiteSpace: 'nowrap' },
              }}
            />
          </Tooltip>
        )}
      </Stack>

      {/* Conteúdo Principal: Perfil do Médico & Especialidade */}
      <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2.25 }}>
        <Box sx={{ position: 'relative', flexShrink: 0 }}>
          <Avatar
            src={docPhoto}
            alt={doctorDisplayName}
            sx={{
              width: { xs: 52, sm: 60 },
              height: { xs: 52, sm: 60 },
              borderRadius: '18px',
              bgcolor: isDark ? 'rgba(13, 148, 136, 0.2)' : 'rgba(13, 148, 136, 0.12)',
              color: '#0d9488',
              fontSize: 22,
              fontWeight: 800,
              border: '2px solid',
              borderColor: isLive ? '#10b981' : isDark ? 'rgba(13, 148, 136, 0.35)' : 'rgba(13, 148, 136, 0.25)',
            }}
          >
            {doctorDisplayName.replace(/^dr\(a\)\.\s*/i, '').charAt(0).toUpperCase() || '🩺'}
          </Avatar>
          {isLive && (
            <Box
              sx={{
                position: 'absolute',
                bottom: -2,
                right: -2,
                width: 14,
                height: 14,
                borderRadius: '50%',
                bgcolor: '#10b981',
                border: '2.5px solid',
                borderColor: isDark ? '#0f172a' : '#ffffff',
              }}
              title="Médico online na sala"
            />
          )}
        </Box>

        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" alignItems="center" spacing={0.75} flexWrap="wrap">
            <Typography
              sx={{
                fontFamily: 'Poppins, sans-serif',
                fontWeight: 800,
                fontSize: { xs: 16, sm: 17.5 },
                lineHeight: 1.25,
                color: 'text.primary',
              }}
            >
              {doctorDisplayName}
            </Typography>
            <VerifiedRoundedIcon sx={{ fontSize: 17, color: (t) => tealText(t.palette.mode) }} />
          </Stack>

          {doctorCrm && (
            <Typography sx={{ fontSize: 12, fontWeight: 600, color: 'text.secondary', fontFamily: 'monospace', mt: 0.2 }}>
              {doctorCrm}
            </Typography>
          )}

          <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.3, fontWeight: 500 }}>
            {tele.specialty ? `${tele.specialty} • ` : ''}{tele.timeLabel}
          </Typography>
        </Box>
      </Stack>

      {/* Grid Clínico de Metadados: Data/Horário, Ambiente Seguro e Protocolo */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' },
          gap: 1.25,
          p: 1.5,
          borderRadius: '14px',
          bgcolor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(0, 0, 0, 0.025)',
          border: '1px solid',
          borderColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.06)',
          mb: 2.25,
        }}
      >
        <Box>
          <Typography sx={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'text.secondary' }}>
            Data & Horário
          </Typography>
          <Typography sx={{ fontSize: 13.5, fontWeight: 700, color: 'text.primary' }}>
            {tele.timeLabel || (isToday ? 'Hoje' : 'Agendada')}
          </Typography>
        </Box>

        <Box>
          <Typography sx={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'text.secondary' }}>
            Ambiente Seguro
          </Typography>
          <Stack direction="row" alignItems="center" spacing={0.5}>
            <LockRoundedIcon sx={{ fontSize: 13, color: '#10b981' }} />
            <Typography sx={{ fontSize: 13.5, fontWeight: 700, color: 'text.primary' }}>
              Vídeo HD E2EE
            </Typography>
          </Stack>
        </Box>

        <Box>
          <Typography sx={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'text.secondary' }}>
            Protocolo
          </Typography>
          <Typography sx={{ fontSize: 13.5, fontWeight: 700, color: 'text.primary', fontFamily: 'monospace' }}>
            #{tele.roomCode || String(tele.item.id).slice(-5).toUpperCase()}
          </Typography>
        </Box>
      </Box>

      {/* Ações Primárias & Secundárias */}
      <Stack spacing={1.25}>
        <Stack direction="row" spacing={1} alignItems="center">
          <Button
            fullWidth
            variant="contained"
            onClick={handleJoin}
            startIcon={<VideocamRoundedIcon />}
            sx={{
              py: 1.25,
              px: 2,
              background: isLive
                ? 'linear-gradient(135deg, #059669 0%, #10b981 100%)'
                : 'linear-gradient(135deg, #0d9488 0%, #059669 100%)',
              color: '#ffffff',
              fontWeight: 800,
              fontSize: 14,
              borderRadius: '12px',
              textTransform: 'none',
              boxShadow: isLive ? '0 4px 16px rgba(16, 185, 129, 0.35)' : '0 4px 14px rgba(13, 148, 136, 0.35)',
              transition: 'transform 0.2s ease, opacity 0.2s ease, box-shadow 0.2s ease, background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease',
              '&:hover': {
                background: isLive ? 'linear-gradient(135deg, #047857 0%, #059669 100%)' : 'linear-gradient(135deg, #0f766e 0%, #047857 100%)',
                transform: 'translateY(-1px)',
              },
            }}
          >
            {isLive ? 'Entrar na Consulta com Vídeo' : isToday ? 'Entrar na Sala de Espera' : 'Ver Detalhes da Consulta'}
          </Button>

          <Tooltip title="Testar microfone e câmera">
            <IconButton
              onClick={() => {
                if (tele.item?.id) navigate(`/teleconsulta/${tele.item.id}`);
              }}
              sx={{
                width: 44,
                height: 44,
                flexShrink: 0,
                borderRadius: '12px',
                border: '1px solid',
                borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.1)',
                bgcolor: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(0, 0, 0, 0.02)',
                color: 'text.secondary',
                '&:hover': {
                  color: '#0d9488',
                  borderColor: '#0d9488',
                  bgcolor: isDark ? 'rgba(13, 148, 136, 0.1)' : 'rgba(13, 148, 136, 0.06)',
                },
              }}
            >
              <MicNoneRoundedIcon sx={{ fontSize: 20 }} />
            </IconButton>
          </Tooltip>
        </Stack>

        <Button
          size="small"
          onClick={() => navigate('/consultas')}
          endIcon={<ArrowForwardRoundedIcon sx={{ fontSize: 14 }} />}
          sx={{
            textTransform: 'none',
            fontWeight: 700,
            fontSize: 12.5,
            color: 'text.secondary',
            justifyContent: 'center',
            py: 0.5,
            minHeight: 28,
            '&:hover': { color: '#0d9488', bgcolor: 'transparent' },
          }}
        >
          Ver todas as consultas
        </Button>
      </Stack>
    </AppCard>
  );
};
