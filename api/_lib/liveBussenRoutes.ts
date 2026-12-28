import type express from "express";
import { LIVE_BUSSEN_ROLLEN } from "../../shared/toegang.js";
import { liveBussen } from "./liveBussen/stand.js";
import { authenticate, requireRole } from "./middleware.js";

/**
 * Live voertuigen (28-12): waar de eigen bussen nu rijden, voorlopig alleen
 * voor planner en admin (`LIVE_BUSSEN_ROLLEN`). Het antwoord komt uit de open
 * data van De Lijn, met de loop en de dienst van ons erbij, en zonder één naam.
 * Een storing bij De Lijn is een gewone toestand van het scherm en dus een 200
 * met `staat`, geen fout: een 5xx zou de app elke keer meteen nog een keer
 * laten vragen. Uitleg: docs/regels/live-bussen.md.
 */
export function mountLiveBussenRoutes(app: express.Express) {
  app.get("/api/live-bussen", authenticate, requireRole(...LIVE_BUSSEN_ROLLEN), async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(await liveBussen());
  });
}
