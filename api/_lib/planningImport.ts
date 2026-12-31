import type { RequestHandler } from "express";
import type { AuthenticatedRequest, PlanningMatrixRow, ShiftRecord } from "./types.js";
import { replayTekst } from "./planningHeropbouw.js";
import { controleerImport } from "./importControle.js";
import { binnenPeriode, invoerStatus, parseMatrixInputMetPeriode, volledigePeriode } from "./matrixPeriode.js";
import { importMelding } from "./importMelding.js";
import { importPushTekst, verstuurRoosterPushes } from "./roosterMelding.js";
import { DAG_DMJ, PERIODE_DMJ } from "./helpers.js";
import { bouwPlanningUitMatrix, laadOpbouwBron, getPlanningData, getPlanningMatrixRows, logActivity, replacePlanningAndMatrix, savePlanningMatrixHistoryEntry, summarizeTokens, storeImportSnapshot } from "./storage.js";
import { dienstconflictTekst } from "../../shared/importDienstconflict.js";

// Een Excel inlezen: de weg die een hele periode van de planning vervangt.
// De volgorde is de bescherming en staat daarom op één plaats, knip ze niet in stukken:
// eerst lezen, opbouwen en controleren, dan weigeren als er iets blokkeert (nog voor er iets
// voor het herstelpunt gelezen wordt), dan nakijken dat elke dag binnen de gekozen periode valt,
// dan de stand van nu als herstelpunt bewaren, dan matrix
// en planning samen vervangen, en pas daarna historiek, logboek, seintjes en antwoord.
// Lukt het herstelpunt niet, of meldt de historiek dat ze niet bewaard is, dan gaat de import door.
export const planningImport: RequestHandler = async (req: AuthenticatedRequest, res) => {
  try {
    let rows, fileStartDate, fileEndDate, parserWaarschuwingen, periode;
    try {
      ({ rows, fileStartDate, fileEndDate, parserWaarschuwingen } = await parseMatrixInputMetPeriode(req.body));
      periode = volledigePeriode(req.body);
    } catch (parseErr: any) {
      return res.status(invoerStatus(parseErr)).json({ error: parseErr.message });
    }
    // De vroegste en de laatste dag, want dat bereik wordt vervangen, ook als
    // de dagen in het bestand niet oplopen.
    const importedDates = rows.map((row) => row.source_date).filter(Boolean).sort();
    const startDate = importedDates[0] || null;
    const endDate = importedDates[importedDates.length - 1] || null;

    // Bouw eerst, schrijf pas weg na strict-mode validatie. Als er onbekende
    // codes of niet-gematchte chauffeurs zijn, weiger de import zodat de
    // planner eerst de oorzaak kan rechtzetten.
    const bron = await laadOpbouwBron();
    const generatedPlanning = bouwPlanningUitMatrix({ rows, ...bron });
    const {
      reapplied, dienstConflicten, matrixConflicts, replayConflicts,
      verlofConflicts, verlofBijCodediensten, gedeeldeCodediensten, ziekteDiensten, bordBron, leave,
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

    // De gekozen periode is een harde grens. De rijen zijn er al op gekozen; dit
    // kijkt het resultaat na, ruilen inbegrepen, vóór er iets bewaard wordt.
    if (!binnenPeriode(periode, rows, generatedPlanning.shifts)) {
      return res.status(400).json({ error: `Import geweigerd: er zitten dagen in van buiten de gekozen periode ${PERIODE_DMJ(periode.van, periode.tot)}. Er is niets gewijzigd.` });
    }

    // Herstelpunt: de volledige stand van vóór deze import naar de
    // backups-bucket. Best-effort — een falend herstelpunt mag de import
    // niet tegenhouden, maar zonder pad verschijnt er ook geen
    // terugzet-knop bij deze import in de historiek.
    // De stand van vóór de import: het herstelpunt hieronder en de push-diff
    // na het vervangen lezen allebei dezelfde lijsten.
    const planningVoor = await getPlanningData();
    let matrixVoor: PlanningMatrixRow[] | null = null;
    let snapshotPath: string | null = null;
    try {
      matrixVoor = await getPlanningMatrixRows();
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
      `${rows.length} dagen verwerkt (periode ${rows.length ? PERIODE_DMJ(startDate, endDate) : "?"} vervangen; planning daarbuiten onaangetast${fileStartDate !== rows[0].source_date || fileEndDate !== rows[rows.length - 1].source_date ? `; selectie uit bestand ${PERIODE_DMJ(fileStartDate, fileEndDate)}` : ""}), ${generatedPlanning.summary.generatedShifts} diensten opgebouwd, ${replayTekst(reapplied)}. Onbekende codes: ${summarizeTokens(generatedPlanning.summary.unknownCodes)}. Niet-gematchte chauffeurs: ${summarizeTokens(generatedPlanning.summary.unmatchedDrivers)}.`,
    );

    // Alleen chauffeurs van wie het rooster in de geïmporteerde periode
    // écht verschilt krijgen een seintje, met de dagen erbij (09-10, keuze
    // Jarno: "Planning bijgewerkt" naar iedereen riep vragen op). Wie in die
    // periode nog niets had, hoort dat zijn planning klaarstaat. De tekst
    // noemt wat er op een gewijzigde dag nu staat: de rijen die hierboven
    // voor de periode geschreven zijn (ronde 6, punt 11).
    // Een codedienst of een dienst zonder uren telt mee, ziekte nooit
    // (importMelding.ts).
    const melding = importMelding({
      ...bordBron, leave, matrixVoor, planningVoor: planningVoor as ShiftRecord[],
      matrixNa: rows, planningNa: generatedPlanning.shifts, van: startDate, tot: endDate,
    });
    await verstuurRoosterPushes(melding.dagen, {
      titel: "Planning bijgewerkt",
      rijen: melding.rijen,
      tekst: (id, dagen, rijen) => importPushTekst({ hadDiensten: melding.hadDiensten(id), dagen, van: startDate, tot: endDate, rijen }),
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
};
