import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Melding } from '../../types';

/**
 * "Alles wissen" in de datalaag (vraag Jarno 29-11): na de bevestigingsvraag
 * één DELETE met de ids van de lijst, en pas na een 2xx uit de lijst. Mislukt
 * het, dan blijft alles staan en krijgt de aanroeper de fout (voor de toast).
 * Een melding die na de vraag binnenkwam staat niet in de ids en blijft.
 */
const net = vi.hoisted(() => ({
  verzoeken: [] as Array<{ url: string; method: string; body: unknown }>,
  antwoord: (_url: string, _method: string): { status?: number; body: unknown } => ({ body: {} }),
}));

vi.mock('../../lib/api', async (importOriginal) => {
  const echt = await importOriginal<typeof import('../../lib/api')>();
  const apiFetch = async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method ?? 'GET';
    net.verzoeken.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined });
    const { status = 200, body } = net.antwoord(url, method);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  return { apiFetch, foutUitAntwoord: echt.foutUitAntwoord };
});

const { useMeldingenData } = await import('./meldingen');

const melding = (id: string, gelezen: boolean, uurTerug: number): Melding => ({
  id,
  titel: `Melding ${id}`,
  soort: 'planning',
  createdAt: new Date(Date.UTC(2026, 10, 29, 12 - uurTerug)).toISOString(),
  ...(gelezen ? { gelezenOp: '2026-11-29T13:00:00.000Z' } : {}),
}) as Melding;

const M1 = melding('m1', false, 1);
const M2 = melding('m2', false, 2);
const M3 = melding('m3', true, 3);

describe('wisMeldingen ("Alles wissen")', () => {
  let root: Root;
  let el: HTMLDivElement;
  let data: ReturnType<typeof useMeldingenData> | null;
  /** Wat GET /api/meldingen nu teruggeeft (de server-waarheid). */
  let opServer: Melding[];

  const deletes = () => net.verzoeken.filter((v) => v.method === 'DELETE');
  const gets = () => net.verzoeken.filter((v) => v.method === 'GET');

  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    el = document.createElement('div');
    document.body.appendChild(el);
    root = createRoot(el);
    data = null;
    opServer = [M1, M2, M3];
    net.verzoeken = [];
    net.antwoord = (_url, method) => {
      if (method === 'DELETE') {
        const ids = new Set((deletes().at(-1)?.body as { ids: string[] }).ids);
        opServer = opServer.filter((m) => !ids.has(m.id));
        return { body: { success: true, verwijderd: ids.size } };
      }
      return { body: { meldingen: opServer, ongelezen: opServer.filter((m) => !m.gelezenOp).length } };
    };
    function Proef() {
      data = useMeldingenData({ session: null, noteerAntwoord: () => {} } as unknown as Parameters<typeof useMeldingenData>[0]);
      return null;
    }
    await act(async () => { root.render(<Proef />); });
    await act(async () => { await data!.fetchMeldingen(); });
    net.verzoeken = [];
  });
  afterEach(() => {
    act(() => root.unmount());
    el.remove();
    vi.restoreAllMocks();
  });

  it('wist de gegeven ids in één DELETE en maakt lijst en teller daarna leeg', async () => {
    expect(data!.meldingen.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
    expect(data!.ongelezenMeldingen).toBe(2);

    await act(async () => { await data!.wisMeldingen(['m1', 'm2', 'm3']); });

    expect(deletes()).toEqual([{ url: '/api/meldingen', method: 'DELETE', body: { ids: ['m1', 'm2', 'm3'] } }]);
    expect(data!.meldingen).toEqual([]);
    expect(data!.ongelezenMeldingen).toBe(0);
    // Daarna de waarheid van de server (de teller telt ook voorbij de 100).
    await vi.waitFor(() => expect(gets()).toHaveLength(1));
  });

  it('een melding die na de vraag binnenkwam blijft staan', async () => {
    const nieuw = melding('m0', false, 0);
    opServer = [nieuw, M1, M2, M3];
    await act(async () => { await data!.fetchMeldingen(); });

    await act(async () => { await data!.wisMeldingen(['m1', 'm2', 'm3']); });

    expect(data!.meldingen.map((m) => m.id)).toEqual(['m0']);
    expect(data!.ongelezenMeldingen).toBe(1);
  });

  it('mislukt de DELETE, dan blijft alles staan en krijgt de aanroeper de reden', async () => {
    net.antwoord = () => ({ status: 500, body: { error: 'Meldingen verwijderen is mislukt.' } });

    let fout: unknown = null;
    await act(async () => {
      try { await data!.wisMeldingen(['m1', 'm2', 'm3']); } catch (err) { fout = err; }
    });

    expect(fout).toBeInstanceOf(Error);
    expect((fout as Error).message).toBe('Meldingen verwijderen is mislukt.');
    expect((fout as Error & { status: number }).status).toBe(500);
    expect(data!.meldingen.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
    expect(data!.ongelezenMeldingen).toBe(2);
    expect(gets()).toHaveLength(0);
  });

  it('zonder ids gebeurt er niets', async () => {
    await act(async () => { await data!.wisMeldingen([]); });
    expect(net.verzoeken).toEqual([]);
    expect(data!.meldingen).toHaveLength(3);
  });
});
