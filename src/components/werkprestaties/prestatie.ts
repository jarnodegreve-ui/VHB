import { type Werkprestatie, type WerkprestatieBody } from '../../lib/techniek';

/** ISO-dag n dagen verder (negatief = terug). */
const schuifDag = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** De prestatie terug als body, om hem na een undo opnieuw aan te maken. */
const prestatieBody = (w: Werkprestatie): WerkprestatieBody => ({
  datum: w.datum, vehicleId: w.vehicleId ?? null, werkcode: w.werkcode, omschrijving: w.omschrijving,
  beginTijd: w.beginTijd ?? null, eindeTijd: w.eindeTijd ?? null, werkuren: w.werkuren,
  kmstand: w.kmstand ?? null, defectId: w.defectId ?? null, mecanicienId: w.mecanicienId,
});

/** Chronologisch binnen een dag: begintijd eerst, anders volgorde van registreren. */
const opTijd = (a: Werkprestatie, b: Werkprestatie) =>
  (a.beginTijd ?? '99:99').localeCompare(b.beginTijd ?? '99:99') || (a.createdAt ?? '').localeCompare(b.createdAt ?? '');

/**
 * Waar een nieuwe taak begint: het einde van de laatste taak van die dag van
 * dezelfde technieker, in de volgorde van de lijst (opTijd). Taken zonder
 * eindtijd tellen niet mee; is er geen enkele met een eindtijd, dan blijft
 * Begin leeg zoals vroeger.
 */
export const beginNaLaatsteTaak = (rijen: Werkprestatie[], datum: string, mecanicienId: string): string => {
  const metEinde = rijen.filter((w) => w.datum === datum && String(w.mecanicienId) === mecanicienId && w.eindeTijd).sort(opTijd);
  return metEinde[metEinde.length - 1]?.eindeTijd ?? '';
};

export { schuifDag, prestatieBody, opTijd };
