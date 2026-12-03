// Plano de evolução (03/12/26) — preferências de interface da pessoa: atalhos fixados, cartões
// dispensados, ordem da Home, meta de treino e a lista "Para você".
//   GET   /api/preferences/home?patientId=  → HomePreferences (contrato em docs/design/2026-12-03-evolucao-contratos.md §1)
//   PATCH /api/preferences/home             → mesmo formato, com validação
// Tabela user_ui_prefs é NOVA: toda LEITURA tolera a tabela ausente em produção (P2021/P2022 →
// padrão) — a Home nunca cai por causa de preferência. ESCRITA com tabela ausente → 503 (o app
// segue com o padrão em silêncio). Cache em memória (LRU ~300 chaves, 10 min), invalidado no PATCH.
import { Router, type Response, type NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { sanitizePinned } from '@meus-exames/shared';
import { requireAuth, userPatientIds, AuthedRequest } from '../middleware/auth';
import { loadForYouSignals, rankForYou, suggestPinned, type ForYouItem } from '../utils/homePrefs';

const router = Router();
router.use(requireAuth);

export type HomeMode = 'adaptive' | 'classic';

export interface HomePreferences {
  homeMode: HomeMode;
  pinned: string[];
  hiddenCards: string[];
  workoutGoal: number | null;
  workoutPausedUntil: string | null;
  checklistDismissedAt: string | null;
  forYou: ForYouItem[];
  suggestedPinned: string[];
}

export const HIDDEN_CARDS_MAX = 30;
const HIDDEN_RE = /^[a-z0-9:-]{1,40}$/;
const WORKOUT_GOALS = [2, 3, 4, 5];

type PrefRow = { homeMode: string; pinned: unknown; hiddenCards: unknown; workoutGoal: number | null; workoutPausedUntil: Date | null; checklistDismissedAt: Date | null };
const ROW_SELECT = { homeMode: true, pinned: true, hiddenCards: true, workoutGoal: true, workoutPausedUntil: true, checklistDismissedAt: true } as const;

const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

const DEFAULTS: Omit<HomePreferences, 'forYou' | 'suggestedPinned'> = {
  homeMode: 'adaptive', pinned: [], hiddenCards: [], workoutGoal: null, workoutPausedUntil: null, checklistDismissedAt: null,
};

function rowToPrefs(row: PrefRow | null): Omit<HomePreferences, 'forYou' | 'suggestedPinned'> {
  if (!row) return { ...DEFAULTS };
  return {
    homeMode: row.homeMode === 'classic' ? 'classic' : 'adaptive',
    pinned: sanitizePinned(row.pinned),
    hiddenCards: listOf(row.hiddenCards).filter((k) => HIDDEN_RE.test(k)).slice(0, HIDDEN_CARDS_MAX),
    workoutGoal: row.workoutGoal != null && WORKOUT_GOALS.includes(row.workoutGoal) ? row.workoutGoal : null,
    workoutPausedUntil: row.workoutPausedUntil?.toISOString() ?? null,
    checklistDismissedAt: row.checklistDismissedAt?.toISOString() ?? null,
  };
}

// ── Cache LRU em memória (instância única do app; invalidado no PATCH) ─────────────────────────
const TTL_MS = 10 * 60_000;
const MAX_KEYS = 300;
const cache = new Map<string, { at: number; value: unknown }>();

function cacheGet<T>(key: string): T | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > TTL_MS) { cache.delete(key); return undefined; }
  cache.delete(key); // reaproveitar = volta pro fim (mais recente)
  cache.set(key, hit);
  return hit.value as T;
}
function cacheSet(key: string, value: unknown): void {
  if (cache.size >= MAX_KEYS) cache.delete(cache.keys().next().value as string);
  cache.set(key, { at: Date.now(), value });
}
const prefsKey = (userId: string) => `prefs:${userId}`;
const signalsKey = (userId: string, patientId: string) => `signals:${userId}:${patientId}`;

/** true quando o erro é "tabela/coluna ainda não existe em produção" (drift gate). */
export function isMissingSchema(e: unknown): boolean {
  const code = (e as { code?: string } | null)?.code;
  return code === 'P2021' || code === 'P2022';
}

async function readRow(userId: string): Promise<PrefRow | null> {
  const cached = cacheGet<PrefRow | null>(prefsKey(userId));
  if (cached !== undefined) return cached;
  let row: PrefRow | null;
  try {
    row = await prisma.userUiPreference.findUnique({ where: { userId }, select: ROW_SELECT });
  } catch (e) {
    if (!isMissingSchema(e)) throw e;
    row = null; // tabela ausente → padrão (a Home segue)
  }
  cacheSet(prefsKey(userId), row);
  return row;
}

/** patientId da query precisa ser paciente DO usuário; sem o parâmetro, o titular (ou o 1º). */
async function resolvePatientId(req: AuthedRequest): Promise<string | null> {
  const pids = await userPatientIds(req.userId!);
  const q = req.query.patientId;
  if (typeof q === 'string' && q) return pids.includes(q) ? q : null;
  return pids[0] ?? null;
}

async function buildResponse(userId: string, patientId: string): Promise<HomePreferences> {
  const prefs = rowToPrefs(await readRow(userId));
  let signals = cacheGet<Awaited<ReturnType<typeof loadForYouSignals>>>(signalsKey(userId, patientId));
  if (signals === undefined) {
    signals = await loadForYouSignals(userId, patientId);
    cacheSet(signalsKey(userId, patientId), signals);
  }
  const hidden = new Set(prefs.hiddenCards);
  const forYou = rankForYou(signals).filter((i) => !hidden.has(`for-you:${i.key}`));
  return { ...prefs, forYou, suggestedPinned: prefs.pinned.length ? [] : suggestPinned(signals) };
}

// ── Validação do PATCH: campo inválido → 400; o que não veio no corpo não muda. ────────────────
class ValidationError extends Error {}
function bad(msg: string): never { throw new ValidationError(msg); }

const isMissing = (v: unknown) => v === undefined;

function cleanHiddenCards(raw: unknown): string[] {
  if (raw === null) return [];
  if (!Array.isArray(raw)) bad('hiddenCards deve ser uma lista.');
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v === 'string' && HIDDEN_RE.test(v) && !out.includes(v) && out.length < HIDDEN_CARDS_MAX) out.push(v);
    else if (typeof v === 'string' && !HIDDEN_RE.test(v)) bad('hiddenCards tem chave inválida.');
  }
  return out;
}

function cleanHomeMode(raw: unknown): HomeMode {
  if (raw === 'adaptive' || raw === 'classic') return raw;
  return bad('homeMode inválido.');
}

function cleanWorkoutGoal(raw: unknown): number | null {
  if (raw === null) return null;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || !WORKOUT_GOALS.includes(raw)) return bad('workoutGoal deve ser 2, 3, 4 ou 5 (ou null).');
  return raw;
}

/** ISO (ou qualquer data parseável) → Date; null limpa. */
function cleanDate(raw: unknown, field: string): Date | null {
  if (raw === null) return null;
  if (typeof raw !== 'string' || !Number.isFinite(Date.parse(raw))) return bad(`${field} deve ser uma data ISO (ou null).`);
  return new Date(raw as string);
}

router.get('/home', async (req: AuthedRequest, res: Response, next: NextFunction) => {
  try {
    const patientId = await resolvePatientId(req);
    if (!patientId) { res.status(404).json({ error: 'Paciente não encontrado.' }); return; }
    res.json(await buildResponse(req.userId!, patientId));
  } catch (e) { next(e); }
});

router.patch('/home', async (req: AuthedRequest, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    type Fields = Partial<Pick<Prisma.UserUiPreferenceUncheckedCreateInput, 'pinned' | 'hiddenCards' | 'homeMode' | 'workoutGoal' | 'workoutPausedUntil' | 'checklistDismissedAt'>>;
    const data: Fields = {};
    if (!isMissing(b.pinned)) data.pinned = sanitizePinned(b.pinned);
    if (!isMissing(b.hiddenCards)) data.hiddenCards = cleanHiddenCards(b.hiddenCards);
    if (!isMissing(b.homeMode)) data.homeMode = cleanHomeMode(b.homeMode);
    if (!isMissing(b.workoutGoal)) data.workoutGoal = cleanWorkoutGoal(b.workoutGoal);
    if (!isMissing(b.workoutPausedUntil)) data.workoutPausedUntil = cleanDate(b.workoutPausedUntil, 'workoutPausedUntil');
    if (!isMissing(b.checklistDismissedAt)) data.checklistDismissedAt = cleanDate(b.checklistDismissedAt, 'checklistDismissedAt');

    const patientId = await resolvePatientId(req);
    if (!patientId) { res.status(404).json({ error: 'Paciente não encontrado.' }); return; }

    if (Object.keys(data).length) {
      const create: Prisma.UserUiPreferenceUncheckedCreateInput = { userId: req.userId!, ...data };
      try {
        await prisma.userUiPreference.upsert({ where: { userId: req.userId! }, create, update: data, select: { id: true } });
      } catch (e) {
        if (!isMissingSchema(e)) throw e;
        res.status(503).json({ code: 'PREFS_UNAVAILABLE', error: 'Preferências indisponíveis agora. Tente mais tarde.' });
        return;
      }
      cache.delete(prefsKey(req.userId!)); // a leitura seguinte já vê o valor novo
    }
    res.json(await buildResponse(req.userId!, patientId));
  } catch (e) {
    if (e instanceof ValidationError) { res.status(400).json({ error: e.message }); return; }
    next(e);
  }
});

export default router;
