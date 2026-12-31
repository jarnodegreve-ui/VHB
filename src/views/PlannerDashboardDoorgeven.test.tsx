import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AppDataProvider } from '../app/AppDataContext';
import type { AppData } from '../app/useAppData';
import { stripKlassen } from '../lib/dashboardVoorkeuren';
import type { LeaveRequest, Shift, SwapRequest, User } from '../types';
import { PlannerDashboardWidgets } from './PlannerDashboardWidgets';

/**
 * Het dashboard van de staf is sinds ronde 29E opgedeeld in onderdelen (src/components/dashboard).
 * Deze proeven gaan door het echte scherm en leggen vast dat elke knop nog altijd bij het juiste
 * uitkomt, met de juiste gegevens: de ziekmelding en haar tweede stap, de tegels met hun vensters,
 * de rijen van Open taken en de strook van Deze week. Vaste klok (maandag 21 december 2026, 11 uur)
 * en verzonnen gegevens. Wat er in de vensters Ingepland en Chauffeurs actief staat, bewaakt
 * PlannerDashboardWidgets.test.tsx.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const VANDAAG = '2026-12-21';
const MORGEN = '2026-12-22';
const chauffeur = (id: string, name: string, phone?: string): User => ({ id, name, phone, role: 'chauffeur', employeeId: id, isActive: true });
const ANNA = chauffeur('c1', 'Anna Voorbeeld', '0472123456');
const BERT = chauffeur('c2', 'Bert Voorbeeld');
const CELIA = chauffeur('c3', 'Celia Voorbeeld', '0470112233');
const DIRK = chauffeur('c4', 'Dirk Voorbeeld');
const ELS = chauffeur('c5', 'Els Voorbeeld');
const BAAS: User = { id: 'a1', name: 'Test Beheerder', role: 'admin', employeeId: 'a1', isActive: true, email: 'beheerder@voorbeeld.test' };
const IEDEREEN = [ANNA, BERT, CELIA, DIRK, ELS, BAAS];

const dienst = (id: string, wie: User, line: string, date = VANDAAG, startTime = '08:00', endTime = '16:30'): Shift =>
  ({ id, driverId: wie.id, line, startTime, endTime, date, busNumber: '', loopnr: '' });
const verlof = (id: string, wie: User, over: Partial<LeaveRequest>): LeaveRequest =>
  ({ id, userId: wie.id, type: 'betaald_verlof', startDate: VANDAAG, endDate: VANDAAG, status: 'approved', createdAt: '2026-12-21T07:00:00.000Z', ...over });
const ruil = (id: string, over: Partial<SwapRequest>): SwapRequest =>
  ({ id, shiftId: 's', requesterId: ANNA.id, targetDriverId: BERT.id, status: 'pending', createdAt: '2026-12-21T08:00:00.000Z', ...over });

const fetchPlanning = vi.fn(async (..._wat: unknown[]) => undefined);
const fetchSwaps = vi.fn(async () => undefined);
const refreshCoverageGaps = vi.fn(async () => undefined);
const reportSick = vi.fn(async (_melding: unknown) => true);
/** Elke aanvraag die het scherm doet, met wat erin ging. */
let verzoeken: { url: string; body: unknown }[] = [];
/** De cellen van het maandbord (null = de server antwoordt met een fout), en het voorstel van de server. */
let bord: Record<string, Record<string, unknown>> | null = {};
let voorstel: unknown[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date('2026-12-21T10:00:00Z'));
  vi.clearAllMocks();
  window.localStorage.clear();
  verzoeken = [];
  bord = {};
  voorstel = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    verzoeken.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.startsWith('/api/month-planning?') && !bord) return new Response('{}', { status: 404 });
    if (url.startsWith('/api/month-planning?')) return new Response(JSON.stringify({ drivers: IEDEREEN.map(({ id, name }) => ({ id, name })), cells: bord }));
    return new Response(JSON.stringify(url === '/api/coverage-advisor/batch' ? { items: voorstel } : {}));
  }));
  // Met "minder beweging" staat het cijfer op een tegel er meteen.
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const teken = async (over: Record<string, unknown> = {}, kijker: Partial<User> = {}) => {
  const onNavigate = vi.fn();
  const gegevens = {
    users: IEDEREEN, shifts: [dienst('ver', ELS, '2199', '2027-01-20')], leaveRequests: [], swaps: [], diversions: [], diversionsGeladen: true, updates: [],
    planningMatrixRows: [], planningMatrixGeladen: true, planningMatrixHistory: [], activityLog: [], activityLogGeladen: true,
    coverageDays: [], vervaldata: [], pendingDevices: [], dekkingTot: null, isInitialLoad: false,
    fetchPlanning, fetchSwaps, refreshCoverageGaps, reportSick, ...over,
  } as unknown as AppData;
  const wie: User = { id: 'kijker', name: 'Test Kijker', role: 'admin', employeeId: 'kijker', isActive: true, ...kijker };
  render(<AppDataProvider value={gegevens}><PlannerDashboardWidgets currentUser={wie} onNavigate={onNavigate} /></AppDataProvider>);
  await act(async () => {});
  return onNavigate;
};
const klik = async (plek: Element) => { await act(async () => { fireEvent.click(plek); }); };
const tik = (naam: string | RegExp, waar: HTMLElement = document.body) => klik(within(waar).getByRole('button', { name: naam }));
/** Het venster dat open is. Een venster dat wegschuift, neemt niets meer aan en telt niet mee. */
const vensters = () => screen.queryAllByRole('dialog', { hidden: true }).filter((venster) => !venster.closest('[inert]'));
const venster = () => { expect(vensters()).toHaveLength(1); return vensters()[0]; };
const titel = () => within(venster()).getByRole('heading').textContent;
const vul = async (label: string | RegExp, waarde: string) => { await act(async () => { fireEvent.change(within(venster()).getByLabelText(label), { target: { value: waarde } }); }); };
const vulDatum = async (label: string, waarde: string) => { await vul(label, waarde); await act(async () => { fireEvent.blur(within(venster()).getByLabelText(label)); }); };
const veld = (label: string | RegExp) => within(venster()).getByLabelText<HTMLInputElement | HTMLSelectElement>(label);
const keuzes = (label: string | RegExp) => [...within(venster()).getByLabelText(label).querySelectorAll('option')].map((o) => o.textContent);
const dagUitleg = (datum: string) => `Vervanger voor dienst 2101 op ${datum}`;
/** Meldt Anna ziek, standaard voor vandaag alleen. */
const meldAnnaZiek = async (totEnMet?: string) => {
  await tik('Ziek melden');
  await vul(/^Chauffeur/, ANNA.id);
  if (totEnMet) await vulDatum('Tot en met', totEnMet);
  await tik('Ziekmelding registreren', venster());
};

describe('Dashboard van de staf, ziek melden', () => {
  it('stap 1 stuurt de chauffeur, de dagen en de opmerking door, stap 2 zet de dienst over en ververst alles', async () => {
    await teken({ shifts: [dienst('s1', ANNA, '2101'), dienst('s2', CELIA, '2102')] });
    await tik('Ziek melden');
    expect(titel()).toBe('Ziekmelding registreren');
    expect(keuzes(/^Chauffeur/)).toEqual(['Kies een chauffeur…', 'Anna Voorbeeld', 'Bert Voorbeeld', 'Celia Voorbeeld', 'Dirk Voorbeeld', 'Els Voorbeeld']);
    expect([veld('Van').value, veld('Tot en met').value]).toEqual(['21/12/2026', '21/12/2026']);
    await vul(/^Chauffeur/, ANNA.id);
    await vul(/^Opmerking/, 'belde om 6 uur');
    await tik('Ziekmelding registreren', venster());
    expect(reportSick.mock.calls).toEqual([[{ userId: 'c1', startDate: VANDAAG, endDate: VANDAAG, comment: 'belde om 6 uur' }]]);

    expect(titel()).toBe('Wie neemt de dienst over?');
    expect(venster().textContent).toContain('Anna Voorbeeld is afgemeld, maar deze dienst staat nog op naam. Zet ze meteen over.');
    expect(venster().textContent).toContain('0 van 1 overgezet · nog 1 te doen');
    expect(venster().textContent).toContain('Dienst 2101vandaag (ma 21 dec)Maandplanning');
    // Wie vrij is staat bovenaan, de zieke zelf staat er niet bij.
    const lijst = keuzes(dagUitleg('21/12/2026')).join(' | ');
    expect(lijst).toMatch(/^Kies een chauffeur… \| Bert Voorbeeld.* \| Dirk Voorbeeld.* \| Els Voorbeeld.* \| Celia Voorbeeld/);
    expect(lijst).not.toContain('Anna Voorbeeld');
    const over = () => within(venster()).getByRole<HTMLButtonElement>('button', { name: 'Zet over' });
    expect(over().disabled).toBe(true);
    await vul(dagUitleg('21/12/2026'), BERT.id);
    expect(over().disabled).toBe(false);
    await klik(over());
    expect(verzoeken.filter(({ url }) => !url.startsWith('/api/month-planning?'))).toEqual([
      { url: '/api/admin/shift-swap', body: { date: VANDAAG, line: '2101', fromDriverId: 'c1', toDriverId: 'c2', reason: 'Ziekte' } },
    ]);
    expect(fetchPlanning.mock.calls).toEqual([[undefined, undefined, { silent: true }]]);
    expect([fetchSwaps.mock.calls.length, refreshCoverageGaps.mock.calls.length]).toEqual([1, 1]);
    expect(venster().textContent).toContain('Overgezet naar Bert Voorbeeld');
    expect(venster().textContent).toContain('1 van 1 overgezet · alles rond');
    await tik('Klaar', venster());
    expect(vensters()).toEqual([]);
  });

  it('"Stel kandidaten voor" vraagt advies voor elke open dienst, vult de lijsten in en zet niets over', async () => {
    voorstel = [
      { date: VANDAAG, code: '2101', samenvatting: 'Dirk past.', passend: [{ id: DIRK.id, name: DIRK.name }] },
      { date: MORGEN, code: '2101', samenvatting: 'Els past.', passend: [{ id: ELS.id, name: ELS.name }] },
    ];
    await teken({ shifts: [dienst('s1', ANNA, '2101'), dienst('s2', ANNA, '2101', MORGEN), dienst('s3', ANNA, '2101', '2026-12-23')] });
    await meldAnnaZiek('22/12/2026');
    expect(reportSick.mock.calls).toEqual([[{ userId: 'c1', startDate: VANDAAG, endDate: MORGEN, comment: '' }]]);
    expect(venster().textContent).toContain('maar deze 2 diensten staan nog op naam.');
    await tik('Stel kandidaten voor', venster());
    expect(verzoeken.filter(({ url }) => !url.startsWith('/api/month-planning?'))).toEqual([
      { url: '/api/coverage-advisor/batch', body: { items: [{ date: VANDAAG, code: '2101' }, { date: MORGEN, code: '2101' }] } },
    ]);
    expect([veld(dagUitleg('21/12/2026')).value, veld(dagUitleg('22/12/2026')).value]).toEqual([DIRK.id, ELS.id]);
    expect(venster().textContent).toContain('Dirk past.');
    // Eén overgezet, één voor later: het venster zegt hoeveel er open blijft.
    await klik(within(venster()).getAllByRole('button', { name: 'Zet over' })[1]);
    expect(verzoeken.at(-1)).toEqual({ url: '/api/admin/shift-swap', body: { date: MORGEN, line: '2101', fromDriverId: 'c1', toDriverId: 'c5', reason: 'Ziekte' } });
    expect(venster().textContent).toContain('1 van 2 overgezet · nog 1 te doen');
    await tik('Later doen (1 blijven open)', venster());
    // Een volgende ziekmelding begint leeg, en telt de vorige niet mee.
    await meldAnnaZiek();
    expect(venster().textContent).toContain('0 van 1 overgezet · nog 1 te doen');
    expect(veld(dagUitleg('21/12/2026')).value).toBe('');
    expect(venster().textContent).not.toContain('Dirk past.');
  });

  it('wie op het maandbord al iets heeft, staat niet als vrij in de lijst, en zonder de matrix is er nog geen lijst', async () => {
    bord = { [BERT.id]: { [VANDAAG]: { code: 'EEK1', kind: 'service', label: 'Schoolrit' } } };
    const shifts = [dienst('s1', ANNA, '2101')];
    await teken({ shifts });
    await meldAnnaZiek();
    expect(keuzes(dagUitleg('21/12/2026'))[1]).toMatch(/^Celia Voorbeeld/);
    cleanup();
    await teken({ shifts, planningMatrixGeladen: false });
    await meldAnnaZiek();
    expect(keuzes(dagUitleg('21/12/2026'))).toEqual(['Kandidaten laden…']);
    expect(within(venster()).getByRole<HTMLButtonElement>('button', { name: 'Stel kandidaten voor' }).disabled).toBe(true);
  });

  it('antwoordt het maandbord niet, dan telt de Excel, en de lijst zegt wat iemand die week al reed', async () => {
    bord = null;
    await teken({
      shifts: [dienst('s1', ANNA, '2101'), dienst('s2', DIRK, '2102', MORGEN), dienst('s3', DIRK, '2102', '2026-12-23')],
      planningMatrixRows: [{ source_date: VANDAAG, assignments: { 'Bert Voorbeeld': 'opl' } }],
    });
    await meldAnnaZiek();
    expect(keuzes(dagUitleg('21/12/2026'))).toEqual([
      'Kies een chauffeur…', 'Celia Voorbeeld · vrij', 'Els Voorbeeld · vrij', 'Dirk Voorbeeld · vrij · 2 dagen deze week', 'Bert Voorbeeld',
    ]);
  });

  it('een planner ziet welke diensten open staan, zonder lijst, en kan een admin vragen', async () => {
    const shifts = [dienst('s1', ANNA, '2101')];
    await teken({ shifts }, { role: 'planner' });
    await meldAnnaZiek();
    expect(venster().textContent).toContain('Een admin kan ze overzetten.');
    expect(venster().textContent).toContain('Dienst 2101');
    expect(within(venster()).queryByRole('combobox')).toBeNull();
    expect(within(venster()).queryByRole('button', { name: /Zet over|Stel kandidaten voor|Maandplanning/ })).toBeNull();
    expect(within(venster()).getByRole('button', { name: 'Vraag een admin' })).toBeTruthy();
    cleanup();
    // Zonder admin met een mailadres is er niemand om te vragen.
    await teken({ shifts, users: IEDEREEN.filter((u) => u !== BAAS) }, { role: 'planner' });
    await meldAnnaZiek();
    expect(within(venster()).queryByRole('button', { name: 'Vraag een admin' })).toBeNull();
  });

  it('zonder chauffeur of met een einde voor het begin gaat er niets weg, en de fout staat bij het veld', async () => {
    await teken();
    await tik('Ziek melden');
    await vulDatum('Van', '23/12/2026');
    expect(veld('Tot en met').value).toBe('23/12/2026');
    await tik('Ziekmelding registreren', venster());
    expect(venster().textContent).toContain('Kies de chauffeur die ziek is.');
    await vul(/^Chauffeur/, BERT.id);
    expect(venster().textContent).not.toContain('Kies de chauffeur die ziek is.');
    expect(reportSick).not.toHaveBeenCalled();
    await tik('Ziekmelding registreren', venster());
    expect(reportSick.mock.calls).toEqual([[{ userId: 'c2', startDate: '2026-12-23', endDate: '2026-12-23', comment: '' }]]);
    // Geen dienst op naam: het venster sluit meteen.
    expect(vensters()).toEqual([]);
  });

  it('mislukt de melding, dan blijft het formulier staan zoals het was, en sluiten vraagt eerst een bevestiging', async () => {
    reportSick.mockResolvedValueOnce(false);
    await teken({ shifts: [dienst('s1', ANNA, '2101')] });
    await meldAnnaZiek();
    expect(titel()).toBe('Ziekmelding registreren');
    expect(veld(/^Chauffeur/).value).toBe(ANNA.id);
    await tik('Sluiten', venster());
    expect(document.body.textContent).toContain('Wijzigingen niet bewaren?');
    await tik('Niet bewaren');
    // Een volgende keer is het formulier leeg, op vandaag.
    await tik('Ziek melden');
    expect([veld(/^Chauffeur/).value, veld('Van').value]).toEqual(['', '21/12/2026']);
  });

  it('zolang de melding onderweg is, staat de knop op bezig en vertrekt er geen tweede', async () => {
    let antwoord!: (gelukt: boolean) => void;
    reportSick.mockImplementationOnce(() => new Promise<boolean>((klaar) => { antwoord = klaar; }));
    await teken({ shifts: [dienst('s1', ANNA, '2101')] });
    await meldAnnaZiek();
    const knop = () => within(venster()).getByRole<HTMLButtonElement>('button', { name: 'Ziekmelding registreren' });
    expect([knop().getAttribute('aria-busy'), knop().disabled]).toEqual(['true', true]);
    await act(async () => { fireEvent.submit(knop().closest('form')!); });
    expect(reportSick).toHaveBeenCalledTimes(1);
    await act(async () => { antwoord(true); });
    expect(titel()).toBe('Wie neemt de dienst over?');
  });

  it('een foutmelding bij een veld is weg als het venster opnieuw opengaat', async () => {
    await teken();
    await tik('Ziek melden');
    await tik('Ziekmelding registreren', venster());
    expect(venster().textContent).toContain('Kies de chauffeur die ziek is.');
    await tik('Sluiten', venster());
    expect(vensters()).toEqual([]);
    await tik('Ziek melden');
    expect(titel()).toBe('Ziekmelding registreren');
    expect(venster().textContent).not.toContain('Kies de chauffeur die ziek is.');
  });

  it('ziek melden blijft op vandaag staan, ook als het dashboard morgen toont', async () => {
    await teken({ shifts: [dienst('s1', ANNA, '2101'), dienst('s2', ANNA, '2101', MORGEN)] });
    await tik('Morgen');
    await meldAnnaZiek();
    expect(reportSick.mock.calls).toEqual([[{ userId: 'c1', startDate: VANDAAG, endDate: VANDAAG, comment: '' }]]);
    expect(within(venster()).getByLabelText(dagUitleg('21/12/2026'))).toBeTruthy();
  });
});

describe('Dashboard van de staf, een laat antwoord hoort bij de melding waarvoor het gevraagd is', () => {
  /** Houdt het antwoord op dit adres tegen tot de proef het geeft. De andere adressen antwoorden zoals anders. */
  const houdTegen = (adres: string) => {
    const gewoon = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>;
    const wachtenden: ((antwoord: Response) => void)[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const antwoord = await gewoon(url, init);
      return url === adres ? new Promise<Response>((klaar) => { wachtenden.push(klaar); }) : antwoord;
    }));
    return (body: unknown = {}, status = 200) => act(async () => { wachtenden.shift()!(new Response(JSON.stringify(body), { status })); });
  };
  const meldZiek = async (wie: User) => { await tik('Ziek melden'); await vul(/^Chauffeur/, wie.id); await tik('Ziekmelding registreren', venster()); };
  const DIENSTEN = [dienst('s1', ANNA, '2101'), dienst('s2', BERT, '2102')];
  const keuze = (nr: string) => `Vervanger voor dienst ${nr} op 21/12/2026`;
  const wissels = () => verzoeken.filter(({ url }) => url === '/api/admin/shift-swap').map(({ body }) => (body as { line: string }).line);
  let toasts: { message: string; tone: string }[] = [];
  const opToast = (e: Event) => { toasts.push((e as CustomEvent<{ message: string; tone: string }>).detail); };
  beforeEach(() => { toasts = []; window.addEventListener('vhb-toast', opToast); });
  afterEach(() => window.removeEventListener('vhb-toast', opToast));

  /** Zet de dienst van Anna over, sluit het venster zolang dat loopt en meldt dan Bert ziek. */
  const sluitTijdensOverzetten = async () => {
    await teken({ shifts: DIENSTEN });
    const antwoord = houdTegen('/api/admin/shift-swap');
    await meldZiek(ANNA);
    await vul(keuze('2101'), CELIA.id);
    await tik('Zet over', venster());
    await tik('Later doen (1 blijven open)', venster());
    expect(vensters()).toEqual([]);
    await meldZiek(BERT);
    expect(venster().textContent).toContain('0 van 1 overgezet · nog 1 te doen');
    return antwoord;
  };

  it('"Zet over" van de vorige melding telt niet mee: er staat nooit "alles rond" terwijl er nog een dienst open is', async () => {
    const antwoord = await sluitTijdensOverzetten();
    await antwoord();
    expect(venster().textContent).toContain('0 van 1 overgezet · nog 1 te doen');
    expect(venster().textContent).not.toContain('alles rond');
    expect(within(venster()).queryByRole('button', { name: 'Klaar' })).toBeNull();
    // De dienst van Anna is wel overgezet: de planning en de ruilen worden ververst, zoals anders.
    expect([fetchPlanning.mock.calls.length, fetchSwaps.mock.calls.length, refreshCoverageGaps.mock.calls.length]).toEqual([1, 1, 1]);
    // En de dienst van Bert kan daarna gewoon overgezet worden.
    await vul(keuze('2102'), DIRK.id);
    await tik('Zet over', venster());
    await antwoord();
    expect(wissels()).toEqual(['2101', '2102']);
    expect(venster().textContent).toContain('1 van 1 overgezet · alles rond');
  });

  it('mislukte het overzetten van de vorige melding, dan hoor je dat nog altijd, en de nieuwe melding blijft zoals ze was', async () => {
    const antwoord = await sluitTijdensOverzetten();
    await antwoord({ error: 'Deze dienst staat niet meer bij Anna.' }, 409);
    expect(toasts).toEqual([expect.objectContaining({ tone: 'error', message: expect.stringContaining('Overzetten') })]);
    expect(venster().textContent).toContain('0 van 1 overgezet · nog 1 te doen');
  });

  it('een voorstel van de vorige melding vult niets in bij de volgende, en die kan meteen zelf een voorstel vragen', async () => {
    voorstel = [{ date: VANDAAG, code: '2101', samenvatting: 'Dirk past.', passend: [{ id: DIRK.id, name: DIRK.name }] }];
    await teken({ shifts: DIENSTEN });
    const antwoord = houdTegen('/api/coverage-advisor/batch');
    await meldZiek(ANNA);
    await tik('Stel kandidaten voor', venster());
    await tik('Later doen (1 blijven open)', venster());
    await meldZiek(ANNA);
    // De knop wacht niet op het antwoord van de vorige melding.
    expect(within(venster()).getByRole<HTMLButtonElement>('button', { name: 'Stel kandidaten voor' }).disabled).toBe(false);
    await antwoord({ items: voorstel });
    expect(veld(keuze('2101')).value).toBe('');
    expect(venster().textContent).not.toContain('Dirk past.');
    await tik('Stel kandidaten voor', venster());
    await antwoord({ items: voorstel });
    expect(veld(keuze('2101')).value).toBe(DIRK.id);
  });

  it('een voorstel dat mislukt: Opnieuw proberen geldt alleen zolang die melding openstaat', async () => {
    await teken({ shifts: DIENSTEN });
    const antwoord = houdTegen('/api/coverage-advisor/batch');
    await meldZiek(ANNA);
    await tik('Stel kandidaten voor', venster());
    await antwoord({ error: 'Even niet' }, 500);
    const [melding] = toasts as unknown as { action: { run: () => void } }[];
    await tik('Later doen (1 blijven open)', venster());
    await meldZiek(BERT);
    const voor = verzoeken.length;
    await act(async () => { melding.action.run(); });
    expect(verzoeken.length).toBe(voor);
  });

  it('gesloten terwijl de melding zelf nog vertrok: het late antwoord opent geen stap 2 en laat het volgende formulier staan', async () => {
    const klaar: ((gelukt: boolean) => void)[] = [];
    reportSick.mockImplementationOnce(() => new Promise<boolean>((los) => { klaar.push(los); }));
    await teken({ shifts: DIENSTEN });
    await meldZiek(ANNA);
    await tik('Sluiten', venster());
    await tik('Niet bewaren');
    await tik('Ziek melden');
    await vul(/^Chauffeur/, BERT.id);
    await act(async () => { klaar[0](true); });
    expect(titel()).toBe('Ziekmelding registreren');
    expect(veld(/^Chauffeur/).value).toBe(BERT.id);
    // De tweede melding gaat daarna gewoon door, met haar eigen dienst.
    await tik('Ziekmelding registreren', venster());
    expect(reportSick).toHaveBeenCalledTimes(2);
    expect(venster().textContent).toContain('Dienst 2102');
  });
});

describe('Dashboard van de staf, de tegels', () => {
  const tegels = () => [...document.querySelectorAll('.kpi-tegel')].map((tegel) => tegel.textContent);
  const gegevens = {
    shifts: [dienst('s1', ANNA, '2101'), dienst('s2', BERT, '2102', MORGEN, '05:10', '12:00'), dienst('s3', DIRK, '2103', VANDAAG, '12:00', '20:00')],
    leaveRequests: [verlof('v1', DIRK, { type: 'ziekte' }), verlof('v2', ELS, { startDate: MORGEN, endDate: MORGEN })],
    diversions: [{ id: 'o1', line: '1', title: 'Markt', description: '', startDate: '2026-12-01' }, { id: 'o2', line: '2', title: 'Kerk', description: '', startDate: '2027-02-01' }],
  };

  it('vandaag en morgen: elke tegel telt voor de gekozen dag', async () => {
    await teken(gegevens);
    expect(tegels()).toEqual([
      'Chauffeurs actief1nu aan het rijden', 'Vandaag ingepland2 / 5waarvan 1 afwezig gemeld', 'Beschikbaar3vrij en inzetbaar vandaag',
      'Vandaag afwezig11 ziek · 0 verlof', 'Omleidingen1actieve omleiding',
    ]);
    await tik('Morgen');
    expect(tegels()).toEqual([
      'Eerste start morgen05:10Bert Voorbeeld · dienst 2102', 'Morgen ingepland1 / 5chauffeurs met dienst', 'Beschikbaar3vrij en inzetbaar morgen',
      'Morgen afwezig10 ziek · 1 verlof', 'Omleidingen1actieve omleiding',
    ]);
  });

  it('elke tegel opent haar eigen venster, en Omleidingen gaat naar het scherm', async () => {
    const onNavigate = await teken(gegevens);
    const open: [string, string][] = [['Chauffeurs actief', 'Chauffeurs actief'], ['Vandaag ingepland', 'Vandaag ingepland'], ['Beschikbaar', 'Beschikbare chauffeurs'], ['Vandaag afwezig', 'Vandaag afwezig']];
    for (const [tegel, naam] of open) {
      await tik(new RegExp(`^${tegel}`));
      expect(titel()).toBe(naam);
      await tik('Sluiten', venster());
      expect(vensters()).toEqual([]);
    }
    // Escape sluit het venster ook, en laat de rest staan.
    await tik(/^Beschikbaar/);
    expect(vensters()).toHaveLength(1);
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: 'Escape' }); });
    expect(vensters()).toEqual([]);
    expect(onNavigate).not.toHaveBeenCalled();
    await tik(/^Omleidingen/);
    expect(onNavigate.mock.calls).toEqual([['omleidingen']]);
  });

  it('Beschikbaar: wie vrij is, met zijn nummer als belknop. Wie op het maandbord bezet is, staat er niet bij', async () => {
    bord = { [ELS.id]: { [VANDAAG]: { code: 'OPL', kind: 'service', label: 'Opleiding' } } };
    await teken(gegevens);
    await tik(/^Beschikbaar/);
    expect(venster().textContent).toContain('vandaag (ma 21 dec) · 2 chauffeurs');
    expect(within(venster()).getAllByRole('listitem').map((rij) => rij.textContent)).toEqual(['Bert Voorbeeldgeen nummer bekend', 'Celia Voorbeeld0470 11 22 33']);
    expect(within(venster()).getAllByRole('link').map((link) => [link.getAttribute('aria-label'), link.getAttribute('href')])).toEqual([['Bel Celia Voorbeeld', 'tel:0470112233']]);
  });

  it('Afwezig: ziekte en verlof uit het portaal en van het maandbord, en de weg naar de kalender', async () => {
    bord = { [CELIA.id]: { [VANDAAG]: { code: 'bv', kind: 'leave', label: 'Verlof' } } };
    const onNavigate = await teken(gegevens);
    await tik(/^Vandaag afwezig/);
    expect(venster().textContent).toContain('vandaag (ma 21 dec) · 2 collega\'s');
    expect(within(venster()).getAllByRole('listitem').map((rij) => rij.textContent)).toEqual(['Dirk VoorbeeldZiek', 'Celia VoorbeeldVerlof']);
    await tik('Volledige kalender openen', venster());
    expect(vensters()).toEqual([]);
    expect(onNavigate.mock.calls).toEqual([['verlof-kalender']]);
  });

  it('met Morgen tonen ook de vensters de gekozen dag', async () => {
    await teken(gegevens);
    await tik('Morgen');
    const open: [RegExp, string, string][] = [
      [/^Eerste start morgen/, 'Morgen ingepland', 'di 22 dec · 1 chauffeur'], [/^Morgen ingepland/, 'Morgen ingepland', 'di 22 dec · 1 chauffeur'],
      [/^Beschikbaar/, 'Beschikbare chauffeurs', 'di 22 dec · 3 chauffeurs'], [/^Morgen afwezig/, 'Morgen afwezig', 'di 22 dec · 1 collega'],
    ];
    for (const [tegel, naam, dag] of open) {
      await tik(tegel);
      expect([titel(), venster().textContent!.includes(dag)]).toEqual([naam, true]);
      await tik('Sluiten', venster());
    }
  });

  it('zonder planning of zonder chauffeurs staat er wat de volgende stap is, anders niet', async () => {
    const stappen = () => ['Nog geen planning geladen', 'Nog geen chauffeurs'].filter((tekst) => document.body.textContent!.includes(tekst));
    await teken();
    expect(stappen()).toEqual([]);
    cleanup();
    let onNavigate = await teken({ shifts: [] });
    expect(stappen()).toEqual(['Nog geen planning geladen']);
    await tik('Planning importeren');
    expect(onNavigate.mock.calls).toEqual([['beheer-roosters']]);
    cleanup();
    onNavigate = await teken({ users: [BAAS] });
    expect(stappen()).toEqual(['Nog geen chauffeurs']);
    await tik('Naar Gebruikers');
    expect(onNavigate.mock.calls).toEqual([['gebruikers']]);
  });

  it('volgt de eigen volgorde en laat weg wat iemand verborg', async () => {
    const dashboardVoorkeuren = { verborgen: ['omleidingen', 'beschikbaar', 'deze-week'], volgorde: ['afwezig', 'ingepland', 'chauffeurs-actief'] };
    window.localStorage.setItem('vhb-dashboard-voorkeuren-kijker', JSON.stringify(dashboardVoorkeuren));
    await teken(gegevens, { dashboardVoorkeuren } as Partial<User>);
    expect(tegels().map((tekst) => /^\D+/.exec(tekst!)?.[0])).toEqual(['Vandaag afwezig', 'Vandaag ingepland', 'Chauffeurs actief']);
    expect(screen.queryByRole('heading', { name: 'Deze week' })).toBeNull();
    // Drie tegels verdelen de rij anders dan vijf, zonder gat.
    const klassen = stripKlassen(3);
    expect(document.querySelector('.kpi-raster')!.className).toBe(klassen.raster);
    expect([...document.querySelectorAll('.kpi-tegel')].map((tegel, i) => tegel.className.endsWith(klassen.tegels[i]))).toEqual([true, true, true]);
  });

  it('zolang de omleidingen nog laden, staat er geen cijfer', async () => {
    await teken({ ...gegevens, diversionsGeladen: false });
    expect(tegels()[4]).toBe('Omleidingen–omleidingen laden');
  });
});

describe('Dashboard van de staf, de panelen', () => {
  const paneel = (naam: string) => screen.getByRole('heading', { name: naam }).closest<HTMLElement>('.surface-card')!;

  it('Open taken: elke rij brengt je naar de plek waar je beslist, bij het juiste record', async () => {
    const onNavigate = await teken({
      shifts: [dienst('s1', ANNA, '2101'), dienst('s2', DIRK, '2103', MORGEN), dienst('s3', DIRK, '2104', '2026-12-24')],
      leaveRequests: [
        verlof('v1', ANNA, { type: 'ziekte' }), verlof('v2', DIRK, { startDate: MORGEN, endDate: '2026-12-24' }),
        verlof('v3', CELIA, { status: 'pending', startDate: '2027-01-04', endDate: '2027-01-05' }),
      ],
      swaps: [ruil('r1', {}), ruil('r2', { swapType: 'overname', targetDriverId: undefined, reason: 'Trouwfeest' })],
      vervaldata: [{ userId: 'c5', soort: 'code95', validUntil: '2026-12-31' }],
      pendingDevices: [{ userId: 'c2', name: 'Telefoon', createdAt: '2026-12-21T09:00:00.000Z' }],
      coverageDays: [{ date: MORGEN, expected: 3, missing: ['2201', '2202'] }],
      planningMatrixHistory: [{ id: 'i1', createdAt: '2026-12-01T08:00:00.000Z', unknownCodes: ['XX'], unmatchedDrivers: [] }],
    });
    const rijen: [string | RegExp, ...unknown[]][] = [
      [/^Planning al 20 dagen niet bijgewerkt/, 'beheer-roosters'],
      [/^Planning geladen t\/m do 24 dec, nog 3 dagen/, 'beheer-roosters'],
      [/^Laatste import heeft aandachtspunten.*1 onbekende codes/, 'beheer-roosters'],
      [/^Code 95 · Els Voorbeeld.*Verloopt over 10 dagen/, 'vervaldata', ['c5']],
      [/^1 dienst nog niet herverdeeld, Anna Voorbeeld.*Ziekte · vandaag \(ma 21 dec\) \(2101\)/, 'ziekte', ['v1']],
      [/^2 diensten nog niet herverdeeld, Dirk Voorbeeld/, 'bezetting', ['2026-12', MORGEN]],
      [/^2 open diensten, di 22 dec.*Dienst 2201, 2202/, 'dekking', ['2026-12', MORGEN]],
      [/^Toestel wacht op goedkeuring · Bert Voorbeeld/, 'toestellen'],
      [/^Verlofaanvraag · Celia Voorbeeld/, 'verlof', ['v3']],
      [/^Dienstruil · Anna Voorbeeld → Bert Voorbeeld/, 'ruil-verzoeken', ['r1']],
      [/^Overname · Anna Voorbeeld.*Trouwfeest/, 'ruil-verzoeken', ['r2']],
      ['Volledig overzicht', 'werkvoorraad'],
    ];
    expect(within(paneel('Open taken')).getAllByRole('button')).toHaveLength(rijen.length);
    for (const [naam] of rijen) await tik(naam, paneel('Open taken'));
    expect(onNavigate.mock.calls).toEqual(rijen.map(([, ...doel]) => doel));
    expect(paneel('Open taken').textContent).toContain('13 items');
  });

  it('Open taken: meer dan het paneel toont, dan noemt de knop het hele aantal, en zonder taken staat er dat alles in orde is', async () => {
    await teken({ leaveRequests: [1, 2, 3, 4, 5].map((n) => verlof(`v${n}`, CELIA, { status: 'pending', startDate: '2027-01-04', endDate: '2027-01-04' })) });
    expect(within(paneel('Open taken')).getAllByRole('button')).toHaveLength(5);
    expect(within(paneel('Open taken')).getByRole('button', { name: 'Alle 5 bekijken' })).toBeTruthy();
    cleanup();
    await teken({ pendingDevices: ['c1', 'c2', 'c3', 'c4'].map((userId) => ({ userId, name: 'Telefoon', createdAt: '2026-12-21T09:00:00.000Z' })) });
    expect(within(paneel('Open taken')).getAllByRole('button').map((knop) => knop.textContent!.slice(0, 7))).toEqual(['Toestel', 'Toestel', 'Toestel', 'Alle 4 ']);
    cleanup();
    await teken();
    expect(paneel('Open taken').textContent).toBe('Open takenAlles okGeen open taken of openstaande diensten.');
  });

  it('Deze week: een cel per dag met wat er open staat, en na het einde van de planning geen oordeel', async () => {
    const dagen = [VANDAAG, MORGEN, '2026-12-23', '2026-12-24'].map((date, i) => ({ date, expected: 2, missing: i === 1 ? ['2201', '2202'] : [] }));
    const onNavigate = await teken({ coverageDays: dagen, dekkingTot: '2026-12-24' });
    expect(within(paneel('Deze week')).getAllByRole('listitem').map((dag) => dag.title)).toEqual([
      'vandaag (ma 21 dec) · gedekt', 'di 22 dec · open: 2201, 2202', 'wo 23 dec · gedekt', 'do 24 dec · gedekt',
      'vr 25 dec · geen planning', 'za 26 dec · geen planning', 'zo 27 dec · geen planning',
    ]);
    expect(paneel('Deze week').textContent).toContain('2 open');
    await tik('Openstaande diensten', paneel('Deze week'));
    expect(onNavigate.mock.calls).toEqual([['dekking']]);
    // De schakelaar Morgen kijkt vooruit voor de tegels, de week begint altijd vandaag.
    await tik('Morgen');
    const dagen2 = within(paneel('Deze week')).getAllByRole('listitem').map((dag) => dag.title);
    expect([dagen2.length, dagen2[0], dagen2.at(-1)]).toEqual([7, 'vandaag (ma 21 dec) · gedekt', 'zo 27 dec · geen planning']);
  });

  it('Deze week: laden, en nog niets ingesteld', async () => {
    await teken({ coverageDays: null });
    expect(paneel('Deze week').textContent).toContain('laden…');
    expect(within(paneel('Deze week')).getByRole('status', { name: 'Dekking wordt geladen' })).toBeTruthy();
    cleanup();
    const onNavigate = await teken({ coverageDays: [] });
    await tik('Verwachte diensten instellen', paneel('Deze week'));
    expect(onNavigate.mock.calls).toEqual([['dekking']]);
  });

  it('Recente updates: de nieuwste drie, de nieuwste eerst, ook over de maandgrens en met een oude datumvorm', async () => {
    const update = (id: string, date: string) => ({ id, date, title: `Bericht ${id}`, content: 'x', isUrgent: false });
    // Zo komen ze van de server: op id, de oudste eerst.
    const updates = [update('1', '2026-09-21'), update('2', '2/10/2026'), update('3', '14/10/2026'), update('4', '30/11/2026'), update('5', '30/11/2026')];
    const onNavigate = await teken({ updates }, { role: 'planner' });
    const rijen = () => within(paneel('Recente updates')).getAllByRole('button').map((k) => k.textContent).filter((t) => t?.startsWith('Bericht'));
    expect(rijen()).toEqual(['Bericht 530/11/2026', 'Bericht 430/11/2026', 'Bericht 314/10/2026']);
    // De lijst van de app zelf blijft staan zoals ze binnenkwam.
    expect(updates.map((u) => u.id)).toEqual(['1', '2', '3', '4', '5']);
    await tik(/^Bericht 5/, paneel('Recente updates'));
    expect(onNavigate.mock.calls).toEqual([['updates']]);
  });

  it('tijdens het laden staat er een skelet zonder knoppen, met evenveel tegels', async () => {
    await teken({ isInitialLoad: true });
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(document.querySelectorAll('.kpi-raster > *')).toHaveLength(5);
  });
});
