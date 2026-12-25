import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { LeaveRequest, Shift, SwapRequest, User } from '../types';
import { ScheduleView } from './ScheduleView';

const proef = vi.hoisted(() => ({
  navigeer: vi.fn(), zetMaand: vi.fn(), openRitblad: vi.fn(), ruil: vi.fn(),
  diensten: [] as Array<{ date: string; code: string; label: string }>,
}));
vi.mock('../app/router', async (origineel) => ({
  ...await origineel<typeof import('../app/router')>(),
  navigeer: proef.navigeer, useRouteParam: () => [null, proef.zetMaand],
}));
vi.mock('../lib/ritblad', () => ({ openRitblad: proef.openRitblad }));
vi.mock('../lib/useEigenCodeDiensten', async (origineel) => ({
  ...await origineel<typeof import('../lib/useEigenCodeDiensten')>(),
  useEigenCodeDiensten: () => ({ diensten: proef.diensten, bekend: true }),
}));

const dag = '2026-07-14';
const user = { id: 'a', name: 'Ploeg A', role: 'chauffeur', isActive: true } as User;
const vroeg: Shift = {
  id: 'vroeg', date: dag, startTime: '06:20', endTime: '09:10', line: '4101',
  driverId: user.id, loopnr: '', busNumber: '',
};
const laat: Shift = { ...vroeg, id: 'laat', startTime: '15:30', endTime: '17:45' };
const ander: Shift = { ...vroeg, id: 'ander', driverId: 'b', line: '5102' };
const verlof: LeaveRequest = {
  userId: user.id, id: 'v', startDate: dag, endDate: dag,
  type: 'betaald_verlof', status: 'approved', createdAt: '2026-07-01',
};

beforeEach(() => {
  vi.clearAllMocks();
  proef.diensten = [];
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-11T12:00:00Z') });
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: false,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
  }));
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Geen netwerk in de roosterproef'); }));
});

afterEach(() => {
  cleanup();
  localStorage.removeItem('vhb-rooster-weergave');
  vi.useRealTimers();
  const netwerk = globalThis.fetch;
  vi.unstubAllGlobals();
  expect(netwerk).not.toHaveBeenCalled();
});

function toon(extra: Partial<ComponentProps<typeof ScheduleView>> = {}) {
  render(<ScheduleView
    user={user} users={[user]} shifts={[laat, ander, vroeg]} onRequestSwap={proef.ruil}
    notes={[{ date: '2026-07-12', note: 'Andere dag' }, { date: dag, note: 'Eigen notitie' }]}
    {...extra}
  />);
}

const knop = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
function kiesDag() {
  fireEvent.click(knop('maand'));
  fireEvent.click(knop(/^14\s+4101/));
}

describe('Persoonlijk rooster van een chauffeur', () => {
  it('geeft in lijst, kaart en maand hetzelfde eerste deel door, ook bij omgekeerde invoer', () => {
    toon();
    expect(screen.queryByText(/5102/)).toBeNull();
    expect(screen.getByText('Eigen notitie')).toBeTruthy();
    fireEvent.click(knop('Ruilen'));
    fireEvent.click(knop('Deze dienst ruilen'));
    fireEvent.click(knop('Ritblad'));
    kiesDag();
    expect(screen.getByText('Eigen notitie')).toBeTruthy();
    expect(screen.queryByText('Andere dag')).toBeNull();
    expect(screen.getByText('06:20–09:10')).toBeTruthy();
    expect(screen.getByText('15:30–17:45')).toBeTruthy();
    fireEvent.click(knop('Deze dienst ruilen'));
    fireEvent.click(knop('Ritblad'));
    expect(proef.ruil.mock.calls).toEqual([['vroeg'], ['vroeg'], ['vroeg']]);
    expect(proef.openRitblad.mock.calls).toEqual([[dag, ['4101']], [dag, ['4101']]]);
  });

  it('toont het akkoord op het tweede deel voor de hele dienst en biedt geen tweede aanvraag aan', () => {
    const aanvraag: SwapRequest = {
      id: 'r', requesterId: user.id, shiftId: laat.id, status: 'accepted', createdAt: '2026-07-10',
    };
    toon({ swaps: [aanvraag] });
    const tekst = 'Collega akkoord, wacht op de planner';
    expect(screen.getAllByText(tekst)).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /ruilen/i })).toBeNull();
    kiesDag();
    expect(screen.getByText(tekst)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /ruilen/i })).toBeNull();
  });

  it('houdt de planning bereikbaar en opent bij een verlofconflict de eigen dienst', () => {
    const planner = { ...user, id: 'p', role: 'planner', phone: '000000' } as User;
    toon({ leaveRequests: [verlof], users: [user, planner] });
    expect(screen.getAllByRole('button', { name: 'Bel de planning' })).toHaveLength(2);
    for (const actie of screen.getAllByRole('button', { name: 'Open dienstruil' })) fireEvent.click(actie);
    kiesDag();
    expect(knop('Bel de planning')).toBeTruthy();
    fireEvent.click(knop('Open dienstruil'));
    expect(proef.ruil.mock.calls).toEqual([['vroeg'], ['vroeg'], ['vroeg']]);
  });

  it('opent zonder nummer de contacten en zonder eigen ruilactie de dienstruil', () => {
    toon({ leaveRequests: [verlof], onRequestSwap: undefined });
    kiesDag();
    fireEvent.click(knop('Contacten'));
    fireEvent.click(knop('Open dienstruil'));
    expect(proef.navigeer.mock.calls).toEqual([['contacten'], ['ruil-verzoeken']]);
  });

  it('behoudt een eigen dienst na de planningsgrens en sluit de omliggende dagen af', () => {
    toon({ planningTot: '2026-07-12' });
    kiesDag();
    expect(knop(/^13\D/).disabled).toBe(true);
    expect(knop(/^14\s+4101/).disabled).toBe(false);
    expect(knop(/^15\D/).disabled).toBe(true);
    expect(knop('Volgende maand').disabled).toBe(true);
    expect(knop('Deze dienst ruilen')).toBeTruthy();
  });

  it('houdt de gesplitste dienst tussen de delen beschikbaar en de gereden dienst bij het verleden', () => {
    const vandaag = '2026-07-11';
    const gisteren = { ...vroeg, id: 'vorige', date: '2026-07-10', line: '4102' };
    toon({ shifts: [gisteren, { ...laat, date: vandaag }, { ...vroeg, date: vandaag }] });
    fireEvent.click(knop('Toon verleden (1)'));
    expect(screen.getAllByText(/4102/).length).toBeGreaterThan(0);
    fireEvent.click(knop('Ruilen'));
    fireEvent.click(knop('Deze dienst ruilen'));
    expect(proef.ruil.mock.calls).toEqual([['vroeg'], ['vroeg']]);
    expect(knop('Verberg verleden (1)').getAttribute('aria-expanded')).toBe('true');
  });

  it('geeft bij een code zonder uren geen ruilknop of ritblad mee', () => {
    proef.diensten = [{ date: dag, code: 'GAR', label: 'Garage' }];
    toon({ shifts: [] });
    expect(screen.getAllByText('Garage · Zonder uren').length).toBeGreaterThan(0);
    fireEvent.click(knop('maand'));
    fireEvent.click(knop(/^14\s+GAR/));
    expect(screen.getByText('Garage · Zonder uren')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /ruilen|ritblad/i })).toBeNull();
  });
});
