import type { AppUser, PlanningMatrixRow } from "../types.js";
import { nameIdIndex, toLookupToken, sortedNameToken } from "./namen.js";

// Formule-injectie neutraliseren: een celwaarde die met = + - @ (of een
// tab/CR die Excel negeert) begint, wordt door sommige spreadsheets als
// formule uitgevoerd bij het openen. In .xlsx typeert aoa_to_sheet strings
// al als tekst, maar de exports zijn bewust her-importeerbaar en kunnen ooit
// als CSV belanden — dus defensief een apostrof voorzetten. Geldt voor álle
// vrije-tekst-cellen: praktijk-tab én maandoverzicht (namen, codes).
export const veilig = (raw: string): string =>
  /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;

// bouwMatrixXlsx en de praktijk-tab-parser staan in api/_lib/matrixXlsx.ts:
// helpers.ts zit in het auth-pad en mag de xlsx-bibliotheek (±1 MB) niet
// bij elke koude start laden.

/**
 * Eén rij van de planningsmatrix zonder de mensen: de datum, het dagtype en de
 * dienstnummers die er die dag in staan. Van de cellen komt alleen eruit wat er
 * als een dienstnummer uitziet, dus nooit een naam, een afwezigheid of vrije
 * tekst. Het dagtype is de tekst van kolom B zoals ze er staat.
 */
export const matrixDagZonderNamen = (rij: { source_date?: unknown; day_type?: unknown; assignments?: unknown }): { datum: string; dagtype: string; diensten: string[] } => {
  const cellen = rij.assignments && typeof rij.assignments === "object" && !Array.isArray(rij.assignments) ? Object.values(rij.assignments) : [];
  return {
    datum: String(rij.source_date ?? "").slice(0, 10),
    dagtype: String(rij.day_type ?? "").trim(),
    diensten: [...new Set(cellen.map((c) => String(c ?? "").trim()).filter((c) => /^\d{3,4}$/.test(c)))],
  };
};

/**
 * De planning-matrixcode per chauffeur-id voor één dag ('vrij', 'bv', '4101', …).
 * Naam-matching identiek aan buildPlanningFromMatrix/month-planning: strikt
 * genormaliseerd én volgorde-onafhankelijk ('Dumoulin Pascal' = 'Pascal
 * Dumoulin'), anders vallen accent- en omgekeerde namen stil weg.
 */
export const matrixCodesForDate = (
  rows: Array<Pick<PlanningMatrixRow, "source_date" | "assignments">>,
  users: Array<Pick<AppUser, "id" | "name">>,
  date: string,
): Map<string, string> => {
  // Gedeelde index mét botsingsdetectie — de lokale variant hier was
  // last-wins, waardoor bij twee gebruikers op dezelfde naam-sleutel de
  // codes stil bij de verkeerde chauffeur belandden terwijl de rest van de
  // app zulke sleutels juist weigert.
  const idByName = nameIdIndex(users);

  const out = new Map<string, string>();
  for (const row of rows) {
    if (String(row.source_date ?? "") !== date) continue;
    const assignments = row.assignments && typeof row.assignments === "object" && !Array.isArray(row.assignments)
      ? row.assignments
      : {};
    for (const [driverName, rawCode] of Object.entries(assignments)) {
      const id = idByName.get(toLookupToken(driverName)) ?? idByName.get(sortedNameToken(driverName));
      const code = String(rawCode ?? "").trim();
      if (!id || !code) continue;
      out.set(id, code);
    }
  }
  return out;
};

const PLANNING_MATRIX_MONTHS: Record<string, string> = {
  jan: "01",
  feb: "02",
  mrt: "03",
  mar: "03",
  apr: "04",
  mei: "05",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  okt: "10",
  oct: "10",
  nov: "11",
  dec: "12",
};

export const normalizePlanningMatrixDate = (raw: string) => {
  const value = String(raw || "").trim();
  const normalizedValue = value.replace(/\//g, "-");
  const parts = normalizedValue.split("-");
  if (parts.length !== 3) return value;

  const [day, monthRaw, yearRaw] = parts;
  // Numerieke maand ("06-04-2026" of "06/04/2026", dd-mm-jjjj) — kwam als
  // tekst-cel uit Excel en werd stilzwijgend overgeslagen.
  const numericMonth = /^\d{1,2}$/.test(monthRaw) && Number(monthRaw) >= 1 && Number(monthRaw) <= 12
    ? String(monthRaw).padStart(2, "0")
    : undefined;
  const month = numericMonth ?? PLANNING_MATRIX_MONTHS[monthRaw.toLowerCase()];
  if (!month) return value;

  const year = yearRaw.length === 2 ? `20${yearRaw}` : yearRaw;
  return `${year}-${month}-${day.padStart(2, "0")}`;
};
