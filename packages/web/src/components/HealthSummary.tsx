import { useState, useRef } from 'react';
import { ChartLineUp, Flag, CheckCircle, Stethoscope, Pill, Carrot, UsersThree, Target, TrendUp, CalendarBlank } from '@phosphor-icons/react';
import { Card, CardContent, Typography, Box, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Paper, Chip, Stack, Divider, Button, IconButton, Accordion, AccordionSummary, AccordionDetails, useMediaQuery, useTheme, Popover } from '@mui/material';
import { AppCard } from './AppCard';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import PrintIcon from '@mui/icons-material/Print';
import { DrExame } from './DrExame';
import { printDocument, setSpeechRate, speakText, stopSpeakText } from '../utils/nativeDoc';
import { tealText } from '../theme';
import { VoiceSummaryPlayer } from './VoiceSummaryPlayer';
import ShareIcon from '@mui/icons-material/Share';
import VolumeUpIcon from '@mui/icons-material/RecordVoiceOver';
import ReactMarkdown from 'react-markdown';
import { API_URL, token } from '../config';
import { ShareDialog } from './ShareDialog';
import { WhatIsThis } from './WhatIsThis';
import { findIdealRange, isAboveIdeal } from '@meus-exames/shared';

interface ComparativoRow { name: string; anterior?: string | null; atual?: string | null; leitura?: string | null; entenda?: string | null; possibleCauses?: string[] }
interface Summary {
  resumoGeral?: string;
  comparativo?: ComparativoRow[];
  pontosAtencao?: { titulo: string; detalhe: string }[];
  coisasBoas?: string[];
  leituraFinal?: string;
  perguntasParaOMedico?: string[];
  interacoesMedicamentos?: { medicamento: string; analito: string; observacao: string }[];
  sugestoesNutricao?: string[];
  comparacaoFamiliar?: string | null;
  metasSaude?: { analito: string; meta: string; prazo?: string | null }[];
  // Marcadores sem medição recente (populado pelo backend a partir do snapshot — datas reais).
  desatualizados?: { marcador: string; ultimoResultado?: string | null; data?: string | null; haMeses?: number | null; situacao?: string | null }[];
  // Evolução por marcador (direção + Δ% do DB).
  evolucao?: { name: string; direcao: string; detalhe?: string | null }[];
  // Alterações antigas já normalizadas (eram anormais, voltaram ao normal).
  antigosNormalizados?: { name: string; quando?: string | null; detalhe?: string | null }[];
  // FEATURE C — diretrizes de sociedades médicas citadas na resposta (parse server-side).
  sources?: { label: string; topic: string }[];
  // Triagem de urgência (camada 1 — determinística, computada no server). Banner no ExamShow.
  urgency?: { level: 'CRITICO' | 'ATENCAO' | 'ACOMPANHAR' | 'NORMAL'; message?: string | null };
  disclaimer?: string;
}

const num = (s?: string | null): number | null => {
  if (!s) return null;
  const m = String(s).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.').match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
};

const Variation = ({ anterior, atual, leitura }: { anterior?: string | null; atual?: string | null; leitura?: string | null }) => {
  const a = num(anterior), b = num(atual);
  if (a != null && b != null) {
    const d = b - a;
    const eq = Math.abs(d) < 1e-9;
    if (eq) return <Chip size="small" label="estável" sx={{ bgcolor: 'action.hover', color: 'text.secondary' }} />;
    const up = d > 0;
    const cor = leitura?.toLowerCase().includes('aten') ? '#c2410c' : up ? '#178f89' : '#047857';
    return <Chip size="small" sx={{ bgcolor: `${cor}15`, color: cor, fontWeight: 700 }} label={`${up ? '↑' : '↓'} ${d > 0 ? '+' : ''}${Number(d.toFixed(2))}`} />;
  }
  if (leitura) return <Chip size="small" variant="outlined" label={leitura} sx={{ fontSize: 12 }} />;
  return null;
};

/** "🎯 ideal <X" — alvo ótimo (não só de referência) quando há faixa ideal pro marcador. */
const IdealBadge = ({ name, atual }: { name: string; atual?: string | null }) => {
  const ideal = findIdealRange(name);
  if (!ideal) return null;
  const acima = isAboveIdeal(num(atual), ideal);
  return (
    <Chip size="small" variant="outlined"
      sx={{ fontSize: 12, height: 18, mt: 0.3, borderColor: acima ? '#c2410c55' : 'divider', color: acima ? '#c2410c' : 'text.secondary' }}
      label={`🎯 ${ideal.label}`} />
  );
};

const asArr = (x: any): any[] => (Array.isArray(x) ? x : x == null ? [] : [x]);

/** "ℹ️ Possíveis explicações (educativo)" — hipóteses determinísticas do server (camada 2):
 *  causas comuns primeiro + disclaimer fixo. Colapsado por padrão (não compete com o resumo). */
const CausesToggle = ({ causes }: { causes?: string[] }) => {
  const [open, setOpen] = useState(false);
  if (!causes?.length) return null;
  return (
    <Box sx={{ mt: 0.5 }}>
      <Typography
        component="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        sx={{ background: 'none', border: 'none', p: 0, m: 0, cursor: 'pointer', fontSize: 12, fontWeight: 700, color: (t) => tealText(t.palette.mode), textAlign: 'left', display: 'block' }}
      >
        ℹ️ Possíveis explicações (educativo) {open ? '▲' : '▼'}
      </Typography>
      {open && (
        <Box sx={{ mt: 0.5, pl: 1, borderLeft: '2px solid', borderColor: 'divider' }}>
          {causes.map((c, i) => (
            <Typography key={i} variant="body2" sx={{ color: 'text.secondary', lineHeight: 1.5 }}>• {c}</Typography>
          ))}
          <Typography variant="caption" sx={{ display: 'block', mt: 0.25, color: 'text.secondary' }}>
            Não é diagnóstico — consulte seu médico.
          </Typography>
        </Box>
      )}
    </Box>
  );
};

/** Nome de exame: trunca em 2 linhas; se longo, clica e abre popover com o texto completo + "entenda". */
export const NameToggle = ({ name, entenda }: { name: string; entenda?: string | null }) => {
  const [a, setA] = useState<HTMLElement | null>(null);
  const long = (name || '').length > 24;
  return (
    <>
      <Box
        component="span"
        onClick={long ? (e) => { e.stopPropagation(); setA(e.currentTarget); } : undefined}
        sx={{
          fontWeight: 700, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
          cursor: long ? 'pointer' : 'default', minWidth: 0,
        }}
      >
        {name}{long && <Box component="span" sx={{ color: 'primary.main', fontSize: 12, ml: 0.5 }}>…mais</Box>}
      </Box>
      <Popover open={!!a} anchorEl={a} onClose={() => setA(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slotProps={{ paper: { sx: { maxWidth: 340, borderRadius: '12px' } } }}>
        <Box sx={{ p: 2, maxWidth: 340 }}>
          <Typography sx={{ fontWeight: 800, color: (t) => tealText(t.palette.mode) }}>{name}</Typography>
          {entenda && <Typography variant="body2" sx={{ mt: 1, color: 'text.secondary' }}>💡 {entenda}</Typography>}
        </Box>
      </Popover>
    </>
  );
};

export const HealthSummary = ({ analysis }: { analysis?: any }) => {
  const raw: Summary | undefined = analysis?.structured;
  const contentMd: string | undefined = analysis?.contentMd;
  const [shareOpen, setShareOpen] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [rate, setRate] = useState(1);
  const restartingRef = useRef(false);
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  // Normaliza: a IA às vezes devolve esses campos como string/null em vez de array — força array p/ não quebrar o .map
  const structured: Summary | undefined = raw
    ? {
        ...raw,
        comparativo: asArr(raw.comparativo),
        pontosAtencao: asArr(raw.pontosAtencao),
        coisasBoas: asArr(raw.coisasBoas),
        perguntasParaOMedico: asArr(raw.perguntasParaOMedico),
        interacoesMedicamentos: asArr(raw.interacoesMedicamentos),
        sugestoesNutricao: asArr(raw.sugestoesNutricao),
        metasSaude: asArr(raw.metasSaude),
      }
    : undefined;

  const speak = (newRate?: number) => {
    const text = [structured?.resumoGeral, structured?.leituraFinal].filter(Boolean).join('. ');
    if (!text) return;
    setSpeaking(true);
    // speakText usa TTS nativo (voz pt-BR) no APK e speechSynthesis no web.
    if (newRate != null) setSpeechRate(newRate);
    void speakText(text, {
      onDone: () => { if (!restartingRef.current) setSpeaking(false); },
      onFail: () => { if (!restartingRef.current) setSpeaking(false); },
    });
  };
  const stopSpeak = () => { void stopSpeakText(); setSpeaking(false); };
  const changeRate = (r: number) => {
    setRate(r);
    setSpeechRate(r); // com a fala em andamento o motor troca sem recomeçar
  };

  const printSummary = () => {
    const esc = (s?: string) => (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const rows = (structured?.comparativo ?? []).map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.anterior ?? '—')}</td><td style="font-weight:700">${esc(c.atual ?? '—')}</td><td>${esc(c.leitura ?? '')}</td><td style="font-size:12px;color:#555">${esc(c.entenda ?? '')}</td></tr>`).join('');
    const atencao = (structured?.pontosAtencao ?? []).map((p) => `<li><b>${esc(p.titulo)}</b> — ${esc(p.detalhe)}</li>`).join('');
    const boas = (structured?.coisasBoas ?? []).map((b) => `<li>${esc(b)}</li>`).join('');
    const perg = (structured?.perguntasParaOMedico ?? []).map((q) => `<li>${esc(q)}</li>`).join('');
    const __docHtml = (`<!doctype html><html><head><meta charset="utf-8"><title>Resumo de Saúde</title><style>body{font-family:Segoe UI,Arial,sans-serif;padding:34px;line-height:1.6;color:#15233b;max-width:760px;margin:auto}h1{font-size:22px}h2{font-size:16px;margin-top:22px;color:#0f766e}table{border-collapse:collapse;width:100%;font-size:13px}td,th{border:1px solid #ddd;padding:6px 8px}th{background:#eef3fb}</style></head><body><h1>Resumo de Saúde</h1>${structured?.resumoGeral ? `<p>${esc(structured.resumoGeral)}</p>` : ''}${rows ? `<h2>Comparativo</h2><table><tr><th>Exame</th><th>Anterior</th><th>Atual</th><th>Variação</th><th>O que significa</th></tr>${rows}</table>` : ''}${atencao ? `<h2>Pontos de atenção</h2><ul>${atencao}</ul>` : ''}${boas ? `<h2>Coisas boas</h2><ul>${boas}</ul>` : ''}${structured?.leituraFinal ? `<h2>Leitura final</h2><p>${esc(structured.leituraFinal)}</p>` : ''}${perg ? `<h2>Perguntas para o médico</h2><ol>${perg}</ol>` : ''}<p style="color:#888;font-size:12px">${esc(structured?.disclaimer || 'Análise educativa. Não substitui avaliação médica.')}</p></body></html>`);
    void printDocument('Resumo de Saúde', __docHtml);
  };

  if (!structured) {
    return (
      <AppCard kind="tinted" tone="primary" sx={{ mt: 3 }}>
        <CardContent>
          <Typography variant="h6" gutterBottom>🤖 Resumo de saúde</Typography>
          <ReactMarkdown>{contentMd || ''}</ReactMarkdown>
        </CardContent>
      </AppCard>
    );
  }

  // Seção colapsável (Accordion) — acaba com o "scroll infinito" da análise.
  const AccordionSection = ({ icon, title, color, count, defaultExpanded = false, children }: any) => (
    <Accordion defaultExpanded={defaultExpanded} disableGutters elevation={0} sx={{
      mt: 1.5, borderRadius: '12px !important', overflow: 'hidden',
      background: `${color}0D`, border: `1px solid ${color}33`, '&:before': { display: 'none' },
    }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ minHeight: '48px !important', '& .MuiAccordionSummary-content': { my: 0.75 } }}>
        <Typography sx={{ fontWeight: 800, color, display: 'flex', alignItems: 'center', gap: 1, fontSize: '1.02rem' }}>
          <Box component="span" sx={{ fontSize: '1.1rem' }}>{icon}</Box> {title}
          {count != null && <Chip size="small" label={count} sx={{ ml: 0.5, bgcolor: `${color}22`, color, height: 20, fontWeight: 700 }} />}
        </Typography>
      </AccordionSummary>
      <AccordionDetails sx={{ pt: 1, pb: 2, px: 2 }}>{children}</AccordionDetails>
    </Accordion>
  );

  return (
    <Card sx={{ mt: 3, borderRadius: '12px', overflow: 'hidden', boxShadow: '0 4px 20px rgba(32,178,170,.08)' }}>
      {/* Header */}
      <Box sx={{ background: 'linear-gradient(135deg, rgba(32,178,170,0.12), rgba(32,178,170,0.05))', p: 2.5, borderBottom: '2px solid #178f89' }}>
        <Stack direction="row" alignItems="center" spacing={2}>
          <DrExame size={48} sx={{ borderRadius: '50%', border: '3px solid #fff', boxShadow: '0 4px 14px rgba(32,178,170,.22)' }} />
          <Box sx={{ flex: 1 }}>
            <Typography variant="h6" sx={{ fontWeight: 800, color: 'text.primary' }}>Análise de Saúde</Typography>
            {/* Aviso de IA (02/12/26): o "?" explica, em linguagem de gente, o que a IA faz e o que não faz. */}
            <Typography component="p" sx={{ color: 'text.secondary', fontSize: 13, m: 0, display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}>
              Resumo educativo — não substitui consulta médica
              <WhatIsThis topic="ia" compact />
            </Typography>
          </Box>
        </Stack>
        {/* Player de Voz com Ondas Sonoras e Ações Rápidas */}
        <Box sx={{ mt: 2 }}>
          <VoiceSummaryPlayer
            text={[structured.resumoGeral, structured.leituraFinal].filter(Boolean).join('. ')}
            title="Dr. Exame Explica em Áudio"
            subtitle="Toque no Play para ouvir o resumo do laudo"
            colorScheme="teal"
            compact
          />
        </Box>

        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" justifyContent={{ xs: 'flex-start', sm: 'flex-end' }} sx={{ mt: 1.5 }}>
          <Button size="small" variant="outlined" startIcon={<ShareIcon />} onClick={() => setShareOpen(true)} sx={{ borderRadius: '999px', textTransform: 'none', fontWeight: 700, fontSize: 12, px: 1.5, borderColor: 'rgba(32,178,170,0.35)', color: (t) => tealText(t.palette.mode) }}>
            Compartilhar
          </Button>
          <Button size="small" variant="outlined" startIcon={<PrintIcon />} onClick={printSummary} sx={{ borderRadius: '999px', textTransform: 'none', fontWeight: 700, fontSize: 12, px: 1.5, borderColor: 'rgba(32,178,170,0.35)', color: (t) => tealText(t.palette.mode) }}>
            Imprimir / PDF
          </Button>
        </Stack>
      </Box>

      <CardContent sx={{ p: 3 }}>
        {/* Resumo geral */}
        {structured.resumoGeral && (
          <Typography sx={{ fontSize: '1.08rem', lineHeight: 1.7, color: 'text.primary' }}>{structured.resumoGeral}</Typography>
        )}

        {/* Comparativo */}
        {structured.comparativo && structured.comparativo.length > 0 && (
          <AccordionSection icon={<ChartLineUp size={17} weight="duotone" />} title="Comparativo (anterior × atual)" color="#178f89" count={structured.comparativo.length} defaultExpanded>
            {isMobile ? (
              // Mobile: cards (não quebra labels como a tabela)
              <Stack spacing={1}>
                {structured.comparativo.map((c, i) => (
                  <Box key={i} sx={{ p: 1.25, borderRadius: '12px', bgcolor: 'rgba(32,178,170,0.07)', border: '1px solid', borderColor: 'divider' }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1}>
                      <NameToggle name={c.name} entenda={c.entenda} />
                      <Variation anterior={c.anterior} atual={c.atual} leitura={c.leitura} />
                    </Stack>
                    <Stack direction="row" spacing={0.75} alignItems="baseline" sx={{ mt: 0.5 }} flexWrap="wrap">
                      <Typography variant="body2" color="text.secondary" sx={{ wordBreak: 'break-word' }}>{c.anterior || '—'}</Typography>
                      <Typography variant="body2" color="primary.main" sx={{ fontWeight: 800 }}>→</Typography>
                      <Typography sx={{ fontWeight: 800, wordBreak: 'break-word', color: (t) => t.palette.mode === 'dark' ? '#5fc9c3' : '#0f766e' }}>{c.atual || '—'}</Typography>
                      <IdealBadge name={c.name} atual={c.atual} />
                    </Stack>
                    <CausesToggle causes={c.possibleCauses} />
                  </Box>
                ))}
              </Stack>
            ) : (
              <TableContainer component={Paper} variant="outlined" sx={{ border: 'none' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'rgba(32,178,170,0.12)', borderBottom: '2px solid #178f89' } }}>
                      <TableCell>Exame</TableCell>
                      <TableCell align="center">Anterior</TableCell>
                      <TableCell align="center">Atual</TableCell>
                      <TableCell align="center">Variação</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {structured.comparativo.map((c, i) => (
                      <TableRow key={i} sx={{ '&:hover': { bgcolor: 'rgba(32,178,170,0.05)' }, '& td': { py: 1.2, fontSize: '0.95rem' } }}>
                        <TableCell sx={{ fontWeight: 600, maxWidth: 240 }}><NameToggle name={c.name} entenda={c.entenda} /><IdealBadge name={c.name} atual={c.atual} /><CausesToggle causes={c.possibleCauses} /></TableCell>
                        <TableCell align="center" sx={{ color: 'text.secondary' }}>{c.anterior || '—'}</TableCell>
                        <TableCell align="center" sx={{ fontWeight: 800, fontSize: '1.1rem !important' }}>{c.atual || '—'}</TableCell>
                        <TableCell align="center"><Variation anterior={c.anterior} atual={c.atual} leitura={c.leitura} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
            {structured.comparativo.some((c) => c.entenda) && (
              <Box sx={{ mt: 1 }}>
                {structured.comparativo.filter((c) => c.entenda).slice(0, 3).map((c, i) => (
                  <Typography key={i} variant="body2" sx={{ color: 'text.secondary', mt: 0.5 }}>💡 <strong>{c.name}:</strong> {c.entenda}</Typography>
                ))}
              </Box>
            )}
          </AccordionSection>
        )}

        {/* Pontos de atenção */}
        {structured.pontosAtencao && structured.pontosAtencao.length > 0 && (
          <AccordionSection icon={<Flag size={17} weight="duotone" />} title="Pontos que merecem atenção" color="#c2410c" count={structured.pontosAtencao.length} defaultExpanded>
            {structured.pontosAtencao.map((p, i) => (
              <Box key={i} sx={{ mb: 1.5, '&:last-child': { mb: 0 } }}>
                <Typography sx={{ fontWeight: 700, color: 'text.primary' }}>{i + 1}. {p.titulo}</Typography>
                <Typography variant="body2" sx={{ color: 'text.secondary', mt: 0.3 }}>{p.detalhe}</Typography>
              </Box>
            ))}
          </AccordionSection>
        )}

        {/* Coisas boas */}
        {structured.coisasBoas && structured.coisasBoas.length > 0 && (
          <AccordionSection icon={<CheckCircle size={17} weight="duotone" />} title="Coisas boas" color="#047857">
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
              {structured.coisasBoas.map((b, i) => <Chip key={i} sx={{ bgcolor: '#04785715', color: '#047857', fontWeight: 600 }} label={b} />)}
            </Stack>
          </AccordionSection>
        )}

        {/* Leitura final */}
        {structured.leituraFinal && (
          <Box sx={{ mt: 2, p: 2.5, borderRadius: '12px', background: 'linear-gradient(135deg, rgba(32,178,170,0.10), rgba(32,178,170,0.04))', border: '1px solid', borderColor: 'divider' }}>
            <Typography sx={{ fontWeight: 800, color: (t) => t.palette.mode === 'dark' ? '#5fc9c3' : '#0f766e', mb: 0.5, fontSize: '1.05rem' }}>📌 Leitura final</Typography>
            <Typography sx={{ lineHeight: 1.7 }}>{structured.leituraFinal}</Typography>
          </Box>
        )}

        {/* Perguntas */}
        {structured.perguntasParaOMedico && structured.perguntasParaOMedico.length > 0 && (
          <AccordionSection icon={<Stethoscope size={17} weight="duotone" />} title="Perguntas para levar ao médico" color="#6366f1" count={structured.perguntasParaOMedico.length}>
            {structured.perguntasParaOMedico.map((q, i) => (
              <Typography key={i} sx={{ py: 0.5, pl: 1, borderLeft: '3px solid #6366f133' }}>{i + 1}. {q}</Typography>
            ))}
          </AccordionSection>
        )}

        {/* 💊 Interações medicamento × exame */}
        {structured.interacoesMedicamentos && structured.interacoesMedicamentos.length > 0 && (
          <AccordionSection icon={<Pill size={17} weight="duotone" />} title="Interações medicamento × exame" color="#ef4444">
            {structured.interacoesMedicamentos.map((m, i) => (
              <Box key={i} sx={{ mb: 1, p: 1.5, borderRadius: '12px', bgcolor: 'rgba(239,68,68,0.08)' }}>
                <Typography sx={{ fontWeight: 700, fontSize: '0.95rem' }}>{m.medicamento} → {m.analito}</Typography>
                <Typography variant="body2" sx={{ color: 'text.secondary' }}>{m.observacao}</Typography>
              </Box>
            ))}
          </AccordionSection>
        )}

        {/* 🥗 Sugestões de nutrição */}
        {structured.sugestoesNutricao && structured.sugestoesNutricao.length > 0 && (
          <AccordionSection icon={<Carrot size={17} weight="duotone" />} title="Sugestões de nutrição" color="#047857">
            {structured.sugestoesNutricao.map((s, i) => (
              <Typography key={i} sx={{ py: 0.3 }}>• {s}</Typography>
            ))}
          </AccordionSection>
        )}

        {/* 👨‍👩‍👧 Comparação familiar */}
        {structured.comparacaoFamiliar && (
          <AccordionSection icon={<UsersThree size={17} weight="duotone" />} title="Comparação familiar" color="#6366f1">
            <Typography sx={{ lineHeight: 1.7 }}>{structured.comparacaoFamiliar}</Typography>
          </AccordionSection>
        )}

        {/* 🎯 Metas de saúde */}
        {structured.metasSaude && structured.metasSaude.length > 0 && (
          <AccordionSection icon={<Target size={17} weight="duotone" />} title="Metas de saúde" color="#0369a1" count={structured.metasSaude.length}>
            <Stack spacing={1}>
              {structured.metasSaude.map((m, i) => (
                <Box key={i} sx={{ p: 1.5, borderRadius: '12px', bgcolor: 'rgba(2,136,209,0.08)', border: '1px solid', borderColor: 'divider' }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} sx={{ mb: 0.5 }}>
                    <Typography sx={{ fontWeight: 700, color: (t) => t.palette.mode === 'dark' ? '#4d9be0' : '#01579b' }}>🎯 {m.analito}</Typography>
                    {m.prazo && <Chip size="small" label={m.prazo} sx={{ bgcolor: '#0369a115', color: '#0369a1', fontWeight: 700 }} />}
                  </Stack>
                  <Typography variant="body2" sx={{ color: 'text.secondary', lineHeight: 1.5, wordBreak: 'break-word' }}>{m.meta}</Typography>
                </Box>
              ))}
            </Stack>
          </AccordionSection>
        )}

        {/* 📈 Evolução desde os exames anteriores (direção + Δ% do DB) */}
        {structured.evolucao && structured.evolucao.length > 0 && (
          <AccordionSection icon={<TrendUp size={17} weight="duotone" />} title="Evolução desde os exames anteriores" color="#047857" count={structured.evolucao.length}>
            <Stack spacing={0.5}>
              {structured.evolucao.map((e, i) => {
                const dir = (e.direcao || '').toLowerCase();
                const up = dir === 'piorou' || dir === 'aumentando';
                const down = dir === 'melhorou' || dir === 'reduzindo';
                const cor = up ? '#c2410c' : down ? '#047857' : '#1976d2';
                const seta = up ? '↑' : down ? '↓' : '→';
                const label = { melhorou: 'melhorou', piorou: 'piorou', estavel: 'estável', primeiro: '1ª medição', aumentando: 'subindo', reduzindo: 'caindo' }[dir] || e.direcao;
                return (
                  <Stack key={i} direction="row" justifyContent="space-between" alignItems="center" gap={1} sx={{ py: 0.4, borderBottom: i < structured.evolucao!.length - 1 ? '1px dashed' : 'none', borderColor: 'divider' }}>
                    <Typography sx={{ fontWeight: 600, wordBreak: 'break-word' }}>{e.name}</Typography>
                    <Chip size="small" sx={{ bgcolor: `${cor}15`, color: cor, fontWeight: 700 }} label={`${seta} ${label}${e.detalhe ? ` ${e.detalhe}` : ''}`} />
                  </Stack>
                );
              })}
            </Stack>
          </AccordionSection>
        )}

        {/* ✅ Alterações antigas já normalizadas (eram anormais, voltaram ao normal — NÃO é condição atual) */}
        {structured.antigosNormalizados && structured.antigosNormalizados.length > 0 && (
          <AccordionSection icon={<CheckCircle size={17} weight="duotone" />} title="Alterações antigas já normalizadas" color="#047857" count={structured.antigosNormalizados.length}>
            <Typography variant="body2" sx={{ color: 'text.secondary', mb: 1 }}>Eram alteradas antes e voltaram ao normal — não representam condição atual.</Typography>
            <Stack spacing={0.5}>
              {structured.antigosNormalizados.map((a, i) => (
                <Stack key={i} direction="row" justifyContent="space-between" alignItems="flex-start" gap={1} sx={{ py: 0.4, borderBottom: i < structured.antigosNormalizados!.length - 1 ? '1px dashed' : 'none', borderColor: 'divider' }}>
                  <Box>
                    <Typography component="span" sx={{ fontWeight: 700 }}>{a.name}</Typography>
                    {a.quando && <Typography component="span" variant="body2" sx={{ color: 'text.secondary', ml: 1 }}>({a.quando})</Typography>}
                    {a.detalhe && <Typography variant="body2" sx={{ color: 'text.secondary', display: 'block' }}>{a.detalhe}</Typography>}
                  </Box>
                </Stack>
              ))}
            </Stack>
          </AccordionSection>
        )}

        {/* 📅 Acompanhamentos desatualizados — marcadores sem medição recente (fonte: backend/datas reais) */}
        {structured.desatualizados && structured.desatualizados.length > 0 && (
          <AccordionSection icon={<CalendarBlank size={17} weight="duotone" />} title="Acompanhamentos que podem estar desatualizados" color="#ed6c02" count={structured.desatualizados.length}>
            <Typography variant="body2" sx={{ color: 'text.secondary', mb: 1 }}>Marcadores sem medição recente — converse com seu médico sobre a necessidade de refazer.</Typography>
            <Stack spacing={0.75}>
              {structured.desatualizados.map((d, i) => (
                <Box key={i} sx={{ p: 1.25, borderRadius: '12px', bgcolor: 'rgba(237,108,2,0.08)', border: '1px solid', borderColor: 'divider' }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1} flexWrap="wrap">
                    <Typography sx={{ fontWeight: 700 }}>{d.marcador}</Typography>
                    {d.haMeses != null && <Chip size="small" label={`há ~${d.haMeses}m`} sx={{ bgcolor: '#ed6c0218', color: '#ed6c02', height: 20, fontWeight: 700 }} />}
                  </Stack>
                  <Typography variant="body2" sx={{ color: 'text.secondary', mt: 0.25 }}>
                    Último: <strong>{d.ultimoResultado || '—'}</strong>{d.data ? ` em ${d.data}` : ''}{d.situacao ? ` · ${d.situacao}` : ''}
                  </Typography>
                </Box>
              ))}
            </Stack>
          </AccordionSection>
        )}

        <Divider sx={{ my: 2 }} />
        {/* FEATURE C — rodapé discreto com as diretrizes citadas (chips 12px, teal AA) */}
        {!!structured.sources?.length && (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, alignItems: 'center', justifyContent: 'center', mb: 0.75 }}>
            <Typography component="span" sx={{ fontSize: 12, fontWeight: 700, color: (t) => tealText(t.palette.mode) }}>📚 Fontes:</Typography>
            {/* G4 — explainer "O que é isso?" (que diretrizes são essas) */}
            <WhatIsThis topic="diretrizes" />
            {structured.sources.map((s, i) => (
              <Chip key={`${s.label}-${i}`} label={s.label} size="small" sx={{ height: 20, fontSize: 12, fontWeight: 700, bgcolor: 'rgba(32,178,170,.10)', color: (t) => tealText(t.palette.mode), border: '1px solid rgba(32,178,170,.18)' }} />
            ))}
          </Box>
        )}
        <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', textAlign: 'center' }}>
          {structured.disclaimer || 'Análise educativa. Leve ao seu médico para interpretação clínica.'}
        </Typography>
        <ShareDialog analysisId={analysis?.id} open={shareOpen} onClose={() => setShareOpen(false)} />
      </CardContent>
    </Card>
  );
};
