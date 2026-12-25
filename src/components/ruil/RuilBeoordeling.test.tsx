import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Shift, SwapRequest, User } from '../../types';

const { apiJsonMock } = vi.hoisted(() => ({ apiJsonMock: vi.fn() }));
vi.mock('../../lib/api', () => ({ apiJson: apiJsonMock, apiFetch: vi.fn(async () => new Response('{}', { status: 200 })) }));
vi.mock('../../app/AppDataContext', () => ({ useOptioneleAppData: () => null, useAppDataContext: () => null }));

import { SwapRequestsView } from '../../views/SwapRequestsView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Ronde 29C, stuk 3: het paneel om een ruil te beoordelen kreeg een eigen
 * bestand (RuilBeoordeling). Deze proeven gaan over het doorgeven tussen het
 * scherm en het paneel, per stand van de ruil. De plaatsgrendel tegen een
 * tweede klik ligt vast in SwapRequestsView.test.tsx.
 */
const persoon = (id: string, name: string, role = 'chauffeur') => ({ id, name, employeeId: id, role, isActive: true }) as User;
const [ANNA, BERT, CARL, PLANNER, ADMIN] = [persoon('k1', 'Anna Baert'), persoon('k2', 'Bert Claeys'), persoon('k3', 'Carl Voorbeeld'), persoon('p1', 'Pieter Planner', 'planner'), persoon('a1', 'Ada Admin', 'admin')];
const ruil = (id: string, extra: Partial<SwapRequest> = {}): SwapRequest => ({
  id, shiftId: `s-${id}`, requesterId: ANNA.id, targetDriverId: BERT.id, status: 'accepted', reason: '',
  createdAt: '2026-11-04T08:00:00.000Z', shiftDate: '2026-11-20', shiftLine: '2505', returnDate: '2026-11-25', returnCode: 'vrij', ...extra,
});
/** Twee ruilen in dezelfde stand, van een andere aanvrager; het paneel gaat telkens over de tweede. */
const TWEE = (status: SwapRequest['status'], extra: Partial<SwapRequest> = {}) => [
  ruil('r1', { status, requesterId: CARL.id, createdAt: '2026-11-02T08:00:00.000Z' }),
  ruil('r2', { status, shiftLine: '2606', shiftDate: '2026-11-21', ...extra }),
];

const klik = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
const tekst = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const paneel = () => screen.findByRole('dialog', { name: 'Anna Baert' });
/** De voet van het paneel: het blok rond de knop met deze naam. */
const voet = (el: HTMLElement, knop: string) => within(el).getByRole('button', { name: knop }).parentElement!;
const knoppen = (el: HTMLElement) => within(el).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? tekst(b)).filter((naam) => !/^Sluiten/.test(naam));
const toon = (swaps: SwapRequest[], user: User = PLANNER) => {
  const onDecide = vi.fn().mockResolvedValue(true);
  render(<SwapRequestsView user={user} swaps={swaps} shifts={[] as Shift[]} users={[ANNA, BERT, CARL, PLANNER, ADMIN]} onSave={vi.fn().mockResolvedValue(true)} onDecide={onDecide} />);
  return onDecide;
};
const tweedeRij = () => within(within(screen.getByRole('table', { name: 'Dienstruilen' })).getByRole('row', { name: /Dienst 2606/ }));
/** Opent het paneel van de tweede ruil langs de naam in de tabel. */
const open = async () => {
  await klik(tweedeRij().getByRole('button', { name: /^Anna Baert/ }));
  return paneel();
};
const isDicht = () => waitFor(() => { expect(screen.queryByRole('dialog', { name: 'Anna Baert' })).toBeNull(); expect(window.location.pathname).toBe('/dienstruil'); });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-11-05T10:00:00+01:00'), toFake: ['Date'] });
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
  apiJsonMock.mockReset().mockImplementation(async (url: string) => (url.startsWith('/api/activity/') ? [] : { ruilen: [], totaal: 0 }));
  window.history.replaceState(null, '', '/dienstruil');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('Dienstruil: het paneel om te beoordelen', () => {
  it('de kop zegt wie het vroeg en wanneer, de inhoud gaat over precies die ruil', async () => {
    toon(TWEE('accepted', { reason: 'Trouwfeest' }));
    const el = await open();
    expect(tekst(el)).toMatch(/^ABAnna BaertAangevraagd op wo 4 november/);
    // De letters van de aanvrager: in de kop en in het verloop.
    expect(within(el).getAllByText('AB')).toHaveLength(2);
    for (const stuk of ['Dienst 2606', 'za 21 november', 'Bert Claeys', 'Toelichting van de aanvragerTrouwfeest']) expect(tekst(el)).toContain(stuk);
    expect(tekst(el)).not.toContain('2505');
  });

  it('een link naar een ruil opent het paneel meteen; sluiten schuift het dicht en gaat terug naar de lijst', async () => {
    window.history.replaceState(null, '', '/dienstruil/r2');
    toon(TWEE('accepted'));
    const el = await paneel();
    expect(tekst(el)).toContain('Dienst 2606');
    // Zonder wachten: het schuiven duurt maar 0,3 s. Tot dan staat het paneel er nog, maar het reageert niet meer.
    act(() => { fireEvent.click(within(el).getByRole('button', { name: /^Sluiten/ })); });
    expect([el.isConnected, el.hasAttribute('inert')]).toEqual([true, true]);
    await isDicht();
  });

  it.each([['Goedkeuren', 'approved'], ['Afwijzen', 'rejected']])('de collega ging akkoord: %s beslist in één klik en sluit dan het paneel', async (naam, status) => {
    const onDecide = toon(TWEE('accepted'));
    const adres: string[] = [];
    onDecide.mockImplementation(async () => { adres.push(window.location.pathname); return true; });
    const el = await open();
    expect(knoppen(el)).toEqual(['Wijzigingsgeschiedenis', 'Afwijzen', 'Goedkeuren']);
    await klik(within(el).getByRole('button', { name: naam }));
    expect(onDecide.mock.calls).toEqual([['r2', status, 'accepted']]);
    expect(adres).toEqual(['/dienstruil/r2']);
    await isDicht();
  });

  it('een link naar een ruil die nog niet in de lijst staat: ook dan gaat de status mee die de planner zag', async () => {
    window.history.replaceState(null, '', '/dienstruil/r9');
    apiJsonMock.mockImplementation(async (url: string) => (url === '/api/swaps/r9' ? ruil('r9') : { ruilen: [], totaal: 0 }));
    const onDecide = toon(TWEE('accepted'));
    await klik(within(await paneel()).getByRole('button', { name: 'Goedkeuren' }));
    expect(onDecide.mock.calls).toEqual([['r9', 'approved', 'accepted']]);
    await isDicht();
  });

  it('ging het open langs Goedkeuren in de rij, dan staat de voet even op slot en daarna niet meer', async () => {
    toon(TWEE('accepted', { rust: [{ wie: 'collega', datum: '2026-11-21', dienst: '2606', rustVoor: 340, rustNa: null, teKort: true }] }));
    // Zonder wachten: het slot duurt maar 0,7 s.
    act(() => { fireEvent.click(tweedeRij().getByRole('button', { name: 'Goedkeuren, bekijk eerst de rusttijd' })); });
    const klassen = () => voet(screen.getByRole('dialog', { name: 'Anna Baert' }), 'Goedkeuren').className;
    expect(klassen()).toContain('pointer-events-none');
    await waitFor(() => expect(klassen()).not.toContain('pointer-events-none'), { timeout: 5000 });
  });

  it('wacht op de collega: de planner kan alleen afwijzen', async () => {
    const onDecide = toon(TWEE('pending'));
    const el = await open();
    expect(knoppen(el)).toEqual(['Wijzigingsgeschiedenis', 'Afwijzen']);
    // De tekst staat ook in de inhoud, dus kijk in de voet zelf.
    expect(tekst(voet(el, 'Afwijzen'))).toBe('Wacht op collegaAfwijzen');
    await klik(within(el).getByRole('button', { name: 'Afwijzen' }));
    expect(onDecide.mock.calls).toEqual([['r2', 'rejected', 'pending']]);
    await isDicht();
  });

  it('wacht op de collega: een beheerder kan ook goedkeuren, na een bevestiging', async () => {
    const onDecide = toon(TWEE('pending'), ADMIN);
    const el = await open();
    expect(knoppen(el)).toEqual(['Wijzigingsgeschiedenis', 'Afwijzen', 'Goedkeuren']);
    await klik(within(el).getByRole('button', { name: 'Goedkeuren' }));
    await isDicht();
    expect(onDecide).not.toHaveBeenCalled();
    await klik(within(await screen.findByRole('dialog', { name: 'Direct goedkeuren' })).getByRole('button', { name: 'Toch goedkeuren' }));
    expect(onDecide.mock.calls).toEqual([['r2', 'approved', 'pending']]);
  });

  it.each([['Afhandelen', 'Dienstruil afhandelen', 'completed'], ['Annuleren', 'Dienstruil annuleren', 'cancelled']])('goedgekeurd: %s sluit het paneel en vraagt eerst een bevestiging', async (naam, titel, status) => {
    const onDecide = toon(TWEE('approved'));
    const el = await open();
    expect(knoppen(el)).toEqual(['Wijzigingsgeschiedenis', 'Afhandelen', 'Annuleren']);
    await klik(within(el).getByRole('button', { name: naam }));
    await isDicht();
    expect(onDecide).not.toHaveBeenCalled();
    await klik(within(await screen.findByRole('dialog', { name: titel })).getAllByRole('button', { name: naam }).at(-1)!);
    expect(onDecide.mock.calls).toEqual([['r2', status, 'approved']]);
  });

  it('de wijzigingsgeschiedenis is die van precies deze ruil, en het paneel blijft eronder open', async () => {
    toon(TWEE('accepted'));
    const el = await open();
    await klik(within(el).getByRole('button', { name: 'Wijzigingsgeschiedenis' }));
    expect(apiJsonMock).toHaveBeenLastCalledWith('/api/activity/swap/r2');
    expect(el.isConnected).toBe(true);
    expect(window.location.pathname).toBe('/dienstruil/r2');
  });

  it.each(['rejected', 'cancelled', 'completed'] as const)('is er niets meer te beslissen (%s), dan blijft alleen de wijzigingsgeschiedenis', async (status) => {
    window.history.replaceState(null, '', '/dienstruil/r2');
    toon(TWEE(status));
    expect(knoppen(await paneel())).toEqual(['Wijzigingsgeschiedenis']);
  });
});
