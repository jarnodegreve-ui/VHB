import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Dienstregeling, Service } from '../types';

/**
 * Het Dienstoverzicht bestaat uit hooks en vensters die elkaar dingen doorgeven
 * (src/components/dienstoverzicht/). Deze tests lopen langs het echte scherm en leggen
 * vast wat er bij dat doorgeven kan misgaan: het juiste veld, de juiste versie, en welke
 * stap eerst komt. Vaste klok: maandag 21 december 2026. Alle gegevens zijn verzonnen.
 */
const { apiFetchMock, downloadBlobMock, laadstaat } = vi.hoisted(() => ({
  apiFetchMock: vi.fn(),
  downloadBlobMock: vi.fn(),
  laadstaat: { nu: {} as Record<string, unknown> },
}));
vi.mock('../lib/api', () => ({
  apiFetch: apiFetchMock,
  apiJson: async (url: string, init?: RequestInit) => (await apiFetchMock(url, init)).json(),
  foutUitAntwoord: async (r: Response) => new Error(String((await r.json()).error)),
}));
vi.mock('../lib/ui', async (echt) => ({ ...(await echt<typeof import('../lib/ui')>()), downloadBlob: downloadBlobMock }));
vi.mock('../app/collectieStaat', () => ({ useCollectieStaat: () => laadstaat.nu }));

import { ServicesView } from './ServicesView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

const dienst = (id: string, serviceNumber: string, startTime: string, endTime: string, extra: Partial<Service> = {}): Service => ({ id, serviceNumber, startTime, endTime, ...extra });
const D1 = dienst('d1', '2101', '04:36', '07:52', { loopnr: '12', startTime2: '09:00', endTime2: '13:10', loopnr2: '14', startTime3: '15:05', endTime3: '18:20', loopnr3: '16' });
const D2 = dienst('d2', '2607', '05:00', '13:00', { varianten: [{ dagtypes: ['23'], startTime: '05:30', endTime: '12:00' }] });
const D3 = dienst('d3', '7108', '15:00', '26:16');
const versie = (id: string, geldigVanaf: string, status: Dienstregeling['status'], extra: Partial<Dienstregeling> = {}): Dienstregeling => ({ id, naam: null, geldigVanaf, opmerking: null, createdAt: '', createdBy: null, aantalDiensten: 3, status, geldigTot: null, ...extra });
const ZOMER = versie('v0', '2026-06-01', 'verlopen', { naam: 'Zomer', geldigTot: '2026-11-13' });
const HUIDIG = versie('v1', '2026-11-14', 'huidig', { geldigTot: '2026-12-31' });
const JANUARI = versie('v2', '2027-01-01', 'toekomstig', { naam: 'Januari', aantalDiensten: 2 });

/** Alles wat gebeurt, in de volgorde waarin het gebeurt. */
let stappen: string[];
let versies: Dienstregeling[];
/** Het antwoord op een schrijfactie op een versie; een test kan het laten weigeren. */
let versieAntwoord: () => Response;
/** Wat de lijst van versies ophoudt; standaard niets. */
let bijLezen: Promise<unknown>;
const onthoudToast = (e: Event) => { const { detail } = e as CustomEvent<{ message: string; tone: string }>; stappen.push(`${detail.tone}: ${detail.message}`); };
const PER_VERSIE: Record<string, Service[]> = { v0: [dienst('z1', '1900', '06:00', '14:00')], v1: [D1, D2, D3], v2: [{ ...D1, id: 'n1', startTime: '04:40' }, dienst('n2', '4100', '07:00', '15:00', { varianten: [{ dagtypes: ['23'], startTime: '07:30', endTime: '15:00' }] })] };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T10:00:00Z') });
  window.history.replaceState(null, '', '/beheer/dienstoverzicht');
  stappen = [];
  versies = [ZOMER, HUIDIG, JANUARI];
  versieAntwoord = () => Response.json({ success: true });
  bijLezen = Promise.resolve();
  laadstaat.nu = { geslaagd: true, mislukt: false, fout: null, foutZonderData: false, bezig: false, opnieuw: vi.fn() };
  downloadBlobMock.mockReset();
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    stappen.push(`${init?.method ?? 'GET'} ${url}`);
    if (url.startsWith('/api/activity/')) return Response.json([]);
    if (url.startsWith('/api/services?versie=')) { const id = url.split('=')[1]; return Response.json(PER_VERSIE[id], { headers: { 'x-collection-revision': `rev-${id}` } }); }
    if (init?.method) return versieAntwoord();
    await bijLezen;
    return Response.json({ vandaag: '2026-12-21', versies });
  });
  window.addEventListener('vhb-toast', onthoudToast);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(async () => {
  cleanup();
  // Een paneel dat nog openstond, haalt zijn stap iets later uit de historiek: zonder wachten komt die terugstap in de volgende test aan.
  for (let i = 0; i < 20; i++) await new Promise((klaar) => { setTimeout(klaar, 0); });
  window.removeEventListener('vhb-toast', onthoudToast);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

type Props = React.ComponentProps<typeof ServicesView>;
type Bewaard = [Service[], Parameters<Props['onSave']>[1]?];
const toon = async (extra: Partial<Props> = {}) => {
  const onSave = vi.fn<Props['onSave']>(async () => true);
  render(<ServicesView services={[D1, D2, D3]} onSave={onSave} canAdminOverride onNavigate={vi.fn()} {...extra} />);
  await act(async () => {});
  stappen = [];
  return { bewaard: (nr = 0) => (extra.onSave as typeof onSave ?? onSave).mock.calls[nr] as Bewaard, onSave };
};
// Tabel en kaartlijst staan allebei in de pagina (CSS toont er één): de eerste is de tabel.
const knop = (naam: string | RegExp, waar = screen as Pick<typeof screen, 'getAllByRole'>) => waar.getAllByRole<HTMLButtonElement>('button', { name: naam })[0];
const klik = (naam: string | RegExp, waar?: Pick<typeof screen, 'getAllByRole'>) => act(async () => { fireEvent.click(knop(naam, waar)); });
// Zonder echte maten staat een menu op zijn plaats te wachten en telt het als verborgen.
const menukeuzes = () => screen.queryAllByRole<HTMLButtonElement>('menuitem', { hidden: true });
const menu = async (naam: string) => { await klik(naam); return menukeuzes().map((m) => m.textContent); };
const kies = async (naam: string, item: string) => { await menu(naam); await act(async () => { fireEvent.click(menukeuzes().find((m) => m.textContent === item)!); }); };
const sluitMenu = async () => { fireEvent.keyDown(document.activeElement!, { key: 'Escape' }); await vi.waitFor(() => expect(menukeuzes()).toEqual([]), { timeout: 4000 }); };
const venster = (naam: string) => screen.queryByRole('dialog', { name: naam });
const dicht = (naam: string) => vi.waitFor(() => expect(venster(naam)).toBeNull(), { timeout: 4000 });
const open = (nummer: string) => klik(`Dienst ${nummer} openen`);
const veld = (id: string) => document.getElementById(id) as HTMLInputElement;
const typ = (id: string, waarde: string) => fireEvent.change(veld(id), { target: { value: waarde } });
const NIET_BESCHIKBAAR = 'Deze dienst is niet beschikbaar';
const VELDEN = ['nummer', 'start1', 'eind1', 'loop1', 'start2', 'eind2', 'loop2', 'start3', 'eind3', 'loop3'].map((n) => `dienst-${n}`);
const inhoud = () => VELDEN.map((id) => veld(id).value);
/** Een belofte die de test zelf laat aflopen. */
const poort = <T,>() => { let los!: (v: T) => void; const klaar = new Promise<T>((r) => { los = r; }); return { klaar, los: (v: T) => act(async () => { los(v); }) }; };

describe('Dienstoverzicht: één dienst', () => {
  it('zet elk gegeven in zijn eigen veld, bewaart de hele lijst en sluit pas na het antwoord', async () => {
    const wacht = poort<boolean>();
    const onSave = vi.fn(() => wacht.klaar);
    const { bewaard } = await toon({ onSave });
    await open('2101');
    expect(window.location.pathname).toBe('/beheer/dienstoverzicht/d1');
    expect(inhoud()).toEqual(['2101', '04:36', '07:52', '12', '09:00', '13:10', '14', '15:05', '18:20', '16']);
    VELDEN.forEach((id, i) => typ(id, ['2102', '0636', '8:52', '22', '1000', '14:10', '24', '1605', '2420', '26'][i]));
    await klik('Dienst bijwerken');
    expect([knop('Dienst bijwerken').disabled, knop('Annuleren').disabled, venster('Dienst 2101') !== null]).toEqual([true, true, true]);
    await act(async () => { fireEvent.submit(document.getElementById('dienst-formulier')!); });
    expect(onSave).toHaveBeenCalledTimes(1);
    await wacht.los(true);
    await dicht('Dienst 2101');
    expect(window.location.pathname).toBe('/beheer/dienstoverzicht');
    expect(bewaard()[0]).toEqual([{ id: 'd1', serviceNumber: '2102', startTime: '06:36', endTime: '08:52', loopnr: '22', startTime2: '10:00', endTime2: '14:10', loopnr2: '24', startTime3: '16:05', endTime3: '24:20', loopnr3: '26' }, D2, D3]);
    expect(bewaard()[1]).toEqual({ voorVersie: 'v1' });
  });

  it('houdt het paneel met de invoer open als bewaren mislukt', async () => {
    const { bewaard } = await toon({ onSave: vi.fn(async () => false) });
    await open('7108');
    typ('dienst-loop1', '31');
    await klik('Dienst bijwerken');
    expect(bewaard()[0][2]).toMatchObject({ id: 'd3', loopnr: '31' });
    expect([venster('Dienst 7108') !== null, veld('dienst-loop1').value, knop('Dienst bijwerken').disabled]).toEqual([true, '31', false]);
  });

  it('zet een foute tijd bij haar eigen veld, bewaart niets, en wist de fout zodra je verbetert', async () => {
    const { onSave } = await toon();
    await open('2101');
    typ('dienst-eind2', '99:10');
    await klik('Dienst bijwerken');
    expect(onSave).not.toHaveBeenCalled();
    expect(VELDEN.filter((id) => veld(id).getAttribute('aria-invalid') === 'true')).toEqual(['dienst-eind2']);
    expect(screen.getByText(/^Ongeldige tijd “99:10”/)).toBeTruthy();
    typ('dienst-eind2', '13:20');
    expect(screen.queryByText(/^Ongeldige tijd/)).toBeNull();
  });

  it('bewaart ook de afwijkingen per dagtype, en houdt een foute tijd daarin tegen', async () => {
    const { bewaard, onSave } = await toon();
    await open('2607');
    const start = document.querySelector<HTMLInputElement>('input[id^="variant-"][id$="-startTime"]')!;
    expect(start.value).toBe('05:30');
    fireEvent.change(start, { target: { value: '88:00' } });
    await klik('Dienst bijwerken');
    expect(onSave).not.toHaveBeenCalled();
    expect(start.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(start, { target: { value: '0545' } });
    expect(start.getAttribute('aria-invalid')).not.toBe('true');
    await klik('Dienst bijwerken');
    expect(bewaard()[0][1].varianten).toEqual([{ dagtypes: ['23'], startTime: '05:45', endTime: '12:00' }]);
  });

  it('neemt voor een nieuwe afwijking de tijden die nu in het formulier staan', async () => {
    await toon();
    await open('7108');
    typ('dienst-start1', '15:30');
    await klik('Afwijking toevoegen');
    expect(document.querySelector<HTMLInputElement>('input[id^="variant-"][id$="-startTime"]')!.value).toBe('15:30');
  });

  it('begint een nieuwe dienst leeg, ook na een andere dienst, en zet haar achteraan', async () => {
    const { bewaard } = await toon();
    await open('2101');
    await klik('Annuleren');
    await dicht('Dienst 2101');
    await klik('Nieuwe dienst');
    expect(inhoud()).toEqual(VELDEN.map(() => ''));
    const paneel = within(venster('Nieuwe dienst')!);
    expect(paneel.queryAllByRole('button', { name: /Wijzigingsgeschiedenis|verwijderen/ })).toEqual([]);
    typ('dienst-nummer', '7200'); typ('dienst-start1', '06:00'); typ('dienst-eind1', '14:00');
    const id = String(Date.now());
    await klik('Dienst toevoegen');
    await dicht('Nieuwe dienst');
    expect(bewaard()[0].slice(0, 3)).toEqual([D1, D2, D3]);
    expect(bewaard()[0][3]).toMatchObject({ id, serviceNumber: '7200', startTime: '06:00', endTime: '14:00' });
  });

  it('vraagt bij het sluiten eerst of gewijzigde invoer weg mag', async () => {
    await toon();
    await open('2101');
    typ('dienst-loop3', '99');
    await klik('Annuleren');
    expect(screen.getByText('Wijzigingen niet bewaren?')).toBeTruthy();
    expect(venster('Dienst 2101')).not.toBeNull();
  });

  it('opent langs een link meteen die dienst, en zegt het als ze niet bestaat', async () => {
    window.history.replaceState(null, '', '/beheer/dienstoverzicht/d2');
    await toon();
    expect(inhoud().slice(0, 3)).toEqual(['2607', '05:00', '13:00']);
    cleanup();
    window.history.replaceState(null, '', '/beheer/dienstoverzicht/weg');
    await toon();
    expect(screen.getByText(NIET_BESCHIKBAAR)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    await klik('Nieuwe dienst');
    expect([window.location.pathname, screen.queryByText(NIET_BESCHIKBAAR)]).toEqual(['/beheer/dienstoverzicht', null]);
  });
});

describe('Dienstoverzicht: verwijderen, geschiedenis en rechten', () => {
  it('verwijdert pas na de bevestiging en sluit dan ook het paneel van die dienst', async () => {
    const { bewaard, onSave } = await toon();
    await open('2101');
    await klik('Dienst 2101 verwijderen');
    expect(onSave).not.toHaveBeenCalled();
    await klik('Verwijderen', within(venster('Dienst 2101 verwijderen')!));
    expect(bewaard()).toEqual([[D2, D3], { actie: 'Verwijderen van dienst 2101', voorVersie: 'v1' }]);
    await dicht('Dienst 2101');
    expect(window.location.pathname).toBe('/beheer/dienstoverzicht');
  });

  it('laat het paneel staan als verwijderen mislukt', async () => {
    await toon({ onSave: vi.fn(async () => false) });
    await open('2101');
    await klik('Dienst 2101 verwijderen');
    await klik('Verwijderen', within(venster('Dienst 2101 verwijderen')!));
    await dicht('Dienst 2101 verwijderen');
    expect(venster('Dienst 2101')).not.toBeNull();
  });

  it('toont de geschiedenis van de dienst die je koos, uit de rij en uit het paneel', async () => {
    await toon();
    await kies('Acties voor dienst 2607', 'Wijzigingsgeschiedenis');
    expect(stappen).toEqual(['GET /api/activity/service/d2']);
    expect(venster('Wijzigingsgeschiedenis')!.textContent).toContain('Dienst 2607');
    await klik('Sluiten', within(venster('Wijzigingsgeschiedenis')!));
    await dicht('Wijzigingsgeschiedenis');
    await open('7108');
    await klik('Wijzigingsgeschiedenis', within(venster('Dienst 7108')!));
    expect(stappen.at(-1)).toBe('GET /api/activity/service/d3');
  });

  it('geeft een planner geen import en geen verwijderen, en zegt in het zijvak waarom', async () => {
    await toon({ canAdminOverride: false });
    expect(await menu('Meer acties')).toEqual(['CSV downloaden']);
    await sluitMenu();
    expect(await menu('Acties voor dienst 2101')).toEqual(['Bewerken', 'Wijzigingsgeschiedenis']);
    expect(screen.getByText(/^Excel-import en verwijderen zijn alleen voor admins/)).toBeTruthy();
    await open('2101');
    expect(screen.queryByRole('button', { name: 'Dienst 2101 verwijderen' })).toBeNull();
    cleanup();
    await toon();
    expect(await menu('Meer acties')).toEqual(['Excel importeren', 'CSV downloaden']);
    expect(screen.queryByText(/^Excel-import en verwijderen zijn alleen/)).toBeNull();
  });
});

describe('Dienstoverzicht: de Excel-import', () => {
  const kiesBestand = async (rijen: Record<string, string>[]) => {
    const XLSX = await import('xlsx');
    const boek = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(boek, XLSX.utils.json_to_sheet(rijen), 'Blad1');
    const bestand = new File([new Uint8Array(XLSX.write(boek, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)], 'diensten.xlsx');
    await act(async () => { fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [bestand] } }); });
  };
  const RIJEN = [{ Dienst: '2607', Start: '05:10', Eind: '13:00' }, { Dienst: '9001', Start: '06:00', Eind: '14:00' }];
  const vraag = () => vi.waitFor(() => { const v = venster('Diensten importeren'); expect(v).not.toBeNull(); return v!; }, { timeout: 4000 });

  it('zegt wat er met de afwijkingen gebeurt en vervangt na de bevestiging de hele lijst', async () => {
    const { bewaard, onSave } = await toon({ services: [D1, D2, { ...D3, varianten: [{ dagtypes: ['26'], startTime: '16:00', endTime: '23:00' }] }] });
    await kiesBestand(RIJEN);
    const v = await vraag();
    expect(v.textContent).toContain('Er zijn 2 diensten gevonden. De huidige lijst wordt vervangen door deze import.');
    expect(v.textContent).toContain('Eén dienst behoudt zijn afwijkingen per dagtype.');
    expect(v.textContent).toContain('Kijk de afwijkingen van dienst 2607 daarna na');
    expect(v.textContent).toContain('Let op: dienst 7108 heeft afwijkingen per dagtype maar staat niet in het bestand en verdwijnt.');
    expect(onSave).not.toHaveBeenCalled();
    await klik('Importeren', within(v));
    expect(bewaard()[0].map((s) => [s.serviceNumber, s.startTime, s.varianten])).toEqual([['2607', '05:10', D2.varianten], ['9001', '06:00', undefined]]);
    expect(bewaard()[1]).toEqual({ bulkReplace: true, voorVersie: 'v1' });
    await dicht('Diensten importeren');
  });

  it('noemt elke dienst waarvan de afwijkingen verouderen of verdwijnen', async () => {
    const afwijkend = ['1001', '1002', '1003', '1004', '1005'].map((nr) => dienst(`a${nr}`, nr, '06:00', '14:00', { varianten: [{ dagtypes: ['26'], startTime: '07:00', endTime: '15:00' }] }));
    await toon({ services: afwijkend });
    await kiesBestand([{ Dienst: '1001', Start: '06:10', Eind: '14:00' }, { Dienst: '1002', Start: '06:20', Eind: '14:00' }]);
    const v = await vraag();
    expect(v.textContent).toContain('2 diensten behouden hun afwijkingen per dagtype.');
    expect(v.textContent).toContain('Kijk de afwijkingen van diensten 1001 en 1002 daarna na');
    expect(v.textContent).toContain('Let op: diensten 1003, 1004 en 1005 hebben afwijkingen per dagtype maar staan niet in het bestand en verdwijnen.');
  });

  it('bewaart niets na annuleren en laat meteen een volgend bestand toe', async () => {
    const { onSave } = await toon();
    await kiesBestand(RIJEN);
    await klik('Annuleren', within(await vraag()));
    await dicht('Diensten importeren');
    expect(onSave).not.toHaveBeenCalled();
    await kiesBestand([{ Dienst: '9002', Start: '07:00', Eind: '15:00' }]);
    const v = await vraag();
    expect(v.textContent).toContain('Er zijn 1 diensten gevonden.');
    expect(v.textContent).toContain('Let op: dienst 2607 heeft afwijkingen');
  });

  it('ververst de lijst terwijl de vraag openstaat, dan volgen de afwijkende uren de lijst van nu, en niet die van bij het kiezen', async () => {
    const onSave = vi.fn<Props['onSave']>(async () => true);
    const scherm = (services: Service[]) => <ServicesView services={services} onSave={onSave} canAdminOverride onNavigate={vi.fn()} />;
    const { rerender } = render(scherm([D1, D2, D3]));
    await act(async () => {});
    await kiesBestand(RIJEN);
    expect((await vraag()).textContent).toContain('Eén dienst behoudt zijn afwijkingen per dagtype.');
    // Een collega haalt de afwijking van 2607 weg en geeft 9001 er een.
    const nieuw = [{ dagtypes: ['27'], startTime: '08:00', endTime: '15:00' }];
    await act(async () => { rerender(scherm([D1, { ...D2, varianten: undefined }, dienst('d9', '9001', '06:30', '14:00', { varianten: nieuw })])); });
    const v = venster('Diensten importeren')!;
    expect(v.textContent).toContain('Kijk de afwijkingen van dienst 9001 daarna na');
    await klik('Importeren', within(v));
    expect(onSave.mock.calls[0][0].map((s) => [s.serviceNumber, s.varianten])).toEqual([['2607', undefined], ['9001', nieuw]]);
    await dicht('Diensten importeren');
  });

  it('begint er een nieuwe dienstregeling terwijl het scherm openstaat, dan zegt het nog altijd de versie die je ziet', async () => {
    const onSave = vi.fn<Props['onSave']>(async () => false);
    const scherm = (services: Service[]) => <ServicesView services={services} onSave={onSave} canAdminOverride onNavigate={vi.fn()} />;
    const { rerender } = render(scherm([D1, D2, D3]));
    await act(async () => {});
    vi.setSystemTime(new Date('2027-01-01T08:00:00Z'));
    versies = [ZOMER, { ...HUIDIG, status: 'verlopen' }, { ...JANUARI, status: 'huidig' }];
    await act(async () => { rerender(scherm(PER_VERSIE.v2)); }); // De lijst van de app is al ververst, de versies van dit scherm nog niet.
    await kiesBestand(RIJEN);
    await klik('Importeren', within(await vraag()));
    expect(onSave.mock.calls[0][1]).toEqual({ bulkReplace: true, voorVersie: 'v1' });
    await dicht('Diensten importeren');
  });

  it('meldt een leeg bestand en een bestand zonder diensten, en zet de knop weer aan', async () => {
    await toon();
    await kiesBestand([]);
    await vi.waitFor(() => expect(stappen).toEqual(['error: Het Excel-bestand lijkt leeg te zijn.']), { timeout: 4000 });
    await kiesBestand([{ Kleur: 'blauw' }]);
    await vi.waitFor(() => expect(stappen[1]).toBe('error: Geen geldige diensten gevonden in het bestand. Controleer de kolommen Dienst, Start en Eind.'), { timeout: 4000 });
    await menu('Meer acties');
    expect(menukeuzes()[0].disabled).toBe(false);
  });
});

describe('Dienstoverzicht: de versies van de dienstregeling', () => {
  const kiesVersie = async (naam: string) => { await klik(naam, within(screen.getByRole('group', { name: 'Versie van de dienstregeling' }))); await act(async () => {}); };

  it('toont en bewaart de diensten van de gekozen versie, met haar nummer, en leest ze daarna opnieuw', async () => {
    const { bewaard } = await toon();
    await open('2101');
    await kiesVersie('Januari');
    await dicht('Dienst 2101');
    expect([window.location.pathname, screen.queryByText(NIET_BESCHIKBAAR)]).toEqual(['/beheer/dienstoverzicht', null]);
    expect(stappen).toEqual(['GET /api/services?versie=v2']);
    // Vandaag is 7108 de langste, maar die rijdt in januari niet.
    expect(screen.getByText('Langste dienst').nextElementSibling!.textContent).toContain('2101');
    await open('4100');
    expect(venster('Dienst 4100')!.textContent).toContain('Versie Januari: tijden en loopnummers per deel.');
    typ('dienst-loop1', '40');
    stappen = [];
    await klik('Dienst bijwerken');
    await dicht('Dienst 4100');
    expect(bewaard()[0].map((s) => [s.id, s.loopnr])).toEqual([['n1', '12'], ['n2', '40']]);
    expect(bewaard()[1]).toEqual({ versie: { id: 'v2', revisie: 'rev-v2' } });
    // De lijst van versies komt nieuw binnen, dus haalt het scherm de diensten nog eens op.
    expect(stappen.slice(0, 2)).toEqual(['GET /api/services?versie=v2', 'GET /api/dienstregelingen']);
  });

  it('is in een verlopen versie alleen te lezen', async () => {
    await toon();
    await kiesVersie('Zomer');
    expect(screen.queryByRole('button', { name: 'Nieuwe dienst' })).toBeNull();
    expect(await menu('Meer acties')).toEqual(['CSV downloaden']);
    await sluitMenu();
    expect(await menu('Acties voor dienst 1900')).toEqual(['Bekijken', 'Wijzigingsgeschiedenis']);
    await open('1900');
    const paneel = venster('Dienst 1900')!;
    expect(paneel.textContent).toContain('Verlopen versie Zomer, alleen lezen.');
    expect([veld('dienst-nummer').matches(':disabled'), within(paneel).queryByRole('button', { name: 'Dienst bijwerken' }), within(paneel).queryByRole('button', { name: /verwijderen/ })]).toEqual([true, null, null]);
  });

  it('verwijdert een versie na de bevestiging, keert terug naar vandaag en meldt dan pas wat er gebeurde', async () => {
    await toon();
    await kiesVersie('Januari');
    await kies('Acties voor versie Januari', 'Versie verwijderen');
    const v = venster('Versie Januari verwijderen')!;
    expect(v.textContent).toContain('De versie en haar 2 diensten verdwijnen; de dagen vanaf 01/01/2027 vallen terug op de vorige versie');
    versieAntwoord = () => { versies = [ZOMER, HUIDIG]; return Response.json({ success: true, planning: { status: 'ongewijzigd' } }); };
    const lijst = poort<void>(); bijLezen = lijst.klaar;
    stappen = [];
    await klik('Verwijderen', within(v));
    await dicht('Versie Januari verwijderen');
    expect(stappen).toEqual(['DELETE /api/dienstregelingen/v2', 'GET /api/dienstregelingen']);
    expect(screen.getByRole('button', { name: 'Vanaf 14/11/2026' }).getAttribute('aria-pressed')).toBe('true');
    await lijst.los();
    expect(stappen.slice(2)).toEqual(['success: Versie Januari verwijderd. Dienstoverzicht opgeslagen. De planning hoefde niet te wijzigen.']);
    expect(screen.queryByRole('button', { name: 'Januari' })).toBeNull();
  });

  it('meldt het als de server een versie niet wil verwijderen, en blijft op die versie', async () => {
    await toon();
    await kiesVersie('Januari');
    await kies('Acties voor versie Januari', 'Versie verwijderen');
    versieAntwoord = () => Response.json({ error: 'Deze versie is in gebruik.' }, { status: 409 });
    stappen = [];
    await klik('Verwijderen', within(venster('Versie Januari verwijderen')!));
    expect(stappen).toEqual(['DELETE /api/dienstregelingen/v2', 'error: Deze versie is in gebruik.']);
    expect(screen.getByRole('button', { name: 'Januari' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('kiest een nieuwe versie zodra ze bewaard is', async () => {
    await toon();
    await klik('Nieuwe versie');
    const lente = versie('v3', '2027-03-01', 'toekomstig', { naam: 'Lente' });
    PER_VERSIE.v3 = [];
    fireEvent.change(veld('versie-datum'), { target: { value: '01/03/2027' } }); fireEvent.blur(veld('versie-datum'));
    typ('versie-naam', 'Lente');
    versieAntwoord = () => { versies = [ZOMER, HUIDIG, JANUARI, lente]; return Response.json(lente); };
    stappen = [];
    await klik('Versie aanmaken');
    await dicht('Nieuwe versie van de dienstregeling');
    expect(stappen.slice(0, 2)).toEqual(['POST /api/dienstregelingen', 'GET /api/dienstregelingen']);
    expect(stappen).toContain('success: Versie Lente bewaard.');
    expect(screen.getByRole('button', { name: 'Lente' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('gaat een nieuwe versie vandaag al in, dan haalt het ook de lijst van vandaag opnieuw op, en anders niet', async () => {
    const opnieuw = vi.fn();
    laadstaat.nu = { ...laadstaat.nu, opnieuw };
    await toon();
    const maak = async (datum: string, na: Dienstregeling[]) => {
      await klik('Nieuwe versie');
      fireEvent.change(veld('versie-datum'), { target: { value: datum } }); fireEvent.blur(veld('versie-datum'));
      versieAntwoord = () => { versies = na; return Response.json(na.at(-1)); };
      await klik('Versie aanmaken');
      await dicht('Nieuwe versie van de dienstregeling');
    };
    const lente = versie('v3', '2027-03-01', 'toekomstig'), vandaag = versie('v4', '2026-12-21', 'huidig');
    PER_VERSIE.v3 = []; PER_VERSIE.v4 = [];
    await maak('01/03/2027', [ZOMER, HUIDIG, JANUARI, lente]);
    expect(opnieuw).not.toHaveBeenCalled();
    await maak('21/12/2026', [ZOMER, { ...HUIDIG, status: 'verlopen' }, JANUARI, lente, vandaag]);
    expect(opnieuw).toHaveBeenCalledTimes(1);
  });

  it('bewerkt de versie die gekozen is, en zegt wat de planning deed', async () => {
    await toon();
    await kiesVersie('Januari');
    await kies('Acties voor versie Januari', 'Naam of datum wijzigen');
    expect([venster('Versie Januari') !== null, veld('versie-naam').value]).toEqual([true, 'Januari']);
    typ('versie-naam', 'Nieuwjaar');
    versieAntwoord = () => Response.json({ ...JANUARI, naam: 'Nieuwjaar', planning: { status: 'bezet', melding: 'er loopt een import.' } });
    stappen = [];
    await klik('Versie bijwerken');
    await dicht('Versie Januari');
    expect(stappen[0]).toBe('PATCH /api/dienstregelingen/v2');
    expect(stappen).toContain('info: Dienstoverzicht opgeslagen. Planning niet automatisch bijgewerkt: er loopt een import.');
  });

  it('vergelijkt de gekozen versie met die ervoor', async () => {
    await toon();
    await kiesVersie('Januari');
    stappen = [];
    await kies('Acties voor versie Januari', 'Vergelijken met de vorige versie');
    await act(async () => {});
    expect(stappen).toEqual(['GET /api/services?versie=v1']);
    const tekst = screen.getByRole('dialog').textContent;
    expect(tekst).toContain('04:36');
    expect(tekst).toContain('04:40');
    expect(tekst).toContain('4100');
    await klik('Sluiten', within(screen.getByRole('dialog')));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 4000 });
  });

  it('noemt de versie in de import en in de naam van het CSV-bestand', async () => {
    const { bewaard } = await toon();
    await kies('Meer acties', 'CSV downloaden');
    await kiesVersie('Januari');
    await kies('Meer acties', 'CSV downloaden');
    expect(downloadBlobMock.mock.calls.map(([naam]) => naam)).toEqual(['dienstoverzicht_2026-12-21.csv', 'dienstoverzicht_vanaf_2027-01-01.csv']);
    expect(await (downloadBlobMock.mock.calls[1][1] as Blob).text()).toContain('4100');
    const XLSX = await import('xlsx');
    const boek = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(boek, XLSX.utils.json_to_sheet([{ Dienst: '4100', Start: '07:10', Eind: '15:00' }]), 'Blad1');
    const bestand = new File([new Uint8Array(XLSX.write(boek, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)], 'diensten.xlsx');
    await act(async () => { fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [bestand] } }); });
    const v = await vi.waitFor(() => { const w = venster('Diensten importeren'); expect(w).not.toBeNull(); return w!; }, { timeout: 4000 });
    expect(v.textContent).toContain('De lijst van versie Januari wordt vervangen door deze import.');
    expect(v.textContent).toContain('Eén dienst behoudt zijn afwijkingen per dagtype.');
    await klik('Importeren', within(v));
    expect(bewaard()[0].map((s) => [s.serviceNumber, s.startTime, s.varianten])).toEqual([['4100', '07:10', PER_VERSIE.v2[1].varianten]]);
    expect(bewaard()[1]).toEqual({ bulkReplace: true, versie: { id: 'v2', revisie: 'rev-v2' } });
  });
});

describe('Dienstoverzicht: de knop Dienstopbouw', () => {
  /** De knoppen van de kop, van links naar rechts. */
  const kopKnoppen = () => [...knop('Meer acties').parentElement!.parentElement!.querySelectorAll('button')].map((k) => k.getAttribute('aria-label') ?? k.textContent);

  it('staat voor planner en admin tussen het menu met de puntjes en Nieuwe dienst, en opent het scherm', async () => {
    for (const canAdminOverride of [false, true]) {
      const onNavigate = vi.fn();
      await toon({ canAdminOverride, onNavigate });
      expect(kopKnoppen()).toEqual(['Meer acties', 'Dienstopbouw', 'Nieuwe dienst']);
      await klik('Dienstopbouw');
      expect(onNavigate.mock.calls).toEqual([['dienstopbouw']]);
      cleanup();
    }
  });

  it('blijft staan in een verlopen versie en bij een laadfout, waar Nieuwe dienst wegvalt', async () => {
    const onNavigate = vi.fn();
    await toon({ onNavigate });
    await klik('Zomer', within(screen.getByRole('group', { name: 'Versie van de dienstregeling' })));
    await act(async () => {});
    expect(kopKnoppen()).toEqual(['Meer acties', 'Dienstopbouw']);
    await klik('Dienstopbouw');
    cleanup();
    laadstaat.nu = { ...laadstaat.nu, geslaagd: false, mislukt: true, fout: 'Het dienstoverzicht kon niet laden.', foutZonderData: true };
    await toon({ services: [], onNavigate });
    expect(kopKnoppen()).toEqual(['Meer acties', 'Dienstopbouw']);
    await klik('Dienstopbouw');
    expect(onNavigate.mock.calls).toEqual([['dienstopbouw'], ['dienstopbouw']]);
  });
});

describe('Dienstoverzicht: laden', () => {
  it('biedt na een mislukte eerste laadbeurt alleen opnieuw proberen aan', async () => {
    const opnieuw = vi.fn();
    laadstaat.nu = { ...laadstaat.nu, geslaagd: false, mislukt: true, fout: 'Het dienstoverzicht kon niet laden.', foutZonderData: true, opnieuw };
    await toon({ services: [] });
    expect(screen.queryByRole('button', { name: 'Nieuwe dienst' })).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    await klik(/opnieuw/i);
    expect(opnieuw).toHaveBeenCalledTimes(1);
  });

  it('houdt de lijst staan als alleen een latere verversing mislukte', async () => {
    laadstaat.nu = { ...laadstaat.nu, mislukt: true, fout: 'Het dienstoverzicht kon niet laden.' };
    await toon();
    expect(screen.getByText('Het dienstoverzicht kon niet laden.')).toBeTruthy();
    expect(knop('Dienst 2101 openen')).toBeTruthy();
  });
});
