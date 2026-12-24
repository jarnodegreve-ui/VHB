import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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

function groep(id: string, laatsteVoorval: { createdAt: string } & Record<string, unknown>) {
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
  vi.clearAllMocks();
});

async function toonScherm(voorval: Record<string, unknown> = volledig) {
  const groepen = [groep('Proef A', { createdAt: tijd, ...voorval }), groep('Proef B', { createdAt: tijd })];
  apiFetch.mockImplementation(async (pad: string) => {
    if (pad === '/api/client-errors?groepeer=1') return Response.json({ groepen, statusBeschikbaar: true });
    if (pad === '/api/health/schema') return Response.json({ ok: true, migraties: { ontbrekend: [], registerFout: null } });
    if (pad === '/api/health/details') return Response.json({ tables: {} });
    throw new Error('Onverwacht verzoek');
  });
  apiJson.mockImplementation(async (pad: string) => {
    if (pad === '/api/client-errors') return [];
    throw new Error('Onverwacht verzoek');
  });
  const bewaar = vi.fn();
  render(<DebugView currentUser={{ id: 'test', name: 'Testbeheer', employeeId: 'test', role: 'admin' }}
    shifts={[]} services={[]} onSaveShifts={bewaar} />);
  const melding = await screen.findByText('Proef A');
  const tabel = within(melding.closest('table')!);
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
    fireEvent.click(eerste);
    expect(eerste.getAttribute('aria-expanded')).toBe('true');
    expect(tabel.getByText('Proefbrowser 1.0')).toBeTruthy();
    fireEvent.click(tweede);
    expect(eerste.getAttribute('aria-expanded')).toBe('false');
    expect(tabel.getByRole('button', { name: 'Details verbergen' })).toBe(tweede);
    expect(tabel.queryByText('Proefbrowser 1.0')).toBeNull();
    expect(tabel.queryByText(/online|offline/)).toBeNull();
    expect(tabel.getByText('Geen stack meegestuurd.')).toBeTruthy();
    expect(tabel.getByText('Geen broodkruimels bij dit voorval.')).toBeTruthy();
    fireEvent.click(tweede);
    expect(tabel.queryByText(/Laatste voorval/)).toBeNull();
    expect(tabel.getAllByRole('button', { name: 'Details tonen' })).toHaveLength(2);
    expect([apiFetch.mock.calls.length, apiJson.mock.calls.length]).toEqual(verzoeken);
    expect(bewaar).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
