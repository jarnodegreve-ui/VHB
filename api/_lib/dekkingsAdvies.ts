import { vrijOpBord } from "../../shared/bordBezetting.js";
import { dagtypeVanDag, type DagtypeKalender } from "../../shared/dagtype.js";
import { dienstenOpDag } from "../../shared/dienstregeling.js";
import { adviesMaanden, adviesSamenvatting, adviesVenster, beoordeelKandidaat, controleerAdviesBereik, dagVenster, MAX_WERKDAGEN_NA_ELKAAR, MIN_RUST_UREN, sorteerKandidaten, zoekKettingen, type KettingPersoon, type KettingWerkende, type TijdRij } from "./advisor.js";
import { bordCellenVoor } from "./codeDienst.js";
import { addDagenIso, toLookupToken } from "./helpers.js";
import { getLeaveData, getPlanningCodesData, getPlanningData, getPlanningMatrixRows, getServiceSegments, getServicesPerVersie, getSwapsData, getUsersData, laadDagtypeKalender } from "./storage.js";

/**
 * Wie kan een openstaande dienst rijden (`berekenCoverageAdvies`)? Zonder
 * routes: het losse advies en het batch-advies (coverageRoutes.ts) en de
 * dagelijkse verwerking (cronRoutes.ts) rekenen er alle drie mee. Dit bestand
 * leest de gegevens en zoekt uit wie vrij is. De regels zelf, zoals de rust en
 * het aantal werkdagen na elkaar, staan zonder opslag in advisor.ts.
 */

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
export async function laadAdviesBron(vanaf: string, tot: string): Promise<AdviesBron> {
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
export function berekenCoverageAdviesUitBron(bron: AdviesBron, date: string, code: string) {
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
