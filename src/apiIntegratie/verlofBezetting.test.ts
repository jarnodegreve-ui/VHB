// @vitest-environment node
import { api, baseUrl, invalidateUsersCache, invalidateVerlofToegangCache, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VERLOF_DICHT_FOUT } from '../../shared/verlofToegang';

// De verlofkalender kleurt hiermee haar dagen en waarschuwt als een dag vol zit.
// Elke rol mag dit lezen zolang het verlof open staat, want er staan geen
// personen in het antwoord: alleen de dag, hoeveel er tellen en de limiet.
//
// De telling zelf staat in shared/verlofbezettingPerDag.ts en wordt gedeeld met
// het rapport Verlofbezetting. Hier ligt vast wat er over de lijn gaat.
const PAD = '/api/leave/bezetting';
const periode = (van: string, tot: string) => `${PAD}?van=${van}&tot=${tot}`;
const DRIE_DAGEN = periode('2026-07-06', '2026-07-08');

// De lezingen van dit adres, met wat ze meekrijgen. Een filter erbij geeft een andere naam.
const TOEGANG = 'getAppSetting verlof_toegang';
const VERLOF = 'getLeaveData';
const ACCOUNTS = 'getUsersData';
const LIMIETEN = 'getAppSetting verlof_limieten';
const KALENDER = 'getDagtypeKalender';

const FOUT = 'Verlofbezetting laden is mislukt.';
const ONGELDIG = '{"error":"Geef een geldige periode op (?van=JJJJ-MM-DD&tot=JJJJ-MM-DD)."}';
const TE_LANG = '{"error":"Periode te lang: vraag hoogstens 400 dagen op."}';

const STAF = [['beheerder', 'tok-admin'], ['planner', 'tok-planner']] as const;
const ANDEREN = [['chauffeur', 'tok-a'], ['chauffeur die ook technieker is', 'tok-b'], ['technieker', 'tok-tech']] as const;

let volgnummer = 0;
const aanvraag = (velden: Record<string, unknown> = {}) => ({
  id: `aanvraag-${++volgnummer}`, userId: '3', startDate: '2026-07-07', endDate: '2026-07-07', type: 'betaald_verlof', status: 'approved',
  comment: 'eigen reden', createdAt: '2026-06-01T08:00:00Z', decidedAt: '2026-06-02T08:00:00Z', ...velden,
});

/** Het antwoord zoals het over de lijn gaat: `json` verliest de volgorde van de velden. */
const ruw = async (pad: string, token?: string) => {
  const res = await fetch(`${baseUrl}${pad}`, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'X-Device-Token': 'dev-ok' } });
  return { status: res.status, tekst: await res.text(), kop: Object.fromEntries(res.headers) as Record<string, string> };
};
const haal = async (pad: string, token = 'tok-a') => {
  const res = await ruw(pad, token);
  expect(res.status, res.tekst).toBe(200);
  return JSON.parse(res.tekst).dagen as Array<{ datum: string; aantal: number; limiet: number }>;
};
const aantallen = async (pad: string) => (await haal(pad)).map((d) => d.aantal);
const limieten = async (pad: string) => (await haal(pad)).map((d) => d.limiet);

let spionnen: Array<{ mockRestore: () => void }> = [];
/** Noteert elke aanroep van de opslag: wanneer ze begint en wanneer ze eindigt.
 *  `faalt` laat één lezing mislukken. De aanmelding leest de accounts langs een
 *  eigen geheugen, die lezing staat er dus niet bij en mislukt ook niet mee. */
const volgOpslag = async (faalt?: { lezing: string; met: unknown }) => {
  const laag = (await import('../../api/_lib/storage.js')) as any;
  const verloop: string[] = [];
  for (const functie of Object.keys(laag)) {
    if (typeof laag[functie] !== 'function' || /^[A-Z]/.test(functie)) continue;
    const gewoon = laag[functie];
    spionnen.push(vi.spyOn(laag, functie).mockImplementation((...args: any[]) => {
      const lezing = [functie, ...args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a)))].join(' ');
      verloop.push(`begin ${lezing}`);
      const uitkomst: any = lezing === faalt?.lezing ? Promise.reject(faalt.met) : gewoon(...args);
      return typeof uitkomst?.then !== 'function' ? uitkomst : uitkomst.finally(() => { verloop.push(`einde ${lezing}`); });
    }));
  }
  return verloop;
};
const begonnen = (verloop: string[]) => verloop.filter((regel) => regel.startsWith('begin ')).map((regel) => regel.slice('begin '.length));
/** Wat er in het logboek van de server komt, met de soort vooraan. Een trage computer geeft voor elk adres een regel [traag], dat is niet van hier. */
const volgLogboek = () => {
  const regels: unknown[][] = [];
  for (const soort of ['log', 'info', 'warn', 'error'] as const) {
    spionnen.push(vi.spyOn(console, soort).mockImplementation((...args: unknown[]) => { if (!String(args[0]).startsWith('[traag]')) regels.push([soort, ...args]); }));
  }
  return regels;
};
/** De eerste aanvraag van een aanmelding zoekt ook het toestel op en noteert de aanwezigheid.
 *  Daarna begint alleen nog wat dit adres zelf leest, ook opnieuw of het verlof dicht staat. */
const alAangemeld = async (token: string) => {
  await ruw(DRIE_DAGEN, token);
  invalidateVerlofToegangCache();
};

beforeEach(() => {
  mem.users = [
    ...mem.users.map((u: any) => (u.id === '4' ? { ...u, ookTechnieker: true } : u)),
    { id: '5', name: 'Toon Technieker', email: 'tech@vhb.be', role: 'technieker', isActive: true },
    { id: '6', name: 'Fien Flexi', email: 'flexi@voorbeeld.test', role: 'chauffeur', section: 'Flexi', isActive: true },
    { id: '7', name: 'Carla Vertrokken', email: 'vertrokken@voorbeeld.test', role: 'chauffeur', isActive: false },
    { id: '8', name: 'Floris Vertrokken', email: 'flexi-weg@voorbeeld.test', role: 'chauffeur', section: 'Flexi', isActive: false },
  ];
  mem.devices.push({ userId: '5', deviceToken: 'dev-ok', name: 'Windows-pc · browser', status: 'approved', createdAt: '', lastSeenAt: '', approvedAt: '', approvedBy: 'auto' });
  invalidateUsersCache();
  mem.leave = [aanvraag()];
});
afterEach(() => { for (const s of spionnen) s.mockRestore(); spionnen = []; });

describe('verlofbezetting: wie ze mag opvragen', () => {
  it('elke rol krijgt hetzelfde antwoord zolang het verlof open staat, ook over het verlof van een ander', async () => {
    mem.leave = [aanvraag({ userId: '7' })];
    for (const [rol, token] of [...STAF, ...ANDEREN]) {
      expect((await haal(DRIE_DAGEN, token)).map((d) => d.aantal), rol).toEqual([0, 1, 0]);
    }
  });

  it.each(ANDEREN)('staat het verlof dicht, dan krijgt een %s de vaste zin en wordt er niets anders gelezen dan die stand', async (_rol, token) => {
    mem.appSettings.verlof_toegang = { dicht: true };
    await alAangemeld(token);
    const verloop = await volgOpslag();
    const res = await ruw(DRIE_DAGEN, token);
    expect(res.status).toBe(409);
    expect(res.tekst).toBe(JSON.stringify(VERLOF_DICHT_FOUT));
    expect(begonnen(verloop)).toEqual([TOEGANG]);
  });

  it.each(STAF)('staat het verlof dicht, dan krijgt een %s het gewone antwoord en wordt die stand niet eens gelezen', async (_rol, token) => {
    mem.appSettings.verlof_toegang = { dicht: true };
    await alAangemeld(token);
    const verloop = await volgOpslag();
    expect((await haal(DRIE_DAGEN, token)).map((d) => d.aantal)).toEqual([0, 1, 0]);
    expect(begonnen(verloop)).toEqual([VERLOF, ACCOUNTS, LIMIETEN, KALENDER]);
  });

  it('dicht gaat voor op een foute periode, behalve bij wie toch door mag', async () => {
    mem.appSettings.verlof_toegang = { dicht: true };
    expect((await ruw(PAD, 'tok-a')).status).toBe(409);
    expect((await ruw(PAD, 'tok-planner')).status).toBe(400);
  });

  it('is niet te lezen of het verlof dicht staat, dan gaat het niet open: een 500, en er wordt niets anders gelezen', async () => {
    await alAangemeld('tok-a');
    const logboek = volgLogboek();
    const met = new Error('proef');
    const verloop = await volgOpslag({ lezing: TOEGANG, met });
    const res = await ruw(DRIE_DAGEN, 'tok-a');
    expect([res.status, res.tekst]).toEqual([500, JSON.stringify({ error: FOUT })]);
    expect(logboek).toEqual([['error', FOUT, met]]);
    expect(begonnen(verloop)).toEqual([TOEGANG]);
    // Een planner merkt er niets van.
    expect((await ruw(DRIE_DAGEN, 'tok-planner')).status).toBe(200);
  });

  it('bestaat de tabel met de instellingen niet, dan staat het verlof open', async () => {
    await alAangemeld('tok-a');
    const logboek = volgLogboek();
    await volgOpslag({ lezing: TOEGANG, met: { code: '42P01', message: 'relation "public.app_settings" does not exist' } });
    expect(await aantallen(DRIE_DAGEN)).toEqual([0, 1, 0]);
    expect(logboek).toEqual([]);
  });

  it.each([
    ['zonder aanmelding', undefined, 'Niet aangemeld.'],
    ['met een verlopen aanmelding', 'tok-verlopen', 'Ongeldige sessie.'],
  ])('%s: geweigerd, en er wordt niets gelezen', async (_wie, token, error) => {
    const verloop = await volgOpslag();
    const res = await ruw(DRIE_DAGEN, token);
    expect([res.status, res.tekst]).toEqual([401, JSON.stringify({ error })]);
    expect(verloop).toEqual([]);
  });

  it.each([['POST', DRIE_DAGEN], ['GET', DRIE_DAGEN.replace('?', '/iets?')], ['GET', DRIE_DAGEN.replace('?', 'en?')]])('%s %s bestaat niet', async (methode, pad) => {
    expect((await api(methode, pad, { token: 'tok-planner' })).status).toBe(404);
  });
});

describe('verlofbezetting: de periode', () => {
  it.each([
    ['geen periode', ''],
    ['alleen een begin', '?van=2026-07-06'],
    ['alleen een einde', '?tot=2026-07-08'],
    ['een leeg begin', '?van=&tot=2026-07-08'],
    ['een leeg einde', '?van=2026-07-06&tot='],
    ['31 februari als begin', '?van=2026-02-31&tot=2026-03-04'],
    ['31 februari als einde', '?van=2026-02-01&tot=2026-02-31'],
    ['29 februari in een gewoon jaar', '?van=2026-02-28&tot=2026-02-29'],
    ['een dertiende maand', '?van=2026-13-01&tot=2026-13-02'],
    ['een tweeëndertigste dag', '?van=2026-07-01&tot=2026-07-32'],
    ['het einde voor het begin', '?van=2026-07-08&tot=2026-07-07'],
    ['een dag zoals wij ze schrijven', '?van=06/07/2026&tot=08/07/2026'],
    ['een dag met een uur erbij', '?van=2026-07-06T00:00:00Z&tot=2026-07-08T00:00:00Z'],
    ['een maand in een jaar van zes cijfers', '?van=%2B012026-07&tot=%2B012026-07'],
    ['het begin twee keer in het adres', '?van=2026-07-06&van=2026-07-06&tot=2026-07-08'],
    ['het einde twee keer in het adres', '?van=2026-07-06&tot=2026-07-08&tot=2026-07-08'],
  ])('%s: een 400 met uitleg, en er wordt geen verlof, account of limiet gelezen', async (_wat, vraag) => {
    await alAangemeld('tok-a');
    const verloop = await volgOpslag();
    const res = await ruw(`${PAD}${vraag}`, 'tok-a');
    expect([res.status, res.tekst]).toEqual([400, ONGELDIG]);
    expect(begonnen(verloop)).toEqual([TOEGANG]);
  });

  it('één dag is ook een periode', async () => {
    expect(await haal(periode('2026-07-07', '2026-07-07'))).toEqual([{ datum: '2026-07-07', aantal: 1, limiet: 2 }]);
  });

  // Van winteruur naar zomeruur telt de klok in België één uur minder dan het aantal dagen maal 24.
  // Wie de dagen op die klok telt, laat er dan 401 door.
  it.each([
    ['van winteruur naar zomeruur', '2026-03-01', '2027-04-04', '2027-04-05'],
    ['van zomeruur naar winteruur', '2026-10-01', '2027-11-04', '2027-11-05'],
  ])('%s: precies 400 dagen mag, 401 dagen niet', async (_wat, van, laatste, teVer) => {
    const dagen = await haal(periode(van, laatste));
    expect(dagen).toHaveLength(400);
    expect(new Set(dagen.map((d) => d.datum)).size).toBe(400);
    expect([dagen[0].datum, dagen[399].datum]).toEqual([van, laatste]);

    invalidateVerlofToegangCache();
    const verloop = await volgOpslag();
    const res = await ruw(periode(van, teVer), 'tok-a');
    expect([res.status, res.tekst]).toEqual([400, TE_LANG]);
    expect(begonnen(verloop)).toEqual([TOEGANG]);
  });

  it.each([
    ['de klok gaat vooruit', '2026-03-28', '2026-03-30', '2026-03-29', '2026-03-29', ['2026-03-28 0', '2026-03-29 1', '2026-03-30 0']],
    ['de klok gaat terug', '2026-10-24', '2026-10-26', '2026-10-25', '2026-10-25', ['2026-10-24 0', '2026-10-25 1', '2026-10-26 0']],
    ['de jaarwisseling', '2026-12-30', '2027-01-02', '2026-12-31', '2027-01-01', ['2026-12-30 0', '2026-12-31 1', '2027-01-01 1', '2027-01-02 0']],
    ['een schrikkeldag', '2028-02-28', '2028-03-01', '2028-02-29', '2028-02-29', ['2028-02-28 0', '2028-02-29 1', '2028-03-01 0']],
  ])('%s: elke dag één keer, met het verlof op de juiste dag', async (_wat, van, tot, startDate, endDate, verwacht) => {
    mem.leave = [aanvraag({ startDate, endDate })];
    expect((await haal(periode(van, tot))).map((d) => `${d.datum} ${d.aantal}`)).toEqual(verwacht);
  });
});

describe('verlofbezetting: wat er telt', () => {
  it.each([
    ['goedgekeurd verlof', [{}], 1],
    ['klein verlet', [{ type: 'klein_verlet' }], 1],
    ['een aanvraag in behandeling', [{ status: 'pending' }], 0],
    ['een afgewezen aanvraag', [{ status: 'rejected' }], 0],
    ['een ingetrokken aanvraag', [{ status: 'cancelled' }], 0],
    ['ziekte', [{ type: 'ziekte' }], 0],
    ['verlof van een chauffeur die ook technieker is', [{ userId: '4' }], 1],
    ['verlof van een technieker', [{ userId: '5' }], 0],
    ['verlof van een flexi', [{ userId: '6' }], 0],
    ['verlof van iemand van de planning', [{ userId: '2' }], 0],
    ['verlof van een chauffeur die uit dienst is', [{ userId: '7' }], 1],
    ['verlof van een flexi die uit dienst is', [{ userId: '8' }], 0],
    ['verlof van iemand die niet in de lijst staat', [{ userId: '99' }], 1],
    ['verlof van twee chauffeurs', [{ userId: '3' }, { userId: '4' }], 2],
    ['twee aanvragen van dezelfde chauffeur', [{}, {}], 2],
  ])('%s', async (_wat, rijen, aantal) => {
    mem.leave = rijen.map((velden) => aanvraag(velden));
    expect(await aantallen(DRIE_DAGEN)).toEqual([0, aantal, 0]);
  });

  it.each([
    ['begint voor de periode en eindigt erin', '2026-07-01', '2026-07-06', [1, 0, 0]],
    ['begint in de periode en eindigt erna', '2026-07-08', '2026-07-20', [0, 0, 1]],
    ['loopt over de hele periode heen', '2026-06-01', '2026-08-31', [1, 1, 1]],
    ['eindigt de dag voor de periode', '2026-07-01', '2026-07-05', [0, 0, 0]],
    ['begint de dag na de periode', '2026-07-09', '2026-07-20', [0, 0, 0]],
  ])('een aanvraag die %s telt alleen op haar eigen dagen', async (_wat, startDate, endDate, verwacht) => {
    mem.leave = [aanvraag({ startDate, endDate })];
    expect(await aantallen(DRIE_DAGEN)).toEqual(verwacht);
  });

  it('laat bij honderden aanvragen en accounts niets vallen, van lang voorbij tot ver vooruit', async () => {
    // Het harnas staat op 15 juni 2026. Op elke dag hieronder staat een ander aantal. Ook elke
    // flexi is dan vrij: wie van de lijst met accounts valt, zou als onbekende toch meetellen.
    const DAGEN: Array<[string, number]> = [['2019-12-31', 310], ['2026-06-14', 311], ['2026-06-15', 312], ['2031-07-01', 313]];
    const flexis = Array.from({ length: 300 }, (_, i) => ({ id: `flexi-${i}`, name: `Flexi ${i}`, email: `flexi-${i}@voorbeeld.test`, role: 'chauffeur', section: 'Flexi', isActive: true }));
    mem.users = [...mem.users, ...flexis];
    mem.leave = DAGEN.flatMap(([dag, keer]) => [
      ...flexis.map((u) => aanvraag({ userId: u.id, startDate: dag, endDate: dag })),
      ...Array.from({ length: keer }, (_, i) => aanvraag({ userId: `${i % 2 ? 3 : 4}`, startDate: dag, endDate: dag })),
    ]);
    for (const [dag, aantal] of DAGEN) expect(await aantallen(periode(dag, dag)), dag).toEqual([aantal]);
  });
});

describe('verlofbezetting: de limiet per dag', () => {
  it('is 2 zolang er niets ingesteld is', async () => {
    expect(await limieten(DRIE_DAGEN)).toEqual([2, 2, 2]);
  });

  it('volgt per dag de standaard, dan de kortste periode, en het maximum uit de dagtypekalender gaat voor', async () => {
    mem.appSettings.verlof_limieten = {
      standaard: 4,
      periodes: [
        { id: 'p-lang', naam: 'Zomer', van: '2026-07-02', tot: '2026-07-05', max: 7 },
        { id: 'p-kort', naam: 'Bouwverlof', van: '2026-07-03', tot: '2026-07-04', max: 0 },
      ],
    };
    mem.dagtypeKalender = [
      { datum: '2026-07-04', typedag: '1', maxVerlof: 9, bron: 'csv' },
      { datum: '2026-07-05', typedag: '1', maxVerlof: null, bron: 'csv' },
      { datum: '2026-07-06', typedag: '1', maxVerlof: 0, bron: 'csv' },
    ];
    expect((await haal(periode('2026-07-01', '2026-07-07'))).map((d) => [d.datum, d.limiet])).toEqual([
      ['2026-07-01', 4], // de standaard
      ['2026-07-02', 7], // de lange periode
      ['2026-07-03', 0], // de korte binnen de lange, en 0 is ook een limiet
      ['2026-07-04', 9], // de kalender wint van beide
      ['2026-07-05', 7], // een kalenderdag zonder maximum telt niet
      ['2026-07-06', 0], // de kalender wint ook met 0
      ['2026-07-07', 4],
    ]);
  });
});

describe('verlofbezetting: het antwoord', () => {
  beforeEach(() => {
    mem.users = [...mem.users, { id: 'nummer-0815', name: 'Zoë Zoekmij', email: 'zoe@voorbeeld.test', role: 'chauffeur', section: 'Vast', isActive: true }];
    mem.leave = [
      aanvraag({ userId: 'nummer-0815', type: 'klein_verlet', comment: 'begrafenis', beslisReden: 'mag', startDate: '2026-07-07', endDate: '2026-07-08' }),
      aanvraag({ userId: '4' }),
      aanvraag({ userId: '6' }), // Een flexi is afwezig maar telt niet: ook dat staat er niet bij.
    ];
  });

  it('staat letter voor letter vast, voor elke rol: per dag de datum, het aantal en de limiet, en niets over wie of waarom', async () => {
    for (const [rol, token] of [...STAF, ...ANDEREN]) {
      expect((await ruw(DRIE_DAGEN, token)).tekst, rol).toBe(
        '{"dagen":[{"datum":"2026-07-06","aantal":0,"limiet":2},{"datum":"2026-07-07","aantal":2,"limiet":2},{"datum":"2026-07-08","aantal":1,"limiet":2}]}',
      );
    }
  });

  it('heeft kopregels met dezelfde namen als de limieten ernaast, dus zonder versienummer', async () => {
    const [hier, ernaast] = [await ruw(DRIE_DAGEN, 'tok-planner'), await ruw('/api/verlof/limieten', 'tok-planner')];
    expect(Object.keys(hier.kop)).toEqual(Object.keys(ernaast.kop));
    expect(hier.kop).toMatchObject({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    expect(hier.kop).not.toHaveProperty('x-collection-revision');
  });

  it('leest eerst de stand, dan verlof en accounts tegelijk en in hun geheel, dan de limieten, en schrijft niets, ook niet in het logboek', async () => {
    await alAangemeld('tok-a');
    const logboek = volgLogboek();
    const verloop = await volgOpslag();
    await haal(DRIE_DAGEN);
    expect(verloop.slice(0, 4)).toEqual([`begin ${TOEGANG}`, `einde ${TOEGANG}`, `begin ${VERLOF}`, `begin ${ACCOUNTS}`]);
    expect(verloop.slice(4, 6).sort()).toEqual([`einde ${VERLOF}`, `einde ${ACCOUNTS}`]);
    expect(verloop.slice(6)).toEqual([`begin ${LIMIETEN}`, `einde ${LIMIETEN}`, `begin ${KALENDER}`, `einde ${KALENDER}`]);
    expect(logboek).toEqual([]);
    expect([mem.emailsSent, mem.pushesSent, mem.activity]).toEqual([[], [], []]);
  });
});

describe('verlofbezetting: als een lezing mislukt', () => {
  const GEWOON = new Error('proef');
  const GEEN_TABEL = { code: 'PGRST205', message: "Could not find the table in the schema cache" };

  it.each([
    ['het verlof', VERLOF, GEWOON],
    ['de tabel van het verlof', VERLOF, GEEN_TABEL],
    ['de accounts', ACCOUNTS, GEWOON],
    ['de tabel van de accounts', ACCOUNTS, GEEN_TABEL],
  ])('zonder %s: een 500 met een gewone zin en één regel in het logboek, en de limieten worden niet meer gelezen', async (_wat, lezing, met) => {
    await alAangemeld('tok-planner');
    const logboek = volgLogboek();
    const verloop = await volgOpslag({ lezing, met });
    const res = await ruw(DRIE_DAGEN, 'tok-planner');
    expect([res.status, res.tekst]).toEqual([500, JSON.stringify({ error: FOUT })]);
    expect(logboek).toEqual([['error', FOUT, met]]);
    expect(begonnen(verloop)).toEqual([VERLOF, ACCOUNTS]);
  });

  // De kalender moet blijven werken: zonder limieten rekent ze met de standaard van 2, zonder
  // dagtypekalender met de instellingen. Bestaat de tabel met de dagtypekalender niet, dan geeft
  // de opslag zelf een lege lijst, dat komt hier dus niet als fout aan.
  it.each([
    ['de limieten', LIMIETEN, GEWOON, [2, 9, 2], ['Verloflimieten laden is mislukt.', GEWOON]],
    ['de tabel met de limieten', LIMIETEN, GEEN_TABEL, [2, 9, 2], undefined],
    ['de dagtypekalender', KALENDER, GEWOON, [5, 5, 5], ['Dagtypekalender voor de verloflimieten niet gelezen.', GEWOON]],
  ])('zonder %s: toch een antwoord, met de limieten die er wel zijn', async (_wat, lezing, met, verwacht, regel) => {
    mem.appSettings.verlof_limieten = { standaard: 5, periodes: [] };
    mem.dagtypeKalender = [{ datum: '2026-07-07', typedag: '1', maxVerlof: 9, bron: 'csv' }];
    expect(await limieten(DRIE_DAGEN)).toEqual([5, 9, 5]);
    const logboek = volgLogboek();
    await volgOpslag({ lezing, met });
    expect(await haal(DRIE_DAGEN)).toEqual([['2026-07-06', 0], ['2026-07-07', 1], ['2026-07-08', 0]].map(([datum, aantal], i) => ({ datum, aantal, limiet: verwacht[i] })));
    expect(logboek).toEqual(regel ? [['error', ...regel]] : []);
  });
});
