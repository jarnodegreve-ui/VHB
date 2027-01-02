import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useNetOpen } from './lagen';

/**
 * De rem op een paneel dat net openging: de eerste 0,7 s neemt een knop die in
 * één klik beslist of wist niets aan. Hoe de schermen ze gebruiken staat in
 * e2e/deeplinks-tweede-klik.spec.ts; hier de klok zelf, die stilstaat en alleen
 * verspringt waar de proef het zegt.
 *
 * `standen` houdt bij wat elke tekening gaf, ook de allereerste: een rem die pas
 * een tekening later aangaat, laat de tweede klik er al door.
 */

type Rij = { id: string; status?: string };

function scherm(begin: Rij | null) {
  const standen: boolean[] = [];
  const { rerender, unmount } = renderHook(({ rij }: { rij: Rij | null }) => {
    const opSlot = useNetOpen(rij?.id ?? null);
    standen.push(opSlot);
    return opSlot;
  }, { initialProps: { rij: begin } });
  return {
    standen,
    opSlot: () => standen[standen.length - 1],
    /** Toont dit record (null = dicht) en geeft wat elke tekening daarvan gaf. */
    toon: (rij: Rij | null) => {
      const vanaf = standen.length;
      rerender({ rij });
      return standen.slice(vanaf);
    },
    weg: unmount,
  };
}

const wacht = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe('useNetOpen: de rem op een paneel dat net openging', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('dicht: geen rem, en er loopt geen klok', () => {
    const s = scherm(null);
    expect(s.standen).toEqual([false]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('op slot vanaf de allereerste tekening, na 699 ms nog altijd, na 700 ms vrij', () => {
    const s = scherm({ id: 'a' });
    expect(s.standen[0], 'de eerste tekening').toBe(true);
    wacht(699);
    expect(s.standen.every(Boolean), 'elke tekening tot 699 ms').toBe(true);
    wacht(1);
    expect(s.opSlot()).toBe(false);
    // En het blijft vrij: er loopt niets meer.
    expect(vi.getTimerCount()).toBe(0);
  });

  it('hetzelfde record met verse gegevens of een andere status start de rem niet opnieuw', () => {
    const s = scherm({ id: 'a', status: 'pending' });
    wacht(600);
    s.toon({ id: 'a', status: 'pending' });
    wacht(99);
    s.toon({ id: 'a', status: 'accepted' });
    expect(s.opSlot(), 'op 699 ms').toBe(true);
    wacht(1);
    expect(s.opSlot(), 'op 700 ms, geteld vanaf het openen').toBe(false);
    expect(s.toon({ id: 'a', status: 'approved' }), 'vrij blijft vrij').toEqual([false]);
  });

  it('een ander record zonder te sluiten: opnieuw op slot en voluit, ook als de vorige klok bijna om was', () => {
    const s = scherm({ id: 'a' });
    wacht(699);
    const wissel = s.toon({ id: 'b' });
    expect(wissel.length).toBeGreaterThan(0);
    expect(wissel.every(Boolean), 'elke tekening van de wissel').toBe(true);
    wacht(1);
    expect(s.opSlot(), 'de klok van het vorige record telt niet meer').toBe(true);
    wacht(698);
    expect(s.opSlot(), 'op 699 ms na de wissel').toBe(true);
    wacht(1);
    expect(s.opSlot(), 'op 700 ms na de wissel').toBe(false);
  });

  it('een ander record nadat het vorige vrij was: meteen op slot, en terug naar het eerste ook', () => {
    const s = scherm({ id: 'a' });
    wacht(700);
    expect(s.opSlot()).toBe(false);
    for (const id of ['b', 'a']) {
      const wissel = s.toon({ id });
      expect(wissel.length).toBeGreaterThan(0);
      expect(wissel.every(Boolean), `elke tekening van de wissel naar ${id}`).toBe(true);
      wacht(699);
      expect(s.opSlot()).toBe(true);
      wacht(1);
      expect(s.opSlot()).toBe(false);
    }
  });

  it('dicht en opnieuw open met hetzelfde record: weer op slot vanaf de eerste tekening', () => {
    const s = scherm({ id: 'a' });
    wacht(700);
    expect(s.toon(null).every((op) => !op), 'dicht: geen rem').toBe(true);
    wacht(5000);
    const heropend = s.toon({ id: 'a' });
    expect(heropend[0], 'de eerste tekening na het heropenen').toBe(true);
    wacht(699);
    expect(s.opSlot()).toBe(true);
    wacht(1);
    expect(s.opSlot()).toBe(false);
  });

  it('snel dicht en meteen weer open: de rem begint voluit opnieuw', () => {
    // Zonder tijd ertussen, een keer terwijl de eerste rem nog loopt en een keer erna.
    for (const tot of [650, 700]) {
      const s = scherm({ id: 'a' });
      wacht(tot);
      s.toon(null);
      const heropend = s.toon({ id: 'a' });
      expect(heropend.every(Boolean), `heropend na ${tot} ms`).toBe(true);
      wacht(699);
      expect(s.opSlot(), `heropend na ${tot} ms, 699 ms later`).toBe(true);
      wacht(1);
      expect(s.opSlot(), `heropend na ${tot} ms, 700 ms later`).toBe(false);
      s.weg();
    }
  });

  it('het scherm verdwijnt tijdens de rem: er blijft geen klok achter', () => {
    const s = scherm({ id: 'a' });
    expect(vi.getTimerCount()).toBe(1);
    s.weg();
    expect(vi.getTimerCount()).toBe(0);
  });
});
