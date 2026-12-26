/**
 * Cron en back-up: nachtelijke back-up, weekrapport, herstelproef,
 * rooster-meldingen, foutdigest, en handmatig back-up/herstel.
 *
 * Verhuisd uit api/index.ts (21-09, verbeterronde 4, G1): dat bestand was
 * 6.344 regels en elke wijziging raakte dezelfde importkop. De code is
 * verplaatst, niet herschreven; api/index.ts bouwt de app op en mount de
 * domeinen in dezelfde volgorde als voorheen.
 */
import type express from "express";
import { mountHandmatigeBackup } from "./cron/handmatigeBackup.js";
import { mountNachtelijkeBackup } from "./cron/nachtelijkeBackup.js";
import { mountHerstelproef } from "./cron/herstelproef.js";
import { mountRoosterMeldingen } from "./cron/roosterMeldingen.js";
import { mountDagoverzicht } from "./cron/dagoverzicht.js";
import { mountHerstellen } from "./cron/herstellen.js";

export { buildBackupPayload } from "./cron/backupInhoud.js";
export { overzichtVerzending } from "./cron/dagoverzicht.js";

export function mountCronRoutes(app: express.Express) {
  mountHandmatigeBackup(app);
  mountNachtelijkeBackup(app);
  mountHerstelproef(app);
  mountRoosterMeldingen(app);
  mountDagoverzicht(app);
  mountHerstellen(app);
}
