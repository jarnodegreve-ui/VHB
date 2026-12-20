import type { CodeOpdracht, ShiftRecord, SwapRecord } from "../types.js";
import { toDatabaseSwap, toLookupToken, toPublicSwap } from "../helpers.js";
import { IN_FILTER_MAX, inStukken, verwijderInStukken } from "./activiteit.js";
import { paginatedFetch, requireDb } from "./basis.js";
import { getPlanningGrens } from "./planning.js";
import { OPEN_RUIL_STATUSSEN } from "../../../shared/ruilVenster.js";

// --- Swaps ---

/** Waarde veilig in een PostgREST `or=(...)`-filter: tussen dubbele
 *  aanhalingstekens, met \\ en " ge-escaped (komma's, punten en haakjes in een
 *  id breken de filtersyntaxis anders). */
const orWaarde = (v: string) => `"${String(v).replace(/[\\"]/g, "\\$&")}"`;

/**
 * `betrokkenUserId`: alleen de wissels waar die gebruiker aanvrager ÓF
 * aangezochte collega is, gefilterd in de query i.p.v. de hele (groeiende)
 * tabel op te halen en in JS te filteren. Kolommen zijn hier lowercase
 * (requesterid/targetdriverid, zie supabase/setup_security.sql); dezelfde
 * voorwaarde als de RLS-policy swaps_read_involved_or_staff.
 */
export const getSwapsData = async (filters?: { betrokkenUserId?: string }) => {
  const client = requireDb();
  const betrokken = filters?.betrokkenUserId ? String(filters.betrokkenUserId) : null;
  const rows = await paginatedFetch((from, to) => {
    let q = client.from('swaps').select('*');
    if (betrokken) q = q.or(`requesterid.eq.${orWaarde(betrokken)},targetdriverid.eq.${orWaarde(betrokken)}`);
    return q.order('id', { ascending: true }).range(from, to);
  });
  return rows.map(toPublicSwap);
};

/** `(pending,accepted,approved)` voor een `in`-filter. */
const OPEN_IN = `(${OPEN_RUIL_STATUSSEN.join(",")})`;

/**
 * Het venster van shared/ruilVenster.ts (15-10) als query: wat open staat, of
 * aangemaakt, beslist of met een dienst of tegenprestatie op of na `grens`.
 * Voor staf is dit de enige maat van het venster: GET /api/swaps, de revisie
 * en POST /api/swaps lezen allemaal deze query, zonder er in JS nog iets over
 * te leggen. Een tweede filter in JS vergelijkt tekst anders dan de database
 * (sortering, een lege kolom) en gaf dan een revisie die nooit meer klopte
 * (tegenlezing 15-10). Kolommen zijn lowercase/snake_case (zie
 * toDatabaseSwap); de datums staan er als ISO-tekst.
 */
export const getSwapsVenster = async (grens: string) => {
  const client = requireDb();
  const g = orWaarde(grens);
  const rows = await paginatedFetch((from, to, telling) => client
    .from('swaps')
    .select('*', telling)
    .or(`status.in.${OPEN_IN},createdat.gte.${g},decidedat.gte.${g},shift_date.gte.${g},return_date.gte.${g}`)
    .order('id', { ascending: true })
    .range(from, to));
  return rows.map(toPublicSwap);
};

export type SwapArchiefFilter = {
  grens: string;
  /** Alleen de aanvragen van deze persoon (Mijn verzoeken). */
  aanvragerId?: string;
  /** Alleen ruilen waar deze persoon aanvrager óf collega is (staf, filter per persoon). */
  persoonId?: string;
  /** Alleen ruilen aangemaakt op of na deze dag (historiek van één jaar). */
  sinds?: string;
};

/** Het archief: precies wat níet in het venster zit, de ontkenning van elk
 *  deel van het venster, met een lege kolom aan de kant van het archief (een
 *  lege status of datum valt in SQL nooit in het venster). Eén `or` met een
 *  geneste `and`, want PostgREST kent per niveau één `or`. */
const archiefQuery = (f: SwapArchiefFilter, kolommen: string, opties?: { count: 'exact'; head?: boolean }) => {
  const g = orWaarde(f.grens);
  const delen = [
    `or(status.is.null,status.not.in.${OPEN_IN})`,
    `or(createdat.is.null,createdat.lt.${g})`,
    `or(decidedat.is.null,decidedat.lt.${g})`,
    `or(shift_date.is.null,shift_date.lt.${g})`,
    `or(return_date.is.null,return_date.lt.${g})`,
  ];
  if (f.persoonId) {
    const p = orWaarde(f.persoonId);
    delen.push(`or(requesterid.eq.${p},targetdriverid.eq.${p})`);
  }
  let q = requireDb()
    .from('swaps')
    .select(kolommen, opties)
    .or(`and(${delen.join(',')})`);
  if (f.aanvragerId) q = q.eq('requesterid', f.aanvragerId);
  if (f.sinds) q = q.gte('createdat', f.sinds);
  return q;
};

/** Eén pagina van het archief, het jongste beslismoment eerst (zoals
 *  `archiefVolgorde`), met het totaal van het hele archief in dezelfde vraag.
 *  Een pagina voorbij het einde (het archief kromp, bv. na een herstel)
 *  weigert PostgREST met 416 (PGRST103); dat is een lege pagina met het
 *  actuele totaal, geen fout, zodat het scherm opnieuw van voren begint. */
export const getSwapsArchief = async (f: SwapArchiefFilter & { vanaf: number; aantal: number }) => {
  const { data, error, count } = await archiefQuery(f, '*', { count: 'exact' })
    .order('decidedat', { ascending: false, nullsFirst: false })
    .order('createdat', { ascending: false })
    .order('id', { ascending: false })
    .range(f.vanaf, f.vanaf + f.aantal - 1);
  if (error && (error as { code?: string }).code === 'PGRST103') {
    const telling = await archiefQuery(f, 'id', { count: 'exact', head: true });
    if (telling.error) throw telling.error;
    return { ruilen: [], totaal: telling.count ?? 0 };
  }
  if (error) throw error;
  return { ruilen: ((data ?? []) as any[]).map(toPublicSwap), totaal: count ?? 0 };
};

/** Alleen de gevraagde wissels — het weekoverzicht heeft er een handvol nodig
 *  en hoefde daarvoor niet de hele tabel te lezen. */
/** De grenzen van de geïmporteerde planning. De maandplanning stopt daarop:
 *  voorbij de planning is er niets te zien en een leeg bord leest als "er
 *  staat niemand ingepland" in plaats van "hier is nog niets geïmporteerd"
 *  (Jarno 18-09). `eerste` = de eerste rij van planning_matrix_rows;
 *  `laatste` = de laatste matrixdag met minstens één dienst, dezelfde dag als
 *  de horizon van het rooster (`getPlanningGrens`, Jarno 22-11: lege dagen en
 *  dagen met alleen afwezigheid op het einde tellen niet). */
export const getPlanningMatrixGrenzen = async (): Promise<{ eerste: string | null; laatste: string | null }> => {
  const client = requireDb();
  const eersteRij = async () => {
    const { data, error } = await client
      .from('planning_matrix_rows')
      .select('source_date')
      .order('source_date', { ascending: true })
      .limit(1);
    if (error) throw error;
    const rij = (data ?? [])[0] as { source_date?: string } | undefined;
    return rij?.source_date ? String(rij.source_date) : null;
  };
  const [eerste, grens] = await Promise.all([eersteRij(), getPlanningGrens()]);
  return { eerste, laatste: grens.laatste };
};

/** De ruilen waarvan de dienst op een dag in [van, tot] valt (ruiloverzicht
 *  per dienstdatum, Jarno 16-10). `shift_date` is tekst jjjj-mm-dd, dus de
 *  tekstvergelijking is de datumvergelijking; een ruil zonder dienstdatum
 *  (alleen van vóór de migratie van 01-08) valt erbuiten. Geen limiet: het
 *  blad is een bewijsstuk en kapt nooit stil af (hoogstens 366 dagen). */
export const getSwapsOpDienstdag = async (van: string, tot: string) => {
  const client = requireDb();
  const rows = await paginatedFetch((from, to) =>
    client.from('swaps').select('*').gte('shift_date', van).lte('shift_date', tot)
      .order('shift_date', { ascending: true }).order('id', { ascending: true }).range(from, to));
  return rows.map(toPublicSwap);
};

export const getSwapsByIds = async (ids: string[]) => {
  const unieke = [...new Set(ids.map((id) => String(id)).filter(Boolean))];
  if (unieke.length === 0) return [];
  const client = requireDb();
  const stukken = await Promise.all(inStukken(unieke, IN_FILTER_MAX).map((deel) =>
    paginatedFetch((from, to) => client.from('swaps').select('*').in('id', deel).range(from, to), deel.length)));
  return stukken.flat().map(toPublicSwap);
};

export const saveSwapsData = async (data: any, idsToDelete: string[] = [], opties: { alleenPending?: boolean } = {}) => {
  const client = requireDb();
  const normalizedData = Array.isArray(data) ? data.map(toPublicSwap) : [];
  if (normalizedData.length > 0) {
    const { error } = await client.from('swaps').upsert(normalizedData.map(toDatabaseSwap));
    if (error) throw error;
  }
  // Intrekkingen: gevalideerd door de handler (zie POST /api/swaps).
  // alleenPending (chauffeur-pad): zelfde race-afdichting als saveLeaveData.
  await verwijderInStukken(client, 'swaps', 'id', idsToDelete.map(String), opties.alleenPending ? (q) => q.eq('status', 'pending') : undefined);
};

/**
 * Statuswissel van één ruil als compare-and-set (01-10): de rij wordt alleen
 * geschreven als ze nog de status heeft die de handler las. `false` = geen rij
 * geraakt, dus iemand anders besliste intussen (of trok de aanvraag in); de
 * rij blijft dan zoals ze is.
 *
 * Tot 01-10 schreven beide ruilroutes de hele rij met een onvoorwaardelijke
 * upsert, ná hun controle op een eerder gelezen momentopname. Twee beslissingen
 * die elkaar kruisten (de chauffeur trekt in terwijl de planner goedkeurt)
 * konden zo eindigen op `cancelled` met een verplaatste dienst.
 *
 * `target_seen_at` schrijft dit pad nooit: die kolom is van `markSwapTargetSeen`,
 * en een bevestiging die net binnenkwam mag niet door de momentopname van een
 * beslissing overschreven worden.
 */
export const schrijfSwapAlsStatus = async (swap: any, verwachteStatus: string): Promise<boolean> => {
  const client = requireDb();
  const { id, target_seen_at: _vanDeOntvanger, ...rij } = toDatabaseSwap(toPublicSwap(swap));
  const { data, error } = await client
    .from('swaps')
    .update(rij)
    .eq('id', id)
    .eq('status', String(verwachteStatus))
    .select('id');
  if (error) throw error;
  return (data ?? []).length > 0;
};

/** Nieuwe ruilen: een insert, geen upsert. Bestaat het id intussen al, dan
 *  gooit de database (23505) in plaats van de bestaande rij te overschrijven. */
export const voegSwapsToe = async (swaps: any[]): Promise<void> => {
  if (swaps.length === 0) return;
  const client = requireDb();
  const { error } = await client.from('swaps').insert(swaps.map(toPublicSwap).map(toDatabaseSwap));
  if (error) throw error;
};

/**
 * Gezien-bevestiging van de ontvangende chauffeur op een doorgevoerde wissel.
 * Directe kolom-update (niet via saveSwapsData): het bevestig-endpoint is de
 * enige schrijver en de array-route behoudt altijd de opgeslagen waarde.
 */
export const markSwapTargetSeen = async (swapId: string, seenAtIso: string): Promise<void> => {
  const client = requireDb();
  const { error } = await client
    .from('swaps')
    .update({ target_seen_at: seenAtIso })
    .eq('id', String(swapId));
  if (error) throw error;
};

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
 *  de aanvrager), 'niet_doorgevoerd' = nog bij de aanvrager, 'onbekend' =
 *  verlegd/verdwenen of geen dienst-info. Hiermee wordt goedkeuren
 *  idempotent en kan afwijzen een halve doorvoer (planning al gewisseld,
 *  status nooit opgeslagen) terugdraaien — controle-ronde 27-08, bevinding 8. */
export const swapToestandInPlanning = async (swap: SwapCarryFields): Promise<'doorgevoerd' | 'niet_doorgevoerd' | 'onbekend'> => {
  const target = String(swap.targetDriverId ?? '');
  const requester = String(swap.requesterId);
  if (!swap.shiftDate || !swap.shiftLine || !target) return 'onbekend';
  const client = requireDb();
  const { data, error } = await client.from('planning').select('driverId').eq('date', swap.shiftDate).eq('line', String(swap.shiftLine));
  if (error) throw error;
  const chauffeurs = new Set((data ?? []).map((r: any) => String(r.driverId)));
  if (chauffeurs.has(requester)) return 'niet_doorgevoerd';
  if (!chauffeurs.has(target)) return 'onbekend';
  if (!swapHasReturnShift(swap)) return 'doorgevoerd';
  const { data: terug, error: terugError } = await client.from('planning').select('driverId').eq('date', String(swap.returnDate)).eq('line', String(swap.returnCode));
  if (terugError) throw terugError;
  return (terug ?? []).some((r: any) => String(r.driverId) === requester) ? 'doorgevoerd' : 'onbekend';
};
