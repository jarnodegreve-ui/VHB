/**
 * Account: /api/me, sessie, voorkeuren, push-abonnementen, meldingen en de
 * agenda-feed.
 *
 * Verhuisd uit api/index.ts (21-09, verbeterronde 4, G1): dat bestand was
 * 6.344 regels en elke wijziging raakte dezelfde importkop. De code is
 * verplaatst, niet herschreven; api/index.ts bouwt de app op en mount de
 * domeinen in dezelfde volgorde als voorheen.
 */

import express from "express";
import { mountProfiel } from "./accountProfiel.js";
import { mountSessie } from "./accountSessie.js";
import { mountAgenda } from "./accountAgenda.js";
import { mountPush } from "./accountPush.js";
import { mountMeldingen } from "./accountMeldingen.js";
import { mountVoorkeuren } from "./accountVoorkeuren.js";

// Per onderwerp een eigen bestand. Dit is de volgorde waarin de server de adressen kent.
export function mountAccountRoutes(app: express.Express) {
  mountProfiel(app);
  mountSessie(app);
  mountAgenda(app);
  mountPush(app);
  mountMeldingen(app);
  mountVoorkeuren(app);
}
