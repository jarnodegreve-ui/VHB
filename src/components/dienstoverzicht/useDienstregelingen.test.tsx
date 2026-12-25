import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * De versies van het dienstoverzicht (28C): welke versie gekozen is, wanneer
 * haar diensten opgehaald worden en wat er na een wijziging opnieuw geladen
 * wordt. Alleen `apiFetch` is vervangen, de rest van de weg naar de server is echt.
 */
const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('../../lib/api', async (echt) => ({ ...(await echt<typeof import('../../lib/api')>()), apiFetch }));

import type { Dienstregeling } from '../../types';
import { useDienstregelingen } from './useDienstregelingen';

const versie = (id: string, geldigVanaf: string, status: Dienstregeling['status'] = 'verlopen'): Dienstregeling => ({ id, naam: null, geldigVanaf, opmerking: null, createdAt: '', createdBy: null, aantalDiensten: 1, status, geldigTot: null });
// De versie van vandaag staat met opzet niet vooraan: ze komt uit haar status, niet uit haar plaats.
const VERSIES = [versie('toekomst/1', '2026-11-14', 'toekomstig'), versie('oud', '2025-12-14'), versie('nu', '2026-06-01', 'huidig'), versie('ouder', '2025-06-29'), versie('later', '2027-01-01', 'toekomstig')];

/** Wat de server geeft: de versies, en per versie de diensten en haar nummer. */
let server: { versies: unknown; diensten: Record<string, () => Response | Promise<Response>> };
const diensten = (nummer: string, revisie: string) => () => new Response(JSON.stringify([{ id: `d-${nummer}`, serviceNumber: nummer, startTime: '05:00', endTime: '13:00' }]), { headers: { 'x-collection-revision': revisie } });
const gevraagd = () => apiFetch.mock.calls.map(([adres]) => adres).splice(0);
/** De versies waarvan de diensten opgehaald zijn sinds de vorige keer. */
const opgehaald = () => { const uit = gevraagd().filter((adres) => adres.startsWith('/api/services')); apiFetch.mockClear(); return uit; };

const open = async () => {
  const { result } = renderHook(() => useDienstregelingen());
  await waitFor(() => expect(result.current.versies).not.toBeNull());
  return result;
};
const kies = async (result: Awaited<ReturnType<typeof open>>, id: string) => { await act(async () => { result.current.kies(id); }); };
const nummers = (result: Awaited<ReturnType<typeof open>>) => result.current.versieDiensten?.services.map((s) => s.serviceNumber) ?? null;

beforeEach(() => {
  server = { versies: { vandaag: '2026-06-15', versies: VERSIES }, diensten: { 'toekomst/1': diensten('2101', 'rev-1'), oud: diensten('1900', 'rev-oud') } };
  apiFetch.mockReset();
  apiFetch.mockImplementation(async (adres: string) => {
    if (adres === '/api/dienstregelingen') { if (server.versies instanceof Error) throw server.versies; return Response.json(server.versies); }
    return server.diensten[decodeURIComponent(adres.replace('/api/services?versie=', ''))]();
  });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('de versies van het dienstoverzicht', () => {
  it('begint bij de versie van vandaag en haalt daar geen diensten voor op', async () => {
    const result = await open();
    expect(result.current).toMatchObject({ vandaag: '2026-06-15', huidig: { id: 'nu' }, gekozen: { id: 'nu' }, isHuidig: true, versieDiensten: null, laden: false, fout: null });
    expect(apiFetch.mock.calls).toEqual([['/api/dienstregelingen', { cache: 'no-store' }]]);
  });

  it('haalt de diensten van een andere versie op, met het nummer waarmee ze later bewaard wordt', async () => {
    const result = await open();
    await kies(result, 'toekomst/1');
    expect(result.current).toMatchObject({ gekozen: { id: 'toekomst/1' }, isHuidig: false, laden: false, fout: null, versieDiensten: { versieId: 'toekomst/1', revisie: 'rev-1' } });
    expect(nummers(result)).toEqual(['2101']);
    expect(apiFetch.mock.calls[1]).toEqual(['/api/services?versie=toekomst%2F1', { cache: 'no-store' }]);
  });

  it('haalt de gekozen versie opnieuw op na een wijziging, en vraagt niets extra bij de versie van vandaag', async () => {
    const result = await open();
    opgehaald();
    await act(async () => { await result.current.herlaadDiensten(); });
    expect(gevraagd()).toEqual([]);
    await kies(result, 'toekomst/1');
    opgehaald();
    server.diensten['toekomst/1'] = diensten('2102', 'rev-2');
    await act(async () => { await result.current.herlaadDiensten(); });
    expect(opgehaald()).toEqual(['/api/services?versie=toekomst%2F1']);
    expect([nummers(result), result.current.versieDiensten?.revisie]).toEqual([['2102'], 'rev-2']);
    // Terug naar de versie van vandaag: de diensten van de andere versie gaan weg.
    await kies(result, 'nu');
    await act(async () => { await result.current.herlaadDiensten(); });
    expect([result.current.versieDiensten, opgehaald()]).toEqual([null, []]);
  });

  it('haalt een versie opnieuw op als je er via vandaag naar terugkeert, en toont intussen niet de lijst van daarnet', async () => {
    const result = await open();
    await kies(result, 'oud');
    await kies(result, 'nu');
    let antwoord!: (r: Response) => void;
    server.diensten.oud = () => new Promise<Response>((klaar) => { antwoord = klaar; });
    await kies(result, 'oud');
    expect([result.current.laden, nummers(result)]).toEqual([true, null]);
    await act(async () => { antwoord(diensten('1901', 'rev-nieuw')()); });
    expect([result.current.laden, nummers(result)]).toEqual([false, ['1901']]);
  });

  it('haalt de gekozen versie ook opnieuw op als de lijst met versies ververst wordt', async () => {
    const result = await open();
    await kies(result, 'toekomst/1');
    opgehaald();
    server.diensten['toekomst/1'] = diensten('2103', 'rev-3');
    await act(async () => { await result.current.laadVersies(); });
    expect(opgehaald()).toEqual(['/api/services?versie=toekomst%2F1']);
    expect(nummers(result)).toEqual(['2103']);
  });

  it('valt terug op de versie van vandaag als de gekozen versie intussen weg is', async () => {
    const result = await open();
    await kies(result, 'toekomst/1');
    server.versies = { vandaag: '2026-06-15', versies: VERSIES.filter((v) => v.id !== 'toekomst/1') };
    await act(async () => { await result.current.laadVersies(); });
    expect(result.current).toMatchObject({ gekozen: { id: 'nu' }, isHuidig: true, versieDiensten: null });
  });

  it('toont bij het wisselen nooit de diensten van een andere versie, ook niet als haar antwoord te laat komt', async () => {
    const result = await open();
    let laat!: (r: Response) => void;
    server.diensten['toekomst/1'] = () => new Promise<Response>((klaar) => { laat = klaar; });
    await kies(result, 'oud');
    expect(nummers(result)).toEqual(['1900']);
    await kies(result, 'toekomst/1');
    expect([result.current.laden, nummers(result)]).toEqual([true, null]);
    await kies(result, 'oud');
    expect(nummers(result)).toEqual(['1900']);
    // Zo is het vandaag: het late antwoord verdringt de goede lijst, en dan staat er niets tot de versie opnieuw geladen wordt.
    await act(async () => { laat(diensten('2101', 'rev-1')()); });
    expect([nummers(result), result.current.laden, result.current.fout]).toEqual([null, false, null]);
    await act(async () => { await result.current.herlaadDiensten(); });
    expect(nummers(result)).toEqual(['1900']);
  });

  it.each([
    ['met de reden van de server', () => Response.json({ error: 'Deze versie bestaat niet meer.' }, { status: 404 }), 'Deze versie bestaat niet meer.'],
    ['zonder uitleg', () => { throw 'weg'; }, 'De versie kon niet geladen worden.'],
  ])('meldt een versie die niet laadt %s, tot het wel lukt', async (_wat, antwoord, fout) => {
    const result = await open();
    server.diensten['toekomst/1'] = antwoord as () => Response;
    await kies(result, 'toekomst/1');
    expect(result.current).toMatchObject({ fout, laden: false, versieDiensten: null });
    server.diensten['toekomst/1'] = diensten('2101', 'rev-1');
    await act(async () => { await result.current.herlaadDiensten(); });
    expect([result.current.fout, nummers(result)]).toEqual([null, ['2101']]);
  });

  it('vergelijkt met de laatste versie van voor de gekozen, in welke volgorde de server ze ook geeft', async () => {
    const result = await open();
    const vorige: Array<[string, string | undefined]> = [];
    for (const id of ['ouder', 'oud', 'nu', 'toekomst/1', 'later']) {
      server.diensten[id] ??= diensten('1', 'rev');
      await kies(result, id);
      vorige.push([id, result.current.vorige?.id]);
    }
    expect(vorige).toEqual([['ouder', undefined], ['oud', 'ouder'], ['nu', 'oud'], ['toekomst/1', 'nu'], ['later', 'toekomst/1']]);
  });

  it.each([['een storing', new Error('weg')], ['een antwoord zonder lijst', { vandaag: '2026-06-15' }], ['een leeg antwoord', null]])('toont bij %s gewoon de lijst van vandaag, zonder versies', async (_wat, antwoord) => {
    const waarschuwing = vi.spyOn(console, 'warn').mockImplementation(() => {});
    server.versies = antwoord;
    const result = await open();
    expect(result.current).toMatchObject({ versies: [], huidig: null, gekozen: null, isHuidig: true, vorige: null, versieDiensten: null, fout: null });
    expect(waarschuwing).toHaveBeenCalledTimes(antwoord instanceof Error ? 1 : 0);
  });
});
