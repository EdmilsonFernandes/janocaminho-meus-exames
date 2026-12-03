# Plano de evolução (03/12/26) — contratos entre as frentes de trabalho

> Este documento é a fonte única dos **contratos compartilhados** pelas frentes que implementam o plano
> (`research-evolucao-2026-12/PLANO-EVOLUCAO-2026-12.md`). Cada frente tem arquivos próprios; onde duas
> frentes se encontram, o contrato está aqui. Mudou o contrato? Muda aqui primeiro.

## 0. Base já pronta (não re-fazer)

- **Schema** (`prisma/migrations/20261203a_evolucao_prefs/migration.sql`, já aplicada no banco local e nos bancos de teste):
  - tabela `user_ui_prefs` (`UserUiPreference`): `userId` único, `pinned` JSON, `hiddenCards` JSON, `homeMode`, `workoutGoal`, `workoutPausedUntil`, `checklistDismissedAt`.
  - tabela `consult_links` (`ConsultLink`): `tokenHash` único, `pinHash`, `expiresAt`, `revokedAt`, `accessCount`, `lastAccessAt`.
  - colunas: `measurements.meta` (JSON), `notifications.openedAt`, `doctors.inviteCode` (único), `exams.collectionTraining`.
- **Arquivos esqueleto já montados** em `app.ts`: `routes/preferences.routes.ts` (`/api/preferences`) e `routes/whats-new.routes.ts` (`/api/whats-new`).
- **Catálogo de telas**: `packages/shared/src/screenCatalog.ts` (rotas fixáveis, `sanitizePinned`, `MAX_PINNED_SCREENS = 4`) e `packages/web/src/utils/screenCatalog.ts` (nome, ajuda, apelidos de busca, ícone, `searchScreens`).
- **Drift gate**: toda leitura de tabela/coluna nova tolera a ausência em produção até a migration rodar (`try/catch` com código Prisma `P2021`/`P2022` → padrão). Nunca `db push` em produção.

## 1. Contratos de API

### `GET /api/preferences/home?patientId=<id>` (autenticada) — dono: frente HOME
```ts
interface HomePreferences {
  homeMode: 'adaptive' | 'classic';
  pinned: string[];            // rotas do catálogo compartilhado (máx 4)
  hiddenCards: string[];       // chaves de cartões dispensados na Home
  workoutGoal: number | null;  // 2–5 treinos/semana
  workoutPausedUntil: string | null;
  checklistDismissedAt: string | null;
  forYou: Array<{ key: string; route: string; title: string; reason: string; badge?: string; urgency: 'high' | 'normal' }>; // máx 6, já ordenado
  suggestedPinned: string[];   // até 4 rotas sugeridas para quem ainda não fixou nada
}
```
### `PATCH /api/preferences/home` — dono: frente HOME
Corpo com qualquer subconjunto de `{ pinned?, hiddenCards?, homeMode?, workoutGoal?, workoutPausedUntil?, checklistDismissedAt? }`.
Devolve o mesmo formato do GET. Validações: `pinned` passa por `sanitizePinned`; `hiddenCards` só
`^[a-z0-9:-]{1,40}$` (máx 30); `workoutGoal` é `null` ou inteiro 2–5; datas são ISO ou `null`.

### `GET /api/usage/my-shortcuts` (autenticada) — dono: frente HOME
```ts
{ top: Array<{ screen: string; views: number }>; recent: Array<{ screen: string; lastAt: string }> }
```
`top` = até 8 telas mais abertas nos últimos 30 dias (`screen_views`); `recent` = até 6 telas úteis mais
recentes (`screen_events`, 30 dias), sem `/`, login, admin e notificações.

### `GET /api/whats-new` (pública, cacheável) — dono: frente SRV
```ts
{ id: string; items: Array<{ title: string; body?: string; route?: string }> }
```
`id` muda quando o admin edita o conteúdo (o app mostra 1× por `id`). `items` vazia = não mostra nada.
`route` só entra se for caminho interno válido (`/...`), senão é descartado no servidor.

### `GET /api/exams/:id/cross-insights` (dono do exame) — dono: frente SRV
```ts
{ items: CrossInsightItem[] }   // tipo de analysis/cross-insights.ts
```
Rodam as 7 regras clínicas já existentes sobre os itens do exame. Nunca dá 500: sem dado → `items: []`.

### `POST /api/notifications/:id/opened` (dono da notificação) — dono: frente SRV
Marca `openedAt` (e `read`) da notificação aberta. Idempotente. Usado pelo app ao **abrir** um aviso
(toque no push, no sino, na faixa) — "marcar todas como lidas" continua sem mexer em `openedAt`.

### Demais rotas
Cada frente define e documenta as suas no próprio arquivo de rota (workout, crossings, consult-links,
medicação). Nenhuma frente edita rota de outra. Os contratos das frentes da 2ª leva estão abaixo.

### Check-in de treino — dono: frente FIT (montado em `/api/workout`)
```ts
// POST /api/workout/checkin  (dono do paciente)
// kind 'descanso' NÃO grava nada no servidor (só é lembrado no aparelho).
{ patientId: string; date?: string /* YYYY-MM-DD, hoje se vazio, nunca futuro */;
  kind: 'forca' | 'cardio' | 'esporte' | 'caminhada'; effort?: 'leve' | 'moderado' | 'pesado' | 'limite';
  minutes?: number /* 5–600 */; signals?: { sleep?: 'bom' | 'ruim'; pain?: 'muscular' | 'articular' | 'nenhuma' } }
// → grava Measurement { type: 'EXERCISE_MINUTES', value: minutes, unit: 'min', meta: { kind, effort, signals, source: 'checkin' } }
//   e devolve o resumo da semana (abaixo).
// DELETE /api/workout/checkin/:measurementId  → desfaz (só o dono)
// GET /api/workout/week?patientId=
interface WorkoutWeek {
  goal: number | null;            // treinos/semana (2–5); null = não acompanha
  done: number;                   // treinos na semana atual (segunda a domingo)
  paused: boolean;                // semana em pausa agora
  pausedUntil: string | null;     // "semana de pausa"
  weekStart: string;              // YYYY-MM-DD (segunda-feira da semana atual, SP)
  today: string;                  // YYYY-MM-DD (hoje, SP)
  days: { date: string; kind: string; effort: string | null; minutes: number; id: string; signals?: { sleep?: 'bom' | 'ruim'; pain?: 'muscular' | 'articular' | 'nenhuma' } }[];
  streakWeeks: number;            // semanas seguidas em que bateu a meta
  lastWorkoutAt: string | null;
}
```
Meta e pausa são gravadas em `PATCH /api/preferences/home` (`workoutGoal`, `workoutPausedUntil`).

### Cruzamentos exames × peso × hábitos — dono: frente CROSS (montado em `/api/crossings`)
```ts
// GET /api/crossings?patientId=
{ items: Crossing[]; generatedAt: string }
interface Crossing {
  id: string;                      // chave estável da regra (ex.: 'peso_glicemia')
  kind: string;                    // família da regra (ex.: 'peso', 'glp1', 'remedio', 'sono', 'treino')
  tone: 'positive' | 'attention' | 'info';
  title: string;                   // frase curta
  text: string;                    // 2–3 linhas, linguagem de coexistência temporal
  questionForDoctor: string;       // pergunta pronta para a consulta
  source?: { label: string };      // diretriz/estudo (sem link externo obrigatório)
  period: { from: string; to: string };   // das medições usadas
  facts: { label: string; value: string }[]; // os números mostrados, com unidade e data
}
```
Regras: determinísticas, com unidade e janela de tempo conferidas; bloqueadas para menores de 18
anos quando usam limiar de adulto, para exame com CPF divergente e paraPCR-us > 10 mg/L; `items`
vazio quando falta dado (nunca "parcial").

### Placar de saúde honesto — dono: frente SCORE
A **conta do número NÃO muda** (continua sendo "% de marcadores na faixa": alimentar conquistas,
comemorações e o histórico de quem já usa o app sem um estudo clínico por trás seria
irresponsável). O que entra:
- `scoreMood` no `CurrentHealthSummary` (função pura em `packages/shared`): o RÓTULO ganha trava — com
  marcador de prioridade `importante` (ou urgência) em aberto, nunca aparece rótulo de "ótimo".
- `pillars`: 4 barras transparentes (Exames · Coração · Corpo · Rotina), cada uma só com dado recente;
  sem dado = "sem dados" (nunca penaliza).

## 2. Contratos de componentes (web)

| Componente | Dono | Contrato |
|---|---|---|
| `components/dashboard/TodayMedsCard.tsx` | MEDS | `export default function TodayMedsCard(props: { compact?: boolean })`. Busca os próprios dados; devolve `null` quando não há remédio de uso contínuo para hoje. Marcar como tomado usa a API de lembretes já existente. |
| `components/dashboard/RedeemStrip.tsx` | SRV | `export default function RedeemStrip()` — faixa curta "Você tem +N créditos para resgatar" só quando há conquista resgatável; some sozinha após o resgate. |
| `components/dashboard/WorkoutCheckinCard.tsx` | FIT | `export default function WorkoutCheckinCard()` — check-in de treino em 3 toques; `null` para quem não acompanha treino. |
| `components/dashboard/CrossingsCard.tsx` | CROSS | `export default function CrossingsCard(props: { limit?: number })` — cruzamentos exames × peso × hábitos; `null` sem cruzamento. |
| `utils/screenCatalog.ts` | integrador | pronto (não editar sem combinar) |

Quem **monta** componente alheio na Home é a frente HOME (`DashboardV2.tsx`). Componente novo se
apresenta ao integrador com: arquivo, props, o que precisa no servidor e em que condições renderiza `null`.

## 3. Regras de acabamento (valem para toda frente)

- **Mobile primeiro:** 320/360/390/430 px sem rolagem horizontal; fonte do sistema até 140% sem cortar palavra.
- **Alvo de toque ≥ 44 px** em todo controle tocável (botão, chip clicável, aba, ícone). Visual pode
  continuar pequeno — a área de toque é que cresce.
- **ReUI** para tudo que for novo (`packages/web/src/components/reui`: `Frame`, `FramePanel`, `IconTile`,
  `Badge`, `Alert`, `SettingRow`, `CardCheckbox`, `CircleCheckboxRow`, `Timeline`, `ListEmpty`).
- **Profundidade:** borda sutil = conteúdo; sombra = só o que fluta; fundo tingido = só estado.
  No máximo dois níveis de caixa aninhada.
- **Tema claro e escuro** sempre (cores pelo tema, nunca fixas).
- **Saúde:** o app educa, não diagnostica; nunca sugere mudar remédio/dose; todo dado de saúde diz de
  quando é; urgência (SAMU 192 / CVV 188) sempre acima de qualquer cartão.
- **Textos:** pt-BR direto quando o arquivo em volta já é assim; `useTranslate` + `i18n.ts` (pt e en)
  quando o arquivo em volta já usa i18n.
- **Servidor:** regra determinística e testável em módulo próprio (`analysis/` ou `utils/`), rota fina.
  `select` explícito em tabela com coluna nova. Custo de IA zero nas regras.
