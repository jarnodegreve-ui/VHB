// @vitest-environment node
import { api, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Gelezen updates (28C): wie als lezer telt, wat iemand van de eigen
 * leesstaat ziet, en de teller voor de planning. Het harnas kent de tabel met
 * leesbevestigingen niet, dus houdt dit bestand ze zelf bij. De vragen aan de
 * database zelf staan in src/updatesOpslag.test.ts.
 */
const opslag = async () => (await import('../../api/_lib/storage.js')) as any;
/** Wie las wat: [persoon, update]. */
let gelezen: Array<[string, string]>;
/** Welke van de drie vragen aan de opslag er gesteld zijn. */
let gevraagd: string[];

beforeEach(async () => {
  gelezen = [];
  gevraagd = [];
  const laag = await opslag();
  const doe = (naam: string, wat: (...a: any[]) => unknown) => vi.spyOn(laag, naam).mockImplementation(async (...a: any[]) => { gevraagd.push(naam); return wat(...a); });
  doe('markUpdatesRead', (wie: string, ids: string[]) => { gelezen.push(...ids.map((id) => [wie, id] as [string, string])); });
  doe('getUpdateReadIdsForUser', (wie: string) => gelezen.filter(([lezer]) => lezer === wie).map(([, id]) => id));
  doe('getUpdateReadCounts', (alleen?: Set<string>) => {
    const uit: Record<string, number> = {};
    for (const [lezer, id] of gelezen) if (!alleen || alleen.has(lezer)) uit[id] = (uit[id] ?? 0) + 1;
    return uit;
  });
  mem.users.push({ id: '5', name: 'Technieker T', email: 'tech@vhb.be', role: 'technieker', isActive: true });
  mem.devices.push({ ...mem.devices[0], userId: '5' });
});
afterEach(() => { vi.restoreAllMocks(); });

const lees = (token: string, body: unknown) => api('POST', '/api/updates/read', { token, body });

describe('POST /api/updates/read', () => {
  it('bewaart wat een chauffeur leest, altijd op de eigen naam', async () => {
    const res = await lees('tok-a', { updateIds: ['u-1', 7], userId: '4' });
    expect([res.status, res.json]).toEqual([200, { success: true }]);
    expect(gelezen).toEqual([['3', 'u-1'], ['3', '7']]);
  });

  it('telt ook een chauffeur die daarnaast technieker is', async () => {
    mem.users.find((u: any) => u.id === '3').ookTechnieker = true;
    await lees('tok-a', { updateIds: ['u-1'] });
    expect(gelezen).toEqual([['3', 'u-1']]);
  });

  it.each(['tok-planner', 'tok-admin', 'tok-tech'])('bewaart niets voor %s, en geeft gewoon een goed antwoord', async (token) => {
    const res = await lees(token, { updateIds: ['u-1'] });
    expect([res.status, res.json]).toEqual([200, { success: true }]);
    expect(gevraagd).toEqual([]);
  });

  it.each([[{}], [{ updateIds: [] }], [{ updateIds: 'u-1' }], [{ updateIds: { 0: 'u-1' } }], [{ updateIds: null }], [[]]])('vraagt de opslag niets bij %j', async (body) => {
    const res = await lees('tok-a', body);
    expect([res.status, res.json]).toEqual([200, { success: true }]);
    expect(gevraagd).toEqual([]);
  });
});

describe('GET /api/updates/read', () => {
  const eigen = async (token: string) => { const res = await api('GET', '/api/updates/read', { token }); return [res.status, res.json]; };

  it('geeft een chauffeur alleen de eigen gelezen updates', async () => {
    gelezen = [['3', 'u-1'], ['4', 'u-2'], ['3', 'u-3']];
    expect(await eigen('tok-a')).toEqual([200, { ids: ['u-1', 'u-3'], telt: true }]);
    expect(await eigen('tok-b')).toEqual([200, { ids: ['u-2'], telt: true }]);
  });

  it.each([['tok-planner', '2'], ['tok-admin', '1'], ['tok-tech', '5']])('zegt %s dat lezen niet telt, zonder iets op te zoeken', async (token, id) => {
    gelezen = [[id, 'u-1']];
    expect(await eigen(token)).toEqual([200, { ids: [], telt: false }]);
    expect(gevraagd).toEqual([]);
  });
});

describe('GET /api/updates/read-counts', () => {
  const teller = (token: string | null) => api('GET', '/api/updates/read-counts', { token: token ?? undefined });

  it.each(['tok-planner', 'tok-admin'])('geeft %s per update het aantal actieve chauffeurs dat ze las, en hoeveel er zijn', async (token) => {
    mem.users.push(
      { id: '6', name: 'Chauffeur zonder stand', email: 'zes@vhb.be', role: 'chauffeur' },
      { id: '7', name: 'Chauffeur uit dienst', email: 'zeven@vhb.be', role: 'chauffeur', isActive: false },
    );
    // Oude bevestigingen van een planner, een technieker, wie uit dienst is en wie niet meer bestaat.
    gelezen = [['3', 'u-1'], ['4', 'u-1'], ['6', 'u-1'], ['3', 'u-2'], ['2', 'u-1'], ['5', 'u-2'], ['7', 'u-2'], ['99', 'u-3']];
    const res = await teller(token);
    expect([res.status, res.json]).toEqual([200, { counts: { 'u-1': 3, 'u-2': 1 }, totalChauffeurs: 3 }]);
  });

  it('is niet voor een chauffeur, een technieker of wie niet aangemeld is', async () => {
    expect(await Promise.all(['tok-a', 'tok-tech', null].map(async (token) => (await teller(token)).status))).toEqual([403, 403, 401]);
    expect(gevraagd).toEqual([]);
  });
});

describe('als de opslag het niet doet', () => {
  let stil: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { stil = vi.spyOn(console, 'error').mockImplementation(() => {}); });

  it.each([
    ['markUpdatesRead', 'POST', '/api/updates/read', 'tok-a', 'Leesbevestiging opslaan is mislukt.'],
    ['getUpdateReadIdsForUser', 'GET', '/api/updates/read', 'tok-a', 'Leesstaat laden is mislukt.'],
    ['getUpdateReadCounts', 'GET', '/api/updates/read-counts', 'tok-planner', 'Leestellers laden is mislukt.'],
  ])('%s: een vaste zin, zonder de reden', async (functie, methode, pad, token, zin) => {
    vi.spyOn(await opslag(), functie).mockRejectedValue(new Error('geheim: tabel update_reads'));
    const res = await api(methode, pad, { token, ...(methode === 'POST' ? { body: { updateIds: ['u-1'] } } : {}) });
    expect([res.status, res.json]).toEqual([500, { error: zin }]);
    expect(stil).toHaveBeenCalledWith(zin, expect.any(Error));
  });

  it('geeft geen teller als de lijst met gebruikers niet te lezen is', async () => {
    // Eerst één keer gelukt: de aanmelding kent de planner dan al.
    expect((await api('GET', '/api/updates/read-counts', { token: 'tok-planner' })).status).toBe(200);
    vi.spyOn(await opslag(), 'getUsersData').mockRejectedValue(new Error('weg'));
    const res = await api('GET', '/api/updates/read-counts', { token: 'tok-planner' });
    expect([res.status, res.json]).toEqual([500, { error: 'Leestellers laden is mislukt.' }]);
  });
});
