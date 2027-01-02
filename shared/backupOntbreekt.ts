/**
 * De kop waarmee `GET /api/backup` zegt welke delen niet gelezen konden worden,
 * in gewone woorden. Het bestand zelf is te groot om er in de browser nog eens
 * in te kijken. Een lege lijst betekent "alles zit erin". Ontbreekt de kop of is
 * hij niet te lezen, dan weten we het niet, en dat is iets anders: null.
 */
export const BACKUP_ONTBREEKT_KOP = 'X-Backup-Ontbreekt';

// Een kop kan geen accenten of leestekens van buiten ASCII dragen, een naam wel.
export const schrijfOntbreekt = (namen: readonly string[]): string => encodeURIComponent(JSON.stringify(namen));

export function leesOntbreekt(kop: string | null): string[] | null {
  if (!kop) return null;
  try {
    const namen: unknown = JSON.parse(decodeURIComponent(kop));
    return Array.isArray(namen) && namen.every((naam) => typeof naam === 'string' && naam !== '') ? namen : null;
  } catch {
    return null;
  }
}
