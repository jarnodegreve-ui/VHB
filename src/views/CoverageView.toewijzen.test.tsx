import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AppDataProvider } from '../app/AppDataContext';
import type { AppData } from '../app/useAppData';
import type { ToastEventDetail } from '../lib/ui';
import type { Shift, User } from '../types';
import type { Uitval } from '../../shared/coverageGaps';
import { CoverageView } from './CoverageView';

/**
 * Een openstaande dienst toewijzen, één tegelijk of alle diensten van een dag samen.
 * Elke test loopt langs het echte scherm, met verzonnen gegevens. Twee dagen met open
 * diensten, twee vensters en telkens een andere chauffeur: zo valt het op als een knop
 * de verkeerde dag, dienst of chauffeur meegeeft.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

const DONDERDAG = '2027-01-07';
const VRIJDAG = '2027-01-08';
const kandidaat = (id: string, name: string, extra: object = {}) => ({ id, name, rustVoor: 690, rustNa: null, dagenNaElkaar: 4, dagenDezeWeek: 1, dagenDezeMaand: 3, keren: 0, past: true, redenen: [], ...extra });
const ANNA = kandidaat('c1', 'Anna Voorbeeld');
const BERT = kandidaat('c2', 'Bert Voorbeeld', { rustVoor: null, dagenNaElkaar: 1, dagenDezeWeek: 2 });
const CELIA = kandidaat('c3', 'Celia Voorbeeld', { past: false, redenen: ['maar 7u30 rust na dienst 2101', 'zevende werkdag na elkaar'] });
const ADVIES = {
  segmenten: [{ startTime: '06:12', endTime: '09:30' }, { startTime: '15:41', endTime: '18:20' }],
  tijdenOnbekend: false, minRustUren: 8, maxDagenNaElkaar: 6, kandidaten: [ANNA, BERT, CELIA], kettingen: [], samenvatting: 'Anna past het best.',
};

/** Wat de server krijgt en wat ze antwoordt; een test vervangt alleen haar eigen antwoord. */
let verzoeken: { adres: string; inhoud?: unknown }[];
let antwoorden: Record<string, (inhoud: { serviceNumber: string }) => unknown>;
let open: Record<string, string[]>;
/** Wie een open dienst nog op naam heeft, per dag. */
let uitval: Record<string, Record<string, Uitval>>;
let toasts: string[];
const opToast = (e: Event) => { const { message, tone } = (e as CustomEvent<ToastEventDetail>).detail; toasts.push(`${tone}: ${message}`); };
const fout = (status: number, error: string) => new Response(JSON.stringify({ error }), { status, headers: { 'Content-Type': 'application/json' } });
const gevraagd = (deel: string) => verzoeken.filter((v) => v.adres.includes(deel));
const TOEWIJZEN = '/api/planning/assign-service';
const OVERZETTEN = '/api/admin/shift-swap';

beforeEach(() => {
  window.history.replaceState(null, '', '/openstaande-diensten/2027-01');
  verzoeken = []; toasts = []; uitval = {};
  open = { [DONDERDAG]: ['2102', '2607'], [VRIJDAG]: ['2203'] };
  antwoorden = {
    '/api/coverage-expectations': () => ({ services: ['2102', '2203', '2607'], dayTypes: [{ name: 'schooldag', services: ['2102', '2203', '2607'] }], weekdays: Array(7).fill('schooldag'), weekdayPeriods: [], overrides: [] }),
    '/api/coverage-gaps': () => ({ from: '', to: '', planningTot: null, days: Object.entries(open).map(([date, missing]) => ({ date, dayType: 'schooldag', expected: 3, covered: 3 - missing.length, missing: [...missing], ...(uitval[date] ? { uitval: uitval[date] } : {}) })) }),
    '/api/coverage-expectation-check': () => ({ afwijkingen: [] }),
    '/api/coverage-advisor/batch': () => ({ items: [{ date: DONDERDAG, code: '2102', samenvatting: 'Anna past op 2102.', passend: [ANNA, BERT] }, { date: DONDERDAG, code: '2607', samenvatting: 'Anna past op 2607.', passend: [ANNA, BERT] }] }),
    '/api/coverage-advisor': () => ADVIES,
    '/api/month-planning': () => ({ drivers: [], cells: {} }),
    [TOEWIJZEN]: () => ({ rows: 1 }),
    [OVERZETTEN]: () => ({ success: true }),
  };
  vi.stubGlobal('fetch', vi.fn(async (adres: string, init?: RequestInit) => {
    const inhoud = init?.body ? JSON.parse(String(init.body)) : undefined;
    verzoeken.push({ adres, inhoud });
    const uit = await antwoorden[adres.split('?')[0]]?.(inhoud);
    return uit instanceof Response ? uit : Response.json(uit ?? {});
  }));
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  window.addEventListener('vhb-toast', opToast);
});
afterEach(async () => {
  await act(async () => {});
  cleanup();
  window.removeEventListener('vhb-toast', opToast);
  vi.unstubAllGlobals();
});

const rust = () => act(async () => { await new Promise((klaar) => setTimeout(klaar, 0)); });
/** Laat het scherm verder werken tot dit klopt. */
const tot = (klopt: () => void) => vi.waitFor(async () => { await rust(); klopt(); });
const klik = async (knop: HTMLElement) => { await act(async () => { fireEvent.click(knop); }); await rust(); };
/** De vensters die open staan, het bovenste laatst. Een venster dat sluit telt niet meer mee. */
const vensters = () => screen.queryAllByRole('dialog').filter((v) => !v.closest('[inert]'));
const venster = () => within(vensters().at(-1)!);
const knop = (naam: string) => venster().getByRole<HTMLButtonElement>('button', { name: naam });
const tabel = () => screen.getByRole('table', { name: 'Openstaande diensten januari 2027' });
const rij = (datum: string) => within(tabel().querySelector<HTMLElement>(`tr[data-record="${datum}"]`)!);
const toon = async (data?: Partial<AppData>, isAdmin?: boolean) => {
  const scherm = (nu?: Partial<AppData>) => (nu ? <AppDataProvider value={nu as AppData}><CoverageView isAdmin={isAdmin} /></AppDataProvider> : <CoverageView isAdmin={isAdmin} />);
  const { rerender } = render(scherm(data));
  await tot(() => tabel());
  return { daarna: (nu: Partial<AppData>) => rerender(scherm(nu)) };
};
const tekst = () => vensters().at(-1)!.textContent;

describe('één openstaande dienst toewijzen', () => {
  it('vraagt het advies voor de dag en de dienst waarop je tikt, en toont het', async () => {
    let los!: (uit: unknown) => void;
    antwoorden['/api/coverage-advisor'] = () => new Promise((klaar) => { los = klaar; });
    await toon();
    await klik(rij(DONDERDAG).getByRole('button', { name: '2607' }));
    expect(gevraagd('/api/coverage-advisor').map((v) => v.adres)).toEqual([`/api/coverage-advisor?date=${DONDERDAG}&code=2607`]);
    expect(venster().getByRole('heading', { level: 2 }).textContent).toBe('Do 7 jan');
    expect(tekst()).toContain('Kandidaten voor dienst 2607');
    expect(tekst()).toContain('Advies berekenen…');
    await act(async () => { los(ADVIES); });
    await rust();
    expect(tekst()).not.toContain('Advies berekenen…');
    for (const zin of ['06:12–09:30 + 15:41–18:20', 'Anna past het best.', 'Voorstel, 2 passend', 'Anna VoorbeeldAdviesrust 11u30 · 4e werkdag op rij · 1 dag deze week · 3 deze maandWijs toe', 'Bert Voorbeeld2 dagen deze week · 3 deze maandWijs toe', 'Vrij, maar past niet, 1', 'Celia Voorbeeldmaar 7u30 rust na dienst 2101 · zevende werkdag na elkaarToch toewijzen', 'minstens 8u rust', 'maximaal 6 werkdagen na elkaar']) expect(tekst()).toContain(zin);
    expect(tekst()).not.toContain('heeft geen tijden');
    await klik(knop('Sluiten'));
    expect(vensters()).toHaveLength(0);
    expect(gevraagd(TOEWIJZEN)).toHaveLength(0);
  });

  it('wijst pas toe na de bevestiging, met de dag, de dienst en de chauffeur van die rij, en ververst dan de open diensten', async () => {
    await toon();
    await klik(rij(DONDERDAG).getByRole('button', { name: '2607' }));
    await klik(venster().getAllByRole('button', { name: 'Wijs toe' })[1]);
    expect(tekst()).toContain('Dienst 2607 op do 7 jan wordt toegewezen aan Bert Voorbeeld. De planning wordt meteen bijgewerkt en de chauffeur krijgt een melding.');
    await klik(knop('Annuleren'));
    expect(vensters()).toHaveLength(1);
    expect(gevraagd(TOEWIJZEN)).toHaveLength(0);

    await klik(venster().getAllByRole('button', { name: 'Wijs toe' })[1]);
    const keren = gevraagd('/api/coverage-gaps').length;
    open = { ...open, [DONDERDAG]: ['2102'] };
    await klik(knop('Toewijzen'));
    expect(gevraagd(TOEWIJZEN).map((v) => v.inhoud)).toEqual([{ date: DONDERDAG, serviceNumber: '2607', driverId: 'c2' }]);
    expect(toasts).toEqual(['success: Dienst 2607 toegewezen aan Bert Voorbeeld, de chauffeur krijgt een melding.']);
    expect(vensters()).toHaveLength(0);
    expect(gevraagd('/api/coverage-gaps')).toHaveLength(keren + 1);
    expect(rij(DONDERDAG).queryByRole('button', { name: '2607' })).toBeNull();
  });

  it('zegt bij een chauffeur die niet past waarom, en geeft die chauffeur mee', async () => {
    await toon();
    await klik(rij(VRIJDAG).getByRole('button', { name: '2203' }));
    await klik(knop('Toch toewijzen'));
    expect(tekst()).toContain('Dienst 2203 op vr 8 jan wordt toegewezen aan Celia Voorbeeld. Let op, dit wijkt af van het advies: maar 7u30 rust na dienst 2101, en zevende werkdag na elkaar. De planning');
    await klik(knop('Toewijzen'));
    expect(gevraagd(TOEWIJZEN).map((v) => v.inhoud)).toEqual([{ date: VRIJDAG, serviceNumber: '2203', driverId: 'c3' }]);
  });

  it('weigert de server, dan blijft het venster open met de reden in beeld; tijdens het wachten kan er niets anders', async () => {
    let los!: (uit: unknown) => void;
    antwoorden[TOEWIJZEN] = () => new Promise((klaar) => { los = klaar; });
    await toon();
    await klik(rij(DONDERDAG).getByRole('button', { name: '2102' }));
    const keren = gevraagd('/api/coverage-gaps').length;
    await klik(venster().getAllByRole('button', { name: 'Wijs toe' })[0]);
    await klik(knop('Toewijzen'));
    expect(knop('Bezig…').disabled).toBe(true);
    expect([knop('Wijs toe').disabled, knop('Toch toewijzen').disabled]).toEqual([true, true]);
    await act(async () => { los(fout(409, 'Anna rijdt die dag al dienst 2101.')); });
    await rust();
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatch(/^error: .*Anna rijdt die dag al dienst 2101\./);
    expect(tekst()).toContain('Kandidaten voor dienst 2102');
    expect(venster().getAllByRole<HTMLButtonElement>('button', { name: 'Wijs toe' }).map((k) => k.disabled)).toEqual([false, false]);
    // Zonder verbinding: hetzelfde, en opnieuw proberen kan.
    antwoorden[TOEWIJZEN] = () => { throw new TypeError('geen bereik'); };
    await klik(knop('Toch toewijzen'));
    await klik(knop('Toewijzen'));
    expect(toasts).toHaveLength(2);
    expect(toasts[1]).toMatch(/^error: Toewijzen/);
    expect(knop('Toch toewijzen').disabled).toBe(false);
    expect(gevraagd('/api/coverage-gaps')).toHaveLength(keren);
  });

  it('past niemand rechtstreeks, dan toont het de weg via een ruil en zegt het dat de uren ontbreken', async () => {
    antwoorden['/api/coverage-advisor'] = () => ({ ...ADVIES, segmenten: [], tijdenOnbekend: true, kandidaten: [CELIA], kettingen: [{ vanId: 'c4', vanNaam: 'Dirk Voorbeeld', viaCode: '2405', viaTijden: '05:00–13:00', naarId: 'c5', naarNaam: 'Els Voorbeeld' }] });
    await toon();
    await klik(rij(VRIJDAG).getByRole('button', { name: '2203' }));
    for (const zin of ['Dienst 2203 heeft geen tijden in het dienstoverzicht', 'Niemand bij wie deze dienst zonder meer past', 'Via een ruil, 1 optie', 'Els Voorbeeld neemt dienst 2405 (05:00–13:00) over van Dirk Voorbeeld, dan kan Dirk Voorbeeld dienst 2203 rijden.', 'wijs daarna dienst 2203 hier toe']) expect(tekst()).toContain(zin);
    expect(tekst()).not.toContain('Voorstel,');
  });

  it('is er niemand vrij of komt het advies niet, dan zegt het dat, en een volgende dienst begint opnieuw', async () => {
    const trage: ((uit: unknown) => void)[] = [];
    antwoorden['/api/coverage-advisor'] = () => new Promise((klaar) => { trage.push(klaar); });
    await toon();
    await klik(rij(DONDERDAG).getByRole('button', { name: '2102' }));
    await klik(knop('Sluiten'));
    await klik(rij(VRIJDAG).getByRole('button', { name: '2203' }));
    // Het advies voor de eerste dienst komt nu pas: het hoort niet meer in dit venster.
    await act(async () => { trage[0](ADVIES); });
    await rust();
    expect(tekst()).toContain('Kandidaten voor dienst 2203');
    expect(tekst()).toContain('Advies berekenen…');
    await act(async () => { trage[1]({ ...ADVIES, kandidaten: [] }); });
    await rust();
    expect(tekst()).toContain('Niemand is vrij op deze dag (geen dienst én geen verlof).');
    await klik(knop('Sluiten'));
    antwoorden['/api/coverage-advisor'] = () => fout(400, 'Het advies kon niet berekend worden.');
    await klik(rij(DONDERDAG).getByRole('button', { name: '2607' }));
    expect(tekst()).toContain('Het advies kon niet berekend worden.');
    expect(tekst()).not.toContain('Niemand is vrij');
  });
});

describe('één dienst die nog op naam staat van iemand die er niet is', () => {
  const ZIEK: Uitval = { id: 'z9', name: 'Zoë Voorbeeld', reason: 'ziek' };
  const UIT_DIENST: Uitval = { id: 'z8', name: 'Yara Voorbeeld', reason: 'uit dienst' };
  const VERWIJDERD: Uitval = { name: 'Onbekend', reason: 'account verwijderd', vast: 'Een admin draait eerst de wissel terug, in de Maandplanning bij de chauffeur die de dienst weggaf of via Dienstruil.' };
  /** Opent het venster voor dienst 2102 op donderdag, op naam van `van`. */
  const openVan = async (van: Uitval, isAdmin?: boolean) => {
    uitval = { [DONDERDAG]: { 2102: van } };
    await toon(undefined, isAdmin);
    await klik(rij(DONDERDAG).getByRole('button', { name: new RegExp(`^2102.*${van.name}`) }));
    await tot(() => expect(tekst()).toContain('Anna past het best.'));
  };

  it.each([['ziek', ZIEK], ['met verlof', { ...ZIEK, reason: 'verlof' }], ['uit dienst', UIT_DIENST]])('%s: een admin zet de dienst over, van wie hem heeft naar wie er gekozen is', async (_wat, van) => {
    await openVan(van, true);
    expect(tekst()).not.toContain('Een admin');
    expect(venster().queryByRole('button', { name: 'Wijs toe' })).toBeNull();
    await klik(venster().getAllByRole('button', { name: 'Zet over' })[1]);
    expect(vensters().at(-1)!.textContent).toContain('Dienst overzetten?');
    expect(tekst()).toContain(`Dienst 2102 op do 7 jan gaat van ${van.name} naar Bert Voorbeeld. De planning wordt meteen bijgewerkt en ${van === UIT_DIENST ? 'de chauffeur krijgt' : 'beide chauffeurs krijgen'} een melding.`);
    expect(gevraagd(OVERZETTEN)).toHaveLength(0);

    const keren = gevraagd('/api/coverage-gaps').length;
    antwoorden[OVERZETTEN] = () => { open = { ...open, [DONDERDAG]: ['2607'] }; return { success: true }; };
    await klik(knop('Overzetten'));
    // De reden gaat naar beide chauffeurs: ze zegt nooit waarom iemand er niet is.
    expect(gevraagd(OVERZETTEN).map((v) => v.inhoud)).toEqual([{ date: DONDERDAG, line: '2102', fromDriverId: van.id, toDriverId: 'c2', reason: 'Afwezig' }]);
    expect(gevraagd(TOEWIJZEN)).toHaveLength(0);
    expect(toasts).toEqual([`success: Dienst 2102 overgezet van ${van.name} naar Bert Voorbeeld.`]);
    expect(vensters()).toHaveLength(0);
    // Eén keer vlak ervoor, alleen voor die dag, en één keer om de lijst te verversen.
    expect(gevraagd('/api/coverage-gaps')).toHaveLength(keren + 2);
    expect(gevraagd('/api/coverage-gaps')[keren].adres).toBe(`/api/coverage-gaps?from=${DONDERDAG}&to=${DONDERDAG}`);
    expect(rij(DONDERDAG).queryByRole('button', { name: /^2102/ })).toBeNull();
  });

  it.each<[string, () => void]>([
    ['is de afwezigheid intussen ingetrokken', () => { open = { ...open, [DONDERDAG]: ['2607'] }; uitval = {}; }],
    ['heeft iemand anders de dienst intussen', () => { uitval = { [DONDERDAG]: { 2102: UIT_DIENST } }; }],
  ])('%s, dan neemt het venster hem niemand af', async (_wat, intussen) => {
    await openVan(ZIEK, true);
    await klik(venster().getAllByRole('button', { name: 'Zet over' })[0]);
    intussen();
    await klik(knop('Overzetten'));
    expect(gevraagd(OVERZETTEN)).toHaveLength(0);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatch(/^error: Overzetten .*Dienst 2102 staat niet meer open op naam van Zoë Voorbeeld, vernieuw de pagina\./);
  });

  it.each([['een admin', true], ['een planner', false]])('staat de dienst niet in de planning, dan is er niets over te zetten en wijst %s hem gewoon toe', async (_wie, isAdmin) => {
    await openVan({ name: 'Zoë Voorbeeld', reason: 'ziek' }, isAdmin);
    expect(tekst()).not.toContain('Een admin');
    await klik(venster().getAllByRole('button', { name: 'Wijs toe' })[0]);
    expect(tekst()).toContain('Dienst 2102 op do 7 jan wordt toegewezen aan Anna Voorbeeld. De planning wordt meteen bijgewerkt en de chauffeur krijgt een melding.');
    await klik(knop('Toewijzen'));
    expect(gevraagd(TOEWIJZEN).map((v) => v.inhoud)).toEqual([{ date: DONDERDAG, serviceNumber: '2102', driverId: 'c1' }]);
    expect(gevraagd(OVERZETTEN)).toHaveLength(0);
    expect(toasts).toEqual(['success: Dienst 2102 toegewezen aan Anna Voorbeeld, de chauffeur krijgt een melding.']);
  });

  it('wie niet past kan toch, met de waarschuwing erbij; weigert de server, dan blijft het venster open met haar reden', async () => {
    antwoorden[OVERZETTEN] = () => fout(409, 'Celia Voorbeeld is op 07/01/2027 met verlof.');
    await openVan(ZIEK, true);
    await klik(knop('Toch overzetten'));
    expect(tekst()).toContain('gaat van Zoë Voorbeeld naar Celia Voorbeeld. Let op, dit wijkt af van het advies: maar 7u30 rust');
    await klik(knop('Overzetten'));
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatch(/^error: Overzetten .*Celia Voorbeeld is op 07\/01\/2027 met verlof\./);
    expect(tekst()).toContain('Kandidaten voor dienst 2102');
  });

  it.each([['een planner', false], ['wie de rol niet meekrijgt', undefined]])('%s ziet dezelfde kandidaten en leest dat een admin het kan, zonder knop', async (_wie, isAdmin) => {
    await openVan(ZIEK, isAdmin);
    expect(tekst()).toContain('Deze dienst staat nog op naam van Zoë Voorbeeld (ziek). Een admin kan de dienst overzetten.');
    for (const naam of ['Anna Voorbeeld', 'Bert Voorbeeld', 'Celia Voorbeeld']) expect(tekst()).toContain(naam);
    expect(venster().queryByRole('button', { name: /Wijs toe|Zet over|Toch/ })).toBeNull();
    // Een dienst op niemand wijst een planner toe zoals altijd.
    await klik(knop('Sluiten'));
    await klik(rij(DONDERDAG).getByRole('button', { name: '2607' }));
    expect(venster().getAllByRole('button', { name: 'Wijs toe' })).toHaveLength(2);
    expect(tekst()).not.toContain('Een admin');
    expect(gevraagd(OVERZETTEN)).toHaveLength(0);
  });

  it.each([['een admin', true], ['een planner', false]])('kan de dienst van daar niet over (verwijderd account), dan leest %s wat er eerst moet gebeuren', async (_wie, isAdmin) => {
    await openVan(VERWIJDERD, isAdmin);
    expect(tekst()).toContain('Deze dienst staat nog op naam van Onbekend (account verwijderd). Een admin draait eerst de wissel terug, in de Maandplanning bij de chauffeur die de dienst weggaf of via Dienstruil.');
    expect(venster().queryByRole('button', { name: /Wijs toe|Zet over|Toch/ })).toBeNull();
  });
});

describe('alle openstaande diensten van één dag toewijzen', () => {
  const VUL = 'Vul alle gaten van deze dag voor';
  const lijst = (nummer: string) => venster().getByRole<HTMLSelectElement>('combobox', { name: `Chauffeur voor dienst ${nummer}` });
  const chauffeur = (id: string, name: string, extra: Partial<User> = {}): User => ({ id, name, role: 'chauffeur', employeeId: id, isActive: true, ...extra });
  const dienst = (driverId: string, date: string): Shift => ({ id: driverId + date, driverId, line: '2101', date, startTime: '06:00', endTime: '14:00', busNumber: '', loopnr: '' });
  const gegevens = (extra: Partial<AppData> = {}): Partial<AppData> => ({
    users: [chauffeur('c1', 'Anna Voorbeeld'), chauffeur('c2', 'Bert Voorbeeld'), chauffeur('c3', 'Celia Voorbeeld'), chauffeur('c4', 'Dirk Voorbeeld', { isActive: false }), chauffeur('p1', 'Pia Planner', { role: 'planner' })],
    shifts: [dienst('c1', '2027-01-04'), dienst('c3', DONDERDAG)], swaps: [], planningMatrixRows: [], planningMatrixGeladen: true, refreshCoverageGaps: vi.fn(async () => {}), ...extra,
  });

  it('vult per dienst een andere chauffeur in en wijst na de bevestiging elke dienst aan haar eigen chauffeur toe', async () => {
    await toon(gegevens());
    // Een dag met één open dienst heeft de knop niet.
    expect(rij(VRIJDAG).queryByRole('button', { name: VUL })).toBeNull();
    await klik(rij(DONDERDAG).getByRole('button', { name: VUL }));
    expect(gevraagd('/api/coverage-advisor/batch').map((v) => v.inhoud)).toEqual([{ items: [{ date: DONDERDAG, code: '2102' }, { date: DONDERDAG, code: '2607' }] }]);
    for (const zin of ['2 openstaande diensten', 'Do 7 jan', 'Dienst 2102Anna past op 2102.', 'Dienst 2607Anna past op 2607.']) expect(tekst()).toContain(zin);
    expect([lijst('2102').value, lijst('2607').value]).toEqual(['c1', 'c2']);
    // Wie vrij is staat bovenaan, met wat er die week al gereden is. Celia rijdt die dag zelf, Dirk is uit dienst.
    expect([...lijst('2607').options].map((o) => o.textContent)).toEqual(['Kies een chauffeur…', 'Bert Voorbeeld · vrij', 'Anna Voorbeeld · vrij · 1 dag deze week', 'Celia Voorbeeld']);
    fireEvent.change(lijst('2102'), { target: { value: 'c3' } });
    expect([lijst('2102').value, lijst('2607').value]).toEqual(['c3', 'c2']);

    await klik(knop('Wijs alles toe (2)'));
    expect(tekst()).toContain('2 diensten op do 7 jan worden in één keer toegewezen aan de gekozen chauffeurs.');
    await klik(knop('Annuleren'));
    expect(gevraagd(TOEWIJZEN)).toHaveLength(0);
    await klik(knop('Wijs alles toe (2)'));
    const keren = gevraagd('/api/coverage-gaps').length;
    open = { [VRIJDAG]: ['2203'] };
    await klik(knop('Wijs alles toe'));
    await tot(() => expect(vensters()).toHaveLength(0));
    expect(gevraagd(TOEWIJZEN).map((v) => v.inhoud)).toEqual([{ date: DONDERDAG, serviceNumber: '2102', driverId: 'c3' }, { date: DONDERDAG, serviceNumber: '2607', driverId: 'c2' }]);
    expect(toasts).toEqual(['success: 2 diensten toegewezen.']);
    expect(gevraagd('/api/coverage-gaps')).toHaveLength(keren + 1);
    expect(tabel().querySelector(`tr[data-record="${DONDERDAG}"]`)).toBeNull();
  });

  it('lukt er één niet, dan zegt elke rij hoe het haar verging, en een tweede keer gaat alleen de rest', async () => {
    antwoorden[TOEWIJZEN] = ({ serviceNumber }) => (serviceNumber === '2607' ? fout(409, 'Bert is die dag met verlof.') : { rows: 1 });
    await toon(gegevens());
    await klik(rij(DONDERDAG).getByRole('button', { name: VUL }));
    const keren = gevraagd('/api/coverage-gaps').length;
    await klik(knop('Wijs alles toe (2)'));
    await klik(knop('Wijs alles toe'));
    await tot(() => expect(venster().getByRole('alert').textContent).toBe('Bert is die dag met verlof.'));
    expect(toasts).toEqual(['error: 1 van 2 diensten toegewezen, 1 mislukt, zie de rijen.']);
    expect(tekst()).toContain('Dienst 2102Toegewezen aan Anna Voorbeeld');
    expect(venster().queryByRole('combobox', { name: 'Chauffeur voor dienst 2102' })).toBeNull();
    expect(gevraagd('/api/coverage-gaps')).toHaveLength(keren + 1);
    // De mislukte dienst krijgt iemand anders. De geslaagde vertrekt niet opnieuw.
    antwoorden[TOEWIJZEN] = () => ({ rows: 1 });
    fireEvent.change(lijst('2607'), { target: { value: 'c3' } });
    await klik(knop('Wijs alles toe (1)'));
    expect(tekst()).toContain('1 dienst op do 7 jan wordt in één keer toegewezen');
    await klik(knop('Wijs alles toe'));
    await tot(() => expect(vensters()).toHaveLength(0));
    expect(gevraagd(TOEWIJZEN).slice(2).map((v) => v.inhoud)).toEqual([{ date: DONDERDAG, serviceNumber: '2607', driverId: 'c3' }]);
    // Opnieuw openen begint met een leeg blad.
    await klik(rij(DONDERDAG).getByRole('button', { name: VUL }));
    expect(tekst()).not.toContain('Toegewezen aan');
    expect(venster().queryByRole('alert')).toBeNull();
    expect([lijst('2102').value, lijst('2607').value]).toEqual(['c1', 'c2']);
  });

  it('laadt het advies nog, dan staat dat er en wacht de knop, en een eigen keuze van intussen blijft staan', async () => {
    let los!: (uit: unknown) => void;
    const advies = antwoorden['/api/coverage-advisor/batch'];
    antwoorden['/api/coverage-advisor/batch'] = () => new Promise((klaar) => { los = klaar; });
    await toon(gegevens());
    await klik(rij(DONDERDAG).getByRole('button', { name: VUL }));
    expect(tekst()).toContain('Advies berekenen…');
    fireEvent.change(lijst('2607'), { target: { value: 'c1' } });
    expect(knop('Wijs alles toe (1)').disabled).toBe(true);
    await act(async () => { los(advies({ serviceNumber: '' })); });
    await rust();
    expect(tekst()).not.toContain('Advies berekenen…');
    // Anna staat al bij 2607, dus krijgt 2102 de tweede uit het advies.
    expect([lijst('2102').value, lijst('2607').value, knop('Wijs alles toe (2)').disabled]).toEqual(['c2', 'c1', false]);
    // Het kruisje bovenaan sluit ook.
    await klik(venster().getAllByRole('button', { name: 'Sluiten' })[0]);
    expect(vensters()).toHaveLength(0);
  });

  it('komt het advies van een eerder geopende dag pas later, dan blijft dat van de dag in beeld staan', async () => {
    open = { ...open, [VRIJDAG]: ['2203', '2204'] };
    const donderdag = antwoorden['/api/coverage-advisor/batch'];
    let los!: (uit: unknown) => void;
    antwoorden['/api/coverage-advisor/batch'] = () => new Promise((klaar) => { los = klaar; });
    await toon(gegevens());
    await klik(rij(DONDERDAG).getByRole('button', { name: VUL }));
    await klik(venster().getAllByRole('button', { name: 'Sluiten' })[0]);
    antwoorden['/api/coverage-advisor/batch'] = () => ({ items: ['2203', '2204'].map((code) => ({ date: VRIJDAG, code, samenvatting: `Bert past op ${code}.`, passend: [BERT, ANNA] })) });
    await klik(rij(VRIJDAG).getByRole('button', { name: VUL }));
    expect(tekst()).toContain('Bert past op 2203.');
    await act(async () => { los(donderdag({ serviceNumber: '' })); });
    await rust();
    expect(tekst()).toContain('Bert past op 2203.');
    expect([lijst('2203').value, lijst('2204').value]).toEqual(['c2', 'c1']);
  });

  it('valt de verbinding weg, dan staat dat bij elke dienst', async () => {
    antwoorden[TOEWIJZEN] = () => { throw new TypeError('geen bereik'); };
    await toon(gegevens());
    await klik(rij(DONDERDAG).getByRole('button', { name: VUL }));
    const keren = gevraagd('/api/coverage-gaps').length;
    await klik(knop('Wijs alles toe (2)'));
    await klik(knop('Wijs alles toe'));
    await tot(() => expect(venster().getAllByRole('alert').map((a) => a.textContent)).toEqual(Array(2).fill('Netwerkfout, deze dienst is niet toegewezen.')));
    expect(toasts).toEqual(['error: 0 van 2 diensten toegewezen, 2 mislukt, zie de rijen.']);
    expect(knop('Wijs alles toe (2)').disabled).toBe(false);
    expect(gevraagd('/api/coverage-gaps')).toHaveLength(keren);
  });

  it('toont tijdens het toewijzen dat het bezig is, en de namen pas als het bord en de planning geladen zijn', async () => {
    let bord!: (uit: unknown) => void; let los!: (uit: unknown) => void;
    antwoorden['/api/month-planning'] = () => new Promise((klaar) => { bord = klaar; });
    antwoorden[TOEWIJZEN] = () => new Promise((klaar) => { los = klaar; });
    const eerst = gegevens({ planningMatrixGeladen: false });
    const { daarna } = await toon(eerst);
    await klik(rij(DONDERDAG).getByRole('button', { name: VUL }));
    expect(gevraagd('/api/month-planning')).toHaveLength(1);
    expect([lijst('2102').disabled, [...lijst('2102').options].map((o) => o.textContent)]).toEqual([true, ['Kandidaten laden…']]);
    // Volgens het bord heeft Bert die dag een schoolrit, ook al staat er geen dienst met uren.
    await act(async () => { bord({ drivers: [], cells: { c2: { [DONDERDAG]: { code: 'EEK6', kind: 'service', label: 'Schoolrit', segments: [], swapId: 'w1' } } } }); });
    await rust();
    // Het bord is er, de planning zelf nog niet.
    expect([lijst('2102').disabled, lijst('2102').options.length]).toEqual([true, 1]);
    daarna({ ...eerst, planningMatrixGeladen: true });
    expect([lijst('2102').disabled, [...lijst('2102').options].map((o) => o.textContent)]).toEqual([false, ['Kies een chauffeur…', 'Anna Voorbeeld · vrij · 1 dag deze week', 'Bert Voorbeeld', 'Celia Voorbeeld']]);
    await klik(knop('Wijs alles toe (2)'));
    await klik(knop('Wijs alles toe'));
    expect([lijst('2102').disabled, lijst('2607').disabled, knop('Wijs alles toe (2)').disabled]).toEqual([true, true, true]);
    await act(async () => { los({ rows: 1 }); });
    await rust();
    await act(async () => { los({ rows: 1 }); });
    await tot(() => expect(vensters()).toHaveLength(0));
  });

  it('zonder de gegevens van de app kiest het uit het advies; komt het advies niet, dan blijft het venster open zonder voorstel', async () => {
    await toon();
    await klik(rij(DONDERDAG).getByRole('button', { name: VUL }));
    expect([...lijst('2607').options].map((o) => o.textContent)).toEqual(['Kies een chauffeur…', 'Anna Voorbeeld', 'Bert Voorbeeld']);
    fireEvent.change(lijst('2607'), { target: { value: '' } });
    expect(knop('Wijs alles toe (1)').disabled).toBe(false);
    await klik(venster().getAllByRole('button', { name: 'Sluiten' }).at(-1)!);
    expect(vensters()).toHaveLength(0);
    antwoorden['/api/coverage-advisor/batch'] = () => fout(400, 'Deze dag bestaat niet.');
    await klik(rij(DONDERDAG).getByRole('button', { name: VUL }));
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatch(/^error: Kandidaten voorstellen .*Deze dag bestaat niet\./);
    expect(tekst()).not.toContain('Advies berekenen…');
    expect([lijst('2102').value, lijst('2607').value, knop('Wijs alles toe (0)').disabled]).toEqual(['', '', true]);
    expect(gevraagd(TOEWIJZEN)).toHaveLength(0);
  });

  describe('staat er een dienst op naam van iemand die er niet is', () => {
    beforeEach(() => { uitval = { [DONDERDAG]: { 2102: { id: 'z9', name: 'Zoë Voorbeeld', reason: 'ziek' } } }; });

    it('een admin doet alles in één keer: die dienst gaat over, de andere wordt toegewezen, één voor één', async () => {
      await toon(gegevens(), true);
      await klik(rij(DONDERDAG).getByRole('button', { name: VUL }));
      expect([lijst('2102').value, lijst('2607').value]).toEqual(['c1', 'c2']);
      await klik(knop('Wijs alles toe (2)'));
      expect(tekst()).toContain('2 diensten op do 7 jan worden in één keer toegewezen aan de gekozen chauffeurs. Dienst 2102 gaat van Zoë Voorbeeld naar Anna Voorbeeld. De planning');
      expect(tekst()).not.toContain('Dienst 2607 gaat van');
      const vanaf = verzoeken.length;
      await klik(knop('Wijs alles toe'));
      await tot(() => expect(vensters()).toHaveLength(0));
      expect(verzoeken.slice(vanaf, vanaf + 3)).toEqual([
        { adres: `/api/coverage-gaps?from=${DONDERDAG}&to=${DONDERDAG}`, inhoud: undefined },
        { adres: OVERZETTEN, inhoud: { date: DONDERDAG, line: '2102', fromDriverId: 'z9', toDriverId: 'c1', reason: 'Afwezig' } },
        { adres: TOEWIJZEN, inhoud: { date: DONDERDAG, serviceNumber: '2607', driverId: 'c2' } },
      ]);
      expect(toasts).toEqual(['success: 2 diensten toegewezen.']);
    });

    it('lukt het overzetten niet, dan staat de reden bij die dienst en gaat de tweede keer alleen die, weer langs dezelfde weg', async () => {
      antwoorden[OVERZETTEN] = () => fout(409, 'Anna rijdt die dag al dienst 2101.');
      await toon(gegevens(), true);
      await klik(rij(DONDERDAG).getByRole('button', { name: VUL }));
      await klik(knop('Wijs alles toe (2)'));
      // Na de eerste ronde geeft de server een nieuwe lijst; dit venster houdt wat het had.
      open = { [DONDERDAG]: ['2102'], [VRIJDAG]: ['2203'] };
      await klik(knop('Wijs alles toe'));
      await tot(() => expect(venster().getByRole('alert').textContent).toBe('Anna rijdt die dag al dienst 2101.'));
      antwoorden[OVERZETTEN] = () => ({ success: true });
      fireEvent.change(lijst('2102'), { target: { value: 'c3' } });
      await klik(knop('Wijs alles toe (1)'));
      expect(tekst()).toContain('Dienst 2102 gaat van Zoë Voorbeeld naar Celia Voorbeeld.');
      await klik(knop('Wijs alles toe'));
      await tot(() => expect(vensters()).toHaveLength(0));
      expect(gevraagd(OVERZETTEN).map((v) => v.inhoud)).toMatchObject([{ fromDriverId: 'z9', toDriverId: 'c1' }, { fromDriverId: 'z9', toDriverId: 'c3' }]);
      expect(gevraagd(TOEWIJZEN)).toHaveLength(1);
    });

    it('staat de dienst niet in de planning, dan wijst een planner hem in dezelfde beweging toe', async () => {
      uitval = { [DONDERDAG]: { 2102: { name: 'Zoë Voorbeeld', reason: 'ziek' } } };
      await toon(gegevens());
      await klik(rij(DONDERDAG).getByRole('button', { name: VUL }));
      expect(tekst()).not.toContain('Een admin');
      await klik(knop('Wijs alles toe (2)'));
      expect(tekst()).not.toContain('gaat van');
      await klik(knop('Wijs alles toe'));
      await tot(() => expect(vensters()).toHaveLength(0));
      expect(gevraagd(TOEWIJZEN).map((v) => v.inhoud)).toMatchObject([{ serviceNumber: '2102', driverId: 'c1' }, { serviceNumber: '2607', driverId: 'c2' }]);
      expect(gevraagd(OVERZETTEN)).toHaveLength(0);
    });

    it('een planner doet de andere diensten gewoon; deze blijft staan met de uitleg, en houdt de best passende niet bezet', async () => {
      antwoorden['/api/coverage-advisor/batch'] = () => ({ items: [{ date: DONDERDAG, code: '2607', samenvatting: 'Anna past op 2607.', passend: [ANNA, BERT] }] });
      await toon(gegevens());
      await klik(rij(DONDERDAG).getByRole('button', { name: VUL }));
      expect(gevraagd('/api/coverage-advisor/batch').map((v) => v.inhoud)).toEqual([{ items: [{ date: DONDERDAG, code: '2607' }] }]);
      expect(tekst()).toContain('Dienst 2102Deze dienst staat nog op naam van Zoë Voorbeeld (ziek). Een admin kan de dienst overzetten.');
      expect(venster().queryByRole('combobox', { name: 'Chauffeur voor dienst 2102' })).toBeNull();
      expect(lijst('2607').value).toBe('c1');
      await klik(knop('Wijs alles toe (1)'));
      expect(tekst()).not.toContain('gaat van');
      await klik(knop('Wijs alles toe'));
      await tot(() => expect(vensters()).toHaveLength(0));
      expect(gevraagd(TOEWIJZEN).map((v) => v.inhoud)).toEqual([{ date: DONDERDAG, serviceNumber: '2607', driverId: 'c1' }]);
      expect(gevraagd(OVERZETTEN)).toHaveLength(0);
    });

    it('staan ze allemaal op naam van iemand die er niet is, dan leest een planner dat bij elke dienst en vraagt het venster geen advies', async () => {
      uitval[DONDERDAG][2607] = { name: 'Onbekend', reason: 'account verwijderd', vast: 'Een admin draait eerst de wissel terug, in de Maandplanning bij de chauffeur die de dienst weggaf of via Dienstruil.' };
      await toon(gegevens());
      await klik(rij(DONDERDAG).getByRole('button', { name: VUL }));
      expect(tekst()).toContain('Een admin kan de dienst overzetten.');
      expect(tekst()).toContain('Een admin draait eerst de wissel terug');
      expect([venster().queryByRole('combobox'), knop('Wijs alles toe (0)').disabled]).toEqual([null, true]);
      expect(gevraagd('/api/coverage-advisor/batch')).toHaveLength(0);
      expect(toasts).toEqual([]);
    });
  });
});
