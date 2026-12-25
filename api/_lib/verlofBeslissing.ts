/**
 * De beslissing over één verlofaanvraag: mag deze overgang nog, besliste er
 * intussen niemand anders, en wie hoort ervan. Het adres, PATCH
 * /api/leave/:id, staat in verlofRoutes.ts.
 *
 * De volgorde is de bescherming, dus dit blijft één geheel. Pas na alle
 * controles verandert de status, op voorwaarde dat ze intussen niet wisselde.
 * Logboek, mail en melding komen als laatste.
 *
 * POST /api/leave bewaart een hele lijst en beslist daarbij op een eigen
 * manier, met de controles in verlofControle.ts.
 */
import { type BeslisActor, actorReq } from "./collectie.js";
import { isMissingColumnError } from "./deviceGate.js";
import { sendLeaveDecisionEmail, type LeaveDecisionAction } from "./email.js";
import { LEAVE_TYPE_LABEL, PERIODE_DMJ } from "./helpers.js";
import { recordUrl } from "./meldingen.js";
import { sendPushToUsers } from "./push.js";
import { getLeaveData, getUsersData, logActivity, schrijfLeaveAlsStatus } from "./storage.js";

/** Bovengrens voor de weigerreden: een vrij tekstvak, geen opstel; de reden
 *  gaat ook mee in de mail en de pushmelding. */
export const BESLISREDEN_MAX = 500;

/** Reden uit de request-body: vrije tekst, getrimd; leeg = geen reden. Geeft
 *  een foutmelding terug als het geen tekst is of te lang. */
export const parseBeslisReden = (raw: unknown): { reden?: string } | { error: string } => {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "string") return { error: "Reden hoort tekst te zijn." };
  const reden = raw.trim();
  if (reden.length > BESLISREDEN_MAX) return { error: `De reden is te lang (maximaal ${BESLISREDEN_MAX} tekens).` };
  return reden ? { reden } : {};
};

/** De verlof-beslissing zelf (concurrency-guard, state-machine, opslag, log,
 *  mail + push) achter PATCH /api/leave/:id.
 *  `reden` (wens Jarno 22-09) is vrije tekst bij een afwijzing en wordt bij
 *  een andere status genegeerd. */
export async function beslisVerlofIntern(opts: { id: string; status: string; ifStatus: string; actor: BeslisActor; reden?: unknown }): Promise<
  { fout: { status: number; error: string; currentStatus?: string } } | { leave: any; melding: string }
> {
    const { id, status, ifStatus, actor } = opts;
    const allowed = ["approved", "rejected", "cancelled"];
    if (!allowed.includes(status)) {
      return { fout: { status: 400, error: "Ongeldige status." } };
    }
    const geparsed = parseBeslisReden(opts.reden);
    if ("error" in geparsed) return { fout: { status: 400, error: geparsed.error } };
    const reden = status === "rejected" ? geparsed.reden : undefined;

    const all = await getLeaveData();
    const current = all.find((l) => String(l.id) === id);
    if (!current) {
      return { fout: { status: 404, error: "Deze verlofaanvraag bestaat niet (meer), mogelijk net ingetrokken." } };
    }
    if (String(current.status) !== ifStatus) {
      return { fout: { status: 409, error: `Deze aanvraag is intussen al '${current.status}', de lijst is ververst.`, currentStatus: String(current.status) } };
    }
    // State-machine (spiegel van TERMINAL_SWAP_STATES): een afgewezen of
    // geannuleerde aanvraag is een eindstation. approved → cancelled blijft
    // toegestaan ("Verlof annuleren").
    if (status !== current.status && ["rejected", "cancelled"].includes(String(current.status))) {
      return { fout: { status: 409, error: "Deze verlofaanvraag is al afgehandeld en kan niet meer van status veranderen." } };
    }
    // Ziekte is geen verlof (Jarno 06-10): een ziekmelding wordt niet
    // goedgekeurd of afgewezen, hoogstens ingetrokken, en de chauffeur krijgt
    // er nooit een mail of push over.
    const isZiekte = String(current.type) === "ziekte";
    if (isZiekte && status !== "cancelled") {
      return { fout: { status: 400, error: "Een ziekmelding wordt niet goedgekeurd of afgewezen. Bijstellen of verwijderen kan via Beheer › Ziekte." } };
    }

    const decidedAt = new Date().toISOString();
    const updated = { ...current, status, decidedAt, ...(reden ? { beslisReden: reden } : {}) };
    // Voorwaardelijk schrijven op de gelezen status (zoals schrijfSwapAlsStatus):
    // de controle hierboven zag een momentopname; besliste een collega in het
    // venster ertussen, dan raakt deze schrijfactie geen rij en vertrekt er
    // geen tweede mail. De verse status gaat mee in de 409.
    let geschreven: boolean;
    try {
      geschreven = await schrijfLeaveAlsStatus(updated, ifStatus);
    } catch (err) {
      // Kolom beslisreden ontbreekt nog (migratie 2026-09-22 niet gedraaid):
      // de beslissing is dan NIET opgeslagen. Duidelijk melden i.p.v. een
      // kale 500, zodat de planner desnoods zonder reden kan weigeren.
      if (reden && isMissingColumnError(err)) {
        return { fout: { status: 503, error: "De reden kan nog niet bewaard worden: de databasemigratie van 22-09 (kolom beslisreden) is nog niet gedraaid. Weiger voorlopig zonder reden." } };
      }
      throw err;
    }
    if (!geschreven) {
      const vers = (await getLeaveData({ userId: String(current.userId) })).find((l) => String(l.id) === id);
      if (!vers) {
        return { fout: { status: 404, error: "Deze verlofaanvraag bestaat niet (meer), mogelijk net ingetrokken." } };
      }
      return { fout: { status: 409, error: `Deze aanvraag is intussen al '${vers.status}', de lijst is ververst.`, currentStatus: String(vers.status) } };
    }

    const users = await getUsersData();
    const requester = users.find((u) => String(u.id) === String(current.userId));
    const requesterName = requester?.name || `Onbekende gebruiker (${current.userId})`;
    const period = PERIODE_DMJ(String(current.startDate), String(current.endDate));
    const typeLabel = LEAVE_TYPE_LABEL[current.type] ?? current.type;
    const actionLabels: Record<string, string> = {
      approved: "Verlof goedgekeurd",
      rejected: "Verlof afgewezen",
      cancelled: "Verlof geannuleerd",
    };
    const action = isZiekte ? "Ziekmelding ingetrokken" : actionLabels[status]!;
    // De reden mee in het log: zo staat hij ook in de wijzigingsgeschiedenis
    // van de aanvraag, niet alleen op het record zelf.
    await logActivity(
      actorReq(actor),
      "leave",
      action,
      isZiekte
        ? `${requesterName}, ziek (${period}), ingetrokken door ${actor.name || "Planning"}.`
        : `${requesterName}, ${typeLabel} (${period}).${reden ? ` Reden: ${reden}` : ""}`,
      { type: "leave", id },
    );

    // E-mail + push naar de aanvrager — niet de actor zelf, en nooit over
    // ziekte (zie hierboven).
    if (!isZiekte && String(actor.id) !== String(current.userId)) {
      if (requester?.email) {
        await sendLeaveDecisionEmail({
          to: requester.email,
          recipientName: requester.name,
          decidedByName: actor.name || "Planning",
          typeLabel,
          startDate: current.startDate,
          endDate: current.endDate,
          action: status as LeaveDecisionAction,
          reden,
        });
      }
      await sendPushToUsers([String(current.userId)], {
        title: action,
        soort: "verlof",
        body: `${typeLabel} (${period}), beslist door ${actor.name || "Planning"}.${reden ? ` Reden: ${reden}` : ""}`,
        url: recordUrl("verlof", current.id),
      });
    }
    return { leave: updated, melding: `${action}: ${requesterName}, ${typeLabel} (${period}).${reden ? ` Reden: ${reden}` : ""}` };
}
