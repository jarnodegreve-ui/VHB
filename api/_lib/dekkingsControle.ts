import { kalenderUitDekking, type DagtypeKalender } from "../../shared/dagtype.js";
import { perDagVan } from "../../shared/dagtypeKalender.js";
import { dekkingDagtypeVanDag } from "../../shared/dekkingDagtype.js";
import { maakLijstHerkenner, opmerkingBij } from "../../shared/dekkingHerkenning.js";
import { DEFAULT_WEEKDAYS, parseOverrides, vergelijkVerwachtingenMetPraktijk, WEEKDAY_PERIOD_KEY_RE, type WeekdagPeriode } from "../../shared/coverageGaps.js";
import { getCoverageExpectations, getDagtypeKalender, laadDekkingCodeKoppeling } from "./storage.js";

/**
 * Welke lijst van verwachte diensten geldt op een dag (`dekkingNamen`), en wat
 * wijkt er in een reeks dagen van die lijsten af (`berekenVerwachtingsCheck`)?
 * Zonder routes, zodat het import-voorbeeld van de planning dezelfde controle
 * doet zonder coverageRoutes.ts te laden. De gatenlus waarnaar hieronder
 * verwezen wordt, is `berekenDekking` in dekkingsGaten.ts.
 */

// Gereserveerde sleutels in coverage_expectations om de weekdag-toewijzing en
// de uitzonderingen op te slaan — zo is er geen aparte tabel/migratie nodig.
// Ze worden nooit als echt dag-type getoond.
export const COVERAGE_WEEKDAYS_KEY = "__weekdagen__";
export const COVERAGE_OVERRIDES_KEY = "__uitzonderingen__";
// Behandel élke __...__ sleutel als gereserveerd: zo vervuilen ook oudere
// interne sleutels (bv. een vroegere __vakantieperiodes__) de dag-type-lijst niet.
export const isReservedCoverageKey = (k: string) => /^__.+__$/.test(k);
/** Periode-toewijzingen uit de opgeslagen config: __weekdagen_<vanaf>__ → 7 dag-types. */
export const parseWeekdagPerioden = (stored: Record<string, string[]>): WeekdagPeriode[] =>
  Object.entries(stored)
    .flatMap(([k, v]) => {
      const m = WEEKDAY_PERIOD_KEY_RE.exec(k);
      return m && Array.isArray(v) && v.length === 7
        ? [{ vanaf: m[1], weekdays: v.map((s) => String(s ?? "")) }]
        : [];
    })
    .sort((a, b) => a.vanaf.localeCompare(b.vanaf));

/** De lijstnamen van de dekking: alle niet-gereserveerde sleutels. */
const lijstNamenVan = (stored: Record<string, unknown>): string[] => Object.keys(stored).filter((k) => !isReservedCoverageKey(k));

/** Dekking op De Lijn-codes (11-10, shared/dekkingDagtype.ts): kolom B van de
 *  matrix of de dagtypekalender draagt een code, en die wijst naar een van de
 *  eigen lijsten van de dekking. Eén lezing van kalender en koppeling, dan
 *  per rij de naam. `metNaam` geeft de rijen terug met die naam in day_type,
 *  zodat de pure berekeningen (check, voorstel) er gewoon op rekenen.
 *
 *  Sinds 14-12 herkent de dag daarna zijn lijst uit wat er gepland staat
 *  (shared/dekkingHerkenning.ts): staat er een dienst die de voorspelde lijst
 *  niet kent, dan kan een andere lijst gelden, en dan reist er een opmerking
 *  mee. Dit is de enige plek waar dat gebeurt, zodat het scherm, de check, het
 *  import-voorbeeld, het lijstenvoorstel, de badge, Vandaag, de dagmail, de
 *  push en het rapport dezelfde lijst zien. De herkenning leest de ruwe cellen
 *  van de rij (`assignments`), ook die van afwezigen. */
type DekkingRij = { source_date?: unknown; day_type?: unknown; assignments?: unknown };

export async function dekkingNamen(stored: Record<string, unknown>) {
  // De dekkingsconfig is al gelezen (`stored`): de kalender komt daaruit, de
  // dagtypekalender en de koppeling in één keer ernaast. Een leesfout van een
  // van beide laat de dekking niet vallen (zoals laadDagtypeKalender).
  const [dagen, koppeling] = await Promise.all([
    getDagtypeKalender().catch((err) => {
      console.warn("Dagtypekalender niet gelezen:", (err as { message?: unknown })?.message ?? err);
      return [];
    }),
    laadDekkingCodeKoppeling(),
  ]);
  const kalender: DagtypeKalender = { ...kalenderUitDekking(stored), perDag: perDagVan(dagen) };
  const lijstNamen = lijstNamenVan(stored);
  const herken = maakLijstHerkenner({
    lijsten: Object.fromEntries(lijstNamen.map((n) => [n, stored[n]])),
    weekdays: kalender.weekdays,
    perioden: kalender.perioden,
  });
  const voorRij = (r: DekkingRij) => {
    const datum = String(r.source_date ?? "");
    const voorspeld = dekkingDagtypeVanDag({ datum, rawDayType: r.day_type, kalender, lijstNamen, koppeling });
    // Alleen een rij in de gewone vorm (naam → code): een lijst leest de
    // gatenlus hieronder ook niet, en beide moeten dezelfde cellen zien.
    const herkend = herken(datum, voorspeld, Array.isArray(r.assignments) ? null : r.assignments);
    const opmerking = opmerkingBij(herkend, String(r.day_type ?? "").trim() !== "");
    // De herkomst blijft die van de voorspelde lijst; bij een herkende lijst
    // zegt de opmerking wat de planning ervan maakte.
    return { dayType: herkend.dayType, bron: voorspeld.bron, ...(opmerking ? { opmerking } : {}) };
  };
  const metNaam = <T extends DekkingRij>(rows: T[]): T[] => rows.map((r) => ({ ...r, day_type: voorRij(r).dayType }));
  return { voorRij, metNaam };
}

/** Verwachtingen-vs-praktijk over een set matrix-rijen, met de opgeslagen
 *  dekking-config. Gedeeld door GET /api/coverage-expectation-check (rijen uit
 *  de database) en de import-preview (rijen uit het geüploade bestand). */
export async function berekenVerwachtingsCheck(rows: Array<{ source_date?: unknown; day_type?: unknown; assignments?: unknown }>) {
  const stored = await getCoverageExpectations();
  const weekdaysRaw = Array.isArray(stored[COVERAGE_WEEKDAYS_KEY]) ? stored[COVERAGE_WEEKDAYS_KEY] : null;
  const weekdays = weekdaysRaw && weekdaysRaw.length === 7 ? weekdaysRaw.map((s) => String(s ?? "")) : [...DEFAULT_WEEKDAYS];
  const { metNaam } = await dekkingNamen(stored);
  return vergelijkVerwachtingenMetPraktijk(
    metNaam(rows),
    Object.fromEntries(Object.entries(stored).filter(([k]) => !isReservedCoverageKey(k))),
    weekdays,
    parseWeekdagPerioden(stored),
    parseOverrides(stored[COVERAGE_OVERRIDES_KEY]),
  );
}
