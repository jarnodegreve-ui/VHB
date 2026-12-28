/**
 * Waar de kaart vandaan komt, op één plek. Wijzigt een adres, pas dan ook
 * vercel.json aan (src/csp.test.ts faalt anders): de kaart in kleur haalt
 * gegevens op (`connect-src`), de uitwijkkaart beelden (`img-src`).
 *
 * De namen van de bronnen staan altijd in beeld met een link: dat is de
 * voorwaarde om de kaart te gebruiken. Een kaartdienst krijgt van ons alleen
 * welk stuk kaart iemand bekijkt, nooit een bus, dienst, loop of naam. Nooit
 * vooraf ophalen en nooit via onze eigen server.
 */
export const KAART_DIENST = 'https://tiles.openfreemap.org';
/** Komt er alleen onder als de kaart in kleur niet lukt. */
export const KAART_UITWIJK = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

/** Welke kaart er echt staat. */
export type KaartSoort = 'kleur' | 'uitwijk';
/** `breed`: niet verplicht, dus alleen waar er plaats voor is. */
type Bron = { tekst: string; link: string; breed?: true };
const OSM: Bron = { tekst: '© OpenStreetMap-bijdragers', link: 'https://www.openstreetmap.org/copyright' };
export const KAART_BRONNEN: Record<KaartSoort, readonly Bron[]> = {
  kleur: [{ tekst: 'OpenFreeMap', link: 'https://openfreemap.org', breed: true }, { tekst: '© OpenMapTiles', link: 'https://www.openmaptiles.org/' }, OSM],
  uitwijk: [OSM],
};
