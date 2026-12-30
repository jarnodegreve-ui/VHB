// @vitest-environment node
import { isDeepStrictEqual } from 'node:util';
import { baseUrl, KLOK_ISO, mem, tik } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// De planner leest een Excel in en kiest een periode. Die periode is een harde grens: er verandert
// geen enkele dag erbuiten, en zonder volledige periode verandert er niets. Zegt een test zelf geen
// periode, dan is ze de eerste tot en met de laatste dag van het bestand. De volgorde is de bescherming: eerst alles nakijken, dan de stand van nu in
// een herstelpunt, en dan pas vervangen. De historiek, het logboek en de seintjes komen daarna.
//
// Elders staan de keuze van de dagen en het ingepakte bestand (importVoorbeeld.test.ts en
// planning.test.ts), dubbele diensten en codediensten na een ruil (importDienstnummers.test.ts en
// ruilketenExport.test.ts) en het terugzetten van een herstelpunt (backup.test.ts).
const IMPORT = '/api/planning-matrix/import';
/** Het bestand: maandag tot en met woensdag. Er staat al planning ervoor, erin en erna. */
const [VROEGER, MA, DI, WO, LATER] = ['2026-10-30', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-09'];
type Rij = [dag: string, ...codes: string[]];
const NAMEN = ['An Evens', 'Bo Evens', 'Cas Evens', 'Dirk Evens'];
/** Dienst 16 heeft geen uren in het dienstoverzicht. Dirk heeft woensdag niets in zijn kolom. */
const RIJEN: Rij[] = [[MA, '12', '14', 'vrij', 'ziek'], [DI, '12', 'EEK6', '15', '16'], [WO, 'vrij', '14', '15', '']];

// Lange nummers, zoals in het echt.
const [AN, BO, CAS, DIRK, TOON] = ['1772800000007', '1772800000006', '1772800000005', '1772800000004', '1772800000001'];
const account = (id: string, name: string, velden: Record<string, unknown> = {}) => ({ id, name, email: `${id}@voorbeeld.test`, role: 'chauffeur', isActive: true, ...velden });
const matrixrij = (dag: string, assignments: unknown, day_type = '') => ({ id: `m-${dag}`, source_date: dag, day_type, assignments, raw_row: '' });
const UREN: Record<string, [string, string]> = { 12: ['08:00', '16:00'], 14: ['10:00', '18:00'], 15: ['11:00', '19:00'] };
const dienst = (date: string, driverId: string, line: string) => ({ id: `${date}-${driverId}-${line}-1`, date, startTime: UREN[line][0], endTime: UREN[line][1], line, busNumber: '', loopnr: '', driverId });
const verlof = (userId: string, startDate: string, endDate: string, type = 'betaald_verlof') => ({ id: `l-${userId}-${startDate}`, userId, startDate, endDate, type, status: 'approved', comment: '', createdAt: '2026-10-01T08:00:00Z' });
/** Een goedgekeurde overname. Zonder meer: An geeft maandag dienst 12 aan Bo, die dan al dienst 14 heeft. */
const ruil = (velden: Record<string, unknown> = {}) => ({
  id: 's-1', shiftId: '', requesterId: AN, targetDriverId: BO, status: 'approved', reason: '', createdAt: '2026-10-01T08:00:00Z', decidedAt: '2026-10-02T08:00:00Z',
  swapType: 'overname', shiftDate: MA, shiftLine: '12', ...velden,
});

/** Wat er voor de import staat. De matrix hoeft niet per dag gesorteerd te zijn. Vrijdag staat er een dagtype bij, en bij de dienst van Bo een loopnummer. */
const MATRIX = [
  matrixrij(DI, { 'An Evens': 'vrij', 'Cas Evens': '12', 'Dirk Evens': '14' }),
  matrixrij(LATER, { 'An Evens': '12', 'Bo Evens': 'vrij' }),
  matrixrij(VROEGER, { 'An Evens': 'vrij', 'Bo Evens': '14', 'Dirk Evens': '12' }, '25'),
];
const PLANNING = [{ ...dienst(VROEGER, BO, '14'), loopnr: '3' }, dienst(VROEGER, DIRK, '12'), dienst(DI, DIRK, '14'), dienst(DI, CAS, '12'), dienst(LATER, AN, '12')];
/** Wat het bestand geeft: de rijen zoals ze gelezen worden, en de diensten met uren die eruit komen. */
const GELEZEN = RIJEN.map(([dag, ...codes], i) => ({
  id: `${dag}-${i + 1}`, source_date: dag, day_type: '', raw_row: `xlsx:praktijk:r${i + 1}`,
  assignments: Object.fromEntries(NAMEN.map((naam, kolom) => [naam, codes[kolom]]).filter(([, code]) => code)),
}));
const DIENSTEN = [dienst(MA, AN, '12'), dienst(MA, BO, '14'), dienst(DI, AN, '12'), dienst(DI, CAS, '15'), dienst(WO, BO, '14'), dienst(WO, CAS, '15')];
const HERSTELPUNT = { createdAt: KLOK_ISO, matrixRows: MATRIX, planning: PLANNING };
const HISTORIEK = {
  id: String(Date.parse(KLOK_ISO)), createdAt: KLOK_ISO, importedDays: 3, detectedDrivers: 4, generatedShifts: 6, matchedServices: 7, skippedAbsences: 1, unknownCodes: [], unmatchedDrivers: [],
  filename: 'november.xlsx', importedBy: 'Pieter Planner', periodStart: MA, periodEnd: WO, fileStart: MA, fileEnd: WO, snapshotPath: 'snapshots/snap-1.json',
};
/** De regel in het logboek van het portaal. */
const LOGREGEL = ({ dagen = 3, periode = '02/11/2026 t/m 04/11/2026', keuze = '', diensten = 6, ruilen = '0 goedgekeurde ruil(en) opnieuw doorgevoerd' } = {}) =>
  `${dagen} dagen verwerkt (periode ${periode} vervangen; planning daarbuiten onaangetast${keuze}), ${diensten} diensten opgebouwd, ${ruilen}. Onbekende codes: geen details. Niet-gematchte chauffeurs: geen details.`;
const LOG_KOP = 'Matrix import bevestigd';
const NIET_VASTGELEGD = "Herstelpunt niet vastgelegd: de import-historiek kon niet worden opgeslagen. Terugzetten via 'Zet terug' is voor deze import niet mogelijk, meld dit aan de beheerder (schema-check in Systeemstatus).";
/** Wat de lezer van het bestand zegt als er achter de telling nog een naam staat. */
const ACHTERAAN = 'Kolom "Emma Evens" staat ná de "aantal"-kolom en wordt niet geïmporteerd, staat daar een chauffeur, verplaats de kolom dan vóór "aantal" en importeer opnieuw.';
const SEINTJE = (body: string) => ({ title: 'Planning bijgewerkt', soort: 'planning', body, url: '/?view=rooster' });
const KLAAR = SEINTJE('Je planning van 02/11/2026 t/m 04/11/2026 staat klaar. Bekijk je rooster.');
const GEEN_DIENST = SEINTJE('Je rooster is gewijzigd op di 03/11: je hebt die dag geen dienst meer in de planning. Bekijk je rooster.');
/** Eerst wie al diensten had, in de volgorde van de oude planning. Wie nieuw is in de periode komt erna. */
const SEINTJES: Array<[string[], unknown]> = [
  [[DIRK], SEINTJE('Je rooster is gewijzigd op di 03/11: dienst 16. Bekijk je rooster.')],
  [[CAS], SEINTJE('Je rooster is gewijzigd: di 03/11 dienst 15, wo 04/11 dienst 15. Bekijk je rooster.')],
  [[AN, BO], KLAAR],
];
const telling = (driverName: string, driverId: string, [daysWithCode, shiftsGenerated, servicesMatched, absences, servicesWithoutSegments]: number[]) =>
  ({ driverName, driverId, daysWithCode, shiftsGenerated, servicesMatched, absences, servicesWithoutSegments });
const ANTWOORD = {
  success: true, importedDays: 3, detectedDrivers: 4, generatedShifts: 6, matchedServices: 7, skippedAbsences: 1, unknownCodes: [], unmatchedDrivers: [],
  controleMelding: 'Controleer de diensten zonder geldige uren in het Dienstoverzicht (16).', servicesWithoutSegments: ['16'],
  perDriver: [telling('An Evens', AN, [3, 2, 2, 1, 0]), telling('Bo Evens', BO, [3, 2, 2, 1, 0]), telling('Cas Evens', CAS, [3, 2, 2, 1, 0]), telling('Dirk Evens', DIRK, [2, 0, 1, 1, 1])],
  verlofBijCodediensten: [], gedeeldeCodediensten: [], ziekteDiensten: [], parserWaarschuwingen: [], ruilenNietToepasbaar: [],
  startDate: MA, endDate: WO, fileStartDate: MA, fileEndDate: WO,
};

/** De Excel van de planner: een tabblad "praktijk", met een rij per dag en een kolom per chauffeur. In kolom B staat het dagtype. */
const excel = async (rijen: Rij[], namen: string[], achteraan: string[], dagtypes: Record<string, string>) => {
  const XLSX = await import('xlsx');
  const serial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse('1899-12-30T00:00:00Z')) / 86400000);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['datum', 'dagtype', ...namen, 'aantal', ...achteraan], ...rijen.map(([dag, ...codes]) => [serial(dag), dagtypes[dag] ?? '', ...codes])]), 'praktijk');
  return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
};
/** Alles wat een import kan raken, en wat ze met rust moet laten. */
const stand = () => structuredClone({
  matrix: mem.planningMatrix, planning: mem.planning, ruilen: mem.swaps, verlof: mem.leave, diensten: mem.services, codes: mem.planningCodes, instellingen: mem.appSettings,
  logboek: mem.activity, meldingen: mem.pushesSent, berichten: mem.meldingen, mails: mem.emailsSent, historiek: mem.importHistory, herstelpunten: mem.snapshots,
});
type Deel = keyof ReturnType<typeof stand>;
const ALLES: Deel[] = ['matrix', 'planning', 'logboek', 'meldingen', 'berichten', 'historiek', 'herstelpunten'];
const zonder = (...delen: Deel[]) => ALLES.filter((deel) => !delen.includes(deel));

let spionnen: Array<{ mockRestore: () => void }> = [];
const vang = (laag: any, functie: string, doe: (gewoon: (...args: any[]) => any, args: any[]) => any) => {
  const gewoon = laag[functie];
  spionnen.push(vi.spyOn(laag, functie).mockImplementation((...args: any[]) => doe(gewoon, args)));
};
const opslag = async () => (await import('../../api/_lib/storage.js')) as any;
const push = async () => (await import('../../api/_lib/push.js')) as any;
const SOORTEN = ['log', 'info', 'warn', 'error'] as const;
let logs: Array<ReturnType<typeof vi.spyOn>> = [];
/** Wat er in het logboek van de server kwam. Een trage computer geeft voor elk adres een regel [traag], die is niet van hier. */
const geschreven = () => logs.flatMap((log, i) => log.mock.calls.map((regel: unknown[]) => [SOORTEN[i], ...regel])).filter(([, tekst]) => !String(tekst).startsWith('[traag]'));
/** Het logboek van het portaal: wie, wat en de tekst. */
const logboek = () => mem.activity.map(({ actorName, domain, action, message }: any) => [actorName, domain, action, message]);
const seintjes = () => mem.pushesSent.map(({ userIds, payload }: any) => [userIds, payload]);

type Vraag = { rijen?: Rij[]; namen?: string[]; achteraan?: string[]; dagtypes?: Record<string, string>; periode?: unknown; bestand?: unknown; token?: string | null; server?: unknown[][] };
/** Leest een Excel in. Geeft het antwoord zoals het over de lijn gaat, en welke delen van de stand
 *  veranderd zijn. In het logboek van de server staan precies de regels die de test verwacht
 *  (`server`): verwacht ze er geen, dan mag er ook geen staan. */
const leesIn = async (vraag: Vraag = {}) => {
  const { rijen = RIJEN, namen = NAMEN, achteraan = [], dagtypes = {}, token = 'tok-planner', server = [] } = vraag;
  const periode = 'periode' in vraag ? vraag.periode : { van: rijen[0][0], tot: rijen.at(-1)![0] };
  const filename = 'bestand' in vraag ? vraag.bestand : 'november.xlsx';
  const body = JSON.stringify({ xlsxBase64: await excel(rijen, namen, achteraan, dagtypes), periode, filename });
  const voor = stand();
  for (const log of logs) log.mockClear();
  const res = await fetch(`${baseUrl}${IMPORT}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Token': 'dev-ok', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body });
  const antwoord = JSON.parse(await res.text());
  expect(geschreven()).toEqual(server);
  const na = stand();
  return { status: res.status, antwoord, anders: (Object.keys(na) as Deel[]).filter((deel) => !isDeepStrictEqual(na[deel], voor[deel])) };
};
/** Een import die doorgaat, met de delen die ze verandert. */
const lukt = async (vraag: Vraag = {}, delen: Deel[] = ALLES) => {
  const { status, antwoord, anders } = await leesIn(vraag);
  expect([status, status === 200 ? '' : antwoord]).toEqual([200, '']);
  expect(anders).toEqual(delen);
  return antwoord;
};
/** Een import die niet doorgaat: er is niets veranderd en niemand hoort iets. */
const weigert = async (vraag: Vraag = {}) => {
  const { status, antwoord, anders } = await leesIn(vraag);
  expect(anders).toEqual([]);
  return [status, antwoord];
};

/** Rekenwerk dat in de opslag woont maar niets leest, en wat elk adres bij de aanmelding nakijkt. */
const NIET_VAN_HIER = ['bouwPlanningUitMatrix', 'applySwapsToPlanningRows', 'swapRaaktBereik', 'summarizeTokens', 'getAppSetting', 'getDevice'];
/** Laat elke stap naar de opslag en elk seintje even duren en noteert ze in volgorde, met wat ze
 *  meekreeg. Een plus ervoor: ze begon terwijl er nog een liep. */
const volg = async () => {
  // Bij een eerste aanmelding wordt er ook gelezen en genoteerd. Dat is hier al voorbij, en ieders toestel is goedgekeurd.
  for (const token of ['tok-planner', 'tok-admin', 'tok-a', 'tok-tech']) {
    const res = await fetch(`${baseUrl}/api/me`, { headers: { Authorization: `Bearer ${token}`, 'X-Device-Token': 'dev-ok' } });
    expect([token, res.status]).toEqual([token, 200]);
  }
  const stappen: unknown[][] = [];
  let bezig = 0;
  const noteer = (laag: any, stap: string) => vang(laag, stap, async (gewoon, args) => {
    // Het logboek krijgt het hele verzoek mee, om te weten wie het was.
    stappen.push([bezig ? `+ ${stap}` : stap, ...structuredClone(stap === 'logActivity' ? [args[0].appUser.name, ...args.slice(1)] : args)]);
    bezig += 1;
    await new Promise((klaar) => setTimeout(klaar, 5));
    try { return await gewoon(...args); } finally { bezig -= 1; }
  });
  const laag = await opslag();
  for (const stap of Object.keys(laag).filter((naam) => typeof laag[naam] === 'function' && /^[a-z]/.test(naam) && !NIET_VAN_HIER.includes(naam))) noteer(laag, stap);
  noteer(await push(), 'sendPushToUsers');
  return stappen;
};
/** Wat er gelezen wordt om alles na te kijken. Houdt iets de import tegen, dan blijft het hierbij. */
const NAKIJKEN = [['laadOpbouwBron'], ['getLeaveData'], ['+ getSwapsData']];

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
    { code: 'bur', category: 'service', description: 'Bureau', countsAsShift: true },
  ];
  mem.services = [...mem.services, { id: 'd-16', serviceNumber: '16', startTime: '', endTime: '' }];
  // Zoals de database: alleen de dagen van het bestand worden vervangen.
  mem.periodeImportGetrouw = true;
  mem.planningMatrix = structuredClone(MATRIX);
  mem.planning = structuredClone(PLANNING);
  mem.leave = [];
  mem.swaps = [];
  logs = SOORTEN.map((soort) => vi.spyOn(console, soort).mockImplementation(() => {}));
});
afterEach(() => { for (const spion of [...spionnen, ...logs]) spion.mockRestore(); spionnen = []; });

describe('wie een Excel mag inlezen', () => {
  it.each<[string, string | null, number, string]>([
    ['een chauffeur', 'tok-a', 403, 'Onvoldoende rechten.'], ['een technieker', 'tok-tech', 403, 'Onvoldoende rechten.'],
    ['wie niet aangemeld is', null, 401, 'Niet aangemeld.'], ['een aanmelding die niet klopt', 'tok-onbekend', 401, 'Ongeldige sessie.'],
  ])('%s niet: er wordt niets gelezen, niets bewaard en niets verstuurd', async (_wie, token, status, error) => {
    const stappen = await volg();
    // Ook niet met een foute periode: dan zou het antwoord al iets over het bestand verraden.
    for (const periode of [undefined, { van: 'maandag' }]) expect(await weigert({ token, periode })).toEqual([status, { error }]);
    expect(stappen).toEqual([]);
  });
});

describe('een import die doorgaat', () => {
  it.each([['tok-planner', 'Pieter Planner'], ['tok-admin', 'Annelies Admin']])('%s: nakijken, herstelpunt, vervangen, historiek, logboek en dan pas de seintjes', async (token, naam) => {
    const stappen = await volg();
    await lukt({ token });
    expect(stappen).toEqual([
      ...NAKIJKEN,
      // De planning van nu wordt een keer gelezen, voor het herstelpunt en voor de seintjes.
      ['getPlanningData'], ['getPlanningMatrixRows'], ['storeImportSnapshot', HERSTELPUNT],
      ['replacePlanningAndMatrix', GELEZEN, DIENSTEN],
      ['savePlanningMatrixHistoryEntry', { ...HISTORIEK, importedBy: naam }],
      ['logActivity', naam, 'planning', LOG_KOP, LOGREGEL()],
      // De seintjes vertrekken samen.
      ...SEINTJES.map(([wie, wat], i) => [i ? '+ sendPushToUsers' : 'sendPushToUsers', wie, wat]),
    ]);
  });

  it('vervangt de dagen van het bestand, laat de rest staan en geeft terug wat er gebeurde', async () => {
    expect(await lukt()).toEqual(ANTWOORD);
    expect(mem.planningMatrix).toEqual([MATRIX[1], MATRIX[2], ...GELEZEN]);
    expect(mem.planning).toEqual([PLANNING[0], PLANNING[1], PLANNING[4], ...DIENSTEN]);
    expect(mem.snapshots).toEqual({ 'snapshots/snap-1.json': HERSTELPUNT });
    expect(mem.importHistory).toEqual([HISTORIEK]);
    expect(logboek()).toEqual([['Pieter Planner', 'planning', LOG_KOP, LOGREGEL()]]);
    expect(seintjes()).toEqual(SEINTJES);
  });

  it('de allereerste import, als er nog geen planning en geen matrix staat: alles zoals anders, en wie rijdt hoort dat de planning klaarstaat', async () => {
    Object.assign(mem, { planning: [], planningMatrix: [] });
    expect(await lukt()).toEqual(ANTWOORD);
    expect([mem.planningMatrix, mem.planning]).toEqual([GELEZEN, DIENSTEN]);
    expect(mem.snapshots).toEqual({ 'snapshots/snap-1.json': { ...HERSTELPUNT, matrixRows: [], planning: [] } });
    expect(mem.importHistory).toEqual([HISTORIEK]);
    expect(logboek()).toEqual([['Pieter Planner', 'planning', LOG_KOP, LOGREGEL()]]);
    // Ook Dirk, met alleen een dienst zonder uren.
    expect(seintjes()).toEqual([[[AN, BO, CAS, DIRK], KLAAR]]);
  });

  it('dagen waarop niemand rijdt: de oude diensten gaan weg, en de dagen staan wel in de matrix', async () => {
    const rijen = RIJEN.map(([dag]): Rij => [dag, 'vrij', 'vrij', 'vrij', 'ziek']);
    expect(await lukt({ rijen })).toMatchObject({ importedDays: 3, generatedShifts: 0 });
    expect(mem.planningMatrix.map((rij: any) => rij.source_date)).toEqual([LATER, VROEGER, MA, DI, WO]);
    expect(mem.planning).toEqual([PLANNING[0], PLANNING[1], PLANNING[4]]);
    // Dirk staat dinsdag op ziek, en over ziekte gaat er nooit een seintje.
    expect(seintjes()).toEqual([[[CAS], GEEN_DIENST]]);
  });

  it.each<[string, unknown, string[], string, string, number, number]>([
    // de gekozen dagen, de periode in het logboek, wat er over de keuze bij staat, de diensten met uren, en de ingevulde kolommen op de eerste dag
    ['van de tweede dag tot de laatste', { van: DI, tot: WO }, [DI, WO], '03/11/2026 t/m 04/11/2026', '; selectie uit bestand 02/11/2026 t/m 04/11/2026', 4, 4],
    ['van de eerste dag tot de tweede', { van: MA, tot: DI }, [MA, DI], '02/11/2026 t/m 03/11/2026', '; selectie uit bestand 02/11/2026 t/m 04/11/2026', 4, 4],
    ['een dag in het midden', { van: DI, tot: DI }, [DI], '03/11/2026', '; selectie uit bestand 02/11/2026 t/m 04/11/2026', 2, 4],
    ['de laatste dag', { van: WO, tot: WO }, [WO], '04/11/2026', '; selectie uit bestand 02/11/2026 t/m 04/11/2026', 2, 3],
    ['het hele bestand', { van: MA, tot: WO }, [MA, DI, WO], '02/11/2026 t/m 04/11/2026', '', 6, 4],
    ['ruimer dan het bestand', { van: VROEGER, tot: LATER }, [MA, DI, WO], '02/11/2026 t/m 04/11/2026', '', 6, 4],
  ])('een keuze uit het bestand, %s: alleen die dagen veranderen, en de historiek en het logboek zeggen welke', async (_keuze, periode, dagen, tekst, keuze, diensten, kolommen) => {
    const [begin, einde] = [dagen[0], dagen.at(-1)!];
    expect(await lukt({ periode })).toMatchObject({ importedDays: dagen.length, detectedDrivers: kolommen, generatedShifts: diensten, startDate: begin, endDate: einde, fileStartDate: MA, fileEndDate: WO });
    expect(mem.importHistory).toMatchObject([{ importedDays: dagen.length, detectedDrivers: kolommen, generatedShifts: diensten, periodStart: begin, periodEnd: einde, fileStart: MA, fileEnd: WO }]);
    expect(logboek()).toEqual([['Pieter Planner', 'planning', LOG_KOP, LOGREGEL({ dagen: dagen.length, periode: tekst, keuze, diensten })]]);
    const erin = ({ date }: { date: string }) => date >= begin && date <= einde;
    expect(mem.planning).toEqual([...PLANNING.filter((d) => !erin(d)), ...DIENSTEN.filter(erin)]);
    expect(seintjes().at(-1)?.[1].body).toContain(`Je planning van ${begin.split('-').reverse().join('/')} t/m ${einde.split('-').reverse().join('/')} staat klaar.`);
  });

  /** Dienst 12 rijdt dinsdag op andere uren, met een loopnummer. Dagtype 32 is een dinsdag in de schoolvakantie. */
  const ANDERS = { startTime: '09:00', endTime: '15:00', loopnr: '7' };
  const inDeVakantie = () => { mem.services = mem.services.map((d: any) => (d.serviceNumber === '12' ? { ...d, varianten: [{ dagtypes: ['32'], ...ANDERS }] } : d)); };
  it.each<[string, string, () => void]>([
    // waardoor de uren anders zijn, wat er dinsdag in kolom B staat, en wat er verder klaarstaat
    ['het dagtype in kolom B', '32', inDeVakantie],
    ['de dagtypekalender, met kolom B leeg', '', () => { inDeVakantie(); mem.dagtypeKalender = [{ datum: DI, typedag: '32', maxVerlof: 1, bron: 'csv' }]; }],
    ['een dienstregeling die halverwege het bestand begint', '', () => {
      mem.dienstregelingen = [...mem.dienstregelingen, { id: 'dr-nov', naam: 'november', geldigVanaf: DI, opmerking: null, createdAt: '2026-10-01T08:00:00Z', createdBy: null }];
      mem.services = [...mem.services, ...mem.services.map((d: any) => ({ ...d, id: `${d.id}-nov`, dienstregelingId: 'dr-nov', ...(d.serviceNumber === '12' ? ANDERS : {}) }))];
    }],
  ])('andere uren door %s: ze staan in het voorbeeld en daarna in de planning, en de matrix bewaart kolom B zoals in het bestand', async (_waardoor, kolomB, zet) => {
    zet();
    const dagtypes = { [DI]: kolomB };
    const res = await fetch(`${baseUrl}/api/planning-matrix/preview`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-planner' }, body: JSON.stringify({ xlsxBase64: await excel(RIJEN, NAMEN, [], dagtypes) }) });
    const { plan } = JSON.parse(await res.text());
    expect(plan.chauffeurs.find(({ id }: any) => id === AN).dagen).toEqual([[MA, 'dienst 12, 08:00 tot 16:00'], [DI, 'dienst 12, 09:00 tot 15:00 (loop 7)']].map(([dag, wordt]) => ({ dag, was: [], wordt: [wordt], soort: 'erbij' })));

    await lukt({ dagtypes });
    expect(mem.planning).toEqual([PLANNING[0], PLANNING[1], PLANNING[4], ...DIENSTEN.map((d) => (d.date === DI && d.line === '12' ? { ...d, ...ANDERS } : d))]);
    expect(mem.planningMatrix).toEqual([MATRIX[1], MATRIX[2], ...GELEZEN.map((rij) => (rij.source_date === DI ? { ...rij, day_type: kolomB } : rij))]);
  });

  it.each<[string, unknown, string | null]>([
    ['een gewone naam', 'december.xlsx', 'december.xlsx'], ['spaties eromheen', '  december.xlsx ', 'december.xlsx'],
    ['een heel lange naam', `   ${'d'.repeat(210)}.xlsx`, 'd'.repeat(200)], ['alleen spaties', '   ', null], ['niets', '', null],
    ['geen naam', undefined, null], ['een getal', 12, null], ['een lijst', ['december.xlsx'], null],
  ])('de naam van het bestand in de historiek: %s', async (_wat, bestand, filename) => {
    await lukt({ bestand });
    expect(mem.importHistory).toEqual([{ ...HISTORIEK, filename }]);
  });

  it('een goedgekeurde ruil wordt opnieuw doorgevoerd, en klopt er een niet meer met het bestand, dan staat die bij naam in het antwoord en in het logboek', async () => {
    // Dirk krijgt maandag dienst 12 van An. Dienst 12 van Bo op woensdag staat niet meer in het bestand.
    mem.swaps = [ruil({ targetDriverId: DIRK }), ruil({ id: 's-2', shiftDate: WO, requesterId: BO, targetDriverId: CAS, decidedAt: '2026-10-03T08:00:00Z' })];
    const gemist = { id: 's-2', been: 'aangeboden', dag: WO, dienst: '12', van: 'Bo Evens', naar: 'Cas Evens', dienstBij: [], handmatig: false };
    expect(await lukt()).toEqual({ ...ANTWOORD, ruilenNietToepasbaar: [gemist] });
    expect(mem.planning).toContainEqual({ ...dienst(MA, AN, '12'), driverId: DIRK });
    expect(logboek()).toEqual([['Pieter Planner', 'planning', LOG_KOP, LOGREGEL({
      ruilen: '1 goedgekeurde ruil(en) opnieuw doorgevoerd (1 niet toepasbaar). Let op, ruilen die de planning nu tegenspreekt: Bo Evens naar Cas Evens, dienst 12 op 04/11/2026: komt bij niemand te staan, niet bij Cas Evens',
    })]]);
  });

  it('het logboek telt apart welke ruilen al in het bestand staan en welke over een codedienst gaan', async () => {
    // Dirk krijgt maandag dienst 12 van An. Dienst 14 staat die dag al bij Bo. Woensdag neemt Dirk de bureaudag van An over.
    mem.swaps = [ruil({ targetDriverId: DIRK }), ruil({ id: 's-2', shiftLine: '14' }), ruil({ id: 's-3', shiftDate: WO, shiftLine: 'BUR', targetDriverId: DIRK })];
    await lukt({ rijen: [RIJEN[0], RIJEN[1], [WO, 'BUR', '14', '15', '']] });
    expect(logboek()).toEqual([['Pieter Planner', 'planning', LOG_KOP, LOGREGEL({ ruilen: '1 goedgekeurde ruil(en) opnieuw doorgevoerd, 1 al in de Excel verwerkt, 1 van een code-dienst op het bord' })]]);
  });

  it('gaf iemand met verlof zijn dienst al door, dan houdt dat verlof de import niet tegen', async () => {
    mem.leave = [verlof(AN, MA, MA)];
    expect(await weigert()).toMatchObject([400, { blocked: true }]);
    mem.swaps = [ruil({ targetDriverId: CAS })];
    expect(await lukt()).toEqual(ANTWOORD);
  });

  /** Bij Bo een schoolrit onder verlof, bij Cas een dienst onder ziekte, en twee kolommen met een bureaudag die na een ruil bij Bo uitkomen. */
  const OPVALLEND = {
    verlofBijCodediensten: [{ driverId: BO, driverName: 'Bo Evens', date: DI, serviceNumber: 'EEK6', leaveStart: DI, leaveEnd: DI }],
    gedeeldeCodediensten: [{ date: WO, dienst: 'BUR', kolommen: ['An Evens', 'Bo Evens'], ruilen: [{ id: 's-1', dienst: 'BUR', van: 'An Evens', naar: 'Bo Evens' }] }],
    ziekteDiensten: [DI, WO].map((date) => ({ driverId: CAS, driverName: 'Cas Evens', date, serviceNumber: '15', leaveStart: DI, leaveEnd: WO })),
  };
  it('wat opvalt zonder de import tegen te houden staat in het antwoord, ook als iets anders ze wel tegenhoudt', async () => {
    mem.leave = [verlof(BO, DI, DI), verlof(CAS, DI, WO, 'ziekte')];
    mem.swaps = [ruil({ shiftDate: WO, shiftLine: 'BUR' })];
    const rijen: Rij[] = [RIJEN[0], RIJEN[1], [WO, 'BUR', 'BUR', '15', '']];
    expect(await lukt({ rijen })).toMatchObject(OPVALLEND);
    expect(await weigert({ rijen: [[MA, 'ZZZ9', '14', 'vrij', 'ziek'], rijen[1], rijen[2]] })).toMatchObject([400, { ...OPVALLEND, unknownCodes: ['ZZZ9'], blocked: true }]);
  });

  it('een waarschuwing over het bestand zelf staat in het antwoord', async () => {
    expect(await lukt({ achteraan: ['Emma Evens'] })).toEqual({ ...ANTWOORD, parserWaarschuwingen: [ACHTERAAN] });
  });
});

describe('de gekozen periode is een harde grens', () => {
  const ONVOLLEDIG = 'Kies eerst een volledige periode, met twee datums die bestaan. Er is niets geïmporteerd.';
  it.each<[string, unknown]>([
    ['geen periode', undefined], ['null', null], ['een lege periode', {}], ['twee lege velden', { van: '', tot: '' }], ['velden zonder waarde', { van: null, tot: 0 }],
    ['alleen een begin', { van: DI }], ['alleen een einde', { tot: DI }], ['een begin met een leeg einde', { van: DI, tot: '' }],
    ['een begin dat niet bestaat', { van: '2026-02-30', tot: WO }], ['een einde dat niet bestaat', { van: MA, tot: '2026-11-31' }],
    ['een tekst in plaats van een periode', DI], ['een lijst in plaats van een periode', [DI, DI]],
  ])('%s: de import gaat niet door, en er wordt niets gelezen of bewaard', async (_wat, periode) => {
    const stappen = await volg();
    expect(await weigert({ periode })).toEqual([400, { error: ONVOLLEDIG }]);
    expect(stappen).toEqual([]);
  });

  it.each<[string, string]>([['ervoor', VROEGER], ['erna', LATER]])('komt er een dag %s bij tijdens het opbouwen, dan gaat de import niet door, ook niet voor een deel', async (_waar, dag) => {
    const error = 'Import geweigerd: er zitten dagen in van buiten de gekozen periode 02/11/2026 t/m 04/11/2026. Er is niets gewijzigd.';
    const laag = await opslag();
    const erbij: Array<(uit: any, rijen: any[]) => void> = [(uit) => { uit.shifts.push(dienst(dag, AN, '12')); }, (_uit, rijen) => { rijen.push(matrixrij(dag, { 'An Evens': 'vrij' })); }];
    // Eerst een dienst, dan een dag van de matrix.
    for (const voegToe of erbij) {
      vang(laag, 'bouwPlanningUitMatrix', (gewoon, args) => { const uit = gewoon(...args); voegToe(uit, args[0].rows); return uit; });
      const stappen = await volg();
      expect(await weigert()).toEqual([400, { error }]);
      expect(stappen).toEqual(NAKIJKEN);
      for (const spion of spionnen) spion.mockRestore();
      spionnen = [];
    }
  });

  it('lopen de dagen in het bestand niet op, dan noemen het antwoord, de historiek, het logboek en de seintjes toch wat er vervangen is', async () => {
    const antwoord = await lukt({ rijen: [RIJEN[2], RIJEN[0], RIJEN[1]], periode: { van: MA, tot: WO } });
    expect(antwoord).toMatchObject({ startDate: MA, endDate: WO, importedDays: 3 });
    expect(mem.importHistory).toMatchObject([{ periodStart: MA, periodEnd: WO }]);
    expect(logboek()[0][3]).toContain('(periode 02/11/2026 t/m 04/11/2026 vervangen; planning daarbuiten onaangetast), ');
    expect(seintjes()).toEqual(SEINTJES);
  });

  it('een bestand van drie maanden met alleen de middelste gekozen: van de twee andere verandert geen enkele dag, ook niet door een ruil over de maandgrens', async () => {
    const dagen = Array.from({ length: 90 }, (_, i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10));
    const [JAN, FEB, MRT] = ['2027-01', '2027-02', '2027-03'];
    // Eerst de drie maanden met de ene verdeling. In het tweede bestand is elke dag anders verdeeld.
    await lukt({ rijen: dagen.map((dag): Rij => [dag, '12', '14', 'vrij', 'vrij']) });
    // An gaf 31/01 dienst 12 aan Cas en kreeg 01/02 dienst 15 terug. Cas gaf 28/02 dienst 15 aan Dirk en krijgt 01/03 dienst 14 terug.
    mem.swaps = [
      ruil({ id: 's-jan', swapType: 'ruil', targetDriverId: CAS, shiftDate: '2027-01-31', returnDate: '2027-02-01', returnCode: '15' }),
      ruil({ id: 's-mrt', swapType: 'ruil', requesterId: CAS, targetDriverId: DIRK, shiftDate: '2027-02-28', shiftLine: '15', returnDate: '2027-03-01', returnCode: '14' }),
    ];
    const buiten = () => structuredClone({
      matrix: mem.planningMatrix.filter((rij: any) => !rij.source_date.startsWith(FEB)), planning: mem.planning.filter((d: any) => !d.date.startsWith(FEB)),
    });
    const voor = buiten();
    expect([JAN, FEB, MRT].map((maand) => mem.planning.filter((d: any) => d.date.startsWith(maand)).length)).toEqual([62, 56, 62]);

    mem.pushesSent = [];
    const antwoord = await lukt({ rijen: dagen.map((dag): Rij => [dag, 'vrij', 'vrij', dag.startsWith(FEB) ? '15' : '12', 'vrij']), periode: { van: '2027-02-01', tot: '2027-02-28' } });
    expect(antwoord).toMatchObject({ importedDays: 28, generatedShifts: 28, startDate: '2027-02-01', endDate: '2027-02-28', ruilenNietToepasbaar: [] });
    expect(buiten()).toEqual(voor);
    // In februari staat wel het nieuwe bestand, met van elke ruil het been dat erin valt.
    const februari = mem.planning.filter((d: any) => d.date.startsWith(FEB));
    expect(februari).toHaveLength(28);
    expect(februari.filter((d: any) => d.driverId !== CAS).map((d: any) => [d.date, d.driverId, d.line])).toEqual([['2027-02-01', AN, '15'], ['2027-02-28', DIRK, '15']]);
    // En niemand krijgt een seintje over een dag erbuiten.
    expect(JSON.stringify(seintjes())).not.toMatch(/\d\d\/(01|03)/);
  });
});

describe('wat een import tegenhoudt', () => {
  const NIETS = {
    unknownCodes: [], unmatchedDrivers: [], verlofConflicts: [], dienstConflicten: [], matrixVerlofConflicts: [], ruilVerlofConflicts: [],
    verlofBijCodediensten: [], gedeeldeCodediensten: [], ziekteDiensten: [], blocked: true,
  };
  const conflict = (driverId: string, driverName: string, date: string, serviceNumber: string, leaveStart: string, leaveEnd: string) => ({ driverId, driverName, date, serviceNumber, leaveStart, leaveEnd });
  const dubbel = (driverId: string, driverName: string, date: string, diensten: string[], ruilen: unknown[]) => ({ date, driverId, driverName, diensten, ruilen });

  // Een geval per reden, telkens met de vraag, de tekst en de lijsten die erbij horen.
  const DUBBEL = {
    ruilen: [ruil(), ruil({ id: 's-2', shiftDate: DI, targetDriverId: CAS }), ruil({ id: 's-3', shiftDate: WO, shiftLine: '15', requesterId: CAS })],
    tekst: 'Bo Evens krijgt op 02/11/2026 meerdere diensten (12, 14)',
    lijst: [
      dubbel(BO, 'Bo Evens', MA, ['12', '14'], [{ id: 's-1', dienst: '12', van: 'An Evens', naar: 'Bo Evens' }]),
      dubbel(CAS, 'Cas Evens', DI, ['12', '15'], [{ id: 's-2', dienst: '12', van: 'An Evens', naar: 'Cas Evens' }]),
      dubbel(BO, 'Bo Evens', WO, ['14', '15'], [{ id: 's-3', dienst: '15', van: 'Cas Evens', naar: 'Bo Evens' }]),
    ],
  };
  const ONBEKEND = 'onbekende codes of niet-gematchte chauffeurs';
  const IN_EXCEL = {
    verlof: verlof(CAS, DI, WO), tekst: '2 verlof-conflict(en) in de Excel',
    lijst: [conflict(CAS, 'Cas Evens', DI, '15', DI, WO), conflict(CAS, 'Cas Evens', WO, '15', DI, WO)],
  };
  const EEN_IN_EXCEL = [conflict(CAS, 'Cas Evens', DI, '15', DI, DI)];
  /** Bo geeft woensdag dienst 14 aan An, en An heeft die dag verlof. In het bestand staat An dan vrij. */
  const DOOR_RUIL = {
    verlof: verlof(AN, WO, WO), ruil: ruil({ id: 's-4', shiftDate: WO, shiftLine: '14', requesterId: BO, targetDriverId: AN }),
    tekst: '1 verlof-conflict(en) die uit een doorgevoerde dienstruil komen, die staan NIET in je Excel. Los ze op door de betreffende ruil te annuleren of het verlof in te trekken',
    lijst: [conflict(AN, 'An Evens', WO, '14', WO, WO)],
  };
  const MET_ZZZ9: Rij[] = [[MA, '12', '14', 'ZZZ9', 'ziek'], RIJEN[1], RIJEN[2]];
  const MET_EMMA = { namen: [...NAMEN, 'Emma Onbekend'], rijen: RIJEN.map((rij, i): Rij => [...rij, i ? '' : 'vrij']) };

  const REDENEN: Array<[string, { vraag?: Vraag; verlof?: unknown[]; ruilen?: unknown[] }, string, Record<string, unknown>]> = [
    ['een dubbele dienst', { ruilen: DUBBEL.ruilen.slice(0, 1) }, DUBBEL.tekst, { dienstConflicten: DUBBEL.lijst.slice(0, 1) }],
    ['twee dubbele diensten', { ruilen: DUBBEL.ruilen.slice(0, 2) }, `${DUBBEL.tekst} en er zijn nog 1 andere gevallen`, { dienstConflicten: DUBBEL.lijst.slice(0, 2) }],
    ['drie dubbele diensten', { ruilen: DUBBEL.ruilen }, `${DUBBEL.tekst} en er zijn nog 2 andere gevallen`, { dienstConflicten: DUBBEL.lijst }],
    ['twee keer dezelfde dienst op dezelfde uren', { vraag: { rijen: [[MA, '12', '12', 'vrij', 'ziek'], RIJEN[1], RIJEN[2]] }, ruilen: [ruil()] }, 'Bo Evens krijgt op 02/11/2026 dienst 12 (08:00–16:00) dubbel', {
      dienstConflicten: [{ ...dubbel(BO, 'Bo Evens', MA, ['12'], DUBBEL.lijst[0].ruilen), dubbeleTijdvakken: [{ dienst: '12', startTime: '08:00', endTime: '16:00' }] }],
    }],
    ['twee keer dezelfde schoolrit', { vraag: { rijen: [[MA, 'EEK6', 'EEK6', 'vrij', 'ziek'], RIJEN[1], RIJEN[2]] }, ruilen: [ruil({ shiftLine: 'EEK6' })] }, 'Bo Evens krijgt op 02/11/2026 schoolrit EEK6 dubbel (in Excel bij An Evens, Bo Evens)', {
      dienstConflicten: [{ ...dubbel(BO, 'Bo Evens', MA, ['EEK6'], [{ id: 's-1', dienst: 'EEK6', van: 'An Evens', naar: 'Bo Evens' }]), dubbeleSchoolritten: [{ dienst: 'EEK6', kolommen: ['An Evens', 'Bo Evens'] }] }],
    }],
    ['een onbekende code', { vraag: { rijen: MET_ZZZ9 } }, ONBEKEND, { unknownCodes: ['ZZZ9'] }],
    ['een onbekende chauffeur', { vraag: MET_EMMA }, ONBEKEND, { unmatchedDrivers: ['Emma Onbekend'] }],
    ['verlof op een dienst in de Excel', { verlof: [IN_EXCEL.verlof] }, IN_EXCEL.tekst, { verlofConflicts: IN_EXCEL.lijst, matrixVerlofConflicts: IN_EXCEL.lijst }],
    ['verlof op één dienst in de Excel', { verlof: [verlof(CAS, DI, DI)] }, '1 verlof-conflict(en) in de Excel', { verlofConflicts: EEN_IN_EXCEL, matrixVerlofConflicts: EEN_IN_EXCEL }],
    ['verlof op een dienst uit een ruil', { verlof: [DOOR_RUIL.verlof], ruilen: [DOOR_RUIL.ruil] }, DOOR_RUIL.tekst, { verlofConflicts: DOOR_RUIL.lijst, ruilVerlofConflicts: DOOR_RUIL.lijst }],
    ['alles samen', {
      vraag: { ...MET_EMMA, rijen: MET_ZZZ9.map((rij, i): Rij => [...rij, i ? '' : 'vrij']) }, verlof: [IN_EXCEL.verlof, DOOR_RUIL.verlof], ruilen: [DUBBEL.ruilen[0], DOOR_RUIL.ruil],
    }, `${DUBBEL.tekst}; ${ONBEKEND}; ${IN_EXCEL.tekst}; ${DOOR_RUIL.tekst}`, {
      dienstConflicten: DUBBEL.lijst.slice(0, 1), unknownCodes: ['ZZZ9'], unmatchedDrivers: ['Emma Onbekend'],
      verlofConflicts: [IN_EXCEL.lijst[0], DOOR_RUIL.lijst[0], IN_EXCEL.lijst[1]], matrixVerlofConflicts: IN_EXCEL.lijst, ruilVerlofConflicts: DOOR_RUIL.lijst,
    }],
  ];
  it.each(REDENEN)('%s: de planner leest waarom, en er is nog niets gelezen of bewaard voor het herstelpunt', async (_reden, { vraag, verlof: afwezig = [], ruilen = [] }, tekst, lijsten) => {
    Object.assign(mem, { leave: afwezig, swaps: ruilen });
    const stappen = await volg();
    expect(await weigert(vraag)).toEqual([400, { ...NIETS, ...lijsten, error: `Import geblokkeerd: ${tekst}.` }]);
    expect(stappen).toEqual(NAKIJKEN);
  });

  it.each(REDENEN)('%s: net zo goed bij een beheerder die een periode koos, zoals het scherm het stuurt', async (_reden, { vraag, verlof: afwezig = [], ruilen = [] }, tekst, lijsten) => {
    Object.assign(mem, { leave: afwezig, swaps: ruilen });
    expect(await weigert({ ...vraag, token: 'tok-admin', periode: { van: MA, tot: WO } })).toEqual([400, { ...NIETS, ...lijsten, error: `Import geblokkeerd: ${tekst}.` }]);
  });

  it.each<[string, unknown, number]>([['een bestand dat niet te lezen is', undefined, 400], ['een te groot bestand', 413, 413], ['een fout met een ander nummer', 404, 400]])('%s: de planner leest waarom, en er is nog niets gelezen', async (_wat, nummer, status) => {
    vang(await import('../../api/_lib/matrixXlsx.js'), 'parsePlanningMatrixXlsxMetWaarschuwingen', async () => { throw Object.assign(new Error('Dit bestand gaat niet.'), { status: nummer }); });
    const stappen = await volg();
    expect(await weigert()).toEqual([status, { error: 'Dit bestand gaat niet.' }]);
    expect(stappen).toEqual([]);
  });
});

describe('wie een seintje krijgt', () => {
  it('telt alleen de dagen van het bestand, met de eerste en de laatste erbij', async () => {
    // Bij An blijft de eerste dag gelijk en bij Cas de laatste. Wat er vlak naast het bestand staat, telt niet mee.
    mem.planning = [dienst('2026-11-01', AN, '15'), dienst(MA, AN, '12'), dienst(WO, CAS, '15'), dienst('2026-11-05', CAS, '12'), dienst('2026-11-05', DIRK, '12')];
    await lukt();
    expect(seintjes()).toEqual([
      [[AN], SEINTJE('Je rooster is gewijzigd op di 03/11: dienst 12, 08:00–16:00.')],
      [[CAS], SEINTJE('Je rooster is gewijzigd op di 03/11: dienst 15, 11:00–19:00.')],
      [[BO, DIRK], KLAAR],
    ]);
  });

  it.each([['voor', MA], ['na', WO]])('een keuze uit het bestand: een dienst op de dag %s de gekozen dag blijft staan, en daar hoort niemand iets over', async (_plaats, dag) => {
    // Dirk rijdt op die dag, die wel in het bestand staat maar niet gekozen is. Cas krijgt op de gekozen dag een andere dienst. An, Bo (een schoolrit) en Dirk (een dienst zonder uren) zijn die dag nieuw.
    mem.planning = [dienst(dag, DIRK, '15'), dienst(DI, CAS, '12')];
    await lukt({ periode: { van: DI, tot: DI } });
    expect(mem.planning).toEqual([dienst(dag, DIRK, '15'), dienst(DI, AN, '12'), dienst(DI, CAS, '15')]);
    expect(seintjes()).toEqual([
      [[CAS], SEINTJE('Je rooster is gewijzigd op di 03/11: dienst 15, 11:00–19:00.')],
      [[AN, BO, DIRK], SEINTJE('Je planning van 03/11/2026 t/m 03/11/2026 staat klaar. Bekijk je rooster.')],
    ]);
  });

  it('een dag die het bestand overslaat wordt mee vervangen, en wie er een dienst had hoort dat', async () => {
    mem.planning = [dienst(DI, DIRK, '14')];
    await lukt({ rijen: [RIJEN[0], RIJEN[2]] });
    expect([mem.planningMatrix.map((rij: any) => rij.source_date), mem.planning]).toEqual([[LATER, VROEGER, MA, WO], DIENSTEN.filter((d) => d.date !== DI)]);
    expect(seintjes()).toEqual([[[DIRK], GEEN_DIENST], [[AN, BO, CAS], KLAAR]]);
  });

  it('het seintje gaat naar wie de dienst na de ruilen heeft, met die dienst erin', async () => {
    mem.planning = [dienst(MA, DIRK, '15')];
    mem.swaps = [ruil({ targetDriverId: DIRK })];
    // Dinsdag krijgt Dirk ook een dienst zonder uren.
    await lukt();
    expect(seintjes()).toEqual([[[DIRK], SEINTJE('Je rooster is gewijzigd: ma 02/11 dienst 12, di 03/11 dienst 16. Bekijk je rooster.')], [[BO, AN, CAS], KLAAR]]);
  });

  it('dezelfde Excel nog eens verandert niets en niemand hoort iets, en met het herstelpunt van de eerste keer komt de planning van die dagen van ervoor terug', async () => {
    // Ook niet bij een dienst met een loopnummer, want dat telt mee.
    mem.services = mem.services.map((d: any) => (d.serviceNumber === '14' ? { ...d, loopnr: '3' } : d));
    await lukt();
    const eerst = stand();
    expect(eerst.planning.filter((d: any) => d.loopnr)).toEqual([PLANNING[0], ...DIENSTEN.filter((d) => d.line === '14').map((d) => ({ ...d, loopnr: '3' }))]);
    tik();
    expect(await lukt({}, ['logboek', 'historiek', 'herstelpunten'])).toEqual(ANTWOORD);
    const createdAt = '2026-06-15T10:00:01.000Z';
    expect(mem.importHistory).toEqual([{ ...HISTORIEK, id: String(Date.parse(createdAt)), createdAt, snapshotPath: 'snapshots/snap-2.json' }, HISTORIEK]);
    expect(mem.snapshots).toEqual({ 'snapshots/snap-1.json': HERSTELPUNT, 'snapshots/snap-2.json': { createdAt, matrixRows: eerst.matrix, planning: eerst.planning } });

    const res = await fetch(`${baseUrl}/api/planning-matrix/restore`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-admin' }, body: JSON.stringify({ historyId: HISTORIEK.id }) });
    expect([res.status, await res.json()]).toEqual([200, { success: true, matrixDagen: 1, roosterregels: 2 }]);
    // De vrijdag ervoor en de week erna stonden er al die tijd ongewijzigd, dus samen is dat de hele oude stand.
    // Uren en loopnummer komen uit het dienstoverzicht van nu, zoals bij elke import.
    const opId = (rijen: any[]) => [...rijen].sort((a, b) => a.id.localeCompare(b.id));
    expect([opId(mem.planningMatrix), opId(mem.planning)]).toEqual([opId(MATRIX), opId(PLANNING.map((d) => (d.date === DI && d.line === '14' ? { ...d, loopnr: '3' } : d)))]);
  });
});

describe('een seintje bij een codedienst of een dienst zonder uren', () => {
  const DI_IS = (wat: string) => SEINTJE(`Je rooster is gewijzigd op di 03/11: ${wat}`);
  const NIETS = null;
  /** De matrix en de planning zoals de vorige import ze achterliet. Met de hand geschreven, niet met een import: zo staat ze er ook na een uitrol. */
  const stond = (rijen: Rij[], namen = NAMEN) => {
    mem.planningMatrix = rijen.map(([dag, ...codes]) => matrixrij(dag, Object.fromEntries(namen.map((naam, i) => [naam, codes[i] ?? '']).filter(([, code]) => code))));
    mem.planning = rijen.flatMap(([dag, ...codes]) => codes.flatMap((code, i) => (UREN[code] ? [dienst(dag, [AN, BO, CAS, DIRK][i], code)] : [])));
  };
  /** An rijdt maandag dienst 12, voor en na. Dinsdag verandert. */
  const dinsdag = async (was: string, wordt: string) => {
    stond([[MA, '12'], [DI, was]]);
    const { status, antwoord } = await leesIn({ rijen: [[MA, '12'], [DI, wordt]] });
    expect([status, status === 200 ? '' : antwoord]).toEqual([200, '']);
    return seintjes();
  };
  const naarAn = (bericht: unknown) => (bericht ? [[[AN], bericht]] : []);
  beforeEach(() => {
    mem.planningCodes = [...mem.planningCodes,
      { code: 'bv', category: 'leave', description: 'Betaald verlof' }, { code: 'ta', category: 'absence', description: 'Toegestane afwezigheid' },
      { code: 'opl', category: 'training', description: 'Opleiding' }, { code: 'gar', category: 'service', description: 'Garage', countsAsShift: true }];
    mem.services = [...mem.services, { id: 'd-17', serviceNumber: '17', startTime: '', endTime: '' }];
  });

  it.each<[string, string, unknown]>([
    // wat er dinsdag stond, wat er komt te staan, en wat An hoort
    ['vrij', 'EEK6', DI_IS('dienst EEK6. Bekijk je rooster.')], ['', 'eek6', DI_IS('dienst EEK6. Bekijk je rooster.')],
    ['EEK6', 'BUR', DI_IS('dienst BUR. Bekijk je rooster.')], ['GAR', '16', DI_IS('dienst 16. Bekijk je rooster.')],
    ['EEK6', 'vrij', GEEN_DIENST], ['EEK6', '', GEEN_DIENST],
    ['vrij', '16', DI_IS('dienst 16. Bekijk je rooster.')], ['16', '17', DI_IS('dienst 17. Bekijk je rooster.')], ['16', 'vrij', GEEN_DIENST],
    // Een dienst met uren die een codedienst wordt: er stond dat er geen dienst meer was.
    ['14', 'EEK6', DI_IS('dienst EEK6. Bekijk je rooster.')], ['14', '16', DI_IS('dienst 16. Bekijk je rooster.')],
    // Zoals altijd: een dienst met uren.
    ['EEK6', '14', DI_IS('dienst 14, 10:00–18:00.')], ['16', '14', DI_IS('dienst 14, 10:00–18:00.')], ['14', '15', DI_IS('dienst 15, 11:00–19:00.')], ['14', 'vrij', GEEN_DIENST],
    // Niets veranderd, ook niet als het anders getypt is.
    ['EEK6', 'EEK6', NIETS], ['EEK6', ' eek6 ', NIETS], ['16', '16', NIETS], ['vrij', '', NIETS],
  ])('van "%s" naar "%s"', async (was, wordt, bericht) => {
    expect(await dinsdag(was, wordt)).toEqual(naarAn(bericht));
  });

  it.each<[string, string]>([
    ['EEK6', 'ziek'], ['ziek', 'EEK6'], ['BUR', 'Ziek '], [' ZIEK', '16'], ['16', 'ziek'], ['14', 'ziek'], ['15', 'ZIEK'], ['vrij', 'ziek'], ['ziek', 'vrij'], ['ziek', 'bv'],
  ])('over ziekte hoort niemand iets: van "%s" naar "%s"', async (was, wordt) => {
    expect(await dinsdag(was, wordt)).toEqual([]);
  });

  it.each<[string, string, unknown]>([
    ['EEK6', 'vrij', NIETS], ['vrij', 'EEK6', NIETS], ['EEK6', 'BUR', NIETS], ['16', '', NIETS], ['14', 'vrij', NIETS], ['14', '', NIETS], ['14', 'EEK6', NIETS],
    // Er staat een andere dienst met uren op zijn naam: dat zegt niets over ziekte, en het bleef zoals het was.
    ['14', '15', DI_IS('dienst 15, 11:00–19:00.')],
  ])('ook niet als de ziekte alleen in het portaal staat: van "%s" naar "%s"', async (was, wordt, bericht) => {
    mem.leave = [verlof(AN, DI, DI, 'ziekte')];
    expect(await dinsdag(was, wordt)).toEqual(naarAn(bericht));
  });

  it('wie na een zieke dag een dienst met uren krijgt, hoort die dienst zoals altijd', async () => {
    expect(await dinsdag('ziek', '14')).toEqual(naarAn(DI_IS('dienst 14, 10:00–18:00.')));
  });

  it('van meer gewijzigde dagen valt alleen de zieke dag weg', async () => {
    stond([[MA, '12'], [DI, '14'], [WO, '14']]);
    await leesIn({ rijen: [[MA, '12'], [DI, 'ziek'], [WO, 'EEK6']] });
    expect(seintjes()).toEqual([[[AN], SEINTJE('Je rooster is gewijzigd op wo 04/11: dienst EEK6. Bekijk je rooster.')]]);
  });

  it.each<[string, string, unknown]>([
    ['EEK6', 'bv', NIETS], ['bv', 'EEK6', NIETS], ['16', 'ta', NIETS], ['ta', 'BUR', NIETS], ['EEK6', 'opl', NIETS], ['bv', 'vrij', NIETS],
    // Een dienst met uren die een verlofcode wordt gaf altijd al een seintje.
    ['14', 'bv', GEEN_DIENST],
  ])('een verlofcode of een andere afwezigheid geeft geen nieuw seintje: van "%s" naar "%s"', async (was, wordt, bericht) => {
    expect(await dinsdag(was, wordt)).toEqual(naarAn(bericht));
  });

  it.each<[string, string, unknown]>([['EEK6', 'vrij', NIETS], ['vrij', 'EEK6', NIETS], ['14', 'vrij', GEEN_DIENST], ['14', 'EEK6', GEEN_DIENST]])('ook niet bij goedgekeurd verlof op die dag: van "%s" naar "%s"', async (was, wordt, bericht) => {
    mem.leave = [verlof(AN, DI, DI)];
    expect(await dinsdag(was, wordt)).toEqual(naarAn(bericht));
  });

  it('wie alleen codediensten heeft, hoort bij een nieuwe periode dat de planning klaarstaat, en daarna welke dag er wijzigt', async () => {
    Object.assign(mem, { planning: [], planningMatrix: [] });
    await leesIn({ rijen: [[MA, 'EEK6'], [DI, '16']] });
    expect(seintjes()).toEqual([[[AN], SEINTJE('Je planning van 02/11/2026 t/m 03/11/2026 staat klaar. Bekijk je rooster.')]]);
    mem.pushesSent = [];
    await leesIn({ rijen: [[MA, 'EEK6'], [DI, 'BUR']] });
    expect(seintjes()).toEqual([[[AN], DI_IS('dienst BUR. Bekijk je rooster.')]]);
  });

  /** De oude naam van een kolom die in het portaal niet meer bestaat: dan is niet te zeggen van wie die codedienst was. */
  it('weet het portaal niet wat er stond, dan komt er geen seintje bij', async () => {
    const VAN: Rij[] = [[MA, '12', 'EEK6'], [DI, 'EEK6', '14']];
    const NAAR: Rij[] = [[MA, '12', 'EEK6'], [DI, 'BUR', '15']];
    stond(VAN, ['An Evens', 'Bo Oudenaam']);
    await leesIn({ rijen: NAAR });
    expect(seintjes()).toEqual([[[BO], DI_IS('dienst 15, 11:00–19:00.')]]);
    // De oude matrix was niet te lezen.
    mem.pushesSent = [];
    stond([[MA, '12', 'EEK6', '14'], [DI, 'EEK6', '14', '14']]);
    vang(await opslag(), 'getPlanningMatrixRows', async () => { throw new Error('verbinding weg'); });
    await fetch(`${baseUrl}${IMPORT}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Token': 'dev-ok', Authorization: 'Bearer tok-planner' }, body: JSON.stringify({ xlsxBase64: await excel([[MA, '12', 'EEK6', '14'], [DI, 'BUR', '15', 'ziek']], NAMEN, [], {}), periode: { van: MA, tot: DI }, filename: 'november.xlsx' }) });
    expect(seintjes()).toEqual([[[BO], DI_IS('dienst 15, 11:00–19:00.')]]);
  });

  it('ook niet als er onder die oude naam alleen ziek stond', async () => {
    stond([[MA, 'vrij', 'ziek'], [DI, 'vrij', 'ziek']], ['An Evens', 'Bo Oudenaam']);
    await leesIn({ rijen: [[MA, 'vrij', 'vrij'], [DI, 'vrij', 'EEK6']] });
    expect(seintjes()).toEqual([]);
  });

  it.each(['vrij', 'ta', 'bv'])('wie een codedienst overnam en daarna een andere krijgt, hoort dat, ook met "%s" in de eigen kolom', async (eigen) => {
    stond([[MA, 'vrij', '12'], [DI, 'EEK6', eigen]]);
    mem.swaps = [ruil({ shiftDate: DI, shiftLine: 'EEK6' })];
    await leesIn({ rijen: [[MA, 'vrij', '12'], [DI, 'vrij', 'BUR']] });
    expect(seintjes()).toEqual([[[BO], DI_IS('dienst BUR. Bekijk je rooster.')]]);
  });

  it('een andere code die ziekte betekent, telt ook als ziek', async () => {
    mem.planningCodes = [...mem.planningCodes, { code: 'hz', category: 'absence', description: 'Herval ziekte', isDayOff: true }, { code: 'zkh', category: 'service', description: 'Schoolrit ziekenhuis' }];
    expect([await dinsdag('14', 'hz'), await dinsdag('EEK6', 'hz'), await dinsdag('hz', '16')]).toEqual([[], [], []]);
    expect(await dinsdag('14', 'zkh')).toEqual(naarAn(DI_IS('dienst ZKH. Bekijk je rooster.')));
  });

  it('alleen vrij is vrij: een afwezigheid die als vrije dag aangevinkt staat, blijft een afwezigheid', async () => {
    mem.planningCodes = [...mem.planningCodes.filter((c: any) => c.code !== 'ta'), ...['ta', 'tk', 'kv'].map((code) => ({ code, category: 'absence', description: code, isDayOff: true }))];
    expect([await dinsdag('EEK6', 'tk'), await dinsdag('ta', 'EEK6'), await dinsdag('EEK6', 'kv')]).toEqual([[], [], []]);
  });

  it('een bureaudag of een dag in de garage van iemand die geen chauffeur is: geen seintje, en de chauffeurs horen het hunne', async () => {
    const namen = ['An Evens', 'Toon Technieker'];
    mem.planningMatrix = [matrixrij(DI, { 'An Evens': 'BUR', 'Toon Technieker': 'GAR' })];
    mem.planning = [];
    await leesIn({ rijen: [[DI, 'EEK6', 'BUR']], namen });
    expect(seintjes()).toEqual([[[AN], DI_IS('dienst EEK6. Bekijk je rooster.')]]);
  });
});

describe('na een uitrol krijgt niet iedereen in een keer een seintje', () => {
  /** Codediensten, diensten zonder uren, ziekte en vrije dagen bij vier chauffeurs. De matrix en de planning staan er zoals de vorige versie ze schreef. */
  const VOL: Rij[] = [[MA, 'EEK6', '16', 'vrij', 'ziek'], [DI, 'BUR', 'EEK6', '15', '16'], [WO, '16', '14', 'BUR', 'EEK6']];
  const vorige = (rijen: Rij[]) => {
    mem.planningMatrix = rijen.map(([dag, ...codes], i) => ({ id: `${dag}-${i + 1}`, source_date: dag, day_type: '', raw_row: '', assignments: Object.fromEntries(NAMEN.map((naam, k) => [naam, codes[k]]).filter(([, code]) => code)) }));
    mem.planning = rijen.flatMap(([dag, ...codes]) => codes.flatMap((code, i) => (UREN[code] ? [dienst(dag, [AN, BO, CAS, DIRK][i], code)] : [])));
  };
  const stil = async (rijen: Rij[]) => {
    const { status } = await leesIn({ rijen });
    expect([status, seintjes()]).toEqual([200, []]);
  };

  it('dezelfde Excel: niemand hoort iets, en de matrix en de planning blijven gelijk', async () => {
    vorige(VOL);
    const planning = structuredClone(mem.planning);
    await stil(VOL);
    expect(mem.planning).toEqual(planning);
  });

  it('de kale stand van het eerste bestand, letterlijk: niemand hoort iets', async () => {
    Object.assign(mem, { planningMatrix: structuredClone(GELEZEN), planning: structuredClone(DIENSTEN) });
    await stil(RIJEN);
  });

  it('ook niet na een goedgekeurde ruil van een codedienst, of hij nu wel of nog niet in de Excel staat', async () => {
    vorige(VOL);
    mem.swaps = [ruil({ shiftDate: MA, shiftLine: 'EEK6', targetDriverId: CAS })];
    await stil(VOL);
    await stil([[MA, 'vrij', '16', 'EEK6', 'ziek'], VOL[1], VOL[2]]);
  });

  it('ook niet als er intussen een nieuwe dienstregeling geldt met dezelfde uren', async () => {
    vorige(VOL);
    mem.dienstregelingen = [...mem.dienstregelingen, { id: 'dr-nov', naam: 'november', geldigVanaf: DI, opmerking: null, createdAt: '2026-10-01T08:00:00Z', createdBy: null }];
    mem.services = [...mem.services, ...mem.services.map((d: any) => ({ ...d, id: `${d.id}-nov`, dienstregelingId: 'dr-nov' }))];
    await stil(VOL);
  });

  it('een bestand van negentig dagen: alleen wie iets ziet veranderen', async () => {
    const dagen = Array.from({ length: 90 }, (_, i) => new Date(Date.parse(`${MA}T00:00:00Z`) + i * 86400000).toISOString().slice(0, 10));
    const lang = dagen.map((dag, i): Rij => [dag, ['EEK6', 'BUR', 'vrij'][i % 3], ['16', '14', 'ziek'][i % 3], ['vrij', '15', 'EEK6'][i % 3], ['16', 'vrij', '12'][i % 3]]);
    vorige(lang);
    await stil(lang);
    await leesIn({ rijen: lang.map(([dag, ...codes], i): Rij => (i === 45 ? [dag, 'BUR', ...codes.slice(1)] : [dag, ...codes])) });
    expect(seintjes().map(([wie]: any) => wie)).toEqual([[AN]]);
  });
});

describe('als een stap niet lukt', () => {
  const FOUT = new Error('verbinding weg');
  const mislukt = async () => { throw FOUT; };

  it.each(['getPlanningMatrixRows', 'storeImportSnapshot'])('het herstelpunt (%s): de import gaat door, met een regel op de server en zonder herstelpunt in de historiek', async (stap) => {
    vang(await opslag(), stap, mislukt);
    expect(await lukt({ server: [['error', 'Herstelpunt maken mislukt (import gaat door):', FOUT]] }, zonder('herstelpunten'))).toEqual(ANTWOORD);
    expect(mem.importHistory).toEqual([{ ...HISTORIEK, snapshotPath: null }]);
    expect(mem.planning).toEqual([PLANNING[0], PLANNING[1], PLANNING[4], ...DIENSTEN]);
    expect(logboek()).toEqual([['Pieter Planner', 'planning', LOG_KOP, LOGREGEL()]]);
    expect(seintjes()).toEqual(SEINTJES);
  });

  it.each<[string, string[], string[]]>([['', [], []], [', na de waarschuwing die er al was', ['Emma Evens'], [ACHTERAAN]]])('de historiek is niet bewaard: de import gaat door, en de planner leest het in het antwoord en in het logboek%s', async (_erbij, achteraan, eerder) => {
    mem.historiekFaalt = true;
    expect(await lukt({ achteraan }, zonder('historiek'))).toEqual({ ...ANTWOORD, parserWaarschuwingen: [...eerder, NIET_VASTGELEGD] });
    expect(logboek()).toEqual([['Pieter Planner', 'planning', 'Herstelpunt niet vastgelegd', NIET_VASTGELEGD], ['Pieter Planner', 'planning', LOG_KOP, LOGREGEL()]]);
    expect(seintjes()).toEqual(SEINTJES);
  });

  it('de historiek is niet bewaard: ook dan wacht elke stap op de vorige, en de melding komt eerst in het logboek', async () => {
    mem.historiekFaalt = true;
    const stappen = await volg();
    await lukt({}, zonder('historiek'));
    expect(stappen.slice(NAKIJKEN.length + 5)).toEqual([
      ['logActivity', 'Pieter Planner', 'planning', 'Herstelpunt niet vastgelegd', NIET_VASTGELEGD], ['logActivity', 'Pieter Planner', 'planning', LOG_KOP, LOGREGEL()],
      ...SEINTJES.map(([wie, wat], i) => [i ? '+ sendPushToUsers' : 'sendPushToUsers', wie, wat]),
    ]);
  });

  // De laatste drie vangen een storing in het echt bijna altijd zelf op, en dan gaat de import door.
  // Hier staat wat er gebeurt als er toch een fout doorkomt.
  it.each<[string, Deel[]]>([
    // wat er op dat moment al staat
    ['laadOpbouwBron', []], ['getLeaveData', []], ['getSwapsData', []], ['getPlanningData', []],
    ['replacePlanningAndMatrix', ['herstelpunten']],
    ['savePlanningMatrixHistoryEntry', ['matrix', 'planning', 'herstelpunten']],
    ['logActivity', ['matrix', 'planning', 'historiek', 'herstelpunten']],
    ['sendPushToUsers', ['matrix', 'planning', 'logboek', 'historiek', 'herstelpunten']],
  ])('een storing bij %s: de import stopt daar, met de fout in het logboek van de server', async (stap, delen) => {
    vang(stap === 'sendPushToUsers' ? await push() : await opslag(), stap, mislukt);
    expect(await leesIn({ server: [['error', 'Planning importeren is mislukt.', FOUT]] })).toEqual({ status: 500, antwoord: { error: 'Planning importeren is mislukt.' }, anders: delen });
  });
});
