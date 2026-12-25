import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { User, View } from '../types';
import { useAppData, type AppData } from './useAppData';

/**
 * De geladen gegevens als geheel: wat er bij het openen binnenkomt, is na afmelden weer weg,
 * en elke lijst die opnieuw opgehaald wordt, komt ook bij de schermen aan. De server is hier
 * een vaste lijst met antwoorden, alle gegevens zijn verzonnen.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const gebruiker = (id: string, name: string, role: User['role']): User => ({ id, name, role, employeeId: id, isActive: true });
const BEHEER = gebruiker('b1', 'Test Beheerder', 'admin');
const JAN = gebruiker('c1', 'Jan Voorbeeld', 'chauffeur');

/** Eén rij per lijst; `nr` maakt de tweede keer een ander antwoord. */
const antwoorden = (nr: number): Record<string, unknown> => ({
  '/api/planning': [{ id: `s${nr}`, driverId: 'c1', line: '2101', date: '2026-12-22', startTime: '06:00', endTime: '14:00', busNumber: '', loopnr: '' }],
  '/api/leave': [{ id: `v${nr}`, userId: 'c1', type: 'betaald_verlof', status: 'pending', startDate: '2026-12-28', endDate: '2026-12-28', createdAt: '2026-12-01T08:00:00.000Z' }],
  '/api/updates': [{ id: `u${nr}`, title: 'Testbericht', content: 'Inhoud', date: '2026-12-01', category: 'algemeen', isUrgent: false }],
  '/api/meldingen': { meldingen: [{ id: `m${nr}`, title: 'Testmelding', body: '', createdAt: '2026-12-01T08:00:00.000Z', gelezenOp: null }], ongelezen: 1 },
  '/api/users': [gebruiker(`c${nr}`, 'Jan Voorbeeld', 'chauffeur')],
  '/api/swaps': [{ id: `r${nr}`, shiftId: 's1', requesterId: 'c1', status: 'pending', createdAt: '2026-12-01T08:00:00.000Z' }],
  '/api/planning-matrix/history': [{ id: `i${nr}`, createdAt: '2026-12-01T08:00:00.000Z', unknownCodes: [], unmatchedDrivers: [] }],
  '/api/coverage-gaps': { days: [{ date: '2026-12-22', dayType: 'schooldag', expected: 1, covered: 0, missing: [`210${nr}`] }], planningTot: '2026-12-31' },
  '/api/diversions': [{ id: `o${nr}`, line: '58', title: 'Werken', description: '', startDate: '2026-12-01' }],
  '/api/services': [{ id: `d${nr}`, serviceNumber: '2101', startTime: '06:00', endTime: '14:00' }],
  '/api/planning-codes': [{ code: `T${nr}`, description: 'Testcode', category: 'service' }],
  '/api/planning-matrix': [{ id: `p${nr}`, driverId: 'c1', source_date: '2026-12-22' }],
  '/api/activity': [{ id: `a${nr}`, createdAt: '2026-12-01T08:00:00.000Z', actorName: 'Test Beheerder', action: 'Proef', category: 'planning', details: '' }],
  '/api/activity/logins': { logins: [] },
  '/api/activity/presence': { sessies: [{ userId: 'c1', naam: 'Jan Voorbeeld', rol: 'chauffeur', van: '2026-12-21T08:00:00.000Z', tot: '2026-12-21T08:10:00.000Z' }] },
  '/api/user-expiries': [{ userId: 'c1', soort: 'code95', validUntil: '2027-01-05' }],
  '/api/devices': [{ userId: 'c1', name: 'Testtoestel', createdAt: '2026-12-01T08:00:00.000Z', status: 'pending' }],
  '/api/documents': [{ id: `f${nr}`, uploadedAt: '2026-12-01T08:00:00.000Z' }],
  '/api/planning-notes': [{ date: '2026-12-22', note: 'Testnotitie' }],
  '/api/verlof/feestdagen': { extra: [{ id: `x${nr}`, datum: '2026-12-24', naam: 'Testdag' }] },
});

let server: Record<string, unknown>;
let gevraagd: string[];
/** Adressen die geen antwoord geven zolang de test loopt. */
let wachten: string[];
let data: AppData;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T10:00:00Z') });
  server = antwoorden(1);
  gevraagd = [];
  wachten = [];
  window.localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const pad = url.split('?')[0];
    gevraagd.push(pad);
    if (wachten.includes(pad)) return new Promise<Response>(() => {});
    expect(server, 'geen antwoord voor dit adres').toHaveProperty([pad]);
    return Response.json(server[pad], { headers: { 'x-planning-tot': '2026-12-31' } });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); window.localStorage.clear(); });

function Proef({ user, view }: { user: User | null; view: View }) {
  data = useAppData({ session: null, currentUser: user, dataKlaar: !!user, currentView: view, showToast: () => {}, meldLaadfout: () => {} });
  return null;
}
const toon = (user: User | null, view: View = 'dashboard') => <Proef user={user} view={view} />;
/** De gegevens zonder de acties, elk als tekst om te vergelijken. */
const stand = () => new Map(Object.entries(data).filter(([, waarde]) => typeof waarde !== 'function').filter(([veld]) => veld !== 'acties').map(([veld, waarde]) => [veld, JSON.stringify(waarde)]));

describe('afmelden', () => {
  // De dekking, het uur van de laatste keer ophalen en de teller bij Documenten tellen hier niet mee.
  const NIET_NAGEKEKEN = ['coverageDays', 'dekkingTot', 'lastSyncedAt', 'unseenDocuments'];
  const LIJSTEN = ['diversions', 'feestdagenExtra', 'leaveRequests', 'meldingen', 'ongelezenMeldingen', 'shifts', 'swaps', 'updates', 'users'];

  it.each([
    { wie: 'een beheerder', user: BEHEER, ook: ['activityLog', 'pendingDevices', 'planningCodes', 'planningMatrixHistory', 'planningMatrixRows', 'services', 'vervaldata'] },
    { wie: 'een chauffeur', user: JAN, ook: ['myNotes'] },
  ])('maakt alles leeg wat $wie geladen had', async ({ user, ook }) => {
    const { rerender } = render(toon(null));
    const begin = stand();
    const anders = () => [...stand()].filter(([veld, waarde]) => waarde !== begin.get(veld)).map(([veld]) => veld);
    rerender(toon(user));
    await act(async () => { await data.loadAppData(user, 'testsleutel', { wachtOpAlles: true }); });
    expect(anders()).toEqual(expect.arrayContaining([...LIJSTEN, ...ook]));

    act(() => { data.resetAll(); });
    rerender(toon(null));
    await act(async () => {});
    expect(anders().filter((veld) => !NIET_NAGEKEKEN.includes(veld))).toEqual([]);
  });

  it('maakt ook leeg wat het scherm Activiteit zelf ophaalt', async () => {
    const { rerender } = render(toon(BEHEER, 'activiteit'));
    await act(async () => {});
    expect(data.aanwezigheid).toHaveLength(1);
    expect(data.activityLog).toHaveLength(1);

    act(() => { data.resetAll(); });
    rerender(toon(null, 'activiteit'));
    await act(async () => {});
    expect(data.aanwezigheid).toEqual([]);
    expect(data.activityLog).toEqual([]);
  });
});

describe('opnieuw ophalen', () => {
  const OPNIEUW: Array<[keyof AppData, string, () => Promise<unknown>]> = [
    ['shifts', '/api/planning', () => data.fetchPlanning()],
    ['leaveRequests', '/api/leave', () => data.fetchLeave()],
    ['swaps', '/api/swaps', () => data.fetchSwaps()],
    ['users', '/api/users', () => data.fetchUsers()],
    ['updates', '/api/updates', () => data.fetchUpdates()],
    ['diversions', '/api/diversions', () => data.fetchDiversions()],
    ['services', '/api/services', () => data.fetchServices()],
    ['planningMatrixRows', '/api/planning-matrix', () => data.fetchPlanningMatrix()],
    ['planningMatrixHistory', '/api/planning-matrix/history', () => data.fetchPlanningMatrixHistory()],
    ['planningCodes', '/api/planning-codes', () => data.fetchPlanningCodes()],
    ['activityLog', '/api/activity', () => data.fetchActivityLog()],
  ];

  it.each(OPNIEUW)('brengt een gewijzigde lijst tot bij de schermen: %s', async (veld, adres, haal) => {
    render(toon(BEHEER));
    await act(async () => { await data.loadAppData(BEHEER, 'testsleutel', { wachtOpAlles: true }); });
    expect(data[veld]).toEqual(server[adres]);
    server[adres] = antwoorden(2)[adres];
    await act(async () => { await haal(); });
    expect(data[veld]).toEqual(server[adres]);
  });

  it('brengt nieuwe meldingen en een andere dekking tot bij de schermen', async () => {
    render(toon(BEHEER));
    await act(async () => { await data.loadAppData(BEHEER, 'testsleutel', { wachtOpAlles: true }); });
    server = antwoorden(2);
    await act(async () => { await data.fetchMeldingen(); });
    expect(data.meldingen.map((m) => m.id)).toEqual(['m2']);
    await act(async () => { await data.refreshCoverageGaps(); });
    expect(data.coverageDays?.map((d) => d.missing)).toEqual([['2102']]);
  });
});

describe('een scherm rechtstreeks openen', () => {
  it('vraagt voor Contacten de namen meteen, zonder op het rooster te wachten', async () => {
    wachten = ['/api/planning', '/api/leave'];
    render(toon(JAN, 'contacten'));
    await act(async () => { void data.loadAppData(JAN, 'testsleutel'); });
    expect(gevraagd).toEqual(expect.arrayContaining(['/api/planning', '/api/leave']));
    expect(gevraagd).toContain('/api/users');
    expect(data.isInitialLoad).toBe(true);
    expect(data.users.map((u) => u.name)).toEqual(['Jan Voorbeeld']);
  });
});
