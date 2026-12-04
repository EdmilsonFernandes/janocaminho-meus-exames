# Landing Dr. Exame — redesenho (dez/2026)

> Página pública `drexame.janocaminho.com.br` → `packages/web/src/pages/Landing.tsx` (rota `/landing`,
> também exibida como `loginPage` web). Este documento registra o que foi confirmado no código,
> o que mudou, como foi validado e o que ainda depende de confirmação fora do código.

## 1. Hierarquia da página

| # | Bloco | Arquivo | O que mostra |
|---|---|---|---|
| 1 | Abertura | `pages/Landing.tsx` | H1 “Entenda seus exames e acompanhe o que mudou.”, CTA principal (`/registrar`), teste sem cadastro, Google Play e login discretos |
| 2 | Demonstração em 3 abas | `landing/HeroInteractiveDemo.tsx` | Mesmo exame fictício em **Laudo**, **Resumo por IA** e **Evolução** (Base UI Tabs, gráfico Recharts) |
| 3 | Como funciona | `landing/HowItWorksSection.tsx` | 3 passos com recortes da interface + fluxo real “Decifre” sem cadastro (`#demo`) |
| 3a | Canetas e seringas (GLP-1) | `landing/Glp1PenShowcaseSection.tsx` | Seletor de cliques e seringa arrastável (componentes reais do app) + atalhos Mounjaro, Tirzepatida, Ozempic, Wegovy, Retatrutida |
| 4 | Painel de exames e histórico | `landing/ClinicalPanelSection.tsx` | Gráfico de evolução (6 marcadores, faixa de referência, linha “hoje”), card de resumo/alerta e tabela |
| 5 | Relógio, celular e exames | `landing/WatchPhoneSection.tsx` | Smartwatch + celular com o app; métricas do Health Connect; tendência de exame ao lado |
| 5a | Teleconsulta por vídeo | `landing/TeleconsultaShowcase.tsx` | Chamada simulada (médico + paciente), brief clínico, consentimento CFM 2.314/22 e PIX; em 4 pilares |
| 6 | Paciente e médico | `landing/AudiencePathsSection.tsx` | Dois caminhos; teleconsulta no fluxo; destinos `/registrar`, `/entrar`, `/para-medicos`, `/entrar/medico` |
| 7 | Mais recursos | `landing/MoreFeaturesSection.tsx` | Saúde Esportiva, dependentes, calculadoras, acessibilidade, privacidade, remédios/lembretes/QR |
| 8 | Planos e créditos | `landing/PricingSection.tsx` | Valores lidos da API (`/billing/plans` e `/public/config`) |
| 9 | Dúvidas | `components/FaqSection.tsx` | 3 abas (paciente, médico, privacidade) — fonte única do JSON-LD `FAQPage` |
| 10 | Fechamento e rodapé | `landing/LandingFooter.tsx` | CTA final, Google Play e links legais |

Dados fictícios centralizados em `landing/demoExamData.ts` (uma fonte para as abas, o painel e a seção do relógio).

## 2. Inventário de recursos confirmados

Legenda: **Prod** = rota + tela + implementação; **Flag** = depende de configuração; **Ambiente** = depende de variável de ambiente.

| Recurso | Público | Plataforma | Status | Evidência |
|---|---|---|---|---|
| Envio de PDF/foto (35 MB no server, vários arquivos, scanner ML Kit no Android) | Paciente | Web e Android | Prod | `middleware/upload.ts:8`, `ExamCreate.tsx:403`, `exam.routes.ts:174` |
| Leitura do laudo (pdftotext → OCR → texto para o modelo) | — | Server | Prod | `extraction/pipeline.ts:131-171` |
| Resumo por IA (10 créditos, 1º grátis) | Paciente | Web e Android | Prod | `analysis.routes.ts:36-74` |
| Resumo consolidado (3 créditos; isento no mensal) | Paciente | Web e Android | Prod | `analysis.routes.ts:112-152` |
| Panorama da Saúde (determinístico, sem IA) | Paciente | Web e Android | Prod | `panorama.routes.ts:21` |
| Faixas de referência e classificação (alta/baixa/crítica) | Paciente | Web e Android | Prod | `extraction/pipeline.ts:27-43` |
| Alertas de valor alterado (job diário 08h, no máximo 1× a cada 3 dias) | Paciente | Web e Android | Prod | `jobs/healthNudges.ts:9-29` |
| Histórico, linha do tempo e gráficos de evolução (Recharts) | Paciente | Web e Android | Prod | `item.routes.ts:107,327`, `Evolution.tsx`, `TrendsChart.tsx` |
| Relatórios: PDF por exame, Preparar consulta, compartilhamento com PIN (12 h) | Paciente | Web e Android | Prod | `examPdf.ts`, `consulta.ts:10`, `app.ts:683-782` |
| Chat com IA (3 créditos por pergunta, fontes citadas) | Paciente | Web e Android | Prod | `chat.routes.ts:33-130`, `knowledge/guidelines/` |
| Dependentes: 3 grátis (4 perfis), até 10 no mensal | Paciente | Web e Android | Prod | `patient.routes.ts:70-100` |
| Compartilhamento com médico por escopo, revogável | Paciente | Web e Android | Prod | `doctor-share.routes.ts:64-144` |
| Teleconsulta (consentimento CFM 2.314/22, PIX, LiveKit) | Paciente e médico | Web e Android | Prod / Ambiente | `teleconsulta.routes.ts:94-204`, `billing.routes.ts:588`, `livekit.ts:19` |
| Portal do médico (CRM, brief, evolução, metas clínicas, SOAP, agenda) | Médico | Web | Prod | `doctor.routes.ts:754-2968` |
| Saúde Esportiva (maiores de 18 anos) | Paciente | Web e Android | Flag (ligada em 03/12/2026) | `sports.routes.ts:50-114`, `settings.ts:98` |
| Calculadoras públicas (doses, simulador hormonal) | Público | Web | Prod | `App.tsx` (`/calculadora-mounjaro`, `/simulador-hormonal`) |
| Health Connect: passos, calorias, distância, frequência cardíaca, exercício, composição corporal | Paciente | Android 8+ | Prod | `HealthBridge.kt:259-659`, `AndroidManifest.xml:22-41` |
| Acessibilidade: Libras (opt-in), texto ampliado, tema escuro, ditado e áudio | Paciente | Web e Android | Prod | `index.html:341`, `theme.ts:454`, `useVoiceInput.ts`, `ExamShow.tsx:406` |
| Privacidade: AES-256-GCM em campos sensíveis, PDFs fora do banco, exportação e exclusão | Paciente | Web e Android | Prod | `crypto.ts:17-46`, `data.routes.ts:33-113`, `auth.routes.ts:547` |
| QR de emergência público | Público | Web e Android | Prod | `emergency.routes.ts:23-52` |
| App Android na Google Play (`com.janocaminho.drexame`) | — | Android | Prod | `utils/playStore.ts:3-5` |

**Não confirmado e por isso ausente da página:** Apple Health / iOS (sem código), sono via Health Connect
(o bridge lê `SleepSessionRecord`, mas o manifest não declara a permissão), nota “5,0 na Google Play”
(não verificável pelo código), integração direta com Garmin/Google Fit/Samsung Health (o app só lê o Health Connect).

## 3. Valores lidos da API (não ficam fixos no código)

 Conferido em produção em 03/12/2026 (`GET /api/billing/plans` e `/api/public/config`) — diferem dos defaults do código:

| Item | Valor em produção |
|---|---|
| Bônus de boas-vindas (após o 1º exame lido) | 45 créditos |
| Plano mensal | R$ 29,90 (lista) · R$ 19,90 em condição Fundador · 300 créditos/mês |
| Pacotes avulsos | 30 por R$ 4,90 · 50 por R$ 9,90 · 140 por R$ 24,90 · 320 por R$ 49,90 |
| Resumo individual / consolidado / chat | 10 / 3 / 3 créditos |
| Envio de exame | 1º grátis · 1 crédito no plano grátis · 6 grátis por mês no mensal |
| Compartilhamento com médico | 0 créditos |

A landing renderiza esses valores a partir da resposta da API e **omite o número** quando a API não responde.

## 4. Principais mudanças

**Atualização de 04/12 (feedback do dono):** o showcase da teleconsulta voltou para a home e o celular ganhou o
acabamento “Consultório de Vidro” — superfícies translúcidas com aresta de luz (`dx-glass-surface`,
`dx-glass-pill`) sobre fundo atmosférico (`dx-landing-mesh`), definidos em `doctor-v2/tw.css`. No celular:
demonstração já na 1ª dobra, relógio e celular lado a lado, passos/recursos/planos em carrossel com snap,
painel e “paciente × médico” com barra segmentada, rodapé em 2 colunas (altura da página em 390 px: ~17.000 → ~13.700 px,
já somando as duas seções novas). Entrou a seção **Canetas e seringas (GLP-1)** com as peças reais da calculadora.
O vidro só em cartões de conteúdo (nunca atrás de número de exame: os painéis de dado seguem opacos).

- **Abertura:** H1 novo, CTA único ligado a `/registrar`, demonstração em 3 abas com o mesmo exame fictício.
- **Painel:** gráfico + tabela + resumo coerentes; status sempre com ícone + texto + cor; data do último resultado visível.
- **Relógio e celular:** imagem própria do relógio (`public/landing/smartwatch-studio.webp`, 47 KB) com anel,
  números e leitura de exame renderizados em React; apenas métricas confirmadas; plataforma identificada.
- **Planos:** 100% dinâmicos; página sem cartão, sem escala no card destacado.
- **SEO:** `index.html` alinhado ao título/descrição do servidor; `operatingSystem` corrigido para “Web, Android”;
  removido o `FAQPage` divergente fixo (fica só o injetado a partir de `FAQ_ITEMS`).
- **Acessibilidade:** alvos de toque ≥ 44 px, foco visível, link “pular para o conteúdo”, abas com setas do teclado.
- **Carga:** página pública na web abre sem o splash de abertura (`App.tsx`), conteúdo da abertura sem esperar gráficos.
- **Variante `?sports=1`** (QR de academias) preservada, com o cabeçalho e o CTA no novo padrão.
- **Removidos:** depoimentos ilustrativos, comparação com “IA genérica”, faixa de métricas, selos que viram,
  vídeo externo do hero e capturas fora da marca (`capa-ia.webp`, `app-exames.webp`, `app-dashboard-demo.webp`).
- **Corrigidos no caminho:** popup de e-mail ilegível no tema escuro, link de privacidade quebrado no FAQ,
  botão fechar do menu (28 px, “Close”) → 44 px, “Fechar”; banner do app não cobre mais o título.

## 5. Validação (03/12/2026)

Roteiro: `node e2e/qa-landing-redesign.mjs` (Playwright sobre o build de produção servido localmente, com a API pública simulada
pelos valores de produção) + testes unitários em `components/landing/LandingRedesign.test.tsx`.

| Verificação | Resultado |
|---|---|
| Typecheck do web (limpo, sem cache incremental) | 0 erros |
| Lint de hooks (`react-hooks/rules-of-hooks`) e linguagem vedada | passou |
| Build de produção (`vite build`) | passou |
| Testes unitários (landing + recência dos gráficos) | 22/22 |
| 360, 390, 768 e 1440 px — overflow horizontal, imagens quebradas, alvos < 44 px | 0 / 0 / 0 nos 4 tamanhos |
| Cabeçalho nunca cobre o título (com e sem o banner do app no Android) | header 65 px × H1 em 81 px; com banner, 124 px × 140 px |
| Tema escuro (390 e 1440) | topo, relógio e planos legíveis; popup de e-mail com cartão escuro |
| Contraste do CTA primário (branco sobre o gradiente) | 4,97:1 e 7,49:1 (antes 2,62:1 e 3,94:1) |
| Menu mobile | abre; fecha com Escape e com o botão “Fechar” (44 px) |
| Abas da demonstração, marcadores do painel, abas do FAQ | funcionam e mantêm os dados coerentes |
| CTA principal, login, médico, Play Store, link de privacidade | `/registrar`, `/entrar`, `/para-medicos`, `/entrar/medico`, URL oficial da Play, `/privacidade` |
| UTM de campanha | preservada em `signup_source` após navegar para o cadastro |
| Acessos diretos (`/landing`, `?sports=1`, `/como-funciona`, `/features`, `/faq`, calculadoras, `/para-medicos`, `/termos`…) | 11/11 sem erro |
| Revisão independente (agente `design-critic`) | “aprovado com ajustes”: 3 críticos e 6 altos, todos corrigidos e revalidados |

## 6. Pendências de confirmação (fora do código)

1. **LiveKit em produção** — a chamada por vídeo depende de `LIVEKIT_URL/API_KEY/SECRET`; sem isso a entrada cai em link externo.
2. **Permissão de sono no Health Connect** — adicionar `READ_SLEEP` ao manifest se a leitura de sono for desejada.
3. **Nota na Google Play** — exibir só após conferir a nota vigente.
4. **Política de privacidade** cita somente Z.ai, Firebase, Sentry e Mercado Pago; o serviço também usa Asaas/OpenPix, LiveKit e Groq.
5. **Termos de uso** (`pages/Terms.tsx`) ainda dizem “Meus Exames” e “Mercado Pago”.
6. **Imagem de prévia (`og:image`)** continua sendo `capa-ia.png`; trocar por uma imagem da nova abertura exige alterar `publicSeo.ts`.
7. **Link “Encontrar especialistas”** saiu do rodapé público (leva a uma rota que exige login).
8. Os dados da demonstração são um exemplo com data fixa (out/2026); a linha “hoje” aparece enquanto o intervalo cabe no eixo.
