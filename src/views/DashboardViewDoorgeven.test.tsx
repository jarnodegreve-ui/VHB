import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Diversion, Shift, SwapRequest, User } from '../types';
import { DashboardView } from './DashboardView';

/**
 * De panelen van het chauffeursdashboard staan sinds ronde 31I elk in een eigen onderdeel
 * (src/components/dashboard). Deze proeven gaan door het echte scherm en leggen vast dat elke knop en
 * elke rij nog altijd bij het juiste uitkomt, met de juiste gegevens, en dat elk paneel er alleen staat
 * wanneer het hoort. Vaste klok (maandag 21 december 2026, 11 uur) en verzonnen gegevens.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const IK: User = { id: 'ik', name: 'Test Chauffeur', role: 'chauffeur', employeeId: 'ik', isActive: true };
const collega = (id: string, name: string): User => ({ id, name, role: 'chauffeur', employeeId: id, isActive: true });
const IEDEREEN = [IK, collega('c1', 'Anna Voorbeeld'), collega('c2', 'Bert Voorbeeld')];

const dienst = (id: string, line: string, date: string, startTime: string, endTime: string, loopnr = ''): Shift =>
  ({ id, driverId: IK.id, line, startTime, endTime, date, busNumber: '', loopnr });
const omleiding = (id: string, line: string, title: string, startDate: string, over: Partial<Diversion> = {}): Diversion =>
  ({ id, line, title, description: `Uitleg over ${title}.`, startDate, ...over });
const ruil = (id: string, over: Partial<SwapRequest>): SwapRequest =>
  ({ id, shiftId: 's', requesterId: 'c1', targetDriverId: IK.id, status: 'pending', createdAt: '2026-12-20T08:00:00.000Z', ...over });

/** Dinsdag een gesplitste dienst (de middag eerst, zoals ze kan binnenkomen), daarna drie gewone dagen. */
const DIENSTEN = [
  dienst('b2', '4101', '2026-12-22', '15:41', '18:20', '4611'),
  dienst('b1', '4101', '2026-12-22', '06:12', '09:30', '4500'),
  dienst('w', '2105', '2026-12-23', '05:00', '13:00', '4700'),
  dienst('z', '2106', '2026-12-26', '08:00', '16:30'),
  dienst('m', '2107', '2026-12-28', '08:00', '16:30'),
];
/** Twee lopen er vandaag, twee komen er nog, één is voorbij. */
const OMLEIDINGEN = [
  omleiding('later', '58', 'Rotonde', '2027-01-15'),
  omleiding('markt', '58', 'Werken Markt', '2026-12-01', { location: 'Gent' }),
  omleiding('kermis', '1, 2', 'Kermis', '2026-12-10', { location: 'Aalst', endDate: '2026-12-21' }),
  omleiding('brug', '7', 'Brug dicht', '2027-01-02', { endDate: '2027-01-09' }),
  omleiding('voorbij', '9', 'Oude omleiding', '2026-11-01', { endDate: '2026-12-01' }),
];
/** Twee vragen een antwoord, één een bevestiging; de laatste drie wachten niet op deze chauffeur. */
const RUILEN = [
  ruil('goedgekeurd', { status: 'approved', swapType: 'overname', requesterId: 'c2', shiftDate: '2026-12-24', shiftLine: '2305' }),
  ruil('overname', { swapType: 'overname', requesterId: 'c2', shiftDate: '2026-12-29', shiftLine: '2304' }),
  ruil('wissel', { shiftDate: '2026-12-27', shiftLine: '2104', returnDate: '2026-12-30', returnCode: '2107' }),
  ruil('van-mij', { requesterId: IK.id, targetDriverId: 'c1', shiftDate: '2026-12-27', shiftLine: '2101' }),
  ruil('gezien', { status: 'approved', targetSeenAt: '2026-12-20T09:00:00.000Z', shiftDate: '2026-12-27', shiftLine: '2102' }),
  ruil('geweigerd', { status: 'rejected', shiftDate: '2026-12-27', shiftLine: '2103' }),
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date('2026-12-21T10:00:00Z'));
  window.localStorage.clear();
  window.history.replaceState({}, '', '/');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  // Met "minder beweging" staat het cijfer op een tegel er meteen.
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const teken = async (over: Partial<Parameters<typeof DashboardView>[0]> = {}) => {
  const onNavigate = vi.fn();
  let props = { user: IK, users: IEDEREEN, shifts: DIENSTEN, diversions: OMLEIDINGEN, swaps: RUILEN, diversionsGeladen: true, ruilDataKlaar: true, onNavigate, ...over };
  const scherm = render(<DashboardView {...props} />);
  await act(async () => {});
  const wijzig = async (meer: typeof over) => { props = { ...props, ...meer }; await act(async () => { scherm.rerender(<DashboardView {...props} />); }); };
  return { onNavigate, wijzig };
};
const paneelMet = (titel: string) => screen.queryByRole('heading', { level: 3, name: titel })?.closest<HTMLElement>('.surface-card') ?? null;
const paneel = (titel: string) => { const vak = paneelMet(titel); if (!vak) throw new Error(`Geen paneel "${titel}"`); return vak; };
const knoppen = (titel: string) => within(paneel(titel)).getAllByRole('button');
/** Wat er rechts van de titel staat: "3 actief", "4 deze maand", "2 ruilen", of niets. */
const naastTitel = (titel: string) => within(paneel(titel)).getByRole('heading', { level: 3 }).parentElement?.nextElementSibling?.textContent;
const klik = async (plek: Element) => { await act(async () => { fireEvent.click(plek); }); };
/** Het venster dat open is; een venster dat wegschuift neemt niets meer aan en telt niet mee. */
const vensters = () => screen.queryAllByRole('dialog', { hidden: true }).filter((venster) => !venster.closest('[inert]'));
const voorkeur = (verborgen: string[]): Pick<User, 'dashboardVoorkeuren'> => ({ dashboardVoorkeuren: { volgorde: [], verborgen } });

describe('Dashboard van de chauffeur, Komende diensten', () => {
  it('toont de eerstvolgende drie dagen met hun uren en dienst, en elke rij en de knop openen het rooster', async () => {
    const { onNavigate } = await teken();
    const [dinsdag, woensdag, zaterdag, rooster, ...rest] = knoppen('Komende diensten');
    expect(rest).toHaveLength(0);
    // Een gesplitste dienst is één rij met beide uren; één deel houdt zijn loopnummer.
    expect(dinsdag.textContent).toBe('di 22 dec06:12–09:30 · 15:41–18:204101');
    expect(woensdag.textContent).toBe('wo 23 dec05:00–13:00 · loop 47002105');
    expect(zaterdag.textContent).toBe('za 26 dec08:00–16:302106');
    expect(rooster.textContent).toBe('Mijn rooster');
    // Vier dagen met dienst, ook al zijn het vijf regels in de planning.
    expect(naastTitel('Komende diensten')).toBe('4 deze maand');
    for (const knop of [dinsdag, woensdag, zaterdag, rooster]) await klik(knop);
    expect(onNavigate.mock.calls).toEqual([['rooster'], ['rooster'], ['rooster'], ['rooster']]);
  });

  it('alleen de eerstvolgende dag is goud', async () => {
    await teken();
    const goud = knoppen('Komende diensten').map((rij) => Boolean(rij.querySelector('[class*="oker"]')));
    expect(goud).toEqual([true, false, false, false]);
  });

  it('zegt dat er niets gepland is, zonder aantal naast de titel', async () => {
    const { onNavigate } = await teken({ shifts: [] });
    expect(paneel('Komende diensten').textContent).toContain('Geen komende dienstenEr staat op dit moment niets ingepland.');
    expect(naastTitel('Komende diensten')).toBeUndefined();
    await klik(screen.getByRole('button', { name: 'Mijn rooster' }));
    expect(onNavigate.mock.calls).toEqual([['rooster']]);
  });
});

describe('Dashboard van de chauffeur, Omleidingen', () => {
  it('toont de eerste drie, wat loopt voor wat komt, en telt alleen wat loopt', async () => {
    const { onNavigate } = await teken();
    const [markt, kermis, brug, alle, ...rest] = knoppen('Omleidingen');
    expect(rest).toHaveLength(0);
    expect(markt.textContent).toContain('Gent · Werken MarktVanaf di 1 dec');
    expect(kermis.textContent).toContain('Aalst · Kermisdo 10 dec t/m ma 21 dec · laatste dag vandaag');
    expect(brug.textContent).toContain('Brug dichtza 2 jan 2027 t/m za 9 jan 2027 · start over 12 dagen');
    expect(naastTitel('Omleidingen')).toBe('2 actief');
    await klik(alle);
    expect(alle.textContent).toBe('Bekijk alle');
    expect(onNavigate.mock.calls).toEqual([['omleidingen']]);
  });

  it('een rij opent precies die omleiding, en sluiten brengt terug naar het dashboard', async () => {
    const { onNavigate } = await teken();
    for (const [rij, titel, onder] of [[0, 'Werken Markt', 'Gent'], [1, 'Kermis', 'Aalst'], [2, 'Brug dicht', 'Lijn 7']] as const) {
      await klik(knoppen('Omleidingen')[rij]);
      expect(vensters()).toHaveLength(1);
      const venster = within(vensters()[0]);
      expect(venster.getByRole('heading', { level: 2 }).textContent).toBe(titel);
      expect(vensters()[0].textContent).toContain(`Uitleg over ${titel}.`);
      expect(vensters()[0].textContent).toContain(onder);
      await klik(venster.getByRole('button', { name: 'Sluiten' }));
      expect(vensters()).toHaveLength(0);
      await act(async () => { vi.advanceTimersByTime(600); });
    }
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('een open omleiding blijft staan als de lijst eronder ververst', async () => {
    const { wijzig } = await teken();
    await klik(knoppen('Omleidingen')[1]);
    await wijzig({ diversions: [] });
    expect(paneel('Omleidingen').textContent).toContain('Vrije baan');
    expect(within(vensters()[0]).getByRole('heading', { level: 2 }).textContent).toBe('Kermis');
  });

  it('toont tijdens het laden een skelet, en pas daarna dat de baan vrij is', async () => {
    const { wijzig } = await teken({ diversions: [], diversionsGeladen: false });
    expect(paneel('Omleidingen').querySelector('[class*="skeleton"]')).not.toBeNull();
    expect(paneel('Omleidingen').textContent).not.toContain('Vrije baan');
    await wijzig({ diversionsGeladen: true });
    expect(paneel('Omleidingen').querySelector('[class*="skeleton"]')).toBeNull();
    expect(paneel('Omleidingen').textContent).toContain('Vrije baanGeen omleidingen op het netwerk.');
    expect(naastTitel('Omleidingen')).toBeUndefined();
  });
});

describe('Dashboard van de chauffeur, Wacht op jouw antwoord', () => {
  it('toont wat een antwoord vraagt voor wat een bevestiging vraagt, en elke rij opent precies die ruil', async () => {
    const { onNavigate } = await teken();
    const teksten = ['Anna Voorbeeld wil ruilenzo 27 dec · dienst 2104 · in ruil voor jouw dienst 2107 (wo 30 dec)2104', 'Bert Voorbeeld vraagt een overnamedi 29 dec · dienst 23042304', 'Je rijdt de dienst van Bert Voorbeelddo 24 dec · dienst 2305 · goedgekeurd, bevestig dat je het zag2305', 'Dienstruil'];
    expect(knoppen('Wacht op jouw antwoord').map((knop) => knop.textContent)).toEqual(teksten);
    expect(naastTitel('Wacht op jouw antwoord')).toBe('3 ruilen');
    for (const [rij, pad] of [[0, '/dienstruil/wissel'], [1, '/dienstruil/overname'], [2, '/dienstruil/goedgekeurd'], [3, '/dienstruil']] as const) {
      await klik(knoppen('Wacht op jouw antwoord')[rij]);
      expect(window.location.pathname).toBe(pad);
    }
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('een vraag is amber en een bevestiging niet, en een overname heeft een ander icoon dan een ruil', async () => {
    await teken();
    const rijen = knoppen('Wacht op jouw antwoord');
    expect(rijen.map((rij) => Boolean(rij.querySelector('[class*="amber"]')))).toEqual([true, true, false, false]);
    const [wissel, overname, goedgekeurdeOvername] = rijen.map((rij) => rij.querySelector('svg')?.innerHTML);
    expect(overname).toBeTruthy();
    expect(overname).not.toBe(wissel);
    expect(goedgekeurdeOvername).toBe(overname);
  });

  it('staat boven de tegels, en telt één ruil als één ruil', async () => {
    await teken({ swaps: [RUILEN[2]] });
    expect(naastTitel('Wacht op jouw antwoord')).toBe('1 ruil');
    const vandaag = screen.getByText('Vandaag');
    expect(paneel('Wacht op jouw antwoord').compareDocumentPosition(vandaag) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('staat er alleen voor een chauffeur op wie een ruil wacht, en pas als alles geladen is', async () => {
    const { wijzig } = await teken({ ruilDataKlaar: false });
    expect(paneelMet('Wacht op jouw antwoord')).toBeNull();
    await wijzig({ ruilDataKlaar: true });
    expect(paneelMet('Wacht op jouw antwoord')).not.toBeNull();
    await wijzig({ swaps: RUILEN.slice(3) });
    expect(paneelMet('Wacht op jouw antwoord')).toBeNull();
    await wijzig({ swaps: RUILEN, user: { ...IK, role: 'technieker' } });
    expect(paneelMet('Wacht op jouw antwoord')).toBeNull();
  });
});

describe('Dashboard van de chauffeur, de panelen samen', () => {
  it('staan ze er allebei, dan is Komende diensten breed; staat er maar één, dan krijgt dat de volle breedte', async () => {
    await teken();
    const breedte = (titel: string) => paneelMet(titel)?.className.match(/lg:col-span-\d/g) ?? null;
    expect([breedte('Komende diensten'), breedte('Omleidingen')]).toEqual([['lg:col-span-2'], null]);
    cleanup();
    await teken({ user: { ...IK, ...voorkeur(['omleidingen-paneel']) } });
    expect(paneelMet('Omleidingen')).toBeNull();
    expect(breedte('Komende diensten')).toEqual(['lg:col-span-3']);
    cleanup();
    await teken({ user: { ...IK, ...voorkeur(['komende-diensten']) } });
    expect(paneelMet('Komende diensten')).toBeNull();
    expect(breedte('Omleidingen')).toEqual(['lg:col-span-3']);
  });

  it('een technieker heeft geen van de drie panelen, wel zijn tegel Gele boek', async () => {
    await teken({ user: { ...IK, role: 'technieker' } });
    // Die tegel laadt apart. Wacht erop, zodat er niets meer onderweg is als de proeven stoppen.
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(screen.getByText('Gele boek')).toBeTruthy();
    expect(['Komende diensten', 'Omleidingen', 'Wacht op jouw antwoord'].map(paneelMet)).toEqual([null, null, null]);
  });

  it('zonder navigatie zijn er geen knoppen naar een ander scherm, en doet een rij geen kwaad', async () => {
    await teken({ onNavigate: undefined });
    expect(knoppen('Komende diensten')).toHaveLength(3);
    expect(knoppen('Omleidingen')).toHaveLength(3);
    await klik(knoppen('Komende diensten')[0]);
    expect(window.location.pathname).toBe('/');
  });

  it('eerst het skelet, dan het scherm, en omgekeerd', async () => {
    const { wijzig } = await teken({ isInitialLoad: true });
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    await wijzig({ isInitialLoad: false });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Goedemorgen, Test');
    expect(knoppen('Komende diensten')).toHaveLength(4);
    await wijzig({ isInitialLoad: true });
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  });
});
