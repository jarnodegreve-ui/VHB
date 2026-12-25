import type { requireDb } from "../basis.js";

/** Zoveel id's gaan hoogstens in één `in.(...)`-filter (100 uuid's is ±4 kB querystring). */
export const IN_FILTER_MAX = 100;
export const inStukken = <T,>(lijst: readonly T[], grootte: number): T[][] =>
  Array.from({ length: Math.ceil(lijst.length / grootte) }, (_, i) => lijst.slice(i * grootte, (i + 1) * grootte));

/**
 * Rijen verwijderen op een sleutel, in stukken van IN_FILTER_MAX (01-10). De
 * replace-saves stuurden álle overtollige id's in één `in.(...)`, en dat
 * filter staat in de URL: een herstel dat een mislukte maandimport terugdraait
 * (±600 planning-id's van 40 tekens) strandde daarop, telkens opnieuw, met de
 * upsert al gedaan en de rest van het herstel niet. Serieel, zodat één
 * mislukt stuk de volgende tegenhoudt. `verfijn` zet een extra voorwaarde op
 * elk stuk (het alleenPending-pad van verlof en ruilen).
 */
export const verwijderInStukken = async (
  client: ReturnType<typeof requireDb>, tabel: string, kolom: string, waarden: readonly string[],
  verfijn?: (q: any) => any,
) => {
  for (const stuk of inStukken(waarden, IN_FILTER_MAX)) {
    let q: any = client.from(tabel).delete().in(kolom, stuk);
    if (verfijn) q = verfijn(q);
    const { error } = await q;
    if (error) throw error;
  }
};
