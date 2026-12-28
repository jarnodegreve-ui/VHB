import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveBus, LiveBussenAntwoord } from '../../shared/liveBussen';

const { apiJson, online } = vi.hoisted(() => ({ apiJson: vi.fn(), online: vi.fn(() => true) }));
vi.mock('../lib/api', () => ({ apiJson }));
vi.mock('../lib/useOnline', () => ({ useOnline: () => online() }));

import { LiveBussenView } from './LiveBussenView';

/** Alle nummers, diensten en plaatsen in dit bestand zijn verzonnen. */
const START = Date.parse('2026-06-15T10:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const bus = (nummer: string, o: Partial<LiveBus> = {}): LiveBus => ({
  bus: nummer, dag: '2026-06-15', lat: 51, lon: 3.5, richting: 90, gemeten: iso(Date.now() - 20_000), loop: '9901', dienst: '901',
  van: 'Oosterdam', naar: 'Westkapel', vertrek: '11:30', aankomst: '12:20', vertraging: 0, vertrektOm: null, volgende: { vertrek: '12:40', naar: 'Oosterdam' }, ...o,
});
const stand = (o: Partial<LiveBussenAntwoord> = {}): LiveBussenAntwoord => ({ staat: 'vers', nu: iso(Date.now()), opgehaald: iso(Date.now()), bussen: [bus('990001')], zonderPlaats: ['990008'], ...o });
const PERSOON = { id: '7', name: 'Test Chauffeur', role: 'chauffeur' } as never;
const toon = (shifts: unknown[] = []) => render(<LiveBussenView currentUser={PERSOON} shifts={shifts as never} />);
const wacht = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const zichtbaar = (aan: boolean) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (aan ? 'visible' : 'hidden') });
  document.dispatchEvent(new Event('visibilitychange'));
};
const rijen = () => within(screen.getByRole('list', { name: 'Bussen' })).getAllByRole('listitem');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  apiJson.mockReset().mockImplementation(async () => stand());
  online.mockReturnValue(true);
});
afterEach(() => { cleanup(); zichtbaar(true); vi.useRealTimers(); });

describe('Live bussen, de lijst', () => {
  it('toont per bus het volledige nummer, van en naar, dienst, loop, vertraging en de volgende rit', async () => {
    apiJson.mockResolvedValue(stand({ bussen: [bus('990001', { vertraging: 6 })] }));
    toon();
    await wacht();
    expect(rijen()[0].textContent).toBe('990001Oosterdam  naar  Westkapel+6\u202Fmin te laatdienst901loop 9901daarna 12:40 naar Oosterdam');
    expect(screen.getByText('1 onderweg, 1 te laat · bijgewerkt om 12:00')).toBeTruthy();
    expect(screen.getByText('990008')).toBeTruthy();
    expect(screen.getByText(/^Bron: De Lijn/)).toBeTruthy();
  });
  it('zegt het als iets niet zeker is', async () => {
    apiJson.mockResolvedValue(stand({ bussen: [
      bus('990001', { dienst: null, van: null, naar: null, volgende: null, vertraging: null }),
      bus('990002', { dag: null, loop: null, dienst: null, van: null, naar: null, volgende: null, vertraging: null }),
      bus('990003', { loop: '9903', volgende: null }),
    ] }));
    toon();
    await wacht();
    expect(rijen().map((r) => r.textContent)).toEqual([
      '990001Bestemming onbekenddienst onbekendloop 9901',
      '990003Oosterdam  naar  Westkapelop tijddienst901loop 9903laatste rit van deze loop',
      '990002Geen rit',
    ]);
  });
  it('de eigen dienst staat eerst, en alleen het eigen rooster telt', async () => {
    apiJson.mockResolvedValue(stand({ bussen: [bus('990001', { vertraging: 9 }), bus('990002', { dienst: '902', loop: '9902' })] }));
    toon([{ driverId: '7', date: '2026-06-15', line: '902', loopnr: '9902' }, { driverId: '8', date: '2026-06-15', line: '901', loopnr: '9901' }]);
    await wacht();
    expect(rijen().map((r) => [r.textContent?.slice(0, 6), r.textContent?.includes('jouw')])).toEqual([['990002', true], ['990001', false]]);
    expect(rijen()[0].textContent).toContain('jouw dienst');
  });
  it('een tik op een rij licht ze op, een tweede tik niet meer', async () => {
    toon();
    await wacht();
    fireEvent.click(within(rijen()[0]).getByRole('button'));
    expect(rijen()[0].getAttribute('aria-current')).toBe('true');
    fireEvent.click(within(rijen()[0]).getByRole('button'));
    expect(rijen()[0].getAttribute('aria-current')).toBeNull();
  });
  it('een plaats van meer dan drie minuten zegt hoe oud ze is, na een kwartier staat de bus bij "zonder positie"', async () => {
    apiJson.mockResolvedValue(stand({ bussen: [bus('990001'), bus('990002', { loop: '9902', gemeten: iso(START - 250_000) }), bus('990003', { gemeten: iso(START - 1_000_000) })] }));
    toon();
    await wacht();
    expect(rijen().map((r) => r.textContent?.match(/plaats van.*/)?.[0])).toEqual([undefined, 'plaats van 4 minuten geleden']);
    expect(screen.getByText('990003 · 990008')).toBeTruthy();
  });
});

describe('Live bussen, verversen', () => {
  it('elke 20 seconden, en nooit als het scherm niet in beeld is', async () => {
    toon();
    await wacht();
    expect(apiJson).toHaveBeenCalledTimes(1);
    await wacht(20_000);
    expect(apiJson).toHaveBeenCalledTimes(2);
    zichtbaar(false);
    await wacht(10 * 60_000);
    expect(apiJson).toHaveBeenCalledTimes(2);
    await act(async () => { zichtbaar(true); await vi.advanceTimersByTimeAsync(0); });
    expect(apiJson).toHaveBeenCalledTimes(3);
  });
  it('stopt als het scherm weg is', async () => {
    const { unmount } = toon();
    await wacht();
    unmount();
    await wacht(60_000);
    expect(apiJson).toHaveBeenCalledTimes(1);
  });
  it('vraagt niets bij zolang het vorige antwoord nog onderweg is', async () => {
    toon();
    await wacht();
    apiJson.mockImplementation(() => new Promise(() => {}));
    await wacht(80_000);
    expect(apiJson).toHaveBeenCalledTimes(2);
  });
  it('de klok van het toestel telt niet: een uur verkeerd maakt niets oud', async () => {
    apiJson.mockImplementation(async () => {
      const server = Date.now() - 3_600_000;
      return stand({ nu: iso(server), opgehaald: iso(server), bussen: [bus('990001', { gemeten: iso(server - 10_000) })] });
    });
    toon();
    await wacht();
    expect(rijen()).toHaveLength(1);
    expect(screen.queryByText(/geleden/)).toBeNull();
  });
});

describe('Live bussen, als het niet lukt', () => {
  it('nog niet gekoppeld', async () => {
    apiJson.mockResolvedValue(stand({ staat: 'niet_gekoppeld', opgehaald: null, bussen: [], zonderPlaats: [] }));
    toon();
    await wacht();
    expect(screen.getByText('Nog niet gekoppeld')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Bussen' })).toBeNull();
  });
  it('De Lijn antwoordt niet meer: de laatste stand met haar uur, en na vijf minuten niets meer', async () => {
    toon();
    await wacht();
    apiJson.mockImplementation(async () => stand({ staat: 'geen_antwoord', opgehaald: null, bussen: [], zonderPlaats: [] }));
    await wacht(80_000);
    expect(screen.getByRole('status').textContent).toBe('Er komt nu niets nieuws binnen van De Lijn. Dit is de stand van 12:00.');
    expect(rijen()).toHaveLength(1);
    await wacht(4 * 60_000);
    expect(screen.getByText('Geen gegevens van De Lijn')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Bussen' })).toBeNull();
    // En vanzelf weer terug.
    apiJson.mockImplementation(async () => stand());
    await wacht(20_000);
    expect(rijen()).toHaveLength(1);
  });
  it('geen bereik: het scherm zegt het en vraagt niets', async () => {
    const { rerender } = toon();
    await wacht();
    online.mockReturnValue(false);
    rerender(<LiveBussenView currentUser={PERSOON} shifts={[]} />);
    await wacht(80_000);
    expect(apiJson).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toBe('Je hebt geen bereik. Dit is de stand van 12:00.');
  });
  it('mislukt de eerste keer: een foutkaart, en de volgende poging vult het scherm', async () => {
    apiJson.mockRejectedValueOnce(new Error('kapot'));
    toon();
    await wacht();
    expect(screen.getByRole('alert').textContent).toContain('De plaats van de bussen kon niet laden.');
    await wacht(20_000);
    expect(rijen()).toHaveLength(1);
  });
  it('er rijdt niets: dat is een gewone toestand', async () => {
    apiJson.mockResolvedValue(stand({ bussen: [], zonderPlaats: ['990001', '990002'] }));
    toon();
    await wacht();
    expect(screen.getByText('Er rijdt nu geen bus')).toBeTruthy();
    expect(screen.getByText('0 onderweg · bijgewerkt om 12:00')).toBeTruthy();
    expect(screen.getByText('990001 · 990002')).toBeTruthy();
  });
});
