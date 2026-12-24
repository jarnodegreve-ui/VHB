// @vitest-environment node
import { api, baseUrl, invalidateUsersCache, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Beheer planning toont met dit antwoord wat er sinds de laatste import in de
// app goedgekeurd is. Openstaande diensten leest er het moment van die import uit.
//
// De echte opslag geeft altijd een lijst, elk account één keer, elk nummer als
// tekst, een ontbrekende waarde als niets, bij een ruil altijd een soort en bij
// een import altijd een moment. Een nummer als getal, een lege waarde of een ruil
// zonder soort komt hier dus alleen langs het harnas binnen: vastgelegd is wat er
// dan vandaag uitkomt.
const PAD = '/api/planning-matrix/changes-since-import';
const LEZERS = ['getPlanningMatrixHistory', 'getLeaveData', 'getSwapsData', 'getUsersData'];
const FOUT = 'Kon wijzigingen niet ophalen.';

const IMPORT = '2026-06-10T08:00:00.000Z';
const NET_VOOR = '2026-06-10T07:59:59.999Z';
const NET_NA = '2026-06-10T08:00:00.001Z';

const importRij = (createdAt: string, importedDays = 31) => ({
  id: `imp-${createdAt}`, createdAt, importedDays, detectedDrivers: 2, generatedShifts: 40, matchedServices: 38, skippedAbsences: 3,
  unknownCodes: [], unmatchedDrivers: [], filename: 'planning.xlsx', importedBy: 'Pieter Planner', periodStart: '2026-06-01', periodEnd: '2026-06-30',
  fileStart: '2026-06-01', fileEnd: '2026-08-31', snapshotPath: 'snapshots/proef.json',
});
const verlof = (id: string, velden: Record<string, unknown> = {}) => ({
  id, userId: '3', startDate: '2026-07-01', endDate: '2026-07-03', type: 'betaald_verlof', status: 'approved', comment: 'eigen reden',
  createdAt: '2026-06-01T08:00:00Z', decidedAt: NET_NA, ...velden,
});
const ruil = (id: string, velden: Record<string, unknown> = {}) => ({
  id, shiftId: `dienst-${id}`, requesterId: '3', targetDriverId: '4', status: 'approved', reason: 'eigen reden', createdAt: '2026-06-01T08:00:00Z',
  decidedAt: NET_NA, returnDate: '2026-07-02', returnCode: '14', swapType: 'ruil', shiftDate: '2026-07-01', shiftLine: '12', ...velden,
});

/** Velden voor drie rijen. Zet ze als 2, 1, 3: dan staan ze op geen enkel veld van het antwoord op volgorde,
 *  niet oplopend en niet aflopend, en valt elke sortering op. Rij 1 is al voorbij op de klok van het harnas. */
const dooreen = (n: 1 | 2 | 3) => ({
  userId: `${n + 2}`, requesterId: `${n + 2}`, targetDriverId: `${n + 3}`, createdAt: `2026-06-0${n}T08:00:00Z`, decidedAt: `2026-06-1${n}T08:00:00.000Z`,
  startDate: ['2026-06-11', '2026-07-02', '2026-07-03'][n - 1], endDate: ['2026-06-12', '2026-07-04', '2026-07-05'][n - 1],
  shiftDate: ['2026-06-12', '2026-07-02', '2026-07-03'][n - 1], shiftLine: `2${n}`, returnDate: `2026-07-1${n}`, returnCode: `1${n}`,
});

/** Het antwoord zoals het over de lijn gaat: `json` verliest de volgorde van de velden. */
const ruw = async (token?: string, pad = PAD) => {
  const res = await fetch(`${baseUrl}${pad}`, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'X-Device-Token': 'dev-ok' } });
  return { status: res.status, tekst: await res.text(), kop: Object.fromEntries(res.headers) as Record<string, string> };
};
const haal = async () => {
  const res = await api('GET', PAD, { token: 'tok-planner' });
  expect(res.status).toBe(200);
  return res.json as { lastImport: any; approvedLeave: any[]; approvedSwaps: any[] };
};
const ids = (rijen: Array<{ id: string }>) => rijen.map((r) => r.id);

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

beforeEach(() => {
  mem.importHistory = [importRij(IMPORT)];
  mem.leave = [];
  mem.swaps = [];
});
afterEach(() => { for (const s of spionnen) s.mockRestore(); spionnen = []; });

describe('wijzigingen sinds de laatste import: wie ze mag opvragen', () => {
  beforeEach(() => {
    mem.users = [
      ...mem.users.map((u: any) => (u.id === '4' ? { ...u, ookTechnieker: true } : u)),
      { id: '5', name: 'Toon Technieker', email: 'tech@vhb.be', role: 'technieker', isActive: true },
    ];
    mem.devices.push({ userId: '5', deviceToken: 'dev-ok', name: 'Windows-pc · browser', status: 'approved', createdAt: '', lastSeenAt: '', approvedAt: '', approvedBy: 'auto' });
    invalidateUsersCache();
    mem.leave = [verlof('l-1')];
    mem.swaps = [ruil('s-1')];
  });

  it('planner en beheerder krijgen hetzelfde antwoord', async () => {
    const planner = await ruw('tok-planner');
    expect(planner.status).toBe(200);
    expect(planner.tekst).toContain('"id":"l-1"');
    const beheerder = await ruw('tok-admin');
    expect(beheerder.status).toBe(200);
    expect(beheerder.tekst).toBe(planner.tekst);
  });

  it.each([
    ['een chauffeur', 'tok-a', 403, 'Onvoldoende rechten.'],
    ['een chauffeur die ook technieker is', 'tok-b', 403, 'Onvoldoende rechten.'],
    ['een technieker', 'tok-tech', 403, 'Onvoldoende rechten.'],
    ['iemand zonder aanmelding', undefined, 401, 'Niet aangemeld.'],
    ['iemand met een verlopen aanmelding', 'tok-verlopen', 401, 'Ongeldige sessie.'],
  ])('%s wordt geweigerd, en geen van de vier lezingen begint', async (_wie, token, status, error) => {
    const verloop = await volgOpslag();
    const res = await ruw(token);
    expect(res.status).toBe(status);
    expect(res.tekst).toBe(JSON.stringify({ error }));
    expect(verloop.filter((regel) => LEZERS.some((lezer) => regel.endsWith(` ${lezer}`)))).toEqual([]);
  });

  it.each([['POST', PAD], ['GET', `${PAD}/iets`], ['GET', '/api/planning-matrix/iets']])('%s %s bestaat niet', async (methode, pad) => {
    expect((await api(methode, pad, { token: 'tok-planner' })).status).toBe(404);
  });
});

describe('wijzigingen sinds de laatste import: het antwoord', () => {
  it('staat letter voor letter vast, ook de volgorde van de velden, zonder reden, bestandsnaam of herstelpunt', async () => {
    mem.leave = [verlof('l-1'), verlof('l-2', { userId: '4', type: 'ziekte', startDate: '2026-06-11', endDate: '2026-06-12' })];
    mem.swaps = [ruil('s-1'), ruil('s-2', { requesterId: '4', targetDriverId: '3', swapType: 'overname', returnDate: undefined, returnCode: undefined })];
    const res = await ruw('tok-planner');
    expect(res.status).toBe(200);
    expect(res.tekst).toBe(
      '{"lastImport":{"createdAt":"2026-06-10T08:00:00.000Z","importedDays":31},'
      + '"approvedLeave":['
      + '{"id":"l-1","userId":"3","userName":"Chauffeur A","startDate":"2026-07-01","endDate":"2026-07-03","type":"betaald_verlof","decidedAt":"2026-06-10T08:00:00.001Z"},'
      + '{"id":"l-2","userId":"4","userName":"Chauffeur B","startDate":"2026-06-11","endDate":"2026-06-12","type":"ziekte","decidedAt":"2026-06-10T08:00:00.001Z"}],'
      + '"approvedSwaps":['
      + '{"id":"s-1","requesterId":"3","requesterName":"Chauffeur A","targetDriverId":"4","targetName":"Chauffeur B","shiftId":"dienst-s-1","decidedAt":"2026-06-10T08:00:00.001Z","swapType":"ruil"},'
      + '{"id":"s-2","requesterId":"4","requesterName":"Chauffeur B","targetDriverId":"3","targetName":"Chauffeur A","shiftId":"dienst-s-2","decidedAt":"2026-06-10T08:00:00.001Z","swapType":"overname"}]}',
    );
  });

  it('heeft kopregels met dezelfde namen als de importgeschiedenis ernaast, dus zonder versienummer', async () => {
    const [hier, ernaast] = [await ruw('tok-planner'), await ruw('tok-planner', '/api/planning-matrix/history')];
    expect(Object.keys(hier.kop)).toEqual(Object.keys(ernaast.kop));
    expect(hier.kop).toMatchObject({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    expect(hier.kop).not.toHaveProperty('x-collection-revision');
  });

  it('leest eerst de importgeschiedenis, dan verlof, ruilen en accounts tegelijk, elk één keer en in hun geheel, en schrijft niets, ook niet in het logboek', async () => {
    mem.leave = [verlof('l-1')];
    mem.swaps = [ruil('s-1')];
    await haal(); // De eerste aanvraag van een aanmelding zoekt ook het toestel op en noteert de aanwezigheid.
    mem.leaveFilters = [];
    mem.swapFilters = [];
    const logs = (['log', 'info', 'warn', 'error'] as const).map((soort) => vi.spyOn(console, soort).mockImplementation(() => {}));
    spionnen.push(...logs);
    const verloop = await volgOpslag();
    await haal();
    expect(verloop.slice(0, 5)).toEqual(['begin getPlanningMatrixHistory', 'einde getPlanningMatrixHistory', 'begin getLeaveData', 'begin getSwapsData', 'begin getUsersData']);
    expect(verloop.slice(5).sort()).toEqual(['einde getLeaveData', 'einde getSwapsData', 'einde getUsersData']);
    expect([mem.leaveFilters, mem.swapFilters]).toEqual([[null], [null]]);
    // Een trage computer geeft voor elk adres een regel [traag], dat is niet van hier.
    expect(logs.flatMap((log) => log.mock.calls).filter(([regel]) => !String(regel).startsWith('[traag]'))).toEqual([]);
  });
});

describe('wijzigingen sinds de laatste import: sinds wanneer', () => {
  it('nog nooit geïmporteerd: alles wat ooit goedgekeurd is', async () => {
    mem.importHistory = [];
    mem.leave = [verlof('l-oud', { decidedAt: '2024-01-02T08:00:00.000Z' }), verlof('l-1')];
    mem.swaps = [ruil('s-oud', { decidedAt: '2024-01-02T08:00:00.000Z' }), ruil('s-1')];
    const antwoord = await haal();
    expect(antwoord.lastImport).toBeNull();
    expect(ids(antwoord.approvedLeave)).toEqual(['l-oud', 'l-1']);
    expect(ids(antwoord.approvedSwaps)).toEqual(['s-oud', 's-1']);
  });

  // De opslag geeft de nieuwste import eerst. De laatste rij hier komt in het echt dus
  // niet voor: ze toont dat de route zelf niet naar de nieuwste zoekt.
  it('na meer dan één import telt alleen de eerste rij die de opslag geeft', async () => {
    mem.importHistory = [importRij('2026-06-12T08:00:00.000Z', 30), importRij(IMPORT, 31), importRij('2026-05-01T08:00:00.000Z', 61), importRij('2026-06-14T08:00:00.000Z', 62)];
    mem.leave = [verlof('l-tussen'), verlof('l-1', { decidedAt: '2026-06-12T08:00:00.001Z' })];
    mem.swaps = [ruil('s-tussen'), ruil('s-1', { decidedAt: '2026-06-12T08:00:00.001Z' })];
    const antwoord = await haal();
    expect(antwoord.lastImport).toEqual({ createdAt: '2026-06-12T08:00:00.000Z', importedDays: 30 });
    expect(ids(antwoord.approvedLeave)).toEqual(['l-1']);
    expect(ids(antwoord.approvedSwaps)).toEqual(['s-1']);
  });

  it.each([undefined, null, ''])('een import zonder moment (%s): alles wat sinds 1970 goedgekeurd is', async (createdAt) => {
    mem.importHistory = [{ ...importRij(IMPORT), createdAt, importedDays: null }];
    mem.leave = [verlof('l-1969', { decidedAt: '1969-12-31T23:59:59.999Z' }), verlof('l-oud', { decidedAt: '2024-01-02T08:00:00.000Z' })];
    mem.swaps = [ruil('s-1969', { decidedAt: '1969-12-31T23:59:59.999Z' }), ruil('s-oud', { decidedAt: '2024-01-02T08:00:00.000Z' })];
    const antwoord = await haal();
    expect(antwoord.lastImport).toEqual({ createdAt, importedDays: null });
    expect([ids(antwoord.approvedLeave), ids(antwoord.approvedSwaps)]).toEqual([['l-oud'], ['s-oud']]);
  });

  // De database geeft het moment van de import met `+00:00` en zonder nullen
  // achteraan, een beslissing is tekst met `Z`. Er wordt op tekst vergeleken: op
  // precies hetzelfde moment hangt de uitkomst dus van de schrijfwijze af. Een
  // milliseconde ervoor of erna komt er hetzelfde uit, zolang de beslissing haar
  // duizendsten draagt. Zo worden ze bewaard. Zonder klopt het niet: zie de laatste rij.
  it.each([
    ['2026-06-10T08:00:00.000Z', '2026-06-10T07:59:59.999Z', false],
    ['2026-06-10T08:00:00.000Z', '2026-06-10T08:00:00.000Z', false],
    ['2026-06-10T08:00:00.000Z', '2026-06-10T08:00:00.001Z', true],
    ['2026-06-10T08:00:00+00:00', '2026-06-10T07:59:59.999Z', false],
    ['2026-06-10T08:00:00+00:00', '2026-06-10T08:00:00.000Z', true],
    ['2026-06-10T08:00:00+00:00', '2026-06-10T08:00:00.001Z', true],
    ['2026-06-10T08:00:00+00:00', '2026-06-10T08:00:01Z', true],
    ['2026-06-10T08:00:00.12+00:00', '2026-06-10T08:00:00.119Z', false],
    ['2026-06-10T08:00:00.12+00:00', '2026-06-10T08:00:00.120Z', true],
    ['2026-06-10T08:00:00.12+00:00', '2026-06-10T08:00:00.121Z', true],
    ['2026-06-10T08:00:00.001+00:00', '2026-06-10T08:00:00Z', true],
  ])('import op %s, beslist op %s: telt mee = %s', async (geimporteerd, beslist, telt) => {
    mem.importHistory = [importRij(geimporteerd)];
    mem.leave = [verlof('l-1', { decidedAt: beslist })];
    mem.swaps = [ruil('s-1', { decidedAt: beslist })];
    const antwoord = await haal();
    expect(antwoord.lastImport.createdAt).toBe(geimporteerd);
    expect(ids(antwoord.approvedLeave)).toEqual(telt ? ['l-1'] : []);
    expect(ids(antwoord.approvedSwaps)).toEqual(telt ? ['s-1'] : []);
    if (telt) expect([antwoord.approvedLeave[0].decidedAt, antwoord.approvedSwaps[0].decidedAt]).toEqual([beslist, beslist]);
  });
});

describe('wijzigingen sinds de laatste import: wat meetelt', () => {
  it('van verlof alleen wat goedgekeurd is na de import, met ziekte erbij, in de volgorde van de opslag', async () => {
    mem.leave = [
      verlof('l-2', dooreen(2)),
      verlof('voor', { decidedAt: NET_VOOR }),
      verlof('gelijk', { decidedAt: IMPORT }),
      verlof('zonder-moment', { decidedAt: undefined }),
      verlof('leeg-moment', { decidedAt: null }),
      verlof('in-behandeling', { status: 'pending' }),
      verlof('afgewezen', { status: 'rejected', beslisReden: 'te druk' }),
      verlof('ingetrokken', { status: 'cancelled' }),
      verlof('l-1', { ...dooreen(1), type: 'ziekte' }),
      verlof('l-3', { ...dooreen(3), type: 'klein_verlet' }),
    ];
    const { approvedLeave, approvedSwaps } = await haal();
    expect(approvedLeave.map((l) => [l.id, l.type])).toEqual([['l-2', 'betaald_verlof'], ['l-1', 'ziekte'], ['l-3', 'klein_verlet']]);
    expect(approvedSwaps).toEqual([]);
  });

  it('van dienstruilen alleen wat goedgekeurd is na de import, in de volgorde van de opslag: een afgehandelde ruil staat er niet bij', async () => {
    mem.swaps = [
      ruil('s-2', dooreen(2)),
      ruil('voor', { decidedAt: NET_VOOR }),
      ruil('gelijk', { decidedAt: IMPORT }),
      ruil('zonder-moment', { decidedAt: undefined }),
      ruil('leeg-moment', { decidedAt: null }),
      ...['pending', 'accepted', 'rejected', 'completed', 'cancelled'].map((status) => ruil(status, { status })),
      ruil('s-1', { ...dooreen(1), swapType: 'overname' }),
      ruil('s-3', dooreen(3)),
    ];
    const { approvedLeave, approvedSwaps } = await haal();
    expect(approvedSwaps.map((s) => [s.id, s.swapType])).toEqual([['s-2', 'ruil'], ['s-1', 'overname'], ['s-3', 'ruil']]);
    expect(approvedLeave).toEqual([]);
  });

  it('laat geen enkele rij vallen, ook niet bij honderden, van lang voorbij tot ver vooruit', async () => {
    // Telkens één dag, om de twee dagen van 1 januari 2026 tot 22 augustus 2027, om de beurt van een andere chauffeur.
    // Er komt elk uur een beslissing bij, ook voorbij de klok van het harnas: een computer kan voorlopen.
    const rijen = Array.from({ length: 300 }, (_, i) => {
      const dag = new Date(Date.UTC(2026, 0, 1 + 2 * i)).toISOString().slice(0, 10);
      const wie = `${3 + (i % 2)}`;
      return { userId: wie, requesterId: wie, startDate: dag, endDate: dag, shiftDate: dag, returnDate: dag, decidedAt: new Date(Date.parse(IMPORT) + (i + 1) * 3_600_000).toISOString() };
    });
    mem.leave = rijen.map((rij, i) => verlof(`l-${i}`, rij));
    mem.swaps = rijen.map((rij, i) => ruil(`s-${i}`, rij));
    const { approvedLeave, approvedSwaps } = await haal();
    expect([ids(approvedLeave), ids(approvedSwaps)]).toEqual([ids(mem.leave), ids(mem.swaps)]);
  });

  it('een oude ruil zonder soort, of met een onbekende, is een gewone ruil, en een hoofdletter of spatie doet er niet toe', async () => {
    mem.swaps = [undefined, null, '', 'iets anders', 'ruil', 'overname', ' Overname '].map((swapType, i) => ruil(`s-${i}`, { swapType }));
    expect((await haal()).approvedSwaps.map((s) => s.swapType)).toEqual(['ruil', 'ruil', 'ruil', 'ruil', 'ruil', 'overname', 'overname']);
  });
});

describe('wijzigingen sinds de laatste import: de namen', () => {
  beforeEach(() => {
    mem.users = [...mem.users, { id: '6', name: '', email: 'leeg@voorbeeld.test', role: 'chauffeur', isActive: true }, { id: 7, name: 'Chauffeur C', email: 'c@voorbeeld.test', role: 'chauffeur', isActive: false }];
  });

  it.each([
    ['een gewone chauffeur', '3', 'Chauffeur A'],
    ['iemand van de planning', '2', 'Pieter Planner'],
    ['iemand die uit dienst is, met een nummer als getal in de lijst', '7', 'Chauffeur C'],
    ['een nummer als getal in de aanvraag', 3, 'Chauffeur A'],
    ['iemand die niet meer bestaat', '99', 'Onbekend (99)'],
    ['iemand zonder naam', '6', 'Onbekend (6)'],
    ['niemand', null, null],
    ['een leeg nummer', '', null],
  ])('%s', async (_wie, id, naam) => {
    mem.leave = [verlof('l-1', { userId: id })];
    mem.swaps = [ruil('s-1', { requesterId: id, targetDriverId: '4' }), ruil('s-2', { requesterId: '4', targetDriverId: id })];
    const { approvedLeave, approvedSwaps } = await haal();
    // Het nummer zelf gaat mee zoals het bewaard is.
    expect(approvedLeave.map((l) => [l.userId, l.userName])).toEqual([[id, naam]]);
    expect(approvedSwaps.map((s) => [s.requesterId, s.requesterName, s.targetDriverId, s.targetName])).toEqual([[id, naam, '4', 'Chauffeur B'], ['4', 'Chauffeur B', id, naam]]);
  });

  it('staat een nummer twee keer in de lijst, dan telt de eerste naam', async () => {
    mem.users = [...mem.users, { id: '3', name: 'Dubbel Nummer', email: 'dubbel@voorbeeld.test', role: 'chauffeur', isActive: true }];
    mem.leave = [verlof('l-1')];
    expect((await haal()).approvedLeave[0].userName).toBe('Chauffeur A');
  });

  it('een ruil zonder collega heeft geen nummer van een collega, en als naam niets', async () => {
    mem.swaps = [ruil('s-1', { targetDriverId: undefined })];
    const [s] = (await haal()).approvedSwaps;
    expect(s).toEqual({ id: 's-1', requesterId: '3', requesterName: 'Chauffeur A', targetName: null, shiftId: 'dienst-s-1', decidedAt: NET_NA, swapType: 'ruil' });
  });
});

describe('wijzigingen sinds de laatste import: als een lezing mislukt', () => {
  it.each(LEZERS)('%s mislukt: een 500 met een gewone zin, en twee regels in het logboek', async (functie) => {
    mem.leave = [verlof('l-1')];
    mem.swaps = [ruil('s-1')];
    await haal();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    spionnen.push(log);
    const met = new Error(`proef ${functie}`);
    const verloop = await volgOpslag({ functie, met });
    const res = await ruw('tok-planner');
    expect(res.status).toBe(500);
    expect(res.tekst).toBe(JSON.stringify({ error: FOUT }));
    expect(log.mock.calls).toEqual([['Changes-since-import error:', met], [FOUT, met]]);
    // Zonder de importgeschiedenis begint er geen andere lezing. De drie erna beginnen samen.
    expect(verloop.filter((regel) => regel.startsWith('begin '))).toEqual((functie === LEZERS[0] ? LEZERS.slice(0, 1) : LEZERS).map((lezer) => `begin ${lezer}`));
  });

  it.each(LEZERS)('%s geeft niets terug: ook een 500, nooit een antwoord zonder wijzigingen', async (functie) => {
    mem.leave = [verlof('l-1')];
    mem.swaps = [ruil('s-1')];
    await haal();
    spionnen.push(vi.spyOn(console, 'error').mockImplementation(() => {}), vi.spyOn(await opslag(), functie).mockResolvedValue(undefined));
    const res = await ruw('tok-planner');
    expect([res.status, res.tekst]).toEqual([500, JSON.stringify({ error: FOUT })]);
  });
});
