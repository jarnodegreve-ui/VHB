// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { FEED_URL, maakLiveBussen, type LiveAfhankelijk } from '../../api/_lib/liveBussen/stand';
import type { DagStand } from '../../api/_lib/liveBussen/dienst';

/** Alle nummers, loops, diensten en plaatsen in dit bestand zijn verzonnen. */
const SLEUTEL = 'geheime-proefsleutel';
const u = (uur: number, min = 0) => uur * 60 + min;
let nu: number;
let vragen: { url: string; init: RequestInit }[];
let feed: () => Promise<Response>;
let meldingen: string[];
let tellingen: string[];
let gevraagdeDagen: string[][];
let dagen: () => Promise<Map<string, DagStand>>;
let voertuigen: Map<string, string>;
let deps: LiveAfhankelijk;

const RIT = '900_12_345_6--260001P_1-9901VHO1234_55_abc';
const bus = (id: string, o: { rit?: string; dag?: string; min?: number } = {}) => ({
  vehicle: { trip: { tripId: o.rit ?? RIT, startDate: o.dag ?? '20260615' }, position: { latitude: 51.1, longitude: 3.5, bearing: 90 }, timestamp: nu / 1000 - 60 * (o.min ?? 1), vehicle: { id } },
});
const uur = (verwachtMin: number, vertragingMin: number, o: { rit?: string; dag?: string; bus?: string; nr?: number } = {}) => ({
  tripUpdate: {
    trip: { tripId: o.rit ?? RIT, startDate: o.dag ?? '20260615' }, timestamp: nu / 1000,
    stopTimeUpdate: [{ stopSequence: o.nr ?? 5, departure: { time: nu / 1000 + verwachtMin * 60, delay: vertragingMin * 60 } }],
    ...(o.bus ? { vehicle: { id: o.bus } } : {}),
  },
});
const antwoord = (...entity: unknown[]) => async () => new Response(JSON.stringify({ entity }), { status: 200 });
const stand = (o: Partial<DagStand> = {}): DagStand => ({
  diensten: [{ nummer: '901', delen: [{ loop: '9901', begin: u(6), einde: u(13) }] }],
  verwacht: new Set(['901']),
  ritten: [[
    { dienst: '901', loop: '9901', rit: '12', begin: u(11, 30), einde: u(12, 20), van: 'Dorp A', naar: 'Dorp B' },
    { dienst: '901', loop: '9901', rit: '14', begin: u(12, 40), einde: u(13), van: 'Dorp B', naar: 'Dorp A' },
  ]],
  ...o,
});

beforeEach(() => {
  nu = Date.parse('2026-06-15T10:00:00Z'); // 12.00 uur in Brussel
  voertuigen = new Map(); vragen = []; meldingen = []; tellingen = []; gevraagdeDagen = [];
  feed = antwoord(bus('880001'), uur(2, 7));
  dagen = async () => new Map([['2026-06-15', stand()]]);
  deps = {
    sleutel: () => SLEUTEL,
    haal: (url, init) => { vragen.push({ url, init }); return feed(); },
    vloot: async () => ({ nummers: new Set(['880001', '880002']), voertuigen }),
    dagen: (d) => { gevraagdeDagen.push([...d]); return dagen(); },
    nu: () => nu,
    wacht: () => new Promise((klaar) => { setTimeout(klaar, 20); }),
    meld: (r) => { meldingen.push(r); },
    tel: (r) => { tellingen.push(r); },
  };
});

describe('één bus in het antwoord', () => {
  it('heeft precies deze velden, en geen andere', async () => {
    const uit = await maakLiveBussen(deps)();
    expect(uit).toEqual({
      staat: 'vers', nu: '2026-06-15T10:00:00.000Z', opgehaald: '2026-06-15T10:00:00.000Z', zonderPlaats: [],
      bussen: [{
        bus: '880001', dag: '2026-06-15', lat: 51.1, lon: 3.5, richting: 90, gemeten: '2026-06-15T09:59:00.000Z',
        loop: '9901', dienst: '901', van: 'Dorp A', naar: 'Dorp B', vertrek: '11:30', aankomst: '12:20', vertraging: 7, vertrektOm: null,
        volgende: { vertrek: '12:40', naar: 'Dorp A' }, laatsteRit: false,
        rit: '12', lijn: null, dienstUren: [{ van: '06:00', tot: '13:00' }], voertuig: null,
      }],
    });
  });
  it('een bus met een ritcode van een ander krijgt geen loop en geen dienst van ons', async () => {
    const vreemd = RIT.replace('VHO', 'ABC');
    feed = antwoord(bus('880001', { rit: vreemd }), uur(2, 0, { rit: vreemd }));
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ bus: '880001', loop: null, dienst: null, van: null, vertraging: 0 }]);
  });
  it('een onleesbare ritcode, geen rit, of geen gepland uur: de bus staat er, zonder dienst', async () => {
    feed = antwoord(bus('880001', { rit: 'onzin' }), bus('880002'));
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ bus: '880001', loop: null, dienst: null }, { bus: '880002', loop: '9901', dienst: null, vertraging: null }]);
  });
  it('wacht op zijn rit: het geplande vertrek staat erbij', async () => {
    feed = antwoord(bus('880001'), uur(3, 0, { nr: 1 }));
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ vertrektOm: '12:03', dienst: '901' }]);
    // Zonder eerste halte in de feed zegt de dienstopbouw het.
    const straks = RIT.replace('_12_', '_14_');
    feed = antwoord(bus('880001', { rit: straks }), uur(42, 0, { rit: straks }));
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ vertrektOm: '12:40', naar: 'Dorp A' }]);
  });
  it('een bus die na haar rit aangemeld blijft, houdt haar dienst en haar bestemming niet', async () => {
    // De laatste halte van rit 14 was om 13.00 uur, en nu is het 14.00 uur.
    nu = Date.parse('2026-06-15T12:00:00Z');
    const rit14 = RIT.replace('_12_', '_14_');
    feed = antwoord(bus('880001', { rit: rit14 }), uur(-60, 0, { rit: rit14 }));
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ bus: '880001', loop: '9901', dienst: null, van: null, naar: null, vertraging: null, volgende: null, laatsteRit: false }]);
  });
  it('dezelfde dienst bij twee bussen: bij geen van beide', async () => {
    feed = antwoord(bus('880001'), bus('880002'), uur(2, 0));
    expect((await maakLiveBussen(deps)()).bussen.map((b) => [b.bus, b.loop, b.dienst])).toEqual([['880001', '9901', null], ['880002', '9901', null]]);
    // Zegt De Lijn bij de rit welke bus ze rijdt, dan houdt die haar dienst.
    feed = antwoord(bus('880001'), bus('880002'), uur(2, 0, { bus: '880002' }));
    expect((await maakLiveBussen(deps)()).bussen.map((b) => [b.bus, b.dienst])).toEqual([['880001', null], ['880002', '901']]);
  });
});

describe('de gegevens van een aangeklikte bus', () => {
  const een = async () => (await maakLiveBussen(deps)()).bussen[0]!;
  const metLijn = (...lijnen: (string | undefined)[]) => {
    dagen = async () => new Map([['2026-06-15', stand({ ritten: [lijnen.map((lijn) => ({ ...stand().ritten[0]![0]!, ...(lijn ? { lijn } : {}) }))] })]]);
  };
  it('het ritnummer alleen bij onze eigen ritcode', async () => {
    expect((await een()).rit).toBe('12');
    const vreemd = RIT.replace('VHO', 'ABC');
    feed = antwoord(bus('880001', { rit: vreemd }), uur(2, 0, { rit: vreemd }));
    expect(await een()).toMatchObject({ rit: null, loop: null });
    feed = antwoord(bus('880001', { rit: 'onzin' }));
    expect((await een()).rit).toBeNull();
  });
  it('de lijn van de gevonden rit, nooit uit de ritcode', async () => {
    metLijn('77');
    expect(await een()).toMatchObject({ lijn: '77', naar: 'Dorp B' });
    // De rit is niet gevonden: dan staat er geen lijn, ook al begint de ritcode met 900.
    const onbekend = RIT.replace('_12_', '_99_');
    feed = antwoord(bus('880001', { rit: onbekend }), uur(2, 0, { rit: onbekend }));
    expect(await een()).toMatchObject({ rit: '99', lijn: null, naar: null });
  });
  it('noemt de dienstopbouw twee lijnen voor dezelfde rit, dan staat er geen, en de rit blijft', async () => {
    for (const lijnen of [['77', '78'], ['77', undefined]]) {
      metLijn(...lijnen);
      expect(await een()).toMatchObject({ dienst: '901', lijn: null, van: 'Dorp A', naar: 'Dorp B' });
    }
  });
  it('ook op een dag met een planning: twee lijnen voor dezelfde rit, dan staat er geen', async () => {
    for (const [lijnen, soll] of [[['77', '77'], '77'], [['77', '78'], null], [['77', undefined], null]] as const) {
      const ritten = lijnen.map((lijn) => ({ ...stand().ritten[0]![0]!, ...(lijn ? { lijn } : {}) }));
      dagen = async () => new Map([['2026-06-15', stand({ gepland: { nummers: new Set(['901']), ritten, onbekend: new Set() } })]]);
      expect(await een(), lijnen.join()).toMatchObject({ dienst: '901', lijn: soll, van: 'Dorp A', naar: 'Dorp B' });
    }
  });
  it('elk deel van de dienst met deze loop, ook na middernacht; een deel met een andere loop niet', async () => {
    dagen = async () => new Map([['2026-06-15', stand({ diensten: [
      { nummer: '901', delen: [{ loop: '9901', begin: u(6), einde: u(13) }, { loop: '9902', begin: u(14), einde: u(16) }, { loop: '9901', begin: u(20, 5), einde: u(25, 10) }] },
      { nummer: '902', delen: [{ loop: '9901', begin: u(16), einde: u(17) }] },
    ] })]]);
    expect(await een()).toMatchObject({ dienst: '901', dienstUren: [{ van: '06:00', tot: '13:00' }, { van: '20:05', tot: '01:10' }] });
  });
  it('valt de dienst weg, dan vallen haar uren mee weg', async () => {
    // Bij twee bussen tegelijk, en na het einde van haar deel.
    feed = antwoord(bus('880001'), bus('880002'), uur(2, 0));
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ dienst: null, dienstUren: [] }, { dienst: null, dienstUren: [] }]);
    nu = Date.parse('2026-06-15T12:00:00Z');
    feed = antwoord(bus('880001'), uur(-60, 0));
    expect(await een()).toMatchObject({ loop: '9901', dienst: null, dienstUren: [] });
  });
  it('het voertuig hoort bij het nummer; niet gekend of niet gelezen: niets', async () => {
    voertuigen.set('880001', 'Proefmerk 12, elektrisch');
    expect((await een()).voertuig).toBe('Proefmerk 12, elektrisch');
    feed = antwoord(bus('880002'));
    expect((await een()).voertuig).toBeNull();
    deps.vloot = async () => { throw new Error('connection failure'); };
    feed = antwoord(bus('880001'), uur(2, 7));
    expect(await een()).toMatchObject({ dienst: '901', voertuig: null });
  });
});

describe('de volgende rit op het scherm', () => {
  const rit14 = RIT.replace('_12_', '_14_');
  it('is ze geschrapt, dan staat er niets', async () => {
    const weg = (soort: unknown, dag = '20260615') => ({ tripUpdate: { trip: { tripId: rit14, startDate: dag, scheduleRelationship: soort } } });
    feed = antwoord(bus('880001'), uur(2, 7), weg('CANCELED'));
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ dienst: '901', naar: 'Dorp B', volgende: null, laatsteRit: false }]);
    // Die van gisteren is die van vandaag niet.
    feed = antwoord(bus('880001'), uur(2, 7), weg('CANCELED', '20260614'));
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ volgende: { vertrek: '12:40' } }]);
  });
  it('twee bussen op dezelfde loop: bij geen van beide een volgende of een laatste rit', async () => {
    feed = antwoord(bus('880001'), uur(2, 0), bus('880002', { rit: rit14 }), uur(42, 0, { rit: rit14 }));
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([
      { bus: '880001', dienst: null, naar: 'Dorp B', volgende: null, laatsteRit: false },
      { bus: '880002', dienst: null, naar: 'Dorp A', volgende: null, laatsteRit: false },
    ]);
  });
  it('een bus die al lang klaar is, telt daarbij niet mee', async () => {
    const vroeg = RIT.replace('_12_', '_10_');
    dagen = async () => new Map([['2026-06-15', stand({ ritten: [[...stand().ritten[0]!, { dienst: '901', loop: '9901', rit: '10', begin: u(8), einde: u(9), van: 'Dorp C', naar: 'Dorp A' }]] })]]);
    feed = antwoord(bus('880001'), uur(2, 0), bus('880002', { rit: vroeg }), uur(-180, 0, { rit: vroeg }));
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ bus: '880001', dienst: '901', volgende: { vertrek: '12:40' } }, { bus: '880002', loop: '9901', dienst: null, volgende: null }]);
  });
});

describe('op een dag met een planning', () => {
  const ritNr = (nr: string) => RIT.replace('_12_', `_${nr}_`);
  const gepland = (ritten: DagStand['ritten'][number] = []) => { dagen = async () => new Map([['2026-06-15', stand({ gepland: { nummers: new Set(['901']), ritten, onbekend: new Set() } })]]); };
  const klaar = (id: string, nr: string, min: number) => [bus(id, { rit: ritNr(nr) }), uur(-min, 0, { rit: ritNr(nr) })];
  const diensten = async () => (await maakLiveBussen(deps)()).bussen.map((b) => [b.bus, b.dienst]);

  it('een bus die al lang klaar is, neemt de dienst niet weg bij de bus die rijdt, ook zonder dienstopbouw', async () => {
    for (const ritten of [[], stand().ritten[0]!]) {
      gepland(ritten);
      feed = antwoord(bus('880001'), uur(2, 0), ...klaar('880002', '10', 180));
      expect(await diensten()).toEqual([['880001', '901'], ['880002', null]]);
      // Ook als de rijdende bus zelf twintig minuten te laat is.
      feed = antwoord(bus('880001'), uur(2, 22), ...klaar('880002', '10', 180));
      expect(await diensten()).toEqual([['880001', '901'], ['880002', null]]);
    }
    // Rijdt er geen andere, dan houdt ze hem tot het einde van de dienst.
    feed = antwoord(...klaar('880002', '10', 180));
    expect(await diensten()).toEqual([['880002', '901']]);
  });
  it('net klaar, of allebei al lang klaar: dan weten we niet welke van de twee verder rijdt', async () => {
    gepland();
    feed = antwoord(bus('880001'), uur(2, 0), ...klaar('880002', '10', 10));
    expect(await diensten()).toEqual([['880001', null], ['880002', null]]);
    feed = antwoord(...klaar('880001', '8', 200), ...klaar('880002', '10', 180));
    expect(await diensten()).toEqual([['880001', null], ['880002', null]]);
  });
  it('klaar, maar haar volgende rit moet nog beginnen: ze telt mee', async () => {
    gepland(stand().ritten[0]!);
    nu = Date.parse('2026-06-15T10:41:00Z'); // 12.41 uur: rit 12 is 21 minuten gedaan, rit 14 vertrok om 12.40 uur
    feed = antwoord(...klaar('880001', '12', 21), bus('880002', { rit: ritNr('14') }), uur(2, 0, { rit: ritNr('14') }));
    expect(await diensten()).toEqual([['880001', null], ['880002', null]]);
  });
  it('een bus zonder uren zegt niet dat ze rijdt, en houdt dus niets tegen', async () => {
    gepland(stand().ritten[0]!);
    feed = antwoord(bus('880001'), uur(2, 0), bus('880002', { rit: ritNr('14') }));
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ dienst: '901', volgende: { vertrek: '12:40' } }, { loop: '9901', dienst: null }]);
  });
  it('twee bussen op dezelfde loop, een op een rit die de dienstopbouw niet kent: bij geen van beide een volgende rit', async () => {
    gepland(stand().ritten[0]!);
    feed = antwoord(bus('880001'), uur(2, 0));
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ dienst: '901', volgende: { vertrek: '12:40' } }]);
    feed = antwoord(bus('880001'), uur(2, 0), bus('880002', { rit: ritNr('99') }), uur(2, 0, { rit: ritNr('99') }));
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ dienst: null, naar: 'Dorp B', volgende: null }, { dienst: null, volgende: null }]);
  });
});

describe('een bus die stilstaat: De Lijn geeft haar rit, maar geen uren', () => {
  const RIT14 = RIT.replace('_12_', '_14_');
  const NU = '2026-06-15T10:30:00Z'; // 12.30 uur: tussen rit 12 en rit 14
  const plan = (o: Partial<DagStand> = {}, nummers = ['901']) => {
    dagen = async () => new Map([['2026-06-15', stand({ gepland: { nummers: new Set(nummers), ritten: stand().ritten[0]!, onbekend: new Set() }, ...o })]]);
  };
  const bussen = async () => (await maakLiveBussen(deps)()).bussen;
  const diensten = async () => (await bussen()).map((b) => [b.bus, b.dienst]);
  beforeEach(() => { nu = Date.parse(NU); plan(); feed = antwoord(bus('880001', { rit: RIT14 })); });

  it('toont de dienst en verder niets, ook als er een dienstopbouw actief is', async () => {
    const leeg = { loop: '9901', dienst: '901', van: null, naar: null, vertrek: null, aankomst: null, vertraging: null, vertrektOm: null, volgende: null, laatsteRit: false };
    expect(await bussen()).toMatchObject([leeg]);
    expect(tellingen).toEqual(['Live voertuigen: 1 bussen, 1 met een leesbare rit, 1 met een dienst.']);
    // Ook niet op een uur waarop haar rit volgens de dienstopbouw zou rijden.
    nu = Date.parse('2026-06-15T10:45:00Z');
    feed = antwoord(bus('880001', { rit: RIT14 }));
    expect(await bussen()).toMatchObject([leeg]);
    plan({ ritten: [], gepland: { nummers: new Set(['901']), ritten: [], onbekend: new Set() } });
    expect(await bussen()).toMatchObject([leeg]);
  });
  it('buiten de uren van dat deel, en tussen twee delen van een gesplitste dienst: geen dienst', async () => {
    plan({ diensten: [{ nummer: '901', delen: [{ loop: '9901', begin: u(6), einde: u(13) }, { loop: '9901', begin: u(15), einde: u(18) }] }] });
    const uit: [string, string | null][] = [];
    for (const uurUtc of ['03:59', '04:00', '11:00', '11:01', '12:59', '13:00', '16:00', '16:01']) {
      nu = Date.parse(`2026-06-15T${uurUtc}:00Z`);
      feed = antwoord(bus('880001', { rit: RIT14 }));
      uit.push([uurUtc, (await bussen())[0]!.dienst]);
    }
    expect(uit).toEqual([['03:59', null], ['04:00', '901'], ['11:00', '901'], ['11:01', null], ['12:59', null], ['13:00', '901'], ['16:00', '901'], ['16:01', null]]);
  });
  it('staat de dienst open, dan komt er geen, en zegt de telling "geen uur"', async () => {
    plan({}, ['955']);
    expect(await bussen()).toMatchObject([{ loop: '9901', dienst: null }]);
    expect(tellingen).toEqual(['Live voertuigen: 1 bussen, 1 met een leesbare rit, 0 met een dienst. Zonder dienst: 1 geen uur.']);
  });
  it('toont wel het ritnummer dat De Lijn geeft en de uren van haar dienst', async () => {
    expect(await bussen()).toMatchObject([{ rit: '14', lijn: null, dienstUren: [{ van: '06:00', tot: '13:00' }] }]);
  });
  it('zonder planning voor die dag, of zonder zeker dagtype, blijft er geen dienst', async () => {
    dagen = async () => new Map([['2026-06-15', stand()]]);
    expect(await diensten()).toEqual([['880001', null]]);
    dagen = async () => new Map();
    expect(await diensten()).toEqual([['880001', null]]);
  });
  it('een rit van een ander krijgt er geen', async () => {
    feed = antwoord(bus('880001', { rit: RIT14.replace('9901VHO', '9901ABC') }));
    expect(await bussen()).toMatchObject([{ loop: null, dienst: null }]);
  });
  it('rijdt een andere bus die dienst, dan houdt die hem; staan er twee stil op dezelfde loop, dan geen van beide', async () => {
    feed = antwoord(bus('880001', { rit: RIT14 }), bus('880002'), uur(2, 12));
    expect(await diensten()).toEqual([['880001', null], ['880002', '901']]);
    feed = antwoord(bus('880001', { rit: RIT14 }), bus('880002', { rit: RIT14 }));
    expect(await diensten()).toEqual([['880001', null], ['880002', null]]);
    expect(tellingen).toEqual([
      'Live voertuigen: 2 bussen, 2 met een leesbare rit, 1 met een dienst. Zonder dienst: 1 geen uur.',
      'Live voertuigen: 2 bussen, 2 met een leesbare rit, 0 met een dienst. Zonder dienst: 2 geen uur.',
    ]);
  });
  it('rijdt een andere bus op die loop zonder dat we haar dienst kennen, dan krijgt de stille hem ook niet', async () => {
    // Het deel begint om 12.30 uur. De rijdende bus moest om 12.29 uur aan haar halte zijn en is te laat.
    plan({ diensten: [{ nummer: '901', delen: [{ loop: '9901', begin: u(12, 30), einde: u(18) }] }] });
    feed = antwoord(bus('880001', { rit: RIT14 }), bus('880002'), uur(3, 4));
    expect(await diensten()).toEqual([['880001', null], ['880002', null]]);
    expect(tellingen).toEqual(['Live voertuigen: 2 bussen, 2 met een leesbare rit, 0 met een dienst. Zonder dienst: 1 geen uur, 1 loop niet gekend.']);
    // Rijdt die andere op een andere loop, dan zegt dat niets.
    feed = antwoord(bus('880001', { rit: RIT14 }), bus('880002', { rit: RIT.replace('9901VHO', '9902VHO') }), uur(3, 4, { rit: RIT.replace('9901VHO', '9902VHO') }));
    expect(await diensten()).toEqual([['880001', '901'], ['880002', null]]);
  });
  it('staan de uren van haar rit alleen op naam van een andere bus, dan rijdt die haar rit: geen dienst', async () => {
    const gewoon = Object.keys((await bussen())[0]!);
    // De andere bus geeft geen plaats door, dus ze staat zelf niet op de kaart.
    feed = antwoord(bus('880001', { rit: RIT14 }), uur(3, 0, { rit: RIT14, bus: '880002' }));
    const uit = await bussen();
    expect(uit).toMatchObject([{ bus: '880001', loop: '9901', dienst: null, van: null, naar: null, volgende: null, laatsteRit: false }]);
    expect(Object.keys(uit[0]!)).toEqual(gewoon);
    expect(tellingen.at(-1)).toBe('Live voertuigen: 1 bussen, 1 met een leesbare rit, 0 met een dienst. Zonder dienst: 1 geen uur.');
  });
  it('uren zonder busnummer, of van haar zelf maar leeg, veranderen niets aan haar dienst', async () => {
    const leeg = (id?: string) => ({ tripUpdate: { trip: { tripId: RIT14, startDate: '20260615' }, timestamp: nu / 1000, stopTimeUpdate: [], ...(id ? { vehicle: { id } } : {}) } });
    const ander = uur(3, 0, { rit: RIT14, bus: '880002' });
    for (const uren of [[], [leeg()], [leeg('880001')], [ander, leeg('880001')], [leeg(), ander]]) {
      feed = antwoord(bus('880001', { rit: RIT14 }), ...uren);
      expect(await diensten()).toEqual([['880001', '901']]);
    }
  });
  it('naast een bus die lang klaar is met haar rit weten we niet welke verder rijdt: geen van beide', async () => {
    const RIT10 = RIT.replace('_12_', '_10_');
    feed = antwoord(bus('880001', { rit: RIT14 }), bus('880002', { rit: RIT10 }), uur(-180, 0, { rit: RIT10 }));
    expect(await diensten()).toEqual([['880001', null], ['880002', null]]);
  });
  it('een bus die lang klaar is en geen dienst heeft, houdt niets tegen', async () => {
    // Haar dienst van de ochtend stond open; de loop hoort nu bij een andere.
    plan({ diensten: [{ nummer: '955', delen: [{ loop: '9901', begin: u(6), einde: u(10) }] }, { nummer: '901', delen: [{ loop: '9901', begin: u(11), einde: u(13) }] }] });
    const RIT10 = RIT.replace('_12_', '_10_');
    feed = antwoord(bus('880001', { rit: RIT14 }), bus('880002', { rit: RIT10 }), uur(-180, 0, { rit: RIT10 }));
    expect(await diensten()).toEqual([['880001', '901'], ['880002', null]]);
  });
  it('schrapt De Lijn haar rit, dan blijft het de dienst van haar loop', async () => {
    feed = antwoord(bus('880001', { rit: RIT14 }), { tripUpdate: { trip: { tripId: RIT14, startDate: '20260615', scheduleRelationship: 'CANCELED' }, timestamp: nu / 1000 } });
    expect(await bussen()).toMatchObject([{ dienst: '901', van: null, naar: null }]);
  });
  it('een rit van gisteren na middernacht: de klok loopt door, tot het einde van het deel', async () => {
    const nacht = stand({ diensten: [{ nummer: '909', delen: [{ loop: '9901', begin: u(17), einde: u(25) }] }], gepland: { nummers: new Set(['909']), ritten: [], onbekend: new Set() } });
    const vandaag = stand({ diensten: [{ nummer: '777', delen: [{ loop: '9901', begin: 0, einde: u(6) }] }], gepland: { nummers: new Set(['777']), ritten: [], onbekend: new Set() } });
    dagen = async () => new Map([['2026-06-15', nacht], ['2026-06-16', vandaag]]);
    nu = Date.parse('2026-06-15T23:00:00Z'); // 01.00 uur op 16 juni
    feed = antwoord(bus('880001'));
    expect(await bussen()).toMatchObject([{ dag: '2026-06-15', dienst: '909' }]);
    nu += 60_000;
    feed = antwoord(bus('880001'));
    expect(await bussen()).toMatchObject([{ dag: '2026-06-15', dienst: null }]);
  });
});

describe('de regel met aantallen', () => {
  const rit = (nr: string, o: { code?: string; loop?: string } = {}) => RIT.replace('_12_', `_${nr}_`).replace('9901VHO', `${o.loop ?? '9901'}${o.code ?? 'VHO'}`);

  it('zegt hoeveel bussen een dienst kregen en waarom de andere niet, zonder één nummer van een bus, loop, dienst of plaats', async () => {
    const weg = [rit('77'), rit('12', { loop: '9977' }), rit('12', { code: 'ABC' })];
    dagen = async () => new Map([['2026-06-15', stand({ diensten: [{ nummer: '901', delen: [{ loop: '9901', begin: u(6), einde: u(13) }] }, { nummer: '905', delen: [{ loop: '9905', begin: u(6), einde: u(13) }] }], verwacht: new Set(['901', '905']) })]]);
    deps.vloot = async () => ({ nummers: new Set(['880006', '880007', '880008']), voertuigen });
    feed = antwoord(
      bus('880001'), uur(2, 7),
      ...weg.flatMap((r, i) => [bus(`88000${i + 2}`, { rit: r }), uur(2, 0, { rit: r })]),
      bus('880005', { dag: '20260614' }), uur(2, 0, { dag: '20260614' }),
      bus('880006', { rit: 'onzin' }), bus('880007', { rit: rit('14') }), bus('880008', { rit: rit('12', { code: 'ABC' }) }),
      ...['880009', '880010'].map((b) => bus(b, { rit: rit('12', { loop: '9905' }) })), uur(2, 0, { rit: rit('12', { loop: '9905' }) }),
    );
    await maakLiveBussen(deps)();
    expect(tellingen).toEqual(['Live voertuigen: 9 bussen, 8 met een leesbare rit, 1 met een dienst. Zonder dienst: 1 rit van een ander, 1 geen zeker dagtype, 1 geen uur, 1 loop niet gekend, 1 bronnen spreken elkaar tegen, 2 zelfde dienst twee keer.']);
    expect(meldingen).toEqual([]);
  });
  it('hoogstens één keer per kwartier, alleen als er iemand kijkt, en niet bij een storing', async () => {
    const lees = maakLiveBussen(deps);
    for (let i = 0; i < 45; i += 1) { await lees(); nu += 20_000; }
    expect(tellingen).toEqual(['Live voertuigen: 1 bussen, 1 met een leesbare rit, 1 met een dienst.']);
    const goed = feed;
    feed = async () => new Response('', { status: 503 });
    await lees();
    expect(tellingen).toHaveLength(1);
    feed = goed;
    nu += 15_000;
    await lees();
    expect(tellingen).toHaveLength(2);
  });
});

describe('een antwoord dat er anders uitziet', () => {
  it.each([['geen JSON', '<html>onderhoud</html>'], ['leeg', ''], ['null', 'null'], ['een foutobject', '{"statusCode":429,"message":"quota"}'], ['geen lijst', '{"entity":{}}']])('%s: een storing, geen lege weg en geen fout voor wie kijkt', async (_naam, tekst) => {
    feed = async () => new Response(tekst, { status: 200 });
    expect(await maakLiveBussen(deps)()).toMatchObject({ staat: 'geen_antwoord', opgehaald: null, bussen: [], zonderPlaats: [] });
    expect(meldingen).toEqual([expect.stringMatching(/^Live voertuigen: geen antwoord van De Lijn \((SyntaxError|Error)\)\.$/)]);
  });
  it('een lege lijst is geen storing: er rijdt niets', async () => {
    feed = antwoord();
    expect(await maakLiveBussen(deps)()).toMatchObject({ staat: 'vers', bussen: [], zonderPlaats: [] });
    expect(meldingen).toEqual([]);
  });
});

describe('de dienstdag', () => {
  it('na middernacht telt de dienstdag van de rit, niet de kalenderdag', async () => {
    nu = Date.parse('2026-06-15T22:20:00Z'); // 00.20 uur op 16 juni
    const nacht = stand({ diensten: [{ nummer: '909', delen: [{ loop: '9901', begin: u(17), einde: u(25) }] }], verwacht: new Set(['909']), ritten: [[{ dienst: '909', loop: '9901', rit: '12', begin: u(24, 5), einde: u(24, 45), van: 'Dorp A', naar: 'Dorp B' }]] });
    dagen = async () => new Map([['2026-06-15', nacht], ['2026-06-16', stand()]]);
    feed = antwoord(bus('880001'), uur(2, 0));
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ dag: '2026-06-15', dienst: '909', vertrek: '00:05', aankomst: '00:45' }]);
    expect(gevraagdeDagen).toEqual([['2026-06-15', '2026-06-16']]);
  });
  it('rond 1 januari: de rit van 31 december houdt de oude dienstregeling, die van 1 januari krijgt de nieuwe', async () => {
    nu = Date.parse('2026-12-31T23:20:00Z'); // 00.20 uur op 1 januari
    const oud = stand({ diensten: [{ nummer: '909', delen: [{ loop: '9901', begin: u(17), einde: u(25) }] }], verwacht: new Set(['909']), ritten: [] });
    const nieuw = stand({ diensten: [{ nummer: '777', delen: [{ loop: '9901', begin: 0, einde: u(6) }] }], verwacht: new Set(['777']), ritten: [] });
    dagen = async () => new Map([['2026-12-31', oud], ['2027-01-01', nieuw]]);
    feed = antwoord(bus('880001', { dag: '20261231' }), uur(2, 0, { dag: '20261231' }));
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ dag: '2026-12-31', dienst: '909' }]);
    feed = antwoord(bus('880001', { dag: '20270101' }), uur(2, 0, { dag: '20270101' }));
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ dag: '2027-01-01', dienst: '777' }]);
  });
  it('een dienstopbouw van de vorige dienstregeling geeft nooit een van, een naar of een foute dienst', async () => {
    // Dezelfde loop en hetzelfde ritnummer bestaan in beide, maar bij een andere dienst.
    dagen = async () => new Map([['2026-06-15', stand({ diensten: [{ nummer: '777', delen: [{ loop: '9901', begin: u(6), einde: u(13) }] }], verwacht: new Set(['777']) })]]);
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ loop: '9901', dienst: null, van: null, naar: null, volgende: null }]);
  });
  it('een dag die de server niet kent, of een leesfout: geen dienst, wel de bus', async () => {
    dagen = async () => new Map();
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ loop: '9901', dienst: null }]);
    dagen = async () => { throw new Error('connection failure'); };
    expect((await maakLiveBussen(deps)()).bussen).toMatchObject([{ loop: '9901', dienst: null }]);
    expect(meldingen).toEqual(['Live voertuigen: de diensten van de dag niet gelezen (Error).']);
  });
});

describe('ophalen en onthouden', () => {
  it('zonder sleutel: niet gekoppeld, en er vertrekt niets', async () => {
    deps.sleutel = () => '';
    expect(await maakLiveBussen(deps)()).toEqual({ staat: 'niet_gekoppeld', nu: '2026-06-15T10:00:00.000Z', opgehaald: null, bussen: [], zonderPlaats: [] });
    expect(vragen).toEqual([]);
  });
  it('de sleutel gaat alleen in de header mee, naar één vast adres', async () => {
    await maakLiveBussen(deps)();
    expect(vragen).toHaveLength(1);
    expect(vragen[0].url).toBe(FEED_URL);
    expect(vragen[0].url).not.toContain(SLEUTEL);
    expect(vragen[0].init.headers).toMatchObject({ 'Ocp-Apim-Subscription-Key': SLEUTEL });
    expect(vragen[0].init.redirect).toBe('error');
  });
  it('wie samen kijkt, deelt één verzoek; binnen 15 seconden komt er geen tweede', async () => {
    const lees = maakLiveBussen(deps);
    await Promise.all([lees(), lees(), lees()]);
    nu += 14_000;
    await lees();
    expect(vragen).toHaveLength(1);
    nu += 1_000;
    await lees();
    expect(vragen).toHaveLength(2);
    // De dienstregeling van de dag is niet opnieuw gelezen.
    expect(gevraagdeDagen).toHaveLength(1);
  });
  it('niemand kijkt: er vertrekt niets', async () => {
    const lees = maakLiveBussen(deps);
    await lees();
    nu += 60 * 60_000;
    expect(vragen).toHaveLength(1);
  });
  it('wie elke 20 seconden kijkt, krijgt elke keer een nieuwe stand', async () => {
    const lees = maakLiveBussen(deps);
    const uren: (string | null)[] = [];
    // De vraag van het scherm komt om de 20 seconden, het antwoord van De Lijn telkens iets later.
    for (let i = 0; i < 4; i += 1) {
      feed = async () => { nu += 1_500; return antwoord(bus('880001'), uur(2, 0))(); };
      uren.push((await lees()).opgehaald);
      nu += 18_500;
    }
    expect(new Set(uren).size).toBe(4);
  });
  it('wie de stand laat ophalen wacht tot ze er is; wie intussen kijkt krijgt de jonge stand meteen', async () => {
    const lees = maakLiveBussen(deps);
    await lees();
    nu += 25_000;
    let klaar: (r: Response) => void = () => {};
    feed = () => new Promise((r) => { klaar = r; });
    const wachter = lees();
    expect(await lees()).toMatchObject({ staat: 'vers', opgehaald: '2026-06-15T10:00:00.000Z' });
    let binnen = false;
    void wachter.then(() => { binnen = true; });
    await new Promise((r) => { setTimeout(r, 40); });
    // Antwoorden vóór de stand er is mag niet: daarna kan de functie stilvallen.
    expect(binnen).toBe(false);
    klaar(await antwoord(bus('880001'), uur(2, 9))());
    expect(await wachter).toMatchObject({ opgehaald: '2026-06-15T10:00:25.000Z', bussen: [{ vertraging: 9 }] });
    expect(vragen).toHaveLength(2);
  });
  it('een poging die nooit eindigt houdt niemand tegen: na 15 seconden begint er een nieuwe', async () => {
    const lees = maakLiveBussen(deps);
    await lees();
    nu += 70_000;
    feed = () => new Promise(() => {});
    void lees();
    nu += 15_000;
    feed = antwoord(bus('880001'), uur(2, 3));
    expect(await lees()).toMatchObject({ staat: 'vers', bussen: [{ vertraging: 3 }] });
    expect(vragen).toHaveLength(3);
    expect(meldingen).toEqual([]);
  });
  it('een lezing uit de database die blijft hangen houdt de bussen niet tegen', async () => {
    dagen = () => new Promise(() => {});
    expect(await maakLiveBussen(deps)()).toMatchObject({ staat: 'vers', bussen: [{ bus: '880001', dienst: null }] });
    expect(meldingen).toEqual(['Live voertuigen: de diensten van de dag niet gelezen (te traag).']);
    deps.vloot = () => new Promise(() => {});
    expect(await maakLiveBussen(deps)()).toMatchObject({ staat: 'vers', bussen: [{ bus: '880001' }], zonderPlaats: [] });
  });
  it('een lezing uit de database die te laat komt, zet geen nieuwere terug', async () => {
    const met = (nummer: string) => new Map([['2026-06-15', stand({ diensten: [{ nummer, delen: [{ loop: '9901', begin: u(6), einde: u(13) }] }], verwacht: new Set([nummer]), ritten: [stand().ritten[0]!.map((r) => ({ ...r, dienst: nummer }))] })]]);
    let geefOud!: () => void;
    dagen = () => new Promise((klaar) => { geefOud = () => klaar(met('701')); });
    const lees = maakLiveBussen(deps);
    expect((await lees()).bussen).toMatchObject([{ dienst: null }]);
    nu += 20_000; dagen = async () => met('702'); feed = antwoord(bus('880001'), uur(2, 7));
    expect((await lees()).bussen).toMatchObject([{ dienst: '702' }]);
    geefOud(); await new Promise((r) => { setTimeout(r, 5); });
    nu += 20_000; feed = antwoord(bus('880001'), uur(2, 7));
    expect((await lees()).bussen).toMatchObject([{ dienst: '702' }]);
  });
  it('mislukt een poging die vervangen is, dan blijft het bij het ene verzoek dat loopt', async () => {
    const vast: ((e: Error) => void)[] = [];
    feed = () => new Promise((_geef, faal) => { vast.push(faal); });
    const lees = maakLiveBussen(deps);
    const a = lees();
    nu += 20_000; void lees();
    vast[0]!(new Error('te laat')); await a;
    nu += 1_000; void lees();
    expect(vragen).toHaveLength(2);
  });
  it('een poging die vervangen is, zet geen oudere stand terug en meldt geen storing', async () => {
    const eerste: { geef: (r: Response) => void; faal: (e: Error) => void }[] = [];
    feed = () => new Promise((geef, faal) => { eerste.push({ geef, faal }); });
    const lees = maakLiveBussen(deps);
    const a = lees();
    nu += 20_000; const b = lees();
    nu += 20_000; const laat = nu; feed = antwoord(bus('880002'), uur(2, 7));
    expect((await lees()).bussen).toMatchObject([{ bus: '880002' }]);
    // De eerste komt alsnog binnen, met een klok die intussen niet terugloopt: ze telt gewoon.
    eerste[0]!.faal(new Error('te laat'));
    expect(await a).toMatchObject({ staat: 'vers', bussen: [{ bus: '880002' }] });
    nu = laat - 5_000; eerste[1]!.geef(await antwoord(bus('880001'))()); await b; nu = laat;
    expect((await lees()).bussen).toMatchObject([{ bus: '880002' }]);
    expect(meldingen).toEqual([]);
  });
  it('valt De Lijn weg: de laatste stand blijft vijf minuten staan met haar uur, daarna niets meer', async () => {
    const lees = maakLiveBussen(deps);
    await lees();
    feed = async () => new Response('stuk', { status: 503 });
    nu += 90_000;
    expect(await lees()).toMatchObject({ staat: 'oud', opgehaald: '2026-06-15T10:00:00.000Z', bussen: [{ bus: '880001' }] });
    nu += 3 * 60_000;
    expect(await lees()).toMatchObject({ staat: 'oud' });
    nu += 60_000;
    expect(await lees()).toMatchObject({ staat: 'geen_antwoord', opgehaald: null, bussen: [], zonderPlaats: [] });
    expect(meldingen).toEqual(['Live voertuigen: geen antwoord van De Lijn (status 503).']);
    feed = antwoord(bus('880001'), uur(2, 0));
    nu += 20_000;
    expect(await lees()).toMatchObject({ staat: 'vers' });
  });
  it('na een mislukte poging komt er vijftien seconden geen nieuwe, en wie dan kijkt wacht niet', async () => {
    feed = async () => new Response('nee', { status: 401 });
    const lees = maakLiveBussen(deps);
    await lees(); await lees(); await lees();
    nu += 14_000;
    await lees();
    expect(vragen).toHaveLength(1);
    nu += 1_000;
    feed = () => new Promise(() => {});
    void lees();
    // Zolang de vorige poging mislukte, krijgt een tweede lezer meteen antwoord.
    expect(await lees()).toMatchObject({ staat: 'geen_antwoord' });
    expect(vragen).toHaveLength(2);
  });
  it('de tekst van een fout komt nooit in een logregel: daar kan de sleutel in staan', async () => {
    feed = async () => { throw new TypeError(`Headers.append: "${SLEUTEL}" is an invalid header value.`); };
    const uit = await maakLiveBussen(deps)();
    expect(uit.staat).toBe('geen_antwoord');
    expect(meldingen).toEqual(['Live voertuigen: geen antwoord van De Lijn (TypeError).']);
    expect(JSON.stringify([uit, meldingen])).not.toContain(SLEUTEL);
  });
  it('een antwoord dat geen feed is telt als storing', async () => {
    feed = async () => new Response('{"message":"ok"}', { status: 200 });
    expect((await maakLiveBussen(deps)()).staat).toBe('geen_antwoord');
    feed = async () => new Response('<html>', { status: 200 });
    expect((await maakLiveBussen(deps)()).staat).toBe('geen_antwoord');
  });
  it('zonder de lijst van de voertuigen blijven de bussen met onze ritcode', async () => {
    deps.vloot = async () => { throw new Error('connection failure'); };
    feed = antwoord(bus('880001'), bus('880002', { rit: 'onzin' }), uur(2, 0));
    expect(await maakLiveBussen(deps)()).toMatchObject({ staat: 'vers', bussen: [{ bus: '880001', dienst: '901' }], zonderPlaats: [] });
  });
  it('geen enkele bus onderweg is een gewone stand', async () => {
    feed = antwoord();
    expect(await maakLiveBussen(deps)()).toMatchObject({ staat: 'vers', bussen: [], zonderPlaats: [] });
  });
});
