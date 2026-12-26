import type express from "express";
import { sendEmail, sendExpiryReminderEmail } from "../email.js";
import { bouwOverzichtMail } from "../mailTeksten.js";
import { sendPushToUsers } from "../push.js";
import { isCronAuthorized } from "../middleware.js";
import { isMissingTableError } from "../deviceGate.js";
import { symbolicateTopFrame } from "../symbolicate.js";
import { getVehicleExpiries, getVehicles } from "../techniekStorage.js";
import { VOERTUIG_VERVAL_LABEL, voertuigNaam } from "../../../shared/schemas/techniek.js";
import { heeftRol, isTechnieker } from "../../../shared/toegang.js";
import { leesTweedeStapCijfer } from "../tweedeStapBewaking.js";
import { berekenCoverageAdvies } from "../dekkingsAdvies.js";
import { berekenDekkingsGaten } from "../dekkingsGaten.js";
import { weekcijfers } from "../weekcijfers.js";
// Gedeelde API-contracten (zod) — zelfde schemas als de formulieren in src/.
import { addDagenIso, brusselsDay, DAG_DMJ, DAG_KORT, isDigestRuis, EXPIRY_SOORT_LABEL, isActieveStaf } from "../helpers.js";
// Excel-werk (xlsx lui geladen, daarom async): zie api/_lib/matrixXlsx.ts.
import { getUsersData, getClientErrorsSince, getClientErrorStatuses, logCronHeartbeat, getUserExpiries } from "../storage.js";
import { viewUrl } from "../collectie.js";
import { systemMailRecipients } from "./systeemmail.js";

/** Wat er met het overzicht gebeurde, in de woorden van de hartslag. Zonder
 *  SMTP telt de mail als "afgehandeld" (alerted), zoals altijd: dat is de
 *  bekende stand van een omgeving zonder mailserver. */
export const overzichtVerzending = (r: { ok: boolean; mocked: boolean; overgeslagen?: boolean }): { woord: string; alerted: boolean; reden?: string } => {
  if (r.overgeslagen) return { woord: "niet verstuurd (mail staat uit in Beheer › Mails)", alerted: false, reden: "mail uit" };
  if (r.mocked) return { woord: "alleen gelogd (geen SMTP ingesteld)", alerted: true };
  if (!r.ok) return { woord: "NIET verstuurd (verzending mislukt)", alerted: false, reden: "verzending mislukt" };
  return { woord: "verstuurd", alerted: true };
};

export function mountDagoverzicht(app: express.Express) {
  // Foutmelding-digest: periodiek (Vercel-cron) de client-fouten van het
  // afgelopen interval samenvatten en mailen, zodat een storing/foutenpiek niet
  // onopgemerkt blijft tot een chauffeur klaagt. DB-gebaseerd (geen per-instance
  // telprobleem). Stuurt naar ALERT_EMAIL als die env-var bestaat, anders naar
  // alle admin-accounts. Stuurt niets als er geen fouten zijn.
  // Wekelijkse cijfermail (maandagochtend): actieve gebruikers, afgehandelde
  // aanvragen en de foutentrend van de afgelopen week — voor Jarno's
  // maandagoverzicht zonder het portaal te openen. Zelfde ontvangers en
  // opt-out als de andere systeemmails.
  app.get("/api/cron/error-digest", async (req, res) => {
    if (!isCronAuthorized(req)) {
      return res.status(401).json({ error: "Niet toegestaan." });
    }
    try {
      // Default 1440 min (24u): de cron draait dagelijks — een Hobby-plan staat
      // geen vaker-dan-daagse cron toe. Op Pro kun je de cron frequenter zetten
      // en deze env navenant verlagen (bv. 60 voor uurlijks).
      // Weekoverzicht i.p.v. dagoverzicht (Jarno 05-09: dagelijkse mail was
      // storend): de cron blijft dagelijks draaien (vervaldata-pushes en het
      // dekkingsoverzicht horen elke dag), maar de mail gaat alleen op de
      // ERROR_DIGEST_WEEKDAG (0 = zondag … 6; standaard 1 = maandag) en kijkt
      // dan zeven dagen terug. ERROR_DIGEST_WEEKDAG=elke = weer dagelijks.
      const weekdag = (process.env.ERROR_DIGEST_WEEKDAG ?? "1").trim().toLowerCase();
      const mailVandaag = weekdag === "elke" || String(new Date().getDay()) === weekdag;
      const intervalMin = Number(process.env.ERROR_DIGEST_INTERVAL_MIN) > 0
        ? Number(process.env.ERROR_DIGEST_INTERVAL_MIN)
        : weekdag === "elke" ? 1440 : 10080;
      const minCount = Number(process.env.ERROR_DIGEST_MIN_COUNT) > 0
        ? Number(process.env.ERROR_DIGEST_MIN_COUNT)
        : 0;
      const sinceMs = Date.now() - intervalMin * 60 * 1000;
      const sinceIso = new Date(sinceMs).toISOString();

      // Tijdsbudget (05-11): de secties hieronder doen elk hun eigen
      // databasewerk, pushes en mails; samen liepen ze zonder rem tegen de
      // 60 s van de functie aan, en dan vertrok de mail niet. Na het budget
      // wordt er niets meer verzameld en meldt de mail wat overgeslagen is.
      // performance.now, niet Date: monotoon en onafhankelijk van een
      // nagebootste klok. Instelbaar voor de tests (ERROR_DIGEST_BUDGET_MS).
      const gestart = performance.now();
      const budgetMs = Number(process.env.ERROR_DIGEST_BUDGET_MS) > 0 ? Number(process.env.ERROR_DIGEST_BUDGET_MS) : 40_000;
      const afgekapt: string[] = [];
      const opTijd = (sectie: string) => {
        if (performance.now() - gestart < budgetMs) return true;
        afgekapt.push(sectie);
        return false;
      };

      const allErrors = await getClientErrorsSince(sinceIso);
      // Levenscyclus ("sessie verlopen") en deploy-ruis (chunk-laadfouten die
      // lazyWithRetry al opvangt) horen niet in de mail — zie isDigestRuis.
      // Ook groepen die de admin in Systeemstatus op 'genegeerd' zette blijven
      // buiten de mail. De rijen blijven wél in de DB en in Systeem Status zichtbaar.
      const statussen = await getClientErrorStatuses();
      const genegeerd = (e: { fingerprint?: string }) => Boolean(e.fingerprint && statussen?.get(e.fingerprint)?.status === "genegeerd");
      const errors = allErrors.filter((e) => !isDigestRuis(e.message) && !genegeerd(e));
      const filtered = allErrors.length - errors.length;

      // Vervaldata-bewaker (07-08): één keer per dag — dus in deze cron —
      // nakijken welke documenten (Code 95 / medische schifting) bijna
      // verlopen. Pushes op de vaste mijlpalen 90/30/7/0 dagen: de cron draait
      // 1×/dag, dus dat is vanzelf exact één push per mijlpaal, zonder aparte
      // verstuurd-administratie. De mailsectie hieronder toont alles binnen 60
      // dagen (herhaling in een dagoverzicht is juist de bedoeling).
      // Best-effort — mag het dagoverzicht nooit breken.
      // Extra secties van het overzicht (documenten, voertuigen, openstaande
      // diensten) als opsommingen voor de lay-out, in deze volgorde.
      const extraLijsten: Array<{ kop: string; items: string[] }> = [];
      if (opTijd("documenten")) try {
        const [expiries, alleUsers] = await Promise.all([getUserExpiries(), getUsersData()]);
        const actief = new Map(alleUsers.filter((u: any) => u.isActive !== false).map((u: any) => [String(u.id), u]));
        const vandaag = brusselsDay(new Date().toISOString());
        const dagenTot = (d: string) => Math.round((Date.parse(d) - Date.parse(vandaag)) / 86400000);
        const rijen = expiries
          // Alleen bewaakte soorten (rijbewijs is er uit): een achtergebleven
          // rij mag geen push of mailregel meer veroorzaken.
          .filter((e) => actief.has(e.userId) && Boolean(EXPIRY_SOORT_LABEL[e.soort]))
          .map((e) => ({
            ...e,
            naam: String((actief.get(e.userId) as any)?.name ?? "Onbekend"),
            label: EXPIRY_SOORT_LABEL[e.soort],
            dagen: dagenTot(e.validUntil),
          }))
          .filter((e) => Number.isFinite(e.dagen))
          .sort((a, b) => a.dagen - b.dagen);
        for (const e of rijen) {
          if (e.dagen === 90 || e.dagen === 30 || e.dagen === 7 || e.dagen === 0) {
            // De tik opent Documenten, waar de eigen vervaldata staan (11-11;
            // vroeger het dashboard, waar er niets over te zien is). Alleen voor
            // wie dat scherm mag openen: de rollen van `documenten` in
            // src/app/routes.tsx (chauffeur en technieker, ook "Ook technieker").
            // Een planner of admin met een attest blijft op het dashboard landen.
            const ontvanger = actief.get(e.userId) as { role: string; ookTechnieker?: boolean };
            await sendPushToUsers([e.userId], {
              title: e.dagen === 0 ? `${e.label} verloopt vandaag` : `${e.label} verloopt over ${e.dagen} dagen`,
              soort: "systeem",
              body: `Je ${e.label.toLowerCase()} is geldig tot ${DAG_DMJ(e.validUntil)}. Regel tijdig de vernieuwing en geef het door aan de planning.`,
              url: heeftRol(ontvanger, ["chauffeur", "technieker"]) ? viewUrl("documenten") : "/",
            });
            // Óók per e-mail naar de chauffeur zelf (idee 46): push bereikt maar
            // een handvol chauffeurs, mail wél. Best-effort, mag de cron niet
            // laten vallen. Eén mijlpaal per dag ⇒ vanzelf één mail per mijlpaal.
            const mailAdres = String((actief.get(e.userId) as any)?.email ?? "").trim();
            if (mailAdres) {
              try {
                await sendExpiryReminderEmail({
                  to: mailAdres,
                  name: e.naam,
                  soortLabel: e.label,
                  validUntil: e.validUntil,
                  dagen: e.dagen,
                });
              } catch (mailErr: any) {
                console.error("[error-digest] vervaldata-mail mislukt:", mailErr?.message ?? mailErr);
              }
            }
          }
        }
        const teMelden = rijen.filter((e) => e.dagen <= 60);
        if (teMelden.length > 0) {
          const regel = (e: (typeof teMelden)[number]) =>
            e.dagen < 0
              ? `${e.naam}, ${e.label} is VERLOPEN sinds ${DAG_DMJ(e.validUntil)} (${Math.abs(e.dagen)} dagen)`
              : e.dagen === 0
                ? `${e.naam}, ${e.label} verloopt VANDAAG (${DAG_DMJ(e.validUntil)})`
                : `${e.naam}, ${e.label} verloopt over ${e.dagen} ${e.dagen === 1 ? "dag" : "dagen"} (${DAG_DMJ(e.validUntil)})`;
          extraLijsten.push({ kop: "Documenten (binnen 60 dagen)", items: teMelden.map(regel) });
        }
      } catch (err: any) {
        console.error("[error-digest] vervaldata-sectie mislukt:", err?.message ?? err);
      }

      // Vervaldata per voertuig (techniek, 13-09): keuring SBAT, brandblussers,
      // tachograaf. Zelfde mijlpalen-mechaniek als hierboven, maar de push gaat
      // naar de techniekers (ook een chauffeur met "Ook technieker") en admins
      // (het voertuig heeft geen mailbox) en de mailsectie toont alles binnen
      // 60 dagen. Best-effort.
      if (opTijd("voertuigen")) try {
        const [voertuigExpiries, voertuigen, alleUsers] = await Promise.all([getVehicleExpiries(), getVehicles(), getUsersData()]);
        const perVoertuig = new Map(voertuigen.filter((v) => v.status !== "uit_dienst").map((v) => [v.id, v]));
        const vandaag = brusselsDay(new Date().toISOString());
        const dagenTot = (d: string) => Math.round((Date.parse(d) - Date.parse(vandaag)) / 86400000);
        const rijen = voertuigExpiries
          .filter((e) => perVoertuig.has(e.vehicleId) && Boolean(VOERTUIG_VERVAL_LABEL[e.soort]))
          .map((e) => ({ ...e, naam: voertuigNaam(perVoertuig.get(e.vehicleId)!), label: VOERTUIG_VERVAL_LABEL[e.soort], dagen: dagenTot(e.validUntil) }))
          .filter((e) => Number.isFinite(e.dagen))
          .sort((a, b) => a.dagen - b.dagen);
        const ontvangers = alleUsers
          .filter((u: any) => u.isActive !== false && (isTechnieker(u) || u.role === "admin"))
          .map((u: any) => String(u.id));
        for (const e of rijen) {
          if (e.dagen === 60 || e.dagen === 30 || e.dagen === 7 || e.dagen === 0) {
            await sendPushToUsers(ontvangers, {
              title: e.dagen === 0 ? `${e.naam}: ${e.label} verloopt vandaag` : `${e.naam}: ${e.label} verloopt over ${e.dagen} dagen`,
              soort: "techniek",
              body: `Geldig tot ${DAG_DMJ(e.validUntil)}. Plan de keuring of vervanging in.`,
              url: "/?view=voertuigen",
            });
          }
        }
        const teMelden = rijen.filter((e) => e.dagen <= 60);
        if (teMelden.length > 0) {
          const regel = (e: (typeof teMelden)[number]) =>
            e.dagen < 0
              ? `${e.naam}, ${e.label} is VERLOPEN sinds ${DAG_DMJ(e.validUntil)} (${Math.abs(e.dagen)} dagen)`
              : e.dagen === 0
                ? `${e.naam}, ${e.label} verloopt VANDAAG (${DAG_DMJ(e.validUntil)})`
                : `${e.naam}, ${e.label} verloopt over ${e.dagen} ${e.dagen === 1 ? "dag" : "dagen"} (${DAG_DMJ(e.validUntil)})`;
          extraLijsten.push({ kop: "Voertuigen (binnen 60 dagen)", items: teMelden.map(regel) });
        }
      } catch (err: any) {
        // Vóór de migratie bestaat de tabel niet: stil overslaan.
        if (!isMissingTableError(err)) console.error("[error-digest] voertuig-vervaldata-sectie mislukt:", err?.message ?? err);
      }

      // Proactieve advisor (idee 3, 18-08): elke ochtend de openstaande diensten
      // van de komende 7 dagen mét het collega-advies per gat — de planner hoeft
      // het portaal niet meer te openen om te wéten dat er iets openstaat. Best-
      // effort, mag het dagoverzicht nooit breken. Per gat draait de volledige
      // adviesberekening; cap op 8 zodat de cron niet ontspoort bij een lege maand.
      if (opTijd("openstaande diensten")) try {
        const vandaagBrussel = brusselsDay(new Date().toISOString());
        const dagen = await berekenDekkingsGaten(vandaagBrussel, addDagenIso(vandaagBrussel, 6));
        const gaten = dagen.flatMap((d) => d.missing.map((code) => ({ date: d.date, code })));
        if (gaten.length > 0) {
          const MAX_ADVIEZEN = 8;
          const regels: string[] = [];
          for (const gat of gaten.slice(0, MAX_ADVIEZEN)) {
            try {
              const advies = await berekenCoverageAdvies(gat.date, gat.code);
              regels.push(`${DAG_KORT(gat.date)}, dienst ${gat.code}: ${advies.samenvatting}`);
            } catch (err: any) {
              // Ook een geweigerd venster (AdviesBereikFout: een dag die niet
              // bestaat) komt hier uit: het gat blijft in de mail staan, de
              // reden in het log, de rest van het dagoverzicht gaat door.
              console.error(`[error-digest] advies voor ${gat.date}, dienst ${gat.code} mislukt:`, err?.message ?? err);
              regels.push(`${DAG_KORT(gat.date)}, dienst ${gat.code}: advies kon niet berekend worden.`);
            }
          }
          if (gaten.length > MAX_ADVIEZEN) {
            regels.push(`…en nog ${gaten.length - MAX_ADVIEZEN} openstaande diensten, zie Openstaande diensten in het portaal.`);
          }
          extraLijsten.push({ kop: "Openstaande diensten (komende 7 dagen)", items: regels });
          // Push naar planners/admins — 1×/dag en alleen als er echt iets
          // openstaat (geen ruis bij een gedekte week, zelfde principe als
          // isDigestRuis). Mail blijft het volledige overzicht.
          const alleVoorPush = await getUsersData();
          const planners = (alleVoorPush as any[])
            .filter(isActieveStaf)
            .map((u) => String(u.id));
          if (planners.length > 0) {
            await sendPushToUsers(planners, {
              title: `${gaten.length} openstaande dienst${gaten.length === 1 ? "" : "en"} komende 7 dagen`,
              soort: "planning",
              body: regels[0].slice(0, 140),
              url: viewUrl("dekking"),
            });
          }
        }
      } catch (err: any) {
        console.error("[error-digest] openstaande-diensten-sectie mislukt:", err?.message ?? err);
      }

      // Bewust GEEN drempel meer (verzoek Jarno, 02-08): elke dag een overzicht,
      // ook bij nul meldingen. Een mail die alleen bij problemen komt, laat je
      // je afvragen of hij niet gewoon niet verstuurd is. ERROR_DIGEST_MIN_COUNT
      // blijft bestaan voor wie hem toch wil gebruiken; standaard 0 = altijd.
      if (minCount > 0 && errors.length < minCount) {
        await logCronHeartbeat("error-digest", `Onder de drempel (${errors.length} meldingen${filtered ? ` + ${filtered} genegeerd als ruis` : ""} in ${intervalMin} min).`);
        return res.json({ success: true, count: errors.length, ignored: filtered, alerted: false });
      }

      if (!mailVandaag) {
        await logCronHeartbeat("error-digest", `Geen mail vandaag (weekoverzicht op weekdag ${weekdag}); ${errors.length} meldingen in de wachtrij`);
        return res.json({ success: true, count: errors.length, ignored: filtered, alerted: false, reason: "weekoverzicht" });
      }

      // Bepaal de ontvangers.
      const recipients = await systemMailRecipients();
      if (recipients.length === 0) {
        return res.json({ success: true, count: errors.length, alerted: false, reason: "geen ontvangers" });
      }

      // Groepeer op bron + bericht. getClientErrorsSince sorteert nieuwste
      // eerst, dus de stack bij het aanmaken van de groep is de recentste.
      const groups = new Map<string, { source: string; message: string; count: number; lastUrl?: string; lastStack?: string }>();
      for (const e of errors) {
        const key = `${e.source || "?"}::${e.message}`;
        const g = groups.get(key) ?? { source: e.source || "onbekend", message: e.message, count: 0, lastUrl: e.url, lastStack: e.stack };
        g.count += 1;
        groups.set(key, g);
      }
      const sorted = [...groups.values()].sort((a, b) => b.count - a.count);

      // Geminifieerde stacks terugvertalen naar src/-posities (best-effort,
      // alleen de top — de sourcemap-consumer wordt per bundel gecachet).
      const originOf = new Map<(typeof sorted)[number], string>();
      for (const g of sorted.slice(0, 8)) {
        try {
          const origin = await symbolicateTopFrame(g.lastStack);
          if (origin) originOf.set(g, origin);
        } catch { /* digest nooit laten falen op symbolicatie */ }
      }

      const meldingItems = sorted.slice(0, 15)
        .map((g) => `${g.count}× [${g.source}] ${g.message}${originOf.has(g) ? ` → ${originOf.get(g)}` : ""}${g.lastUrl ? ` (${g.lastUrl})` : ""}`);
      if (sorted.length > 15) meldingItems.push(`…en nog ${sorted.length - 15} andere foutsoorten.`);

      const windowLabel = intervalMin % 1440 === 0 && intervalMin > 1440
        ? `${intervalMin / 1440} dagen`
        : intervalMin % 60 === 0 ? `${intervalMin / 60} uur` : `${intervalMin} min`;
      const overzichtNaam = weekdag === "elke" ? "dagoverzicht" : "weekoverzicht";

      // Hoeveel toestellen/gebruikers raakte het? Dát is het signaal, niet het
      // aantal meldingen: 16 meldingen van één toestel is iemand die zit te
      // klikken tijdens een deploy, 16 verdeeld over tien mensen is een storing.
      // Lege userId = niet ingelogd; die tellen als één groep 'onbekend'.
      const gebruikers = new Set(errors.map((e) => String(e.userId || "").replace(/^onbevestigd:/, "") || "onbekend"));
      const impact = errors.length === 0
        ? "geen meldingen"
        : `${errors.length} melding${errors.length === 1 ? "" : "en"}, ${gebruikers.size} ${gebruikers.size === 1 ? "toestel" : "toestellen"}`;

      // Neutrale toon, bewust zonder waarschuwingsteken (verzoek Jarno, 02-08):
      // dit is een overzicht dat élke week komt, geen alarm. Wat er wél toe
      // doet, hoeveel mensen geraakt zijn, staat in de onderwerpregel en als
      // pil bovenaan (bouwOverzichtMail).
      const ruisregel = filtered > 0
        ? `${filtered} melding${filtered === 1 ? "" : "en"} niet meegeteld (verlopen sessies en laadfouten vlak na een uitrol, die vangt de app zelf op).`
        : "";
      // De weekcijfers (vroeger de aparte maandagmail) alleen in het weekoverzicht.
      const week = weekdag === "elke" || !opTijd("weekcijfers") ? [] : await weekcijfers().catch((err) => {
        console.error("[error-digest] weekcijfers mislukt:", err?.message ?? err);
        return [] as Array<{ label: string; waarde: string }>;
      });
      // Wie van de planners en admins een twee-stapsverificatie heeft (05-12):
      // één regel bij de weekcijfers, uit de stand van de bewaking. Alleen in
      // het weekoverzicht, en nooit een reden om de mail te laten vallen.
      if (weekdag !== "elke" && opTijd("twee-stapsverificatie")) {
        week.push(await leesTweedeStapCijfer().catch((err) => {
          console.error("[error-digest] twee-stapsverificatie mislukt:", err?.message ?? err);
          return { label: "Twee-stapsverificatie", waarde: "niet nagekeken" };
        }));
      }
      if (afgekapt.length > 0) {
        // De secties documenten en voertuigen versturen ook de mijlpaalpushes
        // (90/30/7/0 resp. 60/30/7/0 dagen); morgen is het 89 of 29, dus wat
        // vandaag overgeslagen is komt niet "de volgende keer opnieuw".
        const gevolg = (s: string) => (s === "documenten" || s === "voertuigen"
          ? "de mijlpaalmeldingen (push) van vandaag zijn daardoor niet verstuurd, kijk het scherm na"
          : "de volgende keer opnieuw");
        extraLijsten.push({ kop: "Niet verzameld (tijd op)", items: afgekapt.map((s) => `${s}: overgeslagen, het overzicht had geen tijd meer; ${gevolg(s)}.`) });
      }
      // g.source/message/lastUrl zijn door de client aangeleverd; de lay-out
      // escapet elke regel, anders is de digest-mail een HTML-injectiekanaal
      // richting de admins.
      const { onderwerp, html, text } = bouwOverzichtMail({
        naam: overzichtNaam,
        impact,
        toon: errors.length === 0 ? "goed" : "aandacht",
        venster: windowLabel,
        cijfers: week,
        lijsten: extraLijsten,
        meldingen: meldingItems,
        soorten: sorted.length,
        ...(ruisregel ? { ruis: ruisregel } : {}),
      });

      const result = await sendEmail({ to: recipients, subject: onderwerp, text, html, context: "error-digest", soort: "weekoverzicht" });
      // De hartslag zegt wat er echt gebeurde (nr. 13): vroeger stond er
      // "verstuurd", ook als het overzicht uit stond in Beheer › Mails, er
      // geen SMTP was of de verzending mislukte.
      const verzonden = overzichtVerzending(result);
      console.log(`[error-digest] ${errors.length} fouten, mail naar ${recipients.length} ontvanger(s), ${verzonden.woord}`);
      await logCronHeartbeat("error-digest", `${overzichtNaam[0].toUpperCase()}${overzichtNaam.slice(1)} ${verzonden.woord}: ${impact}${filtered ? `, ${filtered} als ruis genegeerd` : ""} → ${recipients.length} ontvanger(s)${afgekapt.length ? `, afgekapt: ${afgekapt.join(", ")}` : ""}.`);
      res.json({ success: true, count: errors.length, alerted: verzonden.alerted, recipients: recipients.length, mocked: result.mocked, ...(verzonden.reden ? { reason: verzonden.reden } : {}), ...(afgekapt.length ? { afgekapt } : {}) });
    } catch (err: any) {
      console.error("[error-digest] mislukt:", err?.message || err);
      console.error("Digest mislukt", err);
      res.status(500).json({ error: "Digest mislukt" });
    }
  });
}
