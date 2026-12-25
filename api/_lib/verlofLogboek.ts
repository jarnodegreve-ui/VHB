/**
 * Wat er volgt nadat een lijst met verlof bewaard is: de regels in het logboek,
 * met de melding en de mail die erbij horen. Het adres, POST /api/leave, staat
 * in verlofRoutes.ts.
 *
 * Eerst wat er verdween, dan elk bewaard record in de volgorde van de lijst.
 * Planner en admin sturen de hele lijst terug: wat gelijk bleef, geeft geen
 * regel.
 *
 * Dezelfde teksten voor een beslissing staan ook in verlofBeslissing.ts: wijzig
 * ze op beide plaatsen. Een ziekmelding registreren heeft eigen teksten, in
 * ziekmelding.ts.
 */
import { sendLeaveDecisionEmail, type LeaveDecisionAction } from "./email.js";
import { LEAVE_TYPE_LABEL, PERIODE_DMJ, isActieveStaf } from "./helpers.js";
import { recordUrl } from "./meldingen.js";
import { sendPushToUsers } from "./push.js";
import { logActivity } from "./storage.js";
import { isStafRol, type AppUser, type AuthenticatedRequest, type LeaveRecord } from "./types.js";
import { kentVerloftype, type VorigVerlof } from "./verlofControle.js";

const formatLeaveType = (t: string) => (kentVerloftype(t) ? LEAVE_TYPE_LABEL[t] : t);

/** De aanvragen en ziekmeldingen die uit de lijst verdwenen. */
export const logVerwijderdVerlof = async (req: AuthenticatedRequest, leaveIdsToDelete: string[], previousById: VorigVerlof): Promise<void> => {
  // Ziekte apart tellen: een verwijderde ziekmelding is geen ingetrokken
  // verlofaanvraag.
  const verwijderdeZiekmeldingen = leaveIdsToDelete.filter((id) => String(previousById.get(id)?.type) === "ziekte").length;
  const verwijderdVerlof = leaveIdsToDelete.length - verwijderdeZiekmeldingen;
  if (verwijderdVerlof > 0) {
    await logActivity(
      req,
      "leave",
      "Verlof ingetrokken",
      `${verwijderdVerlof} verlofaanvra${verwijderdVerlof === 1 ? "ag" : "gen"} ingetrokken/verwijderd.`,
    );
  }
  if (verwijderdeZiekmeldingen > 0) {
    await logActivity(
      req,
      "leave",
      "Ziekmelding verwijderd",
      `${verwijderdeZiekmeldingen} ziekmelding${verwijderdeZiekmeldingen === 1 ? "" : "en"} verwijderd.`,
    );
  }
};

/** Eén bewaard record, met wat elke tekst erover nodig heeft. */
type Bewaard = {
  next: any;
  prev: LeaveRecord | undefined;
  period: string;
  typeLabel: string;
  users: AppUser[];
  userName: (id: string) => string;
};

// Ziekte is geen verlof (Jarno 06-10): een ziekmelding wordt niet
// goedgekeurd, afgewezen of geannuleerd, ze wordt geregistreerd,
// bijgesteld of ingetrokken. De chauffeur krijgt er nooit een mail of
// push over (gezondheidsgegevens, en hij weet zelf dat hij ziek is);
// de planning is bij de registratie al verwittigd (sick-report).
// Alleen het activiteitenlog houdt de wijziging bij.
const logZiekte = async (req: AuthenticatedRequest, { next, prev, period, userName }: Bewaard): Promise<void> => {
  const actorNaam = req.appUser?.name || "Planning";
  const naam = userName(next.userId);
  if (!prev) {
    await logActivity(req, "leave", "Ziekmelding geregistreerd", `${naam} ziek gemeld voor ${period} (door ${actorNaam}).`, { type: "leave", id: next.id });
  } else if (String(prev.status) !== String(next.status) && String(next.status) === "cancelled") {
    await logActivity(req, "leave", "Ziekmelding ingetrokken", `${naam}, ziek (${period}), ingetrokken door ${actorNaam}.`, { type: "leave", id: next.id });
  } else if (String(prev.startDate) !== String(next.startDate) || String(prev.endDate) !== String(next.endDate)) {
    await logActivity(req, "leave", "Ziekmelding aangepast", `${naam}: ziek ${PERIODE_DMJ(prev.startDate, prev.endDate)} wordt ${period} (door ${actorNaam}).`, { type: "leave", id: next.id });
  }
};

const meldNieuwVerlof = async (req: AuthenticatedRequest, { next, period, typeLabel, users, userName }: Bewaard): Promise<void> => {
  // Planner/admin die verlof namens een chauffeur vastlegt (mondeling
  // doorgegeven, of de papieren goedkeuringen overzetten, Jarno 09-09):
  // dat is geen aanvraag maar een registratie, meteen goedgekeurd. Zo
  // heet het ook in het activiteitenlog, en er gaat geen "je verlof is
  // goedgekeurd"-mail uit: de chauffeur wist dat al.
  const geregistreerd = isStafRol(req.appUser!.role) && String(next.status) === "approved";
  await logActivity(
    req,
    "leave",
    geregistreerd ? "Verlof geregistreerd" : "Verlof aangevraagd",
    geregistreerd
      ? `${userName(next.userId)}: ${typeLabel} voor ${period} vastgelegd door ${req.appUser?.name || "Planning"}, meteen goedgekeurd.`
      : `${userName(next.userId)} vroeg ${typeLabel} aan voor ${period}.`,
    { type: "leave", id: next.id },
  );
  // Nieuwe aanvraag van een chauffeur → seintje naar planners/admins.
  if (!isStafRol(req.appUser!.role)) {
    const beslissers = users.filter(isActieveStaf).map((u) => String(u.id));
    await sendPushToUsers(beslissers, {
      title: "Nieuwe verlofaanvraag",
      soort: "verlof",
      body: `${userName(next.userId)} vroeg ${typeLabel} aan voor ${period}.`,
      url: recordUrl("verlof", next.id),
    });
  }
};

const meldBeslissing = async (req: AuthenticatedRequest, { next, period, typeLabel, users, userName }: Bewaard): Promise<void> => {
  let action: string | null = null;
  let emailAction: LeaveDecisionAction | null = null;
  if (next.status === "approved") { action = "Verlof goedgekeurd"; emailAction = "approved"; }
  else if (next.status === "rejected") { action = "Verlof afgewezen"; emailAction = "rejected"; }
  else if (next.status === "cancelled") { action = "Verlof geannuleerd"; emailAction = "cancelled"; }
  if (!action) return;
  const reden = next.status === "rejected" && next.beslisReden ? String(next.beslisReden) : undefined;
  await logActivity(
    req,
    "leave",
    action,
    `${userName(next.userId)}, ${typeLabel} (${period}).${reden ? ` Reden: ${reden}` : ""}`,
    { type: "leave", id: next.id },
  );

  // E-mail + push naar de aanvrager — niet de actor zelf (geen mail
  // naar jezelf als planner/admin je eigen verlof beslist).
  if (emailAction && req.appUser && String(req.appUser.id) !== String(next.userId)) {
    const recipient = users.find((u) => String(u.id) === String(next.userId));
    if (recipient?.email) {
      await sendLeaveDecisionEmail({
        to: recipient.email,
        recipientName: recipient.name,
        decidedByName: req.appUser.name || "Planning",
        typeLabel,
        startDate: next.startDate,
        endDate: next.endDate,
        action: emailAction,
        reden,
      });
    }
    await sendPushToUsers([String(next.userId)], {
      title: action,
      soort: "verlof",
      body: `${typeLabel} (${period}), beslist door ${req.appUser.name || "Planning"}.${reden ? ` Reden: ${reden}` : ""}`,
      url: recordUrl("verlof", next.id),
    });
  }
};

/** Elk bewaard record: ziekte, een nieuwe aanvraag of een andere status. */
export const meldBewaardVerlof = async (req: AuthenticatedRequest, recordsToWrite: any[], previousById: VorigVerlof, users: AppUser[]): Promise<void> => {
  const userName = (id: string) => users.find((u) => String(u.id) === String(id))?.name || `Onbekende gebruiker (${id})`;
  for (const next of recordsToWrite) {
    const prev = previousById.get(String(next.id));
    const period = PERIODE_DMJ(next.startDate, next.endDate);
    const typeLabel = formatLeaveType(next.type);
    const bewaard: Bewaard = { next, prev, period, typeLabel, users, userName };

    if (String(next.type) === "ziekte" || String(prev?.type) === "ziekte") {
      await logZiekte(req, bewaard);
      continue;
    }

    if (!prev) {
      await meldNieuwVerlof(req, bewaard);
      continue;
    }

    if (prev.status !== next.status && next.status !== "pending") {
      await meldBeslissing(req, bewaard);
    }
  }
};
