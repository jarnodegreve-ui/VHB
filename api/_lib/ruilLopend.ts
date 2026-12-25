/**
 * Loopt er voor een dienst al een ruilverzoek? POST /api/swaps (ruilRoutes.ts)
 * vraagt het voor elke nieuwe aanvraag, van een chauffeur en van de planning.
 */
import { toLookupToken } from "./helpers.js";
import type { SwapRecord } from "./types.js";

export const LOOPT_AL_FOUT = "Voor deze dienst loopt al een ruilverzoek, ook als dat over een ander deel van dezelfde dienst gaat. Trek dat eerst in of wacht de beslissing af.";

/** De vraag zelf, op alle ruilen zoals ze vóór dit verzoek waren. */
export const lopendeRuilen = (previousSwaps: SwapRecord[]) => {
  // Eén lopende ruil per dienst — voorkomt dat twee gelijktijdige verzoeken
  // voor dezelfde shift allebei blijven lopen of goedgekeurd raken.
  //
  // BEWUST zonder 'approved': sinds de planning-doorvoer (#289) verhuist een
  // goedgekeurde ruil de dienst écht naar de collega, maar de rij-id blijft
  // de oorspronkelijke chauffeur bevatten. Stond 'approved' er nog in, dan
  // blokkeerde die afgehandelde ruil voor eeuwig élk nieuw verzoek voor
  // dezelfde shiftId — de nieuwe eigenaar kon de dienst dus nooit doorgeven
  // of terugruilen (409). Dat een dienst niet twee keer tegelijk weggegeven
  // wordt, bewaakt de eigendomscheck al: alleen de húidige
  // eigenaar kan hem aanbieden.
  const OPEN_SWAP_STATES = new Set(["pending", "accepted"]);
  // Exclusiviteit geldt per VOLLEDIGE dienst (datum + dienstnummer), niet per
  // planning-rij: een gesplitste dienst staat als meerdere rijen in de
  // planning, dus een check op shiftId sloot alleen dát deel af en op het
  // tweede deel kon een tweede verzoek starten — terwijl de doorvoer altijd
  // de hele dienst verplaatst. Jarno 18-09: meerdere wissels ná elkaar op
  // dezelfde dienst mogen, twee tegelijk op delen van één dienst niet.
  const dienstSleutelVan = (date: unknown, line: unknown) => {
    const dag = String(date ?? "").trim();
    const nummer = toLookupToken(String(line ?? ""));
    return dag && nummer ? `${dag}__${nummer}` : "";
  };
  const openDienstSleutels = new Set<string>();
  const openShiftIds = new Set<string>();
  for (const s of previousSwaps) {
    if (!OPEN_SWAP_STATES.has(String(s.status))) continue;
    const sleutel = dienstSleutelVan(s.shiftDate, s.shiftLine);
    if (sleutel) openDienstSleutels.add(sleutel);
    // Vangnet voor records van vóór de shift_info-migratie: die dragen geen
    // datum/dienstnummer, daar blijft de rij-id het enige aanknopingspunt.
    openShiftIds.add(String(s.shiftId));
  }
  /** Loopt er al een verzoek voor deze dienst? `shift` komt van de server
   *  (getShiftById), nooit uit de payload: anders ontwijkt een verzonnen
   *  shiftDate de controle. */
  return (shiftId: unknown, shift: { date: string; line: string } | null) => {
    const sleutel = dienstSleutelVan(shift?.date, shift?.line);
    return (!!sleutel && openDienstSleutels.has(sleutel)) || openShiftIds.has(String(shiftId ?? ""));
  };
};
