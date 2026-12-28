import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * De kaart zonder browser: alleen wat in e2e/live-bussen.spec.ts niet op tijd te
 * vangen is. Plaatsen en nummers zijn verzonnen.
 */
vi.mock('../../lib/motion', () => ({ verminderdeBeweging: () => false }));
const B = (bus: string, lat: number, lon: number) => ({ bus, lat, lon, richting: 0, naam: `Bus ${bus}`, laat: null, oud: false });
const TWEE = [B('990001', 51.1, 3.4), B('990002', 51.2, 3.6)];
const pauze = (ms: number) => new Promise((r) => { setTimeout(r, ms); });

let vak: HTMLElement;
let maakKaart: typeof import('./kaart').maakKaart;
const fouten: string[] = [];
const losgelaten = vi.fn();
const vang = (e: ErrorEvent) => { fouten.push(e.message); e.preventDefault(); };

beforeEach(async () => {
  fouten.length = 0;
  window.addEventListener('error', vang);
  losgelaten.mockReset();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() { losgelaten(); } });
  // Leaflet animeert alleen waar het denkt dat de browser het kan.
  vi.stubGlobal('WebKitCSSMatrix', class { m11 = 1; });
  for (const p of ['transition', 'webkitTransition']) if (!(p in document.documentElement.style)) Object.assign(document.documentElement.style, { [p]: '' });
  for (const [naam, maat] of [['clientWidth', 360], ['clientHeight', 264], ['offsetWidth', 60], ['offsetHeight', 20]] as const) {
    vi.spyOn(HTMLElement.prototype, naam, 'get').mockReturnValue(maat);
  }
  // Geen kaartdienst: de bussen en de knoppen werken ook zonder ondergrond.
  vi.stubGlobal('fetch', async () => { throw new TypeError('geen net'); });
  vi.resetModules();
  ({ maakKaart } = await import('./kaart'));
  vak = document.createElement('div');
  document.body.append(vak);
});
afterEach(() => { window.removeEventListener('error', vang); vi.restoreAllMocks(); vi.unstubAllGlobals(); vak.remove(); });

describe('de kaart', () => {
  it('past zichzelf in beeld tot iemand haar verzet, en begint dan waar ze stond', () => {
    const eerste = maakKaart(vak, { opKies: () => {}, knoppen: () => [] });
    eerste.zet(TWEE, null);
    expect(eerste.stand()).toBeNull();
    eerste.weg();

    const WAAR = { lat: 50.9, lon: 4.2, zoom: 13 };
    const tweede = maakKaart(vak, { opKies: () => {}, knoppen: () => [], begin: WAAR });
    tweede.zet(TWEE, null);
    const nu = tweede.stand()!;
    expect(nu.zoom).toBe(13);
    expect(nu.lat).toBeCloseTo(50.9, 2);
    expect(nu.lon).toBeCloseTo(4.2, 2);
    tweede.weg();
  });
  it('blijft staan als het venster weer vooraan komt, en brengt met Tab een bus buiten beeld in beeld', async () => {
    const kaart = maakKaart(vak, { opKies: () => {}, knoppen: () => [], begin: { lat: 50.9, lon: 4.2, zoom: 13 } });
    kaart.zet(TWEE, null);
    const voor = kaart.stand();
    const bus = vak.querySelector<HTMLElement>('.live-bus')!;
    bus.dispatchEvent(new FocusEvent('focus'));
    await pauze(300);
    expect(kaart.stand()).toEqual(voor);
    bus.dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab', bubbles: true }));
    await pauze(300);
    expect(kaart.stand()).not.toEqual(voor);
    kaart.weg();
  });
  it('een knop tijdens het zoomen telt: ze wacht tot de stap gedaan is', async () => {
    const kaart = maakKaart(vak, { opKies: () => {}, knoppen: () => [], begin: { lat: 50.9, lon: 4.2, zoom: 13 } });
    kaart.zet(TWEE, null);
    kaart.zoom(1);
    await pauze(60);
    kaart.naar('990002');
    await pauze(700);
    expect(kaart.stand()!.lat).toBeCloseTo(51.2, 2);
    expect(kaart.stand()!.lon).toBeCloseTo(3.6, 2);
    kaart.zoom(1);
    await pauze(60);
    kaart.toonAlles();
    await pauze(700);
    expect(kaart.stand()).toBeNull();
    const bussen = [...vak.querySelectorAll('.live-bus')].map((el) => (el as HTMLElement & { _leaflet_pos: { x: number; y: number } })._leaflet_pos);
    expect(Math.abs(bussen[0].x - bussen[1].x)).toBeGreaterThan(50);
    expect(Math.abs(bussen[0].x - bussen[1].x)).toBeLessThan(360);
    kaart.weg();
  });
  it('"Toon alle bussen" tijdens een schuif is geen eigen keuze', async () => {
    const kaart = maakKaart(vak, { opKies: () => {}, knoppen: () => [], begin: { lat: 51.19, lon: 3.59, zoom: 15 } });
    kaart.zet(TWEE, null);
    kaart.naar('990002');
    await pauze(40);
    kaart.toonAlles();
    await pauze(700);
    expect(kaart.stand()).toBeNull();
    kaart.weg();
  });
  it('gaat ze weg terwijl er nog een knop wacht, dan gooit er niets', async () => {
    const kaart = maakKaart(vak, { opKies: () => {}, knoppen: () => [] });
    kaart.zet(TWEE, null);
    kaart.zoom(1);
    await pauze(60);
    kaart.toonAlles();
    kaart.weg();
    await pauze(700);
    expect(fouten).toEqual([]);
    expect(vak.querySelector('.live-bus')).toBeNull();
    expect(losgelaten).toHaveBeenCalledTimes(1);
  });
  it('een nummer dat juist naast de bronvermelding past, blijft daar ook als het scherm nog binnenschuift', () => {
    const naast = (links: number) => {
      const bron = document.createElement('div');
      vi.spyOn(bron, 'getBoundingClientRect').mockReturnValue(new DOMRect(links, 0, 100, 264));
      const kaart = maakKaart(vak, { opKies: () => {}, knoppen: () => [bron] });
      kaart.zet([TWEE[0]], null);
      const plek = vak.querySelector<HTMLElement>('.live-bus-nummer')!.style.transform;
      kaart.weg();
      return plek;
    };
    const vrij = naast(300);
    let grens = 300;
    while (naast(grens - 1) === vrij) grens -= 1;
    expect(grens).toBeGreaterThan(150);
    // Tijdens een beweging geeft de browser geen heel getal.
    expect(naast(grens - 0.000015)).toBe(vrij);
  });
  it('gaat ze weg terwijl de kaartdienst nog antwoordt, dan komt er niets meer', async () => {
    const gevraagd: string[] = [];
    const soorten: string[] = [];
    const themaLos = vi.spyOn(MutationObserver.prototype, 'disconnect');
    let antwoord!: (r: Response) => void;
    vi.stubGlobal('fetch', (url: string) => { gevraagd.push(url); return new Promise<Response>((ok) => { antwoord = ok; }); });
    const kaart = maakKaart(vak, { opKies: () => {}, knoppen: () => [], opSoort: (s) => soorten.push(s) });
    kaart.zet(TWEE, null);
    kaart.weg();
    const erbij = vi.spyOn(HTMLElement.prototype, 'appendChild');
    const gelezen = vi.spyOn(window, 'getComputedStyle');
    antwoord(new Response(JSON.stringify({ tiles: ['https://tiles.openfreemap.org/planet/x/{z}/{x}/{y}.pbf'] })));
    await pauze(50);
    expect(gevraagd).toEqual(['https://tiles.openfreemap.org/planet']);
    // Ook geen tekenlaag die nergens meer bij hoort.
    expect(gelezen).not.toHaveBeenCalled();
    expect(erbij).not.toHaveBeenCalled();
    expect(soorten).toEqual(['kleur']);
    expect(themaLos).toHaveBeenCalledTimes(1);
    expect(fouten).toEqual([]);
  });
  it('gaat ze weg tijdens het zoomen, dan gooit er niets', async () => {
    const kaart = maakKaart(vak, { opKies: () => {}, knoppen: () => [] });
    kaart.zet(TWEE, null);
    kaart.zoom(1);
    await pauze(60);
    expect(vak.querySelector('.leaflet-zoom-anim')).not.toBeNull();
    kaart.weg();
    await pauze(400);
    expect(fouten).toEqual([]);
    expect(vak.querySelector('.live-bus')).toBeNull();
  });
});
