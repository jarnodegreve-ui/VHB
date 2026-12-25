import { toPublicSwap } from "../../helpers.js";
import { IN_FILTER_MAX, inStukken } from "../activiteit.js";
import { paginatedFetch, requireDb } from "../basis.js";
import { getPlanningGrens } from "../planning.js";
import { OPEN_RUIL_STATUSSEN } from "../../../../shared/ruilVenster.js";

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
