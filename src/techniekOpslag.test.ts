// @vitest-environment node
/**
 * Lezen en bewaren voor Techniek, met de echte api/_lib/techniekStorage.ts op
 * vier tabellen in het geheugen: elke kolom in de twee richtingen, de filters,
 * de volgorde, de grenzen, en wat er gebeurt als de database een fout geeft.
 * Lezen voorbij 1000 rijen tegen een echte database: dbtests/techniek.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leegTechniek, melding, techniek, voertuig, werk } from './apiIntegratie/techniekDatabase';
import type { DefectPatch, VehicleBody, WerkprestatieBody } from '../shared/schemas/techniek';
import {
  countOpenDefecten, createDefect, createVehicle, createWerkprestatie, deleteVehicle, deleteVehicleExpiry, deleteWerkprestatie, getDefect, getDefecten, getDefectenBereik,
  getVehicle, getVehicleExpiries, getVehicles, getWerkprestatie, getWerkprestaties, getWerkprestatiesBereik, isForeignKeyError, isUniqueError, patchDefect, saveVehicleExpiry,
  toDatabaseDefect, toDatabaseDefectPatch, toDatabaseVehicle, toDatabaseVehicleExpiry, toDatabaseWerkprestatie, toDefect, toVehicle, toVehicleExpiry,
  toWerkprestatie, updateVehicle, updateWerkprestatie,
} from '../api/_lib/techniekStorage';

const staat = vi.hoisted(() => ({ databaseAan: true }));
vi.mock('../api/_lib/db.js', async () => {
  const { techniekTabel } = await import('./apiIntegratie/techniekDatabase');
  return { get db() { return staat.databaseAan ? { from: techniekTabel } : null; }, supabase: null, supabaseAdmin: null };
});

beforeEach(() => { leegTechniek(); staat.databaseAan = true; });
afterEach(() => { vi.useRealTimers(); });

const ids = (rijen: Array<{ id: string }>) => rijen.map((r) => r.id);

describe('een voertuig', () => {
  const RIJ = {
    id: 'v1', busnr: '900 001', kort_nr: 61, nummerplaat: '9-TST-001', chassisnr: 'TEST0001', merk: 'Testmerk', type: 'sprinter', categorie: 'bedrijfswagen',
    aandrijving: 'diesel', status: 'reserve', in_dienst: '2020-01-02', uit_dienst: '2030-03-04', zitplaatsen: 12, opmerking: 'Staat achteraan',
  };
  const VOERTUIG = {
    id: 'v1', busnr: '900 001', kortNr: 61, nummerplaat: '9-TST-001', chassisnr: 'TEST0001', merk: 'Testmerk', type: 'sprinter', categorie: 'bedrijfswagen',
    aandrijving: 'diesel', status: 'reserve', inDienst: '2020-01-02', uitDienst: '2030-03-04', zitplaatsen: 12, opmerking: 'Staat achteraan',
  };
  const LEEG = { kortNr: null, nummerplaat: null, chassisnr: null, merk: null, aandrijving: null, inDienst: null, uitDienst: null, zitplaatsen: null, opmerking: null };
  const LEGE_RIJ = { kort_nr: null, nummerplaat: null, chassisnr: null, merk: null, aandrijving: null, in_dienst: null, uit_dienst: null, zitplaatsen: null, opmerking: null };

  it('van de database naar het portaal, elke kolom', () => {
    expect(toVehicle({ ...RIJ, chargeye_mix_id: 'blijft weg', created_at: '2026-01-01' })).toStrictEqual(VOERTUIG);
  });

  it.each([['leeg', null], ['niets', undefined], ['een lege tekst', '']])('een kolom met %s wordt null, en de soort en de status krijgen hun gewone waarde', (_wat, niets) => {
    const kolommen = Object.fromEntries(Object.keys(LEGE_RIJ).map((k) => [k, niets]));
    expect(toVehicle({ id: 7, busnr: '900 001', type: 'lijnbus', ...kolommen, categorie: null, status: undefined }))
      .toStrictEqual({ id: '7', busnr: '900 001', type: 'lijnbus', categorie: 'bus', status: 'actief', ...LEEG });
  });

  it('een nul blijft een nul, en een getal dat als tekst komt wordt een getal', () => {
    expect(toVehicle({ ...RIJ, kort_nr: 0, zitplaatsen: '38' })).toStrictEqual({ ...VOERTUIG, kortNr: 0, zitplaatsen: 38 });
  });

  it('van het portaal naar de database, elke kolom, zonder het nummer', () => {
    const { id: _nummer, ...rij } = RIJ;
    expect(toDatabaseVehicle(VOERTUIG as VehicleBody)).toStrictEqual(rij);
    expect(toDatabaseVehicle({ ...VOERTUIG, kortNr: 0, zitplaatsen: 0 } as VehicleBody)).toStrictEqual({ ...rij, kort_nr: 0, zitplaatsen: 0 });
    // Wat niet ingevuld is, maakt de kolom leeg.
    expect(toDatabaseVehicle({ busnr: '900 002', type: 'ander', categorie: 'bus', status: 'actief' } as VehicleBody))
      .toStrictEqual({ busnr: '900 002', type: 'ander', categorie: 'bus', status: 'actief', ...LEGE_RIJ });
  });

  it('de lijst staat op kort nummer, een voertuig zonder kort nummer achteraan', async () => {
    techniek.rijen.vehicles = [voertuig('a', { kort_nr: 30 }), voertuig('b'), voertuig('c', { kort_nr: 4 }), voertuig('d', { kort_nr: 0 })];
    expect(ids(await getVehicles())).toEqual(['d', 'c', 'a', 'b']);
  });

  it('één voertuig opzoeken, toevoegen, wijzigen en verwijderen', async () => {
    techniek.rijen.vehicles = [voertuig('a'), { ...RIJ }];
    expect(await getVehicle('v1')).toEqual(VOERTUIG);
    expect(await getVehicle('v9')).toBeNull();

    const nieuw = await createVehicle({ ...VOERTUIG, busnr: '900 002', kortNr: 62 } as VehicleBody);
    expect(nieuw).toEqual({ ...VOERTUIG, id: expect.any(String), busnr: '900 002', kortNr: 62 });
    expect(await getVehicle(nieuw.id)).toEqual(nieuw);

    expect(await updateVehicle('v1', { ...VOERTUIG, status: 'uit_dienst' } as VehicleBody)).toEqual({ ...VOERTUIG, status: 'uit_dienst' });
    expect(await updateVehicle('v9', { ...VOERTUIG, busnr: '900 009', kortNr: 69 } as VehicleBody)).toBeNull();
    expect((await getVehicles()).map((v) => [v.id, v.status])).toEqual([['v1', 'uit_dienst'], [nieuw.id, 'reserve'], ['a', 'actief']]);

    expect(await deleteVehicle('v1')).toBe(true);
    expect(await deleteVehicle('v1')).toBe(false);
    expect(ids(await getVehicles())).toEqual([nieuw.id, 'a']);
  });
});

describe('een melding in het gele boek', () => {
  const RIJ = {
    id: 'd1', vehicle_id: 'v1', vehicles: { busnr: '900 001', kort_nr: 61 }, gemeld_op: '2026-06-10T08:00:00+00:00', gemeld_door: '3', werktype: 'C',
    omschrijving: 'Deuk vooraan', status: 'uitgevoerd', uitgevoerd_op: '2026-06-11', uitgevoerd_door: '5', uitgevoerd_werk: 'Uitgedeukt', manuren: '1.50',
    opmerking: 'Nog lakken', updated_at: '2026-06-11T09:00:00+00:00',
  };
  const MELDING = {
    id: 'd1', vehicleId: 'v1', busnr: '900 001', kortNr: 61, gemeldOp: '2026-06-10T08:00:00+00:00', gemeldDoor: '3', werktype: 'C',
    omschrijving: 'Deuk vooraan', status: 'uitgevoerd', uitgevoerdOp: '2026-06-11', uitgevoerdDoor: '5', uitgevoerdWerk: 'Uitgedeukt', manuren: 1.5,
    opmerking: 'Nog lakken', updatedAt: '2026-06-11T09:00:00+00:00',
  };

  it('van de database naar het portaal, elke kolom', () => {
    expect(toDefect(RIJ)).toStrictEqual(MELDING);
    expect(toDefect({ ...RIJ, manuren: 0, vehicles: { busnr: '900 001', kort_nr: 0 } })).toStrictEqual({ ...MELDING, manuren: 0, kortNr: 0 });
  });

  it.each([['leeg', null], ['niets', undefined], ['een lege tekst', '']])('een kolom met %s wordt null, en zonder status is de melding open', (_wat, niets) => {
    const rij = { ...RIJ, status: undefined, uitgevoerd_op: niets, uitgevoerd_door: niets, uitgevoerd_werk: niets, manuren: niets, opmerking: niets, updated_at: niets, vehicles: null };
    expect(toDefect(rij)).toStrictEqual({
      ...MELDING, busnr: '', kortNr: null, status: 'open', uitgevoerdOp: null, uitgevoerdDoor: null, uitgevoerdWerk: null, manuren: null, opmerking: null, updatedAt: undefined,
    });
  });

  it('een nieuwe melding begint open, met alleen wat de melder invulde', () => {
    expect(toDatabaseDefect({ vehicleId: 'v1', werktype: 'L', omschrijving: 'Kaartlezer stuk', gemeldDoor: '3' }))
      .toStrictEqual({ vehicle_id: 'v1', gemeld_door: '3', werktype: 'L', omschrijving: 'Kaartlezer stuk', status: 'open' });
  });

  it.each<[string, string, unknown]>([
    ['status', 'status', 'uitgevoerd'], ['uitgevoerdOp', 'uitgevoerd_op', '2026-06-11'], ['uitgevoerdDoor', 'uitgevoerd_door', '5'], ['uitgevoerdWerk', 'uitgevoerd_werk', 'Klaar'],
    ['manuren', 'manuren', 0], ['opmerking', 'opmerking', 'Let op'], ['werktype', 'werktype', 'I'], ['omschrijving', 'omschrijving', 'Zetel los'],
  ])('een wijziging raakt alleen wat er in staat: %s', (veld, kolom, waarde) => {
    expect(toDatabaseDefectPatch({ [veld]: waarde } as DefectPatch)).toStrictEqual({ [kolom]: waarde });
    // Leegmaken is iets anders dan niet meesturen.
    expect(toDatabaseDefectPatch({ [veld]: null } as DefectPatch)).toStrictEqual({ [kolom]: null });
    expect(toDatabaseDefectPatch({ [veld]: undefined } as DefectPatch)).toStrictEqual({});
  });

  it('toevoegen geeft de melding terug met de bus erbij', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-15T10:00:00Z') });
    techniek.rijen.vehicles = [voertuig('v1', { kort_nr: 61 })];
    const nieuw = await createDefect({ vehicleId: 'v1', werktype: 'T', omschrijving: 'Lamp stuk', gemeldDoor: '3' });
    expect(nieuw).toEqual({
      id: expect.any(String), vehicleId: 'v1', busnr: '900 v1', kortNr: 61, gemeldOp: '2026-06-15T10:00:00.000Z', gemeldDoor: '3', werktype: 'T', omschrijving: 'Lamp stuk',
      status: 'open', uitgevoerdOp: null, uitgevoerdDoor: null, uitgevoerdWerk: null, manuren: null, opmerking: null, updatedAt: '2026-06-15T10:00:00.000Z',
    });
    expect(await getDefect(nieuw.id)).toEqual(nieuw);
    expect(await getDefect('d9')).toBeNull();
  });

  it('wijzigen raakt één melding en geeft ze terug', async () => {
    techniek.rijen.vehicles = [voertuig('v1', { kort_nr: 61 })];
    techniek.rijen.vehicle_defects = [melding('d1'), melding('d2')];
    const terug = await patchDefect('d1', { status: 'uitgevoerd', uitgevoerdDoor: '5', manuren: 0 });
    expect(terug).toMatchObject({ id: 'd1', busnr: '900 v1', kortNr: 61, status: 'uitgevoerd', uitgevoerdDoor: '5', manuren: 0, omschrijving: 'Melding d1' });
    expect(await getDefect('d2')).toMatchObject({ status: 'open', uitgevoerdDoor: null });
    expect(await patchDefect('d9', { status: 'open' })).toBeNull();
  });

  it('een wijziging zonder inhoud schrijft niets en geeft de melding zoals ze is', async () => {
    techniek.rijen.vehicles = [voertuig('v1')];
    techniek.rijen.vehicle_defects = [melding('d1')];
    expect(await patchDefect('d1', {})).toEqual(await getDefect('d1'));
    expect(await patchDefect('d9', { status: undefined })).toBeNull();
    expect(techniek.geschreven).toEqual([]);
  });

  it('een voorwaarde bij een wijziging telt op het moment van schrijven', async () => {
    techniek.rijen.vehicles = [voertuig('v1')];
    techniek.rijen.vehicle_defects = [melding('d1', { status: 'uitgevoerd' }), melding('d2', { gemeld_door: '4' }), melding('d3')];
    const eigenEnOpen = { status: 'open', gemeldDoor: '3' } as const;
    expect(await patchDefect('d1', { status: 'geannuleerd' }, eigenEnOpen)).toBeNull();
    expect(await patchDefect('d2', { status: 'geannuleerd' }, eigenEnOpen)).toBeNull();
    expect(await patchDefect('d3', { status: 'geannuleerd' }, eigenEnOpen)).toMatchObject({ id: 'd3', status: 'geannuleerd' });
    // Elke voorwaarde telt ook apart.
    expect(await patchDefect('d1', { opmerking: 'x' }, { gemeldDoor: '4' })).toBeNull();
    expect(await patchDefect('d1', { opmerking: 'x' }, { status: 'open' })).toBeNull();
    expect(await patchDefect('d1', { opmerking: 'x' }, { status: 'uitgevoerd' })).toMatchObject({ opmerking: 'x' });
    expect(techniek.rijen.vehicle_defects.map((d) => [d.id, d.status, d.opmerking])).toEqual([['d1', 'uitgevoerd', 'x'], ['d2', 'open', null], ['d3', 'geannuleerd', null]]);
  });
});

describe('het gele boek lezen', () => {
  const DAG = (dag: string, uur = '08:00:00') => ({ gemeld_op: `${dag}T${uur}+00:00` });
  beforeEach(() => {
    techniek.rijen.vehicles = [voertuig('v1'), voertuig('v2')];
    techniek.rijen.vehicle_defects = [
      melding('a', { ...DAG('2026-06-01') }),
      melding('b', { ...DAG('2026-06-05', '00:00:00'), vehicle_id: 'v2' }),
      melding('c', { ...DAG('2026-06-04', '23:59:59'), status: 'uitgevoerd', gemeld_door: '4' }),
      melding('d', { ...DAG('2026-06-08'), status: 'geannuleerd' }),
      melding('e', { ...DAG('2026-06-08'), gemeld_door: '4' }),
      melding('f', { ...DAG('2026-06-08'), status: 'uitgevoerd', vehicle_id: 'v2' }),
    ];
  });

  // Nieuwste eerst; bij hetzelfde moment het hoogste nummer eerst, zodat een grens tussen twee pagina's vastligt.
  it.each([
    ['zonder keuze: alleen wat open is', undefined, ['e', 'b', 'a']],
    ['open', { status: 'open' }, ['e', 'b', 'a']],
    ['uitgevoerd', { status: 'uitgevoerd' }, ['f', 'c']],
    ['geannuleerd', { status: 'geannuleerd' }, ['d']],
    ['alles', { status: 'alles' }, ['f', 'e', 'd', 'b', 'c', 'a']],
    ['van één bus', { status: 'alles', vehicleId: 'v2' }, ['f', 'b']],
    ['sinds een dag, die dag erbij', { status: 'alles', sinds: '2026-06-05' }, ['f', 'e', 'd', 'b']],
    ['tot en met een dag, die dag erbij', { status: 'alles', totEnMet: '2026-06-04' }, ['c', 'a']],
    ['van dag tot dag', { status: 'alles', sinds: '2026-06-04', totEnMet: '2026-06-05' }, ['b', 'c']],
    ['van één melder', { status: 'alles', gemeldDoor: '4' }, ['e', 'c']],
    ['alle keuzes samen', { status: 'open', vehicleId: 'v1', sinds: '2026-06-02', gemeldDoor: '4' }, ['e']],
    ['een lege keuze telt niet mee', { status: undefined, vehicleId: '', sinds: '', gemeldDoor: '' }, ['e', 'b', 'a']],
    ['met een grens', { status: 'alles', limit: 2 }, ['f', 'e']],
    ['een grens van nul of minder geeft er één', { status: 'alles', limit: 0 }, ['f']],
  ] as const)('%s', async (_wat, keuze, verwacht) => {
    expect(ids(await getDefecten(keuze))).toEqual(verwacht);
  });

  it('het bereik is de Belgische dag van de eerste en de laatste melding, met twee vragen van één rij', async () => {
    techniek.rijen.vehicle_defects.push(melding('g', { gemeld_op: '2026-05-31T22:30:00+00:00' }), melding('h', { gemeld_op: '2026-12-31T23:30:00+00:00' }));
    // Zomertijd: 00.30 uur op 1 juni. Wintertijd: 00.30 uur op 1 januari.
    expect(await getDefectenBereik()).toEqual({ van: '2026-06-01', tot: '2027-01-01' });
    expect(techniek.vragen).toEqual([['lees', 'vehicle_defects', 'rij 0 tot 0'], ['lees', 'vehicle_defects', 'rij 0 tot 0']]);
    techniek.rijen.vehicle_defects = [];
    expect(await getDefectenBereik()).toBeNull();
  });

  it('telt alleen wat open is', async () => {
    expect(await countOpenDefecten()).toBe(3);
    techniek.rijen.vehicle_defects = [];
    expect(await countOpenDefecten()).toBe(0);
  });

  it('hoogstens 500 meldingen zonder grens, en nooit meer dan 2000, per 1000 gelezen', async () => {
    techniek.rijen.vehicle_defects = Array.from({ length: 2100 }, (_, i) => melding(String(i).padStart(4, '0')));
    expect(await getDefecten()).toHaveLength(500);
    const alles = await getDefecten({ limit: 9999 });
    expect(ids(alles)).toEqual(Array.from({ length: 2000 }, (_, i) => String(2099 - i).padStart(4, '0')));
    expect(techniek.vragen.slice(1)).toEqual([
      ['lees', 'vehicle_defects', 'status = open', 'rij 0 tot 999'],
      ['lees', 'vehicle_defects', 'status = open', 'rij 1000 tot 1999'],
    ]);
  });
});

describe('een werk van de garage', () => {
  const RIJ = {
    id: 'w1', datum: '2026-06-10', mecanicien_id: '5', vehicle_id: 'v1', vehicles: { busnr: '900 001', kort_nr: 61 }, werkcode: 'Kb', omschrijving: 'Naar de keuring',
    begin_tijd: '08:00', einde_tijd: '10:15', werkuren: '2.25', kmstand: 123456, defect_id: 'd1', created_at: '2026-06-10T08:00:00+00:00',
  };
  const WERK = {
    id: 'w1', datum: '2026-06-10', mecanicienId: '5', vehicleId: 'v1', busnr: '900 001', kortNr: 61, werkcode: 'Kb', omschrijving: 'Naar de keuring',
    beginTijd: '08:00', eindeTijd: '10:15', werkuren: 2.25, kmstand: 123456, defectId: 'd1', createdAt: '2026-06-10T08:00:00+00:00',
  };
  const BODY = { datum: '2026-06-10', mecanicienId: '5', vehicleId: 'v1', werkcode: 'Kb', omschrijving: 'Naar de keuring', beginTijd: '08:00', eindeTijd: '10:15', werkuren: 2.25, kmstand: 123456, defectId: 'd1' } as WerkprestatieBody & { mecanicienId: string };

  it('van de database naar het portaal, elke kolom', () => {
    expect(toWerkprestatie(RIJ)).toStrictEqual(WERK);
    expect(toWerkprestatie({ ...RIJ, werkuren: 0, kmstand: 0 })).toStrictEqual({ ...WERK, werkuren: 0, kmstand: 0 });
  });

  it.each([['leeg', null], ['niets', undefined], ['een lege tekst', '']])('een kolom met %s wordt null, en zonder uren zijn het er nul', (_wat, niets) => {
    expect(toWerkprestatie({ ...RIJ, vehicle_id: niets, vehicles: null, begin_tijd: niets, einde_tijd: niets, werkuren: niets, kmstand: niets, defect_id: niets, created_at: niets }))
      .toStrictEqual({ ...WERK, vehicleId: null, busnr: null, kortNr: null, beginTijd: null, eindeTijd: null, werkuren: 0, kmstand: null, defectId: null, createdAt: undefined });
  });

  it('van het portaal naar de database, elke kolom', () => {
    const { id: _nummer, vehicles: _bus, created_at: _moment, ...rij } = RIJ;
    expect(toDatabaseWerkprestatie(BODY)).toStrictEqual({ ...rij, werkuren: 2.25 });
    expect(toDatabaseWerkprestatie({ datum: '2026-06-10', mecanicienId: '5', werkcode: 'H', omschrijving: 'Opruimen', werkuren: 0, kmstand: 0 } as typeof BODY)).toStrictEqual({
      datum: '2026-06-10', mecanicien_id: '5', vehicle_id: null, werkcode: 'H', omschrijving: 'Opruimen', begin_tijd: null, einde_tijd: null, werkuren: 0, kmstand: 0, defect_id: null,
    });
  });

  it('toevoegen, opzoeken, wijzigen en verwijderen', async () => {
    techniek.rijen.vehicles = [voertuig('v1', { kort_nr: 61 })];
    techniek.rijen.vehicle_defects = [melding('d1')];
    techniek.rijen.vehicle_work = [werk('ander')];
    const nieuw = await createWerkprestatie(BODY);
    expect(nieuw).toEqual({ ...WERK, id: expect.any(String), busnr: '900 v1', createdAt: expect.any(String) });
    expect(await getWerkprestatie(nieuw.id)).toEqual(nieuw);
    expect(await getWerkprestatie('w9')).toBeNull();

    // Zonder bus is het werk van de garage zelf.
    expect(await updateWerkprestatie(nieuw.id, { ...BODY, vehicleId: null, werkuren: 3 })).toEqual({ ...nieuw, vehicleId: null, busnr: null, kortNr: null, werkuren: 3 });
    expect(await updateWerkprestatie('w9', BODY)).toBeNull();
    expect(await getWerkprestatie('ander')).toMatchObject({ omschrijving: 'Werk ander', werkuren: 1 });

    expect(await deleteWerkprestatie(nieuw.id)).toBe(true);
    expect(await deleteWerkprestatie(nieuw.id)).toBe(false);
    expect(ids(await getWerkprestaties())).toEqual(['ander']);
  });
});

describe('de werken lezen', () => {
  beforeEach(() => {
    techniek.rijen.vehicles = [voertuig('v1')];
    techniek.rijen.vehicle_work = [
      werk('a', { datum: '2026-06-01' }),
      werk('b', { datum: '2026-06-03', created_at: '2026-06-03T10:00:00+00:00', vehicle_id: 'v1' }),
      werk('c', { datum: '2026-06-03', created_at: '2026-06-03T09:00:00+00:00', mecanicien_id: '6' }),
      werk('d', { datum: '2026-06-03', created_at: '2026-06-03T10:00:00+00:00' }),
      werk('e', { datum: '2026-06-05', created_at: '2026-06-01T07:00:00+00:00', mecanicien_id: '6', vehicle_id: 'v1' }),
    ];
  });

  // Laatste dag eerst, dan het laatst geregistreerd, dan het hoogste nummer.
  it.each([
    ['zonder keuze', undefined, ['e', 'd', 'b', 'c', 'a']],
    ['vanaf een dag, die dag erbij', { van: '2026-06-03' }, ['e', 'd', 'b', 'c']],
    ['tot een dag, die dag erbij', { tot: '2026-06-03' }, ['d', 'b', 'c', 'a']],
    ['van één technieker', { mecanicienId: '6' }, ['e', 'c']],
    ['aan één bus', { vehicleId: 'v1' }, ['e', 'b']],
    ['alle keuzes samen', { van: '2026-06-02', tot: '2026-06-04', mecanicienId: '5', vehicleId: 'v1' }, ['b']],
    ['een lege keuze telt niet mee', { van: '', tot: '', mecanicienId: '', vehicleId: '' }, ['e', 'd', 'b', 'c', 'a']],
    ['met een grens', { limit: 2 }, ['e', 'd']],
    ['een grens van nul of minder geeft er één', { limit: 0 }, ['e']],
  ])('%s', async (_wat, keuze, verwacht) => {
    expect(ids(await getWerkprestaties(keuze))).toEqual(verwacht);
  });

  it('hoogstens 1000 werken zonder grens, en nooit meer dan 5000, per 1000 gelezen', async () => {
    techniek.rijen.vehicle_work = Array.from({ length: 5100 }, (_, i) => werk(String(i).padStart(4, '0')));
    expect(await getWerkprestaties()).toHaveLength(1000);
    const alles = await getWerkprestaties({ limit: 9999 });
    expect(ids(alles)).toEqual(Array.from({ length: 5000 }, (_, i) => String(5099 - i).padStart(4, '0')));
    expect(techniek.vragen.slice(1)).toEqual([0, 1000, 2000, 3000, 4000].map((van) => ['lees', 'vehicle_work', `rij ${van} tot ${van + 999}`]));
  });

  it('het bereik is de eerste en de laatste dag van de hele tabel, met twee vragen van één rij', async () => {
    expect(await getWerkprestatiesBereik()).toEqual({ van: '2026-06-01', tot: '2026-06-05' });
    expect(techniek.vragen).toEqual([['lees', 'vehicle_work', 'rij 0 tot 0'], ['lees', 'vehicle_work', 'rij 0 tot 0']]);
    techniek.rijen.vehicle_work = [werk('a', { datum: '2026-06-01' })];
    expect(await getWerkprestatiesBereik()).toEqual({ van: '2026-06-01', tot: '2026-06-01' });
    techniek.rijen.vehicle_work = [];
    expect(await getWerkprestatiesBereik()).toBeNull();
  });

  it.each([['de eerste', 1], ['de laatste', 2]])('mislukt alleen de vraag naar %s dag, dan is er geen half bereik', async (_wat, hoeveelste) => {
    const stuk = { code: '57014', message: 'canceling statement due to statement timeout' };
    techniek.faalt = () => (techniek.vragen.length === hoeveelste ? stuk : null);
    await expect(getWerkprestatiesBereik()).rejects.toBe(stuk);
  });
});

describe('de vervaldata van een voertuig', () => {
  const RIJ = { vehicle_id: 'v1', soort: 'keuring', valid_until: '2027-06-30', opmerking: 'Halle' };
  const VERVAL = { vehicleId: 'v1', soort: 'keuring', validUntil: '2027-06-30', opmerking: 'Halle' };

  it('elke kolom, in de twee richtingen, met wie en wanneer', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-15T10:00:00Z') });
    expect(toVehicleExpiry({ ...RIJ, updated_by: '5' })).toStrictEqual(VERVAL);
    for (const niets of [null, undefined, '']) expect(toVehicleExpiry({ ...RIJ, opmerking: niets })).toStrictEqual({ ...VERVAL, opmerking: null });
    expect(toDatabaseVehicleExpiry({ ...VERVAL, updatedBy: '5' })).toStrictEqual({ ...RIJ, updated_by: '5', updated_at: '2026-06-15T10:00:00.000Z' });
  });

  it('per voertuig en soort is er één datum: bewaren overschrijft, verwijderen raakt alleen die ene', async () => {
    techniek.rijen.vehicles = [voertuig('v1'), voertuig('v2')];
    await saveVehicleExpiry({ ...VERVAL, updatedBy: '5' });
    await saveVehicleExpiry({ ...VERVAL, soort: 'tachograaf', opmerking: null, updatedBy: null });
    await saveVehicleExpiry({ ...VERVAL, vehicleId: 'v2', updatedBy: '5' });
    await saveVehicleExpiry({ ...VERVAL, validUntil: '2028-06-30', updatedBy: '5' });
    expect(await getVehicleExpiries()).toEqual([
      { ...VERVAL, validUntil: '2028-06-30' }, { ...VERVAL, soort: 'tachograaf', opmerking: null }, { ...VERVAL, vehicleId: 'v2' },
    ]);
    expect(await getVehicleExpiries('v2')).toEqual([{ ...VERVAL, vehicleId: 'v2' }]);

    await deleteVehicleExpiry('v1', 'keuring');
    expect((await getVehicleExpiries()).map((v) => [v.vehicleId, v.soort])).toEqual([['v1', 'tachograaf'], ['v2', 'keuring']]);
  });
});

describe('geeft de database een fout, dan komt die ongewijzigd door', () => {
  const BUS = { busnr: '900 001', type: 'lijnbus', categorie: 'bus', status: 'actief' } as VehicleBody;
  const MELDING = { vehicleId: 'v1', werktype: 'T', omschrijving: 'Lamp stuk', gemeldDoor: '3' } as const;
  const WERK = { datum: '2026-06-10', werkcode: 'H', omschrijving: 'Lamp', werkuren: 1, mecanicienId: '5' } as WerkprestatieBody & { mecanicienId: string };
  const VERVAL = { vehicleId: 'v1', soort: 'keuring', validUntil: '2027-06-30', opmerking: null, updatedBy: null };

  it.each<[string, () => Promise<unknown>]>([
    ['getVehicles', () => getVehicles()], ['getVehicle', () => getVehicle('v1')], ['createVehicle', () => createVehicle(BUS)],
    ['updateVehicle', () => updateVehicle('v1', BUS)], ['deleteVehicle', () => deleteVehicle('v1')],
    ['getDefecten', () => getDefecten()], ['getDefectenBereik', () => getDefectenBereik()], ['getDefect', () => getDefect('d1')], ['createDefect', () => createDefect(MELDING)],
    ['patchDefect', () => patchDefect('d1', { status: 'open' })], ['countOpenDefecten', () => countOpenDefecten()],
    ['getWerkprestaties', () => getWerkprestaties()], ['getWerkprestatiesBereik', () => getWerkprestatiesBereik()], ['getWerkprestatie', () => getWerkprestatie('w1')], ['createWerkprestatie', () => createWerkprestatie(WERK)],
    ['updateWerkprestatie', () => updateWerkprestatie('w1', WERK)], ['deleteWerkprestatie', () => deleteWerkprestatie('w1')],
    ['getVehicleExpiries', () => getVehicleExpiries()], ['saveVehicleExpiry', () => saveVehicleExpiry(VERVAL)], ['deleteVehicleExpiry', () => deleteVehicleExpiry('v1', 'keuring')],
  ])('%s', async (_wat, doe) => {
    const stuk = { code: '57014', message: 'canceling statement due to statement timeout' };
    techniek.faalt = () => stuk;
    await expect(doe()).rejects.toBe(stuk);
    // En zonder ingestelde database zegt de fout welke twee instellingen ontbreken.
    staat.databaseAan = false;
    await expect(doe()).rejects.toThrow('Supabase is niet geconfigureerd. Stel SUPABASE_URL en SUPABASE_SERVICE_ROLE_KEY in als env vars.');
  });

  it('een fout halverwege een lange lijst geeft geen halve lijst', async () => {
    techniek.rijen.vehicles = [voertuig('v1')];
    techniek.rijen.vehicle_defects = Array.from({ length: 1500 }, (_, i) => melding(String(i)));
    const stuk = { code: '08006', message: 'connection failure' };
    techniek.faalt = () => (techniek.vragen.length === 2 ? stuk : null);
    await expect(getDefecten({ limit: 2000 })).rejects.toBe(stuk);
  });

  it('herkent een dubbel nummer en een voertuig dat nog gebruikt wordt', async () => {
    techniek.rijen.vehicles = [voertuig('v1', { busnr: '900 001', kort_nr: 61 })];
    techniek.rijen.vehicle_defects = [melding('d1')];
    const code = (doe: Promise<unknown>) => doe.then(() => 'gelukt', (err) => [isUniqueError(err), isForeignKeyError(err)]);
    expect(await code(createVehicle(BUS))).toEqual([true, false]);
    expect(await code(createVehicle({ ...BUS, busnr: '900 002', kortNr: 61 }))).toEqual([true, false]);
    expect(await code(deleteVehicle('v1'))).toEqual([false, true]);
    expect(await code(createWerkprestatie({ ...WERK, vehicleId: 'v9' }))).toEqual([false, true]);
    for (const iets of [null, undefined, {}, new Error('stuk'), { code: '42P01' }]) expect([isUniqueError(iets), isForeignKeyError(iets)], String(iets)).toEqual([false, false]);
    expect([isUniqueError({ code: 23505 }), isForeignKeyError({ code: 23503 })]).toEqual([true, true]);
  });
});
