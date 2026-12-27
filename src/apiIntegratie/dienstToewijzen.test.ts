// @vitest-environment node
import { api, baseUrl, KLOK_ISO, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// De planning geeft een open dienst aan een chauffeur, vanuit Openstaande diensten. De
// dienst komt eerst in de cel van die dag in de planningsmatrix, daarna wordt elk deel een
// rij in de planning. Deze tests leggen alles vast wat dat ene adres doet: wat er precies
// bewaard wordt, elke weigering met haar tekst, welke reden wint als er twee zijn, en wat
// er staat als het halverwege misloopt.
//
// De regel tegen een dubbele dienst heeft eigen tests in src/dubbeleInplanning.test.ts, het
// bord in src/lib/celWaarheid.test.ts en de tekst van de melding in src/meldingTeksten.test.ts.
const PAD = '/api/planning/assign-service';
/** Een woensdag. Die dag begint er een nieuwe dienstregeling, en de dag erna nog een. */
const DAG = '2026-11-04';
const GISTEREN = '2026-11-03';
const MORGEN = '2026-11-05';
const DAGEN = [GISTEREN, DAG, MORGEN];

// Lange nummers, zoals in het echt.
const [AN, BO, CAS, DIRK, ZOE, ELS, TOON] = ['1772800000007', '1772800000006', '1772800000005', '1772800000004', '1772800000003', '1772800000002', '1772800000001'];
const account = (id: string, name: string, velden: Record<string, unknown> = {}) => ({ id, name, email: `${id}@voorbeeld.test`, role: 'chauffeur', isActive: true, ...velden });
const ruil = (velden: Record<string, unknown>) => ({
  id: 's-1', shiftId: '', requesterId: CAS, targetDriverId: BO, status: 'approved', reason: '', createdAt: '2026-10-01T08:00:00Z', decidedAt: '2026-10-02T08:00:00Z',
  swapType: 'overname', shiftDate: DAG, shiftLine: 'EEK6', ...velden,
});
const verlof = (userId: string, startDate: string, endDate: string, velden: Record<string, unknown> = {}) => ({
  id: `l-${userId}-${startDate}`, userId, startDate, endDate, type: 'betaald_verlof', status: 'approved', comment: '', createdAt: '2026-10-01T08:00:00Z', ...velden,
});

/** Vraagt het adres om dienst L-14b aan Bo te geven, met wat er in de test anders is. Geeft
 *  het antwoord zoals het over de lijn gaat. */
const wijsToe = async (velden: Record<string, unknown> = {}, token: string | null = 'tok-planner') => {
  const res = await fetch(`${baseUrl}${PAD}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Token': 'dev-ok', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ date: DAG, serviceNumber: 'L-14b', driverId: BO, ...velden }),
  });
  return [res.status, await res.text()];
};
const GELUKT = (rijen: number) => [200, `{"success":true,"rows":${rijen}}`];
const FOUT = [500, '{"error":"Dienst toewijzen is mislukt."}'];

/** Alles wat er bewaard of verstuurd kan zijn. */
const stand = () => structuredClone({
  matrix: mem.planningMatrix, planning: mem.planning, ruilen: mem.swaps, verlof: mem.leave,
  logboek: mem.activity, meldingen: mem.pushesSent, berichten: mem.meldingen, mails: mem.emailsSent,
});
/** Een weigering: de foutcode, de letterlijke tekst, en er is niets gewijzigd of verstuurd. */
const geweigerd = async (velden: Record<string, unknown>, status: number, reden: string) => {
  const voor = stand();
  expect(await wijsToe(velden)).toEqual([status, JSON.stringify({ error: reden })]);
  expect(stand()).toEqual(voor);
};
const cellen = (datum = DAG): Record<string, unknown> => mem.planningMatrix.find((rij) => rij.source_date === datum).assignments;
const zetCel = (naam: string, code: unknown) => { cellen()[naam] = code; };
const zetDag = (velden: Record<string, unknown>) => { mem.planningMatrix = mem.planningMatrix.map((rij) => (rij.source_date === DAG ? { ...rij, ...velden } : rij)); };
/** De rijen van een dienst op een dag, als tekst: de uren en het loopnummer van elk deel. */
const delen = (line: string, datum = DAG) => mem.planning.filter((rij) => rij.line === line && rij.date === datum).map((rij) => `${rij.startTime}-${rij.endTime} (${rij.loopnr})`);

let spionnen: Array<{ mockRestore: () => void }> = [];
const opslag = async () => (await import('../../api/_lib/storage.js')) as any;
const vang = (laag: any, functie: string, doe: (gewoon: (...args: any[]) => any, args: any[]) => any) => {
  const gewoon = laag[functie];
  spionnen.push(vi.spyOn(laag, functie).mockImplementation((...args: any[]) => doe(gewoon, args)));
};
/** Wat er in het logboek van de server komt. Een trage computer geeft voor elk adres een regel [traag], dat is niet van hier. */
const volgLogboek = () => {
  const soorten = ['log', 'info', 'warn', 'error'] as const;
  const logs = soorten.map((soort) => vi.spyOn(console, soort).mockImplementation(() => {}));
  spionnen.push(...logs);
  return () => logs.flatMap((log, i) => log.mock.calls.map((regel) => [soorten[i], ...regel])).filter(([, tekst]) => !String(tekst).startsWith('[traag]'));
};

beforeEach(async () => {
  mem.users = [
    ...mem.users.filter((u: any) => u.role !== 'chauffeur'),
    account(AN, 'An Evens', { email: 'a@vhb.be' }), account(BO, 'Bo Evens', { email: 'b@vhb.be' }), account(CAS, 'Cas Evens'),
    account(DIRK, 'Dirk Evens'), account(ZOE, 'Zoë Evens'), account(ELS, 'Els Van Evens'), account(TOON, 'Toon Technieker', { email: 'tech@vhb.be', role: 'technieker' }),
  ];
  mem.devices = [AN, BO, TOON].map((userId) => ({ userId, deviceToken: 'dev-ok', name: 'iPhone · app', status: 'approved', createdAt: '', lastSeenAt: '', approvedAt: '', approvedBy: 'auto' }));
  mem.dienstregelingen = [{ id: 'dr-later', geldigVanaf: MORGEN }, { id: 'dr-oud', geldigVanaf: '2026-01-01' }, { id: 'dr-nieuw', geldigVanaf: DAG }];
  mem.services = [
    { id: 'o1', dienstregelingId: 'dr-oud', serviceNumber: 'L-14b', startTime: '05:00', endTime: '05:30' },
    { id: 'o2', dienstregelingId: 'dr-oud', serviceNumber: '55', startTime: '05:00', endTime: '05:30' },
    { id: 'l1', dienstregelingId: 'dr-later', serviceNumber: 'L-14b', startTime: '23:00', endTime: '24:30' },
    { id: 'n1', dienstregelingId: 'dr-nieuw', serviceNumber: '12', startTime: '08:00', endTime: '16:00' },
    { id: 'n2', dienstregelingId: 'dr-nieuw', serviceNumber: 'L-14b', startTime: '06:45', endTime: '10:00', loopnr: '7', startTime2: '15:45', endTime2: '19:35', loopnr2: ' 8 ' },
    { id: 'n3', dienstregelingId: 'dr-nieuw', serviceNumber: 'Zonder-uren', startTime: '06:45', endTime: '' },
  ];
  mem.planningCodes = [
    { code: 'eek6', category: 'service', description: 'Schoolrit 6', countsAsShift: true },
    { code: 'vrij', category: 'absence', description: 'Geen dienst', isDayOff: true },
    { code: 'bv', category: 'leave', description: 'Betaald verlof', isPaidAbsence: true },
    { code: 'opl', category: 'training', description: 'Opleiding', countsAsShift: true },
  ];
  // Op alle drie de dagen staat er iets anders, en de dag zelf staat niet vooraan.
  mem.planningMatrix = [
    { id: 'm-gisteren', source_date: GISTEREN, day_type: '22', assignments: { 'An Evens': 'vrij', 'Bo Evens': 'L-14b', 'Cas Evens': 'vrij' }, raw_row: 'ruwe rij van gisteren' },
    { id: 'm-dag', source_date: DAG, day_type: '23', assignments: { 'An Evens': '12', 'Bo Evens': 'vrij', 'Cas Evens': 'EEK6', 'Iemand Anders': '13' }, raw_row: 'ruwe rij' },
    { id: 'm-morgen', source_date: MORGEN, day_type: '24', assignments: { 'An Evens': 'vrij', 'Bo Evens': '12', 'Cas Evens': 'EEK6' }, raw_row: 'ruwe rij van morgen' },
  ];
  mem.planning = [
    { id: 'p-gisteren', driverId: BO, date: GISTEREN, line: 'L-14b', startTime: '05:00', endTime: '05:30' },
    { id: 'p-an', driverId: AN, date: DAG, line: '12', startTime: '08:00', endTime: '16:00' },
    { id: 'p-morgen', driverId: BO, date: MORGEN, line: '12', startTime: '08:00', endTime: '16:00' },
  ];
  // Wat Bo net niet tegenhoudt: verlof tot de dag ervoor en vanaf de dag erna, een aanvraag
  // die nog open staat, en een schoolrit van een andere dag of uit een open ruil.
  mem.leave = [
    verlof(BO, '2026-10-20', GISTEREN), verlof(BO, MORGEN, '2026-11-20'), verlof(BO, DAG, DAG, { type: 'ziekte', status: 'pending' }), verlof(DIRK, DAG, DAG, { type: 'ziekte' }),
  ];
  mem.swaps = [ruil({ id: 's-morgen', shiftDate: MORGEN }), ruil({ id: 's-open', status: 'pending', decidedAt: undefined })];
  // Het harnas geeft van een dienst alleen het eerste deel. Hier de echte.
  const echt = await vi.importActual<any>('../../api/_lib/storage.js');
  vang(await opslag(), 'getServiceSegments', (_harnas, args) => echt.getServiceSegments(...args));
});
afterEach(() => { for (const s of spionnen) s.mockRestore(); spionnen = []; });

describe('een open dienst toewijzen: wat er bewaard wordt', () => {
  it('de dienst komt in de cel van die dag, en elk deel wordt een rij in de planning', async () => {
    const voor = stand();
    expect(await wijsToe()).toEqual(GELUKT(2));
    const [gisteren, dag, morgen] = voor.matrix;
    expect(mem.planningMatrix).toEqual([gisteren, { ...dag, assignments: { 'An Evens': '12', 'Bo Evens': 'L-14b', 'Cas Evens': 'EEK6', 'Iemand Anders': '13' } }, morgen]);
    expect(mem.planning).toEqual([
      ...voor.planning,
      { id: `${DAG}-${BO}-L-14b-1`, date: DAG, startTime: '06:45', endTime: '10:00', line: 'L-14b', busNumber: '', loopnr: '7', driverId: BO },
      { id: `${DAG}-${BO}-L-14b-2`, date: DAG, startTime: '15:45', endTime: '19:35', line: 'L-14b', busNumber: '', loopnr: '8', driverId: BO },
    ]);
    expect([mem.swaps, mem.leave]).toEqual([voor.ruilen, voor.verlof]);
  });

  it('elke dag volgt haar eigen rij in de matrix en het dienstoverzicht dat op die dag geldt', async () => {
    mem.leave = [];
    mem.planning = [];
    for (const date of DAGEN) await wijsToe({ date, driverId: DIRK });
    expect(DAGEN.map((datum) => [cellen(datum)['Dirk Evens'], delen('L-14b', datum)])).toEqual([
      ['L-14b', ['05:00-05:30 ()']], ['L-14b', ['06:45-10:00 (7)', '15:45-19:35 (8)']], ['L-14b', ['23:00-24:30 ()']],
    ]);
  });

  it.each<[string, string, string | null, string[]]>([
    // wat de Excel en de kalender van die woensdag zeggen, en welke uren de dienst dan heeft
    ['de Excel zegt schoolvakantie, de kalender schooldag', '33', '23', ['09:00-11:00 (31)', '13:00-15:00 (32)']],
    ['de Excel zegt niets, de kalender schoolvakantie', '', '33', ['09:00-11:00 (31)', '13:00-15:00 (32)']],
    ['geen van de twee: een woensdag telt als schooldag', '', null, ['08:00-10:00 (21)', '14:00-16:00 (22)']],
    ['de Excel draagt een naam in plaats van een code: de kalender telt niet', 'week', '33', ['08:00-10:00 (21)', '14:00-16:00 (22)']],
    ['de Excel zegt feestdag, daar heeft deze dienst geen eigen uren voor', '28', '33', ['06:00-08:00 (1)', '12:00-14:00 (2)']],
  ])('de uren van het soort dag: %s', async (_wat, excel, kalender, uren) => {
    const set = (van: [string, string], tot: [string, string], loop: [string, string]) => ({ startTime: van[0], endTime: tot[0], loopnr: loop[0], startTime2: van[1], endTime2: tot[1], loopnr2: loop[1] });
    mem.services.push({
      id: 'n4', dienstregelingId: 'dr-nieuw', serviceNumber: '16', ...set(['06:00', '12:00'], ['08:00', '14:00'], ['1', '2']),
      varianten: [{ dagtypes: ['23'], ...set(['08:00', '14:00'], ['10:00', '16:00'], ['21', '22']) }, { dagtypes: ['33'], ...set(['09:00', '13:00'], ['11:00', '15:00'], ['31', '32']) }],
    });
    zetDag({ day_type: excel });
    mem.dagtypeKalender = kalender ? [{ datum: DAG, typedag: kalender, maxVerlof: 2 }] : [];
    expect(await wijsToe({ serviceNumber: '16' })).toEqual(GELUKT(2));
    expect(delen('16')).toEqual(uren);
  });

  it('een dienst met drie delen geeft drie rijen, elk met de eigen uren en het eigen loopnummer', async () => {
    mem.services.push({ id: 'n6', dienstregelingId: 'dr-nieuw', serviceNumber: '18', startTime: '05:00', endTime: '07:00', loopnr: '1', startTime2: '12:00', endTime2: '14:00', loopnr2: '2', startTime3: '18:00', endTime3: '20:00', loopnr3: '3' });
    expect(await wijsToe({ serviceNumber: '18' })).toEqual(GELUKT(3));
    expect(delen('18')).toEqual(['05:00-07:00 (1)', '12:00-14:00 (2)', '18:00-20:00 (3)']);
  });

  it('een deel zonder geldige uren wordt geen rij, en de andere delen houden hun eigen nummer', async () => {
    mem.services.push({ id: 'n5', dienstregelingId: 'dr-nieuw', serviceNumber: '17', startTime: '', endTime: '10:00', loopnr: '1', startTime2: '12:00', endTime2: '14:00', startTime3: '25:15', endTime3: '26:00', loopnr3: '3' });
    expect(await wijsToe({ serviceNumber: '17' })).toEqual(GELUKT(2));
    expect(mem.planning.filter((rij) => rij.line === '17').map((rij) => [rij.id, rij.startTime, rij.loopnr])).toEqual([[`${DAG}-${BO}-17-2`, '12:00', ''], [`${DAG}-${BO}-17-3`, '25:15', '3']]);
  });

  it('spaties, hoofdletters en leestekens in de vraag maken geen verschil: overal staat het nummer uit het dienstoverzicht', async () => {
    const [cel, rij] = [{ 'An Evens': '12', 'Bo Evens': 'L-14b', 'Cas Evens': 'EEK6', 'Iemand Anders': '13' }, `${DAG}-${BO}-L-14b-1`];
    expect(await wijsToe({ date: ` ${DAG}\n`, serviceNumber: '  l 14B ', driverId: ` ${BO} ` })).toEqual(GELUKT(2));
    expect([cellen(), mem.planning[3].id, mem.planning[3].line, mem.planning[3].date, mem.planning[3].driverId]).toEqual([cel, rij, 'L-14b', DAG, BO]);
    expect(mem.activity[0].message).toContain('Dienst L-14b op 04/11/2026');
    expect(mem.pushesSent).toEqual([{ userIds: [BO], payload: expect.objectContaining({ body: expect.stringContaining('dienst L-14b') }) }]);
  });

  it('staat een nummer twee keer in het dienstoverzicht, dan telt de eerste', async () => {
    mem.services.push({ id: 'n7', dienstregelingId: 'dr-nieuw', serviceNumber: 'l 14B', startTime: '11:00', endTime: '12:00' });
    expect(await wijsToe()).toEqual(GELUKT(2));
    expect([cellen()['Bo Evens'], delen('L-14b')]).toEqual(['L-14b', ['06:45-10:00 (7)', '15:45-19:35 (8)']]);
  });

  it('de nummers van dienst en chauffeur mogen ook als getal komen, in de vraag en in de lijsten: bewaard wordt tekst', async () => {
    mem.users.push(account(77 as any, 'Getal Evens'));
    mem.services.push({ id: 'n6', dienstregelingId: 'dr-nieuw', serviceNumber: 18 as any, startTime: '07:00', endTime: '15:00' });
    expect(await wijsToe({ serviceNumber: 18, driverId: 77 })).toEqual(GELUKT(1));
    expect(mem.planning.slice(3)).toEqual([{ id: `${DAG}-77-18-1`, date: DAG, startTime: '07:00', endTime: '15:00', line: '18', busNumber: '', loopnr: '', driverId: '77' }]);
    expect([cellen()['Getal Evens'], mem.pushesSent[0].userIds]).toEqual(['18', ['77']]);
    // Een tweede vraag vindt die chauffeur terug.
    await geweigerd({ serviceNumber: 18 }, 409, 'Dienst 18 is op 2026-11-04 intussen al ingevuld door Getal Evens, vernieuw de pagina.');
  });
});

describe('de cel in de matrix', () => {
  it.each<[string, string, string]>([
    ['zonder het accent', ZOE, 'Zoe Evens'], ['in een andere volgorde', ZOE, 'Evens Zoë'], ['met een komma, in hoofdletters en in een andere volgorde', ELS, 'VAN EVENS, ELS'], ['zoals in Gebruikers', ELS, 'Els Van Evens'],
  ])('de naam staat er %s: die cel krijgt de dienst, er komt geen tweede bij', async (_wat, driverId, naam) => {
    zetCel(naam, 'bv');
    expect(await wijsToe({ driverId })).toEqual(GELUKT(2));
    expect(cellen()).toEqual({ 'An Evens': '12', 'Bo Evens': 'vrij', 'Cas Evens': 'EEK6', 'Iemand Anders': '13', [naam]: 'L-14b' });
  });

  it('wie nog niet in de matrix staat, komt erbij met de naam uit Gebruikers', async () => {
    expect(await wijsToe({ driverId: ZOE })).toEqual(GELUKT(2));
    expect(cellen()).toEqual({ 'An Evens': '12', 'Bo Evens': 'vrij', 'Cas Evens': 'EEK6', 'Iemand Anders': '13', 'Zoë Evens': 'L-14b' });
  });

  it('is de matrix van die dag nog leeg, dan komt de eerste cel erin', async () => {
    zetDag({ assignments: null });
    expect(await wijsToe()).toEqual(GELUKT(2));
    expect(cellen()).toEqual({ 'Bo Evens': 'L-14b' });
  });

  it('staat een naam er twee keer, dan telt de eerste', async () => {
    zetDag({ assignments: { 'Zoe Evens': 'tk', 'Evens Zoë': 'opl' } });
    expect(await wijsToe({ driverId: ZOE })).toEqual(GELUKT(2));
    expect(cellen()).toEqual({ 'Zoe Evens': 'L-14b', 'Evens Zoë': 'opl' });
  });

  it('staat de naam er anders geschreven, dan noemen de weigeringen en het logboek toch de naam uit Gebruikers', async () => {
    zetCel('EVENS, ZOE', 'opl');
    await geweigerd({ driverId: ZOE }, 409, "Zoë Evens staat op 2026-11-04 al op 'opl' in de planning, die cel kan niet stil overschreven worden.");
    zetCel('EVENS, ZOE', 'vrij');
    mem.swaps = [ruil({ targetDriverId: ZOE })];
    await geweigerd({ driverId: ZOE }, 409, 'Zoë Evens rijdt op 04/11/2026 al dienst EEK6, dubbele inplanning kan niet.');
    mem.swaps = [];
    expect(await wijsToe({ driverId: ZOE })).toEqual(GELUKT(2));
    expect(mem.activity.map((regel) => regel.message)).toEqual(['Dienst L-14b op 04/11/2026 toegewezen aan Zoë Evens (was onbemand). 2 rij(en) toegevoegd; matrix bijgewerkt.']);
  });

  it.each(['', '  ', null, 'vrij', 'VRIJ', ' Vrij. ', 'bv', 'tk', 'TA'])('staat er %j, dan mag de dienst erin', async (code) => {
    zetCel('Bo Evens', code);
    expect(await wijsToe()).toEqual(GELUKT(2));
    expect(cellen()['Bo Evens']).toBe('L-14b');
  });

  it.each([['13', '13'], ['EEK6', 'EEK6'], ['ziek', 'ziek'], ['kv', 'kv'], ['opl', 'opl'], ['X9', 'X9'], [' Opl ', 'Opl'], ['vrij opl', 'vrij opl'], ['-', '-'], ['L-14b', 'L-14b'], [13, '13']])('staat er %j, dan blijft dat staan', async (code, toont) => {
    zetCel('Bo Evens', code);
    await geweigerd({}, 409, `Bo Evens staat op 2026-11-04 al op '${toont}' in de planning, die cel kan niet stil overschreven worden.`);
  });
});

describe('wat geweigerd wordt, met de letterlijke tekst', () => {
  it.each<[string, unknown]>([
    ['niets', undefined], ['leeg', ''], ['zoals wij ze schrijven', '04/11/2026'], ['zonder nullen', '2026-11-4'], ['met een uur erachter', '2026-11-04T08:00'], ['met tekst ervoor', 'op 2026-11-04'],
    ['twee dagen', '2026-11-04\n2026-11-05'], ['een getal', 20261104], ['null', null],
  ])('de datum: %s', async (_wat, date) => {
    await geweigerd({ date }, 400, 'Ongeldige datum (JJJJ-MM-DD verwacht).');
  });

  it.each<[string, Record<string, unknown>]>([
    ['geen dienst', { serviceNumber: undefined }], ['een lege dienst', { serviceNumber: '' }], ['een dienst van spaties', { serviceNumber: '  ' }],
    ['geen chauffeur', { driverId: undefined }], ['een lege chauffeur', { driverId: '' }], ['een chauffeur van spaties', { driverId: ' ' }], ['geen van de twee', { serviceNumber: null, driverId: null }],
  ])('%s', async (_wat, velden) => {
    await geweigerd(velden, 400, 'Kies de dienst én de chauffeur.');
  });

  it('een lege vraag', async () => {
    const res = await api('POST', PAD, { token: 'tok-planner' });
    expect([res.status, res.json]).toEqual([400, { error: 'Ongeldige datum (JJJJ-MM-DD verwacht).' }]);
  });

  it('een chauffeur die niet bestaat, of niet meer in dienst is', async () => {
    mem.users.push(account('9', 'Oud Evens', { isActive: false }));
    for (const driverId of ['9', '999', 'Bo Evens']) await geweigerd({ driverId }, 400, 'De gekozen chauffeur bestaat niet (meer) of is inactief.');
  });

  it('wie geen chauffeur is wordt niet tegengehouden, en een account waarvan de stand ontbreekt ook niet', async () => {
    mem.users.push(account('9', 'Nieuw Evens', { isActive: undefined }));
    for (const driverId of [TOON, '9']) {
      mem.planning = [];
      expect(await wijsToe({ driverId }), driverId).toEqual(GELUKT(2));
    }
  });

  it('een dienst die op die dag niet in het dienstoverzicht staat, met het nummer zoals het gevraagd werd', async () => {
    // Dienst 55 bestaat alleen in de vorige dienstregeling, EEK6 alleen als planningscode.
    for (const nummer of ['55', '999', 'eek6', 'l 14', 'L-14 B']) await geweigerd({ serviceNumber: ` ${nummer} ` }, 400, `Dienst ${nummer} staat niet in het dienstoverzicht.`);
  });

  it('een dienst zonder uren, met het nummer uit het dienstoverzicht', async () => {
    await geweigerd({ serviceNumber: 'zonder uren' }, 400, 'Dienst Zonder-uren heeft geen tijdsblokken in het dienstoverzicht, vul die eerst aan.');
  });

  it('een dienst die intussen ingevuld is, met het nummer uit het dienstoverzicht en de naam van wie ze rijdt', async () => {
    // Rijden er twee, dan noemt de tekst de eerste.
    mem.planning.push({ id: 'p-cas', driverId: CAS, date: DAG, line: 'L 14B', startTime: '06:45', endTime: '10:00' }, { id: 'p-dirk', driverId: DIRK, date: DAG, line: 'L-14b', startTime: '15:45', endTime: '19:35' });
    await geweigerd({ serviceNumber: 'l.14b' }, 409, 'Dienst L-14b is op 2026-11-04 intussen al ingevuld door Cas Evens, vernieuw de pagina.');
    // Ook een rij zonder chauffeur telt als ingevuld.
    mem.planning = [{ id: 'p-zonder', driverId: null, date: DAG, line: 'L-14b', startTime: '06:45', endTime: '10:00' }];
    await geweigerd({}, 409, 'Dienst L-14b is op 2026-11-04 intussen al ingevuld door iemand, vernieuw de pagina.');
  });

  describe('een dienst die nog op naam staat van iemand die er niet is', () => {
    // Vernieuwen helpt daar niet: de dienst staat ook daarna nog open, op dezelfde naam.
    const vanCas = { id: 'p-cas', driverId: CAS, date: DAG, line: 'L 14B', startTime: '06:45', endTime: '10:00' };
    const OVER = 'Een admin kan hem overzetten in Openstaande diensten, vernieuw daar eerst de pagina.';
    beforeEach(() => { mem.planning.push(vanCas); });

    it.each(['ziekte', 'betaald_verlof', 'klein_verlet'])('afwezig: %s, zonder te zeggen waarom', async (type) => {
      mem.leave = [verlof(CAS, GISTEREN, MORGEN, { type })];
      await geweigerd({}, 409, `Dienst L-14b op 04/11/2026 staat nog op naam van Cas Evens, die er dan niet is. ${OVER}`);
    });

    it.each<[string, Record<string, unknown>]>([['nog niet goedgekeurd', { status: 'pending' }], ['tot de dag ervoor', { endDate: GISTEREN }], ['vanaf de dag erna', { startDate: MORGEN }]])('een afwezigheid die niet telt (%s): gewoon ingevuld', async (_wat, velden) => {
      mem.leave = [verlof(CAS, GISTEREN, MORGEN, velden)];
      await geweigerd({}, 409, 'Dienst L-14b is op 2026-11-04 intussen al ingevuld door Cas Evens, vernieuw de pagina.');
    });

    it('uit dienst, en een verwijderd account', async () => {
      mem.users = mem.users.map((u) => (u.id === CAS ? { ...u, isActive: false } : u));
      await geweigerd({}, 409, `Dienst L-14b op 04/11/2026 staat nog op naam van Cas Evens, die uit dienst is. ${OVER}`);
      mem.users = mem.users.filter((u) => u.id !== CAS);
      await geweigerd({}, 409, `Dienst L-14b op 04/11/2026 staat nog op naam van een verwijderd account. Een admin draait eerst de wissel terug, in de Maandplanning bij de chauffeur die de dienst weggaf of via Dienstruil.`);
    });

    it('staat de dienst ook bij iemand die er wel is, dan is hij ingevuld, in welke volgorde ze ook staan', async () => {
      mem.leave = [verlof(CAS, DAG, DAG, { type: 'ziekte' })];
      mem.planning.push({ ...vanCas, id: 'p-dirk', driverId: DIRK, line: 'L-14b' });
      await geweigerd({}, 409, 'Dienst L-14b is op 2026-11-04 intussen al ingevuld door Dirk Evens, vernieuw de pagina.');
    });

    it('op een dag die voorbij is, telt een afwezigheid niet meer, zoals in de dekking', async () => {
      vi.setSystemTime(new Date(`${MORGEN}T10:00:00Z`));
      mem.leave = [verlof(CAS, DAG, DAG, { type: 'ziekte' })];
      await geweigerd({}, 409, 'Dienst L-14b is op 2026-11-04 intussen al ingevuld door Cas Evens, vernieuw de pagina.');
    });
  });

  it('een chauffeur die al een dienst rijdt', async () => {
    await geweigerd({ driverId: AN }, 409, 'An Evens rijdt op 04/11/2026 al dienst 12, dubbele inplanning kan niet.');
  });

  it.each([['ziekte', 'ziek gemeld'], ['betaald_verlof', 'met verlof'], ['klein_verlet', 'afwezig (klein verlet)'], ['iets anders', 'afwezig gemeld']])('een chauffeur die er niet is: %s', async (type, toestand) => {
    mem.leave = [verlof(BO, GISTEREN, MORGEN, { type })];
    await geweigerd({}, 409, `Bo Evens is ${toestand} op 04/11/2026, deze ruil kan niet doorgaan.`);
  });

  it('een dag zonder planning, ook een dag die niet bestaat', async () => {
    for (const date of ['2026-11-06', '2026-02-30']) await geweigerd({ date, driverId: AN }, 409, `Er is geen geïmporteerde planning voor ${date}, importeer eerst de Excel.`);
  });

  it('een schoolrit die alleen het bord toont: de cel zegt vrij, maar een ruil gaf ze door', async () => {
    mem.swaps = [ruil({})];
    await geweigerd({}, 409, 'Bo Evens rijdt op 04/11/2026 al dienst EEK6, dubbele inplanning kan niet.');
  });

  it('een code die alleen het bord toont en die niemand kent', async () => {
    zetCel('Cas Evens', 'X9');
    mem.swaps = [ruil({ shiftLine: 'X9' })];
    await geweigerd({}, 409, "Bo Evens staat op 04/11/2026 op 'X9', en die code staat niet in het dienstoverzicht of de planningscodes. Voeg ze toe in Planningscodes en probeer opnieuw.");
  });

  it('dezelfde schoolrit, maar de planningscodes kwamen leeg terug', async () => {
    mem.swaps = [ruil({})];
    mem.planningCodes = [];
    await geweigerd({}, 409, 'De planningscodes kwamen leeg terug, dus het portaal kan niet nagaan of Bo Evens op 04/11/2026 al een dienst rijdt. Er is niets gewijzigd. Kijk Planningscodes na en probeer opnieuw.');
  });
});

describe('twee redenen om te weigeren: de eerste wint', () => {
  const rijdtAl = (driverId: string, line: string) => { mem.planning.push({ id: 'p-extra', driverId, date: DAG, line, startTime: '08:00', endTime: '16:00' }); };
  // Van boven naar onder de volgorde van de controles. Een dag zonder planning heeft geen
  // cellen en geen bord, dus die reden kan niet samenvallen met de twee laatste.
  it.each<[string, () => void, Record<string, unknown>, number, string]>([
    ['een foute datum, en geen dienst', () => {}, { date: 'morgen', serviceNumber: '' }, 400, 'Ongeldige datum (JJJJ-MM-DD verwacht).'],
    ['geen dienst, en een chauffeur die niet bestaat', () => {}, { serviceNumber: '', driverId: '999' }, 400, 'Kies de dienst én de chauffeur.'],
    ['geen chauffeur, en een dienst die niet bestaat', () => {}, { serviceNumber: '999', driverId: '' }, 400, 'Kies de dienst én de chauffeur.'],
    ['een chauffeur en een dienst die niet bestaan', () => {}, { serviceNumber: '999', driverId: '999' }, 400, 'De gekozen chauffeur bestaat niet (meer) of is inactief.'],
    ['een dienst die niet bestaat, en iemand rijdt ze', () => rijdtAl(CAS, '999'), { serviceNumber: '999' }, 400, 'Dienst 999 staat niet in het dienstoverzicht.'],
    ['een dienst zonder uren, en iemand rijdt ze', () => rijdtAl(CAS, 'Zonder-uren'), { serviceNumber: 'Zonder-uren' }, 400, 'Dienst Zonder-uren heeft geen tijdsblokken in het dienstoverzicht, vul die eerst aan.'],
    ['de dienst is ingevuld, en de chauffeur rijdt al', () => rijdtAl(CAS, 'L-14b'), { driverId: AN }, 409, 'Dienst L-14b is op 2026-11-04 intussen al ingevuld door Cas Evens, vernieuw de pagina.'],
    ['de chauffeur rijdt die dienst zelf al', () => rijdtAl(BO, 'L-14b'), {}, 409, 'Dienst L-14b is op 2026-11-04 intussen al ingevuld door Bo Evens, vernieuw de pagina.'],
    ['de chauffeur rijdt al, en is ziek', () => { mem.leave = [verlof(AN, DAG, DAG, { type: 'ziekte' })]; }, { driverId: AN }, 409, 'An Evens rijdt op 04/11/2026 al dienst 12, dubbele inplanning kan niet.'],
    ['de chauffeur rijdt al, en de cel staat vol', () => {}, { driverId: AN }, 409, 'An Evens rijdt op 04/11/2026 al dienst 12, dubbele inplanning kan niet.'],
    ['de chauffeur rijdt al, en het bord toont een schoolrit', () => { mem.swaps = [ruil({})]; rijdtAl(BO, '12'); }, {}, 409, 'Bo Evens rijdt op 04/11/2026 al dienst 12, dubbele inplanning kan niet.'],
    ['de chauffeur is ziek, en er is geen planning', () => { mem.planningMatrix = []; }, { driverId: DIRK }, 409, 'Dirk Evens is ziek gemeld op 04/11/2026, deze ruil kan niet doorgaan.'],
    ['de chauffeur is ziek, en de cel staat vol', () => zetCel('Dirk Evens', 'opl'), { driverId: DIRK }, 409, 'Dirk Evens is ziek gemeld op 04/11/2026, deze ruil kan niet doorgaan.'],
    ['de chauffeur is ziek, en het bord toont een schoolrit', () => { mem.swaps = [ruil({ targetDriverId: DIRK })]; }, { driverId: DIRK }, 409, 'Dirk Evens is ziek gemeld op 04/11/2026, deze ruil kan niet doorgaan.'],
    ['de cel staat vol, en het bord toont dezelfde schoolrit', () => {}, { driverId: CAS }, 409, "Cas Evens staat op 2026-11-04 al op 'EEK6' in de planning, die cel kan niet stil overschreven worden."],
  ])('%s', async (_wat, zet, velden, status, reden) => {
    zet();
    await geweigerd(velden, status, reden);
  });
});

describe('lezen, bewaren en een storing onderweg', () => {
  /** De zeven die samen vertrekken, in die volgorde, en daarna de twee voor de afwezigheid. */
  const SAMEN = ['getUsersData', 'getServicesData', 'getPlanningMatrixRows', 'getShiftsOnDate', 'getPlanningCodesData', 'getSwapsData', 'laadDagtypeKalender'];
  const DAARNA = ['getLeaveData', 'getUsersData'];
  const SCHRIJVEN = ['saveMatrixRowAssignments', 'insertPlanningRows', 'logActivity'];
  /** Laat elke stap even duren en noteert ze in volgorde, met wat ze meekreeg. Een plus ervoor: ze begon
   *  terwijl er nog een liep. `faalt` laat één stap mislukken, de eerste keer of de zoveelste. */
  const volg = async (faalt?: { stap: string; keer?: number }) => {
    const stappen: Array<[string, ...unknown[]]> = [];
    let bezig = 0;
    const traag = (stap: string) => async (gewoon: (...args: any[]) => any, args: any[]) => {
      stappen.push([bezig ? `+ ${stap}` : stap, ...structuredClone(args)]);
      const keer = stappen.filter(([naam]) => naam.replace('+ ', '') === stap).length;
      bezig += 1;
      await new Promise((klaar) => setTimeout(klaar, 5));
      try {
        if (faalt?.stap === stap && (faalt.keer ?? 1) === keer) throw new Error('verbinding weg');
        return await gewoon(...args);
      } finally { bezig -= 1; }
    };
    // De aanmelding leest de accounts ook. Eén verzoek vooraf, en ze staan in haar eigen geheugen.
    expect((await api('GET', '/api/me', { token: 'tok-planner' })).status).toBe(200);
    const laag = await opslag();
    for (const stap of new Set([...SAMEN, ...DAARNA, ...SCHRIJVEN])) vang(laag, stap, traag(stap));
    vang(await import('../../api/_lib/push.js'), 'sendPushToUsers', traag('sendPushToUsers'));
    return stappen;
  };
  const plus = (stappen: string[]) => stappen.map((stap, i) => (i ? `+ ${stap}` : stap));
  const LEZEN = [...plus(SAMEN), ...plus(DAARNA)];

  it('eerst zeven lezingen tegelijk, dan de afwezigheid, en dan één voor één: de matrix, de rijen, het logboek en de melding', async () => {
    const stappen = await volg();
    expect(await wijsToe()).toEqual(GELUKT(2));
    expect(stappen).toEqual([
      ['getUsersData'], ['+ getServicesData', { datum: DAG }], ['+ getPlanningMatrixRows'], ['+ getShiftsOnDate', DAG], ['+ getPlanningCodesData'], ['+ getSwapsData'], ['+ laadDagtypeKalender'],
      ['getLeaveData', { endOnOrAfter: DAG }], ['+ getUsersData'],
      ['saveMatrixRowAssignments', 'm-dag', { 'An Evens': '12', 'Bo Evens': 'L-14b', 'Cas Evens': 'EEK6', 'Iemand Anders': '13' }],
      ['insertPlanningRows', mem.planning.slice(3)],
      ['logActivity', { appUser: { id: '2', name: 'Pieter Planner', role: 'planner' } }, 'planning', 'Dienst toegewezen', mem.activity[0].message],
      ['sendPushToUsers', [BO], mem.pushesSent[0].payload],
    ]);
  });

  it.each<[string, Record<string, unknown>, string[]]>([
    ['een foute datum', { date: '4/11' }, []], ['geen chauffeur', { driverId: '' }, []],
    ['een chauffeur die niet bestaat', { driverId: '999' }, plus(SAMEN)], ['een chauffeur die al rijdt', { driverId: AN }, plus(SAMEN)],
    ['een cel die vol staat', { driverId: CAS }, LEZEN],
  ])('%s: er wordt niet meer gelezen dan nodig, en niets geschreven', async (_wat, velden, gelezen) => {
    const stappen = await volg();
    expect((await wijsToe(velden))[0]).toBeGreaterThanOrEqual(400);
    expect(stappen.map(([stap]) => stap)).toEqual(gelezen);
  });

  it.each<[string, number]>([...SAMEN.map((stap): [string, number] => [stap, 1]), ['getLeaveData', 1], ['getUsersData', 2]])('mislukt %s de %ie keer, dan is het antwoord een storing en is er niets gewijzigd', async (stap, keer) => {
    await volg({ stap, keer });
    const [voor, logboek] = [stand(), volgLogboek()];
    expect(await wijsToe()).toEqual(FOUT);
    expect(stand()).toEqual(voor);
    expect(logboek()).toEqual([['error', 'Dienst toewijzen is mislukt.', new Error('verbinding weg')]]);
  });

  it.each<[string, { cel: string; nieuweRijen: number; logregels: number }]>([
    // de stap die mislukt, en wat er dan al bewaard is
    ['saveMatrixRowAssignments', { cel: 'vrij', nieuweRijen: 0, logregels: 0 }],
    ['insertPlanningRows', { cel: 'L-14b', nieuweRijen: 0, logregels: 0 }],
    ['logActivity', { cel: 'L-14b', nieuweRijen: 2, logregels: 0 }],
    ['sendPushToUsers', { cel: 'L-14b', nieuweRijen: 2, logregels: 1 }],
  ])('mislukt %s, dan is het antwoord een storing, staat alles van ervoor er al en gebeurt er niets meer', async (stap, bewaard) => {
    const [stappen, voor] = [await volg({ stap }), mem.planning.length];
    const logboek = volgLogboek();
    expect(await wijsToe()).toEqual(FOUT);
    expect({ cel: cellen()['Bo Evens'], nieuweRijen: mem.planning.length - voor, logregels: mem.activity.length }).toEqual(bewaard);
    expect([mem.pushesSent, stappen.at(-1)![0]]).toEqual([[], stap]);
    expect(logboek()).toEqual([['error', 'Dienst toewijzen is mislukt.', new Error('verbinding weg')]]);
  });

  it('staat de cel er al en kwamen de rijen er niet, dan zet de volgende heropbouw precies dezelfde rijen erbij', async () => {
    // Een heropbouw wil van elke naam en elke code in de matrix weten wat ze is.
    mem.planningMatrix = [{ id: 'm-dag', source_date: DAG, day_type: '23', assignments: { 'An Evens': '12', 'Bo Evens': 'vrij' }, raw_row: '' }];
    const vanBo = () => mem.planning.filter((rij) => rij.driverId === BO && rij.date === DAG);
    expect(await wijsToe()).toEqual(GELUKT(2));
    const gewoon = vanBo();
    mem.planning = [];
    expect((await api('POST', '/api/planning/sync-from-matrix', { token: 'tok-admin' })).status).toBe(200);
    expect([gewoon.length, vanBo()]).toEqual([2, gewoon]);
  });
});

describe('het logboek, de melding en wie het mag', () => {
  it.each([['tok-planner', 'Pieter Planner', 'planner'], ['tok-admin', 'Annelies Admin', 'admin']])('%s: één regel in het logboek op eigen naam, en één melding voor de chauffeur', async (token, actorName, actorRole) => {
    expect(await wijsToe({}, token)).toEqual(GELUKT(2));
    expect(mem.activity).toEqual([{
      domain: 'planning', action: 'Dienst toegewezen', message: 'Dienst L-14b op 04/11/2026 toegewezen aan Bo Evens (was onbemand). 2 rij(en) toegevoegd; matrix bijgewerkt.',
      entityType: undefined, entityId: undefined, actorName, actorRole, gelogdOp: KLOK_ISO,
    }]);
    expect(mem.pushesSent).toEqual([{ userIds: [BO], payload: { title: 'Dienst toegewezen', soort: 'planning', body: 'Je rijdt dienst L-14b op wo 04/11: 06:45–10:00 en 15:45–19:35.', url: '/?view=rooster' } }]);
    expect(mem.emailsSent).toEqual([]);
  });

  it('heeft het account van de planner geen naam, dan staat er Planning in het logboek', async () => {
    mem.users = mem.users.map((u) => (u.id === '2' ? { ...u, name: '' } : u));
    expect(await wijsToe()).toEqual(GELUKT(2));
    expect(mem.activity.map((regel) => regel.actorName)).toEqual(['Planning']);
  });

  it.each<[string, string | null, number, string]>([
    ['een chauffeur', 'tok-a', 403, 'Onvoldoende rechten.'], ['een technieker', 'tok-tech', 403, 'Onvoldoende rechten.'],
    ['wie niet aangemeld is', null, 401, 'Niet aangemeld.'], ['een aanmelding die niet klopt', 'tok-onbekend', 401, 'Ongeldige sessie.'],
  ])('%s mag dit niet, en er gebeurt niets', async (_wie, token, status, reden) => {
    const voor = stand();
    // Ook niet met een foute vraag: dan zou het antwoord al iets verraden.
    for (const velden of [{}, { date: '' }]) expect(await wijsToe(velden, token)).toEqual([status, JSON.stringify({ error: reden })]);
    expect(stand()).toEqual(voor);
  });
});
