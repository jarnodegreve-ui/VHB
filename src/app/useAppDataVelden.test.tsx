// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

/**
 * De bundel van de datalaag: elk veld en elke actie komt uit de module met
 * dezelfde naam, en de bundel krijgt alleen een nieuwe referentie als een van
 * de velden echt wijzigt. De afhankelijkheden van die memo zijn de waarden
 * zelf (`Object.values`), dus een veld dat vergeten wordt kan niet meer.
 */
const stand = vi.hoisted(() => ({ merken: new Map<string, unknown>(), ronde: 0, gewijzigd: '' }));
const domein = vi.hoisted(() => (naam: string) => () => new Proxy({}, {
  get: (_doel, veld) => {
    if (typeof veld !== 'string') return undefined;
    const sleutel = `${naam}.${veld}${`${naam}.${veld}` === stand.gewijzigd ? `#${stand.ronde}` : ''}`;
    if (!stand.merken.has(sleutel)) {
      const actie = /^(fetch|save|send|create|delete|decide|confirm|mark|report|refresh|zet|verwijder|herstel|wis|reset|noteer|meld)/.test(veld);
      stand.merken.set(sleutel, actie ? () => sleutel : { merk: sleutel });
    }
    return stand.merken.get(sleutel);
  },
}));
vi.mock('./data/planning', () => ({ usePlanningData: domein('planning') }));
vi.mock('./data/verlof', () => ({ useVerlofData: domein('verlof') }));
vi.mock('./data/ruil', () => ({ useRuilData: domein('ruil') }));
vi.mock('./data/mensen', () => ({ useMensenData: domein('mensen') }));
vi.mock('./data/communicatie', () => ({ useCommunicatieData: domein('communicatie') }));
vi.mock('./data/meldingen', () => ({ useMeldingenData: domein('meldingen') }));
vi.mock('./data/activiteit', () => ({ useActiviteitData: domein('activiteit') }));
vi.mock('./data/kern', async (echt) => ({ ...(await echt<object>()), useDataKern: domein('kern') }));

const { useAppData } = await import('./useAppData');

const args = { session: null, currentUser: null, dataKlaar: false, currentView: 'dashboard', showToast: () => {}, meldLaadfout: () => {} } as never;
const bundel = () => renderHook(() => useAppData(args)).result.current as unknown as Record<string, unknown> & { acties: Record<string, () => unknown> };
const bronnen = (b: Record<string, unknown>): Array<[string, string]> =>
  Object.entries(b).flatMap(([veld, w]) => {
    const merk = w && typeof w === 'object' ? (w as { merk?: string }).merk : undefined;
    return typeof merk === 'string' ? [[veld, merk] as [string, string]] : [];
  });
const EIGEN = ['setIsInitialLoad', 'setLastSyncedAt', 'loadAppData', 'refreshAll', 'resetAll', 'herlaadCollectie', 'boekSync'];

describe('useAppData: de bundel', () => {
  it('elk veld en elke actie komt uit het veld met dezelfde naam', () => {
    const b = bundel();
    const velden = bronnen(b);
    expect(velden.length).toBeGreaterThanOrEqual(35);
    for (const [veld, bron] of velden) expect(bron.split('.')[1]).toBe(veld);
    const acties = Object.keys(b.acties).filter((k) => !EIGEN.includes(k));
    expect(acties.length).toBeGreaterThan(40);
    for (const actie of acties) expect(String(b.acties[actie]()).split('.')[1]).toBe(actie);
  });

  it('dezelfde referentie zolang niets wijzigt, een nieuwe zodra één veld wijzigt', () => {
    const uitkomst = (veld: string): [boolean, boolean] => {
      stand.gewijzigd = veld;
      stand.ronde = 1;
      const h = renderHook(() => useAppData(args));
      const een = h.result.current;
      h.rerender();
      const twee = h.result.current;
      stand.ronde = 2;
      h.rerender();
      const drie = h.result.current;
      stand.gewijzigd = '';
      h.unmount();
      return [een === twee, twee === drie];
    };
    for (const [, bron] of bronnen(bundel())) expect([bron, uitkomst(bron)]).toEqual([bron, [true, false]]);
    expect(uitkomst('planning.bestaatNiet')).toEqual([true, true]);
  });
});
