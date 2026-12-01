# IA que responde com fonte — estudo e implantação (30/11–01/12/2026)

> Pedido do dono (30/11): "estude a melhor forma de implementar nossa ideia, me surpreenda". Decisão (01/12):
> "tem que ter bastante fontes pra diversas perguntas de exames: se sim, manda bala".
> Tudo aqui saiu de código e de dados de produção (só leitura, só contagens — nenhum dado de paciente).

## Resumo

1. **A ideia já estava construída no app e nunca rodou em produção.** Desde 28/09 o chat e o resumo têm
  "diretrizes de sociedades médicas com citação": cartões curados, combinação com os analitos do exame,
  instrução de citar `[FONTE ANO]`, leitura determinística da citação e o rodapé "📚 Diretrizes de referência".
2. **Zero fontes em produção até 30/11.** 256 respostas de chat e 50 resumos: nenhuma com fonte. A causa é uma
  linha que faltava no `Dockerfile`: a imagem final não levava a pasta `knowledge/`.
3. **Feito em 01/12:**
  - a pasta `knowledge/guidelines` entra na imagem, e `/api/health` passa a dizer quantos cartões carregaram;
  - a base saiu de 6 para **17 cartões** (hemograma, rins, fígado, urina, eletrólitos, ácido úrico, insulina, B12/folato,
    hormônios, PCR/VHS, PSA, mais os 6 que já existiam);
  - **a fonte não depende mais de a IA lembrar de citar**: os cartões que entraram no prompt viram fonte da resposta;
  - os cartões entram por relevância (tema da pergunta > analito fora da faixa > analito presente), com teto de 6.
4. **Vetores, embeddings e pgvector: não.** A base é pequena e cada cartão tem marcadores explícitos — casamento
  exato é mais barato, determinístico e auditável.

## 1. O que já existia (e por que nunca apareceu)

| Peça | Onde | Estado em 30/11 |
|---|---|---|
| Cartões de diretriz | `packages/server/knowledge/guidelines/*.md` | 6 arquivos |
| Conhecimento esportivo (rascunho) | `packages/server/knowledge/sports/*.md` | 8 arquivos, "pendente revisão por médico" |
| Combinação dos analitos + pergunta com os cartões | `analysis/guidelines.ts` | testado |
| Leitura da citação `[FONTE ANO]` na resposta | `guidelines.ts → extractSources` | determinística |
| Injeção no chat e no resumo | `routes/chat.routes.ts`, `routes/analysis.routes.ts`, `analysis/health-summary.ts` | com chave geral `guidelines.enabled` |
| Rodapé de fontes na tela | `pages/Chat.tsx`, `ExamShow.tsx`, `HealthSummary.tsx`, `ConsolidatedReport.tsx` | pronto |

- `Dockerfile` (estágio final) copiava só `dist`, `prisma`, `.prisma` e o build do web.
- Conferido no container de produção em 30/11: `/app/packages/server/` tinha `data, dist, node_modules,
 package.json, prisma`. Nada de `knowledge`.
- `loadAll()` não achava a pasta, devolvia `[]`, o bloco ficava `null` e o app seguia normal: o recurso sumia
 em silêncio, por design ("qualquer falha → nada quebra").

| Produção (28/09 a 30/11) | Total | Com fonte | Com `[X 2024]` no texto |
|---|---|---|---|
| Chat | 256 | 0 | 0 |
| Resumo | 50 | 0 | 0 |

## 2. O que mudou (01/12)

### Entrega da base
- `Dockerfile`: `COPY --from=builder /app/packages/server/knowledge/guidelines ./packages/server/knowledge/guidelines`
 no estágio final. Só `guidelines/`: os cartões de `sports/` são rascunho aguardando revisão médica e
 ficam fora até lá.
- `/api/health` devolve `knowledge: { guidelines: 17 }`; na subida o servidor avisa no log se carregar 0.
- Teste `test/chat-sources.test.ts` falha se a linha sair do estágio final ou se `.dockerignore` excluir a pasta.

### Fonte determinística
- `guidelinesContext()` devolve `sources` (as citações que estão nos bullets dos cartões usados).
- `streamChat` recebe `baseSources` e junta com as citações que a IA escrever: o rodapé aparece sempre que um
 cartão foi usado. Vale para chat geral, chat do exame e resumo (simples e consolidado).
- O rodapé usa o rótulo que já existia ("Diretrizes de referência"): nenhum app precisa ser atualizado para ver.

### Base maior e com os nomes certos
- 11 cartões novos, escolhidos pelos exames mais comuns em produção:

| Cartão | Pacientes com o exame | Fonte principal |
|---|---|---|
| Hemograma | 35 | OMS 2011 |
| Função renal (creatinina, ureia, TFGe) | 25 | KDIGO 2024 |
| Fígado (TGO, TGP, GGT, fosfatase, bilirrubina) | 22 | AASLD 2023 |
| Urina (EAS) | 21 | EAU 2024, KDIGO 2024 |
| Hormônios (testosterona, estradiol, LH, FSH, SHBG, prolactina) | 16 | ES 2018, ES 2011, STRAW 2012 |
| Insulina / resistência | 17 | ADA 2025 |
| Vitamina B12 e folato | 16 | NEJM 2013 |
| Ácido úrico | 12 | ACR 2020 |
| PCR / VHS | 8 | AHA 2003 |
| PSA | 8 | ACS 2023 |
| Eletrólitos (sódio, potássio, magnésio) | 12 | ESE 2014 |

- Marcadores dos cartões antigos conferidos contra os nomes reais do banco (o de colesterol não casava
 "TRIGLICERIDEOS" nem "COLESTEROL VLDL"; o de ferro não casava "FERRO SERICO").
- Ordem de entrada: tema citado na pergunta primeiro, depois analito fora da faixa, depois o resto; no máximo
 6 cartões por resposta (quem tem muitos exames não despeja a base inteira no prompt).
- A impressão digital do cache de resposta passa a incluir os cartões que entraram: base nova ou cartão
 editado não serve resposta antiga.
- O exemplo de citação do prompt passa a ser a primeira fonte do cartão usado (antes era fixo "[SBD 2025]",
 o que induzia o modelo a citar uma fonte que não estava no contexto).

## 3. Prova local (30/11, mesmo prompt do chat, GLM 4.6 pelo relay)

Pergunta: "minha glicose de jejum deu 108, isso é pré-diabetes?" (glicose 108, ref 70–99).

- **Sem diretriz (o que acontecia em produção):** "…está levemente acima da faixa de referência (70–99). Não
 posso dizer se é pré-diabetes — essa classificação só o médico pode fazer…"
- **Com diretriz:** "…está acima da faixa de referência (70–99) e dentro da faixa que as diretrizes classificam
 como pré-diabetes (100–125 mg/dL) — um sinal de alerta para mudar hábitos, não diabetes **[SBD 2025]**. … A
 confirmação e conduta cabem ao seu médico…"

Em 3 de 5 execuções com diretriz o modelo citou a fonte no texto; as outras 2 voltaram cortadas (limite da
chamada curta usada na prova). É por isso que a fonte agora vem do servidor: não depende de o modelo terminar
a frase.

## 4. O que não foi feito (e por quê)

- **Cartões de `sports/`:** continuam fora da imagem. São rascunho ("pendente revisão por médico responsável") e
 tratam de hormônios e anabolizantes, assunto mais sensível. Entra quando houver revisão.
- **Revisão médica dos cartões:** pendente. O dono decidiu ligar antes dela. Cada arquivo lista as fontes no fim,
 para a revisão ser rápida. Desligar sem deploy: admin → configurações → `guidelines.enabled = 0`.
- **Vetores/embeddings, pgvector:** não. O Postgres de produção é compartilhado com o EdEspeto, e a base é
 pequena e marcada. Vale quando houver texto longo sem marcador (bulas, diretrizes integrais, histórico de
 conversa); nesse dia, embeddings do Gemini com busca em memória no servidor.
- **Medição de "respostas com fonte" no admin:** dá para ler direto no banco (`ai_analyses.structured.sources`).

## 5. Chat mais barato (próxima alavanca, não feita)

| Produção (60–90 dias) | Valor |
|---|---|
| Tokens de entrada por resposta de chat (23 medições) | média **9.951**, mediana **13.246** |
| Tokens de saída | média 235 |
| Tokens vindos do cache de prompt | **0** |
| Itens de exame de quem usa o chat | mediana 112, p90 **699** |

O contexto custa cerca de 50 vezes a resposta e o cache de prompt não acerta. A alavanca é escolher o que entra
(linha do tempo só dos analitos citados na pergunta e dos alterados), não vetores. Dá para estimar a economia
antes de mexer, simulando o tamanho do bloco por paciente sem chamar IA.

## 6. Passada de prompts

Há 13 pontos que chamam a IA. Ordem de retorno: (1) gravar tokens e custo reais em `ai_usage_logs` (hoje
zerados); (2) chat (135 chamadas em 30 dias); (3) resumo (21 chamadas, 27 s em média, 2 falhas).

## 7. Uso de IA em 30 dias (para referência)

CHAT 135 chamadas · SUMMARY 21 · CONSOLIDATED 12. Modelos no chat: glm-5.3 65, gemini-2.5-flash 36,
gemini-3.5-flash 16, gemini-3.5-flash-lite 13.
