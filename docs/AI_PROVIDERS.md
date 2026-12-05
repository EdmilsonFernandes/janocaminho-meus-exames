# Provedores de IA

> Revisado em 05/12/2026 a partir de packages/server/src/llm/ e do fluxo de extração.

## Configuração

A configuração persistida no banco, administrada pelo painel de IA, precede o fallback de ambiente. initLlm() carrega no boot e refreshLlm() aplica mudanças em runtime. Alterar apenas AI_PROVIDER pode não substituir o banco.

Adapters: Anthropic/Z.ai, OpenAI e Gemini. getModel() resolve o modelo configurado; não presumir GLM-4.6 fixo. Consulte ai-config.ts para resolução e preferências por operação.

Para Z.ai, usar ANTHROPIC_AUTH_TOKEN e ANTHROPIC_BASE_URL. Não introduzir chave Anthropic direta no fluxo do relay. Chaves ficam no servidor.

## Failover

FallbackProvider tenta provedores com chave configurada quando o erro é classificado como problema de provedor. Inclui cooldown do primário e tratamento de resposta vazia no caminho complete(). Erros de requisição não provocam troca indiscriminada.

O backup usa seu próprio modelo. No streaming, a troca ocorre antes da entrega do texto para evitar duplicação.

O adapter Anthropic envia thinking: { type: 'disabled' } para modelos glm-5*. Não generalizar restrições para todos os modelos. Extração solicita JSON e faz parsing/validação no código, sem garantia de structured output pelo relay.

## Exceções da extração

O fluxo principal envia texto de PDF/OCR. Há segunda opinião com adapter Gemini e leitura visual dupla de fotos difíceis em extraction/visionRead.ts. Nem toda chamada passa exclusivamente por getLlm().

As guardas do resumo alinham comparativos ao banco; não comprovam que a leitura original está correta. Conferência do documento continua necessária.

## Operação

Trocas devem considerar banco, ambiente, credenciais e modelos disponíveis. Após aplicar a mudança, verificar logs e uma operação real. Mudanças por ambiente exigem recriação do processo/container conforme o procedimento operacional e respeito à precedência do banco.

Não expor chaves em logs ou documentação. A disponibilidade efetiva de provedores não foi verificada nesta revisão.

## Fontes

- [Seleção e failover](../packages/server/src/llm/index.ts)
- [Configuração](../packages/server/src/llm/ai-config.ts)
- [Adapter Anthropic](../packages/server/src/llm/anthropic.ts)
- [Extração](../packages/server/src/extraction/claude.ts)
- [Leitura dupla](../packages/server/src/extraction/visionRead.ts)
