/**
 * Planning: diensten, planningsmatrix en -codes, maandbord, beschikbaarheid,
 * dienstnotities, en het toewijzen van een open dienst.
 *
 * Verhuisd uit api/index.ts (21-09, verbeterronde 4, G1): dat bestand was
 * 6.344 regels en elke wijziging raakte dezelfde importkop. De code is
 * verplaatst, niet herschreven; api/index.ts bouwt de app op en mount de
 * domeinen in dezelfde volgorde als voorheen.
 */

import express from "express";
import { sendPushToUsers } from "./push.js";
import type { AuthenticatedRequest } from "./types.js";
import { isStafRol, authenticate, requireRole } from "./middleware.js";
import { isMissingTableError } from "./deviceGate.js";
import { laadEigenCodeDiensten } from "./eigenCodeDiensten.js";
import { berekenCelWaarheid } from "./celWaarheid.js";
import { dagenTotGrens, naGrens } from "./dagenTotGrens.js";
import { heropbouwPlanning, replayTekst } from "./planningHeropbouw.js";
import { berekenCodeWijzigingen } from "./importCodeWijzigingen.js";
import type { ImportCodeWijziging } from "../../shared/importCodeWijziging.js";
import { verwerkImportRuilen } from "./importDiensten.js";
import { gewijzigdeDagenPerChauffeur, importPushTekst, roosterDagAfdrukken, verstuurRoosterPushes } from "./roosterMelding.js";
import { dienstToegewezenTekst } from "./meldingTeksten.js";
import { berekenVerwachtingsCheck } from "./coverageRoutes.js";
// Gedeelde API-contracten (zod) — zelfde schemas als de formulieren in src/.
import { addDagenIso, brusselsDay, DAG_DMJ, PERIODE_DMJ, toLookupToken, sortedNameToken, isTakeoverCode, bouwMaandoverzichtAoa, berekenMaandoverzicht, maandGrenzen, vindOngeregistreerdeZiekte, normalizeSwapType } from "./helpers.js";
// Excel-werk (xlsx lui geladen, daarom async): zie api/_lib/matrixXlsx.ts.
import { bouwMatrixXlsx, parsePlanningMatrixXlsxMetWaarschuwingen } from "./matrixXlsx.js";
import { leesMatrixUpload } from "./matrixUpload.js";
import { buildPlanningFromMatrix, bouwPlanningUitMatrix, laadOpbouwBron, laadDagtypeKalender, getPlanningMatrixGrenzen, getLeaveData, getPlanningCodesData, getPlanningData, getPlanningHorizon, getPlanningMatrixHistory, getPlanningMatrixRows, getServicesData, getServicesPerVersie, getSwapsData, getUsersData, logActivity, replacePlanningAndMatrix, savePlanningCodesData, savePlanningData, clearPlanningData, getShiftsOnDate, getServiceSegments, saveMatrixRowAssignments, insertPlanningRows, savePlanningMatrixHistoryEntry, summarizePlanningCodeChanges, diffPlanningCodeChanges, summarizeTokens, getPlanningNotes, upsertPlanningNote, deletePlanningNote, storeImportSnapshot, getImportSnapshot, restorePlanningAndMatrixSnapshot } from "./storage.js";
import { type BeslisActor, COLLECTION_REVISION_HEADER, ISO_DAY_RE, actorReq, detectMassDelete, massDeleteResponse, revisionCheck, revisionOf, revisionProbleemResponse, viewUrl } from "./collectie.js";
import { ruilAfwezigheidsFout } from "./ruilRegels.js";
import { afwezigheidsReden, vrijOpBord } from "../../shared/bordBezetting.js";
import { begrensMaandbord, eersteZichtbareDag } from "../../shared/maandplanningTerugblik.js";
import { bordCellenVoor, bordVanDag } from "./codeDienst.js";
import { dagtypeLabel, dagtypePeriode, dagtypeVanDag } from "../../shared/dagtype.js";
import { dubbeleInplanningen, onbekendeCodeFout } from "./dubbeleInplanning.js";
import { dienstconflictTekst } from "../../shared/importDienstconflict.js";
import { planningTijdFout } from "./planningTijden.js";
import { type HeropbouwPlan, bouwHeropbouwPlan } from "../../shared/heropbouwPlan.js";

/** Hoe lang het voorbeeld hoogstens wacht op de planning van nu om het
 *  verschil per chauffeur te rekenen. Daarna gaat het voorbeeld zonder plan
 *  de deur uit: de tellingen zijn dan al klaar en de import mag er nooit op
 *  wachten. Instelbaar voor de tests (zoals BIJLAGEN_OPRUIM_BUDGET_MS). */
const importPlanBudgetMs = () => {
  const ingesteld = Number(process.env.IMPORT_PLAN_BUDGET_MS);
  return Number.isFinite(ingesteld) && ingesteld > 0 ? ingesteld : 8000;
};

/** De lezing, of null als ze niet binnen het budget terugkomt. Een fout van
 *  de lezing zelf gooit door. */
const binnenBudget = async <T,>(lezing: Promise<T>, ms: number): Promise<T | null> => {
  let klok: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([lezing, new Promise<null>((klaar) => { klok = setTimeout(() => klaar(null), ms); })]);
  } finally {
    clearTimeout(klok);
  }
};

// Helper: haal de geüploade Excel uit de body (gzip of base64, met de
// grenzen per soort, zie api/_lib/matrixUpload.ts) en parse de praktijk-tab.
const parseMatrixInput = async (body: any) => parsePlanningMatrixXlsxMetWaarschuwingen(leesMatrixUpload(body));

/** Een te groot bestand is een 413 (grens en grootte staan in de melding),
 *  elke andere invoerfout een 400, zoals voorheen. */
const invoerStatus = (err: any) => (err?.status === 413 ? 413 : 400);

// Parse + optionele periode-selectie, gedeeld door import en preview. De
// planner maakt de Excel vaak maanden vooruit, maar alleen het vaststaande
// deel mag het portaal in: rijen buiten [van, tot] worden genegeerd alsof ze
// niet in het bestand stonden. Het te vervangen bereik volgt daardoor vanzelf
// de overgebleven rijen (de RPC leidt het af uit min/max source_date).
const parseMatrixInputMetPeriode = async (body: any) => {
  const { rows, waarschuwingen } = await parseMatrixInput(body);
  const bestandDates = rows.map((row) => row.source_date).filter(Boolean);
  const fileStartDate = bestandDates[0] || null;
  const fileEndDate = bestandDates[bestandDates.length - 1] || null;
  const ISO_DATUM = /^\d{4}-\d{2}-\d{2}$/;
  const periode = body?.periode;
  let van: string | null = null;
  let tot: string | null = null;
  if (periode && typeof periode === "object") {
    van = typeof periode.van === "string" && ISO_DATUM.test(periode.van) ? periode.van : null;
    tot = typeof periode.tot === "string" && ISO_DATUM.test(periode.tot) ? periode.tot : null;
    if ((periode.van && !van) || (periode.tot && !tot)) {
      throw new Error("Ongeldige periode: gebruik datums in het formaat YYYY-MM-DD.");
    }
    if (van && tot && van > tot) {
      throw new Error("Ongeldige periode: de begindatum ligt na de einddatum.");
    }
  }
  const selectie = rows.filter((row) =>
    (!van || row.source_date >= van) && (!tot || row.source_date <= tot));
  if (selectie.length === 0) {
    throw new Error(`Geen dagen binnen de gekozen periode, het bestand loopt van ${fileStartDate ? DAG_DMJ(fileStartDate) : "?"} t/m ${fileEndDate ? DAG_DMJ(fileEndDate) : "?"}.`);
  }
  return { rows: selectie, fileStartDate, fileEndDate, parserWaarschuwingen: waarschuwingen };
};

/** Tot wanneer de planning in het portaal loopt (ISO-dag) — zie GET /api/planning. */
const PLANNING_TOT_HEADER = "x-planning-tot";

// reapplyApprovedSwaps (de heropbouw-replay van goedgekeurde ruilen) staat in
// api/_lib/planningHeropbouw.ts, naast de heropbouw-kern die hem ook gebruikt.

/** Verlof-conflicten in een set planning-rijen: de chauffeur staat ingepland
 *  op een dag waarop hij goedgekeurd verlof heeft. */
type VerlofConflict = {
  driverId: string; driverName: string; date: string; serviceNumber: string;
  leaveStart: string; leaveEnd: string;
};

// Alleen gepland verlof bij tijdregels kan de import blokkeren. Bij een
// codedienst telt de uiteindelijke ontvanger voor de waarschuwing.
// Ziekte blijft zichtbaar voor beide soorten opdrachten.
function waarschuwingenNaRuilen(
  { shifts, codeStand }: Awaited<ReturnType<typeof buildPlanningFromMatrix>>,
  gepland: Parameters<typeof verlofConflictsIn>[1], ziekte: Parameters<typeof verlofConflictsIn>[1],
  naamVan: (id: string) => string,
) {
  return {
    verlofBijCodediensten: verlofConflictsIn(codeStand.opdrachten, gepland, naamVan),
    ziekteDiensten: verlofConflictsIn([...shifts, ...codeStand.opdrachten], ziekte, naamVan),
  };
}

const verlofConflictKey = (c: VerlofConflict) => `${c.driverId}|${c.date}`;

const verlofConflictsIn = (
  shifts: Array<{ driverId: string; date: string; line: string }>,
  approvedLeave: Array<{ userId: string; startDate: string; endDate: string }>,
  naamVan: (id: string) => string,
): VerlofConflict[] => {
  const uit: VerlofConflict[] = [];
  if (!approvedLeave.length) return uit;
  // Dedupe per (chauffeur, dag, dienst): een gesplitste dienst is meerdere
  // planning-rijen en telde als 2-3 "conflicten" voor wat één dienst is —
  // zelfde segmenten-zijn-geen-diensten-les als #389 (gevonden door de
  // golden import-keten-test, 01-09).
  const gezien = new Set<string>();
  for (const shift of shifts) {
    const sleutel = `${shift.driverId}|${shift.date}|${toLookupToken(shift.line)}`;
    if (gezien.has(sleutel)) continue;
    const overlap = approvedLeave.find((l) =>
      String(l.userId) === String(shift.driverId) &&
      l.startDate <= shift.date &&
      l.endDate >= shift.date,
    );
    if (overlap) {
      gezien.add(sleutel);
      uit.push({
        driverId: shift.driverId,
        driverName: naamVan(shift.driverId),
        date: shift.date,
        serviceNumber: shift.line,
        leaveStart: overlap.startDate,
        leaveEnd: overlap.endDate,
      });
    }
  }
  return uit;
};

// --- Onbemande dienst toewijzen (vanuit Dekking) ----------------------------
//
// Een gat in de dekking = een verwachte dienst die op die dag op níémand
// staat. De dienstwissel kan daar niets mee (die verplaatst een bestaande
// rij); tot nu kon zo'n gat alleen via een nieuwe Excel-upload gevuld worden.
// Deze route schrijft de toewijzing in de planning-matrix (de bron waaruit
// elke heropbouw genereert — zo overleeft ze "opnieuw opbouwen") én zet de
// dienstblokken direct in de planning. Een nieuwe Excel-import vervangt de
// matrix en dus ook deze toewijzing: bewust, de Excel is dan de waarheid en
// het gat verschijnt gewoon weer in de dekking.
/** Onbemande dienst toewijzen (matrix + planning + log + push) achter
 *  POST /api/planning/assign-service.
 *  Gedrag identiek aan de oude route-body. */
export async function wijsDienstToeIntern(invoer: { date: unknown; serviceNumber: unknown; driverId: unknown }, actor: BeslisActor): Promise<
  { fout: { status: number; error: string } } | { rows: number; serviceNumber: string; driverName: string; date: string }
> {
    const date = String(invoer.date ?? "").trim();
    const serviceNumber = String(invoer.serviceNumber ?? "").trim();
    const driverId = String(invoer.driverId ?? "").trim();
    if (!ISO_DAY_RE.test(date)) return { fout: { status: 400, error: "Ongeldige datum (JJJJ-MM-DD verwacht)." } };
    if (!serviceNumber || !driverId) return { fout: { status: 400, error: "Kies de dienst én de chauffeur." } };

    // De planningscodes en de ruilen gaan mee voor het bord van die dag (zie
    // de bordcontrole verderop); in dezelfde beweging, dus geen extra ronde.
    const [users, services, matrixRows, dayRows, codes, swaps, kalender] = await Promise.all([
      getUsersData(),
      // Het dienstoverzicht zoals het op díe dag geldt (versies, 08-10).
      getServicesData({ datum: date }),
      getPlanningMatrixRows(),
      getShiftsOnDate(date),
      getPlanningCodesData(),
      getSwapsData(),
      laadDagtypeKalender(),
    ]);
    const matrixRow = (matrixRows as any[]).find((r) => String(r.source_date) === date);
    const driver = users.find((u) => String(u.id) === driverId);
    if (!driver || driver.isActive === false) return { fout: { status: 400, error: "De gekozen chauffeur bestaat niet (meer) of is inactief." } };

    const dienstToken = toLookupToken(serviceNumber);
    const service = (services as any[]).find((s) => toLookupToken(s.serviceNumber) === dienstToken);
    if (!service) return { fout: { status: 400, error: `Dienst ${serviceNumber} staat niet in het dienstoverzicht.` } };
    // De tijden van dát dagtype (10-10): een afwijking per dagtype geldt ook hier.
    const segments = getServiceSegments(service, dagtypeVanDag(date, matrixRow?.day_type, kalender).code);
    if (segments.length === 0) return { fout: { status: 400, error: `Dienst ${service.serviceNumber} heeft geen tijdsblokken in het dienstoverzicht, vul die eerst aan.` } };

    // De dienst moet écht onbemand zijn (tussen openen en klikken kan een
    // collega hem al ingevuld hebben) en de chauffeur mag die dag niets rijden.
    const alBemand = dayRows.find((r) => toLookupToken(r.line) === dienstToken);
    if (alBemand) {
      const naam = users.find((u) => String(u.id) === String(alBemand.driverId))?.name ?? "iemand";
      return { fout: { status: 409, error: `Dienst ${service.serviceNumber} is op ${date} intussen al ingevuld door ${naam}, vernieuw de pagina.` } };
    }
    // DE regel (api/_lib/dubbeleInplanning.ts): wie een dienst krijgt, mag die
    // dag geen andere hebben. Eerst wat in de planning-rijen staat, dan de
    // afwezigheid, dan de matrixcel en wat alleen het bord toont (zie verderop).
    const bord = bordVanDag(date, { rows: matrixRow ? [matrixRow] : [], users: users as any[], services: services as any[], codes: codes as any[], leave: [], swaps: swaps as any[], kalender });
    const conflicten = dubbeleInplanningen(() => ({ rijen: dayRows, bord }), [{ driverId, date, krijgt: service.serviceNumber }]);
    const heeftAl = conflicten.find((c) => c.bron === "rijen");
    if (heeftAl) return { fout: { status: 409, error: `${driver.name} rijdt op ${DAG_DMJ(date)} al dienst ${heeftAl.dienst}, dubbele inplanning kan niet.` } };
    const afwFout = await ruilAfwezigheidsFout({ requesterId: "", targetDriverId: driverId, swapType: "overname", shiftDate: date });
    if (afwFout) return { fout: { status: 409, error: afwFout } };

    // Matrix-rij van die dag: sleutel is de chauffeursnáám zoals de Excel die
    // schrijft — hergebruik een bestaande naamvariant van deze chauffeur als
    // die er is (accenten/volgorde), anders de naam uit gebruikersbeheer.
    if (!matrixRow) return { fout: { status: 409, error: `Er is geen geïmporteerde planning voor ${date}, importeer eerst de Excel.` } };
    const assignments: Record<string, string> = { ...(matrixRow.assignments ?? {}) };
    const eigenToken = toLookupToken(driver.name);
    const eigenSorted = sortedNameToken(driver.name);
    const bestaandeKey = Object.keys(assignments).find((k) => toLookupToken(k) === eigenToken || sortedNameToken(k) === eigenSorted);
    const huidigeCode = bestaandeKey ? String(assignments[bestaandeKey] ?? "").trim() : "";
    // Alleen een lege cel of een overneembare code (vrij/bv/tk/ta) mag
    // overschreven worden — zelfde regel als de overname bij dienstruil.
    if (huidigeCode && !isTakeoverCode(huidigeCode)) {
      return { fout: { status: 409, error: `${driver.name} staat op ${date} al op '${huidigeCode}' in de planning, die cel kan niet stil overschreven worden.` } };
    }
    // De matrixcel is vrij, maar wat zegt het BORD (controle 29-09)? Wie via
    // een wissel een code-dienst kreeg (schoolrit, bureau, garage) heeft geen
    // rijen in de planning en staat in de matrix nog op 'vrij': de cel werd
    // dan overschreven, de chauffeur reed twee diensten en het bord schoof de
    // nieuwe dienst door naar wie de wissel gaf. Zonder de afwezigheden, die
    // zijn hierboven al getoetst.
    const opBord = conflicten[0];
    if (opBord) {
      return { fout: { status: 409, error: opBord.bron === "onbekend"
        ? onbekendeCodeFout(driver.name, opBord)
        : `${driver.name} rijdt op ${DAG_DMJ(date)} al dienst ${opBord.dienst}, dubbele inplanning kan niet.` } };
    }
    assignments[bestaandeKey ?? driver.name] = String(service.serviceNumber);

    const nieuweRijen = segments.map((segment: any) => ({
      id: `${date}-${driver.id}-${service.serviceNumber}-${segment.segment}`,
      date,
      startTime: segment.startTime,
      endTime: segment.endTime,
      line: String(service.serviceNumber),
      busNumber: "",
      loopnr: segment.loopnr ?? "",
      driverId: String(driver.id),
    }));
    // Eerst de matrix (de bron), dan de planning-rijen. Faalt de tweede stap,
    // dan zet de eerstvolgende heropbouw de planning alsnog goed vanuit de
    // matrix — nooit andersom een rij zonder bron.
    await saveMatrixRowAssignments(String(matrixRow.id), assignments);
    await insertPlanningRows(nieuweRijen as any);

    await logActivity(
      actorReq(actor),
      "planning",
      "Dienst toegewezen",
      `Dienst ${service.serviceNumber} op ${DAG_DMJ(date)} toegewezen aan ${driver.name} (was onbemand). ${nieuweRijen.length} rij(en) toegevoegd; matrix bijgewerkt.`,
    );
    await sendPushToUsers([driverId], {
      title: "Dienst toegewezen",
      soort: "planning",
      // Weekdag, datum en de uren van elk deel: de rijen die hierboven op naam
      // van de chauffeur in de planning gezet zijn (meldingTeksten.ts).
      body: dienstToegewezenTekst({ dienst: service.serviceNumber, datum: date, delen: nieuweRijen }),
      url: viewUrl("rooster"),
    });
    return { rows: nieuweRijen.length, serviceNumber: String(service.serviceNumber), driverName: driver.name, date };
}

export function mountPlanningRoutes(app: express.Express) {
  app.get("/api/planning/codediensten", authenticate, requireRole("chauffeur"), async (req: AuthenticatedRequest, res) => {
    const id = String(req.appUser!.id);
    // De query houdt ook de offline-sleutel per account gescheiden.
    if (req.query.driverId !== id) return res.status(403).json({ error: "Alleen je eigen opdrachten zijn beschikbaar." });
    try {
      res.json(await laadEigenCodeDiensten(id));
    } catch (err) {
      console.error("Codediensten laden mislukt", err);
      res.status(500).json({ error: "Opdrachten zonder uren laden is mislukt." });
    }
  });

  app.get("/api/planning", authenticate, async (req: AuthenticatedRequest, res) => {
    try {
      // Optionele filters: ?driverId=X of ?month=YYYY-MM laten de client
      // gericht ophalen i.p.v. de hele tabel — drastisch minder data over
      // het draad voor mobile en maandprint.
      const gevraagdeDriverId = typeof req.query.driverId === "string" && req.query.driverId.trim()
        ? req.query.driverId.trim()
        : undefined;
      // Een chauffeur mag alleen zijn eigen diensten via deze route lezen —
      // zonder deze scope kon hij met een kale fetch de volledige planning
      // (busnr, loopnr, segmenttijden) van álle collega's ophalen. Het open
      // maandbord (/api/month-planning) toont toewijzingen bewust wél breed,
      // maar deze detail-route hoort per-chauffeur begrensd (zoals /api/leave,
      // /api/swaps en /api/planning-notes dat al zijn).
      const driverId = isStafRol(req.appUser!.role) ? gevraagdeDriverId : String(req.appUser!.id);
      const monthIso = typeof req.query.month === "string" && /^\d{4}-\d{2}$/.test(req.query.month)
        ? req.query.month
        : undefined;
      // Horizon meteen mee: een chauffeur krijgt alleen zijn eigen rijen en kan
      // daar niet uit afleiden tot wanneer de planning loopt ("nog niets in
      // december" of "nog niet geïmporteerd" zien er voor hem hetzelfde uit).
      // Als header op deze fetch, zodat het geen extra rondje kost. Mislukt de
      // horizonquery, dan gaat de planning gewoon door zonder de regel.
      const [data, horizon] = await Promise.all([
        getPlanningData({ driverId, monthIso }),
        getPlanningHorizon().catch(() => null),
      ]);
      // Revisie alleen over de volledige collectie (ongefilterd) — een revisie
      // over een subset zou bij het opslaan altijd een vals conflict geven.
      if (!driverId && !monthIso) {
        res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(data));
      }
      if (horizon) res.setHeader(PLANNING_TOT_HEADER, horizon);
      res.json(data);
    } catch (err) {
      console.error("Error reading planning data:", err);
      res.status(500).json({ error: "Gegevens laden is mislukt." });
    }
  });

  app.post("/api/planning", authenticate, requireRole("planner", "admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const newData = req.body;
      if (Array.isArray(newData)) {
        if (newData.length === 0) {
          // Volledige wipe is een bewuste, zware actie ('Planning wissen'):
          // alleen admin, en expliciet — nooit als bijwerking van een lege save.
          if (req.appUser?.role !== "admin") {
            return res.status(403).json({ error: "Alleen een admin kan de volledige planning wissen." });
          }
          await clearPlanningData();
          await logActivity(req, "planning", "Planning gewist", "De volledige actieve planning is gewist.");
          return res.json({ success: true, count: 0 });
        }
        // Optimistic-concurrency + wipe-detectie: een stale volledige-array-save
        // (bv. planner B saved terwijl A net een maand importeerde) verwijderde
        // anders stilletjes alles wat B nog niet gezien had.
        const previousPlanning = await getPlanningData();
        { const rp = revisionCheck(req, previousPlanning); if (rp) return revisionProbleemResponse(res, "De planning", rp); }
        const shiftsRemoved = detectMassDelete(previousPlanning, newData);
        if (shiftsRemoved !== null) return massDeleteResponse(res, shiftsRemoved, previousPlanning.length, "diensten");
        const tijdFout = planningTijdFout(newData, previousPlanning);
        if (tijdFout) return res.status(400).json({ error: tijdFout });
        await savePlanningData(newData);
        await logActivity(
          req,
          "planning",
          "Planning opgeslagen",
          `${newData.length} planningregels handmatig opgeslagen. Voorbeeld: ${summarizeTokens(newData.map((shift: any) => `dienst ${shift.line || shift.id}`))}.`,
        );
        res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(await getPlanningData()));
        res.json({ success: true, count: newData.length });
      } else {
        res.status(400).json({ error: "Ongeldig formaat: lijst verwacht." });
      }
    } catch (err: any) {
      const errorMessage = err.message || (typeof err === 'object' ? JSON.stringify(err) : String(err));
      console.error("Error saving planning data:", errorMessage);
      console.error("Opslaan is mislukt.", errorMessage);
      res.status(500).json({ error: "Opslaan is mislukt." });
    }
  });

  // Beschikbaarheid per dag — voor het bezettingsoverzicht + dienstruil-
  // matching. Geeft minimale data terug (per dag: wie rijdt / op verlof /
  // vrij) zodat ook chauffeurs (die normaal enkel hun eigen shifts zien)
  // kunnen zien wie er vrij is om mee te ruilen. Geen shift-details, enkel
  // driver-ids + namen. Toegankelijk voor alle ingelogde gebruikers.
  // Terugblik (Jarno 02-10): wie geen staf is krijgt geen dag van vóór de
  // maandag van de lopende week, dezelfde regel als de Maandplanning
  // (shared/maandplanningTerugblik.ts). Zonder die knip gaf een kale fetch op
  // een oude periode per dag terug wie reed en met welke dienst.
  app.get("/api/availability", authenticate, async (req: AuthenticatedRequest, res) => {
    try {
      const from = typeof req.query.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? req.query.from : undefined;
      const to = typeof req.query.to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to) ? req.query.to : undefined;
      if (!from || !to || from > to) {
        return res.status(400).json({ error: "Geef geldige from/to-datums (YYYY-MM-DD), met from <= to." });
      }
      // Expliciete fout i.p.v. stilletjes afkappen: een afgekapt antwoord
      // leek compleet en gaf foute bezettingsbeelden.
      const spanDays = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
      if (spanDays > 120) {
        return res.status(400).json({ error: "Bereik te groot: maximaal 120 dagen per aanvraag." });
      }

      // De maat is de rol, zoals bij de Maandplanning: een technieker en een
      // chauffeur met "Ook technieker" zijn geen staf. Een bereik dat vroeger
      // begint start op de grens; ligt het er helemaal voor, dan blijft de
      // vorm gelijk maar zonder dagen (geen fout, en er wordt niets geladen).
      // `zichtbaarVanaf` zegt erbij dat het de terugblikregel is, zodat een
      // korter antwoord niet voor een volledig doorgaat. De wizard van de
      // dienstruil vraagt alleen vandaag en later, die merkt hier niets van.
      const zichtbaarVanaf = isStafRol(req.appUser!.role) ? null : eersteZichtbareDag();
      const eersteDag = zichtbaarVanaf && zichtbaarVanaf > from ? zichtbaarVanaf : from;
      const terugblik = zichtbaarVanaf ? { zichtbaarVanaf } : {};

      // Datums in [eersteDag, to] enumereren (guard van 120 dagen tegen runaway).
      const dates: string[] = [];
      {
        const cursor = new Date(`${eersteDag}T00:00:00Z`);
        const end = new Date(`${to}T00:00:00Z`);
        let guard = 0;
        while (cursor <= end && guard < 120) {
          dates.push(cursor.toISOString().slice(0, 10));
          cursor.setUTCDate(cursor.getUTCDate() + 1);
          guard++;
        }
      }
      if (dates.length === 0) return res.json({ from, to, drivers: [], days: [], ...terugblik });

      const wantTakeover = req.query.takeover === "1" || req.query.takeover === "true";

      const months = Array.from(new Set(dates.map((d) => d.slice(0, 7))));
      // De matrix wordt altijd geladen (één rij per dag, dus klein): zonder
      // matrixcodes stond wie in de Excel op ZIEK/OPL/... zonder
      // portaalregistratie als "vrij" in het bezettingsoverzicht (15-09).
      // Diensten, planningscodes en ruilen erbij (controle 29-09): de
      // beschikbaarheid leest de cel van het bord, de matrixcel met de
      // doorgevoerde ruilen erover, niet langer de rauwe matrixcel.
      // Alle dienstregelingversies (13-10): het venster kan over een
      // dienstregelingwijziging heen lopen, en per dag telt dan de versie van die dag.
      const [users, leave, matrixRows, perVersie, codes, swaps, kalender] = await Promise.all([
        getUsersData(),
        getLeaveData(),
        getPlanningMatrixRows(),
        getServicesPerVersie(),
        getPlanningCodesData(),
        getSwapsData(),
        laadDagtypeKalender(),
      ]);
      const shiftChunks = await Promise.all(months.map((m) => getPlanningData({ monthIso: m })));
      const shifts = shiftChunks.flat().filter((s: any) => s.date >= eersteDag && s.date <= to);

      const chauffeurs = users
        .filter((u: any) => u.isActive !== false && u.role === "chauffeur" && String(u.name).toLowerCase() !== "beheerder")
        .map((u: any) => ({ id: String(u.id), name: u.name as string }))
        .sort((a, b) => a.name.localeCompare(b.name));
      const chauffeurIds = new Set(chauffeurs.map((c) => c.id));
      const approvedLeave = leave.filter((l: any) => l.status === "approved");
      // Eén waarheid met de maandplanning (berekenCelWaarheid): wie via een
      // wissel een schoolrit kreeg is niet vrij, wie zijn dienst afgaf is dat
      // wel, ook al toont de matrix zijn oude code nog. Het verlof uit het
      // portaal telt hierboven al apart (approvedLeave).
      const bordOp = bordCellenVoor(dates, { rows: matrixRows as any[], users: users as any[], services: perVersie.services as any[], versies: perVersie.versies as any[], codes: codes as any[], swaps: swaps as any[], kalender });

      const days = dates.map((date) => {
        const working = new Set<string>();
        // Per werkende chauffeur het dienst-/lijnnummer (voor het maandrooster).
        // Meerdere diensten op één dag → samengevoegd met '/'.
        const lines: Record<string, string> = {};
        for (const s of shifts) {
          if (s.date === date && chauffeurIds.has(String(s.driverId))) {
            const id = String(s.driverId);
            working.add(id);
            const line = String(s.line ?? "").trim() || "•";
            // Gesplitste dienst = meerdere planning-rijen met hetzelfde nummer:
            // dedupliceren, anders wordt het "4101/4101" (en zo als returnCode
            // op een dienstruil opgeslagen).
            const seen = lines[id] ? lines[id].split("/") : [];
            if (!seen.includes(line)) lines[id] = [...seen, line].join("/");
          }
        }
        const onLeave = new Set<string>();
        for (const l of approvedLeave) {
          if (String(l.startDate) <= date && date <= String(l.endDate) && chauffeurIds.has(String(l.userId))) {
            onLeave.add(String(l.userId));
          }
        }
        // Een code op het bord die geen overname-code is (ziek, opl, kv, gar,
        // een dienst, ...) maakt iemand die dag niet vrij, ook zonder
        // planning-rij of portaalverlof; zelfde regel als de takeover-kaart
        // en POST /api/swaps.
        const bordCellen = bordOp(date);
        const nietBeschikbaar = new Set<string>();
        for (const [driverId, cel] of bordCellen) {
          if (chauffeurIds.has(driverId) && !vrijOpBord(cel)) nietBeschikbaar.add(driverId);
        }
        const free = chauffeurs.filter((c) => !working.has(c.id) && !onLeave.has(c.id) && !nietBeschikbaar.has(c.id)).map((c) => c.id);
        const day: Record<string, unknown> = { date, working: Array.from(working), leave: Array.from(onLeave), free, lines };
        if (wantTakeover) {
          // Wie mag die dag een dienst overnemen zónder tegenprestatie: staat
          // in de planning op vrij/bv/tk/ta én rijdt zelf geen dienst. Waarde =
          // de code, zodat de UI kan tonen wáárom ('bv' leest anders dan 'vrij').
          // Dezelfde regel als de server-validatie in POST /api/swaps.
          const takeover: Record<string, string> = {};
          for (const [driverId, cel] of bordCellen) {
            if (!chauffeurIds.has(driverId) || working.has(driverId)) continue;
            if (isTakeoverCode(cel.code)) takeover[driverId] = cel.code.toLowerCase();
          }
          day.takeover = takeover;
          // Waarom iemand die dag niet kiesbaar is als vrije collega (wizard
          // stap 2, Jarno 07-10: "Bezet" zegt niets, de reden wel): portaal-
          // verlof op soort, anders de bordcel; regels in shared/bordBezetting.
          // Alleen voor wie niet rijdt en niet vrij is.
          const reden: Record<string, string> = {};
          const vrij = new Set(free);
          for (const c of chauffeurs) {
            if (working.has(c.id) || vrij.has(c.id)) continue;
            const verlofSoorten = approvedLeave
              .filter((l: any) => String(l.userId) === c.id && String(l.startDate) <= date && date <= String(l.endDate))
              .map((l: any) => String(l.type));
            const r = afwezigheidsReden(verlofSoorten, bordCellen.get(c.id));
            if (r) reden[c.id] = r;
          }
          day.reden = reden;
        }
        return day;
      });

      res.json({ from, to, drivers: chauffeurs, days, ...terugblik });
    } catch (err: any) {
      console.error("Error computing availability:", err);
      res.status(500).json({ error: "Kon beschikbaarheid niet berekenen." });
    }
  });

  // Read-only maandplanning voor iedereen — de geïmporteerde planning-matrix
  // (chauffeur × datum met codes) zoals die in het chauffeurslokaal hangt.
  // Server resolved per cel het type (dienst/verlof/afwezig/opleiding) via
  // services + planningcodes, en geeft een compacte, render-klare payload.
  app.get("/api/month-planning", authenticate, async (req: AuthenticatedRequest, res) => {
    try {
      const month = typeof req.query.month === "string" && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : undefined;
      if (!month) return res.status(400).json({ error: "Geef een geldige maand (YYYY-MM)." });

      const [rows, users, perVersie, codes, leave, swaps, grenzen, kalender] = await Promise.all([
        // Alleen de matrixrijen van deze maand: berekenCelWaarheid gooit de rest
        // toch weg (monthRows), maar ze reisden wel eerst mee uit Supabase.
        getPlanningMatrixRows({ month }),
        getUsersData(),
        // Alle dienstregelingversies (13-10): per dag van de maand telt de
        // versie die op die dag geldt, dus na een wijziging op 09/11 toont het
        // bord vanaf die dag de nieuwe uren en ervoor de oude. Tot dan las
        // het bord de versie van vandaag voor de hele maand.
        getServicesPerVersie(),
        getPlanningCodesData(),
        // Alleen afwezigheid die deze maand nog raakt — de volledige historiek
        // groeit onbegrensd en is hier nooit nodig.
        getLeaveData({ endOnOrAfter: `${month}-01` }),
        getSwapsData(),
        // Grenzen van de geïmporteerde planning, zodat het bord niet verder
        // bladert dan er data is (Jarno 18-09).
        getPlanningMatrixGrenzen(),
        // Het dagtype per dag, voor diensten met een afwijking per dagtype (10-10).
        laadDagtypeKalender(),
      ]);

      // De cel-waarheid (matrix + goedgekeurde ruilen + afwezigheden) is sinds
      // fase B van de Access-migratie een pure functie in api/_lib/celWaarheid.ts,
      // gedeeld met de dagafsluiting. Gedrag ongewijzigd (karakterisatietest).
      //
      // BEWUSTE KEUZE (Jarno, 01-08-2026): afwezigheidscodes — ziekte incluis —
      // blijven voor iedereen zichtbaar, gelijk aan de fysieke planning in het
      // chauffeurslokaal. Er is kort een maskering voor chauffeurs actief geweest
      // (zie #290); die is er op verzoek weer uit gehaald omdat het digitale
      // scherm niet strenger hoeft te zijn dan het bord waar iedereen langsloopt.
      // Ziekte is wél een bijzondere categorie persoonsgegevens (AVG art. 9), dus
      // dit is een openstaande keuze en geen afgesloten dossier — Jarno bekijkt
      // het later opnieuw. Voer het tot die tijd NIET opnieuw op als bevinding.
      // De maskering terugzetten is klein werk: commit f2a9b33 (helpers:
      // HEALTH_CODES / isHealthCode, plus één ternary op de cel).
      const { services, versies } = perVersie;
      const { monthRows, dates, chauffeurs, cells, dagtypes } = berekenCelWaarheid(month, {
        rows: rows as any[], users: users as any[], services: services as any[], versies: versies as any[], codes: codes as any[], leave: leave as any[], swaps: swaps as any[], kalender,
      });

      // Excel-terugexport (planner/admin): de ACTUELE cel-waarheid — wissels,
      // toewijzingen en afwezigheids-overlay verwerkt — in het praktijk-tab-
      // formaat, direct her-importeerbaar. Zo start de volgende Excel-bewerking
      // op de werkelijke stand i.p.v. de verouderde upload.
      // Maandoverzicht als data voor het Overzicht-venster in de maandplanning
      // — exact dezelfde telling als het xlsx-tabblad (gedeelde berekening),
      // zodat scherm en export nooit kunnen verschillen. Staf-only: tellingen
      // per collega zijn planner-informatie.
      if (String(req.query.format ?? "") === "summary") {
        if (!isStafRol(req.appUser!.role)) {
          return res.status(403).json({ error: "Onvoldoende rechten." });
        }
        // Alleen de dagen tot en met de grens van de planning tellen
        // (dagenTotGrens, 24-11): niets op de dagen erna telt, ook geen codes
        // uit de Excel zelf (verlof, vrij, opleiding, ander werk dat geen
        // dienstcode is), zoals in het tweede Excel-tabblad en het rapport
        // Overzicht per chauffeur. `dagen` = het aantal getelde dagen.
        const geteld = dagenTotGrens(dates, grenzen.laatste);
        const overzicht = berekenMaandoverzicht(geteld, chauffeurs.map((c) => ({ id: c.id, name: c.name })), cells, services as any[], codes as any[], dagtypes, versies as any[]);
        return res.json({ month, dagen: geteld.length, ...overzicht });
      }

      if (String(req.query.format ?? "") === "xlsx") {
        if (!isStafRol(req.appUser!.role)) {
          return res.status(403).json({ error: "Onvoldoende rechten." });
        }
        const dayTypeByDate = new Map<string, string>(monthRows.map((r: any) => [String(r.source_date), String(r.day_type ?? "")]));
        // Tweede tabblad "maandoverzicht": per-chauffeur maandtelling (diensten,
        // uren, ziekte, verlof, vrij) op dezelfde cel-waarheid — opstap naar de
        // loonadministratie zonder aparte export. Telt tot en met de grens van
        // de planning, zoals format=summary (dagenTotGrens, 24-11); het eerste
        // tabblad (bouwMatrixXlsx) blijft de volledige cel-waarheid van de maand.
        // Loopt de maand voorbij de grens (haar laatste kalenderdag ligt erna),
        // dan noemt de kop de grens (26-11). Dat volgt de kalender, niet de
        // matrix: of er na de grens nog lege matrixrijen staan, ziet de
        // loonadministratie niet, dus dezelfde cijfers geven dezelfde kop. Een
        // rij na de grens ligt altijd vóór het einde van de maand en valt
        // eronder. Geen geldige kalendermaand (bv. 2027-13): dan telt alleen
        // of de grens een rij wegliet.
        const geteld = dagenTotGrens(dates, grenzen.laatste);
        const einde = maandGrenzen(month)?.tot;
        const gekapt = einde ? naGrens(einde, grenzen.laatste) : geteld.length < dates.length;
        const overzicht = bouwMaandoverzichtAoa(month, geteld, chauffeurs.map((c) => ({ id: c.id, name: c.name })), cells, services as any[], codes as any[], dagtypes, versies as any[], gekapt ? grenzen.laatste : null);
        const buffer = await bouwMatrixXlsx(dates, dayTypeByDate, chauffeurs.map((c) => ({ id: c.id, name: c.name })), cells, overzicht);
        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.setHeader("Content-Disposition", `attachment; filename="planning-${month}.xlsx"`);
        return res.send(buffer);
      }

      const bord = {
        month,
        dates,
        drivers: chauffeurs.map((c) => ({ id: c.id, name: c.name, section: c.section || null })),
        cells,
        // Het De Lijn-dagtype per dag (10-10), al met label en periode zodat
        // het celdetail geen eigen lijst hoeft mee te laden.
        dagtypes: Object.fromEntries(dates.map((d) => {
          const code = dagtypes[d];
          return [d, code ? { code, label: dagtypeLabel(code), periode: dagtypePeriode(code) } : null];
        })),
        geimporteerd: grenzen,
      };
      // Terugblik (Jarno 02-10): wie geen staf is ziet het bord vanaf de
      // maandag van de lopende week (Brusselse tijd), niet wat collega's
      // vroeger reden. Hier geknipt en niet alleen in het scherm: een kale
      // fetch op een oude maand geeft dezelfde lege vorm, geen fout. De maat
      // is de rol, zoals bij de twee staf-formaten hierboven: een technieker
      // en een chauffeur met "Ook technieker" zijn geen staf. Het eigen
      // rooster (/api/planning, eigen rijen) blijft terugkijken.
      res.json(isStafRol(req.appUser!.role) ? bord : begrensMaandbord(bord, eersteZichtbareDag()));
    } catch (err: any) {
      console.error("Error computing month planning:", err);
      res.status(500).json({ error: "Kon maandplanning niet berekenen." });
    }
  });

  app.get("/api/planning-notes", authenticate, async (req: AuthenticatedRequest, res) => {
    try {
      const from = String(req.query.from ?? "");
      const to = String(req.query.to ?? "");
      if (!ISO_DAY_RE.test(from) || !ISO_DAY_RE.test(to)) {
        return res.status(400).json({ error: "from/to (JJJJ-MM-DD) vereist." });
      }
      // Chauffeurs zien alleen hun eigen notities; planner/admin alles.
      const driverId = isStafRol(req.appUser!.role) ? undefined : String(req.appUser!.id);
      const notes = await getPlanningNotes({ fromIso: from, toIso: to, driverId });
      res.json(notes);
    } catch (err) {
      if (isMissingTableError(err)) return res.json([]); // migratie nog niet gedraaid
      console.error("Notities laden is mislukt.", err);
      res.status(500).json({ error: "Notities laden is mislukt." });
    }
  });

  app.put("/api/planning-notes", authenticate, requireRole("planner", "admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const driverId = String(req.body?.driverId ?? "").trim();
      const date = String(req.body?.date ?? "").trim();
      const note = String(req.body?.note ?? "").trim().slice(0, 280);
      if (!driverId || !ISO_DAY_RE.test(date)) {
        return res.status(400).json({ error: "driverId en date (JJJJ-MM-DD) vereist." });
      }
      const users = await getUsersData();
      const driver = users.find((u) => String(u.id) === driverId);
      if (!driver) return res.status(400).json({ error: "Onbekende chauffeur." });

      if (!note) {
        await deletePlanningNote(driverId, date);
        await logActivity(req, "planning", "Dienstnotitie verwijderd", `${driver.name}, ${DAG_DMJ(date)}.`);
        return res.json({ success: true, removed: true });
      }
      await upsertPlanningNote(driverId, date, note, req.appUser?.name ?? null);
      await logActivity(req, "planning", "Dienstnotitie geplaatst", `${driver.name}, ${DAG_DMJ(date)}: ${note.slice(0, 80)}`);
      // De chauffeur meteen op de hoogte — push is best-effort.
      await sendPushToUsers([driverId], {
        title: "Notitie bij je dienst",
        soort: "planning",
        body: `${date.split("-").reverse().join("/")}: ${note.slice(0, 120)}`,
        url: viewUrl("rooster"),
      });
      res.json({ success: true });
    } catch (err) {
      if (isMissingTableError(err)) {
        return res.status(503).json({ error: "De notities-tabel bestaat nog niet: draai supabase/2026-07-30_planning_notes.sql in de SQL Editor." });
      }
      console.error("Notitie opslaan is mislukt.", err);
      res.status(500).json({ error: "Notitie opslaan is mislukt." });
    }
  });

  app.get("/api/planning-matrix", authenticate, requireRole("planner", "admin"), async (_req, res) => {
    try {
      const rows = await getPlanningMatrixRows();
      res.json(rows);
    } catch (err: any) {
      console.error("Planning-overzicht laden is mislukt.", err);
      res.status(500).json({ error: "Planning-overzicht laden is mislukt." });
    }
  });

  app.get("/api/planning-matrix/history", authenticate, requireRole("planner", "admin"), async (_req, res) => {
    try {
      const history = await getPlanningMatrixHistory();
      res.json(history);
    } catch (err: any) {
      console.error("Import-geschiedenis laden is mislukt.", err);
      res.status(500).json({ error: "Import-geschiedenis laden is mislukt." });
    }
  });

  app.post("/api/planning-matrix/import", authenticate, requireRole("planner", "admin"), async (req: AuthenticatedRequest, res) => {
    try {
      let rows, fileStartDate, fileEndDate, parserWaarschuwingen;
      try {
        ({ rows, fileStartDate, fileEndDate, parserWaarschuwingen } = await parseMatrixInputMetPeriode(req.body));
      } catch (parseErr: any) {
        return res.status(invoerStatus(parseErr)).json({ error: parseErr.message });
      }
      const importedDates = rows.map((row) => row.source_date).filter(Boolean);
      const startDate = importedDates[0] || null;
      const endDate = importedDates[importedDates.length - 1] || null;

      // Bouw eerst, schrijf pas weg na strict-mode validatie. Als er onbekende
      // codes of niet-gematchte chauffeurs zijn, weiger de import zodat de
      // planner eerst de oorzaak kan rechtzetten.
      const generatedPlanning = await buildPlanningFromMatrix(rows);

      const [leaveForCheck, usersForCheck] = await Promise.all([getLeaveData(), getUsersData()]);
      const userNameForConflict = (id: string) => usersForCheck.find((u) => String(u.id) === String(id))?.name || `Onbekend (${id})`;
      const approvedLeaveForCheck = leaveForCheck.filter((l) => l.status === "approved");
      // Alleen GEPLAND verlof blokkeert een import: betaald verlof en klein
      // verlet hoorde de planner in de Excel verwerkt te hebben. Ziekte is
      // onvoorzien — de Excel wordt vooraf gemaakt, dus een zieke die er nog in
      // staat is normaal; daarvoor bestaat de herverdeel-flow. De import
      // blokkeerde hierop en noemde het nog "verlof" ook (melding Jarno 15-08).
      const blokkerendVerlof = approvedLeaveForCheck.filter((l) => l.type !== "ziekte");
      const ziekteLeaveForCheck = approvedLeaveForCheck.filter((l) => l.type === "ziekte");

      // Conflicten VÓÓR de replay = conflicten die in de Excel zelf zitten. Die
      // kan de planner daar oplossen.
      const matrixConflicts = verlofConflictsIn(generatedPlanning.shifts, blokkerendVerlof, userNameForConflict);

      // Goedgekeurde ruilen opnieuw toepassen — de matrix kent ze niet.
      const { reapplied, dienstConflicten } = await verwerkImportRuilen(generatedPlanning, userNameForConflict);

      // Alles ná de replay; het verschil komt dus uit een doorgevoerde ruil.
      // Dat onderscheid is belangrijk: zo'n conflict staat NIET in de Excel — de
      // planner zocht zich suf naar een rij die daar niet bestaat, en de import
      // bleef geblokkeerd tot hij toevallig de ruil of het verlof vond.
      const alleConflicts = verlofConflictsIn(generatedPlanning.shifts, blokkerendVerlof, userNameForConflict);
      const matrixKeys = new Set(matrixConflicts.map(verlofConflictKey));
      const replayConflicts = alleConflicts.filter((c) => !matrixKeys.has(verlofConflictKey(c)));
      const verlofConflictsForImport = alleConflicts;
      // Informatief, niet blokkerend: diensten die op een ziek gemelde chauffeur
      // staan. Na de import vangt de herverdeel-flow ze op (maandplanning,
      // dashboard, dekking).
      const { verlofBijCodediensten, ziekteDiensten } = waarschuwingenNaRuilen(
        generatedPlanning, blokkerendVerlof, ziekteLeaveForCheck, userNameForConflict,
      );

      if (
        generatedPlanning.summary.unknownCodes.length > 0 ||
        generatedPlanning.summary.unmatchedDrivers.length > 0 ||
        verlofConflictsForImport.length > 0 ||
        dienstConflicten.length > 0
      ) {
        const delen: string[] = [];
        if (dienstConflicten.length) {
          const eerste = dienstConflicten[0];
          delen.push(`${eerste.driverName} krijgt op ${DAG_DMJ(eerste.date)} ${dienstconflictTekst(eerste)}`
            + (dienstConflicten.length > 1 ? ` en er zijn nog ${dienstConflicten.length - 1} andere gevallen` : ""));
        }
        if (generatedPlanning.summary.unknownCodes.length > 0 || generatedPlanning.summary.unmatchedDrivers.length > 0) {
          delen.push("onbekende codes of niet-gematchte chauffeurs");
        }
        if (matrixConflicts.length > 0) delen.push(`${matrixConflicts.length} verlof-conflict(en) in de Excel`);
        if (replayConflicts.length > 0) {
          delen.push(
            `${replayConflicts.length} verlof-conflict(en) die uit een doorgevoerde dienstruil komen, die staan NIET in je Excel. `
            + "Los ze op door de betreffende ruil te annuleren of het verlof in te trekken",
          );
        }
        return res.status(400).json({
          error: `Import geblokkeerd: ${delen.join("; ")}.`,
          unknownCodes: generatedPlanning.summary.unknownCodes,
          unmatchedDrivers: generatedPlanning.summary.unmatchedDrivers,
          verlofConflicts: verlofConflictsForImport,
          dienstConflicten,
          matrixVerlofConflicts: matrixConflicts,
          ruilVerlofConflicts: replayConflicts,
          verlofBijCodediensten,
          ziekteDiensten,
          blocked: true,
        });
      }

      // Herstelpunt: de volledige stand van vóór deze import naar de
      // backups-bucket. Best-effort — een falend herstelpunt mag de import
      // niet tegenhouden, maar zonder pad verschijnt er ook geen
      // terugzet-knop bij deze import in de historiek.
      // De stand van vóór de import: het herstelpunt hieronder en de push-diff
      // na het vervangen lezen allebei dezelfde lijst.
      const planningVoor = await getPlanningData();
      let snapshotPath: string | null = null;
      try {
        const matrixVoor = await getPlanningMatrixRows();
        snapshotPath = await storeImportSnapshot({
          createdAt: new Date().toISOString(),
          matrixRows: matrixVoor,
          planning: planningVoor as any[],
        });
      } catch (snapErr) {
        console.error("Herstelpunt maken mislukt (import gaat door):", snapErr);
      }

      // Atomair: matrix + planning in één transactie (geen skew als één van
      // beide zou falen). Valt server-side terug op het oude pad zolang de
      // RPC-migratie nog niet gedraaid is.
      await replacePlanningAndMatrix(rows, generatedPlanning.shifts);
      const bestandsnaam = typeof req.body?.filename === "string" ? req.body.filename.trim().slice(0, 200) : "";
      const historiekOk = await savePlanningMatrixHistoryEntry({
        id: `${Date.now()}`,
        createdAt: new Date().toISOString(),
        importedDays: rows.length,
        detectedDrivers: rows[0] ? Object.keys(rows[0].assignments).length : 0,
        generatedShifts: generatedPlanning.summary.generatedShifts,
        matchedServices: generatedPlanning.summary.matchedServices,
        skippedAbsences: generatedPlanning.summary.skippedAbsences,
        unknownCodes: generatedPlanning.summary.unknownCodes,
        unmatchedDrivers: generatedPlanning.summary.unmatchedDrivers,
        filename: bestandsnaam || null,
        importedBy: req.appUser?.name ?? null,
        periodStart: startDate,
        periodEnd: endDate,
        fileStart: fileStartDate,
        fileEnd: fileEndDate,
        snapshotPath,
      });
      // Historiek niet weggeschreven (bv. migratie 2026-08-20 niet gedraaid):
      // de import zelf is geslaagd, maar er is geen terugzet-knop voor deze
      // import. Dat hoort de planner te zien, niet alleen de Vercel-logs
      // (controle-ronde 27-08, bevinding 25).
      if (!historiekOk) {
        const melding = "Herstelpunt niet vastgelegd: de import-historiek kon niet worden opgeslagen. Terugzetten via 'Zet terug' is voor deze import niet mogelijk, meld dit aan de beheerder (schema-check in Systeemstatus).";
        parserWaarschuwingen = [...(parserWaarschuwingen ?? []), melding];
        await logActivity(req, "planning", "Herstelpunt niet vastgelegd", melding);
      }
      await logActivity(
        req,
        "planning",
        "Matrix import bevestigd",
        `${rows.length} dagen verwerkt (periode ${rows.length ? PERIODE_DMJ(String(rows[0].source_date), String(rows[rows.length - 1].source_date)) : "?"} vervangen; planning daarbuiten onaangetast${fileStartDate !== startDate || fileEndDate !== endDate ? `; selectie uit bestand ${PERIODE_DMJ(fileStartDate, fileEndDate)}` : ""}), ${generatedPlanning.summary.generatedShifts} diensten opgebouwd, ${replayTekst(reapplied)}. Onbekende codes: ${summarizeTokens(generatedPlanning.summary.unknownCodes)}. Niet-gematchte chauffeurs: ${summarizeTokens(generatedPlanning.summary.unmatchedDrivers)}.`,
      );

      // Alleen chauffeurs van wie het rooster in de geïmporteerde periode
      // écht verschilt krijgen een seintje, met de dagen erbij (09-10, keuze
      // Jarno: "Planning bijgewerkt" naar iedereen riep vragen op). Wie in die
      // periode nog niets had, hoort dat zijn planning klaarstaat. De tekst
      // noemt wat er op een gewijzigde dag nu staat: de rijen die hierboven
      // voor de periode geschreven zijn (ronde 6, punt 11).
      const inPeriode = (planningVoor as any[]).filter((p) => startDate && endDate && String(p.date) >= startDate && String(p.date) <= endDate);
      const oudDagen = roosterDagAfdrukken(inPeriode);
      await verstuurRoosterPushes(gewijzigdeDagenPerChauffeur(oudDagen, roosterDagAfdrukken(generatedPlanning.shifts)), {
        titel: "Planning bijgewerkt",
        rijen: generatedPlanning.shifts,
        tekst: (id, dagen, rijen) => importPushTekst({ hadDiensten: oudDagen.has(id), dagen, van: startDate, tot: endDate, rijen }),
      });

      res.json({
        success: true,
        importedDays: rows.length,
        detectedDrivers: rows[0] ? Object.keys(rows[0].assignments).length : 0,
        generatedShifts: generatedPlanning.summary.generatedShifts,
        matchedServices: generatedPlanning.summary.matchedServices,
        skippedAbsences: generatedPlanning.summary.skippedAbsences,
        unknownCodes: generatedPlanning.summary.unknownCodes,
        unmatchedDrivers: generatedPlanning.summary.unmatchedDrivers,
        controleMelding: generatedPlanning.summary.controleMelding,
        servicesWithoutSegments: generatedPlanning.summary.servicesWithoutSegments,
        perDriver: generatedPlanning.summary.perDriver,
        verlofBijCodediensten,
        ziekteDiensten,
        parserWaarschuwingen,
        // Gemiste ruilen bij naam (06-11), voor de melding na het importeren;
        // het log hierboven draagt ze al via replayTekst.
        ruilenNietToepasbaar: reapplied.nietToepasbaar ?? [],
        startDate,
        endDate,
        fileStartDate,
        fileEndDate,
      });
    } catch (err: any) {
      console.error("Planning importeren is mislukt.", err);
      res.status(500).json({ error: "Planning importeren is mislukt." });
    }
  });

  // Terugzetten naar het herstelpunt van een import: de volledige stand van
  // matrix + planning van vóór díe import komt terug. Bewust admin-only en
  // integraal — dit is een noodrem, geen bewerkingsknop. De
  // planning_version-trigger verwittigt clients vanzelf.
  app.post("/api/planning-matrix/restore", authenticate, requireRole("admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const historyId = String(req.body?.historyId ?? "").trim();
      if (!historyId) {
        return res.status(400).json({ error: "Geef de import mee waarvan je het herstelpunt wilt terugzetten (historyId)." });
      }
      const history = await getPlanningMatrixHistory();
      const entry = history.find((h) => String(h.id) === historyId);
      if (!entry) {
        return res.status(404).json({ error: "Deze import staat niet (meer) in de historiek." });
      }
      if (!entry.snapshotPath) {
        return res.status(400).json({ error: "Voor deze import bestaat geen herstelpunt, die worden pas sinds eind augustus aangemaakt." });
      }
      const snapshot = await getImportSnapshot(entry.snapshotPath);
      if (!snapshot) {
        return res.status(404).json({ error: "Het herstelpunt is niet meer beschikbaar (alleen de laatste vijf blijven bewaard)." });
      }
      if (snapshot.matrixRows.length === 0) {
        return res.status(400).json({ error: "Dit herstelpunt is leeg (stand van vóór de allereerste import), er valt niets terug te zetten." });
      }
      await restorePlanningAndMatrixSnapshot(snapshot);
      const importMoment = new Date(entry.createdAt).toLocaleString("nl-BE", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Brussels" });
      await logActivity(
        req,
        "planning",
        "Planning teruggezet naar herstelpunt",
        `Stand van vóór de import van ${importMoment}${entry.filename ? ` (${entry.filename})` : ""} teruggezet: ${snapshot.matrixRows.length} matrixdagen, ${snapshot.planning.length} roosterregels.`,
      );
      res.json({ success: true, matrixDagen: snapshot.matrixRows.length, roosterregels: snapshot.planning.length });
    } catch (err: any) {
      console.error("Herstelpunt terugzetten mislukt:", err);
      res.status(500).json({ error: "Terugzetten is mislukt, de planning is mogelijk deels teruggezet. Controleer de maandplanning en probeer opnieuw." });
    }
  });

  app.post("/api/planning-matrix/preview", authenticate, requireRole("planner", "admin"), async (req, res) => {
    try {
      let rows, fileStartDate, fileEndDate, parserWaarschuwingen;
      try {
        ({ rows, fileStartDate, fileEndDate, parserWaarschuwingen } = await parseMatrixInputMetPeriode(req.body));
      } catch (parseErr: any) {
        return res.status(invoerStatus(parseErr)).json({ error: parseErr.message });
      }
      const importedDates = rows.map((row) => row.source_date).filter(Boolean);
      const startDate = importedDates[0] || null;
      const endDate = importedDates[importedDates.length - 1] || null;
      const bron = await laadOpbouwBron();
      const generatedPlanning = bouwPlanningUitMatrix({ rows, ...bron });

      // Een import vervangt alléén zijn eigen datumbereik. Leg de bestaande
      // matrix ernaast zodat de preview kan tonen wat vervangen wordt, wat
      // blijft staan en of er een gat tussen beide periodes valt.
      //
      // `existingEnd` is sinds 24-11 de grens van de planning: de laatste
      // matrixdag met minstens één dienst (`getPlanningMatrixGrenzen().laatste`,
      // dezelfde dag als het Rooster en de Maandplanning; regel in
      // api/_lib/planningGrens.ts), niet de laatste matrixrij. Lege rijen en
      // dagen zonder dienst (alleen afwezigheid of andere codes) op het einde
      // zijn geen planning: met rijen tot 31/01 en diensten tot 03/01
      // zegt het scherm "Actief: … t/m 03/01" en geeft een bestand vanaf 01/02
      // het gat van 04/01 tot 31/01. `existingStart` blijft de eerste matrixrij.
      // `replacedExistingDays` en `retainedDays` blijven matrixrijen tellen: de
      // import vervangt of houdt ook een lege rij. Kost naast de matrix de
      // lezing van de grens plus de eerste matrixrij (getPlanningMatrixGrenzen
      // leest `eerste` mee, hier ongebruikt), geen tweede matrixlezing. Lukt
      // die lezing niet, of valt de grens buiten de matrix die hier gelezen is,
      // dan de laatste matrixrij zoals vroeger: het voorbeeld mag hier niet op
      // stranden, zonder voorbeeld geen import. Buiten de matrix is na de
      // laatste rij (een import ertussen) of vóór de eerste rij: de planning
      // loopt achter op de matrix (korter maar niet leeg, bv. een heropbouw
      // die dagen miste of alleen diensten zonder uren; een lege planning
      // geeft de laatste matrixrij als grens), en dan zou de badge een einde
      // vóór het begin tonen. In dat randgeval zegt
      // het voorbeeld de laatste matrixrij, terwijl Rooster, Maandplanning en
      // het Maandoverzicht de grens gebruiken.
      const [bestaandeMatrix, grens] = await Promise.all([
        getPlanningMatrixRows(),
        getPlanningMatrixGrenzen().then(
          (g) => g.laatste,
          (err) => {
            console.warn("Import-voorbeeld: de grens van de planning is niet gelezen, het voorbeeld rekent met de laatste matrixrij.", err);
            return null;
          },
        ),
      ]);
      const bestaandeMatrixDates = bestaandeMatrix
        .map((r) => String(r.source_date))
        .filter(Boolean)
        .sort();
      const existingStart = bestaandeMatrixDates[0] || null;
      const laatsteMatrixRij = bestaandeMatrixDates[bestaandeMatrixDates.length - 1] || null;
      const grensInMatrix = Boolean(grens && existingStart && laatsteMatrixRij && grens >= existingStart && grens <= laatsteMatrixRij);
      if (grens && !grensInMatrix) {
        console.warn(`Import-voorbeeld: de grens van de planning (${grens}) valt buiten de gelezen matrix (${existingStart ?? "leeg"} t/m ${laatsteMatrixRij ?? "leeg"}), het voorbeeld rekent met de laatste matrixrij.`);
      }
      const existingEnd = grensInMatrix ? grens : laatsteMatrixRij;
      const replacedExistingDays = startDate && endDate
        ? bestaandeMatrixDates.filter((d) => d >= startDate && d <= endDate).length
        : 0;
      const retainedDays = bestaandeMatrixDates.length - replacedExistingDays;

      const { users } = bron;
      const [leave, swaps] = await Promise.all([getLeaveData(), getSwapsData()]);
      const userName = (id: string) => users.find((u) => String(u.id) === String(id))?.name || `Onbekend (${id})`;
      const approvedLeave = leave.filter((l) => l.status === "approved");
      // Zelfde splitsing als de echte import: alleen gepland verlof blokkeert;
      // ziekte is informatief (zie /planning-matrix/import).
      const blokkerendVerlof = approvedLeave.filter((l) => l.type !== "ziekte");
      const ziekteLeave = approvedLeave.filter((l) => l.type === "ziekte");

      // Zelfde volgorde als de echte import (zie /planning-matrix/import), zodat
      // het voorbeeld ook echt toont wat de import oplevert — inclusief het
      // onderscheid tussen conflicten uit de Excel en conflicten die pas door een
      // doorgevoerde ruil ontstaan.
      const matrixConflicts = verlofConflictsIn(generatedPlanning.shifts, blokkerendVerlof, userName);
      const { reapplied, dienstConflicten } = await verwerkImportRuilen(generatedPlanning, userName, swaps);
      const verlofConflicts = verlofConflictsIn(generatedPlanning.shifts, blokkerendVerlof, userName);
      const matrixKeys = new Set(matrixConflicts.map(verlofConflictKey));
      const replayConflicts = verlofConflicts.filter((c) => !matrixKeys.has(verlofConflictKey(c)));
      const { verlofBijCodediensten, ziekteDiensten } = waarschuwingenNaRuilen(
        generatedPlanning, blokkerendVerlof, ziekteLeave, userName,
      );

      // Het verschil per chauffeur per dag (ronde 6, punt 18): wat de import
      // voor wie verandert, vóór het schrijven. Geen tweede afleiding: `nieuw`
      // is de set die de import zou wegschrijven (dezelfde opbouw en dezelfde
      // replay als hierboven, ná de replay want die verlegt de rijen ter
      // plaatse), `vorige` is de planning van nu binnen het bereik dat de
      // import vervangt (zelfde uitsnede als zijn push-diff; alles daarbuiten
      // blijft staan en kan dus niet veranderen). Zelfde vorm als de droge run
      // van de heropbouw (bouwHeropbouwPlan). Bij een blokkade schrijft de
      // import niets: dan is er geen plan. Lukt het rekenen niet (fout, of de
      // planning komt niet binnen het budget), dan gaat het voorbeeld door met
      // de tellingen en `plan: null`; het voorbeeld mag hier nooit op stranden.
      // Ook geen plan als de dagen in het bestand niet oplopen: `startDate` en
      // `endDate` zijn de eerste en de laatste rij, niet de vroegste en de
      // laatste dag, en het scherm stuurt die twee als periode mee met de
      // import. Het plan zou dan dagen tonen die de import niet meeneemt (of
      // die hij weigert); liever geen plan dan een plan dat niet klopt.
      let plan: HeropbouwPlan | null = null;
      const importGeblokkeerd = generatedPlanning.summary.unknownCodes.length > 0
        || generatedPlanning.summary.unmatchedDrivers.length > 0
        || verlofConflicts.length > 0
        || dienstConflicten.length > 0;
      const dagenLopenOp = importedDates.every((dag, i) => i === 0 || String(importedDates[i - 1]) < String(dag));
      let codeWijzigingen: ImportCodeWijziging[] | null = null;
      if (!importGeblokkeerd && dagenLopenOp) {
        if (startDate && endDate) {
          try {
            codeWijzigingen = berekenCodeWijzigingen({
              bron, matrix: bestaandeMatrix, van: startDate, tot: endDate, swaps,
              straks: rows, isCodeDienst: generatedPlanning.codeStand.isCodeDienst,
            });
          } catch (err) {
            console.error("Import-voorbeeld: de verdeling van de codediensten kon niet worden vergeleken.", err);
          }
        }
        try {
          const planningVoor = await binnenBudget(getPlanningData(), importPlanBudgetMs());
          if (planningVoor) {
            const inPeriode = (planningVoor as any[]).filter((p) => startDate && endDate && String(p.date) >= startDate && String(p.date) <= endDate);
            plan = bouwHeropbouwPlan({
              vorige: inPeriode,
              nieuw: generatedPlanning.shifts,
              namen: new Map(users.map((u) => [String(u.id), String(u.name ?? "")] as const)),
              dagenInMatrix: rows.length,
              periode: { van: startDate, tot: endDate },
              ruilen: { toegepast: reapplied.applied, nietToepasbaar: reapplied.skipped, lijst: reapplied.nietToepasbaar ?? [] },
            });
          } else {
            console.warn("Import-voorbeeld: de planning kwam niet binnen het budget, het voorbeeld gaat door zonder het verschil per chauffeur.");
          }
        } catch (planErr) {
          console.error("Import-voorbeeld: het verschil per chauffeur berekenen is mislukt, het voorbeeld gaat door met de tellingen.", planErr);
          plan = null;
        }
      }

      // perDriver komt uit buildPlanningFromMatrix en is dus van vóór de replay:
      // de chauffeur die een dienst wegruilde stond er nog mét, de ontvanger
      // zonder. Het aantal rijen hertellen op het eindbeeld, zodat de preview
      // niet half pre- en half post-ruil is (verlofConflicts hierboven was dat
      // wél al).
      const rijenPerDriver = new Map<string, number>();
      for (const s of generatedPlanning.shifts) {
        rijenPerDriver.set(String(s.driverId), (rijenPerDriver.get(String(s.driverId)) ?? 0) + 1);
      }
      const perDriverNaRuilen = generatedPlanning.summary.perDriver.map((d: any) => ({
        ...d,
        shiftsGenerated: rijenPerDriver.get(String(d.driverId)) ?? 0,
      }));

      // Chauffeurs vergeleken met de planning vlak vóór deze periode: wie
      // verdween uit de Excel, wie kwam erbij? Zo valt een per ongeluk
      // weggevallen kolom (geval van 20-08) meteen op — de import zelf
      // blokkeert hier bewust niet op, want een vertrokken of nieuwe collega is
      // ook gewoon zo. Het venster is begrensd (onbegrensd terugkijken liet elke
      // ooit-vertrokken chauffeur eeuwig als "verdwenen" terugkeren); dekt het
      // bestand de hele bewaarde periode, dan vergelijken we met de oude versie
      // van de vervangen periode zelf (controle-ronde 20-08).
      const VERGELIJK_VENSTER_DAGEN = 60;
      const vergelijkGrens = startDate ? addDagenIso(startDate, -VERGELIJK_VENSTER_DAGEN) : null;
      let vergelijkRows = (bestaandeMatrix as any[]).filter((r) => {
        const d = String(r?.source_date ?? "");
        return Boolean(startDate && vergelijkGrens) && d >= vergelijkGrens! && d < startDate!;
      });
      if (vergelijkRows.length === 0 && startDate && endDate) {
        vergelijkRows = (bestaandeMatrix as any[]).filter((r) => {
          const d = String(r?.source_date ?? "");
          return d >= startDate && d <= endDate;
        });
      }
      const namenIn = (rs: any[]) => {
        const m = new Map<string, { naam: string; laatste: string }>();
        for (const r of rs) {
          const date = String(r?.source_date ?? "");
          const assignments = r?.assignments && typeof r.assignments === "object" && !Array.isArray(r.assignments) ? r.assignments : {};
          for (const naam of Object.keys(assignments)) {
            const key = sortedNameToken(String(naam));
            const cur = m.get(key);
            if (!cur || date > cur.laatste) m.set(key, { naam: String(naam), laatste: date });
          }
        }
        return m;
      };
      let chauffeursNieuw: string[] = [];
      let chauffeursVerdwenen: Array<{ naam: string; laatste: string }> = [];
      if (vergelijkRows.length > 0) {
        const oud = namenIn(vergelijkRows);
        const nieuw = namenIn(rows as any[]);
        chauffeursVerdwenen = [...oud.entries()].filter(([k]) => !nieuw.has(k)).map(([, v]) => v).sort((a, b) => a.naam.localeCompare(b.naam));
        chauffeursNieuw = [...nieuw.entries()].filter(([k]) => !oud.has(k)).map(([, v]) => v.naam).sort();
      }

      // "ziek" in de Excel zonder geregistreerde ziekteperiode: het Ziekte-blad,
      // de digest en de advisor kennen die afwezigheid dan niet. Alleen vandaag
      // en later — historiek is geen actiepunt meer.
      const ziekTeRegistreren = vindOngeregistreerdeZiekte(rows as any[], users as any[], leave as any[], brusselsDay(new Date().toISOString()));

      // Verwachtingen-vs-praktijk over dit bestand: een dienstregelingswissel
      // waarvan de dag-type-lijsten nog niet bijgewerkt zijn, valt zo al in de
      // preview op i.p.v. pas als fantoomgaten op de dekking (20-08).
      const verwachtingsCheck = await berekenVerwachtingsCheck(rows as any[]);

      res.json({
        success: true,
        importedDays: rows.length,
        detectedDrivers: rows[0] ? Object.keys(rows[0].assignments).length : 0,
        generatedShifts: generatedPlanning.summary.generatedShifts,
        matchedServices: generatedPlanning.summary.matchedServices,
        skippedAbsences: generatedPlanning.summary.skippedAbsences,
        startDate,
        endDate,
        fileStartDate,
        fileEndDate,
        importedDates,
        existingStart,
        existingEnd,
        replacedExistingDays,
        retainedDays,
        verlofConflicts,
        dienstConflicten,
        matrixVerlofConflicts: matrixConflicts,
        ruilVerlofConflicts: replayConflicts,
        verlofBijCodediensten,
        ziekteDiensten,
        unknownCodes: generatedPlanning.summary.unknownCodes,
        unmatchedDrivers: generatedPlanning.summary.unmatchedDrivers,
        controleMelding: generatedPlanning.summary.controleMelding,
        servicesWithoutSegments: generatedPlanning.summary.servicesWithoutSegments,
        perDriver: perDriverNaRuilen,
        // De import meldde de replay wél in de log, het voorbeeld verzweeg hem —
        // terwijl de cijfers hierboven er al door beïnvloed zijn.
        reappliedSwaps: reapplied,
        // De gemiste ruilen bij naam, met bij wie de dienst in de Excel wél
        // staat: de waarschuwing vóór het bevestigen (06-11, dienst 2101).
        ruilenNietToepasbaar: reapplied.nietToepasbaar ?? [],
        // Per chauffeur de dagen die deze import verandert (alleen die dagen),
        // of null: geblokkeerd, de dagen lopen niet op, of niet te berekenen.
        plan,
        codeWijzigingen,
        parserWaarschuwingen,
        chauffeursNieuw,
        chauffeursVerdwenen,
        ziekTeRegistreren,
        verwachtingsCheck,
      });
    } catch (err: any) {
      console.error("Import-voorbeeld maken is mislukt.", err);
      res.status(500).json({ error: "Import-voorbeeld maken is mislukt." });
    }
  });

  // De knop "Planning opnieuw opbouwen". De kern (opbouw, ruil-replay, vangrails,
  // log, push-diff) staat in api/_lib/planningHeropbouw.ts en wordt gedeeld met
  // het automatisch bijwerken na een save van het dienstoverzicht.
  // `?droog=1` (09-10) schrijft niets en geeft het plan terug: per chauffeur
  // de dagen die zouden veranderen. Het scherm toont dat vóór de bevestiging.
  app.post("/api/planning/sync-from-matrix", authenticate, requireRole("planner", "admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const droog = String(req.query.droog ?? "") === "1";
      const uit = await heropbouwPlanning(req, "handmatig", { droog });
      if (uit.status === "geblokkeerd") {
        return res.status(400).json({ error: uit.melding, unknownCodes: uit.unknownCodes, unmatchedDrivers: uit.unmatchedDrivers, blocked: true });
      }
      if (uit.status === "bezet") return res.status(409).json({ error: uit.melding });
      if (uit.status === "droog") return res.json({ droog: true, plan: uit.plan });
      // "ongewijzigd" en "overgeslagen" bestaan alleen op de automatische weg.
      if (uit.status !== "bijgewerkt") return res.status(500).json({ error: "Planning opnieuw opbouwen is mislukt." });
      res.json({ success: true, ...uit.summary, notifiedDrivers: uit.gemeld });
    } catch (err: any) {
      console.error("Planning opnieuw opbouwen is mislukt.", err);
      res.status(500).json({ error: "Planning opnieuw opbouwen is mislukt." });
    }
  });

  // Geeft alle in-app beslissingen (verlof, dienstruil) sinds de vorige
  // matrix-import. Helpt de planner om Excel up-to-date te brengen voor de
  // volgende upload, zodat goedgekeurde wijzigingen niet stilzwijgend
  // overschreven worden.
  app.get("/api/planning-matrix/changes-since-import", authenticate, requireRole("planner", "admin"), async (_req, res) => {
    try {
      const history = await getPlanningMatrixHistory();
      const lastImport = history.length > 0 ? history[0] : null;
      const sinceIso = lastImport?.createdAt || new Date(0).toISOString();

      const [leave, swaps, users] = await Promise.all([getLeaveData(), getSwapsData(), getUsersData()]);
      const userName = (id?: string | null) => {
        if (!id) return null;
        return users.find((u) => String(u.id) === String(id))?.name || `Onbekend (${id})`;
      };

      const approvedLeave = leave
        .filter((l) => l.status === "approved" && l.decidedAt && l.decidedAt > sinceIso)
        .map((l) => ({
          id: l.id,
          userId: l.userId,
          userName: userName(l.userId),
          startDate: l.startDate,
          endDate: l.endDate,
          type: l.type,
          decidedAt: l.decidedAt,
        }));

      const approvedSwaps = swaps
        .filter((s) => s.status === "approved" && s.decidedAt && s.decidedAt > sinceIso)
        .map((s) => ({
          id: s.id,
          requesterId: s.requesterId,
          requesterName: userName(s.requesterId),
          targetDriverId: s.targetDriverId,
          targetName: userName(s.targetDriverId),
          shiftId: s.shiftId,
          decidedAt: s.decidedAt,
          // Bij een overname verhuist enkel de dienst van de aanvrager; er staat
          // geen tegenprestatie tegenover die de planner ook moet inboeken.
          swapType: normalizeSwapType(s.swapType),
        }));

      res.json({
        lastImport: lastImport
          ? { createdAt: lastImport.createdAt, importedDays: lastImport.importedDays }
          : null,
        approvedLeave,
        approvedSwaps,
      });
    } catch (err: any) {
      console.error("Changes-since-import error:", err);
      console.error("Kon wijzigingen niet ophalen.", err);
      res.status(500).json({ error: "Kon wijzigingen niet ophalen." });
    }
  });

  app.get("/api/planning-codes", authenticate, requireRole("planner", "admin"), async (_req, res) => {
    try {
      const codes = await getPlanningCodesData();
      res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(codes));
      res.json(codes);
    } catch (err: any) {
      console.error("Planningscodes laden is mislukt.", err);
      res.status(500).json({ error: "Planningscodes laden is mislukt." });
    }
  });

  app.post("/api/planning-codes", authenticate, requireRole("planner", "admin"), async (req, res) => {
    try {
      const codes = req.body;
      if (!Array.isArray(codes)) {
        return res.status(400).json({ error: "Ongeldig formaat: lijst verwacht." });
      }

      const previousCodes = await getPlanningCodesData();
      { const rp = revisionCheck(req, previousCodes); if (rp) return revisionProbleemResponse(res, "De planningscodes", rp); }
      const codesRemoved = detectMassDelete(previousCodes, codes, (c) => String(c?.code));
      if (codesRemoved !== null) return massDeleteResponse(res, codesRemoved, previousCodes.length, "planningscodes");
      await savePlanningCodesData(codes);
      await logActivity(
        req,
        "planning_codes",
        "Planningscodes opgeslagen",
        `${codes.length} planningscodes opgeslagen. ${summarizePlanningCodeChanges(previousCodes, codes)}.`,
      );

      // Per-code audit entries — code zelf is de unieke key (geen apart id)
      const codeDiff = diffPlanningCodeChanges(previousCodes, codes);
      const fmtCode = (c: typeof codes[number]) => `${c.code}, ${c.description || '(geen omschrijving)'} [${c.category}].`;
      for (const c of codeDiff.added) {
        await logActivity(req, "planning_codes", "Code toegevoegd", fmtCode(c), { type: "planning_code", id: c.code });
      }
      for (const c of codeDiff.changed) {
        await logActivity(req, "planning_codes", "Code gewijzigd", fmtCode(c), { type: "planning_code", id: c.code });
      }
      for (const c of codeDiff.removed) {
        await logActivity(req, "planning_codes", "Code verwijderd", fmtCode(c), { type: "planning_code", id: c.code });
      }

      // Revisie over de gecanoniseerde serverstaat (save normaliseert/dedupt),
      // zodat de volgende save geen vals conflict ziet.
      res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(await getPlanningCodesData()));
      res.json({ success: true, count: codes.length });
    } catch (err: any) {
      console.error("Planningscodes opslaan is mislukt.", err);
      res.status(500).json({ error: "Planningscodes opslaan is mislukt." });
    }
  });

  app.post("/api/planning/assign-service", authenticate, requireRole("planner", "admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const uit = await wijsDienstToeIntern(
        { date: req.body?.date, serviceNumber: req.body?.serviceNumber, driverId: req.body?.driverId },
        { id: String(req.appUser!.id), name: req.appUser!.name || "Planning", role: req.appUser!.role as "planner" | "admin" },
      );
      if ("fout" in uit) return res.status(uit.fout.status).json({ error: uit.fout.error });
      res.json({ success: true, rows: uit.rows });
    } catch (err) {
      console.error("Dienst toewijzen is mislukt.", err);
      res.status(500).json({ error: "Dienst toewijzen is mislukt." });
    }
  });
}
