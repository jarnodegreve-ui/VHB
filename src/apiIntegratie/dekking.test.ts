// @vitest-environment node
import {
  api,
  mem,
} from './harnas';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { magView } from '../app/routes';
import { routeUitUrl } from '../app/router';

describe('onbemande dienst toewijzen (Dekking)', () => {
  // Een gat = een verwachte dienst die op níémand staat; de dienstwissel kan
  // daar niets mee. Toewijzen schrijft in de matrix (bron van elke heropbouw)
  // én zet de blokken direct in de planning.
  beforeEach(() => {
    mem.planningMatrix = [
      { id: 'm-gat', source_date: '2030-09-02', day_type: 'week', assignments: { 'Chauffeur A': '12' }, raw_row: '' },
    ];
    mem.planning = [{ id: 'sh-a2', driverId: '3', date: '2030-09-02', line: '12' }];
    mem.leave = [];
    mem.swaps = [];
  });

  it('wijst een onbemande dienst toe: matrix + planning bijgewerkt', async () => {
    // Dienst 14 wordt die dag verwacht maar staat op niemand; chauffeur 4 is vrij.
    const res = await api('POST', '/api/planning/assign-service', {
      token: 'tok-planner',
      body: { date: '2030-09-02', serviceNumber: '14', driverId: '4' },
    });
    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    // Planning-rij met de tijden uit het dienstoverzicht.
    const rij = mem.planning.find((r: any) => r.line === '14' && r.date === '2030-09-02');
    expect(rij).toMatchObject({ driverId: '4', startTime: '10:00', endTime: '18:00' });
    // Matrix-rij draagt de toewijzing, zodat een heropbouw hem regenereert.
    expect(mem.planningMatrix[0].assignments['Chauffeur B']).toBe('14');
    // Bestaande toewijzing van chauffeur A blijft staan.
    expect(mem.planningMatrix[0].assignments['Chauffeur A']).toBe('12');
  });

  it('weigert toewijzen aan iemand die al rijdt, en aan een bemande dienst', async () => {
    const alRijdt = await api('POST', '/api/planning/assign-service', {
      token: 'tok-planner',
      body: { date: '2030-09-02', serviceNumber: '14', driverId: '3' },
    });
    expect(alRijdt.status).toBe(409);
    expect(String(alRijdt.json?.error)).toContain('al dienst');

    const alBemand = await api('POST', '/api/planning/assign-service', {
      token: 'tok-planner',
      body: { date: '2030-09-02', serviceNumber: '12', driverId: '4' },
    });
    expect(alBemand.status).toBe(409);
    expect(String(alBemand.json?.error)).toContain('al ingevuld');
  });

  it('weigert een afwezige chauffeur en een chauffeur-rol-check via 403 voor chauffeurs', async () => {
    mem.leave = [{ id: 'l-a', userId: '4', startDate: '2030-09-02', endDate: '2030-09-02', type: 'ziekte', status: 'approved', comment: '', createdAt: '2030-09-01T06:00:00Z', decidedAt: '2030-09-01T06:00:00Z' }];
    const ziek = await api('POST', '/api/planning/assign-service', {
      token: 'tok-planner',
      body: { date: '2030-09-02', serviceNumber: '14', driverId: '4' },
    });
    expect(ziek.status).toBe(409);

    const chauffeur = await api('POST', '/api/planning/assign-service', {
      token: 'tok-a',
      body: { date: '2030-09-02', serviceNumber: '14', driverId: '4' },
    });
    expect(chauffeur.status).toBe(403);
  });
});

describe('dekking op De Lijn-codes (dagtypekalender deel 2, 11-10)', () => {
  // De echte dekking van VHB: lijsten per eigen naam, basis = zomerregime,
  // vanaf 1 september het schooljaar. Sinds 28-09 draagt kolom B codes.
  beforeEach(() => {
    mem.coverageExpectations = {
      __weekdagen__: ['zondag', 'vakantie', 'vakantie', 'vakantie', 'vakantie', 'vakantie', 'zaterdag'],
      '__weekdagen_2026-09-01__': ['zondag', 'schooldag', 'schooldag dinsdag', 'schooldag', 'schooldag', 'schooldag', 'zaterdag'],
      __uitzonderingen__: [],
      schooldag: ['12', '14'],
      'schooldag dinsdag': ['12', '22'],
      vakantie: ['41'],
      zaterdag: ['26'],
      zondag: ['27'],
    } as any;
    mem.dagtypeCodeKoppeling = { '21': 'schooldag', '22': 'schooldag', '41': 'vakantie', '28': 'zondag' };
    mem.dagtypeKalender = [];
    mem.leave = [];
    mem.swaps = [];
    // Alleen een matrix, geen opgebouwde planning: de grens van de planning
    // is dan de laatste matrixrij (planningGrens.ts). De vaste planning van
    // het harnas (tot 08/07/2026) hoort bij zijn eigen matrix.
    mem.planning = [];
    mem.planningMatrix = [
      // Maandag met code 21: de schooldaglijst (12, 14); alleen 12 is ingevuld.
      { id: 'c1', source_date: '2030-09-02', day_type: '21', assignments: { 'Chauffeur A': '12' }, raw_row: '' },
      // Dinsdag met code 22: de dinsdaglijst van de dekking zelf (12, 22).
      { id: 'c2', source_date: '2030-09-03', day_type: '22', assignments: { 'Chauffeur A': '12' }, raw_row: '' },
      // Maandag in het schooljaar met code 41 (herfstvakantie): de vakantielijst (41), niets ingevuld.
      { id: 'c3', source_date: '2030-11-04', day_type: '41', assignments: {}, raw_row: '' },
      // Woensdag met code 28 (feestdag): de zondaglijst (27).
      { id: 'c4', source_date: '2030-11-06', day_type: '28', assignments: { 'Chauffeur A': '27' }, raw_row: '' },
      // Zonder code: de dekkingskalender zoals vroeger (donderdag in het schooljaar = schooldag).
      { id: 'c5', source_date: '2030-11-07', day_type: '', assignments: { 'Chauffeur A': '12', 'Chauffeur B': '14' }, raw_row: '' },
    ];
  });

  it('vindt de gaten op dagen met een code, met de herkomst erbij', async () => {
    const res = await api('GET', '/api/coverage-gaps?from=2030-09-02&to=2030-11-07', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    const per = Object.fromEntries(res.json.days.map((d: any) => [d.date, d]));
    expect(per['2030-09-02']).toMatchObject({ dayType: 'schooldag', expected: 2, covered: 1, missing: ['14'], bron: { soort: 'periode', vanaf: '2026-09-01', code: '21' } });
    expect(per['2030-09-03']).toMatchObject({ dayType: 'schooldag dinsdag', expected: 2, missing: ['22'] });
    expect(per['2030-11-04']).toMatchObject({ dayType: 'vakantie', expected: 1, covered: 0, missing: ['41'], bron: { soort: 'dagtype', code: '41', label: 'Maandag juli-augustus', naam: 'vakantie' } });
    expect(per['2030-11-06']).toMatchObject({ dayType: 'zondag', expected: 1, covered: 1, missing: [], bron: { soort: 'dagtype', code: '28', naam: 'zondag' } });
    expect(per['2030-11-07']).toMatchObject({ dayType: 'schooldag', expected: 2, covered: 2, missing: [], bron: { soort: 'periode', vanaf: '2026-09-01' } });
    expect(per['2030-11-07'].bron.code).toBeUndefined();
  });

  it('een uitzondering van de planner wint van de code in kolom B (14-12)', async () => {
    // Dinsdag 03/09 draagt code 22 (schooldag), maar er rijden die dag
    // vakantiediensten; de week van 04/11 is vakantie in kolom B én als uitzondering.
    (mem.coverageExpectations as any).__uitzonderingen__ = ['2030-09-03..2030-09-03|vakantie', '2030-11-04..2030-11-08|vakantie'];
    const res = await api('GET', '/api/coverage-gaps?from=2030-09-02&to=2030-11-07', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    const per = Object.fromEntries(res.json.days.map((d: any) => [d.date, d]));
    // De vakantielijst (41) geldt, niet de dinsdaglijst (12, 22): 22 is geen gat meer.
    expect(per['2030-09-03']).toMatchObject({ dayType: 'vakantie', expected: 1, covered: 0, missing: ['41'] });
    // De code zegt een andere soort dag: ze reist mee als `anders`, voor de uitleg op het scherm.
    expect(per['2030-09-03'].bron).toEqual({ soort: 'uitzondering', from: '2030-09-03', to: '2030-09-03', anders: { code: '22', label: 'Dinsdag schooldag' } });
    // Zegt de code hetzelfde als de uitzondering, dan reist ze mee als bevestiging.
    expect(per['2030-11-04']).toMatchObject({ dayType: 'vakantie', missing: ['41'] });
    expect(per['2030-11-04'].bron).toEqual({ soort: 'uitzondering', from: '2030-11-04', to: '2030-11-08', code: '41' });
    // Een dag zonder uitzondering volgt haar code zoals vroeger.
    expect(per['2030-09-02']).toMatchObject({ dayType: 'schooldag', missing: ['14'], bron: { soort: 'periode', code: '21' } });
    // De feestdag van 06/11 valt binnen de uitzondering van de week: ook daar geldt nu de vakantielijst.
    expect(per['2030-11-06']).toMatchObject({ dayType: 'vakantie', missing: ['41'] });
    expect(per['2030-11-06'].bron).toEqual({ soort: 'uitzondering', from: '2030-11-04', to: '2030-11-08', anders: { code: '28', label: 'Feestdag' } });
  });

  it('de dagtypekalender geeft een dag zonder code zijn lijst, en kolom B gaat voor op de kalender', async () => {
    mem.dagtypeKalender = [
      { datum: '2030-11-07', typedag: '34', maxVerlof: 7, bron: 'csv' },
      { datum: '2030-09-02', typedag: '31', maxVerlof: 7, bron: 'csv' },
    ];
    const res = await api('GET', '/api/coverage-gaps?from=2030-09-02&to=2030-11-07', { token: 'tok-planner' });
    const per = Object.fromEntries(res.json.days.map((d: any) => [d.date, d]));
    expect(per['2030-11-07']).toMatchObject({ dayType: 'vakantie', missing: ['41'], bron: { soort: 'dagtype', code: '34' } });
    expect(per['2030-09-02']).toMatchObject({ dayType: 'schooldag', missing: ['14'] });
  });

  it('de verwachtingscheck en het lijstenvoorstel groeperen op de lijstnaam, niet op de code', async () => {
    mem.planningMatrix = [
      { id: 'd1', source_date: '2030-09-02', day_type: '21', assignments: { 'Chauffeur A': '12', 'Chauffeur B': '990' }, raw_row: '' },
      { id: 'd2', source_date: '2030-09-09', day_type: '21', assignments: { 'Chauffeur A': '12', 'Chauffeur B': '990' }, raw_row: '' },
    ];
    const check = await api('GET', '/api/coverage-expectation-check?from=2030-09-01&to=2030-09-30', { token: 'tok-planner' });
    expect(check.status).toBe(200);
    expect(check.json.afwijkingen).toEqual([{ dayType: 'schooldag', dagen: 2, nooitGereden: ['14'], nietVerwacht: [{ code: '990', dagen: 2 }] }]);
    const voorstel = await api('GET', '/api/coverage-expectations/voorstel?from=2030-09-01&to=2030-09-30', { token: 'tok-planner' });
    expect(voorstel.status).toBe(200);
    // Alleen dienstachtige codes (drie of vier cijfers) tellen in het voorstel, zoals altijd.
    expect(voorstel.json.voorstellen).toEqual([{ dayType: 'schooldag', dagen: 2, codes: [{ code: '990', dagen: 2 }] }]);
  });
});

describe('dekking: de dag herkent zijn lijst uit de planning (14-12)', () => {
  // Kolom B, de kalender en de uitzonderingen voorspellen de lijst van een dag.
  // Rijdt er die dag een andere soort diensten, dan kiest de dekking de lijst
  // die alle geplande diensten kent (shared/dekkingHerkenning.ts). Diensten
  // zijn hier nummers van vier cijfers, zoals in het echt: de herkenning kijkt
  // alleen naar nummers van drie of vier cijfers.
  const HERKEND_ZWEMRIT = { soort: 'herkend', tekst: 'Herkend uit de planning: “dinsdag-zwemrit”. Kolom B gaf “schooldag dinsdag”.' };
  beforeEach(() => {
    mem.coverageExpectations = {
      __weekdagen__: ['zondag', 'vakantie', 'vakantie', 'vakantie', 'vakantie', 'vakantie', 'zaterdag'],
      '__weekdagen_2026-09-01__': ['zondag', 'schooldag', 'schooldag dinsdag', 'schooldag', 'schooldag', 'schooldag', 'zaterdag'],
      __uitzonderingen__: [],
      schooldag: ['2101', '2102'],
      'schooldag dinsdag': ['2101', '2102', '2103'],
      'dinsdag-zwemrit': ['2101', '2102', '7216'],
      vakantie: ['4101', '4102'],
      zaterdag: ['2601'],
      zondag: ['2701'],
    } as any;
    mem.dagtypeCodeKoppeling = { '21': 'schooldag', '22': 'schooldag', '23': 'schooldag', '24': 'schooldag', '25': 'schooldag', '41': 'vakantie', '28': 'zondag' };
    mem.dagtypeKalender = [];
    mem.leave = [];
    mem.swaps = [];
    mem.planning = [];
    mem.planningMatrix = [
      // Maandag, code 21: 2102 staat open en er is niets gepland wat de lijst niet kent.
      { id: 'h1', source_date: '2030-09-02', day_type: '21', assignments: { 'Chauffeur A': '2101' }, raw_row: '' },
      // Dinsdag, code 22, maar de zwemrit rijdt: 7216 in de plaats van 2103.
      { id: 'h2', source_date: '2030-09-03', day_type: '22', assignments: { 'Chauffeur A': '2101', 'Chauffeur B': '2102', 'Losse Kracht': '7216' }, raw_row: '' },
      // Woensdag, code 23, maar er rijden vakantiediensten, en één ervan is nog open.
      { id: 'h3', source_date: '2030-09-04', day_type: '23', assignments: { 'Chauffeur A': '4101' }, raw_row: '' },
      // Donderdag: de schooldaglijst is volledig ingevuld en er rijdt een dienst bij.
      { id: 'h4', source_date: '2030-09-05', day_type: '24', assignments: { 'Chauffeur A': '2101', 'Chauffeur B': '2102', 'Losse Kracht': '4111' }, raw_row: '' },
      // Vrijdag: 2102 staat open en er rijdt een dienst die op geen enkele lijst staat.
      { id: 'h5', source_date: '2030-09-06', day_type: '25', assignments: { 'Chauffeur A': '2101', 'Chauffeur B': '9999' }, raw_row: '' },
    ];
  });
  const gaten = async (van = '2030-09-02', tot = '2030-09-06') => {
    const res = await api('GET', `/api/coverage-gaps?from=${van}&to=${tot}`, { token: 'tok-planner' });
    expect(res.status).toBe(200);
    return Object.fromEntries(res.json.days.map((d: any) => [d.date, d])) as Record<string, any>;
  };

  it('een dag waar gewoon een dienst ontbreekt werkt zoals vroeger, zonder opmerking', async () => {
    const per = await gaten();
    expect(per['2030-09-02']).toMatchObject({ dayType: 'schooldag', expected: 2, covered: 1, missing: ['2102'], bron: { soort: 'periode', code: '21' } });
    expect(per['2030-09-02'].opmerking).toBeUndefined();
  });

  it('er rijdt een andere soort diensten: de lijst die ze allemaal kent geldt, met een opmerking bij de dag', async () => {
    const per = await gaten();
    // Vroeger: "schooldag dinsdag" met 2103 als open dienst. De zwemritlijst is volledig ingevuld.
    expect(per['2030-09-03']).toMatchObject({ dayType: 'dinsdag-zwemrit', expected: 3, covered: 3, missing: [], opmerking: HERKEND_ZWEMRIT });
    // De herkomst blijft die van de voorspelde lijst: kolom B gaf code 22.
    expect(per['2030-09-03'].bron).toEqual({ soort: 'periode', vanaf: '2026-09-01', code: '22' });
    // Vroeger: "schooldag" met 2101 en 2102 open. Nu de vakantielijst, en haar echte gat blijft staan.
    expect(per['2030-09-04']).toMatchObject({
      dayType: 'vakantie', expected: 2, covered: 1, missing: ['4102'],
      opmerking: { soort: 'herkend', tekst: 'Herkend uit de planning: “vakantie”. Kolom B gaf “schooldag”.' },
    });
  });

  it('een volledige lijst met een dienst erbij en een dag waar geen lijst past houden hun lijst, nooit stil', async () => {
    const per = await gaten();
    expect(per['2030-09-05']).toMatchObject({ dayType: 'schooldag', missing: [], opmerking: { soort: 'extra', tekst: 'Ook gepland: 4111.' } });
    expect(per['2030-09-06']).toMatchObject({ dayType: 'schooldag', missing: ['2102'], opmerking: { soort: 'geenLijst', tekst: 'Geen lijst past bij deze dag. Niet op deze lijst: 9999.' } });
  });

  it('de cel van een afwezige telt mee voor het herkennen, niet als invulling', async () => {
    // Chauffeur B (id 4) rijdt de zwemrit en is die dag ziek. Zonder zijn cel
    // zag de dag eruit als een gewone dinsdag met 2103 open: een vals gat, en
    // het echte gat (7216) bleef stil.
    mem.planningMatrix = [
      { id: 'a1', source_date: '2030-09-03', day_type: '22', assignments: { 'Chauffeur A': '2101', 'Losse Kracht': '2102', 'Chauffeur B': '7216' }, raw_row: '' },
    ];
    mem.leave = [{ id: 'l-h', userId: '4', startDate: '2030-09-03', endDate: '2030-09-03', type: 'ziekte', status: 'approved', comment: '', createdAt: '2030-09-01T06:00:00Z', decidedAt: '2030-09-01T06:00:00Z' }];
    const per = await gaten('2030-09-03', '2030-09-03');
    expect(per['2030-09-03']).toMatchObject({ dayType: 'dinsdag-zwemrit', expected: 3, covered: 2, missing: ['7216'], opmerking: HERKEND_ZWEMRIT });
    expect(per['2030-09-03'].uitval).toEqual({ '7216': { name: 'Chauffeur B', reason: 'ziek' } });
  });

  it('een uitzondering wordt nooit vervangen: haar lijst blijft, de opmerking noemt wat er niet op staat', async () => {
    // De planner zegt zelf: 03/09 is een gewone schooldinsdag, 04/09 een vakantiedag.
    (mem.coverageExpectations as any).__uitzonderingen__ = ['2030-09-03..2030-09-03|schooldag dinsdag', '2030-09-04..2030-09-04|vakantie'];
    const per = await gaten();
    expect(per['2030-09-03']).toMatchObject({
      dayType: 'schooldag dinsdag', missing: ['2103'],
      bron: { soort: 'uitzondering', from: '2030-09-03', to: '2030-09-03', code: '22' },
      opmerking: { soort: 'vast', tekst: 'Gepland maar niet op deze lijst: 7216.' },
    });
    // Op 04/09 past de planning bij de uitzondering: geen opmerking, en de
    // herkomst zegt dat kolom B (code 23, schooldag) een andere soort dag gaf.
    expect(per['2030-09-04']).toMatchObject({ dayType: 'vakantie', missing: ['4102'] });
    expect(per['2030-09-04'].bron).toEqual({ soort: 'uitzondering', from: '2030-09-04', to: '2030-09-04', anders: { code: '23', label: 'Woensdag schooldag' } });
    expect(per['2030-09-04'].opmerking).toBeUndefined();
  });

  it('een naam in kolom B wordt ook nooit vervangen', async () => {
    mem.planningMatrix = [
      { id: 'n1', source_date: '2030-09-03', day_type: 'schooldag dinsdag', assignments: { 'Chauffeur A': '2101', 'Chauffeur B': '2102', 'Losse Kracht': '7216' }, raw_row: '' },
    ];
    const per = await gaten('2030-09-03', '2030-09-03');
    expect(per['2030-09-03']).toMatchObject({ dayType: 'schooldag dinsdag', missing: ['2103'], bron: { soort: 'excel' }, opmerking: { soort: 'vast', tekst: 'Gepland maar niet op deze lijst: 7216.' } });
  });

  it('zonder code in kolom B zegt de opmerking dat de kalender de voorspelde lijst gaf', async () => {
    mem.planningMatrix = [
      { id: 'k1', source_date: '2030-09-03', day_type: '', assignments: { 'Chauffeur A': '2101', 'Chauffeur B': '2102', 'Losse Kracht': '7216' }, raw_row: '' },
    ];
    const per = await gaten('2030-09-03', '2030-09-03');
    expect(per['2030-09-03']).toMatchObject({
      dayType: 'dinsdag-zwemrit', missing: [],
      opmerking: { soort: 'herkend', tekst: 'Herkend uit de planning: “dinsdag-zwemrit”. De kalender gaf “schooldag dinsdag”.' },
    });
  });

  it('de verwachtingscheck en het lijstenvoorstel rekenen op de herkende lijst', async () => {
    // Twee gewone dinsdagen en twee zwemritdinsdagen, allemaal met code 22.
    const gewoon = { 'Chauffeur A': '2101', 'Chauffeur B': '2102', 'Losse Kracht': '2103' };
    const zwemrit = { 'Chauffeur A': '2101', 'Chauffeur B': '2102', 'Losse Kracht': '7216' };
    mem.planningMatrix = [
      { id: 'c1', source_date: '2030-09-03', day_type: '22', assignments: zwemrit, raw_row: '' },
      { id: 'c2', source_date: '2030-09-10', day_type: '22', assignments: gewoon, raw_row: '' },
      { id: 'c3', source_date: '2030-09-17', day_type: '22', assignments: zwemrit, raw_row: '' },
      { id: 'c4', source_date: '2030-09-24', day_type: '22', assignments: gewoon, raw_row: '' },
    ];
    // Vroeger: vier keer "schooldag dinsdag", met 7216 als "gereden maar niet verwacht".
    const check = await api('GET', '/api/coverage-expectation-check?from=2030-09-01&to=2030-09-30', { token: 'tok-planner' });
    expect(check.status).toBe(200);
    expect(check.json.afwijkingen).toEqual([]);
    const voorstel = await api('GET', '/api/coverage-expectations/voorstel?from=2030-09-01&to=2030-09-30', { token: 'tok-planner' });
    expect(voorstel.status).toBe(200);
    expect(voorstel.json.voorstellen).toEqual([
      { dayType: 'dinsdag-zwemrit', dagen: 2, codes: [{ code: '2101', dagen: 2 }, { code: '2102', dagen: 2 }, { code: '7216', dagen: 2 }] },
      { dayType: 'schooldag dinsdag', dagen: 2, codes: [{ code: '2101', dagen: 2 }, { code: '2102', dagen: 2 }, { code: '2103', dagen: 2 }] },
    ]);
  });

  it('de verwachtingscheck en het lijstenvoorstel volgen een uitzondering', async () => {
    // Dinsdag en woensdag dragen een schooldagcode, de planner zette er een
    // uitzondering naar de vakantielijst op, en er rijdt alleen 4101.
    (mem.coverageExpectations as any).__uitzonderingen__ = ['2030-09-03..2030-09-04|vakantie'];
    mem.planningMatrix = [
      { id: 'u1', source_date: '2030-09-03', day_type: '22', assignments: { 'Chauffeur A': '4101' }, raw_row: '' },
      { id: 'u2', source_date: '2030-09-04', day_type: '23', assignments: { 'Chauffeur A': '4101' }, raw_row: '' },
    ];
    const check = await api('GET', '/api/coverage-expectation-check?from=2030-09-01&to=2030-09-30', { token: 'tok-planner' });
    expect(check.status).toBe(200);
    expect(check.json.afwijkingen).toEqual([{ dayType: 'vakantie', dagen: 2, nooitGereden: ['4102'], nietVerwacht: [] }]);
    const voorstel = await api('GET', '/api/coverage-expectations/voorstel?from=2030-09-01&to=2030-09-30', { token: 'tok-planner' });
    expect(voorstel.status).toBe(200);
    expect(voorstel.json.voorstellen).toEqual([{ dayType: 'vakantie', dagen: 2, codes: [{ code: '4101', dagen: 2 }] }]);
  });

  it('wat de ochtendmail en het rapport lezen kiest dezelfde lijst: een herkende dag is geen gat', async () => {
    const { berekenDekkingsGaten } = await import('../../api/_lib/dekkingsGaten.js');
    const dagen = await berekenDekkingsGaten('2030-09-02', '2030-09-06');
    const per = Object.fromEntries(dagen.map((d: any) => [d.date, d])) as Record<string, any>;
    expect(per['2030-09-03']).toMatchObject({ dayType: 'dinsdag-zwemrit', missing: [] });
    expect(per['2030-09-04']).toMatchObject({ dayType: 'vakantie', missing: ['4102'] });
    // In totaal drie open diensten in de week, niet de zes van vroeger.
    expect(dagen.flatMap((d: any) => d.missing)).toEqual(['2102', '4102', '2102']);
  });
});

describe('dekking: oude of kapotte instellingen en een bron die niet te lezen is (22-12)', () => {
  // De weekdagen, de periodes en de uitzonderingen staan in dezelfde tabel als
  // de lijsten, onder sleutels als __weekdagen__. Het instelscherm, de open
  // diensten, de verwachtingscheck en het import-voorbeeld lezen ze allemaal.
  const SCHOOL = ['zondag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'zaterdag'];
  const rij = (source_date: string, day_type: string, assignments: unknown) => ({ id: `r-${source_date}`, source_date, day_type, assignments, raw_row: '' }) as (typeof mem.planningMatrix)[number];
  const dag = async (datum: string) => {
    const res = await api('GET', `/api/coverage-gaps?from=${datum}&to=${datum}`, { token: 'tok-planner' });
    expect(res.status).toBe(200);
    return res.json.days[0];
  };
  let spionnen: Array<{ mockRestore: () => void }> = [];
  beforeEach(() => {
    spionnen = [];
    mem.coverageExpectations = {
      // Bewust niet op datum bewaard, en de periode van oktober is te kort.
      // Een leeg vakje bewaart het portaal als ''. De opslag geeft altijd tekst
      // door, dus null komt hier in het echt niet aan: het lezen verdraagt het.
      '__weekdagen_2030-11-01__': ['zondag', 'vakantie', '', null, 'vakantie', 'vakantie', 'zaterdag'],
      '__weekdagen_2030-10-01__': ['zondag', 'vakantie'],
      '__weekdagen_2030-09-01__': SCHOOL,
      __weekdagen__: ['zondag', 'vakantie', 'vakantie', 'vakantie', 'vakantie', 'vakantie', 'zaterdag'],
      __uitzonderingen__: ['2030-09-04..2030-09-04|vakantie'],
      // Een sleutel van vroeger: nooit een lijst, ook niet met dienstnummers erin.
      __vakantieperiodes__: ['9001'],
      schooldag: ['2101', '2102'],
      vakantie: ['4101'],
    } as any;
    mem.dagtypeCodeKoppeling = {};
    mem.dagtypeKalender = [];
    mem.leave = [];
    mem.swaps = [];
    // Geen opgebouwde planning: de grens is de laatste matrixrij.
    mem.planning = [];
  });
  afterEach(() => spionnen.forEach((s) => s.mockRestore()));

  it('het instelscherm krijgt de bewaarde weekdagen, periodes en uitzonderingen, zonder te korte periode of interne sleutel', async () => {
    const res = await api('GET', '/api/coverage-expectations', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    expect(res.json.weekdays).toEqual(['zondag', 'vakantie', 'vakantie', 'vakantie', 'vakantie', 'vakantie', 'zaterdag']);
    // Oudste periode eerst, een leeg vakje blijft leeg.
    expect(res.json.weekdayPeriods).toEqual([
      { vanaf: '2030-09-01', weekdays: SCHOOL },
      { vanaf: '2030-11-01', weekdays: ['zondag', 'vakantie', '', '', 'vakantie', 'vakantie', 'zaterdag'] },
    ]);
    expect(res.json.overrides).toEqual([{ from: '2030-09-04', to: '2030-09-04', dayType: 'vakantie' }]);
    expect(res.json.dayTypes).toEqual([{ name: 'schooldag', services: ['2101', '2102'] }, { name: 'vakantie', services: ['4101'] }]);
  });

  it('een interne sleutel wordt nooit als lijst herkend', async () => {
    mem.planningMatrix = [rij('2030-09-02', '21', { 'Chauffeur A': '9001' })];
    expect(await dag('2030-09-02')).toMatchObject({
      dayType: 'schooldag', missing: ['2101', '2102'],
      opmerking: { soort: 'geenLijst', tekst: 'Geen lijst past bij deze dag. Niet op deze lijst: 9001.' },
    });
  });

  it('een rij die geen chauffeur per cel draagt telt niet mee om de lijst te herkennen', async () => {
    mem.planningMatrix = [rij('2030-09-02', '21', ['4101'])];
    const d = await dag('2030-09-02');
    expect(d).toMatchObject({ dayType: 'schooldag', covered: 0, missing: ['2101', '2102'] });
    expect(d.opmerking).toBeUndefined();
  });

  it('de koppeling van Dienstopbouw geeft een code zonder eigen lijst haar lijst', async () => {
    // Code 51 is een examendag en er is geen examenlijst.
    mem.planningMatrix = [rij('2030-09-02', '51', { 'Chauffeur A': '4101' })];
    mem.dagtypeCodeKoppeling = { '51': 'vakantie' };
    expect(await dag('2030-09-02')).toMatchObject({ dayType: 'vakantie', missing: [], bron: { soort: 'dagtype', code: '51', naam: 'vakantie' } });
  });

  it('een dagtypekalender die niet te lezen is houdt niets tegen: de weekdag beslist, met een waarschuwing in het log', async () => {
    mem.dagtypeKalender = [{ datum: '2030-09-02', typedag: '31', maxVerlof: 7, bron: 'csv' }, { datum: '2030-09-03', typedag: '32', maxVerlof: 7, bron: 'csv' }];
    mem.planningMatrix = [rij('2030-09-02', '', {}), rij('2030-09-03', '', {})];
    const check = async () => {
      const res = await api('GET', '/api/coverage-expectation-check?from=2030-09-01&to=2030-09-30', { token: 'tok-planner' });
      expect(res.status).toBe(200);
      return res.json.afwijkingen;
    };
    expect((await dag('2030-09-02')).dayType).toBe('vakantie');
    expect(await check()).toEqual([{ dayType: 'vakantie', dagen: 2, nooitGereden: ['4101'], nietVerwacht: [] }]);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const lezing = vi.spyOn(await import('../../api/_lib/storage.js'), 'getDagtypeKalender').mockRejectedValue(new Error('dagtype_kalender: connection failure'));
    spionnen.push(warn, lezing);
    expect((await dag('2030-09-02')).dayType).toBe('schooldag');
    expect(await check()).toEqual([{ dayType: 'schooldag', dagen: 2, nooitGereden: ['2101', '2102'], nietVerwacht: [] }]);
    expect(warn.mock.calls.filter((c) => c[0] === 'Dagtypekalender niet gelezen:')).toEqual([
      ['Dagtypekalender niet gelezen:', 'dagtype_kalender: connection failure'],
      ['Dagtypekalender niet gelezen:', 'dagtype_kalender: connection failure'],
    ]);
  });

  it('de verwachtingscheck leest de instellingen, de dagtypekalender en de koppeling elk één keer, ook zonder planning of lijsten', async () => {
    const storage = await import('../../api/_lib/storage.js');
    const lezingen = [vi.spyOn(storage, 'getCoverageExpectations'), vi.spyOn(storage, 'getDagtypeKalender'), vi.spyOn(storage, 'laadDekkingCodeKoppeling')];
    spionnen.push(...lezingen);
    const check = async () => (await api('GET', '/api/coverage-expectation-check?from=2030-09-01&to=2030-09-30', { token: 'tok-planner' })).json;
    mem.planningMatrix = [];
    expect(await check()).toEqual({ from: '2030-09-01', to: '2030-09-30', dagen: 0, afwijkingen: [] });
    expect(lezingen.map((l) => l.mock.calls.length)).toEqual([1, 1, 1]);
    mem.planningMatrix = [rij('2030-09-02', '21', { 'Chauffeur A': '2101' }), rij('2030-09-03', '22', { 'Chauffeur A': '2101' })];
    mem.coverageExpectations = {};
    expect(await check()).toMatchObject({ dagen: 2, afwijkingen: [] });
    expect(lezingen.map((l) => l.mock.calls.length)).toEqual([2, 2, 2]);
  });
});

describe('dekking: een periode die nog moet beginnen (22-12)', () => {
  // De planner zette de lijsten van de volgende dienstregeling klaar in een
  // periode vanaf 2 januari. De schoollijst van het najaar staat in geen enkele
  // weekdag meer: de basis kent alleen de vakantie. De lijst van later heeft
  // bewust de kortste naam, want die wint bij een gelijke stand.
  beforeEach(() => {
    mem.coverageExpectations = {
      __weekdagen__: ['zondag', 'vakantie', 'vakantie', 'vakantie', 'vakantie', 'vakantie', 'zaterdag'],
      '__weekdagen_2031-01-02__': ['zondag', 'schooldag 2031', 'schooldag 2031', 'schooldag 2031', 'schooldag 2031', 'schooldag 2031', 'zaterdag'],
      __uitzonderingen__: [],
      'schooldag najaar': ['2101', '2102'],
      'schooldag 2031': ['2101', '7108'],
      vakantie: ['4101'],
      zaterdag: ['2601'],
      zondag: ['2701'],
    } as any;
    mem.dagtypeCodeKoppeling = {};
    mem.dagtypeKalender = [];
    mem.leave = [];
    mem.swaps = [];
    mem.planning = [];
    mem.planningMatrix = [
      // Woensdag 18/12/2030 en woensdag 08/01/2031, allebei code 23. In het najaar rijdt 2102, vanaf januari 7108.
      { id: 'l1', source_date: '2030-12-18', day_type: '23', assignments: { 'Chauffeur A': '2101', 'Chauffeur B': '2102' }, raw_row: '' },
      { id: 'l2', source_date: '2031-01-08', day_type: '23', assignments: { 'Chauffeur A': '2101', 'Chauffeur B': '7108' }, raw_row: '' },
      // Woensdag 11/12/2030: 2102 staat echt open. 2101 past op allebei de schoollijsten.
      { id: 'l3', source_date: '2030-12-11', day_type: '23', assignments: { 'Chauffeur A': '2101' }, raw_row: '' },
      // Donderdag 12/12/2030 met een vakantiecode, maar er rijdt een schooldienst: allebei de schoollijsten passen even goed.
      { id: 'l4', source_date: '2030-12-12', day_type: '41', assignments: { 'Chauffeur A': '2101' }, raw_row: '' },
    ];
  });

  it('vóór de begindatum geldt de lijst van het najaar, vanaf de begindatum die van de periode', async () => {
    const res = await api('GET', '/api/coverage-gaps?from=2030-12-01&to=2031-01-31', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    const per = Object.fromEntries(res.json.days.map((d: any) => [d.date, d])) as Record<string, any>;
    // Vroeger: "schooldag 2031", met 7108 als open dienst op een dag dat die dienst nog niet rijdt.
    expect(per['2030-12-11']).toMatchObject({ dayType: 'schooldag najaar', missing: ['2102'] });
    expect(per['2030-12-11'].opmerking).toBeUndefined();
    expect(per['2030-12-18']).toMatchObject({ dayType: 'schooldag najaar', missing: [] });
    expect(per['2030-12-18'].opmerking).toBeUndefined();
    // Ook het herkennen uit de planning kiest de lijst van nu, niet die van de periode die nog moet beginnen.
    expect(per['2030-12-12']).toMatchObject({
      dayType: 'schooldag najaar', missing: ['2102'],
      opmerking: { soort: 'herkend', tekst: 'Herkend uit de planning: “schooldag najaar”. Kolom B gaf “vakantie”.' },
    });
    expect(per['2031-01-08']).toMatchObject({ dayType: 'schooldag 2031', missing: [], bron: { soort: 'periode', vanaf: '2031-01-02', code: '23' } });
    expect(per['2031-01-08'].opmerking).toBeUndefined();
  });

  it('de verwachtingscheck en wat de ochtendmail en het rapport lezen volgen dezelfde lijst', async () => {
    const check = await api('GET', '/api/coverage-expectation-check?from=2030-12-01&to=2030-12-31', { token: 'tok-planner' });
    expect(check.status).toBe(200);
    expect(check.json.afwijkingen).toEqual([]);
    const { berekenDekkingsGaten } = await import('../../api/_lib/dekkingsGaten.js');
    const dagen = await berekenDekkingsGaten('2030-12-01', '2030-12-31');
    expect(dagen.map((d: any) => [d.date, d.dayType, d.missing])).toEqual([
      ['2030-12-11', 'schooldag najaar', ['2102']], ['2030-12-12', 'schooldag najaar', ['2102']], ['2030-12-18', 'schooldag najaar', []],
    ]);
  });
});

describe('vervaldata (Code 95 / medische schifting)', () => {
  it('planner zet een vervaldatum; chauffeur ziet alleen zijn eigen datums', async () => {
    const zet = await api('PUT', '/api/user-expiries', { token: 'tok-planner', body: { userId: '3', soort: 'code95', validUntil: '2027-03-01' } });
    expect(zet.status).toBe(200);
    await api('PUT', '/api/user-expiries', { token: 'tok-planner', body: { userId: '4', soort: 'medische_schifting', validUntil: '2028-01-15' } });
    // Chauffeur 3 (tok-a) ziet alleen zichzelf.
    const eigen = await api('GET', '/api/user-expiries', { token: 'tok-a' });
    expect(eigen.status).toBe(200);
    expect(eigen.json).toEqual([{ userId: '3', soort: 'code95', validUntil: '2027-03-01' }]);
    // Planner ziet alles.
    const alle = await api('GET', '/api/user-expiries', { token: 'tok-planner' });
    expect(alle.json).toHaveLength(2);
  });

  it('chauffeur mag niet schrijven (403); lege datum verwijdert; rommel wordt geweigerd', async () => {
    const verboden = await api('PUT', '/api/user-expiries', { token: 'tok-a', body: { userId: '3', soort: 'code95', validUntil: '2027-03-01' } });
    expect(verboden.status).toBe(403);
    await api('PUT', '/api/user-expiries', { token: 'tok-admin', body: { userId: '3', soort: 'code95', validUntil: '2027-03-01' } });
    const weg = await api('PUT', '/api/user-expiries', { token: 'tok-admin', body: { userId: '3', soort: 'code95', validUntil: null } });
    expect(weg.status).toBe(200);
    expect(mem.userExpiries).toHaveLength(0);
    const fouteSoort = await api('PUT', '/api/user-expiries', { token: 'tok-admin', body: { userId: '3', soort: 'tachograaf', validUntil: '2027-01-01' } });
    expect(fouteSoort.status).toBe(400);
    const fouteDatum = await api('PUT', '/api/user-expiries', { token: 'tok-admin', body: { userId: '3', soort: 'code95', validUntil: '01/03/2027' } });
    expect(fouteDatum.status).toBe(400);
    // Datumtranche PR 2: een dag die niet bestaat valt ook af, niets bewaard.
    const onbestaand = await api('PUT', '/api/user-expiries', { token: 'tok-admin', body: { userId: '3', soort: 'code95', validUntil: '2027-02-30' } });
    expect(onbestaand.status).toBe(400);
    expect(onbestaand.json.error).toBe('Ongeldige datum.');
    expect(mem.userExpiries).toHaveLength(0);
    const onbekendeUser = await api('PUT', '/api/user-expiries', { token: 'tok-admin', body: { userId: 'geest', soort: 'code95', validUntil: '2027-01-01' } });
    expect(onbekendeUser.status).toBe(404);
  });

  it('rijbewijs wordt niet meer bewaakt: PUT weigert, oude rijen komen niet in de GET', async () => {
    const oud = await api('PUT', '/api/user-expiries', { token: 'tok-admin', body: { userId: '3', soort: 'rijbewijs', validUntil: '2029-05-01' } });
    expect(oud.status).toBe(400);
    // Rij die vóór de wijziging is opgeslagen: blijft in de DB staan, maar
    // mag nergens meer opduiken.
    mem.userExpiries.push({ userId: '3', soort: 'rijbewijs', validUntil: '2029-05-01', updatedAt: null, updatedBy: null });
    await api('PUT', '/api/user-expiries', { token: 'tok-admin', body: { userId: '3', soort: 'code95', validUntil: '2027-03-01' } });
    const alle = await api('GET', '/api/user-expiries', { token: 'tok-planner' });
    expect(alle.json).toEqual([{ userId: '3', soort: 'code95', validUntil: '2027-03-01' }]);
  });
});

describe('de melding dat een attest vervalt opent een scherm dat de ontvanger mag zien (11-11)', () => {
  // Vroeger altijd het dashboard ("/"), waar niets over het attest staat. De
  // eigen vervaldata staan op Documenten, maar dat scherm bestaat alleen voor
  // chauffeur en technieker (routes.tsx): een planner of admin met een attest
  // zou er "niet beschikbaar voor jouw rol" krijgen en blijft dus op "/".
  const ONTVANGERS = [
    { id: 'v-chauffeur', name: 'Carl Chauffeur', role: 'chauffeur', isActive: true, url: '/?view=documenten' },
    { id: 'v-technieker', name: 'Tom Technieker', role: 'technieker', isActive: true, url: '/?view=documenten' },
    { id: 'v-beide', name: 'Bea Beide', role: 'chauffeur', ookTechnieker: true, isActive: true, url: '/?view=documenten' },
    { id: 'v-planner', name: 'Pia Planner', role: 'planner', isActive: true, url: '/' },
    { id: 'v-admin', name: 'Ad Admin', role: 'admin', isActive: true, url: '/' },
  ];

  beforeEach(() => {
    // Zonder mailadres: deze test gaat over de push, er vertrekt geen herinneringsmail.
    mem.users = ONTVANGERS.map(({ url: _url, ...u }) => u);
    mem.pushesSent = [];
    // Woensdag 11/11/2026 in Brussel; 30 dagen later is 11/12, een mijlpaal van de cron.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-11T10:00:00Z'));
    mem.userExpiries = ONTVANGERS.map((u) => ({ userId: u.id, soort: 'code95', validUntil: '2026-12-11', updatedAt: null, updatedBy: null }));
  });
  afterEach(() => { vi.useRealTimers(); });

  for (const geval of ONTVANGERS) {
    it(`${geval.role}${geval.ookTechnieker ? ' met Ook technieker' : ''}: ${geval.url}`, async () => {
      const res = await api('GET', '/api/cron/error-digest', { headers: { Authorization: 'Bearer test-cron-secret' } });
      expect(res.status).toBe(200);
      const pushes = mem.pushesSent.filter((p) => p.userIds.includes(geval.id));
      // Alleen de url wijzigde: tekst, soort en ontvanger zijn wat ze waren.
      expect(pushes.map((p) => ({ ...p.payload, userIds: p.userIds }))).toEqual([{
        userIds: [geval.id],
        title: 'Code 95 verloopt over 30 dagen',
        soort: 'systeem',
        body: 'Je code 95 is geldig tot 11/12/2026. Regel tijdig de vernieuwing en geef het door aan de planning.',
        url: geval.url,
      }]);
      // De bestemming is een scherm dat deze ontvanger mag openen (de rollenlijst
      // van de server kan zo niet uit de pas lopen met routes.tsx).
      const route = routeUitUrl(geval.url);
      expect(route).not.toBeNull();
      expect(magView(geval, route!.view)).toBe(true);
      // En wie Documenten mag openen, landt daar ook echt: geen "/" uit voorzichtigheid.
      expect(geval.url === '/?view=documenten').toBe(magView(geval, 'documenten'));
    });
  }

  it('buiten de mijlpalen (90, 30, 7, 0 dagen) vertrekt er geen push, zoals voorheen', async () => {
    mem.userExpiries = [{ userId: 'v-chauffeur', soort: 'code95', validUntil: '2026-12-10', updatedAt: null, updatedBy: null }];
    const res = await api('GET', '/api/cron/error-digest', { headers: { Authorization: 'Bearer test-cron-secret' } });
    expect(res.status).toBe(200);
    expect(mem.pushesSent.filter((p) => p.userIds.includes('v-chauffeur'))).toEqual([]);
  });

  it('op de dag zelf: zelfde bestemming, de titel zegt vandaag', async () => {
    mem.userExpiries = [{ userId: 'v-technieker', soort: 'medische_schifting', validUntil: '2026-11-11', updatedAt: null, updatedBy: null }];
    await api('GET', '/api/cron/error-digest', { headers: { Authorization: 'Bearer test-cron-secret' } });
    const push = mem.pushesSent.find((p) => p.userIds.includes('v-technieker'));
    expect(push?.payload).toMatchObject({ title: 'Medische schifting verloopt vandaag', soort: 'systeem', url: '/?view=documenten' });
  });
});

describe('advies openstaande diensten (/api/coverage-advisor)', () => {
  // Vaste toekomst-dag: het advies rekent alleen met de meegegeven dag en
  // het venster eromheen (±6 dagen + de hele week én kalendermaand voor de
  // belastingtelling) — geen "vandaag" in de logica.
  const DAG = '2026-09-16';

  it('is planner/admin-terrein (chauffeur krijgt 403)', async () => {
    const res = await api('GET', `/api/coverage-advisor?date=${DAG}&code=10`, { token: 'tok-a' });
    expect(res.status).toBe(403);
  });

  it('weigert een kapotte datum of ontbrekende code', async () => {
    const geenCode = await api('GET', `/api/coverage-advisor?date=${DAG}`, { token: 'tok-planner' });
    expect(geenCode.status).toBe(400);
    const kapot = await api('GET', '/api/coverage-advisor?date=16-09-2026&code=10', { token: 'tok-planner' });
    expect(kapot.status).toBe(400);
  });

  it('beoordeelt rust: wie gisteren laat eindigde past niet vóór een vroege dienst', async () => {
    // Dienst 10 = 06:00–14:00. Chauffeur A werkte gisteren tot 23:30 → 6u30
    // rust; Chauffeur B was vrij → passend. B hoort vóór A te staan.
    mem.planning = [
      { id: 'p-1', driverId: '3', date: '2026-09-15', startTime: '15:00', endTime: '23:30', line: '12' },
    ];
    const res = await api('GET', `/api/coverage-advisor?date=${DAG}&code=10`, { token: 'tok-planner' });
    expect(res.status).toBe(200);
    expect(res.json.tijdenOnbekend).toBe(false);
    expect(res.json.segmenten).toEqual([{ startTime: '06:00', endTime: '14:00' }]);
    expect(res.json.kandidaten.map((k: any) => [k.name, k.past])).toEqual([
      ['Chauffeur B', true],
      ['Chauffeur A', false],
    ]);
    const a = res.json.kandidaten.find((k: any) => k.name === 'Chauffeur A');
    expect(a.rustVoor).toBe(6 * 60 + 30);
    expect(a.redenen).toEqual(['maar 6u30 rust na de dienst van de dag ervoor']);
  });

  it('bewaakt de 6-dagenregel over de bestaande planning heen', async () => {
    // Chauffeur A werkte 10 t/m 15 september (6 dagen): de 16e zou dag 7 zijn.
    mem.planning = ['10', '11', '12', '13', '14', '15'].map((d) => (
      { id: `p-${d}`, driverId: '3', date: `2026-09-${d}`, startTime: '08:00', endTime: '14:00', line: '12' }
    ));
    const res = await api('GET', `/api/coverage-advisor?date=${DAG}&code=10`, { token: 'tok-planner' });
    const a = res.json.kandidaten.find((k: any) => k.name === 'Chauffeur A');
    expect(a.past).toBe(false);
    expect(a.dagenNaElkaar).toBe(7);
    expect(a.redenen).toEqual(['zou 7 dagen na elkaar werken']);
  });

  it('wie die dag al rijdt of verlof heeft, is geen kandidaat', async () => {
    mem.planning = [
      { id: 'p-b', driverId: '4', date: DAG, startTime: '08:00', endTime: '16:00', line: '12' },
    ];
    mem.leave = [
      { id: 'l-adv', userId: '3', startDate: DAG, endDate: DAG, type: 'betaald_verlof', status: 'approved', comment: '', createdAt: '2026-09-01T08:00:00Z', decidedAt: '2026-09-02T08:00:00Z' },
    ];
    const res = await api('GET', `/api/coverage-advisor?date=${DAG}&code=10`, { token: 'tok-planner' });
    expect(res.json.kandidaten).toEqual([]);
  });

  it('sorteert op belasting: wie deze week het minst werkte staat bovenaan', async () => {
    // Chauffeur A werkte al op maandag 14/09 (zelfde week als het gat, niet
    // aansluitend); Chauffeur B werkte die week nog niet → B eerst.
    mem.planning = [
      { id: 'p-wk', driverId: '3', date: '2026-09-14', startTime: '08:00', endTime: '14:00', line: '12' },
    ];
    const res = await api('GET', `/api/coverage-advisor?date=${DAG}&code=10`, { token: 'tok-planner' });
    expect(res.json.kandidaten.map((k: any) => [k.name, k.dagenDezeWeek])).toEqual([
      ['Chauffeur B', 0],
      ['Chauffeur A', 1],
    ]);
  });

  it('een schoolvervoerchauffeur valt buiten het voorstel, mét reden', async () => {
    mem.planning = [];
    mem.users = mem.users.map((u: any) => (u.id === '4' ? { ...u, section: 'Schoolvervoer' } : u));
    const res = await api('GET', `/api/coverage-advisor?date=${DAG}&code=10`, { token: 'tok-planner' });
    expect(res.json.kandidaten.map((k: any) => [k.name, k.past])).toEqual([
      ['Chauffeur A', true],
      ['Chauffeur B', false],
    ]);
    const b = res.json.kandidaten.find((k: any) => k.name === 'Chauffeur B');
    expect(b.redenen).toEqual(['schoolvervoerchauffeur, springt niet in op een lijndienst']);
  });

  it('bij gelijke weekbelasting beslist de reeks, daarna het maandtotaal', async () => {
    // Beiden één werkdag deze week: A op di 15/09 (sluit aan op het gat →
    // reeks van 2), B op ma 14/09 (los → reeks van 1). B staat bovenaan.
    mem.planning = [
      { id: 'p-a15', driverId: '3', date: '2026-09-15', startTime: '08:00', endTime: '14:00', line: '12' },
      { id: 'p-b14', driverId: '4', date: '2026-09-14', startTime: '08:00', endTime: '14:00', line: '12' },
    ];
    const res = await api('GET', `/api/coverage-advisor?date=${DAG}&code=10`, { token: 'tok-planner' });
    expect(res.json.kandidaten.map((k: any) => [k.name, k.dagenDezeWeek, k.dagenNaElkaar])).toEqual([
      ['Chauffeur B', 1, 1],
      ['Chauffeur A', 1, 2],
    ]);

    // Zelfde week (0 gewerkte dagen) en zelfde reeks: het maandtotaal beslist.
    // A werkte 3 septemberdagen buiten de week van het gat — dat kan de
    // advisor alleen zien doordat het datavenster de hele maand dekt.
    mem.planning = ['01', '03', '05'].map((d) => (
      { id: `p-m${d}`, driverId: '3', date: `2026-09-${d}`, startTime: '08:00', endTime: '14:00', line: '12' }
    ));
    const res2 = await api('GET', `/api/coverage-advisor?date=${DAG}&code=10`, { token: 'tok-planner' });
    expect(res2.json.kandidaten.map((k: any) => [k.name, k.dagenDezeMaand])).toEqual([
      ['Chauffeur B', 0],
      ['Chauffeur A', 3],
    ]);
  });

  it('onbekende dienst: kandidaten mét 6-dagenregel, maar rustcheck gemarkeerd als onmogelijk', async () => {
    mem.planning = [];
    const res = await api('GET', `/api/coverage-advisor?date=${DAG}&code=999`, { token: 'tok-planner' });
    expect(res.status).toBe(200);
    expect(res.json.tijdenOnbekend).toBe(true);
    expect(res.json.segmenten).toEqual([]);
    const a = res.json.kandidaten.find((k: any) => k.name === 'Chauffeur A');
    expect(a.rustVoor).toBeNull();
    expect(a.past).toBe(true);
  });
});

describe('advies openstaande diensten, het venster van één aanvraag is begrensd (beveiligingsscan 01-10, punt 7)', () => {
  // Het advies laadt de planning per maand voor het venster rond elke
  // gevraagde dag. Zonder grens haalde één batch met een dag in 2026 en een
  // dag in 9999 bijna 96.000 maanden tegelijk op, en liep de maandlus bij
  // december 9999 door tot voorbij een miljoen. Nu: echte kalenderdagen,
  // hoogstens een jaar breed, en geweigerd vóór er iets geladen wordt.
  const batch = (items: Array<{ date: string; code: string }>) =>
    api('POST', '/api/coverage-advisor/batch', { token: 'tok-planner', body: { items } });
  const los = (date: string) => api('GET', `/api/coverage-advisor?date=${date}&code=10`, { token: 'tok-planner' });
  const dagNa = (iso: string, n: number) => {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  /** Geen planning en geen matrix opgehaald: de weigering kwam vóór de dataload. */
  const nietsGeladen = () => {
    expect(mem.planningMaandFilters).toEqual([]);
    expect(mem.matrixMaandFilters).toEqual([]);
  };
  const nette400 = (res: { status: number; json: any }, stuk: string) => {
    expect(res.status).toBe(400);
    expect(res.json.error).toContain(stuk);
    expect(res.json.error.length).toBeLessThan(240);
    expect(res.json.error).not.toContain('—');
  };

  it('gemeten 1: een dag in 2026 samen met een dag in 9999 (95.679 maanden) is een 400 met uitleg', async () => {
    const start = performance.now();
    const res = await batch([{ date: '2026-10-01', code: '10' }, { date: '9999-11-15', code: '10' }]);
    nette400(res, 'meer dan een jaar uit elkaar');
    expect(res.json.error).toMatch(/vraag het advies per dienst op\.$/);
    nietsGeladen();
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('gemeten 2 en 3: één dag in december 9999 (1.079.881 maanden) wordt geweigerd, los en in een batch', async () => {
    const start = performance.now();
    for (const dag of ['9999-12-01', '9999-12-15', '9999-12-31']) {
      nette400(await los(dag), 'Controleer de datum');
      nette400(await batch([{ date: dag, code: '10' }]), 'Controleer de datum');
    }
    nietsGeladen();
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('een dag die niet bestaat: los een 400, in een batch valt hij weg zoals elke kapotte datum', async () => {
    for (const kapot of ['2026-02-30', '2026-13-01', '2026-00-10']) {
      expect((await los(kapot)).status).toBe(400);
      expect((await batch([{ date: kapot, code: '10' }])).status).toBe(400);
    }
    nietsGeladen();
    const gemengd = await batch([{ date: '2026-02-30', code: '10' }, { date: '2030-09-02', code: '11' }]);
    expect(gemengd.status).toBe(200);
    expect(gemengd.json.items.map((i: any) => i.date)).toEqual(['2030-09-02']);
  });

  it('net boven een jaar wordt geweigerd, een vol jaar niet', async () => {
    // 15/01/2027 en 27/12/2027: de vensters samen lopen van 01/01/2027 tot en
    // met 02/01/2028, 367 dagen (13 maanden: de maandlus alleen liet dit door).
    nette400(await batch([{ date: '2027-01-15', code: '10' }, { date: '2027-12-27', code: '10' }]), 'meer dan een jaar uit elkaar');
    nietsGeladen();
    // 15/01/2028 en 15/12/2028: 01/01 tot en met 31/12 van een schrikkeljaar, precies 366 dagen.
    const jaar = await batch([{ date: '2028-01-15', code: '10' }, { date: '2028-12-15', code: '10' }]);
    expect(jaar.status).toBe(200);
    expect(jaar.json.items).toHaveLength(2);
    expect([...mem.planningMaandFilters].sort()).toEqual(Array.from({ length: 12 }, (_, i) => `2028-${String(i + 1).padStart(2, '0')}`));
  });

  it('de herverdeel-wizard blijft werken: 40 diensten van een langdurig afwezige, acht weken lang', async () => {
    // Vijf dagen per week vanaf maandag 02/09/2030: 40 werkdagen, tot en met vrijdag 25/10.
    const werkdagen = Array.from({ length: 56 }, (_, i) => dagNa('2030-09-02', i))
      .filter((dag) => ![0, 6].includes(new Date(`${dag}T00:00:00Z`).getUTCDay()));
    expect(werkdagen).toHaveLength(40);
    expect(werkdagen[39]).toBe('2030-10-25');
    // Chauffeur A rijdt de eerste dag zelf dienst 12, Chauffeur B is vrij.
    mem.planning = [{ id: 'w-1', driverId: '3', date: '2030-09-02', line: '12', startTime: '08:00', endTime: '16:00' }];
    const res = await batch(werkdagen.map((date) => ({ date, code: '11' })));
    expect(res.status).toBe(200);
    expect(res.json.items.map((i: any) => i.date)).toEqual(werkdagen);
    expect(res.json.items[0].passend.map((k: any) => k.name)).toEqual(['Chauffeur B']);
    expect(res.json.items[39].passend.map((k: any) => k.name)).toContain('Chauffeur A');
    // Precies de maanden van het verenigde venster (27/08 tot en met 31/10),
    // elk één keer en elk met een maandfilter: nooit de hele planning.
    expect([...mem.planningMaandFilters].sort()).toEqual(['2030-08', '2030-09', '2030-10']);
  });

  it('ook wie maar één dag per week rijdt past: 40 diensten over 40 weken', async () => {
    const weken = Array.from({ length: 40 }, (_, i) => dagNa('2030-09-02', i * 7));
    expect(weken[39]).toBe('2031-06-02');
    const res = await batch(weken.map((date) => ({ date, code: '11' })));
    expect(res.status).toBe(200);
    expect(res.json.items).toHaveLength(40);
    expect([...mem.planningMaandFilters].sort()).toEqual([
      '2030-08', '2030-09', '2030-10', '2030-11', '2030-12', '2031-01', '2031-02', '2031-03', '2031-04', '2031-05', '2031-06',
    ]);
  });

  it('het losse advies laadt de maanden van zijn eigen venster, niet meer', async () => {
    expect((await los('2026-09-16')).status).toBe(200);
    expect(mem.planningMaandFilters).toEqual(['2026-09']);
    mem.planningMaandFilters = [];
    // De 1e van de maand: zes dagen terug ligt in september.
    expect((await los('2026-10-01')).status).toBe(200);
    expect(mem.planningMaandFilters).toEqual(['2026-09', '2026-10']);
  });

  it('digest: een matrixrij met een dag die niet bestaat breekt het dagoverzicht niet, het gat blijft erin staan', async () => {
    // Vrijdag 26/02/2027: het venster van zeven dagen loopt tot 04/03, en
    // "2027-02-30" sorteert daar als tekst middenin. Zo'n rij kan alleen uit
    // een kapotte import komen; het advies weigert de dag, de cron gaat door.
    process.env.ERROR_DIGEST_WEEKDAG = 'elke';
    vi.setSystemTime(new Date('2027-02-26T10:00:00Z'));
    mem.planningMatrix = [
      { id: 'm-kapot', source_date: '2027-02-30', day_type: 'week', assignments: { 'Chauffeur A': '12' }, raw_row: '' },
      { id: 'm-goed', source_date: '2027-03-01', day_type: 'week', assignments: { 'Chauffeur A': '12' }, raw_row: '' },
    ];
    mem.coverageExpectations = { week: ['12', '11'] };
    mem.planning = [];
    const fouten = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await api('GET', '/api/cron/error-digest', { headers: { Authorization: 'Bearer test-cron-secret' } });
      expect(res.status).toBe(200);
      const tekst = mem.emailsSent.find((m) => m.context === 'error-digest')?.text ?? '';
      expect(tekst).toContain('Openstaande diensten (komende 7 dagen)');
      const regels = tekst.split('\n').filter((r) => r.includes('dienst 11'));
      expect(regels).toHaveLength(2);
      // Het gat op de dag die niet bestaat: zichtbaar in de mail, zonder advies.
      expect(regels[0]).toContain('advies kon niet berekend worden');
      // Het echte gat erna krijgt gewoon zijn advies.
      expect(regels[1]).toContain('Ik zou');
      // En de reden staat in het log.
      expect(fouten.mock.calls.some((c) => String(c[0]).includes('advies voor 2027-02-30, dienst 11 mislukt') && String(c[1]).includes('Controleer de datum'))).toBe(true);
    } finally {
      fouten.mockRestore();
      delete process.env.ERROR_DIGEST_WEEKDAG;
    }
  });
});

describe('advisor: ketting-voorstellen en collega-samenvatting', () => {
  const DAG = '2026-09-16';

  it('stelt een ruil in één stap voor als niemand direct past', async () => {
    // Dienst 10 begint 06:00. Chauffeur B is vrij maar werkte gisteren tot
    // 23:30 → maar 6u30 rust vóór 06:00, wél 8u30 vóór 08:00. Chauffeur A
    // rijdt dienst 12 (08:00–16:00) en kan zelf het gat rijden.
    mem.planning = [
      { id: 'p-ka', driverId: '3', date: DAG, startTime: '08:00', endTime: '16:00', line: '12' },
      { id: 'p-kb', driverId: '4', date: '2026-09-15', startTime: '15:00', endTime: '23:30', line: '14' },
    ];
    const res = await api('GET', `/api/coverage-advisor?date=${DAG}&code=10`, { token: 'tok-planner' });
    expect(res.status).toBe(200);
    expect(res.json.kandidaten.some((k: any) => k.past)).toBe(false);
    expect(res.json.kettingen).toEqual([{
      vanId: '3', vanNaam: 'Chauffeur A', viaCode: '12', viaTijden: '08:00–16:00',
      naarId: '4', naarNaam: 'Chauffeur B',
    }]);
    expect(res.json.samenvatting).toContain('Wél mogelijk via een ruil');
    expect(res.json.samenvatting).toContain('Chauffeur B');
  });

  it('geen kettingen zolang er een passende kandidaat is; samenvatting noemt hem', async () => {
    mem.planning = [];
    const res = await api('GET', `/api/coverage-advisor?date=${DAG}&code=10`, { token: 'tok-planner' });
    expect(res.json.kettingen).toEqual([]);
    expect(res.json.samenvatting).toContain('Ik zou Chauffeur A vragen');
  });
});

// Wat de server aan het advies meegeeft: de juiste dienst, wie meetelt en de
// planning eromheen. De regels zelf (rust, dagen na elkaar, volgorde) hebben
// hun eigen proeven in src/advisor.test.ts.
describe('advies voor een vervanger: waarmee er gerekend wordt (22-12)', () => {
  const DAG = '2026-09-16'; // Een woensdag. Het venster is heel september.
  const BRONNEN = ['getUsersData', 'getLeaveData', 'getServicesPerVersie', 'getSwapsData', 'getPlanningMatrixRows', 'getPlanningCodesData', 'laadDagtypeKalender', 'getPlanningData'];
  let usersVoor: typeof mem.users;
  let spionnen: Array<{ mockRestore: () => void }> = [];
  const dagen = (van: string, aantal: number) => Array.from({ length: aantal }, (_, i) => new Date(Date.parse(`${van}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
  const werk = (driverId: string, date: string, startTime = '08:00', endTime = '16:00', line: string | null = '12') => ({ id: `w-${driverId}-${date}-${startTime}`, driverId, date, startTime, endTime, line });
  const rij = (source_date: string, day_type = '', assignments: Record<string, string> = {}) => ({ id: `r-${source_date}`, source_date, day_type, assignments, raw_row: '' });
  const verlof = (userId: string, startDate: string, endDate = startDate, status = 'approved') => ({ id: `v-${userId}-${startDate}`, userId, startDate, endDate, type: 'betaald_verlof', status, comment: '', createdAt: '2026-08-01T08:00:00Z' });
  const account = (id: string, name: string, velden: Record<string, unknown> = {}) => ({ id, name, email: `${id}@vhb.be`, role: 'chauffeur', isActive: true, ...velden });
  const los = async (code = '10', date = DAG) => {
    const res = await api('GET', `/api/coverage-advisor?date=${date}&code=${encodeURIComponent(code)}`, { token: 'tok-planner' });
    expect(res.status).toBe(200);
    return res.json;
  };
  const samen = (items: Array<{ date: string; code: string }>) => api('POST', '/api/coverage-advisor/batch', { token: 'tok-planner', body: { items } });
  const namen = (advies: any) => advies.kandidaten.map((k: any) => k.name);
  const van = (advies: any, naam: string) => advies.kandidaten.find((k: any) => k.name === naam);
  const opslag = async () => (await import('../../api/_lib/storage.js')) as any;
  /** Noteert van elke bron wanneer het lezen begint en eindigt. */
  const volgBronnen = async () => {
    await los(); // Ook de aanmelding leest de accounts, hierna komen die uit de cache.
    const laag = await opslag();
    const verloop: string[] = [];
    for (const bron of BRONNEN) {
      const gewoon = laag[bron];
      spionnen.push(vi.spyOn(laag, bron).mockImplementation(async (...args: any[]) => {
        verloop.push(`begin ${bron}`);
        const waarde = await gewoon(...args);
        verloop.push(`einde ${bron}`);
        return waarde;
      }));
    }
    return verloop;
  };
  beforeEach(() => {
    usersVoor = mem.users;
    spionnen = [];
    mem.planning = [];
    mem.planningMatrix = [];
    mem.leave = [];
    mem.swaps = [];
  });
  afterEach(() => { mem.users = usersVoor; spionnen.forEach((s) => s.mockRestore()); });

  it('het hele antwoord: de dienst, de twee grenzen, per vrije collega de rust, de dagen en de redenen, en de samenvatting', async () => {
    // B reed maandag en gisteren, gisteren tot 23.30 uur.
    mem.planning = [werk('4', '2026-09-14'), werk('4', '2026-09-15', '15:00', '23:30')];
    expect(await los()).toEqual({
      date: DAG, code: '10', segmenten: [{ startTime: '06:00', endTime: '14:00' }], tijdenOnbekend: false, minRustUren: 8, maxDagenNaElkaar: 6,
      kandidaten: [
        { id: '3', name: 'Chauffeur A', rustVoor: null, rustNa: null, dagenNaElkaar: 1, dagenDezeWeek: 0, dagenDezeMaand: 0, keren: 0, past: true, redenen: [] },
        { id: '4', name: 'Chauffeur B', rustVoor: 6 * 60 + 30, rustNa: null, dagenNaElkaar: 3, dagenDezeWeek: 2, dagenDezeMaand: 2, keren: 0, past: false, redenen: ['maar 6u30 rust na de dienst van de dag ervoor'] },
      ],
      kettingen: [],
      samenvatting: 'Ik zou Chauffeur A vragen, geen aansluitende werkdagen, nog geen werkdag deze week. Bij de rest past dit niet zonder een regel te breken.',
    });
  });

  it('de uren komen uit de dienstregeling van de gevraagde dag, ook als die pas later ingaat', async () => {
    mem.dienstregelingen = [...mem.dienstregelingen, { id: 'dr-jan', naam: 'januari', geldigVanaf: '2027-01-01', opmerking: null, createdAt: '2026-06-01T00:00:00Z', createdBy: null }];
    mem.services = [...mem.services, { id: 'j1', serviceNumber: '10', startTime: '07:30', endTime: '15:30', dienstregelingId: 'dr-jan' }, { id: 'j2', serviceNumber: '20', startTime: '09:00', endTime: '17:00', dienstregelingId: 'dr-jan' }];
    expect((await los('10', '2026-12-31')).segmenten).toEqual([{ startTime: '06:00', endTime: '14:00' }]);
    expect((await los('10', '2027-01-01')).segmenten).toEqual([{ startTime: '07:30', endTime: '15:30' }]);
    expect(await los('20', '2026-12-31')).toMatchObject({ segmenten: [], tijdenOnbekend: true });
    expect(await los('20', '2027-01-01')).toMatchObject({ segmenten: [{ startTime: '09:00', endTime: '17:00' }], tijdenOnbekend: false });
  });

  it('een dienst met andere uren op zondag: het dagtype komt uit de planning van die dag, en anders uit de dagtypekalender', async () => {
    mem.services = mem.services.map((s) => (s.serviceNumber === '10' ? { ...s, varianten: [{ dagtypes: ['27'], startTime: '09:00', endTime: '17:00' }] } : s));
    const begin = async (planning: any[], kalender: string) => {
      mem.planningMatrix = planning;
      mem.dagtypeKalender = [{ datum: DAG, typedag: kalender, maxVerlof: 1, bron: 'csv' }];
      return (await los()).segmenten[0].startTime;
    };
    expect(await begin([rij('2026-09-15', '27'), rij(DAG, '23')], '27')).toBe('06:00');
    expect(await begin([rij('2026-09-15', '23'), rij(DAG, '27')], '23')).toBe('09:00');
    expect(await begin([], '27')).toBe('09:00');
    expect(await begin([], '23')).toBe('06:00');
  });

  it('een dienst in twee delen telt van het eerste begin tot het laatste einde, en het antwoord toont van elk deel alleen de uren', async () => {
    // Het harnas geeft alleen deel 1; hier de echte opbouw van de delen.
    const echt = await vi.importActual<any>('../../api/_lib/storage.js');
    spionnen.push(vi.spyOn(await opslag(), 'getServiceSegments').mockImplementation(echt.getServiceSegments));
    mem.services = [{ id: 'd1', serviceNumber: '10', startTime: '06:00', endTime: '09:00', loopnr: '7', startTime2: '17:00', endTime2: '22:30', loopnr2: '8' }];
    mem.planning = [werk('3', '2026-09-15', '14:00', '22:00'), werk('3', '2026-09-17', '05:00', '13:00')];
    const advies = await los();
    expect(advies.segmenten).toEqual([{ startTime: '06:00', endTime: '09:00' }, { startTime: '17:00', endTime: '22:30' }]);
    expect(van(advies, 'Chauffeur A')).toMatchObject({ past: false, rustVoor: 8 * 60, rustNa: 6 * 60 + 30, redenen: ['maar 6u30 rust vóór de dienst van de dag erna'] });
  });

  it('hoofdletters, spaties en leestekens in het gevraagde dienstnummer maken geen verschil, en het antwoord noemt het nummer zoals het gevraagd is', async () => {
    mem.services = [{ id: 'd1', serviceNumber: 'Lijn 10', startTime: '06:00', endTime: '14:00' }];
    for (const code of ['Lijn 10', 'lijn-10', ' LIJN  10 ']) expect((await los(code)).tijdenOnbekend, code).toBe(false);
    mem.planning = [werk('3', DAG), werk('4', DAG)];
    expect(await los('lijn-10')).toMatchObject({ code: 'lijn-10', kandidaten: [], samenvatting: expect.stringContaining('Niemand is vrij op deze dag, dienst lijn-10 is alleen') });
  });

  it('alleen een chauffeur in dienst komt in aanmerking, het account Beheerder niet, met of zonder hoofdletter', async () => {
    mem.users = [...usersVoor, account('5', 'Oud Account', { isActive: false }), account('6', 'Tom Techniek', { role: 'technieker' }), account('7', 'Beheerder'), account('8', 'Nieuw Account', { isActive: undefined }), account('9', 'beheerder')];
    expect(namen(await los())).toEqual(['Chauffeur A', 'Chauffeur B', 'Nieuw Account']);
  });

  it('alleen goedgekeurd verlof telt, ook een ziekmelding, van de eerste tot en met de laatste dag', async () => {
    const vrij = async (...velden: Parameters<typeof verlof>) => { mem.leave = [verlof(...velden)]; return namen(await los()).includes('Chauffeur A'); };
    expect(await vrij('3', '2026-09-14', DAG)).toBe(false);
    expect(await vrij('3', DAG, '2026-09-18')).toBe(false);
    expect(await vrij('3', '2026-09-14', '2026-09-15')).toBe(true);
    expect(await vrij('3', '2026-09-17', '2026-09-18')).toBe(true);
    for (const status of ['pending', 'rejected']) expect(await vrij('3', DAG, DAG, status), status).toBe(true);
    mem.leave = [{ ...verlof('3', DAG), type: 'ziekte' }];
    expect(namen(await los())).toEqual(['Chauffeur B']);
  });

  it('een account, een dienst en een afwezigheid horen bij elkaar, of het nummer nu als tekst of als getal bewaard is', async () => {
    mem.users = [...usersVoor, account('5', 'Chauffeur C', { id: 5 })];
    mem.planning = [{ ...werk('3', DAG), driverId: 3 }, werk('5', '2026-09-15')];
    mem.leave = [{ ...verlof('4', DAG), userId: 4 }];
    const advies = await los();
    expect(namen(advies)).toEqual(['Chauffeur C']);
    expect(van(advies, 'Chauffeur C')).toMatchObject({ id: '5', dagenNaElkaar: 2 });
  });

  it('wie op het bord een andere dienst heeft, of een code waarbij overnemen niet mag, is niet vrij, ook als die pas overblijft nadat een geruilde dienst doorgegeven is', async () => {
    mem.users = [...usersVoor, account('5', 'Chauffeur C')];
    mem.planningCodes = [
      { code: 'eek6', category: 'service', description: 'Schoolrit', countsAsShift: true },
      { code: 'ziek', category: 'absence', description: 'Ziek', isDayOff: true },
      { code: 'tk', category: 'absence', description: 'Tegenkeer', isDayOff: true },
    ];
    mem.dienstregelingen = [...mem.dienstregelingen, { id: 'dr-jan', naam: 'januari', geldigVanaf: '2027-01-01', opmerking: null, createdAt: '2026-06-01T00:00:00Z', createdBy: null }];
    mem.services = [...mem.services, ...['14', '20'].map((serviceNumber) => ({ id: `j${serviceNumber}`, serviceNumber, startTime: '09:00', endTime: '17:00', dienstregelingId: 'dr-jan' }))];
    const geeft = (requesterId: string, targetDriverId: string, shiftLine: string, uur: string, shiftDate = DAG) => ({ id: `g-${uur}`, shiftId: 'sh', requesterId, targetDriverId, shiftDate, shiftLine, status: 'approved', reason: '', swapType: 'overname', createdAt: '2026-08-20T08:00:00Z', decidedAt: `2026-09-01T${uur}:00:00Z` });
    const vrij = async (bord: Record<string, string>, ruilen: any[] = [], date = DAG) => { mem.planningMatrix = [rij(date, '', bord)]; mem.swaps = ruilen; return namen(await los('10', date)); };
    expect(await vrij({ 'Chauffeur A': 'ziek', 'Chauffeur B': 'tk' })).toEqual(['Chauffeur B', 'Chauffeur C']);
    expect(await vrij({ 'Chauffeur A': 'EEK6' })).toEqual(['Chauffeur B', 'Chauffeur C']);
    expect(await vrij({ 'Chauffeur A': 'EEK6' }, [geeft('3', '4', 'EEK6', '08')])).toEqual(['Chauffeur A', 'Chauffeur C']);
    // A geeft dienst 14 aan B, B geeft ze door aan C en houdt de eigen schoolrit over.
    expect(await vrij({ 'Chauffeur A': '14', 'Chauffeur B': 'EEK6' }, [geeft('3', '4', '14', '08'), geeft('4', '5', '14', '09')])).toEqual(['Chauffeur A']);
    // Hetzelfde met dienst 20, die pas in januari bestaat.
    const NIEUWJAAR = '2027-01-04';
    expect(await vrij({ 'Chauffeur A': '14', 'Chauffeur B': '20' }, [geeft('3', '4', '14', '08', NIEUWJAAR), geeft('4', '5', '14', '09', NIEUWJAAR)], NIEUWJAAR)).toEqual(['Chauffeur A']);
  });

  it('telt per collega de overnames uit het jaar van de gevraagde dag, zodra ze goedgekeurd of voltooid zijn', async () => {
    const overname = (id: number, targetDriverId: string, velden: Record<string, unknown> = {}) => ({ id: `o-${id}`, shiftId: 'sh', requesterId: '2', targetDriverId, status: 'approved', reason: '', swapType: 'overname', createdAt: '2026-12-20T08:00:00Z', decidedAt: '2027-01-02T08:00:00Z', ...velden });
    mem.swaps = [
      overname(1, '3'), overname(2, '3', { status: 'completed' }),
      // Zonder beslismoment telt het moment van de aanvraag.
      overname(3, '3', { decidedAt: undefined, createdAt: '2027-02-01T08:00:00Z' }), overname(4, '4', { decidedAt: undefined }),
      // Een beslissing van vorig jaar, en een aanvraag die nog open staat.
      overname(5, '4', { decidedAt: '2026-12-31T22:00:00Z', createdAt: '2027-01-01T08:00:00Z' }), overname(6, '4', { status: 'pending' }),
      // Wie een dienst weggeeft neemt niets over, wie er een ruilt wel.
      overname(7, '2', { requesterId: '4' }), overname(8, '4', { swapType: 'ruil', returnDate: '2027-01-09', returnCode: '12' }),
    ] as any[];
    const keren = async (date: string) => (await los('10', date)).kandidaten.map((k: any) => [k.name, k.keren]);
    expect(await keren('2027-03-10')).toEqual([['Chauffeur A', 3], ['Chauffeur B', 1]]);
    expect(await keren('2026-12-28')).toEqual([['Chauffeur A', 0], ['Chauffeur B', 2]]);
  });

  it('een collega met twee diensten op één dag heeft pas rust na de laatste, in welke volgorde ze ook bewaard zijn', async () => {
    for (const planning of [[werk('3', '2026-09-15', '18:00', '23:30'), werk('3', '2026-09-15', '05:00', '08:00')], [werk('3', '2026-09-15', '05:00', '08:00'), werk('3', '2026-09-15', '18:00', '23:30')]]) {
      mem.planning = planning as any[];
      expect(van(await los(), 'Chauffeur A').rustVoor).toBe(6 * 60 + 30);
    }
  });

  it('telt de werkdagen van de hele maand, van de eerste tot en met de laatste dag, en een reeks werkdagen loopt door over de maandgrens', async () => {
    mem.planning = ['2026-08-31', '2026-09-01', '2026-09-30', '2026-10-01'].map((d) => werk('3', d));
    expect(van(await los(), 'Chauffeur A').dagenDezeMaand).toBe(2);
    // Vanaf 1 september loopt het venster zes dagen terug, tot in augustus: een reeks telt over de maandgrens heen.
    mem.planning = dagen('2026-08-26', 6).map((d) => werk('3', d));
    expect(van(await los('10', '2026-09-01'), 'Chauffeur A')).toMatchObject({ dagenNaElkaar: 7, dagenDezeMaand: 0, past: false });
  });

  it('een verzamelvraag zegt over elke dienst hetzelfde als het losse advies, ook als ze een ruimere periode laadt', async () => {
    // A werkt van 20 augustus tot en met 15 september, het venster van DAG begint pas op 1 september. B heeft die dag verlof, dus de samenvatting gaat over de reeks van A.
    mem.planning = dagen('2026-08-20', 27).map((d) => werk('3', d));
    mem.leave = [verlof('4', DAG)];
    const items = [{ date: DAG, code: '10' }, { date: '2026-08-10', code: '11' }, { date: '2026-09-28', code: '12' }, { date: '2026-10-05', code: '999' }];
    const res = await samen(items);
    expect(res.status).toBe(200);
    for (const [i, item] of items.entries()) {
      const advies = await los(item.code, item.date);
      expect(res.json.items[i]).toEqual({ ...item, samenvatting: advies.samenvatting, passend: advies.kandidaten.filter((k: any) => k.past).map((k: any) => ({ id: k.id, name: k.name })) });
    }
    expect(res.json.items[0].samenvatting).toMatch(/^Dit past bij niemand .*Chauffeur A .*dagen na elkaar werken/);
  });

  it('een verzamelvraag noemt hoogstens drie namen, alleen van wie past', async () => {
    mem.users = [...usersVoor, account('5', 'Chauffeur C'), account('6', 'Chauffeur D'), account('7', 'Chauffeur E', { section: 'Schoolvervoer' })];
    const passend = async () => (await samen([{ date: DAG, code: '10' }])).json.items[0].passend;
    expect(await passend()).toEqual([{ id: '3', name: 'Chauffeur A' }, { id: '4', name: 'Chauffeur B' }, { id: '5', name: 'Chauffeur C' }]);
    mem.planning = ['3', '4', '5'].map((id) => werk(id, '2026-09-15', '15:00', '23:30'));
    expect(await passend()).toEqual([{ id: '6', name: 'Chauffeur D' }]);
  });

  it('een verzamelvraag neemt veertig diensten aan en weigert er eenenveertig', async () => {
    const items = Array.from({ length: 41 }, () => ({ date: DAG, code: '10' }));
    expect((await samen(items.slice(1))).json.items).toHaveLength(40);
    expect(await samen(items)).toMatchObject({ status: 400, json: { error: 'Maximaal 40 diensten per batch.' } });
  });

  it('een dag die niet bestaat, een lege code en een lege lijst: een 400 die zegt wat er ontbreekt, zonder iets te lezen', async () => {
    const verloop = await volgBronnen();
    const reden = { status: 400, json: { error: 'Geef een geldige datum (YYYY-MM-DD) en dienstcode mee.' } };
    for (const vraag of ['date=2026-02-30&code=10', `date=${DAG}`, `date=${DAG}&code=%20`, 'code=10', '']) {
      expect(await api('GET', `/api/coverage-advisor?${vraag}`, { token: 'tok-planner' }), vraag).toMatchObject(reden);
    }
    for (const items of [[], [{ date: '2026-02-30', code: '10' }], [{ date: DAG, code: ' ' }]]) {
      expect(await samen(items), JSON.stringify(items)).toMatchObject({ status: 400, json: { error: 'Geef items mee als [{ date, code }].' } });
    }
    expect(verloop).toEqual([]);
  });

  it('één dienst die niet te berekenen is laat de rest van de verzamelvraag staan', async () => {
    const laag = await opslag();
    const gewoon = laag.getServiceSegments;
    spionnen.push(vi.spyOn(laag, 'getServiceSegments').mockImplementation((...args: any[]) => { if (args[0].serviceNumber === '11') throw new Error('proef'); return gewoon(...args); }));
    const res = await samen(['10', '11', '12'].map((code) => ({ date: DAG, code })));
    expect(res.status).toBe(200);
    expect(res.json.items[1]).toEqual({ date: DAG, code: '11', samenvatting: 'Advies kon niet berekend worden.', passend: [] });
    for (const i of [0, 2]) expect(res.json.items[i].samenvatting).toContain('Ik zou Chauffeur A vragen');
  });

  it('in twee stappen: de rust, de reeks werkdagen, het verlof en de sectie tellen voor wie een dienst afstaat én voor wie ze overneemt', async () => {
    const [GISTEREN, MORGEN] = ['2026-09-15', '2026-09-17'];
    mem.services = [...mem.services, { id: 'laat', serviceNumber: '20', startTime: '16:00', endTime: '23:30' }];
    const voorstel = async (code: string, planning: any[]) => { mem.planning = planning; return (await los(code)).kettingen.map((k: any) => `${k.vanNaam} geeft ${k.viaCode} aan ${k.naarNaam}`); };
    const wel = ['Chauffeur A geeft 12 aan Chauffeur B'];
    // A rijdt dienst 12 (08.00 tot 16.00 uur), B is vrij. Dienst 10 begint om 06.00 uur: te vroeg voor B na gisterenavond, dienst 12 niet.
    const vroeg = [werk('3', DAG), werk('4', GISTEREN, '15:00', '23:30')];
    expect(await voorstel('10', vroeg)).toEqual(wel);
    expect(await voorstel('10', [...vroeg, werk('3', GISTEREN, '15:00', '23:00')]), 'A stopte gisteren te laat').toEqual([]);
    expect(await voorstel('10', [werk('3', DAG), werk('4', GISTEREN, '16:00', '00:30')]), 'B stopte gisteren te laat voor dienst 12').toEqual([]);
    // Dienst 20 eindigt om 23.30 uur: te laat voor B, die morgen vroeg begint, dienst 12 niet.
    const laat = [werk('3', DAG), werk('4', MORGEN, '05:00', '13:00')];
    expect(await voorstel('20', laat)).toEqual(wel);
    expect(await voorstel('20', [...laat, werk('3', MORGEN, '06:00', '14:00')]), 'A begint morgen te vroeg').toEqual([]);
    expect(await voorstel('20', [werk('3', DAG, '14:00', '22:30', '14'), werk('4', MORGEN, '05:00', '13:00')]), 'B begint morgen te vroeg na dienst 14').toEqual([]);
    // Een zevende werkdag na elkaar, verlof of schoolvervoer: bij A of bij B.
    expect(await voorstel('10', [...vroeg, ...dagen('2026-09-10', 6).map((d) => werk('3', d))]), 'zevende dag van A').toEqual([]);
    expect(await voorstel('10', [...vroeg, ...dagen('2026-09-10', 5).map((d) => werk('4', d))]), 'zevende dag van B').toEqual([]);
    for (const id of ['3', '4']) {
      mem.leave = [verlof(id, DAG)];
      expect(await voorstel('10', vroeg), `verlof van ${id}`).toEqual([]);
      mem.leave = [];
      mem.users = usersVoor.map((u) => (String(u.id) === id ? { ...u, section: 'Schoolvervoer' } : u));
      expect(await voorstel('10', vroeg), `schoolvervoer van ${id}`).toEqual([]);
      mem.users = usersVoor;
    }
    expect(await voorstel('10', vroeg)).toEqual(wel);
    // B staat ziek op het bord, of rijdt zelf al.
    mem.planningMatrix = [rij(DAG, '', { 'Chauffeur B': 'ziek' })];
    expect(await voorstel('10', vroeg)).toEqual([]);
    mem.planningMatrix = [];
    expect(await voorstel('10', [werk('3', DAG), werk('4', DAG, '10:00', '18:00', '14')])).toEqual([]);
    // Past er iemand rechtstreeks, dan komt er geen voorstel.
    mem.users = [...usersVoor, account('5', 'Chauffeur C')];
    expect(await voorstel('10', vroeg)).toEqual([]);
  });

  it('een voorstel in twee stappen noemt elk dienstnummer van die dag één keer, en een stip voor een dienst zonder nummer', async () => {
    const voorstel = async (...rijen: any[]) => {
      mem.planning = [werk('4', '2026-09-15', '15:00', '23:30'), ...rijen];
      return (await los()).kettingen.map((k: any) => [k.viaCode, k.viaTijden]);
    };
    expect(await voorstel(werk('3', DAG, '15:41', '18:20', '4101'), werk('3', DAG, '08:12', '11:30', '4101'))).toEqual([['4101', '08:12–11:30 + 15:41–18:20']]);
    expect(await voorstel(werk('3', DAG, '08:12', '11:30', '4101'), werk('3', DAG, '15:41', '18:20', '4103'))).toEqual([['4101/4103', '08:12–11:30 + 15:41–18:20']]);
    expect(await voorstel(werk('3', DAG, '08:12', '11:30', null))).toEqual([['•', '08:12–11:30']]);
  });

  it('leest alles tegelijk en elke bron één keer, los en in een verzamelvraag: verlof vanaf het begin van het venster, de planning één keer per maand', async () => {
    const verloop = await volgBronnen();
    const vragen: Array<[() => Promise<unknown>, string[]]> = [
      [() => los(), ['2026-09']],
      [() => samen([{ date: DAG, code: '10' }, { date: '2026-09-17', code: '11' }]), ['2026-09']],
      [() => samen([{ date: DAG, code: '10' }, { date: '2026-10-07', code: '11' }]), ['2026-09', '2026-10']],
    ];
    for (const [vraag, maanden] of vragen) {
      verloop.length = 0;
      mem.leaveFilters = []; mem.planningMaandFilters = []; mem.matrixMaandFilters = [];
      await vraag();
      const lezingen = [...BRONNEN, ...maanden.slice(1).map(() => 'getPlanningData')];
      expect(verloop.slice(0, lezingen.length)).toEqual(lezingen.map((bron) => `begin ${bron}`));
      expect(verloop.slice(lezingen.length).sort()).toEqual(lezingen.map((bron) => `einde ${bron}`).sort());
      expect(mem.leaveFilters).toEqual([{ endOnOrAfter: '2026-09-01' }]);
      expect(mem.planningMaandFilters).toEqual(maanden);
      expect(mem.matrixMaandFilters).toEqual([null]);
    }
  });

  it('een bron die niet te lezen is geeft een fout, nooit een half advies', async () => {
    await los();
    const laag = await opslag();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    spionnen.push(log);
    for (const bron of BRONNEN) {
      const spion = vi.spyOn(laag, bron).mockRejectedValue(new Error(`proef ${bron}`));
      expect(await api('GET', `/api/coverage-advisor?date=${DAG}&code=10`, { token: 'tok-planner' }), bron).toMatchObject({ status: 500, json: { error: 'Kon het advies niet berekenen.' } });
      expect(await samen([{ date: DAG, code: '10' }]), bron).toMatchObject({ status: 500, json: { error: 'Kon het batch-advies niet berekenen.' } });
      spion.mockRestore();
      expect(log.mock.calls.map((c) => String(c[1])).filter((r) => r.includes(`proef ${bron}`)), bron).toHaveLength(2);
    }
  });
});

describe('verbeterronde 22-08, voorstel, batch-advies en maandoverzicht', () => {
  it('GET /api/coverage-expectations/voorstel stelt lijsten voor uit de praktijk (staf-only)', async () => {
    mem.planningMatrix = [
      { id: 'v-1', source_date: '2030-09-01', day_type: 'school', assignments: { 'Chauffeur A': '2101', 'Chauffeur B': 'vrij' }, raw_row: '' },
      { id: 'v-2', source_date: '2030-09-02', day_type: 'school', assignments: { 'Chauffeur A': '2101', 'Chauffeur B': '2102' }, raw_row: '' },
    ];
    // De opgebouwde planning volgt de matrix, zoals na elke import. Zonder die
    // rijen lag de grens van de planning op de laatste planningdag van het
    // harnas (juli 2026) en telde het voorstel sinds 26-11 geen enkele dag.
    mem.planning = [
      { id: 'v-p1', driverId: '3', date: '2030-09-01', line: '2101', startTime: '06:00', endTime: '14:00' },
      { id: 'v-p2', driverId: '3', date: '2030-09-02', line: '2101', startTime: '06:00', endTime: '14:00' },
      { id: 'v-p3', driverId: '4', date: '2030-09-02', line: '2102', startTime: '07:00', endTime: '15:00' },
    ];
    const res = await api('GET', '/api/coverage-expectations/voorstel?from=2030-09-01&to=2030-09-30', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    expect(res.json.voorstellen).toEqual([
      { dayType: 'school', dagen: 2, codes: [{ code: '2101', dagen: 2 }, { code: '2102', dagen: 1 }] },
    ]);
    expect((await api('GET', '/api/coverage-expectations/voorstel?from=2030-09-01&to=2030-09-30', { token: 'tok-a' })).status).toBe(403);
  });

  it('POST /api/coverage-advisor/batch geeft per gat de passende topkandidaten in één call', async () => {
    // Chauffeur A rijdt dienst 12 op 01-09; Chauffeur B is vrij → kandidaat
    // voor het gat op dienst 11 diezelfde dag.
    mem.planning = [
      { id: 'b-1', driverId: '3', date: '2030-09-01', line: '12', startTime: '08:00', endTime: '16:00' },
    ];
    const res = await api('POST', '/api/coverage-advisor/batch', {
      token: 'tok-planner',
      body: { items: [{ date: '2030-09-01', code: '11' }, { date: '2030-09-02', code: '12' }] },
    });
    expect(res.status).toBe(200);
    expect(res.json.items).toHaveLength(2);
    const eerste = res.json.items[0];
    expect(eerste.date).toBe('2030-09-01');
    expect(eerste.passend.map((k: any) => k.name)).toContain('Chauffeur B');
    // Ongeldige input wordt geweigerd.
    expect((await api('POST', '/api/coverage-advisor/batch', { token: 'tok-planner', body: { items: [] } })).status).toBe(400);
  });

  it('GET /api/month-planning?format=summary telt zoals het xlsx-tabblad en weigert chauffeurs', async () => {
    mem.planningMatrix = [
      { id: 's-1', source_date: '2030-09-01', day_type: 'school', assignments: { 'Chauffeur A': '12', 'Chauffeur B': 'vrij' }, raw_row: '' },
    ];
    // De opgebouwde planning volgt de matrix, zoals na elke import. Zonder die
    // rij lag de grens van de planning op de laatste planningdag van het
    // harnas (juli 2026) en telt het overzicht sinds 24-11 niets (dagenTotGrens).
    mem.planning = [{ id: 's-p1', driverId: '3', date: '2030-09-01', line: '12', startTime: '08:00', endTime: '16:00' }];
    mem.planningCodes = [{ code: 'vrij', category: 'absence', description: 'Geen dienst', countsAsShift: false, isPaidAbsence: false, isDayOff: true }];
    const res = await api('GET', '/api/month-planning?month=2030-09&format=summary', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    const rijA = res.json.rijen.find((r: any) => r.naam === 'Chauffeur A');
    const rijB = res.json.rijen.find((r: any) => r.naam === 'Chauffeur B');
    expect(rijA).toMatchObject({ diensten: 1, dagen: 1 });
    expect(rijB).toMatchObject({ vrij: 1, dagen: 1 });
    expect((await api('GET', '/api/month-planning?month=2030-09&format=summary', { token: 'tok-a' })).status).toBe(403);
  });
});

describe('dekkingsinstellingen: een databasefout gaat niet naar de client (05-11)', () => {
  it('PUT /api/coverage-expectations geeft bij een opslagfout een generieke 500, de Supabase-tekst blijft in het log', async () => {
    const storage = await import('../../api/_lib/storage.js');
    const spion = vi.spyOn(storage, 'saveCoverageExpectations').mockRejectedValueOnce(new Error('relation "coverage_expectations" does not exist'));
    const fouten = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await api('PUT', '/api/coverage-expectations', { token: 'tok-planner', body: { dayTypes: [{ name: 'week', services: ['12'] }], weekdays: [], overrides: [] } });
      expect(res.status).toBe(500);
      expect(res.json).toEqual({ error: 'Dekkingsinstellingen opslaan is mislukt. Probeer het zo opnieuw.' });
      expect(JSON.stringify(res.json)).not.toContain('relation');
      expect(fouten.mock.calls.flat().join(' ')).toContain('coverage_expectations');
    } finally {
      spion.mockRestore();
      fouten.mockRestore();
    }
  });
});

// 22-12 (melding Jarno): een dienst die pas vanaf de volgende dienstregeling
// rijdt was in de instellingen niet te kiezen, want de keuzelijst las alleen de
// versie van vandaag. De lijsten voor januari moeten in december klaar zijn.
describe('dekkingsinstellingen: ook de diensten van een volgende dienstregeling zijn te kiezen (22-12)', () => {
  const versie = (id: string, geldigVanaf: string, nummers: string[]) => {
    mem.dienstregelingen.push({ id, naam: null, geldigVanaf, opmerking: null, createdAt: '2025-01-01T00:00:00Z', createdBy: null });
    mem.services.push(...nummers.map((serviceNumber, i) => ({ id: `${id}-${i}`, serviceNumber, startTime: '06:00', endTime: '14:00', dienstregelingId: id })));
  };
  const instellingen = async () => {
    const res = await api('GET', '/api/coverage-expectations', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    return res.json as { services: string[]; dayTypes: { name: string; services: string[] }[] };
  };

  beforeEach(() => {
    // De testklok staat op 15/06/2026: daar geldt 'nu'. Elke versie heeft één
    // nummer dat alleen bij haar bestaat (71, 72, 8 en 103).
    mem.dienstregelingen = [];
    mem.services = [];
    versie('verlopen', '2025-09-01', ['10', '11', '71']);
    versie('nu', '2026-01-01', ['10', '11', '72']);
    versie('juli', '2026-07-01', ['10', '11', '8']);
    versie('september', '2026-09-01', ['10', '11', '103']);
    mem.coverageExpectations = {};
  });

  it('toont de diensten van vandaag en van elke latere versie, één keer en op nummer, in één lezing', async () => {
    mem.servicesLezingen = 0;
    expect((await instellingen()).services).toEqual(['8', '10', '11', '72', '103']);
    expect(mem.servicesLezingen).toBe(1);
  });

  it('vanaf de ingangsdatum is de volgende versie die van vandaag en valt een nummer van de vorige weg', async () => {
    vi.setSystemTime(new Date('2026-07-01T10:00:00Z'));
    expect((await instellingen()).services).toEqual(['8', '10', '11', '103']);
  });

  it('een nummer dat nog op een lijst staat houdt zijn knop, ook als het nergens meer rijdt', async () => {
    mem.coverageExpectations = {
      school: ['10', '71'],
      __weekdagen__: ['', 'school', 'school', 'school', 'school', 'school', ''],
      '__weekdagen_2026-09-01__': ['', 'school', 'school', 'school', 'school', 'school', ''],
    } as any;
    // Alleen wat op de lijst zelf staat: een naam uit de weekdagen is geen dienst.
    expect((await instellingen()).services).toEqual(['8', '10', '11', '71', '72', '103']);
  });

  it('een dienst van een volgende versie blijft na opslaan op de lijst staan en is er weer af te halen', async () => {
    const bewaar = (services: string[]) => api('PUT', '/api/coverage-expectations', { token: 'tok-planner', body: { dayTypes: [{ name: 'school', services }], weekdays: [], overrides: [] } });
    expect((await bewaar(['10', '103'])).status).toBe(200);
    expect((await instellingen()).dayTypes).toEqual([{ name: 'school', services: ['10', '103'] }]);
    expect((await bewaar(['10'])).status).toBe(200);
    const na = await instellingen();
    expect(na.dayTypes).toEqual([{ name: 'school', services: ['10'] }]);
    expect(na.services).toContain('103');
  });

  it('zonder versies (migratie niet gedraaid) blijft het de hele dienstentabel', async () => {
    mem.dienstregelingen = [];
    mem.services = ['12', '9', '12'].map((serviceNumber, i) => ({ id: `los-${i}`, serviceNumber, startTime: '06:00', endTime: '14:00' }));
    expect((await instellingen()).services).toEqual(['9', '12']);
  });
});

// Nr. 48 (05-11): een dienst die via een ruil op naam staat van een account
// dat intussen uit dienst is (of verwijderd) heeft geen rijder. Tot dan telde
// de dekking hem als ingevuld, want de ruil wees naar een bestaand id.
describe('dekking: eigenaar via ruil zonder actief account (nr. 48)', () => {
  const DAG = '2030-07-15';
  let usersVoor: typeof mem.users;
  beforeEach(() => {
    usersVoor = mem.users;
    mem.users = [...usersVoor, { id: '5', name: 'David Dewulf', email: 'd@vhb.be', role: 'chauffeur', isActive: false } as (typeof mem.users)[number]];
    mem.planningMatrix = [{ id: 'm-48', source_date: DAG, day_type: 'week', assignments: { 'Chauffeur A': '12', 'Chauffeur B': '11' }, raw_row: '' }];
    // Geen opgebouwde planning bij deze matrix: de grens is de laatste matrixrij.
    mem.planning = [];
    mem.leave = [];
    mem.swaps = [];
    mem.coverageExpectations = { week: ['12', '11'] } as any;
  });
  afterEach(() => { mem.users = usersVoor; });
  const ruilNaar = (targetDriverId: string) => {
    mem.swaps = [{
      id: 's-48', shiftId: 'sh-48', requesterId: '3', targetDriverId, status: 'approved', reason: 'Ruil',
      createdAt: '2030-07-01T08:00:00Z', decidedAt: '2030-07-02T08:00:00Z', shiftDate: DAG, shiftLine: '12', swapType: 'overname',
    } as (typeof mem.swaps)[number]];
  };
  const dag = async () => (await api('GET', `/api/coverage-gaps?from=${DAG}&to=${DAG}`, { token: 'tok-planner' })).json.days[0];

  it('ontvanger uit dienst: de dienst is een gat met uitval "uit dienst", de andere dienst blijft gedekt', async () => {
    ruilNaar('5');
    expect(await dag()).toMatchObject({ expected: 2, covered: 1, missing: ['12'], uitval: { '12': { name: 'David Dewulf', reason: 'uit dienst' } } });
  });

  it('ontvanger verwijderd: zelfde gat, reden "account verwijderd"', async () => {
    ruilNaar('weg');
    expect(await dag()).toMatchObject({ missing: ['12'], uitval: { '12': { name: 'Onbekend', reason: 'account verwijderd' } } });
  });

  it('ontvanger actief maar geen chauffeur (planner die inspringt): gewoon gedekt', async () => {
    ruilNaar('2');
    expect(await dag()).toMatchObject({ covered: 2, missing: [] });
  });

  it('een gereden dag blijft gereden: vóór vandaag geen gat, zoals bij een laat ziektebriefje', async () => {
    mem.planningMatrix = [{ id: 'm-48h', source_date: '2020-07-15', day_type: 'week', assignments: { 'Chauffeur A': '12', 'Chauffeur B': '11' }, raw_row: '' }];
    mem.swaps = [{ ...({} as any), id: 's-48h', shiftId: 'sh-48h', requesterId: '3', targetDriverId: '5', status: 'approved', reason: 'Ruil', createdAt: '2020-07-01T08:00:00Z', decidedAt: '2020-07-02T08:00:00Z', shiftDate: '2020-07-15', shiftLine: '12', swapType: 'overname' }];
    const res = await api('GET', '/api/coverage-gaps?from=2020-07-15&to=2020-07-15', { token: 'tok-planner' });
    expect(res.json.days[0]).toMatchObject({ covered: 2, missing: [] });
    expect(res.json.days[0].uitval).toBeUndefined();
  });
});

// De dekking stopt op de grens van de planning (24-11, akkoord Jarno): de
// laatste matrixdag met minstens één dienst (api/_lib/planningGrens.ts). Zoals
// in productie: matrixrijen tot eind februari, maar na 4 januari staat er in
// geen cel iets. Vroeger was daar elke verwachte dienst een gat.
describe('dekking: geen dagen na de grens van de planning (24-11)', () => {
  const dagen = (van: string, tot: string) => {
    const uit: string[] = [];
    for (let d = new Date(`${van}T00:00:00Z`); d.toISOString().slice(0, 10) <= tot; d.setUTCDate(d.getUTCDate() + 1)) uit.push(d.toISOString().slice(0, 10));
    return uit;
  };
  const GRENS = '2031-01-04';
  let spionnen: Array<{ mockRestore: () => void }> = [];
  beforeEach(() => {
    mem.coverageExpectations = { week: ['12', '11'] } as any;
    // SCH is een code-dienst (schoolrit): geen planningrijen, wel een dienst.
    mem.planningCodes = [{ id: 'pc-sch', code: 'SCH', description: 'Schoolrit', category: 'service' }] as any;
    mem.planningMatrix = dagen('2030-12-30', '2031-02-28').map((d) => ({
      id: `g-${d}`,
      source_date: d,
      day_type: 'week',
      // Tot 3/1 diensten met uren, op 4/1 alleen de schoolrit, daarna niets.
      assignments: d <= '2031-01-03' ? { 'Chauffeur A': '12' } : d === GRENS ? { 'Chauffeur B': 'SCH' } : {},
      raw_row: '',
    }));
    // De opgebouwde planning: alleen de diensten met uren (tot 3/1).
    mem.planning = dagen('2030-12-30', '2031-01-03').map((d) => ({ id: `sh-${d}`, driverId: '3', date: d, line: '12', startTime: '08:00', endTime: '16:00' }));
    // Ziek op 2/1 en 3/1; op 3/1 nam Chauffeur B dienst 12 over (opgevangen).
    mem.leave = [{ id: 'l-g', userId: '3', startDate: '2031-01-02', endDate: '2031-01-03', type: 'ziekte', status: 'approved', comment: '', createdAt: '2030-12-20T06:00:00Z', decidedAt: '2030-12-20T06:00:00Z' }];
    mem.swaps = [{
      id: 's-g', shiftId: 'sh-2031-01-03', requesterId: '3', targetDriverId: '4', status: 'approved', reason: 'Ziekte',
      createdAt: '2030-12-21T08:00:00Z', decidedAt: '2030-12-21T09:00:00Z', shiftDate: '2031-01-03', shiftLine: '12', swapType: 'overname',
    }] as any;
  });
  afterEach(() => { spionnen.forEach((s) => s.mockRestore()); spionnen = []; });
  const storage = () => import('../../api/_lib/storage.js');
  /** De uitkomst zoals op de basis (27dc6d40): zonder grens kapte niets af. */
  const zoalsVroeger = async (van: string, tot: string) => {
    const s = vi.spyOn(await storage(), 'getPlanningMatrixGrenzen').mockResolvedValueOnce({ eerste: null, laatste: null });
    const res = await api('GET', `/api/coverage-gaps?from=${van}&to=${tot}`, { token: 'tok-planner' });
    s.mockRestore();
    return res.json.days as any[];
  };

  it('januari: dagen tot en met de grens, precies zoals vroeger, en planningTot noemt de grens', async () => {
    const vroeger = await zoalsVroeger('2031-01-01', '2031-01-31');
    // Vroeger: elke dag van januari, ook de lege, met elke dienst open.
    expect(vroeger.map((d) => d.date)).toEqual(dagen('2031-01-01', '2031-01-31'));
    expect(vroeger.find((d) => d.date === '2031-01-20')).toMatchObject({ missing: ['12', '11'] });

    const spion = vi.spyOn(await storage(), 'getPlanningMatrixGrenzen');
    spionnen.push(spion);
    const res = await api('GET', '/api/coverage-gaps?from=2031-01-01&to=2031-01-31', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ from: '2031-01-01', to: '2031-01-31', planningTot: GRENS });
    expect(res.json.days.map((d: any) => d.date)).toEqual(['2031-01-01', '2031-01-02', '2031-01-03', GRENS]);
    // Dagen tot en met de grens: identiek, ook uitval, opgevangen en de dag met alleen een code-dienst.
    expect(res.json.days).toEqual(vroeger.filter((d) => d.date <= GRENS));
    const per = Object.fromEntries(res.json.days.map((d: any) => [d.date, d]));
    expect(per['2031-01-02']).toMatchObject({ missing: ['12', '11'], uitval: { 12: { name: 'Chauffeur A', reason: 'ziek' } } });
    expect(per['2031-01-03']).toMatchObject({ missing: ['11'], opgevangen: { 12: { name: 'Chauffeur A', reason: 'ziek', door: 'Chauffeur B' } } });
    // Kost: één lezing van de grens per oproep.
    expect(spion).toHaveBeenCalledTimes(1);
  });

  it('een maand helemaal na de grens heeft geen dagen, wel de grens', async () => {
    const res = await api('GET', '/api/coverage-gaps?from=2031-02-01&to=2031-02-28', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ from: '2031-02-01', to: '2031-02-28', days: [], planningTot: GRENS });
  });

  it('een venster dat vóór de grens eindigt: zoals vroeger, met de grens erbij', async () => {
    const vroeger = await zoalsVroeger('2030-12-30', '2031-01-02');
    const res = await api('GET', '/api/coverage-gaps?from=2030-12-30&to=2031-01-02', { token: 'tok-planner' });
    expect(res.json.days).toEqual(vroeger);
    expect(res.json.planningTot).toBe(GRENS);
  });

  it('geen grens: zoals vroeger, planningTot null', async () => {
    const vroeger = await zoalsVroeger('2031-01-01', '2031-01-31');
    spionnen.push(vi.spyOn(await storage(), 'getPlanningMatrixGrenzen').mockResolvedValueOnce({ eerste: null, laatste: null }));
    const res = await api('GET', '/api/coverage-gaps?from=2031-01-01&to=2031-01-31', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    expect(res.json.days).toEqual(vroeger);
    expect(res.json.planningTot).toBeNull();
  });

  it('planning gewist (de grens is niet te vertrouwen): de laatste matrixrij, dus zoals vroeger', async () => {
    mem.planning = [];
    const vroeger = await zoalsVroeger('2031-01-01', '2031-01-31');
    const res = await api('GET', '/api/coverage-gaps?from=2031-01-01&to=2031-01-31', { token: 'tok-planner' });
    expect(res.json.days).toEqual(vroeger);
    expect(res.json.planningTot).toBe('2031-02-28');
  });

  it('een grens die gooit: zoals vroeger met een waarschuwing, nooit een 500', async () => {
    const vroeger = await zoalsVroeger('2031-01-01', '2031-01-31');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    spionnen.push(warn);
    spionnen.push(vi.spyOn(await storage(), 'getPlanningMatrixGrenzen').mockRejectedValue(new Error('planning_matrix_rows: connection failure')));
    const res = await api('GET', '/api/coverage-gaps?from=2031-01-01&to=2031-01-31', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    expect(res.json.days).toEqual(vroeger);
    expect(res.json.planningTot).toBeNull();
    expect(warn.mock.calls.some((c) => String(c[0]).includes('[dekking] grens van de planning niet gelezen'))).toBe(true);
    // De verwachtingscheck valt evenmin om.
    const check = await api('GET', '/api/coverage-expectation-check?from=2031-02-01&to=2031-02-28', { token: 'tok-planner' });
    expect(check.status).toBe(200);
    expect(check.json.dagen).toBe(28);
  });

  it('de verwachtingscheck kapt mee: na de grens is geen verwachte dienst "nooit gereden"', async () => {
    const feb = await api('GET', '/api/coverage-expectation-check?from=2031-02-01&to=2031-02-28', { token: 'tok-planner' });
    expect(feb.status).toBe(200);
    expect(feb.json).toEqual({ from: '2031-02-01', to: '2031-02-28', dagen: 0, afwijkingen: [] });
    // Januari: alleen de dagen tot en met de grens tellen (vier), dienst 11 rijdt er nooit.
    const jan = await api('GET', '/api/coverage-expectation-check?from=2031-01-01&to=2031-01-31', { token: 'tok-planner' });
    expect(jan.json).toMatchObject({ dagen: 4, afwijkingen: [{ dayType: 'week', dagen: 4, nooitGereden: ['11'] }] });
    // Zonder grens was februari 28 dagen lang een structurele afwijking.
    spionnen.push(vi.spyOn(await storage(), 'getPlanningMatrixGrenzen').mockResolvedValueOnce({ eerste: null, laatste: null }));
    const vroeger = await api('GET', '/api/coverage-expectation-check?from=2031-02-01&to=2031-02-28', { token: 'tok-planner' });
    expect(vroeger.json).toMatchObject({ dagen: 28, afwijkingen: [{ dayType: 'week', dagen: 28, nooitGereden: ['12', '11'] }] });
  });

  it('de gedeelde berekening (ochtendmail, rapport) kapt op dezelfde grens', async () => {
    const { berekenDekkingsGaten } = await import('../../api/_lib/dekkingsGaten.js');
    const gaten = await berekenDekkingsGaten('2031-01-01', '2031-01-07');
    expect(gaten.map((d) => d.date)).toEqual(['2031-01-01', '2031-01-02', '2031-01-03', GRENS]);
  });
});

// Wie rijdt een dienst echt? Wat er in de Excel staat, met de doorgevoerde
// ruilen en de afwezigheden erover, en dat pas vanaf vandaag.
describe('dekking: wie een dienst echt rijdt (22-12)', () => {
  const GISTEREN = '2030-07-14';
  const DAG = '2030-07-15';
  const MORGEN = '2030-07-16';
  let usersVoor: typeof mem.users;
  let spionnen: Array<{ mockRestore: () => void }> = [];
  const rij = (source_date: string, assignments: unknown) => ({ id: `w-${source_date}`, source_date, day_type: 'week', assignments, raw_row: '' }) as (typeof mem.planningMatrix)[number];
  const afwezig = (userId: string, type = 'ziekte', startDate = DAG, endDate = startDate) => ({
    id: `a-${userId}-${type}`, userId, startDate, endDate, type, status: 'approved', comment: '', createdAt: '2030-07-01T08:00:00Z', decidedAt: '2030-07-01T08:00:00Z',
  }) as (typeof mem.leave)[number];
  const overname = (velden: Record<string, unknown> = {}) => ({
    id: 's-w', shiftId: 'sh-w', requesterId: '3', targetDriverId: '4', status: 'approved', reason: 'Ruil', swapType: 'overname',
    createdAt: '2030-07-01T08:00:00Z', decidedAt: '2030-07-02T08:00:00Z', shiftDate: DAG, shiftLine: '12', ...velden,
  }) as (typeof mem.swaps)[number];
  const account = (id: string, name: string, role: string, isActive = true) => ({ id, name, email: `${id}@vhb.be`, role, isActive }) as (typeof mem.users)[number];
  const vraag = async (van = DAG, tot = van) => {
    const res = await api('GET', `/api/coverage-gaps?from=${van}&to=${tot}`, { token: 'tok-planner' });
    expect(res.status).toBe(200);
    return res.json as { days: any[]; planningTot: string | null };
  };
  const dag = async () => (await vraag()).days[0];
  beforeEach(() => {
    usersVoor = mem.users;
    spionnen = [];
    mem.coverageExpectations = { week: ['12', '11'] } as any;
    mem.planningMatrix = [rij(DAG, { 'Chauffeur A': '12', 'Chauffeur B': '11' })];
    // Geen opgebouwde planning: de grens is de laatste matrixrij.
    mem.planning = [];
    mem.leave = [];
    mem.swaps = [];
  });
  afterEach(() => { mem.users = usersVoor; spionnen.forEach((s) => s.mockRestore()); });

  it('vandaag is de dag in België: om 00.30 uur is de dag van gisteren gereden en telt een ziekte alleen nog voor vandaag', async () => {
    vi.setSystemTime(new Date('2030-07-14T22:30:00Z')); // In UTC is het nog 14 juli.
    const cellen = { 'Chauffeur A': '12', 'Chauffeur B': '11' };
    mem.planningMatrix = [rij(GISTEREN, cellen), rij(DAG, cellen)];
    mem.leave = [afwezig('3', 'ziekte', GISTEREN, DAG)];
    const [gisteren, vandaag] = (await vraag(GISTEREN, DAG)).days;
    expect(gisteren).toMatchObject({ date: GISTEREN, covered: 2, missing: [] });
    expect(vandaag).toMatchObject({ date: DAG, covered: 1, missing: ['12'], uitval: { '12': { name: 'Chauffeur A', reason: 'ziek' } } });
    // Een collega nam de dienst op allebei de dagen over: alleen vandaag staat hij nog als opgevangen.
    mem.swaps = [overname({ id: 's-g', shiftDate: GISTEREN }), overname()];
    const [gisterenNa, vandaagNa] = (await vraag(GISTEREN, DAG)).days;
    expect(gisterenNa).toMatchObject({ covered: 2, missing: [] });
    expect(gisterenNa.opgevangen).toBeUndefined();
    expect(vandaagNa).toMatchObject({ covered: 2, missing: [], opgevangen: { '12': { name: 'Chauffeur A', reason: 'ziek', door: 'Chauffeur B' } } });
  });

  it('alleen een goedgekeurde of voltooide ruil met een ontvanger verandert wie de dienst rijdt', async () => {
    mem.leave = [afwezig('3')];
    const rijder = async (velden: Record<string, unknown>) => {
      mem.swaps = [overname(velden)];
      const { missing, opgevangen } = await dag();
      return missing.includes('12') ? 'niemand' : opgevangen?.['12']?.door;
    };
    for (const status of ['approved', 'completed']) expect(await rijder({ status }), status).toBe('Chauffeur B');
    for (const status of ['pending', 'accepted', 'rejected', 'cancelled']) expect(await rijder({ status }), status).toBe('niemand');
    expect(await rijder({ targetDriverId: undefined })).toBe('niemand');
  });

  it('de terugdienst van een ruil gaat naar de aanvrager, bij een overname telt een ingevulde terugdienst niet', async () => {
    mem.planningMatrix = [rij(DAG, { 'Chauffeur A': '12' }), rij(MORGEN, { 'Chauffeur B': '11' })];
    mem.leave = [afwezig('3', 'ziekte', MORGEN)];
    const morgen = async (swapType: string) => {
      mem.swaps = [overname({ swapType, returnDate: MORGEN, returnCode: '11' })];
      return (await vraag(DAG, MORGEN)).days[1];
    };
    expect(await morgen('ruil')).toMatchObject({ covered: 0, missing: ['12', '11'], uitval: { '11': { name: 'Chauffeur A', reason: 'ziek' } } });
    const bijOvername = await morgen('overname');
    expect(bijOvername).toMatchObject({ covered: 1, missing: ['12'] });
    expect(bijOvername.uitval).toBeUndefined();
  });

  it('een naam in de Excel hoort bij de actieve chauffeur, in elke volgorde en ook als een planner of een oud account zo heet', async () => {
    mem.leave = [afwezig('3')];
    mem.users = [...usersVoor, account('6', 'Chauffeur A', 'planner'), account('7', 'Chauffeur A', 'chauffeur', false)];
    expect(await dag()).toMatchObject({ missing: ['12'], uitval: { '12': { name: 'Chauffeur A', reason: 'ziek' } } });
    // Drie woorden, met de voornaam achteraan.
    mem.users = usersVoor.map((u) => (String(u.id) === '3' ? { ...u, name: 'Test Van Dienst' } : u));
    mem.planningMatrix = [rij(DAG, { 'Van Dienst Test': '12', 'Chauffeur B': '11' })];
    expect(await dag()).toMatchObject({ missing: ['12'], uitval: { '12': { name: 'Test Van Dienst', reason: 'ziek' } } });
    mem.swaps = [overname()];
    expect(await dag()).toMatchObject({ missing: [], opgevangen: { '12': { name: 'Test Van Dienst', reason: 'ziek', door: 'Chauffeur B' } } });
  });

  it('hoofdletters en spaties in een code maken geen verschil tussen de ruil, de Excel en de lijst', async () => {
    mem.coverageExpectations = { week: ['SCH'] } as any;
    mem.planningMatrix = [rij(DAG, { 'Chauffeur A': 'sch ' })];
    mem.leave = [afwezig('3')];
    mem.swaps = [overname({ shiftLine: ' Sch' })];
    expect(await dag()).toMatchObject({ covered: 1, missing: [], opgevangen: { sch: { name: 'Chauffeur A', reason: 'ziek', door: 'Chauffeur B' } } });
  });

  it('de reden staat bij een open en bij een opgevangen dienst, een onbekende soort zoals ze bewaard is', async () => {
    for (const [type, reason] of [['ziekte', 'ziek'], ['betaald_verlof', 'verlof'], ['klein_verlet', 'klein verlet'], ['opleiding', 'opleiding']]) {
      mem.leave = [afwezig('3', type)];
      mem.swaps = [];
      expect((await dag()).uitval, type).toEqual({ '12': { name: 'Chauffeur A', reason } });
      mem.swaps = [overname()];
      expect((await dag()).opgevangen, type).toEqual({ '12': { name: 'Chauffeur A', reason, door: 'Chauffeur B' } });
    }
  });

  it('iemand van de planning kan een dienst opvangen, en uit dienst gaat voor op afwezig', async () => {
    mem.users = [...usersVoor, account('5', 'Oud Account', 'chauffeur', false)];
    mem.leave = [afwezig('3'), afwezig('5')];
    mem.swaps = [overname({ targetDriverId: '2' })];
    expect((await dag()).opgevangen).toEqual({ '12': { name: 'Chauffeur A', reason: 'ziek', door: 'Pieter Planner' } });
    mem.swaps = [overname({ targetDriverId: '5' })];
    expect((await dag()).uitval).toEqual({ '12': { name: 'Oud Account', reason: 'uit dienst' } });
  });

  it('een dienst die ook bij een aanwezige collega staat is niet open, en een rij in lijstvorm vult niets in', async () => {
    mem.leave = [afwezig('3')];
    mem.planningMatrix = [rij(DAG, { 'Chauffeur A': '12', 'Chauffeur B': '12' })];
    const dubbel = await dag();
    expect(dubbel).toMatchObject({ covered: 1, missing: ['11'] });
    expect(dubbel.uitval).toBeUndefined();
    mem.planningMatrix = [rij(DAG, ['12', '11'])];
    expect(await dag()).toMatchObject({ covered: 0, missing: ['12', '11'] });
  });

  it('leest elke bron één keer, alleen wat de periode raakt, en zet de dagen op datum', async () => {
    mem.planningMatrix = [rij(MORGEN, { 'Chauffeur A': '12' }), rij(DAG, { 'Chauffeur B': '11' }), rij(GISTEREN, {})];
    await vraag(DAG, MORGEN); // Ook de aanmelding leest de accounts, hierna komen die uit de cache.
    const opslag = (await import('../../api/_lib/storage.js')) as any;
    const bronnen = ['getCoverageExpectations', 'getPlanningMatrixRows', 'getUsersData', 'getLeaveData', 'getSwapsData', 'getPlanningMatrixGrenzen', 'getDagtypeKalender', 'laadDekkingCodeKoppeling'];
    const lezingen = bronnen.map((bron) => vi.spyOn(opslag, bron));
    spionnen.push(...lezingen);
    mem.matrixMaandFilters = [];
    mem.leaveFilters = [];
    expect((await vraag(DAG, MORGEN)).days.map((d) => [d.date, d.missing])).toEqual([[DAG, ['12']], [MORGEN, ['11']]]);
    expect(bronnen.map((bron, i) => [bron, lezingen[i].mock.calls.length])).toEqual(bronnen.map((bron) => [bron, 1]));
    expect(mem.matrixMaandFilters).toEqual([`${DAG}..${MORGEN}`]);
    expect(mem.leaveFilters).toEqual([{ endOnOrAfter: DAG }]);
  });

  it('een grens die geen dag is kapt niets af en staat niet in het antwoord', async () => {
    spionnen.push(vi.spyOn(await import('../../api/_lib/storage.js'), 'getPlanningMatrixGrenzen').mockResolvedValueOnce({ eerste: null, laatste: '2030-02-30' }));
    expect(await vraag()).toMatchObject({ days: [{ date: DAG, covered: 2 }], planningTot: null });
  });
});

// Het lijstenvoorstel stopt op dezelfde grens (26-11, akkoord Jarno): de lege
// rijen na de laatste dag met een dienst telden als dagen van hun dag-type en
// verdunden de helft, zodat een dienst die elke dag tot de grens rijdt eruit
// viel. Zoals in productie: matrixrijen tot eind februari, maar na 10 januari
// staat er in geen cel iets.
describe('lijstenvoorstel: alleen de dagen tot de grens van de planning (26-11)', () => {
  const dagen = (van: string, tot: string) => {
    const uit: string[] = [];
    for (let d = new Date(`${van}T00:00:00Z`); d.toISOString().slice(0, 10) <= tot; d.setUTCDate(d.getUTCDate() + 1)) uit.push(d.toISOString().slice(0, 10));
    return uit;
  };
  const GRENS = '2031-01-10';
  let spionnen: Array<{ mockRestore: () => void }> = [];
  beforeEach(() => {
    mem.coverageExpectations = {} as any;
    mem.planningCodes = [];
    mem.planningMatrix = dagen('2031-01-01', '2031-02-28').map((d) => ({
      id: `vg-${d}`,
      source_date: d,
      day_type: 'week',
      // Dienst 2101 rijdt elke dag tot en met de grens, 2102 alleen de eerste drie dagen, daarna niets.
      assignments: d > GRENS ? {} : d <= '2031-01-03' ? { 'Chauffeur A': '2101', 'Chauffeur B': '2102' } : { 'Chauffeur A': '2101' },
      raw_row: '',
    }));
    // De opgebouwde planning volgt de matrix: diensten met uren tot en met de grens.
    mem.planning = dagen('2031-01-01', GRENS).map((d) => ({ id: `vg-sh-${d}`, driverId: '3', date: d, line: '2101', startTime: '06:00', endTime: '14:00' }));
    mem.leave = [];
    mem.swaps = [];
  });
  afterEach(() => { spionnen.forEach((s) => s.mockRestore()); spionnen = []; });
  const storage = () => import('../../api/_lib/storage.js');
  const voorstel = async (van: string, tot: string) => {
    const res = await api('GET', `/api/coverage-expectations/voorstel?from=${van}&to=${tot}`, { token: 'tok-planner' });
    expect(res.status).toBe(200);
    return res.json;
  };
  /** Het voorstel zoals op de basis (f1cb7b9c): zonder grens kapte niets af. */
  const zoalsVroeger = async (van: string, tot: string) => {
    const s = vi.spyOn(await storage(), 'getPlanningMatrixGrenzen').mockResolvedValueOnce({ eerste: null, laatste: null });
    try {
      return await voorstel(van, tot);
    } finally {
      s.mockRestore();
    }
  };

  it('een grens midden in de periode: dagen = de rijen tot de grens, en een dienst die elke dag tot de grens rijdt blijft in het voorstel', async () => {
    // Vroeger: 31 dagen van het type week, 2101 reed er 10 en viel onder de helft (16).
    expect(await zoalsVroeger('2031-01-01', '2031-01-31')).toEqual({ from: '2031-01-01', to: '2031-01-31', dagen: 31, voorstellen: [] });

    const spion = vi.spyOn(await storage(), 'getPlanningMatrixGrenzen');
    spionnen.push(spion);
    expect(await voorstel('2031-01-01', '2031-01-31')).toEqual({
      from: '2031-01-01',
      to: '2031-01-31',
      dagen: 10,
      // 2102 reed 3 van de 10 dagen: onder de helft, zoals vroeger.
      voorstellen: [{ dayType: 'week', dagen: 10, codes: [{ code: '2101', dagen: 10 }] }],
    });
    // Kost: één lezing van de grens per oproep.
    expect(spion).toHaveBeenCalledTimes(1);
  });

  it('voor de dagen tot de grens: precies zoals vroeger', async () => {
    for (const [van, tot] of [['2031-01-01', GRENS], ['2031-01-01', '2031-01-04'], ['2031-01-02', '2031-01-03']]) {
      expect(await voorstel(van, tot), `${van} t/m ${tot}`).toEqual(await zoalsVroeger(van, tot));
    }
    // Tot en met 04/01 rijden 2101 en 2102 op vier en drie van de vier dagen.
    expect((await voorstel('2031-01-01', '2031-01-04')).voorstellen).toEqual([
      { dayType: 'week', dagen: 4, codes: [{ code: '2101', dagen: 4 }, { code: '2102', dagen: 3 }] },
    ]);
  });

  it('een periode helemaal na de grens: geen dagen en geen voorstel', async () => {
    expect(await voorstel('2031-02-01', '2031-02-28')).toEqual({ from: '2031-02-01', to: '2031-02-28', dagen: 0, voorstellen: [] });
    // Vroeger telden de 28 lege rijen als dagen, ook zonder voorstel (er rijdt niets).
    expect(await zoalsVroeger('2031-02-01', '2031-02-28')).toEqual({ from: '2031-02-01', to: '2031-02-28', dagen: 28, voorstellen: [] });
  });

  it('geen grens: zoals vroeger', async () => {
    spionnen.push(vi.spyOn(await storage(), 'getPlanningMatrixGrenzen').mockResolvedValueOnce({ eerste: null, laatste: null }));
    expect(await voorstel('2031-01-01', '2031-01-31')).toEqual({ from: '2031-01-01', to: '2031-01-31', dagen: 31, voorstellen: [] });
  });

  it('planning gewist (de grens is niet te vertrouwen): de laatste matrixrij, dus zoals vroeger', async () => {
    const vroeger = await zoalsVroeger('2031-01-01', '2031-01-31');
    mem.planning = [];
    expect(await voorstel('2031-01-01', '2031-01-31')).toEqual(vroeger);
  });

  it('een grens die gooit: zoals vroeger met een waarschuwing, nooit een 500', async () => {
    const vroeger = await zoalsVroeger('2031-01-01', '2031-01-31');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    spionnen.push(warn);
    spionnen.push(vi.spyOn(await storage(), 'getPlanningMatrixGrenzen').mockRejectedValue(new Error('planning_matrix_rows: connection failure')));
    // `voorstel` eist zelf status 200.
    expect(await voorstel('2031-01-01', '2031-01-31')).toEqual(vroeger);
    expect(warn.mock.calls.some((c) => String(c[0]).includes('[dekking] grens van de planning niet gelezen'))).toBe(true);
  });

  it('voorstel en verwachtingscheck tellen dezelfde dagen (één grens)', async () => {
    for (const [van, tot] of [['2031-01-01', '2031-01-31'], ['2031-02-01', '2031-02-28'], ['2031-01-01', '2031-01-04']]) {
      const check = await api('GET', `/api/coverage-expectation-check?from=${van}&to=${tot}`, { token: 'tok-planner' });
      expect(check.status).toBe(200);
      expect((await voorstel(van, tot)).dagen, `${van} t/m ${tot}`).toBe(check.json.dagen);
    }
  });

  it('wat het weghaalt: valt de grens te vroeg (een nieuw dienstnummer zonder uren), dan telt die periode niet meer mee', async () => {
    // Bekende grens van #841: een dienst zonder geldige uren krijgt geen
    // planningrijen en verlegt de grens dus niet.
    mem.planningMatrix = mem.planningMatrix.map((r: any) => (r.source_date >= '2031-02-01' ? { ...r, assignments: { 'Chauffeur B': '2201' } } : r));
    // Eerst: de grens blijft 10/01, anders bewijst de rest niets.
    expect((await (await storage()).getPlanningMatrixGrenzen()).laatste).toBe(GRENS);
    // Vroeger stelde februari dienst 2201 voor, nu telt februari niet.
    expect(await zoalsVroeger('2031-02-01', '2031-02-28')).toEqual({
      from: '2031-02-01', to: '2031-02-28', dagen: 28, voorstellen: [{ dayType: 'week', dagen: 28, codes: [{ code: '2201', dagen: 28 }] }],
    });
    expect(await voorstel('2031-02-01', '2031-02-28')).toEqual({ from: '2031-02-01', to: '2031-02-28', dagen: 0, voorstellen: [] });
  });
});

it('het lijstenvoorstel volgt het eigen weekpatroon en laat een lege weekdag buiten de telling', async () => {
  mem.coverageExpectations = { __weekdagen__: ['', 'pendel', '', 'kort', '', '', ''] };
  mem.dagtypeKalender = [];
  mem.dagtypeCodeKoppeling = {};
  mem.planning = [];
  // Twee weken zonder dagtype in de import. Dinsdag heeft bewust geen lijst.
  mem.planningMatrix = [
    ['2030-09-02', '8101'], ['2030-09-03', '8202'], ['2030-09-04', '8303'],
    ['2030-09-09', '8101'], ['2030-09-10', '8202'], ['2030-09-11', '8304'],
  ].map(([datum, code]) => ({
    id: datum, source_date: datum, day_type: '', assignments: { 'Chauffeur A': code }, raw_row: '',
  }));

  const res = await api('GET', '/api/coverage-expectations/voorstel?from=2030-09-02&to=2030-09-11', { token: 'tok-planner' });
  expect(res.status).toBe(200);
  expect(res.json).toEqual({
    from: '2030-09-02', to: '2030-09-11', dagen: 6,
    voorstellen: [
      { dayType: 'kort', dagen: 2, codes: [{ code: '8303', dagen: 1 }, { code: '8304', dagen: 1 }] },
      { dayType: 'pendel', dagen: 2, codes: [{ code: '8101', dagen: 2 }] },
    ],
  });
});
