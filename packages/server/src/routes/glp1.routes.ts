/**
 * Canetas & Doses — tratamento guardado no servidor (02/12/26).
 *
 * Para quê: a simulação, o frasco/caneta ativo e as aplicações registradas ficavam só no
 * aparelho; trocar de celular apagava o histórico. Uma linha por paciente (glp1_treatments).
 *
 * Limites deliberados:
 *  - o servidor só GUARDA e DEVOLVE o cadastro da pessoa; não calcula nem sugere dose;
 *  - só o próprio paciente lê (nenhuma rota do médico expõe isto);
 *  - tudo passa por lista fechada e faixa plausível; campo estranho é descartado.
 */
import { Router } from 'express';
import { prisma } from '../prisma';
import { requireAuth, AuthedRequest, userPatientIds } from '../middleware/auth';

const router = Router();
router.use(requireAuth);

const DRUGS = ['tirzepatida', 'semaglutida', 'retatrutida'] as const;
const MODES = ['pronta', 'po', 'caneta'] as const;
const PEN_FAMILIES = ['mounjaro', 'ozempic', 'wegovy'] as const;
const SITES = ['abd-e', 'abd-d', 'coxa-e', 'coxa-d', 'braco-e', 'braco-d'] as const;
const MAX_LOG = 300;
const DAY_MS = 86_400_000;

const num = (v: unknown, min: number, max: number): number | null => {
  const n = Number(v);
  return typeof v !== 'boolean' && v !== null && v !== '' && Number.isFinite(n) && n >= min && n <= max ? n : null;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | null => (list.includes(v as T) ? (v as T) : null);
const text = (v: unknown, max: number): string => String(v ?? '').replace(/[<>]/g, '').trim().slice(0, max);
const iso = (v: unknown, now: number): string | null => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  // até 5 anos atrás; 2 dias de folga à frente (fuso)
  return Number.isFinite(t) && t > now - 5 * 365 * DAY_MS && t < now + 2 * DAY_MS ? new Date(t).toISOString() : null;
};

/** Valida e normaliza o que o app manda. null = formato inválido. */
export function cleanTreatment(raw: unknown, now = Date.now()): { sim: Record<string, unknown>; protocol: Record<string, unknown> | null; log: Array<Record<string, unknown>>; savedAt: number } | null {
  const b = raw as { sim?: Record<string, unknown>; protocol?: Record<string, unknown> | null; log?: unknown; savedAt?: unknown } | null;
  if (!b || typeof b !== 'object' || !b.sim || typeof b.sim !== 'object') return null;
  const s = b.sim;
  const sim = {
    mode: oneOf(s.mode, MODES), drug: oneOf(s.drug, DRUGS),
    vialMg: num(s.vialMg, 0.1, 1000), vialMl: num(s.vialMl, 0.05, 50),
    powderMg: num(s.powderMg, 0.1, 1000), waterMl: num(s.waterMl, 0.05, 50),
    doseMg: num(s.doseMg, 0.01, 100),
    syringe: [100, 50, 30].includes(Number(s.syringe)) ? Number(s.syringe) : null,
    penFamily: oneOf(s.penFamily, PEN_FAMILIES), penId: /^[a-z]+-[\d.]+$/.test(String(s.penId ?? '')) ? String(s.penId).slice(0, 24) : null,
    penDose: num(s.penDose, 0.01, 100),
  };
  if (Object.values(sim).some((v) => v == null)) return null;
  // quanto pagou pelo frasco/caneta (opcional; 0 = não informou)
  (sim as Record<string, unknown>).price = num(s.price, 0, 100000) ?? 0;

  let protocol: Record<string, unknown> | null = null;
  if (b.protocol != null) {
    const p = b.protocol;
    const drug = oneOf(p.drug, DRUGS);
    const totalMg = num(p.totalMg, 0.1, 1000);
    const doseMg = num(p.doseMg, 0.01, 100);
    const startedAt = iso(p.startedAt, now);
    const stockSince = iso(p.stockSince, now);
    const label = text(p.label, 80);
    if (!drug || totalMg == null || doseMg == null || !startedAt || !stockSince || !label) return null;
    protocol = { label, drug, totalMg, doseMg, howTo: text(p.howTo, 80), startedAt, stockSince };
  }

  if (b.log != null && !Array.isArray(b.log)) return null;
  const log: Array<Record<string, unknown>> = [];
  for (const l of ((b.log as Array<Record<string, unknown>>) ?? []).slice(-MAX_LOG)) {
    const takenAt = iso(l?.takenAt, now);
    const mg = num(l?.mg, 0.01, 100);
    const site = oneOf(l?.site, SITES);
    if (!takenAt || mg == null || !site) return null;
    log.push({ id: text(l.id, 40) || String(log.length + 1), takenAt, mg, site });
  }
  return { sim, protocol, log, savedAt: num(b.savedAt, 0, now + 2 * DAY_MS) ?? now };
}

async function resolvePatient(req: AuthedRequest, raw: unknown): Promise<string | null> {
  const pids = await userPatientIds(req.userId!);
  if (typeof raw === 'string' && raw) return pids.includes(raw) ? raw : null;
  return pids[0] ?? null;
}

router.get('/', async (req: AuthedRequest, res, next) => {
  try {
    const pid = await resolvePatient(req, req.query.patientId);
    if (!pid) { res.status(404).json({ error: 'Paciente não encontrado.' }); return; }
    const row = await prisma.glp1Treatment.findUnique({ where: { patientId: pid }, select: { data: true, updatedAt: true } });
    res.json({ patientId: pid, data: row?.data ?? null, updatedAt: row?.updatedAt ?? null });
  } catch (e) { next(e); }
});

router.put('/', async (req: AuthedRequest, res, next) => {
  try {
    const pid = await resolvePatient(req, req.body?.patientId);
    if (!pid) { res.status(404).json({ error: 'Paciente não encontrado.' }); return; }
    const data = cleanTreatment(req.body?.data);
    if (!data) { res.status(400).json({ error: 'Dados inválidos.' }); return; }
    const row = await prisma.glp1Treatment.upsert({
      where: { patientId: pid },
      create: { patientId: pid, ownerId: req.userId!, data: data as object },
      update: { data: data as object },
      select: { updatedAt: true },
    });
    res.json({ patientId: pid, data, updatedAt: row.updatedAt });
  } catch (e) { next(e); }
});

export default router;
