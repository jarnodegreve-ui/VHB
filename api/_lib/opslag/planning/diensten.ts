import type { ShiftRecord } from "../../types.js";
import { verwijderInStukken } from "../activiteit.js";
import { isMissingDbFunction, paginatedFetch, requireDb } from "../basis.js";

// --- Planning ---

// Optionele filters laten de /api/planning-endpoint één maand of één
// chauffeur ophalen i.p.v. de hele tabel — scheelt drastisch in
// data-overdracht voor mobile-clients en de maandprint.
export type PlanningFilters = { driverId?: string; monthIso?: string };

export const getPlanningData = async (filters?: PlanningFilters) => {
  const client = requireDb();
  // Telling doorgeven: planning is meerdere pagina's, die gaan dan parallel.
  return paginatedFetch((from, to, telling) => {
    let q = client.from('planning').select('*', telling).order('id', { ascending: true });
    if (filters?.driverId) {
      q = q.eq('driverId', filters.driverId);
    }
    if (filters?.monthIso && /^\d{4}-\d{2}$/.test(filters.monthIso)) {
      // date is text; gebruik string-prefix-match in ISO-formaat
      q = q.like('date', `${filters.monthIso}-%`);
    }
    return q.range(from, to);
  });
};

export const savePlanningData = async (data: any) => {
  const client = requireDb();
  if (!Array.isArray(data)) {
    throw new Error("Ongeldige planning-data: een array van diensten verwacht.");
  }
  // Volledige wipe gaat bewust NIET via dit pad (zie clearPlanningData +
  // de admin-check in de handler) — een per ongeluk lege payload mag de
  // planning nooit stil wissen.
  if (data.length === 0) return;
  // Replace-semantiek: eerst upserten, daarna pas de ontbrekende rijen
  // verwijderen. Faalt de delete, dan staan er hooguit extra rijen — nooit
  // een (deels) lege tabel.
  const incomingIds = new Set(data.map((s: any) => String(s.id)));
  // Gepagineerd ophalen: een ongepagineerde select('id') cap't op 1000 rijen,
  // waardoor planning >1000 shifts stale rijen liet staan na import/herstel.
  const existing = await paginatedFetch((from, to, telling) =>
    client.from('planning').select('id', telling).order('id', { ascending: true }).range(from, to),
  );
  const { error } = await client.from('planning').upsert(data);
  if (error) throw error;
  const idsToDelete = (existing ?? [])
    .map((row: any) => String(row.id))
    .filter((id) => !incomingIds.has(id));
  await verwijderInStukken(client, 'planning', 'id', idsToDelete);
};

/**
 * Eén shift gericht opzoeken (eigendoms-checks bij dienstruil). `date` en
 * `line` horen erbij sinds de overname-check en de planning-doorvoer: de
 * server moet weten op welke dag en om welk dienstnummer het gaat.
 */
export const getShiftById = async (id: string): Promise<{ id: string; driverId: string; date: string; line: string; endTime: string } | null> => {
  if (!id) return null;
  const client = requireDb();
  const { data, error } = await client.from('planning').select('id, driverId, date, line, endTime').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    id: String((data as any).id),
    driverId: String((data as any).driverId ?? ''),
    date: String((data as any).date ?? ''),
    line: String((data as any).line ?? ''),
    endTime: String((data as any).endTime ?? ''),
  };
};

/**
 * Alle planning-rijen van één dag — voor de handmatige admin-dienstwissel:
 * eigendoms-check (staat de dienst nog op de huidige chauffeur?) en
 * conflict-check (heeft de nieuwe chauffeur die dag al een dienst?).
 */
export const getShiftsOnDate = async (date: string): Promise<Array<{ id: string; driverId: string; date: string; line: string; endTime: string }>> => {
  const client = requireDb();
  const rows = await paginatedFetch((from, to) =>
    client.from('planning').select('id, driverId, date, line, endTime').eq('date', date).order('id', { ascending: true }).range(from, to),
  );
  return rows.map((r: any) => ({
    id: String(r.id),
    driverId: String(r.driverId ?? ''),
    date: String(r.date ?? ''),
    line: String(r.line ?? ''),
    endTime: String(r.endTime ?? ''),
  }));
};

/** Losse planning-rijen toevoegen (upsert op id) — de dienstblokken van een
 *  zojuist toegewezen dienst, zonder de rest van de planning aan te raken. */
export const insertPlanningRows = async (rows: ShiftRecord[]): Promise<void> => {
  if (rows.length === 0) return;
  const client = requireDb();
  const { error } = await client.from('planning').upsert(rows);
  if (error) throw error;
};

/** Volledige planning wissen — alleen voor de expliciete admin-actie. */
export const clearPlanningData = async () => {
  const client = requireDb();
  const { error } = await client.from('planning').delete().neq('id', '__never_match__');
  if (error) throw error;
};

export const replacePlanningData = async (data: ShiftRecord[]) => {
  const client = requireDb();
  // Veiligheid: weiger de planning te wissen met een lege/ongeldige set.
  // replacePlanningData wist ALLE planning en zet er de nieuwe set voor in de
  // plaats; dit wordt enkel door import/sync aangeroepen, die altijd rijen
  // horen te produceren. De empty-check stond vroeger impliciet ná de delete
  // (insert enkel bij length>0) → een lege set wiste stil de hele planning.
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error("Lege planning-set geweigerd: dit zou alle planning wissen. Een import/sync hoort diensten te bevatten.");
  }
  // Voorkeur: atomair via de Postgres-functie (delete+insert in één
  // transactie) — geen leeg-tabel-venster als de insert zou falen.
  const { error: rpcError } = await client.rpc('replace_planning', { rows: data });
  if (!rpcError) return;
  if (!isMissingDbFunction(rpcError)) throw rpcError;
  // Functie bestaat (nog) niet → veilig JS-pad met de empty-guard hierboven.
  const { error: deleteError } = await client.from('planning').delete().neq('id', '__never__');
  if (deleteError) throw deleteError;
  const { error: insertError } = await client.from('planning').insert(data);
  if (insertError) throw insertError;
};

/**
 * Stand van `planning_version` (supabase/2026-08-02_planning_version.sql): de
 * teller die een statement-trigger ophoogt bij élke schrijfactie op planning
 * of matrix (import, heropbouw, ruil-doorvoer). De heropbouw leest hem vóór
 * het rekenen en vlak vóór het vervangen: verschilt hij, dan schreef iemand
 * anders intussen en zou de verse set die wijziging overschrijven. null = niet
 * te lezen (tabel ontbreekt, geen db): de aanroeper slaat de controle dan
 * over, zoals vóór deze vangrail.
 */
export const getPlanningVersion = async (): Promise<number | null> => {
  try {
    const client = requireDb();
    const { data, error } = await client.from('planning_version').select('version').limit(1).maybeSingle();
    if (error) return null;
    const versie = Number((data as { version?: unknown } | null)?.version);
    return Number.isFinite(versie) ? versie : null;
  } catch {
    return null;
  }
};
