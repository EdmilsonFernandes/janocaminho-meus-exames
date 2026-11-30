-- Desvio de documento que não é exame (30/11/26, pedido do dono): o documento original fica ANEXADO ao
-- que nasceu dele. Quem criou um lembrete a partir de um pedido de exame, cadastrou remédios a partir de
-- uma receita, registrou vacina a partir do comprovante ou lançou um gasto a partir da nota fiscal ganha
-- um botão "Ver documento" que abre o original.
-- Sem chave estrangeira de propósito (mesmo estilo de reminders.createdByDoctorId): exame apagado não
-- derruba o lembrete/remédio/vacina/gasto — só o botão deixa de abrir.
-- Aditiva e idempotente.
ALTER TABLE "reminders"   ADD COLUMN IF NOT EXISTS "sourceExamId" TEXT;
ALTER TABLE "medications" ADD COLUMN IF NOT EXISTS "sourceExamId" TEXT;
ALTER TABLE "vaccines"    ADD COLUMN IF NOT EXISTS "sourceExamId" TEXT;
ALTER TABLE "expenses"    ADD COLUMN IF NOT EXISTS "sourceExamId" TEXT;
