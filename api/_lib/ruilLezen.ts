import type { RequestHandler } from "express";
import { archiefVolgorde, ruilInVenster } from "../../shared/ruilVenster.js";
import { ISO_DAY_RE } from "./collectie.js";
import { isStafRol } from "./middleware.js";
import { metRuilRust, metRuilVerloop } from "./ruilWeergave.js";
import { getSwapsArchief, getSwapsByIds, getSwapsData } from "./storage.js";
import type { AuthenticatedRequest } from "./types.js";

/**
 * Het archief van de dienstruilen, per pagina (15-10, Jarno: de historiek
 * houden, maar niet alles bij elke opstart). Precies wat buiten het venster
 * van GET /api/swaps valt, het jongste beslismoment eerst
 * (shared/ruilVenster.ts), met het totaal erbij.
 *
 * - `vanaf` (0…), `aantal` (1-50, standaard 10)
 * - staf: alle ruilen; `persoon` = alleen waar die aanvrager of collega is,
 *   `sinds` = aangemaakt op of na die dag (historiek van een jaar)
 * - chauffeur: alleen zijn eigen aanvragen (Mijn verzoeken), uit zijn eigen
 *   ruilen gelezen; `persoon` en `sinds` tellen voor hem niet
 * Het verloop gaat mee zoals in GET /api/swaps (een chauffeur zonder de
 * naam van de planner); rust niet, die geldt alleen voor open ruilen.
 */
export const ruilArchief = (vensterGrens: () => string): RequestHandler => async (req: AuthenticatedRequest, res) => {
  try {
    const geheel = (waarde: unknown, standaard: number, min: number, max: number) => {
      const n = Number(waarde);
      return Number.isInteger(n) ? Math.min(Math.max(n, min), max) : standaard;
    };
    const vanaf = geheel(req.query.vanaf, 0, 0, 1_000_000);
    const aantal = geheel(req.query.aantal, 10, 1, 50);
    const grens = vensterGrens();
    const selfId = String(req.appUser!.id);
    if (!isStafRol(req.appUser!.role)) {
      const eigen = (await getSwapsData({ betrokkenUserId: selfId }))
        .filter((s) => String(s.requesterId) === selfId && !ruilInVenster(s, grens))
        .sort(archiefVolgorde);
      const pagina = eigen.slice(vanaf, vanaf + aantal);
      return res.json({ ruilen: await metRuilVerloop(pagina, false), totaal: eigen.length, grens });
    }
    const persoon = String(req.query.persoon ?? "").trim();
    const sinds = String(req.query.sinds ?? "").trim();
    if (sinds && !ISO_DAY_RE.test(sinds)) return res.status(400).json({ error: "Ongeldige datum in sinds: verwacht een dag als 2026-01-01." });
    const { ruilen, totaal } = await getSwapsArchief({ grens, vanaf, aantal, persoonId: persoon || undefined, sinds: sinds || undefined });
    res.json({ ruilen: await metRuilVerloop(ruilen, true), totaal, grens });
  } catch (err) {
    console.error("Archief van de dienstruilen laden is mislukt.", err);
    res.status(500).json({ error: "Oudere dienstruilen laden is mislukt." });
  }
};

/**
 * Eén ruil, voor een link naar een ruil die niet (meer) in het venster zit:
 * een oude melding of een oud bericht (15-10). Zelfde privacy als de lijst:
 * een chauffeur krijgt alleen een ruil waar hij bij betrokken is, en wat hij
 * niet mag zien is een 404, net als wat niet bestaat (lekt niets).
 */
export const ruilDetail: RequestHandler = async (req: AuthenticatedRequest, res) => {
  try {
    const id = String(req.params.id);
    const staf = isStafRol(req.appUser!.role);
    const selfId = String(req.appUser!.id);
    const nietBeschikbaar = () => res.status(404).json({ error: "Deze dienstruil is niet beschikbaar." });
    // Een id met tekens die een `in`-filter breken (aanhalingsteken, komma,
    // haakje), komt nooit uit de app: meteen 404 in plaats van een vraag
    // die iets anders teruggeeft of faalt.
    if (!id || id.length > 200 || /[",()\\]/.test(id)) return nietBeschikbaar();
    // Alleen precies dit id telt als antwoord.
    const swap = (await getSwapsByIds([id])).find((s) => String(s.id) === id);
    const betrokken = !!swap && (String(swap.requesterId) === selfId || String(swap.targetDriverId ?? "") === selfId);
    if (!swap || (!staf && !betrokken)) return nietBeschikbaar();
    const [metVerloop] = await metRuilRust(await metRuilVerloop([swap], staf), staf, selfId);
    res.json(metVerloop);
  } catch (err) {
    console.error("Dienstruil laden is mislukt.", err);
    res.status(500).json({ error: "Dienstruil laden is mislukt." });
  }
};
