// @vitest-environment node
import { api, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HeropbouwUitkomst } from '../../api/_lib/planningHeropbouw.js';

const PLANNER = 'tok-planner';
const ADMIN = 'tok-admin';
const REV = 'x-collection-revision';
const TOT = 'x-planning-tot';
const PLAN = '/api/planning';
const NOTA = '/api/planning-notes';
const HISTORIEK = '/api/planning-matrix/history';
const lees = (pad: string, token = PLANNER) => api('GET', pad, { token });
const opslag = () => import('../../api/_lib/storage.js');
const regel = (action: string, message: string, beheerder = false) => expect.objectContaining({
  domain: 'planning', action, message, actorName: beheerder ? 'Annelies Admin' : 'Pieter Planner', actorRole: beheerder ? 'admin' : 'planner',
});
afterEach(() => { vi.restoreAllMocks(); });

// Twee chauffeurs in elk van drie maanden. Vaste revisies voor deze volledige lijst en voor de eerste drie rijen.
const rijen = [
  { id: 's1', driverId: '3', date: '2026-07-01', line: '10' },
  { id: 's2', driverId: '4', date: '2026-07-31', line: '11' },
  { id: 's3', driverId: '3', date: '2026-08-01', line: '12' },
  { id: 's4', driverId: '4', date: '2026-08-04', line: '13' },
  { id: 's5', driverId: '3', date: '2026-09-11', line: '14' },
  { id: 's6', driverId: '4', date: '2026-09-30', line: '15' },
];
const VOLLEDIG = 'Nx19mBZW2ynkXDiD0gtPqJ';
const HALVE = 'VPe7-XKpBTeGGU7ZQ9CxrR';

describe('De planningslijst en de laatste dag', () => {
  beforeEach(() => {
    mem.planning = structuredClone(rijen);
    mem.planningMatrix = [{ id: 'einde', source_date: '2026-09-30', day_type: '', assignments: { 'Chauffeur B': '15' } }];
  });
  it.each([
    [PLANNER, '', [0, 1, 2, 3, 4, 5], VOLLEDIG],
    [ADMIN, '?driverId=%20%20', [0, 1, 2, 3, 4, 5], VOLLEDIG],
    [PLANNER, '?driverId=%204%20', [1, 3, 5], null],
    [PLANNER, '?month=2026-08', [2, 3], null],
    [PLANNER, '?driverId=4&month=2026-07', [1], null],
    [PLANNER, '?month=2026-8', [0, 1, 2, 3, 4, 5], VOLLEDIG],
    [PLANNER, '?month=2026-13', [], null],
    ['tok-a', '?driverId=4&month=2026-08', [2], null],
    ['tok-a', '?driverId=4', [0, 2, 4], null],
  ] as const)('%s met filter "%s" krijgt de juiste rijen en alleen bij de hele lijst een revisie', async (token, filter, indices, nummer) => {
    const r = await lees(PLAN + filter, token);
    expect([r.status, r.json]).toEqual([200, indices.map(i => rijen[i])]);
    expect([r.headers.get(REV), r.headers.get(TOT)]).toEqual([nummer, '2026-09-30']);
  });

  it('geeft de hele lijst en de revisie ook als het lezen van de laatste dag mislukt', async () => {
    vi.spyOn(await opslag(), 'getPlanningHorizon').mockRejectedValueOnce(new Error('proef'));
    const r = await lees(PLAN);
    expect([r.status, r.json, r.headers.get(REV), r.headers.get(TOT)]).toEqual([200, rijen, VOLLEDIG, null]);
  });

  it('meldt het mislukken van de lijst zelf en geeft geen revisie of laatste dag', async () => {
    mem.planningLezing = 'faalt';
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await lees(PLAN);
    expect([r.status, r.json, r.headers.get(REV), r.headers.get(TOT)]).toEqual([500, { error: 'Gegevens laden is mislukt.' }, null, null]);
  });
});

describe('De hele planning handmatig bewaren', () => {
  const post = (body: unknown, revisie?: string, token = PLANNER) => api('POST', PLAN, {
    token, body, revisie: null, headers: revisie ? { [REV]: revisie } : {},
  });
  beforeEach(async () => {
    mem.planning = structuredClone(rijen);
    const db = await opslag();
    vi.spyOn(db, 'clearPlanningData').mockImplementation(async () => { mem.planning = []; });
    vi.spyOn(db, 'savePlanningData').mockImplementation(async data => { mem.planning = structuredClone(data); });
  });

  it.each([
    [[], undefined, 403, { error: 'Alleen een admin kan de volledige planning wissen.' }],
    [{ rijen }, VOLLEDIG, 400, { error: 'Ongeldig formaat: lijst verwacht.' }],
    [rijen, undefined, 428, { error: 'Revisie ontbreekt', details: 'De planning kan niet opgeslagen worden zonder de revisie van de geladen lijst (X-Collection-Revision). Ververs de lijst en probeer opnieuw.', conflict: 'revision-missing' }],
    [rijen, HALVE, 409, { error: 'Gewijzigd door iemand anders', details: 'De planning is intussen door iemand anders aangepast. De lijst wordt ververst, bekijk de wijziging en probeer je aanpassing opnieuw.', conflict: 'revision' }],
    [rijen.slice(0, 2), VOLLEDIG, 409, { error: 'Bulk-verwijdering geblokkeerd', details: 'Deze opslag zou 4 van de 6 diensten verwijderen. Vermoedelijk was je scherm niet volledig geladen, vernieuw de pagina en probeer opnieuw, of verwijder in kleinere stappen.' }],
  ] as const)('weigert %j met revisie %s en status %i zonder te schrijven', async (body, versie, status, antwoord) => {
    const r = await post(body, versie);
    expect([r.status, r.json, r.headers.get(REV)]).toEqual([status, antwoord, null]);
    const db = await opslag();
    expect(db.clearPlanningData).not.toHaveBeenCalled();
    expect(db.savePlanningData).not.toHaveBeenCalled();
    expect([mem.planning, mem.activity]).toEqual([rijen, []]);
  });

  it('een beheerder wist de lijst zonder revisie en krijgt één logregel', async () => {
    const r = await post([], undefined, ADMIN);
    expect([r.status, r.json, r.headers.get(REV)]).toEqual([200, { success: true, count: 0 }, null]);
    const db = await opslag();
    expect(db.clearPlanningData).toHaveBeenCalledTimes(1);
    expect(db.savePlanningData).not.toHaveBeenCalled();
    expect(mem.planning).toEqual([]);
    expect(mem.activity).toEqual([regel('Planning gewist', 'De volledige actieve planning is gewist.', true)]);
  });

  it('precies de helft behouden mag en geeft het nieuwe nummer en één logregel', async () => {
    const helft = rijen.slice(0, 3);
    const r = await post(helft, VOLLEDIG);
    expect([r.status, r.json, r.headers.get(REV)]).toEqual([200, { success: true, count: 3 }, HALVE]);
    const db = await opslag();
    expect(db.clearPlanningData).not.toHaveBeenCalled();
    expect(db.savePlanningData).toHaveBeenCalledExactlyOnceWith(helft);
    expect(mem.planning).toEqual(helft);
    expect(mem.activity).toEqual([regel('Planning opgeslagen', '3 planningregels handmatig opgeslagen. Voorbeeld: dienst 10, dienst 11, dienst 12.')]);
    expect((await lees(PLAN)).headers.get(REV)).toBe(HALVE);
  });
});

describe('Dienstnotities', () => {
  const dag = '2026-08-04';
  const notities = [
    { driverId: '3', date: '2026-07-31', note: 'ervoor' },
    { driverId: '3', date: '2026-08-01', note: 'begin' },
    { driverId: '4', date: dag, note: 'collega' },
    { driverId: '3', date: dag, note: 'einde' },
    { driverId: '3', date: '2026-08-05', note: 'erna' },
  ];
  const periode = '?from=2026-08-01&to=' + dag;
  const plaats = (note: string, driverId = '3') => api('PUT', NOTA, { token: PLANNER, body: { driverId, date: dag, note } });
  beforeEach(() => { mem.planningNotes = structuredClone(notities); });

  it.each([
    [PLANNER, [1, 2, 3]], ['tok-a', [1, 3]], ['tok-b', [2]],
  ] as const)('neemt beide grensdagen mee bij %s', async (token, indices) => {
    const r = await lees(NOTA + periode, token);
    expect([r.status, r.json]).toEqual([200, indices.map(i => notities[i])]);
  });

  it.each(['?from=2026-08-01', '?to=2026-08-04', '?from=01-08-2026&to=2026-08-04', '?from=2026-08-01&to=4'])(
    'leest niets zonder twee datums in het juiste formaat %s', async vraag => {
      const haal = vi.spyOn(await opslag(), 'getPlanningNotes');
      const r = await lees(NOTA + vraag);
      expect([r.status, r.json]).toEqual([400, { error: 'from/to (JJJJ-MM-DD) vereist.' }]);
      expect(haal).not.toHaveBeenCalled();
    });

  it('bewaart 280 tekens, logt er 80 en stuurt alleen de juiste chauffeur de eerste 120', async () => {
    const inLog = 'a'.repeat(79) + 'b';
    const inBericht = inLog + 'c'.repeat(39) + 'd';
    const bewaard = inBericht + 'e'.repeat(159) + 'f';
    const zet = vi.spyOn(await opslag(), 'upsertPlanningNote');
    const r = await plaats('  ' + bewaard + 'extra  ', ' 3 ');
    expect([r.status, r.json]).toEqual([200, { success: true }]);
    expect(zet).toHaveBeenCalledExactlyOnceWith('3', dag, bewaard, 'Pieter Planner');
    expect(mem.planningNotes).toEqual([notities[0], notities[1], notities[2], notities[4], { driverId: '3', date: dag, note: bewaard }]);
    expect(mem.activity).toEqual([regel('Dienstnotitie geplaatst', 'Chauffeur A, 04/08/2026: ' + inLog)]);
    expect(mem.pushesSent).toEqual([{ userIds: ['3'], payload: {
      title: 'Notitie bij je dienst', soort: 'planning', body: '04/08/2026: ' + inBericht, url: '/?view=rooster',
    } }]);
    expect(mem.emailsSent).toEqual([]);
  });

  it('wist met spaties alleen deze chauffeur en dag, zonder bericht', async () => {
    const r = await plaats('   ');
    expect([r.status, r.json]).toEqual([200, { success: true, removed: true }]);
    expect(mem.planningNotes).toEqual([notities[0], notities[1], notities[2], notities[4]]);
    expect(mem.activity).toEqual([regel('Dienstnotitie verwijderd', 'Chauffeur A, 04/08/2026.')]);
    expect([mem.pushesSent, mem.meldingen]).toEqual([[], []]);
  });

  it.each(['', 'onbekend'])('weigert een ongeldige chauffeur "%s" zonder bijwerkingen', async id => {
    const r = await plaats('Tekst', id);
    expect([r.status, r.json]).toEqual([400, { error: id ? 'Onbekende chauffeur.' : 'driverId en date (JJJJ-MM-DD) vereist.' }]);
    expect([mem.planningNotes, mem.activity, mem.pushesSent]).toEqual([notities, [], []]);
  });

  it.each([['42P01', 503], ['PGRST205', 503], ['andere', 500]] as const)(
    'lezen en bewaren bij opslagfout %s', async (code, status) => {
      const db = await opslag();
      vi.spyOn(db, 'getPlanningNotes').mockRejectedValueOnce({ code });
      vi.spyOn(db, 'upsertPlanningNote').mockRejectedValueOnce({ code });
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const r = await lees(NOTA + periode);
      expect([r.status, r.json]).toEqual(status === 503 ? [200, []] : [500, { error: 'Notities laden is mislukt.' }]);
      const s = await plaats('Tekst');
      expect([s.status, s.json]).toEqual([status, { error: status === 503
        ? 'De notities-tabel bestaat nog niet: draai supabase/2026-07-30_planning_notes.sql in de SQL Editor.'
        : 'Notitie opslaan is mislukt.' }]);
      expect([mem.planningNotes, mem.activity, mem.pushesSent]).toEqual([notities, [], []]);
    });
});

describe('Het bord en de importhistoriek blijven aparte lijsten', () => {
  // De volledige matrix, een lege matrix en een leesfout staan al in planningscodesAdressen.test.ts.
  it('geeft de historiek in de volgorde van de opslag, ook als het bord niet leesbaar is', async () => {
    const lijst = [
      { id: '84', filename: 'week.xlsx', importedDays: 7, snapshotPath: 'kopie' },
      { id: '25', filename: 'dag.xlsx', importedDays: 1, snapshotPath: null },
    ];
    mem.importHistory = structuredClone(lijst);
    const db = await opslag();
    const matrix = vi.spyOn(db, 'getPlanningMatrixRows').mockRejectedValue(new Error('bord'));
    const r = await lees(HISTORIEK);
    // Bij een import met een herstelpunt hoort wat Zet terug doet, zie planningTerugzetten.test.ts.
    expect([r.status, r.json]).toEqual([200, [{ ...lijst[0], terugzetUitleg: expect.any(String) }, lijst[1]]]);
    expect(matrix).not.toHaveBeenCalled();
    expect(mem.activity).toEqual([]);
  });

  it('geeft de bordrijen ongewijzigd als alleen de historiek faalt', async () => {
    const bord = structuredClone(mem.planningMatrix);
    const fout = new Error('proef');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(await opslag(), 'getPlanningMatrixHistory').mockRejectedValue(fout);
    const r = await lees(HISTORIEK, ADMIN);
    expect([r.status, r.json]).toEqual([500, { error: 'Import-geschiedenis laden is mislukt.' }]);
    expect(log).toHaveBeenCalledWith('Import-geschiedenis laden is mislukt.', fout);
    const m = await lees('/api/planning-matrix', ADMIN);
    expect([m.status, m.json]).toEqual([200, bord]);
    expect(mem.activity).toEqual([]);
  });

  it('weigert de chauffeur nog vóór het lezen van de historiek', async () => {
    const haal = vi.spyOn(await opslag(), 'getPlanningMatrixHistory');
    const r = await lees(HISTORIEK, 'tok-b');
    expect([r.status, r.json]).toEqual([403, { error: 'Onvoldoende rechten.' }]);
    expect(haal).not.toHaveBeenCalled();
  });
});

// De berekening zelf staat in planning.test.ts. Hier tellen de vraag aan de opbouw en het volledige antwoord.
describe('Planning opnieuw opbouwen via de knop', () => {
  const samenvatting = {
    importedDays: 4, generatedShifts: 8, matchedServices: 6, skippedAbsences: 1,
    unknownCodes: [], unmatchedDrivers: [], servicesWithoutSegments: ['15'], perDriver: [], controleMelding: 'Controleer 15',
  };
  const klaar: HeropbouwUitkomst = {
    status: 'bijgewerkt', summary: samenvatting, reapplied: { applied: 1, skipped: 0, alVerwerkt: 0 },
    gewijzigdeChauffeurs: 5, gemeld: 3, meldingUitgesteld: false,
  };
  const plan = {
    diensten: 8, dagenInMatrix: 4, periode: { van: '2026-07-01', tot: '2026-07-04' },
    ruilen: { toegepast: 1, nietToepasbaar: 0 }, chauffeurs: [],
    totaal: { chauffeurs: 0, dagen: 0, erbij: 0, weg: 0, gewijzigd: 0 },
  };
  const fout = { error: 'Planning opnieuw opbouwen is mislukt.' };
  const adres = PLAN + '/sync-from-matrix';
  const kern = () => import('../../api/_lib/planningHeropbouw.js');
  it.each(['', '?droog=0', '?droog=true', '?droog=01', '?droog=1', '?droog=1&droog=1'])(
    'geeft de bron, de proefstand en de juiste telling door bij "%s"', async vraag => {
      const droog = vraag === '?droog=1';
      const bouw = vi.spyOn(await kern(), 'heropbouwPlanning').mockResolvedValueOnce(droog ? { status: 'droog', plan } : klaar);
      const r = await api('POST', adres + vraag, { token: PLANNER });
      expect(bouw).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        appUser: expect.objectContaining({ id: '2', role: 'planner' }),
      }), 'handmatig', { droog });
      expect([r.status, r.json]).toEqual([200, droog ? { droog: true, plan } : { success: true, ...samenvatting, notifiedDrivers: 3 }]);
    });

  it.each<[HeropbouwUitkomst, number, unknown]>([
    [{ status: 'geblokkeerd', reden: 'onbekende-codes', melding: 'Kijk na', unknownCodes: ['X', 'Y'], unmatchedDrivers: ['Proef Z'] },
      400, { error: 'Kijk na', unknownCodes: ['X', 'Y'], unmatchedDrivers: ['Proef Z'], blocked: true }],
    [{ status: 'bezet', melding: 'Even wachten' }, 409, { error: 'Even wachten' }],
    [{ status: 'ongewijzigd', summary: samenvatting }, 500, fout],
    [{ status: 'overgeslagen', reden: 'geen-matrix', melding: 'Leeg' }, 500, fout],
  ])('vertaalt %j naar status %i', async (uitkomst, status, antwoord) => {
    vi.spyOn(await kern(), 'heropbouwPlanning').mockResolvedValueOnce(uitkomst);
    const r = await api('POST', adres, { token: ADMIN });
    expect([r.status, r.json]).toEqual([status, antwoord]);
  });

  it('houdt de technische oorzaak in het serverlogboek', async () => {
    const oorzaak = new Error('proef');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(await kern(), 'heropbouwPlanning').mockRejectedValueOnce(oorzaak);
    const r = await api('POST', adres, { token: PLANNER });
    expect([r.status, r.json]).toEqual([500, fout]);
    expect(log).toHaveBeenCalledWith(fout.error, oorzaak);
  });
});

describe('Het antwoord bij een toewijzing', () => {
  const kern = () => import('../../api/_lib/dienstToewijzen.js');
  const invoer = { date: '2026-09-10', serviceNumber: '12', driverId: '4' };
  const vraag = () => api('POST', PLAN + '/assign-service', { token: PLANNER, body: { ...invoer, naam: 'Proef' } });
  it('geeft de gekozen drie velden en de aangemelde planner door, en antwoordt alleen met het resultaat en het aantal', async () => {
    const wijsToe = vi.spyOn(await kern(), 'wijsDienstToeIntern').mockResolvedValueOnce({
      rows: 3, serviceNumber: '12', driverName: 'Chauffeur B', date: '2026-09-10',
    });
    const r = await vraag();
    expect(wijsToe).toHaveBeenCalledExactlyOnceWith(invoer, { id: '2', name: 'Pieter Planner', role: 'planner' });
    expect([r.status, r.json]).toEqual([200, { success: true, rows: 3 }]);
  });

  it('geeft status en tekst van de weigering door', async () => {
    vi.spyOn(await kern(), 'wijsDienstToeIntern').mockResolvedValueOnce({ fout: { status: 409, error: 'Proef geweigerd' } });
    const r = await vraag();
    expect([r.status, r.json]).toEqual([409, { error: 'Proef geweigerd' }]);
  });

  it('geeft bij een storing alleen de algemene boodschap door', async () => {
    const fout = new Error('proef');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(await kern(), 'wijsDienstToeIntern').mockRejectedValueOnce(fout);
    const r = await vraag();
    expect([r.status, r.json]).toEqual([500, { error: 'Dienst toewijzen is mislukt.' }]);
    expect(log).toHaveBeenCalledWith('Dienst toewijzen is mislukt.', fout);
  });
});
