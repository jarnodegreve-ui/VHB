import express from "express";
import type { AuthenticatedRequest } from "./types.js";
import { authenticate, requireRole } from "./middleware.js";
import { isMissingColumnError } from "./deviceGate.js";
// Gedeelde API-contracten (zod) — zelfde schemas als de formulieren in src/.
import { MAX_OMLEIDING_BIJLAGEN, diversionBodySchema, diversionLijstSchema } from "../../shared/schemas/diversion.js";
import { valideerLijst, valideerRecord } from "./valideer.js";
import { recordRevisionOf, withRecordRevision, requestedRecordRevision, verwerkDiversionsOpslag } from "./recordWrites.js";
import { omleidingBijlagen } from "./helpers.js";
import {
  getDiversionsData, logActivity, uploadDiversionBijlage, verwijderDiversionBijlage,
  verwijderDiversionLegacyBijlage, verplaatsDiversionLegacyBijlage, ondertekenDiversionBijlagen,
  diversionBijlagePad, diversionLegacyPad, zetDiversionBijlagen,
} from "./storage.js";
import {
  COLLECTION_REVISION_HEADER, detectMassDelete, isPlainRecord, massDeleteResponse, newRecordId,
  recordConflictResponse, recordRevisionMissingResponse, revisionCheck, revisionOf, revisionProbleemResponse,
} from "./collectie.js";
import { herstelBewezen, herstelOmleidingBijlagen } from "./bijlagenHerstel.js";
import { leesPdfUpload, STORAGE_ID } from "./communicatieBijlagen.js";

// --- PDF-bijlagen bij een omleiding (2026-09-25_diversions_bijlagen.sql) ---
// Zelfde afspraak als bij de updates: het bestand staat in de privé bucket
// op een vaste sleutel (`<id>-<slot>.pdf`, slot 1 tot 5) en de URL wordt per
// request ondertekend (bucket privé sinds 2026-07-26_diversions_private.sql:
// een gedeelde link vervalt i.p.v. eeuwig te blijven werken voor
// ex-medewerkers). De kolom `bijlagen` zegt alleen wát er hangt, nooit waar,
// zodat een planner geen externe link als "de PDF van deze omleiding" kan
// laten doorgaan (controle 05-09, nr. 28). Een PDF van vóór 25-09 hangt op
// `<id>.pdf` en telt als slot 1 zolang de rij geen lijst heeft
// (omleidingBijlagen in api/_lib/helpers.ts).

/** Elke bijlage een verse, ondertekende URL geven; wat niet te ondertekenen
 *  is (bestand weg) valt uit de lijst in plaats van als dode link mee te
 *  gaan. De marker "pdfUrl" verlaat de server nooit. */
const metOndertekendeOmleidingBijlagen = async (diversions: any[]): Promise<any[]> => {
  // Eén Storage-aanroep voor alle bijlagen van alle omleidingen (en meestal
  // geen: de URL's staan 30 min in de cache van de instantie), zie
  // ondertekenDiversionBijlagen in opslag/omleidingen.ts. Tot 15-10 was dit
  // één aanroep per bestand, bij elke boot van elke gebruiker.
  const perRecord = diversions.map((d: any) => ({
    d,
    bijlagen: d?.id
      ? omleidingBijlagen(d).map(({ legacy, ...b }) => ({ ...b, pad: legacy ? diversionLegacyPad(String(d.id)) : diversionBijlagePad(String(d.id), b.slot) }))
      : [],
  }));
  const urls = await ondertekenDiversionBijlagen(perRecord.flatMap((r) => r.bijlagen.map((b) => b.pad)));
  return perRecord.map(({ d, bijlagen }) => {
    const { pdfUrl: _marker, bijlagen: _kolom, ...rest } = d ?? {};
    if (!d?.id) return rest;
    const metUrl = bijlagen.flatMap(({ pad, ...b }) => {
      const url = urls.get(pad);
      return url ? [{ ...b, url }] : [];
    });
    return metUrl.length > 0 ? { ...rest, bijlagen: metUrl } : rest;
  });
};

/**
 * Bij het schrijven van een omleiding komen de bijlagen nooit van de client:
 * het schema accepteert `bijlagen` alleen omdat het formulier het record
 * heen en terug stuurt. We houden wat er al bij het record hoort (de lijst
 * én de oude marker), zodat een gewone save de PDF's met rust laat; alleen
 * de upload- en verwijderroutes hieronder schrijven de lijst. Dat geldt ook
 * voor het uploadmoment (`uploadedAt`): de hele lijst van de client valt weg,
 * dus een client kan het nooit zetten of verschuiven.
 */
const metBewaardeBijlagen = <T extends { id: string }>(record: T, huidig?: { pdfUrl?: string; bijlagen?: unknown } | null): T => {
  const { bijlagen: _client, pdfUrl: _clientMarker, ...rest } = record as T & { bijlagen?: unknown; pdfUrl?: unknown };
  return {
    ...rest,
    ...(huidig?.pdfUrl ? { pdfUrl: huidig.pdfUrl } : {}),
    ...(Array.isArray(huidig?.bijlagen) && huidig.bijlagen.length > 0 ? { bijlagen: huidig.bijlagen } : {}),
  } as T;
};

/** Vóór de lijst van een omleiding geschreven wordt: hangt er nog een PDF
 *  van vóór 25-09 op `<id>.pdf` die blijft (niet het slot dat nu vervangen
 *  of verwijderd wordt), verhuis die dan naar `<id>-1.pdf`, want de lijst
 *  kent geen oude sleutel. Geeft de lijst terug zonder de legacy-vlag. */
const zonderLegacy = async (
  id: string,
  bestaande: ReturnType<typeof omleidingBijlagen>,
  slotDatWeggaat: number,
): Promise<Array<{ slot: number; filename: string; sizeBytes?: number; uploadedAt?: string }>> => {
  const blijvend = bestaande.filter((b) => b.slot !== slotDatWeggaat);
  if (blijvend.some((b) => b.legacy)) await verplaatsDiversionLegacyBijlage(id);
  return blijvend.map(({ legacy: _l, ...b }) => b);
};

// --- Omleidingen per record ---
// Veldvalidatie (titel, datums, einddatum ≥ startdatum) zit in het gedeelde
// contract: diversionBodySchema via valideerRecord → 400 met veldfouten.
const diversionResponseRecord = async (id: string) => {
  const raw = (await getDiversionsData()).find((d: any) => String(d.id) === id);
  if (!raw) return null;
  const [signed] = await metOndertekendeOmleidingBijlagen([raw]);
  return withRecordRevision(signed, recordRevisionOf(raw));
};

export function mountOmleidingen(app: express.Express) {
  app.get("/api/diversions", authenticate, async (_req, res) => {
    try {
      const data = await getDiversionsData();
      // Revisie op de rauwe data: de ondertekende URL's wisselen per request en
      // zouden de optimistische-concurrency-hash anders elke keer veranderen.
      res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(data));
      // `_rev` per record over de rauwe rij (vóór het ondertekenen, zelfde reden).
      const revs = data.map((d: any) => recordRevisionOf(d));
      res.json((await metOndertekendeOmleidingBijlagen(data)).map((d: any, i: number) => withRecordRevision(d, revs[i])));
    } catch (err) {
      console.error("Error reading diversions data:", err);
      res.status(500).json({ error: "Gegevens laden is mislukt." });
    }
  });

  app.post("/api/diversions", authenticate, requireRole("planner", "admin"), async (req, res) => {
    try {
      const newData = req.body;
      if (Array.isArray(newData)) {
        // Gedeeld contract (shared/schemas/diversion.ts): 400 met veldfouten per rij.
        if (!valideerLijst(res, diversionLijstSchema, newData, (d: any) => d?.title)) return;
        const previousDiversions = await getDiversionsData();
        { const rp = revisionCheck(req, previousDiversions); if (rp) return revisionProbleemResponse(res, "De omleidingen", rp); }
        const diversionsRemoved = detectMassDelete(previousDiversions, newData);
        if (diversionsRemoved !== null) return massDeleteResponse(res, diversionsRemoved, previousDiversions.length, "omleidingen");
        // Bijlagen komen uit Storage, nooit van de client (zie metBewaardeBijlagen).
        const huidigById = new Map(previousDiversions.map((d: any) => [String(d.id), d]));
        const genormaliseerd = newData.map((d: any) => metBewaardeBijlagen({ ...d, id: String(d.id) }, huidigById.get(String(d.id))));
        await verwerkDiversionsOpslag(req as AuthenticatedRequest, previousDiversions, genormaliseerd);

        res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(await getDiversionsData()));
        res.json({ success: true, count: newData.length });
      } else {
        res.status(400).json({ error: "Ongeldig formaat: lijst verwacht." });
      }
    } catch (err: any) {
      const errorMessage = err.message || (typeof err === 'object' ? JSON.stringify(err) : String(err));
      console.error("Error saving diversions data:", errorMessage);
      console.error("Opslaan is mislukt.", errorMessage);
      res.status(500).json({ error: "Opslaan is mislukt." });
    }
  });

  app.post("/api/diversions/one", authenticate, requireRole("planner", "admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body;
      if (!isPlainRecord(body)) return res.status(400).json({ error: "Ongeldig formaat: één omleiding verwacht." });
      if (!valideerRecord(res, diversionBodySchema, body)) return;
      const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : newRecordId();
      const previousDiversions = await getDiversionsData();
      if (previousDiversions.some((d: any) => String(d.id) === id)) {
        return res.status(409).json({ error: "Er bestaat al een omleiding met dit id.", conflict: "exists" });
      }
      const record = metBewaardeBijlagen({ ...body, id });
      // X-Herstel: 1 = "Ongedaan maken" na verwijderen. De PDF's zijn bij het
      // verwijderen blijven staan; de server hangt terug wat hij zelf nog in
      // Storage vindt (api/_lib/bijlagenHerstel.ts), nooit een pad of URL
      // van de client. De header alleen volstaat niet: het id komt van de
      // client, dus de bijlagen gaan alleen terug als het log een verwijdering
      // van precies dit id kent, van zonet. Gevraagd vóór de opslag, want die
      // schrijft zelf een logregel.
      const herstel = String(req.get("x-herstel") ?? "") === "1";
      const bijlagenTerug = herstel && (await herstelBewezen("diversion", id));
      await verwerkDiversionsOpslag(req, previousDiversions, [...previousDiversions, record], { samenvatting: false, herstel });
      if (bijlagenTerug) {
        const terug = await herstelOmleidingBijlagen(id, (body as { bijlagen?: unknown }).bijlagen);
        if (terug > 0) await logActivity(req, "diversions", "Bijlagen hersteld", `${terug} ${terug === 1 ? "bijlage" : "bijlagen"} bij omleiding "${String(body.title ?? "")}".`, { type: "diversion", id });
      }
      res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(await getDiversionsData()));
      res.status(201).json({ success: true, diversion: await diversionResponseRecord(id) });
    } catch (err: any) {
      console.error("Omleiding toevoegen is mislukt.", err?.message || err);
      res.status(500).json({ error: "Opslaan is mislukt." });
    }
  });

  app.put("/api/diversions/:id", authenticate, requireRole("planner", "admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id);
      const body = req.body;
      if (!isPlainRecord(body)) return res.status(400).json({ error: "Ongeldig formaat: één omleiding verwacht." });
      if (!valideerRecord(res, diversionBodySchema, body)) return;
      const rev = requestedRecordRevision(req);
      if (!rev) return recordRevisionMissingResponse(res);
      const previousDiversions = await getDiversionsData();
      const current = previousDiversions.find((d: any) => String(d.id) === id);
      if (!current) return res.status(404).json({ error: "Omleiding niet gevonden, mogelijk intussen verwijderd." });
      if (rev !== recordRevisionOf(current)) return recordConflictResponse(res, "Deze omleiding", withRecordRevision(current, recordRevisionOf(current)));
      const record = metBewaardeBijlagen({ ...body, id }, current);
      const newData = previousDiversions.map((d: any) => (String(d.id) === id ? record : d));
      await verwerkDiversionsOpslag(req, previousDiversions, newData, { samenvatting: false });
      res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(await getDiversionsData()));
      res.json({ success: true, diversion: await diversionResponseRecord(id) });
    } catch (err: any) {
      console.error("Omleiding opslaan is mislukt.", err?.message || err);
      res.status(500).json({ error: "Opslaan is mislukt." });
    }
  });

  app.delete("/api/diversions/:id", authenticate, requireRole("planner", "admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id);
      const rev = requestedRecordRevision(req);
      if (!rev) return recordRevisionMissingResponse(res);
      const previousDiversions = await getDiversionsData();
      const current = previousDiversions.find((d: any) => String(d.id) === id);
      if (!current) return res.status(404).json({ error: "Omleiding niet gevonden, mogelijk al verwijderd." });
      if (rev !== recordRevisionOf(current)) return recordConflictResponse(res, "Deze omleiding", withRecordRevision(current, recordRevisionOf(current)));
      await verwerkDiversionsOpslag(req, previousDiversions, previousDiversions.filter((d: any) => String(d.id) !== id), { samenvatting: false });
      res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(await getDiversionsData()));
      res.json({ success: true });
    } catch (err: any) {
      console.error("Omleiding verwijderen is mislukt.", err?.message || err);
      res.status(500).json({ error: "Verwijderen is mislukt." });
    }
  });

  app.post("/api/diversions/:id/bijlage", authenticate, requireRole("planner", "admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id || "").trim();
      if (!id || !STORAGE_ID.test(id)) return res.status(400).json({ error: "Ongeldig omleiding-id." });
      const upload = leesPdfUpload(req.body, MAX_OMLEIDING_BIJLAGEN);
      if ("fout" in upload) return res.status(upload.fout.status).json({ error: upload.fout.error });
      const { slot, filename, buffer } = upload;

      const huidig = (await getDiversionsData()).find((d: any) => String(d.id) === id);
      if (!huidig) return res.status(404).json({ error: "Omleiding niet gevonden, mogelijk intussen verwijderd." });

      const bestaande = omleidingBijlagen(huidig);
      // Eerst de oude sleutel afhandelen, dan pas uploaden en de lijst
      // schrijven: faalt de verhuis, dan is er nog niets veranderd.
      const blijvend = await zonderLegacy(id, bestaande, slot);
      await uploadDiversionBijlage(id, slot, buffer);
      // Het uploadmoment komt van de server, nooit van de client: zo is een
      // vervanging met dezelfde naam en grootte voor de cache van de
      // chauffeur toch een ander bestand (src/lib/bijlageCache.ts).
      const uploadedAt = new Date().toISOString();
      // Een PDF van vóór 25-09 op slot 1 wordt hier vervangen: alleen de oude
      // sleutel mag weg (de lijst hieronder wijst naar `<id>-1.pdf`).
      if (bestaande.some((b) => b.slot === slot && b.legacy)) {
        await verwijderDiversionLegacyBijlage(id).catch(() => undefined);
      }
      const lijst = [...blijvend, { slot, filename, sizeBytes: buffer.length, uploadedAt }].sort((a, b) => a.slot - b.slot);
      await zetDiversionBijlagen(id, lijst);
      await logActivity(req, "diversions", "Bijlage toegevoegd", `${filename} bij omleiding "${huidig.title}".`, { type: "diversion", id });
      res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(await getDiversionsData()));
      res.json({ success: true, diversion: await diversionResponseRecord(id) });
    } catch (err: any) {
      if (isMissingColumnError(err)) {
        return res.status(503).json({ error: "De kolom voor bijlagen bestaat nog niet: draai supabase/2026-09-25_diversions_bijlagen.sql in de SQL Editor." });
      }
      console.error("Bijlage bij omleiding opslaan is mislukt.", err?.message || err);
      res.status(500).json({ error: "Kon de PDF niet opslaan." });
    }
  });

  app.delete("/api/diversions/:id/bijlage/:slot", authenticate, requireRole("planner", "admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id || "").trim();
      if (!id || !STORAGE_ID.test(id)) return res.status(400).json({ error: "Ongeldig omleiding-id." });
      const slot = Number(req.params.slot);
      if (!Number.isInteger(slot) || slot < 1 || slot > MAX_OMLEIDING_BIJLAGEN) {
        return res.status(400).json({ error: `Kies een plaats van 1 tot ${MAX_OMLEIDING_BIJLAGEN}.` });
      }
      const huidig = (await getDiversionsData()).find((d: any) => String(d.id) === id);
      if (!huidig) return res.status(404).json({ error: "Omleiding niet gevonden, mogelijk intussen verwijderd." });

      const bestaande = omleidingBijlagen(huidig);
      const weg = bestaande.find((b) => b.slot === slot);
      const lijst = await zonderLegacy(id, bestaande, slot);
      await verwijderDiversionBijlage(id, slot, { legacy: Boolean(weg?.legacy) });
      await zetDiversionBijlagen(id, lijst);
      await logActivity(req, "diversions", "Bijlage verwijderd", `${weg?.filename ?? `Bijlage ${slot}`} bij omleiding "${huidig.title}".`, { type: "diversion", id });
      res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(await getDiversionsData()));
      res.json({ success: true, diversion: await diversionResponseRecord(id) });
    } catch (err: any) {
      if (isMissingColumnError(err)) {
        return res.status(503).json({ error: "De kolom voor bijlagen bestaat nog niet: draai supabase/2026-09-25_diversions_bijlagen.sql in de SQL Editor." });
      }
      console.error("Bijlage bij omleiding verwijderen is mislukt.", err?.message || err);
      res.status(500).json({ error: "Kon de PDF niet verwijderen." });
    }
  });
}
