// @vitest-environment node
import { api, KLOK_ISO, mem, tik } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PAD = '/api/planning-matrix/restore';
const terug = (historyId: string | number) => api('POST', PAD, { token: 'tok-admin', body: { historyId } });
const HERSTEL = 'Planning teruggezet naar herstelpunt';
const MISLUKT = 'Terugzetten is mislukt, de planning is mogelijk deels teruggezet. Controleer de maandplanning en probeer opnieuw.';
const NUMMER = 'Geef de import mee waarvan je het herstelpunt wilt terugzetten (historyId).';

const bord = [
  { id: 'm1', source_date: '2026-10-28', day_type: '22', assignments: { 'Chauffeur A': '10' }, raw_row: 'oud' },
  { id: 'm2', source_date: '2026-11-02', day_type: '21', assignments: { 'Chauffeur B': '11' }, raw_row: '' },
  { id: 'm3', source_date: '2026-12-01', day_type: '22', assignments: { 'Chauffeur A': 'vrij' }, raw_row: '' },
];
const rooster = [
  { id: 'r1', driverId: '3', date: '2026-10-28', line: '10', startTime: '06:00', endTime: '14:00' },
  { id: 'r2', driverId: '4', date: '2026-11-02', line: '11', startTime: '07:00', endTime: '15:00' },
];
const punt = () => structuredClone({ createdAt: '2026-01-03T08:00:00Z', matrixRows: bord, planning: rooster });
const planning = () => structuredClone({ matrixRows: mem.planningMatrix, planning: mem.planning });
const overigeGegevens = () => structuredClone({
  historie: mem.importHistory, kopieën: mem.snapshots, ruilen: mem.swaps, verlof: mem.leave,
  diensten: mem.services, versies: mem.dienstregelingen, codes: mem.planningCodes,
  notities: mem.planningNotes, gebruikers: mem.users, instellingen: mem.appSettings,
  seintjes: mem.pushesSent, meldingen: mem.meldingen, mails: mem.emailsSent,
});
const stand = () => ({ ...planning(), ...overigeGegevens(), activiteiten: structuredClone(mem.activity) });
const regel = (moment: string, dagen = 3, regels = 2) => ({
  domain: 'planning', action: HERSTEL, actorName: 'Annelies Admin', actorRole: 'admin',
  message: `Stand van vóór de import van ${moment} teruggezet: ${dagen} matrixdagen, ${regels} roosterregels.`,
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
  ] as const)('zet de %s van drie imports terug, ook buiten de ingevoerde dag', async (_, id, index, moment) => {
    mem.planningMatrix = structuredClone(bord);
    mem.planning = structuredClone(rooster);
    const standen = [];
    for (const code of ['12', '13', '14']) {
      standen.push(planning());
      await leesIn(code);
    }
    expect(mem.importHistory.map(h => h.id)).toEqual(['1781517602000', '1781517601000', '1781517600000']);
    // Ook latere wijzigingen in oktober en december moeten verdwijnen.
    mem.planningMatrix = [mem.planningMatrix[2], { ...bord[2], assignments: { 'Chauffeur B': '15' } }];
    mem.planning = [mem.planning[1], { ...rooster[0], id: 'later', date: '2026-12-01', line: '15' }];
    const overig = overigeGegevens();
    const log = structuredClone(mem.activity);
    const r = await terug(id);
    expect([r.status, r.json]).toEqual([200, { success: true, matrixDagen: 3, roosterregels: 2 }]);
    expect(planning()).toEqual(standen[index]);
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
      expect([r.status, r.json]).toEqual([200, { success: true, matrixDagen: 3, roosterregels: 2 }]);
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
    expect(mem.snapshots).toEqual({
      ...overig.kopieën, 'snapshots/snap-2.json': { createdAt: '2026-06-15T10:00:03.000Z', matrixRows: bord, planning: rooster },
    });
  });
});

// Bij elke weigering is er ook een ander, bruikbaar herstelpunt.
describe('De keuze, de toegang en het logboek', () => {
  beforeEach(() => {
    mem.importHistory = [
      { id: '801', createdAt: KLOK_ISO, filename: 'later.xlsx', snapshotPath: 'ander' },
      { id: '723', createdAt: '2026-07-14T22:30:00Z', filename: 'zomer.xlsx', snapshotPath: 'gekozen' },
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
    const r = await terug(id);
    expect([r.status, r.json]).toEqual([200, { success: true, matrixDagen: 3, roosterregels: 2 }]);
    expect(lees).toHaveBeenCalledExactlyOnceWith('gekozen');
    expect(planning()).toEqual({ matrixRows: bord, planning: rooster });
    expect(mem.activity).toEqual([expect.objectContaining(regel(tekst))]);
    expect(overigeGegevens()).toEqual(ervoor);
  });

  it('kan een gevuld bord zonder ritten terugzetten', async () => {
    mem.snapshots.gekozen.planning = [];
    const ervoor = overigeGegevens();
    const r = await terug('723');
    expect([r.status, r.json]).toEqual([200, { success: true, matrixDagen: 3, roosterregels: 0 }]);
    expect(planning()).toEqual({ matrixRows: bord, planning: [] });
    expect(mem.activity).toEqual([expect.objectContaining(regel('15/07/2026, 00:30 (zomer.xlsx)', 3, 0))]);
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
  ] as const)('laat alles staan bij %s', async (geval, body, status, error, historiek, kopieën) => {
    if (geval === 'geen pad') mem.importHistory[1].snapshotPath = null;
    if (geval === 'verdwenen') delete mem.snapshots.gekozen;
    if (geval === 'leeg bord') mem.snapshots.gekozen.matrixRows = [];
    const voor = stand();
    const opslag = await import('../../api/_lib/storage.js');
    const lees = vi.spyOn(opslag, 'getPlanningMatrixHistory');
    const haal = vi.spyOn(opslag, 'getImportSnapshot');
    const schrijf = vi.spyOn(opslag, 'restorePlanningAndMatrixSnapshot');
    const r = await api('POST', PAD, { token: 'tok-admin', body });
    expect([r.status, r.json]).toEqual([status, { error }]);
    expect(lees).toHaveBeenCalledTimes(historiek);
    expect(haal).toHaveBeenCalledTimes(kopieën);
    expect(schrijf).not.toHaveBeenCalled();
    expect(stand()).toEqual(voor);
  });

  it.each(['getPlanningMatrixHistory', 'getImportSnapshot', 'restorePlanningAndMatrixSnapshot', 'logActivity'] as const)(
    'storing bij %s, wat de beheerder hoort en wat er al is bewaard', async stap => {
      const opslag = await import('../../api/_lib/storage.js');
      const fout = new Error('proef');
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const voor = stand();
      vi.spyOn(opslag, stap).mockRejectedValueOnce(fout);
      const r = await terug('723');
      expect([r.status, r.json]).toEqual([500, { error: MISLUKT }]);
      expect(log).toHaveBeenCalledWith('Herstelpunt terugzetten mislukt:', fout);
      expect(stand()).toEqual(stap === 'logActivity' ? { ...voor, matrixRows: bord, planning: rooster } : voor);
    });
});
