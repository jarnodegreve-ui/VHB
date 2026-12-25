// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

/**
 * Twee beschermingen van het portaal zonder bereik, op de echte public/sw.js met een nep-opslag:
 * de vorige versie gaat pas weg als de nieuwe er volledig is, en een pagina komt nooit in de
 * opslag onder de naam van een onderdeel.
 */
const OORSPRONG = 'https://vhb.test';
type NepEvent = { waitUntil: (p: Promise<unknown>) => void; request?: unknown; respondWith?: (p: Promise<Response>) => void };

function start(inhoud: Record<string, string[]>, netwerk: (pad: string) => Response = () => new Response('')) {
  const opslag = new Map(Object.entries(inhoud).map(([naam, paden]) => [naam, new Map(paden.map((pad) => [pad, new Response(`bewaard:${pad}`)]))]));
  const sleutel = (req: { url: string } | string) => (typeof req === 'string' ? req : new URL(req.url).pathname);
  const caches = {
    open: async (naam: string) => {
      if (!opslag.has(naam)) opslag.set(naam, new Map());
      const cache = opslag.get(naam)!;
      return { match: async (req: { url: string } | string) => cache.get(sleutel(req))?.clone(), put: async (req: { url: string } | string, res: Response) => { cache.set(sleutel(req), res.clone()); } };
    },
    match: async (req: { url: string } | string) => [...opslag.values()].map((cache) => cache.get(sleutel(req))).find(Boolean)?.clone(),
    keys: async () => [...opslag.keys()],
    delete: async (naam: string) => opslag.delete(naam),
  };
  const fetch = vi.fn(async (req: { url: string }) => netwerk(new URL(req.url).pathname));
  const luisteraars = new Map<string, (event: NepEvent) => void>();
  const self: Record<string, unknown> = {
    location: { origin: OORSPRONG }, clients: { claim: async () => {} },
    addEventListener: (naam: string, luister: (event: NepEvent) => void) => luisteraars.set(naam, luister),
  };
  const bron = (bestand: string) => readFileSync(resolve(__dirname, '../../public', bestand), 'utf8');
  // Zoals importScripts dat doet: de twee hulpbestanden eerst, dan de service worker zelf.
  for (const bestand of ['sw-ritbladen.js', 'sw-bijlagen.js']) new Function('self', bron(bestand))(self);
  new Function('self', 'importScripts', 'caches', 'fetch', bron('sw.js'))(self, () => {}, caches, fetch);

  return {
    fetch,
    namen: () => [...opslag.keys()].sort(),
    paden: (naam: string) => [...(opslag.get(naam)?.keys() ?? [])],
    activeer: async () => {
      let klaar: Promise<unknown> = Promise.resolve();
      luisteraars.get('activate')!({ waitUntil: (p) => { klaar = p; } });
      await klaar;
    },
    haal: async (pad: string) => {
      let antwoord: Promise<Response> | undefined;
      const request = { url: OORSPRONG + pad, method: 'GET', mode: 'cors', headers: new Headers() };
      luisteraars.get('fetch')!({ request, waitUntil: () => {}, respondWith: (p) => { antwoord = p; } });
      const res = await antwoord!;
      await new Promise((klaar) => setTimeout(klaar, 0));
      return res;
    },
  };
}
/** De naam van de opslag van deze versie, zoals ze in public/sw.js staat. */
const NIEUW = /const CACHE_NAME = '([^']+)'/.exec(readFileSync(resolve(__dirname, '../../public/sw.js'), 'utf8'))![1];
/** Een antwoord van de eigen site: `type` is in een browser dan 'basic'. */
const antwoord = (inhoud: string, soort: string, status = 200) => Object.defineProperty(new Response(inhoud, { status, headers: { 'content-type': soort } }), 'type', { value: 'basic' });

describe('een nieuwe versie van het portaal neemt over', () => {
  const OUD = { 'vhb-portaal-oud': ['/', '/assets/index-OUD.js'], 'vhb-ritbladen': ['/api/planning'], 'vhb-bijlagen-v1': ['/plan.pdf'] };

  it('houdt de vorige versie zolang de nieuwe er niet volledig is', async () => {
    const sw = start(OUD);
    await sw.activeer();
    expect(sw.namen()).toEqual(expect.arrayContaining(Object.keys(OUD)));
    expect(sw.paden('vhb-portaal-oud')).toEqual(['/', '/assets/index-OUD.js']);
  });

  it('ruimt de vorige versie op zodra de nieuwe er is, en laat ritbladen en bijlagen staan', async () => {
    const sw = start({ ...OUD, [NIEUW]: ['/', '/assets/index-NIEUW.js'] });
    await sw.activeer();
    expect(sw.namen()).toEqual([NIEUW, 'vhb-bijlagen-v1', 'vhb-ritbladen'].sort());
  });
});

describe('een onderdeel van het portaal ophalen', () => {
  it('bewaart een onderdeel, en haalt het de volgende keer uit de opslag', async () => {
    const sw = start({}, (pad) => antwoord(`vers:${pad}`, 'text/javascript'));
    expect(await (await sw.haal('/assets/Scherm-A.js')).text()).toBe('vers:/assets/Scherm-A.js');
    expect(sw.paden(NIEUW)).toEqual(['/assets/Scherm-A.js']);
    expect(await (await sw.haal('/assets/Scherm-A.js')).text()).toBe('vers:/assets/Scherm-A.js');
    expect(sw.fetch).toHaveBeenCalledTimes(1);
  });

  it('bewaart geen pagina onder de naam van een onderdeel', async () => {
    const sw = start({}, () => antwoord('<!doctype html>', 'text/html; charset=utf-8'));
    expect(await (await sw.haal('/assets/Scherm-B.js')).text()).toBe('<!doctype html>');
    expect(sw.paden(NIEUW)).toEqual([]);
  });

  it('bewaart geen antwoord met een fout, en vraagt het onderdeel de volgende keer opnieuw', async () => {
    let gevonden = false;
    const sw = start({}, () => (gevonden ? antwoord('vers', 'text/javascript') : antwoord('niet gevonden', 'text/plain', 404)));
    expect((await sw.haal('/assets/Scherm-C.js')).status).toBe(404);
    expect(sw.paden(NIEUW)).toEqual([]);
    gevonden = true;
    expect(await (await sw.haal('/assets/Scherm-C.js')).text()).toBe('vers');
  });
});
