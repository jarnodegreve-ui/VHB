import type { PlanningMatrixRow, ShiftRecord } from "../../types.js";
import { supabaseAdmin } from "../../db.js";
import { BACKUPS_BUCKET } from "../backupBucket.js";
import { savePlanningMatrixRows } from "./matrix.js";
import { replacePlanningData, clearPlanningData } from "./diensten.js";

// --- Herstelpunten vóór een matrix-import ---
//
// Vóór elke bevestigde import gaat de volledige stand van matrix + planning
// als JSON de backups-bucket in. Terugzetten = integraal vervangen door die
// stand — daarvoor bestaan de losse full-replace-paden nog precies.

const SNAPSHOT_PREFIX = 'import-herstelpunt-';
const SNAPSHOT_BEWAREN = 5;

export type ImportSnapshot = {
  createdAt: string;
  matrixRows: PlanningMatrixRow[];
  planning: ShiftRecord[];
};

export const storeImportSnapshot = async (snapshot: ImportSnapshot): Promise<string> => {
  if (!supabaseAdmin) {
    throw new Error('Herstelpunten vereisen de service-role client (SUPABASE_SERVICE_ROLE_KEY).');
  }
  // Lokale const: de null-check hierboven geldt niet meer binnen de closures.
  const admin = supabaseAdmin;
  const filename = `${SNAPSHOT_PREFIX}${snapshot.createdAt.replace(/[:.]/g, '-')}.json`;
  const body = JSON.stringify(snapshot);
  const upload = () =>
    admin.storage.from(BACKUPS_BUCKET).upload(filename, Buffer.from(body, 'utf8'), {
      contentType: 'application/json',
      upsert: true,
    });
  let { error } = await upload();
  if (error && /bucket.*not.*found/i.test(error.message ?? '')) {
    const { error: createError } = await supabaseAdmin.storage.createBucket(BACKUPS_BUCKET, { public: false });
    if (createError) throw new Error(`Backups-bucket aanmaken mislukt: ${createError.message}`);
    ({ error } = await upload());
  }
  if (error) throw new Error(`Herstelpunt uploaden mislukt: ${error.message}`);

  // Alleen de laatste SNAPSHOT_BEWAREN herstelpunten bewaren — de namen
  // bevatten de ISO-timestamp, dus alfabetisch sorteren = chronologisch.
  const { data: files } = await supabaseAdmin.storage.from(BACKUPS_BUCKET).list(undefined, { limit: 1000 });
  const snapshots = (files ?? [])
    .map((f: any) => f.name as string)
    .filter((name) => name.startsWith(SNAPSHOT_PREFIX))
    .sort();
  const teVerwijderen = snapshots.slice(0, Math.max(0, snapshots.length - SNAPSHOT_BEWAREN));
  if (teVerwijderen.length > 0) {
    await supabaseAdmin.storage.from(BACKUPS_BUCKET).remove(teVerwijderen);
  }
  return filename;
};

export const getImportSnapshot = async (path: string): Promise<ImportSnapshot | null> => {
  if (!supabaseAdmin) {
    throw new Error('Herstelpunten vereisen de service-role client (SUPABASE_SERVICE_ROLE_KEY).');
  }
  const { data, error } = await supabaseAdmin.storage.from(BACKUPS_BUCKET).download(path);
  if (error || !data) return null;
  try {
    const parsed = JSON.parse(await data.text());
    if (!Array.isArray(parsed?.matrixRows) || !Array.isArray(parsed?.planning)) return null;
    return parsed as ImportSnapshot;
  } catch {
    return null;
  }
};

/** Volledige terugzet naar een herstelpunt. Niet-atomisch (twee losse
 *  full-replaces) — acceptabel voor een bewuste admin-hersteldaad; de
 *  matrix gaat eerst zodat een halve terugzet bij de volgende heropbouw
 *  herstelbaar blijft. Lege planning in het herstelpunt = bewust wissen. */
export const restorePlanningAndMatrixSnapshot = async (snapshot: ImportSnapshot) => {
  await savePlanningMatrixRows(snapshot.matrixRows);
  if (snapshot.planning.length > 0) {
    await replacePlanningData(snapshot.planning);
  } else {
    await clearPlanningData();
  }
};

/** Laatste back-up teruglezen — voor de maandelijkse restore-proef. */
export const getLatestBackup = async (): Promise<{ filename: string; body: string } | null> => {
  if (!supabaseAdmin) {
    throw new Error("Back-ups vereisen de service-role client (SUPABASE_SERVICE_ROLE_KEY).");
  }
  const { data: files, error } = await supabaseAdmin.storage.from(BACKUPS_BUCKET).list(undefined, { limit: 1000 });
  if (error) throw new Error(`Back-uplijst ophalen mislukt: ${error.message}`);
  const names = (files ?? [])
    .map((f: any) => f.name as string)
    .filter((n) => /^vhb-backup-\d{4}-\d{2}-\d{2}\.json$/.test(n))
    .sort();
  const newest = names[names.length - 1];
  if (!newest) return null;
  const { data, error: dlError } = await supabaseAdmin.storage.from(BACKUPS_BUCKET).download(newest);
  if (dlError || !data) throw new Error(`Back-up downloaden mislukt: ${dlError?.message ?? "leeg"}`);
  return { filename: newest, body: await data.text() };
};
