// LAUDO ORIGINAL EM 1 TOQUE (03/12/26 — visão do médico #1): tocar num valor da Ficha da Consulta
// abre este sheet com o valor, a data e "Abrir laudo (PDF)". O médico não precisa mais sair do
// Resumo, achar o exame na aba Exames e clicar em "Abrir laudo" — cada clique extra fazia ele
// pedir o PDF no WhatsApp. Mesma permissão/URL do DoctorExamDetail (…/exams/:id/file?token=);
// ReUI (Sheet do Base UI — desliza pra fechar no celular); "Voltar ao Resumo" fecha.
import { useEffect, useState } from 'react';
import { useMediaQuery, useTheme } from '@mui/material';
import { XIcon, FileTextIcon, ArrowLeftIcon } from 'lucide-react';
import { API_URL } from '../../../config';
import { useReuiThemeSync } from '@/components/reui/useReuiThemeSync';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/reui/badge';
import { fmtDate, fmtNum, ago, isStale } from './fichaModel';

/** O valor que o médico tocou (marcador alterado, mudança desde a última nota ou TFGe) + o exame de onde veio. */
export type ExamSourceInput = {
  name: string;
  valueText?: string | null; valueNumeric?: number | null; unit?: string | null;
  refText?: string | null; refLow?: number | null; refHigh?: number | null;
  flag?: string | null;
  /** Rótulo do selo quando não vem de flag (ex.: "normalizou", "abaixo de 60"). Sem flag nem badge = sem selo. */
  badge?: string | null;
  tone?: 'warn' | 'ok' | 'neutral';
  /** Linha extra sob o valor (ex.: "creatinina 1,05 mg/dL de 12/11/26"). */
  detail?: string | null;
  performedAt?: string | null; examId?: string | null; examTitle?: string | null;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientId: string;
  token: string;
  item: ExamSourceInput | null;
};

/** Abre o PDF do exame — MESMA URL/permissão do DoctorExamDetail (share com scope 'exams' +
 *  examIds). Web = nova aba; no APK = Browser do Capacitor (window.open não abre PDF nativo). */
export const openDoctorExamPdf = async (patientId: string, examId: string, token: string): Promise<void> => {
  const url = `${API_URL}/doctor/patients/${patientId}/exams/${examId}/file?token=${encodeURIComponent(token)}`;
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (Capacitor.isNativePlatform()) {
      const { Browser } = await import('@capacitor/browser');
      await Browser.open({ url });
      return;
    }
  } catch { /* web fallback */ }
  window.open(url, '_blank');
};

const flagLabel = (flag?: string | null) => (flag?.startsWith('H') ? 'acima da referência' : flag?.startsWith('L') ? 'abaixo da referência' : 'fora da referência');

export const ExamSourceSheet = ({ open, onOpenChange, patientId, token, item }: Props) => {
  const themeClass = useReuiThemeSync();
  const mui = useTheme();
  const desktop = useMediaQuery(mui.breakpoints.up('md'));
  const [exam, setExam] = useState<{ filePath: string | null; title: string; sourceLab?: string | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const examId = item?.examId ?? null;

  // Detalhe do exame (filePath p/ saber se há PDF + título/lab). Só com o sheet aberto.
  useEffect(() => {
    setExam(null);
    if (!open || !examId) return;
    let alive = true;
    setLoading(true);
    fetch(`${API_URL}/doctor/patients/${patientId}/exams/${examId}`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: any) => { if (alive) setExam(d?.exam ? { filePath: d.exam.filePath ?? null, title: d.exam.title ?? '', sourceLab: d.exam.sourceLab ?? null } : null); })
      .catch(() => { if (alive) setExam(null); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [open, examId, patientId, token]);

  // Hooks todos acima deste early-return (React #310).
  if (!item) return null;

  const value = item.valueNumeric != null ? fmtNum(item.valueNumeric) : (item.valueText ?? '—');
  const ref = item.refText ? item.refText : item.refLow != null && item.refHigh != null ? `${fmtNum(item.refLow)}–${fmtNum(item.refHigh)}` : null;
  const title = exam?.title || item.examTitle || 'Exame';
  const canOpen = !!exam?.filePath;
  const close = () => onOpenChange(false);
  const side = desktop ? 'right' : 'bottom';
  const badge = item.badge ?? (item.flag ? flagLabel(item.flag) : null);
  const badgeVariant = item.tone === 'ok' ? 'success-light' : item.tone === 'neutral' ? 'outline' : 'warning-light';

  return (
    <Sheet open={open} onOpenChange={onOpenChange} swipeDirection={desktop ? 'right' : 'down'}>
      <SheetContent side={side} showCloseButton={false} className={`reui-scope ${themeClass} gap-0`}>
        <SheetHeader className="relative shrink-0 border-b pr-14">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <SheetTitle className="text-base font-semibold">{item.name}</SheetTitle>
            {badge && <Badge variant={badgeVariant} size="sm">{badge}</Badge>}
            {item.performedAt && isStale(item.performedAt) && <Badge variant="warning-outline" size="sm">desatualizado</Badge>}
          </div>
          <SheetDescription className="text-sm text-muted-foreground">
            {title}
            {item.performedAt ? ` · ${fmtDate(item.performedAt)} (${ago(item.performedAt)})` : ' · data não identificada'}
            {exam?.sourceLab ? ` · ${exam.sourceLab}` : ''}
          </SheetDescription>
          <SheetClose
            render={<Button type="button" variant="ghost" size="icon-lg" className="absolute top-3 right-3 size-11" aria-label="Fechar" />}
          >
            <XIcon className="size-4" />
          </SheetClose>
        </SheetHeader>

        <div className="flex flex-col gap-3 overflow-y-auto px-4 py-4">
          <div className="flex items-baseline gap-2">
            <span className="text-3xl font-bold tabular-nums text-foreground">{value}</span>
            {item.unit && <span className="text-sm font-semibold text-muted-foreground">{item.unit}</span>}
          </div>
          {item.detail && <div className="text-xs text-muted-foreground">{item.detail}</div>}
          {ref && (
            <div className="text-xs text-muted-foreground">Referência do laboratório: <span className="font-semibold text-foreground tabular-nums">{ref}</span></div>
          )}
          <div className="rounded-xl border border-border bg-muted/30 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            Valor extraído do laudo por leitura automática. Antes de mudar conduta, confira o original —
            unidade ou dígito errado de leitura acontece.
          </div>
        </div>

        <SheetFooter className="shrink-0 flex-col gap-2 border-t">
          <Button
            type="button"
            size="lg"
            className="min-h-11 w-full px-4 text-sm"
            disabled={!canOpen}
            onClick={() => { if (examId) void openDoctorExamPdf(patientId, examId, token); }}
          >
            <FileTextIcon data-icon="inline-start" aria-hidden="true" />
            {loading ? 'Localizando laudo…' : canOpen ? 'Abrir laudo (PDF)' : 'Laudo (PDF) indisponível'}
          </Button>
          {!loading && !canOpen && (
            <div className="text-center text-xs text-muted-foreground">
              {exam ? 'Este exame foi cadastrado sem o PDF anexado.' : 'Não foi possível abrir este laudo agora — o compartilhamento pode ter mudado.'}
            </div>
          )}
          <Button type="button" variant="outline" size="lg" className="min-h-11 w-full px-4 text-sm" onClick={close}>
            <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
            Voltar ao Resumo
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
};

export default ExamSourceSheet;
