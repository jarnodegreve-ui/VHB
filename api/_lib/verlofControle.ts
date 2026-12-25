/**
 * Wat er in een lijst met verlof mag staan, en van wie. Het adres dat zo'n
 * lijst bewaart, POST /api/leave, staat in verlofRoutes.ts en roept dit in deze
 * volgorde op:
 *
 *  1. wie mag wat toevoegen of weglaten: `eigenAanvragen` voor wie geen staf
 *     is, `stafWijzigingen` voor planner en admin;
 *  2. wat al afgehandeld is, verandert niet meer van status: `verlofStatusFout`;
 *  3. de toelichting, de datums en de soort: `verlofInhoudFout`;
 *  4. de velden die de server zelf zet: `metServervelden`.
 *
 * Elke controle loopt over alle records voor de volgende begint. Zijn er twee
 * redenen om te weigeren, dan geldt dus de eerste controle, niet het eerste
 * record. Niets hier leest of schrijft in de database.
 */
import { isIsoDag } from "../../shared/rapporten/periode.js";
import { verlofGrensFout } from "../../shared/verlofGrens.js";
import { RECORD_ID_RE, type VeldGrenzen } from "./collectie.js";
import { LEAVE_TYPE_LABEL, brusselsDay } from "./helpers.js";
import type { LeaveRecord } from "./types.js";
import { parseBeslisReden } from "./verlofBeslissing.js";

/** Bovengrens van de vrije toelichting bij een aanvraag of ziekmelding. */
export const MAX_TOELICHTING = 1000;
/** Elk veld van een verlofaanvraag in de lijst-save: vorm altijd, lengte voor
 *  wat nieuw is of wijzigt. Toelichting en weigerreden hebben verderop hun
 *  eigen grens. createdAt zet de server zelf en staat er alleen voor de vorm:
 *  zo krijgt elk veld van het record dezelfde toets, ook wat geen invoer is. */
export const VERLOF_VELD_GRENZEN: VeldGrenzen = {
  id: 64,
  userId: 200,
  startDate: 32,
  endDate: 32,
  type: 32,
  status: 32,
  comment: Infinity,
  createdAt: Infinity,
  decidedAt: 64,
  beslisReden: Infinity,
};
/** De kolomnamen van de database zijn nooit invoer: `toPublicLeave` valt voor
 *  elk veld terug op zijn kolomnaam, en zo kwam een waarde die de route op de
 *  camelCase-naam leegmaakt (de weigerreden van een nieuwe aanvraag) langs de
 *  kolomnaam toch in de database (zelfde regel als stripSwapAliassen). */
const LEAVE_DB_ALIASSEN = ["userid", "startdate", "enddate", "createdat", "decidedat", "beslisreden"] as const;
export const stripLeaveAliassen = (record: Record<string, unknown>): Record<string, unknown> => {
  if (!LEAVE_DB_ALIASSEN.some((alias) => alias in record)) return record;
  const schoon: Record<string, unknown> = { ...record };
  for (const alias of LEAVE_DB_ALIASSEN) delete schoon[alias];
  return schoon;
};

/**
 * Zoveel nieuwe aanvragen mag een niet-stafgebruiker in één verzoek indienen
 * (beveiligingsscan 01-10). Het formulier stuurt er altijd precies één (de
 * eigen lijst plus de nieuwe aanvraag; er is geen bulkinvoer en geen
 * wachtrij die aanvragen opspaart). Vijf laat wat marge en houdt een
 * nagemaakt verzoek klein: elke nieuwe aanvraag is een logregel, een push
 * naar alle planners.
 */
const MAX_NIEUWE_AANVRAGEN_PER_VERZOEK = 5;

// Alleen eigen sleutels: `LEAVE_TYPE_LABEL["constructor"]` is een functie
// van Object, geen label (zie `verlofInhoudFout`).
export const kentVerloftype = (t: unknown) => Object.hasOwn(LEAVE_TYPE_LABEL, String(t ?? ""));

type VerlofFout = { status: number; error: string };
/** Alle verlof zoals het vóór dit verzoek was, op nummer. */
export type VorigVerlof = ReadonlyMap<string, LeaveRecord>;

// Wat er werkelijk weggeschreven wordt. Planner/admin schrijven de hele
// payload (vertrouwde rol); voor een chauffeur bouwen we — net als bij
// /api/swaps — enkel de records op die hij/zij legitiem toevoegt, en
// droppen we echo's van bestaande records. Zo geeft een stale echo geen
// vals 403 en overschrijft hij nooit een gelijktijdige planner-beslissing
// (TOCTOU-clobber).
type VerlofWijzigingen = { recordsToWrite: any[]; leaveIdsToDelete: string[] };

/** Voor wie geen staf is: alleen eigen aanvragen, en alleen wachtende. */
export const eigenAanvragen = (newData: any[], previousById: VorigVerlof, selfId: string): { fout: VerlofFout } | VerlofWijzigingen => {
  const leaveIdsToDelete: string[] = [];
  const newById = new Map(newData.map((r: any) => [String(r.id), r]));

  for (const [id, prev] of previousById) {
    if (!newById.has(String(id))) {
      // GET /api/leave is voor chauffeurs gescoped op eigen records:
      // verlof van collega's zit dus nooit in hun payload en mag hier
      // niet als 'intrekking' gelden — anders krijgt elke chauffeur
      // 403 zodra een collega ook maar één verlofrecord heeft.
      if (String(prev.userId) !== selfId) continue;
      // Alleen eigen pending-aanvragen die de chauffeur weglaat = intrekking.
      // Een weggelaten al-besliste eigen aanvraag (bv. stale sessie)
      // negeren we bewust i.p.v. 403 — beslissen doet de chauffeur toch niet.
      if (prev.status === "pending") leaveIdsToDelete.push(String(id));
    }
  }

  const chauffeurWrites: any[] = [];
  for (const next of newData) {
    // Echo van een bestaand record wordt NOOIT (her)geschreven: chauffeurs
    // mochten bestaande aanvragen sowieso niet bewerken. Enkel écht nieuwe.
    if (previousById.has(String(next.id))) continue;
    if (String(next.userId) !== selfId) {
      return { fout: { status: 403, error: "Niet toegestaan: je kan alleen voor jezelf verlof aanvragen." } };
    }
    if (next.status !== "pending") {
      return { fout: { status: 403, error: "Niet toegestaan: nieuwe verlofaanvragen starten als 'pending'." } };
    }
    // Ziekte is geen aanvraag (Jarno 06-10): een chauffeur meldt zich
    // telefonisch ziek bij de planning, die registreert het.
    if (String(next.type) === "ziekte") {
      return { fout: { status: 403, error: "Ziek melden gaat via de planning, niet via een verlofaanvraag." } };
    }
    if (!RECORD_ID_RE.test(String(next.id ?? ""))) {
      return { fout: { status: 400, error: "Ongeldig aanvraag-id." } };
    }
    if (next.decidedAt) {
      return { fout: { status: 403, error: "Niet toegestaan: nieuwe aanvraag mag geen beslismoment hebben." } };
    }
    // De weigerreden is van de beslisser, nooit van de aanvrager.
    chauffeurWrites.push({ ...next, beslisReden: undefined });
    if (chauffeurWrites.length > MAX_NIEUWE_AANVRAGEN_PER_VERZOEK) {
      return { fout: { status: 400, error: `Je kan hoogstens ${MAX_NIEUWE_AANVRAGEN_PER_VERZOEK} verlofaanvragen tegelijk indienen.` } };
    }
  }
  return { recordsToWrite: chauffeurWrites, leaveIdsToDelete };
};

/** Voor planner en admin: de lijst is volledig, wat ontbreekt gaat weg. */
export const stafWijzigingen = (newData: any[], previousById: VorigVerlof): { fout: VerlofFout } | VerlofWijzigingen => {
  const payloadLeaveIds = new Set(newData.map((r: any) => String(r.id)));
  const leaveIdsToDelete: string[] = [];
  // Planner/admin: alles wat uit de (volledige) payload is weggelaten is
  // een bewuste verwijdering door een vertrouwde rol.
  for (const [id] of previousById) {
    if (!payloadLeaveIds.has(String(id))) leaveIdsToDelete.push(String(id));
  }
  // Het id van een NIEUW record heeft voor elke rol dezelfde vaste vorm
  // (04-12): zonder id werd het "undefined", en een id met een komma of
  // aanhalingsteken breekt later een filter op id. Een bestaand record
  // houdt het id dat het heeft.
  for (const next of newData) {
    if (!previousById.has(String(next.id)) && !RECORD_ID_RE.test(String(next.id ?? ""))) {
      return { fout: { status: 400, error: "Ongeldig aanvraag-id." } };
    }
  }
  return { recordsToWrite: newData, leaveIdsToDelete };
};

// State-machine (zelfde regel als de PATCH-route en de swaps-array-route):
// een afgewezen of geannuleerde aanvraag is een eindstation. Zonder deze
// guard kon een planner-save (of stale client) rejected → approved zetten,
// mét goedkeuringsmail, zonder dat iemand het als heropening herkende.
// approved → cancelled blijft toegestaan ("Verlof annuleren").
export const verlofStatusFout = (recordsToWrite: any[], previousById: VorigVerlof): VerlofFout | null => {
  for (const next of recordsToWrite) {
    const prev = previousById.get(String(next.id));
    if (prev && String(next.status) !== String(prev.status) && ["rejected", "cancelled"].includes(String(prev.status))) {
      return { status: 409, error: "Deze verlofaanvraag is al afgehandeld en kan niet meer van status veranderen." };
    }
  }
  return null;
};

// Domeinvalidatie (álle rollen, óók op gewijzigde bestaande records):
// alle afgeleide logica (bezetting, conflictdetectie, agenda-feed)
// vergelijkt datums als strings — één kapotte datum maakt een aanvraag
// daar stil onzichtbaar terwijl hij wél goedgekeurd blijft. Voorheen
// sloeg deze lus bestaande records over (`previousById.has → continue`),
// zodat een planner-save de periode van bestaand verlof onbewaakt kon
// verzetten. Ongewijzigde records overslaan blijft (idempotente echo's,
// en oude records met een verouderd formaat mogen niet retro-falen).
//
// Invoergrenzen (beveiligingsscan 01-10, regel Jarno 02-10), voor elke
// rol en alleen voor een datum die in dit verzoek nieuw is of wijzigt:
// het moet een echte kalenderdag zijn (het patroon liet 9999-99-99 door),
// en het einde ligt uiterlijk op 31 december van volgend jaar (Brussels
// jaar). Een bestaand record waarvan de datums niet veranderen blijft
// passeren, wat er ook in staat.
export const verlofInhoudFout = (recordsToWrite: any[], previousById: VorigVerlof, selfId: string): VerlofFout | null => {
  const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
  const vandaag = brusselsDay(new Date().toISOString());
  const ongewijzigd = (a: any, b: any) =>
    a && String(a.startDate) === String(b.startDate) &&
    String(a.endDate) === String(b.endDate) &&
    String(a.type) === String(b.type);
  for (const next of recordsToWrite) {
    const prev = previousById.get(String(next.id));
    // Vrije tekst begrensd (05-11), zoals de ziekmelding: de toelichting
    // komt in mails, pushes en het log terecht. Alleen voor een nieuwe of
    // gewijzigde toelichting (een oude lange tekst blokkeert geen
    // datumwijziging), en vóór de kortsluiting hieronder, want die kijkt
    // alleen naar datums en type.
    if ((!prev || String(prev.comment ?? "") !== String(next.comment ?? "")) && String(next.comment ?? "").length > MAX_TOELICHTING) {
      return { status: 400, error: `De toelichting is te lang (maximaal ${MAX_TOELICHTING} tekens).` };
    }
    if (prev && ongewijzigd(prev, next)) continue;
    const start = String(next.startDate ?? "");
    const end = String(next.endDate ?? "");
    const startVerschoven = !prev || String(prev.startDate) !== start;
    const eindVerschoven = !prev || String(prev.endDate) !== end;
    if (!ISO_DAY.test(start) || !ISO_DAY.test(end) || (startVerschoven && !isIsoDag(start)) || (eindVerschoven && !isIsoDag(end))) {
      return { status: 400, error: "Ongeldige datum in de aanvraag." };
    }
    if (end < start) {
      return { status: 400, error: "De einddatum ligt vóór de startdatum." };
    }
    const grensFout = eindVerschoven ? verlofGrensFout(end, vandaag) : null;
    if (grensFout) {
      return { status: 400, error: grensFout };
    }
    // Een eigen aanvraag (voor jezelf, elke rol, ook een admin) kan niet in
    // het verleden starten: dezelfde regel als het formulier, nu ook op de
    // server (Jarno 23-09). Geldt voor een nieuwe aanvraag en voor een eigen
    // aanvraag waarvan de start verschuift. Verlof dat staf namens een
    // chauffeur vastlegt (registratie, de bestaande rolgebonden flow: "hij
    // belde het vorige week door") valt hier buiten; een nieuwe uitzondering
    // voor retroactief eigen verlof hoort in een aparte beheerflow.
    const eigen = String(next.userId ?? "") === selfId;
    if (eigen && startVerschoven && start < vandaag) {
      return { status: 400, error: "Je kan geen verlof aanvragen in het verleden." };
    }
    if (!kentVerloftype(next.type)) {
      return { status: 400, error: "Ongeldig verloftype." };
    }
  }
  return null;
};

// Een reden hoort alleen bij een afwijzing (zelfde regel als de PATCH-
// route); bij elke andere status valt hij weg, ook bij een stale echo.
// createdAt is van de server (05-11): nieuw = nu, bestaand = de
// opgeslagen waarde, nooit wat de client meestuurt.
export const metServervelden = (recordsToWrite: any[], previousById: VorigVerlof): any[] => {
  const nu = new Date().toISOString();
  return recordsToWrite.map((r) => {
    const prev = previousById.get(String(r.id));
    const basis = { ...r, createdAt: prev ? (prev.createdAt ?? nu) : nu };
    if (String(r.status) !== "rejected") return { ...basis, beslisReden: undefined };
    const geparsed = parseBeslisReden(r.beslisReden);
    return { ...basis, beslisReden: "error" in geparsed ? undefined : geparsed.reden };
  });
};
