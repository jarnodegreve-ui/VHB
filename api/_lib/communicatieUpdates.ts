import express from "express";
import { sendEmail, MAIL_UIT_MELDING } from "./email.js";
import { bouwDringendeUpdateMail } from "./mailTeksten.js";
import { sendPushToUsers } from "./push.js";
import type { AuthenticatedRequest } from "./types.js";
import { authenticate, requireRole } from "./middleware.js";
import { isMissingColumnError } from "./deviceGate.js";
import { urgentEmailRateLimit } from "./rateLimit.js";
import { MAX_UPDATE_BIJLAGEN, updateBodySchema, updateLijstSchema } from "../../shared/schemas/update.js";
import { recordUrl } from "./meldingen.js";
import { valideerLijst, valideerRecord } from "./valideer.js";
import { recordRevisionOf, withRecordRevision, requestedRecordRevision, verwerkUpdatesOpslag } from "./recordWrites.js";
import { bijlagenUitKolom } from "./helpers.js";
import {
  getUpdatesData, getUpdateReadCounts, getUpdateReadIdsForUser, getUsersData, logActivity, markUpdatesRead,
  uploadUpdateBijlage, verwijderUpdateBijlage, ondertekenUpdateBijlage, zetUpdateBijlagen,
} from "./storage.js";
import {
  COLLECTION_REVISION_HEADER, detectMassDelete, isPlainRecord, massDeleteResponse, newRecordId,
  recordConflictResponse, recordRevisionMissingResponse, revisionCheck, revisionOf,
  revisionProbleemResponse, viewUrl,
} from "./collectie.js";
import { herstelBewezen, herstelUpdateBijlagen } from "./bijlagenHerstel.js";
import { leesPdfUpload, STORAGE_ID } from "./communicatieBijlagen.js";

// --- PDF-bijlagen bij een update (2026-09-21_updates_bijlagen.sql) ---
// Zelfde afspraak als bij de omleidingen: het bestand staat in een privé
// bucket op een vaste sleutel (`<id>-<slot>.pdf`) en de URL wordt per
// request ondertekend. De kolom `bijlagen` zegt alleen wát er hangt
// (bestandsnaam, grootte), nooit waar het staat, zodat een planner geen
// externe link als "de PDF van deze update" kan laten doorgaan.
/** Elke bijlage een verse, ondertekende URL geven; wat niet te ondertekenen
 *  is (bestand weg) valt uit de lijst in plaats van als dode link mee te gaan. */
const metOndertekendeBijlagen = async (updates: any[]): Promise<any[]> =>
  Promise.all(
    updates.map(async (u: any) => {
      if (!Array.isArray(u?.bijlagen) || u.bijlagen.length === 0) return u;
      const bijlagen = (
        await Promise.all(
          u.bijlagen.map(async (b: any) => {
            const url = await ondertekenUpdateBijlage(String(u.id), Number(b.slot));
            return url ? { ...b, url } : null;
          }),
        )
      ).filter(Boolean);
      return bijlagen.length > 0 ? { ...u, bijlagen } : { ...u, bijlagen: undefined };
    }),
  );

// --- Updates per record ---
// Veldvalidatie (titel, inhoud, datum) zit in het gedeelde contract:
// updateBodySchema via valideerRecord → 400 met veldfouten.
const updateResponseRecord = async (id: string) => {
  const u = (await getUpdatesData()).find((x: any) => String(x.id) === id);
  return u ? withRecordRevision(u, recordRevisionOf(u)) : null;
};

// PDF bij een update zetten: een base64 data-URL in de body, een strak id
// (de sleutel in de bucket) en upsert, zodat opnieuw uploaden het vorige
// bestand vervangt. Zelfde vorm als bij de omleidingen (leesPdfUpload).

export function mountUpdates(app: express.Express) {
  app.get("/api/updates", authenticate, async (_req, res) => {
    try {
      const data = await getUpdatesData();
      // Revisie over de opgeslagen vorm (zonder ondertekende URL's): die
      // veranderen elke 12 uur en zouden anders elke fetch een valse wijziging
      // opleveren.
      res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(data));
      const metUrls = await metOndertekendeBijlagen(data);
      res.json(metUrls.map((u: any, i: number) => withRecordRevision(u, recordRevisionOf(data[i]))));
    } catch (err) {
      res.status(500).json({ error: "Updates laden is mislukt." });
    }
  });

  app.post("/api/updates", authenticate, requireRole("planner", "admin"), async (req, res) => {
    try {
      const newData = req.body;
      // Zonder deze guard normaliseerde saveUpdatesData een niet-array naar []
      // en wiste vervolgens ALLE updates — met een vrolijke success-response.
      if (!Array.isArray(newData)) {
        return res.status(400).json({ error: "Ongeldig formaat: lijst verwacht." });
      }
      // Gedeeld contract (shared/schemas/update.ts): 400 met veldfouten per rij.
      if (!valideerLijst(res, updateLijstSchema, newData, (u: any) => u?.title)) return;
      const previousUpdates = await getUpdatesData();
      { const rp = revisionCheck(req, previousUpdates); if (rp) return revisionProbleemResponse(res, "De updates", rp); }
      const updatesRemoved = detectMassDelete(previousUpdates, newData);
      if (updatesRemoved !== null) return massDeleteResponse(res, updatesRemoved, previousUpdates.length, "updates");
      await verwerkUpdatesOpslag(req as AuthenticatedRequest, previousUpdates, newData, { pushUrl: viewUrl("updates") });

      res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(await getUpdatesData()));
      res.json({ success: true });
    } catch (err: any) {
      console.error("Updates opslaan is mislukt.", err);
      res.status(500).json({ error: "Updates opslaan is mislukt." });
    }
  });

  app.post("/api/updates/one", authenticate, requireRole("planner", "admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body;
      if (!isPlainRecord(body)) return res.status(400).json({ error: "Ongeldig formaat: één update verwacht." });
      if (!valideerRecord(res, updateBodySchema, body)) return;
      const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : newRecordId();
      const previousUpdates = await getUpdatesData();
      if (previousUpdates.some((u: any) => String(u.id) === id)) {
        return res.status(409).json({ error: "Er bestaat al een update met dit id.", conflict: "exists" });
      }
      // Nieuwste bovenaan, zoals de UI de lijst opbouwt.
      // X-Herstel: 1 = "Ongedaan maken" na verwijderen → geen tweede push.
      const herstel = String(req.get("x-herstel") ?? "") === "1";
      // Bijlagen gaan alleen terug als het log een verwijdering van precies
      // dit id kent, van zonet (gevraagd vóór de opslag, zie de omleidingen).
      const bijlagenTerug = herstel && (await herstelBewezen("update", id));
      await verwerkUpdatesOpslag(req, previousUpdates, [{ ...body, id }, ...previousUpdates], { samenvatting: false, herstel, pushUrl: viewUrl("updates") });
      // De PDF's zijn bij het verwijderen blijven staan: terughangen wat de
      // server zelf nog in Storage vindt (api/_lib/bijlagenHerstel.ts).
      if (bijlagenTerug) {
        const terug = await herstelUpdateBijlagen(id, (body as { bijlagen?: unknown }).bijlagen);
        if (terug > 0) await logActivity(req, "updates", "Bijlagen hersteld", `${terug} ${terug === 1 ? "bijlage" : "bijlagen"} bij update "${String(body.title ?? "")}".`, { type: "update", id });
      }
      res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(await getUpdatesData()));
      res.status(201).json({ success: true, update: await updateResponseRecord(id) });
    } catch (err: any) {
      console.error("Update toevoegen is mislukt.", err?.message || err);
      res.status(500).json({ error: "Updates opslaan is mislukt." });
    }
  });

  app.put("/api/updates/:id", authenticate, requireRole("planner", "admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id);
      const body = req.body;
      if (!isPlainRecord(body)) return res.status(400).json({ error: "Ongeldig formaat: één update verwacht." });
      if (!valideerRecord(res, updateBodySchema, body)) return;
      const rev = requestedRecordRevision(req);
      if (!rev) return recordRevisionMissingResponse(res);
      const previousUpdates = await getUpdatesData();
      const current = previousUpdates.find((u: any) => String(u.id) === id);
      if (!current) return res.status(404).json({ error: "Update niet gevonden, mogelijk intussen verwijderd." });
      if (rev !== recordRevisionOf(current)) return recordConflictResponse(res, "Deze update", withRecordRevision(current, recordRevisionOf(current)));
      const newData = previousUpdates.map((u: any) => (String(u.id) === id ? { ...body, id } : u));
      await verwerkUpdatesOpslag(req, previousUpdates, newData, { samenvatting: false, pushUrl: viewUrl("updates") });
      res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(await getUpdatesData()));
      res.json({ success: true, update: await updateResponseRecord(id) });
    } catch (err: any) {
      console.error("Update opslaan is mislukt.", err?.message || err);
      res.status(500).json({ error: "Updates opslaan is mislukt." });
    }
  });

  app.post("/api/updates/:id/bijlage", authenticate, requireRole("planner", "admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id || "").trim();
      // Strak formaat: het id wordt rechtstreeks de storage-sleutel, dus zonder
      // deze check kon '../iets' naar een andere plek in de bucket schrijven.
      if (!id || !STORAGE_ID.test(id)) return res.status(400).json({ error: "Ongeldig update-id." });
      const upload = leesPdfUpload(req.body, MAX_UPDATE_BIJLAGEN);
      if ("fout" in upload) return res.status(upload.fout.status).json({ error: upload.fout.error });
      const { slot, filename, buffer } = upload;

      const updates = await getUpdatesData();
      const huidig = updates.find((u: any) => String(u.id) === id);
      if (!huidig) return res.status(404).json({ error: "Update niet gevonden, mogelijk intussen verwijderd." });

      await uploadUpdateBijlage(id, slot, buffer);
      // Uploadmoment van de server, zoals bij de omleidingen.
      const uploadedAt = new Date().toISOString();

      const lijst = [
        ...bijlagenUitKolom((huidig as any).bijlagen).filter((b) => b.slot !== slot),
        { slot, filename, sizeBytes: buffer.length, uploadedAt },
      ].sort((a, b) => a.slot - b.slot);
      await zetUpdateBijlagen(id, lijst);
      await logActivity(req, "updates", "Bijlage toegevoegd", `${filename} bij update "${huidig.title}".`, { type: "update", id });
      res.json({ success: true, update: await updateResponseRecord(id) });
    } catch (err: any) {
      if (isMissingColumnError(err)) {
        return res.status(503).json({ error: "De kolommen voor bijlagen bestaan nog niet: draai supabase/2026-09-21_updates_bijlagen.sql in de SQL Editor." });
      }
      console.error("Bijlage bij update opslaan is mislukt.", err?.message || err);
      res.status(500).json({ error: "Kon de PDF niet opslaan." });
    }
  });

  app.delete("/api/updates/:id/bijlage/:slot", authenticate, requireRole("planner", "admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id || "").trim();
      if (!id || !STORAGE_ID.test(id)) return res.status(400).json({ error: "Ongeldig update-id." });
      const slot = Number(req.params.slot);
      if (!Number.isInteger(slot) || slot < 1 || slot > MAX_UPDATE_BIJLAGEN) {
        return res.status(400).json({ error: `Kies plaats 1 of ${MAX_UPDATE_BIJLAGEN}.` });
      }
      const updates = await getUpdatesData();
      const huidig = updates.find((u: any) => String(u.id) === id);
      if (!huidig) return res.status(404).json({ error: "Update niet gevonden, mogelijk intussen verwijderd." });

      await verwijderUpdateBijlage(id, slot);

      const lijst = bijlagenUitKolom((huidig as any).bijlagen).filter((b) => b.slot !== slot);
      await zetUpdateBijlagen(id, lijst);
      await logActivity(req, "updates", "Bijlage verwijderd", `Bijlage ${slot} bij update "${huidig.title}".`, { type: "update", id });
      res.json({ success: true, update: await updateResponseRecord(id) });
    } catch (err: any) {
      if (isMissingColumnError(err)) {
        return res.status(503).json({ error: "De kolommen voor bijlagen bestaan nog niet: draai supabase/2026-09-21_updates_bijlagen.sql in de SQL Editor." });
      }
      console.error("Bijlage bij update verwijderen is mislukt.", err?.message || err);
      res.status(500).json({ error: "Kon de PDF niet verwijderen." });
    }
  });

  app.delete("/api/updates/:id", authenticate, requireRole("planner", "admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id);
      const rev = requestedRecordRevision(req);
      if (!rev) return recordRevisionMissingResponse(res);
      const previousUpdates = await getUpdatesData();
      const current = previousUpdates.find((u: any) => String(u.id) === id);
      if (!current) return res.status(404).json({ error: "Update niet gevonden, mogelijk al verwijderd." });
      if (rev !== recordRevisionOf(current)) return recordConflictResponse(res, "Deze update", withRecordRevision(current, recordRevisionOf(current)));
      await verwerkUpdatesOpslag(req, previousUpdates, previousUpdates.filter((u: any) => String(u.id) !== id), { samenvatting: false, pushUrl: viewUrl("updates") });
      res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(await getUpdatesData()));
      res.json({ success: true });
    } catch (err: any) {
      console.error("Update verwijderen is mislukt.", err?.message || err);
      res.status(500).json({ error: "Updates opslaan is mislukt." });
    }
  });

  // Chauffeur bevestigt gelezen: de Updates-weergave meldt de zichtbare updates
  // bij het openen. Idempotent — al-gelezen combinaties zijn een no-op.
  app.post("/api/updates/read", authenticate, async (req: AuthenticatedRequest, res) => {
    try {
      // De teller telt alléén chauffeurs (zij zijn de doelgroep). Een planner/
      // admin die de Updates-weergave opent mag de cijfers niet flatteren, dus
      // registreren we hun reads niet.
      // Bewust `=== "chauffeur"`: de teller gaat over rijdend personeel, dus
      // ook een technieker telt hier niet mee.
      if (req.appUser!.role !== "chauffeur") return res.json({ success: true });
      const ids = Array.isArray(req.body?.updateIds) ? req.body.updateIds.map((id: unknown) => String(id)) : [];
      if (ids.length === 0) return res.json({ success: true });
      await markUpdatesRead(String(req.appUser!.id), ids);
      res.json({ success: true });
    } catch (err: any) {
      console.error("Leesbevestiging opslaan is mislukt.", err);
      res.status(500).json({ error: "Leesbevestiging opslaan is mislukt." });
    }
  });

  // Eigen leesstaat: welke updates deze gebruiker al opende of bevestigde. De
  // client toont daarmee de knop "Gelezen en begrepen" niet opnieuw en markeert
  // niet dubbel. `telt` = false voor staf (hun reads slaan we hierboven niet op).
  app.get("/api/updates/read", authenticate, async (req: AuthenticatedRequest, res) => {
    try {
      const telt = req.appUser!.role === "chauffeur";
      const ids = telt ? await getUpdateReadIdsForUser(String(req.appUser!.id)) : [];
      res.json({ ids, telt });
    } catch (err: any) {
      console.error("Leesstaat laden is mislukt.", err);
      res.status(500).json({ error: "Leesstaat laden is mislukt." });
    }
  });

  // Planner-teller: hoeveel (van de actieve) chauffeurs elke update gelezen heeft.
  app.get("/api/updates/read-counts", authenticate, requireRole("planner", "admin"), async (_req, res) => {
    try {
      const users = await getUsersData();
      // Alleen actieve chauffeurs tellen mee — zowel in de noemer als, via de
      // id-set, in de teller (defensief tegen oude reads van wie intussen geen
      // actieve chauffeur meer is, zodat je nooit "8/6 gelezen" ziet).
      const chauffeurIds = new Set(
        users.filter((u) => u.role === "chauffeur" && u.isActive !== false).map((u) => String(u.id)),
      );
      const counts = await getUpdateReadCounts(chauffeurIds);
      res.json({ counts, totalChauffeurs: chauffeurIds.size });
    } catch (err: any) {
      console.error("Leestellers laden is mislukt.", err);
      res.status(500).json({ error: "Leestellers laden is mislukt." });
    }
  });

  app.post("/api/send-urgent-update-email", authenticate, requireRole("planner", "admin"), urgentEmailRateLimit, async (req: AuthenticatedRequest, res) => {
    const { update } = req.body;

    if (!update || !update.title) {
      return res.status(400).json({ error: "Missing update" });
    }

    // Zonder try/catch bleef het verzoek hangen op een DB-hik: de globale
    // foutafhandeling vangt alleen synchrone fouten. Een DB-fout = nette 500;
    // een mislukte push of mail mag het antwoord niet blokkeren (zie onder).
    try {
      // Ontvangers ALTIJD server-side bepalen (nooit uit de request-body): anders
      // kon een planner/admin de bedrijfs-SMTP als relay naar willekeurige externe
      // adressen gebruiken. De mail gaat naar wie een e-mailadres heeft; de push
      // naar álle actieve gebruikers (ook e-mailloze chauffeurs, het is dringend).
      const allUsers = await getUsersData();
      const activeUsers = allUsers.filter((u) => u.isActive !== false);
      const emails = activeUsers.map((u) => u.email).filter(Boolean) as string[];

      // Push naar álle actieve gebruikers (ook wie geen e-mail heeft), best-effort:
      // een pushdienst die weigert mag de mail niet tegenhouden.
      try {
        await sendPushToUsers(
          activeUsers.map((u) => String(u.id)).filter(Boolean),
          // Naar het bericht zelf (/updates/<id>) zodra er een id is: de melding
          // en de push-tik landen dan op dat item (useRecordParam in UpdatesView).
          { title: `🚨 ${update.title}`, body: String(update.content || "").slice(0, 180), url: update.id ? recordUrl("updates", String(update.id)) : viewUrl("updates"), soort: "update" },
        );
      } catch (pushErr: any) {
        console.error("[updates] push dringende update mislukt:", pushErr?.message ?? pushErr);
      }

      if (emails.length === 0) {
        return res.json({ success: true, message: "No recipients with email found" });
      }

      // Via de gedeelde sendEmail-helper (api/_lib/email.ts): één SMTP-configuratie
      // en één mock-pad i.p.v. een eigen transporter per route. Op de vaste
      // lay-out; de knop landt op het bericht zelf zodra er een id is.
      // sendEmail gooit zelf nooit: een mislukte verzending komt als ok=false.
      const doelPad = update.id ? recordUrl("updates", String(update.id)) : viewUrl("updates");
      const { onderwerp, html, text } = bouwDringendeUpdateMail({ titel: String(update.title), inhoud: String(update.content || ""), doelPad });
      const result = await sendEmail({
        to: emails,
        context: "urgent-update",
        soort: "dringende-update",
        door: req.appUser?.name ?? null,
        subject: onderwerp,
        text,
        html,
      });

      // Uitgezet in Beheer › Mails: sendEmail verstuurt dan niets en geeft
      // `ok` met `overgeslagen`. Dat eerlijk doorgeven (nr. 13): vroeger stond
      // hier "Emails succesvol verzonden" en zei het scherm dat alle chauffeurs
      // de mail hadden. De push hierboven is wel vertrokken.
      if (result.overgeslagen) {
        return res.json({ success: true, overgeslagen: true, message: MAIL_UIT_MELDING });
      }
      if (result.mocked) {
        return res.json({ success: true, message: "Email gelogd (geen SMTP geconfigureerd)", mocked: true });
      }
      if (!result.ok) {
        return res.status(500).json({ error: "Fout bij verzenden email" });
      }
      res.json({ success: true, message: "Emails succesvol verzonden" });
    } catch (err: any) {
      console.error("Dringende update versturen is mislukt.", err);
      res.status(500).json({ error: "Dringende update versturen is mislukt. Probeer het zo opnieuw." });
    }
  });
}
