import express from "express";
import type { AppUser, AuthenticatedRequest, IncomingUser } from "./types.js";
import { authenticate, requireRole } from "./middleware.js";
import { userBodySchema, userLijstSchema } from "../../shared/schemas/user.js";
import { valideerLijst, valideerRecord } from "./valideer.js";
import { userRecordRevisionOf, withRecordRevision, requestedRecordRevision, verwerkUsersOpslag } from "./recordWrites.js";
import { normalizeEmail, toRoleScopedUser } from "./helpers.js";
import { getUsersData, EmailInGebruikError, MigratieOntbreektError } from "./storage.js";
import {
  COLLECTION_REVISION_HEADER, detectMassDelete, isPlainRecord, massDeleteResponse, newRecordId,
  recordConflictResponse, recordRevisionMissingResponse, revisionCheck, revisionProbleemResponse,
} from "./collectie.js";
import { usersRevisionOf, laatsteAdminVerdwijnt, userResponseRecord } from "./gebruikersRevisie.js";

const emailInGebruik = (users: AppUser[], email: string | undefined, eigenId: string) =>
  !!email && users.some((u) => String(u.id) !== eigenId && normalizeEmail(u.email) === email);

export function mountGebruikersBeheer(app: express.Express) {
  app.get("/api/users", authenticate, async (req: AuthenticatedRequest, res) => {
    try {
      const users = await getUsersData();
      // Revisie over de volledige serverstaat (niet de role-scoped weergave):
      // opaque token, hoeft enkel consistent te zijn met de POST-vergelijking.
      res.setHeader(COLLECTION_REVISION_HEADER, usersRevisionOf(users));
      // `_rev` per record (hash over de volledige serverstaat, zonder sessie-
      // velden): de client stuurt hem terug bij PUT/DELETE /api/users/:id.
      res.json(users.map((user) => withRecordRevision(toRoleScopedUser(user, req.appUser!.role, req.appUser!.id), userRecordRevisionOf(user))));
    } catch (err) {
      console.error("Error reading users data:", err);
      res.status(500).json({ error: "Gegevens laden is mislukt." });
    }
  });

  app.post("/api/users", authenticate, requireRole("admin"), async (req, res) => {
    try {
      const newData = req.body;
      if (Array.isArray(newData)) {
        // Gedeeld contract (shared/schemas/user.ts) — o.a. het wachtwoord-
        // minimum, dat ooit alleen in de UI stond (controle-ronde 27-08,
        // bevinding 32). 400 met veldfouten per rij; de data zelf gaat
        // ongewijzigd door (sanitizeIncomingUser normaliseert al).
        if (!valideerLijst(res, userLijstSchema, newData, (u: any) => u?.name)) return;
        const previousUsers = await getUsersData();
        // Revisie-check: twee admin-sessies die tegelijk bewerken overschreven
        // elkaar anders stil — en saveUsersData doet onomkeerbare Auth-deletes.
        { const rp = revisionCheck(req, previousUsers, usersRevisionOf); if (rp) return revisionProbleemResponse(res, "De gebruikerslijst", rp); }
        const usersRemoved = detectMassDelete(previousUsers, newData);
        if (usersRemoved !== null) return massDeleteResponse(res, usersRemoved, previousUsers.length, "gebruikers");
        // Bijwerkingen (Auth + welkomstmail, onthaal-docs, documenten opruimen,
        // audit, cache) zitten in de gedeelde schrijfkern — zelfde pad als de
        // per-record-routes hieronder.
        const { createdAccounts } = await verwerkUsersOpslag(req as AuthenticatedRequest, previousUsers, newData);

        res.setHeader(COLLECTION_REVISION_HEADER, usersRevisionOf(await getUsersData()));
        res.json({ success: true, count: newData.length, welcomed: (createdAccounts ?? []).length });
      } else {
        res.status(400).json({ error: "Ongeldig formaat: lijst verwacht." });
      }
    } catch (err: any) {
      if (err instanceof EmailInGebruikError) return res.status(409).json({ error: err.message, conflict: "email" });
      // "Ook technieker" aangezet vóór de migratie: 503 met het .sql-bestand.
      if (err instanceof MigratieOntbreektError) return res.status(503).json({ error: err.message });
      const errorMessage = err.message || (typeof err === 'object' ? JSON.stringify(err) : String(err));
      console.error("Error saving users data:", errorMessage);
      console.error("Opslaan is mislukt.", errorMessage);
      res.status(500).json({ error: "Opslaan is mislukt." });
    }
  });

  app.post("/api/users/one", authenticate, requireRole("admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body;
      if (!isPlainRecord(body)) return res.status(400).json({ error: "Ongeldig formaat: één gebruiker verwacht." });
      if (!valideerRecord(res, userBodySchema, body)) return;
      const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : newRecordId();
      const previousUsers = await getUsersData();
      if (previousUsers.some((u) => String(u.id) === id)) {
        return res.status(409).json({ error: "Er bestaat al een gebruiker met dit id.", conflict: "exists" });
      }
      const email = normalizeEmail(typeof body.email === "string" ? body.email : undefined);
      if (emailInGebruik(previousUsers, email, id)) return res.status(409).json({ error: `E-mailadres ${email} is al in gebruik.`, conflict: "email" });
      const record = { ...body, id } as IncomingUser;
      await verwerkUsersOpslag(req, previousUsers, [...previousUsers, record], { samenvatting: false });
      res.setHeader(COLLECTION_REVISION_HEADER, usersRevisionOf(await getUsersData()));
      res.status(201).json({ success: true, user: await userResponseRecord(id) });
    } catch (err: any) {
      // Het adres hoort in Supabase Auth al bij een ánder account (de
      // users-tabel-check hierboven ziet dat niet) — 409, geen stille herkoppeling.
      if (err instanceof EmailInGebruikError) return res.status(409).json({ error: err.message, conflict: "email" });
      if (err instanceof MigratieOntbreektError) return res.status(503).json({ error: err.message });
      console.error("Gebruiker toevoegen is mislukt.", err?.message || err);
      res.status(500).json({ error: "Opslaan is mislukt." });
    }
  });

  app.put("/api/users/:id", authenticate, requireRole("admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id);
      const body = req.body;
      if (!isPlainRecord(body)) return res.status(400).json({ error: "Ongeldig formaat: één gebruiker verwacht." });
      if (!valideerRecord(res, userBodySchema, body)) return;
      const rev = requestedRecordRevision(req);
      if (!rev) return recordRevisionMissingResponse(res);
      const previousUsers = await getUsersData();
      const current = previousUsers.find((u) => String(u.id) === id);
      if (!current) return res.status(404).json({ error: "Gebruiker niet gevonden, mogelijk intussen verwijderd." });
      if (rev !== userRecordRevisionOf(current)) return recordConflictResponse(res, "Deze gebruiker", withRecordRevision(current, userRecordRevisionOf(current)));
      const email = normalizeEmail(typeof body.email === "string" ? body.email : undefined);
      if (emailInGebruik(previousUsers, email, id)) return res.status(409).json({ error: `E-mailadres ${email} is al in gebruik.`, conflict: "email" });
      const record = { ...body, id } as IncomingUser;
      const newData = previousUsers.map((u) => (String(u.id) === id ? record : u));
      if (laatsteAdminVerdwijnt(newData)) return res.status(400).json({ error: "Er moet minstens 1 actieve admin overblijven." });
      await verwerkUsersOpslag(req, previousUsers, newData, { samenvatting: false });
      res.setHeader(COLLECTION_REVISION_HEADER, usersRevisionOf(await getUsersData()));
      res.json({ success: true, user: await userResponseRecord(id) });
    } catch (err: any) {
      if (err instanceof EmailInGebruikError) return res.status(409).json({ error: err.message, conflict: "email" });
      if (err instanceof MigratieOntbreektError) return res.status(503).json({ error: err.message });
      console.error("Gebruiker opslaan is mislukt.", err?.message || err);
      res.status(500).json({ error: "Opslaan is mislukt." });
    }
  });

  app.delete("/api/users/:id", authenticate, requireRole("admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id);
      // Jezelf verwijderen blijft geblokkeerd (de UI beschermt dit ook).
      if (id === String(req.appUser!.id)) return res.status(403).json({ error: "Je kunt je eigen account niet verwijderen." });
      const rev = requestedRecordRevision(req);
      if (!rev) return recordRevisionMissingResponse(res);
      const previousUsers = await getUsersData();
      const current = previousUsers.find((u) => String(u.id) === id);
      if (!current) return res.status(404).json({ error: "Gebruiker niet gevonden, mogelijk al verwijderd." });
      if (rev !== userRecordRevisionOf(current)) return recordConflictResponse(res, "Deze gebruiker", withRecordRevision(current, userRecordRevisionOf(current)));
      const newData = previousUsers.filter((u) => String(u.id) !== id);
      if (laatsteAdminVerdwijnt(newData)) return res.status(400).json({ error: "Er moet minstens 1 actieve admin overblijven." });
      await verwerkUsersOpslag(req, previousUsers, newData, { samenvatting: false });
      res.setHeader(COLLECTION_REVISION_HEADER, usersRevisionOf(await getUsersData()));
      res.json({ success: true });
    } catch (err: any) {
      console.error("Gebruiker verwijderen is mislukt.", err?.message || err);
      res.status(500).json({ error: "Verwijderen is mislukt." });
    }
  });
}
