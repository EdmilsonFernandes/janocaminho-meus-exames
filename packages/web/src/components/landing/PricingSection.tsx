import { useNavigate } from 'react-router-dom';
import { Check, ArrowRight } from 'lucide-react';
import { Badge } from '@/components/reui/badge';
import { PaymentLogos } from '../PaymentLogos';
import { fmtBRL, type PlansPayload } from '@/utils/planInfo';

interface PricingSectionProps {
  /** Bônus de boas-vindas da config pública; null enquanto não carrega (nunca inventa número). */
  welcomeCredits: number | null;
  planInfo: PlansPayload | null;
  /** payments.cardEnabled da config pública — cartão só é citado quando o gateway está ligado. */
  cardEnabled: boolean;
}

export const PricingSection = ({ welcomeCredits, planInfo, cardEnabled }: PricingSectionProps) => {
  const navigate = useNavigate();

  const plan = planInfo?.plan;
  const perks = planInfo?.premiumPerks;
  const costs = planInfo?.creditCosts;
  const uploadRules = planInfo?.uploadRules;

  const bonusCredits = planInfo?.signupBonus ?? welcomeCredits ?? planInfo?.plan?.monthlyCredits;
  const bonusText = bonusCredits
    ? `${bonusCredits} créditos de boas-vindas após o 1º exame lido`
    : 'Créditos de boas-vindas após o 1º exame lido';
  const summaryCost = costs?.summary ?? 10;
  const consolidatedCost = costs?.consolidated ?? 3;
  const chatCost = costs?.chat ?? 3;
  const freeUploadCost = uploadRules?.freeCost ?? 1;
  const premiumFreeQuota = uploadRules?.premiumFreeQuota ?? 6;
  const familyLimit = perks?.familyLimit ?? 10;
  const monthlyCredits = plan?.monthlyCredits ?? 300;
  const minPackPrice = planInfo?.packs?.length
    ? Math.min(...planInfo.packs.map((x) => x.price))
    : 4.9;
  const isFounder = Boolean(plan?.founder && plan.effectivePrice < plan.price);
  const monthlyDisplayPrice = plan
    ? fmtBRL(isFounder ? plan.effectivePrice : plan.price)
    : 'Consulte no app';
  const paymentMethods = [
    planInfo?.pixEnabled !== false ? 'PIX' : null,
    cardEnabled ? 'cartão' : null,
  ].filter(Boolean);

  const cards = [
    {
      name: 'Grátis',
      subtitle: 'Para testar com seu exame real',
      price: 'R$ 0',
      originalPrice: null as string | null,
      period: '',
      highlight: false,
      badge: null as string | null,
      cta: 'Começar grátis',
      features: [
        '1º envio de exame e 1º resumo por IA grátis',
        `${bonusText}`,
        'Histórico de exames, gráficos e alertas de alterados',
        'Até 3 dependentes (4 perfis no total)',
        'Compartilhamento com seu médico e link com PIN',
      ],
    },
    {
      name: 'Mensal',
      subtitle: isFounder ? 'Condição de fundador vigente' : 'Para quem acompanha com frequência',
      price: monthlyDisplayPrice,
      originalPrice: isFounder && plan ? fmtBRL(plan.price) : null,
      period: plan ? '/mês' : '',
      highlight: true,
      badge: isFounder ? 'Condição Fundador' : 'Mais escolhido',
      cta: isFounder ? 'Começar na condição Fundador' : 'Começar e assinar no app',
      features: [
        `${monthlyCredits} créditos de IA por mês`,
        perks?.consolidatedFree !== false
          ? 'Resumos consolidados incluídos sem gastar créditos'
          : `Resumo consolidado por ${consolidatedCost} créditos`,
        `Até ${premiumFreeQuota} envios grátis/mês por perfil`,
        `Família com até ${familyLimit} perfis`,
        'Recebe alertas de valores alterados e roteiro pronto para a consulta',
      ],
    },
    {
      name: 'Créditos avulsos',
      subtitle: 'Sem mensalidade — use quando precisar',
      price: fmtBRL(minPackPrice),
      originalPrice: null as string | null,
      period: 'a partir de',
      highlight: false,
      badge: null as string | null,
      cta: 'Criar conta e ver pacotes',
      features: [
        paymentMethods.length ? `Pagamento via ${paymentMethods.join(' ou ')}` : 'Pagamento dentro do app',
        'Sem compromisso recorrente',
        'Ideal para check-ups semestrais ou anuais',
        `Resumo individual (${summaryCost} cr) e chat (${chatCost} cr)`,
        'Use quando precisar',
      ],
    },
  ];

  const creditRules = [
    { label: '1º envio + 1º resumo', value: 'grátis' },
    { label: 'Resumo individual', value: `${summaryCost} créditos` },
    { label: 'Resumo consolidado', value: `${consolidatedCost} créditos` },
    { label: 'Chat IA', value: `${chatCost} créditos` },
    { label: 'Novo envio (plano Grátis)', value: `${freeUploadCost} crédito${freeUploadCost === 1 ? '' : 's'}` },
  ];

  return (
    <section
      id="planos"
      className="scroll-mt-20 bg-transparent py-12 sm:py-18"
      aria-labelledby="pricing-heading"
    >
      <div className="mx-auto max-w-[1100px] px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <h2
            id="pricing-heading"
            className="m-0 font-heading text-2xl font-extrabold tracking-tight text-foreground sm:text-4xl"
          >
            Comece grátis e pague só se precisar de mais
          </h2>
          <p className="mt-2.5 mb-0 text-sm leading-relaxed text-muted-foreground sm:text-base">
            Sem cartão para criar conta. Os valores abaixo refletem a tabela vigente no app.
          </p>
        </div>

        {/* Régua transparente de créditos (100% dinâmica da API) — chips, sem separador órfão ao quebrar linha */}
        <ul className="dx-glass-surface m-0 mt-5 flex list-none flex-wrap items-center justify-center gap-2 rounded-2xl px-3.5 py-3 p-0 text-xs font-semibold sm:mt-6 sm:px-4 sm:text-sm" aria-label="Regras de créditos">
          {creditRules.map((rule) => (
            <li key={rule.label} className="rounded-full bg-muted/70 px-3 py-1.5 text-muted-foreground">
              <span className="text-foreground">{rule.label}:</span> {rule.value}
            </li>
          ))}
        </ul>

        <p className="mt-4 mb-0 text-center text-xs font-semibold text-primary md:hidden">
          Deslize para comparar os 3 planos →
        </p>

        {/* 3 cards de plano: carrossel com snap no mobile (Mensal primeiro), grade 3 colunas no desktop */}
        <div className="dx-snap-row -mx-4 mt-3 flex snap-x snap-mandatory gap-3.5 overflow-x-auto px-4 pb-2 md:mx-0 md:mt-7 md:grid md:grid-cols-3 md:gap-5 md:overflow-visible md:px-0 md:pb-0">
          {cards.map((card) => (
            <article
              key={card.name}
              className={[
                'dx-glass-surface flex w-[84vw] max-w-[330px] shrink-0 snap-center flex-col justify-between rounded-2xl p-5 sm:p-6 md:w-auto md:max-w-none',
                card.highlight ? 'order-first border-2 border-primary md:order-none' : '',
              ].join(' ')}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="m-0 font-heading text-lg font-extrabold text-foreground">
                    {card.name}
                  </h3>
                  {card.badge && (
                    <Badge variant="primary-light" radius="full" size="lg" className="font-bold">
                      {card.badge}
                    </Badge>
                  )}
                </div>
                <p className="mt-1 mb-0 text-xs text-muted-foreground">{card.subtitle}</p>

                <div className="mt-4 flex flex-wrap items-baseline gap-2 border-b border-border pb-4">
                  {card.period === 'a partir de' && (
                    <span className="text-xs font-semibold text-muted-foreground">a partir de</span>
                  )}
                  <span className="font-heading text-3xl font-extrabold text-foreground">
                    {card.price}
                  </span>
                  {card.period && card.period !== 'a partir de' && (
                    <span className="text-sm font-semibold text-muted-foreground">{card.period}</span>
                  )}
                  {card.originalPrice && (
                    <span className="text-sm text-muted-foreground line-through">
                      {card.originalPrice}
                    </span>
                  )}
                </div>

                <ul className="mt-4 mb-0 list-none space-y-2.5 p-0 text-sm text-muted-foreground">
                  {card.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2.5">
                      <Check
                        className="mt-0.5 size-4 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                      <span className="leading-snug text-foreground/90">{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 pt-2">
                <button
                  type="button"
                  onClick={() => navigate('/registrar')}
                  className={[
                    'inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-bold transition-[transform,filter,background-color] active:scale-[0.98]',
                    card.highlight
                      ? 'border-0 bg-[#115e59] bg-[linear-gradient(135deg,#147d77,#0f5f5a)] text-white hover:brightness-105'
                      : 'border border-border bg-background text-foreground hover:bg-muted',
                  ].join(' ')}
                >
                  <span>{card.cta}</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </button>
              </div>
            </article>
          ))}
        </div>

        <p className="mt-6 mb-0 text-center text-sm text-muted-foreground">
          Sem taxa escondida — a assinatura mensal pode ser cancelada quando quiser.
        </p>

        {planInfo?.pixEnabled !== false && (
          <div className="mt-5 flex flex-col items-center gap-2">
            <span className="text-xs text-muted-foreground">Pagamentos processados com segurança via</span>
            {/* Os logos dos gateways foram desenhados para fundo claro; no tema escuro ganham uma placa branca. */}
            <div className="inline-flex items-center rounded-xl px-3 py-1.5 dark:bg-white">
              <PaymentLogos />
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
