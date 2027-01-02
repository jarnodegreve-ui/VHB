import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveBus, LiveBussenAntwoord } from '../../shared/liveBussen';

const { apiJson, online } = vi.hoisted(() => ({ apiJson: vi.fn(), online: vi.fn(() => true) }));
vi.mock('../lib/api', () => ({ apiJson }));
vi.mock('../lib/useOnline', () => ({ useOnline: () => online(), pingBereik: async () => true }));
vi.mock('../lib/useMinWidth', () => ({ useMinWidth: () => false }));
vi.mock('../components/livebussen/kaart', () => ({ maakKaart: () => ({ zet: vi.fn(), toonAlles: vi.fn(), naar: vi.fn(), zoom: vi.fn(), lijst: vi.fn(), stand: vi.fn(), weg: vi.fn() }) }));

import { LiveBussenView } from './LiveBussenView';

/** Geen enkele bus heeft een verse plaats. Alle nummers en plaatsen zijn verzonnen. */
const MIDDAG = Date.parse('2026-06-15T10:00:00Z'); // 12.00 uur in Brussel
const MINUUT = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const stand = (nu: number, o: Partial<LiveBussenAntwoord> = {}): LiveBussenAntwoord => ({ staat: 'vers', nu: iso(nu), opgehaald: iso(nu), bussen: [], zonderPlaats: [], ...o });
const bus = (gemeten: number): LiveBus => ({
  bus: '990001', dag: '2026-06-15', lat: 51, lon: 3.5, richting: 90, gemeten: iso(gemeten), loop: '9901', dienst: '901',
  van: null, naar: null, vertrek: null, aankomst: null, vertraging: 0, vertrektOm: null, volgende: null, laatsteRit: false,
});
const PLANNER = { id: '7', name: 'Test Planner', role: 'planner' } as never;
const scherm = <LiveBussenView currentUser={PLANNER} shifts={[]} />;
const wacht = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** De titel en de tekst van de lege toestand. */
const leeg = () => { const h3 = screen.getByRole('heading', { level: 3 }); return [h3.textContent, h3.nextElementSibling?.textContent]; };
/** De regel onder de titel van het scherm, en of het puntje groen is. */
const kop = () => { const h1 = screen.getByRole('heading', { level: 1 }); return [h1.nextElementSibling?.textContent, h1.parentElement!.querySelector('.bg-emerald-500') !== null]; };
const ZIN = (wanneer: string) => `De laatste positie die we van onze bussen hebben, is van ${wanneer}. Rijden er nu bussen, dan geeft De Lijn niet door waar ze zijn.`;
const VOET = 'Bron: De Lijn. Een positie kan tot een minuut oud zijn.';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(MIDDAG);
  apiJson.mockReset();
  online.mockReturnValue(true);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Live voertuigen, alleen oude plaatsen', () => {
  it('zegt van wanneer de laatste is, en niet dat er geen bus rijdt', async () => {
    apiJson.mockResolvedValue(stand(MIDDAG, { laatstGemeten: iso(MIDDAG - 28 * MINUUT) }));
    render(scherm);
    await wacht();
    expect(leeg()).toEqual(['Geen recente posities', ZIN('11:32')]);
    // Hoeveel er rijden weten we niet, en vers is het niet.
    expect(kop()).toEqual(['Bijgewerkt om 12:00', false]);
    expect(document.body.textContent).not.toMatch(/Er rijdt nu geen bus|onderweg|een minuut oud/);
    expect(screen.getByText('Bron: De Lijn.')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Bussen' })).toBeNull();
  });
  it.each([
    ['dezelfde nacht: alleen het uur', '2026-06-16T00:50:00+02:00', '2026-06-16T00:20:00+02:00', '00:20'],
    ['over middernacht: met de dag', '2026-06-16T00:20:00+02:00', '2026-06-15T23:58:00+02:00', 'ma 15 jun, 23:58'],
    ['precies een dag oud: met de dag', '2026-06-16T12:00:00+02:00', '2026-06-15T12:00:00+02:00', 'ma 15 jun, 12:00'],
    ['op 1 januari: met de dag en het jaar', '2027-01-01T05:00:00+01:00', '2026-12-31T23:58:00+01:00', 'do 31 dec 2026, 23:58'],
  ])('%s', async (_wat, nu, gemeten, soll) => {
    vi.setSystemTime(Date.parse(nu));
    apiJson.mockResolvedValue(stand(Date.parse(nu), { laatstGemeten: iso(Date.parse(gemeten)) }));
    render(scherm);
    await wacht();
    expect(leeg()).toEqual(['Geen recente posities', ZIN(soll)]);
  });
  it.each([['een dag voor', 24 * 60 * MINUUT], ['een jaar achter', -365 * 24 * 60 * MINUUT]])('loopt het toestel %s, dan telt de dag van de server', async (_hoe, scheef) => {
    vi.setSystemTime(MIDDAG + scheef);
    apiJson.mockResolvedValue(stand(MIDDAG, { laatstGemeten: iso(MIDDAG - 28 * MINUUT) }));
    const { unmount } = render(scherm);
    await wacht();
    expect(leeg()).toEqual(['Geen recente posities', ZIN('11:32')]);
    unmount();
    apiJson.mockResolvedValue(stand(MIDDAG, { laatstGemeten: iso(MIDDAG - 24 * 60 * MINUUT) }));
    render(scherm);
    await wacht();
    expect(leeg()).toEqual(['Geen recente posities', ZIN('zo 14 jun, 12:00')]);
  });
  it('wordt de laatste plaats op het scherm zelf te oud, dan staat het er meteen, zonder haar nummer', async () => {
    apiJson.mockResolvedValueOnce(stand(MIDDAG, { bussen: [bus(MIDDAG - 14.9 * MINUUT)] })).mockImplementation(() => new Promise(() => {}));
    render(scherm);
    await wacht();
    expect(kop()).toEqual(['1 onderweg · bijgewerkt om 12:00', true]);
    await wacht(20_000);
    expect(leeg()).toEqual(['Geen recente posities', ZIN('11:45')]);
    expect(kop()).toEqual(['Bijgewerkt om 12:00', false]);
    expect(document.body.textContent).not.toMatch(/9900\d\d/);
  });
  it.each([['antwoordt De Lijn niet meer', true, 'Er komt nu niets nieuws binnen van De Lijn.'], ['heeft het toestel geen bereik', false, 'Je hebt geen bereik.']])('%s, dan zegt de tekst alleen iets over de stand die er staat', async (_wat, bereik, reden) => {
    apiJson.mockResolvedValueOnce(stand(MIDDAG, { bussen: [bus(MIDDAG - 14 * MINUUT)] }));
    const { rerender } = render(scherm);
    await wacht();
    apiJson.mockImplementation(async () => stand(Date.now(), { staat: 'geen_antwoord', opgehaald: null }));
    online.mockReturnValue(bereik);
    rerender(scherm);
    await wacht(2 * MINUUT);
    expect(screen.getByRole('status').textContent).toBe(`${reden} Dit is de stand van 12:00.`);
    expect(leeg()).toEqual(['Geen recente posities', 'De laatste positie die we van onze bussen hebben, is van 11:46.']);
    expect(kop()).toEqual(['Bijgewerkt om 12:00', false]);
  });
  it('komt er weer een verse plaats, dan staat de bus er weer', async () => {
    apiJson.mockResolvedValueOnce(stand(MIDDAG, { laatstGemeten: iso(MIDDAG - 28 * MINUUT) })).mockImplementation(async () => stand(Date.now(), { bussen: [bus(Date.now())] }));
    render(scherm);
    await wacht();
    expect(leeg()[0]).toBe('Geen recente posities');
    await wacht(20_000);
    expect(screen.getByRole('list', { name: 'Bussen' }).textContent).toContain('990001');
    expect(kop()).toEqual(['1 onderweg · bijgewerkt om 12:00', true]);
    expect(document.body.textContent).not.toContain('Geen recente posities');
    expect(screen.getByText(VOET)).toBeTruthy();
  });
});

it('een lijst zonder bus van ons blijft "Er rijdt nu geen bus", ook van een vorige server', async () => {
  apiJson.mockResolvedValue(stand(MIDDAG));
  render(scherm);
  await wacht();
  expect(leeg()).toEqual(['Er rijdt nu geen bus', 'Zodra een van onze bussen vertrekt, zie je hem hier.']);
  expect(kop()).toEqual(['0 onderweg · bijgewerkt om 12:00', true]);
  expect(screen.getByText(VOET)).toBeTruthy();
});
