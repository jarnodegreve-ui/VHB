/**
 * De eigen voorkeuren bewaren. accountRoutes.ts meldt dit adres als laatste aan.
 */

import express from "express";
import type { AuthenticatedRequest } from "./types.js";
import { authenticate } from "./middleware.js";
import { isMissingTableError } from "./deviceGate.js";
import { invalidateUsersCache } from "./userCache.js";
import { meVoorkeurenBodySchema, pasVoorkeurenPatchToe } from "../../shared/schemas/dashboardVoorkeuren.js";
import { valideerRecord } from "./valideer.js";
import { updateUserDashboardVoorkeuren } from "./storage.js";

export function mountVoorkeuren(app: express.Express) {
  // --- Eigen voorkeuren (dashboardindeling, startscherm, meldingssoorten, onderbalk, tijd op portaal) ---
  // Alleen het eigen profiel; de jsonb-kolom users.dashboardvoorkeuren komt
  // via toPublicUser terug in /api/me (niet in /api/users — persoonlijke
  // UI-staat). Ongeldige body → 400 (zod, shared/schemas/dashboardVoorkeuren).
  // De body is een deelwijziging: het dashboard stuurt de tegel-sleutels,
  // Instellingen het startscherm of de meldingssoorten; hier voegen we samen
  // met wat er al staat (punt 15, 15-09), zodat het ene scherm de voorkeur van
  // het andere niet overschrijft. `null` wist een optionele voorkeur.
  app.patch("/api/me/voorkeuren", authenticate, async (req: AuthenticatedRequest, res) => {
    const body = valideerRecord(res, meVoorkeurenBodySchema, req.body);
    if (!body) return;
    // De eigen onderbalk is alleen voor een admin (14-12, keuze Jarno). Ook
    // `null` (standaard herstellen) wijzigt die sleutel, dus ook dat niet.
    // De rol is die van het account: "Bekijk als chauffeur" bestaat alleen
    // in de app.
    if (body.dashboard.onderbalk !== undefined && req.appUser!.role !== "admin") {
      return res.status(403).json({ error: "Alleen een beheerder kan de onderbalk aanpassen." });
    }
    // Wie meetelt in "Tijd op portaal" (15-12): Activiteit is alleen voor
    // een admin, dus deze keuze ook.
    if (body.dashboard.tijdNietMee !== undefined && req.appUser!.role !== "admin") {
      return res.status(403).json({ error: "Alleen een beheerder kan dit aanpassen." });
    }
    try {
      // req.appUser komt uit de gebruikerscache, die bij elke save hieronder
      // geleegd wordt; opeenvolgende PATCHes zien dus elkaars resultaat.
      const nieuw = pasVoorkeurenPatchToe(req.appUser!.dashboardVoorkeuren, body.dashboard);
      await updateUserDashboardVoorkeuren(String(req.appUser!.id), nieuw);
      // Het profiel zit in de auth-cache (userCache.ts): anders gaf /api/me
      // tot 30 s de oude indeling terug.
      invalidateUsersCache();
      res.json({ success: true, dashboardVoorkeuren: nieuw });
    } catch (err: any) {
      const msg = String(err?.message ?? "").toLowerCase();
      if (isMissingTableError(err) || err?.code === "PGRST204" || /dashboardvoorkeuren/.test(msg)) {
        return res.status(503).json({ error: "De kolom users.dashboardvoorkeuren bestaat nog niet: draai supabase/2026-09-06_meldingen.sql in de SQL Editor." });
      }
      console.error("Voorkeuren opslaan is mislukt.", err);
      res.status(500).json({ error: "Voorkeuren opslaan is mislukt." });
    }
  });
}
