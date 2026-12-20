import { isHandmatigeWissel, normalizeSwapType, toLookupToken } from "./helpers.js";
import type { SwapRecord } from "./types.js";

/**
 * Goedgekeurde dienstruilen over het maandbeeld leggen.
 *
 * Het maandbeeld komt uit de Excel-matrix, en die kent de ruilen uit het
 * portaal niet vanzelf. Per afgesproken overdracht zijn er vier situaties:
 *
 * 1. De Excel toont nog de oude eigenaar. De genoemde dienst gaat naar de
 *    ontvanger. Wie daardoor vrij wordt, krijgt een merk (swapAway, swapTo).
 *    Een eigen dienst van de ontvanger blijft bij hem tot hij die zelf
 *    afstaat. De uitzondering voor oude conflicten staat bij historischeKeten.
 * 2. De planner heeft de ruil intussen óók in de Excel verwerkt, voorlopig
 *    de gangbare werkwijze (Jarno 12-09): de ontvanger heeft de dienst al.
 *    Vroeger bleef dan alles staan, dus verdween "geruild met X" bij de
 *    eerstvolgende import en zag de chauffeur een gewone dienst. Nu krijgt
 *    de cel van de ontvanger alleen het merk, zonder wisselen: dubbel
 *    doorvoeren blijft onmogelijk, de aanduiding blijft.
 * 3. Niemand heeft de dienst (intussen handmatig verlegd, of buiten het
 *    bereik): niets doen.
 * 4. De ontvanger staat niet op het bord (uit dienst gegaan na de ruil, of
 *    verwijderd; nr. 48, 05-11): de gever wordt vrij met het weg-merk en
 *    `swapToBuitenBord`, zodat de planner ziet dat niemand op het bord de
 *    dienst rijdt (de rijen staan op de ontvanger). Tot 05-11 werd zo'n ruil
 *    helemaal overgeslagen en bleef de dienst op de gever staan, terwijl de
 *    dekking hem als ingevuld telde. Het spiegelbeeld (gever buiten het bord,
 *    ontvanger erop) is bewust nog niet gebouwd: zo'n ruil wordt nog
 *    overgeslagen, ook het terugbeen van een 1-op-1 met een ontvanger
 *    buiten het bord.
 *
 * Volgorde = beslisvolgorde (decidedAt), zodat kettingen (A→B, daarna B→C)
 * kloppen: de laatste ruil op een cel bepaalt het merk. 'completed' telt
 * mee, een voltooide ruil is gereden zoals gewisseld.
 */
export type OverlayCel = {
  code: string;
  kind: string;
  label: string;
  segments: string[];
  /** Alleen een planningscode voor werk, geen dienst uit de dagversie. */
  codeDienst?: true;
  hiddenService?: string;
  swapId?: string;
  swapManual?: boolean;
  swapFrom?: string;
  /** Deze chauffeur stond de dienst af en is daardoor vrij: de tegenkant van
   *  de wissel. De weergave zet zo'n cel in het rood (Jarno 17-09). */
  swapAway?: boolean;
  /** Naam van de chauffeur die de dienst overnam (alleen bij `swapAway`). */
  swapTo?: string;
  /** De ontvanger staat niet op het bord (uit dienst of verwijderd, nr. 48,
   *  05-11): de dienst is weggegeven, maar niemand op het bord rijdt hem. De
   *  gever is wél vrij, want de planningrijen staan op de ontvanger. */
  swapToBuitenBord?: boolean;
  /** De ruil is afgehandeld ('completed'): de wissel blijft staan, maar
   *  terugdraaien kan niet meer (de state-machine laat geen overgang meer
   *  toe uit een afgehandelde status). */
  swapDone?: boolean;
};

/** cellen[chauffeurId][isoDatum] */
export type OverlayCellen = Record<string, Record<string, OverlayCel>>;

export type OverlayRuil = Pick<
  SwapRecord,
  "id" | "requesterId" | "targetDriverId" | "status" | "decidedAt" | "shiftDate" | "shiftLine" | "returnDate" | "returnCode" | "swapType" | "reason"
>;

export type OverlayUitkomst = {
  /** Cellen gewisseld: de Excel kende de ruil nog niet. */
  gewisseld: number;
  /** Alleen gemarkeerd: de Excel had de ruil al verwerkt. */
  gemarkeerd: number;
  /** Niets gevonden om te wisselen of te markeren. */
  overgeslagen: number;
  /** Gever gemarkeerd als weggeruild naar iemand buiten het bord (uit dienst
   *  of verwijderd): de dienst heeft op het bord geen rijder meer. */
  buitenBord: number;
};

/** De cel van de gever na een wissel als de ontvanger geen dienst had: een
 *  expliciete “vrij”. De code van de ontvanger (ta, bv, tk, opl) is
 *  persoonlijk en verhuist niet mee (Jarno 14-09: een TA moet gewisseld
 *  kunnen worden en de gever wordt dan vrij, niet TA). */
export const VRIJ_CEL: OverlayCel = { code: "vrij", kind: "absence", label: "Geen dienst", segments: [] };

type Stap = {
  date: string;
  van: string;
  naar: string;
  code: string;
  terugOpZelfdeDag?: string;
  merk: { swapId: string; swapManual: boolean; swapDone: boolean; swapFrom: string };
};

type Opties = { dates: Iterable<string>; chauffeurIds: Set<string>; naamVanId: (id: string) => string; vrijCel?: OverlayCel };

function overdrachten(swaps: OverlayRuil[], opts: Opties): Stap[] {
  const dateSet = new Set(opts.dates);
  const stappen: Stap[] = [];
  const doorgevoerd = swaps
    .filter((sw) => sw?.status === "approved" || sw?.status === "completed")
    .sort((a, b) => String(a.decidedAt ?? "").localeCompare(String(b.decidedAt ?? "")));

  for (const sw of doorgevoerd) {
    const van = String(sw.requesterId ?? "");
    const naar = String(sw.targetDriverId ?? "");
    if (!opts.chauffeurIds.has(van)) continue;
    const dienstDag = String(sw.shiftDate ?? "");
    const dienstCode = String(sw.shiftLine ?? "").trim();
    const merk = { swapId: String(sw.id), swapManual: isHandmatigeWissel(sw), swapDone: sw.status === "completed", swapFrom: opts.naamVanId(van) };
    const terugDag = String(sw.returnDate ?? "");
    const terugCode = String(sw.returnCode ?? "").trim();
    // Een dienst van iemand buiten het bord kan hier niet worden opgehaald.
    const heeftTerug = opts.chauffeurIds.has(naar) && normalizeSwapType(sw.swapType) !== "overname"
      && terugDag && terugCode && terugCode.toLowerCase() !== "vrij" && dateSet.has(terugDag);
    if (dienstDag && dienstCode && dateSet.has(dienstDag)) {
      stappen.push({ date: dienstDag, van, naar, code: dienstCode, merk,
        terugOpZelfdeDag: heeftTerug && terugDag === dienstDag ? terugCode : undefined });
    }
    if (heeftTerug) {
      stappen.push({ date: terugDag, van: naar, naar: van, code: terugCode, merk: { ...merk, swapFrom: opts.naamVanId(naar) } });
    }
  }
  return stappen;
}

const sleutel = (date: string, id: string) => date + ":" + id;
type Dagcel = { date: string; id: string; inhoud: OverlayCel[] };

// Het bord heeft één plaats per dag, maar tijdens A → B → C kan B zowel de
// eigen dienst als de doorgestuurde dienst hebben. Bewaar die apart tot de
// laatste stap. Pas daarna komt de uitkomst op het bord.
function bereken(cells: OverlayCellen, stappen: Stap[], opts: Opties, historisch: ReadonlySet<string>) {
  const uit: OverlayUitkomst = { gewisseld: 0, gemarkeerd: 0, overgeslagen: 0, buitenBord: 0 };
  const vrijCel = opts.vrijCel ?? VRIJ_CEL;
  const stand = new Map<string, Dagcel>();
  const opdrachten = (date: string, id: string) => {
    const key = sleutel(date, id);
    let plek = stand.get(key);
    if (!plek) {
      const origineel = cells[id]?.[date];
      plek = { date, id, inhoud: origineel ? [origineel] : [] };
      stand.set(key, plek);
    }
    return plek.inhoud;
  };

  for (const { date, van, naar, code, merk, terugOpZelfdeDag } of stappen) {
    const bron = opdrachten(date, van);
    const doel = opts.chauffeurIds.has(naar) ? opdrachten(date, naar) : undefined;
    const nummer = toLookupToken(code);
    const past = (cel: OverlayCel) => toLookupToken(cel.code) === nummer;
    const index = bron.findIndex(past);
    const wegMerk = { swapId: merk.swapId, swapManual: merk.swapManual, swapDone: merk.swapDone, swapAway: true, swapTo: opts.naamVanId(naar) };
    if (index < 0) {
      // De planner kan de overdracht al in Excel verwerkt hebben.
      const alDaar = doel?.findIndex(past) ?? -1;
      if (!doel || alDaar < 0) { uit.overgeslagen += 1; continue; }
      doel[alDaar] = { ...doel[alDaar], ...merk };
      if (bron[0] && bron[0].kind !== "service") bron[0] = { ...bron[0], ...wegMerk };
      uit.gemarkeerd += 1;
      continue;
    }

    const [dienst] = bron.splice(index, 1);
    if (!doel) {
      if (!bron.length) bron.push({ ...vrijCel, ...merk, ...wegMerk, swapToBuitenBord: true });
      uit.buitenBord += 1;
      continue;
    }

    // Alleen de afgesproken tegenprestatie mag meteen naar de gever.
    // De terugstap zet er vervolgens het merk van de tegenpartij op.
    const eigen = doel[0];
    if (eigen && eigen.kind !== "service") doel.shift();
    else if (eigen && (historisch.has(sleutel(date, van))
      || (terugOpZelfdeDag && toLookupToken(eigen.code) === toLookupToken(terugOpZelfdeDag)))) {
      bron.push(eigen);
      doel.shift();
    }
    doel.push({ ...dienst, ...merk });
    if (!bron.length) bron.push({ ...vrijCel, ...wegMerk });
    uit.gewisseld += 1;
  }
  return { stand, uit };
}

// Oude, blijvend dubbele eindstanden passen niet in één bordcel. Behoud
// alleen voor de betrokken ruilen op die dienstdag de vroegere weergave.
// Een losse keten op dezelfde dag en een andere datum blijven onafhankelijk.
function historischeKeten(stand: Map<string, Dagcel>, stappen: Stap[]) {
  const betrokken = new Set<string>();
  for (const [key, plek] of stand) if (plek.inhoud.length > 1) betrokken.add(key);
  if (!betrokken.size) return betrokken;
  let aantal;
  do {
    aantal = betrokken.size;
    for (const { date, van, naar } of stappen) {
      const a = sleutel(date, van), b = sleutel(date, naar);
      if (!stand.has(b)) continue;
      if (betrokken.has(a)) betrokken.add(b);
      if (betrokken.has(b)) betrokken.add(a);
    }
  } while (betrokken.size > aantal);
  return betrokken;
}

export function legRuilenOverMaandbeeld(cells: OverlayCellen, swaps: OverlayRuil[], opts: Opties): OverlayUitkomst {
  const stappen = overdrachten(swaps, opts);
  let resultaat = bereken(cells, stappen, opts, new Set());
  const historisch = historischeKeten(resultaat.stand, stappen);
  if (historisch.size) resultaat = bereken(cells, stappen, opts, historisch);
  for (const { id, date, inhoud } of resultaat.stand.values()) {
    if (!inhoud.length) continue;
    if (!cells[id]) cells[id] = {};
    cells[id][date] = inhoud[0];
  }
  return resultaat.uit;
}
