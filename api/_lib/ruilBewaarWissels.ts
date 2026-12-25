/**
 * De statuswissels van een lijst dienstruilen schrijven (POST /api/swaps, het
 * adres staat in ruilRoutes.ts): per ruil eerst de planning, dan de status, dan
 * het logboek met de melding en de mail. Waarom in die volgorde staat bij het
 * adres.
 *
 * De controles zijn dan al gebeurd. Een beslissing over één ruil
 * (ruilBeslissing.ts) doet dezelfde stappen op haar eigen manier.
 */
import { ruilVoertDoor } from "../../shared/ruilOvergangen.js";
import { bordBenenVan, laadBordVast, type BordVast } from "./codeDienst.js";
import { logStatusWissel } from "./ruilBewaarBerichten.js";
import { bewegingVan, draaiHalveDoorvoerTerug, naVerlorenStatuswissel, planningVoorMelding, voerRuilDoor, zelfdeWisselInPlanning, type PlanningBeweging, type RuilFout } from "./ruilDoorvoer.js";
import { describeSwapCarry } from "./ruilRegels.js";
import { revertSwapFromPlanning, schrijfSwapAlsStatus, swapToestandInPlanning } from "./storage.js";
import type { AppUserIntern, AuthenticatedRequest, SwapRecord } from "./types.js";

/** Null als alles geschreven is, anders waarom het stopte. `alDoorgevoerdIds` en
 *  `bordVast` komen uit de controle vooraf (ruilBewaarGoedkeuren.ts). */
export const schrijfStatusWissels = async ({ req, finalRecords, previousSwaps, previousById, alDoorgevoerdIds, bordVast, staf, actorId, usersForLog, userName }: {
  req: AuthenticatedRequest;
  finalRecords: any[];
  previousSwaps: SwapRecord[];
  previousById: ReadonlyMap<string, SwapRecord>;
  alDoorgevoerdIds: ReadonlySet<string>;
  bordVast: BordVast | undefined;
  staf: boolean;
  actorId: string;
  usersForLog: AppUserIntern[];
  userName: (id: string) => string;
}): Promise<RuilFout | null> => {
  // Gebruikers, dienstoverzicht en planningscodes voor het bord: hoogstens
  // één keer, ook als meer dan één afwijzing het bord nodig heeft.
  let vastLui: Promise<BordVast> | undefined = bordVast ? Promise.resolve(bordVast) : undefined;
  const laadVast = () => (vastLui ??= laadBordVast());

  // Eén statuswissel die niet doorgaat stopt de rest: wat ervóór kwam is
  // volledig geschreven en gelogd, wat erna komt is niet aangeraakt, en
  // het antwoord is nooit "gelukt".
  let afgebroken: RuilFout | null = null;
  for (const next of finalRecords) {
    const prev = previousById.get(String(next.id));
    if (!prev || prev.status === next.status) continue;
    let carry: string | undefined;
    let beweging: PlanningBeweging | null = null;
    if (staf && ruilVoertDoor(prev.status, next.status)) {
      if (alDoorgevoerdIds.has(String(next.id))) {
        carry = "wissel stond al in de planning (herstel na een eerdere halve doorvoer)";
      } else {
        const { r, aangebodenNietGevonden } = await voerRuilDoor(next);
        // Concurrency-vangnet: 0 verplaatste rijen mét dienst-info betekent
        // dat de planning tussen de hercheck en de doorvoer nog wijzigde
        // (bv. een gelijktijdige admin-wissel). Dan NIET half goedkeuren met
        // enkel een logwaarschuwing: weigeren, zodat de planner met verse
        // data opnieuw beoordeelt. De terugdienst is dan niet aangeraakt
        // (voerRuilDoor). r === null (legacy zonder dienst-info) houdt het
        // oude waarschuw-gedrag.
        if (aangebodenNietGevonden) {
          afgebroken = { status: 409, error: "De planning is intussen gewijzigd, de dienst staat niet meer op naam van de aanvrager. Vernieuw de pagina en beoordeel opnieuw." };
          break;
        }
        carry = describeSwapCarry(next, r, "doorgevoerd", await bordBenenVan(next, r));
        beweging = bewegingVan("doorgevoerd", r);
      }
    } else if (staf && (next.status === "cancelled" || next.status === "rejected")) {
      if (prev.status === "approved") {
        const r = await revertSwapFromPlanning(next);
        carry = describeSwapCarry(next, r, "teruggedraaid", await bordBenenVan(next, r));
        beweging = bewegingVan("teruggedraaid", r);
      } else if (next.status === "rejected" && (await swapToestandInPlanning(prev)) === "doorgevoerd") {
        // Afwijzen van een ruil die nooit goedgekeurd raakte maar al in de
        // rijen staat: alleen wat het bord niet zelf zo toont gaat terug.
        ({ carry, beweging } = await draaiHalveDoorvoerTerug(next, { swaps: previousSwaps, vast: await laadVast() }));
      }
    }
    if (!(await schrijfSwapAlsStatus(next, String(prev.status)))) {
      afgebroken = await naVerlorenStatuswissel({ swap: next, beweging, logReq: req });
      break;
    }
    // "Stond al in de planning" is vastgesteld op `prev`; de tekst mag dat
    // alleen overnemen als `next` dezelfde wissel beschrijft.
    await logStatusWissel({ req, prev, next, carry, planning: planningVoorMelding(alDoorgevoerdIds.has(String(next.id)) && zelfdeWisselInPlanning(prev, next), beweging), staf, actorId, usersForLog, userName });
  }
  return afgebroken;
};
