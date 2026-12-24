import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AppDataProvider } from '../app/AppDataContext';
import type { AppData } from '../app/useAppData';
import { ServiceChip } from '../components/ServiceChip';
import type { LeaveRequest, Shift, User } from '../types';
import { PlannerDashboardWidgets } from './PlannerDashboardWidgets';

/**
 * De vensters achter de tegels "Vandaag ingepland" en "Chauffeurs actief" op het dashboard van
 * planner en beheerder. Per chauffeur staat er een rij: het belpictogram, de naam met de
 * dienstblokken, en rechts het dienstnummer met de aftelling. Alles loopt via het echte scherm,
 * met een vaste klok (maandag 21 december 2026, 11 uur, tenzij een test zelf een uur zet) en
 * verzonnen gegevens.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
/** De nagebootste browser van de test, vitest zet hem klaar. */
declare const jsdom: { virtualConsole: Record<'on' | 'off', (soort: 'jsdomError', luisteraar: () => void) => void> };

const VANDAAG = '2026-12-21';
const MORGEN = '2026-12-22';
const chauffeur = (id: string, name: string, phone?: string): User => ({ id, name, phone, role: 'chauffeur', employeeId: id, isActive: true });
const ANNA = chauffeur('c1', 'Anna Voorbeeld', '0472123456');
const BERT = chauffeur('c2', 'Bert Voorbeeld');
const CELIA = chauffeur('c3', 'Celia Voorbeeld', '+32 (0)472 12 34 56');
const DIRK = chauffeur('c4', 'Dirk Voorbeeld', '09 123 45 67');
const ELS = chauffeur('c5', 'Els Voorbeeld');
const FRANK = chauffeur('c6', 'Frank Voorbeeld');
const GERDA = chauffeur('c7', 'Gerda Voorbeeld');
const HUGO = chauffeur('c8', 'Hugo Voorbeeld');
const IEDEREEN = [ANNA, BERT, CELIA, DIRK, ELS, FRANK, GERDA, HUGO];

let teller = 0;
const dienst = (wie: User, line: string, startTime: string, endTime: string, date = VANDAAG): Shift =>
  ({ id: `dienst-${++teller}`, driverId: wie.id, line, startTime, endTime, date, busNumber: '', loopnr: '' });
const afwezig = (wie: User, type: LeaveRequest['type'], dag = VANDAAG): LeaveRequest =>
  ({ id: `afwezig-${++teller}`, userId: wie.id, type, startDate: dag, endDate: dag, status: 'approved', createdAt: '2026-12-01T08:00:00.000Z' });

/** Niets verlaat de test: het scherm vraagt alleen de maandplanning op, en die is hier leeg. */
const fetchVal = vi.fn(async (_url: string) => new Response('{"drivers":[],"cells":{}}'));
/** Staat in de plaats van alles waarmee het scherm de gegevens opnieuw kan laten ophalen. */
const herlaad = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date('2026-12-21T10:00:00Z'));
  fetchVal.mockClear();
  herlaad.mockClear();
  vi.stubGlobal('fetch', fetchVal);
  // Met "minder beweging" staat het cijfer op een tegel er meteen, zonder eerst op te tellen op de echte klok.
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => {
  const verzoeken = fetchVal.mock.calls.map(([url]) => url);
  const herladen = herlaad.mock.calls.length;
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  // In geen enkele test haalt kijken in een venster iets op, op de maandplanning van het scherm zelf na.
  expect(herladen).toBe(0);
  expect(verzoeken.filter((url) => !url.startsWith('/api/month-planning?'))).toEqual([]);
});

type Rol = 'planner' | 'admin';
const teken = async ({ rol = 'planner', users = IEDEREEN, shifts = [], leaveRequests = [] }: { rol?: Rol; users?: User[]; shifts?: Shift[]; leaveRequests?: LeaveRequest[] }) => {
  const onNavigate = vi.fn();
  const gegevens = {
    users, shifts, leaveRequests, swaps: [], diversions: [], diversionsGeladen: true, updates: [],
    planningMatrixRows: [], planningMatrixGeladen: true, planningMatrixHistory: [], activityLog: [], activityLogGeladen: true,
    coverageDays: [], vervaldata: [], pendingDevices: [], dekkingTot: null, isInitialLoad: false,
    fetchPlanning: herlaad, fetchSwaps: herlaad, refreshCoverageGaps: herlaad,
  } as unknown as AppData;
  const kijker: User = { id: 'kijker', name: 'Test Kijker', role: rol, employeeId: 'kijker', isActive: true };
  render(<AppDataProvider value={gegevens}><PlannerDashboardWidgets currentUser={kijker} onNavigate={onNavigate} /></AppDataProvider>);
  await act(async () => {});
  return onNavigate;
};
const tik = async (naam: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${naam}`) })); }); };
/** Opent het venster achter een tegel. */
const open = async (tegel: string) => { await tik(tegel); return screen.getByRole('dialog'); };
const rijen = (venster: HTMLElement) => within(within(venster).getByRole('list')).getAllByRole('listitem');
/** Wat er rond de lijst staat: de regel boven de titel, de titel, en wat er verder nog zou staan. */
const tekst = (venster: HTMLElement) => {
  const titel = within(venster).getByRole('heading');
  const boven = titel.previousElementSibling!.textContent!;
  return [boven, titel.textContent, venster.textContent!.replace(boven, '').replace(titel.textContent!, '').replace(within(venster).getByRole('list').textContent!, '')];
};
/** Het cijfer op een tegel. */
const cijfer = (tegel: string) => /^\d+/.exec(screen.getByRole('button', { name: new RegExp(`^${tegel}`) }).textContent!.replace(tegel, ''))?.[0];
const minuut = async () => { await act(async () => { vi.advanceTimersByTime(60_000); }); };

/** Wat er in een rij staat, van links naar rechts. Een getekende stip tussen twee blokken staat er als "(stip)". */
const lees = (rij: HTMLElement) => {
  const delen = (vak: Element, aantal: number) => { expect(vak.children).toHaveLength(aantal); return [...vak.children]; };
  const [links, midden, rechts] = delen(rij, 3);
  const [naam, blokken] = delen(midden, 2);
  const [etiket, aftelling, ...rest] = rechts.children;
  expect(rest).toEqual([]);
  // Wat er te lezen valt, staat in die vakken. Er staat geen verdwaald teken naast.
  expect(rij.textContent).toBe([naam, ...blokken.children, ...rechts.children].map((deel) => deel.textContent).join(''));
  const belt = links.matches('a');
  // Met een nummer staat er alleen een pictogram. Zonder nummer staat er een lege kolom.
  if (belt) expect([delen(links, 1)[0].matches('svg.lucide-phone'), links.textContent]).toEqual([true, '']);
  else expect([links.getAttribute('aria-hidden'), links.innerHTML]).toEqual(['true', '']);
  // Alles staat er op elk scherm, telefoon of computer, en niets weigert een tik.
  const klassen = [rij, ...rij.querySelectorAll('*')].flatMap((deel) => [...deel.classList]);
  expect(klassen.filter((klasse) => /(^|:)(hidden|invisible|sr-only|pointer-events-none)$/.test(klasse))).toEqual([]);
  // Alleen de belknop draagt een naam en een uitleg. De rest leest een schermlezer gewoon voor.
  const leiding = (deel: Element) => deel.getAttributeNames().filter((naam) => /^(aria-|role$|title$|tabindex$|target$)/.test(naam)).sort();
  expect(leiding(links)).toEqual(belt ? ['aria-label', 'title'] : ['aria-hidden']);
  expect([rij, midden, naam, blokken, rechts, ...(aftelling ? [aftelling] : [])].flatMap(leiding)).toEqual([]);
  return {
    bel: belt ? [links.getAttribute('aria-label'), links.getAttribute('href'), links.getAttribute('title')] : null,
    naam: naam.textContent,
    blokken: [...blokken.children].map((deel) => (deel.getAttribute('aria-hidden') === 'true' && !deel.textContent ? '(stip)' : deel.textContent)),
    dienst: etiket.textContent,
    aftelling: aftelling ? [aftelling.textContent, ...[...aftelling.classList].filter((klasse) => /^text-\w+-\d+$/.test(klasse))] : null,
  };
};

const OKER = 'text-oker-700';
const GRIJS = 'text-slate-500';

describe('Dashboard van de staf, venster "Vandaag ingepland"', () => {
  it.each(['planner', 'admin'] as const)('voor een %s: bellen, naam, uren, dienstnummer en aftelling', async (rol) => {
    await teken({ rol, shifts: [dienst(BERT, '2102', '12:20', '20:00'), dienst(ANNA, '2101', '08:00', '16:30')] });
    const venster = await open('Vandaag ingepland');
    expect(tekst(venster)).toEqual(['vandaag (ma 21 dec) · 2 chauffeurs', 'Vandaag ingepland', '']);
    expect(rijen(venster).map(lees)).toEqual([
      { bel: ['Bel Anna Voorbeeld', 'tel:0472123456', '0472 12 34 56'], naam: 'Anna Voorbeeld', blokken: ['08:00–16:30'], dienst: '2101', aftelling: ['nog 5u 30min', OKER] },
      { bel: null, naam: 'Bert Voorbeeld', blokken: ['12:20–20:00'], dienst: '2102', aftelling: ['over 1u 20min', GRIJS] },
    ]);
  });

  it('bellen: spaties en de nul tussen haakjes vallen weg, een landcode blijft, en de uitleg toont de leesbare vorm', async () => {
    await teken({ shifts: [dienst(ANNA, '2101', '08:00', '16:30'), dienst(CELIA, '2102', '08:00', '16:30'), dienst(DIRK, '2103', '08:00', '16:30'), dienst(ELS, '2104', '08:00', '16:30')] });
    const venster = await open('Vandaag ingepland');
    expect(rijen(venster).map((rij) => lees(rij).bel)).toEqual([
      ['Bel Anna Voorbeeld', 'tel:0472123456', '0472 12 34 56'],
      ['Bel Celia Voorbeeld', 'tel:+32472123456', '0472 12 34 56'],
      ['Bel Dirk Voorbeeld', 'tel:091234567', '09 123 45 67'],
      null,
    ]);
    expect(within(venster).getAllByRole('link')).toHaveLength(3);
  });

  it('drie chauffeurs met dezelfde naam op dezelfde dienst: elk een eigen rij, met het eigen nummer of zonder belknop', async () => {
    const fout = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const drie = ['0470112233', undefined, '0470445566'].map((nummer, i) => chauffeur(`n${i}`, 'Sam <b>Voorbeeld</b>', nummer));
    await teken({ users: drie, shifts: drie.map((wie) => dienst(wie, '2101', '08:00', '16:30')) });
    expect(rijen(await open('Vandaag ingepland')).map((rij) => [lees(rij).naam, lees(rij).bel?.[1]])).toEqual([
      ['Sam <b>Voorbeeld</b>', 'tel:0470112233'], ['Sam <b>Voorbeeld</b>', undefined], ['Sam <b>Voorbeeld</b>', 'tel:0470445566'],
    ]);
    // React klaagt als twee rijen dezelfde sleutel krijgen.
    expect(fout).not.toHaveBeenCalled();
  });

  it('alleen het pictogram belt: de rest van de rij licht niet op, doet niets en vraagt niets op', async () => {
    const onNavigate = await teken({ shifts: [dienst(ANNA, '2101', '08:00', '16:30'), dienst(BERT, '2102', '08:00', '16:30')] });
    const verzoeken = fetchVal.mock.calls.length;
    const venster = await open('Vandaag ingepland');
    const [anna, bert] = rijen(venster);
    const delen = (rij: HTMLElement) => [rij, ...rij.querySelectorAll<HTMLElement>('*')];
    const bedienbaar = (rij: HTMLElement) => delen(rij).filter((deel) => deel.matches('a, button, input, [role=button], [role=link], [tabindex]'));
    expect(bedienbaar(anna)).toEqual([within(anna).getByRole('link', { name: 'Bel Anna Voorbeeld' })]);
    expect(bedienbaar(bert)).toEqual([]);
    const buiten = [...delen(anna), ...delen(bert)].filter((deel) => !deel.closest('a'));
    expect(buiten.filter((deel) => /hover:|active:|cursor-|ios-pressable/.test(deel.getAttribute('class') ?? ''))).toEqual([]);
    // Ook niet langs een onzichtbaar vlak van de belknop dat over de rij ligt.
    expect(within(anna).getByRole('link').className).not.toMatch(/(before|after):/);
    // jsdom kan niet echt naar een ander adres gaan of een venster openen, en meldt elke poging hier, een tel later.
    const poging = vi.fn();
    jsdom.virtualConsole.on('jsdomError', poging);
    const klik = async (plek: Element) => { await act(async () => { fireEvent.click(plek); fireEvent.doubleClick(plek); vi.advanceTimersByTime(10); }); };
    for (const plek of buiten) await klik(plek);
    expect(poging).not.toHaveBeenCalled();
    await klik(anna.querySelector('a svg')!);
    expect(poging).toHaveBeenCalledTimes(1);
    jsdom.virtualConsole.off('jsdomError', poging);
    expect(onNavigate).not.toHaveBeenCalled();
    expect(fetchVal.mock.calls).toHaveLength(verzoeken);
    expect(rijen(screen.getByRole('dialog')).map((rij) => lees(rij).naam)).toEqual(['Anna Voorbeeld', 'Bert Voorbeeld']);
  });

  it('één tot vier dienstblokken, op volgorde van hun uren: een stip ertussen, nooit ervoor of erna', async () => {
    await teken({
      shifts: [
        dienst(ANNA, '2101', '08:00', '16:30'),
        dienst(BERT, '2102', '15:00', '18:10'), dienst(BERT, '2102', '6:05', '9:00'),
        dienst(CELIA, '2103', '05:30', '08:15'), dienst(CELIA, '2103', '10:45', '13:00'), dienst(CELIA, '2103', '16:20', '19:40'), dienst(CELIA, '2103', '20:00', '21:00'),
        // Uren die niet of maar half ingevuld zijn, geven geen blok.
        dienst(DIRK, '2104', '', ''), dienst(DIRK, '2104', '08:00', ''),
      ],
    });
    expect(rijen(await open('Vandaag ingepland')).map((rij) => lees(rij).blokken)).toEqual([
      ['08:00–16:30'],
      ['6:05–9:00', '(stip)', '15:00–18:10'],
      ['05:30–08:15', '(stip)', '10:45–13:00', '(stip)', '16:20–19:40', '(stip)', '20:00–21:00'],
      [],
    ]);
    // De tegel telt chauffeurs, geen blokken.
    expect(cijfer('Vandaag ingepland')).toBe('4');
  });

  it('een gesplitste dienst: het dienstnummer één keer, en de aftelling volgt het blok dat loopt of het eerstvolgende', async () => {
    await teken({
      shifts: [
        dienst(ANNA, '2101', '08:00', '12:00'), dienst(ANNA, '2101', '14:00', '16:30'),
        dienst(BERT, '2102', '06:05', '09:00'), dienst(BERT, '2102', '15:00', '18:10'),
        dienst(CELIA, '2103', '12:20', '14:00'), dienst(CELIA, '2103', '16:00', '20:00'),
        // Eén leesbaar blok volstaat om te weten dat het voorbij is.
        dienst(DIRK, '2104', '04:30', '07:00'), dienst(DIRK, '2104', '08:00', 'laat'),
        // Blokken die elkaar overlappen: wat het laatst eindigt, telt.
        dienst(ELS, '2105', '08:00', '12:00'), dienst(ELS, '2105', '08:30', '14:00'), dienst(ELS, '2105', '09:00', '13:00'),
      ],
    });
    expect(rijen(await open('Vandaag ingepland')).map((rij) => [lees(rij).dienst, lees(rij).aftelling])).toEqual([
      ['2101', ['nog 1u', OKER]],
      ['2102', ['over 4u', GRIJS]],
      ['2103', ['over 1u 20min', GRIJS]],
      ['2104', ['afgelopen', GRIJS]],
      ['2105', ['nog 3u', OKER]],
    ]);
  });

  it('alleen een goedgekeurde afwezigheid op die dag telt, en ziekte gaat voor verlof', async () => {
    const langVerlof = (wie: User): LeaveRequest => ({ ...afwezig(wie, 'betaald_verlof'), startDate: '2026-12-14', endDate: '2026-12-27' });
    await teken({
      shifts: [ANNA, BERT, CELIA, DIRK, ELS].map((wie, i) => dienst(wie, String(2101 + i), '08:00', '16:30')),
      leaveRequests: [
        { ...langVerlof(ANNA), status: 'pending' }, { ...langVerlof(BERT), status: 'rejected' },
        afwezig(ANNA, 'ziekte', '2026-12-20'), afwezig(BERT, 'betaald_verlof', MORGEN),
        // In welke volgorde ze binnenkwamen, maakt niet uit.
        langVerlof(CELIA), afwezig(CELIA, 'ziekte'), afwezig(DIRK, 'ziekte'), langVerlof(DIRK),
        langVerlof(ELS),
      ],
    });
    expect(rijen(await open('Vandaag ingepland')).map((rij) => lees(rij).aftelling?.[0])).toEqual(['nog 5u 30min', 'nog 5u 30min', 'ziek', 'ziek', 'verlof']);
  });

  it('wie geen account meer heeft, staat er als onbekend, zonder belknop. Wie gepauzeerd is, houdt naam en belknop', async () => {
    await teken({ users: [{ ...ANNA, isActive: false }], shifts: [dienst(ANNA, '2101', '08:00', '16:30'), dienst(BERT, '2102', '08:00', '16:30')] });
    expect(rijen(await open('Vandaag ingepland')).map((rij) => [lees(rij).naam, lees(rij).bel?.[0]])).toEqual([['Anna Voorbeeld', 'Bel Anna Voorbeeld'], ['Onbekend', undefined]]);
  });

  it('elke stand van de aftelling heeft haar tekst en haar kleur', async () => {
    await teken({
      shifts: [
        dienst(ANNA, '2101', '08:00', '16:30'), dienst(BERT, '2102', '12:20', '20:00'), dienst(CELIA, '2103', '05:00', '10:59'),
        dienst(DIRK, '2104', '08:00', '16:30'), dienst(ELS, '2105', '08:00', '16:30'), dienst(FRANK, '2106', '08:00', '16:30'),
        dienst(GERDA, '2107', 'vroeg', 'laat'), dienst(HUGO, '2108', '04:00', '50:00'),
      ],
      leaveRequests: [afwezig(DIRK, 'ziekte'), afwezig(ELS, 'betaald_verlof'), afwezig(FRANK, 'klein_verlet')],
    });
    expect(rijen(await open('Vandaag ingepland')).map((rij) => lees(rij).aftelling)).toEqual([
      ['nog 5u 30min', OKER],
      ['over 1u 20min', GRIJS],
      ['afgelopen', GRIJS],
      ['ziek', 'text-rose-700'],
      ['verlof', 'text-emerald-700'],
      ['klein verlet', 'text-blue-700'],
      // Uren die niet te lezen zijn, ook al is het er maar één: liever niets dan een verzonnen aftelling.
      null,
      null,
    ]);
  });

  it('de aftelling in een open venster loopt mee met de klok van het dashboard', async () => {
    await teken({ shifts: [dienst(ANNA, '2101', '08:00', '11:02'), dienst(BERT, '2102', '11:01', '20:00')] });
    const venster = await open('Vandaag ingepland');
    const stand = () => rijen(venster).map((rij) => lees(rij).aftelling);
    expect(stand()).toEqual([['nog 2min', OKER], ['over 1min', GRIJS]]);
    await minuut();
    expect(stand()).toEqual([['nog 1min', OKER], ['nog 8u 59min', OKER]]);
    await minuut();
    expect(stand()).toEqual([['afgelopen', GRIJS], ['nog 8u 58min', OKER]]);
  });

  it('het dienstnummer in het gewone etiket: twee nummers samen, en een stip als er geen is', async () => {
    await teken({
      shifts: [dienst(ANNA, '', '08:00', '16:30'), dienst(BERT, '2102', '06:05', '09:00'), dienst(BERT, '2515', '15:00', '18:10'), dienst(CELIA, '2102', '08:00', '16:30')],
    });
    const etiketten = rijen(await open('Vandaag ingepland')).map((rij) => rij.lastElementChild!.firstElementChild!.outerHTML);
    // Zoals de bouwsteen zelf ze tekent, zonder klassen over te schrijven.
    const { container } = render(<><ServiceChip serviceNumber="•" /><ServiceChip serviceNumber="2102" /><ServiceChip serviceNumber="2102 / 2515" /></>);
    expect(etiketten).toEqual([...container.children].map((etiket) => etiket.outerHTML));
  });

  it('een drukke dag: iedereen staat erin, op volgorde van dienstnummer, 98 voor 100', async () => {
    const velen = Array.from({ length: 60 }, (_, i) => chauffeur(`v${i}`, `Chauffeur ${i}`));
    // Wie twee diensten heeft, staat op de plaats van de eerste.
    const diensten = [...velen.map((wie, i) => dienst(wie, String(95 + i), '08:00', '16:30')), dienst(velen[3], '300', '17:00', '18:00')];
    await teken({ users: velen, shifts: [...diensten.slice(30), ...diensten.slice(0, 30)] });
    const venster = await open('Vandaag ingepland');
    expect(rijen(venster).map((rij) => lees(rij).naam)).toEqual(velen.map(({ name }) => name));
    // Zonder dit vak werd een lange lijst op een iPhone afgeknipt.
    expect(within(venster).getByRole('list').parentElement!.classList).toContain('overflow-y-auto');
  });

  it('morgen: geen aftelling, wel wie dan afwezig is', async () => {
    await teken({
      shifts: [
        dienst(ANNA, '2101', '08:00', '16:30'),
        dienst(ANNA, '2201', '08:00', '16:30', MORGEN), dienst(BERT, '2202', '05:00', '10:00', MORGEN), dienst(CELIA, '2203', '12:00', '20:00', MORGEN),
      ],
      leaveRequests: [afwezig(BERT, 'ziekte', MORGEN), afwezig(ANNA, 'betaald_verlof')],
    });
    await tik('Morgen$');
    const venster = await open('Morgen ingepland');
    expect(within(venster).getByText('di 22 dec · 3 chauffeurs')).toBeTruthy();
    expect(rijen(venster).map(lees)).toEqual([
      { bel: ['Bel Anna Voorbeeld', 'tel:0472123456', '0472 12 34 56'], naam: 'Anna Voorbeeld', blokken: ['08:00–16:30'], dienst: '2201', aftelling: null },
      { bel: null, naam: 'Bert Voorbeeld', blokken: ['05:00–10:00'], dienst: '2202', aftelling: ['ziek', 'text-rose-700'] },
      { bel: ['Bel Celia Voorbeeld', 'tel:+32472123456', '0472 12 34 56'], naam: 'Celia Voorbeeld', blokken: ['12:00–20:00'], dienst: '2203', aftelling: null },
    ]);
  });

  it('morgen: de tegel met de eerste start opent hetzelfde venster', async () => {
    await teken({ shifts: [dienst(ANNA, '2201', '08:00', '16:30', MORGEN), dienst(BERT, '2202', '05:00', '10:00', MORGEN)] });
    await tik('Morgen$');
    const venster = await open('Eerste start morgen');
    expect(within(venster).getByRole('heading', { name: 'Morgen ingepland' })).toBeTruthy();
    expect(rijen(venster).map((rij) => lees(rij).dienst)).toEqual(['2201', '2202']);
  });

  it('om middernacht toont het open venster de nieuwe dag', async () => {
    vi.setSystemTime(new Date('2026-12-21T22:59:00Z'));
    await teken({ shifts: [dienst(ANNA, '2101', '08:00', '16:30'), dienst(BERT, '2202', '05:00', '10:00', MORGEN)] });
    const venster = await open('Vandaag ingepland');
    const stand = () => rijen(venster).map((rij) => [lees(rij).naam, lees(rij).aftelling]);
    expect(stand()).toEqual([['Anna Voorbeeld', ['afgelopen', GRIJS]]]);
    await minuut();
    expect(stand()).toEqual([['Bert Voorbeeld', ['over 5u', GRIJS]]]);
    expect(within(venster).getByText('vandaag (di 22 dec) · 1 chauffeur')).toBeTruthy();
  });

  it.each([['Vandaag', 'Niemand ingepland vandaag.'], ['Morgen', 'Niemand ingepland morgen.']])('%s niemand ingepland: een zin en geen lijst', async (dag, zin) => {
    await teken({ shifts: [dienst(ANNA, '2101', '08:00', '16:30', '2026-12-24')] });
    await tik(`${dag}$`);
    const venster = await open(`${dag} ingepland`);
    expect(within(venster).getByText(zin)).toBeTruthy();
    expect(within(venster).queryByRole('list')).toBeNull();
  });
});

describe('Dashboard van de staf, venster "Chauffeurs actief"', () => {
  it.each(['planner', 'admin'] as const)('voor een %s: wie nu rijdt, met het blok dat loopt', async (rol) => {
    await teken({
      rol,
      shifts: [
        dienst(ANNA, '2101', '08:00', '16:30'), dienst(BERT, '2102', '12:20', '20:00'), dienst(CELIA, '2103', '05:00', '10:59'),
        dienst(DIRK, '2104', '05:30', '08:15'), dienst(DIRK, '2104', '10:45', '13:00'), dienst(ELS, '2105', '08:00', '16:30'),
      ],
      leaveRequests: [afwezig(ELS, 'ziekte')],
    });
    const venster = await open('Chauffeurs actief');
    expect(tekst(venster)).toEqual(['nu aan het rijden · 2 chauffeurs', 'Chauffeurs actief', '']);
    expect(cijfer('Chauffeurs actief')).toBe('2');
    expect(rijen(venster).map(lees)).toEqual([
      { bel: ['Bel Anna Voorbeeld', 'tel:0472123456', '0472 12 34 56'], naam: 'Anna Voorbeeld', blokken: ['08:00–16:30'], dienst: '2101', aftelling: ['nog 5u 30min', OKER] },
      { bel: ['Bel Dirk Voorbeeld', 'tel:091234567', '09 123 45 67'], naam: 'Dirk Voorbeeld', blokken: ['10:45–13:00'], dienst: '2104', aftelling: ['nog 2u', OKER] },
    ]);
  });

  it('een nachtdienst van gisteren staat er met haar eigen uren, ook van wie pas vandaag ziek is, niet van wie dat gisteren al was', async () => {
    vi.setSystemTime(new Date('2026-12-21T00:30:00Z'));
    const gisteren = '2026-12-20';
    await teken({
      shifts: [dienst(BERT, '2190', '22:10', '26:16', gisteren), dienst(ELS, '2191', '22:10', '26:16', gisteren)],
      leaveRequests: [afwezig(BERT, 'ziekte'), afwezig(ELS, 'ziekte', gisteren)],
    });
    const venster = await open('Chauffeurs actief');
    expect(rijen(venster).map(lees)).toEqual([
      { bel: null, naam: 'Bert Voorbeeld', blokken: ['22:10–26:16'], dienst: '2190', aftelling: ['nog 46min', OKER] },
    ]);
    expect(within(venster).getByText('nu aan het rijden · 1 chauffeur')).toBeTruthy();
  });

  it('wie klaar is, verdwijnt uit het open venster, en de focus op een andere chauffeur blijft staan', async () => {
    await teken({ shifts: [dienst(ANNA, '2101', '08:00', '11:01'), dienst(CELIA, '2102', '08:00', '16:30')] });
    const venster = await open('Chauffeurs actief');
    const namen = () => rijen(venster).map((rij) => lees(rij).naam);
    const knop = within(venster).getByRole('link', { name: 'Bel Celia Voorbeeld' });
    act(() => knop.focus());
    expect(namen()).toEqual(['Anna Voorbeeld', 'Celia Voorbeeld']);
    await minuut();
    expect(namen()).toEqual(['Celia Voorbeeld']);
    expect(document.activeElement).toBe(knop);
  });

  it('niemand aan het rijden: een zin en geen lijst, ook als er straks nog diensten zijn', async () => {
    await teken({ shifts: [dienst(ANNA, '2101', '12:00', '16:30')] });
    const venster = await open('Chauffeurs actief');
    expect(within(venster).getByText('Niemand aan het rijden op dit moment.')).toBeTruthy();
    expect(within(venster).queryByRole('list')).toBeNull();
  });
});

describe('Dashboard van de staf, de twee vensters', () => {
  it.each(['Vandaag ingepland', 'Chauffeurs actief'])('%s: het kruisje sluit het venster, en er gaat geen ander open', async (tegel) => {
    await teken({ shifts: [dienst(ANNA, '2101', '08:00', '16:30')] });
    // Een venster dat gesloten is, schuift nog even weg en neemt dan niets meer aan.
    const openstaand = () => screen.queryAllByRole('dialog', { hidden: true }).filter((venster) => !venster.closest('[inert]'));
    const venster = await open(tegel);
    expect(openstaand()).toHaveLength(1);
    await act(async () => { fireEvent.click(within(venster).getByRole('button', { name: 'Sluiten' })); });
    expect(openstaand()).toHaveLength(0);
  });

  it('een dienst uit één stuk geeft in allebei dezelfde rij', async () => {
    const shifts = [dienst(ANNA, '2101', '08:00', '16:30'), dienst(BERT, '2102', '10:00', '12:00')];
    const beeld = async (tegel: string) => {
      await teken({ shifts });
      const html = rijen(await open(tegel)).map((rij) => rij.outerHTML);
      cleanup();
      return html;
    };
    const actief = await beeld('Chauffeurs actief');
    expect(actief).toHaveLength(2);
    expect(actief).toEqual(await beeld('Vandaag ingepland'));
  });
});
