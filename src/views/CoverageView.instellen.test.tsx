import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AppDataProvider } from '../app/AppDataContext';
import type { AppData } from '../app/useAppData';
import type { ToastEventDetail } from '../lib/ui';
import { CoverageView } from './CoverageView';

/**
 * Instellen op Openstaande diensten: wat het paneel van het scherm krijgt (de maand, de
 * lijsten, de open stukken) en wat het scherm daarna doet (bewaren, verversen, verwittigen).
 * Elke test loopt langs het echte scherm, met verzonnen gegevens.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

const INSTELLINGEN = {
  services: ['2102', '2203', '2607'],
  dayTypes: [{ name: 'schooldag', services: ['2102'] }, { name: 'zaterdag', services: ['2203'] }],
  weekdays: ['', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'zaterdag'],
  weekdayPeriods: [],
  overrides: [
    { from: '2020-02-03', to: '2020-02-07', dayType: 'zaterdag' },
    { from: '2021-02-15', to: '2021-02-19', dayType: 'zaterdag' },
    { from: '2099-02-16', to: '2099-02-20', dayType: 'zaterdag' },
  ],
};
const VOORSTELLEN = [
  { dayType: 'Zaterdag', dagen: 4, codes: [{ code: '2203', dagen: 4 }, { code: '2607', dagen: 3 }] },
  { dayType: 'zondag', dagen: 4, codes: [{ code: '2607', dagen: 4 }] },
];

let verzoeken: { adres: string; inhoud?: unknown }[];
let bewaren: () => unknown;
let voorstel: () => unknown;
let toasts: ToastEventDetail[];
const opToast = (e: Event) => { toasts.push((e as CustomEvent<ToastEventDetail>).detail); };
const gevraagd = (deel: string) => verzoeken.filter((v) => !v.inhoud && v.adres.includes(deel)).map((v) => v.adres);
const bewaard = () => verzoeken.filter((v) => v.inhoud).map((v) => v.inhoud as typeof INSTELLINGEN);

beforeEach(() => {
  window.history.replaceState(null, '', '/openstaande-diensten/2027-02');
  verzoeken = []; toasts = [];
  bewaren = () => ({ success: true });
  voorstel = () => ({ voorstellen: VOORSTELLEN });
  const antwoorden: Record<string, (vraag: URLSearchParams) => unknown> = {
    '/api/coverage-expectations': () => structuredClone(INSTELLINGEN),
    '/api/coverage-gaps': (vraag) => ({ planningTot: null, days: [{ date: vraag.get('from')!.slice(0, 8) + '03', dayType: 'schooldag', expected: 1, covered: 0, missing: ['2102'] }] }),
    '/api/coverage-expectation-check': () => ({ afwijkingen: [] }),
    '/api/coverage-expectations/voorstel': () => voorstel(),
  };
  vi.stubGlobal('fetch', vi.fn(async (adres: string, init?: RequestInit) => {
    const inhoud = init?.body ? JSON.parse(String(init.body)) : undefined;
    verzoeken.push({ adres, inhoud });
    const [pad, vraag] = adres.split('?');
    const uit = await (inhoud ? bewaren() : antwoorden[pad]?.(new URLSearchParams(vraag)));
    return uit instanceof Response ? uit : Response.json(uit ?? {});
  }));
  window.addEventListener('vhb-toast', opToast);
});
afterEach(async () => {
  await act(async () => {});
  cleanup();
  window.removeEventListener('vhb-toast', opToast);
  vi.unstubAllGlobals();
});

const rust = () => act(async () => { await new Promise((klaar) => setTimeout(klaar, 5)); });
/** Ruim genoeg voor een trage computer: het paneel van Instellen laadt pas bij het openen. */
const tot = (klopt: () => void) => vi.waitFor(async () => { await rust(); klopt(); }, { timeout: 4_000 });
const klik = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); await rust(); };
const knop = (naam: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name: naam });
const namen = () => screen.getAllByRole<HTMLInputElement>('textbox', { name: 'Naam dag-type' });
const staatOpen = (naam: string | RegExp) => knop(naam).getAttribute('aria-expanded');
const opent = async (data: Partial<AppData> = {}) => {
  render(<AppDataProvider value={data as AppData}><CoverageView /></AppDataProvider>);
  await tot(() => screen.getByRole('table', { name: 'Openstaande diensten februari 2027' }));
  await klik(knop('Instellen'));
  await tot(() => expect(namen()).toHaveLength(2));
};
/** Vraagt de browser om te bevestigen als je de pagina nu verlaat? */
const waarschuwt = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

describe('Openstaande diensten, Instellen', () => {
  it('bewaart wat er staat, ververst de open diensten van die maand en laat de rest van de app volgen', async () => {
    const refreshCoverageGaps = vi.fn(async () => {});
    await opent({ refreshCoverageGaps });
    expect(gevraagd('/api/coverage-gaps')).toEqual(['/api/coverage-gaps?from=2027-02-01&to=2027-02-28']);
    await klik(knop('Dag-type zaterdag uitklappen'));
    await klik(screen.getAllByRole('button', { name: '2607' }).at(-1)!);
    let los!: (uit: unknown) => void;
    bewaren = () => new Promise((klaar) => { los = klaar; });
    await klik(knop('Opslaan'));
    expect(knop('Opslaan…').disabled).toBe(true);
    expect(refreshCoverageGaps).not.toHaveBeenCalled();
    await act(async () => { los({ success: true }); });
    await tot(() => expect(knop('Opslaan').disabled).toBe(false));
    const { services: _, ...rest } = INSTELLINGEN;
    expect(bewaard()).toEqual([{ ...rest, dayTypes: [INSTELLINGEN.dayTypes[0], { name: 'zaterdag', services: ['2203', '2607'] }] }]);
    expect(gevraagd('/api/coverage-gaps')).toEqual(Array(2).fill('/api/coverage-gaps?from=2027-02-01&to=2027-02-28'));
    expect(refreshCoverageGaps).toHaveBeenCalledTimes(1);
    expect(gevraagd('/api/coverage-expectations')).toHaveLength(1);
  });

  it('zegt het als opslaan mislukt, ververst dan niets, en opnieuw proberen bewaart hetzelfde', async () => {
    const refreshCoverageGaps = vi.fn(async () => {});
    await opent({ refreshCoverageGaps });
    bewaren = () => Response.json({ error: 'Dit lukt nu niet.' }, { status: 400 });
    await klik(knop('Opslaan'));
    await tot(() => expect(toasts).toHaveLength(1));
    expect([toasts[0].tone, toasts[0].message, toasts[0].action?.label]).toEqual(['error', 'Opslaan is mislukt. Dit lukt nu niet. Pas de invoer aan en probeer het opnieuw.', 'Opnieuw proberen']);
    expect(knop('Opslaan').disabled).toBe(false);
    expect([gevraagd('/api/coverage-gaps').length, refreshCoverageGaps.mock.calls.length]).toEqual([1, 0]);
    bewaren = () => ({ success: true });
    await act(async () => { toasts[0].action!.run(); });
    await tot(() => expect(refreshCoverageGaps).toHaveBeenCalledTimes(1));
    expect(bewaard()[1]).toEqual(bewaard()[0]);
  });

  it('de browser waarschuwt zolang er iets onbewaard staat, ook met het paneel dicht', async () => {
    await opent();
    expect(waarschuwt()).toBe(false);
    fireEvent.change(namen()[1], { target: { value: 'zaterdag 2' } });
    expect(waarschuwt()).toBe(true);
    await klik(knop('Instellen'));
    expect(waarschuwt()).toBe(true);
    await klik(knop('Instellen'));
    await tot(() => expect(namen()[1].value).toBe('zaterdag 2'));
    await klik(knop('Opslaan'));
    await tot(() => expect(waarschuwt()).toBe(false));
    fireEvent.change(namen()[1], { target: { value: 'zaterdag' } });
    expect(waarschuwt()).toBe(true);
    fireEvent.change(namen()[1], { target: { value: 'zaterdag 2' } });
    expect(waarschuwt()).toBe(false);
  });

  it('een nieuwe lijst krijgt meteen de focus en staat open, en de andere kaarten houden hun stand', async () => {
    await opent();
    await klik(knop('Dag-type schooldag uitklappen'));
    await klik(knop('Dag-type'));
    expect(namen().map((v) => v.value)).toEqual(['', 'schooldag', 'zaterdag']);
    expect(document.activeElement).toBe(namen()[0]);
    const stand = () => screen.getAllByRole('button', { name: /^Dag-type .*(in|uit)klappen$/ }).map((b) => b.getAttribute('aria-expanded'));
    expect(stand()).toEqual(['true', 'true', 'false']);
    await klik(screen.getAllByRole('button', { name: 'Dag-type verwijderen' })[0]);
    expect(stand()).toEqual(['true', 'false']);
  });

  it('het voorstel gaat over de getoonde maand: het vraagt haar dagen, noemt haar naam en verdwijnt bij een andere maand', async () => {
    await opent();
    await klik(knop(/^Lijsten uit de planning/));
    await klik(knop('Haal voorstel op (februari 2027)'));
    expect(gevraagd('/voorstel')).toEqual(['/api/coverage-expectations/voorstel?from=2027-02-01&to=2027-02-28']);
    expect(knop('Maak dag-type met deze lijst')).toBeTruthy();
    // Dezelfde naam met een hoofdletter vervangt de lijst die er al staat.
    await klik(knop('Vervang lijst (nu 1)'));
    expect(toasts.map((t) => `${t.tone}: ${t.message}`)).toEqual(['success: Lijst voor “Zaterdag” klaargezet (2 diensten), controleer en sla op.']);
    expect(namen().map((v) => v.value)).toEqual(['schooldag', 'zaterdag']);
    expect(screen.getByText('Lijst klopt al')).toBeTruthy();
    await klik(knop('Volgende maand'));
    await tot(() => knop('Haal voorstel op (maart 2027)'));
    expect(screen.queryByText('Lijst klopt al')).toBeNull();
    await klik(knop('Haal voorstel op (maart 2027)'));
    expect(gevraagd('/voorstel')[1]).toBe('/api/coverage-expectations/voorstel?from=2027-03-01&to=2027-03-31');
    // Wat klaargezet was staat er nog, en de instellingen zijn niet opnieuw opgehaald.
    expect(screen.getByText('Lijst klopt al')).toBeTruthy();
    expect(gevraagd('/api/coverage-expectations')).toEqual(['/api/coverage-expectations', ...gevraagd('/voorstel')]);
  });

  it('mislukt het voorstel, dan zegt het scherm dat, is de knop weer vrij en vraagt opnieuw proberen dezelfde maand', async () => {
    await opent();
    await klik(knop(/^Lijsten uit de planning/));
    let los!: (uit: unknown) => void;
    voorstel = () => new Promise((klaar) => { los = klaar; });
    await klik(knop('Haal voorstel op (februari 2027)'));
    expect(knop('Berekenen…').disabled).toBe(true);
    await act(async () => { los(Response.json({ error: 'Dit lukt nu niet.' }, { status: 400 })); });
    await tot(() => expect(knop('Haal voorstel op (februari 2027)').disabled).toBe(false));
    expect(toasts.map((t) => [t.tone, t.message, t.action?.label])).toEqual([['error', 'Voorstel berekenen is mislukt. Dit lukt nu niet. Pas de invoer aan en probeer het opnieuw.', 'Opnieuw proberen']]);
    voorstel = () => ({ voorstellen: VOORSTELLEN });
    await act(async () => { toasts[0].action!.run(); });
    await tot(() => knop('Vervang lijst (nu 1)'));
    expect(gevraagd('/voorstel')).toEqual(Array(2).fill('/api/coverage-expectations/voorstel?from=2027-02-01&to=2027-02-28'));
  });

  it('de kalender zegt wat er ontbreekt, hoeveel dagen ze voorzet, en wanneer alles er al staat', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-04T08:00:00Z') });
    try {
      await opent();
      await klik(knop(/^Kalender 2026/));
      await klik(knop('Zet voor in de lijst'));
      expect(screen.getByText('Kies eerst bij minstens één groep een dag-type.')).toBeTruthy();
      fireEvent.change(screen.getByRole('combobox', { name: 'Dag-type voor feestdagen' }), { target: { value: 'zaterdag' } });
      expect(screen.queryByText('Kies eerst bij minstens één groep een dag-type.')).toBeNull();
      await klik(knop('Zet voor in de lijst'));
      const erbij = Number(/^(\d+) uitzonderingen voorgezet, controleer de lijst en sla op\.$/.exec(toasts[0].message)?.[1]);
      expect(erbij).toBeGreaterThan(2);
      expect(knop(/^Uitzonderingen/).textContent).toContain(`${3 + erbij} ingesteld · 2 verlopen`);
      await klik(knop('Zet voor in de lijst'));
      expect(screen.getByText('Alles uit de kalender staat al in de lijst.')).toBeTruthy();
      expect(toasts.map((t) => t.tone)).toEqual(['success']);
      // Valt er een dag uit de lijst, dan zet de kalender die terug en verdwijnt de regel.
      await klik(knop(/^Uitzonderingen/));
      await klik(screen.getAllByRole('button', { name: 'Uitzondering verwijderen' })[3]);
      await klik(knop('Zet voor in de lijst'));
      expect(screen.queryByText('Alles uit de kalender staat al in de lijst.')).toBeNull();
      expect(knop(/^Uitzonderingen/).textContent).toContain(`${3 + erbij} ingesteld · 2 verlopen`);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['een periode zonder datum', /^Standaard per weekdag/, 'Periode', 'Dag-type voor Maandag vanaf de ingangsdatum', 'Ingangsdatum van deze weekdag-toewijzing', /^Uitzonderingen/],
    ['een uitzondering zonder datum', /^Uitzonderingen/, 'Uitzondering', 'Dag-type', 'Van', /^Standaard per weekdag/],
  ])('%s: Opslaan bewaart niets, klapt dat stuk weer open en zet de focus op wat ontbreekt', async (_wat, stuk, erbij, lijst, ontbreekt, ander) => {
    await opent();
    expect([staatOpen(stuk), staatOpen(ander)]).toEqual(['false', 'false']);
    await klik(knop(stuk));
    await klik(knop(erbij));
    fireEvent.change(screen.getAllByRole('combobox', { name: lijst }).at(-1)!, { target: { value: 'zaterdag' } });
    await klik(knop(stuk));
    expect([staatOpen(stuk), staatOpen(ander)]).toEqual(['false', 'false']);
    await klik(knop('Opslaan'));
    expect([staatOpen(stuk), staatOpen(ander)]).toEqual(['true', 'false']);
    expect(document.activeElement?.getAttribute('aria-label')).toBe(ontbreekt);
    expect(bewaard()).toHaveLength(0);
  });

  it('telt de verlopen uitzonderingen, ruimt alleen die op, en verwijdert per stuk alleen de gekozen regel', async () => {
    await opent();
    await klik(knop(/^Uitzonderingen/));
    expect(knop(/^Uitzonderingen/).textContent).toContain('3 ingesteld · 2 verlopen');
    await klik(screen.getAllByRole('button', { name: 'Uitzondering verwijderen' })[1]);
    expect(screen.getAllByRole<HTMLInputElement>('textbox', { name: 'Van' }).map((v) => v.value)).toEqual(['03/02/2020', '16/02/2099']);
    expect(knop(/^Uitzonderingen/).textContent).toContain('2 ingesteld · 1 verlopen');
    await klik(knop('Ruim 1 verlopen op'));
    expect(knop(/^Uitzonderingen/).textContent).toContain('1 ingesteld,');
    await klik(knop('Opslaan'));
    expect(bewaard()[0].overrides).toEqual([INSTELLINGEN.overrides[2]]);
  });
});
