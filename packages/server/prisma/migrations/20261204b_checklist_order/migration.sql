-- Pedido como unidade (04/12/26): cada item do plano de coleta sabe de qual pedido de exames veio.
-- ADITIVO e idempotente. Coluna aceita nulo (item avulso, criado fora de um pedido, continua valendo).

ALTER TABLE "collection_checklist_items" ADD COLUMN IF NOT EXISTS "orderId" TEXT;
CREATE INDEX IF NOT EXISTS "collection_checklist_items_orderId_idx" ON "collection_checklist_items"("orderId");

-- Itens criados pelos pedidos emitidos antes desta coluna: mesmo médico, mesmo paciente e criados
-- nos segundos seguintes ao pedido. Só preenche o que está vazio (rodar de novo não muda nada).
UPDATE "collection_checklist_items" c
SET "orderId" = d."id"
FROM "doctor_documents" d
WHERE c."orderId" IS NULL
  AND d."kind" = 'exam-order'
  AND c."patientId" = d."patientId"
  AND c."doctorId" = d."doctorId"
  AND c."createdAt" >= d."createdAt"
  AND c."createdAt" < d."createdAt" + interval '15 seconds';
