import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFECT_CONCEPT_KEY, wisPriveCaches } from './afmelden';
import { CONCEPT_MAX_MS, bewaarConcept, leesConcept, wisConcept } from './defectConcept';

/** In-memory localStorage, zoals in afmelden.test.ts. */
const data = new Map<string, string>();
const opslag = {
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => { data.set(k, String(v)); },
  removeItem: (k: string) => { data.delete(k); },
};
const TEKST = { vehicleId: 'v1', werktype: 'C', omschrijving: 'Kras rechts achter' };

beforeEach(() => {
  data.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-06-15T10:00:00Z'));
  Object.defineProperty(window, 'localStorage', { value: opslag, configurable: true });
});
afterEach(() => { vi.useRealTimers(); });

describe('de bewaarde tekst van een defectmelding', () => {
  it('komt terug voor wie ze typte, met bus en soort', () => {
    bewaarConcept('42', TEKST);
    expect(leesConcept('42')).toEqual(TEKST);
  });
  it('iemand anders op hetzelfde toestel krijgt niets, en daarna is ze weg', () => {
    bewaarConcept('42', TEKST);
    expect(leesConcept('43')).toBeNull();
    expect(data.size).toBe(0);
    expect(leesConcept('42')).toBeNull();
  });
  it('er staat er hoogstens één: de nieuwste', () => {
    bewaarConcept('42', TEKST);
    bewaarConcept('42', { ...TEKST, omschrijving: 'Kras en deuk' });
    expect(data.size).toBe(1);
    expect(leesConcept('42')?.omschrijving).toBe('Kras en deuk');
  });
  it('ouder dan een dag, of uit de toekomst, telt niet meer', () => {
    bewaarConcept('42', TEKST);
    vi.advanceTimersByTime(CONCEPT_MAX_MS - 1);
    expect(leesConcept('42')).toEqual(TEKST);
    vi.advanceTimersByTime(1);
    expect(leesConcept('42')).toBeNull();
    bewaarConcept('42', TEKST);
    vi.setSystemTime(new Date('2026-06-01T10:00:00Z'));
    expect(leesConcept('42')).toBeNull();
    expect(data.size).toBe(0);
  });
  it('niets getypt = niets bewaard, ook niet wat er eerder stond', () => {
    bewaarConcept('42', TEKST);
    bewaarConcept('42', { ...TEKST, omschrijving: '  ' });
    expect(data.size).toBe(0);
  });
  it.each([['geen json', '{'], ['null', 'null'], ['een ander model', '{"wie":"42","op":1781517600000,"vehicleId":7}']])('onleesbaar (%s): niets, en opgeruimd', (_wat, ruw) => {
    data.set(DEFECT_CONCEPT_KEY, ruw);
    expect(leesConcept('42')).toBeNull();
    expect(data.size).toBe(0);
  });
  it('wissen, en elke afmelding of gebruikerswissel wist ze ook', async () => {
    bewaarConcept('42', TEKST);
    wisConcept();
    expect(data.size).toBe(0);
    bewaarConcept('42', TEKST);
    data.set('vhb-voorkeur', 'x');
    await wisPriveCaches();
    expect([...data.keys()]).toEqual(['vhb-voorkeur']);
  });
  it('een geblokkeerde opslag breekt niets, ook het afmelden niet', async () => {
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => { throw new Error('geblokkeerd'); } });
    expect(() => { bewaarConcept('42', TEKST); wisConcept(); }).not.toThrow();
    expect(leesConcept('42')).toBeNull();
    await expect(wisPriveCaches()).resolves.toBeUndefined();
  });
});
