import { describe, it, expect } from 'vitest';
import { dekkingDagtypeVanDag, klasseVanCode, lijstenVanLater } from './dekkingDagtype';
import type { DagtypeKalender } from './dagtype';

/**
 * Dekking op De Lijn-codes (11-10): de instellingen hieronder zijn de echte
 * dekking van VHB op 11-10 (namen, basis = zomerregime, periode vanaf 1
 * september = schooljaar, twee feestdagen als uitzondering "zondag").
 */
const LIJSTEN = ['schooldag', 'schooldag dinsdag', 'schooldag vrijdag', 'woensdag', 'vakantie', 'vakantieperiode ma/di/wo', 'vakantieperiode donderdag', 'vakantieperiode vrijdag', 'zaterdag', 'zondag'];
const KALENDER: DagtypeKalender = {
  weekdays: ['zondag', 'vakantieperiode ma/di/wo', 'vakantieperiode ma/di/wo', 'vakantieperiode ma/di/wo', 'vakantieperiode donderdag', 'vakantieperiode vrijdag', 'zaterdag'],
  perioden: [{ vanaf: '2026-09-01', weekdays: ['zondag', 'schooldag', 'schooldag dinsdag', 'woensdag', 'schooldag', 'schooldag vrijdag', 'zaterdag'] }],
  overrides: [{ from: '2026-07-21', to: '2026-07-21', dayType: 'zondag' }, { from: '2026-08-15', to: '2026-08-15', dayType: 'zondag' }],
};
const KOPPELING: Record<string, string | null> = {
  '21': 'schooldag', '22': 'schooldag', '23': 'schooldag', '24': 'schooldag', '25': 'schooldag', '26': 'zaterdag', '27': 'zondag', '28': 'zondag',
  '31': 'vakantie', '32': 'vakantie', '33': 'vakantie', '34': 'vakantie', '35': 'vakantie', '41': 'vakantie', '42': 'vakantie', '43': 'vakantie', '44': 'vakantie', '45': 'vakantie',
  '51': null, '52': null, '53': null, '54': null, '55': null,
};
const los = (datum: string, rawDayType: unknown, extra: Partial<Parameters<typeof dekkingDagtypeVanDag>[0]> = {}) =>
  dekkingDagtypeVanDag({ datum, rawDayType, kalender: KALENDER, lijstNamen: LIJSTEN, koppeling: KOPPELING, ...extra });

describe('klasseVanCode', () => {
  it('leest de koppeling, anders de code zelf; juli-augustus is vakantie en een feestdag zondag', () => {
    expect(klasseVanCode('22', KOPPELING)).toBe('2');
    expect(klasseVanCode('41', KOPPELING)).toBe('3');
    expect(klasseVanCode('28', KOPPELING)).toBe('27');
    expect(klasseVanCode('51', KOPPELING)).toBe('5');
    expect(klasseVanCode('51', { '51': 'schooldag' })).toBe('2');
    expect(klasseVanCode('44')).toBe('3');
    expect(klasseVanCode('28')).toBe('27');
    expect(klasseVanCode('26')).toBe('26');
  });
});

describe('dekkingDagtypeVanDag', () => {
  it('een naam in kolom B wint, zoals vroeger', () => {
    expect(los('2026-10-13', 'vakantie')).toEqual({ dayType: 'vakantie', bron: { soort: 'excel' } });
  });

  it('zonder code en zonder naam beslist de dekkingskalender, zoals vroeger', () => {
    expect(los('2026-10-13', '')).toEqual({ dayType: 'schooldag dinsdag', bron: { soort: 'periode', vanaf: '2026-09-01' } });
    expect(los('2026-07-21', '')).toEqual({ dayType: 'zondag', bron: { soort: 'uitzondering', from: '2026-07-21', to: '2026-07-21' } });
    expect(los('2026-08-03', '')).toEqual({ dayType: 'vakantieperiode ma/di/wo', bron: { soort: 'basis' } });
  });

  it('een schooldagcode in het schooljaar houdt de lijst per weekdag van de dekking, met de code als bevestiging', () => {
    expect(los('2026-10-13', '22')).toEqual({ dayType: 'schooldag dinsdag', bron: { soort: 'periode', vanaf: '2026-09-01', code: '22' } });
    expect(los('2026-10-14', '23')).toEqual({ dayType: 'woensdag', bron: { soort: 'periode', vanaf: '2026-09-01', code: '23' } });
    expect(los('2026-10-17', '26')).toEqual({ dayType: 'zaterdag', bron: { soort: 'periode', vanaf: '2026-09-01', code: '26' } });
  });

  it('de herfstvakantie als 41 in het schooljaar: de vakantielijst van die weekdag uit het zomerregime', () => {
    // 02-11-2026 is een maandag; de dekking zegt "schooldag", de code zegt vakantie.
    expect(los('2026-11-02', '41')).toEqual({ dayType: 'vakantieperiode ma/di/wo', bron: { soort: 'dagtype', code: '41', label: 'Maandag juli-augustus', naam: 'vakantieperiode ma/di/wo' } });
    expect(los('2026-11-05', '44')).toEqual({ dayType: 'vakantieperiode donderdag', bron: { soort: 'dagtype', code: '44', label: 'Donderdag juli-augustus', naam: 'vakantieperiode donderdag' } });
    expect(los('2026-11-06', '35')).toEqual({ dayType: 'vakantieperiode vrijdag', bron: { soort: 'dagtype', code: '35', label: 'Vrijdag schoolvakantie', naam: 'vakantieperiode vrijdag' } });
  });

  it('een feestdag midden in de week rijdt de zondaglijst', () => {
    // 11-11-2026 is een woensdag.
    expect(los('2026-11-11', '28')).toEqual({ dayType: 'zondag', bron: { soort: 'dagtype', code: '28', label: 'Feestdag', naam: 'zondag' } });
  });

  it('de code uit de dagtypekalender telt zoals een code in kolom B', () => {
    const kalender: DagtypeKalender = { ...KALENDER, perDag: { '2026-11-02': { typedag: '31', maxVerlof: 7 } } };
    expect(los('2026-11-02', '', { kalender })).toEqual({ dayType: 'vakantieperiode ma/di/wo', bron: { soort: 'dagtype', code: '31', label: 'Maandag schoolvakantie', naam: 'vakantieperiode ma/di/wo' } });
    // Kolom B gaat voor op de kalender (regel Jarno 11-10).
    expect(los('2026-11-02', '21', { kalender })).toEqual({ dayType: 'schooldag', bron: { soort: 'periode', vanaf: '2026-09-01', code: '21' } });
  });

  it('een klasse zonder lijst (examen, niet gekoppeld) valt terug op de dekkingskalender; de bron zegt dat de code geen lijst heeft', () => {
    expect(los('2026-12-15', '52')).toEqual({ dayType: 'schooldag dinsdag', bron: { soort: 'periode', vanaf: '2026-09-01', zonderLijst: { code: '52', label: 'Dinsdag examen' } } });
    // Ook zonder koppeling (leesfout van dagtype_codes): zelfde uitkomst.
    expect(los('2026-12-15', '52', { koppeling: {} })).toEqual({ dayType: 'schooldag dinsdag', bron: { soort: 'periode', vanaf: '2026-09-01', zonderLijst: { code: '52', label: 'Dinsdag examen' } } });
    // Koppelt Jarno examen aan schooldag in Dienstopbouw › Dagtypes, dan is het een gewone schooldag.
    expect(los('2026-12-15', '52', { koppeling: { ...KOPPELING, '52': 'schooldag' } })).toEqual({ dayType: 'schooldag dinsdag', bron: { soort: 'periode', vanaf: '2026-09-01', code: '52' } });
  });

  it('zonder weekdaglijst van die klasse: een lijst die de weekdag noemt, anders de kortste', () => {
    const lijsten = ['schooldag', 'vakantie', 'vakantie donderdag', 'zondag'];
    const kalender: DagtypeKalender = { weekdays: ['zondag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'schooldag'], perioden: [], overrides: [] };
    expect(los('2026-11-05', '34', { kalender, lijstNamen: lijsten })).toMatchObject({ dayType: 'vakantie donderdag', bron: { soort: 'dagtype', code: '34' } });
    expect(los('2026-11-02', '31', { kalender, lijstNamen: lijsten })).toMatchObject({ dayType: 'vakantie', bron: { soort: 'dagtype', code: '31' } });
    // Een zaterdagcode zonder zaterdaglijst: de dekkingskalender ("schooldag") zoals vroeger, zonder bevestiging.
    expect(los('2026-11-07', '26', { kalender, lijstNamen: lijsten })).toEqual({ dayType: 'schooldag', bron: { soort: 'basis', zonderLijst: { code: '26', label: 'Zaterdag' } } });
  });

  it('een naam die alleen als weekdag bestaat maar niet als lijst telt niet mee', () => {
    const kalender: DagtypeKalender = { weekdays: ['zondag', 'vakantie ma', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'zaterdag'], perioden: [], overrides: [] };
    // "vakantie ma" staat in de weekdagtoewijzing maar heeft geen lijst: de lijst "vakantie" wint.
    expect(los('2026-11-02', '31', { kalender, lijstNamen: ['schooldag', 'vakantie', 'zondag', 'zaterdag'] })).toMatchObject({ dayType: 'vakantie' });
  });
});

describe('dekkingDagtypeVanDag, tegenlezing 11-10', () => {
  it('een lijst van exact dezelfde periode gaat vóór een lijst van dezelfde klasse', () => {
    // Met een eigen lijst "feestdag" kiest code 28 die, en niet de zondaglijst.
    expect(los('2026-11-11', '28', { lijstNamen: [...LIJSTEN, 'feestdag'] })).toMatchObject({ dayType: 'feestdag', bron: { soort: 'dagtype', code: '28', naam: 'feestdag' } });
    // Zonder zo'n lijst blijft het de zondaglijst.
    expect(los('2026-11-11', '28')).toMatchObject({ dayType: 'zondag' });
  });

  it('zonder echte datum kiest de code geen willekeurige lijst: de dekkingskalender zoals vroeger', () => {
    expect(los('', '21')).toEqual({ dayType: '', bron: { soort: 'geen' } });
    // 30 februari schuift niet door naar 2 maart.
    expect(los('2026-02-30', '21').bron.soort).not.toBe('dagtype');
  });

  it('een lijst zonder weekdag gaat vóór een lijst met een andere weekdag', () => {
    const kalender: DagtypeKalender = { weekdays: ['zondag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'zaterdag'], perioden: [], overrides: [] };
    const lijsten = ['schooldag', 'vakantie donderdag', 'vakantie algemeen', 'zaterdag', 'zondag'];
    expect(los('2026-11-02', '31', { kalender, lijstNamen: lijsten })).toMatchObject({ dayType: 'vakantie algemeen' });
    expect(los('2026-11-05', '34', { kalender, lijstNamen: lijsten })).toMatchObject({ dayType: 'vakantie donderdag' });
  });
});

describe('dekkingDagtypeVanDag, een uitzondering wint van de code (14-12)', () => {
  // De dekking van december 2026: er bestaan examenlijsten, dus een examencode
  // vond vroeger altijd een lijst van haar eigen klasse en ging vóór de
  // uitzondering van de planner.
  const MET_EXAMEN = [...LIJSTEN, 'examen', 'examen dinsdag'];
  const metUitzonderingen = (...overrides: DagtypeKalender['overrides']): DagtypeKalender => ({ ...KALENDER, overrides: [...overrides, ...KALENDER.overrides] });

  it('kolom B zegt examen, de uitzondering zegt vakantie: de lijst van de uitzondering geldt', () => {
    // 17-12-2026 is een donderdag met code 54 (donderdag examen).
    const kalender = metUitzonderingen({ from: '2026-12-17', to: '2026-12-17', dayType: 'vakantieperiode donderdag' });
    expect(los('2026-12-17', '54', { kalender, lijstNamen: MET_EXAMEN })).toEqual({
      dayType: 'vakantieperiode donderdag',
      // De code zegt een andere soort dag: ze reist mee als `anders`, voor de uitleg op het scherm.
      bron: { soort: 'uitzondering', from: '2026-12-17', to: '2026-12-17', anders: { code: '54', label: 'Donderdag examen' } },
    });
    // Zonder de uitzondering kiest de code de examenlijst, zoals vroeger.
    expect(los('2026-12-17', '54', { lijstNamen: MET_EXAMEN })).toMatchObject({ dayType: 'examen', bron: { soort: 'dagtype', code: '54', naam: 'examen' } });
  });

  it('geeft de code dezelfde periode als de uitzondering, dan reist ze mee als bevestiging', () => {
    // 02-11-2026 is een maandag in het schooljaar; code 41 en de uitzondering zeggen allebei vakantie.
    const kalender = metUitzonderingen({ from: '2026-11-02', to: '2026-11-06', dayType: 'vakantieperiode ma/di/wo' });
    expect(los('2026-11-02', '41', { kalender })).toEqual({
      dayType: 'vakantieperiode ma/di/wo',
      bron: { soort: 'uitzondering', from: '2026-11-02', to: '2026-11-06', code: '41' },
    });
  });

  it('de uitzondering wint ook van een lijst die exacter bij de code past', () => {
    // Code 28 zonder koppeling: "feestdag" is exact de periode, "zondag" alleen dezelfde klasse.
    const kalender = metUitzonderingen({ from: '2026-11-11', to: '2026-11-11', dayType: 'zondag' });
    const lijstNamen = [...LIJSTEN, 'feestdag'];
    expect(los('2026-11-11', '28', { kalender, lijstNamen, koppeling: {} })).toEqual({
      dayType: 'zondag',
      bron: { soort: 'uitzondering', from: '2026-11-11', to: '2026-11-11', code: '28' },
    });
    expect(los('2026-11-11', '28', { lijstNamen, koppeling: {} })).toMatchObject({ dayType: 'feestdag' });
  });

  it('de code uit de dagtypekalender verliest net zo goed van een uitzondering', () => {
    // Vorm van 20-24/12/2027: de kalender geeft een andere periode dan de uitzondering (in het echt
    // examen, code 52; hier een schooldagcode omdat deze lijsten geen examenlijst hebben).
    const kalender: DagtypeKalender = {
      ...metUitzonderingen({ from: '2027-12-20', to: '2027-12-22', dayType: 'vakantieperiode ma/di/wo' }),
      perDag: { '2027-12-21': { typedag: '22', maxVerlof: 7 } },
    };
    expect(los('2027-12-21', '', { kalender })).toEqual({
      dayType: 'vakantieperiode ma/di/wo',
      bron: { soort: 'uitzondering', from: '2027-12-20', to: '2027-12-22', anders: { code: '22', label: 'Dinsdag schooldag' } },
    });
    // Zonder de uitzondering volgt de dag de code van de kalender, zoals vroeger.
    expect(los('2027-12-21', '', { kalender: { ...KALENDER, perDag: kalender.perDag } })).toMatchObject({ dayType: 'schooldag dinsdag', bron: { soort: 'periode', code: '22' } });
  });

  it('een naam in kolom B wint nog altijd van de uitzondering', () => {
    const kalender = metUitzonderingen({ from: '2026-12-17', to: '2026-12-17', dayType: 'vakantieperiode donderdag' });
    expect(los('2026-12-17', 'zaterdag', { kalender, lijstNamen: MET_EXAMEN })).toEqual({ dayType: 'zaterdag', bron: { soort: 'excel' } });
  });

  it('een uitzondering naar een lijst die niet bestaat verandert niets: de code beslist zoals vroeger', () => {
    const kalender = metUitzonderingen({ from: '2026-12-17', to: '2026-12-17', dayType: 'kerstregeling' });
    // Dezelfde lijst als zonder de uitzondering; de bron noemt de code, niet de uitzondering.
    expect(los('2026-12-17', '24', { kalender })).toEqual({ dayType: 'schooldag', bron: { soort: 'dagtype', code: '24', label: 'Donderdag schooldag', naam: 'schooldag' } });
    expect(los('2026-12-17', '24').dayType).toBe('schooldag');
    expect(los('2026-12-17', '54', { kalender, lijstNamen: MET_EXAMEN })).toEqual(los('2026-12-17', '54', { lijstNamen: MET_EXAMEN }));
    // Past er ook geen lijst bij de code, dan blijft de naam van de uitzondering staan met de melding erbij.
    expect(los('2026-12-17', '54', { kalender })).toEqual({
      dayType: 'kerstregeling',
      bron: { soort: 'uitzondering', from: '2026-12-17', to: '2026-12-17', zonderLijst: { code: '54', label: 'Donderdag examen' } },
    });
  });

  it('bij twee uitzonderingen op één dag telt de eerste in de opslagvolgorde, ook als haar lijst ontbreekt', () => {
    const week = { from: '2026-12-14', to: '2026-12-18', dayType: 'vakantieperiode donderdag' };
    // De feestdag staat vóór zijn week: zondag wint.
    expect(los('2026-12-17', '54', { kalender: metUitzonderingen({ from: '2026-12-17', to: '2026-12-17', dayType: 'zondag' }, week), lijstNamen: MET_EXAMEN })).toEqual({
      dayType: 'zondag',
      bron: { soort: 'uitzondering', from: '2026-12-17', to: '2026-12-17', anders: { code: '54', label: 'Donderdag examen' } },
    });
    // Bestaat de lijst van de eerste niet, dan schuift de tweede niet naar voren: de code beslist.
    expect(los('2026-12-17', '54', { kalender: metUitzonderingen({ from: '2026-12-17', to: '2026-12-17', dayType: 'kerstregeling' }, week), lijstNamen: MET_EXAMEN })).toMatchObject({
      dayType: 'examen',
      bron: { soort: 'dagtype', code: '54' },
    });
  });

  it('een zaterdag binnen een meerdaagse uitzondering volgt die uitzondering; alleen een eigen uitzondering ervóór houdt de dag apart', () => {
    // Bewust zo (14-12, keuze Jarno: elke uitzondering wint): 26-12-2026 is een zaterdag met code 26
    // en valt in één uitzondering over twee weken, weekend inbegrepen.
    const bereik = { from: '2026-12-21', to: '2027-01-03', dayType: 'vakantieperiode ma/di/wo' };
    const eigen = { from: '2026-12-26', to: '2026-12-26', dayType: 'zaterdag' };
    expect(los('2026-12-26', '26', { kalender: metUitzonderingen(bereik) })).toEqual({
      dayType: 'vakantieperiode ma/di/wo',
      bron: { soort: 'uitzondering', from: '2026-12-21', to: '2027-01-03', anders: { code: '26', label: 'Zaterdag' } },
    });
    // Zonder de uitzondering kiest de code de zaterdaglijst, zoals vroeger.
    expect(los('2026-12-26', '26').dayType).toBe('zaterdag');
    // Een eigen uitzondering van één dag die vóór het bereik staat wint.
    expect(los('2026-12-26', '26', { kalender: metUitzonderingen(eigen, bereik) })).toEqual({
      dayType: 'zaterdag',
      bron: { soort: 'uitzondering', from: '2026-12-26', to: '2026-12-26', code: '26' },
    });
    // Staat ze erachter (later met de hand toegevoegd), dan telt ze niet: de opslagvolgorde beslist.
    expect(los('2026-12-26', '26', { kalender: metUitzonderingen(bereik, eigen) }).dayType).toBe('vakantieperiode ma/di/wo');
  });
});

describe('dekkingDagtypeVanDag, een periode telt pas vanaf haar begindatum (22-12)', () => {
  // De nieuwe dienstregeling staat klaar: eigen lijsten en een periode vanaf
  // 2 januari 2027. Tot die dag rijdt de vorige nog.
  const NIEUW = ['nieuw schooldag', 'nieuw dinsdag', 'nieuw woensdag', 'nieuw vrijdag', 'nieuw zaterdag', 'nieuw zondag'];
  const ALLES = [...LIJSTEN, ...NIEUW];
  const JANUARI = { vanaf: '2027-01-02', weekdays: ['nieuw zondag', 'nieuw schooldag', 'nieuw dinsdag', 'nieuw woensdag', 'nieuw schooldag', 'nieuw vrijdag', 'nieuw zaterdag'] };
  // De periode vanaf 1 september is weg, de basis kent alleen vakantielijsten:
  // geen enkele weekdagtoewijzing noemt nog een schooldaglijst van nu.
  const ALLEEN_JANUARI: DagtypeKalender = { ...KALENDER, perioden: [JANUARI] };
  const BEIDE: DagtypeKalender = { ...KALENDER, perioden: [...KALENDER.perioden, JANUARI] };
  const met = (kalender: DagtypeKalender, extra: Partial<Parameters<typeof dekkingDagtypeVanDag>[0]> = {}) =>
    (datum: string, code: string) => los(datum, code, { kalender, lijstNamen: ALLES, ...extra });

  it('vóór die dag geldt de lijst van nu, ook als geen enkele weekdag ze nog noemt', () => {
    const dag = met(ALLEEN_JANUARI);
    // Woensdag, maandag, dinsdag en vrijdag in het najaar van 2026.
    expect(dag('2026-10-14', '23')).toEqual({ dayType: 'woensdag', bron: { soort: 'dagtype', code: '23', label: 'Woensdag schooldag', naam: 'woensdag' } });
    expect(dag('2026-10-12', '21').dayType).toBe('schooldag');
    expect(dag('2026-10-13', '22').dayType).toBe('schooldag dinsdag');
    expect(dag('2026-10-16', '25').dayType).toBe('schooldag vrijdag');
    // Een vakantiedag en een feestdag net vóór de nieuwe periode.
    expect(dag('2026-12-23', '33').dayType).toBe('vakantieperiode ma/di/wo');
    expect(dag('2027-01-01', '28').dayType).toBe('zondag');
  });

  it('vanaf die dag geldt de periode', () => {
    const dag = met(ALLEEN_JANUARI);
    expect(dag('2027-01-02', '26')).toEqual({ dayType: 'nieuw zaterdag', bron: { soort: 'periode', vanaf: '2027-01-02', code: '26' } });
    expect(dag('2027-01-06', '23')).toEqual({ dayType: 'nieuw woensdag', bron: { soort: 'periode', vanaf: '2027-01-02', code: '23' } });
    // De lijsten van vroeger blijven meedoen, maar de nieuwste periode gaat voor:
    // een feestdag op een weekdag krijgt een zondaglijst, de kortste.
    expect(dag('2027-04-05', '28').dayType).toBe('zondag');
  });

  it('een klaargezette periode verandert geen enkele dag vóór haar begindatum', () => {
    const zonder = met(KALENDER, { lijstNamen: LIJSTEN });
    const beide = met(BEIDE);
    for (const [datum, code] of [['2026-07-01', '43'], ['2026-08-31', '41'], ['2026-09-01', '22'], ['2026-10-14', '23'], ['2026-11-02', '41'], ['2026-11-11', '28'], ['2026-12-15', '52'], ['2026-12-26', '26'], ['2026-12-27', '27'], ['2027-01-01', '28']] as const) {
      expect(beide(datum, code), datum).toEqual(zonder(datum, code));
    }
    expect(beide('2027-01-05', '22').dayType).toBe('nieuw dinsdag');
  });

  it('een lijst van later wint ook niet omdat ze preciezer bij de code past', () => {
    // Code 28 zonder koppeling: "feestdag" is exact de periode, "zondag" alleen dezelfde klasse.
    const kalender: DagtypeKalender = { ...KALENDER, perioden: [...KALENDER.perioden, { ...JANUARI, weekdays: ['feestdag', ...JANUARI.weekdays.slice(1)] }] };
    const dag = met(kalender, { lijstNamen: [...ALLES, 'feestdag'], koppeling: {} });
    expect(dag('2026-11-11', '28').dayType).toBe('zondag');
    expect(dag('2027-04-05', '28').dayType).toBe('feestdag');
  });

  it('past er niets van nu, dan nog wel een lijst van later, de eerstvolgende periode eerst', () => {
    // De schooldaglijsten van nu zijn weg: liever de lijst van straks dan de vakantielijst van de basis.
    const zonderSchool = ALLES.filter((n) => !['schooldag', 'schooldag dinsdag', 'schooldag vrijdag', 'woensdag'].includes(n));
    expect(met(ALLEEN_JANUARI, { lijstNamen: zonderSchool })('2026-10-14', '23')).toMatchObject({ dayType: 'nieuw woensdag', bron: { soort: 'dagtype', code: '23' } });
    // De kortere namen van september mogen niet winnen: de weekdag van de eerstvolgende periode beslist.
    const september = { vanaf: '2027-09-01', weekdays: JANUARI.weekdays.map((n) => n.replace('nieuw', 'sept')) };
    const kalender: DagtypeKalender = { ...KALENDER, perioden: [september, JANUARI] };
    const lijstNamen = [...zonderSchool, ...september.weekdays];
    expect(met(kalender, { lijstNamen })('2026-10-14', '23').dayType).toBe('nieuw woensdag');
  });

  it('een lijst die ook in de basis of in een begonnen periode staat, is geen lijst van later', () => {
    // De weekendlijsten blijven dezelfde: ze staan nu én in de periode van januari.
    const kalender: DagtypeKalender = { ...KALENDER, perioden: [...KALENDER.perioden, { ...JANUARI, weekdays: ['zondag', ...JANUARI.weekdays.slice(1, 6), 'zaterdag'] }] };
    const dag = met(kalender);
    expect(dag('2026-11-11', '28').dayType).toBe('zondag');
    expect(dag('2026-10-17', '26')).toEqual({ dayType: 'zaterdag', bron: { soort: 'periode', vanaf: '2026-09-01', code: '26' } });
  });

  it('van de begonnen periodes gaat de nieuwste voor, ook op haar begindatum zelf', () => {
    // De uitzondering noemt een lijst die er niet meer is: dan kiest de code uit de weekdagen.
    const kalender: DagtypeKalender = { ...BEIDE, overrides: [{ from: '2026-12-26', to: '2027-01-02', dayType: 'weg' }] };
    expect(met(kalender)('2026-12-26', '26').dayType).toBe('zaterdag');
    expect(met(kalender)('2027-01-02', '26').dayType).toBe('nieuw zaterdag');
  });

  it('lijstenVanLater: alleen wat enkel in een nog niet begonnen periode staat', () => {
    const week = (...namen: string[]) => [...namen, '', '', '', '', '', '', ''].slice(0, 7);
    const perioden = [{ vanaf: '2027-01-02', weekdays: week('zondag', 'schooldag', 'nieuw') }, { vanaf: '2026-09-01', weekdays: week('', 'schooldag') }];
    const op = (datum: string) => [...lijstenVanLater(week('zondag'), perioden, datum)].sort();
    expect(op('2026-08-31')).toEqual(['nieuw', 'schooldag']);
    expect(op('2026-09-01')).toEqual(['nieuw']);
    expect(op('2027-01-01')).toEqual(['nieuw']);
    expect(op('2027-01-02')).toEqual([]);
  });

  it('een lijst zonder weekdag (examen) hoort bij geen periode en doet altijd mee', () => {
    expect(met(BEIDE, { lijstNamen: [...ALLES, 'examen'] })('2026-12-15', '52')).toMatchObject({ dayType: 'examen', bron: { soort: 'dagtype', code: '52' } });
  });
});
