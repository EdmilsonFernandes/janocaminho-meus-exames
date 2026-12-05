# Meus Exames / Dr. Exame

Plataforma de acompanhamento de saúde para pacientes, famílias e médicos. Centraliza exames e histórico, explica resultados de forma educativa e apoia a preparação e continuidade das consultas.

> Revisado em 05/12/2026 com base no código local, incluindo alterações em andamento. Implementação não comprova publicação ou homologação.

## Funcionalidades

- Paciente e família: PDF/foto de exames, resultados, referências, evolução, panorama, relatórios e chat.
- Rotina: medicamentos, lembretes, medidas, diário, vacinas, despesas e cartão de emergência.
- Acompanhamentos: saúde esportiva, treino, composição corporal, radar hormonal e GLP-1.
- Área médica: compartilhamento autorizado, perguntas, notas, documentos, pedidos, checklist de coleta e teleconsulta.
- Administração: usuários, suporte, campanhas, métricas, planos, créditos, pagamentos e configuração da IA.

A proposta é educativa e de organização do cuidado; não substitui avaliação médica nem representa certificação clínica.

## Fluxo dos exames

PDF → texto com pdftotext; PDF sem texto e fotos → OCR. Fotos com OCR insuficiente podem recorrer a leitura dupla Gemini, com comparação dos resultados e indicação de incerteza. O texto é estruturado por IA, normalizado e persistido para alimentar o histórico.

As validações reduzem erros, mas não garantem exatidão. O documento original continua necessário para conferência.

## Arquitetura

| Pacote | Responsabilidade |
|---|---|
| packages/server | Node 20, Express 5, Prisma 6, PostgreSQL; API e jobs |
| packages/web | React 19, react-admin 5, MUI 7 e Vite 8 |
| packages/mobile | Shell Capacitor 7 e integrações nativas |
| packages/shared | Tipos e lógica compartilhada |

Backend local: 4001; PostgreSQL: 5433. IA configurável pelo banco, com fallback de ambiente e adapters Anthropic/Z.ai, OpenAI e Gemini. Arquivos em disco ou S3; chaves de integração ficam no servidor.

Planos, custos, quotas e métodos de pagamento dependem da configuração. PIX possui suporte a Mercado Pago, OpenPix e Asaas; presença do código não comprova ativação do provedor.

## Desenvolvimento e validação

Instale com `npm install`, copie os .env.example dos pacotes server/web para seus .env e configure banco, autenticação, criptografia e integrações necessárias.

```bash
npm run db:up
npm exec --workspace packages/server -- prisma generate
# Apenas banco local dedicado: conferir DATABASE_URL antes.
npm exec --workspace packages/server -- prisma db push
npm run dev
```

Em produção usar migrations versionadas e prisma migrate deploy, nunca db push.

```bash
npm run typecheck --workspace packages/server
npm run typecheck --workspace packages/web
npm test --workspace packages/server
npm test --workspace packages/web
```

Testes de servidor exigem banco de teste e setup do pacote. Nunca executar npx vitest solto na raiz. Build do Vite não substitui typecheck.

## Distribuição

Web/server: CI com gates de verificação, testes e build → GHCR → EC2. Android: npm run sync no pacote mobile e build Gradle; mudanças no bundle exigem novo aplicativo, incremento de versionCode e notas de versão.

## Documentação

- [Como Claude e Codex trabalham e retomam tarefas](docs/AI_WORKFLOW.md)
- [Checkpoints de trabalho](docs/work/README.md)

- [Produto](PRODUCT.md)
- [Estado atual e fontes no código](docs/PROJECT_STATE.md)
- [Índice e precedência documental](docs/README.md)
- [IA](docs/AI_PROVIDERS.md)
- [Extração](packages/docs/prompt-extraction.md)
- [Arquitetura](.claude/ARCHITECTURE.md)
- [Regras](CLAUDE.md)
- [Deploy](DEPLOY.md)
