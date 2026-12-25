import type express from "express";
import { authenticate, requireRole } from "./middleware.js";
import { logActivity } from "./storage.js";
import type { AuthenticatedRequest } from "./types.js";
import { loonCodeSleutel } from "../../shared/loon.js";
import { loonCodeBodySchema } from "../../shared/schemas/loon.js";
import { valideerRecord } from "./valideer.js";
import { deleteLoonCode, getLoonCodes, upsertLoonCode } from "./loonStorage.js";
import { fout } from "./loonGereedschap.js";

export function mountLoonCodes(app: express.Express) {
  const staf = [authenticate, requireRole("planner", "admin")] as const;

  // --- Looncodes ---
  app.get("/api/loon/codes", ...staf, async (_req: AuthenticatedRequest, res) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      res.json(await getLoonCodes());
    } catch (err) { fout(res, err, "Kon de looncodes niet lezen."); }
  });

  app.put("/api/loon/codes/:code", ...staf, async (req: AuthenticatedRequest, res) => {
    const body = valideerRecord(res, loonCodeBodySchema, req.body ?? {});
    if (!body) return;
    const code = loonCodeSleutel(String(req.params.code));
    if (!code) return res.status(400).json({ error: "Ongeldige invoer", details: "Code ontbreekt.", veldfouten: { code: "Vul een code in" } });
    try {
      const c = await upsertLoonCode(code, body, String(req.appUser?.id ?? "") || null);
      await logActivity(req, "system", "Looncode bewaard", `${c.codeWeergave}: ${c.easypayActiviteit} ${c.easypayTypePrest}, ${c.dienstType}${c.inExport ? "" : ", niet in export"}.`);
      res.json(c);
    } catch (err) { fout(res, err, "Kon de looncode niet bewaren."); }
  });

  app.delete("/api/loon/codes/:code", ...staf, async (req: AuthenticatedRequest, res) => {
    try {
      const ok = await deleteLoonCode(String(req.params.code));
      if (!ok) return res.status(404).json({ error: "Looncode niet gevonden." });
      await logActivity(req, "system", "Looncode verwijderd", String(req.params.code));
      res.json({ success: true });
    } catch (err) { fout(res, err, "Kon de looncode niet verwijderen."); }
  });
}
