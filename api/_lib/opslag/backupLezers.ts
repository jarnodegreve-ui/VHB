import type { PlanningCodeRecord, PlanningMatrixRow } from "../types.js";
import { supabaseAdmin } from "../db.js";
import { toPublicPlanningCode } from "../helpers.js";
import { paginatedFetch, requireDb } from "./basis.js";
import { type DienstregelingRecord, toPublicDienstregeling } from "./diensten.js";
import { type RitbladRij, toPublicRitblad } from "./documenten.js";

// --- Lezers van de back-up: alles of een fout ---
// De lezers van de schermen vergeven soms iets (een tabel die nog niet
// bestaat, een registratie die niet te lezen is) of lezen één antwoord van
// hoogstens 1000 rijen. In een back-up wordt dat een deel dat stil ontbreekt.

const telTabel = async (tabel: string, of?: string): Promise<number> => {
  const vraag = requireDb().from(tabel).select("*", { count: "exact", head: true });
  const { count, error } = await (of ? vraag.or(of) : vraag);
  if (error) throw error;
  if (typeof count !== "number") throw new Error(`${tabel}: geen telling in het antwoord`);
  return count;
};

/** De rijen, als het er evenveel zijn als geteld. Zijn het er minder, dan telt
 *  de tabel nog eens: een rij die tijdens het lezen verdween is geen fout. */
const alsVolledig = async <T>(tabel: string, rijen: T[], geteld: number, of?: string): Promise<T[]> => {
  if (rijen.length < geteld && rijen.length < (await telTabel(tabel, of))) {
    throw new Error(`${tabel}: ${rijen.length} rijen gekregen van ${geteld}`);
  }
  return rijen;
};

/** Een gewone lezer van het portaal, met de telling van de tabel ernaast: die
 *  lezers maken van een antwoord zonder rijen een lege lijst. `of` = het filter
 *  van die lezer, als hij er een heeft. */
export const leesGeteld = async <T>(tabel: string, lees: () => Promise<T[]>, of?: string): Promise<T[]> => {
  const geteld = await telTabel(tabel, of);
  return alsVolledig(tabel, await lees(), geteld, of);
};

/** Elke rij van een tabel, gesorteerd op `sorteer` (samen uniek). Gooit bij
 *  een fout, bij een antwoord zonder rijen en als er minder rijen komen dan
 *  de tabel er telt. */
export const leesBackupTabel = async <T = Record<string, unknown>>(
  tabel: string, { sorteer, kolommen = "*" }: { sorteer: string[]; kolommen?: string },
): Promise<T[]> => {
  let geteld = 0;
  const rijen = await paginatedFetch<T>(async (van, tot, telling) => {
    let vraag = requireDb().from(tabel).select(kolommen, telling);
    for (const kolom of sorteer) vraag = vraag.order(kolom, { ascending: true });
    const { data, error, count } = await vraag.range(van, tot);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error(`${tabel}: geen rijen in het antwoord`);
    if (telling) geteld = count ?? 0;
    return { data: data as T[], error: null, count };
  });
  return alsVolledig(tabel, rijen, geteld);
};

export const leesBackupDienstregelingen = async (): Promise<DienstregelingRecord[]> =>
  (await leesBackupTabel("dienstregelingen", { sorteer: ["geldig_vanaf", "id"] })).map(toPublicDienstregeling);

export const leesBackupPlanningscodes = async (): Promise<PlanningCodeRecord[]> =>
  (await leesBackupTabel("planning_codes", { sorteer: ["code"] })).map(toPublicPlanningCode);

export const leesBackupMatrix = (): Promise<PlanningMatrixRow[]> =>
  leesBackupTabel<PlanningMatrixRow>("planning_matrix_rows", { sorteer: ["source_date", "id"] });

/** Zelfde vorm als getCoverageExpectations: de diensten per dagtype. */
export const leesBackupDekking = async (): Promise<Record<string, string[]>> => {
  const rijen = await leesBackupTabel<{ day_type: unknown; service_numbers: unknown }>("coverage_expectations", { sorteer: ["day_type"] });
  return Object.fromEntries(rijen
    .map((rij): [string, string[]] => [String(rij.day_type ?? "").trim(), Array.isArray(rij.service_numbers) ? rij.service_numbers.map(String) : []])
    .filter(([dagtype]) => dagtype));
};

/** De registratie van het laadplein, of null als er geen is. */
export const leesBackupRegistratie = async (): Promise<unknown> =>
  (await leesBackupTabel("ocpi_registration", { sorteer: ["id"] })).find((rij) => rij.id === "default") ?? null;

const RITBLADEN = { sorteer: ["uploaded_at", "id"] };

/** De ritbladbundels, in de volgorde van getRitbladRijen. */
export const leesBackupRitbladen = async (): Promise<RitbladRij[]> =>
  (await leesBackupTabel("ritblaadje", RITBLADEN)).map(toPublicRitblad);

/** De oude rij 'current' zoals ze in de tabel staat, of null als die er niet is. */
export const leesBackupRitblaadje = async (): Promise<unknown> =>
  (await leesBackupTabel("ritblaadje", RITBLADEN)).find((rij) => rij.id === "current") ?? null;

const ACCOUNTS_PER_PAGINA = 1000;

/** Id en e-mailadres van elk aanmeldaccount. */
export const leesBackupAuthAccounts = async (): Promise<Array<{ id: string; email: string | null }>> => {
  if (!supabaseAdmin) throw new Error("De aanmeldaccounts vereisen de service-role client.");
  const alle: Array<{ id: string; email: string | null }> = [];
  for (let page = 1; ; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: ACCOUNTS_PER_PAGINA });
    if (error) throw error;
    alle.push(...data.users.map((u) => ({ id: u.id, email: u.email ?? null })));
    if (data.users.length < ACCOUNTS_PER_PAGINA) {
      if (alle.length < data.total) throw new Error(`aanmeldaccounts: ${alle.length} van de ${data.total} gekregen`);
      return alle;
    }
  }
};
