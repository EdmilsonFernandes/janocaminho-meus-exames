import { useNavigate } from 'react-router-dom';
import {
  Dumbbell,
  Users,
  Calculator,
  Accessibility,
  ShieldCheck,
  QrCode,
  ArrowRight,
  ExternalLink,
} from 'lucide-react';

interface MoreFeaturesSectionProps {
  familyLimit: number;
  sportsEnabled: boolean;
}

export const MoreFeaturesSection = ({ familyLimit, sportsEnabled }: MoreFeaturesSectionProps) => {
  const navigate = useNavigate();
  const privacyHref = `${import.meta.env.BASE_URL}privacidade`;

  return (
    <section
      id="recursos"
      className="scroll-mt-20 border-y border-border/80 bg-card/55 py-12 sm:py-18"
      aria-labelledby="more-features-heading"
    >
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div className="max-w-2xl">
            <h2
              id="more-features-heading"
              className="m-0 font-heading text-2xl font-extrabold tracking-tight text-foreground sm:text-4xl"
            >
              Mais recursos para o acompanhamento no dia a dia
            </h2>
            <p className="mt-2.5 mb-0 text-sm leading-relaxed text-muted-foreground sm:text-base">
              Ferramentas em operação na web e no Android, sem promessa de diagnóstico e com controle dos seus dados.
            </p>
          </div>
          <div className="flex items-center justify-between gap-3 sm:justify-end">
            <span className="text-xs font-semibold text-primary sm:hidden">Deslize os cards →</span>
            <button
              type="button"
              onClick={() => navigate('/features')}
              className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-border bg-card/85 px-4 text-sm font-bold text-primary transition-colors hover:bg-muted"
            >
              <span>Ver todos</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="dx-snap-row -mx-4 mt-6 flex snap-x snap-mandatory gap-3.5 overflow-x-auto px-4 pb-2 sm:mx-0 sm:mt-8 sm:grid sm:grid-cols-2 sm:gap-4 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-3">
          {/* 1. Saúde Esportiva */}
          <article className="dx-glass-surface flex w-[82vw] max-w-[310px] shrink-0 snap-center flex-col justify-between rounded-2xl p-5 sm:w-auto sm:max-w-none">
            <div>
              <span className="inline-flex size-10 items-center justify-center rounded-xl bg-primary/12 text-primary">
                <Dumbbell className="size-5" aria-hidden="true" />
              </span>
              <h3 className="mt-3.5 mb-0 font-heading text-base font-bold text-foreground">
                Modo Saúde Esportiva
              </h3>
              <p className="mt-1.5 mb-0 text-sm leading-relaxed text-muted-foreground">
                {sportsEnabled
                  ? 'Leitura contextualizada para maiores de 18 anos que treinam: CK pós-treino, creatinina e Cistatina-C, ferritina e hematócrito — sempre educativo, sem recomendar dose.'
                  : 'Página dedicada à interpretação contextualizada de CK, creatinina, ferritina e hematócrito para quem treina, com diretrizes citadas.'}
              </p>
            </div>
            <div className="mt-4 pt-2">
              <a
                href="#/saude-esportiva"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/saude-esportiva');
                }}
                className="inline-flex min-h-11 items-center gap-1.5 text-sm font-bold text-primary no-underline hover:underline"
              >
                <span>Ver página Saúde Esportiva</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </a>
            </div>
          </article>

          {/* 2. Dependentes e Família */}
          <article className="dx-glass-surface flex w-[82vw] max-w-[310px] shrink-0 snap-center flex-col justify-between rounded-2xl p-5 sm:w-auto sm:max-w-none">
            <div>
              <span className="inline-flex size-10 items-center justify-center rounded-xl bg-primary/12 text-primary">
                <Users className="size-5" aria-hidden="true" />
              </span>
              <h3 className="mt-3.5 mb-0 font-heading text-base font-bold text-foreground">
                Dependentes e família
              </h3>
              <p className="mt-1.5 mb-0 text-sm leading-relaxed text-muted-foreground">
                Acompanhe exames de filhos, pais ou idosos em perfis separados na mesma conta — com faixas de referência pediátricas. Até 3 dependentes (4 perfis) no plano grátis e até {familyLimit} perfis no plano mensal.
              </p>
            </div>
            <div className="mt-4 pt-2">
              <button
                type="button"
                onClick={() => navigate('/registrar')}
                className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-sm font-bold text-primary hover:underline"
              >
                <span>Organizar exames da família</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </button>
            </div>
          </article>

          {/* 3. Calculadoras públicas */}
          <article className="dx-glass-surface flex w-[82vw] max-w-[310px] shrink-0 snap-center flex-col justify-between rounded-2xl p-5 sm:w-auto sm:max-w-none">
            <div>
              <span className="inline-flex size-10 items-center justify-center rounded-xl bg-primary/12 text-primary">
                <Calculator className="size-5" aria-hidden="true" />
              </span>
              <h3 className="mt-3.5 mb-0 font-heading text-base font-bold text-foreground">
                Calculadoras públicas gratuitas
              </h3>
              <p className="mt-1.5 mb-0 text-sm leading-relaxed text-muted-foreground">
                Ferramentas abertas na web, sem precisar criar conta: simule curvas de ésteres ou confira equivalências de seringa e cliques de canetas.
              </p>
            </div>
            <div className="mt-4 flex flex-col gap-1 pt-1">
              <a
                href="#/calculadora-mounjaro"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/calculadora-mounjaro');
                }}
                className="inline-flex min-h-11 items-center gap-1.5 text-sm font-bold text-primary no-underline hover:underline"
              >
                <span>Calculadora de doses (canetas e ampolas)</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </a>
              <a
                href="#/simulador-hormonal"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/simulador-hormonal');
                }}
                className="inline-flex min-h-11 items-center gap-1.5 text-sm font-bold text-primary no-underline hover:underline"
              >
                <span>Simulador hormonal (pico e vale)</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </a>
            </div>
          </article>

          {/* 4. Acessibilidade */}
          <article className="dx-glass-surface flex w-[82vw] max-w-[310px] shrink-0 snap-center flex-col justify-between rounded-2xl p-5 sm:w-auto sm:max-w-none">
            <div>
              <span className="inline-flex size-10 items-center justify-center rounded-xl bg-primary/12 text-primary">
                <Accessibility className="size-5" aria-hidden="true" />
              </span>
              <h3 className="mt-3.5 mb-0 font-heading text-base font-bold text-foreground">
                Acessibilidade e leitura confortável
              </h3>
              <p className="mt-1.5 mb-0 text-sm leading-relaxed text-muted-foreground">
                Tradução em Libras (VLibras ativável no perfil), modo de texto ampliado, tema claro e escuro, ditado por voz no chat e leitura em áudio dos resultados.
              </p>
            </div>
            <p className="mt-4 mb-0 text-xs font-semibold text-muted-foreground">
              Configurável a qualquer momento em Perfil → Acessibilidade, dentro do app.
            </p>
          </article>

          {/* 5. Privacidade e LGPD */}
          <article className="dx-glass-surface flex w-[82vw] max-w-[310px] shrink-0 snap-center flex-col justify-between rounded-2xl p-5 sm:w-auto sm:max-w-none">
            <div>
              <span className="inline-flex size-10 items-center justify-center rounded-xl bg-primary/12 text-primary">
                <ShieldCheck className="size-5" aria-hidden="true" />
              </span>
              <h3 className="mt-3.5 mb-0 font-heading text-base font-bold text-foreground">
                Privacidade e controle (LGPD)
              </h3>
              <p className="mt-1.5 mb-0 text-sm leading-relaxed text-muted-foreground">
                Dados sensíveis como CPF são criptografados (AES-256-GCM) e os PDFs ficam separados do banco. Exporte seus dados em JSON/ZIP ou exclua sua conta direto pelo app.
              </p>
            </div>
            <div className="mt-4 flex flex-wrap gap-4 pt-1">
              <a
                href="#/como-validamos"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/como-validamos');
                }}
                className="inline-flex min-h-11 items-center gap-1 text-sm font-bold text-primary no-underline hover:underline"
              >
                <span>Como validamos</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </a>
              <a
                href={privacyHref}
                className="inline-flex min-h-11 items-center gap-1 text-sm font-bold text-primary no-underline hover:underline"
              >
                <span>Política LGPD</span>
                <ExternalLink className="size-3.5" aria-hidden="true" />
              </a>
            </div>
          </article>

          {/* 6. Medicamentos, lembretes e QR de emergência */}
          <article className="dx-glass-surface flex w-[82vw] max-w-[310px] shrink-0 snap-center flex-col justify-between rounded-2xl p-5 sm:w-auto sm:max-w-none">
            <div>
              <span className="inline-flex size-10 items-center justify-center rounded-xl bg-primary/12 text-primary">
                <QrCode className="size-5" aria-hidden="true" />
              </span>
              <h3 className="mt-3.5 mb-0 font-heading text-base font-bold text-foreground">
                Remédios, lembretes e QR de emergência
              </h3>
              <p className="mt-1.5 mb-0 text-sm leading-relaxed text-muted-foreground">
                Registre medicações de uso contínuo, compare preços entre farmácias online, configure lembretes e gere um cartão QR de emergência legível sem login.
              </p>
            </div>
            <div className="mt-4 pt-2">
              <button
                type="button"
                onClick={() => navigate('/features')}
                className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-sm font-bold text-primary hover:underline"
              >
                <span>Ver mapa completo de recursos</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </button>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
};
