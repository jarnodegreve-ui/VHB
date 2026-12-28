import type { PlanningMatrixRow, ShiftRecord } from "../../types.js";
import { maandGrenzen } from "../../helpers.js";
import { verwijderInStukken } from "../activiteit.js";
import { isEchteIsoDag, isMissingDbFunction, paginatedFetch, requireDb } from "../basis.js";

/**
 * Assignments van één matrix-rij vervangen — voor het toewijzen van een
 * onbemande dienst vanuit Dekking. De matrix is de bron waaruit elke
 * heropbouw de planning genereert: door dáár te schrijven overleeft de
 * toewijzing "opnieuw opbouwen". Een nieuwe Excel-import vervangt de matrix
 * en dus ook deze toewijzing — bewust: de nieuwe Excel is dan de waarheid en
 * het gat verschijnt gewoon weer in de dekking.
 */
export const saveMatrixRowAssignments = async (rowId: string, assignments: Record<string, string>): Promise<void> => {
  const client = requireDb();
  const { error } = await client
    .from('planning_matrix_rows')
    .update({ assignments })
    .eq('id', String(rowId));
  if (error) throw error;
};

// --- Planning matrix rows ---

/**
 * Matrixrijen, standaard de volledige historiek.
 *
 * `month` ("JJJJ-MM") begrenst de lezing tot die kalendermaand. Aanroepers die
 * tóch alleen die maand gebruiken (het maandbord, de dagafsluiting) lazen
 * anders elke keer álles: de matrix dekte op 18-09 vier maanden (131 rijen,
 * 141 kB) en groeit met elke ET-import, terwijl de maand er daarna in het
 * geheugen uit gefilterd werd (`berekenCelWaarheid` → monthRows). De rem zit
 * dus op de verkeerde plek: het verkeer Supabase → functie groeide mee met de
 * leeftijd van het portaal, en het maandbord doet per keer twee van deze
 * aanroepen (het tweewekenvenster valt bijna altijd over een maandgrens).
 * Gebruikt de bestaande index `planning_matrix_rows_source_date_idx`.
 */
export const getPlanningMatrixRows = async (opts?: { month?: string; van?: string; tot?: string }): Promise<PlanningMatrixRow[]> => {
  const client = requireDb();
  // Alleen een welgevormde maand filtert; alles anders leest de hele matrix,
  // zodat een tikfout nooit stil een halflege planning oplevert.
  // `van`/`tot` (ronde 3): zelfde idee voor een dagvenster, bv. de dekking
  // over [from, to]. Beide moeten een échte ISO-dag zijn (source_date is een
  // date-kolom: een ongeldige waarde zou daar een fout geven waar de
  // JS-filter vroeger gewoon niets vond); anders geen grens.
  const grens = maandGrenzen(String(opts?.month ?? ''))
    ?? (isEchteIsoDag(opts?.van) && isEchteIsoDag(opts?.tot) ? { van: String(opts!.van), tot: String(opts!.tot) } : null);
  return paginatedFetch<PlanningMatrixRow>((from, to) => {
    let q = client
      .from('planning_matrix_rows')
      .select('*')
      .order('source_date', { ascending: true })
      .range(from, to);
    if (grens) q = q.gte('source_date', grens.van).lte('source_date', grens.tot);
    return q;
  });
};

/** De eigen roosterhistoriek gebruikt ook dagen buiten het openbare maandbord.
 * Haal hiervoor geen ruwe Excel-rijen of extra kolommen op. */
export const getPlanningBordRijen = () =>
  paginatedFetch<Pick<PlanningMatrixRow, 'source_date' | 'day_type' | 'assignments'>>((from, to) =>
    requireDb().from('planning_matrix_rows').select('source_date,day_type,assignments')
      .order('source_date', { ascending: true }).range(from, to));

/** Alleen welk dagtype de planning voor deze dagen draagt (kolom B), zonder de
 *  bezetting: wie alleen het dagtype nodig heeft, krijgt geen namen te lezen. */
export const getMatrixDagtypes = async (dagen: readonly string[]): Promise<{ datum: string; dagtype: string }[]> => {
  const { data, error } = await requireDb().from('planning_matrix_rows').select('source_date,day_type').in('source_date', dagen.filter((d) => isEchteIsoDag(d)));
  if (error) throw error;
  return (data ?? []).map((r) => ({ datum: String(r.source_date ?? '').slice(0, 10), dagtype: String(r.day_type ?? '').trim() }));
};

// Replace-semantiek: wis alle bestaande rijen, dan insert. Vroeger werd
// `upsert` gebruikt op `id`, maar omdat de ID-vorming verschilde tussen
// CSV- en XLSX-imports (verschillende rij-nummering), stapelden oude
// imports zich op als "ghost rows". Dat veroorzaakte 549 extra rijen
// over 549 ghost-datums. Nu maakt elke import schoon werk.
export const savePlanningMatrixRows = async (rows: PlanningMatrixRow[]) => {
  const client = requireDb();
  // Veiligheid: nooit wissen op een lege set — dat zou de volledige
  // matrixplanning wegvegen. De empty-check stond vroeger ná de delete, dus
  // een lege import wiste eerst alles en stopte dan (data-verlies).
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("Lege matrix-set geweigerd: dit zou de volledige matrixplanning wissen.");
  }
  // Voorkeur: atomair via de Postgres-functie; val enkel terug op het JS-pad
  // als die functie nog niet bestaat (SQL niet gedraaid).
  const { error: rpcError } = await client.rpc('replace_planning_matrix_rows', { rows });
  if (!rpcError) return;
  if (!isMissingDbFunction(rpcError)) throw rpcError;
  const { error: deleteError } = await client.from('planning_matrix_rows').delete().neq('id', '__never__');
  if (deleteError) throw deleteError;
  const { error: insertError } = await client.from('planning_matrix_rows').insert(rows);
  if (insertError) throw insertError;
};

/**
 * Periode-import: matrix + afgeleide planning atomair vervangen, maar ALLEEN
 * binnen het datumbereik van het aangeleverde bestand (RPC
 * replace_planning_and_matrix_periode leidt dat bereik zelf af uit min/max
 * source_date). Alles buiten het bereik blijft staan — zo kunnen twee
 * aansluitende maandplanningen ("actueel" en "vanaf september") naast elkaar
 * bestaan. Een lege shifts-set is toegestaan (import met enkel verlof-/
 * afwezigheidscodes): de planning binnen het bereik wordt dan bewust geleegd.
 *
 * Fallback zolang de RPC niet bestaat (migratie nog niet gedraaid): zelfde
 * periode-semantiek, maar niet-atomisch (losse delete/insert-calls). Bewust
 * NIET terugvallen op de oude alles-wissende replaces — de UI belooft
 * intussen dat de rest blijft staan.
 */
export const replacePlanningAndMatrix = async (rows: PlanningMatrixRow[], shifts: ShiftRecord[]) => {
  const client = requireDb();
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("Lege matrix-set geweigerd: er valt geen periode uit af te leiden.");
  }
  const { error: rpcError } = await client.rpc('replace_planning_and_matrix_periode', {
    matrix_rows: rows,
    shifts: Array.isArray(shifts) ? shifts : [],
  });
  if (!rpcError) return;
  if (!isMissingDbFunction(rpcError)) throw rpcError;
  console.warn('replace_planning_and_matrix_periode ontbreekt (migratie niet gedraaid?), val terug op het niet-atomische periode-pad.');
  const dates = rows.map((r) => String(r.source_date)).filter(Boolean).sort();
  const spanStart = dates[0];
  const spanEnd = dates[dates.length - 1];
  if (!spanStart || !spanEnd) {
    throw new Error("Matrixrijen zonder geldige source_date, periode niet af te leiden.");
  }
  const { error: matrixDeleteError } = await client
    .from('planning_matrix_rows').delete().gte('source_date', spanStart).lte('source_date', spanEnd);
  if (matrixDeleteError) throw matrixDeleteError;
  const { error: matrixInsertError } = await client.from('planning_matrix_rows').insert(rows);
  if (matrixInsertError) throw matrixInsertError;
  const { error: planningDeleteError } = await client
    .from('planning').delete().gte('date', spanStart).lte('date', spanEnd);
  if (planningDeleteError) throw planningDeleteError;
  if (Array.isArray(shifts) && shifts.length > 0) {
    const { error: planningInsertError } = await client.from('planning').insert(shifts);
    if (planningInsertError) throw planningInsertError;
  }
};

/** Wist matrixrijen op id, en alleen zolang er niemand op staat: kreeg een van die
 *  dagen intussen toch een dienst, dan blijft ze staan. */
export const wisLegeMatrixRijen = (ids: string[]) =>
  verwijderInStukken(requireDb(), 'planning_matrix_rows', 'id', ids, (q) => q.eq('assignments', '{}'));
