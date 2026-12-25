import { DAG_DMJ } from "../helpers.js";
import { isHandmatigeRuil, persoonsVerloop } from "../../../shared/ruilVerloop.js";
import { normaliseerTijd } from "../../../shared/tijdNotatie.js";

export type MeldingTekst = { titel: string; body: string };

/** Wat de tekst van een ruil leest, zoals de opslag het geeft. */
export type RuilVoorMelding = {
  requesterId?: unknown;
  targetDriverId?: unknown;
  swapType?: unknown;
  shiftDate?: unknown;
  shiftLine?: unknown;
  returnDate?: unknown;
  returnCode?: unknown;
  /** Alleen gelezen om een handmatige wissel van de planning te herkennen
   *  (`isHandmatigeRuil`); de reden zelf komt nooit in de tekst. */
  reason?: unknown;
};

/** Namen van de twee chauffeurs van de ruil; leeg of onbekend mag. */
export type RuilNamen = { aanvrager?: string | null; collega?: string | null };

/** Naam bij een gebruikers-id voor de tekst van een melding; onbekend blijft
 *  leeg, zodat de zin op "je collega" terugvalt en geen id toont. */
export const naamVoorMelding = (users: ReadonlyArray<{ id: unknown; name?: unknown }>, id: unknown): string | undefined => {
  const naam = users.find((u) => String(u.id) === String(id ?? ""))?.name;
  return typeof naam === "string" && naam.trim() ? naam : undefined;
};

/**
 * Wat een beslissing aantoonbaar in de planning zette: de richting, en per
 * been of de dienst nu staat waar die richting hem zet (`aangeboden` = de
 * dienst van de aanvrager, `terug` = de dienst die hij ervoor terugkrijgt).
 * Dezelfde vorm als de `PlanningBeweging` in ruilDoorvoer.ts.
 */
export type RuilPlanningStand = {
  richting: "doorgevoerd" | "teruggedraaid";
  benen: { aangeboden: boolean; terug: boolean };
};

// ---------------------------------------------------------------------------
// Bouwstenen
// ---------------------------------------------------------------------------

const WEEKDAGEN = ["zo", "ma", "di", "wo", "do", "vr", "za"] as const;

/**
 * ISO-dag → "wo 11/11": korte weekdag met dag/maand, voor een melding die op
 * een vergrendeld scherm in één regel moet passen. Dag en maand komen uit
 * `DAG_DMJ`; de weekdag is gerekend, niet opgevraagd bij de taalinstelling van
 * de server. Null voor alles wat geen echte kalenderdag is (30/02 rolt in
 * `Date` stil door naar maart): dan laat de zin de dag weg.
 */
export const dagKort = (iso: unknown): string | null => {
  const s = String(iso ?? "").trim().slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const [jaar, maand, dag] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(jaar, maand - 1, dag));
  if (d.getUTCFullYear() !== jaar || d.getUTCMonth() !== maand - 1 || d.getUTCDate() !== dag) return null;
  return `${WEEKDAGEN[d.getUTCDay()]} ${DAG_DMJ(s).slice(0, 5)}`;
};

/** Tekst uit een veld van onbekende vorm: getrimd en begrensd, leeg als er
 *  niets bruikbaars staat (ook geen object of lijst als "[object Object]"). */
export const schoon = (waarde: unknown, max = 40): string =>
  typeof waarde === "string" || typeof waarde === "number" ? String(waarde).trim().slice(0, max) : "";

const naamOf = (naam: unknown, anders: string): string => schoon(naam, 80) || anders;

const op = (dag: string | null): string => (dag ? ` op ${dag}` : "");

/** "a", "a en b", "a, b en c". */
export const opsomming = (delen: readonly string[]): string =>
  delen.length <= 1 ? delen.join("") : `${delen.slice(0, -1).join(", ")} en ${delen[delen.length - 1]}`;

/**
 * De uren van de delen van een dienst als tijdvakken ("06:45–10:00", en-dash
 * zonder spaties), in de gegeven volgorde. Null zonder delen of zodra één deel
 * geen leesbaar tijdvak is: een halve lijst leest als de hele dienst. Gedeeld
 * door "Dienst toegewezen" en "Rooster bijgewerkt" (roosterMelding.ts).
 */
export const tijdvakken = (delen: ReadonlyArray<{ startTime?: unknown; endTime?: unknown }>): string[] | null => {
  const vakken = delen.map((deel) => {
    const van = normaliseerTijd(deel?.startTime);
    const tot = normaliseerTijd(deel?.endTime);
    return van && tot ? `${van}–${tot}` : null;
  });
  return vakken.length > 0 && vakken.every((v): v is string => v !== null) ? vakken : null;
};

type Partij = "aanvrager" | "collega";

type Gelezen = {
  aanvragerId: string;
  collegaId: string;
  overname: boolean;
  /** Door de planning rechtstreeks in de planning gezet: geen aanvraag, geen
   *  goedkeuring (zelfde toets als het verloop per persoon). */
  handmatig: boolean;
  /** "ruil" of "overname", voor midden in een zin; "wissel" voor een
   *  handmatige wissel van de planning. */
  woord: string;
  /** De aangeboden dienst zoals de ruil ze draagt, ook zonder collega: zo heet de ruil in een zin. */
  dienst: string;
  dag: string | null;
  /** Wat de collega krijgt (verloop per persoon): de aangeboden dienst. */
  aangeboden: { dienst: string; iso: string; dag: string | null } | null;
  /** Wat de aanvrager krijgt (verloop per persoon): een dienst van de collega,
   *  of een vrije dag (`dienst` is dan null). */
  terug: { dienst: string | null; iso: string; dag: string | null } | null;
};

/**
 * Eén lezing van de ruil voor alle teksten. Wie wat krijgt komt uit
 * `persoonsVerloop`, gezocht op rol en niet op plaats: een ruil zonder
 * aangezochte collega heeft geen collega-regel.
 */
const lees = (ruil: RuilVoorMelding): Gelezen => {
  const aanvragerId = schoon(ruil.requesterId, 200);
  const collegaId = schoon(ruil.targetDriverId, 200);
  // Zelfde regel als normalizeSwapType: alles wat geen overname is, is een ruil.
  const overname = schoon(ruil.swapType).toLowerCase() === "overname";
  const regels = persoonsVerloop({
    status: "pending",
    requesterId: aanvragerId,
    targetDriverId: collegaId || null,
    swapType: overname ? "overname" : "ruil",
    shiftDate: schoon(ruil.shiftDate) || undefined,
    shiftLine: schoon(ruil.shiftLine) || undefined,
    returnDate: schoon(ruil.returnDate) || undefined,
    returnCode: schoon(ruil.returnCode) || undefined,
  });
  const krijgt = (rol: Partij) => regels.find((r) => r.rol === rol)?.krijgt;
  const collegaKrijgt = krijgt("collega");
  const aanvragerKrijgt = krijgt("aanvrager");
  // Alleen een tekst kan een reden zijn; al het andere is geen handmatige wissel.
  const handmatig = typeof ruil.reason === "string" && isHandmatigeRuil({ reason: ruil.reason });
  return {
    aanvragerId,
    collegaId,
    overname,
    handmatig,
    woord: handmatig ? "wissel" : overname ? "overname" : "ruil",
    dienst: schoon(ruil.shiftLine),
    dag: dagKort(ruil.shiftDate),
    aangeboden: collegaKrijgt
      ? { dienst: collegaKrijgt.code, iso: collegaKrijgt.datum, dag: dagKort(collegaKrijgt.datum) }
      : null,
    terug: aanvragerKrijgt
      ? {
          // Zelfde toets als het scherm (`krijgtTekst` in RuilVerloop.tsx): 'vrij', in welke hoofdletters ook.
          dienst: aanvragerKrijgt.code.toLowerCase() === "vrij" ? null : aanvragerKrijgt.code,
          iso: aanvragerKrijgt.datum,
          dag: dagKort(aanvragerKrijgt.datum),
        }
      : null,
  };
};

/**
 * Hoe de ruil in een zin heet: "de ruil van wo 11/11 (dienst 4101)", en korter
 * naarmate er minder bekend is ("de ruil van wo 11/11", "de ruil voor dienst
 * 4101", "de ruil").
 */
const noem = (r: Gelezen, lidwoordEnWoord: string, voorzetsel: "van" | "voor" = "van"): string => {
  if (r.dag && r.dienst) return `${lidwoordEnWoord} ${voorzetsel} ${r.dag} (dienst ${r.dienst})`;
  if (r.dag) return `${lidwoordEnWoord} ${voorzetsel} ${r.dag}`;
  if (r.dienst) return `${lidwoordEnWoord} voor dienst ${r.dienst}`;
  return lidwoordEnWoord;
};

/** Vangnet rond een bouwer: een fout in de tekst mag een geschreven
 *  beslissing nooit doen mislukken. */
export const veilig = <T>(wat: string, bouw: () => T, terugval: T): T => {
  try {
    return bouw();
  } catch (err) {
    console.error(`Tekst van de melding (${wat}) bouwen is mislukt, de algemene tekst gaat mee.`, err);
    return terugval;
  }
};

export { naamOf, op, type Partij, type Gelezen, lees, noem };
