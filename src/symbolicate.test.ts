import { afterEach, describe, expect, it, vi } from 'vitest';
import { SourceMapGenerator } from 'source-map-js';
import { clearSymbolicateCache, symbolicateCacheStand, symbolicateTopFrame } from '../api/_lib/symbolicate';

/**
 * Symbolicatie voor de foutendigest: geminifieerde stack-posities →
 * src/-bestanden, via de sourcemap die naast de bundel op de deploy staat.
 * De map wordt hier écht gegenereerd (source-map-js) en via een gemockte
 * fetch aangeboden — dus het test het echte decodeerpad, niet een stub.
 */

const JS_URL = 'https://vhbportaal.com/assets/index-test123.js';

/** `opvulling` maakt de kaart zoveel tekens groter, zonder de inhoud te veranderen. */
const buildMap = (opvulling = 0) => {
  const gen = new SourceMapGenerator({ file: 'index-test123.js' });
  gen.addMapping({
    generated: { line: 1, column: 100 },
    original: { line: 42, column: 5 },
    source: 'vite:///src/views/DashboardView.tsx',
    name: 'renderTile',
  });
  if (!opvulling) return gen.toString();
  return JSON.stringify({ ...JSON.parse(gen.toString()), x_opvulling: 'a'.repeat(opvulling) });
};

const MB = 1024 * 1024;
const bundel = (naam: string) => `https://vhbportaal.com/assets/${naam}.js`;
const stackVan = (jsUrl: string) => `TypeError: x\n    at t (${jsUrl}:1:120)`;
const VERTAALD = 'src/views/DashboardView.tsx:42 (renderTile)';

afterEach(() => {
  clearSymbolicateCache();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('symbolicateTopFrame', () => {
  it('vertaalt een geminifieerd frame naar src-bestand:regel (functienaam erbij)', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      expect(String(url)).toBe(`${JS_URL}.map`);
      return new Response(buildMap(), { status: 200 });
    }));
    const stack = `TypeError: undefined is not an object\n    at t (${JS_URL}:1:120)\n    at onClick (${JS_URL}:1:999)`;
    const origin = await symbolicateTopFrame(stack);
    expect(origin).toBe('src/views/DashboardView.tsx:42 (renderTile)');
  });

  it('geeft null zonder sourcemap (oude deploy) en blijft niet opnieuw fetchen', async () => {
    const fetchMock = vi.fn(async () => new Response('nee', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await symbolicateTopFrame(`x (${JS_URL}:1:120)`)).toBeNull();
    expect(await symbolicateTopFrame(`y (${JS_URL}:1:500)`)).toBeNull();
    // Tweede aanroep komt uit de miss-cache — geen tweede fetch.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('geeft null bij een stack zonder asset-frames of zonder stack', async () => {
    vi.stubGlobal('fetch', vi.fn());
    expect(await symbolicateTopFrame('Error: iets\n    at eval (eval:1:1)')).toBeNull();
    expect(await symbolicateTopFrame(undefined)).toBeNull();
  });

  it('fetcht NOOIT naar een vreemde host (SSRF-slot: de stack is aanvallers-input)', async () => {
    const fetchMock = vi.fn(async () => new Response(buildMap(), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const vreemd = [
      'https://evil.example.com/assets/x.js:1:1',
      'http://vhbportaal.com/assets/x.js:1:1', // geen https
      'https://169.254.169.254/assets/x.js:1:1',
      'https://niet-vhb.vercel.app/assets/x.js:1:1',
    ];
    for (const frame of vreemd) {
      expect(await symbolicateTopFrame(`x (${frame})`)).toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('slaat een frame over waarvan de bundel-URL anders geschreven is dan een browser ze schrijft', async () => {
    const fetchMock = vi.fn(async () => new Response(buildMap(), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const anders = [
      'https://vhbportaal.com/assets/x/../index-test123.js',
      'https://vhbportaal.com/assets/./index-test123.js',
      'https://vhbportaal.com//assets/index-test123.js',
      'https://vhbportaal.com:443/assets/index-test123.js',
      'https://VHBPORTAAL.com/assets/index-test123.js',
      'https://gast@vhbportaal.com/assets/index-test123.js',
      'https://vhbportaal.com/assets/map/index-test123.js',
      'https://vhbportaal.com/assets/index%2Dtest123.js',
      'https://vhbportaal.com/?v=/assets/index-test123.js',
    ];
    for (const jsUrl of anders) {
      expect(await symbolicateTopFrame(stackVan(jsUrl)), jsUrl).toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(symbolicateCacheStand()).toMatchObject({ kaarten: 0, bytes: 0, missers: 0 });
    // De gewone schrijfwijze blijft werken, ook na al die andere.
    expect(await symbolicateTopFrame(stackVan(JS_URL))).toBe(VERTAALD);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('houdt de kaarten samen onder het plafond en laat de langst ongebruikte eerst los', async () => {
    const opgehaald: Record<string, number> = {};
    const groot = buildMap(3.5 * MB);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      opgehaald[String(url)] = (opgehaald[String(url)] ?? 0) + 1;
      return new Response(groot, { status: 200 });
    }));
    const [a, b, c] = ['a-111', 'b-222', 'c-333'].map(bundel);
    const stand = symbolicateCacheStand;
    // Drie kaarten van 3,5 MB passen niet samen onder 8 MB: de oudste (a) gaat weg.
    for (const jsUrl of [a, b, c]) expect(await symbolicateTopFrame(stackVan(jsUrl))).toBe(VERTAALD);
    expect(stand().kaarten).toBe(2);
    expect(stand().bytes).toBeLessThanOrEqual(stand().plafond);
    // b wordt gebruikt en staat dus weer achteraan; a komt terug en c moet wijken.
    expect(await symbolicateTopFrame(stackVan(b))).toBe(VERTAALD);
    expect(await symbolicateTopFrame(stackVan(a))).toBe(VERTAALD);
    expect(await symbolicateTopFrame(stackVan(c))).toBe(VERTAALD);
    expect(opgehaald).toEqual({ [`${a}.map`]: 2, [`${b}.map`]: 1, [`${c}.map`]: 2 });
    expect(stand().kaarten).toBe(2);
    expect(stand().bytes).toBeLessThanOrEqual(stand().plafond);
  });

  it('stopt met lezen zodra een kaart groter blijkt dan toegelaten', async () => {
    let gelezen = 0;
    let afgebroken = false;
    const stuk = new Uint8Array(MB).fill(0x20);
    const eindeloos = () => new ReadableStream<Uint8Array>({
      pull(controller) {
        gelezen += 1;
        if (gelezen > 64) controller.close();
        else controller.enqueue(stuk);
      },
      cancel() { afgebroken = true; },
    }, { highWaterMark: 0 });
    const fetchMock = vi.fn(async () => new Response(eindeloos(), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const stil = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await symbolicateTopFrame(stackVan(JS_URL))).toBeNull();
    expect(afgebroken).toBe(true);
    expect(gelezen).toBeLessThanOrEqual(6);
    expect(symbolicateCacheStand()).toMatchObject({ kaarten: 0, bytes: 0, missers: 1 });
    // Onthouden als bundel zonder kaart: geen tweede poging.
    expect(await symbolicateTopFrame(stackVan(JS_URL))).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    stil.mockRestore();
  });

  it('begint niet aan een kaart die zich groter aankondigt dan toegelaten', async () => {
    let gelezen = 0;
    const lijf = new ReadableStream<Uint8Array>({ pull(controller) { gelezen += 1; controller.close(); } }, { highWaterMark: 0 });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(lijf, { status: 200, headers: { 'content-length': String(5 * MB) } })));
    const stil = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await symbolicateTopFrame(stackVan(JS_URL))).toBeNull();
    expect(gelezen).toBe(0);
    stil.mockRestore();
  });

  it('haalt een kaart maar één keer op als twee stacks ze tegelijk nodig hebben', async () => {
    let open!: () => void;
    const poort = new Promise<void>((klaar) => { open = klaar; });
    const fetchMock = vi.fn(async () => { await poort; return new Response(buildMap(), { status: 200 }); });
    vi.stubGlobal('fetch', fetchMock);
    const samen = Promise.all([symbolicateTopFrame(stackVan(JS_URL)), symbolicateTopFrame(stackVan(JS_URL))]);
    open();
    expect(await samen).toEqual([VERTAALD, VERTAALD]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('haalt kaarten één voor één op en slaat een frame over als de wachtrij vol is', async () => {
    let open!: () => void;
    const poort = new Promise<void>((klaar) => { open = klaar; });
    let tegelijk = 0;
    let piek = 0;
    const fetchMock = vi.fn(async () => {
      tegelijk += 1;
      piek = Math.max(piek, tegelijk);
      await poort;
      tegelijk -= 1;
      return new Response(buildMap(), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    // Eén bezig, vier in de wachtrij.
    const eerste = ['k1', 'k2', 'k3', 'k4', 'k5'].map((n) => symbolicateTopFrame(stackVan(bundel(n))));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // De zesde krijgt geen plaats: geen frame, en ook niets onthouden.
    expect(await symbolicateTopFrame(stackVan(bundel('k6')))).toBeNull();
    expect(symbolicateCacheStand().missers).toBe(0);
    open();
    expect(await Promise.all(eerste)).toEqual(Array(5).fill(VERTAALD));
    expect(piek).toBe(1);
    // Later lukt de zesde gewoon.
    expect(await symbolicateTopFrame(stackVan(bundel('k6')))).toBe(VERTAALD);
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it('begint na tien seconden niet meer aan een volgend frame van dezelfde stack', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const fetchMock = vi.fn(async () => {
      vi.setSystemTime(Date.now() + 11_000);
      return new Response('nee', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const stack = `Error: x\n    at a (${bundel('traag-1')}:1:120)\n    at b (${bundel('traag-2')}:1:120)`;
    expect(await symbolicateTopFrame(stack)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
