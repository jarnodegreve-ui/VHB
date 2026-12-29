import L from 'leaflet';
import { leafletLayer, type LeafletLayerOptions } from 'protomaps-leaflet';
import { KAART_UITWIJK, type KaartSoort } from './kaartBron';
import { kaartStijl } from './kaartStijl';
import { DIEPST, tegelBron, zoekAdres } from './kaartTegels';

/** Zo lang wacht het eerste beeld hoogstens op onze lettertypes. */
const LETTERS_MS = 1500;
const LETTERS = ['800 17px Manrope', '700 14px Manrope', '600 12px Manrope', '500 11px Inter', '600 11px Inter', '700 11px Inter'];

/** Van zoveel stukken kaart onthoudt de tekenaar de namen. Zijn eigen zestien is
 *  te weinig voor een groot scherm: daar vallen dan plaatsnamen weg. */
const STUKKEN = 64;

type Tekenlaag = ReturnType<typeof leafletLayer>;

const isDonker = () => document.documentElement.classList.contains('dark');

/**
 * De ondergrond: een kaart in onze eigen kleuren, op vectortegels. Lukt die
 * niet, dan komt één keer de uitwijkkaart eronder. De bussen staan er los van:
 * zonder ondergrond blijven ze gewoon staan. `opSoort` zegt welke kaart er
 * staat, want de naam van de bron hoort bij de kaart die iemand ziet.
 */
export function legOndergrond(kaart: L.Map, vak: HTMLElement, opSoort: (soort: KaartSoort) => void): { weg: () => void } {
  const stop = new AbortController();
  let laag: Tekenlaag | null = null;
  let donker = isDonker();

  const uiterlijk = () => {
    const css = getComputedStyle(vak);
    const kleur = (naam: string) => css.getPropertyValue(`--kaart-${naam}`).trim();
    const { vlakken, namen } = kaartStijl(kleur);
    return { paintRules: vlakken, labelRules: namen, backgroundColor: kleur('grond') };
  };

  const wijkUit = () => {
    if (stop.signal.aborted) return;
    laag?.remove();
    laag = null;
    vak.dataset.ondergrond = 'uitwijk';
    L.tileLayer(KAART_UITWIJK, { maxZoom: 18 }).addTo(kaart);
    opSoort('uitwijk');
  };

  const ruimVoorNamen = (l: Tekenlaag) => { Object.assign(l.labelers, { maxLabeledTiles: STUKKEN }); };

  opSoort('kleur');
  const letters = Promise.race([
    (async () => { await Promise.all(LETTERS.map((l) => document.fonts.load(l))); })().catch(() => {}),
    new Promise((klaar) => { setTimeout(klaar, LETTERS_MS); }),
  ]);
  void zoekAdres(stop.signal).then((adres) => {
    if (stop.signal.aborted) return;
    const bron = tegelBron(adres, wijkUit);
    const l = leafletLayer({
      ...uiterlijk(),
      url: bron as unknown as LeafletLayerOptions['url'],
      maxDataZoom: DIEPST,
      lang: 'nl',
      noWrap: true,
      // Altijd dubbel, ook op een gewoon pc-scherm: enkel getekend zijn letters en
      // wegen er zacht. Scherper dan 2 ziet niemand, en het kost veel geheugen.
      devicePixelRatio: 2,
      tasks: [letters] as unknown as LeafletLayerOptions['tasks'],
    });
    ruimVoorNamen(l);
    const vakken = () => Object.values(l._tiles as Record<string, { coords: L.Coords; el: HTMLCanvasElement & { key: string }; loaded?: number }>);
    // Wat nog laadt op een andere zoomstap breekt de tekenaar af, maar het lege
    // vlak liet hij staan: na open- en dichtknijpen bleef dat dan leeg. Leaflet
    // ruimt het voor zijn eigen tegels zo op.
    l._abortLoading = () => { for (const { coords, el, loaded } of vakken()) if (coords.z !== l._tileZoom && !loaded) l._removeTile(el.key); };
    laag = l.addTo(kaart);
    // Viel het bereik even weg, dan komt wat ontbreekt bij de volgende beweging.
    kaart.on('moveend', () => { for (const { coords, el } of vakken()) if (coords.z === l._tileZoom && bron.mist(coords)) void l.renderTile(coords, el, el.key); });
  }).catch(wijkUit);

  // De kleuren zitten in het beeld zelf: bij een ander thema tekent de kaart opnieuw.
  const thema = new MutationObserver(() => {
    if (donker === isDonker()) return;
    donker = isDonker();
    if (!laag) return;
    Object.assign(laag, uiterlijk());
    laag.clearLayout();
    ruimVoorNamen(laag);
    laag.rerenderTiles();
  });
  thema.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  return { weg: () => { stop.abort(); thema.disconnect(); } };
}
