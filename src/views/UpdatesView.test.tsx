import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Update } from '../types';

/**
 * Een link naar een update die er niet meer is (een oude melding, een bericht dat intussen weg is). Op een breed
 * scherm staat het nieuwste bericht vanzelf open, en openen telt als gelezen. Een dode link mag dus nooit op een
 * ander bericht uitkomen. Alles loopt door het echte scherm, met verzonnen berichten.
 */
const { apiJson } = vi.hoisted(() => ({ apiJson: vi.fn() }));
vi.mock('../lib/api', () => ({ apiJson }));

import { UpdatesView } from './UpdatesView';

const OUD: Update = { id: '1', date: '2/10/2026', title: 'Oud bericht', content: 'Inhoud van het oude bericht' };
const NIEUW: Update = { id: '2', date: '14/10/2026', title: 'Nieuw bericht', content: 'Inhoud van het nieuwe bericht' };
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
const WEG = 'Deze update is niet beschikbaar';

let breed = true;
beforeEach(() => {
  breed = true;
  apiJson.mockReset().mockResolvedValue({ ids: [], telt: true });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: breed && query.includes('min-width'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

const teken = async (adres: string, updates = [OUD, NIEUW]) => {
  window.history.replaceState(null, '', adres);
  const beeld = render(<UpdatesView updates={updates} />);
  await act(async () => {});
  return { herteken: async (nieuw: Update[]) => { beeld.rerender(<UpdatesView updates={nieuw} />); await act(async () => {}); } };
};
/** Wat er als gelezen naar de server ging. */
const gelezen = () => apiJson.mock.calls.filter(([, opties]) => opties?.method === 'POST').flatMap(([, opties]) => (JSON.parse(opties.body) as { updateIds: string[] }).updateIds);
/** Het bericht dat open staat. */
const open = () => document.querySelector('article[aria-label]')?.getAttribute('aria-label') ?? null;

describe('Updates, een link naar een bericht', () => {
  it('opent dat bericht en geen ander', async () => {
    await teken('/updates/1');
    expect([open(), gelezen(), screen.queryByText(WEG)]).toEqual(['Oud bericht', ['1'], null]);
  });

  it.each([['breed', true], ['smal', false]])('naar een bericht dat weg is: het scherm zegt het, opent niets en telt niets als gelezen (%s)', async (_, isBreed) => {
    breed = isBreed;
    await teken('/updates/verdwenen');
    expect([open(), gelezen()]).toEqual([null, []]);
    expect(screen.getByRole('status').textContent).toContain(WEG);
    // De lijst blijft gewoon staan, zonder gekozen rij.
    expect(within(screen.getByRole('list', { name: 'Berichten' })).getAllByRole('listitem')).toHaveLength(2);
    expect(document.querySelector('[aria-current="true"]')).toBeNull();
  });

  it('na Sluiten staat op een breed scherm het nieuwste bericht open, zoals zonder link', async () => {
    await teken('/updates/verdwenen');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sluiten' })); });
    expect([window.location.pathname, screen.queryByText(WEG), open(), gelezen()]).toEqual(['/updates', null, 'Nieuw bericht', ['2']]);
  });

  it('een bericht kiezen uit de lijst haalt de melding ook weg', async () => {
    await teken('/updates/verdwenen');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Oud bericht/ })); });
    expect([window.location.pathname, screen.queryByText(WEG), open(), gelezen()]).toEqual(['/updates/1', null, 'Oud bericht', ['1']]);
  });

  it('verdwijnt het bericht terwijl het open staat, dan opent er geen ander', async () => {
    const { herteken } = await teken('/updates/1');
    await herteken([NIEUW]);
    // Het paneel wisselt met een korte overgang naar zijn lege staat.
    await waitFor(() => expect([open(), gelezen()]).toEqual([null, ['1']]));
    expect(screen.getByText('Kies een bericht.')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain(WEG);
  });

  it('komt het bericht pas met de volgende verversing binnen (een verse melding), dan opent het vanzelf', async () => {
    const { herteken } = await teken('/updates/2', [OUD]);
    expect([open(), gelezen()]).toEqual([null, []]);
    await herteken([OUD, NIEUW]);
    await waitFor(() => expect([open(), gelezen(), screen.queryByText(WEG)]).toEqual(['Nieuw bericht', ['2'], null]));
    expect(window.location.pathname).toBe('/updates/2');
  });

  it('ook als er geen enkel bericht meer is', async () => {
    await teken('/updates/verdwenen', []);
    expect(screen.getByRole('status').textContent).toContain(WEG);
    expect(screen.getByText('Geen updates')).toBeTruthy();
  });

  it('zonder link staat het nieuwste bericht open op een breed scherm, en niets op een smal', async () => {
    await teken('/updates');
    expect([open(), gelezen(), screen.queryByText(WEG)]).toEqual(['Nieuw bericht', ['2'], null]);
    cleanup();
    breed = false;
    apiJson.mockClear();
    await teken('/updates');
    expect([open(), gelezen(), screen.queryByText(WEG)]).toEqual([null, [], null]);
  });
});
