import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Menu, ArrowRight, Smartphone, Stethoscope, Calculator, ShieldCheck, HelpCircle, Sparkles, Layers, Video } from 'lucide-react';
import { DrExame } from '../DrExame';
import { SmartAppBanner } from '../SmartAppBanner';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { PLAY_STORE_URL } from '@/utils/playStore';

interface LandingNavbarProps {
  scrolled: boolean;
  isSports?: boolean;
  onGoToSection: (id: string) => void;
}

export const LandingNavbar = ({ scrolled, isSports = false, onGoToSection }: LandingNavbarProps) => {
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);

  // Mede a altura real do header (com ou sem SmartAppBanner) para evitar corte no topo do hero.
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const sync = () => {
      document.documentElement.style.setProperty('--dx-landing-header-h', `${Math.ceil(el.getBoundingClientRect().height)}px`);
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty('--dx-landing-header-h');
    };
  }, []);

  const navLinks = [
    { label: 'Como funciona', action: () => onGoToSection('como-funciona') },
    { label: 'Canetas', action: () => onGoToSection('canetas') },
    { label: 'Painel', action: () => onGoToSection('painel') },
    { label: 'Teleconsulta', action: () => onGoToSection('teleconsulta') },
    { label: 'Para médicos', action: () => navigate('/para-medicos') },
    { label: 'Planos', action: () => onGoToSection('planos') },
  ];

  const handleMobileAction = (fn: () => void) => {
    setMobileOpen(false);
    fn();
  };

  return (
    <header
      ref={headerRef}
      className={[
        'dx-island dx-landing fixed inset-x-0 top-0 z-[1100] w-full transition-[background-color,border-color,box-shadow] duration-200',
        'pt-[env(safe-area-inset-top)]',
        isSports && !scrolled
          ? 'bg-[#06201e]/85 text-white border-b border-white/10 backdrop-blur-md'
          : scrolled
            ? 'bg-background/95 text-foreground border-b border-border shadow-[0_6px_24px_-12px_rgba(15,95,90,0.16)] backdrop-blur-md'
            : 'bg-background/85 text-foreground border-b border-transparent backdrop-blur-md',
      ].join(' ')}
    >
      <SmartAppBanner />

      <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        {/* Marca oficial Dr. Exame */}
        <a
          href="#/landing"
          onClick={(e) => {
            e.preventDefault();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="inline-flex min-h-11 items-center gap-2.5 rounded-xl pr-2 no-underline transition-opacity hover:opacity-90"
          aria-label="Dr. Exame — voltar ao topo"
        >
          <DrExame size={36} sx={{ borderRadius: '12px', flexShrink: 0 }} />
          <span
            className={[
              'font-heading text-lg font-extrabold tracking-tight',
              isSports && !scrolled ? 'text-white' : 'text-foreground',
            ].join(' ')}
          >
            Dr. Exame
          </span>
        </a>

        {/* Navegação desktop */}
        <nav aria-label="Navegação principal" className="hidden items-center gap-1 lg:flex">
          {navLinks.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={item.action}
              className={[
                'inline-flex min-h-11 cursor-pointer items-center rounded-xl border-0 bg-transparent px-3.5 text-sm font-semibold transition-colors',
                isSports && !scrolled
                  ? 'text-white/85 hover:bg-white/10 hover:text-white'
                  : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground',
              ].join(' ')}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {/* Ações direita */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/entrar')}
            className={[
              'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border-0 bg-transparent px-3.5 text-sm font-semibold transition-colors',
              isSports && !scrolled
                ? 'text-white/90 hover:bg-white/10'
                : 'text-foreground hover:bg-muted/70',
            ].join(' ')}
          >
            Entrar
          </button>

          <button
            type="button"
            onClick={() => navigate('/registrar')}
            className="hidden min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border-0 bg-[#115e59] bg-[linear-gradient(135deg,#147d77,#0f5f5a)] px-4 text-sm font-bold text-white transition-[transform,filter] duration-150 hover:brightness-105 active:scale-[0.98] sm:inline-flex"
          >
            <span>Criar conta grátis</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </button>

          {/* Menu mobile (Base UI Sheet acessível) */}
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Abrir menu de navegação"
            aria-expanded={mobileOpen}
            className={[
              'inline-flex size-11 cursor-pointer items-center justify-center rounded-xl border transition-colors lg:hidden',
              isSports && !scrolled
                ? 'border-white/20 bg-white/10 text-white hover:bg-white/15'
                : 'border-border bg-card text-foreground hover:bg-muted',
            ].join(' ')}
          >
            <Menu className="size-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Drawer mobile */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="right" className="w-[88vw] max-w-[340px] gap-0 p-0">
          <SheetHeader className="border-b border-border px-5 py-4 text-left">
            <SheetTitle className="flex items-center gap-2.5 font-heading text-base font-extrabold text-foreground">
              <DrExame size={30} sx={{ borderRadius: '12px' }} />
              <span>Dr. Exame</span>
            </SheetTitle>
          </SheetHeader>

          <nav aria-label="Menu mobile" className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-3">
            {[
              { label: 'Como funciona', icon: Sparkles, fn: () => onGoToSection('como-funciona') },
              { label: 'Painel e histórico', icon: Layers, fn: () => onGoToSection('painel') },
              { label: 'Relógio e celular (Android)', icon: Smartphone, fn: () => onGoToSection('relogio') },
              { label: 'Teleconsulta por vídeo', icon: Video, fn: () => onGoToSection('teleconsulta') },
              { label: 'Para médicos', icon: Stethoscope, fn: () => navigate('/para-medicos') },
              { label: 'Planos e créditos', icon: ShieldCheck, fn: () => onGoToSection('planos') },
              { label: 'Todos os recursos', icon: Layers, fn: () => navigate('/features') },
              { label: 'Saúde Esportiva', icon: Sparkles, fn: () => navigate('/saude-esportiva') },
              { label: 'Simulador hormonal', icon: Calculator, fn: () => navigate('/simulador-hormonal') },
              { label: 'Calculadora de doses', icon: Calculator, fn: () => navigate('/calculadora-mounjaro') },
              { label: 'Dúvidas frequentes', icon: HelpCircle, fn: () => navigate('/faq') },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => handleMobileAction(item.fn)}
                  className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl border-0 bg-transparent px-3 text-left text-sm font-semibold text-foreground transition-colors hover:bg-muted"
                >
                  <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}

            <div className="my-2 border-t border-border" />

            <a
              href={PLAY_STORE_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setMobileOpen(false)}
              className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-sm font-semibold text-primary no-underline transition-colors hover:bg-muted"
            >
              <Smartphone className="size-4 shrink-0" aria-hidden="true" />
              <span>Baixar app no Google Play (Android)</span>
            </a>
          </nav>

          <div className="flex flex-col gap-2 border-t border-border p-4">
            <button
              type="button"
              onClick={() => handleMobileAction(() => navigate('/registrar'))}
              className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border-0 bg-[#115e59] bg-[linear-gradient(135deg,#147d77,#0f5f5a)] px-4 text-sm font-bold text-white"
            >
              <span>Criar conta grátis</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleMobileAction(() => navigate('/entrar'))}
                className="flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-border bg-card px-3 text-sm font-semibold text-foreground hover:bg-muted"
              >
                Entrar
              </button>
              <button
                type="button"
                onClick={() => handleMobileAction(() => navigate('/entrar/medico'))}
                className="flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-border bg-card px-3 text-sm font-semibold text-foreground hover:bg-muted"
              >
                Sou médico
              </button>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </header>
  );
};
