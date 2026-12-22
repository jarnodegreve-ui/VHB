import { dagtypeVanDag, type DagtypeKalender } from "../../shared/dagtype.js";
import { dienstenOpDag } from "../../shared/dienstregeling.js";
import type express from "express";
import { authenticate, requireRole } from "./middleware.js";
import { stelVerwachtingenVoor, parseOverrides, encodeOverride, encodeWeekdagPeriodeKey, DEFAULT_DAY_TYPES, DEFAULT_WEEKDAYS, type DayTypeOverride } from "../../shared/coverageGaps.js";
import { beoordeelKandidaat, sorteerKandidaten, dagVenster, zoekKettingen, adviesSamenvatting, adviesVenster, adviesMaanden, controleerAdviesBereik, AdviesBereikFout, MIN_RUST_UREN, MAX_WERKDAGEN_NA_ELKAAR, type TijdRij, type KettingWerkende, type KettingPersoon } from "./advisor.js";
import { addDagenIso, brusselsDay, toLookupToken, sortedNameToken, nameIdIndex, vindOngeregistreerdeZiekte } from "./helpers.js";
import {
  getCoverageExpectations,
  saveCoverageExpectations,
  getPlanningMatrixRows,
  getPlanningData,
  getPlanningCodesData,
  getServiceSegments,
  getServicesPerVersie,
  laadDagtypeKalender,
  getSwapsData,
  getLeaveData,
  getUsersData,
  logActivity,
} from "./storage.js";
import { bordCellenVoor } from "./codeDienst.js";
import { naGrens } from "./dagenTotGrens.js";
import { berekenVerwachtingsCheck, COVERAGE_OVERRIDES_KEY, COVERAGE_WEEKDAYS_KEY, dekkingNamen, isReservedCoverageKey, parseWeekdagPerioden } from "./dekkingsControle.js";
import { berekenDekking, leesDekkingsGrens } from "./dekkingsGaten.js";
import { vrijOpBord } from "../../shared/bordBezetting.js";
import { isIsoDag } from "../../shared/rapporten/periode.js";

/**
 * Dekking & advies — verhuisd uit api/index.ts (verbeterronde 22-08, nr. 8;
 * zelfde opknip-patroon als deviceRoutes). Pure verplaatsing: de
 * routes en berekeningen zijn ongewijzigd; de bereken-functies blijven
 * geëxporteerd voor de digest en de import-preview.
 */

const ISO_DAG_RE = /^\d{4}-\d{2}-\d{2}$/;

// Het rapport en de dagelijkse verwerking lezen deze functie nog hier.
export { berekenDekkingsGaten } from "./dekkingsGaten.js";

// Advies bij één openstaande dienst: wie is die dag vrij én bij wie past de
// dienst in het schema? Twee harde regels — minstens 8u rust t.o.v. de dienst
// van de dag ervoor (en erna: dezelfde regel bekeken vanaf morgen) en maximum
// 6 gewerkte dagen na elkaar. Server-side omdat alleen de server de
// diensttijden van álle chauffeurs kent (/api/availability geeft enkel
// dienstnummers). Niet-passende kandidaten reizen mee mét reden: de planner
// mag bewust overrulen, maar moet zien wát hij overrult.
/** Volledig advies voor één openstaande dienst — gedeeld door
 *  GET /api/coverage-advisor en de dagelijkse digest. */
// Het datavenster per advies-datum (adviesVenster) en de grenzen van één
// aanvraag wonen in api/_lib/advisor.ts, zonder storage en dus los te testen.

type AdviesBron = { vanaf: string; tot: string; users: any[]; leave: any[]; services: any[]; versies: any[]; swaps: any[]; shifts: any[]; matrixRows: any[]; codes: any[]; kalender: DagtypeKalender };

/** Eén dataload voor [vanaf, tot] — gedeeld door het losse advies en de
 *  batch (herverdeel-wizard): 17 gaten hoeven niet 17× alles op te halen.
 *  Elke aanroeper (de twee routes, de digest) komt hier
 *  langs, dus hier staat de grens: twee echte kalenderdagen, hoogstens een
 *  jaar breed. Een aanvraag die dat niet haalt gooit een AdviesBereikFout
 *  vóór er iets geladen wordt (beveiligingsscan 01-10, punt 7). */
async function laadAdviesBron(vanaf: string, tot: string): Promise<AdviesBron> {
  controleerAdviesBereik(vanaf, tot);
  const months = adviesMaanden(vanaf, tot);
  // De planningscodes gaan mee voor het bord (controle 29-09): zonder weet
  // de cel-waarheid niet dat een schoolrit een dienst is.
  // Alle dienstregelingversies (13-10): de gevraagde dag kan na een
  // dienstregelingwijziging liggen; de dienst en het bord volgen dan die versie.
  const [users, leave, perVersie, swaps, matrixRows, codes, kalender, ...planningChunks] = await Promise.all([
    getUsersData(),
    getLeaveData({ endOnOrAfter: vanaf }),
    getServicesPerVersie(),
    getSwapsData(),
    getPlanningMatrixRows(),
    getPlanningCodesData(),
    // Het dagtype per dag, voor diensten met een afwijking per dagtype (10-10).
    laadDagtypeKalender(),
    ...months.map((m) => getPlanningData({ monthIso: m })),
  ]);
  const shifts = (planningChunks.flat() as any[]).filter((s) => String(s.date ?? "") >= vanaf && String(s.date ?? "") <= tot);
  return { vanaf, tot, users, leave, services: perVersie.services as any[], versies: perVersie.versies as any[], swaps, shifts, matrixRows, codes: codes as any[], kalender };
}

export async function berekenCoverageAdvies(date: string, code: string) {
  const { vanaf, tot } = adviesVenster(date);
  return berekenCoverageAdviesUitBron(await laadAdviesBron(vanaf, tot), date, code);
}

/** Zelfde berekening als vanouds, maar op een (mogelijk ruimere) voorgeladen
 *  bron; het venster van déze datum wordt er hier uit gefilterd. */
function berekenCoverageAdviesUitBron(bron: AdviesBron, date: string, code: string) {
    const { vanaf, tot } = adviesVenster(date);
    const { users, leave, services, swaps } = bron;
    const shifts = bron.shifts.filter((s) => String(s.date ?? "") >= vanaf && String(s.date ?? "") <= tot);

    const dienstToken = toLookupToken(code);
    const service = (dienstenOpDag(bron.versies, services, (s: any) => toLookupToken(s.serviceNumber)).lijst(date) as any[]).find((s) => toLookupToken(s.serviceNumber) === dienstToken);
    const dagtype = dagtypeVanDag(date, (bron.matrixRows as any[]).find((r) => String(r?.source_date) === date)?.day_type, bron.kalender).code;
    const segmenten = service ? getServiceSegments(service, dagtype) : [];
    const venster = dagVenster(segmenten);

    const chauffeurs = (users as any[])
      .filter((u) => u.isActive !== false && u.role === "chauffeur" && String(u.name).toLowerCase() !== "beheerder")
      .map((u) => ({ id: String(u.id), name: String(u.name), sectie: (u.section ?? null) as string | null }));

    // Per chauffeur: zijn werkdagen in het venster + de rijen per dag
    // (gesplitste diensten = meerdere rijen op dezelfde dag).
    const rijenPerDag = new Map<string, TijdRij[]>();
    const werkdagen = new Map<string, Set<string>>();
    for (const s of shifts) {
      const id = String(s.driverId);
      const dag = String(s.date ?? "");
      const key = `${id}|${dag}`;
      rijenPerDag.set(key, [...(rijenPerDag.get(key) ?? []), { startTime: String(s.startTime ?? ""), endTime: String(s.endTime ?? "") }]);
      if (!werkdagen.has(id)) werkdagen.set(id, new Set());
      werkdagen.get(id)!.add(dag);
    }
    const verlofOpDag = new Set<string>();
    for (const l of leave as any[]) {
      if (l?.status === "approved" && String(l.startDate) <= date && date <= String(l.endDate)) verlofOpDag.add(String(l.userId));
    }

    // Eerlijkheidsteller: hoe vaak nam iemand dit jaar al een dienst over —
    // zelfde telling als overnameTellingDitJaar (src/lib/vervangers.ts),
    // met het jaar van de gevraagde dag als peiljaar.
    const jaar = date.slice(0, 4);
    const keren = new Map<string, number>();
    for (const sw of swaps as any[]) {
      if (sw?.status !== "approved" && sw?.status !== "completed") continue;
      if (!sw?.targetDriverId) continue;
      if (!String(sw.decidedAt ?? sw.createdAt ?? "").startsWith(jaar)) continue;
      const id = String(sw.targetDriverId);
      keren.set(id, (keren.get(id) ?? 0) + 1);
    }

    // Wie op het bord op een niet-overname-code staat (ziek, opl, kv, een
    // dienst, ...) is niet vrij, ook zonder planning-rij of portaalverlof
    // (15-09). Het bord is de matrixcel met de doorgevoerde ruilen erover
    // (controle 29-09), dezelfde waarheid als de maandplanning: wie via een
    // wissel een schoolrit kreeg wordt niet voorgesteld, wie zijn dienst afgaf
    // wel, ook al toont de matrix zijn oude code nog.
    const nietBeschikbaar = new Set<string>();
    const bordCellen = bordCellenVoor([date], { rows: bron.matrixRows ?? [], users: users as any[], services: services as any[], versies: bron.versies, codes: bron.codes ?? [], swaps: swaps as any[], kalender: bron.kalender })(date);
    for (const [driverId, cel] of bordCellen) {
      if (!vrijOpBord(cel)) nietBeschikbaar.add(driverId);
    }
    const vrijeIds = chauffeurs.filter((c) => !werkdagen.get(c.id)?.has(date) && !verlofOpDag.has(c.id) && !nietBeschikbaar.has(c.id));
    const kandidaten = sorteerKandidaten(
      vrijeIds.map((c) =>
        beoordeelKandidaat({
          id: c.id,
          name: c.name,
          sectie: c.sectie,
          dienstVenster: venster,
          vorigeDag: rijenPerDag.get(`${c.id}|${addDagenIso(date, -1)}`) ?? [],
          volgendeDag: rijenPerDag.get(`${c.id}|${addDagenIso(date, 1)}`) ?? [],
          gewerkteDagen: werkdagen.get(c.id) ?? new Set(),
          datum: date,
          keren: keren.get(c.id) ?? 0,
        }),
      ),
    );

    // Ketting-voorstellen: alleen relevant (en getoond) als niemand direct
    // past — een werkende collega staat zijn dienst af aan een vrije en
    // rijdt zelf het gat. De zoeker checkt beide schakels op álle regels.
    const kettingBasis = (c: { id: string; name: string; sectie: string | null }): KettingPersoon => ({
      id: c.id,
      name: c.name,
      sectie: c.sectie,
      vorigeDag: rijenPerDag.get(`${c.id}|${addDagenIso(date, -1)}`) ?? [],
      volgendeDag: rijenPerDag.get(`${c.id}|${addDagenIso(date, 1)}`) ?? [],
      gewerkteDagen: werkdagen.get(c.id) ?? new Set(),
      keren: keren.get(c.id) ?? 0,
    });
    const werkenden: KettingWerkende[] = chauffeurs
      .filter((c) => werkdagen.get(c.id)?.has(date) && !verlofOpDag.has(c.id))
      .map((c) => {
        const rijen = rijenPerDag.get(`${c.id}|${date}`) ?? [];
        const codes = Array.from(new Set(
          shifts.filter((s) => String(s.driverId) === c.id && String(s.date) === date).map((s) => String(s.line ?? "").trim() || "•"),
        ));
        return { ...kettingBasis(c), dienstCode: codes.join("/"), rijen };
      });
    const kettingen = kandidaten.some((k) => k.past)
      ? []
      : zoekKettingen({ datum: date, dienstVenster: venster, werkenden, vrijen: vrijeIds.map(kettingBasis) });

    return {
      date,
      code,
      // Tijdsblokken van de dienst zelf — context voor de planner in de
      // advieslijst ("06:12–09:30 + 15:41–18:20"). Leeg = dienst onbekend of
      // zonder tijden; het advies valt dan terug op alleen de 6-dagenregel.
      segmenten: segmenten.map((s) => ({ startTime: s.startTime, endTime: s.endTime })),
      tijdenOnbekend: venster === null,
      minRustUren: MIN_RUST_UREN,
      maxDagenNaElkaar: MAX_WERKDAGEN_NA_ELKAAR,
      kandidaten,
      kettingen,
      // De collega-zin: zelfde feiten, maar dan zoals je ze tegen elkaar zegt.
      samenvatting: adviesSamenvatting({ code, kandidaten, kettingen }),
    };
}

export function mountCoverageRoutes(app: express.Express) {
  // === Dekking: verwachte diensten per dag-type + niet-ingevulde diensten ===
  // Config + gaten-overzicht voor planner/admin. Een "gat" = een verwachte
  // dienst (ingesteld per dag-type) die op een dag door niemand is ingevuld.
  app.get("/api/coverage-expectations", authenticate, requireRole("planner", "admin"), async (_req, res) => {
    try {
      const [stored, { versies, services }] = await Promise.all([
        getCoverageExpectations(),
        getServicesPerVersie(),
      ]);
      // Reserved keys eruit halen: de weekdag-toewijzing en de uitzonderingen.
      const weekdaysRaw = Array.isArray(stored[COVERAGE_WEEKDAYS_KEY]) ? stored[COVERAGE_WEEKDAYS_KEY] : null;
      const weekdays = weekdaysRaw && weekdaysRaw.length === 7 ? weekdaysRaw.map((s) => String(s ?? "")) : [...DEFAULT_WEEKDAYS];
      const overrides = parseOverrides(stored[COVERAGE_OVERRIDES_KEY]);
      const weekdayPeriods = parseWeekdagPerioden(stored);
      // De overige sleutels zijn de zelf-gedefinieerde dag-types + hun diensten.
      const dayTypeEntries = Object.entries(stored).filter(([k]) => !isReservedCoverageKey(k));
      const dayTypes = dayTypeEntries.length > 0
        ? dayTypeEntries
            .map(([name, svcs]) => ({ name, services: Array.isArray(svcs) ? svcs : [] }))
            .sort((a, b) => a.name.localeCompare(b.name))
        : DEFAULT_DAY_TYPES.map((name) => ({ name, services: [] as string[] }));
      // De diensten waaruit een lijst kiest. Een lijst geldt ook voor de dagen
      // van een volgende dienstregeling (22-12): naast de diensten van vandaag
      // dus die van elke latere versie, anders is een nieuw nummer pas te kiezen
      // op de dag dat het al rijdt. Wat al op een lijst staat komt ook mee: van
      // een nummer dat niet meer rijdt was er anders geen knop om het weg te halen.
      const vandaag = brusselsDay(new Date().toISOString());
      const diensten = [...services, ...versies.filter((v) => v.geldigVanaf > vandaag).flatMap((v) => v.services)];
      const nummers = [...diensten.map((s) => s.serviceNumber), ...dayTypes.flatMap((dt) => dt.services)];
      const serviceNumbers = Array.from(
        new Set(nummers.map((n) => String(n ?? "").trim()).filter(Boolean)),
      ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      res.json({ services: serviceNumbers, dayTypes, weekdays, weekdayPeriods, overrides });
    } catch (err) {
      console.error("Error reading coverage expectations:", err);
      res.status(500).json({ error: "Kon dekkingsinstellingen niet laden." });
    }
  });

  app.put("/api/coverage-expectations", authenticate, requireRole("planner", "admin"), async (req, res) => {
    try {
      const rawDayTypes = Array.isArray(req.body?.dayTypes) ? req.body.dayTypes : null;
      if (!rawDayTypes) {
        return res.status(400).json({ error: "Verwacht { dayTypes: [{ name, services }], weekdays, overrides }." });
      }
      const clean: Record<string, string[]> = {};
      const validNames = new Set<string>();
      for (const dt of rawDayTypes) {
        const name = String(dt?.name ?? "").trim();
        // Lege namen en gereserveerde (__...__) sleutels overslaan; eerste wint bij dubbel.
        if (!name || isReservedCoverageKey(name) || validNames.has(name)) continue;
        validNames.add(name);
        clean[name] = Array.isArray(dt?.services) ? dt.services.map((s: unknown) => String(s).trim()).filter(Boolean) : [];
      }
      // Weekdag-toewijzing: precies 7 strings (dow 0=zo..6=za); alleen bestaande
      // dag-type-namen toelaten, anders leeg.
      const rawWeekdays = Array.isArray(req.body?.weekdays) ? req.body.weekdays : [];
      const weekdays: string[] = [];
      for (let i = 0; i < 7; i++) {
        const v = String(rawWeekdays[i] ?? "").trim();
        weekdays.push(validNames.has(v) ? v : "");
      }
      clean[COVERAGE_WEEKDAYS_KEY] = weekdays;
      // Weekdag-periodes: vanaf <datum> geldt een andere toewijzing (bv. het
      // schooljaar-regime vanaf 1 september — melding Jarno 19-08: de dekking
      // bleef anders eeuwig het zomerregime verwachten). Zelfde validatie als
      // de basis-toewijzing; dubbele ingangsdatums: eerste wint.
      const rawPeriods = Array.isArray(req.body?.weekdayPeriods) ? req.body.weekdayPeriods : [];
      const gezienVanaf = new Set<string>();
      for (const p of rawPeriods) {
        const vanaf = String(p?.vanaf ?? "").trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(vanaf) || gezienVanaf.has(vanaf)) continue;
        gezienVanaf.add(vanaf);
        const wd = Array.isArray(p?.weekdays) ? p.weekdays : [];
        const schoon: string[] = [];
        for (let i = 0; i < 7; i++) {
          const v = String(wd[i] ?? "").trim();
          schoon.push(validNames.has(v) ? v : "");
        }
        clean[encodeWeekdagPeriodeKey(vanaf)] = schoon;
      }
      // Uitzonderingen: geldige range + bestaand dag-type, opgeslagen als string.
      const rawOverrides = Array.isArray(req.body?.overrides) ? req.body.overrides : [];
      const overrideStrings: string[] = [];
      for (const o of rawOverrides) {
        const from = String(o?.from ?? "").trim();
        const to = String(o?.to ?? "").trim();
        const dayType = String(o?.dayType ?? "").trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) continue;
        if (!validNames.has(dayType)) continue;
        overrideStrings.push(encodeOverride({ from, to, dayType } as DayTypeOverride));
      }
      clean[COVERAGE_OVERRIDES_KEY] = overrideStrings;
      await saveCoverageExpectations(clean);
      await logActivity(req, "planning", "Dekkingsinstellingen bijgewerkt", "Dag-types, weekdag-toewijzing en/of uitzonderingen aangepast.", undefined);
      res.json({ success: true });
    } catch (err: any) {
      // De databasefout blijft in het log; naar de client gaat gebruikerstaal.
      console.error("Dekkingsinstellingen opslaan is mislukt:", err?.message || err);
      res.status(500).json({ error: "Dekkingsinstellingen opslaan is mislukt. Probeer het zo opnieuw." });
    }
  });



  app.get("/api/coverage-gaps", authenticate, requireRole("planner", "admin"), async (req, res) => {
    try {
      const from = typeof req.query.from === "string" ? req.query.from : "";
      const to = typeof req.query.to === "string" ? req.query.to : "";
      if (!ISO_DAG_RE.test(from) || !ISO_DAG_RE.test(to) || from > to) {
        return res.status(400).json({ error: "Geef een geldige periode (from/to als YYYY-MM-DD)." });
      }
      // `planningTot`: tot wanneer er planning is (de grens, null als die er
      // niet is of niet gelezen werd). De dagen erna staan niet in `days`.
      const { days, planningTot } = await berekenDekking(from, to);
      res.json({ from, to, days, planningTot });
    } catch (err) {
      console.error("Error computing coverage gaps:", err);
      res.status(500).json({ error: "Kon dekking niet berekenen." });
    }
  });

  // Verwachtingen-vs-praktijk over de matrix in de database: welke verwachte
  // diensten worden in [from, to] op geen enkele dag van hun dag-type gereden,
  // en welke dienstcodes rijden er structureel zónder in de verwachting te
  // staan? Precies de check die de fantoomgaten na de schooljaarswissel
  // (melding Jarno 20-08) meteen had verklaard.
  app.get("/api/coverage-expectation-check", authenticate, requireRole("planner", "admin"), async (req, res) => {
    try {
      const from = typeof req.query.from === "string" ? req.query.from : "";
      const to = typeof req.query.to === "string" ? req.query.to : "";
      if (!ISO_DAG_RE.test(from) || !ISO_DAG_RE.test(to) || from > to) {
        return res.status(400).json({ error: "Geef een geldige periode (from/to als YYYY-MM-DD)." });
      }
      // Zelfde grens als de gaten: lege rijen na de laatste dag met een dienst
      // lieten elke verwachte dienst "nooit gereden" lijken.
      const [alleRijen, grens] = await Promise.all([getPlanningMatrixRows(), leesDekkingsGrens()]);
      const rows = alleRijen.filter((r: any) => {
        const d = String(r.source_date ?? "");
        return d >= from && d <= to && !naGrens(d, grens);
      });
      const afwijkingen = await berekenVerwachtingsCheck(rows as any[]);
      res.json({ from, to, dagen: rows.length, afwijkingen });
    } catch (err) {
      console.error("Error computing expectation check:", err);
      res.status(500).json({ error: "Kon de verwachtingscheck niet berekenen." });
    }
  });

  // "ziek" in de geïmporteerde planning zonder geregistreerde ziekteperiode —
  // het Ziekte-blad, de digest en de advisor kennen die afwezigheid dan niet
  // (case 20-08: hele maand ziek in de Excel, nergens in het portaal). Alleen
  // vandaag en later: historiek is geen actiepunt meer.
  app.get("/api/ziekte-zonder-registratie", authenticate, requireRole("planner", "admin"), async (_req, res) => {
    try {
      const [rows, users, leave] = await Promise.all([getPlanningMatrixRows(), getUsersData(), getLeaveData()]);
      const vandaag = brusselsDay(new Date().toISOString());
      const reeksen = vindOngeregistreerdeZiekte(rows as any[], users as any[], leave as any[], vandaag);
      res.json({ vanaf: vandaag, reeksen });
    } catch (err) {
      console.error("Error computing unregistered sickness:", err);
      res.status(500).json({ error: "Kon de ziekte-controle niet berekenen." });
    }
  });

  // Welke chauffeurs komen voor in de geïmporteerde planning-matrix, en tot
  // wanneer? Voedt de badge/filter "Niet in planning" in het gebruikersbeheer:
  // een account dat nergens ingepland staat is óf een nieuwe collega, óf een
  // weggevallen Excel-kolom.
  app.get("/api/planning-presence", authenticate, requireRole("planner", "admin"), async (_req, res) => {
    try {
      const [rows, users] = await Promise.all([getPlanningMatrixRows(), getUsersData()]);
      // Alleen actieve chauffeurs: een gepauzeerd oud account met dezelfde naam
      // zou anders een naam-botsing veroorzaken waardoor de actieve chauffeur
      // ten onrechte "Niet in de planning" kreeg (controle-ronde 20-08).
      const idByName = nameIdIndex((users as any[]).filter((u) => u?.role === "chauffeur" && u?.isActive !== false));
      const laatstePerId = new Map<string, string>();
      let van: string | null = null;
      let tot: string | null = null;
      for (const r of rows as any[]) {
        const date = String(r?.source_date ?? "");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
        if (!van || date < van) van = date;
        if (!tot || date > tot) tot = date;
        const assignments = r?.assignments && typeof r.assignments === "object" && !Array.isArray(r.assignments) ? r.assignments : {};
        for (const naam of Object.keys(assignments)) {
          const id = idByName.get(toLookupToken(naam)) ?? idByName.get(sortedNameToken(naam));
          if (!id) continue;
          const cur = laatstePerId.get(id);
          if (!cur || date > cur) laatstePerId.set(id, date);
        }
      }
      res.json({ van, tot, perUser: [...laatstePerId.entries()].map(([userId, laatste]) => ({ userId, laatste })) });
    } catch (err) {
      console.error("Error computing planning presence:", err);
      res.status(500).json({ error: "Kon de planning-aanwezigheid niet berekenen." });
    }
  });


  app.get("/api/coverage-advisor", authenticate, requireRole("planner", "admin"), async (req, res) => {
    try {
      const date = typeof req.query.date === "string" ? req.query.date : "";
      const code = typeof req.query.code === "string" ? req.query.code.trim() : "";
      // Een echte kalenderdag, niet alleen het patroon: "2026-02-30" past in
      // de regex maar bestaat niet.
      if (!isIsoDag(date) || !code) {
        return res.status(400).json({ error: "Geef een geldige datum (YYYY-MM-DD) en dienstcode mee." });
      }
      res.json(await berekenCoverageAdvies(date, code));
    } catch (err) {
      if (err instanceof AdviesBereikFout) return res.status(err.status).json({ error: err.message });
      console.error("Error computing coverage advisor:", err);
      res.status(500).json({ error: "Kon het advies niet berekenen." });
    }
  });

  // Batch-advies voor de herverdeel-wizard: alle open diensten van één
  // afwezige in één call — één dataload over het verenigde venster i.p.v.
  // 17 losse advies-aanroepen die elk alles ophalen.
  app.post("/api/coverage-advisor/batch", authenticate, requireRole("planner", "admin"), async (req, res) => {
    try {
      const ruw = Array.isArray(req.body?.items) ? req.body.items : [];
      const items = ruw
        .map((i: any) => ({ date: String(i?.date ?? ""), code: String(i?.code ?? "").trim() }))
        .filter((i: { date: string; code: string }) => isIsoDag(i.date) && i.code);
      if (items.length === 0) {
        return res.status(400).json({ error: "Geef items mee als [{ date, code }]." });
      }
      if (items.length > 40) {
        return res.status(400).json({ error: "Maximaal 40 diensten per batch." });
      }
      const vensters = items.map((i: { date: string }) => adviesVenster(i.date));
      const vanaf = vensters.map((v: { vanaf: string }) => v.vanaf).sort()[0];
      const tot = vensters.map((v: { tot: string }) => v.tot).sort().slice(-1)[0];
      const bron = await laadAdviesBron(vanaf, tot);
      const resultaten = items.map((i: { date: string; code: string }) => {
        try {
          const advies = berekenCoverageAdviesUitBron(bron, i.date, i.code);
          const passend = (advies.kandidaten ?? []).filter((k: any) => k.past);
          return {
            date: i.date,
            code: i.code,
            samenvatting: advies.samenvatting,
            // Top 3 passend (alleen id + naam) volstaat voor de wizard; het
            // volledige advies blijft per gat op te vragen via
            // GET /api/coverage-advisor. Meer meesturen was over-levering
            // zonder consument (controle-ronde 22-08).
            passend: passend.slice(0, 3).map((k: any) => ({ id: String(k.id), name: String(k.name) })),
          };
        } catch {
          return { date: i.date, code: i.code, samenvatting: "Advies kon niet berekend worden.", passend: [] };
        }
      });
      res.json({ items: resultaten });
    } catch (err) {
      // Dagen die te ver uit elkaar liggen (of buiten de kalender vallen):
      // een 400 met de reden, er is dan nog niets geladen.
      if (err instanceof AdviesBereikFout) return res.status(err.status).json({ error: err.message });
      console.error("Error computing coverage advisor batch:", err);
      res.status(500).json({ error: "Kon het batch-advies niet berekenen." });
    }
  });

  // Voorstel voor de verwachtingslijsten, afgeleid uit de geïmporteerde
  // planning zelf: per dag-type de cijfercodes die op minstens de helft van
  // de dagen gereden worden. Ná een dienstregelingswissel is dit één klik
  // i.p.v. 60 chips handwerk (en de bron is dezelfde als de praktijk-check,
  // dus geen ruis uit losse Excel-tabbladen).
  app.get("/api/coverage-expectations/voorstel", authenticate, requireRole("planner", "admin"), async (req, res) => {
    try {
      const from = typeof req.query.from === "string" ? req.query.from : "";
      const to = typeof req.query.to === "string" ? req.query.to : "";
      if (!ISO_DAG_RE.test(from) || !ISO_DAG_RE.test(to) || from > to) {
        return res.status(400).json({ error: "Geef een geldige periode (from/to als YYYY-MM-DD)." });
      }
      const stored = await getCoverageExpectations();
      const weekdaysRaw = Array.isArray(stored[COVERAGE_WEEKDAYS_KEY]) ? stored[COVERAGE_WEEKDAYS_KEY] : null;
      const weekdays = weekdaysRaw && weekdaysRaw.length === 7 ? weekdaysRaw.map((s) => String(s ?? "")) : [...DEFAULT_WEEKDAYS];
      // Zelfde grens als de verwachtingscheck (26-11): de lege rijen na de
      // laatste dag met een dienst telden als dagen en verdunden de helft, zo
      // viel een dienst die elke dag tot de grens rijdt uit het voorstel.
      // Geen grens of een leesfout: niets afgekapt, zoals vroeger.
      const [alleRijen, grens] = await Promise.all([getPlanningMatrixRows(), leesDekkingsGrens()]);
      const rows = alleRijen.filter((r: any) => {
        const d = String(r.source_date ?? "");
        return d >= from && d <= to && !naGrens(d, grens);
      });
      const { metNaam } = await dekkingNamen(stored);
      const voorstellen = stelVerwachtingenVoor(
        metNaam(rows as any[]),
        weekdays,
        parseWeekdagPerioden(stored),
        parseOverrides(stored[COVERAGE_OVERRIDES_KEY]),
      );
      res.json({ from, to, dagen: rows.length, voorstellen });
    } catch (err) {
      console.error("Error computing expectation proposal:", err);
      res.status(500).json({ error: "Kon het lijstenvoorstel niet berekenen." });
    }
  });
}
