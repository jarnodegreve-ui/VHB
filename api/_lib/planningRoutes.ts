/**
 * Planning: diensten, planningsmatrix en -codes, dienstnotities, het toewijzen
 * van een open dienst (zie dienstToewijzen.ts), het maandbord (zie maandbord.ts)
 * en de beschikbaarheid (zie beschikbaarheid.ts).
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
import { heropbouwPlanning, replayTekst } from "./planningHeropbouw.js";
import { berekenCodeWijzigingen } from "./importCodeWijzigingen.js";
import type { ImportCodeWijziging } from "../../shared/importCodeWijziging.js";
import { controleerImport } from "./importControle.js";
import { gewijzigdeDagenPerChauffeur, importPushTekst, roosterDagAfdrukken, verstuurRoosterPushes } from "./roosterMelding.js";
import { berekenVerwachtingsCheck } from "./dekkingsControle.js";
import { wijzigingenSindsImport } from "./wijzigingenSindsImport.js";
import { beschikbaarheidPerDag } from "./beschikbaarheid.js";
import { maandbord } from "./maandbord.js";
import { wijsDienstToeIntern } from "./dienstToewijzen.js";
// Gedeelde API-contracten (zod) — zelfde schemas als de formulieren in src/.
import { addDagenIso, brusselsDay, DAG_DMJ, PERIODE_DMJ, sortedNameToken, vindOngeregistreerdeZiekte } from "./helpers.js";
// Excel-werk (xlsx lui geladen, daarom async): zie api/_lib/matrixXlsx.ts.
import { parsePlanningMatrixXlsxMetWaarschuwingen } from "./matrixXlsx.js";
import { leesMatrixUpload } from "./matrixUpload.js";
import { bouwPlanningUitMatrix, laadOpbouwBron, getPlanningMatrixGrenzen, getPlanningCodesData, getPlanningData, getPlanningHorizon, getPlanningMatrixHistory, getPlanningMatrixRows, getUsersData, logActivity, replacePlanningAndMatrix, savePlanningCodesData, savePlanningData, clearPlanningData, savePlanningMatrixHistoryEntry, summarizePlanningCodeChanges, diffPlanningCodeChanges, summarizeTokens, getPlanningNotes, upsertPlanningNote, deletePlanningNote, storeImportSnapshot, getImportSnapshot, restorePlanningAndMatrixSnapshot } from "./storage.js";
import { COLLECTION_REVISION_HEADER, ISO_DAY_RE, detectMassDelete, massDeleteResponse, revisionCheck, revisionOf, revisionProbleemResponse, viewUrl } from "./collectie.js";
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

  app.get("/api/availability", authenticate, beschikbaarheidPerDag);

  app.get("/api/month-planning", authenticate, maandbord);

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
      const bron = await laadOpbouwBron();
      const generatedPlanning = bouwPlanningUitMatrix({ rows, ...bron });
      const {
        reapplied, dienstConflicten, matrixConflicts, replayConflicts,
        verlofConflicts, verlofBijCodediensten, gedeeldeCodediensten, ziekteDiensten,
      } = await controleerImport(bron, rows, generatedPlanning);

      if (
        generatedPlanning.summary.unknownCodes.length > 0 ||
        generatedPlanning.summary.unmatchedDrivers.length > 0 ||
        verlofConflicts.length > 0 ||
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
          verlofConflicts,
          dienstConflicten,
          matrixVerlofConflicts: matrixConflicts,
          ruilVerlofConflicts: replayConflicts,
          verlofBijCodediensten, gedeeldeCodediensten,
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
        verlofBijCodediensten, gedeeldeCodediensten,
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
      const {
        reapplied, dienstConflicten, matrixConflicts, replayConflicts, verlofConflicts,
        verlofBijCodediensten, gedeeldeCodediensten, ziekteDiensten, bordBron, straks, leave,
      } = await controleerImport(bron, rows, generatedPlanning);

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
              ...bordBron, matrix: bestaandeMatrix, van: startDate, tot: endDate, straks,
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

      // perDriver komt uit bouwPlanningUitMatrix en is dus van vóór de replay:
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
        verlofBijCodediensten, gedeeldeCodediensten,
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

  app.get("/api/planning-matrix/changes-since-import", authenticate, requireRole("planner", "admin"), wijzigingenSindsImport);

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
