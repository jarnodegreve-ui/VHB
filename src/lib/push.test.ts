import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PUSH_AAN_KEY, PUSH_SYNC_KEY, hersyncPushSubscription, leesAbonnement, moetPushHersyncen, neemPushAan, onthoudPushAan, unsubscribeFromPush } from './push';

/** Push-abonnement opnieuw registreren (controle 16-09, nr. 8): throttle en stempel. */

const DAG = 24 * 60 * 60 * 1000;
const stempel = (endpoint: string, at: number) => JSON.stringify({ endpoint, at });

describe('moetPushHersyncen', () => {
  it('stuurt zonder stempel, bij een ander endpoint, na 24 u en bij een kapotte stempel', () => {
    const nu = 1_800_000_000_000;
    expect(moetPushHersyncen(null, 'https://push/a', nu)).toBe(true);
    expect(moetPushHersyncen(stempel('https://push/a', nu - 1000), 'https://push/a', nu)).toBe(false);
    expect(moetPushHersyncen(stempel('https://push/a', nu - DAG + 1), 'https://push/a', nu)).toBe(false);
    expect(moetPushHersyncen(stempel('https://push/a', nu - DAG), 'https://push/a', nu)).toBe(true);
    expect(moetPushHersyncen(stempel('https://push/oud', nu), 'https://push/nieuw', nu)).toBe(true);
    expect(moetPushHersyncen('{geen json', 'https://push/a', nu)).toBe(true);
  });
});

/** In-memory localStorage: Node >= 22 zet zelf een (lege, functieloze)
 *  `localStorage`-global die jsdom's exemplaar in vitest verdringt. */
const maakOpslag = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, String(v)); },
    removeItem: (k: string) => { data.delete(k); },
    clear: () => data.clear(),
    key: (i: number) => [...data.keys()][i] ?? null,
    get length() { return data.size; },
  };
};

const zetOpslag = () => {
  const opslag = maakOpslag();
  vi.stubGlobal('localStorage', opslag);
  if (window !== (globalThis as unknown as Window)) Object.defineProperty(window, 'localStorage', { value: opslag, configurable: true });
};

describe('hersyncPushSubscription', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    zetOpslag();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('post het abonnement, stempelt, en slaat een verse stempel over tenzij force', async () => {
    const sub = { endpoint: 'https://push/a', keys: { p256dh: 'p', auth: 'a' } };
    expect(await hersyncPushSubscription(sub, { Authorization: 'Bearer t' })).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/push/subscribe');
    expect(JSON.parse(String(init.body))).toEqual(sub);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer t');
    expect(JSON.parse(localStorage.getItem(PUSH_SYNC_KEY)!).endpoint).toBe('https://push/a');

    expect(await hersyncPushSubscription(sub, {})).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await hersyncPushSubscription(sub, {}, { force: true })).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('stempelt niet bij een serverfout en doet niets zonder endpoint', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 500 }));
    expect(await hersyncPushSubscription({ endpoint: 'https://push/b' }, {})).toBe(false);
    expect(localStorage.getItem(PUSH_SYNC_KEY)).toBeNull();
    expect(await hersyncPushSubscription({}, {})).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

/** Weggevallen abonnement (controle 09-12, nr. 3): de markering zegt wie push
 *  hier aanzette, en alleen uitzetten of afmelden mag ze wissen. */
describe('markering van push', () => {
  beforeEach(zetOpslag);
  afterEach(() => vi.unstubAllGlobals());

  it('is één keer waar voor wie ze zette, en gaat dan mee', () => {
    expect(neemPushAan('3')).toBe(false);
    onthoudPushAan('3');
    expect(localStorage.getItem(PUSH_AAN_KEY)).toBe('3');
    expect(neemPushAan('3')).toBe(true);
    expect(localStorage.getItem(PUSH_AAN_KEY)).toBeNull();
    expect(neemPushAan('3')).toBe(false);
  });

  it('de markering van iemand anders telt niet, en gaat ook mee', () => {
    onthoudPushAan('9');
    expect(neemPushAan('3')).toBe(false);
    expect(localStorage.getItem(PUSH_AAN_KEY)).toBeNull();
    expect(neemPushAan('9')).toBe(false);
  });

  it('uitzetten en afmelden wissen de markering, ook als het abonnement al weg was; houdMarkering laat ze staan', async () => {
    onthoudPushAan('3');
    expect(await unsubscribeFromPush({}, { houdMarkering: true })).toBe(true);
    expect(localStorage.getItem(PUSH_AAN_KEY)).toBe('3');
    expect(await unsubscribeFromPush({})).toBe(true);
    expect(localStorage.getItem(PUSH_AAN_KEY)).toBeNull();
  });

  it('zonder abonnement blijft de stempel van het hersyncen staan, zoals vroeger: hij is alleen de rem', async () => {
    localStorage.setItem(PUSH_SYNC_KEY, stempel('https://push/a', 1));
    await unsubscribeFromPush({});
    expect(localStorage.getItem(PUSH_SYNC_KEY)).toBe(stempel('https://push/a', 1));
  });
});

/** Het abonnement lezen: `null` is zeker geen, `undefined` is niet te lezen. */
describe('leesAbonnement', () => {
  const zetPush = (getSubscription: () => Promise<unknown>) => {
    const registratie = { pushManager: { getSubscription } };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration: async () => registratie, ready: Promise.resolve(registratie) },
    });
    for (const naam of ['PushManager', 'Notification']) {
      vi.stubGlobal(naam, function () {});
      if (window !== (globalThis as unknown as Window)) Object.defineProperty(window, naam, { value: function () {}, configurable: true });
    }
  };
  afterEach(() => {
    delete (navigator as unknown as { serviceWorker?: unknown }).serviceWorker;
    vi.unstubAllGlobals();
    for (const naam of ['PushManager', 'Notification']) delete (window as unknown as Record<string, unknown>)[naam];
  });

  it('geeft het abonnement, of null als er geen is', async () => {
    const sub = { endpoint: 'https://push/a' };
    zetPush(async () => sub);
    expect(await leesAbonnement()).toBe(sub);
    expect(await leesAbonnement(false)).toBe(sub);
    zetPush(async () => null);
    expect(await leesAbonnement()).toBeNull();
  });

  it('geeft undefined als de browser een fout geeft: dat is geen bewijs dat het weg is', async () => {
    zetPush(async () => { throw new Error('InvalidStateError'); });
    expect(await leesAbonnement()).toBeUndefined();
    // Afmelden telt een fout nog altijd als "geen abonnement" en loopt door.
    expect(await unsubscribeFromPush({})).toBe(true);
  });
});
