# Onda 1 — segurança no chat e porta de entrada (02/12/2026)

Origem: pesquisa de mercado de dezembro + conversa com o dono. Ele autorizou com "manda bala" e
pediu worktree para não atrapalhar a outra IA. Regra dele para esta onda: **sem custo novo**.

| # | Mudança | Onde a pessoa vê |
|---|---|---|
| 1 | Rede de emergência nos chats | Tela do chat e chat da tela do exame |
| 2 | Retenção de 30 dias | Admin → Adoção de Funcionalidades |
| 3 | "Como a IA funciona aqui" | "?" no cabeçalho do chat, no "Análise de saúde" e no título do resumo |
| 4 | Adicionar ao calendário | Lembretes (ícone) e consultas registradas (menu) |
| 5 | Compartilhar → Meus Exames | Folha de compartilhar do Android (PDF e imagem) |

## 1. Rede de emergência nos chats

**Problema.** As regras da IA (`HEALTH_SYSTEM`) mandam "não alarme" e nunca dizer que algo é grave,
e não havia exceção para emergência. Quem escrevia "estou com dor no peito" recebia só o que o modelo
decidisse.

**Decisão.** O aviso de socorro não depende da IA:

- `packages/shared/src/emergency.ts` — `detectEmergency()` (frases de sintoma grave e de crise,
  padrões sem acento), `emergencyGuidance()` (texto fixo). Uma implementação só, usada pelo
  servidor e pelo app.
- **Servidor** (`analysis/chat.ts`, `routes/chat.routes.ts`, `routes/analysis.routes.ts`): o aviso
  fixo é o primeiro evento e o primeiro texto da resposta; a IA responde depois dele, sob
  `emergencyRule()`. Turno de emergência pula o pré-roteador e o cache (responderiam sem o aviso),
  nunca é bloqueado por falta de crédito, e termina limpo se a IA falhar (sem evento de erro, que
  faria a tela desfazer a mensagem). A marca fica gravada no turno (`structured.emergency`).
- **App** (`components/chat/EmergencyAlert.tsx`, `pages/Chat.tsx`, `resources/Exams/ExamShow.tsx`):
  a detecção roda no ato do envio, então o cartão aparece sem esperar a rede e continua na tela se
  o servidor não responder. O aviso fixo do começo da resposta fica escondido (já é o cartão).

**Tom.** Condicional ("se isso está acontecendo com você agora"): a mesma frase pode ser uma
pergunta sobre outra pessoa ou sobre o que já passou. Aceita-se falso positivo — o texto é
condicional e custa uma linha; falso negativo custa uma vida. Crise usa o mesmo recurso da tela de
saúde mental (CVV 188), em teal: presença, não pânico. Quando os dois vêm juntos, o cartão do SAMU
vem antes.

**Compatibilidade.** App antigo recebe o texto do aviso no começo da resposta (servidor entrega).
App novo com servidor antigo mostra o cartão pela detecção local.

## 2. Retenção de 30 dias

O admin já media quem voltou no dia +1 e na 1ª semana (cadastros dos últimos 30 dias). Novo:
`presence.d30` — cadastros com **31 a 180 dias** (a janela do mês já fechou), login entre 24h e 31
dias depois do cadastro. Mesma fonte dos outros dois (`audit_logs`, `LOGIN_SUCCESS`).

## 3. "Como a IA funciona aqui"

O app já dizia "resumo educativo — não substitui o médico" nas telas de leitura. O que faltava era
explicar o que a IA faz e o que não faz: `WhatIsThis` ganhou o tópico `ia`.

## 4. Adicionar ao calendário

Extra ao aviso que o app já manda (notificação + e-mail): a pessoa toca uma vez e o celular avisa
sozinho, mesmo com o app fechado, desinstalado ou com a notificação dele desligada.

| Onde | Caminho |
|---|---|
| APK Android | Ponte nativa `window.DxCalendar` (`SystemBridges.kt`): abre o app de agenda do aparelho com o evento pronto |
| Navegador do Android | Link do Google Agenda (o Chrome não importa `.ics` tocando no arquivo) |
| iPhone e desktop | Arquivo `.ics` |

**Por que ponte própria e não um plugin de calendário:** o projeto já usa bridges Kotlin/Java
injetados no WebView (`DxBiometrics`, `DxHealth`); a ponte tem ~40 linhas (`ACTION_INSERT`), não
pede permissão de agenda, não adiciona dependência e o `npm ci` desta máquina leva 1 hora. O
Android 11+ só enxerga atividades de outros apps com o intent declarado em `<queries>` — sem isso
`resolveActivity()` devolve `null` e o botão cairia sempre no plano B.

**Privacidade.** A agenda pode sincronizar com a conta da pessoa: entram só o que ela escreveu
(título do lembrete) ou médico, especialidade e local (consulta). Motivo da consulta, notas privadas
e resultado de exame ficam fora.

## 5. Compartilhar → Meus Exames

Quem recebia o PDF no WhatsApp tinha que baixar, abrir o app e achar o arquivo em "Arquivos".

- **Manifest:** `SEND` e `SEND_MULTIPLE` de `application/pdf` e `image/*`. Texto puro, links e
  outros tipos não mostram o app na folha.
- **Nativo** (`ShareBridge` em `SystemBridges.kt`): copia o arquivo para a pasta privada do app e
  anota em `SharedPreferences`; a página **puxa** (`window.DxShare.takePending()`), porque na
  partida fria o WebView ainda nem existe quando o intent chega.
- **App** (`utils/shareTarget.ts`): o arquivo vira `File` lido pelo endereço local do Capacitor
  (`convertFileSrc`, sem base64 pela ponte) e entra no mesmo handoff do arrastar-e-soltar do painel
  (`utils/examHandoff.ts`). Nada é enviado sozinho: a pessoa revisa e toca em enviar; o aviso
  pré-envio (foto, primeiro PDF, nome de pedido/receita) passa a valer também para esse caminho.

## 6. Chat da tela do exame passa a cobrar (autorizado pelo dono em 02/12)

**Problema.** O chat embutido da tela do exame (`POST /analyses/:id/chat`) mostrava "2 por pergunta",
mas a rota nunca debitou crédito: o chat saía de graça por ali e custava 2 pela tela do chat.

**Decisão.** Mesma regra do chat da tela inicial (`routes/chat.routes.ts`):

- débito atômico **antes** da chamada à IA (N perguntas paralelas não passam no mesmo saldo);
- IA com falha ou fora do ar → reembolso, com as linhas `ai_chat` e `ai_chat_refund` no extrato;
- sem saldo → `402 insufficient_credits`, e a tela já sabia tratar (sugere comprar créditos);
- emergência nunca é bloqueada: sem crédito sai o aviso fixo, sem débito.

Não há cache de resposta nesse chat (cada pergunta é nova), então toda pergunta cobrada é respondida.

## Limitações

- Os itens 4 e 5 são nativos: só dão para conferir em aparelho Android.
- iOS não recebe compartilhamento (exige uma Share Extension nativa) e usa o caminho de navegador
  para o calendário.
- A detecção é por lista de frases em português; cobre as urgências mais comuns, não todas.

## Testes

- Servidor: `src/analysis/emergency.test.ts`, `test/chat-emergency.test.ts`,
  `test/chat-emergency-stream.test.ts`, `test/admin-retention.test.ts`,
  `test/chat-resumo-creditos.test.ts`.
- Web: `utils/chatEmergency.test.ts`, `utils/addToCalendar.test.ts`, `utils/shareTarget.test.ts`,
  `components/chat/EmergencyAlert.test.tsx`.
- Conferência no navegador: `packages/web/e2e/qa-rede-emergencia.mjs`.
