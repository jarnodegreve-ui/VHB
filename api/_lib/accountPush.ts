/**
 * Meldingen op een toestel aan- en afzetten, en wie ze kan ontvangen.
 * accountRoutes.ts meldt deze adressen aan. Het versturen staat in push.ts.
 */

import express from "express";
import { getVapidPublicKey, savePushSubscription, deletePushSubscriptionForUser, getUsersMetPush } from "./push.js";
import type { AuthenticatedRequest } from "./types.js";
import { authenticate, requireRole } from "./middleware.js";
import { beoordeelPushBestemming } from "./pushBestemming.js";

export function mountPush(app: express.Express) {
  // --- Push-notificaties ---
  app.get("/api/push/public-key", authenticate, (_req, res) => {
    // null = push staat uit (geen VAPID-keys geconfigureerd) — de client
    // verbergt de meldingen-knop dan.
    res.json({ publicKey: getVapidPublicKey() });
  });

  app.post("/api/push/subscribe", authenticate, async (req: AuthenticatedRequest, res) => {
    try {
      const sub = req.body;
      const endpoint = String(sub?.endpoint ?? "");
      const p256dh = String(sub?.keys?.p256dh ?? "");
      const auth = String(sub?.keys?.auth ?? "");
      if (!endpoint || !p256dh || !auth) {
        return res.status(400).json({ error: "Ongeldig push-abonnement." });
      }
      // Het endpoint wordt later door de server zelf aangeroepen
      // (sendPushToUsers). Alleen de pushdiensten van de browsers mogen erin
      // (api/_lib/pushBestemming.ts): een eigen server van de gebruiker of een
      // hostnaam die naar een intern adres wijst komt de tabel niet in. De
      // hostnaam gaat in het logboek, zodat een echte dienst die op de lijst
      // ontbreekt opvalt; nooit het hele endpoint, dat is een geheime URL.
      const bestemming = beoordeelPushBestemming(endpoint);
      if (!bestemming.toegestaan) {
        console.warn(`Push-abonnement geweigerd: ${(bestemming.host || "geen geldige URL").slice(0, 100)} is geen bekende pushdienst (api/_lib/pushBestemming.ts).`);
        return res.status(400).json({ error: "Meldingen konden voor deze browser niet worden ingeschakeld. De pushdienst van deze browser wordt niet ondersteund." });
      }
      await savePushSubscription({ userId: String(req.appUser!.id), endpoint, p256dh, auth });
      res.json({ success: true });
    } catch (err: any) {
      console.error("Abonneren mislukt", err);
      res.status(500).json({ error: "Abonneren mislukt" });
    }
  });

  // Wie kán meldingen ontvangen? Voedt de badge in Gebruikersbeheer; tijdens de
  // uitrol is dat het verschil tussen "hij reageert niet" en "hij krijgt niets".
  // Alleen gebruikers-ids, en alleen voor planner/admin.
  app.get("/api/push/subscribers", authenticate, requireRole("planner", "admin"), async (_req: AuthenticatedRequest, res) => {
    try {
      res.json({ userIds: await getUsersMetPush() });
    } catch (err) {
      console.error("Push-abonnees lezen mislukt", err);
      res.status(500).json({ error: "Kon niet ophalen wie meldingen aan heeft staan." });
    }
  });

  app.post("/api/push/unsubscribe", authenticate, async (req: AuthenticatedRequest, res) => {
    const endpoint = String(req.body?.endpoint ?? "");
    if (!endpoint) return res.status(400).json({ error: "endpoint is verplicht" });
    // Alleen je eigen abonnement mag je afmelden (geen IDOR op andermans endpoint).
    await deletePushSubscriptionForUser(endpoint, String(req.appUser!.id));
    res.json({ success: true });
  });
}
