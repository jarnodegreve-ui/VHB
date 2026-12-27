import { describe, it, expect, vi, afterEach } from 'vitest';
import type { ReactNode } from 'react';

// React's act(...) verwacht deze vlag in een testomgeving.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * De chunk van het paneel Instellen komt niet binnen (14-12): geen bereik, of
 * een tabblad van vóór een uitrol waarvan de chunk niet meer bestaat. Het
 * scherm blijft dan staan en de plaats van het paneel zegt wat er aan de hand
 * is:
 * - zonder bereik: een foutkaart met "Opnieuw proberen", nooit een herlaad
 *   (die zou de hele app wegnemen, want de shell-cache gaat eerst weg);
 * - met bereik: het vangnet van de luie schermen (verse shell en herladen),
 *   hoogstens één keer zolang het paneel niet binnen is. Het scherm houdt
 *   dat zelf bij: de vlag van het vangnet wordt gewist door elke geslaagde
 *   import, dus ook door dit scherm na de herlaad, en dan zou elke klik op
 *   Instellen opnieuw herladen;
 * - met bereik en al eens herladen (of de opslag weigert): dezelfde
 *   foutkaart, geen herlaad meer;
 * - met bereik maar de vlag van het vangnet staat al: de melding over de
 *   oudere versie en dezelfde foutkaart, niet het hele scherm weg.
 *
 * Elke proef laadt het scherm vers (`vi.resetModules`) en zet de nagemaakte
 * module van het paneel opnieuw klaar (`vi.doMock` in `open`): het scherm
 * onthoudt de geladen module en vitest onthoudt een fabriek die één keer
 * slaagde, en zo hangt geen proef af van een vorige. De module "bestaat niet"
 * tot `stand.ok` waar is; zolang ze faalt loopt de fabriek bij elke poging
 * opnieuw, dus `stand.pogingen` telt de pogingen.
 */
const stand = vi.hoisted(() => ({ ok: false, pogingen: 0, online: false, gaten: [] as object[] }));
vi.mock('../lib/useOnline', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/useOnline')>()),
  isOnlineNu: () => stand.online,
  useOnline: () => stand.online,
  // Het vangnet vraagt voor het herladen aan de server of er bereik is.
  pingBereik: async () => stand.online,
}));
vi.mock('../lib/coverage', () => ({
  fetchCoverageConfig: vi.fn().mockResolvedValue({
    services: ['4101', '4102', '4103'],
    dayTypes: [
      { name: 'schooldag', services: ['4101'] },
      { name: 'zaterdag', services: [] },
    ],
    weekdays: ['zondag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'zaterdag'],
    overrides: [],
  }),
  fetchCoverageGaps: vi.fn(async () => ({ from: '', to: '', days: stand.gaten })),
  fetchExpectationCheck: vi.fn().mockResolvedValue({ from: '', to: '', dagen: 0, afwijkingen: [] }),
  saveCoverageConfig: vi.fn().mockResolvedValue({ success: true }),
}));
vi.mock('../lib/availability', () => ({
  fetchAvailability: vi.fn().mockResolvedValue({ drivers: [], days: [] }),
}));

const VLAG = 'vhb-chunk-reload';
/** De eigen rem van het scherm: het vangnet herlaadde al voor dit paneel. */
const PANEEL_HERLADEN = 'vhb-dekking-paneel-herladen';
const BOODSCHAP = 'De dekkingsinstellingen konden niet laden.';
const OFFLINE_ZIN = 'Je bent offline; probeer opnieuw zodra er bereik is.';

const echteLocatie = window.location;
const opruimers: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const ruim of opruimers.splice(0).reverse()) await ruim();
  Object.defineProperty(window, 'location', { value: echteLocatie, writable: true, configurable: true });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sessionStorage.clear();
  stand.gaten = [];
});

/**
 * Zet het scherm vers op, in een foutgrens zoals die van de schil: valt het
 * hele scherm weg, dan staat er "scherm weg". `herlaad`, `gewist` en `toasts`
 * tonen wat het vangnet deed.
 */
async function open({ online, vlag = false, alHerladen = false }: { online: boolean; vlag?: boolean; alHerladen?: boolean }) {
  stand.ok = false;
  stand.pogingen = 0;
  stand.online = online;
  sessionStorage.clear();
  if (vlag) sessionStorage.setItem(VLAG, '1');
  if (alHerladen) sessionStorage.setItem(PANEEL_HERLADEN, '1');

  const gewist: string[] = [];
  vi.stubGlobal('caches', {
    keys: vi.fn().mockResolvedValue(['vhb-portaal-abc123', 'vhb-ritbladen']),
    delete: vi.fn(async (k: string) => { gewist.push(k); return true; }),
  });
  // Alleen `reload` vervangen: de router van het scherm leest de rest van het
  // echte adres. Een leeg doel, want `reload` is op het echte Location-object
  // niet te overschrijven en een Proxy mag daar niet over liegen.
  const herlaad = vi.fn();
  Object.defineProperty(window, 'location', {
    writable: true,
    configurable: true,
    value: new Proxy({}, {
      get: (_doel, sleutel) => {
        if (sleutel === 'reload') return herlaad;
        const waarde = Reflect.get(echteLocatie, sleutel) as unknown;
        return typeof waarde === 'function' ? (waarde as (...a: unknown[]) => unknown).bind(echteLocatie) : waarde;
      },
      set: (_doel, sleutel, waarde) => Reflect.set(echteLocatie, sleutel, waarde),
    }),
  });
  const toasts: string[] = [];
  const opToast = (e: Event) => { toasts.push(String((e as CustomEvent<{ message?: string }>).detail?.message ?? '')); };
  window.addEventListener('vhb-toast', opToast);
  opruimers.push(() => window.removeEventListener('vhb-toast', opToast));

  // Eén React voor de proef en het scherm: na resetModules alles vers halen.
  vi.resetModules();
  vi.doMock('../components/dekking/InstellenPaneel', async (importOriginal) => {
    stand.pogingen += 1;
    if (!stand.ok) throw new Error('chunk weg');
    return importOriginal<typeof import('../components/dekking/InstellenPaneel')>();
  });
  const { act, Component } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { CoverageView } = await import('./CoverageView');
  class Grens extends Component<{ children: ReactNode }, { fout: boolean }> {
    state = { fout: false };
    static getDerivedStateFromError() { return { fout: true }; }
    componentDidCatch() { /* stil */ }
    render() { return this.state.fout ? <p data-testid="schermfout">scherm weg</p> : this.props.children; }
  }

  const c = document.createElement('div');
  document.body.appendChild(c);
  const root = createRoot(c);
  opruimers.push(async () => { await act(async () => { root.unmount(); }); c.remove(); });
  await act(async () => { root.render(<Grens><CoverageView /></Grens>); });

  const tik = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
  /** Wacht tot de bewering klopt; de stille herkansing van het vangnet duurt 0,8 s. */
  const tot = (bewering: () => void) => vi.waitFor(async () => { await tik(); bewering(); }, { timeout: 8_000, interval: 20 });
  const knop = (re: RegExp) => [...c.querySelectorAll('button')].find((b) => re.test(b.textContent || ''));
  const klik = async (re: RegExp) => {
    await act(async () => { knop(re)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  };
  const foutkaart = () => [...c.querySelectorAll('[role="alert"]')].find((el) => (el.textContent || '').includes(BOODSCHAP)) ?? null;
  const beeld = () => ({
    skelet: c.querySelector('[aria-busy="true"]') !== null,
    foutkaart: foutkaart() !== null,
    naamvelden: [...c.querySelectorAll<HTMLInputElement>('input[placeholder="Naam dag-type"]')].map((i) => i.value),
    schermWeg: c.querySelector('[data-testid="schermfout"]') !== null,
    restVanHetScherm: c.querySelector('button[aria-label="Volgende maand"]') !== null,
  });

  // Het scherm probeerde het paneel al op te halen bij het openen (stil).
  await tot(() => expect(stand.pogingen).toBe(1));
  return { c, herlaad, gewist, toasts, tik, tot, knop, klik, foutkaart, beeld };
}

describe('CoverageView, de chunk van het paneel Instellen komt niet binnen', () => {
  it('zonder bereik: een foutkaart op de plaats van het paneel, geen herlaad, en "Opnieuw proberen" of een nieuwe opening doet een verse poging', async () => {
    const s = await open({ online: false });

    await s.klik(/Instellen/i);
    // Eerst het skelet: de klik probeert het opnieuw, met één stille herkansing.
    expect(s.beeld()).toMatchObject({ skelet: true, foutkaart: false, schermWeg: false });
    await s.tot(() => expect(s.beeld().foutkaart).toBe(true));
    expect(stand.pogingen).toBe(3);
    expect(s.foutkaart()!.textContent).toContain(`${BOODSCHAP} ${OFFLINE_ZIN}`);
    // Het scherm staat er nog en er is niets herladen of weggegooid.
    expect(s.beeld()).toMatchObject({ skelet: false, naamvelden: [], schermWeg: false, restVanHetScherm: true });
    expect(s.knop(/Instellen/i)!.getAttribute('aria-pressed')).toBe('true');
    expect(s.herlaad).not.toHaveBeenCalled();
    expect(s.gewist).toEqual([]);
    expect(sessionStorage.getItem(VLAG)).toBeNull();
    // Zonder bereik is de ene herlaad niet verbruikt: die blijft voor later.
    expect(sessionStorage.getItem(PANEEL_HERLADEN)).toBeNull();
    expect(s.toasts).toEqual([]);

    // Opnieuw proberen terwijl het nog niet lukt: een verse poging (met haar
    // herkansing), en de foutkaart blijft.
    await s.klik(/Opnieuw proberen/);
    await s.tot(() => expect(stand.pogingen).toBe(5));
    await s.tik(50);
    expect(s.beeld()).toMatchObject({ foutkaart: true, naamvelden: [], schermWeg: false });
    expect(s.herlaad).not.toHaveBeenCalled();

    // Sluiten en opnieuw openen zodra de chunk wel te halen is: het paneel.
    await s.klik(/Instellen/i);
    expect(s.beeld()).toMatchObject({ foutkaart: false, skelet: false });
    stand.ok = true;
    await s.klik(/Instellen/i);
    await s.tot(() => expect(s.beeld().naamvelden).toEqual(['schooldag', 'zaterdag']));
    expect(s.beeld()).toMatchObject({ foutkaart: false, skelet: false, schermWeg: false });
    expect(stand.pogingen).toBe(6);
  });

  it('met bereik: het vangnet van de luie schermen, de shell-cache weg en herladen, het skelet blijft staan', async () => {
    const s = await open({ online: true });

    await s.klik(/Instellen/i);
    await s.tot(() => expect(s.herlaad).toHaveBeenCalledTimes(1));
    expect(stand.pogingen).toBe(3);
    // Alleen de shell-cache van de app, niet die van de ritbladen.
    expect(s.gewist).toEqual(['vhb-portaal-abc123']);
    expect(sessionStorage.getItem(VLAG)).toBe('1');
    // Het scherm onthoudt dat er voor dit paneel al herladen is.
    expect(sessionStorage.getItem(PANEEL_HERLADEN)).toBe('1');
    // De herlaad is onderweg: geen foutkaart en geen leeg scherm ertussen.
    await s.tik(50);
    expect(s.beeld()).toMatchObject({ skelet: true, foutkaart: false, schermWeg: false, restVanHetScherm: true });
    expect(s.toasts).toEqual([]);
  });

  it('met bereik en al eens herladen: de foutkaart, geen tweede herlaad, ook niet bij "Opnieuw proberen"; komt het paneel binnen, dan is de rem weg', async () => {
    // De stand ná de ene herlaad: het scherm zelf laadde weer en wiste daarmee
    // de vlag van het vangnet, de chunk van het paneel blijft weg.
    const s = await open({ online: true, alHerladen: true });

    await s.klik(/Instellen/i);
    await s.tot(() => expect(s.beeld().foutkaart).toBe(true));
    expect(stand.pogingen).toBe(3);
    expect(s.foutkaart()!.textContent).toContain(BOODSCHAP);
    expect(s.foutkaart()!.textContent).not.toContain(OFFLINE_ZIN);
    expect(s.herlaad).not.toHaveBeenCalled();
    expect(s.gewist).toEqual([]);
    expect(sessionStorage.getItem(VLAG)).toBeNull();
    expect(s.toasts).toEqual([]);
    expect(s.beeld()).toMatchObject({ skelet: false, schermWeg: false, restVanHetScherm: true });

    // Nog eens proberen terwijl de chunk wegblijft: nog altijd geen herlaad.
    await s.klik(/Opnieuw proberen/);
    await s.tot(() => expect(stand.pogingen).toBe(5));
    await s.tik(50);
    expect(s.beeld()).toMatchObject({ foutkaart: true, schermWeg: false });
    expect(s.herlaad).not.toHaveBeenCalled();
    expect(s.gewist).toEqual([]);

    // De chunk is er weer: het paneel, en de rem is weg voor een volgende keer.
    stand.ok = true;
    await s.klik(/Opnieuw proberen/);
    await s.tot(() => expect(s.beeld().naamvelden).toEqual(['schooldag', 'zaterdag']));
    expect(sessionStorage.getItem(PANEEL_HERLADEN)).toBeNull();
    expect(s.herlaad).not.toHaveBeenCalled();
  });

  it('met bereik maar de opslag weigert: geen rem mogelijk, dus geen herlaad en wel de foutkaart', async () => {
    const s = await open({ online: true });
    const echtZetten = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, sleutel: string, waarde: string) {
      if (sleutel === PANEEL_HERLADEN) throw new Error('opslag geblokkeerd');
      echtZetten.call(this, sleutel, waarde);
    });

    await s.klik(/Instellen/i);
    await s.tot(() => expect(s.beeld().foutkaart).toBe(true));
    expect(s.herlaad).not.toHaveBeenCalled();
    expect(s.gewist).toEqual([]);
    expect(sessionStorage.getItem(VLAG)).toBeNull();
    expect(s.beeld()).toMatchObject({ skelet: false, schermWeg: false, restVanHetScherm: true });
  });

  it('met bereik maar de vlag van het vangnet staat al: de melding over de oudere versie en de foutkaart, het scherm blijft; daarna herstelt "Opnieuw proberen"', async () => {
    const s = await open({ online: true, vlag: true });

    await s.klik(/Instellen/i);
    await s.tot(() => expect(s.beeld().foutkaart).toBe(true));
    expect(s.toasts).toEqual(['Dit scherm hoort bij een oudere versie van het portaal. Vernieuw om verder te gaan.']);
    // Met bereik zegt de kaart niet dat je offline bent.
    expect(s.foutkaart()!.textContent).toContain(BOODSCHAP);
    expect(s.foutkaart()!.textContent).not.toContain(OFFLINE_ZIN);
    // Niet nog eens herladen (dat zou een lus zijn), en het scherm staat er nog.
    expect(s.herlaad).not.toHaveBeenCalled();
    expect(s.gewist).toEqual([]);
    expect(s.beeld()).toMatchObject({ skelet: false, schermWeg: false, restVanHetScherm: true });

    // De chunk is er weer: Opnieuw proberen toont het paneel en wist de vlag.
    stand.ok = true;
    await s.klik(/Opnieuw proberen/);
    await s.tot(() => expect(s.beeld().naamvelden).toEqual(['schooldag', 'zaterdag']));
    expect(s.beeld()).toMatchObject({ foutkaart: false, skelet: false, schermWeg: false });
    expect(sessionStorage.getItem(VLAG)).toBeNull();
    expect(sessionStorage.getItem(PANEEL_HERLADEN)).toBeNull();
    expect(s.herlaad).not.toHaveBeenCalled();
  });

  it('het venster voor een hele dag komt met dezelfde chunk: zonder bereik zegt een melding dat, en een nieuwe tik opent het zodra het lukt', async () => {
    stand.gaten = [{ date: '2027-01-07', dayType: 'schooldag', expected: 2, covered: 0, missing: ['4101', '4102'] }];
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [], drivers: [], cells: {} })));
    const s = await open({ online: false });
    const venster = () => document.querySelector('[role="dialog"]');

    await s.klik(/Vul alle gaten/);
    await s.tot(() => expect(s.toasts).toEqual(['Dit venster kon niet laden. Probeer het opnieuw.']));
    expect(stand.pogingen).toBe(3);
    expect([venster(), s.herlaad.mock.calls.length]).toEqual([null, 0]);
    expect(s.beeld()).toMatchObject({ foutkaart: false, schermWeg: false, restVanHetScherm: true });

    stand.ok = true;
    await s.klik(/Vul alle gaten/);
    await s.tot(() => expect(venster()?.textContent).toContain('2 openstaande diensten'));
    expect(s.toasts).toHaveLength(1);
  });
});
