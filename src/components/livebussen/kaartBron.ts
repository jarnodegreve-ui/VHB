/**
 * Waar de kaart vandaan komt, op één plek. Wijzigt het adres, pas dan ook
 * `img-src` in vercel.json aan (src/csp.test.ts faalt anders).
 *
 * De naam van de bron staat altijd in beeld met een link: dat is de voorwaarde
 * om de kaart te gebruiken. Tegels halen we alleen op voor wat iemand bekijkt,
 * nooit vooraf en nooit via onze eigen server.
 */
export const KAART_TEGELS = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const KAART_BRON = { tekst: '© OpenStreetMap-bijdragers', link: 'https://www.openstreetmap.org/copyright' };
