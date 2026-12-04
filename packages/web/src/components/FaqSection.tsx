import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Tabs } from '@base-ui/react/tabs';
import { ChevronDown, ArrowRight, ExternalLink } from 'lucide-react';
import { fetchPublicConfig } from '../config';

// Fonte única para o FAQ da landing e para o JSON-LD FAQPage (nunca diverge).
export const FAQ_ITEMS = [
  {
    q: 'A IA do Dr. Exame substitui o médico?',
    a: 'Não. O conteúdo é educativo: explica cada valor em português simples, compara com a faixa de referência e sugere perguntas para levar à consulta. Diagnóstico e conduta são sempre do seu médico.',
  },
  {
    q: 'A IA inventa os valores do meu exame?',
    a: 'Não. Os números são extraídos diretamente do seu laudo (PDF ou foto). A inteligência artificial explica e organiza o que está escrito no documento, sem inventar valores.',
  },
  {
    q: 'Funciona com o exame do meu laboratório?',
    a: 'Sim. Você pode enviar PDFs ou fotos de exames de qualquer laboratório, inclusive exames antigos, para reunir todo o seu histórico no mesmo lugar.',
  },
  {
    q: 'Preciso pagar para testar?',
    a: 'Não. Seu primeiro envio de exame e o primeiro resumo por IA são gratuitos, sem cartão. Após o primeiro exame ser lido, você recebe créditos de boas-vindas para continuar usando o chat e novos recursos.',
  },
  {
    q: 'Como funciona a teleconsulta no app?',
    a: 'Quando seu médico agenda uma consulta pelo Dr. Exame, você revisa e aceita o termo de telemedicina (Art. 15 da Res. CFM 2.314/22), faz o pagamento por PIX no próprio card da consulta quando for particular e entra na chamada pelo fluxo do app.',
  },
  {
    q: 'Como funciona a integração com relógio e Health Connect?',
    a: 'No app Android (versão 8 ou superior), você pode autorizar a leitura de dados do Google Health Connect — como passos, frequência cardíaca, calorias ativas, distância e exercícios — para consultar sua rotina ao lado dos seus exames.',
  },
  {
    q: 'Treino pesado ou tomo suplementos. O Dr. Exame entende exames esportivos?',
    a: 'Sim. Para maiores de 18 anos, o Modo Saúde Esportiva contextualiza marcadores como CK pós-treino, creatinina, Cistatina-C, ferritina e hematócrito com diretrizes médicas citadas — sempre com caráter educativo, sem recomendar dose ou tratamento.',
  },
  {
    q: 'De onde vêm as fontes citadas nas explicações?',
    a: 'As referências educativas vêm de diretrizes de sociedades médicas, como SBC, SBD, ADA e SBEM, exibidas junto às respostas para você consultar e conversar com seu médico.',
  },
  {
    q: 'Posso acompanhar exames de filhos ou pais na mesma conta?',
    a: 'Sim. Você pode criar perfis separados para dependentes (até 3 dependentes no plano grátis e até 10 perfis no plano mensal), incluindo faixas de referência pediátricas.',
  },
];

export const FAQ_MEDICO_ITEMS = [
  {
    q: 'Sou médico. Como começo a usar o portal?',
    a: 'Crie sua conta com seu CRM na página Para médicos. Validamos o registro antes de liberar o atendimento. Com o portal ativo, você convida pacientes por link e recebe os exames organizados por data e biomarcador.',
  },
  {
    q: 'O que o portal do médico exibe de cada paciente?',
    a: 'Somente o que o paciente escolheu compartilhar: histórico de exames, gráficos de evolução, valores alterados, PDF original, perguntas enviadas para a consulta e sinais do Health Connect quando autorizados.',
  },
  {
    q: 'Como funcionam o rascunho de SOAP e a teleconsulta?',
    a: 'O portal oferece rascunho de SOAP que você revisa e aprova antes de salvar, com registro do uso de apoio de IA (Res. CFM 2.454/2026). Para consultas particulares, você define o valor e o paciente paga por PIX no card da consulta via Asaas.',
  },
  {
    q: 'Quanto custa para o médico?',
    a: 'O acesso inicial ao portal com CRM validado é gratuito. Consulte em Para médicos as condições vigentes do plano Pro (R$ 29,90/mês) e das taxas de intermediação por consulta particular.',
  },
];

export const FAQ_PRIVACIDADE_ITEMS = [
  {
    q: 'Meus dados estão seguros conforme a LGPD?',
    a: 'Dados sensíveis como CPF e RG são criptografados (AES-256-GCM) no banco de dados e os arquivos PDF ficam armazenados fora do banco. O compartilhamento com médicos usa escopos definidos por você e links com PIN expiram em 12 horas.',
  },
  {
    q: 'Quem pode ver meus exames?',
    a: 'Apenas você, até decidir compartilhar. O médico só visualiza os escopos que você autorizar e você pode revogar o acesso a qualquer momento.',
  },
  {
    q: 'O Dr. Exame vende meus dados de saúde?',
    a: 'Não vendemos seus dados. Para gerar explicações e respostas, o texto do exame é processado pelo provedor de IA configurado no serviço, e cada uso fica registrado no seu histórico.',
  },
  {
    q: 'Posso exportar ou apagar meus dados?',
    a: 'Sim. Dentro do app, na área de Privacidade, você pode exportar seus dados (JSON ou ZIP com PDFs) e solicitar a exclusão definitiva da sua conta, exames e arquivos.',
  },
];

export const FaqSection = () => {
  const navigate = useNavigate();
  const [credits, setCredits] = useState(45);
  const [openIndex, setOpenIndex] = useState<number | false>(0);
  const [tab, setTab] = useState<'paciente' | 'medico' | 'privacidade'>('paciente');

  useEffect(() => {
    fetchPublicConfig().then((c) => setCredits(c.freeSignup));
  }, []);

  const items =
    tab === 'paciente'
      ? FAQ_ITEMS
      : tab === 'medico'
        ? FAQ_MEDICO_ITEMS
        : FAQ_PRIVACIDADE_ITEMS;

  return (
    <section
      id="duvidas"
      className="dx-island dx-landing scroll-mt-20 border-t border-border bg-card py-14 sm:py-20"
      aria-labelledby="faq-heading"
    >
      <div className="mx-auto max-w-[880px] px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <h2
            id="faq-heading"
            className="m-0 font-heading text-2xl font-extrabold tracking-tight text-foreground sm:text-4xl"
          >
            Dúvidas frequentes
          </h2>
          <p className="mt-3 mb-0 text-base leading-relaxed text-muted-foreground">
            Respostas diretas sobre como o Dr. Exame funciona, privacidade e limites do uso de IA em saúde.
          </p>
        </div>

        <Tabs.Root
          value={tab}
          onValueChange={(value) => {
            setTab(value as 'paciente' | 'medico' | 'privacidade');
            setOpenIndex(0);
          }}
          className="mt-7"
        >
          <Tabs.List
            aria-label="Categorias de dúvidas frequentes"
            className="mx-auto mb-6 flex flex-wrap justify-center gap-2"
          >
            {(
              [
                ['paciente', 'Sou paciente'],
                ['medico', 'Sou médico'],
                ['privacidade', 'Privacidade e LGPD'],
              ] as const
            ).map(([id, label]) => (
              <Tabs.Tab
                key={id}
                value={id}
                className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-border bg-background px-4 text-sm font-bold text-muted-foreground transition-colors hover:text-foreground data-[active]:border-primary data-[active]:bg-primary data-[active]:text-primary-foreground"
              >
                {label}
              </Tabs.Tab>
            ))}
          </Tabs.List>

          <Tabs.Panel value={tab}>
            <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-background">
              {items.map((item, i) => {
                const isOpen = openIndex === i;
                const answer =
                  item.q === 'Preciso pagar para testar?'
                    ? `Não. Seu primeiro envio de exame e o primeiro resumo por IA são gratuitos, sem cartão. Após o primeiro exame ser lido, você recebe ${credits} créditos de boas-vindas para continuar usando o chat e novos recursos.`
                    : item.a;
                const panelId = `faq-panel-${tab}-${i}`;
                return (
                  <div key={item.q}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      onClick={() => setOpenIndex(isOpen ? false : i)}
                      className="flex min-h-14 w-full cursor-pointer items-center justify-between gap-4 border-0 bg-transparent px-5 py-4 text-left transition-colors hover:bg-muted/40"
                    >
                      <span className="font-heading text-sm font-bold text-foreground sm:text-base">
                        {item.q}
                      </span>
                      <ChevronDown
                        className={[
                          'size-4 shrink-0 text-muted-foreground transition-transform duration-200',
                          isOpen ? 'rotate-180 text-primary' : '',
                        ].join(' ')}
                        aria-hidden="true"
                      />
                    </button>
                    {isOpen && (
                      <div
                        id={panelId}
                        className="px-5 pb-4 text-sm leading-relaxed text-muted-foreground"
                      >
                        {answer}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Tabs.Panel>
        </Tabs.Root>

        <div className="mt-7 flex flex-col items-center justify-center gap-3 text-center">
          <p className="m-0 text-sm text-muted-foreground">
            {tab === 'paciente'
              ? 'Quer ver na prática com um exame seu?'
              : tab === 'medico'
                ? 'Quer ver o fluxo completo da área médica?'
                : 'Consulte o documento completo da nossa Política de Privacidade.'}
          </p>
          {tab === 'paciente' ? (
            <button
              type="button"
              onClick={() => navigate('/registrar')}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border-0 bg-[#115e59] bg-[linear-gradient(135deg,#147d77,#0f5f5a)] px-5 text-sm font-bold text-white transition-[transform,filter] hover:brightness-105 active:scale-[0.98]"
            >
              <span>Criar conta grátis</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          ) : tab === 'medico' ? (
            <button
              type="button"
              onClick={() => navigate('/para-medicos')}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-border bg-background px-5 text-sm font-bold text-foreground transition-colors hover:bg-muted"
            >
              <span>Conhecer a área médica</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          ) : (
            <a
              href={`${import.meta.env.BASE_URL}privacidade`}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-background px-5 text-sm font-bold text-primary no-underline transition-colors hover:bg-muted"
            >
              <span>Ler Política de Privacidade (LGPD)</span>
              <ExternalLink className="size-4" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
    </section>
  );
};
