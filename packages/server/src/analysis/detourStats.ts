// ============================================================================
// MEDIÇÃO DO DESVIO (30/11/26, pedido do dono): "cartão no admin com a medição do
// desvio: quantos vieram, quantos aceitaram, quantos enviaram o exame depois".
//
// Documento desviado = exams FAILED com detourKind (pedido de exame, comprovante de
// agendamento, receita… — ver routes/exam.routes.ts, "DESVIO"). O que a pessoa FEZ com
// cada documento vem do AuditLog (EXAM_DETOUR_APPLIED / EXAM_DETOUR_DISMISSED), não do
// detourHandledAt: o log é o que diz se ela ACEITOU ou DISPENSOU a sugestão.
//
// "Enviou exame depois" = o dono do paciente (patients.ownerId) tem algum exame válido
// (status NOT IN FAILED/REJECTED) criado DEPOIS de ela cuidar do documento. Conta
// PESSOAS distintas, não exames — e olha todos os pacientes do dono (ela pode ter
// enviado a receita da filha e depois o próprio hemograma).
//
// Uma consulta só (agregado por tipo + total geral via GROUPING SETS) — sem N+1.
// Drift: banco sem detourKind/detourHandledAt (P2022) ou sem audit_logs (P2021) → zeros.
// ============================================================================
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';

export type DetourDays = 7 | 30 | 90;

export interface DetourKindStat { kind: string; label: string; total: number; applied: number; dismissed: number; pending: number }

export interface DetourStats {
  days: number;
  totals: { documents: number; applied: number; dismissed: number; pending: number; acceptancePct: number | null };
  /** Ordenado por total desc (empate: por rótulo). */
  byKind: DetourKindStat[];
  after: {
    appliedPeople: number; appliedUploadedLater: number; appliedUploadedLaterPct: number | null;
    dismissedPeople: number; dismissedUploadedLater: number; dismissedUploadedLaterPct: number | null;
  };
  /** Recusados por "não é exame" SEM tipo reconhecido (seguem como falha comum, com "Re-extrair"): o que
   *  ainda falta ensinar ao leitor de documentos. Documento ilegível não entra. */
  untyped: number;
}

/** Rótulo em pt-BR por tipo de desvio. Tipo desconhecido (novo no app, antigo aqui) → o próprio valor. */
export const DETOUR_KIND_LABEL: Record<string, string> = {
  exam_order: 'Pedido de exame',
  booking_ticket: 'Comprovante de agendamento',
  prescription: 'Receita',
  expense: 'Nota fiscal ou recibo',
  vaccine: 'Comprovante de vacina',
  other: 'Outro documento',
};
export const detourKindLabel = (kind: string): string => DETOUR_KIND_LABEL[kind] ?? kind;

/** Dia `YYYY-MM-DD` em São Paulo — a mesma conta dos outros endpoints do admin (fmtDay em /screen-usage). */
const fmtDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);

/**
 * Instante UTC da 0h de um dia de São Paulo. `exams."createdAt"` é TIMESTAMP(3) em UTC, então a janela
 * "dia de São Paulo" vira um instante: 01/11 00h em SP = 01/11 03h UTC. O offset é lido do próprio
 * fuso nesse instante (sem hardcode de -3h). Só vale para datas do presente/passado recente.
 */
export function spDayStart(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  const asUtc = Date.UTC(y, m - 1, d); // a 0h do dia, lida como se fosse UTC
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
  }).formatToParts(new Date(asUtc));
  const get = (t: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === t)?.value);
  const wallAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  // parede − utc = offset do fuso nesse instante (SP hoje: −3 h). 0h local = 0h "UTC" − offset.
  return new Date(asUtc - (wallAsUtc - asUtc));
}

const pct = (n: number, of: number): number | null => (of > 0 ? Math.round((n / of) * 100) : null);

const emptyStats = (days: number): DetourStats => ({
  days,
  totals: { documents: 0, applied: 0, dismissed: 0, pending: 0, acceptancePct: null },
  byKind: [],
  after: { appliedPeople: 0, appliedUploadedLater: 0, appliedUploadedLaterPct: null, dismissedPeople: 0, dismissedUploadedLater: 0, dismissedUploadedLaterPct: null },
  untyped: 0,
});

/** Uma linha por tipo + uma linha de total (kind NULL, do GROUPING SETS). Tudo já em número. */
interface Row {
  kind: string | null;
  total: number; applied: number; dismissed: number; pending: number;
  appliedPeople: number; appliedUploadedLater: number;
  dismissedPeople: number; dismissedUploadedLater: number;
}

/** Banco sem as colunas/tabela do desvio (migration ainda não aplicada) → não é erro do admin. */
const isDrift = (e: unknown) => {
  const code = (e as { code?: string } | null)?.code;
  return code === 'P2022' || code === 'P2021';
};

/**
 * Conta do desvio numa janela de `days` (7 | 30 | 90), em dias de São Paulo: since = hoje − (days − 1) dias,
 * incluindo hoje. Percentuais são inteiros (0–100) e `null` quando o denominador é zero.
 * `real` (opcional) é o filtro de contas reais do admin (realAccountsSql): usa o alias `u` para o dono.
 */
export async function buildDetourStats(days: DetourDays, opts: { real?: Prisma.Sql } = {}): Promise<DetourStats> {
  const window = [7, 30, 90].includes(days) ? days : 30;
  const today = new Date();
  const since = spDayStart(fmtDay(new Date(today.getTime() - (window - 1) * 86400000)));
  const onlyReal = opts.real ? Prisma.sql`JOIN users u ON u.id = p."ownerId" AND ${opts.real}` : Prisma.empty;

  let rows: Row[];
  // outcome: "handledAt" = quando cuidou (o carimbo do exame; sem ele, que não deve acontecer, o do log).
  try {
    rows = await prisma.$queryRaw<Row[]>`
      WITH docs AS (
        SELECT e.id, e."detourKind" AS kind, p."ownerId", e."detourHandledAt"
        FROM exams e
        JOIN patients p ON p.id = e."patientId"
        ${onlyReal}
        WHERE e.status = 'FAILED' AND e."detourKind" IS NOT NULL AND e."createdAt" >= ${since}
      ),
      outcome AS (
        SELECT d.id, d.kind, d."ownerId",
               COALESCE(BOOL_OR(al.action = 'EXAM_DETOUR_APPLIED'), false)   AS applied,
               COALESCE(BOOL_OR(al.action = 'EXAM_DETOUR_DISMISSED'), false) AS dismissed,
               COALESCE(d."detourHandledAt", MIN(al."createdAt")) AS "handledAt"
        FROM docs d
        LEFT JOIN audit_logs al
          ON al."targetType" = 'EXAM' AND al."targetId" = d.id
         AND al.action IN ('EXAM_DETOUR_APPLIED', 'EXAM_DETOUR_DISMISSED')
        GROUP BY d.id, d.kind, d."ownerId", d."detourHandledAt"
      ),
      scored AS (
        SELECT o.kind, o."ownerId", o.applied, o.dismissed,
               CASE WHEN o.applied OR o.dismissed THEN EXISTS (
                 SELECT 1 FROM exams x
                 WHERE x."patientId" IN (SELECT px.id FROM patients px WHERE px."ownerId" = o."ownerId")
                   AND x."createdAt" > o."handledAt"
                   AND x.status NOT IN ('FAILED', 'REJECTED')
               ) ELSE FALSE END AS "uploadedLater"
        FROM outcome o
      )
      SELECT kind,
             COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE applied)::int AS applied,
             COUNT(*) FILTER (WHERE NOT applied AND dismissed)::int AS dismissed,
             COUNT(*) FILTER (WHERE NOT applied AND NOT dismissed)::int AS pending,
             COUNT(DISTINCT "ownerId") FILTER (WHERE applied)::int AS "appliedPeople",
             COUNT(DISTINCT "ownerId") FILTER (WHERE applied AND "uploadedLater")::int AS "appliedUploadedLater",
             COUNT(DISTINCT "ownerId") FILTER (WHERE NOT applied AND dismissed)::int AS "dismissedPeople",
             COUNT(DISTINCT "ownerId") FILTER (WHERE NOT applied AND dismissed AND "uploadedLater")::int AS "dismissedUploadedLater"
      FROM scored
      GROUP BY GROUPING SETS ((kind), ())`;
  } catch (e) {
    if (isDrift(e)) return emptyStats(window);
    throw e;
  }

  // Os que o leitor ainda não reconhece (mesma janela e mesmo filtro de contas).
  let untyped = 0;
  try {
    const [row] = await prisma.$queryRaw<{ n: number }[]>`
      SELECT COUNT(*)::int AS n
      FROM exams e
      JOIN patients p ON p.id = e."patientId"
      ${onlyReal}
      WHERE e.status = 'FAILED' AND e."failureKind" = 'not_a_document' AND e."detourKind" IS NULL AND e."createdAt" >= ${since}`;
    untyped = Number(row?.n ?? 0) || 0;
  } catch (e) {
    if (!isDrift(e)) throw e;
  }

  // Linha do total = kind NULL (todo documento desviado tem kind, só o GROUPING SETS deixa nulo).
  const all = rows.find((r) => r.kind === null);
  const num = (v: unknown) => Number(v ?? 0) || 0;
  const documents = num(all?.total);
  const applied = num(all?.applied);
  const appliedPeople = num(all?.appliedPeople);
  const dismissedPeople = num(all?.dismissedPeople);

  const byKind: DetourKindStat[] = rows
    .filter((r) => r.kind !== null)
    .map((r) => ({
      kind: r.kind as string, label: detourKindLabel(r.kind as string),
      total: num(r.total), applied: num(r.applied), dismissed: num(r.dismissed), pending: num(r.pending),
    }))
    .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, 'pt-BR'));

  return {
    days: window,
    totals: { documents, applied, dismissed: num(all?.dismissed), pending: num(all?.pending), acceptancePct: pct(applied, documents) },
    byKind,
    after: {
      appliedPeople,
      appliedUploadedLater: num(all?.appliedUploadedLater),
      appliedUploadedLaterPct: pct(num(all?.appliedUploadedLater), appliedPeople),
      dismissedPeople,
      dismissedUploadedLater: num(all?.dismissedUploadedLater),
      dismissedUploadedLaterPct: pct(num(all?.dismissedUploadedLater), dismissedPeople),
    },
    untyped,
  };
}
