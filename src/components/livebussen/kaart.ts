import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './kaart.css';
import { verminderdeBeweging } from '../../lib/motion';
import type { KaartSoort } from './kaartBron';
import { legOndergrond } from './kaartLaag';
import { busOnderTik, plaatsNummers, type Merk, type Plek, type Vak } from './nummerPlaats';

/**
 * De kaart zelf, rechtstreeks op Leaflet en zonder React-laag. Zit in een eigen
 * stuk dat alleen Live voertuigen laadt (via KaartVak). Importeer dit bestand
 * nergens anders dan daar, anders laadt Leaflet mee met een ander scherm.
 *
 * De kaart past zichzelf in beeld tot iemand ze verschuift, inzoomt of een bus
 * kiest. Daarna beweegt ze nooit meer uit zichzelf, tot `toonAlles`. De ene
 * uitzondering: gaat de lijst open over de gekozen bus, dan schuift ze op.
 */
export type KaartBus = {
  bus: string; lat: number; lon: number; richting: number | null;
  /** De volledige naam voor een schermlezer. */
  naam: string;
  /** "+7", alleen als het telt. */
  laat: string | null;
  oud: boolean;
};

/** Waar iemand de kaart zelf naartoe bracht. */
export type KaartStand = { lat: number; lon: number; zoom: number };

export type LiveKaart = {
  zet: (bussen: readonly KaartBus[], gekozen: string | null) => void;
  toonAlles: () => void;
  naar: (bus: string) => void;
  zoom: (stap: 1 | -1) => void;
  /** De lijst op de kaart ging open of dicht. Een gekozen bus komt nooit onder de lijst te liggen. */
  lijst: (gekozen: string | null) => void;
  /** Null zolang de kaart zichzelf in beeld past. */
  stand: () => KaartStand | null;
  weg: () => void;
};

/** De streek, zolang er nog geen bus is om op te passen. */
const STREEK: L.LatLngTuple = [51.1, 3.47];
/** Dichter gaat de kaart niet vanzelf: één bus alleen vult anders het scherm met één straat. */
const DICHTST = 13;
const PASSEND: L.FitBoundsOptions = { paddingTopLeft: [36, 40], paddingBottomRight: [56, 34], maxZoom: DICHTST };
/** Met de lijst op de kaart staan de knoppen links: zoveel ruimte vraagt een pijl ernaast. */
const NAAST_KNOPPEN = 64;
/** Bij een veeg op een trackpad: zoveel pixels voor nog een stap, en zo lang stil voor een nieuwe veeg. */
const WIEL_PX = 200;
const WIEL_STIL_MS = 200;
/** Zo lang als een zoomstap duurt. */
const WIEL_REM_MS = 250;
const PIJL = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.2 17 17.4 10 13.8 3 17.4Z"/></svg>';
const STIP = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="5"/></svg>';

type Teken = { bus: KaartBus; marker: L.Marker; el: HTMLElement; pijl: HTMLElement; nummer: HTMLElement; lijn: HTMLElement };

const maak = (klasse: string): HTMLElement => {
  const el = document.createElement('span');
  if (klasse) el.className = klasse;
  return el;
};

export function maakKaart(vak: HTMLElement, opties: {
  opKies: (bus: string | null) => void;
  /** Wat op de kaart ligt en waar geen nummer onder mag. */
  knoppen: () => readonly HTMLElement[];
  /** De lijst, als ze op de kaart ligt: open een strook rechts over de hele hoogte, dicht alleen haar knop. */
  paneel?: () => HTMLElement | null;
  /** De plaats waar iemand een vorige kaart liet staan. */
  begin?: KaartStand | null;
  /** Welke ondergrond er staat: daar hoort haar eigen bronvermelding bij. */
  opSoort?: (soort: KaartSoort) => void;
}): LiveKaart {
  const beweeg = !verminderdeBeweging();
  // Op een tussenstap rekt Leaflet het beeld uit, en dat is op een gewoon
  // pc-scherm wazig. Daar dus alleen hele stappen. Op een telefoon zie je het
  // niet, en is de kaart te klein om ruimte te verliezen.
  const heleStap = window.matchMedia('(pointer: fine)').matches;
  const kaart = L.map(vak, {
    zoomControl: false, attributionControl: false, tapHold: false,
    zoomSnap: heleStap ? 1 : 0.25, scrollWheelZoom: !heleStap, minZoom: 7, maxZoom: 18,
    zoomAnimation: beweeg, fadeAnimation: beweeg, markerZoomAnimation: beweeg, inertia: beweeg,
  }).setView(opties.begin ? [opties.begin.lat, opties.begin.lon] : STREEK, opties.begin?.zoom ?? 10);
  // De tekenaar van de ondergrond zoekt Leaflet op `window`, ook later nog bij elke tegel.
  Object.assign(window, { L });
  const ondergrond = legOndergrond(kaart, vak, (soort) => opties.opSoort?.(soort));

  const tekens = new Map<string, Teken>();
  let plekken: Map<string, Plek> = new Map();
  let gekozen: string | null = null;
  let eigenKeuze = Boolean(opties.begin);
  let vanOns = false;
  let zoomt = false;
  let dicht = false;

  // Een beweging die wij niet zelf starten komt van wie kijkt.
  kaart.on('movestart zoomstart', () => { if (!vanOns) eigenKeuze = true; });
  const zelf = (doe: () => void) => {
    // Eerst een schuif die nog loopt stoppen: anders is haar einde het onze.
    // Dat stoppen meldt Leaflet als een beweging, en ook die is niet van wie kijkt.
    const keuze = eigenKeuze;
    kaart.stop();
    eigenKeuze = keuze;
    vanOns = true;
    kaart.once('moveend', () => { vanOns = false; });
    doe();
  };

  /** Tijdens een zoomstap negeert Leaflet elke andere vraag. Is de kaart
   *  intussen weg, dan gooit het. */
  const naZoom = (doe: () => void) => {
    if (zoomt) kaart.once('moveend', () => { if (!dicht) doe(); });
    else doe();
  };

  const merken = (): Merk[] => [...tekens.values()].map(({ bus, marker, nummer }) => {
    const p = kaart.latLngToContainerPoint(marker.getLatLng());
    return { id: bus.bus, x: p.x, y: p.y, w: nummer.offsetWidth, h: nummer.offsetHeight, rang: bus.bus === gekozen ? 0 : bus.laat ? 1 : 2 };
  });

  /**
   * Wat de lijst van de kaart afdekt, gemeten op het moment zelf: rechts als ze
   * open is, bovenaan als alleen haar knop er staat. Null als ze onder de kaart
   * staat, zoals op een telefoon.
   */
  const bedekt = () => {
    const lijst = opties.paneel?.()?.getBoundingClientRect();
    const rand = vak.getBoundingClientRect();
    if (!lijst || lijst.top >= rand.bottom) return null;
    return lijst.height > rand.height / 2
      ? { rechts: Math.round(rand.right - lijst.left), boven: 0 }
      : { rechts: 0, boven: Math.round(lijst.bottom - rand.top) };
  };

  const schikNummers = () => {
    const rand = vak.getBoundingClientRect();
    const bezet: Vak[] = [...opties.knoppen(), opties.paneel?.()].filter((k) => k != null).map((k) => {
      const r = k.getBoundingClientRect();
      // Schuift het scherm nog binnen, dan scheelt een maat een duizendste, en
      // dan past een nummer dat er juist naast hoort zogezegd niet.
      return { l: Math.round(r.left - rand.left) - 4, t: Math.round(r.top - rand.top) - 4, r: Math.round(r.right - rand.left) + 4, o: Math.round(r.bottom - rand.top) + 4 };
    });
    plekken = plaatsNummers(merken(), { w: vak.clientWidth, h: vak.clientHeight }, bezet, plekken);
    for (const [id, { dx, dy, kant }] of plekken) {
      const { nummer, lijn } = tekens.get(id)!;
      nummer.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      lijn.hidden = kant !== null;
      lijn.style.width = `${Math.hypot(dx, dy)}px`;
      lijn.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
    }
  };
  // 'zoom' komt bij elke stap van een knijpbeweging: ook dan geen nummer op een ander.
  kaart.on('zoom zoomend moveend resize', schikNummers);
  kaart.on('zoomanim', () => { zoomt = true; });
  kaart.on('moveend', () => { zoomt = false; });

  const grenzen = () => L.latLngBounds([...tekens.values()].map((t) => t.marker.getLatLng()));
  const passend = (): L.FitBoundsOptions => {
    const af = bedekt();
    return af ? { paddingTopLeft: [NAAST_KNOPPEN, Math.max(40, af.boven + 14)], paddingBottomRight: [af.rechts + 24, 34], maxZoom: DICHTST } : PASSEND;
  };
  const pasIn = (animate: boolean) => naZoom(() => {
    if (tekens.size && !eigenKeuze) zelf(() => kaart.fitBounds(grenzen(), { ...passend(), animate }));
  });
  const alleInBeeld = () => {
    const maat = kaart.getSize();
    const rechts = maat.x - (bedekt()?.rechts ?? 0);
    return [...tekens.values()].every(({ marker }) => {
      const p = kaart.latLngToContainerPoint(marker.getLatLng());
      return p.x >= 10 && p.y >= 10 && p.x <= rechts - 10 && p.y <= maat.y - 10;
    });
  };
  /** Schuif net genoeg op om deze bus te zien. Staat ze al vrij, dan beweegt er niets. */
  const brengVrij = (marker: L.Marker) => {
    const af = bedekt();
    kaart.panInside(marker.getLatLng(), { paddingTopLeft: [af ? NAAST_KNOPPEN : 50, 50], paddingBottomRight: [50 + (af?.rechts ?? 0), 50], animate: beweeg });
  };

  // Het wiel van Leaflet maakt van elk groepje tikken minstens een stap: met hele
  // stappen vliegt de kaart bij één veeg op een trackpad dan weg. Hier is de
  // eerste tik een stap, en telt daarna pas een duidelijk stuk vegen.
  let geveegd = 0;
  let vorigeTik = 0;
  let remTot = 0;
  const opWiel = (e: Event) => {
    const { deltaX, deltaY, deltaMode, ctrlKey, timeStamp } = e as WheelEvent;
    L.DomEvent.stop(e);
    // Opzij vegen is geen zoomen, ook niet met een puntje omlaag erbij.
    if (Math.abs(deltaX) >= Math.abs(deltaY)) return;
    // Sommige muizen tellen in regels of bladzijden; knijpen op een trackpad komt als kleine tikjes met ctrl.
    const px = deltaY * ([1, 34, 300][deltaMode] ?? 1) * (ctrlKey ? 3 : 1);
    const nieuw = timeStamp - vorigeTik > WIEL_STIL_MS || px * geveegd < 0;
    // De rem hangt niet aan de animatie: die is er niet voor wie minder beweging
    // vraagt. Een eerste tik blijft na de rem de eerste, anders gaat hij verloren.
    if (zoomt || timeStamp < remTot) {
      if (!nieuw) vorigeTik = timeStamp;
      return;
    }
    vorigeTik = timeStamp;
    geveegd = nieuw ? px : geveegd + px;
    if (!nieuw && Math.abs(geveegd) < WIEL_PX) return;
    // Een klein getal houdt de richting vast voor wie meteen terugdraait.
    geveegd = Math.sign(px);
    remTot = timeStamp + WIEL_REM_MS;
    const doel = kaart.getZoom() - geveegd;
    if (doel >= kaart.getMinZoom() && doel <= kaart.getMaxZoom()) kaart.setZoomAround(kaart.mouseEventToContainerPoint(e as WheelEvent), doel);
  };
  if (heleStap) L.DomEvent.on(vak, 'wheel', opWiel);

  const kies = (bus: string | null) => { eigenKeuze = true; opties.opKies(bus); };
  const kiesOnderVinger = (e: L.LeafletMouseEvent, doel: string | null) =>
    kies(busOnderTik(kaart.mouseEventToContainerPoint(e.originalEvent), merken(), plekken, doel));
  kaart.on('click', (e) => kiesOnderVinger(e, null));
  // Omlaag slepen op de kaart is geen "trekken om te verversen" van de pagina.
  // Elders blijft een aanraking gewoon tellen (pointerdown loopt door).
  L.DomEvent.on(vak, 'touchstart', L.DomEvent.stopPropagation);

  const nieuwTeken = (bus: KaartBus): Teken => {
    const el = maak('');
    const pijl = maak('live-bus-pijl');
    const nummer = maak('live-bus-nummer');
    const lijn = maak('live-bus-lijn');
    lijn.hidden = true;
    const marker = L.marker([bus.lat, bus.lon], { icon: L.divIcon({ className: 'live-bus', html: el, iconSize: [44, 44] }), autoPanOnFocus: false });
    marker.addTo(kaart);
    const knop = marker.getElement()!;
    knop.replaceChildren(lijn, pijl, nummer);
    marker.on('click', (e) => kiesOnderVinger(e, bus.bus));
    knop.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      e.stopPropagation();
      kies(bus.bus);
    });
    // Met Tab komt een bus buiten beeld in beeld. Niet op 'focus': een venster
    // dat weer vooraan komt geeft de bus opnieuw focus, en dan zou de kaart
    // verschuiven zonder dat iemand ze aanraakt.
    knop.addEventListener('keyup', (e) => {
      if (e.key === 'Tab') brengVrij(marker);
    });
    return { bus, marker, el: knop, pijl, nummer, lijn };
  };

  const teken = (t: Teken) => {
    const { bus, el, pijl, nummer, marker } = t;
    marker.setLatLng([bus.lat, bus.lon]);
    marker.setZIndexOffset(bus.bus === gekozen ? 20_000 : bus.laat ? 10_000 : 0);
    el.setAttribute('aria-label', bus.naam);
    el.setAttribute('aria-pressed', String(bus.bus === gekozen));
    el.toggleAttribute('data-oud', bus.oud);
    pijl.innerHTML = bus.richting === null ? STIP : PIJL;
    pijl.style.transform = `rotate(${bus.richting ?? 0}deg)`;
    nummer.textContent = bus.bus;
    // "+7" komt uit kaart.css: een verkorte herhaling van wat de naam voluit zegt.
    if (bus.laat) nummer.dataset.laat = bus.laat;
    else delete nummer.dataset.laat;
  };

  const maat = new ResizeObserver(() => { kaart.invalidateSize({ animate: false }); if (!eigenKeuze) pasIn(false); });
  maat.observe(vak);

  return {
    zet: (bussen, keuze) => {
      const eerste = tekens.size === 0;
      gekozen = keuze;
      const nog = new Set(bussen.map((b) => b.bus));
      for (const [id, t] of tekens) if (!nog.has(id)) { t.marker.remove(); tekens.delete(id); }
      for (const bus of bussen) {
        const t = tekens.get(bus.bus) ?? nieuwTeken(bus);
        t.bus = bus;
        tekens.set(bus.bus, t);
        teken(t);
      }
      // Past de kaart zich net zelf in beeld, dan maakt ze dat eerst af.
      if (!eigenKeuze && (eerste || (!vanOns && !alleInBeeld()))) pasIn(false);
      schikNummers();
    },
    toonAlles: () => { eigenKeuze = false; pasIn(beweeg); },
    naar: (bus) => {
      const t = tekens.get(bus);
      if (!t) return;
      eigenKeuze = true;
      naZoom(() => {
        // In het midden van wat er naast de lijst overblijft, niet van de hele kaart.
        const zoom = Math.max(kaart.getZoom(), DICHTST);
        const opzij = (bedekt()?.rechts ?? 0) / 2;
        const waar = t.marker.getLatLng();
        kaart.setView(opzij ? kaart.unproject(kaart.project(waar, zoom).add([opzij, 0]), zoom) : waar, zoom, { animate: beweeg });
      });
    },
    zoom: (stap) => {
      eigenKeuze = true;
      const doel = Math.round(kaart.getZoom()) + stap;
      const rechts = bedekt()?.rechts;
      // Rond het midden naast de lijst: anders schuift een gekozen bus eronder.
      if (rechts && doel >= kaart.getMinZoom() && doel <= kaart.getMaxZoom()) kaart.setZoomAround(kaart.getSize().subtract([rechts, 0]).divideBy(2), doel, { animate: beweeg });
      else kaart.setZoom(doel, { animate: beweeg });
    },
    lijst: (bus) => {
      const t = bus === null ? undefined : tekens.get(bus);
      if (!eigenKeuze) pasIn(beweeg);
      else if (t) naZoom(() => brengVrij(t.marker));
      schikNummers();
    },
    stand: () => {
      if (!eigenKeuze) return null;
      const { lat, lng } = kaart.getCenter();
      return { lat, lon: lng, zoom: kaart.getZoom() };
    },
    weg: () => {
      dicht = true;
      maat.disconnect();
      // Het vak kan blijven staan en een volgende kaart krijgen (StrictMode bij het bouwen).
      L.DomEvent.off(vak, 'wheel', opWiel);
      L.DomEvent.off(vak, 'touchstart', L.DomEvent.stopPropagation);
      ondergrond.weg();
      // Leaflet maakt een lopende zoom altijd af, ook op een kaart die al weg is, en gooit dan.
      if (zoomt) kaart.once('moveend', () => { kaart.remove(); });
      else kaart.remove();
    },
  };
}
