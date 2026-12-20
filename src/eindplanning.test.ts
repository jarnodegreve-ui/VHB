import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { berekenCelWaarheid, type CelWaarheidLeave } from '../api/_lib/celWaarheid.js';
import { maakCodeDienstToets } from '../api/_lib/codeDienst.js';
import { controleerEindplanning } from '../api/_lib/eindplanning.js';
import { parsePlanningMatrixXlsxMetWaarschuwingen } from '../api/_lib/matrixXlsx.js';
import { applySwapsToPlanningRows, bouwPlanningUitMatrix } from '../api/_lib/storage.js';
import type { AppUser, PlanningCodeRecord, PlanningMatrixRow, ServiceRecord, SwapRecord } from '../api/_lib/types.js';
import { isRuilDoorgevoerd } from '../shared/ruilOvergangen.js';

const dag = '2027-01-13';
const morgen = '2027-01-14';
const users: AppUser[] = ['A', 'B', 'C', 'D'].map(id => ({
  id, name: 'Chauffeur ' + id, role: 'chauffeur', employeeId: id,
}));
const diensten: ServiceRecord[] = [
  { id: 'x', serviceNumber: '2101', startTime: '06:10', endTime: '09:15', loopnr: '101',
    startTime2: '14:20', endTime2: '17:30', loopnr2: '102' },
  { id: 'y', serviceNumber: '2102', startTime: '07:00', endTime: '13:00', loopnr: '201' },
  { id: 'z', serviceNumber: '2103', startTime: '09:30', endTime: '15:30', loopnr: '301' },
  { id: 'laat', serviceNumber: '2304', startTime: '19:00', endTime: '26:16', loopnr: '401' },
];
const code = (code: string, category: PlanningCodeRecord['category']): PlanningCodeRecord => ({
  code, category, description: code, countsAsShift: category === 'service', isDayOff: code === 'vrij', isPaidAbsence: false,
});
const planningCodes = [
  code('vrij', 'absence'), code('bv', 'leave'), code('ziek', 'absence'),
  code('school', 'service'), code('bureau', 'service'), code('garage', 'service'),
];
const overname: SwapRecord = {
  id: 's1', shiftId: '2027-01-13-A-2101-1', requesterId: 'A', targetDriverId: 'B', swapType: 'overname',
  shiftDate: dag, shiftLine: '2101', status: 'approved', createdAt: '2027-01-04T09:10:00Z', decidedAt: '2027-01-04T09:30:00Z',
};
const rij = (a: string, b: string, c = 'vrij', datum = dag): PlanningMatrixRow => ({
  id: 'm-' + datum, source_date: datum, day_type: '23', raw_row: '',
  assignments: { 'Chauffeur A': a, 'Chauffeur B': b, 'Chauffeur C': c, 'Chauffeur D': '2103' },
});

type Bronnen = {
  services?: ServiceRecord[];
  versies?: { id: string; geldigVanaf: string; services: ServiceRecord[] }[];
  leave?: CelWaarheidLeave[];
};

// De echte opbouw, doorvoer en bordberekening. Alleen de gegevens zijn fictief.
function bereken(rows: PlanningMatrixRow[], swaps: SwapRecord[] = [], opties: Bronnen = {}) {
  const { services = diensten, versies, leave = [] } = opties;
  const bron = { rows, users, services, versies, planningCodes };
  const { shifts: voorRuilen } = bouwPlanningUitMatrix(bron);
  const naRuilen = voorRuilen.map(r => ({ ...r }));
  const actief = swaps.filter(s => isRuilDoorgevoerd(s.status))
    .sort((a, b) => String(a.decidedAt).localeCompare(String(b.decidedAt)));
  const doorvoer = applySwapsToPlanningRows(naRuilen, actief, maakCodeDienstToets(services, planningCodes));
  const { cells: bord } = berekenCelWaarheid('2027-01', { ...bron, codes: planningCodes, swaps, leave });
  const invoer = { ...bron, voorRuilen, naRuilen, bord, nietToepasbaar: doorvoer.nietToepasbaar };
  return { invoer, doorvoer, ...controleerEindplanning(invoer) };
}

describe('dienstnummers per chauffeur en dienstdatum na de laatste ruil', () => {
  it('herkent twee verschillende nummers bij B na herimport en behoudt de oorspronkelijke delen van A', () => {
    const { conflicten, teControleren, invoer } = bereken([rij('2101', '2102')], [overname]);
    expect(conflicten).toHaveLength(1);
    expect(conflicten[0]).toMatchObject({
      date: dag, driverId: 'B', diensten: ['2101', '2102'],
      delen: [
        { id: overname.shiftId, bronChauffeur: 'A', kolommen: [{ naam: 'Chauffeur A', code: '2101' }],
          startTime: '06:10', endTime: '09:15', loopnr: '101' },
        { id: '2027-01-13-A-2101-2', bronChauffeur: 'A', startTime: '14:20', endTime: '17:30', loopnr: '102' },
        { id: '2027-01-13-B-2102-1', bronChauffeur: 'B', kolommen: [{ naam: 'Chauffeur B', code: '2102' }] },
      ],
    });
    expect(teControleren).toEqual([]);
    expect(invoer.naRuilen.filter(r => r.driverId === 'D')).toEqual(invoer.voorRuilen.filter(r => r.driverId === 'D'));
  });

  it('ook twee niet-overlappende nummers zijn verboden, ook na afhandeling van de ruil', () => {
    const { conflicten } = bereken([rij('2101', '2304')], [{ ...overname, status: 'completed' }]);
    expect(conflicten).toMatchObject([{ date: dag, driverId: 'B', diensten: ['2101', '2304'] }]);
  });

  it('telt een nachtdienst bij de dienstdatum en houdt opeenvolgende dagen gescheiden', () => {
    const uit = bereken([rij('2304', 'vrij'), rij('2102', 'vrij', 'vrij', morgen)]);
    expect(uit.conflicten).toEqual([]);
    expect(uit.teControleren).toEqual([]);
  });

  it('geeft voor drie verschillende nummers één conflict met alle betrokken diensten', () => {
    const uit = bereken([rij('2101', '2102', '2304')], [
      overname, { ...overname, id: 's2', requesterId: 'C', shiftLine: '2304' },
    ]);
    expect(uit.conflicten).toMatchObject([{ driverId: 'B', diensten: ['2101', '2102', '2304'] }]);
  });

  it('één dienst met twee of drie delen blijft één dienst, ook bij een andere variant per dagtype', () => {
    const services = [{ ...diensten[0], varianten: [{ dagtypes: ['23'], startTime: '05:30', endTime: '09:00',
      startTime2: '12:00', endTime2: '13:00', startTime3: '16:00', endTime3: '18:30', loopnr3: '103' }] }, ...diensten.slice(1)];
    for (const lijst of [diensten, services]) {
      const uit = bereken([rij('2101', 'vrij')], [overname], { services: lijst });
      expect(uit.invoer.naRuilen.filter(r => r.driverId === 'B')).toHaveLength(lijst === diensten ? 2 : 3);
      expect(uit.conflicten).toEqual([]);
      expect(uit.teControleren).toEqual([]);
      expect(uit.bordverschillen).toEqual([]);
    }
  });

  it('A → B → C laat 2102 bij B en 2101 bij C, zonder conflict door de tussenstap', () => {
    const tweede = { ...overname, id: 's2', requesterId: 'B', targetDriverId: 'C', decidedAt: '2027-01-04T10:00:00Z' };
    const { invoer, conflicten } = bereken([rij('2101', '2102')], [tweede, overname]);
    expect(invoer.naRuilen.filter(r => r.driverId === 'B').map(r => r.line)).toEqual(['2102']);
    expect(invoer.naRuilen.filter(r => r.driverId === 'C').map(r => r.line)).toEqual(['2101', '2101']);
    expect(conflicten).toEqual([]);
    // Ook bij een afwijkend bord mag de controle geen dubbele roosteropdracht verzinnen.
    const bord = { ...invoer.bord, A: { [dag]: { kind: 'service', code: '2102' } }, B: { [dag]: { kind: 'absence', code: 'vrij' } } };
    const uit = controleerEindplanning({ ...invoer, bord });
    expect(uit.conflicten).toEqual([]);
    expect(uit.bordverschillen).toHaveLength(2);
    expect(uit.bordverschillen).toContainEqual({ date: dag, driverId: 'A', rooster: [], bord: '2102' });
    expect(uit.bordverschillen).toContainEqual({ date: dag, driverId: 'B', rooster: ['2102'], bord: null });
  });

  it('aanvaardt een gelijktijdige 1-op-1 en een ruil over twee datums', () => {
    const wissel = { ...overname, swapType: 'ruil' as const, returnDate: dag, returnCode: '2102' };
    const zelfde = bereken([rij('2101', '2102')], [wissel]);
    const andere = bereken([rij('2101', 'vrij'), rij('vrij', '2102', 'vrij', morgen)], [{ ...wissel, returnDate: morgen }]);
    for (const uit of [zelfde, andere]) {
      expect(uit.conflicten).toEqual([]);
      expect(uit.invoer.naRuilen.find(r => r.line === '2102')?.driverId).toBe('A');
      expect(uit.invoer.naRuilen.filter(r => r.line === '2101').map(r => r.driverId)).toEqual(['B', 'B']);
    }
  });

  it('toetst alleen het terugbeen in een selectie die de eerste dag niet bevat', () => {
    const uit = bereken([rij('2304', '2102', 'vrij', morgen)], [
      { ...overname, swapType: 'ruil', returnDate: morgen, returnCode: '2102' },
    ]);
    expect(uit.conflicten).toMatchObject([{ date: morgen, driverId: 'A', diensten: ['2102', '2304'] }]);
    expect(uit.bordverschillen.every(v => v.date === morgen)).toBe(true);
  });

  it('een al verwerkte overname blijft behouden, ook na een tweede berekening', () => {
    const uit = bereken([rij('vrij', '2101')], [overname]);
    expect(uit.doorvoer.alVerwerkt).toBe(1);
    expect(uit.conflicten).toEqual([]);
    expect(uit.teControleren).toEqual([]);
    expect(controleerEindplanning(uit.invoer).conflicten).toEqual([]);
  });

  it('laat een open of geweigerde aanvraag de eindverdeling niet wijzigen', () => {
    for (const status of ['pending', 'rejected'] as const) {
      const uit = bereken([rij('2101', '2102')], [{ ...overname, status }]);
      expect(uit.invoer.naRuilen).toEqual(uit.invoer.voorRuilen);
      expect(uit.conflicten).toEqual([]);
      expect(uit.bordverschillen).toEqual([]);
    }
  });

  it('de bestaande waarschuwing als Excel de dienst bij C zet blijft een afzonderlijk resultaat', () => {
    const uit = bereken([rij('vrij', 'vrij', '2101')], [overname]);
    expect(uit.doorvoer.nietToepasbaar).toMatchObject([{ dienstBij: ['C'] }]);
    expect(uit.conflicten).toEqual([]);
    expect(uit.bordverschillen).toEqual([]);
  });

  it('verandert geen enkele invoer en deelt geen muteerbare roosterregels met de uitvoer', () => {
    const { invoer } = bereken([rij('2101', '2102')], [overname]);
    const kopie = structuredClone(invoer);
    const uit = controleerEindplanning(invoer);
    expect(invoer).toStrictEqual(kopie);
    uit.conflicten[0].delen[0].loopnr = 'ander';
    uit.conflicten[0].delen[0].kolommen[0].code = 'ander';
    expect(invoer).toStrictEqual(kopie);
  });
});

describe('herkomst en verschillen die afzonderlijk onderzoek vragen', () => {
  it('vindt twee kolommen die de Excel-lezer accepteert en aan dezelfde chauffeur koppelt', async () => {
    const boek = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(boek, XLSX.utils.aoa_to_sheet([
      ['datum', 'dagtype', 'Chauffeur A', 'A Chauffeur', 'aantal'],
      [46400, '23', '2101', '2102', 2],
    ]), 'praktijk');
    const { rows } = await parsePlanningMatrixXlsxMetWaarschuwingen(XLSX.write(boek, { type: 'buffer', bookType: 'xlsx' }));
    const uit = bereken(rows);
    expect(uit.conflicten).toMatchObject([{ date: dag, driverId: 'A', diensten: ['2101', '2102'] }]);
    expect(uit.teControleren).toEqual([{ soort: 'kolommen', date: dag, driverId: 'A', kolommen: [
      { naam: 'Chauffeur A', code: '2101' }, { naam: 'A Chauffeur', code: '2102' },
    ] }]);
  });

  it('meldt elk dubbel tijdvak één keer en bewaart alle vier de regels met hun herkomst', () => {
    const uit = bereken([rij('2101', '2101')], [overname]);
    expect(uit.conflicten).toMatchObject([{
      date: dag, driverId: 'B', diensten: ['2101'],
      dubbeleTijdvakken: [
        { dienst: '2101', startTime: '06:10', endTime: '09:15' },
        { dienst: '2101', startTime: '14:20', endTime: '17:30' },
      ],
    }]);
    expect(uit.teControleren).toMatchObject([{ soort: 'dubbel-deel', driverId: 'B', date: dag }]);
    const punt = uit.teControleren[0];
    if (punt.soort !== 'dubbel-deel') throw new Error('Controle op dubbele delen ontbreekt');
    expect(punt.delen.map(d => d.bronChauffeur + '-' + d.loopnr).sort()).toEqual(['A-101', 'A-102', 'B-101', 'B-102']);
  });

  it('vergelijkt beide uren onafhankelijk van loopnummer en schrijfwijze, ook bij drie gelijke delen', () => {
    const { invoer } = bereken([rij('2101', 'vrij')]);
    const deel = invoer.naRuilen.find(r => r.loopnr === '101')!;
    const extra = { ...deel, id: 'ander', loopnr: '103', startTime: '6:10' };
    const controle = (...meer: typeof deel[]) => controleerEindplanning({ ...invoer, naRuilen: [...invoer.naRuilen, ...meer] });
    expect(controle(extra, { ...extra, id: 'derde' }).conflicten).toMatchObject([{
      driverId: 'A', dubbeleTijdvakken: [{ dienst: '2101', startTime: '06:10', endTime: '09:15' }],
    }]);
    expect(controle({ ...extra, startTime: '06:11' }).conflicten).toEqual([]);
    expect(controle({ ...extra, endTime: '09:16' }).conflicten).toEqual([]);
    expect(controle({ ...extra, startTime: '30:10', endTime: '33:15' }).conflicten).toEqual([]);
  });

  it('houdt een ander dienstnummer én dubbele tijdvakken samen in één conflict', () => {
    const uit = bereken([rij('2101', '2101', '2304')], [
      overname, { ...overname, id: 's2', requesterId: 'C', shiftLine: '2304' },
    ]);
    expect(uit.conflicten).toMatchObject([{ driverId: 'B', diensten: ['2101', '2304'] }]);
    expect(uit.conflicten[0].dubbeleTijdvakken).toHaveLength(2);
  });

  it('bewaart de schrijfwijzen uit Excel, het rooster en de niet uitgevoerde ruil', () => {
    const services = [...diensten, { ...diensten[1], id: 'bus', serviceNumber: 'Bus 7' }];
    const uit = bereken([rij('Bús 7', 'vrij')], [{ ...overname, shiftLine: 'BUS-7' }], { services });
    expect(uit.conflicten).toEqual([]);
    expect(uit.teControleren).toMatchObject([{
      soort: 'schrijfwijze', driverId: 'A', ruilcodes: ['BUS-7'],
      delen: [{ line: 'Bus 7', kolommen: [{ naam: 'Chauffeur A', code: 'Bús 7' }] }],
    }]);
    expect(uit.doorvoer.nietToepasbaar).toHaveLength(1);
  });

  it('telt twee schrijfwijzen van hetzelfde nummer als één en behoudt de oorspronkelijke regels', () => {
    const { invoer } = bereken([rij('2101', 'vrij')]);
    const naRuilen = invoer.naRuilen.map(r => r.loopnr === '102' ? { ...r, line: '2101 ' } : r);
    const uit = controleerEindplanning({ ...invoer, naRuilen });
    expect(uit.conflicten).toEqual([]);
    expect(uit.teControleren).toMatchObject([{ soort: 'schrijfwijze', delen: [{ line: '2101' }, { line: '2101 ' }] }]);
  });

  it('scheidt twee nummers met een verschillend aantal voorloopnullen', () => {
    const services = [...diensten, { ...diensten[1], id: 'nul', serviceNumber: '02101' }];
    expect(bereken([rij('2101', '02101')], [overname], { services }).conflicten)
      .toMatchObject([{ driverId: 'B', diensten: ['2101', '02101'] }]);
  });

  it('meldt de schoolrit in beide richtingen zonder een nieuwe houder af te leiden uit het bord', () => {
    const bijB = bereken([rij('2101', 'school')], [overname]);
    const bijA = bereken([rij('school', '2102')], [{ ...overname, shiftLine: 'school' }]);
    for (const [uit, id] of [[bijB, 'B'], [bijA, 'A']] as const) {
      expect(uit.conflicten).toEqual([]);
      expect(uit.teControleren).toEqual([{
        soort: 'codedienst', date: dag, driverId: id, kolom: { naam: 'Chauffeur ' + id, code: 'school' },
      }]);
    }
  });

  it('onderscheidt een gewone codedienst van een verschil tussen maandbord en rooster', () => {
    const uit = bereken([rij('bureau', 'garage')]);
    expect(uit.teControleren).toMatchObject([{ soort: 'codedienst', driverId: 'A' }, { soort: 'codedienst', driverId: 'B' }]);
    expect(uit.bordverschillen).toEqual([]);
    expect(uit.conflicten).toEqual([]);
  });

  it('meldt het wegvallen van een dienst met uren op de gekozen dag en negeert andere borddagen', () => {
    const { invoer } = bereken([rij('2101', 'vrij')]);
    const naRuilen = invoer.naRuilen.filter(r => r.driverId !== 'A');
    const bord = { ...invoer.bord, A: { ...invoer.bord.A, [morgen]: { kind: 'service', code: '2304' } } };
    const uit = controleerEindplanning({ ...invoer, naRuilen, bord });
    expect(uit.bordverschillen).toEqual([{ date: dag, driverId: 'A', rooster: [], bord: '2101' }]);
  });

  it('herkent een andere schrijfwijze van de terugdienst alleen op de terugdatum', () => {
    const services = [...diensten, { ...diensten[1], id: 'bus', serviceNumber: 'Bus 7' }];
    const wissel = { ...overname, swapType: 'ruil' as const, returnDate: morgen, returnCode: 'BUS-7' };
    const uit = bereken([rij('2101', 'vrij', 'Bus 7'), rij('vrij', 'Bus 7', 'vrij', morgen)], [wissel], { services });
    expect(uit.teControleren).toMatchObject([{ soort: 'schrijfwijze', date: morgen, driverId: 'B', ruilcodes: ['BUS-7'] }]);
  });

  it('kiest per datum de juiste dienstregeling voor uren die ontbreken en voor codediensten', () => {
    const zonderUren = { id: 's', serviceNumber: 'school', startTime: '', endTime: '' };
    const versies = [
      { id: 'oud', geldigVanaf: '2027-01-01', services: [...diensten, zonderUren] },
      { id: 'nieuw', geldigVanaf: morgen, services: diensten },
    ];
    const uit = bereken([rij('school', 'vrij'), rij('school', 'vrij', 'vrij', morgen)], [], { versies });
    expect(uit.teControleren).toMatchObject([
      { soort: 'zonder-uren', date: dag, driverId: 'A' }, { soort: 'codedienst', date: morgen, driverId: 'A' },
    ]);
  });

  it('houdt rekening met een dienst onder ziekte of verlof en telt afwezigheid zelf niet mee', () => {
    for (const type of ['ziekte', 'betaald_verlof']) {
      const leave = [{ userId: 'A', startDate: dag, endDate: dag, type, status: 'approved' }];
      const uit = bereken([rij('2101', 'bv', 'ziek')], [], { leave });
      expect(uit.invoer.bord.A[dag].hiddenService).toBe('2101');
      expect(uit.bordverschillen).toEqual([]);
      expect(uit.teControleren).toEqual([]);
      expect(uit.conflicten).toEqual([]);
    }
  });

  it('meldt een onbekende code en een onbekende of dubbelzinnige naam zonder iemand te kiezen', () => {
    const basis = rij('onbekend', 'vrij');
    basis.assignments['Onbekende persoon'] = '2101';
    const { invoer } = bereken([basis]);
    const dubbel = [...users, { ...users[2], id: 'ander', name: 'C Chauffeur' }];
    const uit = controleerEindplanning({ ...invoer, users: dubbel });
    expect(uit.teControleren).toMatchObject([
      { soort: 'onbekende-code', driverId: 'A', kolom: { code: 'onbekend' } },
      { soort: 'onbekende-chauffeur', driverId: null, kolom: { naam: 'Chauffeur C' } },
      { soort: 'onbekende-chauffeur', driverId: null, kolom: { naam: 'Onbekende persoon' } },
    ]);
  });

  it('behoudt het conflict bij ontbrekende herkomst en raadt de gever niet uit het regelnummer', () => {
    const { invoer } = bereken([rij('2101', '2102')], [overname]);
    const voorRuilen = invoer.voorRuilen.filter(r => r.id !== overname.shiftId);
    const uit = controleerEindplanning({ ...invoer, voorRuilen });
    expect(uit.conflicten).toMatchObject([{ driverId: 'B', diensten: ['2101', '2102'] }]);
    expect(uit.teControleren).toMatchObject([{
      soort: 'bron-ontbreekt', driverId: 'B', delen: [{ id: overname.shiftId, bronChauffeur: null, kolommen: [] }],
    }]);
  });
});
