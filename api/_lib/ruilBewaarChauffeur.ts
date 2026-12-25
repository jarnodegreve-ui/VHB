/**
 * Wat een chauffeur (of technieker) in de lijst dienstruilen mag wijzigen: een
 * eigen open aanvraag intrekken, een nieuwe indienen, en antwoorden op een
 * vraag van een collega. Het adres, POST /api/swaps, staat in ruilRoutes.ts.
 *
 * Alleen wat hier in `writes` komt, wordt bewaard. Al de rest van de lijst is
 * een kopie van wat de server al had: alleen de eerste twee regels over de
 * status (ruilBewaarRegels.ts) kijken daar nog naar. Dit leest alleen.
 */
import { brusselseMinuten, dienstGereden } from "../../shared/dienstGereden.js";
import { magRuilOvergang } from "../../shared/ruilOvergangen.js";
import { RECORD_ID_RE } from "./collectie.js";
import { brusselsDay, normalizeSwapType } from "./helpers.js";
import type { RuilFout } from "./ruilDoorvoer.js";
import { LOOPT_AL_FOUT, type lopendeRuilen } from "./ruilLopend.js";
import { getShiftById, getShiftsOnDate, getUsersData } from "./storage.js";
import type { SwapRecord } from "./types.js";

/** Wat er geschreven en ingetrokken wordt, of waarom iets niet mag.
 *  `vensterById` zijn alle ruilen in het venster, ook die van anderen: de
 *  chauffeur kreeg daarvan alleen de eigen ruilen te zien. `previousById` zijn
 *  alle ruilen zoals ze vóór dit verzoek waren. */
export const chauffeurWijzigingen = async ({ selfId, newData, newById, previousById, vensterById, looptAlEenVerzoek }: {
  selfId: string;
  newData: any[];
  newById: ReadonlyMap<string, any>;
  previousById: ReadonlyMap<string, SwapRecord>;
  vensterById: ReadonlyMap<string, SwapRecord>;
  looptAlEenVerzoek: ReturnType<typeof lopendeRuilen>;
}): Promise<{ fout: RuilFout } | { writes: any[]; swapIdsToDelete: string[] }> => {
  const writes: any[] = [];
  const swapIdsToDelete: string[] = [];

  // Verwijderingen: alleen eigen pending-aanvragen mogen weg, en alleen
  // binnen het venster (het archief krijgt de client nooit).
  for (const [id, prev] of vensterById) {
    if (!newById.has(id)) {
      // GET /api/swaps is voor chauffeurs gescoped op ruilen waar ze
      // zélf bij betrokken zijn — andermans ruilen ontbreken dus altijd
      // in hun payload en zijn géén intrekking.
      const involved = String(prev.requesterId) === selfId || String(prev.targetDriverId ?? "") === selfId;
      if (!involved) continue;
      if (String(prev.requesterId) !== selfId || prev.status !== "pending") {
        return { fout: { status: 403, error: "Niet toegestaan: je kan alleen je eigen openstaande wisselverzoeken intrekken." } };
      }
      swapIdsToDelete.push(String(id));
    }
  }

  // Toevoegingen + wijzigingen. Users éénmalig vooraf: dit stond eerst
  // per nieuw record ín de loop (volledige gepagineerde users-fetch per
  // ruilverzoek).
  const allUsersForSwapChecks = await getUsersData();
  for (const next of newData) {
    const prev = previousById.get(String(next.id));
    if (!prev) {
      if (String(next.requesterId) !== selfId) {
        return { fout: { status: 403, error: "Niet toegestaan: je kan alleen voor jezelf een wisselverzoek indienen." } };
      }
      if (next.status !== "pending") {
        return { fout: { status: 403, error: "Niet toegestaan: nieuwe wisselverzoeken starten als 'pending'." } };
      }
      if (!next.targetDriverId || String(next.targetDriverId).trim() === "") {
        return { fout: { status: 400, error: "Selecteer een collega aan wie je de dienstruil aanvraagt." } };
      }
      if (String(next.targetDriverId) === selfId) {
        return { fout: { status: 400, error: "Je kan geen dienstruil aan jezelf aanvragen." } };
      }
      if (!RECORD_ID_RE.test(String(next.id ?? ""))) {
        return { fout: { status: 400, error: "Ongeldig aanvraag-id." } };
      }
      // Bij een overname (ruil zonder tegenprestatie) is er bewust géén
      // terugruil; de eigenlijke voorwaarde — de collega staat die dag op
      // vrij/bv/tk/ta — wordt rol-onafhankelijk gecontroleerd in ruilAanvraag.ts.
      if (normalizeSwapType(next.swapType) === "ruil"
        && (!next.returnCode || String(next.returnCode).trim() === "" || !next.returnDate || String(next.returnDate).trim() === "")) {
        return { fout: { status: 400, error: "Kies wat je in ruil neemt (een dienst of een vrije dag van de collega)." } };
      }

      if (next.decidedAt) {
        return { fout: { status: 403, error: "Niet toegestaan: nieuwe aanvraag mag geen beslismoment hebben." } };
      }
      // Eigendom: de aangeboden dienst moet van de aanvrager zelf zijn
      // (anders kan je andermans dienst te ruil zetten) en de collega
      // moet een bestaande, actieve gebruiker zijn.
      const offeredShift = await getShiftById(String(next.shiftId ?? ""));
      if (!offeredShift || String(offeredShift.driverId) !== selfId) {
        return { fout: { status: 403, error: "Niet toegestaan: je kan alleen je eigen dienst te ruil aanbieden." } };
      }
      // Een gereden dienst (laatste deel voorbij, Brusselse klok) is niet
      // meer te ruilen: dezelfde regel als de ruilknop in het rooster
      // (shared/dienstGereden.ts, J 24-09). De delen van een gesplitste
      // dienst delen datum en dienstnummer; het laatste einde telt.
      const delenVanDienst = (await getShiftsOnDate(offeredShift.date)).filter((s) => String(s.driverId) === selfId && s.line === offeredShift.line);
      if (dienstGereden({ date: offeredShift.date, delen: delenVanDienst.length ? delenVanDienst : [offeredShift] }, brusselsDay(new Date().toISOString()), brusselseMinuten())) {
        return { fout: { status: 400, error: "Deze dienst is al gereden en kan niet meer geruild worden." } };
      }
      // Exclusiviteit per dienst, dus ook over de delen van een
      // gesplitste dienst heen (offeredShift komt van de server).
      if (looptAlEenVerzoek(next.shiftId, offeredShift)) {
        return { fout: { status: 409, error: LOOPT_AL_FOUT } };
      }
      const targetUser = allUsersForSwapChecks.find((u: any) => String(u.id) === String(next.targetDriverId));
      if (!targetUser || targetUser.isActive === false) {
        return { fout: { status: 400, error: "De gekozen collega bestaat niet (meer) of is inactief." } };
      }
      writes.push(next);
    } else {
      // De aangeduide collega mag een aan hem/haar gerichte, openstaande
      // ruil accepteren (pending → accepted) of weigeren (pending → rejected).
      // Definitieve goedkeuring blijft bij planner/admin (rij-/rusttijden).
      const selfIsTarget = String(prev.targetDriverId ?? "") === selfId;
      const selfIsRequester = String(prev.requesterId) === selfId;
      const isColleagueResponse =
        selfIsTarget && !selfIsRequester &&
        magRuilOvergang("collega", prev.status, next.status);

      if (isColleagueResponse) {
        // Enkel status (+ decidedAt bij weigeren) mag wijzigen; de rest niet.
        const immutable = ["shiftId", "requesterId", "targetDriverId", "createdAt", "reason", "returnDate", "returnCode"] as const;
        for (const f of immutable) {
          if (String((next as any)[f] ?? "") !== String((prev as any)[f] ?? "")) {
            return { fout: { status: 403, error: "Niet toegestaan: je mag een aanvraag alleen accepteren of weigeren." } };
          }
        }
        // Het ruiltype is eveneens onveranderlijk, maar tolerant voor een
        // oudere client uit de PWA-cache die het veld nog niet kent:
        // ontbreekt het, dan is dat géén wijziging — en we schrijven altijd
        // het opgeslagen type terug, zodat een overname niet stil naar een
        // 1-op-1 ruil degradeert.
        if (next.swapType !== undefined && normalizeSwapType(next.swapType) !== normalizeSwapType(prev.swapType)) {
          return { fout: { status: 403, error: "Niet toegestaan: je mag een aanvraag alleen accepteren of weigeren." } };
        }
        // decidedAt is server-gezaghebbend: 'accepted' is een tussenstap
        // (geen beslismoment, behoud wat er stond), 'rejected' krijgt het
        // servertijdstip. Nooit de client-waarde vertrouwen — reapplyApproved
        // Swaps sorteert kettingen op decidedAt.
        //
        // Van het antwoord van de collega telt alleen de status (04-12):
        // al de rest komt uit het opgeslagen record, niet uit het verzoek.
        // De vergelijking hierboven zegt dat de velden gelijk lezen, niet
        // dat ze dezelfde waarde zijn.
        writes.push({
          ...prev,
          status: next.status,
          swapType: normalizeSwapType(prev.swapType),
          decidedAt: next.status === "rejected" ? new Date().toISOString() : prev.decidedAt,
        });
      }
      // Anders: ongewijzigde echo of een gelijktijdig door een ander
      // gewijzigd record → bewust NIET wegschrijven (geen 403, geen
      // overschrijving van de verse serverstaat).
    }
  }
  return { writes, swapIdsToDelete };
};
