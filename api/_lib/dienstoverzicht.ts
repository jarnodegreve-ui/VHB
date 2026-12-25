import type express from "express";
import { COLLECTION_REVISION_HEADER, revisionOf } from "./collectie.js";
import { DienstregelingOnbekend, getServicesData } from "./storage.js";

/** `?versie=<id>` op /api/services: de gevraagde dienstregelingversie, of undefined (vandaag). */
export const versieUitQuery = (req: express.Request): string | undefined => String(req.query.versie ?? "").trim() || undefined;

// `?versie=<id>`: het dienstoverzicht van die dienstregelingversie (08-10);
// zonder parameter de versie die vandaag geldt, zoals elk ander scherm ze ziet.
export const dienstoverzichtLezen: express.RequestHandler = async (req, res) => {
  try {
    const data = await getServicesData({ versieId: versieUitQuery(req) });
    res.setHeader(COLLECTION_REVISION_HEADER, revisionOf(data));
    res.json(data);
  } catch (err) {
    if (err instanceof DienstregelingOnbekend) return res.status(404).json({ error: "Deze versie van de dienstregeling bestaat niet (meer)." });
    console.error("Error reading services data:", err);
    res.status(500).json({ error: "Gegevens laden is mislukt." });
  }
};
