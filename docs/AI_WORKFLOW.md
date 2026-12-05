# Trabalho e continuidade — Claude e Codex

## Objetivo

Permitir que outra sessão retome o trabalho com evidências, sem depender da memória privada do agente ou da conversa anterior. Este é o protocolo único; AGENTS.md e CLAUDE.md são portas de entrada.

As instruções orientam o agente, mas não garantem execução automática. Não há hook ou serviço de sincronização instalado por este documento. Uma interrupção abrupta pode perder tudo desde o último checkpoint; por isso registrar durante o trabalho.

## Início de sessão

1. Ler este protocolo e [índice de tarefas](work/README.md). Abrir o registro correspondente ao pedido; não retomar outras tarefas por conta própria.
2. Conferir `git branch --show-current`, `git rev-parse --short HEAD`, `git status --short` e diff dos arquivos do escopo. Identificar alterações preexistentes sem atribuir autoria por suposição.
3. Ler [PROJECT_STATE](PROJECT_STATE.md), [índice documental](README.md) e os documentos do módulo. Não ler todos os estudos e skills a cada sessão.
4. Consultar Graphify para localizar relações; confirmar no código. Usar Serena quando disponível. Se indisponíveis, registrar o motivo e usar rg/leitura direta. Não assumir estado de ferramentas herdado de outra conversa.
5. Resumir objetivo, limites, próximo passo e validação. Fazer o trabalho autorizado; pedir esclarecimento apenas quando faltar uma decisão necessária.

## Registro por tarefa

Para implementação, investigação extensa ou alteração documental, copiar [TEMPLATE](work/TEMPLATE.md) para `docs/work/AAAA-MM-DD-assunto-agente.md`. Usar sufixo único se houver colisão. Adicionar uma linha ao índice. Perguntas simples sem trabalho persistente não exigem registro.

Cada tarefa tem seu arquivo. Evitar um grande CURRENT.md sobrescrito por várias sessões. Antes de editar índice ou registro, reler seu conteúdo e incorporar alterações concorrentes. Worktree/branch e coordenação devem seguir o contexto autorizado; este protocolo não solicita delegação automática.

Registrar checkpoints após uma descoberta que muda o plano, alteração relevante, teste, bloqueio, commit ou deploy; e antes de pausa, passagem de contexto ou resposta final. Manter o topo curto e atual, sem transcrever toda a conversa.

## O que atualizar junto com o trabalho

| Mudança | Documento a revisar |
|---|---|
| Propósito, público ou limites do produto | PRODUCT.md |
| Funcionalidade, fluxo ou módulo | docs/PROJECT_STATE.md e guia do módulo |
| Configuração ou integração | Guia específico, como docs/AI_PROVIDERS.md |
| Arquitetura ou decisão duradoura | .claude/ARCHITECTURE.md e documento datado em docs/design/ |
| Operação, teste ou distribuição | Guia operacional correspondente e scripts citados |
| Progresso, pendência ou validação | Registro da tarefa em docs/work/ |

Se nenhum documento funcional mudou, escrever no registro: `Impacto documental: nenhum — motivo`. Não reescrever todos os documentos por uma correção pequena. Remover afirmações contraditórias do guia atual; preservar auditorias e decisões históricas, indicando qual documento as substitui.

Para decisões duradouras, seguir a convenção existente em docs/design/: contexto, decisão, alternativas, consequências, status e fontes. Não inventar a justificativa histórica de uma decisão só porque ela aparece no código.

## Evidência e conclusão

- Separar implementado localmente, validado, commitado, enviado e publicado. Cada estado exige evidência própria; um push não comprova deploy.
- Registrar comandos, resultado e escopo. Teste não executado deve constar como não executado, com motivo. Após mudar código testado, revalidar o que a mudança afeta.
- Documentação apenas: verificar links, coerência e diff. Não executar testes que alterem banco sem necessidade.
- Nunca registrar segredos, tokens, CPF, exames reais, dados pessoais ou dumps nos checkpoints. Usar referências de arquivo e exemplos sintéticos.
- Não usar `git add .` para incluir mudanças alheias. Commit/push só quando autorizado; informar explicitamente quando permanecer local.
- Antes de encerrar, atualizar registro e índice, listar pendências reais e deixar um próximo passo executável. Se concluído, dizer que não há implementação pendente; publicação pode continuar separadamente pendente.

## Retomada

O agente seguinte lê objetivo e checkpoint, compara branch/HEAD/diff e valida as premissas antes de continuar. Não repete checks ainda válidos sem necessidade e não confia em testes antigos após mudanças relevantes. Caso o registro não corresponda mais ao código, anotar a divergência e corrigir o registro com a evidência atual.

Documentos versionados só chegam a outra máquina depois de commit/push e sincronização. Até lá, continuidade vale apenas para quem tem acesso a este workspace.
