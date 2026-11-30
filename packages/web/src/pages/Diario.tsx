// Diário de Saúde (estudo Guava 21/11 — gap #1): registro diário de sintomas +
// humor + energia em 15 segundos. UMA entrada por dia (upsert no server).
// Streak alimenta retenção; os dados alimentam as correlações com IA
// (gap #2 — "Por que me sinto assim?").
//
// Visual v2 (30/11/26): UM card por seção (sem caixa dentro de caixa), escalas de toque
// no lugar de estrelas (estrela = nota de app/restaurante, não estado de saúde), sintomas
// como chips leves, CTA largura total no celular, card de IA com progresso da semana e
// histórico escaneável (data · humor · energia · sintomas).
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button, Skeleton, TextField, Typography } from '@mui/material';
import { API_URL, token } from '../config';
import { useSelectedPatient } from '../patient-context';
import { PageContainer } from '../components/layout/PageContainer';
import { PageHeader } from '../components/layout/PageHeader';
import { PulseIcon } from '@/components/reui/icons';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';

interface DailyLogRow {
  id: string;
  date: string;
  symptoms: string[];
  mood: number | null;
  energy: number | null;
  note: string | null;
}

const SYMPTOMS: { key: string; label: string }[] = [
  { key: 'DOR_CABECA', label: 'Dor de cabeça' },
  { key: 'CANSAICO', label: 'Cansaço' },
  { key: 'INSONIA', label: 'Insônia' },
  { key: 'DOR_CORPO', label: 'Dor no corpo' },
  { key: 'NAUSEA', label: 'Náusea' },
  { key: 'TONTURA', label: 'Tontura' },
  { key: 'ANSIEDADE', label: 'Ansiedade' },
  { key: 'FALTA_AR', label: 'Falta de ar' },
  { key: 'DOR_ABDOMINAL', label: 'Dor abdominal' },
  { key: 'FEBRE', label: 'Febre' },
];
const SYMPTOM_LABEL = new Map(SYMPTOMS.map((s) => [s.key, s.label]));

const MOODS = [
  { face: '😫', label: 'Muito mal' },
  { face: '😕', label: 'Mal' },
  { face: '😐', label: 'Mais ou menos' },
  { face: '🙂', label: 'Bem' },
  { face: '😄', label: 'Muito bem' },
];
const ENERGY_LABELS = ['Esgotado', 'Baixa', 'Média', 'Boa', 'Ótima'];
/** Análise de padrões precisa de pelo menos 4 dias (mesma regra do server). */
const INSIGHT_MIN_DAYS = 4;

const tz = 'America/Sao_Paulo';
const isoDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);
const todayBR = () => isoDay(new Date());
const dayLabel = (iso: string) => {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  if (iso.slice(0, 10) === todayBR()) return 'Hoje';
  if (iso.slice(0, 10) === isoDay(new Date(Date.now() - 86400000))) return 'Ontem';
  return d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }).replace('.', '');
};
const todayBadge = () =>
  `Hoje, ${new Date().toLocaleDateString('pt-BR', { timeZone: tz, day: 'numeric', month: 'short' }).replace('.', '').replace(' de ', ' ')}`;

/** Um card por seção: borda sutil = conteúdo (sem sombra, sem caixa interna). */
const Section = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <section className={`rounded-2xl border border-border/70 bg-card p-4 sm:p-5 ${className}`}>{children}</section>
);

const SectionTitle = ({ children, aside }: { children: ReactNode; aside?: ReactNode }) => (
  <div className="mb-3 flex items-center justify-between gap-2">
    <h2 className="m-0 font-heading text-base font-bold leading-tight text-foreground sm:text-[17px]">{children}</h2>
    {aside}
  </div>
);

/** Rótulo de campo + valor escolhido por extenso (o rosto/a barra nunca ficam sozinhos). */
const FieldLabel = ({ label, value }: { label: string; value?: string }) => (
  <div className="mb-2 flex items-baseline justify-between gap-2">
    <span className="text-[13px] font-semibold text-muted-foreground">{label}</span>
    <span className="text-[13px] font-semibold text-teal-700 dark:text-teal-300" aria-live="polite">{value ?? ''}</span>
  </div>
);

const MoodScale = ({ value, onChange }: { value: number; onChange: (v: number) => void }) => (
  <div role="radiogroup" aria-label="Humor geral" className="flex justify-between gap-1">
    {MOODS.map((m, i) => {
      const v = i + 1;
      const on = value === v;
      return (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={on}
          aria-label={`Humor: ${m.label}`}
          onClick={() => onChange(on ? 0 : v)}
          className={`flex size-12 touch-manipulation select-none items-center justify-center rounded-full border-2 text-[26px] leading-none transition-transform duration-150 active:scale-95 ${
            on
              ? 'scale-110 border-teal-600 bg-teal-50 dark:border-teal-400 dark:bg-teal-400/15'
              : `border-transparent ${value ? 'opacity-55 grayscale-[35%]' : ''}`
          }`}
        >
          <span aria-hidden>{m.face}</span>
        </button>
      );
    })}
  </div>
);

/** Energia como nível (barras crescentes tipo bateria) — tocar no 4 acende 1..4. */
const EnergyScale = ({ value, onChange }: { value: number; onChange: (v: number) => void }) => (
  <div role="radiogroup" aria-label="Energia" className="flex justify-between gap-1">
    {ENERGY_LABELS.map((label, i) => {
      const v = i + 1;
      const on = value === v;
      const lit = value >= v;
      return (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={on}
          aria-label={`Energia: ${v} de 5, ${label}`}
          onClick={() => onChange(on ? 0 : v)}
          className={`flex h-12 w-12 touch-manipulation select-none flex-col items-center justify-end gap-1 rounded-xl border-2 pb-1.5 transition-transform duration-150 active:scale-95 ${
            on ? 'border-teal-600 dark:border-teal-400' : 'border-transparent'
          }`}
        >
          <span
            aria-hidden
            className={`w-3.5 rounded-[3px] transition-colors ${lit ? 'bg-teal-600 dark:bg-teal-400' : 'bg-muted-foreground/25'}`}
            style={{ height: 6 + v * 4 }}
          />
          <span className={`text-[11px] font-bold leading-none ${on ? 'text-teal-700 dark:text-teal-300' : 'text-muted-foreground'}`}>{v}</span>
        </button>
      );
    })}
  </div>
);

export const DiarioPage = () => {
  useReuiThemeSync();
  const [pid] = useSelectedPatient();
  const [logs, setLogs] = useState<DailyLogRow[] | null>(null);
  const [streak, setStreak] = useState(0);
  const [mood, setMood] = useState(0);
  const [energy, setEnergy] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  // Gap #2 — "Por que me sinto assim?": estatística do diário × Health Connect + IA
  const [insight, setInsight] = useState<{ ready: boolean; daysLogged: number; insights: { title: string; detail: string; support: number }[]; narration: string | null } | null>(null);
  const [insightBusy, setInsightBusy] = useState(false);

  const askWhy = async () => {
    if (!pid || insightBusy) return;
    setInsightBusy(true);
    setInsight(null);
    try {
      const r = await fetch(`${API_URL}/daily-logs/insights?patientId=${pid}`, {
        headers: { Authorization: `Bearer ${token()}` },
      });
      if (r.ok) setInsight(await r.json());
    } finally { setInsightBusy(false); }
  };

  const load = useCallback(() => {
    if (!pid) return;
    const h = { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' };
    fetch(`${API_URL}/daily-logs?patientId=${pid}&days=30`, { headers: h })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: DailyLogRow[]) => setLogs(Array.isArray(rows) ? rows : []))
      .catch(() => setLogs([]));
    fetch(`${API_URL}/daily-logs/streak?patientId=${pid}`, { headers: h })
      .then((r) => (r.ok ? r.json() : { streak: 0 }))
      .then((j) => setStreak(Number(j.streak) || 0))
      .catch(() => {});
  }, [pid]);

  useEffect(() => { setLogs(null); load(); }, [load]);

  // Pré-carrega o registro de HOJE (se existir) no formulário
  useEffect(() => {
    if (!logs) return;
    const today = todayBR();
    const row = logs.find((l) => l.date.slice(0, 10) === today);
    if (row) {
      setMood(row.mood ?? 0);
      setEnergy(row.energy ?? 0);
      setSelected(row.symptoms ?? []);
      setNote(row.note ?? '');
    }
  }, [logs]);

  // Qualquer mudança depois de salvar volta o botão para "Registrar" (o "✓" não mente).
  const edit = <T,>(set: (v: T) => void) => (v: T) => { setSaved(false); set(v); };
  const toggleSymptom = (key: string) => {
    setSaved(false);
    setSelected((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const canSave = mood > 0 || energy > 0 || selected.length > 0 || note.trim().length > 0;

  const save = async () => {
    if (!pid || !canSave || saving) return;
    setSaving(true);
    setSaved(false);
    try {
      const r = await fetch(`${API_URL}/daily-logs`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patientId: pid,
          symptoms: selected,
          mood: mood || undefined,
          energy: energy || undefined,
          note: note.trim() || undefined,
          replaceSymptoms: true,
        }),
      });
      if (r.ok) { setSaved(true); load(); }
    } finally { setSaving(false); }
  };

  const recent = (logs ?? []).slice(0, 14);
  // Progresso da semana p/ o card de IA (últimos 7 dias, hoje incluso).
  const weekStart = isoDay(new Date(Date.now() - 6 * 86400000));
  const weekDays = new Set((logs ?? []).map((l) => l.date.slice(0, 10)).filter((d) => d >= weekStart)).size;
  const missing = Math.max(0, INSIGHT_MIN_DAYS - weekDays);

  return (
    <PageContainer width="narrow" sx={{ pb: { xs: 10, sm: 5 } }}>
      <PageHeader
        icon={<PulseIcon className="size-6 text-teal-600 dark:text-teal-400" />}
        title="Diário de Saúde"
        subtitle="15 segundos por dia: como você está. Alimenta seus insights de IA e fica pronto para a próxima consulta."
      />

      <div className="dx-island space-y-4">
        {/* REGISTRO DE HOJE */}
        <Section>
          <SectionTitle
            aside={
              <span className="shrink-0 rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800 dark:bg-teal-400/15 dark:text-teal-200">
                {todayBadge()}
              </span>
            }
          >
            Como você está hoje?
          </SectionTitle>

          {/* HUMOR + ENERGIA — sempre empilhados: a página é estreita (PageContainer narrow) também no
              computador; lado a lado, o 5º rosto invadia a escala de energia (visto na web, 30/11/26). */}
          <div className="grid grid-cols-1 gap-4">
            <div>
              <FieldLabel label="Humor geral" value={mood ? MOODS[mood - 1].label : undefined} />
              <MoodScale value={mood} onChange={edit(setMood)} />
            </div>
            <div>
              <FieldLabel label="Energia" value={energy ? ENERGY_LABELS[energy - 1] : undefined} />
              <EnergyScale value={energy} onChange={edit(setEnergy)} />
            </div>
          </div>

          <hr className="my-4 border-0 border-t border-border/60" />

          {/* SINTOMAS — chips leves, não competem com o botão */}
          <div>
            <span className="mb-2 block text-[13px] font-semibold text-muted-foreground">Teve algum destes sintomas? (opcional)</span>
            <div className="flex flex-wrap gap-2">
              {SYMPTOMS.map((s) => {
                const on = selected.includes(s.key);
                return (
                  <button
                    key={s.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleSymptom(s.key)}
                    className={`inline-flex min-h-11 touch-manipulation select-none items-center gap-1 rounded-full border px-3.5 text-sm font-medium transition-colors active:scale-[0.97] ${
                      on
                        ? 'border-teal-600 bg-teal-50 text-teal-800 dark:border-teal-400 dark:bg-teal-400/15 dark:text-teal-100'
                        : 'border-transparent bg-muted text-foreground/80'
                    }`}
                  >
                    {on && <span aria-hidden className="text-xs">✓</span>}
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* NOTA */}
          <TextField
            fullWidth
            size="small"
            multiline
            minRows={2}
            maxRows={4}
            placeholder="Alguma observação? (ex.: comecei remédio novo, dormi mal…)"
            value={note}
            onChange={(e) => { setSaved(false); setNote(e.target.value.slice(0, 500)); }}
            slotProps={{ htmlInput: { 'aria-label': 'Observação do dia' } }}
            sx={{ mt: 2, '& .MuiOutlinedInput-root': { borderRadius: '12px' }, '& textarea': { fontSize: 16 } }}
          />

          <Button
            variant="contained"
            disabled={!canSave || saving}
            onClick={save}
            aria-live="polite"
            sx={{
              mt: 2, minHeight: 48, width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 200 }, display: 'flex', ml: { sm: 'auto' },
              borderRadius: '12px', fontWeight: 700, textTransform: 'none', fontSize: 15,
              ...(saved ? { background: 'none', bgcolor: 'success.main', '&:hover': { bgcolor: 'success.dark' } } : {}),
              '&.Mui-disabled': { background: 'none', bgcolor: 'action.disabledBackground', color: 'text.disabled' },
            }}
          >
            {saving ? 'Salvando…' : saved ? '✓ Registrado hoje' : 'Registrar hoje'}
          </Button>
          {!canSave && (
            <Typography variant="caption" sx={{ display: 'block', mt: 1, color: 'text.secondary', textAlign: { xs: 'center', sm: 'right' } }}>
              Escolha humor, energia ou um sintoma para registrar.
            </Typography>
          )}
        </Section>

        {/* POR QUE ME SINTO ASSIM? (gap #2) — destaque de IA sutil + progresso da semana */}
        <Section className="border-teal-500/30 bg-gradient-to-br from-teal-50/80 via-card to-card dark:from-teal-400/10">
          <SectionTitle>
            Por que me sinto assim?{' '}
            <span aria-hidden className="text-[17px]">✨</span>
          </SectionTitle>
          {!insight ? (
            <>
              <p className="-mt-1 mb-3 text-sm text-muted-foreground">
                Cruzamos seu diário com sono, movimento e exames — a IA explica os padrões.
              </p>
              <div className="mb-1.5 flex gap-1" aria-hidden>
                {Array.from({ length: 7 }, (_, i) => (
                  <span key={i} className={`h-1.5 flex-1 rounded-full ${i < weekDays ? 'bg-teal-600 dark:bg-teal-400' : 'bg-muted-foreground/20'}`} />
                ))}
              </div>
              <p className="mb-3 text-[13px] font-semibold text-foreground/80">
                {weekDays} de 7 dias registrados esta semana ·{' '}
                {missing === 0 ? (
                  <span className="text-teal-700 dark:text-teal-300">pronto para análise</span>
                ) : (
                  <span className="text-muted-foreground">{missing === 1 ? 'falta 1 dia' : `faltam ${missing} dias`} para a análise</span>
                )}
              </p>
              <Button
                variant="contained"
                onClick={askWhy}
                disabled={insightBusy || !pid}
                sx={{ minHeight: 48, width: '100%', borderRadius: '12px', fontWeight: 700, textTransform: 'none', fontSize: 15,
                  '&.Mui-disabled': { background: 'none', bgcolor: 'action.disabledBackground', color: 'text.disabled' } }}
              >
                {insightBusy ? 'Analisando…' : 'Analisar meus padrões'}
              </Button>
            </>
          ) : !insight.ready ? (
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>
              Ainda preciso de mais alguns dias de diário (você tem {insight.daysLogged}).
              Registre pelo menos {INSIGHT_MIN_DAYS} dias que a análise fica disponível.
            </Typography>
          ) : (
            <div>
              {insight.narration && (
                <Typography variant="body2" sx={{ lineHeight: 1.55, mb: 1.5 }}>{insight.narration}</Typography>
              )}
              <ul className="m-0 list-none divide-y divide-border/60 p-0">
                {insight.insights.map((it, i) => (
                  <li key={i} className="py-2.5">
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{it.title}</Typography>
                    <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mt: 0.25 }}>
                      {it.detail} · base: {it.support} dias
                    </Typography>
                  </li>
                ))}
              </ul>
              {insight.insights.length === 0 && !insight.narration && (
                <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                  Nenhum padrão forte ainda — continue registrando.
                </Typography>
              )}
              <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', mt: 1 }}>
                Padrões observados, não causas. Sempre valide com seu médico.
              </Typography>
            </div>
          )}
        </Section>

        {/* HISTÓRICO — lista compacta: data · humor · energia · sintomas */}
        <Section>
          <SectionTitle
            aside={streak > 0 ? (
              <span className="shrink-0 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:bg-amber-400/15 dark:text-amber-200">
                🔥 {streak === 1 ? '1 dia seguido' : `${streak} dias seguidos`}
              </span>
            ) : undefined}
          >
            Seus últimos dias
          </SectionTitle>
          {logs === null ? (
            <div className="space-y-2">
              <Skeleton height={44} />
              <Skeleton height={44} />
              <Skeleton height={44} />
            </div>
          ) : recent.length === 0 ? (
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>
              Ainda sem registros. O primeiro é hoje — leva 15 segundos.
            </Typography>
          ) : (
            <ul className="m-0 list-none divide-y divide-border/60 border-t border-border/60 p-0">
              {recent.map((row) => (
                <li key={row.id} className="py-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <span className="min-w-[64px] text-sm font-bold text-foreground">{dayLabel(row.date)}</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {row.mood != null && (
                        <span className="rounded-md border border-border/70 px-1.5 py-0.5 text-xs font-semibold" aria-label={`Humor ${row.mood} de 5, ${MOODS[row.mood - 1]?.label ?? ''}`}>
                          {MOODS[row.mood - 1]?.face ?? '🙂'} {row.mood}/5
                        </span>
                      )}
                      {row.energy != null && (
                        <span className="rounded-md border border-border/70 px-1.5 py-0.5 text-xs font-semibold" aria-label={`Energia ${row.energy} de 5`}>
                          ⚡ {row.energy}/5
                        </span>
                      )}
                      {row.symptoms?.length > 0 ? (
                        row.symptoms.map((k) => (
                          <span key={k} className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground/80">
                            {SYMPTOM_LABEL.get(k) ?? k}
                          </span>
                        ))
                      ) : (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-400/15 dark:text-emerald-200">
                          Sem sintomas
                        </span>
                      )}
                    </div>
                  </div>
                  {row.note && (
                    <p className="m-0 mt-1 truncate text-xs italic text-muted-foreground" title={row.note}>“{row.note}”</p>
                  )}
                </li>
              ))}
            </ul>
          )}
          <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', mt: 1.5 }}>
            Quanto mais dias registrados, melhores os insights de IA.
          </Typography>
        </Section>
      </div>
    </PageContainer>
  );
};
