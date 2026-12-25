// @vitest-environment node
import { api, baseUrl, invalidateUsersCache, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Eén maand van de planning, in drie vormen: het bord dat iedereen ziet, en voor de
// planning ook het overzicht per chauffeur en de Excel. Ze komen uit dezelfde acht
// lezingen en dezelfde berekening.
//
// De rekenregels hebben hun eigen tests: een cel met ruilen en afwezigheden in
// celWaarheid.test.ts, de telling in maandoverzicht.test.ts. De laatste dag van de
// planning en hoe ver een chauffeur terugkijkt staan in planning.test.ts. Hier staat
// de rest: welke maand je mag vragen, het hele antwoord per vorm, wat er gelezen
// wordt, en wat er bij een fout gebeurt.
const PAD = '/api/month-planning';
const MAAND = '2026-11';
const VORMEN = [['het bord', ''], ['het overzicht', '&format=summary'], ['de Excel', '&format=xlsx']] as const;
/** In de volgorde waarin ze vertrekken. */
const LEZERS = ['getPlanningMatrixRows', 'getUsersData', 'getServicesPerVersie', 'getPlanningCodesData', 'getLeaveData', 'getSwapsData', 'getPlanningMatrixGrenzen', 'laadDagtypeKalender'];
const GEEN_MAAND = '{"error":"Geef een geldige maand (YYYY-MM)."}';
const GEEN_RECHT = '{"error":"Onvoldoende rechten."}';
const FOUT = '{"error":"Kon maandplanning niet berekenen."}';
/** Een antwoord dat de browser niet mag bewaren: anders ziet iemand een bord dat achterloopt. */
const KOP = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };

// Lange nummers, zoals in het echt. Korte zet JavaScript zelf op volgorde, en dan
// valt een andere volgorde niet op.
const [AN, BO, CAS, DIRK] = ['1772800000005', '1772800000004', '1772800000003', '1772800000002'];
const chauffeur = (id: string, name: string, velden: Record<string, unknown> = {}) => ({
  id, name, email: `${id}@voorbeeld.test`, phone: '0470 00 00 00', employeeId: `VHB-${id}`, section: 'Reguliere', role: 'chauffeur', isActive: true, ...velden,
});
/** Eén dag uit de planning: het soort dag zoals het in de Excel stond, en per naam de code. */
const dag = (source_date: string, day_type: string, assignments: Record<string, string>) => ({ id: `m-${source_date}`, source_date, day_type, assignments, raw_row: 'ruwe rij' });
/** Excel telt dagen vanaf 30/12/1899. */
const serial = (datum: string) => Math.round((Date.parse(`${datum}T00:00:00Z`) - Date.parse('1899-12-30T00:00:00Z')) / 86_400_000);

/** Het antwoord zoals het over de lijn gaat: `toEqual` kijkt niet naar de volgorde van de velden. */
const vraag = async (zoek: string, token?: string) => {
  const res = await fetch(`${baseUrl}${PAD}${zoek}`, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'X-Device-Token': 'dev-ok' } });
  const inhoud = Buffer.from(await res.arrayBuffer());
  return { status: res.status, inhoud, tekst: inhoud.toString('utf8'), kop: Object.fromEntries(res.headers) as Record<string, string> };
};
const excel = async (zoek: string) => {
  const res = await vraag(zoek, 'tok-planner');
  expect(res.status).toBe(200);
  const XLSX = await import('xlsx');
  const boek = XLSX.read(res.inhoud, { type: 'buffer' });
  return { kop: res.kop, bladen: boek.SheetNames.map((naam) => [naam, XLSX.utils.sheet_to_json<any[]>(boek.Sheets[naam], { header: 1, raw: true })] as const) };
};

let spionnen: Array<{ mockRestore: () => void }> = [];
const opslag = async () => (await import('../../api/_lib/storage.js')) as any;
/** Noteert elke aanroep van de opslag: wanneer ze begint en wanneer ze eindigt.
 *  `faalt` laat één lezing mislukken. De aanmelding leest de accounts langs een
 *  eigen geheugen, die lezing staat er dus niet bij. */
const volgOpslag = async (faalt?: { functie: string; met: unknown }) => {
  const laag = await opslag();
  const verloop: string[] = [];
  for (const functie of Object.keys(laag)) {
    if (typeof laag[functie] !== 'function' || /^[A-Z]/.test(functie)) continue;
    const gewoon = laag[functie];
    spionnen.push(vi.spyOn(laag, functie).mockImplementation((...args: any[]) => {
      verloop.push(`begin ${functie}`);
      const uitkomst: any = functie === faalt?.functie ? Promise.reject(faalt.met) : gewoon(...args);
      return typeof uitkomst?.then !== 'function' ? uitkomst : uitkomst.finally(() => { verloop.push(`einde ${functie}`); });
    }));
  }
  return verloop;
};
const BEGINT = LEZERS.map((lezer) => `begin ${lezer}`);
const EINDIGT = LEZERS.map((lezer) => `einde ${lezer}`).sort();

beforeEach(() => {
  mem.users = [
    ...mem.users.filter((u: any) => u.role !== 'chauffeur'),
    // Zo staan ze niet op het bord: daar telt eerst de groep, dan sinds wanneer iemand rijdt.
    chauffeur(BO, 'Bo Evens', { email: 'b@vhb.be', ookTechnieker: true, section: ' ' }),
    chauffeur(AN, 'An Evens', { email: 'a@vhb.be', section: 'Nacht' }),
    chauffeur(DIRK, 'Dirk Evens', { startDate: '2021-05-01' }),
    chauffeur(CAS, 'Cas Evens', { startDate: '2020-05-01' }),
    { id: '5', name: 'Toon Technieker', email: 'tech@vhb.be', role: 'technieker', isActive: true },
  ];
  mem.devices = [AN, BO, '5'].map((userId) => ({ userId, deviceToken: 'dev-ok', name: 'iPhone · app', status: 'approved', createdAt: '', lastSeenAt: '', approvedAt: '', approvedBy: 'auto' }));
  invalidateUsersCache();
  // Vanaf 4 november geldt een nieuwe dienstregeling. In de oude rijdt dienst 12 korter op een maandag in de schoolvakantie.
  mem.dienstregelingen = [{ id: 'dr-oud', geldigVanaf: '2026-01-01' }, { id: 'dr-nieuw', geldigVanaf: '2026-11-04' }];
  mem.services = [
    { id: 'o1', dienstregelingId: 'dr-oud', serviceNumber: '12', startTime: '08:00', endTime: '16:00', loopnr: '7', varianten: [{ dagtypes: ['31'], startTime: '09:00', endTime: '12:15', loopnr: '8' }] },
    { id: 'n1', dienstregelingId: 'dr-nieuw', serviceNumber: '12', startTime: '06:00', endTime: '10:00', startTime2: '15:00', endTime2: '18:30' },
  ];
  mem.planningCodes = [
    { code: 'vrij', category: 'absence', description: 'Geen dienst', isDayOff: true },
    { code: 'ziek', category: 'absence', description: 'Ziek' },
    { code: 'opl', category: 'training', description: 'Opleiding', countsAsShift: true },
    { code: 'EEK6', category: 'service', description: 'Schoolrit 6', countsAsShift: true },
  ];
  // 2 november is een gewone maandag in de herfstvakantie: alleen de kalender weet dat.
  mem.dagtypeKalender = [{ datum: '2026-11-02', typedag: '31', maxVerlof: 2 }];
  mem.planningMatrix = [
    dag('2026-11-05', '24', { 'An Evens': 'vrij', 'Bo Evens': 'opl' }),
    dag('2026-11-01', '', { 'An Evens': '12' }),
    dag('2026-11-02', '', { 'Cas Evens': '12', 'Bo Evens': 'EEK6', 'An Evens': 'vrij' }),
    dag('2026-11-04', 'week', { 'An Evens': '12', 'Cas Evens': '12', 'Iemand Anders': '12' }),
    dag('2026-11-03', '28', { 'An Evens': '12', 'Bo Evens': 'opl', 'Cas Evens': '99' }),
    dag('2026-10-31', '26', { 'An Evens': '12' }), dag('2026-12-01', '22', { 'An Evens': '12' }),
  ];
  // De planning loopt tot en met 4 november: op de vijfde staat er nog iets op het bord, maar geen dienst.
  mem.planning = [{ id: 'p1', driverId: CAS, date: '2026-11-04', line: '12', startTime: '06:00', endTime: '10:00' }];
  mem.leave = [{ id: 'l1', userId: AN, startDate: '2026-10-20', endDate: '2026-11-01', type: 'ziekte', status: 'approved', comment: 'eigen reden', createdAt: '2026-10-20T08:00:00Z' }];
  mem.swaps = [{ id: 's1', shiftId: 'sh-x', requesterId: AN, targetDriverId: BO, status: 'approved', reason: 'eigen reden', createdAt: '2026-10-01T08:00:00Z', decidedAt: '2026-10-02T08:00:00Z', swapType: 'overname', shiftDate: '2026-11-04', shiftLine: '12' }];
});
afterEach(() => { for (const s of spionnen) s.mockRestore(); spionnen = []; });

describe('maandbord: welke maand je mag vragen', () => {
  it.each([
    ['geen maand', ''], ['een lege maand', '?month='], ['tekst erachter', '?month=2026-11-01'], ['tekst ervoor', '?month=x2026-11'], ['een spatie erachter', '?month=2026-11%20'],
    ['een regel erachter', '?month=2026-11%0A'], ['een andere schrijfwijze', '?month=11/2026'], ['een maand zonder nul', '?month=2026-9'], ['twee maanden', '?month=2026-11&month=2026-12'], ['een lijst', '?month[]=2026-11'],
  ])('%s: een weigering, en er wordt niets gelezen', async (_wat, zoek) => {
    const verloop = await volgOpslag();
    for (const [, vorm] of VORMEN) {
      for (const token of ['tok-planner', 'tok-a']) {
        const res = await vraag(zoek ? `${zoek}${vorm}` : `?${vorm.slice(1)}`, token);
        expect([res.status, res.tekst]).toEqual([400, GEEN_MAAND]);
      }
    }
    expect(verloop.filter((regel) => BEGINT.includes(regel))).toEqual([]);
  });

  it('een maand die niet bestaat is geen fout: hetzelfde antwoord, zonder dagen', async () => {
    const bord = JSON.parse((await vraag('?month=2027-13', 'tok-planner')).tekst);
    expect(bord).toEqual({ month: '2027-13', dates: [], drivers: expect.any(Array), cells: {}, dagtypes: {}, geimporteerd: { eerste: '2026-10-31', laatste: '2026-11-04' } });
    expect(bord.drivers).toHaveLength(4);
    expect(JSON.parse((await vraag('?month=2027-13&format=summary', 'tok-planner')).tekst)).toMatchObject({ month: '2027-13', dagen: 0, totaal: { dagen: 0 } });
    const { kop, bladen } = await excel('?month=2027-13&format=xlsx');
    expect(kop['content-disposition']).toBe('attachment; filename="planning-2027-13.xlsx"');
    expect(bladen[0]).toEqual(['praktijk', [['datum', 'dagtype', 'Cas Evens', 'Dirk Evens', 'An Evens', 'Bo Evens', 'aantal']]]);
    expect(bladen[1][1].slice(0, 2)).toEqual([['Maandoverzicht 2027-13'], [expect.stringContaining('(0 dagen).')]]);
  });

  it('staan er toch dagen in zo’n maand, dan zegt de Excel tot wanneer hij telt', async () => {
    // Zo'n dag kan niet in de databank staan. De code houdt er wel rekening mee.
    mem.planningMatrix = [...mem.planningMatrix, dag('2027-13-05', '21', { 'An Evens': '12' }), dag('2028-01-03', '21', {})];
    const { bladen } = await excel('?month=2027-13&format=xlsx');
    expect(bladen[1][1][1][0]).toContain('(0 dagen, t/m 04/11/2026).');
  });
});

describe('maandbord: het antwoord', () => {
  // Wat hier te zien moet zijn: de volgorde van de chauffeurs, een groep die leeg is als null, de korte maandag uit de
  // kalender, de nieuwe uren vanaf de vierde, de ruil van An naar Bo (zo'n dag staat achteraan), de ziekte van An die op
  // de eerste eindigt, en niets over iemand zonder account of over een andere maand.
  const BORD = `{"month":"2026-11","dates":["2026-11-01","2026-11-02","2026-11-03","2026-11-04","2026-11-05"],`
    + `"drivers":[{"id":"${CAS}","name":"Cas Evens","section":"Reguliere"},{"id":"${DIRK}","name":"Dirk Evens","section":"Reguliere"},{"id":"${AN}","name":"An Evens","section":"Nacht"},{"id":"${BO}","name":"Bo Evens","section":null}],`
    + `"cells":{"${AN}":{"2026-11-01":{"code":"ziek","kind":"absence","label":"Ziek","segments":[],"hiddenService":"12"},"2026-11-02":{"code":"vrij","kind":"absence","label":"Geen dienst","segments":[]},`
    + `"2026-11-03":{"code":"12","kind":"service","label":"Dienst 12","segments":["08:00–16:00 (loop 7)"]},`
    + `"2026-11-04":{"code":"vrij","kind":"absence","label":"Geen dienst","segments":[],"swapId":"s1","swapManual":false,"swapDone":false,"swapAway":true,"swapTo":"Bo Evens"},"2026-11-05":{"code":"vrij","kind":"absence","label":"Geen dienst","segments":[]}},`
    + `"${CAS}":{"2026-11-02":{"code":"12","kind":"service","label":"Dienst 12","segments":["09:00–12:15 (loop 8)"]},"2026-11-03":{"code":"99","kind":"unknown","label":"Onbekende code","segments":[]},`
    + `"2026-11-04":{"code":"12","kind":"service","label":"Dienst 12","segments":["06:00–10:00","15:00–18:30"]}},`
    + `"${BO}":{"2026-11-02":{"code":"EEK6","kind":"service","label":"Schoolrit 6","segments":[],"codeDienst":true},"2026-11-03":{"code":"opl","kind":"training","label":"Opleiding","segments":[]},`
    + `"2026-11-05":{"code":"opl","kind":"training","label":"Opleiding","segments":[]},"2026-11-04":{"code":"12","kind":"service","label":"Dienst 12","segments":["06:00–10:00","15:00–18:30"],"swapId":"s1","swapManual":false,"swapDone":false,"swapFrom":"An Evens"}}},`
    + `"dagtypes":{"2026-11-01":{"code":"27","label":"Zondag","periode":"zondag"},"2026-11-02":{"code":"31","label":"Maandag schoolvakantie","periode":"schoolvakantie"},"2026-11-03":{"code":"28","label":"Feestdag","periode":"feestdag"},`
    + `"2026-11-04":{"code":"23","label":"Woensdag schooldag","periode":"schooldag"},"2026-11-05":{"code":"24","label":"Donderdag schooldag","periode":"schooldag"}},`
    + `"geimporteerd":{"eerste":"2026-10-31","laatste":"2026-11-04"}}`;

  it('het bord staat letter voor letter vast. Wie geen staf is, krijgt er de eerste zichtbare dag bij', async () => {
    for (const token of ['tok-admin', 'tok-planner']) expect(await vraag(`?month=${MAAND}`, token)).toMatchObject({ status: 200, tekst: BORD, kop: KOP });
    // Een chauffeur, een chauffeur die ook technieker is, en een technieker.
    for (const token of ['tok-a', 'tok-b', 'tok-tech']) {
      expect(await vraag(`?month=${MAAND}`, token)).toMatchObject({ status: 200, kop: KOP, tekst: BORD.replace(/}$/, ',"zichtbaarVanaf":"2026-06-15"}') });
    }
  });

  it.each(['&format=', '&format=SUMMARY', '&format=Xlsx', '&format=summary%20', '&format=csv', '&format=xlsx&format=xlsx'])('een andere vorm vragen (%s) geeft gewoon het bord', async (vorm) => {
    expect((await vraag(`?month=${MAAND}${vorm}`, 'tok-planner')).tekst).toBe(BORD);
    expect((await vraag(`?month=${MAAND}${vorm}`, 'tok-a')).status).toBe(200);
  });

  it('een dag zonder soort dag krijgt null', async () => {
    // Alleen een dag die niet bestaat heeft er geen: elke echte dag valt minstens terug op de weekdag.
    mem.planningMatrix = [dag('2026-11-30', '', {}), dag('2026-11-31', '', { 'An Evens': '12' })];
    expect((await vraag(`?month=${MAAND}`, 'tok-planner')).tekst).toContain('"dagtypes":{"2026-11-30":{"code":"21","label":"Maandag schooldag","periode":"schooldag"},"2026-11-31":null}');
  });

  it('een ruil die al uitgevoerd is telt mee, en wie intussen uit dienst is staat er zo bij', async () => {
    const els = '1772800000001';
    mem.users = [...mem.users, chauffeur(els, 'Els Evens', { isActive: false })];
    mem.swaps = [{ ...mem.swaps[0], targetDriverId: els, status: 'completed' }];
    const bord = JSON.parse((await vraag(`?month=${MAAND}`, 'tok-planner')).tekst);
    expect(bord.drivers).toHaveLength(4);
    expect(bord.cells[AN]['2026-11-04']).toMatchObject({ code: 'vrij', swapId: 's1', swapDone: true, swapAway: true, swapTo: 'Els Evens (uit dienst)', swapToBuitenBord: true });
  });

  it('zonder één dienstregeling telt de gewone lijst van diensten, in elke vorm', async () => {
    mem.dienstregelingen = [];
    mem.services = [{ id: 'l1', serviceNumber: '12', startTime: '07:00', endTime: '11:30' }];
    const bord = JSON.parse((await vraag(`?month=${MAAND}`, 'tok-planner')).tekst);
    expect(bord.cells[AN]['2026-11-03']).toEqual({ code: '12', kind: 'service', label: 'Dienst 12', segments: ['07:00–11:30'] });
    // Vier diensten van vier en een half uur.
    expect(JSON.parse((await vraag(`?month=${MAAND}&format=summary`, 'tok-planner')).tekst).totaal).toMatchObject({ diensten: 4, minuten: 1080 });
    expect((await excel(`?month=${MAAND}&format=xlsx`)).bladen[1][1].at(-1)).toEqual(['totaal', 4, '18:00', 2, 1, 0, 2, 1, 10]);
  });

  it('het overzicht staat letter voor letter vast, tot en met de laatste dag van de planning', async () => {
    const rij = (id: string, naam: string, rest: string) => `{"driverId":"${id}","naam":"${naam}",${rest}}`;
    const tekst = `{"month":"2026-11","dagen":4,"rijen":[`
      + `${rij(CAS, 'Cas Evens', '"diensten":2,"minuten":645,"anderWerk":0,"ziek":0,"betaald":0,"vrij":0,"overig":[{"code":"99","keren":1}],"dagen":3')},`
      + `${rij(DIRK, 'Dirk Evens', '"diensten":0,"minuten":0,"anderWerk":0,"ziek":0,"betaald":0,"vrij":0,"overig":[],"dagen":0')},`
      + `${rij(AN, 'An Evens', '"diensten":1,"minuten":480,"anderWerk":0,"ziek":1,"betaald":0,"vrij":2,"overig":[],"dagen":4')},`
      + `${rij(BO, 'Bo Evens', '"diensten":1,"minuten":450,"anderWerk":2,"ziek":0,"betaald":0,"vrij":0,"overig":[],"dagen":3')}],`
      + `"totaal":{"diensten":4,"minuten":1575,"anderWerk":2,"ziek":1,"betaald":0,"vrij":2,"overig":1,"dagen":10}}`;
    for (const token of ['tok-admin', 'tok-planner']) expect(await vraag(`?month=${MAAND}&format=summary`, token)).toMatchObject({ status: 200, tekst, kop: KOP });
    // Een lijst van één telt als die ene vorm.
    expect((await vraag(`?month=${MAAND}&format[]=summary`, 'tok-planner')).tekst).toBe(tekst);
  });

  it('de Excel heeft de hele maand in het eerste blad en de telling in het tweede, en komt binnen als bestand', async () => {
    const { kop, bladen } = await excel(`?month=${MAAND}&format=xlsx`);
    expect(kop).toMatchObject({ 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': 'attachment; filename="planning-2026-11.xlsx"', 'cache-control': 'no-store', etag: expect.stringMatching(/^W\//) });
    expect(bladen).toEqual([
      // Het soort dag staat er zoals het in de planning zit, niet zoals het bord het afleidt: dit blad wordt opnieuw geïmporteerd.
      ['praktijk', [
        ['datum', 'dagtype', 'Cas Evens', 'Dirk Evens', 'An Evens', 'Bo Evens', 'aantal'],
        [serial('2026-11-01'), '', '', '', 'ziek', '', 0],
        [serial('2026-11-02'), '', '12', '', 'vrij', 'EEK6', 2],
        [serial('2026-11-03'), '28', '99', '', '12', 'opl', 1],
        [serial('2026-11-04'), 'week', '12', '', 'vrij', '12', 2],
        [serial('2026-11-05'), '24', '', '', 'vrij', 'opl', 0],
      ]],
      ['maandoverzicht', [
        ['Maandoverzicht 2026-11'],
        ['Stand ná dienstruilen, toewijzingen en geregistreerde afwezigheden (4 dagen, t/m 04/11/2026). Uren = som van de dienstsegmenten uit het Dienstoverzicht; diensten zonder tijden tellen alleen in de dagtelling.'],
        [],
        ['chauffeur', 'diensten', 'uren diensten', 'ander werk', 'ziek', 'betaalde afwezigheid', 'vrij', 'overig', 'dagen ingepland'],
        ['Cas Evens', 2, '10:45', 0, 0, 0, 0, '99×1', 3],
        ['Dirk Evens', 0, '0:00', 0, 0, 0, 0, '', 0],
        ['An Evens', 1, '8:00', 0, 1, 0, 2, '', 4],
        ['Bo Evens', 1, '7:30', 2, 0, 0, 0, '', 3],
        [],
        ['totaal', 4, '26:15', 2, 1, 0, 2, 1, 10],
      ]],
    ]);
    // Een lijst van één telt ook hier als die ene vorm.
    expect((await excel(`?month=${MAAND}&format[]=xlsx`)).bladen).toEqual(bladen);
  });
});

describe('maandbord: wat er gelezen wordt', () => {
  it.each(VORMEN)('voor %s acht lezingen tegelijk, elk één keer, alleen deze maand en geen ouder verlof. Er wordt niets geschreven, ook niet in het logboek', async (_wat, vorm) => {
    await vraag(`?month=${MAAND}`, 'tok-planner'); // De eerste aanvraag van een aanmelding noteert ook de aanwezigheid.
    mem.matrixMaandFilters = []; mem.leaveFilters = []; mem.swapFilters = [];
    const logs = (['log', 'info', 'warn', 'error'] as const).map((soort) => vi.spyOn(console, soort).mockImplementation(() => {}));
    spionnen.push(...logs);
    const verloop = await volgOpslag();
    expect((await vraag(`?month=${MAAND}${vorm}`, 'tok-planner')).status).toBe(200);
    expect(verloop.slice(0, 8)).toEqual(BEGINT);
    expect(verloop.slice(8).sort()).toEqual(EINDIGT);
    // Verlof dat op de eerste dag van de maand eindigt hoort er nog bij.
    expect([mem.matrixMaandFilters, mem.leaveFilters, mem.swapFilters]).toEqual([['2026-11'], [{ endOnOrAfter: '2026-11-01' }], [null]]);
    // Een trage computer geeft voor elk adres een regel [traag], dat is niet van hier.
    expect(logs.flatMap((log) => log.mock.calls).filter(([regel]) => !String(regel).startsWith('[traag]'))).toEqual([]);
  });
});

describe('maandbord: wie het mag vragen', () => {
  it.each(VORMEN)('%s: zonder aanmelding niets, en er wordt niets gelezen', async (_wat, vorm) => {
    const verloop = await volgOpslag();
    expect(await vraag(`?month=${MAAND}${vorm}`)).toMatchObject({ status: 401, tekst: '{"error":"Niet aangemeld."}' });
    expect(verloop.filter((regel) => BEGINT.includes(regel))).toEqual([]);
  });

  it.each(['summary', 'xlsx'])('%s is alleen voor planner en beheerder. De weigering komt na het lezen, en dan stopt het', async (vorm) => {
    const verloop = await volgOpslag();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    spionnen.push(log);
    for (const token of ['tok-a', 'tok-b', 'tok-tech']) {
      await vraag(`?month=${MAAND}`, token);
      verloop.length = 0;
      const res = await vraag(`?month=${MAAND}&format=${vorm}`, token);
      expect([res.status, res.tekst]).toEqual([403, GEEN_RECHT]);
      expect(res.kop).not.toHaveProperty('content-disposition');
      expect(verloop.filter((regel) => LEZERS.includes(regel.slice(6))).sort()).toEqual([...BEGINT, ...EINDIGT].sort());
    }
    // Rekende de server toch door, dan botste hij op een antwoord dat al weg is, en stond dat in het logboek.
    // Een planner die daarna hetzelfde vraagt, komt pas na dat werk aan de beurt.
    for (const token of ['tok-planner', 'tok-admin']) expect((await vraag(`?month=${MAAND}&format=${vorm}`, token)).status).toBe(200);
    expect(log).not.toHaveBeenCalled();
  });

  it.each([['POST', PAD], ['GET', `${PAD}/${MAAND}`]])('%s %s bestaat niet', async (methode, pad) => {
    expect((await api(methode, pad, { token: 'tok-planner' })).status).toBe(404);
  });
});

describe('maandbord: als er iets mislukt', () => {
  // De kalender vangt haar leesfouten zelf op, dan komt het bord er gewoon. Hier staat wat er gebeurt als ze ooit toch een fout doorgeeft.
  it.each(LEZERS)('%s: in elke vorm een 500 met een gewone zin zonder de oorzaak, en één regel in het logboek', async (functie) => {
    for (const token of ['tok-planner', 'tok-a']) await vraag(`?month=${MAAND}`, token);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    spionnen.push(log);
    const met = new Error(`proef ${functie}`);
    await volgOpslag({ functie, met });
    // Ook wie het overzicht of de Excel niet mag zien krijgt hier de 500: de weigering komt pas na het lezen.
    for (const token of ['tok-planner', 'tok-a']) {
      for (const [, vorm] of VORMEN) {
        log.mockClear();
        const res = await vraag(`?month=${MAAND}${vorm}`, token);
        expect([res.status, res.tekst]).toEqual([500, FOUT]);
        expect(log.mock.calls).toEqual([['Error computing month planning:', met]]);
      }
    }
  });

  it('een fout in de berekening zelf geeft dezelfde 500. Ook wie de vorm niet mag zien krijgt die: de weigering komt pas na het rekenen', async () => {
    // Zonder naam kan de server de chauffeurs niet op volgorde zetten.
    mem.users = [...mem.users, chauffeur('1772800000008', null as any), chauffeur('1772800000009', null as any)];
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    spionnen.push(log);
    for (const token of ['tok-planner', 'tok-a']) {
      for (const [, vorm] of VORMEN) {
        log.mockClear();
        const res = await vraag(`?month=${MAAND}${vorm}`, token);
        expect([res.status, res.tekst]).toEqual([500, FOUT]);
        expect(log.mock.calls).toEqual([['Error computing month planning:', expect.any(TypeError)]]);
      }
    }
  });

  it('een Excel die niet gemaakt kan worden is een fout, geen half bestand', async () => {
    // Een cel van Excel houdt hoogstens 32.767 tekens.
    mem.planningMatrix = [dag('2026-11-02', '21', { 'An Evens': 'x'.repeat(32_768) })];
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    spionnen.push(log);
    const res = await vraag(`?month=${MAAND}&format=xlsx`, 'tok-planner');
    expect([res.status, res.tekst, res.kop['content-type']]).toEqual([500, FOUT, 'application/json; charset=utf-8']);
    expect(res.kop).not.toHaveProperty('content-disposition');
    expect(log).toHaveBeenCalledTimes(1);
    expect((await vraag(`?month=${MAAND}`, 'tok-planner')).status).toBe(200);
  });
});
