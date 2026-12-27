import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PlanningMatrixImportHistory } from '../types';

const { verstuurd } = vi.hoisted(() => ({ verstuurd: vi.fn() }));
vi.mock('../lib/api', async (echt) => ({ ...(await echt<typeof import('../lib/api')>()), apiFetch: verstuurd }));

import { ImportGeschiedenisRij } from './ImportGeschiedenisRij';

/**
 * *Zet terug* vervangt de planning van de dagen van die import. Twee dingen mag deze rij daarom nooit zelf: iets versturen, en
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
/** Zoveel dat elke grens die iemand erin zou zetten, overschreden is. */
const veel = (wat: string) => Array.from({ length: 40 }, (_, i) => `${wat} ${i + 1}`);

beforeEach(() => {
  verstuurd.mockReset();
  vi.stubGlobal('fetch', verstuurd);
  vi.stubGlobal('XMLHttpRequest', verstuurd);
  // Op een signaal als `vhb-planning-changed` haalt een ander deel van het portaal iets op.
  vi.stubGlobal('dispatchEvent', verstuurd);
  vi.useFakeTimers();
  // Een halve minuut na de import hieronder.
  vi.setSystemTime(new Date('2026-12-21T09:30:30Z'));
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
    ['met veel om na te kijken', { unknownCodes: veel('XQ'), unmatchedDrivers: veel('T. Voorbeeld') }],
    ['voor een periode die voorbij is', { periodStart: '2019-01-01', periodEnd: '2019-01-31' }],
    ['van jaren geleden, met nul dagen en zonder bestand, naam of periode', { createdAt: '2019-03-04T08:00:00Z', importedDays: 0, generatedShifts: 0, filename: null, importedBy: null, periodStart: null, periodEnd: null, snapshotPath: undefined }],
  ])('een import %s: de knop staat er alleen als het scherm een actie geeft, en staat dan aan', (_naam, velden) => {
    const gegevens = invoer(velden), vraag = vi.fn();
    const { container, rerender, unmount } = render(<ImportGeschiedenisRij gegevens={gegevens} knopUit={false} />);
    /** Alles waar je op kan tikken, met het toetsenbord naartoe kan, of wat zelf iets ophaalt. */
    const bruikbaar = () => container.querySelectorAll('a, button, input, form, [role], [tabindex], [src], [href]');
    expect(bruikbaar()).toHaveLength(0);
    rerender(<ImportGeschiedenisRij gegevens={gegevens} knopUit={false} onVraagTerugzetten={vraag} />);
    expect(bruikbaar()).toHaveLength(1);
    expect(knop()?.textContent).toBe('Zet terug');
    expect(knop()?.disabled).toBe(false);
    rerender(<ImportGeschiedenisRij gegevens={gegevens} knopUit={false} />);
    expect(bruikbaar()).toHaveLength(0);
    // Ook wie de knop meteen krijgt, vraagt niets uit zichzelf, wat er ook in de rij staat.
    unmount();
    render(<ImportGeschiedenisRij gegevens={gegevens} knopUit={false} onVraagTerugzetten={vraag} />);
    vi.advanceTimersByTime(60_000);
    expect(vraag).not.toHaveBeenCalled();
    fireEvent.click(knop()!);
    expect(vraag).toHaveBeenCalledTimes(1);
  });

  it('vraagt het één keer per klik op de knop, en nooit uit zichzelf', () => {
    const vraag = vi.fn();
    const { container, rerender, unmount } = render(<ImportGeschiedenisRij gegevens={invoer()} knopUit={false} onVraagTerugzetten={vraag} />);
    rerender(<ImportGeschiedenisRij gegevens={invoer({ createdAt: '2026-12-22T09:30:00Z' })} knopUit={false} onVraagTerugzetten={vraag} />);
    vi.advanceTimersByTime(60_000);
    for (const deel of container.querySelectorAll('*')) {
      for (const gebaar of [
        fireEvent.mouseEnter, fireEvent.mouseOver, fireEvent.mouseMove, fireEvent.mouseLeave, fireEvent.focus, fireEvent.blur,
        fireEvent.pointerDown, fireEvent.mouseDown, fireEvent.touchStart, fireEvent.pointerUp, fireEvent.mouseUp, fireEvent.touchEnd,
        fireEvent.doubleClick, fireEvent.contextMenu, fireEvent.wheel,
      ]) gebaar(deel);
      // Van een toets op de knop maakt de browser zelf een klik. Luistert de rij daarnaast ook naar de toets, dan vraagt ze het twee keer.
      for (const key of ['Enter', ' ', 'Escape', 'Delete']) { fireEvent.keyDown(deel, { key }); fireEvent.keyUp(deel, { key }); }
      if (!deel.closest('button')) fireEvent.click(deel);
    }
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
    // Uit, niet bezig: het terugzetten kan ook bij een andere rij lopen.
    expect(knop()?.getAttribute('aria-busy')).toBeNull();
    fireEvent.click(knop()!);
    expect(vraag).not.toHaveBeenCalled();
    rerender(<ImportGeschiedenisRij gegevens={invoer()} knopUit={false} onVraagTerugzetten={vraag} />);
    expect(knop()?.disabled).toBe(false);
    fireEvent.click(knop()!);
    expect(vraag).toHaveBeenCalledTimes(1);
  });

  it('volgt wat het scherm nu meegeeft: de gegevens en de actie', () => {
    const eerst = vi.fn(), nu = vi.fn();
    const { container, rerender } = render(<ImportGeschiedenisRij gegevens={invoer()} knopUit={false} onVraagTerugzetten={eerst} />);
    rerender(<ImportGeschiedenisRij gegevens={invoer({ importedDays: 7, filename: 'week.xlsx' })} knopUit={false} onVraagTerugzetten={nu} />);
    expect(container.textContent).toContain('week.xlsx');
    expect(container.textContent).toContain('7 dagen');
    fireEvent.click(knop()!);
    expect([eerst.mock.calls.length, nu.mock.calls.length]).toEqual([0, 1]);
  });

  it('haalt alleen binnen wat nodig is om te tekenen', () => {
    const bron = readFileSync(`${__dirname}/ImportGeschiedenisRij.tsx`, 'utf8');
    const bronnen = [...bron.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    // Een lijst van wat mag, want aan een naam zie je niet of een bestand iets verstuurt. Komt hier iets bij, kijk dat dan eerst na.
    expect(bronnen.sort()).toEqual(['../lib/format', '../types', './Card', './primitives', 'lucide-react']);
    // De rij krijgt alles van het scherm. Ook van de browser zelf heeft ze niets nodig.
    expect(bron).not.toMatch(/\bimport\s*\(|\b(?:fetch|open|dispatchEvent|XMLHttpRequest|WebSocket|BroadcastChannel|EventSource|Worker|Image|window|document|navigator|location|history|localStorage|sessionStorage|indexedDB|globalThis|self|style)\b/);
    // Ze luistert op één plaats: de klik op de knop.
    expect(bron.match(/\bon[A-Z]\w*=/g)).toEqual(['onClick=']);
    // En ze beslist niets: of de knop er staat en wat ze doet, komt van de actie, en of ze aan staat van `knopUit`.
    for (const stuk of [/\{onVraagTerugzetten && \(\s*<Button\b/, /\sonClick=\{onVraagTerugzetten\}/, /\sdisabled=\{knopUit\}/]) expect(bron).toMatch(stuk);
  });
});
