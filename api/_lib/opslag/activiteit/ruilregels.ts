import type { ActivityLogRecord, ActivityLogRow } from "../../types.js";
import { RUIL_BEKEKEN_ACTIE } from "../../../../shared/ruilVerloop.js";
import { paginatedFetch, requireDb } from "../basis.js";
import { toPublicActivityLog } from "./logboek.js";
import { IN_FILTER_MAX, inStukken } from "./stukken.js";

/**
 * Lege groepering per ruil-id, zonder prototype (beveiligingsscan 01-10). Het
 * id van een ruil kiest de aanvrager zelf (`RECORD_ID_RE` laat ook
 * `constructor`, `toString` en `__proto__` door). In een gewoon object is
 * `perSwap["constructor"]` de functie Object: `??= []` slaat dan niets op en
 * `.push` gooit, voor elke lezer van elke ruil. Zonder prototype bestaat er
 * alleen wat hier zelf in gezet is.
 */
const perRuilId = <T,>(): Record<string, T[]> => Object.create(null) as Record<string, T[]>;

/** Activiteitenlog van een reeks dienstruilen, oudste eerst — het verloop
 *  dat het weekoverzicht per wissel afdrukt. Eén query i.p.v. één per wissel:
 *  een drukke week telt al snel 20 wissels. Zonder "Dienstruil bekeken": het
 *  blad is een bewijsstuk van wat er gedaan is, niet van wie wanneer keek. */
export const getSwapHistories = async (
  swapIds: string[],
): Promise<Record<string, ActivityLogRecord[]>> => {
  const ids = [...new Set(swapIds.map((id) => String(id)).filter(Boolean))];
  if (ids.length === 0) return perRuilId<ActivityLogRecord>();
  const client = requireDb();
  // In stukken van 100 id's: PostgREST zet `in.(...)` in de querystring, en
  // sinds het overzicht een jaar mag beslaan (rapportgrens) past een drukke
  // periode niet meer in één URL. Per stuk oudste eerst; de groepering per
  // wissel hieronder houdt die volgorde.
  const stukken = await Promise.all(inStukken(ids, IN_FILTER_MAX).map((deel) =>
    paginatedFetch<ActivityLogRow>((from, to) =>
      client
        .from("activity_log")
        .select("*")
        .eq("entity_type", "swap")
        .in("entity_id", deel)
        .neq("action", RUIL_BEKEKEN_ACTIE)
        .order("created_at", { ascending: true })
        .range(from, to),
    deel.length * 40)));
  const rows = stukken.flat();
  const perSwap = perRuilId<ActivityLogRecord>();
  for (const id of ids) perSwap[id] = [];
  for (const row of rows) {
    const entry = toPublicActivityLog(row);
    const id = String(entry.entityId ?? "");
    if (perSwap[id]) perSwap[id].push(entry);
  }
  return perSwap;
};

/** Alleen de logregels die een ruil doorvoerden (`acties`), per gevraagde ruil,
 *  oudste eerst: het ruiloverzicht op dienstdatum (16-10) beslist daarmee
 *  welke ruilen erop staan. Unieke sortering (created_at + id) en geen limiet,
 *  want een overgeslagen regel haalt hier een ruil van het blad. */
export const getSwapDoorvoerRegels = async (
  swapIds: string[],
  acties: readonly string[],
): Promise<Record<string, ActivityLogRecord[]>> => {
  const ids = [...new Set(swapIds.map((id) => String(id)).filter(Boolean))];
  const perSwap = perRuilId<ActivityLogRecord>();
  if (ids.length === 0 || acties.length === 0) return perSwap;
  const client = requireDb();
  const stukken = await Promise.all(inStukken(ids, IN_FILTER_MAX).map((deel) =>
    paginatedFetch<ActivityLogRow>((from, to) =>
      client
        .from("activity_log")
        .select("*")
        .eq("entity_type", "swap")
        .in("entity_id", deel)
        .in("action", [...acties])
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to))));
  for (const id of ids) perSwap[id] = [];
  for (const row of stukken.flat()) {
    const entry = toPublicActivityLog(row);
    const id = String(entry.entityId ?? "");
    if (perSwap[id]) perSwap[id].push(entry);
  }
  return perSwap;
};

/** Zoveel ruil-id's gaan in één `in.(...)`-filter (PostgREST zet het in de
 *  querystring; 100 uuid's is ±4 kB). Meer id's = meer stukken, parallel
 *  (15-10): vroeger las de route boven dit aantal álle ruil-logregels ooit, en
 *  die verlopen nooit, dus dat groeide mee met elke ruil. Zonder id's (de
 *  rapporten) blijft het één lezing van alles. */
const VERLOOP_ID_FILTER_MAX = IN_FILTER_MAX;

export type SwapVerloopLogRegel = Pick<ActivityLogRecord, "createdAt" | "action" | "actorRole" | "actorName" | "details">;

/**
 * De logregels waaruit het verloop per persoon wordt afgeleid
 * (shared/ruilVerloop.ts), voor ALLE gevraagde ruilen in één query, gegroepeerd
 * per ruil-id en oudste eerst. `swapIds` weglaten = elke ruil (staf). Alleen
 * de kolommen die de afleiding nodig heeft.
 */
export const getSwapVerloopRegels = async (swapIds?: string[]): Promise<Record<string, SwapVerloopLogRegel[]>> => {
  const ids = swapIds ? [...new Set(swapIds.map((id) => String(id)).filter(Boolean))] : null;
  if (ids && ids.length === 0) return perRuilId<SwapVerloopLogRegel>();
  const client = requireDb();
  type Rij = Pick<ActivityLogRow, "id" | "created_at" | "action" | "actor_role" | "actor_name" | "details" | "entity_id">;
  const lees = (deel: string[] | null) => paginatedFetch<Rij>((from, to) => {
    let q = client
      .from("activity_log")
      .select("id, created_at, action, actor_role, actor_name, details, entity_id")
      .eq("entity_type", "swap");
    if (deel) q = q.in("entity_id", deel);
    // Unieke sortering (created_at + id), anders kan een paginagrens een regel
    // overslaan of dubbel geven.
    return q.order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to);
  });
  // Per stuk oudste eerst; de groepering per ruil hieronder houdt die volgorde,
  // want elke ruil zit in precies één stuk.
  const rows = ids
    ? (await Promise.all(inStukken(ids, VERLOOP_ID_FILTER_MAX).map(lees))).flat()
    : await lees(null);
  const gevraagd = ids ? new Set(ids) : null;
  const perSwap = perRuilId<SwapVerloopLogRegel>();
  for (const row of rows) {
    const id = String(row.entity_id ?? "");
    if (!id || (gevraagd && !gevraagd.has(id))) continue;
    (perSwap[id] ??= []).push({
      createdAt: row.created_at,
      action: row.action,
      actorRole: row.actor_role,
      actorName: row.actor_name,
      details: row.details,
    });
  }
  return perSwap;
};

/** Log-regels die een dienstwissel écht doorvoeren, binnen [vanIso, totIso).
 *  Dit is het antwoord op "welke wissels zijn die week uitgevoerd": niet de
 *  wissels die díe week in de planning stonden, maar de wissels die in dat
 *  venster in het portaal zijn doorgevoerd — goedkeuring van een ruil én de
 *  handmatige wissels van de planning. Oudste eerst (chronologisch, zoals het
 *  klassement ze wil). */
export const getSwapExecutions = async (
  vanIso: string,
  totIso: string,
  acties: string[],
): Promise<ActivityLogRecord[]> => {
  const client = requireDb();
  const rows = await paginatedFetch<ActivityLogRow>((from, to) =>
    client
      .from("activity_log")
      .select("*")
      .eq("entity_type", "swap")
      .in("action", acties)
      .gte("created_at", vanIso)
      .lt("created_at", totIso)
      .order("created_at", { ascending: true })
      .range(from, to),
  // Vangnet, geen verwachting: het venster is hoogstens 366 dagen en VHB voert
  // enkele wissels per week door.
  5000);
  return rows.map(toPublicActivityLog);
};
