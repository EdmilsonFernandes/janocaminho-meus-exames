-- Linha do tempo de telas (30/11/26): UMA linha por tela aberta, com a hora de entrada e quanto
-- tempo a pessoa ficou nela. Alimenta a jornada "Usuário 360" do admin (ordem + tempo por tela),
-- que o screen_views (agregado por dia) não tem. Só o caminho da rota (ids viram ":id"), nunca
-- dado clínico. Sem FK (padrão paywall_hits): insert barato. Retenção 90 dias (job diário).
-- Aditiva e idempotente.
CREATE TABLE IF NOT EXISTS "screen_events" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionId" VARCHAR(40) NOT NULL,
    "screen" VARCHAR(80) NOT NULL,
    "enteredAt" TIMESTAMP(3) NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "platform" VARCHAR(8),
    "appVersion" VARCHAR(16),

    CONSTRAINT "screen_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "screen_events_userId_enteredAt_idx" ON "screen_events"("userId", "enteredAt" DESC);
CREATE INDEX IF NOT EXISTS "screen_events_enteredAt_idx" ON "screen_events"("enteredAt");
