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
const IEDEREEN = [ANNA, BERT, CELIA, DIRK, ELS, FRANK, GERDA];

let teller = 0;
const dienst = (wie: User, line: string, startTime: string, endTime: string, date = VANDAAG): Shift =>
  ({ id: `dienst-${++teller}`, driverId: wie.id, line, startTime, endTime, date, busNumber: '', loopnr: '' });
const afwezig = (wie: User, type: LeaveRequest['type'], dag = VANDAAG): LeaveRequest =>
  ({ id: `afwezig-${++teller}`, userId: wie.id, type, startDate: dag, endDate: dag, status: 'approved', createdAt: '2026-12-01T08:00:00.000Z' });

/** Niets verlaat de test: het scherm vraagt alleen de maandplanning op, en die is hier leeg. */
const fetchVal = vi.fn(async (_url: string) => new Response('{"drivers":[],"cells":{}}'));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date('2026-12-21T10:00:00Z'));
  fetchVal.mockClear();
  vi.stubGlobal('fetch', fetchVal);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

type Rol = 'planner' | 'admin';
const teken = async ({ rol = 'planner', users = IEDEREEN, shifts = [], leaveRequests = [] }: { rol?: Rol; users?: User[]; shifts?: Shift[]; leaveRequests?: LeaveRequest[] }) => {
  const onNavigate = vi.fn();
  const gegevens = {
    users, shifts, leaveRequests, swaps: [], diversions: [], diversionsGeladen: true, updates: [],
    planningMatrixRows: [], planningMatrixGeladen: true, planningMatrixHistory: [], activityLog: [], activityLogGeladen: true,
    coverageDays: [], vervaldata: [], pendingDevices: [], dekkingTot: null, isInitialLoad: false,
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
const minuut = async () => { await act(async () => { vi.advanceTimersByTime(60_000); }); };

/** Wat er in een rij staat, van links naar rechts. Een stip tussen twee blokken staat er als "•". */
const lees = (rij: HTMLElement) => {
  const delen = (vak: Element, aantal: number) => { expect(vak.children).toHaveLength(aantal); return [...vak.children]; };
  const [links, midden, rechts] = delen(rij, 3);
  const [naam, blokken] = delen(midden, 2);
  const [etiket, aftelling, ...rest] = rechts.children;
  expect(rest).toEqual([]);
  const belt = links.matches('a');
  // Met een nummer staat er alleen een pictogram. Zonder nummer blijft de kolom leeg staan, zo blijven de namen onder elkaar.
  if (belt) expect([delen(links, 1)[0].tagName, links.textContent]).toEqual(['svg', '']);
  else expect([links.getAttribute('aria-hidden'), links.innerHTML]).toEqual(['true', '']);
  return {
    bel: belt ? [links.getAttribute('aria-label'), links.getAttribute('href'), links.getAttribute('title')] : null,
    naam: naam.textContent,
    blokken: [...blokken.children].map((deel) => (deel.getAttribute('aria-hidden') === 'true' && !deel.textContent ? '•' : deel.textContent)),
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
    expect(within(venster).getByRole('heading', { name: 'Vandaag ingepland' })).toBeTruthy();
    expect(rijen(venster).map(lees)).toEqual([
      { bel: ['Bel Anna Voorbeeld', 'tel:0472123456', '0472 12 34 56'], naam: 'Anna Voorbeeld', blokken: ['08:00–16:30'], dienst: '2101', aftelling: ['nog 5u 30min', OKER] },
      { bel: null, naam: 'Bert Voorbeeld', blokken: ['12:20–20:00'], dienst: '2102', aftelling: ['over 1u 20min', GRIJS] },
    ]);
  });

  it('bellen: elk nummer in de vorm die een telefoon kan draaien, met de leesbare vorm als uitleg', async () => {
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

  it('alleen het pictogram belt: de rest van de rij licht niet op, doet niets en vraagt niets op', async () => {
    const onNavigate = await teken({ shifts: [dienst(ANNA, '2101', '08:00', '16:30'), dienst(BERT, '2102', '08:00', '16:30')] });
    const verzoeken = fetchVal.mock.calls.length;
    const venster = await open('Vandaag ingepland');
    const [anna, bert] = rijen(venster);
    const delen = (rij: HTMLElement) => [rij, ...rij.querySelectorAll<HTMLElement>('*')];
    const bedienbaar = (rij: HTMLElement) => delen(rij).filter((deel) => deel.matches('a, button, input, [role=button], [role=link], [tabindex]'));
    expect(bedienbaar(anna)).toEqual([within(anna).getByRole('link', { name: 'Bel Anna Voorbeeld' })]);
    expect(bedienbaar(bert)).toEqual([]);
    expect([anna, bert].filter((rij) => rij.className.includes('hover:'))).toEqual([]);
    // jsdom kan niet echt naar een ander adres gaan of een venster openen, en meldt elke poging hier.
    const poging = vi.fn();
    jsdom.virtualConsole.on('jsdomError', poging);
    for (const plek of [...delen(anna), ...delen(bert)]) {
      if (!plek.closest('a')) await act(async () => { fireEvent.click(plek); });
    }
    jsdom.virtualConsole.off('jsdomError', poging);
    expect(poging).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(fetchVal.mock.calls).toHaveLength(verzoeken);
    expect(rijen(screen.getByRole('dialog')).map((rij) => lees(rij).naam)).toEqual(['Anna Voorbeeld', 'Bert Voorbeeld']);
  });

  it('één, twee of drie dienstblokken: een stip ertussen, nooit ervoor of erna', async () => {
    await teken({
      shifts: [
        dienst(ANNA, '2101', '08:00', '16:30'),
        dienst(BERT, '2102', '15:00', '18:10'), dienst(BERT, '2102', '06:05', '09:00'),
        dienst(CELIA, '2103', '05:30', '08:15'), dienst(CELIA, '2103', '10:45', '13:00'), dienst(CELIA, '2103', '16:20', '19:40'),
        // Een dienst waarvan de uren niet ingevuld zijn.
        dienst(DIRK, '2104', '', ''),
      ],
    });
    expect(rijen(await open('Vandaag ingepland')).map((rij) => lees(rij).blokken)).toEqual([
      ['08:00–16:30'],
      ['06:05–09:00', '•', '15:00–18:10'],
      ['05:30–08:15', '•', '10:45–13:00', '•', '16:20–19:40'],
      [],
    ]);
  });

  it('elke stand van de aftelling heeft haar tekst en haar kleur', async () => {
    await teken({
      shifts: [
        dienst(ANNA, '2101', '08:00', '16:30'), dienst(BERT, '2102', '12:20', '20:00'), dienst(CELIA, '2103', '05:00', '10:59'),
        dienst(DIRK, '2104', '08:00', '16:30'), dienst(ELS, '2105', '08:00', '16:30'), dienst(FRANK, '2106', '08:00', '16:30'),
        dienst(GERDA, '2107', 'vroeg', 'laat'),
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
      // Uren die niet te lezen zijn: liever niets dan een verzonnen aftelling.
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

  it('het dienstnummer in een neutraal etiket: twee nummers samen, en een stip als er geen is', async () => {
    await teken({
      shifts: [dienst(ANNA, '', '08:00', '16:30'), dienst(BERT, '2102', '06:05', '09:00'), dienst(BERT, '2515', '15:00', '18:10'), dienst(CELIA, '2103', '08:00', '16:30')],
    });
    const etiketten = rijen(await open('Vandaag ingepland')).map((rij) => rij.lastElementChild!.firstElementChild!.outerHTML);
    // Zoals de bouwsteen zelf ze tekent: zo ligt het uitzicht vast zonder klassen over te schrijven.
    const { container } = render(<><ServiceChip serviceNumber="•" /><ServiceChip serviceNumber="2102 / 2515" /><ServiceChip serviceNumber="2103" /></>);
    expect(etiketten).toEqual([...container.children].map((etiket) => etiket.outerHTML));
  });

  it('een drukke dag: iedereen staat erin, op volgorde van dienstnummer', async () => {
    const velen = Array.from({ length: 60 }, (_, i) => chauffeur(`v${i}`, `Chauffeur ${i}`));
    await teken({ users: velen, shifts: velen.map((wie, i) => dienst(wie, String(2100 + i), '08:00', '16:30')).reverse() });
    expect(rijen(await open('Vandaag ingepland')).map((rij) => lees(rij).naam)).toEqual(velen.map(({ name }) => name));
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
    expect(rijen(venster).map(lees)).toEqual([
      { bel: ['Bel Anna Voorbeeld', 'tel:0472123456', '0472 12 34 56'], naam: 'Anna Voorbeeld', blokken: ['08:00–16:30'], dienst: '2201', aftelling: null },
      { bel: null, naam: 'Bert Voorbeeld', blokken: ['05:00–10:00'], dienst: '2202', aftelling: ['ziek', 'text-rose-700'] },
      { bel: ['Bel Celia Voorbeeld', 'tel:+32472123456', '0472 12 34 56'], naam: 'Celia Voorbeeld', blokken: ['12:00–20:00'], dienst: '2203', aftelling: null },
    ]);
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
    expect(within(venster).getByRole('heading', { name: 'Chauffeurs actief' })).toBeTruthy();
    expect(rijen(venster).map(lees)).toEqual([
      { bel: ['Bel Anna Voorbeeld', 'tel:0472123456', '0472 12 34 56'], naam: 'Anna Voorbeeld', blokken: ['08:00–16:30'], dienst: '2101', aftelling: ['nog 5u 30min', OKER] },
      { bel: ['Bel Dirk Voorbeeld', 'tel:091234567', '09 123 45 67'], naam: 'Dirk Voorbeeld', blokken: ['10:45–13:00'], dienst: '2104', aftelling: ['nog 2u', OKER] },
    ]);
  });

  it('een nachtdienst van gisteren staat er met haar eigen uren', async () => {
    vi.setSystemTime(new Date('2026-12-21T00:30:00Z'));
    await teken({ shifts: [dienst(BERT, '2190', '22:10', '26:16', '2026-12-20')] });
    expect(rijen(await open('Chauffeurs actief')).map(lees)).toEqual([
      { bel: null, naam: 'Bert Voorbeeld', blokken: ['22:10–26:16'], dienst: '2190', aftelling: ['nog 46min', OKER] },
    ]);
  });

  it('wie klaar is, verdwijnt uit het open venster, en de focus blijft bij dezelfde chauffeur', async () => {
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

  it('dezelfde dienst geeft in beide vensters dezelfde rij', async () => {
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

  it('niemand aan het rijden: een zin en geen lijst, ook als er straks nog diensten zijn', async () => {
    await teken({ shifts: [dienst(ANNA, '2101', '12:00', '16:30')] });
    const venster = await open('Chauffeurs actief');
    expect(within(venster).getByText('Niemand aan het rijden op dit moment.')).toBeTruthy();
    expect(within(venster).queryByRole('list')).toBeNull();
  });
});
