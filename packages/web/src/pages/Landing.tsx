import { useState, useEffect, lazy, Suspense } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Upload, Smartphone, Lock, ShieldCheck, BookOpen, LogIn } from 'lucide-react';
import { DrExame } from '../components/DrExame';
import { LeadPopup } from '../components/LeadPopup';
import { FaqSection, FAQ_ITEMS } from '../components/FaqSection';
import { LandingNavbar } from '../components/landing/LandingNavbar';
import { HeroInteractiveDemo } from '../components/landing/HeroInteractiveDemo';
import { HowItWorksSection } from '../components/landing/HowItWorksSection';
import { ClinicalPanelSection } from '../components/landing/ClinicalPanelSection';
import { WatchPhoneSection } from '../components/landing/WatchPhoneSection';
import { AudiencePathsSection } from '../components/landing/AudiencePathsSection';
import { MoreFeaturesSection } from '../components/landing/MoreFeaturesSection';
import { PricingSection } from '../components/landing/PricingSection';
import { LandingFooter } from '../components/landing/LandingFooter';
import { HeroRuler } from '../components/landing/HeroRuler';
import { SportsSection } from '../components/landing/SportsSection';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { fetchPublicConfig } from '../config';
import { usePlanInfo } from '../utils/planInfo';
import { PLAY_STORE_URL } from '../utils/playStore';

// FAQ esportivo: lazy — só entra no bundle na variante ?sports=1 (campanha QR academia).
const SportsFaq = lazy(() =>
  import('../components/landing/SportsFaq').then((m) => ({ default: m.SportsFaq })),
);

export const LandingPage = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  useReuiThemeSync();

  // Variante esportiva (?sports=1) preservada para campanhas QR existentes.
  const isSports = searchParams.get('sports') === '1';

  const [scrolled, setScrolled] = useState(false);
  const [decifreOpen, setDecifreOpen] = useState(false);
  const [welcomeCredits, setWelcomeCredits] = useState<number | null>(null);
  const [sportsEnabled, setSportsEnabled] = useState(true);
  const [cardEnabled, setCardEnabled] = useState(false);

  const planInfo = usePlanInfo();

  useEffect(() => {
    if (isSports) {
      document.title = 'Exames para quem treina — Modo Saúde Esportiva | Dr. Exame';
    }
  }, [isSports]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Deep-link do e-mail de boas-vindas do lead (?ir=decifre): abre e rola até #demo.
  useEffect(() => {
    if (searchParams.get('ir') !== 'decifre') return;
    setDecifreOpen(true);
    const t = setTimeout(() => {
      document.getElementById('demo')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 350);
    return () => clearTimeout(t);
  }, [searchParams]);

  useEffect(() => {
    fetchPublicConfig().then((cfg) => {
      setWelcomeCredits(cfg.freeSignup);
      setSportsEnabled(Boolean(cfg.sportsMode?.enabled));
      setCardEnabled(Boolean(cfg.cardEnabled));
    });
  }, []);

  const goTo = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const openLiveDecifre = () => {
    setDecifreOpen(true);
    requestAnimationFrame(() => {
      document.getElementById('demo')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const familyLimit = planInfo?.premiumPerks?.familyLimit ?? 10;

  return (
    <div className="dx-island dx-landing min-h-dvh w-full max-w-full bg-background text-foreground">
      {/* Pular para conteúdo (acessibilidade teclado) */}
      <a
        href="#conteudo-principal"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[1400] focus:rounded-xl focus:bg-primary focus:px-4 focus:py-2.5 focus:text-sm focus:font-bold focus:text-primary-foreground"
      >
        Ir para o conteúdo principal
      </a>

      <LandingNavbar scrolled={scrolled} isSports={isSports} onGoToSection={goTo} />

      <main id="conteudo-principal" className="w-full">
        {/* ABERTURA (HERO) */}
        {isSports ? (
          <section
            aria-labelledby="hero-sports-heading"
            className="relative overflow-hidden bg-[linear-gradient(160deg,#06201e_0%,#093330_50%,#0f5f5a_100%)] pb-14 text-white [padding-top:calc(var(--dx-landing-header-h,112px)+16px)] sm:pb-20"
          >
            <div className="mx-auto grid max-w-[1200px] grid-cols-1 items-center gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:px-8">
              <div className="min-w-0 lg:col-span-6">
                <h1
                  id="hero-sports-heading"
                  className="m-0 font-heading text-3xl font-extrabold leading-[1.08] tracking-[-0.03em] text-white sm:text-5xl"
                >
                  Você acompanha seus treinos. E seus exames?
                </h1>
                <p className="mt-4 mb-0 max-w-lg text-base leading-relaxed text-white/85 sm:text-lg">
                  Hormônios, hematócrito, colesterol, fígado e rim interpretados no contexto de quem treina — a faixa do laboratório de um lado, seu histórico do outro e a meta do seu médico no meio.
                </p>

                <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
                  <button
                    type="button"
                    onClick={() => navigate('/registrar')}
                    className="inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border-0 bg-[#115e59] bg-[linear-gradient(135deg,#147d77,#0f5f5a)] px-6 text-sm font-bold text-white transition-[transform,filter] hover:brightness-110 active:scale-[0.98]"
                  >
                    <span>Enviar meu primeiro exame grátis</span>
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => goTo('esporte')}
                    className="inline-flex min-h-12 cursor-pointer items-center justify-center rounded-xl border border-white/25 bg-transparent px-5 text-sm font-semibold text-white transition-colors hover:bg-white/10"
                  >
                    Ver como a IA interpreta
                  </button>
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs font-medium text-white/80">
                  <span className="inline-flex items-center gap-1.5">
                    <Lock className="size-3.5 text-[#5fc9c3]" aria-hidden="true" />
                    Declarações confidenciais (LGPD)
                  </span>
                  <span>Diretrizes SBEM e Endocrine Society</span>
                  <span>Nunca recomenda dose ou tratamento</span>
                </div>
              </div>

              <div className="min-w-0 lg:col-span-6">
                <div className="rounded-2xl border border-[#20b2aa]/30 bg-[#06201e]/75 p-5 sm:p-7">
                  <div className="mb-4 flex items-center gap-3">
                    <DrExame size={40} sx={{ borderRadius: '12px' }} />
                    <div>
                      <p className="m-0 font-heading text-sm font-extrabold text-white">
                        Modo Saúde Esportiva
                      </p>
                      <p className="m-0 text-xs font-semibold text-[#5fc9c3]">
                        Exemplo ilustrativo · contexto de quem treina
                      </p>
                    </div>
                  </div>
                  <HeroRuler tone="dark" goalLabel="meta do seu médico" />
                </div>
              </div>
            </div>
          </section>
        ) : (
          <section
            aria-labelledby="hero-heading"
            className="relative overflow-hidden bg-background pb-14 [padding-top:calc(var(--dx-landing-header-h,112px)+16px)] sm:pb-20"
          >
            {/* Luz ambiental suave sem poluir o texto */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-32 left-1/2 h-[380px] w-[720px] -translate-x-1/2 rounded-full bg-primary/10 blur-3xl"
            />

            <div className="relative mx-auto grid max-w-[1200px] grid-cols-1 items-center gap-9 px-4 sm:px-6 lg:grid-cols-12 lg:gap-10 lg:px-8">
              {/* Coluna texto + CTA principal */}
              <div className="min-w-0 lg:col-span-6">
                <h1
                  id="hero-heading"
                  className="dx-rise m-0 font-heading text-[clamp(2rem,4.4vw,3rem)] font-extrabold leading-[1.08] tracking-[-0.03em] text-foreground"
                >
                  Entenda seus exames e acompanhe{' '}
                  <span className="text-primary">o que mudou.</span>
                </h1>

                <p className="dx-rise mt-4 mb-0 max-w-lg text-base leading-relaxed text-muted-foreground sm:text-lg">
                  Envie o PDF ou a foto de um exame que você já possui — de qualquer laboratório. Veja cada marcador explicado em português simples e acompanhe seu histórico ao longo do tempo.
                </p>

                {/* CTA principal único + ação secundária de teste real */}
                <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                  <button
                    type="button"
                    onClick={() => navigate('/registrar')}
                    className="inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border-0 bg-[#115e59] bg-[linear-gradient(135deg,#147d77,#0f5f5a)] px-6 text-sm font-bold text-white transition-[transform,filter] duration-150 hover:brightness-110 active:scale-[0.98]"
                  >
                    <span>Enviar meu primeiro exame grátis</span>
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={openLiveDecifre}
                    className="inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-bold text-foreground transition-colors hover:bg-muted"
                  >
                    <Upload className="size-4 text-primary" aria-hidden="true" />
                    <span>Testar PDF sem cadastro</span>
                  </button>
                </div>

                {/* Microcopy objetiva no ponto de decisão */}
                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-medium text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="size-3.5 text-primary" aria-hidden="true" />
                    1º exame e 1º resumo grátis
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Lock className="size-3.5 text-primary" aria-hidden="true" />
                    Conforme a LGPD
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <BookOpen className="size-3.5 text-primary" aria-hidden="true" />
                    Educativo · sem diagnóstico
                  </span>
                </div>

                {/* Acesso discreto ao Android (Google Play) e ao login — no celular o link do app vive no banner e no menu */}
                <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-border pt-3 text-sm">
                  <a
                    href={PLAY_STORE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hidden min-h-11 items-center gap-1.5 font-semibold text-primary no-underline hover:underline sm:inline-flex"
                  >
                    <Smartphone className="size-4" aria-hidden="true" />
                    <span>App para Android (Google Play)</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => navigate('/entrar')}
                    className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 font-semibold text-foreground hover:text-primary hover:underline"
                  >
                    <LogIn className="size-4 text-muted-foreground" aria-hidden="true" />
                    <span>Já tem conta? Entrar</span>
                  </button>
                </div>
              </div>

              {/* Coluna direita: Demonstração sem cadastro (3 abas: Laudo, Resumo por IA, Evolução) */}
              <div className="min-w-0 lg:col-span-6">
                <HeroInteractiveDemo onTryOwnExam={openLiveDecifre} />
              </div>
            </div>
          </section>
        )}

        {/* Variante ?sports=1 mantém a seção esportiva completa logo após a abertura */}
        {isSports && <SportsSection variant="full" onGoDemo={openLiveDecifre} />}

        {/* COMO FUNCIONA (3 passos + fluxo real Decifre sem cadastro em #demo) */}
        <HowItWorksSection
          decifreExpanded={decifreOpen}
          onToggleDecifre={() => setDecifreOpen((v) => !v)}
          onStartFree={() => navigate('/registrar')}
        />

        {/* PAINEL DE EXAMES E HISTÓRICO (gráfico + resumo/alerta + tabela coerentes) */}
        <ClinicalPanelSection />

        {/* RELÓGIO, CELULAR E EXAMES (Android · Health Connect + tendência no mesmo ambiente) */}
        <WatchPhoneSection />

        {/* PACIENTE E MÉDICO (dois caminhos claros + teleconsulta no fluxo) */}
        <AudiencePathsSection />

        {/* MAIS RECURSOS (Saúde Esportiva, Dependentes, Calculadoras, Acessibilidade, Privacidade, Remédios/QR) */}
        <MoreFeaturesSection familyLimit={familyLimit} sportsEnabled={sportsEnabled} />

        {/* PLANOS E CRÉDITOS (dinâmicos da API vigente) */}
        <PricingSection welcomeCredits={welcomeCredits} planInfo={planInfo} cardEnabled={cardEnabled} />

        {/* FAQ esportivo só na variante ?sports=1 */}
        {isSports && (
          <Suspense fallback={null}>
            <SportsFaq />
          </Suspense>
        )}

        {/* DÚVIDAS FREQUENTES */}
        <FaqSection />

        {/* JSON-LD FAQPage único (alinhado com FAQ_ITEMS) */}
        <script type="application/ld+json">
          {JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'FAQPage',
            mainEntity: FAQ_ITEMS.slice(0, 8).map((f) => ({
              '@type': 'Question',
              name: f.q,
              acceptedAnswer: { '@type': 'Answer', text: f.a },
            })),
          })}
        </script>

        {/* FECHAMENTO + DOWNLOAD ANDROID + RODAPÉ LEGAL */}
        <LandingFooter isSports={isSports} />
      </main>

      {/* Captura discreta de e-mail após engajamento (scroll 55%, 1x/sessão, cooldown 7d) */}
      <LeadPopup />
    </div>
  );
};
