// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

/**
 * Precache van een nieuwe SW-versie (ronde 3, 19-09): gehashte assets waarvan
 * de bestandsnaam ongewijzigd is, komen uit de oude cache i.p.v. het netwerk.
 * Draait de échte install-handler van public/sw.js met een nep-Cache Storage
 * (meerdere caches, `caches.match` zoekt over allemaal) en een nep-netwerk.
 */
const OUD = 'vhb-portaal-oud';
const js = (body: string) => new Response(body, { headers: { 'content-type': 'text/javascript' } });
const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });

const SHELL = `<!doctype html><script type="module" src="/assets/index-NIEUW123.js"></script>
<link rel="modulepreload" href="/assets/react-vendor-AAAA1111.js">
<link rel="modulepreload" href="/assets/ui-vendor-BBBB2222.js">
<link rel="stylesheet" href="/assets/index-CCCC3333.css">`;

function installeer(oudeCache: Record<string, Response>, netwerk: (pad: string) => Response | Promise<Response>, lijst: string[] = []) {
  const opslag = new Map<string, Map<string, Response>>([[OUD, new Map(Object.entries(oudeCache))]]);
  const sleutel = (req: Request | string) => (typeof req === 'string' ? req : new URL(req.url).pathname);
  const open = async (naam: string) => {
    if (!opslag.has(naam)) opslag.set(naam, new Map());
    const inhoud = opslag.get(naam)!;
    return {
      match: async (req: Request | string) => inhoud.get(sleutel(req))?.clone(),
      put: async (req: Request | string, res: Response) => { inhoud.set(sleutel(req), res.clone()); },
    };
  };
  const caches = {
    open,
    match: async (req: Request | string) => {
      for (const inhoud of opslag.values()) {
        const hit = inhoud.get(sleutel(req));
        if (hit) return hit.clone();
      }
      return undefined;
    },
    keys: async () => [...opslag.keys()],
    delete: async (naam: string) => opslag.delete(naam),
  };
  const opgehaald: string[] = [];
  const fetch = vi.fn(async (req: Request | string) => {
    const pad = typeof req === 'string' ? req : new URL(req.url, 'https://vhb.test').pathname;
    opgehaald.push(pad);
    return netwerk(pad);
  });
  type InstallEvent = { waitUntil: (p: Promise<unknown>) => void; request?: unknown; respondWith?: (p: Promise<Response>) => void };
  const handlers = new Map<string, (event: InstallEvent) => void>();
  const self: Record<string, unknown> = {
    location: { origin: 'https://vhb.test' }, clients: { claim: async () => {} },
    addEventListener: (naam: string, handler: (event: InstallEvent) => void) => handlers.set(naam, handler),
  };
  const helpers = readFileSync(resolve(__dirname, '../../public/sw-ritbladen.js'), 'utf8');
  const bijlagen = readFileSync(resolve(__dirname, '../../public/sw-bijlagen.js'), 'utf8');
  // De bouw stempelt de lijst met schermen die mee klaargezet worden (vite.config.ts).
  const bron = readFileSync(resolve(__dirname, '../../public/sw.js'), 'utf8').replaceAll('__VHB_PRECACHE_EXTRA__', lijst.join(','));
  // Request met een relatief pad bestaat in node niet: een minimale stand-in.
  class NepRequest { url: string; constructor(pad: string) { this.url = new URL(pad, 'https://vhb.test').href; } }
  new Function('self', helpers)(self);
  new Function('self', bijlagen)(self);
  new Function('self', 'importScripts', 'caches', 'fetch', 'Request', bron)(self, () => {}, caches, fetch, NepRequest);
  let klaar: Promise<unknown> = Promise.resolve();
  handlers.get('install')!({ waitUntil: (p) => { klaar = p; } });
  const nieuweCache = () => [...opslag.entries()].find(([naam]) => naam !== OUD)?.[1] ?? new Map<string, Response>();
  /** De vorige versie is dicht: de nieuwe neemt over. */
  const activeer = async () => {
    let gedaan: Promise<unknown> = Promise.resolve();
    handlers.get('activate')!({ waitUntil: (p) => { gedaan = p; } });
    await gedaan;
  };
  /** Wat de browser krijgt: de pagina zelf (`navigate`) of een onderdeel. Mislukt het, dan de fout. */
  const vraag = async (pad: string, mode = 'cors') => {
    let antwoord: Promise<Response> | undefined;
    handlers.get('fetch')!({ request: { url: `https://vhb.test${pad}`, method: 'GET', mode, headers: new Headers() }, waitUntil: () => {}, respondWith: (p) => { antwoord = p; } });
    try { return await (await antwoord!).text(); } catch { return 'niet te krijgen'; }
  };
  return { klaar: () => klaar, opgehaald, nieuweCache, activeer, vraag, namen: () => [...opslag.keys()] };
}

const netwerk = (pad: string) => (pad === '/' ? html(SHELL) : js(`vers:${pad}`));

describe('sw.js precache: ongewijzigde gehashte assets uit de oude cache', () => {
  it('kopieert vendor-chunks met dezelfde bestandsnaam en downloadt alleen wat nieuw is', async () => {
    const sw = installeer({
      '/assets/react-vendor-AAAA1111.js': js('oud:react'),
      '/assets/ui-vendor-BBBB2222.js': js('oud:ui'),
      '/assets/index-OUD00000.js': js('oud:index'),
    }, netwerk);
    await sw.klaar();
    // Alleen de shell, de nieuwe entry en de css gaan over het netwerk.
    expect(sw.opgehaald.sort()).toEqual(['/', '/assets/index-CCCC3333.css', '/assets/index-NIEUW123.js']);
    const nieuw = sw.nieuweCache();
    expect(await nieuw.get('/assets/react-vendor-AAAA1111.js')!.clone().text()).toBe('oud:react');
    expect(await nieuw.get('/assets/ui-vendor-BBBB2222.js')!.clone().text()).toBe('oud:ui');
    expect(await nieuw.get('/assets/index-NIEUW123.js')!.clone().text()).toBe('vers:/assets/index-NIEUW123.js');
    expect(nieuw.has('/')).toBe(true);
    // De oude entry-chunk reist niet mee: de nieuwe shell verwijst er niet naar.
    expect(nieuw.has('/assets/index-OUD00000.js')).toBe(false);
  });

  it('zonder oude cache (eerste installatie) komt alles van het netwerk', async () => {
    const sw = installeer({}, netwerk);
    await sw.klaar();
    expect(sw.opgehaald).toHaveLength(5);
    expect(sw.nieuweCache().size).toBe(5);
  });

  it('neemt een HTML-antwoord onder een asset-URL niet mee, maar haalt het asset vers op', async () => {
    const sw = installeer({ '/assets/react-vendor-AAAA1111.js': html('<!doctype html>') }, netwerk);
    await sw.klaar();
    expect(sw.opgehaald).toContain('/assets/react-vendor-AAAA1111.js');
    expect(await sw.nieuweCache().get('/assets/react-vendor-AAAA1111.js')!.clone().text()).toBe('vers:/assets/react-vendor-AAAA1111.js');
  });

  it('cachet geen HTML die het netwerk onder een asset-URL teruggeeft (SPA-rewrite)', async () => {
    const sw = installeer({}, (pad) => (pad === '/' ? html(SHELL) : pad.includes('ui-vendor') ? html('<!doctype html>') : js(`vers:${pad}`)));
    await sw.klaar();
    expect(sw.nieuweCache().has('/assets/ui-vendor-BBBB2222.js')).toBe(false);
    expect(sw.nieuweCache().has('/assets/react-vendor-AAAA1111.js')).toBe(true);
  });

  it('een mislukte shell-fetch laat de nieuwe cache leeg (activate houdt dan de oude aan)', async () => {
    const sw = installeer({ '/assets/react-vendor-AAAA1111.js': js('oud') }, () => new Response('stuk', { status: 503 }));
    await sw.klaar();
    expect(sw.nieuweCache().size).toBe(0);
  });
});

/**
 * De twee fonts die index.html vooraf laadt (05-11): ongehasht, dus niet uit
 * de oude cache gekopieerd maar wél in de precache. Zonder dat stond de app
 * na een stille activatie zonder bereik even in de terugvalletter.
 */
describe('sw.js precache: de fonts uit index.html', () => {
  const SHELL_MET_FONTS = `${SHELL}
<link rel="preload" as="font" type="font/woff2" href="/fonts/inter-latin.woff2" crossorigin />
<link rel="preload" as="font" type="font/woff2" href="/fonts/manrope-latin.woff2" crossorigin />`;
  const font = (body: string) => new Response(body, { headers: { 'content-type': 'font/woff2' } });
  const netwerkMetFonts = (pad: string) => (pad === '/' ? html(SHELL_MET_FONTS) : pad.startsWith('/fonts/') ? font(`vers:${pad}`) : js(`vers:${pad}`));

  it('neemt de fonts mee in de nieuwe cache, altijd vers (geen hash, dus geen kopie uit de oude cache)', async () => {
    const sw = installeer({ '/fonts/inter-latin.woff2': font('oud:inter') }, netwerkMetFonts);
    await sw.klaar();
    expect(sw.opgehaald).toContain('/fonts/inter-latin.woff2');
    expect(sw.opgehaald).toContain('/fonts/manrope-latin.woff2');
    const nieuw = sw.nieuweCache();
    expect(await nieuw.get('/fonts/inter-latin.woff2')!.clone().text()).toBe('vers:/fonts/inter-latin.woff2');
    expect(await nieuw.get('/fonts/manrope-latin.woff2')!.clone().text()).toBe('vers:/fonts/manrope-latin.woff2');
  });
});

/**
 * Een nieuwe versie komt binnen terwijl het portaal openstaat, het portaal
 * gaat dicht, en de volgende opening is zonder bereik. De vorige versie is dan
 * al weg: alleen de schil en de schermen uit de lijst van de bouw zijn er nog.
 * Welke schermen op die lijst staan, bewaakt scripts/check-bundle-size.mjs
 * (bewaker 7); hier staat dat de lijst dan ook echt volstaat.
 */
describe('sw.js: een nieuwe versie kwam binnen, en de volgende opening is zonder bereik', () => {
  it('opent met de schil en de schermen van de lijst, en niet met wat er niet op staat', async () => {
    let bereik = true;
    const sw = installeer({
      '/': html('de vorige schil'),
      '/assets/index-OUD00000.js': js('oud:index'),
      '/assets/MijnDagView-OUD00000.js': js('oud:mijn dag'),
      '/assets/ContactenView-OUD00000.js': js('oud:contacten'),
    }, (pad) => { if (!bereik) throw new TypeError('Failed to fetch'); return netwerk(pad); }, ['/assets/MijnDagView-NIEUW123.js']);
    await sw.klaar();
    // Zolang het portaal openstaat blijft de vorige versie gewoon staan.
    expect(sw.namen()).toContain(OUD);

    bereik = false;
    await sw.activeer();
    expect(sw.namen()).not.toContain(OUD);
    expect(await sw.vraag('/', 'navigate')).toBe(SHELL);
    expect(await sw.vraag('/assets/index-NIEUW123.js')).toBe('vers:/assets/index-NIEUW123.js');
    expect(await sw.vraag('/assets/MijnDagView-NIEUW123.js')).toBe('vers:/assets/MijnDagView-NIEUW123.js');
    expect(await sw.vraag('/assets/ContactenView-NIEUW123.js')).toBe('niet te krijgen');
  });

  it('haalt eerst het portaal zelf op en dan pas de lijst: valt het bereik onderweg weg, dan ontbreekt er een scherm en niet het portaal', async () => {
    let laatDoor = () => {};
    const traag = new Promise<void>((klaar) => { laatDoor = klaar; });
    const sw = installeer({}, async (pad) => {
      if (pad === '/assets/index-NIEUW123.js') await traag;
      return netwerk(pad);
    }, ['/assets/MijnDagView-NIEUW123.js']);
    await vi.waitFor(() => expect(sw.opgehaald).toContain('/assets/index-CCCC3333.css'));
    await new Promise((later) => setTimeout(later, 20));
    expect(sw.opgehaald).not.toContain('/assets/MijnDagView-NIEUW123.js');

    laatDoor();
    await sw.klaar();
    expect([...sw.nieuweCache().keys()]).toEqual(expect.arrayContaining(['/', '/assets/index-NIEUW123.js', '/assets/MijnDagView-NIEUW123.js']));
  });
});
