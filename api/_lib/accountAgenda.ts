/**
 * De agenda-link van een medewerker en de feed die een agenda-app ophaalt.
 * accountRoutes.ts meldt deze adressen aan. Het geheim wordt één keer gelezen,
 * bij het laden van dit bestand: laad het dus nooit pas bij een verzoek.
 */

import express from "express";
import crypto from "node:crypto";
import { buildCalendar, type IcsEvent } from "../../shared/ics.js";
import { metTijdzone } from "./agendaTijdzone.js";
import type { AuthenticatedRequest } from "./types.js";
import { authenticate } from "./middleware.js";
import { afwezigOp } from "./helpers.js";
import { getLeaveData, getPlanningData, getUsersData, getPlanningNotes } from "./storage.js";

// === Agenda-abonnement (.ics-feed) =========================================
// Chauffeurs abonneren hun diensten in Google/Apple Agenda via een
// persoonlijke, token-beveiligde URL die de agenda-app periodiek ophaalt
// (auto-update). De token is een HMAC over het user-id met een server-
// secret — stateless, geen DB-kolom nodig. De feed bevat enkel de eigen
// diensten (geen gevoelige data), maar behandel de URL als privé.
// Bewust GEEN anon-key in de fallback-keten: die zit publiek in de
// frontend-bundle en zou token-forging mogelijk maken zodra de service-
// role-key ontbreekt. Ook GEEN hardcoded fallback-secret meer (stond in de
// publieke repo → tokens waren forgebaar zodra beide env-vars ontbraken):
// zonder secret is de feed gewoon uitgeschakeld (fail-closed).
// GEEN terugval meer op SUPABASE_SERVICE_ROLE_KEY. Die terugval maakte de
// service-role-key tot ondertekensleutel van elke agenda-feed: één gelekte
// feed-URL intrekken zou betekenen dat je de sleutel van je hele database
// roteert. Nu fail-closed op een eigen secret — staat CALENDAR_FEED_SECRET
// niet in de env, dan is de feed simpelweg uit (en meldt /api/health dat).
const CAL_SECRET = process.env.CALENDAR_FEED_SECRET || null;

const calendarToken = (userId: string) => {
  if (!CAL_SECRET) return null;
  return crypto.createHmac("sha256", CAL_SECRET).update(`calendar:${userId}`).digest("hex");
};

const verifyCalendarToken = (userId: string, token: string) => {
  const expected = calendarToken(userId);
  if (!expected) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(String(token || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export function mountAgenda(app: express.Express) {
  // Persoonlijke abonnee-links voor de ingelogde gebruiker.
  app.get("/api/calendar-url", authenticate, async (req: AuthenticatedRequest, res) => {
    const u = req.appUser;
    if (!u) return res.status(401).json({ error: "Niet aangemeld." });
    const userId = String(u.id);
    const token = calendarToken(userId);
    if (!token) return res.status(503).json({ error: "Agenda-feed is niet geconfigureerd op de server." });
    const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https").split(",")[0].trim();
    const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
    const feedPath = `/api/calendar/${encodeURIComponent(userId)}/${token}.ics`;
    const url = `${proto}://${host}${feedPath}`;
    const webcal = `webcal://${host}${feedPath}`;
    const googleUrl = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`;
    res.json({ url, webcal, googleUrl });
  });

  // De feed zelf — GEEN bearer-auth (agenda-apps sturen geen headers); de
  // token in de URL authenticeert. Geeft text/calendar terug.
  app.get("/api/calendar/:userId/:token", async (req, res) => {
    try {
      const userId = String(req.params.userId || "");
      const token = String(req.params.token || "").replace(/\.ics$/i, "");
      if (!userId || !verifyCalendarToken(userId, token)) {
        return res.status(404).send("Not found");
      }
      const [shifts, users, leave] = await Promise.all([
        getPlanningData({ driverId: userId }),
        getUsersData(),
        getLeaveData(),
      ]);
      const user = users.find((u: any) => String(u.id) === userId);
      // Gedeactiveerde/verwijderde medewerkers verliezen hun feed (de token
      // is stateless en kan niet ingetrokken worden — dit is de check).
      if (!user || user.isActive === false) {
        return res.status(404).send("Not found");
      }
      // Dienstnotities meesturen in de agenda-beschrijving (best-effort:
      // zonder tabel gewoon geen notities).
      let noteByDate = new Map<string, string>();
      try {
        const dates = (shifts as any[]).map((s) => String(s.date)).sort();
        if (dates.length > 0) {
          const notes = await getPlanningNotes({ fromIso: dates[0], toIso: dates[dates.length - 1], driverId: userId });
          noteByDate = new Map(notes.map((n) => [n.date, n.note]));
        }
      } catch { /* notities zijn nice-to-have in de feed */ }
      // Rijen zonder tijden overslaan: de 00:00-fallback werd door de
      // eind≤start-regel van buildVevent een 24-uursblok in de agenda.
      // Diensten binnen een goedgekeurde afwezigheid overslaan: wie ziek
      // gemeld is, hoort geen agenda-melding voor die dienst te krijgen —
      // de hele-dag-gebeurtenis hieronder dekt die dag al.
      const events: IcsEvent[] = (shifts as any[])
        .filter((s) => s.startTime && s.endTime && !afwezigOp(leave as any[], userId, String(s.date)))
        .map((s) => ({
        uid: `vhb-shift-${s.id}@vhb-portaal`,
        date: String(s.date),
        startTime: String(s.startTime),
        endTime: String(s.endTime),
        summary: `Dienst ${String(s.line || s.serviceNumber || "").trim()}`.trim(),
        description: [s.busNumber && `Bus ${s.busNumber}`, s.loopnr && `Loop ${s.loopnr}`, noteByDate.get(String(s.date)) && `Notitie: ${noteByDate.get(String(s.date))}`]
          .filter(Boolean)
          .join(" · ") || undefined,
      }));
      // Goedgekeurd verlof/ziekte als hele-dag-gebeurtenissen — zo is de agenda
      // compleet (dienst + afwezigheid) i.p.v. alleen de diensten.
      const leaveLabel: Record<string, string> = { betaald_verlof: "Verlof", klein_verlet: "Klein verlet", ziekte: "Ziek" };
      for (const l of leave as any[]) {
        if (String(l.userId) !== userId || l.status !== "approved") continue;
        events.push({
          uid: `vhb-leave-${l.id}@vhb-portaal`,
          date: String(l.startDate),
          endDate: String(l.endDate || l.startDate),
          startTime: "00:00",
          endTime: "00:00",
          allDay: true,
          summary: leaveLabel[l.type] ?? "Afwezig",
          // Bewust ZONDER l.comment: dat is vrije tekst met de reden (ziekte,
          // overlijden, familiale situatie). De feed-URL is stateless en niet
          // in te trekken, en wie 'm in Google Agenda zet, laat Google die
          // tekst periodiek ophalen en bewaren. Het type-label volstaat.
        });
      }
      const dtstamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
      const calName = user?.name ? `VHB Diensten, ${user.name}` : "VHB Diensten";
      // De zone erbij: zonder leest Google Agenda elk uur als GMT (een uur
      // te laat in de winter, twee in de zomer). Zie agendaTijdzone.ts.
      const ics = metTijdzone(buildCalendar(events, { calName, dtstamp }));
      res.setHeader("Content-Type", "text/calendar; charset=utf-8");
      res.setHeader("Content-Disposition", 'inline; filename="vhb-diensten.ics"');
      res.setHeader("Cache-Control", "no-cache, max-age=0");
      res.send(ics);
    } catch (err) {
      console.error("Error building calendar feed:", err);
      res.status(500).send("error");
    }
  });
}
