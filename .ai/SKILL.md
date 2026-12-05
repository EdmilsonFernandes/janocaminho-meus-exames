---
name: meus-exames-dev
description: Regras, convenções, gotchas e procedimentos do projeto Meus Exames (React-admin + Capacitor + Express + Prisma + GLM). Use ao tocar qualquer parte do código, buildar, deployar ou debugar.
---

> Revisão documental de 05/12/2026: comportamento atual e limites de evidência em docs/PROJECT_STATE.md; configuração de IA em docs/AI_PROVIDERS.md. Base: código local, não homologação de produção.

# Meus Exames — Skill de Desenvolvimento

## Stack (NÃO MUDAR SEM PENSAR)
| Componente | Versão/Config | Por quê |
|---|---|---|
| Node | 20 | Lock do ambiente |
| Prisma | 6 (não 7) | Compatibilidade Node 20 |
| Capacitor | 7 (não 8) | core@8 quebra build; android@7 |
| react-admin | 5.14 | Bundles MUI próprio |
| @mui/material | ^7 (não 9) | Duplicate copy + type errors em 9 |
| Vite | 8 (rolldown) | `codeSplitting` (não `manualChunks`) |
| IA | GLM-4.6 via relay Z.ai (padrão); trocável p/ OpenAI/Gemini | Camada `llm/` (anti-dependência): `AI_PROVIDER=anthropic\|openai\|gemini` + chave do provider escolhido. Padrão: `ANTHROPIC_AUTH_TOKEN` + `ANTHROPIC_BASE_URL=https://api.z.ai/api/anthropic` (model `glm-4.6`). NUNCA `ANTHROPIC_API_KEY` real; não depender de structured output do relay; o adapter envia thinking disabled para glm-5*. Ver `docs/AI_PROVIDERS.md`. |
| Postgres | porta 5433 | janocaminho ocupa 5432 |
| Backend | porta 4001 | janocaminho ocupa 4000 |
| Extracao | pdftotext/OCR → texto → IA configurada | Texto/OCR como caminho principal; fallback visual duplo Gemini para fotos difíceis |

## Arquitetura (monorepo npm workspaces)
```
packages/
  server/   — Express 5 + Prisma 6 + PostgreSQL (API em /api)
  web/      — React 19 + react-admin 5 + MUI 7 + Vite 8 (SPA + Capacitor)
  mobile/   — Shell Capacitor 7 (embrulha web → APK/AAB)
  shared/   — Tipos compartilhados
```
- **API URL prod**: `https://janocaminho.com.br/minhasaude/api`
- **API URL dev**: `http://localhost:4001/api`
- **API URL APK**: URL absoluta (capacitor://localhost não alcança relativas)
- **Docker**: imagem única (`ghcr.io/edmilsonfernandes/meus-exames-app`) = server + web estático

## Deploy (automático)
```
git push origin main
  → publish-ghcr.yml (GitHub Actions) — 3 frentes EM PARALELO (~5 min; antes eram ~18 em série):
      1. job `checks`: typecheck web + server + lint de linguagem vedada (falha em ~2 min)
      2. job `test` (4 fatias, `--shard=i/4`): vitest, cada fatia com o seu postgres efêmero
      3. job `build`: Docker build + push GHCR só com a tag do commit (`:<sha>`; build-args + labels de versão)
      4. job `publish` (needs 1+2+3, só na main): move o `:latest` para o commit — o GATE (falhou = não deploya)
  → deploy.yml (workflow_run):
      SSH EC2 → docker compose pull + up --force-recreate
      health-check curl /api/health
```
- **NÃO buildar na EC2** (t2.micro, pouca RAM). Só pull.
- **Concurrency**: push novo cancela build antigo (evita race no `:latest`).
- **Deploy só se publish success** (workflow_run.conclusion == 'success').

## Build APK/AAB (Capacitor)
```bash
cd packages/mobile
npm run sync          # build web (VITE_BASE './') + cap sync android
cd android
./gradlew bundleRelease   # AAB (Play Store)
./gradlew assembleDebug   # APK (sideload rápido p/ teste)
```
- **versionCode +1 SEMPRE** antes de AAB (Play Store rejeita duplicado). Editar `app/build.gradle`.
- **Release note OBRIGATÓRIA junto do AAB** (regra dono 21/11/26): o Play Console mostra "o que há de novo" ao usuário — sem texto, ele não sabe que ganhou feature. Limite: **500 caracteres por idioma** → ser MUITO objetivo. Formato: `• Feature (benefício em 5-8 palavras)` — máx 4-5 bullets, sem termo técnico, e SÓ o que está de fato no bundle (`www` buildado). Guardar em `packages/mobile/release-notes/<versionCode>.txt` e colar no Play Console (Nova versão → Notas da versão).
- **VITE_BASE './'** (relativa) — imune ao MSYS path-mangling (`/` → `/Program Files/Git/` no Windows). Diagnosticar: grep "Program Files" em www/index.html.
- **Push no APK**: precisa `google-services.json` + `VITE_PUSH_ENABLED=true`. Sem isso, `PushNotifications.register()` crasha o app nativo.
- **navigate(0)/location.reload()** CRASHA o APK (recarrega WebView). Usar `useRefresh()` do react-admin.
- **Offline-first**: `fetch-cache.ts` (em main.tsx) cacheia GET /api/ → serve cache quando offline.

## Validação OBRIGATÓRIA antes de commitar
| Tipo de mudança | Comando |
|---|---|
| Server (backend/rotas/schema) | `npx prisma generate && npx tsc --noEmit && npm test --workspace packages/server` |
| Web (frontend) | `npx tsc --noEmit` (vite build NÃO type-checka; CI pega e quebra deploy) |
| Schema | `prisma generate` + `DATABASE_URL=...test... prisma db push` + `npm test` |
| Mobile | `npm run sync` + testar no aparelho (APK debug) |

- **NUNCA** rodar `npx vitest` da raiz do repo (CWD vaza, pode truncar DB de dev). SEMPRE `npm test --workspace packages/server`.
- **DB de teste**: `meus_exames_test` (porta 5433). `test/setup.ts` seta `DATABASE_URL`. `prisma db push` sincroniza (NÃO `migrate dev` — migrations têm drift P3006).
- **Drift gate Prisma/prod**: se o código novo depende de campo/coluna nova do Prisma, confirmar que a coluna existe em `packages/server/prisma/migrations/` ou manter fallback compatível com banco antigo até a migration entrar em produção. Billing/admin financeiro são áreas críticas.
- **Prisma safe query rule**: em rotas prod sensíveis a drift, evitar `findMany/findFirst/findUnique` sem `select` quando o modelo tem colunas novas/opcionais que podem não estar no banco ainda.
- **Novo código = novos testes**: unit pra lógica pura, E2E (supertest) pra rotas, regressão pra bugs.

## Migrations — CUIDADO
- **Prod usa `prisma migrate deploy`** no boot do container (Dockerfile CMD).
- **Dev/Teste usa `prisma db push`** (direto schema→DB, sem migration files).
- **NUNCA misturar** `db push` em prod com `migrate deploy` → colunas duplicadas → P3009 → app cai (502).

## Postgres de PROD — realidade e reprovisionamento
- **NÃO existe `meus-exames-db` em prod**: o app usa o DB `meus_exames` DENTRO do **`janocaminho-postgres`** (compartilhado com EdEspeto, rede `janocaminho_default`). NUNCA recriar esse container sem avaliar blip nos dois apps; queries: `docker exec janocaminho-postgres psql -U meus_exames -d meus_exames`.
- **Hardening aplicado (auditoria 01/09/26)**: timeouts por DATABASE (`idle_in_transaction 60s`, `statement 30s`, `lock 10s`) + `pg_stat_statements` (preload via `ALTER SYSTEM` no volume). Tudo que vive DENTRO do banco morre num volume novo → **instalação do zero = rodar `scripts/db-hardening.sql` 1x** (o script tem os comandos completos, inclusive o passo de restart da instância).
- **Migrations aditivas** (ADD COLUMN): usar `IF NOT EXISTS` (idempotente — sobrevive a re-run/estado parcial).
- **Migration falhou em prod (P3009)**: `UPDATE _prisma_migrations SET finished_at=now() WHERE finished_at IS NULL;` (marca como aplicada) + restart container.

## SSH EC2 (Operações)
```bash
# Chave
cp projeto-pessoal/EdEspetoHub/medtrack-temp.pem /tmp/jano.pem && chmod 600 /tmp/jano.pem
ssh -i /tmp/jano.pem ec2-user@janocaminho.com.br

# Comandos úteis
docker logs meus-exames-app --tail 50 -f     # logs do app
docker exec janocaminho-postgres psql "$DBC" -c "..."  # query DB
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --force-recreate  # restart
```
- **fail2ban ativo**: se "Connection reset", esperar e tentar de novo (não brute-force).
- **NUNCA tocar `janocaminho-*` containers** (rodam EdEspeto).
- **DB URL**: `grep DATABASE_URL .env.prod | sed 's/?.*//'` (tira o schema param pro psql).
- **Schema do DB**: `public` (tabela `users` NÃO `User` — minúsculas via @@map).
- **Backup**: `scripts/pg-backup.sh` → S3 bucket `jnc-db-backups-prod-222984221398` (⚠️ nome COM sufixo de conta; validado 17/11/26: PITR WAL 5min + base diária + dumps 3h + data 2x/dia; lifecycle 14/30/60d). **Auditoria completa de custo/backup/espaço + runbook de re-avaliação**: `docs/AWS-AUDITORIA-2026-11-17.md` (cortou ~R$200/mês; UaiID dorme 23h-7h seg-sex via cron no EC2).

## Procedimentos de Emergência / Suporte

### Verificar versão deployada
```bash
curl -s https://janocaminho.com.br/minhasaude/api/health | grep -o '"versionLabel":"[^"]*"'
# → "versionLabel":"v2.2.7.97 (abc1234)" — confirma qual commit tá no ar
```

### Monitorar deploy (esperar landar)
```bash
# Watcher: polla /api/health até aparecer o commit novo
deadline=$((SECONDS+1200))
while [ $SECONDS -lt $deadline ]; do
  body=$(curl -sf -m 10 "https://janocaminho.com.br/minhasaude/api/health" 2>/dev/null || true)
  if echo "$body" | grep -q '<commit-hash>'; then echo "NO AR"; exit 0; fi
  sleep 25
done
```

### App fora do ar (502 Bad Gateway)
1. SSH: `docker ps -a --filter name=meus-exames-app` (status: Restarting?)
2. `docker logs meus-exames-app --tail 30` (erro de migration? crash?)
3. **Migration P3009**: `UPDATE _prisma_migrations SET finished_at=now() WHERE finished_at IS NULL;` + `docker compose up -d --force-recreate`.
4. Verificar: `curl http://localhost:4010/api/health`.

### Debug: Push não chega no device
1. Confirmar token: `SELECT token FROM device_tokens WHERE "userId" IN (SELECT id FROM users WHERE email='X');`
2. Teste manual FCM (do container):
```bash
docker exec -w /app/packages/server meus-exames-app node -e "
const admin=require('firebase-admin/app'); const msg=require('firebase-admin/messaging');
admin.initializeApp({credential:admin.cert('/app/keys/firebase-adminsdk.json')});
msg.getMessaging().send({token:'<TOKEN>',notification:{title:'TESTE',body:'Push OK'},android:{priority:'high'}})
  .then(r=>console.log('OK:',r)).catch(e=>console.log('ERRO:',e.code,e.message));
"
```
3. Se SEND OK mas device não recebe → **channel_id** custom no android config (remover).
4. Se SEND ERRO → token inválido (deletar da tabela) ou key errada (conferir project_id).

### Adicionar env var em produção (.env.prod)
```bash
ssh ... 'cd ~/meus-exames/janocaminho-meus-exames
  grep -q "^NOVA_VAR=" .env.prod || printf "\nNOVA_VAR=valor\n" >> .env.prod
  docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --force-recreate'
```

### Limpar dados errados (médicos duplicados, shares órfãos, etc.)
```bash
DBC=$(grep DATABASE_URL .env.prod | sed 's/?.*//')
# Deletar shares
docker exec janocaminho-postgres psql "$DBC" -c "DELETE FROM doctor_shares WHERE ...;"
# Deletar médicos pending sem shares
docker exec janocaminho-postgres psql "$DBC" -c "DELETE FROM doctors WHERE id IN (...) AND \"passwordHash\"='pending-invite';"
```

### Resetar senha de usuário (suporte)
```bash
# Gerar hash novo (no container):
docker exec -w /app/packages/server meus-exames-app node -e "
const b=require('bcryptjs'); console.log(b.hashSync('NOVA_SENHA',10));"
# Atualizar no banco:
docker exec janocaminho-postgres psql "$DBC" -c "UPDATE users SET \"passwordHash\"='<HASH>' WHERE email='X';"
```

### Conta demo para Google Play Review
- Email precisa ser **real** (mailbox existe) → senão bounce → não verifica → login bloqueado.
- Criar a mailbox (ou alias no Zoho) OU usar email real controlado.
- Verificar a conta (emailVerified=true) + senha conhecida.
- Subir as credenciais no Play Console → App access.

### Monitorar CI (sem gh CLI)
```bash
curl -s "https://api.github.com/repos/EdmilsonFernandes/janocaminho-meus-exames/actions/runs?per_page=3" | \
  node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{
    JSON.parse(s).workflow_runs.forEach(r=>console.log(r.head_sha.slice(0,7),r.status,r.conclusion||"—'));
  });'
```

## Gotchas Conhecidos
| Problema | Sintoma | Solução |
|---|---|---|
| **Push não chega** | FCM aceita mas device não exibe | Remover `channel_id: 'meus-exames'` do android config (canal inexistente → Android 8+ descarta) |
| **React #310 (hooks)** | Componente crasha ao carregar | Hook depois de early-return. Todos os hooks ANTES de qualquer `return`. |
| **APK tela branca** | WebView não carrega JS | `VITE_BASE './'` (não '/'). Grep "Program Files" em index.html. |
| **APK crash ao navegar** | `navigate(0)` ou `reload()` | Usar `useRefresh()` do react-admin (reload recarrega WebView = crash). |
| **Migration P3009** | Container restart loop, 502 | Marcar migration falhada como aplicada no `_prisma_migrations`. |
| **`@capacitor/core@8` warning** | cap sync avisa mismatch | Ignorar (cosmético). Runtime usa core@7.6.7 (web/node_modules). |
| **Google SSH (push reset)** | git push falha "Connection reset" | Retry (roteado por ssh.github.com:443 no ~/.ssh/config). |
| **consultacRM 100/mês** | Limite de buscas de CRM | Cacheia no banco (Doctor lookup persiste). Sem chave → manual. |
| **normalizeKey stripa acentos** | Regex não casa "MÉDICO" | Patterns SEM acento (MEDICO, ATENCAO, etc.). |

## Nginx da EC2 — gzip OBRIGATÓRIO (19/11/26, perf)
O nginx do HOST (não do container) atende os 2 apps. Sem o arquivo abaixo, os chunks JS
iam CRUS pro celular (2,98MB!) — perda de 73% no 1º acesso. **Sobrevive a deploys**
(deploy só recria o container do app), mas uma EC2 recriada do zero PRECISA reaplicar:
```bash
sudo tee /etc/nginx/conf.d/00-gzip.conf << 'EOF'
gzip on;
gzip_vary on;
gzip_min_length 1024;
gzip_comp_level 5;
gzip_types text/css text/javascript application/javascript application/json application/xml image/svg+xml font/woff2;
EOF
sudo nginx -t && sudo nginx -s reload
```
Verificar: `curl -sI -H "Accept-Encoding: gzip" https://drexame.janocaminho.com.br/assets/index-*.js | grep -i content-encoding`

## Email (Zoho SMTP)
- Host: `smtp.zoho.com:587`, User: `contato@janocaminho.com.br`
- Secure: false (STARTTLS). From: `Meus Exames <contato@janocaminho.com.br>`
- Funciona end-to-end (DNS válido). Rejeição é do destinatário, não da config.

## Push (Firebase FCM)
- **Server**: `firebase-adminsdk.json` em `/app/keys/` (volume mount no EC2). Init lazy.
- **Client**: `google-services.json` em `packages/mobile/android/app/`. `VITE_PUSH_ENABLED=true`.
- **Projeto Firebase**: `janocaminho-minhasaude` (mesmo project_id no server key + client).
- **NÃO usar channel_id custom** → canal padrão do Capacitor (senão Android 8+ descarta).

## Monetização (parametrizada no banco)
- AppSetting key=`creditCosts`: chat=2, summary=10, consolidated=20, extraction=0
- AppSetting key=`grants`: freeSignup=60, monthly=300
- AppSetting key=`shares`: soma dos escopos (exams+evolution+alerts+summary)
- AppSetting key=`uploadRules`: freeCost, premiumFreeQuota, premiumCost
- Admin edita live (painel admin) → sobrevive a restart.

## Local Dev (Docker)
- App na porta 4011, login `edmilson@exemplo.com` / `troque123`
- `docker compose -f docker-compose.local.yml up`
- Rebuild + testar E2E ANTES de pushar.

## Convenções de Código
- **CRM normalizado**: chave `${numero}-${UF}` (ex.: `116739-SP`). `normalizeCrmKey()` em `doctor.routes.ts`.
- **OTP**: `issueOtp(email)` / `verifyOtp(email, code)` — persistido em arquivo (`data/agent/otp-store.json`).
- **Build-info**: `scripts/generate-build-info.mjs` carimba versão+commit em cada build (dev/build/Docker). Gerado (gitignored). `/api/health` expõe `{ build: { version, commit, ... } }`.
- **Code splitting**: páginas pesadas com `lazy()` (Chat, DoctorPortal, Landing, Plans, Reminders).
- **TypeScript**: interfaces pros modelos (types/). Evitar `any` (refatorar quando encontrar).

## Fluxo de Trabalho Recomendado
1. **Estudar** o código relevante (ler antes de editar).
2. **Implementar** com typecheck + testes locais.
3. **Validar**: `tsc --noEmit` + `npm test --workspace packages/server`.
4. **Commit** com mensagem descritiva (scope: subject).
5. **Push** → deploy automático.
6. **Verificar deploy**: `/api/health` (commit hash bate).
7. **AAB se necessário** (mobile): bump versionCode + sync + gradlew.
