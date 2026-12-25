import express from "express";
import type { AppUserIntern, AuthenticatedRequest } from "./types.js";
import { supabaseAdmin } from "./db.js";
import { authenticate, requireRole } from "./middleware.js";
import { wachtwoordResetSchema } from "../../shared/schemas/user.js";
import { valideerRecord } from "./valideer.js";
import { normalizeEmail } from "./helpers.js";
import { getUsersData, logActivity } from "./storage.js";

export function mountGebruikersHerstel(app: express.Express) {
  // Admin: twee-stapsverificatie van een collega resetten (telefoon kwijt).
  // Verwijdert alle TOTP-factoren in Supabase Auth; bij de volgende aanmelding
  // schrijft de collega zich opnieuw in.
  app.post("/api/admin/users/:id/mfa-reset", authenticate, requireRole("admin"), async (req: AuthenticatedRequest, res) => {
    try {
      if (!supabaseAdmin) return res.status(503).json({ error: "Service-role niet geconfigureerd." });
      const id = String(req.params.id ?? "");
      const target = ((await getUsersData()) as AppUserIntern[]).find((u) => String(u.id) === id);
      if (!target) return res.status(404).json({ error: "Gebruiker niet gevonden." });
      // De eigen tweede stap wissen mag alleen vanuit een sessie die die stap
      // al doorliep (aal2). De API eist aal2 pas met MFA_STAF=aan; staat dat
      // uit, dan kon wie alleen het wachtwoord van een admin had de factor van
      // dat account wissen, en was de tweede stap niets meer waard
      // (beveiligingsscan 01-10, keuze 3). Vergeleken op het portaalaccount én
      // op de aanmelding erachter, want de factoren hangen aan de aanmelding.
      // Een collega resetten blijft zoals het was: daar is deze route voor.
      const eigenAccount = String(req.appUser!.id) === id || (!!target.authId && target.authId === req.authUser?.id);
      if (eigenAccount && req.aal !== "aal2") {
        return res.status(403).json({ error: "Je eigen twee-stapsverificatie resetten kan alleen na bevestiging met de code. Meld je aan met de code uit je authenticator-app en probeer het dan opnieuw." });
      }
      if (!target.authId) return res.status(409).json({ error: "Deze gebruiker heeft nog geen gekoppelde aanmelding." });
      const { data, error } = await supabaseAdmin.auth.admin.mfa.listFactors({ userId: target.authId });
      if (error) throw error;
      let verwijderd = 0;
      for (const factor of data?.factors ?? []) {
        const { error: delErr } = await supabaseAdmin.auth.admin.mfa.deleteFactor({ id: factor.id, userId: target.authId });
        if (delErr) throw delErr;
        verwijderd += 1;
      }
      await logActivity(req, "users", "Twee-stapsverificatie gereset", `${target.name}: ${verwijderd} ${verwijderd === 1 ? "factor" : "factoren"} verwijderd door ${req.appUser!.name}.`, { type: "user", id });
      res.json({ success: true, verwijderd });
    } catch (err) {
      console.error("MFA-reset mislukt:", err);
      res.status(500).json({ error: "Twee-stapsverificatie resetten is mislukt." });
    }
  });

  app.post("/api/admin/users/reset-password", authenticate, requireRole("admin"), async (req, res) => {
    try {
      // Eerst de invoer (zelfde schema als het formulier): een te kort
      // wachtwoord is een 400 met de fout bij het veld, ook zonder service-role.
      const invoer = valideerRecord(res, wachtwoordResetSchema, {
        userId: req.body?.userId == null ? "" : String(req.body.userId),
        password: req.body?.password,
      });
      if (!invoer) return;
      const { userId, password } = invoer;

      if (!supabaseAdmin) {
        return res.status(500).json({ error: "SUPABASE_SERVICE_ROLE_KEY ontbreekt." });
      }

      const users = await getUsersData();
      const targetUser = users.find((user) => String(user.id) === userId);
      if (!targetUser?.email) {
        return res.status(404).json({ error: "Gebruiker met e-mailadres niet gevonden." });
      }

      // Het Auth-account via de koppeling users.authid (05-11): één gerichte
      // lezing in plaats van de hele Auth-lijst doorzoeken op e-mail. Alleen
      // een oud profiel zonder koppeling valt nog terug op die lijst. Een
      // koppeling die naar een verdwenen account wijst is een 404, geen
      // terugval: dan hoort de koppeling hersteld, niet omzeild.
      let authUserId: string | null = null;
      if (targetUser.authId) {
        const { data, error: leesFout } = await supabaseAdmin.auth.admin.getUserById(targetUser.authId);
        if (leesFout && (leesFout as { status?: number }).status !== 404) throw leesFout;
        authUserId = data?.user?.id ?? null;
      } else {
        const { data: authPage, error: authListError } = await supabaseAdmin.auth.admin.listUsers({
          page: 1,
          perPage: 1000,
        });
        if (authListError) throw authListError;

        // Expliciete cast: Vercel's function-builder typeert authPage.users soms
        // als never[] (striktere TS/supabase-types dan lokaal/CI) → bouwfout. De
        // cast maakt de vorm versie-onafhankelijk.
        const authUsers = (authPage?.users ?? []) as Array<{ id: string; email?: string | null }>;
        authUserId = authUsers.find((user) => normalizeEmail(user.email) === normalizeEmail(targetUser.email))?.id ?? null;
      }
      if (!authUserId) {
        return res.status(404).json({ error: "Geen gekoppeld auth-account gevonden." });
      }

      const { error } = await supabaseAdmin.auth.admin.updateUserById(authUserId, { password });
      if (error) throw error;

      await logActivity(req, "auth", "Wachtwoord gereset", `Wachtwoord opnieuw ingesteld voor ${targetUser.name}.`, { type: "user", id: targetUser.id });
      res.json({ success: true });
    } catch (error: any) {
      console.error("Wachtwoord reset mislukt.", error);
      res.status(500).json({ error: "Wachtwoord reset mislukt." });
    }
  });
}
