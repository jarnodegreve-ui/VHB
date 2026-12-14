import { computeDayGap, normalizeCode, type DagOpmerking, type DayTypeBron, type WeekdagPeriode } from './coverageGaps.js';
import { weekdagVan } from './dekkingDagtype.js';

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
 *         open laat, nooit meer dan de voorspelde. Bij gelijke stand de lijst
 *         die de dekking voor die weekdag kent (basis of een periode), dan de
 *         kortste naam, dan het alfabet.
 *      d. `geenLijst`: geen enkele lijst kent alle geplande diensten. De
 *         voorspelde lijst blijft met haar open diensten. Nooit stil.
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

/** De waarden van de cellen: een lijst zoals ze is, van een matrixrij (`assignments`) de waarden. */
const cellenVan = (cellen: unknown): string[] => {
  const ruw = Array.isArray(cellen) ? cellen : cellen && typeof cellen === 'object' ? Object.values(cellen) : [];
  return ruw.map((v) => String(v ?? ''));
};

/**
 * Eén herkenner per berekening: de lijsten worden één keer gelezen, daarna
 * kost elke dag alleen een vergelijking per lijst.
 */
export function maakLijstHerkenner(invoer: HerkennerInvoer) {
  const lijsten = new Map<string, { verwacht: string[]; kent: Set<string> }>();
  for (const [naam, ruw] of Object.entries(invoer.lijsten ?? {})) {
    if (!Array.isArray(ruw)) continue;
    const verwacht = ruw.map((s) => String(s ?? ''));
    lijsten.set(naam, { verwacht, kent: new Set(verwacht.map(normalizeCode)) });
  }
  // Zonder één verwachte dienst is er niets om tegen te herkennen: dan zou
  // elke dag met planning "geen lijst past" melden.
  const ietsVerwacht = [...lijsten.values()].some((l) => l.verwacht.some((s) => normalizeCode(s) !== ''));
  const perioden = Array.isArray(invoer.perioden) ? invoer.perioden : [];
  const weekdays = Array.isArray(invoer.weekdays) ? invoer.weekdays : [];
  const vanWeekdag = (dow: number) =>
    new Set([weekdays[dow], ...perioden.map((p) => p?.weekdays?.[dow])].map((n) => String(n ?? '').trim()).filter(Boolean));

  return (datum: string, voorspelling: { dayType: string; bron: DayTypeBron }, cellen: unknown): LijstHerkenning => {
    const voorspeld = String(voorspelling?.dayType ?? '');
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
    const soort = voorspelling?.bron?.soort;
    if (soort === 'uitzondering' || soort === 'excel') return blijft('vast', vreemd);

    // 2b. De voorspelde lijst is volledig ingevuld: er rijdt iets bij.
    const eigenOpen = computeDayGap(datum, voorspeld, eigen?.verwacht ?? [], codes);
    if (eigenOpen.expected > 0 && eigenOpen.missing.length === 0) return blijft('extra', vreemd);

    // 2c. De lijst die alle geplande diensten kent en het minst open laat.
    const weekdagLijsten = vanWeekdag(dow);
    const rang = (naam: string) => (weekdagLijsten.has(naam) ? 0 : 1);
    const kandidaten: Array<{ naam: string; open: number }> = [];
    for (const [naam, lijst] of lijsten) {
      if (naam === voorspeld || !gepland.every((c) => lijst.kent.has(c))) continue;
      const open = computeDayGap(datum, naam, lijst.verwacht, codes).missing.length;
      if (open <= eigenOpen.missing.length) kandidaten.push({ naam, open });
    }
    kandidaten.sort((a, b) => a.open - b.open || rang(a.naam) - rang(b.naam) || a.naam.length - b.naam.length || a.naam.localeCompare(b.naam));
    if (kandidaten.length > 0) return { dayType: kandidaten[0].naam, soort: 'herkend', voorspeld, vreemd };

    // 2d. Geen lijst past: de voorspelde blijft, met haar open diensten.
    return blijft('geenLijst', vreemd);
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
  return { soort, tekst: `Geen lijst past bij deze dag, onbekend: ${codes}.` };
}
