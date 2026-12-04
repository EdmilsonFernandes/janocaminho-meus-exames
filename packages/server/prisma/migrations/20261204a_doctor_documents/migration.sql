-- Documentos do médico (04/12/26): papel timbrado, kits de exame, modelos de receita e os
-- documentos emitidos (pedido de exames / receita). Tudo ADITIVO e idempotente: só tabelas
-- novas, com IF NOT EXISTS. Nada aqui altera ou apaga dado existente.

CREATE TABLE IF NOT EXISTS "doctor_doc_settings" (
    "id" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "letterhead" JSONB,
    "examKits" JSONB,
    "rxTemplates" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "doctor_doc_settings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "doctor_doc_settings_doctorId_key" ON "doctor_doc_settings"("doctorId");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'doctor_doc_settings_doctorId_fkey') THEN
        ALTER TABLE "doctor_doc_settings"
        ADD CONSTRAINT "doctor_doc_settings_doctorId_fkey"
        FOREIGN KEY ("doctorId") REFERENCES "doctors"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS "doctor_documents" (
    "id" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "doctor_documents_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "doctor_documents_doctorId_patientId_createdAt_idx" ON "doctor_documents"("doctorId", "patientId", "createdAt");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'doctor_documents_doctorId_fkey') THEN
        ALTER TABLE "doctor_documents"
        ADD CONSTRAINT "doctor_documents_doctorId_fkey"
        FOREIGN KEY ("doctorId") REFERENCES "doctors"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'doctor_documents_patientId_fkey') THEN
        ALTER TABLE "doctor_documents"
        ADD CONSTRAINT "doctor_documents_patientId_fkey"
        FOREIGN KEY ("patientId") REFERENCES "patients"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
