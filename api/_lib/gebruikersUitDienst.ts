import express from "express";
import type { AuthenticatedRequest } from "./types.js";
import { authenticate, requireRole } from "./middleware.js";
import { verwerkUsersOpslag, trekToegangIn, type ToegangIngetrokken } from "./recordWrites.js";
import { getUsersData, logActivity } from "./storage.js";
import { COLLECTION_REVISION_HEADER } from "./collectie.js";
import { usersRevisionOf, laatsteAdminVerdwijnt, userResponseRecord } from "./gebruikersRevisie.js";

export function mountUitDienst(app: express.Express) {
  // Uit dienst in één handeling (verbeterronde 07-09, nr. 1): deactiveren via
  // dezelfde schrijfkern als de per-record-routes (revisie/activity/Auth-ban),
  // dan alle toestellen intrekken en de push-abonnementen wissen. Elke stap is
  // best-effort en wordt gerapporteerd; nogmaals aanroepen op een al inactieve
  // gebruiker geeft 200 met nullen. De agenda-feed vervalt vanzelf bij
  // isActive=false; lopende Supabase-sessies stoppen door de ban uiterlijk bij
  // tokenverloop (er is geen per-gebruiker signOut zonder diens token).
  app.post("/api/users/:id/uitdienst", authenticate, requireRole("admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id);
      if (id === String(req.appUser!.id)) return res.status(400).json({ error: "Je kunt jezelf niet uit dienst zetten." });
      const reden = typeof req.body?.reden === "string" ? req.body.reden.trim().slice(0, 200) : "";
      const previousUsers = await getUsersData();
      const current = previousUsers.find((u) => String(u.id) === id);
      if (!current) return res.status(404).json({ error: "Gebruiker niet gevonden, mogelijk intussen verwijderd." });
      const wasActief = current.isActive !== false;
      const stappen: Array<{ stap: string; ok: boolean; detail: string }> = [];

      // (1) Deactiveren, alleen als de gebruiker nog actief is. De schrijfkern
      // trekt bij de overgang actief → inactief zelf toestellen en push in
      // (trekToegangIn, zelfde pad als PUT /api/users/:id); een al inactieve
      // gebruiker krijgt die intrekking hier alsnog (herhaalbaar, geeft nullen).
      let intrek: ToegangIngetrokken;
      if (wasActief) {
        const newData = previousUsers.map((u) => (String(u.id) === id ? { ...u, isActive: false } : u));
        if (laatsteAdminVerdwijnt(newData)) return res.status(400).json({ error: "Er moet minstens 1 actieve admin overblijven." });
        try {
          const resultaat = await verwerkUsersOpslag(req, previousUsers, newData, { samenvatting: false });
          intrek = resultaat.ingetrokken[id] ?? (await trekToegangIn(id));
          stappen.push({ stap: "deactiveren", ok: true, detail: "Account gedeactiveerd en Auth-account geblokkeerd." });
        } catch (err: any) {
          // Zonder deactivering heeft de rest geen zin: de gebruiker kan nog
          // inloggen en toestellen opnieuw registreren.
          console.error("Uit dienst: deactiveren is mislukt.", err?.message || err);
          return res.status(500).json({ error: "Deactiveren is mislukt.", stappen: [{ stap: "deactiveren", ok: false, detail: "Account niet gedeactiveerd, zie de serverlog." }] });
        }
      } else {
        stappen.push({ stap: "deactiveren", ok: true, detail: "Account was al gedeactiveerd." });
        intrek = await trekToegangIn(id);
      }

      // (2) Toestellen intrekken.
      const toestellen = intrek.toestellen;
      if (intrek.fouten.includes("toestellen")) stappen.push({ stap: "toestellen", ok: false, detail: "Toestellen intrekken is mislukt." });
      else stappen.push({ stap: "toestellen", ok: true, detail: `${toestellen} toestel${toestellen === 1 ? "" : "len"} ingetrokken.` });

      // (3) Push-abonnementen wissen.
      const push = intrek.push;
      if (intrek.fouten.includes("push")) stappen.push({ stap: "push", ok: false, detail: "Push-abonnementen wissen is mislukt." });
      else stappen.push({ stap: "push", ok: true, detail: `${push} push-abonnement${push === 1 ? "" : "en"} gewist.` });

      // (4) Sessies: de ban uit stap 1 blokkeert nieuwe logins en token-
      // refreshes, en sinds 07-11 beëindigt trekToegangIn ook de sessies van
      // de toestellen zelf (refresh-tokens weg); een lopend toegangstoken
      // verloopt vanzelf (max. 1 uur) en wordt in de API al geweigerd.
      const sessies = intrek.sessies;
      if (intrek.fouten.includes("sessies")) stappen.push({ stap: "sessies", ok: false, detail: "Auth-account geblokkeerd, maar de sessies beëindigen is mislukt; ze stoppen bij tokenverloop." });
      else stappen.push({ stap: "sessies", ok: true, detail: `Auth-account geblokkeerd, ${sessies} sessie${sessies === 1 ? "" : "s"} beëindigd; een lopend toegangstoken verloopt binnen het uur.` });

      // (5) Eén samenvattende auditregel.
      await logActivity(
        req,
        "users",
        "Uit dienst",
        `${current.name}: account ${wasActief ? "gedeactiveerd" : "was al gedeactiveerd"}, ${toestellen} toestel${toestellen === 1 ? "" : "len"} ingetrokken, ${push} push-abonnement${push === 1 ? "" : "en"} gewist.${reden ? ` Reden: ${reden}.` : ""}`,
        { type: "user", id },
      );

      res.setHeader(COLLECTION_REVISION_HEADER, usersRevisionOf(await getUsersData()));
      res.json({
        user: await userResponseRecord(id),
        samenvatting: { toestellen, push, sessies: "gebannen" },
        stappen,
      });
    } catch (err: any) {
      console.error("Uit dienst zetten is mislukt.", err?.message || err);
      res.status(500).json({ error: "Uit dienst zetten is mislukt." });
    }
  });
}
