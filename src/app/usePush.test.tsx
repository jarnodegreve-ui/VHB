import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';

const push = vi.hoisted(() => ({
  supported: true,
  key: 'vapid-sleutel' as string | null,
  /** De sleutel komt pas als de proef `sleutelGaan()` roept. */
  sleutelWacht: false,
  sleutelGaan: null as null | (() => void),
  existing: null as { endpoint: string } | null,
  /** De browser kon het abonnement niet lezen. */
  leesFout: false,
  subscribeResult: 'subscribed' as 'subscribed' | 'denied' | 'unsupported' | 'failed',
  /** De markering: wie push op dit toestel aanzette. */
  aan: null as string | null,
  fetchPushPublicKey: vi.fn(),
  hersyncPushSubscription: vi.fn(),
  subscribeToPush: vi.fn(),
  unsubscribeFromPush: vi.fn(),
}));
vi.mock('../lib/push', () => ({
  isPushSupported: () => push.supported,
  fetchPushPublicKey: (...a: unknown[]) => {
    push.fetchPushPublicKey(...a);
    if (!push.sleutelWacht) return Promise.resolve(push.key);
    return new Promise((klaar) => { push.sleutelGaan = () => klaar(push.key); });
  },
  leesAbonnement: () => Promise.resolve(push.leesFout ? undefined : push.existing),
  // Zoals src/lib/push.ts: één keer waar voor wie de markering zette, en ze gaat mee.
  neemPushAan: (gebruiker: string) => {
    const wie = push.aan;
    if (wie === null) return false;
    push.aan = null;
    return wie === gebruiker;
  },
  onthoudPushAan: (gebruiker: string) => { push.aan = gebruiker; },
  hersyncPushSubscription: (...a: unknown[]) => { push.hersyncPushSubscription(...a); return Promise.resolve(true); },
  subscribeToPush: (...a: unknown[]) => { push.subscribeToPush(...a); return Promise.resolve(push.subscribeResult); },
  unsubscribeFromPush: (h: unknown, opties?: { houdMarkering?: boolean }) => {
    push.unsubscribeFromPush(h, ...(opties ? [opties] : []));
    if (!opties?.houdMarkering) push.aan = null;
    return Promise.resolve(true);
  },
}));
vi.mock('../lib/device', () => ({ deviceHeaders: () => ({ 'X-Device-Token': 'toestel' }) }));
const laatSchrijffout = vi.hoisted(() => vi.fn());
vi.mock('../lib/foutenLui', () => ({ laatSchrijffout }));

import type { User } from '../types';
import { useMeldingNavigatie, usePush } from './usePush';

/**
 * Push-notificaties en de tik op een melding, zoals ze tot 07-10 in App.tsx
 * stonden. Vastgelegd: wanneer de schakelaar verschijnt, wanneer hij "aan"
 * toont, wat de service worker mag bijsturen, en de teksten van de toasts.
 */
const luisteraars: Array<(e: MessageEvent) => void> = [];
const zetServiceWorker = () => {
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      addEventListener: (_t: string, f: (e: MessageEvent) => void) => { luisteraars.push(f); },
      removeEventListener: (_t: string, f: (e: MessageEvent) => void) => { const i = luisteraars.indexOf(f); if (i >= 0) luisteraars.splice(i, 1); },
    },
  });
};
const bericht = (data: unknown) => luisteraars.slice().forEach((f) => f({ data } as MessageEvent));

const chauffeur = { id: '3', name: 'Chauffeur A', role: 'chauffeur' } as User;
const sessie = { access_token: 'tok' } as unknown as Session;
const headers = { Authorization: 'Bearer tok', 'X-Device-Token': 'toestel' };

beforeEach(() => {
  push.supported = true; push.key = 'vapid-sleutel'; push.sleutelWacht = false; push.sleutelGaan = null; push.existing = null; push.leesFout = false;
  push.subscribeResult = 'subscribed'; push.aan = null;
  push.fetchPushPublicKey.mockClear(); push.hersyncPushSubscription.mockClear(); push.subscribeToPush.mockClear(); push.unsubscribeFromPush.mockClear();
  laatSchrijffout.mockClear();
  luisteraars.length = 0;
  zetServiceWorker();
});
afterEach(() => { delete (navigator as unknown as { serviceWorker?: unknown }).serviceWorker; });

describe('usePush', () => {
  it('zonder ondersteuning of zonder sessie wordt niets opgehaald en blijft de knop weg', async () => {
    push.supported = false;
    const showToast = vi.fn();
    const a = renderHook(() => usePush({ currentUser: chauffeur, session: sessie, showToast }));
    await act(async () => {});
    expect(push.fetchPushPublicKey).not.toHaveBeenCalled();
    expect(a.result.current.pushPublicKey).toBeNull();
    push.supported = true;
    const b = renderHook(() => usePush({ currentUser: null, session: null, showToast }));
    await act(async () => {});
    expect(push.fetchPushPublicKey).not.toHaveBeenCalled();
    expect(b.result.current.pushPublicKey).toBeNull();
  });

  it('server zonder VAPID-sleutel: knop weg, abonnement niet nagekeken', async () => {
    push.key = null;
    const { result } = renderHook(() => usePush({ currentUser: chauffeur, session: sessie, showToast: vi.fn() }));
    await act(async () => {});
    expect(push.fetchPushPublicKey).toHaveBeenCalledWith(headers);
    expect(result.current.pushPublicKey).toBeNull();
    expect(result.current.pushEnabled).toBe(false);
    expect(push.hersyncPushSubscription).not.toHaveBeenCalled();
  });

  it('bestaand abonnement: schakelaar aan, opnieuw geregistreerd (hooguit 1× per 24 u, in de lib) en de markering gezet', async () => {
    push.existing = { endpoint: 'https://push/abc' };
    const { result } = renderHook(() => usePush({ currentUser: chauffeur, session: sessie, showToast: vi.fn() }));
    await act(async () => {});
    expect(result.current.pushPublicKey).toBe('vapid-sleutel');
    expect(result.current.pushEnabled).toBe(true);
    expect(push.hersyncPushSubscription).toHaveBeenCalledWith(push.existing, headers);
    // Ook wie push aanzette vóór de markering bestond, staat er nu in.
    expect(push.aan).toBe('3');
  });

  it('de service worker meldt een vervangen abonnement: met endpoint aan (geforceerd hersyncen), zonder uit', async () => {
    const { result } = renderHook(() => usePush({ currentUser: chauffeur, session: sessie, showToast: vi.fn() }));
    await act(async () => {});
    expect(result.current.pushEnabled).toBe(false);
    await act(async () => { bericht({ type: 'PUSH_SUBSCRIPTION_CHANGED', subscription: { endpoint: 'https://push/nieuw' } }); });
    expect(push.hersyncPushSubscription).toHaveBeenCalledWith({ endpoint: 'https://push/nieuw' }, headers, { force: true });
    expect(result.current.pushEnabled).toBe(true);
    expect(push.aan).toBe('3');
    await act(async () => { bericht({ type: 'PUSH_SUBSCRIPTION_CHANGED', subscription: null }); });
    expect(result.current.pushEnabled).toBe(false);
    await act(async () => { bericht({ type: 'NAVIGATE', url: '/verlof' }); });
    expect(result.current.pushEnabled).toBe(false);
  });

  it('inschakelen: geslaagd, geweigerd of mislukt, elk met zijn eigen melding', async () => {
    const showToast = vi.fn();
    const { result } = renderHook(() => usePush({ currentUser: chauffeur, session: sessie, showToast }));
    await act(async () => {});
    await act(async () => { await result.current.togglePush(); });
    expect(push.subscribeToPush).toHaveBeenCalledWith('vapid-sleutel', headers);
    expect(result.current.pushEnabled).toBe(true);
    expect(push.aan).toBe('3');
    expect(showToast).toHaveBeenLastCalledWith('Meldingen ingeschakeld, je krijgt voortaan een seintje bij planning, verlof en dienstruil.', 'success');

    await act(async () => { await result.current.togglePush(); });
    expect(push.unsubscribeFromPush).toHaveBeenCalledWith(headers);
    expect(result.current.pushEnabled).toBe(false);
    expect(push.aan).toBeNull();
    expect(showToast).toHaveBeenLastCalledWith('Meldingen uitgeschakeld.', 'info');

    push.subscribeResult = 'denied';
    await act(async () => { await result.current.togglePush(); });
    expect(result.current.pushEnabled).toBe(false);
    expect(push.aan).toBeNull();
    expect(showToast).toHaveBeenLastCalledWith('Meldingen geweigerd, sta notificaties toe in je browserinstellingen en probeer opnieuw.', 'info');

    push.subscribeResult = 'failed';
    await act(async () => { await result.current.togglePush(); });
    expect(result.current.pushEnabled).toBe(false);
    expect(laatSchrijffout).toHaveBeenCalledWith('Meldingen inschakelen', undefined, expect.any(Function));
  });

  it('abonnement weg terwijl push hier voor deze gebruiker aanstond: één melding, en de knop zet aan met de stand van de tik', async () => {
    push.aan = '3';
    const showToast = vi.fn();
    const { result } = renderHook(() => usePush({ currentUser: chauffeur, session: sessie, showToast }));
    await act(async () => {});
    expect(result.current.pushEnabled).toBe(false);
    expect(showToast).toHaveBeenCalledTimes(1);
    const [tekst, toon, actie, opties] = showToast.mock.calls[0] as [string, string, { label: string; run: () => void }, unknown];
    expect([tekst, toon, actie.label, opties]).toEqual(['Meldingen staan niet meer aan op dit toestel.', 'info', 'Opnieuw aanzetten', { duurMs: 10000 }]);
    expect(push.aan).toBeNull();

    await act(async () => { actie.run(); await new Promise((klaar) => setTimeout(klaar, 0)); });
    expect(push.subscribeToPush).toHaveBeenCalledWith('vapid-sleutel', headers);
    expect(result.current.pushEnabled).toBe(true);
    // Een tweede tik zet nooit uit.
    await act(async () => { actie.run(); await new Promise((klaar) => setTimeout(klaar, 0)); });
    expect(push.subscribeToPush).toHaveBeenCalledTimes(1);
    expect(push.unsubscribeFromPush).not.toHaveBeenCalled();
    expect(result.current.pushEnabled).toBe(true);
  });

  it('zonder markering (nooit aangezet, zelf uitgezet of afgemeld) geen melding; met een abonnement komt er ook geen', async () => {
    const showToast = vi.fn();
    renderHook(() => usePush({ currentUser: chauffeur, session: sessie, showToast }));
    await act(async () => {});
    expect(showToast).not.toHaveBeenCalled();

    push.existing = { endpoint: 'https://push/abc' };
    push.aan = '3';
    renderHook(() => usePush({ currentUser: chauffeur, session: sessie, showToast }));
    await act(async () => {});
    expect(showToast).not.toHaveBeenCalled();
    expect(push.aan).toBe('3');
  });

  it('de markering van iemand anders op dit toestel: geen melding, en ze telt daarna niet meer', async () => {
    push.aan = '9';
    const showToast = vi.fn();
    const { result } = renderHook(() => usePush({ currentUser: chauffeur, session: sessie, showToast }));
    await act(async () => {});
    expect(result.current.pushEnabled).toBe(false);
    expect(showToast).not.toHaveBeenCalled();
    expect(push.aan).toBeNull();
  });

  it('kon de browser het abonnement niet lezen: geen melding, en de markering blijft voor een volgende start', async () => {
    push.aan = '3';
    push.leesFout = true;
    const showToast = vi.fn();
    const { result } = renderHook(() => usePush({ currentUser: chauffeur, session: sessie, showToast }));
    await act(async () => {});
    expect(result.current.pushEnabled).toBe(false);
    expect(showToast).not.toHaveBeenCalled();
    expect(push.aan).toBe('3');
  });

  it('zonder sleutel van de server meldt de service worker niets en blijft de markering; met de sleutel komt de melding één keer', async () => {
    push.aan = '3';
    push.sleutelWacht = true;
    const showToast = vi.fn();
    const { result } = renderHook(() => usePush({ currentUser: chauffeur, session: sessie, showToast }));
    await act(async () => {});
    // Het bericht komt vóór de sleutel: er is nog geen weg terug om aan te bieden.
    await act(async () => { bericht({ type: 'PUSH_SUBSCRIPTION_CHANGED', subscription: null }); });
    expect(showToast).not.toHaveBeenCalled();
    expect(push.aan).toBe('3');

    await act(async () => { push.sleutelGaan!(); });
    expect(result.current.pushPublicKey).toBe('vapid-sleutel');
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.calls[0][0]).toBe('Meldingen staan niet meer aan op dit toestel.');
    expect(push.aan).toBeNull();
    await act(async () => { bericht({ type: 'PUSH_SUBSCRIPTION_CHANGED', subscription: null }); });
    expect(showToast).toHaveBeenCalledTimes(1);
  });

  it('push staat serverzijde uit: ook het bericht van de service worker geeft geen melding', async () => {
    push.aan = '3';
    push.key = null;
    const showToast = vi.fn();
    renderHook(() => usePush({ currentUser: chauffeur, session: sessie, showToast }));
    await act(async () => {});
    await act(async () => { bericht({ type: 'PUSH_SUBSCRIPTION_CHANGED', subscription: null }); });
    expect(showToast).not.toHaveBeenCalled();
    expect(push.aan).toBe('3');
  });

  it('een tweede tik terwijl de eerste nog loopt, start geen tweede abonnement', async () => {
    const { result } = renderHook(() => usePush({ currentUser: chauffeur, session: sessie, showToast: vi.fn() }));
    await act(async () => {});
    await act(async () => {
      const eerste = result.current.togglePush();
      const tweede = result.current.togglePush();
      await Promise.all([eerste, tweede]);
    });
    expect(push.subscribeToPush).toHaveBeenCalledTimes(1);
    expect(result.current.pushEnabled).toBe(true);
    // Daarna werkt de knop gewoon weer.
    await act(async () => { await result.current.togglePush(); });
    expect(push.unsubscribeFromPush).toHaveBeenCalledTimes(1);
    expect(result.current.pushEnabled).toBe(false);
  });

  it('de service worker meldt een abonnement zonder opvolger: dezelfde melding, één keer', async () => {
    const showToast = vi.fn();
    const { result } = renderHook(() => usePush({ currentUser: chauffeur, session: sessie, showToast }));
    await act(async () => {});
    expect(showToast).not.toHaveBeenCalled();
    push.aan = '3';
    await act(async () => { bericht({ type: 'PUSH_SUBSCRIPTION_CHANGED', subscription: null }); });
    expect(result.current.pushEnabled).toBe(false);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.calls[0][0]).toBe('Meldingen staan niet meer aan op dit toestel.');
    await act(async () => { bericht({ type: 'PUSH_SUBSCRIPTION_CHANGED', subscription: null }); });
    expect(showToast).toHaveBeenCalledTimes(1);
  });

  it('resetPush zet de schakelaar uit (accountstaat gewist)', async () => {
    push.existing = { endpoint: 'https://push/abc' };
    const { result } = renderHook(() => usePush({ currentUser: chauffeur, session: sessie, showToast: vi.fn() }));
    await act(async () => {});
    expect(result.current.pushEnabled).toBe(true);
    act(() => { result.current.resetPush(); });
    expect(result.current.pushEnabled).toBe(false);
  });

  it('bij het afmelden verdwijnt de luisteraar van de service worker', async () => {
    const { unmount } = renderHook(() => usePush({ currentUser: chauffeur, session: sessie, showToast: vi.fn() }));
    await act(async () => {});
    expect(luisteraars).toHaveLength(1);
    unmount();
    expect(luisteraars).toHaveLength(0);
  });
});

describe('useMeldingNavigatie', () => {
  it('een NAVIGATE-bericht van de service worker opent het scherm met zijn record; een onbekend pad valt op het dashboard, een ander bericht doet niets', () => {
    const navigeer = vi.fn();
    const { unmount } = renderHook(() => useMeldingNavigatie(navigeer));
    expect(luisteraars).toHaveLength(1);
    act(() => { bericht({ type: 'NAVIGATE', url: '/verlof/abc-1' }); });
    expect(navigeer).toHaveBeenCalledWith('verlof', { params: ['abc-1'] });
    act(() => { bericht({ type: 'NAVIGATE', url: '/bestaat-niet' }); });
    expect(navigeer).toHaveBeenLastCalledWith('dashboard', { params: ['bestaat-niet'] });
    act(() => { bericht({ type: 'PUSH_SUBSCRIPTION_CHANGED', subscription: null }); });
    expect(navigeer).toHaveBeenCalledTimes(2);
    unmount();
    expect(luisteraars).toHaveLength(0);
  });
});
