// @vitest-environment node
import { api, KLOK_ISO, mem, tik } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PAD = '/api/planning-matrix/restore';
const terug = (historyId: string | number) => api('POST', PAD, { token: 'tok-admin', body: { historyId } });
const HERSTEL = 'Planning teruggezet naar herstelpunt';
const MISLUKT = 'Terugzetten is mislukt. Controleer de maandplanning en probeer opnieuw.';
const GEEN_PERIODE = 'Van deze import is niet goed bewaard welke dagen ze verving. Terugzetten kan daarom niet, er is niets gewijzigd.';
const NUMMER = 'Geef de import mee waarvan je het herstelpunt wilt terugzetten (historyId).';

const bord = [
  { id: 'm1', source_date: '2026-10-28', day_type: '22', assignments: { 'Chauffeur A': '10' }, raw_row: 'oud' },
  { id: 'm2', source_date: '2026-11-02', day_type: '21', assignments: { 'Chauffeur B': '11' }, raw_row: '' },
  { id: 'm3', source_date: '2026-12-01', day_type: '22', assignments: { 'Chauffeur A': 'vrij' }, raw_row: '' },
];
/** Een dienst zoals de opbouw hem uit de matrix en het dienstoverzicht haalt. `houder` is wie hem na een ruil rijdt. */
const UREN: Record<string, [string, string]> = {
  10: ['06:00', '14:00'], 11: ['07:00', '15:00'], 12: ['08:00', '16:00'], 13: ['09:00', '17:00'], 14: ['10:00', '18:00'], 15: ['11:00', '19:00'],
};
const dienst = (date: string, kolom: string, line: string, houder = kolom) => ({
  id: `${date}-${kolom}-${line}-1`, date, startTime: UREN[line][0], endTime: UREN[line][1], line, busNumber: '', loopnr: '', driverId: houder,
});
const rooster = [dienst('2026-10-28', '3', '10'), dienst('2026-11-02', '4', '11')];
const punt = () => structuredClone({ createdAt: '2026-01-03T08:00:00Z', matrixRows: bord, planning: rooster });
const opDag = (dag: string) => (a: any, b: any) => String(a[dag]).localeCompare(String(b[dag])) || String(a.id).localeCompare(String(b.id));
/** Matrix en planning, op dag gesorteerd: het vervangen van een periode zet de nieuwe rijen achteraan. */
const planning = () => structuredClone({
  matrixRows: [...mem.planningMatrix].sort(opDag('source_date')), planning: [...mem.planning].sort(opDag('date')),
});
/** Alleen de dagen van `van` tot en met `tot`, of juist al de andere. */
const deel = (stand: ReturnType<typeof planning>, van: string, tot: string, erbuiten = false) => ({
  matrixRows: stand.matrixRows.filter(r => (r.source_date >= van && r.source_date <= tot) !== erbuiten),
  planning: stand.planning.filter(r => (r.date >= van && r.date <= tot) !== erbuiten),
});
const overigeGegevens = () => structuredClone({
  historie: mem.importHistory, kopieën: mem.snapshots, ruilen: mem.swaps, verlof: mem.leave,
  diensten: mem.services, versies: mem.dienstregelingen, codes: mem.planningCodes,
  notities: mem.planningNotes, gebruikers: mem.users, instellingen: mem.appSettings,
  seintjes: mem.pushesSent, meldingen: mem.meldingen, mails: mem.emailsSent,
});
const stand = () => ({ ...planning(), ...overigeGegevens(), activiteiten: structuredClone(mem.activity) });
const regel = (moment: string, periode = '02/11/2026', dagen = 1, regels = 1, rest = '') => ({
  domain: 'planning', action: HERSTEL, actorName: 'Annelies Admin', actorRole: 'admin',
  message: `Stand van vóór de import van ${moment} teruggezet voor ${periode}, de andere dagen zijn niet gewijzigd: ${dagen} matrixdagen, ${regels} roosterregels, 0 goedgekeurde ruil(en) opnieuw doorgevoerd.${rest}`,
});

beforeEach(() => {
  // De aanmelding hoeft geen profiel meer aan een account te koppelen.
  for (const [i, token] of ['admin', 'planner', 'a', 'b'].entries()) mem.users[i].authId = 'auth-tok-' + token;
  mem.periodeImportGetrouw = true;
  mem.leave.push({ id: 'ziek', userId: '4', startDate: '2026-10-29', endDate: '2026-10-30', type: 'ziekte', status: 'approved' });
  mem.planningNotes = [{ driverId: '3', date: '2026-11-02', note: 'Andere halte' }];
  mem.planningCodes = [{ code: 'vrij', category: 'absence', isDayOff: true }];
});
afterEach(() => { vi.restoreAllMocks(); });

// 46328 is 2 november 2026. De drie bestanden vervangen dezelfde dag, telkens met een andere dienst.
async function leesIn(code: string) {
  const x = await import('xlsx');
  const boek = x.utils.book_new();
  x.utils.book_append_sheet(boek, x.utils.aoa_to_sheet([
    ['datum', 'dagtype', 'Chauffeur A', 'Chauffeur B', 'aantal'],
    [46328, '', code, '', 1],
  ]), 'praktijk');
  const xlsxBase64 = (x.write(boek, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
  const r = await api('POST', '/api/planning-matrix/import', {
    token: 'tok-planner', body: { filename: code + '.xlsx', xlsxBase64, periode: { van: '2026-11-02', tot: '2026-11-02' } },
  });
  expect([r.status, r.json.success]).toEqual([200, true]);
  expect(mem.planning.find(d => d.date === '2026-11-02')).toMatchObject({ driverId: '3', line: code });
  tik();
}

describe('De stand van vóór de gekozen import', () => {
  it.each([
    ['oudste', '1781517600000', 0, '15/06/2026, 12:00 (12.xlsx)'],
    ['middelste', '1781517601000', 1, '15/06/2026, 12:00 (13.xlsx)'],
    ['jongste', '1781517602000', 2, '15/06/2026, 12:00 (14.xlsx)'],
  ] as const)('zet de %s van drie imports terug, en alleen de ingevoerde dag', async (_, id, index, moment) => {
    mem.planningMatrix = structuredClone(bord);
    mem.planning = structuredClone(rooster);
    const standen = [];
    for (const code of ['12', '13', '14']) {
      standen.push(planning());
      await leesIn(code);
    }
    expect(mem.importHistory.map(h => h.id)).toEqual(['1781517602000', '1781517601000', '1781517600000']);
    // Latere wijzigingen in oktober en december blijven staan, tot op de letter.
    mem.planningMatrix = [
      { ...bord[0], day_type: '23', assignments: { 'Chauffeur A': '13' } },
      { ...bord[2], assignments: { 'Chauffeur B': '15' } },
      ...mem.planningMatrix.filter(r => r.source_date === '2026-11-02'),
    ];
    mem.planning = [
      { ...rooster[0], id: 'los', line: '13' }, dienst('2026-12-01', '4', '15'), ...mem.planning.filter(r => r.date === '2026-11-02'),
    ];
    const voor = planning();
    const overig = overigeGegevens();
    const log = structuredClone(mem.activity);
    const r = await terug(id);
    expect([r.status, r.json]).toEqual([200, { success: true, matrixDagen: 1, roosterregels: 1 }]);
    expect(deel(planning(), '2026-11-02', '2026-11-02')).toEqual(deel(standen[index], '2026-11-02', '2026-11-02'));
    expect(deel(planning(), '2026-11-02', '2026-11-02', true)).toEqual(deel(voor, '2026-11-02', '2026-11-02', true));
    expect(overigeGegevens()).toEqual(overig);
    expect(mem.activity).toEqual([...log, expect.objectContaining(regel(moment))]);
  });

  it('kan hetzelfde punt tweemaal terugzetten en daarna een nieuwe import met een eigen herstelpunt doen', async () => {
    mem.planningMatrix = structuredClone(bord);
    mem.planning = structuredClone(rooster);
    await leesIn('12');
    const overig = overigeGegevens();
    for (let i = 0; i < 2; i++) {
      const r = await terug('1781517600000');
      expect([r.status, r.json]).toEqual([200, { success: true, matrixDagen: 1, roosterregels: 1 }]);
      expect(planning()).toEqual({ matrixRows: bord, planning: rooster });
      expect(overigeGegevens()).toEqual(overig);
      expect(mem.activity.filter(a => a.action === HERSTEL)).toHaveLength(i + 1);
      tik();
    }
    await leesIn('15');
    expect(mem.importHistory).toEqual([
      expect.objectContaining({ id: '1781517603000', filename: '15.xlsx', snapshotPath: 'snapshots/snap-2.json' }),
      ...overig.historie,
    ]);
    const { 'snapshots/snap-2.json': nieuw, ...eerder } = mem.snapshots;
    expect(eerder).toEqual(overig.kopieën);
    expect({ ...nieuw, matrixRows: [...nieuw.matrixRows].sort(opDag('source_date')) }).toEqual({ createdAt: '2026-06-15T10:00:03.000Z', matrixRows: bord, planning: rooster });
  });
});

// Bij elke weigering is er ook een ander, bruikbaar herstelpunt.
describe('De keuze, de toegang en het logboek', () => {
  beforeEach(() => {
    mem.importHistory = [
      { id: '801', createdAt: KLOK_ISO, filename: 'later.xlsx', snapshotPath: 'ander', periodStart: '2026-12-01', periodEnd: '2026-12-01' },
      { id: '723', createdAt: '2026-07-14T22:30:00Z', filename: 'zomer.xlsx', snapshotPath: 'gekozen', periodStart: '2026-10-28', periodEnd: '2026-12-01' },
    ];
    mem.snapshots = { gekozen: punt(), ander: { ...punt(), matrixRows: [bord[2]], planning: [] } };
  });

  it.each([
    ['  723  ', '2026-07-14T22:30:00Z', 'zomer.xlsx', '15/07/2026, 00:30 (zomer.xlsx)'],
    [723, '2026-01-21T17:15:00Z', null, '21/01/2026, 18:15'],
    ['723', '2026-12-24T23:15:00Z', 'winter.xlsx', '25/12/2026, 00:15 (winter.xlsx)'],
  ] as const)('kiest nummer %s en vermeldt het Belgische importmoment %s', async (id, createdAt, filename, tekst) => {
    Object.assign(mem.importHistory[1], { createdAt, filename });
    const ervoor = overigeGegevens();
    const opslag = await import('../../api/_lib/storage.js');
    const lees = vi.spyOn(opslag, 'getImportSnapshot');
    // De dagen in juli horen niet bij die import en blijven staan.
    const juli = planning();
    const r = await terug(id);
    expect([r.status, r.json]).toEqual([200, { success: true, matrixDagen: 3, roosterregels: 2 }]);
    expect(lees).toHaveBeenCalledExactlyOnceWith('gekozen');
    expect(planning()).toEqual({ matrixRows: [...juli.matrixRows, ...bord], planning: [...juli.planning, ...rooster] });
    expect(mem.activity).toEqual([expect.objectContaining(regel(tekst, '28/10/2026 t/m 01/12/2026', 3, 2))]);
    expect(overigeGegevens()).toEqual(ervoor);
  });

  it('kan een gevuld bord zonder ritten terugzetten', async () => {
    mem.snapshots.gekozen.planning = [];
    const ervoor = overigeGegevens();
    const juli = planning();
    const r = await terug('723');
    expect([r.status, r.json]).toEqual([200, { success: true, matrixDagen: 3, roosterregels: 0 }]);
    expect(planning()).toEqual({ matrixRows: [...juli.matrixRows, ...bord], planning: juli.planning });
    expect(mem.activity).toEqual([expect.objectContaining(regel('15/07/2026, 00:30 (zomer.xlsx)', '28/10/2026 t/m 01/12/2026', 3, 0))]);
    expect(overigeGegevens()).toEqual(ervoor);
  });

  it.each([
    [undefined, 401, 'Niet aangemeld.'],
    ['tok-a', 403, 'Onvoldoende rechten.'],
    ['tok-tech', 403, 'Onvoldoende rechten.'],
    ['tok-planner', 403, 'Onvoldoende rechten.'],
  ] as const)('weigert %s nog vóór het lezen van de historiek', async (token, status, error) => {
    mem.users.push({ id: '5', name: 'Technieker T', authId: 'auth-tok-tech', email: 'tech@vhb.be', role: 'technieker', isActive: true });
    mem.devices.push({ userId: '5', deviceToken: 'dev-ok', status: 'approved' });
    const opslag = await import('../../api/_lib/storage.js');
    const lezingen = [vi.spyOn(opslag, 'getPlanningMatrixHistory'), vi.spyOn(opslag, 'getImportSnapshot'),
      vi.spyOn(opslag, 'getPlanningMatrixRows'), vi.spyOn(opslag, 'getPlanningData')];
    const voor = stand();
    const r = await api('POST', PAD, { token, body: { historyId: '723' } });
    expect([r.status, r.json]).toEqual([status, { error }]);
    for (const lees of lezingen) expect(lees).not.toHaveBeenCalled();
    expect(stand()).toEqual(voor);
  });

  it.each([
    ['onbekend', { historyId: '724' }, 404, 'Deze import staat niet (meer) in de historiek.', 1, 0],
    ['ontbrekend', {}, 400, NUMMER, 0, 0],
    ['leeg', { historyId: '' }, 400, NUMMER, 0, 0],
    ['spaties', { historyId: '   ' }, 400, NUMMER, 0, 0],
    ['geen pad', { historyId: '723' }, 400, 'Voor deze import bestaat geen herstelpunt, die worden pas sinds eind augustus aangemaakt.', 1, 0],
    ['verdwenen', { historyId: '723' }, 404, 'Het herstelpunt is niet meer beschikbaar (alleen de laatste vijf blijven bewaard).', 1, 1],
    ['leeg bord', { historyId: '723' }, 400, 'Dit herstelpunt is leeg (stand van vóór de allereerste import), er valt niets terug te zetten.', 1, 1],
    ['geen periode', { historyId: '723' }, 409, GEEN_PERIODE, 1, 0],
    ['geen einde', { historyId: '723' }, 409, GEEN_PERIODE, 1, 0],
    ['geen dag die bestaat', { historyId: '723' }, 409, GEEN_PERIODE, 1, 0],
    ['begin na het einde', { historyId: '723' }, 409, GEEN_PERIODE, 1, 0],
    ['meer dagen dan de periode telt', { historyId: '723' }, 409, GEEN_PERIODE, 1, 0],
  ] as const)('laat alles staan bij %s', async (geval, body, status, error, historiek, kopieën) => {
    if (geval === 'geen pad') mem.importHistory[1].snapshotPath = null;
    if (geval === 'verdwenen') delete mem.snapshots.gekozen;
    if (geval === 'leeg bord') mem.snapshots.gekozen.matrixRows = [];
    if (geval === 'geen periode') Object.assign(mem.importHistory[1], { periodStart: null, periodEnd: null });
    if (geval === 'geen einde') delete mem.importHistory[1].periodEnd;
    if (geval === 'geen dag die bestaat') mem.importHistory[1].periodEnd = '2026-11-31';
    if (geval === 'begin na het einde') mem.importHistory[1].periodStart = '2026-12-02';
    // 28 oktober tot en met 1 december zijn 35 dagen.
    if (geval === 'meer dagen dan de periode telt') mem.importHistory[1].importedDays = 36;
    const voor = stand();
    const opslag = await import('../../api/_lib/storage.js');
    const lees = vi.spyOn(opslag, 'getPlanningMatrixHistory');
    const haal = vi.spyOn(opslag, 'getImportSnapshot');
    const schrijf = vi.spyOn(opslag, 'replacePlanningAndMatrix');
    const r = await api('POST', PAD, { token: 'tok-admin', body });
    expect([r.status, r.json]).toEqual([status, { error }]);
    expect(lees).toHaveBeenCalledTimes(historiek);
    expect(haal).toHaveBeenCalledTimes(kopieën);
    expect(schrijf).not.toHaveBeenCalled();
    expect(stand()).toEqual(voor);
  });

  it.each(['getPlanningMatrixHistory', 'getImportSnapshot', 'getPlanningVersion', 'laadOpbouwBron', 'getLeaveData', 'getSwapsData', 'replacePlanningAndMatrix', 'logActivity'] as const)(
    'storing bij %s, wat de beheerder hoort en wat er al is bewaard', async stap => {
      const opslag = await import('../../api/_lib/storage.js');
      const fout = new Error('proef');
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      mem.planningMatrix = [{ ...bord[1], assignments: { 'Chauffeur A': '15' } }];
      mem.planning = [dienst('2026-11-02', '3', '15')];
      const voor = stand();
      vi.spyOn(opslag, stap).mockRejectedValueOnce(fout);
      const r = await terug('723');
      expect([r.status, r.json]).toEqual([500, { error: MISLUKT }]);
      expect(log).toHaveBeenCalledWith('Herstelpunt terugzetten mislukt:', fout);
      expect(stand()).toEqual(stap === 'logActivity' ? { ...voor, matrixRows: bord, planning: rooster } : voor);
    });
});

// Drie maanden planning, waarvan november wordt ingelezen. Verzonnen namen en dagen; op de vaste
// klok (15 juni 2026) ligt alles in de toekomst.
describe('Alleen de dagen van die import', () => {
  const C = 'Chauffeur C';
  const OKT = '2026-10-30';
  const [NOV1, NOV2, NOV3] = ['2026-11-02', '2026-11-03', '2026-11-04'];
  const DEC = '2026-12-01';
  const rij = (dag: string, a: string, b: string, c: string) => ({
    id: `${dag}-1`, source_date: dag, day_type: '22', raw_row: 'oud', assignments: { 'Chauffeur A': a, 'Chauffeur B': b, [C]: c },
  });
  const OUD = {
    matrixRows: [rij(OKT, '10', 'vrij', 'vrij'), rij(NOV1, '12', 'vrij', 'EEK1'), rij(NOV2, 'vrij', '14', 'vrij'), rij(NOV3, '13', 'vrij', 'vrij'), rij(DEC, 'vrij', '15', 'vrij')],
    planning: [dienst(OKT, '3', '10'), dienst(NOV1, '3', '12'), dienst(NOV2, '4', '14'), dienst(NOV3, '3', '13'), dienst(DEC, '4', '15')],
  };
  const zet = ({ matrixRows, planning: rijen }: { matrixRows: any[]; planning: any[] }) => {
    mem.planningMatrix = structuredClone(matrixRows);
    mem.planning = structuredClone(rijen);
  };
  /** Leest een Excel in met de echte weg. Per dag de codes van A, B en C. */
  const importeer = async (naam: string, dagen: Record<string, [string, string, string]>) => {
    const x = await import('xlsx');
    const boek = x.utils.book_new();
    const datums = Object.keys(dagen).sort();
    x.utils.book_append_sheet(boek, x.utils.aoa_to_sheet([
      ['datum', 'dagtype', 'Chauffeur A', 'Chauffeur B', C, 'aantal'],
      ...datums.map(d => [Date.parse(d) / 86_400_000 + 25569, '', ...dagen[d], 0]),
    ]), 'praktijk');
    const xlsxBase64 = (x.write(boek, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
    const r = await api('POST', '/api/planning-matrix/import', {
      token: 'tok-planner', body: { filename: `${naam}.xlsx`, xlsxBase64, periode: { van: datums[0], tot: datums[datums.length - 1] } },
    });
    expect([r.status, r.json.error]).toEqual([200, undefined]);
    tik();
    return mem.importHistory[0].id as string;
  };
  const NIEUW = { [NOV1]: ['vrij', '15', 'vrij'], [NOV2]: ['11', 'vrij', 'vrij'], [NOV3]: ['vrij', 'vrij', '10'] } as Record<string, [string, string, string]>;
  const november = (s = planning()) => deel(s, '2026-11-01', '2026-11-30');
  const elders = (s = planning()) => deel(s, '2026-11-01', '2026-11-30', true);
  const wijsToe = async (date: string, serviceNumber: string, driverId: string) => {
    const r = await api('POST', '/api/planning/assign-service', { token: 'tok-planner', body: { date, serviceNumber, driverId } });
    expect([r.status, r.json.error]).toEqual([200, undefined]);
  };
  const ruil = (velden: Record<string, unknown>) => ({
    id: 'r-1', shiftId: '', requesterId: '3', targetDriverId: '4', swapType: 'overname', status: 'approved', reason: '',
    shiftDate: NOV1, shiftLine: '12', createdAt: '2026-06-15T10:00:00Z', decidedAt: '2026-06-15T10:00:00Z', ...velden,
  });
  const vrij = (userId: string, dag: string) => ({ id: `v-${userId}`, userId, startDate: dag, endDate: dag, type: 'betaald_verlof', status: 'approved' });
  const logregel = () => String(mem.activity.filter(a => a.action === HERSTEL).at(-1)?.message ?? '');
  /** Een weigering: de tekst, en er is niets gewijzigd, gelogd of verstuurd. De app toont hoogstens 240 tekens. */
  const geweigerd = async (id: string, status: number, error: string) => {
    const voor = stand();
    const r = await terug(id);
    expect([r.status, r.json.error]).toEqual([status, error]);
    expect(error.length).toBeLessThanOrEqual(240);
    expect(stand()).toEqual(voor);
  };

  beforeEach(() => {
    mem.users.push({ id: '7', name: C, email: 'c@vhb.be', role: 'chauffeur', isActive: true });
    mem.planningCodes.push({ code: 'EEK1', category: 'service', countsAsShift: true, isDayOff: false });
    mem.leave = []; mem.swaps = [];
    zet(OUD);
  });

  it('november is weer zoals voor de import, oktober en december blijven tot op de letter', async () => {
    const id = await importeer('november', NIEUW);
    expect(november()).not.toEqual(november(OUD));
    // Na de import krijgt in elke maand iemand een open dienst.
    await wijsToe(OKT, '13', '7');
    await wijsToe(NOV2, '13', '7');
    await wijsToe(DEC, '13', '7');
    const voor = planning();
    expect(voor.planning).toHaveLength(4 + 4);

    const r = await terug(id);
    expect([r.status, r.json]).toEqual([200, { success: true, matrixDagen: 3, roosterregels: 3 }]);
    expect(november()).toEqual(november(OUD));
    expect(elders()).toEqual(elders(voor));
    // De toewijzing in november is weg, die in oktober en december staan er nog.
    expect(mem.planning.filter(d => d.line === '13' && d.driverId === '7').map(d => d.date).sort()).toEqual([OKT, DEC]);
    expect(logregel()).toContain('teruggezet voor 02/11/2026 t/m 04/11/2026, de andere dagen zijn niet gewijzigd: 3 matrixdagen, 3 roosterregels');
  });

  it('een dienst die al voor de import toegewezen was, komt terug', async () => {
    await wijsToe(NOV2, '13', '7');
    const ervoor = planning();
    const id = await importeer('november', NIEUW);
    expect(mem.planning.some(d => d.date === NOV2 && d.line === '13')).toBe(false);
    expect((await terug(id)).status).toBe(200);
    expect(planning()).toEqual(ervoor);
    expect(mem.planning).toContainEqual(dienst(NOV2, '7', '13'));
  });

  it('een maand die nog leeg was, wordt weer leeg, zonder lege dagen op het bord', async () => {
    zet({ matrixRows: elders(OUD).matrixRows, planning: elders(OUD).planning });
    const ervoor = planning();
    const id = await importeer('november', NIEUW);
    const r = await terug(id);
    expect([r.status, r.json]).toEqual([200, { success: true, matrixDagen: 0, roosterregels: 0 }]);
    expect(planning()).toEqual(ervoor);
  });

  it('was alleen de eerste of de laatste dag nog leeg, dan worden die ook weer leeg', async () => {
    zet({ matrixRows: OUD.matrixRows.filter(r => r.source_date !== NOV1 && r.source_date !== NOV3), planning: OUD.planning.filter(r => r.date !== NOV1 && r.date !== NOV3) });
    const ervoor = planning();
    const id = await importeer('november', NIEUW);
    expect((await terug(id)).json).toEqual({ success: true, matrixDagen: 1, roosterregels: 1 });
    expect(planning()).toEqual(ervoor);
  });

  it('was de planning van die dagen gewist en het bord niet, dan blijft dat zo', async () => {
    zet({ matrixRows: OUD.matrixRows, planning: elders(OUD).planning });
    const ervoor = planning();
    const id = await importeer('november', NIEUW);
    expect((await terug(id)).json).toEqual({ success: true, matrixDagen: 3, roosterregels: 0 });
    expect(planning()).toEqual(ervoor);
  });

  it('was de planning toen maar op één dag gewist, dan blijft alleen die dag leeg', async () => {
    zet({ matrixRows: OUD.matrixRows, planning: OUD.planning.filter(d => d.date !== NOV2) });
    const ervoor = planning();
    const id = await importeer('november', NIEUW);
    expect((await terug(id)).json).toEqual({ success: true, matrixDagen: 3, roosterregels: 2 });
    expect(planning()).toEqual(ervoor);
  });

  it('leest een collega dezelfde dagen in terwijl het venster openstaat, dan gaat er niets terug', async () => {
    const id = await importeer('november', NIEUW);
    const uitleg = async () => ((await api('GET', '/api/planning-matrix/history', { token: 'tok-admin' })).json as any[]).find(h => h.id === id).terugzetUitleg;
    const bevestig = (gelezen: string) => api('POST', PAD, { token: 'tok-admin', body: { historyId: id, uitleg: gelezen } });
    const gelezen = await uitleg();
    // Een import over andere dagen verandert niets aan wat het venster zei.
    await importeer('december', { [DEC]: ['11', 'vrij', 'vrij'] });
    expect(await uitleg()).toBe(gelezen);
    await importeer('collega', { [NOV2]: ['vrij', 'vrij', '12'] });
    const voor = stand();
    const r = await bevestig(gelezen);
    expect([r.status, r.json]).toEqual([409, { error: 'De lijst met imports is intussen gewijzigd, de uitleg die je las klopt niet meer. Er is niets gewijzigd. Vernieuw de pagina en probeer opnieuw.' }]);
    expect(stand()).toEqual(voor);
    expect((await bevestig(await uitleg())).status).toBe(200);
    expect(november()).toEqual(november(OUD));
  });

  it('twee imports over dezelfde dagen: de eerste terugzetten haalt ook de tweede weg, de tweede terugzetten alleen zichzelf', async () => {
    const eerste = await importeer('eerste', NIEUW);
    const tussen = planning();
    // De tweede loopt door tot in december.
    const tweede = await importeer('tweede', { [NOV2]: ['vrij', 'vrij', '12'], [NOV3]: ['12', 'vrij', 'vrij'], [DEC]: ['11', 'vrij', 'vrij'] });
    const erna = planning();
    expect((await terug(tweede)).status).toBe(200);
    expect(planning()).toEqual(tussen);

    zet(erna);
    expect((await terug(eerste)).status).toBe(200);
    expect(november()).toEqual(november(OUD));
    // December kwam uit de tweede import en hoort niet bij de eerste.
    expect(elders()).toEqual(elders(erna));
    expect(mem.planning).toContainEqual(dienst(DEC, '3', '11'));
  });

  it('een ruil van na de import blijft gelden, ook als hij over de rand van de periode gaat', async () => {
    const id = await importeer('november', { ...NIEUW, [NOV1]: ['12', 'vrij', 'vrij'] });
    // A geeft 12 op 2 november aan B, en krijgt 15 op 1 december.
    mem.swaps = [ruil({ swapType: 'ruil', returnDate: DEC, returnCode: '15' })];
    mem.planning = mem.planning.map(d => (d.date === NOV1 ? { ...d, driverId: '4' } : d.date === DEC ? { ...d, driverId: '3' } : d));
    const voor = planning();
    expect((await terug(id)).json).toEqual({ success: true, matrixDagen: 3, roosterregels: 3 });
    expect(mem.planning.filter(d => d.date === NOV1)).toEqual([dienst(NOV1, '3', '12', '4')]);
    expect(elders()).toEqual(elders(voor));
    expect(elders().planning).toContainEqual(dienst(DEC, '4', '15', '3'));
    expect(logregel()).toContain('1 goedgekeurde ruil(en) opnieuw doorgevoerd.');
  });

  it('een ruil van voor de import die intussen geannuleerd is, komt niet terug', async () => {
    mem.swaps = [ruil({})];
    mem.planning = mem.planning.map(d => (d.date === NOV1 ? { ...d, driverId: '4' } : d));
    const id = await importeer('november', NIEUW);
    expect(mem.snapshots[mem.importHistory[0].snapshotPath!].planning).toContainEqual(dienst(NOV1, '3', '12', '4'));
    mem.swaps = [ruil({ status: 'cancelled' })];
    expect((await terug(id)).status).toBe(200);
    expect(november()).toEqual(november(OUD));
  });

  it('zou iemand door een ruil twee diensten krijgen, dan gebeurt er niets', async () => {
    const id = await importeer('november', NIEUW);
    // In de nieuwe Excel reed B 15 op 2 november en gaf die aan A. In de oude stand rijdt A daar 12, en is 15 van niemand.
    mem.swaps = [ruil({ id: 'r-2', shiftDate: NOV2, shiftLine: '14', requesterId: '4', targetDriverId: '3' }), ruil({ id: 'r-3', shiftDate: NOV3, shiftLine: '13', requesterId: '3', targetDriverId: '7' })];
    mem.snapshots[mem.importHistory[0].snapshotPath!].matrixRows[2].assignments = { 'Chauffeur A': '10', 'Chauffeur B': '14', [C]: 'vrij' };
    mem.snapshots[mem.importHistory[0].snapshotPath!].matrixRows[3].assignments = { 'Chauffeur A': '13', 'Chauffeur B': 'vrij', [C]: '11' };
    await geweigerd(id, 400, 'Chauffeur A krijgt op 03/11/2026 meerdere diensten (10, 14). Er is nog 1 ander geval. Er is niets gewijzigd. Kijk de ruilen van die dag na en probeer opnieuw.');
  });

  it('een code die niet meer bestaat houdt het terugzetten tegen, met wie, wanneer en welke', async () => {
    const id = await importeer('november', NIEUW);
    mem.services = mem.services.filter((d: any) => d.serviceNumber !== '14');
    mem.planningCodes = mem.planningCodes.filter((c: any) => c.code !== 'EEK1');
    await geweigerd(id, 400, 'Chauffeur C had op 02/11/2026 code EEK1, en die staat niet meer in het dienstoverzicht of bij de planningscodes. Er is nog 1 ander geval. Er is niets gewijzigd. Voeg de code toe en probeer opnieuw.');
  });

  it('een naam die niet meer bij Gebruikers staat ook', async () => {
    const id = await importeer('november', NIEUW);
    mem.users = mem.users.filter((u: any) => u.id !== '7');
    await geweigerd(id, 400, 'Chauffeur C stond op 02/11/2026 in de planning (EEK1), maar die naam staat niet of twee keer bij Gebruikers. Er zijn nog 2 andere gevallen. Er is niets gewijzigd. Pas dat aan en probeer opnieuw.');
  });

  it('goedgekeurd verlof houdt niets tegen, maar het antwoord en het logboek zeggen wie op welke dag', async () => {
    const id = await importeer('november', NIEUW);
    mem.leave = [vrij('3', NOV1), vrij('7', NOV1), { ...vrij('4', NOV2), status: 'pending' }, vrij('4', DEC)];
    const r = await terug(id);
    expect(r.status).toBe(200);
    const wie = 'Chauffeur A op 02/11/2026 (dienst 12); Chauffeur C op 02/11/2026 (dienst EEK1)';
    expect(r.json.letOp).toBe(`Let op. Dienst op een dag met goedgekeurd verlof: ${wie}.`);
    expect(logregel()).toMatch(new RegExp(`Dienst op een dag met goedgekeurd verlof: ${wie.replace(/[()]/g, '\\$&')}\\.$`));
    expect(november()).toEqual(november(OUD));
  });

  it('wie ziek gemeld is en weer een dienst heeft, staat in het antwoord en niet in het logboek', async () => {
    const id = await importeer('november', NIEUW);
    mem.leave = [{ ...vrij('3', NOV1), endDate: NOV3, type: 'ziekte' }];
    expect((await terug(id)).json.letOp).toBe('Let op. Dienst op een dag met een ziekmelding: Chauffeur A op 02/11/2026 (dienst 12); Chauffeur A op 04/11/2026 (dienst 13).');
    expect(logregel()).not.toMatch(/ziek|Chauffeur A/i);
  });

  it('staat dezelfde code door een ruil twee keer bij iemand, dan zeggen het antwoord en het logboek dat', async () => {
    mem.planningCodes.push({ code: 'GAR', category: 'service', countsAsShift: true, isDayOff: false });
    zet({ ...OUD, matrixRows: OUD.matrixRows.map(r => (r.source_date === NOV2 ? { ...r, assignments: { 'Chauffeur A': 'GAR', 'Chauffeur B': '14', [C]: 'GAR' } } : r)) });
    const id = await importeer('november', NIEUW);
    mem.swaps = [ruil({ shiftDate: NOV2, shiftLine: 'GAR', targetDriverId: '7' })];
    const r = await terug(id);
    const zin = 'Dezelfde code twee keer bij één chauffeur door een ruil: GAR op 03/11/2026 (Chauffeur A en Chauffeur C).';
    expect([r.status, r.json.letOp]).toEqual([200, `Let op. ${zin}`]);
    expect(logregel()).toContain(zin);
  });

  it('een ruil die niet meer past wordt genoemd, ook op een dag die leeg wordt', async () => {
    zet({ matrixRows: OUD.matrixRows.filter(r => r.source_date !== NOV2), planning: OUD.planning.filter(r => r.date !== NOV2) });
    const id = await importeer('november', NIEUW);
    // A gaf na de import dienst 11 van 3 november aan C. Die dag was daarvoor leeg.
    mem.swaps = [ruil({ shiftDate: NOV2, shiftLine: '11', targetDriverId: '7' })];
    const r = await terug(id);
    expect(r.status).toBe(200);
    const zin = 'Chauffeur A naar Chauffeur C, dienst 11 op 03/11/2026: komt bij niemand te staan, niet bij Chauffeur C';
    expect(r.json.letOp).toBe(`Let op. Ruil die niet meer past: ${zin}.`);
    expect(logregel()).toContain(zin);
  });

  // De klok staat op 15 juni 2026. B had dienst 11 op 8 juni, en de ruil zegt dat A die aan B gaf.
  describe('een goedgekeurde ruil van vorige week die niet meer past', () => {
    const [MA, DI] = ['2026-06-08', '2026-06-09'];
    const JUNI = { [MA]: ['vrij', 'vrij', '11'], [DI]: ['vrij', '14', 'vrij'] } as typeof NIEUW;
    const NAAM = 'Chauffeur A naar Chauffeur B, dienst 11 op 08/06/2026';
    const vorigeWeek = () => ruil({ shiftDate: MA, shiftLine: '11', createdAt: '2026-06-05T10:00:00Z', decidedAt: '2026-06-05T10:00:00Z' });
    const uitgegaan = () => structuredClone([mem.pushesSent, mem.meldingen, mem.emailsSent]);
    beforeEach(() => {
      zet({ matrixRows: [rij(MA, 'vrij', 'vrij', '11'), rij(DI, 'vrij', '14', 'vrij')], planning: [dienst(MA, '7', '11'), dienst(DI, '4', '14')] });
      mem.swaps = [vorigeWeek()];
    });

    it('noemt Zet terug bij naam, na de ruilen die nog moeten komen, en er vertrekt niets', async () => {
      const id = await importeer('juni', { ...JUNI, ...NIEUW });
      mem.swaps = [vorigeWeek(), ruil({ id: 'r-9', shiftDate: NOV2, shiftLine: '11', targetDriverId: '7' })];
      const voor = uitgegaan();
      const r = await terug(id);
      const komend = 'Chauffeur A naar Chauffeur C, dienst 11 op 03/11/2026: komt bij niemand te staan, niet bij Chauffeur C';
      const voorbij = `${NAAM}: komt bij Chauffeur C te staan, niet bij Chauffeur B`;
      expect([r.status, r.json.letOp]).toEqual([200, `Let op. Ruil die niet meer past: ${komend}; ${voorbij}.`]);
      expect(logregel()).toContain(`(2 niet toepasbaar). Let op, ruilen die de planning nu tegenspreekt: ${komend}; ${voorbij}.`);
      expect(uitgegaan()).toEqual(voor);
    });

    it('blijft bij het voorbeeld, de import en het opnieuw opbouwen alleen een aantal', async () => {
      const TELLING = '0 goedgekeurde ruil(en) opnieuw doorgevoerd (1 niet toepasbaar)';
      const x = await import('xlsx');
      const boek = x.utils.book_new();
      x.utils.book_append_sheet(boek, x.utils.aoa_to_sheet([
        ['datum', 'dagtype', 'Chauffeur A', 'Chauffeur B', C, 'aantal'],
        ...[MA, DI].map(d => [Date.parse(d) / 86_400_000 + 25569, '', ...JUNI[d], 0]),
      ]), 'praktijk');
      const body = { filename: 'juni.xlsx', xlsxBase64: (x.write(boek, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64'), periode: { van: MA, tot: DI } };
      const vraag = async (pad: string, token: string, inhoud: object = {}) => {
        const log = mem.activity.length;
        const r = await api('POST', pad, { token, body: inhoud });
        expect(r.status).toBe(200);
        expect(JSON.stringify([r.json, mem.activity.slice(log)])).not.toContain('Chauffeur A naar');
        return { json: r.json, log: mem.activity.slice(log).map(a => String(a.message)).join(' ') };
      };
      const voorbeeld = await vraag('/api/planning-matrix/preview', 'tok-planner', body);
      expect([voorbeeld.json.ruilenNietToepasbaar, voorbeeld.json.plan.ruilen]).toEqual([[], { toegepast: 0, nietToepasbaar: 1, lijst: [] }]);
      const droog = await vraag('/api/planning/sync-from-matrix?droog=1', 'tok-admin');
      expect(droog.json.plan.ruilen).toEqual({ toegepast: 0, nietToepasbaar: 1, lijst: [] });
      const ingelezen = await vraag('/api/planning-matrix/import', 'tok-planner', body);
      expect(ingelezen.json.ruilenNietToepasbaar).toEqual([]);
      expect(ingelezen.log).toContain(`${TELLING}. Onbekende codes`);
      const heropgebouwd = await vraag('/api/planning/sync-from-matrix', 'tok-admin');
      expect(heropgebouwd.log).toContain(TELLING);
      expect(heropgebouwd.log).not.toContain('Let op, ruilen');
    });
  });

  it('een ruil buiten de dagen van die import wordt niet meegeteld en niet genoemd', async () => {
    const id = await importeer('november', NIEUW);
    mem.swaps = [ruil({ shiftDate: DEC, shiftLine: '10', targetDriverId: '7' })];
    expect((await terug(id)).json).toEqual({ success: true, matrixDagen: 3, roosterregels: 3 });
    expect(logregel()).toContain('0 goedgekeurde ruil(en) opnieuw doorgevoerd.');
  });

  it('heeft een dienst geen uren meer, dan zegt het antwoord dat ze niet in de roosters staat', async () => {
    const id = await importeer('november', NIEUW);
    mem.services = mem.services.map((d: any) => (d.serviceNumber === '13' ? { ...d, startTime: '', endTime: '' } : d));
    const r = await terug(id);
    expect(r.json).toEqual({ success: true, matrixDagen: 3, roosterregels: 2, letOp: 'Let op. Controleer de diensten zonder geldige uren in het Dienstoverzicht (13).' });
  });

  it('meer dan drie gevallen: de melding noemt er drie, het logboek allemaal', async () => {
    const id = await importeer('november', NIEUW);
    mem.leave = [vrij('3', NOV1), { ...vrij('3', NOV3), id: 'v-3b' }, vrij('4', NOV2), vrij('7', NOV1)];
    const { letOp } = (await terug(id)).json;
    expect(letOp).toContain('; en nog 1, zie het logboek.');
    expect(letOp).not.toContain('EEK1');
    expect(logregel()).toContain('Chauffeur C op 02/11/2026 (dienst EEK1)');
  });

  it('wijzigt iemand intussen de planning, dan rekent het portaal opnieuw, en de tweede keer stopt het', async () => {
    const id = await importeer('november', NIEUW);
    mem.planningVersies = [1, 2, 3];
    expect((await terug(id)).status).toBe(200);
    expect(november()).toEqual(november(OUD));

    mem.planningVersies = 'loopt';
    mem.planningMatrix = mem.planningMatrix.map(r => (r.source_date === NOV1 ? { ...r, assignments: { 'Chauffeur A': 'vrij' } } : r));
    await geweigerd(id, 409, 'Iemand anders wijzigde de planning op hetzelfde moment. Er is niets gewijzigd, probeer zo opnieuw.');
  });

  it('blijft er een lege dag op het bord staan, dan zegt het antwoord welke, en nog eens Zet terug lost het op', async () => {
    zet({ matrixRows: OUD.matrixRows.filter(r => r.source_date !== NOV1), planning: OUD.planning.filter(r => r.date !== NOV1) });
    const ervoor = planning();
    const id = await importeer('november', NIEUW);
    const opslag = await import('../../api/_lib/storage.js');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(opslag, 'wisLegeMatrixRijen').mockRejectedValueOnce(new Error('proef'));
    const r = await terug(id);
    expect([r.status, r.json]).toEqual([409, { error: 'Dat geldt alleen voor het laatste stuk: 02/11/2026 bleef als lege dag op het bord staan. De rest is teruggezet. Druk nog eens op Zet terug, dan is dat ook in orde.' }]);
    expect(mem.planningMatrix.filter(x => x.source_date === NOV1).map(x => x.assignments)).toEqual([{}]);
    expect(planning().planning).toEqual(ervoor.planning);
    expect(logregel()).toMatch(/Let op, 02\/11\/2026 bleef als lege dag op het bord staan\.$/);

    expect((await terug(id)).status).toBe(200);
    expect(planning()).toEqual(ervoor);
  });
});

describe('Wat het venster vooraf zegt', () => {
  const geschiedenis = async (token = 'tok-admin') => (await api('GET', '/api/planning-matrix/history', { token })).json as any[];
  const invoer = (id: string, van: string | null, tot: string | null, snapshotPath: string | null = 'snapshots/x.json') =>
    ({ id, createdAt: '2026-01-03T08:00:00Z', snapshotPath, periodStart: van, periodEnd: tot });
  const zin = (periode: string, later = '') => `Alleen ${periode} gaat terug naar de stand van voor die import, alle andere dagen blijven zoals ze zijn. Wat er daarna op die dagen wijzigde verdwijnt${later}. Goedgekeurde ruilen blijven gelden. Stond er toen niets, dan worden die dagen weer leeg.`;

  it('welke dagen teruggaan, en alleen een latere import over dezelfde dagen die mee verdwijnt', async () => {
    // Het nieuwste eerst. December raakt november niet, de twee andere latere wel (tot en met de eerste dag telt).
    mem.importHistory = [
      invoer('december', '2026-12-01', '2026-12-31'), invoer('rand', '2026-10-15', '2026-11-01'), invoer('half', '2026-11-16', '2026-12-15'),
      invoer('november', '2026-11-01', '2026-11-30'), invoer('eerder', '2026-11-30', '2026-11-30'),
    ];
    expect((await geschiedenis()).map((e) => e.terugzetUitleg)).toEqual([
      zin('01/12/2026 t/m 31/12/2026'), zin('15/10/2026 t/m 01/11/2026'), zin('16/11/2026 t/m 15/12/2026', ', ook de latere import over dezelfde dagen'),
      zin('01/11/2026 t/m 30/11/2026', ', ook de 2 latere imports over dezelfde dagen'), zin('30/11/2026', ', ook de 2 latere imports over dezelfde dagen'),
    ]);
  });

  it.each([['geen begin', null, '2026-11-30'], ['geen einde', '2026-11-01', null], ['het einde voor het begin', '2026-11-30', '2026-11-01']])(
    'bewaarde de import haar dagen niet goed (%s), dan staat er vooraf dat het niet lukt, en een latere import met zo een periode telt niet mee', async (_naam, van, tot) => {
      mem.importHistory = [invoer('stuk', van, tot), invoer('goed', '2026-11-01', '2026-11-30')];
      expect((await geschiedenis()).map((e) => e.terugzetUitleg)).toEqual(['Van deze import is niet goed bewaard welke dagen ze verving. Terugzetten lukt daarom niet.', zin('01/11/2026 t/m 30/11/2026')]);
    });

  it('zonder herstelpunt is er niets terug te zetten en staat er ook niets bij, en de rest van de lijst blijft zoals ze bewaard is', async () => {
    mem.importHistory = [invoer('zonder', '2026-11-01', '2026-11-30', null), invoer('met', '2026-11-01', '2026-11-30')];
    const lijst = await geschiedenis('tok-planner');
    expect(lijst[0]).toEqual(mem.importHistory[0]);
    expect(lijst[1]).toEqual({ ...mem.importHistory[1], terugzetUitleg: expect.any(String) });
  });
});
