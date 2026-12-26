import type express from "express";
import { sendEmail } from "../email.js";
import { bouwBackupIntegriteitMail, bouwBackupWeekkopieMail } from "../mailTeksten.js";
import { isCronAuthorized } from "../middleware.js";
import { encryptOpensslCompatible } from "../backupCrypto.js";
import { storeBackup, checkBackupIntegrity, pruneOldRecords, logCronHeartbeat } from "../storage.js";
import { opruimBudget, ruimWeesBijlagenOp } from "../bijlagenOpruim.js";
import { buildBackupPayload } from "./backupInhoud.js";
import { systemMailRecipients } from "./systeemmail.js";

export function mountNachtelijkeBackup(app: express.Express) {
  // Nachtelijke back-up, aangeroepen door de Vercel-cron (zie vercel.json).
  // Vercel stuurt automatisch `Authorization: Bearer ${CRON_SECRET}` mee als
  // die env-var in het project staat — zonder geldig secret: 401.
  app.get("/api/cron/backup", async (req, res) => {
    if (!isCronAuthorized(req)) {
      return res.status(401).json({ error: "Niet toegestaan." });
    }
    // Startmoment op de monotone klok: de opruiming van de bijlagen krijgt
    // onderaan wat er van de 60 s van de functie overblijft.
    const gestart = performance.now();
    try {
      const payload = await buildBackupPayload();
      const filename = `vhb-backup-${payload.exportedAt.slice(0, 10)}.json`;
      const json = JSON.stringify(payload);
      const stored = await storeBackup(filename, json);
      console.log(`[cron-backup] ${filename} opgeslagen, ${stored.removedOld} oude back-up(s) opgeruimd.`);

      // Integriteitscheck: vangt een stille lege/kapotte back-up (geen admin,
      // ontbrekende collectie, niet-serialiseerbaar) vóór het pas bij een échte
      // restore opvalt. Bij problemen mailen naar ALERT_EMAIL/admins.
      const integrity = checkBackupIntegrity(payload);
      if (!integrity.ok) {
        console.error(`[cron-backup] INTEGRITEIT: ${integrity.issues.join("; ")}`);
        try {
          const alertTo = await systemMailRecipients();
          if (alertTo.length > 0) {
            const { onderwerp, html, text } = bouwBackupIntegriteitMail({ filename, bevindingen: integrity.issues });
            await sendEmail({ to: alertTo, context: "backup-integrity", soort: "backup-integriteit", subject: onderwerp, text, html });
          }
        } catch (mailErr) {
          console.error("[cron-backup] integriteit-alert mailen mislukt:", mailErr);
        }
      }

      // Wekelijkse off-site kopie (zondag): de bucket-back-ups wonen in
      // hetzélfde Supabase-project — bij projectverlies zijn ze mee weg. Een
      // mail-bijlage naar ALERT_EMAIL/admins is de goedkoopste externe kopie.
      // VERSLEUTELD (30/07): de bijlage bevatte de volledige personeelsdata
      // leesbaar in mailboxen én in het Resend-dashboard — één gehackte
      // mailbox was een compleet datalek. Zonder BACKUP_PASSPHRASE wordt er
      // NIET gemaild (fail-closed) — de nachtelijke bucket-kopie blijft er.
      let mailedOffsite = false;
      if (new Date().getUTCDay() === 0) {
        const passphrase = process.env.BACKUP_PASSPHRASE;
        if (!passphrase) {
          console.error("[cron-backup] BACKUP_PASSPHRASE ontbreekt, wekelijkse off-site mail overgeslagen (bewust: nooit onversleuteld mailen).");
        } else {
          const recipients = await systemMailRecipients();
          if (recipients.length > 0) {
            const encrypted = encryptOpensslCompatible(json, passphrase);
            const { onderwerp, html, text } = bouwBackupWeekkopieMail({ filename, exportedAt: payload.exportedAt });
            const result = await sendEmail({
              to: recipients,
              context: "weekly-backup",
              soort: "backup-weekkopie",
              subject: onderwerp,
              text,
              html,
              attachments: [{ filename: `${filename}.enc`, content: encrypted }],
            });
            mailedOffsite = result.ok && !result.mocked;
          }
        }
      }

      // De heartbeat van de back-up EERST: de back-up staat op dit punt al
      // opgeslagen. De retentie en de opruiming hieronder praten met de
      // database, Storage en het log; blijft daar iets hangen, dan mag dat
      // nooit lezen als "de back-up is mislukt". (Tot 05-11 liep de retentie
      // vóór deze regel, tegen het commentaar in.)
      await logCronHeartbeat("backup", `${filename} opgeslagen (${stored.removedOld} oude opgeruimd${mailedOffsite ? ", off-site kopie gemaild" : ""}${integrity.ok ? "" : `, ⚠️ integriteit: ${integrity.issues.join(", ")}`}).`);

      // Retentie ná de back-up: de zojuist gemaakte back-up bevat de volledige
      // historiek nog, daarna mag oud grut weg (fouten 30 d, auditlog 1 jaar,
      // instelbaar via env). Best-effort: mag de back-up-respons niet breken.
      const errorDays = Number(process.env.RETENTION_ERROR_DAYS) > 0 ? Number(process.env.RETENTION_ERROR_DAYS) : 30;
      const logDays = Number(process.env.RETENTION_LOG_DAYS) > 0 ? Number(process.env.RETENTION_LOG_DAYS) : 365;
      const noteDays = Number(process.env.RETENTION_NOTE_DAYS) > 0 ? Number(process.env.RETENTION_NOTE_DAYS) : 90;
      // Meldingen (meldingencentrum): na 90 dagen geschiedenis.
      const meldingDays = Number(process.env.RETENTION_MELDING_DAYS) > 0 ? Number(process.env.RETENTION_MELDING_DAYS) : 90;
      // Aanwezigheid: het overzicht kijkt hoogstens 90 dagen terug, dus verder
      // bewaren levert niets op en is wél doorlopende registratie van gedrag.
      const aanwezigheidDays = Number(process.env.RETENTION_AANWEZIGHEID_DAYS) > 0 ? Number(process.env.RETENTION_AANWEZIGHEID_DAYS) : 90;
      const pruned = await pruneOldRecords({ errorDays, logDays, noteDays, meldingDays, aanwezigheidDays });
      const prunedTotal = pruned.clientErrors + pruned.activityLog + pruned.planningNotes + pruned.pushSubscriptions + pruned.meldingen + pruned.aanwezigheid + pruned.mailLog;
      if (prunedTotal > 0) {
        const uitkomst = `${pruned.clientErrors} client-fouten (>${errorDays}d), ${pruned.activityLog} log-regels (>${logDays}d), ${pruned.planningNotes} dienstnotities (>${noteDays}d), ${pruned.meldingen} meldingen (>${meldingDays}d), ${pruned.aanwezigheid} aanwezigheidssessies (>${aanwezigheidDays}d), ${pruned.mailLog} mail-logregels (>${logDays}d) en ${pruned.pushSubscriptions} verweesde push-abonnementen opgeruimd`;
        console.log(`[cron-backup] retentie: ${uitkomst}.`);
        // Eigen regel in het log, zoals de bijlagen hieronder: de heartbeat
        // van de back-up draagt de retentie niet meer.
        await logCronHeartbeat("retentie", `Retentie: ${uitkomst}.`);
      }

      // Bijlagen van verwijderde omleidingen en updates: pas nu opruimen, een
      // dag na het verdwijnen van het record, zodat "Ongedaan maken" de PDF's
      // kon terughangen (api/_lib/bijlagenOpruim.ts). Gooit nooit en houdt
      // zich aan een tijdsbudget: wat niet meer aan de beurt komt blijft
      // staan tot de volgende nacht. De uitkomst krijgt haar eigen regel.
      const bijlagen = await ruimWeesBijlagenOp(Date.now(), { budgetMs: opruimBudget(performance.now() - gestart) });
      const bijlagenTotaal = bijlagen.omleidingen + bijlagen.updates;
      if (bijlagenTotaal > 0 || bijlagen.overgeslagen.length > 0) {
        const uitkomst = `${bijlagen.omleidingen} van omleidingen en ${bijlagen.updates} van updates opgeruimd${bijlagen.overgeslagen.length ? `, overgeslagen: ${bijlagen.overgeslagen.join("; ")}` : ""}`;
        console.log(`[cron-backup] bijlagen: ${uitkomst}.`);
        await logCronHeartbeat("bijlagen-opruim", `Verweesde bijlagen: ${uitkomst}.`);
      }

      res.json({ success: true, filename, removedOld: stored.removedOld, mailedOffsite, pruned, bijlagen, integrity });
    } catch (err: any) {
      console.error("[cron-backup] mislukt:", err?.message || err);
      console.error("Back-up mislukt", err);
      res.status(500).json({ error: "Back-up mislukt" });
    }
  });
}
