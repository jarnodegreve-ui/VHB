/**
 * Het eigen profiel (/api/me) en het overzicht van de eigen beveiliging.
 * accountRoutes.ts meldt deze adressen aan. De sessiestart waar de uitleg
 * hieronder naar verwijst, staat in accountSessie.ts.
 */

import express from "express";
import type { AuthenticatedRequest } from "./types.js";
import { isStafRol, mfaStafVerplicht, authenticate, isDeviceGateEnabled, DEVICE_TOKEN_HEADER } from "./middleware.js";
import { isMissingTableError } from "./deviceGate.js";
import { verlofDichtVeld } from "./verlofToegang.js";
import { getDeviceCached } from "./deviceCache.js";
import { getRecentLogins } from "./storage.js";

export function mountProfiel(app: express.Express) {
  // Eigen profiel + wat de app vóór de eerste inhoud moet weten (punt 19,
  // 15-09): het toestel-oordeel en, voor staf, de beveiligingsstatus. Zo kan
  // de client de toestelregistratie parallel starten i.p.v. ervóór, en hoeft
  // staf /api/me/beveiliging niet meer apart te wachten. De route blijft
  // gewoon achter de toestel-gate (middleware): een wachtend of geblokkeerd
  // toestel krijgt hier nog steeds 403 device_pending/device_revoked, precies
  // zoals voorheen; `toestel` beschrijft het toestel dat de gate al doorliet
  // (of 'onbekend': staf zonder rij, of schakelaar uit).
  //
  // Vorm: { ...profiel, toestel: { status, gateActief }, beveiliging?: { mfaVerplicht, aal } }.
  app.get("/api/me", authenticate, async (req: AuthenticatedRequest, res) => {
    const user = req.appUser!;
    const staf = isStafRol(user.role);
    const rawToken = String(req.headers[DEVICE_TOKEN_HEADER] ?? "").trim();
    const deviceToken = rawToken.length > 0 && rawToken.length <= 100 ? rawToken : "";
    let toestel: { status: "approved" | "pending" | "revoked" | "onbekend"; gateActief: boolean } = { status: "onbekend", gateActief: false };
    try {
      // Het toestel dat de gate al opzocht (req.device) hergebruiken; alleen
      // wanneer de gate niet keek (staf zonder token, ontbrekende tabel) zelf
      // opzoeken, via dezelfde korte cache.
      const [device, gateActief] = await Promise.all([
        req.device !== undefined
          ? Promise.resolve(req.device)
          : deviceToken ? getDeviceCached(String(user.id), deviceToken) : Promise.resolve(null),
        isDeviceGateEnabled(),
      ]);
      toestel = { status: device?.status ?? "onbekend", gateActief };
    } catch (err) {
      // Informatief veld: een ontbrekende tabel of DB-hik mag het profiel niet
      // blokkeren (de gate zelf heeft al beslist).
      if (!isMissingTableError(err)) console.error("Toestel-oordeel bij /api/me mislukt:", err);
    }
    // Verlof dicht voor chauffeurs en techniekers (02-12): het profiel zegt
    // het erbij, zodat het verlofscherm de stand kent bij zijn eerste beeld
    // (geen extra verzoek, geen skelet, niets dat verspringt). Alleen aanwezig
    // als het dicht staat, voor elke rol: staf leest er de strook op het
    // verlofscherm uit. Hetzelfde veld staat op de sessiestart hieronder.
    res.json({
      ...user,
      toestel,
      ...(staf ? { beveiliging: { mfaVerplicht: mfaStafVerplicht(), aal: req.aal ?? "aal1" } } : {}),
      ...(await verlofDichtVeld()),
    });
  });

  // Instellingen › Beveiliging + de pre-app-beslissing "moet deze staf-gebruiker
  // nu een code invoeren of zich inschrijven?". MFA-exempt (zie middleware):
  // dit is juist de route die vóór de code gelezen wordt.
  app.get("/api/me/beveiliging", authenticate, async (req: AuthenticatedRequest, res) => {
    try {
      const user = req.appUser!;
      const staf = isStafRol(user.role);
      const aanmeldingen = await getRecentLogins(String(user.id));
      res.json({ staf, mfaVerplicht: staf && mfaStafVerplicht(), aal: req.aal ?? "aal1", aanmeldingen });
    } catch (err) {
      console.error("Beveiligingsoverzicht mislukt:", err);
      res.status(500).json({ error: "Beveiligingsoverzicht kon niet geladen worden." });
    }
  });
}
