import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rt = vi.hoisted(() => ({ aanroepen: [] as Array<{ enabled: boolean; refetchers: Record<string, unknown> }> }));
vi.mock('../lib/realtime', () => ({
  useRealtimeSync: (enabled: boolean, refetchers: Record<string, unknown>) => { rt.aanroepen.push({ enabled, refetchers }); },
}));
const meldLive = vi.hoisted(() => vi.fn());
vi.mock('../lib/liveSignaal', () => ({ meldLive }));

import type { User } from '../types';
import { CATCHUP_BUNDEL_MS, useLiveUpdates, type LiveBronnen } from './useLiveUpdates';

/**
 * Welke bron na welk realtime-event opnieuw wordt opgehaald, zoals het tot
 * 07-10 in App.tsx stond. Vastgelegd per rol: het stille signaal, de dekking
 * voor staf, het planningfilter van een chauffeur en de catch-ups.
 *
 * Sinds 05-11 loopt de volledige catch-up door `boekSync` van de datalaag
 * (de synctijd verschuift alleen als er echt een antwoord kwam) en is ze ook
 * het pad voor terug-online; twee rondes binnen 30 s zijn er één.
 */
type Fn = ReturnType<typeof vi.fn>;
type Bronnen = LiveBronnen & Record<keyof LiveBronnen, Fn>;
const maakBronnen = (): Bronnen => {
  const b: Record<string, Fn> = {};
  for (const k of ['fetchLeave', 'fetchSwaps', 'fetchDiversions', 'fetchUpdates', 'fetchMyNotes', 'fetchMeldingen', 'fetchPlanning', 'fetchPlanningMatrix', 'fetchPlanningMatrixHistory', 'refreshCoverageGaps', 'fetchUsers']) {
    b[k] = vi.fn(async () => undefined);
  }
  // De echte boekSync (useAppData) meet de herkomst rond het werk; hier
  // alleen het werk zelf uitvoeren.
  b.boekSync = vi.fn(async (werk: () => Promise<unknown>) => { await werk(); });
  return b as unknown as Bronnen;
};
type Refetchers = {
  refetchLeave: (soort?: 'verlof' | 'ziekte') => unknown;
  refetchSwaps: () => unknown; refetchDiversions: () => unknown; refetchUpdates: () => unknown;
  refetchNotes: () => unknown; refetchMeldingen: () => unknown; meldingenUserId?: string;
  refetchPlanning: () => unknown; refetchMatrix: () => unknown; refetchAll: () => unknown;
  refetchLicht: (o: { planning: boolean }) => unknown;
};
const laatste = () => rt.aanroepen[rt.aanroepen.length - 1] as { enabled: boolean; refetchers: Refetchers };

const chauffeur = { id: '3', name: 'Chauffeur A', role: 'chauffeur' } as User;
const planner = { id: '2', name: 'Pieter Planner', role: 'planner' } as User;

beforeEach(() => { rt.aanroepen.length = 0; meldLive.mockClear(); });

describe('useLiveUpdates', () => {
  it('geeft de actief-vlag en het eigen id voor het meldingenkanaal door', () => {
    const b = maakBronnen();
    renderHook(() => useLiveUpdates(false, chauffeur, b));
    expect(laatste().enabled).toBe(false);
    expect(laatste().refetchers.meldingenUserId).toBe('3');
    renderHook(() => useLiveUpdates(true, null, b));
    expect(laatste().enabled).toBe(true);
    expect(laatste().refetchers.meldingenUserId).toBeUndefined();
  });

  it('verlof: signaal en verversen; voor staf ook de dekking', () => {
    const b = maakBronnen();
    renderHook(() => useLiveUpdates(true, chauffeur, b));
    laatste().refetchers.refetchLeave('verlof');
    expect(meldLive).toHaveBeenCalledWith('verlof');
    expect(b.fetchLeave).toHaveBeenCalledTimes(1);
    expect(b.refreshCoverageGaps).not.toHaveBeenCalled();
    const s = maakBronnen();
    renderHook(() => useLiveUpdates(true, planner, s));
    laatste().refetchers.refetchLeave();
    expect(s.fetchLeave).toHaveBeenCalledTimes(1);
    expect(s.refreshCoverageGaps).toHaveBeenCalledTimes(1);
  });

  it('ziekte is geen verlof: staf krijgt "Ziekmelding bijgewerkt", een chauffeur geen signaal', () => {
    const b = maakBronnen();
    renderHook(() => useLiveUpdates(true, chauffeur, b));
    laatste().refetchers.refetchLeave('ziekte');
    expect(meldLive).not.toHaveBeenCalled();
    expect(b.fetchLeave).toHaveBeenCalledTimes(1);
    const s = maakBronnen();
    renderHook(() => useLiveUpdates(true, planner, s));
    laatste().refetchers.refetchLeave('ziekte');
    expect(meldLive).toHaveBeenCalledWith('ziekte');
    expect(s.refreshCoverageGaps).toHaveBeenCalledTimes(1);
  });

  it('ruil, omleidingen en updates: signaal plus verversen; notities en meldingen stil', () => {
    const b = maakBronnen();
    renderHook(() => useLiveUpdates(true, chauffeur, b));
    const r = laatste().refetchers;
    r.refetchSwaps(); r.refetchDiversions(); r.refetchUpdates(); r.refetchNotes(); r.refetchMeldingen();
    expect(meldLive.mock.calls.map((c) => c[0])).toEqual(['ruil', 'omleidingen', 'updates']);
    expect(b.fetchSwaps).toHaveBeenCalledTimes(1);
    expect(b.fetchDiversions).toHaveBeenCalledWith(undefined, { silent: true });
    expect(b.fetchUpdates).toHaveBeenCalledTimes(1);
    expect(b.fetchMyNotes).toHaveBeenCalledTimes(1);
    expect(b.fetchMeldingen).toHaveBeenCalledTimes(1);
  });

  it('planning: chauffeur alleen eigen diensten en een seintje voor de Maandplanning; staf alles plus dekking en matrix', () => {
    const gezien = vi.fn();
    window.addEventListener('vhb-planning-changed', gezien);
    const b = maakBronnen();
    renderHook(() => useLiveUpdates(true, chauffeur, b));
    laatste().refetchers.refetchPlanning();
    expect(meldLive).toHaveBeenCalledWith('planning');
    expect(b.fetchPlanning).toHaveBeenCalledWith(undefined, { driverId: '3' }, { silent: true });
    expect(gezien).toHaveBeenCalledTimes(1);
    expect(b.refreshCoverageGaps).not.toHaveBeenCalled();
    laatste().refetchers.refetchMatrix();
    expect(b.fetchPlanningMatrix).not.toHaveBeenCalled();

    const s = maakBronnen();
    renderHook(() => useLiveUpdates(true, planner, s));
    laatste().refetchers.refetchPlanning();
    expect(s.fetchPlanning).toHaveBeenCalledWith(undefined, undefined, { silent: true });
    expect(s.refreshCoverageGaps).toHaveBeenCalledTimes(1);
    laatste().refetchers.refetchMatrix();
    expect(s.fetchPlanningMatrix).toHaveBeenCalledTimes(1);
    expect(s.fetchPlanningMatrixHistory).toHaveBeenCalledTimes(1);
    window.removeEventListener('vhb-planning-changed', gezien);
  });

  it('volledige catch-up: alles stil opnieuw, voor staf ook dekking, matrix en gebruikers; geen signaal', () => {
    const b = maakBronnen();
    renderHook(() => useLiveUpdates(true, chauffeur, b));
    laatste().refetchers.refetchAll();
    for (const k of ['fetchMyNotes', 'fetchMeldingen', 'fetchLeave', 'fetchSwaps', 'fetchDiversions', 'fetchUpdates', 'fetchPlanning'] as const) expect(b[k]).toHaveBeenCalledTimes(1);
    expect(b.fetchPlanning).toHaveBeenCalledWith(undefined, { driverId: '3' }, { silent: true });
    expect(b.fetchUsers).not.toHaveBeenCalled();
    expect(b.refreshCoverageGaps).not.toHaveBeenCalled();
    expect(meldLive).not.toHaveBeenCalled();
    const s = maakBronnen();
    renderHook(() => useLiveUpdates(true, planner, s));
    laatste().refetchers.refetchAll();
    expect(s.fetchUsers).toHaveBeenCalledTimes(1);
    expect(s.refreshCoverageGaps).toHaveBeenCalledTimes(1);
    expect(s.fetchPlanningMatrix).toHaveBeenCalledTimes(1);
  });

  it('wifi-herstel: reconnect en terug-online binnen 30 s zijn één ronde, en elke ronde gaat door boekSync (05-11)', () => {
    vi.useFakeTimers();
    try {
      const b = maakBronnen();
      const { result } = renderHook(() => useLiveUpdates(true, chauffeur, b));
      // Socket-reconnect (refetchAll) en de online-overgang (catchUp) vlak na elkaar.
      laatste().refetchers.refetchAll();
      result.current.catchUp();
      expect(b.fetchLeave).toHaveBeenCalledTimes(1);
      expect(b.fetchMeldingen).toHaveBeenCalledTimes(1);
      expect(b.boekSync).toHaveBeenCalledTimes(1);
      // Na het venster is een volgende aanleiding weer een echte ronde.
      vi.advanceTimersByTime(CATCHUP_BUNDEL_MS + 1);
      result.current.catchUp();
      expect(b.fetchLeave).toHaveBeenCalledTimes(2);
      expect(b.boekSync).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('volledige catch-up: precies één seintje "planning gewijzigd" per ronde, bij het begin, ook voor een chauffeur; een gebundelde tweede aanleiding stuurt er geen', () => {
    vi.useFakeTimers();
    const gezien: string[] = [];
    const opWijziging = () => gezien.push('planning-gewijzigd');
    window.addEventListener('vhb-planning-changed', opWijziging);
    try {
      for (const wie of [chauffeur, planner]) {
        gezien.length = 0;
        const b = maakBronnen();
        // Het seintje vóór het werk: de fetchers zien het al.
        b.fetchMyNotes.mockImplementation(async () => { gezien.push('werk'); });
        const { result } = renderHook(() => useLiveUpdates(true, wie, b));
        laatste().refetchers.refetchAll();
        expect(gezien).toEqual(['planning-gewijzigd', 'werk']);
        // Reconnect en terug-online binnen 30 s: één ronde, één seintje.
        result.current.catchUp();
        expect(gezien.filter((g) => g === 'planning-gewijzigd')).toHaveLength(1);
        vi.advanceTimersByTime(CATCHUP_BUNDEL_MS + 1);
        result.current.catchUp();
        expect(gezien.filter((g) => g === 'planning-gewijzigd')).toHaveLength(2);
        expect(b.boekSync).toHaveBeenCalledTimes(2);
        expect(meldLive).not.toHaveBeenCalled();
      }
    } finally {
      window.removeEventListener('vhb-planning-changed', opWijziging);
      vi.useRealTimers();
    }
  });

  it('lichte catch-up: alleen bij een gewijzigde planningversie een seintje, zoals voorheen', () => {
    const gezien = vi.fn();
    window.addEventListener('vhb-planning-changed', gezien);
    try {
      const b = maakBronnen();
      renderHook(() => useLiveUpdates(true, chauffeur, b));
      laatste().refetchers.refetchLicht({ planning: false });
      expect(gezien).not.toHaveBeenCalled();
      laatste().refetchers.refetchLicht({ planning: true });
      expect(gezien).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('vhb-planning-changed', gezien);
    }
  });

  it('lichte catch-up: meldingen, verlof en ruilen; de planning alleen als haar versie wijzigde', () => {
    const b = maakBronnen();
    renderHook(() => useLiveUpdates(true, planner, b));
    laatste().refetchers.refetchLicht({ planning: false });
    expect(b.fetchMeldingen).toHaveBeenCalledTimes(1);
    expect(b.fetchLeave).toHaveBeenCalledTimes(1);
    expect(b.fetchSwaps).toHaveBeenCalledTimes(1);
    expect(b.fetchPlanning).not.toHaveBeenCalled();
    laatste().refetchers.refetchLicht({ planning: true });
    expect(b.fetchPlanning).toHaveBeenCalledWith(undefined, undefined, { silent: true });
    expect(b.refreshCoverageGaps).toHaveBeenCalledTimes(1);
    expect(b.fetchPlanningMatrix).toHaveBeenCalledTimes(1);
    expect(meldLive).not.toHaveBeenCalled();
  });
});

/**
 * De hele ronde per rol (28C): precies wat er opgehaald wordt en met welke
 * vraag. Een bron te veel laat iemand opvragen wat niet voor die rol is, een
 * bron te weinig laat een scherm achterlopen zonder dat iemand het ziet.
 */
describe('wat elke rol na een onderbreking of een wijziging ophaalt', () => {
  const STIL = { silent: true };
  type Vraag = unknown[];
  const alles: Vraag = ['fetchPlanning', undefined, undefined, STIL];
  const alleen = (driverId: string): Vraag => ['fetchPlanning', undefined, { driverId }, STIL];
  const VOLLEDIG: Vraag[] = [['fetchMyNotes'], ['fetchMeldingen'], ['fetchLeave'], ['fetchSwaps'], ['fetchDiversions', undefined, STIL], ['fetchUpdates']];
  const LICHT: Vraag[] = [['fetchMeldingen'], ['fetchLeave'], ['fetchSwaps']];
  const MATRIX: Vraag[] = [['fetchPlanningMatrix'], ['fetchPlanningMatrixHistory']];
  const DEKKING: Vraag = ['refreshCoverageGaps'];

  const opNaam = (vragen: Vraag[]) => [...vragen].sort(([a], [b]) => String(a).localeCompare(String(b)));
  const opgehaald = (wie: User, doe: (r: Refetchers) => unknown) => {
    const vragen: Vraag[] = [];
    const b = maakBronnen();
    for (const [naam, bron] of Object.entries(b)) if (naam !== 'boekSync') (bron as Fn).mockImplementation(async (...velden: unknown[]) => { vragen.push([naam, ...velden]); });
    renderHook(() => useLiveUpdates(true, wie, b));
    doe(laatste().refetchers);
    return opNaam(vragen);
  };
  const EIGEN: Array<[string, User]> = [['een chauffeur', chauffeur], ['een chauffeur die ook technieker is', { ...chauffeur, id: '6', ookTechnieker: true } as User], ['een technieker', { id: '5', name: 'Technieker T', role: 'technieker' } as User]];
  const STAF: Array<[string, User]> = [['een planner', planner], ['een beheerder', { id: '1', name: 'Annelies Admin', role: 'admin' } as User]];
  const RONDES: Array<[string, (r: Refetchers) => unknown, (eigenId: string) => Vraag[], Vraag[]]> = [
    ['de volledige ronde', (r) => r.refetchAll(), (id) => [...VOLLEDIG, alleen(id)], [...VOLLEDIG, alles, DEKKING, ...MATRIX, ['fetchUsers']]],
    ['de lichte ronde', (r) => r.refetchLicht({ planning: false }), () => LICHT, LICHT],
    ['de lichte ronde met een nieuwe planning', (r) => r.refetchLicht({ planning: true }), (id) => [...LICHT, alleen(id)], [...LICHT, alles, DEKKING, ...MATRIX]],
    ['een wijziging van de planning', (r) => r.refetchPlanning(), (id) => [alleen(id)], [alles, DEKKING]],
    ['een wijziging van het planningsoverzicht', (r) => r.refetchMatrix(), () => [], MATRIX],
    ['een wijziging van verlof', (r) => r.refetchLeave('verlof'), () => [['fetchLeave']], [DEKKING, ['fetchLeave']]],
    ['een wijziging van ziekte', (r) => r.refetchLeave('ziekte'), () => [['fetchLeave']], [DEKKING, ['fetchLeave']]],
  ];

  describe.each(RONDES)('%s', (_naam, doe, voorEigen, voorStaf) => {
    it.each(EIGEN)('%s', (_wie, wie) => {
      expect(opgehaald(wie, doe)).toEqual(opNaam(voorEigen(wie.id)));
    });
    it.each(STAF)('%s', (_wie, wie) => {
      expect(opgehaald(wie, doe)).toEqual(opNaam(voorStaf));
    });
  });

  // Ziekte is geen verlof: alleen planning en beheer lezen dat er iets aan een ziekmelding wijzigde.
  const berichten = (wie: User) => {
    renderHook(() => useLiveUpdates(true, wie, maakBronnen()));
    laatste().refetchers.refetchLeave('ziekte');
    return meldLive.mock.calls.map(([soort]) => soort);
  };
  it.each(EIGEN)('een gewijzigde ziekmelding: %s krijgt daar geen bericht van', (_wie, wie) => { expect(berichten(wie)).toEqual([]); });
  it.each(STAF)('een gewijzigde ziekmelding: %s krijgt er een bericht van', (_wie, wie) => { expect(berichten(wie)).toEqual(['ziekte']); });

  it('een bron die mislukt houdt de andere niet tegen, en de ronde eindigt gewoon', async () => {
    const b = maakBronnen();
    for (const bron of [b.fetchMyNotes, b.fetchLeave, b.fetchUsers]) bron.mockRejectedValue(new Error('weg'));
    const { result } = renderHook(() => useLiveUpdates(true, planner, b));
    await expect(result.current.catchUp()).resolves.toBeUndefined();
    for (const naam of ['fetchSwaps', 'fetchUpdates', 'fetchPlanning', 'refreshCoverageGaps', 'fetchPlanningMatrixHistory'] as const) expect(b[naam], naam).toHaveBeenCalledTimes(1);
  });

  it('twee aanleidingen zijn één ronde tot net voor de dertig seconden om zijn', () => {
    vi.useFakeTimers();
    try {
      const b = maakBronnen();
      const { result } = renderHook(() => useLiveUpdates(true, chauffeur, b));
      const eerste = result.current.catchUp();
      vi.advanceTimersByTime(30_000 - 1);
      expect(result.current.catchUp()).toBe(eerste);
      expect(b.fetchSwaps).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1);
      expect(result.current.catchUp()).not.toBe(eerste);
      expect(b.fetchSwaps).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
