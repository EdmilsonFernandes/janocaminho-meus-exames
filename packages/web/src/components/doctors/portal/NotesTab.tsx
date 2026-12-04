import { useEffect, useState, type ReactNode } from 'react';
import { ClinicalMarkdown, looksLikeMarkdown } from './ClinicalMarkdown';
import { Box, CircularProgress, Typography, Card, CardContent } from '@mui/material';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DeleteOutlinedIcon from '@mui/icons-material/DeleteOutlined';
import NoteAltOutlinedIcon from '@mui/icons-material/NoteAltOutlined';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import AutoAwesomeRoundedIcon from '@mui/icons-material/AutoAwesomeRounded';
import AssignmentOutlinedIcon from '@mui/icons-material/AssignmentOutlined';
import SummarizeOutlinedIcon from '@mui/icons-material/SummarizeOutlined';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import SaveAsOutlinedIcon from '@mui/icons-material/SaveAsOutlined';
import DeleteOutlineOutlinedIcon from '@mui/icons-material/DeleteOutlineOutlined';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import { API_URL } from '../../../config';
import { copyText } from '../../../utils/clipboard';
import { useReuiThemeSync } from '@/components/reui/useReuiThemeSync';
import {
  Frame,
  FrameHeader,
  FrameTitle,
  FrameDescription,
  FramePanel,
  FrameFooter,
} from '@/components/reui/frame';
import { Badge as ReuiBadge } from '@/components/reui/badge';
import { Alert, AlertTitle, AlertDescription } from '@/components/reui/alert';
import {
  Timeline,
  TimelineItem,
  TimelineSeparator,
  TimelineIndicator,
  TimelineHeader,
  TimelineTitle,
  TimelineDate,
  TimelineContent,
} from '@/components/reui/timeline';
import {
  Empty as ReuiEmpty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
} from '@/components/ui/empty';
import { IconTile } from '@/components/reui/patterns';
import { ReuiTextarea } from '@/components/reui/form-controls';
import { AI_DRAFT_NOTICE, draftErrorMessage, ensureAiFooter, isAiRefusal } from '../ficha/fichaModel';

/** Modelos rápidos clínicos para o médico preencher com 1 clique. */
// "Sinais de Alerta" (03/12/26): o texto antigo mandava ao pronto-socorro quem tinha PA > 140x90
// SEM sintomas — pela Diretriz Brasileira de Hipertensão (SBC) isso é avaliação ambulatorial, não
// emergência. Emergência/urgência hipertensiva = PA ≥ 180×120 mmHg OU pressão alta com sintoma
// de lesão de órgão-alvo (dor no peito, falta de ar, dor forte de cabeça, alteração visual, déficit).
const getTemplates = (patient?: any) => [
  {
    icon: '⚖️',
    label: 'Peso / Sinais',
    text: `Peso: ${patient?.weight ? `${patient.weight} kg` : '___ kg'} · PA: ___x___ mmHg · FC: ___ bpm`,
  },
  {
    icon: '🩺',
    label: 'Conduta',
    text: 'Conduta: Paciente orientado sobre o quadro clínico. Manter medicações habituais e estilo de vida saudável.',
  },
  {
    icon: '💊',
    label: 'Ajuste de Remédio',
    text: 'Ajuste medicamentoso: Ajustada dosagem de [Medicamento]. Orientado posologia e horários.',
  },
  {
    icon: '📅',
    label: 'Retorno 60d',
    text: 'Retorno solicitado em 60 dias com novos exames laboratoriais de acompanhamento.',
  },
  {
    icon: '🥗',
    label: 'Estilo de Vida',
    text: 'Orientações: Reforçado hábito de hidratação, controle de sal/açúcar e prática regular de atividade física.',
  },
  {
    icon: '⚠️',
    label: 'Sinais de Alerta',
    text: 'Sinais de alerta explicados. Se dor no peito, falta de ar, dor forte de cabeça, alteração visual ou déficit neurológico, ou PA ≥ 180×120 mmHg, buscar pronto atendimento.',
  },
];

/** Empty state compacto das views do portal (mantido exportado para compatibilidade). */
export const Empty = ({ label, icon = '📭' }: { label: string; icon?: string }) => (
  <Card
    sx={{
      borderRadius: '20px',
      border: '1px solid',
      borderColor: 'divider',
      boxShadow: '0 2px 10px rgba(0,0,0,0.04)',
    }}
  >
    <CardContent>
      <Box sx={{ textAlign: 'center', py: 4 }}>
        <Box sx={{ fontSize: 44, mb: 1 }}>{icon}</Box>
        <Typography color="text.secondary" sx={{ fontWeight: 500 }}>
          {label}
        </Typography>
      </Box>
    </CardContent>
  </Card>
);

/* ── Co-piloto SOAP / plano / PES (03/12/26 — visão do médico #4) ──────────────────
   O servidor já tinha POST /soap, POST /action-plan e GET /export-pes e a barra lateral já
   vendia "SOAP e planos ilimitados" no Pro — mas NENHUMA tela chamava. Aqui o rascunho de IA
   entra EDITÁVEL, com aviso fixo de rascunho + carimbo da Res. CFM 2.454/2026; "Salvar na
   anotação" transforma em nota normal do prontuário do médico (nada vai ao paciente por aqui). */

type DraftKind = 'soap' | 'plan' | 'pes';
type Draft = { kind: DraftKind; text: string; modelUsed: string | null; cached?: boolean; generatedAt?: string | null };
type DraftBody = { cached?: boolean; generatedAt?: string; contentMd?: string; modelUsed?: string; text?: string; cid10?: unknown[]; message?: string; error?: string } | null;
type PlanInfo = { isPremium?: boolean; freeUsed?: number; freeLimit?: number } | null;

const KIND_LABEL: Record<DraftKind, string> = { soap: 'Rascunho SOAP (IA)', plan: 'Plano de acompanhamento (IA)', pes: 'Resumo + CID-10 (PES)' };
const KIND_NOTE: Record<DraftKind, string> = { soap: 'IA · revisar', plan: 'IA · revisar', pes: 'determinístico · CID-10 a confirmar' };
const KIND_PATH: Record<DraftKind, string> = { soap: '/soap', plan: '/action-plan', pes: '/export-pes' };

const COPILOT_ACTIONS: { kind: DraftKind; label: string; icon: ReactNode }[] = [
  { kind: 'soap', label: 'Gerar rascunho SOAP (IA)', icon: <AutoAwesomeRoundedIcon sx={{ fontSize: 18 }} /> },
  { kind: 'plan', label: 'Plano de acompanhamento (IA)', icon: <AssignmentOutlinedIcon sx={{ fontSize: 18 }} /> },
  { kind: 'pes', label: 'Exportar resumo + CID-10 (PES)', icon: <SummarizeOutlinedIcon sx={{ fontSize: 18 }} /> },
];

/** Botão ≥ 44px (contrato de acabamento: alvo de toque mínimo em todo controle). */
const copilotBtn =
  'inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-full border border-primary/25 bg-primary/[0.06] px-3 py-2 text-xs font-bold text-primary transition hover:border-primary hover:bg-primary/15 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer text-center';
const draftBtn = 'inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 py-2 text-xs font-extrabold transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-50';

/** Token do médico: prop nova (opcional) ou a chave que o portal já guarda (padrão de utils/atenderAgora.ts). */
const readDoctorToken = (prop?: string | null): string | null => {
  if (prop) return prop;
  try { return localStorage.getItem('doctorToken'); } catch { return null; }
};

export const NotesTab = ({
  notes,
  newNote,
  setNewNote,
  onAdd,
  onDelete,
  onSave,
  patient,
  token,
}: {
  notes: any[];
  newNote: string;
  setNewNote: (s: string) => void;
  onAdd: () => void;
  onDelete: (id: string) => void;
  onSave: (id: string, content: string) => void;
  patient?: any;
  /** Token do médico (opcional): sem ele, lê de localStorage('doctorToken') como o resto do portal. */
  token?: string | null;
}) => {
  const themeClass = useReuiThemeSync();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  // co-piloto
  const patientId: string = patient?.id ?? '';
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busyKind, setBusyKind] = useState<DraftKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const [plan, setPlan] = useState<PlanInfo>(null);
  const [editingDraft, setEditingDraft] = useState(false); // rascunho abre formatado para LER; editar é um toque
  const [pendingAdd, setPendingAdd] = useState(false); // "Salvar na anotação": dispara onAdd quando newNote já tem o texto

  const templates = getTemplates(patient);

  const applyTemplate = (tplText: string) => {
    if (!newNote.trim()) {
      setNewNote(tplText);
    } else {
      setNewNote(`${newNote.trim()}\n\n${tplText}`);
    }
  };

  // Plano do médico (cota grátis x Pro) — best-effort, só para o selo ao lado dos botões.
  useEffect(() => {
    const tok = readDoctorToken(token);
    if (!tok) return;
    let alive = true;
    fetch(`${API_URL}/doctor/me/plan`, { headers: { Authorization: `Bearer ${tok}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: PlanInfo) => { if (alive) setPlan(d); })
      .catch(() => { if (alive) setPlan(null); });
    return () => { alive = false; };
  }, [token]);

  // "Salvar na anotação": o portal posta o que está em `newNote` — o texto entra primeiro, e o
  // onAdd() dispara só no render seguinte (com o estado já atualizado). Passa a ser nota normal.
  useEffect(() => {
    if (!pendingAdd || !newNote.trim()) return;
    setPendingAdd(false);
    onAdd();
  }, [pendingAdd, newNote, onAdd]);

  const generate = async (kind: DraftKind, force = false) => {
    const tok = readDoctorToken(token);
    if (!patientId || !tok) { setError('Abra o paciente no portal para gerar o rascunho.'); return; }
    setBusyKind(kind);
    setError(null);
    try {
      const r = await fetch(`${API_URL}/doctor/patients/${patientId}${KIND_PATH[kind]}`, {
        method: kind === 'pes' ? 'GET' : 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
        ...(kind === 'pes' ? {} : { body: JSON.stringify(force ? { force: true } : {}) }),
      });
      let body: DraftBody = null;
      try { body = (await r.json()) as DraftBody; } catch { body = null; }
      if (!r.ok || !body) { setError(draftErrorMessage(r.status, body)); return; }
      const text = kind === 'pes' ? body.text ?? '' : body.contentMd ?? '';
      if (!text.trim()) { setError(draftErrorMessage(500)); return; }
      // Segunda trava contra a recusa da IA ("não posso montar um plano de conduta…"): ela nunca
      // entra no rascunho que o médico salvaria como anotação (o servidor já filtra; isto cobre servidor antigo).
      if (kind !== 'pes' && isAiRefusal(text)) { setError('A IA devolveu uma recusa em vez do rascunho. Tente gerar de novo.'); return; }
      setDraft({ kind, text, modelUsed: kind === 'pes' ? null : body.modelUsed ?? null, cached: !!body.cached, generatedAt: body.generatedAt ?? null });
      setEditingDraft(kind === 'pes');
    } catch {
      setError(draftErrorMessage(0));
    } finally {
      setBusyKind(null);
    }
  };

  /** Texto que sai do rascunho (Copiar / Salvar): carimbo da Res. CFM 2.454/2026 garantido nos documentos com IA. */
  const draftOut = (d: Draft) => (d.kind === 'pes' ? d.text : ensureAiFooter(d.text));

  const copyDraft = async () => {
    if (!draft) return;
    const ok = await copyText(draftOut(draft));
    setCopied(ok ? 'ok' : 'fail');
    setTimeout(() => setCopied(null), 1800);
  };

  const saveDraft = () => {
    if (!draft || !draft.text.trim()) return;
    setNewNote(draftOut(draft).trim());
    setPendingAdd(true);
    setDraft(null);
  };

  const planLabel = plan?.isPremium
    ? 'Dr. Exame Pro · ilimitado'
    : plan
      ? `Grátis · ${plan.freeUsed ?? 0}/${plan.freeLimit ?? 5} usados este mês`
      : null;

  return (
    <div className={`reui-scope ${themeClass} space-y-4`}>
      {/* Editor de Evolução Clínica em ReUI Frame */}
      <Frame>
        <FrameHeader className="flex flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <IconTile tone="primary" size="sm">
              <NoteAltOutlinedIcon sx={{ fontSize: 18 }} />
            </IconTile>
            <div>
              <FrameTitle>Nova evolução / anotação clínica</FrameTitle>
              <FrameDescription>
                Registre condutas, sinais vitais e orientações no prontuário do paciente
              </FrameDescription>
            </div>
          </div>
          <ReuiBadge variant="primary-light" size="xs">
            Prontuário rápido
          </ReuiBadge>
        </FrameHeader>

        <FramePanel className="space-y-3">
          {/* Modelos rápidos pré-formatados com 1 clique */}
          <div>
            <div className="mb-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
              ⚡ Modelos rápidos (toque para inserir)
            </div>
            <div className="flex flex-wrap gap-1.5">
              {templates.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => applyTemplate(tpl.text)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/[0.06] px-2.5 py-1 text-xs font-semibold text-primary transition hover:border-primary hover:bg-primary/15 cursor-pointer"
                >
                  <span>{tpl.icon}</span>
                  <span>{tpl.label}</span>
                </button>
              ))}
            </div>
          </div>

          <ReuiTextarea
            value={newNote}
            onChange={(e) => setNewNote(e.target.value)}
            rows={3}
            placeholder="Conduta, observação clínica, sinais vitais, retorno solicitado…"
          />
        </FramePanel>

        <FrameFooter className="flex items-center justify-between gap-2">
          <div>
            {newNote.trim() && (
              <button
                type="button"
                onClick={() => setNewNote('')}
                className="rounded-full px-3 py-1 text-xs font-bold text-muted-foreground transition hover:bg-muted hover:text-foreground cursor-pointer"
              >
                Limpar texto
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onAdd}
            disabled={!newNote.trim()}
            className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-xs font-extrabold text-primary-foreground shadow-sm transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
          >
            <AddRoundedIcon sx={{ fontSize: 16 }} />
            Adicionar anotação
          </button>
        </FrameFooter>
      </Frame>

      {/* CO-PILOTO DA CONSULTA — SOAP / plano / PES. Rascunho SEMPRE editável; nada vai ao paciente. */}
      <Frame>
        <FrameHeader className="flex flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <IconTile tone="primary" size="sm">
              <AutoAwesomeRoundedIcon sx={{ fontSize: 18 }} />
            </IconTile>
            <div className="min-w-0">
              <FrameTitle>Co-piloto da consulta</FrameTitle>
              <FrameDescription>
                Rascunho SOAP, plano de acompanhamento e resumo com CID-10 — você revisa, edita e decide
              </FrameDescription>
            </div>
          </div>
          {planLabel && (
            <ReuiBadge variant={plan?.isPremium ? 'primary-light' : 'outline'} size="xs">
              {planLabel}
            </ReuiBadge>
          )}
        </FrameHeader>

        <FramePanel className="space-y-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {COPILOT_ACTIONS.map((a) => (
              <button
                key={a.kind}
                type="button"
                onClick={() => void generate(a.kind)}
                disabled={busyKind !== null || !patientId}
                aria-label={a.label}
                className={copilotBtn}
              >
                {busyKind === a.kind ? <CircularProgress size={16} color="inherit" /> : a.icon}
                <span>{busyKind === a.kind ? 'Gerando…' : a.label}</span>
              </button>
            ))}
          </div>
          <div className="text-xs leading-relaxed text-muted-foreground">
            O SOAP e o plano usam IA sobre os dados compartilhados do paciente (contam na cota do plano; ilimitados no Pro).
            O PES é determinístico. Os três são rascunhos: a avaliação e a conduta são suas.
          </div>

          {error && (
            <Alert variant="destructive">
              <ErrorOutlineRoundedIcon className="size-4" />
              <AlertTitle className="line-clamp-none">Não foi possível gerar</AlertTitle>
              <AlertDescription>
                <p>{error}</p>
              </AlertDescription>
            </Alert>
          )}

          {draft && (
            <div className="space-y-2.5 rounded-xl border border-border bg-card p-3" role="group" aria-label={KIND_LABEL[draft.kind]}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold text-foreground">
                  {KIND_LABEL[draft.kind]}
                  {draft.modelUsed && <span className="ml-1.5 text-xs font-normal text-muted-foreground">· {draft.modelUsed}</span>}
                </div>
                <ReuiBadge variant={draft.kind === 'pes' ? 'outline' : 'warning-light'} size="xs">
                  {KIND_NOTE[draft.kind]}
                </ReuiBadge>
              </div>

              {draft.kind !== 'pes' && (
                <Alert variant="warning">
                  <InfoOutlinedIcon className="size-4" />
                  <AlertTitle className="line-clamp-none">Rascunho de IA — revise e edite antes de usar</AlertTitle>
                  <AlertDescription>
                    <p>{AI_DRAFT_NOTICE}</p>
                  </AlertDescription>
                </Alert>
              )}

              {draft.cached && draft.kind !== 'pes' && (
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-solid border-border bg-muted/40 px-3 py-1.5">
                  <p className="m-0 min-w-0 flex-1 text-xs text-muted-foreground">
                    Rascunho salvo{draft.generatedAt ? ` em ${new Date(draft.generatedAt).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' })}` : ''}: não há exame novo desde então, então a IA não foi chamada de novo (não contou na cota).
                  </p>
                  <button type="button" disabled={busyKind !== null} onClick={() => void generate(draft.kind, true)} className="min-h-11 cursor-pointer rounded-lg border-0 bg-transparent px-1 text-xs font-bold text-primary font-[inherit] hover:underline disabled:opacity-50">
                    {busyKind === draft.kind ? 'Gerando…' : 'Gerar de novo'}
                  </button>
                </div>
              )}

              {editingDraft ? (
                <ReuiTextarea
                  value={draft.text}
                  onChange={(e) => setDraft((d) => (d ? { ...d, text: e.target.value } : d))}
                  rows={12}
                  aria-label={`Texto editável: ${KIND_LABEL[draft.kind]}`}
                  className="min-h-64 text-[0.85rem] leading-relaxed"
                />
              ) : (
                <div className="rounded-xl border border-solid border-border bg-card p-3.5">
                  <ClinicalMarkdown text={draft.text} />
                </div>
              )}
              {draft.kind !== 'pes' && (
                <button type="button" onClick={() => setEditingDraft((v) => !v)} className={`${draftBtn} border border-solid border-border bg-background text-foreground hover:bg-muted`}>
                  {editingDraft ? 'Ver formatado' : 'Editar texto'}
                </button>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => void copyDraft()} className={`${draftBtn} bg-primary text-primary-foreground shadow-sm hover:opacity-95`}>
                  {copied === 'ok' ? <CheckRoundedIcon sx={{ fontSize: 16 }} /> : <ContentCopyRoundedIcon sx={{ fontSize: 16 }} />}
                  {copied === 'ok' ? 'Copiado' : 'Copiar'}
                </button>
                <button type="button" onClick={saveDraft} disabled={!draft.text.trim()} className={`${draftBtn} border border-border bg-background text-foreground hover:bg-muted`}>
                  <SaveAsOutlinedIcon sx={{ fontSize: 16 }} />
                  Salvar na anotação
                </button>
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  className="rounded-full px-3 py-2 text-xs font-bold text-muted-foreground transition hover:bg-muted hover:text-foreground cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5"><DeleteOutlineOutlinedIcon sx={{ fontSize: 16 }} />Descartar</span>
                </button>
                {copied === 'fail' && <span className="text-xs text-muted-foreground">Não deu para copiar — selecione o texto e copie à mão.</span>}
              </div>
            </div>
          )}
        </FramePanel>
      </Frame>

      {/* Linha do Tempo Clínica (ReUI Timeline c-timeline-4) */}
      {notes.length === 0 ? (
        <Frame>
          <FramePanel className="p-6">
            <ReuiEmpty className="border-0 p-4 md:p-6">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <NoteAltOutlinedIcon sx={{ fontSize: 22 }} />
                </EmptyMedia>
                <EmptyTitle>Nenhuma evolução registrada</EmptyTitle>
                <EmptyDescription>
                  Use o campo acima ou os modelos rápidos para registrar a primeira evolução clínica deste paciente.
                </EmptyDescription>
              </EmptyHeader>
            </ReuiEmpty>
          </FramePanel>
        </Frame>
      ) : (
        <Frame>
          <FrameHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <FrameTitle>Linha do tempo de evoluções</FrameTitle>
              <FrameDescription>
                Histórico cronológico de atendimentos e condutas registradas
              </FrameDescription>
            </div>
            <ReuiBadge variant="outline" size="xs">
              {notes.length} {notes.length === 1 ? 'registro' : 'registros'}
            </ReuiBadge>
          </FrameHeader>

          <FramePanel>
            <Timeline defaultValue={notes.length}>
              {notes.map((n, idx) => {
                const step = idx + 1;
                const formattedDate = new Date(n.createdAt).toLocaleString(
                  'pt-BR',
                  {
                    day: '2-digit',
                    month: '2-digit',
                    year: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  }
                );

                return (
                  <TimelineItem key={n.id} step={step}>
                    <TimelineSeparator />
                    <TimelineIndicator className="bg-primary/15 text-primary border-primary/40">
                      <CheckRoundedIcon sx={{ fontSize: 12 }} />
                    </TimelineIndicator>

                    <TimelineHeader className="flex items-center justify-between gap-2">
                      <div>
                        <TimelineDate className="mb-0 tabular-nums">
                          {formattedDate}
                        </TimelineDate>
                        <TimelineTitle>Evolução clínica #{notes.length - idx}</TimelineTitle>
                      </div>
                      {editingId !== n.id && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label="Editar anotação"
                            onClick={() => {
                              setEditingId(n.id);
                              setEditText(n.content);
                            }}
                            className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground cursor-pointer"
                          >
                            <EditOutlinedIcon sx={{ fontSize: 16 }} />
                          </button>
                          <button
                            type="button"
                            aria-label="Excluir anotação"
                            onClick={() => onDelete(n.id)}
                            className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive cursor-pointer"
                          >
                            <DeleteOutlinedIcon sx={{ fontSize: 16 }} />
                          </button>
                        </div>
                      )}
                    </TimelineHeader>

                    <TimelineContent className="mt-2">
                      {editingId === n.id ? (
                        <div className="space-y-2.5 rounded-xl border border-primary/30 bg-muted/20 p-3">
                          <ReuiTextarea
                            value={editText}
                            onChange={(e) => setEditText(e.target.value)}
                            rows={3}
                            autoFocus
                          />
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={!editText.trim()}
                              onClick={() => {
                                onSave(n.id, editText.trim());
                                setEditingId(null);
                              }}
                              className="inline-flex items-center gap-1 rounded-full bg-primary px-3.5 py-1 text-xs font-extrabold text-primary-foreground shadow-sm transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
                            >
                              Salvar alterações
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="rounded-full px-3 py-1 text-xs font-bold text-muted-foreground transition hover:bg-muted hover:text-foreground cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      ) : (
                        looksLikeMarkdown(String(n.content ?? '')) ? (
                          <div className="rounded-xl border border-border bg-card p-3.5">
                            <ClinicalMarkdown text={String(n.content)} clamp />
                          </div>
                        ) : (
                          <div className="rounded-xl border border-border bg-muted/25 p-3 text-sm leading-relaxed text-foreground whitespace-pre-wrap">
                            {n.content}
                          </div>
                        )
                      )}
                    </TimelineContent>
                  </TimelineItem>
                );
              })}
            </Timeline>
          </FramePanel>
        </Frame>
      )}
    </div>
  );
};
