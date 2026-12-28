import {
  CenteredTextSymbolizer, exp, LineLabelSymbolizer, LineSymbolizer, PolygonSymbolizer, ShieldSymbolizer,
  type Feature, type Filter, type LabelRule, type PaintRule,
} from 'protomaps-leaflet';

/**
 * Hoe de kaart van Live voertuigen eruitziet: wat er vanaf welke zoomstap staat,
 * hoe breed en in welke volgorde. De lagen heten zoals in het schema van
 * OpenMapTiles. De kleuren staan in kaart.css (`--kaart-…`), licht en donker:
 * hier staat er geen enkele.
 */
export const KLEUREN = [
  'grond', 'wonen', 'werk', 'bos', 'gras', 'zand', 'water', 'water-lijn', 'water-naam',
  'snelweg', 'snelweg-rand', 'hoofdweg', 'hoofdweg-rand', 'steenweg', 'steenweg-rand', 'streekweg', 'streekweg-rand', 'straat', 'straat-rand', 'pad',
  'spoor', 'gebouw', 'gebouw-rand', 'grens', 'luchthaven', 'piste',
  'stad', 'dorp', 'gehucht', 'weg-naam', 'halo', 'schild', 'schild-tekst', 'e-schild', 'e-schild-tekst', 'station',
] as const;
export type Kleur = (typeof KLEUREN)[number];

const NAAM = ['name:nl', 'name'];
const KOP = 'Manrope, system-ui, sans-serif';
const TEKST = 'Inter, system-ui, sans-serif';
const VLAK = 3;
const LIJN = 2;

const maat = (...stappen: [number, number][]) => exp(1.5, stappen);
const is = (...klassen: string[]): Filter => (_, f) => klassen.includes(String(f.props.class));
const soort = (...soorten: string[]): Filter => (_, f) => soorten.includes(String(f.props.subclass));
const wegnummer = (vorm: RegExp): Filter => (_, f) => vorm.test(String(f.props.ref ?? ''));

export function kaartStijl(k: (naam: Kleur) => string): { vlakken: PaintRule[]; namen: LabelRule[] } {
  const vlak = (dataLayer: string, kleur: Kleur, filter?: Filter): PaintRule => ({ dataLayer, filter, symbolizer: new PolygonSymbolizer({ fill: k(kleur) }) });

  // Van onder naar boven. Een oprit is altijd smal, ook die van een snelweg.
  const weg = (klassen: string[], vanaf: number, breed: (z: number) => number, kleur: Kleur, rand: Kleur, oprit?: boolean) => {
    const filter: Filter = (_, f) => f.geomType === LIJN && klassen.includes(String(f.props.class)) && (oprit === undefined || Boolean(f.props.ramp) === oprit);
    return {
      rand: { id: 'rand', dataLayer: 'transportation', minzoom: vanaf, filter, symbolizer: new LineSymbolizer({ color: k(rand), width: (z: number) => breed(z) + (z < 11 ? 1 : 1.6), lineJoin: 'round', lineCap: 'butt' }) },
      weg: { id: 'weg', dataLayer: 'transportation', minzoom: vanaf, filter, symbolizer: new LineSymbolizer({ color: k(kleur), width: breed, lineJoin: 'round', lineCap: 'round' }) },
    };
  };
  const wegen = [
    weg(['service', 'track'], 14, maat([14, 0.8], [16, 3], [18, 8]), 'straat', 'straat-rand'),
    weg(['minor', 'busway', 'bus_guideway'], 12, maat([12, 0.6], [14, 2.6], [16, 7], [18, 18]), 'straat', 'straat-rand'),
    weg(['motorway', 'trunk', 'primary', 'secondary', 'tertiary'], 11, maat([11, 0.6], [13, 1.8], [16, 7], [18, 16]), 'steenweg', 'steenweg-rand', true),
    weg(['tertiary'], 10, maat([10, 0.6], [12, 1.8], [14, 4], [16, 9], [18, 22]), 'straat', 'straat-rand', false),
    weg(['secondary'], 9, maat([9, 0.7], [11, 1.6], [13, 3.4], [16, 11], [18, 26]), 'streekweg', 'streekweg-rand', false),
    weg(['primary'], 7, maat([7, 0.6], [9, 1.1], [11, 2.3], [13, 4.4], [16, 13], [18, 28]), 'steenweg', 'steenweg-rand', false),
    weg(['trunk'], 6, maat([6, 0.7], [9, 1.6], [11, 2.8], [13, 5], [16, 14], [18, 30]), 'hoofdweg', 'hoofdweg-rand', false),
    weg(['motorway'], 5, maat([5, 0.8], [9, 2], [11, 3.2], [13, 5.4], [16, 15], [18, 32]), 'snelweg', 'snelweg-rand', false),
  ];

  const vlakken: PaintRule[] = [
    vlak('landcover', 'gras', is('grass')),
    vlak('landcover', 'zand', is('sand')),
    vlak('landuse', 'wonen', is('residential', 'suburb', 'neighbourhood', 'quarter')),
    vlak('landuse', 'werk', is('industrial', 'commercial', 'retail', 'railway', 'garages')),
    vlak('landuse', 'gras', is('cemetery', 'pitch', 'stadium', 'playground', 'zoo', 'theme_park', 'track')),
    vlak('landcover', 'bos', is('wood')),
    vlak('landcover', 'gras', soort('park', 'garden', 'golf_course')),
    { dataLayer: 'waterway', minzoom: 8, filter: is('river', 'canal'), symbolizer: new LineSymbolizer({ color: k('water-lijn'), width: maat([8, 0.7], [12, 1.6], [16, 5]), lineJoin: 'round' }) },
    { dataLayer: 'waterway', minzoom: 13, filter: is('stream', 'ditch', 'drain'), symbolizer: new LineSymbolizer({ color: k('water-lijn'), width: maat([13, 0.6], [18, 3]) }) },
    vlak('water', 'water', (_, f) => f.props.brunnel !== 'tunnel'),
    { ...vlak('aeroway', 'luchthaven', (_, f) => f.geomType === VLAK), minzoom: 11 },
    { dataLayer: 'aeroway', minzoom: 11, filter: (_, f) => f.geomType === LIJN && f.props.class === 'runway', symbolizer: new LineSymbolizer({ color: k('piste'), width: maat([11, 1.5], [14, 8]) }) },
    { dataLayer: 'building', minzoom: 14, symbolizer: new PolygonSymbolizer({ fill: k('gebouw'), stroke: k('gebouw-rand'), width: 0.6 }) },
    { dataLayer: 'transportation', minzoom: 14, filter: (_, f) => f.props.class === 'path' && f.geomType === LIJN, symbolizer: new LineSymbolizer({ color: k('pad'), width: maat([14, 0.8], [18, 2.4]), dash: [3, 2] }) },
    { dataLayer: 'transportation', minzoom: 9, filter: (_, f) => f.props.class === 'rail' && !f.props.service, symbolizer: new LineSymbolizer({ color: k('spoor'), width: maat([9, 0.7], [14, 1.6], [18, 3]) }) },
    // Eerst alle randen, dan alle wegen: zo loopt een kruispunt door.
    ...wegen.map((w) => w.rand),
    ...wegen.map((w) => w.weg),
    { dataLayer: 'boundary', filter: (_, f) => Number(f.props.admin_level) === 2 && !f.props.maritime, symbolizer: new LineSymbolizer({ color: k('grens'), width: maat([5, 1], [12, 2]), dash: [4, 3], opacity: 0.8 }) },
  ];

  const letters = (kleur: Kleur, fontFamily: string, fontWeight: number, fontSize: number | ((z: number) => number)) =>
    ({ labelProps: NAAM, fill: k(kleur), stroke: k('halo'), width: 2, fontFamily, fontWeight, fontSize });
  const plaats = (klasse: string, minzoom: number, maxzoom: number, grootte: (z: number) => number, dikte: number, kleur: Kleur): LabelRule => ({
    dataLayer: 'place', minzoom, maxzoom, filter: is(klasse),
    sort: (a, b) => Number(a.rank ?? 99) - Number(b.rank ?? 99),
    symbolizer: new CenteredTextSymbolizer({ ...letters(kleur, KOP, dikte, grootte), lineHeight: 1.15, maxLineChars: 14 }),
  });
  const schild = (minzoom: number, vorm: RegExp, dikte: number, grootte: number, kleur: Kleur, onder: Kleur): LabelRule => ({
    dataLayer: 'transportation_name', minzoom, filter: wegnummer(vorm),
    symbolizer: new ShieldSymbolizer({ labelProps: ['ref'], fontFamily: TEKST, fontWeight: dikte, fontSize: grootte, fill: k(kleur), background: k(onder), padding: 3 }),
  });
  const langsWeg = (minzoom: number, grootte: number, filter: Filter): LabelRule => ({
    dataLayer: 'transportation_name', minzoom, filter,
    symbolizer: new LineLabelSymbolizer({ ...letters('weg-naam', TEKST, 500, grootte), repeatDistance: 260 }),
  });

  // Wat eerst staat krijgt eerst plaats.
  const namen: LabelRule[] = [
    plaats('city', 4, 14, (z) => (z < 9 ? 14 : z < 12 ? 17 : 20), 800, 'stad'),
    plaats('town', 8, 15, (z) => (z < 10 ? 12 : z < 13 ? 14 : 17), 700, 'stad'),
    schild(8, /^E ?\d/, 700, 10, 'e-schild-tekst', 'e-schild'),
    plaats('village', 10, 17, (z) => (z < 12 ? 11 : z < 14 ? 13 : 15), 600, 'dorp'),
    schild(11, /^[ANR] ?\d/, 600, 9.5, 'schild-tekst', 'schild'),
    plaats('hamlet', 13, 18, (z) => (z < 15 ? 11 : 12.5), 600, 'gehucht'),
    plaats('suburb', 12, 18, (z) => (z < 14 ? 11 : 12.5), 600, 'gehucht'),
    langsWeg(13, 11.5, is('primary', 'secondary', 'tertiary', 'trunk')),
    langsWeg(15, 11, is('minor', 'service')),
    { dataLayer: 'poi', minzoom: 13, filter: (_, f: Feature) => f.props.class === 'railway' && f.props.subclass === 'station', symbolizer: new CenteredTextSymbolizer(letters('station', TEKST, 600, 11)) },
    { dataLayer: 'water_name', minzoom: 11, filter: (_, f: Feature) => f.geomType === 1, symbolizer: new CenteredTextSymbolizer(letters('water-naam', TEKST, 500, 11)) },
  ];
  return { vlakken, namen };
}
