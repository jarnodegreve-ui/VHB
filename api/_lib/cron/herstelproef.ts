import { bouwHerstelPlan } from "../../../shared/herstelPlan.js";
import type express from "express";
import { sendEmail } from "../email.js";
import { bouwRestoreProefMail } from "../mailTeksten.js";
import { isCronAuthorized } from "../middleware.js";
import { getUsersData, checkBackupIntegrity, logCronHeartbeat, getLatestBackup } from "../storage.js";
import { buildBackupPayload } from "./backupInhoud.js";
import { systemMailRecipients } from "./systeemmail.js";

export function mountHerstelproef(app: express.Express) {
  // Maandelijkse restore-proef: de back-up wordt elke nacht gemaakt en op
  // integriteit gecheckt bij het MAKEN — maar of het bestand ook terug te
  // lezen en te herstellen valt, werd nooit geoefend. Deze cron leest de
  // laatste back-up terug, parseert hem en draait dezelfde integriteitscheck;
  // faalt er iets, dan gaat er direct een alarm-mail uit.
  app.get("/api/cron/restore-proef", async (req, res) => {
    if (!isCronAuthorized(req)) {
      return res.status(401).json({ error: "Niet toegestaan." });
    }
    try {
      const issues: string[] = [];
      let filename = "";
      let drogeRun = "";
      try {
        const backup = await getLatestBackup();
        if (!backup) {
          issues.push("geen enkel back-upbestand gevonden in de bucket");
        } else {
          filename = backup.filename;
          let payload: any;
          try {
            payload = JSON.parse(backup.body);
          } catch {
            issues.push(`${backup.filename} is geen geldige JSON`);
          }
          if (payload) {
            const integrity = checkBackupIntegrity(payload);
            if (!integrity.ok) issues.push(...integrity.issues);
            // Sanity: live niet-lege kerncollecties moeten ook in de back-up zitten.
            const liveUsers = (await getUsersData()).length;
            const backupUsers = Array.isArray(payload?.collections?.users) ? payload.collections.users.length : 0;
            if (liveUsers > 0 && backupUsers === 0) issues.push("back-up bevat 0 gebruikers terwijl er live wél zijn");
            // Droge herstelrun: dezelfde controle als het beheerscherm vóór een
            // echt herstel. Alleen blokkades alarmeren; dat er sinds vannacht
            // records bijkwamen is normaal.
            if (payload.collections && typeof payload.collections === "object") {
              const plan = bouwHerstelPlan({
                backup: payload.collections,
                live: (await buildBackupPayload()).collections as Record<string, unknown>,
                exportedAt: typeof payload.exportedAt === "string" ? payload.exportedAt : null,
              });
              issues.push(...plan.blokkades.map((b) => `droge herstelrun: ${b}`));
              drogeRun = `${plan.totaalBackup} records over ${plan.regels.filter((r) => r.inBackup && !r.overgeslagen).length} collecties herstelbaar`;
            }
          }
        }
      } catch (err: any) {
        issues.push(`teruglezen mislukt: ${err?.message || err}`);
      }

      if (issues.length > 0) {
        const recipients = await systemMailRecipients();
        if (recipients.length > 0) {
          const { onderwerp, html, text } = bouwRestoreProefMail({ filename, bevindingen: issues });
          await sendEmail({ to: recipients, context: "restore-proef", soort: "restore-proef", subject: onderwerp, text, html });
        }
        await logCronHeartbeat("restore-proef", `GEFAALD: ${issues.join("; ")}`);
        return res.json({ success: false, issues });
      }
      await logCronHeartbeat("restore-proef", `${filename} teruggelezen, integriteitscheck en droge herstelrun geslaagd${drogeRun ? ` (${drogeRun})` : ""}.`);
      res.json({ success: true, filename, drogeRun });
    } catch (err: any) {
      console.error("[restore-proef] mislukt:", err?.message || err);
      res.status(500).json({ error: "Restore-proef mislukt" });
    }
  });
}
