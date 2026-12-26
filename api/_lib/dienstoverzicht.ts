import { variantenTekst } from "../../shared/dagtype.js";
import { versieLabel, versieVoorDatum } from "../../shared/dienstregeling.js";
import type express from "express";
import type { AuthenticatedRequest } from "./types.js";
import { COLLECTION_REVISION_HEADER, detectMassDelete, massDeleteResponse, revisionCheck, revisionOf, revisionProbleemResponse } from "./collectie.js";
import { brusselsDay } from "./helpers.js";
import { dienstenVerschillenVoorPlanning, heropbouwNaDienstoverzicht, planningUitkomstVoorAntwoord } from "./planningHeropbouw.js";
import { DienstregelingOnbekend, MigratieOntbreektError, diffServiceChanges, getDienstregelingen, getServicesData, logActivity, saveServicesData, summarizeServiceChanges } from "./storage.js";
import { dienstenPerPeriode } from "./dienstenPerPeriode.js";

/** `?versie=<id>` op /api/services: de gevraagde dienstregelingversie, of undefined (vandaag). */
const versieUitQuery = (req: express.Request): string | undefined => String(req.query.versie ?? "").trim() || undefined;

// `?van=<dag>&tot=<dag>`: welke diensten er op welke dag gelden (dienstenPerPeriode.ts).
// `?versie=<id>`: het dienstoverzicht van die dienstregelingversie (08-10);
// zonder parameter de versie die vandaag geldt, zoals elk ander scherm ze ziet.
export const dienstoverzichtLezen: express.RequestHandler = async (req, res) => {
  try {
    if (req.query.van !== undefined || req.query.tot !== undefined) return await dienstenPerPeriode(req, res);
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

/**
 * De lijst op het scherm is niet (zeker) die van de dienstregeling die nu geldt. Eigen `conflict`, geen 'revision': dan toont ook een
 * scherm van voor deze regel (26-12) de reden, in plaats van te verversen en te vragen het nog eens te proberen.
 */
const andereDienstregeling = (res: express.Response, error: string, reden: string) =>
  res.status(409).json({ error, details: `${reden} Er is niets bewaard. Vernieuw de pagina en probeer het opnieuw.`, conflict: "dienstregeling" });

export const dienstoverzichtBewaren: express.RequestHandler = async (req: AuthenticatedRequest, res) => {
  try {
    const newData = req.body;
    if (Array.isArray(newData)) {
      // Zonder gevraagde versie: die van vandaag. Eén keer bepaald en daarna overal op id, zodat middernacht nooit tussen het nakijken
      // en het bewaren valt. Zonder versies blijft het de hele tabel.
      const gevraagd = versieUitQuery(req);
      const versieId = gevraagd ?? versieVoorDatum(await getDienstregelingen(), brusselsDay(new Date().toISOString()))?.id;
      const previousServices = await getServicesData({ versieId });
      // De import-flow in dienstoverzicht-beheer vervangt legitiem de hele
      // collectie (verse ids per upload) en meldt dat expliciet via header.
      const isBulkReplace = req.headers["x-bulk-replace"] === "1";
      // De volledige-vervang-import is in de UI admin-only; dwing dat ook
      // server-side af (de header omzeilt anders de wipe-vangrail).
      if (isBulkReplace && req.appUser?.role !== "admin") {
        return res.status(403).json({ error: "Bulk-import van het dienstoverzicht is alleen voor admins." });
      }
      // Voor welke dienstregeling is de lijst op het scherm (X-Dienstregeling)? Een scherm dat al open stond van voor een nieuwe
      // dienstregeling, zou anders de nieuwe lijst vervangen door de oude.
      const voor = gevraagd ?? req.headers["x-dienstregeling"];
      if (voor && voor !== versieId) return andereDienstregeling(res, "De dienstregeling is intussen gewijzigd", "Intussen geldt een andere dienstregeling dan die op je scherm.");
      // Zegt het scherm het niet (het stond al open van voor deze regel, of zijn versies laadden niet), dan mag alleen een gewone
      // bewaring door, en alleen op de lijst van nu. Een import nooit. Ook geen gewoon revisieconflict: daarop ververst zo'n scherm
      // zijn lijst, en dan komt de tweede klik in de nieuwe dienstregeling terwijl het scherm de oude noemt.
      const revisie = revisionCheck(req, previousServices);
      const zegtNiets = versieId && !voor && (isBulkReplace || revisie);
      if (zegtNiets || (isBulkReplace && revisie === "ontbreekt")) return andereDienstregeling(res, "Onbekend voor welke dienstregeling", "Je scherm zegt niet voor welke dienstregeling deze lijst is.");
      // Eén diff, vóór de opslag: voor de autorisatie hieronder én voor de
      // per-dienst logregels erna.
      const diff = diffServiceChanges(previousServices, newData);
      // Ook voor een import: die neemt de afwijkende uren per dagtype over van de lijst op het scherm.
      if (revisie) return revisionProbleemResponse(res, "Het dienstoverzicht", revisie);
      if (!isBulkReplace) {
        // Bulk-import vervangt bewust de hele collectie → de wipe-check
        // alleen voor gewone bewerkingen.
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
      const versieTekst = gevraagd ? await versieOmschrijving(gevraagd) : "";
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
