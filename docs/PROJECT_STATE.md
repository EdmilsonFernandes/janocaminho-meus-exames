# Estado do projeto — Meus Exames / Dr. Exame

> Revisado em 05/12/2026 por inspeção do código local, incluindo mudanças em andamento. Não é inventário de produção nem resultado de homologação.

## Proposta

Centralizar o histórico de pacientes e famílias, tornar exames compreensíveis e conectar esse acompanhamento ao trabalho do médico. A continuidade inclui rotina, consultas e evolução longitudinal.

## Implementação observada

Caminhos relativos à raiz do repositório.

| Área | Capacidades | Fontes |
|---|---|---|
| Exames | Upload, extração, normalização, referências, falhas e reextração | packages/server/src/extraction/pipeline.ts |
| IA | Chat, resumo, comparativos, explicações e provedores configuráveis | packages/server/src/analysis/ e packages/server/src/llm/ |
| Família | Titular, dependentes e seleção de paciente | packages/server/prisma/schema.prisma e packages/web/src/patient-context.ts |
| Rotina | Medicamentos, medidas, diário, lembretes, vacinas, despesas | packages/server/src/app.ts |
| Acompanhamentos | Esporte, treino, composição corporal, radar hormonal, GLP-1 e cruzamentos | Rotas /api/sports, /api/workout, /api/body-composition, /api/hormone-doses, /api/glp1 e /api/crossings |
| Rede de cuidado | Médicos vinculados, especialistas, consultas registradas, links e emergência | packages/server/src/app.ts |
| Médico | Verificação, compartilhamento, notas, perguntas, documentos e pedidos | packages/server/src/routes/doctor.routes.ts e doctorDocs.routes.ts |
| Teleconsulta | Atendimento, fila, presença, transcrição e conciliação | packages/server/src/app.ts e index.ts |
| Financeiro | Planos, créditos, pagamentos, ledger, comissões e repasses | packages/server/prisma/schema.prisma e src/routes/billing.routes.ts |
| Admin | Usuários, suporte, campanhas, adoção, configuração de IA e custos | packages/server/src/routes/admin.routes.ts e src/utils/settings.ts |

Uma rota registrada comprova implementação, não funcionamento de ponta a ponta em produção.

## Fluxos transversais

- Exames: texto/OCR → estruturação → normalização → banco. Foto difícil pode usar leitura dupla Gemini.
- IA: configuração persistida precede ambiente; failover entre provedores configurados para erros elegíveis.
- Cobrança: regras carregadas do banco; PIX abstrai Mercado Pago, OpenPix e Asaas. Disponibilidade depende do ambiente.
- Continuidade: jobs de lembretes, campanhas, expiração, conciliação, ingestão por e-mail e recuperação de extrações.
- Dados: PostgreSQL via Prisma; arquivos em disco/S3; CPF/RG com AES-256-GCM na aplicação (src/utils/crypto.ts).

## Plataformas

Monorepo server/web/mobile/shared: Node 20, Express 5, Prisma 6, React 19, react-admin 5, MUI 7, Vite 8 e Capacitor 7. Deploy web/server via CI → GHCR → EC2. Android usa bundle empacotado e exige rebuild para atualizar a interface.

## Limites da evidência

- Implementado: presente no código local.
- Configurado: credenciais e flags habilitadas; não verificado nesta revisão.
- Homologado: exige testes da jornada.
- Publicado: exige conferir versão do servidor e aplicativo.
- Planejado: proposta sem confirmação no código.

Não foram executados testes nem acessada produção nesta revisão documental. Estudos e auditorias datados permanecem registros históricos.
