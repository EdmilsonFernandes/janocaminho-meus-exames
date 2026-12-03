// Preparar consulta (plano de evolução 03/12/26, frente VISIT): a véspera da consulta é o momento
// de maior valor — UMA tela junta o que mudou nos exames, peso/pressão/hábitos do mesmo período,
// remédios e alergias, até 3 perguntas calmas para levar e os exames a coletar. Tudo determinístico
// (sem IA, sem crédito): a lógica e os textos moram em utils/prepareConsult.ts.
//
// Visual: um cartão ReUI (Frame) por seção, no máximo 2 níveis de caixa, seção sem dado não existe,
// todo dado com a data, peso em tom neutro, alergia não informada nunca parece "sem alergia".
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Box, Button, Dialog, DialogContent, DialogTitle, IconButton, TextField, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import { useNavigate } from 'react-router-dom';
import {
  ClipboardList, Copy, FileText, FlaskConical, HeartPulse, Info, MessageCircle, Pill, Plus, QrCode, RefreshCw, Scale, Sparkles, Stethoscope,
  Syringe, TrendingDown, TrendingUp, TriangleAlert, Users, type LucideIcon,
} from 'lucide-react';
import { cn } from 'cn';
import { API_URL, token } from '../config';
import { useSelectedPatient } from '../patient-context';
import { tealText } from '../theme';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { PageSkeleton } from '../components/PageSkeleton';
import { DocPreview } from '../components/DocPreview';
import { snackbar } from '../components/ConfirmDialog';
import { copyText } from '../utils/copyText';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { Frame, FrameHeader, FramePanel } from '@/components/reui/frame';
import { IconTile, type ReuiTone } from '@/components/reui/patterns';
import { Badge } from '@/components/reui/badge';
import { Alert, AlertDescription } from '@/components/reui/alert';
import { CircleCheckboxRow } from '@/components/reui/form-controls';
import { ListEmpty } from '@/components/reui/list-empty';
import {
  ALLERGY_UNREPORTED, COPY_CTA, DOCTOR_PAGE_CTA, EMPTY_BODY, EMPTY_CTA, EMPTY_TITLE, PAGE_TITLE, PREPARE_FOOTER,
  PREPARE_NOTICE, SECTION, SHARE_CTA, TIMEFRAME_LABEL, VISIT_REASONS,
  buildSummaryText, dossierBanner, emptyPrepareData, fmtDay, fmtHours, hasAnyData, hasBodyData, hasExamChanges, headline,
  loadPrepareConsult, pickQuestions, weightPhrase,
  type ActiveMed, type BpSummary, type CollectionItem, type HabitAverage, type MarkerChange, type PrepareData,
  type SuggestedQuestion, type VisitReason, type WeightSummary,
} from '../utils/prepareConsult';

type Tone = ReuiTone;
type FactTone = 'destructive' | 'success' | 'warning';

/** Alvo de toque de todo controle da tela (regra de acabamento: ≥ 44px). */
export const TOUCH_MIN = 44;
/** Quantos marcadores por grupo entram na tela (o resto está em "Ver análise completa"). */
export const MARKERS_SHOWN = 4;

// Classes escritas por extenso: o Tailwind só gera o que aparece literal no código (nunca `text-${tone}`).
const FACT_TONE_CLASS: Record<FactTone, string> = {
  destructive: 'text-destructive', success: 'text-success', warning: 'text-warning',
};

const buttonSx = (extra: object = {}) => ({
  minHeight: TOUCH_MIN, borderRadius: '12px', textTransform: 'none', fontWeight: 800, fontSize: 14.5,
  '&.Mui-disabled': { background: 'none', bgcolor: 'action.disabledBackground', color: 'text.disabled' },
  ...extra,
});

/** Um cartão por seção: título + ícone; o conteúdo é painel (2º nível) ou vai direto no Frame. */
const Section = ({ icon, tone = 'primary', title, aside, children, testId }: {
  icon: ReactNode; tone?: Tone; title: string; aside?: ReactNode; children: ReactNode; testId?: string;
}) => (
  <Frame spacing="sm" data-testid={testId}>
    <FrameHeader className="flex-row flex-wrap items-center justify-between gap-2">
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 40, minWidth: 0 }}>
        <IconTile tone={tone} size="sm">{icon}</IconTile>
        <Typography component="h2" sx={{ fontSize: 14.5, fontWeight: 800, color: 'text.primary', minWidth: 0, overflowWrap: 'anywhere' }}>{title}</Typography>
      </Box>
      {aside}
    </FrameHeader>
    {children}
  </Frame>
);

/** Link de 44px ("Ver análise completa", "Ver todas"). */
const TextAction = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <Button
    variant="text"
    endIcon={<ArrowForwardIcon />}
    onClick={onClick}
    aria-label={label}
    sx={{ p: 0, px: 0.75, minHeight: TOUCH_MIN, flexShrink: 0, textTransform: 'none', fontWeight: 800, fontSize: 13, color: (t) => tealText(t.palette.mode), '&:hover': { bgcolor: 'rgba(32,178,170,.08)' } }}
  >
    {label}
  </Button>
);

/** Lista de fatos separada por divisória (sem borda por linha: um nível de caixa a menos). */
const FactList = ({ children, className }: { children: ReactNode; className?: string }) => (
  <ul className={cn('m-0 list-none divide-y divide-border/60 p-0', className)}>{children}</ul>
);

/** Rótulo à esquerda, valor à direita, e a data do dado sempre embaixo. */
const Fact = ({ icon, label, value, sub, tone }: {
  icon?: ReactNode; label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: FactTone;
}) => (
  <li className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2.5">
    {icon && (
      <span aria-hidden="true" className={cn('shrink-0 [&_svg]:size-4', tone ? FACT_TONE_CLASS[tone] : 'text-muted-foreground')}>{icon}</span>
    )}
    <span className="min-w-0 flex-1 basis-24 break-words text-sm text-foreground">{label}</span>
    <span className="min-w-0 break-words text-right text-sm font-bold tabular-nums text-foreground">{value}</span>
    {sub && <span className="w-full break-words text-right text-xs leading-relaxed text-muted-foreground">{sub}</span>}
  </li>
);

const markerFact = (m: MarkerChange, tone: FactTone, Arrow: LucideIcon) => (
  <Fact
    key={m.key}
    icon={<Arrow aria-hidden="true" />}
    tone={tone}
    label={<span className="flex flex-wrap items-center gap-1.5">{m.name}{m.contextBadge ? <Badge variant="warning-light" size="xs">{m.contextBadge}</Badge> : null}</span>}
    value={m.value}
    sub={`em ${fmtDay(m.performedAt) || 'data não informada'}${m.priorValue ? ` · antes ${m.priorValue}${m.priorAt ? ` (${fmtDay(m.priorAt)})` : ''}` : ''}${m.deltaPct != null ? ` · ${m.deltaPct >= 0 ? '+' : ''}${m.deltaPct.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%` : ''}`}
  />
);

const Group = ({ caption, items, tone, Arrow }: { caption: string; items: MarkerChange[]; tone: FactTone; Arrow: LucideIcon }) => (
  items.length > 0 ? (
    <>
      <li className="pt-0 text-xs font-semibold text-muted-foreground">{caption}</li>
      {items.map((m) => markerFact(m, tone, Arrow))}
    </>
  ) : null
);

const kg = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });

/** Ícone de cada motivo de consulta (cards visuais com foco clínico). */
const REASON_ICON: Record<VisitReason, LucideIcon> = {
  checkup: Stethoscope,
  alterado: TriangleAlert,
  emagrecimento: Syringe,
  retorno: RefreshCw,
  outro: ClipboardList,
};

/** Abas de "O que mudou nos exames" (Todos por padrão + filtro rápido por grupo). */
type ExamTab = 'all' | 'worse' | 'better' | 'attention';
const EXAM_TABS: Array<{ key: ExamTab; label: string }> = [
  { key: 'all', label: 'Todos' },
  { key: 'worse', label: 'Pioraram' },
  { key: 'better', label: 'Melhoraram' },
  { key: 'attention', label: 'Atenção' },
];

/** Peso em tom neutro: "subiu/caiu X kg" — sem seta colorida, sem emoji (subir não é alerta, cair não é sucesso). */
const WeightFact = ({ w }: { w: WeightSummary }) => (
  <Fact
    icon={<Scale aria-hidden="true" />}
    label="Peso"
    value={w.change ? weightPhrase(w.change) : `${kg(w.latestKg)} kg`}
    sub={w.change
      ? `${kg(w.change.fromKg)} kg em ${fmtDay(w.change.fromAt)} → ${kg(w.change.toKg)} kg em ${fmtDay(w.change.toAt)}`
      : `medido em ${fmtDay(w.latestAt)}`}
  />
);

const BpFact = ({ bp }: { bp: BpSummary }) => (
  <Fact
    icon={<HeartPulse aria-hidden="true" />}
    label="Pressão"
    value={`${bp.systolic}/${bp.diastolic} mmHg`}
    sub={`média das últimas ${bp.count} medidas · última em ${fmtDay(bp.lastAt)}`}
  />
);

const HabitFact = ({ h }: { h: HabitAverage }) => (
  <Fact
    label={h.kind === 'steps' ? 'Passos' : 'Sono'}
    value={h.kind === 'steps' ? `${Math.round(h.avg).toLocaleString('pt-BR')}/dia` : `${fmtHours(h.avg)}/noite`}
    sub={h.kind === 'steps'
      ? `média de ${h.days} dias registrados · até ${fmtDay(h.lastAt)}`
      : `média de ${h.days} noites registradas · até ${fmtDay(h.lastAt)}`}
  />
);

const MedFact = ({ m }: { m: ActiveMed }) => (
  <Fact
    label={m.name}
    value={[m.dosage, m.frequency].filter(Boolean).join(' · ') || '—'}
    sub={m.startedAt ? `desde ${fmtDay(m.startedAt)}` : 'data de início não informada'}
  />
);

const endOfDay = (iso: string): number => {
  const d = new Date(iso);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
};

const CollectionFact = ({ c, now = Date.now() }: { c: CollectionItem; now?: number }) => {
  const left = Math.ceil((endOfDay(c.dueAt) - now) / 86_400_000);
  const overdue = left < 0;
  return (
    <Fact
      icon={<FlaskConical aria-hidden="true" />}
      tone={overdue ? 'warning' : undefined}
      label={c.analyteName}
      value={overdue ? 'prazo vencido' : left === 0 ? 'coletar hoje' : `até ${fmtDay(c.dueAt)}`}
      sub={overdue ? `vencido há ${-left} ${left === -1 ? 'dia' : 'dias'} (${fmtDay(c.dueAt)})` : c.instruction ?? undefined}
    />
  );
};

const TimeframeBadge = ({ q }: { q: SuggestedQuestion }) => (
  <Badge variant={q.timeframe === 'agora' ? 'warning-light' : q.timeframe === 'semanas' ? 'info-light' : 'outline'} size="sm">
    {TIMEFRAME_LABEL[q.timeframe]}
  </Badge>
);

export interface PrepareConsultViewProps {
  data: PrepareData;
  reason: VisitReason | null;
  onReason: (r: VisitReason | null) => void;
  /** Perguntas que a pessoa já fez na consulta (marcadas com o checkbox circular). */
  asked: Readonly<Record<string, boolean>>;
  onToggleAsked: (key: string) => void;
  /** Dúvidas que a própria pessoa digitou (entram no resumo copiado). */
  customQuestions?: string[];
  onAddQuestion?: (text: string) => void;
  onCopy: () => void;
  onOpenDoctorPage: () => void;
  docBusy?: boolean;
  onShare: () => void;
  onNavigate: (to: string) => void;
}

/**
 * A tela em si, pura: recebe o resumo montado e os callbacks. Sem dado → estado vazio honesto com a
 * ação que resolve. Com dado → só as seções que têm conteúdo, na ordem da consulta, e UMA ação primária
 * ("Copiar resumo") no final, ladeada pelas duas secundárias.
 */
export function PrepareConsultView(props: PrepareConsultViewProps) {
  const { data, reason, onReason, asked, onToggleAsked, customQuestions = [], onAddQuestion, onCopy, onOpenDoctorPage, docBusy = false, onShare, onNavigate } = props;
  const questions = useMemo(() => pickQuestions(data.questions, reason), [data.questions, reason]);
  const [examTab, setExamTab] = useState<ExamTab>('all');
  const [draft, setDraft] = useState('');
  const dossier = useMemo(() => dossierBanner(data, reason), [data, reason]);
  const examTabCount: Record<ExamTab, number> = {
    all: data.worsened.length + data.improved.length + data.attention.length,
    worse: data.worsened.length,
    better: data.improved.length,
    attention: data.attention.length,
  };

  if (!hasAnyData(data)) {
    return (
      <div data-testid="prepare-empty" className="flex flex-col gap-4">
        <ListEmpty
          icon={<ClipboardList aria-hidden="true" />}
          title={EMPTY_TITLE}
          description={EMPTY_BODY}
          action={(
            <Button variant="contained" startIcon={<FileText />} onClick={() => onNavigate('/exams/create')} sx={buttonSx({ px: 3 })}>
              {EMPTY_CTA}
            </Button>
          )}
        />
        <Typography component="p" sx={{ m: 0, textAlign: 'center', fontSize: 12, color: 'text.secondary' }}>{PREPARE_FOOTER}</Typography>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4" data-testid="prepare-view">
      {/* POR QUE VOCÊ VAI? — opcional; cards visuais com ícone e foco clínico. Só reordena perguntas (não é diagnóstico nem vai para o servidor) */}
      <Section icon={<Stethoscope />} title={SECTION.reason} testId="prepare-reason">
        <FramePanel>
          <div role="radiogroup" aria-label={SECTION.reason} className="grid grid-cols-2 gap-2.5">
            {VISIT_REASONS.map((r) => {
              const on = reason === r.key;
              const Icon = REASON_ICON[r.key];
              return (
                <button
                  key={r.key}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  data-reason={r.key}
                  onClick={() => onReason(on ? null : r.key)}
                  className={cn(
                    'flex min-h-11 cursor-pointer touch-manipulation items-start gap-2.5 rounded-2xl border border-solid bg-card p-3 text-left font-[inherit] transition-[border-color,background-color,box-shadow,transform] duration-150 select-none active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                    on ? 'border-primary bg-primary/6 shadow-[0_0_0_1px_var(--primary)]' : 'border-border hover:border-primary/50 hover:bg-muted/40',
                  )}
                >
                  <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-xl', on ? 'bg-primary text-primary-foreground' : 'bg-primary/12 text-primary')}>
                    <Icon className="size-4.5" aria-hidden="true" />
                  </span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm leading-tight font-semibold text-foreground">{r.label}</span>
                    <span className="text-xs leading-snug text-muted-foreground">{r.subtitle}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <Typography component="p" sx={{ m: 0, mt: 1.5, fontSize: 12, color: 'text.secondary' }}>
            Opcional. A escolha muda o foco do resumo e a ordem das perguntas — não é diagnóstico e não fica salva.
          </Typography>
        </FramePanel>
      </Section>

      {/* DOSSIÊ DINÂMICO — reage na hora ao motivo escolhido (título + pílulas com os dados reais) */}
      {dossier && (
        <div className="rounded-2xl border border-primary/25 bg-card p-3.5" data-testid="prepare-dossier">
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" aria-hidden="true" />
            <Typography component="p" sx={{ m: 0, fontSize: 14.5, fontWeight: 800, color: 'text.primary' }}>{dossier.title}</Typography>
          </div>
          <Typography component="p" sx={{ m: 0, mt: 0.5, fontSize: 12.5, color: 'text.secondary' }}>{dossier.subtitle}</Typography>
          {dossier.pills.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {dossier.pills.map((p) => <Badge key={p} variant="primary-light" size="sm">{p}</Badge>)}
            </div>
          )}
        </div>
      )}

      {/* O QUE MUDOU NOS EXAMES — abas Pioraram | Melhoraram | Atenção; o mesmo resumo de saúde que a Home usa */}
      {hasExamChanges(data) && (
        <Section
          icon={<TrendingUp />}
          title={SECTION.exams}
          testId="prepare-exams"
          aside={<TextAction label="Ver análise completa" onClick={() => onNavigate('/relatorio')} />}
        >
          <FramePanel>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {data.worsened.length > 0 && <Badge variant="destructive-light" size="sm">{data.worsened.length} {data.worsened.length === 1 ? 'piorou' : 'pioraram'}</Badge>}
              {data.improved.length > 0 && <Badge variant="success-light" size="sm">{data.improved.length} {data.improved.length === 1 ? 'melhorou' : 'melhoraram'}</Badge>}
              {data.attention.length > 0 && <Badge variant="warning-light" size="sm">{data.attention.length} {data.attention.length === 1 ? 'pede atenção' : 'pedem atenção'}</Badge>}
            </div>
            <div role="tablist" aria-label="Grupo de marcadores" className="mb-1 flex gap-1 overflow-x-auto rounded-xl bg-muted p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {EXAM_TABS.filter((t) => t.key === 'all' || examTabCount[t.key] > 0).map((t) => {
                const n = examTabCount[t.key];
                const on = examTab === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    onClick={() => setExamTab(t.key)}
                    className={cn(
                      'flex min-h-10 shrink-0 cursor-pointer touch-manipulation items-center gap-1 rounded-lg border-0 px-2.5 font-[inherit] text-xs font-bold whitespace-nowrap transition-[background-color,color,box-shadow] duration-150 select-none',
                      on ? 'bg-card text-foreground shadow-sm' : 'bg-transparent text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {t.label}
                    <span className={cn('rounded-full px-1.5 text-[11px] tabular-nums', on ? 'bg-primary/15 text-primary' : 'bg-muted-foreground/10')}>{n}</span>
                  </button>
                );
              })}
            </div>
            <FactList>
              {(examTab === 'all' || examTab === 'worse') && (
                <Group caption="Pioraram" items={data.worsened.slice(0, examTab === 'worse' ? 8 : MARKERS_SHOWN)} tone="destructive" Arrow={TrendingUp} />
              )}
              {(examTab === 'all' || examTab === 'better') && (
                <Group caption="Melhoraram" items={data.improved.slice(0, examTab === 'better' ? 8 : MARKERS_SHOWN)} tone="success" Arrow={TrendingDown} />
              )}
              {(examTab === 'all' || examTab === 'attention') && (
                <Group caption="Pedem atenção no último exame" items={data.attention.slice(0, examTab === 'attention' ? 8 : 3)} tone="warning" Arrow={TriangleAlert} />
              )}
            </FactList>
            {data.lastExamAt && (
              <Typography component="p" sx={{ m: 0, mt: 1, fontSize: 12, color: 'text.secondary' }}>Último exame lido: {fmtDay(data.lastExamAt)}.</Typography>
            )}
          </FramePanel>
        </Section>
      )}

      {/* PESO, PRESSÃO E HÁBITOS NO MESMO PERÍODO — tom neutro + aviso fixo de coexistência temporal */}
      {hasBodyData(data) && (
        <Section icon={<Scale />} title={SECTION.body} testId="prepare-body">
          <FramePanel>
            <FactList>
              {data.weight && <WeightFact w={data.weight} />}
              {data.bp && <BpFact bp={data.bp} />}
              {data.steps && <HabitFact h={data.steps} />}
              {data.sleep && <HabitFact h={data.sleep} />}
            </FactList>
            <Alert variant="default" role="note" data-testid="prepare-notice">
              <Info aria-hidden="true" />
              <AlertDescription>{PREPARE_NOTICE}</AlertDescription>
            </Alert>
          </FramePanel>
        </Section>
      )}

      {/* REMÉDIOS E ALERGIAS — a linha de alergia nunca falta; não informada nunca parece "sem alergia" */}
      <Section icon={<Pill />} title={SECTION.meds} testId="prepare-meds">
        <FramePanel>
          {data.meds.length > 0 && (
            <FactList className="mb-1">
              {data.meds.map((m) => <MedFact key={m.id} m={m} />)}
            </FactList>
          )}
          {data.allergies.has ? (
            <Alert variant="destructive" role="note" data-testid="prepare-allergy">
              <TriangleAlert aria-hidden="true" />
              <AlertDescription><strong className="font-semibold">Alergias:</strong> {data.allergies.text}</AlertDescription>
            </Alert>
          ) : (
            <Alert variant="warning" role="note" data-testid="prepare-allergy">
              <TriangleAlert aria-hidden="true" />
              <AlertDescription>
                {ALLERGY_UNREPORTED}. <TextAction label="Informar no perfil" onClick={() => onNavigate('/perfil')} />
              </AlertDescription>
            </Alert>
          )}
        </FramePanel>
      </Section>

      {/* PERGUNTAS PARA LEVAR — até 3, do motor determinístico do app; checkbox circular = "já perguntei" */}
      {questions.length > 0 && (
        <Section
          icon={<MessageCircle />}
          title={SECTION.questions}
          testId="prepare-questions"
          aside={<TextAction label="Ver todas" onClick={() => onNavigate('/perguntas')} />}
        >
          <div className="flex flex-col gap-2">
            {questions.map((q, i) => (
              <div
                key={q.key}
                data-question-key={q.key}
                className="cursor-pointer"
                onClick={(e) => { if (!(e.target as HTMLElement).closest('[data-slot="checkbox"]')) onToggleAsked(q.key); }}
              >
                <CircleCheckboxRow
                  checked={!!asked[q.key]}
                  onCheckedChange={() => onToggleAsked(q.key)}
                  title={`${i + 1}. ${q.question}`}
                  subtitle={[q.title, q.source].filter(Boolean).join(' · ')}
                  badge={<TimeframeBadge q={q} />}
                />
              </div>
            ))}
            {customQuestions.map((q, i) => (
              <div
                key={`custom-${i}-${q}`}
                data-question-key={`custom|${q}`}
                className="cursor-pointer"
                onClick={(e) => { if (!(e.target as HTMLElement).closest('[data-slot="checkbox"]')) onToggleAsked(`custom|${q}`); }}
              >
                <CircleCheckboxRow
                  checked={!!asked[`custom|${q}`]}
                  onCheckedChange={() => onToggleAsked(`custom|${q}`)}
                  title={`${questions.length + i + 1}. ${q}`}
                  subtitle="Sua dúvida"
                />
              </div>
            ))}
          </div>
          {/* + Adicionar minha dúvida — a pergunta que só quem está na consulta sabe fazer */}
          {onAddQuestion && (
            <form
              className="mt-1 flex items-center gap-2"
              data-testid="prepare-add-question"
              onSubmit={(e) => { e.preventDefault(); const v = draft.trim(); if (!v) return; onAddQuestion(v); setDraft(''); }}
            >
              <TextField
                size="small"
                fullWidth
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="+ Adicionar minha dúvida"
                aria-label="Adicionar minha dúvida"
                slotProps={{ htmlInput: { maxLength: 240 }, input: { sx: { fontSize: 14 } } }}
                sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px', minHeight: 44, bgcolor: 'background.paper' } }}
              />
              <IconButton type="submit" aria-label="Adicionar dúvida" disabled={!draft.trim()} sx={{ width: 44, height: 44, borderRadius: '12px', bgcolor: 'primary.main', color: 'primary.contrastText', '&:hover': { bgcolor: 'primary.dark' }, '&.Mui-disabled': { bgcolor: 'action.disabledBackground', color: 'text.disabled' } }}>
                <Plus />
              </IconButton>
            </form>
          )}
        </Section>
      )}

      {onAddQuestion && questions.length === 0 && customQuestions.length === 0 && (
        <Section icon={<MessageCircle />} title={SECTION.questions} testId="prepare-questions">
          <form
            className="flex items-center gap-2"
            data-testid="prepare-add-question"
            onSubmit={(e) => { e.preventDefault(); const v = draft.trim(); if (!v) return; onAddQuestion(v); setDraft(''); }}
          >
            <TextField
              size="small"
              fullWidth
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="+ Adicionar minha dúvida"
              aria-label="Adicionar minha dúvida"
              slotProps={{ htmlInput: { maxLength: 240 }, input: { sx: { fontSize: 14 } } }}
              sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px', minHeight: 44, bgcolor: 'background.paper' } }}
            />
            <IconButton type="submit" aria-label="Adicionar dúvida" disabled={!draft.trim()} sx={{ width: 44, height: 44, borderRadius: '12px', bgcolor: 'primary.main', color: 'primary.contrastText', '&:hover': { bgcolor: 'primary.dark' }, '&.Mui-disabled': { bgcolor: 'action.disabledBackground', color: 'text.disabled' } }}>
              <Plus />
            </IconButton>
          </form>
        </Section>
      )}

      {/* EXAMES PARA COLETAR — plano de coleta do médico, só o que está pendente */}
      {data.collections.length > 0 && (
        <Section icon={<FlaskConical />} title={SECTION.collections} testId="prepare-collections">
          <FramePanel>
            <FactList>
              {data.collections.map((c) => <CollectionFact key={c.id} c={c} />)}
            </FactList>
          </FramePanel>
        </Section>
      )}

      {/* AÇÕES — ≥ 44px; UMA ação primária (Copiar resumo) + secundárias (Página do médico, QR + PIN, Compartilhar) */}
      <div className="sticky bottom-[calc(var(--me-bottom-nav-h,76px)+10px)] z-20 -mx-1 rounded-2xl border border-border/70 bg-card/95 p-1.5 shadow-[0_8px_30px_rgba(15,23,42,0.14)] backdrop-blur-md sm:static sm:mx-0 sm:flex sm:flex-wrap sm:justify-end sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none sm:backdrop-blur-none" data-testid="prepare-actions">
        <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:justify-end">
          <Button variant="contained" startIcon={<Copy />} onClick={onCopy} sx={buttonSx({ fontSize: 15 })}>
            {COPY_CTA}
          </Button>
          <Button variant="outlined" startIcon={<FileText />} onClick={onOpenDoctorPage} disabled={!data.lastExam || docBusy} sx={buttonSx()}>
            {docBusy ? 'Gerando página…' : DOCTOR_PAGE_CTA}
          </Button>
          <Button variant="outlined" startIcon={<QrCode />} onClick={() => onNavigate('/mostrar-na-consulta')} sx={buttonSx()}>
            Mostrar na consulta
          </Button>
          <Button variant="outlined" startIcon={<Users />} onClick={onShare} sx={buttonSx()}>
            {SHARE_CTA}
          </Button>
        </div>
      </div>

      <Typography component="p" sx={{ m: 0, textAlign: 'center', fontSize: 12, lineHeight: 1.5, color: 'text.secondary' }}>
        {PREPARE_FOOTER}
      </Typography>
    </div>
  );
}

/** Quando a área de transferência não deixa copiar (WebView sem permissão): o texto selecionado, para toque-e-segure. */
const CopyFallbackDialog = ({ text, onClose }: { text: string | null; onClose: () => void }) => (
  <Dialog open={!!text} onClose={onClose} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: '20px' } }}>
    <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontWeight: 800, fontSize: 17, pr: 1 }}>
      {COPY_CTA}
      <IconButton onClick={onClose} aria-label="Fechar" size="small" sx={{ width: 40, height: 40 }}><CloseIcon /></IconButton>
    </DialogTitle>
    <DialogContent sx={{ px: 2.5, pb: 3 }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Não foi possível copiar sozinho. Toque e segure no texto abaixo para copiar.
      </Typography>
      <TextField
        fullWidth
        multiline
        defaultValue={text ?? ''}
        maxRows={14}
        onFocus={(e) => e.currentTarget.select?.()}
        slotProps={{ htmlInput: { readOnly: true, 'aria-label': 'Resumo para copiar' } }}
        sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' }, '& textarea': { fontSize: 13 } }}
      />
    </DialogContent>
  </Dialog>
);

/**
 * Página /preparar-consulta. Busca o resumo do paciente selecionado (reage à troca pelo avatar do
 * topo) e entrega para PrepareConsultView. Copiar = texto pronto p/ WhatsApp; "Abrir página para o
 * médico" reaproveita o POST /api/consulta/exams/:id (a mesma página HTML da tela do exame).
 */
export const PrepareConsultPage = () => {
  useReuiThemeSync();
  const navigate = useNavigate();
  const [pid] = useSelectedPatient();
  const [data, setData] = useState<PrepareData | null>(null);
  const [reason, setReason] = useState<VisitReason | null>(null);
  const [asked, setAsked] = useState<Record<string, boolean>>({});
  const [customQuestions, setCustomQuestions] = useState<string[]>([]);
  const [docHtml, setDocHtml] = useState('');
  const [docOpen, setDocOpen] = useState(false);
  const [docBusy, setDocBusy] = useState(false);
  const [manualText, setManualText] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null); // paciente trocou: não mostra o resumo de outra pessoa enquanto carrega
    setAsked({});
    setCustomQuestions([]);
    loadPrepareConsult({ patientId: pid })
      .then((d) => { if (alive) setData(d); })
      .catch(() => { if (alive) setData(emptyPrepareData()); });
    return () => { alive = false; };
  }, [pid]);

  const toggleAsked = useCallback((key: string) => setAsked((a) => ({ ...a, [key]: !a[key] })), []);
  const addQuestion = useCallback((text: string) => setCustomQuestions((prev) => (prev.includes(text) ? prev : [...prev, text])), []);

  const copy = async () => {
    if (!data) return;
    const text = buildSummaryText(data, { reason, customQuestions });
    if (await copyText(text)) snackbar({ message: 'Resumo copiado — cole no WhatsApp ou imprima.', severity: 'success' });
    else setManualText(text);
  };

  const openDoctorPage = async () => {
    if (!data?.lastExam) return;
    setDocBusy(true);
    try {
      const r = await fetch(`${API_URL}/consulta/exams/${data.lastExam.id}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token()}` },
      });
      const d = await r.json().catch(() => ({}) as { html?: string });
      if (r.ok && typeof d?.html === 'string' && d.html) { setDocHtml(d.html); setDocOpen(true); }
      else snackbar({ message: 'Não foi possível gerar a página. Tente novamente.', severity: 'error' });
    } catch {
      snackbar({ message: 'Sem conexão. Tente novamente quando estiver online.', severity: 'error' });
    } finally { setDocBusy(false); }
  };

  if (!data) return <PageSkeleton />;

  return (
    <PageContainer width="narrow" sx={{ pb: { xs: 10, sm: 5 } }}>
      <PageHeader icon={<ClipboardList className="size-6 text-teal-600 dark:text-teal-400" />} title={PAGE_TITLE} subtitle={headline(data)} />
      <div className="dx-island flex flex-col gap-4 [&_button]:font-[inherit]">
        <PrepareConsultView
          data={data}
          reason={reason}
          onReason={setReason}
          asked={asked}
          onToggleAsked={toggleAsked}
          customQuestions={customQuestions}
          onAddQuestion={addQuestion}
          onCopy={copy}
          onOpenDoctorPage={openDoctorPage}
          docBusy={docBusy}
          onShare={() => navigate('/medicos')}
          onNavigate={navigate}
        />
      </div>
      <DocPreview html={docHtml} open={docOpen} onClose={() => setDocOpen(false)} title="Preparo de consulta" />
      <CopyFallbackDialog text={manualText} onClose={() => setManualText(null)} />
    </PageContainer>
  );
};
