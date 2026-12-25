/**
 * ISO-dag → "17/09/2026", en een periode → "17/09/2026 t/m 20/09/2026".
 * Dag/maand/jaar in élke tekst die een mens leest: foutmeldingen, meldingen,
 * mails en het activiteitenlog toonden de rauwe ISO-datum, en die las Jarno
 * als jaar/maand/dag (17-09). Voor korte lijstjes blijft DAG_KORT
 * ("wo 17 sep") de vorm, die staat hieronder.
 */
export const DAG_DMJ = (iso: string | null | undefined): string => {
  const s = String(iso ?? "").slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso ?? "");
};

export const PERIODE_DMJ = (van: string | null | undefined, tot?: string | null): string => {
  const a = DAG_DMJ(van);
  const b = DAG_DMJ(tot);
  if (!a) return b;
  return !b || a === b ? a : `${a} t/m ${b}`;
};

/** Kalenderdag in Belgische tijd (server draait op UTC). Eén bron — werd
 *  eerst lokaal in api/index.ts gedefinieerd, maar de dekking-module en de
 *  ziekte-detectie hebben hem net zo hard nodig. */
export const brusselsDay = (iso: string) =>
  new Date(iso).toLocaleDateString("en-CA", { timeZone: "Europe/Brussels" });

/**
 * Eerste en laatste kalenderdag van een maand "JJJJ-MM", voor `.gte`/`.lte`
 * op een date-kolom. `null` bij alles wat geen welgevormde maand is, zodat
 * een aanroeper die grens kan overslaan in plaats van stil een leeg bereik
 * te lezen. De laatste dag komt uit dag 0 van de vólgende maand in UTC, dus
 * schrikkeljaren kloppen zonder tabel.
 */
export const maandGrenzen = (maand: string): { van: string; tot: string } | null => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(maand ?? ""))) return null;
  const [jaar, m] = maand.split("-").map(Number);
  const laatste = new Date(Date.UTC(jaar, m, 0)).getUTCDate();
  return { van: `${maand}-01`, tot: `${maand}-${String(laatste).padStart(2, "0")}` };
};

/** ISO-dag → "wo 17 sep" (Brusselse kalenderdag): de korte vorm voor
 *  lijstjes, o.a. het dagoverzicht en de bevestiging van een ruilbeslissing. */
export const DAG_KORT = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("nl-BE", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/Brussels" });

/** ISO-dag + n dagen (puur datumrekenen in UTC-frame). Eén bron voor de
 *  hele API — advisor, index en ocpi (daar als alias `dagPlus`)
 *  hadden elk een eigen kopie (controle-ronde 27-08, bevinding 41). */
export const addDagenIso = (iso: string, n: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
