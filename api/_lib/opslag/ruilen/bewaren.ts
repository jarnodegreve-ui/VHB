import { toDatabaseSwap, toPublicSwap } from "../../helpers.js";
import { verwijderInStukken } from "../activiteit.js";
import { requireDb } from "../basis.js";

export const saveSwapsData = async (data: any, idsToDelete: string[] = [], opties: { alleenPending?: boolean } = {}) => {
  const client = requireDb();
  const normalizedData = Array.isArray(data) ? data.map(toPublicSwap) : [];
  if (normalizedData.length > 0) {
    const { error } = await client.from('swaps').upsert(normalizedData.map(toDatabaseSwap));
    if (error) throw error;
  }
  // Intrekkingen: gevalideerd door de handler (zie POST /api/swaps).
  // alleenPending (chauffeur-pad): zelfde race-afdichting als saveLeaveData.
  await verwijderInStukken(client, 'swaps', 'id', idsToDelete.map(String), opties.alleenPending ? (q) => q.eq('status', 'pending') : undefined);
};

/**
 * Statuswissel van één ruil als compare-and-set (01-10): de rij wordt alleen
 * geschreven als ze nog de status heeft die de handler las. `false` = geen rij
 * geraakt, dus iemand anders besliste intussen (of trok de aanvraag in); de
 * rij blijft dan zoals ze is.
 *
 * Tot 01-10 schreven beide ruilroutes de hele rij met een onvoorwaardelijke
 * upsert, ná hun controle op een eerder gelezen momentopname. Twee beslissingen
 * die elkaar kruisten (de chauffeur trekt in terwijl de planner goedkeurt)
 * konden zo eindigen op `cancelled` met een verplaatste dienst.
 *
 * `target_seen_at` schrijft dit pad nooit: die kolom is van `markSwapTargetSeen`,
 * en een bevestiging die net binnenkwam mag niet door de momentopname van een
 * beslissing overschreven worden.
 */
export const schrijfSwapAlsStatus = async (swap: any, verwachteStatus: string): Promise<boolean> => {
  const client = requireDb();
  const { id, target_seen_at: _vanDeOntvanger, ...rij } = toDatabaseSwap(toPublicSwap(swap));
  const { data, error } = await client
    .from('swaps')
    .update(rij)
    .eq('id', id)
    .eq('status', String(verwachteStatus))
    .select('id');
  if (error) throw error;
  return (data ?? []).length > 0;
};

/** Nieuwe ruilen: een insert, geen upsert. Bestaat het id intussen al, dan
 *  gooit de database (23505) in plaats van de bestaande rij te overschrijven. */
export const voegSwapsToe = async (swaps: any[]): Promise<void> => {
  if (swaps.length === 0) return;
  const client = requireDb();
  const { error } = await client.from('swaps').insert(swaps.map(toPublicSwap).map(toDatabaseSwap));
  if (error) throw error;
};

/**
 * Gezien-bevestiging van de ontvangende chauffeur op een doorgevoerde wissel.
 * Directe kolom-update (niet via saveSwapsData): het bevestig-endpoint is de
 * enige schrijver en de array-route behoudt altijd de opgeslagen waarde.
 */
export const markSwapTargetSeen = async (swapId: string, seenAtIso: string): Promise<void> => {
  const client = requireDb();
  const { error } = await client
    .from('swaps')
    .update({ target_seen_at: seenAtIso })
    .eq('id', String(swapId));
  if (error) throw error;
};
