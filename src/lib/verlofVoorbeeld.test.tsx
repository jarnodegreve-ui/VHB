import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { LeaveRequest, Shift, User } from '../types';

/**
 * De berekening achter het voorbeeld onder "Verlof aanvragen" en "Verlof registreren" (ronde 20A). Wat daarvan op het
 * scherm te zien is, ligt vast in src/views/LeaveManagementViewVoorbeeld.test.tsx. Hier staat wat je daar niet ziet:
 * het hele antwoord, dat de twee wegen voor de verloflimiet elkaar niet raken, en wat het scherm doorgeeft.
 */
vi.mock('./verlofVoorbeeld', { spy: true });
vi.mock('./api', () => ({
  apiJson: vi.fn(async (adres: string) => (adres === '/api/verlof/limieten' ? { standaard: 1, periodes: [] } : { dagen: [{ datum: '2026-11-17', aantal: 1 }] })),
  apiFetch: vi.fn(async () => new Response('{}', { status: 200 })),
}));

import { LeaveManagementView } from '../views/LeaveManagementView';
import { verlofVoorbeeld } from './verlofVoorbeeld';

const mens = (id: string, role: User['role'], extra: Partial<User> = {}): User => ({ id, name: `${id} Voorbeeld`, employeeId: id, role, isActive: true, ...extra });
const ANNA = mens('Anna', 'chauffeur', { verlofBudget: 20 });
const BERT = mens('Bert', 'chauffeur');
const FLOOR = mens('Floor', 'chauffeur', { section: 'Flexi' });
const TIM = mens('Tim', 'technieker');
const PLANNER = mens('Pia', 'planner');
const BEHEER = mens('Ada', 'admin');

let teller = 0;
const verlof = (wie: User, startDate: string, endDate = startDate, type: LeaveRequest['type'] = 'betaald_verlof'): LeaveRequest =>
  ({ id: `verlof-${++teller}`, userId: wie.id, startDate, endDate, type, status: 'approved', createdAt: '2026-01-05T08:00:00.000Z' });
const dienst = (wie: User, date: string, startTime: string, endTime: string): Shift =>
  ({ id: `dienst-${++teller}`, driverId: wie.id, date, line: '2101', startTime, endTime, busNumber: '', loopnr: '' });

type Invoer = Parameters<typeof verlofVoorbeeld>[0];
/** Alles ligt vast. De berekening wijzigt niets aan wat ze krijgt, anders valt ze hier om. */
const vast = <T,>(iets: T): T => {
  if (iets && typeof iets === 'object') Object.values(Object.freeze(iets)).forEach(vast);
  return iets;
};
/** Van maandag 16 tot en met vrijdag 20 november 2026. Een planner of beheerder rekent het uit voor Anna. */
const reken = (kijker: User, { leaveRequests = [], ...anders }: Partial<Invoer> = {}) => {
  const isPlanner = kijker === PLANNER || kijker === BEHEER;
  return verlofVoorbeeld(vast({
    startDate: '2026-11-16', endDate: '2026-11-20', type: 'betaald_verlof', isPlanner,
    user: kijker, users: [ANNA, BERT, FLOOR, TIM, PLANNER, BEHEER], aanvraagVoorId: isPlanner ? ANNA.id : kijker.id,
    leaveRequests, verlofRequests: leaveRequests.filter((r) => r.type !== 'ziekte'),
    shifts: [], limieten: { standaard: 1, periodes: [] }, bezettingServer: {}, ...anders,
  }));
};

describe('De berekening van het voorbeeld', () => {
  it('het hele antwoord: elke dag boven de limiet, en de diensten zelf en geen kopie', () => {
    const shifts = [dienst(ANNA, '2026-11-15', '08:00', '16:00'), dienst(ANNA, '2026-11-16', '08:00', '16:00'), dienst(BERT, '2026-11-17', '08:00', '16:00'),
      dienst(ANNA, '2026-11-20', '05:10', '08:40'), dienst(ANNA, '2026-11-20', '15:20', '18:50'), dienst(ANNA, '2026-11-21', '08:00', '16:00')];
    const antwoord = reken(PLANNER, {
      shifts,
      leaveRequests: [verlof(ANNA, '2026-03-02', '2026-03-19'), verlof(ANNA, '2026-04-13', '2026-04-17', 'ziekte'), verlof(BERT, '2026-11-13', '2026-11-23')],
      limieten: { standaard: 1, periodes: [{ id: 'dicht', naam: 'Dicht', van: '2026-11-18', tot: '2026-11-18', max: 0 }] },
    });
    expect(antwoord).toEqual({
      requestedDays: 5, budget: 20, gebruikt: 16, remainingAfter: -1, wouldExceed: true,
      conflictingShifts: [shifts[1], shifts[3], shifts[4]],
      bovenLimiet: [
        { dag: '2026-11-16', afwezig: 2, limiet: 1 }, { dag: '2026-11-17', afwezig: 2, limiet: 1 }, { dag: '2026-11-18', afwezig: 2, limiet: 0 },
        { dag: '2026-11-19', afwezig: 2, limiet: 1 }, { dag: '2026-11-20', afwezig: 2, limiet: 1 },
      ],
    });
    [shifts[1], shifts[3], shifts[4]].forEach((ingepland, i) => expect(antwoord!.conflictingShifts[i]).toBe(ingepland));
  });

  it('klein verlet gaat nooit boven het budget, ook niet als dat op is', () => {
    const leaveRequests = [verlof(ANNA, '2026-03-02', '2026-03-24')];
    expect(reken(ANNA, { leaveRequests })).toMatchObject({ gebruikt: 20, remainingAfter: -5, wouldExceed: true });
    expect(reken(ANNA, { leaveRequests, type: 'klein_verlet' })).toMatchObject({ gebruikt: 20, remainingAfter: -5, wouldExceed: false });
  });

  it.each([
    ['zonder begindatum', '', '2026-11-20'], ['zonder einddatum', '2026-11-16', ''], ['zonder datums', '', ''],
    ['met alleen een feestdag', '2026-11-11', '2026-11-11'], ['met alleen een zondag', '2026-11-15', '2026-11-15'], ['met het einde vóór het begin', '2026-11-20', '2026-11-16'],
  ])('%s is er geen voorbeeld', (_wat, startDate, endDate) => {
    for (const kijker of [ANNA, TIM, PLANNER, BEHEER]) expect(reken(kijker, { startDate, endDate })).toBeNull();
  });

  // Telkens vier kalenderdagen met één zondag of feestdag erin.
  it.each([
    ['het zomeruur', ['2026-03-27', '2026-03-28', '2026-03-29', '2026-03-30']],
    ['het winteruur', ['2026-10-23', '2026-10-24', '2026-10-25', '2026-10-26']],
    ['het nieuwe jaar', ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']],
  ])('over de overgang naar %s heen telt elke dag precies één keer', (_wat, dagen) => {
    for (const kijker of [ANNA, PLANNER]) {
      const antwoord = reken(kijker, { startDate: dagen[0], endDate: dagen[3], limieten: { standaard: 0, periodes: [] } })!;
      expect(antwoord.requestedDays).toBe(3);
      expect(antwoord.bovenLimiet).toEqual(dagen.map((dag) => ({ dag, afwezig: 1, limiet: 0 })));
    }
  });
});

describe('De twee wegen voor de verloflimiet', () => {
  it('allebei kijken ze elke dag na, ook van een periode van ruim twee maanden', () => {
    const lang = { startDate: '2026-11-16', endDate: '2027-01-22' }, bovenLimiet = [{ dag: '2027-01-22', afwezig: 2, limiet: 1 }];
    expect(reken(ANNA, { ...lang, bezettingServer: { '2027-01-22': 1 } })).toMatchObject({ bovenLimiet });
    expect(reken(PLANNER, { ...lang, leaveRequests: [verlof(BERT, '2027-01-22')] })).toMatchObject({ bovenLimiet });
  });

  it.each([['een planner', PLANNER], ['een beheerder', BEHEER]] as const)('%s rekent op de verlofrijen, nooit op de aantallen van de server', (_wie, kijker) => {
    const leaveRequests = [verlof(BERT, '2026-11-17')];
    const antwoord = reken(kijker, { leaveRequests })!;
    expect(antwoord.bovenLimiet).toEqual([{ dag: '2026-11-17', afwezig: 2, limiet: 1 }]);
    expect(reken(kijker, { leaveRequests, bezettingServer: { '2026-11-16': 5, '2026-11-17': 5 } })).toEqual(antwoord);
  });

  // Op 17 en 18 november is er volgens de server al iemand vrij, op de 18e is dat Anna zelf. Tim en Floor tellen niet
  // mee in de bezetting: voor hen is er geen limiet, wat de server ook antwoordt.
  it.each([
    ['een chauffeur', ANNA, [{ dag: '2026-11-17', afwezig: 2, limiet: 1 }]], ['een technieker', TIM, []], ['een flexi-jobber', FLOOR, []],
  ] as const)('%s krijgt nooit iets te zien door een rij van een ander', (_wie, kijker, bovenLimiet) => {
    const bezettingServer = { '2026-11-17': 1, '2026-11-18': 1 }, eigen = verlof(kijker, '2026-11-18');
    const antwoord = reken(kijker, { bezettingServer, leaveRequests: [eigen] })!;
    expect(antwoord).toMatchObject({ gebruikt: 1, bovenLimiet });
    // De server geeft het verlof van een ander niet. Stond het er toch, dan telt het nergens mee.
    const vanBert = verlof(BERT, '2026-11-16', '2026-11-20');
    expect(reken(kijker, { bezettingServer, leaveRequests: [vanBert, eigen] })).toEqual(antwoord);
    // Ook niet als de server nog geen enkel aantal gaf.
    expect(reken(kijker, { leaveRequests: [vanBert] })!.bovenLimiet).toEqual([]);
  });
});

describe('Wat het scherm aan de berekening geeft', () => {
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
  const doe = (wat: () => void) => act(async () => { wat(); await new Promise((klaar) => setTimeout(klaar)); });
  const knop = (naam: string) => [...document.querySelectorAll('button')].find((k) => (k.getAttribute('aria-label') ?? k.textContent!.trim()) === naam)!;
  const veld = (naam: string) => document.getElementById([...document.querySelectorAll<HTMLLabelElement>('[role="dialog"] label')].find((l) => l.textContent!.startsWith(naam))!.htmlFor)!;

  it.each([
    ['een chauffeur', ANNA], ['een technieker', TIM], ['een planner die registreert voor Anna', PLANNER], ['een beheerder die registreert voor Anna', BEHEER],
  ] as const)('%s: deze twaalf gegevens en geen andere, en wie een opmerking typt laat niets opnieuw uitrekenen', async (_wie, kijker) => {
    const staf = kijker === PLANNER || kijker === BEHEER, voor = staf ? ANNA : kijker;
    vi.useFakeTimers({ now: new Date('2026-11-05T10:00:00+01:00'), toFake: ['Date'] });
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
    const leaveRequests = [verlof(voor, '2026-03-02'), verlof(voor, '2026-03-03', '2026-03-04', 'ziekte')];
    // De lijsten gaan in hun geheel mee, ook met wie op pauze staat en met een dienst die voorbij is.
    const users = [ANNA, { ...BERT, isActive: false }, TIM, PLANNER, BEHEER];
    const shifts = [dienst(voor, '2026-10-17', '08:00', '16:00'), dienst(voor, '2026-11-17', '08:00', '16:00')];
    render(<LeaveManagementView user={kijker} users={users} leaveRequests={leaveRequests} shifts={shifts} onSave={vi.fn()} onDecide={vi.fn()} />);
    await doe(() => undefined);
    await doe(() => knop(staf ? 'Verlof registreren' : 'Verlof aanvragen').click());
    if (staf) await doe(() => fireEvent.change(veld('Chauffeur'), { target: { value: ANNA.id } }));
    await doe(() => document.querySelector<HTMLElement>('[role="dialog"] [data-iso="2026-11-16"]')!.click());
    await doe(() => document.querySelector<HTMLElement>('[role="dialog"] [data-iso="2026-11-17"]')!.click());

    const { calls } = vi.mocked(verlofVoorbeeld).mock;
    expect(calls.at(-1)![0]).toEqual({
      startDate: '2026-11-16', endDate: '2026-11-17', type: 'betaald_verlof', isPlanner: staf, user: kijker, users, aanvraagVoorId: voor.id,
      leaveRequests, verlofRequests: [leaveRequests[0]], shifts, limieten: { standaard: 1, periodes: [] }, bezettingServer: staf ? {} : { '2026-11-17': 1 },
    });
    // De opmerking laat niets opnieuw uitrekenen. Een andere soort wel, één keer.
    const keren = calls.length;
    await doe(() => fireEvent.change(veld('Opmerking'), { target: { value: 'Een opmerking' } }));
    expect((veld('Opmerking') as HTMLTextAreaElement).value).toBe('Een opmerking');
    expect(calls).toHaveLength(keren);
    await doe(() => fireEvent.change(veld('Type verlof'), { target: { value: 'klein_verlet' } }));
    expect(calls.slice(keren).map(([invoer]) => invoer.type)).toEqual(['klein_verlet']);
  });
});
