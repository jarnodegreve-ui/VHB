import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { SwapRequest, User } from '../../types';

/**
 * Wissen uit de geschiedenis van Dienstruil, met het echte scherm en de echte
 * datalaag samen (23-12-2026). `POST /api/swaps` krijgt van staf de hele lijst
 * en verwijdert wat erin ontbreekt; alleen het versienummer verraadt dat een
 * lijst verouderd is. Vertrok een oude lijst met een vers nummer, dan verdween
 * een aanvraag die er net bij kwam en viel een akkoord van een collega terug.
 * Dat kon op twee manieren:
 *  - de lijst ververste terwijl de bevestiging openstond, en de bevestiging
 *    bewaarde nog de lijst van bij het openen;
 *  - de planner besliste net over een andere ruil: dat antwoord draagt het
 *    nummer van de volle lijst, het scherm werkt alleen die ene ruil bij.
 *
 * De server hieronder volgt de regels van de echte; die liggen zelf vast in
 * src/apiIntegratie/dienstruil.test.ts ("afgehandelde wissels wissen").
 */
const server = vi.hoisted(() => ({
  ruilen: [] as Array<{ id: string; status: string }>,
  versie: 1,
  verzoeken: [] as string[],
  /** Wat er nog gebeurt vlak voor de server een verzoek behandelt. */
  tussendoor: null as null | ((verzoek: string) => void | Response),
}));

vi.mock('../../lib/api', () => {
  const antwoord = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json', 'x-collection-revision': `v${server.versie}` },
  });
  const apiFetch = async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const verzoek = `${init.method ?? 'GET'} ${url}`;
    server.verzoeken.push(verzoek);
    const eigen = server.tussendoor?.(verzoek);
    if (eigen) return eigen;
    if (verzoek === 'GET /api/swaps') return antwoord(server.ruilen);
    if (verzoek === 'POST /api/swaps') {
      if (init.headers?.['x-collection-revision'] !== `v${server.versie}`) return antwoord({ error: 'Gewijzigd door iemand anders', conflict: 'revision' }, 409);
      server.ruilen = JSON.parse(init.body!);
      server.versie += 1;
      return antwoord({ success: true });
    }
    if (verzoek.startsWith('PATCH /api/swaps/')) {
      const id = url.split('/').pop()!;
      const { status } = JSON.parse(init.body!) as { status: string };
      server.ruilen = server.ruilen.map((r) => (r.id === id ? { ...r, status } : r));
      server.versie += 1;
      return antwoord({ success: true, swap: server.ruilen.find((r) => r.id === id) });
    }
    return antwoord({ ruilen: [], totaal: 0 });
  };
  const apiLijst = async (url: string, init?: object) => {
    const response = await apiFetch(url, init);
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
    return { response, data };
  };
  const apiJson = async (url: string) => (await apiFetch(url)).json();
  return { apiFetch, apiLijst, apiJson };
});
vi.mock('../../lib/tik', () => ({ tik: () => {} }));
vi.mock('../AppDataContext', () => ({ useOptioneleAppData: () => null, useAppDataContext: () => null }));

const { useDataKern } = await import('./kern');
const { useRuilData } = await import('./ruil');
const { SwapRequestsView } = await import('../../views/SwapRequestsView');

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PLANNER = { id: 'p1', name: 'Pieter Planner', employeeId: 'P1', role: 'planner', isActive: true } as User;
const ALEX = { id: 'c1', name: 'Alex Chauffeur', employeeId: 'C1', role: 'chauffeur', isActive: true } as User;
const BO = { id: 'c2', name: 'Bo Chauffeur', employeeId: 'C2', role: 'chauffeur', isActive: true } as User;
const ruil = (id: string, status: SwapRequest['status'], extra: Partial<SwapRequest> = {}): SwapRequest => ({
  id, shiftId: `dienst-${id}`, requesterId: ALEX.id, targetDriverId: BO.id, status, createdAt: '2026-11-04T08:00:00.000Z',
  shiftDate: '2026-11-20', shiftLine: '2606', returnDate: '2026-11-25', returnCode: 'vrij', ...extra,
});

describe('Dienstruil: wissen uit de geschiedenis neemt niets anders mee', () => {
  let toasts: string[];
  let data: ReturnType<typeof useRuilData>;
  let lijst: ReturnType<typeof within>;

  /** Intussen op de server: een nieuwe aanvraag, en een collega gaat akkoord. */
  const intussen = () => {
    server.ruilen = [...server.ruilen.map((r) => (r.id === 'loopt' ? { ...r, status: 'accepted' } : r)), ruil('nieuw', 'pending')];
    server.versie += 1;
  };
  const stand = () => server.ruilen.map((r) => `${r.id}:${r.status}`);
  const klik = async (knop: HTMLElement) => { await act(async () => { fireEvent.click(knop); }); };
  const vraag = () => screen.findByRole('dialog', { name: 'Wissel uit de geschiedenis wissen' });
  const openVraag = async () => {
    await klik(lijst.getByRole('button', { name: 'Uit geschiedenis wissen' }));
    return vraag();
  };
  const bevestig = async () => {
    await klik(within(await vraag()).getByRole('button', { name: 'Wissen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  };

  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.useFakeTimers({ now: new Date('2026-11-05T10:00:00+01:00'), toFake: ['Date'] });
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    toasts = [];
    server.ruilen = [ruil('loopt', 'pending'), ruil('weg', 'rejected', { requesterId: PLANNER.id, shiftLine: '2505' }), ruil('ander', 'accepted')];
    server.versie = 1;
    server.verzoeken = [];
    server.tussendoor = null;
    function Dienstruil() {
      const ctx = useDataKern({
        session: null, currentUser: PLANNER, showToast: (tekst: string) => { toasts.push(tekst); }, meldLaadfout: (bron: string) => { toasts.push(`laadfout: ${bron}`); }, fetchActivityLog: async () => {},
      } as unknown as Parameters<typeof useDataKern>[0]);
      data = useRuilData(ctx);
      return <SwapRequestsView user={PLANNER} swaps={data.swaps} shifts={[]} users={[PLANNER, ALEX, BO]} onSave={data.saveSwaps} onDecide={data.decideSwap} />;
    }
    render(<Dienstruil />);
    await act(async () => { await data.fetchSwaps(); });
    lijst = within(screen.getByRole('list', { name: 'Mijn verzoeken' }));
    await klik(lijst.getByRole('button', { name: /Dienst 2505/ }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

  it('de lijst ververst terwijl de bevestiging openstaat: de nieuwe aanvraag en het akkoord blijven', async () => {
    await openVraag();
    intussen();
    await act(async () => { await data.fetchSwaps(); });
    await bevestig();
    await waitFor(() => expect(toasts).toEqual(['Dienstruil bijgewerkt.']));
    expect(stand()).toEqual(['loopt:accepted', 'ander:accepted', 'nieuw:pending']);
  });

  it('vlak na een eigen beslissing, terwijl het scherm de nieuwe aanvraag nog niet kent: ook dan', async () => {
    intussen();
    await act(async () => { await data.decideSwap('ander', 'rejected', 'accepted'); });
    expect(data.swaps.map((s) => s.id), 'het scherm weet nog van niets').toEqual(['loopt', 'weg', 'ander']);
    await openVraag();
    await bevestig();
    await waitFor(() => expect(toasts).toEqual(['Dienstruil bijgewerkt.']));
    expect(stand()).toEqual(['loopt:accepted', 'ander:rejected', 'nieuw:pending']);
    expect(data.swaps.map((s) => s.id)).toEqual(['loopt', 'ander', 'nieuw']);
  });

  it('het scherm miste twee nieuwe aanvragen: alleen die ene ruil gaat weg, en dat meldt het ook', async () => {
    await openVraag();
    intussen();
    server.ruilen = [...server.ruilen, ruil('nieuw-2', 'pending')];
    await bevestig();
    await waitFor(() => expect(toasts).toEqual(['Dienstruil bijgewerkt.']));
    expect(stand()).toEqual(['loopt:accepted', 'ander:accepted', 'nieuw:pending', 'nieuw-2:pending']);
  });

  it('komt er nog iets bij vlak voor het bewaren, dan weigert de server en is er niets weg', async () => {
    await openVraag();
    server.tussendoor = (verzoek) => { if (verzoek === 'POST /api/swaps') { server.tussendoor = null; intussen(); } };
    await bevestig();
    await waitFor(() => expect(toasts).toEqual(['De dienstruilen zijn intussen door iemand anders gewijzigd, ik ververs ze, probeer je wijziging opnieuw.']));
    expect(stand()).toEqual(['loopt:accepted', 'weg:rejected', 'ander:accepted', 'nieuw:pending']);
    await waitFor(() => expect(data.swaps.map((s) => s.id)).toEqual(['loopt', 'weg', 'ander', 'nieuw']));
  });

  it('is de lijst niet op te halen, dan vertrekt er niets', async () => {
    await openVraag();
    server.verzoeken = [];
    server.tussendoor = () => new Response(JSON.stringify({ error: 'stuk' }), { status: 500 });
    await bevestig();
    await waitFor(() => expect(toasts).toHaveLength(1));
    expect(toasts[0]).toMatch(/^Opslaan van dienstruilen is mislukt\./);
    expect(server.verzoeken).toEqual(['GET /api/swaps']);
    expect(stand()).toEqual(['loopt:pending', 'weg:rejected', 'ander:accepted']);
  });
});
