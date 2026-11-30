import { prisma } from '../prisma';
import { createLogger } from '../utils/logger';

const log = createLogger('screen-events-retention');
const RETENTION_DAYS = 90;
const BATCH = 5000;

/** Retenção da linha do tempo de telas (screen_events): apaga o que tem mais de 90 dias, em
 *  lotes (não trava o t2.micro). O agregado screen_views fica para sempre. Roda 1x/dia. */
export async function purgeOldScreenEvents(now = Date.now()): Promise<number> {
  const cutoff = new Date(now - RETENTION_DAYS * 24 * 60 * 60 * 1000);
  let total = 0;
  for (let i = 0; i < 50; i++) {
    const n = await prisma.$executeRaw`
      DELETE FROM screen_events WHERE id IN (
        SELECT id FROM screen_events WHERE "enteredAt" < ${cutoff} LIMIT ${BATCH})`;
    total += n;
    if (n < BATCH) break;
  }
  return total;
}

export function startScreenEventsRetentionJob(): void {
  const run = async () => {
    try {
      const n = await purgeOldScreenEvents();
      if (n > 0) log.info('screen_events antigos removidos', { count: n });
    } catch (e: any) {
      log.warn('falha ao limpar screen_events', { msg: e?.message }); // tabela não migrada: ignora
    }
  };
  setInterval(run, 24 * 60 * 60 * 1000);
  setTimeout(run, 7 * 60_000);
}
