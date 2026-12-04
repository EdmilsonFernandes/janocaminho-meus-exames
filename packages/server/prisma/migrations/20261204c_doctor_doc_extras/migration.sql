-- Documentos do médico — 2ª leva (04/12/26): assinatura digitalizada e múltiplos timbrados
-- (um por local de atendimento). ADITIVO e idempotente: só uma coluna nova, anulável — nada aqui
-- altera ou apaga dado existente. Banco sem a coluna continua servindo as funções de antes
-- (as rotas de doctorDocs detectam e respondem sem os campos novos).
ALTER TABLE "doctor_doc_settings" ADD COLUMN IF NOT EXISTS "extras" JSONB;
