import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { LeaveRequest, Shift, SwapRequest, User } from '../../types';

const { apiJsonMock } = vi.hoisted(() => ({ apiJsonMock: vi.fn() }));
vi.mock('../../lib/api', () => ({ apiJson: apiJsonMock, apiFetch: vi.fn() }));
vi.mock('../../app/AppDataContext', () => ({ useOptioneleAppData: () => null, useAppDataContext: () => null }));

import { SwapRequestsView } from '../../views/SwapRequestsView';
import { apiFetch } from '../../lib/api';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Ronde 29C: het venster om een dienstruil aan te vragen kreeg een eigen
 * bestand en een eigen hook. Deze proeven gaan over het doorgeven tussen het
 * scherm, de hook en het venster: krijgt elk stuk wat het nodig heeft, en
 * blijft een aanvraag leven zolang het scherm openstaat? Wat er in stap 2 en 3
 * op de kaarten staat, ligt vast in SwapRequestsView.test.tsx.
 */
const persoon = (id: string, name: string, role = 'chauffeur') => ({ id, name, employeeId: id, role, isActive: true }) as User;
const [KIJKER, ANNA, BERT, PLANNER] = [persoon('c1', 'Chauffeur A'), persoon('k1', 'Anna Baert'), persoon('k2', 'Bert Claeys'), persoon('p1', 'Pieter Planner', 'planner')];
const dienst = (id: string, date: string, line: string, extra: Partial<Shift> = {}) => ({ id, date, startTime: '08:00', endTime: '16:00', line, busNumber: '', loopnr: '', driverId: KIJKER.id, ...extra }) as Shift;
const DIENSTEN = [dienst('s1', '2026-11-20', '2101'), dienst('s2', '2026-11-21', '2202')];

const klik = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
/** Het venster zelf, ook als de vraag om niet te bewaren erboven staat. */
const dialoog = () => screen.getByText(/^Stap \d van 3$/).closest<HTMLElement>('[role="dialog"]')!;
const venster = () => within(dialoog());
const knop = (naam: string | RegExp) => venster().getByRole<HTMLButtonElement>('button', { name: naam });
const uitleg = () => venster().getByRole<HTMLTextAreaElement>('textbox', { name: /Info voor je collega/ });
const formulier = () => dialoog().querySelector('form')!;
const kiesCollega = async (naam: RegExp) => {
  await klik(knop(naam));
  await waitFor(() => expect(venster().queryByText('Diensten laden…')).toBeNull());
};
const scrollTo = vi.fn();
type Eigenschappen = Partial<Parameters<typeof SwapRequestsView>[0]>;
const scherm = (extra: Eigenschappen = {}) => (
  <SwapRequestsView user={KIJKER} swaps={[]} shifts={DIENSTEN} users={[ANNA, BERT, KIJKER, PLANNER]} onSave={vi.fn().mockResolvedValue(true)} {...extra} />
);
const aanvragen = async () => { await klik(screen.getByRole('button', { name: 'Dienstruil aanvragen' })); };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-11-05T10:00:00+01:00'), toFake: ['Date'] });
  scrollTo.mockReset();
  Element.prototype.scrollTo = scrollTo as unknown as typeof Element.prototype.scrollTo;
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
  // Op de dag van de dienst is Anna vrij en rijdt Bert; daarna rijdt Bert drie keer en is hij één dag vrij.
  apiJsonMock.mockReset().mockImplementation(async (url: string) => {
    if (url.includes('takeover=1')) return { days: ['2026-11-20', '2026-11-21'].map((date) => ({ date, working: [BERT.id], leave: [], free: [ANNA.id], lines: { [BERT.id]: '2303' }, takeover: { [ANNA.id]: 'bv' }, reden: {} })) };
    if (url.startsWith('/api/availability')) {
      return { days: [['2026-11-21', '2404'], ['2026-11-25', '2505'], ['2026-12-05', '2606']].map(([date, code]) => ({ date, working: [BERT.id], leave: [], free: [ANNA.id], lines: { [BERT.id]: code } })).concat([{ date: '2026-12-09', working: [], leave: [], free: [ANNA.id, BERT.id], lines: {} } as never]) };
    }
    return { ruilen: [], totaal: 0 };
  });
  vi.mocked(apiFetch).mockReset().mockImplementation(async (url) => (String(url).startsWith('/api/month-planning?month=2026-12')
    ? new Response(JSON.stringify({ month: '2026-12', dates: [], drivers: [], cells: { [BERT.id]: { '2026-12-05': { code: '2606', kind: 'service', label: 'Dienst 2606', segments: ['06:45–10:00', '15:45–19:35'] } } } }), { status: 200 })
    : new Response('{}', { status: 200 })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('Een dienstruil aanvragen: scherm, hook en venster', () => {
  it.each([['Bert Claeys', /Dienst 2606/], ['Anna Baert', /^Zonder tegenprestatie/]])('sluiten vraagt met invoer eerst een bevestiging; de knop in de kop opent daarna altijd een lege aanvraag (met %s)', async (naam, keuze) => {
    render(scherm({ shifts: Array.from({ length: 10 }, (_, i) => dienst(`s${i}`, `2026-11-${20 + i}`, `21${10 + i}`)) }));
    await aanvragen();
    // Zonder invoer sluit het venster meteen. Het dooft uit en springt niet weg.
    await klik(knop('Sluiten'));
    expect(screen.queryByRole('dialog')).not.toBeNull();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await aanvragen();
    await klik(knop('Meer tonen (2 extra)'));
    await klik(knop(/Dienst 2110/));
    fireEvent.change(venster().getByRole('searchbox'), { target: { value: 'niemand' } });
    expect(venster().getByText('Geen collega gevonden met die naam.')).toBeTruthy();
    fireEvent.change(venster().getByRole('searchbox'), { target: { value: naam.slice(0, 4).toLowerCase() } });
    await kiesCollega(new RegExp(naam));
    expect(venster().getByText(/^Jij geeft/).textContent).toContain(`dienst 2110 (vr 20 nov) aan ${naam}.`);
    await klik(knop(keuze));
    fireEvent.change(uitleg(), { target: { value: 'Een verzonnen uitleg' } });
    await klik(knop('Sluiten'));
    await klik(within(screen.getByRole('dialog', { name: 'Wijzigingen niet bewaren?' })).getByRole('button', { name: 'Niet bewaren' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // De nieuwe aanvraag is nog niet aangeraakt, dus sluiten vraagt weer niets.
    await aanvragen();
    await klik(knop('Sluiten'));
    expect(screen.queryByRole('dialog', { name: 'Wijzigingen niet bewaren?' })).toBeNull();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await aanvragen();
    expect(venster().getByText('Stap 1 van 3')).toBeTruthy();
    expect(knop('Meer tonen (2 extra)')).toBeTruthy();
    expect(knop(/Dienst 2110/).className).not.toContain('bg-surface-muted');
    await klik(knop(/Dienst 2110/));
    expect(venster().getByRole<HTMLInputElement>('searchbox').value).toBe('');
    await kiesCollega(new RegExp(naam));
    expect([uitleg().value, knop('Ruilverzoek versturen').disabled]).toEqual(['', true]);
  });

  it('vanuit het rooster: meteen stap 2 met die dienst, zonder de keuzes van ervoor, en één seintje terug', async () => {
    const onPreselectConsumed = vi.fn();
    // De tweede rij van een gesplitste dienst: de kaart draagt het id van de eerste.
    const shifts = [dienst('g1', '2026-11-20', '2101', { endTime: '10:00' }), dienst('g2', '2026-11-20', '2101', { startTime: '15:00' }), DIENSTEN[1]];
    const { rerender } = render(scherm({ shifts, onPreselectConsumed }));
    expect(onPreselectConsumed).not.toHaveBeenCalled();
    await aanvragen();
    await klik(knop(/Dienst 2202/));
    fireEvent.change(venster().getByRole('searchbox'), { target: { value: 'anna' } });
    await kiesCollega(/Anna Baert/);
    await klik(knop(/^Zonder tegenprestatie/));
    await klik(knop('Sluiten'));
    await klik(screen.getByRole('button', { name: 'Niet bewaren' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const onSave = vi.fn().mockResolvedValue(true);
    await act(async () => { rerender(scherm({ shifts, onSave, onPreselectConsumed, preselectShiftId: 'g2' })); });
    expect(onPreselectConsumed).toHaveBeenCalledTimes(1);
    expect(venster().getByText('Stap 2 van 3').parentElement!.textContent).toContain('Met welke collega?');
    expect(venster().getByText('Dienst 2101')).toBeTruthy();
    expect([venster().getByRole<HTMLInputElement>('searchbox').value, knop(/Anna Baert/).className.includes('bg-surface-muted')]).toEqual(['', false]);
    await kiesCollega(/Anna Baert/);
    expect(knop('Ruilverzoek versturen').disabled).toBe(true);
    fireEvent.change(uitleg(), { target: { value: 'Een verzonnen uitleg' } });
    await klik(knop(/^Zonder tegenprestatie/));
    await klik(knop('Vraag om over te nemen'));
    expect(onSave.mock.calls[0][0]).toEqual([expect.objectContaining({ shiftId: 'g1', requesterId: KIJKER.id, targetDriverId: ANNA.id, swapType: 'overname', reason: 'Een verzonnen uitleg' })]);
  });

  it('elke stap begint bovenaan', async () => {
    render(scherm());
    await aanvragen();
    for (const stap of [() => klik(knop(/Dienst 2101/)), () => kiesCollega(/Bert Claeys/), () => klik(knop('Vorige stap'))]) {
      scrollTo.mockClear();
      await stap();
      expect(scrollTo.mock.calls).toEqual([[{ top: 0 }]]);
      expect(scrollTo.mock.contexts[0]).toBe(formulier());
    }
  });

  it('stap 1: een dienst waarvoor al een ruil loopt, is niet te kiezen; een staflid zonder diensten krijgt een andere uitleg', async () => {
    const loopt = { id: 'r1', shiftId: 's1', requesterId: KIJKER.id, targetDriverId: BERT.id, status: 'pending', createdAt: '2026-11-04T08:00:00.000Z', shiftDate: '2026-11-20', shiftLine: '2101' } as SwapRequest;
    const eerste = render(scherm({ swaps: [loopt] }));
    await aanvragen();
    expect([knop(/Dienst 2101/).disabled, knop(/Dienst 2202/).disabled]).toEqual([true, false]);
    expect(knop(/Dienst 2101/).textContent).toContain('Ruil loopt al');
    eerste.unmount();
    render(scherm({ user: PLANNER }));
    await aanvragen();
    expect(venster().getByText(/Je hebt geen komende diensten om te ruilen/).textContent).toContain('Via Systeemstatus');
  });

  it('stap 3: wie zelf rijdt of verlof heeft kan die dag niet kiezen, met de reden erbij; de uren van de collega komen van het bord', async () => {
    const verlof = { id: 'v1', userId: KIJKER.id, startDate: '2026-11-24', endDate: '2026-11-26', status: 'approved', type: 'verlof' } as unknown as LeaveRequest;
    render(scherm({ leaveRequests: [verlof] }));
    await aanvragen();
    await klik(knop(/Dienst 2101/));
    await kiesCollega(/Bert Claeys/);
    const dagen = () => venster().getAllByText(/^(Dienst 2[456]0|Vrije dag van de collega)/).map((el) => el.textContent!.replace(/\u00a0/g, ' '));
    await waitFor(() => expect(dagen()).toEqual(['Dienst 2606 · 06:45–10:00 · 15:45–19:35', 'Vrije dag van de collega']));
    await klik(knop('Meer tonen'));
    expect(dagen().slice(2)).toEqual(['Dienst 2404, jij rijdt al dienst 2202', 'Dienst 2505, jij hebt die dag verlof']);
    expect(['Dienst 2606', 'Dienst 2404', 'Dienst 2505'].map((dag) => venster().queryAllByRole('button', { name: new RegExp(dag) }).length)).toEqual([1, 0, 0]);
  });

  it('versturen: de knop is bezig tot het antwoord er is, de andere ruilen gaan mee, en pas als het lukt sluit het venster', async () => {
    const ander = { id: 'r9', shiftId: 'x', requesterId: BERT.id, targetDriverId: ANNA.id, status: 'rejected', createdAt: '2026-11-04T08:00:00.000Z' } as SwapRequest;
    let antwoord: (ok: boolean) => void = () => {};
    const onSave = vi.fn(() => new Promise<boolean>((r) => { antwoord = r; }));
    render(scherm({ swaps: [ander], onSave }));
    await aanvragen();
    await klik(knop(/Dienst 2101/));
    await kiesCollega(/Bert Claeys/);
    await klik(knop(/Dienst 2606/));
    fireEvent.change(uitleg(), { target: { value: 'Een verzonnen uitleg' } });
    const bezig = () => knop(/Ruilverzoek versturen/).getAttribute('aria-busy');
    expect(bezig()).not.toBe('true');
    await klik(knop('Ruilverzoek versturen'));
    expect(bezig()).toBe('true');
    await act(async () => { fireEvent.submit(formulier()); });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]).toEqual([[ander, expect.objectContaining({ shiftId: 's1', targetDriverId: BERT.id, returnDate: '2026-12-05', returnCode: '2606', reason: 'Een verzonnen uitleg', swapType: 'ruil', status: 'pending' })]]);
    // Mislukt het, dan blijft alles staan en kan het opnieuw.
    await act(async () => antwoord(false));
    expect([bezig() === 'true', uitleg().value, knop(/Dienst 2606/).className.includes('bg-surface-muted')]).toEqual([false, 'Een verzonnen uitleg', true]);
    await klik(knop('Ruilverzoek versturen'));
    await act(async () => antwoord(true));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  it('is er die dag niemand vrij, dan zegt stap 2 dat, met de datum', async () => {
    apiJsonMock.mockImplementation(async (url: string) => (url.includes('takeover=1')
      ? { days: [{ date: '2026-11-20', working: [ANNA.id, BERT.id], leave: [], free: [], lines: { [ANNA.id]: '2303', [BERT.id]: '2304' }, takeover: {}, reden: {} }] }
      : url.startsWith('/api/availability') ? { days: [] } : { ruilen: [], totaal: 0 }));
    render(scherm());
    await aanvragen();
    await klik(knop(/Dienst 2101/));
    expect((await venster().findByText(/^Niemand is vrij op/)).textContent).toContain('vr 20 november');
  });
});
