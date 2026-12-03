/**
 * GET /api/crossings?patientId= — cruzamentos exames × peso × composição × canetas × remédios ×
 * hábitos (frente CROSS, plano de evolução 03/12/26).
 *
 * Contrato (docs/design/2026-12-03-evolucao-contratos.md):
 *   { items: Crossing[]; generatedAt: string }   — ordenado atenção → positivo → info, máx 8.
 *
 * Regras 100% determinísticas (analysis/health-crossings.ts — custo de IA zero), linguagem de
 * coexistência temporal (nunca causa, nunca diagnóstico). Só pacientes do próprio usuário
 * (paciente de outro usuário → 404, sem vingar existência). Sem dado → items: [] (nunca
 * "parcial"). Nunca dá 500: falha de banco vira lista vazia — o cartão é opcional na Home e
 * não pode derrubar o dashboard. Cache em memória de 5 min por paciente (t2.micro).
 */
import { Router } from 'express';
import { requireAuth, userPatientIds, type AuthedRequest } from '../middleware/auth';
import { loadCrossings, type Crossing } from '../analysis/health-crossings';

const router = Router();
router.use(requireAuth);

const TTL_MS = 5 * 60_000;
const MAX_ENTRIES = 300;

interface CrossingsResult { items: Crossing[]; generatedAt: string }

const cache = new Map<string, { result: CrossingsResult; ts: number }>();
/** Builds em curso por paciente: 2 pedidos simultâneos a frio não calculam 2×. */
const inFlight = new Map<string, Promise<CrossingsResult>>();

/** Limpa o cache de um paciente — chame em mutações de exame/peso/remédio se quiser frescor imediato. */
export function invalidateCrossings(patientId: string): void {
  cache.delete(patientId);
}

async function compute(patientId: string): Promise<CrossingsResult> {
  const items = await loadCrossings(patientId);
  return { items, generatedAt: new Date().toISOString() };
}

async function getCached(patientId: string): Promise<CrossingsResult> {
  const hit = cache.get(patientId);
  if (hit && Date.now() - hit.ts < TTL_MS) {
    cache.delete(patientId); // volta pro fim = usado recentemente
    cache.set(patientId, hit);
    return hit.result;
  }
  const pending = inFlight.get(patientId);
  if (pending) return pending;
  const p = compute(patientId)
    .then((result) => {
      cache.set(patientId, { result, ts: Date.now() });
      while (cache.size > MAX_ENTRIES) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) break;
        cache.delete(oldest);
      }
      return result;
    })
    .finally(() => { inFlight.delete(patientId); });
  inFlight.set(patientId, p);
  return p;
}

router.get('/', async (req: AuthedRequest, res, next) => {
  try {
    const pids = await userPatientIds(req.userId!);
    const q = req.query.patientId;
    const pid = typeof q === 'string' && q ? (pids.includes(q) ? q : null) : pids[0] ?? null;
    if (!pid) { res.status(404).json({ error: 'Paciente não encontrado.' }); return; }
    try {
      const { items, generatedAt } = await getCached(pid);
      res.json({ items, generatedAt });
    } catch (e) {
      // regra/DB falhou: lista vazia (o cartão some; nada de 500 na Home por causa dele)
      console.warn('[crossings] falha ao calcular cruzamentos:', (e as Error)?.message ?? e);
      res.json({ items: [], generatedAt: new Date().toISOString() });
    }
  } catch (e) { next(e); }
});

export default router;
