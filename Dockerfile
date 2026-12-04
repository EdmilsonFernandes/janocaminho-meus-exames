# ---- Imagem única de produção: API (Express) + front (estático) ----
FROM node:20-bookworm-slim AS builder
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
COPY packages/shared/package.json packages/shared/
COPY packages/mobile/package.json packages/mobile/
# npm ci = EXATAMENTE o package-lock (determinístico; instala o lock inteiro, workspaces
# inclusos). npm install re-resolve e pode trazer versão diferente da local — suspeita do
# typecheck que passava local e quebrava só no Docker (30/09).
RUN npm ci
# Build info: carimba versão + commit git na imagem (vindo do CI via build-args).
# ENV persiste pros RUN abaixo — os scripts npm rodam o gerador automaticamente.
ARG BUILD_VERSION=
ARG BUILD_VERSION_CODE=
ARG BUILD_GIT_SHA=
ARG BUILD_GIT_SHORT_SHA=
ARG BUILD_GIT_BRANCH=
ARG BUILD_TIME_ISO=
ENV BUILD_VERSION=$BUILD_VERSION \
    BUILD_VERSION_CODE=$BUILD_VERSION_CODE \
    BUILD_GIT_SHA=$BUILD_GIT_SHA \
    BUILD_GIT_SHORT_SHA=$BUILD_GIT_SHORT_SHA \
    BUILD_GIT_BRANCH=$BUILD_GIT_BRANCH \
    BUILD_TIME_ISO=$BUILD_TIME_ISO
COPY . .
# gera build-info.ts/json (server + web) a partir dos ARGs/git/gradle (lê versionName do build.gradle)
RUN node scripts/generate-build-info.mjs
# gera o client Prisma ANTES do tsc (senão faltam os tipos @prisma/client no build)
RUN cd packages/server && npx prisma generate
# build do shared p/ JS (o runtime exige: imports de VALOR de @meus-exames/shared — ex.
# validateScreeningAnswers — não carregam src/index.ts num node sem tsx; types continuam
# vindos do src p/ o tsc do server ver TS)
RUN npm run build --workspace packages/shared
# build do servidor (tsc)
RUN npm run build --workspace packages/server
# typecheck do front (PEGA imports faltando como o Button antes de empacotar). No CI o job `checks` já faz o
# mesmo typecheck em paralelo e passa WEB_TYPECHECK=0 (-38 s no build); build local/avulso mantém o padrão 1.
ARG WEB_TYPECHECK=1
RUN if [ "$WEB_TYPECHECK" = "1" ]; then npm run typecheck --workspace packages/web; fi
# build do front em modo produção, no sub-caminho /minhasaude (API em /minhasaude/api)
ARG VITE_BASE=/minhasaude/
ARG VITE_API_URL=/minhasaude/api
ARG VITE_TELEMEDICINE_URL=
RUN VITE_BASE=$VITE_BASE VITE_API_URL=$VITE_API_URL VITE_TELEMEDICINE_URL=$VITE_TELEMEDICINE_URL npm run build --workspace packages/web

# ---- runtime enxuto ----
FROM node:20-bookworm-slim AS app
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates poppler-utils tesseract-ocr tesseract-ocr-por imagemagick tzdata && ln -fs /usr/share/zoneinfo/America/Sao_Paulo /etc/localtime && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
ENV TZ=America/Sao_Paulo
COPY package*.json ./
COPY packages/server/package.json packages/server/
COPY packages/shared/package.json packages/shared/
RUN npm install --omit=dev --workspaces --include-workspace-root
# JS compilado do shared (runtime resolve main=dist/index.js)
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/packages/server/dist ./packages/server/dist
COPY --from=builder /app/packages/server/prisma ./packages/server/prisma
# Base de diretrizes do chat e do resumo: lida em TEMPO DE EXECUÇÃO (não vai no dist). Sem esta linha o
# app sobe normal e responde sem fonte — foi o que aconteceu de 28/09 a 30/11/26. Só `guidelines/`: os
# cards de `sports/` são rascunho aguardando revisão médica e ficam fora até lá.
COPY --from=builder /app/packages/server/knowledge/guidelines ./packages/server/knowledge/guidelines
# Catálogo de medicamentos da receita do médico (CMED/ANVISA): também lido em tempo de execução.
COPY --from=builder /app/packages/server/knowledge/medicines ./packages/server/knowledge/medicines
COPY --from=builder /app/packages/server/node_modules/.prisma ./packages/server/node_modules/.prisma
COPY --from=builder /app/packages/web/dist ./packages/web/dist
EXPOSE 4001
# migra + sobe (tsc com rootDir '.' gera dist/src/index.js)
CMD ["sh", "-c", "cd packages/server && npx prisma migrate deploy && node dist/src/index.js"]
