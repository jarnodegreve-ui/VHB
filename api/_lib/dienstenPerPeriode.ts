import type express from "express";
import { dagVoor, versieVoorDatum } from "../../shared/dienstregeling.js";
import { ISO_DAY_RE } from "./collectie.js";
import { getServicesPerVersie } from "./storage.js";

/**
 * `GET /api/services?van=<dag>&tot=<dag>`: welke diensten gelden er op elke dag van die periode? Voor een scherm dat dagen van meer
 * dan één dienstregeling naast elkaar toont (Planningsoverzicht, 26-12). Het antwoord verdeelt de dagen in aansluitende stukken, elk
 * met zijn diensten, zodat het scherm alleen opzoekt in welk stuk een dag valt: de regel zelf (versieVoorDatum) blijft hier.
 * Zonder versienummer in de kop: dit is geen lijst om te bewaren.
 */
export const dienstenPerPeriode = async (req: express.Request, res: express.Response) => {
  const { van, tot } = req.query;
  if (typeof van !== "string" || typeof tot !== "string" || !ISO_DAY_RE.test(van) || !ISO_DAY_RE.test(tot) || van > tot) {
    return res.status(400).json({ error: "Geef een geldige eerste en laatste dag." });
  }
  const { versies, services } = await getServicesPerVersie();
  const starts = [van, ...new Set(versies.map((versie) => versie.geldigVanaf).filter((dag) => dag > van && dag <= tot))].sort();
  return res.json({
    periodes: starts.map((start, i) => ({
      van: start,
      tot: i + 1 < starts.length ? dagVoor(starts[i + 1]) : tot,
      services: versieVoorDatum(versies, start)?.services ?? services,
    })),
  });
};
