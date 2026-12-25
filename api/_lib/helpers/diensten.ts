import { variantenSchoon } from "../../../shared/dagtype.js";

export const toPublicService = (s: any) => ({
  id: String(s.id),
  serviceNumber: String(s.serviceNumber ?? s.servicenumber ?? ''),
  startTime: String(s.startTime ?? s.starttime ?? ''),
  endTime: String(s.endTime ?? s.endtime ?? ''),
  startTime2: s.startTime2 ?? s.starttime2 ?? undefined,
  endTime2: s.endTime2 ?? s.endtime2 ?? undefined,
  startTime3: s.startTime3 ?? s.starttime3 ?? undefined,
  endTime3: s.endTime3 ?? s.endtime3 ?? undefined,
  // Loopnummers MOETEN hier mee: deze mapper zit tussen de database en zowel
  // de API-respons als de planning-import. Ontbraken ze, dan kwam er nooit
  // een loopnummer op een planning-rij terecht — en wiste elk opslaan vanuit
  // het beheerscherm ze bovendien uit de database (zie toDatabaseService).
  loopnr: s.loopnr ?? undefined,
  loopnr2: s.loopnr2 ?? undefined,
  loopnr3: s.loopnr3 ?? undefined,
  // Versie van de dienstregeling (08-10); de opslaglaag schrijft de kolom,
  // toDatabaseService niet (tot de migratie gedraaid is, kent de tabel ze niet).
  dienstregelingId: s.dienstregelingId ?? s.dienstregelingid ?? undefined,
  // Afwijkende tijden per dagtype (10-10): genormaliseerd, zodat API, back-up
  // en vergelijking dezelfde vorm zien; de opslaglaag schrijft de kolom.
  varianten: variantenSchoon(s.varianten),
});

// Supabase heeft de services-tabel met *quoted camelCase* kolommen aangemaakt
// (via de Table Editor). Onquoted SQL-identifiers worden gevouwen naar lowercase,
// dus we moeten hier camelCase keys schrijven — anders krijg je
// `column "servicenumber" does not exist`.
export const toDatabaseService = (s: any) => ({
  id: String(s.id),
  serviceNumber: String(s.serviceNumber ?? s.servicenumber ?? ''),
  startTime: String(s.startTime ?? s.starttime ?? ''),
  endTime: String(s.endTime ?? s.endtime ?? ''),
  startTime2: s.startTime2 ?? s.starttime2 ?? null,
  endTime2: s.endTime2 ?? s.endtime2 ?? null,
  startTime3: s.startTime3 ?? s.starttime3 ?? null,
  endTime3: s.endTime3 ?? s.endtime3 ?? null,
  loopnr: s.loopnr ?? null,
  loopnr2: s.loopnr2 ?? null,
  loopnr3: s.loopnr3 ?? null,
});
