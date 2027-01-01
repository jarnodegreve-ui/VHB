import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CoverageView } from './CoverageView';

/**
 * De dagen van Openstaande diensten: als tabel en als lijst staat er hetzelfde, en de
 * dag uit het adres krijgt in beide haar markering en één keer de focus. Verzonnen gegevens.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

type Dag = { date: string; missing: string[]; uitval?: Record<string, { name: string; reason: string }> };
const WOENSDAG = '2027-01-06';
const DONDERDAG = '2027-01-07';
const VRIJDAG = '2027-01-08';
const DAGEN: Dag[] = [
  { date: WOENSDAG, missing: [] },
  { date: DONDERDAG, missing: ['2102', '2607'], uitval: { 2102: { name: 'Anna Voorbeeld', reason: 'ziek' }, 2607: { name: 'Bert Voorbeeld', reason: 'klein verlet' } } },
  { date: VRIJDAG, missing: ['2203', '2204', '2205'], uitval: { 2204: { name: 'Celia Voorbeeld', reason: 'verlof' }, 2205: { name: 'Dries Voorbeeld', reason: 'uit dienst' } } },
  { date: '2027-02-04', missing: ['2102'] },
];
const ANTWOORDEN: Record<string, (vraag: URLSearchParams) => unknown> = {
  '/api/coverage-expectations': () => ({ services: ['2102'], dayTypes: [{ name: 'schooldag', services: ['2102'] }], weekdays: Array(7).fill('schooldag'), weekdayPeriods: [], overrides: [] }),
  '/api/coverage-gaps': (vraag) => ({ planningTot: null, days: DAGEN.filter((d) => d.date >= vraag.get('from')! && d.date <= vraag.get('to')!).map((d) => ({ dayType: 'schooldag', expected: 5, covered: 5 - d.missing.length, ...d })) }),
  '/api/coverage-expectation-check': () => ({ afwijkingen: [] }),
};

beforeEach(() => {
  // Vaste klok buiten de maanden hieronder: de lopende maand staat bewust niet in het adres.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T08:00:00Z') });
  vi.stubGlobal('fetch', vi.fn(async (adres: string) => {
    const [pad, vraag] = adres.split('?');
    return Response.json(ANTWOORDEN[pad]?.(new URLSearchParams(vraag)) ?? {});
  }));
  // jsdom kent geen maten: de tabel is zichtbaar, de lijst niet, zoals op een breed scherm.
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.tagName === 'TR' ? [{}] : []) as unknown as DOMRectList;
  });
});
afterEach(async () => {
  await act(async () => {});
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const rust = () => act(async () => { await new Promise((klaar) => setTimeout(klaar, 20)); });
const open = async (adres: string) => {
  window.history.replaceState(null, '', adres);
  const { container } = render(<CoverageView />);
  await waitFor(() => expect(container.querySelector('tr[data-record]')).not.toBeNull());
  await rust();
  const rijen = (datum: string) => ['tr', 'li'].map((soort) => container.querySelector<HTMLElement>(`${soort}[data-record="${datum}"]`));
  const gemerkt = () => [...container.querySelectorAll('[aria-current="true"][data-record]')].map((rij) => `${rij.tagName} ${rij.getAttribute('data-record')}`);
  return { container, rijen, gemerkt };
};

describe('Openstaande diensten, de dagen', () => {
  it('toont per dag de dekking en de open diensten, met wie er uitviel en waarom, gelijk in tabel en lijst', async () => {
    const { rijen } = await open('/openstaande-diensten/2027-01');
    expect(screen.getByRole('table', { name: 'Openstaande diensten januari 2027' })).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Openstaande diensten januari 2027' })).toBeTruthy();
    expect(rijen(WOENSDAG), 'een dag zonder open dienst staat achter het filter').toEqual([null, null]);
    for (const rij of rijen(DONDERDAG)) {
      expect(rij!.textContent).toContain('Do 7 jan');
      expect(rij!.textContent).toContain('3/5 gedekt');
      const [ziek, verlet] = within(rij!).getAllByTitle('Bekijk wie vrij is');
      expect(ziek.textContent).toBe('2102· Anna Voorbeeld· ziek');
      expect(within(ziek).getByText('· ziek').className).toContain('text-rose-700');
      expect(verlet.textContent).toBe('2607· Bert Voorbeeld· klein verlet');
      expect(within(verlet).getByText('· klein verlet').className).toContain('text-blue-700');
    }
    for (const rij of rijen(VRIJDAG)) {
      expect(rij!.textContent).toContain('Vr 8 jan');
      expect(rij!.textContent).toContain('2/5 gedekt');
      const [kaal, verlof, weg] = within(rij!).getAllByTitle('Bekijk wie vrij is');
      expect(kaal.textContent).toBe('2203');
      expect(within(verlof).getByText('· verlof').className).toContain('text-emerald-700');
      expect(within(weg).getByText('· uit dienst').className).toContain('text-amber-700');
    }

    fireEvent.click(screen.getByRole('button', { name: 'Alleen dagen met gaten' }));
    for (const rij of rijen(WOENSDAG)) {
      expect(rij!.textContent).toContain('5/5 gedekt');
      expect(rij!.textContent).toContain('volledig gedekt');
    }
  });

  it('merkt alleen de dag uit het adres, in tabel en lijst, en geeft de zichtbare rij één keer de focus', async () => {
    const { rijen, gemerkt } = await open(`/openstaande-diensten/2027-01/${DONDERDAG}`);
    expect(gemerkt()).toEqual([`TR ${DONDERDAG}`, `LI ${DONDERDAG}`]);
    for (const rij of rijen(DONDERDAG)) { expect(rij!.tabIndex).toBe(-1); expect(rij!.className).toContain('bg-slate-100/60'); }
    for (const rij of rijen(VRIJDAG)) { expect(rij!.hasAttribute('tabindex')).toBe(false); expect(rij!.className).not.toContain('bg-slate-100/60'); }
    await waitFor(() => expect(document.activeElement).toBe(rijen(DONDERDAG)[0]));

    // Iets anders doen op het scherm haalt de focus niet terug naar de rij.
    const filter = screen.getByRole('button', { name: 'Alleen dagen met gaten' });
    act(() => { filter.focus(); fireEvent.click(filter); });
    await rust();
    expect(document.activeElement).toBe(filter);
    expect(gemerkt()).toEqual([`TR ${DONDERDAG}`, `LI ${DONDERDAG}`]);
  });

  it('toont na het bladeren de andere maand, zonder de dag uit het adres', async () => {
    const { rijen, gemerkt } = await open(`/openstaande-diensten/2027-01/${DONDERDAG}`);
    fireEvent.click(screen.getByRole('button', { name: 'Volgende maand' }));
    await waitFor(() => expect(rijen('2027-02-04')[0]).not.toBeNull());
    await rust();
    expect(screen.getByRole('table', { name: 'Openstaande diensten februari 2027' })).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Openstaande diensten februari 2027' })).toBeTruthy();
    expect(gemerkt()).toEqual([]);
    expect(window.location.pathname).toBe('/openstaande-diensten/2027-02');
  });
});
