import type express from "express";
import { authenticate, requireRole } from "./middleware.js";
import { getAppSetting, getUsersData, logActivity, setAppSetting } from "./storage.js";
import type { AuthenticatedRequest } from "./types.js";
import { nameIdIndex, sortedNameToken, toLookupToken } from "./helpers.js";
import {
  LOON_INSTELLINGEN_KEY, loonInstellingenSchema, loonMedewerkerBodySchema, loonMedewerkersImportSchema, parseLoonInstellingen,
} from "../../shared/schemas/loon.js";
import { valideerRecord } from "./valideer.js";
import { getLoonMedewerkers, upsertLoonMedewerker } from "./loonStorage.js";
import { fout } from "./loonGereedschap.js";

export function mountLoonMedewerkers(app: express.Express) {
  const staf = [authenticate, requireRole("planner", "admin")] as const;

  // --- Medewerkers (matricules) ---
  app.get("/api/loon/medewerkers", ...staf, async (_req: AuthenticatedRequest, res) => {
    try {
      const [users, medewerkers] = await Promise.all([getUsersData(), getLoonMedewerkers()]);
      const per = new Map(medewerkers.map((m) => [m.userId, m]));
      const lijst = users
        .filter((u: any) => u.isActive !== false && u.role === "chauffeur")
        .map((u: any) => ({ userId: String(u.id), naam: u.name, employeeId: u.employeeId ?? null, easypayNr: per.get(String(u.id))?.easypayNr ?? null, inExport: per.get(String(u.id))?.inExport ?? true }))
        .sort((a: any, b: any) => a.naam.localeCompare(b.naam, "nl"));
      res.setHeader("Cache-Control", "no-store");
      res.json(lijst);
    } catch (err) { fout(res, err, "Kon de medewerkers niet lezen."); }
  });

  app.put("/api/loon/medewerkers/:userId", ...staf, async (req: AuthenticatedRequest, res) => {
    const body = valideerRecord(res, loonMedewerkerBodySchema, req.body ?? {});
    if (!body) return;
    try {
      const users = await getUsersData();
      const user = users.find((u: any) => String(u.id) === String(req.params.userId));
      if (!user) return res.status(404).json({ error: "Gebruiker niet gevonden." });
      const m = await upsertLoonMedewerker(String(user.id), { easypayNr: body.easypayNr ?? null, inExport: body.inExport }, String(req.appUser?.id ?? "") || null);
      await logActivity(req, "system", "Easypay-matricule bewaard", `${user.name}: ${m.easypayNr ?? "geen"}${m.inExport ? "" : ", niet in export"}.`, { type: "user", id: String(user.id) });
      res.json(m);
    } catch (err) { fout(res, err, "Kon de medewerker niet bewaren."); }
  });

  /** Plak "Naam;matricule" per regel (Access/Excel); namen matchen zoals de planning-import (beide volgordes). */
  app.post("/api/loon/medewerkers/import", ...staf, async (req: AuthenticatedRequest, res) => {
    const body = valideerRecord(res, loonMedewerkersImportSchema, req.body ?? {});
    if (!body) return;
    try {
      const users = await getUsersData();
      const actief = users.filter((u: any) => u.isActive !== false);
      const idx = nameIdIndex(actief as any[]);
      const gekoppeld: Array<{ naam: string; nr: number }> = [];
      const onbekend: string[] = [];
      for (const regel of body.tekst.split(/\r?\n/)) {
        const delen = regel.split(/[;\t,]/).map((s) => s.trim());
        if (delen.length < 2) continue;
        const [naam, nrTekst] = delen;
        const nr = Number(nrTekst);
        if (!naam || !Number.isInteger(nr) || nr <= 0) continue;
        const id = idx.get(toLookupToken(naam)) ?? idx.get(sortedNameToken(naam));
        if (!id) { onbekend.push(naam); continue; }
        await upsertLoonMedewerker(id, { easypayNr: nr, inExport: true }, String(req.appUser?.id ?? "") || null);
        gekoppeld.push({ naam, nr });
      }
      await logActivity(req, "system", "Easypay-matricules geïmporteerd", `${gekoppeld.length} gekoppeld, ${onbekend.length} onbekend.`);
      res.json({ gekoppeld: gekoppeld.length, onbekend });
    } catch (err) { fout(res, err, "Kon de matricules niet importeren."); }
  });

  // --- Instellingen ---
  app.get("/api/loon/instellingen", ...staf, async (_req: AuthenticatedRequest, res) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      res.json(parseLoonInstellingen(await getAppSetting(LOON_INSTELLINGEN_KEY)));
    } catch (err) { fout(res, err, "Kon de instellingen niet lezen."); }
  });

  app.put("/api/loon/instellingen", authenticate, requireRole("admin"), async (req: AuthenticatedRequest, res) => {
    const body = valideerRecord(res, loonInstellingenSchema, req.body ?? {});
    if (!body) return;
    try {
      await setAppSetting(LOON_INSTELLINGEN_KEY, body);
      await logActivity(req, "system", "Looninstellingen bewaard", `Easypay-lidnummer ${body.easypayLidnr}.`);
      res.json(body);
    } catch (err) { fout(res, err, "Kon de instellingen niet bewaren."); }
  });
}
