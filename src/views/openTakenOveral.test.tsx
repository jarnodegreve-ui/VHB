import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AppDataProvider } from '../app/AppDataContext';
import type { AppData } from '../app/useAppData';
import { WerkvoorraadMenu } from '../components/WerkvoorraadMenu';
import { berekenWerkvoorraad, WERK_SOORTEN, werkvoorraadItems, type WerkSoort } from '../lib/werkvoorraad';
import type { Diversion, LeaveRequest, PlanningMatrixImportHistory, Shift, SwapRequest, User } from '../types';
import { PlannerDashboardWidgets } from './PlannerDashboardWidgets';

/**
 * Elke soort open taak staat op twee plaatsen als rij: in het menu Open taken in de topbar en
 * in het paneel Open taken op het dashboard. Per soort staat hieronder een geval waarin alleen
 * dat openstaat. Komt er een soort bij, dan hoort hier haar geval bij, met een rij op beide
 * plaatsen. Vaste klok (maandag 21 december 2026, 11 uur), verzonnen gegevens.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const VANDAAG = '2026-12-21';
const gebruiker = (id: string, name: string, role: User['role'] = 'chauffeur'): User => ({ id, name, role, employeeId: id, isActive: true });
const PLANNER = gebruiker('p1', 'Test Planner', 'planner');
const USERS = [PLANNER, gebruiker('c1', 'Anna Voorbeeld'), gebruiker('c2', 'Bert Voorbeeld')];
const naamVan = (id: string) => USERS.find((u) => u.id === id)?.name ?? 'Onbekend';
const dienst = (driverId: string, date: string, line: string): Shift => ({ id: `${driverId}-${date}`, driverId, line, date, startTime: '06:00', endTime: '14:00', busNumber: '', loopnr: '' });
/** Een dienst ver vooruit: de geladen planning loopt dan ruim door. */
const VER = dienst('c2', '2027-03-01', '2607');
const verlof = (status: LeaveRequest['status'], type: LeaveRequest['type']): LeaveRequest =>
  ({ id: 'v1', userId: 'c1', type, status, startDate: VANDAAG, endDate: VANDAAG, createdAt: '2026-12-20T08:00:00.000Z' });
const ruil: SwapRequest = { id: 'r1', shiftId: 's1', requesterId: 'c1', targetDriverId: 'c2', status: 'pending', swapType: 'ruil', createdAt: '2026-12-20T08:00:00.000Z' };
const importVan = (createdAt: string, unknownCodes: string[]): PlanningMatrixImportHistory =>
  ({ id: 'i1', createdAt, unknownCodes, unmatchedDrivers: [], importedDays: 28, detectedDrivers: 2, generatedShifts: 40, matchedServices: 40, skippedAbsences: 0 });

type Invoer = Omit<Parameters<typeof berekenWerkvoorraad>[0], 'now' | 'users'>;
const NIETS: Invoer = { shifts: [VER], leaveRequests: [], swaps: [], matrixHistory: [], coverageDays: [], vervaldata: [], pendingDevices: [] };

const GEVALLEN: Record<WerkSoort, Array<{ geval: string; invoer: Partial<Invoer>; menu: string; dashboard: string }>> = {
  verlof: [{ geval: 'een verlofaanvraag', invoer: { leaveRequests: [verlof('pending', 'betaald_verlof')] }, menu: '1 verlofaanvraag', dashboard: 'Verlofaanvraag · Anna Voorbeeld' }],
  ruil: [{ geval: 'een dienstruil', invoer: { swaps: [ruil] }, menu: '1 ruilverzoek', dashboard: 'Dienstruil · Anna Voorbeeld → Bert Voorbeeld' }],
  herverdelen: [{
    geval: 'een dienst van iemand die ziek is', invoer: { shifts: [VER, dienst('c1', VANDAAG, '2101')], leaveRequests: [verlof('approved', 'ziekte')] },
    menu: '1 dienst te herverdelen', dashboard: '1 dienst nog niet herverdeeld, Anna Voorbeeld',
  }],
  dekking: [{ geval: 'een open dienst', invoer: { coverageDays: [{ date: '2026-12-22', dayType: 'schooldag', expected: 2, covered: 1, missing: ['2203'] }] }, menu: 'Open diensten op 1 dag', dashboard: '1 open dienst, ' }],
  toestellen: [{ geval: 'een wachtend toestel', invoer: { pendingDevices: [{ userId: 'c1', name: 'Testtoestel', createdAt: '2026-12-20T08:00:00.000Z' }] }, menu: '1 toestel wacht op goedkeuring', dashboard: 'Toestel wacht op goedkeuring · Anna Voorbeeld' }],
  vervaldata: [{ geval: 'een datum die vervalt', invoer: { vervaldata: [{ userId: 'c1', soort: 'code95', validUntil: '2027-01-05' }] }, menu: '1 vervaldatum binnen 30 dagen', dashboard: 'Code 95 · Anna Voorbeeld' }],
  planning: [
    { geval: 'een planning die lang niet bijgewerkt is', invoer: { matrixHistory: [importVan('2026-12-10T08:00:00.000Z', [])] }, menu: 'Planning al 11 dagen niet bijgewerkt', dashboard: 'Planning al 11 dagen niet bijgewerkt' },
    { geval: 'een planning die bijna op is', invoer: { shifts: [dienst('c2', '2026-12-24', '2607')] }, menu: 'Planning t/m ', dashboard: 'Planning geladen t/m ' },
    { geval: 'een import met aandachtspunten', invoer: { matrixHistory: [importVan('2026-12-20T08:00:00.000Z', ['XX1'])] }, menu: 'Laatste import: 1 aandachtspunt', dashboard: 'Laatste import heeft aandachtspunten' },
  ],
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T10:00:00Z') });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ drivers: [], cells: {} })));
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const dashboard = async (invoer: Invoer, diversions: Diversion[] = [], diversionsGeladen = true) => {
  const { matrixHistory, ...rest } = invoer;
  const gegevens = {
    ...rest, users: USERS, planningMatrixHistory: matrixHistory, diversions, diversionsGeladen, updates: [],
    planningMatrixRows: [], planningMatrixGeladen: true, activityLog: [], activityLogGeladen: true, dekkingTot: null, isInitialLoad: false,
  } as unknown as AppData;
  render(<AppDataProvider value={gegevens}><PlannerDashboardWidgets currentUser={PLANNER} onNavigate={() => {}} /></AppDataProvider>);
  await act(async () => {});
};

describe('elke soort open taak', () => {
  it('heeft hieronder haar geval', () => {
    expect(Object.keys(GEVALLEN).sort()).toEqual([...WERK_SOORTEN].sort());
  });

  describe.each(WERK_SOORTEN.flatMap((soort) => (GEVALLEN[soort] ?? []).map((g) => ({ soort, ...g }))))('$soort: $geval', ({ soort, invoer, menu, dashboard: opDashboard }) => {
    const alles = { ...NIETS, ...invoer };
    const voorraad = () => berekenWerkvoorraad({ ...alles, users: USERS, now: new Date() });

    it('telt als één open taak van die soort', () => {
      expect(voorraad().attentionCount).toBe(1);
      expect(werkvoorraadItems(voorraad(), { naamVan, now: new Date(), formatDag: (iso) => iso }).map((item) => item.soort)).toEqual([soort]);
    });

    it('staat als rij in het menu', () => {
      render(<WerkvoorraadMenu werkvoorraad={voorraad()} userNaam={naamVan} onNavigate={() => {}} />);
      fireEvent.click(screen.getByRole('button', { name: 'Open taken (1)' }));
      const rijen = within(screen.getByRole('menu', { name: 'Open taken' })).getAllByRole('menuitem').map((rij) => rij.textContent!);
      expect(rijen).toHaveLength(2);
      expect(rijen[0].slice(0, menu.length)).toBe(menu);
      expect(rijen[1]).toBe('Volledig overzicht');
    });

    it('staat als rij op het dashboard', async () => {
      await dashboard(alles);
      const paneel = screen.getByRole('heading', { name: 'Open taken' }).closest<HTMLElement>('.surface-card')!;
      const rijen = within(paneel).getAllByRole('button').map((rij) => rij.textContent!);
      expect(rijen).toHaveLength(2);
      expect(rijen[0].slice(0, opDashboard.length)).toBe(opDashboard);
      expect(rijen[1]).toBe('Volledig overzicht');
    });
  });
});

describe('de tegel Omleidingen op het dashboard', () => {
  const omleiding = (id: string, startDate: string, endDate: string): Diversion => ({ id, line: '58', title: `Werken ${id}`, description: '', startDate, endDate });
  const tegel = () => screen.getByRole('button', { name: /^Omleidingen/ });

  it('telt alleen wat vandaag loopt', async () => {
    await dashboard(NIETS, [omleiding('voorbij', '2026-12-01', '2026-12-20'), omleiding('loopt', '2026-12-20', '2026-12-31'), omleiding('komt', '2026-12-22', '2026-12-31')]);
    expect(tegel().textContent).toBe('Omleidingen1actieve omleiding');
  });

  it('toont geen getal zolang de omleidingen er niet zijn', async () => {
    await dashboard(NIETS, [], false);
    expect(tegel().textContent).toContain('omleidingen laden');
    expect(tegel().textContent).not.toMatch(/\d/);
  });
});
