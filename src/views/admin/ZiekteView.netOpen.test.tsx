import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { LeaveRequest, Shift, User } from '../../types';

/**
 * De eerste 0,7 s van het detail van een ziekmelding (`useNetOpen`), op de klok van
 * de test. jsdom kent `inert` niet: hier staat wanneer het op een knop zit en wanneer
 * het weggaat. Dat een klik er dan niet door raakt, toont e2e/deeplinks-tweede-klik.spec.ts.
 * Vaste dag: maandag 21 december 2026. Alle gegevens zijn verzonnen.
 */
const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));
vi.mock('../../lib/api', () => ({
  apiFetch: apiFetchMock,
  apiJson: async (url: string, init?: RequestInit) => (await apiFetchMock(url, init)).json(),
}));

import { ZiekteView } from './ZiekteView';

const persoon = (id: string, name: string, role: User['role'] = 'chauffeur') => ({ id, name, role, employeeId: id, isActive: true }) as User;
const BEHEER = persoon('beheer', 'Test Beheerder', 'admin');
const USERS = [BEHEER, persoon('c1', 'Anna Voorbeeld'), persoon('c3', 'Celia Voorbeeld')];
const ANNA = { id: 'z1', userId: 'c1', type: 'ziekte', status: 'approved', startDate: '2026-12-21', endDate: '2026-12-23', createdAt: '2026-12-21T06:00:00.000Z' } as LeaveRequest;
const DIENST = { id: 'd1', driverId: 'c1', line: '2101', date: '2026-12-22', startTime: '06:00', endTime: '14:00', busNumber: '' } as Shift;

let wissels: string[];
const zetKlok = (...ook: ('setTimeout' | 'clearTimeout')[]) => vi.useFakeTimers({ toFake: ['Date', ...ook], now: new Date('2026-12-21T10:00:00Z') });
beforeEach(() => {
  zetKlok();
  wissels = [];
  window.history.replaceState(null, '', '/beheer/ziekte');
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === '/api/ziekte-zonder-registratie') return Response.json({ reeksen: [] });
    if (url.startsWith('/api/month-planning')) return Response.json({ month: '2026-12', dates: [], drivers: [], cells: {} });
    wissels.push(`${url} ${String(init?.body)}`);
    return Response.json({ success: true });
  });
  vi.stubGlobal('matchMedia', (media: string) => ({ matches: media.includes('reduce'), media, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
// Eerst terug naar de echte klok: het opruimen van het venster plant nog een taak.
afterEach(async () => { await wacht(50); vi.useRealTimers(); cleanup(); vi.unstubAllGlobals(); });

const wacht = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const knop = (naam: RegExp) => screen.getByRole<HTMLButtonElement>('button', { name: naam });
const klik = (naam: RegExp) => act(async () => { fireEvent.click(knop(naam)); });
/** [op slot, zichtbaar uit]: de rem is nooit te zien. */
const stand = (naam: RegExp) => [knop(naam).inert || knop(naam).hasAttribute('inert'), knop(naam).disabled];
const detail = () => screen.queryAllByRole('dialog').find((d) => d.textContent?.includes('Ziekteperiode'));
const toon = async (onSave = vi.fn(async () => true)) => {
  render(<ZiekteView user={BEHEER} users={USERS} leaveRequests={[ANNA]} shifts={[DIENST]} onSickReport={vi.fn(async () => true)} onSave={onSave} onShiftSwapped={vi.fn(async () => undefined)} />);
  await act(async () => {});
  return onSave;
};
/** Opent het detail op een klok die vanaf deze klik alleen nog loopt waar de proef het zegt. */
const open = async () => { zetKlok('setTimeout', 'clearTimeout'); await klik(/^Bekijk ziekmelding van Anna Voorbeeld/); };

it('hersteld melden en verwijderen: 699 ms op slot, op 700 ms vrij, en een mislukte opslag begint niet opnieuw', async () => {
  const knoppen = [/^Hersteld, vandaag/, /^Melding verwijderen/];
  const onSave = await toon(vi.fn(async () => false));
  await open();
  expect(knoppen.map(stand), 'meteen na het openen').toEqual([[true, false], [true, false]]);
  await wacht(699);
  expect(knoppen.map(stand), 'na 699 ms').toEqual([[true, false], [true, false]]);
  await wacht(1);
  expect(onSave).not.toHaveBeenCalled();
  for (const [i, naam] of knoppen.entries()) {
    expect(knoppen.map(stand), `vóór poging ${i + 1}`).toEqual([[false, false], [false, false]]);
    await klik(naam);
    expect(onSave).toHaveBeenCalledTimes(i + 1);
  }
  // Mislukt: het detail staat er nog, en de knoppen werken meteen weer.
  expect(detail()).toBeTruthy();
  expect(knoppen.map(stand)).toEqual([[false, false], [false, false]]);
});

it('Zet over: de gekozen vervanger blijft staan als het venster dichtgaat, dus na het heropenen neemt de knop 0,7 s niets aan', async () => {
  await toon();
  await klik(/^Bekijk ziekmelding van Anna Voorbeeld/);
  const keuze = () => screen.getByRole<HTMLSelectElement>('combobox', { name: /^Vervanger voor dienst 2101/ });
  await vi.waitFor(() => expect(keuze().disabled).toBe(false), { timeout: 3000 });
  await act(async () => { fireEvent.change(keuze(), { target: { value: 'c3' } }); });
  await act(async () => { fireEvent.click(within(detail()!).getAllByRole('button', { name: 'Sluiten' })[0]); });
  await vi.waitFor(() => expect(detail()).toBeUndefined(), { timeout: 2000 });

  await open();
  expect(keuze().value).toBe('c3');
  expect(stand(/^Zet over/), 'meteen na het heropenen').toEqual([true, false]);
  await wacht(699);
  expect(stand(/^Zet over/), 'na 699 ms').toEqual([true, false]);
  await wacht(1);
  expect(stand(/^Zet over/), 'na 700 ms').toEqual([false, false]);
  expect(wissels).toEqual([]);
  await klik(/^Zet over/);
  expect(wissels).toHaveLength(1);
  expect(wissels[0]).toContain('"toDriverId":"c3"');
});
