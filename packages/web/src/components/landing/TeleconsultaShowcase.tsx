import { useEffect, useRef, useState } from 'react';
import { Box, Chip, Stack, Typography, Button } from '@mui/material';
import VideocamIcon from '@mui/icons-material/Videocam';
import MicIcon from '@mui/icons-material/Mic';
import MicOffIcon from '@mui/icons-material/MicOff';
import VideocamOffOutlinedIcon from '@mui/icons-material/VideocamOffOutlined';
import CallEndIcon from '@mui/icons-material/CallEnd';
import VerifiedIcon from '@mui/icons-material/Verified';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import SignalCellularAltIcon from '@mui/icons-material/SignalCellularAlt';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import QrCode2Icon from '@mui/icons-material/QrCode2';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import { DrExame } from '../DrExame';

type Phase = 'prejoin' | 'connecting' | 'incall';

const DOCTOR = {
  name: 'Dr. Lucas Silva',
  crm: 'CRM 142.890-SP',
  specialty: 'Clínica Geral & Telemedicina',
};

const DOCTOR_IMG = `${import.meta.env.BASE_URL}assets/telemed/doctor.jpg`;
const PATIENT_IMG = `${import.meta.env.BASE_URL}assets/telemed/patient.jpg`;

export const TeleconsultaShowcase = ({ onCta }: { onCta?: () => void }) => {
  const [phase, setPhase] = useState<Phase>('prejoin');
  const [secs, setSecs] = useState(0);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const timerRef = useRef<number | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const [inView, setInView] = useState(false);

  // Só anima/quando visível: sem isto o ciclo de timers + setInterval roda desde o
  // load da página (custo contínuo de bateria no mobile, mesmo fora da viewport).
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver((entries) => {
      setInView(entries[0]?.isIntersecting ?? false);
    }, { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Ciclo automático da demonstração:
  // prejoin (6s) -> connecting (1.8s) -> in-call (14s) -> reinicia
  // Pausa fora da viewport e no prefers-reduced-motion (interação manual continua ok).
  useEffect(() => {
    if (!inView) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let t: number;
    if (phase === 'prejoin') {
      t = window.setTimeout(() => setPhase('connecting'), 6500);
    } else if (phase === 'connecting') {
      t = window.setTimeout(() => setPhase('incall'), 1800);
    } else {
      t = window.setTimeout(() => {
        setPhase('prejoin');
        setSecs(0);
      }, 14000);
    }
    return () => window.clearTimeout(t);
  }, [phase, inView]);

  // Cronômetro da chamada ao vivo (intervalo só com a seção em vista)
  useEffect(() => {
    if (phase !== 'incall') {
      setSecs(0);
      return;
    }
    if (!inView) return;
    timerRef.current = window.setInterval(() => setSecs((s) => s + 1), 1000);
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, [phase, inView]);

  const mm = String(Math.floor(secs / 60)).padStart(2, '0');
  const ss = String(secs % 60).padStart(2, '0');

  return (
    <Box
      component="section"
      id="teleconsulta"
      ref={sectionRef}
      sx={{
        py: { xs: 7, md: 10 },
        scrollMarginTop: 80,
        position: 'relative',
        overflow: 'hidden',
        bgcolor: 'transparent',
        borderTop: '1px solid',
        borderBottom: '1px solid',
        borderColor: 'divider',
        '&::before': {
          content: '""',
          position: 'absolute',
          top: '10%',
          right: { xs: '-80px', md: '5%' },
          width: 480,
          height: 480,
          borderRadius: '50%',
          pointerEvents: 'none',
          background: 'radial-gradient(circle, rgba(32,178,170,0.16) 0%, transparent 68%)',
          opacity: 0.75,
        },
      }}
    >
      <Box
        sx={{
          maxWidth: 1200,
          mx: 'auto',
          px: { xs: 2, sm: 3, lg: 4 },
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', md: '1.05fr 0.95fr' },
          gap: { xs: 4, md: 7 },
          alignItems: 'center',
        }}
      >
        {/* ── Coluna Textos & Vantagens ─────────────────────────────── */}
        <Box sx={{ order: { xs: 2, md: 1 } }}>
          <Typography
            component="h2"
            sx={{
              fontFamily: '"Poppins",sans-serif',
              fontWeight: 800,
              fontSize: { xs: '1.65rem', sm: '2.1rem', md: '2.5rem' },
              lineHeight: 1.12,
              letterSpacing: '-0.025em',
              color: 'text.primary',
              mb: 1.75,
            }}
          >
            Teleconsulta por vídeo direto no app, com seus exames na tela do médico
          </Typography>
          <Typography
            sx={{
              color: 'text.secondary',
              fontSize: { xs: 15, md: 16.5 },
              lineHeight: 1.65,
              maxWidth: 520,
              mb: 3,
            }}
          >
            Seu médico agenda, você aceita o termo de telemedicina e entra na chamada dentro do Dr. Exame — sem link solto em outro aplicativo e com seu histórico organizado ao lado.
          </Typography>

          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
              gap: 1.5,
              mb: 3.5,
            }}
          >
            {[
              {
                icon: <AutoAwesomeIcon sx={{ fontSize: 19 }} />,
                title: 'Brief clínico na chamada',
                desc: 'Exames, valores alterados e sinais do Health Connect (passos, FC e calorias) prontos pro médico.',
              },
              {
                icon: <VideocamIcon sx={{ fontSize: 19 }} />,
                title: 'Vídeo direto no fluxo',
                desc: 'Sala privativa com áudio e vídeo em HD e consentimento eletrônico (Art. 15 · Res. CFM 2.314/22).',
              },
              {
                icon: <FactCheckOutlinedIcon sx={{ fontSize: 19 }} />,
                title: 'Transcrição e resumo aprovados',
                desc: 'Com seu consentimento, a IA prepara o rascunho e o médico revisa e aprova antes de liberar.',
              },
              {
                icon: <QrCode2Icon sx={{ fontSize: 19 }} />,
                title: 'PIX no card da consulta',
                desc: 'Em consultas particulares, o médico define o valor e você paga por PIX no próprio card.',
              },
            ].map((f) => (
              <Box
                key={f.title}
                className="dx-glass-surface"
                sx={{
                  borderRadius: '16px',
                  p: 1.75,
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 1.25,
                }}
              >
                <Box
                  sx={{
                    width: 36,
                    height: 36,
                    borderRadius: '12px',
                    display: 'grid',
                    placeItems: 'center',
                    bgcolor: 'rgba(17,94,89,0.12)',
                    color: (t) => (t.palette.mode === 'dark' ? '#5fc9c3' : '#115e59'),
                    flexShrink: 0,
                  }}
                >
                  {f.icon}
                </Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 700, fontSize: 14, color: 'text.primary', lineHeight: 1.3 }}>
                    {f.title}
                  </Typography>
                  <Typography sx={{ color: 'text.secondary', fontSize: 12.5, lineHeight: 1.45, mt: 0.4 }}>
                    {f.desc}
                  </Typography>
                </Box>
              </Box>
            ))}
          </Box>

          <Button
            variant="contained"
            size="large"
            endIcon={<PlayArrowIcon />}
            onClick={onCta}
            sx={{
              textTransform: 'none',
              fontWeight: 800,
              fontSize: 15,
              minHeight: 48,
              width: { xs: '100%', sm: 'auto' },
              borderRadius: '12px',
              px: 3.5,
              bgcolor: '#115e59',
              background: 'linear-gradient(135deg,#147d77,#0f5f5a)',
              color: '#ffffff',
              boxShadow: 'none',
              '&:hover': {
                background: 'linear-gradient(135deg,#116e69,#0b4f4a)',
                boxShadow: 'none',
              },
            }}
          >
            Criar conta e conhecer no app
          </Button>
        </Box>

        {/* ── Simulacro de Celular Interativo Ultra-Realista ─────────── */}
        <Box sx={{ justifySelf: { xs: 'center', md: 'end' }, position: 'relative', order: { xs: 1, md: 2 } }}>
          {/* Sombra 3D e Brilho de Borda do Smartphone */}
          <Box
            sx={{
              width: { xs: 280, sm: 320 },
              borderRadius: '44px',
              p: '10px',
              position: 'relative',
              background: 'linear-gradient(165deg, #2d3f3d 0%, #101c1a 60%, #080f0e 100%)',
              boxShadow:
                '0 28px 70px rgba(10,35,33,0.38), 0 8px 22px rgba(0,0,0,0.34), inset 0 0 0 1px rgba(255,255,255,0.16)',
            }}
          >
            {/* Dynamic Island / Notch */}
            <Box
              sx={{
                position: 'absolute',
                top: 21,
                left: '50%',
                transform: 'translateX(-50%)',
                width: 98,
                height: 24,
                borderRadius: '14px',
                background: '#000',
                zIndex: 20,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                px: 1.5,
              }}
            >
              <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: '#122522' }} />
              <Box
                sx={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  bgcolor: phase === 'incall' ? '#10b981' : '#334155',
                  boxShadow: phase === 'incall' ? '0 0 6px #10b981' : 'none',
                }}
              />
            </Box>

            {/* Tela do Celular */}
            <Box
              sx={{
                position: 'relative',
                borderRadius: '36px',
                overflow: 'hidden',
                aspectRatio: '9/18.8',
                background: '#0a1413',
                color: '#fff',
                fontFamily: '"Inter",sans-serif',
              }}
            >
              {/* ═══════════════════════════════════════════════════════════
                  FASE 3: IN-CALL (MÉDICO AO VIVO EM TELA CHEIA)
                  ═══════════════════════════════════════════════════════════ */}
              <Box
                sx={{
                  position: 'absolute',
                  inset: 0,
                  opacity: phase === 'incall' ? 1 : 0,
                  pointerEvents: phase === 'incall' ? 'auto' : 'none',
                  transition: 'opacity 0.6s cubic-bezier(0.4, 0, 0.2, 1)',
                  backgroundImage: `url(${DOCTOR_IMG})`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center 15%',
                  animation: phase === 'incall' ? 'dxDoctorDrift 12s ease-in-out infinite alternate' : 'none',
                  '@keyframes dxDoctorDrift': {
                    '0%': { transform: 'scale(1)' },
                    '100%': { transform: 'scale(1.045) translateY(-4px)' },
                  },
                  '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
                }}
              >
                {/* Vinhetas escuras nos cantos para leitura perfeita */}
                <Box
                  sx={{
                    position: 'absolute',
                    inset: 0,
                    background:
                      'linear-gradient(180deg, rgba(8,18,17,0.78) 0%, rgba(8,18,17,0.12) 35%, rgba(8,18,17,0.10) 60%, rgba(6,14,13,0.85) 100%)',
                  }}
                />

                {/* Header Superior da Chamada */}
                <Box
                  sx={{
                    position: 'absolute',
                    top: 52,
                    left: 14,
                    right: 14,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    zIndex: 10,
                  }}
                >
                  <Stack direction="row" spacing={1.25} alignItems="center">
                    <DrExame size={32} sx={{ borderRadius: '10px', boxShadow: '0 2px 8px rgba(0,0,0,0.3)' }} />
                    <Box sx={{ minWidth: 0 }}>
                      <Typography
                        noWrap
                        sx={{ fontSize: 13.5, fontWeight: 800, color: '#fff', lineHeight: 1.2, textShadow: '0 1px 3px rgba(0,0,0,0.6)' }}
                      >
                        {DOCTOR.name}
                      </Typography>
                      <Typography sx={{ fontSize: 12, color: '#86efac', fontWeight: 600 }}>
                        {DOCTOR.crm}
                      </Typography>
                    </Box>
                  </Stack>

                  {/* Badge Timer & HD */}
                  <Stack direction="row" spacing={0.75} alignItems="center">
                    <Box
                      sx={{
                        px: 1,
                        py: 0.35,
                        borderRadius: '999px',
                        bgcolor: 'rgba(0,0,0,0.5)',
                        backdropFilter: 'blur(8px)',
                        border: '1px solid rgba(255,255,255,0.15)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 0.6,
                      }}
                    >
                      <Box
                        sx={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          bgcolor: '#10b981',
                          boxShadow: '0 0 8px #10b981',
                          animation: 'dxBlink 1.4s ease-in-out infinite',
                          '@keyframes dxBlink': {
                            '0%,100%': { opacity: 1 },
                            '50%': { opacity: 0.3 },
                          },
                          '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
                        }}
                      />
                      <Typography sx={{ fontSize: 12, fontWeight: 800, fontFamily: 'monospace', color: '#fff' }}>
                        {mm}:{ss}
                      </Typography>
                    </Box>
                    <SignalCellularAltIcon sx={{ fontSize: 16, color: '#10b981' }} />
                  </Stack>
                </Box>

                {/* Equalizador de Voz do Médico ao Vivo (falando agora) */}
                <Box
                  sx={{
                    position: 'absolute',
                    left: 14,
                    bottom: 96,
                    px: 1.25,
                    py: 0.65,
                    borderRadius: '14px',
                    bgcolor: 'rgba(10,25,23,0.72)',
                    backdropFilter: 'blur(10px)',
                    border: '1px solid rgba(32,178,170,0.3)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1,
                    zIndex: 10,
                  }}
                >
                  <Stack direction="row" spacing={0.4} alignItems="center" sx={{ height: 14 }}>
                    {[0.6, 1.2, 0.8, 1.4, 0.9].map((delay, i) => (
                      <Box
                        key={i}
                        sx={{
                          width: 3,
                          borderRadius: '2px',
                          bgcolor: '#20b2aa',
                          animation: `dxWave 0.9s ease-in-out infinite alternate`,
                          animationDelay: `${delay * 0.25}s`,
                          '@keyframes dxWave': {
                            '0%': { height: 3 },
                            '100%': { height: 14 },
                          },
                          '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
                        }}
                      />
                    ))}
                  </Stack>
                  <Typography sx={{ fontSize: 12, fontWeight: 700, color: '#99f6e4' }}>
                    Dr. Lucas falando…
                  </Typography>
                </Box>

                {/* PiP do Paciente no Canto Superior Direito */}
                <Box
                  sx={{
                    position: 'absolute',
                    top: 100,
                    right: 12,
                    width: 86,
                    height: 116,
                    borderRadius: '16px',
                    overflow: 'hidden',
                    border: '2px solid rgba(255,255,255,0.4)',
                    boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
                    backgroundImage: camOff ? 'none' : `url(${PATIENT_IMG})`,
                    backgroundSize: 'cover',
                    backgroundPosition: 'center 20%',
                    bgcolor: '#132825',
                    zIndex: 10,
                    transition: 'all 0.25s ease',
                  }}
                >
                  <Chip
                    size="small"
                    label="Você"
                    sx={{
                      position: 'absolute',
                      bottom: 5,
                      left: 5,
                      height: 16,
                      fontSize: 8.5,
                      fontWeight: 800,
                      bgcolor: 'rgba(0,0,0,0.6)',
                      color: '#fff',
                      backdropFilter: 'blur(4px)',
                      '& .MuiChip-label': { px: 0.6 },
                    }}
                  />
                  {muted && (
                    <Box
                      sx={{
                        position: 'absolute',
                        top: 5,
                        right: 5,
                        width: 18,
                        height: 18,
                        borderRadius: '50%',
                        bgcolor: 'rgba(239,68,68,0.85)',
                        display: 'grid',
                        placeItems: 'center',
                      }}
                    >
                      <MicOffIcon sx={{ fontSize: 12, color: '#fff' }} />
                    </Box>
                  )}
                </Box>

                {/* Barra Inferior com Controles de Chamada */}
                <Stack
                  direction="row"
                  spacing={1.5}
                  justifyContent="center"
                  alignItems="center"
                  sx={{
                    position: 'absolute',
                    bottom: 26,
                    left: 0,
                    right: 0,
                    zIndex: 10,
                  }}
                >
                  {/* Botão Microfone */}
                  <Box
                    onClick={() => setMuted((m) => !m)}
                    sx={{
                      width: 44,
                      height: 44,
                      borderRadius: '50%',
                      display: 'grid',
                      placeItems: 'center',
                      bgcolor: muted ? '#ef4444' : 'rgba(0,0,0,0.55)',
                      backdropFilter: 'blur(8px)',
                      color: '#fff',
                      cursor: 'pointer',
                      border: '1px solid rgba(255,255,255,0.15)',
                      transition: 'all 0.2s ease',
                      '&:hover': { transform: 'scale(1.08)' },
                    }}
                  >
                    {muted ? <MicOffIcon sx={{ fontSize: 20 }} /> : <MicIcon sx={{ fontSize: 20 }} />}
                  </Box>

                  {/* Botão Câmera */}
                  <Box
                    onClick={() => setCamOff((c) => !c)}
                    sx={{
                      width: 44,
                      height: 44,
                      borderRadius: '50%',
                      display: 'grid',
                      placeItems: 'center',
                      bgcolor: camOff ? '#ef4444' : 'rgba(0,0,0,0.55)',
                      backdropFilter: 'blur(8px)',
                      color: '#fff',
                      cursor: 'pointer',
                      border: '1px solid rgba(255,255,255,0.15)',
                      transition: 'all 0.2s ease',
                      '&:hover': { transform: 'scale(1.08)' },
                    }}
                  >
                    {camOff ? <VideocamOffOutlinedIcon sx={{ fontSize: 20 }} /> : <VideocamIcon sx={{ fontSize: 20 }} />}
                  </Box>

                  {/* Botão Encerrar / Reiniciar Demo */}
                  <Box
                    onClick={() => {
                      setPhase('prejoin');
                      setSecs(0);
                    }}
                    sx={{
                      width: 48,
                      height: 48,
                      borderRadius: '50%',
                      display: 'grid',
                      placeItems: 'center',
                      background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                      color: '#fff',
                      cursor: 'pointer',
                      boxShadow: '0 4px 16px rgba(239,68,68,0.5)',
                      transition: 'all 0.2s ease',
                      '&:hover': { transform: 'scale(1.08)' },
                    }}
                  >
                    <CallEndIcon sx={{ fontSize: 22 }} />
                  </Box>
                </Stack>
              </Box>

              {/* ═══════════════════════════════════════════════════════════
                  FASE 2: CONECTANDO (ANÉIS HOLOGRÁFICOS & CRIPTOGRAFIA)
                  ═══════════════════════════════════════════════════════════ */}
              {phase === 'connecting' && (
                <Box
                  sx={{
                    position: 'absolute',
                    inset: 0,
                    zIndex: 15,
                    background: 'radial-gradient(circle at 50% 40%, #112826 0%, #06100f 100%)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    p: 3,
                  }}
                >
                  {/* Anéis de Radar com Foto do Médico */}
                  <Box sx={{ position: 'relative', width: 110, height: 110, mb: 3 }}>
                    {/* Anéis Pulsantes */}
                    {[1, 2].map((ring) => (
                      <Box
                        key={ring}
                        sx={{
                          position: 'absolute',
                          inset: 0,
                          borderRadius: '50%',
                          border: '2px solid rgba(32,178,170,0.4)',
                          animation: `dxPulseRing 1.8s cubic-bezier(0.2, 0.8, 0.4, 1) infinite`,
                          animationDelay: `${ring * 0.6}s`,
                          '@keyframes dxPulseRing': {
                            '0%': { transform: 'scale(0.8)', opacity: 0.8 },
                            '100%': { transform: 'scale(1.6)', opacity: 0 },
                          },
                        }}
                      />
                    ))}
                    {/* Foto do Médico Redonda */}
                    <Box
                      sx={{
                        position: 'absolute',
                        inset: 4,
                        borderRadius: '50%',
                        overflow: 'hidden',
                        border: '3px solid #20b2aa',
                        boxShadow: '0 0 20px rgba(32,178,170,0.5)',
                        backgroundImage: `url(${DOCTOR_IMG})`,
                        backgroundSize: 'cover',
                        backgroundPosition: 'center 15%',
                      }}
                    />
                  </Box>

                  <Typography sx={{ fontSize: 16, fontWeight: 800, color: '#fff', mb: 0.5 }}>
                    Conectando com a sala…
                  </Typography>
                  <Typography sx={{ fontSize: 12.5, color: '#20b2aa', fontWeight: 600, mb: 2 }}>
                    {DOCTOR.name}
                  </Typography>

                  <Chip
                    icon={<LockOutlinedIcon sx={{ '&&': { fontSize: 13, color: '#99f6e4' } }} />}
                    label="Criptografia ponta a ponta ativa"
                    sx={{
                      height: 24,
                      fontSize: 12,
                      fontWeight: 700,
                      bgcolor: 'rgba(32,178,170,0.15)',
                      color: '#99f6e4',
                      border: '1px solid rgba(32,178,170,0.3)',
                    }}
                  />
                </Box>
              )}

              {/* ═══════════════════════════════════════════════════════════
                  FASE 1: PRÉ-JOIN (CÂMERA REAL DO PACIENTE + SCANNER FACIAL)
                  ═══════════════════════════════════════════════════════════ */}
              {phase === 'prejoin' && (
                <Box
                  sx={{
                    position: 'absolute',
                    inset: 0,
                    zIndex: 15,
                    p: 2.5,
                    pt: 7.5,
                    display: 'flex',
                    flexDirection: 'column',
                    background: 'linear-gradient(180deg, #0e1e1c 0%, #081312 100%)',
                  }}
                >
                  {/* Cabeçalho do Agendamento */}
                  <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 2 }}>
                    <DrExame size={40} sx={{ borderRadius: '12px' }} />
                    <Box sx={{ minWidth: 0 }}>
                      <Typography sx={{ fontSize: 15, fontWeight: 800, color: '#fff', lineHeight: 1.2 }}>
                        Teleconsulta de Retorno
                      </Typography>
                      <Typography sx={{ fontSize: 12, color: '#99f6e4', fontWeight: 600 }}>
                        {DOCTOR.name} · {DOCTOR.crm}
                      </Typography>
                    </Box>
                  </Stack>

                  {/* Preview da Câmera do Paciente (Foto Real com Scanner Facial HUD) */}
                  <Box
                    sx={{
                      position: 'relative',
                      borderRadius: '20px',
                      overflow: 'hidden',
                      flex: 1,
                      minHeight: 200,
                      backgroundImage: `url(${PATIENT_IMG})`,
                      backgroundSize: 'cover',
                      backgroundPosition: 'center 20%',
                      boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
                      border: '1px solid rgba(255,255,255,0.12)',
                    }}
                  >
                    {/* Vinheta suave */}
                    <Box
                      sx={{
                        position: 'absolute',
                        inset: 0,
                        background:
                          'radial-gradient(circle at 50% 50%, transparent 40%, rgba(0,0,0,0.45) 100%)',
                      }}
                    />

                    {/* HUD: Retângulo de Foco Facial Inteligente */}
                    <Box
                      sx={{
                        position: 'absolute',
                        top: '18%',
                        left: '22%',
                        width: '56%',
                        height: '52%',
                        borderRadius: '16px',
                        border: '2px dashed rgba(32,178,170,0.7)',
                        boxShadow: '0 0 16px rgba(32,178,170,0.2)',
                        pointerEvents: 'none',
                      }}
                    >
                      {/* Cantoneiras HUD */}
                      <Box sx={{ position: 'absolute', top: -3, left: -3, width: 10, height: 10, borderTop: '3px solid #20b2aa', borderLeft: '3px solid #20b2aa' }} />
                      <Box sx={{ position: 'absolute', top: -3, right: -3, width: 10, height: 10, borderTop: '3px solid #20b2aa', borderRight: '3px solid #20b2aa' }} />
                      <Box sx={{ position: 'absolute', bottom: -3, left: -3, width: 10, height: 10, borderBottom: '3px solid #20b2aa', borderLeft: '3px solid #20b2aa' }} />
                      <Box sx={{ position: 'absolute', bottom: -3, right: -3, width: 10, height: 10, borderBottom: '3px solid #20b2aa', borderRight: '3px solid #20b2aa' }} />
                    </Box>

                    {/* Badge "Sua Câmera Ao Vivo" */}
                    <Box
                      sx={{
                        position: 'absolute',
                        top: 10,
                        left: 10,
                        px: 1,
                        py: 0.35,
                        borderRadius: '999px',
                        bgcolor: 'rgba(0,0,0,0.65)',
                        backdropFilter: 'blur(8px)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 0.6,
                      }}
                    >
                      <Box
                        sx={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          bgcolor: '#10b981',
                          boxShadow: '0 0 6px #10b981',
                        }}
                      />
                      <Typography sx={{ fontSize: 12, fontWeight: 700, color: '#fff', letterSpacing: '0.03em' }}>
                        SUA CÂMERA AO VIVO
                      </Typography>
                    </Box>

                    {/* Tag de Resolução & Status */}
                    <Box
                      sx={{
                        position: 'absolute',
                        bottom: 10,
                        left: 10,
                        px: 1,
                        py: 0.35,
                        borderRadius: '999px',
                        bgcolor: 'rgba(0,0,0,0.65)',
                        backdropFilter: 'blur(8px)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 0.5,
                      }}
                    >
                      <CheckCircleIcon sx={{ fontSize: 12, color: '#10b981' }} />
                      <Typography sx={{ fontSize: 12, fontWeight: 700, color: '#e2e8f0' }}>
                        1080p HD · Microfone OK
                      </Typography>
                    </Box>
                  </Box>

                  {/* Texto Legal CFM Art. 15 */}
                  <Typography
                    sx={{
                      fontSize: 12,
                      lineHeight: 1.5,
                      color: 'rgba(255,255,255,0.72)',
                      mt: 1.5,
                      mb: 1.75,
                      textAlign: 'center',
                    }}
                  >
                    Autorizo a telemedicina conforme o <strong>Art. 15 da Res. CFM 2.314/22</strong>{' '}
                    com gravação de registro clínico.
                  </Typography>

                  {/* Botão Interativo "Entrar na Consulta" */}
                  <Button
                    fullWidth
                    variant="contained"
                    startIcon={<VerifiedIcon sx={{ fontSize: 20 }} />}
                    onClick={() => setPhase('connecting')}
                    sx={{
                      textTransform: 'none',
                      fontWeight: 800,
                      fontSize: 15,
                      minHeight: 44,
                      borderRadius: '12px',
                      py: 1.25,
                      bgcolor: '#115e59',
                      background: 'linear-gradient(135deg, #147d77, #0f5f5a)',
                      color: '#ffffff',
                      boxShadow: 'none',
                      '&:hover': {
                        background: 'linear-gradient(135deg, #116e69, #0b4f4a)',
                      },
                    }}
                  >
                    Entrar na consulta
                  </Button>

                  <Typography
                    sx={{
                      textAlign: 'center',
                      fontSize: 12,
                      color: 'rgba(255,255,255,0.6)',
                      mt: 1,
                      mb: 3,
                    }}
                  >
                    Sala médica privativa
                  </Typography>
                </Box>
              )}

              {/* Tag Discreta de Simulação no Rodapé */}
              <Chip
                size="small"
                label="Simulação interativa · toque para testar"
                sx={{
                  position: 'absolute',
                  bottom: 10,
                  left: '50%',
                  transform: 'translateX(-50%)',
                  zIndex: 25,
                  height: 22,
                  fontSize: 11,
                  fontWeight: 700,
                  bgcolor: 'rgba(0,0,0,0.62)',
                  color: 'rgba(255,255,255,0.86)',
                  backdropFilter: 'blur(6px)',
                  whiteSpace: 'nowrap',
                  '& .MuiChip-label': { whiteSpace: 'nowrap', px: 1.25 },
                }}
              />
            </Box>
          </Box>
        </Box>
      </Box>
    </Box>
  );
};
