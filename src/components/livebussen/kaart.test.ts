import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * De kaart zonder browser: alleen wat in e2e/live-bussen.spec.ts niet op tijd te
 * vangen is. Plaatsen en nummers zijn verzonnen.
 */
let minder = false;
vi.mock('../../lib/motion', () => ({ verminderdeBeweging: () => minder }));
const B = (bus: string, lat: number, lon: number) => ({ bus, lat, lon, richting: 0, naam: `Bus ${bus}`, laat: null, oud: false });
const TWEE = [B('990001', 51.1, 3.4), B('990002', 51.2, 3.6)];
const pauze = (ms: number) => new Promise((r) => { setTimeout(r, ms); });
/** Een computer heeft een muis of een trackpad, een telefoon een vinger. */
const toestel = (soort: 'computer' | 'telefoon') => vi.stubGlobal('matchMedia', (vraag: string) => ({ matches: vraag === '(pointer: fine)' && soort === 'computer' }));

let vak: HTMLElement;
let maakKaart: typeof import('./kaart').maakKaart;
const fouten: string[] = [];
const losgelaten = vi.fn();
const vang = (e: ErrorEvent) => { fouten.push(e.message); e.preventDefault(); };

beforeEach(async () => {
  fouten.length = 0;
  minder = false;
  window.addEventListener('error', vang);
  losgelaten.mockReset();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() { losgelaten(); } });
  // Leaflet animeert alleen waar het denkt dat de browser het kan.
  vi.stubGlobal('WebKitCSSMatrix', class { m11 = 1; });
  for (const p of ['transition', 'webkitTransition']) if (!(p in document.documentElement.style)) Object.assign(document.documentElement.style, { [p]: '' });
  for (const [naam, maat] of [['clientWidth', 360], ['clientHeight', 264], ['offsetWidth', 60], ['offsetHeight', 20]] as const) {
    vi.spyOn(HTMLElement.prototype, naam, 'get').mockReturnValue(maat);
  }
  toestel('telefoon');
  // Geen kaartdienst: de bussen en de knoppen werken ook zonder ondergrond.
  vi.stubGlobal('fetch', async () => { throw new TypeError('geen net'); });
  vi.resetModules();
  ({ maakKaart } = await import('./kaart'));
  vak = document.createElement('div');
  document.body.append(vak);
});
afterEach(() => { window.removeEventListener('error', vang); vi.restoreAllMocks(); vi.unstubAllGlobals(); vak.remove(); });

describe('de zoomstap', () => {
  const TUSSEN = { lat: 51.1, lon: 3.4, zoom: 12.25 };
  const maak = () => {
    const kaart = maakKaart(vak, { opKies: () => {}, knoppen: () => [], begin: TUSSEN });
    kaart.zet(TWEE, null);
    return kaart;
  };
  /** Wieltikken met zoveel milliseconden ertussen; het uur staat vast in de tik zelf. */
  let uur = 1_000;
  const wiel = (deltaY: number, na: number, extra: WheelEventInit = {}) => {
    uur += na;
    const tik = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true, ...extra });
    Object.defineProperty(tik, 'timeStamp', { value: uur });
    vak.dispatchEvent(tik);
    return tik;
  };
  /** Tikken na elkaar, op hun echte tempo: tijdens een zoomstap tellen ze niet. */
  const reeks = async (tikken: readonly number[], om: number, extra?: WheelEventInit) => {
    for (const px of tikken) { wiel(px, om, extra); await pauze(om); }
    await pauze(400);
  };
  /** Een veeg op een trackpad: zestig kleine tikken per seconde, die uitdoven. */
  const veeg = (kracht: number) => Array.from({ length: 60 }, (_, i) => -kracht * 0.94 ** i);

  it('op een computer altijd een hele stap, anders rekt de kaart haar beeld uit', async () => {
    toestel('computer');
    const kaart = maak();
    expect(kaart.stand()!.zoom).toBe(12);
    // Eén tik van het wiel, van welke muis ook, is één stap; een pauze begint opnieuw.
    for (const [delta, extra, soll] of [[-100, {}, 13], [-4, {}, 14], [-3, { deltaMode: 1 }, 15], [100, {}, 14]] as const) {
      expect(wiel(delta, 1_000, extra).defaultPrevented).toBe(true);
      await pauze(400);
      expect(kaart.stand()!.zoom, `${delta}`).toBe(soll);
    }
    kaart.weg();
  });
  it.each([false, true])('een veeg op een trackpad schiet niet door, en draaien kan meteen terug (minder beweging: %s)', async (stil) => {
    minder = stil;
    toestel('computer');
    // Een korte veeg is één stap, een harde van 1.300 punten hoogstens twee.
    for (const [kracht, soll] of [[12, 13], [80, 14]] as const) {
      const kaart = maak();
      uur += 1_000;
      await reeks(veeg(kracht), 16);
      expect(kaart.stand()!.zoom, `${kracht}`).toBe(soll);
      kaart.weg();
    }
    const kaart = maak();
    uur += 1_000;
    await reeks(Array(20).fill(-4), 16);
    expect(kaart.stand()!.zoom).toBe(13);
    wiel(4, 16);
    await pauze(400);
    expect(kaart.stand()!.zoom).toBe(12);
    kaart.weg();
  });
  it('wie doorgaat komt verder: snel aan het wiel, ook als dat in regels telt, en knijpen op een trackpad', async () => {
    toestel('computer');
    for (const [tikken, om, extra] of [[Array(6).fill(-100), 90, {}], [Array(6).fill(-3), 90, { deltaMode: 1 }], [Array(50).fill(-4), 16, { ctrlKey: true }]] as const) {
      const kaart = maak();
      uur += 1_000;
      await reeks(tikken, om, extra);
      expect(kaart.stand()!.zoom, JSON.stringify(extra)).toBe(14);
      kaart.weg();
    }
  });
  it('een tik tijdens de zoomstap van een knop gaat niet verloren voor wie doordraait', async () => {
    toestel('computer');
    const kaart = maak();
    kaart.zoom(1);
    await pauze(50);
    uur += 1_000;
    await reeks([-4, -4, -4], 150);
    expect(kaart.stand()!.zoom).toBe(14);
    kaart.weg();
  });
  it('opzij vegen is geen eigen keuze: de kaart blijft zichzelf in beeld passen', async () => {
    toestel('computer');
    const kaart = maakKaart(vak, { opKies: () => {}, knoppen: () => [] });
    kaart.zet(TWEE, null);
    for (const omlaag of [0, 1]) {
      expect(wiel(omlaag, 1_000, { deltaX: 80 }).defaultPrevented).toBe(true);
      await pauze(400);
      expect(kaart.stand(), `${omlaag}`).toBeNull();
    }
    kaart.weg();
    // Begint een veeg wat schuin, dan is de eerste tik omhoog nog altijd een stap.
    const schuin = maak();
    wiel(0, 1_000, { deltaX: 80 });
    wiel(-4, 16);
    await pauze(400);
    expect(schuin.stand()!.zoom).toBe(13);
    schuin.weg();
  });
  it('op de grens van in- of uitzoomen verschuift het wiel niets', async () => {
    toestel('computer');
    const kaart = maakKaart(vak, { opKies: () => {}, knoppen: () => [], begin: { lat: 51.1, lon: 3.4, zoom: 18 } });
    kaart.zet(TWEE, null);
    const voor = kaart.stand();
    wiel(-100, 1_000);
    await pauze(400);
    expect(kaart.stand()).toEqual(voor);
    kaart.weg();
  });
  it('gaat de kaart weg, dan laat ze haar vak los: een tweede kaart erop telt elke tik één keer', async () => {
    toestel('computer');
    const buiten = vi.fn();
    document.body.addEventListener('touchstart', buiten);
    const raakAan = () => { vak.dispatchEvent(new Event('touchstart', { bubbles: true })); return buiten.mock.calls.length; };
    const eerste = maak();
    expect(raakAan()).toBe(0);
    eerste.weg();
    expect(wiel(-100, 1_000).defaultPrevented).toBe(false);
    expect(raakAan()).toBe(1);
    const tweede = maak();
    const stop = vi.spyOn(Event.prototype, 'preventDefault');
    wiel(-100, 1_000);
    expect(stop).toHaveBeenCalledTimes(1);
    await pauze(400);
    expect(tweede.stand()!.zoom).toBe(13);
    expect(fouten).toEqual([]);
    tweede.weg();
    document.body.removeEventListener('touchstart', buiten);
  });
  it('op een telefoon blijft de kwartstap: de kaart is er klein en past zo krapper', () => {
    toestel('telefoon');
    const kaart = maak();
    expect(kaart.stand()!.zoom).toBe(12.25);
    kaart.weg();
  });
});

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

describe('het paneel met de lijst op de kaart', () => {
  /** Een kaart van 1000 op 600, met rechts een paneel van 380 breed, of dicht alleen zijn knop. */
  const OPEN = new DOMRect(620, 12, 368, 576);
  const DICHT = new DOMRect(870, 12, 118, 36);
  let paneel: HTMLElement;
  let ligt: DOMRect;
  beforeEach(() => {
    for (const [naam, maat] of [['clientWidth', 1000], ['clientHeight', 600]] as const) vi.spyOn(HTMLElement.prototype, naam, 'get').mockReturnValue(maat);
    vi.spyOn(vak, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 600));
    paneel = document.createElement('div');
    ligt = OPEN;
    vi.spyOn(paneel, 'getBoundingClientRect').mockImplementation(() => ligt);
    toestel('computer');
  });
  type Punt = { x: number; y: number };
  const maak = (begin?: { lat: number; lon: number; zoom: number }, bussen = TWEE) => {
    const kaart = maakKaart(vak, { opKies: () => {}, knoppen: () => [], paneel: () => paneel, begin });
    kaart.zet(bussen, null);
    return kaart;
  };
  const waar = (bus: string): Punt => {
    const pos = (el: Element) => (el as HTMLElement & { _leaflet_pos: Punt })._leaflet_pos;
    const [a, b] = [pos([...vak.querySelectorAll('.live-bus')].find((el) => el.getAttribute('aria-label') === `Bus ${bus}`)!), pos(vak.querySelector('.leaflet-map-pane')!)];
    return { x: a.x + b.x, y: a.y + b.y };
  };
  const naastPaneel = (p: Punt) => p.x > 9 && p.x < 620 - 9 && p.y > 9 && p.y < 591;

  it('past de bussen in naast het paneel, en opnieuw als het dicht of open gaat', async () => {
    const kaart = maak();
    expect([waar('990001'), waar('990002')].every(naastPaneel)).toBe(true);
    const midden = () => (waar('990001').x + waar('990002').x) / 2;
    expect(midden()).toBeLessThan(340);
    ligt = DICHT;
    kaart.lijst(null);
    await pauze(400);
    expect(midden()).toBeGreaterThan(450);
    expect(kaart.stand()).toBeNull();
    ligt = OPEN;
    kaart.lijst(null);
    await pauze(400);
    expect(midden()).toBeLessThan(340);
    kaart.weg();
  });
  it('een verversing terwijl de kaart zich naast het paneel past, onderbreekt dat niet', async () => {
    ligt = DICHT;
    const kaart = maak();
    ligt = OPEN;
    kaart.lijst(null);
    kaart.zet(TWEE, null);
    const meteen = waar('990002');
    await pauze(400);
    expect(waar('990002')).not.toEqual(meteen);
    expect(naastPaneel(waar('990002'))).toBe(true);
    kaart.weg();
  });
  it('verzette iemand de kaart, dan blijft ze staan als het paneel dicht of open gaat', async () => {
    const kaart = maak({ lat: 51.1, lon: 3.4, zoom: 12 });
    const voor = kaart.stand();
    for (const stand of [DICHT, OPEN]) {
      ligt = stand;
      kaart.lijst(null);
      await pauze(300);
      expect(kaart.stand()).toEqual(voor);
    }
    kaart.weg();
  });
  it('een bus kiezen zet haar in het midden naast het paneel, en in- en uitzoomen houdt haar daar', async () => {
    const kaart = maak();
    kaart.naar('990002');
    await pauze(400);
    const bijna = (p: Punt, x: number) => { expect(Math.abs(p.x - x)).toBeLessThan(3); expect(Math.abs(p.y - 300)).toBeLessThan(3); };
    bijna(waar('990002'), 310);
    for (const stap of [1, 1, -1] as const) {
      kaart.zoom(stap);
      await pauze(400);
      bijna(waar('990002'), 310);
    }
    ligt = DICHT;
    kaart.naar('990001');
    await pauze(400);
    bijna(waar('990001'), 500);
    kaart.weg();
  });
  it('op de grens van in- of uitzoomen verschuift de knop niets', async () => {
    for (const [zoom, stap] of [[18, 1], [7, -1]] as const) {
      const kaart = maak({ lat: 51.1, lon: 3.4, zoom });
      const voor = kaart.stand();
      kaart.zoom(stap);
      await pauze(400);
      expect(kaart.stand()).toEqual(voor);
      kaart.weg();
    }
  });
  it('ligt de gekozen bus onder het paneel dat opengaat, dan schuift de kaart net genoeg op', async () => {
    ligt = DICHT;
    const kaart = maak({ lat: 51.15, lon: 3.5, zoom: 12 }, [B('990001', 51.15, 3.42), B('990002', 51.15, 3.6)]);
    expect(waar('990002').x).toBeGreaterThan(700);
    const links = waar('990001');
    ligt = OPEN;
    kaart.lijst('990001');
    await pauze(400);
    // Die staat al vrij: er beweegt niets.
    expect(waar('990001')).toEqual(links);
    kaart.lijst('990002');
    await pauze(400);
    expect(naastPaneel(waar('990002'))).toBe(true);
    expect(waar('990002').x).toBeGreaterThan(500);
    kaart.weg();
  });
  it('met Tab komt een bus die onder het paneel ligt ernaast', async () => {
    const kaart = maak({ lat: 51.15, lon: 3.5, zoom: 12 }, [B('990002', 51.15, 3.6)]);
    expect(waar('990002').x).toBeGreaterThan(620);
    vak.querySelector('.live-bus')!.dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab', bubbles: true }));
    await pauze(400);
    expect(naastPaneel(waar('990002'))).toBe(true);
    kaart.weg();
  });
  it('dicht ligt alleen de knop op de kaart: daar komt geen bus onder', () => {
    ligt = DICHT;
    // Eén bus bovenaan, één onderaan, verder en verder uiteen: ergens past het maar net.
    for (let hoog = 51.1; hoog < 51.6; hoog += 0.01) {
      const kaart = maak(undefined, [B('990001', 51.0, 3.5), B('990002', hoog, 3.5)]);
      expect(waar('990002').y, hoog.toFixed(2)).toBeGreaterThan(48 + 9);
      kaart.weg();
    }
  });
  it('op een telefoon ligt de lijst onder de kaart: dan telt ze niet mee', () => {
    toestel('telefoon');
    const zonder = maakKaart(vak, { opKies: () => {}, knoppen: () => [] });
    zonder.zet(TWEE, null);
    const soll = [waar('990001'), waar('990002')];
    zonder.weg();
    ligt = new DOMRect(0, 616, 1000, 2000);
    const kaart = maak();
    expect([waar('990001'), waar('990002')]).toEqual(soll);
    kaart.weg();
  });
});
