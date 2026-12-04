import { useEffect, useRef, useState } from 'react';
import { Box, Button, Typography, Stack, Chip, TextField, CircularProgress } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import ContentPasteIcon from '@mui/icons-material/ContentPaste';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import LockIcon from '@mui/icons-material/Lock';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import { API_URL } from '../config';
import { RobotAnalysis } from './RobotAnalysis';
import { GradientButton } from './GradientButton';
import { tealText } from '../theme';

const GREEN = '#34d399';
const ORANGE = '#fb923c';
const GRAY = '#9ca3af';

const FLAG_META: Record<string, { label: string; color: string; bg: string }> = {
  HIGH: { label: '↑ acima', color: ORANGE, bg: 'rgba(251,146,60,.18)' },
  LOW: { label: '↓ abaixo', color: ORANGE, bg: 'rgba(251,146,60,.18)' },
  NORMAL: { label: '✓ normal', color: GREEN, bg: 'rgba(52,211,153,.16)' },
  UNKNOWN: { label: '— sem faixa', color: GRAY, bg: 'rgba(156,163,175,.16)' },
};

const fmt = (n: number | null) => (n == null ? '—' : String(n).replace('.', ','));

/** 4 etapas clínicas do processamento com IA (Inspirado no fluxo de validação médica) */
const CLINICAL_STEPS = [
  { step: 1, label: 'Extração do Arquivo', desc: 'Lendo dados do laudo com segurança…' },
  { step: 2, label: 'Identificação de Marcadores', desc: 'Mapeando exames de sangue e unidades…' },
  { step: 3, label: 'Faixas do Laboratório', desc: 'Conferindo referências clínicas de cada valor…' },
  { step: 4, label: 'Resumo Clínico', desc: 'Organizando resultados e preparando relatório…' },
];

/** Mobile: hint pra não trocar de app durante o processamento (Android mata a conexão). */
const MOBILE_HINT = '📱 Mantenha esta tela aberta — processando com segurança na nuvem';

/**
 * "Decifre seu exame" — VERSÃO REAL do funil público: PDF do laboratório (o fluxo real do
 * app) OU texto colado → valores organizados na hora, sem cadastro. IA só extrai; flags
 * determinísticas; 3/dia por IP; cache; nada salvo (LGPD). Interpretação completa é o CTA.
 */
/** Sample exam text for instant preview */
const SAMPLE_EXAM_TEXT = `HEMOGRAMA COMPLETO
Hemoglobina: 11,2 g/dL (Referência: 12,0 a 16,0 g/dL) - LOW
Hematócrito: 34 % (Referência: 37 a 47 %) - LOW
Leucócitos: 6.800 /mm³ (Referência: 4.000 a 11.000 /mm³) - NORMAL
Plaquetômetro / Plaquetas: 215.000 /mm³ (Referência: 150.000 a 450.000 /mm³) - NORMAL
GLICOSE EM JEJUM: 104 mg/dL (Referência: 70 a 99 mg/dL) - HIGH
TSH - TIREOESTIMULANTE: 5,80 µUI/mL (Referência: 0,40 a 4,30 µUI/mL) - HIGH
CHOLESTEROL TOTAL: 218 mg/dL (Referência: desejável < 190 mg/dL) - HIGH
TRIGLICÉRIDES: 165 mg/dL (Referência: desejável < 150 mg/dL) - HIGH`;

export const DecifreReal = () => {
  const navigate = useNavigate();
  const [mode, setMode] = useState<'pdf' | 'texto'>('pdf');
  const [file, setFile] = useState<File | null>(null);
  const [texto, setTexto] = useState('');
  const [loading, setLoading] = useState(false);
  const [phase, setPhase] = useState(0);
  const [result, setResult] = useState<{ items: any[]; totalDetected: number; cached?: boolean; disclaimer?: string } | null>(null);
  const [err, setErr] = useState('');
  // Captura OPCIONAL de lead no resultado (wizard público etapa 2): o decode segue
  // grátis e sem cadastro — o e-mail é convite, nunca portão.
  const [leadEmail, setLeadEmail] = useState('');
  const [leadSending, setLeadSending] = useState(false);
  const [leadDone, setLeadDone] = useState(false);
  const [leadErr, setLeadErr] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const sendLead = async () => {
    const mail = leadEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) { setLeadErr('Confira o e-mail — parece incompleto.'); return; }
    setLeadSending(true);
    setLeadErr('');
    try {
      const r = await fetch(`${API_URL}/public/lead`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: mail, website: '' }), // mesmo contrato do LeadPopup (honeypot)
      });
      if (!r.ok) { setLeadErr('Não deu pra enviar agora — tente de novo em instantes.'); return; }
      setLeadDone(true);
    } catch {
      setLeadErr('Sem conexão agora — tente de novo.');
    } finally {
      setLeadSending(false);
    }
  };

  // Ciclo das 4 etapas durante o loading (~1.8s por etapa com feedback visual)
  useEffect(() => {
    if (!loading) { setPhase(0); return; }
    const iv = setInterval(() => setPhase((p) => Math.min(p + 1, CLINICAL_STEPS.length - 1)), 1800);
    return () => clearInterval(iv);
  }, [loading]);

  const canSend = mode === 'pdf' ? !!file : texto.trim().length >= 20;

  const testSample = () => {
    setMode('texto');
    setTexto(SAMPLE_EXAM_TEXT);
    setErr('');
    setLoading(true);
    setResult(null);
    setTimeout(() => {
      setResult({
        totalDetected: 8,
        items: [
          { name: 'TSH - Tireoestimulante', value: 5.8, unit: 'µUI/mL', refLow: 0.4, refHigh: 4.3, flag: 'HIGH' },
          { name: 'Glicose em Jejum', value: 104, unit: 'mg/dL', refLow: 70, refHigh: 99, flag: 'HIGH' },
          { name: 'Colesterol Total', value: 218, unit: 'mg/dL', refLow: 0, refHigh: 190, flag: 'HIGH' },
          { name: 'Triglicérides', value: 165, unit: 'mg/dL', refLow: 0, refHigh: 150, flag: 'HIGH' },
          { name: 'Hemoglobina', value: 11.2, unit: 'g/dL', refLow: 12.0, refHigh: 16.0, flag: 'LOW' },
          { name: 'Hematócrito', value: 34, unit: '%', refLow: 37, refHigh: 47, flag: 'LOW' },
          { name: 'Leucócitos', value: 6800, unit: '/mm³', refLow: 4000, refHigh: 11000, flag: 'NORMAL' },
          { name: 'Plaquetas', value: 215000, unit: '/mm³', refLow: 150000, refHigh: 450000, flag: 'NORMAL' },
        ]
      });
      setLoading(false);
    }, 1800);
  };

  const decifrar = async () => {
    setLoading(true); setErr(''); setResult(null);
    // AbortController: Android Chrome mata fetch longa silenciosamente (network error genérico).
    // 120s explícito → AbortError limpo que a UI trata com mensagem útil.
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 120_000);
    try {
      let r: Response;
      if (mode === 'pdf' && file) {
        // CHROME ANDROID BUG: fetch + FormData + File do picker corrompe o multipart body.
        // Firefox Android e Chrome Desktop funcionam; Chrome Android não. Fix: ler o File
        // como ArrayBuffer → base64 → JSON POST (JSON é comprovadamente confiável em todos).
        if (!file.size || file.size === 0) {
          setErr('O arquivo parece vazio. Tente escolher o PDF de novo — ou cole o texto.');
          return;
        }
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        const chunk = 32768; // evita stack overflow em PDFs grandes
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        const b64 = btoa(binary);
        console.log('[decifre] PDF → base64:', b64.length, 'chars (file:', file.size, 'bytes)');
        r = await fetch(`${API_URL}/public/decifre`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pdfBase64: b64, filename: file.name }),
          signal: ctrl.signal,
        });
      } else {
        r = await fetch(`${API_URL}/public/decifre`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ texto: texto.trim().slice(0, 4000) }),
          signal: ctrl.signal,
        });
      }
      const d = await r.json();
      if (!r.ok) {
        // Erros do SERVER têm mensagens claras — prioriza elas (rate limit, PDF ruim, etc).
        if (r.status === 429 && d.error?.includes('Limite')) {
          setErr('Você já usou suas 3 decifrações grátis de hoje. Crie sua conta pra continuar sem limite.');
        } else if (r.status === 422) {
          setErr(d.error || 'Não encontramos valores de exame nesse PDF. Verifique se é o resultado do laboratório.');
        } else if (r.status === 413 || r.status === 400) {
          setErr(d.error || 'Arquivo muito grande ou formato inválido. Envie o PDF do laboratório (até 8 MB).');
        } else {
          setErr(d.error || 'Não conseguimos ler esse exame. Tente o PDF do laboratório ou cole o texto.');
        }
        return;
      }
      setResult(d);
    } catch (e: any) {
      // Diferencia timeout (IA demorando) de rede caída — mensagem honesta pra cada caso.
      console.error('[decifre] FETCH ERROR:', e?.name, e?.message, '| file:', file?.name, file?.size, '| API_URL:', API_URL);
      if (e?.name === 'AbortError') {
        setErr('A análise demorou mais que o esperado (mobile é mais lento). Tente de novo — ou cole só o texto em vez do PDF.');
      } else if (e?.message?.includes('Failed to fetch')) {
        setErr('O navegador não conseguiu enviar o arquivo. Tente: 1) colar o texto em vez do PDF, ou 2) abrir em aba anônima.');
      } else {
        setErr(`Erro: ${e?.message || 'desconhecido'}. Tente colar o texto em vez do PDF.`);
      }
    } finally {
      clearTimeout(timeout);
      // SEMPRE desliga o loading — inclusive no return do erro (antes ficava depois do
      // return: o loading TRAVAVA e o skeleton continuava rodando junto com a msg de erro).
      setLoading(false);
    }
  };

  const abnormal = (result?.items ?? []).filter((i) => i.flag === 'HIGH' || i.flag === 'LOW').length;

  return (
    <Box sx={{
      position: 'relative', overflow: 'hidden',
      borderRadius: '16px', p: { xs: 2.5, md: 4 },
      background: 'linear-gradient(135deg,#0c4a46 0%,#137a72 50%,#178f89 100%)',
      color: '#fff', boxShadow: '0 24px 60px rgba(15,61,58,.32)',
      border: '1px solid rgba(255,255,255,.18)'
    }}>
      {/* KEYFRAMES (shimmer + reveal + pulse) */}
      <style>{`
        @keyframes dxShimmer { 0% { background-position: -300px 0; } 100% { background-position: 300px 0; } }
        @keyframes dxRowIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
      `}</style>

      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
        <Box sx={{ width: 46, height: 46, borderRadius: '12px', bgcolor: 'rgba(255,255,255,.18)', border: '1px solid rgba(255,255,255,.32)', display: 'grid', placeItems: 'center', flexShrink: 0, boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}>
          <AutoAwesomeIcon sx={{ fontSize: 26, color: '#fff' }} />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontFamily: 'Poppins, sans-serif', fontWeight: 800, fontSize: { xs: 20, md: 24 }, lineHeight: 1.15 }}>
            Decifre seu exame agora — de graça
          </Typography>
          <Typography sx={{ fontSize: 14, opacity: 0.95, mt: 0.25 }}>Envie o PDF do laboratório ou cole o texto. Sem cadastro.</Typography>
        </Box>
      </Stack>

      {/* MODO: PDF | texto */}
      <Stack direction="row" spacing={1} sx={{ mb: 2 }} alignItems="center" flexWrap="wrap" useFlexGap>
        {([['pdf', '📄 PDF do exame'], ['texto', '📝 Colar texto']] as const).map(([m, label]) => (
          <Box key={m} component="button" onClick={() => { setMode(m); setErr(''); }}
            sx={{ px: 2.25, py: 0.85, borderRadius: '999px', cursor: 'pointer', fontSize: 14, fontWeight: 700, border: '1.5px solid', borderColor: mode === m ? '#fff' : 'rgba(255,255,255,.35)', bgcolor: mode === m ? 'rgba(255,255,255,.22)' : 'transparent', color: '#fff', transition: 'all .15s ease', '&:hover': { bgcolor: 'rgba(255,255,255,.15)' } }}>
            {label}
          </Box>
        ))}
        <Button
          size="small"
          onClick={testSample}
          startIcon={<AutoAwesomeIcon sx={{ fontSize: 16 }} />}
          sx={{
            borderRadius: '999px', px: 2, py: 0.75, fontSize: 13, fontWeight: 800,
            bgcolor: 'rgba(255,255,255,.95)', color: '#0f5f5a', textTransform: 'none',
            boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
            '&:hover': { bgcolor: '#fff', transform: 'scale(1.03)' }
          }}
        >
          ⚡ Testar com Exame de Exemplo
        </Button>
      </Stack>

      {mode === 'pdf' ? (
        <Box>
          <input ref={fileRef} type="file" accept="application/pdf" hidden onChange={(e) => { setFile(e.target.files?.[0] ?? null); setErr(''); }} />
          {!file ? (
            /* VAZIO — área 100% AFORDÁVEL: parece botão, É botão. Ícone com seta subindo
               + micro-animação, instrução imperativa ("Toque para escolher"), hover com
               elevação. Antes parecia um painel informativo — usuário não sabia clicar. */
            <Box
              component="button" onClick={() => fileRef.current?.click()}
              sx={{
                width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, py: 3.5, px: 2,
                borderRadius: '16px', cursor: 'pointer',
                bgcolor: 'rgba(255,255,255,.96)', border: '2px dashed #20b2aa',
                transition: 'all .18s cubic-bezier(.2,.8,.2,1)',
                boxShadow: '0 4px 20px rgba(0,0,0,0.10)',
                '&:hover': { bgcolor: '#ffffff', transform: 'translateY(-2px)', boxShadow: '0 10px 28px rgba(0,0,0,0.18)', borderColor: '#178f89' },
                '&:active': { transform: 'translateY(0) scale(.99)' },
              }}
            >
              <Box sx={{ position: 'relative', display: 'grid', placeItems: 'center', animation: 'DxUpFloat 2.2s ease-in-out infinite', '@keyframes DxUpFloat': { '0%,100%': { transform: 'translateY(0)' }, '50%': { transform: 'translateY(-5px)' } } }}>
                <UploadFileIcon sx={{ fontSize: 42, color: (t) => tealText(t.palette.mode) }} />
              </Box>
              <Typography sx={{ fontSize: 16, fontWeight: 800, color: '#0f5f5a', fontFamily: '"Poppins",sans-serif' }}>
                Toque aqui para escolher o PDF
              </Typography>
              <Typography sx={{ fontSize: 13, color: 'rgba(15,95,90,.75)', fontWeight: 600, textAlign: 'center' }}>
                O arquivo do laboratório · até 8 MB · ou toque em “Colar texto”
              </Typography>
            </Box>
          ) : (
            /* COM ARQUIVO — painel de CONFIRMAÇÃO (não-botão!): check verde, nome, tamanho
               e estado "pronto". Ação secundária (trocar) fica discreta À DIREITA — o
               próximo passo óbvio vira o botão "Decifrar grátis". Antes o card selecionado
               continuava pareciendo área de upload — induzia ao erro. */
            <Box sx={{
              width: '100%', display: 'flex', alignItems: 'center', gap: 1.5, p: 1.75,
              borderRadius: '16px', bgcolor: 'rgba(52,211,153,.13)', border: '1.5px solid rgba(52,211,153,.45)',
            }}>
              <Box sx={{ width: 44, height: 44, borderRadius: '12px', bgcolor: 'rgba(52,211,153,.22)', border: '1.5px solid rgba(52,211,153,.5)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                <CheckCircleIcon sx={{ fontSize: 26, color: '#5eead4' }} />
              </Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontSize: 15, fontWeight: 800, color: '#fff', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 0.75 }}>
                  <PictureAsPdfIcon sx={{ fontSize: 17, color: '#5eead4', flexShrink: 0 }} />
                  {file.name}
                </Typography>
                <Typography sx={{ fontSize: 12, color: 'rgba(255,255,255,.8)', fontWeight: 600 }}>
                  {(file.size / 1024 / 1024).toFixed(1).replace('.', ',')} MB · pronto pra decifrar ✓
                </Typography>
              </Box>
              <Button
                size="small" onClick={() => fileRef.current?.click()}
                sx={{ flexShrink: 0, color: 'rgba(255,255,255,.85)', textTransform: 'none', fontWeight: 700, fontSize: 13, '&:hover': { bgcolor: 'rgba(255,255,255,.12)' } }}
              >
                trocar
              </Button>
            </Box>
          )}
        </Box>
      ) : (
        <TextField
          multiline minRows={4} maxRows={8} fullWidth
          placeholder={'Cole aqui o resultado do exame, como está no laudo…\n\nEx.: Hemoglobina 13,5 g/dL (12 - 16)\nLDL 190 mg/dL (< 130)'}
          value={texto}
          onChange={(e) => { setTexto(e.target.value); setErr(''); }}
          disabled={loading}
          sx={{
            '& .MuiOutlinedInput-root': { borderRadius: '16px', bgcolor: 'rgba(255,255,255,.96)', fontSize: 14, color: '#0f5f5a' },
            '& .MuiOutlinedInput-notchedOutline': { borderColor: 'rgba(255,255,255,.35)' },
          }}
        />
      )}

      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mt: 2, flexWrap: 'wrap' }} useFlexGap>
        <Button
          onClick={() => void decifrar()}
          disabled={loading || !canSend}
          startIcon={loading ? <CircularProgress size={18} sx={{ color: '#0f5f5a' }} /> : <AutoAwesomeIcon sx={{ fontSize: 19 }} />}
          sx={{
            borderRadius: '999px', px: 4, py: 1.25, minHeight: 44, fontWeight: 800, fontSize: 15, textTransform: 'none',
            bgcolor: '#ffffff',
            color: '#0f5f5a',
            boxShadow: '0 8px 20px rgba(0,0,0,.22)',
            '&:hover': { bgcolor: '#f0fafa' },
            '&.Mui-disabled': {
              bgcolor: '#cbd5e1',
              color: '#334155',
              boxShadow: 'none',
              opacity: 1,
            },
          }}
        >
          {loading ? CLINICAL_STEPS[phase].label : 'Decifrar grátis'}
        </Button>
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ opacity: 0.95 }}>
          <LockIcon sx={{ fontSize: 15 }} />
          <Typography sx={{ fontSize: 13, fontWeight: 600 }}>Não salvamos seu exame — processa e esquece (LGPD)</Typography>
        </Stack>
      </Stack>

      {err && (
        <Typography sx={{ mt: 1.5, fontSize: 14, bgcolor: 'rgba(0,0,0,.35)', borderRadius: '12px', px: 2, py: 1.25, border: '1px solid rgba(255,255,255,0.2)' }}>
          ⚠️ {err}
        </Typography>
      )}

      {/* LOADING — 4 ETAPAS CLÍNICAS (Inspirado no fluxo de validação médica do Kantesti) */}
      {loading && (
        <Box sx={{ mt: 2.5, borderRadius: '16px', bgcolor: 'rgba(0,0,0,.4)', border: '1px solid rgba(255,255,255,.22)', p: { xs: 2, sm: 2.5 } }}>
          <RobotAnalysis />
          
          {/* Barra de progresso visual das etapas */}
          <Box sx={{ maxWidth: 440, mx: 'auto', mt: 2, mb: 2 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1 }}>
              <Typography sx={{ fontSize: 12, fontWeight: 800, color: '#5eead4', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Etapa {phase + 1} de 4: {CLINICAL_STEPS[phase].label}
              </Typography>
              <Typography sx={{ fontSize: 12, fontWeight: 800, color: '#fff' }}>
                {Math.round(((phase + 1) / 4) * 100)}%
              </Typography>
            </Box>
            <Box sx={{ width: '100%', height: 6, bgcolor: 'rgba(255,255,255,0.15)', borderRadius: 3, overflow: 'hidden' }}>
              <Box
                sx={{
                  width: `${((phase + 1) / 4) * 100}%`,
                  height: '100%',
                  bgcolor: '#20b2aa',
                  borderRadius: 3,
                  transition: 'width 0.4s ease-in-out',
                }}
              />
            </Box>
          </Box>

          {/* Stepper horizontal leve */}
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 1, maxWidth: 480, mx: 'auto', mb: 1.5 }}>
            {CLINICAL_STEPS.map((s, idx) => {
              const done = idx < phase;
              const current = idx === phase;

              return (
                <Box
                  key={s.step}
                  sx={{
                    textAlign: 'center',
                    p: 0.75,
                    borderRadius: '8px',
                    bgcolor: current ? 'rgba(32,178,170,0.25)' : done ? 'rgba(16,185,129,0.15)' : 'rgba(255,255,255,0.05)',
                    border: '1px solid',
                    borderColor: current ? '#5eead4' : done ? '#34d399' : 'transparent',
                    transition: 'all .2s ease',
                  }}
                >
                  <Typography sx={{ fontSize: 12, fontWeight: 800, color: current ? '#5eead4' : done ? '#86efac' : 'rgba(255,255,255,0.5)' }}>
                    {done ? '✓' : s.step}. {s.label.split(' ')[0]}
                  </Typography>
                </Box>
              );
            })}
          </Box>

          <Typography sx={{ fontWeight: 700, fontSize: 14, color: 'rgba(255,255,255,0.9)', textAlign: 'center' }}>
            {CLINICAL_STEPS[phase].desc}
          </Typography>

          {/* Mobile: Android mata conexão se trocar de app durante processamento */}
          <Typography sx={{ fontSize: 12, opacity: 0.7, mt: 1, textAlign: 'center', display: { xs: 'block', sm: 'none' } }}>
            {MOBILE_HINT}
          </Typography>
        </Box>
      )}

      {/* RESULTADO — reveal escalonado por linha + tease "8 de 55" (conversão) */}
      {result && !loading && (() => {
        const shown = result.items.length;
        const total = Math.max(result.totalDetected ?? shown, shown);
        const hidden = Math.max(total - shown, 0);
        return (
        <Box sx={{ mt: 2.5, borderRadius: '16px', bgcolor: 'rgba(0,0,0,.35)', border: '1px solid rgba(255,255,255,.25)', p: { xs: 2, md: 3 } }}>
          {/* Herói de conversão: 8 DE 55 — o número grande é o TOTAL do laudo */}
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.75, flexWrap: 'wrap' }} useFlexGap>
            <Typography sx={{ fontWeight: 800, fontSize: { xs: 26, sm: 30 }, fontFamily: 'Poppins, sans-serif', lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>
              {shown}<span style={{ opacity: 0.55, fontWeight: 700 }}> de </span>{total}
            </Typography>
            <Box>
              <Typography sx={{ fontWeight: 700, fontSize: 13, lineHeight: 1.2 }}>valores no seu exame</Typography>
              <Typography sx={{ fontSize: 12, opacity: 0.8, lineHeight: 1.3 }}>{hidden > 0 ? `mostrando os ${shown} principais — ${hidden} no relatório completo` : 'todos os valores analisados'}</Typography>
            </Box>
            {abnormal > 0
              ? <Chip size="small" label={`${abnormal} ${abnormal > 1 ? 'pedem atenção' : 'pede atenção'}`} sx={{ height: 26, fontWeight: 800, fontSize: 12, bgcolor: 'rgba(251,146,60,.3)', color: '#ffd9b3', border: '1px solid rgba(251,146,60,.4)' }} />
              : <Chip size="small" label="tudo dentro da faixa do laudo" sx={{ height: 26, fontWeight: 800, fontSize: 12, bgcolor: 'rgba(52,211,153,.3)', color: '#a7f3d0', border: '1px solid rgba(52,211,153,.4)' }} />}
          </Stack>
          <Stack spacing={1}>
            {result.items.map((it: any, idx: number) => {
              const meta = FLAG_META[it.flag as string] ?? FLAG_META.UNKNOWN;
              return (
                <Stack key={idx} direction="row" spacing={1.25} alignItems="center"
                  sx={{ py: 0.8, px: 1, borderRadius: '8px', bgcolor: 'rgba(255,255,255,.05)', borderBottom: idx < result.items.length - 1 ? '1px dashed rgba(255,255,255,.14)' : 'none', animation: `dxRowIn .4s ease ${idx * 0.08}s both` }}>
                  <Typography sx={{ flex: 1, fontSize: 15, fontWeight: 700, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.name}</Typography>
                  <Typography sx={{ fontSize: 15, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                    {fmt(it.value)}{it.unit ? <span style={{ fontSize: 12, opacity: 0.8 }}> {it.unit}</span> : null}
                  </Typography>
                  <Typography sx={{ fontSize: 12, opacity: 0.75, display: { xs: 'none', sm: 'block' }, width: 100, textAlign: 'right' }}>
                    {it.refLow != null || it.refHigh != null ? `${fmt(it.refLow)}–${fmt(it.refHigh)}` : '—'}
                  </Typography>
                  <Chip size="small" label={meta.label} sx={{ height: 24, fontSize: 12, fontWeight: 800, bgcolor: meta.bg, color: meta.color, border: `1px solid ${meta.color}66` }} />
                </Stack>
              );
            })}
          </Stack>
          {/* TEASE de conversão: os {hidden} escondidos como linhas BORRADAS + cadeado —
              o usuário VÊ que tem mais (gatilho de curiosidade), não só lê. */}
          {hidden > 0 && (
            <Stack spacing={1} sx={{ mt: 1.5 }} aria-label={`${hidden} valores adicionais no app`}>
              {[0, 1, 2].map((i) => (
                <Stack key={i} direction="row" spacing={1.25} alignItems="center" sx={{ py: 0.65, px: 1, borderRadius: '8px', bgcolor: 'rgba(255,255,255,.04)', border: '1px dashed rgba(255,255,255,.14)' }}>
                  <Box sx={{ flex: 1, height: 10, borderRadius: '5px', bgcolor: 'rgba(255,255,255,.22)', filter: 'blur(3px)', width: `${58 - i * 9}%` }} />
                  <Box sx={{ height: 10, width: 42, borderRadius: '5px', bgcolor: 'rgba(255,255,255,.22)', filter: 'blur(3px)' }} />
                  <LockIcon sx={{ fontSize: 14, opacity: 0.65 }} />
                </Stack>
              ))}
              <Typography sx={{ textAlign: 'center', fontSize: 12, fontWeight: 700, opacity: 0.9, pt: 0.25 }}>
                ＋ {hidden} valores analisados aguardando no app
              </Typography>
            </Stack>
          )}

          <Box sx={{ mt: 2.5, borderRadius: '16px', bgcolor: 'rgba(255,255,255,.15)', p: 2, textAlign: 'center', border: '1px solid rgba(255,255,255,.2)' }}>
            <Typography sx={{ fontSize: 14, lineHeight: 1.5, fontWeight: 600 }}>
              {hidden > 0
                ? <>Os outros <b>{hidden} valores</b> + entender <b>o que isso significa</b> — explicação com IA, tendência entre exames e perguntas pro seu médico?</>
                : <>Quer entender <b>o que isso significa</b> — explicação com IA, tendência entre exames e perguntas pro seu médico?</>}
            </Typography>

            {/* Lead opcional (wizard público): recebe o convite do app por e-mail. */}
            {!leadDone ? (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap sx={{ mt: 1.5, maxWidth: 420, mx: 'auto' }}>
                <TextField
                  size="small"
                  type="email"
                  placeholder="Seu e-mail (opcional)"
                  value={leadEmail}
                  onChange={(e) => { setLeadEmail(e.target.value); setLeadErr(''); }}
                  sx={{
                    flex: 1, bgcolor: 'rgba(255,255,255,.96)', borderRadius: '12px',
                    '& .MuiOutlinedInput-root': { borderRadius: '12px', fontSize: 14 },
                    '& input': { color: '#0f5f5a' },
                  }}
                />
                <Button
                  onClick={() => void sendLead()}
                  disabled={leadSending}
                  sx={{ borderRadius: '999px', px: 3, fontWeight: 800, fontSize: 14, textTransform: 'none', bgcolor: 'rgba(255,255,255,.25)', color: '#fff', border: '1px solid rgba(255,255,255,.45)', '&:hover': { bgcolor: 'rgba(255,255,255,.35)' } }}
                >
                  {leadSending ? 'Enviando…' : 'Receber convite'}
                </Button>
              </Stack>
            ) : (
              <Typography sx={{ fontSize: 13.5, fontWeight: 800, color: '#a7f3d0', mt: 1.5 }}>📩 Pronto! Confira seu e-mail.</Typography>
            )}
            {leadErr && <Typography sx={{ fontSize: 12, color: '#ffd9b3', mt: 0.5 }}>{leadErr}</Typography>}

            <Button onClick={() => navigate('/registrar')} endIcon={<ArrowForwardIcon />}
              sx={{ mt: 1.75, borderRadius: '999px', px: 4, py: 1.25, fontWeight: 800, fontSize: 15, textTransform: 'none', bgcolor: '#ffffff', color: '#0f5f5a', boxShadow: '0 10px 24px rgba(0,0,0,.28)', '&:hover': { bgcolor: '#f0fafa', transform: 'translateY(-1px)' } }}>
              Criar conta grátis — 1º resumo por nossa conta
            </Button>
            <Typography sx={{ fontSize: 12, opacity: 0.8, mt: 1, fontWeight: 500 }}>Créditos de boas-vindas · sem cartão · cancele quando quiser</Typography>
          </Box>
        </Box>
        );
      })()}
    </Box>
  );
};
