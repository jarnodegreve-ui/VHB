/**
 * Gebruikers: collectie- en per-record-routes, vervaldata, wachtwoord- en
 * MFA-reset, en uitnodigen voor het portaal.
 *
 * Verhuisd uit api/index.ts (21-09, verbeterronde 4, G1): dat bestand was
 * 6.344 regels en elke wijziging raakte dezelfde importkop. De code is
 * verplaatst, niet herschreven; api/index.ts bouwt de app op en mount de
 * domeinen in dezelfde volgorde als voorheen.
 */

import express from "express";
import { mountUitnodigingen } from "./gebruikersUitnodigen.js";
import { mountGebruikersHerstel } from "./gebruikersHerstel.js";
import { mountGebruikersVervaldata } from "./gebruikersVervaldata.js";
import { mountGebruikersBeheer } from "./gebruikersBeheer.js";
import { mountUitDienst } from "./gebruikersUitDienst.js";

export function mountGebruikersRoutes(app: express.Express) {
  mountUitnodigingen(app);
  mountGebruikersHerstel(app);

  // De verloftype-labels (LEAVE_TYPE_LABEL) wonen sinds de consolidatie in
  // helpers.ts, naast de drift-test tegen de bewuste client-kopie in
  // src/lib/format.ts.

  mountGebruikersVervaldata(app);
  mountGebruikersBeheer(app);
  mountUitDienst(app);
}
