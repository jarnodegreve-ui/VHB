import type { RuilPlanningStand } from "./meldingTeksten.js";
import type { SwapBenen } from "./storage.js";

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
