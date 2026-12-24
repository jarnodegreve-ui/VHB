/**
 * Wat de collega van een dienstruil laat weten: *gezien* bij een doorgevoerde
 * wissel en *bekeken* bij een open aanvraag. De adressen en de aanmelding staan
 * in ruilRoutes.ts.
 *
 * De twee lijken op elkaar en zijn bewust aparte functies. Ze lezen andere
 * ruilen, geven een ander antwoord bij een onbekend nummer, mogen bij andere
 * standen en schrijven de datum anders in het logboek.
 */
import type { RequestHandler } from "express";
import { RUIL_BEKEKEN_ACTIE, regelsVanRuil } from "../../shared/ruilVerloop.js";
import { DAG_DMJ } from "./helpers.js";
import { getSwapsData, getSwapVerloopRegels, logActivity, markSwapTargetSeen } from "./storage.js";
import type { AuthenticatedRequest } from "./types.js";

// --- Gezien-bevestiging op een doorgevoerde wissel --------------------------
//
// Push bereikt vrijwel niemand; hiermee weet de planner of de nieuwe rijder
// de wijziging echt gezien heeft. Alleen de ontvanger zelf mag bevestigen,
// en alleen op een doorgevoerde wissel (approved/completed).
export const ruilGezien: RequestHandler = async (req: AuthenticatedRequest, res) => {
  try {
    const id = String(req.params.id ?? "");
    const swap = (await getSwapsData()).find((s) => String(s.id) === id);
    if (!swap) return res.status(404).json({ error: "Deze dienstruil bestaat niet (meer)." });
    if (String(swap.targetDriverId ?? "") !== String(req.appUser?.id)) {
      return res.status(403).json({ error: "Alleen de chauffeur die de dienst overneemt kan bevestigen." });
    }
    if (swap.status !== "approved" && swap.status !== "completed") {
      return res.status(409).json({ error: "Deze wissel is (nog) niet doorgevoerd, er valt niets te bevestigen." });
    }
    if (!swap.targetSeenAt) {
      const nu = new Date().toISOString();
      await markSwapTargetSeen(id, nu);
      await logActivity(
        req,
        "swaps",
        "Dienstwissel bevestigd",
        `${req.appUser?.name ?? "Chauffeur"} bevestigde de overgenomen dienst${swap.shiftLine ? ` ${swap.shiftLine}` : ""}${swap.shiftDate ? ` op ${swap.shiftDate}` : ""}.`,
        { type: "swap", id },
      );
    }
    res.json({ success: true });
  } catch (err) {
    console.error("Bevestigen van de dienstwissel is mislukt.", err);
    res.status(500).json({ error: "Bevestigen is mislukt." });
  }
};

// --- Aanvraag bekeken door de aangezochte collega ---------------------------
//
// Iets anders dan /gezien hierboven. Dáár bevestigt de nieuwe rijder een
// DOORGEVOERDE wissel (knop, `target_seen_at`). Hier registreert de server dat
// de aangezochte collega een nog ONBEANTWOORDE aanvraag in beeld kreeg, zodat
// de aanvrager en de planning in het verloop "Bekeken, nog geen antwoord"
// lezen i.p.v. te moeten gissen (Jarno 20-09). Geen kolom en geen migratie:
// één logregel per ruil, de bron van het verloop (shared/ruilVerloop.ts).
//
// Alleen de collega van díe ruil, alleen zolang ze 'pending' is; al het andere
// schrijft niets. De lezing is op de aanroeper gescoped, dus een derde of een
// planner die niet in de ruil zit krijgt dezelfde 403 als bij een onbestaand
// id. Idempotent: staat de regel er al, dan komt er geen tweede. Het schrijfblok
// van de onderhoudsmodus en de rate-limit gelden zoals voor elke POST.
export const ruilBekeken: RequestHandler = async (req: AuthenticatedRequest, res) => {
  try {
    const id = String(req.params.id ?? "");
    const selfId = String(req.appUser?.id ?? "");
    const swap = (await getSwapsData({ betrokkenUserId: selfId })).find((s) => String(s.id) === id);
    if (!swap || String(swap.targetDriverId ?? "") !== selfId) {
      return res.status(403).json({ error: "Alleen de collega aan wie de ruil gevraagd is, kan ze als bekeken melden." });
    }
    if (swap.status !== "pending") {
      return res.status(409).json({ error: "Deze dienstruil wacht niet meer op een antwoord.", currentStatus: swap.status });
    }
    const regels = regelsVanRuil(await getSwapVerloopRegels([id]), id);
    if (regels.some((r) => r.action === RUIL_BEKEKEN_ACTIE)) {
      return res.json({ success: true, nieuw: false });
    }
    await logActivity(
      req,
      "swaps",
      "Dienstruil bekeken",
      `${req.appUser?.name ?? "Chauffeur"} bekeek de aanvraag${swap.shiftLine ? ` voor dienst ${swap.shiftLine}` : ""}${swap.shiftDate ? ` op ${DAG_DMJ(String(swap.shiftDate))}` : ""}.`,
      { type: "swap", id },
    );
    res.json({ success: true, nieuw: true });
  } catch (err) {
    console.error("Bekeken-registratie van de dienstruil is mislukt.", err);
    res.status(500).json({ error: "Registreren is mislukt." });
  }
};
