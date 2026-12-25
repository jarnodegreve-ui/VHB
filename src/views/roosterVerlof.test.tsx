import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { LeaveRequest, Shift, User } from '../types';
import { ScheduleView } from './ScheduleView';

/**
 * Verlof op het Rooster van een chauffeur: de waarschuwing op een dag waarop er naast
 * goedgekeurd verlof ook een dienst staat, en welk verlof een dag toont als er twee
 * aanvragen op vallen. Vaste klok (maandag 21 december 2026, 11 uur), verzonnen gegevens.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const JAN: User = { id: 'c1', name: 'Jan Voorbeeld', role: 'chauffeur', employeeId: 'c1', isActive: true };
const dienst = (date: string, line: string): Shift => ({ id: `d-${date}`, driverId: 'c1', line, date, startTime: '06:12', endTime: '14:30', busNumber: '', loopnr: '' });
const verlof = (id: string, status: LeaveRequest['status'], type: LeaveRequest['type'], startDate: string, endDate = startDate): LeaveRequest =>
  ({ id, userId: 'c1', status, type, startDate, endDate, createdAt: '2026-12-01T08:00:00.000Z' });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T10:00:00Z') });
  window.localStorage.clear();
  window.history.replaceState(null, '', '/rooster');
  // Het scherm vraagt alleen de opdrachten zonder uren op, en die zijn er hier niet.
  vi.stubGlobal('fetch', vi.fn(async () => Response.json([])));
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const open = async (shifts: Shift[], leaveRequests: LeaveRequest[]) => {
  render(<ScheduleView user={JAN} shifts={shifts} users={[JAN]} leaveRequests={leaveRequests} onRequestSwap={() => {}} />);
  await act(async () => {});
};

/** Tikt in de maandweergave op een dag. */
const kies = (dag: string) => fireEvent.click(screen.getByRole('button', { name: new RegExp(`, ${dag}(,|$)`) }));

describe('Rooster en verlof', () => {
  it('waarschuwt bij een dienst op een dag met goedgekeurd verlof, en alleen daar', async () => {
    await open(
      [dienst('2026-12-22', '2101'), dienst('2026-12-23', '2102'), dienst('2026-12-24', '2103')],
      [verlof('v1', 'approved', 'betaald_verlof', '2026-12-23'), verlof('v2', 'pending', 'betaald_verlof', '2026-12-24')],
    );
    const rijen = within(screen.getByRole('table', { name: 'Rooster' })).getAllByRole('row').slice(1);
    expect(rijen.map((rij) => [/210\d/.exec(rij.textContent!)?.[0], rij.textContent!.includes('Verlof-conflict'), rij.textContent!.includes('Je hebt hier verlof, bel de planner.')]))
      .toEqual([['2101', false, false], ['2102', true, true], ['2103', false, false]]);
  });

  it('toont het goedgekeurde verlof als er op dezelfde dag ook een aanvraag loopt', async () => {
    window.localStorage.setItem('vhb-rooster-weergave', 'maand');
    await open([dienst('2026-12-22', '2101')], [
      verlof('v1', 'pending', 'klein_verlet', '2026-12-28', '2026-12-29'),
      verlof('v2', 'approved', 'betaald_verlof', '2026-12-29'),
    ]);
    kies('maandag 28 december');
    expect(screen.getByText('Klein verlet, aangevraagd, wacht op de planner')).toBeTruthy();
    kies('dinsdag 29 december');
    expect(screen.getByText('Betaald verlof')).toBeTruthy();
    expect(screen.queryByText(/wacht op de planner/)).toBeNull();
  });

  it('toont ziekte als er op dezelfde dag ook goedgekeurd verlof is', async () => {
    window.localStorage.setItem('vhb-rooster-weergave', 'maand');
    await open([dienst('2026-12-22', '2101')], [
      verlof('v1', 'approved', 'betaald_verlof', '2026-12-28', '2026-12-29'),
      verlof('v2', 'approved', 'ziekte', '2026-12-29'),
    ]);
    kies('maandag 28 december');
    expect(screen.getByText('Betaald verlof')).toBeTruthy();
    kies('dinsdag 29 december');
    expect(screen.getByText('Ziekte')).toBeTruthy();
    expect(screen.queryByText('Betaald verlof')).toBeNull();
  });
});
