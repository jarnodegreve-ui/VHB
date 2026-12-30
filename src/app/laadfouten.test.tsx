import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { User, View } from '../types';

/**
 * Een fout van de server is geen lege lijst (26-12-2026). Zes lezingen van de
 * datalaag keken niet of het antwoord een fout was: het foutbericht is geen
 * lijst en werd stil overgeslagen. De app hield de planning dan voor leeg
 * ("Vrij vandaag") en zette de synctijd op nu. Hier de datalaag zelf; wat elk
 * scherm toont staat in de tests van de schermen.
 */
type Stand = 'goed' | 'serverfout' | 'geenBereik' | 'cache' | 'vreemd';
const net = vi.hoisted(() => ({
  verzoeken: [] as string[],
  stand: {} as Record<string, string>,
  lijst: {} as Record<string, unknown>,
}));
const CACHE_DATUM = 'Tue, 22 Dec 2026 06:12:00 GMT';

vi.mock('../lib/api', () => {
  const foutUitAntwoord = async (r: Response) => Object.assign(new Error((await r.json()).error), { status: r.status });
  const apiFetch = async (url: string) => {
    net.verzoeken.push(url);
    const pad = url.split('?')[0];
    const stand = net.stand[pad] ?? net.stand['*'] ?? 'goed';
    if (stand === 'geenBereik') throw new TypeError('Failed to fetch');
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (stand === 'serverfout') return new Response('{"error":"Interne fout."}', { status: 500, headers });
    if (stand === 'vreemd') return new Response('{"raar":true}', { status: 200, headers });
    if (stand === 'cache') { headers['x-vhb-bron'] = 'cache'; headers.date = CACHE_DATUM; }
    return new Response(JSON.stringify(net.lijst[pad] ?? []), { status: 200, headers });
  };
  const apiLijst = async (url: string) => {
    const response = await apiFetch(url);
    if (!response.ok) throw await foutUitAntwoord(response);
    return { response, data: await response.json() };
  };
  const apiJson = async (url: string) => (await apiLijst(url)).data;
  return { apiFetch, apiLijst, apiJson, foutUitAntwoord };
});
vi.mock('../lib/tik', () => ({ tik: () => {} }));
vi.mock('./router', () => ({ navigeer: () => {} }));

const { useAppData } = await import('./useAppData');

const PLANNING = '/api/planning';
const VERLOF = '/api/leave';
const persoon = (role: User['role']) => ({ id: 'u-jan', name: 'Jan Peeters', role }) as User;
const dienst = { id: 's-1', date: '2026-12-28', driverId: 'u-jan', serviceNumber: '2704' };
const vrij = { id: 'v-1', userId: 'u-jan', status: 'approved', startDate: '2026-12-29', endDate: '2026-12-30', type: 'betaald_verlof', createdAt: '2026-12-01T09:00:00.000Z' };

describe('een mislukte lezing is geen lege lijst', () => {
  let root: Root;
  let el: HTMLDivElement;
  let data: ReturnType<typeof useAppData> | null;
  let wie: User;
  let scherm: View;
  const meldLaadfout = vi.fn();

  function Proef() {
    data = useAppData({ session: null, currentUser: wie, dataKlaar: true, currentView: scherm, showToast: () => {}, meldLaadfout });
    return null;
  }
  const start = async (role: User['role'], view: View = 'dashboard') => {
    wie = persoon(role);
    scherm = view;
    await act(async () => { root.render(<Proef />); });
  };
  const laad = () => act(async () => { await data!.loadAppData(wie, 'token', { wachtOpAlles: true }); });
  const zet = (pad: string, stand: Stand) => { net.stand[pad] = stand; };
  const staat = (k: string) => data!.collectieStaat[k];
  const gemeld = (bron: string) => meldLaadfout.mock.calls.filter((c) => c[0] === bron).length;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-26T10:00:00Z') });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    el = document.createElement('div');
    document.body.appendChild(el);
    root = createRoot(el);
    data = null;
    meldLaadfout.mockClear();
    net.verzoeken = [];
    net.stand = {};
    net.lijst = { [PLANNING]: [dienst], [VERLOF]: [vrij] };
  });
  afterEach(() => {
    act(() => root.unmount());
    el.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe.each([
    { rol: 'chauffeur' as const, vraag: `${PLANNING}?driverId=u-jan` },
    { rol: 'technieker' as const, vraag: PLANNING },
    { rol: 'planner' as const, vraag: PLANNING },
    { rol: 'admin' as const, vraag: PLANNING },
  ])('planning en verlof, $rol', ({ rol, vraag }) => {
    it.each([
      { pad: PLANNING, sleutel: 'planning', bron: 'de planning' },
      { pad: VERLOF, sleutel: 'leave', bron: 'de verlofaanvragen' },
    ])('$sleutel: fout bij het openen = mislukt en nooit geslaagd, met één melding, en de synctijd blijft leeg', async ({ pad, sleutel, bron }) => {
      await start(rol);
      zet(pad, 'serverfout');
      await laad();
      expect(data!.isInitialLoad).toBe(false);
      expect(staat(sleutel)).toEqual({ geslaagd: false, mislukt: true });
      expect(gemeld(bron)).toBe(1);
      expect(data!.lastSyncedAt).toBeNull();
    });

    it('opnieuw proberen vraagt dezelfde lijst als het openen, en daarna is alles gewoon', async () => {
      await start(rol);
      zet('*', 'serverfout');
      await laad();
      net.stand = {};
      net.verzoeken = [];
      await act(async () => { await data!.herlaadCollectie('planning'); });
      expect(net.verzoeken).toEqual([vraag]);
      expect(staat('planning')).toEqual({ geslaagd: true, mislukt: false });
      expect(data!.shifts).toEqual([dienst]);
      expect(data!.lastSyncedAt).toBe(Date.now());
      await act(async () => { await data!.herlaadCollectie('leave'); });
      expect(staat('leave')).toEqual({ geslaagd: true, mislukt: false });
      expect(data!.leaveRequests).toEqual([vrij]);
    });

    it('fout bij het verversen: wat er stond blijft staan, en de synctijd verschuift niet', async () => {
      await start(rol);
      await laad();
      const toen = data!.lastSyncedAt;
      expect(toen).toBe(Date.now());
      vi.setSystemTime(Date.now() + 10 * 60_000);
      zet(PLANNING, 'serverfout');
      zet(VERLOF, 'serverfout');
      await laad();
      expect(data!.shifts).toEqual([dienst]);
      expect(data!.leaveRequests).toEqual([vrij]);
      expect(staat('planning')).toEqual({ geslaagd: true, mislukt: true });
      expect(staat('leave')).toEqual({ geslaagd: true, mislukt: true });
      expect(data!.lastSyncedAt).toBe(toen);
      net.stand = {};
      await laad();
      expect(staat('planning')).toEqual({ geslaagd: true, mislukt: false });
      expect(data!.lastSyncedAt).toBe(Date.now());
    });
  });

  it('een antwoord dat geen lijst is, telt ook als mislukt', async () => {
    await start('chauffeur');
    zet(PLANNING, 'vreemd');
    zet(VERLOF, 'vreemd');
    await laad();
    expect(staat('planning')).toEqual({ geslaagd: false, mislukt: true });
    expect(staat('leave')).toEqual({ geslaagd: false, mislukt: true });
  });

  it('vanzelf verversen meldt dezelfde fout één keer, en opnieuw nadat het intussen lukte', async () => {
    await start('chauffeur');
    await laad();
    zet(PLANNING, 'serverfout');
    zet(VERLOF, 'serverfout');
    // De stille ronde van useLiveUpdates: buiten loadAppData om.
    const vanzelf = () => act(async () => { await data!.boekSync(() => Promise.allSettled([data!.fetchPlanning(), data!.fetchLeave(), data!.fetchMeldingen()])); });
    await vanzelf();
    await vanzelf();
    await vanzelf();
    expect(gemeld('de planning')).toBe(1);
    expect(gemeld('de verlofaanvragen')).toBe(1);
    net.stand = {};
    await vanzelf();
    zet(PLANNING, 'serverfout');
    await vanzelf();
    expect(gemeld('de planning')).toBe(2);
    expect(gemeld('de verlofaanvragen')).toBe(1);
  });

  it('wie zelf ververst en het mislukt weer, krijgt dat ook te horen', async () => {
    await start('chauffeur');
    zet(PLANNING, 'serverfout');
    await laad();
    await laad();
    expect(gemeld('de planning')).toBe(2);
  });

  it('een stille ronde waarin alleen de planning mislukt, verschuift de synctijd niet', async () => {
    await start('chauffeur');
    await laad();
    const toen = data!.lastSyncedAt;
    vi.setSystemTime(Date.now() + 10 * 60_000);
    zet(PLANNING, 'serverfout');
    await act(async () => { await data!.boekSync(() => Promise.allSettled([data!.fetchPlanning(), data!.fetchLeave(), data!.fetchMeldingen()])); });
    expect(data!.lastSyncedAt).toBe(toen);
  });

  it('zonder bereik met het rooster van het toestel: geen fout, geen melding, en de tijd van dat rooster', async () => {
    await start('chauffeur');
    zet('*', 'geenBereik');
    zet(PLANNING, 'cache');
    zet(VERLOF, 'cache');
    await laad();
    expect(staat('planning')).toEqual({ geslaagd: true, mislukt: false });
    expect(staat('leave')).toEqual({ geslaagd: true, mislukt: false });
    expect(data!.shifts).toEqual([dienst]);
    expect(gemeld('de planning')).toBe(0);
    expect(gemeld('de verlofaanvragen')).toBe(0);
    expect(data!.lastSyncedAt).toBe(Date.parse(CACHE_DATUM));
  });

  it('zonder bereik en zonder rooster op het toestel: mislukt, dus nooit een lege planning', async () => {
    await start('chauffeur');
    zet('*', 'geenBereik');
    await laad();
    expect(staat('planning')).toEqual({ geslaagd: false, mislukt: true });
    expect(staat('leave')).toEqual({ geslaagd: false, mislukt: true });
    expect(data!.lastSyncedAt).toBeNull();
  });

  it('zonder bereik en alleen het verlof op het toestel: de tijd blijft zoals vroeger die van het toestel', async () => {
    await start('chauffeur');
    zet('*', 'geenBereik');
    zet(VERLOF, 'cache');
    await laad();
    expect(staat('planning')).toEqual({ geslaagd: false, mislukt: true });
    expect(data!.lastSyncedAt).toBe(Date.parse(CACHE_DATUM));
  });

  it('een trage verloflezing die mislukt nadat een jongere lukte, zegt niets meer', async () => {
    await start('chauffeur');
    await laad();
    let los = () => {};
    const poort = new Promise<void>((klaar) => { los = klaar; });
    const api = await import('../lib/api');
    const echt = api.apiFetch;
    vi.spyOn(api, 'apiFetch').mockImplementationOnce(async () => {
      await poort;
      return new Response('{"error":"Interne fout."}', { status: 500 });
    }).mockImplementation(echt);
    let traag: Promise<void> = Promise.resolve();
    await act(async () => { traag = data!.fetchLeave(); });
    await act(async () => { await data!.fetchLeave(); });
    await act(async () => { los(); await traag; });
    expect(staat('leave')).toEqual({ geslaagd: true, mislukt: false });
    expect(gemeld('de verlofaanvragen')).toBe(0);
  });

  // Opslaan stuurt de hele lijst en de server wist wat erin ontbreekt: na een mislukte lading mag er niets vertrekken.
  it.each([
    { pad: PLANNING, bewaar: () => data!.savePlanning([]) },
    { pad: VERLOF, bewaar: () => data!.saveLeave([]) },
    { pad: '/api/users', bewaar: () => data!.saveUsers([]) },
    { pad: '/api/swaps', bewaar: () => data!.saveSwaps([]) },
    { pad: '/api/planning-codes', bewaar: () => data!.savePlanningCodes([]) },
    { pad: '/api/updates', bewaar: () => data!.saveUpdates([]) },
    { pad: '/api/diversions', bewaar: () => data!.saveDiversions([]) },
  ])('$pad: opslaan is dicht tot de lijst echt geladen is', async ({ pad, bewaar }) => {
    const naarPad = () => net.verzoeken.filter((u) => u.split('?')[0] === pad).length;
    await start('admin');
    zet(pad, 'serverfout');
    await laad();
    const voor = naarPad();
    expect(voor).toBeGreaterThan(0);
    await act(async () => { await bewaar(); });
    expect(naarPad()).toBe(voor);
    zet(pad, 'goed');
    await laad();
    const geladen = naarPad();
    await act(async () => { await bewaar(); });
    expect(naarPad()).toBeGreaterThan(geladen);
  });

  it('na het afmelden is de laadstaat leeg', async () => {
    await start('chauffeur');
    zet(PLANNING, 'serverfout');
    await laad();
    await act(async () => { data!.resetAll(); });
    expect(data!.collectieStaat).toEqual({});
  });

  describe('de extra vrije dagen', () => {
    const VRIJE_DAGEN = '/api/verlof/feestdagen';
    const KERST = { id: 'x1', datum: '2026-12-24', naam: 'Testdag' };
    const gevraagd = () => net.verzoeken.filter((u) => u === VRIJE_DAGEN).length;
    beforeEach(() => { net.lijst[VRIJE_DAGEN] = { extra: [KERST] }; });

    it.each(['chauffeur', 'technieker', 'planner', 'admin'] as const)('%s: een storing staat in de laadstaat, zonder melding bovenaan', async (rol) => {
      zet(VRIJE_DAGEN, 'serverfout');
      await start(rol);
      await laad();
      expect(staat('feestdagen')).toEqual({ geslaagd: false, mislukt: true });
      expect(meldLaadfout).not.toHaveBeenCalled();
      expect(data!.lastSyncedAt).toBe(Date.now());
    });

    it('na een fout wordt de lijst vanzelf opnieuw gevraagd bij de volgende verversing van het verlof, na een geslaagde keer niet meer', async () => {
      zet(VRIJE_DAGEN, 'serverfout');
      await start('chauffeur');
      await laad();
      const eerst = gevraagd();
      zet(VRIJE_DAGEN, 'goed');
      await act(async () => { await data!.fetchLeave(); });
      expect(gevraagd()).toBe(eerst + 1);
      expect(data!.feestdagenExtra).toEqual([KERST]);
      expect(staat('feestdagen')).toEqual({ geslaagd: true, mislukt: false });
      await act(async () => { await data!.fetchLeave(); });
      expect(gevraagd()).toBe(eerst + 1);
    });

    it('zonder storing blijft het bij één vraag per sessie', async () => {
      await start('chauffeur');
      await laad();
      await act(async () => { await data!.fetchLeave(); });
      expect(gevraagd()).toBe(1);
      expect(staat('feestdagen')).toEqual({ geslaagd: true, mislukt: false });
    });

    it('de knop "Opnieuw proberen" haalt de lijst', async () => {
      zet(VRIJE_DAGEN, 'geenBereik');
      await start('planner');
      await laad();
      expect(staat('feestdagen')).toEqual({ geslaagd: false, mislukt: true });
      zet(VRIJE_DAGEN, 'goed');
      await act(async () => { await data!.herlaadCollectie('feestdagen'); });
      expect(data!.feestdagenExtra).toEqual([KERST]);
      expect(staat('feestdagen')).toEqual({ geslaagd: true, mislukt: false });
    });

    it.each(['gelukt', 'mislukt'])('een antwoord dat na het afmelden binnenkomt (%s), zet niets meer', async (hoe) => {
      zet(VRIJE_DAGEN, 'serverfout');
      await start('chauffeur');
      await laad();
      let los = () => {};
      const poort = new Promise<void>((klaar) => { los = klaar; });
      const api = await import('../lib/api');
      const echt = api.apiJson;
      let gewacht = 0;
      const spion = vi.spyOn(api, 'apiJson').mockImplementation((async (...args: Parameters<typeof echt>) => {
        if (args[0] !== VRIJE_DAGEN) return echt(...args);
        gewacht += 1;
        await poort;
        if (hoe === 'mislukt') throw new Error('verbinding weg');
        return { extra: [KERST] };
      }) as typeof echt);
      // De herkansing die met een verversing van het verlof meegaat: niemand anders houdt dat antwoord tegen.
      await act(async () => { await data!.fetchLeave(); });
      expect(gewacht).toBe(1);
      await act(async () => { data!.resetAll(); });
      await act(async () => { los(); await poort; await Promise.resolve(); });
      expect(data!.feestdagenExtra).toEqual([]);
      expect(data!.collectieStaat).toEqual({});
      spion.mockRestore();
    });
  });

  describe('de vier andere lezingen: de fout staat in de laadstaat, zonder melding bovenaan', () => {
    it.each([
      { sleutel: 'importHistoriek', pad: '/api/planning-matrix/history', rol: 'planner' as const, view: 'dashboard' as View, leeg: [] as unknown },
      { sleutel: 'logins', pad: '/api/activity/logins', rol: 'admin' as const, view: 'activiteit' as View, leeg: { logins: [] } },
      { sleutel: 'aanwezigheid', pad: '/api/activity/presence', rol: 'admin' as const, view: 'activiteit' as View, leeg: { sessies: [] } },
      { sleutel: 'notities', pad: '/api/planning-notes', rol: 'chauffeur' as const, view: 'dashboard' as View, leeg: [] },
    ])('$sleutel', async ({ sleutel, pad, rol, view, leeg }) => {
      zet(pad, 'serverfout');
      net.lijst[pad] = leeg;
      await start(rol, view);
      await laad();
      expect(staat(sleutel)).toEqual({ geslaagd: false, mislukt: true });
      expect(meldLaadfout).not.toHaveBeenCalled();
      zet(pad, 'goed');
      await act(async () => { await data!.herlaadCollectie(sleutel as Parameters<ReturnType<typeof useAppData>['herlaadCollectie']>[0]); });
      expect(staat(sleutel)).toEqual({ geslaagd: true, mislukt: false });
    });

    // Deze twee staan niet of niet altijd op het toestel, en een dashboard zonder bereik is geen laadfout.
    it.each([
      { sleutel: 'notities', pad: '/api/planning-notes', rol: 'chauffeur' as const },
      { sleutel: 'importHistoriek', pad: '/api/planning-matrix/history', rol: 'planner' as const },
    ])('$sleutel zonder bereik blijft zoals vroeger: geen fout', async ({ sleutel, pad, rol }) => {
      zet(pad, 'geenBereik');
      await start(rol);
      await laad();
      expect(staat(sleutel)).toBeUndefined();
    });

    it('een fout bij de aanwezigheid wist de melding over de migratie niet', async () => {
      net.lijst['/api/activity/presence'] = { sessies: [], migratie: '2026-09-18_aanwezigheid.sql' };
      await start('admin', 'activiteit');
      await laad();
      expect(data!.aanwezigheidMigratie).toBe('2026-09-18_aanwezigheid.sql');
      zet('/api/activity/presence', 'serverfout');
      await act(async () => { await data!.herlaadCollectie('aanwezigheid'); });
      expect(staat('aanwezigheid')).toEqual({ geslaagd: true, mislukt: true });
      expect(data!.aanwezigheidMigratie).toBe('2026-09-18_aanwezigheid.sql');
    });
  });
});
