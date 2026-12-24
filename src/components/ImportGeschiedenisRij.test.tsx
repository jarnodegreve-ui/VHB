import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PlanningMatrixImportHistory } from '../types';

const { verstuurd } = vi.hoisted(() => ({ verstuurd: vi.fn() }));
vi.mock('../lib/api', async (echt) => ({ ...(await echt<typeof import('../lib/api')>()), apiFetch: verstuurd }));

import { ImportGeschiedenisRij } from './ImportGeschiedenisRij';

/**
 * *Zet terug* vervangt de volledige planning. Twee dingen mag deze rij daarom nooit zelf: iets versturen, en
 * beslissen wie de knop ziet. Wat er in een rij staat, en de weg van de tik tot het terugzetten, staat in
 * ManageSchedulesView.test.tsx.
 */

/** Alles is verzonnen. Het herstelpunt zit erbij zoals het scherm het doorgeeft: de rij mag er niets mee doen. */
const invoer = (extra: Partial<PlanningMatrixImportHistory> = {}): PlanningMatrixImportHistory => ({
  id: 'januari', createdAt: '2026-12-21T09:30:00Z',
  importedDays: 31, detectedDrivers: 24, generatedShifts: 612, matchedServices: 598, skippedAbsences: 8,
  unknownCodes: [], unmatchedDrivers: [],
  filename: 'januari.xlsx', importedBy: 'Test Planner', periodStart: '2027-01-01', periodEnd: '2027-01-31',
  snapshotPath: 'herstel/januari.json',
  ...extra,
});
const knop = () => screen.queryByRole('button') as HTMLButtonElement | null;

beforeEach(() => {
  verstuurd.mockReset();
  vi.stubGlobal('fetch', verstuurd);
  vi.stubGlobal('XMLHttpRequest', verstuurd);
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.advanceTimersByTime(60_000);
  expect(verstuurd).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('De rij van een import: het scherm beslist, de rij vraagt alleen', () => {
  it.each<[string, Partial<PlanningMatrixImportHistory>]>([
    ['met een herstelpunt', {}],
    ['zonder herstelpunt', { snapshotPath: null }],
    ['met iets om na te kijken', { unknownCodes: ['XQ9'], unmatchedDrivers: ['T. Voorbeeld'] }],
    ['van vroeger, zonder bestand, naam en periode', { filename: null, importedBy: null, periodStart: null, periodEnd: null, snapshotPath: undefined }],
  ])('een import %s: de knop staat er alleen als het scherm een actie geeft', (_naam, velden) => {
    const gegevens = invoer(velden);
    const { rerender } = render(<ImportGeschiedenisRij gegevens={gegevens} knopUit={false} />);
    expect(knop()).toBeNull();
    rerender(<ImportGeschiedenisRij gegevens={gegevens} knopUit={false} onVraagTerugzetten={vi.fn()} />);
    expect(knop()?.textContent).toBe('Zet terug');
    rerender(<ImportGeschiedenisRij gegevens={gegevens} knopUit={false} />);
    expect(knop()).toBeNull();
  });

  it('vraagt het één keer per klik op de knop, en nooit uit zichzelf', () => {
    const vraag = vi.fn();
    const { container, rerender, unmount } = render(<ImportGeschiedenisRij gegevens={invoer()} knopUit={false} onVraagTerugzetten={vraag} />);
    rerender(<ImportGeschiedenisRij gegevens={invoer({ createdAt: '2026-12-22T09:30:00Z' })} knopUit={false} onVraagTerugzetten={vraag} />);
    vi.advanceTimersByTime(60_000);
    for (const gebaar of [fireEvent.mouseOver, fireEvent.focus, fireEvent.pointerDown, fireEvent.mouseDown, fireEvent.touchStart, fireEvent.contextMenu, fireEvent.blur]) gebaar(knop()!);
    for (const naast of container.querySelectorAll('div, p, span')) if (!naast.closest('button')) fireEvent.click(naast);
    expect(vraag).not.toHaveBeenCalled();
    fireEvent.click(knop()!);
    expect(vraag).toHaveBeenCalledTimes(1);
    fireEvent.click(knop()!);
    expect(vraag).toHaveBeenCalledTimes(2);
    unmount();
    vi.advanceTimersByTime(60_000);
    expect(vraag).toHaveBeenCalledTimes(2);
  });

  it('staat de knop uit, dan staat ze er nog en doet een klik niets', () => {
    const vraag = vi.fn();
    const { rerender } = render(<ImportGeschiedenisRij gegevens={invoer()} knopUit onVraagTerugzetten={vraag} />);
    expect(knop()?.disabled).toBe(true);
    fireEvent.click(knop()!);
    expect(vraag).not.toHaveBeenCalled();
    rerender(<ImportGeschiedenisRij gegevens={invoer()} knopUit={false} onVraagTerugzetten={vraag} />);
    expect(knop()?.disabled).toBe(false);
    fireEvent.click(knop()!);
    expect(vraag).toHaveBeenCalledTimes(1);
  });

  it('haalt niets binnen waarmee iets te versturen is', () => {
    const bron = readFileSync(`${__dirname}/ImportGeschiedenisRij.tsx`, 'utf8');
    const bronnen = [...bron.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect(bronnen).toContain('./primitives');
    expect(bronnen.filter((pad) => /api|supabase|realtime|\/(app|views)\//i.test(pad))).toEqual([]);
    expect(bron).not.toMatch(/\bimport\s*\(|\bfetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource/i);
  });
});
