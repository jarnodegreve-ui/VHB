import type express from "express";
import { isCronAuthorized } from "../middleware.js";
import { verstuurRoosterMeldingen } from "../planningHeropbouw.js";
import { bewaakTweedeStapVeilig } from "../tweedeStapBewaking.js";
import { markeer } from "../serverTiming.js";
import { logCronHeartbeat } from "../storage.js";

export function mountRoosterMeldingen(app: express.Express) {
  // Rooster-meldingen na automatisch bijgewerkte planning: één melding per
  // chauffeur zodra het dienstoverzicht ROOSTER_MELDING_RUST_MINUTEN stil is
  // (zie de meldingswachtrij in api/_lib/planningHeropbouw.ts). Elke 5 minuten;
  // zonder wachtrij is dit één kleine lezing van app_settings.
  app.get("/api/cron/rooster-meldingen", async (req, res) => {
    if (!isCronAuthorized(req)) {
      return res.status(401).json({ error: "Niet toegestaan." });
    }
    try {
      const uit = await verstuurRoosterMeldingen();
      // Hartslag hooguit één keer per uur: valt deze cron stil, dan blijven de
      // uitgestelde meldingen liggen, en dat hoort de health-check te zien.
      await logCronHeartbeat("rooster-meldingen", uit.status === "verstuurd" ? `Melding naar ${uit.ontvangers} chauffeur(s).` : `Niets te versturen (${uit.status}).`, 60);
      // Tweede taak van deze cron (05-12): de twee-stapsverificatie van
      // planners en admins nakijken (api/_lib/tweedeStapBewaking.ts). Na de
      // roostermeldingen, met een eigen hartslag, en ze gooit nooit: het
      // antwoord en de status van de roostermeldingen blijven wat ze waren.
      // De tussentijden (07-12) splitsen de `[traag]`-regel van deze cron:
      // meldingen, dan de gebruikerslijst, de factoren en de stand.
      markeer(res, "meldingen");
      const tweedeStap = await bewaakTweedeStapVeilig({ stap: (naam) => markeer(res, naam) });
      markeer(res, "stand");
      res.json({ success: true, ...uit, tweedeStap: tweedeStap?.status ?? "mislukt" });
    } catch (err) {
      console.error("Rooster-meldingen versturen is mislukt.", err);
      // Ook als de roostermeldingen stranden loopt de bewaking: een storing
      // daar mag ze niet stilleggen.
      markeer(res, "meldingen");
      await bewaakTweedeStapVeilig({ stap: (naam) => markeer(res, naam) });
      markeer(res, "stand");
      res.status(500).json({ error: "Rooster-meldingen versturen is mislukt." });
    }
  });
}
