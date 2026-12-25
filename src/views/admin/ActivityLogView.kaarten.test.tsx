import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ActivityLogEntry } from '../../types';
import { ActivityLogView } from './ActivityLogView';

const { downloadBlob, apiFetch } = vi.hoisted(() => ({ downloadBlob: vi.fn(), apiFetch: vi.fn() }));
vi.mock('../../lib/ui', async (origineel) => ({ ...await origineel<typeof import('../../lib/ui')>(), downloadBlob }));
vi.mock('../../lib/api', () => ({ apiFetch }));
vi.mock('../../lib/useOnline', () => ({ useOnline: () => true, isOnlineNu: () => true }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-07-11T12:00:00Z'));
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: true,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
  }));
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Geen netwerk in deze proef'); }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  const netwerk = globalThis.fetch;
  vi.unstubAllGlobals();
  expect(netwerk).not.toHaveBeenCalled();
  expect(apiFetch).not.toHaveBeenCalled();
});

const acties: ActivityLogEntry[] = [
  { id: 'a', createdAt: '2026-07-11T09:00:00Z', actorName: 'Groep A', actorRole: 'planner', category: 'services', action: 'Rit aangepast', details: 'Vertrek' },
  { id: 'b', createdAt: '2026-07-11T08:00:00Z', actorName: 'Groep B', actorRole: 'admin', category: 'leave', action: 'Verlof gepland', details: 'Namiddag' },
];

function toon() {
  render(<ActivityLogView entries={acties} aanwezigheid={[
    { userId: '1', naam: 'Ploeg A', rol: 'planner', van: '2026-07-11T07:00:00Z', tot: '2026-07-11T07:40:00Z', land: 'BE' },
    { userId: '2', naam: 'Ploeg B', rol: 'admin', van: '2026-07-11T08:00:00Z', tot: '2026-07-11T08:25:00Z', land: 'NL' },
    { userId: '1', naam: 'Ploeg A', rol: 'planner', van: '2026-07-10T07:00:00Z', tot: '2026-07-10T07:10:00Z', land: 'BE' },
  ]} />);
}

const knop = (name: RegExp) => screen.getByRole('button', { name });

describe('Activiteit met beide kaarten', () => {
  it('houdt de juiste rij en de standaardkeuze bij het wisselen van filter en dag', () => {
    toon();
    const eerste = knop(/^Ploeg A, 40 min/);
    const tweede = knop(/^Ploeg B, 25 min/);
    fireEvent.click(eerste);
    expect(eerste.getAttribute('aria-expanded')).toBe('true');
    expect(tweede.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(knop(/^Buiten België: 1/));
    expect(screen.queryByRole('button', { name: /^Ploeg A,/ })).toBeNull();
    expect(knop(/^Ploeg B,/).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(knop(/^gisteren: 1 actief/));
    expect(knop(/^Ploeg A, 10 min/).getAttribute('aria-expanded')).toBe('false');
    expect(knop(/^Tijd op portaal, gisteren, 1 persoon/)).toBeTruthy();
    fireEvent.click(knop(/^vandaag: 2 actief/));
    expect(knop(/^Buiten België: 1/).getAttribute('aria-pressed')).toBe('true');
    expect(knop(/^Ploeg B,/).getAttribute('aria-expanded')).toBe('true');
  });

  it('laat een gekozen persoon weg uit de tijd en houdt beide rijen beschikbaar', () => {
    toon();
    fireEvent.click(knop(/^Tijd op portaal, vandaag, 2 personen/));
    fireEvent.click(screen.getByLabelText('Ploeg A telt mee'));
    expect(knop(/^Tijd op portaal, vandaag, 1 persoon, zonder 1/)).toBeTruthy();
    expect(screen.getByText('25', { selector: 'dd' })).toBeTruthy();
    expect(knop(/^Ploeg A, 40 min/)).toBeTruthy();
    expect(knop(/^Ploeg B, 25 min/)).toBeTruthy();
    fireEvent.click(knop(/^Iedereen$/));
    expect(knop(/^Tijd op portaal, vandaag, 2 personen/)).toBeTruthy();
  });

  it('houdt het logboek en de download bij de gekozen persoon, los van de dagstrip', async () => {
    toon();
    fireEvent.change(screen.getByLabelText('Wie'), { target: { value: 'Groep B' } });
    fireEvent.click(knop(/^gisteren: 1 actief/));
    const dag = within(screen.getByRole('region', { name: 'Vandaag' }));
    expect(dag.getByText('Verlof gepland')).toBeTruthy();
    expect(dag.queryByText('Rit aangepast')).toBeNull();
    fireEvent.click(knop(/^CSV$/));
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    const [naam, inhoud] = downloadBlob.mock.calls[0];
    expect(naam).toBe('vhb-activiteit-7d-2026-07-11.csv');
    const tekst = await inhoud.text();
    expect(tekst).toContain('Verlof gepland');
    expect(tekst).not.toContain('Rit aangepast');
  });
});
