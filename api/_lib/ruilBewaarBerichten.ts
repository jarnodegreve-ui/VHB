/**
 * Wat er vertrekt nadat POST /api/swaps een lijst dienstruilen bewaarde: de
 * regel in het logboek, de melding en de mail. Dit loopt pas als de ruil zelf
 * al geschreven is: bij een nieuwe status vanuit ruilBewaarWissels.ts, bij een
 * verwijdering of een nieuwe aanvraag vanuit het adres (ruilRoutes.ts).
 *
 * Een beslissing over één ruil (ruilBeslissing.ts) heeft haar eigen berichten.
 * Ze lijken erop en zijn bewust niet samengelegd: daar beschrijft de tekst de
 * opgeslagen ruil, hier de ruil zoals ze net geschreven is.
 */
import { ruilLogStappen } from "../../shared/ruilOvergangen.js";
import { sendEmail } from "./email.js";
import { isActieveStaf, normalizeSwapType } from "./helpers.js";
import { bouwRuilaanvraagMail } from "./mailTeksten.js";
import { recordUrl } from "./meldingen.js";
import { meldingenPerTekst, naamVoorMelding, ruilAanvraagMelding, ruilBeslisMelding, ruilValidatieMelding, type RuilPlanningStand } from "./meldingTeksten.js";
import { sendPushToUsers } from "./push.js";
import { mailRuilBeslissing, ruilMailFeiten } from "./ruilBeslisMail.js";
import { logActivity } from "./storage.js";
import type { AppUserIntern, AuthenticatedRequest, SwapRecord } from "./types.js";

const ACTIE_PER_STATUS: Record<string, string> = {
  accepted: "Dienstruil geaccepteerd",
  approved: "Dienstruil goedgekeurd",
  rejected: "Dienstruil afgewezen",
  cancelled: "Dienstruil geannuleerd",
  completed: "Dienstruil voltooid",
};

/** Log en meldingen van één geschreven statuswissel. Rechtstreeks
 *  afhandelen zet twee stappen (goedkeuring, daarna afhandeling), zie
 *  ruilLogStappen; de doorvoer hoort bij de eerste. `planning`: wat de
 *  wissel aantoonbaar in de planning zette, alleen voor de tekst van de
 *  melding (`Doorvoer` in ruilDoorvoer.ts). */
export const logStatusWissel = async ({ req, prev, next, carry, planning, staf, actorId, usersForLog, userName }: {
  req: AuthenticatedRequest;
  prev: any;
  next: any;
  carry: string | undefined;
  planning: RuilPlanningStand | null;
  staf: boolean;
  actorId: string;
  usersForLog: AppUserIntern[];
  userName: (id: string) => string;
}): Promise<void> => {
  if (next.status === "pending") return;
  // De tekst beschrijft het record zoals het geschreven en doorgevoerd
  // is (`next`); de ontvangers komen zoals altijd uit `prev`. Wie in
  // `next` aanvrager noch collega is, krijgt de neutrale zin.
  const meldingNamen = { aanvrager: naamVoorMelding(usersForLog, next.requesterId), collega: naamVoorMelding(usersForLog, next.targetDriverId) };
  for (const [i, stap] of ruilLogStappen(String(prev.status), String(next.status)).entries()) {
    // Alleen een gekende status krijgt een logregel (eigen sleutels: de
    // status komt uit de payload).
    if (!Object.hasOwn(ACTIE_PER_STATUS, stap.naar)) continue;
    const action = ACTIE_PER_STATUS[stap.naar];
    await logActivity(req, "swaps", action, `${userName(next.requesterId)}, dienstruil (${stap.van} → ${stap.naar}).${carry && i === 0 ? ` ${carry}` : ""}`, { type: "swap", id: next.id });
    // Push naar de betrokkenen, behalve degene die de actie deed. Een
    // afhandeling ('completed') is boekhouding van de planning en gaat
    // stil, zie de delta-route.
    const betrokkenen = stap.naar === "completed" ? [] : [String(prev.requesterId), String(prev.targetDriverId ?? "")]
      .filter((id) => id && id !== actorId);
    // Dezelfde ontvangers, elk met zijn eigen tekst (meldingTeksten.ts);
    // twee teksten vertrekken samen, niet na elkaar (zie de delta-route).
    const perTekst = meldingenPerTekst(betrokkenen, (uid) => ruilBeslisMelding(
      { ruil: next, namen: meldingNamen, van: stap.van, naar: stap.naar, doorStaf: staf, planning: i === 0 ? planning : null },
      uid,
    ));
    await Promise.all(perTekst.map((melding) => sendPushToUsers(melding.userIds, {
      title: melding.titel,
      soort: "ruil",
      body: melding.body,
      url: recordUrl("ruil-verzoeken", next.id),
    })));
    // De mail bij een beslissing van de planning, zoals in de delta-route
    // (api/_lib/ruilBeslisMail.ts): zelfde record, namen en stand als de push.
    await mailRuilBeslissing({
      ruil: next, namen: meldingNamen, van: stap.van, naar: stap.naar, doorStaf: staf,
      planning: i === 0 ? planning : null, actorId, door: userName(actorId), users: usersForLog,
    });
    // Geaccepteerd = er wacht een validatie op de planner, die kreeg
    // hier tot nu toe geen seintje van. Beslissers pushen (behalve de
    // actor zelf, als die toevallig planner/admin is).
    if (stap.naar === "accepted") {
      const beslissers = usersForLog
        .filter((u) => isActieveStaf(u) && String(u.id) !== actorId)
        .map((u) => String(u.id));
      const validatie = ruilValidatieMelding(next, meldingNamen);
      await sendPushToUsers(beslissers, {
        title: validatie.titel,
        soort: "ruil",
        body: validatie.body,
        url: recordUrl("ruil-verzoeken", next.id),
      });
    }
  }
};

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
