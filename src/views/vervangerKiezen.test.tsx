import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AppDataProvider } from '../app/AppDataContext';
import type { AppData } from '../app/useAppData';
import type { LeaveRequest, Shift, User } from '../types';
import { ZiekteView } from './admin/ZiekteView';
import { PlannerDashboardWidgets } from './PlannerDashboardWidgets';

/**
 * Een vervanger kiezen voor een zieke chauffeur kan op twee plaatsen: in stap twee van de
 * ziekmelding op het dashboard, en in het detail van een melding op Ziekte. Beide lijsten
 * houden zich aan dezelfde afspraken. Elke test loopt daarom op allebei, langs het echte
 * scherm, met een vaste klok (maandag 21 december 2026, 11 uur) en verzonnen gegevens.
 * De melding loopt van maandag tot en met woensdag en de dienst staat op dinsdag: zo is de
 * dag van de dienst niet vandaag, en ook niet de eerste of de laatste dag van de melding.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

const MAANDAG = '2026-12-21';
const DAG = '2026-12-22';
const WOENSDAG = '2026-12-23';
const chauffeur = (id: string, name: string, isActive = true): User => ({ id, name, role: 'chauffeur', employeeId: id, isActive });
const BEHEER: User = { id: 'beheer', name: 'Test Beheerder', role: 'admin', employeeId: 'beheer', isActive: true };
const ZIEK = chauffeur('c1', 'Anna Voorbeeld');
const USERS = [
  BEHEER, ZIEK,
  chauffeur('c2', 'Bert Voorbeeld'),
  chauffeur('c3', 'Celia Voorbeeld'),
  chauffeur('c4', 'Dirk Voorbeeld'),
  chauffeur('c5', 'Els Voorbeeld', false),
];
const dienst = (id: string, driverId: string, line: string, date = DAG): Shift => ({ id, driverId, line, date, startTime: '14:00', endTime: '20:00', busNumber: '', loopnr: '' });
/** Alleen Dirk is dinsdag vrij. Op naam en op gewerkte dagen (maandag) komt Dirk net achteraan. */
const SHIFTS = [dienst('d1', 'c1', '2101'), dienst('d2', 'c3', '2607'), dienst('d3', 'c4', '2203', MAANDAG)];
const MELDING = { id: 'z1', userId: 'c1', type: 'ziekte', status: 'approved', startDate: MAANDAG, endDate: WOENSDAG, createdAt: '2026-12-21T06:00:00.000Z' } as LeaveRequest;
/** Bert kreeg via een wissel een schoolrit: dat staat op het bord, niet bij de diensten met uren. */
const BORD = { drivers: [], cells: { c2: { [DAG]: { code: 'EEK6', kind: 'service', label: 'Schoolrit', segments: [], swapId: 'w1' } } } };

/** Laat het bord wachten tot de test het vrijgeeft. */
let laatBordLos: () => void;
let wissels: unknown[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T10:00:00Z') });
  wissels = [];
  const poort = new Promise<void>((los) => { laatBordLos = los; });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/month-planning?')) { await poort; return Response.json(BORD); }
    if (url === '/api/admin/shift-swap') { wissels.push(JSON.parse(String(init?.body))); return Response.json({ success: true }); }
    return Response.json({ reeksen: [] });
  }));
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(async () => {
  laatBordLos();
  await act(async () => {});
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const gegevens = (extra: Partial<AppData>) => ({
  users: USERS, shifts: SHIFTS, leaveRequests: [], swaps: [], diversions: [], diversionsGeladen: true, updates: [],
  planningMatrixRows: [], planningMatrixGeladen: true, planningMatrixHistory: [], activityLog: [], activityLogGeladen: true,
  coverageDays: [], vervaldata: [], pendingDevices: [], dekkingTot: null, isInitialLoad: false, lastSyncedAt: null,
  reportSick: vi.fn(async () => true), fetchPlanning: vi.fn(async () => {}), fetchSwaps: vi.fn(async () => {}), refreshCoverageGaps: vi.fn(async () => {}),
  ...extra,
} as unknown as AppData);
const klik = (naam: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole('button', { name: naam })); });

/** Toont het scherm. `planningErbij` = later in de test komt ook de planning zelf binnen. */
const toon = (scherm: (data: AppData) => React.ReactNode, extra: Partial<AppData>) => {
  const data = gegevens(extra);
  const { rerender } = render(<AppDataProvider value={data}>{scherm(data)}</AppDataProvider>);
  const verder = { ...data, planningMatrixGeladen: true };
  return { planningErbij: () => rerender(<AppDataProvider value={verder}>{scherm(verder)}</AppDataProvider>) };
};
const opDashboard = async (extra: Partial<AppData> = {}) => {
  const stand = toon(() => <PlannerDashboardWidgets currentUser={BEHEER} onNavigate={() => {}} />, extra);
  await klik('Ziek melden');
  fireEvent.change(screen.getByRole('combobox', { name: /^Chauffeur/ }), { target: { value: ZIEK.id } });
  const tot = screen.getByRole('textbox', { name: /^Tot en met/ });
  fireEvent.change(tot, { target: { value: '23/12/2026' } });
  fireEvent.blur(tot);
  await act(async () => { fireEvent.submit(screen.getByRole('dialog').querySelector('form')!); });
  return stand;
};
const opZiekte = async (extra: Partial<AppData> = {}) => {
  const stand = toon(
    ({ shifts }) => <ZiekteView user={BEHEER} users={USERS} leaveRequests={[MELDING]} shifts={shifts} onSickReport={async () => true} onSave={async () => true} />,
    { leaveRequests: [MELDING], ...extra },
  );
  await klik(/^Bekijk ziekmelding van Anna Voorbeeld/);
  return stand;
};
const lijst = (nummer = '2101', dag = '22/12/2026') => screen.getByRole<HTMLSelectElement>('combobox', { name: `Vervanger voor dienst ${nummer} op ${dag}` });
const keuzes = () => [...lijst().options].map((optie) => optie.textContent);
const bordErbij = async () => { laatBordLos(); await vi.waitFor(() => expect(lijst().disabled).toBe(false)); };

describe.each([['het dashboard', opDashboard], ['Ziekte', opZiekte]])('een vervanger kiezen op %s', (_plaats, open) => {
  it('toont de namen pas als het bord geladen is', async () => {
    await open();
    expect([lijst().disabled, keuzes()]).toEqual([true, ['Kandidaten laden…']]);
    await bordErbij();
    expect(keuzes()[0]).toBe('Kies een chauffeur…');
  });

  it('toont de namen pas als ook de planning zelf geladen is', async () => {
    const { planningErbij } = await open({ planningMatrixGeladen: false });
    laatBordLos();
    await act(async () => { await new Promise((klaar) => setTimeout(klaar, 0)); });
    expect([lijst().disabled, keuzes()]).toEqual([true, ['Kandidaten laden…']]);
    // Zonder nog te wachten: het bord was er dus al, alleen de planning ontbrak.
    planningErbij();
    expect([lijst().disabled, keuzes()[0]]).toEqual([false, 'Kies een chauffeur…']);
  });

  it('zet wie vrij is bovenaan, telt het bord mee en laat wie uit dienst is weg', async () => {
    await open();
    await bordErbij();
    // Dirk is vrij. Bert heeft op het bord een schoolrit en Celia rijdt zelf een dienst.
    expect(keuzes()).toEqual(['Kies een chauffeur…', 'Dirk Voorbeeld · vrij · 1 dag deze week', 'Bert Voorbeeld', 'Celia Voorbeeld']);
  });

  it('geeft bij Zet over de dag van de dienst, het nummer, de twee chauffeurs en de reden mee', async () => {
    await open();
    await bordErbij();
    fireEvent.change(lijst(), { target: { value: 'c4' } });
    await klik('Zet over');
    expect(wissels).toEqual([{ date: DAG, line: '2101', fromDriverId: 'c1', toDriverId: 'c4', reason: 'Ziekte' }]);
  });
});

describe('alles tegelijk verdelen op Ziekte', () => {
  it('geeft bij elke dienst haar eigen dag, nummer en vervanger mee', async () => {
    await opZiekte({ shifts: [...SHIFTS, dienst('d4', 'c1', '2405', WOENSDAG)] });
    await bordErbij();
    fireEvent.change(lijst(), { target: { value: 'c4' } });
    fireEvent.change(lijst('2405', '23/12/2026'), { target: { value: 'c2' } });
    await klik('Verdeel alles (2)');
    await klik('Verdeel alles');
    await vi.waitFor(() => expect(wissels).toHaveLength(2));
    expect(wissels).toEqual([
      { date: DAG, line: '2101', fromDriverId: 'c1', toDriverId: 'c4', reason: 'Ziekte' },
      { date: WOENSDAG, line: '2405', fromDriverId: 'c1', toDriverId: 'c2', reason: 'Ziekte' },
    ]);
  });
});
