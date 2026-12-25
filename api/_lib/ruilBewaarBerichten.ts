/**
 * Wat er vertrekt nadat POST /api/swaps een lijst dienstruilen bewaarde: de
 * regel in het logboek, de melding en de mail. Het adres staat in ruilRoutes.ts
 * en roept dit aan als de ruil zelf al geschreven is.
 *
 * Een beslissing over één ruil (ruilBeslissing.ts) heeft haar eigen berichten.
 * Ze lijken erop en zijn bewust niet samengelegd: daar beschrijft de tekst de
 * opgeslagen ruil, hier de ruil zoals ze net geschreven is.
 */
import { sendEmail } from "./email.js";
import { normalizeSwapType } from "./helpers.js";
import { bouwRuilaanvraagMail } from "./mailTeksten.js";
import { recordUrl } from "./meldingen.js";
import { naamVoorMelding, ruilAanvraagMelding } from "./meldingTeksten.js";
import { sendPushToUsers } from "./push.js";
import { ruilMailFeiten } from "./ruilBeslisMail.js";
import { logActivity } from "./storage.js";
import type { AppUserIntern, AuthenticatedRequest, SwapRecord } from "./types.js";

/** Een regel in het logboek voor elke ruil die uit de lijst verdween. */
export const logVerwijderdeRuilen = async ({ req, swapIdsToDelete, previousById, userName }: {
  req: AuthenticatedRequest;
  swapIdsToDelete: string[];
  previousById: ReadonlyMap<string, SwapRecord>;
  userName: (id: string) => string;
}): Promise<void> => {
  // Verwijderde ruilen laten anders geen enkel spoor na: een intrekking door
  // de aanvrager is legitiem, maar een staflid dat een geaccepteerde aanvraag
  // stil weggooit hoort zichtbaar te zijn (verlof logt dit al wél).
  for (const id of swapIdsToDelete) {
    const weg = previousById.get(String(id));
    if (!weg) continue;
    await logActivity(
      req,
      "swaps",
      "Dienstruil verwijderd",
      `${userName(String(weg.requesterId))}, dienstruil verwijderd (status ${weg.status}).`,
      { type: "swap", id: String(id) },
    );
  }
};

/** Elke nieuwe aanvraag: het logboek, de melding aan de collega en de mail aan
 *  de admins, in die volgorde en de ene aanvraag na de andere. */
export const meldNieuweAanvragen = async ({ req, nieuweRecords, usersForLog, userName }: {
  req: AuthenticatedRequest;
  nieuweRecords: any[];
  usersForLog: AppUserIntern[];
  userName: (id: string) => string;
}): Promise<void> => {
  for (const next of nieuweRecords) {
    const isTakeover = normalizeSwapType(next.swapType) === "overname";
    await logActivity(
      req,
      "swaps",
      "Dienstruil aangevraagd",
      isTakeover
        ? `${userName(next.requesterId)} bood een dienst aan ter overname (zonder tegenprestatie).`
        : `${userName(next.requesterId)} bood een dienst aan voor ruil.`,
      { type: "swap", id: next.id },
    );
    // De aangezochte collega krijgt direct een seintje, met wat hij krijgt
    // en wat de aanvrager ervoor neemt (meldingTeksten.ts).
    if (next.targetDriverId) {
      const aanvraag = ruilAanvraagMelding(next, { aanvrager: naamVoorMelding(usersForLog, next.requesterId), collega: naamVoorMelding(usersForLog, next.targetDriverId) });
      await sendPushToUsers([String(next.targetDriverId)], {
        title: aanvraag.titel,
        soort: "ruil",
        body: aanvraag.body,
        url: recordUrl("ruil-verzoeken", next.id),
      });
    }
    // De admins krijgen per aanvraag een mail (13-10, vraag Jarno), elk
    // apart; uit te zetten in Beheer › Mails (soort ruilaanvraag). Best-
    // effort: de aanvraag staat al, een mailfout mag geen 500 worden.
    try {
      const admins = usersForLog.filter((u) => u.role === "admin" && u.isActive !== false && u.email).map((u) => u.email as string);
      if (admins.length > 0) {
        // Dienst en tegenprestatie: dezelfde bron als de mail bij de
        // beslissing (ruilMailFeiten in api/_lib/ruilBeslisMail.ts).
        const feiten = await ruilMailFeiten(next);
        const { onderwerp, html, text } = bouwRuilaanvraagMail({
          aanvrager: userName(next.requesterId),
          collega: next.targetDriverId ? userName(String(next.targetDriverId)) : null,
          dienst: feiten.dienst,
          tegenprestatie: feiten.tegenprestatie,
          reden: String(next.reason ?? "").trim(),
          overname: feiten.overname,
          doelPad: recordUrl("ruil-verzoeken", next.id),
        });
        for (const adres of admins) {
          await sendEmail({ to: [adres], context: `swap:${next.id}`, soort: "ruilaanvraag", door: userName(next.requesterId), subject: onderwerp, text, html });
        }
      }
    } catch (mailErr) {
      console.error("Mail over de nieuwe dienstruil versturen mislukt.", mailErr);
    }
  }
};
