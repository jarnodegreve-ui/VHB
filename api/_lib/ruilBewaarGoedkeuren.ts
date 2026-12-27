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
import type { RuilBenen } from "./ruilBenen.js";
import { doorvoerControle, type RuilFout } from "./ruilDoorvoer.js";
import { swapToestandInPlanning } from "./storage.js";
import type { SwapRecord } from "./types.js";

/** Waarom een goedkeuring in `recordsToWrite` niet kan. Kan alles, dan de ruilen
 *  die al in de planning staan, waar de diensten van de andere staan en, als er
 *  iets goed te keuren was, het bord. */
export const goedkeurControle = async ({ recordsToWrite, previousSwaps, previousById }: {
  recordsToWrite: any[];
  previousSwaps: SwapRecord[];
  previousById: ReadonlyMap<string, SwapRecord>;
}): Promise<{ fout: RuilFout } | { alDoorgevoerdIds: Set<string>; benenPerRuil: Map<string, RuilBenen>; bordVast: BordVast | undefined }> => {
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
  const benenPerRuil = new Map<string, RuilBenen>();
  const wordtGoedgekeurd = (next: any) => ruilVoertDoor(previousById.get(String(next.id))?.status, next.status);
  // Gebruikers, dienstoverzicht en planningscodes voor de bordcontrole:
  // één keer vóór de lus, en alleen als er iets goed te keuren valt. Per
  // ruil blijft dan alleen de matrixrij van zijn dag te lezen.
  const bordVast = recordsToWrite.some(wordtGoedgekeurd) ? await laadBordVast() : undefined;
  for (const next of recordsToWrite) {
    const prev = previousById.get(String(next.id));
    if (!wordtGoedgekeurd(next)) continue;
    const alInRooster = !!prev && (await swapToestandInPlanning(prev)) === "doorgevoerd";
    // Op de ópgeslagen voorwaarden; `aanvraag` is wat de client als dienst en aanvrager opgaf.
    const controle = await doorvoerControle(prev ?? next, alInRooster, { swaps: previousSwaps, vast: bordVast, aanvraag: next });
    if ("fout" in controle) return { fout: { status: 409, error: controle.fout } };
    if (alInRooster) alDoorgevoerdIds.add(String(next.id));
    if (controle.benen) benenPerRuil.set(String(next.id), controle.benen);
  }
  return { alDoorgevoerdIds, benenPerRuil, bordVast };
};
