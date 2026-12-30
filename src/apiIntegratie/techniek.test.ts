// @vitest-environment node
import { api, invalidateUsersCache, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leegTechniek, melding, techniek, techniekTabel, voertuig, werk } from './techniekDatabase';

/**
 * Techniek langs de echte adressen, met de echte aanmelding, de echte rechten
 * en de echte opslag op vier tabellen in het geheugen: voertuigen, gele boek,
 * werkprestaties, vervaldata en het jaarrapport. Wat er al vastlag, staat in
 * src/techniekToegangRoutes.test.ts ("Ook technieker", de rem op meldingen) en
 * src/defectAnnulerenGelijktijdig.test.ts (annuleren tijdens een afhandeling).
 *
 * De klok staat op 15 juni 2026, 12 uur in Brussel. Alles is verzonnen.
 */
const ADMIN = 'tok-admin'; const PLANNER = 'tok-planner'; const CHAUFFEUR = 'tok-a'; const OOK_TECHNIEKER = 'tok-b'; const TECHNIEKER = 'tok-tech';
const GEEN_RECHT = { error: 'Onvoldoende rechten.' };
const EIGEN_MELDING = { error: 'Je kunt alleen je eigen open melding annuleren.' };
const GEEN_VOERTUIG = { error: 'Voertuig niet gevonden.' };
const GEEN_WERK = { error: 'Werkprestatie niet gevonden.' };

// Het rapport leest de medewerkers met een eigen vraag, die het harnas niet kent: hier zijn het die van het harnas.
vi.mock('../../api/_lib/rapporten/personeelBron.js', () => ({ getRapportMedewerkers: async () => mem.users }));

let spionnen: Array<{ mockRestore: () => void }> = [];
beforeEach(async () => {
  mem.users.push({ id: '5', name: 'Tom Technieker', email: 'tech@vhb.be', role: 'technieker', isActive: true });
  mem.users.push({ id: '6', name: 'Tina Technieker', email: 'tina@vhb.be', role: 'technieker', isActive: true });
  mem.users.push({ id: '7', name: 'Theo Vertrokken', email: 'theo@vhb.be', role: 'technieker', isActive: false });
  mem.users.find((u) => u.id === '4').ookTechnieker = true;
  mem.devices.push({ userId: '5', deviceToken: 'dev-ok', name: 'Tablet garage', status: 'approved', createdAt: '', lastSeenAt: '', approvedAt: '', approvedBy: 'auto' });
  invalidateUsersCache();

  leegTechniek();
  techniek.rijen.vehicles = [
    voertuig('v1', { busnr: '900 001', kort_nr: 61, nummerplaat: '9-TST-001', aandrijving: 'elektrisch', zitplaatsen: 40 }),
    voertuig('v2', { busnr: 'Schoolbus T', type: 'schoolbus', status: 'reserve' }),
    voertuig('v3', { busnr: '900 003', kort_nr: 63, status: 'uit_dienst' }),
    voertuig('v4', { busnr: 'Bestelwagen T', kort_nr: 64, type: 'ander', categorie: 'bedrijfswagen' }),
    voertuig('v5', { busnr: 'Wagen T', kort_nr: 65, nummerplaat: '9-TST-005', type: 'privevoertuig', categorie: 'privewagen' }),
  ];
  const { db } = await import('../../api/_lib/db.js') as any;
  const gewoon = db.from;
  spionnen.push(vi.spyOn(db, 'from').mockImplementation((tabel: any) => (tabel in techniek.rijen ? techniekTabel(tabel) : gewoon(tabel))));
});
afterEach(() => { spionnen.forEach((s) => s.mockRestore()); spionnen = []; });

const vraag = async (methode: string, pad: string, token: string | undefined, body?: unknown) => {
  const { status, json, headers } = await api(methode, pad, { token, body });
  return { status, json, cache: headers.get('cache-control') };
};
/** Een lijst of een record dat er moet zijn: nooit uit een cache. */
const lees = async (pad: string, token: string) => {
  const { status, json, cache } = await vraag('GET', pad, token);
  expect([status, cache], pad).toEqual([200, 'no-store']);
  return json;
};
/** De regels van het logboek, met wie ze schreef. */
const logboek = () => mem.activity.map((a) => [a.domain, a.action, a.message, a.actorName]);
/** De meldingen naar toestellen, met de ontvangers op volgorde. */
const meldingen = () => mem.pushesSent.map(({ userIds, payload }) => ({ aan: [...userIds].sort(), ...payload }));
const ids = (rijen: Array<{ id: string }>) => rijen.map((r) => r.id);
const zetKlok = (moment: string) => vi.setSystemTime(new Date(moment));
/** Laat één functie van een module van het harnas mislukken, tot het einde van de test. */
const spioneer = async (module: Promise<any>, functie: string, doe: (...args: any[]) => unknown) => { spionnen.push(vi.spyOn(await module, functie).mockImplementation(doe as any)); };

const BUS = { busnr: '900 009', type: 'lijnbus', categorie: 'bus', status: 'actief' };
const WERK = { datum: '2026-06-15', vehicleId: 'v1', werkcode: 'H', omschrijving: 'Lamp vervangen', werkuren: 1.5 };

describe('wie mag waar', () => {
  // Alles behalve de voertuigen en het gele boek is voor techniekers, planners en beheerders. Een voertuig aanpassen doet alleen de staf.
  const ALLEEN_STAF = [['POST', '/api/vehicles', BUS], ['PUT', '/api/vehicles/v1', BUS], ['DELETE', '/api/vehicles/v1']] as const;
  const TECHNIEK = [
    ['GET', '/api/vehicles/v1/werken'], ['GET', '/api/vehicle-expiries'], ['PUT', '/api/vehicles/v1/vervaldata', { soort: 'keuring', validUntil: '2027-01-01' }],
    ['GET', '/api/defecten/aantal-open'], ['GET', '/api/werkprestaties'], ['GET', '/api/werkprestaties/rapport'], ['POST', '/api/werkprestaties', WERK],
    ['PUT', '/api/werkprestaties/w1', WERK], ['DELETE', '/api/werkprestaties/w1'],
  ] as const;
  const IEDEREEN = [['GET', '/api/vehicles'], ['GET', '/api/defecten'], ['POST', '/api/defecten', { vehicleId: 'v1', werktype: 'T', omschrijving: 'Lamp stuk' }], ['PATCH', '/api/defecten/d1', { status: 'open' }]] as const;

  it.each([...ALLEEN_STAF, ...TECHNIEK, ...IEDEREEN])('%s %s: niet zonder aanmelding', async (methode, pad, body?: unknown) => {
    expect((await vraag(methode, pad, undefined, body)).status).toBe(401);
    expect(techniek.vragen).toEqual([]);
  });

  it.each([...ALLEEN_STAF, ...TECHNIEK])('%s %s: niet voor een chauffeur', async (methode, pad, body?: unknown) => {
    expect(await vraag(methode, pad, CHAUFFEUR, body)).toMatchObject({ status: 403, json: GEEN_RECHT });
    expect(techniek.vragen).toEqual([]);
  });

  it.each(ALLEEN_STAF)('%s %s: ook niet voor een technieker, ook niet voor een chauffeur die technieker is', async (methode, pad, body?: unknown) => {
    for (const token of [TECHNIEKER, OOK_TECHNIEKER]) expect(await vraag(methode, pad, token, body), token).toMatchObject({ status: 403, json: GEEN_RECHT });
    expect(techniek.vragen).toEqual([]);
  });
});

describe('de voertuigen lezen', () => {
  it('een technieker en de staf zien elk voertuig met elk veld, op kort nummer', async () => {
    for (const token of [TECHNIEKER, OOK_TECHNIEKER, PLANNER, ADMIN]) {
      const lijst = await lees('/api/vehicles', token);
      expect(ids(lijst), token).toEqual(['v1', 'v3', 'v4', 'v5', 'v2']);
      expect(lijst[0], token).toEqual({
        id: 'v1', busnr: '900 001', kortNr: 61, nummerplaat: '9-TST-001', chassisnr: null, merk: null, type: 'lijnbus', categorie: 'bus', aandrijving: 'elektrisch',
        status: 'actief', inDienst: null, uitDienst: null, zitplaatsen: 40, opmerking: null,
      });
    }
  });

  it('wie kiest uit de voertuigen, krijgt er geen dat uit dienst is; een reserve wel', async () => {
    for (const token of [TECHNIEKER, ADMIN]) expect(ids(await lees('/api/vehicles?actief=1', token)), token).toEqual(['v1', 'v4', 'v5', 'v2']);
    // Alleen de 1 telt.
    for (const anders of ['0', 'ja', '']) expect(await lees(`/api/vehicles?actief=${anders}`, PLANNER), anders).toHaveLength(5);
  });

  it('een chauffeur krijgt alleen wat nodig is om een bus te kiezen: geen nummerplaat, geen privéwagen en niets dat uit dienst is', async () => {
    const lijst = [
      { id: 'v1', busnr: '900 001', kortNr: 61, type: 'lijnbus', categorie: 'bus', status: 'actief' },
      { id: 'v4', busnr: 'Bestelwagen T', kortNr: 64, type: 'ander', categorie: 'bedrijfswagen', status: 'actief' },
      { id: 'v2', busnr: 'Schoolbus T', kortNr: null, type: 'schoolbus', categorie: 'bus', status: 'reserve' },
    ];
    expect(await lees('/api/vehicles', CHAUFFEUR)).toEqual(lijst);
    expect(await lees('/api/vehicles?actief=1', CHAUFFEUR)).toEqual(lijst);
  });
});

describe('een voertuig toevoegen, wijzigen en verwijderen', () => {
  it.each([
    ['met kort nummer en nummerplaat', { kortNr: 69, nummerplaat: '9-TST-009' }, 'Bus 69 (900 009, 9-TST-009).'],
    ['zonder nummerplaat', { kortNr: 0, nummerplaat: '' }, 'Bus 0 (900 009).'],
    ['zonder kort nummer', { nummerplaat: '9-TST-009' }, '900 009 (900 009, 9-TST-009).'],
  ])('toevoegen, %s', async (_wat, velden, regel) => {
    const { status, json } = await vraag('POST', '/api/vehicles', PLANNER, { ...BUS, ...velden });
    expect(status).toBe(201);
    expect(json).toMatchObject({ ...BUS, id: expect.any(String) });
    expect(ids(await lees('/api/vehicles', PLANNER))).toContain(json.id);
    expect(logboek()).toEqual([['system', 'Voertuig toegevoegd', regel, 'Pieter Planner']]);
  });

  it('wijzigen: alles wat er in het venster staat, en het logboek noemt de status', async () => {
    const { status, json } = await vraag('PUT', '/api/vehicles/v1', ADMIN, { ...BUS, kortNr: 61, status: 'uit_dienst', uitDienst: '2026-06-30' });
    expect(status).toBe(200);
    // De nummerplaat en de zitplaatsen zijn niet meegestuurd, en gaan dus weg.
    expect(json).toEqual({
      id: 'v1', busnr: '900 009', kortNr: 61, nummerplaat: null, chassisnr: null, merk: null, type: 'lijnbus', categorie: 'bus', aandrijving: null,
      status: 'uit_dienst', inDienst: null, uitDienst: '2026-06-30', zitplaatsen: null, opmerking: null,
    });
    expect(techniek.rijen.vehicles[0]).toMatchObject({ id: 'v1', busnr: '900 009', status: 'uit_dienst', uit_dienst: '2026-06-30', nummerplaat: null });
    expect(logboek()).toEqual([['system', 'Voertuig bijgewerkt', 'Bus 61: status uit_dienst.', 'Annelies Admin']]);
    expect(await vraag('PUT', '/api/vehicles/v9', ADMIN, BUS)).toMatchObject({ status: 404, json: GEEN_VOERTUIG });
    expect(mem.activity).toHaveLength(1);
  });

  it('een busnummer of een kort nummer dat al bestaat, wordt geweigerd', async () => {
    const dubbel = { status: 409, json: { error: 'Dat busnummer of kort nummer bestaat al.', veldfouten: { busnr: 'Bestaat al' } } };
    expect(await vraag('POST', '/api/vehicles', PLANNER, { ...BUS, busnr: '900 001' })).toMatchObject(dubbel);
    expect(await vraag('POST', '/api/vehicles', PLANNER, { ...BUS, kortNr: 63 })).toMatchObject(dubbel);
    expect(await vraag('PUT', '/api/vehicles/v1', PLANNER, { ...BUS, kortNr: 63 })).toMatchObject(dubbel);
    // Een voertuig botst niet met zichzelf.
    expect((await vraag('PUT', '/api/vehicles/v1', PLANNER, { ...BUS, busnr: '900 001', kortNr: 61 })).status).toBe(200);
    expect(techniek.rijen.vehicles).toHaveLength(5);
    expect(logboek().map(([, actie]) => actie)).toEqual(['Voertuig bijgewerkt']);
  });

  it('een veld dat niet klopt: de fout staat bij het veld en er wordt niets bewaard', async () => {
    for (const [methode, pad] of [['POST', '/api/vehicles'], ['PUT', '/api/vehicles/v1']]) {
      expect(await vraag(methode, pad, PLANNER, { ...BUS, busnr: ' ', type: 'boot' })).toMatchObject({
        status: 400, json: { error: 'Ongeldige invoer', details: 'busnummer: Vul het busnummer in', veldfouten: { busnr: 'Vul het busnummer in', type: 'Kies een type' } },
      });
    }
    expect(techniek.vragen).toEqual([]);
  });

  it('verwijderen kan zolang er niets aan het voertuig hangt', async () => {
    expect(await vraag('DELETE', '/api/vehicles/v1', PLANNER)).toMatchObject({ status: 200, json: { success: true } });
    expect(ids(techniek.rijen.vehicles as any)).toEqual(['v2', 'v3', 'v4', 'v5']);
    expect(logboek()).toEqual([['system', 'Voertuig verwijderd', 'Bus 61 (900 001).', 'Pieter Planner']]);
    expect(await vraag('DELETE', '/api/vehicles/v1', PLANNER)).toMatchObject({ status: 404, json: GEEN_VOERTUIG });
    expect(mem.activity).toHaveLength(1);
  });

  it.each([['een melding', 'vehicle_defects', melding('d1', { vehicle_id: 'v1' })], ['een werk', 'vehicle_work', werk('w1', { vehicle_id: 'v1' })]] as const)('met %s eraan blijft het voertuig staan', async (_wat, tabel, rij) => {
    techniek.rijen[tabel] = [rij];
    expect(await vraag('DELETE', '/api/vehicles/v1', ADMIN)).toMatchObject({
      status: 409, json: { error: 'Dit voertuig heeft meldingen of werkprestaties. Zet het op “Uit dienst” in plaats van het te verwijderen.' },
    });
    expect(techniek.rijen.vehicles).toHaveLength(5);
    expect(mem.activity).toEqual([]);
  });
});

describe('de vervaldata van de voertuigen', () => {
  const zet = (body: unknown, token = TECHNIEKER, id = 'v1') => vraag('PUT', `/api/vehicles/${id}/vervaldata`, token, body);

  it('zetten, verzetten en weghalen, met de datum en de soort in het logboek', async () => {
    expect(await zet({ soort: 'keuring', validUntil: '2027-01-31', opmerking: 'Halle' })).toMatchObject({ status: 200, json: { success: true } });
    expect(await zet({ soort: 'tachograaf', validUntil: '2027-02-28' }, PLANNER)).toMatchObject({ status: 200, json: { success: true } });
    expect(techniek.rijen.vehicle_expiries).toEqual([
      { vehicle_id: 'v1', soort: 'keuring', valid_until: '2027-01-31', opmerking: 'Halle', updated_by: '5', updated_at: '2026-06-15T10:00:00.000Z' },
      { vehicle_id: 'v1', soort: 'tachograaf', valid_until: '2027-02-28', opmerking: null, updated_by: '2', updated_at: '2026-06-15T10:00:00.000Z' },
    ]);
    expect((await zet({ soort: 'keuring', validUntil: '2028-01-31' }, OOK_TECHNIEKER)).status).toBe(200);
    const beide = [{ vehicleId: 'v1', soort: 'keuring', validUntil: '2028-01-31', opmerking: null }, { vehicleId: 'v1', soort: 'tachograaf', validUntil: '2027-02-28', opmerking: null }];
    for (const token of [TECHNIEKER, OOK_TECHNIEKER, PLANNER, ADMIN]) expect(await lees('/api/vehicle-expiries', token), token).toEqual(beide);

    // Een lege datum haalt die ene soort weg.
    expect(await zet({ soort: 'keuring', validUntil: '' }, ADMIN)).toMatchObject({ status: 200, json: { success: true } });
    expect(await lees('/api/vehicle-expiries', ADMIN)).toEqual([beide[1]]);
    expect(logboek()).toEqual([
      ['system', 'Vervaldatum voertuig bijgewerkt', 'Bus 61: Keuring SBAT geldig tot 31/01/2027.', 'Tom Technieker'],
      ['system', 'Vervaldatum voertuig bijgewerkt', 'Bus 61: Tachograaf en snelheidsbegrenzer geldig tot 28/02/2027.', 'Pieter Planner'],
      ['system', 'Vervaldatum voertuig bijgewerkt', 'Bus 61: Keuring SBAT geldig tot 31/01/2028.', 'Chauffeur B'],
      ['system', 'Vervaldatum voertuig verwijderd', 'Bus 61: Keuring SBAT, datum verwijderd.', 'Annelies Admin'],
    ]);
  });

  it('een soort of een datum die niet bestaat, of een onbekend voertuig: er wijzigt niets', async () => {
    expect(await zet({ soort: 'banden', validUntil: '2027-02-30' })).toMatchObject({
      status: 400, json: { error: 'Ongeldige invoer', veldfouten: { soort: 'Onbekende soort vervaldatum', validUntil: 'Ongeldige datum' } },
    });
    expect(await zet({ soort: 'keuring', validUntil: '2027-01-31' }, TECHNIEKER, 'v9')).toMatchObject({ status: 404, json: GEEN_VOERTUIG });
    expect(techniek.rijen.vehicle_expiries).toEqual([]);
    expect(mem.activity).toEqual([]);
  });
});

describe('het gele boek lezen', () => {
  beforeEach(() => {
    techniek.rijen.vehicle_defects = [
      melding('a', { gemeld_op: '2026-06-01T08:00:00+00:00' }),
      melding('b', { gemeld_op: '2026-06-02T08:00:00+00:00', status: 'uitgevoerd', uitgevoerd_door: '5', uitgevoerd_op: '2026-06-03', vehicle_id: 'v4' }),
      melding('c', { gemeld_op: '2026-06-03T08:00:00+00:00', gemeld_door: '5' }),
      melding('d', { gemeld_op: '2026-06-04T08:00:00+00:00', gemeld_door: '5', status: 'geannuleerd' }),
      melding('e', { gemeld_op: '2026-06-05T08:00:00+00:00', gemeld_door: '99' }),
    ];
  });

  it.each([
    ['', ['e', 'c', 'a']], ['?status=open', ['e', 'c', 'a']], ['?status=alles', ['e', 'd', 'c', 'b', 'a']], ['?status=uitgevoerd', ['b']], ['?status=geannuleerd', ['d']],
    ['?status=iets', ['e', 'c', 'a']], ['?status=alles&vehicleId=v4', ['b']], ['?status=alles&vehicleId=%20', ['e', 'd', 'c', 'b', 'a']], ['?status=alles&sinds=2026-06-03', ['e', 'd', 'c']],
    ['?status=alles&sinds=3%20juni', ['e', 'd', 'c', 'b', 'a']], ['?status=alles&limit=2', ['e', 'd']], ['?status=alles&limit=veel', ['e', 'd', 'c', 'b', 'a']],
    // Eigen meldingen: standaard in elke stand.
    ['?mijn=1', ['d', 'c']], ['?mijn=1&status=open', ['c']], ['?mijn=ja', ['e', 'c', 'a']],
  ])('een technieker vraagt %j', async (deel, verwacht) => {
    expect(ids(await lees(`/api/defecten${deel}`, TECHNIEKER))).toEqual(verwacht);
  });

  it('een chauffeur krijgt altijd alleen de eigen meldingen, in elke stand', async () => {
    expect(ids(await lees('/api/defecten', CHAUFFEUR))).toEqual(['b', 'a']);
    expect(ids(await lees('/api/defecten?mijn=0&status=alles&limit=10', CHAUFFEUR))).toEqual(['b', 'a']);
    expect(ids(await lees('/api/defecten?status=open', CHAUFFEUR))).toEqual(['a']);
  });

  it('elke melding draagt de namen van wie ze meldde en wie ze afhandelde', async () => {
    const lijst = await lees('/api/defecten?status=alles', ADMIN);
    expect(await lees('/api/defecten?status=alles', OOK_TECHNIEKER)).toEqual(lijst);
    expect(lijst.map((d: any) => [d.id, d.gemeldDoorNaam, d.uitgevoerdDoorNaam])).toEqual([
      ['e', undefined, undefined], ['d', 'Tom Technieker', undefined], ['c', 'Tom Technieker', undefined], ['b', 'Chauffeur A', 'Tom Technieker'], ['a', 'Chauffeur A', undefined],
    ]);
    expect(lijst[3]).toEqual({
      id: 'b', vehicleId: 'v4', busnr: 'Bestelwagen T', kortNr: 64, gemeldOp: '2026-06-02T08:00:00+00:00', gemeldDoor: '3', gemeldDoorNaam: 'Chauffeur A', werktype: 'T', omschrijving: 'Melding b',
      status: 'uitgevoerd', uitgevoerdOp: '2026-06-03', uitgevoerdDoor: '5', uitgevoerdDoorNaam: 'Tom Technieker', uitgevoerdWerk: null, manuren: null, opmerking: null, updatedAt: '2026-06-10T08:00:00+00:00',
    });
  });

  it('het aantal open meldingen', async () => {
    for (const token of [TECHNIEKER, OOK_TECHNIEKER, PLANNER, ADMIN]) expect(await lees('/api/defecten/aantal-open', token), token).toEqual({ open: 3 });
  });
});

describe('een defect melden', () => {
  const meld = (velden: Record<string, unknown> = {}, token = CHAUFFEUR) => vraag('POST', '/api/defecten', token, { vehicleId: 'v1', werktype: 'T', omschrijving: 'Lamp stuk', ...velden });

  it('de melding staat open op naam van de melder, en komt in het logboek', async () => {
    const { status, json } = await meld({ omschrijving: '  Lamp stuk  ', gemeldDoor: '4', status: 'uitgevoerd' });
    expect(status).toBe(201);
    expect(json).toEqual({
      id: expect.any(String), vehicleId: 'v1', busnr: '900 001', kortNr: 61, gemeldOp: '2026-06-15T10:00:00.000Z', gemeldDoor: '3', gemeldDoorNaam: 'Chauffeur A', werktype: 'T', omschrijving: 'Lamp stuk',
      status: 'open', uitgevoerdOp: null, uitgevoerdDoor: null, uitgevoerdWerk: null, manuren: null, opmerking: null, updatedAt: '2026-06-15T10:00:00.000Z',
    });
    expect(techniek.geschreven).toEqual([{ vehicle_id: 'v1', gemeld_door: '3', werktype: 'T', omschrijving: 'Lamp stuk', status: 'open' }]);
    expect(logboek()).toEqual([['system', 'Defect gemeld', 'Bus 61: Techniek, Lamp stuk', 'Chauffeur A']]);
  });

  it.each([['T', 'Techniek'], ['I', 'Interieur'], ['C', 'Carrosserie']])('soort %s gaat naar elke technieker die nog werkt, ook naar een chauffeur die technieker is', async (werktype, soort) => {
    await meld({ werktype });
    expect(meldingen()).toEqual([{
      aan: ['4', '5', '6'], title: 'Bus 61: nieuwe melding in het gele boek', body: `${soort}, gemeld door Chauffeur A: Lamp stuk`, url: '/?view=defecten', soort: 'techniek',
    }]);
  });

  it('een melding voor De Lijn gaat ook naar de planner en de beheerder', async () => {
    await meld({ werktype: 'L', vehicleId: 'v2' });
    expect(meldingen()).toEqual([{
      aan: ['1', '2', '4', '5', '6'], title: 'Schoolbus T: nieuwe melding in het gele boek', body: 'Lijn, gemeld door Chauffeur A: Lamp stuk', url: '/?view=defecten', soort: 'techniek',
    }]);
  });

  it('wie meldt, krijgt zelf geen bericht', async () => {
    await meld({}, TECHNIEKER);
    await meld({ werktype: 'L' }, PLANNER);
    expect(meldingen().map((m) => m.aan)).toEqual([['4', '6'], ['1', '4', '5', '6']]);
  });

  it('een lange omschrijving wordt helemaal bewaard, en ingekort in het logboek en in het bericht', async () => {
    const lang = 'abcdefghij'.repeat(50);
    expect((await meld({ omschrijving: lang })).json.omschrijving).toBe(lang);
    expect(logboek()[0][2]).toBe(`Bus 61: Techniek, ${lang.slice(0, 120)}`);
    expect(meldingen()[0].body).toBe(`Techniek, gemeld door Chauffeur A: ${lang.slice(0, 140)}`);
    expect(await meld({ omschrijving: `${lang}k` })).toMatchObject({ status: 400, json: { veldfouten: { omschrijving: 'Hooguit 500 tekens' } } });
  });

  it.each([['een bus die niet bestaat', 'v9'], ['een bus uit dienst', 'v3']])('%s wordt geweigerd, voor iedereen', async (_wat, vehicleId) => {
    for (const token of [CHAUFFEUR, TECHNIEKER, ADMIN]) {
      expect(await meld({ vehicleId }, token), token).toMatchObject({
        status: 400, json: { error: 'Ongeldige invoer', details: 'Kies een bestaande bus.', veldfouten: { vehicleId: 'Kies een bestaande bus' } },
      });
    }
    expect([techniek.geschreven, mem.activity, mem.pushesSent]).toEqual([[], [], []]);
  });

  it('een privéwagen kan niet voor een chauffeur, wel voor de garage en de staf', async () => {
    expect(await meld({ vehicleId: 'v5' })).toMatchObject({
      status: 400, json: { error: 'Ongeldige invoer', details: 'Op een privéwagen kan je geen defect melden.', veldfouten: { vehicleId: 'Kies een bus of bedrijfswagen' } },
    });
    expect([techniek.geschreven, mem.activity, mem.pushesSent]).toEqual([[], [], []]);
    for (const token of [OOK_TECHNIEKER, TECHNIEKER, PLANNER]) expect((await meld({ vehicleId: 'v5' }, token)).status, token).toBe(201);
    // Een bedrijfswagen en een reserve kunnen wel.
    for (const vehicleId of ['v4', 'v2']) expect((await meld({ vehicleId })).status, vehicleId).toBe(201);
  });

  it('lukt het bericht niet, dan staat de melding er toch', async () => {
    const stil = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    spionnen.push(stil);
    await spioneer(import('../../api/_lib/push.js'), 'sendPushToUsers', async () => { throw new Error('geen verbinding'); });
    expect((await meld()).status).toBe(201);
    expect(stil.mock.calls).toEqual([['[techniek] push nieuwe melding mislukt:', 'geen verbinding']]);
    expect(techniek.rijen.vehicle_defects).toHaveLength(1);
  });
});

describe('een melding afhandelen', () => {
  beforeEach(() => { techniek.rijen.vehicle_defects = [melding('d1', { omschrijving: 'Lamp stuk' })]; });
  const wijzig = (body: unknown, token = TECHNIEKER, id = 'd1') => vraag('PATCH', `/api/defecten/${id}`, token, body);
  const rij = () => { const { status, uitgevoerd_door: door, uitgevoerd_op: op } = techniek.rijen.vehicle_defects[0]; return [status, door, op]; };

  it('uitgevoerd: wie en wanneer komen erbij, met het antwoord, de logregel en het bericht aan de melder', async () => {
    const { status, json } = await wijzig({ status: 'uitgevoerd', uitgevoerdWerk: 'Lamp vervangen', manuren: 0.5, opmerking: 'Let op de andere' });
    expect(status).toBe(200);
    expect(json).toMatchObject({
      id: 'd1', busnr: '900 001', status: 'uitgevoerd', uitgevoerdDoor: '5', uitgevoerdDoorNaam: 'Tom Technieker', gemeldDoorNaam: 'Chauffeur A', uitgevoerdOp: '2026-06-15',
      uitgevoerdWerk: 'Lamp vervangen', manuren: 0.5, opmerking: 'Let op de andere',
    });
    expect(rij()).toEqual(['uitgevoerd', '5', '2026-06-15']);
    expect(logboek()).toEqual([['system', 'Melding uitgevoerd', 'Bus 61: Lamp stuk → Lamp vervangen', 'Tom Technieker']]);
    expect(meldingen()).toEqual([{ aan: ['3'], title: 'Bus 61: je melding is afgehandeld', body: 'Lamp vervangen', url: '/?view=mijn-dag', soort: 'techniek' }]);
  });

  it.each([
    ['net na middernacht in de zomer', '2026-06-15T22:15:00Z', '2026-06-16'],
    ['net na middernacht in de winter', '2026-12-14T23:15:00Z', '2026-12-15'],
    ['net voor middernacht in de winter', '2026-12-14T22:45:00Z', '2026-12-14'],
  ])('zonder datum is het de dag in Brussel: %s', async (_wat, moment, dag) => {
    zetKlok(moment);
    await wijzig({ status: 'uitgevoerd' });
    expect(rij()).toEqual(['uitgevoerd', '5', dag]);
  });

  it('een datum die de technieker invult blijft, een lege wordt vandaag', async () => {
    await wijzig({ status: 'uitgevoerd', uitgevoerdOp: '2026-06-12' });
    expect(rij()).toEqual(['uitgevoerd', '5', '2026-06-12']);
    await wijzig({ status: 'uitgevoerd', uitgevoerdOp: '' }, PLANNER);
    expect(rij()).toEqual(['uitgevoerd', '2', '2026-06-15']);
  });

  it('opnieuw open: wie en wanneer gaan weg, en de melder krijgt geen bericht', async () => {
    techniek.rijen.vehicle_defects = [melding('d1', { omschrijving: 'Lamp stuk', status: 'uitgevoerd', uitgevoerd_door: '6', uitgevoerd_op: '2026-06-12', uitgevoerd_werk: 'Lamp vervangen' })];
    // Ook als het scherm nog een datum meestuurt.
    expect((await wijzig({ status: 'open', uitgevoerdOp: '2026-06-12' }, OOK_TECHNIEKER)).json).toMatchObject({ status: 'open', uitgevoerdDoor: null, uitgevoerdOp: null, uitgevoerdWerk: 'Lamp vervangen' });
    expect(rij()).toEqual(['open', null, null]);
    expect(logboek()).toEqual([['system', 'Melding open', 'Bus 61: Lamp stuk', 'Chauffeur B']]);
    expect(mem.pushesSent).toEqual([]);
  });

  it('opnieuw open en dan zonder manuren afgehandeld: vandaag blijven de manuren van de vorige keer staan', async () => {
    await wijzig({ status: 'uitgevoerd', uitgevoerdWerk: 'Lamp vervangen', manuren: 2 });
    await wijzig({ status: 'open' });
    // Zo stuurt het venster een leeg veld. De uitleg gaat weg, de manuren niet: een leeg getal telt als niet meegestuurd.
    expect((await wijzig({ status: 'uitgevoerd', uitgevoerdOp: '2026-06-15', uitgevoerdWerk: null, manuren: null })).json).toMatchObject({ uitgevoerdWerk: null, manuren: 2 });
  });

  it('wat er verder aan de melding wijzigt, geeft geen logregel en geen bericht, ook niet als ze al uitgevoerd was', async () => {
    expect((await wijzig({ omschrijving: 'Lamp links stuk', werktype: 'L', opmerking: '', manuren: 0 })).json).toMatchObject({ omschrijving: 'Lamp links stuk', werktype: 'L', opmerking: null, manuren: 0, status: 'open' });
    expect(rij()).toEqual(['open', null, null]);
    techniek.rijen.vehicle_defects[0].status = 'uitgevoerd';
    expect((await wijzig({ status: 'uitgevoerd', uitgevoerdWerk: 'Lamp vervangen' })).status).toBe(200);
    expect([mem.activity, mem.pushesSent]).toEqual([[], []]);
  });

  it('zonder uitleg noemt het bericht de soort en de melding, en lange teksten worden ingekort', async () => {
    const lang = 'abcdefghij'.repeat(50);
    techniek.rijen.vehicle_defects = [melding('d1', { omschrijving: lang, werktype: 'C' }), melding('d2', { omschrijving: lang })];
    await wijzig({ status: 'uitgevoerd' });
    await wijzig({ status: 'uitgevoerd', uitgevoerdWerk: lang }, TECHNIEKER, 'd2');
    expect(meldingen().map((m) => m.body)).toEqual([`Carrosserie: ${lang.slice(0, 120)}`, lang.slice(0, 140)]);
    expect(logboek().map((r) => r[2])).toEqual([`Bus 61: ${lang.slice(0, 100)}`, `Bus 61: ${lang.slice(0, 100)} → ${lang.slice(0, 100)}`]);
  });

  it('wie de eigen melding afhandelt, krijgt geen bericht; annuleren geeft er ook geen', async () => {
    techniek.rijen.vehicle_defects = [melding('d1', { gemeld_door: '5' }), melding('d2')];
    await wijzig({ status: 'uitgevoerd' });
    await wijzig({ status: 'geannuleerd' }, PLANNER, 'd2');
    expect(mem.pushesSent).toEqual([]);
    expect(logboek().map((r) => r[1])).toEqual(['Melding uitgevoerd', 'Melding geannuleerd']);
  });

  it.each([['5', '/?view=defecten'], ['4', '/?view=defecten'], ['2', '/?view=defecten'], ['3', '/?view=mijn-dag'], ['99', '/?view=mijn-dag']])('het bericht aan melder %s opent %s', async (melder, url) => {
    techniek.rijen.vehicle_defects = [melding('d1', { gemeld_door: melder })];
    await wijzig({ status: 'uitgevoerd' }, ADMIN);
    expect(meldingen()).toMatchObject([{ aan: [melder], url }]);
  });

  it('een chauffeur mag alleen de eigen open melding annuleren, zonder er iets anders bij te doen', async () => {
    techniek.rijen.vehicle_defects = [melding('d1'), melding('d2', { gemeld_door: '4' }), melding('d3', { status: 'uitgevoerd' })];
    for (const [id, body] of [
      ['d2', { status: 'geannuleerd' }], ['d3', { status: 'geannuleerd' }], ['d1', { status: 'uitgevoerd' }], ['d1', { status: 'open' }], ['d1', {}],
      ['d1', { omschrijving: 'Iets anders' }], ['d1', { status: 'geannuleerd', opmerking: 'Al in orde' }],
    ] as const) expect(await wijzig(body, CHAUFFEUR, id), JSON.stringify([id, body])).toMatchObject({ status: 403, json: EIGEN_MELDING });
    expect(techniek.geschreven).toEqual([]);

    expect((await wijzig({ status: 'geannuleerd' }, CHAUFFEUR)).json).toMatchObject({ id: 'd1', status: 'geannuleerd' });
    expect(logboek()).toEqual([['system', 'Melding geannuleerd', 'Bus 61: Melding d1', 'Chauffeur A']]);
    expect(mem.pushesSent).toEqual([]);
  });

  it('een melding die niet bestaat, of een waarde die niet klopt', async () => {
    for (const token of [CHAUFFEUR, TECHNIEKER]) expect(await wijzig({ status: 'geannuleerd' }, token, 'd9'), token).toMatchObject({ status: 404, json: { error: 'Melding niet gevonden.' } });
    expect(await wijzig({ status: 'klaar', manuren: -1 })).toMatchObject({ status: 400, json: { error: 'Ongeldige invoer', veldfouten: { status: 'Kies een status', manuren: 'Niet negatief' } } });
    expect(techniek.geschreven).toEqual([]);
  });

  it('verdwijnt de melding terwijl de technieker ze bewaart, dan zegt het antwoord dat', async () => {
    techniek.faalt = (soort) => { if (soort === 'wijzig') techniek.rijen.vehicle_defects = []; return null; };
    expect(await wijzig({ status: 'uitgevoerd' })).toMatchObject({ status: 404, json: { error: 'Melding niet gevonden.' } });
    expect([mem.activity, mem.pushesSent]).toEqual([[], []]);
  });

  it('lukt het bericht aan de melder niet, dan blijft de afhandeling staan', async () => {
    const stil = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    spionnen.push(stil);
    await spioneer(import('../../api/_lib/push.js'), 'sendPushToUsers', async () => { throw new Error('geen verbinding'); });
    expect((await wijzig({ status: 'uitgevoerd' })).status).toBe(200);
    expect(stil.mock.calls).toEqual([['[techniek] push afgehandeld mislukt:', 'geen verbinding']]);
    expect(rij()).toEqual(['uitgevoerd', '5', '2026-06-15']);
  });
});

describe('de werkprestaties', () => {
  beforeEach(() => {
    techniek.rijen.vehicle_work = [
      werk('a', { datum: '2026-06-01', vehicle_id: 'v1' }),
      werk('b', { datum: '2026-06-02', vehicle_id: 'v1', mecanicien_id: '6' }),
      werk('c', { datum: '2026-06-03', mecanicien_id: '99' }),
      werk('d', { datum: '2026-06-04', vehicle_id: 'v4', mecanicien_id: '4' }),
    ];
  });

  it.each([
    ['', ['d', 'c', 'b', 'a']], ['?mecanicienId=6', ['b']], ['?mecanicienId=%20', ['d', 'c', 'b', 'a']], ['?van=2026-06-02&tot=2026-06-03', ['c', 'b']], ['?van=gisteren&tot=2026-6-3', ['d', 'c', 'b', 'a']],
    ['?vehicleId=v1', ['b', 'a']], ['?vehicleId=%20', ['d', 'c', 'b', 'a']], ['?limit=1', ['d']], ['?limit=veel', ['d', 'c', 'b', 'a']],
  ])('de staf vraagt %j', async (deel, verwacht) => {
    for (const token of [PLANNER, ADMIN]) expect(ids(await lees(`/api/werkprestaties${deel}`, token)), token).toEqual(verwacht);
  });

  it('een technieker krijgt alleen het eigen werk, wat er ook gevraagd wordt', async () => {
    for (const deel of ['', '?mecanicienId=6', '?mecanicienId=']) expect(ids(await lees(`/api/werkprestaties${deel}`, TECHNIEKER)), deel).toEqual(['a']);
    expect(ids(await lees('/api/werkprestaties', OOK_TECHNIEKER))).toEqual(['d']);
  });

  it('elk werk draagt de naam van de technieker en de bus', async () => {
    const lijst = await lees('/api/werkprestaties', ADMIN);
    expect(lijst.map((w: any) => [w.id, w.mecanicienNaam, w.busnr, w.kortNr])).toEqual([['d', 'Chauffeur B', 'Bestelwagen T', 64], ['c', undefined, null, null], ['b', 'Tina Technieker', '900 001', 61], ['a', 'Tom Technieker', '900 001', 61]]);
  });

  it('de werken aan één bus zijn er voor elke technieker allemaal, van wie ook', async () => {
    for (const token of [TECHNIEKER, OOK_TECHNIEKER, PLANNER, ADMIN]) {
      expect((await lees('/api/vehicles/v1/werken', token)).map((w: any) => [w.id, w.mecanicienNaam]), token).toEqual([['b', 'Tina Technieker'], ['a', 'Tom Technieker']]);
    }
    for (const [deel, verwacht] of [['?van=2026-06-02', ['b']], ['?tot=2026-06-01', ['a']], ['?van=gisteren&tot=2026-6-1', ['b', 'a']], ['?limit=1', ['b']], ['?limit=veel', ['b', 'a']]] as const) {
      expect(ids(await lees(`/api/vehicles/v1/werken${deel}`, TECHNIEKER)), deel).toEqual(verwacht);
    }
    expect(await vraag('GET', '/api/vehicles/v9/werken', TECHNIEKER)).toMatchObject({ status: 404, json: GEEN_VOERTUIG });

    // Zonder grens komen er duizend mee, de nieuwste eerst.
    techniek.rijen.vehicle_work.push(...Array.from({ length: 1100 }, (_, i) => werk(`oud-${i}`, { vehicle_id: 'v1', datum: '2026-05-01' })));
    const alle = await lees('/api/vehicles/v1/werken', TECHNIEKER);
    expect([alle.length, ids(alle.slice(0, 2))]).toEqual([1000, ['b', 'a']]);
  });

  it('een werk registreren: een technieker altijd op eigen naam, de staf ook voor een ander', async () => {
    expect((await vraag('POST', '/api/werkprestaties', TECHNIEKER, { ...WERK, mecanicienId: '6' })).json).toMatchObject({ mecanicienId: '5', mecanicienNaam: 'Tom Technieker' });
    expect((await vraag('POST', '/api/werkprestaties', PLANNER, { ...WERK, vehicleId: '', mecanicienId: '6', werkcode: 'A', werkuren: 0.25 })).json).toMatchObject({ mecanicienId: '6', mecanicienNaam: 'Tina Technieker', vehicleId: null });
    techniek.rijen.vehicle_defects = [melding('d1', { vehicle_id: 'v2' })];
    const { status, json } = await vraag('POST', '/api/werkprestaties', ADMIN, { ...WERK, vehicleId: 'v2', beginTijd: '08:00', eindeTijd: '09:30', kmstand: 1000, defectId: 'd1' });
    expect(status).toBe(201);
    expect(json).toEqual({
      id: expect.any(String), datum: '2026-06-15', mecanicienId: '1', mecanicienNaam: 'Annelies Admin', vehicleId: 'v2', busnr: 'Schoolbus T', kortNr: null, werkcode: 'H', omschrijving: 'Lamp vervangen',
      beginTijd: '08:00', eindeTijd: '09:30', werkuren: 1.5, kmstand: 1000, defectId: 'd1', createdAt: '2026-06-15T10:00:00.000Z',
    });
    expect(techniek.rijen.vehicle_work.slice(4).map((w) => [w.mecanicien_id, w.vehicle_id])).toEqual([['5', 'v1'], ['6', null], ['1', 'v2']]);
    expect(logboek()).toEqual([
      ['system', 'Werkprestatie geregistreerd', '15/06/2026: Bus 61, H, 1.5 u.', 'Tom Technieker'],
      ['system', 'Werkprestatie geregistreerd', '15/06/2026: garage, A, 0.25 u.', 'Pieter Planner'],
      ['system', 'Werkprestatie geregistreerd', '15/06/2026: Schoolbus T, H, 1.5 u.', 'Annelies Admin'],
    ]);
    expect(mem.pushesSent).toEqual([]);
  });

  it('een werk wijzigen: een technieker alleen het eigen, en het blijft op dezelfde naam', async () => {
    expect((await vraag('PUT', '/api/werkprestaties/a', TECHNIEKER, { ...WERK, mecanicienId: '6' })).json).toMatchObject({ id: 'a', omschrijving: 'Lamp vervangen', werkuren: 1.5, mecanicienId: '5', mecanicienNaam: 'Tom Technieker' });
    expect(await vraag('PUT', '/api/werkprestaties/b', TECHNIEKER, WERK)).toMatchObject({ status: 403, json: { error: 'Je kunt alleen je eigen werkprestaties bewerken.' } });
    // De staf mag elk werk wijzigen. Zonder naam blijft het van wie het was, met een naam gaat het over.
    expect((await vraag('PUT', '/api/werkprestaties/b', PLANNER, WERK)).json).toMatchObject({ id: 'b', mecanicienId: '6' });
    expect((await vraag('PUT', '/api/werkprestaties/c', ADMIN, { ...WERK, mecanicienId: '6' })).json).toMatchObject({ id: 'c', mecanicienId: '6', mecanicienNaam: 'Tina Technieker' });
    expect(await vraag('PUT', '/api/werkprestaties/w9', ADMIN, WERK)).toMatchObject({ status: 404, json: GEEN_WERK });
    expect(techniek.rijen.vehicle_work.map((w) => [w.id, w.mecanicien_id, w.omschrijving])).toEqual([['a', '5', 'Lamp vervangen'], ['b', '6', 'Lamp vervangen'], ['c', '6', 'Lamp vervangen'], ['d', '4', 'Werk d']]);
    // Een wijziging staat vandaag niet in het logboek.
    expect(mem.activity).toEqual([]);
  });

  it('een werk verwijderen: een technieker alleen het eigen, met een regel in het logboek', async () => {
    expect(await vraag('DELETE', '/api/werkprestaties/b', TECHNIEKER)).toMatchObject({ status: 403, json: { error: 'Je kunt alleen je eigen werkprestaties verwijderen.' } });
    expect(await vraag('DELETE', '/api/werkprestaties/w9', TECHNIEKER)).toMatchObject({ status: 404, json: GEEN_WERK });
    expect(techniek.rijen.vehicle_work).toHaveLength(4);
    expect(await vraag('DELETE', '/api/werkprestaties/a', TECHNIEKER)).toMatchObject({ status: 200, json: { success: true } });
    expect(await vraag('DELETE', '/api/werkprestaties/b', PLANNER)).toMatchObject({ status: 200, json: { success: true } });
    expect(ids(techniek.rijen.vehicle_work as any)).toEqual(['c', 'd']);
    expect(logboek()).toEqual([
      ['system', 'Werkprestatie verwijderd', '01/06/2026: H, 1 u.', 'Tom Technieker'],
      ['system', 'Werkprestatie verwijderd', '02/06/2026: H, 1 u.', 'Pieter Planner'],
    ]);
  });

  it('een bus die niet bestaat of een veld dat niet klopt: er wordt niets bewaard', async () => {
    const geenBus = { status: 400, json: { error: 'Ongeldige invoer', details: 'Kies een bestaande bus.', veldfouten: { vehicleId: 'Kies een bestaande bus' } } };
    for (const [methode, pad] of [['POST', '/api/werkprestaties'], ['PUT', '/api/werkprestaties/a']]) {
      expect(await vraag(methode, pad, TECHNIEKER, { ...WERK, vehicleId: 'v9' }), methode).toMatchObject(geenBus);
      expect(await vraag(methode, pad, TECHNIEKER, { ...WERK, werkcode: 'Z', werkuren: 25 }), methode).toMatchObject({ status: 400, json: { veldfouten: { werkcode: 'Kies een werkcode', werkuren: 'Hooguit 24 uur per dag' } } });
    }
    expect(techniek.rijen.vehicle_work.map((w) => w.omschrijving)).toEqual(['Werk a', 'Werk b', 'Werk c', 'Werk d']);
    expect(mem.activity).toEqual([]);
  });

  it('verdwijnt een werk terwijl iemand het wijzigt, dan zegt het antwoord dat', async () => {
    techniek.faalt = (soort) => { if (soort === 'wijzig') techniek.rijen.vehicle_work = []; return null; };
    expect(await vraag('PUT', '/api/werkprestaties/a', TECHNIEKER, WERK)).toMatchObject({ status: 404, json: GEEN_WERK });
  });
});

describe('het jaarrapport van de werkprestaties', () => {
  const statistiek = (deel = '', token = ADMIN) => lees(`/api/werkprestaties/rapport${deel}`, token);
  /** De velden van vóór de statistiek: een tabblad dat nog open stond, leest precies deze. */
  const rapport = async (deel = '', token = ADMIN) => { const { telling, ...rest } = await statistiek(deel, token); expect(telling, deel).toBeTruthy(); return rest; };

  it('telt de uren per bus, per technieker en per soort werk, elk per kwartaal, de meeste uren eerst', async () => {
    techniek.rijen.vehicle_work = [
      // De eerste en de laatste dag van elk kwartaal.
      werk('a', { datum: '2026-01-01', vehicle_id: 'v1', werkuren: 1 }), werk('b', { datum: '2026-03-31', vehicle_id: 'v1', werkuren: 2 }),
      werk('c', { datum: '2026-04-01', vehicle_id: 'v1', werkuren: 4 }), werk('d', { datum: '2026-06-30', vehicle_id: 'v2', werkuren: 8, mecanicien_id: '6', werkcode: 'O' }),
      werk('e', { datum: '2026-07-01', vehicle_id: 'v2', werkuren: 16, mecanicien_id: '6', werkcode: 'O' }), werk('f', { datum: '2026-09-30', werkuren: 0.5, mecanicien_id: '99', werkcode: 'A' }),
      werk('g', { datum: '2026-10-01', werkuren: 0.25, mecanicien_id: '99', werkcode: 'A' }), werk('h', { datum: '2026-12-31', vehicle_id: 'v1', werkuren: 3 }),
      // Een ander jaar telt niet mee.
      werk('i', { datum: '2025-12-31', werkuren: 100 }), werk('j', { datum: '2027-01-01', werkuren: 100 }),
    ];
    const verwacht = {
      jaar: 2026, totaalUren: 34.75, aantal: 8,
      perBus: [
        { label: 'Schoolbus T', uren: 24, aantal: 2, perKwartaal: [0, 8, 16, 0] },
        { label: 'Bus 61', uren: 10, aantal: 4, perKwartaal: [3, 4, 0, 3] },
        { label: 'Garage / algemeen', uren: 0.75, aantal: 2, perKwartaal: [0, 0, 0.5, 0.25] },
      ],
      perMecanicien: [
        { label: 'Tina Technieker', uren: 24, aantal: 2, perKwartaal: [0, 8, 16, 0] },
        { label: 'Tom Technieker', uren: 10, aantal: 4, perKwartaal: [3, 4, 0, 3] },
        // Wie niet meer in de lijst staat, staat er met het nummer.
        { label: '99', uren: 0.75, aantal: 2, perKwartaal: [0, 0, 0.5, 0.25] },
      ],
      perWerkcode: [{ werkcode: 'O', uren: 24, aantal: 2 }, { werkcode: 'H', uren: 10, aantal: 4 }, { werkcode: 'A', uren: 0.75, aantal: 2 }],
    };
    for (const token of [PLANNER, ADMIN]) expect(await rapport('?jaar=2026', token), token).toEqual(verwacht);
  });

  it('rondt af op twee cijfers, zonder resten van het optellen', async () => {
    techniek.rijen.vehicle_work = [0.1, 0.2, 0.335, 1.1].map((werkuren, i) => werk(`w${i}`, { vehicle_id: 'v1', werkuren }));
    const uit = await rapport();
    expect(uit.totaalUren).toBe(1.74);
    expect(uit.perBus).toEqual([{ label: 'Bus 61', uren: 1.74, aantal: 4, perKwartaal: [0, 1.74, 0, 0] }]);
    expect(uit.perMecanicien).toEqual([{ label: 'Tom Technieker', uren: 1.74, aantal: 4, perKwartaal: [0, 1.74, 0, 0] }]);
    expect(uit.perWerkcode).toEqual([{ werkcode: 'H', uren: 1.74, aantal: 4 }]);
  });

  it('een technieker krijgt alleen het eigen werk', async () => {
    techniek.rijen.vehicle_work = [werk('a', { werkuren: 2 }), werk('b', { mecanicien_id: '6', werkuren: 3 }), werk('c', { mecanicien_id: '4', werkuren: 4 })];
    expect(await rapport('', TECHNIEKER)).toMatchObject({ totaalUren: 2, aantal: 1, perMecanicien: [{ label: 'Tom Technieker' }] });
    expect(await rapport('', OOK_TECHNIEKER)).toMatchObject({ totaalUren: 4, aantal: 1, perMecanicien: [{ label: 'Chauffeur B' }] });
    expect(await rapport('', PLANNER)).toMatchObject({ totaalUren: 9, aantal: 3 });
  });

  it('een technieker krijgt ook in de telling alleen het eigen werk: in beide jaren, en zonder de naam van een collega of een bus waaraan alleen een ander werkte', async () => {
    techniek.rijen.vehicle_work = [
      werk('a', { vehicle_id: 'v1', werkuren: 2 }), werk('b', { vehicle_id: 'v2', mecanicien_id: '6', werkuren: 3 }), werk('c', { vehicle_id: 'v4', mecanicien_id: '4', werkuren: 4 }),
      werk('d', { datum: '2025-03-02', vehicle_id: 'v3', werkuren: 5 }), werk('e', { datum: '2025-03-02', vehicle_id: 'v2', mecanicien_id: '6', werkuren: 6 }), werk('f', { datum: '2025-03-02', vehicle_id: 'v5', mecanicien_id: '4', werkuren: 7 }),
    ];
    const verwacht = [
      [TECHNIEKER, [{ id: '5', label: 'Tom Technieker' }], ['v1', 'v3'], 2, 5],
      [OOK_TECHNIEKER, [{ id: '4', label: 'Chauffeur B' }], ['v4', 'v5'], 4, 7],
    ] as const;
    for (const [token, techniekers, bussen, dit, vorig] of verwacht) {
      const { telling } = await statistiek('', token);
      expect(telling.techniekers, token).toEqual(techniekers);
      expect(ids(telling.bussen), token).toEqual(bussen);
      expect([telling.dit, telling.vorig].map((rijen) => rijen.map((r: number[]) => r[5])), token).toEqual([[dit], [vorig]]);
      expect(JSON.stringify(await statistiek('', token)), token).not.toContain('Tina');
    }
    // De database zelf kreeg in elke vraag de technieker mee.
    expect(techniek.vragen.filter((v) => !v.some((deel) => deel.startsWith('mecanicien_id = ')))).toEqual([]);
    expect((await statistiek('', PLANNER)).telling.techniekers).toHaveLength(3);
  });

  it('de telling geeft beide jaren per maand, bus, technieker en soort, met de laatste dag en de grens van vandaag', async () => {
    techniek.rijen.vehicle_work = [
      werk('a', { datum: '2026-06-03', vehicle_id: 'v1', werkuren: 1 }), werk('b', { datum: '2026-06-15', vehicle_id: 'v1', werkuren: 2 }),
      // Zelfde vakje, maar na vandaag: apart, want het telt niet mee in de vergelijking.
      werk('c', { datum: '2026-06-16', vehicle_id: 'v1', werkuren: 4 }), werk('d', { datum: '2026-01-01', mecanicien_id: '6', werkcode: 'A', werkuren: 0.25 }),
      werk('e', { datum: '2025-06-15', vehicle_id: 'v2', werkuren: 8 }), werk('f', { datum: '2025-06-16', vehicle_id: 'v2', werkuren: 16 }),
      werk('g', { datum: '2024-12-31', werkuren: 100 }),
    ];
    const { telling } = await statistiek();
    expect(telling).toMatchObject({ vandaag: '2026-06-15', totMet: '06-15' });
    const leesbaar = (rijen: any[]) => rijen.map(([maand, bus, wie, ...rest]) => [maand, telling.bussen[bus]?.label ?? 'geen bus', telling.techniekers[wie].label, ...rest]).sort((a, b) => a[0] - b[0] || a[4] - b[4]);
    expect(leesbaar(telling.dit)).toEqual([
      [0, 'geen bus', 'Tina Technieker', 'A', 1, 0.25, 1, 1], [5, 'Bus 61', 'Tom Technieker', 'H', 15, 3, 2, 1], [5, 'Bus 61', 'Tom Technieker', 'H', 16, 4, 1, 0],
    ]);
    expect(leesbaar(telling.vorig)).toEqual([[5, 'Schoolbus T', 'Tom Technieker', 'H', 15, 8, 1, 1], [5, 'Schoolbus T', 'Tom Technieker', 'H', 16, 16, 1, 0]]);
    // Een jaar dat voorbij is, vergelijkt twee hele jaren.
    const vorigJaar = (await statistiek('?jaar=2025')).telling;
    expect([vorigJaar.totMet, vorigJaar.dit.map((r: number[]) => r[7]), vorigJaar.vorig.map((r: number[]) => r[5])]).toEqual([null, [1], [100]]);
  });

  it('twee bussen met hetzelfde korte nummer tellen elk apart, met hun busnummer erbij', async () => {
    techniek.rijen.vehicles.push(voertuig('v9', { busnr: '900 099', kort_nr: 61 }));
    techniek.rijen.vehicle_work = [werk('a', { vehicle_id: 'v1', werkuren: 2 }), werk('b', { vehicle_id: 'v9', werkuren: 3 }), werk('c', { vehicle_id: 'v3', werkuren: 1 })];
    const uit = await statistiek();
    expect(uit.perBus.map((b: any) => [b.label, b.uren])).toEqual([['Bus 61 (900 099)', 3], ['Bus 61 (900 001)', 2], ['Bus 63', 1]]);
    expect(Object.fromEntries(uit.telling.bussen.map((b: any) => [b.id, b.label]))).toEqual({ v1: 'Bus 61 (900 001)', v9: 'Bus 61 (900 099)', v3: 'Bus 63' });
  });

  it('rekent met de Brusselse dag: in de nacht van oud op nieuw is het hier al een nieuw jaar', async () => {
    techniek.rijen.vehicle_work = [werk('a', { datum: '2026-12-31', werkuren: 3 }), werk('b', { datum: '2027-01-01', werkuren: 2 }), werk('c', { datum: '2026-01-01', werkuren: 5 })];
    // 23.30 uur in Londen op oudejaar, 00.30 uur in Brussel op nieuwjaar.
    zetKlok('2026-12-31T23:30:00Z');
    const uit = await statistiek();
    expect(uit).toMatchObject({ jaar: 2027, totaalUren: 2, telling: { vandaag: '2027-01-01', totMet: '01-01' } });
    expect(uit.telling.vorig.filter((r: number[]) => r[7] === 1).map((r: number[]) => r[5])).toEqual([5]);
  });

  it('zonder jaar, of met een jaar dat geen getal is, telt dit jaar', async () => {
    techniek.rijen.vehicle_work = [werk('a', { datum: '2026-05-01' }), werk('b', { datum: '2025-05-01', werkuren: 7 })];
    for (const deel of ['', '?jaar=', '?jaar=0', '?jaar=vorig', '?jaar=26', '?jaar=2025.5', '?jaar=-2025']) expect(await rapport(deel), deel).toMatchObject({ jaar: 2026, totaalUren: 1, aantal: 1 });
    expect(await rapport('?jaar=2025')).toMatchObject({ jaar: 2025, totaalUren: 7, aantal: 1 });
    expect(await rapport('?jaar=2024')).toEqual({ jaar: 2024, totaalUren: 0, aantal: 0, perBus: [], perMecanicien: [], perWerkcode: [] });
  });

  it('telt ook boven de 1000 rijen per antwoord van de database, in beide jaren', async () => {
    techniek.rijen.vehicle_work = [...Array.from({ length: 4999 }, (_, i) => werk(`w${i}`)), ...Array.from({ length: 1200 }, (_, i) => werk(`x${i}`, { datum: '2025-02-01' }))];
    const uit = await statistiek();
    expect(uit).toMatchObject({ aantal: 4999, totaalUren: 4999 });
    expect([uit.telling.dit, uit.telling.vorig].map((rijen) => rijen.map((r: number[]) => [r[5], r[6]]))).toEqual([[[4999, 4999]], [[1200, 1200]]]);
  });

  it.each([['dit jaar', '2026-05-01', 2026], ['vorig jaar', '2025-05-01', 2025]])('aan de leesgrens van 5000 werken in %s komt er een fout, geen half cijfer', async (_wat, datum, jaar) => {
    techniek.rijen.vehicle_work = [werk('a'), ...Array.from({ length: 5100 }, (_, i) => werk(`w${i}`, { datum }))];
    const { status, json } = await vraag('GET', '/api/werkprestaties/rapport', ADMIN);
    expect([status, json]).toEqual([422, { error: `Er staan 5000 of meer werken in ${jaar}. Zoveel kan de statistiek niet volledig tellen, daarom staat er geen cijfer.` }]);
  });

  it('lukt het lezen van één van beide jaren niet, dan is er geen antwoord met een leeg vorig jaar', async () => {
    techniek.rijen.vehicle_work = [werk('a')];
    let keer = 0;
    techniek.faalt = (soort, tabel) => (soort === 'lees' && tabel === 'vehicle_work' && ++keer === 2 ? { code: '57014', message: 'canceling statement due to statement timeout' } : null);
    expect(await vraag('GET', '/api/werkprestaties/rapport', ADMIN)).toMatchObject({ status: 500, json: { error: 'Kon de statistiek niet maken.' } });
  });
});

describe('het rapport Uitgevoerde werken', () => {
  const BUS_ID = '00000000-0000-4000-8000-000000000001';
  const JANUARI = 'van=2024-01-01&tot=2024-01-31';
  const HELE_BEREIK = { van: '2024-01-08', tot: '2026-06-14' };
  const rapport = (deel: string) => lees(`/api/rapporten/uitgevoerde-werken?${deel}`, PLANNER);
  /** De vraag naar de eerste of de laatste dag van de hele tabel: één rij, geen filter. */
  const RAND = ['lees', 'vehicle_work', 'rij 0 tot 0'];

  beforeEach(() => {
    techniek.rijen.vehicles.push(voertuig(BUS_ID, { busnr: '900 010', kort_nr: 70 }));
    techniek.rijen.vehicle_work = [
      werk('a', { datum: '2024-01-08', vehicle_id: BUS_ID, werkuren: 2 }),
      werk('b', { datum: '2024-01-31', mecanicien_id: '6', werkuren: 0.5 }),
      werk('c', { datum: '2024-03-04', vehicle_id: BUS_ID, mecanicien_id: '6' }),
      werk('d', { datum: '2026-06-14' }),
    ];
  });

  it('boven de 5000 werken is de oudste maand nog volledig, en het bereik is dat van de hele tabel', async () => {
    techniek.rijen.vehicle_work.push(...Array.from({ length: 5100 }, (_, i) => werk(`later-${i}`, { datum: '2025-05-01' })));
    const uit = await rapport(JANUARI);
    expect(ids(uit.rijen)).toEqual(['b', 'a']);
    expect(uit.totalen).toEqual({ werkuren: 2.5 });
    expect(uit.bereik).toEqual(HELE_BEREIK);
    // Alleen de gekozen maand is gelezen, en twee keer één rij voor het bereik.
    expect([...techniek.vragen].sort()).toEqual([['lees', 'vehicle_work', 'datum >= 2024-01-01', 'datum <= 2024-01-31', 'rij 0 tot 999'], RAND, RAND]);
  });

  it('een drukke periode komt volledig terug, ook boven de 1000 werken', async () => {
    techniek.rijen.vehicle_work.push(...Array.from({ length: 1100 }, (_, i) => werk(`druk-${i}`, { datum: '2025-05-01' })));
    expect((await rapport('van=2025-05-01&tot=2025-05-31')).rijen).toHaveLength(1100);
  });

  it('een periode zonder werken geeft geen rijen, wel het bereik van de hele tabel', async () => {
    for (const periode of ['van=2024-02-01&tot=2024-02-29', 'van=2023-01-01&tot=2023-12-31', 'van=2026-06-15&tot=2026-06-30']) {
      expect(await rapport(periode), periode).toMatchObject({ rijen: [], totalen: { werkuren: 0 }, bereik: HELE_BEREIK });
    }
  });

  it.each([
    ['een voertuig', `voertuig=${BUS_ID}`, ['a'], `vehicle_id = ${BUS_ID}`],
    ['een mecanicien', 'chauffeur=6', ['b'], 'mecanicien_id = 6'],
  ])('%s kiezen versmalt de rijen en niet het bereik', async (_wat, deel, verwacht, filter) => {
    const uit = await rapport(`${JANUARI}&${deel}`);
    expect([ids(uit.rijen), uit.bereik]).toEqual([verwacht, HELE_BEREIK]);
    expect(techniek.vragen.filter((v) => v.includes(filter))).toHaveLength(1);
    // Ook als er van die keuze in deze periode niets is.
    expect(await rapport(`van=2026-06-01&tot=2026-06-30&${deel}`)).toMatchObject({ rijen: [], bereik: HELE_BEREIK });
  });

  it('een voertuig met een onmogelijk nummer in de link is een lege lijst, en gaat niet naar de database', async () => {
    // De kolom is een uuid: op een andere tekst antwoordt Postgres met een fout (dbtests/techniek.test.ts).
    expect(await rapport(`${JANUARI}&voertuig=weg`)).toMatchObject({ rijen: [], bereik: HELE_BEREIK });
    expect(techniek.vragen.flat().filter((stuk) => stuk.startsWith('vehicle_id'))).toEqual([]);
  });

  it('alleen een lege tabel heeft geen bereik', async () => {
    techniek.rijen.vehicle_work = [];
    expect(await rapport(JANUARI)).toMatchObject({ rijen: [], bereik: null });
  });

  it.each([['de rijen', false], ['het bereik', true]])('een leesfout van %s is een fout, geen leeg rapport', async (_wat, vanDeRand) => {
    const stil = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    spionnen.push(stil);
    const stuk = { code: '57014', message: 'canceling statement due to statement timeout' };
    techniek.faalt = () => (techniek.vragen[techniek.vragen.length - 1].includes('rij 0 tot 0') === vanDeRand ? stuk : null);
    expect(await vraag('GET', `/api/rapporten/uitgevoerde-werken?${JANUARI}`, PLANNER)).toMatchObject({ status: 500, json: { error: 'Het rapport kon niet geladen worden.' } });
    expect(stil.mock.calls).toEqual([['Rapport uitgevoerde-werken laden is mislukt.', stuk]]);
  });
});

describe('het rapport Defecten', () => {
  const BUS_ID = '00000000-0000-4000-8000-000000000001';
  const JANUARI = 'van=2024-01-01&tot=2024-01-31';
  // De eerste melding is van 7 januari 23.30 uur in UTC, dus van 8 januari 00.30 uur in België.
  const HELE_BEREIK = { van: '2024-01-08', tot: '2026-06-14' };
  const rapport = (deel: string) => lees(`/api/rapporten/defecten?${deel}`, PLANNER);
  /** De vraag naar de eerste of de laatste melding van de hele tabel: één rij, geen filter. */
  const RAND = ['lees', 'vehicle_defects', 'rij 0 tot 0'];

  beforeEach(() => {
    techniek.rijen.vehicles.push(voertuig(BUS_ID, { busnr: '900 010', kort_nr: 70 }));
    techniek.rijen.vehicle_defects = [
      melding('a', { gemeld_op: '2024-01-07T23:30:00+00:00', vehicle_id: BUS_ID, manuren: 2, status: 'uitgevoerd', uitgevoerd_op: '2024-01-10', uitgevoerd_door: '5' }),
      melding('b', { gemeld_op: '2024-01-31T08:00:00+00:00', werktype: 'C' }),
      melding('c', { gemeld_op: '2024-03-04T08:00:00+00:00', vehicle_id: BUS_ID }),
      melding('d', { gemeld_op: '2026-06-14T08:00:00+00:00' }),
    ];
  });

  it('boven de 2000 meldingen is de oudste maand nog volledig, en het bereik is dat van de hele tabel', async () => {
    techniek.rijen.vehicle_defects.push(...Array.from({ length: 2100 }, (_, i) => melding(`later-${i}`, { gemeld_op: '2025-05-01T08:00:00+00:00' })));
    const uit = await rapport(JANUARI);
    // Doorlooptijd: afgehandeld na 2 dagen, en open tot vandaag (15 juni 2026).
    expect(uit.rijen.map((r: any) => [r.id, r.gemeldOp, r.doorlooptijd])).toEqual([['b', '2024-01-31', 866], ['a', '2024-01-08', 2]]);
    expect([uit.totalen, uit.bereik, uit.peildatum]).toEqual([{ manuren: 2, doorlooptijd: 434 }, HELE_BEREIK, '2026-06-15']);
    // De database krijgt aan elke kant een dag meer: ze rekent in UTC, het rapport in Belgische dagen.
    expect([...techniek.vragen].sort()).toEqual([['lees', 'vehicle_defects', 'gemeld_op >= 2023-12-31T00:00:00', 'gemeld_op <= 2024-02-01T23:59:59.999999', 'rij 0 tot 999'], RAND, RAND]);
  });

  it('een drukke periode komt volledig terug, ook boven de 1000 meldingen', async () => {
    techniek.rijen.vehicle_defects.push(...Array.from({ length: 1100 }, (_, i) => melding(`druk-${i}`, { gemeld_op: '2025-05-01T08:00:00+00:00' })));
    expect((await rapport('van=2025-05-01&tot=2025-05-31')).rijen).toHaveLength(1100);
  });

  it.each([
    ['in de zomertijd', 'van=2026-05-01&tot=2026-05-31', ['2026-04-30T21:30:00+00:00', '2026-04-30T22:30:00+00:00', '2026-05-31T21:30:00+00:00', '2026-05-31T22:30:00+00:00']],
    ['in de wintertijd', 'van=2026-01-01&tot=2026-01-31', ['2025-12-31T22:30:00+00:00', '2025-12-31T23:30:00+00:00', '2026-01-31T22:30:00+00:00', '2026-01-31T23:30:00+00:00']],
  ])('de grens van een dag is die in België, %s', async (_wat, periode, [avondErvoor, eersteNacht, laatsteAvond, nachtErna]) => {
    techniek.rijen.vehicle_defects = [
      melding('23.30 uur de avond ervoor', { gemeld_op: avondErvoor }), melding('00.30 uur op de eerste dag', { gemeld_op: eersteNacht }),
      melding('23.30 uur op de laatste dag', { gemeld_op: laatsteAvond }), melding('00.30 uur de dag erna', { gemeld_op: nachtErna }),
    ];
    expect(ids((await rapport(periode)).rijen)).toEqual(['23.30 uur op de laatste dag', '00.30 uur op de eerste dag']);
  });

  it('een periode zonder meldingen geeft geen rijen, wel het bereik van de hele tabel', async () => {
    for (const periode of ['van=2024-02-01&tot=2024-02-29', 'van=2023-01-01&tot=2023-12-31', 'van=2026-06-15&tot=2026-06-30']) {
      expect(await rapport(periode), periode).toMatchObject({ rijen: [], bereik: HELE_BEREIK, peildatum: '2026-06-15' });
    }
  });

  it('een voertuig, werktype of status kiezen versmalt de rijen en niet het bereik', async () => {
    for (const [deel, verwacht] of [[`voertuig=${BUS_ID}`, ['a']], ['werktype=C', ['b']], ['status=uitgevoerd', ['a']], ['status=geannuleerd', []]] as const) {
      const uit = await rapport(`${JANUARI}&${deel}`);
      expect([ids(uit.rijen), uit.bereik], deel).toEqual([verwacht, HELE_BEREIK]);
    }
    // Het voertuig kiest de database, het werktype en de status het rapport.
    expect(techniek.vragen.flat().filter((stuk) => /^(vehicle_id|werktype|status)/.test(stuk))).toEqual([`vehicle_id = ${BUS_ID}`]);
  });

  it('een voertuig met een onmogelijk nummer in de link is een lege lijst, en gaat niet naar de database', async () => {
    expect(await rapport(`${JANUARI}&voertuig=weg`)).toMatchObject({ rijen: [], bereik: HELE_BEREIK });
    expect(techniek.vragen.flat().filter((stuk) => stuk.startsWith('vehicle_id'))).toEqual([]);
  });

  it('alleen een leeg gele boek heeft geen bereik', async () => {
    techniek.rijen.vehicle_defects = [];
    expect(await rapport(JANUARI)).toMatchObject({ rijen: [], bereik: null });
  });

  it.each([['de rijen', false], ['het bereik', true]])('een leesfout van %s is een fout, geen leeg rapport', async (_wat, vanDeRand) => {
    const stil = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    spionnen.push(stil);
    const stuk = { code: '57014', message: 'canceling statement due to statement timeout' };
    techniek.faalt = () => (techniek.vragen[techniek.vragen.length - 1].includes('rij 0 tot 0') === vanDeRand ? stuk : null);
    expect(await vraag('GET', `/api/rapporten/defecten?${JANUARI}`, PLANNER)).toMatchObject({ status: 500, json: { error: 'Het rapport kon niet geladen worden.' } });
    expect(stil.mock.calls).toEqual([['Rapport defecten laden is mislukt.', stuk]]);
  });
});

describe('de database geeft een fout', () => {
  const ADRESSEN = [
    ['GET', '/api/vehicles', undefined, 'Kon de voertuigen niet lezen.'], ['POST', '/api/vehicles', BUS, 'Kon het voertuig niet bewaren.'],
    ['PUT', '/api/vehicles/v1', BUS, 'Kon het voertuig niet bewaren.'], ['DELETE', '/api/vehicles/v1', undefined, 'Kon het voertuig niet verwijderen.'],
    ['GET', '/api/vehicles/v1/werken', undefined, 'Kon de werken van dit voertuig niet lezen.'], ['GET', '/api/vehicle-expiries', undefined, 'Kon de vervaldata niet lezen.'],
    ['PUT', '/api/vehicles/v1/vervaldata', { soort: 'keuring', validUntil: '2027-01-01' }, 'Kon de vervaldatum niet opslaan.'], ['GET', '/api/defecten', undefined, 'Kon het gele boek niet lezen.'],
    ['GET', '/api/defecten/aantal-open', undefined, 'Kon het aantal open meldingen niet lezen.'], ['POST', '/api/defecten', { vehicleId: 'v1', werktype: 'T', omschrijving: 'Lamp stuk' }, 'Kon de melding niet bewaren.'],
    ['PATCH', '/api/defecten/d1', { status: 'uitgevoerd' }, 'Kon de melding niet bijwerken.'], ['GET', '/api/werkprestaties', undefined, 'Kon de werkprestaties niet lezen.'],
    ['GET', '/api/werkprestaties/rapport', undefined, 'Kon de statistiek niet maken.'], ['POST', '/api/werkprestaties', WERK, 'Kon de werkprestatie niet bewaren.'],
    ['PUT', '/api/werkprestaties/w1', WERK, 'Kon de werkprestatie niet bewaren.'], ['DELETE', '/api/werkprestaties/w1', undefined, 'Kon de werkprestatie niet verwijderen.'],
  ] as const;

  it.each(ADRESSEN)('%s %s', async (methode, pad, body, zin) => {
    const stil = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    spionnen.push(stil);
    const stuk = { code: '57014', message: 'canceling statement due to statement timeout' };
    techniek.faalt = () => stuk;
    // Wat de database zegt, komt in het logboek van de server en niet in het antwoord.
    const uit = await vraag(methode, pad, ADMIN, body);
    expect([uit.status, uit.json]).toEqual([500, { error: zin }]);
    expect(stil.mock.calls).toEqual([[zin, stuk]]);

    // Bestaan de tabellen nog niet, dan zegt het antwoord welk bestand er moet lopen. Behalve bij het tellen:
    // dat gaat zonder tekst, en dan ziet supabase-js de ontbrekende tabel niet. Daar staat er nul.
    techniek.faalt = () => ({ code: '42P01', message: 'relation "public.vehicles" does not exist' });
    const zonder = await vraag(methode, pad, ADMIN, body);
    expect([zonder.status, zonder.json]).toEqual(pad === '/api/defecten/aantal-open' ? [200, { open: 0 }]
      : [503, { error: 'De techniek-tabellen bestaan nog niet: draai supabase/2026-09-13_techniek_voertuigen.sql in de SQL Editor.' }]);
    expect(stil.mock.calls).toHaveLength(1);
    expect([mem.activity, mem.pushesSent]).toEqual([[], []]);
  });

  // Hierboven mislukt al de eerste vraag, en dat is meestal lezen. Hier lukt het lezen, en weigert de database pas wat er geschreven wordt.
  it.each([
    ['een voertuig toevoegen', 'POST', '/api/vehicles', BUS, 'Kon het voertuig niet bewaren.'],
    ['een voertuig wijzigen', 'PUT', '/api/vehicles/v1', BUS, 'Kon het voertuig niet bewaren.'],
    ['een voertuig verwijderen', 'DELETE', '/api/vehicles/v2', undefined, 'Kon het voertuig niet verwijderen.'],
    ['een vervaldatum zetten', 'PUT', '/api/vehicles/v1/vervaldata', { soort: 'keuring', validUntil: '2027-01-01' }, 'Kon de vervaldatum niet opslaan.'],
    ['een vervaldatum weghalen', 'PUT', '/api/vehicles/v1/vervaldata', { soort: 'keuring', validUntil: '' }, 'Kon de vervaldatum niet opslaan.'],
    ['een defect melden', 'POST', '/api/defecten', { vehicleId: 'v1', werktype: 'T', omschrijving: 'Lamp stuk' }, 'Kon de melding niet bewaren.'],
    ['een melding afhandelen', 'PATCH', '/api/defecten/d1', { status: 'uitgevoerd' }, 'Kon de melding niet bijwerken.'],
    ['een werk registreren', 'POST', '/api/werkprestaties', WERK, 'Kon de werkprestatie niet bewaren.'],
    ['een werk wijzigen', 'PUT', '/api/werkprestaties/w1', WERK, 'Kon de werkprestatie niet bewaren.'],
    ['een werk verwijderen', 'DELETE', '/api/werkprestaties/w1', undefined, 'Kon de werkprestatie niet verwijderen.'],
  ] as const)('pas bij het schrijven: %s', async (_naam, methode, pad, body, zin) => {
    const stil = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    spionnen.push(stil);
    techniek.rijen.vehicle_defects = [melding('d1')];
    techniek.rijen.vehicle_work = [werk('w1')];
    const stuk = { code: '57014', message: 'canceling statement due to statement timeout' };
    techniek.faalt = (soort) => (soort === 'lees' ? null : stuk);
    const uit = await vraag(methode, pad, ADMIN, body);
    expect([uit.status, uit.json]).toEqual([500, { error: zin }]);
    // Geen regel in het logboek en geen bericht over iets dat er niet kwam.
    expect([stil.mock.calls, mem.activity, mem.pushesSent]).toEqual([[[zin, stuk]], [], []]);
  });
});
