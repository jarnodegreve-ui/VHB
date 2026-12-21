import { regelsVanRuil, verloopUitLog, type RuilVerloopStap } from "../../shared/ruilVerloop.js";
import { RUST_TE_BEOORDELEN, beoordeelRuilRust, type RuilRustRegel, type RuilVoorRust, type RustPlanningRij } from "../../shared/ruilRust.js";
import { addDagenIso, redenVoorChauffeur } from "./helpers.js";
import { getPlanningData, getSwapVerloopRegels, type SwapVerloopLogRegel } from "./storage.js";

/**
 * Hangt aan elke ruil het verloop per persoon (`verloop`, zie
 * shared/ruilVerloop.ts): wie vroeg aan, accepteerde, weigerde, keurde goed,
 * en wanneer. Afgeleid uit het activiteitenlog, in één query voor alle ruilen
 * samen. Alleen-lezen en nooit blokkerend: mislukt de logquery, dan komen de
 * ruilen gewoon zonder verloop terug en toont de client wat de ruil zelf zegt.
 *
 * Privacy: de aanroeper geeft alleen ruilen door die de kijker mag zien, en
 * het verloop wordt uitsluitend aan díe ruilen gehangen. De naam van de
 * planner gaat alleen naar staf mee.
 */
export const metRuilVerloop = async <T extends { id: string }>(
  swaps: T[],
  staf: boolean,
  regels?: Promise<Record<string, SwapVerloopLogRegel[]>>,
): Promise<Array<T & { verloop?: RuilVerloopStap[] }>> => {
  if (swaps.length === 0) return swaps;
  // Een chauffeur leest "door de planner" waar de opslag de naam van de
  // uitvoerder draagt (zie redenVoorChauffeur). Hier, op de ene plek waar
  // elke ruil naar buiten gaat, zodat ook het pad zonder verloop gedekt is.
  const uit = staf
    ? swaps
    : swaps.map((s) => ("reason" in s ? { ...s, reason: redenVoorChauffeur((s as { reason?: unknown }).reason) } : s));
  try {
    const perSwap = await (regels ?? getSwapVerloopRegels(uit.map((s) => String(s.id))));
    return uit.map((s) => ({ ...s, verloop: verloopUitLog(regelsVanRuil(perSwap, String(s.id)), { metStafNaam: staf }) }));
  } catch (err) {
    console.error("Verloop van de dienstruilen laden is mislukt.", err);
    return uit;
  }
};

/**
 * Hangt aan elke ruil die nog beslist moet worden de rust van wie er een
 * dienst door krijgt (`rust`, zie shared/ruilRust.ts): minstens 8 uur t.o.v.
 * de dienst van de dag ervoor en erna, gerekend met de planning zoals ze NA
 * de ruil zou zijn. Een waarschuwing, geen blokkade: de planner beslist.
 *
 * De server rekent, niet de client: een chauffeur ziet de planning van zijn
 * collega niet. Privacy: staf krijgt beide regels, een chauffeur alleen de
 * regel over zichzelf (de uren van de collega gaan hem niet aan).
 *
 * Alleen-lezen en nooit blokkerend, zoals het verloop: mislukt het lezen van
 * de planning, dan komen de ruilen gewoon zonder `rust` terug.
 */
export const metRuilRust = async <T extends { id: string }>(swaps: T[], staf: boolean, kijkerId: string): Promise<Array<T & { rust?: RuilRustRegel[] }>> => {
  const open = (swaps as Array<T & RuilVoorRust>).filter((s) => RUST_TE_BEOORDELEN.has(String(s.status ?? "")) && s.targetDriverId && s.shiftDate);
  if (open.length === 0) return swaps;
  try {
    // De maanden rond de betrokken dagen (dag ervoor en erna kunnen over een
    // maandgrens vallen); per maand één query, voor alle open ruilen samen.
    const maanden = new Set<string>();
    for (const s of open) {
      for (const dag of [s.shiftDate, s.returnDate]) {
        if (!dag || !/^\d{4}-\d{2}-\d{2}$/.test(String(dag))) continue;
        for (const n of [-1, 0, 1]) maanden.add(addDagenIso(String(dag), n).slice(0, 7));
      }
    }
    const betrokken = new Set(open.flatMap((s) => [String(s.requesterId), String(s.targetDriverId)]));
    const planning = (await Promise.all([...maanden].map((monthIso) => getPlanningData({ monthIso }))))
      .flat()
      .filter((r: any) => betrokken.has(String(r.driverId)))
      .map((r: any): RustPlanningRij => ({ date: String(r.date), driverId: String(r.driverId), line: r.line, startTime: String(r.startTime ?? ""), endTime: String(r.endTime ?? "") }));
    return swaps.map((s) => {
      const ruil = s as T & RuilVoorRust;
      if (!open.includes(ruil)) return s;
      const alle = beoordeelRuilRust(ruil, planning);
      const zichtbaar = staf ? alle : alle.filter((r) => String(r.wie === "aanvrager" ? ruil.requesterId : ruil.targetDriverId) === kijkerId);
      return zichtbaar.length > 0 ? { ...s, rust: zichtbaar } : s;
    });
  } catch (err) {
    console.error("Rusttijden bij de dienstruilen berekenen is mislukt.", err);
    return swaps;
  }
};
