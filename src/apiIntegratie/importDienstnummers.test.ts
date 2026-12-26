// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { api, invalidateUsersCache, mem } from './harnas';

const dag = '2027-01-13';
const volgende = '2027-01-14';
const kop = ['datum', 'dagtype', 'Chauffeur A', 'Chauffeur B', 'Chauffeur C', 'aantal'];
const rij = (a: string, b: string, c = 'vrij', datum = dag) =>
  [Date.parse(datum) / 86400000 + 25569, '23', a, b, c, 3];
const overname = {
  id: 's1', shiftId: 'x', requesterId: '3', targetDriverId: '4', status: 'approved', swapType: 'overname',
  shiftDate: dag, shiftLine: '2101', createdAt: '2027-01-04T09:10:00Z', decidedAt: '2027-01-04T09:30:00Z',
};

function bestand(rijen: unknown[][], kolommen = kop) {
  const boek = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(boek, XLSX.utils.aoa_to_sheet([kolommen, ...rijen]), 'praktijk');
  return { xlsxBase64: XLSX.write(boek, { type: 'base64', bookType: 'xlsx' }) as string };
}
const voorbeeld = (body: object) => api('POST', '/api/planning-matrix/preview', { token: 'tok-planner', body });
/** Een import gaat nooit zonder periode. Deze is ruimer dan elk bestand hier, dus het hele bestand telt. */
const HEEL_BESTAND = { van: '2020-01-01', tot: '2039-12-31' };
const importeer = (body: object, token = 'tok-planner') => api('POST', '/api/planning-matrix/import', { token, body: { periode: HEEL_BESTAND, ...body } });
const stand = () => structuredClone({
  planning: mem.planning, matrix: mem.planningMatrix, ruilen: mem.swaps, verlof: mem.leave,
  kopie: mem.snapshots, historiek: mem.importHistory, berichten: mem.pushesSent, meldingen: mem.meldingen, log: mem.activity,
  lezingen: mem.planningLezingen,
});

beforeEach(() => {
  mem.users.push({ id: '7', name: 'Chauffeur C', email: 'c@vhb.invalid', role: 'chauffeur', isActive: true });
  invalidateUsersCache();
  mem.periodeImportGetrouw = true;
  mem.planningCodes = [{ code: 'vrij', category: 'absence', description: 'Geen dienst', countsAsShift: false, isPaidAbsence: false, isDayOff: true }];
  mem.leave = [];
  mem.services = [
    { id: 'x', serviceNumber: '2101', startTime: '06:10', endTime: '09:15', startTime2: '14:20', endTime2: '17:30' },
    { id: 'y', serviceNumber: '2102', startTime: '07:00', endTime: '13:00' },
    { id: 'z', serviceNumber: '2304', startTime: '19:00', endTime: '26:16' },
  ];
  mem.swaps = [{ ...overname }];
});

describe('17D.3 · dezelfde codedienst na een ruil', () => {
  beforeEach(() => {
    for (const code of ['EEK1', 'EEK5', 'EEK6', 'EEK8', 'EEK9', 'EEK10', 'GAR', 'BUR', 'BD']) {
      mem.planningCodes.push({ code, category: 'service', countsAsShift: true, description: code });
    }
    mem.swaps[0].shiftLine = 'EEK6';
  });

  it.each(['EEK1', 'EEK5', 'EEK6', 'EEK8', 'EEK9', 'EEK10'])('blokkeert %s voor planner én beheerder zonder opslag', async code => {
    mem.swaps[0].shiftLine = code;
    const invoer = bestand([rij(code, code.toLowerCase())]);
    const voor = stand();
    const vb = (await voorbeeld(invoer)).json;
    expect(vb.dienstConflicten).toMatchObject([{
      date: dag, driverId: '4', dubbeleSchoolritten: [{ dienst: code, kolommen: ['Chauffeur A', 'Chauffeur B'] }],
      ruilen: [{ id: 's1', van: 'Chauffeur A', naar: 'Chauffeur B' }],
    }]);
    expect(vb.plan).toBeNull();
    expect(vb.codeWijzigingen).toBeNull();
    for (const token of ['tok-admin', 'tok-planner']) {
      const res = await importeer({ ...invoer, blocked: false, dienstConflicten: [] }, token);
      expect(res.status).toBe(400);
      expect(res.json).toMatchObject({ blocked: true, dienstConflicten: vb.dienstConflicten });
      expect(res.json.error).toContain('schoolrit ' + code);
      expect(stand()).toEqual(voor);
    }
  });

  it.each(['GAR', 'BUR', 'BD'])('meldt %s bij beide stappen en bij herimport zonder de import te stoppen', async code => {
    mem.swaps[0].shiftLine = code;
    const invoer = bestand([rij(code, code, code)]);
    for (let keer = 0; keer < 2; keer++) {
      const vb = (await voorbeeld(invoer)).json;
      expect(vb.dienstConflicten).toEqual([]);
      expect(vb.gedeeldeCodediensten).toEqual([{
        date: dag, dienst: code, kolommen: ['Chauffeur A', 'Chauffeur B'],
        ruilen: [{ id: 's1', dienst: code, van: 'Chauffeur A', naar: 'Chauffeur B' }],
      }]);
      const res = await importeer(invoer);
      expect(res.status).toBe(200);
      expect(res.json.gedeeldeCodediensten).toEqual(vb.gedeeldeCodediensten);
    }
  });

  it('meldt BD pas bij bevestiging als de overname na het voorbeeld is verwerkt', async () => {
    mem.swaps[0].shiftLine = 'BD';
    mem.swaps[0].status = 'pending';
    const invoer = bestand([rij('bd', 'BD')]);
    expect((await voorbeeld(invoer)).json.gedeeldeCodediensten).toEqual([]);
    mem.swaps[0].status = 'completed';
    const res = await importeer(invoer);
    expect(res.status).toBe(200);
    expect(res.json.gedeeldeCodediensten).toMatchObject([{
      date: dag, dienst: 'BD', kolommen: ['Chauffeur A', 'Chauffeur B'],
    }]);
  });

  it.each(['pending', 'accepted', 'cancelled', 'rejected', 'geen'])('laat gedeelde codes ongemoeid bij status %s', async status => {
    if (status === 'geen') mem.swaps = [];
    else mem.swaps[0].status = status;
    const invoer = bestand([rij('EEK6', 'EEK6'), rij('GAR', 'GAR', 'vrij', volgende)]);
    expect((await voorbeeld(invoer)).json).toMatchObject({ dienstConflicten: [], gedeeldeCodediensten: [] });
    expect((await importeer(invoer)).status).toBe(200);
  });

  it('controleert opnieuw na goedkeuring, ook met omgekeerde Excel-kolommen', async () => {
    mem.swaps[0].status = 'accepted';
    const invoer = bestand([rij('EEK6', 'EEK6')], [kop[0], kop[1], kop[3], kop[2], kop[4], kop[5]]);
    expect((await voorbeeld(invoer)).json.dienstConflicten).toEqual([]);
    mem.swaps[0].status = 'completed';
    const voor = stand();
    const res = await importeer(invoer);
    expect(res.status).toBe(400);
    expect(res.json.dienstConflicten[0].dubbeleSchoolritten[0].kolommen).toEqual(['Chauffeur A', 'Chauffeur B']);
    expect(stand()).toEqual(voor);
  });

  it('controleert de terugrit afzonderlijk, ook bij een deelimport', async () => {
    mem.swaps[0] = { ...overname, swapType: 'ruil', returnDate: volgende, returnCode: 'EEK6' };
    const invoer = bestand([rij('2101', 'vrij'), rij('EEK6', 'EEK6', 'vrij', volgende)]);
    const terug = { ...invoer, periode: { van: volgende, tot: volgende } };
    expect((await voorbeeld(terug)).json.dienstConflicten).toMatchObject([{
      date: volgende, driverId: '3', ruilen: [{ dienst: 'EEK6', van: 'Chauffeur B', naar: 'Chauffeur A' }],
    }]);
    expect((await importeer(terug)).status).toBe(400);
    expect((await importeer({ ...invoer, periode: { van: dag, tot: dag } })).status).toBe(200);
  });

  it('volgt de ruilketen, meldt beide stappen één keer en laat de gecorrigeerde Excel door', async () => {
    mem.swaps.unshift({ ...mem.swaps[0], id: 's2', requesterId: '4', targetDriverId: '7', decidedAt: '2027-01-05T13:00:00Z' });
    const omgekeerd = bestand([rij('eek6', 'EEK6')], [kop[0], kop[1], kop[3], kop[2], kop[4], kop[5]]);
    expect((await voorbeeld(omgekeerd)).json.dienstConflicten).toMatchObject([{
      driverId: '7', dubbeleSchoolritten: [{ dienst: 'EEK6', kolommen: ['Chauffeur A', 'Chauffeur B'] }],
      ruilen: [{ id: 's1' }, { id: 's2' }],
    }]);
    const fout = bestand([rij('EEK6', 'vrij', 'EEK6')]);
    expect((await voorbeeld(fout)).json.dienstConflicten).toMatchObject([{
      driverId: '7', dubbeleSchoolritten: [{ dienst: 'EEK6', kolommen: ['Chauffeur A', 'Chauffeur C'] }],
      ruilen: [{ id: 's1' }, { id: 's2' }],
    }]);
    expect((await importeer(fout)).status).toBe(400);
    for (const r of [rij('EEK6', 'vrij'), rij('vrij', 'vrij', 'EEK6')]) {
      expect((await importeer(bestand([r]))).status).toBe(200);
    }
  });

  it('laat een onafhankelijke derde houder en een al verwerkte overname met rust', async () => {
    for (const r of [rij('EEK6', 'vrij', 'EEK6'), rij('vrij', 'EEK6', 'EEK6')]) {
      const invoer = bestand([r]);
      expect((await voorbeeld(invoer)).json).toMatchObject({ dienstConflicten: [], gedeeldeCodediensten: [] });
      expect((await importeer(invoer)).status).toBe(200);
    }
  });
});

describe('één dienstnummer per dag bij een nieuwe Excel', () => {
  it.each(['approved', 'completed'])('blokkeert beide dubbele tijdvakken zonder enige schrijfactie (%s)', async status => {
    mem.swaps[0].status = status;
    const invoer = bestand([rij('2101', '2101')]);
    const voor = stand();
    const vb = await voorbeeld(invoer);
    expect(vb.status).toBe(200);
    expect(vb.json.dienstConflicten).toEqual([{
      date: dag, driverId: '4', driverName: 'Chauffeur B', diensten: ['2101'],
      dubbeleTijdvakken: [
        { dienst: '2101', startTime: '06:10', endTime: '09:15' },
        { dienst: '2101', startTime: '14:20', endTime: '17:30' },
      ],
      ruilen: [{ id: 's1', dienst: '2101', van: 'Chauffeur A', naar: 'Chauffeur B' }],
    }]);
    expect(vb.json.plan).toBeNull();
    expect(stand()).toEqual(voor);
    for (const token of ['tok-planner', 'tok-admin']) {
      const res = await importeer({ ...invoer, dienstConflicten: [], blocked: false }, token);
      expect(res.status).toBe(400);
      expect(res.json).toMatchObject({ blocked: true, dienstConflicten: vb.json.dienstConflicten });
      expect(res.json.error).toMatch(/Chauffeur B.*13\/01\/2027.*2101.*06:10.*09:15.*dubbel/);
      expect(stand()).toEqual(voor);
    }
  });

  it('controleert opnieuw bij bevestiging en aanvaardt de al verwerkte overname en herimport', async () => {
    mem.swaps[0].status = 'accepted';
    const beide = bestand([rij('2101', '2101')]);
    expect((await voorbeeld(beide)).json.dienstConflicten).toEqual([]);
    mem.swaps[0].status = 'approved';
    const voor = stand();
    expect((await importeer(beide)).status).toBe(400);
    expect(stand()).toEqual(voor);
    for (const invoer of [bestand([rij('2101', 'vrij')]), bestand([rij('vrij', '2101')]), bestand([rij('vrij', '2101')])]) {
      expect((await voorbeeld(invoer)).json.dienstConflicten).toEqual([]);
      expect((await importeer(invoer)).status).toBe(200);
      expect(mem.planning.filter(s => s.date === dag).map(s => [s.driverId, s.startTime, s.endTime]))
        .toEqual([['4', '06:10', '09:15'], ['4', '14:20', '17:30']]);
    }
  });

  it('meldt de uiteindelijke ontvanger C en beide ruilen één keer, ook bij omgekeerde Excel-kolommen', async () => {
    mem.swaps.unshift({ ...overname, id: 's2', requesterId: '4', targetDriverId: '7', decidedAt: '2027-01-04T10:00:00Z' });
    const invoer = bestand([rij('2101', '2101')], [kop[0], kop[1], kop[3], kop[2], kop[4], kop[5]]);
    const voor = stand();
    const res = await importeer(invoer);
    expect(res.status).toBe(400);
    expect(res.json.dienstConflicten).toMatchObject([{
      driverId: '7', diensten: ['2101'], ruilen: [{ id: 's1' }, { id: 's2' }],
    }]);
    expect(stand()).toEqual(voor);
  });

  it('controleert een dubbel tijdvak op de terugdag en laat de heenrit apart toe', async () => {
    mem.swaps = [{ ...overname, swapType: 'ruil', returnDate: volgende, returnCode: '2304' }];
    const invoer = bestand([rij('2101', 'vrij'), rij('2304', '2304', 'vrij', volgende)]);
    const voor = stand();
    const res = await importeer(invoer);
    expect(res.status).toBe(400);
    expect(res.json.dienstConflicten).toMatchObject([{
      driverId: '3', date: volgende, diensten: ['2304'],
      dubbeleTijdvakken: [{ dienst: '2304', startTime: '19:00', endTime: '26:16' }],
      ruilen: [{ id: 's1', van: 'Chauffeur B', naar: 'Chauffeur A' }],
    }]);
    expect(stand()).toEqual(voor);
    expect((await importeer({ ...invoer, periode: { van: dag, tot: dag } })).status).toBe(200);
  });

  it('PL03 geeft hetzelfde conflict in het voorbeeld en bij bevestiging, vóór de eerste schrijfactie', async () => {
    const invoer = bestand([rij('2101', '2102')]);
    const voor = stand();
    const vb = await voorbeeld(invoer);
    expect(vb.status).toBe(200);
    expect(vb.json.dienstConflicten).toMatchObject([{
      date: dag, driverId: '4', driverName: 'Chauffeur B', diensten: ['2101', '2102'],
      ruilen: [{ id: 's1', dienst: '2101', van: 'Chauffeur A', naar: 'Chauffeur B' }],
    }]);
    expect(vb.json.plan).toBeNull();
    expect(stand()).toEqual(voor);
    const res = await importeer(invoer);
    expect(res.status).toBe(400);
    expect(res.json).toMatchObject({ blocked: true, dienstConflicten: vb.json.dienstConflicten });
    expect(res.json.error).toMatch(/Chauffeur B.*13\/01\/2027.*2101.*2102/);
    expect(stand()).toEqual(voor);
  });

  it('weigert ook een rechtstreekse adminimport zonder voorbeeld, zonder overlap en met een afgehandelde ruil', async () => {
    mem.swaps[0].status = 'completed';
    const voor = stand();
    const res = await importeer({ ...bestand([rij('2101', '2304')]), dienstConflicten: [], blocked: false }, 'tok-admin');
    expect(res.status).toBe(400);
    expect(res.json.dienstConflicten).toMatchObject([{ diensten: ['2101', '2304'] }]);
    expect(stand()).toEqual(voor);
  });

  it('controleert opnieuw na een nieuw goedgekeurde overname en aanvaardt de gecorrigeerde Excel', async () => {
    mem.swaps = [];
    const invoer = bestand([rij('2101', '2102')]);
    expect((await voorbeeld(invoer)).json.dienstConflicten).toEqual([]);
    mem.swaps = [{ ...overname }];
    const voor = stand();
    expect((await importeer(invoer)).status).toBe(400);
    expect(stand()).toEqual(voor);
    const juist = bestand([rij('2101', 'vrij')]);
    expect((await voorbeeld(juist)).json.dienstConflicten).toEqual([]);
    expect((await importeer(juist)).status).toBe(200);
    expect(mem.planning.filter(s => s.date === dag).map(s => [s.driverId, s.line])).toEqual([['4', '2101'], ['4', '2101']]);
    expect(mem.importHistory).toHaveLength(voor.historiek.length + 1);
    expect(Object.keys(mem.snapshots)).toHaveLength(Object.keys(voor.kopie).length + 1);
  });

  it('laat een doorgifte A → B → C toe en rekent alleen de laatste houder aan', async () => {
    mem.swaps.unshift({ ...overname, id: 's2', requesterId: '4', targetDriverId: '7', decidedAt: '2027-01-04T10:00:00Z' });
    const goed = bestand([rij('2101', '2102')]);
    expect((await voorbeeld(goed)).json.dienstConflicten).toEqual([]);
    expect((await importeer(goed)).status).toBe(200);
    expect(mem.planning.filter(s => s.date === dag && s.driverId === '4').map(s => s.line)).toEqual(['2102']);
    const fout = await voorbeeld(bestand([rij('2101', '2102', '2304')]));
    expect(fout.json.dienstConflicten).toMatchObject([{ driverId: '7', diensten: ['2101', '2304'],
      ruilen: [{ id: 's1' }, { id: 's2' }] }]);
  });

  it('laat een correctie buiten de conflictdag toe en laat de bestaande dag ongemoeid', async () => {
    const invoer = bestand([rij('2101', '2102'), rij('vrij', '2102', 'vrij', volgende)]);
    expect((await voorbeeld(invoer)).json.dienstConflicten).toHaveLength(1);
    const keuze = { ...invoer, periode: { van: volgende, tot: volgende } };
    const buiten = () => mem.planning.filter(s => s.date !== volgende);
    const voor = structuredClone(buiten());
    expect((await voorbeeld(keuze)).json.dienstConflicten).toEqual([]);
    expect((await importeer(keuze)).status).toBe(200);
    expect(buiten()).toEqual(voor);
  });

  it('toetst de terugdienst ook als alleen de terugdatum in de selectie valt', async () => {
    mem.swaps = [{ ...overname, swapType: 'ruil', returnDate: volgende, returnCode: '2102' }];
    const invoer = { ...bestand([rij('2101', 'vrij'), rij('2304', '2102', 'vrij', volgende)]),
      periode: { van: volgende, tot: volgende } };
    const res = await importeer(invoer);
    expect(res.status).toBe(400);
    expect(res.json.dienstConflicten).toMatchObject([{ driverId: '3', date: volgende, diensten: ['2102', '2304'],
      ruilen: [{ id: 's1', dienst: '2102', van: 'Chauffeur B', naar: 'Chauffeur A' }] }]);
  });

  it('vindt ook een conflict op een geselecteerde dag vóór de eerste Excel-rij', async () => {
    const invoer = bestand([rij('vrij', '2102', 'vrij', volgende), rij('2101', '2102')]);
    const voor = stand();
    expect((await voorbeeld(invoer)).json.dienstConflicten).toMatchObject([{ date: dag }]);
    expect((await importeer(invoer)).status).toBe(400);
    expect(stand()).toEqual(voor);
  });

  it('toont een dubbele toewijzing zonder ruil en behoudt de overige blokkades', async () => {
    mem.swaps = [];
    const invoer = bestand([rij('2101', '2102', 'onbekend')], [...kop.slice(0, 3), 'A Chauffeur', ...kop.slice(4)]);
    const res = await importeer(invoer);
    expect(res.status).toBe(400);
    expect(res.json.unknownCodes).toContain('onbekend');
    expect(res.json.dienstConflicten).toMatchObject([{ driverId: '3', diensten: ['2101', '2102'], ruilen: [] }]);
  });

  describe('opdrachten zonder roosterregels', () => {
    beforeEach(() => {
      for (const code of ['school', 'bureau', 'garage']) {
        mem.planningCodes.push({ code, category: 'service', countsAsShift: true, description: code });
      }
    });

    it.each([
      ['2101', 'school'], ['school', '2102'], ['bureau', 'garage'],
    ])('weigert overname van %s door B die al %s heeft, ook buiten de preview', async (a, b) => {
      mem.swaps[0].shiftLine = a;
      const invoer = bestand([rij(a, b)]);
      const voor = stand();
      const vb = await voorbeeld(invoer);
      expect(vb.json.unknownCodes).toEqual([]);
      expect(vb.json.dienstConflicten).toHaveLength(1);
      expect(vb.json.dienstConflicten[0]).toMatchObject({
        driverId: '4', date: dag, diensten: expect.arrayContaining([a, b]),
        ruilen: [{ id: 's1', dienst: a, van: 'Chauffeur A', naar: 'Chauffeur B' }],
      });
      expect(vb.json.plan).toBeNull();
      const res = await importeer(invoer);
      expect(res.status).toBe(400);
      expect(res.json).toMatchObject({ blocked: true, dienstConflicten: vb.json.dienstConflicten });
      expect(stand()).toEqual(voor);
    });

    it('geeft alleen de afgesproken tegenprestatie en bewaart geen fictieve uren', async () => {
      mem.swaps[0] = { ...overname, swapType: 'ruil', returnDate: dag, returnCode: 'school' };
      const invoer = bestand([rij('2101', 'school')]);
      expect((await voorbeeld(invoer)).json.dienstConflicten).toEqual([]);
      expect((await importeer(invoer)).status).toBe(200);
      expect(mem.planning.filter(p => p.date === dag).map(p => [p.driverId, p.line]))
        .toEqual([['4', '2101'], ['4', '2101']]);
      expect(mem.planningMatrix.find(r => r.source_date === dag).assignments['Chauffeur B']).toBe('school');
      expect((await importeer(bestand([rij('school', '2101')]))).status).toBe(200);
    });

    it('volgt de schoolrit via B naar C en herberekent na een wijziging', async () => {
      mem.swaps[0] = { ...overname, shiftLine: 'SCHOOL', status: 'completed' };
      mem.swaps.unshift({ ...overname, id: 's2', shiftLine: 'school', requesterId: '4', targetDriverId: '7', decidedAt: '2027-01-05T13:00:00Z' });
      const invoer = bestand([rij('school', '2102', 'vrij')]);
      expect((await voorbeeld(invoer)).json.dienstConflicten).toEqual([]);
      const naarC = await voorbeeld(bestand([rij('school', '2102', 'garage')]));
      expect(naarC.json.dienstConflicten).toMatchObject([{ driverId: '7', ruilen: [{ id: 's1' }, { id: 's2' }] }]);
      mem.swaps[0].status = 'cancelled';
      const voor = stand();
      const res = await importeer(invoer);
      expect(res.status).toBe(400);
      expect(res.json.dienstConflicten).toMatchObject([{ driverId: '4', ruilen: [{ id: 's1' }] }]);
      expect(stand()).toEqual(voor);
    });

    it('controleert de terugdag ook als alleen die dag geselecteerd is', async () => {
      mem.swaps[0] = { ...overname, swapType: 'ruil', returnDate: volgende, returnCode: 'garage' };
      const invoer = bestand([rij('2102', 'garage', 'vrij', volgende)]);
      const res = await importeer(invoer);
      expect(res.status).toBe(400);
      expect(res.json.dienstConflicten).toMatchObject([{
        driverId: '3', date: volgende, ruilen: [{ dienst: 'garage', van: 'Chauffeur B', naar: 'Chauffeur A' }],
      }]);
      expect((await importeer(bestand([rij('2101', 'vrij')]))).status).toBe(200);
    });

    it('telt alleen de gekozen terugdag met een codedienst, de heenrit ligt buiten het bestand', async () => {
      mem.swaps[0] = { ...overname, swapType: 'ruil', returnDate: volgende, returnCode: 'school' };
      const vb = await voorbeeld(bestand([rij('vrij', 'school', 'vrij', volgende)]));
      expect(vb.json.dienstConflicten).toEqual([]);
      expect(vb.json.reappliedSwaps).toMatchObject({ opBord: 1, skipped: 0, nietToepasbaar: [] });
    });

    it('waarschuwt bij ziekte en gepland verlof van de eindontvanger van een codedienst', async () => {
      mem.swaps[0].shiftLine = 'school';
      mem.leave = [{ id: 'l', userId: '4', startDate: dag, endDate: dag, status: 'approved', type: 'ziekte' }];
      const invoer = bestand([rij('school', 'vrij', '2102')]);
      const vb = await voorbeeld(invoer);
      expect(vb.json.ziekteDiensten).toMatchObject([{ driverId: '4', serviceNumber: 'school' }]);
      expect(vb.json.verlofConflicts).toEqual([]);
      expect((await importeer(invoer)).status).toBe(200);
      mem.leave[0].type = 'betaald_verlof';
      const aanvragen = structuredClone([mem.swaps, mem.leave]);
      const plan = await voorbeeld(invoer);
      expect(plan.json.verlofBijCodediensten).toMatchObject([{ driverId: '4', serviceNumber: 'school', date: dag }]);
      expect(plan.json.verlofConflicts).toEqual([]);
      expect(plan.json.ziekteDiensten).toEqual([]);
      const res = await importeer(invoer);
      expect(res.status).toBe(200);
      expect(res.json.verlofBijCodediensten).toEqual(plan.json.verlofBijCodediensten);
      expect([mem.swaps, mem.leave]).toEqual(aanvragen);
    });

    it('waarschuwt voor GAR op gepland verlof, maar blokkeert een dubbele dienst of een tijdregel op verlof', async () => {
      mem.planningCodes.push({ code: 'gar', category: 'service', countsAsShift: true, description: 'Garage' });
      mem.leave = [{ id: 'l', userId: '4', startDate: dag, endDate: dag, status: 'approved', type: 'klein_verlet' }];
      mem.swaps = [];
      const garage = bestand([rij('vrij', 'GAR', '2102')]);
      const vb = await voorbeeld(garage);
      expect(vb.json.verlofConflicts).toEqual([]);
      expect(vb.json.verlofBijCodediensten).toMatchObject([{ driverName: 'Chauffeur B', serviceNumber: 'GAR' }]);
      expect((await importeer(garage)).status).toBe(200);
      const voor = stand();
      const tijd = await importeer(bestand([rij('vrij', '2101')]));
      expect(tijd.status).toBe(400);
      expect(tijd.json.verlofConflicts).toMatchObject([{ driverId: '4', serviceNumber: '2101' }]);
      expect(stand()).toEqual(voor);
      mem.swaps = [{ ...overname, shiftLine: 'bureau' }];
      const dubbel = await importeer(bestand([rij('bureau', 'GAR', '2102')]));
      expect(dubbel.status).toBe(400);
      expect(dubbel.json.dienstConflicten).toMatchObject([{ driverId: '4', diensten: ['bureau', 'GAR'] }]);
      expect(dubbel.json.verlofBijCodediensten).toHaveLength(2);
    });

    it('waarschuwt bij een derde zonder de schoolrit opnieuw toe te wijzen, ook op een dag zonder tijdregels', async () => {
      const dagLater = '2030-08-03';
      mem.swaps[0] = { ...overname, shiftDate: dagLater, shiftLine: 'school' };
      const vb = await voorbeeld(bestand([rij('vrij', 'bureau', 'school', dagLater)]));
      expect(vb.json.dienstConflicten).toEqual([]);
      expect(vb.json.ruilenNietToepasbaar).toMatchObject([{ id: 's1', dienst: 'school', dienstBij: ['Chauffeur C'] }]);
    });

    it('laat een dag met onduidelijke categorie of leeg overzicht niet stil passeren', async () => {
      mem.swaps = [];
      mem.planningCodes.push({ code: 'xx', category: 'unknown', description: 'Nog te bepalen' });
      const vb = await voorbeeld(bestand([rij('xx', 'school')]));
      expect(vb.json.controleMelding).toContain('xx');
      mem.services = [];
      const leeg = await voorbeeld(bestand([rij('school', 'vrij')]));
      expect(leeg.json.controleMelding).toMatch(/dienstoverzicht is leeg/i);
    });

    it('telt een doorgegeven code alleen bij de eindontvanger, ook als Excel die al toont', async () => {
      mem.swaps[0].shiftLine = 'school';
      mem.swaps.push({ ...overname, shiftLine: 'school', id: 's2', requesterId: '4', targetDriverId: '7', decidedAt: '2027-01-05T13:00:00Z' });
      const vb = await voorbeeld(bestand([rij('2101', 'bureau', 'school')]));
      expect(vb.json.dienstConflicten).toEqual([]);
      expect(vb.json.ruilenNietToepasbaar).toEqual([]);
      expect((await importeer(bestand([rij('2101', 'bureau', 'school')]))).status).toBe(200);
    });

    it('controleert ook twee kolommen van dezelfde chauffeur en sluit opleiding en vrij uit', async () => {
      mem.swaps = [];
      mem.planningCodes.push({ code: 'opleiding', category: 'training', countsAsShift: true, description: 'Training' });
      const titels = [...kop.slice(0, 3), 'A Chauffeur', ...kop.slice(4)];
      const vb = await voorbeeld(bestand([rij('school', 'garage')], titels));
      expect(vb.json.dienstConflicten).toMatchObject([{ driverId: '3', diensten: ['school', 'garage'] }]);
      const vrij = await voorbeeld(bestand([rij('school', 'opleiding')], titels));
      expect(vrij.json.dienstConflicten).toEqual([]);
    });

    it('onderscheidt een dienst zonder geldige uren en dezelfde code als schoolrit vanaf morgen', async () => {
      mem.dienstregelingen = [{ id: 'v1', geldigVanaf: '2026-01-01' }, { id: 'v2', geldigVanaf: volgende }];
      mem.services.push({ id: 's', serviceNumber: 'school', startTime: '', endTime: '', dienstregelingId: 'v1' });
      mem.services.push({ id: 't', serviceNumber: '2101', startTime: '07:00', endTime: '14:00', dienstregelingId: 'v2' });
      mem.swaps = [dag, volgende].map(d => ({ ...overname, id: d, shiftDate: d, shiftLine: 'school' }));
      const vb = await voorbeeld(bestand([rij('school', '2101'), rij('school', '2101', 'vrij', volgende)]));
      expect(vb.json.servicesWithoutSegments).toEqual(['school']);
      expect(vb.json.dienstConflicten).toMatchObject([{ date: volgende, driverId: '4' }]);
      expect(vb.json.reappliedSwaps).toMatchObject({ opBord: 1, skipped: 1 });
    });
  });

  it('beoordeelt ook een geselecteerde historische dag en laat andere periodes ongemoeid', async () => {
    const oud = '2026-03-10';
    mem.swaps = [{ ...overname, status: 'completed', shiftDate: oud }];
    const voor = stand();
    const res = await importeer(bestand([rij('2101', '2304', 'vrij', oud)]));
    expect(res.status).toBe(400);
    expect(res.json.dienstConflicten).toMatchObject([{ date: oud, driverId: '4', diensten: ['2101', '2304'] }]);
    expect(stand()).toEqual(voor);
  });

  it('geeft geen blokkade bij een echte wissel en vermeldt geen ruil die al in Excel verwerkt is', async () => {
    mem.swaps = [{ ...overname, swapType: 'ruil', returnDate: dag, returnCode: '2102' }];
    const invoer = bestand([rij('2101', '2102')]);
    expect((await voorbeeld(invoer)).json.dienstConflicten).toEqual([]);
    expect((await importeer(invoer)).status).toBe(200);
    expect(mem.planning.filter(s => s.date === dag && s.driverId === '4').map(s => s.line)).toEqual(['2101', '2101']);
    expect(mem.planning.filter(s => s.date === dag && s.driverId === '3').map(s => s.line)).toEqual(['2102']);

    mem.swaps = [{ ...overname }];
    const reedsVerwerkt = bestand([rij('vrij', '2101', '2102')], [...kop.slice(0, 4), 'B Chauffeur', 'aantal']);
    const vb = await voorbeeld(reedsVerwerkt);
    expect(vb.json.reappliedSwaps.alVerwerkt).toBe(1);
    expect(vb.json.dienstConflicten).toMatchObject([{ driverId: '4', diensten: ['2101', '2102'], ruilen: [] }]);
  });
});
