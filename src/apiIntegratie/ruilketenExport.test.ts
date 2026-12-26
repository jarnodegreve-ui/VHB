// @vitest-environment node
// 17C.1 — de afgesproken overdrachten zijn de bron van de verwachting.
// Een fout op het bord mag niet ook de verwachting voor Excel bepalen.
import { beforeEach, describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { api, baseUrl, invalidateUsersCache, mem, tik } from './harnas';

const dag = '2027-01-13';
const morgen = '2027-01-14';
const token = 'tok-planner';
const maand = '/api/month-planning?month=2027-01';
const namen = ['Chauffeur A', 'Chauffeur B', 'Chauffeur C', 'Chauffeur D'];
const ids = ['3', '4', '7', '8'];
const dagtype = (datum: string) => datum === dag ? '23' : '24';
const excelDag = (datum: string) => Date.parse(datum) / 86400000 + 25569;
const overname = {
  id: 'ab', shiftId: dag + '-3-2101-1', requesterId: '3', targetDriverId: '4', swapType: 'overname',
  status: 'approved', shiftDate: dag, shiftLine: '2101', createdAt: '2027-01-04T08:30:00Z', decidedAt: '2027-01-04T09:00:00Z',
};
const doorgeven = {
  ...overname, id: 'bc', requesterId: '4', targetDriverId: '7', decidedAt: '2027-01-04T10:00:00Z',
};
// Bewust in omgekeerde volgorde, zoals bij een lijst met de recentste bovenaan.
const keten = [doorgeven, { ...overname, status: 'completed' }];
const wissel = { ...overname, swapType: 'ruil', returnDate: dag, returnCode: '2102' };
const school = { ...overname, shiftId: 'school-ab', shiftLine: 'EEK6' };
const schoolDoor = { ...doorgeven, shiftId: 'school-bc', shiftLine: 'EEK6' };

// Elke rij in de volgorde A, B, C. D blijft op elke geteste dag controlechauffeur.
function dagrij(a: string, b: string, c = 'vrij', datum = dag) {
  return { datum, codes: [a, b, c, '2103'] };
}
type Dagrij = ReturnType<typeof dagrij>;
const gevallen = [
  { naam: 'gewone overname', ruilen: [overname],
    bron: [dagrij('2101', 'vrij')], verwacht: [dagrij('vrij', '2101')] },
  { naam: 'echte tegenruil op dezelfde dag', ruilen: [wissel],
    bron: [dagrij('2101', '2102')], verwacht: [dagrij('2102', '2101')] },
  { naam: 'tegenprestatie op de volgende dag', ruilen: [{ ...wissel, returnDate: morgen }],
    bron: [dagrij('2101', 'vrij'), dagrij('vrij', '2102', 'vrij', morgen)],
    verwacht: [dagrij('vrij', '2101'), dagrij('2102', 'vrij', 'vrij', morgen)] },
  { naam: 'Excel bevat de laatste ontvanger al', ruilen: keten,
    bron: [dagrij('vrij', '2102', '2101')], verwacht: [dagrij('vrij', '2102', '2101')] },
  { naam: 'schoolrit zonder uren overnemen', ruilen: [school],
    bron: [dagrij('EEK6', 'vrij')], verwacht: [dagrij('vrij', 'EEK6')] },
  { naam: '2101 doorgeven terwijl B zelf 2102 rijdt', ruilen: keten,
    bron: [dagrij('2101', '2102')], verwacht: [dagrij('vrij', '2102', '2101')] },
  { naam: '2101 doorgeven terwijl B de schoolrit houdt', ruilen: keten,
    bron: [dagrij('2101', 'EEK6')], verwacht: [dagrij('vrij', 'EEK6', '2101')] },
  { naam: 'schoolrit doorgeven terwijl B zelf 2102 rijdt', ruilen: [schoolDoor, school],
    bron: [dagrij('EEK6', '2102')], verwacht: [dagrij('vrij', '2102', 'EEK6')] },
];

beforeEach(() => {
  for (const i of [2, 3]) mem.users.push({
    id: ids[i], name: namen[i], email: ids[i] + '@vhb.invalid', role: 'chauffeur', isActive: true,
  });
  invalidateUsersCache();
  mem.periodeImportGetrouw = true;
  mem.planningMatrix = [];
  mem.planning = [];
  mem.leave = [];
  mem.planningCodes = [
    { code: 'vrij', category: 'absence', description: 'Vrij', countsAsShift: false, isDayOff: true },
    { code: 'eek6', category: 'service', description: 'Schoolrit', countsAsShift: true, isDayOff: false },
  ];
  mem.services = [
    { id: 'x', serviceNumber: '2101', startTime: '06:10', endTime: '09:15', loopnr: '101',
      startTime2: '14:20', endTime2: '17:30', loopnr2: '102' },
    { id: 'y', serviceNumber: '2102', startTime: '07:00', endTime: '13:00', loopnr: '201' },
    { id: 'z', serviceNumber: '2103', startTime: '09:30', endTime: '15:30', loopnr: '301' },
  ];
});

function bestand(rijen: Dagrij[]) {
  const wb = XLSX.utils.book_new();
  const data = [
    ['datum', 'dagtype', ...namen, 'aantal'],
    ...rijen.map(({ datum, codes }) => [excelDag(datum), dagtype(datum), ...codes, codes.filter(c => c !== 'vrij').length]),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), 'praktijk');
  return XLSX.write(wb, { type: 'base64', bookType: 'xlsx' }) as string;
}

async function verwerk(stap: 'preview' | 'import', xlsxBase64: string, tot: string) {
  const body = { xlsxBase64, periode: { van: dag, tot } };
  const res = await api('POST', '/api/planning-matrix/' + stap, { token, body });
  expect(res.status, JSON.stringify(res.json.error)).toBe(200);
  expect(res.json.dienstConflicten ?? []).toEqual([]);
  return res.json;
}

async function voorbeeldMetConflict(xlsxBase64: string) {
  const res = await api('POST', '/api/planning-matrix/preview', { token, body: { xlsxBase64, periode: { van: dag, tot: dag } } });
  expect(res.status).toBe(200);
  expect(res.json.dienstConflicten).toHaveLength(1);
  return res.json;
}

async function exporteer() {
  const res = await fetch(baseUrl + maand + '&format=xlsx', {
    headers: { Authorization: 'Bearer ' + token, 'X-Device-Token': 'dev-ok' },
  });
  expect(res.status).toBe(200);
  const bytes = Buffer.from(await res.arrayBuffer());
  const boek = XLSX.read(bytes, { type: 'buffer' });
  const lees = (naam: string) => XLSX.utils.sheet_to_json<(string | number)[]>(boek.Sheets[naam], { header: 1, defval: '' });
  return { praktijk: lees('praktijk'), overzicht: lees('maandoverzicht'), ongewijzigd: bytes.toString('base64') };
}

// Controleer alle delen, uren en loopnummers, ook van D. Een code zonder uren
// mag geen fictieve tijdregel opleveren.
function tijdregels() {
  return mem.planning.map(s => [s.date, s.driverId, s.line, s.startTime, s.endTime, s.loopnr].join('/')).sort();
}

function verwachteRegels(rijen: Dagrij[]) {
  const delen: Record<string, string[]> = {
    '2101': ['06:10/09:15/101', '14:20/17:30/102'],
    '2102': ['07:00/13:00/201'], '2103': ['09:30/15:30/301'],
    vrij: [], EEK6: [],
  };
  return rijen.flatMap(({ datum, codes }) => codes.flatMap((c, i) =>
    delen[c].map(deel => [datum, ids[i], c, deel].join('/')))).sort();
}

function telling(codes: string[]) {
  const minuten = codes.reduce((som, c) => som + (c === '2101' ? 375 : c === '2102' || c === '2103' ? 360 : 0), 0);
  const uren = Math.floor(minuten / 60) + ':' + String(minuten % 60).padStart(2, '0');
  return [codes.filter(c => c.startsWith('21')).length, uren, codes.filter(c => c === 'EEK6').length,
    codes.filter(c => c === 'vrij').length];
}

describe.each(gevallen)('$naam', ({ ruilen, bron, verwacht }) => {
  const tot = verwacht[verwacht.length - 1].datum;
  beforeEach(async () => {
    mem.swaps = structuredClone(ruilen);
    mem.coverageExpectations = Object.fromEntries(bron.map(({ datum, codes }) =>
      [dagtype(datum), codes.filter(c => c !== 'vrij')]));
    const invoer = bestand(bron);
    const vb = await verwerk('preview', invoer, tot);
    expect(vb.plan).toBeTruthy();
    expect(mem.planning).toEqual([]);
    await verwerk('import', invoer, tot);
    expect(tijdregels()).toEqual(verwachteRegels(verwacht));
    expect(mem.swaps).toEqual(ruilen);
  });

  it('Dekking telt de verwachte diensten en volgt de laatste ontvanger bij ziekte', async () => {
    // De gewone telling bewijst op zichzelf niet wie rijdt. Test per chauffeur
    // afzonderlijk welke dienst wegvalt als die persoon afwezig is.
    for (const { datum, codes } of verwacht) {
      const dagdekking = async () => {
        const res = await api('GET', '/api/coverage-gaps?from=' + datum + '&to=' + datum, { token });
        expect(res.status).toBe(200);
        return res.json.days[0];
      };
      const aantal = codes.filter(c => c !== 'vrij').length;
      mem.leave = [];
      expect(await dagdekking()).toMatchObject({ expected: aantal, covered: aantal, missing: [] });
      for (const [i, id] of ids.entries()) {
        mem.leave = [{ id: 'ziek', userId: id, type: 'ziekte', status: 'approved', startDate: datum, endDate: datum }];
        const dekking = await dagdekking();
        const weg = codes[i] === 'vrij' ? [] : [codes[i]];
        expect(dekking.missing, namen[i] + ' op ' + datum).toEqual(weg);
        expect(dekking.covered).toBe(aantal - weg.length);
      }
    }
  });

  it('maandbord en praktijk geven per dag alleen de afgesproken diensten terug', async () => {
    const bord = await api('GET', maand, { token });
    expect(bord.status).toBe(200);
    const { praktijk } = await exporteer();
    for (const { datum, codes } of verwacht) {
      const rij = praktijk.find(r => r[0] === excelDag(datum));
      expect(praktijk[0]).toEqual(expect.arrayContaining(namen));
      expect(rij).toBeDefined();
      expect.soft(ids.map(id => bord.json.cells[id][datum]?.code), 'Maandbord ' + datum).toEqual(codes);
      expect.soft(namen.map(n => rij![praktijk[0].indexOf(n)]), 'Praktijk ' + datum).toEqual(codes);
    }
  });

  it('maandoverzicht telt diensten, uren, ander werk en vrije dagen bij de juiste persoon', async () => {
    const { overzicht } = await exporteer();
    const kop = overzicht.find(r => r[0] === 'chauffeur')!;
    const velden = ['diensten', 'uren diensten', 'ander werk', 'vrij'];
    const perNaam = namen.map(n => overzicht.find(r => r[0] === n)!);
    expect(kop).toEqual(expect.arrayContaining(velden));
    expect(perNaam.every(Boolean)).toBe(true);
    expect(perNaam.map(r => velden.map(k => r[kop.indexOf(k)]))).toEqual(
      ids.map((_, i) => telling(verwacht.map(r => r.codes[i]))),
    );
  });

  it('herimport van exact dezelfde export verplaatst geen opdracht', async () => {
    const { ongewijzigd } = await exporteer();
    const voor = tijdregels();
    const matrixVoor = structuredClone(mem.planningMatrix);
    const vb = await verwerk('preview', ongewijzigd, tot);
    expect(tijdregels()).toEqual(voor);
    expect(mem.planningMatrix).toEqual(matrixVoor);
    expect.soft(vb.plan.totaal.chauffeurs, 'Onverwachte roosterwijziging in het voorbeeld').toBe(0);
    expect.soft(vb.codeWijzigingen).toEqual([]);
    await verwerk('import', ongewijzigd, tot);
    expect.soft(tijdregels(), 'Rooster na herimport').toEqual(voor);
    expect(mem.swaps).toEqual(ruilen);
    for (const { datum, codes } of verwacht) {
      const rij = mem.planningMatrix.find(r => r.source_date === datum)!;
      expect.soft(namen.map(n => rij.assignments[n]), 'Opgeslagen matrix ' + datum).toEqual(codes);
    }
  });
});

it.each(['EEK6', '2101'])('ziek tijdens verlof na een overname: de beheerder kan %s precies één keer van B overzetten', async line => {
  const [a, b, c, d] = ids;
  mem.swaps = [];
  await verwerk('import', bestand([dagrij(line, 'vrij')]), dag);
  const wissel = (fromDriverId: string, toDriverId: string) => api('POST', '/api/admin/shift-swap', {
    token: 'tok-admin', body: { date: dag, line, fromDriverId, toDriverId, reason: 'Vervanging' },
  });
  const bord = async () => (await api('GET', maand, { token })).json.cells;
  expect((await wissel(a, b)).status).toBe(200);
  tik();

  const periode = { userId: b, startDate: dag, endDate: dag };
  mem.leave = [{ ...periode, id: 'bv', type: 'betaald_verlof', status: 'approved' }];
  expect((await api('POST', '/api/leave/sick-report', { token, body: periode })).status).toBe(200);
  expect.soft((await bord())[b][dag]).toMatchObject({ code: 'ziek', hiddenService: line });

  // D rijdt al 2103. De beheerder zet de opdracht over naar de vrije C.
  const bezet = await wissel(b, d);
  expect(bezet.status).toBe(409);
  expect.soft(bezet.json.error).toContain('2103');
  expect((await wissel(b, c)).status).toBe(200);
  expect((await wissel(b, a)).status).toBe(409);
  expect((await wissel(c, b)).status).toBe(409);
  expect(mem.swaps).toHaveLength(2);
  const cells = await bord();
  expect(ids.map(id => cells[id][dag].code)).toEqual(['vrij', 'ziek', line, '2103']);
  expect(cells[b][dag].hiddenService).toBeUndefined();
  expect(tijdregels()).toEqual(verwachteRegels([dagrij('vrij', 'vrij', line)]));
});

describe('17C.5 · verdeling van codediensten vóór de import', () => {
  beforeEach(() => {
    mem.swaps = [];
    for (const code of ['GAR', 'BUR']) mem.planningCodes.push({ ...mem.planningCodes[1], code });
  });

  it('toont een gewone verhuizing, ook als het rooster met uren gelijk blijft', async () => {
    await verwerk('import', bestand([dagrij('EEK6', 'vrij')]), dag);
    const voor = structuredClone(mem.planningMatrix);
    const vb = await verwerk('preview', bestand([dagrij('vrij', 'eek6')]), dag);
    expect(vb.plan.totaal.chauffeurs).toBe(0);
    expect(vb.codeWijzigingen).toEqual([{ dag, code: 'EEK6', nu: [namen[0]], straks: [namen[1]] }]);
    expect(mem.planningMatrix).toEqual(voor);
  });

  it('toont alle houders van een herhaalde code, toevoegingen en verwijderingen, zonder verzonnen koppels', async () => {
    await verwerk('import', bestand([dagrij('BUR', 'GAR', 'GAR')]), dag);
    const vb = await verwerk('preview', bestand([dagrij('GAR', 'GAR', 'EEK6')]), dag);
    expect(vb.codeWijzigingen).toEqual([
      { dag, code: 'BUR', nu: [namen[0]], straks: [] },
      { dag, code: 'EEK6', nu: [], straks: [namen[2]] },
      { dag, code: 'GAR', nu: [namen[1], namen[2]], straks: [namen[0], namen[1]] },
    ]);
  });

  it('vergelijkt na doorgeven en voltooiing, ook als de nieuwe Excel de keten al bevat', async () => {
    mem.swaps = [schoolDoor, { ...school, status: 'completed' }];
    await verwerk('import', bestand([dagrij('EEK6', 'vrij')]), dag);
    const voor = structuredClone(mem.swaps);
    const vb = await verwerk('preview', bestand([dagrij('vrij', 'vrij', 'eek6')]), dag);
    expect(vb.codeWijzigingen).toEqual([]);
    const weg = await verwerk('preview', bestand([dagrij('vrij', 'vrij')]), dag);
    expect(weg.codeWijzigingen).toEqual([{ dag, code: 'EEK6', nu: [namen[2]], straks: [] }]);
    expect(mem.swaps).toEqual(voor);
  });

  it('toont de eindontvanger onder ziekte en verlof en behoudt de twee waarschuwingen', async () => {
    mem.swaps = [schoolDoor, school];
    mem.leave = ['ziekte', 'betaald_verlof'].map(type => ({
      id: type, type, status: 'approved', userId: ids[2], startDate: dag, endDate: dag,
    }));
    const xlsx = bestand([dagrij('EEK6', 'vrij')]);
    const vb = await verwerk('preview', xlsx, dag);
    expect(vb.codeWijzigingen).toEqual([{ dag, code: 'EEK6', nu: [], straks: [namen[2]] }]);
    expect(vb.ziekteDiensten).toMatchObject([{ driverId: ids[2] }]);
    expect(vb.verlofBijCodediensten).toMatchObject([{ driverId: ids[2] }]);
    await verwerk('import', xlsx, dag);
    expect((await verwerk('preview', xlsx, dag)).codeWijzigingen).toEqual([]);
  });

  it('verwerkt een tegenprestatie uit de vorige periode en negeert nog openstaande ruilen', async () => {
    mem.swaps = [
      { ...wissel, shiftDate: '2027-01-12', returnCode: 'GAR', returnDate: dag },
      { ...school, status: 'pending', shiftDate: morgen },
    ];
    const vb = await verwerk('preview', bestand([dagrij('vrij', 'GAR'), dagrij('EEK6', 'vrij', 'vrij', morgen)]), morgen);
    expect(vb.codeWijzigingen).toEqual([
      { dag, code: 'GAR', nu: [], straks: [namen[0]] },
      { dag: morgen, code: 'EEK6', nu: [], straks: [namen[0]] },
    ]);
  });

  it('volgt beide kanten van een ruil over een maandgrens', async () => {
    const februari = '2027-02-01';
    mem.swaps = [{ ...school, swapType: 'ruil', returnDate: februari, returnCode: 'BUR' }];
    const vb = await verwerk('preview', bestand([dagrij('EEK6', 'vrij'), dagrij('vrij', 'BUR', 'vrij', februari)]), februari);
    expect(vb.codeWijzigingen).toEqual([
      { dag, code: 'EEK6', nu: [], straks: [namen[1]] },
      { dag: februari, code: 'BUR', nu: [], straks: [namen[0]] },
    ]);
  });

  it('telt een verdwenen dag binnen het vervangen tijdvak mee en laat de rest met rust', async () => {
    const derde = '2027-01-15';
    await verwerk('import', bestand([dagrij('BUR', 'vrij'), dagrij('GAR', 'vrij', 'vrij', morgen)]), morgen);
    const xlsx = bestand([dagrij('BUR', 'vrij'), dagrij('vrij', 'vrij', 'vrij', derde)]);
    expect((await verwerk('preview', xlsx, dag)).codeWijzigingen).toEqual([]);
    expect((await verwerk('preview', xlsx, derde)).codeWijzigingen).toEqual([
      { dag: morgen, code: 'GAR', nu: [namen[0]], straks: [] },
    ]);
    await verwerk('import', xlsx, derde);
    expect(mem.planningMatrix.some(r => r.source_date === morgen)).toBe(false);
  });

  it('een keuze uit het bestand: een codedienst op een dag die niet gekozen is, blijft staan en geldt niet als verdwenen', async () => {
    const xlsxBase64 = bestand([dagrij('BUR', 'vrij'), dagrij('GAR', 'vrij', 'vrij', morgen)]);
    await verwerk('import', xlsxBase64, morgen);
    for (const gekozen of [morgen, dag]) {
      const { status, json } = await api('POST', '/api/planning-matrix/preview', { token, body: { xlsxBase64, periode: { van: gekozen, tot: gekozen } } });
      expect([gekozen, status, json.codeWijzigingen]).toEqual([gekozen, 200, []]);
    }
  });

  it('de versie op de dag zelf beslist, ook bij een dienst zonder geldige tijden', async () => {
    mem.dienstregelingen = [{ id: 'v1', geldigVanaf: '2027-01-01' }, { id: 'v2', geldigVanaf: morgen }];
    mem.services.push(
      { id: 's', serviceNumber: 'EEK6', startTime: '', endTime: '', dienstregelingId: 'v1' },
      { id: 't', serviceNumber: '2103', startTime: '07:00', endTime: '12:00', dienstregelingId: 'v2' },
    );
    const vb = await verwerk('preview', bestand([dagrij('EEK6', 'vrij'), dagrij('EEK6', 'vrij', 'vrij', morgen)]), morgen);
    expect(vb.servicesWithoutSegments).toEqual(['EEK6']);
    expect(vb.codeWijzigingen).toEqual([{ dag: morgen, code: 'EEK6', nu: [], straks: [namen[0]] }]);
  });

  it('behoudt het oude maandbord met twee keer EEK6 maar blokkeert dezelfde Excel na de ruil', async () => {
    const xlsx = bestand([dagrij('EEK6', 'EEK6')]);
    await verwerk('import', xlsx, dag);
    mem.swaps = [school];
    const vb = await voorbeeldMetConflict(xlsx);
    expect(vb.dienstConflicten[0].dubbeleSchoolritten).toEqual([{ dienst: 'EEK6', kolommen: namen.slice(0, 2) }]);
    expect(vb.codeWijzigingen).toBeNull();
    const bord = (await api('GET', maand, { token })).json.cells;
    expect(ids.slice(0, 2).map(id => bord[id][dag].code)).toEqual(['EEK6', 'EEK6']);
    const minder = await verwerk('preview', bestand([dagrij('EEK6', 'vrij')]), dag);
    expect(minder.codeWijzigingen).toEqual([{ dag, code: 'EEK6', nu: [namen[0], namen[1]], straks: [namen[1]] }]);
  });

  it('onbekende oude chauffeur met een codedienst geeft geen schijnzekerheid', async () => {
    const xlsx = bestand([dagrij('vrij', 'vrij')]);
    mem.planningMatrix = [{ source_date: dag, assignments: { Onbekend: 'GAR' } }];
    expect((await verwerk('preview', xlsx, dag)).codeWijzigingen).toBeNull();
  });

  it('neemt bij een oude dubbele eindstand de bestaande bordweergave als vertrekpunt', async () => {
    mem.swaps = [school];
    mem.planningMatrix = [{ source_date: dag, assignments: { [namen[0]]: 'EEK6', [namen[1]]: '2102' } }];
    const vb = await verwerk('preview', bestand([dagrij('vrij', 'vrij')]), dag);
    expect(vb.codeWijzigingen).toEqual([{ dag, code: 'EEK6', nu: [namen[1]], straks: [] }]);
  });

  it('geeft geen verdeling bij een geblokkeerde import', async () => {
    mem.swaps = [school];
    const res = await api('POST', '/api/planning-matrix/preview', {
      token, body: { xlsxBase64: bestand([dagrij('EEK6', '2102')]) },
    });
    expect(res.status).toBe(200);
    expect(res.json.dienstConflicten).toHaveLength(1);
    expect(res.json.codeWijzigingen).toBeNull();
  });
});

describe('17D.2 · waarschuwingen bij de codedienst onder een afwezigheid', () => {
  const garage = { ...school, shiftLine: 'GAR' };
  beforeEach(() => {
    mem.planningCodes.push({ ...mem.planningCodes[1], code: 'GAR', description: 'Garage' });
  });

  const afwezig = (userId: string, type: string, date = dag) => ({
    id: userId + type + date, userId, type, status: 'approved', startDate: date, endDate: date,
  });
  const waarschuwingen = (antwoord: { verlofBijCodediensten: unknown[]; ziekteDiensten: unknown[] }) => ({
    verlof: antwoord.verlofBijCodediensten, ziekte: antwoord.ziekteDiensten,
  });

  it.each(['approved', 'pending', 'completed'].flatMap(status =>
    ['ziekte', 'betaald_verlof', 'klein_verlet'].flatMap(type =>
      ids.slice(0, 2).flatMap(userId => ['GAR', 'EEK6'].map(code => ({ status, type, userId, code }))))))
  ('volgt de cel van $userId bij twee keer $code, $type en een overname met status $status', async ({ status, type, userId, code }) => {
    mem.swaps = [{ ...school, status, shiftLine: code }];
    mem.leave = [afwezig(userId, type)];
    const invoer = bestand([dagrij(code, code)]);
    const blokkeer = code === 'EEK6' && status !== 'pending';
    const vb = blokkeer ? await voorbeeldMetConflict(invoer) : await verwerk('preview', invoer, dag);
    expect(vb.codeWijzigingen).toEqual(blokkeer ? null : [{ dag, code, nu: [], straks: namen.slice(0, 2) }]);
    expect(vb.verlofConflicts).toEqual([]);
    const melding = { driverId: userId, driverName: namen[ids.indexOf(userId)], date: dag,
      serviceNumber: code, leaveStart: dag, leaveEnd: dag };
    expect(waarschuwingen(vb)).toEqual(type === 'ziekte'
      ? { ziekte: [melding], verlof: [] } : { ziekte: [], verlof: [melding] });
    if (blokkeer) {
      const res = await api('POST', '/api/planning-matrix/import', { token, body: { xlsxBase64: invoer, periode: { van: dag, tot: dag } } });
      expect(res.status).toBe(400);
      expect(res.json.dienstConflicten[0].dubbeleSchoolritten).toHaveLength(1);
      expect(waarschuwingen(res.json)).toEqual(waarschuwingen(vb));
      expect(mem.planningMatrix).toEqual([]);
      return;
    }
    const resultaat = await verwerk('import', invoer, dag);
    expect(waarschuwingen(resultaat)).toEqual(waarschuwingen(vb));
    const bord = (await api('GET', maand, { token })).json.cells;
    expect(bord[userId][dag].hiddenService).toBe(code);
  });

  it('houdt beide lijsten volledig bij ziekte tijdens verlof, ook zonder wijziging bij herimport', async () => {
    mem.swaps = [garage];
    mem.leave = ids.slice(0, 2).flatMap(id => [afwezig(id, 'ziekte'), afwezig(id, 'betaald_verlof')]);
    const invoer = bestand([dagrij('GAR', 'GAR')]);
    const vb = await verwerk('preview', invoer, dag);
    const houders = vb.codeWijzigingen[0].straks;
    expect(houders).toEqual(namen.slice(0, 2));
    for (const lijst of [vb.ziekteDiensten, vb.verlofBijCodediensten]) {
      expect(lijst.map((m: { driverName: string }) => m.driverName).sort()).toEqual(houders);
    }
    expect(waarschuwingen(await verwerk('import', invoer, dag))).toEqual(waarschuwingen(vb));
    const bord = (await api('GET', maand, { token })).json.cells;
    for (const id of ids.slice(0, 2)) expect(bord[id][dag]).toMatchObject({ hiddenService: 'GAR', code: 'ziek' });
    const opnieuw = await verwerk('preview', invoer, dag);
    expect(opnieuw.codeWijzigingen).toEqual([]);
    expect(waarschuwingen(opnieuw)).toEqual(waarschuwingen(vb));
    expect(waarschuwingen(await verwerk('import', invoer, dag))).toEqual(waarschuwingen(vb));
  });

  it('controleert opnieuw na goedkeuring en waarschuwt de vrije gever niet', async () => {
    mem.swaps = [{ ...school, status: 'pending' }];
    mem.leave = [afwezig(ids[0], 'ziekte'), afwezig(ids[1], 'klein_verlet')];
    const invoer = bestand([dagrij('EEK6', 'vrij')]);
    const vb = await verwerk('preview', invoer, dag);
    expect(waarschuwingen(vb)).toMatchObject({ ziekte: [{ driverId: ids[0] }], verlof: [] });
    mem.swaps[0].status = 'approved';
    const resultaat = await verwerk('import', invoer, dag);
    expect(waarschuwingen(resultaat)).toMatchObject({ ziekte: [], verlof: [{ driverId: ids[1] }] });
  });

  it('laat een ontvanger uit dienst buiten het bord en de waarschuwingen', async () => {
    mem.users.find(u => u.id === ids[1])!.isActive = false;
    invalidateUsersCache();
    mem.swaps = [school];
    mem.leave = [afwezig(ids[1], 'ziekte')];
    const invoer = bestand([dagrij('EEK6', 'vrij')]);
    for (const stap of ['preview', 'import'] as const) {
      expect(waarschuwingen(await verwerk(stap, invoer, dag))).toEqual({ ziekte: [], verlof: [] });
    }
    expect((await api('GET', maand, { token })).json.cells[ids[1]]).toBeUndefined();
  });

  it('toont de waarschuwingen ook als de oude matrix niet te vergelijken is', async () => {
    mem.planningMatrix = [{ source_date: dag, assignments: { Onbekend: 'GAR' } }];
    mem.swaps = [garage];
    mem.leave = [afwezig(ids[0], 'betaald_verlof')];
    const invoer = bestand([dagrij('GAR', 'GAR')]);
    const vb = await verwerk('preview', invoer, dag);
    expect(vb.codeWijzigingen).toBeNull();
    expect(vb.verlofBijCodediensten).toMatchObject([{ driverId: ids[0] }]);
    expect(waarschuwingen(await verwerk('import', invoer, dag))).toEqual(waarschuwingen(vb));
  });

  it('houdt de waarschuwingen binnen de geselecteerde periode en volgt een tegenruil over de maandgrens', async () => {
    const februari = '2027-02-01';
    mem.swaps = [{ ...school, swapType: 'ruil', returnCode: 'GAR', returnDate: februari }];
    mem.leave = [afwezig(ids[1], 'ziekte'), afwezig(ids[0], 'ziekte', februari),
      { ...afwezig(ids[0], 'klein_verlet', februari), status: 'pending' }];
    const invoer = bestand([dagrij('EEK6', 'vrij'), dagrij('vrij', 'GAR', 'vrij', februari)]);
    const selectie = await verwerk('preview', invoer, dag);
    expect(selectie.ziekteDiensten).toMatchObject([{ date: dag, driverId: ids[1], serviceNumber: 'EEK6' }]);
    const vb = await verwerk('preview', invoer, februari);
    expect(vb.ziekteDiensten).toMatchObject([
      { date: dag, driverId: ids[1], serviceNumber: 'EEK6' },
      { date: februari, driverId: ids[0], serviceNumber: 'GAR' },
    ]);
    expect(vb.verlofBijCodediensten).toEqual([]);
    expect(waarschuwingen(await verwerk('import', invoer, februari))).toEqual(waarschuwingen(vb));
  });

  it('houdt ziekte en verlof bij de planner, ook wanneer beide chauffeurs dezelfde codedienst hebben', async () => {
    mem.swaps = [garage];
    mem.leave = [afwezig(ids[0], 'ziekte'), afwezig(ids[1], 'klein_verlet')];
    const voor = structuredClone([mem.swaps, mem.leave]);
    const invoer = bestand([dagrij('GAR', 'GAR')]);
    const diensten = mem.servicesLezingen;
    for (const stap of ['preview', 'import'] as const) {
      expect(waarschuwingen(await verwerk(stap, invoer, dag))).toMatchObject({
        ziekte: [{ driverId: ids[0] }], verlof: [{ driverId: ids[1] }],
      });
    }
    expect(mem.servicesLezingen - diensten).toBe(2);
    expect([mem.swaps, mem.leave]).toEqual(voor);
    expect(mem.pushesSent.flatMap(m => m.userIds)).not.toContain(ids[0]);
    expect(mem.pushesSent.flatMap(m => m.userIds)).not.toContain(ids[1]);
    expect(JSON.stringify(mem.pushesSent)).not.toMatch(/ziek|klein.verlet|verlof/i);
  });
});
