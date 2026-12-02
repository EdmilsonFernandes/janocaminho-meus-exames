-- Canetas & Doses (02/12/26): tratamento e aplicações de tirzepatida/semaglutida/retatrutida
-- guardados no servidor, uma linha por paciente (antes só no aparelho). Aditiva e idempotente.
CREATE TABLE IF NOT EXISTS "glp1_treatments" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "glp1_treatments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "glp1_treatments_patientId_key" ON "glp1_treatments"("patientId");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'glp1_treatments_patientId_fkey') THEN
        ALTER TABLE "glp1_treatments"
        ADD CONSTRAINT "glp1_treatments_patientId_fkey"
        FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
