# Documentação e continuidade Claude/Codex

- Atualizado em: 05/12/2026 (America/Sao_Paulo; sessão atual)
- Agente: Codex
- Estado: implementação documental concluída; commit/push autorizados
- Workspace: C:/Users/esantos/Desktop/Exame Edmilson
- Branch e HEAD observado: main, b4e00995 (05/12/2026)

## Objetivo e autorização

O usuário pediu entendimento do projeto, atualização dos documentos e uma estrutura para Claude e Codex manterem documentação e retomarem trabalho entre sessões. Em seguida autorizou commit e push apenas desta parte documental. A consulta sobre Universal-Claude-Skills foi avaliação, sem instalação.

## Checkpoint

- Atualizados README, PRODUCT, PROJECT_STATE, AI_PROVIDERS, prompt-extraction e pontos das regras/arquitetura/ops referentes a extração, provedores e armazenamento.
- Criado docs/README.md com precedência documental e limites da revisão.
- Criados AGENTS.md e docs/AI_WORKFLOW.md como entrada Codex e protocolo compartilhado.
- CLAUDE.md, .claude/STARTUP.md e .claude/TASK_RULES.md apontam para o mesmo protocolo.
- Criados índice e modelo de checkpoint em docs/work/.

## Arquivos e mudanças preexistentes

Esta tarefa altera somente Markdown. O workspace já tinha muitas alterações de backend, frontend, schema, migrations, testes e bundle mobile, além de arquivos não rastreados. Não atribuir autoria nem incluí-los em commit desta tarefa. Reconsultar git status e diff antes de qualquer staging.

## Decisões e evidências

- Checkpoint por tarefa evita um arquivo global de estado sobrescrito por várias sessões.
- Documentação central descreve código local, sem presumir deploy ou configuração ativa.
- Extração principal por texto/OCR e fallback visual específico: packages/server/src/extraction/pipeline.ts e visionRead.ts.
- IA configurável e failover: packages/server/src/llm/index.ts e ai-config.ts.
- Proteção de PII observada: AES-256-GCM em packages/server/src/utils/crypto.ts.
- O protocolo orienta o agente; nenhum hook automático foi instalado. Atualizações durante a tarefa limitam perda de contexto em interrupções.

## Validação

- Revisão anterior: links dos documentos centrais verificados e git diff --check restrito a Markdown passou.
- Revisão do protocolo: links locais dos arquivos criados/alterados e diff Markdown verificados ao finalizar esta tarefa.
- Testes da aplicação e produção: não executados, pois esta tarefa é documental.
- A checagem geral anterior encontrou whitespace em bundle mobile preexistente; ele não foi alterado nesta tarefa.

## Impacto documental

Protocolo, entradas de Claude/Codex, índices, template e este checkpoint; guias centrais atualizados na mesma conversa. Guias extensos e auditorias históricas não foram integralmente revalidados.

## Pendências e próximo passo

Sem implementação pendente neste escopo. Commit/push autorizados para os documentos explicitamente selecionados. Não incluir mudanças de código preexistentes. Em nova tarefa, conferir o resultado no Git e abrir registro próprio a partir do TEMPLATE.

## Entrega

- Commit desta entrega: localizar por `git log -1 --format=oneline -- docs/AI_WORKFLOW.md`; este registro é preparado junto do commit, sem hash autorreferente.
- Push: verificar se o commit acima está contido em origin/main atualizado; a autorização não comprova envio. O resultado da execução será informado na conversa.
- Deploy/AAB: não realizado; esta tarefa não altera a aplicação.
