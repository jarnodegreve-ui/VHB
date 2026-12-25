import { bouwHerstelPlan } from "../../../shared/herstelPlan.js";
import type express from "express";
import type { AuthenticatedRequest } from "../types.js";
import { authenticate, requireRole } from "../middleware.js";
import { invalidateUsersCache } from "../userCache.js";
import { MigratieOntbreektError, logActivity, restoreFromBackup } from "../storage.js";
import { buildBackupPayload } from "./backupInhoud.js";

export function mountHerstellen(app: express.Express) {
  // Herstellen vanuit een back-up (admin). Overschrijft de operationele
  // collecties met de inhoud van een eerder gedownload/automatisch back-up-
  // bestand. Bewust een aparte, expliciete route (niet via de array-POSTs) —
  // de bulk-wipe-vangrails gelden hier dus niet: dit ís een bewuste volledige
  // vervanging, beveiligd met admin-rol + bevestiging in de UI.
  app.post("/api/restore", authenticate, requireRole("admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body ?? {};
      const collections = body?.collections;
      if (!collections || typeof collections !== "object" || Array.isArray(collections)) {
        return res.status(400).json({ error: "Ongeldig back-up-bestand: 'collections' ontbreekt." });
      }
      // Minimale sanity-check: een geldige back-up heeft minstens gebruikers,
      // en die set moet een admin bevatten (anders sluit je jezelf buiten).
      if (Array.isArray(collections.users)) {
        const hasAdmin = collections.users.some((u: any) => u?.role === "admin");
        if (!hasAdmin) {
          return res.status(400).json({ error: "Herstel geweigerd: de back-up bevat geen admin-account." });
        }
      }
      // Droge run (22-09): wat ZOU dit herstel doen, zonder iets te schrijven.
      // Het beheerscherm toont dit plan vóór de bevestiging; blokkades houden
      // de echte run hieronder ook tegen, want een herstel is niet
      // transactioneel en strandt anders halverwege.
      const live = (await buildBackupPayload()).collections as Record<string, unknown>;
      const plan = bouwHerstelPlan({
        backup: collections,
        live,
        exportedAt: typeof body.exportedAt === "string" ? body.exportedAt : null,
        actorId: req.appUser ? String(req.appUser.id) : null,
      });
      if (req.query.droog === "1") {
        return res.json({ droog: true, plan });
      }
      if (plan.blokkades.length > 0) {
        return res.status(400).json({ error: `Herstel geweigerd: ${plan.blokkades.join("; ")}.`, plan });
      }
      const summary = await restoreFromBackup(collections);
      // Restore kan de gebruikers (incl. rollen) hebben vervangen → auth-cache wissen.
      invalidateUsersCache();
      const total = Object.values(summary).reduce((a, b) => a + b, 0);
      await logActivity(
        req,
        "system",
        "Back-up hersteld",
        `Volledige restore uitgevoerd (${body.exportedAt ? `back-up van ${String(body.exportedAt).slice(0, 10)}` : "onbekende datum"}). ${total} records over ${Object.keys(summary).length} collecties teruggezet.`,
      );
      res.json({ success: true, summary });
    } catch (err: any) {
      console.error("Restore mislukt:", err?.message || err);
      // Restore is niet transactioneel: log + meld wat al wel toegepast is, zodat
      // de admin de staat begrijpt en niet half-en-half blijft gokken.
      const appliedSoFar = err?.appliedSoFar && typeof err.appliedSoFar === "object" ? err.appliedSoFar : null;
      if (appliedSoFar) {
        invalidateUsersCache();
        try {
          await logActivity(req, "system", "Back-up gedeeltelijk hersteld",
            `Restore halverwege gefaald. Wél teruggezet: ${Object.entries(appliedSoFar).map(([k, v]) => `${k} (${v})`).join(", ") || "niets"}. Fout: ${err?.message || "onbekend"}.`);
        } catch { /* logging mag de foutrespons niet blokkeren */ }
      }
      console.error("Herstellen is mislukt", err);
      // Een back-up met afwijkingen per dagtype op een database zonder de kolom (10-10): zeg welke migratie.
      if (err instanceof MigratieOntbreektError) return res.status(503).json({ error: err.message, appliedSoFar });
      res.status(500).json({ error: "Herstellen is mislukt", appliedSoFar });
    }
  });
}
