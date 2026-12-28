import L from 'leaflet';
import { leafletLayer, type LeafletLayerOptions } from 'protomaps-leaflet';
import { KAART_UITWIJK, type KaartSoort } from './kaartBron';
import { kaartStijl } from './kaartStijl';
import { tegelBron, zoekAdres } from './kaartTegels';

/** Zo lang wacht het eerste beeld hoogstens op onze lettertypes. */
const LETTERS_MS = 1500;
const LETTERS = ['800 17px Manrope', '700 14px Manrope', '600 12px Manrope', '500 11px Inter', '600 11px Inter', '700 11px Inter'];

const isDonker = () => document.documentElement.classList.contains('dark');

/**
 * De ondergrond: een kaart in onze eigen kleuren, op vectortegels. Lukt die
 * niet, dan komt één keer de uitwijkkaart eronder. De bussen staan er los van:
 * zonder ondergrond blijven ze gewoon staan. `opSoort` zegt welke kaart er
 * staat, want de naam van de bron hoort bij de kaart die iemand ziet.
 */
export function legOndergrond(kaart: L.Map, vak: HTMLElement, opSoort: (soort: KaartSoort) => void): { weg: () => void } {
  const stop = new AbortController();
  let laag: ReturnType<typeof leafletLayer> | null = null;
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

  opSoort('kleur');
  const letters = Promise.race([
    (async () => { await Promise.all(LETTERS.map((l) => document.fonts.load(l))); })().catch(() => {}),
    new Promise((klaar) => { setTimeout(klaar, LETTERS_MS); }),
  ]);
  void zoekAdres(stop.signal).then((adres) => {
    if (stop.signal.aborted) return;
    laag = leafletLayer({
      ...uiterlijk(),
      url: tegelBron(adres, wijkUit) as unknown as LeafletLayerOptions['url'],
      maxDataZoom: 14,
      lang: 'nl',
      noWrap: true,
      // Scherper dan 2 ziet niemand, en het kost een telefoon veel geheugen.
      devicePixelRatio: Math.min(window.devicePixelRatio, 2),
      tasks: [letters] as unknown as LeafletLayerOptions['tasks'],
    });
    laag.addTo(kaart);
  }).catch(wijkUit);

  // De kleuren zitten in het beeld zelf: bij een ander thema tekent de kaart opnieuw.
  const thema = new MutationObserver(() => {
    if (donker === isDonker()) return;
    donker = isDonker();
    if (!laag) return;
    Object.assign(laag, uiterlijk());
    laag.clearLayout();
    laag.rerenderTiles();
  });
  thema.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  return { weg: () => { stop.abort(); thema.disconnect(); } };
}
