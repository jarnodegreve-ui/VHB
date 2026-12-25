// @vitest-environment node
import { api, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Het verbruik per laadpunt (28C): de lijst met laadpunten en de twee totalen.
 * Welke periode een vraag oplevert, op welke dag een laadbeurt telt en wie het
 * mag zien, staat in laadpleinPeriodes.test.ts.
 */
const beurt = (evse_uid: string | null, kwh: unknown, extra: Record<string, unknown> = {}) => ({ id: `${evse_uid} ${kwh}`, evse_uid, start_date_time: '2026-06-10T18:00:00+00:00', kwh, status: 'COMPLETED', ...extra });
const punt = (uid: string, evse_id: string | null = null, physical_reference: string | null = null) => ({ uid, evse_id, physical_reference, status: 'AVAILABLE' });
const verbruik = (adres = 'verbruik') => api('GET', `/api/ocpi/${adres}?maand=2026-06`, { token: 'tok-admin' });
const lijst = async () => { const res = await verbruik(); expect(res.status).toBe(200); return [res.json.totaalKwh, res.json.totaalSessies, res.json.punten.map((p: any) => [p.evseUid, p.kwh, p.sessies])]; };

/** Laat een tabel een fout geven. De andere geven, zoals de echte database, alleen de kolommen waar het adres om vraagt. */
const metDatabase = async (stuk?: string) => {
  const db = (await import('../../api/_lib/db.js')).db as any;
  const gewoon = db.from;
  vi.spyOn(db, 'from').mockImplementation((tabel: any) => {
    const vraag = gewoon(tabel);
    const lees = vraag._run;
    let kolommen: string[] = [];
    vraag.select = (gevraagd: string) => { kolommen = gevraagd.split(','); return vraag; };
    const kort = (rij: any) => rij && Object.fromEntries(kolommen.map((k) => [k, rij[k]]));
    vraag._run = async () => {
      // De eerste laadbeurt ooit is een aparte vraag aan dezelfde tabel: die vraagt één rij.
      if (stuk === (vraag._single ? `${tabel}, één rij` : tabel)) return { data: null, error: { message: 'geheim: reden van de database' } };
      const uit = await lees();
      return { ...uit, data: Array.isArray(uit.data) ? uit.data.map(kort) : kort(uit.data) };
    };
    return vraag;
  });
};

beforeEach(() => {
  Object.assign(mem.loonRijen, { ocpi_evses: [punt('CS-1', '12.A', 'mal.1.1'), punt('CS-2'), punt('CS-3', '12.C', 'mal.1.3')], ocpi_sessions: [] });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('GET /api/ocpi/verbruik, de laadpunten en de totalen', () => {
  it.each(['verbruik', 'maandverbruik'])('geeft op /%s elk laadpunt met zijn eigen kWh en laadbeurten, en de som van alles', async (adres) => {
    await metDatabase();
    mem.loonRijen.ocpi_sessions = [beurt('CS-1', 40.25), beurt('CS-3', 12.5), beurt('CS-1', 9.5, { status: 'ACTIVE' })];
    const res = await verbruik(adres);
    expect(res.json).toStrictEqual({
      van: '2026-06-01', tot: '2026-06-30', maand: '2026-06', eersteDag: '2026-06-10', huidigeDag: '2026-06-15', eersteMaand: '2026-06', huidigeMaand: '2026-06',
      totaalKwh: 62.3, totaalSessies: 3,
      punten: [
        { evseUid: 'CS-1', evseId: '12.A', physicalReference: 'mal.1.1', kwh: 49.8, sessies: 2 },
        { evseUid: 'CS-2', evseId: null, physicalReference: null, kwh: 0, sessies: 0 },
        { evseUid: 'CS-3', evseId: '12.C', physicalReference: 'mal.1.3', kwh: 12.5, sessies: 1 },
      ],
    });
  });

  it('zet een laadpunt dat niet in de lijst staat achteraan, maar alleen als er geladen werd', async () => {
    await metDatabase();
    mem.loonRijen.ocpi_sessions = [beurt('CS-9', 7), beurt('CS-8', 0), beurt('CS-1', 3)];
    expect(await lijst()).toEqual([10, 2, [['CS-1', 3, 1], ['CS-2', 0, 0], ['CS-3', 0, 0], ['CS-9', 7, 1]]]);
    expect((await verbruik()).json.punten[3]).toStrictEqual({ evseUid: 'CS-9', evseId: null, physicalReference: null, kwh: 7, sessies: 1 });
  });

  it('telt een ongeldige laadbeurt en een zonder laadpunt niet mee, en een zonder kWh wel als beurt', async () => {
    await metDatabase();
    mem.loonRijen.ocpi_sessions = [beurt('CS-1', 5), beurt('CS-1', 500, { status: 'INVALID' }), beurt('CS-1', 500, { status: 'invalid' }), beurt(null, 500), beurt('', 500), beurt('CS-1', null), beurt('CS-1', '2.5')];
    expect(await lijst()).toEqual([7.5, 3, [['CS-1', 7.5, 3], ['CS-2', 0, 0], ['CS-3', 0, 0]]]);
  });

  // Zo is het vandaag: het totaal is de som van wat er per laadpunt staat, elk al afgerond.
  it('rondt af op een tiende, eerst per laadpunt en dan het totaal', async () => {
    mem.loonRijen.ocpi_sessions = [beurt('CS-1', 0.02), beurt('CS-1', 0.02), beurt('CS-1', 0.02), beurt('CS-2', 0.06), beurt('CS-3', 0.06)];
    expect(await lijst()).toEqual([0.3, 5, [['CS-1', 0.1, 3], ['CS-2', 0.1, 1], ['CS-3', 0.1, 1]]]);
  });

  it('telt een drukke periode met meer dan duizend laadbeurten helemaal', async () => {
    await metDatabase();
    mem.loonRijen.ocpi_sessions = Array.from({ length: 2105 }, (_, i) => beurt(`CS-${1 + (i % 2)}`, 1, { start_date_time: new Date(Date.parse('2026-06-02T00:00:00Z') + i * 60_000).toISOString() }));
    expect(await lijst()).toEqual([2105, 2105, [['CS-1', 1053, 1053], ['CS-2', 1052, 1052], ['CS-3', 0, 0]]]);
  });

  it('geeft een lege periode als nullen, ook zonder laadpunten', async () => {
    await metDatabase();
    expect((await verbruik()).json).toMatchObject({ totaalKwh: 0, totaalSessies: 0, eersteDag: null, eersteMaand: null });
    mem.loonRijen.ocpi_evses = [];
    expect(await lijst()).toEqual([0, 0, []]);
  });

  it.each(['ocpi_evses', 'ocpi_sessions', 'ocpi_sessions, één rij'])('geeft bij een storing (%s) een vaste zin zonder de reden, die staat in het logboek', async (stuk) => {
    await metDatabase(stuk);
    const melding = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await verbruik();
    expect([res.status, res.json]).toEqual([500, { error: 'OCPI-verbruik per laadpunt mislukt' }]);
    expect(melding).toHaveBeenCalledWith('[ocpi] verbruik per laadpunt mislukt:', 'geheim: reden van de database');
  });
});

it('geeft vanuit het periodeoverzicht de gekozen dag en het juiste laadpunt door aan de sessielijst', async () => {
  mem.loonRijen.ocpi_connectors = [];
  mem.loonRijen.ocpi_sessions = [
    beurt('CS-1', 18, { id: 'vorige', start_date_time: '2026-06-09T21:59:00+00:00' }),
    beurt('CS-1', 7, { id: 'vroeg', start_date_time: '2026-06-09T22:00:00+00:00' }),
    beurt('CS-1', 4, { id: 'laat' }),
    beurt('CS-2', 13, { id: 'ander' }),
  ];
  const periode = 'van=2026-06-10&tot=2026-06-10';
  const overzicht = await api('GET', '/api/ocpi/verbruik?' + periode, { token: 'tok-admin' });
  expect(overzicht.status).toBe(200);
  const eerste = overzicht.json.punten.find((p: { evseUid: string }) => p.evseUid === 'CS-1');
  expect(eerste).toMatchObject({ kwh: 11, sessies: 2 });
  const detail = await api('GET', `/api/ocpi/sessies?${periode}&evse=${eerste.evseUid}`, { token: 'tok-admin' });
  expect(detail.status).toBe(200);
  expect(detail.json).toMatchObject({
    van: overzicht.json.van, tot: overzicht.json.tot, totaal: eerste.sessies,
    sessies: [{ id: 'laat', kwh: 4 }, { id: 'vroeg', kwh: 7 }],
  });
});
