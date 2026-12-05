# Entrada do Codex — Meus Exames

Este projeto usa o mesmo protocolo de continuidade para Codex e Claude.

1. Leia [protocolo compartilhado](docs/AI_WORKFLOW.md).
2. Leia [índice de trabalho](docs/work/README.md) e o registro relacionado ao pedido.
3. Leia [estado do produto](docs/PROJECT_STATE.md) e as regras em [CLAUDE.md](CLAUDE.md). Imports `@` do Claude não são leitura automática no Codex: abra os arquivos relevantes explicitamente.
4. Confira branch, HEAD, status e diff antes de editar. Registros de sessão não substituem o estado real do Git.
5. Atualize o registro da tarefa a cada marco e antes de encerrar; atualize os documentos afetados junto da implementação.

Não sobrescreva mudanças de outro agente. Não faça commit/push sem autorização do usuário. Falta de uma ferramenta deve ser registrada, com fallback disponível; não presuma MCP conectado só porque um documento antigo diz que está.

O protocolo não autoriza iniciar agentes paralelos, publicar, acessar produção ou ampliar o pedido. Instruções do usuário e do ambiente têm precedência.
