import type { CodeOpdracht, ShiftRecord, SwapRecord } from "../../types.js";
import { toLookupToken } from "../../helpers.js";
import { requireDb } from "../basis.js";

// --- Planning-doorvoer van goedgekeurde ruilen -------------------------------
//
// Een goedgekeurde ruil/overname wordt direct in de planning doorgevoerd:
// de aangeboden dienst verhuist naar de collega en (bij een 1-op-1 ruil met
// een dienst als tegenprestatie) de terugdienst naar de aanvrager. De sleutel
// is (datum, dienstnummer, chauffeur) — bewust NIET de planning-rij-id, want
// die wordt bij elke heropbouw opnieuw gevormd. Annuleren draait de wissel
// om; de heropbouw past goedgekeurde ruilen opnieuw toe via de pure functie.

export type SwapCarryFields = Pick<SwapRecord, 'requesterId' | 'targetDriverId' | 'swapType' | 'returnDate' | 'returnCode' | 'shiftDate' | 'shiftLine'>;

/** Heeft deze ruil een dienst als tegenprestatie (1-op-1, geen vrije dag)? */
export const swapHasReturnShift = (swap: SwapCarryFields) =>
  swap.swapType !== 'overname' &&
  !!swap.returnDate &&
  !!swap.returnCode &&
  String(swap.returnCode).toLowerCase() !== 'vrij';

/** Raakt deze ruil een kalenderdag binnen [van, tot]? Beide benen tellen:
 *  bij een 1-op-1-ruil kan de aangeboden dienst vóór het bereik liggen en
 *  de terugdienst erin (maandoverschrijdende ruil). De heropbouw-replay
 *  filterde alleen op shiftDate, waardoor het terugbeen bij een
 *  periode-import stil op de collega terugviel terwijl de maandplanning-
 *  overlay hem bij de aanvrager toonde (controle-ronde 27-08, bevinding 7).
 *  Zonder shiftDate (legacy-ruil) blijft hij relevant — de replay telt hem
 *  dan als niet-toepasbaar, zoals voorheen. */
export const swapRaaktBereik = (swap: SwapCarryFields, bereik: { van: string; tot: string }): boolean => {
  const aangeboden = String(swap.shiftDate ?? '');
  if (!aangeboden || (aangeboden >= bereik.van && aangeboden <= bereik.tot)) return true;
  if (!swapHasReturnShift(swap)) return false;
  const terug = String(swap.returnDate);
  return terug >= bereik.van && terug <= bereik.tot;
};

/**
 * Pure variant voor de heropbouw: past goedgekeurde ruilen toe op een
 * in-memory rijenset (muteert de rijen in place, volgorde van `swaps` =
 * toepassingsvolgorde; roep aan met decidedAt-oplopend zodat een latere
 * ruil op het resultaat van een eerdere werkt). Geeft naast de tellingen
 * de ruilen terug die na afloop met de rijen in tegenspraak zijn
 * (`nietToepasbaar`, met bij wie de dienst dan wél staat), zodat import en
 * heropbouw ze bij naam kunnen melden (06-11).
 */
export type RuilReplayMismatch<T> = {
  ruil: T;
  /** Welk been in het eindbeeld bij de verkeerde persoon staat. */
  been: 'aangeboden' | 'terug';
  /** Wie de dienst die dag in de rijen wél heeft (id's, ontdubbeld); leeg = niemand. */
  dienstBij: string[];
};

export const applySwapsToPlanningRows = <T extends SwapCarryFields>(
  rows: Array<Pick<ShiftRecord, 'date' | 'line' | 'driverId'> & { id?: string }>,
  swaps: T[],
  /** Toets "is dit een code-dienst?" (api/_lib/codeDienst.ts). Zonder toets
   *  telt een ruil zonder rijen als overgeslagen, zoals voorheen. */
  isCodeDienst?: (line: unknown, date: string) => boolean,
  /** Bij de import alleen de werkelijk verplaatste delen volgen, ook bij doorgeven. */
  bijVerplaatsing?: (regelId: string, ruil: T, van: string, naar: string, dienst: string) => void,
  /** Nieuwe matrix, inclusief dagen met enkel codes. Verplaats alleen
   * expliciet afgesproken opdrachten. De ontvanger geeft bij een overname
   * nooit vanzelf zijn eigen opdracht af. */
  codeStand?: { opdrachten: CodeOpdracht[]; dagen: ReadonlySet<string> },
): { applied: number; skipped: number; alVerwerkt: number; opBord: number; nietToepasbaar: Array<RuilReplayMismatch<T>> } => {
  let applied = 0;
  let skipped = 0;
  // Een ruil van code-diensten (schoolrit, bureau, garage) heeft geen rijen om
  // te verhuizen: het bord legt hem erover. Apart geteld, om dezelfde reden
  // als alVerwerkt hieronder.
  let opBord = 0;
  // De planner had de ruil al in de Excel verwerkt (voorlopig de werkwijze,
  // Jarno 12-09): de dienst staat vers op de ontvanger, er valt niets te
  // verhuizen. Apart geteld, zodat het importlogje dit niet als "niet
  // toepasbaar" meldt — dat woord hoort een échte mismatch te betekenen
  // (dienst intussen handmatig verlegd).
  let alVerwerkt = 0;
  // Elk been van elke ruil, in replayvolgorde, met of de dienst bij gever of
  // ontvanger gevonden werd. Na de lus getoetst op het eindbeeld (06-11).
  const benen: Array<{ ruil: T; been: 'aangeboden' | 'terug'; date: string; line: string; houder: string; volgnr: number; gevonden: boolean }> = [];
  // De uren volgen de bestaande letterlijke vergelijking. Codediensten
  // gebruiken dezelfde naamvergelijking als het bord.
  const codesVan = (date: string, line: string) => {
    const token = toLookupToken(line);
    return codeStand?.opdrachten.filter(c => c.date === date && toLookupToken(c.line) === token) ?? [];
  };
  swaps.forEach((swap, volgnr) => {
    const target = String(swap.targetDriverId ?? '');
    if (!swap.shiftDate || !swap.shiftLine || !target) {
      // Legacy-ruil van vóór de shift_info-migratie (of backfill vond de rij
      // niet meer): niet toepasbaar, telt als overgeslagen.
      skipped++;
      return;
    }
    let touched = false;
    let alBijOntvanger = false;
    const verhuis = (date: string, line: string, van: string, naar: string) => {
      let gevonden = false;
      if (codeStand && isCodeDienst?.(line, date)) {
        for (const code of codesVan(date, line)) {
          if (code.driverId === van) {
            code.driverId = naar;
            bijVerplaatsing?.(code.sleutel, swap, van, naar, code.line);
            gevonden = true;
          } else if (code.driverId === naar) gevonden = true;
        }
        return gevonden;
      }
      for (const row of rows) {
        if (row.date !== date || String(row.line) !== line) continue;
        if (String(row.driverId) === van) {
          row.driverId = naar;
          if (row.id) bijVerplaatsing?.(row.id, swap, van, naar, line);
          touched = true;
          gevonden = true;
        } else if (String(row.driverId) === naar) {
          alBijOntvanger = true;
          gevonden = true;
        }
      }
      return gevonden;
    };
    const vanaf = benen.length;
    const aangeboden = verhuis(swap.shiftDate, String(swap.shiftLine), String(swap.requesterId), target);
    benen.push({ ruil: swap, been: 'aangeboden', date: String(swap.shiftDate), line: String(swap.shiftLine), houder: target, volgnr, gevonden: aangeboden });
    if (swapHasReturnShift(swap)) {
      const terug = verhuis(String(swap.returnDate), String(swap.returnCode), target, String(swap.requesterId));
      benen.push({ ruil: swap, been: 'terug', date: String(swap.returnDate), line: String(swap.returnCode), houder: String(swap.requesterId), volgnr, gevonden: terug });
    }
    if (touched) applied++;
    else if (alBijOntvanger) alVerwerkt++;
    else {
      // Bij een deelimport kan alleen de terugdag in de matrix zitten.
      const binnen = benen.slice(vanaf).filter(b => !codeStand || codeStand.dagen.has(b.date));
      if (binnen.length && binnen.every(b => isCodeDienst?.(b.line, b.date) && (!codeStand || b.gevonden))) opBord++;
      else skipped++;
    }
  });
  // Welke benen spreken ná deze opbouw de ruil tegen? Per been, niet per
  // ruil: bij een 1-op-1 kan het ene been terugkomen en het andere niet, en
  // dan rijdt een derde de dienst terwijl de ruil als doorgevoerd telt.
  // Een been telt alleen als:
  //  - de dienst bij gever noch ontvanger gevonden werd (gevonden = verhuisd
  //    of al bij de ontvanger; dan heeft de houder hem),
  //  - de dag in de selectie voorkomt, ook een dag met alleen codes
  //    (zonder matrix is alleen de aanwezigheid van rijen bekend),
  //  - geen latere ruil dezelfde dienst op dezelfde dag raakt (een ketting
  //    A→B, daarna B→C of C→B: de laatste schakel beslist),
  //  - en de houder de dienst in het eindbeeld niet heeft.
  const geselecteerd = codeStand?.dagen ?? new Set(rows.map((r) => String(r.date ?? '')));
  const bijWie = (date: string, line: string) =>
    [...new Set(rows.filter((r) => r.date === date && String(r.line) === line).map((r) => String(r.driverId)))];
  const nietToepasbaar: Array<RuilReplayMismatch<T>> = [];
  for (const b of benen) {
    if (b.gevonden || !geselecteerd.has(b.date)) continue;
    const code = isCodeDienst?.(b.line, b.date);
    if (code && !codeStand) continue;
    if (benen.some(o => o.volgnr > b.volgnr && o.date === b.date &&
      (code ? toLookupToken(o.line) === toLookupToken(b.line) : o.line === b.line))) continue;
    const dienstBij = code
      ? [...new Set(codesVan(b.date, b.line).map(c => c.driverId))]
      : bijWie(b.date, b.line);
    if (dienstBij.includes(b.houder)) continue;
    nietToepasbaar.push({ ruil: b.ruil, been: b.been, dienstBij });
  }
  return { applied, skipped, alVerwerkt, opBord, nietToepasbaar };
};

/**
 * Voert één richting van de wissel uit in de database. Geeft het aantal
 * geraakte rijen terug zodat de route kan waarschuwen (0 = de dienst staat
 * niet (meer) zo in de planning — bv. handmatig al aangepast).
 */
const movePlanningRows = async (date: string, line: string, fromDriverId: string, toDriverId: string): Promise<number> => {
  const client = requireDb();
  const { data, error } = await client
    .from('planning')
    .update({ driverId: toDriverId })
    .eq('date', date)
    .eq('line', line)
    .eq('driverId', fromDriverId)
    .select('id');
  if (error) throw error;
  return (data ?? []).length;
};

export type SwapCarryResult = {
  offeredMoved: number;
  returnMoved: number | null; // null = geen dienst-tegenprestatie (overname of vrije dag)
};

/** De benen van een ruil: de aangeboden dienst en, bij een 1-op-1 met een
 *  dienst als tegenprestatie, de terugdienst. */
export type SwapBenen = { aangeboden: boolean; terug: boolean };

/** Goedgekeurde ruil doorvoeren in de planning. `benen`: alleen die benen
 *  (01-10, om precies terug te zetten wat een verloren beslissing verplaatste);
 *  een overgeslagen been telt als 0 verplaatste rijen. Zonder = beide. */
export const applySwapToPlanning = async (swap: SwapCarryFields, benen?: SwapBenen): Promise<SwapCarryResult | null> => {
  const target = String(swap.targetDriverId ?? '');
  if (!swap.shiftDate || !swap.shiftLine || !target) return null;
  const offeredMoved = benen && !benen.aangeboden
    ? 0
    : await movePlanningRows(swap.shiftDate, String(swap.shiftLine), String(swap.requesterId), target);
  let returnMoved: number | null = null;
  if (swapHasReturnShift(swap)) {
    returnMoved = benen && !benen.terug
      ? 0
      : await movePlanningRows(String(swap.returnDate), String(swap.returnCode), target, String(swap.requesterId));
  }
  return { offeredMoved, returnMoved };
};

/** Geannuleerde (eerder goedgekeurde) ruil terugdraaien in de planning.
 *  `benen`: zie applySwapToPlanning. */
export const revertSwapFromPlanning = async (swap: SwapCarryFields, benen?: SwapBenen): Promise<SwapCarryResult | null> => {
  const target = String(swap.targetDriverId ?? '');
  if (!swap.shiftDate || !swap.shiftLine || !target) return null;
  const offeredMoved = benen && !benen.aangeboden
    ? 0
    : await movePlanningRows(swap.shiftDate, String(swap.shiftLine), target, String(swap.requesterId));
  let returnMoved: number | null = null;
  if (swapHasReturnShift(swap)) {
    returnMoved = benen && !benen.terug
      ? 0
      : await movePlanningRows(String(swap.returnDate), String(swap.returnCode), String(swap.requesterId), target);
  }
  return { offeredMoved, returnMoved };
};

/** Staat de wissel van deze ruil al in de planning? 'doorgevoerd' = de
 *  aangeboden dienst staat bij de collega (en de eventuele terugdienst bij
 *  de aanvrager), 'niet_doorgevoerd' = nog bij de aanvrager, 'deels' = een deel
 *  bij de aanvrager en een deel bij de collega, 'onbekend' = verlegd/verdwenen
 *  of geen dienst-info. Hiermee wordt goedkeuren
 *  idempotent en kan afwijzen een halve doorvoer (planning al gewisseld,
 *  status nooit opgeslagen) terugdraaien — controle-ronde 27-08, bevinding 8. */
export const swapToestandInPlanning = async (swap: SwapCarryFields): Promise<'doorgevoerd' | 'niet_doorgevoerd' | 'deels' | 'onbekend'> => {
  const target = String(swap.targetDriverId ?? '');
  const requester = String(swap.requesterId);
  if (!swap.shiftDate || !swap.shiftLine || !target) return 'onbekend';
  const client = requireDb();
  const { data, error } = await client.from('planning').select('driverId').eq('date', swap.shiftDate).eq('line', String(swap.shiftLine));
  if (error) throw error;
  const chauffeurs = new Set((data ?? []).map((r: any) => String(r.driverId)));
  if (chauffeurs.has(requester)) return chauffeurs.has(target) ? 'deels' : 'niet_doorgevoerd';
  if (!chauffeurs.has(target)) return 'onbekend';
  if (!swapHasReturnShift(swap)) return 'doorgevoerd';
  const { data: terug, error: terugError } = await client.from('planning').select('driverId').eq('date', String(swap.returnDate)).eq('line', String(swap.returnCode));
  if (terugError) throw terugError;
  return (terug ?? []).some((r: any) => String(r.driverId) === requester) ? 'doorgevoerd' : 'onbekend';
};
