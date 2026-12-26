import { DAG_DMJ } from "./helpers.js";
// Excel-werk (xlsx lui geladen, daarom async): zie api/_lib/matrixXlsx.ts.
import { parsePlanningMatrixXlsxMetWaarschuwingen } from "./matrixXlsx.js";
import { leesMatrixUpload } from "./matrixUpload.js";
import { isIsoDag } from "../../shared/rapporten/periode.js";

// Helper: haal de geüploade Excel uit de body (gzip of base64, met de
// grenzen per soort, zie api/_lib/matrixUpload.ts) en parse de praktijk-tab.
const parseMatrixInput = async (body: any) => parsePlanningMatrixXlsxMetWaarschuwingen(leesMatrixUpload(body));

/** Een te groot bestand is een 413 (grens en grootte staan in de melding),
 *  elke andere invoerfout een 400, zoals voorheen. */
export const invoerStatus = (err: any) => (err?.status === 413 ? 413 : 400);

// Parse + optionele periode-selectie, gedeeld door import en preview. De
// planner maakt de Excel vaak maanden vooruit, maar alleen het vaststaande
// deel mag het portaal in: rijen buiten [van, tot] worden genegeerd alsof ze
// niet in het bestand stonden. Het te vervangen bereik volgt daardoor vanzelf
// de overgebleven rijen (de RPC leidt het af uit min/max source_date).
export const parseMatrixInputMetPeriode = async (body: any) => {
  const { rows, waarschuwingen } = await parseMatrixInput(body);
  const bestandDates = rows.map((row) => row.source_date).filter(Boolean);
  const fileStartDate = bestandDates[0] || null;
  const fileEndDate = bestandDates[bestandDates.length - 1] || null;
  const ISO_DATUM = /^\d{4}-\d{2}-\d{2}$/;
  const periode = body?.periode;
  let van: string | null = null;
  let tot: string | null = null;
  if (periode && typeof periode === "object") {
    van = typeof periode.van === "string" && ISO_DATUM.test(periode.van) ? periode.van : null;
    tot = typeof periode.tot === "string" && ISO_DATUM.test(periode.tot) ? periode.tot : null;
    if ((periode.van && !van) || (periode.tot && !tot)) {
      throw new Error("Ongeldige periode: gebruik datums in het formaat YYYY-MM-DD.");
    }
    if (van && tot && van > tot) {
      throw new Error("Ongeldige periode: de begindatum ligt na de einddatum.");
    }
  }
  const selectie = rows.filter((row) =>
    (!van || row.source_date >= van) && (!tot || row.source_date <= tot));
  if (selectie.length === 0) {
    throw new Error(`Geen dagen binnen de gekozen periode, het bestand loopt van ${fileStartDate ? DAG_DMJ(fileStartDate) : "?"} t/m ${fileEndDate ? DAG_DMJ(fileEndDate) : "?"}.`);
  }
  return { rows: selectie, fileStartDate, fileEndDate, parserWaarschuwingen: waarschuwingen };
};

/** De periode waarmee een import mag schrijven. Een voorbeeld mag over het hele
 *  bestand gaan, een import nooit: zonder begin of einde zou ze stil alles
 *  ervoor of erna meenemen. Dus twee echte dagen, of er gebeurt niets. */
export const volledigePeriode = (body: any): { van: string; tot: string } => {
  const { van, tot } = body?.periode ?? {};
  if (!isIsoDag(van) || !isIsoDag(tot)) {
    throw new Error("Kies eerst een volledige periode, met twee datums die bestaan. Er is niets geïmporteerd.");
  }
  return { van, tot };
};

/** Vallen alle matrixdagen en alle diensten binnen de gekozen periode? */
export const binnenPeriode = (
  { van, tot }: { van: string; tot: string },
  rows: Array<{ source_date: string }>,
  shifts: Array<{ date: string }>,
) => [...rows.map((row) => row.source_date), ...shifts.map((shift) => shift.date)].every((dag) => dag >= van && dag <= tot);
