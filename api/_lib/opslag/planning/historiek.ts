import type { PlanningMatrixImportHistoryRecord, PlanningMatrixImportHistoryRow } from "../../types.js";
import { requireDb } from "../basis.js";

// --- Planning matrix import history ---

const toPublicPlanningMatrixHistory = (row: PlanningMatrixImportHistoryRow | PlanningMatrixImportHistoryRecord): PlanningMatrixImportHistoryRecord => ({
  id: row.id,
  createdAt: 'createdAt' in row ? row.createdAt : row.created_at,
  importedDays: 'importedDays' in row ? row.importedDays : row.imported_days,
  detectedDrivers: 'detectedDrivers' in row ? row.detectedDrivers : row.detected_drivers,
  generatedShifts: 'generatedShifts' in row ? row.generatedShifts : row.generated_shifts,
  matchedServices: 'matchedServices' in row ? row.matchedServices : row.matched_services,
  skippedAbsences: 'skippedAbsences' in row ? row.skippedAbsences : row.skipped_absences,
  unknownCodes: 'unknownCodes' in row ? row.unknownCodes : row.unknown_codes,
  unmatchedDrivers: 'unmatchedDrivers' in row ? row.unmatchedDrivers : row.unmatched_drivers,
  // De nieuwe velden zijn optioneel in béide vormen, dus `in`-narrowing werkt
  // hier niet — lees beide spellingen via een brede cast.
  filename: row.filename ?? null,
  importedBy: (row as PlanningMatrixImportHistoryRecord).importedBy ?? (row as PlanningMatrixImportHistoryRow).imported_by ?? null,
  periodStart: (row as PlanningMatrixImportHistoryRecord).periodStart ?? (row as PlanningMatrixImportHistoryRow).period_start ?? null,
  periodEnd: (row as PlanningMatrixImportHistoryRecord).periodEnd ?? (row as PlanningMatrixImportHistoryRow).period_end ?? null,
  fileStart: (row as PlanningMatrixImportHistoryRecord).fileStart ?? (row as PlanningMatrixImportHistoryRow).file_start ?? null,
  fileEnd: (row as PlanningMatrixImportHistoryRecord).fileEnd ?? (row as PlanningMatrixImportHistoryRow).file_end ?? null,
  snapshotPath: (row as PlanningMatrixImportHistoryRecord).snapshotPath ?? (row as PlanningMatrixImportHistoryRow).snapshot_path ?? null,
});

export const getPlanningMatrixHistory = async (): Promise<PlanningMatrixImportHistoryRecord[]> => {
  const client = requireDb();
  const { data, error } = await client
    .from('planning_matrix_import_history')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) throw error;
  return ((data ?? []) as PlanningMatrixImportHistoryRow[]).map(toPublicPlanningMatrixHistory);
};

export const savePlanningMatrixHistoryEntry = async (entry: PlanningMatrixImportHistoryRecord) => {
  const client = requireDb();
  const historyRow: PlanningMatrixImportHistoryRow = {
    id: entry.id,
    created_at: entry.createdAt,
    imported_days: entry.importedDays,
    detected_drivers: entry.detectedDrivers,
    generated_shifts: entry.generatedShifts,
    matched_services: entry.matchedServices,
    skipped_absences: entry.skippedAbsences,
    unknown_codes: entry.unknownCodes,
    unmatched_drivers: entry.unmatchedDrivers,
    filename: entry.filename ?? null,
    imported_by: entry.importedBy ?? null,
    period_start: entry.periodStart ?? null,
    period_end: entry.periodEnd ?? null,
    file_start: entry.fileStart ?? null,
    file_end: entry.fileEnd ?? null,
    snapshot_path: entry.snapshotPath ?? null,
  };
  const { error } = await client.from('planning_matrix_import_history').insert(historyRow);
  // Niet gooien: de import zelf is op dit punt al geslaagd. Wel eerlijk
  // teruggeven, zodat de route de planner kan waarschuwen dat er geen
  // herstelpunt is — voorheen bleef dit een console.error en meldde de
  // import gewoon succes (controle-ronde 27-08, bevinding 25).
  if (error) {
    console.error("Supabase error saving planning matrix history:", error);
    return false;
  }
  return true;
};
