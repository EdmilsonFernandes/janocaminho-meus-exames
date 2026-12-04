import { useNavigate } from 'react-router-dom';
import { ArrowRight, Mail, MessageCircle, ShieldCheck, Smartphone } from 'lucide-react';
import { DrExame } from '../DrExame';
import { PLAY_STORE_URL } from '@/utils/playStore';

interface LandingFooterProps {
  isSports?: boolean;
}

export const LandingFooter = ({ isSports = false }: LandingFooterProps) => {
  const navigate = useNavigate();
  const base = import.meta.env.BASE_URL;
  const privacyHref = `${base}privacidade`;
  const waUrl = `https://wa.me/551239334979?text=${encodeURIComponent(
    'Olá! Vim pelo site do Dr. Exame e gostaria de tirar uma dúvida.',
  )}`;

  return (
    <>
      {/* Bloco de fechamento + Download Android */}
      <section className="bg-transparent py-12 sm:py-18" aria-labelledby="closing-cta-heading">
        <div className="mx-auto max-w-[1200px] px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 items-center gap-8 rounded-2xl border border-[#1f4340] bg-[#0c2422] p-6 text-white sm:p-10 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <h2
                id="closing-cta-heading"
                className="m-0 font-heading text-2xl font-extrabold tracking-tight text-white sm:text-4xl"
              >
                {isSports
                  ? 'Seu próximo exame pode fazer muito mais sentido.'
                  : 'Seus exames organizados para a próxima consulta.'}
              </h2>
              <p className="mt-3 mb-0 max-w-xl text-base leading-relaxed text-[#b9d9d5]">
                {isSports
                  ? 'Ative o Modo Saúde Esportiva na web ou no Android e leve perguntas objetivas para o seu médico.'
                  : 'Crie sua conta grátis, envie um exame que você já possui e acompanhe o que mudou ao longo do tempo — no navegador ou no app Android.'}
              </p>

              <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
                <button
                  type="button"
                  onClick={() => navigate('/registrar')}
                  className="inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border-0 bg-[#5fc9c3] bg-[linear-gradient(135deg,#5fd0c9,#3fb3ab)] px-6 text-sm font-bold text-[#04201e] transition-[transform,filter] hover:brightness-105 active:scale-[0.98]"
                >
                  <span>Enviar meu primeiro exame grátis</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/entrar')}
                  className="inline-flex min-h-12 cursor-pointer items-center justify-center rounded-xl border border-white/25 bg-transparent px-5 text-sm font-semibold text-white transition-colors hover:bg-white/10"
                >
                  Já tenho conta · Entrar
                </button>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-medium text-[#9ec4bf]">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="size-3.5 text-[#5fc9c3]" aria-hidden="true" />
                  Conforme a LGPD
                </span>
                <span>1º exame e 1º resumo grátis</span>
                <span>Conteúdo educativo · não substitui médico</span>
              </div>
            </div>

            {/* Card oficial Google Play (Android) */}
            <div className="lg:col-span-5">
              <a
                href={PLAY_STORE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex flex-col items-center gap-4 rounded-2xl border border-white/15 bg-white p-5 text-[#1a202c] no-underline transition-transform duration-150 hover:-translate-y-0.5 sm:flex-row"
              >
                <img
                  src={`${base}playstore-qr.png`}
                  alt="QR code para baixar o aplicativo Dr. Exame na Google Play Store"
                  loading="lazy"
                  decoding="async"
                  width={108}
                  height={108}
                  className="hidden size-[108px] shrink-0 rounded-xl sm:block"
                />
                <div className="text-center sm:text-left">
                  <p className="m-0 inline-flex items-center gap-1.5 text-xs font-bold text-[#115e59]">
                    <Smartphone className="size-3.5" aria-hidden="true" />
                    Aplicativo Android
                  </p>
                  <p className="mt-1 mb-0 font-heading text-base font-extrabold text-[#1a202c]">
                    Baixe o Dr. Exame no Google Play
                  </p>
                  <p className="mt-1 mb-3 text-xs leading-snug text-[#475569]">
                    Scanner de documentos, notificações e leitura do Health Connect. Na web funciona em qualquer navegador.
                  </p>
                  <img
                    src={`${base}playstore-badge.png`}
                    alt="Disponível no Google Play"
                    loading="lazy"
                    decoding="async"
                    width={150}
                    height={44}
                    className="mx-auto block h-11 w-auto sm:mx-0"
                  />
                </div>
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Rodapé legal e navegação (compacto em 2 colunas no mobile) */}
      <footer className="border-t border-white/10 bg-[#071514] py-10 text-[#a8c7c4] sm:py-12">
        <div className="mx-auto max-w-[1200px] px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-2 gap-x-6 gap-y-8 lg:grid-cols-4">
            {/* Coluna 1: Identidade + Disclaimer obrigatório */}
            <div className="col-span-2 space-y-3 lg:col-span-1">
              <div className="flex items-center gap-2.5">
                <DrExame size={34} sx={{ borderRadius: '12px' }} />
                <span className="font-heading text-lg font-extrabold text-white">Dr. Exame</span>
              </div>
              <p className="m-0 text-xs leading-relaxed text-[#94b8b5]">
                Organize seus exames laboratoriais, acompanhe sua evolução e prepare consultas mais produtivas.
              </p>
              <p className="m-0 text-xs leading-relaxed text-[#84a6a3]">
                Ferramenta educativa de informação em saúde. Não realiza diagnóstico, previsão de doença nem prescrição médica.
              </p>
            </div>

            {/* Coluna 2: Produto e ferramentas públicas */}
            <div>
              <h3 className="m-0 mb-3 font-heading text-sm font-bold text-white">Produto</h3>
              <ul className="m-0 list-none space-y-1 p-0 text-sm">
                {[
                  { label: 'Todos os recursos', href: '#/features' },
                  { label: 'Saúde Esportiva', href: '#/saude-esportiva' },
                  { label: 'Calculadora de doses', href: '#/calculadora-mounjaro' },
                  { label: 'Simulador hormonal', href: '#/simulador-hormonal' },
                  { label: 'Como validamos', href: '#/como-validamos' },
                  { label: 'Dúvidas frequentes', href: '#/faq' },
                ].map((link) => (
                  <li key={link.label}>
                    <a
                      href={link.href}
                      className="inline-flex min-h-11 items-center text-[#b7d6d3] no-underline transition-colors hover:text-white hover:underline"
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            {/* Coluna 3: Acesso e médicos */}
            <div>
              <h3 className="m-0 mb-3 font-heading text-sm font-bold text-white">Acesso</h3>
              <ul className="m-0 list-none space-y-1 p-0 text-sm">
                {[
                  { label: 'Criar conta de paciente', href: '#/registrar' },
                  { label: 'Entrar (paciente)', href: '#/entrar' },
                  { label: 'Portal para médicos', href: '#/para-medicos' },
                  { label: 'Entrar com CRM (médico)', href: '#/entrar/medico' },
                  { label: 'API para desenvolvedores', href: '#/api-docs' },
                ].map((link) => (
                  <li key={link.label}>
                    <a
                      href={link.href}
                      className="inline-flex min-h-11 items-center text-[#b7d6d3] no-underline transition-colors hover:text-white hover:underline"
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            {/* Coluna 4: Suporte e documentos legais */}
            <div className="col-span-2 lg:col-span-1">
              <h3 className="m-0 mb-3 font-heading text-sm font-bold text-white">Suporte e legal</h3>
              <ul className="m-0 list-none space-y-1 p-0 text-sm">
                <li>
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center gap-2 font-semibold text-[#5fc9c3] no-underline transition-colors hover:text-white hover:underline"
                  >
                    <MessageCircle className="size-4 shrink-0" aria-hidden="true" />
                    <span>WhatsApp (12) 3933-4979</span>
                  </a>
                </li>
                <li>
                  <a
                    href="mailto:contato@janocaminho.com.br"
                    className="inline-flex min-h-11 items-center gap-2 text-[#b7d6d3] no-underline transition-colors hover:text-white hover:underline"
                  >
                    <Mail className="size-4 shrink-0" aria-hidden="true" />
                    <span>contato@janocaminho.com.br</span>
                  </a>
                </li>
                <li>
                  <a
                    href={privacyHref}
                    className="inline-flex min-h-11 items-center text-[#b7d6d3] no-underline transition-colors hover:text-white hover:underline"
                  >
                    Política de Privacidade (LGPD)
                  </a>
                </li>
                <li>
                  <a
                    href="#/termos"
                    className="inline-flex min-h-11 items-center text-[#b7d6d3] no-underline transition-colors hover:text-white hover:underline"
                  >
                    Termos de Uso
                  </a>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-10 flex flex-col items-center justify-between gap-2 border-t border-white/10 pt-6 text-center text-xs text-[#84a6a3] sm:flex-row sm:text-left">
            <p className="m-0">
              © {new Date().getFullYear()} Dr. Exame · janocaminho.com.br · Edmilson Fernandes · CNPJ 44.771.427/0001-69
            </p>
            <p className="m-0">Atendimento seg–sex, 8h às 18h (horário de Brasília)</p>
          </div>
        </div>
      </footer>
    </>
  );
};
