import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ToastStack } from '../../components/ToastStack';
import type { FoutGroep, FoutStatus } from '../../components/systeemstatus/foutGroep';
import { RELEASE } from '../../lib/appVersion';
import type { ToastEventDetail } from '../../lib/ui';
import { DebugView } from './DebugView';

// C1: open het detail via het echte beheerscherm, ook vóór de opsplitsing.
// Alleen verzonnen voorvallen. De kaart van het laadplein staat hier los van.
const { apiFetch, apiJson } = vi.hoisted(() => ({ apiFetch: vi.fn(), apiJson: vi.fn() }));
vi.mock('../../lib/api', () => ({ apiFetch, apiJson }));
// De verbindingscontrole van het scherm doet normaal zelf een HEAD bij de start.
vi.mock('../../lib/useOnline', () => ({ useOnline: () => true, isOnlineNu: () => true }));
vi.mock('./OcpiCard', () => ({ OcpiCard: () => null }));

const tijd = '2026-11-04T23:30:24.000Z';
const volledig = {
  createdAt: tijd,
  view: 'proefscherm',
  role: 'planner',
  release: 'proefversie',
  online: false,
  url: 'https://voorbeeld.invalid/proef',
  userId: 'proef-42',
  userAgent: 'Proefbrowser 1.0',
  stack: 'Proeffout <voorbeeld>\n  bij proef (test.js:4:2)',
  breadcrumbs: [
    { t: '2026-11-04T23:30:21.000Z', soort: 'scherm', tekst: 'Open proefscherm' },
    { t: '2026-11-04T23:30:22.000Z', soort: 'fout-toast', tekst: 'Proef mislukt' },
  ],
};

function groep(id: string, laatsteVoorval: { createdAt: string } & Record<string, unknown>): FoutGroep {
  return {
    fingerprint: id, message: id, source: 'window.onerror', topFrame: null,
    aantal: 2, gebruikers: 1, releases: ['oude-versie'], status: 'open', regressie: false,
    eerste: '2026-11-03T11:00:00Z', laatste: tijd, laatsteVoorval,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-05T13:00:00Z'));
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Geen netwerk in deze proef'); }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

async function toonGroepen(groepen: FoutGroep[], statusBeschikbaar = true) {
  const opslaan = vi.fn().mockResolvedValue({});
  apiFetch.mockImplementation(async (pad: string) => {
    if (pad === '/api/client-errors?groepeer=1') return Response.json({ groepen, statusBeschikbaar });
    if (pad === '/api/health/schema') return Response.json({ ok: true, migraties: { ontbrekend: [], registerFout: null } });
    if (pad === '/api/health/details') return Response.json({ tables: {} });
    throw new Error('Onverwacht verzoek');
  });
  apiJson.mockImplementation(async (pad: string, init?: RequestInit) => {
    if (pad === '/api/client-errors') return [];
    if (pad === '/api/client-errors/status') return opslaan(init);
    throw new Error('Onverwacht verzoek');
  });
  const bewaar = vi.fn();
  render(<DebugView currentUser={{ id: 'test', name: 'Testbeheer', employeeId: 'test', role: 'admin' }}
    shifts={[]} services={[]} onSaveShifts={bewaar} onNavigate={vi.fn()} />);
  const melding = await screen.findByText(groepen[0].message);
  const element = melding.closest('table')!;
  return { tabel: within(element), rijen: element.tBodies[0].rows, bewaar, opslaan };
}

async function toonScherm(voorval: Record<string, unknown> = volledig) {
  const { tabel, bewaar } = await toonGroepen([
    groep('Proef A', { createdAt: tijd, ...voorval }), groep('Proef B', { createdAt: tijd }),
  ]);
  const knoppen = tabel.getAllByRole('button', { name: 'Details tonen' });
  return { tabel, eerste: knoppen[0], tweede: knoppen[1], bewaar };
}

describe('Systeemstatus · details van een foutgroep', () => {
  it('toont het tijdstip in Brussel, de gegevens van het laatste voorval en het volledige technische spoor', async () => {
    const { eerste, tabel } = await toonScherm();
    fireEvent.click(eerste);
    expect(tabel.getByText('Laatste voorval · do 5 nov, 00:30')).toBeTruthy();
    expect(tabel.getByText('scherm proefscherm · rol planner · release proefversie · offline · https://voorbeeld.invalid/proef · gebruiker proef-42')).toBeTruthy();
    expect(tabel.getByText('Proefbrowser 1.0')).toBeTruthy();
    expect(tabel.getByText(/Proeffout/).closest('pre')?.textContent).toBe(volledig.stack);
  });

  it('houdt de stappen in de ontvangen volgorde met hun eigen uur en markeert alleen de foutmelding rood', async () => {
    const { eerste, tabel } = await toonScherm();
    fireEvent.click(eerste);
    expect(tabel.getByText('Broodkruimels (laatste 10)')).toBeTruthy();
    const stappen = within(tabel.getByRole('list')).getAllByRole('listitem');
    expect(stappen.map(stap => Array.from(stap.children, deel => deel.textContent))).toEqual([
      ['23:30:21', 'scherm', 'Open proefscherm'],
      ['23:30:22', 'fout-toast', 'Proef mislukt'],
    ]);
    expect(tabel.getByText('scherm').classList.contains('text-slate-700')).toBe(true);
    expect(tabel.getByText('fout-toast').classList.contains('text-red-700')).toBe(true);
  });

  it('houdt een stap zonder tijdstip zichtbaar met een leeg uurvak', async () => {
    const { eerste, tabel } = await toonScherm({
      breadcrumbs: [{ soort: 'scherm', tekst: 'Eerste stap' }, volledig.breadcrumbs[1]],
    });
    fireEvent.click(eerste);
    const stappen = tabel.getAllByRole('listitem');
    expect(stappen).toHaveLength(2);
    expect(Array.from(stappen[0].children, deel => deel.textContent)).toEqual(['', 'scherm', 'Eerste stap']);
    expect(stappen[1].firstElementChild?.textContent).toBe('23:30:22');
  });

  it('houdt een gedeeltelijk ingevuld voorval leesbaar, ook met een lege lijst stappen', async () => {
    const { eerste, tabel } = await toonScherm({ online: true, userId: 'proef-7', breadcrumbs: [] });
    fireEvent.click(eerste);
    expect(tabel.getByText('online · gebruiker proef-7')).toBeTruthy();
    expect(tabel.getByText('Geen stack meegestuurd.')).toBeTruthy();
    expect(tabel.getByText('Geen broodkruimels bij dit voorval.')).toBeTruthy();
    expect(tabel.queryByRole('list')).toBeNull();
  });

  it('toont alle tien stappen, ook als ze in dezelfde seconde plaatsvonden', async () => {
    const stappen = Array.from({ length: 10 }, (_, i) => ({
      t: tijd, soort: 'scherm', tekst: `Stap ${i + 1}`,
    }));
    const { eerste, tabel } = await toonScherm({ breadcrumbs: stappen });
    fireEvent.click(eerste);
    const regels = tabel.getAllByRole('listitem');
    expect(regels.map(r => r.textContent)).toEqual(stappen.map(s => '23:30:24scherm' + s.tekst));
  });

  it('behoudt de terugvaltekst als de stappen geen lijst zijn en de fouttekst leeg is', async () => {
    const { eerste, tabel } = await toonScherm({ breadcrumbs: {}, stack: '', role: 'admin' });
    fireEvent.click(eerste);
    expect(tabel.getByText('rol admin')).toBeTruthy();
    expect(tabel.getByText('Geen stack meegestuurd.')).toBeTruthy();
    expect(tabel.getByText('Geen broodkruimels bij dit voorval.')).toBeTruthy();
  });

  it('wisselt tussen groepen en sluit zonder extra verzoek of schrijfactie', async () => {
    const { eerste, tweede, tabel, bewaar } = await toonScherm();
    const verzoeken = [apiFetch.mock.calls.length, apiJson.mock.calls.length];
    expect(tabel.queryByText(/Laatste voorval/)).toBeNull();
    expect(eerste.getAttribute('aria-expanded')).toBe('false');
    expect(eerste.querySelector('svg')?.classList.contains('lucide-chevron-right')).toBe(true);
    fireEvent.click(eerste);
    expect(eerste.getAttribute('aria-expanded')).toBe('true');
    expect(eerste.querySelector('svg')?.classList.contains('lucide-chevron-down')).toBe(true);
    expect(eerste.closest('tr')?.nextElementSibling?.querySelector('td')?.colSpan).toBe(7);
    expect(tabel.getByText('Proefbrowser 1.0')).toBeTruthy();
    fireEvent.click(tweede);
    expect(eerste.getAttribute('aria-expanded')).toBe('false');
    expect(eerste.querySelector('svg')?.classList.contains('lucide-chevron-right')).toBe(true);
    expect(tabel.getByRole('button', { name: 'Details verbergen' })).toBe(tweede);
    expect(tabel.queryByText('Proefbrowser 1.0')).toBeNull();
    expect(tabel.queryByText(/online|offline/)).toBeNull();
    // Proef B heeft enkel een tijdstip. Ook geen lege context- of browserregel.
    expect(tabel.getByText(/Laatste voorval/).nextElementSibling).toBe(tabel.getByText('Geen stack meegestuurd.'));
    expect(tabel.getByText('Geen broodkruimels bij dit voorval.')).toBeTruthy();
    fireEvent.click(tweede);
    expect(tabel.queryByText(/Laatste voorval/)).toBeNull();
    expect(tabel.getAllByRole('button', { name: 'Details tonen' })).toHaveLength(2);
    expect([apiFetch.mock.calls.length, apiJson.mock.calls.length]).toEqual(verzoeken);
    expect(bewaar).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});

// C2: het echte scherm en het echte rijmenu. Alle lees- en schrijfverzoeken
// eindigen in de test. De sleutel verschilt bewust van de zichtbare tekst.
function fout(id: string, velden: Partial<FoutGroep> = {}): FoutGroep {
  return { ...groep(id, { createdAt: tijd }), fingerprint: 'sleutel-' + id, ...velden };
}

describe('Systeemstatus · rijen van foutgroepen', () => {
  it('toont het volledige bericht, de referentie met uitleg en de bronregel', async () => {
    const bericht = 'Fout bij het openen van het proefscherm. '.repeat(5) + 'Einde van de melding.';
    const { rijen } = await toonGroepen([
      fout(bericht, { referentie: 'A7F3C1', topFrame: 'proef.js:34:2' }),
      fout('Zonder referentie'),
    ]);
    const cel = within(rijen[0].cells[1]);
    expect(cel.getByText(bericht).textContent).toBe(bericht);
    const code = cel.getByTitle('Referentie zoals de gebruiker die op het foutscherm ziet');
    expect(code.textContent).toBe('A7F3C1');
    expect(code.classList.contains('text-oker-700')).toBe(true);
    expect(cel.getByText('proef.js:34:2')).toBeTruthy();
    expect(cel.queryByText('geen bronregel')).toBeNull();
    const zonder = within(rijen[1].cells[1]);
    expect(zonder.queryByTitle(/Referentie/)).toBeNull();
    expect(zonder.getByText('geen bronregel').parentElement?.childElementCount).toBe(2);
  });

  it('vertaalt de zes bekende bronnen en behoudt een onbekende bron', async () => {
    const bronnen = [
      ['window.onerror', 'crash'], ['unhandledrejection', 'rejection'],
      ['error-toast', 'fout-toast'], ['react-boundary', 'render-crash'],
      ['gebruikersmelding', 'melding'], ['csp', 'CSP'], ['proefbron', 'proefbron'],
    ];
    const { rijen } = await toonGroepen(bronnen.map(([source], i) => fout('Bron ' + i, { source })));
    bronnen.forEach(([, label], i) => {
      const bron = within(rijen[i].cells[1]).getByText(label);
      expect(bron.classList.contains('font-mono')).toBe(false);
    });
  });

  it('onderscheidt aantallen en gebruikers en toont het laatste tijdstip in Brussel', async () => {
    const { rijen } = await toonGroepen([
      fout('Vaak', { aantal: 17, gebruikers: 3 }), fout('Tweemaal'),
    ]);
    expect(within(rijen[0].cells[2]).getByTitle('3 gebruikers').textContent).toBe('17×');
    expect(within(rijen[1].cells[2]).getByTitle('1 gebruiker').textContent).toBe('2×');
    expect(within(rijen[0].cells[3]).getByTitle('do 5 nov, 00:30').textContent).toBe('13 u geleden');
  });

  it('toont hoogstens de eerste drie releases in ontvangen volgorde en telt de overige', async () => {
    const releases = ['v5', 'v3', 'v4', 'v2', 'v1'];
    const { rijen } = await toonGroepen([0, 3, 4, 5].map(n => fout('Aantal ' + n, { releases: releases.slice(0, n) })));
    expect(Array.from(rijen, rij => Array.from(rij.cells[4].firstElementChild!.children, el => el.textContent))).toEqual([
      ['—'], ['v5', 'v3', 'v4'], ['v5', 'v3', 'v4', '+1'], ['v5', 'v3', 'v4', '+2'],
    ]);
  });

  it('maakt alleen genegeerde rijen vager en geeft Opnieuw voorrang op elke bewaarde status', async () => {
    const statussen: FoutStatus[] = ['open', 'opgelost', 'genegeerd'];
    const { rijen } = await toonGroepen([false, true].flatMap(regressie =>
      statussen.map(status => fout(status + (regressie ? ' terug' : ' normaal'), { status, regressie }))));
    expect(Array.from(rijen, rij => rij.classList.contains('opacity-60'))).toEqual([false, false, true, false, false, true]);
    expect(Array.from(rijen, rij => rij.cells[5].textContent)).toEqual([
      'Open', 'Opgelost', 'Genegeerd', 'Opnieuw', 'Opnieuw', 'Opnieuw',
    ]);
    for (const [i, rij] of Array.from(rijen).entries()) {
      expect(rij.cells[5].firstElementChild?.classList.contains(i < 3 ? 'bg-surface-soft' : 'bg-red-50')).toBe(true);
    }
  });

  it('laat zonder opslag de details beschikbaar en toont geen statusmenu', async () => {
    const { tabel, opslaan } = await toonGroepen([fout('Alleen lezen')], false);
    expect(tabel.queryByRole('button', { name: 'Status wijzigen' })).toBeNull();
    fireEvent.click(tabel.getByRole('button', { name: 'Details tonen' }));
    expect(tabel.getByText(/Laatste voorval/)).toBeTruthy();
    expect(opslaan).not.toHaveBeenCalled();
  });
});

// Het menu staat buiten de tabel in een portal. Geef enkel de knop een
// meetbare breedte, anders beschouwt het menu hem in jsdom als buiten beeld.
function openMenu(rij: HTMLTableRowElement) {
  const knop = within(rij).getByRole('button', { name: 'Status wijzigen' });
  vi.spyOn(knop, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 80, 40, 40));
  fireEvent.click(knop);
  const menu = document.getElementById(knop.getAttribute('aria-controls')!)!;
  return within(menu).getAllByRole<HTMLButtonElement>('menuitem');
}

function vangMeldingen() {
  const meldingen: ToastEventDetail[] = [];
  const ontvang = (e: Event) => meldingen.push((e as CustomEvent<ToastEventDetail>).detail);
  window.addEventListener('vhb-toast', ontvang);
  onTestFinished(() => window.removeEventListener('vhb-toast', ontvang));
  return meldingen;
}

const ladingen = () => apiFetch.mock.calls.filter(([pad]) => pad === '/api/client-errors?groepeer=1').length;

describe('Systeemstatus · status van een foutgroep', () => {
  it.each([
    ['open', ['Opgelost', 'Negeren'], 'opgelost', 'Opgelost', 'Gemarkeerd als opgelost, komt hij in een nieuwere release terug, dan heropent hij vanzelf.'],
    ['opgelost', ['Negeren', 'Heropenen'], 'genegeerd', 'Negeren', 'Genegeerd, blijft ook uit de weekmail.'],
    ['genegeerd', ['Opgelost', 'Heropenen'], 'open', 'Heropenen', 'Heropend.'],
  ] as const)('biedt bij %s de juiste acties en haalt de lijst opnieuw op na bewaren', async (status, keuzes, nieuw, keuze, tekst) => {
    const groepen = [fout('Andere groep'), fout('Doel', { status })];
    const { rijen, opslaan } = await toonGroepen(groepen);
    const meldingen = vangMeldingen();
    const items = openMenu(rijen[1]);
    expect(items.map(knop => knop.textContent)).toEqual(keuzes);
    expect(items.every(knop => !knop.disabled)).toBe(true);
    expect(opslaan).not.toHaveBeenCalled();
    // Alleen een nieuwe lezing van het antwoord kan de nieuwe tekst tonen.
    groepen[1] = { ...groepen[1], status: nieuw, message: 'Bijgewerkt' };
    await act(async () => { fireEvent.click(items.find(knop => knop.textContent === keuze)!); });
    expect(opslaan).toHaveBeenCalledTimes(1);
    expect(apiJson).toHaveBeenCalledWith('/api/client-errors/status', {
      method: 'POST', body: JSON.stringify({ fingerprint: 'sleutel-Doel', status: nieuw, release: RELEASE }),
    });
    expect(meldingen).toEqual([{ message: tekst, tone: 'success' }]);
    expect(ladingen()).toBe(2);
    expect(screen.getByText('Bijgewerkt')).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('schakelt bij bewaren alleen de twee keuzes van de betrokken rij uit', async () => {
    const { rijen, opslaan } = await toonGroepen([fout('Eerste'), fout('Tweede')]);
    let klaar!: () => void;
    opslaan.mockReturnValueOnce(new Promise<void>(resolve => { klaar = resolve; }));
    fireEvent.click(openMenu(rijen[1])[0]);
    expect(ladingen()).toBe(1);
    const bezig = openMenu(rijen[1]);
    expect(bezig.map(knop => knop.disabled)).toEqual([true, true]);
    expect(openMenu(rijen[0]).map(knop => knop.disabled)).toEqual([false, false]);
    await act(async () => { klaar(); });
    expect(ladingen()).toBe(2);
    expect(bezig.map(knop => knop.disabled)).toEqual([false, false]);
  });

  it('meldt een mislukte opslag en laat dezelfde wijziging opnieuw proberen', async () => {
    const { rijen, opslaan } = await toonGroepen([fout('Doel')]);
    const meldingen = vangMeldingen();
    opslaan.mockRejectedValueOnce(new Response(null, { status: 403 }));
    const negeren = openMenu(rijen[0])[1];
    await act(async () => { fireEvent.click(negeren); });
    expect(ladingen()).toBe(1);
    expect(meldingen[0].tone).toBe('error');
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    render(<ToastStack toasts={[{ id: 1, ...meldingen[0] }]} onDismiss={vi.fn()} />);
    expect(screen.getByText('Status opslaan is mislukt. Je hebt hiervoor geen rechten. Vraag de planning als dat niet klopt.')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Opnieuw proberen' })); });
    expect(opslaan).toHaveBeenCalledTimes(2);
    expect(opslaan.mock.calls[1]).toEqual(opslaan.mock.calls[0]);
    expect(ladingen()).toBe(2);
    expect(meldingen[1].tone).toBe('success');
    expect(fetch).not.toHaveBeenCalled();
  });
});
