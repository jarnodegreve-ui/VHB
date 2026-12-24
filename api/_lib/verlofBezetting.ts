import type { RequestHandler } from "express";
import { limietVoorDag } from "../../shared/schemas/verlofLimieten.js";
import { bezettingPerDag } from "../../shared/verlofbezettingPerDag.js";
import { VERLOF_DICHT_FOUT, VERLOF_DICHT_STATUS } from "../../shared/verlofToegang.js";
import { getLeaveData, getUsersData } from "./storage.js";
import type { AuthenticatedRequest } from "./types.js";
import { laadVerlofLimieten } from "./verlofInstellingen.js";
import { verlofDichtVoor } from "./verlofToegang.js";

// Bezetting van de verlofkalender per dag, zonder personen (elke rol mag
// lezen). GET /api/leave geeft een chauffeur bewust enkel eigen verlof
// (privacy), maar daardoor rekende zijn kalender de bezetting op een lege
// lijst: elke dag "Vrij", en de limietwaarschuwing bij het aanvragen kwam
// nooit. Dit endpoint geeft uitsluitend datum + aantal + limiet terug, met
// exact dezelfde telregels als de planner-kant (teltInVerlofbezetting:
// rijdend personeel zonder flexi's; alleen goedgekeurd; ziekte telt niet).
export const verlofBezetting: RequestHandler = async (req: AuthenticatedRequest, res) => {
  try {
    // Dicht voor chauffeurs en techniekers (02-12): geen inzicht in de
    // bezetting, vóór elke lezing.
    if (await verlofDichtVoor(req.appUser!.role)) return res.status(VERLOF_DICHT_STATUS).json(VERLOF_DICHT_FOUT);
    // Echte kalendercheck, zelfde reden als bij de ziekmelding: "2026-02-31"
    // past in de regex maar bestaat niet.
    const isoDay = (v: unknown): string | null => {
      if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
      const d = new Date(`${v}T00:00:00Z`);
      return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : null;
    };
    const van = isoDay(req.query.van);
    const tot = isoDay(req.query.tot);
    if (!van || !tot || tot < van) {
      return res.status(400).json({ error: "Geef een geldige periode op (?van=JJJJ-MM-DD&tot=JJJJ-MM-DD)." });
    }
    // Zelfde grens als dagenVan aan de client-kant: ruim genoeg voor een
    // kalenderjaar, en geen antwoord van duizenden rijen op een tikfout.
    const start = new Date(`${van}T00:00:00Z`);
    const eind = new Date(`${tot}T00:00:00Z`);
    if ((eind.getTime() - start.getTime()) / 86400000 >= 400) {
      return res.status(400).json({ error: "Periode te lang: vraag hoogstens 400 dagen op." });
    }

    const [leave, users] = await Promise.all([getLeaveData(), getUsersData()]);
    // Verloflimieten zoals GET /api/verlof/limieten (instellingen plus de
    // dagtypekalender per dag), dezelfde lader als het rapport.
    const limieten = await laadVerlofLimieten();
    // Zelfde regels als bezettingOp/anderenAfwezigOp aan de client-kant:
    // goedgekeurd, geen ziekte, en de aanvrager telt in de verlofbezetting
    // (een onbekende aanvrager telt mee, net als daar). De telling zelf staat
    // in shared/verlofbezettingPerDag.ts, want ook het rapport
    // "Verlofbezetting per dag" gebruikt ze. Hier gaan BEWUST alleen datum,
    // aantal en limiet naar buiten: elke rol mag dit lezen, namen niet.
    const dagen = bezettingPerDag({ leave, users, van, tot, limietVoor: (dag) => limietVoorDag(limieten, dag) })
      .map(({ datum, aantal, limiet }) => ({ datum, aantal, limiet }));
    res.json({ dagen });
  } catch (err) {
    console.error("Verlofbezetting laden is mislukt.", err);
    res.status(500).json({ error: "Verlofbezetting laden is mislukt." });
  }
};
