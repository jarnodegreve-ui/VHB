import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { apiJson } from '../../lib/api';
import { notify, openPdfInNewTab } from '../../lib/ui';
import type { LeaveRequest, User } from '../../types';
import { VerlofKalenderView } from './VerlofKalenderView';

const vervang = vi.hoisted(() => vi.fn());
vi.mock('../../app/router', () => ({ useRouteParam: () => ['2027-01', vervang], navigeer: vi.fn() }));
vi.mock('../../lib/api', () => ({ apiJson: vi.fn() }));
vi.mock('../../lib/ui', async origineel => ({
  ...await origineel<typeof import('../../lib/ui')>(), notify: vi.fn(), openPdfInNewTab: vi.fn(),
}));

const users = ['Alfa', 'Bravo', 'Charlie'].map(name => ({
  name, id: name + '/1', role: 'chauffeur', isActive: true,
})) as User[];
const wacht: LeaveRequest = {
  id: 'wacht', userId: 'Bravo/1', status: 'pending', type: 'betaald_verlof',
  startDate: '2027-01-05', endDate: '2027-01-06', createdAt: '2026-12-01T10:00:00Z',
};
const aanvragen: LeaveRequest[] = [
  wacht,
  { ...wacht, id: 'jaar', userId: 'Alfa/1', startDate: '2026-12-30', endDate: '2027-01-02', status: 'approved' },
  { ...wacht, id: 'ziek', userId: 'Charlie/1', type: 'ziekte', status: 'approved' },
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-07T10:00:00') });
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: media.includes('min-width'), addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
  vi.mocked(apiJson).mockResolvedValue({ standaard: 3, periodes: [] });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

async function kalender(magBeslissen = true) {
  const beslis = vi.fn().mockResolvedValue(true);
  render(<VerlofKalenderView users={users} leaveRequests={aanvragen} onDecide={magBeslissen ? beslis : undefined} />);
  const tabel = await screen.findByRole('table', { name: 'Verlofkalender' });
  const lijst = screen.getByText('Geen afwezigheden deze maand.').parentElement!.parentElement!;
  return { beslis, tabel, lijst };
}

it('houdt de pijlen, het jaar en Vandaag bij de getoonde maand', async () => {
  const { tabel } = await kalender();
  fireEvent.click(screen.getByLabelText('Vorige maand'));
  expect(screen.getByText('December 2026')).toBeTruthy();
  expect(vervang).toHaveBeenLastCalledWith('2026-12');
  fireEvent.click(within(tabel).getByText('Alfa'));
  expect(openPdfInNewTab).toHaveBeenCalledWith(expect.stringContaining('?print-verlof-driver=Alfa%2F1&print-verlof-jaar=2026'));
  fireEvent.click(screen.getByLabelText('Volgende maand'));
  expect(screen.getByText('Januari 2027')).toBeTruthy();
  fireEvent.click(screen.getByText('Vandaag'));
  expect(screen.getByText('Februari 2027')).toBeTruthy();
  expect(vervang).toHaveBeenLastCalledWith(null);
  expect(screen.queryByText('Vandaag')).toBeNull();
  expect(tabel.querySelectorAll('thead button[aria-pressed]')).toHaveLength(28);
});

it('opent met de dagkop de juiste dag en met een lege cel een ander dagoverzicht', async () => {
  const { tabel } = await kalender();
  const kop = within(tabel).getByLabelText('vrijdag 1 januari openen');
  expect(kop.querySelector('span')?.textContent).toBe('1');
  fireEvent.click(kop);
  expect(kop.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText('1 van 3 afwezig volgens de verloflimiet')).toBeTruthy();
  fireEvent.click(within(tabel).getByLabelText('Bravo, maandag 4 januari: dag openen'));
  expect(kop.getAttribute('aria-pressed')).toBe('false');
  expect(screen.getByText('Niemand afwezig op deze dag.')).toBeTruthy();
  expect(screen.getByText('Maandag 4 januari')).toBeTruthy();
});

it.each(['tabel', 'lijst'] as const)('geeft via de %s de juiste aanvraag en status door', async weergave => {
  const data = await kalender();
  const vak = within(data[weergave]);
  fireEvent.click(weergave === 'tabel' ? vak.getAllByLabelText(/^Bravo, .*: beoordelen$/)[1] : vak.getByText('Beoordelen'));
  fireEvent.click(screen.getByText('Goedkeuren'));
  expect(data.beslis).toHaveBeenCalledExactlyOnceWith('wacht', 'approved', 'pending', undefined);
  expect(await screen.findByText(weergave === 'tabel' ? 'Woensdag 6 januari' : 'Dinsdag 5 januari')).toBeTruthy();
  expect(notify).toHaveBeenCalledWith('Verlof goedgekeurd.', 'success');
});

it('zet de beslisknoppen bij elke andere dag van dezelfde aanvraag opnieuw 0,7 s op slot', async () => {
  const { tabel } = await kalender();
  // Vanaf hier loopt de klok alleen nog waar de proef het zegt.
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date('2027-02-07T10:00:00') });
  const wachtMs = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  const opSlot = () => screen.getByText('Goedkeuren').closest('[inert]') !== null;
  const dagen = within(tabel).getAllByLabelText(/^Bravo, .*: beoordelen$/);
  // De 5e opent het paneel, de 6e wisselt alleen van dag, en de 5e nog eens.
  for (const [nr, dag] of [[5, dagen[0]], [6, dagen[1]], [5, dagen[0]]] as const) {
    fireEvent.click(dag);
    expect(opSlot(), `de ${nr}e, meteen na de klik`).toBe(true);
    wachtMs(699);
    expect(opSlot(), `de ${nr}e, na 699 ms`).toBe(true);
    wachtMs(1);
    expect(opSlot(), `de ${nr}e, na 700 ms`).toBe(false);
  }
});

it('houdt in de lijst één regel per aanvraag, het begin van de maand en de juiste printknop', async () => {
  const { lijst } = await kalender(false);
  expect(lijst.querySelectorAll('li')).toHaveLength(2);
  expect(within(lijst).queryByText('Beoordelen')).toBeNull();
  expect(within(lijst).getByText(/in behandeling/)).toBeTruthy();
  fireEvent.click(within(lijst).getByText('Bravo'));
  expect(openPdfInNewTab).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('?print-verlof-driver=Bravo%2F1&print-verlof-jaar=2027'));
  fireEvent.click(lijst.querySelector('li button')!);
  expect(screen.getByText('Vrijdag 1 januari')).toBeTruthy();
});

it('past de sortering, het filter en de zoekterm op beide weergaven toe', async () => {
  const { lijst, tabel } = await kalender();
  fireEvent.click(within(tabel).getByText('Chauffeur'));
  fireEvent.click(screen.getByText('Alleen met afwezigheid'));
  expect(tabel.querySelector('tbody button')?.textContent).toBe('Bravo');
  expect(lijst.querySelector('button')?.textContent).toBe('Bravo');
  expect(screen.queryByText('Charlie')).toBeNull();
  fireEvent.change(screen.getByPlaceholderText('Zoek chauffeur…'), { target: { value: 'Alf' } });
  expect(screen.queryByText('Bravo')).toBeNull();
  expect(within(lijst).getByText('Alfa')).toBeTruthy();
  expect(within(tabel).getByText('Alfa')).toBeTruthy();
});
