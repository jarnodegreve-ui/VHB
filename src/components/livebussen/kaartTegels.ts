import { KAART_DIENST } from './kaartBron';

/** Zo lang mag de kaartdienst over een eerste antwoord doen. */
export const WACHT_MS = 6000;

/** Haalt iets op. Geen antwoord op tijd of een foutcode is een fout. De tekenaar
 *  kijkt daar zelf niet naar: die tekent dan stil een leeg vlak. */
async function haal(url: string, stop?: AbortSignal): Promise<Response> {
  const rem = new AbortController();
  stop?.addEventListener('abort', () => rem.abort(stop.reason), { once: true });
  const klok = setTimeout(() => rem.abort(), WACHT_MS);
  try {
    const antwoord = await fetch(url, { signal: rem.signal });
    if (!antwoord.ok) throw new Error(`Kaartdienst antwoordt ${antwoord.status}`);
    return antwoord;
  } finally {
    clearTimeout(klok);
  }
}

/** Het adres van de tegels van deze week. Daar zit een versie in die elke week
 *  verandert, dus het staat nooit vast in de code. */
export async function zoekAdres(stop: AbortSignal): Promise<string> {
  const inhoud = await (await haal(`${KAART_DIENST}/planet`, stop)).json() as { tiles?: unknown[] } | null;
  const adres = inhoud?.tiles?.[0];
  if (typeof adres !== 'string' || !adres.startsWith(`${KAART_DIENST}/`) || !/\{z\}\/\{x\}\/\{y\}/.test(adres)) throw new Error('Kaartdienst geeft geen adres');
  return adres;
}

/**
 * De tegels voor de tekenaar. Mislukt het hele eerste beeld, dan komt
 * `opMislukt` één keer. Is er ooit een tegel gelukt, dan nooit meer: een kaart
 * die er staat wisselt niet omdat het bereik even wegvalt.
 */
export function tegelBron(adres: string, opMislukt: () => void) {
  let gelukt = false;
  let gemeld = false;
  let onderweg = 0;
  let mislukt = 0;
  return {
    async getZxy(z: number, x: number, y: number, stop?: AbortSignal): Promise<{ data: ArrayBuffer }> {
      onderweg += 1;
      try {
        const data = await (await haal(adres.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)), stop)).arrayBuffer();
        gelukt = true;
        return { data };
      } catch (fout) {
        // Door het zoomen niet meer nodig: dat zegt niets over de dienst.
        if (!stop?.aborted) mislukt += 1;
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
