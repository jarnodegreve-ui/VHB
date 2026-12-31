import { DEFECT_CONCEPT_KEY } from './afmelden';

/**
 * De tekst van een melding op het toestel bewaren vóór de camera opent (30-12).
 * Een iPhone kan de app wegzetten terwijl de camera open is; komt iemand terug,
 * dan begint de app opnieuw en was alles wat er getypt stond weg.
 *
 * In localStorage en niet in sessionStorage: een app op het beginscherm die iOS
 * afsluit, begint met een lege sessie. Er staat er hoogstens één, met de naam
 * van de eigenaar erin (het gebruikers-id): iemand anders krijgt hem nooit te
 * zien, en elke afmelding of wissel van gebruiker wist hem (wisPriveCaches in
 * afmelden.ts). De foto zelf bewaren we nooit op het toestel.
 */
export type DefectConcept = { vehicleId: string; werktype: string; omschrijving: string };

/** Ouder dan dit gaat niet meer over de bus van daarnet. */
export const CONCEPT_MAX_MS = 24 * 60 * 60 * 1000;

export const wisConcept = (): void => {
  try { window.localStorage.removeItem(DEFECT_CONCEPT_KEY); } catch { /* opslag geblokkeerd: er staat ook niets */ }
};

export const bewaarConcept = (wie: string, concept: DefectConcept): void => {
  // Niets getypt = niets om terug te zetten.
  if (!concept.omschrijving.trim()) return wisConcept();
  try { window.localStorage.setItem(DEFECT_CONCEPT_KEY, JSON.stringify({ ...concept, wie, op: Date.now() })); } catch { /* vol of geblokkeerd: dan is er geen vangnet */ }
};

/** Null = niets bewaard, van iemand anders of te oud. Dan gaat het ook meteen weg. */
export const leesConcept = (wie: string): DefectConcept | null => {
  try {
    const c = JSON.parse(window.localStorage.getItem(DEFECT_CONCEPT_KEY) ?? 'null');
    const leeftijd = Date.now() - c?.op;
    if (c?.wie === wie && leeftijd >= 0 && leeftijd < CONCEPT_MAX_MS && [c.vehicleId, c.werktype, c.omschrijving].every((v) => typeof v === 'string')) {
      return { vehicleId: c.vehicleId, werktype: c.werktype, omschrijving: c.omschrijving };
    }
  } catch { /* onleesbaar: weg ermee */ }
  wisConcept();
  return null;
};
