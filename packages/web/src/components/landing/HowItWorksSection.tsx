import { Upload, Sparkles, TrendingDown, FileText, CheckCircle2, ArrowRight, ChevronDown, ChevronUp } from 'lucide-react';
import { Badge } from '@/components/reui/badge';
import { DecifreReal } from '../DecifreReal';

interface HowItWorksSectionProps {
  decifreExpanded: boolean;
  onToggleDecifre: () => void;
  onStartFree: () => void;
}

export const HowItWorksSection = ({
  decifreExpanded,
  onToggleDecifre,
  onStartFree,
}: HowItWorksSectionProps) => {
  return (
    <section
      id="como-funciona"
      className="scroll-mt-20 border-y border-border/80 bg-card/55 py-12 sm:py-18"
      aria-labelledby="how-heading"
    >
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
          <div className="max-w-2xl">
            <h2
              id="how-heading"
              className="m-0 font-heading text-2xl font-extrabold tracking-tight text-foreground sm:text-4xl"
            >
              Do laudo parado no celular ao histórico organizado em três passos
            </h2>
            <p className="mt-2.5 mb-0 text-sm leading-relaxed text-muted-foreground sm:text-base">
              Funciona com exames que você já tem — de qualquer laboratório, em PDF ou foto.
            </p>
          </div>
          <span className="text-xs font-semibold text-primary lg:hidden">
            Deslize para ver os 3 passos →
          </span>
        </div>

        {/* 3 passos: carrossel horizontal com snap no mobile, grade 3 colunas no desktop */}
        <div className="dx-snap-row -mx-4 mt-6 flex snap-x snap-mandatory gap-3.5 overflow-x-auto px-4 pb-2 lg:mx-0 lg:mt-8 lg:grid lg:grid-cols-3 lg:gap-5 lg:overflow-visible lg:px-0 lg:pb-0">
          {/* Passo 1 */}
          <article className="dx-glass-surface flex w-[84vw] max-w-[330px] shrink-0 snap-center flex-col justify-between rounded-2xl p-5 transition-colors hover:border-primary/40 lg:w-auto lg:max-w-none">
            <div>
              <div className="flex items-start gap-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/12 font-heading text-sm font-extrabold tabular-nums text-primary">
                  1
                </span>
                <h3 className="m-0 pt-0.5 font-heading text-lg font-bold leading-snug text-foreground">
                  Envie o exame em PDF ou foto
                </h3>
              </div>
              <p className="mt-2.5 mb-0 text-sm leading-relaxed text-muted-foreground">
                Suba arquivos pelo navegador ou pelo app Android (incluindo câmera e scanner de documentos). Os valores são lidos direto do laudo.
              </p>
            </div>

            {/* Recorte fiel da tela de envio */}
            <div
              className="mt-5 rounded-xl border border-border bg-card p-3.5"
              aria-label="Exemplo ilustrativo de envio de exame em PDF"
            >
              <div className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-primary/40 bg-primary/5 px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                    <FileText className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="m-0 truncate text-xs font-bold text-foreground">
                      Perfil_Lipidico_Out2026.pdf
                    </p>
                    <p className="m-0 text-xs text-muted-foreground">PDF · 6 marcadores lidos</p>
                  </div>
                </div>
                <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden="true" />
              </div>
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <Upload className="size-3.5 text-primary" aria-hidden="true" />
                  PDF, JPG ou PNG · até 35 MB no app
                </span>
                <span className="font-semibold text-foreground">Qualquer laboratório</span>
              </div>
            </div>
          </article>

          {/* Passo 2 */}
          <article className="dx-glass-surface flex w-[84vw] max-w-[330px] shrink-0 snap-center flex-col justify-between rounded-2xl p-5 transition-colors hover:border-primary/40 lg:w-auto lg:max-w-none">
            <div>
              <div className="flex items-start gap-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/12 font-heading text-sm font-extrabold tabular-nums text-primary">
                  2
                </span>
                <h3 className="m-0 pt-0.5 font-heading text-lg font-bold leading-snug text-foreground">
                  Veja os resultados explicados em português simples
                </h3>
              </div>
              <p className="mt-2.5 mb-0 text-sm leading-relaxed text-muted-foreground">
                Entenda o que ficou dentro ou fora da faixa de referência, com explicação educativa baseada em diretrizes e perguntas para levar ao médico.
              </p>
            </div>

            {/* Recorte fiel da explicação educativa */}
            <div
              className="mt-5 rounded-xl border border-border bg-card p-3.5"
              aria-label="Exemplo ilustrativo de explicação em português simples"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex size-6 items-center justify-center rounded-md bg-[#115e59] text-white">
                    <Sparkles className="size-3.5 text-white" aria-hidden="true" />
                  </span>
                  <span className="text-xs font-bold text-foreground">Resumo educativo · IA</span>
                </div>
                <Badge variant="warning-light" radius="full" size="sm">
                  LDL 148 mg/dL
                </Badge>
              </div>
              <p className="mt-2 mb-0 text-xs leading-relaxed text-muted-foreground">
                “Seu LDL caiu em relação a fevereiro, mas segue acima de 130 mg/dL. Vale perguntar ao médico qual meta individual se aplica ao seu caso.”
              </p>
              <p className="mt-2 mb-0 text-xs font-semibold text-primary">
                Fonte citada: Diretriz SBC · Educativo
              </p>
            </div>
          </article>

          {/* Passo 3 */}
          <article className="dx-glass-surface flex w-[84vw] max-w-[330px] shrink-0 snap-center flex-col justify-between rounded-2xl p-5 transition-colors hover:border-primary/40 lg:w-auto lg:max-w-none">
            <div>
              <div className="flex items-start gap-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/12 font-heading text-sm font-extrabold tabular-nums text-primary">
                  3
                </span>
                <h3 className="m-0 pt-0.5 font-heading text-lg font-bold leading-snug text-foreground">
                  Compare com exames anteriores e acompanhe as mudanças
                </h3>
              </div>
              <p className="mt-2.5 mb-0 text-sm leading-relaxed text-muted-foreground">
                Cada novo exame se soma ao histórico anterior. Você enxerga tendências em gráfico, recebe alertas de valores alterados e compartilha com seu médico.
              </p>
            </div>

            {/* Recorte fiel da comparação longitudinal */}
            <div
              className="mt-5 rounded-xl border border-border bg-card p-3.5"
              aria-label="Exemplo ilustrativo de comparação entre datas"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-foreground">Triglicerídeos · evolução</span>
                <Badge variant="success-light" radius="full" size="sm" className="font-bold">
                  <TrendingDown className="size-3" aria-hidden="true" />
                  -24 mg/dL
                </Badge>
              </div>
              <div className="mt-2.5 grid grid-cols-3 gap-2 text-center">
                {[
                  { d: 'Set/25', v: '204' },
                  { d: 'Fev/26', v: '210' },
                  { d: 'Out/26', v: '186', latest: true },
                ].map((item) => (
                  <div
                    key={item.d}
                    className={[
                      'rounded-lg border px-2 py-1.5',
                      item.latest ? 'border-primary/40 bg-primary/8' : 'border-border bg-background',
                    ].join(' ')}
                  >
                    <p className="m-0 text-xs text-muted-foreground">{item.d}</p>
                    <p className="m-0 font-heading text-sm font-extrabold tabular-nums text-foreground">
                      {item.v}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </article>
        </div>

        {/* Barra de ação e fluxo real "Decifre seu exame" sem cadastro (#demo) */}
        <div
          id="demo"
          className="dx-glass-surface mt-6 scroll-mt-24 rounded-2xl p-5 sm:mt-8 sm:p-6"
        >
          <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
            <div className="min-w-0">
              <h3 className="m-0 font-heading text-lg font-bold text-foreground">
                Quer testar agora com um exame seu, sem criar conta?
              </h3>
              <p className="mt-1 mb-0 text-sm text-muted-foreground">
                No teste rápido sem cadastro, envie um PDF (até 8 MB) ou cole o texto do laudo para ver a extração de valores e faixas na hora — nada fica salvo.
              </p>
            </div>
            <div className="flex w-full shrink-0 flex-col gap-2 sm:w-auto sm:flex-row">
              <button
                type="button"
                onClick={onToggleDecifre}
                aria-expanded={decifreExpanded}
                className="inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-border bg-card px-4 text-sm font-bold text-foreground transition-colors hover:bg-muted"
              >
                <span>{decifreExpanded ? 'Ocultar teste ao vivo' : 'Testar com meu PDF ou texto'}</span>
                {decifreExpanded ? (
                  <ChevronUp className="size-4" aria-hidden="true" />
                ) : (
                  <ChevronDown className="size-4" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={onStartFree}
                className="inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border-0 bg-primary/12 px-4 text-sm font-bold text-primary transition-colors hover:bg-primary/20"
              >
                <span>Criar conta grátis</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {decifreExpanded && (
            <div className="mt-5 border-t border-border pt-5">
              <DecifreReal />
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
