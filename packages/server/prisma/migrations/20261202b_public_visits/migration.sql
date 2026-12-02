-- Visitas das páginas públicas (02/12/26): quem chega sem login (landing, calculadora, simulador)
-- não aparecia em lugar nenhum do admin. UMA linha por visitante anônimo + página + dia.
-- "visitorId" é um código aleatório gerado no navegador; não guardamos IP, nome nem e-mail.
-- Sem FK: insert barato. Aditiva e idempotente.
CREATE TABLE IF NOT EXISTS "public_visits" (
    "id" TEXT NOT NULL,
    "visitorId" VARCHAR(40) NOT NULL,
    "page" VARCHAR(80) NOT NULL,
    "day" VARCHAR(10) NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 1,
    "source" VARCHAR(60),
    "firstAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "public_visits_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "public_visits_visitorId_page_day_key" ON "public_visits"("visitorId", "page", "day");
CREATE INDEX IF NOT EXISTS "public_visits_day_idx" ON "public_visits"("day");
CREATE INDEX IF NOT EXISTS "public_visits_page_day_idx" ON "public_visits"("page", "day");
