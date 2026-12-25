import type express from "express";
import { authenticate, requireRole } from "./middleware.js";
import { getAppSetting, getPlanningMatrixRows, getUsersData, logActivity } from "./storage.js";
import type { AuthenticatedRequest } from "./types.js";
import { brusselsDay } from "./helpers.js";
import { LOON_INSTELLINGEN_KEY, parseLoonInstellingen } from "../../shared/schemas/loon.js";
import { EASYPAY_CSV_STANDAARD, bouwEasypayRijen, easypayCsv, easypaySamenvatting, type EasypayIssue } from "../../shared/loon/easypay.js";
import { getDagAfsluitingen, getDagPrestatiesPeriode, getLoonCodes, getLoonMedewerkers } from "./loonStorage.js";
import { fout, geldigeMaand, laatsteDagVan } from "./loonGereedschap.js";

export function mountLoonExport(app: express.Express) {
  const staf = [authenticate, requireRole("planner", "admin")] as const;

  // --- Easypay-export ---
  const bouwExport = async (maand: string) => {
    const van = `${maand}-01`; const tot = laatsteDagVan(maand);
    const [dagen, prestaties, codes, medewerkers, instellingen, users, matrixRows] = await Promise.all([
      getDagAfsluitingen(van, tot), getDagPrestatiesPeriode(van, tot), getLoonCodes(), getLoonMedewerkers(), getAppSetting(LOON_INSTELLINGEN_KEY), getUsersData(), getPlanningMatrixRows(),
    ]);
    const lidnr = parseLoonInstellingen(instellingen).easypayLidnr;
    const medewerkerMap = new Map(medewerkers.map((m) => [m.userId, m]));
    const exportMedewerkers = users
      .filter((u: any) => u.role === "chauffeur")
      .map((u: any) => ({ userId: String(u.id), easypayNr: medewerkerMap.get(String(u.id))?.easypayNr ?? null, inExport: medewerkerMap.get(String(u.id))?.inExport ?? true }));
    const { rijen, issues } = bouwEasypayRijen({
      maand, codes, medewerkers: exportMedewerkers, lidnr,
      prestaties: prestaties.map((p) => ({ userId: p.userId, datum: p.datum, geredenCode: p.geredenCode ?? null, overmin: p.overmin, overminNacht: p.overminNacht, overminExtra: p.overminExtra, onvPremie: p.onvPremie })),
    });
    const naam = new Map(users.map((u: any) => [String(u.id), u.name as string]));
    const openDagen = dagen.filter((d) => d.status !== "afgesloten").map((d) => d.datum);
    // Dagen met planning-inhoud die nooit geopend zijn hebben geen prestaties
    // en zouden de export stil onvolledig maken: die blokkeren net als open
    // dagen. Zelfde bron als het maandraster (planning_matrix_rows), beperkt
    // tot vandaag zodat een lopende maand niet op de toekomst blokkeert.
    // Vandaag op de Brusselse klok: de UTC-dag is tussen middernacht en één
    // (winter) of twee uur nog gisteren, en dan ontbrak de dag van vandaag.
    const vandaag = brusselsDay(new Date().toISOString());
    const geopend = new Set(dagen.map((d) => d.datum));
    const nietGeopendeDagen = [...new Set(matrixRows.map((r: any) => String(r.source_date)))]
      .filter((d) => d.startsWith(`${maand}-`) && d <= vandaag && !geopend.has(d))
      .sort();
    const controle = {
      maand,
      dagenGeopend: dagen.length,
      dagenAfgesloten: dagen.length - openDagen.length,
      openDagen,
      nietGeopendeDagen,
      lidnr,
      issues: issues.map((i: EasypayIssue) => ({ ...i, naam: naam.get(i.userId) ?? i.userId })),
      samenvatting: easypaySamenvatting(rijen),
    };
    const blokkerend = openDagen.length > 0 || nietGeopendeDagen.length > 0 || issues.length > 0 || dagen.length === 0 || !lidnr;
    return { rijen, controle, blokkerend };
  };

  app.get("/api/loon/export/controle", ...staf, async (req: AuthenticatedRequest, res) => {
    try {
      const maand = String(req.query.maand ?? "");
      if (!geldigeMaand(maand)) return res.status(400).json({ error: "Geef een geldige maand (YYYY-MM)." });
      const { controle, blokkerend } = await bouwExport(maand);
      res.setHeader("Cache-Control", "no-store");
      res.json({ ...controle, blokkerend });
    } catch (err) { fout(res, err, "Kon de controle niet uitvoeren."); }
  });

  app.get("/api/loon/export", ...staf, async (req: AuthenticatedRequest, res) => {
    try {
      const maand = String(req.query.maand ?? "");
      if (!geldigeMaand(maand)) return res.status(400).json({ error: "Geef een geldige maand (YYYY-MM)." });
      const forceer = String(req.query.forceer ?? "") === "1" && req.appUser!.role === "admin";
      const { rijen, controle, blokkerend } = await bouwExport(maand);
      if (blokkerend && !forceer) return res.status(409).json({ error: "De export is nog niet klaar: open en sluit alle dagen met planning af en los de meldingen op.", ...controle });
      const format = String(req.query.format ?? "csv");
      await logActivity(req, "system", "Easypay-export gemaakt", `${maand}: ${rijen.length} rijen, ${controle.samenvatting.personen} personen${forceer ? " (geforceerd)" : ""}.`);
      if (format === "json") return res.json({ maand, rijen, controle });
      const sep = typeof req.query.sep === "string" && req.query.sep.length === 1 ? req.query.sep : EASYPAY_CSV_STANDAARD.scheidingsteken;
      const csv = easypayCsv(rijen, { ...EASYPAY_CSV_STANDAARD, scheidingsteken: sep });
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="easypay-${maand}.csv"`);
      res.send("﻿" + csv);
    } catch (err) { fout(res, err, "Kon de export niet maken."); }
  });
}
