import { useState } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.hoisted(() => vi.fn());
const notify = vi.hoisted(() => vi.fn());
const meldSchrijffout = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api', async (importOriginal) => ({ ...await importOriginal<typeof import('../../lib/api')>(), apiFetch }));
vi.mock('../../lib/ui', async (importOriginal) => ({ ...await importOriginal<typeof import('../../lib/ui')>(), notify }));
vi.mock('../../lib/fouten', async (importOriginal) => ({ ...await importOriginal<typeof import('../../lib/fouten')>(), meldSchrijffout }));

import type { MonthCell } from '../../lib/monthPlanning';
import { addDaysIso, maandNaarParam } from '../../lib/maandplanning';
import { isoDate } from '../../lib/availability';
import { useCelDetail } from './useCelDetail';
import { useTweewekenVenster } from './useTweewekenVenster';

/**
 * Het celdetail met de dienstnotities, zoals het tot 09-10 in CapacityView.tsx
 * stond. Deze tests leggen vast wat bij de verplaatsing gelijk moest blijven:
 * welke aanroep er vertrekt, wat er daarna in de kaart staat, welke melding
 * er komt en wanneer het venster sluit.
 */
const antwoord = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
const dienst: MonthCell = { code: '2101', kind: 'service', label: 'Dienst 2101', segments: ['05:30 - 13:45'] };
const rudy = { id: '7', name: 'Rudy Declercq', section: 'Regulier' };
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };
const oktober = { monthFrom: '2026-10-01', monthTo: '2026-10-31' };

const opzet = async (notities: unknown = [{ driverId: 7, date: '2026-10-15', note: 'Bus 412' }]) => {
  apiFetch.mockResolvedValueOnce(antwoord(notities));
  const hook = renderHook((p: { monthFrom: string; monthTo: string }) => useCelDetail(p), { initialProps: oktober });
  await flush();
  return { ...hook, nu: () => hook.result.current };
};

beforeEach(() => { apiFetch.mockReset(); notify.mockClear(); meldSchrijffout.mockClear(); });
afterEach(() => { cleanup(); });

describe('notities laden', () => {
  it('vraagt de notities van de maand op bij het openen en opnieuw bij een maandwissel', async () => {
    const { nu, rerender } = await opzet();
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(apiFetch).toHaveBeenCalledWith('/api/planning-notes?from=2026-09-17&to=2026-11-14');
    expect(nu().notes.get('7:2026-10-15')).toBe('Bus 412');

    apiFetch.mockResolvedValueOnce(antwoord([]));
    rerender({ monthFrom: '2026-11-01', monthTo: '2026-11-30' });
    await flush();
    expect(apiFetch).toHaveBeenLastCalledWith('/api/planning-notes?from=2026-10-18&to=2026-12-14');
    expect(nu().notes.size).toBe(0);
  });

  it('een mislukte of onleesbare laadbeurt laat de kaart met rust: notities zijn nice-to-have', async () => {
    const { nu, rerender } = await opzet();
    apiFetch.mockResolvedValueOnce(antwoord({ error: 'weg' }, 500));
    rerender({ monthFrom: '2026-11-01', monthTo: '2026-11-30' });
    await flush();
    expect(nu().notes.get('7:2026-10-15')).toBe('Bus 412');
    apiFetch.mockRejectedValueOnce(new Error('offline'));
    rerender({ monthFrom: '2026-12-01', monthTo: '2026-12-31' });
    await flush();
    expect(nu().notes.get('7:2026-10-15')).toBe('Bus 412');
    expect(meldSchrijffout).not.toHaveBeenCalled();
  });
});

describe('notities geladen (tegenlezing 23-11)', () => {
  it('pas waar zodra de notities van deze maand binnen zijn, ook na een mislukte lezing; een maandwissel zet het terug tot die maand binnen is', async () => {
    let los!: (v: unknown) => void;
    apiFetch.mockReturnValueOnce(new Promise((r) => { los = r; }));
    const { result, rerender } = renderHook((p: { monthFrom: string; monthTo: string }) => useCelDetail(p), { initialProps: oktober });
    await flush();
    expect(result.current.notesGeladen).toBe(false);
    await act(async () => { los(antwoord([{ driverId: 7, date: '2026-10-15', note: 'Bus 412' }])); await Promise.resolve(); await Promise.resolve(); });
    expect(result.current.notesGeladen).toBe(true);

    apiFetch.mockResolvedValueOnce(antwoord({ error: 'weg' }, 500));
    rerender({ monthFrom: '2026-11-01', monthTo: '2026-11-30' });
    expect(result.current.notesGeladen).toBe(false);
    await flush();
    expect(result.current.notesGeladen).toBe(true);
  });

  it('een laat antwoord van de vorige maand raakt de notities en de vlag van de nieuwe maand niet', async () => {
    let losOktober!: (v: unknown) => void;
    apiFetch.mockReturnValueOnce(new Promise((r) => { losOktober = r; }));
    const { result, rerender } = renderHook((p: { monthFrom: string; monthTo: string }) => useCelDetail(p), { initialProps: oktober });
    apiFetch.mockResolvedValueOnce(antwoord([{ driverId: 7, date: '2026-11-03', note: 'November' }]));
    rerender({ monthFrom: '2026-11-01', monthTo: '2026-11-30' });
    await flush();
    expect(result.current.notesGeladen).toBe(true);
    await act(async () => { losOktober(antwoord([{ driverId: 7, date: '2026-10-15', note: 'Bus 412' }])); await Promise.resolve(); await Promise.resolve(); });
    expect(result.current.notes.get('7:2026-11-03')).toBe('November');
    expect(result.current.notes.has('7:2026-10-15')).toBe(false);
    expect(result.current.notesGeladen).toBe(true);
  });
});

// Op een groot scherm toont het bord twee weken, ook over een
// maandwissel. De server geeft alleen de gevraagde dagen terug.
describe('notities rond een maandwissel', () => {
  const server = (notities: Array<{ driverId: number; date: string; note: string }>) => apiFetch.mockImplementation(async (pad: string) => {
    const q = new URL(pad, 'http://x').searchParams;
    return antwoord(notities.filter((n) => n.date >= q.get('from')! && n.date <= q.get('to')!));
  });

  it('een notitie van de eerste dagen van de volgende maand staat op het bord en opent met haar tekst', async () => {
    server([{ driverId: 7, date: '2027-01-04', note: 'Neem bus 412' }]);
    const { result } = renderHook(() => useCelDetail({ monthFrom: '2026-12-01', monthTo: '2026-12-31' }));
    await flush();
    expect(result.current.notes.get('7:2027-01-04')).toBe('Neem bus 412');
    act(() => { result.current.open(rudy, '2027-01-04', dienst); });
    expect(result.current.noteDraft).toBe('Neem bus 412');
  });

  /** Het bord zoals CapacityView het samenstelt: de hoofdmaand, het venster en de notities. */
  const useBord = (dagParam: string | null) => {
    const [maand, setMaand] = useState(() => { const d = dagParam ? new Date(`${dagParam}T00:00:00`) : new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
    const monthParam = maandNaarParam(maand);
    useCelDetail({ monthFrom: `${monthParam}-01`, monthTo: isoDate(new Date(maand.getFullYear(), maand.getMonth() + 1, 0)) });
    return useTweewekenVenster({
      startMaand: dagParam ? maand : null, monthParam, maandParam: null, zetMaandParam: () => undefined, dagParam, setViewMonth: setMaand,
      todayIso: isoDate(new Date()), toonRaster: true, dagBijUitvouwen: null, toonRasterDag: () => undefined,
    });
  };

  it('vraagt altijd de notities van alle veertien dagen in beeld: elke dag van dertien maanden, bij het openen, na bladeren en langs een link naar een dag', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    apiFetch.mockReturnValue(new Promise(() => undefined));
    const mis: string[] = [];
    const kijk = (wat: string, dagen: string[]) => {
      const q = new URL(apiFetch.mock.lastCall![0], 'http://x').searchParams;
      if (dagen[0] < q.get('from')! || dagen[13] > q.get('to')!) mis.push(`${wat}: ${dagen[0]} tot ${dagen[13]}`);
    };
    for (let i = 0; i < 396; i += 1) {
      const dag = addDaysIso('2026-12-01', i);
      vi.setSystemTime(new Date(`${dag}T10:00:00`));
      for (const link of [null, addDaysIso(dag, 45)]) {
        const { result, unmount } = renderHook(() => useBord(link));
        kijk(`${dag}${link ? ` langs ${link}` : ''}`, result.current.windowDates);
        for (const blader of ['goNextWindow', 'goNextWindow', 'goNextWindow', 'goPrevWindow', 'goPrevWindow', 'goPrevWindow', 'goPrevWindow'] as const) {
          act(() => { result.current[blader](); });
          kijk(`${dag} na ${blader}`, result.current.windowDates);
        }
        unmount();
      }
    }
    vi.useRealTimers();
    expect(mis).toEqual([]);
  });
});

// Zonder de notities ziet een dag met een notitie eruit als een dag
// zonder. Wie dan schrijft, vervangt de bestaande zonder het te weten.
describe('notities die niet laden', () => {
  it.each([
    ['een fout van de server', () => apiFetch.mockResolvedValueOnce(antwoord({ error: 'weg' }, 500))],
    ['geen verbinding', () => apiFetch.mockRejectedValueOnce(new Error('offline'))],
    ['een onleesbaar antwoord', () => apiFetch.mockResolvedValueOnce(antwoord({ raar: true }))],
  ])('%s: de vlag staat aan, en gaat pas uit als de notities er zijn', async (_wat, faal) => {
    faal();
    const { result } = renderHook(() => useCelDetail(oktober));
    await flush();
    expect(result.current.notesFout).toBe(true);
    // De cel gaat wel open: een dienst overzetten of terugdraaien blijft kunnen.
    expect(result.current.notesGeladen).toBe(true);

    let los!: (v: unknown) => void;
    apiFetch.mockReturnValueOnce(new Promise((r) => { los = r; }));
    act(() => { void result.current.herlaadNotes(); });
    // Tijdens het opnieuw laden blijft de melding staan en gaat er geen cel open.
    expect([result.current.notesFout, result.current.notesGeladen]).toEqual([true, false]);
    await act(async () => { los(antwoord([{ driverId: 7, date: '2026-10-15', note: 'Bus 412' }])); await Promise.resolve(); await Promise.resolve(); });
    expect([result.current.notesFout, result.current.notesGeladen]).toEqual([false, true]);
    act(() => { result.current.open(rudy, '2026-10-15', dienst); });
    expect(result.current.noteDraft).toBe('Bus 412');
  });
});

describe('openen en sluiten', () => {
  it('open zet de cel en de bestaande notitie als concept; een dag zonder notitie geeft een leeg concept; sluit haalt de cel weg', async () => {
    const { nu } = await opzet();
    act(() => { nu().open(rudy, '2026-10-15', dienst); });
    expect(nu().selected).toEqual({ driverName: 'Rudy Declercq', driverId: '7', iso: '2026-10-15', cell: dienst });
    expect(nu().noteDraft).toBe('Bus 412');
    act(() => { nu().open(rudy, '2026-10-16', dienst); });
    expect(nu().selected?.iso).toBe('2026-10-16');
    expect(nu().noteDraft).toBe('');
    act(() => { nu().sluit(); });
    expect(nu().selected).toBeNull();
  });
});

describe('notitie opslaan', () => {
  it('PUT met chauffeur, dag en de tekst zoals getypt; daarna de getrimde notitie in de kaart, de toast en het venster dicht', async () => {
    const { nu } = await opzet();
    act(() => { nu().open(rudy, '2026-10-15', dienst); });
    act(() => { nu().setNoteDraft('  Eerst tanken  '); });
    apiFetch.mockResolvedValueOnce(antwoord({}));
    await act(async () => { await nu().saveNote(); });
    expect(apiFetch).toHaveBeenLastCalledWith('/api/planning-notes', {
      method: 'PUT',
      body: JSON.stringify({ driverId: '7', date: '2026-10-15', note: '  Eerst tanken  ' }),
    });
    expect(nu().notes.get('7:2026-10-15')).toBe('Eerst tanken');
    expect(notify).toHaveBeenCalledWith('Notitie opgeslagen, de chauffeur krijgt een melding.', 'success');
    expect(nu().selected).toBeNull();
    expect(nu().isSavingNote).toBe(false);
  });

  it('een lege tekst verwijdert de notitie uit de kaart, met de eigen toast', async () => {
    const { nu } = await opzet();
    act(() => { nu().open(rudy, '2026-10-15', dienst); });
    act(() => { nu().setNoteDraft('   '); });
    apiFetch.mockResolvedValueOnce(antwoord({}));
    await act(async () => { await nu().saveNote(); });
    expect(nu().notes.has('7:2026-10-15')).toBe(false);
    expect(notify).toHaveBeenCalledWith('Notitie verwijderd.', 'success');
    expect(nu().selected).toBeNull();
  });

  it('een fout van de server geeft dezelfde melding met Opnieuw proberen, en het venster blijft open', async () => {
    const { nu } = await opzet();
    act(() => { nu().open(rudy, '2026-10-15', dienst); });
    act(() => { nu().setNoteDraft('Eerst tanken'); });
    apiFetch.mockResolvedValueOnce(antwoord({ error: 'Databank even weg' }, 500));
    await act(async () => { await nu().saveNote(); });
    expect(meldSchrijffout).toHaveBeenCalledWith('Notitie opslaan', { status: 500, message: 'Databank even weg' }, expect.any(Function));
    expect(notify).not.toHaveBeenCalled();
    expect(nu().selected?.driverId).toBe('7');
    expect(nu().notes.get('7:2026-10-15')).toBe('Bus 412');
    expect(nu().isSavingNote).toBe(false);
    // Opnieuw proberen = dezelfde PUT nog eens.
    apiFetch.mockResolvedValueOnce(antwoord({}));
    await act(async () => { meldSchrijffout.mock.calls[0][2](); await flush(); });
    expect(apiFetch).toHaveBeenCalledTimes(3);
    expect(nu().selected).toBeNull();
  });

  it('een netwerkfout geeft dezelfde melding met de fout zelf', async () => {
    const { nu } = await opzet();
    act(() => { nu().open(rudy, '2026-10-15', dienst); });
    const fout = new Error('offline');
    apiFetch.mockRejectedValueOnce(fout);
    await act(async () => { await nu().saveNote(); });
    expect(meldSchrijffout).toHaveBeenCalledWith('Notitie opslaan', fout, expect.any(Function));
    expect(nu().selected?.driverId).toBe('7');
  });

  it('zonder open cel vertrekt er niets, en tijdens het opslaan geen tweede PUT', async () => {
    const { nu } = await opzet();
    await act(async () => { await nu().saveNote(); });
    expect(apiFetch).toHaveBeenCalledTimes(1);

    act(() => { nu().open(rudy, '2026-10-15', dienst); });
    let klaar!: (v: unknown) => void;
    apiFetch.mockReturnValueOnce(new Promise((r) => { klaar = r; }));
    let eerste!: Promise<void>;
    act(() => { eerste = nu().saveNote(); });
    expect(nu().isSavingNote).toBe(true);
    await act(async () => { await nu().saveNote(); });
    expect(apiFetch).toHaveBeenCalledTimes(2);
    await act(async () => { klaar(antwoord({})); await eerste; });
    expect(nu().isSavingNote).toBe(false);
  });
});
