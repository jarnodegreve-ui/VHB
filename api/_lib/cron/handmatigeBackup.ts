import type express from "express";
import { authenticate, requireRole } from "../middleware.js";
import { buildBackupPayload } from "./backupInhoud.js";

export function mountHandmatigeBackup(app: express.Express) {
  app.get("/api/backup", authenticate, requireRole("admin"), async (_req, res) => {
    try {
      res.json(await buildBackupPayload());
    } catch (err: any) {
      console.error("Back-up genereren is mislukt", err);
      res.status(500).json({ error: "Back-up genereren is mislukt" });
    }
  });
}
