/**
 * Hoeveel meldingen GET /api/meldingen hoogstens teruggeeft (de nieuwste
 * eerst). "Alles wissen" in de app wist wat in die lijst staat; staat ze op
 * deze grens, dan zegt de vraag dat er oudere kunnen volgen.
 *
 * Een eigen bestand en bewust niet in shared/meldingSoorten.ts: dat laden de
 * startschermen mee, en de opwarmbundel van de staf heeft geen ruimte over.
 */
export const MELDINGEN_IN_LIJST = 100;
