import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { User } from '../../types';
import { WerkprestatiesView } from './WerkprestatiesView';

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('../../lib/api', async (origineel) => ({ ...await origineel<typeof import('../../lib/api')>(), apiFetch }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('toont per jaar de eigen rijen en kwartalen van bus en technieker', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 5, 15, 12) });
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: false,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
  }));
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Geen netwerk in deze proef'); }));
  const planner = { id: '2', name: 'Planning', role: 'planner', isActive: true } as User;
  apiFetch.mockImplementation(async (adres: string) => {
    const jaar = new URL(adres, 'https://voorbeeld.invalid').searchParams.get('jaar');
    return Response.json(jaar ? {
      jaar: Number(jaar), aantal: 2, totaalUren: 5,
      perBus: [{ label: 'Bus ' + jaar, uren: 5, aantal: 2, perKwartaal: [2, 0, 3, 0] }],
      perMecanicien: [
        { label: 'Ploeg A', uren: 2, aantal: 1, perKwartaal: [2, 0, 0, 0] },
        { label: 'Ploeg B', uren: 3, aantal: 1, perKwartaal: [0, 0, 3, 0] },
      ],
      perWerkcode: [{ werkcode: 'H', uren: 5, aantal: 2 }],
      telling: { vandaag: '2026-06-15', totMet: null, bussen: [], techniekers: [], dit: [], vorig: [] },
    } : []);
  });
  render(<WerkprestatiesView currentUser={planner} users={[planner]} />);
  await screen.findByText(/Bijgewerkt om/);
  fireEvent.click(screen.getByRole('button', { name: 'Statistiek' }));
  fireEvent.click(await screen.findByRole('button', { name: /^Cijfers als tabel/ }));
  const rijen = async (name: string) => {
    const tabel = await screen.findByRole('table', { name });
    return within(tabel).getAllByRole('row').slice(1).map((rij) =>
      within(rij).getAllByRole('cell').map((cel) => cel.textContent));
  };
  expect(await rijen('Per bus')).toEqual([['Bus 2026', '2', '—', '3', '—', '5', '2']]);
  expect(await rijen('Per technieker')).toEqual([
    ['Ploeg A', '2', '—', '—', '—', '2', '1'],
    ['Ploeg B', '—', '—', '3', '—', '3', '1'],
  ]);
  expect((await rijen('Per werkcode'))[0].slice(1)).toEqual(['2', '5']);
  fireEvent.click(screen.getByRole('button', { name: '2025' }));
  // Een ander jaar begint met de tabellen dicht.
  fireEvent.click(await screen.findByRole('button', { name: /Heel 2025/ }));
  await screen.findAllByText('Bus 2025');
  expect(await rijen('Per bus')).toEqual([['Bus 2025', '2', '—', '3', '—', '5', '2']]);
  expect(apiFetch.mock.calls.map(([url]) => url).filter((url) => url.includes('/rapport'))).toEqual([
    '/api/werkprestaties/rapport?jaar=2026', '/api/werkprestaties/rapport?jaar=2025',
  ]);
});
