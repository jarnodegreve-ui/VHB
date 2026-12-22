import { computeDayGap, normalizeCode, type DagOpmerking, type DayTypeBron, type WeekdagPeriode } from './coverageGaps.js';
import { lijstenVanLater, weekdagVan } from './dekkingDagtype.js';

/**
 * De dag herkent zijn lijst uit wat er gepland staat (14-12, keuze Jarno:
 * "er rijdt gewoon een ander type diensten", zonder drempels of percentages).
 *
 * `dekkingDagtypeVanDag` voorspelt de lijst van een dag uit kolom B, de
 * kalender en de uitzonderingen. Rijdt er die dag een andere soort diensten
 * (een zwemritdinsdag, een feestdag in de zomer, vakantiediensten op een dag
 * die kolom B examen noemt), dan meldde de dekking elke dienst van de
 * voorspelde lijst als open. Deze kern kijkt daarom naar de planning zelf:
 *
 *   1. De voorspelde lijst blijft zolang er geen dienst gepland staat die ze
 *      niet kent. Een dag waar gewoon een dienst ontbreekt werkt dus exact
 *      zoals vroeger.
 *   2. Staat er wel zo'n dienst:
 *      a. `vast`: de lijst komt van een uitzondering of van een naam in
 *         kolom B. Ze blijft, de planner koos ze zelf; alleen de opmerking.
 *      b. `extra`: de voorspelde lijst is volledig ingevuld. Ze blijft, er
 *         rijdt iets bij.
 *      c. `herkend`: de lijst die ALLE geplande diensten kent en het minst
 *         open laat, nooit meer dan de voorspelde (evenveel mag: de kandidaat
 *         kent wat er rijdt, de voorspelde niet). Bij gelijke stand tussen
 *         kandidaten de lijst die de dekking voor die weekdag kent (basis of
 *         een begonnen periode), dan de kortste naam, dan het alfabet. Een
 *         lijst die alleen in een latere periode staat (`lijstenVanLater`,
 *         22-12) wint nooit van een andere kandidaat, ook niet met minder
 *         open: ze geldt die dag nog niet en zou open diensten verbergen.
 *      d. Geen lijst is gekozen: de voorspelde blijft met haar open diensten,
 *         nooit stil. `geenLijst` als geen enkele lijst alle geplande
 *         diensten kent (of de dag geen voorspelde lijst heeft); `extra`
 *         als een lijst ze wel kent maar meer open laat dan de voorspelde
 *         (dan is "geen lijst past" niet waar).
 *
 * Een dienst is hier een nummer van drie of vier cijfers: schoolritten (EEK),
 * bureau en garage tellen niet mee voor het herkennen. In het aantal open
 * diensten van een lijst tellen ze wel mee, zoals in de dekking zelf.
 *
 * **De cellen zijn de ruwe matrixcellen van de dag, ook die van afwezigen**:
 * een zieke chauffeur verandert de soort dag niet. Welke diensten open staan
 * rekent de dekking daarna zelf, zonder de cellen van afwezigen
 * (`berekenDekking` in api/_lib/coverageRoutes.ts); haal die twee niet door
 * elkaar.
 *
 * Verworpen (nagerekend op 215 dagen, 14-12): "een lijst die exact past wint
 * altijd". Die variant liet vier vergeten diensten stil.
 *
 * Wat je moet weten: herkennen betekent dat de planning de waarheid is. Tikt
 * iemand per vergissing een variantnummer in (7216 waar 2116 moest staan), dan
 * ziet de dekking een zwemritdag; de opmerking bij de dag zegt welke lijst ze
 * koos. Een geplande dienst die op geen enkele lijst staat wordt niet bewaakt,
 * zoals vroeger; nieuw is dat de opmerking hem toont.
 *
 * Grenzen van de regel (tegenlezing 14-12, nagerekend op de 215 dagen): ze
 * telt, ze begrijpt niet. Staat er op een dag een dienst open EN een nummer
 * van een zusterlijst gepland (2114 naast een open 2214), dan kan de dag als
 * die andere lijst herkend worden en is de open dienst niet meer te zien als
 * open; de opmerking "Herkend uit de planning" is dan het enige spoor, daarom
 * staat een herkende dag altijd in de lijst van het scherm. Bij
 * gelijke stand wint de kandidaat, ook als de voorspelde lijst gelijk had
 * (twee open diensten van de ene tegen twee van de andere). Wie de regel
 * aanscherpt rekent eerst opnieuw na op echte dagen.
 *
 * De kern gooit nooit: ze voedt het scherm, de badge, Vandaag, de dagmail, de
 * push en het rapport tegelijk.
 */

const DIENST_RE = /^\d{3,4}$/;

/** Zoveel dienstnummers noemt een opmerking; de rest als aantal. */
const MAX_IN_OPMERKING = 8;

export type LijstHerkenning = {
  /** De lijst waartegen de dag gecontroleerd wordt. */
  dayType: string;
  soort: 'voorspeld' | DagOpmerking['soort'];
  /** De lijst die kolom B, de kalender of een uitzondering gaf. */
  voorspeld: string;
  /** Geplande diensten die de voorspelde lijst niet kent, oplopend. Leeg bij `voorspeld`. */
  vreemd: string[];
};

export type HerkennerInvoer = {
  /** Lijstnaam → verwachte diensten: de niet-gereserveerde sleutels van coverage_expectations. */
  lijsten: Readonly<Record<string, unknown>>;
  /** De basis-weekdagtoewijzing en de weekdagperiodes van de dekking (voor de gelijke stand). */
  weekdays: readonly unknown[];
  perioden: readonly WeekdagPeriode[];
};

/** Tekst of een getal als tekst; al de rest is leeg. Nooit `String()` op een onbekende waarde: die kan gooien. */
const tekst = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/** De waarden van de cellen: een lijst zoals ze is, van een matrixrij (`assignments`) de waarden. */
const cellenVan = (cellen: unknown): string[] => {
  const ruw = Array.isArray(cellen) ? cellen : cellen && typeof cellen === 'object' ? Object.values(cellen) : [];
  return ruw.map(tekst);
};

/**
 * Eén herkenner per berekening: de lijsten worden één keer gelezen, daarna
 * kost elke dag alleen een vergelijking per lijst.
 */
export function maakLijstHerkenner(invoer: HerkennerInvoer) {
  const lijsten = new Map<string, { verwacht: string[]; kent: Set<string> }>();
  for (const [naam, ruw] of Object.entries(invoer.lijsten ?? {})) {
    if (!Array.isArray(ruw)) continue;
    const verwacht = ruw.map(tekst);
    lijsten.set(naam, { verwacht, kent: new Set(verwacht.map(normalizeCode)) });
  }
  // Zonder één verwachte dienst is er niets om tegen te herkennen: dan zou
  // elke dag met planning "geen lijst past" melden.
  const ietsVerwacht = [...lijsten.values()].some((l) => l.verwacht.some((s) => normalizeCode(s) !== ''));
  const perioden = Array.isArray(invoer.perioden) ? invoer.perioden : [];
  const weekdays = Array.isArray(invoer.weekdays) ? invoer.weekdays : [];
  const vanWeekdag = (dow: number, uit: readonly WeekdagPeriode[]) =>
    new Set([weekdays[dow], ...uit.map((p) => p?.weekdays?.[dow])].map((n) => tekst(n).trim()).filter(Boolean));

  return (datum: string, voorspelling: { dayType: string; bron: DayTypeBron }, cellen: unknown): LijstHerkenning => {
    const voorspeld = tekst(voorspelling?.dayType);
    const blijft = (soort: LijstHerkenning['soort'], vreemd: string[] = []): LijstHerkenning => ({ dayType: voorspeld, soort, voorspeld, vreemd });
    const dow = weekdagVan(datum);
    if (!ietsVerwacht || dow < 0) return blijft('voorspeld');

    const codes = cellenVan(cellen);
    const gepland = [...new Set(codes.map(normalizeCode).filter((c) => DIENST_RE.test(c)))];
    const eigen = lijsten.get(voorspeld);
    const vreemd = gepland.filter((c) => !eigen?.kent.has(c)).sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
    // 1. Niets gepland wat de voorspelde lijst niet kent: zoals vroeger.
    if (vreemd.length === 0) return blijft('voorspeld');

    // 2a. De planner koos deze lijst zelf (uitzondering, naam in kolom B).
    // Bestaat die lijst niet (een naam in kolom B die geen lijst is), dan
    // valt er niets te vergelijken: stil, zoals vroeger, geen opmerking met
    // elke dienst van de dag.
    const soort = voorspelling?.bron?.soort;
    if (soort === 'uitzondering' || soort === 'excel') return eigen ? blijft('vast', vreemd) : blijft('voorspeld');

    // 2b. De voorspelde lijst is volledig ingevuld: er rijdt iets bij.
    const eigenOpen = computeDayGap(datum, voorspeld, eigen?.verwacht ?? [], codes);
    if (eigenOpen.expected > 0 && eigenOpen.missing.length === 0) return blijft('extra', vreemd);

    // 2c. De lijst die alle geplande diensten kent en het minst open laat.
    const vanLater = lijstenVanLater(weekdays, perioden, datum);
    const laat = (naam: string) => (vanLater.has(naam) ? 1 : 0);
    const weekdagNu = vanWeekdag(dow, perioden.filter((p) => !(p?.vanaf > datum)));
    const weekdagLater = vanWeekdag(dow, perioden);
    const rang = (naam: string) => ((laat(naam) ? weekdagLater : weekdagNu).has(naam) ? 0 : 1);
    const kandidaten: Array<{ naam: string; open: number }> = [];
    let kentAlles = false;
    for (const [naam, lijst] of lijsten) {
      if (naam === voorspeld || !gepland.every((c) => lijst.kent.has(c))) continue;
      kentAlles = true;
      const open = computeDayGap(datum, naam, lijst.verwacht, codes).missing.length;
      if (open <= eigenOpen.missing.length) kandidaten.push({ naam, open });
    }
    kandidaten.sort((a, b) => laat(a.naam) - laat(b.naam) || a.open - b.open || rang(a.naam) - rang(b.naam) || a.naam.length - b.naam.length || a.naam.localeCompare(b.naam));
    if (kandidaten.length > 0) return { dayType: kandidaten[0].naam, soort: 'herkend', voorspeld, vreemd };

    // 2d. Geen lijst gekozen: de voorspelde blijft, met haar open diensten.
    // Kent een lijst alles maar laat ze meer open, dan is "geen lijst past"
    // niet waar: dan alleen wat er bij staat. Zonder voorspelde lijst is er
    // niets waar iets "bij" kan staan: dan blijft het `geenLijst`.
    return blijft(kentAlles && eigen ? 'extra' : 'geenLijst', vreemd);
  };
}

const opsomming = (codes: readonly string[]): string =>
  codes.length <= MAX_IN_OPMERKING ? codes.join(', ') : `${codes.slice(0, MAX_IN_OPMERKING).join(', ')} en nog ${codes.length - MAX_IN_OPMERKING}`;

/**
 * De zin bij de dag, of niets als de voorspelde lijst gewoon geldt.
 * `uitKolomB`: kolom B van de planning droeg die dag iets (een De Lijn-code);
 * anders kwam de voorspelling uit de kalender.
 */
export function opmerkingBij(herkenning: LijstHerkenning, uitKolomB: boolean): DagOpmerking | undefined {
  const { soort, vreemd } = herkenning;
  if (soort === 'voorspeld') return undefined;
  if (soort === 'herkend') {
    const gaf = herkenning.voorspeld ? ` ${uitKolomB ? 'Kolom B' : 'De kalender'} gaf “${herkenning.voorspeld}”.` : '';
    return { soort, tekst: `Herkend uit de planning: “${herkenning.dayType}”.${gaf}` };
  }
  const codes = opsomming(vreemd);
  if (soort === 'vast') return { soort, tekst: `Gepland maar niet op deze lijst: ${codes}.` };
  if (soort === 'extra') return { soort, tekst: `Ook gepland: ${codes}.` };
  return { soort, tekst: `Geen lijst past bij deze dag. Niet op deze lijst: ${codes}.` };
}
