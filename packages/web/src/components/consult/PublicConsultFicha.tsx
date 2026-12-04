// FICHA DE CONSULTA PÚBLICA (frente LINK, 03/12/26) — o que o médico vê no navegador do consultório
// pelo link temporário + PIN, sem criar conta. Somente leitura, ReUI, tema claro/escuro.
//
// Reusa as regras PURAS da Ficha do portal (fichaModel.ts): alergia nunca parece "sem alergia",
// agrupamento por eixo clínico, "desatualizado" acima de 90 dias, TFGe com a data da creatinina e o
// "Copiar resumo" pronto para o prontuário. O app educa e organiza: nada de diagnóstico — a avaliação
// é do médico (rodapé fixo).
import { useMemo, useState, type ReactNode } from 'react';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import PictureAsPdfRoundedIcon from '@mui/icons-material/PictureAsPdfRounded';
import MedicationRoundedIcon from '@mui/icons-material/MedicationRounded';
import FormatQuoteRoundedIcon from '@mui/icons-material/FormatQuoteRounded';
import {
  ALLERGY_UNREPORTED, STALE_DAYS, ago, axisOf, bmi as bmiCalc, fmtNum, isStale, niceName, parseAllergy, type AxisKey,
} from '../doctors/ficha/fichaModel';
import { Frame, FrameHeader, FramePanel, FrameTitle, FrameDescription } from '../reui/frame';
import { Badge as ReuiBadge } from '../reui/badge';
import { Alert, AlertTitle, AlertDescription } from '../reui/alert';
import { CONSULT_FOOTER, buildConsultSummary, fmtDate as fmtDay, type ConsultFichaPayload, type ConsultMarker, type ConsultIndex } from '../../utils/consultLink';

export type { ConsultFichaPayload } from '../../utils/consultLink';

/** Botão ≥ 44px (alvo de toque) com a cara do ReUI — sem `size="small"` em nada tocável. */
const btn = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-bold transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50';
const btnPrimary = `${btn} bg-primary text-primary-foreground hover:bg-primary/90`;
const btnGhost = `${btn} border border-border bg-card text-foreground hover:border-primary/40 hover:bg-muted/40`;

const Row = ({ label, value, aside }: { label: ReactNode; value: ReactNode; aside?: ReactNode }) => (
  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2">
    <div className="min-w-0 flex-1 basis-24 text-sm font-semibold text-foreground break-words">{label}</div>
    <div className="min-w-0 text-left text-sm text-foreground tabular-nums sm:text-right">{value}</div>
    {aside && <div className="basis-full text-xs text-muted-foreground">{aside}</div>}
  </div>
);

const Rows = ({ children }: { children: ReactNode }) => (
  <div className="divide-y divide-border/70">{children}</div>
);

const valText = (m: ConsultMarker): string => (m.value != null ? fmtNum(m.value) : (m.valueText ?? '—'));
const refText = (m: ConsultMarker): string => m.refText?.trim() || (m.refLow != null && m.refHigh != null ? `${fmtNum(m.refLow)} – ${fmtNum(m.refHigh)}` : m.refHigh != null ? `< ${fmtNum(m.refHigh)}` : m.refLow != null ? `> ${fmtNum(m.refLow)}` : '—');
const prevText = (m: ConsultMarker): string | null => (m.prev ? (m.prev.value != null ? fmtNum(m.prev.value) : m.prev.valueText) : null);

/** "12/10/2026 · há 2 meses" — todo valor de saúde diz de quando é. */
const dated = (iso: string | null): string => (iso ? `${fmtDay(iso)} · ${ago(iso)}` : 'sem data');

const Section = ({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) => (
  <Frame spacing="sm">
    <FrameHeader className="flex-row flex-wrap items-baseline justify-between gap-2">
      <FrameTitle className="text-base font-bold">{title}</FrameTitle>
      {aside && <FrameDescription className="text-xs">{aside}</FrameDescription>}
    </FrameHeader>
    <FramePanel className="p-0">
      <div className="px-4">{children}</div>
    </FramePanel>
  </Frame>
);

export interface PublicConsultFichaProps {
  payload: ConsultFichaPayload;
  /** Abre o laudo original (PDF) do exame — a página pública monta a URL com o accessToken. */
  onOpenExam: (examId: string, title: string) => void;
  /** Copia o resumo (texto puro) para o prontuário. Devolve true se copiou. */
  onCopySummary: (text: string) => Promise<boolean>;
}

export const PublicConsultFicha = ({ payload, onOpenExam, onCopySummary }: PublicConsultFichaProps) => {
  const [copied, setCopied] = useState<'idle' | 'ok' | 'fail'>('idle');
  const allergy = parseAllergy(payload.allergies);
  const examTitle = useMemo(() => new Map(payload.exams.map((e) => [e.id, e.title])), [payload.exams]);
  const summaryText = useMemo(() => buildConsultSummary(payload), [payload]);
  // Link para a landing de médicos no MESMO host do app (HashRouter): funciona em qualquer base path.
  const doctorsUrl = useMemo(() => (typeof window !== 'undefined' ? `${window.location.href.split('#')[0]}#/para-medicos` : '/#/para-medicos'), []);

  // Fora da faixa por eixo clínico (mesma ordem do AXES do fichaModel; "outros" no fim).
  const byAxis = useMemo(() => {
    const groups = new Map<AxisKey, { label: string; items: ConsultMarker[] }>();
    for (const m of payload.abnormal) {
      const a = axisOf(m.name);
      const g = groups.get(a.key) ?? { label: a.label, items: [] };
      g.items.push(m);
      groups.set(a.key, g);
    }
    return [...groups.entries()].sort(([a], [b]) => (a === 'outros' ? 1 : b === 'outros' ? -1 : 0)).map(([, g]) => g);
  }, [payload.abnormal]);

  const egfr: ConsultIndex | undefined = payload.indices.find((i) => i.key === 'egfr');
  const otherIndices = payload.indices.filter((i) => i.key !== 'egfr');
  const bmi = payload.weight?.bmi ?? (payload.weight?.heightCm ? bmiCalc(payload.weight.kg, payload.weight.heightCm) : null);
  const p = payload.patient;
  const sexLabel = p.sex === 'male' ? 'Masculino' : p.sex === 'female' ? 'Feminino' : null;
  const staleCount = payload.abnormal.filter((m) => isStale(m.at)).length;

  const copy = async () => {
    const ok = await onCopySummary(summaryText);
    setCopied(ok ? 'ok' : 'fail');
    if (ok) setTimeout(() => setCopied('idle'), 2000);
  };

  /** Botão "Laudo" por marcador (≥ 44px); some quando o item não tem exame de origem. */
  const renderExamButton = (m: ConsultMarker) => (m.examId ? (
    <button type="button" onClick={() => onOpenExam(m.examId as string, examTitle.get(m.examId as string) ?? m.name)} className={btnGhost} aria-label={`Abrir laudo de ${niceName(m.name)}`}>
      <PictureAsPdfRoundedIcon sx={{ fontSize: 18 }} />
      Laudo
    </button>
  ) : null);

  return (
    <div className="dx-island space-y-3">
      {/* Aviso de segurança: dado de saúde, não encaminhar */}
      <Alert variant="warning" role="note">
        <WarningAmberRoundedIcon sx={{ fontSize: 18 }} />
        <AlertTitle>Dado de saúde: não encaminhe este link</AlertTitle>
        <AlertDescription>
          <p className="m-0">Esta ficha é somente leitura e expira sozinha. Confira sempre os laudos originais antes de qualquer decisão.</p>
        </AlertDescription>
      </Alert>

      {/* Identificação mínima (primeiro nome, idade, sexo) */}
      <Frame spacing="sm">
        <FramePanel className="p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="m-0 text-xl font-extrabold tracking-tight text-foreground break-words">{p.firstName}</h1>
            {p.age != null && <ReuiBadge variant="outline" size="sm" className="tabular-nums">{p.age} anos</ReuiBadge>}
            {sexLabel && <ReuiBadge variant="outline" size="sm">{sexLabel}</ReuiBadge>}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            Ficha de consulta · somente leitura · organizada em {fmtDay(payload.generatedAt)} às {new Date(payload.generatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
          </div>
          {/* ALERGIA — o dado que muda conduta primeiro; nunca parece "sem alergia".
              Negada pelo paciente ("não tenho", "nenhuma") ≠ não informada: verde discreto (04/12/26). */}
          <div className={`mt-3 rounded-xl border px-3.5 py-3 ${allergy.has ? 'border-destructive/35 bg-destructive/8' : allergy.denied ? 'border-success/35 bg-success/8' : 'border-warning/35 bg-warning/8'}`} role="status">
            <div className="text-[0.6875rem] font-bold uppercase tracking-wider text-muted-foreground">Alergias</div>
            <div className={`mt-0.5 text-base font-bold break-words ${allergy.has ? 'text-destructive-foreground' : allergy.denied ? 'text-success-foreground dark:text-success' : 'text-warning-foreground dark:text-warning'}`}>
              {allergy.has ? allergy.text : allergy.denied ? 'Sem alergias conhecidas' : ALLERGY_UNREPORTED}
            </div>
          </div>
          {payload.conditions.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {payload.conditions.map((c) => (
                <ReuiBadge key={c} variant="primary-light" size="sm" className="h-auto max-w-full whitespace-normal break-words py-1 text-left text-xs">{c}</ReuiBadge>
              ))}
            </div>
          )}
        </FramePanel>
      </Frame>

      {/* Remédios ativos (autorrelatado pelo paciente) */}
      <Section title="Remédios em uso" aside="informado pelo paciente">
        {payload.medications.length === 0 ? (
          <p className="m-0 py-2 text-sm text-muted-foreground">Nenhum remédio ativo registrado pelo paciente.</p>
        ) : (
          <Rows>
            {payload.medications.map((m, i) => (
              <Row
                key={`${m.name}-${i}`}
                label={<span className="inline-flex items-center gap-1.5"><MedicationRoundedIcon sx={{ fontSize: 16, className: 'text-primary' }} />{m.name}</span>}
                value={<span>{[m.dosage, m.frequency].filter(Boolean).join(' · ') || '—'}</span>}
                aside={m.since ? `desde ${fmtDay(m.since)}` : undefined}
              />
            ))}
          </Rows>
        )}
      </Section>

      {/* O que mudou desde o exame anterior */}
      {(payload.changed.worse.length > 0 || payload.changed.better.length > 0) && (
        <Section title="O que mudou" aside="valor anterior → atual">
          <Rows>
            {payload.changed.worse.map((m) => (
              <Row key={`w-${m.nameCanonical}`}
                label={<span className="inline-flex items-center gap-1.5"><span aria-hidden className="inline-block size-2 rounded-full bg-warning" />{niceName(m.name)}</span>}
                value={<span><span className="text-muted-foreground">{prevText(m)}</span> → <b>{valText(m)}</b>{m.unit ? ` ${m.unit}` : ''}</span>}
                aside={dated(m.at)}
              />
            ))}
            {payload.changed.better.map((m) => (
              <Row key={`b-${m.nameCanonical}`}
                label={<span className="inline-flex items-center gap-1.5"><span aria-hidden className="inline-block size-2 rounded-full bg-emerald-500" />{niceName(m.name)}{m.direction === 'normalizou' ? ' · normalizou' : ' · melhorou'}</span>}
                value={<span><span className="text-muted-foreground">{prevText(m)}</span> → <b>{valText(m)}</b>{m.unit ? ` ${m.unit}` : ''}</span>}
                aside={dated(m.at)}
              />
            ))}
          </Rows>
        </Section>
      )}

      {/* Fora da faixa agora, por eixo clínico */}
      {payload.abnormal.length > 0 && (
        <Section title="Fora da faixa" aside={staleCount > 0 ? `${staleCount} desatualizado${staleCount > 1 ? 's' : ''} (> ${STALE_DAYS} dias)` : 'valores do laudo'}>
          <div className="divide-y divide-border/70">
            {byAxis.map((g) => (
              <div key={g.label} className="py-2">
                <div className="text-[0.6875rem] font-bold uppercase tracking-wider text-muted-foreground">{g.label}</div>
                {g.items.map((m) => {
                  const stale = isStale(m.at);
                  return (
                    <div key={m.nameCanonical} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5">
                      <div className="min-w-0 flex-1 basis-40">
                        <div className="text-sm font-semibold text-foreground break-words">{niceName(m.name)}</div>
                        <div className="text-xs text-muted-foreground tabular-nums">
                          faixa {refText(m)}{m.unit ? ` ${m.unit}` : ''}
                          {m.prev && <> · antes {prevText(m)}{m.unit ? ` ${m.unit}` : ''} ({m.prev.at ? fmtDay(m.prev.at) : 's/ data'})</>}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="text-right">
                          <div className={`text-base font-extrabold tabular-nums ${stale ? 'text-muted-foreground' : 'text-foreground'}`}>{valText(m)}{m.unit ? <span className="text-xs font-semibold text-muted-foreground"> {m.unit}</span> : null}</div>
                          <div className="text-[0.6875rem] text-muted-foreground tabular-nums">{dated(m.at)}</div>
                        </div>
                        {stale && <ReuiBadge variant="warning-light" size="xs">desatualizado</ReuiBadge>}
                        {renderExamButton(m)}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </Section>
      )}

      {/* Índices calculados (TFGe primeiro) + pressão domiciliar + peso */}
      {(egfr || otherIndices.length > 0 || payload.bp || payload.weight) && (
        <Section title="Rins, pressão e peso" aside="indicadores educativos — dependem da avaliação clínica">
          <Rows>
            {egfr && (
              <Row
                label="TFGe (CKD-EPI 2021)"
                value={<span><b className={egfr.level === 'bom' ? 'text-foreground' : 'text-warning-foreground'}>{fmtNum(egfr.value)}</b> {egfr.unit}</span>}
                aside={`${egfr.interpretation} · creatinina de ${dated(egfr.at)}`}
              />
            )}
            {otherIndices.map((i) => (
              <Row key={i.key} label={i.name} value={<span><b>{fmtNum(i.value)}</b> {i.unit}</span>} aside={`${i.interpretation}${i.at ? ` · ${dated(i.at)}` : ''}`} />
            ))}
            {payload.bp && (
              <Row
                label="Pressão domiciliar (média)"
                value={<span><b className={payload.bp.above > 0 ? 'text-warning-foreground' : 'text-foreground'}>{payload.bp.systolic}/{payload.bp.diastolic}</b> mmHg</span>}
                aside={`média de ${payload.bp.n} medida${payload.bp.n > 1 ? 's' : ''}${payload.bp.above > 0 ? `, ${payload.bp.above} ≥ 135/85` : ''} · última ${dated(payload.bp.lastAt)}`}
              />
            )}
            {payload.weight && (
              <Row
                label="Peso"
                value={<span><b>{fmtNum(payload.weight.kg)}</b> kg{bmi != null ? <span className="text-muted-foreground"> · IMC {fmtNum(bmi)}</span> : null}</span>}
                aside={`${payload.weight.deltaKg != null ? `${payload.weight.deltaKg > 0 ? '+' : ''}${fmtNum(payload.weight.deltaKg)} kg vs anterior · ` : ''}medido ${dated(payload.weight.at)}`}
              />
            )}
          </Rows>
        </Section>
      )}

      {/* Perguntas que o paciente deixou para o médico (só se ele incluiu) */}
      {payload.questions.length > 0 && (
        <Section title="Perguntas do paciente" aside="escritas pelo paciente">
          <ul className="m-0 list-none p-0">
            {payload.questions.map((q) => (
              <li key={q.id} className="flex items-start gap-2 border-b border-border/70 py-2 last:border-0">
                <FormatQuoteRoundedIcon sx={{ fontSize: 18, className: 'mt-0.5 text-primary' }} />
                <div className="min-w-0">
                  <div className="text-sm text-foreground break-words">{q.text}</div>
                  {q.createdAt ? <div className="text-xs text-muted-foreground">{fmtDay(q.createdAt)}</div> : null}
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* Ação principal: copiar resumo para o prontuário */}
      <div className="sticky bottom-3 z-10 rounded-2xl border border-border bg-card/95 p-2 shadow-lg backdrop-blur">
        <button type="button" onClick={copy} className={`${btnPrimary} w-full`} aria-live="polite">
          {copied === 'ok' ? <CheckRoundedIcon sx={{ fontSize: 18 }} /> : <ContentCopyRoundedIcon sx={{ fontSize: 18 }} />}
          {copied === 'ok' ? 'Resumo copiado' : copied === 'fail' ? 'Não deu para copiar — selecione o texto' : 'Copiar resumo para o prontuário'}
        </button>
        {copied === 'fail' && (
          <textarea readOnly aria-label="Resumo para o prontuário" className="mt-2 min-h-24 w-full rounded-xl border border-border bg-background p-2 text-xs text-foreground" value={summaryText} />
        )}
      </div>

      {/* Rodapé: origem do dado + convite discreto para a conta médica */}
      <footer className="space-y-2 pb-4 text-center text-xs text-muted-foreground">
        <p className="m-0">{CONSULT_FOOTER}.</p>
        <p className="m-0">
          Gostou?{' '}
          <a href={doctorsUrl} className="font-semibold text-primary underline underline-offset-2">
            Crie sua conta médica grátis para acompanhar este paciente
          </a>
          .
        </p>
      </footer>
    </div>
  );
};

export default PublicConsultFicha;
