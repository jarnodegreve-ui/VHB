import { describe, expect, it } from 'vitest';
import { berekenMaandoverzicht, bouwMaandoverzichtAoa, dienstMinuten, formatMinutenAlsUren, telMaandoverzichtenOp, type Maandoverzicht, type MaandoverzichtDienst } from '../api/_lib/maandoverzicht';

/** Maandoverzicht-tabblad in de xlsx-export: per-chauffeur maandtelling. */
describe('dienstMinuten', () => {
  it('somt segmentduren, met nacht- en busvak-notatie', () => {
    expect(dienstMinuten({ startTime: '06:00', endTime: '14:00' })).toBe(480);
    // Gesplitste dienst: beide segmenten tellen.
    expect(dienstMinuten({ startTime: '06:00', endTime: '09:00', startTime2: '15:00', endTime2: '18:30' })).toBe(390);
    // Busvak-uren ≥ 24: 22:00–26:16 = 4u16.
    expect(dienstMinuten({ startTime: '22:00', endTime: '26:16' })).toBe(256);
    // Impliciete nachtdienst (einde ≤ start): 22:00–06:00 = 8u.
    expect(dienstMinuten({ startTime: '22:00', endTime: '06:00' })).toBe(480);
    // Zonder bruikbare tijden: null.
    expect(dienstMinuten({ startTime: '', endTime: '' })).toBeNull();
  });

  it('formatMinutenAlsUren schrijft uu:mm', () => {
    expect(formatMinutenAlsUren(0)).toBe('0:00');
    expect(formatMinutenAlsUren(485)).toBe('8:05');
  });
});

describe('bouwMaandoverzichtAoa', () => {
  const services = [{ serviceNumber: '2101', startTime: '06:00', endTime: '14:00' }];
  const planningCodes = [
    { code: 'eek5', countsAsShift: true, isPaidAbsence: false, isDayOff: false },
    { code: 'bv', countsAsShift: false, isPaidAbsence: true, isDayOff: false },
    { code: 'vrij', countsAsShift: false, isPaidAbsence: false, isDayOff: true },
    { code: 'ta', countsAsShift: false, isPaidAbsence: false, isDayOff: false },
  ];

  it('telt per chauffeur diensten, uren en afwezigheden op de actuele cel-waarheid', () => {
    const dates = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-05'];
    const cells = {
      c1: {
        '2026-09-01': { code: '2101', kind: 'service' },
        '2026-09-02': { code: 'EEK5', kind: 'service' },
        '2026-09-03': { code: 'ziek', kind: 'absence' },
        '2026-09-04': { code: 'bv', kind: 'leave' },
        '2026-09-05': { code: 'ta', kind: 'absence' },
      },
    } as Record<string, Record<string, { code: string; kind: string }>>;
    const aoa = bouwMaandoverzichtAoa('2026-09', dates, [{ id: 'c1', name: 'Jan Peeters' }], cells, services, planningCodes);
    // Rij 0-2: titel/uitleg/leeg; rij 3: koppen; rij 4: Jan.
    expect(aoa[3][0]).toBe('chauffeur');
    expect(aoa[4]).toEqual(['Jan Peeters', 1, '8:00', 1, 1, 1, 0, 'ta×1', 5]);
    // Laatste rij: totalen.
    expect(aoa[aoa.length - 1][0]).toBe('totaal');
    expect(aoa[aoa.length - 1][8]).toBe(5);
  });

  it('laat een chauffeur zonder cellen gewoon op nul staan', () => {
    const aoa = bouwMaandoverzichtAoa('2026-09', ['2026-09-01'], [{ id: 'cx', name: 'Leeg' }], {}, services, planningCodes);
    expect(aoa[4]).toEqual(['Leeg', 0, '0:00', 0, 0, 0, 0, '', 0]);
  });
});

/** De kop noemt de grens van de planning als de maand erop gekapt is (26-11).
 *  Of ze gekapt is, beslist de route (src/apiIntegratie/planning.test.ts). */
describe('bouwMaandoverzichtAoa: de kop en de grens van de planning (26-11)', () => {
  const services = [{ serviceNumber: '2101', startTime: '06:00', endTime: '14:00' }];
  const KOP = (telling: string) => `Stand ná dienstruilen, toewijzingen en geregistreerde afwezigheden (${telling}). Uren = som van de dienstsegmenten uit het Dienstoverzicht; diensten zonder tijden tellen alleen in de dagtelling.`;
  const januari = Array.from({ length: 31 }, (_, i) => `2027-01-${String(i + 1).padStart(2, '0')}`);
  const cells = { c1: Object.fromEntries(januari.map((d) => [d, { code: '2101', kind: 'service' }])) } as Record<string, Record<string, { code: string; kind: string }>>;
  const chauffeurs = [{ id: 'c1', name: 'Jan Peeters' }];
  const bouw = (maand: string, dates: string[], gekaptOp?: string | null) =>
    bouwMaandoverzichtAoa(maand, dates, chauffeurs, cells, services, [], undefined, undefined, gekaptOp);

  it('een gekapte maand: de kop zegt over hoeveel dagen en tot wanneer', () => {
    const aoa = bouw('2027-01', januari.slice(0, 17), '2027-01-17');
    expect(aoa[1][0]).toBe(KOP('17 dagen, t/m 17/01/2027'));
    expect(aoa[4]).toEqual(['Jan Peeters', 17, '136:00', 0, 0, 0, 0, '', 17]);
    // Alleen de kop wijzigt: elke andere regel is die van dezelfde 17 dagen zonder grens.
    const zonder = bouw('2027-01', januari.slice(0, 17));
    expect(aoa.filter((_, i) => i !== 1)).toEqual(zonder.filter((_, i) => i !== 1));
  });

  it('een maand zonder kap: de kop van vroeger, ook met null of undefined', () => {
    const vroeger = bouwMaandoverzichtAoa('2027-01', januari, chauffeurs, cells, services, []);
    expect(vroeger[1][0]).toBe(KOP('31 dagen'));
    expect(JSON.stringify(bouw('2027-01', januari, null))).toBe(JSON.stringify(vroeger));
    expect(JSON.stringify(bouw('2027-01', januari, undefined))).toBe(JSON.stringify(vroeger));
    expect(JSON.stringify(bouw('2027-01', januari, ''))).toBe(JSON.stringify(vroeger));
  });

  it('ook één dag heet in de kop "dagen"', () => {
    expect(bouw('2027-01', januari.slice(0, 1))[1][0]).toBe(KOP('1 dagen'));
    expect(bouw('2027-01', januari.slice(0, 1), '2027-01-01')[1][0]).toBe(KOP('1 dagen, t/m 01/01/2027'));
  });

  it('een maand helemaal na de grens: 0 dagen, met de grens', () => {
    const aoa = bouw('2027-02', [], '2027-01-17');
    expect(aoa[0][0]).toBe('Maandoverzicht 2027-02');
    expect(aoa[1][0]).toBe(KOP('0 dagen, t/m 17/01/2027'));
    expect(aoa[4]).toEqual(['Jan Peeters', 0, '0:00', 0, 0, 0, 0, '', 0]);
    expect(aoa[aoa.length - 1]).toEqual(['totaal', 0, '0:00', 0, 0, 0, 0, 0, 0]);
  });
});

describe('berekenMaandoverzicht', () => {
  it('levert dezelfde telling als het xlsx-tabblad, maar als data (voor het Overzicht-venster)', async () => {
    const { berekenMaandoverzicht } = await import('../api/_lib/maandoverzicht');
    const services = [{ serviceNumber: '2101', startTime: '06:00', endTime: '14:00' }];
    const planningCodes = [{ code: 'vrij', countsAsShift: false, isPaidAbsence: false, isDayOff: true }];
    const cells = {
      c1: {
        '2026-09-01': { code: '2101', kind: 'service' },
        '2026-09-02': { code: 'vrij', kind: 'absence' },
      },
    } as Record<string, Record<string, { code: string; kind: string }>>;
    const { rijen, totaal } = berekenMaandoverzicht(['2026-09-01', '2026-09-02'], [{ id: 'c1', name: 'Jan' }], cells, services, planningCodes);
    expect(rijen).toEqual([
      { driverId: 'c1', naam: 'Jan', diensten: 1, minuten: 480, anderWerk: 0, ziek: 0, betaald: 0, vrij: 1, overig: [], dagen: 2 },
    ]);
    expect(totaal.diensten).toBe(1);
    expect(totaal.dagen).toBe(2);
  });
});

describe('berekenMaandoverzicht met dienstregelingversies (13-10)', () => {
  it('telt de uren van een dag uit de versie die op die dag geldt', async () => {
    const { berekenMaandoverzicht } = await import('../api/_lib/maandoverzicht');
    const oud = [{ serviceNumber: '2101', startTime: '06:00', endTime: '14:00' }];
    const nieuw = [{ serviceNumber: '2101', startTime: '06:00', endTime: '15:00' }];
    const versies = [{ id: 'v-sep', geldigVanaf: '2026-09-01', services: oud }, { id: 'v-nov', geldigVanaf: '2026-11-09', services: nieuw }];
    const cells = { c1: { '2026-11-08': { code: '2101', kind: 'service' }, '2026-11-09': { code: '2101', kind: 'service' } } } as Record<string, Record<string, { code: string; kind: string }>>;
    const { rijen } = berekenMaandoverzicht(['2026-11-08', '2026-11-09'], [{ id: 'c1', name: 'Jan' }], cells, oud, [], undefined, versies);
    expect(rijen[0]).toMatchObject({ diensten: 2, minuten: 480 + 540 });
    // Zonder versies: overal de meegegeven lijst.
    expect(berekenMaandoverzicht(['2026-11-08', '2026-11-09'], [{ id: 'c1', name: 'Jan' }], cells, oud, []).rijen[0].minuten).toBe(960);
  });
});

// === De telling in detail: tijden, codes, overig, dagtypes en versies, het tabblad en het optellen ===

type Cellen = Record<string, Record<string, { code: string; kind: string }>>;
/** Een chauffeur met een code per dag, vanaf 1 november 2026 (een zondag). */
const opRij = (id: string, codes: unknown[]): Cellen => ({ [id]: Object.fromEntries(codes.map((code, i) => [NOVEMBER[i], { code: code as string, kind: 'service' }])) });
const NOVEMBER = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
/** Bevriest alles tot in de diepte: wie de invoer wijzigt, laat de test vallen. */
const bevroren = <T,>(x: T): T => { if (x && typeof x === 'object') { Object.values(x).forEach(bevroren); Object.freeze(x); } return x; };
const NUL = { diensten: 0, minuten: 0, anderWerk: 0, ziek: 0, betaald: 0, vrij: 0, overig: 0, dagen: 0 };

// Rechtstreeks, zonder tijdenOpDag ervoor. Zo roept ook het rapport Diensten per dag dienstMinuten op, met één deel per rij.
describe('dienstMinuten en formatMinutenAlsUren: welke tijden tellen', () => {
  const duur = (startTime: unknown, endTime: unknown) => dienstMinuten({ startTime, endTime } as Parameters<typeof dienstMinuten>[0]);

  it.each([
    ['00:00', '08:00', 480], ['8:05', '9:10', 65], [' 08:00 ', '09:30\n', 90], ['08:00:00', '09:30:59', 90],
    ['24:00', '25:30', 90], ['40:00', '47:59', 479], ['08:00', '09:59', 119], ['08:00', '07:59', 1439],
    // Begin gelijk aan einde is een volle dag, geen nul.
    ['08:00', '08:00', 1440],
  ])('%j tot %j is %i minuten', (begin, einde, minuten) => expect(duur(begin, einde)).toBe(minuten));

  it.each([
    ['08:00', '48:00'], ['48:00', '08:00'], ['08:60', '10:00'], ['08:00', '09:60'], ['0800', '0900'], ['08.00', '09.00'],
    ['8u00', '9u00'], ['08:0', '09:00'], ['om 08:00', '09:00'], ['08:00', ''], ['', '09:00'], ['08:00', null], [undefined, '09:00'],
  ])('%j tot %j is geen tijd', (begin, einde) => expect(duur(begin, einde)).toBeNull());

  it('telt drie delen op en slaat een deel zonder begin of einde over', () => {
    expect(dienstMinuten({ startTime: '05:00', endTime: '07:00', startTime2: '11:30', endTime2: '13:00', startTime3: '22:00', endTime3: '01:15' })).toBe(120 + 90 + 195);
    const half = { startTime: '05:00', endTime: '', startTime2: '11:30', endTime2: null, startTime3: undefined, endTime3: '01:15' };
    expect(dienstMinuten(half)).toBeNull();
    expect(dienstMinuten({ ...half, endTime: '07:00' })).toBe(120);
    expect(dienstMinuten({ ...half, endTime2: '13:00' })).toBe(90);
    expect(dienstMinuten({ ...half, startTime3: '22:00' })).toBe(195);
    expect(dienstMinuten({ ...half, endTime: '07:00', startTime3: '22:00' })).toBe(120 + 195);
  });

  it.each([[5, '0:05'], [59, '0:59'], [60, '1:00'], [599, '9:59'], [6005, '100:05'], [90.4, '1:30'], [90.6, '1:31']])('%d minuten wordt %s', (minuten, tekst) => expect(formatMinutenAlsUren(minuten)).toBe(tekst));
});

describe('berekenMaandoverzicht: de uren van een dienst uit het dienstoverzicht', () => {
  // Hier gaan de tijden eerst door tijdenOpDag: "0630" is er een tijd, met seconden erbij niet.
  it.each([
    ['06:00', '14:00', 480], ['0600', '1400', 480], ['6u00', '14.00', 480], [' 6:00 ', '14:00', 480], ['40:00', '47:59', 479], ['22:00', '02:30', 270], ['08:00', '08:00', 1440],
    ['08:00', '48:00', 0], ['08:00', '09:60', 0], ['08:00:00', '09:30:00', 0], ['08:00', '', 0], [null, undefined, 0],
  ])('%j tot %j geeft %i minuten, en de dienst telt altijd mee', (startTime, endTime, minuten) => {
    const { rijen, totaal } = berekenMaandoverzicht(NOVEMBER, [{ id: 'c1', name: 'Alfa Proef' }], opRij('c1', ['2101']), [{ serviceNumber: '2101', startTime, endTime }], []);
    expect(rijen).toEqual([{ driverId: 'c1', naam: 'Alfa Proef', ...NUL, diensten: 1, minuten, dagen: 1, overig: [] }]);
    expect(totaal).toEqual({ ...NUL, diensten: 1, minuten, dagen: 1 });
  });
});

describe('berekenMaandoverzicht: waar een code meetelt', () => {
  const services = [{ serviceNumber: '2101 A', startTime: '06:00', endTime: '14:00' }];
  const planningCodes = [
    { code: 'EEK 5', countsAsShift: true }, { code: 'bv', isPaidAbsence: true }, { code: 'vrij', isDayOff: true }, { code: 'ta' },
    { code: 'alles', countsAsShift: true, isPaidAbsence: true, isDayOff: true }, { code: 'betaald vrij', isPaidAbsence: true, isDayOff: true }, { code: 'werk vrij', countsAsShift: true, isDayOff: true },
    // Ziek en een dienstnummer die ook als planningscode bestaan.
    { code: 'ziek', countsAsShift: true, isPaidAbsence: true, isDayOff: true }, { code: '2101 a', isDayOff: true },
    // Twee keer dezelfde code: de laatste telt.
    { code: 'dubbel', isDayOff: true }, { code: 'Dubbel', isPaidAbsence: true },
  ];
  const tel = (codes: unknown[]) => berekenMaandoverzicht(NOVEMBER, [{ id: 'c1', name: 'Alfa Proef' }], opRij('c1', codes), services, planningCodes);

  it.each([
    ['2101 A', 'diensten'], [' 2101-a ', 'diensten'],
    ['ziek', 'ziek'], ['ZIEK ', 'ziek'], ['Ziék', 'ziek'],
    ['eek 5', 'anderWerk'], ['Éek-5', 'anderWerk'], ['alles', 'anderWerk'], ['werk vrij', 'anderWerk'],
    ['BV', 'betaald'], ['betaald vrij', 'betaald'], ['dubbel', 'betaald'],
    ['Vrij.', 'vrij'], ['ta', 'overig'], ['onbekend', 'overig'], ['?', 'overig'],
    // Zonder de spatie is het een andere code, en een andere dienst.
    ['eek5', 'overig'], ['2101a', 'overig'],
    // Een code die alleen met ziek begint, is geen ziekte.
    ['ziekenbezoek', 'overig'],
  ])('%j telt één keer, onder %s', (code, vak) => {
    const { rijen, totaal } = tel([code]);
    const minuten = vak === 'diensten' ? 480 : 0;
    expect(totaal).toEqual({ ...NUL, minuten, dagen: 1, [vak]: 1 });
    expect(rijen).toEqual([{ driverId: 'c1', naam: 'Alfa Proef', ...totaal, overig: vak === 'overig' ? [{ code, keren: 1 }] : [] }]);
  });

  it('een lege cel, alleen spaties of geen cel is geen ingeplande dag', () => {
    expect(tel(['', '   ', null, undefined, 'vrij']).totaal).toEqual({ ...NUL, vrij: 1, dagen: 1 });
  });

  it('overig staat per code zoals ze in de planning staat, in de volgorde van de maand', () => {
    const { rijen, totaal } = tel(['xx', 'ta', 'TA', 'ta ', 'ta', 'xx', 'ta']);
    expect(rijen[0].overig).toEqual([{ code: 'xx', keren: 2 }, { code: 'ta', keren: 3 }, { code: 'TA', keren: 1 }, { code: 'ta ', keren: 1 }]);
    expect(totaal.overig).toBe(7);
  });

  it('elke chauffeur krijgt een rij in de gegeven volgorde, ook zonder cellen, en alleen de gevraagde dagen tellen', () => {
    const cellen = { ...opRij('c2', ['vrij', 'bv', '2101 a', 'ziek']), ...opRij('c1', ['2101 a', 'eek 5', '2101 a']), ...opRij('niet-in-de-lijst', ['ziek']) };
    const uit = berekenMaandoverzicht(...bevroren([NOVEMBER.slice(0, 3), [{ id: 'c2', name: 'Bravo Proef' }, { id: 'c3', name: 'Charlie Proef' }, { id: 'c1', name: 'Alfa Proef' }], cellen, services, planningCodes] as const) as unknown as Parameters<typeof berekenMaandoverzicht>);
    expect(uit).toEqual({
      rijen: [
        { driverId: 'c2', naam: 'Bravo Proef', ...NUL, diensten: 1, minuten: 480, betaald: 1, vrij: 1, dagen: 3, overig: [] },
        { driverId: 'c3', naam: 'Charlie Proef', ...NUL, overig: [] },
        { driverId: 'c1', naam: 'Alfa Proef', ...NUL, diensten: 2, minuten: 960, anderWerk: 1, dagen: 3, overig: [] },
      ],
      totaal: { ...NUL, diensten: 3, minuten: 1440, anderWerk: 1, betaald: 1, vrij: 1, dagen: 6 },
    });
  });
});

describe('berekenMaandoverzicht: een afwijking per dagtype samen met een nieuwe dienstregeling in dezelfde maand', () => {
  // Dienst 2101 rijdt op woensdag korter. Vanaf 9 november geldt een nieuwe dienstregeling: andere uren, een andere woensdag, en dienst 2199 erbij.
  const oud: MaandoverzichtDienst[] = [{ serviceNumber: '2101', startTime: '06:00', endTime: '14:00', varianten: [{ dagtypes: ['23'], startTime: '06:00', endTime: '10:00' }] }];
  const nieuw: MaandoverzichtDienst[] = [
    { serviceNumber: '2101', startTime: '06:00', endTime: '15:00', varianten: [{ dagtypes: ['23', '27'], startTime: '07:00', endTime: '09:30', startTime2: '12:00', endTime2: '13:00' }] },
    { serviceNumber: '2199', startTime: '10:00', endTime: '11:00' },
  ];
  const versies = [{ id: 'v-nov', geldigVanaf: '2026-11-09', services: nieuw }, { id: 'v-sep', geldigVanaf: '2026-09-01', services: oud }];
  const dagtypes = { '2026-11-03': '22', '2026-11-04': '23', '2026-11-05': '24', '2026-11-10': '22', '2026-11-11': '28', '2026-11-18': '23', '2026-11-19': '24', '2026-11-20': null };
  const cel = (code: string) => ({ code, kind: 'service' });
  const cellen: Cellen = { c1: { '2026-11-03': cel('2101'), '2026-11-04': cel('2101'), '2026-11-05': cel('2199'), '2026-11-10': cel('2101'), '2026-11-11': cel('2101'), '2026-11-18': cel('2101'), '2026-11-19': cel('2199'), '2026-11-20': cel('2101') } };
  const minuten = (dag: string, ...rest: [Record<string, string | null>?, typeof versies?]) => berekenMaandoverzicht([dag], [{ id: 'c1', name: 'Alfa Proef' }], cellen, oud, [], ...rest).totaal.minuten;

  it('elke dag telt met de uren van zijn eigen versie en zijn eigen dagtype', () => {
    expect(minuten('2026-11-03', dagtypes, versies)).toBe(480);
    expect(minuten('2026-11-04', dagtypes, versies)).toBe(240);
    expect(minuten('2026-11-10', dagtypes, versies)).toBe(540);
    // Een feestdag rijdt de zondagregeling.
    expect(minuten('2026-11-11', dagtypes, versies)).toBe(210);
    expect(minuten('2026-11-18', dagtypes, versies)).toBe(210);
    expect(minuten('2026-11-20', dagtypes, versies)).toBe(540);

    const { rijen, totaal } = berekenMaandoverzicht(...bevroren([NOVEMBER, [{ id: 'c1', name: 'Alfa Proef' }], cellen, oud, [], dagtypes, versies]) as Parameters<typeof berekenMaandoverzicht>);
    // 2199 bestaat pas in de nieuwe dienstregeling: op 5 november is het nog een onbekende code.
    expect(rijen).toEqual([{ driverId: 'c1', naam: 'Alfa Proef', ...NUL, diensten: 7, minuten: 480 + 240 + 540 + 210 + 210 + 60 + 540, dagen: 8, overig: [{ code: '2199', keren: 1 }] }]);
    expect(totaal).toEqual({ ...NUL, diensten: 7, minuten: 2280, overig: 1, dagen: 8 });
  });

  it('zonder dagtypes tellen de gewone uren van de versie, zonder versies overal de meegegeven lijst', () => {
    expect([minuten('2026-11-04', undefined, versies), minuten('2026-11-18', undefined, versies)]).toEqual([480, 540]);
    expect([minuten('2026-11-04', dagtypes), minuten('2026-11-18', dagtypes), minuten('2026-11-11', dagtypes)]).toEqual([240, 240, 480]);
    expect(minuten('2026-11-18')).toBe(480);
  });

  it('het tabblad telt met dezelfde dagtypes en versies', () => {
    const aoa = bouwMaandoverzichtAoa('2026-11', NOVEMBER, [{ id: 'c1', name: 'Alfa Proef' }], cellen, oud, [], dagtypes, versies);
    expect(aoa[4]).toEqual(['Alfa Proef', 7, '38:00', 0, 0, 0, 0, '2199×1', 8]);
  });
});

describe('bouwMaandoverzichtAoa: het tabblad letter voor letter', () => {
  const services = [{ serviceNumber: '2101', startTime: '06:00', endTime: '13:59' }];
  const planningCodes = [{ code: 'eek', countsAsShift: true }, { code: 'bv', isPaidAbsence: true }, { code: 'vrij', isDayOff: true }];
  const keer = (n: number, code: string) => Array.from({ length: n }, () => code);

  it('elke kop, elke kolom, de lege rijen en de totaalrij', () => {
    // In elke kolom een ander getal, zodat twee verwisselde kolommen opvallen.
    const cellen = {
      ...opRij('c1', [...keer(2, '2101'), ...keer(3, 'eek'), ...keer(4, 'ziek'), ...keer(5, 'bv'), ...keer(6, 'vrij'), ...keer(4, 'ta'), ...keer(3, 'xx')]),
      ...opRij('c2', [...keer(1, 'xx'), ...keer(9, '2101'), ...keer(1, 'vrij')]),
    };
    const chauffeurs = [{ id: 'c2', name: 'Bravo Proef' }, { id: 'c1', name: 'Alfa Proef' }];
    expect(bouwMaandoverzichtAoa(...bevroren(['2026-11', NOVEMBER, chauffeurs, cellen, services, planningCodes]) as Parameters<typeof bouwMaandoverzichtAoa>)).toEqual([
      ['Maandoverzicht 2026-11'],
      ['Stand ná dienstruilen, toewijzingen en geregistreerde afwezigheden (30 dagen). Uren = som van de dienstsegmenten uit het Dienstoverzicht; diensten zonder tijden tellen alleen in de dagtelling.'],
      [],
      ['chauffeur', 'diensten', 'uren diensten', 'ander werk', 'ziek', 'betaalde afwezigheid', 'vrij', 'overig', 'dagen ingepland'],
      ['Bravo Proef', 9, '71:51', 0, 0, 0, 1, 'xx×1', 11],
      ['Alfa Proef', 2, '15:58', 3, 4, 5, 6, 'ta×4, xx×3', 27],
      [],
      ['totaal', 11, '87:49', 3, 4, 5, 7, 8, 38],
    ]);
  });

  it.each(['=', '+', '-', '@', '\t', '\r'])('een naam of een cel met overige codes die met %j begint, kan in Excel geen formule worden', (teken) => {
    const rij = (naam: string, codes: string[]) => { const r = bouwMaandoverzichtAoa('2026-11', NOVEMBER, [{ id: 'c1', name: naam }], opRij('c1', codes), [], [])[4]; return [r[0], r[7]]; };
    expect(rij(`${teken}1+1`, [`${teken}2`, 'ta'])).toEqual([`'${teken}1+1`, `'${teken}2×1, ta×1`]);
    // Verderop in de naam of in de cel doet het teken niets.
    expect(rij(`Alfa ${teken}1`, ['ta', `${teken}2`])).toEqual([`Alfa ${teken}1`, `ta×1, ${teken}2×1`]);
  });
});

describe('telMaandoverzichtenOp: maanden optellen', () => {
  const rij = (driverId: string, naam: string, n: number, overig: Maandoverzicht['rijen'][number]['overig'] = []) =>
    ({ driverId, naam, diensten: n, minuten: n * 10, anderWerk: n * 100, ziek: n * 1000, betaald: n * 10_000, vrij: n * 100_000, overig, dagen: n * 1_000_000 });
  // Een totaal dat met opzet niet de som van de rijen is: het optellen neemt de totalen van de maanden over.
  const totaal = (n: number) => ({ diensten: n, minuten: n * 20, anderWerk: n * 300, ziek: n * 4000, betaald: n * 50_000, vrij: n * 600_000, overig: n * 7, dagen: n * 8_000_000 });

  it('elk cijfer apart, in de volgorde en met de naam van de eerste keer, en de maanden zelf blijven zoals ze waren', () => {
    const maanden: Maandoverzicht[] = bevroren([
      { rijen: [rij('c1', 'Alfa Proef', 1, [{ code: 'ta', keren: 2 }]), rij('c2', 'Zelfde Naam', 2)], totaal: totaal(1) },
      { rijen: [rij('c3', 'Zelfde Naam', 3, [{ code: 'xx', keren: 1 }]), rij('c1', 'Alfa Nieuwe-Naam', 4, [{ code: 'TA', keren: 5 }, { code: 'ta', keren: 3 }])], totaal: totaal(2) },
      { rijen: [rij('c1', 'Alfa Nieuwe-Naam', 5, [{ code: 'TA', keren: 1 }]), rij('c3', 'Zelfde Naam', 6, [{ code: 'xx', keren: 4 }])], totaal: totaal(4) },
    ]);
    expect(telMaandoverzichtenOp(maanden)).toEqual({
      rijen: [
        rij('c1', 'Alfa Proef', 10, [{ code: 'ta', keren: 5 }, { code: 'TA', keren: 6 }]),
        rij('c2', 'Zelfde Naam', 2),
        rij('c3', 'Zelfde Naam', 9, [{ code: 'xx', keren: 5 }]),
      ],
      totaal: totaal(7),
    });
  });
});
