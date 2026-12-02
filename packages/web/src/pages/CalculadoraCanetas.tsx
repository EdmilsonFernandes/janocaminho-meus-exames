/**
 * Calculadora pública de doses — /calculadora-mounjaro (sem login). 02/12/26.
 *
 * Para quê: quem procura "calculadora Mounjaro", "cliques da caneta" ou "quantas UI de
 * tirzepatida" faz a conta de graça e descobre o que só existe com a conta: estoque do frasco,
 * rodízio do local, curva com as aplicações reais, lembrete e os próprios exames.
 *
 * Plano ReUI: superfície de marketing com ferramenta · família Frame · regiões: barra pública →
 * abertura curta → [simulador | "no app"] → curva simulada → dúvidas. Uma ação primária
 * ("Criar conta grátis"). Movimento: só o da própria ferramenta (seringa, seletor, contagem).
 *
 * A simulação fica em localStorage `dx-glp1-v1:anon`; ao criar a conta, a tela Canetas & Doses
 * abre com ela (ver load em CanetasDoses).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, BellPlus, Check, Hand, ListChecks, Package, RotateCw, Share2, ShieldCheck, TestTubeDiagonal, Waves } from 'lucide-react';
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { Badge } from '@/components/reui/badge';
import { IconTile } from '@/components/reui/icon-tile';
import { useReuiThemeSync } from '@/components/reui/use-reui-theme';
import { Button } from '@/components/ui/button';
import { LevelCurve } from '@/components/glp1/level-curve';
import { DEFAULT_SIM, Glp1Simulator, deriveSim, type SimState } from '@/components/glp1/glp1-simulator';
import { DRUGS } from '@/utils/glp1Calculator';

const CANONICAL = 'https://drexame.janocaminho.com.br/calculadora-mounjaro';
const TITLE = 'Calculadora de doses: Mounjaro, Ozempic, Wegovy, tirzepatida e retatrutida | Dr. Exame';
const DESCRIPTION = 'Calcule quantas UI puxar na seringa, quanta água usar no pó e quantos cliques dar na caneta. Mounjaro, Ozempic, Wegovy, tirzepatida e retatrutida. Grátis, sem cadastro.';
const KEY = 'dx-glp1-v1:anon';
const DAY = 86_400_000;
/** Endereços por remédio: mesma página, abrindo já no que a pessoa procurou. */
const ENTRY: Record<string, Partial<SimState>> = {
  '/calculadora-tirzepatida': { mode: 'pronta', drug: 'tirzepatida', doseMg: 5 },
  '/calculadora-ozempic': { mode: 'caneta', penFamily: 'ozempic', penId: 'ozempic-1', penDose: 0.5 },
  '/calculadora-wegovy': { mode: 'caneta', penFamily: 'wegovy', penId: 'wegovy-2.4', penDose: 1 },
  '/calculadora-retatrutida': { mode: 'po', drug: 'retatrutida', powderMg: 10, waterMl: 1, doseMg: 2 },
};
const asset = (file: string) => `${import.meta.env.BASE_URL}${file}`;

const IN_APP = [
  { icon: Package, title: 'Estoque do frasco ou da caneta', text: 'Desconta cada aplicação e mostra até quando dura.' },
  { icon: RotateCw, title: 'Rodízio do local', text: 'Sugere o próximo ponto: abdômen, coxa ou braço.' },
  { icon: Waves, title: 'Curva com as suas aplicações', text: 'Usa as datas reais, com atraso e dose pulada.' },
  { icon: BellPlus, title: 'Lembrete semanal', text: 'Avisa no dia da dose, direto na Agenda.' },
  { icon: TestTubeDiagonal, title: 'Seus exames no mesmo lugar', text: 'Glicemia, colesterol, fígado e rins explicados e comparados ao longo do tratamento.' },
];

const HOW = [
  { icon: ListChecks, title: 'Diga o que você tem', text: 'Ampola pronta, pó com água ou caneta, e o que está escrito no rótulo.' },
  { icon: Hand, title: 'Puxe a seringa na tela', text: 'Arraste o êmbolo ou toque na dose da receita. As UI viram mg na hora.' },
  { icon: Package, title: 'Veja quanto rende', text: 'Quantas doses o frasco dá, até que dia dura e quanto sai cada uma.' },
];

const FAQ = [
  { q: 'Como calcular quantas UI puxar na seringa?', a: 'Divida os mg do frasco pelos mL de líquido para achar a concentração. Depois divida a sua dose pela concentração: o resultado é o volume em mL. Na seringa de insulina, 1 mL são 100 UI. Exemplo: 60 mg em 3 mL dá 20 mg por mL; 5 mg são 0,25 mL, ou 25 UI.' },
  { q: 'Quanta água colocar no frasco de pó?', a: 'A que deixa a sua dose fácil de ler, entre 15 e 50 UI. A calculadora marca esse volume como "Ideal". Pouca água deixa a dose pequena demais para medir; água demais pode não caber na seringa.' },
  { q: 'Como funcionam os cliques da caneta?', a: 'Girar o seletor faz cliques, e a dose cheia tem um número fixo deles: cerca de 60 na Mounjaro KwikPen e 74 ou 75 nas canetas FlexTouch (Ozempic e Wegovy). É uma contagem feita por usuários; o fabricante não publica tabela nem orienta fracionar a caneta.' },
  { q: 'Seringa de 100, 50 ou 30 UI: qual usar?', a: 'Todas medem a mesma coisa (100 UI por mL). A de 30 UI e a de 50 UI têm um risco para cada unidade e leem melhor doses pequenas; a de 100 UI tem um risco a cada 2 unidades.' },
  { q: 'O Dr. Exame indica dose?', a: 'Não. A calculadora só faz a conta com os números da sua receita e do rótulo. É uma simulação educativa, sem caráter oficial. Quem define dose e remédio é o seu médico.' },
];

function usePageSeo() {
  useEffect(() => {
    const prevTitle = document.title;
    document.title = TITLE;
    const set = (selector: string, attr: string, value: string) => { const el = document.head.querySelector(selector); const old = el?.getAttribute(attr) ?? null; el?.setAttribute(attr, value); return () => { if (el && old != null) el.setAttribute(attr, old); }; };
    const undo = [set('meta[name="description"]', 'content', DESCRIPTION), set('link[rel="canonical"]', 'href', CANONICAL)];
    const ld = document.createElement('script');
    ld.type = 'application/ld+json';
    ld.text = JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebApplication', name: 'Calculadora de doses Dr. Exame', url: CANONICAL, applicationCategory: 'HealthApplication', operatingSystem: 'Web', inLanguage: 'pt-BR', description: DESCRIPTION, offers: { '@type': 'Offer', price: '0', priceCurrency: 'BRL' } },
        { '@type': 'FAQPage', mainEntity: FAQ.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) },
      ],
    });
    document.head.appendChild(ld);
    return () => { document.title = prevTitle; undo.forEach((u) => u()); ld.remove(); };
  }, []);
}

export function CalculadoraCanetasPage() {
  useReuiThemeSync();
  usePageSeo();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [sim, setSim] = useState<SimState>(() => {
    // quem chega por um endereço de remédio específico já abre nele
    const preset = ENTRY[pathname];
    if (preset) return { ...DEFAULT_SIM, ...preset };
    try { const raw = localStorage.getItem(KEY); if (raw) return { ...DEFAULT_SIM, ...(JSON.parse(raw).sim ?? {}) }; } catch { /* começa do padrão */ }
    return DEFAULT_SIM;
  });
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ sim, protocol: null, log: [] })); } catch { /* sem armazenamento */ } }, [sim]);

  const derived = useMemo(() => deriveSim(sim), [sim]);
  const drug = DRUGS[derived.drug];
  const doses = useMemo(() => { const now = Date.now(); return [-4, -3, -2, -1, 0, 1].map((w) => ({ at: now + w * 7 * DAY, mg: derived.doseMg })).filter((d) => d.mg > 0); }, [derived.doseMg]);
  const signUp = () => navigate('/registrar');
  // Compartilhar: quem usa caneta conhece outra pessoa que usa. No celular abre a folha do sistema.
  const [shared, setShared] = useState(false);
  const share = async () => {
    const url = CANONICAL;
    const text = 'Calculadora grátis para Mounjaro, Ozempic e tirzepatida: quantas UI puxar na seringa e quanto o frasco rende.';
    try {
      if (navigator.share) { await navigator.share({ title: 'Calculadora de doses — Dr. Exame', text, url }); return; }
      await navigator.clipboard.writeText(`${text} ${url}`);
      setShared(true); window.setTimeout(() => setShared(false), 3000);
    } catch { /* a pessoa fechou a folha de compartilhar */ }
  };
  // Barra fixa do celular: só depois que a pessoa passou do convite (não cobre a ferramenta na chegada).
  const ctaRef = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState(false);
  useEffect(() => {
    const el = ctaRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setBar(!e.isIntersecting && e.boundingClientRect.top < 0), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div className="dx-island min-h-screen bg-background text-foreground [&_button]:font-[inherit]">
      <header className="sticky top-0 z-20 border-0 border-b border-solid border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-[1080px] items-center justify-between gap-3 px-4">
          <a href={asset('')} onClick={(e) => { e.preventDefault(); navigate('/landing'); }} className="flex min-w-0 items-center gap-2.5 text-foreground no-underline">
            <img src={asset('app-icon.png')} alt="" width={32} height={32} className="size-8 rounded-lg" />
            <span className="truncate text-base font-semibold">Dr. Exame</span>
          </a>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button variant="ghost" size="lg" className="h-10 bg-transparent" onClick={() => navigate('/entrar')}>Entrar</Button>
            <Button size="lg" className="h-10" onClick={signUp}>Criar conta grátis</Button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1080px] flex-col gap-6 px-4 pt-4 pb-24 sm:gap-8 sm:py-10">
        <section className="flex flex-col items-start gap-2.5 sm:gap-3">
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="primary-light" size="lg">Grátis</Badge>
            <Badge variant="outline" size="lg">Sem cadastro</Badge>
          </div>
          <h1 className="m-0 text-[1.65rem] leading-[1.12] font-bold tracking-tight text-balance text-foreground sm:text-5xl">
            Mounjaro, Ozempic, Wegovy e retatrutida: <span className="text-primary">a dose certa na seringa ou na caneta.</span>
          </h1>
          <p className="m-0 max-w-2xl text-[0.9375rem] leading-relaxed text-muted-foreground sm:text-lg">
            <span className="sm:hidden">Diga o que você tem em mãos e puxe a seringa na tela: veja as UI, os mg e quanto o frasco rende.</span>
            <span className="hidden sm:inline">Escolha o que você tem em mãos — ampola pronta, pó com água ou caneta — e puxe a seringa na tela. Veja quantas UI puxar, quantos mg dá cada risco e quanto o frasco rende. A conta aparece passo a passo.</span>
          </p>
          <ul className="m-0 hidden list-none flex-wrap gap-x-5 gap-y-1.5 p-0 text-sm text-muted-foreground sm:flex">
            {['Tirzepatida, semaglutida e retatrutida', 'Seringas de 100, 50 e 30 UI', 'Não indica dose'].map((t) => (
              <li key={t} className="flex items-center gap-1.5"><Check aria-hidden="true" className="size-4 text-primary" />{t}</li>
            ))}
          </ul>
        </section>

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex min-w-0 flex-col gap-4">
            <Glp1Simulator value={sim} onChange={setSim} />
            {/* A conta não fica salva aqui: guardar e controlar o tratamento é o motivo de criar a conta. */}
            <div className="flex flex-col gap-2.5 rounded-2xl border border-primary/30 bg-primary/6 p-4">
              <h2 className="m-0 text-base font-semibold text-foreground">Quer controlar o seu tratamento?</h2>
              <p className="m-0 text-sm text-muted-foreground">Aqui a conta some quando você fecha a página. Com a conta grátis você guarda {sim.mode === 'caneta' ? 'esta caneta' : 'este frasco'}, vê quantas doses restam, recebe lembrete no dia da aplicação e acompanha o rodízio do local.</p>
              <Button size="lg" className="h-12 w-full text-base" onClick={signUp}>Guardar meu tratamento grátis<ArrowRight aria-hidden="true" /></Button>
              <span className="text-center text-xs text-muted-foreground">Leva 1 minuto. Sem cartão.</span>
            </div>
            <div ref={ctaRef} />

            <button type="button" onClick={() => void share()}
              className="flex min-h-12 w-full cursor-pointer touch-manipulation items-center justify-center gap-2 rounded-xl border border-solid border-border bg-card px-4 font-[inherit] text-sm font-semibold text-foreground transition-[background-color,transform] duration-150 select-none hover:bg-muted active:scale-[0.99]">
              <Share2 className="size-4 text-primary" aria-hidden="true" />{shared ? 'Link copiado. Agora é só colar.' : 'Enviar a calculadora para alguém que usa caneta'}
            </button>

            <Frame>
              <FrameHeader className="flex-row items-center gap-3">
                <IconTile variant="soft" size="sm" className="text-primary" aria-hidden="true"><Waves aria-hidden="true" /></IconTile>
                <div className="flex min-w-0 flex-col gap-px">
                  <FrameTitle role="heading" aria-level={2}>{drug.name} no corpo</FrameTitle>
                  <FrameDescription>Pico em cerca de {drug.tmaxHours} h; cai pela metade a cada {drug.halfLifeDays} dias.</FrameDescription>
                </div>
              </FrameHeader>
              <FramePanel><LevelCurve doses={doses} drug={drug} simulated /></FramePanel>
            </Frame>
          </div>

          <aside className="lg:sticky lg:top-20">
            <Frame>
              <FrameHeader>
                <FrameTitle role="heading" aria-level={2}>No app, o tratamento inteiro</FrameTitle>
                <FrameDescription>A conta é só o começo.</FrameDescription>
              </FrameHeader>
              <FramePanel className="flex flex-col gap-3">
                <ul className="m-0 flex list-none flex-col gap-3 p-0">
                  {IN_APP.map((f) => (
                    <li key={f.title} className="flex gap-3">
                      <IconTile variant="soft" size="sm" className="shrink-0 text-primary" aria-hidden="true"><f.icon aria-hidden="true" /></IconTile>
                      <div className="flex min-w-0 flex-col">
                        <span className="text-sm font-semibold text-foreground">{f.title}</span>
                        <span className="text-sm text-muted-foreground">{f.text}</span>
                      </div>
                    </li>
                  ))}
                </ul>
                <Button size="lg" className="h-12 w-full text-base" onClick={signUp}>Criar conta grátis</Button>
              </FramePanel>
            </Frame>
          </aside>
        </div>

        <section className="flex flex-col gap-3">
          <h2 className="m-0 text-2xl font-bold tracking-tight text-foreground">Como funciona</h2>
          <ol className="m-0 grid list-none gap-3 p-0 sm:grid-cols-3">
            {HOW.map((h, i) => (
              <li key={h.title} className="flex gap-3 rounded-2xl border border-solid border-border bg-card p-4 sm:flex-col">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary"><h.icon className="size-5" aria-hidden="true" /></span>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-xs font-semibold tracking-wide text-primary uppercase">Passo {i + 1}</span>
                  <span className="text-base leading-tight font-semibold text-foreground">{h.title}</span>
                  <span className="text-sm text-muted-foreground">{h.text}</span>
                </div>
              </li>
            ))}
          </ol>
          <p className="m-0 flex items-start gap-2 rounded-xl bg-muted/60 px-3.5 py-3 text-sm text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
            <span>O que você digita aqui fica só neste aparelho. Nada é enviado nem guardado até você criar a conta. A calculadora não indica dose: ela faz a conta da dose que o seu médico receitou.</span>
          </p>
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="m-0 text-2xl font-bold tracking-tight text-foreground">Dúvidas comuns</h2>
          <div className="flex flex-col">
            {FAQ.map((f) => (
              <details key={f.q} className="group border-0 border-b border-solid border-border py-1">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 text-base font-semibold text-foreground [&::-webkit-details-marker]:hidden">
                  {f.q}<span aria-hidden="true" className="text-xl text-muted-foreground transition-transform group-open:rotate-45">+</span>
                </summary>
                <p className="m-0 pb-3 text-sm leading-relaxed text-muted-foreground">{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        <p className="m-0 pb-6 text-center text-xs text-muted-foreground">
          Simulação educativa, sem caráter oficial. O Dr. Exame não indica dose nem vende remédio: use os números da sua receita e siga sempre o seu médico.
        </p>
      </main>

      {/* celular: convite fixo depois que a pessoa já usou a ferramenta e seguiu rolando */}
      <div className={`fixed inset-x-0 bottom-0 z-30 border-0 border-t border-solid border-border bg-background/95 px-4 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom,0px))] backdrop-blur transition-transform duration-300 lg:hidden ${bar ? 'translate-y-0' : 'translate-y-full'}`} aria-hidden={!bar}>
        <Button size="lg" tabIndex={bar ? 0 : -1} className="h-12 w-full text-base" onClick={signUp}>Guardar meu tratamento grátis<ArrowRight aria-hidden="true" /></Button>
      </div>
    </div>
  );
}
