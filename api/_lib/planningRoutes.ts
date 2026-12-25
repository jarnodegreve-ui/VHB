/**
 * Planning: diensten, planningsmatrix en -codes, dienstnotities, het voorbeeld
 * van een import (zie importVoorbeeld.ts), het inlezen zelf (zie planningImport.ts),
 * het toewijzen van een open dienst (zie dienstToewijzen.ts), het maandbord (zie
 * maandbord.ts) en de beschikbaarheid (zie beschikbaarheid.ts).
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
import { heropbouwPlanning } from "./planningHeropbouw.js";
import { importVoorbeeld } from "./importVoorbeeld.js";
import { planningImport } from "./planningImport.js";
import { wijzigingenSindsImport } from "./wijzigingenSindsImport.js";
import { beschikbaarheidPerDag } from "./beschikbaarheid.js";
import { maandbord } from "./maandbord.js";
import { wijsDienstToeIntern } from "./dienstToewijzen.js";
// Gedeelde API-contracten (zod) — zelfde schemas als de formulieren in src/.
import { DAG_DMJ } from "./helpers.js";
import { getPlanningCodesData, getPlanningData, getPlanningHorizon, getPlanningMatrixHistory, getPlanningMatrixRows, getUsersData, logActivity, savePlanningCodesData, savePlanningData, clearPlanningData, summarizePlanningCodeChanges, diffPlanningCodeChanges, summarizeTokens, getPlanningNotes, upsertPlanningNote, deletePlanningNote, getImportSnapshot, restorePlanningAndMatrixSnapshot } from "./storage.js";
import { COLLECTION_REVISION_HEADER, ISO_DAY_RE, detectMassDelete, massDeleteResponse, revisionCheck, revisionOf, revisionProbleemResponse, viewUrl } from "./collectie.js";
import { planningTijdFout } from "./planningTijden.js";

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

  app.post("/api/planning-matrix/import", authenticate, requireRole("planner", "admin"), planningImport);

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

  app.post("/api/planning-matrix/preview", authenticate, requireRole("planner", "admin"), importVoorbeeld);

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
