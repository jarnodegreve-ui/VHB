import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KAART_DIENST } from './kaartBron';
import { tegelBron, WACHT_MS, zoekAdres } from './kaartTegels';

/** Het adres van de tegels en de keuze voor de uitwijkkaart, zonder browser. */
const ADRES = `${KAART_DIENST}/planet/20260101_000000_xx/{z}/{x}/{y}.pbf`;
let gevraagd: string[];
let antwoord: (url: string, stop: AbortSignal) => Promise<Response>;
const json = (inhoud: unknown, status = 200) => async () => new Response(JSON.stringify(inhoud), { status });
/** Een vraag die blijft hangen tot iemand ze afbreekt. */
const hangt = (_: string, stop: AbortSignal) => new Promise<Response>((_ok, mis) => { stop.addEventListener('abort', () => mis(new DOMException('afgebroken', 'AbortError'))); });
const vrij = () => new AbortController().signal;

beforeEach(() => {
  gevraagd = [];
  vi.useFakeTimers();
  vi.stubGlobal('fetch', (async (url, o) => { gevraagd.push(String(url)); return antwoord(String(url), o!.signal!); }) satisfies typeof fetch);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('het adres van de tegels', () => {
  it('komt van de kaartdienst zelf: de versie verandert elke week', async () => {
    antwoord = json({ tiles: [ADRES] });
    expect(await zoekAdres(vrij())).toBe(ADRES);
    expect(gevraagd).toEqual([`${KAART_DIENST}/planet`]);
  });
  it('een antwoord dat geen adres van die dienst geeft, telt als mislukt', async () => {
    for (const inhoud of [{}, null, { tiles: [] }, { tiles: [7] }, { tiles: [ADRES.replace('tiles.openfreemap.org', 'tiles.openfreemap.org.elders.be')] }, { tiles: ['http://elders.be/{z}/{x}/{y}'] }, { tiles: [`${KAART_DIENST}/planet/{z}/{x}`] }]) {
      antwoord = json(inhoud);
      await expect(zoekAdres(vrij()), JSON.stringify(inhoud)).rejects.toThrow();
    }
  });
  it('een foutcode of een dienst die niet antwoordt, telt als mislukt', async () => {
    antwoord = json({ tiles: [ADRES] }, 503);
    await expect(zoekAdres(vrij())).rejects.toThrow('503');
    antwoord = hangt;
    const vraag = expect(zoekAdres(vrij())).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(WACHT_MS);
    await vraag;
  });
});

describe('de tegels', () => {
  const inhoud = new Uint8Array([1, 2, 3]);
  const goed = async () => new Response(inhoud);
  const stuk = async () => new Response('', { status: 503 });

  it('halen precies het gevraagde stuk op', async () => {
    antwoord = goed;
    const uit = await tegelBron(ADRES, () => {}).getZxy(8, 130, 85);
    expect(gevraagd).toEqual([ADRES.replace('{z}/{x}/{y}', '8/130/85')]);
    expect(new Uint8Array(uit.data)).toEqual(inhoud);
  });
  it('mislukt het hele eerste beeld, dan één keer melden, en pas als alles binnen is', async () => {
    const mislukt = vi.fn();
    const los: (() => void)[] = [];
    antwoord = () => new Promise((ok) => { los.push(() => ok(new Response('', { status: 503 }))); });
    const bron = tegelBron(ADRES, mislukt);
    const vragen = [1, 2, 3].map((x) => bron.getZxy(8, x, 85).catch(() => 'mis'));
    los[0]!(); los[1]!();
    await vi.advanceTimersByTimeAsync(0);
    expect(mislukt).not.toHaveBeenCalled();
    los[2]!();
    expect(await Promise.all(vragen)).toEqual(['mis', 'mis', 'mis']);
    expect(mislukt).toHaveBeenCalledTimes(1);
    antwoord = stuk;
    await bron.getZxy(8, 4, 85).catch(() => {});
    expect(mislukt).toHaveBeenCalledTimes(1);
  });
  it('is er al één tegel gelukt, dan wisselt de kaart niet meer', async () => {
    const mislukt = vi.fn();
    const bron = tegelBron(ADRES, mislukt);
    antwoord = goed;
    await bron.getZxy(8, 1, 85);
    antwoord = stuk;
    await expect(bron.getZxy(8, 2, 85)).rejects.toThrow('503');
    expect(mislukt).not.toHaveBeenCalled();
    // Ook niet als de goede tegel ná de mislukte binnenkomt.
    const laat = tegelBron(ADRES, mislukt);
    let ok!: (r: Response) => void;
    antwoord = (url) => (url.endsWith('/1/85.pbf') ? stuk() : new Promise((r) => { ok = r; }));
    const eerste = laat.getZxy(8, 1, 85).catch(() => {});
    const tweede = laat.getZxy(8, 2, 85);
    await eerste;
    ok(await goed());
    await tweede;
    expect(mislukt).not.toHaveBeenCalled();
  });
  it('een tegel die door het zoomen niet meer nodig is, telt niet als mislukt', async () => {
    const mislukt = vi.fn();
    const bron = tegelBron(ADRES, mislukt);
    antwoord = hangt;
    const zoom = new AbortController();
    const vraag = bron.getZxy(8, 1, 85, zoom.signal).catch((e: Error) => e.name);
    zoom.abort();
    expect(await vraag).toBe('AbortError');
    expect(mislukt).not.toHaveBeenCalled();
    // Mislukt daarna het echte beeld, dan wel.
    antwoord = stuk;
    await bron.getZxy(9, 1, 85).catch(() => {});
    expect(mislukt).toHaveBeenCalledTimes(1);
  });
  it('een dienst die niet antwoordt, telt na een tijd als mislukt', async () => {
    const mislukt = vi.fn();
    antwoord = hangt;
    const vraag = tegelBron(ADRES, mislukt).getZxy(8, 1, 85, vrij()).catch(() => {});
    await vi.advanceTimersByTimeAsync(WACHT_MS - 1);
    expect(mislukt).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await vraag;
    expect(mislukt).toHaveBeenCalledTimes(1);
  });
});
