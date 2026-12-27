// @vitest-environment node
import { api, invalidateUsersCache, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as opslag from '../../api/_lib/storage.js';
import { voegVensterRuilenToe } from './ruilVensterVoorbeelden';

// POST /api/swaps bewaart een hele lijst dienstruilen. Het adres (ruilRoutes.ts) zegt in welke
// volgorde dat gaat, de stappen staan in ruilBewaar*.ts en ruilLopend.ts. Deze proeven gaan over
// wat het adres aan elke stap meegeeft: alle ruilen of alleen het venster, de lijst zoals ze
// binnenkwam of alleen wat er geschreven wordt, en wat er gebeurt als een stap halverwege stopt.
// Wat elke stap zelf doet, ligt vast in dienstruil.test.ts, ruilAanvraag.test.ts en ruilDoorvoer.test.ts.

/** Al jaren klaar en dus archief, met een reden van voor de grens van duizend tekens. */
const AFGEHANDELD = {
  id: 's-af', shiftId: 'sh-z', requesterId: '3', targetDriverId: '4', status: 'completed', swapType: 'overname', reason: 'r'.repeat(1200),
  createdAt: '2025-11-01T08:00:00Z', decidedAt: '2025-11-02T08:00:00Z', shiftDate: '2025-11-10', shiftLine: '12',
};
/** Dienst 12 van 8 juli is van A (3), en B (4) heeft die dag betaald verlof. */
const NIEUW = { id: 's-n', shiftId: 'sh-c', requesterId: '3', targetDriverId: '4', status: 'pending', reason: '', createdAt: '2026-06-15T09:00:00Z', swapType: 'overname' };

/** De lijst zoals het scherm ze kreeg: het venster, zonder wat de server erbij rekent. */
const venster = async (token: string): Promise<any[]> => (await api('GET', '/api/swaps', { token })).json.map(({ verloop: _v, rust: _r, ...s }: any) => s);
const bewaar = async (token: string, lijst: any[]) => {
  const res = await api('POST', '/api/swaps', { token, body: lijst });
  return [res.status, res.json];
};
const stand = () => structuredClone({ ruilen: mem.swaps, planning: mem.planning, log: mem.activity, meldingen: mem.pushesSent, mails: mem.emailsSent });
const status = (id: string) => mem.swaps.find((s: any) => s.id === id)?.status;
const acties = () => mem.activity.map((a: any) => a.action);
const GELUKT = [200, { success: true }];
const MISLUKT = [500, { error: 'Dienstruil opslaan is mislukt.' }];

let spionnen: Array<{ mockRestore: () => void }> = [];
/** Laat één stap van de opslag mislukken. */
const storing = (functie: 'saveSwapsData' | 'logActivity') => {
  spionnen.push(vi.spyOn(opslag, functie).mockRejectedValue(new Error('storing')), vi.spyOn(console, 'error').mockImplementation(() => {}));
};
beforeEach(() => { mem.activity = []; });
afterEach(() => {
  for (const s of spionnen) s.mockRestore();
  spionnen = [];
});

const ROLLEN: Array<[string, string]> = [['een chauffeur', 'tok-a'], ['een planner', 'tok-planner'], ['een beheerder', 'tok-admin']];

describe('een lijst dienstruilen bewaren: wat elke stap te zien krijgt', () => {
  it.each(ROLLEN)('%s stuurt oude ruilen uit het archief mee: ze tellen niet als nieuw en blijven zoals ze waren', async (_wie, token) => {
    voegVensterRuilenToe();
    mem.swaps.push({ ...AFGEHANDELD });
    // De dienst van toen staat nog in de planning, bij de collega: wie de oude ruil als een nieuwe goedkeuring leest, weigert ze.
    mem.planning.push({ id: 'sh-z', driverId: '4', date: '2025-11-10', line: '12' });
    const lijst = await venster(token);
    expect(lijst.map((s) => s.id)).not.toContain('s-af');
    const ervoor = stand();
    const oude = mem.swaps.filter((s: any) => ['s-oud', 's-af'].includes(s.id)).map((s: any) => ({ ...s }));
    expect(await bewaar(token, [...lijst, ...oude])).toEqual(GELUKT);
    expect(stand()).toEqual(ervoor);
  });

  it('een achterhaalde kopie in de lijst van een chauffeur houdt niets tegen en wijzigt niets', async () => {
    mem.swaps[0] = { ...mem.swaps[0], status: 'accepted' };
    // De dienst is intussen van iemand anders: wie deze kopie toch als goedkeuring leest, weigert ze.
    mem.planning[0].driverId = '9';
    const lijst = (await venster('tok-b')).map((s) => (s.id === 's-1' ? { ...s, status: 'approved' } : s));
    const ervoor = stand();
    expect(await bewaar('tok-b', lijst)).toEqual(GELUKT);
    expect(stand()).toEqual(ervoor);
  });

  it('de status wordt over de hele lijst nagekeken, ook over een kopie die niet geschreven wordt', async () => {
    const lijst = (await venster('tok-b')).map((s) => (s.id === 's-1' ? { ...s, status: 'approved' } : s));
    const ervoor = stand();
    expect(await bewaar('tok-b', lijst)).toEqual([403, { error: 'Niet toegestaan: een ruil zonder bevestiging van de collega kan alleen een admin rechtstreeks goedkeuren.' }]);
    expect(stand()).toEqual(ervoor);
  });

  it('beslissen, verwijderen en aanvragen in één keer: in die volgorde in het logboek', async () => {
    const lijst = (await venster('tok-admin')).map((s) => (s.id === 's-1' ? { ...s, status: 'rejected' } : s)).filter((s) => s.id !== 's-2');
    expect(await bewaar('tok-admin', [...lijst, NIEUW])).toEqual(GELUKT);
    expect(acties()).toEqual(['Dienstruil afgewezen', 'Dienstruil verwijderd', 'Dienstruil aangevraagd']);
    expect([status('s-1'), status('s-2'), status('s-n')]).toEqual(['rejected', undefined, 'pending']);
  });
});

describe('een oude ruil die nog open staat: ook de ruilen in het archief tellen mee', () => {
  // Op 10 februari rijdt A (3) dienst 12. De ruil staat al maanden open: het scherm toont ze, het archief niet.
  const DAG = '2026-02-10';
  const OPEN = { id: 's-open', shiftId: 'sh-f', requesterId: '3', targetDriverId: '4', status: 'accepted', swapType: 'overname', reason: '', createdAt: '2026-02-04T08:00:00Z', shiftDate: DAG, shiftLine: '12' };
  const KLAAR = { id: 's-klaar', shiftId: 'sh-g', requesterId: '4', targetDriverId: '5', status: 'completed', swapType: 'overname', reason: '', createdAt: '2026-02-01T08:00:00Z', decidedAt: '2026-02-02T08:00:00Z', shiftDate: DAG, shiftLine: '14' };
  const begin = (klaar: Record<string, unknown>, bord: Record<string, string>, rijen: Array<[string, string, string]>) => {
    mem.users.push({ id: '5', name: 'Chauffeur C', email: 'c@vhb.be', role: 'chauffeur', isActive: true });
    invalidateUsersCache();
    mem.swaps = [{ ...OPEN }, { ...KLAAR, ...klaar }];
    mem.planningMatrix = [{ id: 'm-f', source_date: DAG, day_type: 'week', assignments: bord, raw_row: '' }];
    mem.planning = rijen.map(([id, driverId, line]) => ({ id, driverId, date: DAG, line }));
  };
  const beslis = async (nieuw: string) => {
    const lijst = await venster('tok-admin');
    expect(lijst.map((s) => s.id)).toEqual(['s-open']);
    return bewaar('tok-admin', lijst.map((s) => ({ ...s, status: nieuw })));
  };

  it.each<[string, string, Array<[string, string, string]>]>([
    ['een dienst met uren', '14', [['sh-g', '5', '14']]],
    // Een schoolrit heeft geen uren en staat alleen op het bord. Dat de collega ze niet meer heeft, zegt dan enkel de oude ruil.
    ['een schoolrit', 'EEK5', []],
  ])('goedkeuren kan, want de collega gaf de eigen dienst van die dag al door: %s', async (_soort, dienst, rijen) => {
    mem.planningCodes = [{ code: 'eek5', category: 'service', description: 'Schoolrit' }];
    begin({ shiftLine: dienst }, { 'Chauffeur A': '12', 'Chauffeur B': dienst, 'Chauffeur C': 'vrij' }, [['sh-f', '3', '12'], ...rijen]);
    expect(await beslis('approved')).toEqual(GELUKT);
    expect(mem.planning.map((r: any) => [r.id, r.driverId])).toEqual([['sh-f', '4'], ...rijen.map(([id, wie]) => [id, wie])]);
  });

  it('afwijzen laat de planning staan, want een andere ruil zette de dienst al bij de collega', async () => {
    begin({ shiftId: 'sh-f', requesterId: '3', targetDriverId: '4', shiftLine: '12' }, { 'Chauffeur A': '12', 'Chauffeur B': 'vrij' }, [['sh-f', '4', '12']]);
    expect(await beslis('rejected')).toEqual(GELUKT);
    expect(mem.planning.map((r: any) => [r.id, r.driverId])).toEqual([['sh-f', '4']]);
    expect(mem.activity.map((a: any) => a.message)).toEqual([expect.stringContaining('Planning niet teruggedraaid')]);
  });
});

describe('een lijst met twee fouten: de eerste controle bepaalt het antwoord, en er blijft niets achter', () => {
  const zet = (id: string, velden: Record<string, unknown>) => (lijst: any[]) => lijst.map((s) => (s.id === id ? { ...s, ...velden } : s));
  const zonder = (id: string) => (lijst: any[]) => lijst.filter((s) => s.id !== id);
  const erbij = (velden: Record<string, unknown>) => (lijst: any[]) => [...lijst, { ...NIEUW, ...velden }];
  // De drie ruilen van het begin: een open vraag, een die de collega aanvaardde en een goedgekeurde.
  // De dienst van de aanvaarde ruil is intussen van iemand anders.
  beforeEach(() => {
    mem.swaps = [
      mem.swaps[0],
      { ...mem.swaps[1], status: 'accepted' },
      { ...NIEUW, id: 's-3', status: 'approved', decidedAt: '2026-06-10T08:00:00Z', shiftDate: '2026-07-08', shiftLine: '12' },
      { ...NIEUW, id: 's-4', status: 'rejected', decidedAt: '2026-06-10T08:00:00Z', shiftDate: '2026-07-08', shiftLine: '12' },
    ];
    mem.planning[1].driverId = '9';
  });
  const STATUS = [zet('s-1', { status: 'accepted' }), 403, 'Niet toegestaan: alleen de aangezochte collega kan een ruil accepteren.'] as const;
  const WEG = [zonder('s-3'), 403, 'Een doorgevoerde ruil kan niet verwijderd worden. Annuleer hem in plaats daarvan, dan wordt de planning mee teruggedraaid.'] as const;
  const GOEDKEURING = [zet('s-2', { status: 'approved' }), 409, 'Deze dienst staat niet meer op naam van de aanvrager, de planning is intussen gewijzigd. Vernieuw de pagina en beoordeel opnieuw.'] as const;
  const AFGEHANDELD_AL = [zet('s-4', { status: 'pending' }), 409, 'Deze dienstruil is al afgehandeld en kan niet meer van status veranderen.'] as const;
  const AANVRAAG = [erbij({ swapType: 'ruil', returnDate: '1/7/2026', returnCode: '14' }), 400, 'Ongeldige terugruil-datum: verwacht JJJJ-MM-DD.'] as const;
  const REDEN = [zet('s-1', { reason: 'r'.repeat(1001) }), 400, 'De reden is te lang (maximaal 1000 tekens).'] as const;

  it.each([
    ['de status voor het verwijderen', STATUS, WEG],
    ['het verwijderen voor de goedkeuring', WEG, GOEDKEURING],
    ['de goedkeuring voor een ruil die al afgehandeld is', GOEDKEURING, AFGEHANDELD_AL],
    ['een ruil die al afgehandeld is voor een nieuwe aanvraag', AFGEHANDELD_AL, AANVRAAG],
    ['een nieuwe aanvraag voor de lengte van de reden', AANVRAAG, REDEN],
  ])('%s', async (_wat, eerste, tweede) => {
    const lijst = await venster('tok-planner');
    const ervoor = stand();
    // Elk van de twee is alleen al genoeg om te weigeren.
    for (const [maak, code, error] of [eerste, tweede]) expect(await bewaar('tok-planner', maak(lijst))).toEqual([code, { error }]);
    expect(await bewaar('tok-planner', tweede[0](eerste[0](lijst)))).toEqual([eerste[1], { error: eerste[2] }]);
    expect(stand()).toEqual(ervoor);
  });
});

// Tot 27-12 kon dat langs de lijst, en niet met de knop (PATCH). De diensten bleven dan verhuisd
// terwijl de ruil weer open stond: het bord toonde de ene, het rooster de andere.
describe('een goedgekeurde ruil gaat niet terug naar open', () => {
  const GOEDGEKEURD = { ...NIEUW, id: 's-g', status: 'approved', decidedAt: '2026-06-10T08:00:00Z', shiftDate: '2026-07-08', shiftLine: '12' };
  const ONGELDIG = [400, { error: 'Ongeldige status.' }];
  const wijzig = async (token: string, naar: string) => bewaar(token, (await venster(token)).map((s) => (s.id === 's-g' ? { ...s, status: naar } : s)));
  const zaai = (naar: string) => {
    mem.swaps = [mem.swaps[0], { ...GOEDGEKEURD, status: naar }];
    mem.planning = mem.planning.map((r: any) => (r.id === 'sh-c' ? { ...r, driverId: naar === 'approved' ? '4' : '3' } : r));
  };

  it.each([['tok-planner', 'pending'], ['tok-admin', 'pending'], ['tok-admin', 'iets-anders']])('%s, naar "%s": geweigerd zoals bij de knop, en er verandert niets', async (token, naar) => {
    zaai('approved');
    const ervoor = stand();
    expect(await wijzig(token, naar)).toEqual(ONGELDIG);
    const knop = await api('PATCH', '/api/swaps/s-g', { token, body: { status: naar, ifStatus: 'approved' } });
    expect([knop.status, knop.json]).toEqual(ONGELDIG);
    expect(stand()).toEqual(ervoor);
  });

  it('de lijst met die goedgekeurde ruil erin bewaren kan gewoon, en annuleren zet de dienst terug', async () => {
    zaai('approved');
    const ervoor = stand();
    expect(await wijzig('tok-planner', 'approved')).toEqual(GELUKT);
    expect(stand()).toEqual(ervoor);
    expect(await wijzig('tok-planner', 'cancelled')).toEqual(GELUKT);
    expect([status('s-g'), mem.planning.find((r: any) => r.id === 'sh-c')?.driverId]).toEqual(['cancelled', '3']);
  });

  it('een aanvraag die nog niet goedgekeurd is kan langs de lijst nog altijd terug naar open: daar verhuisde niets', async () => {
    zaai('accepted');
    expect(await wijzig('tok-planner', 'pending')).toEqual(GELUKT);
    expect(status('s-g')).toBe('pending');
  });
});

describe('een lijst dienstruilen bewaren: een stap mislukt', () => {
  it('verwijderen lukt niet: het logboek zegt dan ook niet dat de ruil weg is', async () => {
    const lijst = (await venster('tok-admin')).filter((s) => s.id !== 's-2');
    storing('saveSwapsData');
    expect(await bewaar('tok-admin', lijst)).toEqual(MISLUKT);
    expect([acties(), status('s-2')]).toEqual([[], 'pending']);
  });

  it('het logboek van een beslissing lukt niet: het antwoord zegt dat het mislukte, en de volgende ruil is niet aangeraakt', async () => {
    const lijst = (await venster('tok-admin')).map((s) => ({ ...s, status: 'rejected' }));
    storing('logActivity');
    expect(await bewaar('tok-admin', lijst)).toEqual(MISLUKT);
    expect([status('s-1'), status('s-2')]).toEqual(['rejected', 'pending']);
  });

  it('het logboek van een nieuwe aanvraag lukt niet: het antwoord zegt dat het mislukte, en er vertrekt geen melding of mail', async () => {
    const lijst = await venster('tok-a');
    storing('logActivity');
    expect(await bewaar('tok-a', [...lijst, NIEUW])).toEqual(MISLUKT);
    expect([mem.pushesSent, mem.emailsSent, status('s-n')]).toEqual([[], [], 'pending']);
  });
});
