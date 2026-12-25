import { variantenTekst } from "../../shared/dagtype.js";
import { versieLabel } from "../../shared/dienstregeling.js";
import type express from "express";
import type { AuthenticatedRequest } from "./types.js";
import { COLLECTION_REVISION_HEADER, detectMassDelete, massDeleteResponse, revisionCheck, revisionOf, revisionProbleemResponse } from "./collectie.js";
import { dienstenVerschillenVoorPlanning, heropbouwNaDienstoverzicht, planningUitkomstVoorAntwoord } from "./planningHeropbouw.js";
import { DienstregelingOnbekend, MigratieOntbreektError, diffServiceChanges, getDienstregelingen, getServicesData, logActivity, saveServicesData, summarizeServiceChanges } from "./storage.js";

/** `?versie=<id>` op /api/services: de gevraagde dienstregelingversie, of undefined (vandaag). */
const versieUitQuery = (req: express.Request): string | undefined => String(req.query.versie ?? "").trim() || undefined;

// `?versie=<id>`: het dienstoverzicht van die dienstregelingversie (08-10);
// zonder parameter de versie die vandaag geldt, zoals elk ander scherm ze ziet.
export const dienstoverzichtLezen: express.RequestHandler = async (req, res) => {
  try {
    const data = await getServicesData({ versieId: versieUitQuery(req) });
    res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(data));
    res.json(data);
  } catch (err) {
    if (err instanceof DienstregelingOnbekend) return res.status(404).json({ error: "Deze versie van de dienstregeling bestaat niet (meer)." });
    console.error("Error reading services data:", err);
    res.status(500).json({ error: "Gegevens laden is mislukt." });
  }
};

/** " (versie vanaf 14/11/2026)" voor de logregel; leeg als de versie onbekend is. */
const versieOmschrijving = async (versieId: string): Promise<string> => {
  try {
    const versie = (await getDienstregelingen()).find((v) => v.id === versieId);
    return versie ? ` (${versieLabel(versie).replace(/^Vanaf /, "versie vanaf ")})` : "";
  } catch {
    return "";
  }
};

export const dienstoverzichtBewaren: express.RequestHandler = async (req: AuthenticatedRequest, res) => {
  try {
    const newData = req.body;
    if (Array.isArray(newData)) {
      const versieId = versieUitQuery(req);
      const previousServices = await getServicesData({ versieId });
      // De import-flow in dienstoverzicht-beheer vervangt legitiem de hele
      // collectie (verse ids per upload) en meldt dat expliciet via header.
      const isBulkReplace = req.headers["x-bulk-replace"] === "1";
      // De volledige-vervang-import is in de UI admin-only; dwing dat ook
      // server-side af (de header omzeilt anders de wipe-vangrail).
      if (isBulkReplace && req.appUser?.role !== "admin") {
        return res.status(403).json({ error: "Bulk-import van het dienstoverzicht is alleen voor admins." });
      }
      // Eén diff, vóór de opslag: voor de autorisatie hieronder én voor de
      // per-dienst logregels erna.
      const diff = diffServiceChanges(previousServices, newData);
      if (!isBulkReplace) {
        // Bulk-import vervangt bewust de hele collectie → revisie-/wipe-checks
        // alleen voor gewone bewerkingen.
        { const rp = revisionCheck(req, previousServices); if (rp) return revisionProbleemResponse(res, "Het dienstoverzicht", rp); }
        // Diensten verwijderen is in de UI admin-only (ManageServicesView:
        // geen "Verwijderen" in het rijmenu voor een planner). De server
        // hield dat tot 22-09 niet tegen: een planner kon met een
        // handgemaakte POST zonder die dienst toch verwijderen. Nu geldt
        // dezelfde grens hier (beslissing Jarno, ronde 5, Dienstoverzicht §6).
        if (diff.removed.length > 0 && req.appUser?.role !== "admin") {
          return res.status(403).json({ error: "Diensten verwijderen is alleen beschikbaar voor admins." });
        }
        const servicesRemoved = detectMassDelete(previousServices, newData);
        if (servicesRemoved !== null) return massDeleteResponse(res, servicesRemoved, previousServices.length, "diensten");
      }
      await saveServicesData(newData, { versieId });
      // Eén lezing van wat er nu écht staat (genormaliseerd door de opslag):
      // voor de revisie-header én om te beslissen of de planning mee moet.
      const opgeslagen = await getServicesData({ versieId });

      // Global summary entry (zoals voorheen), met de versie erbij als die
      // niet de huidige is.
      const versieTekst = versieId ? await versieOmschrijving(versieId) : "";
      await logActivity(
        req,
        "services",
        "Diensten opgeslagen",
        `${newData.length} diensten opgeslagen${versieTekst}. ${summarizeServiceChanges(previousServices, newData)}.`,
      );

      // Per-service entries voor per-entity wijzigingsgeschiedenis
      const formatService = (s: typeof newData[number]) => {
        const anders = variantenTekst(s.varianten);
        return `Dienst ${s.serviceNumber} (${s.startTime}–${s.endTime}${s.startTime2 ? `, ${s.startTime2}–${s.endTime2}` : ''}${s.startTime3 ? `, ${s.startTime3}–${s.endTime3}` : ''}).${anders ? ` Anders op ${anders}.` : ''}`;
      };
      for (const s of diff.added) {
        await logActivity(req, "services", "Dienst toegevoegd", formatService(s), { type: "service", id: s.id });
      }
      for (const s of diff.changed) {
        await logActivity(req, "services", "Dienst gewijzigd", formatService(s), { type: "service", id: s.id });
      }
      for (const s of diff.removed) {
        await logActivity(req, "services", "Dienst verwijderd", formatService(s), { type: "service", id: s.id });
      }

      // Planning automatisch bijwerken (Jarno 20-09): de tijden, delen en
      // loopnummers uit het dienstoverzicht komen anders pas bij de chauffeurs
      // na een klik op "Planning opnieuw opbouwen". Alleen bij een inhoudelijk
      // verschil; de save hierboven is op dit punt al geslaagd en blijft dat,
      // wat de heropbouw ook doet (heropbouwNaDienstoverzicht gooit nooit).
      const planning = dienstenVerschillenVoorPlanning(previousServices as any[], opgeslagen as any[])
        ? planningUitkomstVoorAntwoord(await heropbouwNaDienstoverzicht(req))
        : { status: "niet-nodig" as const };

      res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(opgeslagen));
      res.json({ success: true, count: newData.length, planning });
    } else {
      res.status(400).json({ error: "Ongeldig formaat: lijst verwacht." });
    }
  } catch (err: any) {
    if (err instanceof DienstregelingOnbekend) return res.status(404).json({ error: "Deze versie van de dienstregeling bestaat niet (meer)." });
    // Afwijking per dagtype opgeslagen terwijl de kolom er nog niet is (10-10).
    if (err instanceof MigratieOntbreektError) return res.status(503).json({ error: err.message });
    const errorMessage = err.message || (typeof err === 'object' ? JSON.stringify(err) : String(err));
    console.error("Error saving services data:", errorMessage);
    console.error("Opslaan is mislukt.", errorMessage);
    res.status(500).json({ error: "Opslaan is mislukt." });
  }
};
