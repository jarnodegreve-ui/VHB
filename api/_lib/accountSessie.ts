/**
 * De sessie: aanmelden, afmelden en de app opnieuw openen.
 * accountRoutes.ts meldt dit adres aan.
 */

import express from "express";
import type { AppUser, AuthenticatedRequest } from "./types.js";
import { isStafRol, mfaStafVerplicht, authenticate } from "./middleware.js";
import { isMissingTableError } from "./deviceGate.js";
import { verlofDichtVeld } from "./verlofToegang.js";
import { getDeviceCached } from "./deviceCache.js";
import { getLatestAuthEventAt, logActivity, updateUserSessionMeta, bumpActiveSessions } from "./storage.js";
import { startRegel } from "./startRegel.js";

export function mountSessie(app: express.Express) {
  app.post("/api/auth/session", authenticate, async (req: AuthenticatedRequest, res) => {
    try {
      const action = req.body?.action;
      const currentUser = req.appUser;

      if (!currentUser || (action !== "start" && action !== "end" && action !== "resume")) {
        return res.status(400).json({ error: "Ongeldige sessieactie." });
      }

      // Dit pad is device-gate-exempt (login/logout moet kunnen vóór goed-
      // keuring), maar dat mag géén PII-luik zijn: op een niet-goedgekeurd
      // toestel geen volledig profiel (telefoon/mail/verlofBudget) teruggeven
      // en niets in het aanwezigheidslog schrijven — anders "ziet" de admin
      // een chauffeur actief terwijl het een buitenstaander met gestolen
      // inloggegevens is. Ontbrekende device-tabel = fail-open (zelfde regel
      // als de middleware-gate).
      let deviceApproved = true;
      if (!isStafRol(currentUser.role)) {
        const rawToken = String(req.headers["x-device-token"] ?? "").trim();
        const deviceToken = rawToken.length > 0 && rawToken.length <= 100 ? rawToken : "";
        try {
          // Exempt-pad: de gate zocht hier niets op, dus req.device is er
          // normaal niet. De lookup gaat wel via dezelfde korte cache als de
          // gate (zelfde venster, gewist bij elke toestelwijziging).
          const device = req.device !== undefined
            ? req.device
            : deviceToken ? await getDeviceCached(String(currentUser.id), deviceToken) : null;
          deviceApproved = device?.status === "approved";
        } catch (err) {
          deviceApproved = isMissingTableError(err);
        }
      }
      if (!deviceApproved) {
        // Minimaal antwoord dat de login-flow niet breekt (id+role+naam), maar
        // zonder contactgegevens of saldi; geen teller-/log-boekhouding.
        return res.json({ id: currentUser.id, name: currentUser.name, role: currentUser.role });
      }

      // 'resume' = app geopend met een nog geldige sessie (PWA-herstel, geen
      // nieuwe login). Zonder dit event was zo'n gebruiker onzichtbaar in
      // "Actieve gebruikers per dag" — de grafiek telde alleen wie opnieuw
      // moest inloggen. Max. één 'Actief'-event per gebruiker per dag; raakt
      // de sessieteller niet aan. lastLogin wél: dat is "Laatst actief" in
      // Gebruikers, en zonder deze update bleef die dagen achter op wat
      // Activiteit toonde (15-09). Hooguit één schrijf per 5 minuten.
      if (action === "resume") {
        // Startmeting (ronde 6, punt 21a): de vorige warme start van dit
        // toestel reist mee als `start`. Eén regel in de log, pas ná de
        // toestelcontrole; het antwoord blijft hetzelfde en een onbruikbare
        // meting geeft geen regel, nooit een fout (api/_lib/startRegel.ts).
        try {
          const regel = startRegel(req.body?.start);
          if (regel) console.info(regel);
        } catch { /* de meting breekt nooit een hervatting */ }
        const nu = new Date().toISOString();
        // Tot 18-09 werd hier een 'Actief'-regel in het auditlogboek gezet,
        // gededupliceerd op de Brusselse kalenderdag. Dat was de enige bron voor
        // "wie was vandaag actief", en meteen ook de reden dat die vraag nooit
        // goed te beantwoorden was: hoogstens één regel per persoon per dag, dus
        // alleen het éérste moment, en niets meer zodra de PWA warm bleef staan.
        // Aanwezigheid komt nu uit public.user_presence, bijgehouden in de
        // auth-middleware bij élk geauthenticeerd verzoek (gethrottled). Dit pad
        // houdt alleen nog lastLogin bij ("Laatst actief" in Gebruikers); dat
        // scheelt hier ook een DB-lezing per hervatting.
        const vorige = currentUser.lastLogin ? new Date(currentUser.lastLogin).getTime() : NaN;
        if (!(Date.now() - vorige < 5 * 60 * 1000)) {
          await updateUserSessionMeta(String(currentUser.id), { lastLogin: nu });
          return res.json({ ...currentUser, lastLogin: nu });
        }
        return res.json(currentUser);
      }

      // Teller atomair bijwerken (RPC) i.p.v. read-modify-write op de gecachte
      // waarde — anders telt het mis bij ~gelijktijdig in/uitloggen.
      // ISO opslaan (was een nl-BE-string in UTC-servertijd → stond 1-2u fout
      // en sorteerde niet); de client formatteert naar Belgische tijd.
      const lastLogin = action === "start" ? new Date().toISOString() : currentUser.lastLogin;
      if (action === "start") {
        // Drie onafhankelijke DB-trips tegelijk i.p.v. na elkaar (ronde 3): de
        // teller (RPC op activesessions), lastLogin (eigen kolom) en de lezing
        // van het laatste auth-event raken elkaar niet. De logregel hieronder
        // volgt pas daarna, want die hangt van de lezing af.
        const [, , latestAuthEventAt] = await Promise.all([
          bumpActiveSessions(String(currentUser.id), 1),
          updateUserSessionMeta(String(currentUser.id), { lastLogin }),
          getLatestAuthEventAt(String(currentUser.id)),
        ]);
        // Login-event vastleggen: lastLogin wordt overschreven, maar de
        // activiteitenlog bewaart elke aanmelding apart → historiek "wie wanneer"
        // + basis voor het per-dag-actieve-gebruikers-overzicht. Dedup binnen
        // 10 minuten: 'start' is anders onbeperkt herhaalbaar en daarmee was
        // het aanwezigheidslog te vervuilen (controle-ronde #31); een échte
        // her-login binnen 10 min verliest hooguit één historiekregel.
        const tenMinAgo = Date.now() - 10 * 60 * 1000;
        if (!latestAuthEventAt || new Date(latestAuthEventAt).getTime() < tenMinAgo) {
          await logActivity(req, "auth", "Aangemeld", `${currentUser.name} meldde zich aan.`, { type: "user", id: String(currentUser.id) });
        }
      } else {
        await bumpActiveSessions(String(currentUser.id), -1);
      }
      // Optimistische teller in de respons (exact-genoeg voor weergave; de
      // DB-waarde is gezaghebbend en nu wél race-vrij).
      const nextUser: AppUser = {
        ...currentUser,
        lastLogin,
        activeSessions: action === "start"
          ? (currentUser.activeSessions || 0) + 1
          : Math.max(0, (currentUser.activeSessions || 1) - 1),
      };
      // Tweede stap vóór alles (07-10, "niets laden vóór aal2"): op dit
      // antwoord beslist de client na het wachtwoord of eerst de code moet
      // komen, zonder tweede roundtrip; dezelfde vorm als bij /api/me.
      // Na een aanmelding via het formulier is dit antwoord het profiel in
      // de app (handleLogin, useSessie): het draagt daarom ook `verlofDicht`,
      // zoals /api/me.
      res.json({
        ...nextUser,
        ...(isStafRol(currentUser.role) ? { beveiliging: { mfaVerplicht: mfaStafVerplicht(), aal: req.aal ?? "aal1" } } : {}),
        ...(await verlofDichtVeld()),
      });
    } catch (error: any) {
      console.error("Kon sessie niet bijwerken.", error);
      res.status(500).json({ error: "Kon sessie niet bijwerken." });
    }
  });
}
