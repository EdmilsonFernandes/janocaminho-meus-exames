-- Plano de evolução (03/12/26) — base de dados das 4 ondas. Tudo ADITIVO e idempotente:
-- colunas novas aceitam nulo (o código tolera a ausência), tabelas novas nascem com IF NOT EXISTS.
-- Nada aqui altera ou apaga dado existente.

-- 1) Preferências de interface: atalhos fixados, cartões dispensados, ordem da Home, meta de treino.
--    AUSÊNCIA da linha = padrões. Uma linha por usuário.
CREATE TABLE IF NOT EXISTS "user_ui_prefs" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "pinned" JSONB NOT NULL DEFAULT '[]',
    "hiddenCards" JSONB NOT NULL DEFAULT '[]',
    "homeMode" TEXT NOT NULL DEFAULT 'adaptive',
    "workoutGoal" INTEGER,
    "workoutPausedUntil" TIMESTAMP(3),
    "checklistDismissedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_ui_prefs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "user_ui_prefs_userId_key" ON "user_ui_prefs"("userId");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_ui_prefs_userId_fkey') THEN
        ALTER TABLE "user_ui_prefs"
        ADD CONSTRAINT "user_ui_prefs_userId_fkey"
        FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- 2) "Mostrar na consulta": link temporário e revogável da ficha de consulta somente leitura.
--    Guarda só o SHA-256 do token e o hash do PIN; cada abertura vira AuditLog.
CREATE TABLE IF NOT EXISTS "consult_links" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "pinHash" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "accessCount" INTEGER NOT NULL DEFAULT 0,
    "lastAccessAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consult_links_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "consult_links_tokenHash_key" ON "consult_links"("tokenHash");
CREATE INDEX IF NOT EXISTS "consult_links_patientId_createdAt_idx" ON "consult_links"("patientId", "createdAt");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'consult_links_patientId_fkey') THEN
        ALTER TABLE "consult_links"
        ADD CONSTRAINT "consult_links_patientId_fkey"
        FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- 3) Colunas novas (todas opcionais — o banco antigo continua válido durante o deploy).
--    measurements.meta: dado estruturado do check-in de treino.
--    notifications.openedAt: quando a pessoa ABRIU o aviso (origem do retorno).
--    doctors.inviteCode: QR permanente do médico (o paciente escolhe o que compartilhar).
ALTER TABLE "measurements"   ADD COLUMN IF NOT EXISTS "meta" JSONB;
ALTER TABLE "notifications"  ADD COLUMN IF NOT EXISTS "openedAt" TIMESTAMP(3);
ALTER TABLE "doctors"        ADD COLUMN IF NOT EXISTS "inviteCode" TEXT;
ALTER TABLE "exams"          ADD COLUMN IF NOT EXISTS "collectionTraining" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "doctors_inviteCode_key" ON "doctors"("inviteCode");
