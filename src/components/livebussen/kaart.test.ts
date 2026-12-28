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
const vang = (e: ErrorEvent) => { fouten.push(e.message); e.preventDefault(); };

beforeEach(async () => {
  fouten.length = 0;
  window.addEventListener('error', vang);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  // Leaflet animeert alleen waar het denkt dat de browser het kan.
  vi.stubGlobal('WebKitCSSMatrix', class { m11 = 1; });
  for (const p of ['transition', 'webkitTransition']) if (!(p in document.documentElement.style)) Object.assign(document.documentElement.style, { [p]: '' });
  for (const [naam, maat] of [['clientWidth', 360], ['clientHeight', 264], ['offsetWidth', 60], ['offsetHeight', 20]] as const) {
    vi.spyOn(HTMLElement.prototype, naam, 'get').mockReturnValue(maat);
  }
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
