import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/monitoring', () => ({ reportHandledError: vi.fn() }));

import { downloadBlob, notify, type ToastEventDetail } from '../lib/ui';
import { useToasts } from './useToasts';

/**
 * Een melding met een knop kan verouderen: staat er een nieuwer bestand klaar,
 * dan zou Bewaren het oude bewaren. Een export haalt daarom zijn vorige melding
 * weg. De andere meldingen blijven daar buiten, en Ongedaan maken gaat nooit weg.
 */
const KLAAR = '"export.xlsx" is klaar.';
const knop = (label: string) => ({ label, run: vi.fn() });
const wacht = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

let hook: { current: ReturnType<typeof useToasts> };
const meldingen = () => hook.current.toasts.map(({ message, action }) => [message, action?.label]);
/** Zoals App de meldingen van `notify` doorgeeft. */
const opToast = (e: Event) => { const d = (e as CustomEvent<ToastEventDetail>).detail; hook.current.showToast(d.message, d.tone, d.action, d.opties); };
const zetDeelblad = (share?: () => Promise<void>) => {
  Object.defineProperty(navigator, 'share', { configurable: true, value: share });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: share ? () => true : undefined });
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-11-05T13:05:00Z') });
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('standalone'), media: q }));
  zetDeelblad(async () => { throw Object.assign(new Error('de tik is verlopen'), { name: 'NotAllowedError' }); });
  const nee = { current: false };
  hook = renderHook(() => useToasts({ sessieBeeindigdRef: nee, toestelGeblokkeerdRef: nee, opnieuwLaden: () => undefined })).result;
  window.addEventListener('vhb-toast', opToast);
});
afterEach(() => {
  window.removeEventListener('vhb-toast', opToast);
  zetDeelblad();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const exporteer = (naam = 'export.xlsx') => act(async () => { await downloadBlob(naam, new Blob(['x'])); });

describe('een export haalt zijn vorige melding weg', () => {
  it('de nieuwe krijgt haar volle twintig seconden, ook al was de vorige bijna weg', async () => {
    await exporteer();
    await wacht(17_000);
    await exporteer();
    expect(meldingen()).toEqual([[KLAAR, 'Bewaren']]);
    await wacht(19_900);
    expect(meldingen()).toEqual([[KLAAR, 'Bewaren']]);
    await wacht(200);
    expect(meldingen()).toEqual([]);
  });

  it('een export met een andere naam laat ze staan', async () => {
    await exporteer();
    await exporteer('andere.xlsx');
    expect(meldingen()).toEqual([[KLAAR, 'Bewaren'], ['"andere.xlsx" is klaar.', 'Bewaren']]);
  });
});

describe('de andere meldingen', () => {
  it('een melding met Ongedaan maken gaat nooit weg, ook niet met dezelfde tekst', async () => {
    act(() => { notify(KLAAR, 'info', { action: knop('Ongedaan maken'), opties: { ongedaan: true } }); });
    await exporteer();
    // En zoals altijd komt er geen tweede met dezelfde tekst bij.
    expect(meldingen()).toEqual([[KLAAR, 'Ongedaan maken']]);
  });

  it('een melding zonder knop vervangt er nooit een met een knop', () => {
    act(() => { notify(KLAAR, 'info', { action: knop('Bewaren') }); });
    act(() => { notify(KLAAR, 'info'); });
    expect(meldingen()).toEqual([[KLAAR, 'Bewaren']]);
  });

  it('ook een fout die twee keer na elkaar komt, houdt de knop van de eerste', () => {
    act(() => { notify('Opslaan is mislukt.', 'error', { action: knop('Opnieuw proberen') }); });
    act(() => { notify('Opslaan is mislukt.', 'error', { action: knop('Nog eens') }); });
    expect(meldingen()).toEqual([['Opslaan is mislukt.', 'Opnieuw proberen']]);
  });
});
