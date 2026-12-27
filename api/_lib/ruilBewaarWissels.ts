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
import { laadBordVast, type BordVast } from "./codeDienst.js";
import { leesBenen, metVersRooster, type RuilBenen } from "./ruilBenen.js";
import { logStatusWissel } from "./ruilBewaarBerichten.js";
import { STOND_AL_IN_PLANNING, draaiHalveDoorvoerTerug, draaiRuilTerug, naVerlorenStatuswissel, voerRuilDoor, zelfdeWisselInPlanning, type Doorvoer, type RuilFout } from "./ruilDoorvoer.js";
import { schrijfSwapAlsStatus, swapToestandInPlanning } from "./storage.js";
import type { AppUserIntern, AuthenticatedRequest, SwapRecord } from "./types.js";

/** Null als alles geschreven is, anders waarom het stopte. `alDoorgevoerdIds`,
 *  `benenPerRuil` en `bordVast` komen uit de controle vooraf (ruilBewaarGoedkeuren.ts). */
export const schrijfStatusWissels = async ({ req, finalRecords, previousSwaps, previousById, alDoorgevoerdIds, benenPerRuil, bordVast, staf, actorId, usersForLog, userName }: {
  req: AuthenticatedRequest;
  finalRecords: any[];
  previousSwaps: SwapRecord[];
  previousById: ReadonlyMap<string, SwapRecord>;
  alDoorgevoerdIds: ReadonlySet<string>;
  benenPerRuil: ReadonlyMap<string, RuilBenen>;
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
  // De ruilen zoals ze na elke geschreven stap zijn: het bord van de volgende.
  let swaps: any[] = previousSwaps;
  for (const next of finalRecords) {
    const prev = previousById.get(String(next.id));
    if (!prev || prev.status === next.status) continue;
    let door: Doorvoer = { beweging: null, planning: null };
    if (staf && ruilVoertDoor(prev.status, next.status)) {
      if (alDoorgevoerdIds.has(String(next.id))) {
        // Vastgesteld op `prev`; de melding mag dat alleen overnemen als `next`
        // dezelfde wissel beschrijft.
        door = zelfdeWisselInPlanning(prev, next) ? STOND_AL_IN_PLANNING : { ...STOND_AL_IN_PLANNING, planning: null };
      } else {
        // Het rooster hier opnieuw: een eerdere ruil in deze lijst, of iemand
        // anders, kan het sinds de controle gewijzigd hebben. Zonder benen is
        // `next` een andere wissel dan de opgeslagen aanvraag (of een oude ruil).
        const gelezen = benenPerRuil.get(String(next.id));
        const benen = gelezen
          ? { ...gelezen, aangeboden: await metVersRooster(gelezen.aangeboden), terug: gelezen.terug && await metVersRooster(gelezen.terug) }
          : await leesBenen(next, { swaps, vast: await laadVast() });
        const uit = await voerRuilDoor(next, benen);
        if ("fout" in uit) {
          afgebroken = uit.fout;
          break;
        }
        door = uit;
      }
    } else if (staf && (next.status === "cancelled" || next.status === "rejected")) {
      if (prev.status === "approved") {
        door = await draaiRuilTerug(next, next.status, { swaps, laadVast });
      } else if (next.status === "rejected") {
        // Afwijzen van een ruil die nooit goedgekeurd raakte: alleen wat een halve
        // goedkeuring verhuisde en het bord niet zelf zo toont gaat terug.
        door = await draaiHalveDoorvoerTerug(next, await swapToestandInPlanning(prev), { swaps, laadVast });
      }
    }
    if (!(await schrijfSwapAlsStatus(next, String(prev.status)))) {
      afgebroken = await naVerlorenStatuswissel({ swap: next, beweging: door.beweging, logReq: req });
      break;
    }
    swaps = swaps.map((s) => (String(s.id) === String(next.id) ? next : s));
    await logStatusWissel({ req, prev, next, carry: door.carry, planning: door.planning, staf, actorId, usersForLog, userName });
  }
  return afgebroken;
};
