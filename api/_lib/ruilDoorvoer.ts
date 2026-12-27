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
import { DAG_DMJ, isHandmatigeWissel } from "./helpers.js";
import type { RuilPlanningStand } from "./meldingTeksten.js";
import { AANGEBODEN_WEG, blijftDoor, bordToontAl, doorvoerVan, halfVerhuisd, helemaalBij, isHalfDoorgevoerd, leesBenen, metVersRooster, naTerugdraaien, onvolledigFout, tijdensGoedkeurenFout, type Been, type RuilBenen } from "./ruilBenen.js";
import { describeSwapCarry, dubbeleDienstInRijen, dubbeleInplanningFout, ruilAfwezigheidsFout, staleApprovalError } from "./ruilRegels.js";
import { applySwapToPlanning, getSwapsByIds, logActivity, revertSwapFromPlanning, swapHasReturnShift, type SwapBenen, type SwapCarryResult, type swapToestandInPlanning } from "./storage.js";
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
 * Kan deze goedkeuring nog? De controles vóór er iets verhuist, voor beide
 * adressen dezelfde: de aanvrager heeft de dienst nog, niemand van de twee is
 * afwezig, niemand houdt twee diensten over, en elke dienst staat volledig bij
 * wie hem geeft (ruilBenen.ts). `benen` gaat mee naar `voerRuilDoor`; null = een
 * oude ruil zonder dienst-info.
 *
 * `alInRooster`: het rooster toont de wissel al (`swapToestandInPlanning`). Dan
 * verhuist er niets meer, en telt alleen of hij er ook volledig staat.
 *
 * Bleef een eerdere goedkeuring halverwege steken, dan staat de aangeboden
 * dienst al bij de collega. De controle op de aanvrager zou dat voor altijd
 * weigeren en vervalt dan.
 */
export const doorvoerControle = async (swap: any, alInRooster: boolean, vooraf: { swaps: any[]; vast?: BordVast; aanvraag?: any }): Promise<{ fout: string } | { benen: RuilBenen | null }> => {
  if (alInRooster) {
    const dubbel = await dubbeleDienstInRijen(swap);
    if (dubbel) return { fout: dubbel };
    const benen = await leesBenen(swap, vooraf);
    const onvolledig = benen && onvolledigFout(benen);
    return onvolledig ? { fout: onvolledig } : { benen };
  }
  const benen = await leesBenen(swap, vooraf);
  const stale = benen && isHalfDoorgevoerd(benen) ? null : await staleApprovalError(vooraf.aanvraag ?? swap, vooraf.swaps);
  if (stale) return { fout: stale };
  // Tussen indienen en goedkeuren kan iemand ziek gemeld zijn, en de collega
  // kan intussen een dienst gekregen hebben.
  const mens = await ruilAfwezigheidsFout(swap) ?? await dubbeleInplanningFout(swap, { swaps: vooraf.swaps, standen: benen?.standen });
  if (mens) return { fout: mens };
  // Een beheerder die in dezelfde beslissing een andere wissel opslaat: dan
  // kijkt `voerRuilDoor` die na, vóór er iets verhuist.
  if (vooraf.aanvraag && !zelfdeWisselInPlanning(swap, vooraf.aanvraag)) return { benen: null };
  const plan = benen && doorvoerVan(benen);
  return plan && "fout" in plan ? plan : { benen };
};

/** Wat een beslissing in de planning deed: `carry` voor het logboek, `beweging`
 *  om het recht te zetten, `planning` voor de tekst van de melding. */
export type Doorvoer = { carry?: string; beweging: PlanningBeweging | null; planning: RuilPlanningStand | null };

/** Een goedkeuring van een ruil die het rooster al helemaal toont. */
export const STOND_AL_IN_PLANNING: Doorvoer = {
  carry: "wissel stond al in de planning (herstel na een eerdere halve doorvoer)",
  beweging: null,
  planning: { richting: "doorgevoerd", benen: { aangeboden: true, terug: true } },
};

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
 * Een been dat al bij de ontvanger staat wordt niet meer verplaatst. Verdwijnt
 * een dienst tussen de controle en de verplaatsing, dan is de ruil niet
 * goedgekeurd: stond er al iets bij de collega, dan zegt de fout dat, en maakt
 * een nieuwe poging het af of zet afwijzen het terug (`isHalfDoorgevoerd`).
 */
export const voerRuilDoor = async (swap: any, benen: RuilBenen | null): Promise<{ fout: RuilFout } | Doorvoer> => {
  const aangeboden = () => applySwapToPlanning(swap, { aangeboden: true, terug: false });
  // Oude ruil zonder dienst-info: er verhuist niets, zoals voorheen.
  if (!benen) return { carry: describeSwapCarry(swap, await aangeboden(), "doorgevoerd"), beweging: null, planning: null };
  const plan = doorvoerVan(benen);
  const weigering = (error: string) => ({ fout: { status: 409, error } });
  if ("fout" in plan) return weigering(plan.fout);
  const { aangeboden: a, terug: t } = benen;
  // Zoveel rijen als verwacht, of een gelijktijdige beslissing zette ze er net al.
  const verhuisd = async (b: Been, aantal: number) => b.code || aantal === b.bij.length || helemaalBij((await metVersRooster(b)).bij, b.ontvanger);
  const r: SwapCarryResult = { offeredMoved: 0, returnMoved: t ? 0 : null };
  if (plan.doen.aangeboden) {
    r.offeredMoved = (await aangeboden())?.offeredMoved ?? 0;
    if (r.offeredMoved === 0) return weigering(AANGEBODEN_WEG);
    if (!(await verhuisd(a, r.offeredMoved))) return weigering(tijdensGoedkeurenFout(benen, a));
  }
  if (t && plan.doen.terug) {
    r.returnMoved = (await applySwapToPlanning(swap, { aangeboden: false, terug: true }))?.returnMoved ?? 0;
    if (!(await verhuisd(t, r.returnMoved))) return weigering(tijdensGoedkeurenFout(benen, t));
  }
  return {
    carry: describeSwapCarry(swap, r, "doorgevoerd", { aangeboden: a.code, terug: !!t?.code }, {
      aangeboden: "stond al bij de collega (een eerdere goedkeuring bleef halverwege steken)",
      terug: "stond al bij de aanvrager",
    }),
    beweging: bewegingVan("doorgevoerd", r),
    planning: { richting: "doorgevoerd", benen: { aangeboden: !a.code, terug: !!t && !t.code } },
  };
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
 * in de planning de wissel al (deels) tonen. Hetzelfde beeld heeft twee
 * oorzaken:
 *
 *  - een halve doorvoer: de rijen verhuisden bij een goedkeuring, de status
 *    raakte nooit opgeslagen (controle-ronde 27-08, bevinding 8), of alleen het
 *    eerste been verhuisde. Afwijzen zet de rijen terug;
 *  - de planner verwerkte de ruil al in de Excel, of een andere doorgevoerde
 *    ruil zette de dienst bij de collega. Dan is er niets terug te zetten:
 *    terugdraaien zou de Excel tegenspreken (01-10).
 *
 * Het bord onderscheidt ze, been per been. Toont het rooster de hele wissel,
 * dan gaat alleen een been terug dat het bord NIET zelf zo toont; toont het
 * bord geen enkel been, dan is dit de halve doorvoer van vroeger. Toont het
 * rooster maar een deel, dan gaat alleen terug wat het bord nog bij de gever
 * toont (`halfVerhuisd`).
 *
 * `toestand` is wat het rooster toont (`swapToestandInPlanning`). Staat er niets
 * bij de collega, dan leest een overname het bord niet; een 1-op-1 wel, want
 * een afwijzing kan zelf halverwege gestopt zijn. Staat er een deel ('deels'),
 * dan gaat dat deel terug als het bord het nog bij de gever toont, ook als de
 * rest intussen weer bij de gever staat.
 */
export const draaiHalveDoorvoerTerug = async (
  swap: any,
  toestand: Awaited<ReturnType<typeof swapToestandInPlanning>>,
  vooraf: { swaps: any[]; laadVast?: () => Promise<BordVast> },
): Promise<Doorvoer> => {
  const niets: Doorvoer = { beweging: null, planning: null };
  if (toestand === "niet_doorgevoerd" && !swapHasReturnShift(swap)) return niets;
  const benen = await leesBenen(swap, { swaps: vooraf.swaps, vast: await vooraf.laadVast?.() });
  if (!benen) return niets;
  const dienst = `dienst ${swap.shiftLine} op ${DAG_DMJ(swap.shiftDate)}`;
  const terugruil = `terugruil ${swap.returnCode} op ${DAG_DMJ(swap.returnDate)}`;
  const zet = async (gaan: SwapBenen, tekst: (r: SwapCarryResult | null, gedaan: string) => Promise<string> | string): Promise<Doorvoer> => {
    const r = await revertSwapFromPlanning(swap, gaan);
    const gedaan = [
      gaan.aangeboden ? `${dienst}: ${r?.offeredMoved ?? 0} rij(en) teruggedraaid` : "",
      gaan.terug ? `${terugruil}: ${r?.returnMoved ?? 0} rij(en) teruggedraaid` : "",
    ].filter(Boolean).join("; ");
    const beweging = bewegingVan("teruggedraaid", r);
    return { carry: await tekst(r, gedaan), beweging, planning: beweging };
  };
  if (toestand !== "doorgevoerd") {
    const half = halfVerhuisd(benen);
    return half.aangeboden || half.terug ? zet(half, (_r, gedaan) => `Planning teruggedraaid na een halve goedkeuring: ${gedaan}.`) : niets;
  }
  const blijft = bordToontAl(benen);
  const gaan: SwapBenen = { aangeboden: !blijft.aangeboden, terug: !!benen.terug && !blijft.terug };
  if (!blijft.aangeboden && !blijft.terug) return zet(gaan, async (r) => describeSwapCarry(swap, r, "teruggedraaid", await bordBenenVan(swap, r)));
  const staatZo = [blijft.aangeboden ? dienst : "", blijft.terug ? terugruil : ""].filter(Boolean).join(" en ");
  if (!gaan.aangeboden && !gaan.terug) return { ...niets, carry: `Planning niet teruggedraaid: de maandplanning (de Excel of een andere doorgevoerde ruil) toont ${staatZo} zelf al zo.` };
  return zet(gaan, (_r, gedaan) => `Planning teruggedraaid: ${gedaan}. Niet teruggedraaid: ${staatZo}, de maandplanning (de Excel of een andere doorgevoerde ruil) toont dat zelf al zo.`);
};

/** Zo lang blijft een melding staan die de planner moet nakijken. */
const NAKIJKEN_MS = 20_000;

/** Wat de planner leest na het terugdraaien van een goedgekeurde ruil. */
export type RuilMelding = { melding: string; duurMs?: number };

/**
 * De planning annuleert een goedgekeurde ruil of wijst ze af: de diensten gaan
 * terug naar wie ze gaf. Dat gaat altijd door (keuze van de planning), maar het
 * antwoord en het logboek zeggen wat er echt gebeurde, en wat er nog na te
 * kijken is als de Maandplanning iets anders toont dan het rooster.
 *
 * De Maandplanning wordt daarvoor bekeken zonder deze ruil. Heeft de ontvanger
 * een dienst ook door een andere ruil, dan blijft die bij hem. Mislukt dat
 * lezen, dan gaat het terugdraaien door zoals altijd en zegt de melding dat
 * er niets vergeleken is.
 */
export const draaiRuilTerug = async (
  swap: any,
  status: string,
  vooraf: { swaps: any[]; laadVast?: () => Promise<BordVast> },
): Promise<Doorvoer & RuilMelding> => {
  const kop = isHandmatigeWissel(swap) ? "Wissel teruggedraaid." : status === "cancelled" ? "Dienstruil geannuleerd." : "Dienstruil afgewezen.";
  const andere = vooraf.swaps.filter((s) => String(s.id) !== String(swap.id));
  let benen: RuilBenen | null | undefined;
  try {
    benen = await leesBenen(swap, { swaps: andere, vast: await vooraf.laadVast?.() });
  } catch (err) {
    console.error(`Dienstruil ${String(swap.id)}: vergelijken met de Maandplanning mislukte, het terugdraaien gaat door.`, err);
  }
  const { aangeboden: a, terug: t } = benen ?? {};
  const r = await revertSwapFromPlanning(swap, { aangeboden: !a || !blijftDoor(a), terug: !t || !blijftDoor(t) });
  const beweging = bewegingVan("teruggedraaid", r);
  const klaar = (carry: string, melding: string, nakijken: string[]) => ({
    carry: [carry, ...nakijken].join(" "),
    beweging,
    planning: beweging,
    melding: `${kop} ${melding}`,
    ...(nakijken.length ? { duurMs: NAKIJKEN_MS } : {}),
  });

  if (!r) {
    const zin = "De planning is niet aangepast, want deze oude ruil noemt geen dienst. Pas ze zelf aan.";
    return { ...klaar(describeSwapCarry(swap, r, "teruggedraaid"), zin, []), duurMs: NAKIJKEN_MS };
  }
  if (!benen || !a) {
    const dagen = [...new Set([swap.shiftDate, ...(r.returnMoved === null ? [] : [swap.returnDate])])].map((d) => DAG_DMJ(String(d))).join(" en ");
    const verhuisd = [r.offeredMoved, r.returnMoved].filter((n) => n !== null).map((n) => Number(n) > 0);
    const rooster = verhuisd.every(Boolean) ? "Het rooster is teruggezet." : verhuisd.some(Boolean) ? "Het rooster is maar voor een deel teruggezet." : "In het rooster viel niets terug te zetten.";
    const zin = `Vergelijken met de Maandplanning lukte niet, kijk ${dagen} zelf na.`;
    return klaar(describeSwapCarry(swap, r, "teruggedraaid", undefined, { aangeboden: "niets teruggezet", terug: "niets teruggezet" }), `${rooster} ${zin}`, [zin]);
  }
  const stappen = [naTerugdraaien(a, r.offeredMoved, benen.users, andere), ...(t ? [naTerugdraaien(t, r.returnMoved ?? 0, benen.users, andere)] : [])];
  const zonderBord = [...new Set([a, ...(t ? [t] : [])].filter((b) => b.zonderBord).map((b) => DAG_DMJ(b.dag)))];
  const nietVergeleken = zonderBord.length ? [`De Maandplanning toont ${zonderBord.join(" en ")} niet, dus vergelijken kon niet.`] : [];
  const uitleg = (b: Been) => (helemaalBij(b.bij, b.gever) ? "stond al terug" : "niets teruggezet");
  return klaar(
    describeSwapCarry(swap, r, "teruggedraaid", { aangeboden: a.code, terug: !!t?.code }, { aangeboden: uitleg(a), terug: t ? uitleg(t) : undefined }),
    [...stappen.flatMap((x) => [...x.gewoon, ...x.let]), ...nietVergeleken].join(" "),
    [...stappen.flatMap((x) => x.let), ...nietVergeleken],
  );
};
