import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Shift, SwapRequest, User } from '../../types';

const { apiJsonMock, notifyMock } = vi.hoisted(() => ({ apiJsonMock: vi.fn(), notifyMock: vi.fn() }));
vi.mock('../../lib/api', () => ({ apiJson: apiJsonMock, apiFetch: vi.fn(async () => new Response('{}', { status: 200 })) }));
vi.mock('../../lib/ui', async (echt) => ({ ...(await echt<typeof import('../../lib/ui')>()), notify: notifyMock }));
vi.mock('../../app/AppDataContext', () => ({ useOptioneleAppData: () => null, useAppDataContext: () => null }));

import { SwapRequestsView } from '../../views/SwapRequestsView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Ronde 29C, stuk 2: Beheer dienstruilen kreeg eigen bestanden (RuilBeheer, met
 * de tabel en de lijst voor de telefoon). Deze proeven gaan over het doorgeven
 * tussen het scherm en die onderdelen: krijgt elke rij de juiste gegevens, en
 * doet elke knop het juiste met precies die ruil? jsdom kent de CSS niet: de
 * tabel en de lijst staan hier allebei in de boom. Wat Goedkeuren en Afwijzen in
 * de tabel doen, ligt vast in SwapRequestsView.test.tsx.
 */
const persoon = (id: string, name: string, role = 'chauffeur') => ({ id, name, employeeId: id, role, isActive: true }) as User;
const [ANNA, BERT, PLANNER, ADMIN, BEHEERDER] = [persoon('k1', 'Anna Baert'), persoon('k2', 'Bert Claeys'), persoon('p1', 'Pieter Planner', 'planner'), persoon('a1', 'Ada Admin', 'admin'), persoon('b1', 'Beheerder', 'admin')];
const ruil = (id: string, extra: Partial<SwapRequest> = {}): SwapRequest => ({
  id, shiftId: `s-${id}`, requesterId: ANNA.id, targetDriverId: BERT.id, status: 'accepted', reason: '',
  createdAt: '2026-11-04T08:00:00.000Z', shiftDate: '2026-11-20', shiftLine: '2505', returnDate: '2026-11-25', returnCode: 'vrij', ...extra,
});
const DIENSTEN = [{ id: 's-uren', date: '2026-11-20', startTime: '06:15', endTime: '14:30', line: '2505', busNumber: '', loopnr: '', driverId: ANNA.id }] as Shift[];

const klik = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
const tabel = () => within(screen.getByRole('table', { name: 'Dienstruilen' }));
const lijst = () => within(screen.getByRole('list', { name: 'Beheer dienstruilen' }));
const rij = (tekst: RegExp) => lijst().getByRole('button', { name: tekst });
const tekst = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
type Eigenschappen = Partial<Parameters<typeof SwapRequestsView>[0]>;
const scherm = (swaps: SwapRequest[], extra: Eigenschappen = {}) => (
  <SwapRequestsView user={PLANNER} swaps={swaps} shifts={DIENSTEN} users={[ANNA, BERT, PLANNER, ADMIN, BEHEERDER]} onSave={vi.fn().mockResolvedValue(true)} {...extra} />
);
const toon = (swaps: SwapRequest[], extra: Eigenschappen = {}) => {
  const onDecide = vi.fn().mockResolvedValue(true);
  return { onDecide, ...render(scherm(swaps, { onDecide, ...extra })) };
};
/** Bevestigt de vraag met deze titel. */
const bevestig = async (titel: string, woord: string) => { await klik(within(await screen.findByRole('dialog', { name: titel })).getByRole('button', { name: woord })); };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-11-05T10:00:00+01:00'), toFake: ['Date'] });
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
  apiJsonMock.mockReset().mockImplementation(async (url: string) => (url.startsWith('/api/activity/') ? [] : { ruilen: [], totaal: 0 }));
  notifyMock.mockReset();
  window.history.replaceState(null, '', '/dienstruil');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('Beheer dienstruilen: wie het ziet en wat erin staat', () => {
  it('alleen de planning ziet het beheer', () => {
    toon([ruil('r1')], { user: BERT });
    expect(screen.queryByText('Beheer dienstruilen')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('wat op een beslissing wacht staat bovenaan, wat afgehandeld is niet, en een ruil van de beheerder alleen voor de beheerder zelf', () => {
    const ruilen = [
      ruil('r-goed', { status: 'approved', shiftLine: '1' }), ruil('r-wacht', { status: 'pending', shiftLine: '2' }), ruil('r-later', { shiftLine: '3', shiftDate: '2026-11-22' }),
      ruil('r-eerst', { shiftLine: '4' }), ...(['rejected', 'cancelled', 'completed'] as const).map((status) => ruil(`r-${status}`, { status, shiftLine: '5' })), ruil('r-beheer', { requesterId: BEHEERDER.id, shiftLine: '6', shiftDate: '2026-11-30' }),
    ];
    const diensten = () => tabel().getAllByRole('row').slice(1).map((r) => /Dienst (\S+?),/.exec(tekst(r))?.[1]);
    const { rerender } = toon(ruilen);
    expect(diensten()).toEqual(['4', '3', '2', '1']);
    expect(lijst().getAllByRole('button').map((b) => /Dienst (\d+)/.exec(tekst(b))?.[1])).toEqual(['4', '3', '2', '1']);
    rerender(scherm(ruilen, { user: BEHEERDER }));
    expect(diensten()).toEqual(['4', '3', '6', '2', '1']);
  });

  it('een rij toont wie met wie ruilt, de dienst met de uren uit de planning, wat ervoor terugkomt en of de wissel gezien is', async () => {
    toon([
      ruil('uren', { status: 'approved', targetSeenAt: '2026-11-04T09:00:00.000Z' }),
      ruil('r2', { status: 'approved', shiftLine: '2606', swapType: 'overname', reason: 'Trouwfeest' }),
    ]);
    const [eerste, tweede] = [/Dienst 2505/, /Dienst 2606/].map((name) => tabel().getByRole('row', { name }));
    expect(tekst(eerste)).toContain('Anna Baert→ Bert Claeys');
    expect(tekst(eerste)).toContain('Dienst 2505, vr 20 november (06:15–14:30)');
    expect(tekst(eerste)).toContain('↔ in ruil: vrij (wo 25 nov)');
    expect(within(eerste).getByText('Gezien').closest('[title]')?.getAttribute('title')).toMatch(/^Bevestigd op .*4 november/);
    expect(tekst(tweede)).toContain('Overname');
    expect(tekst(tweede)).not.toContain('in ruil');
    expect(within(tweede).getByText('Niet bevestigd')).toBeTruthy();
    expect(tekst(rij(/Dienst 2505/))).toMatch(/^Anna Baert → Bert ClaeysDienst 2505 · vr 20 nov/);
    await klik(rij(/Dienst 2606/));
    const open = tekst(rij(/Dienst 2606/).closest('li'));
    expect(open).toContain('Toelichting van de aanvragerTrouwfeest');
    expect(open).toContain('Overname');
    expect(open).toContain('Niet bevestigd');
  });

  it('een ruil zonder eigen dag of dienst leest ze uit de planning, ook in het verloop op de telefoon', async () => {
    toon([ruil('uren', { shiftDate: undefined, shiftLine: undefined })]);
    expect(tekst(tabel().getAllByRole('row')[1])).toContain('Dienst 2505, vr 20 november (06:15–14:30)');
    await klik(rij(/Dienst 2505/));
    expect(tekst(rij(/Dienst 2505/).closest('li'))).toContain('Krijgt dienst 2505 op vr 20 nov');
  });

  it('telefoon: te weinig rust staat al op de dichte rij, de uitleg en "(jij)" bij de kijker staan in de uitklap', async () => {
    toon([ruil('r1', { targetDriverId: PLANNER.id, rust: [{ wie: 'collega', datum: '2026-11-20', dienst: '2505', rustVoor: 340, rustNa: null, teKort: true }] })]);
    const li = rij(/Dienst 2505/).closest('li')!;
    expect(within(li).getByText('Te weinig rust')).toBeTruthy();
    expect(tekst(li)).not.toContain('(jij)');
    await klik(rij(/Dienst 2505/));
    expect(tekst(li)).toContain('Pieter Planner (jij)');
    expect(tekst(li)).toContain('Te weinig rust: Jij, dienst 2505');
  });
});

describe('Beheer dienstruilen: elke knop doet het juiste met de juiste ruil', () => {
  const TWEE = (status: SwapRequest['status']) => [ruil('r1', { status }), ruil('r2', { status, shiftLine: '2606' })];

  it.each([['tabel'], ['lijst']])('%s: Afhandelen en Annuleren vragen eerst een bevestiging en gaan over precies die ruil', async (waar) => {
    const { onDecide } = toon(TWEE('approved'));
    if (waar === 'lijst') await klik(rij(/Dienst 2606/));
    const knop = (naam: string) => (waar === 'tabel'
      ? within(tabel().getByRole('row', { name: /Dienst 2606/ })) : within(rij(/Dienst 2606/).closest('li')!)).getByRole('button', { name: naam });
    await klik(knop('Afhandelen'));
    expect(onDecide).not.toHaveBeenCalled();
    await bevestig('Dienstruil afhandelen', 'Afhandelen');
    expect(onDecide).toHaveBeenLastCalledWith('r2', 'completed', 'approved');
    await klik(knop('Annuleren'));
    expect(onDecide).toHaveBeenCalledTimes(1);
    const vraag = await screen.findByRole('dialog', { name: 'Dienstruil annuleren' });
    await klik(within(vraag).getAllByRole('button', { name: 'Annuleren' }).at(-1)!);
    expect(onDecide).toHaveBeenLastCalledWith('r2', 'cancelled', 'approved');
  });

  it('telefoon: Goedkeuren en Afwijzen beslissen meteen over precies die ruil, en tot het antwoord er is zijn alleen haar knoppen bezig', async () => {
    let klaar: (ok: boolean) => void = () => {};
    const onDecide = vi.fn(() => new Promise<boolean>((r) => { klaar = r; }));
    toon(TWEE('accepted'), { onDecide });
    await klik(rij(/Dienst 2505/));
    await klik(rij(/Dienst 2606/));
    const knop = (dienst: string, naam: string) => within(rij(new RegExp(`Dienst ${dienst}`)).closest('li')!).getByRole<HTMLButtonElement>('button', { name: naam });
    await klik(knop('2606', 'Goedkeuren'));
    expect(onDecide).toHaveBeenLastCalledWith('r2', 'approved', 'accepted');
    const bezig = (b: HTMLElement) => b.getAttribute('aria-busy') === 'true' || (b as HTMLButtonElement).disabled;
    expect([knop('2606', 'Goedkeuren'), knop('2606', 'Afwijzen'), knop('2505', 'Goedkeuren'), knop('2505', 'Afwijzen')].map(bezig)).toEqual([true, true, false, false]);
    const inTabel = (dienst: string) => within(tabel().getByRole('row', { name: new RegExp(`Dienst ${dienst}`) }));
    expect(['Goedkeuren', 'Afwijzen'].map((n) => [bezig(inTabel('2606').getByRole('button', { name: n })), bezig(inTabel('2505').getByRole('button', { name: n }))])).toEqual([[true, false], [true, false]]);
    await act(async () => { klaar(true); });
    expect(notifyMock).toHaveBeenCalledExactlyOnceWith('Dienstruil goedgekeurd.', 'success');
    expect([knop('2606', 'Goedkeuren'), knop('2606', 'Afwijzen')].map(bezig), 'na het antwoord').toEqual([false, false]);
    await klik(knop('2505', 'Afwijzen'));
    expect(onDecide).toHaveBeenLastCalledWith('r1', 'rejected', 'accepted');
  });

  it('telefoon, wacht op de collega: de planner kan alleen afwijzen, een beheerder ook goedkeuren na een bevestiging', async () => {
    const { onDecide, rerender } = toon([ruil('r1', { status: 'pending' })]);
    await klik(rij(/Dienst 2505/));
    const knoppen = () => within(rij(/Dienst 2505/).closest('li')!).getAllByRole('button').slice(1).map((b) => b.getAttribute('aria-label') ?? tekst(b));
    const druk = (naam: string) => klik(within(rij(/Dienst 2505/).closest('li')!).getByRole('button', { name: naam }));
    expect(knoppen()).toEqual(['Wijzigingsgeschiedenis', 'Afwijzen']);
    await druk('Afwijzen');
    expect(onDecide.mock.calls).toEqual([['r1', 'rejected', 'pending']]);
    rerender(scherm([ruil('r1', { status: 'pending' })], { user: ADMIN, onDecide }));
    expect(knoppen()).toEqual(['Wijzigingsgeschiedenis', 'Afwijzen', 'Goedkeuren']);
    await druk('Afwijzen');
    expect(onDecide).toHaveBeenCalledTimes(2);
    expect(onDecide).toHaveBeenLastCalledWith('r1', 'rejected', 'pending');
    await druk('Goedkeuren');
    expect(onDecide).toHaveBeenCalledTimes(2);
    await bevestig('Direct goedkeuren', 'Toch goedkeuren');
    expect(onDecide).toHaveBeenLastCalledWith('r1', 'approved', 'pending');
  });

  it('de naam in de tabel opent het paneel van die ruil; Wijzigingsgeschiedenis haalt die van precies die ruil op', async () => {
    toon(TWEE('accepted'));
    await klik(within(tabel().getByRole('row', { name: /Dienst 2606/ })).getByRole('button', { name: /^Anna Baert/ }));
    expect(tekst(await screen.findByRole('dialog', { name: 'Anna Baert' }))).toContain('Dienst 2606');
    expect(window.location.pathname).toMatch(/\/r2$/);
    await klik(within(tabel().getByRole('row', { name: /Dienst 2505/, hidden: true })).getByRole('button', { name: 'Wijzigingsgeschiedenis', hidden: true }));
    expect(apiJsonMock).toHaveBeenLastCalledWith('/api/activity/swap/r1');
    await klik(lijst().getByRole('button', { name: /Dienst 2606/, hidden: true }));
    await klik(within(lijst().getByRole('button', { name: /Dienst 2606/, hidden: true }).closest('li')!).getByRole('button', { name: 'Wijzigingsgeschiedenis', hidden: true }));
    expect(apiJsonMock).toHaveBeenLastCalledWith('/api/activity/swap/r2');
  });

  it('telefoon: een eigen ruil van de planner staat ook in Mijn verzoeken, en klapt daar apart open en dicht', async () => {
    toon([ruil('r1', { requesterId: PLANNER.id })]);
    const mijn = within(screen.getByRole('list', { name: 'Mijn verzoeken' })).getByRole('button', { name: /Dienst 2505/ });
    const open = () => [rij(/Dienst 2505/), mijn].map((b) => b.getAttribute('aria-expanded'));
    await klik(rij(/Dienst 2505/));
    expect(open()).toEqual(['true', 'false']);
    await klik(mijn);
    await klik(rij(/Dienst 2505/));
    expect(open()).toEqual(['false', 'true']);
  });

  it('een rij die openstaat op de telefoon blijft open na een verversing, met de focus erop', async () => {
    const { rerender } = toon(TWEE('accepted'));
    const open = rij(/Dienst 2606/);
    await klik(open);
    open.focus();
    rerender(scherm([ruil('r3', { shiftLine: '2707', shiftDate: '2026-11-19' }), ...TWEE('accepted')]));
    expect(['2707', '2505', '2606'].map((d) => rij(new RegExp(`Dienst ${d}`)).getAttribute('aria-expanded'))).toEqual(['false', 'false', 'true']);
    expect([rij(/Dienst 2606/) === open, document.activeElement === open]).toEqual([true, true]);
  });
});

describe('Beheer dienstruilen: het ruiloverzicht afdrukken', () => {
  const van = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Ruiloverzicht, diensten vanaf' });
  const tot = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Ruiloverzicht, diensten tot en met' });
  const knop = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Ruiloverzicht' });
  const vul = async (veld: HTMLInputElement, waarde: string) => { await act(async () => { fireEvent.change(veld, { target: { value: waarde } }); fireEvent.blur(veld); }); };

  it('begint met de lopende week, volgt wat je kiest en opent precies die periode', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window);
    toon([ruil('r1')]);
    expect([van().value, tot().value]).toEqual(['02/11/2026', '08/11/2026']);
    await vul(tot(), '30/11/2026');
    expect(knop().title).toBe('Doorgevoerde wissels van de diensten van 02/11/2026 t/m 30/11/2026');
    await klik(knop());
    expect(open.mock.lastCall?.[0]).toMatch(/\?ruiloverzicht-van=2026-11-02&ruiloverzicht-tot=2026-11-30$/);
    // Schuift Vanaf voorbij Tot, dan schuift Tot mee.
    await vul(van(), '07/12/2026');
    expect([van().value, tot().value]).toEqual(['07/12/2026', '13/12/2026']);
  });

  it('een te lange periode: de knop staat uit en de reden staat erbij', async () => {
    toon([ruil('r1')]);
    await vul(tot(), '30/11/2027');
    expect(knop().disabled).toBe(true);
    expect(screen.getByRole('status', { name: '' }).textContent).toBe('De periode mag hoogstens 366 dagen beslaan.');
  });

  it('valt de laatste ruil weg, dan komt de lege staat en blijven de gekozen periode en de focus staan', async () => {
    const { rerender } = toon([ruil('r1')]);
    await vul(tot(), '30/11/2026');
    const veld = tot();
    veld.focus();
    rerender(scherm([]));
    expect(screen.getByText('Geen dienstruilen om te beoordelen')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(tot()).toBe(veld);
    expect([veld.value, document.activeElement === veld]).toEqual(['30/11/2026', true]);
  });
});
