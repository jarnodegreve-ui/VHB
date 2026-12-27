/**
 * Welke status een lijst dienstruilen mag dragen (POST /api/swaps, het adres
 * staat in ruilRoutes.ts). Vier regels, en de volgorde telt: de eerste die
 * weigert, bepaalt het antwoord. De tweede kijkt ook of het nummer van een
 * nieuwe ruil de juiste vorm heeft.
 *
 * De eerste twee kijken naar de hele lijst zoals ze binnenkwam, ook die van een
 * chauffeur. De laatste twee gelden alleen voor de planning. Dit leest niets uit
 * de database en wijzigt niets.
 */
import { STAF_BESLIS_STATUSSEN, beoordeelStafOvergang } from "../../shared/ruilOvergangen.js";
import { RECORD_ID_RE } from "./collectie.js";
import type { RuilFout } from "./ruilDoorvoer.js";
import { isStafRol, type AuthenticatedRequest, type SwapRecord } from "./types.js";

/** Waarom een status in `newData` niet mag, of null. `previousById` zijn alle
 *  ruilen zoals ze vóór dit verzoek waren. */
export const ruilStatusFout = ({ req, newData, previousById }: {
  req: AuthenticatedRequest;
  newData: any[];
  previousById: ReadonlyMap<string, SwapRecord>;
}): RuilFout | null => {
  // Beleid: een ruil rechtstreeks goedkeuren vanuit 'pending' (dus zonder
  // bevestiging van de collega) mag enkel een admin. Planners keuren pas
  // goed nadat de collega accepteerde ('accepted' → 'approved'). Zo wordt de
  // UI-keuze ook server-side afgedwongen, niet enkel via verborgen knoppen.
  if (req.appUser?.role !== "admin") {
    for (const next of newData) {
      const prev = previousById.get(String(next.id));
      if (prev && prev.status === "pending" && next.status === "approved") {
        return { status: 403, error: "Niet toegestaan: een ruil zonder bevestiging van de collega kan alleen een admin rechtstreeks goedkeuren." };
      }
    }
  }
  // Nieuwe records starten altijd als 'pending', voor elke rol. Eerst gold
  // dit alleen voor wie geen admin is (het bypass-gat: een planner stuurde
  // het pending-record onder een NIEUW id met status 'approved' in). Een
  // admin kon zo nog een record meteen als 'approved' aanmaken: dat werd
  // opgeslagen zonder doorvoer in de planning, en een planner kon het
  // daarna afhandelen, de laatste weg naar 'completed' zonder doorvoer
  // (01-10, tweede lezing). De app maakt via deze route alleen aanvragen
  // aan; een wissel door de planning zelf loopt via /api/admin/shift-swap.
  // Het id van een NIEUW record heeft voor elke rol dezelfde vaste vorm
  // (04-12; voor wie geen staf is keek ruilBewaarChauffeur.ts dat al eerder
  // na): zonder id werd het "undefined", en een id met een komma of
  // aanhalingsteken breekt later een filter op id. Een bestaand record houdt
  // het id dat het heeft.
  for (const next of newData) {
    if (previousById.has(String(next.id))) continue;
    if (next.status !== "pending") {
      return { status: 403, error: "Niet toegestaan: nieuwe wisselverzoeken starten als 'pending'." };
    }
    if (!RECORD_ID_RE.test(String(next.id ?? ""))) {
      return { status: 400, error: "Ongeldig aanvraag-id." };
    }
  }

  // 'accepted' ís de instemming van de aangezochte collega — geen enkele
  // stafrol mag hem schrijven, ook een admin niet. De regel hierboven
  // blokkeerde alleen de sprong pending → approved; via pending → accepted
  // → approved was instemming alsnog te vervalsen (zelfde gat als in
  // PATCH /api/swaps/:id). Een admin keurt zonder bevestiging goed via de
  // directe pending → approved-weg.
  if (isStafRol(req.appUser!.role)) {
    for (const next of newData) {
      const prev = previousById.get(String(next.id));
      if (String(next.status) === "accepted" && String(prev?.status ?? "") !== "accepted") {
        return { status: 403, error: "Niet toegestaan: alleen de aangezochte collega kan een ruil accepteren." };
      }
    }
  }

  // Statuswissels door de planning: dezelfde tabel als PATCH /api/swaps/:id
  // (shared/ruilOvergangen.ts). Nieuw sinds 01-10: afhandelen ('completed')
  // kan een planner alleen vanuit 'approved'; een admin mag een open ruil
  // rechtstreeks afhandelen, en dat loopt daarna als een goedkeuring
  // (controles, doorvoer, beslismoment, log en melding).
  //
  // Bewust NIET door de tabel: een open aanvraag die van status wisselt naar
  // iets wat geen beslissing is (van 'accepted' terug naar 'pending', of een
  // onbekende status). Deze route liet dat altijd toe en PATCH niet. Op 01-10
  // bleef dat verschil bewust staan, ook voor een goedgekeurde ruil. Die gaat
  // sinds 27-12 wel door de tabel (keuze van de planning): haar diensten zijn
  // verhuisd, en terug op open bleven ze dat, zonder dat iemand het nog zag.
  if (isStafRol(req.appUser!.role)) {
    const partij = req.appUser!.role === "admin" ? "admin" : "planner";
    for (const next of newData) {
      const prev = previousById.get(String(next.id));
      if (!prev || String(prev.status) === String(next.status)) continue;
      if (prev.status !== "approved" && !STAF_BESLIS_STATUSSEN.includes(String(next.status))) continue;
      const oordeel = beoordeelStafOvergang(partij, prev.status, next.status);
      if (!oordeel.ok) return { status: oordeel.status, error: oordeel.error };
    }
  }
  return null;
};
