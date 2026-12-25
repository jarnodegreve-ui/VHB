/**
 * Communicatie: omleidingen, updates met hun bijlagen en leesbevestigingen,
 * en de dringende mail. Ook de twee adressen van het dienstoverzicht
 * (/api/services): wat die doen, staat in dienstoverzicht.ts.
 *
 * Verhuisd uit api/index.ts (21-09, verbeterronde 4, G1): dat bestand was
 * 6.344 regels en elke wijziging raakte dezelfde importkop. De code is
 * verplaatst, niet herschreven; api/index.ts bouwt de app op en mount de
 * domeinen in dezelfde volgorde als voorheen.
 */

import express from "express";
import { authenticate, requireRole } from "./middleware.js";
// Excel-werk (xlsx lui geladen, daarom async): zie api/_lib/matrixXlsx.ts.
import { dienstoverzichtBewaren, dienstoverzichtLezen } from "./dienstoverzicht.js";
import { mountOmleidingen } from "./communicatieOmleidingen.js";
import { mountUpdates } from "./communicatieUpdates.js";

export function mountCommunicatieRoutes(app: express.Express) {
  mountOmleidingen(app);

  // Alleen planner en admin (23-09, Jarno): het leesrecht voor elke rol was
  // een overblijfsel van toen chauffeurs het Dienstoverzicht nog zagen (tot
  // 26-04); geen chauffeur- of techniekerscherm vraagt deze lijst op.
  app.get("/api/services", authenticate, requireRole("planner", "admin"), dienstoverzichtLezen);

  app.post("/api/services", authenticate, requireRole("planner", "admin"), dienstoverzichtBewaren);

  mountUpdates(app);
}
