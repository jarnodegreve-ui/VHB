/**
 * Een kleine database in het geheugen, alleen voor de tests: genoeg van de
 * vragen aan Supabase om de opslag van toestellen, updates, leesbevestigingen,
 * aanwezigheid en het logboek zelf te laten draaien. Met wat de echte database
 * erbij doet: hoogstens 1000 rijen per antwoord, een lege waarde past op geen
 * enkel filter, twee tijdstippen vergelijken als moment en niet als tekst, en
 * een dubbele sleutel weigeren, overslaan of overschrijven. Zonder gevraagde
 * volgorde komen de rijen de ene keer van voor naar achter en de andere keer
 * omgekeerd: de echte database belooft dan ook niets.
 *
 * Een kolom die niet bestaat, weigert ze voor de tabellen in KOLOMMEN en voor
 * een tabel waarvan de test de kolommen opgeeft. Verwijzingen tussen tabellen
 * kent ze niet: hier kan een leesbevestiging blijven staan van een update die
 * weg is.
 *
 * Gebruik: `db` van de nagebootste api/_lib/db.js op `toegangDb` zetten, en
 * voor elke test `leegToegang()`. Een vraag die hier niet staat mislukt luid.
 */
type Rij = Record<string, any>;
type Soort = 'lees' | 'nieuw' | 'wijzig' | 'bewaar' | 'bewaar wat nieuw is' | 'verwijder' | 'functie';

/** De grens van PostgREST: meer rijen krijg je alleen per pagina. */
const PER_ANTWOORD = 1000;

/** De sleutel van elke tabel, voor bewaren. */
const SLEUTEL: Record<string, string[]> = {
  user_devices: ['user_id', 'device_token'],
  update_reads: ['update_id', 'user_id'],
};
const sleutelVan = (tabel: string) => SLEUTEL[tabel] ?? ['id'];

/** De kolommen zoals supabase/ ze beschrijft. De eerste twee tabellen hebben geen kolom id. */
const KOLOMMEN: Record<string, string[]> = {
  user_devices: ['user_id', 'device_token', 'name', 'status', 'created_at', 'last_seen_at', 'approved_at', 'approved_by', 'session_id'],
  update_reads: ['update_id', 'user_id', 'read_at'],
  user_presence: ['id', 'user_id', 'role', 'started_at', 'last_seen_at', 'land', 'regio', 'stad'],
  activity_log: ['id', 'created_at', 'actor_name', 'actor_role', 'category', 'action', 'details', 'entity_type', 'entity_id'],
};

/** Waar de database bij een nieuwe rij zelf het ogenblik invult. */
const VANZELF: Record<string, string[]> = { user_devices: ['created_at', 'last_seen_at'] };

export const toegang = {
  rijen: {} as Record<string, Rij[]>,
  /** Kent de tabel alleen deze kolommen? Zonder regel is elke kolom goed. */
  kolommen: { ...KOLOMMEN },
  /** Elke vraag in volgorde, bijvoorbeeld ['wijzig', 'user_devices']. */
  vragen: [] as Array<[Soort, string]>,
  /** Geeft deze functie iets terug, dan antwoordt de database met die fout. */
  faalt: null as null | ((soort: Soort, waar: string) => unknown),
  /** Wat een databasefunctie teruggeeft. */
  functie: null as null | ((naam: string, velden: Rij) => unknown),
};

/** Hoe vaak er gelezen is zonder volgorde. */
let zonderVolgorde = 0;

export const leegToegang = () => {
  toegang.rijen = {};
  toegang.kolommen = { ...KOLOMMEN };
  toegang.vragen = [];
  toegang.faalt = null;
  toegang.functie = null;
  zonderVolgorde = 0;
};

const leeg = (v: unknown) => v === null || v === undefined;
const isMoment = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v);
/** Kleiner dan nul als `a` eerst komt. Een lege waarde telt als de grootste. */
const vergelijk = (a: any, b: any): number => {
  if (leeg(a) || leeg(b)) return Number(leeg(a)) - Number(leeg(b));
  const [x, y] = isMoment(a) && isMoment(b) ? [Date.parse(a), Date.parse(b)] : [a, b];
  return x < y ? -1 : x > y ? 1 : 0;
};
/** Wat er van één rij over de draad gaat: een veld zonder waarde reist niet mee. In een lijst wordt het leeg, zie upsert(). */
const verstuurd = (rij: Rij): Rij => Object.fromEntries(Object.entries(rij).filter(([, waarde]) => waarde !== undefined));

const vraagAan = (tabel: string) => {
  let soort: Soort = 'lees';
  let kolommen = '*';
  let gevraagd = false;
  let telling = false;
  let teSchrijven: Rij[] = [];
  let bereik: [number, number] | null = null;
  let een = false;
  const filters: Array<(r: Rij) => boolean> = [];
  const volgorde: Array<{ kolom: string; richting: 1 | -1 }> = [];

  /** Welke kolommen er gelezen worden, om te kiezen, te filteren of te sorteren. */
  const gelezen = new Set<string>();

  const past = (kolom: string, klopt: (waarde: any) => boolean) => { gelezen.add(kolom); filters.push((r) => !leeg(r[kolom]) && klopt(r[kolom])); return vraag; };
  const kies = (r: Rij): Rij => (kolommen === '*' ? { ...r } : Object.fromEntries(kolommen.split(',').map((k) => [k.trim(), r[k.trim()]])));

  const voerUit = async () => {
    toegang.vragen.push([soort, tabel]);
    const stuk = toegang.faalt?.(soort, tabel);
    if (stuk) return { data: null, error: stuk, count: null };
    const onbekend = (namen: Iterable<string>) => toegang.kolommen[tabel] && [...namen].find((k) => !toegang.kolommen[tabel].includes(k));
    const nietTeSchrijven = onbekend(teSchrijven.flatMap((r) => Object.keys(r)));
    if (nietTeSchrijven) return { data: null, error: { code: 'PGRST204', message: `Could not find the '${nietTeSchrijven}' column of '${tabel}' in the schema cache` }, count: null };
    if (gevraagd && kolommen !== '*') for (const k of kolommen.split(',')) gelezen.add(k.trim());
    const nietTeLezen = onbekend(gelezen);
    if (nietTeLezen) return { data: null, error: { code: '42703', message: `column ${tabel}.${nietTeLezen} does not exist` }, count: null };

    const alle = (toegang.rijen[tabel] ??= []);
    let raak = alle.filter((r) => filters.every((f) => f(r)));
    if (soort === 'nieuw') {
      const [rij] = teSchrijven;
      if (alle.some((r) => sleutelVan(tabel).every((k) => String(r[k]) === String(rij[k])))) return { data: null, error: { code: '23505', message: `duplicate key value violates unique constraint "${tabel}_pkey"` }, count: null };
      const nu = new Date().toISOString();
      raak = [{ ...Object.fromEntries((VANZELF[tabel] ?? []).map((k) => [k, nu])), ...rij }];
      alle.push(raak[0]);
    }
    if (soort === 'wijzig') for (const r of raak) Object.assign(r, teSchrijven[0]);
    if (soort === 'verwijder') toegang.rijen[tabel] = alle.filter((r) => !raak.includes(r));
    if (soort === 'bewaar' || soort === 'bewaar wat nieuw is') {
      const sleutels = teSchrijven.map((rij) => JSON.stringify(sleutelVan(tabel).map((k) => String(rij[k]))));
      if (soort === 'bewaar' && new Set(sleutels).size < sleutels.length) return { data: null, error: { code: '21000', message: 'ON CONFLICT DO UPDATE command cannot affect row a second time' }, count: null };
      for (const rij of teSchrijven) {
        const bestaand = alle.find((r) => sleutelVan(tabel).every((k) => String(r[k]) === String(rij[k])));
        if (!bestaand) alle.push({ ...rij });
        else if (soort === 'bewaar') Object.assign(bestaand, rij);
      }
    }
    // Na het schrijven komt een rij alleen terug als er om gevraagd is, met select().
    if (soort !== 'lees' && !gevraagd) return { data: null, error: null, count: null };
    const count = telling ? raak.length : null;
    if (volgorde.length) raak = [...raak].sort((a, b) => volgorde.reduce((uit, { kolom, richting }) => uit || vergelijk(a[kolom], b[kolom]) * richting, 0));
    else if (soort === 'lees' && zonderVolgorde++ % 2) raak = [...raak].reverse();
    if (bereik) raak = raak.slice(bereik[0], bereik[1] + 1);
    const data = raak.slice(0, PER_ANTWOORD).map(kies);
    if (!een) return { data, error: null, count };
    return data.length > 1 ? { data: null, error: { code: 'PGRST116', message: 'multiple rows returned' }, count } : { data: data[0] ?? null, error: null, count };
  };

  const vraag = {
    select(k = '*', opties: { count?: string } = {}) { kolommen = k; gevraagd = true; telling = Boolean(opties.count); return vraag; },
    insert(rij: Rij) { soort = 'nieuw'; teSchrijven = [verstuurd(rij)]; return vraag; },
    update(velden: Rij) { soort = 'wijzig'; teSchrijven = [verstuurd(velden)]; return vraag; },
    upsert(rijen: Rij | Rij[], opties: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
      soort = opties.ignoreDuplicates ? 'bewaar wat nieuw is' : 'bewaar';
      // In één lijst krijgt elke rij de kolommen van alle rijen samen, ook een kolom die nergens een waarde heeft: wat een rij niet heeft, wordt leeg.
      const samen = Array.isArray(rijen) ? Object.fromEntries(rijen.flatMap((r) => Object.keys(r)).map((k) => [k, null])) : {};
      teSchrijven = (Array.isArray(rijen) ? rijen : [rijen]).map((r) => ({ ...samen, ...verstuurd(r) }));
      // Een andere sleutel dan die van de tabel weigert de echte database ook, de volgorde maakt niet uit.
      const gevraagdeSleutel = opties.onConflict?.split(',').map((k) => k.trim()).sort().join();
      if (gevraagdeSleutel && gevraagdeSleutel !== [...sleutelVan(tabel)].sort().join()) throw new Error(`Geen sleutel ${opties.onConflict} op ${tabel}`);
      return vraag;
    },
    delete() { soort = 'verwijder'; return vraag; },
    eq: (kolom: string, waarde: unknown) => past(kolom, (v) => String(v) === String(waarde)),
    neq: (kolom: string, waarde: unknown) => past(kolom, (v) => String(v) !== String(waarde)),
    in: (kolom: string, waarden: unknown[]) => past(kolom, (v) => waarden.map(String).includes(String(v))),
    gt: (kolom: string, waarde: unknown) => past(kolom, (v) => vergelijk(v, waarde) > 0),
    gte: (kolom: string, waarde: unknown) => past(kolom, (v) => vergelijk(v, waarde) >= 0),
    lt: (kolom: string, waarde: unknown) => past(kolom, (v) => vergelijk(v, waarde) < 0),
    lte: (kolom: string, waarde: unknown) => past(kolom, (v) => vergelijk(v, waarde) <= 0),
    not(kolom: string, wat: string, waarde: unknown) {
      if (wat !== 'is' || waarde !== null) throw new Error('toegangDatabase kent alleen not(…, is, null)');
      return past(kolom, () => true);
    },
    order(kolom: string, { ascending: omhoog = true }: { ascending?: boolean } = {}) { gelezen.add(kolom); volgorde.push({ kolom, richting: omhoog ? 1 : -1 }); return vraag; },
    range(van: number, tot: number) { bereik = [van, tot]; return vraag; },
    maybeSingle() { een = true; return vraag; },
    then(goed: (uitkomst: unknown) => unknown, mis?: (reden: unknown) => unknown) { return voerUit().then(goed, mis); },
  };
  return vraag;
};

export const toegangDb = {
  from: vraagAan,
  async rpc(naam: string, velden: Rij) {
    toegang.vragen.push(['functie', naam]);
    const stuk = toegang.faalt?.('functie', naam);
    return stuk ? { data: null, error: stuk } : { data: toegang.functie?.(naam, velden) ?? null, error: null };
  },
};
