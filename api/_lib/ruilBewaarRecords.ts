/**
 * De records van een lijst dienstruilen zoals ze opgeslagen worden (POST
 * /api/swaps, het adres staat in ruilRoutes.ts). Wat de client stuurt is een
 * voorstel: de dag en het nummer van de dienst en de momenten komen van de
 * server. Bij een ruil die er al is, geldt dat ook voor het type en, zodra ze
 * niet meer openstaat, voor de voorwaarden.
 *
 * Dit leest alleen de aangeboden dienst van een nieuwe ruil, en schrijft niets.
 */
import { normalizeSwapType } from "./helpers.js";
import type { RuilFout } from "./ruilDoorvoer.js";
import { getShiftById } from "./storage.js";
import type { SwapRecord } from "./types.js";

/** Bovengrens van de vrije reden bij een ruilverzoek (zoals de toelichting bij verlof). */
const MAX_REDEN = 1000;

/** Verwijdert de snake_case-databasealiassen uit een client-swaprecord, zodat
 *  alleen de camelCase-API-velden overblijven (zie toPublicSwap in helpers). */
const SWAP_DB_ALIASSEN = ["shiftid", "requesterid", "targetdriverid", "createdat", "decidedat", "return_date", "return_code", "swap_type", "shift_date", "shift_line", "target_seen_at"] as const;

const stripSwapAliassen = (record: any): any => {
  if (!record || typeof record !== "object") return record;
  const schoon: Record<string, unknown> = { ...record };
  for (const alias of SWAP_DB_ALIASSEN) delete schoon[alias];
  // `verloop` is door GET /api/swaps afgeleid uit het activiteitenlog en komt
  // met de array-save gewoon terug van de client: het is nooit invoer.
  delete schoon.verloop;
  // Idem voor `rust`: door de server nagerekend, nooit invoer.
  delete schoon.rust;
  return schoon;
};

/** De records om te schrijven, of waarom er één niet kan. `previousById` zijn
 *  alle ruilen zoals ze vóór dit verzoek waren. */
export const ruilRecordsVoorOpslag = async ({ recordsToWrite, previousById }: {
  recordsToWrite: any[];
  previousById: ReadonlyMap<string, SwapRecord>;
}): Promise<{ fout: RuilFout } | { finalRecords: any[] }> => {
  // Het ruiltype ligt vast bij het indienen. Bestaande records erven dus
  // altijd het opgeslagen type: een client die het veld niet meestuurt
  // (oudere bundel uit de PWA-cache) mag een overname niet stil naar een
  // 1-op-1 ruil omzetten. shift_date/shift_line komen NOOIT van de client:
  // nieuw = server-side uit de planning-rij, bestaand = opgeslagen waarde —
  // dit is de sleutel voor de automatische planning-doorvoer erna.
  const finalRecords: any[] = [];
  const nu = new Date().toISOString();
  for (const rauw of recordsToWrite) {
    // Alleen de bekende camelCase-velden gaan door. saveSwapsData haalt de
    // records door toPublicSwap, en die valt voor élk veld terug op de
    // snake_case-databasekolom (target_seen_at, decidedat, ...). Een client
    // die zo'n alias meestuurde omzeilde daarmee de server-overrides
    // hieronder: targetSeenAt werd wel op prev gezet, maar target_seen_at
    // bleef in de spread staan en werd alsnog de Gezien-bevestiging
    // (security-audit 07-09, bevinding 4).
    const n = stripSwapAliassen(rauw);
    const prev = previousById.get(String(n.id));
    // Vrije tekst begrensd (05-11): de reden komt in mails, pushes en het log.
    if ((!prev || String(prev.reason ?? "") !== String(n.reason ?? "")) && String(n.reason ?? "").length > MAX_REDEN) {
      return { fout: { status: 400, error: `De reden is te lang (maximaal ${MAX_REDEN} tekens).` } };
    }
    let shiftDate = prev?.shiftDate;
    let shiftLine = prev?.shiftLine;
    if (!prev) {
      const offeredShift = await getShiftById(String(n.shiftId ?? ""));
      shiftDate = offeredShift?.date || undefined;
      shiftLine = offeredShift?.line || undefined;
    }
    // Zodra de collega heeft ingestemd (status niet meer 'pending') liggen
    // de vóórwaarden van de ruil vast — alleen status en beslismoment mogen
    // daarna nog wijzigen.
    //
    // Zonder deze bevriezing kon een planner een geaccepteerde ruil eerst
    // inhoudelijk herschrijven (andere collega, andere tegenprestatie) en
    // hem dan goedkeuren. Geen enkele guard hield dat tegen — er wordt geen
    // 'accepted' geschreven en er is geen pending → approved-sprong —
    // terwijl de doorvoer wél de gewijzigde voorwaarden uitvoert en de log
    // "Dienstruil goedgekeurd" noteert alsof de collega daarmee instemde.
    const bevroren = prev && String(prev.status) !== "pending"
      ? {
          shiftId: prev.shiftId,
          requesterId: prev.requesterId,
          targetDriverId: prev.targetDriverId,
          returnDate: prev.returnDate,
          returnCode: prev.returnCode,
          // Ook reason en createdAt liggen vast: de reden draagt bij een
          // handmatige admin-wissel de attributie ("Handmatige wissel door
          // …") — herschrijfbaar laten zou een planner de zichtbare
          // uitvoerder laten wegpoetsen. Het chauffeur-pad bevroor deze
          // velden al (immutable-lijst in ruilBewaarChauffeur.ts).
          reason: prev.reason,
          createdAt: prev.createdAt,
        }
      : {};
    // decidedAt server-gezaghebbend (spiegel van de PATCH-route): een reeds
    // besliste ruil behoudt zijn oorspronkelijke tijdstip (niet herschrijfbaar
    // via een latere array-save), een verse beslissing krijgt het servertijd-
    // stip, en 'accepted'/ongewijzigd 'pending' hebben geen beslismoment.
    const wasBeslist = prev && String(prev.status) !== "pending" && String(prev.status) !== "accepted";
    const wordtBeslist = String(n.status) !== "pending" && String(n.status) !== "accepted";
    const decidedAtDef = wasBeslist
      ? prev!.decidedAt
      : (wordtBeslist ? new Date().toISOString() : (prev?.decidedAt ?? undefined));
    finalRecords.push({
      ...n,
      ...bevroren,
      swapType: normalizeSwapType(prev ? prev.swapType : n.swapType),
      shiftDate,
      shiftLine,
      // createdAt is van de server (05-11): nieuw = nu, bestaand = de
      // opgeslagen waarde (voor een niet-open ruil bevroor dat al).
      createdAt: prev ? (prev.createdAt ?? nu) : nu,
      decidedAt: decidedAtDef,
      // Gezien-bevestiging is nooit client-schrijfbaar via deze route: de
      // opgeslagen waarde wint altijd (nieuw record = nog niet bevestigd).
      targetSeenAt: prev?.targetSeenAt,
    });
  }
  return { finalRecords };
};
