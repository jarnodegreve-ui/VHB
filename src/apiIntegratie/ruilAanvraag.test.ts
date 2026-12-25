// @vitest-environment node
import { api, invalidateUsersCache, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Een nieuwe ruilaanvraag, langs POST /api/swaps: de vier controles die voor elke rol gelden,
// in deze volgorde. De terugdag heeft de juiste vorm. De tegenprestatie bestaat en is van de
// collega. Een overname kan alleen als de collega die dag vrij staat. Niemand van de twee is
// afwezig. Wat alleen voor een chauffeur geldt, wat een beslissing doet en wat er na een
// aanvraag vertrekt, staat in dienstruil.test.ts en meldingTeksten.test.ts.
//
// Dienst 12 van 8 juli en dienst 13 van 9 juli zijn van A (3), dienst 14 van 2 juli is van B (4).
// In een ruil geeft A dienst 12 en neemt A dienst 14.
const DAG = '2026-07-08';
const DAG2 = '2026-07-09';
const TERUGDAG = '2026-07-02';

const ruil = (velden: Record<string, unknown> = {}): Record<string, any> => ({
  id: 's-n', shiftId: 'sh-12', requesterId: '3', targetDriverId: '4', status: 'pending', reason: '',
  createdAt: '2026-06-15T09:00:00Z', swapType: 'ruil', returnDate: TERUGDAG, returnCode: '14', ...velden,
});
const overname = (velden: Record<string, unknown> = {}) => ruil({ swapType: 'overname', returnDate: undefined, returnCode: undefined, ...velden });
/** Een tweede aanvraag van A in dezelfde lijst, voor dienst 13 van 9 juli. */
const TWEEDE = { id: 's-m', shiftId: 'sh-13' };

const zetMatrix = (dag: string, chauffeurB: string | null) => {
  mem.planningMatrix = mem.planningMatrix.map((rij) => (rij.source_date === dag
    ? { ...rij, assignments: { 'Chauffeur A': rij.assignments['Chauffeur A'], ...(chauffeurB === null ? {} : { 'Chauffeur B': chauffeurB }) } }
    : rij));
};
const afwezig = (userId: string, dag: string, type = 'ziekte') => {
  mem.leave.push({ id: `l-${userId}-${dag}`, userId, startDate: dag, endDate: dag, type, status: 'approved', comment: '', createdAt: '2026-06-14T08:00:00Z' });
};
const dienstVanB = (dag: string, line = '15') => { mem.planning.push({ id: 'sh-extra', driverId: '4', date: dag, line }); };

const vraagAan = async (token: string, ...lijst: Array<Record<string, any>>) => {
  const res = await api('POST', '/api/swaps', { token, body: lijst });
  return [res.status, res.json];
};
/** Alles wat een aanvraag kan achterlaten. */
const stand = () => structuredClone({ ruilen: mem.swaps, planning: mem.planning, log: mem.activity, meldingen: mem.pushesSent, mails: mem.emailsSent });
const bewaard = () => mem.swaps.map((s) => [s.id, s.swapType, s.shiftDate, s.shiftLine]);

beforeEach(() => {
  mem.users.push({ id: '5', name: 'Chauffeur C', email: 'c@vhb.be', role: 'chauffeur', isActive: true });
  invalidateUsersCache();
  mem.planning = [
    { id: 'sh-12', driverId: '3', date: DAG, line: '12' },
    { id: 'sh-13', driverId: '3', date: DAG2, line: '13' },
    { id: 'sh-14', driverId: '4', date: TERUGDAG, line: '14' },
  ];
  mem.planningMatrix = [
    { id: 'm-1', source_date: TERUGDAG, day_type: 'week', assignments: { 'Chauffeur A': 'vrij', 'Chauffeur B': '14' }, raw_row: '' },
    { id: 'm-2', source_date: DAG, day_type: 'week', assignments: { 'Chauffeur A': '12', 'Chauffeur B': 'vrij' }, raw_row: '' },
    { id: 'm-3', source_date: DAG2, day_type: 'week', assignments: { 'Chauffeur A': '13', 'Chauffeur B': 'vrij' }, raw_row: '' },
  ];
  mem.leave = [];
  mem.swaps = [];
  mem.activity = [];
});
let spionnen: Array<{ mockRestore: () => void }> = [];
afterEach(() => {
  for (const s of spionnen) s.mockRestore();
  spionnen = [];
});

const DATUM = 'Ongeldige terugruil-datum: verwacht JJJJ-MM-DD.';
const GEWIJZIGD = (code: string, dag: string, wie = 'Chauffeur B') => `Dienst ${code} staat op ${dag} niet op naam van ${wie}, de planning is intussen gewijzigd. Vernieuw en kies opnieuw.`;
const ALLEEN_VRIJ = 'Ruilen zonder tegenprestatie kan alleen als de collega die dag vrij/bv/tk/ta staat.';
const RIJDT = (code: string, dag = '08/07/2026', wie = 'Chauffeur B') => `${wie} staat op ${dag} ingepland als '${code}'. ${ALLEEN_VRIJ}`;
const NIETS_GEPLAND = (dag = '08/07/2026', wie = 'Chauffeur B') => `Voor ${wie} staat er op ${dag} niets in de planning. ${ALLEEN_VRIJ}`;
const TOCH = (dag = '08/07/2026', wie = 'Chauffeur B') => `${wie} heeft op ${dag} toch een dienst in de planning staan, ruilen zonder tegenprestatie kan dan niet.`;
const ZIEK = (dag = '08/07/2026') => `Chauffeur B is ziek gemeld op ${dag}, deze ruil kan niet doorgaan.`;

const ROLLEN: Array<[string, string]> = [['een chauffeur', 'tok-a'], ['een planner', 'tok-planner'], ['een beheerder', 'tok-admin']];
const STAF = ROLLEN.slice(1);

describe.each(ROLLEN)('%s vraagt iets aan dat niet kan: het antwoord zegt waarom, en er blijft niets achter', (_wie, token) => {
  it.each<[string, () => Record<string, any>, number, string]>([
    ['de terugdag als dag, maand, jaar', () => ruil({ returnDate: '02/07/2026' }), 400, DATUM],
    ['de terugdag zonder voorloopnullen', () => ruil({ returnDate: '2026-7-2' }), 400, DATUM],
    ['de terugdag met een uur erbij', () => ruil({ returnDate: '2026-07-02T00:00:00Z' }), 400, DATUM],
    ['de terugdag met iets ervoor', () => ruil({ returnDate: 'op 2026-07-02' }), 400, DATUM],
    ['de terugdag met een spatie errond', () => ruil({ returnDate: ' 2026-07-02 ' }), 400, DATUM],
    ['een terugdag die niet op de kalender staat', () => ruil({ returnDate: '2026-13-45' }), 400, GEWIJZIGD('14', '45/13/2026')],
    ['een dienst die op de terugdag niemand rijdt', () => ruil({ returnCode: '99' }), 400, GEWIJZIGD('99', '02/07/2026')],
    ['een dienst die op de terugdag niemand rijdt, zonder het soort ruil', () => ruil({ swapType: undefined, returnCode: '99' }), 400, GEWIJZIGD('99', '02/07/2026')],
    ['een dienst die de collega op een andere dag van die maand rijdt', () => ruil({ returnDate: '2026-07-03' }), 400, GEWIJZIGD('14', '03/07/2026')],
    ['een dienst die op de terugdag van iemand anders is', () => { mem.planning[2].driverId = '5'; return ruil(); }, 400, GEWIJZIGD('14', '02/07/2026')],
    ['het begin van een dienstnummer', () => ruil({ returnCode: '1' }), 400, GEWIJZIGD('1', '02/07/2026')],
    ['een dienstnummer met een kleine letter in plaats van een hoofdletter', () => { mem.planning[2].line = '14A'; return ruil({ returnCode: '14a' }); }, 400, GEWIJZIGD('14a', '02/07/2026')],
    ['een verlofdag van de collega', () => ruil({ returnCode: 'bv' }), 400, GEWIJZIGD('bv', '02/07/2026')],
    ['een woord waar vrij in staat', () => ruil({ returnCode: 'vrijdag' }), 400, GEWIJZIGD('vrijdag', '02/07/2026')],
    ['twee diensten van de collega op één dag', () => { dienstVanB(TERUGDAG); return ruil({ returnCode: '14/15' }); }, 400, 'Chauffeur B rijdt op 02/07/2026 meerdere diensten (14/15). Kies één dienst als tegenprestatie.'],
    ['een overname door wie die dag volgens het bord een dienst rijdt', () => { zetMatrix(DAG, '15'); return overname(); }, 409, RIJDT('15')],
    ['een overname door wie op het bord op een andere code staat', () => { zetMatrix(DAG, 'opl'); return overname(); }, 409, RIJDT('opl')],
    ['een overname door wie op het bord een schoolrit heeft', () => { zetMatrix(DAG, 'eek1'); return overname(); }, 409, RIJDT('eek1')],
    ['een overname door wie alleen op het bord ziek staat', () => { zetMatrix(DAG, 'ziek'); return overname(); }, 409, RIJDT('ziek')],
    ['een overname in hoofdletters, door wie die dag een dienst rijdt', () => { zetMatrix(DAG, '15'); return overname({ swapType: ' OVERNAME ' }); }, 409, RIJDT('15')],
    // De dag komt uit de planning, niet uit het verzoek.
    ['een overname waarin een andere dag staat dan die van de dienst', () => { zetMatrix(DAG, '15'); return overname({ shiftDate: DAG2 }); }, 409, RIJDT('15')],
    ['een overname door wie die dag niet op het bord staat', () => { zetMatrix(DAG, null); return overname(); }, 409, NIETS_GEPLAND()],
    ['een overname op een dag zonder bord', () => { mem.planningMatrix = []; return overname(); }, 409, NIETS_GEPLAND()],
    ['een overname door wie op het bord vrij staat en in de planning een dienst heeft', () => { dienstVanB(DAG); return overname(); }, 409, TOCH()],
    ['een overname door wie in de planning al een dienst met hetzelfde nummer heeft', () => { dienstVanB(DAG, '12'); return overname(); }, 409, TOCH()],
    ['een ruil met wie op de dag van de dienst ziek is', () => { afwezig('4', DAG); return ruil(); }, 409, ZIEK()],
    ['een ruil met wie ziek is, en waarin een andere dag staat dan die van de dienst', () => { afwezig('4', DAG); return ruil({ shiftDate: DAG2 }); }, 409, ZIEK()],
    ['een overname door wie op de dag van de dienst ziek is', () => { afwezig('4', DAG); return overname(); }, 409, ZIEK()],
    ['een ruil waarbij de aanvrager op de terugdag verlof heeft', () => { afwezig('3', TERUGDAG, 'betaald_verlof'); return ruil(); }, 409, 'Chauffeur A is met verlof op 02/07/2026, deze ruil kan niet doorgaan.'],
  ])('%s', async (_wat, maak, status, error) => {
    const nieuw = maak();
    const ervoor = stand();
    expect(await vraagAan(token, nieuw)).toEqual([status, { error }]);
    expect(stand()).toEqual(ervoor);
  });
});

describe.each(STAF)('%s vraagt voor een ander iets aan dat niet kan', (_wie, token) => {
  it.each<[string, () => Record<string, any>, number, string]>([
    ['een overname zonder collega', () => overname({ targetDriverId: undefined }), 400, 'Selecteer een collega aan wie je de dienst wil doorgeven.'],
    ['een overname met alleen spaties als collega', () => overname({ targetDriverId: '  ' }), 400, 'Selecteer een collega aan wie je de dienst wil doorgeven.'],
    ['een overname van een dienst die weg is', () => overname({ shiftId: 'sh-weg' }), 400, 'De aangeboden dienst bestaat niet (meer).'],
    ['een ruil met een collega die niet bestaat', () => ruil({ targetDriverId: '77' }), 400, GEWIJZIGD('14', '02/07/2026', 'De collega')],
    ['een overname door een collega die niet bestaat', () => overname({ targetDriverId: '77' }), 409, NIETS_GEPLAND('08/07/2026', 'De collega')],
    // Een planner staat niet op het bord. De naam hoort er dan toch bij.
    ['een overname door iemand die geen chauffeur is', () => overname({ targetDriverId: '2' }), 409, NIETS_GEPLAND('08/07/2026', 'Pieter Planner')],
  ])('%s', async (_wat, maak, status, error) => {
    const nieuw = maak();
    const ervoor = stand();
    expect(await vraagAan(token, nieuw)).toEqual([status, { error }]);
    expect(stand()).toEqual(ervoor);
  });
});

describe('wat de vier controles doorlaten', () => {
  describe.each(ROLLEN)('%s', (_wie, token) => {
    it.each<[string, () => Record<string, any>]>([
      ['een ruil tegen een dienst van de collega', () => ruil()],
      ['een ruil zonder soort, zoals een oude app ze stuurt', () => ruil({ swapType: undefined })],
      ['een dienstnummer met spaties errond', () => ruil({ returnCode: ' 14 ' })],
      ['een dienstnummer dat in de planning met spaties staat', () => { mem.planning[2].line = ' 14 '; return ruil(); }],
      ['een dienst van een collega die die maand nog een andere dienst rijdt', () => { dienstVanB('2026-07-03'); return ruil(); }],
      // Bij een vrije dag valt er in de planning niets na te kijken: B rijdt die dag niet.
      ['een vrije dag van de collega', () => ruil({ returnDate: '2026-07-20', returnCode: 'vrij' })],
      ['een vrije dag met een hoofdletter', () => ruil({ returnDate: '2026-07-20', returnCode: 'Vrij' })],
      ['een vrije dag in hoofdletters, met spaties', () => ruil({ returnDate: '2026-07-20', returnCode: ' VRIJ ' })],
    ])('%s', async (_wat, maak) => {
      expect(await vraagAan(token, maak())).toEqual([200, { success: true }]);
      expect(bewaard()).toEqual([['s-n', 'ruil', DAG, '12']]);
    });

    it.each<[string, () => Record<string, any>]>([
      ['de collega staat op vrij', () => overname()],
      ['de collega staat op bv', () => { zetMatrix(DAG, 'bv'); return overname(); }],
      ['de collega staat op TK, in hoofdletters', () => { zetMatrix(DAG, 'TK'); return overname(); }],
      ['de collega staat op ta', () => { zetMatrix(DAG, 'ta'); return overname(); }],
      // Een overname heeft geen tegenprestatie. Staat er toch een in het verzoek, dan kijkt niemand ze na.
      ['er staat nog een tegenprestatie bij die niet bestaat', () => overname({ returnDate: TERUGDAG, returnCode: '99' })],
      ['er staat nog een tegenprestatie bij die niet bestaat, en het soort is in hoofdletters', () => overname({ swapType: ' OVERNAME ', returnDate: TERUGDAG, returnCode: '99' })],
      ['de aanvrager is op die terugdag afwezig', () => { afwezig('3', TERUGDAG); return overname({ returnDate: TERUGDAG, returnCode: '14' }); }],
      ['de collega is de dag erna ziek', () => { afwezig('4', DAG2); return overname(); }],
      // Op het bord telt een ruil die al doorgevoerd is: B gaf dienst 15 van die dag aan C.
      ['de collega gaf de dienst van die dag al weg', () => {
        zetMatrix(DAG, '15');
        mem.planning.push({ id: 'sh-15', driverId: '5', date: DAG, line: '15' });
        mem.swaps = [ruil({ id: 's-oud', shiftId: 'sh-15', requesterId: '4', targetDriverId: '5', status: 'approved', swapType: 'overname', shiftDate: DAG, shiftLine: '15', returnDate: undefined, returnCode: undefined })];
        return overname();
      }],
    ])('een overname: %s', async (_wat, maak) => {
      const nieuw = maak();
      const eerder = token === 'tok-a' ? [] : mem.swaps;
      expect(await vraagAan(token, ...eerder, nieuw)).toEqual([200, { success: true }]);
      expect(bewaard().at(-1)).toEqual(['s-n', 'overname', DAG, '12']);
    });
  });

  it('op een dag van lang geleden telt ook een doorgevoerde ruil uit het archief', async () => {
    const TOEN = '2026-01-08';
    mem.planning.push({ id: 'sh-oud', driverId: '3', date: TOEN, line: '12' });
    mem.planningMatrix.push({ id: 'm-oud', source_date: TOEN, day_type: 'week', assignments: { 'Chauffeur A': '12', 'Chauffeur B': '15' }, raw_row: '' });
    expect(await vraagAan('tok-planner', overname({ shiftId: 'sh-oud' }))).toEqual([409, { error: RIJDT('15', '08/01/2026') }]);
    mem.swaps = [overname({ id: 's-oud', shiftId: 'sh-15', requesterId: '4', targetDriverId: '5', status: 'completed', createdAt: '2026-01-02T08:00:00Z', decidedAt: '2026-01-03T08:00:00Z', shiftDate: TOEN, shiftLine: '15' })];
    expect(await vraagAan('tok-planner', overname({ shiftId: 'sh-oud' }))).toEqual([200, { success: true }]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['zonder terugdag en zonder tegenprestatie', { returnDate: undefined, returnCode: undefined }],
    ['met een terugdag en zonder tegenprestatie', { returnCode: '' }],
    ['met een tegenprestatie en zonder terugdag', { returnDate: '' }],
  ])('de planning mag een ruil %s bewaren', async (_wat, velden) => {
    expect(await vraagAan('tok-planner', ruil(velden))).toEqual([200, { success: true }]);
    expect(bewaard()).toEqual([['s-n', 'ruil', DAG, '12']]);
  });
});

describe('twee redenen om te weigeren: welke het antwoord noemt', () => {
  it.each<[string, () => Record<string, any>, number, string]>([
    ['de vorm van de terugdag gaat voor een zieke collega', () => { afwezig('4', DAG); return ruil({ returnDate: '02/07/2026' }); }, 400, DATUM],
    ['een tegenprestatie die niet bestaat gaat voor een zieke collega', () => { afwezig('4', DAG); return ruil({ returnCode: '99' }); }, 400, GEWIJZIGD('99', '02/07/2026')],
    ['de vorm van de terugdag telt ook bij een overname, en gaat voor de code op het bord', () => { zetMatrix(DAG, '15'); return overname({ returnDate: '02/07/2026' }); }, 400, DATUM],
    ['de code op het bord gaat voor een zieke collega', () => { zetMatrix(DAG, '15'); afwezig('4', DAG); return overname(); }, 409, RIJDT('15')],
    ['de code op het bord gaat voor de dienst in de planning', () => { zetMatrix(DAG, 'opl'); dienstVanB(DAG); return overname(); }, 409, RIJDT('opl')],
    ['de dienst in de planning gaat voor een zieke collega', () => { dienstVanB(DAG); afwezig('4', DAG); return overname(); }, 409, TOCH()],
    ['een zieke collega gaat voor een reden die te lang is', () => { afwezig('4', DAG); return ruil({ reason: 'x'.repeat(1001) }); }, 409, ZIEK()],
    ['een tegenprestatie die niet bestaat gaat voor een reden die te lang is', () => ruil({ returnCode: '99', reason: 'x'.repeat(1001) }), 400, GEWIJZIGD('99', '02/07/2026')],
  ])('%s', async (_wat, maak, status, error) => {
    const nieuw = maak();
    for (const [, token] of ROLLEN) expect(await vraagAan(token, nieuw)).toEqual([status, { error }]);
    expect(stand()).toMatchObject({ ruilen: [], log: [], meldingen: [], mails: [] });
  });

  // Elke controle loopt over de hele lijst voor de volgende begint. De plaats in de lijst telt dus niet.
  type Fout = { velden: Record<string, unknown>; status: number; error: string };
  const FOUTEN: Array<[string, Fout]> = [
    ['de vorm van de terugdag', { velden: { returnDate: '02/07/2026' }, status: 400, error: DATUM }],
    ['een tegenprestatie die niet bestaat', { velden: { returnCode: '99' }, status: 400, error: GEWIJZIGD('99', '02/07/2026') }],
    ['een overname door wie een dienst rijdt', { velden: { swapType: 'overname', targetDriverId: '5' }, status: 409, error: '' }],
    ['een zieke collega', { velden: {}, status: 409, error: '' }],
  ];
  const PAREN = FOUTEN.flatMap((eerst, i) => FOUTEN.slice(i + 1).map((dan) => [`${eerst[0]} gaat voor ${dan[0]}`, eerst[1], dan[1]] as const));
  it.each(PAREN)('in één lijst: %s, ook als die er het laatst in staat', async (_wat, eerst, dan) => {
    // B is op de twee dagen ziek, C rijdt op de twee dagen dienst 15.
    for (const dag of [DAG, DAG2]) {
      afwezig('4', dag);
      const rij = mem.planningMatrix.find((m) => m.source_date === dag);
      rij.assignments = { ...rij.assignments, 'Chauffeur C': '15' };
    }
    // Welke dag het antwoord noemt, hangt af van de aanvraag waar het over gaat.
    const verwacht = (fout: Fout, dag: string) => (fout.error || (fout.velden.swapType === 'overname' ? RIJDT('15', dag, 'Chauffeur C') : ZIEK(dag)));
    expect(await vraagAan('tok-a', ruil(eerst.velden), ruil({ ...TWEEDE, ...dan.velden }))).toEqual([eerst.status, { error: verwacht(eerst, '08/07/2026') }]);
    expect(await vraagAan('tok-a', ruil(dan.velden), ruil({ ...TWEEDE, ...eerst.velden }))).toEqual([eerst.status, { error: verwacht(eerst, '09/07/2026') }]);
    expect(stand()).toMatchObject({ ruilen: [], log: [], meldingen: [], mails: [] });
  });

  it.each<[string, (dag: string) => void, Record<string, unknown>, number, (dag: string) => string]>([
    ['een overname door wie een dienst rijdt', (dag) => zetMatrix(dag, '15'), { swapType: 'overname' }, 409, (dag) => RIJDT('15', dag)],
    ['een overname door wie toch een dienst in de planning heeft', dienstVanB, { swapType: 'overname' }, 409, (dag) => TOCH(dag)],
    ['een zieke collega', (dag) => afwezig('4', dag), {}, 409, ZIEK],
  ])('twee keer dezelfde reden, %s: het antwoord gaat over de eerste in de lijst', async (_wat, zet, velden, status, error) => {
    for (const dag of [DAG, DAG2]) zet(dag);
    const [een, twee] = [ruil(velden), ruil({ ...TWEEDE, ...velden })];
    expect(await vraagAan('tok-a', een, twee)).toEqual([status, { error: error('08/07/2026') }]);
    expect(await vraagAan('tok-a', twee, een)).toEqual([status, { error: error('09/07/2026') }]);
  });

  it.each<[string, () => Array<Record<string, any>>, number, string]>([
    ['er loopt al een verzoek voor die dienst', () => {
      mem.swaps = [ruil({ id: 's-oud', shiftDate: DAG, shiftLine: '12' })];
      return [mem.swaps[0], ruil({ returnDate: '02/07/2026' })];
    }, 409, 'Voor deze dienst loopt al een ruilverzoek, ook als dat over een ander deel van dezelfde dienst gaat. Trek dat eerst in of wacht de beslissing af.'],
    ['de aanvraag is al goedgekeurd als ze binnenkomt', () => [ruil({ status: 'approved', returnDate: '02/07/2026' })], 403, "Niet toegestaan: nieuwe wisselverzoeken starten als 'pending'."],
    ['een andere ruil in de lijst kan niet meer goedgekeurd worden', () => {
      mem.swaps = [ruil({ id: 's-oud', shiftId: 'sh-13', requesterId: '5', status: 'accepted', shiftDate: DAG2, shiftLine: '13' })];
      return [{ ...mem.swaps[0], status: 'approved' }, ruil({ returnDate: '02/07/2026' })];
    }, 409, 'Deze dienst staat niet meer op naam van de aanvrager, de planning is intussen gewijzigd. Vernieuw de pagina en beoordeel opnieuw.'],
    ['een andere ruil in de lijst is al afgehandeld', () => {
      mem.swaps = [ruil({ id: 's-oud', shiftId: 'sh-13', status: 'rejected', shiftDate: DAG2, shiftLine: '13' })];
      return [{ ...mem.swaps[0], status: 'pending' }, ruil({ returnDate: '02/07/2026' })];
    }, 409, 'Deze dienstruil is al afgehandeld en kan niet meer van status veranderen.'],
  ])('een eerdere controle gaat voor: %s', async (_wat, maak, status, error) => {
    const lijst = maak();
    const ervoor = stand();
    expect(await vraagAan('tok-planner', ...lijst)).toEqual([status, { error }]);
    expect(stand()).toEqual(ervoor);
  });
});

describe('twee nieuwe aanvragen in één lijst', () => {
  it.each(ROLLEN)('%s: kunnen ze allebei, dan staan ze er allebei, in dezelfde volgorde', async (_wie, token) => {
    expect(await vraagAan(token, ruil(), overname(TWEEDE))).toEqual([200, { success: true }]);
    expect(bewaard()).toEqual([['s-n', 'ruil', DAG, '12'], ['s-m', 'overname', DAG2, '13']]);
  });

  it.each<[string, () => Record<string, any>, number, string]>([
    ['een terugdag in een andere vorm', () => ruil({ ...TWEEDE, returnDate: '02/07/2026' }), 400, DATUM],
    ['een tegenprestatie die niet bestaat', () => ruil({ ...TWEEDE, returnCode: '99' }), 400, GEWIJZIGD('99', '02/07/2026')],
    ['een overname door wie die dag een dienst rijdt', () => { zetMatrix(DAG2, '15'); return overname(TWEEDE); }, 409, RIJDT('15', '09/07/2026')],
    ['een collega die op die dag ziek is', () => { afwezig('4', DAG2); return ruil(TWEEDE); }, 409, ZIEK('09/07/2026')],
  ])('kan de tweede niet, dan is ook de eerste niet bewaard: %s', async (_wat, maak, status, error) => {
    const tweede = maak();
    for (const [, token] of ROLLEN) {
      const ervoor = stand();
      expect(await vraagAan(token, ruil(), tweede)).toEqual([status, { error }]);
      expect(stand()).toEqual(ervoor);
    }
  });
});

describe('een nieuwe aanvraag naast een ruil die er al is', () => {
  it.each(ROLLEN)('%s: ook dan wordt de nieuwe nagekeken', async (_wie, token) => {
    const oud = ruil({ id: 's-oud', shiftId: 'sh-13', shiftDate: DAG2, shiftLine: '13' });
    mem.swaps = [oud];
    const ervoor = stand();
    expect(await vraagAan(token, oud, ruil({ returnCode: '99' }))).toEqual([400, { error: GEWIJZIGD('99', '02/07/2026') }]);
    expect(stand()).toEqual(ervoor);
  });

  it('kan de nieuwe niet, dan is ook een beslissing in dezelfde lijst niet bewaard', async () => {
    const oud = ruil({ id: 's-oud', shiftId: 'sh-13', status: 'accepted', shiftDate: DAG2, shiftLine: '13' });
    mem.swaps = [oud];
    const goedgekeurd = { ...oud, status: 'approved' };
    const ervoor = stand();
    expect(await vraagAan('tok-planner', goedgekeurd, ruil({ returnCode: '99' }))).toEqual([400, { error: GEWIJZIGD('99', '02/07/2026') }]);
    expect(stand()).toEqual(ervoor);
    // Zonder de nieuwe aanvraag gaat die beslissing wel door.
    expect(await vraagAan('tok-planner', goedgekeurd)).toEqual([200, { success: true }]);
    expect(mem.swaps[0].status).toBe('approved');
  });

  // B geeft dienst 15 van die dag aan C, maar dat is nog niet doorgevoerd.
  it('een beslissing in dezelfde lijst telt nog niet mee op het bord', async () => {
    zetMatrix(DAG, '15');
    mem.planning.push({ id: 'sh-15', driverId: '4', date: DAG, line: '15' });
    const oud = overname({ id: 's-oud', shiftId: 'sh-15', requesterId: '4', targetDriverId: '5', status: 'accepted', shiftDate: DAG, shiftLine: '15' });
    mem.swaps = [oud];
    const ervoor = stand();
    expect(await vraagAan('tok-planner', { ...oud, status: 'approved' }, overname())).toEqual([409, { error: RIJDT('15') }]);
    expect(stand()).toEqual(ervoor);
  });
});

it('een aanvraag die hier geweigerd wordt, telt niet mee voor de rem op nieuwe aanvragen', async () => {
  for (let i = 0; i < 16; i++) expect((await vraagAan('tok-a', ruil({ returnCode: '99' })))[0]).toBe(400);
  expect(await vraagAan('tok-a', ruil())).toEqual([200, { success: true }]);
});

it.each<[string, () => Record<string, any>]>([
  ['getPlanningData', () => ruil()],
  ['getPlanningCodesData', () => overname()],
  ['getPlanningMatrixRows', () => overname()],
  ['getLeaveData', () => ruil()],
])('mislukt een lezing (%s), dan komt er een fout en is er niets bewaard', async (functie, maak) => {
  const opslag: any = await import('../../api/_lib/storage.js');
  const revisie = (await api('GET', '/api/swaps', { token: 'tok-planner' })).headers.get('x-collection-revision') ?? '';
  spionnen.push(vi.spyOn(opslag, functie).mockRejectedValue(new Error('storing')), vi.spyOn(console, 'error').mockImplementation(() => {}));
  const ervoor = stand();
  const res = await api('POST', '/api/swaps', { token: 'tok-planner', body: [maak()], headers: { 'x-collection-revision': revisie } });
  expect([res.status, res.json]).toEqual([500, { error: 'Dienstruil opslaan is mislukt.' }]);
  expect(stand()).toEqual(ervoor);
});

describe('een aanvraag die er al is, wordt niet opnieuw nagekeken', () => {
  it.each<[string, () => Record<string, any>]>([
    ['de terugdag heeft een andere vorm', () => ruil({ returnDate: '02/07/2026' })],
    ['de tegenprestatie bestaat niet meer', () => ruil({ returnCode: '99' })],
    ['de collega rijdt die dag intussen zelf', () => { zetMatrix(DAG, '15'); return overname(); }],
    ['de collega is intussen ziek', () => { afwezig('4', DAG); return ruil(); }],
  ])('afwijzen kan ook als %s', async (_wat, maak) => {
    const oud = { ...maak(), status: 'accepted', shiftDate: DAG, shiftLine: '12' };
    mem.swaps = [oud];
    expect(await vraagAan('tok-planner', { ...oud, status: 'rejected' })).toEqual([200, { success: true }]);
    expect(mem.swaps[0].status).toBe('rejected');
  });

  it('een oude app stuurt ook de ruilen uit het archief mee: die houden een nieuwe aanvraag niet tegen', async () => {
    const oud = overname({ id: 's-oud', shiftId: 'sh-weg', status: 'rejected', createdAt: '2025-03-01T08:00:00Z', decidedAt: '2025-03-02T08:00:00Z', shiftDate: '2025-03-08', shiftLine: '12' });
    mem.swaps = [oud];
    expect(await vraagAan('tok-planner', oud, ruil())).toEqual([200, { success: true }]);
    expect(bewaard()).toEqual([['s-oud', 'overname', '2025-03-08', '12'], ['s-n', 'ruil', DAG, '12']]);
  });
});

describe('wat er gelezen wordt voor er iets bewaard is', () => {
  /** Noteert elke lezing van de opslag in volgorde, tot de aanvraag bewaard wordt of het antwoord er is. */
  const lezingen = async (token: string, ...lijst: Array<Record<string, any>>) => {
    // De lijst zelf ophalen hoort er niet bij.
    const revisie = (await api('GET', '/api/swaps', { token })).headers.get('x-collection-revision');
    const opslag: any = await import('../../api/_lib/storage.js');
    const gelezen: string[] = [];
    let klaar = false;
    const volg = (functie: string, wat: (...args: any[]) => string) => {
      const gewoon = opslag[functie];
      spionnen.push(vi.spyOn(opslag, functie).mockImplementation(async (...args: any[]) => {
        if (!klaar) gelezen.push(wat(...args));
        return gewoon(...args);
      }));
    };
    volg('getSwapsData', () => 'alle ruilen');
    volg('getSwapsVenster', () => 'het venster');
    volg('getUsersData', () => 'de namen');
    volg('getShiftById', (id) => `dienst ${id}`);
    volg('getShiftsOnDate', (dag) => `de diensten van ${dag}`);
    volg('getPlanningData', (f) => `de planning van ${f?.driverId} in ${f?.monthIso}`);
    volg('getLeaveData', (f) => `het verlof vanaf ${f?.endOnOrAfter}`);
    volg('getServicesPerVersie', () => 'het dienstoverzicht');
    volg('getPlanningCodesData', () => 'de codes');
    volg('getPlanningMatrixRows', (f) => `het bord van ${f?.van}`);
    volg('voegSwapsToe', () => { klaar = true; return 'bewaren'; });
    const res = await api('POST', '/api/swaps', { token, body: lijst, headers: revisie ? { 'x-collection-revision': revisie } : {}, revisie: null });
    return [res.status, gelezen];
  };
  const BEGIN = ['alle ruilen', 'het venster', 'dienst sh-12'];
  const BORD = ['de namen', 'het dienstoverzicht', 'de codes'];

  it.each<[string, () => Array<Record<string, any>>, number, string[]]>([
    ['een ruil: de planning van de collega in die maand, en geen bord', () => [ruil()], 200,
      [...BEGIN, 'de planning van 4 in 2026-07', 'dienst sh-12', `het verlof vanaf ${TERUGDAG}`, 'de namen', 'dienst sh-12', 'de namen', 'bewaren']],
    ['een ruil tegen een vrije dag: geen planning', () => [ruil({ returnCode: 'vrij' })], 200,
      [...BEGIN, 'dienst sh-12', `het verlof vanaf ${DAG}`, 'de namen', 'dienst sh-12', 'de namen', 'bewaren']],
    ['een overname: het bord van die dag, en geen planning', () => [overname()], 200,
      [...BEGIN, ...BORD, 'dienst sh-12', `de diensten van ${DAG}`, `het bord van ${DAG}`, 'dienst sh-12', `het verlof vanaf ${DAG}`, 'de namen', 'dienst sh-12', 'de namen', 'bewaren']],
    ['twee overnames: de namen, het dienstoverzicht en de codes maar één keer', () => [overname(), overname(TWEEDE)], 200,
      [...BEGIN, 'dienst sh-13', ...BORD, 'dienst sh-12', `de diensten van ${DAG}`, `het bord van ${DAG}`, 'dienst sh-13', `de diensten van ${DAG2}`, `het bord van ${DAG2}`,
        'dienst sh-12', `het verlof vanaf ${DAG}`, 'de namen', 'dienst sh-13', `het verlof vanaf ${DAG2}`, 'de namen', 'dienst sh-12', 'dienst sh-13', 'de namen', 'bewaren']],
    ['een terugdag in een andere vorm: niets meer', () => [ruil({ returnDate: '02/07/2026' })], 400, BEGIN],
    ['een tegenprestatie die niet bestaat: de namen, voor de tekst', () => [ruil({ returnCode: '99' })], 400,
      [...BEGIN, 'de planning van 4 in 2026-07', 'de namen']],
    ['een overname die niet kan: geen tweede keer de namen', () => { zetMatrix(DAG, '15'); return [overname()]; }, 409,
      [...BEGIN, ...BORD, 'dienst sh-12', `de diensten van ${DAG}`, `het bord van ${DAG}`]],
  ])('%s', async (_wat, maak, status, verwacht) => {
    expect(await lezingen('tok-planner', ...maak())).toEqual([status, verwacht]);
  });
});

describe('een dienst in twee delen, een andere maand, een nummer dat op een ander lijkt, en iets dat tegelijk gewist wordt', () => {
  it.each(ROLLEN)('%s: een dienst van de collega in twee delen mag in ruil', async (_wie, token) => {
    dienstVanB(TERUGDAG, '14');
    expect(await vraagAan(token, ruil())).toEqual([200, { success: true }]);
    expect(bewaard()).toEqual([['s-n', 'ruil', DAG, '12']]);
  });

  it.each(ROLLEN)('%s: een dienst van de collega in een andere maand dan de eigen dienst mag in ruil', async (_wie, token) => {
    mem.planning.push({ id: 'sh-aug', driverId: '4', date: '2026-08-03', line: '16' });
    expect(await vraagAan(token, ruil({ returnDate: '2026-08-03', returnCode: '16' }))).toEqual([200, { success: true }]);
    expect(bewaard()).toEqual([['s-n', 'ruil', DAG, '12']]);
  });

  it.each<[string, () => Record<string, any>, number, string]>([
    ['een dienst die niet van de collega is', () => ruil({ returnCode: '99' }), 400, GEWIJZIGD('99', '02/07/2026')],
    ['de code op het bord', () => { zetMatrix(DAG, '15'); return overname(); }, 409, RIJDT('15')],
    ['toch een dienst in de planning', () => { dienstVanB(DAG); return overname(); }, 409, TOCH()],
  ])('begint het nummer van een ander met dat van de collega, dan noemt het antwoord toch de juiste naam: %s', async (_wat, maak, status, error) => {
    // Vooraan in de lijst: anders vindt ook een te ruime zoekopdracht toevallig eerst de juiste.
    mem.users.unshift({ id: '44', name: 'Chauffeur D', email: 'd@vhb.be', role: 'chauffeur', isActive: true });
    invalidateUsersCache();
    const nieuw = maak();
    for (const [, token] of ROLLEN) expect(await vraagAan(token, nieuw)).toEqual([status, { error }]);
  });

  it.each(ROLLEN)('%s: wordt er in dezelfde lijst ook iets gewist, dan wordt de nieuwe aanvraag toch nagekeken', async (_wie, token) => {
    mem.swaps = [ruil({ id: 's-oud', shiftId: 'sh-13', shiftDate: DAG2, shiftLine: '13' })];
    const ervoor = stand();
    expect(await vraagAan(token, ruil({ returnCode: '99' }))).toEqual([400, { error: GEWIJZIGD('99', '02/07/2026') }]);
    expect(stand()).toEqual(ervoor);
  });
});
