// @vitest-environment node
import { api, invalidateUsersCache, KLOK_ISO, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Eén beslissing over één dienstruil, langs PATCH /api/swaps/:id: wie op een oude lijst beslist,
// welke reden van een weigering voorgaat, wat er gebeurt als iemand anders intussen beslist,
// wanneer de planning bekeken wordt, in welke volgorde de stappen gaan, wat er in het logboek
// en in het verzendlog van de mail komt, en wat het antwoord aan wie laat zien. Wie wat mag, en
// wat een gewone goedkeuring doet, staat in dienstruil.test.ts. Wat een beslissing in de
// planning verplaatst, staat in ruilDoorvoer.test.ts.
//
// Dienst 12 van 8 juli is van A (3), dienst 14 van 2 juli is van B (4). In een ruil geeft A
// dienst 12 en neemt A dienst 14.
const DAG = '2026-07-08';
const TERUGDAG = '2026-07-02';
/** Wie dienst 12 rijdt, en wie dienst 14. */
type Rijders = [string, string];
const VOOR: Rijders = ['3', '4'];
const NA: Rijders = ['4', '3'];

const ruil = (velden: Record<string, unknown> = {}): Record<string, any> => ({
  id: 's-d', shiftId: 'sh-c', requesterId: '3', targetDriverId: '4', status: 'accepted', reason: '', createdAt: '2026-06-12T08:00:00Z',
  swapType: 'ruil', shiftDate: DAG, shiftLine: '12', returnDate: TERUGDAG, returnCode: '14', ...velden,
});
const zetPlanning = ([dienst12, dienst14]: Rijders) => {
  mem.planning = [{ id: 'sh-c', driverId: dienst12, date: DAG, line: '12' }, { id: 'sh-b', driverId: dienst14, date: TERUGDAG, line: '14' }];
};
const wieRijdt = () => mem.planning.map((rij) => rij.driverId);
/** Een beslissing over die ene ruil. `lijst` is de stand die de lijst van wie beslist nog toont. */
const beslis = async (token: string, status: string, lijst: string = mem.swaps[0].status) => {
  const res = await api('PATCH', '/api/swaps/s-d', { token, body: { status, ifStatus: lijst } });
  return [res.status, res.json];
};
const logregel = (action: string, message: string, wie: [string, string] = ['Pieter Planner', 'planner']) => ({
  domain: 'swaps', action, message, entityType: 'swap', entityId: 's-d', actorName: wie[0], actorRole: wie[1], gelogdOp: KLOK_ISO,
});
/** Wat elke gebruiker te lezen krijgt, per gebruiker. */
const berichten = () => {
  const per: Record<string, string[]> = {};
  for (const p of mem.pushesSent) for (const id of p.userIds) (per[id] ??= []).push(p.payload.body);
  return per;
};
const NIET_TOEGESTAAN = { error: 'Niet toegestaan: je mag een aan jou gerichte, openstaande ruil accepteren of weigeren, of je eigen openstaande aanvraag intrekken.' };
/** Er is niets beslist: niets geschreven, niets gelogd en niets verstuurd. */
const NIETS = { wissels: [], log: [], meldingen: [], mails: [] };
const watGebeurde = () => ({ wissels: mem.swapStatusWissels, log: mem.activity, meldingen: mem.pushesSent, mails: mem.emailsSent });

beforeEach(() => {
  mem.users.push({ id: '5', name: 'Chauffeur C', email: 'c@vhb.be', role: 'chauffeur', isActive: true });
  invalidateUsersCache();
  mem.planningMatrix = [
    { id: 'm-1', source_date: DAG, day_type: 'week', assignments: { 'Chauffeur A': '12', 'Chauffeur B': 'vrij' }, raw_row: '' },
    { id: 'm-2', source_date: TERUGDAG, day_type: 'week', assignments: { 'Chauffeur A': 'vrij', 'Chauffeur B': '14' }, raw_row: '' },
  ];
  zetPlanning(VOOR);
  mem.activity = [];
});
let spionnen: Array<{ mockRestore: () => void }> = [];
afterEach(() => {
  for (const s of spionnen) s.mockRestore();
  spionnen = [];
});

describe('de lijst van wie beslist is verouderd', () => {
  it.each<[string, string, string, string, string, Rijders]>([
    // wat er gebeurt, wie, wat de lijst toont, de echte stand, de beslissing, en de planning
    ['de planner wijst af, en de collega ging net akkoord', 'tok-planner', 'pending', 'accepted', 'rejected', VOOR],
    ['de planner annuleert, en een ander keurde net goed', 'tok-planner', 'accepted', 'approved', 'cancelled', NA],
    ['de planner keurt goed, en de aanvrager trok net in', 'tok-planner', 'accepted', 'cancelled', 'approved', VOOR],
    ['een beheerder keurt goed, en de collega ging net akkoord', 'tok-admin', 'pending', 'accepted', 'approved', VOOR],
    ['een beheerder handelt een open aanvraag af, en een ander keurde net goed', 'tok-admin', 'pending', 'approved', 'completed', NA],
    ['de aanvrager trekt in, en de collega ging net akkoord', 'tok-a', 'pending', 'accepted', 'cancelled', VOOR],
    ['de aanvrager trekt in, en de planning keurde net goed', 'tok-a', 'accepted', 'approved', 'cancelled', NA],
    ['de collega gaat akkoord, en de aanvrager trok net in', 'tok-b', 'pending', 'cancelled', 'accepted', VOOR],
  ])('%s: het antwoord noemt de echte stand, en er verandert niets', async (_wat, token, lijst, echt, naar, planning) => {
    mem.swaps = [ruil({ status: echt })];
    zetPlanning(planning);
    expect(await beslis(token, naar, lijst)).toEqual([409, { error: `Deze ruil is intussen al '${echt}', de lijst is ververst.`, currentStatus: echt }]);
    expect(mem.swaps).toEqual([ruil({ status: echt })]);
    expect([wieRijdt(), mem.planningToestandLezingen]).toEqual([planning, 0]);
    expect(watGebeurde()).toEqual(NIETS);
  });
});

describe('wie niets met de ruil te maken heeft, en een ruil die weg is', () => {
  it.each([
    ['tok-a', 'pending', 'accepted'],
    ['tok-a', 'pending', 'rejected'],
    ['tok-a', 'pending', 'cancelled'],
    ['tok-a', 'accepted', 'cancelled'],
    ['tok-a', 'accepted', 'approved'],
    ['tok-a', 'approved', 'cancelled'],
    // Een technieker hoort niet bij de planning: wat een planner of beheerder wel mag, mag die niet.
    ['tok-tech', 'pending', 'rejected'],
    ['tok-tech', 'accepted', 'approved'],
    ['tok-tech', 'accepted', 'cancelled'],
    ['tok-tech', 'approved', 'rejected'],
    ['tok-tech', 'approved', 'cancelled'],
    ['tok-tech', 'approved', 'completed'],
  ])('%s kan de ruil van twee anderen niet van %s op %s zetten', async (token, van, naar) => {
    mem.users.push({ id: '6', name: 'Tom Technieker', email: 'tech@vhb.be', role: 'technieker', isActive: true });
    // Zonder goedgekeurd toestel zou de server de technieker al om het toestel weigeren.
    mem.devices.push({ userId: '6', deviceToken: 'dev-ok', name: 'Tablet', status: 'approved', createdAt: '', lastSeenAt: '', approvedAt: '', approvedBy: 'auto' });
    invalidateUsersCache();
    const planning: Rijders = van === 'approved' ? ['5', '4'] : ['4', '5'];
    const vanAnderen = ruil({ status: van, requesterId: '4', targetDriverId: '5' });
    mem.swaps = [vanAnderen];
    zetPlanning(planning);
    expect(await beslis(token, naar)).toEqual([403, NIET_TOEGESTAAN]);
    expect([mem.swaps, wieRijdt()]).toEqual([[vanAnderen], planning]);
    expect(watGebeurde()).toEqual(NIETS);
  });

  it('een ruil die net weg is: het antwoord zegt dat, en een andere ruil over dezelfde dienst blijft zoals hij was', async () => {
    mem.swaps = [ruil({ id: 's-e' })];
    expect(await beslis('tok-planner', 'approved')).toEqual([404, { error: 'Deze dienstruil bestaat niet (meer), mogelijk net ingetrokken.' }]);
    expect(mem.swaps).toEqual([ruil({ id: 's-e' })]);
    expect([wieRijdt(), watGebeurde()]).toEqual([VOOR, NIETS]);
  });
});

describe('een ruil met zichzelf', () => {
  it.each(['accepted', 'rejected'])('de aanvrager die ook de collega is, kan zijn eigen aanvraag niet op %s zetten', async (naar) => {
    mem.swaps = [ruil({ status: 'pending', targetDriverId: '3' })];
    expect(await beslis('tok-a', naar)).toEqual([403, NIET_TOEGESTAAN]);
    expect(mem.swaps).toEqual([ruil({ status: 'pending', targetDriverId: '3' })]);
    expect(watGebeurde()).toEqual(NIETS);
  });

  it('intrekken kan wel', async () => {
    mem.swaps = [ruil({ status: 'pending', targetDriverId: '3' })];
    expect((await beslis('tok-a', 'cancelled'))[0]).toBe(200);
    expect(mem.swaps[0].status).toBe('cancelled');
  });
});

describe('de planning geeft dezelfde stand nog eens op', () => {
  const EERDER = '2026-06-13T08:00:00Z';

  it.each(['tok-planner', 'tok-admin'])('%s: "pending" is geen beslissing', async (token) => {
    mem.swaps = [ruil({ status: 'pending' })];
    expect(await beslis(token, 'pending')).toEqual([400, { error: 'Ongeldige status.' }]);
    expect(mem.swaps).toEqual([ruil({ status: 'pending' })]);
    expect(watGebeurde()).toEqual(NIETS);
  });

  it.each<[string, string, Rijders, string]>([
    ['accepted', 'Dienstruil geaccepteerd', VOOR, EERDER],
    ['rejected', 'Dienstruil afgewezen', VOOR, KLOK_ISO],
    ['cancelled', 'Dienstruil geannuleerd', VOOR, KLOK_ISO],
    ['completed', 'Dienstruil voltooid', NA, EERDER],
  ])('%s: er komt een logregel bij, en aan de diensten verandert er niets', async (stand, actie, planning, beslismoment) => {
    mem.swaps = [ruil({ status: stand, decidedAt: EERDER })];
    zetPlanning(planning);
    expect((await beslis('tok-planner', stand))[0]).toBe(200);
    expect(mem.swaps).toEqual([ruil({ status: stand, decidedAt: beslismoment })]);
    expect(wieRijdt()).toEqual(planning);
    expect(mem.activity).toEqual([logregel(actie, `Chauffeur A, dienstruil (${stand} → ${stand}).`)]);
  });

  // Tot 27-12 schreef dit een nieuw beslismoment, een tweede logregel en een tweede melding. Dat
  // moment bepaalt welke van twee ruilen over dezelfde dienst de latere is.
  it.each(['tok-planner', 'tok-admin'])('%s keurt goed wat al goedgekeurd is: er gebeurt niets', async (token) => {
    mem.swaps = [ruil({ status: 'approved', decidedAt: EERDER })];
    zetPlanning(NA);
    const [code, body] = await beslis(token, 'approved');
    expect([code, body.success, body.swap.status, body.swap.decidedAt]).toEqual([200, true, 'approved', EERDER]);
    expect(mem.swaps).toEqual([ruil({ status: 'approved', decidedAt: EERDER })]);
    expect(wieRijdt()).toEqual(NA);
    expect(watGebeurde()).toEqual(NIETS);
  });

  it('een akkoord dat de planner nog eens bewaart, gaat ook naar de andere beslissers, niet naar de planner zelf', async () => {
    mem.swaps = [ruil()];
    expect((await beslis('tok-planner', 'accepted'))[0]).toBe(200);
    expect(berichten()).toEqual({
      1: ['Chauffeur B accepteerde de ruil van Chauffeur A: dienst 12 op wo 08/07 tegen dienst 14 op do 02/07. Rij- en rusttijden checken.'],
      3: ['Chauffeur B accepteerde je ruil van wo 08/07 (dienst 12), de planning moet nog goedkeuren.'],
      4: ['Je accepteerde de ruil van wo 08/07 (dienst 12), de planning moet nog goedkeuren.'],
    });
  });
});

describe('meer dan één reden om niet goed te keuren', () => {
  const ziek = () => { mem.leave.push({ id: 'l-ziek', userId: '4', startDate: DAG, endDate: DAG, type: 'ziekte', status: 'approved', comment: '', createdAt: '2026-06-14T08:00:00Z' }); };
  const VEROUDERD = 'Deze dienst staat niet meer op naam van de aanvrager, de planning is intussen gewijzigd. Vernieuw de pagina en beoordeel opnieuw.';
  const ZIEK = 'Chauffeur B is ziek gemeld op 08/07/2026, deze ruil kan niet doorgaan.';

  it.each<[string, () => void, string]>([
    ['de dienst is van een derde en de collega is ziek: het gaat over de dienst', () => { zetPlanning(['5', '4']); ziek(); }, VEROUDERD],
    ['de collega is ziek en rijdt die dag al een andere dienst: het gaat over de ziekte', () => { ziek(); mem.planning.push({ id: 'sh-e', driverId: '4', date: DAG, line: '15' }); }, ZIEK],
  ])('%s', async (_wat, zet, reden) => {
    mem.swaps = [ruil()];
    zet();
    // Een weigering met uitleg: de melding blijft tien seconden staan, en dat zegt de server.
    expect(await beslis('tok-planner', 'approved')).toEqual([409, { error: reden, duurMs: 10_000 }]);
    expect(mem.swaps).toEqual([ruil()]);
    expect(watGebeurde()).toEqual(NIETS);
  });

  it('staat de ruil al in de planning, dan houdt een zieke collega de goedkeuring niet meer tegen', async () => {
    mem.swaps = [ruil()];
    zetPlanning(NA);
    ziek();
    expect((await beslis('tok-planner', 'approved'))[0]).toBe(200);
    expect([mem.swaps[0].status, wieRijdt()]).toEqual(['approved', NA]);
  });
});

describe('iemand anders beslist terwijl deze beslissing nog bezig is', () => {
  it.each<[string, string, string, string, string, Rijders]>([
    // wat er gebeurt, de stand, de beslissing, de stap die dan loopt, wat de ander beslist, en de planning
    ['goedkeuren, en de aanvrager trekt in terwijl het verlof gelezen wordt', 'accepted', 'approved', 'getLeaveData', 'cancelled', VOOR],
    ['goedkeuren, en de aanvrager trekt in terwijl de diensten verhuizen', 'accepted', 'approved', 'applySwapToPlanning', 'cancelled', VOOR],
    ['annuleren, en een ander handelt af terwijl de diensten teruggaan', 'approved', 'cancelled', 'revertSwapFromPlanning', 'completed', NA],
  ])('%s: de ander was eerst, en de planning staat zoals ervoor', async (_wat, van, naar, stap, ander, planning) => {
    mem.swaps = [ruil({ status: van })];
    zetPlanning(planning);
    const opslag: any = await import('../../api/_lib/storage.js');
    const gewoon = opslag[stap];
    spionnen.push(vi.spyOn(opslag, stap).mockImplementation(async (...args: any[]) => {
      mem.swaps = [ruil({ status: ander })];
      return gewoon(...args);
    }));
    expect(await beslis('tok-planner', naar)).toEqual([409, { error: `Deze ruil is intussen al '${ander}', de lijst is ververst.`, currentStatus: ander }]);
    expect([mem.swaps, wieRijdt()]).toEqual([[ruil({ status: ander })], planning]);
    expect([mem.activity, mem.pushesSent, mem.emailsSent]).toEqual([[], [], []]);
  });
});

describe('wanneer een beslissing kijkt of de ruil al in de planning staat', () => {
  it.each<[string, string, string, number]>([
    ['tok-planner', 'accepted', 'approved', 1],
    ['tok-planner', 'accepted', 'rejected', 1],
    ['tok-planner', 'pending', 'rejected', 1],
    ['tok-planner', 'accepted', 'cancelled', 0],
    ['tok-planner', 'approved', 'rejected', 0],
    ['tok-planner', 'approved', 'cancelled', 0],
    ['tok-planner', 'approved', 'completed', 0],
    ['tok-admin', 'pending', 'approved', 1],
    ['tok-admin', 'accepted', 'completed', 1],
    ['tok-b', 'pending', 'accepted', 0],
    ['tok-b', 'pending', 'rejected', 0],
    ['tok-a', 'accepted', 'cancelled', 0],
  ])('%s, van %s naar %s: %i keer', async (token, van, naar, keer) => {
    mem.swaps = [ruil({ status: van })];
    zetPlanning(van === 'approved' ? NA : VOOR);
    expect((await beslis(token, naar))[0]).toBe(200);
    expect(mem.planningToestandLezingen).toBe(keer);
  });
});

describe('het logboek, de melding en de mail', () => {
  it('een beheerder handelt een open aanvraag af die al in de planning staat: alleen de goedkeuring zegt dat', async () => {
    mem.swaps = [ruil({ status: 'pending' })];
    zetPlanning(NA);
    expect((await beslis('tok-admin', 'completed'))[0]).toBe(200);
    const ADMIN: [string, string] = ['Annelies Admin', 'admin'];
    expect(mem.activity).toEqual([
      logregel('Dienstruil goedgekeurd', 'Chauffeur A, dienstruil (pending → approved). wissel stond al in de planning (herstel na een eerdere halve doorvoer)', ADMIN),
      logregel('Dienstruil voltooid', 'Chauffeur A, dienstruil (approved → completed).', ADMIN),
    ]);
  });

  it('bestaat de aanvrager niet meer, dan staat zijn nummer in het logboek en leest de collega "je collega"', async () => {
    mem.swaps = [ruil()];
    mem.users = mem.users.filter((u) => u.id !== '3');
    invalidateUsersCache();
    expect((await beslis('tok-planner', 'approved'))[0]).toBe(200);
    expect(mem.activity.map((a) => a.message)).toEqual(['Onbekende gebruiker (3), dienstruil (accepted → approved). Planning doorgevoerd: dienst 12 op 08/07/2026: 1 rij(en) doorgevoerd; terugruil 14 op 02/07/2026: 1 rij(en) doorgevoerd.']);
    expect(berichten()['4']).toEqual(['Goedgekeurd: je rijdt dienst 12 op wo 08/07, je collega rijdt dienst 14 op do 02/07.']);
  });

  it.each<[string, 'push' | 'unshift']>([['achteraan', 'push'], ['vooraan', 'unshift']])('begint het nummer van de ene met dat van de andere (%s in de lijst), dan noemt de melding toch de juiste naam', async (_waar, zet) => {
    mem.users[zet]({ id: '33', name: 'Chauffeur D', email: 'd@vhb.be', role: 'chauffeur', isActive: true });
    invalidateUsersCache();
    mem.swaps = [ruil({ targetDriverId: '33' })];
    zetPlanning(['3', '33']);
    expect((await beslis('tok-planner', 'approved'))[0]).toBe(200);
    expect(berichten()).toEqual({
      3: ['Goedgekeurd: je rijdt dienst 14 op do 02/07, Chauffeur D rijdt dienst 12 op wo 08/07.'],
      33: ['Goedgekeurd: je rijdt dienst 12 op wo 08/07, Chauffeur A rijdt dienst 14 op do 02/07.'],
    });
  });

  it('gaat de collega akkoord, dan krijgt alleen wie nu planner of beheerder is een seintje', async () => {
    mem.users.push(
      { id: '6', name: 'Tom Technieker', email: 'tech@vhb.be', role: 'technieker', isActive: true },
      { id: '7', name: 'Vroegere Planner', email: 'vroeger@vhb.be', role: 'planner', isActive: false },
    );
    invalidateUsersCache();
    mem.swaps = [ruil({ status: 'pending' })];
    expect((await beslis('tok-b', 'accepted'))[0]).toBe(200);
    expect(mem.pushesSent.map((p) => p.userIds)).toEqual([['3'], ['1', '2']]);
  });

  it.each([['tok-planner', 'Pieter Planner'], ['tok-admin', 'Annelies Admin']])('%s: het verzendlog van de mail noemt wie besliste', async (token, naam) => {
    const { sendEmail } = await import('../../api/_lib/email.js');
    vi.mocked(sendEmail).mockClear();
    mem.swaps = [ruil()];
    expect((await beslis(token, 'rejected'))[0]).toBe(200);
    expect(vi.mocked(sendEmail).mock.calls.map(([mail]) => [mail.to, mail.door])).toEqual([[['a@vhb.be'], naam], [['b@vhb.be'], naam]]);
  });
});

describe('wat het antwoord laat zien', () => {
  const antwoord = async (token: string, van: string, naar: string) => (await api('PATCH', '/api/swaps/s-d', { token, body: { status: naar, ifStatus: van } })).json.swap;

  // B rijdt de avond voor dienst 12 tot 23:50. A begint de dag na dienst 14 om 06:00.
  const RUST_VAN_B = { wie: 'collega', datum: DAG, dienst: '12', rustVoor: 340, rustNa: null, teKort: true };
  const RUST_VAN_A = { wie: 'aanvrager', datum: TERUGDAG, dienst: '14', rustVoor: null, rustNa: 480, teKort: false };
  it.each<[string, string, string, string, unknown]>([
    ['de collega gaat akkoord: alleen de eigen rust', 'tok-b', 'pending', 'accepted', [RUST_VAN_B]],
    ['de planner bewaart dat akkoord nog eens: de rust van allebei', 'tok-planner', 'accepted', 'accepted', [RUST_VAN_B, RUST_VAN_A]],
    ['de aanvrager trekt in: niets meer na te rekenen', 'tok-a', 'pending', 'cancelled', undefined],
    ['de planner wijst af: niets meer na te rekenen', 'tok-planner', 'accepted', 'rejected', undefined],
  ])('%s', async (_wat, token, van, naar, rust) => {
    mem.swaps = [ruil({ status: van })];
    mem.planning = [
      { id: 'sh-c', driverId: '3', date: DAG, line: '12', startTime: '05:30', endTime: '13:00' },
      { id: 'sh-b', driverId: '4', date: TERUGDAG, line: '14', startTime: '14:00', endTime: '22:00' },
      { id: 'sh-laat', driverId: '4', date: '2026-07-07', line: '20', startTime: '16:00', endTime: '23:50' },
      { id: 'sh-vroeg', driverId: '3', date: '2026-07-03', line: '10', startTime: '06:00', endTime: '14:00' },
    ];
    const swap = await antwoord(token, van, naar);
    expect([swap.status, swap.rust]).toEqual([naar, rust]);
  });

  // De planning wees eerst af en zette de aanvraag daarna terug.
  const EERDER = '2026-06-13T08:00:00Z';
  it.each<[string, string, string, Record<string, unknown>, Record<string, unknown>]>([
    ['de collega leest dat het de planning was, zonder naam', 'tok-b', 'accepted', {}, { soort: 'geaccepteerd', door: 'collega' }],
    ['de aanvrager ook', 'tok-a', 'cancelled', {}, { soort: 'geannuleerd', door: 'aanvrager' }],
    ['een planner leest de naam', 'tok-planner', 'cancelled', { naam: 'Annelies Admin' }, { soort: 'geannuleerd', door: 'planner', naam: 'Pieter Planner' }],
  ])('het verloop: %s', async (_wat, token, naar, wie, stap) => {
    mem.swaps = [ruil({ status: 'pending' })];
    mem.activity = [{ ...logregel('Dienstruil afgewezen', 'Chauffeur A, dienstruil (pending → rejected).', ['Annelies Admin', 'admin']), gelogdOp: EERDER }];
    expect((await antwoord(token, 'pending', naar)).verloop).toEqual([
      { soort: 'geweigerd', op: EERDER, door: 'planner', van: 'pending', ...wie },
      { op: KLOK_ISO, van: 'pending', ...stap },
    ]);
  });
});

describe('de volgorde van een beslissing', () => {
  /** Laat elke stap even duren en noteert ze in volgorde. Een plus ervoor: ze begon terwijl er nog een liep.
   *  Zodra het adres begint te lezen voor zijn antwoord, moet alles klaar zijn. Dat telt als één stap. */
  const volgStappen = async () => {
    const stappen: string[] = [];
    let bezig = 0;
    const traag = (wat: string, gewoon: (...args: any[]) => any) => async (...args: any[]) => {
      if (wat !== 'antwoord' || !stappen.includes(wat)) stappen.push(bezig ? `+ ${wat}` : wat);
      bezig += 1;
      await new Promise((klaar) => setTimeout(klaar, 10));
      try { return await gewoon(...args); } finally { bezig -= 1; }
    };
    const volg = (laag: any, functie: string, wat: string) => {
      const gewoon = laag[functie];
      spionnen.push(vi.spyOn(laag, functie).mockImplementation(traag(wat, gewoon)));
    };
    const opslag = await import('../../api/_lib/storage.js');
    volg(opslag, 'applySwapToPlanning', 'planning');
    volg(opslag, 'revertSwapFromPlanning', 'planning');
    volg(opslag, 'schrijfSwapAlsStatus', 'stand');
    volg(opslag, 'logActivity', 'logboek');
    volg(opslag, 'getSwapsVenster', 'antwoord');
    volg(opslag, 'getSwapVerloopRegels', 'antwoord');
    volg(await import('../../api/_lib/push.js'), 'sendPushToUsers', 'melding');
    const sendEmail = vi.mocked((await import('../../api/_lib/email.js')).sendEmail);
    const gewoneMail = sendEmail.getMockImplementation()!;
    sendEmail.mockImplementation(traag('mail', gewoneMail));
    spionnen.push({ mockRestore: () => { sendEmail.mockImplementation(gewoneMail); } });
    return stappen;
  };

  it.each<[string, string, string, string, string[]]>([
    ['de planner keurt goed', 'tok-planner', 'accepted', 'approved', ['planning', 'planning', 'stand', 'logboek', 'melding', '+ melding', 'mail', '+ mail', 'antwoord']],
    ['een beheerder handelt een open aanvraag af', 'tok-admin', 'pending', 'completed', ['planning', 'planning', 'stand', 'logboek', 'melding', '+ melding', 'mail', '+ mail', 'logboek', 'antwoord']],
    ['de planner annuleert een goedgekeurde ruil', 'tok-planner', 'approved', 'cancelled', ['planning', 'stand', 'logboek', 'melding', '+ melding', 'mail', '+ mail', 'antwoord']],
    ['de planner wijst af, en de twee lezen dezelfde melding', 'tok-planner', 'accepted', 'rejected', ['stand', 'logboek', 'melding', 'mail', '+ mail', 'antwoord']],
    ['de collega gaat akkoord', 'tok-b', 'pending', 'accepted', ['stand', 'logboek', 'melding', 'melding', 'antwoord']],
    ['de aanvrager trekt in', 'tok-a', 'pending', 'cancelled', ['stand', 'logboek', 'melding', 'antwoord']],
  ])('%s, en pas als alles klaar is komt het antwoord', async (_wat, token, van, naar, volgorde) => {
    mem.swaps = [ruil({ status: van })];
    zetPlanning(van === 'approved' ? NA : VOOR);
    const stappen = await volgStappen();
    expect((await beslis(token, naar))[0]).toBe(200);
    expect(stappen).toEqual(volgorde);
  });
});
