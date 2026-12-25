import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { View } from '../types';
import { padVan } from './routes';

/**
 * Binnenkomen met een adres van buiten: een bladwijzer, een gedeelde link, een oud bericht.
 * Elke test start het portaal vers op zo'n adres.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => { vi.resetModules(); window.localStorage.clear(); });
afterEach(() => { cleanup(); window.localStorage.clear(); window.history.replaceState(null, '', '/'); });

const start = async (adres: string) => {
  window.history.replaceState(null, '', adres);
  const { useRoute } = await import('./router');
  return renderHook(() => useRoute()).result;
};
const adres = () => window.location.pathname + window.location.search;
/** De terugknop. Staat er niets achter dit scherm, dan gebeurt er niets en gaat de test na een seconde verder. */
const terug = () => act(async () => {
  await new Promise<void>((klaar) => {
    window.addEventListener('popstate', () => klaar(), { once: true });
    setTimeout(klaar, 1000);
    window.history.back();
  });
});

describe('het oude adres van een hernoemd scherm', () => {
  it.each<[string, View, string]>([
    ['/werkvoorraad', 'werkvoorraad', '/overzicht'],
    ['/beheer/roosters', 'beheer-roosters', '/beheer/planning'],
    ['/beheer/dagafsluiting', 'dagafsluiting', '/beheer/dagadministratie'],
    ['/dienstoverzicht/3', 'dienstoverzicht', '/beheer/dienstoverzicht/3'],
    ['/beheer/laadpalen/maand/2026-08', 'ocpi-monitoring', '/beheer/laadplein/maand/2026-08'],
  ])('%s opent nog altijd het juiste scherm, met het nieuwe adres in de balk', async (oud, scherm, nieuw) => {
    const route = await start(`${oud}?zoek=test`);
    expect(route.current.view).toBe(scherm);
    expect(adres()).toBe(`${nieuw}?zoek=test`);
  });
});

/** De schermen waar een item een eigen adres heeft (/updates/<id>), gelezen uit de schermen zelf en uit hun onderdelen. */
const SCHERMEN = [...new Set(
  Object.entries(import.meta.glob<string>(['../views/**/*.tsx', '../components/**/*.{ts,tsx}'], { query: '?raw', import: 'default', eager: true }))
    .filter(([bestand]) => !bestand.includes('.test.'))
    .flatMap(([, bron]) => [...bron.matchAll(/useRecordLink\('([a-z-]+)'|useRecordParam\(0, \{ view: '([a-z-]+)' \}/g)].map((m) => (m[1] ?? m[2]) as View)),
)].sort();

describe('een link van buiten naar één item', () => {
  it('bestaat voor deze schermen', () => {
    expect(SCHERMEN).toEqual(expect.arrayContaining<View>([
      'beheer-omleidingen', 'beheer-updates', 'dienstoverzicht', 'omleidingen', 'ruil-verzoeken', 'updates', 'verlof', 'vervaldata', 'voertuigen', 'ziekte',
    ]));
  });

  it.each(SCHERMEN)('%s: het item staat open, en terug is de lijst', async (scherm) => {
    const route = await start(padVan(scherm, ['test-1']));
    expect(route.current).toMatchObject({ view: scherm, params: ['test-1'] });
    expect(adres()).toBe(padVan(scherm, ['test-1']));
    await terug();
    expect(adres()).toBe(padVan(scherm));
    expect(route.current).toMatchObject({ view: scherm, params: [] });
  });
});
