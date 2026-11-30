-- Desvio de documento que não é exame (30/11/26, ideia do dono): quem envia pedido de exame, receita ou
-- comprovante de agendamento no lugar do resultado ganha um destino útil em vez de "falhou".
--   detourKind       → qual era o documento ('exam_order' | 'prescription' | 'booking_ticket')
--   detourHandledAt  → quando a pessoa cuidou dele (sai da lista de exames do dono)
-- Medido em 30/11: depois de 12 das 18 rejeições por documento errado, a pessoa nunca mais enviava nada.
-- Aditiva e idempotente.
ALTER TABLE "exams" ADD COLUMN IF NOT EXISTS "detourKind" TEXT;
ALTER TABLE "exams" ADD COLUMN IF NOT EXISTS "detourHandledAt" TIMESTAMP(3);
