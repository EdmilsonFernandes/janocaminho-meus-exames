/**
 * healthConnect — serviço do Activity Widget (Android Health Connect).
 *
 * O APK injeta `window.DxHealth` (HealthBridge.kt, padrão DxBiometrics). Toda chamada
 * async do nativo volta como CustomEvent `dx:health` com { type, requestId, ... } —
 * aqui viramos Promise. No navegador/desktop o bridge não existe e tudo degrada
 * graciosamente (null/false): o widget mostra o estado "disponível no app".
 */
import { API_URL, apiHeaders } from '../config';
import { normalizeDays, type ActivityDay } from '../utils/activityStats';

const EVENT = 'dx:health';
const TIMEOUT_MS = 20000;
/** Dono atual do vínculo Health Connect neste aparelho (Android concede permissão por APP, não por conta). */
export const HC_OWNER_KEY = 'dx-hc-owner-user-id';
export const HC_SWITCHED_KEY = 'dx-hc-account-switched';
export const HC_BACKFILL_PREFIX = 'dx-hc-backfill-v1:';

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const safeStorage = (): StorageLike | null => {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
};

/** ID da conta logada (lê localStorage.user.id com fallback no claim userId do JWT). */
export function getCurrentUserId(storage: StorageLike | null = safeStorage()): string | null {
  if (!storage) return null;
  try {
    const rawUser = storage.getItem('user');
    if (rawUser) {
      const parsed = JSON.parse(rawUser) as { id?: unknown };
      if (parsed?.id) return String(parsed.id);
    }
  } catch { /* fallback no JWT */ }
  try {
    const tok = storage.getItem('token') ?? '';
    const part = tok.split('.')[1];
    if (part) {
      const claims = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { userId?: unknown };
      if (claims?.userId) return String(claims.userId);
    }
  } catch { /* sem JWT legível */ }
  return null;
}

/** Vincula explicitamente o Health Connect deste aparelho à conta atualmente logada. */
export function bindHealthConnectToCurrentUser(storage: StorageLike | null = safeStorage()): string | null {
  const uid = getCurrentUserId(storage);
  if (!storage || !uid) return null;
  try {
    storage.setItem(HC_OWNER_KEY, uid);
    storage.removeItem(HC_SWITCHED_KEY);
  } catch { /* storage off */ }
  return uid;
}

/**
 * Chamado no logout, login em outra conta ou criação de conta nova.
 * Garante que uma 2ª conta no mesmo celular NUNCA herde nem sincronize as atividades do
 * Health Connect pertencentes ao dono anterior do aparelho.
 */
export function recordHealthAccountBoundary(
  opts: { prevUserId?: string | null; nextUserId?: string | null; isNewAccount?: boolean } = {},
  storage: StorageLike | null = safeStorage(),
  nativeGranted: boolean = hasHealthPermissions() || hasBodyPermissions(),
): void {
  if (!storage) return;
  try {
    const prevUid = opts.prevUserId ?? getCurrentUserId(storage);
    let owner = storage.getItem(HC_OWNER_KEY);
    // Se já havia permissão nativa no aparelho sem dono registrado, sela no dono anterior
    // (ou marcador genérico) para impedir vazamento para a próxima conta.
    if (!owner && nativeGranted) {
      if (opts.isNewAccount && (!prevUid || prevUid === opts.nextUserId)) {
        owner = '__previous_device_owner__';
        storage.setItem(HC_OWNER_KEY, owner);
      } else if (prevUid && prevUid !== opts.nextUserId) {
        owner = prevUid;
        storage.setItem(HC_OWNER_KEY, owner);
      } else if (!opts.nextUserId) {
        owner = prevUid || '__previous_device_owner__';
        storage.setItem(HC_OWNER_KEY, owner);
      }
    }
    if (opts.isNewAccount) {
      storage.setItem(HC_SWITCHED_KEY, '1');
      if (owner === opts.nextUserId) storage.setItem(HC_OWNER_KEY, '__previous_device_owner__');
    } else if (opts.nextUserId && owner && owner !== opts.nextUserId) {
      storage.setItem(HC_SWITCHED_KEY, '1');
    } else if (!opts.nextUserId) {
      storage.setItem(HC_SWITCHED_KEY, '1');
    }
  } catch { /* storage off */ }
}

/**
 * true SOMENTE quando o Android concedeu permissão E a conta atual é a dona do vínculo neste aparelho.
 * Evita que conta B logada no celular da conta A leia e sincronize as atividades da conta A.
 */
export function isHealthConnectLinkedForCurrentUser(
  storage: StorageLike | null = safeStorage(),
  nativeGranted: boolean = hasHealthPermissions(),
): boolean {
  if (!nativeGranted) return false;
  const uid = getCurrentUserId(storage);
  if (!uid || !storage) return false;
  try {
    const owner = storage.getItem(HC_OWNER_KEY);
    if (owner) return owner === uid;
    if (storage.getItem(HC_SWITCHED_KEY) === '1') return false;
    // Migração suave: usuário antigo que já tinha conectado e nunca trocou de conta neste aparelho.
    storage.setItem(HC_OWNER_KEY, uid);
    return true;
  } catch {
    return false;
  }
}

/** true quando o Health Connect tem permissão no aparelho, mas está vinculado a OUTRA conta. */
export function isHealthConnectOwnedByOtherAccount(
  storage: StorageLike | null = safeStorage(),
  nativeGranted: boolean = hasHealthPermissions(),
): boolean {
  if (!nativeGranted) return false;
  const uid = getCurrentUserId(storage);
  if (!uid || !storage) return false;
  try {
    const owner = storage.getItem(HC_OWNER_KEY);
    if (owner && owner !== uid) return true;
    return !owner && storage.getItem(HC_SWITCHED_KEY) === '1';
  } catch {
    return false;
  }
}

/** Chave de backfill de 90 dias escopada por conta (nunca global no aparelho). */
export function backfillFlagKey(storage: StorageLike | null = safeStorage()): string {
  const uid = getCurrentUserId(storage);
  return uid ? `${HC_BACKFILL_PREFIX}${uid}` : 'dx-hc-backfill-v1';
}

export function isBodyCompositionLinkedForCurrentUser(
  storage: StorageLike | null = safeStorage(),
  nativeGranted: boolean = hasBodyPermissions(),
): boolean {
  return isHealthConnectLinkedForCurrentUser(storage, nativeGranted);
}

declare global {
  interface Window {
    DxHealth?: {
      isAvailable(): boolean;
      hasAllPermissions(): boolean;
      requestPermissions(requestId: string): void;
      aggregates(requestId: string, daysBack: number, offsetDays: number): void;
      // Composição corporal — só existe em APK a partir do versionCode 585.
      hasBodyPermissions?(): boolean;
      requestBodyPermissions?(requestId: string): void;
      bodyComposition?(requestId: string, daysBack: number): void;
    };
  }
}

type HealthEvent = CustomEvent<{ type: string; requestId?: string; granted?: boolean; days?: unknown[]; readings?: unknown[]; stats?: unknown; code?: string }>;

/** true somente no APK com Health Connect instalado e suportado. */
export const healthConnectSupported = (): boolean => {
  try { return typeof window !== 'undefined' && !!window.DxHealth?.isAvailable?.(); } catch { return false; }
};

/** Permissões já concedidas (checagem síncrona do bridge). */
export const hasHealthPermissions = (): boolean => {
  try { return healthConnectSupported() && !!window.DxHealth?.hasAllPermissions?.(); } catch { return false; }
};

/** Espera UM evento do bridge casando requestId+type, com timeout. */
const waitFor = <T>(type: string, requestId: string, invoke: () => void, extract: (e: HealthEvent) => T): Promise<T> =>
  new Promise<T>((resolve) => {
    let done = false;
    const cleanup = () => window.removeEventListener(EVENT, handler);
    const timer = window.setTimeout(() => { if (!done) { done = true; cleanup(); resolve(extractError('timeout')); } }, TIMEOUT_MS);
    const handler = (ev: Event) => {
      const e = ev as HealthEvent;
      if (e?.detail?.type === 'error' && e.detail.requestId === requestId) {
        if (!done) { done = true; clearTimeout(timer); cleanup(); resolve(extractError(e.detail.code ?? 'error')); }
        return;
      }
      if (e?.detail?.type === type && e.detail.requestId === requestId) {
        if (!done) { done = true; clearTimeout(timer); cleanup(); resolve(extract(e)); }
      }
    };
    const extractError = (code: string): T => extract({ detail: { type: 'error', code } } as HealthEvent);
    window.addEventListener(EVENT, handler);
    invoke();
  });

export interface PermissionOutcome { granted: boolean; code?: 'provider_update' | 'unavailable' | 'timeout' | 'denied' | 'settings_opened' }

/** Códigos → UX honesta (fix 337: antes falhava em silêncio e o usuário não sabia o porquê). */
export const permissionOutcomeMessage = (code?: string): string => {
  switch (code) {
    case 'provider_update': return 'Seu Health Connect precisa de atualização — abra a Play Store, atualize o "Health Connect" (ou "Saúde Connect") e tente de novo.';
    case 'unavailable': return 'Health Connect não está disponível neste aparelho — verifique na Play Store se ele aparece como instalado/atualizável.';
    case 'timeout': return 'O Health Connect não respondeu — tente conectar de novo.';
    case 'settings_opened': return 'Abrimos o Health Connect pra você — conceda as permissões ao Dr. Exame lá e volte pra cá.';
    default: return 'Permissão não concedida — você pode tentar outra hora quando quiser.';
  }
};

/** Abre o popup NATIVO de permissão do Health Connect. Resolve com o MOTIVO quando falha. */
export const requestHealthPermissions = (): Promise<PermissionOutcome> => {
  if (!healthConnectSupported()) return Promise.resolve({ granted: false, code: 'unavailable' });
  const requestId = `perm-${Date.now()}`;
  return waitFor<PermissionOutcome>('permissions', requestId, () => window.DxHealth!.requestPermissions(requestId), (e) => {
    const granted = !!e.detail?.granted;
    if (granted) {
      bindHealthConnectToCurrentUser();
      return { granted };
    }
    const code = (e.detail as any)?.code ?? (e.detail as any)?.openedSettings ? 'settings_opened' : 'denied';
    return { granted: false, code: code as PermissionOutcome['code'] };
  });
};

/**
 * Agregado diário dos últimos `days` dias (mais recente primeiro). `offsetDays` desloca
 * a janela p/ o passado (backfill). Retorna null quando indisponível (web/desktop, HC
 * ausente), quando outra conta é dona do vínculo ou em erro.
 */
export const fetchActivityDays = async (days = 30, offsetDays = 0): Promise<ActivityDay[] | null> => {
  if (!isHealthConnectLinkedForCurrentUser()) return null;
  const requestId = `agg-${Date.now()}-${offsetDays}`;
  return waitFor<ActivityDay[] | null>('aggregates', requestId, () => window.DxHealth!.aggregates(requestId, days, offsetDays), (e) =>
    Array.isArray(e.detail?.days) ? normalizeDays(e.detail.days as Array<Partial<ActivityDay>>) : null,
  );
};

/**
 * BACKFILL 90 dias (padrão Life Dashboard: histórico cheio no 1º connect). Lê em 3
 * chunks de 30 (cap do bridge por chamada + quota de leitura do Health Connect espaçada)
 * e mergeia por data. Um chunk que falha NÃO aborta os outros — devolve o que reuniu.
 */
export const backfillActivityDays = async (): Promise<ActivityDay[]> => {
  const all = new Map<string, ActivityDay>();
  for (const offset of [60, 30, 0]) {
    const chunk = await fetchActivityDays(30, offset).catch(() => null);
    if (!chunk) continue;
    for (const d of chunk) all.set(d.date, d);
  }
  return [...all.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
};

/**
 * Sincroniza os dias agregados com o motor do Dr. Exame (POST /measurements/activity-sync).
 * Grava como medições comuns → Linha do Tempo, Medições e Evolução enxergam o dado.
 * Batching interno ≤30 dias/post (o server rejeita >31 de uma vez — backfill de 90 passa em 3 posts).
 */
export const syncActivityToServer = async (days: ActivityDay[]): Promise<{ synced: number; days: number }> => {
  let synced = 0;
  let counted = 0;
  for (let i = 0; i < days.length; i += 30) {
    const batch = days.slice(i, i + 30);
    const r = await fetch(`${API_URL}/measurements/activity-sync`, {
      method: 'POST',
      headers: apiHeaders(true),
      body: JSON.stringify({ days: batch.map((d) => ({ date: d.date, steps: d.steps, kcal: Math.round(d.kcal), km: d.km, hr: Math.round(d.hrRest ?? d.hrAvg ?? 0), exerciseMin: Math.max(0, Math.round(d.exerciseMin ?? 0)), sleepMin: Math.max(0, Math.round(d.sleepMin ?? 0)) })) }),
    });
    if (!r.ok) throw new Error(`Falha na sincronização (${r.status})`);
    const j = await r.json();
    synced += j.synced ?? 0;
    counted += j.days ?? 0;
  }
  return { synced, days: counted };
};

// ------------------------------------------------------------------ composição corporal

/** Uma avaliação lida do Health Connect (relógio/balança): gordura + peso da mesma origem. */
export interface HealthBodyReading {
  time: string;
  origin: string;
  weightKg: number;
  /** De onde veio o peso: junto da medição, do mesmo dia, ou o último conhecido. */
  weightFrom?: 'same' | 'near' | 'carried';
  bodyFatPct: number;
  bmrKcal?: number;
  heightCm?: number;
  leanKg?: number;
  waterKg?: number;
}

/** true quando o APK instalado já traz a leitura de composição corporal (AAB 585+). */
export const bodyCompositionSupported = (): boolean => {
  try { return healthConnectSupported() && typeof window.DxHealth?.bodyComposition === 'function'; } catch { return false; }
};

export const hasBodyPermissions = (): boolean => {
  try { return bodyCompositionSupported() && !!window.DxHealth?.hasBodyPermissions?.(); } catch { return false; }
};

/** Popup nativo SÓ das permissões de composição corporal. */
export const requestBodyPermissions = (): Promise<PermissionOutcome> => {
  if (!bodyCompositionSupported()) return Promise.resolve({ granted: false, code: 'unavailable' });
  const requestId = `bperm-${Date.now()}`;
  return waitFor<PermissionOutcome>('permissions', requestId, () => window.DxHealth!.requestBodyPermissions!(requestId), (e) => {
    if (e.detail?.granted) {
      bindHealthConnectToCurrentUser();
      return { granted: true };
    }
    const detail = e.detail as { code?: PermissionOutcome['code']; openedSettings?: boolean };
    return { granted: false, code: detail?.code ?? (detail?.openedSettings ? 'settings_opened' : 'denied') };
  });
};

/** Avaliações dos últimos `days` dias; null = indisponível, sem permissão, outra conta ou erro. */
export const fetchBodyReadings = (days = 730): Promise<HealthBodyReading[] | null> => {
  if (!isBodyCompositionLinkedForCurrentUser()) return Promise.resolve(null);
  const requestId = `body-${Date.now()}`;
  return waitFor<HealthBodyReading[] | null>('bodycomp', requestId, () => window.DxHealth!.bodyComposition!(requestId, days), (e) =>
    Array.isArray(e.detail?.readings) ? (e.detail.readings as HealthBodyReading[]) : null,
  );
};

/** O que o Health Connect tinha quando lemos (vem do app a partir da versão 594). */
export interface HealthBodyStats {
  /** Registros de % de gordura encontrados. */
  fats: number;
  weights: number;
  /** Medições de gordura sem nenhum peso aproveitável (não viram avaliação). */
  unpaired: number;
  /** Horário da medição de gordura mais recente no Health Connect. */
  latestFat?: string;
}

/** Igual a fetchBodyReadings, mas com as contagens, para a tela explicar o que aconteceu. */
export const fetchBodyReadingsDetailed = (days = 730): Promise<{ readings: HealthBodyReading[]; stats: HealthBodyStats | null } | null> => {
  if (!isBodyCompositionLinkedForCurrentUser()) return Promise.resolve(null);
  const requestId = `body-${Date.now()}`;
  return waitFor<{ readings: HealthBodyReading[]; stats: HealthBodyStats | null } | null>('bodycomp', requestId, () => window.DxHealth!.bodyComposition!(requestId, days), (e) =>
    Array.isArray(e.detail?.readings)
      ? { readings: e.detail.readings as HealthBodyReading[], stats: e.detail.stats && typeof e.detail.stats === 'object' ? (e.detail.stats as HealthBodyStats) : null }
      : null,
  );
};

/** Grava no servidor (sem IA, grátis). O servidor valida e ignora o que já foi importado. */
export const syncBodyReadings = async (readings: HealthBodyReading[], patientId?: string | null): Promise<{ imported: number; skipped: number }> => {
  let imported = 0;
  let skipped = 0;
  for (let i = 0; i < readings.length; i += 100) {
    const r = await fetch(`${API_URL}/body-composition/health-connect`, {
      method: 'POST',
      headers: apiHeaders(true),
      body: JSON.stringify({ patientId, readings: readings.slice(i, i + 100) }),
    });
    const json = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(json?.error || 'Não foi possível importar as medições.');
    imported += json.imported ?? 0;
    skipped += json.skipped ?? 0;
  }
  return { imported, skipped };
};
