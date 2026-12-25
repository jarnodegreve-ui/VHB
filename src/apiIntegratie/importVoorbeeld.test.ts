// @vitest-environment node
import { baseUrl, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Voor de planning een Excel inleest, toont het portaal een voorbeeld: welke dagen vervangen
// worden, wat er voor wie verandert, wat er opvalt en wat de import tegenhoudt. Het voorbeeld
// bewaart niets. Lukt het verschil per chauffeur niet, dan komt de rest toch, met een regel in
// het logboek van de server: zonder voorbeeld is er geen import.
//
// Elders staan de tests van het plan naast de echte import, het ingepakte bestand en de grens
// van de planning (planning.test.ts), en die van dubbele diensten en codediensten na een ruil
// (importDienstnummers.test.ts en ruilketenExport.test.ts).
const VOORBEELD = '/api/planning-matrix/preview';
const IMPORT = '/api/planning-matrix/import';
/** Het bestand: maandag tot en met woensdag. Er staat al planning ervoor, erin en erna. */
const [VROEGER, MA, DI, WO, LATER] = ['2026-10-30', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-09'];
type Rij = [dag: string, ...codes: string[]];
const NAMEN = ['An Evens', 'Bo Evens', 'Cas Evens'];
const RIJEN: Rij[] = [[MA, '12', '14', 'vrij'], [DI, '12', 'EEK6', '15'], [WO, 'vrij', '14', '15']];
const ZONDER_DINSDAG = [RIJEN[0], RIJEN[2]];

// Lange nummers, zoals in het echt.
const [AN, BO, CAS, DIRK, TOON] = ['1772800000007', '1772800000006', '1772800000005', '1772800000004', '1772800000001'];
const account = (id: string, name: string, velden: Record<string, unknown> = {}) => ({ id, name, email: `${id}@voorbeeld.test`, role: 'chauffeur', isActive: true, ...velden });
const matrixrij = (dag: string, assignments: unknown) => ({ id: `m-${dag}`, source_date: dag, day_type: '', assignments, raw_row: '' });
const dienst = (date: string, driverId: string, line: string, startTime: string, endTime: string) => ({ id: `${date}-${driverId}-${line}-1`, date, driverId, line, startTime, endTime, busNumber: '', loopnr: '' });
const verlof = (userId: string, startDate: string, endDate: string, type = 'betaald_verlof') => ({ id: `l-${userId}-${startDate}`, userId, startDate, endDate, type, status: 'approved', comment: '', createdAt: '2026-10-01T08:00:00Z' });
/** Een goedgekeurde overname. Zonder meer: An geeft maandag dienst 12 aan Cas. */
const ruil = (velden: Record<string, unknown> = {}) => ({
  id: 's-1', shiftId: '', requesterId: AN, targetDriverId: CAS, status: 'approved', reason: '', createdAt: '2026-10-01T08:00:00Z', decidedAt: '2026-10-02T08:00:00Z',
  swapType: 'overname', shiftDate: MA, shiftLine: '12', ...velden,
});

/** De Excel van de planner: een tabblad "praktijk", met een rij per dag en een kolom per chauffeur. */
const excel = async (rijen: Rij[], namen: string[], achteraan: string[]) => {
  const XLSX = await import('xlsx');
  const serial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse('1899-12-30T00:00:00Z')) / 86400000);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['datum', 'dagtype', ...namen, 'aantal', ...achteraan], ...rijen.map(([dag, ...codes]) => [serial(dag), '', ...codes])]), 'praktijk');
  return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
};
/** Wat een import bewaart of verstuurt, en de lijsten van de planning waar het voorbeeld mee rekent. */
const stand = () => structuredClone({
  matrix: mem.planningMatrix, planning: mem.planning, ruilen: mem.swaps, verlof: mem.leave, diensten: mem.services, codes: mem.planningCodes, verwacht: mem.coverageExpectations,
  logboek: mem.activity, meldingen: mem.pushesSent, berichten: mem.meldingen, mails: mem.emailsSent, historiek: mem.importHistory, herstelpunten: mem.snapshots,
});

let spionnen: Array<{ mockRestore: () => void }> = [];
const vang = (laag: any, functie: string, doe: (gewoon: (...args: any[]) => any, args: any[]) => any) => {
  const gewoon = laag[functie];
  spionnen.push(vi.spyOn(laag, functie).mockImplementation((...args: any[]) => doe(gewoon, args)));
};
const opslag = async () => (await import('../../api/_lib/storage.js')) as any;
const SOORTEN = ['log', 'info', 'warn', 'error'] as const;
let logs: Array<ReturnType<typeof vi.spyOn>> = [];
/** Wat er in het logboek van de server kwam. Een trage computer geeft voor elk adres een regel [traag], die is niet van hier. */
const geschreven = () => logs.flatMap((log, i) => log.mock.calls.map((regel: unknown[]) => [SOORTEN[i], ...regel])).filter(([, tekst]) => !String(tekst).startsWith('[traag]'));

type Vraag = { rijen?: Rij[]; namen?: string[]; achteraan?: string[]; periode?: unknown; token?: string | null; adres?: string; logboek?: unknown[][] };
/** Vraagt een voorbeeld en geeft het antwoord zoals het over de lijn gaat. Kijkt elke keer na dat
 *  er niets bewaard of verstuurd is, en dat in het logboek van de server precies de regels
 *  staan die de test verwacht. Verwacht ze er geen, dan mag er ook geen staan. */
const vraag = async ({ rijen = RIJEN, namen = NAMEN, achteraan = [], periode, token = 'tok-planner', adres = VOORBEELD, logboek = [] }: Vraag = {}) => {
  const body = JSON.stringify({ xlsxBase64: await excel(rijen, namen, achteraan), periode });
  const voor = stand();
  for (const log of logs) log.mockClear();
  const res = await fetch(`${baseUrl}${adres}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Token': 'dev-ok', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body });
  const antwoord = [res.status, await res.text()] as const;
  expect(stand()).toEqual(voor);
  expect(geschreven()).toEqual(logboek);
  return antwoord;
};
const voorbeeld = async (keuze: Vraag = {}) => {
  const [status, tekst] = await vraag(keuze);
  expect([status, status === 200 ? '' : tekst]).toEqual([200, '']);
  return JSON.parse(tekst);
};
const FOUT = (reden: string) => [400, JSON.stringify({ error: reden })];

beforeEach(() => {
  mem.users = [
    ...mem.users.filter((u: any) => u.role !== 'chauffeur'),
    account(AN, 'An Evens', { email: 'a@vhb.be' }), account(BO, 'Bo Evens', { email: 'b@vhb.be' }), account(CAS, 'Cas Evens'), account(DIRK, 'Dirk Evens'),
    account(TOON, 'Toon Technieker', { email: 'tech@vhb.be', role: 'technieker' }),
  ];
  mem.devices = [AN, TOON].map((userId) => ({ userId, deviceToken: 'dev-ok', name: 'iPhone · app', status: 'approved', createdAt: '', lastSeenAt: '', approvedAt: '', approvedBy: 'auto' }));
  mem.planningCodes = [
    { code: 'vrij', category: 'absence', description: 'Geen dienst', isDayOff: true },
    { code: 'ziek', category: 'absence', description: 'Ziek' },
    { code: 'eek6', category: 'service', description: 'Schoolrit 6', countsAsShift: true },
  ];
  // Niet op volgorde: de matrix hoeft niet per dag gesorteerd te zijn.
  mem.planningMatrix = [
    matrixrij(DI, { 'An Evens': '12', 'Bo Evens': 'vrij', 'Cas Evens': 'EEK6' }),
    matrixrij(LATER, { 'An Evens': '12', 'Bo Evens': 'vrij', 'Cas Evens': 'vrij' }),
    matrixrij(VROEGER, { 'An Evens': 'vrij', 'Bo Evens': '14', 'Dirk Evens': '12' }),
  ];
  mem.planning = [dienst(VROEGER, BO, '14', '10:00', '18:00'), dienst(VROEGER, DIRK, '12', '08:00', '16:00'), dienst(DI, AN, '12', '08:00', '16:00'), dienst(LATER, AN, '12', '08:00', '16:00')];
  mem.leave = [];
  mem.swaps = [];
  logs = SOORTEN.map((soort) => vi.spyOn(console, soort).mockImplementation(() => {}));
});
afterEach(() => { for (const spion of [...spionnen, ...logs]) spion.mockRestore(); spionnen = []; vi.unstubAllEnvs(); });

/** De lezingen van een voorbeeld, in hun volgorde. */
const BRON = 'laadOpbouwBron';
const NU = ['getPlanningMatrixRows', 'getPlanningMatrixGrenzen'];
const CONTROLE = ['getLeaveData', 'getSwapsData'];
const PLANNING = 'getPlanningData';
const VERWACHT = ['getCoverageExpectations', 'getDagtypeKalender', 'laadDekkingCodeKoppeling'];
/** Rekenwerk dat in de opslag woont maar niets leest, en wat elk adres bij de aanmelding nakijkt. */
const NIET_VAN_HIER = ['bouwPlanningUitMatrix', 'applySwapsToPlanningRows', 'getAppSetting', 'getDevice'];
/** Laat elke stap naar de opslag even duren en noteert ze in volgorde, met wat ze meekreeg. Een
 *  plus ervoor: ze begon terwijl er nog een liep. */
const volg = async () => {
  // Bij een eerste aanmelding wordt er ook gelezen en genoteerd. Dat is hier al voorbij.
  for (const token of ['tok-planner', 'tok-admin', 'tok-a', 'tok-tech']) await fetch(`${baseUrl}/api/me`, { headers: { Authorization: `Bearer ${token}`, 'X-Device-Token': 'dev-ok' } });
  const stappen: Array<[string, ...unknown[]]> = [];
  let bezig = 0;
  const laag = await opslag();
  for (const stap of Object.keys(laag).filter((naam) => typeof laag[naam] === 'function' && /^[a-z]/.test(naam) && !NIET_VAN_HIER.includes(naam))) {
    vang(laag, stap, async (gewoon, args) => {
      stappen.push([bezig ? `+ ${stap}` : stap, ...structuredClone(args)]);
      bezig += 1;
      await new Promise((klaar) => setTimeout(klaar, 5));
      try { return await gewoon(...args); } finally { bezig -= 1; }
    });
  }
  return stappen;
};

describe('wie een voorbeeld krijgt, en wat ervoor gelezen wordt', () => {
  it.each(['tok-planner', 'tok-admin'])('%s: de lezingen in hun volgorde, en de planning van nu pas als niets de import tegenhoudt', async (token) => {
    const stappen = await volg();
    await voorbeeld({ token });
    const tot = [[BRON], [NU[0]], [`+ ${NU[1]}`], [CONTROLE[0]], [`+ ${CONTROLE[1]}`]];
    const daarna = [[VERWACHT[0]], [VERWACHT[1]], [`+ ${VERWACHT[2]}`]];
    expect(stappen).toEqual([...tot, [PLANNING], ...daarna]);
    stappen.length = 0;
    await voorbeeld({ token, rijen: [[MA, 'xyz']] });
    expect(stappen).toEqual([...tot, ...daarna]);
  });

  it.each<[string, string | null, number, string]>([
    ['een chauffeur', 'tok-a', 403, 'Onvoldoende rechten.'], ['een technieker', 'tok-tech', 403, 'Onvoldoende rechten.'],
    ['wie niet aangemeld is', null, 401, 'Niet aangemeld.'], ['een aanmelding die niet klopt', 'tok-onbekend', 401, 'Ongeldige sessie.'],
  ])('%s krijgt geen voorbeeld, en er wordt niets voor gelezen', async (_wie, token, status, reden) => {
    const stappen = await volg();
    // Ook niet met een foute periode: dan zou het antwoord al iets over het bestand verraden.
    for (const periode of [undefined, { van: 'maandag' }]) expect(await vraag({ token, periode })).toEqual([status, JSON.stringify({ error: reden })]);
    expect(stappen).toEqual([]);
  });
});

describe('het bestand en de gekozen periode', () => {
  it.each<[string, unknown]>([
    ['geen periode', undefined], ['null', null], ['een lege periode', {}], ['twee lege velden', { van: '', tot: '' }], ['velden zonder waarde', { van: null, tot: 0 }],
    ['een tekst in plaats van een periode', DI], ['een lijst in plaats van een periode', [DI, DI]],
  ])('%s: het hele bestand telt', async (_wat, periode) => {
    expect((await voorbeeld({ periode })).importedDates).toEqual([MA, DI, WO]);
  });

  it.each<[string, unknown, string[]]>([
    ['alleen een begin', { van: DI }, [DI, WO]], ['alleen een einde', { tot: DI }, [MA, DI]], ['één dag', { van: DI, tot: DI }, [DI]],
    ['net te vroeg begonnen en op de eerste dag gedaan', { van: '2026-11-01', tot: MA }, [MA]], ['ruimer dan het bestand', { van: '2026-01-01', tot: '2026-12-31' }, [MA, DI, WO]],
  ])('%s: alleen de gekozen dagen tellen, en het bestand houdt zijn eigen begin en einde', async (_wat, periode, dagen) => {
    expect(await voorbeeld({ periode })).toMatchObject({
      importedDays: dagen.length, importedDates: dagen, startDate: dagen[0], endDate: dagen.at(-1), fileStartDate: MA, fileEndDate: WO, plan: { dagenInMatrix: dagen.length, periode: { van: dagen[0], tot: dagen.at(-1) } },
    });
  });

  // De import kiest zijn dagen met dezelfde code als het voorbeeld: allebei zien ze dezelfde dagen, of geen van beide.
  describe.each([['het voorbeeld', VOORBEELD], ['de import', IMPORT]])('%s weigert', (_wat, adres) => {
    const VORM = 'Ongeldige periode: gebruik datums in het formaat YYYY-MM-DD.';
    it.each<[string, unknown]>([
      ['een dag zonder nul ervoor', '2026-11-2'], ['de Belgische schrijfwijze', '02/11/2026'], ['een dag met een uur', `${MA}T00:00:00`], ['een spatie ervoor', ` ${MA}`], ['een getal', 20261102], ['een lijst', [MA]],
    ])('een periode met %s, als begin en als einde, en leest niets', async (_vorm, dag) => {
      const stappen = await volg();
      expect(await vraag({ adres, periode: { van: dag, tot: WO } })).toEqual(FOUT(VORM));
      expect(await vraag({ adres, periode: { van: MA, tot: dag } })).toEqual(FOUT(VORM));
      expect(await vraag({ adres, periode: { tot: dag } })).toEqual(FOUT(VORM));
      expect(stappen).toEqual([]);
    });

    it.each<[string, unknown, string]>([
      ['een begin na het einde', { van: WO, tot: DI }, 'Ongeldige periode: de begindatum ligt na de einddatum.'],
      ['een periode voor het bestand', { tot: '2026-11-01' }, 'Geen dagen binnen de gekozen periode, het bestand loopt van 02/11/2026 t/m 04/11/2026.'],
      ['een periode na het bestand', { van: '2026-11-05', tot: '2026-11-30' }, 'Geen dagen binnen de gekozen periode, het bestand loopt van 02/11/2026 t/m 04/11/2026.'],
    ])('%s', async (_soort, periode, reden) => {
      expect(await vraag({ adres, periode })).toEqual(FOUT(reden));
    });

    it('een bestand waarin een dag twee keer staat', async () => {
      expect(await vraag({ adres, rijen: [[MA, '12'], [DI, '12'], [MA, '14']] })).toEqual(FOUT('Dubbele datumrijen in de praktijk-tab: 2026-11-02. Elke datum hoort één rij te hebben, verwijder de dubbele rij en importeer opnieuw.'));
    });
  });

  it.each<[string, string[]]>([['door elkaar', [DI, MA, WO]], ['aflopend', [WO, DI, MA]], ['pas op het einde door elkaar', [MA, WO, DI]]])(
    'staan de dagen %s in het bestand, dan zijn het begin en het einde de eerste en de laatste rij, en is er geen verschil per chauffeur', async (_hoe, dagen) => {
      const gelezen = mem.planningLezingen;
      const uit = await voorbeeld({ rijen: dagen.map((dag): Rij => RIJEN.find((rij) => rij[0] === dag)!) });
      expect(uit).toMatchObject({ importedDates: dagen, startDate: dagen[0], endDate: dagen[2], fileStartDate: dagen[0], fileEndDate: dagen[2], generatedShifts: 6, plan: null, codeWijzigingen: null });
      expect(mem.planningLezingen).toBe(gelezen);
    });

  it('kwam een dag toch twee keer voorbij de lezer van de Excel, dan is er geen verschil per chauffeur', async () => {
    vang(await import('../../api/_lib/matrixXlsx.js'), 'parsePlanningMatrixXlsxMetWaarschuwingen', async () => ({ rows: [matrixrij(MA, { 'An Evens': '12' }), matrixrij(MA, { 'Bo Evens': '14' })], waarschuwingen: [] }));
    expect(await voorbeeld()).toMatchObject({ importedDates: [MA, MA], generatedShifts: 2, plan: null, codeWijzigingen: null });
  });
});

describe('wat er al staat', () => {
  const NIET_GELEZEN = 'Import-voorbeeld: de grens van de planning is niet gelezen, het voorbeeld rekent met de laatste matrixrij.';
  const BUITEN = (grens: string, matrix = `${VROEGER} t/m ${LATER}`) => `Import-voorbeeld: de grens van de planning (${grens}) valt buiten de gelezen matrix (${matrix}), het voorbeeld rekent met de laatste matrixrij.`;
  /** De laatste dag met een dienst, of een lezing die mislukt. De eerste dag die erbij komt, telt hier niet. */
  const zetGrens = async (laatste: string | null | Error) => vang(await opslag(), 'getPlanningMatrixGrenzen', async () => { if (laatste instanceof Error) throw laatste; return { eerste: '2000-01-01', laatste }; });

  it.each<[string, string | null, string, boolean]>([
    // de laatste dag met een dienst, wat het voorbeeld als einde toont, en of dat in het logboek van de server komt
    ['de dag voor de eerste rij', '2026-10-29', LATER, true], ['de eerste rij zelf', VROEGER, VROEGER, false], ['een rij ertussen', DI, DI, false], ['een dag ertussen zonder rij', '2026-11-05', '2026-11-05', false],
    ['de laatste rij zelf', LATER, LATER, false], ['de dag na de laatste rij', '2026-11-10', LATER, true], ['geen enkele', null, LATER, false],
  ])('de planning loopt tot de laatste dag met een dienst: %s', async (_welke, grens, einde, buiten) => {
    await zetGrens(grens);
    const logboek = buiten ? [['warn', BUITEN(grens!)]] : [];
    expect(await voorbeeld({ logboek })).toMatchObject({ existingStart: VROEGER, existingEnd: einde, replacedExistingDays: 1, retainedDays: 2 });
  });

  it('is die dag niet te lezen, dan telt de laatste rij, met de fout in het logboek van de server', async () => {
    await zetGrens(new Error('verbinding weg'));
    expect(await voorbeeld({ logboek: [['warn', NIET_GELEZEN, new Error('verbinding weg')]] })).toMatchObject({ existingStart: VROEGER, existingEnd: LATER });
  });

  it('staat er nog niets, dan is er geen begin en geen einde', async () => {
    mem.planningMatrix = [];
    const LEEG = { existingStart: null, existingEnd: null, replacedExistingDays: 0, retainedDays: 0, chauffeursNieuw: [], chauffeursVerdwenen: [] };
    await zetGrens(null);
    expect(await voorbeeld()).toMatchObject(LEEG);
    await zetGrens(DI);
    expect(await voorbeeld({ logboek: [['warn', BUITEN(DI, 'leeg t/m leeg')]] })).toMatchObject(LEEG);
  });

  it('de eerste en de laatste dag van het bestand worden mee vervangen, de dag ervoor en de dag erna blijven staan', async () => {
    mem.planningMatrix = ['2026-11-05', WO, MA, '2026-11-01'].map((dag) => matrixrij(dag, {}));
    expect(await voorbeeld()).toMatchObject({ replacedExistingDays: 2, retainedDays: 2 });
    expect(await voorbeeld({ periode: { van: DI, tot: DI } })).toMatchObject({ replacedExistingDays: 0, retainedDays: 4 });
  });

  it('slaat het bestand een dag over, dan vervangt de import die mee: het voorbeeld toont wat er die dag wegvalt', async () => {
    const uit = await voorbeeld({ rijen: ZONDER_DINSDAG });
    expect(uit).toMatchObject({ importedDates: [MA, WO], replacedExistingDays: 1, retainedDays: 2, plan: { totaal: { chauffeurs: 3, dagen: 5, erbij: 4, weg: 1, gewijzigd: 0 } } });
    expect(uit.plan.chauffeurs.find((c: any) => c.id === AN).dagen).toContainEqual({ dag: DI, was: ['dienst 12, 08:00 tot 16:00'], wordt: [], soort: 'weg' });
    expect(uit.codeWijzigingen).toEqual([{ dag: DI, code: 'EEK6', nu: ['Cas Evens'], straks: [] }]);
  });

  it('het verschil per chauffeur gaat over diezelfde dagen: wat er op de eerste en de laatste al zo staat, verandert niet, en wat ernaast staat telt niet mee', async () => {
    mem.planning = ['2026-11-01', MA, WO, '2026-11-05'].map((dag) => dienst(dag, BO, '14', '10:00', '18:00'));
    const { plan } = await voorbeeld({ namen: ['Bo Evens'], rijen: [[MA, '14'], [DI, '14'], [WO, '14']] });
    expect(plan.chauffeurs).toEqual([{ id: BO, naam: 'Bo Evens', dagen: [{ dag: DI, was: [], wordt: ['dienst 14, 10:00 tot 18:00'], soort: 'erbij' }] }]);
  });

  it('rijdt een dienst op andere uren op het dagtype dat de kalender voor die dag geeft, dan toont het verschil die uren', async () => {
    mem.dagtypeKalender = [{ datum: DI, typedag: '32', maxVerlof: 1, bron: 'csv' }];
    mem.services = mem.services.map((d: any) => (d.serviceNumber === '12' ? { ...d, varianten: [{ dagtypes: ['32'], startTime: '09:00', endTime: '15:00' }] } : d));
    const { plan } = await voorbeeld({ namen: ['An Evens'], rijen: [[MA, '12'], [DI, '12']] });
    expect(plan.chauffeurs).toEqual([{ id: AN, naam: 'An Evens', dagen: [
      { dag: MA, was: [], wordt: ['dienst 12, 08:00 tot 16:00'], soort: 'erbij' }, { dag: DI, was: ['dienst 12, 08:00 tot 16:00'], wordt: ['dienst 12, 09:00 tot 15:00'], soort: 'gewijzigd' },
    ] }]);
  });
});

describe('wat de import tegenhoudt', () => {
  const LIJSTEN = ['unknownCodes', 'unmatchedDrivers', 'verlofConflicts', 'dienstConflicten'];
  it.each<[string, () => void, Vraag, string]>([
    ['een code die niemand kent', () => {}, { rijen: [[MA, 'xyz', '14']] }, 'unknownCodes'],
    ['een chauffeur zonder account', () => {}, { namen: [...NAMEN, 'Iemand Anders'], rijen: [[MA, '12', '14', 'vrij', '15']] }, 'unmatchedDrivers'],
    ['verlof op een dag met een dienst', () => { mem.leave = [verlof(AN, MA, MA)]; }, {}, 'verlofConflicts'],
    ['verlof op een dag met een dienst, pas na een ruil', () => { mem.leave = [verlof(CAS, MA, MA)]; mem.swaps = [ruil()]; }, {}, 'verlofConflicts'],
    ['twee diensten op één dag, na een ruil', () => { mem.swaps = [ruil({ targetDriverId: BO })]; }, {}, 'dienstConflicten'],
  ])('%s: op zich genoeg, dan is er geen verschil per chauffeur en wordt de planning van nu niet gelezen', async (_wat, zet, vraagje, lijst) => {
    zet();
    const gelezen = mem.planningLezingen;
    const uit = await voorbeeld(vraagje);
    expect(LIJSTEN.map((naam) => [naam, uit[naam].length])).toEqual(LIJSTEN.map((naam) => [naam, naam === lijst ? 1 : 0]));
    expect(uit).toMatchObject({ success: true, plan: null, codeWijzigingen: null, existingStart: VROEGER, startDate: MA });
    expect(mem.planningLezingen).toBe(gelezen);
  });

  it('verlof op een dag met een dienst: wat al in de Excel staat apart van wat pas door een ruil ontstaat', async () => {
    mem.leave = [verlof(AN, DI, DI), verlof(CAS, MA, MA)];
    mem.swaps = [ruil()];
    const botsing = (driverId: string, driverName: string, date: string) => ({ driverId, driverName, date, serviceNumber: '12', leaveStart: date, leaveEnd: date });
    const [uitDeRuil, uitDeExcel] = [botsing(CAS, 'Cas Evens', MA), botsing(AN, 'An Evens', DI)];
    expect(await voorbeeld()).toMatchObject({ verlofConflicts: [uitDeRuil, uitDeExcel], matrixVerlofConflicts: [uitDeExcel], ruilVerlofConflicts: [uitDeRuil] });
  });
});

describe('per chauffeur, na de ruilen', () => {
  it('telt de rijen zoals ze er na de import staan: wie een dienst weggaf heeft er een minder, desnoods geen, en wie ze overnam een meer', async () => {
    const cijfers = (driverId: string, driverName: string, shiftsGenerated: number, servicesMatched: number) => ({ driverName, driverId, daysWithCode: 2, shiftsGenerated, servicesMatched, absences: 2 - servicesMatched, servicesWithoutSegments: 0 });
    const rijen: Rij[] = [[MA, '12', 'vrij', 'vrij'], [DI, '15', '14', 'vrij']];
    expect((await voorbeeld({ rijen })).perDriver).toEqual([cijfers(AN, 'An Evens', 2, 2), cijfers(BO, 'Bo Evens', 1, 1), cijfers(CAS, 'Cas Evens', 0, 0)]);
    mem.swaps = [ruil(), ruil({ id: 's-2', requesterId: BO, shiftDate: DI, shiftLine: '14' })];
    expect(await voorbeeld({ rijen })).toMatchObject({
      perDriver: [cijfers(AN, 'An Evens', 1, 2), cijfers(BO, 'Bo Evens', 0, 1), cijfers(CAS, 'Cas Evens', 2, 0)], generatedShifts: 3,
      reappliedSwaps: { applied: 2, skipped: 0 }, ruilenNietToepasbaar: [], plan: { ruilen: { toegepast: 2, nietToepasbaar: 0, lijst: [] } },
    });
  });

  it('is een dienst intussen van iemand anders, dan noemt het voorbeeld de ruil die vervalt', async () => {
    mem.swaps = [ruil({ requesterId: BO })];
    const gemist = [{ id: 's-1', van: 'Bo Evens', naar: 'Cas Evens', dienst: '12', dag: MA, been: 'aangeboden', dienstBij: ['An Evens'] }];
    expect(await voorbeeld()).toMatchObject({ reappliedSwaps: { applied: 0, skipped: 1, nietToepasbaar: gemist }, ruilenNietToepasbaar: gemist, plan: { ruilen: { toegepast: 0, nietToepasbaar: 1, lijst: gemist } } });
  });
});

describe('wie erbij komt en wie verdwijnt', () => {
  const [ZESTIG, EENENZESTIG, HONDERD] = ['2026-09-03', '2026-09-02', '2026-07-25'];
  /** Wat er al staat: op elke dag de drie van het bestand, en iemand die er niet meer in voorkomt. */
  const zetWeg = (...wie: Array<[dag: string, naam: string]>) => { mem.planningMatrix = wie.map(([dag, naam]) => matrixrij(dag, { ...Object.fromEntries(NAMEN.map((n) => [n, 'vrij'])), [naam]: '12' })); };
  const weg = async (keuze: Vraag = {}) => { const uit = await voorbeeld(keuze); expect(uit.chauffeursNieuw).toEqual([]); return uit.chauffeursVerdwenen.map((c: any) => `${c.naam} ${c.laatste}`); };

  it('vergelijkt met de zestig dagen voor het bestand: de zestigste telt nog mee, de eerste dag van het bestand niet', async () => {
    zetWeg([HONDERD, 'Honderd Dagen'], [EENENZESTIG, 'Eenenzestig Dagen'], [ZESTIG, 'Zestig Dagen'], ['2026-11-01', 'De Dag Ervoor'], [MA, 'De Eerste Dag'], [LATER, 'Een Dag Erna']);
    expect(await weg()).toEqual(['De Dag Ervoor 2026-11-01', `Zestig Dagen ${ZESTIG}`]);
    // Met een later begin schuiven de zestig dagen mee op.
    expect(await weg({ periode: { van: DI } })).toEqual(['De Dag Ervoor 2026-11-01', `De Eerste Dag ${MA}`]);
  });

  it('staat er in die zestig dagen niets, dan met de vorige versie van dezelfde dagen, de eerste en de laatste meegeteld', async () => {
    zetWeg([EENENZESTIG, 'Eenenzestig Dagen'], [MA, 'De Eerste Dag'], [WO, 'De Laatste Dag'], ['2026-11-05', 'De Dag Erna']);
    expect(await weg()).toEqual([`De Eerste Dag ${MA}`, `De Laatste Dag ${WO}`]);
    zetWeg([EENENZESTIG, 'Eenenzestig Dagen'], ['2026-11-05', 'De Dag Erna']);
    expect(await weg()).toEqual([]);
    // Ook met een dag die het bestand overslaat: de import vervangt die mee.
    zetWeg([DI, 'Een Dag Ertussen']);
    expect(await weg({ rijen: ZONDER_DINSDAG })).toEqual([`Een Dag Ertussen ${DI}`]);
  });

  it('dezelfde naam in een andere schrijfwijze is dezelfde chauffeur', async () => {
    mem.planningMatrix = [matrixrij(VROEGER, { 'Evens An': '12', 'BO EVENS': '14', 'Évens,  Cäs': 'vrij' })];
    expect(await voorbeeld()).toMatchObject({ chauffeursNieuw: [], chauffeursVerdwenen: [] });
  });

  it.each([['de oudste dag eerst', 1], ['de nieuwste dag eerst', -1]])('wie verdwijnt, staat er met de laatste dag en de eerste schrijfwijze van die dag: %s', async (_volgorde, richting) => {
    mem.planningMatrix = [matrixrij('2026-10-28', { 'Dirk Evens': '12' }), matrixrij('2026-10-29', { 'Dirk Evens': '12' }), matrixrij(VROEGER, { 'Evens Dirk': '12', 'DIRK EVENS': 'vrij' })].sort((a, b) => richting * a.source_date.localeCompare(b.source_date));
    expect(await voorbeeld()).toMatchObject({ chauffeursNieuw: ['An Evens', 'Bo Evens', 'Cas Evens'], chauffeursVerdwenen: [{ naam: 'Evens Dirk', laatste: VROEGER }] });
  });

  it('wie verdwijnt staat op naam, met hoofdletters en kleine letters door elkaar. Wie erbij komt: eerst de hoofdletters', async () => {
    const door = { 'zita Evens': '12', 'Bert Evens': '14', 'anna Evens': '15' };
    mem.planningMatrix = [matrixrij(VROEGER, door)];
    expect((await voorbeeld()).chauffeursVerdwenen.map((c: any) => c.naam)).toEqual(['anna Evens', 'Bert Evens', 'zita Evens']);
    mem.planningMatrix = [matrixrij(VROEGER, { 'An Evens': '12' })];
    expect(await voorbeeld({ namen: Object.keys(door), rijen: [[MA, ...Object.values(door)]] })).toMatchObject({ chauffeursNieuw: ['Bert Evens', 'anna Evens', 'zita Evens'], chauffeursVerdwenen: [{ naam: 'An Evens', laatste: VROEGER }] });
  });

  it.each<[string, unknown]>([['geen namen', null], ['een lijst', ['An Evens', 'Dirk Evens']], ['een tekst', 'Dirk Evens']])('een oude rij met %s telt als een dag zonder chauffeurs', async (_wat, assignments) => {
    mem.planningMatrix = [matrixrij(VROEGER, assignments)];
    expect(await voorbeeld()).toMatchObject({ chauffeursNieuw: NAMEN, chauffeursVerdwenen: [] });
  });
});

describe('ziek in de Excel zonder ziekteperiode in het portaal', () => {
  // Alleen vandaag en later. De dag begint om middernacht in Brussel, niet in Londen.
  it.each<[string, string, string[]]>([
    ['een seconde voor middernacht in de zomer', '2026-06-15T21:59:59Z', ['2026-06-15 2', `${DI} 2`]], ['middernacht in de zomer', '2026-06-15T22:00:00Z', ['2026-06-16 1', `${DI} 2`]],
    ['een seconde voor middernacht in de winter', '2026-11-03T22:59:59Z', [`${DI} 2`]], ['middernacht in de winter', '2026-11-03T23:00:00Z', [`${WO} 1`]],
  ])('%s', async (_wanneer, klok, reeksen) => {
    vi.setSystemTime(new Date(klok));
    const { ziekTeRegistreren } = await voorbeeld({ rijen: ['2026-06-15', '2026-06-16', DI, WO].map((dag): Rij => [dag, 'ziek']) });
    expect(ziekTeRegistreren.map((reeks: any) => `${reeks.van} ${reeks.dagen}`)).toEqual(reeksen);
  });

  it('wie in het portaal al ziek gemeld is, staat er niet meer bij', async () => {
    mem.leave = [verlof(AN, MA, DI, 'ziekte')];
    expect((await voorbeeld({ rijen: [[MA, 'ziek', 'ziek'], [DI, 'ziek', 'vrij']] })).ziekTeRegistreren).toEqual([{ userId: BO, naam: 'Bo Evens', van: MA, tot: MA, dagen: 1, actief: true, ambigu: false }]);
  });
});

describe('het hele antwoord, veld voor veld en in dezelfde volgorde', () => {
  it('met alles wat opvalt maar de import niet tegenhoudt', async () => {
    mem.services.push({ id: 'd7', serviceNumber: '99', startTime: '', endTime: '' });
    mem.planningCodes.push({ code: 'bur', category: 'service', description: 'Bureau', countsAsShift: true });
    mem.leave = [verlof(BO, MA, MA, 'ziekte'), verlof(BO, DI, DI)];
    // Eén overname lukt, een andere geeft een gedeelde bureaudienst, en twee ruilen kunnen niet meer.
    mem.swaps = [ruil(), ruil({ id: 's-2', requesterId: BO, targetDriverId: AN, shiftDate: DI, shiftLine: '99' }), ruil({ id: 's-3', shiftDate: WO, shiftLine: 'BUR' }), ruil({ id: 's-4', requesterId: BO, shiftDate: DI })];
    // Dienst 99 rijdt alleen in het bestand, dienst 88 nergens: de controle gaat over het bestand.
    mem.coverageExpectations = { schooldag: ['12', '14', '99', '88'] };
    // Op de eerste gekozen dag is de cel van Cas leeg: het voorbeeld telt de chauffeurs van die dag.
    const rijen: Rij[] = [['2026-11-01', 'vrij', 'vrij', 'vrij'], [MA, '12', '14'], [DI, '12', 'EEK6', 'ziek'], [WO, 'BUR', '99', 'BUR'], ['2026-11-05', '12', '14', '15']];
    const cijfers = (driverName: string, driverId: string, daysWithCode: number, shiftsGenerated: number, servicesMatched: number, absences: number, servicesWithoutSegments: number) => ({ driverName, driverId, daysWithCode, shiftsGenerated, servicesMatched, absences, servicesWithoutSegments });
    const afwezig = (date: string, serviceNumber: string) => ({ driverId: BO, driverName: 'Bo Evens', date, serviceNumber, leaveStart: date, leaveEnd: date });
    const gemist = [
      { id: 's-2', van: 'Bo Evens', naar: 'An Evens', dienst: '99', dag: DI, been: 'aangeboden', dienstBij: [], handmatig: false },
      { id: 's-4', van: 'Bo Evens', naar: 'Cas Evens', dienst: '12', dag: DI, been: 'aangeboden', dienstBij: ['An Evens'], handmatig: false },
    ];
    const erbij = (wordt: string) => [{ dag: MA, was: [], wordt: [wordt], soort: 'erbij' }];
    expect(await vraag({ rijen, achteraan: ['Vergeten Chauffeur'], periode: { van: MA, tot: WO } })).toEqual([200, JSON.stringify({
      success: true, importedDays: 3, detectedDrivers: 2, generatedShifts: 3, matchedServices: 4, skippedAbsences: 1,
      startDate: MA, endDate: WO, fileStartDate: '2026-11-01', fileEndDate: '2026-11-05', importedDates: [MA, DI, WO],
      existingStart: VROEGER, existingEnd: LATER, replacedExistingDays: 1, retainedDays: 2,
      verlofConflicts: [], dienstConflicten: [], matrixVerlofConflicts: [], ruilVerlofConflicts: [],
      verlofBijCodediensten: [afwezig(DI, 'EEK6')],
      gedeeldeCodediensten: [{ date: WO, dienst: 'BUR', kolommen: ['An Evens', 'Cas Evens'], ruilen: [{ id: 's-3', dienst: 'BUR', van: 'An Evens', naar: 'Cas Evens' }] }],
      ziekteDiensten: [afwezig(MA, '14')],
      unknownCodes: [], unmatchedDrivers: [], controleMelding: 'Controleer de diensten zonder geldige uren in het Dienstoverzicht (99).', servicesWithoutSegments: ['99'],
      perDriver: [cijfers('An Evens', AN, 3, 1, 2, 1, 0), cijfers('Bo Evens', BO, 3, 1, 2, 1, 1), cijfers('Cas Evens', CAS, 2, 1, 0, 2, 0)],
      reappliedSwaps: { applied: 1, skipped: 2, alVerwerkt: 0, opBord: 1, nietToepasbaar: gemist }, ruilenNietToepasbaar: gemist,
      plan: {
        diensten: 3, dagenInMatrix: 3, periode: { van: MA, tot: WO }, ruilen: { toegepast: 1, nietToepasbaar: 2, lijst: gemist },
        chauffeurs: [{ id: BO, naam: 'Bo Evens', dagen: erbij('dienst 14, 10:00 tot 18:00') }, { id: CAS, naam: 'Cas Evens', dagen: erbij('dienst 12, 08:00 tot 16:00') }],
        totaal: { chauffeurs: 2, dagen: 2, erbij: 2, weg: 0, gewijzigd: 0 },
      },
      codeWijzigingen: [{ dag: DI, code: 'EEK6', nu: ['Cas Evens'], straks: ['Bo Evens'] }, { dag: WO, code: 'BUR', nu: [], straks: ['An Evens', 'Cas Evens'] }],
      parserWaarschuwingen: ['Kolom "Vergeten Chauffeur" staat ná de "aantal"-kolom en wordt niet geïmporteerd, staat daar een chauffeur, verplaats de kolom dan vóór "aantal" en importeer opnieuw.'],
      chauffeursNieuw: ['Cas Evens'], chauffeursVerdwenen: [{ naam: 'Dirk Evens', laatste: VROEGER }],
      ziekTeRegistreren: [{ userId: CAS, naam: 'Cas Evens', van: DI, tot: DI, dagen: 1, actief: true, ambigu: false }],
      verwachtingsCheck: [{ dayType: 'schooldag', dagen: 3, nooitGereden: ['88'], nietVerwacht: [] }],
    })]);
  });

  it('van een portaal waar nog niets staat, met een bestand van één dag', async () => {
    mem.planningMatrix = [];
    mem.planning = [];
    expect(await vraag({ namen: ['An Evens'], rijen: [[MA, '12']] })).toEqual([200, JSON.stringify({
      success: true, importedDays: 1, detectedDrivers: 1, generatedShifts: 1, matchedServices: 1, skippedAbsences: 0,
      startDate: MA, endDate: MA, fileStartDate: MA, fileEndDate: MA, importedDates: [MA],
      existingStart: null, existingEnd: null, replacedExistingDays: 0, retainedDays: 0,
      verlofConflicts: [], dienstConflicten: [], matrixVerlofConflicts: [], ruilVerlofConflicts: [], verlofBijCodediensten: [], gedeeldeCodediensten: [], ziekteDiensten: [],
      unknownCodes: [], unmatchedDrivers: [], servicesWithoutSegments: [],
      perDriver: [{ driverName: 'An Evens', driverId: AN, daysWithCode: 1, shiftsGenerated: 1, servicesMatched: 1, absences: 0, servicesWithoutSegments: 0 }],
      reappliedSwaps: { applied: 0, skipped: 0, alVerwerkt: 0, opBord: 0, nietToepasbaar: [] }, ruilenNietToepasbaar: [],
      plan: {
        diensten: 1, dagenInMatrix: 1, periode: { van: MA, tot: MA }, ruilen: { toegepast: 0, nietToepasbaar: 0, lijst: [] },
        chauffeurs: [{ id: AN, naam: 'An Evens', dagen: [{ dag: MA, was: [], wordt: ['dienst 12, 08:00 tot 16:00'], soort: 'erbij' }] }], totaal: { chauffeurs: 1, dagen: 1, erbij: 1, weg: 0, gewijzigd: 0 },
      },
      codeWijzigingen: [], parserWaarschuwingen: [], chauffeursNieuw: [], chauffeursVerdwenen: [], ziekTeRegistreren: [], verwachtingsCheck: [],
    })]);
  });
});

describe('als er iets misloopt', () => {
  const STUK = new Error('verbinding weg');
  const TRAAG = 'Import-voorbeeld: de planning kwam niet binnen het budget, het voorbeeld gaat door zonder het verschil per chauffeur.';
  const PLAN = 'Import-voorbeeld: het verschil per chauffeur berekenen is mislukt, het voorbeeld gaat door met de tellingen.';
  const CODES = 'Import-voorbeeld: de verdeling van de codediensten kon niet worden vergeleken.';

  it.each<[string, () => Promise<unknown>, unknown[]]>([
    ['de planning van nu is niet te lezen', async () => { throw STUK; }, ['error', PLAN, STUK]],
    ['de planning van nu komt niet', () => new Promise(() => {}), ['warn', TRAAG]],
    ['de planning van nu komt te laat', () => new Promise((klaar) => setTimeout(klaar, 80, [])), ['warn', TRAAG]],
    ['de planning van nu komt te laat, en is dan niet te lezen', () => new Promise((_, mislukt) => setTimeout(mislukt, 80, STUK)), ['warn', TRAAG]],
    ['in de planning van nu staat een rij waar niets in zit', async () => [null], ['error', PLAN, expect.any(TypeError)]],
  ])('%s: het voorbeeld komt toch, met alles behalve het verschil per chauffeur', async (_wat, lees, regel) => {
    const gewoon = await voorbeeld();
    expect(gewoon.plan.totaal).toEqual({ chauffeurs: 3, dagen: 5, erbij: 5, weg: 0, gewijzigd: 0 });
    vi.stubEnv('IMPORT_PLAN_BUDGET_MS', '20');
    vang(await opslag(), PLANNING, lees);
    expect(await voorbeeld({ logboek: [regel] })).toEqual({ ...gewoon, plan: null });
    // Wat te laat komt, stoort niets meer.
    await new Promise((klaar) => setTimeout(klaar, 90));
    expect(geschreven()).toEqual([regel]);
  });

  it('zijn de codediensten niet te vergelijken, dan komt het voorbeeld toch, met het verschil per chauffeur, of zonder allebei', async () => {
    const gewoon = await voorbeeld();
    expect(gewoon.codeWijzigingen).toEqual([{ dag: DI, code: 'EEK6', nu: ['Cas Evens'], straks: ['Bo Evens'] }]);
    mem.planningMatrix = mem.planningMatrix.map((rij) => (rij.source_date === DI ? { ...rij, assignments: null } : rij));
    expect(await voorbeeld({ logboek: [['error', CODES, expect.any(TypeError)]] })).toEqual({ ...gewoon, codeWijzigingen: null });
    // Is ook de planning van nu niet te lezen, dan staan beide regels in het logboek.
    vang(await opslag(), PLANNING, async () => { throw STUK; });
    expect(await voorbeeld({ logboek: [['error', CODES, expect.any(TypeError)], ['error', PLAN, STUK]] })).toEqual({ ...gewoon, codeWijzigingen: null, plan: null });
  });

  it.each<[string | undefined, number]>([[undefined, 8000], ['', 8000], ['0', 8000], ['-20', 8000], ['snel', 8000], ['Infinity', 8000], ['4321', 4321]])(
    'de instelling %s: het voorbeeld wacht hoogstens %i ms op de planning van nu, en laat geen klok lopen', async (instelling, ms) => {
      vi.stubEnv('IMPORT_PLAN_BUDGET_MS', instelling);
      const [gezet, gestopt] = [vi.spyOn(globalThis, 'setTimeout'), vi.spyOn(globalThis, 'clearTimeout')];
      spionnen.push(gezet, gestopt);
      await voorbeeld();
      const klokken = gezet.mock.calls.flatMap(([, duur], i) => (duur === 8000 || duur === 4321 ? [[duur, gezet.mock.results[i].value]] : []));
      expect(klokken.map(([duur]) => duur)).toEqual([ms]);
      expect(gestopt.mock.calls.filter(([klok]) => klok === klokken[0][1])).toHaveLength(1);
    });

  it('is de dagtypekalender niet te lezen, dan komt het voorbeeld toch, met een regel in het logboek van de server', async () => {
    const gewoon = await voorbeeld();
    vang(await opslag(), VERWACHT[1], async () => { throw STUK; });
    expect(await voorbeeld({ logboek: [['warn', 'Dagtypekalender niet gelezen:', STUK.message]] })).toEqual(gewoon);
  });

  it.each([BRON, NU[0], ...CONTROLE, VERWACHT[0], VERWACHT[2]])('mislukt %s, dan is het antwoord een storing, met de fout alleen in het logboek van de server', async (stap) => {
    vang(await opslag(), stap, async () => { throw STUK; });
    expect(await vraag({ logboek: [['error', 'Import-voorbeeld maken is mislukt.', STUK]] })).toEqual([500, '{"error":"Import-voorbeeld maken is mislukt."}']);
  });
});
