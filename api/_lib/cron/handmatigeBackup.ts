import type express from "express";
import { authenticate, requireRole } from "../middleware.js";
import { buildBackupPayload } from "./backupInhoud.js";

const STUK = 1024 * 1024;

export function mountHandmatigeBackup(app: express.Express) {
  app.get("/api/backup", authenticate, requireRole("admin"), async (_req, res) => {
    try {
      // Eerst helemaal klaar, dan pas versturen: een fout blijft een 500 en
      // wordt nooit een half bestand. In stukken, want een antwoord aan één
      // stuk mag bij Vercel hoogstens 4,5 MB zijn en de back-up is groter.
      const bestand = Buffer.from(JSON.stringify(await buildBackupPayload({ strikt: true })), "utf8");
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      for (let van = 0; van < bestand.length; van += STUK) res.write(bestand.subarray(van, van + STUK));
      res.end();
    } catch (err: any) {
      console.error("Back-up genereren is mislukt", err);
      res.status(500).json({ error: "Back-up genereren is mislukt" });
    }
  });
}
