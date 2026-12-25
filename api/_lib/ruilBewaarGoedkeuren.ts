/**
 * Kan een goedkeuring in een lijst dienstruilen nog? (POST /api/swaps, het adres
 * staat in ruilRoutes.ts.) Voor elke ruil die de planning gaat wijzigen: heeft
 * de aanvrager de dienst nog, is niemand van de twee afwezig, en houdt niemand
 * twee diensten over.
 *
 * Dit leest alleen. Wat hier gelezen of vastgesteld wordt, gaat mee naar de
 * schrijfacties, zodat die het niet opnieuw doen.
 */
import { ruilVoertDoor } from "../../shared/ruilOvergangen.js";
import { laadBordVast, type BordVast } from "./codeDienst.js";
import type { RuilFout } from "./ruilDoorvoer.js";
import { dubbeleDienstInRijen, dubbeleInplanningFout, ruilAfwezigheidsFout, staleApprovalError } from "./ruilRegels.js";
import { swapToestandInPlanning } from "./storage.js";
import type { SwapRecord } from "./types.js";

/** Waarom een goedkeuring in `recordsToWrite` niet kan. Kan alles, dan de ruilen
 *  die al in de planning staan en, als er iets goed te keuren was, het bord. */
export const goedkeurControle = async ({ recordsToWrite, previousSwaps, previousById }: {
  recordsToWrite: any[];
  previousSwaps: SwapRecord[];
  previousById: ReadonlyMap<string, SwapRecord>;
}): Promise<{ fout: RuilFout } | { alDoorgevoerdIds: Set<string>; bordVast: BordVast | undefined }> => {
  // Exclusiviteit bij goedkeuren: de aanvrager moet de dienst op dat moment
  // nog écht hebben (zie staleApprovalError). Over recordsToWrite (niet
  // newData): een stale echo die niet weggeschreven wordt mag geen vals 409
  // op een ongerelateerde nieuwe aanvraag veroorzaken.
  // Halve doorvoer herkennen (zie beslisRuilIntern): staat de wissel al in
  // de planning, controleer dan nog of de dienst bij beiden staat.
  // Bij een geldige herhaling wordt alleen de status alsnog opgeslagen.
  //
  // "Goedgekeurd" is hier elke overgang die de wissel in de planning zet
  // (ruilVoertDoor): goedkeuren, en het rechtstreeks afhandelen van een
  // open ruil door een admin. Die tweede weg loopt dezelfde controles af.
  const alDoorgevoerdIds = new Set<string>();
  const wordtGoedgekeurd = (next: any) => ruilVoertDoor(previousById.get(String(next.id))?.status, next.status);
  // Gebruikers, dienstoverzicht en planningscodes voor de bordcontrole:
  // één keer vóór de lus, en alleen als er iets goed te keuren valt. Per
  // ruil blijft dan alleen de matrixrij van zijn dag te lezen.
  const bordVast = recordsToWrite.some(wordtGoedgekeurd) ? await laadBordVast() : undefined;
  for (const next of recordsToWrite) {
    const prev = previousById.get(String(next.id));
    if (!wordtGoedgekeurd(next)) continue;
    if (prev && (await swapToestandInPlanning(prev)) === "doorgevoerd") {
      const dubbelFout = await dubbeleDienstInRijen(prev);
      if (dubbelFout) return { fout: { status: 409, error: dubbelFout } };
      alDoorgevoerdIds.add(String(next.id));
      continue;
    }
    const stale = await staleApprovalError(next, previousSwaps);
    if (stale) return { fout: { status: 409, error: stale } };
    // Tussen indienen en goedkeuren kan iemand ziek gemeld zijn — bij het
    // goedkeuren opnieuw toetsen, op de ópgeslagen voorwaarden.
    const afwFout = await ruilAfwezigheidsFout(prev ?? next);
    if (afwFout) return { fout: { status: 409, error: afwFout } };
    // …en de collega kan intussen een dienst gekregen hebben.
    const dubbelFout = await dubbeleInplanningFout(prev ?? next, { swaps: previousSwaps, vast: bordVast });
    if (dubbelFout) return { fout: { status: 409, error: dubbelFout } };
  }
  return { alDoorgevoerdIds, bordVast };
};
