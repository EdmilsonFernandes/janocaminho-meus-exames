# IA que responde com fonte — estudo e caminho recomendado (30/11/2026)

> Pedido do dono: "depois estude isso, a melhor forma de implementar nossa ideia, me surpreenda".
> Tudo aqui saiu de código e de dados de produção (só leitura, só contagens — nenhum dado de paciente).

## Resumo

1. **A ideia já está construída no app e nunca rodou em produção.** Desde 28/09 o chat e o resumo têm
   "diretrizes de sociedades médicas com citação": 6 cartões curados, combinação com os analitos do exame,
   instrução de citar `[FONTE ANO]`, leitura determinística da citação e o rodapé "📚 Fontes" na tela.
2. **Zero fontes em produção.** 256 respostas de chat e 50 resumos desde então: nenhuma com fonte, nenhuma
   com citação no texto. Não é falha do modelo: **a imagem Docker não leva a pasta `knowledge/`**. Dentro do
   container ela não existe, então a base carrega vazia e o recurso se desliga sozinho, em silêncio.
3. **Com a pasta no lugar, funciona.** Prova local com o prompt real do chat: sem a diretriz o modelo diz
   "não posso dizer se é pré-diabetes"; com a diretriz ele responde pela faixa da SBD, cita `[SBD 2025]` e o
   rodapé recebe a fonte. Em 3 de 5 execuções com diretriz o modelo citou; as outras 2 voltaram cortadas
   (limite da chamada curta usada na prova, não do chat).
4. **O melhor caminho não é construir RAG novo.** É: (a) entregar a pasta e pôr uma trava para nunca mais
   sumir em silêncio; (b) fazer a fonte ser **determinística** (a que entrou no prompt), não depender de o
   modelo lembrar de citar; (c) crescer a base onde os dados mandam (hemograma, rins, fígado, urina).
5. **Vetores/embeddings e pgvector: não agora.** A base é pequena (dezenas de cartões, cada um com marcadores
   explícitos): casamento exato por marcador é mais barato, determinístico e auditável.

## 1. O que já existe

| Peça | Onde | Estado |
|---|---|---|
| Cartões de diretriz (colesterol, glicemia/HbA1c, TSH, vitamina D, ferro, pressão arterial) | `packages/server/knowledge/guidelines/*.md` | 6 arquivos, cada um com a nota "conteúdo educativo — dono deve revisar com médico antes de virar verdades em produção" |
| Conhecimento esportivo (8 cartões) | `packages/server/knowledge/sports/*.md` | idem |
| Combinação dos analitos do exame + pergunta com os cartões | `analysis/guidelines.ts` | testado (`guidelines.test.ts`) |
| Leitura da citação `[FONTE ANO]` na resposta | `guidelines.ts → extractSources` | determinística |
| Injeção no chat e no resumo | `routes/chat.routes.ts`, `analysis/health-summary.ts` | com chave geral (`guidelines.enabled`, ligada por padrão) |
| Rodapé "📚 Fontes" na tela | `pages/Chat.tsx` (evento `sources` do SSE) | pronto |

A análise que circulou ("não há busca em base de conhecimento no código") viajou por cima disto. Há três
bases curadas e um mecanismo de citação; o que falta é outra coisa.

## 2. Por que nunca apareceu

- `Dockerfile` (imagem final) copia só `dist`, `prisma`, `.prisma` e o build do web. **Não copia
  `packages/server/knowledge/`.**
- Conferido no container de produção em 30/11: `/app/packages/server/` tem `data, dist, node_modules,
  package.json, prisma`. Nada de `knowledge`.
- `loadAll()` procura a pasta em quatro caminhos, não acha, devolve `[]`. Daí "qualquer falha → bloco null,
  nada quebra": o app segue, o recurso some.

| Produção (desde 28/09) | Total | Com fonte | Com citação `[X 2024]` no texto |
|---|---|---|---|
| Chat | 256 | 0 | 0 |
| Resumo | 50 | 0 | 0 |

Alcance esperado se estivesse no ar: das 10 pessoas que usaram o chat desde 28/09, **7** têm exame com
analito coberto por um cartão.

## 3. Prova local (30/11, mesmo prompt do chat, GLM 4.6 pelo relay)

Pergunta: "minha glicose de jejum deu 108, isso é pré-diabetes?" (glicose 108, ref 70–99).

- **Sem diretriz (o que acontece hoje):** "…está levemente acima da faixa de referência (70–99). Não posso
  dizer se é pré-diabetes — essa classificação só o médico pode fazer…"
- **Com diretriz:** "…está acima da faixa de referência (70–99) e dentro da faixa que as diretrizes
  classificam como pré-diabetes (100–125 mg/dL) — um sinal de alerta para mudar hábitos, não diabetes
  **[SBD 2025]**. … A confirmação e conduta cabem ao seu médico…"
  Fontes extraídas: `SBD 2025` (tema glicemia-hba1c).

LDL 158 (4 execuções com diretriz): 2 citaram `[SBC 2024]`; 2 gastaram todo o limite de tokens em raciocínio
oculto e voltaram cortadas — é limite da chamada curta da prova (400 tokens, sem streaming), não do chat
(que usa streaming e limite de 1.400). É, sim, um lembrete de que a Fase 1 (fonte determinística) não pode
depender de o modelo terminar a frase. Sem diretriz: 0 citações, por construção.

## 4. Caminho recomendado

### Fase 0 — entregar a base e travar (meio dia)
- `Dockerfile`: copiar `packages/server/knowledge` para a imagem.
- **Trava para nunca mais sumir calada:** na subida, o servidor conta o que carregou e expõe em
  `/api/health` (`knowledge: { guidelines: 6, sports: 8 }`); em produção, base vazia vira aviso no log e no
  painel do admin. Teste que falha o build se a pasta sair da imagem.
- **Porta clínica:** os 6 cartões ainda não foram revisados por médico (é o próprio aviso dentro de cada
  arquivo). Recomendo entregar a pasta com as diretrizes **desligadas** em produção e ligar depois da
  revisão. A revisão é curta: 6 arquivos, cerca de 10 linhas cada.

### Fase 1 — fonte determinística (1 dia)
Hoje a fonte só aparece se o modelo escrever `[FONTE ANO]`. O servidor já sabe quais cartões entraram no
prompt. Passa a devolver essas fontes sempre que um cartão casar, como "Baseado em: Diretriz brasileira…
(SBC, 2024)", com um toque para ver os pontos usados. A promessa "o Dr. Exame cita a fonte" deixa de depender
do humor do modelo: de 0 para sempre que houver cartão.

### Fase 2 — crescer onde os dados mandam (1 semana, com revisão médica)
Pacientes com cada tema em exame lido (todos os tempos): hemograma e série branca **35**, glicemia **34**,
colesterol **28**, LDL **27**, TSH **25**, creatinina **25**, TGO/TGP **22**, urina **21**, HbA1c **19**.
Hoje há cartão para colesterol, glicemia, TSH (e três temas menores). Faltam os quatro maiores sem cartão:
**hemograma, função renal, transaminases e urina de rotina.** Nas perguntas do chat, os temas com cartão já
são os mais citados (colesterol 24, TSH 19, glicemia 17), o que confirma a escolha.

### Fase 3 — medir
Mostrar no admin "respostas com fonte" por funcionalidade (hoje `ai_usage_logs` grava tokens e custo como
zero: não se sabe quanto custa cada funcionalidade).

## 5. O que não fazer agora

- **pgvector no Postgres de produção:** o banco é compartilhado com o EdEspeto; extensão nova mexe no outro
  app. E não é preciso: a base tem dezenas de cartões com marcadores explícitos.
- **Embeddings para a base de diretrizes:** adiciona infra, custo por consulta e resultado variável para um
  problema que o casamento exato já resolve. Vale quando houver texto longo e sem marcador (bulas, diretrizes
  integrais, histórico de conversa). Nesse dia, embeddings do Gemini + busca em memória no servidor, como a
  análise sugeria — essa parte está certa.

## 6. Chat que lembra o histórico sem custar caro

Boa parte já existe: o contexto manda o valor mais recente de cada analito, a linha do tempo por analito, um
modo enxuto (sem todos os itens), cache de resposta por 7 dias e prompt caching. O que os números mostram:

| | Valor |
|---|---|
| Tokens de entrada por resposta de chat (60 dias, 23 medições) | média **9.951**, mediana **13.246** |
| Tokens de saída | média 235 |
| Tokens servidos do cache de prompt | **0** |
| Itens de exame de quem usa o chat (90 dias) | mediana 112, p90 **699** |
| Analitos distintos de quem usa o chat | mediana 57, p90 **135** |

O contexto custa cerca de 50 vezes a resposta, e o cache de prompt não está acertando. A alavanca real não é
vetorial: é **escolher o que entra**. Linha do tempo só dos analitos citados na pergunta e dos alterados no
último exame; o resto vira uma linha ("mais 40 analitos normais"). Dá para estimar a economia antes de mexer
(simulando o tamanho do bloco por paciente, sem chamar IA).

## 7. Passada de prompts

Há 13 pontos que chamam a IA. Por onde começar, na ordem de retorno:

1. **Medir primeiro:** gravar tokens e custo reais em `ai_usage_logs` (hoje zerados).
2. **Chat** (135 chamadas em 30 dias): contexto enxuto por pergunta (seção 6) + instrução de citação reforçada
   com um exemplo.
3. **Resumo** (21 chamadas, 27 s em média, 2 falhas): é a chamada mais lenta; merece um cronograma próprio.
4. Extração de exame: já é texto → JSON; revisar só quando houver reclamação.

## 8. Decisões do dono

1. Posso entregar a Fase 0 agora (pasta + trava) com as diretrizes **desligadas** em produção?
2. Quem revisa os 6 cartões (e os 4 novos da Fase 2): você, ou um médico de confiança?
3. A Fase 1 (fonte determinística) entra junto?
