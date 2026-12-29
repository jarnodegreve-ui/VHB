// @vitest-environment node
import { api, baseUrl, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveBussenAntwoord } from '../../shared/liveBussen';
import type { leesDagen as LeesDagen } from '../../api/_lib/liveBussen/bronnen';

// Live voertuigen: wie het adres leest, wat er in het antwoord staat, en wat de
// server daarvoor uit de database haalt. De Lijn is hier een nagemaakt
// antwoord; er vertrekt nooit een echt verzoek. Alle bussen, loops, diensten en
// plaatsen zijn verzonnen.
const PAD = '/api/live-bussen';
const DAG = '2026-06-16'; // een dinsdag
const RIT = '900_12_345_6--260001P_1-9901VHO1234_55_abc';
const u = (uur: number, min = 0) => uur * 60 + min;

let feedVragen = 0;
let zonderUren = false;
let reserveOnderweg = false;
const echteFetch = globalThis.fetch;

const segment = (o: Record<string, unknown>) => ({
  id: `s-${mem.loonRijen.service_segments.length + 1}`, import_id: 'imp-1', volgorde: 1, type: 'RIT', duur_min: 50, loop: '9901', rit: '12', vertrek: 'Dorp A', aankomst: 'Dorp B', ...o,
});
const zet = (...rijen: Record<string, unknown>[]) => { for (const r of rijen) mem.loonRijen.service_segments.push(segment(r)); };

beforeEach(() => {
  vi.setSystemTime(new Date(`${DAG}T10:00:00Z`));
  vi.stubEnv('DELIJN_REALTIME_KEY', 'geheime-proefsleutel');
  feedVragen = 0;
  zonderUren = false;
  reserveOnderweg = false;
  mem.users.push({ id: '5', name: 'Toon Technieker', email: 'tech@vhb.be', role: 'technieker', isActive: true });
  mem.devices.push({ ...mem.devices[0], userId: '5' });
  mem.loonRijen.vehicles = [
    { id: 'v1', busnr: '880 001', kort_nr: 1, status: 'actief', categorie: 'bus', type: 'lijnbus', nummerplaat: '1-PRO-001', chassisnr: 'CHASSIS00001', merk: 'Proefmerk 12', aandrijving: 'elektrisch', opmerking: 'Notitie over deze bus' },
    { id: 'v2', busnr: '880002', kort_nr: 2, status: 'reserve', categorie: 'bus', type: 'standaard' },
    { id: 'v3', busnr: '880003', kort_nr: 3, status: 'uit_dienst', categorie: 'bus', type: 'standaard' },
    { id: 'v4', busnr: '880004', kort_nr: 4, status: 'actief', categorie: 'privewagen', type: 'standaard' },
    { id: 'v5', busnr: '880005', kort_nr: 5, status: 'actief', categorie: 'bedrijfswagen', type: 'standaard' },
  ];
  mem.loonRijen.dagtype_codes = [];
  mem.loonRijen.service_segment_imports = [{ id: 'imp-1', created_at: '2026-06-01T08:00:00Z', actief: true, dagtypes: ['21/0', '22/0', '31/0'] }];
  mem.planningMatrix = [{ id: 'm', source_date: DAG, day_type: '22', assignments: { 'Chauffeur A': '901' }, raw_row: 'Chauffeur A' }];
  mem.services = [
    { id: 'd1', serviceNumber: '901', startTime: '06:00', endTime: '13:00', loopnr: '9901' },
    { id: 'd2', serviceNumber: '931', startTime: '06:00', endTime: '13:00', loopnr: '9901' },
  ];
  mem.coverageExpectations = { schooldag: ['901'], vakantie: ['931'] };
  zet({ service_number: '901', dagtype_code: '21/0', start_min: u(11, 30), einde_min: u(12, 20), lijn: '77' }, { service_number: '931', dagtype_code: '31/0', start_min: u(11, 30), einde_min: u(12, 20), aankomst: 'Dorp Z' });
  vi.stubGlobal('fetch', (async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith(baseUrl)) return echteFetch(input, init);
    feedVragen += 1;
    const nu = Date.now() / 1000;
    const trip = { tripId: RIT, startDate: DAG.replaceAll('-', '') };
    const plaats = (id: string, t: object | undefined) => ({ vehicle: { trip: t, position: { latitude: 51.1, longitude: 3.5, bearing: 90 }, timestamp: nu - 30, vehicle: { id }, driver: { name: 'Chauffeur A' } } });
    return new Response(JSON.stringify({
      entity: [
        plaats('880001', trip), plaats('880003', undefined), plaats('880004', undefined), plaats('880005', undefined), plaats('770001', undefined),
        ...(reserveOnderweg ? [plaats('880002', undefined)] : []),
        ...(zonderUren ? [] : [{ tripUpdate: { trip, timestamp: nu, vehicle: { id: '880001' }, stopTimeUpdate: [{ stopSequence: 6, departure: { time: nu + 120, delay: 420 } }] } }]),
      ],
    }), { status: 200 });
  }) satisfies typeof fetch);
});
afterEach(() => { vi.unstubAllEnvs(); vi.stubGlobal('fetch', echteFetch); });

describe('GET /api/live-bussen', () => {
  it('planner en admin krijgen hetzelfde antwoord, zonder één naam en met precies deze velden', async () => {
    const antwoorden = await Promise.all(['tok-planner', 'tok-planner', 'tok-admin', 'tok-admin'].map((token) => api('GET', PAD, { token })));
    for (const { status, json, headers } of antwoorden) {
      expect(status).toBe(200);
      expect(headers.get('cache-control')).toBe('no-store');
      expect(Object.keys(json).sort()).toEqual(['bussen', 'nu', 'opgehaald', 'staat', 'zonderPlaats']);
      expect((json as LiveBussenAntwoord).bussen).toHaveLength(1);
      expect(Object.keys(json.bussen[0]).sort()).toEqual([
        'aankomst', 'bus', 'dag', 'dienst', 'dienstUren', 'gemeten', 'laatsteRit', 'lat', 'lijn', 'lon', 'loop', 'naar', 'richting', 'rit', 'van', 'vertraging', 'vertrek', 'vertrektOm', 'voertuig', 'volgende',
      ]);
      expect(json.bussen[0]).toMatchObject({ bus: '880001', loop: '9901', dienst: '901', van: 'Dorp A', naar: 'Dorp B', vertraging: 7, rit: '12', lijn: '77', dienstUren: [{ van: '06:00', tot: '13:00' }], voertuig: 'Proefmerk 12, elektrisch' });
      // Een scherm dat nog openstaat leest dit veld bij elke verversing: het
      // blijft een lijst, en ze is leeg, ook al geeft de 880002 geen plaats door.
      expect(json.zonderPlaats).toEqual([]);
      expect(JSON.stringify(json)).not.toContain('880002');
      const tekst = JSON.stringify(json);
      for (const u2 of mem.users) expect(tekst).not.toContain(u2.name);
      for (const verboden of ['Chauffeur', 'PRO', 'CHASSIS', 'Notitie', 'proefsleutel', 'driver']) expect(tekst).not.toContain(verboden);
    }
    // Vier keer gevraagd, één keer opgehaald.
    expect(feedVragen).toBe(1);
  });
  it('een bus uit Voertuigen staat er ook zonder rit; een wagen, een bus uit dienst of een bus van een ander niet', async () => {
    reserveOnderweg = true;
    vi.setSystemTime(new Date(`${DAG}T10:20:00Z`));
    const { json } = await api('GET', PAD, { token: 'tok-planner' });
    expect((json as LiveBussenAntwoord).bussen.map((b) => [b.bus, b.loop])).toEqual([['880001', '9901'], ['880002', null]]);
  });
  it('chauffeur en technieker: 403, en er wordt niets gevraagd of gelogd', async () => {
    // Een half uur verder: de server heeft geen stand meer in het geheugen.
    vi.setSystemTime(new Date(`${DAG}T10:30:00Z`));
    mem.users.find((x) => x.id === '4').ookTechnieker = true;
    const gelogd = (['log', 'warn', 'error'] as const).map((soort) => vi.spyOn(console, soort).mockImplementation(() => {}));
    try {
      for (const token of ['tok-a', 'tok-tech', 'tok-b']) {
        // Een scherm dat nog openstaat blijft vragen.
        for (let i = 0; i < 3; i += 1) {
          const { status, json } = await api('GET', PAD, { token });
          expect([token, status, json]).toEqual([token, 403, { error: 'Onvoldoende rechten.' }]);
        }
      }
      expect([feedVragen, gelogd.flatMap((g) => g.mock.calls)]).toEqual([0, []]);
    } finally {
      for (const g of gelogd) g.mockRestore();
    }
  });
  it('zonder login: 401, en er vertrekt niets', async () => {
    const res = await api('GET', PAD);
    expect(res.status).toBe(401);
    expect(JSON.stringify(res.json)).not.toContain('bussen');
    expect(feedVragen).toBe(0);
  });
  it('zonder sleutel zegt de server netjes dat het niet gekoppeld is', async () => {
    vi.stubEnv('DELIJN_REALTIME_KEY', '');
    const { status, json } = await api('GET', PAD, { token: 'tok-planner' });
    expect([status, json.staat, json.bussen, json.zonderPlaats]).toEqual([200, 'niet_gekoppeld', [], []]);
    expect(feedVragen).toBe(0);
  });
  it('geeft De Lijn geen uren, dan staat de geplande dienst er zonder rit', async () => {
    zonderUren = true;
    vi.setSystemTime(new Date(`${DAG}T10:40:00Z`));
    const { status, json } = await api('GET', PAD, { token: 'tok-planner' });
    expect([status, json.bussen]).toMatchObject([200, [{ bus: '880001', loop: '9901', dienst: '901', van: null, naar: null, vertrek: null, volgende: null, laatsteRit: false }]]);
  });
  it('leest nooit de planning, en van de bezetting van de matrix komt er geen naam in het antwoord of in een logregel', async () => {
    const opslag = await import('../../api/_lib/storage.js');
    const gelogd = (['log', 'info', 'warn', 'error'] as const).map((soort) => vi.spyOn(console, soort).mockImplementation(() => {}));
    const NAAM = /Chauffeur|Zilver|Koper|ziek|901|9901/;
    mem.planningLezingen = 0;
    mem.matrixMaandFilters = [];
    try {
      mem.planningMatrix[0].assignments = { 'Chauffeur Zilver': '901', 'Chauffeur A': 'ziek', 'Chauffeur B': 'vervangt Chauffeur Koper' };
      vi.setSystemTime(new Date(`${DAG}T11:00:00Z`));
      const goed = await api('GET', PAD, { token: 'tok-planner' });
      expect([goed.status, goed.json.bussen[0].dienst]).toEqual([200, '901']);
      expect(JSON.stringify(goed.json)).not.toMatch(/Chauffeur|Zilver|Koper|ziek/);
      // De regel met aantallen is er, zonder nummers of namen.
      const regels = () => gelogd.flatMap((g) => g.mock.calls).map((c) => c.join(' ')).filter((r) => r.includes('Live voertuigen'));
      expect(regels()).toHaveLength(1);
      expect(regels()[0]).not.toMatch(NAAM);

      // Een leesfout die zelf een naam draagt.
      vi.setSystemTime(new Date(`${DAG}T11:30:00Z`));
      const fout = Object.assign(new Error('rij van Chauffeur Zilver niet leesbaar'), { details: 'Chauffeur Koper' });
      const spion = vi.spyOn(opslag, 'getMatrixDagen').mockRejectedValue(fout);
      const stuk = await api('GET', PAD, { token: 'tok-planner' });
      spion.mockRestore();
      expect([stuk.status, stuk.json.bussen[0].dienst]).toEqual([200, null]);
      expect(JSON.stringify(stuk.json)).not.toMatch(/Chauffeur|Zilver|Koper|ziek/);
      expect(regels()).toHaveLength(3);
      expect(regels().filter((r) => r.includes('de diensten van de dag niet gelezen'))).toHaveLength(1);
      for (const regel of regels()) expect(regel).not.toMatch(NAAM);
      expect([mem.planningLezingen, mem.matrixMaandFilters]).toEqual([0, []]);
    } finally {
      for (const g of gelogd) g.mockRestore();
    }
  });
});

describe('welke diensten rijden er op een dag', () => {
  let leesDagen: typeof LeesDagen;
  beforeEach(async () => { ({ leesDagen } = await import('../../api/_lib/liveBussen/bronnen')); });
  const van = async (datum = DAG) => (await leesDagen([datum])).get(datum);

  it('het dagtype uit de planning bepaalt de lijst van de dekking en de ritten', async () => {
    const stand = (await van())!;
    expect([...stand.verwacht!]).toEqual(['901']);
    // Dinsdag (22) heeft hier geen eigen ritten: de maandag van dezelfde periode volgt.
    expect(stand.ritten.map((l) => l.map((r) => r.dienst))).toEqual([[], ['901']]);
    mem.planningMatrix[0].day_type = '32';
    const vakantie = (await van())!;
    expect([...vakantie.verwacht!]).toEqual(['931']);
    expect(vakantie.ritten.map((l) => l.map((r) => r.dienst))).toEqual([[], ['931']]);
  });
  it('een naam in de planning telt ook, en anders de dagtypekalender', async () => {
    mem.planningMatrix[0].day_type = 'vakantie';
    expect([...(await van())!.verwacht!]).toEqual(['931']);
    mem.planningMatrix = [];
    mem.dagtypeKalender = [{ datum: DAG, typedag: '32', maxVerlof: null, bron: 'csv', updatedAt: '' }];
    expect([...(await van())!.verwacht!]).toEqual(['931']);
  });
  it('een tekst in kolom B die geen code is en geen lijst van de dekking, telt niet als een schooldag', async () => {
    for (const tekst of ['brugdag', '31/0', 'KV', 'schooldag extra']) {
      mem.planningMatrix[0].day_type = tekst;
      expect(await van(), tekst).toBeUndefined();
    }
    // Ook niet als de kalender die dag wel een code kent: de twee spreken elkaar tegen.
    mem.dagtypeKalender = [{ datum: DAG, typedag: '22', maxVerlof: null, bron: 'csv', updatedAt: '' }];
    expect(await van()).toBeUndefined();
  });
  it('niemand zei welk dagtype het is, of twee rijen spreken elkaar tegen: geen stand, dus geen dienst', async () => {
    mem.planningMatrix[0].day_type = '';
    expect(await van()).toBeUndefined();
    mem.planningMatrix = [];
    expect(await van()).toBeUndefined();
    mem.planningMatrix = [{ source_date: DAG, day_type: '22' }, { source_date: DAG, day_type: '32' }] as never;
    expect(await van()).toBeUndefined();
  });
  it('een lijst zonder diensten zegt niets', async () => {
    mem.coverageExpectations = { schooldag: [], vakantie: ['931'] };
    expect((await van())!.verwacht).toBeNull();
  });
  it('elke dag krijgt de dienstregeling die op die dag geldt, ook rond 1 januari', async () => {
    mem.dienstregelingen = [
      { id: 'oud', naam: null, geldigVanaf: '2026-01-01', opmerking: null, createdAt: '', createdBy: null },
      { id: 'nieuw', naam: null, geldigVanaf: '2027-01-01', opmerking: null, createdAt: '', createdBy: null },
    ];
    mem.services = [
      { id: 'd1', serviceNumber: '909', startTime: '17:00', endTime: '25:00', loopnr: '9901', dienstregelingId: 'oud' },
      { id: 'd2', serviceNumber: '777', startTime: '00:10', endTime: '06:00', loopnr: '9901', dienstregelingId: 'nieuw' },
    ];
    mem.planningMatrix = [{ source_date: '2026-12-31', day_type: '34' }, { source_date: '2027-01-01', day_type: '28' }] as never;
    const dagen = await leesDagen(['2026-12-31', '2027-01-01']);
    expect(dagen.get('2026-12-31')!.diensten).toEqual([{ nummer: '909', delen: [{ loop: '9901', begin: u(17), einde: u(25) }] }]);
    expect(dagen.get('2027-01-01')!.diensten.map((d) => d.nummer)).toEqual(['777']);
  });
  it('alleen ritten uit de actieve import tellen, en een rit zonder loopnummer blijft herkenbaar', async () => {
    zet(
      { service_number: '905', dagtype_code: '22/0', type: 'LED' }, { service_number: '906', dagtype_code: '22/0', loop: null }, { service_number: '907', dagtype_code: '22/0', rit: null },
      { service_number: '908', dagtype_code: '22/0', import_id: 'imp-2' }, { service_number: '922', dagtype_code: '22/0', start_min: u(7), einde_min: u(8) },
    );
    const ritten = (await van())!.ritten[0]!;
    expect(ritten.map((r) => [r.dienst, r.loop, r.rit])).toEqual([['906', '', '12'], ['907', '9901', ''], ['922', '9901', '12']]);
    expect(ritten[2]).toEqual({ dienst: '922', loop: '9901', rit: '12', begin: u(7), einde: u(8), van: 'Dorp A', naar: 'Dorp B' });
    mem.loonRijen.service_segment_imports = [];
    expect((await van())!.ritten).toEqual([[], []]);
  });
  it('de geplande diensten: alleen nummers uit het dienstoverzicht van die dag, over alle rijen van die dag', async () => {
    mem.planningMatrix = [
      { source_date: DAG, day_type: '22', assignments: { 'Chauffeur A': '901', 'Chauffeur B': 'ziek', 'Chauffeur C': '999' } },
      { source_date: DAG, day_type: '22', assignments: { 'Chauffeur D': '931', 'Chauffeur E': '901' } },
      { source_date: '2026-06-15', day_type: '21', assignments: { 'Chauffeur F': '902' } },
    ] as never;
    const { gepland } = (await van())!;
    expect([...gepland!.nummers]).toEqual(['901', '931']);
    // Twee dagen in één lezing: wat gisteren gepland stond, telt vandaag niet.
    mem.planningMatrix[1].source_date = '2026-06-15';
    const beide = await leesDagen(['2026-06-15', DAG]);
    expect([...beide.get(DAG)!.gepland!.nummers]).toEqual(['901']);
    mem.planningMatrix[1].source_date = DAG;
    // De ritten staan op het dienstnummer, ook als de dienst bij een ander dagtype hoort.
    expect(gepland!.ritten.map((r) => [r.dienst, r.naar])).toEqual([['901', 'Dorp B'], ['931', 'Dorp Z']]);
  });
  it('geen enkel dienstnummer in de planning: de regel zonder planning blijft gelden', async () => {
    for (const assignments of [{}, { 'Chauffeur A': 'ziek' }, { 'Chauffeur A': '999' }, null]) {
      mem.planningMatrix[0].assignments = assignments as never;
      const stand = (await van())!;
      expect([stand.gepland, [...stand.verwacht!]], JSON.stringify(assignments)).toEqual([undefined, ['901']]);
    }
    mem.planningMatrix = [];
    mem.dagtypeKalender = [{ datum: DAG, typedag: '22', maxVerlof: null, bron: 'csv', updatedAt: '' }];
    expect((await van())!.gepland).toBeUndefined();
  });
  it('een dienst onder twee dagtypes: de ritten van de dag zelf, en anders alleen als ze overal gelijk zijn', async () => {
    const ritten = async () => (await van())!.gepland!.ritten.map((r) => [r.rit, r.naar]);
    // Dinsdag (22) valt terug op de maandag (21), nooit op de vakantie (31).
    zet({ service_number: '901', dagtype_code: '31/0', start_min: u(11, 30), einde_min: u(12, 20), rit: '15', aankomst: 'Dorp Y' });
    expect(await ritten()).toEqual([['12', 'Dorp B']]);
    // Een geplande dienst van een andere dagsoort, twee keer hetzelfde: dat is er één.
    mem.planningMatrix[0].assignments = { 'Chauffeur A': '931' };
    zet({ service_number: '931', dagtype_code: '41/0', start_min: u(11, 30), einde_min: u(12, 20), aankomst: 'Dorp Z' });
    expect(await ritten()).toEqual([['12', 'Dorp Z']]);
    // Noemen ze een andere lijn, dan valt alleen de lijn weg, nooit de rit.
    const lijn = async () => (await van())!.gepland!.ritten.map((r) => r.lijn);
    const twee = mem.loonRijen.service_segments.filter((r) => r.service_number === '931');
    for (const [a, b, soll] of [['77', '77', '77'], ['77', '78', undefined], ['77', null, undefined]]) {
      twee[0]!.lijn = a; twee[1]!.lijn = b;
      expect([await ritten(), await lijn()], `${a} ${b}`).toEqual([[['12', 'Dorp Z']], [soll]]);
    }
    // En anders: we kiezen niet.
    zet({ service_number: '931', dagtype_code: '44/0', start_min: u(11, 30), einde_min: u(12, 20), aankomst: 'Dorp X' });
    expect(await ritten()).toEqual([]);
  });
  it('van welke niet-geplande dienst zegt de dienstopbouw niet of hij die dag rijdt', async () => {
    const onbekend = async () => [...(await van())!.gepland!.onbekend];
    // De dienstopbouw kent deze dagsoort, en 931 staat er onder een andere: die hoort er niet.
    expect(await onbekend()).toEqual([]);
    // Een dienst die ze nergens kent.
    mem.loonRijen.service_segments = mem.loonRijen.service_segments.filter((r) => r.service_number !== '931');
    expect(await onbekend()).toEqual(['931']);
    // Kent ze hem alleen op een andere loop of op andere uren, dan kent ze zijn ritten van vandaag niet.
    const goed = { service_number: '931', dagtype_code: '31/0', start_min: u(11, 30), einde_min: u(12, 20) };
    for (const anders of [{ loop: '9977' }, { einde_min: u(13, 20) }, { start_min: u(5, 50) }]) {
      mem.loonRijen.service_segments = mem.loonRijen.service_segments.filter((r) => r.service_number !== '931');
      zet({ ...goed, ...anders });
      expect(await onbekend(), JSON.stringify(anders)).toEqual(['931']);
    }
    mem.loonRijen.service_segments = mem.loonRijen.service_segments.filter((r) => r.service_number !== '931');
    zet(goed);
    expect(await onbekend()).toEqual([]);
    // Rijdt er een dienst van een andere dagsoort, dan zegt de lijst van de dag niet alles.
    mem.planningMatrix[0].assignments = { 'Chauffeur A': '931' };
    expect(await onbekend()).toEqual(['901']);
    mem.planningMatrix[0].assignments = { 'Chauffeur A': '901' };
    mem.planningMatrix[0].day_type = '51';
    zet({ service_number: '955', dagtype_code: '51/0', start_min: u(11, 30), einde_min: u(12, 20) });
    expect(await onbekend()).toEqual(['931']);
    // Of een dagsoort die ze niet kent.
    mem.loonRijen.service_segments = mem.loonRijen.service_segments.filter((r) => !['931', '955'].includes(String(r.service_number)));
    mem.planningMatrix[0].day_type = '51';
    zet({ service_number: '931', dagtype_code: '31/0', start_min: u(11, 30), einde_min: u(12, 20) });
    expect(await onbekend()).toEqual(['931']);
  });
  it('staat een niet-geplande dienst vandaag anders dan in de dienstopbouw, dan kent ze hem niet', async () => {
    const onbekend = async () => [...(await van())!.gepland!.onbekend];
    // De dekking verwacht 931 vandaag, de dienstopbouw heeft hem alleen onder een andere dagsoort.
    mem.coverageExpectations = { schooldag: ['901', '931'], vakantie: ['931'] };
    expect(await onbekend()).toEqual(['931']);
    mem.coverageExpectations = { schooldag: ['901'], vakantie: ['931'] };
    expect(await onbekend()).toEqual([]);
    // Onder de dagsoort van vandaag rijdt hij op een andere loop: dat hij elders wel past, zegt niets.
    zet({ service_number: '931', dagtype_code: '22/0', start_min: u(11, 30), einde_min: u(12, 20), loop: '9977' });
    expect(await onbekend()).toEqual(['931']);
  });
  it('elk deel van een niet-geplande dienst en elke geplande dienst tellen mee', async () => {
    const onbekend = async () => [...(await van())!.gepland!.onbekend];
    // 955 heeft twee delen: kent ze er maar één, dan kan het andere open staan.
    mem.services.push({ id: 'd3', serviceNumber: '955', startTime: '06:00', endTime: '13:00', loopnr: '9901', startTime2: '14:00', endTime2: '20:00', loopnr2: '9902' });
    zet({ service_number: '955', dagtype_code: '31/0', start_min: u(11, 30), einde_min: u(12, 20) });
    expect(await onbekend()).toEqual(['955']);
    zet({ service_number: '955', dagtype_code: '31/0', start_min: u(15), einde_min: u(16), loop: '9902' });
    expect(await onbekend()).toEqual([]);
    // Eén geplande dienst buiten de lijst van de dag is genoeg, ook naast een die er wel in staat.
    mem.planningMatrix[0].assignments = { 'Chauffeur A': '901', 'Chauffeur B': '931' };
    expect(await onbekend()).toEqual(['955']);
  });
  it('de dienstopbouw wordt één keer gelezen, voor alle dagen en diensten samen', async () => {
    const dienstopbouw = await import('../../api/_lib/dienstStorage.js');
    const spion = vi.spyOn(dienstopbouw, 'getSegments');
    await leesDagen(['2026-06-15', DAG]);
    expect(spion.mock.calls).toEqual([['imp-1']]);
    spion.mockRestore();
  });
  it('mislukt één lezing, dan mislukt alles: nooit een geraden dagtype', async () => {
    const opslag = await import('../../api/_lib/storage.js');
    for (const lezer of ['getServicesPerVersie', 'getCoverageExpectations', 'getDagtypeKalender', 'getDagtypeCodes', 'getMatrixDagen'] as const) {
      const spion = vi.spyOn(opslag, lezer).mockRejectedValue(new Error('connection failure'));
      await expect(leesDagen([DAG]), lezer).rejects.toThrow('connection failure');
      spion.mockRestore();
    }
    const dienstopbouw = await import('../../api/_lib/dienstStorage.js');
    for (const lezer of ['getActieveImport', 'getSegments'] as const) {
      const spion = vi.spyOn(dienstopbouw, lezer).mockRejectedValue(new Error('connection failure'));
      await expect(leesDagen([DAG]), lezer).rejects.toThrow('connection failure');
      spion.mockRestore();
    }
  });
});

describe('de eigen vloot', () => {
  it('bussen in dienst en in reserve, geen bedrijfswagen, geen privéwagen, geen bus uit dienst', async () => {
    const { leesVloot } = await import('../../api/_lib/liveBussen/bronnen');
    expect([...(await leesVloot()).nummers].sort()).toEqual(['880001', '880002']);
  });
  it('wat voor bus het is: het merk, anders het type, met de aandrijving; "ander" zegt niets', async () => {
    const { leesVloot } = await import('../../api/_lib/liveBussen/bronnen');
    const tekst = async (o: object) => {
      mem.loonRijen.vehicles = [{ id: 'v1', busnr: '880 001', status: 'actief', categorie: 'bus', type: 'lijnbus', nummerplaat: '1-PRO-001', chassisnr: 'CHASSIS00001', opmerking: 'Notitie', ...o }];
      return (await leesVloot()).voertuigen.get('880001');
    };
    expect(await tekst({ merk: ' Proefmerk 12 ', aandrijving: 'elektrisch' })).toBe('Proefmerk 12, elektrisch');
    expect(await tekst({ merk: 'Proefmerk 12' })).toBe('Proefmerk 12');
    expect(await tekst({ aandrijving: 'diesel' })).toBe('Lijnbus, diesel');
    expect(await tekst({ merk: ' ', type: 'schoolbus', aandrijving: 'ander' })).toBe('Schoolbus');
    expect(await tekst({ type: 'ander', aandrijving: 'hybride' })).toBe('Hybride');
    expect(await tekst({ type: 'ander' })).toBeUndefined();
  });
  it('twee voertuigen met dezelfde cijfers: we weten niet welk van de twee, en het blijft een eigen bus', async () => {
    const { leesVloot } = await import('../../api/_lib/liveBussen/bronnen');
    for (const anders of [{}, { status: 'uit_dienst' }, { categorie: 'bedrijfswagen' }]) {
      mem.loonRijen.vehicles = [
        { id: 'v1', busnr: '880 001', status: 'actief', categorie: 'bus', type: 'lijnbus', merk: 'Proefmerk 12' },
        { id: 'v2', busnr: '0880001', status: 'actief', categorie: 'bus', type: 'lijnbus', merk: 'Proefmerk 18', ...anders },
        { id: 'v3', busnr: '880002', status: 'actief', categorie: 'bus', type: 'lijnbus', merk: 'Proefmerk 9' },
      ];
      const { nummers, voertuigen } = await leesVloot();
      expect([[...nummers].sort(), [...voertuigen]], JSON.stringify(anders)).toEqual([['880001', '880002'], [['880002', 'Proefmerk 9']]]);
    }
  });
});
