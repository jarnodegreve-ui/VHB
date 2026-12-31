/**
 * De vier tabellen van Techniek in het geheugen, alleen voor de tests. Genoeg
 * van de vragen aan Supabase om api/_lib/techniekStorage.ts zelf te laten
 * draaien, met wat de echte database erbij doet: het voertuig aan een rij
 * hangen, lege waarden sorteren, hoogstens 1000 rijen per antwoord, en de
 * regels uit supabase/2026-09-13_techniek_voertuigen.sql (een busnummer en een
 * kort nummer zijn uniek, een bus met meldingen of werken gaat niet weg).
 *
 * Gebruik: `db.from` van de nagebootste api/_lib/db.js naar `techniekTabel`
 * sturen, voor elke test `leegTechniek()`.
 */
type Rij = Record<string, any>;
type Tabel = 'vehicles' | 'vehicle_defects' | 'vehicle_work' | 'vehicle_expiries';
type Soort = 'lees' | 'voeg toe' | 'wijzig' | 'bewaar' | 'verwijder';

/** De grens van PostgREST: meer rijen krijg je alleen per pagina. */
export const PER_ANTWOORD = 1000;

export const techniek = {
  rijen: { vehicles: [], vehicle_defects: [], vehicle_work: [], vehicle_expiries: [] } as Record<Tabel, Rij[]>,
  /** Elke vraag in volgorde, bijvoorbeeld ['wijzig', 'vehicle_defects', 'id = d1', 'status = open']. */
  vragen: [] as string[][],
  /** Wat er naar de database ging bij toevoegen, wijzigen en bewaren. */
  geschreven: [] as Rij[],
  /** Geeft deze functie iets terug, dan antwoordt de database met die fout. */
  faalt: null as null | ((soort: Soort, tabel: string) => unknown),
  /** Is supabase/2026-12-30_defect_fotos.sql gedraaid? Standaard niet: zo bewijzen de andere tests dat alles dan blijft werken. */
  fotoKolom: false,
  /** Het id van een melding is in de echte databank een uuid: een vraag met een andere tekst mislukt dan volledig, ook als er
   *  goede ids bij staan. Standaard uit, want de meeste tests gebruiken leesbare ids. */
  uuidIds: false,
  volgnummer: 0,
};

export const leegTechniek = () => {
  techniek.rijen = { vehicles: [], vehicle_defects: [], vehicle_work: [], vehicle_expiries: [] };
  techniek.vragen = [];
  techniek.geschreven = [];
  techniek.faalt = null;
  techniek.fotoKolom = false;
  techniek.uuidIds = false;
  techniek.volgnummer = 0;
};

const leeg = (v: unknown) => v === null || v === undefined;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Een lijst (jsonb) vergelijkt met haar tekst, zoals PostgREST: fotos=neq.[] */
const alsWaarde = (v: unknown) => (typeof v === 'object' ? JSON.stringify(v) : String(v));
const fout = (code: string, message: string) => ({ data: null, error: { code, message }, count: null });

/** Wat de database zelf invult bij een nieuwe rij. */
const nieuweRij = (tabel: Tabel, rij: Rij): Rij => {
  const nu = new Date().toISOString();
  const id = `${tabel}-${++techniek.volgnummer}`;
  if (tabel === 'vehicle_defects') return { id, gemeld_op: nu, updated_at: nu, ...(techniek.fotoKolom ? { fotos: [] } : {}), ...rij };
  if (tabel === 'vehicle_expiries') return { ...rij };
  return { id, created_at: nu, updated_at: nu, ...rij };
};

/** Mag deze rij erin? Anders de fout van Postgres. */
const geweigerd = (tabel: Tabel, rij: Rij, zelf?: Rij) => {
  if (tabel === 'vehicles') {
    const bestaat = (kolom: string) => !leeg(rij[kolom]) && techniek.rijen.vehicles.some((v) => v !== zelf && v[kolom] === rij[kolom]);
    return bestaat('busnr') || bestaat('kort_nr') ? fout('23505', 'duplicate key value violates unique constraint') : null;
  }
  const bestaatNiet = (kolom: string, doel: Tabel) => !leeg(rij[kolom]) && !techniek.rijen[doel].some((r) => r.id === rij[kolom]);
  return bestaatNiet('vehicle_id', 'vehicles') || bestaatNiet('defect_id', 'vehicle_defects') ? fout('23503', 'violates foreign key constraint') : null;
};

export function techniekTabel(tabel: Tabel) {
  let soort: Soort = 'lees';
  let kolommen = '*';
  let teSchrijven: Rij = {};
  let telling = false;
  let alleenTellen = false;
  let gevraagd = false;
  let bereik: [number, number] | null = null;
  let een: '' | 'hoogstens één' | 'precies één' = '';
  const filters: Array<{ tekst: string; past: (r: Rij) => boolean }> = [];
  let geenUuid: string | undefined;
  const volgorde: Array<{ kolom: string; omhoog: boolean; leegEerst: boolean }> = [];

  const filter = (teken: string, past: (gelezen: any, waarde: any) => boolean) => (kolom: string, waarde: unknown) => {
    if (tabel === 'vehicle_defects' && kolom === 'id') geenUuid ??= [waarde].flat().map(String).find((id) => !UUID.test(id));
    filters.push({ tekst: `${kolom} ${teken} ${waarde}`, past: (r) => !leeg(r[kolom]) && past(r[kolom], waarde) });
    return vraag;
  };
  const schrijf = (wat: Soort) => (rij: Rij) => { soort = wat; teSchrijven = rij; return vraag; };
  const metVoertuig = (r: Rij): Rij => {
    if (kolommen !== '*' && !kolommen.startsWith('*,')) return Object.fromEntries(kolommen.split(',').map((k) => [k.trim(), r[k.trim()]]));
    const kolommenVanBus = /vehicles(?:!inner)?\(([^)]*)\)/.exec(kolommen);
    if (!kolommenVanBus) return { ...r };
    const v = techniek.rijen.vehicles.find((x) => x.id === r.vehicle_id);
    return { ...r, vehicles: v ? Object.fromEntries(kolommenVanBus[1].split(',').map((k) => [k.trim(), v[k.trim()]])) : null };
  };

  const voerUit = async () => {
    techniek.vragen.push([soort, tabel, ...filters.map((f) => f.tekst), ...(bereik ? [`rij ${bereik[0]} tot ${bereik[1]}`] : [])]);
    if (soort === 'voeg toe' || soort === 'wijzig' || soort === 'bewaar') techniek.geschreven.push({ ...teSchrijven });
    const stuk = techniek.faalt?.(soort, tabel);
    // Een vraag die alleen telt, gaat als HEAD en krijgt geen tekst terug. Ontbreekt de tabel (404 zonder
    // tekst), dan maakt supabase-js daar geen fout van: geen fout en geen telling.
    if (stuk && alleenTellen && (stuk as { code?: string }).code === '42P01') return { data: null, error: null, count: null };
    if (stuk) return { data: null, error: stuk, count: null };
    const noemtFotos = /\bfotos\b/.test(kolommen) || 'fotos' in teSchrijven || filters.some((f) => f.tekst.startsWith('fotos '));
    if (tabel === 'vehicle_defects' && noemtFotos && !techniek.fotoKolom) return fout('42703', 'column vehicle_defects.fotos does not exist');

    if (techniek.uuidIds && geenUuid !== undefined) return fout('22P02', `invalid input syntax for type uuid: "${geenUuid}"`);

    const alle = techniek.rijen[tabel];
    let raak = alle.filter((r) => filters.every((f) => f.past(r)));
    if (soort === 'voeg toe') {
      const nee = geweigerd(tabel, teSchrijven);
      if (nee) return nee;
      raak = [nieuweRij(tabel, teSchrijven)];
      alle.push(...raak);
    } else if (soort === 'wijzig') {
      for (const r of raak) {
        const nee = geweigerd(tabel, { ...r, ...teSchrijven }, r);
        if (nee) return nee;
        Object.assign(r, teSchrijven);
      }
    } else if (soort === 'bewaar') {
      const nee = geweigerd(tabel, teSchrijven);
      if (nee) return nee;
      const bestaand = alle.find((r) => r.vehicle_id === teSchrijven.vehicle_id && r.soort === teSchrijven.soort);
      if (bestaand) Object.assign(bestaand, teSchrijven);
      else alle.push({ ...teSchrijven });
    } else if (soort === 'verwijder') {
      const vast = tabel === 'vehicles' && raak.some((v) => [...techniek.rijen.vehicle_defects, ...techniek.rijen.vehicle_work].some((r) => r.vehicle_id === v.id));
      if (vast) return fout('23503', 'violates foreign key constraint');
      techniek.rijen[tabel] = alle.filter((r) => !raak.includes(r));
      return { data: null, error: null, count: telling ? raak.length : null };
    }
    // Na het schrijven komt een rij alleen terug als er om gevraagd is, met select().
    if (soort !== 'lees' && !gevraagd) return { data: null, error: null, count: null };
    if (kolommen.includes('vehicles!inner')) raak = raak.filter((r) => techniek.rijen.vehicles.some((v) => v.id === r.vehicle_id));
    const count = telling ? raak.length : null;
    if (alleenTellen) return { data: null, error: null, count };
    const op = (a: Rij, b: Rij) => {
      for (const { kolom, omhoog, leegEerst } of volgorde) {
        const [x, y] = [a[kolom], b[kolom]];
        if (x === y || (leeg(x) && leeg(y))) continue;
        if (leeg(x) || leeg(y)) return leeg(x) === leegEerst ? -1 : 1;
        return (x < y ? -1 : 1) * (omhoog ? 1 : -1);
      }
      return 0;
    };
    let rijen = [...raak].sort(op);
    if (bereik) rijen = rijen.slice(bereik[0], bereik[1] + 1);
    rijen = rijen.slice(0, PER_ANTWOORD).map(metVoertuig);
    if (!een) return { data: rijen, error: null, count };
    if (rijen.length > 1 || (een === 'precies één' && rijen.length === 0)) return fout('PGRST116', `${rijen.length} rijen in plaats van één`);
    return { data: rijen[0] ?? null, error: null, count };
  };

  const vraag: any = {
    select(k = '*', opties: { count?: string; head?: boolean } = {}) { kolommen = k; gevraagd = true; telling = Boolean(opties.count); alleenTellen = Boolean(opties.head); return vraag; },
    insert: schrijf('voeg toe'),
    update: schrijf('wijzig'),
    // De sleutel is die van de tabel. Een andere sleutel of keuze kent deze nabootsing niet: dan liever luid mislukken.
    upsert(rij: Rij, opties?: object) { if (opties) throw new Error('techniekDatabase kent geen keuzes bij upsert'); return schrijf('bewaar')(rij); },
    delete(opties: { count?: string } = {}) { soort = 'verwijder'; telling = Boolean(opties.count); return vraag; },
    eq: filter('=', (a, b) => alsWaarde(a) === String(b)),
    neq: filter('<>', (a, b) => alsWaarde(a) !== String(b)),
    lt: filter('<', (a, b) => a < b),
    in: filter('in', (a, b) => b.map(String).includes(String(a))),
    gte: filter('>=', (a, b) => a >= b),
    lte: filter('<=', (a, b) => a <= b),
    // Zonder keuze staan lege waarden vooraan bij aflopend, en achteraan bij oplopend.
    order(kolom: string, { ascending: omhoog = true, nullsFirst: leegEerst = !omhoog }: { ascending?: boolean; nullsFirst?: boolean } = {}) { volgorde.push({ kolom, omhoog, leegEerst }); return vraag; },
    range(van: number, tot: number) { bereik = [van, tot]; return vraag; },
    maybeSingle() { een = 'hoogstens één'; return vraag; },
    single() { een = 'precies één'; return vraag; },
    then(goed: (uitkomst: unknown) => unknown, mis?: (reden: unknown) => unknown) { return voerUit().then(goed, mis); },
  };
  return vraag;
}

/** Een voertuig met alleen verzonnen gegevens. */
export const voertuig = (id: string, velden: Rij = {}): Rij => ({
  id, busnr: `900 ${id}`, kort_nr: null, nummerplaat: null, chassisnr: null, merk: null, type: 'lijnbus', categorie: 'bus', aandrijving: null,
  status: 'actief', in_dienst: null, uit_dienst: null, zitplaatsen: null, opmerking: null, ...velden,
});

/** Een melding in het gele boek, open tenzij je iets anders zegt. */
export const melding = (id: string, velden: Rij = {}): Rij => ({
  id, vehicle_id: 'v1', gemeld_op: '2026-06-10T08:00:00+00:00', gemeld_door: '3', werktype: 'T', omschrijving: `Melding ${id}`, status: 'open',
  uitgevoerd_op: null, uitgevoerd_door: null, uitgevoerd_werk: null, manuren: null, opmerking: null, updated_at: '2026-06-10T08:00:00+00:00', ...velden,
});

/** Een werk van de garage, zonder bus tenzij je er een geeft. */
export const werk = (id: string, velden: Rij = {}): Rij => ({
  id, datum: '2026-06-10', mecanicien_id: '5', vehicle_id: null, werkcode: 'H', omschrijving: `Werk ${id}`, begin_tijd: null, einde_tijd: null,
  werkuren: 1, kmstand: null, defect_id: null, created_at: '2026-06-10T08:00:00+00:00', ...velden,
});
