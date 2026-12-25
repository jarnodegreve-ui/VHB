import { hoortBijSessie, type AanwezigheidLocatie } from "../../aanwezigheid.js";
import { paginatedFetch, requireDb } from "../basis.js";
import { isMissingColumnError } from "../fouten.js";

// --- Aanwezigheid (wie was wanneer actief op het portaal) ---

/** Eén aaneengesloten periode waarin iemand het portaal in de voorgrond had. */
export type AanwezigheidSessie = {
  userId: string;
  rol: string | null;
  /** ISO-tijdstip waarop deze sessie begon. */
  van: string;
  /** ISO-tijdstip van het laatste teken van leven in deze sessie. */
  tot: string;
  /** Plaats van aanmelden (2026-09-20_user_presence_locatie.sql), afgeleid
   *  van het IP-adres; null = onbekend (lokaal, oude rij, migratie mist). */
  land: string | null;
  regio: string | null;
  stad: string | null;
  /** false = de rij heeft de plaatskolommen niet: de migratie moet nog. */
  locatieBekend: boolean;
};

const tekstOfNull = (w: unknown): string | null => (typeof w === 'string' && w.trim() ? w : null);

const toPublicAanwezigheid = (row: Record<string, unknown>): AanwezigheidSessie => ({
  userId: String(row.user_id ?? ''),
  rol: (row.role as string | null) ?? null,
  van: String(row.started_at ?? ''),
  tot: String(row.last_seen_at ?? ''),
  land: tekstOfNull(row.land),
  regio: tekstOfNull(row.regio),
  stad: tekstOfNull(row.stad),
  // select('*') levert de sleutel alleen wanneer de kolom bestaat.
  locatieBekend: 'land' in row,
});

// Per warme lambda onthouden dat de plaatskolommen ontbreken (zelfde patroon
// als clientErrorsUitgebreid), maar met een
// houdbaarheid: een instantie kan uren warm blijven, en Jarno draait de
// migratie wanneer het hem past. Na dit venster probeert ze het opnieuw, zodat
// de plaats vanzelf begint te lopen zonder nieuwe deploy. Kost in de tussentijd
// één mislukte schrijfactie per instantie per venster.
const LOCATIE_HERKANS_MS = 10 * 60 * 1000;
let presenceLocatieMistSinds: number | null = null;

/** Alleen voor tests: de onthouden kolomstand vergeten. */
export const vergeetPresenceLocatie = () => { presenceLocatieMistSinds = null; };

/**
 * Eén schrijfactie op user_presence, eerst mét en zo nodig zonder de plaats.
 *
 * De plaats is bijzaak, de aanwezigheid is de waarneming: wát er ook misgaat
 * met de plaatskolommen (migratie nog niet gedraaid, een waarde die de
 * check-constraint weigert), dezelfde schrijfactie gaat meteen opnieuw zonder
 * plaats. Alleen een ontbrekende kolom wordt onthouden; elke andere fout kan
 * aan die ene waarde liggen en mag de volgende poging niet uitschakelen.
 */
const schrijfMetLocatie = async (
  locatie: AanwezigheidLocatie | null | undefined,
  schrijf: (plaats: Record<string, string | null>) => PromiseLike<{ error: unknown }>,
): Promise<void> => {
  const kolommenMissen = presenceLocatieMistSinds !== null && Date.now() - presenceLocatieMistSinds < LOCATIE_HERKANS_MS;
  if (locatie && !kolommenMissen) {
    const { error } = await schrijf({ land: locatie.land, regio: locatie.regio, stad: locatie.stad });
    if (!error) {
      presenceLocatieMistSinds = null;
      return;
    }
    if (isMissingColumnError(error)) presenceLocatieMistSinds = Date.now();
  }
  const { error } = await schrijf({});
  if (error) throw error;
};

/**
 * Teken van leven van één gebruiker vastleggen: de lopende sessie oprekken,
 * of er een nieuwe beginnen als het langer dan SESSIE_GAT_MS stil was.
 *
 * Best-effort en bewust stil: de aanroeper (auth-middleware) doet dit
 * fire-and-forget, dus een mislukking mag nooit een request raken. Ontbreekt
 * de tabel (migratie niet gedraaid), dan gebeurt er simpelweg niets.
 *
 * Twee queries, maar hoogstens één keer per gebruiker per 5 minuten: de rem
 * zit in magSchrijven() vóór deze functie wordt aangeroepen.
 *
 * `locatie` (stad, regio, land uit de Vercel-headers) reist mee op dezelfde
 * schrijfactie. Bestaan de kolommen nog niet, dan valt de schrijfactie stil
 * terug op het gedrag van vóór 20-09; zie schrijfMetLocatie.
 */
export const noteerAanwezigheid = async (
  userId: string,
  rol: string | null,
  opties: { nu?: Date; locatie?: AanwezigheidLocatie | null } = {},
): Promise<void> => {
  const client = requireDb();
  const nu = opties.nu ?? new Date();
  const { locatie } = opties;
  const nuIso = nu.toISOString();
  const { data, error } = await client
    .from('user_presence')
    .select('id, last_seen_at')
    .eq('user_id', String(userId))
    .order('last_seen_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  const jongste = (data ?? [])[0] as { id: string; last_seen_at: string } | undefined;
  if (jongste && hoortBijSessie(jongste.last_seen_at, nu.getTime())) {
    // De plaats gaat mee in dezelfde update: wisselt iemand binnen een sessie
    // van netwerk, dan wint de laatste waarde. Zonder plaats (null) blijft
    // staan wat er stond; een ontbrekende header wist niets.
    await schrijfMetLocatie(locatie, (plaats) => client
      .from('user_presence')
      .update({ last_seen_at: nuIso, role: rol, ...plaats })
      .eq('id', jongste.id));
    return;
  }
  await schrijfMetLocatie(locatie, (plaats) => client
    .from('user_presence')
    .insert({ user_id: String(userId), role: rol, started_at: nuIso, last_seen_at: nuIso, ...plaats }));
};

/**
 * Alle sessies die ná `sinceIso` nog liepen, nieuwste eerst. Gepagineerd om
 * dezelfde reden als het auditlogboek: PostgREST kapt elke select op 1.000
 * rijen, en bij enkele tientallen sessies per dag zit een maand daar dicht bij.
 *
 * Gooit bij een échte fout (een lege lijst is niet te onderscheiden van
 * "niemand was actief"); de route vangt een ontbrekende tabel apart af en
 * meldt dan welke migratie nog moet draaien.
 */
export const getAanwezigheid = async (sinceIso: string, limit = 5000): Promise<AanwezigheidSessie[]> => {
  const client = requireDb();
  const rows = await paginatedFetch<Record<string, unknown>>((from, to) =>
    client
      .from('user_presence')
      .select('*')
      .gte('last_seen_at', sinceIso)
      .order('last_seen_at', { ascending: false })
      .range(from, Math.min(to, limit - 1)),
  limit);
  return rows.map(toPublicAanwezigheid);
};
