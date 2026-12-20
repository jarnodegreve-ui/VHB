import { describe, it, expect } from 'vitest';
import { legRuilenOverMaandbeeld, type OverlayCellen, type OverlayRuil } from '../api/_lib/ruilOverlay.js';
import { HANDMATIGE_WISSEL_PREFIX } from '../api/_lib/helpers.js';

/**
 * Ruil-overlay op het maandbeeld. De kern (bevinding Jarno 12-09): een ruil
 * die de planner ook al in de Excel verwerkte, verloor bij de eerstvolgende
 * import zijn aanduiding "geruild met X", omdat de overlay alleen wisselde
 * als de gever de dienst nog toonde. Nu wordt zo'n cel alleen gemarkeerd.
 */
const cel = (code: string) => ({ code, kind: 'service', label: `Dienst ${code}`, segments: ['06:00-14:00'] });
/** Een vrije dag zoals de matrix hem levert: soort 'absence', geen segmenten.
 *  (Stond eerder als `vrij()` in de fixtures, dus met soort 'service' —
 *  dat maakte "heeft deze chauffeur die dag een dienst?" onmeetbaar.) */
const vrij = (code = 'vrij') => ({ code, kind: 'absence', label: 'Geen dienst', segments: [] as string[] });
const namen: Record<string, string> = { A: 'An', B: 'Bert', C: 'Cis' };
const opties = (dates: string[]) => ({
  dates,
  chauffeurIds: new Set(Object.keys(namen)),
  naamVanId: (id: string) => namen[id] ?? '',
});
const ruil = (extra: Partial<OverlayRuil>): OverlayRuil => ({
  id: 'sw1', requesterId: 'A', targetDriverId: 'B', status: 'approved', decidedAt: '2026-09-01T10:00:00Z',
  shiftDate: '2026-09-15', shiftLine: '2101', swapType: 'overname', ...extra,
});

describe('legRuilenOverMaandbeeld', () => {
  it('wisselt de cellen als de Excel de ruil nog niet kent (bestaand gedrag)', () => {
    const cells: OverlayCellen = { A: { '2026-09-15': cel('2101') }, B: { '2026-09-15': vrij() } };
    const uit = legRuilenOverMaandbeeld(cells, [ruil({})], opties(['2026-09-15']));
    expect(uit).toEqual({ gewisseld: 1, gemarkeerd: 0, overgeslagen: 0, buitenBord: 0 });
    expect(cells.B['2026-09-15']).toMatchObject({ code: '2101', swapId: 'sw1', swapFrom: 'An', swapManual: false });
    expect(cells.A['2026-09-15']).toMatchObject({ code: 'vrij' });
  });

  it('markeert alleen als de planner de ruil al in de Excel verwerkte: de aanduiding blijft', () => {
    // De Excel zet 2101 al op Bert; An staat op vrij.
    const cells: OverlayCellen = { A: { '2026-09-15': vrij() }, B: { '2026-09-15': cel('2101') } };
    const uit = legRuilenOverMaandbeeld(cells, [ruil({})], opties(['2026-09-15']));
    expect(uit).toEqual({ gewisseld: 0, gemarkeerd: 1, overgeslagen: 0, buitenBord: 0 });
    expect(cells.B['2026-09-15']).toMatchObject({ code: '2101', swapId: 'sw1', swapFrom: 'An' });
    // De dienst blijft staan waar hij staat (geen dubbel doorvoeren), maar de
    // vrije dag van de gever draagt nu wél het weg-merk (Jarno 17-09).
    expect(cells.A['2026-09-15']).toMatchObject({ code: 'vrij', swapId: 'sw1', swapAway: true, swapTo: 'Bert' });
  });

  it('doet niets als niemand de dienst (meer) heeft', () => {
    const cells: OverlayCellen = { A: { '2026-09-15': vrij() }, B: { '2026-09-15': vrij() } };
    const kopie = structuredClone(cells);
    const uit = legRuilenOverMaandbeeld(cells, [ruil({})], opties(['2026-09-15']));
    expect(uit).toEqual({ gewisseld: 0, gemarkeerd: 0, overgeslagen: 1, buitenBord: 0 });
    expect(cells).toEqual(kopie);
  });

  it('een gever wiens collega op TA stond wordt vrij, niet TA (Jarno 14-09)', () => {
    const ta = { code: 'TA', kind: 'absence', label: 'Toegestane afwezigheid', segments: [] };
    const cells: OverlayCellen = { A: { '2026-09-15': cel('2101') }, B: { '2026-09-15': ta } };
    const uit = legRuilenOverMaandbeeld(cells, [ruil({})], opties(['2026-09-15']));
    expect(uit).toEqual({ gewisseld: 1, gemarkeerd: 0, overgeslagen: 0, buitenBord: 0 });
    expect(cells.B['2026-09-15']).toMatchObject({ code: '2101', swapFrom: 'An' });
    expect(cells.A['2026-09-15']).toMatchObject({ code: 'vrij', kind: 'absence', label: 'Geen dienst', swapAway: true, swapTo: 'Bert' });
  });

  it('gebruikt de meegegeven vrij-cel (label uit de planningscodes)', () => {
    const cells: OverlayCellen = { A: { '2026-09-15': cel('2101') }, B: { '2026-09-15': { code: 'bv', kind: 'leave', label: 'Betaald verlof', segments: [] } } };
    const vrijCel = { code: 'vrij', kind: 'absence', label: 'Vrije dag', segments: [] };
    legRuilenOverMaandbeeld(cells, [ruil({})], { ...opties(['2026-09-15']), vrijCel });
    expect(cells.A['2026-09-15']).toMatchObject({ ...vrijCel, swapAway: true });
    // De ontvanger draagt zijn code niet mee: geen 'bv' bij An.
    expect(cells.B['2026-09-15'].code).toBe('2101');
  });

  it('een gever zonder cel bij de ontvanger komt vrij te staan, gemerkt (Jarno 17-09)', () => {
    // Stond hier eerder leeg; aan een lege cel was niet te zien dat deze
    // chauffeur die dag een dienst wegruilde.
    const cells: OverlayCellen = { A: { '2026-09-15': cel('2101') }, B: {} };
    legRuilenOverMaandbeeld(cells, [ruil({})], opties(['2026-09-15']));
    expect(cells.A['2026-09-15']).toMatchObject({ code: 'vrij', swapAway: true, swapTo: 'Bert' });
    expect(cells.B['2026-09-15']).toMatchObject({ code: '2101' });
  });

  it('merkt bij een 1-op-1-ruil op verschillende dagen beide vrije kanten', () => {
    // An geeft 2101 op 15-09, Bert geeft 2202 op 18-09; de Excel kent geen van
    // beide benen, dus beide gevers komen gemerkt vrij te staan.
    const cells: OverlayCellen = {
      A: { '2026-09-15': cel('2101'), '2026-09-18': vrij() },
      B: { '2026-09-15': vrij(), '2026-09-18': cel('2202') },
    };
    legRuilenOverMaandbeeld(
      cells,
      [ruil({ swapType: 'ruil', returnDate: '2026-09-18', returnCode: '2202' })],
      opties(['2026-09-15', '2026-09-18']),
    );
    expect(cells.A['2026-09-15']).toMatchObject({ code: 'vrij', swapAway: true, swapTo: 'Bert' });
    expect(cells.B['2026-09-18']).toMatchObject({ code: 'vrij', swapAway: true, swapTo: 'An' });
    expect(cells.B['2026-09-15']).toMatchObject({ code: '2101', swapFrom: 'An' });
    expect(cells.A['2026-09-18']).toMatchObject({ code: '2202', swapFrom: 'Bert' });
  });

  it('een dienst van de gever op de terugdag wordt nooit overschreven door het weg-merk', () => {
    // De Excel verwerkte de ruil al (Bert heeft 2101), maar An rijdt die dag
    // intussen zelf een andere dienst: die blijft staan, zonder weg-merk.
    const cells: OverlayCellen = { A: { '2026-09-15': cel('3303') }, B: { '2026-09-15': cel('2101') } };
    legRuilenOverMaandbeeld(cells, [ruil({})], opties(['2026-09-15']));
    expect(cells.A['2026-09-15']).toEqual(cel('3303'));
  });

  it('1-op-1 op dezelfde dag (handmatige wissel tussen twee ingeplande chauffeurs): beide diensten wisselen van naam', () => {
    const cells: OverlayCellen = { A: { '2026-09-15': cel('2101') }, B: { '2026-09-15': cel('2202') } };
    const uit = legRuilenOverMaandbeeld(
      cells,
      [ruil({ swapType: 'ruil', returnDate: '2026-09-15', returnCode: '2202', reason: `${HANDMATIGE_WISSEL_PREFIX}Jarno, mondelinge ruil` })],
      opties(['2026-09-15']),
    );
    // Eerste been wisselt beide cellen, het tweede vindt 2202 al bij An en markeert alleen.
    expect(uit).toEqual({ gewisseld: 1, gemarkeerd: 1, overgeslagen: 0, buitenBord: 0 });
    expect(cells.B['2026-09-15']).toMatchObject({ code: '2101', swapFrom: 'An', swapManual: true });
    expect(cells.A['2026-09-15']).toMatchObject({ code: '2202', swapFrom: 'Bert', swapManual: true });
  });

  it('markeert bij een 1-op-1-ruil beide benen, elk met de juiste gever', () => {
    const cells: OverlayCellen = {
      A: { '2026-09-15': vrij(), '2026-09-18': cel('2202') },
      B: { '2026-09-15': cel('2101'), '2026-09-18': vrij() },
    };
    const uit = legRuilenOverMaandbeeld(cells, [ruil({ swapType: 'ruil', returnDate: '2026-09-18', returnCode: '2202' })], opties(['2026-09-15', '2026-09-18']));
    expect(uit).toEqual({ gewisseld: 0, gemarkeerd: 2, overgeslagen: 0, buitenBord: 0 });
    expect(cells.B['2026-09-15']).toMatchObject({ code: '2101', swapFrom: 'An' });
    expect(cells.A['2026-09-18']).toMatchObject({ code: '2202', swapFrom: 'Bert' });
  });

  it("een 'vrij'-tegenprestatie markeert alleen de aangeboden dienst", () => {
    const cells: OverlayCellen = { A: { '2026-09-15': vrij() }, B: { '2026-09-15': cel('2101') } };
    const uit = legRuilenOverMaandbeeld(cells, [ruil({ swapType: 'ruil', returnDate: '2026-09-18', returnCode: 'vrij' })], opties(['2026-09-15', '2026-09-18']));
    expect(uit).toEqual({ gewisseld: 0, gemarkeerd: 1, overgeslagen: 0, buitenBord: 0 });
  });

  it('ketting: eerste ruil al in de Excel, tweede nog niet: de laatste ontvanger draagt de dienst met de juiste gever', () => {
    // A→B zit al in de Excel (Bert heeft 2101), B→C nog niet.
    const cells: OverlayCellen = { A: { '2026-09-15': vrij() }, B: { '2026-09-15': cel('2101') }, C: { '2026-09-15': vrij() } };
    const uit = legRuilenOverMaandbeeld(cells, [
      ruil({ id: 'sw2', requesterId: 'B', targetDriverId: 'C', decidedAt: '2026-09-02T10:00:00Z' }),
      ruil({ id: 'sw1', decidedAt: '2026-09-01T10:00:00Z' }),
    ], opties(['2026-09-15']));
    expect(uit).toEqual({ gewisseld: 1, gemarkeerd: 1, overgeslagen: 0, buitenBord: 0 });
    expect(cells.C['2026-09-15']).toMatchObject({ code: '2101', swapId: 'sw2', swapFrom: 'Bert' });
    expect(cells.B['2026-09-15']).toMatchObject({ code: 'vrij' });
  });

  it('negeert ruilen die niet doorgevoerd zijn en onbekende chauffeurs', () => {
    const cells: OverlayCellen = { A: { '2026-09-15': vrij() }, B: { '2026-09-15': cel('2101') } };
    const uit = legRuilenOverMaandbeeld(cells, [
      ruil({ status: 'pending' }),
      ruil({ status: 'rejected' }),
      ruil({ status: 'cancelled' }),
      ruil({ requesterId: 'X' }),
    ], opties(['2026-09-15']));
    expect(uit).toEqual({ gewisseld: 0, gemarkeerd: 0, overgeslagen: 0, buitenBord: 0 });
    expect(cells.B['2026-09-15'].swapId).toBeUndefined();
  });

  it("telt 'completed' mee en herkent een handmatige admin-wissel", () => {
    const cells: OverlayCellen = { A: { '2026-09-15': vrij() }, B: { '2026-09-15': cel('2101') } };
    legRuilenOverMaandbeeld(cells, [ruil({ status: 'completed', reason: `${HANDMATIGE_WISSEL_PREFIX} ziek` })], opties(['2026-09-15']));
    expect(cells.B['2026-09-15']).toMatchObject({ swapId: 'sw1', swapManual: true });
  });

  it('matcht de dienstcode ongeacht hoofdletters en spaties, zoals de import', () => {
    const cells: OverlayCellen = { A: { '2026-09-15': vrij() }, B: { '2026-09-15': cel(' 2101 ') } };
    const uit = legRuilenOverMaandbeeld(cells, [ruil({ shiftLine: '2101' })], opties(['2026-09-15']));
    expect(uit.gemarkeerd).toBe(1);
  });
});

describe('maandbord na doorgeven aan een derde', () => {
  const dag = '2026-09-15';
  const morgen = '2026-09-16';
  const ab = ruil({ id: 'ab', status: 'completed' });
  const bc = ruil({ id: 'bc', requesterId: 'B', targetDriverId: 'C', decidedAt: '2026-09-02T10:00:00Z' });
  const rit = { code: 'EEK6', kind: 'service', label: 'Schoolrit', segments: [] as string[] };

  it('bewaart de eigen opdracht en beide delen van de doorgegeven dienst, ook met oude terugvelden', () => {
    const delen = { ...cel('2101'), segments: ['06:10–09:15', '14:20–17:30'] };
    const cells: OverlayCellen = { A: { [dag]: delen }, B: { [dag]: rit }, C: { [dag]: vrij() } };
    const uit = legRuilenOverMaandbeeld(cells, [bc, { ...ab, returnDate: dag, returnCode: 'EEK6' }], opties([dag]));
    expect(uit).toEqual({ gewisseld: 2, gemarkeerd: 0, overgeslagen: 0, buitenBord: 0 });
    expect(cells.A[dag]).toMatchObject({ code: 'vrij', swapId: 'ab', swapAway: true, swapTo: 'Bert', swapDone: true });
    expect(cells.B[dag]).toEqual(rit);
    expect(cells.C[dag]).toMatchObject({ ...delen, swapId: 'bc', swapFrom: 'Bert', swapDone: false });
  });

  it('B kan ook de eigen opdracht afstaan en de ontvangen dienst houden', () => {
    const cells: OverlayCellen = { A: { [dag]: cel('2101') }, B: { [dag]: rit }, C: { [dag]: vrij() } };
    legRuilenOverMaandbeeld(cells, [ab, { ...bc, shiftLine: ' eek6 ' }], opties([dag]));
    expect(cells.A[dag]).toMatchObject({ code: 'vrij', swapId: 'ab', swapTo: 'Bert' });
    expect(cells.B[dag]).toMatchObject({ code: '2101', swapId: 'ab', swapFrom: 'An', swapDone: true });
    expect(cells.C[dag]).toMatchObject({ ...rit, swapId: 'bc', swapFrom: 'Bert' });
  });

  it('een tegenprestatie op een andere datum verplaatst uitsluitend de afgesproken dienst', () => {
    const cells: OverlayCellen = {
      A: { [dag]: cel('2101'), [morgen]: vrij() }, B: { [dag]: rit, [morgen]: cel('2202') },
      C: { [dag]: vrij(), [morgen]: cel('2303') },
    };
    const wissel = { ...ab, swapType: 'ruil', returnDate: morgen, returnCode: '2202' } as const;
    legRuilenOverMaandbeeld(cells, [wissel, bc], opties([dag, morgen]));
    expect(cells.A[dag]).toMatchObject({ code: 'vrij', swapTo: 'Bert' });
    expect(cells.B[dag]).toEqual(rit);
    expect(cells.C[dag]).toMatchObject({ code: '2101', swapId: 'bc' });
    expect(cells.A[morgen]).toMatchObject({ code: '2202', swapId: 'ab', swapFrom: 'Bert' });
    expect(cells.B[morgen]).toMatchObject({ code: 'vrij', swapId: 'ab', swapTo: 'An' });
    expect(cells.C[morgen]).toEqual(cel('2303'));
  });

  it('laat bij doorgeven buiten het bord de eigen dienst van B staan', () => {
    const cells: OverlayCellen = { A: { [dag]: cel('2101') }, B: { [dag]: rit } };
    const uit = legRuilenOverMaandbeeld(cells, [ab, { ...bc, targetDriverId: 'oud' }], opties([dag]));
    expect(uit.buitenBord).toBe(1);
    expect(cells.A[dag]).toMatchObject({ code: 'vrij', swapId: 'ab' });
    expect(cells.B[dag]).toEqual(rit);
    expect(cells.oud).toBeUndefined();
  });

  it('houdt de oorspronkelijke dienst bij beide tussenpersonen van A via B en C naar D', () => {
    const cells: OverlayCellen = { A: { [dag]: cel('2101') }, B: { [dag]: rit }, C: { [dag]: cel('2303') } };
    const cd = { ...bc, id: 'cd', requesterId: 'C', targetDriverId: 'D', decidedAt: '2026-09-03T10:00:00Z' };
    const opts = opties([dag]);
    opts.chauffeurIds.add('D');
    legRuilenOverMaandbeeld(cells, [cd, bc, ab], opts);
    expect(cells.A[dag]).toMatchObject({ code: 'vrij', swapId: 'ab' });
    expect(cells.B[dag]).toEqual(rit);
    expect(cells.C[dag]).toEqual(cel('2303'));
    expect(cells.D[dag]).toMatchObject({ code: '2101', swapId: 'cd', swapFrom: 'Cis' });
  });

  it('isoleert een oude dubbele eindstand van een losse keten en van de volgende dag', () => {
    const cells: OverlayCellen = {
      A: { [dag]: cel('2101'), [morgen]: cel('2101') },
      B: { [dag]: rit, [morgen]: rit },
      C: { [dag]: vrij(), [morgen]: vrij() },
      D: { [dag]: cel('2202') }, E: { [dag]: cel('2303') }, F: { [dag]: vrij() },
    };
    const opts = opties([dag, morgen]);
    for (const id of ['D', 'E', 'F']) opts.chauffeurIds.add(id);
    const uit = legRuilenOverMaandbeeld(cells, [
      ab, // Alleen op de eerste dag blijft B dubbel ingepland.
      { ...ab, id: 'de', requesterId: 'D', targetDriverId: 'E', shiftLine: '2202' },
      { ...bc, id: 'ef', requesterId: 'E', targetDriverId: 'F', shiftLine: '2202' },
      { ...ab, id: 'ab2', shiftDate: morgen }, { ...bc, id: 'bc2', shiftDate: morgen },
    ], opts);
    expect(uit).toEqual({ gewisseld: 5, gemarkeerd: 0, overgeslagen: 0, buitenBord: 0 });
    expect(cells.A[dag]).toEqual(rit);
    expect(cells.B[dag]).toMatchObject({ code: '2101', swapId: 'ab' });
    expect(cells.D[dag]).toMatchObject({ code: 'vrij', swapId: 'de' });
    expect(cells.E[dag]).toEqual(cel('2303'));
    expect(cells.F[dag]).toMatchObject({ code: '2202', swapId: 'ef' });
    expect(cells.A[morgen]).toMatchObject({ code: 'vrij', swapId: 'ab2' });
    expect(cells.B[morgen]).toEqual(rit);
    expect(cells.C[morgen]).toMatchObject({ code: '2101', swapId: 'bc2' });
  });

  it('laat een terugdienst ook via een bezette chauffeur doorgeven', () => {
    const cells: OverlayCellen = {
      A: { [dag]: cel('2101'), [morgen]: rit }, B: { [dag]: vrij(), [morgen]: cel('2202') },
      C: { [dag]: vrij(), [morgen]: vrij() },
    };
    const terug = { ...ab, swapType: 'ruil', returnDate: morgen, returnCode: '2202' } as const;
    const ac = { ...bc, id: 'ac', shiftDate: morgen, requesterId: 'A', shiftLine: '2202' };
    legRuilenOverMaandbeeld(cells, [ac, terug], opties([morgen]));
    expect(cells.A[dag]).toEqual(cel('2101'));
    expect(cells.A[morgen]).toEqual(rit);
    expect(cells.B[morgen]).toMatchObject({ code: 'vrij', swapId: 'ab', swapTo: 'An' });
    expect(cells.C[morgen]).toMatchObject({ code: '2202', swapId: 'ac', swapFrom: 'An' });
  });

  it('behoudt de juiste ruilmerken als B twee ontvangen diensten op nummer doorgeeft', () => {
    const cells: OverlayCellen = {
      A: { [dag]: cel('2101') }, B: { [dag]: rit }, C: { [dag]: cel('2202') },
      D: { [dag]: vrij() }, E: { [dag]: vrij() },
    };
    const opts = opties([dag]);
    opts.chauffeurIds.add('D');
    opts.chauffeurIds.add('E');
    legRuilenOverMaandbeeld(cells, [
      ab, { ...bc, id: 'cb', requesterId: 'C', targetDriverId: 'B', shiftLine: '2202' },
      { ...bc, id: 'bd', targetDriverId: 'D', decidedAt: '2026-09-03T10:00:00Z' },
      { ...bc, id: 'be', targetDriverId: 'E', shiftLine: '2202', decidedAt: '2026-09-04T10:00:00Z' },
    ], opts);
    expect(cells.A[dag]).toMatchObject({ code: 'vrij', swapId: 'ab' });
    expect(cells.B[dag]).toEqual(rit);
    expect(cells.C[dag]).toMatchObject({ code: 'vrij', swapId: 'cb' });
    expect(cells.D[dag]).toMatchObject({ code: '2101', swapId: 'bd', swapFrom: 'Bert' });
    expect(cells.E[dag]).toMatchObject({ code: '2202', swapId: 'be', swapFrom: 'Bert' });
  });
});

/**
 * Alleen bij een blijvend dubbele eindstand blijft het oude gedrag van
 * 29-09 gelden. Zo verdwijnt een schoolrit niet uit historische borden.
 * Nieuwe dubbele eindstanden worden al bij import of goedkeuring geweigerd.
 */
describe('legRuilenOverMaandbeeld, doorschuiven bij een ontvanger met een dienst', () => {
  const DAG = '2026-09-15';
  const schoolrit = (code: string) => ({ code, kind: 'service', label: 'Schoolrit', segments: [] as string[] });

  it('overname naar wie al een schoolrit had: de ontvanger toont de nieuwe dienst, de schoolrit schuift naar de gever', () => {
    const cells: OverlayCellen = { A: { [DAG]: cel('14') }, B: { [DAG]: schoolrit('EEK6') } };
    const uit = legRuilenOverMaandbeeld(cells, [ruil({ shiftLine: '14' })], opties([DAG]));
    expect(uit).toEqual({ gewisseld: 1, gemarkeerd: 0, overgeslagen: 0, buitenBord: 0 });
    expect(cells.B[DAG]).toMatchObject({ code: '14', swapId: 'sw1', swapFrom: 'An' });
    // De schoolrit blijft op het bord, op naam van de gever en zonder merk.
    expect(cells.A[DAG]).toEqual(schoolrit('EEK6'));
  });

  it('de situatie uit de controle: A gaf EEK6 aan B, daarna kreeg B de 14 van C', () => {
    const cells: OverlayCellen = { A: { [DAG]: schoolrit('EEK6') }, B: { [DAG]: vrij() }, C: { [DAG]: cel('14') } };
    legRuilenOverMaandbeeld(cells, [
      ruil({ id: 'sw1', requesterId: 'A', targetDriverId: 'B', shiftLine: 'EEK6', decidedAt: '2026-09-01T10:00:00Z' }),
      ruil({ id: 'sw2', requesterId: 'C', targetDriverId: 'B', shiftLine: '14', decidedAt: '2026-09-02T10:00:00Z' }),
    ], opties([DAG]));
    expect(cells.A[DAG]).toMatchObject({ code: 'vrij', swapAway: true, swapTo: 'Bert' });
    expect(cells.B[DAG]).toMatchObject({ code: '14', swapId: 'sw2', swapFrom: 'Cis' });
    // De schoolrit draagt nog het merk van de eerste wissel (van An).
    expect(cells.C[DAG]).toMatchObject({ code: 'EEK6', swapId: 'sw1', swapFrom: 'An' });
  });

  it('1-op-1 op dezelfde dag: beide diensten wisselen, elk met zijn merk', () => {
    const cells: OverlayCellen = { A: { [DAG]: cel('14') }, B: { [DAG]: schoolrit('EEK6') } };
    const uit = legRuilenOverMaandbeeld(cells, [
      ruil({ shiftLine: '14', swapType: 'ruil', returnDate: DAG, returnCode: 'EEK6' }),
    ], opties([DAG]));
    expect(uit).toEqual({ gewisseld: 1, gemarkeerd: 1, overgeslagen: 0, buitenBord: 0 });
    expect(cells.B[DAG]).toMatchObject({ code: '14', swapFrom: 'An' });
    expect(cells.A[DAG]).toMatchObject({ code: 'EEK6', swapFrom: 'Bert' });
  });

  it('teruggedraaid (geannuleerd of afgewezen): de cellen blijven zoals de matrix ze geeft', () => {
    for (const status of ['cancelled', 'rejected'] as const) {
      const cells: OverlayCellen = { A: { [DAG]: cel('14') }, B: { [DAG]: schoolrit('EEK6') } };
      const kopie = structuredClone(cells);
      const uit = legRuilenOverMaandbeeld(cells, [ruil({ shiftLine: '14', status })], opties([DAG]));
      expect(uit).toEqual({ gewisseld: 0, gemarkeerd: 0, overgeslagen: 0, buitenBord: 0 });
      expect(cells).toEqual(kopie);
    }
  });

  it('gemengd: een overname en een 1-op-1 op dezelfde dag, in beslisvolgorde', () => {
    // Eerst geeft A zijn schoolrit aan de vrije B; daarna ruilt B die rit
    // 1-op-1 tegen de 14 van C.
    const cells: OverlayCellen = { A: { [DAG]: schoolrit('EEK6') }, B: { [DAG]: vrij() }, C: { [DAG]: cel('14') } };
    legRuilenOverMaandbeeld(cells, [
      ruil({ id: 'sw2', requesterId: 'C', targetDriverId: 'B', shiftLine: '14', swapType: 'ruil', returnDate: DAG, returnCode: 'EEK6', decidedAt: '2026-09-02T10:00:00Z' }),
      ruil({ id: 'sw1', requesterId: 'A', targetDriverId: 'B', shiftLine: 'EEK6', decidedAt: '2026-09-01T10:00:00Z' }),
    ], opties([DAG]));
    expect(cells.A[DAG]).toMatchObject({ code: 'vrij', swapAway: true });
    expect(cells.B[DAG]).toMatchObject({ code: '14', swapId: 'sw2', swapFrom: 'Cis' });
    expect(cells.C[DAG]).toMatchObject({ code: 'EEK6', swapId: 'sw2', swapFrom: 'Bert' });
  });

  it('een afwezigheidscode van de ontvanger schuift nooit door: de gever wordt vrij', () => {
    const ziek = { code: 'ziek', kind: 'absence', label: 'Ziek', segments: [] as string[] };
    const cells: OverlayCellen = { A: { [DAG]: cel('14') }, B: { [DAG]: ziek } };
    legRuilenOverMaandbeeld(cells, [ruil({ shiftLine: '14' })], opties([DAG]));
    expect(cells.A[DAG]).toMatchObject({ code: 'vrij', swapAway: true, swapTo: 'Bert' });
  });
});


describe('ontvanger buiten het bord (nr. 48, 05-11)', () => {
  // De ruil naar David Dewulf: goedgekeurd terwijl hij actief was, daarna
  // uit dienst. Het bord kent hem niet meer; de rijen staan wel op hem.
  const optiesMetOud = (dates: string[]) => ({
    dates,
    chauffeurIds: new Set(['A', 'B']),
    naamVanId: (id: string) => ({ A: 'An', B: 'Bert', D: 'David Dewulf (uit dienst)' } as Record<string, string>)[id] ?? '',
  });

  it('de gever wordt vrij met het weg-merk en swapToBuitenBord; de ontvanger krijgt geen cel', () => {
    const cells: OverlayCellen = { A: { '2026-09-15': cel('2116') } };
    const uit = legRuilenOverMaandbeeld(cells, [ruil({ targetDriverId: 'D', shiftLine: '2116' })], optiesMetOud(['2026-09-15']));
    expect(uit).toEqual({ gewisseld: 0, gemarkeerd: 0, overgeslagen: 0, buitenBord: 1 });
    expect(cells.A['2026-09-15']).toMatchObject({ code: 'vrij', swapId: 'sw1', swapAway: true, swapTo: 'David Dewulf (uit dienst)', swapToBuitenBord: true, swapManual: false });
    expect(cells.D).toBeUndefined();
  });

  it('een verwijderd account: zelfde merk, lege naam (de weergave zegt "een verwijderd account")', () => {
    const cells: OverlayCellen = { A: { '2026-09-15': cel('2116') } };
    legRuilenOverMaandbeeld(cells, [ruil({ targetDriverId: 'weg', shiftLine: '2116' })], optiesMetOud(['2026-09-15']));
    expect(cells.A['2026-09-15']).toMatchObject({ code: 'vrij', swapAway: true, swapTo: '', swapToBuitenBord: true });
  });

  it('toont de gever de dienst niet (meer), dan is er niets te markeren', () => {
    const cells: OverlayCellen = { A: { '2026-09-15': vrij() } };
    const uit = legRuilenOverMaandbeeld(cells, [ruil({ targetDriverId: 'D', shiftLine: '2116' })], optiesMetOud(['2026-09-15']));
    expect(uit).toEqual({ gewisseld: 0, gemarkeerd: 0, overgeslagen: 1, buitenBord: 0 });
    expect(cells.A['2026-09-15']).toEqual(vrij());
  });

  it('1-op-1: het aangeboden been wordt gemarkeerd, het terugbeen (spiegelbeeld) blijft liggen', () => {
    const cells: OverlayCellen = { A: { '2026-09-15': cel('2116'), '2026-09-16': vrij() } };
    const uit = legRuilenOverMaandbeeld(
      cells,
      [ruil({ targetDriverId: 'D', shiftLine: '2116', swapType: 'ruil', returnDate: '2026-09-16', returnCode: '2214' })],
      optiesMetOud(['2026-09-15', '2026-09-16']),
    );
    expect(uit.buitenBord).toBe(1);
    expect(cells.A['2026-09-15']).toMatchObject({ code: 'vrij', swapToBuitenBord: true });
    expect(cells.A['2026-09-16']).toEqual(vrij());
  });

  it('gever buiten het bord: nog altijd overgeslagen (spiegelbeeld bewust niet gebouwd)', () => {
    const cells: OverlayCellen = { B: { '2026-09-15': vrij() } };
    const uit = legRuilenOverMaandbeeld(cells, [ruil({ requesterId: 'D', targetDriverId: 'B', shiftLine: '2116' })], optiesMetOud(['2026-09-15']));
    expect(uit).toEqual({ gewisseld: 0, gemarkeerd: 0, overgeslagen: 0, buitenBord: 0 });
    expect(cells.B['2026-09-15']).toEqual(vrij());
  });

  it('een afgehandelde ruil (completed) draagt swapDone, zodat het celdetail geen terugdraaiknop toont', () => {
    const cells: OverlayCellen = { A: { '2026-09-15': cel('2116') } };
    legRuilenOverMaandbeeld(cells, [ruil({ targetDriverId: 'D', shiftLine: '2116', status: 'completed' })], optiesMetOud(['2026-09-15']));
    expect(cells.A['2026-09-15']).toMatchObject({ swapToBuitenBord: true, swapDone: true });
  });
});
