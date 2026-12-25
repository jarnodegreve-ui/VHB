/**
 * De eigen meldingen: lezen, als gelezen markeren en verwijderen.
 * accountRoutes.ts meldt deze adressen aan.
 */

import express from "express";
import type { AuthenticatedRequest } from "./types.js";
import { authenticate } from "./middleware.js";
import { isMissingTableError } from "./deviceGate.js";
// Gedeelde API-contracten (zod) — zelfde schemas als de formulieren in src/.
import { meldingenGelezenBodySchema, meldingenVerwijderBodySchema } from "../../shared/schemas/meldingen.js";
import { MELDINGEN_IN_LIJST } from "../../shared/meldingenLijst.js";
import { valideerRecord } from "./valideer.js";
import { getMeldingen, telOngelezenMeldingen, markeerMeldingenGelezen, verwijderMeldingen } from "./storage.js";
import { isPlainRecord } from "./collectie.js";

export function mountMeldingen(app: express.Express) {
  // --- Meldingencentrum (2026-09-06_meldingen.sql) ---
  // Elke push die de API verstuurt (sendPushToUsers) staat óók als rij in
  // public.meldingen — ook voor wie geen push-abonnement heeft. De app toont
  // de eigen rijen onder /meldingen (bel in de topbar) en luistert via
  // Realtime op de eigen user_id. Zonder migratie: lege lijst, geen crash.
  app.get("/api/meldingen", authenticate, async (req: AuthenticatedRequest, res) => {
    try {
      const userId = String(req.appUser!.id);
      const [meldingen, ongelezen] = await Promise.all([getMeldingen(userId, MELDINGEN_IN_LIJST), telOngelezenMeldingen(userId)]);
      res.json({ meldingen, ongelezen });
    } catch (err) {
      if (isMissingTableError(err)) return res.json({ meldingen: [], ongelezen: 0, migratie: "2026-09-06_meldingen.sql" });
      console.error("Meldingen laden is mislukt.", err);
      res.status(500).json({ error: "Meldingen laden is mislukt." });
    }
  });

  // Gelezen markeren: { ids: [...] } voor een selectie, zonder ids = alles.
  // Altijd op de eigen rijen gescoped (user_id in de query), dus andermans
  // ids doen niets.
  app.post("/api/meldingen/gelezen", authenticate, async (req: AuthenticatedRequest, res) => {
    const body = valideerRecord(res, meldingenGelezenBodySchema, isPlainRecord(req.body) ? req.body : {});
    if (!body) return;
    try {
      const gelezen = await markeerMeldingenGelezen(String(req.appUser!.id), body.ids);
      res.json({ success: true, gelezen });
    } catch (err) {
      if (isMissingTableError(err)) return res.status(503).json({ error: "De meldingen-tabel bestaat nog niet: draai supabase/2026-09-06_meldingen.sql in de SQL Editor." });
      console.error("Meldingen gelezen markeren is mislukt.", err);
      res.status(500).json({ error: "Meldingen bijwerken is mislukt." });
    }
  });

  // Verwijderen: { ids: [...] }. Altijd op de eigen rijen gescoped (user_id in
  // de query), dus andermans ids doen niets. Per stuk (het kruisje, met
  // ongedaan maken in de app) of "Alles wissen" (29-11, na een vraag vooraf):
  // dan stuurt de app de ids van haar lijst, hoogstens MELDINGEN_IN_LIJST.
  app.delete("/api/meldingen", authenticate, async (req: AuthenticatedRequest, res) => {
    const body = valideerRecord(res, meldingenVerwijderBodySchema, isPlainRecord(req.body) ? req.body : {});
    if (!body) return;
    try {
      const verwijderd = await verwijderMeldingen(String(req.appUser!.id), body.ids);
      res.json({ success: true, verwijderd });
    } catch (err) {
      if (isMissingTableError(err)) return res.status(503).json({ error: "De meldingen-tabel bestaat nog niet: draai supabase/2026-09-06_meldingen.sql in de SQL Editor." });
      console.error("Meldingen verwijderen is mislukt.", err);
      res.status(500).json({ error: "Meldingen verwijderen is mislukt." });
    }
  });
}
