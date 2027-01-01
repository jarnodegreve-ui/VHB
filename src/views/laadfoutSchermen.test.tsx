import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import type { ActivityLogEntry, LeaveRequest, PlanningMatrixImportHistory, Role, Shift, User } from '../types';
import { AppDataProvider } from '../app/AppDataContext';
import type { AppData } from '../app/useAppData';

/**
 * Laadfout ≠ leeg voor de planning en het verlof (26-12). Geeft de server een
 * fout, dan zegt geen enkel scherm "vrij", "geen dienst" of "geen aanvragen":
 * dat is een antwoord op een lijst die er niet is. De datalaag staat in
 * src/app/laadfouten.test.tsx; hier per scherm wat iemand leest, met de vier
 * standen: nooit geladen, een verversing die mislukt, weer gelukt, geen bereik.
 */
const codes = vi.hoisted(() => ({ gevraagdVoor: [] as Array<string | null> }));
vi.mock('../lib/useEigenCodeDiensten', async (origineel) => ({
  ...await origineel<typeof import('../lib/useEigenCodeDiensten')>(),
  useEigenCodeDiensten: (user: { id: string } | null) => {
    codes.gevraagdVoor.push(user?.id ?? null);
    return { diensten: [], bekend: true, melding: null };
  },
}));

const { MijnDagView } = await import('./MijnDagView');
const { DashboardView } = await import('./DashboardView');
const { ScheduleView } = await import('./ScheduleView');
const { LeaveManagementView } = await import('./LeaveManagementView');
const { VerlofBeoordelingInhoud } = await import('../components/VerlofBeoordeling');
const { VerlofSaldoModal } = await import('../components/VerlofSaldoModal');
const { VerlofFeestdagenModal } = await import('../components/VerlofFeestdagenModal');
const { stelExtraFeestdagenIn } = await import('../lib/leaveBalance');
const { PlannerDashboardWidgets } = await import('./PlannerDashboardWidgets');
const { ManageSchedulesView } = await import('./admin/ManageSchedulesView');
const { ActivityLogView } = await import('./admin/ActivityLogView');
const { _resetOnlineStoreVoorTests } = await import('../lib/useOnline');

type Staat = { geslaagd: boolean; mislukt: boolean };
const NOOIT: Staat = { geslaagd: false, mislukt: true };
const GOED: Staat = { geslaagd: true, mislukt: false };
const VERVERSING_MISLUKT: Staat = { geslaagd: true, mislukt: true };

const VANDAAG = '2026-12-21';
const wie = (role: Role): User => ({ id: 'ik', name: 'Test Persoon', role, employeeId: 'ik', isActive: true });
const dienst: Shift = { id: 'd1', driverId: 'ik', line: '4101', date: VANDAAG, startTime: '05:30', endTime: '13:45', busNumber: '', loopnr: '' };
const verlof: LeaveRequest = { id: 'v1', userId: 'ik', type: 'betaald_verlof', startDate: '2027-01-04', endDate: '2027-01-05', status: 'pending', createdAt: '2026-12-01T08:00:00.000Z' };

const herlaad = vi.fn(async (_sleutel: string) => {});
function omhul(scherm: ReactElement, staat: Record<string, Staat>, extra: Partial<AppData> = {}) {
  const data = {
    users: [wie('chauffeur')], shifts: [], updates: [], leaveRequests: [], swaps: [], planningMatrixHistory: [], activityLog: [], activityLogGeladen: true,
    coverageDays: [], dekkingTot: null, vervaldata: [], pendingDevices: [], diversions: [], diversionsGeladen: true, isInitialLoad: false,
    swapsGeladen: true, usersGeladen: true, planningTot: '2027-01-31', lastSyncedAt: null, meldingen: [], updatesGeladen: true,
    collectieStaat: { planning: GOED, leave: GOED, notities: GOED, ...staat }, herlaadCollectie: herlaad, ...extra,
  } as unknown as AppData;
  return <AppDataProvider value={data}>{scherm}</AppDataProvider>;
}
const toon = (...deel: Parameters<typeof omhul>) => render(omhul(...deel));
const tekst = () => document.body.textContent ?? '';
const kaart = () => screen.queryByRole('alert');

beforeEach(() => {
  vi.clearAllMocks();
  codes.gevraagdVoor = [];
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T10:00:00Z') });
  window.localStorage.clear();
  window.history.replaceState({}, '', '/');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); _resetOnlineStoreVoorTests(); });

const mijnDag = (shifts: Shift[] = [], notes: Array<{ date: string; note: string }> = []) =>
  <MijnDagView user={wie('chauffeur')} shifts={shifts} diversions={[]} notes={notes} onNavigate={() => {}} />;
const rooster = (shifts: Shift[] = [], lastSyncedAt: number | null = null) =>
  <ScheduleView user={wie('chauffeur')} users={[]} shifts={shifts} lastSyncedAt={lastSyncedAt} planningTot="2027-01-31" />;
const dashboard = (role: Role, shifts: Shift[] = []) =>
  <DashboardView user={wie(role)} shifts={shifts} diversions={[]} onNavigate={() => {}} />;
const verlofScherm = (role: Role, aanvragen: LeaveRequest[] = []) =>
  <LeaveManagementView user={wie(role)} users={[wie(role)]} leaveRequests={aanvragen} onSave={() => true} />;
const cockpit = (role: Role) => <PlannerDashboardWidgets currentUser={wie(role)} onNavigate={() => {}} />;

describe('Mijn dag', () => {
  it('planning nooit geladen: Foutkaart met herkansing, nergens "vrij" of "geen dienst", de rest blijft bruikbaar', () => {
    toon(mijnDag(), { planning: NOOIT });
    expect(kaart()?.textContent ?? '').toContain('De planning kon niet laden.');
    expect(tekst()).not.toMatch(/vrij/i);
    expect(tekst()).not.toMatch(/geen dienst|niets ingepland|nog niet gepland/i);
    expect(screen.queryByRole('region', { name: 'Mijn week' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Filmnummers' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Defect melden' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Opnieuw proberen' }));
    expect(herlaad.mock.calls).toEqual([['planning']]);
  });

  it('opdrachten zonder uren worden pas gevraagd als de planning er is', () => {
    toon(mijnDag(), { planning: NOOIT });
    expect(new Set(codes.gevraagdVoor)).toEqual(new Set([null]));
    cleanup(); codes.gevraagdVoor = [];
    toon(mijnDag(), {});
    expect(codes.gevraagdVoor).toContain('ik');
  });

  it('verlof nooit geladen: een dag zonder dienst heet niet "vrij", een dienst blijft staan', () => {
    toon(mijnDag(), { leave: NOOIT });
    expect(kaart()?.textContent ?? '').toContain('De verlofaanvragen konden niet laden.');
    expect(tekst()).not.toMatch(/vrij/i);
    cleanup();
    toon(mijnDag([dienst]), { leave: NOOIT });
    expect(kaart()).toBeTruthy();
    expect(screen.getAllByText('4101').length).toBeGreaterThan(0);
  });

  it('notities niet geladen: het scherm zegt het, naast de gewone dag', () => {
    toon(mijnDag([dienst]), { notities: NOOIT });
    expect(kaart()?.textContent ?? '').toContain('De notities konden niet laden.');
    expect(screen.getAllByText('4101').length).toBeGreaterThan(0);
  });

  it('alles tegelijk mislukt: één kaart en één knop, die alles opnieuw haalt', async () => {
    toon(mijnDag(), { planning: NOOIT, leave: NOOIT, notities: NOOIT });
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Opnieuw proberen' })); });
    expect(herlaad.mock.calls.map(([k]) => k).sort()).toEqual(['leave', 'notities', 'planning']);
  });

  it('een verversing die mislukt laat het rooster staan, zonder kaart', () => {
    toon(mijnDag([dienst]), { planning: VERVERSING_MISLUKT, leave: VERVERSING_MISLUKT });
    expect(kaart()).toBeNull();
    expect(screen.getAllByText('4101').length).toBeGreaterThan(0);
  });

  it('weer gelukt en echt leeg: gewoon "Vrij vandaag"', () => {
    toon(mijnDag(), {});
    expect(kaart()).toBeNull();
    expect(screen.getByText('Vrij vandaag')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Mijn week' }).textContent).toContain('vrij');
  });

  it('geen bereik en niets bewaard: dezelfde kaart, die zegt waarom', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    _resetOnlineStoreVoorTests();
    toon(mijnDag(), { planning: NOOIT });
    expect(kaart()?.textContent ?? '').toMatch(/offline/i);
    expect(tekst()).not.toMatch(/vrij/i);
  });
});

describe('Rooster', () => {
  it('planning nooit geladen: Foutkaart, geen leeg rooster en geen agenda-export van niets', () => {
    toon(rooster(), { planning: NOOIT });
    expect(kaart()?.textContent ?? '').toContain('De planning kon niet laden.');
    expect(tekst()).not.toMatch(/geen diensten|geen dienst|vrij/i);
    expect(screen.queryByRole('button', { name: 'Meer acties' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Opnieuw proberen' }));
    expect(herlaad.mock.calls).toEqual([['planning']]);
  });

  it('verlof nooit geladen: de maandkalender noemt geen dag vrij en zegt niet "geen dienst gepland"', () => {
    window.localStorage.setItem('vhb-rooster-weergave', 'maand');
    const morgen = { ...dienst, date: '2026-12-23' };
    toon(rooster([morgen]), {});
    expect(tekst()).toMatch(/vrij|geen dienst/i);
    cleanup();
    toon(rooster([morgen]), { leave: NOOIT });
    expect(kaart()?.textContent ?? '').toContain('De verlofaanvragen konden niet laden.');
    expect(tekst()).not.toMatch(/\bvrij\b|geen dienst gepland/i);
    expect(screen.queryAllByLabelText(/\bvrij\b/i)).toHaveLength(0);
  });

  it('een verversing die mislukt: het rooster en zijn tijdstip blijven', () => {
    toon(rooster([dienst], new Date('2026-12-21T06:15:00Z').getTime()), { planning: VERVERSING_MISLUKT });
    expect(kaart()).toBeNull();
    expect(tekst()).toContain('Bijgewerkt om 07:15');
    expect(tekst()).toContain('4101');
  });

  it('weer gelukt en echt leeg: de gewone lege staat', () => {
    toon(rooster(), {});
    expect(kaart()).toBeNull();
    expect(screen.getByText('Nog geen diensten gepland')).toBeTruthy();
  });

  it('tijdens de eerste laadronde staat er nog geen kaart', () => {
    toon(<ScheduleView user={wie('chauffeur')} users={[]} shifts={[]} isInitialLoad />, { planning: NOOIT });
    expect(kaart()).toBeNull();
  });
});

describe('Dashboard van chauffeur en technieker', () => {
  it('planning nooit geladen: geen tegel zegt "Vrij", "Geen" of 0 dagen; wat wel geladen is blijft', () => {
    toon(dashboard('chauffeur'), { planning: NOOIT });
    expect(kaart()?.textContent ?? '').toContain('De planning kon niet laden.');
    expect(screen.queryByText('Vrij')).toBeNull();
    expect(tekst()).not.toMatch(/vrij vandaag|geen dienst|niets ingepland|geen komende diensten|dagen met dienst/i);
    expect(tekst()).toContain('Verlofsaldo');
    fireEvent.click(screen.getByRole('button', { name: 'Opnieuw proberen' }));
    expect(herlaad.mock.calls).toEqual([['planning']]);
  });

  it.each(['chauffeur', 'technieker'] as const)('%s, verlof nooit geladen: geen saldo dat niemand kent', (role) => {
    toon(dashboard(role, role === 'chauffeur' ? [dienst] : []), { leave: NOOIT });
    expect(kaart()?.textContent ?? '').toContain('De verlofaanvragen konden niet laden.');
    expect(tekst()).not.toContain('dagen vrij aan te vragen');
    if (role === 'chauffeur') expect(tekst()).toContain('4101');
  });

  it('verlof nooit geladen: een dag zonder dienst heet ook hier niet "vrij"', () => {
    toon(dashboard('chauffeur', [{ ...dienst, date: '2026-12-23' }]), { leave: NOOIT });
    expect(kaart()).toBeTruthy();
    expect(tekst()).not.toMatch(/\bvrij\b|geen dienst/i);
    // Wat uit de planning komt en niets over het verlof zegt, blijft.
    expect(tekst()).toContain('4101');
  });

  it('een technieker heeft geen diensten: een fout in de planning zegt hem niets', () => {
    toon(dashboard('technieker'), { planning: NOOIT });
    expect(kaart()).toBeNull();
  });

  it('een verversing die mislukt laat de tegels staan; echt leeg zegt "Vrij"', () => {
    toon(dashboard('chauffeur', [dienst]), { planning: VERVERSING_MISLUKT, leave: VERVERSING_MISLUKT });
    expect(kaart()).toBeNull();
    expect(tekst()).toContain('4101');
    cleanup();
    toon(dashboard('chauffeur'), {});
    expect(screen.getByText('Vrij')).toBeTruthy();
  });
});

describe('Verlof', () => {
  it.each(['chauffeur', 'technieker', 'planner', 'admin'] as const)('%s, verlof nooit geladen: Foutkaart, geen "geen aanvragen" en niets om aan te vragen', (role) => {
    toon(verlofScherm(role), { leave: NOOIT });
    expect(kaart()?.textContent ?? '').toContain('De verlofaanvragen konden niet laden.');
    expect(tekst()).not.toMatch(/geen openstaande|geen goedgekeurd|nog geen afgehandelde|alles beoordeeld/i);
    expect(screen.queryByRole('button', { name: /Verlof (aanvragen|registreren)/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Opnieuw proberen' }));
    expect(herlaad.mock.calls).toEqual([['leave']]);
  });

  it('een verversing die mislukt laat de aanvragen en de knop staan', () => {
    toon(verlofScherm('chauffeur', [verlof]), { leave: VERVERSING_MISLUKT });
    expect(kaart()).toBeNull();
    expect(screen.getByRole('button', { name: 'Verlof aanvragen' })).toBeTruthy();
    expect(screen.queryByText('Geen openstaande aanvragen.')).toBeNull();
  });

  it('weer gelukt en echt leeg: de gewone lege staat', () => {
    toon(verlofScherm('chauffeur'), {});
    expect(kaart()).toBeNull();
    expect(screen.getByText('Geen openstaande aanvragen.')).toBeTruthy();
  });

  it('planning nooit geladen: planner en chauffeur zien bovenaan dat de planning ontbreekt, een technieker niet', () => {
    toon(verlofScherm('planner', [verlof]), { planning: NOOIT });
    expect(kaart()?.textContent ?? '').toContain('De planning kon niet laden.');
    expect(screen.getByRole('button', { name: 'Verlof registreren' })).toBeTruthy();
    cleanup();
    toon(verlofScherm('chauffeur', [verlof]), { planning: NOOIT });
    expect(kaart()?.textContent ?? '').toContain('De planning kon niet laden.');
    cleanup();
    toon(verlofScherm('technieker', [verlof]), { planning: NOOIT });
    expect(kaart()).toBeNull();
  });
});

describe('De extra vrije dagen konden niet laden', () => {
  const NIET_ZEKER = 'De extra vrije dagen konden niet laden, het aantal dagen is niet zeker.';
  const kies = async (naam: string, waarde: string) => {
    const veld = screen.getByLabelText(naam);
    await act(async () => { fireEvent.focus(veld); fireEvent.change(veld, { target: { value: waarde } }); fireEvent.blur(veld); });
  };
  const venster = () => screen.getByRole('dialog');

  it.each(['chauffeur', 'technieker', 'planner', 'admin'] as const)('Verlof, %s: het scherm zegt het, blijft werken en probeert bij het openen opnieuw', async (role) => {
    toon(verlofScherm(role, [verlof]), { feestdagen: NOOIT });
    expect(kaart()?.textContent ?? '').toContain('De extra vrije dagen konden niet laden. Het aantal verlofdagen en het saldo zijn niet zeker.');
    expect(tekst()).toContain('Mijn openstaande aanvragen');
    expect(screen.getByRole('button', { name: /^Verlof (aanvragen|registreren)$/ })).toBeTruthy();
    expect(herlaad.mock.calls).toEqual([['feestdagen']]);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Opnieuw proberen' })); });
    expect(herlaad.mock.calls).toEqual([['feestdagen'], ['feestdagen']]);
  });

  it('een chauffeur kan gewoon aanvragen en leest dat het aantal dagen niet zeker is', async () => {
    const bewaar = vi.fn(() => true);
    toon(<LeaveManagementView user={wie('chauffeur')} users={[wie('chauffeur')]} leaveRequests={[]} onSave={bewaar} />, { feestdagen: NOOIT });
    fireEvent.click(screen.getByRole('button', { name: 'Verlof aanvragen' }));
    await kies('Startdatum', '04/01/2027');
    await kies('Einddatum', '05/01/2027');
    expect(venster().textContent).toContain('2 verlofdagen aangevraagd');
    expect(venster().textContent).toContain(NIET_ZEKER);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Aanvraag indienen' })); });
    expect(bewaar).toHaveBeenCalledTimes(1);
  });

  it('de planner leest het bij het beslissen', () => {
    toon(<VerlofBeoordelingInhoud aanvraag={verlof} users={[wie('chauffeur')]} shifts={[]} leaveRequests={[verlof]} limieten={{ standaard: 2, periodes: [] }} />, { feestdagen: NOOIT });
    expect(tekst()).toContain(NIET_ZEKER);
  });

  it("Saldo's: het venster zegt het, en er vertrekt geen CSV met getallen die niet kloppen", () => {
    toon(<VerlofSaldoModal open onClose={() => {}} users={[wie('chauffeur')]} leaveRequests={[verlof]} />, { feestdagen: NOOIT });
    expect(tekst()).toContain(NIET_ZEKER);
    expect((screen.getByRole('button', { name: 'CSV' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Saldo's: ook zolang de lijst nog laadt vertrekt er geen CSV", () => {
    toon(<VerlofSaldoModal open onClose={() => {}} users={[wie('chauffeur')]} leaveRequests={[verlof]} />, {});
    expect((screen.getByRole('button', { name: 'CSV' }) as HTMLButtonElement).disabled).toBe(true);
    expect(tekst()).not.toContain('niet zeker');
  });

  describe('komt de lijst er alsnog, dan klopt ook het getal', () => {
    const aanvragen: LeaveRequest[] = [{ ...verlof, startDate: '2026-12-22', endDate: '2026-12-23', status: 'approved' }];
    const users = [wie('chauffeur')];
    const EXTRA = [{ id: 'x1', datum: '2026-12-23', naam: 'Testdag' }];
    const geenDiensten: Shift[] = [];
    afterEach(() => stelExtraFeestdagenIn([]));

    it('in het aanvraagvenster', async () => {
      const bewaar = vi.fn(() => true);
      const scherm = (extra: typeof EXTRA) => <LeaveManagementView user={users[0]} users={users} leaveRequests={aanvragen} onSave={bewaar} shifts={geenDiensten} feestdagenExtra={extra} />;
      const { rerender } = toon(scherm([]), { feestdagen: NOOIT });
      fireEvent.click(screen.getByRole('button', { name: 'Verlof aanvragen' }));
      await kies('Startdatum', '04/01/2027');
      await kies('Einddatum', '05/01/2027');
      expect(venster().textContent).toContain('2 verlofdagen aangevraagd');
      const later = [{ id: 'x1', datum: '2027-01-05', naam: 'Testdag' }];
      stelExtraFeestdagenIn(later.map((d) => d.datum));
      rerender(omhul(scherm(later), { feestdagen: GOED }));
      expect(venster().textContent).not.toContain('niet zeker');
      expect(venster().textContent).toContain('1 verlofdag aangevraagd');
    });

    it("in Saldo's", () => {
      const sluit = () => {};
      const scherm = (extra: typeof EXTRA) => <VerlofSaldoModal open onClose={sluit} users={users} leaveRequests={aanvragen} extraVrijeDagen={extra} />;
      const rij = () => [...screen.getAllByText('Test Persoon')[0].closest('tr')!.querySelectorAll('td')].slice(1).map((cel) => Number.parseInt(cel.textContent ?? '', 10) || 0);
      const { rerender } = toon(scherm([]), { feestdagen: NOOIT });
      const voor = rij();
      stelExtraFeestdagenIn(EXTRA.map((d) => d.datum));
      rerender(omhul(scherm(EXTRA), { feestdagen: GOED }));
      expect(voor).toEqual([24, 2, 0, 22, 0]);
      expect(rij()).toEqual([24, 1, 0, 23, 0]);
    });
  });

  // Opslaan stuurt de hele lijst: vanuit een lijst die nooit laadde, wist dat de echte dagen.
  it.each([
    { geval: 'na een storing', staat: { feestdagen: NOOIT } },
    { geval: 'zolang ze nog laden', staat: {} },
  ] as Array<{ geval: string; staat: Record<string, Staat> }>)('Feestdagen beheren kan niet $geval', ({ staat }) => {
    toon(<VerlofFeestdagenModal open onClose={() => {}} extra={[]} onSaved={() => {}} />, staat);
    const opslaan = screen.queryByRole('button', { name: 'Opslaan' }) as HTMLButtonElement | null;
    expect(!opslaan || opslaan.disabled).toBe(true);
    expect(tekst()).not.toContain('Nog geen extra vrije dagen');
  });

  it('dashboard van de chauffeur: het saldo staat er nog, maar niet als zeker', () => {
    toon(dashboard('chauffeur'), { feestdagen: NOOIT });
    expect(tekst()).toContain('Verlofsaldo');
    expect(tekst()).toContain('niet zeker');
    expect(kaart()).toBeNull();
  });

  it('geladen: nergens een voorbehoud, en de dagen zijn te beheren', async () => {
    toon(verlofScherm('chauffeur', [verlof]), { feestdagen: GOED });
    expect(tekst()).not.toContain('niet zeker');
    expect(herlaad).not.toHaveBeenCalled();
    cleanup();
    toon(dashboard('chauffeur'), { feestdagen: GOED });
    expect(tekst()).not.toContain('niet zeker');
    cleanup();
    toon(<VerlofSaldoModal open onClose={() => {}} users={[wie('chauffeur')]} leaveRequests={[verlof]} />, { feestdagen: GOED });
    expect(tekst()).not.toContain('niet zeker');
    expect((screen.getByRole('button', { name: 'CSV' }) as HTMLButtonElement).disabled).toBe(false);
    cleanup();
    toon(<VerlofFeestdagenModal open onClose={() => {}} extra={[]} onSaved={() => {}} />, { feestdagen: GOED });
    expect(tekst()).toContain('Nog geen extra vrije dagen');
    await waitFor(() => expect((screen.getByRole('button', { name: 'Opslaan' }) as HTMLButtonElement).disabled).toBe(false));
  });
});

describe('Dashboard van de staf', () => {
  it.each(['planner', 'admin'] as const)('%s, planning nooit geladen: geen "nog geen planning" met een importknop, geen nullen en geen "alles ok"', (role) => {
    toon(cockpit(role), { planning: NOOIT });
    expect(kaart()?.textContent ?? '').toContain('De planning kon niet laden.');
    expect(screen.queryByText('Nog geen planning geladen')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Planning importeren' })).toBeNull();
    expect(tekst()).not.toMatch(/beschikbaar|ingepland|aan het rijden|alles ok/i);
    // Wie afwezig is komt uit het verlof, en dat is er wel.
    expect(tekst()).toContain('Vandaag afwezig');
    expect(tekst()).toContain('Omleidingen');
    fireEvent.click(screen.getByRole('button', { name: 'Opnieuw proberen' }));
    expect(herlaad.mock.calls).toEqual([['planning']]);
  });

  it('verlof nooit geladen: niemand heet beschikbaar, wie rijdt blijft staan, en een ziekmelding kan nog', () => {
    toon(cockpit('planner'), { leave: NOOIT }, { shifts: [dienst] });
    expect(kaart()?.textContent ?? '').toContain('De verlofaanvragen konden niet laden.');
    expect(tekst()).not.toMatch(/beschikbaar|iedereen inzetbaar|alles ok/i);
    expect(tekst()).toContain('Vandaag ingepland');
    expect((screen.getByRole('button', { name: 'Ziek melden' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('importhistoriek niet geladen: het scherm zegt het en noemt niet "alles ok"', () => {
    const rustig = { shifts: [dienst, { ...dienst, id: 'd2', date: '2027-01-31' }] };
    toon(cockpit('planner'), {}, rustig);
    expect(tekst()).toMatch(/alles ok/i);
    cleanup();
    toon(cockpit('planner'), { importHistoriek: NOOIT }, rustig);
    expect(kaart()?.textContent ?? '').toContain('De importgeschiedenis kon niet laden.');
    expect(tekst()).not.toMatch(/alles ok/i);
    expect(tekst()).toContain('Beschikbaar');
  });

  it('gebruikers nooit geladen: geen "nog geen chauffeurs" met een knop om ze aan te maken, en niemand telt als beschikbaar', () => {
    toon(cockpit('admin'), { users: NOOIT }, { users: [], shifts: [dienst] });
    expect(kaart()?.textContent ?? '').toContain('De gebruikerslijst kon niet laden.');
    expect(screen.queryByText('Nog geen chauffeurs')).toBeNull();
    expect(tekst()).not.toMatch(/beschikbaar/i);
    // Zonder namen telt wie in het verlof én op het bord staat dubbel.
    expect(tekst()).not.toContain('Vandaag afwezig');
  });

  it('dienstruilen nooit geladen: geen "alles ok"', () => {
    toon(cockpit('planner'), { swaps: NOOIT }, { shifts: [dienst, { ...dienst, id: 'd2', date: '2027-01-31' }] });
    expect(kaart()?.textContent ?? '').toContain('De dienstruilen konden niet laden.');
    expect(tekst()).not.toMatch(/alles ok/i);
  });

  describe('het maandbord ernaast', () => {
    const borden = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/api/month-planning')).length;
    const bord = (antwoord: () => Response) => vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('/api/month-planning') ? antwoord() : new Response('{}'))));
    const GOED = { drivers: [{ id: 'x', name: 'Noor Voorbeeld' }], cells: { x: { [VANDAAG]: { kind: 'absence', code: 'bv', label: 'Betaald verlof' } } } };
    const GOED_BORD = () => new Response(JSON.stringify(GOED));
    const afwezig = () => screen.getByText('Vandaag afwezig').closest('button')?.textContent ?? '';

    it('kwam het niet, dan komt het na een geslaagde herkansing opnieuw mee', async () => {
      bord(() => new Response('{}', { status: 403 }));
      const { rerender } = toon(cockpit('planner'), { planning: NOOIT });
      await act(async () => {});
      const voor = borden();
      bord(GOED_BORD);
      rerender(omhul(cockpit('planner'), {}, { shifts: [dienst] }));
      await waitFor(() => expect(afwezig()).toContain('1'));
      expect(voor).toBeGreaterThan(0);
      expect(borden()).toBe(1);
    });

    it('komt maar een deel terug, dan wacht het bord niet op de rest', async () => {
      bord(() => new Response('{}', { status: 403 }));
      const { rerender } = toon(cockpit('planner'), { planning: NOOIT, leave: NOOIT, swaps: NOOIT });
      await act(async () => {});
      bord(GOED_BORD);
      rerender(omhul(cockpit('planner'), { swaps: NOOIT }, { shifts: [dienst] }));
      await waitFor(() => expect(afwezig()).toContain('1'));
      expect(kaart()?.textContent ?? '').toContain('De dienstruilen konden niet laden.');
      expect(borden()).toBe(1);
    });

    it('staat het er al, dan wist een fout in een andere lijst het niet, en het wordt hoogstens één keer opnieuw gevraagd', async () => {
      bord(GOED_BORD);
      const { rerender } = toon(cockpit('planner'), {}, { shifts: [dienst] });
      await waitFor(() => expect(afwezig()).toContain('1'));
      bord(() => new Response('{}', { status: 403 }));
      rerender(omhul(cockpit('planner'), { swaps: NOOIT }, { shifts: [dienst] }));
      await act(async () => {});
      await act(async () => {});
      expect(kaart()?.textContent ?? '').toContain('De dienstruilen konden niet laden.');
      expect(borden()).toBeLessThanOrEqual(1);
      expect(afwezig()).toContain('1');
    });

    it('kwam het van het toestel, dan komt het na een geslaagde herkansing vers', async () => {
      const oud = { drivers: [{ id: 'x', name: 'Noor Voorbeeld' }], cells: {} };
      bord(() => new Response(JSON.stringify(oud), { headers: { 'x-vhb-bron': 'cache' } }));
      const { rerender } = toon(cockpit('planner'), { importHistoriek: NOOIT }, { shifts: [dienst] });
      await waitFor(() => expect(afwezig()).toContain('0'));
      bord(GOED_BORD);
      rerender(omhul(cockpit('planner'), {}, { shifts: [dienst] }));
      await waitFor(() => expect(afwezig()).toContain('1'));
      expect(borden()).toBe(1);
    });

    it('kwam het van het toestel en mislukt de verse vraag, dan blijft het staan', async () => {
      bord(() => new Response(JSON.stringify(GOED), { headers: { 'x-vhb-bron': 'cache' } }));
      const { rerender } = toon(cockpit('planner'), { importHistoriek: NOOIT }, { shifts: [dienst] });
      await waitFor(() => expect(afwezig()).toContain('1'));
      bord(() => new Response('{}', { status: 403 }));
      rerender(omhul(cockpit('planner'), {}, { shifts: [dienst] }));
      await act(async () => {});
      await act(async () => {});
      expect(borden()).toBe(1);
      expect(afwezig()).toContain('1');
    });

    it('een andere dag kiezen en terug vraagt het telkens opnieuw, ook als het ertussen mislukte', async () => {
      bord(GOED_BORD);
      toon(cockpit('planner'), {}, { shifts: [dienst] });
      await waitFor(() => expect(afwezig()).toContain('1'));
      bord(() => new Response('{}', { status: 403 }));
      await act(async () => { fireEvent.click(screen.getByText('Morgen')); });
      expect(borden()).toBe(1);
      bord(GOED_BORD);
      await act(async () => { fireEvent.click(screen.getByText('Vandaag')); });
      await waitFor(() => expect(afwezig()).toContain('1'));
      expect(borden()).toBe(1);
    });
  });

  it('een verversing die mislukt laat de cijfers staan; echt leeg zegt wat de volgende stap is', () => {
    toon(cockpit('planner'), { planning: VERVERSING_MISLUKT }, { shifts: [dienst] });
    expect(kaart()).toBeNull();
    expect(tekst()).toContain('Vandaag ingepland');
    cleanup();
    toon(cockpit('planner'), {});
    expect(screen.getByText('Nog geen planning geladen')).toBeTruthy();
  });
});

describe('Recente imports in Beheer planning', () => {
  const beheer = (role: Role, history: PlanningMatrixImportHistory[] = []) =>
    <ManageSchedulesView shifts={[dienst]} onSave={() => true} users={[wie('chauffeur')]} history={history} canAdminOverride={role === 'admin'} onNavigate={vi.fn()} onMatrixImported={async () => {}} />;
  const rij: PlanningMatrixImportHistory = { id: 'h1', createdAt: '2026-12-20T08:00:00.000Z', filename: 'rooster.xlsx', importedDays: 1, detectedDrivers: 1, generatedShifts: 1, matchedServices: 1, skippedAbsences: 0, unknownCodes: [], unmatchedDrivers: [] };

  it.each(['planner', 'admin'] as const)('%s, nooit geladen: Foutkaart met herkansing, geen "nog geen importhistoriek"', (role) => {
    toon(beheer(role), { importHistoriek: NOOIT });
    expect(kaart()?.textContent ?? '').toContain('De importgeschiedenis kon niet laden.');
    expect(tekst()).not.toMatch(/nog geen importhistoriek/i);
    fireEvent.click(screen.getByRole('button', { name: 'Opnieuw proberen' }));
    expect(herlaad.mock.calls).toEqual([['importHistoriek']]);
  });

  it('een verversing die mislukt laat de lijst staan; weer gelukt en echt leeg is de gewone lege regel', () => {
    toon(beheer('admin', [rij]), { importHistoriek: VERVERSING_MISLUKT });
    expect(kaart()).toBeNull();
    expect(tekst()).toContain('rooster.xlsx');
    cleanup();
    toon(beheer('admin'), { importHistoriek: GOED });
    expect(kaart()).toBeNull();
    expect(tekst()).toMatch(/nog geen importhistoriek/i);
  });
});

describe('Activiteit', () => {
  const sessie = { userId: 'ik', naam: 'Test Persoon', rol: 'admin', van: `${VANDAAG}T07:00:00Z`, tot: `${VANDAAG}T07:40:00Z`, land: 'BE' };
  const login = { id: 'l1', createdAt: `${VANDAAG}T07:00:00Z`, actorName: 'Noor Voorbeeld', actorRole: 'chauffeur', category: 'auth', action: 'Aangemeld', details: '' } as ActivityLogEntry;
  const activiteit = (sessies: typeof sessie[] = [], logins: ActivityLogEntry[] = []) => <ActivityLogView entries={[]} aanwezigheid={sessies} logins={logins} />;

  it('aanwezigheid nooit geladen: Foutkaart, geen nullen en geen "nog geen aanwezigheid"', () => {
    toon(activiteit(), { aanwezigheid: NOOIT });
    expect(kaart()?.textContent ?? '').toContain('De aanwezigheid kon niet laden.');
    expect(tekst()).not.toMatch(/nog geen aanwezigheid/i);
    expect(tekst()).not.toMatch(/nu online|laatste 7 dagen/i);
    fireEvent.click(screen.getByRole('button', { name: 'Opnieuw proberen' }));
    expect(herlaad.mock.calls).toEqual([['aanwezigheid']]);
  });

  it('aanmeldingen nooit geladen: Foutkaart op die plaats, de aanwezigheid ernaast blijft', () => {
    toon(activiteit([sessie]), { aanwezigheid: GOED, logins: NOOIT });
    expect(kaart()?.textContent ?? '').toContain('De aanmeldingen konden niet laden.');
    expect(tekst()).not.toMatch(/nog geen aanmeldingen/i);
    expect(tekst()).toContain('Nu online');
    expect(screen.getByRole('button', { name: /^Test Persoon, 40 min/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Opnieuw proberen' }));
    expect(herlaad.mock.calls).toEqual([['logins']]);
  });

  it('een verversing die mislukt laat alles staan', () => {
    toon(activiteit([sessie], [login]), { aanwezigheid: VERVERSING_MISLUKT, logins: VERVERSING_MISLUKT });
    expect(kaart()).toBeNull();
    expect(tekst()).toContain('Noor Voorbeeld');
    expect(tekst()).toContain('Nu online');
  });

  it('weer gelukt en echt leeg: de gewone lege staten', () => {
    toon(activiteit(), { aanwezigheid: GOED, logins: GOED });
    expect(kaart()).toBeNull();
    expect(tekst()).toMatch(/nog geen aanwezigheid geregistreerd/i);
    cleanup();
    toon(activiteit([sessie]), { aanwezigheid: GOED, logins: GOED });
    expect(tekst()).toMatch(/nog geen aanmeldingen/i);
  });
});

describe('Een tegel die wegviel komt terug zoals iemand hem zette', () => {
  // De koppen van de tegels en de panelen, in de volgorde op het scherm.
  const koppen = () => [...document.querySelectorAll('span.text-label, h3.text-card-title')].map((el) => el.textContent ?? '')
    .filter((t) => !['Dit kon niet laden', 'Nog geen verwachte diensten'].includes(t));
  const metKeuze = (role: Role, volgorde: string[], verborgen: string[]): User => ({ ...wie(role), dashboardVoorkeuren: { volgorde, verborgen } });
  const nietsBewaard = () => {
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('voorkeuren'))).toEqual([]);
    expect(Object.keys(window.localStorage).filter((k) => k.startsWith('vhb-dashboard-voorkeuren'))).toEqual([]);
  };

  it('chauffeur: de eigen volgorde is er weer, een verborgen tegel blijft verborgen en er wordt niets bewaard', () => {
    const user = metKeuze('chauffeur', ['deze-maand', 'omleidingen', 'komende-diensten', 'volgende-dienst', 'vandaag', 'omleidingen-paneel'], ['verlofsaldo']);
    const scherm = <DashboardView user={user} shifts={[dienst]} diversions={[]} onNavigate={() => {}} />;
    const { rerender } = toon(scherm, { planning: NOOIT });
    expect(koppen()).toEqual(['Omleidingen', 'Omleidingen']);
    rerender(omhul(scherm, {}));
    expect(koppen()).toEqual(['Deze maand', 'Omleidingen', 'Volgende dienst', 'Vandaag', 'Komende diensten', 'Omleidingen']);
    nietsBewaard();
  });

  it.each(['planner', 'admin'] as const)('%s: ook op het dashboard van de staf, met tegels en panelen', async (role) => {
    const user = metKeuze(role, ['afwezig', 'omleidingen', 'deze-week', 'ingepland', 'chauffeurs-actief', 'open-taken'], ['beschikbaar', 'activiteit']);
    const scherm = <PlannerDashboardWidgets currentUser={user} onNavigate={() => {}} />;
    const { rerender } = toon(scherm, { planning: NOOIT, leave: NOOIT }, { shifts: [dienst] });
    await act(async () => {});
    expect(koppen()).toEqual(['Omleidingen', 'Deze week', 'Open taken']);
    rerender(omhul(scherm, {}, { shifts: [dienst] }));
    await act(async () => {});
    expect(koppen()).toEqual(['Vandaag afwezig', 'Omleidingen', 'Vandaag ingepland', 'Chauffeurs actief', 'Deze week', 'Open taken']);
    nietsBewaard();
  });
});
