import { addDagenIso, brusselsDay } from "./helpers.js";
import { maandGrenzenVan } from "./ocpiOverzicht.js";

/**
 * De dagen, maanden en periodes van het laadplein, in Brusselse kalenderdagen:
 * op welke dag een tijdstip valt, welke periode een vraag oplevert, met welke
 * periode vergeleken wordt en hoe een periode heet. Zuiver rekenwerk, zonder
 * instellingen en zonder database. "Vandaag" komt bij elke aanroep opnieuw van
 * de klok.
 */

// Kalenderdag in Europe/Brussels. De sessies starten juist rond middernacht
// (depotladen), dus bucketen op de UTC-datum schoof een flink deel van het
// nachtverbruik naar de verkeerde dag en liet "vandaag geladen" te laag staan.
// Zelfde bron als de rest van de API (helpers.brusselsDay); alleen de guard
// op ongeldige input ("" i.p.v. "Invalid Date") is OCPI-eigen, want de
// CPO-data bevat soms lege of kapotte tijdstempels.
export const brusselseDag = (iso: unknown): string => {
  const s = String(iso ?? "");
  if (Number.isNaN(new Date(s).getTime())) return "";
  return brusselsDay(s);
};

export const MAAND_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAG_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** Bestaande kalenderdag "YYYY-MM-DD" (31 februari valt af). */
export const isGeldigeDag = (s: unknown): s is string => {
  if (typeof s !== "string" || !DAG_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/** "YYYY-MM-DD" ± n dagen — alias van helpers.addDagenIso; de OCPI-tests en
 *  de sync spreken hem onder deze naam aan. */
export const dagPlus = addDagenIso;

/** "YYYY-MM" van een tijdstip in Europe/Brussels ("" bij ongeldige input). */
export const brusselseMaand = (iso: unknown): string => brusselseDag(iso).slice(0, 7);

/** De huidige kalenderdag / kalendermaand in Brussel. */
export const huidigeBrusselseDag = (nu: Date = new Date()): string => brusselseDag(nu.toISOString());
export const huidigeBrusselseMaand = (nu: Date = new Date()): string => brusselseMaand(nu.toISOString());

/** Eerste en laatste kalenderdag van een maand. */
export const maandGrenzen = (maand: string): { van: string; tot: string } => {
  const [j, m] = maand.split("-").map(Number);
  const laatste = new Date(Date.UTC(j, m, 0)).getUTCDate();
  return { van: `${maand}-01`, tot: `${maand}-${String(laatste).padStart(2, "0")}` };
};

/** Ruim ophaalvenster (UTC) rond een periode van Brusselse kalenderdagen
 *  (van t/m tot, inclusief): één dag marge aan beide kanten, zodat het
 *  tijdzoneverschil nooit een sessie op de periodegrens buiten de query laat
 *  vallen. De precieze toewijzing gebeurt daarna per sessie via brusselseDag(). */
export const periodeVenster = (van: string, tot: string): { van: string; tot: string } => ({
  van: `${dagPlus(van, -1)}T00:00:00.000Z`,
  tot: `${dagPlus(tot, 2)}T00:00:00.000Z`,
});

/** Periode uit de query: ?van=YYYY-MM-DD&tot=YYYY-MM-DD (kalenderdagen, t/m)
 *  óf ?maand=YYYY-MM; zonder parameters de lopende Brusselse maand. `maand`
 *  is gezet als de periode precies een kalendermaand is. Gedeeld door
 *  verbruik, maand, sessies en export. */
export const leesPeriode = (
  q: (k: string) => string,
  opts: { maxDagen?: number } = {},
): { ok: true; van: string; tot: string; maand: string | null } | { ok: false; fout: string } => {
  const maxDagen = opts.maxDagen ?? 366;
  if (q("van") || q("tot")) {
    const van = q("van");
    const tot = q("tot");
    if (!isGeldigeDag(van) || !isGeldigeDag(tot)) return { ok: false, fout: "Ongeldige periode (verwacht van=YYYY-MM-DD&tot=YYYY-MM-DD)." };
    if (van > tot) return { ok: false, fout: "Ongeldige periode: 'van' ligt na 'tot'." };
    if (dagPlus(van, maxDagen) < tot) return { ok: false, fout: `Periode te lang (maximaal ${maxDagen} dagen).` };
    const grenzen = maandGrenzen(van.slice(0, 7));
    return { ok: true, van, tot, maand: van === grenzen.van && tot === grenzen.tot ? van.slice(0, 7) : null };
  }
  const maand = q("maand") || huidigeBrusselseMaand();
  if (!MAAND_RE.test(maand)) return { ok: false, fout: "Ongeldige maand (verwacht YYYY-MM)." };
  return { ok: true, ...maandGrenzen(maand), maand };
};

const MAAND_TEKST = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
export const maandTekst = (maand: string): string => {
  const [j, m] = maand.split("-").map(Number);
  return `${MAAND_TEKST[m - 1] ?? maand} ${j}`;
};

/** De periode ervóór, even lang: voor een maand de vorige kalendermaand,
 *  voor een vrije periode dezelfde lengte direct ervoor. Voor de nog lopende
 *  maand vergelijken we met dezelfde dagen van de vorige maand (1 t/m
 *  vandaag), anders lijkt een halve maand altijd op een terugval; `maand` is
 *  dan null zodat de labels de deelperiode tonen ("1–15 augustus"). */
export const vorigePeriode = (van: string, tot: string, maand: string | null, huidigeDag: string = huidigeBrusselseDag()): { van: string; tot: string; maand: string | null } => {
  if (maand) {
    const [j, m] = maand.split("-").map(Number);
    const d = new Date(Date.UTC(j, m - 2, 1));
    const vorige = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    const grenzen = maandGrenzenVan(vorige);
    if (maand === huidigeDag.slice(0, 7) && huidigeDag <= tot) {
      // Stringvergelijking vangt ook een kortere vorige maand op: op 30 maart
      // is "02-30" > "02-28" en blijft het gewoon de volledige februari.
      const totDeel = `${vorige}-${huidigeDag.slice(8, 10)}`;
      if (totDeel < grenzen.tot) return { van: grenzen.van, tot: totDeel, maand: null };
    }
    return { ...grenzen, maand: vorige };
  }
  const lengte = Math.round((Date.parse(`${tot}T00:00:00Z`) - Date.parse(`${van}T00:00:00Z`)) / 86400000) + 1;
  return { van: dagPlus(van, -lengte), tot: dagPlus(van, -1), maand: null };
};

/** Leesbaar label voor een periode in exports: maandnaam, of de deelperiode
 *  binnen één maand ("1 t/m 15 augustus 2026"). */
export const periodeTekst = (p: { van: string; tot: string; maand: string | null }): string => {
  if (p.maand) return maandTekst(p.maand);
  if (p.van.slice(0, 7) === p.tot.slice(0, 7)) return `${Number(p.van.slice(8, 10))} t/m ${Number(p.tot.slice(8, 10))} ${maandTekst(p.van.slice(0, 7))}`;
  return `${p.van} t/m ${p.tot}`;
};
