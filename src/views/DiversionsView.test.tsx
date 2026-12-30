import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Diversion } from '../types';

/**
 * Een link naar een omleiding die er niet meer is. Op een breed scherm staat de eerste omleiding vanzelf open; een
 * dode link mag daar niet op uitkomen, dan leest iemand de verkeerde omleiding. Verzonnen gegevens, vaste klok.
 */
vi.mock('../lib/api', () => ({ apiJson: vi.fn(async () => ({})), apiFetch: vi.fn(async () => new Response('{}')) }));

import { DiversionsView } from './DiversionsView';

if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
const omleiding = (id: string, title: string, startDate: string, endDate?: string): Diversion =>
  ({ id, line: '12', title, description: `Uitleg bij ${title}`, startDate, endDate });
const MARKT = omleiding('o-markt', 'Markt afgesloten', '2026-11-02', '2026-11-20');
const BRUG = omleiding('o-brug', 'Brug dicht', '2026-11-16');
const VOORBIJ = omleiding('o-voorbij', 'Wegenwerken', '2026-10-01', '2026-10-20');
/** Meer dan 30 dagen voorbij: staat nergens op dit scherm. */
const OUD = omleiding('o-oud', 'Oude werken', '2026-08-01', '2026-08-20');
const EXTRA = [omleiding('o-x', 'Rondpunt', '2026-11-03'), omleiding('o-y', 'Kermis', '2026-11-04')];
const ALLES = [MARKT, BRUG, VOORBIJ, OUD, ...EXTRA];
const WEG = 'Deze omleiding is niet beschikbaar';

let breed = true;
beforeEach(() => {
  breed = true;
  // Donderdag 5 november 2026.
  vi.useFakeTimers({ now: new Date('2026-11-05T09:00:00.000Z'), toFake: ['Date'] });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: breed && query.includes('min-width'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

const teken = async (adres: string, diversions = ALLES) => {
  window.history.replaceState(null, '', adres);
  const beeld = render(<DiversionsView diversions={diversions} />);
  await act(async () => {});
  return { herteken: async (nieuw: Diversion[]) => { beeld.rerender(<DiversionsView diversions={nieuw} />); await act(async () => {}); } };
};
/** De omleiding die open staat, volgens de kop van het paneel (naast de lijst) of het venster. */
const open = () => ALLES.find((d) => screen.queryByText(d.description))?.id ?? null;

describe('Omleidingen, een link naar een omleiding', () => {
  it('opent die omleiding, ook als ze voorbij is', async () => {
    await teken('/omleidingen/o-brug');
    expect([open(), screen.queryByText(WEG)]).toEqual(['o-brug', null]);
    cleanup();
    await teken('/omleidingen/o-voorbij');
    expect([open(), screen.queryByText(WEG)]).toEqual(['o-voorbij', null]);
  });

  it.each([['breed', true], ['smal', false]])('naar een omleiding die weg is: het scherm zegt het en opent geen andere (%s)', async (_, isBreed) => {
    breed = isBreed;
    await teken('/omleidingen/verdwenen');
    expect(open()).toBeNull();
    expect(screen.getByRole('status').textContent).toContain(WEG);
    expect(screen.getByText('Markt afgesloten')).toBeTruthy();
  });

  it('naar een omleiding die te lang voorbij is om hier nog te staan: hetzelfde', async () => {
    await teken('/omleidingen/o-oud');
    expect(open()).toBeNull();
    expect(screen.getByRole('status').textContent).toContain(WEG);
  });

  it('na Sluiten staat op een breed scherm de eerste omleiding open, zoals zonder link', async () => {
    await teken('/omleidingen/verdwenen');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sluiten' })); });
    expect([window.location.pathname, screen.queryByText(WEG), open()]).toEqual(['/omleidingen', null, 'o-markt']);
  });

  it('komt de omleiding pas met de volgende verversing binnen (een verse melding), dan opent ze vanzelf', async () => {
    const { herteken } = await teken('/omleidingen/o-brug', [MARKT]);
    expect(open()).toBeNull();
    await herteken([MARKT, BRUG]);
    await waitFor(() => expect([open(), screen.queryByText(WEG)]).toEqual(['o-brug', null]));
  });

  it('ook als er geen enkele omleiding is', async () => {
    await teken('/omleidingen/verdwenen', []);
    expect(screen.getByRole('status').textContent).toContain(WEG);
    expect(screen.getByText('Geen omleidingen')).toBeTruthy();
  });

  it('een filter die de gekozen omleiding verbergt is geen dode link: het paneel springt mee', async () => {
    await teken('/omleidingen/o-brug');
    await act(async () => { fireEvent.change(screen.getByRole('searchbox', { name: 'Zoek in omleidingen' }), { target: { value: 'Markt' } }); });
    expect([open(), screen.queryByText(WEG)]).toEqual(['o-markt', null]);
  });
});
