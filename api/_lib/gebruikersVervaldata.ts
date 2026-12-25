import express from "express";
import type { AuthenticatedRequest } from "./types.js";
import { isStafRol, authenticate, requireRole } from "./middleware.js";
import { DAG_DMJ, EXPIRY_SOORT_LABEL } from "./helpers.js";
// Excel-werk (xlsx lui geladen, daarom async): zie api/_lib/matrixXlsx.ts.
import { isIsoDag } from "../../shared/rapporten/periode.js";
import { getUsersData, logActivity, getUserExpiries, saveUserExpiry, deleteUserExpiry } from "./storage.js";

export function mountGebruikersVervaldata(app: express.Express) {
  // --- Vervaldata: Code 95 / medische schifting per chauffeur ---
  // Beheer door planner/admin; een chauffeur ziet alleen zijn eigen datums.
  // De dagelijkse digest-cron waarschuwt op 90/30/7/0 dagen (zie error-digest).
  app.get("/api/user-expiries", authenticate, async (req: AuthenticatedRequest, res) => {
    try {
      const alle = await getUserExpiries();
      // Alleen bewaakte soorten: rijbewijs is er uit (07-08) en eventuele oude
      // rijen in user_expiries mogen niet alsnog in de lijsten opduiken. De
      // rijen zelf blijven in de DB staan — geen dataverlies.
      const bewaakt = alle.filter((e) => Boolean(EXPIRY_SOORT_LABEL[e.soort]));
      const eigen = isStafRol(req.appUser!.role) ? bewaakt : bewaakt.filter((e) => e.userId === String(req.appUser!.id));
      res.json(eigen.map((e) => ({ userId: e.userId, soort: e.soort, validUntil: e.validUntil })));
    } catch (err) {
      console.error("Error reading user expiries:", err);
      res.status(500).json({ error: "Kon vervaldata niet lezen." });
    }
  });

  app.put("/api/user-expiries", authenticate, requireRole("planner", "admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const userId = String(req.body?.userId ?? "").trim();
      const soort = String(req.body?.soort ?? "").trim();
      // Lege datum = verwijderen (datum onbekend/niet van toepassing).
      const rauw = req.body?.validUntil;
      const validUntil = rauw === null || rauw === undefined || String(rauw).trim() === "" ? null : String(rauw).trim();
      if (!EXPIRY_SOORT_LABEL[soort]) {
        return res.status(400).json({ error: "Onbekende soort vervaldatum." });
      }
      // Echte kalenderdag, niet alleen het patroon (2026-02-30 kwam erdoor).
      if (validUntil !== null && !isIsoDag(validUntil)) {
        return res.status(400).json({ error: "Ongeldige datum." });
      }
      const users = await getUsersData();
      const user = users.find((u: any) => String(u.id) === userId);
      if (!user) {
        return res.status(404).json({ error: "Gebruiker niet gevonden." });
      }
      const label = EXPIRY_SOORT_LABEL[soort];
      if (validUntil === null) {
        await deleteUserExpiry(userId, soort);
      } else {
        await saveUserExpiry({ userId, soort, validUntil, updatedBy: String(req.appUser?.id ?? "") || null });
      }
      await logActivity(
        req,
        "users",
        validUntil ? "Vervaldatum bijgewerkt" : "Vervaldatum verwijderd",
        `${user.name}: ${label}${validUntil ? ` geldig tot ${DAG_DMJ(validUntil)}` : ", datum verwijderd"}.`,
        { type: "user", id: userId },
      );
      res.json({ success: true });
    } catch (err) {
      console.error("Error saving user expiry:", err);
      res.status(500).json({ error: "Kon vervaldatum niet opslaan." });
    }
  });
}
