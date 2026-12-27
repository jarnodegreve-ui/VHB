/**
 * Pure helpers voor dekking/gaten, gedeeld door api/ en src/ (één bron in
 * shared/, geen browser- of Node-afhankelijkheden).
 *
 * Een "gat" = een verwachte dienst (per dag-type ingesteld) die op een
 * concrete dag door niemand is ingevuld in de planning-matrix.
 */

export const normalizeCode = (v: unknown) => String(v ?? '').trim().toLowerCase();

/**
 * Standaard dag-types + standaard weekdag-toewijzing, gebruikt als de planner
 * nog niets zelf ingesteld heeft. dow-index: 0=zondag .. 6=zaterdag.
 */
export const DEFAULT_DAY_TYPES = ['schooldag', 'vakantie', 'zaterdag', 'zondag'] as const;
export const DEFAULT_WEEKDAYS: string[] = ['zondag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'zaterdag'];

/** Een uitzondering: binnen [from,to] (yyyy-mm-dd, inclusief) geldt `dayType`. */
export type DayTypeOverride = { from: string; to: string; dayType: string };

/** Encodeer een uitzondering als opslag-string "from..to|dagtype". */
export function encodeOverride(o: DayTypeOverride): string {
  const from = o.from <= o.to ? o.from : o.to;
  const to = o.from <= o.to ? o.to : o.from;
  return `${from}..${to}|${o.dayType}`;
}

/** Parse uitzonderingen uit opgeslagen strings "from..to|dagtype". */
export function parseOverrides(raw: unknown): DayTypeOverride[] {
  if (!Array.isArray(raw)) return [];
  const out: DayTypeOverride[] = [];
  for (const item of raw) {
    const s = String(item ?? '').trim();
    // De eerste streep scheidt: in een datum staat er nooit een, in de naam van een lijst kan dat wel.
    const bar = s.indexOf('|');
    if (bar < 0) continue;
    const dayType = s.slice(bar + 1).trim();
    const m = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(s.slice(0, bar));
    if (!m || !dayType) continue;
    const [, a, b] = m;
    out.push({ from: a <= b ? a : b, to: a <= b ? b : a, dayType });
  }
  return out;
}

/** Weekdag-toewijzing met ingangsdatum: vanaf `vanaf` (yyyy-mm-dd) geldt deze
 *  toewijzing i.p.v. de basis — bv. het schooljaar-regime vanaf 1 september.
 *  Opgeslagen als reserved key "__weekdagen_<vanaf>__" naast "__weekdagen__".
 */
export type WeekdagPeriode = { vanaf: string; weekdays: string[] };

export const WEEKDAY_PERIOD_KEY_RE = /^__weekdagen_(\d{4}-\d{2}-\d{2})__$/;
export const encodeWeekdagPeriodeKey = (vanaf: string): string => `__weekdagen_${vanaf}__`;

/** De winnende weekdag-periode voor een datum (laatste ingangsdatum ≤ datum),
 *  of null als geen periode past. Eén plek voor de selectieregel — gedeeld
 *  door weekdaysVoorDatum en resolveDayTypeMetBron. */
export function periodeVoorDatum(perioden: WeekdagPeriode[], datum: string): WeekdagPeriode | null {
  let beste: WeekdagPeriode | null = null;
  for (const p of perioden) {
    if (!Array.isArray(p.weekdays) || p.weekdays.length !== 7) continue;
    if (p.vanaf <= datum && (!beste || p.vanaf > beste.vanaf)) beste = p;
  }
  return beste;
}

/** De geldende weekdag-toewijzing voor een datum: de periode met de laatste
 *  ingangsdatum ≤ datum wint; zonder passende periode geldt de basis. */
export function weekdaysVoorDatum(basis: string[], perioden: WeekdagPeriode[], datum: string): string[] {
  return periodeVoorDatum(perioden, datum)?.weekdays ?? basis;
}

/**
 * Bepaal het dag-type van een planning-rij:
 *   1. Expliciet dag-type uit de import (kolom B) wint altijd.
 *   2. Anders: een uitzondering waarvan [from,to] de datum bevat.
 *   3. Anders: het standaard dag-type voor die weekdag (weekdays[dow]).
 * Datum als yyyy-mm-dd; UTC zodat er geen tijdzone-drift op de weekdag zit.
 */
export function resolveDayType(
  rawDayType: unknown,
  sourceDate: string,
  weekdays: string[] = [],
  overrides: DayTypeOverride[] = [],
): string {
  const explicit = String(rawDayType ?? '').trim();
  if (explicit) return explicit;
  const iso = String(sourceDate ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return '';
  for (const o of overrides) {
    if (iso >= o.from && iso <= o.to) return o.dayType;
  }
  const dow = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return String(weekdays[dow] ?? '').trim();
}

/** Waar komt het dag-type van een dag vandaan? Voedt de uitleg op de dekking
 *  ("waarom is dit een schooldag?") — scheelt debuggen bij elke
 *  dienstregelingswissel. */
export type DagtypeZonderLijst = { code: string; label: string };

export type DayTypeBron =
  | { soort: 'excel' }
  /** `code` (11-10): de De Lijn-code van die dag (kolom B of de dagtypekalender) die
   *  deze keuze bevestigt; de dekkingskalender gaf dezelfde periode.
   *  `zonderLijst`: de code heeft in de dekking geen enkele lijst van zijn
   *  periode (examen zonder examenlijst), dus geldt de dekkingskalender.
   *  `anders` (14-12, alleen bij een uitzondering): de code zegt een andere
   *  soort dag dan de uitzondering; de uitzondering gaat voor. */
  | { soort: 'uitzondering'; from: string; to: string; code?: string; zonderLijst?: DagtypeZonderLijst; anders?: DagtypeZonderLijst }
  | { soort: 'periode'; vanaf: string; code?: string; zonderLijst?: DagtypeZonderLijst }
  | { soort: 'basis'; code?: string; zonderLijst?: DagtypeZonderLijst }
  /** De De Lijn-code koos een andere lijst dan de dekkingskalender (shared/dekkingDagtype.ts). */
  | { soort: 'dagtype'; code: string; label: string; naam: string }
  | { soort: 'geen' };

/** Zelfde beslisregels als resolveDayType, maar mét de herkomst erbij. De
 *  beslissing zelf wordt bewust gedelegeerd (resolveDayType + periodeVoorDatum)
 *  zodat de regels maar op één plek bestaan. */
export function resolveDayTypeMetBron(
  rawDayType: unknown,
  sourceDate: string,
  basisWeekdays: string[] = [],
  perioden: WeekdagPeriode[] = [],
  overrides: DayTypeOverride[] = [],
): { dayType: string; bron: DayTypeBron } {
  const explicit = String(rawDayType ?? '').trim();
  if (explicit) return { dayType: explicit, bron: { soort: 'excel' } };
  const iso = String(sourceDate ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return { dayType: '', bron: { soort: 'geen' } };
  for (const o of overrides) {
    if (iso >= o.from && iso <= o.to) {
      return { dayType: o.dayType, bron: { soort: 'uitzondering', from: o.from, to: o.to } };
    }
  }
  const periode = periodeVoorDatum(perioden, iso);
  const dayType = resolveDayType('', iso, periode?.weekdays ?? basisWeekdays, []);
  if (!dayType) return { dayType: '', bron: { soort: 'geen' } };
  return { dayType, bron: periode ? { soort: 'periode', vanaf: periode.vanaf } : { soort: 'basis' } };
}

/** Uitval-redenen die geen afwezigheid zijn: de dienst staat via een ruil op
 *  naam van een account dat uit dienst is of verwijderd (nr. 48, 05-11). De
 *  dekking (server) schrijft ze, scherm en rapport lezen ze. */
export const REDEN_UIT_DIENST = "uit dienst";
export const REDEN_ACCOUNT_VERWIJDERD = "account verwijderd";
export const isUitDienstReden = (reden: string): boolean => reden === REDEN_UIT_DIENST || reden === REDEN_ACCOUNT_VERWIJDERD;

/** De opmerking bij de lijst van een dag (shared/dekkingHerkenning.ts, 14-12):
 *  de planning van die dag bevat een dienst die de voorspelde lijst niet kent.
 *  `herkend` = de dekking koos daarom een andere lijst; `vast` = een
 *  uitzondering of een naam in kolom B bleef staan; `extra` = de voorspelde
 *  lijst blijft en er rijdt iets bij (ze is volledig ingevuld, of de lijst die
 *  alles kent laat meer open); `geenLijst` = geen enkele lijst kent alle
 *  geplande diensten. `tekst` is de zin voor het scherm. Een
 *  opmerking is geen gat: ze telt niet mee in de badge, de mail of de push. */
export type DagOpmerking = { soort: 'herkend' | 'vast' | 'extra' | 'geenLijst'; tekst: string };

/** Wie een opengevallen dienst nog op naam heeft, en waarom die persoon hem niet
 *  rijdt. `id` is wie de dienst nu heeft, na eerdere ruilen: langs dat id zet
 *  een admin hem over. `vast`: overzetten kan niet (het account is verwijderd,
 *  of een dienst die alleen als code bestaat staat bij iemand die niet op het
 *  bord staat), de zin voor het scherm zegt wat er eerst moet gebeuren. Geen van
 *  beide: de dienst heeft geen rijen in de planning en wordt toegewezen als een
 *  dienst op niemand. */
export type Uitval = { id?: string; name: string; reason: string; vast?: string };

/** Wat er moet gebeuren met een dienst die niemand kan overzetten. Alleen de
 *  server gebruikt deze zin; het scherm krijgt ze mee in `vast`. */
export const WISSEL_EERST_TERUG = 'Een admin draait eerst de wissel terug, in de Maandplanning bij de chauffeur die de dienst weggaf of via Dienstruil.';

export type DayGap = {
  date: string;
  dayType: string;
  /** aantal verwachte diensten voor dit dag-type */
  expected: number;
  /** hoeveel daarvan ingevuld zijn */
  covered: number;
  /** dienstnummers die ontbreken (niet toegekend die dag) */
  missing: string[];
  /** Per opengevallen dienst (genormaliseerde code): wie viel uit en waarom.
   *  Alleen gevuld als het gat door een goedgekeurde afwezigheid komt (reden
   *  ziek, verlof, klein verlet) of doordat de dienst via een ruil op naam
   *  staat van een account dat uit dienst is of verwijderd (reden "uit
   *  dienst", "account verwijderd"; 05-11). Een dienst die nooit toegewezen
   *  was, heeft geen uitval-info. */
  uitval?: Record<string, Uitval>;
  /** Per verwachte dienst (genormaliseerde code) die GEEN gat meer is doordat
   *  een collega hem overnam van een afwezige: wie viel uit, waarom, en wie
   *  rijdt hem nu (doorgevoerde ruil of handmatige wissel). Alleen voor vandaag
   *  en later, zoals `uitval`. Voedt het rapport Openstaande diensten
   *  ("ingevuld door"); de dekking zelf toont alleen wat nog open staat. */
  opgevangen?: Record<string, { name: string; reason: string; door: string }>;
  /** Herkomst van het dag-type (uitleg-tooltip); ouder cachemateriaal mist dit veld.
   *  Bij een herkende lijst (`opmerking.soort === 'herkend'`) beschrijft de
   *  herkomst de voorspelde lijst, niet de lijst in `dayType`. */
  bron?: DayTypeBron;
  /** Alleen op een dag waar een dienst gepland staat die de voorspelde lijst niet kent. */
  opmerking?: DagOpmerking;
};

/** Eén dag-type waarvan de verwachtingslijst niet spoort met wat er in de
 *  planning-matrix echt gereden wordt. `nooitGereden` = verwacht maar op geen
 *  enkele dag van dit type aanwezig (structureel fantoom-gat, zoals 2114 op
 *  dinsdag na de schooljaarswissel); `nietVerwacht` = dienst-achtige code die
 *  op minstens de helft van de dagen gereden wordt maar niet in de lijst
 *  staat (zoals 2515/2517 op vrijdag). */
export type VerwachtingAfwijking = {
  dayType: string;
  dagen: number;
  nooitGereden: string[];
  nietVerwacht: Array<{ code: string; dagen: number }>;
};

/** Vergelijk de verwachtingslijsten met de praktijk in de matrix-rijen.
 *  Alleen cijfercodes (3-4 cijfers) tellen als "gereden maar niet verwacht" —
 *  vrij/ziek/EEK-codes zouden de lijst anders vervuilen. */
export function vergelijkVerwachtingenMetPraktijk(
  rows: Array<{ source_date?: unknown; day_type?: unknown; assignments?: unknown }>,
  expectationsByDayType: Record<string, string[]>,
  basisWeekdays: string[],
  perioden: WeekdagPeriode[],
  overrides: DayTypeOverride[],
): VerwachtingAfwijking[] {
  const DIENSTCODE_RE = /^\d{3,4}$/;
  const perType = new Map<string, { dagen: number; aanwezig: Map<string, number>; extra: Map<string, number> }>();
  for (const r of rows) {
    const date = String(r.source_date ?? '');
    const dayType = resolveDayType(r.day_type, date, weekdaysVoorDatum(basisWeekdays, perioden, date), overrides);
    if (!dayType) continue;
    const expected = expectationsByDayType[dayType];
    if (!Array.isArray(expected) || expected.length === 0) continue;
    const expectedSet = new Set(expected.map(normalizeCode));
    let entry = perType.get(dayType);
    if (!entry) {
      entry = { dagen: 0, aanwezig: new Map(), extra: new Map() };
      perType.set(dayType, entry);
    }
    entry.dagen += 1;
    const assignments = r.assignments && typeof r.assignments === 'object' && !Array.isArray(r.assignments)
      ? (r.assignments as Record<string, unknown>)
      : {};
    const opDezeDag = new Set<string>();
    for (const v of Object.values(assignments)) {
      const code = normalizeCode(v);
      if (!code || opDezeDag.has(code)) continue;
      opDezeDag.add(code);
      if (expectedSet.has(code)) entry.aanwezig.set(code, (entry.aanwezig.get(code) ?? 0) + 1);
      else if (DIENSTCODE_RE.test(code)) entry.extra.set(code, (entry.extra.get(code) ?? 0) + 1);
    }
  }
  const out: VerwachtingAfwijking[] = [];
  for (const [dayType, e] of perType) {
    // Minstens 2 dagen van dit type in het venster: bij één dag is elk
    // incidenteel gat meteen "structureel" en elke invaldienst een
    // "afwijking" — dat is dekking-lijst-werk, geen verwachtingsprobleem.
    if (e.dagen < 2) continue;
    const expected = expectationsByDayType[dayType] ?? [];
    const seen = new Set<string>();
    const nooitGereden: string[] = [];
    for (const s of expected) {
      const key = normalizeCode(s);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      if (!e.aanwezig.has(key)) nooitGereden.push(s);
    }
    const drempel = Math.max(2, Math.ceil(e.dagen / 2));
    const nietVerwacht = [...e.extra.entries()]
      .filter(([, dagen]) => dagen >= drempel)
      .map(([code, dagen]) => ({ code, dagen }))
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
    if (nooitGereden.length > 0 || nietVerwacht.length > 0) {
      out.push({ dayType, dagen: e.dagen, nooitGereden, nietVerwacht });
    }
  }
  return out.sort((a, b) => a.dayType.localeCompare(b.dayType));
}

/** Bereken ontbrekende diensten voor één dag. */
export function computeDayGap(
  date: string,
  dayType: string,
  expectedServiceNumbers: string[],
  assignmentValues: string[],
): DayGap {
  const assigned = new Set(assignmentValues.map(normalizeCode));
  // Dedupe op genormaliseerde sleutel (en negeer lege entries) zodat een
  // dubbel ingestelde verwachting niet dubbel telt; bewaar wel de originele
  // schrijfwijze voor weergave.
  const seen = new Set<string>();
  const expectedUnique: string[] = [];
  for (const s of expectedServiceNumbers) {
    const key = normalizeCode(s);
    if (key.length === 0 || seen.has(key)) continue;
    seen.add(key);
    expectedUnique.push(s);
  }
  const missing = expectedUnique.filter((s) => !assigned.has(normalizeCode(s)));
  return {
    date,
    dayType,
    expected: expectedUnique.length,
    covered: expectedUnique.length - missing.length,
    missing,
  };
}

/** Eén voorgestelde verwachtingslijst: per dag-type de cijfercodes die op
 *  minstens de helft van de dagen van dat type gereden worden. Afgeleid uit
 *  de praktijk zelf — dezelfde bron als vergelijkVerwachtingenMetPraktijk,
 *  zodat voorstel en check per definitie dezelfde taal spreken. */
export type VerwachtingVoorstel = {
  dayType: string;
  dagen: number;
  codes: Array<{ code: string; dagen: number }>;
};

export function stelVerwachtingenVoor(
  rows: Array<{ source_date?: unknown; day_type?: unknown; assignments?: unknown }>,
  basisWeekdays: string[],
  perioden: WeekdagPeriode[],
  overrides: DayTypeOverride[],
): VerwachtingVoorstel[] {
  const DIENSTCODE_RE = /^\d{3,4}$/;
  const perType = new Map<string, { dagen: number; telling: Map<string, { code: string; dagen: number }> }>();
  for (const r of rows) {
    const date = String(r.source_date ?? '');
    const dayType = resolveDayType(r.day_type, date, weekdaysVoorDatum(basisWeekdays, perioden, date), overrides);
    if (!dayType) continue;
    let entry = perType.get(dayType);
    if (!entry) {
      entry = { dagen: 0, telling: new Map() };
      perType.set(dayType, entry);
    }
    entry.dagen += 1;
    const assignments = r.assignments && typeof r.assignments === 'object' && !Array.isArray(r.assignments)
      ? (r.assignments as Record<string, unknown>)
      : {};
    const gezien = new Set<string>();
    for (const v of Object.values(assignments)) {
      const raw = String(v ?? '').trim();
      const key = normalizeCode(raw);
      if (!key || gezien.has(key) || !DIENSTCODE_RE.test(key)) continue;
      gezien.add(key);
      const t = entry.telling.get(key);
      if (t) t.dagen += 1;
      else entry.telling.set(key, { code: raw, dagen: 1 });
    }
  }
  const out: VerwachtingVoorstel[] = [];
  for (const [dayType, e] of perType) {
    // Zelfde kleine-steekproef-regel als de check: één dag zegt niets.
    if (e.dagen < 2) continue;
    const drempel = Math.ceil(e.dagen / 2);
    const codes = [...e.telling.values()]
      .filter((c) => c.dagen >= drempel)
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
    if (codes.length > 0) out.push({ dayType, dagen: e.dagen, codes });
  }
  return out.sort((a, b) => a.dayType.localeCompare(b.dayType));
}
