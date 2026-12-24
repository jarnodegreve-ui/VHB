import type { RequestHandler } from "express";
import { getSwapsData, logActivity, markSwapTargetSeen } from "./storage.js";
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
