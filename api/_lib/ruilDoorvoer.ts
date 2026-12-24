/**
 * Wat een beslissing over een dienstruil in de planning verplaatst: doorvoeren,
 * terugdraaien, en rechtzetten als iemand anders net ervoor besliste. De
 * adressen staan in ruilRoutes.ts.
 *
 * Ze gebruiken dit bewust elk op hun manier. PATCH /api/swaps/:id geeft de
 * opgeslagen ruil mee, POST /api/swaps de ruil zoals ze bewaard wordt. Alleen
 * POST kan in dezelfde beslissing ook de wissel zelf wijzigen, en kijkt dat na
 * met `zelfdeWisselInPlanning`.
 */
import { isRuilDoorgevoerd } from "../../shared/ruilOvergangen.js";
import { bordBenenVan, type BordVast } from "./codeDienst.js";
import { DAG_DMJ } from "./helpers.js";
import type { RuilPlanningStand } from "./meldingTeksten.js";
import { bordToontRuilAl, describeSwapCarry } from "./ruilRegels.js";
import { applySwapToPlanning, getSwapsByIds, logActivity, revertSwapFromPlanning, type SwapBenen, type SwapCarryResult } from "./storage.js";
import type { AuthenticatedRequest } from "./types.js";

// --- Planning en status blijven samen kloppen (01-10) ------------------------
//
// Een beslissing verplaatst eerst de rijen in de planning en schrijft daarna
// de status, als compare-and-set op de status die de handler las
// (`schrijfSwapAlsStatus`). Verliest die schrijfactie van een gelijktijdige
// beslissing, dan staat de planning nog zoals deze handler ze zette. Wat hij
// verplaatste houdt hij daarom been per been bij, om het recht te zetten.

/** Wat een beslissing in de planning verplaatste: de richting en de benen
 *  waarvan echt rijen verhuisden. Een been met 0 rijen hoort er niet bij: dat
 *  stond al zo, door iets anders dan deze beslissing. */
export type PlanningBeweging = { richting: "doorgevoerd" | "teruggedraaid"; benen: SwapBenen };

export const bewegingVan = (
  richting: PlanningBeweging["richting"],
  r: { offeredMoved: number; returnMoved: number | null } | null,
): PlanningBeweging | null => {
  if (!r) return null;
  const benen = { aangeboden: r.offeredMoved > 0, terug: (r.returnMoved ?? 0) > 0 };
  return benen.aangeboden || benen.terug ? { richting, benen } : null;
};

/**
 * Voor de TEKST van de melding (api/_lib/meldingTeksten.ts): wat na deze
 * beslissing aantoonbaar in de planning staat. Vond een goedkeuring de wissel
 * al in de rijen (halve doorvoer herkend), dan staan beide benen zo; anders
 * telt wat de beslissing zelf verplaatste. Null = niets aangetoond, en dan
 * zegt de melding niet wie welke dienst rijdt. Leest alleen, beslist niets.
 */
export const planningVoorMelding = (stondAlInPlanning: boolean, beweging: PlanningBeweging | null): RuilPlanningStand | null =>
  stondAlInPlanning ? { richting: "doorgevoerd", benen: { aangeboden: true, terug: true } } : beweging;

type WisselVelden = Partial<Record<"requesterId" | "targetDriverId" | "shiftDate" | "shiftLine" | "returnDate" | "returnCode", unknown>>;

/**
 * Beschrijven twee versies van één ruil dezelfde wissel in de planning: wie,
 * welke dienst, welke terugdienst? Voor de controle en de melding. De
 * lijstroute herkent een wissel die al in de rijen staat op het opgeslagen
 * record, en bouwt de tekst op het record zoals het geschreven is; een admin
 * kan een open aanvraag in dezelfde save op een andere collega zetten, en dan
 * tonen de rijen niet wat het geschreven record zegt.
 */
export const zelfdeWisselInPlanning = (a: WisselVelden, b: WisselVelden): boolean =>
  (["requesterId", "targetDriverId", "shiftDate", "shiftLine", "returnDate", "returnCode"] as const)
    .every((veld) => String(a[veld] ?? "") === String(b[veld] ?? ""));

/**
 * De doorvoer van een goedkeuring, been per been: eerst de aangeboden dienst,
 * de terugdienst pas als die echt verhuisde (01-10, tweede lezing).
 *
 * `applySwapToPlanning` verplaatst beide benen in één aanroep. Verhuisde de
 * aangeboden dienst geen enkele rij (ze staat niet meer op naam van de
 * aanvrager), dan weigerden de routes terecht met een 409, maar de terugdienst
 * was dan al naar de aanvrager verhuisd en niemand zette ze terug: status nog
 * 'accepted', de terugdienst bij de aanvrager, geen logregel, en afwijzen
 * draaide niets terug omdat de planning als "onbekend" las.
 *
 * Bewust niet eerst verplaatsen en dan terugzetten. Twee goedkeuringen die
 * elkaar kruisen verdelen de benen soms onder elkaar (de ene verplaatst de
 * aangeboden dienst, de andere de terugdienst): zette de verliezer zijn been
 * terug, dan stond de ruil van de winnaar op 'approved' met een terugdienst
 * die niet verhuisd is. Wat nooit verplaatst is hoeft niemand terug te zetten,
 * en een terugzetting die kan mislukken is er niet.
 *
 * `aangebodenNietGevonden`: 0 rijen mét dienst-info, de route weigert. `r` is
 * null bij een oude ruil zonder dienst-info (dan verhuist er niets, zoals
 * voorheen).
 */
export const voerRuilDoor = async (swap: any): Promise<{ r: SwapCarryResult | null; aangebodenNietGevonden: boolean }> => {
  const aangeboden = await applySwapToPlanning(swap, { aangeboden: true, terug: false });
  if (!aangeboden) return { r: null, aangebodenNietGevonden: false };
  if (aangeboden.offeredMoved === 0) return { r: aangeboden, aangebodenNietGevonden: true };
  // returnMoved null = geen dienst als tegenprestatie (overname of vrije dag).
  if (aangeboden.returnMoved === null) return { r: aangeboden, aangebodenNietGevonden: false };
  const terug = await applySwapToPlanning(swap, { aangeboden: false, terug: true });
  return { r: { offeredMoved: aangeboden.offeredMoved, returnMoved: terug?.returnMoved ?? 0 }, aangebodenNietGevonden: false };
};

export type RuilFout = { status: number; error: string; currentStatus?: string };

/**
 * De statuswissel raakte geen rij: iemand anders besliste intussen (of trok de
 * aanvraag in). De rij blijft zoals ze is; deze beslissing vervalt met een 409
 * in de vorm van de `ifStatus`-controle (of 404 als de ruil weg is).
 *
 * Had deze beslissing de planning al verplaatst, dan gaan precies die benen
 * naar de stand die bij de WERKELIJKE status hoort: doorgevoerd bij `approved`
 * en `completed`, anders niet. Niet blind terugdraaien: een goedkeuring die
 * de rijen al bij de collega vond (halve doorvoer herkend) kan net op déze
 * verplaatsing steunen. De verplaatsing filtert op de huidige eigenaar en is
 * dus veilig te herhalen.
 *
 * Mislukt dat rechtzetten, dan staat de planning mogelijk anders dan de
 * status zegt. Dat gaat nooit stil voorbij: een regel in het activiteitenlog,
 * een fout in de serverlog, en de beslisser leest wat hij moet nakijken.
 */
export const naVerlorenStatuswissel = async (opts: { swap: any; beweging: PlanningBeweging | null; logReq: AuthenticatedRequest }): Promise<RuilFout> => {
  const { swap, beweging, logReq } = opts;
  const id = String(swap.id);
  let werkelijk: string | null;
  try {
    const [nu] = await getSwapsByIds([id]);
    werkelijk = nu ? String(nu.status) : null;
    if (beweging) {
      const hoortDoorgevoerd = isRuilDoorgevoerd(werkelijk);
      if (beweging.richting === "doorgevoerd" && !hoortDoorgevoerd) await revertSwapFromPlanning(swap, beweging.benen);
      else if (beweging.richting === "teruggedraaid" && hoortDoorgevoerd) await applySwapToPlanning(swap, beweging.benen);
    }
  } catch (err) {
    if (!beweging) {
      // Alleen de herlezing mislukte; de planning is door deze beslissing niet geraakt.
      console.error(`Dienstruil ${id}: de status na een gelijktijdige beslissing was niet te lezen.`, err);
      return { status: 409, error: "Deze ruil is intussen door iemand anders gewijzigd, de lijst is ververst." };
    }
    const dienst = `dienst ${String(swap.shiftLine ?? "").slice(0, 30)} op ${DAG_DMJ(String(swap.shiftDate ?? ""))}`;
    console.error(`LET OP, dienstruil ${id}: de statuswissel verloor van een gelijktijdige beslissing en de planning (${beweging.richting}: ${JSON.stringify(beweging.benen)}) kon niet rechtgezet worden. Planning en status kunnen elkaar tegenspreken.`, err);
    try {
      await logActivity(
        logReq,
        "swaps",
        "Planning niet rechtgezet na dienstruil",
        `LET OP: een beslissing over ${dienst} verloor van een gelijktijdige beslissing, en wat ze in de planning al had ${beweging.richting} kon niet rechtgezet worden. Controleer de planning van die dag handmatig.`,
        { type: "swap", id },
      );
    } catch (logErr) {
      console.error(`Dienstruil ${id}: ook de logregel over de niet rechtgezette planning mislukte.`, logErr);
    }
    return { status: 409, error: `Deze ruil is intussen door iemand anders beslist, en de planning kon daarna niet rechtgezet worden. Controleer ${dienst} in de planning en zet ze zo nodig handmatig recht.` };
  }
  if (werkelijk === null) return { status: 404, error: "Deze dienstruil bestaat niet (meer), mogelijk net ingetrokken." };
  if (beweging) console.warn(`Dienstruil ${id}: de statuswissel verloor van een gelijktijdige beslissing (nu '${werkelijk}'), de planning is daarop afgestemd.`);
  return { status: 409, error: `Deze ruil is intussen al '${werkelijk}', de lijst is ververst.`, currentStatus: werkelijk };
};

/**
 * De planning wijst een ruil af die nog niet goedgekeurd is, terwijl de rijen
 * in de planning de wissel al tonen. Hetzelfde beeld heeft twee oorzaken:
 *
 *  - een halve doorvoer: de rijen verhuisden bij een goedkeuring, de status
 *    raakte nooit opgeslagen (controle-ronde 27-08, bevinding 8). Afwijzen
 *    zet de rijen terug;
 *  - de planner verwerkte de ruil al in de Excel, of een andere doorgevoerde
 *    ruil zette de dienst bij de collega. Dan is er niets terug te zetten:
 *    terugdraaien zou de Excel tegenspreken (01-10).
 *
 * Het bord onderscheidt ze, been per been (`bordToontRuilAl`): alleen een been
 * dat het bord NIET zelf zo toont gaat terug. Toont het bord geen enkel been,
 * dan is dit de halve doorvoer van vroeger, met dezelfde logtekst.
 */
export const draaiHalveDoorvoerTerug = async (swap: any, vooraf: { swaps: any[]; vast?: BordVast }): Promise<{ carry: string; beweging: PlanningBeweging | null }> => {
  const opBord = await bordToontRuilAl(swap, vooraf);
  if (!opBord.aangeboden && opBord.terug !== true) {
    const r = await revertSwapFromPlanning(swap);
    return { carry: describeSwapCarry(swap, r, "teruggedraaid", await bordBenenVan(swap, r)), beweging: bewegingVan("teruggedraaid", r) };
  }
  const dienst = `dienst ${swap.shiftLine} op ${DAG_DMJ(swap.shiftDate)}`;
  const terugruil = `terugruil ${swap.returnCode} op ${DAG_DMJ(swap.returnDate)}`;
  const blijft = [opBord.aangeboden ? dienst : "", opBord.terug === true ? terugruil : ""].filter(Boolean).join(" en ");
  const benen: SwapBenen = { aangeboden: !opBord.aangeboden, terug: opBord.terug === false };
  if (!benen.aangeboden && !benen.terug) {
    return { carry: `Planning niet teruggedraaid: de maandplanning (de Excel of een andere doorgevoerde ruil) toont ${blijft} zelf al zo.`, beweging: null };
  }
  const r = await revertSwapFromPlanning(swap, benen);
  const terug = benen.aangeboden ? `${dienst}: ${r?.offeredMoved ?? 0} rij(en) teruggedraaid` : `${terugruil}: ${r?.returnMoved ?? 0} rij(en) teruggedraaid`;
  return {
    carry: `Planning teruggedraaid: ${terug}. Niet teruggedraaid: ${blijft}, de maandplanning (de Excel of een andere doorgevoerde ruil) toont dat zelf al zo.`,
    beweging: bewegingVan("teruggedraaid", r),
  };
};
