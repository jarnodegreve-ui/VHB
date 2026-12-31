import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Vangnet voor een verlopen chunk na een deploy (melding Jarno 09-09,
 * "beheer-tabs openen niet meer op mobiel"). Een verdwenen asset geeft geen
 * 404 maar 200 + index.html (SPA-rewrite), dus de import klapt op het parsen.
 * Een gewone reload volstond niet: de service worker mag op een traag netwerk
 * dezelfde oude shell teruggeven. Daarom eerst de wachtende worker laten
 * aantreden en de shell-cache wissen.
 */
/** De retry-logica staat los van React (`metRetry`), dus de tests roepen hem
 *  rechtstreeks aan in plaats van in een privéveld van React.lazy te grijpen. */
const laadModule = async () => {
  vi.resetModules();
  return (await import('./lazyRetry')).metRetry;
};

const draaiFactory = async (metVangnet: unknown): Promise<unknown> => (metVangnet as () => Promise<unknown>)();

const opzet = (opts: { waiting?: boolean; bereik?: boolean } = {}) => {
  const gewist: string[] = [];
  const geposte: unknown[] = [];
  const herlaad = vi.fn();
  const update = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('caches', {
    keys: vi.fn().mockResolvedValue(['vhb-portaal-abc123', 'vhb-ritbladen', 'iets-anders']),
    delete: vi.fn(async (k: string) => { gewist.push(k); return true; }),
  });
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: vi.fn().mockResolvedValue({
        update,
        waiting: opts.waiting === false ? null : { postMessage: (m: unknown) => geposte.push(m) },
      }),
    },
  });
  Object.defineProperty(window, 'location', { value: { reload: herlaad }, writable: true });
  sessionStorage.clear();
  // Het vangnet vraagt eerst aan de server of er echt bereik is (pingBereik).
  const vraag = vi.fn(async () => { if (opts.bereik === false) throw new TypeError('Failed to fetch'); return new Response(''); });
  vi.stubGlobal('fetch', vraag);
  return { gewist, geposte, herlaad, update, vraag };
};

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('lazyWithRetry', () => {
  it('laat een geslaagde import gewoon door', async () => {
    opzet();
    const lazyWithRetry = await laadModule();
    const comp = { default: () => null } as never;
    const uit = await draaiFactory(lazyWithRetry(async () => comp));
    expect(uit).toBe(comp);
  });

  it('probeert één keer opnieuw voor het opgeeft (haperend netwerk)', async () => {
    opzet();
    const lazyWithRetry = await laadModule();
    const comp = { default: () => null } as never;
    let pogingen = 0;
    const uit = await draaiFactory(lazyWithRetry(async () => {
      pogingen += 1;
      if (pogingen === 1) throw new Error('netwerk');
      return comp;
    }));
    expect(pogingen).toBe(2);
    expect(uit).toBe(comp);
  });

  it('vraagt wat vooraf gevraagd werd eerst nog eens gewoon op (Safari onthoudt anders de mislukking)', async () => {
    const { vraag } = opzet();
    const lazyWithRetry = await laadModule();
    const link = document.head.appendChild(document.createElement('link'));
    link.rel = 'modulepreload';
    link.href = '/assets/ContactsView-abc123.js';
    const comp = { default: () => null } as never;
    const gevraagdBij: number[] = [];
    const uit = await draaiFactory(lazyWithRetry(async () => {
      gevraagdBij.push(vraag.mock.calls.length);
      if (gevraagdBij.length === 1) throw new TypeError('Importing a module script failed.');
      return comp;
    }));
    link.remove();
    expect(uit).toBe(comp);
    expect(gevraagdBij, 'de vraag vertrekt na de eerste poging en vóór de tweede').toEqual([0, 1]);
    expect(vraag).toHaveBeenCalledWith(link.href);
  });

  it('activeert de wachtende versie, wist alleen de shell-cache en herlaadt', async () => {
    const { gewist, geposte, herlaad, update } = opzet();
    const lazyWithRetry = await laadModule();
    // Blijft hangen op de Suspense-fallback: de reload is onderweg.
    let opgelost = false;
    void draaiFactory(lazyWithRetry(async () => { throw new Error('Failed to fetch dynamically imported module'); }))
      .then(() => { opgelost = true; });
    await vi.waitFor(() => expect(herlaad).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(update).toHaveBeenCalled();
    expect(geposte).toEqual([{ type: 'SKIP_WAITING' }]);
    // De ritbladen-cache blijft staan (build-onafhankelijk, offline ritbladen).
    expect(gewist).toEqual(['vhb-portaal-abc123']);
    expect(opgelost).toBe(false);
    expect(sessionStorage.getItem('vhb-chunk-reload')).toBe('1');
  });

  it('gooit zonder bereik niets weg en herlaadt niet: gewoon de fout, en later met bereik wel', async () => {
    const zonder = opzet({ bereik: false });
    const metRetry = await laadModule();
    const toasts: CustomEvent[] = [];
    window.addEventListener('vhb-toast', (e) => toasts.push(e as CustomEvent));
    const haal = metRetry(async () => { throw new Error('stuk'); });
    await expect(draaiFactory(haal)).rejects.toThrow('stuk');
    // Eén vraag aan de server, geen bewaarde versie weg, geen melding over een oudere versie.
    expect(zonder.vraag).toHaveBeenCalledTimes(1);
    expect(zonder.vraag).toHaveBeenCalledWith('/api/health', expect.objectContaining({ method: 'HEAD' }));
    expect(zonder.gewist).toEqual([]);
    expect(zonder.geposte).toEqual([]);
    expect(zonder.herlaad).not.toHaveBeenCalled();
    expect(toasts).toHaveLength(0);
    // De rem tegen een lus is niet opgebruikt: met bereik mag het vangnet nog altijd één keer.
    expect(sessionStorage.getItem('vhb-chunk-reload')).toBeNull();
    const met = opzet();
    void draaiFactory(haal);
    await vi.waitFor(() => expect(met.herlaad).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(met.gewist).toEqual(['vhb-portaal-abc123']);
  });

  it('herlaadt niet als de aanroeper dat verbiedt (pdf-lezer zonder bereik): gewoon de fout', async () => {
    const { herlaad } = opzet();
    const metRetry = await laadModule();
    const toasts: CustomEvent[] = [];
    window.addEventListener('vhb-toast', (e) => toasts.push(e as CustomEvent));
    await expect(draaiFactory(metRetry(async () => { throw new Error('stuk'); }, { magHerladen: () => false }))).rejects.toThrow('stuk');
    expect(herlaad).not.toHaveBeenCalled();
    expect(toasts).toHaveLength(0);
    expect(sessionStorage.getItem('vhb-chunk-reload')).toBeNull();
  });

  it('zonder werkende opslag (Safari met geblokkeerde opslag) herlaadt het nooit, maar meldt het meteen', async () => {
    // Zonder sessionStorage is er geen vlag tegen een herlaadlus; dan geldt
    // de vlag als gezet (05-11). Safari gooit al bij het aanraken van
    // `sessionStorage`, niet pas bij getItem.
    const { herlaad } = opzet();
    const eigen = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
    Object.defineProperty(window, 'sessionStorage', { configurable: true, get() { throw new Error('SecurityError: The operation is insecure.'); } });
    try {
      const metRetry = await laadModule();
      const toasts: CustomEvent[] = [];
      window.addEventListener('vhb-toast', (e) => toasts.push(e as CustomEvent));
      await expect(draaiFactory(metRetry(async () => { throw new Error('stuk'); }))).rejects.toThrow('stuk');
      expect(herlaad).not.toHaveBeenCalled();
      expect(toasts).toHaveLength(1);
      expect(toasts[0].detail.action.label).toBe('Vernieuwen');
      // Een geslaagde import blijft gewoon werken (het wissen van de vlag faalt stil).
      const comp = { default: () => null } as never;
      expect(await draaiFactory(metRetry(async () => comp))).toBe(comp);
    } finally {
      if (eigen) Object.defineProperty(window, 'sessionStorage', eigen);
      else delete (window as unknown as { sessionStorage?: unknown }).sessionStorage;
    }
  });

  it('herlaadt niet twee keer, maar meldt het met een Vernieuwen-knop', async () => {
    const { herlaad } = opzet();
    sessionStorage.setItem('vhb-chunk-reload', '1');
    const lazyWithRetry = await laadModule();
    const toasts: CustomEvent[] = [];
    window.addEventListener('vhb-toast', (e) => toasts.push(e as CustomEvent));
    await expect(draaiFactory(lazyWithRetry(async () => { throw new Error('stuk'); }))).rejects.toThrow('stuk');
    expect(herlaad).not.toHaveBeenCalled();
    expect(toasts).toHaveLength(1);
    expect(toasts[0].detail.tone).toBe('error');
    expect(toasts[0].detail.action.label).toBe('Vernieuwen');
  });

  it('met een eigen vlag: nog één herlaad als een ander scherm dat al deed, daarna alleen de fout (aanmeldscherm)', async () => {
    const { herlaad } = opzet();
    sessionStorage.setItem('vhb-chunk-reload', '1');
    vi.resetModules();
    const { metRetry, herlaadVlag } = await import('./lazyRetry');
    const toasts: CustomEvent[] = [];
    window.addEventListener('vhb-toast', (e) => toasts.push(e as CustomEvent));
    const haal = metRetry(async () => { throw new Error('stuk'); }, { eigenVlag: herlaadVlag('proef-vlag') });
    void draaiFactory(haal);
    await vi.waitFor(() => expect(herlaad).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(sessionStorage.getItem('proef-vlag')).toBe('1');
    // Na de herlaad opnieuw mis: geen tweede herlaad, en geen melding die niemand ziet.
    await expect(draaiFactory(haal)).rejects.toThrow('stuk');
    expect(herlaad).toHaveBeenCalledTimes(1);
    expect(toasts).toHaveLength(0);
    expect(sessionStorage.getItem('vhb-chunk-reload'), 'de vlag van de andere schermen blijft zoals ze was').toBe('1');
  });
});
