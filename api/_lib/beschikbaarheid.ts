import type { RequestHandler } from "express";
import type { AuthenticatedRequest } from "./types.js";
import { isStafRol } from "./middleware.js";
import { isTakeoverCode } from "./helpers.js";
import { bordCellenVoor } from "./codeDienst.js";
import { getLeaveData, getPlanningCodesData, getPlanningData, getPlanningMatrixRows, getServicesPerVersie, getSwapsData, getUsersData, laadDagtypeKalender } from "./storage.js";
import { afwezigheidsReden, vrijOpBord } from "../../shared/bordBezetting.js";
import { eersteZichtbareDag } from "../../shared/maandplanningTerugblik.js";

// Beschikbaarheid per dag — voor het bezettingsoverzicht + dienstruil-
// matching. Geeft minimale data terug (per dag: wie rijdt / op verlof /
// vrij) zodat ook chauffeurs (die normaal enkel hun eigen shifts zien)
// kunnen zien wie er vrij is om mee te ruilen. Geen shift-details, enkel
// driver-ids + namen. Toegankelijk voor alle ingelogde gebruikers.
// Terugblik (Jarno 02-10): wie geen staf is krijgt geen dag van vóór de
// maandag van de lopende week, dezelfde regel als de Maandplanning
// (shared/maandplanningTerugblik.ts). Zonder die knip gaf een kale fetch op
// een oude periode per dag terug wie reed en met welke dienst.
export const beschikbaarheidPerDag: RequestHandler = async (req: AuthenticatedRequest, res) => {
  try {
    const from = typeof req.query.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? req.query.from : undefined;
    const to = typeof req.query.to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to) ? req.query.to : undefined;
    if (!from || !to || from > to) {
      return res.status(400).json({ error: "Geef geldige from/to-datums (YYYY-MM-DD), met from <= to." });
    }
    // Expliciete fout i.p.v. stilletjes afkappen: een afgekapt antwoord
    // leek compleet en gaf foute bezettingsbeelden.
    const spanDays = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
    if (spanDays > 120) {
      return res.status(400).json({ error: "Bereik te groot: maximaal 120 dagen per aanvraag." });
    }

    // De maat is de rol, zoals bij de Maandplanning: een technieker en een
    // chauffeur met "Ook technieker" zijn geen staf. Een bereik dat vroeger
    // begint start op de grens; ligt het er helemaal voor, dan blijft de
    // vorm gelijk maar zonder dagen (geen fout, en er wordt niets geladen).
    // `zichtbaarVanaf` zegt erbij dat het de terugblikregel is, zodat een
    // korter antwoord niet voor een volledig doorgaat. De wizard van de
    // dienstruil vraagt alleen vandaag en later, die merkt hier niets van.
    const zichtbaarVanaf = isStafRol(req.appUser!.role) ? null : eersteZichtbareDag();
    const eersteDag = zichtbaarVanaf && zichtbaarVanaf > from ? zichtbaarVanaf : from;
    const terugblik = zichtbaarVanaf ? { zichtbaarVanaf } : {};

    // Datums in [eersteDag, to] enumereren (guard van 120 dagen tegen runaway).
    const dates: string[] = [];
    {
      const cursor = new Date(`${eersteDag}T00:00:00Z`);
      const end = new Date(`${to}T00:00:00Z`);
      let guard = 0;
      while (cursor <= end && guard < 120) {
        dates.push(cursor.toISOString().slice(0, 10));
        cursor.setUTCDate(cursor.getUTCDate() + 1);
        guard++;
      }
    }
    if (dates.length === 0) return res.json({ from, to, drivers: [], days: [], ...terugblik });

    const wantTakeover = req.query.takeover === "1" || req.query.takeover === "true";

    const months = Array.from(new Set(dates.map((d) => d.slice(0, 7))));
    // De matrix wordt altijd geladen (één rij per dag, dus klein): zonder
    // matrixcodes stond wie in de Excel op ZIEK/OPL/... zonder
    // portaalregistratie als "vrij" in het bezettingsoverzicht (15-09).
    // Diensten, planningscodes en ruilen erbij (controle 29-09): de
    // beschikbaarheid leest de cel van het bord, de matrixcel met de
    // doorgevoerde ruilen erover, niet langer de rauwe matrixcel.
    // Alle dienstregelingversies (13-10): het venster kan over een
    // dienstregelingwijziging heen lopen, en per dag telt dan de versie van die dag.
    const [users, leave, matrixRows, perVersie, codes, swaps, kalender] = await Promise.all([
      getUsersData(),
      getLeaveData(),
      getPlanningMatrixRows(),
      getServicesPerVersie(),
      getPlanningCodesData(),
      getSwapsData(),
      laadDagtypeKalender(),
    ]);
    const shiftChunks = await Promise.all(months.map((m) => getPlanningData({ monthIso: m })));
    const shifts = shiftChunks.flat().filter((s: any) => s.date >= eersteDag && s.date <= to);

    const chauffeurs = users
      .filter((u: any) => u.isActive !== false && u.role === "chauffeur" && String(u.name).toLowerCase() !== "beheerder")
      .map((u: any) => ({ id: String(u.id), name: u.name as string }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const chauffeurIds = new Set(chauffeurs.map((c) => c.id));
    const approvedLeave = leave.filter((l: any) => l.status === "approved");
    // Eén waarheid met de maandplanning (berekenCelWaarheid): wie via een
    // wissel een schoolrit kreeg is niet vrij, wie zijn dienst afgaf is dat
    // wel, ook al toont de matrix zijn oude code nog. Het verlof uit het
    // portaal telt hierboven al apart (approvedLeave).
    const bordOp = bordCellenVoor(dates, { rows: matrixRows as any[], users: users as any[], services: perVersie.services as any[], versies: perVersie.versies as any[], codes: codes as any[], swaps: swaps as any[], kalender });

    const days = dates.map((date) => {
      const working = new Set<string>();
      // Per werkende chauffeur het dienst-/lijnnummer (voor het maandrooster).
      // Meerdere diensten op één dag → samengevoegd met '/'.
      const lines: Record<string, string> = {};
      for (const s of shifts) {
        if (s.date === date && chauffeurIds.has(String(s.driverId))) {
          const id = String(s.driverId);
          working.add(id);
          const line = String(s.line ?? "").trim() || "•";
          // Gesplitste dienst = meerdere planning-rijen met hetzelfde nummer:
          // dedupliceren, anders wordt het "4101/4101" (en zo als returnCode
          // op een dienstruil opgeslagen).
          const seen = lines[id] ? lines[id].split("/") : [];
          if (!seen.includes(line)) lines[id] = [...seen, line].join("/");
        }
      }
      const onLeave = new Set<string>();
      for (const l of approvedLeave) {
        if (String(l.startDate) <= date && date <= String(l.endDate) && chauffeurIds.has(String(l.userId))) {
          onLeave.add(String(l.userId));
        }
      }
      // Een code op het bord die geen overname-code is (ziek, opl, kv, gar,
      // een dienst, ...) maakt iemand die dag niet vrij, ook zonder
      // planning-rij of portaalverlof; zelfde regel als de takeover-kaart
      // en POST /api/swaps.
      const bordCellen = bordOp(date);
      const nietBeschikbaar = new Set<string>();
      for (const [driverId, cel] of bordCellen) {
        if (chauffeurIds.has(driverId) && !vrijOpBord(cel)) nietBeschikbaar.add(driverId);
      }
      const free = chauffeurs.filter((c) => !working.has(c.id) && !onLeave.has(c.id) && !nietBeschikbaar.has(c.id)).map((c) => c.id);
      const day: Record<string, unknown> = { date, working: Array.from(working), leave: Array.from(onLeave), free, lines };
      if (wantTakeover) {
        // Wie mag die dag een dienst overnemen zónder tegenprestatie: staat
        // in de planning op vrij/bv/tk/ta én rijdt zelf geen dienst. Waarde =
        // de code, zodat de UI kan tonen wáárom ('bv' leest anders dan 'vrij').
        // Dezelfde regel als de server-validatie in POST /api/swaps.
        const takeover: Record<string, string> = {};
        for (const [driverId, cel] of bordCellen) {
          if (!chauffeurIds.has(driverId) || working.has(driverId)) continue;
          if (isTakeoverCode(cel.code)) takeover[driverId] = cel.code.toLowerCase();
        }
        day.takeover = takeover;
        // Waarom iemand die dag niet kiesbaar is als vrije collega (wizard
        // stap 2, Jarno 07-10: "Bezet" zegt niets, de reden wel): portaal-
        // verlof op soort, anders de bordcel; regels in shared/bordBezetting.
        // Alleen voor wie niet rijdt en niet vrij is.
        const reden: Record<string, string> = {};
        const vrij = new Set(free);
        for (const c of chauffeurs) {
          if (working.has(c.id) || vrij.has(c.id)) continue;
          const verlofSoorten = approvedLeave
            .filter((l: any) => String(l.userId) === c.id && String(l.startDate) <= date && date <= String(l.endDate))
            .map((l: any) => String(l.type));
          const r = afwezigheidsReden(verlofSoorten, bordCellen.get(c.id));
          if (r) reden[c.id] = r;
        }
        day.reden = reden;
      }
      return day;
    });

    res.json({ from, to, drivers: chauffeurs, days, ...terugblik });
  } catch (err: any) {
    console.error("Error computing availability:", err);
    res.status(500).json({ error: "Kon beschikbaarheid niet berekenen." });
  }
};
