import type express from "express";
import { authenticate } from "./middleware.js";
import { logActivity, verwijderBijlageBestanden } from "./storage.js";
import { defectFotoRateLimit } from "./rateLimit.js";
import { schoneJpeg } from "./jpegSchoon.js";
import type { AuthenticatedRequest } from "./types.js";
import { magTechniek } from "./techniekRechten.js";
import { voertuigNaam } from "../../shared/techniek.js";
import {
  DEFECT_FOTO_BUCKET, DEFECT_FOTO_MIGRATIE, FOTO_GRENS, FOTO_MATEN, bewaarFotoBestanden, fotoPaden,
  getDefectMetFotos, leesFotoBestand, nieuweFoto, zetDefectFotos, zetFotosTerug, type DefectMetFotos, type FotoMaat,
} from "./defectFotoStorage.js";

/**
 * De foto bij een melding in het gele boek (30-12): bewaren, tonen, verwijderen.
 *
 * Wie mag wat, exact zoals de lijst (GET /api/defecten):
 * - technieker (ook "Ook technieker"), planner, admin: elke melding;
 * - ieder ander: alleen de eigen melding, en alleen zolang ze open is mag er
 *   een foto bij of weg.
 *
 * Eén vaste volgorde in alle drie de routes: eerst de melding opzoeken en
 * kijken of de vrager ze mag zien, dan pas al de rest (de inhoud, de maat, de
 * rem). Zo krijgt wie een melding niet mag zien altijd hetzelfde antwoord, of
 * ze nu bestaat of niet en of er nu een foto bij hangt of niet.
 */
const NIET_GEVONDEN = { error: "Melding niet gevonden." };
const GEEN_FOTO = { error: "Bij deze melding zit geen foto." };
const AL_BEHANDELD = "Deze melding is al behandeld, de foto wijzigen kan niet meer.";

const nogNiet = (res: express.Response) =>
  res.status(503).json({ error: `Foto's bij een melding kunnen nog niet: draai ${DEFECT_FOTO_MIGRATIE} in de SQL Editor.` });

const fout = (res: express.Response, err: unknown, tekst: string) => {
  console.error(tekst, err);
  return res.status(500).json({ error: tekst });
};

const eigenId = (req: AuthenticatedRequest) => String(req.appUser!.id);

/** De melding als de vrager ze mag zien, anders null (en het antwoord is dan altijd 404). */
const zichtbareMelding = async (req: AuthenticatedRequest): Promise<DefectMetFotos | null> => {
  const gevonden = await getDefectMetFotos(String(req.params.id));
  if (!gevonden) return null;
  return magTechniek(req.appUser!) || gevonden.defect.gemeldDoor === eigenId(req) ? gevonden : null;
};

/** De voorwaarde bij het schrijven: techniek en staf altijd, de melder alleen zolang de melding open is. */
const voorwaarde = (req: AuthenticatedRequest) =>
  magTechniek(req.appUser!) ? undefined : { status: "open" as const, gemeldDoor: eigenId(req) };

const behandeld = (res: express.Response, status?: string) =>
  res.status(409).json({ error: AL_BEHANDELD, ...(status ? { currentStatus: status } : {}) });

/** Beide maten uit de body, nagekeken op de inhoud en ontdaan van alles wat niet het beeld is. */
const leesBeelden = (body: unknown): { fout: { status: number; error: string } } | Record<FotoMaat, Buffer> => {
  const uit = {} as Record<FotoMaat, Buffer>;
  for (const maat of FOTO_MATEN) {
    const grens = FOTO_GRENS[maat];
    const tekst = String((body as Record<string, unknown> | null)?.[maat] ?? "");
    const kop = "data:image/jpeg;base64,";
    if (!tekst.startsWith(kop)) return { fout: { status: 400, error: "Stuur de foto als jpg." } };
    const ruw = Buffer.from(tekst.slice(kop.length), "base64");
    if (ruw.length > grens.bytes) return { fout: { status: 413, error: `De foto is te groot (hoogstens ${grens.tekst}).` } };
    const schoon = schoneJpeg(ruw);
    if (!schoon) return { fout: { status: 400, error: "Dit bestand is geen geldige jpg." } };
    if (Math.max(schoon.breedte, schoon.hoogte) > grens.zijde) {
      return { fout: { status: 400, error: `De foto heeft te veel beeldpunten (hoogstens ${grens.zijde} langs de langste zijde).` } };
    }
    uit[maat] = schoon.buffer;
  }
  return uit;
};

export function mountDefectFotoRoutes(app: express.Express) {
  app.get("/api/defecten/:id/foto", authenticate, async (req: AuthenticatedRequest, res) => {
    try {
      const gevonden = await zichtbareMelding(req);
      if (!gevonden) return res.status(404).json(NIET_GEVONDEN);
      const maat = FOTO_MATEN.find((m) => m === String(req.query.maat ?? "groot"));
      if (!maat) return res.status(400).json({ error: "Kies de maat klein of groot." });
      if (!gevonden.fotos?.length) return res.status(404).json(GEEN_FOTO);
      const beeld = await leesFotoBestand(gevonden.defect.id, maat);
      if (!beeld) return res.status(404).json({ error: "De foto is niet meer te vinden." });
      // Nooit in een cache, ook niet in die van de browser: na het verwijderen
      // of na een andere aanmelding op dit toestel is ze echt weg.
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Type", "image/jpeg");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Disposition", "inline");
      res.end(beeld);
    } catch (err) {
      fout(res, err, "Kon de foto niet lezen.");
    }
  });

  app.post("/api/defecten/:id/foto", authenticate, async (req: AuthenticatedRequest, res) => {
    try {
      const gevonden = await zichtbareMelding(req);
      if (!gevonden) return res.status(404).json(NIET_GEVONDEN);
      const { defect, fotos: vorige } = gevonden;
      const als = voorwaarde(req);
      if (als && defect.status !== als.status) return behandeld(res, defect.status);
      if (!vorige) return nogNiet(res);
      const limiet = await defectFotoRateLimit.toets(req);
      if (!limiet.allowed) return defectFotoRateLimit.weiger(res, limiet.retryAfterSec);
      const beelden = leesBeelden(req.body);
      if ("fout" in beelden) return res.status(beelden.fout.status).json({ error: beelden.fout.error });

      // Eerst de rij, met de voorwaarde in dezelfde opdracht, dan pas de
      // bestanden. Omgekeerd zou een foto die een afhandeling kruist het
      // bestand van een gesloten melding overschrijven.
      const nieuw = [nieuweFoto(beelden.groot.length)];
      const bewaard = await zetDefectFotos(defect.id, nieuw, als);
      if (!bewaard) {
        const nu = await getDefectMetFotos(defect.id);
        return nu ? behandeld(res, nu.defect.status) : res.status(404).json(NIET_GEVONDEN);
      }
      try {
        await bewaarFotoBestanden(defect.id, beelden);
      } catch (err) {
        // De rij mag geen foto beloven die er niet is. Had de melding er al
        // een, dan blijft die staan (hoogstens is één van de twee maten al
        // vervangen, opnieuw sturen maakt ze weer gelijk); anders gaan ook de
        // halve bestanden weg. Lukt dat niet, dan vindt de opruiming ze.
        // Alles alleen als de rij nog van dit verzoek is: stuurde de melder
        // intussen opnieuw en lukte dat, dan horen rij en bestanden bij die
        // latere poging en blijft deze eraf.
        const teruggezet = await zetFotosTerug(defect.id, nieuw, vorige)
          .catch((terug) => { console.error("[defect-foto] rij niet teruggezet:", terug); return false; });
        if (teruggezet && vorige.length === 0) {
          await verwijderBijlageBestanden(DEFECT_FOTO_BUCKET, fotoPaden(defect.id)).catch((weg) => console.warn("[defect-foto] halve foto blijft tot vannacht:", weg?.message ?? weg));
        }
        throw err;
      }
      res.status(201).json({ foto: true });
    } catch (err) {
      fout(res, err, "Kon de foto niet bewaren.");
    }
  });

  app.delete("/api/defecten/:id/foto", authenticate, async (req: AuthenticatedRequest, res) => {
    try {
      const gevonden = await zichtbareMelding(req);
      if (!gevonden) return res.status(404).json(NIET_GEVONDEN);
      const { defect, fotos } = gevonden;
      const als = voorwaarde(req);
      if (als && defect.status !== als.status) return behandeld(res, defect.status);
      if (!fotos?.length) return res.status(404).json(GEEN_FOTO);
      // Eerst de rij: vanaf dan ziet niemand de foto nog. Lukt het wissen van
      // het bestand niet, dan ruimt de nachtelijke opruiming het op.
      const leeg = await zetDefectFotos(defect.id, [], als);
      if (!leeg) {
        const nu = await getDefectMetFotos(defect.id);
        return nu ? behandeld(res, nu.defect.status) : res.status(404).json(NIET_GEVONDEN);
      }
      try {
        await verwijderBijlageBestanden(DEFECT_FOTO_BUCKET, fotoPaden(defect.id));
      } catch (err: any) {
        console.warn("[defect-foto] bestand blijft tot de opruiming:", err?.message ?? err);
      }
      await logActivity(req, "system", "Foto bij defect verwijderd", `${voertuigNaam(defect)}: ${defect.omschrijving.slice(0, 100)}`);
      res.json({ foto: false });
    } catch (err) {
      fout(res, err, "Kon de foto niet verwijderen.");
    }
  });
}
