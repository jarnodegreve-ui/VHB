import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { STANDAARD_VERLOF_LIMIETEN } from '../../shared/schemas/verlofLimieten';
import type { LeaveRequest } from '../types';
import { VerlofBeoordeling, type VerlofBeoordelingActies } from './VerlofBeoordeling';

/**
 * De eerste 0,7 s van de verlofbeoordeling (`useNetOpen`), op de klok van de test.
 * jsdom kent `inert` niet: hier staat wanneer het op de knoppen zit en wanneer het
 * weggaat. Dat een klik er dan niet door raakt, toont e2e/deeplinks-tweede-klik.spec.ts.
 * Het paneel is hier dat van de telefoon (SlideOver).
 */

const AANVRAAG: LeaveRequest = { id: 'l-1', userId: '3', startDate: '2026-10-05', endDate: '2026-10-07', type: 'betaald_verlof', status: 'pending', createdAt: '2026-09-20T08:00:00Z' };

beforeEach(() => {
  vi.stubGlobal('matchMedia', (media: string) => ({ matches: false, media, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => { vi.useRealTimers(); cleanup(); vi.unstubAllGlobals(); });

function paneel(onDecide: VerlofBeoordelingActies['onDecide']) {
  const ui = (aanvraag: LeaveRequest | null) => (
    <VerlofBeoordeling aanvraag={aanvraag} users={[]} shifts={[]} leaveRequests={[AANVRAAG]} limieten={STANDAARD_VERLOF_LIMIETEN} onDecide={onDecide} onClose={() => undefined} today="2026-09-22" isPlanner />
  );
  const { rerender } = render(ui(AANVRAAG));
  return { sluit: () => rerender(ui(null)), heropen: () => rerender(ui(AANVRAAG)) };
}
const knop = (naam: string) => screen.getByRole('button', { name: naam });
const opSlot = (naam: string) => knop(naam).closest('[inert]') !== null;
const klik = (naam: string) => act(async () => { fireEvent.click(knop(naam)); });
const wacht = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

it('een mislukte beslissing begint niet opnieuw te tellen: wie het nog eens probeert kan meteen', async () => {
  // Mislukt ze, dan blijft de aanvraag openstaan en het paneel ook.
  const onDecide = vi.fn(async () => undefined);
  paneel(onDecide);
  expect([opSlot('Afwijzen'), opSlot('Goedkeuren')]).toEqual([true, true]);
  wacht(700);
  for (const keer of [1, 2]) {
    expect([opSlot('Afwijzen'), opSlot('Goedkeuren')], `vóór poging ${keer}`).toEqual([false, false]);
    await klik('Goedkeuren');
    expect(onDecide).toHaveBeenCalledTimes(keer);
  }
  expect(opSlot('Goedkeuren')).toBe(false);
});

it('sluiten en meteen heropenen geeft de stap met de reden terug: ook daar neemt Afwijzen 0,7 s niets aan', async () => {
  const onDecide = vi.fn(async () => undefined);
  const { sluit, heropen } = paneel(onDecide);
  wacht(700);
  await klik('Afwijzen');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Te veel collega\'s vrij' } });
  sluit();
  heropen();
  // Het paneel schoof nog weg: dezelfde knoppen en dezelfde tekst zijn terug.
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Te veel collega\'s vrij');
  expect(opSlot('Afwijzen'), 'de eerste tekening na het heropenen').toBe(true);
  wacht(699);
  expect(opSlot('Afwijzen'), 'na 699 ms').toBe(true);
  wacht(1);
  expect(opSlot('Afwijzen'), 'na 700 ms').toBe(false);
  expect(onDecide).not.toHaveBeenCalled();
  await klik('Afwijzen');
  expect(onDecide).toHaveBeenCalledExactlyOnceWith('l-1', 'rejected', 'pending', 'Te veel collega\'s vrij');
});
