# Usabilidade com nomes e desvio de documento que não é exame — 30/11/2026

> Pedido do dono: (1) estudar o que foi aberto no painel `/#/admin?tab=usabilidade`, os "19 que ninguém
> abriu", e mostrar **quem** abriu (nomes); (2) identificar quando a pessoa envia **pedido de exame ou
> receita** no lugar do resultado e dar um destino útil, sem impacto negativo. Aprovado com "manda bala".

## 1. Dados de produção (30/11, só leitura)

- Medição de telas desde 25/11. **13 pessoas medidas** (todas no app Android), 257 aberturas, 23 telas.
  Há 61 contas reais ativas em 30 dias → o estudo vê 21% (quem está em app antigo não mede).
- 1 pessoa abriu 21 telas (provavelmente o dono/time) → sugerir marcar `isTest`. Nenhuma das 13 tem plano pago.
- Mais abertas: Início 13, Enviar exame 10, Lista 9, Exame aberto 9, Chat 5 (7 aberturas), Consultas 4,
  Tendências 4, Panorama 2, Lembretes 2. **Planos: 0 de 13.**
- Os 19 "ninguém abriu": **5 não são telas do app** (marketing e rota antiga) → 14 de verdade; **11 estão a
  2 toques** (gaveta "Mais" + grupo fechado).
- Exames (90 dias): 151 enviados por 63 pessoas; 26 falharam (17%). 18 por documento errado (5 pedido de
  exame, 4 receita) e 8 ilegíveis. **Depois de 12 das 18 rejeições, a pessoa nunca mais enviou nada.**
- Correção de uma afirmação desta análise: não existe "aviso de falha" enviado à pessoa. O
  `NotificationService.examFailed` é o aviso interno para o canal do dono. A pessoa via o cartão vermelho na lista.

## 2. Usabilidade: quem abriu cada tela (`7dfcf876`, no ar)

- `GET /api/admin/screen-usage/people?days=`: por tela, quem abriu (id + nome, aberturas, última vez,
  app/web) e o resumo por pessoa. Só contas reais; teto de 300 pessoas e 60 por tela; abrir fica no
  AuditLog (`ADMIN_VIEW_SCREEN_PEOPLE`); devolve `activeReal` (contas reais ativas no período) para o aviso de amostra.
- Painel "Telas abertas": aviso de amostra no topo; coluna "Quem abriu"; lista de quem abriu a tela com
  atalho para a jornada (Usuário 360); mapa pessoas × telas; no celular a tabela vira um cartão por tela.
- "Ninguém abriu" sai por profundidade no menu (2 toques, 1 toque, sem entrada) e deixa de contar as 5
  páginas que não são do app. Caminho que não é tela (`/:id/:id/git/exams`) fica fora da tabela.
- Regras puras em `packages/web/src/pages/admin/screenLabels.ts` (testadas em `screenLabels.test.ts`).

## 3. Desvio: pedido de exame, receita e comprovante

### Fluxo
1. A identificação continua determinística e grátis, antes da IA (`classifyDoc`).
2. O documento vira `FAILED` **com `detourKind`** — em dois pontos do pipeline:
   - rejeição forte no pre-check (pedido sem nomes de exame conhecidos, receita, comprovante);
   - **guard de 0 itens** (`detourKindOf`): é onde a maioria dos pedidos cai, porque eles listam
     "Hemograma", "TSH" ou trazem "Paciente:" e passam no pre-check como se fossem laudo.
3. No app, o documento fica num grupo próprio e neutro ("Não é um exame, mas dá para aproveitar"), com o
   botão do destino: **Criar lembrete** ou **Cadastrar os remédios**.
4. `GET /api/exams/:id/detour` lê o arquivo guardado e devolve a lista (IA 1×, cache de 6 h no processo).
5. A pessoa confirma (pode desmarcar, escolher a data) → `POST /api/exams/:id/detour` grava:
   - pedido → **um** lembrete (`type 'exame'`) com os exames no texto; sem lista → lembrete genérico;
   - comprovante → lembrete da coleta, com preparo/jejum se escrito;
   - receita → um remédio por item confirmado, com a dose escrita.
6. `detourHandledAt` é marcado e o documento **sai da lista de exames** (o registro continua para
   auditoria e admin). "Não quero" → `POST /detour/dismiss`.

### Regras de dado (`packages/server/src/extraction/docDetour.ts`)
- Só entra na lista o nome com **respaldo no texto** do documento (palavra de 4+ letras, tolerante a acento).
- Nome do remédio **exatamente como escrito** (sem trocar por genérico); dose só se escrita; sem posologia.
- Data só em ISO e só se o documento disser; preparo só se escrito.
- IA fora do ar ou resposta sem JSON → lista vazia e a pessoa segue com o lembrete genérico.
- "Resultado vence pedido" continua: `classifyDoc` aceita laudo antes de qualquer regra de rejeição.

### Banco e servidor
- Migration aditiva `20261130b_exam_detour`: `exams.detourKind` e `exams.detourHandledAt`.
- Pipeline e lista toleram banco sem as colunas (fallback em erro `P2022`).
- `GET /api/exams` esconde `FAILED` com `detourHandledAt`.
- Rate limit: `/api/exams/:id/detour` na mesma cesta de IA do chat (`aiLimiter`).
- Aviso ao dono: "Documento desviado: pedido de exame" em tom neutro, em vez de "Exame falhou".
- Auditoria: `EXAM_DETOUR_APPLIED` e `EXAM_DETOUR_DISMISSED` (ator = o próprio usuário).
- Testes: `packages/server/test/exam-detour.test.ts` (classificação, lista sugerida, rotas).

### App (paciente)
- `packages/web/src/components/ExamDetour.tsx`: diálogo (folha inferior no celular) com a lista de caixas,
  data e preparo; estados de leitura, erro, salvo e "não quero".
- `ExamList.tsx`: grupo próprio, chip com o que o documento é, botão do destino; a falha comum segue igual.
- `ExamShow.tsx`: aviso neutro no lugar do alerta vermelho; sem o sheet de falha.
- Roteiro de navegador com API mockada: `QA_WWW=<build> node e2e/qa-desvio.mjs`.

### Fora desta entrega
- Cartão no admin com a medição do desvio (quantos vieram, quantos aceitaram, quantos enviaram o exame depois).
- Aviso antes do envio (nome do arquivo, dica na tela de enviar).
- Atestado, carteirinha, nota fiscal e os outros documentos seguem só como rejeição.
- Anexo do documento original no lembrete (hoje o lembrete guarda o texto, não o arquivo).
