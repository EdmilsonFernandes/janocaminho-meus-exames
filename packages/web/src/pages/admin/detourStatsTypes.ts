/** O que /api/admin/detour-stats devolve (espelho do buildDetourStats, em packages/server/src/analysis/detourStats.ts). */
export interface DetourStats {
  since: string;
  days: number;
  totals: { documents: number; applied: number; dismissed: number; pending: number; acceptancePct: number | null };
  byKind: { kind: string; label: string; total: number; applied: number; dismissed: number; pending: number }[];
  after: {
    appliedPeople: number; appliedUploadedLater: number; appliedUploadedLaterPct: number | null;
    dismissedPeople: number; dismissedUploadedLater: number; dismissedUploadedLaterPct: number | null;
  };
  /** Recusados por "não é exame" sem tipo reconhecido (seguem como falha comum). */
  untyped: number;
}
