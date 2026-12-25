import type express from "express";
import { mountLoonCodes } from "./loonCodes.js";
import { mountDagafsluiting } from "./loonDagafsluiting.js";
import { mountLoonExport } from "./loonExport.js";
import { mountLoonMedewerkers } from "./loonMedewerkers.js";

/**
 * Loon (fase B Access-migratie, 13-09): dagafsluiting en Easypay-export.
 * Alles staf-only (planner/admin); de export en de instellingen admin-only
 * waar dat nodig is. Zonder migratie: 503 met de bestandsnaam.
 *
 * De adressen staan per onderdeel in een eigen bestand. Hier staat alleen in
 * welke volgorde ze meedoen.
 */

export function mountLoonRoutes(app: express.Express) {
  mountLoonCodes(app);
  mountLoonMedewerkers(app);
  mountDagafsluiting(app);
  mountLoonExport(app);
}
