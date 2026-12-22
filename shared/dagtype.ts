/**
 * Dagtypes van De Lijn en afwijkende diensttijden per dagtype (10-10-2026,
 * keuze Jarno: de schoolritten rijden op woensdag een korter namiddagdeel, en
 * het dagtype is het model waar het portaal verder op bouwt).
 *
 * De Lijn kent elke dag een dagtypecode toe: periode × weekdag. Periode 2 is
 * schooldag (21 = maandag … 25 = vrijdag), 3 schoolvakantie (31-35), 4 juli en
 * augustus (41-45), 5 examen (51-55); 26 zaterdag, 27 zondag, 28 feestdag.
 * Dezelfde lijst staat in public.dagtype_codes (ET-import). De planningsmatrix
 * draagt de code per dag mee in day_type, maar niet altijd: dan leidt
 * `dagtypeVanDag` ze af uit de dekkingskalender en de weekdag.
 *
 * Een dienst in het dienstoverzicht heeft gewone tijden en nul of meer
 * afwijkingen (`varianten`): elk een lijstje dagtypes met een volledige set
 * tijden, delen en loopnummers. `tijdenOpDag` kiest per dag de juiste set.
 * Zuiver: geen zod, geen I/O, gedeeld door server en browser.
 */
import {
  DEFAULT_WEEKDAYS, WEEKDAY_PERIOD_KEY_RE, parseOverrides, resolveDayTypeMetBron,
  type DayTypeOverride, type WeekdagPeriode,
} from './coverageGaps.js';
import { normaliseerTijd } from './tijdNotatie.js';

// --- De lijst ----------------------------------------------------------------

/** Weekdagen in de volgorde van Date.getUTCDay (0 = zondag). */
export const WEEKDAG_NAAM = ['Zondag', 'Maandag', 'Dinsdag', 'Woensdag', 'Donderdag', 'Vrijdag', 'Zaterdag'] as const;
export const WEEKDAG_KORT = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'] as const;

export type DagtypeGroep = 'Schooldag' | 'Schoolvakantie' | 'Juli en augustus' | 'Examen' | 'Weekend en feestdag';
export type Dagtype = { code: string; label: string; groep: DagtypeGroep };

const PERIODES: ReadonlyArray<{ cijfer: string; groep: DagtypeGroep; achtervoegsel: string }> = [
  { cijfer: '2', groep: 'Schooldag', achtervoegsel: 'schooldag' },
  { cijfer: '3', groep: 'Schoolvakantie', achtervoegsel: 'schoolvakantie' },
  { cijfer: '4', groep: 'Juli en augustus', achtervoegsel: 'juli-augustus' },
  { cijfer: '5', groep: 'Examen', achtervoegsel: 'examen' },
];

/** Alle dagtypes, in de volgorde van de keuzelijst: per periode maandag tot
 *  vrijdag, dan zaterdag, zondag en feestdag. Labels zoals De Lijn ze noemt. */
export const DAGTYPES: readonly Dagtype[] = [
  ...PERIODES.flatMap((p) => [1, 2, 3, 4, 5].map((dag) => ({ code: `${p.cijfer}${dag}`, label: `${WEEKDAG_NAAM[dag]} ${p.achtervoegsel}`, groep: p.groep }))),
  { code: '26', label: 'Zaterdag', groep: 'Weekend en feestdag' },
  { code: '27', label: 'Zondag', groep: 'Weekend en feestdag' },
  { code: '28', label: 'Feestdag', groep: 'Weekend en feestdag' },
];

const LABEL_PER_CODE: Readonly<Record<string, string>> = Object.fromEntries(DAGTYPES.map((d) => [d.code, d.label]));

/**
 * De dagtypes die een afwijking kan dragen (controle-ronde 10-10, punt 3;
 * dagtypekalender 11-10): schooldag, schoolvakantie en examen uit de
 * dagtypekalender of de matrixcode, zaterdag en zondag ook uit de weekdag.
 * Feestdag (28) rijdt de zondagregeling en juli-augustus (41-45) de
 * schoolvakantieregeling (dienstregelingCode): een afwijking voor die dagen
 * hoort op 27 respectievelijk 31-35, dus die twee groepen biedt de keuzelijst
 * niet aan.
 */
export const KIESBARE_DAGTYPES: ReadonlySet<string> = new Set(['21', '22', '23', '24', '25', '31', '32', '33', '34', '35', '51', '52', '53', '54', '55', '26', '27']);

/** Welke dienstregeling op een dagtype rijdt: een feestdag (28) rijdt de
 *  zondagregeling (27), juli en augustus (41-45) rijden de schoolvakantie-
 *  regeling (31-35, zoals `klasse` in dekkingDagtype.ts 4 als 3 telt), de
 *  rest zichzelf. Zo hoeft een dienst nooit een aparte afwijking voor
 *  feestdagen (kalender van Jarno, 11-10) of voor de zomer: de planningsmatrix
 *  draagt in juli en augustus 41-45 en wint van de kalender, en zonder deze
 *  vouw vond een dienst op die dagen nooit zijn vakantievariant en reed hij de
 *  schooldagtijden terwijl het bord een vakantiecode toonde (controle-ronde
 *  04-11, punt 5). Alleen het vinden van de variant vouwt; kalender, bord en
 *  dekking tonen de code zelf. */
export const dienstregelingCode = (typedag: string): string =>
  typedag === '28' ? '27' : /^4[1-5]$/.test(typedag) ? `3${typedag[1]}` : typedag;
export const isKiesbaarDagtype = (code: string): boolean => KIESBARE_DAGTYPES.has(code);

/** De dagtypes per groep, in de volgorde van de keuzelijst (het scherm). */
export const DAGTYPE_GROEPEN: ReadonlyArray<{ groep: DagtypeGroep; dagtypes: readonly Dagtype[] }> = (
  ['Schooldag', 'Schoolvakantie', 'Juli en augustus', 'Examen', 'Weekend en feestdag'] as const
).map((groep) => ({ groep, dagtypes: DAGTYPES.filter((d) => d.groep === groep) }));

/** Korte vorm voor chips en kolommen: "wo", "za", "zo", "feest"; onbekend = de code. */
export const dagtypeKort = (code: string): string => {
  if (code === '26') return 'za';
  if (code === '27') return 'zo';
  if (code === '28') return 'feest';
  const dag = Number(code[1]);
  return isDagtypeCode(code) && dag >= 1 && dag <= 5 ? WEEKDAG_KORT[dag] : code;
};

/** De periode van een code als woord, zonder de weekdag: "schooldag",
 *  "schoolvakantie", "juli-augustus", "examen", "zaterdag", "zondag", "feestdag". */
export const dagtypePeriode = (code: string): string => {
  if (!isDagtypeCode(code)) return '';
  if (code === '26') return 'zaterdag';
  if (code === '27') return 'zondag';
  if (code === '28') return 'feestdag';
  return PERIODES.find((p) => p.cijfer === code[0])?.achtervoegsel ?? '';
};

/** Korte tekst van een lijstje codes, per periode gegroepeerd: "wo",
 *  "wo, do", "vakantie ma, di", "examen vr", "za, zo, feest". Schooldagen
 *  krijgen geen voorvoegsel: dat is de gewone week. */
export const dagtypesKort = (codes: readonly string[]): string => {
  const per = new Map<string, string[]>();
  for (const code of [...codes].sort()) {
    const periode = code === '26' || code === '27' || code === '28' ? 'weekend' : code[0];
    per.set(periode, [...(per.get(periode) ?? []), dagtypeKort(code)]);
  }
  const VOORVOEGSEL: Record<string, string> = { '2': '', '3': 'vakantie ', '4': 'juli-aug ', '5': 'examen ', weekend: '' };
  return ['2', '3', '4', '5', 'weekend']
    .filter((periode) => per.has(periode))
    .map((periode) => `${VOORVOEGSEL[periode]}${per.get(periode)!.join(', ')}`)
    .join(' · ');
};

export const isDagtypeCode = (v: unknown): v is string => typeof v === 'string' && LABEL_PER_CODE[v] !== undefined;

/** "Woensdag schooldag", of "Dagtype 99" voor een onbekende code. */
export const dagtypeLabel = (code: string): string => LABEL_PER_CODE[code] ?? `Dagtype ${code}`;

// --- Welk dagtype is een dag? -------------------------------------------------

/** De dekkingskalender zoals de dekking ze bijhoudt (de weekdag-toewijzing,
 *  de periodes met ingangsdatum en de uitzonderingen), plus sinds 11-10 de
 *  dagtypekalender van Jarno per dag (shared/dagtypeKalender.ts). */
export type DagtypeKalender = {
  weekdays: string[];
  perioden: WeekdagPeriode[];
  overrides: DayTypeOverride[];
  /** Per 'JJJJ-MM-DD' de De Lijn-code en het verlofmaximum; ontbreekt = geen dagtypekalender geladen. */
  perDag?: Readonly<Record<string, { typedag: string; maxVerlof: number | null }>>;
};

const WEEKDAGEN_SLEUTEL = '__weekdagen__';
const UITZONDERINGEN_SLEUTEL = '__uitzonderingen__';

/** De kalender uit de opgeslagen dekkingsconfig (coverage_expectations):
 *  dezelfde gereserveerde sleutels als api/_lib/dekkingsControle.ts. */
export function kalenderUitDekking(stored: Record<string, unknown>): DagtypeKalender {
  const weekdaysRaw = stored[WEEKDAGEN_SLEUTEL];
  const weekdays = Array.isArray(weekdaysRaw) && weekdaysRaw.length === 7 ? weekdaysRaw.map((s) => String(s ?? '')) : [...DEFAULT_WEEKDAYS];
  const perioden: WeekdagPeriode[] = Object.entries(stored)
    .flatMap(([k, v]) => {
      const m = WEEKDAY_PERIOD_KEY_RE.exec(k);
      return m && Array.isArray(v) && v.length === 7 ? [{ vanaf: m[1], weekdays: v.map((s) => String(s ?? '')) }] : [];
    })
    .sort((a, b) => a.vanaf.localeCompare(b.vanaf));
  return { weekdays, perioden, overrides: parseOverrides(stored[UITZONDERINGEN_SLEUTEL]) };
}

/** excel = de code in de planningsmatrix, kalender = de dagtypekalender,
 *  dekking = afgeleid uit de dekkingsconfig, weekdag = zonder enige bron. */
export type DagtypeBron = 'excel' | 'kalender' | 'dekking' | 'weekdag' | 'geen';

/** De periode (of het weekendtype) die in de naam van een dekkingsdagtype
 *  zit. De planner kiest die namen zelf ("vakantieperiode ma/di/wo",
 *  "schooldag dinsdag", "woensdag", "herfstverlof"): daarom op trefwoord, niet
 *  op gelijkheid. Een feestdag heet in de dekking vaak "zondag" (het
 *  zondagregime) en wordt dan 27; alleen "feest" in de naam geeft 28. */
export const periodeUitNaam = (naam: string): string => {
  const n = naam.toLowerCase();
  if (/feest/.test(n)) return '28';
  if (/zondag/.test(n)) return '27';
  if (/zaterdag/.test(n)) return '26';
  if (/juli|augustus|zomer/.test(n)) return '4';
  if (/examen/.test(n)) return '5';
  if (/vakantie|verlof|kerst|paas|pasen|krokus|herfst/.test(n)) return '3';
  return '2';
};

const weekdagVan = (datum: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(datum ?? '').trim());
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  // Een echte kalenderdag: "2026-02-30" schuift anders stil door naar 2 maart.
  if (Number.isNaN(d.getTime()) || d.getUTCMonth() + 1 !== Number(m[2]) || d.getUTCDate() !== Number(m[3])) return null;
  return d.getUTCDay();
};

/**
 * De De Lijn-dagtypecode van een dag.
 *   1. De code uit de planningsmatrix (kolom day_type) wint, als het er een is.
 *      Staat daar een naam ("vakantie", "zondag"), dan telt die zoals de
 *      dekking ze telt: als het dagtype van die dag, op trefwoord.
 *   2. Anders de dagtypekalender van Jarno (shared/dagtypeKalender.ts), als
 *      die de dag kent. De kalender wint nooit van de matrix (keuze Jarno
 *      11-10): een verschil is een opmerking in het beheerscherm.
 *   3. Anders de dekkingskalender: haar dagtype van die dag zegt de periode
 *      (schooldag, vakantie, juli-augustus, examen, of een weekend- of
 *      feestdagtype), de weekdag doet de rest.
 *   4. Zonder kalender: weekend op de weekdag, elke andere dag een schooldag.
 */
export function dagtypeVanDag(datum: string, excelDagtype?: unknown, kalender?: DagtypeKalender | null): { code: string | null; bron: DagtypeBron } {
  const expliciet = String(excelDagtype ?? '').trim();
  if (isDagtypeCode(expliciet)) return { code: expliciet, bron: 'excel' };
  const dow = weekdagVan(datum);
  if (dow === null) return { code: null, bron: 'geen' };
  const uitKalender = kalender?.perDag?.[datum];
  if (!expliciet && uitKalender && isDagtypeCode(uitKalender.typedag)) return { code: uitKalender.typedag, bron: 'kalender' };
  // Zelfde beslisregels als de dekking (resolveDayTypeMetBron): een naam uit
  // kolom B wint, dan de uitzonderingen, dan de periode of de basis.
  const naam = kalender
    ? resolveDayTypeMetBron(expliciet, datum, kalender.weekdays, kalender.perioden, kalender.overrides).dayType
    : expliciet;
  const periode = naam ? periodeUitNaam(naam) : '2';
  const bron: DagtypeBron = expliciet ? 'excel' : naam ? 'dekking' : 'weekdag';
  if (periode.length === 2) return { code: periode, bron };
  if (dow === 6) return { code: '26', bron };
  if (dow === 0) return { code: '27', bron };
  return { code: `${periode}${dow}`, bron };
}

// --- Tijden ------------------------------------------------------------------

/** De tijdnotatie staat in shared/tijdNotatie.ts (eigen bestand, zie daar waarom). */
export { normaliseerTijd } from './tijdNotatie.js';

/** Een loopnummer is kort; langer is geen loopnummer (servergrens, punt 16). */
const LOOP_MAX = 20;

// --- Tijden per dagtype ---------------------------------------------------------

/** De velden van een dienst waar de planning-opbouw naar kijkt, per deel. */
export const DIENST_TIJD_VELDEN = [
  'startTime', 'endTime', 'loopnr',
  'startTime2', 'endTime2', 'loopnr2',
  'startTime3', 'endTime3', 'loopnr3',
] as const;
export type DienstTijdVeld = (typeof DIENST_TIJD_VELDEN)[number];
export type DienstTijden = Partial<Record<DienstTijdVeld, string | null | undefined>>;

/** Eén afwijking: op deze dagtypes gelden déze tijden, delen en loopnummers
 *  (een volledige set; wat ontbreekt is leeg, niet "zoals gewoon"). */
export type DienstVariant = DienstTijden & { dagtypes: string[] };

export type MetVarianten = DienstTijden & { varianten?: DienstVariant[] | null };

const tekst = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());

/** Alleen de tijdvelden van een dienst of variant, genormaliseerd: een tijd
 *  die geen tijd is valt weg, een loopnummer wordt getrimd en begrensd;
 *  leeg = weggelaten. */
export const tijdenVan = (bron: DienstTijden): DienstTijden => {
  const uit: DienstTijden = {};
  for (const veld of DIENST_TIJD_VELDEN) {
    const w = tekst(bron[veld]);
    if (!w) continue;
    if (veld.startsWith('loopnr')) uit[veld] = w.slice(0, LOOP_MAX);
    else {
      const tijd = normaliseerTijd(w);
      if (tijd) uit[veld] = tijd;
    }
  }
  return uit;
};

/** Deel 1 met begin én einde, zoals bij een gewone dienst (het formulier
 *  eist het ook, controle-ronde 10-10, punt 12); anders is het geen set tijden. */
const heeftTijden = (t: DienstTijden): boolean => Boolean(t.startTime && t.endTime);

/**
 * Varianten zoals ze opgeslagen en vergeleken worden: alleen bekende
 * dagtypecodes, elk hoogstens in één variant (de eerste wint), zonder lege
 * varianten en zonder varianten zonder deel 1 (een afwijking "rijdt niet"
 * bestaat niet: dan hoort de code niet in de matrix); undefined als er niets
 * overblijft.
 */
export function variantenSchoon(raw: unknown): DienstVariant[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const gezien = new Set<string>();
  const uit: DienstVariant[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { dagtypes } = item as { dagtypes?: unknown };
    const codes = (Array.isArray(dagtypes) ? dagtypes : [])
      .map((c) => tekst(c))
      .filter((c) => isDagtypeCode(c) && !gezien.has(c));
    if (codes.length === 0) continue;
    const tijden = tijdenVan(item as DienstTijden);
    if (!heeftTijden(tijden)) continue;
    for (const c of codes) gezien.add(c);
    uit.push({ dagtypes: [...new Set(codes)], ...tijden });
  }
  return uit.length > 0 ? uit : undefined;
}

/** De variant die op dit dagtype geldt, of null. */
export const variantVoor = (dienst: MetVarianten, dagtype: string | null | undefined): DienstVariant | null =>
  (dagtype && variantenSchoon(dienst.varianten)?.find((v) => v.dagtypes.includes(dagtype))) || null;

/** De tijden, delen en loopnummers die op een dag gelden: de variant van de
 *  dienstregeling die op dat dagtype rijdt (een feestdag rijdt als zondag,
 *  juli en augustus als schoolvakantie), anders de gewone tijden. Zonder
 *  dagtype altijd de gewone. */
export function tijdenOpDag(dienst: MetVarianten, dagtype: string | null | undefined): DienstTijden {
  // Eerst de code zelf (een opgeslagen variant op 41-45 of 28 blijft zo
  // bereikbaar), dan de dienstregeling die op dat dagtype rijdt.
  const variant = dagtype ? (variantVoor(dienst, dagtype) ?? variantVoor(dienst, dienstregelingCode(dagtype))) : null;
  return tijdenVan(variant ?? dienst);
}

/** Vaste tekstafdruk van de varianten voor vergelijkingen (versies, "is het
 *  dienstoverzicht inhoudelijk gewijzigd?"): volgorde-onafhankelijk, leeg
 *  zonder varianten. */
export function variantenAfdruk(raw: unknown): string {
  const varianten = variantenSchoon(raw) ?? [];
  return varianten
    .map((v) => `${[...v.dagtypes].sort().join(',')}:${DIENST_TIJD_VELDEN.map((veld) => tekst(v[veld])).join('|')}`)
    .sort()
    .join(';');
}

/** "07:10–08:40, 12:05–13:10 (loop 4612)": de delen van een set tijden. */
export const delenTekst = (t: DienstTijden): string => {
  const paren: Array<[string, string, string]> = [
    [tekst(t.startTime), tekst(t.endTime), tekst(t.loopnr)],
    [tekst(t.startTime2), tekst(t.endTime2), tekst(t.loopnr2)],
    [tekst(t.startTime3), tekst(t.endTime3), tekst(t.loopnr3)],
  ];
  return paren
    .filter(([s, e]) => s && e)
    .map(([s, e, loop]) => `${s}–${e}${loop ? ` (loop ${loop})` : ''}`)
    .join(', ');
};

/** Leesbare tekst van één variant: "Woensdag schooldag: 07:10–08:40, 12:05–13:10". */
export const variantTekst = (v: DienstVariant): string =>
  `${v.dagtypes.map(dagtypeLabel).join(', ')}: ${delenTekst(v) || 'geen tijden'}`;

/** Leesbare tekst van alle varianten, gescheiden door "; "; leeg zonder varianten. */
export const variantenTekst = (raw: unknown): string => (variantenSchoon(raw) ?? []).map(variantTekst).join('; ');
