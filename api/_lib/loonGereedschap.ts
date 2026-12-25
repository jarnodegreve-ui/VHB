import type express from "express";
import { isMissingTableError } from "./deviceGate.js";
import { isIsoDag } from "../../shared/rapporten/periode.js";
import { LOON_MIGRATIE } from "./loonStorage.js";

// Gereedschap van de stukken van loonRoutes.ts: de foutantwoorden (alle vier)
// en de controle op een dag of een maand in het adres (dagafsluiting en export).

const migratieOntbreekt = (res: express.Response) =>
  res.status(503).json({ error: `De loon-tabellen bestaan nog niet: draai ${LOON_MIGRATIE} in de SQL Editor.` });

export const fout = (res: express.Response, err: unknown, tekst: string) => {
  if (isMissingTableError(err)) return migratieOntbreekt(res);
  console.error(tekst, err);
  return res.status(500).json({ error: tekst });
};

const ISO_DAG = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MAAND = /^\d{4}-\d{2}$/;
// Een echte kalenderdag, niet alleen het patroon: 2026-02-30 kwam door de
// regex en opende een dag die niet bestaat (beveiligingstest 07-11, keuze 6).
// Zelfde regel als verlof, vervaldata en de ziekmelding.
export const geldigeDag = (datum: string) => ISO_DAG.test(datum) && isIsoDag(datum);
export const geldigeMaand = (maand: string) => ISO_MAAND.test(maand) && Number(maand.slice(5)) >= 1 && Number(maand.slice(5)) <= 12;
export const ONGELDIGE_DAG = "Geef een geldige datum (YYYY-MM-DD).";
export const maandVan = (datum: string) => datum.slice(0, 7);
export const laatsteDagVan = (maand: string) => {
  const [j, m] = maand.split("-").map(Number);
  return `${maand}-${String(new Date(Date.UTC(j, m, 0)).getUTCDate()).padStart(2, "0")}`;
};
