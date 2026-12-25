import { MAX_UPDATE_BIJLAGEN } from "../../../shared/schemas/update.js";
import { MAX_OMLEIDING_BIJLAGEN } from "../../../shared/schemas/diversion.js";
import { uploadMoment } from "../bijlagenActies.js";
import type { DiversionRecord } from "../types.js";

export const toPublicDiversion = (d: any): DiversionRecord => {
  const bijlagen = bijlagenUitKolom(d.bijlagen, MAX_OMLEIDING_BIJLAGEN);
  return {
    id: String(d.id),
    line: d.line ?? "",
    location: d.location ? String(d.location) : undefined,
    title: d.title ?? "",
    description: d.description ?? "",
    startDate: d.startDate ?? d.startdate ?? "",
    endDate: d.endDate ?? d.enddate ?? undefined,
    pdfUrl: d.pdfUrl ?? d.pdfurl ?? undefined,
    // Lege lijst niet meesturen: dan blijft het record (en de revisie) gelijk
    // aan vóór de migratie van 25-09.
    ...(bijlagen.length > 0 ? { bijlagen } : {}),
  };
};

/**
 * De PDF's van een omleiding zoals ze in Storage hangen. Vóór 25-09 hing er
 * hoogstens één, op `<id>.pdf`, met de kolom "pdfUrl" als marker. Zolang zo'n
 * rij geen `bijlagen` heeft, telt die PDF als slot 1 (`legacy`), zodat geen
 * enkele bestaande omleiding haar bijlage kwijtraakt bij de deploy. De eerste
 * upload of verwijdering op die omleiding schrijft de lijst en wist de marker.
 */
export const omleidingBijlagen = (d: { pdfUrl?: string | null; bijlagen?: unknown }): Array<{ slot: number; filename: string; sizeBytes?: number; uploadedAt?: string; legacy?: boolean }> => {
  const lijst = bijlagenUitKolom(d.bijlagen, MAX_OMLEIDING_BIJLAGEN);
  if (lijst.length > 0) return lijst;
  return d.pdfUrl ? [{ slot: 1, filename: LEGACY_OMLEIDING_PDF_NAAM, legacy: true }] : [];
};
/** Bestandsnaam van een PDF van vóór 25-09: die is nooit bewaard. */
export const LEGACY_OMLEIDING_PDF_NAAM = "omleiding.pdf";

/** De bijlage van een omleiding hoort altijd in onze eigen (privé) Storage-bucket
 *  te staan; op lezen wordt de URL toch vervangen door een verse signed URL uit
 *  `${id}.pdf`. Een planner die hier een vrije URL kon opslaan, kon collega's
 *  vanuit het portaal naar een externe pagina sturen — op iOS-standalone
 *  navigeert de "Bekijk PDF"-fallback zelfs het PWA-venster zelf. `data:`,
 *  `javascript:` en `blob:` worden client-side al geweigerd (isSafeDocumentUrl
 *  in src/lib/ui.ts); dit is de server-side helft daarvan. */
export const sanitizeDiversionPdfUrl = (value?: string | null): string | null => {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const storageHost = (() => {
    try {
      return new URL(process.env.SUPABASE_URL ?? "").host;
    } catch {
      return "";
    }
  })();
  // Zonder geconfigureerde SUPABASE_URL valt er niets te vergelijken — dan
  // liever de URL laten vallen dan een onbekende origin doorlaten.
  if (!storageHost) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    if (url.host !== storageHost) return null;
    return raw;
  } catch {
    return null;
  }
};

// LET OP: diversions heeft — anders dan de meeste tabellen — quoted
// camelCase-kolommen in productie ("startDate"/"endDate"/"pdfUrl", geverifieerd
// 2026-08-01). De mapper schreef lowercase en dat liet élke omleiding-save
// falen met 42703. mapCoordinates wordt NIET geschreven en ook niet gelezen:
// de kolom bestaat live niet (api/_lib/schemaProbes.ts), het beheer-formulier
// heeft er geen veld voor en toPublicDiversion kent het veld niet meer.
// `bijlagen` staat hier bewust niet bij: die kolom schrijven alleen
// zetDiversionBijlagen en de bijlage-routes (Storage is de bron).
export const toDatabaseDiversion = (d: DiversionRecord) => ({
  id: String(d.id),
  line: d.line,
  // location: supabase/2026-09-10_diversions_location.sql. Zolang die migratie
  // niet gedraaid is, valt saveDiversionsData terug op een upsert zónder deze
  // kolom (zie zonderLocation daar), zodat het beheer niet met 42703 breekt.
  location: d.location?.trim() || null,
  title: d.title,
  description: d.description,
  startDate: d.startDate,
  endDate: d.endDate || null,
  pdfUrl: sanitizeDiversionPdfUrl(d.pdfUrl),
});

/** Bijlagenlijst uit een kolom `bijlagen` (jsonb; updates en omleidingen),
 *  opgeschoond en op slot gesorteerd. `max` is het hoogste slot dat telt.
 *  Onbekende vormen leveren een lege lijst: de bijlage is een extra, nooit
 *  een reden om het record zelf te laten vallen. `uploadedAt` (29-09) gaat
 *  alleen mee als het een leesbaar tijdstip is; een element van daarvoor heeft
 *  er geen en blijft zonder (zie uploadMoment in _lib/bijlagenActies.ts). */
export const bijlagenUitKolom = (waarde: any, max: number = MAX_UPDATE_BIJLAGEN): Array<{ slot: number; filename: string; sizeBytes?: number; uploadedAt?: string }> => {
  if (!Array.isArray(waarde)) return [];
  return waarde
    .map((b: any) => {
      const uploadedAt = uploadMoment(b?.uploadedAt);
      return {
        slot: Number(b?.slot),
        filename: String(b?.filename || ""),
        ...(Number.isFinite(Number(b?.sizeBytes)) ? { sizeBytes: Number(b.sizeBytes) } : {}),
        ...(uploadedAt ? { uploadedAt } : {}),
      };
    })
    .filter((b) => Number.isInteger(b.slot) && b.slot >= 1 && b.slot <= max && b.filename)
    .sort((a, b) => a.slot - b.slot);
};

export const toPublicUpdate = (update: any) => {
  const bijlagen = bijlagenUitKolom(update.bijlagen);
  return {
    id: String(update.id),
    date: String(update.date || ""),
    title: update.title || "",
    category: update.category || "algemeen",
    content: update.content || "",
    isUrgent: Boolean(update.isUrgent ?? update.isurgent),
    // Lege lijst niet meesturen: dan blijft het antwoord (en de
    // collectie-revisie) gelijk aan vóór de migratie.
    ...(bijlagen.length > 0 ? { bijlagen } : {}),
    ...(update.bijlagen_tonen ?? update.bijlagenTonen ? { bijlagenTonen: true } : {}),
  };
};

export const toDatabaseUpdate = (update: any) => ({
  id: String(update.id),
  date: String(update.date || ""),
  title: update.title || "",
  category: update.category || "algemeen",
  content: update.content || "",
  isurgent: Boolean(update.isUrgent),
});
