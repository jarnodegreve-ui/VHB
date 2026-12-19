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
const importeer = (body: object, token = 'tok-planner') => api('POST', '/api/planning-matrix/import', { token, body });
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

describe('één dienstnummer per dag bij een nieuwe Excel', () => {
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

  it('meldt bij een schoolrit zonder uren geen bewezen tweede nummer', async () => {
    mem.planningCodes.push({ code: 'school', category: 'service', countsAsShift: true, description: 'Schoolrit' });
    const vb = await voorbeeld(bestand([rij('2101', 'school')]));
    expect(vb.json.dienstConflicten).toEqual([]);
    expect(vb.json.unknownCodes).toEqual([]);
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
