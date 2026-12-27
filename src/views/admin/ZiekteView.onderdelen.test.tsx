import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { LeaveRequest, Shift, User } from '../../types';
import type { VerlofOpdracht } from '../../lib/verlofOpdracht';

/**
 * Het scherm Ziekte bestaat uit hooks en vensters die elkaar dingen doorgeven
 * (src/components/ziekte/). Deze tests lopen langs het echte scherm en leggen vast
 * wat er bij dat doorgeven kan misgaan: welke stap eerst komt, wat blijft staan en
 * wat bij een andere melding weg hoort te zijn. Vaste klok: maandag 21 december
 * 2026, 11 uur. Alle gegevens zijn verzonnen.
 */
const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));
vi.mock('../../lib/api', () => ({
  apiFetch: apiFetchMock,
  apiJson: async (url: string, init?: RequestInit) => (await apiFetchMock(url, init)).json(),
  apiLijst: async (url: string, init?: RequestInit) => { const response = await apiFetchMock(url, init); return { response, data: await response.json() }; },
}));

import { ZiekteView } from './ZiekteView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

const VANDAAG = '2026-12-21';
const DINSDAG = '2026-12-22';
const WOENSDAG = '2026-12-23';
const persoon = (id: string, name: string, role: User['role'] = 'chauffeur', extra: Partial<User> = {}): User => ({ id, name, role, employeeId: id, isActive: true, ...extra });
const BEHEER = persoon('beheer', 'Test Beheerder', 'admin', { email: 'beheer@voorbeeld.test' });
const PLANNER = persoon('planner', 'Test Planner', 'planner', { email: 'planner@voorbeeld.test' });
const USERS = [
  BEHEER, PLANNER,
  persoon('c2', 'Bert Voorbeeld', 'chauffeur', { email: 'bert@voorbeeld.test' }),
  persoon('c1', 'Anna Voorbeeld', 'chauffeur', { email: 'anna@voorbeeld.test' }),
  persoon('c3', 'Celia Voorbeeld'),
  persoon('c4', 'Dirk Voorbeeld', 'chauffeur', { isActive: false }),
];
const melding = (id: string, userId: string, extra: Partial<LeaveRequest> = {}) => ({ id, userId, type: 'ziekte', status: 'approved', startDate: VANDAAG, endDate: WOENSDAG, createdAt: '2026-12-21T06:00:00.000Z', ...extra }) as LeaveRequest;
const ANNA = melding('z1', 'c1', { comment: 'Belde om zes uur.' });
const BERT = melding('z2', 'c2');
const dienst = (id: string, line: string, date: string, driverId = 'c1') => ({ id, driverId, line, date, startTime: '06:00', endTime: '14:00', busNumber: '' }) as Shift;
const DIENSTEN = [dienst('d1', '2101', DINSDAG), dienst('d2', '2607', WOENSDAG)];
const reeks = (userId: string, naam: string, van: string, tot: string) => ({ userId, naam, van, tot, dagen: 1, actief: true });

/** Alles wat gebeurt, in de volgorde waarin het gebeurt. */
let stappen: string[];
let toasts: Array<{ message: string; tone: string; action?: { label: string; run: () => void }; opties?: unknown }>;
let reeksen: ReturnType<typeof reeks>[];
/** Het antwoord op een dienstwissel; een test kan het laten wachten of weigeren. */
let wisselAntwoord: (body: { line: string }) => Response | Promise<Response>;
const onthoudToast = (e: Event) => { const { detail } = e as CustomEvent<(typeof toasts)[number]>; toasts.push(detail); stappen.push(`melding: ${detail.message}`); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T10:00:00Z') });
  window.history.replaceState(null, '', '/beheer/ziekte');
  stappen = []; toasts = []; reeksen = [];
  wisselAntwoord = () => Response.json({ success: true });
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === '/api/ziekte-zonder-registratie') { stappen.push('lees: ontbrekende registraties'); return Response.json({ reeksen }); }
    if (url.startsWith('/api/month-planning')) return Response.json({ month: '2026-12', dates: [], drivers: [], cells: {} });
    if (url === '/api/coverage-advisor/batch') return Response.json({ items: [{ date: DINSDAG, code: '2101', samenvatting: 'Celia past, 12 u rust.', passend: [{ id: 'c3', name: 'Celia Voorbeeld' }] }] });
    const body = JSON.parse(String(init?.body));
    stappen.push(`wissel: ${body.line} naar ${body.toDriverId}`);
    return wisselAntwoord(body);
  });
  window.addEventListener('vhb-toast', onthoudToast);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => {
  cleanup();
  window.removeEventListener('vhb-toast', onthoudToast);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

type Props = React.ComponentProps<typeof ZiekteView>;
const toon = async (extra: Partial<Props> = {}) => {
  const basis: Props = { user: BEHEER, users: USERS, leaveRequests: [ANNA, BERT], shifts: DIENSTEN, onSickReport: vi.fn(async () => true), onSave: vi.fn(async () => true), onShiftSwapped: vi.fn(async () => { stappen.push('ververs de planning'); }), ...extra };
  const { rerender } = render(<ZiekteView {...basis} />);
  await act(async () => {});
  return { opnieuw: (anders: Partial<Props>) => rerender(<ZiekteView {...basis} {...anders} />) };
};
const knop = (naam: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name: naam });
const klik = (naam: string | RegExp) => act(async () => { fireEvent.click(knop(naam)); });
const detail = () => screen.queryAllByRole('dialog').find((d) => d.textContent?.includes('Ziekteperiode'));
const open = (naam: string) => klik(new RegExp(`^Bekijk ziekmelding van ${naam}`));
const detailDicht = () => vi.waitFor(() => expect(detail()).toBeUndefined(), { timeout: 2000 });
const sluit = async () => { await act(async () => { fireEvent.click(within(detail()!).getAllByRole('button', { name: 'Sluiten' })[0]); }); };
const datum = (label: RegExp, waarde: string) => { const veld = screen.getByRole('textbox', { name: label }); fireEvent.change(veld, { target: { value: waarde } }); fireEvent.blur(veld); };
const keuze = (nummer: string) => screen.getByRole<HTMLSelectElement>('combobox', { name: new RegExp(`^Vervanger voor dienst ${nummer}`) });
const kiesVervanger = async (nummer: string, id: string) => {
  await vi.waitFor(() => expect(keuze(nummer).disabled).toBe(false), { timeout: 3000 });
  fireEvent.change(keuze(nummer), { target: { value: id } });
};
/** Een belofte die de test zelf laat aflopen. */
const poort = <T,>() => { let los!: (v: T) => void; const klaar = new Promise<T>((r) => { los = r; }); return { klaar, los: (v: T) => act(async () => { los(v); }) }; };
const opdrachtVan = (onSave: unknown, nr = 0) => (onSave as ReturnType<typeof vi.fn>).mock.calls[nr][0] as VerlofOpdracht;

describe('Ziekte: een foutieve melding verwijderen', () => {
  it('bewaart eerst, toont dan de melding met de weg terug, en sluit pas daarna', async () => {
    const wacht = poort<boolean>();
    const onSave = vi.fn(() => { stappen.push('bewaar'); return wacht.klaar; });
    await toon({ onSave });
    await open('Anna Voorbeeld');
    stappen = [];
    await klik(/^Melding verwijderen/);
    // Onderweg: het detail blijft open en elke knop die schrijft staat uit.
    expect(stappen).toEqual(['bewaar']);
    expect([knop(/^Melding verwijderen/).disabled, knop(/^Hersteld/).disabled, detail() !== undefined]).toEqual([true, true, true]);
    await wacht.los(true);
    expect(stappen).toEqual(['bewaar', 'melding: Ziekmelding van Anna Voorbeeld verwijderd.']);
    expect(toasts[0]).toMatchObject({ tone: 'success', action: { label: 'Ongedaan maken' }, opties: { ongedaan: true } });
    await detailDicht();
    expect(opdrachtVan(onSave)([ANNA, BERT])).toEqual([BERT]);
  });

  it('zet met Ongedaan maken dezelfde melding terug, ook naast verlof dat het scherm al toonde', async () => {
    const verlof = melding('v1', 'c1', { type: 'betaald_verlof', startDate: DINSDAG, endDate: DINSDAG });
    const onSave = vi.fn(async () => true);
    await toon({ leaveRequests: [ANNA, BERT, verlof], onSave });
    await open('Anna Voorbeeld');
    await klik(/^Melding verwijderen/);
    await act(async () => { toasts[0].action!.run(); });
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(opdrachtVan(onSave, 1)([BERT, verlof])).toEqual([BERT, verlof, ANNA]);
  });

  it('laat het detail open staan zonder melding als het bewaren mislukt', async () => {
    const onSave = vi.fn(async () => false);
    await toon({ onSave });
    await open('Anna Voorbeeld');
    await klik(/^Melding verwijderen/);
    expect([onSave.mock.calls.length, toasts.length, detail() !== undefined, knop(/^Melding verwijderen/).disabled]).toEqual([1, 0, true, false]);
  });

  it('vertrekt zelf nergens heen: het scherm vraagt alleen lijsten op', async () => {
    await toon();
    await open('Anna Voorbeeld');
    await klik(/^Melding verwijderen/);
    await detailDicht();
    const verzoeken = apiFetchMock.mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${String(url).split('?')[0]}`);
    expect(verzoeken.filter((v) => !['GET /api/month-planning', 'GET /api/ziekte-zonder-registratie'].includes(v))).toEqual([]);
  });

  it('bewaart niets meer als een collega de melding intussen wegnam', async () => {
    const onSave = vi.fn(async () => true);
    const { opnieuw } = await toon({ onSave });
    await open('Anna Voorbeeld');
    opnieuw({ onSave, leaveRequests: [BERT] });
    expect(detail()).toBeDefined();
    await klik(/^Melding verwijderen/);
    await detailDicht();
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText(/ziekmelding.*(niet|weg)/i)).toBeTruthy();
  });
});

describe('Ziekte: de einddatum bijstellen', () => {
  it('zet bij hersteld de einddatum op vandaag en sluit daarna', async () => {
    const onSave = vi.fn(async () => true);
    await toon({ onSave });
    await open('Anna Voorbeeld');
    await klik(/^Hersteld/);
    await detailDicht();
    expect(opdrachtVan(onSave)([ANNA, BERT])).toEqual([{ ...ANNA, endDate: VANDAAG }, BERT]);
  });

  it('bewaart de gekozen datum, en houdt rekening met verlof dat het scherm al toonde', async () => {
    const wacht = poort<boolean>();
    const verlof = melding('v1', 'c1', { type: 'betaald_verlof', startDate: '2026-12-24', endDate: '2026-12-24' });
    const onSave = vi.fn(() => wacht.klaar);
    await toon({ leaveRequests: [ANNA, verlof], onSave });
    await open('Anna Voorbeeld');
    datum(/^Ziek tot en met/, '28/12/2026');
    await klik('Opslaan');
    expect([knop('Opslaan').disabled, knop(/^Melding verwijderen/).disabled]).toEqual([true, true]);
    await wacht.los(true);
    await detailDicht();
    expect(opdrachtVan(onSave)([ANNA, verlof])).toEqual([{ ...ANNA, endDate: '2026-12-28' }, verlof]);
  });

  it('vraagt bij het sluiten eerst of een gewijzigde datum weg mag', async () => {
    await toon();
    await open('Anna Voorbeeld');
    datum(/^Ziek tot en met/, '28/12/2026');
    await sluit();
    expect(screen.getByText('Wijzigingen niet bewaren?')).toBeTruthy();
    expect(detail()).toBeDefined();
  });

  it('begint bij elke melding met haar eigen einddatum', async () => {
    await toon({ leaveRequests: [ANNA, { ...BERT, endDate: DINSDAG }] });
    const einde = () => screen.getByRole<HTMLInputElement>('textbox', { name: /^Ziek tot en met/ }).value;
    await open('Anna Voorbeeld');
    expect(einde()).toBe('23/12/2026');
    await sluit();
    await detailDicht();
    await open('Bert Voorbeeld');
    expect(einde()).toBe('22/12/2026');
  });

  it('opent langs een link alleen een ziekmelding, nooit gewoon verlof', async () => {
    const verlof = melding('v1', 'c1', { type: 'betaald_verlof' });
    window.history.replaceState(null, '', '/beheer/ziekte/v1');
    await toon({ leaveRequests: [ANNA, BERT, verlof] });
    expect(screen.getByText('Deze ziekmelding is niet beschikbaar')).toBeTruthy();
    expect(detail()).toBeUndefined();
  });

  it('toont de blokken in een vaste volgorde, met verwijderen onderaan', async () => {
    await toon();
    await open('Anna Voorbeeld');
    const tekst = detail()!.textContent!;
    const plaatsen = ['Belde om zes uur.', 'Ziek tot en met', 'Hersteld, vandaag', 'Nog op naam (2)', 'Dienst 2101', 'Dienst 2607', 'Melding verwijderen'].map((t) => tekst.indexOf(t));
    expect(plaatsen).not.toContain(-1);
    expect([...plaatsen].sort((a, b) => a - b)).toEqual(plaatsen);
  });
});

describe('Ziekte: diensten overzetten vanuit het detail', () => {
  it('meldt eerst dat de dienst overgezet is en ververst dan de planning', async () => {
    const wacht = poort<Response>();
    wisselAntwoord = () => wacht.klaar;
    await toon();
    await open('Anna Voorbeeld');
    await kiesVervanger('2101', 'c3');
    stappen = [];
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Zet over' })[0]); });
    // Alleen de rij die loopt zegt Bezig.
    expect([screen.getAllByRole('button', { name: 'Bezig…' }).length, screen.getAllByRole('button', { name: 'Zet over' }).length]).toEqual([1, 1]);
    await wacht.los(Response.json({ success: true }));
    expect(stappen).toEqual(['wissel: 2101 naar c3', 'melding: Dienst 2101 overgezet naar Celia Voorbeeld.', 'ververs de planning']);
  });

  it('onthoudt een gekozen vervanger als het detail dicht en weer open gaat', async () => {
    await toon();
    await open('Anna Voorbeeld');
    await kiesVervanger('2101', 'c3');
    await sluit();
    await detailDicht();
    await open('Anna Voorbeeld');
    await vi.waitFor(() => expect(keuze('2101').disabled).toBe(false), { timeout: 3000 });
    expect([keuze('2101').value, keuze('2607').value]).toEqual(['c3', '']);
  });

  it('stelt pas kandidaten voor als de keuzelijsten hun namen hebben', async () => {
    const wacht = poort<void>();
    const gewoon = apiFetchMock.getMockImplementation()!;
    apiFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/month-planning')) await wacht.klaar;
      return gewoon(url, init);
    });
    await toon();
    await open('Anna Voorbeeld');
    expect([knop('Stel kandidaten voor').disabled, keuze('2101').disabled, keuze('2101').textContent]).toEqual([true, true, 'Kandidaten laden…']);
    await wacht.los();
    await vi.waitFor(() => expect(knop('Stel kandidaten voor').disabled).toBe(false), { timeout: 3000 });
    expect(keuze('2101').disabled).toBe(false);
  });

  it('telt in de bevestiging alleen wat gekozen is, en zet dan alles na elkaar over', async () => {
    await toon();
    await open('Anna Voorbeeld');
    await kiesVervanger('2607', 'c2');
    await klik('Verdeel alles (1)');
    expect(screen.getByText(/^1 diensten van Anna Voorbeeld worden in één keer overgezet/)).toBeTruthy();
    fireEvent.change(keuze('2101'), { target: { value: 'c3' } });
    expect(screen.getByText(/^2 diensten van Anna Voorbeeld/)).toBeTruthy();
    stappen = [];
    await klik('Verdeel alles');
    await vi.waitFor(() => expect(stappen).toContain('ververs de planning'));
    expect(stappen).toEqual(['wissel: 2101 naar c3', 'wissel: 2607 naar c2', 'melding: 2 van 2 diensten herverdeeld.', 'ververs de planning']);
  });

  it('toont een geweigerde dienst in haar rij, en begint bij een andere melding zonder fouten en advies', async () => {
    wisselAntwoord = ({ line }) => (line === '2101' ? Response.json({ error: 'Celia rijdt die dag al.' }, { status: 409 }) : Response.json({ success: true }));
    await toon();
    await open('Anna Voorbeeld');
    await kiesVervanger('2607', 'c2');
    await klik('Stel kandidaten voor');
    await vi.waitFor(() => expect(keuze('2101').value).toBe('c3'), { timeout: 3000 });
    expect(detail()!.textContent).toContain('Celia past, 12 u rust.');
    await klik('Verdeel alles (2)');
    await klik('Verdeel alles');
    await vi.waitFor(() => expect(detail()!.textContent).toContain('Celia rijdt die dag al.'));
    await sluit();
    await detailDicht();
    await open('Bert Voorbeeld');
    await sluit();
    await detailDicht();
    await open('Anna Voorbeeld');
    expect(detail()!.textContent).not.toContain('Celia rijdt die dag al.');
    expect(detail()!.textContent).not.toContain('Celia past');
  });

  it('raakt één wissel niet bewaard, dan gaat de volgende gewoon door en staat de melding in de juiste rij', async () => {
    const NIET_BEWAARD = 'De wissel kon niet bewaard worden. Er is niets overgezet. Vernieuw de pagina en probeer opnieuw.';
    wisselAntwoord = ({ line }) => (line === '2101' ? Response.json({ error: NIET_BEWAARD }, { status: 409 }) : Response.json({ success: true }));
    await toon();
    await open('Anna Voorbeeld');
    await kiesVervanger('2101', 'c3');
    await kiesVervanger('2607', 'c2');
    stappen = [];
    await klik('Verdeel alles (2)');
    await klik('Verdeel alles');
    await vi.waitFor(() => expect(stappen).toContain('ververs de planning'));
    expect(stappen).toEqual(['wissel: 2101 naar c3', 'wissel: 2607 naar c2', 'melding: 1 van 2 diensten herverdeeld, 1 mislukt, zie de rijen.', 'ververs de planning']);
    const melding = within(detail()!).getByText(NIET_BEWAARD);
    // De rij van een dienst is de kaart rond de melding: 2101 staat erin, 2607 niet.
    expect([melding.parentElement!.contains(keuze('2101')), melding.parentElement!.contains(keuze('2607'))]).toEqual([true, false]);
  });

  it('laat een planner het aan de beheerder vragen: de mail gaat nooit naar een chauffeur', async () => {
    const naar: string[] = [];
    const echt = window.location;
    vi.stubGlobal('location', new Proxy(echt, { get: (doel, sleutel) => { const v = Reflect.get(doel, sleutel, doel); return typeof v === 'function' ? v.bind(doel) : v; }, set: (_doel, sleutel, waarde) => { naar.push(`${String(sleutel)} ${decodeURIComponent(String(waarde))}`); return true; } }));
    await toon({ user: PLANNER });
    await open('Anna Voorbeeld');
    expect(screen.queryByRole('combobox', { name: /^Vervanger/ })).toBeNull();
    await klik('Vraag een admin');
    expect(naar).toHaveLength(1);
    expect(naar[0]).toMatch(/^href mailto:beheer@voorbeeld\.test\?subject=Diensten overzetten na ziekmelding Anna Voorbeeld&/);
    expect(naar[0]).toContain('- 2026-12-22: dienst 2101');
    expect(naar[0]).not.toContain('anna@voorbeeld.test');
  });
});

describe('Ziekte: iemand ziek melden', () => {
  it('kent alleen actieve chauffeurs, op naam, en meldt een fout bij het veld zonder iets te versturen', async () => {
    const onSickReport = vi.fn(async () => true);
    await toon({ onSickReport });
    await klik('Ziek melden');
    const lijst = screen.getByRole<HTMLSelectElement>('combobox', { name: /^Chauffeur/ });
    expect([...lijst.options].map((o) => o.textContent)).toEqual(['Kies een chauffeur…', 'Anna Voorbeeld', 'Bert Voorbeeld', 'Celia Voorbeeld']);
    await klik('Ziekmelding registreren');
    expect(screen.getByText('Kies de chauffeur die ziek is.')).toBeTruthy();
    fireEvent.change(lijst, { target: { value: 'c3' } });
    expect(screen.queryByText('Kies de chauffeur die ziek is.')).toBeNull();
    expect(onSickReport).not.toHaveBeenCalled();
  });

  it('vraagt bij het sluiten of de invoer weg mag, en opent daarna leeg', async () => {
    await toon();
    await klik('Ziek melden');
    fireEvent.change(screen.getByRole('combobox', { name: /^Chauffeur/ }), { target: { value: 'c3' } });
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: 'Sluiten' })[0]); });
    expect(screen.getByText('Wijzigingen niet bewaren?')).toBeTruthy();
    await klik('Niet bewaren');
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 2000 });
    await klik('Ziek melden');
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: /^Chauffeur/ }).value).toBe('');
  });
});

describe('Ziekte: wie in de planning ziek staat zonder registratie', () => {
  it('registreert die periode, zet de andere knoppen zolang uit, leest de lijst opnieuw en houdt ze open', async () => {
    reeksen = [reeks('c2', 'Bert Voorbeeld', '2026-12-14', '2026-12-15'), reeks('c3', 'Celia Voorbeeld', '2026-12-16', '2026-12-16')];
    const wacht = poort<boolean>();
    const onSickReport = vi.fn((p: { userId: string }) => { stappen.push(`meld: ${p.userId}`); return wacht.klaar; });
    await toon({ onSickReport });
    await klik('Registraties bekijken');
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Registreer ziekte' })[0]); });
    expect(onSickReport).toHaveBeenCalledWith({ userId: 'c2', startDate: '2026-12-14', endDate: '2026-12-15', comment: 'Stond als "ziek" in de planning-Excel.' });
    expect([knop('Bezig…').disabled, knop('Registreer ziekte').disabled]).toEqual([true, true]);
    reeksen = [reeksen[1]];
    await wacht.los(true);
    expect(stappen).toEqual(['lees: ontbrekende registraties', 'meld: c2', 'lees: ontbrekende registraties']);
    expect(screen.getByRole('heading', { name: '1 periode mist een registratie' })).toBeTruthy();
    expect(knop('Verbergen').getAttribute('aria-expanded')).toBe('true');
  });
});
