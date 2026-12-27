import { computeDayGap, normalizeCode, REDEN_ACCOUNT_VERWIJDERD, REDEN_UIT_DIENST, WISSEL_EERST_TERUG, type DayGap, type Uitval } from "../../shared/coverageGaps.js";
import { isIsoDag } from "../../shared/rapporten/periode.js";
import { maakCodeDienstToets } from "./codeDienst.js";
import { naGrens } from "./dagenTotGrens.js";
import { dekkingNamen } from "./dekkingsControle.js";
import { afwezigOp, brusselsDay, nameIdIndex, normalizeSwapType, sortedNameToken, toLookupToken } from "./helpers.js";
import { getCoverageExpectations, getLeaveData, getPlanningCodesData, getPlanningData, getPlanningMatrixGrenzen, getPlanningMatrixRows, getServicesData, getSwapsData, getUsersData } from "./storage.js";

/**
 * Welke verwachte diensten staan er op een dag open, wie viel er uit en wie nam
 * een dienst over (`berekenDekking`)? Zonder routes: het scherm Openstaande
 * diensten (coverageRoutes.ts), het rapport en de dagelijkse verwerking rekenen
 * er alle drie mee. Welke lijst op een dag geldt, kiest `dekkingNamen` in
 * dekkingsControle.ts.
 */

/** De grens van de planning voor de dekking (24-11): de laatste matrixdag met
 *  minstens één dienst, de dag waarop Rooster en Maandplanning stoppen
 *  (`getPlanningMatrixGrenzen().laatste`, beslissing in api/_lib/planningGrens.ts).
 *  Na die dag staat er in geen cel iets, en dan was elke verwachte dienst een
 *  vals gat. null = geen matrix, of de grens is niet te lezen: dan kapt de
 *  dekking niet af, zoals vóór 24-11, en een leesfout wordt nooit een 500.
 *  Kost per oproep de lezing van de grens: drie lezingen van één rij (eerste
 *  en laatste matrixdag, laatste planningdag), en als de matrix verder loopt
 *  dan de planning de staart van de matrix plus de planningscodes. */
export const leesDekkingsGrens = async (): Promise<string | null> => {
  try {
    const laatste = (await getPlanningMatrixGrenzen()).laatste;
    return typeof laatste === "string" && isIsoDag(laatste) ? laatste : null;
  } catch (err) {
    console.warn("[dekking] grens van de planning niet gelezen, de dekking kapt niet af:", (err as { message?: unknown })?.message ?? err);
    return null;
  }
};

/** Dekkingsgaten in [from, to], gedeeld door het rapport Openstaande diensten en de
 *  dagelijkse digest (proactieve sectie "Openstaande diensten"). Geen dagen
 *  na de grens van de planning (`leesDekkingsGrens`; welke dag erna valt zegt
 *  `naGrens`, dezelfde regel als de rapporten en het maandoverzicht). */
export async function berekenDekkingsGaten(from: string, to: string): Promise<DayGap[]> {
  return (await rekenDekking(from, to)).days;
}

/** De dagen van de dekking plus de grens waarop ze afgekapt zijn (`planningTot`, null = niet afgekapt).
 *  Voor het scherm, dat een open dienst ook weggeeft: `uitval` zegt daarom ook langs welke weg dat kan. */
export async function berekenDekking(from: string, to: string): Promise<{ days: DayGap[]; planningTot: string | null }> {
  const { days, planningTot, accounts } = await rekenDekking(from, to);
  try {
    await bepaalOverzetten(days, accounts);
  } catch (err) {
    // De open diensten zelf zijn berekend en blijven staan. Zonder te weten wie er
    // rijen heeft, biedt het scherm geen overzetten aan: het toewijzen zegt dan wat er moet.
    console.warn("[dekking] planning van de afwezigen niet gelezen, geen overzetten aangeboden:", (err as { message?: unknown })?.message ?? err);
    for (const d of days) for (const u of Object.values(d.uitval ?? {})) delete u.id;
  }
  return { days, planningTot };
}

async function rekenDekking(from: string, to: string): Promise<{ days: DayGap[]; planningTot: string | null; accounts: any[] }> {
    const [stored, rows, usersForLeave, leaveAll, swapsAll, grens] = await Promise.all([
      getCoverageExpectations(),
      // Alleen de matrixrijen van [from, to]: de berekening hieronder gebruikt
      // van de matrix uitsluitend `inRange` (zelfde grenzen, inclusief), dus
      // het resultaat is identiek; de hele, groeiende matrix hoeft niet mee.
      getPlanningMatrixRows({ van: from, tot: to }),
      getUsersData(),
      // Alleen afwezigheid die het gevraagde bereik nog raakt.
      getLeaveData({ endOnOrAfter: from }),
      getSwapsData(),
      leesDekkingsGrens(),
    ]);
    // Dekking op De Lijn-codes (11-10): de naam per dag komt uit
    // dekkingDagtypeVanDag, met de weekdagen, periodes en uitzonderingen uit
    // `stored` (laadDagtypeKalender leest dezelfde config).
    const { voorRij } = await dekkingNamen(stored);
    // Goedgekeurde afwezigheden: de matrix-cel van die chauffeur telt die dag
    // niet mee als invulling — zijn dienst valt dus (terecht) als gat uit de
    // dekking. Matrix-cellen zijn op náám, leave op user-id; naam-resolutie
    // via nameIdIndex (volgorde-onafhankelijk, botsingen vallen weg).
    // ALLEEN voor vandaag en later: een achteraf ingevoerd ziektebriefje mag
    // van een gereden dag geen fantoom-gat maken — die dag ís gereden (door
    // een invaller die nooit in de matrix is bijgewerkt), en de dekking is
    // een vooruitkijk-instrument, geen historiek.
    // brusselsDay, niet de kale UTC-dag: tussen 00:00 en 02:00 Brusselse
    // (zomer)tijd is de UTC-dag nog gisteren — dan gold een gereden dag als
    // "vandaag of later" en maakte een laat ziektebriefje alsnog het
    // fantoom-gat dat dit blok juist moet voorkomen.
    const vandaagIso = brusselsDay(new Date().toISOString());
    const approvedLeaveAll = (leaveAll as any[]).filter((l) => l?.status === "approved");
    // Alleen actieve chauffeurs: een gepauzeerd oud account met dezelfde naam
    // liet de sleutel in de naam-index wegvallen, waardoor de cel van een ziek
    // gemelde chauffeur als bezet telde — geen gat (controle-ronde 27-08,
    // bevinding 23; zelfde regel als /api/planning-presence).
    const chauffeursVoorNaam = (usersForLeave as any[]).filter((u) => u?.role === "chauffeur" && u?.isActive !== false);
    const idByNameToken = nameIdIndex(chauffeursVoorNaam);
    const userNameById = new Map<string, string>(chauffeursVoorNaam.map((u) => [String(u.id), String(u.name ?? "")]));
    // Wie een dienst overnam kan ook een flexi of iemand van de staf zijn: daarvoor de naam van élk account.
    const elkeNaamById = new Map<string, string>((usersForLeave as any[]).map((u) => [String(u.id), String(u.name ?? "")]));
    const accountById = new Map<string, { name?: unknown; isActive?: unknown }>((usersForLeave as any[]).map((u) => [String(u.id), u]));
    // Een dienst die via een ruil of wissel op naam kwam van een account dat
    // intussen uit dienst is (of verwijderd) heeft geen rijder: hij telt als
    // gat, met wie hem had en waarom (nr. 48, 05-11; de ruil naar een account
    // uit dienst die het bord en de dekking als ingevuld bleven tellen). Alleen
    // voor een eigenaar die zeker is (via de ruil, op id); een Excel-kolom
    // van een naam zonder actief account blijft bewust buiten schot, want
    // naamherkenning gaf eerder fantoomgaten (20-08).
    const buitenDienst = (eigenaarId: string | undefined): Uitval | null => {
      if (!eigenaarId) return null;
      const account = accountById.get(eigenaarId);
      if (!account) return { id: eigenaarId, name: "Onbekend", reason: REDEN_ACCOUNT_VERWIJDERD };
      return account.isActive === false ? { id: eigenaarId, name: String(account.name ?? ""), reason: REDEN_UIT_DIENST } : null;
    };
    const UITVAL_REDEN: Record<string, string> = { ziekte: "ziek", betaald_verlof: "verlof", klein_verlet: "klein verlet" };

    // Doorgevoerde ruilen en handmatige wissels: de matrix is een momentopname
    // van de Excel en kent ze niet, maar de dienst is wél overgenomen. Zonder
    // deze overlay bleef een dienst die net herverdeeld was als gat staan —
    // mét de naam van de zieke erbij (melding Jarno 14-08). Zelfde principe en
    // volgorde (decidedAt, zodat een ketting A→B→C bij C uitkomt) als de
    // overlay in /api/month-planning.
    const nieuweEigenaarPerDienst = new Map<string, string>();
    const sleutel = (date: string, code: string) => `${date}|${normalizeCode(code)}`;
    for (const sw of (swapsAll as any[])
      .filter((s) => s?.status === "approved" || s?.status === "completed")
      .sort((a, b) => String(a.decidedAt ?? "").localeCompare(String(b.decidedAt ?? "")))) {
      const dienstDag = String(sw.shiftDate ?? "");
      const dienstCode = String(sw.shiftLine ?? "").trim();
      const naar = String(sw.targetDriverId ?? "");
      if (dienstDag && dienstCode && naar) nieuweEigenaarPerDienst.set(sleutel(dienstDag, dienstCode), naar);
      // Bij een 1-op-1 ruil gaat de tegenprestatie de andere kant op.
      const terugDag = String(sw.returnDate ?? "");
      const terugCode = String(sw.returnCode ?? "").trim();
      if (normalizeSwapType(sw.swapType) !== "overname" && terugDag && terugCode && terugCode.toLowerCase() !== "vrij") {
        nieuweEigenaarPerDienst.set(sleutel(terugDag, terugCode), String(sw.requesterId ?? ""));
      }
    }
    const inRange = rows
      .filter((r: any) => {
        const d = String(r.source_date ?? "");
        return d >= from && d <= to && !naGrens(d, grens);
      })
      .sort((a: any, b: any) => String(a.source_date).localeCompare(String(b.source_date)));
    const days: DayGap[] = inRange.map((r: any) => {
      const date = String(r.source_date ?? "");
      // Mét herkomst: de dekking toont per dag wáárom dit het dag-type is
      // (Excel-kolom B, uitzondering, weekdagperiode of basis-toewijzing).
      // De lijst kiest `voorRij` op de ruwe cellen van de rij; de open
      // diensten hieronder rekenen zonder de cellen van afwezigen.
      const { dayType, bron, opmerking } = voorRij(r);
      const expected = stored[dayType] || [];
      // Cellen van afwezigen tellen niet mee als invulling; onthoud per
      // weggefilterde code wie uitviel en waarom — de reden reist mee naar de
      // tegel ("4407 · Pascal · ziek"). afwezigOp geeft ziekte voorrang bij
      // overlappende records en negeert kapotte datums.
      const uitvalByCode = new Map<string, Uitval>();
      const opgevangenByCode = new Map<string, { name: string; reason: string; door: string }>();
      const assignmentValues: string[] = [];
      const entries = r.assignments && typeof r.assignments === "object" && !Array.isArray(r.assignments)
        ? Object.entries(r.assignments)
        : [];
      const historisch = date < vandaagIso;
      for (const [naam, v] of entries) {
        const token = toLookupToken(String(naam));
        const matrixId = idByNameToken.get(token) ?? idByNameToken.get(sortedNameToken(String(naam)));
        // Is deze dienst intussen overgenomen? Dan bepaalt de níéuwe eigenaar
        // of hij gedekt is — niet de chauffeur die nog in de Excel staat.
        const nieuweEigenaar = nieuweEigenaarPerDienst.get(sleutel(date, String(v)));
        const id = nieuweEigenaar ?? matrixId;
        const uitDienst = historisch ? null : buitenDienst(nieuweEigenaar);
        const afwezig = !historisch && id ? afwezigOp(approvedLeaveAll, id, date) : null;
        if (uitDienst) {
          uitvalByCode.set(normalizeCode(String(v)), uitDienst);
        } else if (id && afwezig) {
          uitvalByCode.set(normalizeCode(String(v)), {
            id,
            name: elkeNaamById.get(id) || String(naam),
            reason: UITVAL_REDEN[afwezig.type] ?? afwezig.type,
          });
        } else {
          assignmentValues.push(String(v));
          // Overgenomen van een afwezige: geen gat meer, maar wel te onthouden
          // voor het rapport (wie viel uit, en wie rijdt de dienst nu).
          const uitgevallen = !historisch && matrixId && id && id !== matrixId ? afwezigOp(approvedLeaveAll, matrixId, date) : null;
          if (uitgevallen && matrixId && id) {
            opgevangenByCode.set(normalizeCode(String(v)), {
              name: userNameById.get(matrixId) || String(naam),
              reason: UITVAL_REDEN[uitgevallen.type] ?? uitgevallen.type,
              door: elkeNaamById.get(id) || "",
            });
          }
        }
      }
      const gap = computeDayGap(date, dayType, expected, assignmentValues);
      // Alleen uitval-info voor codes die ook echt als gat eindigen — een
      // weggefilterde 'bv'-cel is geen dienst en hoort nergens te verschijnen.
      const uitval: NonNullable<DayGap["uitval"]> = {};
      for (const svc of gap.missing) {
        const info = uitvalByCode.get(normalizeCode(svc));
        if (info) uitval[normalizeCode(svc)] = info;
      }
      // Idem voor wat opgevangen is: alleen verwachte diensten die nu gedekt zijn.
      const ontbreekt = new Set(gap.missing.map(normalizeCode));
      const opgevangen: NonNullable<DayGap["opgevangen"]> = {};
      for (const svc of expected) {
        const code = normalizeCode(svc);
        const info = opgevangenByCode.get(code);
        if (info && !ontbreekt.has(code)) opgevangen[code] = info;
      }
      return {
        ...gap,
        bron,
        ...(opmerking ? { opmerking } : {}),
        ...(Object.keys(uitval).length > 0 ? { uitval } : {}),
        ...(Object.keys(opgevangen).length > 0 ? { opgevangen } : {}),
      };
    });
    return { days, planningTot: grens, accounts: usersForLeave as any[] };
}

/**
 * Hoe geraakt een dienst van zijn houder af? De dienstwissel verhuist rijen in
 * de planning, of voor een schoolrit, bureau- of garagedienst de cel op het
 * bord. Heeft de houder zo'n rij of cel, dan blijft zijn `id` staan en zet een
 * admin de dienst over. Een gewone dienst zonder rijen (bij het inlezen had hij
 * nog geen uren) is niet over te zetten: die wordt toegewezen als een dienst op
 * niemand. Hoort de rij bij een verwijderd account, of staat de houder van een
 * codedienst niet op het bord, dan kan geen van beide (`vast`).
 */
async function bepaalOverzetten(days: DayGap[], accounts: { id?: unknown; role?: unknown; isActive?: unknown }[]): Promise<void> {
    const lezingen = new Map<string, Promise<{ date?: unknown; line?: unknown }[]>>();
    const rijenVan = (driverId: string, monthIso: string) => {
      const sleutel = `${driverId}|${monthIso}`;
      if (!lezingen.has(sleutel)) lezingen.set(sleutel, getPlanningData({ driverId, monthIso }));
      return lezingen.get(sleutel)!;
    };
    let toets: Promise<(code: unknown) => boolean> | undefined;
    const isCodeDienst = async (code: string) => (await (toets ??= Promise.all([getServicesData(), getPlanningCodesData()])
      .then(([services, codes]) => maakCodeDienstToets(services, codes))))(code);
    await Promise.all(days.flatMap((d) => Object.entries(d.uitval ?? {}).map(async ([code, uitval]) => {
      const account = accounts.find((u) => String(u.id) === uitval.id);
      const rijen = await rijenVan(uitval.id!, d.date.slice(0, 7));
      const heeftRijen = rijen.some((r) => String(r.date) === d.date && toLookupToken(String(r.line ?? "")) === toLookupToken(code));
      if (heeftRijen ? account : account?.role === "chauffeur" && account.isActive !== false && await isCodeDienst(code)) return;
      delete uitval.id;
      if (heeftRijen || await isCodeDienst(code)) uitval.vast = WISSEL_EERST_TERUG;
    })));
}
