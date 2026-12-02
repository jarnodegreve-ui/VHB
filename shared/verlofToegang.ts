/**
 * Verlof dicht voor chauffeurs en techniekers (02-12, vraag Jarno): zolang
 * de beheerder nog aan het verlof werkt, zien zij op het verlofscherm alleen
 * een melding en kunnen ze niets aanvragen, intrekken of inkijken. Eén
 * app_settings-sleutel, geen migratie. Ontbreekt de sleutel, dan staat het
 * verlof open: zo blijven staging, een verse omgeving en de proeven werken
 * zoals altijd, en gaat productie pas dicht als de beheerder dat zelf doet.
 *
 * Zod-vrij: het profiel (/api/me) en het verlofscherm lezen dit zonder
 * schema; het schema van de PUT-body staat in shared/schemas/verlofToegang.ts.
 */
export const VERLOF_TOEGANG_KEY = 'verlof_toegang';

export type VerlofToegang = {
  /** Dicht = wie geen planner of admin is, ziet alleen de melding. */
  dicht: boolean;
};

export const VERLOF_OPEN: VerlofToegang = { dicht: false };

/** Onbekende invoer (jsonb uit de database, API-antwoord) → de toegang.
 *  Alles behalve een uitdrukkelijk `dicht: true` is open. */
export function parseVerlofToegang(waarde: unknown): VerlofToegang {
  if (!waarde || typeof waarde !== 'object' || Array.isArray(waarde)) return VERLOF_OPEN;
  return { dicht: (waarde as Record<string, unknown>).dicht === true };
}

/**
 * Het eigen profiel (/api/me) draagt `verlofDicht: true` zolang het dicht
 * staat, en het veld ontbreekt als het open is. Zo kent het verlofscherm de
 * stand bij zijn eerste beeld. Bewust geen veld op het type `User`: dat type
 * is het opgeslagen gebruikersrecord (src/sharedTypes.test.ts houdt het gelijk
 * aan de server en aan het schema), dit is een stand van het portaal.
 */
export const profielZegtVerlofDicht = (profiel: unknown): boolean =>
  !!profiel && typeof profiel === 'object' && (profiel as Record<string, unknown>).verlofDicht === true;

/** De melding op het dichte verlofscherm (tekst Jarno 02-12), in twee delen:
 *  de kop en wat de chauffeur intussen doet. */
export const VERLOF_DICHT_TITEL = 'Verlof aanvragen via het portaal is tijdelijk niet beschikbaar';
export const VERLOF_DICHT_UITLEG = 'Vraag je verlof voorlopig aan op papier.';

/** Wat de server antwoordt (403) op een aanvraag, een intrekking, de
 *  bezetting of de limieten van wie geen staf is zolang het dicht staat. */
export const VERLOF_DICHT_CODE = 'verlof_dicht';
export const VERLOF_DICHT_FOUT = {
  error: `${VERLOF_DICHT_TITEL}. ${VERLOF_DICHT_UITLEG}`,
  code: VERLOF_DICHT_CODE,
} as const;
