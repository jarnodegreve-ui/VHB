import { KAART_DIENST } from './kaartBron';

/** Zo lang mag de kaartdienst over een eerste antwoord doen. */
export const WACHT_MS = 6000;
/** En zo lang over de inhoud: traag bereik is geen dienst die wegvalt. */
export const INHOUD_MS = 20_000;

/** Haalt iets op. Geen antwoord op tijd of een foutcode is een fout. De tekenaar
 *  kijkt daar zelf niet naar: die tekent dan stil een leeg vlak. */
async function haal<T>(url: string, lees: (antwoord: Response) => Promise<T>, stop?: AbortSignal): Promise<T> {
  const rem = new AbortController();
  stop?.addEventListener('abort', () => rem.abort(stop.reason), { once: true });
  let klok = setTimeout(() => rem.abort(), WACHT_MS);
  try {
    const antwoord = await fetch(url, { signal: rem.signal });
    if (!antwoord.ok) throw new Error(`Kaartdienst antwoordt ${antwoord.status}`);
    if (antwoord.headers.get('content-type')?.startsWith('text/html')) throw new Error('Kaartdienst antwoordt met een webpagina');
    clearTimeout(klok);
    klok = setTimeout(() => rem.abort(), INHOUD_MS);
    return await lees(antwoord);
  } finally {
    clearTimeout(klok);
  }
}

/** Het adres van de tegels van deze week. Daar zit een versie in die elke week
 *  verandert, dus het staat nooit vast in de code. */
export async function zoekAdres(stop: AbortSignal): Promise<string> {
  const inhoud = await haal(`${KAART_DIENST}/planet`, (r) => r.json() as Promise<{ tiles?: unknown[] } | null>, stop);
  const adres = inhoud?.tiles?.[0];
  if (typeof adres !== 'string' || !adres.startsWith(`${KAART_DIENST}/`) || !/\{z\}\/\{x\}\/\{y\}/.test(adres)) throw new Error('Kaartdienst geeft geen adres');
  return adres;
}

/** Dieper gaan de gegevens niet: dichterbij tekent de kaart dezelfde tegel groter. */
export const DIEPST = 14;

/**
 * De tegels voor de tekenaar. Mislukt het hele eerste beeld, dan komt
 * `opMislukt` één keer. Is er ooit een tegel gelukt, dan nooit meer: een kaart
 * die er staat wisselt niet omdat het bereik even wegvalt. `mist` zegt van
 * een vak op het scherm of zijn tegel mislukte, dan kan de kaart ze later
 * opnieuw vragen.
 */
export function tegelBron(adres: string, opMislukt: () => void) {
  let gelukt = false;
  let gemeld = false;
  let onderweg = 0;
  let mislukt = 0;
  const gemist = new Set<string>();
  return {
    /** Eén tegel dekt vier vakken op het scherm, en onder de diepste nog meer. */
    mist({ z, x, y }: { z: number; x: number; y: number }): boolean {
      const hoger = Math.max(1, z - DIEPST);
      return gemist.has(`${z - hoger}/${x >> hoger}/${y >> hoger}`);
    },
    async getZxy(z: number, x: number, y: number, stop?: AbortSignal): Promise<{ data: ArrayBuffer }> {
      onderweg += 1;
      const tegel = `${z}/${x}/${y}`;
      try {
        const data = await haal(adres.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)), (r) => r.arrayBuffer(), stop);
        gelukt = true;
        gemist.delete(tegel);
        return { data };
      } catch (fout) {
        // Door het zoomen niet meer nodig: dat zegt niets over de dienst.
        if (!stop?.aborted) {
          mislukt += 1;
          gemist.add(tegel);
        }
        throw fout;
      } finally {
        onderweg -= 1;
        if (!gelukt && !gemeld && mislukt > 0 && onderweg === 0) {
          gemeld = true;
          opMislukt();
        }
      }
    },
  };
}
